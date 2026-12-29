// TS-golden AxAgent run fixtures: streamingForward and the forward paths it
// shares. Each case runs TypeScript's real agent() against AxMockAIService
// with scripted model responses and a scripted code runtime, and records what
// every port must reproduce: the streamed {version, index, delta} deltas, the
// output, the request count, the order of model requests and observer
// callbacks, the run-control events, the chat-log shape, and the error.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AxAgentClarificationError } from '../../../src/ax/agent/agentInternal/agentStateTypes.js';
import { renderActorDefinition } from '../../../src/ax/agent/agentInternal/promptAssembly.js';
import {
  AX_HOST_SNIPPET_MARKER,
  AX_INPUTS_PATCH_GLOBAL,
} from '../../../src/ax/agent/agentInternal/sharedSession.js';
import { agent } from '../../../src/ax/agent/index.js';
import type { AxCodeRuntime } from '../../../src/ax/agent/rlm.js';
import { AxMockAIService } from '../../../src/ax/ai/mock/api.js';
import type { AxChatResponse } from '../../../src/ax/ai/types.js';
import { runControl } from '../../../src/ax/dsp/runControl.js';
import { mergeDeltas } from '../../../src/ax/dsp/util.js';
import { agentExecution } from '../../../src/ax/flow/executor.js';
import { AxJSRuntime } from '../../../src/ax/funcs/jsRuntime.js';
import { legacyCompletionFixture } from './agent-fixture-mode.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonMap = { [key: string]: Json };

const outDir = join(
  process.env.AXIR_CONFORMANCE_OUT_ROOT ?? process.cwd(),
  'ir/conformance/axagent'
);
// Real-runtime goldens: each port runs them in its own JavaScript engine (the
// real-engine antidote).
const realOutDir = join(
  process.env.AXIR_CONFORMANCE_OUT_ROOT ?? process.cwd(),
  'ir/conformance/axagent-real'
);

function stable(value: unknown, parentKey = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => stable(item, parentKey));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const ordered =
      parentKey === 'input' ||
      parentKey === 'expected_output' ||
      parentKey === 'options' ||
      parentKey === 'delta'
        ? entries
        : entries.sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(
      ordered.map(([key, item]) => [key, stable(item, key)])
    );
  }
  return value;
}

function writeFixture(
  name: string,
  fixture: Record<string, unknown>,
  dir = outDir
): void {
  writeFileSync(
    join(dir, `${name}.json`),
    `${JSON.stringify(stable({ name, ...fixture }), null, 2)}\n`
  );
}

const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

// ----- scripted model -----
// {content} answers in one response; {stream: [...]} streams its chunks;
// {results: [...]} answers in one response with its own finish reason; and
// {error: {type: 'plain', message}} fails the call with that message.
type ChunkSpec = { results: JsonMap[] };
type ResponseSpec =
  | { content: string }
  | { stream: ChunkSpec[] }
  | { results: JsonMap[] }
  | { error: { type: 'plain'; message: string } };

function tsChunk(chunk: ChunkSpec): AxChatResponse {
  return {
    results: chunk.results.map((result) => {
      const out: Record<string, unknown> = { index: result.index ?? 0 };
      if (result.content !== undefined) out.content = result.content;
      if (result.finish_reason !== undefined)
        out.finishReason = result.finish_reason;
      return out;
    }),
  } as AxChatResponse;
}

// Which part of the run sent a request, by its system prompt; the port
// runners classify their requests the same way.
function requestStage(system: string): string {
  if (system.includes('You (`distiller`)')) return 'distiller';
  if (system.includes('You (`executor`)')) return 'executor';
  // The playbook's ACE reflector and curator.
  if (
    system.includes('`Generator answer`') ||
    system.includes('`Question context`')
  )
    return 'playbook';
  if (
    system.includes('context-map Distiller') ||
    system.includes('context-map Cartographer')
  )
    return 'context_map';
  return 'responder';
}

// onRequest runs with each request's 1-based number while it is in flight,
// before the scripted answer, as the port runners' scripted clients do.
function scriptedAI(
  responses: ResponseSpec[],
  features: JsonMap,
  transcript: string[],
  onRequest?: (request: number) => void
) {
  const queue = clone(responses);
  let calls = 0;
  const chatOptions: Record<string, unknown>[] = [];
  const prompts: unknown[] = [];
  const ai = new AxMockAIService({
    features: {
      functions: (features.functions as boolean | undefined) ?? false,
      streaming: (features.streaming as boolean | undefined) ?? true,
      structuredOutputs: features.structured_outputs as boolean | undefined,
    },
    chatResponse: async (req, options) => {
      calls++;
      chatOptions.push({ ...(options ?? {}) });
      onRequest?.(calls);
      prompts.push(clone(req.chatPrompt));
      const first = req.chatPrompt[0];
      const system =
        first?.role === 'system' && typeof first.content === 'string'
          ? first.content
          : '';
      transcript.push(`request:${requestStage(system)}`);
      const next = queue.shift();
      if (!next) throw new Error('scripted client exhausted');
      if ('content' in next) {
        return {
          results: [{ index: 0, content: next.content, finishReason: 'stop' }],
        } as AxChatResponse;
      }
      if ('error' in next) throw new Error(next.error.message);
      if ('results' in next) return tsChunk(next);
      const chunks = [...next.stream];
      return new ReadableStream<AxChatResponse>({
        pull(controller) {
          const chunk = chunks.shift();
          if (!chunk) controller.close();
          else controller.enqueue(tsChunk(chunk));
        },
      });
    },
  });
  return { ai, calls: () => calls, chatOptions, prompts: () => prompts };
}

// ----- scripted code runtime -----
// Each step checks the actor's code and ends the stage with its result, as
// the ports' ScriptedCodeRuntime does with `runtime_script`.
// A step either completes the stage or fails as a runtime error: the ports'
// scripted runtime returns the error envelope, and TypeScript's throws it.
type ScriptStep = {
  expected_code: string;
  bindings_patch?: JsonMap;
  expected_bindings?: JsonMap;
  result:
    | { type: 'final' | 'respond' | 'askClarification'; args: Json[] }
    | { is_error: true; kind: 'error'; error_category: string; error: string }
    // The step ran and printed this: the turn's output, and the stage goes on.
    | { output: string };
};

function scriptedRuntime(script: ScriptStep[]): AxCodeRuntime {
  const steps = clone(script);
  return {
    getUsageInstructions: () => '',
    createSession(globals) {
      const bindings: JsonMap = {};
      return {
        async execute(code: string) {
          if (code.startsWith(AX_HOST_SNIPPET_MARKER)) return 'host-snippet';
          const step = steps.shift();
          if (!step) throw new Error('scripted runtime exhausted');
          if (step.expected_code !== code) {
            throw new Error(
              `expected code ${JSON.stringify(step.expected_code)}, got ${JSON.stringify(code)}`
            );
          }
          for (const [name, value] of Object.entries(
            step.expected_bindings ?? {}
          )) {
            if (JSON.stringify(globals?.[name]) !== JSON.stringify(value)) {
              throw new Error(`missing or incorrect restored binding ${name}`);
            }
          }
          Object.assign(bindings, step.bindings_patch);
          Object.assign(globals ?? {}, step.bindings_patch);
          const result = step.result;
          if ('output' in result) return result.output;
          if ('is_error' in result) throw new Error(result.error);
          const complete = globals?.[result.type] as
            | ((...args: unknown[]) => unknown)
            | undefined;
          if (!complete) {
            throw new Error(`runtime global ${result.type} is missing`);
          }
          await complete(...clone(result.args));
          return 'done';
        },
        async patchGlobals(patch: Record<string, unknown>) {
          const { [AX_INPUTS_PATCH_GLOBAL]: staged, ...rest } = patch;
          Object.assign(globals ?? {}, rest);
          if (globals && staged && typeof staged === 'object') {
            globals.inputs = Object.assign(
              (globals.inputs as Record<string, unknown>) ?? {},
              staged
            );
          }
        },
        inspectGlobals() {
          return JSON.stringify({ entries: [] });
        },
        snapshotGlobals() {
          return { version: 1, entries: [], bindings: clone(bindings) };
        },
        close() {},
      };
    },
  };
}

// The executor's turns, each as the call whose reply it used (its last).
function checkPromptLayout(
  name: string,
  layout: 'fresh' | 'append',
  records: JsonMap[]
): void {
  type Message = { role: string; content?: unknown; cache?: unknown };
  const turns = new Map<number, JsonMap>();
  const retried: [number, JsonMap][] = [];
  for (const record of records) {
    const identity = record.identity as JsonMap;
    if (identity.stage === 'executor') {
      const turn = identity.turn as number;
      const earlier = turns.get(turn);
      if (earlier) retried.push([turn, earlier]);
      turns.set(turn, record);
    }
  }
  const shape = (messages: Message[]) =>
    messages.map(({ role, content }) => JSON.stringify({ role, content }));
  // A turn asked again (a cut-off reply) sends the same prompt, at most with
  // a note added to its last message; the next turn continues from the last.
  for (const [turn, record] of retried) {
    const used = shape(turns.get(turn)!.messages as Message[]);
    const sent = shape(record.messages as Message[]);
    if (
      record.accepted !== false ||
      sent.length !== used.length ||
      sent.slice(0, -1).some((message, at) => used[at] !== message)
    ) {
      throw new Error(
        `${name}: executor turn ${turn} was asked again with another prompt`
      );
    }
  }
  const ordered = [...turns.entries()].sort(([a], [b]) => a - b);
  if (ordered.length < 3) {
    throw new Error(`${name}: the layout check needs three executor turns`);
  }
  ordered.forEach(([turn, record], index) => {
    const messages = record.messages as Message[];
    const roles = messages.map((message) => message.role).join(',');
    if (layout === 'fresh' || index === 0) {
      if (roles !== 'system,user') {
        throw new Error(
          `${name}: executor turn ${turn} is not rendered afresh`
        );
      }
      return;
    }
    const previous = ordered[index - 1]![1];
    const prefix = [
      ...shape(previous.messages as Message[]),
      JSON.stringify({ role: 'assistant', content: previous.reply }),
    ];
    const sent = shape(messages);
    if (
      sent.length !== prefix.length + 1 ||
      prefix.some((message, at) => sent[at] !== message) ||
      messages.at(-1)!.role !== 'user'
    ) {
      throw new Error(
        `${name}: executor turn ${turn} does not extend turn ${ordered[index - 1]![0]}`
      );
    }
  });
}

// ----- cases -----
type Case = {
  kind?: 'agent_streaming_forward' | 'agent_forward';
  signature?: string;
  input?: JsonMap;
  // Agent options the fixture spells as JSON; the runtime is always the
  // scripted one.
  options?: JsonMap;
  // Port-only agent options, added to the fixture's options but not passed
  // to TS: a port's opt-in to what TS always does.
  port_options?: JsonMap;
  forward_options?: JsonMap;
  features?: JsonMap;
  responses: ResponseSpec[];
  runtime_script: ScriptStep[];
  // Callbacks to record: used_memories, used_skills, citations, and the
  // playbook's onUpdate after run-end learning (its status only: the ports
  // word the failure feedback it carries in their own runtime terms).
  observers?: (
    | 'used_memories'
    | 'used_skills'
    | 'citations'
    | 'playbook_update'
  )[];
  // Attach a run control and record the run's lifecycle events (every event
  // with control_steer).
  control?: boolean;
  // Steer the run while this request (1-based) is in flight; the fixture
  // then pins every control event.
  control_steer?: { during_request: number; text: string };
  // The consumer stops the stream after this many deltas.
  stop_after_deltas?: number;
  // Pin the chat log's {name, stage} shape.
  chat_log_shape?: boolean;
  // Pin the clarification the run's AxAgentClarificationError carries.
  pin_clarification?: boolean;
  pin_clarification_state?: boolean;
  set_state?: JsonMap;
  // Substrings every port's request JSON must contain (ASCII only).
  request_contains?: string[];
  // Optimized components applied to the agent before the run.
  apply_components?: Record<string, string>;
  // Substrings a given request (0-based) must or must not contain (ASCII
  // only); checked against TS's request, then pinned for the ports.
  request_checks?: {
    decision?: boolean;
    index: number;
    contains?: string[];
    not_contains?: string[];
  }[];
  // Port-only: the ports keep the model's text for date fields without
  // parse_dates, where TS always parses them. TS runs the same case with the
  // date fields typed as strings, which gives that text; the fixture keeps the
  // date-typed signature and says why in its description.
  keeps_date_text?: string;
  // The ports' agent gets no runtime on the constructor and the scripted
  // runtime on the forward call, as the ports' examples pass one. TS's
  // agent(sig, {}) runs with its default JavaScript runtime; the extractor
  // gives TS the scripted runtime in its place.
  runtime_on_forward?: boolean;
  pin_stage_requests?: string[];
  forward_runs?: number;
  pin_context_map?: boolean;
  // Run in the real JavaScript engine and pin its runtime behavior.
  real_runtime?: boolean;
  // Port-only: TS passes a forward timeout (milliseconds) to every stage's
  // ai.chat. TS runs the case with that timeout, and the extractor checks each
  // chat call got it; the fixture gives the ports' forward timeoutMs, their
  // name for it until the next major version, and pins that each chat call
  // gets it.
  call_timeout_ms?: number;
  // Pin the stage identity (agent, stage, component, turn and run) that TS
  // attaches to every ai.chat call, in call order.
  stage_identity?: boolean;
  // Pin the turn records TS hands onTurnRecord, in call order: each model
  // call's stage identity, exact messages, reply, whether Ax took it, the
  // correction it sent back, and what the executed code returned.
  turn_records?: boolean;
  // TS's onTurnRecord throws this message on the first record: the run ends
  // with it.
  turn_record_error?: string;
  // Port-only: with onTurnRecord set, the ports' action log and trace must
  // still encode as JSON, and each logged create_session entry must carry
  // these options and no turn-record callback. TS logs no run options.
  logged_session_options?: JsonMap;
  // Check the executor's turn records against its prompt layout before the
  // fixture is written: 'fresh' renders each turn as a system and a user
  // message; 'append' sends the previous turn's prompt, its used reply and
  // one new user message.
  prompt_layout?: 'fresh' | 'append';
  // Pin the first request of each stage (distiller, executor, responder)
  // in full: every message's role and content, as each port must send them.
  first_requests?: boolean;
  decision_responses?: ResponseSpec[];
  decision_mode?: 'rank';
  stage_report?: boolean;
  // Why the fixture leaves out expected_request_roles.
  no_request_roles?: string;
};

// For a failure thrown after the answer parses (an assertion, as the citations
// check is), TS forward drops the failed answer and its correction once the
// next answer parses (response/nonStreaming.ts), so each retry sends one
// failed attempt; the ports' AxGen keeps them all. Two or more responder
// retries show it.
const RETRY_MEMORY_GAP =
  "the ports' non-streaming AxGen keeps every failed attempt and correction, where TS keeps the latest after an assertion failure";

const DATE_TYPES = /:(datetimeRange|dateRange|datetime|date)\b/g;

async function record(name: string, spec: Case): Promise<JsonMap | undefined> {
  const kind = spec.kind ?? 'agent_streaming_forward';
  const signature = spec.signature ?? 'question:string -> answer:string';
  const input = spec.input ?? { question: 'How long do refunds take?' };
  const features = spec.features ?? {
    functions: false,
    streaming: true,
    structured_outputs: false,
  };
  const transcript: string[] = [];
  const control = spec.control ? runControl() : undefined;
  const steer = spec.control_steer;
  const { ai, calls, chatOptions, prompts } = scriptedAI(
    spec.responses,
    features,
    transcript,
    (request) => {
      if (control && steer && request === steer.during_request) {
        control.steer(steer.text);
      }
    }
  );

  const observerCalls: JsonMap[] = [];
  const observe =
    (label: string) =>
    (payload: unknown): void => {
      transcript.push(label);
      observerCalls.push({ callback: label, payload: clone(payload) as Json });
    };
  const options: Record<string, unknown> = clone(spec.options ?? {});
  const selections: JsonMap[] = [];
  let decisionCalls: (() => number) | undefined;
  let decisionPrompts: (() => unknown[]) | undefined;
  if (spec.decision_responses) {
    const decisionFeatures =
      spec.decision_mode === 'rank'
        ? { ...features, structured_outputs: true }
        : features;
    const decision = scriptedAI(spec.decision_responses, decisionFeatures, []);
    decisionCalls = decision.calls;
    decisionPrompts = decision.prompts;
    options.decisionOptions = {
      ai: decision.ai,
      ...(spec.decision_mode ? { mode: spec.decision_mode } : {}),
    };
    options.onContextEvent = (event: JsonMap) => {
      if (event.kind === 'context_selection') selections.push(clone(event));
    };
  }
  // The fixture's functions carry no implementation; the scripted runtime
  // never calls them.
  if (Array.isArray(options.functions)) {
    const withFunc = (fn: Record<string, unknown>) => ({
      ...fn,
      func: async () => ({}),
    });
    options.functions = (options.functions as Record<string, unknown>[]).map(
      (item) =>
        Array.isArray(item.functions)
          ? {
              ...item,
              functions: (item.functions as Record<string, unknown>[]).map(
                withFunc
              ),
            }
          : withFunc(item)
    );
  }
  // The ports read scripted host skill search results from the options; TS
  // takes them as an onSkillsSearch callback.
  const skillSearchResults = options.skillSearchResults;
  if (skillSearchResults && typeof skillSearchResults === 'object') {
    const bySearch = skillSearchResults as Record<string, unknown[]>;
    options.onSkillsSearch = (searches: readonly string[]) =>
      searches.flatMap((search) => bySearch[search] ?? []);
    delete options.skillSearchResults;
  }
  for (const label of spec.observers ?? []) {
    if (label === 'used_memories') options.onUsedMemories = observe(label);
    if (label === 'used_skills') options.onUsedSkills = observe(label);
    if (label === 'citations') {
      const citations =
        options.citations && typeof options.citations === 'object'
          ? (options.citations as Record<string, unknown>)
          : {};
      options.citations = { ...citations, onCitations: observe(label) };
    }
    if (label === 'playbook_update') {
      const playbook =
        options.playbook && typeof options.playbook === 'object'
          ? (options.playbook as Record<string, unknown>)
          : {};
      options.playbook = {
        ...playbook,
        onUpdate: (result: { status: string }) =>
          observe(label)({ status: result.status }),
      };
    }
  }
  const tsSignature = spec.keeps_date_text
    ? signature.replace(DATE_TYPES, ':string')
    : signature;
  const ag = agent(tsSignature, {
    ...(options as object),
    ...(spec.forward_options?.nodeModels ? {} : { ai }),
    runtime: spec.real_runtime
      ? new AxJSRuntime()
      : scriptedRuntime(spec.runtime_script),
  } as never);
  if (spec.set_state) ag.setState({ version: 1, ...spec.set_state } as never);
  if (spec.apply_components) ag.applyOptimizedComponents(spec.apply_components);

  // These goldens exercise the capabilities shared with the generated ports.
  // Capture the whole, capability-matched prompt while running the actual actor.
  for (const actor of [ag.distiller, ag.executor]) {
    const hook = actor as unknown as { _buildActorInstruction(): string };
    hook._buildActorInstruction = () =>
      renderActorDefinition(actor, spec.real_runtime ?? false);
  }

  const forwardOptions: Record<PropertyKey, unknown> = clone(
    spec.forward_options ?? {}
  );
  if (spec.call_timeout_ms !== undefined) {
    forwardOptions.timeout = spec.call_timeout_ms;
  }
  const routedCalls: string[] = [];
  if (forwardOptions.nodeModels) {
    const targets = forwardOptions.nodeModels as Record<string, string>;
    forwardOptions.nodeModels = Object.fromEntries(
      Object.entries(targets).map(([path, key]) => [
        path,
        new Proxy(ai, {
          get(target, property) {
            const value = Reflect.get(target, property, target);
            if (property === 'chat')
              return (...args: unknown[]) => {
                routedCalls.push(key);
                return Reflect.apply(value, target, args);
              };
            return typeof value === 'function' ? value.bind(target) : value;
          },
        }),
      ])
    );
  }
  let stageReport: JsonMap | undefined;
  if (spec.forward_options?.skipDistiller) {
    forwardOptions[agentExecution] = { skipDistiller: true };
  }
  if (spec.stage_report) {
    forwardOptions.onRun = (report: {
      status: string;
      events: { path: string; status: string }[];
    }) => {
      stageReport = {
        status: report.status,
        events: report.events.map(({ path, status }) => ({ path, status })),
      };
    };
  }
  const turnRecords: JsonMap[] = [];
  if (spec.turn_records || spec.turn_record_error !== undefined) {
    forwardOptions.onTurnRecord = (record: unknown) => {
      if (spec.turn_record_error !== undefined) {
        throw new Error(spec.turn_record_error);
      }
      turnRecords.push(clone(record) as JsonMap);
    };
  }
  // The run lifecycle events, in order, with their paths; with a steer,
  // every event.
  const controlEvents: JsonMap[] = [];
  if (control) {
    const lifecycle = ['started', 'completed', 'failed', 'aborted'];
    control.onEvent(({ type, path }) => {
      if (steer || lifecycle.includes(type)) controlEvents.push({ type, path });
    });
    forwardOptions.control = control;
  }

  const deltas: JsonMap[] = [];
  // The request count when each forward run starts.
  const runStarts: number[] = [];
  let output: Json | undefined;
  let error: string | undefined;
  let clarification: Json | undefined;
  let clarificationState: JsonMap | undefined;
  try {
    if (kind === 'agent_forward' && spec.forward_runs !== undefined) {
      // Several forwards on the one agent; the output is each run's.
      const outputs: Json[] = [];
      for (let run = 0; run < spec.forward_runs; run++) {
        runStarts.push(calls());
        outputs.push(
          clone(
            (await ag.forward(
              ai,
              input as never,
              forwardOptions as never
            )) as Json
          )
        );
      }
      output = outputs;
    } else if (kind === 'agent_forward') {
      output = clone(
        (await ag.forward(ai, input as never, forwardOptions as never)) as Json
      );
    } else {
      for await (const delta of ag.streamingForward(
        ai,
        input as never,
        forwardOptions as never
      )) {
        deltas.push(clone(delta) as unknown as JsonMap);
        if (deltas.length === spec.stop_after_deltas) break;
      }
    }
  } catch (e) {
    error = (e as Error).message.split('\n')[0];
    if (spec.pin_clarification) {
      if (!(e instanceof AxAgentClarificationError)) throw e;
      clarification = clone(e.clarification) as Json;
    }
    if (spec.pin_clarification_state) {
      if (!(e instanceof AxAgentClarificationError)) throw e;
      const runtimeBindings = e.getState()?.runtimeBindings;
      if (!runtimeBindings)
        throw new Error(`${name}: no clarification bindings`);
      clarificationState = {
        runtimeBindings: clone(runtimeBindings) as JsonMap,
      };
    }
  }
  if (spec.set_state && error) throw new Error(`${name}: ${error}`);
  // Fire-and-forget observers settle before the fixture is written.
  await new Promise((resolve) => setTimeout(resolve, 0));

  const fixture: Record<string, unknown> = {
    kind: spec.real_runtime ? 'agent_runtime_real' : kind,
    ...(spec.real_runtime ? { runtime_engine: 'javascript' } : {}),
    signature,
    input,
    options: spec.runtime_on_forward
      ? { ...clone(spec.options ?? {}), ...clone(spec.port_options ?? {}) }
      : {
          ...clone(spec.options ?? {}),
          ...clone(spec.port_options ?? {}),
          runtime: { language: 'JavaScript' },
        },
    features,
    responses: spec.responses,
    ...(spec.real_runtime ? {} : { runtime_script: spec.runtime_script }),
    ...(spec.decision_responses
      ? {
          decision_responses: spec.decision_responses,
          expected_context_events_subset: selections,
          ...(spec.decision_mode
            ? {
                decision_mode: spec.decision_mode,
                expected_decision_requests: decisionCalls?.(),
              }
            : {}),
        }
      : {}),
    expected_request_count: calls(),
    expected_transcript: transcript,
  };
  if (spec.call_timeout_ms !== undefined) {
    const timeout = spec.call_timeout_ms;
    if (
      chatOptions.length === 0 ||
      chatOptions.some((options) => options.timeout !== timeout)
    ) {
      throw new Error(
        `${name}: TS did not pass the forward timeout to every ai.chat call`
      );
    }
    fixture.forward_options = {
      ...clone(spec.forward_options ?? {}),
      timeout,
    };
    fixture.expected_chat_options_all_subset = { timeoutMs: timeout };
    fixture.description = `An agent forward timeout reaches each of the ${chatOptions.length} stage ai.chat calls, as TS's forward timeout does (this extractor checks TS with timeout: ${timeout}).`;
  }
  if (spec.stage_identity) {
    const identities = chatOptions.map(
      (options) => (options.stageIdentity ?? null) as Json
    );
    if (identities.length === 0 || identities.some((value) => !value)) {
      throw new Error(
        `${name}: TS sent an ai.chat call without a stage identity`
      );
    }
    fixture.expected_chat_stage_identities = identities;
  }
  if (spec.turn_records) {
    if (turnRecords.length !== calls()) {
      throw new Error(
        `${name}: TS recorded ${turnRecords.length} turns for ${calls()} model calls`
      );
    }
    if (spec.prompt_layout) {
      checkPromptLayout(name, spec.prompt_layout, turnRecords);
    }
    fixture.expected_turn_records = turnRecords;
    // What each code stage's reply must carry, as getReplyContract says.
    const contracts = ag as unknown as {
      getReplyContract: (stage?: 'executor' | 'distiller') => Json;
    };
    fixture.expected_reply_contracts = {
      executor: clone(contracts.getReplyContract('executor')),
      distiller: clone(contracts.getReplyContract('distiller')),
    };
  }
  if (spec.turn_record_error !== undefined) {
    if (error !== spec.turn_record_error) {
      throw new Error(
        `${name}: TS ended with ${error ?? 'no error'}, not the onTurnRecord error`
      );
    }
    fixture.turn_record_error = spec.turn_record_error;
  }
  if (spec.logged_session_options) {
    if (!spec.turn_records) {
      throw new Error(`${name}: logged_session_options needs turn_records`);
    }
    fixture.expected_logged_session_options = clone(
      spec.logged_session_options
    );
  }
  if (spec.keeps_date_text) {
    if (kind !== 'agent_forward') {
      throw new Error(`${name}: keeps_date_text supports agent_forward only`);
    }
    fixture.description = spec.keeps_date_text;
  }
  for (const key of [
    ...(spec.call_timeout_ms === undefined
      ? (['forward_options'] as const)
      : []),
    'observers',
    'control',
    'control_steer',
    'runtime_on_forward',
    'stop_after_deltas',
  ] as const) {
    if (spec[key] !== undefined) fixture[key] = clone(spec[key]);
  }
  if (spec.stage_report) {
    if (!stageReport)
      throw new Error(`${name}: agent did not publish a stage report`);
    fixture.expected_stage_report = stageReport;
  }
  if (spec.observers) fixture.expected_observer_calls = observerCalls;
  if (spec.control) fixture.expected_control_events = controlEvents;
  if (kind === 'agent_streaming_forward') {
    fixture.expected_deltas = deltas;
    if (error === undefined && spec.stop_after_deltas === undefined) {
      // What a consumer merges: each index's deltas, starting over when the
      // version changes; the output is index 0 of the last version.
      let buffer: { version: number; index: number; delta: object }[] = [];
      let version = -1;
      for (const delta of deltas) {
        if (delta.version !== version) buffer = [];
        version = delta.version as number;
        buffer = mergeDeltas(buffer as never, clone(delta) as never) as never;
      }
      fixture.expected_output = clone(buffer[0]?.delta ?? {});
    }
  } else if (error === undefined) {
    fixture.expected_output = output;
  }
  if (spec.chat_log_shape) {
    fixture.expected_chat_log_shape = ag.getChatLog().map((entry) => ({
      name: entry.name ?? null,
      stage: entry.stage ?? null,
    }));
  }
  if (spec.forward_options?.nodeModels) {
    const routes = spec.forward_options.nodeModels as Record<string, string>;
    const keys = chatOptions.map(
      (o) => routes[`root/${(o.stageIdentity as { stage: string }).stage}`]
    );
    if (JSON.stringify(keys) !== JSON.stringify(routedCalls))
      throw new Error(
        `${name} did not run requested stages: ${JSON.stringify(routedCalls)}`
      );
    fixture.expected_request_contains = routedCalls;
  }
  if (spec.request_contains) {
    fixture.expected_request_contains = spec.request_contains;
  }
  if (spec.apply_components) {
    fixture.apply_components = clone(spec.apply_components) as Json;
  }
  if (spec.request_checks) {
    for (const check of spec.request_checks) {
      const requests = check.decision ? decisionPrompts?.() : prompts();
      const request = JSON.stringify(requests?.[check.index] ?? null);
      for (const text of check.contains ?? []) {
        if (!request.includes(text)) {
          throw new Error(`${name}: TS request ${check.index} lacks ${text}`);
        }
      }
      for (const text of check.not_contains ?? []) {
        if (request.includes(text)) {
          throw new Error(`${name}: TS request ${check.index} has ${text}`);
        }
      }
    }
    fixture.expected_request_checks = clone(spec.request_checks) as Json;
  }
  // Every request's message roles, in order: a steer lands where TS puts it.
  if (spec.no_request_roles === undefined) {
    fixture.expected_request_roles = (prompts() as JsonMap[][]).map((prompt) =>
      prompt.map((message) => message.role as Json)
    );
  }
  if (spec.forward_runs !== undefined) {
    fixture.forward_runs = Array.from({ length: spec.forward_runs }, () => ({
      input: clone(input),
    }));
  }
  if (spec.first_requests) {
    const firsts: JsonMap[] = [];
    const seen = new Set<string>();
    // With several runs, the first request of each stage in every run.
    const runOf = (index: number) =>
      runStarts.filter((start) => start <= index).length;
    transcript.forEach((entry, position) => {
      if (!entry.startsWith('request:')) return;
      const index = transcript
        .slice(0, position)
        .filter((item) => item.startsWith('request:')).length;
      const stage = entry.slice('request:'.length);
      const key = `${runOf(index)}:${stage}`;
      if (seen.has(key) && !spec.pin_stage_requests?.includes(stage)) return;
      seen.add(key);
      const messages = (
        prompts()[index] as { role: string; content: Json }[]
      ).map((message) => ({ role: message.role, content: message.content }));
      firsts.push({ index, stage, messages });
    });
    fixture.expected_stage_first_requests = firsts;
  }
  if (spec.pin_context_map) {
    const snapshot = (
      ag as unknown as {
        getContextMap: () =>
          | { snapshot: () => { text: string; scores?: Json; steps?: number } }
          | undefined;
      }
    )
      .getContextMap()
      ?.snapshot();
    if (!snapshot) throw new Error(`${name}: the agent has no context map`);
    fixture.expected_exported_state_subset = {
      context_map: {
        text: snapshot.text,
        scores: snapshot.scores ?? {},
        steps: snapshot.steps ?? 0,
      },
    };
  }
  if (error !== undefined) {
    fixture.expected_error_contains = error;
  }
  if (clarification !== undefined) {
    fixture.expected_clarification = clarification;
  }
  if (clarificationState)
    fixture.expected_clarification_state = clarificationState;
  if (spec.set_state) fixture.set_state = spec.set_state;
  writeFixture(name, fixture, spec.real_runtime ? realOutDir : outDir);
  return clarificationState;
}

// ----- scripted helpers -----
const actor = (code: string): ResponseSpec => ({
  content: JSON.stringify({ javascriptCode: code }),
});
const text = (content: string, finish = false): ChunkSpec => ({
  results: [
    finish
      ? { index: 0, content, finish_reason: 'stop' }
      : { index: 0, content },
  ],
});
const streamed = (...chunks: ChunkSpec[]): ResponseSpec => ({
  stream: chunks,
});
const step = (
  code: string,
  type: Extract<ScriptStep['result'], { type: unknown }>['type'],
  ...args: Json[]
): ScriptStep => ({ expected_code: code, result: { type, args } });

const DISTILL = 'final("Answer the question", {})';
const EXECUTE =
  'final("Answer the question", {policy: "Refunds take 30 days."})';
const EVIDENCE: JsonMap = { policy: 'Refunds take 30 days.' };
const baseRuntime = (): ScriptStep[] => [
  step(DISTILL, 'final', 'Answer the question', {}),
  step(EXECUTE, 'final', 'Answer the question', EVIDENCE),
];
const baseActors = (): ResponseSpec[] => [actor(DISTILL), actor(EXECUTE)];
// Replies with no code field label (agent-forward-plain-text-executor-reply).
const TWO_FENCES = '```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```';
// An executor run of four turns for the prompt layout fixtures: one that
// prints, one refused, one that prints, then final(). With cutOff, the third
// turn is cut off twice first.
const layoutActors = (cutOffTwice = false): ResponseSpec[] => [
  actor(DISTILL),
  actor('console.log(15 + 15)'),
  actor(TWO_FENCES),
  ...(cutOffTwice ? [cutOff(), cutOff()] : []),
  actor('console.log("days")'),
  actor(EXECUTE),
  { content: 'Answer: Refunds take 30 days.' },
];
const CRM_LOOKUP: JsonMap = {
  namespace: 'crm',
  description: 'Customer records',
  functions: [
    {
      name: 'lookup',
      description: 'Look up a customer by id',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  ],
};
// Executor turns whose results carry more than their code's output: a tool
// call (its result, the console line and the new runtime binding), then a
// console line, then the final.
const layoutRealActors = (): ResponseSpec[] => [
  actor('final("Answer the question", {})'),
  actor(
    "const found = await crm.lookup({ id: 'c-1' }); console.log('found', JSON.stringify(found))"
  ),
  actor("console.log('days', 30)"),
  actor('final("Answer the question", { answer: "30 days" })'),
  { content: 'Answer: Refunds take 30 days.' },
];
const layoutRuntime = (): ScriptStep[] => [
  step(DISTILL, 'final', 'Answer the question', {}),
  { expected_code: 'console.log(15 + 15)', result: { output: '30' } },
  { expected_code: 'console.log("days")', result: { output: 'days' } },
  step(EXECUTE, 'final', 'Answer the question', EVIDENCE),
];
// A reply the output limit cut off, with the text that arrived before it.
const cutOff = (content = ''): ResponseSpec => ({
  results: [{ index: 0, content, finish_reason: 'length' }],
});

const RESPOND =
  'respond("Refunds take 30 days.", {policy: "Refunds take 30 days."})';
const CLARIFY = 'askClarification("Which order do you mean?")';
const answerStream = (): ResponseSpec =>
  streamed(text('Answer: Refunds '), text('take 30 '), text('days.', true));
const citedStream = (citations: string): ResponseSpec =>
  streamed(
    text('Answer: Refunds '),
    text('take 30 days.\n'),
    text(`Evidence Citations: ${citations}`, true)
  );
const cited = (citations: string): ResponseSpec => ({
  content: `Answer: Refunds take 30 days.\nEvidence Citations: ${citations}`,
});
// The context-map distiller and cartographer answer in the text contract;
// each takes a distiller answer and the cartographer's operations.
const contextMapUpdate = (
  distiller: string,
  operations: JsonMap[]
): ResponseSpec[] => [
  { content: distiller },
  { content: `Operations: ${JSON.stringify(operations)}` },
];
const contextMapRun = (update: ResponseSpec[]): ResponseSpec[] => [
  ...baseActors(),
  { content: 'Answer: Refunds take 30 days.' },
  ...update,
];
// A map written by the ports before 25.0.0: every header, unpadded ids, no
// blank lines and no trailing newline.
const LEGACY_MAP =
  '## CONTEXT ROADMAP\n## CONTEXT UNDERSTANDING\n[cu-1] Orders ship weekly\n## DOMAIN CONSTANTS\n## PARSING SCHEMA\n## REUSABLE RESULTS\n[rr-2] Refund window = 30 days\n## ERROR PATTERNS';

// The context-map distiller and cartographer answer as JSON objects.
const contextMapTurns = (): ResponseSpec[] => [
  {
    content: JSON.stringify({
      diagnosis: 'refund window is reusable',
      itemTags: {},
    }),
  },
  {
    content: JSON.stringify({
      operations: [
        {
          type: 'ADD',
          section: 'reusable_results',
          content: 'Refund window = 30 days',
        },
      ],
    }),
  },
];

// Run-end playbook learning: the executor's first turn fails at runtime and
// its second finishes, so the run carries one failure signal; the playbook's
// reflector and curator then answer after the responder.
const LOOKUP = 'lookupPolicy()';
const playbookRuntime = (): ScriptStep[] => [
  step(DISTILL, 'final', 'Answer the question', {}),
  {
    expected_code: LOOKUP,
    result: {
      is_error: true,
      kind: 'error',
      error_category: 'runtime_error',
      error: 'lookupPolicy is not defined',
    },
  },
  step(EXECUTE, 'final', 'Answer the question', EVIDENCE),
];
const playbookActors = (): ResponseSpec[] => [
  actor(DISTILL),
  actor(LOOKUP),
  actor(EXECUTE),
];
const playbookTeacher = (): ResponseSpec[] => [
  {
    content: [
      'Reasoning: The executor called a helper that does not exist.',
      'Error Identification: lookupPolicy is not defined.',
      'Root Cause Analysis: The executor assumed a helper without checking.',
      'Correct Approach: Read the policy from the evidence.',
      'Key Insight: Check that a helper exists before calling it.',
      'Bullet Tags: []',
    ].join('\n'),
  },
  {
    content: [
      'Reasoning: One avoidance rule covers the failure.',
      'Operations: [{"type":"ADD","section":"failures_to_avoid","content":"Check that a helper exists before calling it."}]',
    ].join('\n'),
  },
];

// A datetime output: TS parses it into a Date, which JSON gives as an ISO
// string; the ports do the same with parse_dates on the agent or the call.
const DATED = 'question:string -> answer:string, when:datetime';
const datedAnswer = (): ResponseSpec => ({
  content:
    'Answer: Refunds take 30 days.\nWhen: 2024-05-09 14:30 America/New_York',
});
const datedStream = (): ResponseSpec =>
  streamed(
    text('Answer: Refunds '),
    text('take 30 days.\nWhen: 2024-05-09 '),
    text('14:30 America/New_York', true)
  );

mkdirSync(outDir, { recursive: true });
mkdirSync(realOutDir, { recursive: true });

// Grouped tools with explicit namespaces (TS files flat functions under
// `utils`, the ports under `tools`): one always-included module and one
// discoverable one, with parameter and return schemas. Each schema declares
// its properties in sorted order, since the fixture sync sorts object keys
// and TS renders a tool's arguments in declared order.
const TOOL_GROUPS: JsonMap[] = [
  {
    namespace: 'db',
    title: 'Database',
    selectionCriteria: 'Customer records',
    alwaysInclude: true,
    functions: [
      {
        name: 'lookup',
        description: 'Look up a customer by id',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            include: { type: 'array', items: { type: 'string' } },
          },
          required: ['id'],
        },
        returns: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            tier: { enum: ['gold', 'silver'] },
          },
        },
      },
    ],
  },
  {
    namespace: 'web',
    title: 'Web',
    selectionCriteria: 'Public pages',
    functions: [
      {
        name: 'search',
        description: 'Search public pages',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            size: { type: ['number', 'null'] },
          },
          required: ['query'],
        },
      },
    ],
  },
];

// Flat functions, each filed under its own namespace (TS fn().namespace()),
// with the namespaces interleaved and in neither name nor namespace order.
// Every one names its namespace: a flat function without one is
// `utils.<name>` in TS and `tools.<name>` in the ports.
const FLAT_NAMESPACED: JsonMap[] = [
  {
    name: 'search',
    namespace: 'web',
    description: 'Search public pages',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'lookup',
    namespace: 'crm',
    description: 'Look up a customer by id',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'fetch',
    namespace: 'web',
    description: 'Fetch a public page',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
  },
];

const cases: Record<string, Case> = {
  // ----- each stage's first request, in full -----
  'agent-first-requests-base': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  'agent-first-requests-tools': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', functions: TOOL_GROUPS },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  'agent-first-requests-flat-namespace': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', functions: FLAT_NAMESPACED },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  'agent-first-requests-context-field': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: 'question:string, policyDoc:string -> answer:string',
    input: {
      question: 'How long do refunds take?',
      policyDoc:
        'Refunds take 30 days after approval. Store credit is instant.',
    },
    options: { directResponse: 'off', contextFields: ['policyDoc'] },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  'agent-first-requests-skills': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      skills: [
        {
          id: 'refunds',
          name: 'Refund policy',
          description: 'How refunds work',
          content: 'Refunds settle in 30 days; quote the policy.',
        },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  ...Object.fromEntries(
    (['budget', 'unneeded', 'unavailable'] as const).map((outcome) => [
      `agent-context-selection-${outcome}`,
      {
        kind: 'agent_forward',
        options: {
          directResponse: 'off',
          maxSubAgentCalls: outcome === 'budget' ? 0 : 2,
          memoriesCatalog: [{ id: 'unused', content: 'An unused memory.' }],
        },
        features: {
          functions: false,
          streaming: false,
          structured_outputs: false,
        },
        decision_responses:
          outcome === 'unavailable'
            ? []
            : [{ content: 'Needs Context: false\nUse 0: true' }],
        responses: [
          ...baseActors(),
          { content: 'Answer: Refunds take 30 days.' },
        ],
        runtime_script: baseRuntime(),
        first_requests: true,
      },
    ])
  ),
  ...Object.fromEntries(
    (['ranked', 'unavailable'] as const).map((outcome) => [
      `agent-decision-advisory-${outcome}`,
      {
        kind: 'agent_forward',
        input: { question: 'Get the refund invoice status for me.' },
        options: {
          directResponse: 'off',
          functionDiscovery: true,
          relevanceRanking: { topK: 1, decisionTimeoutMs: 10000 },
          functions: [
            {
              namespace: 'billing',
              description: 'Invoice details and refunds',
              functions: [
                {
                  name: 'refund',
                  description: 'Find a refund invoice',
                  parameters: { type: 'object', properties: {}, required: [] },
                },
                {
                  name: 'statement',
                  description: 'Find an invoice statement',
                  parameters: { type: 'object', properties: {}, required: [] },
                },
              ],
            },
            {
              namespace: 'weather',
              description: 'Forecasts and current weather',
              functions: [
                {
                  name: 'forecast',
                  description: 'Find the weather forecast',
                  parameters: { type: 'object', properties: {}, required: [] },
                },
                {
                  name: 'conditions',
                  description: 'Find current conditions',
                  parameters: { type: 'object', properties: {}, required: [] },
                },
              ],
            },
          ],
          skillsCatalog: [
            {
              id: 'billing-private',
              name: 'Refund policy',
              description: 'How refunds work',
              content: 'Find invoice refunds first',
            },
            {
              id: 'weather-private',
              name: 'Weather policy',
              description: 'Weather report guide',
              content: 'Prepare a forecast',
            },
          ],
          memoriesCatalog: [
            {
              id: 'invoice-private',
              content: 'The invoice refund policy gives status in 30 days.',
            },
          ],
        },
        features: {
          functions: false,
          streaming: false,
          structured_outputs: false,
        },
        decision_mode: 'rank',
        decision_responses:
          outcome === 'unavailable'
            ? []
            : [
                {
                  content: JSON.stringify(
                    Object.fromEntries(
                      [0.1, 0.97, 0.1, 0.92, 0.82].map((probability, i) => [
                        `check${i}`,
                        { status: 'answered', probability },
                      ])
                    )
                  ),
                },
                {
                  content: JSON.stringify(
                    Object.fromEntries(
                      [0.95, 0.15].map((probability, i) => [
                        `check${i}`,
                        { status: 'answered', probability },
                      ])
                    )
                  ),
                },
              ],
        responses: [
          ...baseActors(),
          { content: 'Answer: Refunds take 30 days.' },
        ],
        runtime_script: baseRuntime(),
        request_checks: [
          ...(outcome === 'ranked'
            ? [
                {
                  decision: true,
                  index: 0,
                  contains: ['Weather policy'],
                  not_contains: [
                    'billing-private',
                    'weather-private',
                    'invoice-private',
                    'Prepare a forecast',
                  ],
                },
                {
                  decision: true,
                  index: 1,
                  contains: [
                    'Find the weather forecast',
                    'Find current conditions',
                  ],
                  not_contains: [
                    'Find a refund invoice',
                    'Find an invoice statement',
                    'invoice-private',
                  ],
                },
              ]
            : []),
          {
            index: 1,
            contains:
              outcome === 'unavailable'
                ? ['Relevance Hints:', '`billing`', '`billing-private`']
                : [
                    'Relevance Hints:',
                    'Tools to inspect after discovery',
                    'weather.forecast',
                    '`weather-private`',
                    '`invoice-private`',
                  ],
          },
        ],
      } satisfies Case,
    ])
  ),
  'agent-context-selection-host-guide': {
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      skillsCatalog: [
        { id: 'refund', name: 'Refund guide', description: 'Current terms' },
      ],
      skillSearchResults: {
        refund: [
          {
            id: 'refund',
            name: 'Refund guide',
            content: 'Resolve with the current settlement policy.',
          },
          {
            id: 'other',
            name: 'Other guide',
            content: 'Unrequested guide must stay out.',
          },
        ],
      },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    decision_responses: [{ content: 'Needs Context: true\nUse 0: true' }],
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  },
  'agent-context-selection': {
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      functionDiscovery: true,
      functions: [
        {
          namespace: 'billing',
          functions: [
            {
              name: 'lookup',
              description: 'Find settlement status',
              parameters: { type: 'object', properties: {}, required: [] },
            },
          ],
        },
      ],
      skillsCatalog: [
        {
          id: 'refund',
          name: 'Refund procedure',
          description: 'Settlement times',
          content: 'Quote the settlement policy.',
        },
      ],
      memoriesCatalog: [
        { id: 'duration', content: 'Settlement takes 30 days.' },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    decision_responses: [
      { content: 'Needs Context: true\nUse 0: true\nUse 1: true\nUse 2: true' },
    ],
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  },
  'agent-first-requests-discovery': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      functionDiscovery: true,
      functions: TOOL_GROUPS,
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  'agent-first-requests-memories': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      memoriesCatalog: [
        { id: 'mem-refunds', content: 'Refunds settle in 30 days.' },
        { id: 'mem-credit', content: 'Store credit is instant.' },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  'agent-first-requests-skills-catalog': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      skillsCatalog: [
        {
          id: 'shipping',
          name: 'Shipping policy',
          description: 'How shipping works',
          content: 'Orders ship in 2 days.',
        },
        {
          id: 'refunds',
          name: 'Refund policy',
          description: 'How refunds work',
          content: 'Refunds settle in 30 days; quote the policy.',
        },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // A catalog listed without skill bodies (the host loads them through
  // onSkillsSearch) still shows under Available Skills in both actor stages.
  'agent-first-requests-skills-catalog-listed': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      skillSearchResults: {},
      skillsCatalog: [
        {
          id: 'shipping',
          name: 'Shipping policy',
          description: 'How shipping works',
        },
        { id: 'refunds', name: 'Refund policy' },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // responderMemories: the responder gets the run's memories as an optional
  // Memories input ahead of Context Data.
  'agent-first-requests-responder-memories': legacyCompletionFixture({
    kind: 'agent_forward',
    input: {
      question: 'How much is the refund?',
      memories: [
        { id: 'units', content: 'Always use metric units.' },
        { id: 'currency', content: 'Quote amounts in EUR.' },
      ],
    },
    options: {
      directResponse: 'off',
      responderMemories: true,
      memoriesCatalog: [
        { id: 'mem-refunds', content: 'Refunds settle in 30 days.' },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: 30 EUR.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // Two forwards with a context map: each run's distiller reads the map, and
  // after each run its distiller and cartographer update it (an ADD, then a
  // REPLACE and an ADD by section title).
  'agent-first-requests-context-map': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      contextMap: {
        map: '## CONTEXT UNDERSTANDING\n[cu-1] Orders ship weekly',
      },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      ...contextMapRun(
        contextMapUpdate(
          'Diagnosis: refund window is reusable\nItem Tags: {"cu-1": "helpful"}',
          [
            {
              type: 'ADD',
              section: 'reusable_results',
              content: 'Refund window = 30 days',
            },
          ]
        )
      ),
      ...contextMapRun(
        contextMapUpdate(
          'Diagnosis: shipping cadence refined\nItem Tags: {"cu-1": "stale", "rr-00002": "helpful"}',
          [
            {
              type: 'replace',
              item_id: 'cu-1',
              content: 'Orders ship every Monday',
            },
            {
              type: 'add',
              section: 'Domain Constants',
              content: 'Refund window: 30 days',
            },
          ]
        )
      ),
    ],
    runtime_script: [...baseRuntime(), ...baseRuntime()],
    forward_runs: 2,
    first_requests: true,
    pin_stage_requests: ['context_map'],
    pin_context_map: true,
  }),
  // No map: TS starts from its template of every section.
  'agent-first-requests-context-map-template': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', contextMap: {} },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: contextMapRun(
      contextMapUpdate('Diagnosis: nothing reusable yet', [])
    ),
    runtime_script: baseRuntime(),
    first_requests: true,
    pin_stage_requests: ['context_map'],
    pin_context_map: true,
  }),
  // A map in the ports' pre-25.0.0 format loads, keeps its items, numbers new
  // ids after them and is normalized by the update.
  'agent-context-map-legacy-text': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', contextMap: { map: LEGACY_MAP } },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: contextMapRun(
      contextMapUpdate('Item Tags: {"rr-2": "helpful"}', [
        {
          type: 'ADD',
          section: 'reusable_results',
          content: 'Store credit is instant',
        },
      ])
    ),
    runtime_script: baseRuntime(),
    request_contains: ['[rr-2] Refund window = 30 days'],
    pin_context_map: true,
  }),
  // The map's budget: an item tagged harmful goes first.
  'agent-context-map-evict': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      contextMap: {
        map: {
          version: 1,
          text: '## CONTEXT UNDERSTANDING\n[cu-1] stale low value note about nothing useful at all here\n[cu-2] France is in Europe',
          maxChars: 70,
          infiniteEvolve: true,
          steps: 0,
          scores: {},
        },
      },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: contextMapRun(
      contextMapUpdate('Item Tags: {"cu-1": "harmful"}', [])
    ),
    runtime_script: baseRuntime(),
    pin_context_map: true,
  }),
  // A finite map past its evolve steps is read but not updated.
  'agent-context-map-read': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      contextMap: {
        map: {
          version: 1,
          text: '## REUSABLE RESULTS\n[rr-1] France capital is Paris',
          infiniteEvolve: false,
          evolveSteps: 0,
          steps: 5,
          scores: {},
        },
      },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    request_contains: ['[rr-1] France capital is Paris'],
    pin_context_map: true,
  }),
  // A map given as text: the scores follow the tags and an ADD lands in its
  // own new section.
  'agent-context-map-config': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      contextMap: {
        map: '## DOMAIN CONSTANTS\n[dc-1] official capitals preferred',
      },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: contextMapRun(
      contextMapUpdate('Item Tags: {"dc-1": "helpful"}', [
        {
          type: 'ADD',
          section: 'context_understanding',
          content: 'France resolves to Paris',
        },
      ])
    ),
    runtime_script: baseRuntime(),
    pin_context_map: true,
  }),
  // TS's own AxJSRuntime runs the model's code: variables of several types
  // made by the distiller, what console.log prints, the live runtime state
  // each stage sees (the executor shares the distiller's session), the
  // evidence summary and the runtime's usage instructions.
  'agent-cached-dynamic-stage-prompts': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', contextCache: {} },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  'agent-cached-dynamic-stage-streaming': {
    options: {
      directResponse: 'off',
      contextCache: { cacheBreakpoint: 'after-examples' },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  },
  'agent-runtime-real-ts-rejected-initializer': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor('final("Read the current page", {})'),
      actor('var page = { cursor: "next" }; console.log(page.cursor)'),
      actor(
        'var page = await Promise.reject(new Error("temporary")); var skipped = 1;'
      ),
      actor(
        'final("Report the saved page", { page, skipped: typeof skipped })'
      ),
      { content: 'Answer: next' },
    ],
    runtime_script: [],
    real_runtime: true,
    first_requests: true,
    pin_stage_requests: ['responder'],
  }),
  'agent-runtime-real-ts-batch-argument-check': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      functionDiscovery: false,
      functions: [CRM_LOOKUP],
    },
    port_options: { callable_results: { 'crm.lookup': { value: {} } } },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor('final("Look up records", {})'),
      actor(
        'var results = await batch([{ name: "crm.lookup", args: { id: 7 } }, { name: "crm.lookup", args: ["c-1"] }]);'
      ),
      actor(
        'final("Report both outcomes", { statuses: results.map(x => x.status) })'
      ),
      { content: 'Answer: rejected, fulfilled' },
    ],
    runtime_script: [],
    real_runtime: true,
    first_requests: true,
    pin_stage_requests: ['responder'],
  }),
  'agent-runtime-real-ts-guarded-var': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor('final("Read the entries", {})'),
      actor(
        'if (typeof entries === "undefined") { var entries = [], offset = 0; } while (offset < 2) { const value = await Promise.resolve(offset); entries.push(value); offset++; } console.log(entries.length)'
      ),
      actor(
        'final("Report the entries", { entries, local: typeof value, offset })'
      ),
      { content: 'Answer: 0 and 1' },
    ],
    runtime_script: [],
    real_runtime: true,
    first_requests: true,
    pin_stage_requests: ['responder'],
  }),
  'agent-runtime-real-ts-live-state': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(
        "const kept = 41; var items = [1, 2, 3, 4]; bare = { a: 1, b: 'x' }; let label = 'refunds'; console.log('seen', kept, items.length)"
      ),
      actor('final("Answer the question", { kept })'),
      actor('console.log(kept + 1, items.length, typeof bare, label)'),
      actor('final("Answer the question", { answer: String(kept + 1) })'),
      { content: 'Answer: 42' },
    ],
    runtime_script: [],
    real_runtime: true,
    first_requests: true,
    pin_stage_requests: ['distiller', 'executor'],
  }),
  // TS's AxJSRuntime again: a distiller turn that makes no variable (the
  // live state has no user variables) and a final with empty evidence (the
  // executor still sees the distilledContext global).
  'agent-runtime-real-ts-no-user-variables': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor("console.log('checked')"),
      actor('final("Answer the question", {})'),
      actor('console.log(Object.keys(distilledContext).length)'),
      actor('final("Answer the question", { answer: "none" })'),
      { content: 'Answer: none' },
    ],
    runtime_script: [],
    real_runtime: true,
    first_requests: true,
    pin_stage_requests: ['distiller', 'executor'],
  }),
  // Turn records from a real engine: each call's record carries what the
  // engine printed for the code it ran, a printed line, or "(no output)".
  'agent-runtime-real-turn-records': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor("console.log('checked')"),
      actor('final("Answer the question", {})'),
      actor('final("Answer the question", { answer: "none" })'),
      { content: 'Answer: none' },
    ],
    runtime_script: [],
    real_runtime: true,
    turn_records: true,
  }),
  // The append layout in the real JavaScript runtime: each later executor
  // turn extends the one before with everything the turn added to the action
  // log (a tool result, console lines, new runtime bindings). The fresh twin
  // pins the same run's default layout.
  'agent-runtime-real-prompt-layout-append': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      promptLayout: 'append',
      functionDiscovery: false,
      functions: [CRM_LOOKUP],
    },
    port_options: { callable_results: { 'crm.lookup': { value: {} } } },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: layoutRealActors(),
    runtime_script: [],
    real_runtime: true,
    turn_records: true,
    prompt_layout: 'append',
  }),
  'agent-runtime-real-prompt-layout-fresh': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      functionDiscovery: false,
      functions: [CRM_LOOKUP],
    },
    port_options: { callable_results: { 'crm.lookup': { value: {} } } },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: layoutRealActors(),
    runtime_script: [],
    real_runtime: true,
    turn_records: true,
    prompt_layout: 'fresh',
  }),
  // Two forwards on one agent: each stage of the second run restores its own
  // earlier actions and says so.
  'agent-first-requests-second-forward': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      ...baseActors(),
      { content: 'Answer: Refunds take 30 days.' },
      ...baseActors(),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: [...baseRuntime(), ...baseRuntime()],
    forward_runs: 2,
    first_requests: true,
  }),
  // An oversized input that is not a context field: autoUpgrade keeps it in
  // the runtime and gives the actors and the responder a truncated preview.
  'agent-first-requests-auto-promotion': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: 'document:string, question:string -> answer:string',
    input: {
      document: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
      question: 'How long do refunds take?',
    },
    options: {
      directResponse: 'off',
      autoUpgrade: {
        contextFields: { promoteAboveChars: 20, previewChars: 8 },
      },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // The other promotion modes: an oversized json value previews as its JSON,
  // an optional array is left out of the prompt, and a required array stays
  // inline. Input names in sorted order: the fixture sync sorts input keys,
  // and the context metadata lists the inputs in their order.
  'agent-first-requests-auto-promotion-modes': legacyCompletionFixture({
    kind: 'agent_forward',
    signature:
      'question:string, record:json, remarks?:string[], tags:string[] -> answer:string',
    input: {
      question: 'Refunds?',
      // Keys in sorted order: the fixture sync sorts nested object keys.
      record: { days: 30, id: 'order-1234', status: 'refunded' },
      remarks: ['first long note here', 'second long note here'],
      tags: ['billing-and-refunds', 'priority-customer'],
    },
    options: {
      directResponse: 'off',
      autoUpgrade: {
        contextFields: { promoteAboveChars: 20, previewChars: 8 },
      },
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // ----- an actor reply cut off at the output limit -----
  // TS's forwardWithCutOffRetry (agentInternal/cutOffReply.ts): the turn asks
  // again, up to three more times.
  'agent-forward-cut-off-reply-retried': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(DISTILL),
      cutOff(),
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
  }),
  // Three cut-off replies, the most a turn recovers from. Every executor
  // request is pinned: the first retry's prompt is the first request's, and
  // the second and third carry the note after the action log.
  'agent-forward-cut-off-reply-note': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(DISTILL),
      cutOff(),
      cutOff(),
      cutOff(),
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    first_requests: true,
    pin_stage_requests: ['executor'],
  }),
  // A reply that stays cut off fails the run after four calls, with the
  // generation's own error.
  'agent-forward-cut-off-reply-exhausted': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [actor(DISTILL), cutOff(), cutOff(), cutOff(), cutOff()],
    runtime_script: [step(DISTILL, 'final', 'Answer the question', {})],
  }),
  // A cut-off reply whose text still parses is cut off all the same: its code
  // does not run, and the turn asks again.
  'agent-forward-cut-off-reply-with-content': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(DISTILL),
      cutOff(JSON.stringify({ javascriptCode: 'console.log("partial")' })),
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
  }),
  // A cut-off reply whose text does not parse is cut off too, not a missing
  // field: the turn asks again with the same prompt and no correction. The
  // executor's requests are pinned, so a correction would show.
  'agent-forward-cut-off-reply-unparseable-label': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(DISTILL),
      cutOff('Javascript Code:'),
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    first_requests: true,
    pin_stage_requests: ['executor'],
  }),
  'agent-forward-cut-off-reply-unparseable-json': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(DISTILL),
      cutOff('{"javascriptCode":"console.log(\\"part'),
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    first_requests: true,
    pin_stage_requests: ['executor'],
  }),
  // The distiller's turn recovers the same way; its requests are pinned.
  'agent-forward-cut-off-reply-distiller': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      cutOff(),
      cutOff(),
      actor(DISTILL),
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    first_requests: true,
    pin_stage_requests: ['distiller'],
  }),
  // A truncated tool-call payload, as TS reports it, is retried too.
  'agent-forward-cut-off-reply-function-arguments': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(DISTILL),
      {
        error: {
          type: 'plain',
          message: 'Invalid function arguments: {"javascriptCode": "co',
        },
      },
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
  }),
  // Any other failure ends the run at once.
  'agent-forward-cut-off-reply-other-error': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      actor(DISTILL),
      { error: { type: 'plain', message: 'Upstream model unavailable' } },
    ],
    runtime_script: [step(DISTILL, 'final', 'Answer the question', {})],
  }),
  // TS's Synthesizer (src/ax/agent/synthesizer.ts) retries a cut-off
  // responder reply too, unchanged: the run finishes on the second answer.
  'agent-forward-cut-off-reply-responder': {
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      ...baseActors(),
      cutOff('Answer: Refunds take'),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
  },
  // A responder reply that stays cut off fails the run after four calls.
  'agent-forward-cut-off-reply-responder-exhausted': {
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [
      ...baseActors(),
      cutOff('Answer: Refunds'),
      cutOff('Answer: Refunds'),
      cutOff('Answer: Refunds'),
      cutOff('Answer: Refunds'),
    ],
    runtime_script: baseRuntime(),
  },
  // Streamed, the cut-off reply has already sent part of its answer; the
  // retry streams under the next version, so a consumer drops the partial one.
  'agent-streaming-forward-cut-off-reply-responder': {
    options: { directResponse: 'off' },
    responses: [
      ...baseActors(),
      streamed(text('Answer: Refunds '), {
        results: [{ index: 0, content: 'take', finish_reason: 'length' }],
      }),
      answerStream(),
    ],
    runtime_script: baseRuntime(),
  },
  // Each actor stage's optimized instruction (ctx.root:: for the distiller,
  // task.root:: for the executor) reaches only that stage's prompt, as TS's
  // agent applies them (src/ax/agent/agentInternal/coordinator.ts).
  'agent-forward-stage-instruction-components': {
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    apply_components: {
      'ctx.root::instruction': 'DISTILLER RULE: keep only cited evidence.',
      'task.root::instruction': 'EXECUTOR RULE: cite the policy.',
    },
    request_checks: [
      {
        index: 0,
        contains: ['DISTILLER RULE: keep only cited evidence.'],
        not_contains: ['EXECUTOR RULE: cite the policy.'],
      },
      {
        index: 1,
        contains: ['EXECUTOR RULE: cite the policy.'],
        not_contains: ['DISTILLER RULE: keep only cited evidence.'],
      },
    ],
  },
  // The streaming forward shares the actor loop.
  'agent-streaming-forward-cut-off-reply-retried': {
    options: { directResponse: 'off' },
    responses: [actor(DISTILL), cutOff(), actor(EXECUTE), answerStream()],
    runtime_script: baseRuntime(),
  },
  // ----- streaming -----
  'agent-streaming-forward-plain': {
    options: { directResponse: 'off' },
    responses: [...baseActors(), answerStream()],
    runtime_script: baseRuntime(),
    chat_log_shape: true,
  },
  'agent-streaming-forward-direct-respond': {
    stage_report: true,
    responses: [actor(RESPOND), answerStream()],
    runtime_script: [
      step(RESPOND, 'respond', 'Refunds take 30 days.', EVIDENCE),
    ],
    chat_log_shape: true,
  },
  'agent-forward-stage-graph-skip-distiller': {
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    forward_options: { skipDistiller: true },
    stage_report: true,
    responses: [actor(EXECUTE), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: [step(EXECUTE, 'final', 'Refunds take 30 days.', EVIDENCE)],
  },
  'agent-forward-stage-graph-keeps-context': {
    kind: 'agent_forward',
    signature: 'question:string, notes:string -> answer:string',
    input: { question: 'What is the policy?', notes: 'Refunds take 30 days.' },
    options: { directResponse: 'off', contextFields: ['notes'] },
    forward_options: { skipDistiller: true },
    stage_report: true,
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-clarification': {
    options: { directResponse: 'off' },
    responses: [actor(CLARIFY)],
    runtime_script: [
      step(CLARIFY, 'askClarification', 'Which order do you mean?'),
    ],
  },
  // TS's clarification error carries the {question, ...} form; the ports
  // carry it with clarificationShape: 'structured'.
  'agent-streaming-forward-clarification-structured': {
    options: { directResponse: 'off' },
    responses: [actor(CLARIFY)],
    runtime_script: [
      step(CLARIFY, 'askClarification', 'Which order do you mean?'),
    ],
    pin_clarification: true,
  },
  'agent-forward-clarification-structured': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    responses: [actor(CLARIFY)],
    runtime_script: [
      step(CLARIFY, 'askClarification', 'Which order do you mean?'),
    ],
    pin_clarification: true,
  }),
  'agent-streaming-forward-citations': {
    options: { directResponse: 'off', citations: {} },
    observers: ['citations'],
    responses: [...baseActors(), citedStream('["policy"]')],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-citations-hidden': {
    options: { directResponse: 'off', citations: { surface: 'hidden' } },
    observers: ['citations'],
    responses: [...baseActors(), citedStream('["policy"]')],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-citations-retry': {
    options: { directResponse: 'off', citations: {} },
    observers: ['citations'],
    responses: [
      ...baseActors(),
      citedStream('["made_up_source"]'),
      citedStream('["policy"]'),
    ],
    runtime_script: baseRuntime(),
    request_contains: [
      'Invalid evidenceCitations entries: made_up_source. Cite only evidence ids that exist: policy',
    ],
  },
  'agent-streaming-forward-used-observers': {
    options: { directResponse: 'off', citations: {} },
    observers: ['used_memories', 'used_skills', 'citations'],
    responses: [...baseActors(), citedStream('["policy"]')],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-control': {
    options: { directResponse: 'off' },
    control: true,
    responses: [...baseActors(), answerStream()],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-control-early-stop': {
    stage_report: true,
    options: { directResponse: 'off' },
    control: true,
    stop_after_deltas: 1,
    responses: [...baseActors(), answerStream()],
    runtime_script: baseRuntime(),
  },
  // An untargeted steer queued while the distiller's request is in flight:
  // the distiller takes another step, and the steer reaches every stage.
  'agent-streaming-forward-control-steer-continues': {
    options: { directResponse: 'off' },
    control: true,
    control_steer: { during_request: 1, text: 'Answer in French.' },
    responses: [actor(DISTILL), actor(DISTILL), actor(EXECUTE), answerStream()],
    runtime_script: baseRuntime(),
    request_contains: ['Answer in French.'],
  },
  'agent-streaming-forward-control-failed': {
    options: { directResponse: 'off', citations: {} },
    control: true,
    responses: [
      ...baseActors(),
      citedStream('["made_up_source"]'),
      citedStream('["made_up_source"]'),
      citedStream('["made_up_source"]'),
      citedStream('["made_up_source"]'),
    ],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-context-map': {
    options: {
      directResponse: 'off',
      contextMap: {
        map: '## CONTEXT UNDERSTANDING\n[cu-1] Orders ship weekly',
      },
    },
    responses: [...baseActors(), answerStream(), ...contextMapTurns()],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-playbook': {
    options: { directResponse: 'off', playbook: {} },
    observers: ['playbook_update'],
    responses: [...playbookActors(), answerStream(), ...playbookTeacher()],
    runtime_script: playbookRuntime(),
  },
  'agent-streaming-forward-runtime-on-forward': {
    options: { directResponse: 'off' },
    runtime_on_forward: true,
    responses: [...baseActors(), answerStream()],
    runtime_script: baseRuntime(),
  },
  'agent-streaming-forward-parse-dates': {
    signature: DATED,
    options: { directResponse: 'off', parse_dates: true },
    responses: [...baseActors(), datedStream()],
    runtime_script: baseRuntime(),
  },
  // ----- forward -----
  'agent-forward-citations-retry': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', citations: {} },
    observers: ['citations'],
    responses: [
      ...baseActors(),
      cited('["made_up_source"]'),
      cited('["policy"]'),
    ],
    runtime_script: baseRuntime(),
    request_contains: [
      'Invalid evidenceCitations entries: made_up_source. Cite only evidence ids that exist: policy',
    ],
  }),
  'agent-forward-citations-exhausted': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', citations: {} },
    responses: [
      ...baseActors(),
      cited('["made_up_source"]'),
      cited('["made_up_source"]'),
      cited('["made_up_source"]'),
      cited('["made_up_source"]'),
    ],
    runtime_script: baseRuntime(),
    no_request_roles: RETRY_MEMORY_GAP,
  }),
  'agent-forward-citations-no-evidence': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', citations: {} },
    responses: [
      actor(DISTILL),
      actor('final("Answer the question", {})'),
      cited('["made_up"]'),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: [
      step(DISTILL, 'final', 'Answer the question', {}),
      step(
        'final("Answer the question", {})',
        'final',
        'Answer the question',
        {}
      ),
    ],
    request_contains: ['This answer has no evidence to cite'],
  }),
  'agent-forward-used-observers': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', citations: {} },
    observers: ['used_memories', 'used_skills', 'citations'],
    responses: [...baseActors(), cited('["policy"]')],
    runtime_script: baseRuntime(),
  }),
  'agent-forward-control': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    control: true,
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
  }),
  'agent-forward-control-steer-continues': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    control: true,
    control_steer: { during_request: 1, text: 'Answer in French.' },
    responses: [
      actor(DISTILL),
      actor(DISTILL),
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    request_contains: ['Answer in French.'],
  }),
  'agent-forward-control-failed': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', citations: {} },
    control: true,
    responses: [
      ...baseActors(),
      cited('["made_up_source"]'),
      cited('["made_up_source"]'),
      cited('["made_up_source"]'),
      cited('["made_up_source"]'),
    ],
    runtime_script: baseRuntime(),
    no_request_roles: RETRY_MEMORY_GAP,
  }),
  'agent-forward-context-map': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      contextMap: {
        map: '## CONTEXT UNDERSTANDING\n[cu-1] Orders ship weekly',
      },
    },
    responses: [
      ...baseActors(),
      { content: 'Answer: Refunds take 30 days.' },
      ...contextMapTurns(),
    ],
    runtime_script: baseRuntime(),
  }),
  'agent-forward-playbook': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', playbook: {} },
    observers: ['playbook_update'],
    responses: [
      ...playbookActors(),
      { content: 'Answer: Refunds take 30 days.' },
      ...playbookTeacher(),
    ],
    runtime_script: playbookRuntime(),
  }),
  'agent-forward-runtime-on-forward': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    runtime_on_forward: true,
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
  }),
  'agent-forward-parse-dates': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: DATED,
    options: { directResponse: 'off', parse_dates: true },
    responses: [...baseActors(), datedAnswer()],
    runtime_script: baseRuntime(),
  }),
  'agent-forward-parse-dates-call-wins': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: DATED,
    options: { directResponse: 'off', parse_dates: false },
    forward_options: { parse_dates: true },
    responses: [...baseActors(), datedAnswer()],
    runtime_script: baseRuntime(),
  }),
  'agent-forward-call-timeout-ms-reaches-each-stage': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    call_timeout_ms: 250,
  }),
  // Every stage model call carries its identity: the distiller's turn, the
  // executor's two turns (the first fails at runtime), then the responder,
  // with the run id the caller put in its usage context.
  'agent-forward-stage-models': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    forward_options: {
      nodeModels: {
        'root/distiller': 'ledger-context',
        'root/executor': 'ledger-tools',
        'root/responder': 'ledger-answer',
      },
    },
    responses: [
      ...playbookActors(),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: playbookRuntime(),
    stage_identity: true,
  }),
  'agent-streaming-forward-stage-models': {
    options: { directResponse: 'off' },
    forward_options: {
      nodeModels: {
        'root/distiller': 'ledger-context',
        'root/executor': 'ledger-tools',
        'root/responder': 'ledger-answer',
      },
    },
    responses: [...playbookActors(), answerStream()],
    runtime_script: playbookRuntime(),
    stage_identity: true,
  },
  'agent-forward-stage-identity': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    forward_options: { usageContext: { runId: 'run-7' } },
    responses: [
      ...playbookActors(),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: playbookRuntime(),
    stage_identity: true,
  }),
  'agent-streaming-forward-stage-identity': {
    options: { directResponse: 'off' },
    responses: [...playbookActors(), answerStream()],
    runtime_script: playbookRuntime(),
    stage_identity: true,
  },
  // One turn record per model call, in order: the distiller's turn, an
  // executor reply with two fenced blocks (parsed, but not run), the final
  // turn, then a responder reply Ax refuses and the retry it takes.
  'agent-forward-turn-records': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    forward_options: { usageContext: { runId: 'run-7' } },
    responses: [
      actor(DISTILL),
      actor('```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```'),
      actor(EXECUTE),
      { content: 'Answer:' },
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    turn_records: true,
  }),
  'agent-streaming-forward-turn-records': {
    options: { directResponse: 'off' },
    responses: [...baseActors(), answerStream()],
    runtime_script: baseRuntime(),
    turn_records: true,
  },
  // A responder whose every retry is refused ends the run. The last refused
  // call is recorded like the others, not accepted.
  'agent-forward-turn-records-retries-exhausted': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    forward_options: { maxRetries: 1 },
    responses: [
      ...baseActors(),
      { content: 'Answer:' },
      { content: 'Answer:' },
    ],
    runtime_script: baseRuntime(),
    turn_records: true,
  }),
  'agent-streaming-forward-turn-records-retries-exhausted': {
    options: { directResponse: 'off' },
    forward_options: { maxRetries: 1 },
    responses: [
      ...baseActors(),
      streamed(text('Answer:', true)),
      streamed(text('Answer:', true)),
    ],
    runtime_script: baseRuntime(),
    turn_records: true,
  },
  // The run options Ax logs (the action log's create_session entry, and the
  // trace event that carries it) leave out onTurnRecord and any other
  // callable, so the log still encodes as JSON; the run keeps them. TS logs
  // no run options; the ports check their action log and trace.
  'agent-forward-turn-records-logs-json-clean': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    forward_options: { usageContext: { runId: 'run-7' } },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    turn_records: true,
    logged_session_options: { usageContext: { runId: 'run-7' } },
  }),
  // An executor reply with no code field label is the code. With native
  // structured outputs the agent asks for one JSON object, but a reply that
  // is not JSON is read as text, and a lone output field takes unlabelled
  // text (a json_object rung refuses it instead). This is the step server's
  // client: no native functions, no streaming. Two fenced blocks, with or
  // without the label, are refused before anything runs: the fence check
  // reads the reply as written, not the parsed field, which keeps only the
  // first block. Plain code with no label and no fence runs.
  'agent-forward-plain-text-executor-reply': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false },
    responses: [
      actor(DISTILL),
      { content: TWO_FENCES },
      { content: `Javascript Code: ${TWO_FENCES}` },
      { content: EXECUTE },
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    turn_records: true,
  }),
  // A reply cut off at the output limit has a turn record: refused, with no
  // correction and no execution, and the retry's prompt is the first one's.
  // Its text would have parsed: the finish reason alone refuses it. This is
  // how a step server's trainer reports a completion its engine cut off.
  'agent-forward-cut-off-reply-turn-records': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    features: { functions: false, streaming: false },
    responses: [
      actor(DISTILL),
      {
        results: [
          {
            index: 0,
            content: JSON.stringify({ javascriptCode: EXECUTE }),
            finish_reason: 'length',
          },
        ],
      },
      actor(EXECUTE),
      { content: 'Answer: Refunds take 30 days.' },
    ],
    runtime_script: baseRuntime(),
    turn_records: true,
  }),
  // The executor's append prompt layout: each turn after the first sends the
  // previous turn's prompt, its used reply and one user message with the
  // turn's result and the inputs that changed. The second turn's reply is
  // refused (two fenced blocks) and its policy note follows it.
  'agent-forward-prompt-layout-append': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', promptLayout: 'append' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: layoutActors(),
    runtime_script: layoutRuntime(),
    turn_records: true,
    prompt_layout: 'append',
  }),
  // The same run with promptLayout: 'fresh', the default: every executor
  // turn is rendered afresh.
  'agent-forward-prompt-layout-fresh': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', promptLayout: 'fresh' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: layoutActors(),
    runtime_script: layoutRuntime(),
    turn_records: true,
    prompt_layout: 'fresh',
  }),
  // With the append layout, a turn cut off twice asks again with the cut-off
  // note at the end of its last message, and the next turn continues from
  // that prompt. Each cut-off call has its turn record; every executor
  // request is pinned too.
  'agent-forward-prompt-layout-append-cut-off': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', promptLayout: 'append' },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: layoutActors(true),
    runtime_script: layoutRuntime(),
    first_requests: true,
    pin_stage_requests: ['executor'],
    turn_records: true,
    prompt_layout: 'append',
  }),
  'agent-streaming-forward-prompt-layout-append': {
    options: { directResponse: 'off', promptLayout: 'append' },
    responses: [...layoutActors().slice(0, -1), answerStream()],
    runtime_script: layoutRuntime(),
    turn_records: true,
    prompt_layout: 'append',
  },
  // An error from onTurnRecord ends the run.
  'agent-forward-turn-record-error': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off' },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    turn_record_error: 'trainer is gone',
  }),
  'agent-forward-keeps-date-text-call-false': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: DATED,
    options: { directResponse: 'off', parse_dates: true },
    forward_options: { parse_dates: false },
    responses: [...baseActors(), datedAnswer()],
    runtime_script: baseRuntime(),
    keeps_date_text:
      'Port-only: parse_dates false on the forward call wins over the agent constructor, so the responder keeps the model text of the date field; TS always parses it.',
  }),
  // ----- option shapes the ports read from plain maps (audit of #941) -----
  // autoUpgrade: false turns auto-promotion off, so an agent without context
  // fields gets no Context Metadata input.
  'agent-first-requests-auto-upgrade-off': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: 'question:string, policyDoc:string -> answer:string',
    input: {
      question: 'How long do refunds take?',
      policyDoc: 'Refunds take 30 days after approval.',
    },
    options: { directResponse: 'off', autoUpgrade: false },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // A non-boolean functionDiscovery switch reads by its truthiness.
  'agent-first-requests-function-discovery-truthy': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      functionDiscovery: 'yes',
      functions: TOOL_GROUPS,
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // The lean preset turns on state inspection: both actors list inspectRuntime.
  'agent-first-requests-context-policy-lean': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', contextPolicy: { preset: 'lean' } },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // The responder's citations field, with its record-id clause.
  'agent-first-requests-citations': legacyCompletionFixture({
    kind: 'agent_forward',
    options: { directResponse: 'off', citations: true },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // Context fields with prompt limits: a JSON value within promptMaxChars and
  // a text cut to keepInPromptChars are distiller inputs; a plain name stays
  // runtime-only.
  'agent-first-requests-context-field-prompt-limits': legacyCompletionFixture({
    kind: 'agent_forward',
    signature:
      'question:string, policyDoc:string, records:json, notes?:string -> answer:string',
    input: {
      question: 'How long do refunds take?',
      policyDoc:
        'Refunds take 30 days after approval. Store credit is instant.',
      records: [
        { days: 30, id: 'r1' },
        { days: 2, id: 'r2' },
      ],
      notes: 'Escalate disputes.',
    },
    options: {
      directResponse: 'off',
      contextFields: [
        'notes',
        { field: 'records', promptMaxChars: 100 },
        { field: 'policyDoc', keepInPromptChars: 20 },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // Over promptMaxChars a value stays runtime-only; reverseTruncate keeps the
  // end of the text; keepInPromptChars on a non-string inlines nothing.
  'agent-first-requests-context-field-runtime-limits': legacyCompletionFixture({
    kind: 'agent_forward',
    signature:
      'question:string, policyDoc:string, records:json, notes:string -> answer:string',
    input: {
      question: 'How long do refunds take?',
      policyDoc:
        'Refunds take 30 days after approval. Store credit is instant.',
      records: [
        { days: 30, id: 'r1' },
        { days: 2, id: 'r2' },
      ],
      notes: 'Escalate disputes to the billing team.',
    },
    options: {
      directResponse: 'off',
      contextFields: [
        { field: 'notes', promptMaxChars: 10 },
        { field: 'policyDoc', keepInPromptChars: 12, reverseTruncate: true },
        { field: 'records', keepInPromptChars: 40 },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // A boolean context value is described as type=boolean.
  'agent-first-requests-context-field-boolean': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: 'question:string, expedited:boolean -> answer:string',
    input: { question: 'How long do refunds take?', expedited: true },
    options: { directResponse: 'off', contextFields: ['expedited'] },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // Catalog memories recall() can never load (no content, a numeric id) are
  // left out of the catalog and the relevance hint.
  'agent-first-requests-memories-catalog-unloadable': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      memoriesCatalog: [
        { content: 'Refunds settle in 30 days.', id: 'mem-refunds' },
        { id: 'mem-broken' },
        { content: 'Store credit is instant.', id: 7 },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
  // A function group without a title is titled by its namespace.
  'agent-first-requests-group-untitled': legacyCompletionFixture({
    kind: 'agent_forward',
    options: {
      directResponse: 'off',
      functionDiscovery: true,
      functions: [
        {
          namespace: 'crm',
          description: 'Customer records',
          functions: [
            {
              name: 'lookup',
              description: 'Look up a customer by id',
              parameters: {
                type: 'object',
                properties: { id: { type: 'string' } },
                required: ['id'],
              },
            },
          ],
        },
      ],
    },
    features: { functions: false, streaming: false, structured_outputs: false },
    responses: [...baseActors(), { content: 'Answer: Refunds take 30 days.' }],
    runtime_script: baseRuntime(),
    first_requests: true,
  }),
};

for (const [name, spec] of Object.entries(cases)) {
  await record(name, spec);
}

// ----- the run's inputs -----
// TS checks an agent run's inputs before any request: a required context
// field missing from the values fails first ('RLM contextField "<name>" is
// missing from input values'), then a required input without a value
// (missing, null, '' or []) fails as TS renders the distiller's inputs
// ("Value for input field '<name>' is required."); whitespace is a value. The
// ports always check the required inputs; they check the context fields with
// inputValidation: 'fail'.
const CONTEXTUAL = 'question:string, doc:string -> answer:string';
const plainAnswer = (): ResponseSpec => ({
  content: 'Answer: Refunds take 30 days.',
});
const inputCases: Record<string, Case> = {
  'agent-forward-input-missing': legacyCompletionFixture({
    kind: 'agent_forward',
    input: {},
    options: { directResponse: 'off' },
    // TS fails the run before any request.
    responses: [],
    runtime_script: [],
  }),
  'agent-forward-input-empty-string': legacyCompletionFixture({
    kind: 'agent_forward',
    input: { question: '' },
    options: { directResponse: 'off' },
    // TS fails the run before any request.
    responses: [],
    runtime_script: [],
  }),
  'agent-forward-input-context-field-missing': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: CONTEXTUAL,
    input: {},
    options: { directResponse: 'off', contextFields: ['doc'] },
    // TS fails the run before any request.
    responses: [],
    runtime_script: [],
  }),
  'agent-forward-input-context-field-only-missing': legacyCompletionFixture({
    kind: 'agent_forward',
    signature: CONTEXTUAL,
    input: { question: 'How long do refunds take?' },
    options: { directResponse: 'off', contextFields: ['doc'] },
    // TS fails the run before any request.
    responses: [],
    runtime_script: [],
  }),
  'agent-forward-input-context-field-empty-is-a-value': legacyCompletionFixture(
    {
      kind: 'agent_forward',
      signature: CONTEXTUAL,
      input: { question: 'How long do refunds take?', doc: '' },
      options: { directResponse: 'off', contextFields: ['doc'] },
      responses: [...baseActors(), plainAnswer()],
      runtime_script: baseRuntime(),
    }
  ),
  'agent-forward-input-whitespace-is-a-value': legacyCompletionFixture({
    kind: 'agent_forward',
    input: { question: '   ' },
    options: { directResponse: 'off' },
    responses: [...baseActors(), plainAnswer()],
    runtime_script: baseRuntime(),
  }),
};
for (const [name, spec] of Object.entries(inputCases)) {
  await record(name, spec);
}

// Explicit lenient mode preserves the legacy missing-context behavior.
for (const [name, portOptions] of [
  [
    'agent-forward-input-context-field-missing-lenient',
    { inputValidation: 'lenient' },
  ],
] as const) {
  writeFixture(
    name,
    legacyCompletionFixture({
      kind: 'agent_forward',
      description:
        "Port-only: explicit inputValidation: 'lenient' allows a missing required context field. The default and TypeScript fail before any request.",
      signature: CONTEXTUAL,
      input: { question: 'How long do refunds take?' },
      options: {
        directResponse: 'off',
        contextFields: ['doc'],
        ...portOptions,
        runtime: { language: 'JavaScript' },
      },
      features: {
        functions: false,
        streaming: true,
        structured_outputs: false,
      },
      responses: [...baseActors(), plainAnswer()],
      runtime_script: baseRuntime(),
      expected_output: { answer: 'Refunds take 30 days.' },
      expected_request_count: 3,
    })
  );
}

// Port-only: the forward call's inputValidation wins over the agent's.
writeFixture(
  'agent-forward-input-context-field-missing-fail-on-forward',
  legacyCompletionFixture({
    kind: 'agent_forward',
    description:
      "Port-only: inputValidation: 'fail' on the forward call checks the context fields of an agent built without it, before any request.",
    signature: CONTEXTUAL,
    input: { question: 'How long do refunds take?' },
    options: {
      directResponse: 'off',
      contextFields: ['doc'],
      runtime: { language: 'JavaScript' },
    },
    forward_options: { inputValidation: 'fail' },
    features: { functions: false, streaming: true, structured_outputs: false },
    responses: [],
    runtime_script: [],
    expected_error_contains:
      'RLM contextField "doc" is missing from input values',
    expected_request_count: 0,
    expected_transcript: [],
  })
);

// Port-only: the ports' own agent options take only their named values; the
// agent fails when it is built.
for (const [name, option, message] of [
  [
    'agent-forward-clarification-shape-unknown',
    { clarificationShape: 'normalized' },
    "clarificationShape must be 'raw' or 'structured', received: \"normalized\"",
  ],
  [
    'agent-forward-input-validation-unknown',
    { inputValidation: 'strict' },
    "inputValidation must be 'lenient' or 'fail', received: \"strict\"",
  ],
] as const) {
  writeFixture(
    name,
    legacyCompletionFixture({
      kind: 'agent_forward',
      description:
        'Port-only: an agent option of the ports with a value it does not name fails when the agent is built.',
      signature: 'question:string -> answer:string',
      input: { question: 'How long do refunds take?' },
      options: {
        directResponse: 'off',
        ...option,
        runtime: { language: 'JavaScript' },
      },
      features: {
        functions: false,
        streaming: true,
        structured_outputs: false,
      },
      responses: [],
      runtime_script: [],
      expected_error_contains: message,
      expected_request_count: 0,
    })
  );
}

const selectedRecord = { id: 'replacement', revision: 7 };
const savedBindings = { selectedRecord };
const clarificationQuestion = 'Confirm the replacement?';
const selectAndClarify =
  'var selectedRecord = {id:"replacement", revision:7}; askClarification("Confirm the replacement?")';
const clarificationOptions: JsonMap = {
  directResponse: 'off',
  contextPolicy: { preset: 'full' },
};
let continuationState: JsonMap | undefined;
for (const [name, kind] of [
  ['agent-forward-clarification-state', 'agent_forward'],
  ['agent-streaming-forward-clarification-state', 'agent_streaming_forward'],
] as const) {
  continuationState = await record(name, {
    kind,
    options: clarificationOptions,
    responses: [actor(selectAndClarify)],
    runtime_script: [
      {
        ...step(selectAndClarify, 'askClarification', clarificationQuestion),
        bindings_patch: savedBindings,
      },
    ],
    pin_clarification: true,
    pin_clarification_state: true,
  });
  if (
    JSON.stringify(continuationState?.runtimeBindings) !==
    JSON.stringify(savedBindings)
  ) {
    throw new Error(
      `${name}: clarification did not retain the selected record`
    );
  }
}

const resumeCode = 'final("Update the confirmed record", {selectedRecord})';
await record('agent-forward-resume-clarification-state', {
  kind: 'agent_forward',
  options: clarificationOptions,
  set_state: continuationState,
  responses: [
    actor(resumeCode),
    actor(EXECUTE),
    { content: 'Answer: Confirmed.' },
  ],
  runtime_script: [
    {
      ...step(
        resumeCode,
        'final',
        'Update the confirmed record',
        savedBindings
      ),
      expected_bindings: savedBindings,
    },
    { ...baseRuntime()[1]!, expected_bindings: savedBindings },
  ],
});

// The agent's own helper calls carry the stage `summarizer`, so a trainer or
// router can place them without reading the prompt. TS makes them for its
// trajectory checkpoints; the ports make theirs for a resolved-error tombstone
// (agent-tombstone-llm), at another point of the run. The identity is TS's:
// the first summarizer call of a TS run whose actor log outgrows the budget.
// Like a stage call, a summarizer call has its turn record, so a trainer that
// pairs each staged call with its record finds one.
{
  const name = 'agent-tombstone-llm-stage-identity';
  const identities: (Json | null)[] = [];
  const recordIdentities: Json[] = [];
  let executorCalls = 0;
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }, chatOptions) => {
      identities.push((chatOptions?.stageIdentity ?? null) as Json);
      const system = String(chatPrompt[0]?.content ?? '');
      const reply = (content: string): AxChatResponse => ({
        results: [{ index: 0, content, finishReason: 'stop' }],
      });
      if (system.includes('trajectory summarizer')) {
        return reply('Checkpoint Summary: Objective: none');
      }
      if (system.includes('You (`distiller`)')) {
        return reply('Javascript Code: await final("Answer the question", {})');
      }
      if (system.includes('You (`executor`)')) {
        executorCalls++;
        return reply(
          executorCalls <= 6
            ? `Javascript Code: console.log('${executorCalls}${'x'.repeat(3000)}')`
            : 'Javascript Code: await final("Answer the question", { answer: "Paris" })'
        );
      }
      return reply('Answer: Paris');
    },
  });
  await agent('question:string -> answer:string', {
    functionDiscovery: false,
    directResponse: 'off',
    maxTurns: 10,
    runtime: new AxJSRuntime(),
    contextPolicy: { preset: 'lean', budget: 'compact' },
  }).forward(
    ai,
    { question: 'Capital of France?' },
    {
      usageContext: { runId: 'run-7' },
      onTurnRecord: (record) => {
        recordIdentities.push(record.identity as Json);
      },
    }
  );
  if (JSON.stringify(recordIdentities) !== JSON.stringify(identities)) {
    throw new Error(`${name}: TS did not record every call in call order`);
  }
  const summarizer = identities.find(
    (identity) => (identity as JsonMap | null)?.stage === 'summarizer'
  );
  if (!summarizer || identities.some((identity) => !identity)) {
    throw new Error(`${name}: TS sent a summarizer call without its identity`);
  }
  const stage = (stageName: string): JsonMap => ({
    ...(summarizer as JsonMap),
    stage: stageName,
    componentId: `agent.stage.${stageName}`,
  });
  writeFixture(name, {
    kind: 'agent_forward',
    description:
      "Port-only: the ports' tombstone summarizer call carries the summarizer stage identity TS gives its own summarizer calls.",
    signature: 'question:string -> answer:string',
    input: { question: 'Capital of France?' },
    options: { contextFields: [], tombstoning: true, actorMode: 'completion' },
    forward_options: { usageContext: { runId: 'run-7' } },
    restore_runtime_state: {
      action_log: [
        {
          code: 'callThing()',
          output: 'TypeError: callThing is not a function',
          tags: ['error'],
          turn: 1,
          type: 'code',
        },
        {
          code: 'callThing()',
          output: 'ok',
          tags: [],
          turn: 2,
          type: 'code',
        },
      ],
    },
    responses: [
      {
        content: JSON.stringify({
          completion: { type: 'final', args: ['Answer the question', {}] },
        }),
      },
      {
        content: JSON.stringify({
          completion: {
            type: 'final',
            args: ['Answer the question', { answer: 'Paris' }],
          },
        }),
      },
      {
        content:
          '[TOMBSTONE]: Resolved the callThing TypeError by defining it before use.',
      },
      { content: 'Answer: Paris' },
    ],
    expected_output: { answer: 'Paris' },
    expected_request_count: 4,
    expected_chat_stage_identities: [
      stage('distiller'),
      stage('executor'),
      summarizer,
      stage('responder'),
    ],
    expected_turn_record_identities: [
      stage('distiller'),
      stage('executor'),
      summarizer,
      stage('responder'),
    ],
  });
}

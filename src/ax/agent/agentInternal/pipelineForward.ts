import type { Context, Meter, Tracer } from '@opentelemetry/api';
import { context, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { axCheckExecution } from '../../ai/executionGuard.js';
import type { AxAIService } from '../../ai/types.js';
import { axMergeUsageContexts } from '../../ai/usage.js';
import { axGlobals } from '../../dsp/globals.js';
import type {
  AxChatLogEntry,
  AxGenDeltaOut,
  AxGenIn,
  AxGenOut,
  AxGenStreamingOut,
  AxNamedProgramInstance,
  AxProgramDemos,
  AxProgramForwardOptions,
  AxProgramForwardOptionsWithModels,
  AxProgramStreamingForwardOptionsWithModels,
  AxProgramTrace,
  AxProgramUsage,
} from '../../dsp/types.js';
import { mergeDeltas } from '../../dsp/util.js';
import { withoutNodeStages } from '../../flow/executor.js';
import { flow } from '../../flow/flow.js';
import { withoutPrimaryModelOptions } from '../../flow/modelOptions.js';
import { axResolveMCPExecutionContext } from '../../mcp/execution.js';
import {
  axGetRuntimeHookFrame,
  axRuntimeHookFrame,
  axStartSpanFailOpen,
} from '../../util/telemetry.js';
import { DEFAULT_RLM_MAX_LLM_CALLS } from '../config.js';
import {
  getOrCreateAgentMetricsInstruments,
  recordAgentMetric,
} from '../metrics.js';
import {
  buildContextFieldPromptInlineValue,
  fieldAcceptsStringPreview,
} from '../runtime.js';
import type {
  AxAgentForwardOptions,
  AxAgentStreamingForwardOptions,
} from './agentOptimizeTypes.js';
import type { AxAgentClarification } from './agentStateTypes.js';
import { AxAgentClarificationError } from './agentStateTypes.js';
import { transcribeAgentAudioInputs } from './audioInputs.js';
import type { AxAgent } from './coordinator.js';
import { mergeDiscoveryPromptStateInto } from './discoveryHelpers.js';
import {
  mergeUsedMemoryResults,
  renderMemoriesPromptMarkdown,
} from './memoriesHelpers.js';
import type {
  AxAgentUsedMemoriesCallback,
  AxAgentUsedMemory,
} from './memoriesTypes.js';
import { AUTO_PROMOTION_RESERVED_FIELDS } from './runtimeInputState.js';
import {
  AxAgentSharedRuntimeSession,
  buildEvidenceDescriptor,
  isSharedEvidenceDescriptor,
  renderEvidenceDescriptor,
  supportsSharedRuntimeSession,
} from './sharedSession.js';
import {
  mergeSkillsPromptStateInto,
  mergeUsedSkillResults,
} from './skillsHelpers.js';
import type {
  AxAgentUsedSkill,
  AxAgentUsedSkillsCallback,
} from './skillsTypes.js';
import { axAgentSummarizerTurns } from './stageIdentity.js';

type PipelineForwardState<IN extends AxGenIn> = {
  agentValues: IN;
  ai?: Readonly<AxAIService>;
  forwardOptions?: Readonly<Record<string, unknown>>;
};

export async function beginAgentRuntimeScope<T extends Readonly<AxAIService>>(
  pipeline: AxAgent<any, any>,
  ai: T,
  options:
    | Readonly<AxProgramForwardOptionsWithModels<T>>
    | Readonly<AxProgramStreamingForwardOptionsWithModels<T>>
    | undefined,
  streaming: boolean
) {
  const p = pipeline as any;
  const usageContext = axMergeUsageContexts(
    p.options?.usageContext,
    options?.usageContext
  );
  if (axGlobals.beforeExecution) {
    await axCheckExecution({
      operation: 'agent',
      programId: pipeline.getId(),
      context: axMergeUsageContexts(ai.getOptions().usageContext, usageContext),
      executionPath: options?.executionPath,
      streaming,
    });
  }
  const inheritedFrame = axGetRuntimeHookFrame(options);
  const globals =
    inheritedFrame?.globals ??
    Object.freeze({
      rateLimiter: axGlobals.rateLimiter,
      tracer: axGlobals.tracer,
      meter: axGlobals.meter,
    });
  const agentRateLimiter = options?.rateLimiter ?? p.options?.rateLimiter;
  const agentTracer: Tracer | undefined = options?.tracer ?? p.options?.tracer;
  const agentMeter: Meter | undefined = options?.meter ?? p.options?.meter;
  const effectiveTracer =
    agentTracer ?? ai.getOptions().tracer ?? globals.tracer;
  const effectiveMeter = agentMeter ?? ai.getOptions().meter ?? globals.meter;
  const attributes = {
    'ax.program.id': pipeline.getId() || 'root',
    'ax.program.type': 'AxAgent',
  };
  const parentContext: Context = options?.traceContext ?? context.active();
  const span = axStartSpanFailOpen(
    effectiveTracer,
    'AxAgent',
    { kind: SpanKind.INTERNAL, attributes },
    parentContext
  );
  const childContext = span
    ? trace.setSpan(parentContext, span)
    : parentContext;
  const metrics = getOrCreateAgentMetricsInstruments(effectiveMeter);
  const started = performance.now();
  let finished = false;
  recordAgentMetric(metrics?.requests, 1, attributes);

  return {
    options: {
      ...(options ?? {}),
      usageContext,
      ...(agentRateLimiter ? { rateLimiter: agentRateLimiter } : {}),
      ...(agentTracer ? { tracer: agentTracer } : {}),
      ...(agentMeter ? { meter: agentMeter } : {}),
      traceContext: childContext,
      [axRuntimeHookFrame]: { globals },
      [axAgentSummarizerTurns]: { next: 0 },
    },
    finish(error?: unknown) {
      if (finished) return;
      finished = true;
      if (error !== undefined) {
        recordAgentMetric(metrics?.errors, 1, attributes);
        const normalized =
          error instanceof Error ? error : new Error(String(error));
        span?.recordException(normalized);
        span?.setStatus({
          code: SpanStatusCode.ERROR,
          message: normalized.message,
        });
      }
      recordAgentMetric(
        metrics?.duration,
        performance.now() - started,
        attributes
      );
      span?.end();
    },
  };
}

function throwOnClarification(executorResult: any, owner: any): void {
  if (executorResult?.type === 'askClarification') {
    throw new AxAgentClarificationError(
      executorResult.args[0] as AxAgentClarification,
      {
        state: owner?.state,
        stateError: owner?.stateError,
      }
    );
  }
}

export function nonContextInputs(
  values: Record<string, unknown>,
  contextFields: ReadonlySet<string>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values ?? {}).filter(([name]) => !contextFields.has(name))
  );
}

function defaultExecutorRequest(values: Record<string, unknown>): string {
  const query = values.query;
  if (typeof query === 'string' && query.trim()) return query;
  return Object.entries(values)
    .map(
      ([key, value]) =>
        `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`
    )
    .join('\n');
}

/**
 * Sentinel key carried in the executor stage's input record when the
 * distiller ended the run with `respond(task, evidence)`. The executor stage
 * node returns the pre-built run instead of calling the actor — the flow
 * topology stays a static three-node walk while the executor makes zero
 * model calls.
 */
const directRun = Symbol('directRespondRun');

export function isDirectRespondPayload(
  payload: unknown
): payload is { type: 'respond'; args: unknown[] } {
  return (
    !!payload &&
    typeof payload === 'object' &&
    (payload as { type?: unknown }).type === 'respond'
  );
}

/**
 * Synthesize the executor-run-shaped record for a direct-respond skip. The
 * respond payload is re-typed to `final` so everything downstream — the
 * responder's `{task, evidence}` reshape, eval `completionType`, contextMap
 * trajectory — consumes it exactly like an executor `final(task, evidence)`.
 * The respond binding passed real values across the worker boundary (unlike
 * the distiller's `final`, whose evidence stays in-session by reference), so
 * the evidence in `args` is already responder-ready.
 *
 * Distiller-side artifacts (actionLog, guidanceLog, usedMemories/usedSkills)
 * stay on the distiller run — consumers merge from `state.distillerResult`,
 * and duplicating them here would double-count.
 */
export function buildDirectRespondExecutorRun(
  p: any,
  nonCtxValues: Record<string, unknown>,
  distillerRun: any
): Record<string, unknown> {
  if ((p.distiller as any)?.directRespondEnabled !== true) {
    throw new Error(
      "AxAgent: the distiller produced a respond() payload while directResponse is 'off' — refusing to skip the executor. " +
        'This indicates restored state or an out-of-band actor payload that the configuration forbids.'
    );
  }
  const respondArgs = (distillerRun.executorResult?.args ?? []) as unknown[];
  return {
    nonContextValues: {
      ...nonCtxValues,
      ...(distillerRun.nonContextValues as Record<string, unknown>),
    },
    contextMetadata: undefined,
    guidanceLog: undefined,
    actionLog: '',
    executorResult: { type: 'final', args: respondArgs },
    actorFieldValues: {},
    usedMemories: [],
    usedSkills: [],
    turnCount: 0,
  };
}

// Both respond() and askClarification() skip the executor. The distiller
// owns the new snapshot, including bindings and any export error.
function applyDistillerState(p: any): void {
  p.executor.state = p.distiller.state;
  p.executor.stateError = p.distiller.stateError;
}

function checkDistillerClarification(p: any, payload: any): void {
  if (payload?.type !== 'askClarification') return;
  // getState(), the thrown error and an in-place resume must agree, even
  // when this instance still holds an executor snapshot from a prior turn.
  applyDistillerState(p);
  throwOnClarification(payload, p.executor);
}

// Actor stages belong to this agent; only delegated programs inherit a filtered context.
const actorMCPContext = Symbol('actorMCPContext');

abstract class PipelineStage {
  private id = '';

  constructor(
    protected readonly program: any,
    private readonly stage: 'ctx' | 'task'
  ) {}

  public getSignature() {
    return this.program.getSignature();
  }

  public getId(): string {
    return this.id;
  }

  public setId(id: string): void {
    this.id = id;
  }

  public namedPrograms(): Array<{ id: string; signature?: string }> {
    return this.program.namedPrograms();
  }

  public namedProgramInstances(): AxNamedProgramInstance<any, any>[] {
    return this.program.namedProgramInstances();
  }

  public getTraces(): AxProgramTrace<any, any>[] {
    return this.program.getTraces();
  }

  public setDemos(
    demos: readonly AxProgramDemos<any, any>[],
    options?: { modelConfig?: Record<string, unknown> }
  ): void {
    this.program.setDemos(demos, options);
  }

  public applyOptimization(optimizedProgram: any): void {
    this.program.applyOptimization(optimizedProgram);
  }

  public getOptimizableComponents(): readonly any[] {
    return this.program.getOptimizableComponents();
  }

  public applyOptimizedComponents(
    updates: Readonly<Record<string, string>>
  ): void {
    this.program.applyOptimizedComponents(updates);
  }

  public getUsage(): readonly AxProgramUsage[] {
    return this.program.getUsage();
  }

  public getChatLog(): readonly AxChatLogEntry[] {
    return this.program.getChatLog().map((entry: AxChatLogEntry) => ({
      ...entry,
      stage: this.stage,
    }));
  }

  public resetUsage(): void {
    this.program.resetUsage();
  }

  public stop(): void {
    this.program.stop();
  }
}

class ActorStageProgram extends PipelineStage {
  public async forward(
    ai: Readonly<AxAIService>,
    values: any,
    options?: Readonly<AxProgramForwardOptions<string>>
  ) {
    // Direct-respond skip: the handoff step already synthesized this stage's
    // run — return it without touching the actor (zero model calls).
    const directRespondRun = values?.[directRun];
    if (directRespondRun) {
      return directRespondRun;
    }
    if (values && actorMCPContext in values) {
      const { [actorMCPContext]: context, ...inputs } = values;
      return this.program.run(ai, inputs, {
        ...options,
        _mcpExecutionContext: context,
      });
    }
    return this.program.run(ai, values, options);
  }

  public async *streamingForward(
    ai: Readonly<AxAIService>,
    values: any,
    options?: Readonly<AxProgramForwardOptions<string>>
  ): AxGenStreamingOut<any> {
    yield {
      version: 1,
      index: 0,
      delta: await this.forward(ai, values, options),
    };
  }
}

type ResponderInput = Readonly<{
  nonContextValues: Record<string, unknown>;
  executorResult: unknown;
}>;

class FinalResponderStageProgram extends PipelineStage {
  public async forward(
    ai: Readonly<AxAIService>,
    values: ResponderInput,
    options?: Readonly<AxProgramForwardOptions<string>>
  ) {
    return this.program.forward(ai, {
      ...values,
      options,
    });
  }

  public async *streamingForward(
    ai: Readonly<AxAIService>,
    values: ResponderInput,
    options?: Readonly<AxProgramForwardOptions<string>>
  ): AxGenStreamingOut<any> {
    yield* this.program.streamingForward(ai, {
      ...values,
      options,
    });
  }
}

/**
 * Create the per-forward shared runtime session controller and thread it (and
 * a pipeline-wide llmQuery budget) into both actor stages. JS-capable
 * runtimes get shared mode (one worker session spans both phases); other
 * runtimes fall back to per-stage sessions with a host-carried evidence
 * value. Callers MUST pair with `endPipelineSharedSession` in a finally.
 */
export function beginPipelineSharedSession(
  p: any
): AxAgentSharedRuntimeSession {
  const distiller = p.distiller as any;
  const executor = p.executor as any;
  const shared =
    supportsSharedRuntimeSession(
      distiller.runtime,
      distiller.isJavaScriptRuntime !== false
    ) &&
    supportsSharedRuntimeSession(
      executor.runtime,
      executor.isJavaScriptRuntime !== false
    );
  const controller = new AxAgentSharedRuntimeSession({
    mode: shared ? 'shared' : 'fallback',
  });
  controller.excludeFieldDeletions = [...p.executorExcludeFields];
  // The executor holds the pipeline's canonical cross-run state; its variable
  // bindings are restored once into the phase-1 session at adoption.
  controller.restoreState = executor.state;

  const maxSubAgentCalls =
    executor.rlmConfig?.maxSubAgentCalls ?? DEFAULT_RLM_MAX_LLM_CALLS;
  const sharedBudget = {
    global: { used: 0 },
    globalMax: maxSubAgentCalls,
    localUsed: 0,
    localMax: maxSubAgentCalls,
  };
  distiller._sharedSession = controller;
  executor._sharedSession = controller;
  distiller.llmQueryBudgetState = sharedBudget;
  executor.llmQueryBudgetState = sharedBudget;
  return controller;
}

export function endPipelineSharedSession(
  p: any,
  controller: AxAgentSharedRuntimeSession
): void {
  const distiller = p.distiller as any;
  const executor = p.executor as any;
  distiller._sharedSession = undefined;
  executor._sharedSession = undefined;
  distiller.llmQueryBudgetState = undefined;
  executor.llmQueryBudgetState = undefined;
  controller.close();
}

/**
 * Shared distiller→executor handoff used by the flow, streaming, and
 * evaluation paths.
 *
 * - `executorRequest` comes from the distiller's `final(request, …)`.
 * - Evidence arrives as an in-worker descriptor (shared mode — the data never
 *   left the runtime) or as the real value (fallback mode — parked on the
 *   controller for injection into the executor's runtime). Either way the
 *   executor's prompt gets only `distilledContextSummary`.
 * - Discovery docs and loaded skills the distiller acquired merge into the
 *   executor's prompt state (memories already carry via nonContextValues).
 */
export function buildExecutorHandoffInputs(
  p: any,
  sharedSession: AxAgentSharedRuntimeSession | undefined,
  nonCtxValues: Record<string, unknown>,
  distillerRun: any
): Record<string, unknown> {
  const distillerArgs = distillerRun.executorResult?.args ?? [];
  const executorRequest =
    distillerArgs[0] ?? defaultExecutorRequest(nonCtxValues);

  const rawEvidence = distillerArgs[1];
  let distilledContextSummary: string | undefined;
  if (isSharedEvidenceDescriptor(sharedSession, rawEvidence)) {
    distilledContextSummary = renderEvidenceDescriptor(rawEvidence);
  } else if (
    rawEvidence &&
    typeof rawEvidence === 'object' &&
    !Array.isArray(rawEvidence)
  ) {
    const evidence = rawEvidence as Record<string, unknown>;
    if (sharedSession) {
      sharedSession.fallbackEvidence = evidence;
    }
    distilledContextSummary = renderEvidenceDescriptor(
      buildEvidenceDescriptor(evidence)
    );
  }

  mergeDiscoveryPromptStateInto(
    (p.executor as any).currentDiscoveryPromptState,
    (p.distiller as any).currentDiscoveryPromptState
  );
  mergeSkillsPromptStateInto(
    (p.executor as any).currentSkillsPromptState,
    (p.distiller as any).currentSkillsPromptState
  );

  const rawExecutorInputs: Record<string, unknown> = {
    ...nonCtxValues,
    ...(distillerRun.nonContextValues as Record<string, unknown>),
    executorRequest,
    ...(distilledContextSummary !== undefined
      ? { distilledContextSummary }
      : {}),
    // In shared mode the raw context variables are still live in the session;
    // forward the distiller's rendered context metadata so the executor knows
    // they exist. Fallback mode omits it — the context truly isn't there.
    ...(sharedSession?.isShared && distillerRun.contextMetadata
      ? { contextMetadata: distillerRun.contextMetadata }
      : {}),
  };
  const executorExclude: Set<string> = p.executorExcludeFields;
  for (const key of executorExclude) delete rawExecutorInputs[key];
  return rawExecutorInputs;
}

/**
 * After the distiller runs, build the input record for the executor.
 * Merges non-context input values with the distiller's handoff payload,
 * drops `executorExcludeFields`, and preserves the original non-context
 * values so the responder can later restore actor-excluded fields it still
 * wants to see.
 */
function buildExecutorInputsFromDistiller(p: any, state: any) {
  const distillerRun = state.distillerResult;
  checkDistillerClarification(p, distillerRun.executorResult);
  const nonCtxValues = nonContextInputs(state.agentValues, p.contextFieldNames);
  if (isDirectRespondPayload(distillerRun.executorResult)) {
    const directRespondRun = buildDirectRespondExecutorRun(
      p,
      nonCtxValues,
      distillerRun
    );
    applyDistillerState(p);
    return {
      ...state,
      executorInputs: {
        // The real task string, so the contextMap trajectory update reads a
        // meaningful `executorRequest` from the skip run too.
        executorRequest: String(distillerRun.executorResult.args?.[0] ?? ''),
        [directRun]: directRespondRun,
      },
      originalNonCtxValues: nonCtxValues,
    };
  }
  const rawExecutorInputs = buildExecutorHandoffInputs(
    p,
    state._sharedSession,
    nonCtxValues,
    distillerRun
  );
  return {
    ...state,
    executorInputs: rawExecutorInputs,
    originalNonCtxValues: nonCtxValues,
  };
}

/**
 * Assemble the responder's non-context values from the executor stage's
 * returned values plus the original input. Restores executor-excluded fields
 * and any original key the executor stage dropped (stage-level auto-promotion
 * keeps oversized values runtime-only, so they never come back in
 * `nonContextValues`), substitutes a truncated preview for oversized string
 * values when auto-upgrade is on (the responder synthesizes from executor
 * evidence — it has no runtime to read full values from, so non-string
 * oversized values pass through untouched), then drops
 * `responderExcludeFields`. With `responderMemories` on, `memories` carries
 * the run's loaded memories (the executor stage's, which include forward-time
 * and recalled ones) rendered as markdown. Shared by the flow, streaming, and
 * evaluation paths.
 */
export function finalizeResponderNonContextValues(
  p: any,
  executorValues: Record<string, unknown>,
  originalNonCtxValues: Record<string, unknown>
): Record<string, unknown> {
  // Drop internal handoff fields before restoring original user inputs.
  const {
    executorRequest: _request,
    distilledContextSummary: _summary,
    contextMetadata: _metadata,
    memories: loadedMemories,
    ...out
  } = executorValues;
  const executorExclude: Set<string> = p.executorExcludeFields;
  for (const [key, value] of Object.entries(originalNonCtxValues)) {
    if (executorExclude.has(key) || !(key in out)) {
      out[key] = value;
    }
  }

  const autoContext = p.autoUpgradeResolved?.contextFields as
    | { enabled: boolean; promoteAboveChars: number; previewChars: number }
    | undefined;
  if (autoContext?.enabled) {
    const fieldByName = new Map<string, { type?: unknown }>(
      (p.fullSignature?.getInputFields?.() ?? []).map(
        (fld: { name: string }) => [fld.name, fld]
      )
    );
    for (const [key, value] of Object.entries(out)) {
      if (
        typeof value !== 'string' ||
        value.length <= autoContext.promoteAboveChars ||
        AUTO_PROMOTION_RESERVED_FIELDS.has(key) ||
        !fieldAcceptsStringPreview(fieldByName.get(key) as any)
      ) {
        continue;
      }
      out[key] = buildContextFieldPromptInlineValue(value, {
        kind: 'truncate',
        keepInPromptChars: autoContext.previewChars,
        reverseTruncate: false,
      });
    }
  }

  const responderExclude: Set<string> = p.responderExcludeFields;
  for (const key of responderExclude) delete out[key];
  if (p.responderMemoriesEnabled === true) {
    const memoriesMarkdown = renderMemoriesPromptMarkdown(
      Array.isArray(loadedMemories) ? loadedMemories : undefined
    );
    if (memoriesMarkdown) {
      out.memories = memoriesMarkdown;
    } else {
      delete out.memories;
    }
  }
  return out;
}

/**
 * After the executor runs, build the input for the responder. Starts
 * from the task executor's nonContextValues (so inputUpdateCallback edits
 * survive), restores actor-excluded fields from the original input, then
 * removes `responderExcludeFields`.
 */
function buildResponderInputFromExecutor(p: any, state: any) {
  const executorRun = state.executorResult;
  throwOnClarification(executorRun.executorResult, p.executor);
  const nonCtxForResponder = finalizeResponderNonContextValues(
    p,
    executorRun.nonContextValues,
    state.originalNonCtxValues
  );
  const usedMemories = mergeUsedMemoryResults(
    state.distillerResult?.usedMemories,
    executorRun.usedMemories ?? []
  );
  const usedSkills = mergeUsedSkillResults(
    state.distillerResult?.usedSkills,
    executorRun.usedSkills ?? []
  );
  notifyUsedMemories(p, state.forwardOptions, usedMemories);
  notifyUsedSkills(p, state.forwardOptions, usedSkills);
  return {
    ...state,
    usedMemories,
    usedSkills,
    responderInput: {
      nonContextValues: nonCtxForResponder,
      executorResult: executorRun.executorResult,
    },
  };
}

async function finishPipeline(p: any, state: any) {
  await p._updateContextMapFromPipelineState?.(
    state.ai,
    state,
    state.responderResult
  );
  await p._updatePlaybookFromPipelineState?.(state);
  return state;
}

function getUsedMemoriesCallback(
  p: any,
  options: unknown
): AxAgentUsedMemoriesCallback | undefined {
  const forwardCallback = (options as { onUsedMemories?: unknown } | undefined)
    ?.onUsedMemories;
  if (typeof forwardCallback === 'function') {
    return forwardCallback as AxAgentUsedMemoriesCallback;
  }
  return typeof p.options?.onUsedMemories === 'function'
    ? p.options.onUsedMemories
    : undefined;
}

function notifyUsedMemories(
  p: any,
  options: unknown,
  usedMemories: readonly AxAgentUsedMemory[]
): void {
  const callback = getUsedMemoriesCallback(p, options);
  if (!callback) {
    return;
  }
  Promise.resolve(callback(usedMemories)).catch(() => {});
}

function getUsedSkillsCallback(
  p: any,
  options: unknown
): AxAgentUsedSkillsCallback | undefined {
  const forwardCallback = (options as { onUsedSkills?: unknown } | undefined)
    ?.onUsedSkills;
  if (typeof forwardCallback === 'function') {
    return forwardCallback as AxAgentUsedSkillsCallback;
  }
  return typeof p.options?.onUsedSkills === 'function'
    ? p.options.onUsedSkills
    : undefined;
}

function notifyUsedSkills(
  p: any,
  options: unknown,
  usedSkills: readonly AxAgentUsedSkill[]
): void {
  const callback = getUsedSkillsCallback(p, options);
  if (!callback) {
    return;
  }
  Promise.resolve(callback(usedSkills)).catch(() => {});
}

export function buildPipelineFlow<IN extends AxGenIn, OUT extends AxGenOut>(
  pipeline: AxAgent<IN, OUT>
) {
  const p = pipeline as any;
  // The agent sets each stage call's identity itself.
  return withoutNodeStages(
    flow<PipelineForwardState<IN>, OUT>({
      autoParallel: false,
    })
      .node('distiller', new ActorStageProgram(p.distiller, 'ctx') as any)
      .node('executor', new ActorStageProgram(p.executor, 'task') as any)
      .node(
        'responder',
        new FinalResponderStageProgram(p.responder, 'task') as any
      )
      .execute(
        'distiller',
        (state) =>
          ({
            ...state.agentValues,
            [actorMCPContext]: state.forwardOptions?._mcpExecutionContext,
          }) as any,
        p.distillerAi ? { ai: p.distillerAi } : undefined
      )
      .map((state) => buildExecutorInputsFromDistiller(p, state))
      .execute(
        'executor',
        (state) => ({
          ...(state as any).executorInputs,
          [actorMCPContext]: state.forwardOptions?._mcpExecutionContext,
        }),
        p.executorAi ? { ai: p.executorAi } : undefined
      )
      .map((state) => buildResponderInputFromExecutor(p, state))
      .execute(
        'responder',
        (state) => (state as any).responderInput,
        p.responderAi ? { ai: p.responderAi } : undefined
      )
      .map((state) => finishPipeline(p, state))
      .returns((state) => state.responderResult as OUT)
  );
}

/** Prepare the same continuation, input and runtime for both delivery modes. */
async function openPipeline<
  IN extends AxGenIn,
  OUT extends AxGenOut,
  T extends Readonly<AxAIService>,
>(
  pipeline: AxAgent<IN, OUT>,
  ai: T,
  values: IN,
  options:
    | Readonly<AxAgentForwardOptions<T> | AxAgentStreamingForwardOptions<T>>
    | undefined,
  streaming: boolean
) {
  const p = pipeline as any;
  const runtimeScope = await beginAgentRuntimeScope(
    pipeline,
    ai,
    options,
    streaming
  );
  try {
    const mcpExecutionContext = await axResolveMCPExecutionContext(
      runtimeScope.options,
      p.options ?? {}
    );
    const runOptions = mcpExecutionContext
      ? {
          ...runtimeScope.options,
          _mcpExecutionContext: mcpExecutionContext,
        }
      : runtimeScope.options;
    await mcpExecutionContext?.restoreContinuationState(p.executor.state?.mcp);
    const agentValues = await transcribeAgentAudioInputs(
      p.distillerAi ?? ai,
      p.fullSignature ?? pipeline.getSignature(),
      values,
      runOptions as any
    );
    p._syncContextMapPrompt?.();
    const session = beginPipelineSharedSession(p);
    if (p.options?.decisionOptions) {
      // Keep executor-only presets out of automatic distiller searches.
      session.executorSkillIds = new Set([
        ...p.executor.currentSkillsPromptState.loaded.keys(),
        ...(options?.skills ?? []).map((skill) => skill.id ?? skill.name),
      ]);
    }
    return {
      state: {
        agentValues,
        ai,
        forwardOptions: runOptions,
        _sharedSession: session,
      },
      close(error?: unknown) {
        try {
          endPipelineSharedSession(p, session);
        } finally {
          runtimeScope.finish(error);
        }
      },
    };
  } catch (error) {
    runtimeScope.finish(error);
    throw error;
  }
}

export async function forwardPipeline<
  IN extends AxGenIn,
  OUT extends AxGenOut,
  T extends Readonly<AxAIService>,
>(
  pipeline: AxAgent<IN, OUT>,
  ai: T,
  values: IN,
  options?: Readonly<AxProgramForwardOptionsWithModels<T>>
): Promise<OUT> {
  const run = await openPipeline(pipeline, ai, values, options, false);
  let failure: unknown;
  try {
    return await (pipeline as any).pipelineFlow.forward(
      ai,
      run.state,
      run.state.forwardOptions
    );
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    run.close(failure);
  }
}

// AxFlow streams terminal AxGen nodes only. Keep the responder iterator
// pull-driven, sharing the flow's handoffs and completion hooks.
export async function* streamingForwardPipeline<
  IN extends AxGenIn,
  OUT extends AxGenOut,
  T extends Readonly<AxAIService>,
>(
  pipeline: AxAgent<IN, OUT>,
  ai: T,
  values: IN,
  options?: Readonly<AxProgramStreamingForwardOptionsWithModels<T>>
): AxGenStreamingOut<OUT> {
  const p = pipeline as any;
  const run = await openPipeline(pipeline, ai, values, options, true);
  const { forwardOptions, agentValues } = run.state;
  const { control, executionPath: path = 'root' } = forwardOptions;
  const stageOptions = (stage: string, service: AxAIService) => ({
    ...(service === ai
      ? forwardOptions
      : withoutPrimaryModelOptions(forwardOptions)),
    executionPath: `${path}/${stage}`,
  });
  let status: 'aborted' | 'failed' | 'completed' = 'aborted';
  let failure: unknown;
  try {
    control?.emit({ type: 'started', path });
    const distiller = p.distillerAi ?? ai;
    const distillerResult = await p.distiller.run(
      distiller,
      agentValues,
      stageOptions('distiller', distiller)
    );
    const handoff = buildExecutorInputsFromDistiller(p, {
      ...run.state,
      distillerResult,
    });
    const executor = p.executorAi ?? ai;
    const executorResult =
      handoff.executorInputs[directRun] ??
      (await p.executor.run(
        executor,
        handoff.executorInputs,
        stageOptions('executor', executor)
      ));
    const state = buildResponderInputFromExecutor(p, {
      ...handoff,
      executorResult,
    });
    const responder = p.responderAi ?? ai;
    const stream: AxGenStreamingOut<OUT> = p.responder.streamingForward(
      responder,
      {
        ...state.responderInput,
        options: stageOptions('responder', responder),
      }
    );
    // Only a context map needs a copy of the completed stream. Never mutate
    // a delta held by a caller, or learn from partial/cancelled answers.
    let buffer: AxGenDeltaOut<OUT>[] = [];
    for await (const chunk of stream) {
      if (p.contextMap) {
        if (buffer[0]?.version !== chunk.version) buffer = [];
        mergeDeltas(buffer, { ...chunk, delta: { ...chunk.delta } });
      }
      yield chunk;
    }
    await finishPipeline(p, { ...state, responderResult: buffer[0]?.delta });
    status = 'completed';
  } catch (error) {
    failure = error;
    status = 'failed';
    throw error;
  } finally {
    try {
      control?.emit(
        status === 'failed'
          ? { type: status, path, error: failure }
          : { type: status, path }
      );
    } finally {
      run.close(failure);
    }
  }
}

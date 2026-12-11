import type {
  AxChatRequest,
  AxChatResponseResult,
  AxStageIdentity,
  AxTokenUsage,
} from '../ai/types.js';

/** Which structured-output contract a model request was rendered under. */
export type AxModelCallOutputContract =
  | 'json_schema'
  | 'json_object'
  | 'function'
  | 'text';

/**
 * @internal The structured-output contract a request is rendered under:
 * `function` when it forces or offers Ax's output function (offered beside
 * the user's tools, the prompt asks for the reply through it), else the
 * response format's type, else text.
 */
export const outputContractOf = (
  request: Readonly<
    Pick<AxChatRequest, 'functionCall' | 'functions' | 'responseFormat'>
  >,
  structuredOutputFunctionName: string
): AxModelCallOutputContract => {
  const functionCall = request.functionCall;
  if (
    (typeof functionCall === 'object' &&
      functionCall.function.name === structuredOutputFunctionName) ||
    request.functions?.some((fn) => fn.name === structuredOutputFunctionName)
  ) {
    return 'function';
  }
  if (request.responseFormat?.type === 'json_schema') return 'json_schema';
  if (request.responseFormat?.type === 'json_object') return 'json_object';
  return 'text';
};

/** A function call as the model wrote it. */
export type AxModelCallFunctionCall = {
  id?: string;
  name: string;
  arguments: unknown;
};

/**
 * One model call an AxGen made: exactly what the model was given, what it
 * wrote, and whether Ax took the reply.
 */
export type AxModelCall = {
  /** The chat prompt exactly as sent. */
  messages: AxChatRequest['chatPrompt'];
  functions?: AxChatRequest['functions'];
  responseFormat?: AxChatRequest['responseFormat'];
  outputContract: AxModelCallOutputContract;
  /** The reply text as the model wrote it (index 0). */
  reply: string;
  functionCalls?: AxModelCallFunctionCall[];
  /**
   * Whether Ax used the reply: it parsed and validated, or its function calls
   * ran. False when it was refused (a parse, validation or assertion failure,
   * a refusal, or a reply cut off at the output limit).
   */
  accepted: boolean;
  /** The text Ax sent back after refusing the reply, when it sent one. */
  correction?: string;
  usage?: AxTokenUsage;
};

/**
 * The prompt as the model sees it. An assistant message Ax kept in memory
 * carries its finishReason, which is Ax's bookkeeping: no provider sends it
 * to the model, and the other Ax languages do not keep it.
 */
export const promptAsSent = (
  prompt: AxChatRequest['chatPrompt']
): AxChatRequest['chatPrompt'] =>
  clone(prompt).map((message) => {
    if (message.role !== 'assistant' || !('finishReason' in message)) {
      return message;
    }
    const { finishReason: _finishReason, ...rest } =
      message as typeof message & {
        finishReason?: unknown;
      };
    return rest as typeof message;
  });

/** What the executor ran for an accepted agent reply. */
export type AxTurnRecordExecution = {
  /** The code as the runtime ran it. */
  code: string;
  /** The output the agent logged for it, as the next turn's prompt shows it. */
  output: string;
  isError: boolean;
};

/**
 * One model call of a run, in the order the calls happened: which stage
 * made it, exactly what the model was given and wrote, and whether Ax took
 * the reply. Agents, AxGen and AxFlow all produce them.
 */
export type AxTurnRecord = { identity: AxStageIdentity } & AxModelCall & {
    /** Agent executor and distiller calls whose code ran. */
    execution?: AxTurnRecordExecution;
  };

/**
 * Receives each turn record of a run as soon as Ax knows how the call ended.
 * Ax waits for it; an error it throws ends the run.
 */
export type AxTurnRecordCallback = (
  record: Readonly<AxTurnRecord>
) => void | Promise<void>;

/**
 * What a reply has to carry for an AxGen to accept it: its output fields.
 * Under a JSON or function output contract the reply is an object keyed by
 * field `name`; under the text contract each field is written as
 * `<title>: <value>`.
 */
export type AxGenReplyContract = {
  outputFields: readonly {
    name: string;
    title: string;
    isOptional: boolean;
  }[];
};

/** @internal Forward option key under which an AxGen records its model calls. */
export const modelCallRecorderKey = Symbol.for('ax.modelCallRecorder');

const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

/**
 * @internal Forward option key: the chat prompt an AxGen sends in place of the
 * one it would render. An agent's append prompt layout passes the previous
 * turn's prompt, the reply to it and what is new.
 */
export const promptOverrideKey = Symbol.for('ax.promptOverride');

/**
 * The override prompt with its cache breakpoint at the end of the earlier
 * turns: the last assistant message carries it when context caching is on, so
 * a provider can reuse everything before the new message. Earlier assistant
 * messages lose theirs, so breakpoints do not pile up turn after turn.
 */
export const withPromptOverrideCache = (
  prompt: AxChatRequest['chatPrompt'],
  contextCache: boolean
): AxChatRequest['chatPrompt'] => {
  let last = -1;
  for (let index = prompt.length - 1; index >= 0; index--) {
    if (prompt[index]?.role === 'assistant') {
      last = index;
      break;
    }
  }
  return clone(prompt).map((message, index) => {
    if (message.role !== 'assistant') return message;
    const { cache: _cache, ...rest } = message as typeof message & {
      cache?: boolean;
    };
    return (
      contextCache && index === last ? { ...rest, cache: true } : rest
    ) as typeof message;
  });
};

/**
 * Collects the model calls of one or more AxGen forwards, in call order.
 *
 * AxGen begins a call when it sends a request, adds the reply when it has it,
 * and settles it once it knows whether the reply was used. A call that is
 * still unsettled when the next one begins, or when the calls are taken, was
 * not used: its forward failed before settling it. A request that ended
 * without a reply (a transport error, or a refusal the provider raised as an
 * error) is not a model call and is dropped.
 */
export class ModelCallRecorder {
  private readonly settled: AxModelCall[] = [];
  private pending?: AxModelCall;
  private responded = false;

  begin(
    request: Readonly<
      Pick<
        AxChatRequest,
        'chatPrompt' | 'functions' | 'functionCall' | 'responseFormat'
      >
    >,
    structuredOutputFunctionName: string
  ): void {
    this.settlePending(false);
    const outputContract = outputContractOf(
      request,
      structuredOutputFunctionName
    );
    this.pending = {
      messages: promptAsSent(request.chatPrompt),
      ...(request.functions && request.functions.length > 0
        ? {
            functions: clone(
              request.functions.map(({ name, description, parameters }) => ({
                name,
                description,
                ...(parameters !== undefined ? { parameters } : {}),
              }))
            ),
          }
        : {}),
      ...(request.responseFormat
        ? { responseFormat: clone(request.responseFormat) }
        : {}),
      outputContract,
      reply: '',
      accepted: false,
    };
    this.responded = false;
  }

  respond(
    result: Readonly<
      Pick<AxChatResponseResult, 'content' | 'functionCalls'>
    > | null,
    usage?: Readonly<AxTokenUsage>
  ): void {
    const call = this.pending;
    if (!call) return;
    this.responded = true;
    call.reply = result?.content ?? '';
    const functionCalls = (result?.functionCalls ?? [])
      .filter((fc) => fc?.function?.name)
      .map((fc) => ({
        ...(fc.id ? { id: fc.id } : {}),
        name: fc.function.name,
        arguments: clone(fc.function.params ?? {}),
      }));
    if (functionCalls.length > 0) call.functionCalls = functionCalls;
    else delete call.functionCalls;
    if (usage) call.usage = clone(usage) as AxTokenUsage;
  }

  settle(accepted: boolean, correction?: string): void {
    const call = this.pending;
    if (!call) return;
    this.pending = undefined;
    if (!this.responded) return;
    call.accepted = accepted;
    if (correction !== undefined && correction !== '') {
      call.correction = correction;
    }
    this.settled.push(call);
  }

  /** The calls so far, in order; an unsettled call counts as not used. */
  take(): AxModelCall[] {
    this.settlePending(false);
    return this.settled.splice(0, this.settled.length);
  }

  private settlePending(accepted: boolean): void {
    if (this.pending) this.settle(accepted);
  }
}

/** The text of a correction message Ax sends after refusing a reply. */
export function correctionText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === 'object' && 'text' in part
          ? String((part as { text: unknown }).text ?? '')
          : ''
      )
      .join('');
  }
  return '';
}

/**
 * The stage identity a program's model calls report when nothing set one:
 * the program's `stage` (or `fallbackStage`), turn 0, and the run id from
 * `usageContext.runId`.
 */
export const programStageIdentity = (
  options: Readonly<{
    stage?: string;
    usageContext?: Readonly<{ runId?: string }>;
  }>,
  fallbackStage: string,
  componentPrefix: string,
  turn = 0
): AxStageIdentity => {
  const stage = options.stage || fallbackStage;
  const runId = options.usageContext?.runId;
  return {
    agentId: 'root',
    stage,
    componentId: `${componentPrefix}.${stage}`,
    turn,
    ...(runId !== undefined ? { runId } : {}),
  };
};

/**
 * Starts a program forward that reports its own stage identity and, given
 * `onTurnRecord`, records its own turns. Returns the options to run with and
 * a `flush` that hands the recorded calls to `onTurnRecord` once the run
 * ends. Returns undefined when there is nothing to do: an enclosing program
 * (an agent) records this forward's calls, or there is neither a callback
 * nor a stage to report.
 */
export function startProgramTurnRecording<O>(
  options: O,
  fallbackStage: string,
  componentPrefix: string
): { options: O; flush: () => Promise<void> } | undefined {
  const values = (options ?? {}) as Record<string | symbol, unknown> & {
    stage?: string;
    stageIdentity?: AxStageIdentity;
    onTurnRecord?: AxTurnRecordCallback;
    usageContext?: { runId?: string };
  };
  if (values[modelCallRecorderKey]) return undefined;
  const onTurnRecord =
    typeof values.onTurnRecord === 'function' ? values.onTurnRecord : undefined;
  if (!onTurnRecord && !values.stage && !values.stageIdentity) {
    return undefined;
  }
  const identity =
    values.stageIdentity ??
    programStageIdentity(values, fallbackStage, componentPrefix);
  if (!onTurnRecord) {
    return {
      options: { ...values, stageIdentity: identity } as O,
      flush: async () => {},
    };
  }
  const recorder = new ModelCallRecorder();
  return {
    options: {
      ...values,
      stageIdentity: identity,
      [modelCallRecorderKey]: recorder,
    } as O,
    flush: async () => {
      for (const call of recorder.take()) {
        await onTurnRecord({ identity: { ...identity }, ...call });
      }
    },
  };
}

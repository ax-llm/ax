/** Copied from the frozen diagnostic meter; external benchmark configuration is explicit. */
import type {
  AxAIService,
  AxChatRequest,
  AxChatResponse,
} from '../../src/ax/index.js';

export type RequestLog = {
  index: number;
  purpose: string;
  promptChars: number;
  elapsedMs?: number;
  usage?: AxChatResponse['modelUsage'];
  providerSettled?: boolean;
  usageComplete?: boolean;
  cancellationRequested?: boolean;
  error?: string;
  request: AxChatRequest;
  response?: AxChatResponse;
  chunks?: AxChatResponse[];
};
export type CallLog = {
  id: string;
  name: string;
  args: unknown;
  modelRequest: number;
  status?: string;
  resultChars?: number;
  result?: unknown;
  error?: string;
};

export class HarnessBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HarnessBudgetError';
  }
}
export const errorText = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);
const stringify = (value: unknown) => JSON.stringify(value) ?? String(value);

// Providers may ignore AbortSignal. Stop the caller promptly while separately
// tracking the underlying request until it settles or finalization times out.
export const raceAbort = <T>(
  pending: Promise<T>,
  signal: AbortSignal
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
    if (signal.aborted) onAbort();
  });

type PendingRequest = {
  done: Promise<void>;
  cancel: (reason: unknown) => void;
  seal: () => void;
};
export type RequestSettlement = {
  unresolvedRequestIndices: number[];
  settledRequests: number;
  cancellationRequested: number;
};

export class Meter {
  requests: RequestLog[] = [];
  calls: CallLog[] = [];
  codeCalls = 0;
  memoryWrites = 0;
  lastActorRequest = 0;
  budgetFailure?: string;
  beforeRequest?: () => void;
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly pending = new Map<number, PendingRequest>();
  private finalization?: Promise<RequestSettlement>;
  constructor(
    signal: AbortSignal,
    readonly limits: {
      requestLimit: number;
      outputTokens: number;
      settleTimeoutMs: number;
    },
    private readonly recordEvent?: (event: unknown) => void
  ) {
    this.signal = AbortSignal.any([signal, this.controller.signal]);
  }

  finishRun(waitMs = this.limits.settleTimeoutMs): Promise<RequestSettlement> {
    this.finalization ??= this.finishPending(waitMs);
    return this.finalization;
  }

  private async finishPending(waitMs: number): Promise<RequestSettlement> {
    this.controller.abort(
      new DOMException('Evaluation run finished.', 'AbortError')
    );
    for (const entry of this.pending.values()) entry.cancel(this.signal.reason);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all([...this.pending.values()].map((entry) => entry.done)),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, waitMs));
      }),
    ]);
    if (timer) clearTimeout(timer);
    const unresolvedRequestIndices = [...this.pending.keys()];
    // Persist an honest bounded snapshot. A late provider completion cannot
    // silently rewrite the already-emitted trace or its reported token totals.
    for (const entry of this.pending.values()) entry.seal();
    return {
      unresolvedRequestIndices,
      settledRequests: this.requests.length - unresolvedRequestIndices.length,
      cancellationRequested: this.requests.filter(
        (request) => request.cancellationRequested
      ).length,
    };
  }
  service(
    target: AxAIService,
    purpose: string,
    transform?: (request: Readonly<AxChatRequest>) => Promise<AxChatRequest>
  ): AxAIService {
    return new Proxy(target, {
      get: (service, property, receiver) => {
        if (property === 'resolveChatService' && service.resolveChatService) {
          return async (
            ...parameters: Parameters<
              NonNullable<AxAIService['resolveChatService']>
            >
          ) => {
            const resolved = await raceAbort(
              service.resolveChatService!(...parameters),
              this.signal
            );
            return {
              ...resolved,
              service: this.service(resolved.service, purpose, transform),
            };
          };
        }
        if (property === 'chat')
          return async (
            input: Readonly<AxChatRequest>,
            options?: Parameters<AxAIService['chat']>[1]
          ) => {
            this.signal.throwIfAborted();
            this.beforeRequest?.();
            // Transformation may itself need a counted summarization request.
            const transformed = transform
              ? await raceAbort(transform(input), this.signal)
              : { ...input };
            this.signal.throwIfAborted();
            this.beforeRequest?.();
            const request = {
              ...transformed,
              modelConfig: {
                ...transformed.modelConfig,
                maxTokens: this.limits.outputTokens,
              },
            };
            if (this.requests.length >= this.limits.requestLimit) {
              this.budgetFailure = `Model request budget ${this.limits.requestLimit} exhausted.`;
              throw new HarnessBudgetError(this.budgetFailure);
            }
            const record: RequestLog = {
              index: this.requests.length + 1,
              purpose,
              promptChars: stringify(request.chatPrompt).length,
              request: JSON.parse(stringify(request)) as AxChatRequest,
            };
            this.requests.push(record);
            this.recordEvent?.({ type: 'request-start', record });
            if (purpose === 'agent') this.lastActorRequest = record.index;
            const start = performance.now();
            const signal = options?.abortSignal
              ? AbortSignal.any([this.signal, options.abortSignal])
              : this.signal;
            let reader: ReadableStreamDefaultReader<AxChatResponse> | undefined;
            let usage: AxChatResponse['modelUsage'];
            let settled = false;
            let sealed = false;
            let cancellation: Promise<void> | undefined;
            let resolveDone!: () => void;
            const done = new Promise<void>((resolve) => {
              resolveDone = resolve;
            });
            const finish = (complete: boolean, error?: unknown) => {
              if (settled) return;
              settled = true;
              signal.removeEventListener('abort', onAbort);
              if (!sealed) {
                record.usage = usage;
                record.usageComplete = complete && usage?.tokens !== undefined;
                record.providerSettled = true;
                record.elapsedMs = Math.round(performance.now() - start);
                if (error !== undefined) record.error ??= errorText(error);
                this.recordEvent?.({ type: 'request-settled', record });
              }
              this.pending.delete(record.index);
              resolveDone();
            };
            const cancel = (reason: unknown) => {
              if (settled) return;
              if (!sealed) {
                record.cancellationRequested = true;
                record.error ??= errorText(reason);
              }
              if (reader && !cancellation) {
                cancellation = reader.cancel(reason).then(
                  () => finish(false),
                  (error: unknown) => finish(false, error)
                );
              }
            };
            const onAbort = () => cancel(signal.reason);
            this.pending.set(record.index, {
              done,
              cancel,
              seal: () => {
                sealed = true;
                signal.removeEventListener('abort', onAbort);
                record.providerSettled = false;
                record.usage = usage;
                record.usageComplete = false;
                record.elapsedMs = Math.round(performance.now() - start);
                this.recordEvent?.({ type: 'request-unresolved', record });
              },
            });
            signal.addEventListener('abort', onAbort, { once: true });
            if (signal.aborted) onAbort();
            try {
              // Observe the real provider promise independently of the raced
              // caller. Usage returned during drain still belongs to this run.
              let provider: ReturnType<AxAIService['chat']>;
              try {
                provider = service.chat(request, {
                  ...options,
                  abortSignal: signal,
                });
              } catch (error) {
                finish(false, error);
                throw error;
              }
              const pending = provider.then(
                (response) => {
                  if (!(response instanceof ReadableStream)) {
                    if (!sealed) record.response = structuredClone(response);
                    usage = response.modelUsage;
                    finish(true);
                    return response;
                  }
                  reader = response.getReader();
                  if (signal.aborted || sealed) cancel(signal.reason);
                  return new ReadableStream<AxChatResponse>({
                    pull: async (controller) => {
                      try {
                        const next = await raceAbort(
                          reader!.read().then(
                            (value) => {
                              if (value.done) {
                                if (!cancellation) finish(!signal.aborted);
                              } else {
                                if (!sealed) {
                                  record.chunks ??= [];
                                  record.chunks.push(
                                    structuredClone(value.value)
                                  );
                                }
                                usage = value.value.modelUsage ?? usage;
                                if (!sealed) record.usage = usage;
                              }
                              return value;
                            },
                            (error: unknown) => {
                              finish(false, error);
                              throw error;
                            }
                          ),
                          signal
                        );
                        if (next.done) controller.close();
                        else controller.enqueue(next.value);
                      } catch (error) {
                        if (!sealed) record.error ??= errorText(error);
                        cancel(error);
                        controller.error(error);
                      }
                    },
                    cancel: (reason) => {
                      cancel(reason);
                      return raceAbort(done, this.signal);
                    },
                  });
                },
                (error: unknown) => {
                  finish(false, error);
                  throw error;
                }
              );
              return await raceAbort(pending, signal);
            } catch (error) {
              if (!sealed) record.error ??= errorText(error);
              throw error;
            }
          };
        const value = Reflect.get(service, property, receiver);
        return typeof value === 'function' ? value.bind(service) : value;
      },
    });
  }
}

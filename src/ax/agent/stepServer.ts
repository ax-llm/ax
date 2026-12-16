import { AxMockAIService } from '../ai/mock/api.js';
import type {
  AxAIService,
  AxAIServiceOptions,
  AxChatRequest,
  AxChatResponse,
  AxStageIdentity,
} from '../ai/types.js';
import type { AxMetricFn } from '../dsp/common_types.js';
import { type AxTurnRecord, promptAsSent } from '../dsp/modelCallRecorder.js';
import type { AxAgentReplyContract } from './agentInternal/turnRecords.js';

/** The protocol this server speaks; see docs/AGENT_TRAINING_STEP_PROTOCOL.md. */
export const AX_STEP_PROTOCOL = 'ax-step/1';
/** The protocol revision this server speaks (`revision` in `GET /step/info`). */
const AX_STEP_REVISION = 3;
/** The result fields a client reads; a run's info may not use these names. */
const RESULT_FIELDS = new Set([
  'episode_id',
  'done',
  'status',
  'score',
  'error',
  'prediction',
  'turns',
]);

/** The part of an agent a step server uses. */
export type AxStepServerAgent = {
  forward(
    ai: AxAIService,
    values: Record<string, unknown>,
    options?: Record<string, unknown>
  ): Promise<unknown>;
  getReplyContract(stage?: 'executor' | 'distiller'): AxAgentReplyContract;
  getSignature(): { getInputFields(): readonly { name: string }[] };
};

export type AxStepServerOptions = {
  /**
   * Returns a fresh agent: every episode runs its own. With `run`, it only
   * supplies the reply contracts.
   */
  program: () => AxStepServerAgent;
  /** Scores a finished run; the same metric the optimizers take. */
  metric?: AxMetricFn;
  /**
   * Replaces the agent's forward and the metric, for a run that does more
   * than one forward or grades itself. It gets the model to use, the whole
   * example and the forward options to pass to every forward (they carry
   * `onTurnRecord`), and returns the prediction, the score and `info`: extra
   * fields for the result (a pass flag, a grade breakdown, a task id).
   */
  run?: (
    ai: AxAIService,
    example: Record<string, unknown>,
    options: Record<string, unknown>
  ) => Promise<{
    prediction: unknown;
    score: number;
    /** Return an error for a failed policy attempt. Throw for an infrastructure failure. */
    error?: string;
    info?: Record<string, unknown>;
  }>;
  /** What `GET /step/examples` serves. Without it that answers 404. */
  examples?:
    | readonly Record<string, unknown>[]
    | (() =>
        | readonly Record<string, unknown>[]
        | Promise<readonly Record<string, unknown>[]>);
  /**
   * The client features prompts are rendered for. Default: no native
   * functions, no streaming, the same as axllm.train's policy client.
   */
  features?: Record<string, unknown>;
  /**
   * Who answers a stage nobody trains: a stage name, or `helper` for calls
   * without a stage, mapped to `policy` (the trainer, recorded as not
   * trained) or `support`. By default the support model answers them, or the
   * trainer when there is none. Trained stages always go to the trainer.
   */
  routes?: Readonly<Record<string, 'policy' | 'support'>>;
  /**
   * Answers the stages the trainer does not train. Without one, the trainer
   * is asked for those too, and they are recorded as not trained.
   */
  support?: AxAIService;
  /** The stages the trainer trains. Default: `['executor']`. */
  stages?: readonly string[];
  /** Forward options for every run (`onTurnRecord` and `abortSignal` are the server's). */
  forwardOptions?: Record<string, unknown>;
  /** The score of a run whose agent failed. Default 0. */
  errorScore?: number;
  /**
   * How long the server waits for the agent's next call, and how long an
   * episode nobody drives can wait before it is reclaimed. Default 5 minutes.
   */
  timeoutMs?: number;
  /** How many episodes may be open at once; 0 for no limit. */
  capacity?: number;
  /** Use instead of capacity when admission is owned by an external pool. */
  physicalCapacity?: number;
  queueSize?: number;
  queueTimeoutMs?: number;
  metadata?: Record<string, unknown>;
  prepare?: (example: Record<string, unknown>) => {
    example: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  };
  /** Trusted server-side run functions selected by name. */
  candidates?: Readonly<
    Record<string, NonNullable<AxStepServerOptions['run']>>
  >;
};

/** One request, independent of the HTTP server carrying it. */
export type AxStepRequest = {
  method: string;
  path: string;
  body?: unknown;
  signal?: AbortSignal;
};
export type AxStepResponse = { status: number; body: Record<string, unknown> };

type FinishReason = 'stop' | 'length';

type Answer = {
  text: string;
  finishReason: FinishReason;
  promptTokens: number;
  completionTokens: number;
};

type Parked = {
  observation: Record<string, unknown>;
  answer: (reply: Answer) => void;
  fail: (error: Error) => void;
};

type Event = { kind: 'ask'; parked: Parked } | { kind: 'done' };

class EpisodeAbandonedError extends Error {
  constructor() {
    super('the episode was abandoned');
    this.name = 'EpisodeAbandonedError';
  }
}

class StepEpisode {
  readonly abort = new AbortController();
  readonly records: AxTurnRecord[] = [];
  /** How each trainer completion for a stage call ended, in call order. */
  readonly finishReasons: FinishReason[] = [];
  deadline: number;
  parked?: Parked;
  busy = false;
  closed = false;
  example: Record<string, unknown> = {};
  prediction: unknown;
  score?: number;
  info: Record<string, unknown> = {};
  error?: string;
  infrastructureError?: string;
  metadata?: Record<string, unknown>;
  private events: Event[] = [];
  private waiter?: (event: Event) => void;

  constructor(
    readonly id: string,
    private readonly timeoutMs: number
  ) {
    this.deadline = Date.now() + timeoutMs;
  }

  push(event: Event): void {
    const waiter = this.waiter;
    if (waiter) {
      this.waiter = undefined;
      waiter(event);
    } else {
      this.events.push(event);
    }
  }

  next(): Promise<Event | 'timeout'> {
    const queued = this.events.shift();
    if (queued) {
      return Promise.resolve(queued);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = undefined;
        resolve('timeout');
      }, this.timeoutMs);
      this.waiter = (event) => {
        clearTimeout(timer);
        resolve(event);
      };
    });
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    const parked = this.parked;
    this.parked = undefined;
    parked?.fail(new EpisodeAbandonedError());
    for (const event of this.events)
      if (event.kind === 'ask') event.parked.fail(new EpisodeAbandonedError());
    this.events = [];
    this.abort.abort(new EpisodeAbandonedError());
    this.push({ kind: 'done' });
  }
}

const plain = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value));

const errorText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/**
 * Serves an agent to a trainer in another process over the `ax-step/1`
 * protocol. Every model call from a trained stage is parked and handed to the
 * trainer as an observation; the trainer's completion is the model's reply.
 * When the run ends the server scores it with the metric and returns the
 * score and the run's turn records.
 *
 * `handle` takes one request and returns the response, so the server works
 * behind any HTTP framework:
 *
 * ```ts
 * import { createServer } from 'node:http';
 * const steps = new AxStepServer({ program: makeAgent, metric, support });
 * createServer(async (req, res) => {
 *   let text = '';
 *   for await (const chunk of req) text += chunk;
 *   const { status, body } = await steps.handle({
 *     method: req.method ?? 'GET',
 *     path: req.url ?? '/',
 *     body: text ? JSON.parse(text) : undefined,
 *   });
 *   res.writeHead(status, { 'content-type': 'application/json' });
 *   res.end(JSON.stringify(body));
 * }).listen(8090);
 * setInterval(() => steps.reap(), 1000);
 * ```
 */
export class AxStepServer {
  private readonly stages: ReadonlySet<string>;
  private readonly timeoutMs: number;
  private readonly capacity: number;
  private readonly open = new Map<string, StepEpisode>();
  private next = 0;
  private closed = false;
  private active = 0;
  private readonly runs = new Set<Promise<void>>();
  private readonly queue: ((admitted: boolean) => void)[] = [];
  private readonly candidates: Map<
    string,
    NonNullable<AxStepServerOptions['run']>
  >;
  private contracts?: Record<string, AxAgentReplyContract>;

  constructor(private readonly options: Readonly<AxStepServerOptions>) {
    this.stages = new Set(options.stages ?? ['executor']);
    this.timeoutMs = options.timeoutMs ?? 5 * 60_000;
    this.capacity = options.capacity ?? 0;
    this.candidates = new Map(Object.entries(options.candidates ?? {}));
    if (
      [...this.candidates].some(
        ([key, run]) => !key.trim() || typeof run !== 'function'
      )
    )
      throw new Error('Invalid step candidate');
    if (
      [
        this.capacity,
        options.physicalCapacity ?? 0,
        options.queueSize ?? 0,
      ].some((n) => !Number.isSafeInteger(n) || n < 0) ||
      (options.physicalCapacity && this.capacity) ||
      (options.queueSize && !this.capacity) ||
      !Number.isFinite(options.queueTimeoutMs ?? this.timeoutMs) ||
      (options.queueTimeoutMs ?? this.timeoutMs) <= 0
    )
      throw new Error('Invalid queue or capacity bounds');
    if (!options.metric && !options.run) {
      throw new Error('a step server needs a metric or a run function');
    }
    for (const [stage, route] of Object.entries(options.routes ?? {})) {
      if (route !== 'policy' && route !== 'support') {
        throw new Error(`route ${stage} to policy or support, not ${route}`);
      }
      if (route === 'support' && this.stages.has(stage)) {
        throw new Error(`${stage} is trained, so it cannot go to support`);
      }
      if (route === 'support' && !options.support) {
        throw new Error(`${stage} goes to support, but there is no support`);
      }
    }
  }

  /** Who answers a model call from `stage` ('' for a helper call). */
  private route(stage: string): 'policy' | 'support' {
    if (this.stages.has(stage)) {
      return 'policy';
    }
    return (
      this.options.routes?.[stage || 'helper'] ??
      (this.options.support ? 'support' : 'policy')
    );
  }

  async handle(request: Readonly<AxStepRequest>): Promise<AxStepResponse> {
    const path = request.path.split('?')[0] ?? '';
    const body = request.body;
    if (request.method === 'GET' && path === '/step/info') {
      return this.info();
    }
    if (request.method === 'GET' && path === '/step/examples') {
      return this.listExamples();
    }
    if (
      request.method === 'POST' &&
      (path === '/step/reset' || path === '/step')
    ) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return fail(400, 'invalid_body', 'the body must be a JSON object');
      }
      return path === '/step/reset'
        ? this.reset(body as Record<string, unknown>, request.signal)
        : this.step(body as Record<string, unknown>, request.signal);
    }
    if (request.method === 'DELETE' && path.startsWith('/step/')) {
      const id = path.slice('/step/'.length);
      if (id && !id.includes('/')) {
        return this.abandon(id);
      }
    }
    return fail(404, 'not_found', path);
  }

  /** Ends episodes nobody has driven for longer than the timeout; returns how many. */
  reap(): number {
    const now = Date.now();
    let reaped = 0;
    for (const episode of [...this.open.values()]) {
      if (episode.deadline < now && !episode.busy) {
        this.finish(episode);
        reaped++;
      }
    }
    return reaped;
  }

  /** Close admission and join active callbacks. Cancellation of the wait never frees an active slot. */
  async shutdown(signal?: AbortSignal): Promise<void> {
    this.close();
    const done = Promise.allSettled([...this.runs]);
    if (!signal) {
      await done;
      return;
    }
    signal.throwIfAborted();
    let abort!: () => void;
    try {
      await Promise.race([
        done,
        new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
        }),
      ]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  /** Abandons every open episode. */
  close(): void {
    this.closed = true;
    for (const waiter of this.queue.splice(0)) waiter(false);
    for (const episode of [...this.open.values()]) {
      this.finish(episode);
    }
  }

  private info(): AxStepResponse {
    if (!this.contracts) {
      const agent = this.options.program();
      this.contracts = {
        executor: agent.getReplyContract('executor'),
        distiller: agent.getReplyContract('distiller'),
      };
    }
    return {
      status: 200,
      body: {
        protocol: AX_STEP_PROTOCOL,
        revision: AX_STEP_REVISION,
        stages: [...this.stages],
        capacity: this.options.physicalCapacity || this.capacity,
        candidates: [...this.candidates.keys()].sort(),
        metadata: this.options.metadata ?? {},
        features: this.options.features ?? {
          functions: false,
          streaming: false,
        },
        support: Boolean(this.options.support),
        reply_contracts: plain(this.contracts),
      },
    };
  }

  private async listExamples(): Promise<AxStepResponse> {
    const source = this.options.examples;
    if (!source) {
      return fail(404, 'not_found', 'this server offers no examples');
    }
    const examples = typeof source === 'function' ? await source() : source;
    return { status: 200, body: { examples: plain(examples) } };
  }

  private acquire(signal?: AbortSignal): boolean | Promise<boolean> {
    if (signal?.aborted || this.closed) return false;
    if (!this.capacity || this.active < this.capacity) {
      this.active++;
      return true;
    }
    if (this.queue.length >= (this.options.queueSize ?? 0)) return false;
    return new Promise((resolve) => {
      const finish = (admitted: boolean) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        resolve(admitted);
      };
      const cancel = () => {
        const index = this.queue.indexOf(finish);
        if (index >= 0) this.queue.splice(index, 1);
        finish(false);
      };
      const timer = setTimeout(
        cancel,
        this.options.queueTimeoutMs ?? this.timeoutMs
      );
      signal?.addEventListener('abort', cancel, { once: true });
      this.queue.push(finish);
    });
  }

  private release() {
    const next = this.queue.shift();
    if (next) next(true);
    else this.active--;
  }

  private async reset(
    body: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<AxStepResponse> {
    if (this.closed) return fail(503, 'server_closed', 'Server shutting down');
    if (
      !body.example ||
      typeof body.example !== 'object' ||
      Array.isArray(body.example)
    )
      return fail(400, 'invalid_body', 'reset takes {"example": {...}}');
    let run = this.options.run;
    if (Object.hasOwn(body, 'candidate')) {
      run =
        typeof body.candidate === 'string'
          ? this.candidates.get(body.candidate)
          : undefined;
      if (!run) return fail(400, 'invalid_candidate', 'Unknown candidate');
    }
    let example = body.example as Record<string, unknown>;
    let metadata: Record<string, unknown> | undefined;
    try {
      if (this.options.prepare)
        ({ example, metadata } = this.options.prepare(example));
    } catch {
      return fail(400, 'invalid_example', 'Example rejected');
    }
    if (!(await this.acquire(signal)))
      return fail(503, 'no_capacity', 'Episode capacity unavailable');
    if (this.closed || signal?.aborted) {
      this.release();
      return gone();
    }
    const episode = new StepEpisode(`step-${++this.next}`, this.timeoutMs);
    episode.metadata = metadata;
    this.open.set(episode.id, episode);
    episode.busy = true;
    const task = this.play(episode, example, body.run_id, run).finally(() => {
      this.runs.delete(task);
      this.release();
    });
    this.runs.add(task);
    return this.waitForObservation(episode, signal);
  }

  private async waitForObservation(episode: StepEpisode, signal?: AbortSignal) {
    const cancel = () => this.finish(episode);
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      return await this.advance(episode);
    } finally {
      signal?.removeEventListener('abort', cancel);
      episode.busy = false;
    }
  }

  private async step(
    body: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<AxStepResponse> {
    const id = String(body.episode_id ?? '');
    if (typeof body.completion !== 'string') {
      return fail(
        400,
        'invalid_body',
        'step takes {"episode_id", "completion"}'
      );
    }
    const finishReason = body.finish_reason ?? 'stop';
    if (finishReason !== 'stop' && finishReason !== 'length') {
      return fail(400, 'invalid_body', 'finish_reason is "stop" or "length"');
    }
    const episode = this.open.get(id);
    if (!episode) {
      return gone();
    }
    const parked = episode.parked;
    if (episode.busy || !parked) {
      return fail(
        409,
        'nothing_awaiting',
        'This episode is not waiting for a completion.'
      );
    }
    episode.busy = true;
    episode.parked = undefined;
    parked.answer({
      text: body.completion,
      finishReason,
      promptTokens: Number(body.prompt_tokens ?? 0) || 0,
      completionTokens: Number(body.completion_tokens ?? 0) || 0,
    });
    return this.waitForObservation(episode, signal);
  }

  private abandon(id: string): AxStepResponse {
    const episode = this.open.get(id);
    if (!episode) {
      return gone();
    }
    this.finish(episode);
    return {
      status: 200,
      body: { episode_id: id, done: true, status: 'abandoned' },
    };
  }

  private finish(episode: StepEpisode): void {
    this.open.delete(episode.id);
    episode.close();
  }

  /** Waits for the agent's next call or the end of the run. */
  private async advance(episode: StepEpisode): Promise<AxStepResponse> {
    const event = await episode.next();
    if (episode.closed) {
      // A pending ask may already have left the queue when cancellation wins.
      if (event !== 'timeout' && event.kind === 'ask') {
        event.parked.fail(new EpisodeAbandonedError());
      }
      return gone();
    }
    episode.deadline = Date.now() + this.timeoutMs;
    if (event === 'timeout') {
      this.finish(episode);
      return fail(
        504,
        'episode_timeout',
        'The agent neither asked for a completion nor finished in time.'
      );
    }
    if (event.kind === 'ask') {
      episode.parked = event.parked;
      return {
        status: 200,
        body: {
          episode_id: episode.id,
          done: false,
          ...(episode.metadata && { metadata: episode.metadata }),
          observation: {
            ...event.parked.observation,
            ...(episode.metadata && { metadata: episode.metadata }),
          },
        },
      };
    }
    this.finish(episode);
    if (episode.infrastructureError !== undefined) {
      return fail(500, 'episode_failed', 'Episode could not be graded');
    }
    const failed = episode.error !== undefined;
    let score = this.options.errorScore ?? 0;
    if (!failed && episode.score !== undefined) {
      score = episode.score;
    }
    if (!Number.isFinite(score))
      return fail(500, 'episode_failed', 'score must be finite');
    const info = Object.fromEntries(
      Object.entries(episode.info).filter(([key]) => !RESULT_FIELDS.has(key))
    );
    return {
      status: 200,
      body: {
        ...(plain(info) as Record<string, unknown>),
        ...(episode.metadata && { metadata: episode.metadata }),
        episode_id: episode.id,
        done: true,
        status: failed ? 'failed' : 'completed',
        score,
        error: episode.error ?? null,
        prediction: plain(episode.prediction),
        turns: (() => {
          const finishReasons = [...episode.finishReasons];
          return episode.records.map((record) => {
            const stage = String(record.identity?.stage ?? '');
            const trained = this.stages.has(stage);
            const fromTrainer = this.route(stage) === 'policy';
            return {
              trained,
              from_trainer: fromTrainer,
              finish_reason: fromTrainer
                ? (finishReasons.shift() ?? null)
                : null,
              record: plain(record),
            };
          });
        })(),
      },
    };
  }

  /** Runs the agent; trained-stage calls are parked for the trainer. */
  private async play(
    episode: StepEpisode,
    example: Record<string, unknown>,
    runId: unknown,
    run: AxStepServerOptions['run']
  ): Promise<void> {
    episode.example = example;
    const { support } = this.options;
    const ai = new AxMockAIService<string>({
      name: 'ax-step',
      features: (this.options.features ?? {
        functions: false,
        streaming: false,
      }) as never,
      chatResponse: async (
        req: Readonly<AxChatRequest<unknown>>,
        options?: Readonly<AxAIServiceOptions>
      ): Promise<AxChatResponse> => {
        const identity = options?.stageIdentity as AxStageIdentity | undefined;
        const stage = String(identity?.stage ?? '');
        if (this.route(stage) === 'support' && support) {
          try {
            return (await support.chat(req, options)) as AxChatResponse;
          } catch (error) {
            episode.infrastructureError = errorText(error);
            throw error;
          }
        }
        if (episode.closed) {
          throw new EpisodeAbandonedError();
        }
        const reply = await new Promise<Answer>((answer, reject) => {
          episode.push({
            kind: 'ask',
            parked: {
              observation: {
                identity: plain(identity ?? {}),
                messages: plain(promptAsSent(req.chatPrompt)),
                functions: plain(req.functions),
                response_format: plain(req.responseFormat),
              },
              answer,
              fail: reject,
            },
          });
        });
        if (stage) {
          episode.finishReasons.push(reply.finishReason);
        }
        return {
          results: [
            { index: 0, content: reply.text, finishReason: reply.finishReason },
          ],
          modelUsage: {
            ai: 'ax-step',
            model: 'ax-step',
            tokens: {
              promptTokens: reply.promptTokens,
              completionTokens: reply.completionTokens,
              totalTokens: reply.promptTokens + reply.completionTokens,
            },
          },
        };
      },
    });
    try {
      const forwardOptions = this.options.forwardOptions ?? {};
      const usageContext =
        typeof runId === 'string' && runId
          ? { ...((forwardOptions.usageContext as object) ?? {}), runId }
          : forwardOptions.usageContext;
      const runOptions = {
        ...forwardOptions,
        ...(usageContext ? { usageContext } : {}),
        abortSignal: episode.abort.signal,
        onTurnRecord: (record: Readonly<AxTurnRecord>) => {
          episode.records.push(record as AxTurnRecord);
        },
      };
      if (run) {
        const result = await run(ai, example, runOptions);
        episode.prediction = result.prediction;
        if (!Number.isFinite(result.score))
          throw new Error('score must be finite');
        episode.score = result.score;
        episode.error = result.error;
        episode.info = result.info ?? {};
      } else {
        const agent = this.options.program();
        const names = new Set(
          agent
            .getSignature()
            .getInputFields()
            .map((field) => field.name)
        );
        const values = Object.fromEntries(
          Object.entries(example).filter(([name]) => names.has(name))
        );
        episode.prediction = await agent.forward(ai, values, runOptions);
        if (!episode.closed && this.options.metric) {
          try {
            episode.score = await this.options.metric({
              prediction: episode.prediction,
              example: example as never,
            });
            if (!Number.isFinite(episode.score))
              throw new Error('score must be finite');
          } catch {
            episode.infrastructureError = 'metric failed';
          }
        }
      }
    } catch (error) {
      if (!episode.closed) {
        if (run || episode.prediction !== undefined)
          episode.infrastructureError = errorText(error);
        else episode.error = errorText(error);
      }
    } finally {
      episode.push({ kind: 'done' });
    }
  }
}

function fail(status: number, error: string, message: string): AxStepResponse {
  return { status, body: { error, message } };
}

function gone(): AxStepResponse {
  return fail(410, 'episode_gone', 'That episode has ended or was reclaimed.');
}

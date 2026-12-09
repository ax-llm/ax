import { AxMockAIService } from '../ai/mock/api.js';
import type {
  AxAIService,
  AxAIServiceOptions,
  AxChatRequest,
  AxChatResponse,
  AxStageIdentity,
} from '../ai/types.js';
import type { AxMetricFn } from '../dsp/common_types.js';
import { promptAsSent } from '../dsp/modelCallRecorder.js';
import type {
  AxAgentReplyContract,
  AxTurnRecord,
} from './agentInternal/turnRecords.js';

/** The protocol this server speaks; see docs/AGENT_TRAINING_STEP_PROTOCOL.md. */
export const AX_STEP_PROTOCOL = 'ax-step/1';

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
  /** Returns a fresh agent: every episode runs its own. */
  program: () => AxStepServerAgent;
  /** Scores a finished run; the same metric the optimizers take. */
  metric: AxMetricFn;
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
};

/** One request, independent of the HTTP server carrying it. */
export type AxStepRequest = { method: string; path: string; body?: unknown };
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
  error?: string;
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
    this.abort.abort(new EpisodeAbandonedError());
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
  private contracts?: Record<string, AxAgentReplyContract>;

  constructor(private readonly options: Readonly<AxStepServerOptions>) {
    this.stages = new Set(options.stages ?? ['executor']);
    this.timeoutMs = options.timeoutMs ?? 5 * 60_000;
    this.capacity = options.capacity ?? 0;
  }

  async handle(request: Readonly<AxStepRequest>): Promise<AxStepResponse> {
    const path = request.path.split('?')[0] ?? '';
    const body = request.body;
    if (request.method === 'GET' && path === '/step/info') {
      return this.info();
    }
    if (
      request.method === 'POST' &&
      (path === '/step/reset' || path === '/step')
    ) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return fail(400, 'invalid_body', 'the body must be a JSON object');
      }
      return path === '/step/reset'
        ? this.reset(body as Record<string, unknown>)
        : this.step(body as Record<string, unknown>);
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

  /** Abandons every open episode. */
  close(): void {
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
        stages: [...this.stages],
        capacity: this.capacity,
        reply_contracts: plain(this.contracts),
      },
    };
  }

  private async reset(body: Record<string, unknown>): Promise<AxStepResponse> {
    const example = body.example;
    if (
      typeof example !== 'object' ||
      example === null ||
      Array.isArray(example)
    ) {
      return fail(400, 'invalid_body', 'reset takes {"example": {...}}');
    }
    if (this.capacity > 0 && this.open.size >= this.capacity) {
      return fail(
        503,
        'no_capacity',
        `all ${this.capacity} episode slots are in use`
      );
    }
    this.next++;
    const episode = new StepEpisode(`step-${this.next}`, this.timeoutMs);
    this.open.set(episode.id, episode);
    episode.busy = true;
    void this.play(episode, example as Record<string, unknown>, body.run_id);
    try {
      return await this.advance(episode);
    } finally {
      episode.busy = false;
    }
  }

  private async step(body: Record<string, unknown>): Promise<AxStepResponse> {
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
    try {
      parked.answer({
        text: body.completion,
        finishReason,
        promptTokens: Number(body.prompt_tokens ?? 0) || 0,
        completionTokens: Number(body.completion_tokens ?? 0) || 0,
      });
      return await this.advance(episode);
    } finally {
      episode.busy = false;
    }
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
          observation: event.parked.observation,
        },
      };
    }
    this.finish(episode);
    const failed = episode.error !== undefined;
    let score = this.options.errorScore ?? 0;
    if (!failed) {
      try {
        score = Number(
          await this.options.metric({
            prediction: episode.prediction,
            example: episode.example as never,
          })
        );
      } catch (error) {
        return fail(
          500,
          'episode_failed',
          `the metric failed: ${errorText(error)}`
        );
      }
    }
    return {
      status: 200,
      body: {
        episode_id: episode.id,
        done: true,
        status: failed ? 'failed' : 'completed',
        score,
        error: episode.error ?? null,
        prediction: plain(episode.prediction),
        turns: (() => {
          const finishReasons = [...episode.finishReasons];
          return episode.records.map((record) => {
            const trained = this.stages.has(
              String(record.identity?.stage ?? '')
            );
            const fromTrainer = trained || !this.options.support;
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
    runId: unknown
  ): Promise<void> {
    episode.example = example;
    const { support } = this.options;
    const ai = new AxMockAIService<string>({
      name: 'ax-step',
      features: { functions: false, streaming: false },
      chatResponse: async (
        req: Readonly<AxChatRequest<unknown>>,
        options?: Readonly<AxAIServiceOptions>
      ): Promise<AxChatResponse> => {
        const identity = options?.stageIdentity as AxStageIdentity | undefined;
        const stage = String(identity?.stage ?? '');
        if (!this.stages.has(stage) && support) {
          return (await support.chat(req, options)) as AxChatResponse;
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
      const forwardOptions = this.options.forwardOptions ?? {};
      const usageContext =
        typeof runId === 'string' && runId
          ? { ...((forwardOptions.usageContext as object) ?? {}), runId }
          : forwardOptions.usageContext;
      episode.prediction = await agent.forward(ai, values, {
        ...forwardOptions,
        ...(usageContext ? { usageContext } : {}),
        abortSignal: episode.abort.signal,
        onTurnRecord: (record: Readonly<AxTurnRecord>) => {
          episode.records.push(record as AxTurnRecord);
        },
      });
    } catch (error) {
      if (!episode.closed) {
        episode.error = errorText(error);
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

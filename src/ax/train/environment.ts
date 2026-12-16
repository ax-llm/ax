import type {
  AxAgentEvalPrediction,
  AxAgentEvalTask,
} from '../agent/agentInternal/agentOptimizeTypes.js';
import {
  AxStepServer,
  type AxStepServerAgent,
  type AxStepServerOptions,
} from '../agent/stepServer.js';
import type { AxAIService } from '../ai/types.js';
import type {
  AxTurnRecord,
  AxTurnRecordCallback,
} from '../dsp/modelCallRecorder.js';
import {
  AxEnvironmentError,
  type AxGrade,
  type AxObjective,
  type AxVerdict,
  axGrade,
} from './reward.js';

type MaybePromise<T> = T | Promise<T>;
const splits = ['train', 'validation', 'test'] as const;
export type AxScenario = {
  split: (typeof splits)[number];
  seed: number;
  difficulty: number;
};
type World<W> = Readonly<AxScenario & { world: W }>;
type Task<I, E> = { input: I; expected: E };
type Outcome<W, I, E, P> = World<W> &
  Task<I, E> & {
    prediction: P;
    turns: readonly AxTurnRecord[];
    usage: { totalTokens: number };
  };

export type AxEnvironmentOptions<W, I, E, P> = {
  name: string;
  seed?: number;
  count?: number;
  counts?: Partial<Record<AxScenario['split'], number>>;
  difficulty?: number;
  setup: (scenario: Readonly<AxScenario>) => MaybePromise<W>;
  reset?: (ctx: World<W>) => MaybePromise<void>;
  /** Bind already-constructed agent tools to this attempt, e.g. via async local storage. */
  withWorld?: (world: W, run: () => MaybePromise<P>) => MaybePromise<P>;
  generateTask: (ctx: World<W>) => MaybePromise<Task<I, E>>;
  verify: (
    ctx: Outcome<W, I, E, P>
  ) => MaybePromise<Record<string, boolean> | AxVerdict>;
  objectives?: (
    ctx: Outcome<W, I, E, P>
  ) => MaybePromise<Record<string, AxObjective>>;
  teardown?: (ctx: World<W>) => MaybePromise<void>;
};

export type AxEnvironmentPolicy<W, I, P> = (
  ctx: World<W> & {
    input: I;
    onTurnRecord: AxTurnRecordCallback;
  }
) => MaybePromise<P>;

export type AxEnvironmentResult<P> = AxGrade & {
  scenario: AxScenario;
  prediction: P;
  turns: AxTurnRecord[];
};

export type AxEnvironmentProbe<W, I, E, P> = {
  name: string;
  passes: boolean;
  predict: (ctx: World<W> & Task<I, E>) => MaybePromise<P>;
};

/** The narrow surface GEPA needs. Reference answers never enter optimization examples. */
export type AxAgentEnvironment<I, P> = {
  optimizationTasks(): Promise<{
    train: AxAgentEvalTask<I>[];
    validation: AxAgentEvalTask<I>[];
  }>;
  evaluateAgentTask(
    task: AxAgentEvalTask<I>,
    forward: (
      input: I,
      record: AxTurnRecordCallback
    ) => Promise<AxAgentEvalPrediction<P>>
  ): Promise<{
    prediction: AxAgentEvalPrediction<P>;
    score: number;
    passed?: boolean;
  }>;
};

function count(n: number, field: string, min = 1) {
  if (!Number.isInteger(n) || n < min || n > 0xffffffff)
    throw new RangeError(`${field} must be an integer in [${min}, 4294967295]`);
  return n;
}

/** Seeds from distinct splits never overlap. Identical to axllm.train.scenarios. */
export function axScenarios(
  split: AxScenario['split'] = 'train',
  {
    seed = 0,
    count: size = 8,
    difficulty = 1,
  }: { seed?: number; count?: number; difficulty?: number } = {}
): AxScenario[] {
  const offset = splits.indexOf(split);
  if (offset < 0) throw new RangeError('Unknown split');
  count(seed, 'seed', 0);
  count(size, 'count');
  count(difficulty, 'difficulty');
  count((seed + size - 1) * 3 + offset, 'scenario seed', 0);
  return Array.from({ length: size }, (_, i) => ({
    split,
    seed: (seed + i) * 3 + offset,
    difficulty,
  }));
}

function validate(example: Record<string, unknown>): AxScenario {
  const { split, seed, difficulty } = example as AxScenario;
  if (
    Object.keys(example).length !== 3 ||
    count(seed, 'seed', 0) % 3 !== splits.indexOf(split)
  )
    throw new AxEnvironmentError(
      'Expected a scenario with split, seed and difficulty'
    );
  return Object.freeze({
    split,
    seed,
    difficulty: count(difficulty, 'difficulty'),
  });
}

async function parallel<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
) {
  const out: R[] = [];
  let cursor = 0;
  let stopped = false;
  const jobs = Array.from(
    { length: Math.min(items.length, count(concurrency, 'concurrency')) },
    async () => {
      while (!stopped && cursor < items.length) {
        const id = cursor++;
        try {
          out[id] = await fn(items[id]!);
        } catch (error) {
          stopped = true;
          throw error;
        }
      }
    }
  );
  const finished = await Promise.allSettled(jobs);
  for (const job of finished) if (job.status === 'rejected') throw job.reason;
  return out;
}

/** Run the same task generator and verifier across evaluation, GEPA and training. */
export class AxEnvironment<W, I, E, P> implements AxAgentEnvironment<I, P> {
  // Scoped to each optimization dataset, invisible to policies and reflection.
  private readonly references = new WeakMap<AxScenario, string | undefined>();

  constructor(private readonly config: AxEnvironmentOptions<W, I, E, P>) {}

  scenarios(split: AxScenario['split'] = 'train') {
    return axScenarios(split, {
      ...this.config,
      count: this.config.counts?.[split] ?? this.config.count,
    });
  }

  private async withTask<R>(
    scenario: AxScenario,
    fn: (ctx: World<W> & Task<I, E>) => MaybePromise<R>
  ): Promise<R> {
    const c = this.config;
    const descriptor = validate(scenario);
    const world = await c.setup(descriptor);
    const ctx = Object.freeze({ ...descriptor, world });
    try {
      await c.reset?.(ctx);
      const { input, expected } = await c.generateTask(ctx);
      return await fn({
        ...ctx,
        input: structuredClone(input),
        expected: structuredClone(expected),
      });
    } finally {
      await c.teardown?.(ctx);
    }
  }

  async run(
    scenario: AxScenario,
    policy: AxEnvironmentPolicy<W, I, P>
  ): Promise<AxEnvironmentResult<P>> {
    return this.withTask(scenario, (ctx) => this.play(ctx, policy));
  }

  private async play(
    ctx: World<W> & Task<I, E>,
    policy: AxEnvironmentPolicy<W, I, P>
  ) {
    const turns: AxTurnRecord[] = [];
    const { world, seed, difficulty, split } = ctx;
    const run = () =>
      policy({
        world,
        seed,
        difficulty,
        split,
        input: structuredClone(ctx.input),
        onTurnRecord: (turn: Readonly<AxTurnRecord>) => {
          turns.push(structuredClone(turn));
        },
      });
    const prediction = this.config.withWorld
      ? await this.config.withWorld(world, run)
      : await run();
    const usage = {
      totalTokens: turns.reduce(
        (sum, t) => sum + (t.usage?.totalTokens ?? 0),
        0
      ),
    };
    const outcome = { ...ctx, prediction, turns, usage };
    const verified = await this.config.verify(outcome);
    const verdict: AxVerdict =
      typeof verified?.checks === 'object'
        ? (verified as AxVerdict)
        : { checks: verified as Record<string, boolean> };
    const objectives = await this.config.objectives?.(outcome);
    return {
      ...(verdict.info && { info: structuredClone(verdict.info) }),
      ...axGrade(verdict.checks, objectives, verdict.reward),
      scenario: { seed, split, difficulty },
      prediction,
      turns,
    };
  }

  evaluate(
    policy: AxEnvironmentPolicy<W, I, P>,
    {
      split = 'test',
      concurrency = 1,
    }: { split?: AxScenario['split']; concurrency?: number } = {}
  ) {
    return parallel(this.scenarios(split), concurrency, (scenario) =>
      this.run(scenario, policy)
    );
  }

  async compare(
    policies: Record<string, AxEnvironmentPolicy<W, I, P>>,
    { concurrency = 1 } = {}
  ) {
    if (!Object.keys(policies).length)
      throw new Error('Supply at least one policy');
    let baseline: AxEnvironmentResult<P>[] | undefined;
    const results = [];
    for (const [name, policy] of Object.entries(policies)) {
      const runs = await this.evaluate(policy, { concurrency });
      baseline ??= runs;
      const base = baseline;
      const passed = runs.filter((r) => r.passed).length;
      const passRate = passed / runs.length;
      // Wilson interval, matching axllm.train.pass_rate_interval.
      const z = 1.96;
      const n = runs.length;
      const denominator = 1 + (z * z) / n;
      const centre = (passRate + (z * z) / (2 * n)) / denominator;
      const margin =
        (z *
          Math.sqrt((passRate * (1 - passRate)) / n + (z * z) / (4 * n * n))) /
        denominator;
      const deltas = runs.map((r, i) => r.score - base[i]!.score);
      results.push({
        name,
        runs,
        passed,
        passRate,
        interval: [
          Math.max(0, centre - margin),
          Math.min(1, centre + margin),
        ] as const,
        pairedCases: runs.length,
        improvements: runs.filter((r, i) => r.passed && !base[i]!.passed)
          .length,
        regressions: runs.filter((r, i) => !r.passed && base[i]!.passed).length,
        meanScore: runs.reduce((s, r) => s + r.score, 0) / runs.length,
        wins: deltas.filter((d) => d > 0).length,
        ties: deltas.filter((d) => d === 0).length,
        losses: deltas.filter((d) => d < 0).length,
      });
    }
    return results;
  }

  /** Only verified, accepted, error-free turns are supervised targets. */
  async collect(
    policy: AxEnvironmentPolicy<W, I, P>,
    {
      stages,
      concurrency = 1,
    }: { stages?: readonly string[]; concurrency?: number } = {}
  ) {
    const runs = await this.evaluate(policy, { split: 'train', concurrency });
    return runs
      .filter((r) => r.passed)
      .flatMap((r) =>
        r.turns
          .filter(
            (t) =>
              t.accepted &&
              !t.execution?.isError &&
              (!stages || stages.includes(t.identity.stage))
          )
          .map((t) => ({
            prompt: t.messages,
            completion: [{ role: 'assistant' as const, content: t.reply }],
          }))
      );
  }

  /** Each probe runs in a fresh world. Probes are trusted test code, never the policy. */
  async audit(probes: readonly AxEnvironmentProbe<W, I, E, P>[]) {
    if (!probes.length) throw new Error('Supply at least one probe');
    const failures = [];
    let tested = 0;
    for (const scenario of this.scenarios('validation')) {
      const task = await this.withTask(scenario, ({ input, expected }) => ({
        input,
        expected,
      }));
      for (const probe of probes) {
        const result = await this.withTask(scenario, (ctx) => {
          if (
            JSON.stringify([ctx.input, ctx.expected]) !==
            JSON.stringify([task.input, task.expected])
          )
            throw new AxEnvironmentError(
              'Scenario did not reproduce its input and reference'
            );
          return this.play(ctx, (policy) =>
            probe.predict({
              ...policy,
              expected: structuredClone(ctx.expected),
            })
          );
        });
        tested++;
        if (result.passed !== probe.passes)
          failures.push({ probe: probe.name, ...result });
      }
    }
    return { tested, failures };
  }

  async optimizationTasks() {
    const tasks = (split: AxScenario['split']) =>
      parallel(this.scenarios(split), 1, (scenario) =>
        this.withTask(scenario, ({ input, expected }) => {
          this.references.set(scenario, JSON.stringify(expected));
          return {
            id: `${this.config.name}-${scenario.seed}`,
            input,
            criteria: this.config.name,
            metadata: scenario,
          };
        })
      );
    return {
      train: await tasks('train'),
      validation: await tasks('validation'),
    };
  }

  async evaluateAgentTask(
    task: AxAgentEvalTask<I>,
    forward: (
      input: I,
      record: AxTurnRecordCallback
    ) => Promise<AxAgentEvalPrediction<P>>
  ) {
    let prediction: AxAgentEvalPrediction<P> | undefined;
    try {
      const scenario = task.metadata as AxScenario;
      const result = await this.withTask(scenario, (ctx) => {
        if (
          !this.references.has(scenario) ||
          this.references.get(scenario) !== JSON.stringify(ctx.expected) ||
          JSON.stringify(task.input) !== JSON.stringify(ctx.input)
        )
          throw new AxEnvironmentError('Non-reproducible task');
        return this.play(ctx, async ({ input, onTurnRecord }) => {
          prediction = await forward(input, onTurnRecord);
          if (prediction.completionType !== 'final') throw new Clarification();
          return prediction.output;
        });
      });
      return {
        prediction: prediction!,
        score: result.score,
        passed: result.passed,
      };
    } catch (error) {
      if (error instanceof Clarification && prediction)
        return { prediction, score: 0, passed: false };
      throw new AxEnvironmentError('Environment evaluation failed', {
        cause: error,
      });
    }
  }

  /** Serve one split, defaulting to training. Private references stay on the host. */
  stepServer(
    options: Omit<
      AxStepServerOptions,
      'metric' | 'run' | 'examples' | 'candidates'
    > & {
      bind?: (world: W) => AxStepServerAgent;
      maxDifficulty?: number;
      split?: AxScenario['split'];
      artifacts?: Record<
        string,
        { componentMap: Readonly<Record<string, string>> }
      >;
    }
  ) {
    const split = options.split ?? 'train';
    const examples = this.scenarios(split);
    const allowed = new Set(examples.map((ex) => ex.seed));
    const limit = count(
      options.maxDifficulty ?? this.config.difficulty ?? 1,
      'maxDifficulty'
    );
    if (limit < examples[0]!.difficulty)
      throw new RangeError('maxDifficulty below starting level');
    const prepare = (raw: Record<string, unknown>) => {
      const { example, metadata } = options.prepare?.(raw) ?? { example: raw };
      const scenario = validate(example);
      if (
        !allowed.has(scenario.seed) ||
        scenario.difficulty > limit ||
        (split !== 'train' && scenario.difficulty !== examples[0]!.difficulty)
      )
        throw new AxEnvironmentError('Scenario outside served split');
      return { example: scenario, metadata };
    };
    const runner =
      (
        updates?: Readonly<Record<string, string>>
      ): NonNullable<AxStepServerOptions['run']> =>
      async (ai: AxAIService, example, forwardOptions) => {
        const result = await this.run(
          validate(example),
          async ({ world, input, onTurnRecord }) => {
            const agent = options.bind?.(world) ?? options.program();
            if (updates) applyCandidate(agent, updates);
            return (await agent.forward(ai, input as Record<string, unknown>, {
              ...forwardOptions,
              onTurnRecord: async (turn: AxTurnRecord) => {
                await onTurnRecord(turn);
                await (forwardOptions.onTurnRecord as AxTurnRecordCallback)(
                  turn
                );
              },
            })) as P;
          }
        );
        const { prediction, score, passed, checks, objectives } = result;
        return {
          prediction,
          score,
          info: { ...result.info, passed, checks, objectives },
        };
      };
    const candidates = Object.fromEntries(
      Object.entries(options.artifacts ?? {}).map(([name, artifact]) => {
        const updates = structuredClone(artifact.componentMap);
        applyCandidate(options.program(), updates);
        return [name, runner(updates)];
      })
    );
    return new AxStepServer({
      ...options,
      examples,
      prepare,
      candidates,
      run: runner(),
    });
  }
}

function applyCandidate(
  agent: AxStepServerAgent,
  updates: Readonly<Record<string, string>>
) {
  const program = agent as AxStepServerAgent & {
    getOptimizableComponents?: () => readonly {
      key: string;
      validate?: (value: string) => true | string;
    }[];
    applyOptimizedComponents?: (
      components: Readonly<Record<string, string>>
    ) => void;
  };
  const available = new Map(
    program.getOptimizableComponents?.().map((c) => [c.key, c])
  );
  if (
    !updates ||
    typeof updates !== 'object' ||
    Array.isArray(updates) ||
    !program.applyOptimizedComponents
  )
    throw new AxEnvironmentError(
      'Expected an optimizable program and component map'
    );
  for (const [key, value] of Object.entries(updates)) {
    const component = available.get(key);
    if (
      !component ||
      typeof value !== 'string' ||
      (component.validate && component.validate(value) !== true)
    )
      throw new AxEnvironmentError('Incompatible optimization component');
  }
  program.applyOptimizedComponents({ ...updates });
}

class Clarification extends Error {}

export function environment<W, I, E, P = E>(
  config: AxEnvironmentOptions<W, I, E, P>
) {
  return new AxEnvironment(config);
}

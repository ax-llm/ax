import type {
  AxAgentEvalPrediction,
  AxAgentEvalTask,
} from '../agent/agentInternal/agentOptimizeTypes.js';
import {
  AxStepServer,
  type AxStepServerAgent,
  type AxStepServerOptions,
} from '../agent/stepServer.js';
import type { AxAIService, AxUsageContext } from '../ai/types.js';
import type {
  AxTurnRecord,
  AxTurnRecordCallback,
} from '../dsp/modelCallRecorder.js';
import { RunDiagnostics } from '../util/runDiagnostics.js';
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
type Diagnostics = ReturnType<RunDiagnostics['close']> & {
  corrections: number;
  executionErrors: number;
};
type Outcome<W, I, E, P> = World<W> &
  Task<I, E> & {
    prediction: P;
    turns: readonly AxTurnRecord[];
    usage: { totalTokens: number };
    diagnostics?: Diagnostics;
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
    /** Forward these together to capture turns, metered calls and tool outcomes. */
    runOptions: {
      onTurnRecord: AxTurnRecordCallback;
      usageContext?: AxUsageContext;
    };
    /** One-based repetition within the comparison. */
    trial: number;
  }
) => MaybePromise<P>;

export type AxEnvironmentResult<P> = AxGrade & {
  scenario: AxScenario;
  prediction: P;
  turns: AxTurnRecord[];
  diagnostics?: Diagnostics;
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

// JSON.stringify alone loses fields, coerces values and depends on key order.
// Only compare plain data, before structuredClone can discard unsupported keys.
function pairSnapshot(input: unknown, expected: unknown) {
  const parents = new Set<object>();
  const invalid = () => {
    throw new AxEnvironmentError(
      'verifyPairs requires plain JSON data for input and reference'
    );
  };
  function normalize(value: unknown): unknown {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    )
      return value;
    if (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      !Object.is(value, -0)
    )
      return value;
    if (typeof value !== 'object' || parents.has(value)) return invalid();
    parents.add(value);
    const array = Array.isArray(value);
    const proto = Object.getPrototypeOf(value);
    if (!array && proto !== Object.prototype && proto !== null)
      return invalid();
    const keys = Object.keys(value);
    if (Reflect.ownKeys(value).length !== keys.length + (array ? 1 : 0))
      return invalid();
    if (
      array &&
      (keys.length !== value.length || keys.some((k, i) => k !== String(i)))
    )
      return invalid();
    const read = (key: string) => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field || !('value' in field)) return invalid();
      return normalize(field.value);
    };
    const result = array
      ? keys.map(read)
      : Object.fromEntries(keys.sort().map((key) => [key, read(key)]));
    parents.delete(value);
    return result;
  }
  return JSON.stringify([normalize(input), normalize(expected)]);
}

function changedChecks<P>(
  baseline: AxEnvironmentResult<P>[],
  runs: AxEnvironmentResult<P>[],
  verifyPairs: boolean
) {
  const changes = new Map<
    string,
    { improvements: number[]; regressions: number[] }
  >();
  for (const [i, { scenario, checks }] of runs.entries()) {
    const before = baseline[i]!.checks;
    const names = Object.keys(checks);
    if (
      verifyPairs &&
      (names.length !== Object.keys(before).length ||
        names.some((key) => !Object.hasOwn(before, key)))
    )
      throw new AxEnvironmentError(
        `Required checks changed for ${scenario.split} seed ${scenario.seed}`
      );
    for (const key of names) {
      if (!Object.hasOwn(before, key) || checks[key] === before[key]) continue;
      const change = changes.get(key) ?? { improvements: [], regressions: [] };
      (checks[key] ? change.improvements : change.regressions).push(
        scenario.seed
      );
      changes.set(key, change);
    }
  }
  return Object.fromEntries(changes);
}

function compareRow<P>(
  name: string,
  trial: number,
  runs: AxEnvironmentResult<P>[],
  base: AxEnvironmentResult<P>[],
  verifyPairs: boolean
) {
  const passed = runs.filter((r) => r.passed).length;
  const passRate = passed / runs.length;
  // Wilson interval, matching axllm.train.pass_rate_interval.
  const z = 1.96;
  const n = runs.length;
  const denominator = 1 + (z * z) / n;
  const centre = (passRate + (z * z) / (2 * n)) / denominator;
  const margin =
    (z * Math.sqrt((passRate * (1 - passRate)) / n + (z * z) / (4 * n * n))) /
    denominator;
  const deltas = runs.map((r, i) => r.score - base[i]!.score);
  return {
    trial,
    name,
    runs,
    passed,
    passRate,
    interval: [
      Math.max(0, centre - margin),
      Math.min(1, centre + margin),
    ] as const,
    pairedCases: runs.length,
    improvements: runs.filter((r, i) => r.passed && !base[i]!.passed).length,
    regressions: runs.filter((r, i) => !r.passed && base[i]!.passed).length,
    checkChanges: changedChecks(base, runs, verifyPairs),
    meanScore: runs.reduce((s, r) => s + r.score, 0) / runs.length,
    wins: deltas.filter((d) => d > 0).length,
    ties: deltas.filter((d) => d === 0).length,
    losses: deltas.filter((d) => d < 0).length,
  };
}

function summarizeUsage<P>(runs: AxEnvironmentResult<P>[]) {
  const captured = runs.flatMap((r) => (r.diagnostics ? [r.diagnostics] : []));
  if (!captured.length) return undefined;
  const sum = (field: Exclude<keyof Diagnostics, 'models'>) =>
    captured.reduce((total, d) => total + (d[field] ?? 0), 0);
  return {
    models: [...new Set(captured.flatMap((d) => d.models))],
    meteredAttempts: captured.filter((d) => d.modelCalls !== null).length,
    modelCalls: captured.every((d) => d.modelCalls !== null)
      ? sum('modelCalls')
      : null,
    tokens: captured.every((d) => d.tokens !== null) ? sum('tokens') : null,
    meanLatencyMs: sum('durationMs') / runs.length,
    toolCalls: sum('toolCalls'),
    toolFailures: sum('toolFailures'),
    toolRejections: sum('toolRejections'),
    toolInterrupted: sum('toolInterrupted'),
    httpRetries: sum('httpRetries'),
    corrections: sum('corrections'),
    executionErrors: sum('executionErrors'),
  };
}

function comparisonReport<P>(
  rows: ReturnType<typeof compareRow<P>>[],
  split: AxScenario['split'],
  trials: number,
  verifyPairs: boolean
) {
  // Keep the array API and its JSON representation. The explicit projection
  // excludes predictions, turns, raw provider data and verifier-supplied info.
  const summary = () => ({
    split,
    trials,
    verifyPairs,
    distinctCases: rows[0]!.pairedCases,
    policies: [...new Set(rows.map((r) => r.name))].map((name) => {
      const group = rows.filter((r) => r.name === name);
      const all = group.flatMap((r) => r.runs);
      const passed = group.reduce((n, r) => n + r.passed, 0);
      return {
        name,
        attempts: all.length,
        passed,
        passRate: passed / all.length,
        improvements: group.reduce((n, r) => n + r.improvements, 0),
        regressions: group.reduce((n, r) => n + r.regressions, 0),
        diagnostics: summarizeUsage(all),
        byTrial: group.map(
          ({
            trial,
            passed,
            improvements,
            regressions,
            checkChanges,
            runs,
          }) => ({
            trial,
            passed,
            improvements,
            regressions,
            checkChanges: structuredClone(checkChanges),
            diagnostics: summarizeUsage(runs),
            failures: runs
              .filter((r) => !r.passed)
              .map((r) => ({
                seed: r.scenario.seed,
                checks: Object.keys(r.checks).filter((k) => !r.checks[k]),
              })),
          })
        ),
      };
    }),
  });
  return Object.defineProperty(rows, 'summary', {
    value: summary,
  }) as typeof rows & { summary: typeof summary };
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
    fn: (ctx: World<W> & Task<I, E>) => MaybePromise<R>,
    pairs?: Map<AxScenario, string>
  ): Promise<R> {
    const c = this.config;
    const descriptor = validate(scenario);
    const world = await c.setup(descriptor);
    const ctx = Object.freeze({ ...descriptor, world });
    try {
      await c.reset?.(ctx);
      const { input, expected } = await c.generateTask(ctx);
      if (pairs) {
        const snapshot = pairSnapshot(input, expected);
        if (!pairs.has(scenario)) pairs.set(scenario, snapshot);
        else if (pairs.get(scenario) !== snapshot)
          throw new AxEnvironmentError(
            `Scenario did not reproduce its input and reference for ${descriptor.split} seed ${descriptor.seed}`
          );
      }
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
    policy: AxEnvironmentPolicy<W, I, P>,
    trial = 1,
    measure = false
  ) {
    const turns: AxTurnRecord[] = [];
    const { world, seed, difficulty, split } = ctx;
    const onTurnRecord: AxTurnRecordCallback = (turn) => {
      turns.push(structuredClone(turn));
    };
    const meter = measure ? new RunDiagnostics() : undefined;
    const run = () =>
      policy({
        world,
        seed,
        difficulty,
        split,
        input: structuredClone(ctx.input),
        trial,
        onTurnRecord,
        runOptions: {
          onTurnRecord,
          ...(meter && { usageContext: { runId: meter.runId } }),
        },
      });
    let prediction: P;
    let diagnostics: Diagnostics | undefined;
    try {
      prediction = this.config.withWorld
        ? await this.config.withWorld(world, run)
        : await run();
    } finally {
      if (meter)
        diagnostics = {
          ...meter.close(),
          corrections: turns.filter((t) => t.correction !== undefined).length,
          executionErrors: turns.filter((t) => t.execution?.isError).length,
        };
    }
    const usage = {
      totalTokens: turns.reduce(
        (sum, t) => sum + (t.usage?.totalTokens ?? 0),
        0
      ),
    };
    const outcome = {
      ...ctx,
      prediction,
      turns,
      usage,
      ...(diagnostics && { diagnostics }),
    };
    const verified = await this.config.verify(outcome);
    const verdict: AxVerdict =
      typeof verified?.checks === 'object'
        ? (verified as AxVerdict)
        : { checks: verified as Record<string, boolean> };
    const objectives = await this.config.objectives?.(outcome);
    return {
      ...(verdict.info && { info: structuredClone(verdict.info) }),
      ...(diagnostics && { diagnostics }),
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

  /** Compare each policy to the first. Rows stay in declaration order within
   * each trial. Use report.summary() for counts and failed checks without traces. */
  async compare(
    policies: Record<string, AxEnvironmentPolicy<W, I, P>>,
    {
      split = 'test',
      concurrency = 1,
      verifyPairs = false,
      trials = 1,
      diagnostics = false,
    }: {
      split?: AxScenario['split'];
      concurrency?: number;
      /** Require matching JSON inputs, private references and check names per scenario. */
      verifyPairs?: boolean;
      /** Repeat fresh worlds, alternating policy order while retaining the first baseline. */
      trials?: number;
      /** Capture per-attempt counters through ctx.runOptions. */
      diagnostics?: boolean;
    } = {}
  ) {
    const entries = Object.entries(policies);
    if (!entries.length) throw new Error('Supply at least one policy');
    count(trials, 'trials');
    const scenarios = this.scenarios(split);
    const snapshots = verifyPairs ? new Map<AxScenario, string>() : undefined;
    const rows: ReturnType<typeof compareRow<P>>[] = [];
    for (let trial = 1; trial <= trials; trial++) {
      const order = trial % 2 ? entries : [...entries].reverse();
      const batch = new Map<string, AxEnvironmentResult<P>[]>();
      for (const [name, policy] of order) {
        const runs = await parallel(scenarios, concurrency, (scenario) =>
          this.withTask(
            scenario,
            (ctx) => this.play(ctx, policy, trial, diagnostics),
            snapshots
          )
        );
        batch.set(name, runs);
      }
      const base = batch.get(entries[0]![0])!;
      // Check the baseline against the first trial as well. Otherwise a
      // verifier changing for every policy between repetitions goes unnoticed.
      if (verifyPairs && trial > 1) changedChecks(rows[0]!.runs, base, true);
      for (const [name] of entries)
        rows.push(compareRow(name, trial, batch.get(name)!, base, verifyPairs));
    }
    return comparisonReport(rows, split, trials, verifyPairs);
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

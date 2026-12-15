import type { AxAIService } from '../ai/types.js';
import type { AxGenIn, AxGenOut } from '../dsp/types.js';
import {
  type AxExecutionBindings,
  type AxExecutionConstraints,
  type AxExecutionPlan,
  type AxExecutionProgram,
  type AxExecutionRewrite,
  type AxExecutionRouter,
  type AxExecutionStrategy,
  axApplyExecutionPlan,
  axLogicalPlan,
  compileStrategy,
  covered,
  decisionRouting,
  fingerprint,
  original,
  permittedRewrites,
  targets,
  verificationHash,
} from './executionPlan.js';
import type { AxFlowOperation, AxFlowRunReport } from './types.js';

export type AxExecutionExample<I, O> = {
  input: I;
  expected?: Partial<O>;
  id?: string;
};
export type AxExecutionScore = {
  cases: number;
  quality: number;
  cost?: number;
  tokens: number;
  p95Ms: number;
};
export interface AxExecutionOptimizationOptions<
  I extends AxGenIn,
  O extends AxGenOut,
> extends AxExecutionBindings<I, O> {
  ai: Readonly<AxAIService>;
  /** All tools and sinks must be simulated, read-only or reset between evaluations. */
  replaySafe: true;
  /** Required for stateful programs. Each invocation must supply a fresh instance. */
  createProgram?: (input: Readonly<I>) => AxExecutionProgram<I, O>;
  examples: readonly AxExecutionExample<I, O>[];
  validationExamples: readonly AxExecutionExample<I, O>[];
  /** Separate teacher data. Never used for ranking or validation. */
  specializationExamples?: readonly AxExecutionExample<I, O>[];
  metric: (
    prediction: O,
    example: AxExecutionExample<I, O>,
    reports: readonly AxFlowRunReport[]
  ) => number | Promise<number>;
  price?: (report: AxFlowRunReport) => number;
  objective: AxExecutionPlan['objective'];
  constraints: AxExecutionConstraints;
  budget: { maxEvaluations: number };
  minLeafSize?: number;
  abortSignal?: AbortSignal;
}

export interface AxExecutionOptimizationResult<
  I extends AxGenIn,
  O extends AxGenOut,
> {
  status: 'recommended' | 'unchanged' | 'infeasible' | 'rejected';
  plan?: AxExecutionPlan;
  /** Comparison on unseen examples. No plan is applied automatically. */
  validationReason?:
    | 'improved'
    | 'unchanged'
    | 'infeasible'
    | 'unobserved path'
    | 'evaluation failed';
  /** Private teaching data. Store separately from execution metadata. */
  demos?: readonly (I & O)[];
  evaluations: number;
  trials: {
    strategy: AxExecutionStrategy;
    score?: AxExecutionScore;
    eligible: boolean;
    reason?: string;
  }[];
  training: { baseline: AxExecutionScore; selected?: AxExecutionScore };
  validation?: { baseline: AxExecutionScore; selected?: AxExecutionScore };
}

type Observation = {
  quality: number;
  cost?: number;
  tokens: number;
  latency: number;
  assigned: string[];
  routed?: string;
};
type Trial = { strategy: AxExecutionStrategy; rows: Observation[] };
type Objective = AxExecutionPlan['objective'];

function summarize(rows: Observation[]): AxExecutionScore {
  const cases = rows.length;
  const mean = (field: 'quality' | 'tokens' | 'cost') =>
    rows.reduce((sum, row) => sum + (row[field] ?? 0), 0) / cases;
  return {
    cases,
    quality: mean('quality'),
    ...(rows[0]?.cost === undefined ? {} : { cost: mean('cost') }),
    tokens: mean('tokens'),
    p95Ms: rows.map((r) => r.latency).sort((a, b) => a - b)[
      Math.ceil(cases * 0.95) - 1
    ]!,
  };
}

function viable(
  score: AxExecutionScore,
  base: AxExecutionScore,
  c: AxExecutionConstraints
) {
  return (
    score.quality >= c.minQuality &&
    score.quality + (c.maxQualityRegression ?? 1) >= base.quality &&
    score.p95Ms <= (c.maxLatencyMs ?? Number.POSITIVE_INFINITY) &&
    (c.maxCost === undefined ||
      (score.cost !== undefined && score.cost <= c.maxCost))
  );
}

function better(
  score: AxExecutionScore,
  other: AxExecutionScore | undefined,
  objective: Objective
) {
  const field = objective === 'latency' ? 'p95Ms' : objective;
  return (
    !other ||
    score[field]! < other[field]! ||
    (score[field] === other[field] && score.quality > other.quality)
  );
}

/** Rank already measured assignments. Use independent data for a final
 * comparison against the baseline. A negative index keeps the original. */
export function axSelectExecution(
  baseline: AxExecutionScore,
  candidates: readonly AxExecutionScore[],
  objective: AxExecutionPlan['objective'],
  constraints: AxExecutionConstraints
): { index: number; reason: 'improved' | 'unchanged' | 'infeasible' } {
  const valid = (s: AxExecutionScore) =>
    s.cases > 0 &&
    s.cases === baseline.cases &&
    s.quality <= 1 &&
    [s.quality, s.tokens, s.p95Ms].every((n) => Number.isFinite(n) && n >= 0) &&
    ((objective !== 'cost' && constraints.maxCost === undefined) ||
      (s.cost !== undefined && Number.isFinite(s.cost) && s.cost >= 0));
  if (
    !valid(baseline) ||
    !['cost', 'latency', 'tokens'].includes(objective) ||
    !(constraints.minQuality >= 0 && constraints.minQuality <= 1)
  )
    return { index: -1, reason: 'infeasible' };
  let best = viable(baseline, baseline, constraints) ? baseline : undefined;
  let index = -1;
  candidates.forEach((s, i) => {
    if (
      valid(s) &&
      viable(s, baseline, constraints) &&
      better(s, best, objective)
    ) {
      best = s;
      index = i;
    }
  });
  return {
    index,
    reason: index >= 0 ? 'improved' : best ? 'unchanged' : 'infeasible',
  };
}

function exercised(strategy: AxExecutionStrategy, rows: Observation[]) {
  const route = strategy.routing;
  if (
    route &&
    !route.names.every((name) =>
      rows.some(
        (row) => row.routed === name && row.assigned.includes(route.path)
      )
    )
  )
    return false;
  return [
    ...Object.keys(strategy.models),
    ...Object.keys(strategy.decisions),
  ].every((path) => rows.some((row) => row.assigned.includes(path)));
}

// Enumerate by number of changed paths. The caller stops the iterator at its
// evaluation limit, so large graphs never materialize a Cartesian product.
function* assignments(
  nodes: Map<string, AxFlowOperation>,
  rewrite: AxExecutionRewrite,
  models: string[],
  decisions: string[],
  paths?: readonly string[]
): Generator<AxExecutionStrategy> {
  const choices = [...nodes].filter(
    ([path, op]) =>
      !op.pinned &&
      (!paths || paths.includes(path)) &&
      (models.length || (op.decisionEligible && decisions.length))
  );
  const strategy: AxExecutionStrategy = { rewrite, models: {}, decisions: {} };
  if (rewrite.kind !== 'original') yield structuredClone(strategy);
  function* choose(
    start: number,
    remaining: number
  ): Generator<AxExecutionStrategy> {
    if (!remaining) {
      yield structuredClone(strategy);
      return;
    }
    for (let i = start; i <= choices.length - remaining; i++) {
      const [path, op] = choices[i]!;
      for (const [routes, names] of [
        [strategy.models, models],
        [strategy.decisions, op.decisionEligible ? decisions : []],
      ] as const) {
        for (const name of names) {
          routes[path] = name;
          yield* choose(i + 1, remaining - 1);
          delete routes[path];
        }
      }
    }
  }
  for (let count = 1; count <= choices.length; count++) yield* choose(0, count);
}

// Fit a single numeric split to observed outcomes. Each leaf must independently
// satisfy the quality floor, regression allowance and resource limits.
function fitRouter(
  trials: Trial[],
  features: Readonly<Record<string, number>>[],
  minLeaf: number,
  c: AxExecutionConstraints,
  objective: Objective
) {
  const base = trials[0]!;
  const bestLeaf = (indices: number[]) => {
    const subset = (t: Trial) => indices.map((index) => t.rows[index]!);
    const reference = summarize(subset(base));
    let best:
      | { strategy: AxExecutionStrategy; score: AxExecutionScore }
      | undefined;
    for (const t of trials) {
      const rows = subset(t);
      if (!exercised(t.strategy, rows)) continue;
      const score = summarize(rows);
      if (viable(score, reference, c) && better(score, best?.score, objective))
        best = { strategy: t.strategy, score };
    }
    return best?.strategy;
  };
  let best: { score: AxExecutionScore; router: AxExecutionRouter } | undefined;
  for (const feature of Object.keys(features[0] ?? {})) {
    const values = features.map((row) => row[feature]!);
    if (!values.every(Number.isFinite)) continue;
    const sorted = Array.from(new Set(values)).sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      const threshold = sorted[i - 1]! / 2 + sorted[i]! / 2;
      const a: number[] = [];
      const b: number[] = [];
      values.forEach((value, index) => {
        (value <= threshold ? a : b).push(index);
      });
      if (Math.min(a.length, b.length) < minLeaf) continue;
      const low = bestLeaf(a);
      const high = bestLeaf(b);
      if (!low || !high || low === high) continue;
      const left = trials.find((t) => t.strategy === low)!;
      const right = trials.find((t) => t.strategy === high)!;
      const score = summarize(
        values.map((v, index) => (v <= threshold ? left : right).rows[index]!)
      );
      if (
        viable(score, summarize(base.rows), c) &&
        better(score, best?.score, objective)
      ) {
        best = {
          score,
          router: {
            feature,
            min: sorted[0]!,
            max: sorted.at(-1)!,
            threshold,
            low,
            high,
          },
        };
      }
    }
  }
  return best;
}

function checkNumber(
  value: number,
  label: string,
  max = Number.POSITIVE_INFINITY
) {
  if (!Number.isFinite(value) || value < 0 || value > max)
    throw new Error(`Invalid ${label}`);
  return value;
}

export async function axOptimizeExecution<
  I extends AxGenIn,
  O extends AxGenOut,
>(
  program: AxExecutionProgram<I, O>,
  options: AxExecutionOptimizationOptions<I, O>
): Promise<AxExecutionOptimizationResult<I, O>> {
  const {
    examples,
    validationExamples: validation,
    specializationExamples: teacher = [],
    constraints: c,
    objective,
    abortSignal,
  } = options;
  const logical = axLogicalPlan(program, options.revision);
  const max = options.budget.maxEvaluations;
  const minLeaf = options.minLeafSize ?? 2;
  const guarded = !!options.escalation;
  const mayRetry = guarded || options.verification?.onFailure === 'escalate';
  const verification = verificationHash(options);
  const routing = decisionRouting(options);
  if (
    options.replaySafe !== true ||
    (logical.kind === 'agent' && !options.createProgram)
  )
    throw new Error('Use replay-safe evaluation and a fresh agent factory');
  if (!examples.length || !validation.length)
    throw new Error('Training and validation examples are required');
  if (!['cost', 'tokens', 'latency'].includes(objective))
    throw new Error('Unknown execution objective');
  if ((objective === 'cost' || c.maxCost !== undefined) && !options.price)
    throw new Error('Cost requires a price callback');
  checkNumber(c.minQuality, 'minimum quality', 1);
  if (c.maxQualityRegression !== undefined)
    checkNumber(c.maxQualityRegression, 'quality regression', 1);
  if (c.maxLatencyMs !== undefined) checkNumber(c.maxLatencyMs, 'latency');
  if (c.maxCost !== undefined) checkNumber(c.maxCost, 'cost');
  if (!Number.isSafeInteger(minLeaf) || minLeaf < 1)
    throw new Error('Invalid minimum leaf size');
  const nodes = targets(logical.operations);
  for (const path of [...(options.paths ?? []), ...(c.requiredPaths ?? [])])
    if (!nodes.has(path)) throw new Error(`Unknown execution path ${path}`);
  if (
    routing &&
    (!nodes.has(routing.path) ||
      nodes.get(routing.path)?.pinned ||
      (options.paths && !options.paths.includes(routing.path)))
  )
    throw new Error('Invalid decision routing path');
  const skip = options.rewrites?.skipDistiller;
  if (
    skip &&
    (skip.stateless !== true ||
      !logical.canSkipDistiller ||
      nodes.get('root/distiller')?.pinned ||
      c.requiredPaths?.includes('root/distiller') ||
      (options.paths && !options.paths.includes('root/distiller')))
  )
    throw new Error('Cannot skip distiller');
  const modes = [...new Set(options.contextModes)];
  if (
    modes.length &&
    (logical.kind !== 'agent' ||
      logical.contextPinned ||
      !options.decisionModel ||
      modes.some((m) => m !== 'preload' && m !== 'rank'))
  )
    throw new Error('Invalid agent context mode');
  const specialize = options.specialize;
  const minSupport = specialize?.minSupport ?? 2;
  const maxDemos = specialize?.maxDemos ?? 4;
  if (
    specialize &&
    (logical.kind !== 'agent' ||
      !specialize.stateless ||
      !guarded ||
      !teacher.length ||
      options.paths ||
      c.requiredPaths?.length ||
      [...nodes.values()].some((n) => n.pinned) ||
      ![minSupport, maxDemos].every((n) => Number.isSafeInteger(n) && n > 0))
  )
    throw new Error(
      'Specialization requires independent teacher examples, an unpinned stateless agent and a guard'
    );
  const rewrites: AxExecutionRewrite[] = [
    { kind: 'original' },
    ...permittedRewrites(program, logical, options, c),
  ];
  const seen = new Set<string>();
  for (const partition of [examples, validation, specialize ? teacher : []]) {
    const keys = partition.flatMap((e) => [
      fingerprint(e.input),
      ...(e.id ? [`id:${e.id}`] : []),
    ]);
    if (keys.some((k) => seen.has(k)))
      throw new Error('Evaluation partitions must be disjoint');
    for (const key of keys) seen.add(key);
  }
  const reserve = validation.length * (mayRetry ? 3 : 2);
  const batch = examples.length * (mayRetry ? 2 : 1);
  if (
    !Number.isSafeInteger(max) ||
    max < examples.length + (specialize ? teacher.length : 0) + batch + reserve
  )
    throw new Error(
      'Budget must cover baseline, one candidate and independent validation'
    );
  const fresh = new WeakSet<object>([program]);
  let evaluations = 0;
  let demos: (I & O)[] | undefined;
  const makePlan = (
    strategy: AxExecutionStrategy,
    router?: AxExecutionRouter
  ): AxExecutionPlan => ({
    version: 1,
    logical,
    objective,
    constraints: structuredClone(c),
    guarded,
    ...(verification ? { verificationHash: verification } : {}),
    physical: { default: strategy, ...(router ? { router } : {}) },
  });
  const baselinePlan = makePlan(original());
  // Each rejected draft incurs one more forward. The reserved budget
  // assumes that every draft is rejected.
  const bindings = (): AxExecutionBindings<I, O> => ({
    ...options,
    demos,
    onEscalate() {
      evaluations++;
      options.onEscalate?.();
    },
  });
  const run = async (
    plan: AxExecutionPlan,
    example: AxExecutionExample<I, O>
  ) => {
    abortSignal?.throwIfAborted();
    const instance =
      options.createProgram?.(structuredClone(example.input)) ?? program;
    if (options.createProgram) {
      if (fresh.has(instance))
        throw new Error('Expected a fresh evaluation program');
      fresh.add(instance);
    }
    let routed: string | undefined;
    const bound = axApplyExecutionPlan(instance, plan, {
      ...bindings(),
      onRoute(name) {
        routed = name;
        options.onRoute?.(name);
      },
    });
    const reports: AxFlowRunReport[] = [];
    const input = structuredClone(example.input);
    const start = performance.now();
    const output = await bound.forward(options.ai, input, {
      abortSignal,
      onRun: (r) => reports.push(r),
    });
    const latency = performance.now() - start;
    abortSignal?.throwIfAborted();
    if (!reports.length || reports.some((r) => r.status !== 'completed'))
      throw new Error('Missing or incomplete execution report');
    const quality = checkNumber(
      await options.metric(
        structuredClone(output),
        structuredClone(example),
        reports
      ),
      'quality score',
      1
    );
    abortSignal?.throwIfAborted();
    const cost = !options.price
      ? undefined
      : reports.reduce(
          (sum, r) => sum + checkNumber(options.price?.(r) ?? 0, 'price'),
          0
        );
    const tokens = reports
      .flatMap((r) => r.usage)
      .reduce(
        (sum, u) => sum + checkNumber(u.tokens?.totalTokens ?? 0, 'tokens'),
        0
      );
    if (
      objective === 'tokens' &&
      reports.some((r) =>
        r.events.some(
          (e) => e.status === 'completed' && e.route !== 'nested' && !e.tokens
        )
      )
    )
      throw new Error('Missing token usage');
    const assigned = reports.flatMap((report) =>
      [...nodes.keys(), ...report.events.map((e) => e.path)].filter((path) =>
        covered(report, path, true)
      )
    );
    const trajectory = reports[0]!.events
      .filter((e) => e.status === 'completed')
      .map((e) => e.path);
    return {
      row: { quality, cost, tokens, latency, assigned, routed },
      output,
      trajectory,
    };
  };
  const evaluate = async (
    plan: AxExecutionPlan,
    data: readonly AxExecutionExample<I, O>[]
  ) => {
    const rows: Observation[] = [];
    for (const example of data) {
      evaluations++;
      rows.push((await run(plan, example)).row);
    }
    return rows;
  };
  const baseline = await evaluate(baselinePlan, examples);
  const reference = summarize(baseline);
  const trials: Trial[] = [
    { strategy: baselinePlan.physical.default, rows: baseline },
  ];
  const report: AxExecutionOptimizationResult<I, O> = {
    status: 'infeasible',
    evaluations,
    trials: [],
    training: { baseline: reference },
  };
  let best: { plan: AxExecutionPlan; score: AxExecutionScore } | undefined =
    viable(reference, reference, c)
      ? { plan: baselinePlan, score: reference }
      : undefined;
  if (specialize) {
    const groups = new Map<
      string,
      { trajectory: string[]; examples: (I & O)[] }
    >();
    for (const example of teacher) {
      evaluations++;
      const { output, row, trajectory } = await run(baselinePlan, example);
      if (row.quality <= 0 || row.quality < c.minQuality) continue;
      const key = fingerprint(trajectory);
      const group = groups.get(key) ?? { trajectory, examples: [] };
      const signature = program.getSignature();
      const demo = Object.fromEntries(
        [
          ...signature
            .getInputFields()
            .map((f) => [f.name, example.input[f.name]]),
          ...signature
            .getOutputFields()
            .filter((f) => !f.isInternal)
            .map((f) => [f.name, output[f.name]]),
        ].filter(([, value]) => value !== undefined)
      );
      group.examples.push(structuredClone(demo) as I & O);
      groups.set(key, group);
    }
    const winner = [...groups.values()].sort(
      (a, b) => b.examples.length - a.examples.length
    )[0];
    if (winner && winner.examples.length >= minSupport) {
      demos = winner.examples.slice(0, maxDemos);
      rewrites.push({
        kind: 'specialize',
        trajectory: winner.trajectory,
        support: winner.examples.length,
        demoHash: fingerprint(demos),
      });
    }
  }
  const iterators = rewrites.map((rewrite) => {
    const target = compileStrategy(program, logical, rewrite, bindings(), c);
    return assignments(
      targets(target.getExecutionPlan({ detail: true }).operations ?? []),
      rewrite,
      Object.keys(options.models ?? {}),
      Object.keys(options.decisionModels ?? {}),
      options.paths
    );
  });
  // Rotate through eligible stage configurations before spending the
  // remaining budget on combinations of model assignments.
  for (const skipDistiller of skip ? [false, true] : [false]) {
    for (const context of [undefined, ...modes]) {
      if (!skipDistiller && !context) continue;
      const variant = {
        ...(skipDistiller && { skipDistiller: true as const }),
        ...(context && { context }),
      };
      const eligible = new Map(nodes);
      if (skipDistiller) eligible.delete('root/distiller');
      iterators.push(
        (function* (): Generator<AxExecutionStrategy> {
          yield { ...original(), ...variant };
          for (const assignment of assignments(
            eligible,
            { kind: 'original' },
            Object.keys(options.models ?? {}),
            [],
            options.paths
          ))
            yield { ...assignment, ...variant };
        })()
      );
    }
  }
  if (routing)
    iterators.unshift(
      (function* (): Generator<AxExecutionStrategy> {
        yield { ...original(), routing };
      })()
    );
  while (iterators.length && evaluations + batch + reserve <= max) {
    const iterator = iterators.shift()!;
    const next = iterator.next();
    if (next.done) continue;
    iterators.push(iterator);
    const strategy = next.value;
    const plan = makePlan(strategy);
    try {
      const rows = await evaluate(plan, examples);
      const score = summarize(rows);
      const observed = exercised(strategy, rows);
      const eligible = observed && viable(score, reference, c);
      report.trials.push({
        strategy,
        score,
        eligible,
        ...(!observed
          ? { reason: 'unobserved path' }
          : !eligible
            ? { reason: 'constraints' }
            : {}),
      });
      if (!observed) continue;
      trials.push({ strategy, rows });
      if (eligible && better(score, best?.score, objective))
        best = { plan, score };
    } catch {
      abortSignal?.throwIfAborted();
      report.trials.push({
        strategy,
        eligible: false,
        reason: 'evaluation failed',
      });
    }
  }
  if (options.features && trials.length > 1) {
    const fitted = fitRouter(
      trials,
      examples.map((e) => options.features!(structuredClone(e.input))),
      minLeaf,
      c,
      objective
    );
    if (fitted && better(fitted.score, best?.score, objective))
      best = { plan: makePlan(original(), fitted.router), score: fitted.score };
  }
  report.evaluations = evaluations;
  if (!best) return report;
  report.training.selected = best.score;
  if (best.plan === baselinePlan) return { ...report, status: 'unchanged' };
  const referenceRows = await evaluate(baselinePlan, validation);
  const base = summarize(referenceRows);
  report.validation = { baseline: base };
  report.status = 'rejected';
  try {
    const rows = await evaluate(best.plan, validation);
    const selected = summarize(rows);
    report.validation.selected = selected;
    const { router, default: main } = best.plan.physical;
    const validated = (strategy: AxExecutionStrategy, subset: Observation[]) =>
      subset.length > 0 && exercised(strategy, subset);
    let coverage = validated(main, rows);
    if (router) {
      const values = validation.map(
        (e) => options.features!(e.input)[router.feature]!
      );
      const validateLeaf = (
        strategy: AxExecutionStrategy,
        matches: (n: number) => boolean
      ) => {
        const member = (_: Observation, i: number) => matches(values[i]!);
        const subset = rows.filter(member);
        return (
          validated(strategy, subset) &&
          viable(summarize(subset), summarize(referenceRows.filter(member)), c)
        );
      };
      coverage =
        validateLeaf(
          router.low,
          (v) => v >= router.min && v <= router.threshold
        ) &&
        validateLeaf(
          router.high,
          (v) => v > router.threshold && v <= router.max
        );
    }
    const decision = axSelectExecution(base, [selected], objective, c);
    report.validationReason = coverage ? decision.reason : 'unobserved path';
    if (coverage && decision.index === 0) {
      report.status = 'recommended';
      report.plan = best.plan;
      if (
        [main, router?.low, router?.high].some(
          (s) => s?.rewrite.kind === 'specialize'
        )
      )
        report.demos = demos;
    }
  } catch {
    abortSignal?.throwIfAborted();
    report.validationReason = 'evaluation failed';
  }
  report.evaluations = evaluations;
  return report;
}

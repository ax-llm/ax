import type { AxAIService } from '../ai/types.js';
import { AxSignature } from '../dsp/sig.js';
import { ax } from '../dsp/template.js';
import type { AxGenIn, AxGenOut, AxGenStreamingOut } from '../dsp/types.js';
import { createHash } from '../util/crypto.js';
import { flow } from './flow.js';
import type {
  AxFlowForwardOptions,
  AxFlowOperation,
  AxFlowRunReport,
} from './types.js';

type Service = Readonly<AxAIService>;
type RunOptions = Pick<
  AxFlowForwardOptions<AxAIService>,
  | 'abortSignal'
  | 'control'
  | 'usageContext'
  | 'onProgress'
  | 'onRun'
  | 'nodeModels'
  | 'nodeDecisionModels'
>;

export interface AxExecutionProgram<I extends AxGenIn, O extends AxGenOut> {
  getSignature(): AxSignature;
  getExecutionPlan(options: { detail: true }): {
    kind?: 'agent';
    operations?: readonly AxFlowOperation[];
    declarative?: boolean;
    autoParallelEnabled: boolean;
  };
  forward(ai: Service, input: I, options?: RunOptions): Promise<O>;
  streamingForward(
    ai: Service,
    input: I,
    options?: RunOptions
  ): AxGenStreamingOut<O>;
}

export interface AxLogicalPlan {
  version: 1;
  kind: 'agent' | 'flow';
  revision: string;
  signature: string;
  operations: readonly AxFlowOperation[];
  declarative: boolean;
  autoParallel: boolean;
}

export type AxExecutionRewrite =
  | { kind: 'original' | 'fuse' | 'split' }
  | { kind: 'reduce'; omit: string[] }
  | {
      kind: 'specialize';
      trajectory: string[];
      support: number;
      demoHash: string;
    };

export interface AxExecutionStrategy {
  rewrite: AxExecutionRewrite;
  models: Record<string, string>;
  decisions: Record<string, string>;
}

export interface AxExecutionRouter {
  feature: string;
  min: number;
  max: number;
  threshold: number;
  low: AxExecutionStrategy;
  high: AxExecutionStrategy;
}

export interface AxExecutionConstraints {
  minQuality: number;
  maxQualityRegression?: number;
  maxLatencyMs?: number;
  maxCost?: number;
  requiredPaths?: readonly string[];
}

export interface AxExecutionPlan {
  version: 1;
  logical: AxLogicalPlan;
  objective: 'cost' | 'latency' | 'tokens';
  constraints: AxExecutionConstraints;
  guarded: boolean;
  physical: { default: AxExecutionStrategy; router?: AxExecutionRouter };
}

export interface AxExecutionBindings<I extends AxGenIn, O extends AxGenOut> {
  /** Change whenever opaque code, tools, model bindings or guards change. */
  revision: string;
  models?: Readonly<Record<string, Service>>;
  decisionModels?: Readonly<Record<string, Service>>;
  paths?: readonly string[];
  features?: (input: Readonly<I>) => Readonly<Record<string, number>>;
  /** Only enable for stateless, repeatable work. A rejection runs the original once. */
  escalation?: {
    replaySafe: true;
    accept: (input: Readonly<I>, output: Readonly<O>) => boolean;
  };
  rewrites?: {
    fuse?: boolean;
    split?: boolean;
    omitOptional?: readonly string[];
  };
  /** Authorize bypassing the agent for stateless, read-only requests only. */
  specialize?: { stateless: true; minSupport?: number; maxDemos?: number };
  /** Successful demonstrations stay out of the serialized plan. */
  demos?: readonly (I & O)[];
}

export function fingerprint(data: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(data, (_, v) => {
        if (
          typeof v === 'function' ||
          typeof v === 'symbol' ||
          typeof v === 'bigint' ||
          (typeof v === 'number' && !Number.isFinite(v))
        )
          throw new Error('Non-serializable execution metadata');
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          return Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((key) => [key, v[key]])
          );
        }
        return v;
      })
    )
    .digest('hex');
}

export function axLogicalPlan<I extends AxGenIn, O extends AxGenOut>(
  program: AxExecutionProgram<I, O>,
  revision: string
): AxLogicalPlan {
  if (!revision?.trim()) throw new Error('An execution revision is required');
  const meta = program.getExecutionPlan({ detail: true });
  if (!meta.operations) throw new Error('Missing detailed execution plan');
  const logical: AxLogicalPlan = {
    version: 1,
    kind: meta.kind ?? 'flow',
    revision,
    signature: program.getSignature().toString(),
    operations: meta.operations,
    declarative: !!meta.declarative,
    autoParallel: meta.autoParallelEnabled,
  };
  fingerprint(logical);
  return JSON.parse(JSON.stringify(logical));
}

export function targets(operations: readonly AxFlowOperation[]) {
  const found = new Map<string, AxFlowOperation>();
  function visit(steps: readonly AxFlowOperation[], pinned = false) {
    for (const op of steps) {
      if (op.path && op.target) {
        const existing = found.get(op.path);
        if (!existing || pinned || op.pinned)
          found.set(op.path, pinned ? { ...op, pinned: true } : op);
      }
      if (op.body) visit(op.body, pinned || op.pinned);
      for (const guard of op.guards ?? []) visit(guard.steps, pinned);
    }
  }
  visit(operations);
  return found;
}

export function permittedRewrites<I extends AxGenIn, O extends AxGenOut>(
  program: AxExecutionProgram<I, O>,
  logical: AxLogicalPlan,
  bindings: AxExecutionBindings<I, O>,
  constraints: AxExecutionConstraints
): AxExecutionRewrite[] {
  const list: AxExecutionRewrite[] = [];
  if (
    !logical.declarative ||
    bindings.paths ||
    constraints.requiredPaths?.length ||
    logical.operations.some((op) => op.pinned)
  )
    return list;
  const sig = program.getSignature();
  const opts = bindings.rewrites;
  // A rewrite may only expose fields already sent to an original node.
  const hasInputs = sig
    .getInputFields()
    .some((field) =>
      logical.operations.some((op) => op.reads.includes(field.name))
    );
  if (hasInputs && opts?.fuse && logical.operations.length > 2)
    list.push({ kind: 'fuse' });
  if (
    hasInputs &&
    opts?.split &&
    logical.operations.length === 2 &&
    sig.getOutputFields().length > 1
  )
    list.push({ kind: 'split' });
  if (opts?.omitOptional?.length) {
    const optional = sig
      .getInputFields()
      .filter((f) => f.isOptional)
      .map((f) => f.name);
    if (opts.omitOptional.some((name) => !optional.includes(name)))
      throw new Error('Only optional inputs may be omitted');
    if (sig.getInputFields().some((f) => !opts.omitOptional!.includes(f.name)))
      list.push({ kind: 'reduce', omit: [...opts.omitOptional] });
  }
  return list;
}

function projected(input: AxGenIn, fields: readonly { name: string }[]) {
  return Object.fromEntries(
    fields
      .filter((f) => Object.hasOwn(input, f.name))
      .map((f) => [f.name, input[f.name]])
  );
}

/** Compile only declared generator wiring. No user callbacks are inspected or moved. */
export function compileStrategy<I extends AxGenIn, O extends AxGenOut>(
  source: AxExecutionProgram<I, O>,
  logical: AxLogicalPlan,
  rewrite: AxExecutionRewrite,
  bindings: AxExecutionBindings<I, O>,
  constraints: AxExecutionConstraints
): AxExecutionProgram<I, O> {
  if (rewrite.kind === 'original') return source;
  const contract = source.getSignature();
  const signature = AxSignature.from(contract);
  const built = flow({
    signature: contract,
    autoParallel: logical.autoParallel,
    decisionModel: false,
  });
  if (rewrite.kind === 'specialize') {
    if (
      !bindings.specialize?.stateless ||
      rewrite.support < (bindings.specialize.minSupport ?? 2) ||
      (bindings.demos?.length ?? 0) > (bindings.specialize.maxDemos ?? 4) ||
      !bindings.escalation?.replaySafe ||
      logical.kind !== 'agent' ||
      logical.operations.some((op) => op.pinned) ||
      constraints.requiredPaths?.length ||
      bindings.paths ||
      !bindings.demos?.length ||
      fingerprint(bindings.demos) !== rewrite.demoHash
    )
      throw new Error(
        'Specialization requires matching demos, an unpinned stateless agent and a guard'
      );
    const gen = ax(signature);
    gen.setExamples(structuredClone([...bindings.demos]));
    return built
      .node('specialist', gen)
      .execute('specialist', (input) =>
        projected(input, signature.getInputFields())
      )
      .returnsNode('specialist') as unknown as AxExecutionProgram<I, O>;
  }
  if (
    !permittedRewrites(source, logical, bindings, constraints).some(
      (r) => fingerprint(r) === fingerprint(rewrite)
    )
  )
    throw new Error('Unauthorized execution rewrite');
  if (rewrite.kind === 'reduce') {
    // Retain all original stages. Only the public optional fields are removed.
    const omit = new Set(rewrite.omit);
    const inputs = (input: I) =>
      Object.fromEntries(
        Object.entries(input).filter(([k]) => !omit.has(k))
      ) as I;
    return {
      getSignature: () => contract,
      getExecutionPlan: (o) => source.getExecutionPlan(o),
      forward: (ai, input, options) =>
        source.forward(ai, inputs(input), options),
      streamingForward: (ai, input, options) =>
        source.streamingForward(ai, inputs(input), options),
    };
  }
  const used = new Set(
    logical.operations.flatMap((op) => Object.values(op.bindings ?? {}))
  );
  signature.setInputFields(
    signature.getInputFields().filter((field) => used.has(field.name))
  );
  const wiring = logical.operations
    .filter((op) => op.bindings)
    .map((op) => [op.path, op.signature, op.bindings]);
  signature.setDescription(
    [
      signature.getDescription(),
      rewrite.kind === 'fuse'
        ? 'Perform these steps in order using the specified input bindings.'
        : 'Use the original task definition below. Return only your assigned output fields.',
      JSON.stringify(wiring),
    ]
      .filter(Boolean)
      .join('\n')
  );
  const inputs = (input: AxGenIn) =>
    projected(input, signature.getInputFields());
  if (rewrite.kind === 'fuse') {
    return built
      .node('fused', signature)
      .execute('fused', inputs)
      .returnsNode('fused') as unknown as AxExecutionProgram<I, O>;
  }
  // Separate structured decisions from prose when possible. Both nodes
  // see only the public inputs and own disjoint output fields.
  const fields = signature.getOutputFields();
  const decisions = fields.filter((f) => {
    const probe = AxSignature.from(signature);
    probe.setOutputFields([f]);
    return probe.isDecisionModelCompatible();
  });
  const first =
    decisions.length && decisions.length < fields.length
      ? decisions
      : fields.slice(0, 1);
  const left = AxSignature.from(signature);
  const right = AxSignature.from(signature);
  left.setOutputFields(first);
  right.setOutputFields(fields.filter((f) => !first.includes(f)));
  return built
    .node('first', left)
    .node('second', right)
    .execute('first', inputs, {
      reads: signature.getInputFields().map((f) => f.name),
    })
    .execute('second', inputs, {
      reads: signature.getInputFields().map((f) => f.name),
    })
    .returns((s) => ({
      ...s.firstResult,
      ...s.secondResult,
    })) as unknown as AxExecutionProgram<I, O>;
}

export function original(): AxExecutionStrategy {
  return { rewrite: { kind: 'original' }, models: {}, decisions: {} };
}

function isOriginal(s: AxExecutionStrategy) {
  return (
    s.rewrite.kind === 'original' &&
    !Object.keys(s.models).length &&
    !Object.keys(s.decisions).length
  );
}

function matchesPath(template: string, actual: string) {
  return (
    template === actual ||
    template === actual.replace(/\/items\/[^/]+\//g, '/items/{id}/')
  );
}

export function covered(
  report: AxFlowRunReport,
  path: string,
  assigned = false
) {
  return report.events.some(
    (e) =>
      matchesPath(path, e.path) &&
      (e.status === 'completed' || e.status === 'cached') &&
      (!assigned || e.route === 'candidate')
  );
}

function bindRoutes<I extends AxGenIn, O extends AxGenOut>(
  program: AxExecutionProgram<I, O>,
  strategy: AxExecutionStrategy,
  bindings: AxExecutionBindings<I, O>
) {
  const nodes = targets(
    program.getExecutionPlan({ detail: true }).operations ?? []
  );
  function map(
    routes: Record<string, string>,
    services: AxExecutionBindings<I, O>['models'],
    decision: boolean
  ) {
    return Object.fromEntries(
      Object.entries(routes).map(([path, name]) => {
        const node = nodes.get(path);
        if (
          !node ||
          node.pinned ||
          (bindings.paths && !bindings.paths.includes(path)) ||
          typeof name !== 'string' ||
          !services ||
          !Object.hasOwn(services, name) ||
          !services[name] ||
          (decision &&
            (!node.decisionEligible || Object.hasOwn(strategy.models, path)))
        )
          throw new Error(`Invalid execution binding at ${path}`);
        return [path, services[name]];
      })
    );
  }
  return {
    nodeModels: map(strategy.models, bindings.models, false),
    nodeDecisionModels: map(strategy.decisions, bindings.decisionModels, true),
  };
}

/** Validate a serialized artifact against the local graph and trusted services.
 * The source program and its default routing are never modified. */
export function axApplyExecutionPlan<I extends AxGenIn, O extends AxGenOut>(
  program: AxExecutionProgram<I, O>,
  artifact: AxExecutionPlan,
  bindings: AxExecutionBindings<I, O>
) {
  const plan = structuredClone(artifact);
  const logical = axLogicalPlan(program, bindings.revision);
  if (plan.version !== 1 || fingerprint(logical) !== fingerprint(plan.logical))
    throw new Error('Execution plan version, revision or graph mismatch');
  const guard = bindings.escalation;
  if (plan.guarded !== !!guard || (guard && guard.replaySafe !== true))
    throw new Error('Execution guard mismatch');
  const router = plan.physical.router;
  const features = bindings.features;
  if (
    router &&
    (!features ||
      !isOriginal(plan.physical.default) ||
      ![router.min, router.max, router.threshold].every(Number.isFinite) ||
      router.min > router.threshold ||
      router.threshold >= router.max)
  )
    throw new Error('Invalid execution router');
  const prepare = (strategy: AxExecutionStrategy) => {
    const target = compileStrategy(
      program,
      logical,
      strategy.rewrite,
      bindings,
      plan.constraints
    );
    const routes = bindRoutes(target, strategy, bindings);
    return { target, routes, guarded: !!guard && !isOriginal(strategy) };
  };
  const base = prepare(original());
  const fallback = prepare(plan.physical.default);
  const branches = router
    ? { low: prepare(router.low), high: prepare(router.high) }
    : undefined;
  function choose(input: I) {
    if (!router || !branches || !features) return fallback;
    const value = features(input)[router.feature];
    if (
      value === undefined ||
      !Number.isFinite(value) ||
      value < router.min ||
      value > router.max
    )
      return fallback;
    return value <= router.threshold ? branches.low : branches.high;
  }
  type Options = Omit<RunOptions, 'nodeModels' | 'nodeDecisionModels'>;
  function optionsFor(selected: typeof base, options?: Options): RunOptions {
    options?.abortSignal?.throwIfAborted();
    options?.control?.signal.throwIfAborted();
    return {
      ...options,
      ...selected.routes,
      onRun: (report) => {
        options?.onRun?.(report);
        if (
          report.status === 'completed' &&
          plan.constraints.requiredPaths?.some((p) => !covered(report, p))
        )
          throw new Error('Missing required execution path');
      },
    };
  }
  async function run(
    selected: typeof base,
    ai: Service,
    input: I,
    options?: Options
  ) {
    const output = await selected.target.forward(
      ai,
      input,
      optionsFor(selected, options)
    );
    options?.abortSignal?.throwIfAborted();
    options?.control?.signal.throwIfAborted();
    if (selected.guarded && guard?.accept(input, output) !== true)
      return program.forward(ai, input, optionsFor(base, options));
    return output;
  }
  return {
    forward: (ai: Service, input: I, options?: Options) =>
      run(choose(input), ai, input, options),
    async *streamingForward(
      ai: Service,
      input: I,
      options?: Options
    ): AxGenStreamingOut<O> {
      const selected = choose(input);
      if (selected.guarded || plan.constraints.requiredPaths?.length) {
        // A rejected draft must never escape, even for a streaming consumer.
        yield {
          version: 1,
          index: 0,
          delta: await run(selected, ai, input, options),
        };
      } else
        yield* selected.target.streamingForward(
          ai,
          input,
          optionsFor(selected, options)
        );
    },
  };
}

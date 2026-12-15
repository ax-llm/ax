import type { Meter, Tracer } from '@opentelemetry/api';
import type { AxAIService } from '../ai/types.js';
import type { AxGen } from '../dsp/generate.js';
import type {
  AxProgramForwardOptions,
  AxProgramForwardOptionsWithModels,
  AxProgrammable,
  ParseSignature,
} from '../dsp/types.js';

// Type for state object that flows through the pipeline
export type AxFlowState = Record<string, unknown>;

export interface AxFlowOptions
  extends Pick<
    AxProgramForwardOptions<string>,
    | 'mcp'
    | 'ucp'
    | 'mcpContext'
    | 'mcpInheritance'
    | 'eventContext'
    | 'eventInheritance'
    | 'usageContext'
  > {
  /** Explicit public contract for direct, event and tool invocation. */
  signature?: string | import('../dsp/sig.js').AxSignature;
  /** Automatically route compatible generator nodes. Set false to disable the global default. */
  decisionModel?: Readonly<AxAIService> | false;
  autoParallel?: boolean;
  batchSize?: number;
  logger?: import('./logger.js').AxFlowLoggerFunction;
  debug?: boolean;
  rateLimiter?: AxProgramForwardOptions<string>['rateLimiter'];
  tracer?: Tracer;
  meter?: Meter;
}

export type AxFlowForwardOptions<T extends Readonly<AxAIService>> =
  AxProgramForwardOptionsWithModels<T> & {
    /** Override routing for this run, or disable it with false. */
    decisionModel?: AxFlowOptions['decisionModel'];
    autoParallel?: boolean;
    abortController?: AbortController;
    onProgress?: (event: AxFlowProgress) => void;
    onRun?: (report: AxFlowRunReport) => void;
    /** Explicit per-path alternatives. Pinned nodes take precedence. */
    nodeModels?: Readonly<Record<string, Readonly<AxAIService>>>;
    /** Preflight these path-specific services against each actual request. */
    nodeDecisionModels?: Readonly<Record<string, Readonly<AxAIService>>>;
  };

// Type for dynamic context overrides
export interface AxFlowDynamicContext<T extends Readonly<AxAIService>> {
  ai?: T;
  /** Exact state reads for an opaque mapping callback. */
  reads?: readonly string[];
  options?: AxProgramForwardOptions<
    NonNullable<ReturnType<T['getModelList']>>[number]['key']
  >;
}

// Helper type to extract input type from an AxProgrammable instance (including AxGen)
export type GetGenIn<T extends AxProgrammable<any, any>> =
  T extends AxProgrammable<infer IN, any> ? IN : never;

// Helper type to extract output type from an AxProgrammable instance (including AxGen)
export type GetGenOut<T extends AxProgrammable<any, any>> =
  T extends AxProgrammable<any, infer OUT> ? OUT : never;

// Helper type to create an AxGen type from a signature string
// Uses ParseSignature to extract proper input/output types
export type InferAxGen<TSig extends string> = AxGen<
  ParseSignature<TSig>['inputs'],
  ParseSignature<TSig>['outputs']
>;

// Helper type to create result key name from node name
export type NodeResultKey<TNodeName extends string> = `${TNodeName}Result`;

// Helper type to add node result to state
export type AddNodeResult<
  TState extends AxFlowState,
  TNodeName extends string,
  TNodeOut,
> = TState & { [K in NodeResultKey<TNodeName>]: TNodeOut };

/**
 * Interface for flows that can be tuned, executed, and used in compositions.
 * Provides methods for building and executing complex AI workflows.
 */
export interface AxFlowable<IN, OUT> extends AxProgrammable<IN, OUT> {}

// Type for parallel branch functions with typed context
// NOTE: The `any` here is necessary because we need to support AxProgrammable with any input/output types
export type AxFlowTypedParallelBranch<
  TNodes extends Record<string, AxProgrammable<any, any>>,
  TState extends AxFlowState,
> = (
  subFlow: AxFlowTypedSubContext<TNodes, TState>
) => AxFlowTypedSubContext<TNodes, AxFlowState>;

// Type for typed sub-flow context used in parallel execution
// NOTE: The `any` here is necessary for the same reason as above
export interface AxFlowTypedSubContext<
  TNodes extends Record<string, AxProgrammable<any, any>>,
  TState extends AxFlowState,
> {
  execute<
    TNodeName extends keyof TNodes & string,
    TAI extends Readonly<AxAIService>,
  >(
    nodeName: TNodeName,
    mapping: (state: TState) => GetGenIn<TNodes[TNodeName]>,
    dynamicContext?: AxFlowDynamicContext<TAI>
  ): AxFlowTypedSubContext<
    TNodes,
    AddNodeResult<TState, TNodeName, GetGenOut<TNodes[TNodeName]>>
  >;

  map<TNewState extends AxFlowState>(
    transform: (state: TState) => TNewState | Promise<TNewState>
  ): AxFlowTypedSubContext<TNodes, TNewState>;

  executeSteps(
    initialState: TState,
    context: Readonly<{
      mainAi: AxAIService;
      mainOptions?: AxProgramForwardOptions<string>;
      executeSteps?: (
        steps: readonly unknown[],
        initialState: AxFlowState
      ) => Promise<AxFlowState>;
    }>
  ): Promise<AxFlowState>;
}

export interface AxFlowExecutionPlanStep {
  type:
    | 'execute'
    | 'map'
    | 'returns'
    | 'branch'
    | 'while'
    | 'feedback'
    | 'parallel'
    | 'parallelMerge'
    | 'derive';
  nodeName?: string;
  dependencies: string[];
  produces: string[];
  stepIndex: number;
  isBarrier: boolean;
}

export interface AxFlowExecutionPlanGroup {
  level: number;
  steps: AxFlowExecutionPlanStep[];
}

export interface AxFlowExecutionPlan {
  totalSteps: number;
  parallelGroups: number;
  maxParallelism: number;
  steps: AxFlowExecutionPlanStep[];
  groups: AxFlowExecutionPlanGroup[];
}

/** Metadata only. Prompts and replies require the separate onTurnRecord hook. */
export type AxFlowProgress = Readonly<{
  path: string;
  status:
    | 'started'
    | 'completed'
    | 'aborted'
    | 'failed'
    | 'skipped'
    | 'cached'
    | 'branch';
  turn?: number;
  durationMs?: number;
  route?: 'primary' | 'decision' | 'pinned' | 'nested' | 'candidate';
  model?: string;
  branchIndex?: number;
  tokens?: number;
}>;

export type AxFlowRunReport = Readonly<{
  runId: string;
  durationMs: number;
  status: 'completed' | 'failed' | 'aborted' | 'cached';
  events: readonly AxFlowProgress[];
  usage: readonly import('../dsp/types.js').AxProgramUsage[];
}>;

/** Only state fields assignable to the corresponding node input are valid. */
export type AxFlowBindings<State, Input> = {
  [K in keyof Input]: {
    [F in keyof State]: State[F] extends Input[K] ? F : never;
  }[keyof State] &
    string;
};

export interface AxFlowOperation {
  kind: AxFlowExecutionPlanStep['type'];
  path?: string;
  name?: string;
  reads: readonly string[];
  writes: readonly string[];
  concurrency?: number;
  decisionEligible?: boolean;
  pinned?: boolean;
  bindings?: Readonly<Record<string, string>>;
  target?: 'generator' | 'agentStage';
  signature?: string;
  guards?: readonly { value: unknown; steps: readonly AxFlowOperation[] }[];
  body?: readonly AxFlowOperation[];
  maxIterations?: number;
  decisionField?: string;
  unhandled?: readonly unknown[];
  effect?: 'opaque' | 'model' | 'pure';
}

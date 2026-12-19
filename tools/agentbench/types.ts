import type {
  AxChatRequest,
  AxChatResponse,
  AxFunction,
} from '../../src/ax/index.js';

export type BenchmarkArm =
  | 'interface-code'
  | 'interface-native'
  | 'interface-code-control'
  | 'interface-native-control'
  | 'single-loop-control'
  | 'staged'
  | 'hybrid'
  | 'three-stage-code'
  | 'three-stage-control'
  | 'distiller-executor-code'
  | 'executor-responder-code'
  | 'single-loop-code';
export type BenchmarkEvaluation = {
  metrics: Record<string, number | boolean>;
  details?: unknown;
};
export type BenchmarkTask = {
  suite: string;
  taskId: string;
  seed: number;
  attempt: number;
};
export type BenchmarkBudgets = {
  modelRequests: number;
  toolCalls: number;
  outputTokens: number;
  timeoutMs: number;
  settleTimeoutMs: number;
  evaluationTimeoutMs: number;
  dialogueTurns: number;
  concurrency: number;
  simulatorRequests: number;
};
export type BenchmarkOpenOptions = {
  taskId: string;
  seed: number;
  runId: string;
  signal: AbortSignal;
  /** Private simulator input and output must never enter actor-facing context. */
  simulateUser: (request: AxChatRequest) => Promise<AxChatResponse>;
};
export type BenchmarkSession = {
  /** Only the official actor-visible initial instruction. No evaluator data. */
  task: string;
  notes?: string;
  functions: AxFunction[];
  /** Canonical environment termination, updated by tool calls without extra I/O. */
  isTerminal?: () => boolean;
  /** Deliver an assistant utterance; return only the next visible user utterance. */
  respond?: (
    answer: string,
    options: { signal: AbortSignal }
  ) => Promise<{
    done: boolean;
    userMessage?: string;
  }>;
  /** Called only after actor execution ends. Result is never fed back to a model. */
  evaluate: () => Promise<BenchmarkEvaluation>;
  close: () => Promise<void> | void;
  provenance?: Record<string, unknown>;
};
export type BenchmarkAdapter = {
  name: string;
  open: (options: BenchmarkOpenOptions) => Promise<BenchmarkSession>;
};
export type BenchmarkAdapterFactory = (
  options?: Record<string, unknown>
) => BenchmarkAdapter;
export type BenchmarkManifest = {
  version: 1;
  label: string;
  adapters: Record<
    string,
    { module: string; options?: Record<string, unknown> }
  >;
  models: string[];
  simulatorModel: string;
  arms: BenchmarkArm[];
  tasks: BenchmarkTask[];
  budgets: BenchmarkBudgets;
  orderSeed: number;
  concurrency: number;
  protocol?: Record<string, unknown>;
  /** Frozen source roots for matched implementation controls. */
  armRoots?: Partial<Record<BenchmarkArm, string>>;
};

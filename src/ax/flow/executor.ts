import type { AxAIService } from '../ai/types.js';
import { AxGen } from '../dsp/generate.js';
import { programStageIdentity } from '../dsp/modelCallRecorder.js';
import type {
  AxChatLogEntry,
  AxGenDeltaOut,
  AxGenOut,
  AxProgramForwardOptions,
  AxProgrammable,
  AxProgramTrace,
  AxProgramUsage,
} from '../dsp/types.js';
import { mergeDeltas } from '../dsp/util.js';
import { mergeAbortSignals } from '../util/abort.js';
import { AxAIServiceAbortedError } from '../util/apicall.js';
import { processBatches } from './batchUtil.js';
import { AxFlowExecutionPlanner } from './executionPlanner.js';
import type { AxFlowLoggerFunction } from './logger.js';
import type {
  AxFlowExecutionContext,
  AxFlowStep,
  AxFlowStepKind,
} from './steps.js';
import type {
  AxFlowForwardOptions,
  AxFlowProgress,
  AxFlowState,
} from './types.js';

/**
 * @internal Run option under which a flow counts each node's runs, so a node
 * that runs more than once (in a loop) reports turn 0, 1, 2, ...
 */
export const flowNodeTurnsKey = Symbol('ax.flowNodeTurns');

/**
 * @internal Flows whose nodes do not report a stage: an agent runs its own
 * distiller, executor and responder through a flow, and sets each stage
 * call's identity itself.
 */
const flowsWithoutNodeStages = new WeakSet<object>();

/** @internal The distiller can supply a completed executor handoff. */
export const agentExecution = Symbol('ax.agent.execution');
export const flowSkipResult = Symbol('ax.flow.skipResult');

/** @internal Stops `flow` labelling its node calls with the node name. */
export function withoutNodeStages<F extends object>(flow: F): F {
  flowsWithoutNodeStages.add(flow);
  return flow;
}

/** @internal Whether `flow` labels its node calls. */
export function labelsNodeStages(flow: object): boolean {
  return !flowsWithoutNodeStages.has(flow);
}

export interface AxFlowNodeExecutionRecorder {
  emit?(event: AxFlowProgress): void;
  recordUsage(nodeName: string, usage: AxProgramUsage[]): void;
  recordTraces(nodeName: string, traces: AxProgramTrace<any, any>[]): void;
  recordChatLog(nodeName: string, entries: AxChatLogEntry[]): void;
}

export interface AxFlowNodeExecutionArgs {
  nodeName: string;
  nodeProgram: AxProgrammable<any, any, unknown>;
  ai: Readonly<AxAIService>;
  inputs: AxFlowState;
  options?: AxProgramForwardOptions<string>;
  recorder?: AxFlowNodeExecutionRecorder;
  /** Whether the node's calls report the node as their stage. Default true. */
  labelStage?: boolean;
  route?: AxFlowProgress['route'];
  streamDelta?: (delta: AxGenDeltaOut<any>) => Promise<void>;
}

function flattenUsage(usage: unknown): AxProgramUsage[] {
  if (Array.isArray(usage)) {
    return usage as AxProgramUsage[];
  }
  if (usage && typeof usage === 'object') {
    const maybeSplit = usage as {
      actor?: AxProgramUsage[];
      responder?: AxProgramUsage[];
    };
    return [...(maybeSplit.actor ?? []), ...(maybeSplit.responder ?? [])];
  }
  return [];
}

export async function executeNodeProgram({
  nodeName,
  nodeProgram,
  ai,
  inputs,
  options,
  recorder,
  route,
  streamDelta,
  labelStage = true,
}: AxFlowNodeExecutionArgs): Promise<AxGenOut> {
  if (
    !('forward' in nodeProgram) ||
    typeof nodeProgram.forward !== 'function'
  ) {
    throw new Error(
      `Node program for '${nodeName}' does not have a forward method`
    );
  }

  const traceLabel = options?.traceLabel
    ? `Node:${nodeName} (${options.traceLabel})`
    : `Node:${nodeName}`;

  // Each node's model calls report the node as their stage, so a trainer can
  // train chosen nodes and leave the rest to another model. The flow's own
  // stage settings are not the node's.
  const {
    stage: _flowStage,
    stageIdentity: _flowStageIdentity,
    [flowNodeTurnsKey]: turns,
    ...nodeOptions
  } = (options ?? {}) as AxProgramForwardOptions<string> & {
    [flowNodeTurnsKey]?: Map<string, number>;
  };
  let stageOptions: Pick<AxProgramForwardOptions<string>, 'stageIdentity'> = {};
  const parent = options?.executionPath ?? 'root';
  const path = `${parent}/${nodeName}`;
  const turn = turns?.get(nodeName) ?? 0;
  if (labelStage) {
    turns?.set(nodeName, turn + 1);
    stageOptions = {
      stageIdentity: {
        ...programStageIdentity(
          { stage: nodeName, usageContext: options?.usageContext },
          nodeName,
          'flow.node',
          turn
        ),
        agentId: parent,
      },
    };
  }

  // Preserve custom programs and the agent pipeline's own stage lifecycle.
  if (
    labelStage &&
    nodeProgram instanceof AxGen &&
    nodeProgram.forward === AxGen.prototype.forward
  ) {
    nodeProgram = nodeProgram._forkForFlow();
  }
  const start = Date.now();
  let cached = false;
  let nestedUsage: readonly AxProgramUsage[] | undefined;
  const forwardOptions: AxFlowForwardOptions<AxAIService> = {
    ...(labelStage ? nodeOptions : (options ?? {})),
    ...stageOptions,
    executionPath: path,
    abortSignal: mergeAbortSignals(
      options?.abortSignal,
      options?.control?.signal
    ),
    traceLabel,
  };
  const cache = forwardOptions.cachingFunction;
  if (cache)
    forwardOptions.cachingFunction = async (key, ...args: [AxGenOut?]) => {
      const value = await cache(key, ...args);
      if (!args.length && value !== undefined) cached = true;
      return value;
    };
  if (route === 'nested') {
    forwardOptions.onRun = (report) => {
      nestedUsage = report.usage;
      cached = report.status === 'cached';
    };
  }
  const info = { path, turn, route };
  if (!labelStage && flowSkipResult in inputs) {
    recorder?.emit?.({ ...info, status: 'skipped' });
    return (inputs as Record<symbol, AxGenOut>)[flowSkipResult]!;
  }
  recorder?.emit?.({ ...info, status: 'started' });
  let succeeded = false;
  let result: unknown;
  try {
    if (
      streamDelta &&
      (nodeProgram instanceof AxGen || !labelStage) &&
      typeof nodeProgram.streamingForward === 'function'
    ) {
      let buffer: AxGenDeltaOut<AxGenOut>[] = [];
      for await (const chunk of nodeProgram.streamingForward(
        ai,
        inputs,
        forwardOptions
      )) {
        if (buffer[0]?.version !== chunk.version) buffer = [];
        mergeDeltas(buffer, structuredClone(chunk));
        await streamDelta(chunk);
      }
      result = buffer[0]?.delta ?? {};
    } else {
      result = await nodeProgram.forward(ai, inputs, forwardOptions);
    }
    succeeded = true;
  } finally {
    let usage: AxProgramUsage[] = [];
    if (recorder && 'getUsage' in nodeProgram) {
      const getUsage = nodeProgram.getUsage;
      if (typeof getUsage === 'function') {
        const flatUsage = nestedUsage
          ? [...nestedUsage]
          : flattenUsage(getUsage.call(nodeProgram));
        usage = flatUsage;
        if (flatUsage.length > 0) {
          recorder.recordUsage(nodeName, flatUsage);
        }
      }
    }

    if (recorder && 'getTraces' in nodeProgram) {
      const getTraces = nodeProgram.getTraces;
      if (typeof getTraces === 'function') {
        const traces = getTraces.call(nodeProgram);
        if (Array.isArray(traces) && traces.length > 0) {
          recorder.recordTraces(nodeName, traces);
        }
      }
    }

    if (recorder && 'getChatLog' in nodeProgram) {
      const getChatLog = nodeProgram.getChatLog;
      if (typeof getChatLog === 'function') {
        const entries = getChatLog.call(nodeProgram);
        if (Array.isArray(entries) && entries.length > 0) {
          recorder.recordChatLog(
            nodeName,
            entries.map((entry: AxChatLogEntry) => ({
              ...entry,
              name: entry.name ? `${nodeName}.${entry.name}` : nodeName,
            }))
          );
        }
      }
    }

    const model = usage[0]?.model ?? forwardOptions.model;
    recorder?.emit?.({
      ...info,
      status: !succeeded
        ? forwardOptions.abortSignal?.aborted
          ? 'aborted'
          : 'failed'
        : cached
          ? 'cached'
          : 'completed',
      durationMs: Date.now() - start,
      tokens: usage.reduce((n, u) => n + (u.tokens?.totalTokens ?? 0), 0),
      ...(model ? { model: String(model) } : {}),
    });
  }
  return result as AxGenOut;
}

export interface AxFlowExecuteStepsOptions {
  autoParallel: boolean;
  batchSize?: number;
  logger?: AxFlowLoggerFunction;
}

function logStepStart(
  logger: AxFlowLoggerFunction | undefined,
  step: AxFlowStep,
  stepIndex: number,
  state: AxFlowState
): void {
  logger?.({
    name: 'StepStart',
    timestamp: Date.now(),
    stepIndex,
    stepType: step.kind as AxFlowStepKind,
    nodeName: step.nodeName,
    dependencies: [...step.reads],
    produces: [...step.writes],
    state: { ...state },
  } as any);
}

function logStepComplete(
  logger: AxFlowLoggerFunction | undefined,
  step: AxFlowStep,
  stepIndex: number,
  state: AxFlowState,
  previousFields: string[],
  executionTime: number
): void {
  const currentFields = Object.keys(state);
  const newFields = currentFields.filter(
    (field) => !previousFields.includes(field)
  );
  const resultFieldName = step.nodeName ? `${step.nodeName}Result` : undefined;
  logger?.({
    name: 'StepComplete',
    timestamp: Date.now(),
    stepIndex,
    stepType: step.kind as AxFlowStepKind,
    nodeName: step.nodeName,
    executionTime,
    state: { ...state },
    newFields,
    result: resultFieldName ? state[resultFieldName] : undefined,
  } as any);
}

// A parallel group's steps all start from the same state, so each step's
// returned state still holds the group's starting value of every key another
// step changed. Merging whole states let a later step undo an earlier one's
// update; merging each step's changes (a new key, or a value that is no longer
// the same one) in step order ends as running the steps one after another.
export function changedEntries(
  start: AxFlowState,
  result: AxFlowState
): AxFlowState {
  const changes: AxFlowState = {};
  for (const [key, value] of Object.entries(result)) {
    if (!(key in start) || !Object.is(start[key], value)) {
      changes[key] = value;
    }
  }
  return changes;
}

export async function executeFlowSteps(
  steps: readonly AxFlowStep[],
  initialState: AxFlowState,
  context: AxFlowExecutionContext,
  options: AxFlowExecuteStepsOptions
): Promise<{ finalState: AxFlowState; stepsExecuted: number }> {
  let state = { ...initialState };
  let stepsExecuted = 0;
  const planner = new AxFlowExecutionPlanner(steps);
  const groups = options.autoParallel
    ? planner.getExecutionPlan().groups
    : steps.map((step, index) => ({
        level: index,
        steps: [
          {
            type: step.kind,
            nodeName: step.nodeName,
            dependencies: [...step.reads],
            produces: [...step.writes],
            stepIndex: index,
            isBarrier: true,
          },
        ],
      }));

  for (const group of groups) {
    if (group.steps.length === 0) continue;

    if (group.steps.length === 1) {
      const planStep = group.steps[0];
      const step = steps[planStep.stepIndex];
      if (!step) continue;
      context.checkAbort(`flow-step-${planStep.stepIndex}`);
      const previousFields = Object.keys(state);
      logStepStart(options.logger, step, planStep.stepIndex, state);
      const startedAt = Date.now();
      try {
        state = await step.run(state, context);
        stepsExecuted++;
        logStepComplete(
          options.logger,
          step,
          planStep.stepIndex,
          state,
          previousFields,
          Date.now() - startedAt
        );
      } catch (error) {
        options.logger?.({
          name: 'FlowError',
          timestamp: Date.now(),
          error: error instanceof Error ? error.message : String(error),
          stepIndex: planStep.stepIndex,
          stepType: step.kind as AxFlowStepKind,
          nodeName: step.nodeName,
          state: { ...state },
        } as any);
        throw error;
      }
      continue;
    }

    context.checkAbort(`flow-parallel-group-${group.level}`);
    const groupStartState = state;
    const groupAbort = new AbortController();
    const taskSnapshot = context.captureRemoteTasks?.();
    const parallelContext: AxFlowExecutionContext = {
      ...context,
      mainOptions: {
        ...context.mainOptions,
        abortSignal: mergeAbortSignals(
          context.mainOptions?.abortSignal,
          groupAbort.signal
        ),
      },
      checkAbort: (location) => {
        context.checkAbort(location);
        checkAbortSignal(groupAbort.signal, location);
      },
    };
    let results: AxFlowState[];
    try {
      results = await processBatches(
        group.steps,
        async (planStep) => {
          const step = steps[planStep.stepIndex];
          if (!step) return groupStartState;
          const previousFields = Object.keys(groupStartState);
          logStepStart(
            options.logger,
            step,
            planStep.stepIndex,
            groupStartState
          );
          const startedAt = Date.now();
          try {
            const result = await step.run(groupStartState, parallelContext);
            logStepComplete(
              options.logger,
              step,
              planStep.stepIndex,
              result,
              previousFields,
              Date.now() - startedAt
            );
            return result;
          } catch (error) {
            options.logger?.({
              name: 'FlowError',
              timestamp: Date.now(),
              error: error instanceof Error ? error.message : String(error),
              stepIndex: planStep.stepIndex,
              stepType: step.kind as AxFlowStepKind,
              nodeName: step.nodeName,
              state: { ...groupStartState },
            } as any);
            groupAbort.abort(error);
            throw error;
          }
        },
        options.batchSize
      );
    } catch (error) {
      groupAbort.abort(error);
      if (taskSnapshot !== undefined) {
        await context.cancelRemoteTasksSince?.(taskSnapshot);
      }
      throw error;
    }

    for (const result of results) {
      state = { ...state, ...changedEntries(groupStartState, result) };
      stepsExecuted++;
    }
  }

  return { finalState: state, stepsExecuted };
}

export function checkAbortSignal(
  abortSignal: AbortSignal | undefined,
  location: string
): void {
  if (abortSignal?.aborted) {
    throw new AxAIServiceAbortedError(
      location,
      abortSignal.reason ?? 'Flow aborted'
    );
  }
}

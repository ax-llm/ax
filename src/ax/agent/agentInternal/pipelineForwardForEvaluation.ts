import type { AxAIService } from '../../ai/types.js';
import type {
  AxGenIn,
  AxGenOut,
  AxProgramForwardOptionsWithModels,
} from '../../dsp/types.js';
import { withoutPrimaryModelOptions } from '../../flow/modelOptions.js';
import { axResolveMCPExecutionContext } from '../../mcp/execution.js';
import { normalizeClarificationForError } from '../completion.js';
import type { AxAgent } from './coordinator.js';
import { EvaluationState, evaluationKey } from './evaluationState.js';
import { mergeFailureSignals } from './failureReport.js';
import {
  beginAgentRuntimeScope,
  beginPipelineSharedSession,
  buildDirectRespondExecutorRun,
  buildExecutorHandoffInputs,
  endPipelineSharedSession,
  finalizeResponderNonContextValues,
  isDirectRespondPayload,
  nonContextInputs,
} from './pipelineForward.js';
import type {
  AxAgentClarification,
  AxAgentEvalFunctionCall,
  AxAgentEvalPrediction,
  AxAgentEvalTask,
} from './types.js';

/**
 * Walk the pipeline once for the optimizer. Behaves like `forwardPipeline`
 * but additionally:
 *   - records every recursive function call into a flat list (`functionCalls`)
 *   - returns a structured `AxAgentEvalPrediction` (final or askClarification)
 *   - snapshots both actors’ runtime state before the run and restores it
 *     afterwards so optimizer scoring doesn't leak state between examples.
 */
export async function forwardPipelineForEvaluation<
  IN extends AxGenIn,
  OUT extends AxGenOut,
  T extends Readonly<AxAIService>,
>(
  pipeline: AxAgent<IN, OUT>,
  parentAi: T,
  task: Readonly<AxAgentEvalTask<IN>>,
  options?: Readonly<AxProgramForwardOptionsWithModels<T>>
): Promise<AxAgentEvalPrediction<OUT>> {
  const p = pipeline as any;
  const primary = p.primaryAgent;
  const scope = await beginAgentRuntimeScope(
    pipeline,
    parentAi,
    options,
    false
  );
  let runtimeError: unknown;
  const evaluation = new EvaluationState();
  let restore: (() => void) | undefined;
  let sharedSession: ReturnType<typeof beginPipelineSharedSession> | undefined;
  try {
    const mcpExecutionContext = await axResolveMCPExecutionContext(
      scope.options,
      p.options ?? {}
    );
    const evaluationOptions = {
      ...scope.options,
      ...(mcpExecutionContext
        ? { _mcpExecutionContext: mcpExecutionContext }
        : {}),
      [evaluationKey]: evaluation,
    };
    const effectiveAbortSignal = evaluationOptions.abortSignal;
    restore = evaluation.enter(pipeline);
    sharedSession = beginPipelineSharedSession(p);
    const ai = primary.ai ?? parentAi;
    const stageOptions = (service: AxAIService | undefined) => {
      return service && service !== ai
        ? withoutPrimaryModelOptions(evaluationOptions)
        : evaluationOptions;
    };
    const functionCalls: AxAgentEvalFunctionCall[] = [];

    // For evaluation we run the full pipeline manually so we can wire the
    // function-call recorder into each actor stage and surface per-stage
    // intermediate state in the prediction.
    let actionLog = '';
    let guidanceLog: string | undefined;
    let turnCount = 0;
    let executorResult: any;
    let nonContextValues: Record<string, unknown>;
    let executorFailureReport: unknown;

    const nonCtxValues = nonContextInputs(task.input, p.contextFieldNames);
    const distillerRun = await p.distiller._runActorLoop(
      p.distillerAi ?? ai,
      task.input,
      stageOptions(p.distillerAi),
      effectiveAbortSignal,
      functionCalls
    );
    actionLog = distillerRun.actionLog;
    guidanceLog = distillerRun.guidanceLog;
    turnCount = distillerRun.turnCount;

    if (distillerRun.executorResult.type === 'askClarification') {
      executorResult = distillerRun.executorResult;
      nonContextValues = nonCtxValues;
    } else if (isDirectRespondPayload(distillerRun.executorResult)) {
      // Direct-respond skip: zero executor calls; the prediction keeps the
      // distiller's actionLog/turnCount assigned above.
      const directRun = buildDirectRespondExecutorRun(
        p,
        nonCtxValues,
        distillerRun
      );
      executorResult = directRun.executorResult;
      nonContextValues = directRun.nonContextValues as Record<string, unknown>;
    } else {
      const executorInputs = buildExecutorHandoffInputs(
        p,
        sharedSession,
        nonCtxValues,
        distillerRun
      );
      const executorRun = await p.executor._runActorLoop(
        p.executorAi ?? ai,
        executorInputs,
        stageOptions(p.executorAi),
        effectiveAbortSignal,
        functionCalls
      );
      actionLog = executorRun.actionLog;
      guidanceLog = executorRun.guidanceLog;
      turnCount = executorRun.turnCount;
      executorResult = executorRun.executorResult;
      nonContextValues = executorRun.nonContextValues;
      executorFailureReport = executorRun.failureReport;
    }

    const toolErrors = functionCalls
      .filter((call) => Boolean(call.error))
      .map((call) => `${call.qualifiedName}: ${call.error ?? 'unknown error'}`);
    const failureSignals = mergeFailureSignals([
      distillerRun.failureReport,
      executorFailureReport as any,
    ]);
    const failureSignalsField =
      failureSignals.length > 0 ? { failureSignals } : {};

    if (executorResult.type === 'askClarification') {
      return {
        completionType: 'askClarification',
        clarification: normalizeClarificationForError(
          executorResult.args[0] as AxAgentClarification
        ),
        guidanceLog,
        actionLog,
        functionCalls,
        toolErrors,
        turnCount,
        ...failureSignalsField,
      };
    }

    const nonCtxForResponder = finalizeResponderNonContextValues(
      p,
      nonContextValues,
      nonCtxValues
    );
    const responderResult = await p.responder.forward(p.responderAi ?? ai, {
      nonContextValues: nonCtxForResponder,
      executorResult,
      options: stageOptions(p.responderAi),
    });
    return {
      completionType: 'final',
      output: responderResult as OUT,
      guidanceLog,
      actionLog,
      functionCalls,
      toolErrors,
      turnCount,
      ...failureSignalsField,
    };
  } catch (error) {
    runtimeError = error;
    throw error;
  } finally {
    try {
      if (sharedSession) endPipelineSharedSession(p, sharedSession);
    } finally {
      restore?.();
      scope.finish(runtimeError);
    }
  }
}

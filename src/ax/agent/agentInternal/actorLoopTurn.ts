import type { AxChatLogEntry } from '../../dsp/types.js';
import { AxAIServiceAbortedError } from '../../util/apicall.js';
import {
  computeEffectiveChatBudget,
  getActorModelConsecutiveErrorTurns,
  getActorModelMatchedNamespaces,
  selectActorModelFromPolicy,
} from '../config.js';
import {
  classifyContextPressure,
  emitContextEvent,
  renderContextPressure,
} from '../contextEvents.js';
import { manageContext } from '../contextManager.js';
import { normalizeActorCode } from '../optimize.js';
import {
  formatBubbledActorTurnOutput,
  validateActorTurnCodePolicy,
} from '../runtime.js';
import type { ActorLoopContext } from './actorLoopContext.js';
import {
  appendDiscoveryTurnSummary,
  stripDiscoveryTurnOutput,
} from './discoveryHelpers.js';
import {
  appendGuidanceEntry,
  buildGuidanceActionLogCode,
  renderGuidanceLog,
  snapshotChatLogMessages,
} from './guidanceHelpers.js';
import type { ActorCodeExecutionResult } from './runtimeExecutionHelpers.js';
import { AxAgentClarificationError } from './types.js';

const ACTOR_CODE_POLICY_GUIDANCE =
  'Your previous Javascript Code value did not satisfy the executable-code turn contract. ' +
  'On this turn, set Javascript Code to runnable JavaScript only: use console.log(...) for inspection, ' +
  'await final("...", { ... }) when complete, or await askClarification(...) when blocked. ' +
  'Do not emit plain task:/evidence: labels or prose as the Javascript Code value.';

function buildMultipleCodeBlocksPolicyViolation(
  runtimeCodeFieldTitle: string
): string {
  return `[POLICY] ${runtimeCodeFieldTitle} must contain at most one fenced code block. No code from the previous turn was executed.`;
}

function buildMultipleCodeBlocksPolicyGuidance(
  runtimeCodeFieldTitle: string
): string {
  return (
    `Your previous ${runtimeCodeFieldTitle} value contained multiple fenced code blocks, so none of them were executed. ` +
    `On this turn, put every executable statement in one ${runtimeCodeFieldTitle} value with at most one fence.`
  );
}

function extractRawActorCode(
  chatLog: readonly AxChatLogEntry[],
  runtimeCodeFieldName: string,
  runtimeCodeFieldTitle: string
): string | undefined {
  const messages = chatLog[chatLog.length - 1]?.messages;
  if (!messages) {
    return undefined;
  }

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== 'assistant') {
      continue;
    }

    const content = message.content
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/[^\n]*<\/think>/g, '')
      .trim();

    // Structured responses carry escaped newlines in JSON. Decode the original
    // code field before checking fences; field parsing may already have removed
    // a second block from the parsed value.
    try {
      const parsed: unknown = JSON.parse(content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rawCode = (parsed as Record<string, unknown>)[
          runtimeCodeFieldName
        ];
        if (typeof rawCode === 'string') {
          return rawCode;
        }
      }
    } catch {
      // Text responses use the field-title prefix below.
    }

    const prefix = `${runtimeCodeFieldTitle}:`;
    const prefixIndex = content.indexOf(prefix);
    if (prefixIndex >= 0) {
      return content.slice(prefixIndex + prefix.length).trim();
    }
    return content;
  }

  return undefined;
}

function containsMultipleFencedCodeBlocks(code: string): boolean {
  let insideFence = false;
  let blockCount = 0;

  for (const line of code.split(/\r?\n/)) {
    // Match the same triple-backtick opener shape accepted by
    // normalizeActorCode, including prose before the first fence.
    const fence = line.match(/```([A-Za-z0-9_-]+)?[ \t]*$/);
    if (!fence) {
      continue;
    }

    const hasLanguage = fence[1] !== undefined;
    if (insideFence && !hasLanguage) {
      insideFence = false;
      continue;
    }

    blockCount++;
    if (blockCount > 1) {
      return true;
    }
    insideFence = true;
  }

  return false;
}

export async function runActorTurn(
  ctx: ActorLoopContext,
  entryTurn: number,
  firstTurn: boolean,
  applyInputUpdateCallback: () => Promise<void>
): Promise<'stop' | 'continue'> {
  const {
    s,
    ai,
    rlm,
    runtimeContext,
    inputState,
    completionState,
    guidanceState,
    actionLogEntries,
    actorMergedOptions,
    summaryForwardOptions,
    functionCallRecords,
    explicitActorDebugHideSystemPrompt,
    contextStage,
    contextThreshold,
    mutableState,
    helpers,
  } = ctx;

  const {
    refreshActorInstruction,
    buildActorPromptValues,
    measureActorPromptChars,
    renderActionLogParts,
    resetActorModelErrorState,
    noteActorTurnErrorState,
    syncDiscoveredActorModelNamespaces,
    refreshCheckpointSummary,
  } = helpers;

  const previousTurn = actionLogEntries.at(-1)?.turn ?? 0;
  const functionCallStartIndex = functionCallRecords.length;
  const actorInstruction = refreshActorInstruction();
  await applyInputUpdateCallback();
  inputState.recomputeTurnInputs(true);
  for (const promotion of inputState.drainAutoPromotionEvents()) {
    await emitContextEvent(s.onContextEvent, {
      kind: 'field_auto_promoted',
      stage: contextStage,
      turn: entryTurn,
      ...promotion,
    });
  }
  if (await refreshCheckpointSummary(previousTurn)) {
    resetActorModelErrorState();
  }

  let actionLogParts = renderActionLogParts();
  let summarizedActorLogText = actionLogParts.summary || undefined;
  let actionLogText = actionLogParts.history || '(no actions yet)';
  const guidanceLogText = renderGuidanceLog(guidanceState.entries);
  let inspectMetrics = await measureActorPromptChars(
    actionLogText,
    guidanceLogText,
    mutableState.runtimeStateSummary,
    summarizedActorLogText
  );
  let inspectFixedOverhead =
    inspectMetrics.systemPromptCharacters +
    inspectMetrics.exampleChatContextCharacters;
  let effectiveBudgetChars = computeEffectiveChatBudget(
    runtimeContext.effectiveContextConfig.targetPromptChars,
    inspectFixedOverhead
  );
  const checkpointActive = Boolean(mutableState.checkpointState);
  let pressure = classifyContextPressure({
    mutablePromptChars: inspectMetrics.mutableChatContextCharacters,
    effectiveBudgetChars,
    checkpointActive,
  });
  const pressureHygieneMode =
    runtimeContext.effectiveContextConfig.contextHygiene?.pressureMode;
  const defaultHygieneMode =
    runtimeContext.effectiveContextConfig.contextHygiene?.defaultMode ?? 'none';
  if (
    pressure !== 'ok' &&
    pressureHygieneMode &&
    pressureHygieneMode !== defaultHygieneMode
  ) {
    const pressureParts = renderActionLogParts(pressureHygieneMode);
    const pressureActionLogText = pressureParts.history || '(no actions yet)';
    const pressureSummarizedActorLogText = pressureParts.summary || undefined;
    const pressureMetrics = await measureActorPromptChars(
      pressureActionLogText,
      guidanceLogText,
      mutableState.runtimeStateSummary,
      pressureSummarizedActorLogText
    );
    if (
      pressureMetrics.mutableChatContextCharacters <
      inspectMetrics.mutableChatContextCharacters
    ) {
      actionLogParts = pressureParts;
      actionLogText = pressureActionLogText;
      summarizedActorLogText = pressureSummarizedActorLogText;
      inspectMetrics = pressureMetrics;
      inspectFixedOverhead =
        inspectMetrics.systemPromptCharacters +
        inspectMetrics.exampleChatContextCharacters;
      effectiveBudgetChars = computeEffectiveChatBudget(
        runtimeContext.effectiveContextConfig.targetPromptChars,
        inspectFixedOverhead
      );
      pressure = classifyContextPressure({
        mutablePromptChars: inspectMetrics.mutableChatContextCharacters,
        effectiveBudgetChars,
        checkpointActive,
      });
    }
  }
  const contextPressureText =
    runtimeContext.effectiveContextConfig.preset !== 'full'
      ? renderContextPressure(pressure)
      : undefined;
  for (const compaction of actionLogParts.compactions) {
    await emitContextEvent(s.onContextEvent, {
      kind: 'action_compacted',
      stage: contextStage,
      turn: compaction.turn,
      mode: compaction.mode,
      reason: compaction.reason,
      originalChars: compaction.originalChars,
      renderedChars: compaction.renderedChars,
    });
  }
  await emitContextEvent(s.onContextEvent, {
    kind: 'budget_check',
    stage: contextStage,
    turn: entryTurn,
    pressure,
    mutablePromptChars: inspectMetrics.mutableChatContextCharacters,
    fixedPromptChars: inspectFixedOverhead,
    effectiveBudgetChars,
    targetPromptChars: runtimeContext.effectiveContextConfig.targetPromptChars,
    checkpointActive,
    actionLogEntryCount: actionLogEntries.length,
    guidanceLogEntryCount: guidanceState.entries.length,
  });
  if (
    contextThreshold &&
    inspectMetrics.mutableChatContextCharacters >
      computeEffectiveChatBudget(contextThreshold, inspectFixedOverhead)
  ) {
    actionLogText +=
      '\n\n[HINT: Actor prompt is large. Call `const state = await inspectRuntime()` for a compact snapshot of current variables instead of re-reading old outputs.]';
  }

  let actorCallOptions = actorMergedOptions;
  if (s.executorModelPolicy) {
    syncDiscoveredActorModelNamespaces();
    const selectedModel = selectActorModelFromPolicy(
      s.executorModelPolicy,
      getActorModelConsecutiveErrorTurns(mutableState.actorModelState),
      getActorModelMatchedNamespaces(mutableState.actorModelState)
    );
    actorCallOptions =
      selectedModel !== undefined
        ? {
            ...actorMergedOptions,
            model: selectedModel,
          }
        : actorMergedOptions;
  }

  const debugHideSystemPrompt =
    explicitActorDebugHideSystemPrompt ??
    (!firstTurn &&
      actorInstruction === mutableState.lastDebugLoggedActorInstruction);
  actorCallOptions = {
    ...actorCallOptions,
    debugHideSystemPrompt,
    functions: runtimeContext.getNativeFunctions?.(actorCallOptions),
  };

  const actorTurnCallback = rlm.actorTurnCallback;
  const usageBefore = actorTurnCallback ? s.actorProgram.getUsage().length : 0;

  runtimeContext.beginActorTurn?.();
  const executorResult = await s.actorProgram.forward(
    ai,
    buildActorPromptValues(
      actionLogText,
      guidanceLogText,
      mutableState.runtimeStateSummary,
      summarizedActorLogText,
      contextPressureText
    ),
    actorCallOptions
  );
  if (!debugHideSystemPrompt) {
    mutableState.lastDebugLoggedActorInstruction = actorInstruction;
  }

  // Capture per-turn metadata for the callback.
  const turnUsage = actorTurnCallback
    ? s.actorProgram.getUsage().slice(usageBefore)
    : undefined;
  const turnModel =
    actorCallOptions.model !== undefined
      ? String(actorCallOptions.model)
      : undefined;
  const actorChatLog = s.actorProgram.getChatLog();
  const turnChatLogMessages = actorTurnCallback
    ? snapshotChatLogMessages(actorChatLog)
    : undefined;

  if (firstTurn) {
    mutableState.restoreNotice = undefined;
  }

  const runtimeCodeFieldName = s.runtimeCodeFieldName ?? 'javascriptCode';
  const runtimeCodeFieldTitle = s.runtimeCodeFieldTitle ?? 'Javascript Code';
  let code = executorResult[runtimeCodeFieldName] as string | undefined;
  const trimmedCode = code?.trim();
  // Code-field parsing extracts the first Markdown fence, so inspect the raw
  // response before a later block can disappear from the actor turn.
  const rawResponseCode = extractRawActorCode(
    actorChatLog,
    runtimeCodeFieldName,
    runtimeCodeFieldTitle
  )?.trim();
  const codeBeforeNormalization = rawResponseCode ?? trimmedCode;
  const hasMultipleFencedCodeBlocks =
    typeof codeBeforeNormalization === 'string' &&
    containsMultipleFencedCodeBlocks(codeBeforeNormalization);
  if (hasMultipleFencedCodeBlocks) {
    code = codeBeforeNormalization;
  } else {
    if (!code || !trimmedCode) {
      // Empty executor output cannot confirm completion. Charge this turn
      // and let the model retry within the remaining budget.
      if (contextStage === 'executor') {
        noteActorTurnErrorState(true);
        return 'continue';
      }
      return 'stop';
    }
    code = normalizeActorCode(trimmedCode);
  }
  executorResult[runtimeCodeFieldName] = code;

  const notifyTurn = (output: string, isError: boolean, result?: unknown) =>
    actorTurnCallback?.({
      stage: contextStage,
      turn: entryTurn,
      actionLogEntryCount: actionLogEntries.length,
      guidanceLogEntryCount: guidanceState.entries.length,
      executorResult,
      code,
      result,
      output,
      isError,
      thought:
        typeof executorResult.thought === 'string'
          ? executorResult.thought
          : undefined,
      usage: turnUsage,
      model: turnModel,
      chatLogMessages: turnChatLogMessages,
    });

  const violation = hasMultipleFencedCodeBlocks
    ? buildMultipleCodeBlocksPolicyViolation(runtimeCodeFieldTitle)
    : s.enforceIncrementalConsoleTurns
      ? validateActorTurnCodePolicy(code)?.violation
      : undefined;

  let execution: ActorCodeExecutionResult;
  if (violation) {
    appendGuidanceEntry(guidanceState.entries, {
      turn: entryTurn,
      guidance: hasMultipleFencedCodeBlocks
        ? buildMultipleCodeBlocksPolicyGuidance(runtimeCodeFieldTitle)
        : ACTOR_CODE_POLICY_GUIDANCE,
      triggeredBy: 'runtime policy',
    });
    execution = {
      kind: 'rejected',
      output: violation,
      inventory: 'preserve',
      paused: false,
    };
  } else {
    if (s.inputUpdateCallback)
      await runtimeContext.syncRuntimeInputsToSession();
    try {
      execution = await runtimeContext.executeActorCode(code);
    } catch (err) {
      const isError =
        err instanceof AxAIServiceAbortedError || s.shouldBubbleUserError(err);
      if (
        actorTurnCallback &&
        (err instanceof AxAgentClarificationError || isError)
      ) {
        await notifyTurn(
          formatBubbledActorTurnOutput(
            err instanceof Error ? err : new Error(String(err)),
            runtimeContext.effectiveContextConfig.maxRuntimeChars
          ),
          isError
        );
      }
      throw err;
    }
  }

  const completionPayload = completionState.payload;
  const guidance =
    completionPayload?.type === 'guide_agent' ? completionPayload : undefined;
  if (guidance) {
    appendGuidanceEntry(guidanceState.entries, {
      turn: entryTurn,
      guidance: guidance.guidance,
      ...(guidance.triggeredBy ? { triggeredBy: guidance.triggeredBy } : {}),
    });
  }

  let { output } = execution;
  const discovery = runtimeContext.consumeDiscoveryTurnArtifacts();
  // A reported code error is still output from a live session.
  if (execution.kind === 'success' || execution.kind === 'codeError') {
    output = stripDiscoveryTurnOutput(output, discovery.texts);
    output = appendDiscoveryTurnSummary(output, discovery.summary);
  }
  output = [
    ...(runtimeContext.consumeNativeToolActivity?.() ?? []),
    output,
  ].join('\n');
  const calls = functionCallRecords.slice(functionCallStartIndex);
  if (completionPayload?.type === 'askClarification') {
    // A branch in the saved source can mention a write that never ran.
    // Persist only recorded names and error status, never arguments/results.
    const recorded = calls.map((call) =>
      call.error !== undefined
        ? `${call.qualifiedName} (error)`
        : call.qualifiedName
    );
    const notice = `Paused for clarification. Recorded tool calls this turn: ${recorded.join(', ') || 'none'}. Code in other branches does not confirm a tool ran.`;
    output =
      output && output !== '(no output)' ? `${notice}\n${output}` : notice;
  }

  const isError = execution.kind !== 'success';
  actionLogEntries.push({
    turn: entryTurn,
    code: guidance ? buildGuidanceActionLogCode(guidance) : code,
    output,
    tags: [
      ...(isError ? ['error' as const] : []),
      ...(execution.paused ? ['paused' as const] : []),
    ],
    // Empty means the runtime observed zero calls, including skipped branches.
    _functionCalls: calls,
    ...(completionPayload && !guidance
      ? { stepKind: 'finalize' as const }
      : {}),
  });
  await notifyTurn(violation ?? output, isError, execution.result);
  await manageContext(
    actionLogEntries,
    actionLogEntries.length - 1,
    runtimeContext.effectiveContextConfig,
    ai,
    summaryForwardOptions,
    { stage: contextStage, onContextEvent: s.onContextEvent }
  );
  if (execution.inventory === 'clear')
    mutableState.runtimeStateSummary = undefined;
  if (execution.inventory === 'refresh') {
    mutableState.runtimeStateSummary =
      await runtimeContext.captureRuntimeStateSummary();
  }
  noteActorTurnErrorState(isError);
  if (await refreshCheckpointSummary(entryTurn)) resetActorModelErrorState();

  if (guidance) completionState.payload = undefined;
  return completionState.payload ? 'stop' : 'continue';
}

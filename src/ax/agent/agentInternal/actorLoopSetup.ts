import type { AxPromptMetrics } from '../../ai/promptMetrics.js';
import { createHash } from '../../util/crypto.js';
import {
  computeEffectiveChatBudget,
  resetActorModelErrorTurns,
  updateActorModelErrorTurns,
  updateActorModelMatchedNamespaces,
} from '../config.js';
import { emitContextEvent } from '../contextEvents.js';
import type { ActionLogHygieneMode } from '../contextManager.js';
import {
  buildActionLogParts,
  buildActionLogReplayPlan,
  buildActionLogWithPolicy,
  buildCheckpointSupersessionNotes,
  type CheckpointSummaryState,
  generateCheckpointSummaryAsync,
  getQualifiedCallableUsages,
} from '../contextManager.js';
import type { ActorLoopInputs } from './actorLoopContext.js';
import { renderDiscoveryPromptMarkdown } from './discoveryHelpers.js';
import { renderGuidanceLog } from './guidanceHelpers.js';
import { renderMemoriesPromptMarkdown } from './memoriesHelpers.js';
import { renderRelevanceHintsMarkdown } from './relevanceRanker.js';
import { renderSkillsPromptMarkdown } from './skillsHelpers.js';
import type { AxResolvedContextPolicy } from './types.js';

export function buildActorLoopSetup(deps: ActorLoopInputs) {
  const {
    s,
    ai,
    runtimeContext,
    inputState,
    guidanceState,
    actionLogEntries,
    actorMergedOptions,
    summaryForwardOptions,
    contextStage,
    mutableState,
  } = deps;
  const { actionReplay, stateSummary } = runtimeContext.effectiveContextConfig;
  const delegatedContextSummary = stateSummary.enabled
    ? undefined
    : runtimeContext.bootstrapContextSummary;
  const checkpointReplayMode =
    actionReplay === 'checkpointed' ? 'minimal' : actionReplay;
  const checkpointThresholdReplayMode =
    actionReplay === 'checkpointed' ? 'full' : actionReplay;

  const defaultHygieneMode =
    runtimeContext.effectiveContextConfig.contextHygiene?.defaultMode ?? 'none';
  const pressureHygieneMode =
    runtimeContext.effectiveContextConfig.contextHygiene?.pressureMode;

  const refreshActorInstruction = () => {
    const instruction = s._buildActorInstruction();
    s.actorProgram.setDescription(instruction);
    s.actorProgram.clearInstruction();
    return instruction;
  };

  const buildActorPromptValues = (
    actionLog: string,
    guidanceLog: string | undefined,
    liveRuntimeState?: string,
    summarizedActorLog?: string,
    contextPressure?: string
  ) => {
    const nonContextValues = { ...inputState.getNonContextValues() };
    if (
      typeof s.onMemoriesSearch === 'function' &&
      Array.isArray(nonContextValues.memories)
    ) {
      const memoriesMarkdown = renderMemoriesPromptMarkdown(
        nonContextValues.memories
      );
      if (memoriesMarkdown) {
        nonContextValues.memories = memoriesMarkdown;
      } else {
        delete nonContextValues.memories;
      }
    }
    const values: Record<string, unknown> = {
      ...nonContextValues,
      ...inputState.getActorInlineContextValues(),
      actionLog,
    };
    if (s.stagePolicy?.seesContextMap && s.contextMapText) {
      values.contextMap = s.contextMapText;
    }
    // Both stages surface discovery docs and loaded skills — the distiller
    // discovers to shape extraction, the executor to act. Relevance hints
    // stay executor-only (they rank toward task execution).
    const discoveredToolDocs = renderDiscoveryPromptMarkdown(
      s.currentDiscoveryPromptState
    );
    if (discoveredToolDocs) {
      values.discoveredToolDocs = discoveredToolDocs;
    }
    const loadedSkills = renderSkillsPromptMarkdown(s.currentSkillsPromptState);
    if (loadedSkills) {
      values.loadedSkills = loadedSkills;
    }
    if (s.stagePolicy?.seesRelevanceHints && s.relevanceHintsEnabled) {
      const relevanceHints = renderRelevanceHintsMarkdown(
        s._relevanceHintsForTurn ?? {}
      );
      if (relevanceHints) {
        values.relevanceHints = relevanceHints;
      }
    }
    const contextMetadata = inputState.getContextMetadata();
    if (contextMetadata) {
      values.contextMetadata = contextMetadata;
    }
    if (guidanceLog) {
      values.guidanceLog = guidanceLog;
    }
    if (liveRuntimeState) {
      values.liveRuntimeState = liveRuntimeState;
    }
    if (summarizedActorLog) {
      values.summarizedActorLog = summarizedActorLog;
    }
    if (contextPressure) {
      values.contextPressure = contextPressure;
    }
    return values;
  };

  const measureActorPromptChars = (
    actionLog: string,
    guidanceLog?: string,
    liveRuntimeState?: string,
    summarizedActorLog?: string
  ): Promise<AxPromptMetrics> => {
    refreshActorInstruction();
    return s.actorProgram._measurePromptCharsForInternalUse(
      ai,
      buildActorPromptValues(
        actionLog,
        guidanceLog,
        liveRuntimeState,
        summarizedActorLog
      ),
      actorMergedOptions
    );
  };

  const replayPolicy = (
    mode: AxResolvedContextPolicy['actionReplay'],
    checkpointSummary?: string,
    checkpointTurns?: readonly number[],
    hygieneMode: ActionLogHygieneMode = defaultHygieneMode
  ) => ({
    actionReplay: mode,
    recentFullActions: runtimeContext.effectiveContextConfig.recentFullActions,
    hygieneMode,
    hygieneGraceTurns:
      runtimeContext.effectiveContextConfig.rankPruneGraceTurns,
    restoreNotice: mutableState.restoreNotice,
    delegatedContextSummary,
    checkpointSummary,
    checkpointTurns,
  });

  const renderActionLogWithReplayMode = (
    ...args: Parameters<typeof replayPolicy>
  ) =>
    buildActionLogWithPolicy(actionLogEntries, replayPolicy(...args)) ||
    '(no actions yet)';

  const renderActionLog = () => {
    const cps = mutableState.checkpointState;
    return renderActionLogWithReplayMode(
      actionReplay,
      cps?.summary,
      cps?.turns
    );
  };

  const renderActionLogParts = (hygieneMode?: ActionLogHygieneMode) => {
    const cps = mutableState.checkpointState;
    return buildActionLogParts(
      actionLogEntries,
      replayPolicy(actionReplay, cps?.summary, cps?.turns, hygieneMode)
    );
  };

  const resetActorModelErrorState = () => {
    const current = mutableState.actorModelState;
    if (!s.executorModelPolicy && !current) {
      return;
    }
    mutableState.actorModelState = resetActorModelErrorTurns(current);
  };

  const noteActorTurnErrorState = (isError: boolean) => {
    const current = mutableState.actorModelState;
    if (!s.executorModelPolicy && !current) {
      return;
    }
    mutableState.actorModelState = updateActorModelErrorTurns(current, isError);
  };

  const syncDiscoveredActorModelNamespaces = () => {
    const matchedNamespaces = runtimeContext.getActorModelMatchedNamespaces();
    if (matchedNamespaces.length === 0) {
      return;
    }
    mutableState.actorModelState = updateActorModelMatchedNamespaces(
      mutableState.actorModelState,
      matchedNamespaces
    );
  };

  const refreshCheckpointSummary = async (
    turnForEvent: number
  ): Promise<boolean> => {
    const applyNext = async (
      nextState: CheckpointSummaryState | undefined,
      reason: 'over_budget' | 'under_budget' | 'disabled'
    ) => {
      const current = mutableState.checkpointState;
      const changed =
        (current?.fingerprint ?? null) !== (nextState?.fingerprint ?? null);
      mutableState.checkpointState = nextState;
      if (changed) {
        if (nextState) {
          await emitContextEvent(s.onContextEvent, {
            kind: 'checkpoint_created',
            stage: contextStage,
            turn: turnForEvent,
            coveredTurns: [...nextState.turns],
            summaryChars: nextState.summary.length,
            reason,
          });
        } else if (current) {
          await emitContextEvent(s.onContextEvent, {
            kind: 'checkpoint_cleared',
            stage: contextStage,
            turn: turnForEvent,
            coveredTurns: [...current.turns],
            reason,
          });
        }
      }
      return changed;
    };

    if (!runtimeContext.effectiveContextConfig.checkpoints.enabled) {
      return applyNext(undefined, 'disabled');
    }

    const triggerChars =
      runtimeContext.effectiveContextConfig.checkpoints.triggerChars;
    if (!triggerChars) return applyNext(undefined, 'under_budget');

    const fitsBudget = async (
      mode: AxResolvedContextPolicy['actionReplay'],
      hygiene?: ActionLogHygieneMode
    ) => {
      const metrics = await measureActorPromptChars(
        renderActionLogWithReplayMode(mode, undefined, undefined, hygiene),
        renderGuidanceLog(guidanceState.entries),
        mutableState.runtimeStateSummary
      );
      const overhead =
        metrics.systemPromptCharacters + metrics.exampleChatContextCharacters;
      return (
        metrics.mutableChatContextCharacters <=
        computeEffectiveChatBudget(triggerChars, overhead)
      );
    };
    if (
      (await fitsBudget(checkpointThresholdReplayMode)) ||
      (pressureHygieneMode &&
        pressureHygieneMode !== defaultHygieneMode &&
        (await fitsBudget(actionReplay, pressureHygieneMode)))
    ) {
      return applyNext(undefined, 'under_budget');
    }

    const checkpointReplayPlan = buildActionLogReplayPlan(
      actionLogEntries,
      replayPolicy(checkpointReplayMode)
    );
    const checkpointEntries = checkpointReplayPlan.checkpointEntries;
    if (checkpointEntries.length === 0) {
      return applyNext(undefined, 'under_budget');
    }
    const supersessionNotes = buildCheckpointSupersessionNotes(
      checkpointEntries,
      actionLogEntries
    );

    // The fingerprint is persisted. Hash only replay inputs, never the raw
    // call ledger (which can contain large arguments and unreplayed results).
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          checkpointEntries: checkpointEntries.map((entry) => ({
            turn: entry.turn,
            code: entry.code,
            output: entry.output,
            tags: entry.tags,
            tombstone: entry.tombstone,
            functionCalls: getQualifiedCallableUsages(entry),
            stateDelta: entry.stateDelta,
          })),
          supersessionNotes,
        })
      )
      .digest('hex');

    const current = mutableState.checkpointState;
    if (current?.fingerprint === fingerprint) {
      return false;
    }

    return applyNext(
      {
        fingerprint,
        turns: checkpointEntries.map((entry) => entry.turn),
        summary: await generateCheckpointSummaryAsync(
          ai,
          runtimeContext.effectiveContextConfig.summarizerOptions,
          summaryForwardOptions,
          checkpointEntries,
          {
            allEntries: actionLogEntries,
            supersessionNotes,
          }
        ),
      },
      'over_budget'
    );
  };

  return {
    refreshActorInstruction,
    buildActorPromptValues,
    measureActorPromptChars,
    renderActionLog,
    renderActionLogParts,
    resetActorModelErrorState,
    noteActorTurnErrorState,
    syncDiscoveredActorModelNamespaces,
    refreshCheckpointSummary,
  };
}

import type { AxAIService } from '../../ai/types.js';
import { createHash } from '../../util/crypto.js';
import {
  computeEffectiveChatBudget,
  resetActorModelErrorTurns,
  updateActorModelErrorTurns,
  updateActorModelMatchedNamespaces,
} from '../config.js';
import { emitContextEvent } from '../contextEvents.js';
import type {
  ActionLogEntry,
  ActionLogHygieneMode,
  ActionLogParts,
} from '../contextManager.js';
import {
  buildActionLogParts,
  buildActionLogReplayPlan,
  buildActionLogWithPolicy,
  buildCheckpointSupersessionNotes,
  type CheckpointSummaryState,
  generateCheckpointSummaryAsync,
  getPromptFacingActionLogEntries,
  getQualifiedCallableUsages,
} from '../contextManager.js';
import { resolvePromptLayout } from './appendPrompt.js';
import { renderDiscoveryPromptMarkdown } from './discoveryHelpers.js';
import { renderGuidanceLog } from './guidanceHelpers.js';
import { renderMemoriesPromptMarkdown } from './memoriesHelpers.js';
import { renderRelevanceHintsMarkdown } from './relevanceRanker.js';
import { renderSkillsPromptMarkdown } from './skillsHelpers.js';
import type {
  AxAgentContextStage,
  AxAgentGuidanceState,
  AxAgentStateExecutorModelState,
  AxResolvedContextPolicy,
} from './types.js';

// Keep uncovered actions visible in replay while a group of older turns
// accumulates for the next summary.
const CHECKPOINT_REFRESH_MIN_NEW_TURNS = 4;

export interface ActorLoopSetupDeps {
  s: any;
  ai: AxAIService;
  runtimeContext: any;
  inputState: any;
  guidanceState: AxAgentGuidanceState;
  actionLogEntries: ActionLogEntry[];
  actorMergedOptions: Readonly<Record<string, unknown>>;
  summaryForwardOptions: Readonly<Record<string, unknown>> | undefined;
  delegatedContextSummary: string | undefined;
  checkpointReplayMode: AxResolvedContextPolicy['actionReplay'];
  checkpointThresholdReplayMode: AxResolvedContextPolicy['actionReplay'];
  contextStage: AxAgentContextStage;
  // Mutable refs
  getCheckpointState: () => CheckpointSummaryState | undefined;
  setCheckpointState: (state: CheckpointSummaryState | undefined) => void;
  getActorModelState: () => AxAgentStateExecutorModelState | undefined;
  setActorModelState: (
    state: AxAgentStateExecutorModelState | undefined
  ) => void;
  getRestoreNotice: () => string | undefined;
  getRuntimeStateSummary: () => string | undefined;
}

export interface ActorLoopSetupHelpers {
  refreshActorInstruction: () => string;
  buildActorPromptValues: (
    actionLog: string,
    guidanceLog: string | undefined,
    liveRuntimeState?: string,
    summarizedActorLog?: string,
    contextPressure?: string
  ) => Record<string, unknown>;
  measureActorPromptChars: (
    actionLog: string,
    guidanceLog?: string,
    liveRuntimeState?: string,
    summarizedActorLog?: string
  ) => Promise<any>;
  renderActionLogWithReplayMode: (
    actionReplay: AxResolvedContextPolicy['actionReplay'],
    checkpointSummary?: string,
    checkpointTurns?: readonly number[],
    hygieneMode?: ActionLogHygieneMode
  ) => string;
  renderActionLog: () => string;
  renderActionLogPartsWithReplayMode: (
    actionReplay: AxResolvedContextPolicy['actionReplay'],
    checkpointSummary?: string,
    checkpointTurns?: readonly number[],
    hygieneMode?: ActionLogHygieneMode
  ) => ActionLogParts;
  renderActionLogParts: () => ActionLogParts;
  resetActorModelErrorState: () => void;
  noteActorTurnErrorState: (isError: boolean) => void;
  syncDiscoveredActorModelNamespaces: () => void;
  refreshCheckpointSummary: (turnForEvent: number) => Promise<boolean>;
  getPromptFacingEntries: () => ActionLogEntry[];
}

export function buildActorLoopSetup(
  deps: ActorLoopSetupDeps
): ActorLoopSetupHelpers {
  const {
    s,
    ai,
    runtimeContext,
    inputState,
    guidanceState,
    actionLogEntries,
    actorMergedOptions,
    summaryForwardOptions,
    delegatedContextSummary,
    checkpointReplayMode,
    checkpointThresholdReplayMode,
    contextStage,
    getCheckpointState,
    setCheckpointState,
    getActorModelState,
    setActorModelState,
    getRestoreNotice,
    getRuntimeStateSummary,
  } = deps;

  const appendLayout =
    contextStage === 'executor' &&
    resolvePromptLayout(s.options?.promptLayout) === 'append';
  const getPromptFacingEntries = () =>
    getPromptFacingActionLogEntries(actionLogEntries);
  const compactOlderObservations =
    runtimeContext.effectiveContextConfig.actionReplay === 'checkpointed';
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
  ) => {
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

  const renderActionLogWithReplayMode = (
    actionReplay: AxResolvedContextPolicy['actionReplay'],
    checkpointSummary?: string,
    checkpointTurns?: readonly number[],
    hygieneMode: ActionLogHygieneMode = defaultHygieneMode
  ) =>
    buildActionLogWithPolicy(getPromptFacingEntries(), {
      actionReplay,
      recentFullActions:
        runtimeContext.effectiveContextConfig.recentFullActions,
      hygieneMode,
      compactOlderObservations,
      hygieneGraceTurns:
        runtimeContext.effectiveContextConfig.rankPruneGraceTurns,
      restoreNotice: getRestoreNotice(),
      delegatedContextSummary,
      checkpointSummary,
      checkpointTurns,
    }) || '(no actions yet)';

  const renderActionLog = () => {
    const cps = getCheckpointState();
    return renderActionLogWithReplayMode(
      runtimeContext.effectiveContextConfig.actionReplay,
      cps?.summary,
      cps?.turns
    );
  };

  const renderActionLogPartsWithReplayMode = (
    actionReplay: AxResolvedContextPolicy['actionReplay'],
    checkpointSummary?: string,
    checkpointTurns?: readonly number[],
    hygieneMode: ActionLogHygieneMode = defaultHygieneMode
  ) =>
    buildActionLogParts(getPromptFacingEntries(), {
      actionReplay,
      recentFullActions:
        runtimeContext.effectiveContextConfig.recentFullActions,
      hygieneMode,
      compactOlderObservations,
      hygieneGraceTurns:
        runtimeContext.effectiveContextConfig.rankPruneGraceTurns,
      restoreNotice: getRestoreNotice(),
      delegatedContextSummary,
      checkpointSummary,
      checkpointTurns,
    });

  const renderActionLogParts = () => {
    const cps = getCheckpointState();
    return renderActionLogPartsWithReplayMode(
      runtimeContext.effectiveContextConfig.actionReplay,
      cps?.summary,
      cps?.turns
    );
  };

  const resetActorModelErrorState = () => {
    const current = getActorModelState();
    if (!s.executorModelPolicy && !current) {
      return;
    }
    setActorModelState(resetActorModelErrorTurns(current));
  };

  const noteActorTurnErrorState = (isError: boolean) => {
    const current = getActorModelState();
    if (!s.executorModelPolicy && !current) {
      return;
    }
    setActorModelState(updateActorModelErrorTurns(current, isError));
  };

  const syncDiscoveredActorModelNamespaces = () => {
    const matchedNamespaces = runtimeContext.getActorModelMatchedNamespaces();
    if (matchedNamespaces.length === 0) {
      return;
    }
    setActorModelState(
      updateActorModelMatchedNamespaces(getActorModelState(), matchedNamespaces)
    );
  };

  const refreshCheckpointSummary = async (
    turnForEvent: number
  ): Promise<boolean> => {
    const applyNext = async (
      nextState: CheckpointSummaryState | undefined,
      reason: 'over_budget' | 'under_budget' | 'disabled'
    ) => {
      const current = getCheckpointState();
      const changed =
        (current?.fingerprint ?? null) !== (nextState?.fingerprint ?? null);
      setCheckpointState(nextState);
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

    // The append layout never shows a checkpoint summary to the executor,
    // so it makes none.
    if (
      !runtimeContext.effectiveContextConfig.checkpoints.enabled ||
      appendLayout
    ) {
      return applyNext(undefined, 'disabled');
    }

    const triggerChars =
      runtimeContext.effectiveContextConfig.checkpoints.triggerChars;
    if (!triggerChars) {
      return applyNext(undefined, 'under_budget');
    }
    const current = getCheckpointState();
    const checkpoint = compactOlderObservations ? current : undefined;
    const thresholdReplay = compactOlderObservations
      ? runtimeContext.effectiveContextConfig.actionReplay
      : checkpointThresholdReplayMode;
    const guidance = renderGuidanceLog(guidanceState.entries);
    const stateSummary = getRuntimeStateSummary();
    const exceedsCheckpointBudget = async (
      replay: AxResolvedContextPolicy['actionReplay'],
      hygiene: ActionLogHygieneMode
    ) => {
      const parts = compactOlderObservations
        ? renderActionLogPartsWithReplayMode(
            replay,
            checkpoint?.summary,
            checkpoint?.turns,
            hygiene
          )
        : undefined;
      const history = parts
        ? parts.history || '(no actions yet)'
        : renderActionLogWithReplayMode(replay, undefined, undefined, hygiene);
      const metrics = await measureActorPromptChars(
        history,
        guidance,
        stateSummary,
        parts?.summary || undefined
      );
      const fixedOverhead =
        metrics.systemPromptCharacters + metrics.exampleChatContextCharacters;
      return (
        metrics.mutableChatContextCharacters >
        computeEffectiveChatBudget(triggerChars, fixedOverhead)
      );
    };
    const overBudget = await exceedsCheckpointBudget(
      thresholdReplay,
      defaultHygieneMode
    );
    const canReducePressure =
      pressureHygieneMode && pressureHygieneMode !== defaultHygieneMode;
    if (
      !overBudget ||
      (canReducePressure &&
        !(await exceedsCheckpointBudget(
          runtimeContext.effectiveContextConfig.actionReplay,
          pressureHygieneMode
        )))
    ) {
      return checkpoint ? false : applyNext(undefined, 'under_budget');
    }

    const checkpointReplayPlan = buildActionLogReplayPlan(actionLogEntries, {
      actionReplay: checkpointReplayMode,
      recentFullActions:
        runtimeContext.effectiveContextConfig.recentFullActions,
      hygieneMode: defaultHygieneMode,
      compactOlderObservations,
      hygieneGraceTurns:
        runtimeContext.effectiveContextConfig.rankPruneGraceTurns,
    });
    const checkpointEntries = checkpointReplayPlan.checkpointEntries;
    if (checkpointEntries.length === 0) {
      return applyNext(undefined, 'under_budget');
    }
    if (checkpoint) {
      const coveredTurns = new Set(checkpoint.turns);
      const newTurns = checkpointEntries.filter(
        ({ turn }) => !coveredTurns.has(turn)
      ).length;
      if (
        checkpointEntries.length - newTurns === coveredTurns.size &&
        newTurns < CHECKPOINT_REFRESH_MIN_NEW_TURNS
      ) {
        return false;
      }
    }
    const supersessionNotes = buildCheckpointSupersessionNotes(
      checkpointEntries,
      actionLogEntries
    );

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
    renderActionLogWithReplayMode,
    renderActionLog,
    renderActionLogPartsWithReplayMode,
    renderActionLogParts,
    resetActorModelErrorState,
    noteActorTurnErrorState,
    syncDiscoveredActorModelNamespaces,
    refreshCheckpointSummary,
    getPromptFacingEntries,
  };
}

import type { AxAIService } from '../../ai/types.js';
import type { AxGen } from '../../dsp/generate.js';
import type {
  AxGenIn,
  AxGenOut,
  AxProgramForwardOptions,
} from '../../dsp/types.js';
import type {
  ActionLogEntry,
  CheckpointSummaryState,
} from '../contextManager.js';
import type { AxRLMConfig } from '../rlm.js';
import type { buildActorLoopSetup } from './actorLoopSetup.js';
import type { AxRelevanceHints } from './relevanceRanker.js';
import type { AxAgentStagePolicy } from './stagePolicy.js';
import type {
  AxAgentContextStage,
  AxAgentEvalFunctionCall,
  AxAgentGuidanceState,
  AxAgentInputUpdateCallback,
  AxAgentMemoriesSearchFn,
  AxAgentOnContextEvent,
  AxAgentRuntimeCompletionState,
  AxAgentRuntimeExecutionContext,
  AxAgentRuntimeInputState,
  AxAgentStateExecutorModelState,
  AxAgentUsedMemory,
  AxAgentUsedSkill,
  AxMutableDiscoveryPromptState,
  AxMutableSkillsPromptState,
  AxResolvedExecutorModelPolicy,
} from './types.js';

export interface MutableActorLoopState {
  checkpointState: CheckpointSummaryState | undefined;
  actorModelState: AxAgentStateExecutorModelState | undefined;
  restoreNotice: string | undefined;
  runtimeStateSummary: string | undefined;
  lastDebugLoggedActorInstruction: string | undefined;
  actorFieldValues: Record<string, unknown>;
  usedMemories: AxAgentUsedMemory[];
  usedSkills: AxAgentUsedSkill[];
}

export interface ActorLoopInputs {
  s: {
    actorProgram: AxGen<Record<string, unknown>, AxGenOut>;
    _buildActorInstruction: () => string;
    stagePolicy: AxAgentStagePolicy;
    contextMapText?: string;
    onMemoriesSearch?: AxAgentMemoriesSearchFn;
    currentDiscoveryPromptState: AxMutableDiscoveryPromptState;
    currentSkillsPromptState: AxMutableSkillsPromptState;
    relevanceHintsEnabled: boolean;
    _relevanceHintsForTurn?: AxRelevanceHints;
    executorModelPolicy?: AxResolvedExecutorModelPolicy;
    onContextEvent?: AxAgentOnContextEvent;
    runtimeCodeFieldName?: string;
    runtimeCodeFieldTitle?: string;
    enforceIncrementalConsoleTurns: boolean;
    inputUpdateCallback?: AxAgentInputUpdateCallback<AxGenIn>;
    shouldBubbleUserError: (error: unknown) => boolean;
  };
  ai: AxAIService;
  rlm: AxRLMConfig;
  runtimeContext: AxAgentRuntimeExecutionContext;
  inputState: AxAgentRuntimeInputState;
  completionState: AxAgentRuntimeCompletionState;
  guidanceState: AxAgentGuidanceState;
  actionLogEntries: ActionLogEntry[];
  actorMergedOptions: AxProgramForwardOptions<string>;
  summaryForwardOptions: Omit<AxProgramForwardOptions<string>, 'functions'>;
  functionCallRecords: readonly AxAgentEvalFunctionCall[];
  explicitActorDebugHideSystemPrompt: boolean | undefined;
  contextStage: AxAgentContextStage;
  contextThreshold: number | undefined;
  mutableState: MutableActorLoopState;
}

export interface ActorLoopContext extends ActorLoopInputs {
  helpers: ReturnType<typeof buildActorLoopSetup>;
}

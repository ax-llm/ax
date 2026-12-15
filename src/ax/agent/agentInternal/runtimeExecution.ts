import type { AxAIService } from '../../ai/types.js';
import { f } from '../../dsp/sig.js';
import type { AxProgramForwardOptions } from '../../dsp/types.js';
import {
  AxAgentProtocolCompletionSignal,
  type createCompletionBindings,
} from '../completion.js';
import {
  DEFAULT_RLM_BATCH_CONCURRENCY,
  DEFAULT_RLM_MAX_EVIDENCE_CHARS,
  DEFAULT_RLM_MAX_LLM_CALLS,
  resolveContextPolicy,
} from '../config.js';
import type { ActionLogEntry } from '../contextManager.js';
import { serializeForEval } from '../optimize.js';
import { buildBootstrapRuntimeGlobals } from '../runtime.js';
import { computeDynamicRuntimeChars } from '../truncate.js';
import { createContextSelector } from './contextSelection.js';
import type { AxAgentUsedMemory } from './memoriesTypes.js';
import { buildExecutionHelpers } from './runtimeExecutionHelpers.js';
import { buildLlmQueryBindings } from './runtimeExecutionLlmQuery.js';
import { buildRunNoteBindings } from './runtimeExecutionNotes.js';
import { buildSessionLifecycle } from './runtimeExecutionSession.js';
import { wrapFunction } from './runtimeGlobals.js';
import {
  AX_SHARED_EVIDENCE_GLOBAL,
  type AxAgentSharedRuntimeSession,
  isSharedEvidenceDescriptor,
  measureEvidenceChars,
} from './sharedSession.js';
import type { AxAgentUsedSkill } from './skillsTypes.js';
import { type AxAgentStagePolicy, resolveStagePolicy } from './stagePolicy.js';
import { TurnObservations } from './turnObservations.js';
import type {
  AxAgentFunctionCallRecorder,
  AxAgentGuidanceState,
  AxAgentRecursionOptions,
  AxAgentRuntimeCompletionState,
  AxAgentRuntimeExecutionContext,
  AxAgentRuntimeInputState,
  AxLlmQueryBudgetState,
} from './types.js';

export {
  createRuntimeInputState,
  ensureLlmQueryBudgetState,
} from './runtimeInputState.js';

/**
 * Composition root for a single actor run's execution context. Wires the
 * per-run pieces together and returns the context the actor loop drives:
 *
 * - config resolution (context policy, runtime-char + evidence budgets)
 * - `llmQuery` bindings ({@link buildLlmQueryBindings})
 * - discovery/skills/memories note callbacks ({@link buildRunNoteBindings})
 * - tool globals, reserved names, and input aliases
 * - the session lifecycle — creation or shared-phase adoption, input sync,
 *   state restore/export, close ({@link buildSessionLifecycle})
 * - code execution helpers ({@link buildExecutionHelpers})
 */
export function createRuntimeExecutionContext(
  self: any,
  {
    ai,
    inputState,
    options,
    effectiveAbortSignal,
    debug,
    completionState,
    guidanceState,
    completionBindings,
    actionLogEntries,
    functionCallRecorder,
    onFunctionCall,
    onUsedMemories,
    onUsedSkills,
  }: Readonly<{
    ai?: AxAIService;
    inputState: AxAgentRuntimeInputState;
    options?: Readonly<
      Partial<Omit<AxProgramForwardOptions<string>, 'functions'>>
    >;
    effectiveAbortSignal?: AbortSignal;
    debug: boolean;
    completionState: AxAgentRuntimeCompletionState;
    guidanceState: AxAgentGuidanceState;
    completionBindings: ReturnType<typeof createCompletionBindings>;
    actionLogEntries?: ActionLogEntry[];
    functionCallRecorder?: AxAgentFunctionCallRecorder;
    onFunctionCall?: import('./types.js').AxAgentOnFunctionCall;
    onUsedMemories?: (usedMemories: readonly AxAgentUsedMemory[]) => void;
    onUsedSkills?: (usedSkills: readonly AxAgentUsedSkill[]) => void;
  }>
): AxAgentRuntimeExecutionContext {
  const s = self as any;
  const observations = new TurnObservations();
  const guard =
    <TArgs extends unknown[], TResult>(
      callback: (...args: TArgs) => TResult,
      currentHandler?: string
    ) =>
    (...args: TArgs): TResult => {
      observations.assertCanAct(currentHandler);
      return callback(...args);
    };
  const guardedCompletionBindings: typeof completionBindings = {
    ...completionBindings,
    finalFunction: guard(completionBindings.finalFunction),
    respondFunction: guard(completionBindings.respondFunction),
    askClarificationFunction: guard(
      completionBindings.askClarificationFunction
    ),
    protocolForTrigger: (name) => {
      const protocol = completionBindings.protocolForTrigger(name);
      const generation = observations.captureGeneration();
      // Host-authored controls are trusted outcomes of an authorized tool call.
      // They remain available inside a batch, and concurrent handlers cannot
      // overwrite the first accepted completion or guidance payload.
      const trusted =
        <TArgs extends unknown[]>(callback: (...args: TArgs) => never) =>
        (...args: TArgs): never => {
          if (generation !== observations.captureGeneration()) {
            throw new Error(
              'Host control belongs to a completed runtime execution'
            );
          }
          if (completionState.payload) {
            throw new AxAgentProtocolCompletionSignal(
              completionState.payload.type
            );
          }
          return callback(...args);
        };
      return {
        ...protocol,
        final: trusted(protocol.final),
        askClarification: trusted(protocol.askClarification),
        guideAgent: trusted(protocol.guideAgent),
      };
    },
  };
  const rlm = s.rlmConfig;
  const runtime = s.runtime;
  // Pipeline-owned shared runtime session (set per-forward by pipelineForward).
  // In shared mode the distiller phase creates the session and the executor
  // phase adopts it; neither run closes it.
  const sharedSession = s._sharedSession as
    | AxAgentSharedRuntimeSession
    | undefined;
  const sharedActive = Boolean(sharedSession?.isShared);
  const stagePolicy: AxAgentStagePolicy =
    s.stagePolicy ?? resolveStagePolicy(s.options?.stageVariant);
  const maxSubAgentCalls = rlm.maxSubAgentCalls ?? DEFAULT_RLM_MAX_LLM_CALLS;
  const maxBatchedLlmQueryConcurrency = Math.max(
    1,
    rlm.maxBatchedLlmQueryConcurrency ?? DEFAULT_RLM_BATCH_CONCURRENCY
  );
  const effectiveContextConfig = resolveContextPolicy(
    rlm.contextPolicy,
    rlm.summarizerOptions,
    rlm.maxRuntimeChars
  );
  const baseMaxRuntimeChars = effectiveContextConfig.maxRuntimeChars;
  const getMaxRuntimeChars = (): number =>
    effectiveContextConfig.preset === 'full'
      ? baseMaxRuntimeChars
      : computeDynamicRuntimeChars(
          actionLogEntries ?? [],
          effectiveContextConfig.targetPromptChars,
          baseMaxRuntimeChars
        );
  const llmQueryBudgetState: AxLlmQueryBudgetState = s.llmQueryBudgetState ?? {
    global: { used: 0 },
    globalMax: maxSubAgentCalls,
    localUsed: 0,
    localMax: maxSubAgentCalls, // fallback uses globalMax (root behavior)
  };
  const llmCallWarnThreshold = Math.floor(llmQueryBudgetState.localMax * 0.8);

  // Budget the one place evidence still materializes across the host
  // boundary. In-worker evidence descriptors (shared mode) are exempt; real
  // evidence objects (executor final, or distiller final in fallback mode)
  // must fit so the responder prompt stays bounded. Violations throw in-turn
  // so the actor can narrow and retry.
  const maxEvidenceChars =
    rlm.maxEvidenceChars ?? DEFAULT_RLM_MAX_EVIDENCE_CHARS;
  const guardedFinalFunction = (...args: unknown[]): never => {
    observations.assertCanAct();
    if (
      args.length === 2 &&
      args[1] !== null &&
      typeof args[1] === 'object' &&
      !(
        stagePolicy.createsSharedSession &&
        isSharedEvidenceDescriptor(sharedSession, args[1])
      )
    ) {
      const evidenceChars = measureEvidenceChars(args[1]);
      if (evidenceChars > maxEvidenceChars) {
        throw new Error(
          `final() evidence is too large (~${evidenceChars} chars; limit ${maxEvidenceChars}). ` +
            'Narrow the evidence to only the fields the next stage needs — filter, slice, and drop bulky raw values — then call final() again.'
        );
      }
    }
    return completionBindings.finalFunction(...args);
  };

  // `respond` evidence always materializes into the responder prompt (there
  // is no downstream runtime to hold it by reference), so every 2-arg call
  // is budgeted — including in shared mode, where `final` evidence would
  // have stayed in-worker.
  const guardedRespondFunction = (...args: unknown[]): never => {
    if (args.length === 2 && args[1] !== null && typeof args[1] === 'object') {
      const evidenceChars = measureEvidenceChars(args[1]);
      if (evidenceChars > maxEvidenceChars) {
        throw new Error(
          `respond() evidence is too large (~${evidenceChars} chars; limit ${maxEvidenceChars}). ` +
            'Narrow the evidence to only the fields the answer needs — filter, slice, and drop bulky raw values — then call respond() again.'
        );
      }
    }
    return guardedCompletionBindings.respondFunction(...args);
  };

  // Direct-respond binding by stage: the distiller gets the real completion;
  // the executor gets a throwing stub so that in shared mode the executor
  // phase patches over the distiller's binding instead of leaving a stale
  // closure live in the worker. Feature off ⇒ no binding at all (a stray
  // `respond()` is an in-turn ReferenceError the actor recovers from).
  const directRespondEnabled = s.directRespondEnabled === true;
  const respondBinding: ((...args: unknown[]) => never) | undefined =
    !directRespondEnabled
      ? undefined
      : stagePolicy.variant === 'distiller'
        ? guardedRespondFunction
        : (..._args: unknown[]): never => {
            throw new Error(
              'respond() is only available in the context (distiller) phase. ' +
                'Use final(task, evidence) to hand results to the responder.'
            );
          };

  const recursionForwardOptions: AxAgentRecursionOptions =
    s.recursionForwardOptions ?? {};
  const {
    description: ___,
    mem: ____,
    sessionId: _____,
    ...parentForwardOptions
  } = options ?? {};
  const simpleChildSignature = f()
    .input('task', f.string('Task for recursive analysis'))
    .input(
      'context',
      f.json('Optional context for the recursive task').optional()
    )
    .output('answer', f.string('Answer from recursive analysis'))
    .build();

  const { llmQuery } = buildLlmQueryBindings({
    self: s,
    ai,
    debug,
    effectiveAbortSignal,
    llmQueryBudgetState,
    maxBatchedLlmQueryConcurrency,
    recursionForwardOptions,
    parentForwardOptions,
    simpleChildSignature,
    llmCallWarnThreshold,
    getMaxRuntimeChars,
  });

  const notes = buildRunNoteBindings({
    s,
    inputState,
    stageVariant: stagePolicy.variant,
    onUsedMemories,
    onUsedSkills,
  });

  s._activeMCPExecutionContext = options?._mcpExecutionContext;
  s._activeEventContext = options?.eventContext;

  const selection =
    sharedSession?.decisionOptions ?? s.options?.decisionOptions;
  const catalog =
    selection && selection.mode !== 'rank'
      ? { functions: new Map(), modules: new Map() }
      : undefined;
  const toolGlobals = s.buildRuntimeGlobals(
    effectiveAbortSignal,
    ai,
    guardedCompletionBindings.protocolForTrigger,
    functionCallRecorder,
    notes.noteDiscoveredActorModelNamespaces,
    notes.noteDiscoveredModules,
    notes.noteDiscoveredFunctions,
    notes.noteLoadedSkills,
    notes.noteLoadedMemories,
    notes.noteUsed,
    onFunctionCall ?? s.onFunctionCall,
    notes.getCurrentMemories,
    options,
    observations,
    catalog
  );
  const contextSelector = catalog
    ? createContextSelector({
        s,
        catalog,
        notes,
        inputState,
        sharedSession,
        budget: llmQueryBudgetState,
        config: effectiveContextConfig,
        options: parentForwardOptions,
        signal: effectiveAbortSignal,
        stage: stagePolicy.variant,
      })
    : undefined;
  const nativeNames = new Set<string>();
  const nativeActivity: string[] = [];
  const nativeBindings = (
    s.agentFunctions as import('../../ai/types.js').AxFunction[]
  )
    .filter((fn) => fn.execution === 'background')
    .map((fn) => {
      const namespace = fn.namespace ?? 'utils';
      const qualified = `${namespace}.${fn.name}`;
      const binding = toolGlobals[namespace]?.[fn.name] as
        | ((args: unknown) => Promise<unknown>)
        | undefined;
      if (binding)
        toolGlobals[namespace][fn.name] = (...args: unknown[]) => {
          if (nativeNames.has(qualified))
            throw new Error(
              `${qualified} is a native background tool. Use its model tool result; do not invoke it again in code.`
            );
          return binding(...(args as [unknown]));
        };
      // Native tool results already return to the model through AxGen's tool
      // loop. Only calls from generated code need the actor observation gate.
      const nativeBinding = binding
        ? wrapFunction(
            fn,
            effectiveAbortSignal,
            ai,
            guardedCompletionBindings.protocolForTrigger,
            qualified,
            functionCallRecorder,
            (fn as any)._kind ?? 'external',
            onFunctionCall ?? s.onFunctionCall,
            s._activeEventContext,
            { ...options, _mcpExecutionContext: s._activeMCPExecutionContext }
          )
        : undefined;
      return { fn, qualified, binding: nativeBinding };
    });
  const getNativeFunctions = (
    callOptions: import('../../dsp/types.js').AxProgramForwardOptions<string>
  ) => {
    nativeNames.clear();
    if (
      !ai?.openChatSession ||
      !ai.getFeatures(callOptions.model).asyncTools ||
      (callOptions.asyncMode ?? ai.getOptions().asyncMode) === 'off' ||
      callOptions.functionCallMode === 'prompt' ||
      !stagePolicy.executesTools
    )
      return [];
    return nativeBindings
      .filter(
        ({ fn, qualified, binding }) =>
          binding &&
          (!s.functionDiscoveryEnabled ||
            (fn as any)._alwaysInclude ||
            s.currentDiscoveryPromptState?.functions.has(qualified) ||
            s.currentDiscoveryPromptState?.modules.has(fn.namespace ?? 'utils'))
      )
      .map(({ fn, qualified, binding }) => {
        nativeNames.add(qualified);
        return {
          ...fn,
          name: qualified.replace(/[^a-zA-Z0-9_-]/g, '_'),
          description: `${fn.description} Execute through this native tool. Do not call ${qualified} from actor code.`,
          func: async (args: unknown) => {
            try {
              const result = await binding!(args);
              nativeActivity.push(
                `[Native tool ${qualified}] ${(JSON.stringify(serializeForEval(result)) ?? 'done').slice(0, getMaxRuntimeChars())}`
              );
              return result;
            } catch (error) {
              nativeActivity.push(
                `[Native tool ${qualified} failed] ${String(error).slice(0, getMaxRuntimeChars())}`
              );
              throw error;
            }
          },
        };
      });
  };

  const agentFunctionNamespaces: string[] = [
    ...new Set(
      (s.agentFunctions as readonly { namespace?: string }[]).map(
        (f) => f.namespace ?? 'utils'
      )
    ),
  ];
  const runtimeInputs = { ...inputState.currentInputs };
  // Fallback mode (non-JS runtime): the distiller's evidence crossed the host
  // and is delivered as a runtime-only input value plus a bare alias — never
  // as prompt text. Shared mode never takes this path (the evidence object
  // stays inside the worker and is promoted at the phase boundary).
  const fallbackEvidence =
    sharedSession &&
    !sharedSession.isShared &&
    stagePolicy.receivesFallbackEvidence &&
    sharedSession.fallbackEvidence !== undefined
      ? sharedSession.fallbackEvidence
      : undefined;
  if (fallbackEvidence !== undefined) {
    runtimeInputs[AX_SHARED_EVIDENCE_GLOBAL] = fallbackEvidence;
  }
  const reservedTopLevelNames = new Set<string>([
    'inputs',
    'llmQuery',
    'final',
    'askClarification',
    ...(directRespondEnabled ? ['respond'] : []),
    ...(s.agentStatusCallback ? ['reportSuccess', 'reportFailure'] : []),
    ...agentFunctionNamespaces,
    ...(effectiveContextConfig.stateInspection.enabled
      ? ['inspectRuntime']
      : []),
    ...Object.keys(toolGlobals),
  ]);
  const runtimeAliasKeys = [
    ...new Set([
      ...Object.keys(runtimeInputs),
      ...inputState.signatureInputFieldNames,
    ]),
  ].filter((key) => !reservedTopLevelNames.has(key));
  const runtimeTopLevelInputAliases: Record<string, unknown> = {};
  for (const key of runtimeAliasKeys) {
    runtimeTopLevelInputAliases[key] = runtimeInputs[key];
  }

  const refreshRuntimeBindings = () => {
    for (const key of Object.keys(runtimeInputs)) {
      delete runtimeInputs[key];
    }
    for (const [key, value] of Object.entries(inputState.currentInputs)) {
      runtimeInputs[key] = value;
    }
    if (fallbackEvidence !== undefined) {
      runtimeInputs[AX_SHARED_EVIDENCE_GLOBAL] = fallbackEvidence;
    }

    for (const key of runtimeAliasKeys) {
      runtimeTopLevelInputAliases[key] =
        key === AX_SHARED_EVIDENCE_GLOBAL && fallbackEvidence !== undefined
          ? fallbackEvidence
          : inputState.currentInputs[key];
    }
  };

  const protectedRuntimeNames = [...reservedTopLevelNames];
  // The executor phase of a shared session also excludes phase-1 system and
  // input-alias names so inherited context aliases don't render as user
  // variables. Distiller-created variables (including the evidence global)
  // stay visible — they ARE the inherited workspace.
  const inspectReservedNames = [
    ...new Set([
      ...reservedTopLevelNames,
      ...runtimeAliasKeys,
      ...(sharedActive && stagePolicy.inheritsPhase1ReservedNames
        ? (sharedSession?.phase1ReservedNames ?? [])
        : []),
    ]),
  ];
  const bootstrapReservedNames = new Set(inspectReservedNames);
  const bootstrapContext = s.runtimeBootstrapContext;
  s.runtimeBootstrapContext = undefined;
  const bootstrapGlobals = buildBootstrapRuntimeGlobals(
    bootstrapContext,
    bootstrapReservedNames
  );
  const bootstrapGlobalNames = new Set(Object.keys(bootstrapGlobals));
  const runtimeActionLogEntries = actionLogEntries ?? [];

  const lifecycle = buildSessionLifecycle({
    s,
    runtime,
    stagePolicy,
    sharedSession,
    sharedActive,
    effectiveAbortSignal,
    effectiveContextConfig,
    baseMaxRuntimeChars,
    getMaxRuntimeChars,
    llmQueryBudgetState,
    completionState,
    guidanceState,
    completionBindings: guardedCompletionBindings,
    guardedFinalFunction,
    respondBinding,
    llmQuery: guard(llmQuery),
    toolGlobals,
    runtimeInputs,
    runtimeTopLevelInputAliases,
    refreshRuntimeBindings,
    inspectReservedNames,
    bootstrapGlobals,
    bootstrapGlobalNames,
    runtimeActionLogEntries,
  });

  const { executeActorCode, executeTestCode, dispose } = buildExecutionHelpers({
    shouldBubbleUserError: (error) => s.shouldBubbleUserError(error),
    sessionRef: lifecycle.sessionRef,
    effectiveAbortSignal,
    protectedRuntimeNames,
    inspectReservedNames: [...inspectReservedNames, AX_SHARED_EVIDENCE_GLOBAL],
    completionState,
    getMaxRuntimeChars,
    waitForCompletionSignal: lifecycle.waitForCompletionSignal,
    detectCompletionSignalCalls: s.isJavaScriptRuntime !== false,
    createSession: lifecycle.createSession,
    observations,
  });

  return {
    contextSelector,
    beginActorTurn: () => observations.reset(),
    getNativeFunctions,
    consumeNativeToolActivity: () => nativeActivity.splice(0),
    effectiveContextConfig,
    bootstrapContextSummary: lifecycle.bootstrapContextSummary,
    applyBootstrapRuntimeContext: lifecycle.applyBootstrapRuntimeContext,
    captureRuntimeStateSummary: lifecycle.captureRuntimeStateSummary,
    consumeDiscoveryTurnArtifacts: notes.consumeDiscoveryTurnArtifacts,
    getActorModelMatchedNamespaces: notes.getDiscoveredActorModelNamespaces,
    exportRuntimeState: lifecycle.exportRuntimeState,
    restoreRuntimeState: lifecycle.restoreRuntimeState,
    syncRuntimeInputsToSession: lifecycle.syncRuntimeInputsToSession,
    executeActorCode,
    executeTestCode,
    prepareSharedSession: lifecycle.prepareSharedSession,
    close: () => {
      dispose();
      lifecycle.close();
    },
  };
}

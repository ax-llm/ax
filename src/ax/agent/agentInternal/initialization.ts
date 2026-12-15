import { AxGen, withoutRunScopedOptions } from '../../dsp/generate.js';
import type { AxTunable, AxUsable } from '../../dsp/types.js';
import { AxJSRuntime } from '../../funcs/jsRuntime.js';
import {
  DEFAULT_CONTEXT_FIELD_PROMPT_MAX_CHARS,
  RELEVANCE_RANKING_DEFAULT,
  resolveAutoUpgrade,
  resolveDirectResponse,
  resolveExecutorModelPolicy,
} from '../config.js';
import { getRuntimeLanguageInfo } from '../rlm.js';
import {
  DISCOVERY_DISCOVER_NAME,
  normalizeContextFields,
  shouldEnforceIncrementalConsoleTurns,
} from '../runtime.js';
import {
  estimateInlineFunctionDocChars,
  normalizeAgentFunctionCollection,
  toCamelCase,
} from '../runtimeDiscovery.js';
import { createCatalogMemoriesSearch } from './memoriesHelpers.js';
import {
  createCatalogSkillsSearch,
  createMutableSkillsPromptState,
  ingestSkillResults,
  normalizeCatalogSkills,
} from './skillsHelpers.js';
import { resolveStagePolicy } from './stagePolicy.js';

export function initializeAgentInternal(
  self: any,
  init: any,
  options: any
): void {
  const s = self as any;
  const { ai, judgeAI, agentIdentity, signature } = init;

  // Resolve the stage's behavioral policy once; every stage-conditional in
  // the agent internals reads named capabilities from this object.
  s.stagePolicy = resolveStagePolicy(options.stageVariant);

  const {
    debug,
    contextFields = [],
    runtime,
    maxSubAgentCalls,
    maxBatchedLlmQueryConcurrency,
    maxTurns,
    maxRuntimeChars,
    maxEvidenceChars,
    contextPolicy,
    summarizerOptions,
    actorTurnCallback,
    agentStatusCallback,
    mode,
    executorModelPolicy,
    recursionOptions,
    executorOptions,
    responderOptions,
    judgeOptions,
    inputUpdateCallback,
    bubbleErrors,
    onFunctionCall,
    onContextEvent,
    contextMapText,
  } = options;

  s.ai = ai;
  s.judgeAI = judgeAI;
  s.agentIdentity = agentIdentity ? { ...agentIdentity } : undefined;
  s.autoUpgrade = resolveAutoUpgrade(options.autoUpgrade);
  s.functionDiscoveryEnabled = options.functionDiscovery ?? false;
  // Advisory relevance ranker. Each domain lights up only when its
  // prerequisite is met: modules need discovery; skills/memories need their
  // catalogs (later phases OR into `relevanceHintsEnabled`).
  const relevanceRankingOpt = options.relevanceRanking;
  const relevanceRankingChoice =
    relevanceRankingOpt === undefined
      ? RELEVANCE_RANKING_DEFAULT
      : relevanceRankingOpt !== false;
  s._relevanceRankingChoice = relevanceRankingChoice;
  s.relevanceRankingOptions =
    typeof relevanceRankingOpt === 'object' && relevanceRankingOpt !== null
      ? relevanceRankingOpt
      : {};
  s.moduleHintEnabled = s.functionDiscoveryEnabled && relevanceRankingChoice;
  // Skills: a static catalog backs discover({skills}) with a built-in local
  // search when the host provides no callback; the host callback always wins.
  const skillsCatalog = Array.isArray(options.skillsCatalog)
    ? normalizeCatalogSkills(options.skillsCatalog)
    : undefined;
  s.skillsCatalog = skillsCatalog;
  s.onSkillsSearch =
    options.onSkillsSearch ??
    (skillsCatalog && skillsCatalog.length > 0
      ? createCatalogSkillsSearch(skillsCatalog)
      : undefined);
  s.skillsHintEnabled =
    relevanceRankingChoice &&
    Array.isArray(skillsCatalog) &&
    skillsCatalog.length > 0;
  s.onLoadedSkills = options.onLoadedSkills;
  s.onUsedSkills = options.onUsedSkills;
  // Memories: a static catalog backs recall(...) with a built-in local search
  // when the host provides no callback; the host callback always wins.
  // Entries recall() can never load (no string id, or no string content) are
  // dropped up front, as the AxIR ports do; the relevance ranker would
  // otherwise fail on them when the executor stage starts.
  const memoriesCatalog = Array.isArray(options.memoriesCatalog)
    ? options.memoriesCatalog.filter(isLoadableCatalogMemory)
    : undefined;
  s.memoriesCatalog = memoriesCatalog;
  s.onMemoriesSearch =
    options.onMemoriesSearch ??
    (memoriesCatalog && memoriesCatalog.length > 0
      ? createCatalogMemoriesSearch(memoriesCatalog)
      : undefined);
  s.onLoadedMemories = options.onLoadedMemories;
  s.onUsedMemories = options.onUsedMemories;
  s.memoryUsageTrackingEnabled =
    typeof s.onMemoriesSearch === 'function' &&
    typeof options.onUsedMemories === 'function';
  s.memoriesHintEnabled =
    relevanceRankingChoice &&
    Array.isArray(memoriesCatalog) &&
    memoriesCatalog.length > 0;
  s.relevanceHintsEnabled =
    s.moduleHintEnabled || s.skillsHintEnabled || s.memoriesHintEnabled;
  s.skillUsageTrackingEnabled = typeof options.onUsedSkills === 'function';
  s.usageTrackingEnabled =
    s.memoryUsageTrackingEnabled || s.skillUsageTrackingEnabled;
  s.currentSkillsPromptState = createMutableSkillsPromptState();
  s.presetSkills = Array.isArray(options.skills)
    ? options.skills.slice()
    : undefined;
  if (s.presetSkills && s.presetSkills.length > 0) {
    ingestSkillResults(s.currentSkillsPromptState, s.presetSkills);
  }
  s.debug = debug;
  if (
    options.decisionOptions !== undefined &&
    typeof options.decisionOptions?.ai?.chat !== 'function'
  )
    throw new Error('decisionOptions.ai must be an AI service.');
  s.options = options;
  s.contextMapText =
    typeof contextMapText === 'string' && contextMapText.trim()
      ? contextMapText
      : undefined;
  s.runtime = runtime ?? new AxJSRuntime();
  const runtimeLanguageInfo = getRuntimeLanguageInfo(s.runtime);
  s.runtimeLanguageName = runtimeLanguageInfo.languageName;
  s.runtimeCodeFieldName = runtimeLanguageInfo.codeFieldName;
  s.runtimeCodeFieldTitle = runtimeLanguageInfo.codeFieldTitle;
  s.runtimeCodeFenceLanguage = runtimeLanguageInfo.codeFenceLanguage;
  s.isJavaScriptRuntime = runtimeLanguageInfo.isJavaScript;
  s.runtimeUsageInstructions = s.runtime.getUsageInstructions();
  s.enforceIncrementalConsoleTurns = shouldEnforceIncrementalConsoleTurns(
    s.runtimeUsageInstructions,
    { isJavaScriptRuntime: s.isJavaScriptRuntime }
  );

  const reservedAgentFunctionNamespaces = s._reservedAgentFunctionNamespaces();
  const localAgentFnBundle = normalizeAgentFunctionCollection(
    options.functions,
    reservedAgentFunctionNamespaces
  );
  s.agentFunctions = localAgentFnBundle.functions;
  s.agents = localAgentFnBundle.agents;
  s._mergeAgentFunctionModuleMetadata(localAgentFnBundle.moduleMetadata);

  // Direct-respond resolution. Static = the agent has no executor-only
  // authority (no user functions, no child agents; discovery modules derive
  // from the function set, so zero functions ⇒ zero modules) — the distiller
  // runs respond-only and the executor skip is deterministic. Both stage
  // instances see the same shared `functions` option, so they always agree.
  s.directRespondEnabled =
    resolveDirectResponse(options.directResponse) !== 'off';
  s.directRespondStatic =
    localAgentFnBundle.functions.length === 0 &&
    localAgentFnBundle.agents.length === 0;

  // Auto-upgrade: enable discovery for large tool catalogs unless the caller
  // decided explicitly. Deterministic from the shared function set, so the
  // distiller and executor stages always agree. Skipped when a `discover`
  // namespace exists — auto must never turn a working construction into a
  // reserved-namespace validation error.
  if (
    options.functionDiscovery === undefined &&
    s.autoUpgrade.functionDiscovery.enabled &&
    !s.agentFunctions.some(
      (fn: { namespace?: string }) =>
        (fn.namespace ?? 'utils') === DISCOVERY_DISCOVER_NAME
    ) &&
    estimateInlineFunctionDocChars(s.agentFunctions) >
      s.autoUpgrade.functionDiscovery.aboveFunctionDocChars
  ) {
    s.functionDiscoveryEnabled = true;
    // Hint flags were derived above from the pre-decision discovery flag.
    s.moduleHintEnabled = relevanceRankingChoice;
    s.relevanceHintsEnabled =
      s.moduleHintEnabled || s.skillsHintEnabled || s.memoriesHintEnabled;
  }

  // Create the base program (used for signature/schema access).
  // `description` is stripped because AxAgent owns the per-stage prompts;
  // letting it through would stamp the signature and trip the validator.
  const {
    functions: _fn,
    functionDiscovery: _fd,
    decisionOptions: _decision,
    autoUpgrade: _au,
    directResponse: _drs,
    relevanceRanking: _rr,
    skills: _sk,
    skillsCatalog: _skc,
    memoriesCatalog: _mc,
    onSkillsSearch: _oss,
    onLoadedSkills: _ols,
    onUsedSkills: _ous,
    onMemoriesSearch: _oms,
    onLoadedMemories: _olm,
    onUsedMemories: _oum,
    responderMemories: _respMem,
    judgeOptions: _jo,
    inputUpdateCallback: _iuc,
    executorModelPolicy: _amp,
    maxRuntimeChars: _mrc,
    maxEvidenceChars: _mec,
    summarizerOptions: _so,
    actorTurnCallback: _atc,
    onFunctionCall: _ofc,
    onContextEvent: _oce,
    contextMap: _cm,
    contextMapText: _cmt,
    description: _desc,
    mem: _mem,
    ...genOptions
  } = options as typeof options & { description?: string };
  s.program = new AxGen(signature, withoutRunScopedOptions(genOptions));
  const inputFields = s.program.getSignature().getInputFields();

  const normalizedContext = normalizeContextFields(
    contextFields,
    inputFields,
    DEFAULT_CONTEXT_FIELD_PROMPT_MAX_CHARS
  );
  s.contextPromptConfigByField = normalizedContext.promptConfigByField;

  s.rlmConfig = {
    contextFields: normalizedContext.contextFieldNames,
    runtime: s.runtime,
    maxSubAgentCalls,
    maxBatchedLlmQueryConcurrency,
    maxTurns,
    maxRuntimeChars,
    maxEvidenceChars,
    contextPolicy,
    summarizerOptions,
    actorTurnCallback,
    onContextEvent,
    agentStatusCallback,
    mode,
  };
  s.recursionForwardOptions = recursionOptions;
  s.bubbleErrors = bubbleErrors;

  const { description: executorDescription, ...executorForwardOptions } =
    executorOptions ?? {};
  // The responder description and forward options now belong to the
  // pipeline's Synthesizer stages — the actor agent itself is responder-free.
  void responderOptions;

  s.executorDescription = executorDescription;
  s.executorModelPolicy = resolveExecutorModelPolicy(executorModelPolicy);
  s.executorForwardOptions = executorForwardOptions;

  s.judgeOptions = judgeOptions ? { ...judgeOptions } : undefined;
  s.inputUpdateCallback = inputUpdateCallback;
  s.agentStatusCallback = agentStatusCallback;
  s.onFunctionCall = onFunctionCall;
  s.onContextEvent = onContextEvent;

  // Register child agents (those that arrived via `options.functions`) as
  // DSPy sub-programs so optimizer reach-through is preserved. Stages that
  // don't own child agents (the distiller) still receive the function set
  // for catalogs/discovery but must not duplicate optimizer ownership.
  if (s.stagePolicy.ownsChildAgents) {
    for (const agent of (s.agents ?? []) as readonly {
      getFunction: () => { name: string };
    }[]) {
      const childName = agent.getFunction().name;
      s.program.register(
        agent as unknown as Readonly<AxTunable<any, any> & AxUsable>,
        childName
      );
    }
  } else {
    s.agents = undefined;
  }

  // Only set up function metadata when agentIdentity is provided
  if (agentIdentity) {
    s.func = {
      name: toCamelCase(agentIdentity.name),
      description: agentIdentity.description,
      parameters: s._buildFuncParameters(),
      func: async () => {
        throw new Error('Use getFunction() to get a callable wrapper');
      },
    };
  }

  // ----- Split architecture setup -----

  const allAgentFns = [...s.agentFunctions];

  for (const fn of allAgentFns) {
    if (!fn.parameters) {
      throw new Error(
        `Agent function "${fn.name}" must define parameters schema for agent runtime usage.`
      );
    }
    if (fn.examples) {
      for (const [index, example] of fn.examples.entries()) {
        if (typeof example.code !== 'string' || !example.code.trim()) {
          throw new Error(
            `Agent function "${fn.name}" example at index ${index} must define non-empty code`
          );
        }
      }
    }
  }

  s._validateConfiguredSignature(s.program.getSignature());
  s._validateAgentFunctionNamespaces(allAgentFns);

  // Build the Actor program from the current signature and config. The
  // Synthesizer (responder) is owned by the pipeline, not by this agent.
  s._buildSplitPrograms();

  // Register the Actor with a DSPy-compatible name so optimizers can discover
  // it via getTraces() and so setDemos()/applyOptimization() propagate.
  s.program.register(
    s.actorProgram as unknown as Readonly<AxTunable<any, any> & AxUsable>,
    'actor'
  );
}

function isLoadableCatalogMemory(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const { id, content } = entry as { id?: unknown; content?: unknown };
  return (
    typeof id === 'string' && id.trim() !== '' && typeof content === 'string'
  );
}

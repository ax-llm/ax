import { axModelInfoAnthropic } from './anthropic/info.js';
import { AxAIAnthropicModel } from './anthropic/types.js';
import { axModelInfoBaseten } from './baseten/info.js';
import { axModelInfoBedrock } from './bedrock/info.js';
// axir-nonportable:start chrome-ai
import { axModelInfoChromeAI } from './chrome-ai/info.js';
import { AxAIChromeAIModel } from './chrome-ai/types.js';
// axir-nonportable:end chrome-ai
import { axModelInfoCohere } from './cohere/info.js';
import { AxAICohereModel } from './cohere/types.js';
import { axModelInfoDeepSeek } from './deepseek/info.js';
import { AxAIDeepSeekModel } from './deepseek/types.js';
import { axModelInfoGoogleGemini } from './google-gemini/info.js';
import { axIsGeminiLiveAudioModel } from './google-gemini/live_audio.js';
import {
  AxAIGoogleGeminiEmbedModel,
  AxAIGoogleGeminiModel,
} from './google-gemini/types.js';
import { axModelInfoGoogleGeminiDecisions } from './google-gemini-decisions/info.js';
import { AxAIGoogleGeminiDecisionsModel } from './google-gemini-decisions/types.js';
import {
  axModelInfoMeta,
  axModelInfoMetaMessages,
  axModelInfoMetaSpark,
} from './meta/info.js';
import { AxAIMetaModel } from './meta/types.js';
import { axModelInfoMistral } from './mistral/info.js';
import { AxAIMistralModel } from './mistral/types.js';
import { AxAIOpenAIEmbedModel, AxAIOpenAIModel } from './openai/chat_types.js';
import {
  axModelInfoOpenAI,
  axModelInfoOpenAIResponses,
} from './openai/info.js';
import { axIsOpenAIRealtimeModel } from './openai/realtime.js';
import { AxAIOpenAIResponsesModel } from './openai/responses_types.js';
import { axModelInfoOpenAIDecisions } from './openai-decisions/info.js';
import { AxAIOpenAIDecisionsModel } from './openai-decisions/types.js';
import {
  type AxAIProfileSummary,
  axAIProfiles,
  axGetAIProfile,
  axResolveAIProfileFeatures,
} from './provider_profiles.js';
import { axModelInfoReka } from './reka/info.js';
import { AxAIRekaModel } from './reka/types.js';
import type {
  AxAIServiceOptions,
  AxModelInfo,
  AxServiceTier,
} from './types.js';
// axir-nonportable:start webllm
import { axModelInfoWebLLM } from './webllm/info.js';
import { AxAIWebLLMModel } from './webllm/types.js';
import type { AxAIArgs } from './wrap.js';
// axir-nonportable:end webllm
import { axIsGrokVoiceModel } from './x-grok/api.js';
import { axModelInfoGrok } from './x-grok/info.js';
import { AxAIGrokModel } from './x-grok/types.js';

export type AxAIModelCatalogProviderName = AxAIArgs<string>['name'];

/** Portable thinking levels accepted by Ax for a catalog provider or model. */
export type AxAIModelCatalogThinkingLevel = NonNullable<
  AxAIServiceOptions['thinkingTokenBudget']
>;

export type AxAIModelCatalogModelCapabilities = {
  thinkingBudget: boolean;
  /** Portable Ax thinking levels accepted for this model. Levels may collapse onto the same provider-native value. */
  thinkingLevels: AxAIModelCatalogThinkingLevel[];
  showThoughts: boolean;
  structuredOutputs: boolean;
  temperature: boolean;
  topP: boolean;
  audioInput: boolean;
  audioOutput: boolean;
  /** Omitted when the bundled model metadata does not declare exact modalities. */
  textInput?: boolean;
  imageInput?: boolean;
  videoInput?: boolean;
  pdfInput?: boolean;
  textOutput?: boolean;
  imageOutput: boolean;
  /** Verified explicit request tiers. `auto` remains available as the provider-delegated policy. */
  serviceTiers: AxServiceTier[];
};

export type AxAIModelCatalogProviderCapabilities = {
  thinking: boolean;
  /** Portable Ax thinking levels accepted by the provider's default model. */
  thinkingLevels: AxAIModelCatalogThinkingLevel[];
  /** Verified explicit request tiers for the provider's default deployment profile. */
  serviceTiers: AxServiceTier[];
};

export type AxAIModelCatalogAudioSupport = {
  input?: boolean;
  output?: boolean;
};

export type AxAIModelCatalogModelType =
  | 'text'
  | 'embeddings'
  | 'code'
  | 'audio'
  | 'image';

export type AxAIModelCatalogFilter = 'all' | AxAIModelCatalogModelType;

export type AxAIModelCatalogModel = AxModelInfo & {
  provider: AxAIModelCatalogProviderName;
  audio?: AxAIModelCatalogAudioSupport;
  type: AxAIModelCatalogModelType;
  isDefault: boolean;
  capabilities: AxAIModelCatalogModelCapabilities;
};

export type AxAIModelCatalogProvider = {
  name: AxAIModelCatalogProviderName;
  displayName: string;
  defaultModel?: string;
  defaultEmbedModel?: string;
  isDynamic: boolean;
  capabilities: AxAIModelCatalogProviderCapabilities;
  models: AxAIModelCatalogModel[];
};

export type AxAIModelCatalogOptions = {
  type?: AxAIModelCatalogFilter | readonly AxAIModelCatalogFilter[];
};

type AxAIModelCatalogModelInfo = AxModelInfo & {
  audio?: AxAIModelCatalogAudioSupport;
};

type AxAIModelCatalogProviderDefinition = Omit<
  AxAIModelCatalogProvider,
  'models' | 'name'
> & {
  modelInfo: readonly AxAIModelCatalogModelInfo[];
};

// Keep this keyed by AxAIArgs['name'] so new ai(...) providers must add catalog metadata.
const axKnownModelCatalogProviderDefinitions = {
  openai: {
    displayName: 'OpenAI',
    defaultModel: AxAIOpenAIModel.GPT6Luna,
    defaultEmbedModel: AxAIOpenAIEmbedModel.TextEmbedding3Small,
    isDynamic: false,
    modelInfo: axModelInfoOpenAI,
  },
  'google-gemini-decisions': {
    displayName: 'Google Gemini Decisions',
    defaultModel: AxAIGoogleGeminiDecisionsModel.GeminiDecision1,
    isDynamic: false,
    modelInfo: axModelInfoGoogleGeminiDecisions,
  },
  'openai-decisions': {
    displayName: 'OpenAI Decisions',
    defaultModel: AxAIOpenAIDecisionsModel.GPT6Luna,
    isDynamic: false,
    modelInfo: axModelInfoOpenAIDecisions,
  },
  'openai-responses': {
    displayName: 'OpenAI Responses',
    defaultModel: AxAIOpenAIResponsesModel.GPT6Luna,
    defaultEmbedModel: AxAIOpenAIEmbedModel.TextEmbeddingAda002,
    isDynamic: false,
    modelInfo: axModelInfoOpenAIResponses,
  },
  'azure-openai': {
    displayName: 'Azure OpenAI',
    isDynamic: true,
    modelInfo: [],
  },
  'amazon-bedrock': {
    displayName: 'Amazon Bedrock',
    isDynamic: true,
    modelInfo: axModelInfoBedrock,
  },
  'amazon-bedrock-responses': {
    displayName: 'Amazon Bedrock Responses',
    isDynamic: true,
    modelInfo: axModelInfoBedrock,
  },
  anthropic: {
    displayName: 'Anthropic',
    defaultModel: AxAIAnthropicModel.Claude55Haiku,
    isDynamic: false,
    modelInfo: axModelInfoAnthropic,
  },
  baseten: {
    displayName: 'Baseten Model APIs',
    isDynamic: true,
    modelInfo: axModelInfoBaseten,
  },
  'google-gemini': {
    displayName: 'Google Gemini',
    defaultModel: AxAIGoogleGeminiModel.Gemini38Flash,
    defaultEmbedModel: AxAIGoogleGeminiEmbedModel.GeminiEmbedding2,
    isDynamic: false,
    modelInfo: axModelInfoGoogleGemini,
  },
  cohere: {
    displayName: 'Cohere',
    defaultModel: AxAICohereModel.CommandA,
    isDynamic: false,
    modelInfo: axModelInfoCohere,
  },
  deepseek: {
    displayName: 'DeepSeek',
    defaultModel: AxAIDeepSeekModel.DeepSeekFlash,
    isDynamic: false,
    modelInfo: axModelInfoDeepSeek,
  },
  'deepseek-responses': {
    displayName: 'DeepSeek Responses',
    defaultModel: AxAIDeepSeekModel.DeepSeekFlash,
    isDynamic: false,
    modelInfo: axModelInfoDeepSeek,
  },
  meta: {
    displayName: 'Meta Model API',
    defaultModel: AxAIMetaModel.MuseSpark13,
    isDynamic: false,
    modelInfo: axModelInfoMeta,
  },
  'meta-chat': {
    displayName: 'Meta Model API Chat Completions',
    defaultModel: AxAIMetaModel.MuseSpark13,
    isDynamic: false,
    modelInfo: axModelInfoMetaSpark,
  },
  'meta-messages': {
    displayName: 'Meta Model API Messages',
    defaultModel: AxAIMetaModel.MuseSpark13,
    isDynamic: false,
    modelInfo: axModelInfoMetaMessages,
  },
  mistral: {
    displayName: 'Mistral AI',
    defaultModel: AxAIMistralModel.MistralSmall,
    isDynamic: false,
    modelInfo: axModelInfoMistral,
  },
  reka: {
    displayName: 'Reka',
    defaultModel: AxAIRekaModel.RekaEdge2603,
    isDynamic: true,
    modelInfo: axModelInfoReka,
  },
  grok: {
    displayName: 'xAI Grok',
    defaultModel: AxAIGrokModel.Grok47,
    isDynamic: false,
    modelInfo: axModelInfoGrok,
  },
  'grok-chat': {
    displayName: 'xAI Grok Chat Completions',
    defaultModel: AxAIGrokModel.Grok47,
    isDynamic: false,
    modelInfo: axModelInfoGrok,
  },
  'grok-responses': {
    displayName: 'xAI Grok Responses',
    defaultModel: AxAIGrokModel.Grok47,
    isDynamic: true,
    modelInfo: axModelInfoGrok.filter((model) =>
      /^grok-4\.[3567]$/.test(model.name)
    ),
  },
  // axir-nonportable:start webllm
  webllm: {
    displayName: 'WebLLM',
    defaultModel: AxAIWebLLMModel.Llama32_3B_Instruct,
    isDynamic: false,
    modelInfo: axModelInfoWebLLM,
  },
  // axir-nonportable:end webllm
  // axir-nonportable:start chrome-ai
  'chrome-ai': {
    displayName: 'Chrome AI',
    defaultModel: AxAIChromeAIModel.GeminiNano,
    isDynamic: false,
    modelInfo: axModelInfoChromeAI,
  },
  // axir-nonportable:end chrome-ai
} as const;

const axAIModelCatalogProviderDefinitions = {
  ...Object.fromEntries(
    axAIProfiles().map((profile) => [
      profile.id,
      {
        displayName: profile.name,
        isDynamic: true,
        modelInfo: [],
      },
    ])
  ),
  ...axKnownModelCatalogProviderDefinitions,
} as unknown as Record<
  AxAIModelCatalogProviderName,
  AxAIModelCatalogProviderDefinition
>;

const axAIModelCatalogProfiles = new Map([
  ...axAIProfiles().map((profile) => [profile.id, profile] as const),
  // axir-nonportable:start chrome-ai
  ['chrome-ai', axGetAIProfile('chrome-ai')] as const,
  // axir-nonportable:end chrome-ai
]);

const axAIModelCatalogThinkingLevels = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'highest',
] as const satisfies readonly AxAIModelCatalogThinkingLevel[];

const axProfileModelRule = (
  profile: Readonly<AxAIProfileSummary>,
  model: string
) =>
  profile.modelRules.find(
    (rule) =>
      (rule.match.exact?.includes(model) ?? false) ||
      (rule.match.prefix?.some((prefix) => model.startsWith(prefix)) ??
        false) ||
      (rule.match.contains?.some((part) =>
        model.toLowerCase().includes(part.toLowerCase())
      ) ??
        false)
  );

const axThinkingLevelsFor = (
  profile: Readonly<AxAIProfileSummary>,
  model: string,
  supported: boolean
): AxAIModelCatalogThinkingLevel[] => {
  if (!supported) return [];

  const unsupported = {
    ...Object.fromEntries(
      (profile.unsupportedThinkingLevels ?? []).map((level) => [level, true])
    ),
    ...(axProfileModelRule(profile, model)?.request
      ?.unsupportedThinkingLevels ?? {}),
  };
  return axAIModelCatalogThinkingLevels.filter(
    (level) => !Object.hasOwn(unsupported ?? {}, level)
  );
};

const axServiceTiersFor = (
  provider: AxAIModelCatalogProviderName,
  model: Readonly<AxAIModelCatalogModelInfo>,
  type: AxAIModelCatalogModelType
): AxServiceTier[] => {
  if (type === 'embeddings') return [];

  if (
    (provider === 'openai' && axIsOpenAIRealtimeModel(model.name)) ||
    (provider === 'google-gemini' && axIsGeminiLiveAudioModel(model.name)) ||
    (provider === 'grok' && axIsGrokVoiceModel(model.name))
  ) {
    return [];
  }

  if (model.supported?.serviceTiers !== undefined) {
    return [...model.supported.serviceTiers];
  }

  const routedProfile =
    provider === 'grok' &&
    axProfileModelRule(axGetAIProfile('grok-responses'), model.name)
      ? 'grok-responses'
      : provider;
  return [
    ...(axResolveAIProfileFeatures(routedProfile, model.name).serviceTiers ??
      []),
  ];
};

const axProviderCapabilities = (
  profile: Readonly<AxAIProfileSummary>,
  defaultModel: string | undefined
): AxAIModelCatalogProviderCapabilities => {
  const model = defaultModel ?? profile.defaultModel ?? '';
  const routedProfile =
    profile.id === 'grok' &&
    axProfileModelRule(axGetAIProfile('grok-responses'), model)
      ? axGetAIProfile('grok-responses')
      : profile;
  const features = axResolveAIProfileFeatures(routedProfile.id, model);

  return {
    thinking: features.thinking,
    thinkingLevels: axThinkingLevelsFor(
      routedProfile,
      model,
      features.hasThinkingBudget ?? false
    ),
    serviceTiers: [...(features.serviceTiers ?? [])],
  };
};

const axCloneModelInfo = (
  model: Readonly<AxAIModelCatalogModelInfo>
): AxAIModelCatalogModelInfo => {
  const clone: AxAIModelCatalogModelInfo = { ...model };

  if (model.aliases) {
    clone.aliases = [...model.aliases];
  }
  if (model.supported) {
    clone.supported = {
      ...model.supported,
      ...(model.supported.structuredOutputModes
        ? {
            structuredOutputModes: [...model.supported.structuredOutputModes],
          }
        : undefined),
      ...(model.supported.serviceTiers
        ? { serviceTiers: [...model.supported.serviceTiers] }
        : undefined),
      ...(model.supported.operations
        ? { operations: [...model.supported.operations] }
        : undefined),
    };
  }
  if (model.notSupported) {
    clone.notSupported = { ...model.notSupported };
  }
  if (model.audio) {
    clone.audio = { ...model.audio };
  }
  if (model.modalities) {
    clone.modalities = {
      input: [...model.modalities.input],
      output: [...model.modalities.output],
    };
  }
  if (model.dataUse) {
    clone.dataUse = {
      ...model.dataUse,
      ...(model.dataUse.appliesTo
        ? { appliesTo: [...model.dataUse.appliesTo] }
        : undefined),
    };
  }

  return clone;
};

const axModelCapabilities = (
  provider: AxAIModelCatalogProviderName,
  profile: Readonly<AxAIProfileSummary>,
  model: Readonly<AxAIModelCatalogModelInfo>
): AxAIModelCatalogModelCapabilities => {
  const type = axModelType(model);
  const name = model.name.toLowerCase();
  const thinkingBudget = model.supported?.thinkingBudget ?? false;

  return {
    thinkingBudget,
    thinkingLevels: axThinkingLevelsFor(profile, model.name, thinkingBudget),
    showThoughts: model.supported?.showThoughts ?? false,
    structuredOutputs: model.supported?.structuredOutputs ?? false,
    temperature: !(model.notSupported?.temperature ?? false),
    topP: !(model.notSupported?.topP ?? false),
    audioInput: model.audio?.input ?? type === 'audio',
    audioOutput:
      model.audio?.output ??
      (type === 'audio' &&
        !name.includes('whisper') &&
        !name.includes('transcription') &&
        !name.includes('transcribe')),
    ...(model.modalities
      ? {
          textInput: model.modalities.input.includes('text'),
          imageInput: model.modalities.input.includes('image'),
          videoInput: model.modalities.input.includes('video'),
          pdfInput: model.modalities.input.includes('pdf'),
          textOutput: model.modalities.output.includes('text'),
        }
      : {}),
    imageOutput:
      model.modalities?.output.includes('image') ??
      model.supported?.imageOutput ??
      false,
    serviceTiers: axServiceTiersFor(provider, model, type),
  };
};

const axModelType = (
  model: Readonly<AxAIModelCatalogModelInfo>
): AxAIModelCatalogModelType => {
  const name = model.name.toLowerCase();

  if (model.supported?.imageOutput || name.includes('image')) {
    return 'image';
  }

  if (
    model.audio?.output ||
    name.includes('audio') ||
    name.includes('realtime') ||
    name.includes('voice') ||
    name.includes('whisper') ||
    name.includes('transcribe') ||
    name.includes('native-audio')
  ) {
    return 'audio';
  }

  if (name.includes('embedding') || name.includes('embed')) {
    return 'embeddings';
  }

  if (
    name.includes('code') ||
    name.includes('codex') ||
    name.includes('coder') ||
    name.includes('codestral')
  ) {
    return 'code';
  }

  return 'text';
};

const axModelCatalogFilterSet = (
  type: AxAIModelCatalogOptions['type']
): Set<AxAIModelCatalogFilter> | undefined => {
  if (type === undefined) return;

  const filters = Array.isArray(type) ? type : [type];
  if (filters.includes('all')) return;

  return new Set(filters);
};

const axMatchesModelCatalogFilter = (
  model: Readonly<AxAIModelCatalogModel>,
  filters: ReadonlySet<AxAIModelCatalogFilter> | undefined
): boolean => {
  if (!filters) return true;
  if (filters.has(model.type)) return true;

  return filters.has('text') && model.type === 'code';
};

const axModelCatalogPrice = (
  model: Readonly<AxModelInfo> | undefined
): number => {
  const hasPromptPrice = typeof model?.promptTokenCostPer1M === 'number';
  const hasCompletionPrice =
    typeof model?.completionTokenCostPer1M === 'number';

  if (!hasPromptPrice && !hasCompletionPrice) {
    return Number.POSITIVE_INFINITY;
  }

  return (
    (model?.promptTokenCostPer1M ?? 0) + (model?.completionTokenCostPer1M ?? 0)
  );
};

const axCompareModelCatalogModels = (
  a: Readonly<AxAIModelCatalogModel>,
  b: Readonly<AxAIModelCatalogModel>
): number => {
  const priceDelta = axModelCatalogPrice(a) - axModelCatalogPrice(b);
  if (priceDelta !== 0) return priceDelta;

  return a.name.localeCompare(b.name);
};

const axModelCatalogModel = (
  provider: AxAIModelCatalogProviderName,
  profile: Readonly<AxAIProfileSummary>,
  defaultModel: string | undefined,
  defaultEmbedModel: string | undefined,
  model: Readonly<AxAIModelCatalogModelInfo>
): AxAIModelCatalogModel => {
  const modelInfo = axCloneModelInfo(model);
  const defaultModels = [defaultModel, defaultEmbedModel].filter(
    (item): item is string => item !== undefined
  );

  return {
    ...modelInfo,
    provider,
    type: axModelType(model),
    isDefault: defaultModels.some(
      (item) => model.name === item || (model.aliases?.includes(item) ?? false)
    ),
    capabilities: axModelCapabilities(provider, profile, model),
  };
};

/**
 * Returns the static Ax AI provider/model catalog.
 *
 * The catalog is built from bundled Ax metadata and does not fetch live provider
 * pricing. Dynamic providers can support arbitrary user-selected models or
 * deployments, so their model lists are intentionally empty or static-limited.
 */
export const axGetSupportedAIModels = (
  options?: Readonly<AxAIModelCatalogOptions>
): AxAIModelCatalogProvider[] => {
  const filters = axModelCatalogFilterSet(options?.type);

  return (
    Object.entries(axAIModelCatalogProviderDefinitions) as [
      AxAIModelCatalogProviderName,
      AxAIModelCatalogProviderDefinition,
    ][]
  )
    .map(
      ([
        name,
        { displayName, defaultModel, defaultEmbedModel, isDynamic, modelInfo },
      ]) => {
        const profile = axAIModelCatalogProfiles.get(name);
        if (!profile) {
          throw new Error(
            `Missing AI profile metadata for catalog provider ${name}`
          );
        }
        const models = modelInfo
          .map((model) =>
            axModelCatalogModel(
              name,
              profile,
              defaultModel,
              defaultEmbedModel,
              model
            )
          )
          .filter((model) => axMatchesModelCatalogFilter(model, filters))
          .sort(axCompareModelCatalogModels);

        return {
          name,
          displayName,
          ...(defaultModel !== undefined ? { defaultModel } : undefined),
          ...(defaultEmbedModel !== undefined
            ? { defaultEmbedModel }
            : undefined),
          isDynamic,
          capabilities: axProviderCapabilities(profile, defaultModel),
          models,
        };
      }
    )
    .sort((a, b) => {
      const priceDelta =
        axModelCatalogPrice(a.models[0]) - axModelCatalogPrice(b.models[0]);
      if (priceDelta !== 0) return priceDelta;

      return a.displayName.localeCompare(b.displayName);
    });
};

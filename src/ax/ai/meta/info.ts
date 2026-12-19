import type { AxModelInfo } from '../types.js';

import { AxAIMetaModel } from './types.js';

const sparkSupport = {
  thinkingBudget: true,
  showThoughts: true,
  structuredOutputs: true,
  structuredOutputModes: ['native', 'function', 'json_object'] as const,
  operations: ['chat'] as const,
};

const standardDataUse = { providerTraining: 'not-used' as const };
const contributorDataUse = {
  providerTraining: 'allowed' as const,
  appliesTo: ['prompt', 'completion'] as const,
};
const sparkModalities = {
  input: ['text', 'image', 'audio', 'video', 'pdf'] as const,
  output: ['text'] as const,
};

export const axModelInfoMetaSpark: AxModelInfo[] = [
  {
    name: AxAIMetaModel.MuseWonder10,
    contextWindow: 1_048_576,
    currency: 'usd',
    promptTokenCostPer1M: 4,
    cacheReadTokenCostPer1M: 0.2,
    completionTokenCostPer1M: 20,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: standardDataUse,
  },
  {
    name: AxAIMetaModel.MuseEmber11,
    contextWindow: 1_048_576,
    maxTokens: 524_288,
    currency: 'usd',
    promptTokenCostPer1M: 0.07,
    cacheReadTokenCostPer1M: 0.002,
    completionTokenCostPer1M: 0.35,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: standardDataUse,
  },
  {
    name: AxAIMetaModel.MuseEmber10,
    contextWindow: 1_048_576,
    maxTokens: 524_288,
    currency: 'usd',
    promptTokenCostPer1M: 0.1,
    cacheReadTokenCostPer1M: 0.004,
    completionTokenCostPer1M: 0.5,
    longContextThreshold: 200_000,
    longContextPromptTokenCostPer1M: 0.3,
    longContextCacheReadTokenCostPer1M: 0.012,
    longContextCompletionTokenCostPer1M: 1.5,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: standardDataUse,
  },
  {
    name: AxAIMetaModel.MuseSpark13,
    currency: 'usd',
    promptTokenCostPer1M: 1.25,
    cacheReadTokenCostPer1M: 0.15,
    completionTokenCostPer1M: 4.25,
    contextWindow: 1_048_576,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: standardDataUse,
  },
  {
    name: AxAIMetaModel.MuseSpark13Contributor,
    isDeprecated: true,
    deprecatedOn: '2026-12-16',
    contextWindow: 1_048_576,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: contributorDataUse,
  },
  {
    name: AxAIMetaModel.MuseSpark12,
    currency: 'usd',
    promptTokenCostPer1M: 1.25,
    cacheReadTokenCostPer1M: 0.15,
    completionTokenCostPer1M: 4.25,
    contextWindow: 1_048_576,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: standardDataUse,
  },
  {
    name: AxAIMetaModel.MuseSpark12Contributor,
    isDeprecated: true,
    deprecatedOn: '2026-12-16',
    contextWindow: 1_048_576,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: contributorDataUse,
  },
  {
    name: AxAIMetaModel.MuseSpark11,
    currency: 'usd',
    promptTokenCostPer1M: 1.25,
    cacheReadTokenCostPer1M: 0.15,
    completionTokenCostPer1M: 4.25,
    contextWindow: 1_048_576,
    supported: sparkSupport,
    audio: { input: true, output: false },
    modalities: sparkModalities,
    dataUse: standardDataUse,
  },
];

export const axModelInfoMetaMessages: AxModelInfo[] = axModelInfoMetaSpark.map(
  (model) => ({
    ...model,
    supported: {
      ...model.supported,
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
    },
  })
);

export const axModelInfoMeta: AxModelInfo[] = [
  ...axModelInfoMetaSpark,
  {
    name: AxAIMetaModel.MuseImage10,
    supported: {
      imageOutput: true,
      operations: ['chat'],
    },
    notSupported: { temperature: true, topP: true },
    modalities: {
      input: ['text', 'image'],
      output: ['image'],
    },
    dataUse: standardDataUse,
  },
  {
    name: AxAIMetaModel.MuseVoiceTranscribe10,
    supported: { operations: ['chat', 'transcribe'] },
    notSupported: { temperature: true, topP: true },
    audio: { input: true, output: false },
    modalities: { input: ['audio'], output: ['text'] },
    dataUse: standardDataUse,
  },
];

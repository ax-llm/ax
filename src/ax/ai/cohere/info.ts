import type { AxModelInfo } from '../types.js';

import { AxAICohereEmbedModel, AxAICohereModel } from './types.js';

export const axModelInfoCohere: AxModelInfo[] = [
  {
    name: AxAICohereModel.CommandAPlus,
    currency: 'usd',
    promptTokenCostPer1M: 0,
    completionTokenCostPer1M: 0,
    contextWindow: 128_000,
    maxTokens: 64_000,
    modalities: { input: ['text', 'image'], output: ['text'] },
    supported: { thinkingBudget: true, structuredOutputs: true },
  },
  {
    name: AxAICohereModel.CommandAReasoning,
    contextWindow: 256_000,
    maxTokens: 32_000,
    supported: { thinkingBudget: true, structuredOutputs: true },
  },
  {
    name: AxAICohereModel.CommandAVision,
    contextWindow: 128_000,
    maxTokens: 8_000,
    modalities: { input: ['text', 'image'], output: ['text'] },
  },
  {
    name: AxAICohereModel.CommandATranslate,
    contextWindow: 8_000,
    maxTokens: 8_000,
  },
  {
    name: AxAICohereModel.CommandR7B,
    contextWindow: 128_000,
    maxTokens: 4_000,
  },
  { name: AxAICohereEmbedModel.EmbedV4, contextWindow: 128_000 },
  {
    name: AxAICohereModel.CommandA,
    currency: 'usd',
    promptTokenCostPer1M: 2.5,
    completionTokenCostPer1M: 10,
    contextWindow: 256_000,
    maxTokens: 8_000,
  },
  {
    name: AxAICohereModel.CommandRPlus,
    currency: 'usd',
    promptTokenCostPer1M: 3.0,
    completionTokenCostPer1M: 15,
  },
  {
    name: AxAICohereModel.CommandR,
    currency: 'usd',
    promptTokenCostPer1M: 0.5,
    completionTokenCostPer1M: 1.5,
  },
  {
    name: AxAICohereModel.Command,
    currency: 'usd',
    promptTokenCostPer1M: 0.5,
    completionTokenCostPer1M: 1.5,
  },
  {
    name: AxAICohereModel.CommandLight,
    currency: 'usd',
    promptTokenCostPer1M: 0.3,
    completionTokenCostPer1M: 0.6,
  },
  {
    name: AxAICohereEmbedModel.EmbedEnglishLightV30,
    currency: 'usd',
    promptTokenCostPer1M: 0.1,
    completionTokenCostPer1M: 0.1,
  },
  {
    name: AxAICohereEmbedModel.EmbedEnglishV30,
    currency: 'usd',
    promptTokenCostPer1M: 0.1,
    completionTokenCostPer1M: 0.1,
  },
  {
    name: AxAICohereEmbedModel.EmbedMultiLingualV30,
    currency: 'usd',
    promptTokenCostPer1M: 0.1,
    completionTokenCostPer1M: 0.1,
  },
  {
    name: AxAICohereEmbedModel.EmbedMultiLingualLightV30,
    currency: 'usd',
    promptTokenCostPer1M: 0.1,
    completionTokenCostPer1M: 0.1,
  },
];

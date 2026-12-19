import type { AxModelInfo } from '../types.js';

// Prices vary with the inference profile and are in USD per million tokens.
export const axModelInfoBedrock: AxModelInfo[] = [
  {
    name: 'global.amazon.ergo-1.0',
    currency: 'USD',
    promptTokenCostPer1M: 1,
    completionTokenCostPer1M: 3,
    cacheReadTokenCostPer1M: 0.03,
    cacheWriteTokenCostPer1M: 1.25,
    contextWindow: 1_000_000,
    maxTokens: 131_072,
    modalities: { input: ['text'], output: ['text'] },
    supported: {
      showThoughts: true,
      structuredOutputs: true,
      serviceTiers: ['standard', 'flex'],
    },
  },
  {
    name: 'us.amazon.ergo-1.0',
    currency: 'USD',
    promptTokenCostPer1M: 1.1,
    completionTokenCostPer1M: 3.3,
    cacheReadTokenCostPer1M: 0.033,
    cacheWriteTokenCostPer1M: 1.375,
    contextWindow: 1_000_000,
    maxTokens: 131_072,
    modalities: { input: ['text'], output: ['text'] },
    supported: {
      showThoughts: true,
      structuredOutputs: true,
      serviceTiers: ['standard', 'flex'],
    },
  },
  {
    name: 'global.xai.grok-4.7',
    currency: 'USD',
    promptTokenCostPer1M: 2,
    completionTokenCostPer1M: 6,
    cacheReadTokenCostPer1M: 0.5,
    contextWindow: 524_288,
    maxTokens: 524_288,
    modalities: { input: ['text', 'image'], output: ['text'] },
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputs: true,
      serviceTiers: ['standard', 'flex', 'priority'],
    },
    serviceTierPricing: {
      flex: {
        promptTokenCostPer1M: 1,
        completionTokenCostPer1M: 3,
        cacheReadTokenCostPer1M: 0.25,
      },
      priority: {
        promptTokenCostPer1M: 3.5,
        completionTokenCostPer1M: 10.5,
        cacheReadTokenCostPer1M: 0.875,
      },
    },
  },
  {
    name: 'us.xai.grok-4.7',
    currency: 'USD',
    promptTokenCostPer1M: 2.2,
    completionTokenCostPer1M: 6.6,
    cacheReadTokenCostPer1M: 0.55,
    contextWindow: 524_288,
    maxTokens: 524_288,
    modalities: { input: ['text', 'image'], output: ['text'] },
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputs: true,
      serviceTiers: ['standard', 'flex', 'priority'],
    },
    serviceTierPricing: {
      flex: {
        promptTokenCostPer1M: 1.1,
        completionTokenCostPer1M: 3.3,
        cacheReadTokenCostPer1M: 0.275,
      },
      priority: {
        promptTokenCostPer1M: 3.85,
        completionTokenCostPer1M: 11.55,
        cacheReadTokenCostPer1M: 0.9625,
      },
    },
  },
];

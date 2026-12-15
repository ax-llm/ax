// cspell:ignore moonshotai, nvidia, zai

import type { AxModelInfo } from '../types.js';

const thinking = { thinkingBudget: true, showThoughts: true };

/**
 * Model APIs prices and context windows, from Baseten's own
 * `GET https://inference.baseten.co/v1/models` (read 2026-12-14). Reasoning
 * tokens bill as completion tokens.
 */
export const axModelInfoBaseten: AxModelInfo[] = [
  {
    name: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
    currency: 'USD',
    promptTokenCostPer1M: 0.3,
    completionTokenCostPer1M: 1.2,
    cacheReadTokenCostPer1M: 0.007,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
    modalities: { input: ['text', 'image'], output: ['text'] },
  },
  {
    name: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    currency: 'USD',
    promptTokenCostPer1M: 0.3,
    completionTokenCostPer1M: 1.2,
    cacheReadTokenCostPer1M: 0.007,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
    modalities: { input: ['text', 'image'], output: ['text'] },
  },
  {
    name: 'deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast',
    currency: 'USD',
    promptTokenCostPer1M: 0.6,
    completionTokenCostPer1M: 2.4,
    cacheReadTokenCostPer1M: 0.014,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'deepseek-ai/DeepSeek-V4-Flash-0731',
    currency: 'USD',
    promptTokenCostPer1M: 0.13,
    completionTokenCostPer1M: 0.26,
    cacheReadTokenCostPer1M: 0.028,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'deepseek-ai/DeepSeek-V4-Pro-0813',
    currency: 'USD',
    promptTokenCostPer1M: 1.32,
    completionTokenCostPer1M: 3.96,
    cacheReadTokenCostPer1M: 0.132,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'zai-org/GLM-5.2',
    currency: 'USD',
    promptTokenCostPer1M: 1.4,
    completionTokenCostPer1M: 4.4,
    cacheReadTokenCostPer1M: 0.14,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'zai-org/GLM-5.3',
    currency: 'USD',
    promptTokenCostPer1M: 1.4,
    completionTokenCostPer1M: 4.4,
    cacheReadTokenCostPer1M: 0.14,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'zai-org/GLM-5.3-Fast',
    currency: 'USD',
    promptTokenCostPer1M: 2.1,
    completionTokenCostPer1M: 6.6,
    cacheReadTokenCostPer1M: 0.21,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'zai-org/GLM-5.3-Flash',
    currency: 'USD',
    promptTokenCostPer1M: 0.15,
    completionTokenCostPer1M: 0.5,
    cacheReadTokenCostPer1M: 0.03,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'moonshotai/Kimi-K3',
    currency: 'USD',
    promptTokenCostPer1M: 3,
    completionTokenCostPer1M: 15,
    cacheReadTokenCostPer1M: 0.3,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'meta-models/muse-spark-open',
    currency: 'USD',
    promptTokenCostPer1M: 1.25,
    completionTokenCostPer1M: 4.25,
    cacheReadTokenCostPer1M: 0.15,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    name: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B',
    currency: 'USD',
    promptTokenCostPer1M: 0.2,
    completionTokenCostPer1M: 0.5,
    cacheReadTokenCostPer1M: 0.04,
    contextWindow: 1_048_576,
    supported: { ...thinking, structuredOutputs: true },
  },
  {
    // No cached-input discount: cached tokens bill at the input rate.
    name: 'openai/gpt-oss-120b',
    currency: 'USD',
    promptTokenCostPer1M: 0.1,
    completionTokenCostPer1M: 0.5,
    cacheReadTokenCostPer1M: 0.1,
    contextWindow: 128_072,
    supported: { ...thinking, structuredOutputs: true },
  },
];

import type { AxModelInfo } from '../types.js';

import { AxAIDeepSeekModel } from './types.js';

export const axModelInfoDeepSeek: AxModelInfo[] = [
  {
    // DeepSeek-V4.1-Flash-1214 is served under the stable deepseek-flash ID.
    // https://api-docs.deepseek.com/quick_start/pricing/
    name: AxAIDeepSeekModel.DeepSeekFlash,
    currency: 'USD',
    aliases: [
      AxAIDeepSeekModel.DeepSeekV4Flash,
      AxAIDeepSeekModel.DeepSeekV4FlashVisionExp,
      AxAIDeepSeekModel.DeepSeekChat,
      AxAIDeepSeekModel.DeepSeekReasoner,
    ],
    // Peak rates. The API applies a time-of-day discount to off-peak calls.
    promptTokenCostPer1M: 0.3,
    completionTokenCostPer1M: 1.2,
    cacheReadTokenCostPer1M: 0.006,
    contextWindow: 1_000_000,
    maxTokens: 384_000,
    modalities: { input: ['text', 'image'], output: ['text'] },
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputs: false,
    },
  },
  {
    name: AxAIDeepSeekModel.DeepSeekV4Pro,
    currency: 'USD',
    promptTokenCostPer1M: 1.32,
    completionTokenCostPer1M: 3.96,
    cacheReadTokenCostPer1M: 0.044,
    contextWindow: 1_000_000,
    maxTokens: 384_000,
    modalities: { input: ['text'], output: ['text'] },
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputs: false,
    },
  },
];

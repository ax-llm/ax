import type { AxModelInfo } from '../types.js';

import { AxAIRekaModel } from './types.js';
/**
 * OpenAI: Model information
 */
export const axModelInfoReka: AxModelInfo[] = [
  {
    name: AxAIRekaModel.RekaFlash3,
    contextWindow: 65_536,
    supported: { structuredOutputs: true, showThoughts: true },
    modalities: { input: ['text'], output: ['text'] },
  },
  {
    name: AxAIRekaModel.RekaEdge2603,
    currency: 'usd',
    promptTokenCostPer1M: 0.1,
    completionTokenCostPer1M: 0.1,
    contextWindow: 16_384,
    maxTokens: 16_384,
  },
  {
    name: AxAIRekaModel.RekaCore,
    currency: 'usd',
    promptTokenCostPer1M: 3,
    completionTokenCostPer1M: 15,
  },
  {
    name: AxAIRekaModel.RekaFlash,
    currency: 'usd',
    promptTokenCostPer1M: 0.8,
    completionTokenCostPer1M: 2,
  },
  {
    name: AxAIRekaModel.RekaEdge,
    currency: 'usd',
    promptTokenCostPer1M: 0.4,
    completionTokenCostPer1M: 1,
  },
];

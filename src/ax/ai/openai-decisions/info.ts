import type { AxModelInfo } from '../types.js';
import { AxAIOpenAIDecisionsModel } from './types.js';
/** https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability */
export const axModelInfoOpenAIDecisions: AxModelInfo[] = [
  {
    name: AxAIOpenAIDecisionsModel.GPT6Luna,
    promptTokenCostPer1M: 0.1,
    completionTokenCostPer1M: 0,
    cacheReadTokenCostPer1M: 0.01,
    cacheWriteTokenCostPer1M: 0.125,
  },
];

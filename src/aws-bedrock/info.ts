/**
 * Bedrock model information (pricing, limits, features)
 */

import type {
  AxModelInfo,
  AxServiceTier,
  AxStructuredOutputRung,
} from '@ax-llm/ax';
import { AxAIBedrockEmbedModel, AxAIBedrockModel } from './types.js';

export type AxAIBedrockThinkingMode =
  | 'none'
  | 'budget'
  | 'adaptive'
  | 'provider';

export type AxAIBedrockModelCapabilities = {
  family: 'claude' | 'gpt';
  functions: boolean;
  streaming: boolean;
  functionCot: boolean;
  images: boolean;
  files: boolean;
  cacheTTLs: readonly ('5m' | '1h')[];
  thinking: AxAIBedrockThinkingMode;
  thinkingDefault: boolean;
  thinkingAlwaysOn: boolean;
  showThoughts: boolean;
  structuredOutputModes: readonly AxStructuredOutputRung[];
  nativeJsonSchemaStrict?: boolean;
  serviceTiers: readonly AxServiceTier[];
};

const claude = (
  overrides: Partial<AxAIBedrockModelCapabilities> = {}
): AxAIBedrockModelCapabilities => ({
  family: 'claude',
  functions: true,
  streaming: true,
  functionCot: true,
  images: true,
  files: true,
  cacheTTLs: ['5m'],
  thinking: 'budget',
  thinkingDefault: false,
  thinkingAlwaysOn: false,
  showThoughts: true,
  structuredOutputModes: ['function'],
  serviceTiers: ['standard'],
  ...overrides,
});

const gpt = (
  overrides: Partial<AxAIBedrockModelCapabilities> = {}
): AxAIBedrockModelCapabilities => ({
  family: 'gpt',
  functions: false,
  streaming: true,
  functionCot: false,
  images: false,
  files: false,
  cacheTTLs: [],
  thinking: 'none',
  thinkingDefault: false,
  thinkingAlwaysOn: false,
  showThoughts: false,
  structuredOutputModes: ['native'],
  serviceTiers: ['standard', 'flex', 'priority'],
  ...overrides,
});

// GPT-6 on Converse: tools and images work, reasoning effort is set through
// additionalModelRequestFields, and only the standard tier is accepted.
const gpt6 = (
  overrides: Partial<AxAIBedrockModelCapabilities> = {}
): AxAIBedrockModelCapabilities =>
  gpt({
    functions: true,
    images: true,
    thinking: 'provider',
    structuredOutputModes: ['native', 'function'],
    serviceTiers: ['standard'],
    ...overrides,
  });

/** Exact native-runtime capabilities verified per Bedrock model. */
export const axBedrockModelCapabilities: Readonly<
  Record<AxAIBedrockModel, AxAIBedrockModelCapabilities>
> = {
  [AxAIBedrockModel.ClaudeSonnet5]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    thinkingDefault: true,
    thinkingAlwaysOn: true,
  }),
  // Opus 5.5 rejects thinking.type=disabled, forced tool_choice (any/tool), and
  // output_config.format on Converse, so structured output uses json_object.
  [AxAIBedrockModel.ClaudeOpus55]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    thinkingDefault: true,
    thinkingAlwaysOn: true,
    structuredOutputModes: ['json_object'],
  }),
  // Sonnet 5.5 rejects the same Converse requests as Opus 5.5.
  [AxAIBedrockModel.ClaudeSonnet55]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    thinkingDefault: true,
    thinkingAlwaysOn: true,
    structuredOutputModes: ['json_object'],
  }),
  [AxAIBedrockModel.ClaudeSonnet55EU]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    thinkingDefault: true,
    thinkingAlwaysOn: true,
    structuredOutputModes: ['json_object'],
  }),
  // Haiku 5.5 thinks by default like Opus 5 and also accepts
  // output_config.format, so structured output can be native.
  [AxAIBedrockModel.ClaudeHaiku55]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    thinkingDefault: true,
    structuredOutputModes: ['native', 'function'],
  }),
  [AxAIBedrockModel.ClaudeHaiku55EU]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    thinkingDefault: true,
    structuredOutputModes: ['native', 'function'],
  }),
  [AxAIBedrockModel.ClaudeOpus5]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    thinkingDefault: true,
  }),
  [AxAIBedrockModel.ClaudeOpus48]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
  }),
  [AxAIBedrockModel.ClaudeSonnet46]: claude({
    cacheTTLs: ['5m', '1h'],
    thinking: 'adaptive',
    structuredOutputModes: ['native', 'function'],
  }),
  [AxAIBedrockModel.ClaudeHaiku45]: claude({
    cacheTTLs: ['5m', '1h'],
    structuredOutputModes: ['native', 'function'],
  }),
  [AxAIBedrockModel.ClaudeOpus45]: claude({
    cacheTTLs: ['5m', '1h'],
    structuredOutputModes: ['native', 'function'],
  }),
  [AxAIBedrockModel.ClaudeSonnet4]: claude(),
  [AxAIBedrockModel.Claude37Sonnet]: claude({ functionCot: false }),
  [AxAIBedrockModel.Claude35Sonnet]: claude({
    functionCot: false,
    cacheTTLs: [],
    thinking: 'none',
    showThoughts: false,
  }),
  [AxAIBedrockModel.GptOss120B]: gpt(),
  [AxAIBedrockModel.GptOss20B]: gpt(),
  [AxAIBedrockModel.Gpt6Sol]: gpt6(),
  [AxAIBedrockModel.Gpt6Luna]: gpt6(),
  // Astra rejects reasoning effort 'none'.
  [AxAIBedrockModel.Gpt6Astra]: gpt6({ thinkingAlwaysOn: true }),
  // GPT-6.1 Sol also rejects reasoning effort 'none', unlike GPT-6 Sol.
  [AxAIBedrockModel.Gpt61Sol]: gpt6({ thinkingAlwaysOn: true }),
  // GPT-6.2 Sol and Astra reject reasoning effort 'none' too.
  [AxAIBedrockModel.Gpt62Sol]: gpt6({ thinkingAlwaysOn: true }),
  [AxAIBedrockModel.Gpt62Astra]: gpt6({ thinkingAlwaysOn: true }),
  // GPT-6.3 Astra's Converse schema lists the same efforts, low to max.
  [AxAIBedrockModel.Gpt63Astra]: gpt6({
    thinkingAlwaysOn: true,
    nativeJsonSchemaStrict: true,
  }),
};

export function axGetBedrockModelCapabilities(
  model: AxAIBedrockModel
): AxAIBedrockModelCapabilities {
  const capabilities = axBedrockModelCapabilities[model];
  if (!capabilities) {
    throw new Error(`Unsupported Bedrock model: ${model}`);
  }
  return capabilities;
}

export const axModelInfoBedrock: AxModelInfo[] = [
  // ========================================================================
  // Claude Models
  // ========================================================================
  {
    name: AxAIBedrockModel.ClaudeSonnet5,
    currency: 'usd',
    promptTokenCostPer1M: 2.0,
    completionTokenCostPer1M: 10.0,
    maxTokens: 128000,
    contextWindow: 1000000,
    supported: {
      showThoughts: true,
      structuredOutputModes: ['function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeOpus55,
    currency: 'usd',
    promptTokenCostPer1M: 4.0,
    completionTokenCostPer1M: 20.0,
    maxTokens: 128000,
    contextWindow: 1000000,
    isExpensive: true,
    supported: {
      showThoughts: true,
      structuredOutputModes: ['json_object'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeSonnet55,
    currency: 'usd',
    maxTokens: 128000,
    contextWindow: 1000000,
    supported: {
      showThoughts: true,
      structuredOutputModes: ['json_object'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeSonnet55EU,
    currency: 'usd',
    maxTokens: 128000,
    contextWindow: 1000000,
    supported: {
      showThoughts: true,
      structuredOutputModes: ['json_object'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeHaiku55,
    currency: 'usd',
    maxTokens: 128000,
    contextWindow: 1000000,
    notSupported: { temperature: true, topP: true },
    supported: {
      showThoughts: true,
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeHaiku55EU,
    currency: 'usd',
    maxTokens: 128000,
    contextWindow: 1000000,
    notSupported: { temperature: true, topP: true },
    supported: {
      showThoughts: true,
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeOpus5,
    currency: 'usd',
    promptTokenCostPer1M: 5.0,
    completionTokenCostPer1M: 25.0,
    maxTokens: 128000,
    contextWindow: 1000000,
    isExpensive: true,
    supported: {
      showThoughts: true,
      structuredOutputModes: ['function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeOpus48,
    currency: 'usd',
    promptTokenCostPer1M: 5.0,
    completionTokenCostPer1M: 25.0,
    maxTokens: 128000,
    contextWindow: 1000000,
    isExpensive: true,
    supported: {
      showThoughts: true,
      structuredOutputModes: ['function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeSonnet46,
    currency: 'usd',
    promptTokenCostPer1M: 3.0,
    completionTokenCostPer1M: 15.0,
    maxTokens: 64000,
    contextWindow: 1000000,
    supported: {
      showThoughts: true,
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeHaiku45,
    currency: 'usd',
    promptTokenCostPer1M: 1.0,
    completionTokenCostPer1M: 5.0,
    maxTokens: 64000,
    contextWindow: 200000,
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeOpus45,
    currency: 'usd',
    promptTokenCostPer1M: 5.0,
    completionTokenCostPer1M: 25.0,
    maxTokens: 64000,
    contextWindow: 200000,
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.ClaudeSonnet4,
    currency: 'usd',
    promptTokenCostPer1M: 3.0,
    completionTokenCostPer1M: 15.0,
    maxTokens: 64000,
    contextWindow: 200000,
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputModes: ['function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Claude37Sonnet,
    currency: 'usd',
    promptTokenCostPer1M: 3.0,
    completionTokenCostPer1M: 15.0,
    maxTokens: 64000,
    contextWindow: 200000,
    supported: {
      thinkingBudget: true,
      showThoughts: true,
      structuredOutputModes: ['function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Claude35Sonnet,
    currency: 'usd',
    promptTokenCostPer1M: 3.0,
    completionTokenCostPer1M: 15.0,
    maxTokens: 8192,
    contextWindow: 200000,
    isDeprecated: true,
    deprecatedOn: '2026-07-30',
    supported: {
      structuredOutputModes: ['function'],
      serviceTiers: ['standard'],
    },
  },

  // ========================================================================
  // GPT OSS Models
  // ========================================================================
  {
    name: AxAIBedrockModel.GptOss120B,
    currency: 'usd',
    promptTokenCostPer1M: 0.5,
    completionTokenCostPer1M: 1.5,
    maxTokens: 16384,
    contextWindow: 128000,
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native'],
      serviceTiers: ['standard', 'flex', 'priority'],
    },
  },
  {
    name: AxAIBedrockModel.GptOss20B,
    currency: 'usd',
    promptTokenCostPer1M: 0.25,
    completionTokenCostPer1M: 0.75,
    maxTokens: 16384,
    contextWindow: 128000,
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native'],
      serviceTiers: ['standard', 'flex', 'priority'],
    },
  },

  {
    name: AxAIBedrockModel.Gpt6Sol,
    currency: 'usd',
    maxTokens: 131072,
    notSupported: { temperature: true, topP: true },
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Gpt6Luna,
    currency: 'usd',
    maxTokens: 131072,
    notSupported: { temperature: true, topP: true },
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Gpt6Astra,
    currency: 'usd',
    maxTokens: 131072,
    notSupported: { temperature: true, topP: true },
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Gpt61Sol,
    currency: 'usd',
    maxTokens: 131072,
    contextWindow: 1000000,
    notSupported: { temperature: true, topP: true },
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Gpt62Sol,
    currency: 'usd',
    maxTokens: 128000,
    contextWindow: 1050000,
    notSupported: { temperature: true, topP: true },
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Gpt62Astra,
    currency: 'usd',
    maxTokens: 128000,
    contextWindow: 1050000,
    notSupported: { temperature: true, topP: true },
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },
  {
    name: AxAIBedrockModel.Gpt63Astra,
    currency: 'usd',
    maxTokens: 130000,
    contextWindow: 1050000,
    notSupported: { temperature: true, topP: true },
    supported: {
      structuredOutputs: true,
      structuredOutputModes: ['native', 'function'],
      serviceTiers: ['standard'],
    },
  },

  // ========================================================================
  // Embed Models
  // ========================================================================
  {
    name: AxAIBedrockEmbedModel.TitanEmbedV2,
    currency: 'usd',
    promptTokenCostPer1M: 0.02,
    completionTokenCostPer1M: 0,
    maxTokens: 8192,
    contextWindow: 8192,
  },
];

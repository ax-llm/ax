import { getModelInfo } from '../../dsp/modelinfo.js';
import type { AxAPI } from '../../util/apicall.js';
import {
  AxAIRefusalError,
  AxAIServiceAuthenticationError,
  AxAIServiceStatusError,
} from '../../util/apicall.js';
import {
  type AxAIFeatures,
  AxBaseAI,
  axBaseAIDefaultConfig,
  warnDroppedSampling,
} from '../base.js';
import type {
  AxAICredentialProvider,
  AxAIInputModelList,
  AxAIServiceImpl,
  AxAIServiceOptions,
  AxChatRequest,
  AxChatResponse,
  AxChatResponseResult,
  AxChatResponseTextBlock,
  AxCitation,
  AxInternalChatRequest,
  AxModelConfig,
  AxModelInfo,
  AxThoughtBlockItem,
  AxTokenUsage,
} from '../types.js';
import { resolveVertexAIHost } from '../vertex.js';
import {
  createAnthropicDocument,
  getAnthropicDocument,
  validateAnthropicDocuments,
} from './documents.js';
import { axModelInfoAnthropic } from './info.js';
import {
  type AxAIAnthropicChatError,
  type AxAIAnthropicChatRequest,
  type AxAIAnthropicChatResponse,
  type AxAIAnthropicChatResponseDelta,
  type AxAIAnthropicConfig,
  type AxAIAnthropicContentBlockDeltaEvent,
  type AxAIAnthropicContentBlockStartEvent,
  type AxAIAnthropicEffortLevel,
  type AxAIAnthropicErrorEvent,
  type AxAIAnthropicMessageDeltaEvent,
  type AxAIAnthropicMessageStartEvent,
  AxAIAnthropicModel,
  type AxAIAnthropicOutputConfig,
  type AxAIAnthropicTaskBudget,
  type AxAIAnthropicThinkingWire,
  AxAIAnthropicVertexModel,
} from './types.js';

const ANTHROPIC_BASE_BETAS = [
  'structured-outputs-2025-11-13',
  'web-search-2025-03-05',
] as const;
const ANTHROPIC_FAST_MODE_BETA = 'fast-mode-2026-02-01';
const ANTHROPIC_TASK_BUDGET_BETA = 'task-budgets-2026-03-13';

const buildAnthropicBetaHeader = (extraBetas: readonly string[] = []): string =>
  [...new Set([...ANTHROPIC_BASE_BETAS, ...extraBetas])].join(', ');

/**
 * The HTTP status an Anthropic `error.type` corresponds to, or undefined for types that
 * aren't status errors (authentication, or unknown types treated as refusals). Shared by
 * the error-event mapper and the streaming-error classifier so both agree on the mapping.
 */
function anthropicErrorTypeToStatus(type: string): number | undefined {
  switch (type) {
    case 'overloaded_error':
      return 529;
    case 'api_error':
      return 500;
    case 'rate_limit_error':
      return 429;
    case 'invalid_request_error':
      return 400;
    case 'permission_error':
      return 403;
    case 'not_found_error':
      return 404;
    case 'request_too_large':
      return 413;
    default:
      return undefined;
  }
}

/**
 * Maps an Anthropic `type: 'error'` event to the right Ax error class so the balancer can fail
 * over on transient errors instead of hard-failing. These callbacks only run on HTTP-200 error
 * envelopes (e.g. the streaming `overloaded_error` SSE event), so the status is derived from
 * `error.type`; url/body aren't in scope, and the balancer only reads `.status`.
 */
function mapAnthropicErrorEvent(error: {
  type: string;
  message: string;
}): AxAIServiceStatusError | AxAIServiceAuthenticationError | AxAIRefusalError {
  if (error.type === 'authentication_error') {
    return new AxAIServiceAuthenticationError('', undefined, error);
  }
  const status = anthropicErrorTypeToStatus(error.type);
  if (status !== undefined) {
    return new AxAIServiceStatusError(status, error.type, '', undefined, error);
  }
  return new AxAIRefusalError(error.message);
}

/**
 * Anthropic reports two families of citations. URL citations (web search) carry a
 * `url`. Document citations (a PDF or plain-text document sent with the request)
 * carry a `type` plus offsets into that document instead of a URL. Only the first
 * family used to survive the response mapper, so `char_location`, `page_location`,
 * and `content_block_location` citations never reached callers — even though the
 * cited span is the whole point of enabling citations on a document.
 */
function mapAnthropicCitation(value: unknown): AxCitation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const c = value as Record<string, unknown>;
  const citation: AxCitation = {};

  if (typeof c.url === 'string' && c.url.length > 0) {
    citation.url = c.url;
  }
  if (typeof c.title === 'string') {
    citation.title = c.title;
  }
  if (typeof c.cited_text === 'string') {
    citation.snippet = c.cited_text;
  }

  const type = c.type;
  if (
    type === 'char_location' ||
    type === 'page_location' ||
    type === 'content_block_location'
  ) {
    citation.type = type;
    if (typeof c.document_index === 'number') {
      citation.documentIndex = c.document_index;
    }
    if (typeof c.document_title === 'string') {
      citation.documentTitle = c.document_title;
    }
    if (typeof c.file_id === 'string') citation.fileId = c.file_id;
    if (type === 'char_location') {
      if (typeof c.start_char_index === 'number') {
        citation.startCharIndex = c.start_char_index;
      }
      if (typeof c.end_char_index === 'number') {
        citation.endCharIndex = c.end_char_index;
      }
    } else if (type === 'page_location') {
      if (typeof c.start_page_number === 'number') {
        citation.startPageNumber = c.start_page_number;
      }
      if (typeof c.end_page_number === 'number') {
        citation.endPageNumber = c.end_page_number;
      }
    } else {
      if (typeof c.start_block_index === 'number') {
        citation.startBlockIndex = c.start_block_index;
      }
      if (typeof c.end_block_index === 'number') {
        citation.endBlockIndex = c.end_block_index;
      }
    }
  }

  return citation.url || citation.type ? citation : undefined;
}

const isClaudeOpus47OrLater = (model: string): boolean =>
  model.includes('claude-opus-4-7') || model.includes('claude-opus-4-8');

/** Sonnet 5 and its minor versions (Sonnet 5.5). */
const isClaude5 = (model: string): boolean => model.includes('claude-sonnet-5');

// Model ids arrive qualified (`publishers/anthropic/models/claude-opus-5`) or
// dated, so these match anywhere in the id. The boundaries avoid lookahead so
// the AxIR port, which runs on RE2, can mirror them exactly.

/**
 * A model family without its minor versions: `claude-opus-5` and its dated or
 * `@`-versioned snapshots, but not `claude-opus-5-5`.
 */
const familyPattern = (id: string): RegExp =>
  new RegExp(`${id}(?:$|[^0-9-]|-(?:[0-9]{3,}|[^0-9]))`);

/** One minor version: `claude-opus-5-5`, but not `claude-opus-5-50`. */
const versionPattern = (id: string): RegExp => new RegExp(`${id}(?:$|[^0-9])`);

const CLAUDE_OPUS_5 = familyPattern('claude-opus-5');
const CLAUDE_OPUS_5_5 = versionPattern('claude-opus-5-5');
const CLAUDE_FABLE_5 = familyPattern('claude-fable-5');
const CLAUDE_FABLE_5_1 = versionPattern('claude-fable-5-1');
const CLAUDE_FABLE_5_2 = versionPattern('claude-fable-5-2');
const CLAUDE_SONNET_5 = familyPattern('claude-sonnet-5');
const CLAUDE_SONNET_5_5 = versionPattern('claude-sonnet-5-5');
const CLAUDE_HAIKU_5_5 = versionPattern('claude-haiku-5-5');

/**
 * Models that use adaptive thinking + output_config.effort and reject the legacy
 * thinking.type.enabled / budget_tokens surface (Opus 4.6+, Sonnet 5, Fable 5+).
 */
const isAdaptiveThinkingModel = (model: string): boolean =>
  model.includes('claude-opus-4-6') ||
  isClaudeOpus47OrLater(model) ||
  isClaude5(model) ||
  CLAUDE_HAIKU_5_5.test(model) ||
  model.includes('claude-opus-5') ||
  model.includes('claude-fable-5');

/**
 * Models that deprecated sampling: any temperature other than 1, and any
 * top_p or top_k, is a 400 ("`temperature` is deprecated for this model").
 * Probed on the Messages API 2026-09-27: Opus 4.7+, Opus 5, Fable 5, Sonnet 5.
 */
const deprecatesSampling = (model: string): boolean =>
  isClaudeOpus47OrLater(model) ||
  isClaude5(model) ||
  CLAUDE_HAIKU_5_5.test(model) ||
  model.includes('claude-opus-5') ||
  model.includes('claude-fable-5');

/**
 * Models that answer 400 "`temperature` and `top_p` cannot both be specified
 * for this model" (their Anthropic model info sets
 * `notSupported.temperatureWithTopP`; probed 2026-09-27).
 */
const rejectsTemperatureWithTopP = (model: string): boolean =>
  getModelInfo({ model, modelInfo: axModelInfoAnthropic })?.notSupported
    ?.temperatureWithTopP === true;

/**
 * Models whose thinking cannot be switched off: `thinking.type.disabled` is a
 * 400, so the lowest effort is the closest Ax can get to `'none'`.
 */
const isThinkingAlwaysOn = (model: string): boolean =>
  CLAUDE_OPUS_5_5.test(model) ||
  CLAUDE_FABLE_5.test(model) ||
  CLAUDE_FABLE_5_1.test(model) ||
  CLAUDE_FABLE_5_2.test(model);

/**
 * Models that think when `thinking` is omitted, so turning thinking off has to
 * be explicit: `disabled`, or `between_tools` on Sonnet 5.5.
 */
const isThinkingOnByDefault = (model: string): boolean =>
  CLAUDE_OPUS_5.test(model) ||
  CLAUDE_SONNET_5.test(model) ||
  CLAUDE_SONNET_5_5.test(model) ||
  CLAUDE_HAIKU_5_5.test(model);

/**
 * Models whose off switch is `thinking.type.between_tools`: `disabled` is a
 * 400, and the model still writes short updates between tool calls, returned
 * as thinking blocks.
 */
const turnsThinkingOffBetweenTools = (model: string): boolean =>
  CLAUDE_SONNET_5_5.test(model);

/** Whether a thinking wire asks the model to think before it responds. */
const isThinkingOnWire = (
  wire: AxAIAnthropicThinkingWire | undefined
): boolean =>
  !!wire && wire.type !== 'disabled' && wire.type !== 'between_tools';

/**
 * The sampling fields to send. A default (the provider's temperature 0) keeps
 * its historical rule: only without a thinking wire and never on
 * adaptive-thinking models. An explicit value is sent when the Messages API
 * accepts it (probed 2026-09-27) and otherwise dropped with a one-time warning:
 * models that deprecated sampling take only temperature 1; the others take
 * every value with thinking off, and while thinking only temperature 1, top_p
 * of 0.95 or above, and no top_k. Models whose info sets
 * `notSupported.temperatureWithTopP` answer 400 to temperature and top_p
 * together, so after those limits an explicit top_p goes alone in place of
 * the default temperature, and loses to an explicit temperature with a
 * warning. Vertex was not probed, so there explicit values keep the
 * historical rule, and a dropped one is warned about.
 */
const anthropicSampling = ({
  model,
  probed,
  pairRejected,
  thinkingWire,
  explicit,
  temperature,
  topP,
  topK,
}: Readonly<{
  model: string;
  probed: boolean;
  pairRejected: boolean;
  thinkingWire: AxAIAnthropicThinkingWire | undefined;
  explicit: ReadonlySet<string>;
  temperature: number | undefined;
  topP: number | undefined;
  topK: number | undefined;
}>): { temperature?: number; top_p?: number; top_k?: number } => {
  const adaptive = isAdaptiveThinkingModel(model);
  const deprecated = deprecatesSampling(model);
  const thinking = isThinkingOnWire(thinkingWire);
  const historical = !thinkingWire && !adaptive;
  const out: { temperature?: number; top_p?: number; top_k?: number } = {};
  // Why a rejected explicit value was dropped.
  const reason = (onlyWhileThinking: string): string =>
    probed
      ? deprecated
        ? 'the model does not accept it'
        : onlyWhileThinking
      : adaptive
        ? 'the model does not accept it'
        : 'the model does not accept it while thinking';

  if (temperature !== undefined) {
    if (!explicit.has('temperature')) {
      if (historical) out.temperature = temperature;
    } else if (
      probed ? temperature === 1 || (!deprecated && !thinking) : historical
    ) {
      out.temperature = temperature;
    } else {
      warnDroppedSampling(
        model,
        'temperature',
        probed && deprecated
          ? 'the model accepts it only as 1'
          : reason('the model accepts it only as 1 while thinking')
      );
    }
  }
  if (topP !== undefined) {
    const accepted = probed
      ? !deprecated && (!thinking || topP >= 0.95)
      : !adaptive && (!thinkingWire || topP >= 0.95);
    if (accepted) {
      out.top_p = topP;
    } else if (explicit.has('topP')) {
      warnDroppedSampling(
        model,
        'topP',
        reason('the model accepts it only at 0.95 or above while thinking')
      );
    }
  }
  if (topK) {
    if (probed ? !deprecated && !thinking : historical) {
      out.top_k = topK;
    } else if (explicit.has('topK')) {
      warnDroppedSampling(
        model,
        'topK',
        reason('the model accepts it only with thinking off')
      );
    }
  }
  if (
    probed &&
    pairRejected &&
    out.temperature !== undefined &&
    out.top_p !== undefined
  ) {
    if (explicit.has('temperature')) {
      delete out.top_p;
      warnDroppedSampling(
        model,
        'topP',
        'the model accepts temperature or topP, not both'
      );
    } else {
      // The provider's default temperature gives way to the caller's top_p.
      delete out.temperature;
    }
  }
  return out;
};

/** Models that answer `tool_choice` of type `any` or `tool` with a 400. */
const rejectsForcedToolChoice = (model: string): boolean =>
  CLAUDE_OPUS_5_5.test(model) ||
  CLAUDE_SONNET_5_5.test(model) ||
  CLAUDE_FABLE_5_1.test(model) ||
  CLAUDE_FABLE_5_2.test(model);

/**
 * Models that keep a later `system` entry in place in the messages array
 * instead of having it hoisted into the top-level system prompt.
 */
const keepsMidConversationSystem = (model: string): boolean =>
  model.includes('claude-opus-4-8') ||
  CLAUDE_OPUS_5.test(model) ||
  CLAUDE_OPUS_5_5.test(model) ||
  CLAUDE_SONNET_5_5.test(model) ||
  CLAUDE_HAIKU_5_5.test(model) ||
  CLAUDE_FABLE_5.test(model) ||
  CLAUDE_FABLE_5_1.test(model) ||
  CLAUDE_FABLE_5_2.test(model);

const cleanSchemaForAnthropic = (schema: any): any => {
  if (!schema || typeof schema !== 'object') {
    return schema;
  }

  const cleaned = { ...schema };
  const schemaTypes = Array.isArray(cleaned.type)
    ? cleaned.type
    : [cleaned.type];
  const isNullableUnion =
    Array.isArray(cleaned.type) &&
    cleaned.type.length === 2 &&
    cleaned.type.includes('null');

  // Anthropic's structured-output validator rejects multi-type arrays
  // (e.g. type: ['object','array','string','number','boolean','null']).
  // Collapse to a permissive object so arbitrary JSON values still validate.
  if (
    Array.isArray(cleaned.type) &&
    cleaned.type.length > 1 &&
    !isNullableUnion
  ) {
    cleaned.type = 'object';
    cleaned.additionalProperties = true;
    delete cleaned.properties;
    delete cleaned.required;
    delete cleaned.items;
    return cleaned;
  }

  const isObjectType =
    cleaned.type === 'object' ||
    (isNullableUnion && schemaTypes.includes('object'));

  if (isObjectType) {
    if (!cleaned.properties || Object.keys(cleaned.properties).length === 0) {
      // Return as-is; callers already handle bare objects by adding dummy properties
      return cleaned;
    }
    if (cleaned.additionalProperties === undefined) {
      cleaned.additionalProperties = false;
    }
  }

  // Anthropic supports default, anyOf, allOf, const, enum.
  // We only remove fields that are definitely not supported or non-standard.
  delete cleaned.optional;

  // Anthropic's structured-output validator rejects validation keywords
  // (minimum/maximum on numbers, minLength/maxLength/pattern/format on strings,
  // minItems/maxItems on arrays). Strip them so the request is accepted; the
  // framework's response parser performs validation post-hoc.
  if (schemaTypes.includes('number') || schemaTypes.includes('integer')) {
    delete cleaned.minimum;
    delete cleaned.maximum;
    delete cleaned.exclusiveMinimum;
    delete cleaned.exclusiveMaximum;
    delete cleaned.multipleOf;
  }
  if (schemaTypes.includes('string')) {
    delete cleaned.minLength;
    delete cleaned.maxLength;
    delete cleaned.pattern;
    delete cleaned.format;
  }
  if (schemaTypes.includes('array')) {
    delete cleaned.minItems;
    delete cleaned.maxItems;
    delete cleaned.uniqueItems;
  }

  // Recursively clean properties
  if (cleaned.properties && typeof cleaned.properties === 'object') {
    cleaned.properties = Object.fromEntries(
      Object.entries(cleaned.properties).map(([key, value]) => [
        key,
        cleanSchemaForAnthropic(value),
      ])
    );
  }

  // Recursively clean items (for arrays)
  if (cleaned.items) {
    cleaned.items = cleanSchemaForAnthropic(cleaned.items);
  }

  // Recursively clean anyOf, allOf, oneOf
  if (Array.isArray(cleaned.anyOf)) {
    cleaned.anyOf = cleaned.anyOf.map((s: any) => cleanSchemaForAnthropic(s));
  }
  if (Array.isArray(cleaned.allOf)) {
    cleaned.allOf = cleaned.allOf.map((s: any) => cleanSchemaForAnthropic(s));
  }
  if (Array.isArray(cleaned.oneOf)) {
    cleaned.oneOf = cleaned.oneOf.map((s: any) => cleanSchemaForAnthropic(s));
  }

  return cleaned;
};

export const axAIAnthropicDefaultConfig = (): AxAIAnthropicConfig =>
  structuredClone({
    model: AxAIAnthropicModel.Claude55Haiku,
    maxTokens: 40000, // Ensure maxTokens is higher than highest thinking budget
    thinkingTokenBudgetLevels: {
      minimal: 1024,
      low: 5000,
      medium: 10000,
      high: 20000,
      highest: 32000,
    },
    effortLevelMapping: {
      minimal: 'low',
      low: 'low',
      medium: 'medium',
      high: 'high',
      highest: 'max',
    },
    ...axBaseAIDefaultConfig(),
  });

export const axAIAnthropicVertexDefaultConfig = (): AxAIAnthropicConfig =>
  structuredClone({
    model: AxAIAnthropicVertexModel.Claude55Haiku,
    maxTokens: 40000, // Ensure maxTokens is higher than highest thinking budget
    thinkingTokenBudgetLevels: {
      minimal: 1024,
      low: 5000,
      medium: 10000,
      high: 20000,
      highest: 32000,
    },
    effortLevelMapping: {
      minimal: 'low',
      low: 'low',
      medium: 'medium',
      high: 'high',
      highest: 'max',
    },
    ...axBaseAIDefaultConfig(),
  });

// Helper type to extract model keys from the models array
type ExtractModelKeys<T> = T extends readonly { key: infer K }[] ? K : never;

export interface AxAIAnthropicArgs<TModelKey = string> {
  name: 'anthropic';
  apiKey?: string | (() => Promise<string>);
  credentialProvider?: AxAICredentialProvider;
  projectId?: string;
  region?: string;
  config?: Readonly<Partial<AxAIAnthropicConfig>>;
  options?: Readonly<AxAIServiceOptions>;
  models?: AxAIInputModelList<
    AxAIAnthropicModel | AxAIAnthropicVertexModel,
    undefined,
    TModelKey
  >;
}

class AxAIAnthropicImpl
  implements
    AxAIServiceImpl<
      AxAIAnthropicModel | AxAIAnthropicVertexModel,
      unknown,
      AxAIAnthropicChatRequest,
      unknown,
      AxAIAnthropicChatResponse,
      AxAIAnthropicChatResponseDelta,
      unknown
    >
{
  private tokensUsed: AxTokenUsage | undefined;
  private currentPromptConfig?: AxAIServiceOptions;
  private usedStructuredOutput: boolean = false;

  constructor(
    private config: AxAIAnthropicConfig,
    private isVertex: boolean,
    private requestUpdater?: (
      request: AxAIAnthropicChatRequest,
      options: Readonly<AxAIServiceOptions>
    ) => AxAIAnthropicChatRequest,
    private readonly supportsToolChoiceNone = false,
    private readonly supportsExtendedMedia = false
  ) {}

  getTokenUsage(): AxTokenUsage | undefined {
    return this.tokensUsed;
  }

  getModelConfig(): AxModelConfig {
    const { config } = this;
    return {
      maxTokens: config.maxTokens ?? 4096,
      temperature: config.temperature,
      topP: config.topP,
      topK: config.topK,
      stream: config.stream,
      stopSequences: config.stopSequences,
      endSequences: config.endSequences,
      presencePenalty: config.presencePenalty,
      frequencyPenalty: config.frequencyPenalty,
      n: config.n,
      effort: config.effort,
      speed: config.speed,
      taskBudget: config.taskBudget,
    } as AxModelConfig;
  }

  validateChatReq = (
    req: Readonly<
      AxInternalChatRequest<AxAIAnthropicModel | AxAIAnthropicVertexModel>
    >
  ): void => {
    validateAnthropicDocuments(req, this.isVertex);
  };

  createChatReq = async (
    req: Readonly<
      AxInternalChatRequest<AxAIAnthropicModel | AxAIAnthropicVertexModel>
    >,
    config: Readonly<AxAIServiceOptions>
  ): Promise<[AxAPI, AxAIAnthropicChatRequest]> => {
    // Store config for use in response methods
    this.currentPromptConfig = config;

    const model = req.model;
    const modelStr = model as string;
    const stream = req.modelConfig?.stream ?? this.config.stream;

    let apiConfig: AxAPI;
    if (this.isVertex) {
      apiConfig = {
        name: stream
          ? `/models/${model}:streamRawPredict?alt=sse`
          : `/models/${model}:rawPredict`,
      };
    } else {
      apiConfig = {
        name: '/messages',
      };
    }

    let toolsChoice:
      | {
          tool_choice: {
            type: 'auto' | 'any' | 'none' | 'tool';
            name?: string;
          };
        }
      | undefined;

    if (req.functionCall && req.functions && req.functions.length > 0) {
      if (typeof req.functionCall === 'string') {
        switch (req.functionCall) {
          case 'auto':
            toolsChoice = { tool_choice: { type: 'auto' as const } };
            break;
          case 'required':
            toolsChoice = { tool_choice: { type: 'any' as const } };
            break;
          case 'none':
            if (!this.supportsToolChoiceNone) {
              throw new Error('functionCall none not supported');
            }
            toolsChoice = { tool_choice: { type: 'none' as const } };
            break;
        }
      } else if ('function' in req.functionCall) {
        toolsChoice = {
          tool_choice: {
            type: 'tool' as const,
            name: req.functionCall.function.name,
          },
        };
      } else {
        throw new Error('Invalid function call type, must be string or object');
      }
    }

    // Opus 5.5, Sonnet 5.5 and Fable 5.1 answer a forced choice with a 400.
    // Ax's own structured-output force is dropped, since these models return
    // the schema natively; a caller's explicit force is surfaced instead of
    // weakened.
    const forcedChoice = toolsChoice?.tool_choice;
    if (
      forcedChoice &&
      (forcedChoice.type === 'any' || forcedChoice.type === 'tool') &&
      rejectsForcedToolChoice(modelStr)
    ) {
      if (
        config.functionCallSource !== 'ax' ||
        forcedChoice.name !== '__axOutput'
      ) {
        throw new Error(
          `${modelStr} does not support explicitly forced tool choices; use functionCall 'auto'`
        );
      }
      toolsChoice = undefined;
    }

    // Detect if caching is enabled (any message or function has cache: true)
    // When caching is detected, Anthropic's automatic backward lookback means we should
    // always set cache_control on system and last tool for maximum cache reuse
    const cachingEnabled =
      req.chatPrompt.some((msg) => 'cache' in msg && msg.cache) ||
      req.functions?.some((fn) => fn.cache);

    const supportsMidConversationSystem =
      keepsMidConversationSystem(modelStr) &&
      (!this.isVertex ||
        CLAUDE_SONNET_5_5.test(modelStr) ||
        CLAUDE_HAIKU_5_5.test(modelStr));
    const firstNonSystemIndex = req.chatPrompt.findIndex(
      (msg) => msg.role !== 'system'
    );
    const leadingSystemEnd =
      firstNonSystemIndex === -1 ? req.chatPrompt.length : firstNonSystemIndex;

    // Cache system prompts - always cache last system message when caching is enabled.
    // Opus 4.8+ and Fable 5+ can preserve later system entries in the messages
    // array; older targets keep the historical Ax behavior and hoist all system
    // prompts.
    const systemMessages = (
      supportsMidConversationSystem
        ? req.chatPrompt.slice(0, leadingSystemEnd)
        : req.chatPrompt
    ).filter((msg) => msg.role === 'system');
    const system = systemMessages.map((msg, idx) => ({
      type: 'text' as const,
      text: msg.content,
      // Always cache last system message when caching is enabled (Anthropic auto-lookback)
      ...(msg.cache || (cachingEnabled && idx === systemMessages.length - 1)
        ? { cache_control: { type: 'ephemeral' as const } }
        : {}),
    }));

    const otherMessages = supportsMidConversationSystem
      ? req.chatPrompt.slice(leadingSystemEnd)
      : req.chatPrompt.filter((msg) => msg.role !== 'system');

    // Compose tools from request function definitions and static config tools
    const functionToolsFromReq: AxAIAnthropicChatRequest['tools'] | undefined =
      req.functions?.map((v, idx, arr) => {
        const dummyParameters = {
          type: 'object',
          properties: {
            dummy: {
              type: 'string',
              description: 'An optional dummy parameter, do not use',
            },
          },
          required: [],
        } as const;

        let input_schema = v.parameters
          ? cleanSchemaForAnthropic(v.parameters)
          : undefined;

        if (
          input_schema === undefined ||
          (input_schema &&
            typeof input_schema === 'object' &&
            Object.keys(input_schema).length === 0)
        ) {
          input_schema = { ...dummyParameters } as any;
        } else if (
          input_schema &&
          typeof input_schema === 'object' &&
          (input_schema as any).type === 'object' &&
          (!('properties' in (input_schema as any)) ||
            !(input_schema as any).properties ||
            Object.keys((input_schema as any).properties).length === 0)
        ) {
          input_schema = {
            ...(input_schema as any),
            properties: {
              dummy: {
                type: 'string',
                description: 'An optional dummy parameter, do not use',
              },
            },
            required: [],
          } as any;
        }

        return {
          name: v.name,
          description: v.description,
          input_schema,
          // Always cache last tool when caching is enabled (Anthropic auto-lookback)
          ...(v.cache || (cachingEnabled && idx === arr.length - 1)
            ? { cache_control: { type: 'ephemeral' as const } }
            : {}),
        };
      });

    const configToolsRaw = this.config.tools ?? [];
    const configToolsCleaned: AxAIAnthropicChatRequest['tools'] =
      configToolsRaw.map((tool: any) => {
        if (tool && typeof tool === 'object' && 'type' in tool) {
          // Server tools (e.g., web_search) are passed through as-is
          return tool;
        }
        // Function-style tools: ensure input_schema is cleaned
        return {
          name: tool.name,
          description: tool.description,
          input_schema: tool.input_schema
            ? cleanSchemaForAnthropic(tool.input_schema)
            : undefined,
          ...(tool.cache_control ? { cache_control: tool.cache_control } : {}),
        };
      });

    let tools: AxAIAnthropicChatRequest['tools'] | undefined = [
      ...(functionToolsFromReq ?? []),
      ...configToolsCleaned,
    ];

    if (tools.length === 0) {
      tools = undefined;
    }

    const maxTokens = req.modelConfig?.maxTokens ?? this.config.maxTokens;
    const stopSequences =
      req.modelConfig?.stopSequences ?? this.config.stopSequences;
    // modelConfig already carries the AI's own config; the base layer removed
    // the values the model's info marks unsupported.
    const temperature = req.modelConfig?.temperature;
    const topP = req.modelConfig?.topP;
    const topK = req.modelConfig?.topK;
    const n = req.modelConfig?.n ?? this.config.n;
    const directEffort = req.modelConfig?.effort ?? this.config.effort;
    const speed = req.modelConfig?.speed ?? this.config.speed;
    const taskBudget = req.modelConfig?.taskBudget ?? this.config.taskBudget;

    if (n && n > 1) {
      throw new Error('Anthropic does not support sampling (n > 1)');
    }

    // Model detection helpers
    const isOpus45 = (m: string) => m.includes('claude-opus-4-5');

    // Handle thinking configuration
    let thinkingWire: AxAIAnthropicThinkingWire | undefined;
    let outputConfig: AxAIAnthropicOutputConfig | undefined;

    // Override based on prompt-specific config
    if (config?.thinkingTokenBudget) {
      const levels = this.config.thinkingTokenBudgetLevels;
      const effortMap = this.config.effortLevelMapping;

      if (config.thinkingTokenBudget === 'none') {
        if (isThinkingAlwaysOn(modelStr)) {
          // Thinking cannot be disabled here; the lowest effort with the
          // reasoning summary hidden is the closest match.
          thinkingWire = { type: 'adaptive', display: 'omitted' };
          outputConfig = { effort: 'low' };
        } else if (turnsThinkingOffBetweenTools(modelStr)) {
          // The between-tool updates stay hidden, like any thought under 'none'.
          thinkingWire = { type: 'between_tools' };
          outputConfig = undefined;
        } else if (isThinkingOnByDefault(modelStr)) {
          // These models think when `thinking` is omitted, so switching it
          // off has to be explicit.
          thinkingWire = { type: 'disabled' };
          outputConfig = undefined;
        } else {
          // Disable thinking and effort entirely
          thinkingWire = undefined;
          outputConfig = undefined;
        }
      } else {
        const budgetLevel = config.thinkingTokenBudget as
          | 'minimal'
          | 'low'
          | 'medium'
          | 'high'
          | 'highest';

        if (isAdaptiveThinkingModel(modelStr)) {
          // Opus 4.6+, Sonnet 5: adaptive thinking + effort.
          // `display` defaults to "omitted" on Sonnet 5 / Opus 4.7+, dropping
          // the reasoning summary; request "summarized" (gated on showThoughts
          // like the response side) to restore it. Display-only — thinking is
          // run and billed the same either way.
          const display: 'summarized' | 'omitted' =
            config?.showThoughts === false ? 'omitted' : 'summarized';
          thinkingWire = { type: 'adaptive', display };
          const effort = effortMap?.[budgetLevel] ?? 'medium';
          outputConfig = { effort };
        } else if (isOpus45(modelStr)) {
          // Opus 4.5: use budget_tokens + effort (cap effort at 'high')
          const budgetTokens = levels?.[budgetLevel] ?? 10000;
          thinkingWire = { type: 'enabled', budget_tokens: budgetTokens };
          let effort: AxAIAnthropicEffortLevel =
            effortMap?.[budgetLevel] ?? 'medium';
          // Opus 4.5 doesn't support 'max' effort, cap to 'high'
          if (effort === 'max') {
            effort = 'high';
          }
          outputConfig = { effort };
        } else {
          // Other thinking models: use budget_tokens only, no effort
          const budgetTokens = levels?.[budgetLevel] ?? 10000;
          thinkingWire = { type: 'enabled', budget_tokens: budgetTokens };
        }
      }
    }

    if (directEffort) {
      const effort =
        isOpus45(modelStr) &&
        (directEffort === 'max' || directEffort === 'xhigh')
          ? 'high'
          : directEffort;
      outputConfig = { ...outputConfig, effort };
    }

    // Opus 5, Sonnet 5.5, and Haiku 5.5 only let thinking be switched off at effort
    // `high` or below.
    if (
      ((thinkingWire?.type === 'disabled' &&
        (CLAUDE_OPUS_5.test(modelStr) || CLAUDE_HAIKU_5_5.test(modelStr))) ||
        (thinkingWire?.type === 'between_tools' &&
          turnsThinkingOffBetweenTools(modelStr))) &&
      (outputConfig?.effort === 'xhigh' || outputConfig?.effort === 'max')
    ) {
      throw new Error(
        `${modelStr} cannot disable thinking at effort '${outputConfig.effort}'; use effort 'high' or below, or keep thinking on`
      );
    }

    if (taskBudget) {
      if (taskBudget.total < 20_000) {
        throw new Error(
          'Anthropic taskBudget.total must be at least 20000 tokens'
        );
      }
      if (this.isVertex) {
        throw new Error(
          'Anthropic task budgets are only supported on the first-party Anthropic API'
        );
      }
      outputConfig = {
        ...outputConfig,
        task_budget: taskBudget as AxAIAnthropicTaskBudget,
      };
    }

    const extraBetas: string[] = [];
    if (speed === 'fast') {
      if (this.isVertex) {
        throw new Error(
          'Anthropic fast mode is only supported on the first-party Anthropic API'
        );
      }
      extraBetas.push(ANTHROPIC_FAST_MODE_BETA);
    }
    if (taskBudget) {
      extraBetas.push(ANTHROPIC_TASK_BUDGET_BETA);
    }

    if (!this.isVertex && extraBetas.length > 0) {
      apiConfig.headers = {
        'anthropic-beta': buildAnthropicBetaHeader(extraBetas),
      };
    }

    // Alias for use in downstream logic (messages, request building)
    const thinkingEnabled = isThinkingOnWire(thinkingWire);

    const messages = createMessages(
      otherMessages,
      thinkingEnabled,
      this.supportsExtendedMedia
    );

    // If the outgoing messages include an assistant message that starts with a tool_use
    // block (i.e., we are pre-supplying a function call), Anthropic requires the final
    // assistant message to start with a thinking/redacted_thinking block when thinking
    // is enabled. Since we do not have a prior thinking block to echo here, disable thinking
    // for this request to comply with their requirement. Models that think by default
    // accept the replay as-is, and omitting the wire would not stop them thinking.
    const hasAssistantStartingWithToolUse = messages.some(
      (m) =>
        m.role === 'assistant' &&
        Array.isArray(m.content) &&
        m.content.length > 0 &&
        (m.content[0] as any)?.type === 'tool_use'
    );
    if (
      hasAssistantStartingWithToolUse &&
      !isThinkingAlwaysOn(modelStr) &&
      !isThinkingOnByDefault(modelStr)
    ) {
      thinkingWire = undefined;
      if (outputConfig) {
        const nextOutputConfig: AxAIAnthropicOutputConfig = {};
        if (directEffort && outputConfig.effort) {
          nextOutputConfig.effort = outputConfig.effort;
        }
        if (outputConfig.task_budget) {
          nextOutputConfig.task_budget = outputConfig.task_budget;
        }
        outputConfig =
          Object.keys(nextOutputConfig).length > 0
            ? nextOutputConfig
            : undefined;
      }
    }

    // Handle structured output via the GA output_config.format parameter
    this.usedStructuredOutput = false;
    if (req.responseFormat) {
      if (
        req.responseFormat.type === 'json_schema' &&
        req.responseFormat.schema
      ) {
        const schema =
          req.responseFormat.schema.schema || req.responseFormat.schema;

        outputConfig = {
          ...outputConfig,
          format: {
            type: 'json_schema',
            schema: cleanSchemaForAnthropic(schema),
          },
        };
        this.usedStructuredOutput = true;
      }
    }

    const sampling = anthropicSampling({
      model: modelStr,
      probed: !this.isVertex,
      pairRejected: rejectsTemperatureWithTopP(modelStr),
      thinkingWire,
      explicit: new Set(req.explicitSamplingKeys ?? []),
      temperature,
      topP,
      topK,
    });

    const reqValue: AxAIAnthropicChatRequest = {
      ...(this.isVertex
        ? { anthropic_version: 'vertex-2023-10-16' }
        : { model }),
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      ...(stopSequences && stopSequences.length > 0
        ? { stop_sequences: stopSequences }
        : {}),
      ...sampling,
      ...toolsChoice,
      ...(tools ? { tools } : {}),
      ...(stream ? { stream: true } : {}),
      ...(system.length > 0 ? { system } : {}),
      ...(thinkingWire ? { thinking: thinkingWire } : {}),
      ...(outputConfig ? { output_config: outputConfig } : {}),
      ...(speed === 'fast' ? { speed: 'fast' as const } : {}),
      messages,
    };

    return [
      apiConfig,
      this.requestUpdater ? this.requestUpdater(reqValue, config) : reqValue,
    ];
  };

  createChatResp = (
    resp: Readonly<AxAIAnthropicChatResponse | AxAIAnthropicChatError>
  ): AxChatResponse => {
    if (resp.type === 'error') {
      throw mapAnthropicErrorEvent(resp.error);
    }

    if (resp.stop_reason === 'refusal') {
      const text = resp.content
        .filter((block) => block.type === 'text')
        .map((block) => ('text' in block ? block.text : ''))
        .join('');
      const details = resp.stop_details ?? undefined;
      const message =
        details?.explanation ??
        (text.length > 0 ? text : 'Anthropic refused to fulfill this request');
      throw new AxAIRefusalError(
        message,
        resp.model,
        resp.id,
        details?.category,
        details?.explanation
      );
    }

    const finishReason = mapFinishReason(resp.stop_reason);

    // Determine if thoughts should be shown
    const showThoughts =
      this.currentPromptConfig?.thinkingTokenBudget !== 'none' &&
      this.currentPromptConfig?.showThoughts !== false;

    // Aggregate all content blocks into a single result to avoid mixing
    // thinking text into the normal content while still exposing function calls.
    let aggregatedContent = '';
    const aggregatedFunctionCalls: NonNullable<
      AxChatResponseResult['functionCalls']
    > = [];

    // Collect all thinking blocks separately to preserve their signatures
    const thinkingBlocks: AxThoughtBlockItem[] = [];

    // Collect citations from text blocks (citations are embedded here)
    const citations: NonNullable<AxChatResponseResult['citations']> = [];
    const textBlocks: AxChatResponseTextBlock[] = [];

    for (const [blockIndex, block] of resp.content.entries()) {
      switch (block.type) {
        case 'text': {
          aggregatedContent += block.text ?? '';
          const blockCitations: AxCitation[] = [];
          // Map citations if present on the text block
          if (Array.isArray((block as any).citations)) {
            for (const c of (block as any).citations) {
              const citation = mapAnthropicCitation(
                c as Record<string, unknown>
              );
              if (citation) {
                citations.push(citation);
                blockCitations.push(citation);
              }
            }
          }
          textBlocks.push({
            index: blockIndex,
            text: block.text ?? '',
            ...(blockCitations.length ? { citations: blockCitations } : {}),
          });
          break;
        }
        case 'thinking':
          // Store each thinking block separately with its signature
          {
            const thinking = (block as any).thinking ?? '';
            const signature = (block as any).signature;
            thinkingBlocks.push({
              data: thinking,
              encrypted: false,
              ...(typeof signature === 'string' ? { signature } : {}),
            });
          }
          break;
        case 'redacted_thinking':
          // Store each redacted thinking block separately with its signature
          {
            const data = (block as any).data ?? '';
            const signature = (block as any).signature;
            thinkingBlocks.push({
              data,
              encrypted: true,
              ...(typeof signature === 'string' ? { signature } : {}),
            });
          }
          break;
        case 'tool_use':
          aggregatedFunctionCalls.push({
            id: block.id,
            type: 'function',
            function: { name: block.name, params: block.input },
          });
          break;
      }
    }

    const result: AxChatResponseResult = {
      index: 0,
      id: resp.id,
      finishReason,
    };

    if (aggregatedContent) {
      result.content = aggregatedContent;
    }
    if (textBlocks.length) result.textBlocks = textBlocks;
    if (thinkingBlocks.length > 0) {
      // Store array of all thinking blocks with their signatures
      result.thoughtBlocks = thinkingBlocks;
      // Aggregate thought string for display purposes
      if (showThoughts) {
        result.thought = thinkingBlocks.map((b) => b.data).join('');
      }
    }
    if (aggregatedFunctionCalls.length > 0) {
      result.functionCalls = aggregatedFunctionCalls;
    }

    // When using native structured outputs via output_config.format,
    // the JSON response is returned in text content (not as a function call).
    // The text content is guaranteed to be valid JSON matching the schema.
    // The framework's processResponse will parse this JSON content automatically.
    if (citations.length > 0) {
      result.citations = citations;
    }

    const results = [result];

    this.tokensUsed = {
      promptTokens: resp.usage.input_tokens,
      completionTokens: resp.usage.output_tokens,
      totalTokens:
        resp.usage.input_tokens +
        resp.usage.output_tokens +
        (resp.usage.cache_creation_input_tokens || 0) +
        (resp.usage.cache_read_input_tokens || 0),
      cacheCreationTokens: resp.usage.cache_creation_input_tokens,
      cacheReadTokens: resp.usage.cache_read_input_tokens,
      speed: resp.usage.speed,
    };

    return { results, remoteId: resp.id };
  };

  // Classifies a streaming error event (delivered as an HTTP-200 SSE event) into its HTTP
  // status so the base layer can retry transient overloads with backoff before failover.
  classifyStreamErrorStatus = (
    resp: Readonly<AxAIAnthropicChatResponseDelta>
  ): number | undefined =>
    resp.type === 'error'
      ? anthropicErrorTypeToStatus(resp.error.type)
      : undefined;

  createChatStreamResp = (
    resp: Readonly<AxAIAnthropicChatResponseDelta>,
    state: object
  ): AxChatResponse => {
    if (!('type' in resp)) {
      throw new Error('Invalid Anthropic streaming event');
    }

    const sstate = state as {
      indexIdMap: Record<number, string>;
      remoteId?: string;
      textBlocks?: Record<number, AxChatResponseTextBlock>;
    };

    if (!sstate.indexIdMap) {
      sstate.indexIdMap = {};
    }
    sstate.textBlocks ??= {};
    const updateTextBlock = (
      blockIndex: number,
      text: string,
      citations: AxCitation[],
      start = false
    ): AxChatResponseTextBlock => {
      const previous = start ? undefined : sstate.textBlocks?.[blockIndex];
      const allCitations = [...(previous?.citations ?? []), ...citations];
      const block = {
        index: blockIndex,
        text: (previous?.text ?? '') + text,
        ...(allCitations.length ? { citations: allCitations } : {}),
      };
      sstate.textBlocks![blockIndex] = block;
      return {
        ...block,
        ...(block.citations
          ? { citations: block.citations.map((citation) => ({ ...citation })) }
          : {}),
      };
    };

    if (resp.type === 'error') {
      const { error } = resp as unknown as AxAIAnthropicErrorEvent;
      throw mapAnthropicErrorEvent(error);
    }

    const index = 0;

    if (resp.type === 'message_start') {
      const { message } = resp as unknown as AxAIAnthropicMessageStartEvent;
      const results = [{ index, content: '', id: message.id }];
      sstate.remoteId = message.id;

      this.tokensUsed = {
        promptTokens: message.usage?.input_tokens ?? 0,
        completionTokens: message.usage?.output_tokens ?? 0,
        totalTokens:
          (message.usage?.input_tokens ?? 0) +
          (message.usage?.output_tokens ?? 0) +
          (message.usage?.cache_creation_input_tokens ?? 0) +
          (message.usage?.cache_read_input_tokens ?? 0),
        cacheCreationTokens: message.usage?.cache_creation_input_tokens,
        cacheReadTokens: message.usage?.cache_read_input_tokens,
        speed: message.usage?.speed,
      };
      return { results, remoteId: message.id };
    }

    if (resp.type === 'content_block_start') {
      const { content_block: contentBlock } =
        resp as unknown as AxAIAnthropicContentBlockStartEvent;

      if (contentBlock.type === 'text') {
        const annos: NonNullable<AxChatResponseResult['citations']> = [];
        if (Array.isArray((contentBlock as any).citations)) {
          for (const c of (contentBlock as any).citations) {
            const citation = mapAnthropicCitation(c as Record<string, unknown>);
            if (citation) {
              annos.push(citation);
            }
          }
        }
        return {
          results: [
            {
              index,
              content: contentBlock.text,
              textBlocks: [
                updateTextBlock(
                  (resp as AxAIAnthropicContentBlockStartEvent).index,
                  contentBlock.text,
                  annos,
                  true
                ),
              ],
              ...(annos.length ? { citations: annos } : {}),
            },
          ],
          remoteId: sstate.remoteId,
        };
      }
      if (contentBlock.type === 'thinking') {
        // Determine if thoughts should be shown
        const showThoughts =
          this.currentPromptConfig?.thinkingTokenBudget !== 'none' &&
          this.currentPromptConfig?.showThoughts !== false;
        return {
          results: [
            {
              index,
              ...(showThoughts ? { thought: contentBlock.thinking } : {}),
              thoughtBlocks: [
                {
                  data: contentBlock.thinking,
                  encrypted: false,
                },
              ],
            },
          ],
        };
      }
      if (contentBlock.type === 'redacted_thinking') {
        return {
          results: [
            {
              index,
              thoughtBlocks: [{ data: contentBlock.data, encrypted: true }],
            },
          ],
        };
      }
      if (contentBlock.type === 'tool_use') {
        if (
          typeof contentBlock.id === 'string' &&
          typeof resp.index === 'number' &&
          !sstate.indexIdMap[resp.index]
        ) {
          sstate.indexIdMap[resp.index] = contentBlock.id;
          const functionCalls = [
            {
              id: contentBlock.id,
              type: 'function' as const,
              function: {
                name: contentBlock.name,
                params: '',
              },
            },
          ];
          return {
            results: [{ index, functionCalls }],
          };
        }
      }
      if (
        contentBlock.type === 'web_search_tool_result' ||
        contentBlock.type === 'server_tool_use'
      ) {
        return {
          results: [{ index, content: '' }],
        };
      }
    }

    if (resp.type === 'content_block_delta') {
      const { delta } = resp as unknown as AxAIAnthropicContentBlockDeltaEvent;
      // Emit standalone annotations when Anthropic streams citations separately
      if ((delta as any).type === 'citations_delta') {
        const c = (delta as any).citation;
        const citation = c
          ? mapAnthropicCitation(c as Record<string, unknown>)
          : undefined;
        if (citation) {
          const annos: NonNullable<AxChatResponseResult['citations']> = [
            citation,
          ];
          return {
            results: [
              {
                index,
                content: '',
                citations: annos,
                textBlocks: [
                  updateTextBlock(
                    (resp as AxAIAnthropicContentBlockDeltaEvent).index,
                    '',
                    annos
                  ),
                ],
              },
            ],
            remoteId: sstate.remoteId,
          };
        }
        return { results: [{ index, content: '' }], remoteId: sstate.remoteId };
      }
      if (delta.type === 'text_delta') {
        const annos: NonNullable<AxChatResponseResult['citations']> = [];
        if (Array.isArray((delta as any).citations)) {
          for (const c of (delta as any).citations) {
            const citation = mapAnthropicCitation(c);
            if (citation) annos.push(citation);
          }
        }
        return {
          results: [
            {
              index,
              content: delta.text,
              textBlocks: [
                updateTextBlock(
                  (resp as AxAIAnthropicContentBlockDeltaEvent).index,
                  delta.text,
                  annos
                ),
              ],
              ...(annos.length ? { citations: annos } : {}),
            },
          ],
        };
      }
      if (delta.type === 'thinking_delta') {
        // Determine if thoughts should be shown
        const showThoughts =
          this.currentPromptConfig?.thinkingTokenBudget !== 'none' &&
          this.currentPromptConfig?.showThoughts !== false;
        return {
          results: [
            {
              index,
              ...(showThoughts ? { thought: delta.thinking } : {}),
              thoughtBlocks: [{ data: delta.thinking, encrypted: false }],
            },
          ],
        };
      }
      if (delta.type === 'signature_delta') {
        return {
          results: [
            {
              index,
              thoughtBlocks: [
                {
                  data: '',
                  encrypted: false,
                  signature: delta.signature,
                },
              ],
            },
          ],
        };
      }
      if (delta.type === 'input_json_delta') {
        const id = sstate.indexIdMap[resp.index];
        if (!id) {
          return { results: [{ index, content: '' }] };
        }
        const functionCalls = [
          {
            id,
            type: 'function' as const,
            function: {
              name: '',
              params: delta.partial_json,
            },
          },
        ];
        return {
          results: [{ index, functionCalls }],
        };
      }
    }

    if (resp.type === 'message_delta') {
      const { delta, usage } =
        resp as unknown as AxAIAnthropicMessageDeltaEvent;

      // message_delta usage is cumulative and can carry the final input and
      // cache counts (for example with server tools); prefer them when present.
      const promptTokens =
        usage.input_tokens ?? this.tokensUsed?.promptTokens ?? 0;
      const cacheCreationTokens =
        usage.cache_creation_input_tokens ??
        this.tokensUsed?.cacheCreationTokens;
      const cacheReadTokens =
        usage.cache_read_input_tokens ?? this.tokensUsed?.cacheReadTokens;
      this.tokensUsed = {
        promptTokens,
        completionTokens: usage.output_tokens,
        totalTokens:
          promptTokens +
          usage.output_tokens +
          (cacheCreationTokens ?? 0) +
          (cacheReadTokens ?? 0),
        cacheCreationTokens,
        cacheReadTokens,
        speed: usage.speed ?? this.tokensUsed?.speed,
      };

      if (delta.stop_reason === 'refusal') {
        const details = delta.stop_details ?? undefined;
        throw new AxAIRefusalError(
          details?.explanation ?? 'Anthropic refused to fulfill this request',
          undefined,
          sstate.remoteId,
          details?.category,
          details?.explanation
        );
      }

      const results = [
        {
          index,
          content: '',
          finishReason: mapFinishReason(delta.stop_reason),
        },
      ];
      return { results };
    }

    return {
      results: [{ index, content: '' }],
    };
  };

  // Anthropic supports implicit caching via cache_control
  supportsImplicitCaching = (): boolean => true;
}

export class AxAIAnthropic<TModelKey = string> extends AxBaseAI<
  AxAIAnthropicModel | AxAIAnthropicVertexModel,
  unknown,
  AxAIAnthropicChatRequest,
  never,
  AxAIAnthropicChatResponse,
  AxAIAnthropicChatResponseDelta,
  never,
  TModelKey
> {
  // Static factory method for automatic type inference
  static create<const T extends AxAIAnthropicArgs<any>>(
    options: T
  ): T extends { models: infer M }
    ? AxAIAnthropic<ExtractModelKeys<M>>
    : AxAIAnthropic<string> {
    return new AxAIAnthropic(options) as any;
  }

  constructor({
    apiKey,
    credentialProvider,
    projectId,
    region,
    config,
    options,
    models,
    _profile,
  }: Readonly<
    Omit<AxAIAnthropicArgs<TModelKey>, 'name'> & {
      _profile?: {
        id: string;
        name: string;
        apiURL: string;
        headers: () => Promise<Record<string, string>>;
        defaultModel: string;
        modelInfo: ReadonlyArray<AxModelInfo>;
        supportFor: (model: string) => AxAIFeatures;
        requestUpdater?: (
          request: AxAIAnthropicChatRequest,
          options: Readonly<AxAIServiceOptions>
        ) => AxAIAnthropicChatRequest;
        supportsToolChoiceNone?: boolean;
      };
    }
  >) {
    const isVertex = projectId !== undefined && region !== undefined;

    let apiURL: string;
    let headers: () => Promise<Record<string, string>>;

    if (_profile) {
      apiURL = _profile.apiURL;
      headers = _profile.headers;
    } else if (projectId !== undefined && region !== undefined) {
      if (!apiKey && !credentialProvider) {
        throw new Error(
          'Anthropic Vertex API key or credential provider not set'
        );
      }
      if (apiKey && typeof apiKey !== 'function') {
        throw new Error(
          'Anthropic Vertex API key must be a function for token-based authentication'
        );
      }
      const host = resolveVertexAIHost(region);
      apiURL = `https://${host}/v1/projects/${projectId}/locations/${region}/publishers/anthropic/`;
      headers = async () => ({
        ...(typeof apiKey === 'function'
          ? { Authorization: `Bearer ${await apiKey()}` }
          : {}),
        'anthropic-beta': 'web-search-2025-03-05',
      });
    } else {
      if (!apiKey && !credentialProvider) {
        throw new Error('Anthropic API key or credential provider not set');
      }
      apiURL = 'https://api.anthropic.com/v1';
      headers = async () => ({
        'anthropic-version': '2023-06-01',
        'anthropic-beta': buildAnthropicBetaHeader(),
        ...(apiKey
          ? {
              'x-api-key':
                typeof apiKey === 'function' ? await apiKey() : apiKey,
            }
          : {}),
      });
    }

    const Config: AxAIAnthropicConfig = {
      ...axAIAnthropicDefaultConfig(),
      ...(_profile
        ? {
            model: _profile.defaultModel as
              | AxAIAnthropicModel
              | AxAIAnthropicVertexModel,
          }
        : {}),
      ...config,
    };

    const aiImpl = new AxAIAnthropicImpl(
      Config,
      isVertex,
      _profile?.requestUpdater,
      _profile?.supportsToolChoiceNone ?? false,
      _profile !== undefined
    );

    const supportFor = (
      model: AxAIAnthropicModel | AxAIAnthropicVertexModel
    ) => {
      if (_profile) return _profile.supportFor(String(model));
      const mi = getModelInfo<
        AxAIAnthropicModel | AxAIAnthropicVertexModel,
        undefined,
        TModelKey
      >({
        model,
        modelInfo: axModelInfoAnthropic,
        models,
      });
      const nativeStructuredOutputs = mi?.supported?.structuredOutputs ?? false;
      const structuredOutputModes =
        mi?.supported?.structuredOutputModes ??
        (nativeStructuredOutputs
          ? (['native', 'function'] as const)
          : (['function'] as const));
      return {
        functions: true,
        streaming: true,
        hasThinkingBudget: mi?.supported?.thinkingBudget ?? false,
        hasShowThoughts: mi?.supported?.showThoughts ?? false,
        structuredOutputs: structuredOutputModes.includes('native'),
        structuredOutputModes,
        functionCot: true,
        media: {
          documents: { supported: true, citations: true },
          images: {
            supported: true,
            formats: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
            maxSize: 5 * 1024 * 1024, // 5MB
            detailLevels: ['high', 'low', 'auto'] as (
              | 'high'
              | 'low'
              | 'auto'
            )[],
          },
          audio: {
            supported: false,
            formats: [],
            maxDuration: 0,
          },
          files: {
            supported: true,
            formats: ['application/pdf'],
            uploadMethod: 'inline' as const,
          },
          urls: {
            supported: false,
            webSearch: false,
            contextFetching: false,
          },
        },
        caching: {
          supported: true,
          types: ['ephemeral'] as ('ephemeral' | 'persistent')[],
          cacheBreakpoints: false, // Anthropic has automatic backward lookback
        },
        thinking: mi?.supported?.thinkingBudget ?? false,
        multiTurn: true,
      };
    };

    // Normalize per-model presets: allow provider-specific config on each model list item
    const normalizedModels = models?.map((item) => {
      const anyItem = item as any;
      const cfg = anyItem?.config as Partial<AxAIAnthropicConfig> | undefined;
      if (!cfg) return item;

      const modelConfig: Partial<AxModelConfig> = {};
      if (cfg.maxTokens !== undefined) modelConfig.maxTokens = cfg.maxTokens;
      if (cfg.temperature !== undefined)
        modelConfig.temperature = cfg.temperature;
      if (cfg.topP !== undefined) modelConfig.topP = cfg.topP as number;
      if (cfg.topK !== undefined) modelConfig.topK = cfg.topK as number;
      if (cfg.presencePenalty !== undefined)
        modelConfig.presencePenalty = cfg.presencePenalty as number;
      if (cfg.frequencyPenalty !== undefined)
        modelConfig.frequencyPenalty = cfg.frequencyPenalty as number;
      if (cfg.stopSequences !== undefined)
        modelConfig.stopSequences = cfg.stopSequences as string[];
      if ((cfg as any).endSequences !== undefined)
        (modelConfig as any).endSequences = (cfg as any).endSequences;
      if (cfg.stream !== undefined) modelConfig.stream = cfg.stream as boolean;
      if (cfg.n !== undefined) modelConfig.n = cfg.n as number;
      if (cfg.effort !== undefined) modelConfig.effort = cfg.effort;
      if (cfg.speed !== undefined) modelConfig.speed = cfg.speed;
      if (cfg.taskBudget !== undefined) modelConfig.taskBudget = cfg.taskBudget;

      const out: any = { ...anyItem };
      if (Object.keys(modelConfig).length > 0) {
        out.modelConfig = { ...(anyItem.modelConfig ?? {}), ...modelConfig };
      }

      // Map numeric thinking budget to closest Ax level
      const numericBudget = cfg.thinking?.thinkingTokenBudget;
      if (typeof numericBudget === 'number') {
        const levels = Config.thinkingTokenBudgetLevels;
        const candidates = [
          ['minimal', levels?.minimal ?? 1024],
          ['low', levels?.low ?? 5000],
          ['medium', levels?.medium ?? 10000],
          ['high', levels?.high ?? 20000],
          ['highest', levels?.highest ?? 32000],
        ] as const;
        let bestName: 'minimal' | 'low' | 'medium' | 'high' | 'highest' =
          'minimal';
        let bestDiff = Number.POSITIVE_INFINITY;
        for (const [name, value] of candidates) {
          const diff = Math.abs(numericBudget - value);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestName = name as typeof bestName;
          }
        }
        out.thinkingTokenBudget = bestName;
      }
      if (cfg.thinking?.includeThoughts !== undefined) {
        out.showThoughts = !!cfg.thinking.includeThoughts;
      }

      return out as typeof item;
    });

    super(aiImpl, {
      name: _profile?.name ?? 'Anthropic',
      apiURL,
      headers,
      modelInfo: _profile?.modelInfo ?? axModelInfoAnthropic,
      defaults: { model: Config.model },
      options,
      credentialProvider,
      profile: _profile?.id ?? 'anthropic',
      supportFor,
      models: normalizedModels ?? models,
    });
    this.setExplicitModelConfigKeys(config);
  }
}

type AnthropicMsg = AxAIAnthropicChatRequest['messages'][0];
type AnthropicMsgRoleUser = Extract<AnthropicMsg, { role: 'user' }>;
type AnthropicMsgRoleUserToolResult = Extract<
  AnthropicMsgRoleUser['content'][0],
  { type: 'tool_result' }
>;

function anthropicToolResultContent(
  msg: Extract<AxChatRequest['chatPrompt'][number], { role: 'function' }>
): AnthropicMsgRoleUserToolResult['content'] {
  if (!msg.content?.length) return msg.result;
  return msg.content.map((part) => {
    if (part.type === 'text') return { type: 'text' as const, text: part.text };
    if (part.type === 'image') {
      return {
        type: 'image' as const,
        source: {
          type: 'base64' as const,
          media_type: part.mimeType,
          data: part.image,
        },
      };
    }
    if (part.type === 'audio') {
      return {
        type: 'text' as const,
        text:
          part.transcription ??
          `[MCP audio result: ${part.mimeType ?? 'application/octet-stream'}]`,
      };
    }
    if (part.type === 'url') {
      return {
        type: 'text' as const,
        text:
          part.cachedContent ??
          [part.title, part.description, part.url].filter(Boolean).join('\n'),
      };
    }
    return {
      type: 'text' as const,
      text:
        part.extractedText ??
        `[MCP file result: ${part.filename ?? 'file'} (${part.mimeType})]`,
    };
  });
}

function createMessages(
  chatPrompt: Readonly<AxChatRequest['chatPrompt']>,
  _thinkingEnabled?: boolean,
  supportsExtendedMedia = false
): AxAIAnthropicChatRequest['messages'] {
  const items: AxAIAnthropicChatRequest['messages'] = chatPrompt.map((msg) => {
    switch (msg.role) {
      case 'system': {
        return {
          role: 'system' as const,
          content: msg.cache
            ? [
                {
                  type: 'text' as const,
                  text: msg.content,
                  cache_control: { type: 'ephemeral' as const },
                },
              ]
            : msg.content,
        };
      }
      case 'function': {
        const content: AnthropicMsgRoleUserToolResult[] = [
          {
            type: 'tool_result' as const,
            content: anthropicToolResultContent(msg),
            tool_use_id: msg.functionId,
            ...(msg.isError ? { is_error: true } : {}),
            ...(msg.cache
              ? { cache_control: { type: 'ephemeral' as const } }
              : {}),
          },
        ];

        return {
          role: 'user' as const,
          content,
        };
      }
      case 'user': {
        if (typeof msg.content === 'string') {
          return {
            role: 'user' as const,
            content: msg.cache
              ? [
                  {
                    type: 'text' as const,
                    text: msg.content,
                    cache_control: { type: 'ephemeral' as const },
                  },
                ]
              : msg.content,
          };
        }
        const content = msg.content.map((v) => {
          switch (v.type) {
            case 'text':
              return {
                type: 'text' as const,
                text: v.text,
                ...(v.cache
                  ? { cache_control: { type: 'ephemeral' as const } }
                  : {}),
              };
            case 'image':
              return {
                type: 'image' as const,
                source: {
                  type: 'base64' as const,
                  media_type: v.mimeType,
                  data: v.image,
                },
                ...(v.cache
                  ? { cache_control: { type: 'ephemeral' as const } }
                  : {}),
              };
            case 'audio':
              if (!supportsExtendedMedia)
                throw new Error('Invalid content type');
              return {
                type: 'audio' as const,
                source: {
                  type: 'base64' as const,
                  media_type: `audio/${v.format ?? 'wav'}`,
                  data: v.data,
                },
                ...(v.cache
                  ? { cache_control: { type: 'ephemeral' as const } }
                  : {}),
              };
            case 'document':
              return createAnthropicDocument(v);
            case 'file': {
              const document = getAnthropicDocument(v);
              if (document) return createAnthropicDocument(document);
              if (!supportsExtendedMedia)
                throw new Error('Invalid content type');
              const type = v.mimeType.startsWith('image/')
                ? ('image' as const)
                : v.mimeType.startsWith('video/')
                  ? ('video' as const)
                  : ('document' as const);
              return {
                type,
                source:
                  'fileUri' in v
                    ? { type: 'url' as const, url: v.fileUri }
                    : {
                        type: 'base64' as const,
                        media_type: v.mimeType,
                        data: v.data,
                      },
                ...(v.cache
                  ? { cache_control: { type: 'ephemeral' as const } }
                  : {}),
              };
            }
            case 'url':
              if (!supportsExtendedMedia)
                throw new Error('Invalid content type');
              return {
                type: 'text' as const,
                text:
                  v.cachedContent ??
                  [v.title, v.description, v.url].filter(Boolean).join('\n'),
                ...(v.cache
                  ? { cache_control: { type: 'ephemeral' as const } }
                  : {}),
              };
            default:
              throw new Error('Invalid content type');
          }
        });
        if (msg.cache && content.length > 0) {
          const lastIdx = content.length - 1;
          const lastBlock = content[lastIdx];
          if (
            lastBlock &&
            (lastBlock.type === 'text' || lastBlock.type === 'image')
          ) {
            content[lastIdx] = {
              ...lastBlock,
              cache_control: { type: 'ephemeral' as const },
            };
          }
        }
        return {
          role: 'user' as const,
          content,
        };
      }
      case 'assistant': {
        let content: Extract<
          AxAIAnthropicChatRequest['messages'][0],
          { role: 'assistant' }
        >['content'] = '';

        // Preserve prior thinking blocks from memory when available
        const preservedThinkingBlocks: (
          | { type: 'thinking'; thinking: string; signature?: string }
          | { type: 'redacted_thinking'; data: string; signature?: string }
        )[] = [];

        const blocks = (msg as any).thoughtBlocks as
          | AxThoughtBlockItem[]
          | undefined;
        if (Array.isArray(blocks) && blocks.length > 0) {
          for (const block of blocks) {
            if (block.encrypted) {
              preservedThinkingBlocks.push(
                block.signature
                  ? {
                      type: 'redacted_thinking',
                      data: block.data,
                      signature: block.signature,
                    }
                  : { type: 'redacted_thinking', data: block.data }
              );
            } else {
              preservedThinkingBlocks.push(
                block.signature
                  ? {
                      type: 'thinking',
                      thinking: block.data,
                      signature: block.signature,
                    }
                  : { type: 'thinking', thinking: block.data }
              );
            }
          }
        }

        // Preserve the canonical thought for callers that do not have the
        // richer signed block form. Existing thoughtBlocks remain authoritative
        // so Anthropic signatures are replayed unchanged when available.
        if (preservedThinkingBlocks.length === 0 && msg.thought) {
          preservedThinkingBlocks.push({
            type: 'thinking',
            thinking: msg.thought,
          });
        }

        if (typeof msg.content === 'string') {
          // Keep signed thinking blocks even when there is no visible text.
          if (preservedThinkingBlocks.length > 0) {
            content = [...preservedThinkingBlocks];
            if (msg.content.length > 0) {
              content.push({ type: 'text', text: msg.content });
            }
          } else {
            content = msg.content;
          }
        }
        if (typeof msg.functionCalls !== 'undefined') {
          content = msg.functionCalls.map((v) => {
            let input: object = {};
            if (typeof v.function.params === 'string') {
              const raw = v.function.params;
              if (raw.trim().length === 0) {
                input = {};
              } else {
                try {
                  input = JSON.parse(raw);
                } catch {
                  throw new Error(
                    `Failed to parse function params JSON: ${raw}`
                  );
                }
              }
            } else if (typeof v.function.params === 'object') {
              input = v.function.params as object;
            }
            return {
              type: 'tool_use' as const,
              id: v.id,
              name: v.function.name,
              input,
              ...(msg.cache
                ? { cache_control: { type: 'ephemeral' as const } }
                : {}),
            };
          });
          if (Array.isArray(content) && preservedThinkingBlocks.length > 0) {
            content = [
              ...preservedThinkingBlocks,
              ...(content as Extract<
                AxAIAnthropicChatRequest['messages'][0],
                { role: 'assistant' }
              >['content'] as any[]),
            ];
          }
        }

        // Add cache_control to the last content block (not the message itself). The
        // Anthropic API does not support cache_control on the message itself.
        if (msg.cache) {
          if (typeof content === 'string') {
            // Convert string to array with text block containing cache_control
            content = [
              {
                type: 'text' as const,
                text: content,
                cache_control: { type: 'ephemeral' as const },
              },
            ];
          } else if (Array.isArray(content) && content.length > 0) {
            // Add cache_control to the last text or tool_use block
            const lastIdx = content.length - 1;
            const lastBlock = content[lastIdx];
            if (lastBlock && lastBlock.type === 'text') {
              content[lastIdx] = {
                ...lastBlock,
                cache_control: { type: 'ephemeral' as const },
              };
            }
          }
        }

        return {
          role: 'assistant' as const,
          content,
        };
      }
      default:
        throw new Error('Invalid role');
    }
  });

  const merged = mergeAssistantMessages(items);
  return trimAssistantStringContent(merged);
}

// Anthropic and some others need this in non-streaming mode
function mergeAssistantMessages(
  messages: Readonly<AxAIAnthropicChatRequest['messages']>
): AxAIAnthropicChatRequest['messages'] {
  const mergedMessages: AxAIAnthropicChatRequest['messages'] = [];

  for (const [i, cur] of messages.entries()) {
    // Continue if not an assistant message or first message
    if (cur.role !== 'assistant') {
      mergedMessages.push(cur);
      continue;
    }

    // Merge current message with the previous one if both are from the assistant
    if (i > 0 && messages.at(i - 1)?.role === 'assistant') {
      const lastMessage = mergedMessages.pop();

      mergedMessages.push({
        ...(lastMessage ? lastMessage : {}),
        ...cur,
      });
    } else {
      mergedMessages.push(cur);
    }
  }

  return mergedMessages;
}

function trimAssistantStringContent(
  messages: Readonly<AxAIAnthropicChatRequest['messages']>
): AxAIAnthropicChatRequest['messages'] {
  return messages.map((m) => {
    if (m.role === 'assistant' && typeof m.content === 'string') {
      return { ...m, content: m.content.replace(/\s+$/, '') };
    }
    return m;
  });
}

function mapFinishReason(
  stopReason?: AxAIAnthropicChatResponse['stop_reason'] | null
): AxChatResponse['results'][0]['finishReason'] | undefined {
  if (!stopReason) {
    return undefined;
  }
  switch (stopReason) {
    case 'stop_sequence':
      return 'stop';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'length';
    case 'tool_use':
      return 'function_call';
    case 'refusal':
      return 'content_filter';
    case 'end_turn':
    case 'pause_turn':
      return 'stop';
    default:
      return 'stop';
  }
}

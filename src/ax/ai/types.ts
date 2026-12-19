import type { AxDecisionContext, AxDecisionField } from '../dsp/decision.js';
// ReadableStream is available globally in modern browsers and Node.js 16+

import type { Context, Meter, Tracer } from '@opentelemetry/api';
import type { AxAPI, RetryConfig } from '../util/apicall.js';
import type {
  AxAudioFormat,
  AxChatAudioConfig,
  AxChatAudioOutput,
  AxSpeechRequest,
  AxSpeechResponse,
  AxTranscriptionRequest,
  AxTranscriptionResponse,
} from './audio/types.js';
import type { AxAIFeatures } from './base.js';

export type {
  AxAudioFormat,
  AxAudioInput,
  AxChatAudioConfig,
  AxChatAudioOutput,
  AxSpeechConfig,
  AxSpeechRequest,
  AxSpeechResponse,
  AxTranscriptionRequest,
  AxTranscriptionResponse,
} from './audio/types.js';

/** Portable request-level inference service tiers. */
export type AxServiceTier = 'auto' | 'standard' | 'flex' | 'priority';

/** Normalized service tier that actually handled a request. */
export type AxAppliedServiceTier = Exclude<AxServiceTier, 'auto'> | 'batch';

/** Per-token pricing overrides for a non-standard service tier. */
export type AxServiceTierPricing = {
  promptTokenCostPer1M?: number;
  completionTokenCostPer1M?: number;
  cacheReadTokenCostPer1M?: number;
  cacheWriteTokenCostPer1M?: number;
  longContextPromptTokenCostPer1M?: number;
  longContextCompletionTokenCostPer1M?: number;
  longContextCacheReadTokenCostPer1M?: number;
  longContextCacheWriteTokenCostPer1M?: number;
};

export type AxAIInputModelList<TModel, TEmbedModel, TModelKey> =
  (AxAIModelListBase<TModelKey> & {
    isInternal?: boolean;
    /** Optional per-model config applied when this key is used (callers still override) */
    modelConfig?: Omit<AxModelConfig, 'model' | 'embedModel'>;
    /** Optional per-model options applied when this key is used (callers still override) */
    thinkingTokenBudget?: AxAIServiceOptions['thinkingTokenBudget'];
    showThoughts?: AxAIServiceOptions['showThoughts'];
    serviceTier?: AxAIServiceOptions['serviceTier'];
    stream?: AxAIServiceOptions['stream'];
    debug?: AxAIServiceOptions['debug'];
    useExpensiveModel?: AxAIServiceOptions['useExpensiveModel'];
    beta?: AxAIServiceOptions['beta'];
  } & ({ model: TModel } | { embedModel: TEmbedModel }))[];

export type AxAIModelListBase<TModelKey> = {
  key: TModelKey;
  description: string;
};

export type AxAIModelList<TModelKey> = (AxAIModelListBase<TModelKey> &
  ({ model: string } | { embedModel: string }))[];

export type AxModelInfo = {
  name: string;
  currency?: string;
  characterIsToken?: boolean;
  promptTokenCostPer1M?: number;
  completionTokenCostPer1M?: number;
  cacheReadTokenCostPer1M?: number;
  cacheWriteTokenCostPer1M?: number;
  /** Prompt token cost for requests exceeding longContextThreshold */
  longContextPromptTokenCostPer1M?: number;
  /** Completion token cost for requests exceeding longContextThreshold */
  longContextCompletionTokenCostPer1M?: number;
  /** Cache read token cost for requests exceeding longContextThreshold */
  longContextCacheReadTokenCostPer1M?: number;
  /** Total input token count (including cached) above which long-context rates apply */
  longContextThreshold?: number;
  /** Prompt token cost when a provider speed tier such as Anthropic fast mode is active. */
  fastPromptTokenCostPer1M?: number;
  /** Completion token cost when a provider speed tier such as Anthropic fast mode is active. */
  fastCompletionTokenCostPer1M?: number;
  /** Cache read token cost when a provider speed tier such as Anthropic fast mode is active. */
  fastCacheReadTokenCostPer1M?: number;
  /** Cache write token cost when a provider speed tier such as Anthropic fast mode is active. */
  fastCacheWriteTokenCostPer1M?: number;
  /** Token pricing overrides selected from the tier that actually served a request. */
  serviceTierPricing?: Partial<
    Record<'flex' | 'priority', AxServiceTierPricing>
  >;
  longContextCacheWriteTokenCostPer1M?: number;
  aliases?: string[];
  supported?: {
    thinkingBudget?: boolean;
    showThoughts?: boolean;
    structuredOutputs?: boolean;
    /** Ordered, verified structured-output strategies for this exact model. */
    structuredOutputModes?: readonly AxStructuredOutputRung[];
    /** Portable request tiers verified for this exact model. */
    serviceTiers?: readonly AxServiceTier[];
    /** Whether this model can return generated images from `chat()`. */
    imageOutput?: boolean;
    /** Public Ax operations verified for this exact model. */
    operations?: readonly ('chat' | 'transcribe')[];
    /**
     * Reasoning can be turned off (reasoning effort `none`), and the model
     * then accepts the sampling parameters listed in `notSupported`.
     */
    samplingWithoutReasoning?: boolean;
    /** The model does not reason when a request sets no reasoning effort. */
    reasoningOffByDefault?: boolean;
    /**
     * The model takes an explicit temperature of exactly 1, its default, where
     * `notSupported.temperature` (or reasoning) rejects other values.
     */
    temperatureOne?: boolean;
  };
  /**
   * Sampling parameters the model rejects. With
   * `supported.samplingWithoutReasoning` it rejects them only while it
   * reasons. Ax never sends a default value for them; it sends an explicit
   * value when the model accepts it for that request and otherwise drops it
   * with a one-time warning.
   */
  notSupported?: {
    temperature?: boolean;
    topP?: boolean;
    topK?: boolean;
    presencePenalty?: boolean;
    frequencyPenalty?: boolean;
    /**
     * The model takes temperature or topP but not both in one request. An
     * explicit topP with only the default temperature is sent alone; with an
     * explicit temperature too, Ax keeps the temperature and drops topP with
     * a one-time warning.
     */
    temperatureWithTopP?: boolean;
  };
  audio?: {
    input?: boolean;
    output?: boolean;
  };
  /** Exact provider-declared model input and output modalities. */
  modalities?: {
    input: readonly ('text' | 'image' | 'audio' | 'video' | 'pdf')[];
    output: readonly ('text' | 'image')[];
  };
  maxTokens?: number;
  isExpensive?: boolean;
  contextWindow?: number;
  isDeprecated?: boolean;
  /** ISO date (YYYY-MM-DD) the upstream provider will stop serving this model. */
  deprecatedOn?: string;
  /** Provider data-use policy that materially differs between model variants. */
  dataUse?: {
    providerTraining: 'not-used' | 'allowed';
    appliesTo?: readonly ('prompt' | 'completion')[];
  };
};

/** A concrete strategy Ax can use to obtain a typed structured result. */
export type AxStructuredOutputRung = 'native' | 'function' | 'json_object';

/** Structured-output selection policy. `auto` follows provider/model preference order. */
export type AxStructuredOutputMode = 'auto' | AxStructuredOutputRung;

export type AxAICredentialRequest = Readonly<{
  profile: string;
  operation:
    | 'chat'
    | 'models'
    | 'stream_chat'
    | 'embed'
    | 'responses'
    | 'transcribe'
    | 'speak'
    | 'realtime';
  method: string;
  url: string;
}>;

/** Supplies fresh authentication headers immediately before each HTTP attempt. */
export type AxAICredentialProvider = (
  request: AxAICredentialRequest
) => Promise<Record<string, string>>;

export type AxTokenUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  thoughtsTokens?: number;
  reasoningTokens?: number; // For O1-style models
  cacheCreationTokens?: number; // Cost of creating cache entries
  cacheReadTokens?: number; // Tokens read from cache (often free)
  serviceTier?: AxAppliedServiceTier; // Service level used
  speed?: 'standard' | 'fast'; // Provider speed tier used when reported
};

/**
 * Request-scoped attribution attached to normalized AI usage events.
 *
 * Keep identity and request metadata here instead of in process-global state so
 * concurrent multi-tenant calls cannot leak attribution across requests.
 */
export type AxUsageContext = {
  tenantId?: string;
  userId?: string;
  requestId?: string;
  runId?: string;
  parentRunId?: string;
  feature?: string;
  attributes?: Record<string, string | number | boolean>;
};

/**
 * Which part of an agent run a model request belongs to.
 *
 * `AxAgent` attaches one to every stage model call it makes, through
 * `AxAIServiceOptions.stageIdentity`, so an `AxAIService` can route,
 * meter or record calls by stage without reading the prompt. Ax sets it per
 * call; it is never inherited by child agents or tool calls, which carry their
 * own.
 */
export type AxStageIdentity = Readonly<{
  /** The agent's execution path: `root`, or `root/<child>` for a child agent. */
  agentId: string;
  /**
   * The pipeline stage, or `summarizer` for the agent's own trajectory and
   * tombstone summaries. Applications may add their own stage names.
   */
  stage: 'distiller' | 'executor' | 'responder' | 'summarizer' | (string & {});
  /** The same component id the agent's trace events use: `agent.stage.<stage>`. */
  componentId: string;
  /**
   * The stage's turn within this run, from 0. Retries of one turn share it.
   * For `summarizer`, the number of summarizer calls the run made before it.
   */
  turn: number;
  /** The run id from `usageContext.runId`, when the caller set one. */
  runId?: string;
}>;

/** A normalized usage event emitted once for a completed AI operation. */
export type AxUsageEvent = {
  operation: 'chat' | 'embed';
  ai: string;
  model: string;
  tokens: AxTokenUsage;
  context?: AxUsageContext;
  sessionId?: string;
  remoteId?: string;
  remoteRequestId?: string;
  remoteSessionId?: string;
  streaming: boolean;
};

/**
 * Best-effort global usage observer.
 *
 * Ax does not await observers before returning model results. Production
 * observers should synchronously enqueue the event into a durable pipeline.
 */
export type AxUsageObserver = (
  event: Readonly<AxUsageEvent>
) => void | Promise<void>;

/** Metadata available to the global guard before an Ax operation starts. */
export type AxBeforeExecutionEvent = Readonly<{
  operation:
    | 'gen'
    | 'agent'
    | 'flow'
    | 'chat'
    | 'embed'
    | 'speak'
    | 'transcribe';
  context: Readonly<AxUsageContext>;
  executionPath?: string;
  programId?: string;
  provider?: string;
  model?: string;
  streaming?: boolean;
}>;

/** Return false, throw, or reject to deny the operation. */
export type AxBeforeExecution = (
  event: AxBeforeExecutionEvent
) => boolean | void | Promise<boolean | void>;

/**
 * Configuration options for AI model behavior.
 *
 * These settings control how the model generates responses. They can be set
 * as defaults when creating an AI instance, or overridden per-request.
 *
 * @example
 * ```typescript
 * const config: AxModelConfig = {
 *   maxTokens: 2000,
 *   temperature: 0.7,
 *   topP: 0.9
 * };
 * ```
 */
export type AxModelConfig = {
  /**
   * Maximum number of tokens to generate in the response.
   *
   * **Token estimation guide:**
   * - ~750 tokens ≈ 1 page of English text
   * - ~100 tokens ≈ 75 words
   * - ~4 characters ≈ 1 token (English)
   *
   * Set higher for long-form content (articles, code), lower for concise
   * responses (classifications, short answers).
   *
   * @example 500 for short responses, 2000 for detailed explanations, 4000+ for long-form content
   */
  maxTokens?: number;

  /**
   * Controls randomness in generation. Range: 0 to 2.
   *
   * **Use case guide:**
   * - `0` - Deterministic, always picks most likely token. Best for factual Q&A,
   *   classification, code generation where consistency matters.
   * - `0.3-0.5` - Low creativity. Good for structured outputs, summaries.
   * - `0.7` - Balanced (default for most models). Good for general conversation.
   * - `1.0` - High creativity. Good for brainstorming, creative writing.
   * - `1.5-2.0` - Very high randomness. Often produces incoherent output.
   *
   * @default Varies by provider, typically 0.7-1.0
   */
  temperature?: number;

  /**
   * Nucleus sampling: only consider tokens with cumulative probability >= topP.
   * Range: 0 to 1.
   *
   * Lower values make output more focused and deterministic. Alternative to
   * temperature for controlling randomness.
   *
   * **Recommendation:** Adjust either temperature OR topP, not both.
   *
   * @example 0.1 for focused output, 0.9 for diverse output
   */
  topP?: number;

  /**
   * Only consider the top K most likely tokens at each step.
   *
   * Lower values (e.g., 10-40) make output more focused. Not supported by all
   * providers (OpenAI doesn't support this; Anthropic, Google do).
   *
   * @example 40 for focused output, 100 for more variety
   */
  topK?: number;

  /**
   * Penalizes tokens that have already appeared in the output.
   * Range: -2.0 to 2.0.
   *
   * Positive values reduce repetition by penalizing tokens that have appeared
   * at all, regardless of frequency. Useful for encouraging diverse vocabulary.
   *
   * - `0` - No penalty (default)
   * - `0.5-1.0` - Mild penalty, reduces obvious repetition
   * - `1.5-2.0` - Strong penalty, may hurt coherence
   *
   * @example 0.6 to reduce repetitive phrasing
   */
  presencePenalty?: number;

  /**
   * Penalizes tokens based on how frequently they've appeared.
   * Range: -2.0 to 2.0.
   *
   * Unlike presencePenalty, this scales with frequency: tokens that appear many
   * times get penalized more. Useful for preventing the model from repeating
   * the same phrases verbatim.
   *
   * @example 0.5 to discourage word/phrase repetition
   */
  frequencyPenalty?: number;

  /**
   * Sequences that will stop generation when encountered.
   *
   * The model stops generating as soon as any stop sequence is produced.
   * The stop sequence itself is NOT included in the output.
   *
   * @example ['\\n\\n', 'END', '---'] to stop at double newlines or markers
   */
  stopSequences?: string[];

  /**
   * Similar to stopSequences, but the sequence IS included in the output.
   *
   * @example ['</answer>'] to include closing tag in output
   */
  endSequences?: string[];

  /**
   * Enable streaming responses for real-time output.
   *
   * When true, the response is returned as a stream of chunks, allowing
   * you to display partial results as they're generated.
   */
  stream?: boolean;

  /** Conversational audio input/output configuration for chat models. */
  audio?: AxChatAudioConfig;

  /**
   * Number of completions to generate for each prompt.
   *
   * Generates multiple independent responses. Useful with result pickers
   * to select the best response. Increases cost proportionally.
   *
   * @example 3 to generate three alternatives and pick the best
   */
  n?: number;

  /** Provider reasoning/effort hint. Currently used by Anthropic. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';

  /** Provider speed tier. Currently used by Anthropic fast mode. */
  speed?: 'standard' | 'fast';

  /** Advisory full-task token budget. Currently used by Anthropic Opus task budgets. */
  taskBudget?: {
    type: 'tokens';
    total: number;
    remaining?: number;
  };
};

export type AxFunctionHandler = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  args?: any,
  extra?: Readonly<{
    sessionId?: string;
    traceId?: string;
    debug?: boolean;
    ai?: AxAIService;
    control?: import('../dsp/runControl.js').AxRunControl;
    executionPath?: string;
    usageContext?: AxUsageContext;
    step?: import('../dsp/types.js').AxStepContext;
    abortSignal?: AbortSignal;
    protocol?: AxAgentCompletionProtocol;
    /** Immutable event provenance for autonomous or resumed execution. */
    eventContext?: import('../event/types.js').AxEventContext;
    /** @internal Shared native MCP state for nested programmable functions. */
    _mcpExecutionContext?: import('../mcp/execution.js').AxMCPExecutionContext;
  }>
) => unknown;

export type AxAgentCompletionProtocol = Readonly<{
  final: (...args: unknown[]) => never;
  askClarification: (...args: unknown[]) => never;
  guideAgent: (guidance: string) => never;
  success: (message: string) => Promise<void>;
  failed: (message: string) => Promise<void>;
}>;

export type AxFunctionJSONSchema = {
  description?: string;
  type: string | string[];
  properties?: Record<
    string,
    AxFunctionJSONSchema & {
      enum?: string[];
      description: string;
    }
  >;
  required?: string[];
  items?: AxFunctionJSONSchema;
  enum?: string[];
  title?: string;
  additionalProperties?: boolean;
};

export type AxFunction = {
  /**
   * AxAgent pauses for model interpretation after results by default.
   * Use `data` only for results whose documented contract permits deterministic
   * processing and chaining without a new model decision. Does not affect AxGen.
   */
  resultPolicy?: 'inspect' | 'data';
  /** Background tools permit independent model work while they execute. */
  execution?: 'blocking' | 'background';
  name: string;
  description: string;
  componentId?: string;
  parameters?: AxFunctionJSONSchema;
  returns?: AxFunctionJSONSchema;
  namespace?: string;
  /** Native protocol identity retained independently of provider tool names. */
  protocol?:
    | {
        kind: 'mcp';
        namespace: string;
        name: string;
        annotations?: Record<string, unknown>;
        meta?: Record<string, unknown>;
      }
    | {
        kind: 'ucp';
        namespace: string;
        name: string;
        meta?: Record<string, unknown>;
      };
  func: AxFunctionHandler;
};

export type AxFunctionResult = Extract<
  AxChatRequest['chatPrompt'][number],
  { role: 'function' }
> & { index: number };

/** Single thinking block item with its signature */
export type AxThoughtBlockItem = {
  data: string;
  encrypted: boolean;
  signature?: string;
  /** Provider output-item identifier required for stateless replay. */
  id?: string;
  /** Human-readable reasoning summary, separate from encrypted provider state. */
  summary?: string;
  /** Opaque encrypted reasoning state returned by Responses-style APIs. */
  encryptedContent?: string;
  /** Output phase used to preserve reasoning/tool ordering across replay. */
  phase?: 'commentary' | 'final_answer';
};

/** Generated image returned by an image-capable model through `chat()`. */
export type AxChatImageOutput = {
  id?: string;
  data?: string;
  url?: string;
  mimeType?: string;
  isDelta?: boolean;
};

export type AxChatResponseResult = {
  /** Trusted decision adapter evidence, never model-authored JSON. */
  decisionContext?: AxDecisionContext;
  index: number;
  content?: string;
  /** Text blocks with their own citations. Streaming updates replace a block by index. */
  textBlocks?: AxChatResponseTextBlock[];
  /** Responses-style output phase for commentary/final-answer ordering. */
  phase?: 'commentary' | 'final_answer';
  thought?: string;
  /** Array of thinking blocks, each with its own signature */
  thoughtBlocks?: AxThoughtBlockItem[];
  name?: string;
  /** Latest provider-reported amount of realtime audio processed. */
  audioProcessedMs?: number;
  /** Replace the previous snapshot for this result id; content contains only finalized speech. */
  transcript?: { text: string; isFinal: boolean };
  id?: string;
  audio?: AxChatAudioOutput;
  images?: AxChatImageOutput[];
  functionCalls?: {
    id: string;
    type: 'function';
    function: { name: string; params?: string | object };
  }[];
  citations?: AxCitation[];
  finishReason?:
    | 'stop'
    | 'length'
    | 'function_call'
    | 'content_filter'
    | 'error';
  logprobs?: {
    content?: {
      token: string;
      logprob: number;
      topLogprobs?: { token: string; logprob: number }[];
    }[];
  };
};

/** A provider response text block, preserving the text supported by its citations. */
export type AxChatResponseTextBlock = {
  index: number;
  text: string;
  citations?: AxCitation[];
};

/** Sources accepted by Anthropic document inputs. Text data is plain UTF-8 text. */
export type AxDocumentSource =
  | { type: 'text'; data: string }
  | { type: 'base64'; mediaType: 'application/pdf'; data: string }
  | { type: 'url'; url: string }
  | { type: 'file'; fileId: string }
  | { type: 'content'; content: { type: 'text'; text: string }[] };

/** Metadata for a document supplied to the model, distinct from output citations. */
export type AxDocumentOptions = {
  title?: string;
  context?: string;
  citations?: { enabled: boolean };
  cache?: boolean;
};

/** Native document input; usable as a file signature value or a document chat part. */
export type AxDocumentInput = AxDocumentOptions & {
  source: AxDocumentSource;
};

/** Existing file inputs also accept document metadata on Anthropic. */
export type AxFileInput =
  | AxDocumentInput
  | (AxDocumentOptions & {
      mimeType: string;
      filename?: string;
      extractedText?: string;
    } & ({ data: string } | { fileUri: string }));

// Normalized citation shape used across providers
export type AxCitation = {
  /**
   * Source URL. Present for URL citations (Gemini grounding, Anthropic web
   * search). Absent for Anthropic document citations, which point into a
   * document supplied with the request instead of at a web page.
   */
  url?: string;
  title?: string;
  description?: string;
  license?: string;
  publicationDate?: string;
  snippet?: string;
  /** File Search multimodal (Gemini, May 2026): media chunk id. */
  mediaId?: string;
  /** File Search multimodal (Gemini, May 2026): page numbers cited within the source. */
  pageNumbers?: number[];
  /**
   * Location kind, as reported by the provider. Anthropic document citations
   * use `char_location`, `page_location`, or `content_block_location`; URL
   * citations leave this unset.
   */
  type?: 'char_location' | 'page_location' | 'content_block_location';
  /** Position of the cited document in the request's document list. */
  documentIndex?: number;
  /** Title of the cited document, when the request supplied one. */
  documentTitle?: string;
  /** Provider file identifier, when the cited document came from the Files API. */
  fileId?: string;
  /** `char_location`: first character of the cited span. */
  startCharIndex?: number;
  /** `char_location`: one past the last character of the cited span. */
  endCharIndex?: number;
  /** `page_location`: first page of the cited span (1-based). */
  startPageNumber?: number;
  /** `page_location`: one past the last page of the cited span. */
  endPageNumber?: number;
  /** `content_block_location`: first block of the cited span (0-based). */
  startBlockIndex?: number;
  /** `content_block_location`: one past the last block of the cited span. */
  endBlockIndex?: number;
};

export type AxModelUsage = {
  ai: string;
  model: string;
  tokens?: AxTokenUsage;
  citations?: AxCitation[];
};

export type AxDebugChatResponseUsage = AxModelUsage & {
  systemPromptCharacters?: number;
  exampleChatContextCharacters?: number;
  mutableChatContextCharacters?: number;
  chatContextCharacters?: number;
  totalPromptCharacters?: number;
  estimatedCost?: number;
};

export type AxProviderMetadata = Record<string, Record<string, unknown>>;

export type AxChatResponse = {
  /** Ax-local session identifier used for conversation tracking and memory isolation. */
  sessionId?: string;
  /** Provider response/message/completion identifier. */
  remoteId?: string;
  /** Provider request identifier, usually from response headers. */
  remoteRequestId?: string;
  /** Provider conversation/session identifier when distinct from Ax's local sessionId. */
  remoteSessionId?: string;
  /** Provider-specific metadata that should flow through adapters. */
  providerMetadata?: AxProviderMetadata;
  results: readonly AxChatResponseResult[];
  modelUsage?: AxModelUsage;
};

export type AxEmbedResponse = {
  /** Provider response/embedding request identifier when available. */
  remoteId?: string;
  /** Ax-local session identifier used for conversation tracking. */
  sessionId?: string;
  /** Provider request identifier, usually from response headers. */
  remoteRequestId?: string;
  /** Provider conversation/session identifier when distinct from Ax's local sessionId. */
  remoteSessionId?: string;
  /** Provider-specific metadata that should flow through adapters. */
  providerMetadata?: AxProviderMetadata;
  embeddings: readonly (readonly number[])[];
  modelUsage?: AxModelUsage;
};

export type AxModelInfoWithProvider = AxModelInfo & { provider: string };

export type AxFunctionResultContent = readonly (
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; image: string; altText?: string }
  | { type: 'audio'; data: string; mimeType?: string; transcription?: string }
  | {
      type: 'file';
      data: string;
      filename?: string;
      mimeType: string;
      extractedText?: string;
    }
  | {
      type: 'url';
      url: string;
      title?: string;
      description?: string;
      cachedContent?: string;
    }
)[];

export type AxChatRequest<TModel = string> = {
  chatPrompt: (
    | { role: 'system'; content: string; cache?: boolean }
    | {
        role: 'user';
        name?: string;
        content:
          | string
          | (
              | {
                  type: 'text';
                  text: string;
                  cache?: boolean;
                }
              | {
                  type: 'image';
                  mimeType: string;
                  image: string;
                  details?: 'high' | 'low' | 'auto';
                  cache?: boolean;
                  /** Optimization preference for image processing */
                  optimize?: 'quality' | 'size' | 'auto';
                  /** Fallback text description when images aren't supported */
                  altText?: string;
                }
              | {
                  type: 'audio';
                  data: string;
                  format?: AxAudioFormat;
                  mimeType?: string;
                  sampleRate?: number;
                  channels?: number;
                  cache?: boolean;
                  /** Pre-transcribed text content for fallback */
                  transcription?: string;
                  /** Duration of audio in seconds */
                  duration?: number;
                }
              | {
                  /** File content type with inline data */
                  type: 'file';
                  /** File data as base64 */
                  data: string;
                  /** Original filename */
                  filename?: string;
                  /** MIME type of the file */
                  mimeType: string;
                  cache?: boolean;
                  /** Pre-extracted text content for fallback */
                  extractedText?: string;
                  title?: string;
                  context?: string;
                  citations?: { enabled: boolean };
                }
              | {
                  /** File content type with cloud storage URI */
                  type: 'file';
                  /** File URI (e.g., gs:// URL) */
                  fileUri: string;
                  /** Original filename */
                  filename?: string;
                  /** MIME type of the file */
                  mimeType: string;
                  cache?: boolean;
                  /** Pre-extracted text content for fallback */
                  extractedText?: string;
                  title?: string;
                  context?: string;
                  citations?: { enabled: boolean };
                }
              | ({ type: 'document' } & AxDocumentInput)
              | {
                  /** URL/Link content type */
                  type: 'url';
                  /** The URL to fetch content from */
                  url: string;
                  cache?: boolean;
                  /** Pre-fetched content for providers without web access */
                  cachedContent?: string;
                  /** Page title for context */
                  title?: string;
                  /** Page description for context */
                  description?: string;
                }
            )[];
        cache?: boolean;
      }
    | {
        role: 'assistant';
        content?: string;
        name?: string;
        functionCalls?: {
          id: string;
          type: 'function';
          function: { name: string; params?: string | object };
        }[];
        /** Concatenated thinking content */
        thought?: string;
        /** Array of thinking blocks, each with its own signature */
        thoughtBlocks?: AxThoughtBlockItem[];
        /** Previous assistant audio response reference for audio-capable chat models */
        audio?: { id: string; transcript?: string };
        /** Generated images retained for stateless Responses replay. */
        images?: AxChatImageOutput[];
        /** Responses-style output phase retained for replay. */
        phase?: 'commentary' | 'final_answer';
        cache?: boolean;
      }
    | {
        role: 'function';
        result: string;
        /** Native structured/multimodal tool content, mapped by each provider. */
        content?: AxFunctionResultContent;
        isError?: boolean;
        functionId: string;
        /** Raw structured protocol result retained in memory and continuation state. */
        protocolResult?: {
          protocol: NonNullable<AxFunction['protocol']>;
          value: unknown;
        };
        cache?: boolean;
      }
  )[];

  /** Provider capability preferences and requirements */
  capabilities?: {
    /** Whether the request requires image support */
    requiresImages?: boolean;
    /** Whether the request requires audio support */
    requiresAudio?: boolean;
    /** Whether the request requires generated audio responses */
    requiresAudioOutput?: boolean;
    /** Whether the request requires file support */
    requiresFiles?: boolean;
    /** Whether the request requires web search capabilities */
    requiresWebSearch?: boolean;
    /** How to handle unsupported content types */
    fallbackBehavior?: 'error' | 'degrade' | 'skip';
  };

  /** Content processing preferences and hints */
  processing?: {
    /** Whether to apply image compression */
    imageCompression?: boolean;
    /** Whether to apply audio transcription */
    audioTranscription?: boolean;
    /** Whether to extract text from files */
    fileTextExtraction?: boolean;
    /** Whether to fetch content from URLs */
    urlContentFetching?: boolean;
  };

  functions?: Readonly<{
    name: string;
    description: string;
    parameters?: AxFunctionJSONSchema;
    execution?: 'blocking' | 'background';
    /** Mark this function for caching (creates breakpoint after tools) */
    cache?: boolean;
  }>[];
  functionCall?:
    | 'none'
    | 'auto'
    | 'required'
    | { type: 'function'; function: { name: string } };
  responseFormat?: {
    type: 'json_object' | 'json_schema';
    /** Logical decision fields; stripped from wire JSON Schema by adapters. */
    decisionFields?: Readonly<Record<string, AxDecisionField>>;
    schema?: any;
    /**
     * Original per-value guidance for adapters that can represent it structurally.
     * The standard schema's descriptions already contain the readable guidance.
     * These annotations are not JSON Schema keywords and are not sent as such.
     */
    fieldDescriptions?: Readonly<
      Record<
        string,
        {
          description?: string;
          valueDescriptions: Readonly<Record<string, string>>;
        }
      >
    >;
  };
  modelConfig?: AxModelConfig;
  model?: TModel;
};

export interface AxAIServiceMetrics {
  latency: {
    chat: {
      mean: number;
      p95: number;
      p99: number;
      samples: number[];
    };
    embed: {
      mean: number;
      p95: number;
      p99: number;
      samples: number[];
    };
  };
  errors: {
    chat: {
      count: number;
      rate: number;
      total: number;
    };
    embed: {
      count: number;
      rate: number;
      total: number;
    };
  };
}

export type AxInternalChatRequest<TModel> = Omit<AxChatRequest, 'model'> &
  Required<Pick<AxChatRequest<TModel>, 'model'>> & {
    /**
     * The sampling keys in `modelConfig` the caller set (the AI's config, a
     * model key's config or the request), as opposed to provider defaults.
     */
    explicitSamplingKeys?: readonly string[];
  };

export type AxInternalTranscriptionRequest<TModel> = Omit<
  AxTranscriptionRequest,
  'model'
> & {
  model?: TModel;
};

export type AxEmbedRequest<TEmbedModel = string> = {
  texts?: readonly string[];
  embedModel?: TEmbedModel;
};

export type AxInternalEmbedRequest<TEmbedModel> = Omit<
  AxEmbedRequest,
  'embedModel'
> &
  Required<Pick<AxEmbedRequest<TEmbedModel>, 'embedModel'>>;

export type AxInternalSpeechRequest<TModel> = Omit<AxSpeechRequest, 'model'> & {
  model?: TModel;
};

export type AxRateLimitInfo = Readonly<{
  operation: 'chat' | 'embed';
  /** Canonical provider identifier. */
  provider: string;
  /** @deprecated Use `provider`. */
  ai: string;
  model: string;
  streaming: boolean;
  /** Usage from the previous completed operation on this service, when available. */
  previousModelUsage?: AxModelUsage;
  /** @deprecated Use `previousModelUsage`. */
  modelUsage?: AxModelUsage;
}>;

export type AxRateLimiterFunction = <T = unknown>(
  reqFunc: () => Promise<T | ReadableStream<T>>,
  info: AxRateLimitInfo
) => Promise<T | ReadableStream<T>>;

// Typed logging objects for structured logging
export type AxLoggerData =
  | {
      name: 'ChatRequestChatPrompt';
      step: number;
      value: AxChatRequest['chatPrompt'];
    }
  | {
      name: 'FunctionResults';
      value: AxFunctionResult[];
    }
  | {
      name: 'ChatResponseResults';
      value: AxChatResponseResult[];
    }
  | {
      name: 'ChatResponseStreamingResult';
      index: number;
      value: AxChatResponseResult & { delta?: string };
    }
  | {
      name: 'ChatResponseStreamingDoneResult';
      index: number;
      value: AxChatResponseResult;
    }
  | {
      name: 'FunctionError';
      index: number;
      fixingInstructions: string;
      error: unknown;
    }
  | {
      name: 'ValidationError';
      index: number;
      fixingInstructions: string;
      error: unknown; // Using unknown since ValidationError is defined in dsp/errors.ts
    }
  | {
      name: 'RefusalError';
      index: number;
      error: unknown; // Using unknown since AxAIRefusalError is defined in util/apicall.ts
    }
  | {
      name: 'ResultPickerUsed';
      sampleCount: number;
      selectedIndex: number;
      latency: number;
    }
  | {
      name: 'Notification';
      id: string;
      value: string;
    }
  | {
      name: 'EmbedRequest';
      embedModel: string;
      value: readonly string[];
    }
  | {
      name: 'EmbedResponse';
      totalEmbeddings: number;
      value: {
        length: number;
        sample: number[];
        truncated: boolean;
      }[];
    }
  | {
      name: 'ChatResponseUsage';
      value: AxDebugChatResponseUsage;
    }
  | {
      name: 'ChatResponseCitations';
      value: AxCitation[];
    };

export type AxLoggerFunction = (message: AxLoggerData) => void;

/**
 * Entry stored in the context cache registry.
 * Used for persisting cache metadata across process restarts.
 */
export type AxContextCacheRegistryEntry = {
  /** Provider-specific cache resource name (e.g., "cachedContents/abc123") */
  cacheName: string;
  /** When the cache expires (timestamp in milliseconds) */
  expiresAt: number;
  /** Number of tokens in the cached content */
  tokenCount?: number;
};

/**
 * External registry for persisting context cache metadata.
 * Useful for serverless/short-lived processes where in-memory storage is lost.
 * Registry keys identify cacheable content, not users or accounts. Applications
 * that require tenant isolation must add a stable tenant/account namespace and
 * must not fall back to a shared global namespace.
 *
 * @example
 * // Redis-backed registry
 * const tenantId = getRequiredTenantId();
 * const registry: AxContextCacheRegistry = {
 *   get: async (key) => {
 *     const data = await redis.get(`cache:${tenantId}:${key}`);
 *     return data ? JSON.parse(data) : undefined;
 *   },
 *   set: async (key, entry) => {
 *     const ttl = Math.max(1, Math.ceil((entry.expiresAt - Date.now()) / 1000));
 *     await redis.set(`cache:${tenantId}:${key}`, JSON.stringify(entry), 'EX', ttl);
 *   },
 * };
 */
export type AxContextCacheRegistry = {
  /** Look up a cache entry by key */
  get: (
    key: string
  ) =>
    | Promise<AxContextCacheRegistryEntry | undefined>
    | AxContextCacheRegistryEntry
    | undefined;
  /** Store a cache entry */
  set: (
    key: string,
    entry: Readonly<AxContextCacheRegistryEntry>
  ) => Promise<void> | void;
};

/**
 * Options for explicit context caching (e.g., Gemini/Vertex context caching).
 * Allows caching large prompt prefixes for cost savings and lower latency.
 *
 * When this option is present, caching is enabled. The system will:
 * - Automatically cache the system prompt and any content marked with `cache: true`
 * - Reuse existing caches when content hash matches
 * - Create new caches when content changes
 * - Auto-refresh TTL when cache is near expiration
 * - Recreate or fall back uncached when an automatic refresh fails
 * - Retry a provider-rejected automatically managed cache once without it
 */
export type AxContextCacheOptions = {
  /**
   * Explicit cache resource name/ID.
   * If provided, this cache will be used directly (bypasses auto-creation).
   * Explicit names are not automatically invalidated or retried without cache.
   * If omitted, a cache will be created/looked up automatically.
   */
  name?: string;

  /**
   * TTL (Time To Live) in seconds for the cache.
   * Default: 3600 (1 hour). Maximum varies by provider.
   */
  ttlSeconds?: number;

  /**
   * Minimum token threshold for creating explicit caches.
   * Content below this threshold won't create explicit caches (implicit caching still applies).
   * Default: 2048 (Gemini minimum requirement)
   */
  minTokens?: number;

  /**
   * Window in seconds before expiration to trigger automatic TTL refresh.
   * Default: 300 (5 minutes)
   */
  refreshWindowSeconds?: number;

  /**
   * External registry for persisting cache metadata.
   * If provided, cache lookups and storage will use this registry instead of in-memory storage.
   * Useful for serverless/short-lived processes.
   * Namespace registry operations by tenant/account when caches must not be shared.
   */
  registry?: AxContextCacheRegistry;

  /**
   * Controls where the cache breakpoint is set in the prompt prefix.
   * Prefix order: System → Functions → Examples → User Input
   *
   * - 'after-examples' (default): Cache includes system + functions + examples
   * - 'after-functions': Cache includes system + functions only (use when examples are dynamic)
   * - 'system': Cache includes only system prompt (use when functions are dynamic)
   */
  cacheBreakpoint?: 'system' | 'after-functions' | 'after-examples';
};

/**
 * Information about a context cache entry (returned after creation or lookup).
 */
export type AxContextCacheInfo = {
  /** Provider-specific cache resource name */
  name: string;
  /** When the cache expires (ISO 8601 timestamp) */
  expiresAt: string;
  /** Number of tokens in the cached content */
  tokenCount?: number;
  /** Hash of the cached content for validation */
  contentHash?: string;
};

/**
 * Runtime options for AI service requests.
 *
 * These options control how requests are made to the AI service, including
 * debugging, rate limiting, streaming, function calling, and extended thinking.
 *
 * @example
 * ```typescript
 * const options: AxAIServiceOptions = {
 *   stream: true,
 *   thinkingTokenBudget: 'medium',
 *   debug: true
 * };
 * await gen.forward(ai, values, options);
 * ```
 */
export type AxAIServiceOptions = {
  /** Automatically use native async capabilities when available. */
  asyncMode?: 'auto' | 'off';
  control?: import('../dsp/runControl.js').AxRunControl;
  /** Stable execution scope for targeted run updates. */
  executionPath?: string;
  /** @internal Identifies whether a forced tool choice came from Ax itself. */
  functionCallSource?: 'ax' | 'caller';
  /**
   * Enable debug logging for troubleshooting.
   *
   * When true, logs detailed information about prompts, responses, and
   * the generation pipeline. Useful for understanding AI behavior.
   */
  debug?: boolean;

  /**
   * Enable low-level HTTP request/response logging.
   *
   * More verbose than `debug`. Shows raw HTTP traffic including headers.
   * Useful for debugging API issues.
   */
  verbose?: boolean;

  /** Custom rate limiter function to control request throughput. */
  rateLimiter?: AxRateLimiterFunction;

  /** Custom fetch implementation (useful for proxies or custom HTTP handling). */
  fetch?: typeof fetch;

  /** Custom WebSocket constructor for providers that use realtime WebSocket transports. */
  webSocket?: any;

  /** OpenTelemetry tracer for distributed tracing. */
  tracer?: Tracer;

  /** OpenTelemetry meter for metrics collection. */
  meter?: Meter;

  /**
   * Request timeout in milliseconds.
   *
   * @default 300000 (5 minutes)
   */
  timeout?: number;

  /** Exclude message content from OpenTelemetry traces (for privacy). */
  excludeContentFromTrace?: boolean;

  /** AbortSignal for cancelling in-flight requests. */
  abortSignal?: AbortSignal;

  /** Custom logger function for debug output. */
  logger?: AxLoggerFunction;

  /** Session identifier for conversation tracking and memory isolation. */
  sessionId?: string;

  /**
   * Stable per-conversation key for prompt caching.
   *
   * Routes the request to the shard its cache lives on, so it must stay the same
   * for every turn of a conversation and differ between unrelated ones. OpenAI
   * advises staying under roughly 15 requests/minute per key.
   *
   * Falls back to `sessionId` when unset.
   *
   * **Currently used by:** OpenAI GPT-5.6+ and Meta Responses/Chat Completions,
   * which get it in the request body, and Baseten, which gets it URL-encoded in
   * the `x-session-affinity` header on every chat request. Baseten gets no
   * `sessionId` fallback. It asks for an opaque value, so hash an identifier you
   * would not want to share.
   */
  promptCacheKey?: string;

  /** Meta Responses prompt-cache retention policy. */
  promptCacheRetention?: 'in_memory' | '24h';

  /**
   * Request-scoped attribution included in normalized usage events.
   *
   * Per-call values override service defaults. Custom attributes are
   * shallow-merged with per-call keys taking precedence.
   */
  usageContext?: AxUsageContext;

  /**
   * Which agent stage, turn and run this request belongs to.
   *
   * Set by `AxAgent` on each stage model call; read it in a custom
   * `AxAIService` to route or record calls per stage. Not inherited by nested
   * programs.
   */
  stageIdentity?: AxStageIdentity;

  /** Hide system prompt in debug output (for cleaner logs). */
  debugHideSystemPrompt?: boolean;

  /** OpenTelemetry trace context for distributed tracing. */
  traceContext?: Context;

  /**
   * Enable streaming responses.
   *
   * When true, the AI returns responses as a stream of chunks, enabling
   * real-time display of generated text.
   */
  stream?: boolean;

  /**
   * How to handle function/tool calling.
   *
   * - `'auto'` - Let the provider decide the best approach (default)
   * - `'native'` - Use the provider's native function calling API. Fails if
   *   the model doesn't support it.
   * - `'prompt'` - Simulate function calling via prompt engineering. Works with
   *   any model but may be less reliable.
   *
   * @default 'auto'
   */
  functionCallMode?: 'auto' | 'native' | 'prompt';

  /**
   * Token budget for extended thinking (chain-of-thought reasoning).
   *
   * Extended thinking allows models to "think through" complex problems before
   * responding. Higher budgets allow deeper reasoning but cost more.
   *
   * **Approximate token allocations:**
   * - `'none'` - Disabled (default)
   * - `'minimal'` - ~1,000 tokens (~750 words of thinking)
   * - `'low'` - ~4,000 tokens
   * - `'medium'` - ~10,000 tokens
   * - `'high'` - ~20,000 tokens
   * - `'highest'` - ~32,000+ tokens (provider maximum)
   *
   * **Provider support:**
   * - Anthropic Claude: Full support with `claude-sonnet-4` and above
   * - OpenAI: Supported with o1/o3 models (uses `reasoning_effort`)
   * - Google: Supported with Gemini 2.0 Flash Thinking
   * - DeepSeek: Supported with DeepSeek V4 models
   *
   * @example
   * ```typescript
   * // Enable medium thinking for complex reasoning
   * await gen.forward(ai, values, { thinkingTokenBudget: 'medium' });
   * ```
   */
  thinkingTokenBudget?:
    | 'minimal'
    | 'low'
    | 'medium'
    | 'high'
    | 'highest'
    | 'none';

  /**
   * Portable inference scheduling policy.
   *
   * `auto` delegates to provider routing when supported and otherwise omits
   * the provider field. Explicit tiers are rejected when the selected
   * provider/model has not verified them.
   */
  serviceTier?: AxServiceTier;

  /**
   * Include the model's thinking/reasoning in the output.
   *
   * When true and `thinkingTokenBudget` is set, the model's internal reasoning
   * is included in the response. Useful for debugging and understanding AI behavior.
   *
   * @default false
   */
  showThoughts?: boolean;

  /**
   * Confirms a request may use a model marked `isExpensive` in its model info.
   *
   * Requests for such a model are rejected unless this is `'yes'`. It does not
   * select a different model.
   */
  useExpensiveModel?: 'yes';

  /**
   * Provider-specific hint to opt in to beta API paths when available.
   *
   * Currently used by Google Gemini on Vertex AI to route requests through
   * `v1beta1` instead of the default stable `v1` endpoint.
   */
  beta?: boolean;

  /** Internal: Current step index for multi-step operations. */
  stepIndex?: number;

  /**
   * CORS proxy URL for browser environments.
   *
   * When running in a browser, API calls may be blocked by CORS. Specify a
   * proxy URL to route requests through.
   *
   * @example 'https://cors-anywhere.herokuapp.com/'
   */
  corsProxy?: string;

  /**
   * Retry configuration for failed requests.
   *
   * Controls automatic retry behavior for transient errors (rate limits,
   * timeouts, server errors).
   */
  retry?: Partial<RetryConfig>;

  /**
   * Context caching options for large prompt prefixes.
   *
   * When enabled, large prompt prefixes can be cached for cost savings and
   * lower latency on subsequent requests.
   *
   * **Currently supported by:** Google Gemini/Vertex AI
   */
  contextCache?: AxContextCacheOptions;

  /**
   * Custom labels for OpenTelemetry metrics.
   *
   * These labels are merged with `axGlobals.customLabels` (service-level
   * options override global settings).
   *
   * @example { environment: 'production', feature: 'search' }
   */
  customLabels?: Record<string, string>;

  /**
   * Whether to include the request body in `AxAIServiceError` messages.
   *
   * When `false`, the request body is omitted from thrown errors: their
   * message, stack, `JSON.stringify`, object spread and `Object.keys` leave it
   * out, though `error.requestBody` still returns it. Useful when requests may
   * contain sensitive data (API keys, PII) or large base64-encoded content that
   * would bloat error logs. Request headers are never kept on errors.
   *
   * @default true
   */
  includeRequestBodyInErrors?: boolean;
};

/** Non-serializable execution hooks shared by AI services and programs. */
export type AxRuntimeHooks = Pick<
  AxAIServiceOptions,
  'rateLimiter' | 'tracer' | 'meter'
>;

export interface AxAIService<
  TModel = unknown,
  TEmbedModel = unknown,
  TModelKey = string,
> {
  getId(): string;
  getName(): string;
  getFeatures(model?: TModel): AxAIFeatures;
  getModelList(): AxAIModelList<TModelKey> | undefined;
  getMetrics(): AxAIServiceMetrics;
  getLogger(): AxLoggerFunction;

  getLastUsedChatModel(): TModel | undefined;
  getLastUsedEmbedModel(): TEmbedModel | undefined;
  getLastUsedModelConfig(): AxModelConfig | undefined;

  /** Check request compatibility without network calls, credentials, or state changes. */
  validateChatRequest?(
    req: Readonly<AxChatRequest<TModel | TModelKey>>,
    options?: Readonly<AxAIServiceOptions>
  ): void;

  /** Resolve a provider before a controlled/tool run; the returned service is pinned. */
  resolveChatService?(
    req: Readonly<AxChatRequest<TModel | TModelKey>>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<{
    service: Readonly<AxAIService<unknown, unknown, any>>;
    model?: string;
  }>;

  /** Provision a short-lived credential for a realtime media interaction. */
  createRealtimeSessionToken?(
    request?: Readonly<import('./google-gemini/realtime.js').AxRealtimeSessionConfig>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<import('./google-gemini/realtime.js').AxRealtimeSessionCredentials>;

  /** Open a continuous audio/video interaction. */
  openRealtimeSession?(
    request?: Readonly<import('./google-gemini/realtime.js').AxRealtimeSessionRequest>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<import('./google-gemini/realtime.js').AxRealtimeSession>;

  openChatSession?(
    req: Readonly<AxChatRequest<TModel | TModelKey>>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<import('./session.js').AxChatSession>;

  chat(
    req: Readonly<AxChatRequest<TModel | TModelKey>>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<AxChatResponse | ReadableStream<AxChatResponse>>;
  embed(
    req: Readonly<AxEmbedRequest<TEmbedModel | TModelKey>>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<AxEmbedResponse>;
  transcribe(
    req: Readonly<AxTranscriptionRequest<TModel | TModelKey>>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<AxTranscriptionResponse>;
  speak(
    req: Readonly<AxSpeechRequest<TModel | TModelKey>>,
    options?: Readonly<AxAIServiceOptions>
  ): Promise<AxSpeechResponse>;

  getEstimatedCost(modelUsage?: AxModelUsage): number;

  setOptions(options: Readonly<AxAIServiceOptions>): void;
  getOptions(): Readonly<AxAIServiceOptions>;
}

/**
 * Context cache operation to be executed by the base AI service.
 * Providers define these operations; AxBaseAI executes them via apiCall().
 */
export type AxContextCacheOperation = {
  /** Type of cache operation */
  type: 'create' | 'update' | 'delete' | 'get';
  /** API endpoint configuration */
  apiConfig: AxAPI;
  /** Request payload */
  request: unknown;
  /** Parse the response and return cache info */
  parseResponse: (response: unknown) => AxContextCacheInfo | undefined;
};

/**
 * Result of preparing a chat request with context cache support.
 */
export type AxPreparedChatRequest<TChatRequest> = {
  /** API endpoint configuration */
  apiConfig: AxAPI;
  /** The prepared chat request */
  request: TChatRequest;
  /** Optional cache operations to execute before the main request */
  cacheOperations?: AxContextCacheOperation[];
  /** Cache name to use in the request (if using existing cache) */
  cachedContentName?: string;
};

export interface AxAIServiceImpl<
  TModel,
  TEmbedModel,
  TChatRequest,
  TEmbedRequest,
  TChatResponse,
  TChatResponseDelta,
  TEmbedResponse,
> {
  /** Validate original tools/history before automatic prompt-mode emulation. */
  validateChatReq?(req: Readonly<AxInternalChatRequest<TModel>>): void;

  createChatReq(
    req: Readonly<AxInternalChatRequest<TModel>>,
    config?: Readonly<AxAIServiceOptions>
  ): Promise<[AxAPI, TChatRequest]> | [AxAPI, TChatRequest];

  createChatResp(
    resp: Readonly<TChatResponse>,
    request?: Readonly<AxInternalChatRequest<TModel>>
  ): AxChatResponse;

  createChatStreamResp?(
    resp: Readonly<TChatResponseDelta>,
    state: object
  ): AxChatResponse;

  /**
   * Optional: classify a raw streaming delta that carries a transient error into the
   * HTTP status it corresponds to (e.g. Anthropic's HTTP-200 `overloaded_error` SSE event
   * → 529). The base layer applies the same retryable-status policy used for real HTTP
   * status errors, so a streaming overload is retried-with-backoff before any failover —
   * matching the non-streaming path. Return undefined for normal deltas (the common case).
   */
  classifyStreamErrorStatus?(
    resp: Readonly<TChatResponseDelta>
  ): number | undefined;

  createEmbedReq?(
    req: Readonly<AxInternalEmbedRequest<TEmbedModel>>,
    config?: Readonly<AxAIServiceOptions>
  ): Promise<[AxAPI, TEmbedRequest]> | [AxAPI, TEmbedRequest];

  createEmbedResp?(resp: Readonly<TEmbedResponse>): AxEmbedResponse;

  /**
   * Optional: the reasoning effort a chat request for `model` will send, or
   * `undefined` when it sends none. Lets the base layer tell whether the model
   * reasons on that request, which decides whether it accepts sampling
   * parameters (see `AxModelInfo.supported.samplingWithoutReasoning`).
   */
  resolveReasoningEffort?(
    model: TModel,
    config: Readonly<AxAIServiceOptions>
  ): string | undefined;

  /**
   * Optional: model info for the sampling filter when the AI has none for
   * `model` (the OpenAI o-series on profiles that carry no model info).
   */
  samplingModelInfo?(model: TModel): Readonly<AxModelInfo> | undefined;

  getModelConfig(): AxModelConfig;

  getTokenUsage(): AxTokenUsage | undefined;

  /**
   * Optional: Prepare a chat request with context cache support.
   * Providers implement this to support explicit context caching.
   * Returns cache operations to execute and the modified request.
   */
  prepareCachedChatReq?(
    req: Readonly<AxInternalChatRequest<TModel>>,
    options: Readonly<AxAIServiceOptions>,
    existingCacheName?: string
  ): Promise<AxPreparedChatRequest<TChatRequest>>;

  /**
   * Optional: Return tool/function-call state that becomes part of the
   * provider's immutable explicit-cache prefix.
   *
   * This is used for cache identity and token estimation when a provider
   * treats tool state as cached prefix state even if the generic request does
   * not mark functions with `cache: true`.
   */
  getContextCacheToolState?(
    req: Readonly<AxInternalChatRequest<TModel>>,
    options: Readonly<AxAIServiceOptions>
  ):
    | {
        functions?: AxChatRequest['functions'];
        functionCall?: AxChatRequest['functionCall'];
      }
    | undefined;

  /**
   * Optional: Build a context cache creation operation.
   * Called when a new cache needs to be created from the request.
   */
  buildCacheCreateOp?(
    req: Readonly<AxInternalChatRequest<TModel>>,
    options: Readonly<AxAIServiceOptions>
  ): AxContextCacheOperation | undefined;

  /**
   * Optional: Build a context cache TTL update operation.
   */
  buildCacheUpdateTTLOp?(
    cacheName: string,
    ttlSeconds: number
  ): AxContextCacheOperation;

  /**
   * Optional: Build a context cache deletion operation.
   */
  buildCacheDeleteOp?(cacheName: string): AxContextCacheOperation;

  /**
   * Optional: Check if explicit context caching is supported (e.g., Gemini).
   * Explicit caching creates a separate cache resource with an ID.
   */
  supportsContextCache?(model: TModel): boolean;

  /**
   * Optional: Check if implicit context caching is supported (e.g., Anthropic).
   * Implicit caching marks content in the request; provider handles caching automatically.
   */
  supportsImplicitCaching?(model: TModel): boolean;
}

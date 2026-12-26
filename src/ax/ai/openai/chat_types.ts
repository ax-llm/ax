import type { AxModelConfig, AxServiceTier } from '../types.js';

/**
 * Model IDs accepted by the SDK. Shutdown dates refer to the hosted OpenAI API.
 * @see https://developers.openai.com/api/docs/deprecations
 */
export enum AxAIOpenAIModel {
  // Non-reasoning models
  /** @deprecated OpenAI API shutdown on 2026-10-23. */
  GPT4 = 'gpt-4',
  /** @deprecated OpenAI API shutdown on 2027-01-14. */
  GPT41 = 'gpt-4.1',
  /** @deprecated OpenAI API shutdown on 2027-01-14. */
  GPT41Mini = 'gpt-4.1-mini',
  /** @deprecated OpenAI API shutdown on 2026-10-23. */
  GPT41Nano = 'gpt-4.1-nano',
  /** @deprecated OpenAI API shutdown on 2027-01-14. */
  GPT4O = 'gpt-4o',
  /** @deprecated OpenAI API shutdown on 2027-01-14. */
  GPT4OMini = 'gpt-4o-mini',
  /** @deprecated OpenAI API shutdown on 2027-01-20. */
  GPTAudio = 'gpt-audio',
  /** @deprecated OpenAI API shutdown on 2027-01-20. */
  GPTAudioMini = 'gpt-audio-mini',
  GPTAudio15 = 'gpt-audio-1.5',
  GPTRealtime15 = 'gpt-realtime-1.5',
  /** @deprecated OpenAI API shutdown on 2027-06-01. */
  GPTRealtime2 = 'gpt-realtime-2',
  GPTRealtime21 = 'gpt-realtime-2.1',
  GPTRealtime21Mini = 'gpt-realtime-2.1-mini',
  GPTRealtimeWhisper = 'gpt-realtime-whisper',
  GPTRealtimeTranslate = 'gpt-realtime-translate',
  // Speech-to-text for `transcribe()` (billed per minute of audio).
  GPTTranscribe = 'gpt-transcribe',
  /** @deprecated OpenAI API shutdown on 2026-02-17. */
  GPT4ChatGPT4O = 'chatgpt-4o-latest',
  /** @deprecated OpenAI API shutdown on 2026-10-23. */
  GPT4Turbo = 'gpt-4-turbo',
  /** @deprecated OpenAI API shutdown on 2026-10-23. */
  GPT35Turbo = 'gpt-3.5-turbo',
  /** @deprecated OpenAI API shutdown on 2026-09-28. */
  GPT35TurboInstruct = 'gpt-3.5-turbo-instruct',
  /** @deprecated OpenAI API shutdown on 2024-01-04. */
  GPT35TextDavinci002 = 'text-davinci-002',
  GPT3TextBabbage002 = 'text-babbage-002',
  /** @deprecated OpenAI API shutdown on 2024-01-04. */
  GPT3TextAda001 = 'text-ada-001',
  // GPT-5 models
  /** @deprecated OpenAI API shutdown on 2026-12-11. */
  GPT5 = 'gpt-5',
  /** @deprecated OpenAI API shutdown on 2026-12-11. */
  GPT5Nano = 'gpt-5-nano',
  /** @deprecated OpenAI API shutdown on 2026-12-11. */
  GPT5Mini = 'gpt-5-mini',
  GPT5Chat = 'gpt-5-chat',
  /** @deprecated OpenAI API shutdown on 2026-07-23. */
  GPT5ChatLatest = 'gpt-5-chat-latest',
  /** @deprecated OpenAI API shutdown on 2026-07-23. */
  GPT5Codex = 'gpt-5-codex',
  /** @deprecated OpenAI API shutdown on 2026-12-11. */
  GPT5Pro = 'gpt-5-pro',
  /** @deprecated OpenAI API shutdown on 2027-04-01. */
  GPT51 = 'gpt-5.1',
  /** @deprecated OpenAI API shutdown on 2026-07-23. */
  GPT51ChatLatest = 'gpt-5.1-chat-latest',
  /** @deprecated OpenAI API shutdown on 2026-07-23. */
  GPT51Codex = 'gpt-5.1-codex',
  /** @deprecated OpenAI API shutdown on 2026-07-23. */
  GPT51CodexMini = 'gpt-5.1-codex-mini',
  /** @deprecated OpenAI API shutdown on 2026-07-23. */
  GPT51CodexMax = 'gpt-5.1-codex-max',
  GPT52 = 'gpt-5.2',
  /** @deprecated OpenAI API shutdown on 2026-08-10. */
  GPT52ChatLatest = 'gpt-5.2-chat-latest',
  /** @deprecated OpenAI API shutdown on 2026-07-23. */
  GPT52Codex = 'gpt-5.2-codex',
  GPT52Pro = 'gpt-5.2-pro',
  // GPT-5.4 models
  GPT54 = 'gpt-5.4',
  GPT54Mini = 'gpt-5.4-mini',
  /** @deprecated OpenAI API shutdown on 2027-04-01. */
  GPT54Nano = 'gpt-5.4-nano',
  // GPT-5.5 models
  GPT55 = 'gpt-5.5',
  GPT55Pro = 'gpt-5.5-pro',
  // GPT-5.6 models. `gpt-5.6` is an alias OpenAI routes to `gpt-5.6-sol`.
  GPT56 = 'gpt-5.6',
  GPT56Sol = 'gpt-5.6-sol',
  GPT56Terra = 'gpt-5.6-terra',
  GPT56Luna = 'gpt-5.6-luna',
  // GPT-6 models
  GPT6Astra = 'gpt-6-astra',
  GPT6Sol = 'gpt-6-sol',
  GPT6Luna = 'gpt-6-luna',
  GPT61Sol = 'gpt-6.1-sol',
  GPT61Terra = 'gpt-6.1-terra',
  GPT62Sol = 'gpt-6.2-sol',
  GPT62Astra = 'gpt-6.2-astra',
  GPT63Astra = 'gpt-6.3-astra',
  // Reasoning models
  /** @deprecated OpenAI API shutdown on 2026-10-23. */
  O1 = 'o1',
  /** @deprecated OpenAI API shutdown on 2025-10-27. */
  O1Mini = 'o1-mini',
  /** @deprecated OpenAI API shutdown on 2026-12-11. */
  O3 = 'o3',
  /** @deprecated OpenAI API shutdown on 2026-10-23. */
  O3Mini = 'o3-mini',
  /** @deprecated OpenAI API shutdown on 2026-10-23. */
  O4Mini = 'o4-mini',
}

export enum AxAIOpenAIEmbedModel {
  TextEmbeddingAda002 = 'text-embedding-ada-002',
  TextEmbedding3Small = 'text-embedding-3-small',
  TextEmbedding3Large = 'text-embedding-3-large',
}

// Web search annotation types
export type AxAIOpenAIUrlCitation = {
  url: string;
  title?: string;
  description?: string;
};

export type AxAIOpenAIAnnotation = {
  type: 'url_citation';
  url_citation: AxAIOpenAIUrlCitation;
};

export type AxAIOpenAIConfig<TModel, TEmbedModel> = Omit<
  AxModelConfig,
  'topK'
> & {
  model: TModel;
  embedModel?: TEmbedModel;
  user?: string;
  responseFormat?: 'json_object';
  bestOf?: number;
  logitBias?: Map<string, number>;
  suffix?: string | null;
  stop?: string[];
  logprobs?: number;
  echo?: boolean;
  dimensions?: number;
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  store?: boolean;
  /** Portable values plus the legacy OpenAI `default` alias. */
  serviceTier?: AxServiceTier | 'default';
  webSearchOptions?: {
    searchContextSize?: 'low' | 'medium' | 'high';
    userLocation?: {
      approximate: {
        type: 'approximate';
        city?: string;
        country?: string;
        region?: string;
        timezone?: string;
      };
    } | null;
  };
};

export type AxAIOpenAILogprob = {
  tokens: string[];
  token_logprobs: number[];
  top_logprobs: Map<string, number>;
  text_offset: number[];
};

export type AxAIOpenAIUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  service_tier?: string;
  prompt_tokens_details?: {
    cached_tokens?: number;
    /**
     * Prompt tokens written to the cache on this request, billed at a premium
     * over uncached input. Sits alongside `cached_tokens`, and `prompt_tokens`
     * includes both — see usage.ts, which subtracts them back out.
     */
    cache_write_tokens?: number;
  };
  completion_tokens_details?: {
    reasoning_tokens?: number;
  };
};

/**
 * Marks a cache breakpoint on the content block that carries it. The marker is
 * part of the block, so moving it between requests changes the serialized
 * prefix and voids the entry it wrote — see caching.ts.
 */
export type AxAIOpenAIPromptCacheBreakpoint = { mode: 'explicit' };

/**
 * A content block in a Chat Completions message. Chat Completions accepts a
 * `prompt_cache_breakpoint` on `text`, `image_url`, `input_audio`, `file` and
 * `refusal` blocks; Ax never emits `refusal` on a request, so it is absent here.
 */
export type AxAIOpenAIChatContentPart = (
  | {
      type: string;
      text: string;
    }
  | {
      type: 'image_url';
      image_url: {
        url: string;
        detail?: 'high' | 'low' | 'auto';
        details?: 'high' | 'low' | 'auto';
      };
    }
  | {
      type: 'input_audio';
      input_audio: {
        data: string;
        format: 'wav' | 'mp3' | 'pcm16';
        mimeType?: string;
        sampleRate?: number;
        channels?: number;
      };
    }
  | {
      type: 'file';
      file: {
        file_data?: string;
        file_url?: string;
        filename?: string;
      };
    }
  | {
      type: 'video_url';
      video_url: { url: string };
    }
) & {
  prompt_cache_breakpoint?: AxAIOpenAIPromptCacheBreakpoint;
};

/** The error object a provider can send as a frame of an HTTP-200 stream. */
export interface AxAIOpenAIStreamError {
  message?: string;
  type?: string | null;
  /** OpenAI sends a string; compatible gateways may send an HTTP status. */
  code?: string | number | null;
  param?: string | null;
}

export interface AxAIOpenAIResponseDelta<T> {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: {
    index: number;
    delta: T;
    finish_reason?: 'stop' | 'length' | 'content_filter' | 'tool_calls' | null;
  }[];
  error?: AxAIOpenAIStreamError | string | null;
  usage?: AxAIOpenAIUsage;
  service_tier?: string;
  service_tier_used?: string;
  system_fingerprint: string;
}

export type AxAIOpenAIChatRequest<TModel> = {
  model: TModel;
  service_tier?: string;
  // `max` is absent on purpose: Chat Completions rejects it even on the models
  // whose Responses endpoint serves it. See effort.ts for the ladders.
  reasoning_effort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  /**
   * Stable per-conversation key that routes the request to the shard its cache
   * lives on. GPT-5.6+ requires it for reliable matching; earlier families
   * predate it and reject it with a 400.
   */
  prompt_cache_key?: string;
  /**
   * `implicit` (the default) also places a breakpoint at the newest user or tool
   * message; `explicit` uses only caller-provided breakpoints.
   */
  prompt_cache_options?: { mode?: 'implicit' | 'explicit'; ttl?: '30m' };
  store?: boolean;
  modalities?: readonly ('text' | 'audio')[];
  audio?: {
    format: 'wav' | 'mp3' | 'flac' | 'opus' | 'aac' | 'pcm16';
    voice: string | { id: string };
  };
  messages: (
    | { role: 'system'; content: string | AxAIOpenAIChatContentPart[] }
    | {
        role: 'user';
        content: string | AxAIOpenAIChatContentPart[];
        name?: string;
      }
    | {
        role: 'assistant';
        content?:
          | string
          | {
              type: string;
              text: string;
            }
          | AxAIOpenAIChatContentPart[];
        name?: string;
        reasoning_content?: string;
        audio?: { id: string };
      }
    | {
        role: 'assistant';
        content?:
          | string
          | {
              type: string;
              text: string;
            }
          | AxAIOpenAIChatContentPart[];
        name?: string;
        reasoning_content?: string;
        tool_calls: {
          type: 'function';
          function: {
            name: string;
            // eslint-disable-next-line functional/functional-parameters
            arguments?: string;
          };
        }[];
      }
    | {
        role: 'tool';
        content: string | AxAIOpenAIChatContentPart[];
        tool_call_id: string;
      }
  )[];
  tools?: {
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters?: object;
    };
  }[];
  tool_choice?:
    | 'none'
    | 'auto'
    | 'required'
    | { type: 'function'; function: { name: string } };
  response_format?:
    | { type: string }
    | { type: 'json_schema'; json_schema: any };
  max_completion_tokens?: number;
  temperature?: number;
  top_p?: number;
  n?: number;
  stream?: boolean;
  stop?: readonly string[];
  presence_penalty?: number;
  frequency_penalty?: number;
  logit_bias?: Map<string, number>;
  user?: string;
  organization?: string;
  web_search_options?: {
    search_context_size?: 'low' | 'medium' | 'high';
    user_location?: {
      approximate: {
        type: 'approximate';
        city?: string;
        country?: string;
        region?: string;
        timezone?: string;
      };
    } | null;
  };
};

export type AxAIOpenAIChatResponse = {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  service_tier?: string;
  service_tier_used?: string;
  choices: {
    index: number;
    message: {
      role: string;
      content: string | null;
      refusal: string | null;
      audio?: {
        id: string;
        data?: string;
        expires_at?: number;
        transcript?: string;
      } | null;
      reasoning_content?: string;
      annotations?: AxAIOpenAIAnnotation[];
      tool_calls?: {
        id: string;
        type: 'function';
        // eslint-disable-next-line functional/functional-parameters
        function: { name: string; arguments: string };
      }[];
    };
    finish_reason: 'stop' | 'length' | 'content_filter' | 'tool_calls';
  }[];
  usage?: AxAIOpenAIUsage;
  error?: {
    message: string;
    type: string;
    param: string;
    code: number;
  };
  system_fingerprint: string;
};

export type AxAIOpenAIChatResponseDelta = AxAIOpenAIResponseDelta<{
  content: string | null;
  refusal?: string | null;
  audio?: {
    id?: string;
    data?: string;
    delta?: string;
    expires_at?: number;
    transcript?: string;
  } | null;
  reasoning_content?: string;
  role?: string;
  annotations?: AxAIOpenAIAnnotation[];
  tool_calls?: (NonNullable<
    AxAIOpenAIChatResponse['choices'][0]['message']['tool_calls']
  >[0] & {
    index: number;
  })[];
}>;

export type AxAIOpenAIEmbedRequest<TEmbedModel> = {
  input: readonly string[];
  model: TEmbedModel;
  dimensions?: number;
  user?: string;
};

export type AxAIOpenAIEmbedResponse = {
  model: string;
  data: {
    embedding: readonly number[];
    index: number;
  }[];
  usage: AxAIOpenAIUsage;
};

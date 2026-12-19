import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryImpl } from '../../mem/memory.js';

import type { AxAIRefusalError } from '../../util/apicall.js';
import {
  AxAIServiceAuthenticationError,
  AxAIServiceStatusError,
} from '../../util/apicall.js';
import type { AxChatResponse, AxChatResponseResult } from '../types.js';
import { mergeFunctionCalls } from '../util.js';
import {
  AxAIAnthropic,
  axAIAnthropicDefaultConfig,
  axAIAnthropicVertexDefaultConfig,
} from './api.js';
import { AxAIAnthropicModel, AxAIAnthropicVertexModel } from './types.js';

function createMockFetch(body: unknown) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

function createMockStreamFetch(chunks: readonly unknown[]) {
  return vi.fn().mockImplementation(async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
          );
        }
        controller.close();
      },
    });

    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
}

describe('AxAIAnthropic Vertex URL composition', () => {
  it('accepts a renewable credential provider without a static API key', async () => {
    const requests: Array<{
      profile: string;
      operation: string;
      method: string;
      url: string;
    }> = [];
    const fetch = vi
      .fn()
      .mockImplementation(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          expect(new Headers(init?.headers).get('authorization')).toBe(
            'Bearer renewable-anthropic-token'
          );
          return new Response(
            JSON.stringify({
              id: 'id',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: 'ok' }],
              model: AxAIAnthropicModel.Claude48Opus,
              stop_reason: 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      );
    const ai = new AxAIAnthropic({
      credentialProvider: async (request) => {
        requests.push(request);
        return { Authorization: 'Bearer renewable-anthropic-token' };
      },
      config: { model: AxAIAnthropicModel.Claude48Opus },
      options: { fetch },
    });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false }
    );

    expect(requests).toEqual([
      expect.objectContaining({
        profile: 'anthropic',
        operation: 'chat',
        method: 'POST',
      }),
    ]);
  });

  it('routes requests through the US multi-region endpoint', async () => {
    const fetch = createMockFetch({
      id: 'id',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      model: AxAIAnthropicVertexModel.Claude48Opus,
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    const ai = new AxAIAnthropic({
      apiKey: async () => 'vertex-token',
      projectId: 'demo-project',
      region: 'us',
      config: { model: AxAIAnthropicVertexModel.Claude48Opus },
      options: { fetch },
    });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false }
    );

    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      'https://aiplatform.us.rep.googleapis.com/v1/projects/demo-project/locations/us/publishers/anthropic/models/claude-opus-4-8:rawPredict'
    );
  });
});

describe('AxAIAnthropic model key preset merging', () => {
  it('preserves message ids on streaming chunks', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });
    const fetch = createMockStreamFetch([
      {
        type: 'message_start',
        message: {
          id: 'msg_stream_123',
          type: 'message',
          role: 'assistant',
          content: [],
          model: 'claude-3-5-sonnet',
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'hello' },
      },
    ]);

    ai.setOptions({ fetch });

    const stream = (await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: true }
    )) as ReadableStream<any>;
    const reader = stream.getReader();
    const values: any[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      values.push(value);
    }

    expect(values.map((value) => value.remoteId)).toEqual([
      'msg_stream_123',
      'msg_stream_123',
    ]);
  });

  it('throws refusal errors with stop_details on streaming chunks', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });
    const fetch = createMockStreamFetch([
      {
        type: 'message_start',
        message: {
          id: 'msg_stream_refusal',
          type: 'message',
          role: 'assistant',
          content: [],
          model: 'claude-opus-4-8',
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      },
      {
        type: 'message_delta',
        delta: {
          stop_reason: 'refusal',
          stop_sequence: null,
          stop_details: {
            type: 'refusal',
            category: 'cyber',
            explanation: 'Streaming cyber safety policy refusal.',
          },
        },
        usage: { output_tokens: 4 },
      },
    ]);

    ai.setOptions({ fetch });

    const stream = (await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'unsafe request' }] },
      { stream: true }
    )) as ReadableStream<any>;
    const reader = stream.getReader();

    await expect(reader.read()).resolves.toMatchObject({
      done: false,
      value: { remoteId: 'msg_stream_refusal' },
    });
    await expect(reader.read()).rejects.toMatchObject({
      name: 'AxAIRefusalError',
      category: 'cyber',
      explanation: 'Streaming cyber safety policy refusal.',
      refusalMessage: 'Streaming cyber safety policy refusal.',
    } satisfies Partial<AxAIRefusalError>);
  });

  it('merges model list item modelConfig into effective config', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
      models: [
        {
          key: 'fast',
          model: AxAIAnthropicModel.Claude35Haiku,
          description: 'fast preset',
          // @ts-expect-error provider-specific config is normalized
          config: { maxTokens: 512, temperature: 0.4, stopSequences: ['\n'] },
        },
      ],
    });

    const fetch = createMockFetch({
      id: 'id',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      model: 'claude-3-haiku',
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    });

    ai.setOptions({ fetch });

    const res = (await ai.chat(
      {
        model: 'fast',
        chatPrompt: [{ role: 'user', content: 'hi' }],
      },
      { stream: false }
    )) as any;

    expect(res.results[0]?.content).toBe('ok');
    expect(fetch).toHaveBeenCalled();

    const mc = ai.getLastUsedModelConfig();
    expect(mc?.maxTokens).toBe(512);
  });
});

describe('AxAIAnthropic schema validation', () => {
  it('should allow arbitrary JSON objects in structured outputs', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });

    const capture: { lastBody?: any } = {};
    const fetch = vi
      .fn()
      .mockImplementation(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          if (init?.body && typeof init.body === 'string') {
            capture.lastBody = JSON.parse(init.body);
          }
          return new Response(
            JSON.stringify({
              id: 'id',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: 'ok' }],
              model: 'claude-3-5-sonnet-latest',
              stop_reason: 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      );

    ai.setOptions({ fetch });

    await expect(
      ai.chat(
        {
          chatPrompt: [{ role: 'user', content: 'hi' }],
          responseFormat: {
            type: 'json_schema',
            schema: {
              type: 'object',
              properties: {
                arbitrary: {
                  type: [
                    'object',
                    'array',
                    'string',
                    'number',
                    'boolean',
                    'null',
                  ],
                },
              },
            },
          },
        },
        { stream: false }
      )
    ).resolves.toMatchObject({
      results: [{ content: 'ok' }],
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(capture.lastBody?.output_format).toBeUndefined();
    expect(capture.lastBody?.output_config?.format?.type).toBe('json_schema');
    expect(
      capture.lastBody?.output_config?.format?.schema?.additionalProperties
    ).toBe(false);
    // Multi-type-array union should be collapsed to a permissive object.
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.arbitrary
        ?.type
    ).toBe('object');
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.arbitrary
        ?.additionalProperties
    ).toBe(true);
  });

  it('should preserve nullable type unions in structured output schemas', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });

    const capture: { lastBody?: any } = {};
    const fetch = vi
      .fn()
      .mockImplementation(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          if (init?.body && typeof init.body === 'string') {
            capture.lastBody = JSON.parse(init.body);
          }
          return new Response(
            JSON.stringify({
              id: 'id',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: 'ok' }],
              model: 'claude-3-5-sonnet-latest',
              stop_reason: 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      );

    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'hi' }],
        responseFormat: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: {
              nickname: { type: ['string', 'null'], minLength: 2 },
              profile: {
                type: ['object', 'null'],
                properties: {
                  age: { type: ['number', 'null'], maximum: 120 },
                },
                required: ['age'],
                additionalProperties: false,
              },
            },
            required: ['nickname', 'profile'],
            additionalProperties: false,
          },
        },
      },
      { stream: false }
    );

    expect(
      capture.lastBody?.output_config?.format?.schema?.additionalProperties
    ).toBe(false);
    expect(capture.lastBody?.output_config?.format?.schema?.required).toEqual([
      'nickname',
      'profile',
    ]);
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.nickname
        ?.type
    ).toEqual(['string', 'null']);
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.nickname
        ?.minLength
    ).toBeUndefined();
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.profile?.type
    ).toEqual(['object', 'null']);
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.profile
        ?.additionalProperties
    ).toBe(false);
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.profile
        ?.required
    ).toEqual(['age']);
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.profile
        ?.properties?.age?.type
    ).toEqual(['number', 'null']);
    expect(
      capture.lastBody?.output_config?.format?.schema?.properties?.profile
        ?.properties?.age?.maximum
    ).toBeUndefined();
  });
});

describe('AxAIAnthropic system prompt caching', () => {
  it('should add cache_control when system message has cache: true', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });

    const capture: { lastBody?: any } = {};
    const fetch = vi
      .fn()
      .mockImplementation(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          if (init?.body && typeof init.body === 'string') {
            capture.lastBody = JSON.parse(init.body);
          }
          return new Response(
            JSON.stringify({
              id: 'id',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: 'ok' }],
              model: 'claude-3-5-sonnet-latest',
              stop_reason: 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      );

    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [
          {
            role: 'system',
            content: 'You are a helpful assistant.',
            cache: true,
          },
          { role: 'user', content: 'hi' },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.system).toBeDefined();
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  it('should NOT add cache_control when system message has no cache flag', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });

    const capture: { lastBody?: any } = {};
    const fetch = vi
      .fn()
      .mockImplementation(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          if (init?.body && typeof init.body === 'string') {
            capture.lastBody = JSON.parse(init.body);
          }
          return new Response(
            JSON.stringify({
              id: 'id',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: 'ok' }],
              model: 'claude-3-5-sonnet-latest',
              stop_reason: 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      );

    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [
          { role: 'system', content: 'You are a helpful assistant.' },
          { role: 'user', content: 'hi' },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.system).toBeDefined();
    expect(body.system[0].cache_control).toBeUndefined();
  });
});

describe('AxAIAnthropic trims trailing whitespace in assistant content', () => {
  it('removes trailing whitespace from assistant string content in request body', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });

    const capture: { lastBody?: any } = {};
    const fetch = vi
      .fn()
      .mockImplementation(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          try {
            if (init?.body && typeof init.body === 'string') {
              capture.lastBody = JSON.parse(init.body);
            }
          } catch {}
          return new Response(
            JSON.stringify({
              id: 'id',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: 'ok' }],
              model: 'claude-3-5-sonnet-latest',
              stop_reason: 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      );

    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [
          { role: 'assistant', content: 'hello  \n\t ' },
          { role: 'user', content: 'continue' },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body).toBeDefined();
    const assistantMsgs = (body.messages as any[]).filter(
      (m) => m.role === 'assistant'
    );
    expect(assistantMsgs.length).toBeGreaterThan(0);
    for (const m of assistantMsgs) {
      if (typeof m.content === 'string') {
        expect(m.content).toBe('hello');
      }
    }
  });
});

function createCaptureFetch(modelResponse: string, response?: any) {
  const capture: { lastBody?: any; lastHeaders?: Record<string, string> } = {};
  const fetch = vi
    .fn()
    .mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      capture.lastHeaders = Object.fromEntries(
        new Headers(init?.headers).entries()
      );
      if (init?.body && typeof init.body === 'string') {
        capture.lastBody = JSON.parse(init.body);
      }
      return new Response(
        JSON.stringify(
          response ?? {
            id: 'id',
            type: 'message',
            role: 'assistant',
            content: [{ type: 'text', text: 'ok' }],
            model: modelResponse,
            stop_reason: 'end_turn',
            usage: { input_tokens: 1, output_tokens: 1 },
          }
        ),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    });
  return { capture, fetch };
}

describe('AxAIAnthropic thinking configuration', () => {
  it('Opus 4.8 with high produces adaptive thinking + effort high', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-8');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'high' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.model).toBe('claude-opus-4-8');
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('Opus 4.7 with high produces adaptive thinking + effort high', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude47Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-7');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'high' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.model).toBe('claude-opus-4-7');
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('Sonnet 5 with high produces adaptive thinking + effort high', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude5Sonnet },
    });

    const { capture, fetch } = createCaptureFetch('claude-sonnet-5');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'high' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.model).toBe('claude-sonnet-5');
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'high' });
    expect(body.thinking?.budget_tokens).toBeUndefined();
  });

  it('Sonnet 5 with highest produces adaptive + effort max', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude5Sonnet },
    });

    const { capture, fetch } = createCaptureFetch('claude-sonnet-5');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'highest' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'max' });
    expect(body.thinking?.budget_tokens).toBeUndefined();
  });

  // `display` is derived purely from showThoughts inside the shared
  // isAdaptiveThinkingModel branch, so it behaves identically for every
  // adaptive model — exercise one, chosen arbitrarily.
  const adaptiveModel = AxAIAnthropicModel.Claude5Sonnet;

  it('adaptive model requests summarized display when showThoughts is true', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: adaptiveModel },
    });

    const { capture, fetch } = createCaptureFetch('claude-sonnet-5');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'high', showThoughts: true }
    );

    expect(fetch).toHaveBeenCalled();
    expect(capture.lastBody?.thinking).toEqual({
      type: 'adaptive',
      display: 'summarized',
    });
  });

  it('adaptive model omits display when showThoughts is false', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: adaptiveModel },
    });

    const { capture, fetch } = createCaptureFetch('claude-sonnet-5');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'high', showThoughts: false }
    );

    expect(fetch).toHaveBeenCalled();
    expect(capture.lastBody?.thinking).toEqual({
      type: 'adaptive',
      display: 'omitted',
    });
  });

  it('Sonnet 5 accepts direct xhigh effort', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude5Sonnet, effort: 'xhigh' },
    });

    const { capture, fetch } = createCaptureFetch('claude-sonnet-5');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    expect(capture.lastBody?.output_config).toEqual({ effort: 'xhigh' });
    expect(capture.lastBody?.thinking).toBeUndefined();
  });

  it('Opus 4.8 accepts direct xhigh effort and omits sampling params', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-8');
    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'hi' }],
        modelConfig: {
          effort: 'xhigh',
          temperature: 0.2,
          topP: 0.9,
          topK: 40,
        },
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toEqual({ effort: 'xhigh' });
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.top_k).toBeUndefined();
  });

  // Anthropic rejects sampling params on every adaptive model, not only Opus
  // 4.7+: `temperature` is deprecated for these models and any value other than
  // the default is an unconditional HTTP 400 ("`temperature` is deprecated for
  // this model."). Verified against the live API on claude-sonnet-5, including
  // with no effort and no thinking block on the wire — the rejection tracks the
  // model, not the request.
  it('Sonnet 5 omits sampling params', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude5Sonnet },
    });

    const { capture, fetch } = createCaptureFetch('claude-sonnet-5');
    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'hi' }],
        modelConfig: { temperature: 0.2, topP: 0.9, topK: 40 },
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.top_k).toBeUndefined();
  });

  // Opus 4.6 is adaptive but did not deprecate sampling: with thinking off the
  // live API takes every value (probed 2026-09-27), so explicit ones are sent.
  // Its default temperature keeps the historical rule and is not sent.
  it('Opus 4.6 sends explicit sampling params with thinking off, temperature over top_p', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude46Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-6');
    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'hi' }],
        modelConfig: { temperature: 0.2, topP: 0.9, topK: 40 },
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    // The Messages API rejects temperature and top_p together on Opus 4.6.
    expect(body.temperature).toBe(0.2);
    expect(body.top_p).toBeUndefined();
    expect(body.top_k).toBe(40);

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false }
    );
    expect(capture.lastBody.temperature).toBeUndefined();
  });

  // Non-adaptive models still accept sampling params — the guard must not
  // suppress them everywhere.
  it('Sonnet 4.6 still sends sampling params, temperature or top_p', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude46Sonnet },
    });

    const { capture, fetch } = createCaptureFetch('claude-sonnet-4-6');
    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'hi' }],
        modelConfig: { temperature: 0.2, topP: 0.9 },
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.temperature).toBe(0.2);
    expect(body.top_p).toBeUndefined();

    await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'hi' }],
        modelConfig: { topP: 0.9 },
      },
      { stream: false }
    );
    expect(capture.lastBody.top_p).toBe(0.9);
    expect(capture.lastBody.temperature).toBeUndefined();
  });

  it('Opus 4.8 accepts provider config xhigh effort', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: {
        model: AxAIAnthropicModel.Claude48Opus,
        effort: 'xhigh',
      },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-8');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    expect(capture.lastBody?.output_config).toEqual({ effort: 'xhigh' });
  });

  it('Opus 4.6 with high produces adaptive thinking + effort high', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude46Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-6');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'high' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('Opus 4.5 with medium produces budget_tokens 10000 + effort medium', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude45Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-5-20251101');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'medium' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 10000 });
    expect(body.output_config).toEqual({ effort: 'medium' });
  });

  it('older thinking model with high produces budget_tokens 20000, no output_config', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude37Sonnet },
    });

    const { capture, fetch } = createCaptureFetch('claude-3-7-sonnet-latest');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'high' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 20000 });
    expect(body.output_config).toBeUndefined();
  });

  it('none omits thinking and effort on models that do not think by default', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude46Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-6');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'none' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toBeUndefined();
  });

  it('highest caps effort to high on Opus 4.5', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude45Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-5-20251101');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'highest' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 32000 });
    // 'max' effort is capped to 'high' on Opus 4.5
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('Opus 4.6 with highest produces adaptive + effort max', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude46Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-6');
    ai.setOptions({ fetch });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false, thinkingTokenBudget: 'highest' }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'max' });
  });

  it('Opus 4.8 fast mode sends speed and merged beta headers', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-8', {
      id: 'id',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      model: 'claude-opus-4-8',
      stop_reason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 5, speed: 'fast' },
    });
    ai.setOptions({ fetch });

    const res = (await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'hi' }],
        modelConfig: { speed: 'fast' },
      },
      { stream: false }
    )) as any;

    expect(fetch).toHaveBeenCalled();
    expect(capture.lastBody?.speed).toBe('fast');
    expect(capture.lastHeaders?.['anthropic-beta']).toContain(
      'structured-outputs-2025-11-13'
    );
    expect(capture.lastHeaders?.['anthropic-beta']).toContain(
      'web-search-2025-03-05'
    );
    expect(capture.lastHeaders?.['anthropic-beta']).toContain(
      'fast-mode-2026-02-01'
    );
    expect(res.modelUsage.tokens.speed).toBe('fast');
  });

  it('Opus 4.8 task budget sends output_config and beta header', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });

    const { capture, fetch } = createCaptureFetch('claude-opus-4-8');
    ai.setOptions({ fetch });

    await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'review this repo' }],
        modelConfig: {
          effort: 'high',
          taskBudget: { type: 'tokens', total: 64_000, remaining: 32_000 },
        },
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    expect(capture.lastBody?.output_config).toEqual({
      effort: 'high',
      task_budget: { type: 'tokens', total: 64_000, remaining: 32_000 },
    });
    expect(capture.lastHeaders?.['anthropic-beta']).toContain(
      'task-budgets-2026-03-13'
    );
    expect(capture.lastHeaders?.['anthropic-beta']).toContain(
      'structured-outputs-2025-11-13'
    );
  });

  it('rejects task budgets below Anthropic minimum locally', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });

    const { fetch } = createCaptureFetch('claude-opus-4-8');
    ai.setOptions({ fetch });

    await expect(
      ai.chat(
        {
          chatPrompt: [{ role: 'user', content: 'review this repo' }],
          modelConfig: { taskBudget: { type: 'tokens', total: 19_999 } },
        },
        { stream: false }
      )
    ).rejects.toThrow('taskBudget.total must be at least 20000');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('throws refusal errors with Anthropic stop_details', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });

    const { fetch } = createCaptureFetch('claude-opus-4-8', {
      id: 'msg_refusal',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'I cannot help with that.' }],
      model: 'claude-opus-4-8',
      stop_reason: 'refusal',
      stop_details: {
        type: 'refusal',
        category: 'cyber',
        explanation: 'Cyber safety policy refusal.',
      },
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    ai.setOptions({ fetch });

    await expect(
      ai.chat(
        { chatPrompt: [{ role: 'user', content: 'unsafe request' }] },
        { stream: false }
      )
    ).rejects.toMatchObject({
      name: 'AxAIRefusalError',
      category: 'cyber',
      explanation: 'Cyber safety policy refusal.',
      refusalMessage: 'Cyber safety policy refusal.',
    } satisfies Partial<AxAIRefusalError>);
  });
});

describe('AxAIAnthropic error-event classification', () => {
  it('maps a non-streaming overloaded_error event to a 529 status error', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });
    const fetch = createMockFetch({
      type: 'error',
      error: { type: 'overloaded_error', message: 'Overloaded' },
    });
    ai.setOptions({ fetch });

    const err = await ai
      .chat(
        { chatPrompt: [{ role: 'user', content: 'hello' }] },
        { stream: false }
      )
      .then(
        () => undefined,
        (e) => e
      );

    expect(err).toBeInstanceOf(AxAIServiceStatusError);
    expect((err as AxAIServiceStatusError).status).toBe(529);
  });

  it('maps a streaming overloaded_error event to a 529 status error', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });
    const fetch = createMockStreamFetch([
      {
        type: 'error',
        error: { type: 'overloaded_error', message: 'Overloaded' },
      },
    ]);
    // Disable retries so this exercises the classification mapping in isolation; the
    // retry-with-backoff behavior is covered by 'streaming transient-error retry'.
    ai.setOptions({ fetch, retry: { maxRetries: 0 } });

    const stream = (await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hello' }] },
      { stream: true }
    )) as ReadableStream<any>;
    const reader = stream.getReader();

    const err = await reader.read().then(
      () => undefined,
      (e) => e
    );

    expect(err).toBeInstanceOf(AxAIServiceStatusError);
    expect((err as AxAIServiceStatusError).status).toBe(529);
  });

  it('maps an authentication_error event to an authentication error', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });
    const fetch = createMockFetch({
      type: 'error',
      error: { type: 'authentication_error', message: 'invalid x-api-key' },
    });
    ai.setOptions({ fetch });

    const err = await ai
      .chat(
        { chatPrompt: [{ role: 'user', content: 'hello' }] },
        { stream: false }
      )
      .then(
        () => undefined,
        (e) => e
      );

    expect(err).toBeInstanceOf(AxAIServiceAuthenticationError);
  });

  it.each([
    ['invalid_request_error', 400],
    ['permission_error', 403],
    ['not_found_error', 404],
    ['request_too_large', 413],
  ])(
    'maps a %s event to a non-refusal %i status error',
    async (type, status) => {
      const ai = new AxAIAnthropic({
        apiKey: 'key',
        config: { model: AxAIAnthropicModel.Claude48Opus },
      });
      const fetch = createMockFetch({
        type: 'error',
        error: { type, message: type },
      });
      ai.setOptions({ fetch });

      const err = await ai
        .chat(
          { chatPrompt: [{ role: 'user', content: 'hello' }] },
          { stream: false }
        )
        .then(
          () => undefined,
          (e) => e
        );

      expect(err).toBeInstanceOf(AxAIServiceStatusError);
      expect((err as AxAIServiceStatusError).status).toBe(status);
    }
  );
});

describe('AxAIAnthropic streaming transient-error retry', () => {
  const overloadChunk = {
    type: 'error',
    error: { type: 'overloaded_error', message: 'Overloaded' },
  };
  const goodChunks = [
    {
      type: 'message_start',
      message: {
        id: 'msg_ok',
        type: 'message',
        role: 'assistant',
        content: [],
        model: 'claude-opus-4-8',
        stop_reason: null,
        usage: { input_tokens: 1, output_tokens: 0 },
      },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'recovered' },
    },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn' },
      usage: { output_tokens: 2 },
    },
  ];

  // Builds a streaming Response from chunks, choosing per fetch call so we can return an
  // overload first and a healthy stream on retry.
  const streamFetch = (chunksByCall: readonly (readonly unknown[])[]) => {
    let call = 0;
    return vi.fn().mockImplementation(async () => {
      const chunks = chunksByCall[Math.min(call, chunksByCall.length - 1)];
      call++;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks ?? []) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
            );
          }
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });
  };

  it('retries a pre-content overloaded_error then streams the recovered response', async () => {
    const fetch = streamFetch([[overloadChunk], goodChunks]);
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });
    ai.setOptions({ fetch, retry: { initialDelayMs: 1, maxRetries: 2 } });

    const stream = (await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hello' }] },
      { stream: true }
    )) as ReadableStream<any>;

    let text = '';
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += value.results?.[0]?.content ?? '';
    }

    expect(text).toBe('recovered');
    expect(fetch).toHaveBeenCalledTimes(2); // initial overload + 1 retry that succeeded
  });

  it('surfaces a 529 after exhausting the streaming overload retry budget', async () => {
    const fetch = streamFetch([[overloadChunk]]); // always overloaded
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude48Opus },
    });
    ai.setOptions({ fetch, retry: { initialDelayMs: 1, maxRetries: 2 } });

    const stream = (await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hello' }] },
      { stream: true }
    )) as ReadableStream<any>;

    const err = await stream
      .getReader()
      .read()
      .then(
        () => undefined,
        (e) => e
      );

    expect(err).toBeInstanceOf(AxAIServiceStatusError);
    expect((err as AxAIServiceStatusError).status).toBe(529);
    expect(fetch).toHaveBeenCalledTimes(3); // initial + maxRetries(2)
  });
});

describe('AxAIAnthropic user message caching', () => {
  let ai: AxAIAnthropic;
  let capture: { lastBody?: any };
  let fetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });
    ({ capture, fetch } = createCaptureFetch('claude-3-5-sonnet-latest'));
    ai.setOptions({ fetch });
  });

  it('string content + cache: true serializes to a single text block with block-level cache_control', async () => {
    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi', cache: true }] },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[0].role).toBe('user');
    expect(Array.isArray(body.messages[0].content)).toBe(true);
    expect(body.messages[0].content).toHaveLength(1);
    expect(body.messages[0].content[0]).toEqual({
      type: 'text',
      text: 'hi',
      cache_control: { type: 'ephemeral' },
    });
    // Regression guard: cache_control must NOT sit on the message envelope.
    expect(body.messages[0].cache_control).toBeUndefined();
  });

  it('string content without cache flag is preserved as a plain string', async () => {
    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[0].content).toBe('hi');
    expect(body.messages[0].cache_control).toBeUndefined();
  });

  it('array content + message-level cache attaches cache_control to the last block', async () => {
    await ai.chat(
      {
        chatPrompt: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'a' },
              { type: 'text', text: 'b' },
            ],
            cache: true,
          },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[0].content[0].cache_control).toBeUndefined();
    expect(body.messages[0].content[1].cache_control).toEqual({
      type: 'ephemeral',
    });
    expect(body.messages[0].cache_control).toBeUndefined();
  });

  it('array content with per-block cache continues to honor block-level flag', async () => {
    await ai.chat(
      {
        chatPrompt: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'a', cache: true },
              { type: 'text', text: 'b' },
            ],
          },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[0].content[0].cache_control).toEqual({
      type: 'ephemeral',
    });
    expect(body.messages[0].content[1].cache_control).toBeUndefined();
  });

  it('array content without any cache flag leaks no cache_control anywhere', async () => {
    await ai.chat(
      {
        chatPrompt: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'a' },
              { type: 'text', text: 'b' },
            ],
          },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[0].cache_control).toBeUndefined();
    expect(body.messages[0].content[0].cache_control).toBeUndefined();
    expect(body.messages[0].content[1].cache_control).toBeUndefined();
  });

  it('message-level cache on array content whose tail is an image attaches cache_control to that image block', async () => {
    await ai.chat(
      {
        chatPrompt: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'describe' },
              {
                type: 'image',
                mimeType: 'image/png',
                image: 'aGVsbG8=',
              },
            ],
            cache: true,
          },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[0].content[0].cache_control).toBeUndefined();
    expect(body.messages[0].content[1].type).toBe('image');
    expect(body.messages[0].content[1].cache_control).toEqual({
      type: 'ephemeral',
    });
    expect(body.messages[0].cache_control).toBeUndefined();
  });
});

describe('AxAIAnthropic assistant message caching', () => {
  let ai: AxAIAnthropic;
  let capture: { lastBody?: any };
  let fetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });
    ({ capture, fetch } = createCaptureFetch('claude-3-5-sonnet-latest'));
    ai.setOptions({ fetch });
  });

  it('string content + cache: true normalizes to a single text block with cache_control', async () => {
    await ai.chat(
      {
        chatPrompt: [
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: 'cached reply', cache: true },
          { role: 'user', content: 'continue' },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[1].role).toBe('assistant');
    expect(Array.isArray(body.messages[1].content)).toBe(true);
    expect(body.messages[1].content[0]).toEqual({
      type: 'text',
      text: 'cached reply',
      cache_control: { type: 'ephemeral' },
    });
    expect(body.messages[1].cache_control).toBeUndefined();
  });

  it('functionCalls + message-level cache marks each tool_use block (block-level, not envelope)', async () => {
    await ai.chat(
      {
        chatPrompt: [
          { role: 'user', content: 'hi' },
          {
            role: 'assistant',
            content: '',
            functionCalls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'lookup', params: '{"q":"x"}' },
              },
              {
                id: 'call_2',
                type: 'function',
                function: { name: 'lookup', params: '{"q":"y"}' },
              },
            ],
            cache: true,
          },
          {
            role: 'function',
            functionId: 'call_1',
            result: 'r1',
          },
          {
            role: 'function',
            functionId: 'call_2',
            result: 'r2',
          },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    expect(body.messages[1].role).toBe('assistant');
    expect(body.messages[1].cache_control).toBeUndefined();
    expect(body.messages[1].content[0].type).toBe('tool_use');
    expect(body.messages[1].content[0].cache_control).toEqual({
      type: 'ephemeral',
    });
    expect(body.messages[1].content[1].cache_control).toEqual({
      type: 'ephemeral',
    });
  });
});

describe('AxAIAnthropic function (tool_result) caching', () => {
  let ai: AxAIAnthropic;
  let capture: { lastBody?: any };
  let fetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude35Sonnet },
    });
    ({ capture, fetch } = createCaptureFetch('claude-3-5-sonnet-latest'));
    ai.setOptions({ fetch });
  });

  it('function role + cache: true emits cache_control on the tool_result block (not a stray `cache` key, not the envelope)', async () => {
    await ai.chat(
      {
        chatPrompt: [
          { role: 'user', content: 'hi' },
          {
            role: 'assistant',
            content: '',
            functionCalls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'lookup', params: '{}' },
              },
            ],
          },
          {
            role: 'function',
            functionId: 'call_1',
            result: 'result body',
            cache: true,
          },
        ],
      },
      { stream: false }
    );

    expect(fetch).toHaveBeenCalled();
    const body = capture.lastBody;
    const toolResultMsg = body.messages[2];
    expect(toolResultMsg.role).toBe('user');
    expect(toolResultMsg.cache_control).toBeUndefined();
    const block = toolResultMsg.content[0];
    expect(block.type).toBe('tool_result');
    expect(block.tool_use_id).toBe('call_1');
    expect(block.cache_control).toEqual({ type: 'ephemeral' });
    // Regression guard for the previous typo: must not be a `cache` field.
    expect(block.cache).toBeUndefined();
  });
});

describe('AxAIAnthropic Claude 5.x models', () => {
  const weather = {
    name: 'getWeather',
    description: 'Get the weather for a city',
    parameters: {
      type: 'object' as const,
      properties: { city: { type: 'string' as const } },
      required: ['city'],
    },
  };

  const chatBody = async (
    model: string,
    options: Record<string, unknown>,
    request: Record<string, unknown> = {},
    config: Record<string, unknown> = {}
  ) => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: model as AxAIAnthropicModel, ...config },
    });
    const { capture, fetch } = createCaptureFetch(model);
    ai.setOptions({ fetch });
    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }], ...request },
      { stream: false, ...options }
    );
    return capture.lastBody;
  };

  it('uses Haiku 5.5 as the default model', () => {
    expect(axAIAnthropicDefaultConfig().model).toBe(
      AxAIAnthropicModel.Claude55Haiku
    );
    expect(axAIAnthropicVertexDefaultConfig().model).toBe(
      AxAIAnthropicVertexModel.Claude55Haiku
    );
  });

  it.each([
    AxAIAnthropicModel.Claude55Opus,
    AxAIAnthropicModel.Claude55Sonnet,
    AxAIAnthropicModel.Claude51Fable,
    AxAIAnthropicModel.Claude52Fable,
    AxAIAnthropicModel.Claude5Opus,
    AxAIAnthropicModel.Claude5Fable,
  ])(
    '%s uses adaptive thinking + effort and drops sampling params',
    async (model) => {
      const body = await chatBody(
        model,
        { thinkingTokenBudget: 'high' },
        { modelConfig: { temperature: 0.7, topP: 0.9 } }
      );
      expect(body.model).toBe(model);
      expect(body.thinking).toEqual({
        type: 'adaptive',
        display: 'summarized',
      });
      expect(body.output_config).toEqual({ effort: 'high' });
      expect(body.temperature).toBeUndefined();
      expect(body.top_p).toBeUndefined();
    }
  );

  it.each([
    AxAIAnthropicModel.Claude55Opus,
    AxAIAnthropicModel.Claude51Fable,
    AxAIAnthropicModel.Claude5Fable,
  ])(
    'none clamps %s to low effort because its thinking is always on',
    async (model) => {
      const body = await chatBody(model, { thinkingTokenBudget: 'none' });
      expect(body.thinking).toEqual({ type: 'adaptive', display: 'omitted' });
      expect(body.output_config).toEqual({ effort: 'low' });
    }
  );

  it.each([AxAIAnthropicModel.Claude5Opus, AxAIAnthropicModel.Claude5Sonnet])(
    'none disables thinking explicitly on %s, which thinks by default',
    async (model) => {
      const body = await chatBody(model, { thinkingTokenBudget: 'none' });
      expect(body.thinking).toEqual({ type: 'disabled' });
      expect(body.output_config).toBeUndefined();
    }
  );

  it('none turns Sonnet 5.5 thinking off with between_tools', async () => {
    const body = await chatBody(
      AxAIAnthropicModel.Claude55Sonnet,
      { thinkingTokenBudget: 'none' },
      { modelConfig: { temperature: 0, topP: 0.9 } }
    );
    expect(body.thinking).toEqual({ type: 'between_tools' });
    expect(body.output_config).toBeUndefined();
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
  });

  it('keeps Sonnet 5.5 at effort high or below when thinking is off', async () => {
    const high = await chatBody(
      AxAIAnthropicModel.Claude55Sonnet,
      { thinkingTokenBudget: 'none' },
      {},
      { effort: 'high' }
    );
    expect(high.thinking).toEqual({ type: 'between_tools' });
    expect(high.output_config).toEqual({ effort: 'high' });

    await expect(
      chatBody(
        AxAIAnthropicModel.Claude55Sonnet,
        { thinkingTokenBudget: 'none' },
        {},
        { effort: 'max' }
      )
    ).rejects.toThrow(/cannot disable thinking at effort 'max'/);

    await expect(
      chatBody(
        AxAIAnthropicModel.Claude55Sonnet,
        { thinkingTokenBudget: 'none' },
        { modelConfig: { effort: 'xhigh' } }
      )
    ).rejects.toThrow(/cannot disable thinking at effort 'xhigh'/);
  });

  it('hides Sonnet 5.5 between-tool updates under none', async () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude55Sonnet },
    });
    const fetch = createMockFetch({
      id: 'msg_between_tools',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-5-5',
      content: [
        { type: 'thinking', thinking: 'Checking Paris first.' },
        {
          type: 'tool_use',
          id: 'call_1',
          name: 'getWeather',
          input: { city: 'Paris' },
        },
      ],
      stop_reason: 'tool_use',
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    ai.setOptions({ fetch });
    const res = (await ai.chat(
      {
        chatPrompt: [{ role: 'user', content: 'Weather in Paris?' }],
        functions: [weather],
      },
      { stream: false, thinkingTokenBudget: 'none' }
    )) as AxChatResponse;
    const body = JSON.parse(fetch.mock.calls[0]?.[1]?.body as string);
    expect(body.thinking).toEqual({ type: 'between_tools' });
    expect(res.results[0]?.thought).toBeUndefined();
    expect(res.results[0]?.functionCalls?.[0]?.function.name).toBe(
      'getWeather'
    );
  });

  it('rejects disabling thinking at xhigh effort on Opus 5 locally', async () => {
    await expect(
      chatBody(
        AxAIAnthropicModel.Claude5Opus,
        { thinkingTokenBudget: 'none' },
        {},
        { effort: 'xhigh' }
      )
    ).rejects.toThrow(/cannot disable thinking at effort 'xhigh'/);
  });

  it('allows disabling thinking at xhigh effort on Sonnet 5', async () => {
    const body = await chatBody(
      AxAIAnthropicModel.Claude5Sonnet,
      { thinkingTokenBudget: 'none' },
      {},
      { effort: 'xhigh' }
    );
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.output_config).toEqual({ effort: 'xhigh' });
  });

  it('does not mistake Opus 5.5 or a dated Opus 5 snapshot for each other', async () => {
    const opus55 = await chatBody('claude-opus-5-5', {
      thinkingTokenBudget: 'none',
    });
    expect(opus55.thinking).toEqual({ type: 'adaptive', display: 'omitted' });

    const qualified = await chatBody(
      'publishers/anthropic/models/claude-opus-5-5',
      { thinkingTokenBudget: 'none' }
    );
    expect(qualified.thinking).toEqual({
      type: 'adaptive',
      display: 'omitted',
    });

    const datedOpus5 = await chatBody('claude-opus-5@20260724', {
      thinkingTokenBudget: 'none',
    });
    expect(datedOpus5.thinking).toEqual({ type: 'disabled' });
  });

  it('does not mistake Sonnet 5.5 or a dated Sonnet 5 snapshot for each other', async () => {
    const qualified = await chatBody(
      'publishers/anthropic/models/claude-sonnet-5-5',
      { thinkingTokenBudget: 'none' }
    );
    expect(qualified.thinking).toEqual({ type: 'between_tools' });

    const datedSonnet55 = await chatBody('claude-sonnet-5-5-20261001', {
      thinkingTokenBudget: 'none',
    });
    expect(datedSonnet55.thinking).toEqual({ type: 'between_tools' });

    const datedSonnet5 = await chatBody('claude-sonnet-5@20260601', {
      thinkingTokenBudget: 'none',
    });
    expect(datedSonnet5.thinking).toEqual({ type: 'disabled' });

    const sonnet550 = await chatBody('claude-sonnet-5-50', {
      thinkingTokenBudget: 'none',
    });
    expect(sonnet550.thinking).toBeUndefined();
  });

  it.each([
    [AxAIAnthropicModel.Claude55Opus, 'required'],
    [AxAIAnthropicModel.Claude55Sonnet, 'required'],
    [AxAIAnthropicModel.Claude51Fable, 'required'],
    [
      AxAIAnthropicModel.Claude55Opus,
      { type: 'function', function: { name: 'getWeather' } },
    ],
    [
      AxAIAnthropicModel.Claude55Sonnet,
      { type: 'function', function: { name: 'getWeather' } },
    ],
  ] as const)(
    '%s rejects a caller-forced tool choice (%o)',
    async (model, functionCall) => {
      await expect(
        chatBody(
          model,
          {},
          { functions: [weather], functionCall: functionCall as any }
        )
      ).rejects.toThrow(/does not support explicitly forced tool choices/);
    }
  );

  it('drops the Ax-internal structured-output force on Opus 5.5', async () => {
    const body = await chatBody(
      AxAIAnthropicModel.Claude55Opus,
      { functionCallSource: 'ax' },
      {
        functions: [{ ...weather, name: '__axOutput' }],
        functionCall: { type: 'function', function: { name: '__axOutput' } },
      }
    );
    expect(body.tool_choice).toBeUndefined();
    expect(body.tools?.[0]?.name).toBe('__axOutput');
  });

  it.each([
    AxAIAnthropicModel.Claude5Opus,
    AxAIAnthropicModel.Claude5Fable,
    AxAIAnthropicModel.Claude5Sonnet,
  ])('%s still accepts a forced tool choice', async (model) => {
    const body = await chatBody(
      model,
      {},
      { functions: [weather], functionCall: 'required' }
    );
    expect(body.tool_choice).toEqual({ type: 'any' });
  });

  it('keeps thinking on when replaying a pre-supplied tool call to a model that thinks by default', async () => {
    const body = await chatBody(
      AxAIAnthropicModel.Claude5Opus,
      { thinkingTokenBudget: 'medium' },
      {
        functions: [weather],
        chatPrompt: [
          { role: 'user', content: 'Weather in Paris?' },
          {
            role: 'assistant',
            functionCalls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'getWeather', params: { city: 'Paris' } },
              },
            ],
          },
          {
            role: 'function',
            functionId: 'call_1',
            result: 'Sunny',
          },
        ],
      }
    );
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'medium' });
  });

  it('prices Opus 5.5 fast mode and cache reads at the published rates', () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude55Opus },
    });
    const cost = (speed?: 'fast') =>
      ai.getEstimatedCost({
        ai: 'anthropic',
        model: AxAIAnthropicModel.Claude55Opus,
        tokens: {
          promptTokens: 1_000_000,
          completionTokens: 1_000_000,
          cacheReadTokens: 1_000_000,
          totalTokens: 3_000_000,
          ...(speed ? { speed } : {}),
        },
      });
    expect(cost()).toBeCloseTo(4 + 20 + 0.2);
    expect(cost('fast')).toBeCloseTo(8 + 40 + 0.4);
  });

  it('prices Sonnet 5.5 at the published rates', () => {
    const ai = new AxAIAnthropic({
      apiKey: 'key',
      config: { model: AxAIAnthropicModel.Claude55Sonnet },
    });
    const cost = ai.getEstimatedCost({
      ai: 'anthropic',
      model: AxAIAnthropicModel.Claude55Sonnet,
      tokens: {
        promptTokens: 1_000_000,
        completionTokens: 1_000_000,
        cacheReadTokens: 1_000_000,
        cacheCreationTokens: 1_000_000,
        totalTokens: 4_000_000,
      },
    });
    expect(cost).toBeCloseTo(2 + 10 + 0.2 + 2.5);
  });
});

describe('Sonnet 5.5 signed thinking replay', () => {
  const model = AxAIAnthropicModel.Claude55Sonnet;
  const content = [
    {
      type: 'thinking',
      thinking: 'Checking Paris.',
      signature: 'signed-update',
    },
    { type: 'redacted_thinking', data: 'opaque-note' },
    {
      type: 'tool_use',
      id: 'call_1',
      name: 'getWeather',
      input: { city: 'Paris' },
    },
  ];
  const functions = [
    {
      name: 'getWeather',
      description: 'Get weather',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
      },
    },
  ];
  const hiddenOptions = [
    { thinkingTokenBudget: 'none' as const },
    { thinkingTokenBudget: 'high' as const, showThoughts: false },
  ];

  it.each(hiddenOptions)(
    'preserves hidden blocks and replays the complete tool turn (%o)',
    async (options) => {
      const ai = new AxAIAnthropic({ apiKey: 'key', config: { model } });
      const { fetch } = createCaptureFetch(model, {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model,
        content,
        stop_reason: 'tool_use',
        usage: { input_tokens: 10, output_tokens: 5 },
      });
      ai.setOptions({ fetch });
      const memory = new MemoryImpl();
      memory.addRequest([{ role: 'user', content: 'Weather in Paris?' }], 0);
      const response = (await ai.chat(
        { chatPrompt: memory.history(0), functions },
        { stream: false, ...options }
      )) as AxChatResponse;
      expect(response.results[0]?.thought).toBeUndefined();
      memory.addResponse(response.results);
      memory.addFunctionResults([
        { index: 0, functionId: 'call_1', result: 'Sunny' },
      ]);
      await ai.chat(
        { chatPrompt: memory.history(0), functions },
        { stream: false, ...options }
      );
      const replay = JSON.parse(fetch.mock.calls[1]?.[1]?.body as string);
      expect(replay.messages[1].content).toEqual(content);
    }
  );

  it.each(hiddenOptions)(
    'preserves streamed hidden text, signatures and redacted blocks without displaying them (%o)',
    async (options) => {
      const ai = new AxAIAnthropic({ apiKey: 'key', config: { model } });
      ai.setOptions({
        fetch: createMockStreamFetch([
          {
            type: 'message_start',
            message: {
              id: 'msg_1',
              type: 'message',
              role: 'assistant',
              model,
              content: [],
              stop_reason: null,
              usage: { input_tokens: 10, output_tokens: 0 },
            },
          },
          {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'thinking', thinking: 'Checking ' },
          },
          {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'thinking_delta', thinking: 'Paris.' },
          },
          {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'signature_delta', signature: 'signed-update' },
          },
          { type: 'content_block_stop', index: 0 },
          {
            type: 'content_block_start',
            index: 1,
            content_block: { type: 'redacted_thinking', data: 'opaque-note' },
          },
          { type: 'content_block_stop', index: 1 },
          { type: 'content_block_start', index: 2, content_block: content[2] },
          {
            type: 'content_block_delta',
            index: 2,
            delta: {
              type: 'input_json_delta',
              partial_json: '{"city":"Paris"}',
            },
          },
          { type: 'content_block_stop', index: 2 },
          {
            type: 'message_delta',
            delta: { stop_reason: 'tool_use' },
            usage: { output_tokens: 5 },
          },
          { type: 'message_stop' },
        ]),
      });
      const memory = new MemoryImpl();
      memory.addRequest([{ role: 'user', content: 'Weather in Paris?' }], 0);
      const stream = (await ai.chat(
        { chatPrompt: memory.history(0), functions },
        { stream: true, ...options }
      )) as ReadableStream<AxChatResponse>;
      const functionCalls: NonNullable<AxChatResponseResult['functionCalls']> =
        [];
      for await (const delta of stream) {
        for (const result of delta.results) {
          expect(result.thought).toBeUndefined();
          if (result.functionCalls)
            mergeFunctionCalls(functionCalls, result.functionCalls);
          memory.updateResult({ ...result, functionCalls });
        }
      }
      const assistant = memory.history(0)[1];
      expect(assistant).toMatchObject({
        role: 'assistant',
        thoughtBlocks: [
          {
            data: 'Checking Paris.',
            encrypted: false,
            signature: 'signed-update',
          },
          { data: 'opaque-note', encrypted: true },
        ],
      });
      expect(
        assistant && 'thought' in assistant ? assistant.thought : undefined
      ).toBeUndefined();
      memory.addFunctionResults([
        { index: 0, functionId: 'call_1', result: 'Sunny' },
      ]);
      const { capture, fetch } = createCaptureFetch(model);
      ai.setOptions({ fetch });
      await ai.chat(
        { chatPrompt: memory.history(0), functions },
        { stream: false, ...options }
      );
      expect(capture.lastBody.messages[1].content).toEqual(content);
    }
  );

  it.each([
    [model, false],
    ['publishers/anthropic/models/claude-sonnet-5-5', false],
    ['claude-sonnet-5-5-20261001', false],
    [AxAIAnthropicVertexModel.Claude55Sonnet, true],
  ])(
    'keeps later system instructions after signed thinking for %s',
    async (resolvedModel, vertex) => {
      const ai = new AxAIAnthropic({
        apiKey: async () => 'key',
        config: { model: resolvedModel as AxAIAnthropicModel },
        ...(vertex ? { projectId: 'demo-project', region: 'us' } : {}),
      });
      const { capture, fetch } = createCaptureFetch(resolvedModel as string);
      ai.setOptions({ fetch });
      await ai.chat(
        {
          chatPrompt: [
            { role: 'system', content: 'Initial instructions.' },
            { role: 'user', content: 'Start.' },
            {
              role: 'assistant',
              content: 'Started.',
              thoughtBlocks: [
                {
                  data: 'Signed reasoning.',
                  encrypted: false,
                  signature: 'signed-prefix',
                },
              ],
            },
            { role: 'system', content: 'Later instructions.' },
            { role: 'user', content: 'Continue.' },
          ],
        },
        { stream: false }
      );
      expect(capture.lastBody.system).toEqual([
        { type: 'text', text: 'Initial instructions.' },
      ]);
      expect(
        capture.lastBody.messages.map(
          (message: { role: string }) => message.role
        )
      ).toEqual(['user', 'assistant', 'system', 'user']);
      expect(capture.lastBody.messages[2].content).toBe('Later instructions.');
      expect(capture.lastBody.messages[1].content[0]).toEqual({
        type: 'thinking',
        thinking: 'Signed reasoning.',
        signature: 'signed-prefix',
      });
    }
  );
});

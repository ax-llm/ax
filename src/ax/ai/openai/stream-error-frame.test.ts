import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ax } from '../../dsp/template.js';
import {
  AxAIServiceAbortedError,
  AxAIServiceAuthenticationError,
  AxAIServiceResponseError,
  AxAIServiceStatusError,
  AxTokenLimitError,
} from '../../util/apicall.js';
import { AxBalancer } from '../balance.js';
import { ai } from '../wrap.js';

const chunk = (content: string, finish: string | null = null) => ({
  id: 'chatcmpl-1',
  object: 'chat.completion.chunk',
  created: 0,
  model: 'm',
  choices: [{ index: 0, delta: { content }, finish_reason: finish }],
});

const usage = { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 };

const serverError = {
  error: {
    type: 'server_error',
    code: null,
    message: 'The server had an error while processing your request',
    param: null,
  },
};

/** One SSE body per request; the last body repeats. */
const streamFetch = (...bodies: unknown[][]) => {
  let call = 0;
  return vi.fn(async () => {
    const frames = bodies[Math.min(call++, bodies.length - 1)] ?? [];
    return new Response(
      `${frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')}data: [DONE]\n\n`,
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  });
};

const client = (
  fetch: ReturnType<typeof streamFetch>,
  retry: { maxRetries: number; initialDelayMs?: number } = { maxRetries: 0 }
) =>
  ai({
    name: 'openai-compatible',
    apiKey: 'x',
    apiURL: 'https://fake.invalid/v1',
    config: { model: 'm' },
    options: { fetch: fetch as unknown as typeof globalThis.fetch, retry },
  });

/** Drains a chat stream, returning its text and whatever it threw. */
const drain = async (llm: { chat: ReturnType<typeof client>['chat'] }) => {
  let text = '';
  let usedTokens: number | undefined;
  try {
    const stream = await llm.chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: true }
    );
    if (!(stream instanceof ReadableStream)) throw new Error('not a stream');
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += value.results[0]?.content ?? '';
      usedTokens = value.modelUsage?.tokens?.totalTokens ?? usedTokens;
    }
  } catch (error) {
    return { text, usedTokens, error };
  }
  return { text, usedTokens, error: undefined };
};

describe('an OpenAI error frame sent inside a 200 stream', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws a typed error with the provider type, code and message', async () => {
    const frame = {
      error: {
        type: 'service_unavailable_error',
        code: 'server_is_overloaded',
        message: 'The model is overloaded',
        param: null,
      },
    };
    const { text, error } = await drain(
      client(streamFetch([chunk('partial'), frame]))
    );

    expect(text).toBe('partial');
    expect(error).toBeInstanceOf(AxAIServiceStatusError);
    const status = error as AxAIServiceStatusError;
    expect(status.status).toBe(503);
    expect(status.message).toContain('The model is overloaded');
    expect(status.message).toContain('server_is_overloaded');
    // The same body shape an HTTP error response has.
    expect(status.responseBody).toMatchObject({
      httpStatus: 503,
      responseBody: frame,
    });
  });

  it.each([
    [{ type: 'server_error', code: null }, 500],
    [{ type: 'server_error', code: 'server_error' }, 500],
    [{ type: 'service_unavailable_error', code: null }, 503],
    [{ type: null, code: 'server_is_overloaded' }, 503],
    [{ type: 'overloaded_error', code: null }, 529],
    [{ type: 'rate_limit_error', code: 'slow_down' }, 429],
    [{ type: 'tokens', code: 'rate_limit_exceeded' }, 429],
    [{ type: 'insufficient_quota', code: 'insufficient_quota' }, 429],
    [{ type: 'invalid_request_error', code: null }, 400],
    [{ type: 'invalid_request_error', code: 'model_not_found' }, 404],
    // OpenAI-compatible gateways put the HTTP status in `code`.
    [{ code: 502 }, 502],
    [{ code: '503' }, 503],
    [{ type: 'server_error', code: 400 }, 400],
  ])('maps %j to HTTP %i', async (fields, status) => {
    const { error } = await drain(
      client(streamFetch([chunk('a'), { error: { ...fields, message: 'm' } }]))
    );
    expect(error).toBeInstanceOf(AxAIServiceStatusError);
    expect((error as AxAIServiceStatusError).status).toBe(status);
  });

  it('types token-limit and auth errors as the HTTP path does', async () => {
    const overflow = await drain(
      client(
        streamFetch([
          {
            error: {
              type: 'invalid_request_error',
              code: 'context_length_exceeded',
              message: 'Your input exceeds the context window',
            },
          },
        ])
      )
    );
    expect(overflow.error).toBeInstanceOf(AxTokenLimitError);
    expect((overflow.error as AxTokenLimitError).status).toBe(400);

    // Providers that send no such code are recognized by their message.
    for (const error of [
      { code: 400, message: "This model's maximum context length is 8192" },
      {
        type: 'invalid_request_error',
        code: 'string_above_max_length',
        message: 'Input tokens exceed the configured limit of 272000 tokens.',
      },
    ]) {
      const { error: thrown } = await drain(client(streamFetch([{ error }])));
      expect(thrown).toBeInstanceOf(AxTokenLimitError);
    }

    for (const code of [401, 403]) {
      const auth = await drain(
        client(streamFetch([{ error: { code, message: 'no' } }]))
      );
      expect(auth.error).toBeInstanceOf(AxAIServiceAuthenticationError);
    }
  });

  it.each([
    [{ type: 'new_kind', code: 'odd', message: 'Something odd' }],
    [{ message: 'Something odd' }],
    [{ message: { detail: 'Something odd' } }],
    ['Something odd'],
  ])('surfaces the message of an unrecognized error: %j', async (body) => {
    const fetch = streamFetch([{ error: body }]);
    const { error } = await drain(
      client(fetch, { maxRetries: 2, initialDelayMs: 1 })
    );
    expect(error).toBeInstanceOf(AxAIServiceResponseError);
    expect((error as Error).message).toContain('Something odd');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('throws on an error frame that also carries choices', async () => {
    const { error } = await drain(
      client(
        streamFetch([
          chunk('a'),
          {
            ...chunk('', 'error'),
            error: { code: 502, message: 'upstream disconnected' },
          },
        ])
      )
    );
    expect((error as AxAIServiceStatusError).status).toBe(502);
  });

  it('warns once with the raw error, even when a retry hides it', async () => {
    const exhausted = await drain(client(streamFetch([serverError])));
    expect(exhausted.error).toBeInstanceOf(AxAIServiceStatusError);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.join(' ')).toContain(
      JSON.stringify(serverError.error)
    );

    warn.mockClear();
    const recovered = await drain(
      client(streamFetch([serverError], [chunk('ok', 'stop')]), {
        maxRetries: 1,
        initialDelayMs: 1,
      })
    );
    expect(recovered.error).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('retries a retryable error that arrives before any content', async () => {
    const fetch = streamFetch([serverError], [chunk('recovered', 'stop')]);
    const { text, error } = await drain(
      client(fetch, { maxRetries: 2, initialDelayMs: 1 })
    );
    expect(error).toBeUndefined();
    expect(text).toBe('recovered');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('stops waiting to retry as soon as the caller aborts', async () => {
    const fetch = streamFetch([serverError]);
    const controller = new AbortController();
    const startedAt = performance.now();
    const pending = client(fetch, {
      maxRetries: 2,
      initialDelayMs: 5000,
    }).chat(
      { chatPrompt: [{ role: 'user', content: 'hi' }] },
      { stream: true, abortSignal: controller.signal }
    );
    setTimeout(() => controller.abort('stop'), 20);
    await expect(pending).rejects.toBeInstanceOf(AxAIServiceAbortedError);
    expect(performance.now() - startedAt).toBeLessThan(2000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('is retried by AxGen after content when the retry repeats the prefix', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const fetch = streamFetch(
        [chunk('Answer: who'), serverError],
        [chunk('Answer: whole', 'stop')]
      );
      const result = ax('question:string -> answer:string').forward(
        client(fetch),
        { question: 'q' },
        { stream: true }
      );
      await vi.runAllTimersAsync();
      expect((await result).answer).toBe('whole');
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['a retryable', serverError],
    ['an unrecognized', { error: { type: 'new_kind', message: 'odd' } }],
  ])('fails over in AxBalancer on %s error', async (_name, frame) => {
    const down = streamFetch([frame]);
    const up = streamFetch([chunk('from backup', 'stop')]);
    const balancer = new AxBalancer([client(down), client(up)], {
      debug: false,
      comparator: AxBalancer.inputOrderComparator,
    });
    const { text, error } = await drain(
      balancer as unknown as Parameters<typeof drain>[0]
    );
    expect(error).toBeUndefined();
    expect(text).toBe('from backup');
  });

  it('does not fail over on an error in the request itself', async () => {
    const up = streamFetch([chunk('from backup', 'stop')]);
    const balancer = new AxBalancer(
      [
        client(
          streamFetch([
            { error: { type: 'invalid_request_error', message: 'bad' } },
          ])
        ),
        client(up),
      ],
      { debug: false, comparator: AxBalancer.inputOrderComparator }
    );
    const { error } = await drain(
      balancer as unknown as Parameters<typeof drain>[0]
    );
    expect((error as AxAIServiceStatusError).status).toBe(400);
    expect(up).not.toHaveBeenCalled();
  });
});

describe('an OpenAI stream frame with no choices', () => {
  it.each([
    { id: 'chatcmpl-1', usage },
    { id: 'chatcmpl-1', choices: null, usage },
  ])('is read as an empty delta: %j', async (frame) => {
    const { text, usedTokens, error } = await drain(
      client(streamFetch([chunk('hello', 'stop'), frame]))
    );
    expect(error).toBeUndefined();
    expect(text).toBe('hello');
    expect(usedTokens).toBe(5);
  });
});

it('reads an OpenAI stream choice with no delta as empty', async () => {
  const { text, error } = await drain(
    client(
      streamFetch([
        chunk('hello'),
        { id: 'chatcmpl-1', choices: [{ index: 0, finish_reason: 'stop' }] },
      ])
    )
  );
  expect(error).toBeUndefined();
  expect(text).toBe('hello');
});

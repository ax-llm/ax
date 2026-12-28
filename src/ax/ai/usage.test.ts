import { ReadableStream } from 'node:stream/web';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { agent } from '../agent/index.js';
import { axGlobals } from '../dsp/globals.js';
import { ax } from '../dsp/template.js';
import { flow } from '../flow/flow.js';
import { environment } from '../train/environment.js';
import type { AxBaseAIArgs } from './base.js';
import { AxBaseAI } from './base.js';
import { AxExecutionDeniedError } from './executionGuard.js';
import { AxMockAIService } from './mock/api.js';
import { AxAIOpenAIModel } from './openai/chat_types.js';
import type {
  AxAIServiceImpl,
  AxBeforeExecutionEvent,
  AxEmbedResponse,
  AxModelInfo,
  AxUsageEvent,
} from './types.js';
import { ai as createAI } from './wrap.js';

const usage = {
  promptTokens: 12,
  completionTokens: 8,
  totalTokens: 20,
  thoughtsTokens: 3,
  cacheReadTokens: 2,
} as const;

const config: AxBaseAIArgs<string, string, string> = {
  name: 'usage-test-ai',
  apiURL: 'https://example.test',
  headers: async () => ({}),
  modelInfo: [{ name: 'usage-test-model' } as AxModelInfo],
  defaults: {
    model: 'usage-test-model',
    embedModel: 'usage-test-embed-model',
  },
  supportFor: new AxMockAIService({
    features: { streaming: true },
  }).getFeatures(),
};

function createService({
  stream = false,
  includeUsage = true,
}: {
  stream?: boolean;
  includeUsage?: boolean;
} = {}) {
  const modelUsage = includeUsage
    ? {
        ai: 'usage-test-ai',
        model: 'usage-test-model',
        tokens: usage,
      }
    : undefined;

  const impl: AxAIServiceImpl<
    string,
    string,
    unknown,
    unknown,
    unknown,
    unknown,
    unknown
  > = {
    createChatReq: () => [{ name: 'chat', headers: {} }, {}],
    createChatResp: () => ({
      results: [{ index: 0, content: 'ok' }],
      remoteId: 'response-1',
      remoteSessionId: 'provider-session-1',
      modelUsage,
    }),
    createChatStreamResp: () => ({
      results: [{ index: 0, content: 'ok' }],
      remoteId: 'response-stream-1',
      modelUsage,
    }),
    createEmbedReq: () => [{ name: 'embed', headers: {} }, {}],
    createEmbedResp: () => ({
      embeddings: [[1, 2, 3]],
      remoteId: 'embed-1',
      modelUsage: includeUsage
        ? {
            ai: 'usage-test-ai',
            model: 'usage-test-embed-model',
            tokens: usage,
          }
        : undefined,
    }),
    getModelConfig: () => ({
      maxTokens: 100,
      temperature: 0,
      stream,
    }),
    getTokenUsage: () => undefined,
  };

  const ai = new AxBaseAI(impl, config);
  const fetch = stream
    ? vi.fn().mockImplementation(
        async () =>
          new Response('data: {"delta":"ok"}\n\n', {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
      )
    : vi.fn().mockImplementation(
        async () =>
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'x-request-id': 'provider-request-1',
            },
          })
      );

  ai.setOptions({
    fetch,
    usageContext: {
      tenantId: 'tenant-default',
      feature: 'assistant',
      attributes: { environment: 'test', tier: 1 },
    },
  });
  return ai;
}

afterEach(() => {
  axGlobals.onUsage = undefined;
  axGlobals.beforeExecution = undefined;
});

describe('global usage observer', () => {
  it('isolates parallel attempts without replacing the application observer', async () => {
    const events: Readonly<AxUsageEvent>[] = [];
    axGlobals.onUsage = (event) => {
      events.push(event);
    };
    const service = createService();
    const stream = createService({ stream: true });
    const env = environment({
      name: 'scope',
      count: 2,
      setup: () => ({}),
      generateTask: ({ seed }) => ({ input: seed, expected: seed }),
      verify: ({ prediction, expected, diagnostics }) => ({
        matches:
          prediction === expected &&
          diagnostics?.modelCalls === (expected === 2 ? 1 : 2),
      }),
    });
    const compare = () =>
      env.compare(
        {
          run: async ({ input, runOptions: { usageContext } }) => {
            await service.embed({ texts: ['hello'] }, { usageContext });
            if (input !== 2) {
              const response = await stream.chat(
                { chatPrompt: [{ role: 'user', content: 'hello' }] },
                { stream: true, usageContext }
              );
              if (response instanceof ReadableStream) {
                const reader = response.getReader();
                while (!(await reader.read()).done) {}
              }
            }
            return input;
          },
        },
        { diagnostics: true, concurrency: 2 }
      );
    const reports = await Promise.all([compare(), compare()]);
    expect(events).toHaveLength(6);
    expect(new Set(events.map((e) => e.context?.runId)).size).toBe(4);
    for (const report of reports) {
      expect(report[0]!.passed).toBe(2);
      expect(report.summary().policies[0]!.diagnostics).toMatchObject({
        models: ['usage-test-embed-model', 'usage-test-model'],
        meteredAttempts: 2,
        modelCalls: 3,
        tokens: 60,
        httpRetries: 0,
      });
    }
  });

  it('distinguishes transport retries from completed calls and unknown token counts', async () => {
    const service = createService();
    const fetch = vi.mocked(service.getOptions().fetch!);
    fetch.mockResolvedValueOnce(new Response('busy', { status: 429 }));
    const withoutUsage = createService({ includeUsage: false });
    const env = environment({
      name: 'retry',
      count: 1,
      setup: () => ({}),
      generateTask: () => ({ input: 0, expected: 0 }),
      verify: () => ({ ok: true }),
    });
    const report = await env.compare(
      {
        retry: async ({ runOptions: { usageContext } }) => {
          const request = {
            chatPrompt: [{ role: 'user' as const, content: 'hello' }],
          };
          await service.chat(request, {
            stream: false,
            usageContext,
            retry: { maxRetries: 1, initialDelayMs: 1 },
          });
          await withoutUsage.chat(request, { stream: false, usageContext });
          return 0;
        },
      },
      { diagnostics: true }
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(report.summary().policies[0]!.diagnostics).toMatchObject({
      modelCalls: 2,
      tokens: null,
      httpRetries: 1,
    });
  });

  it('emits an immutable attributed chat event once', async () => {
    const events: Readonly<AxUsageEvent>[] = [];
    const check = vi.fn(async (_event: AxBeforeExecutionEvent) => {});
    axGlobals.beforeExecution = check;
    axGlobals.onUsage = (event) => {
      events.push(event);
    };
    const ai = createService();

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hello' }] },
      {
        stream: false,
        sessionId: 'local-session-1',
        usageContext: {
          tenantId: 'tenant-call',
          userId: 'user-1',
          requestId: 'request-1',
          runId: 'run-1',
          attributes: { tier: 2, route: 'chat' },
        },
      }
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      operation: 'chat',
      ai: 'usage-test-ai',
      model: 'usage-test-model',
      tokens: usage,
      context: {
        tenantId: 'tenant-call',
        userId: 'user-1',
        requestId: 'request-1',
        runId: 'run-1',
        feature: 'assistant',
        attributes: {
          environment: 'test',
          tier: 2,
          route: 'chat',
        },
      },
      sessionId: 'local-session-1',
      remoteId: 'response-1',
      remoteRequestId: 'provider-request-1',
      remoteSessionId: 'provider-session-1',
      streaming: false,
    });
    expect(Object.isFrozen(events[0])).toBe(true);
    expect(Object.isFrozen(events[0]?.tokens)).toBe(true);
    expect(Object.isFrozen(events[0]?.context?.attributes)).toBe(true);
    expect(check).toHaveBeenCalledExactlyOnceWith({
      operation: 'chat',
      provider: 'usage-test-ai',
      model: 'usage-test-model',
      streaming: false,
      executionPath: undefined,
      context: events[0]?.context,
    });
    expect(Object.isFrozen(check.mock.calls[0]?.[0].context.attributes)).toBe(
      true
    );
  });

  it('emits embedding and fully-consumed streaming usage once each', async () => {
    const events: Readonly<AxUsageEvent>[] = [];
    axGlobals.onUsage = (event) => {
      events.push(event);
    };

    const embedAI = createService();
    await embedAI.embed(
      { texts: ['hello'] },
      { usageContext: { requestId: 'embed-request' } }
    );

    const streamAI = createService({ stream: true });
    const response = await streamAI.chat(
      { chatPrompt: [{ role: 'user', content: 'hello' }] },
      {
        stream: true,
        usageContext: { requestId: 'stream-request' },
      }
    );
    expect(response).toBeInstanceOf(ReadableStream);
    if (response instanceof ReadableStream) {
      const reader = response.getReader();
      while (!(await reader.read()).done) {}
    }

    expect(
      events.map(({ operation, streaming, context }) => ({
        operation,
        streaming,
        requestId: context?.requestId,
      }))
    ).toEqual([
      {
        operation: 'embed',
        streaming: false,
        requestId: 'embed-request',
      },
      {
        operation: 'chat',
        streaming: true,
        requestId: 'stream-request',
      },
    ]);
  });

  it('does not emit without provider usage', async () => {
    const observer = vi.fn();
    axGlobals.onUsage = observer;
    const ai = createService({ includeUsage: false });

    await ai.chat(
      { chatPrompt: [{ role: 'user', content: 'hello' }] },
      { stream: false }
    );

    expect(observer).not.toHaveBeenCalled();
  });

  it('keeps synchronous and asynchronous observer failures fail-open', async () => {
    const ai = createService();
    axGlobals.onUsage = () => {
      throw new Error('observer failed');
    };

    await expect(
      ai.chat(
        { chatPrompt: [{ role: 'user', content: 'hello' }] },
        { stream: false }
      )
    ).resolves.toMatchObject({ results: [{ content: 'ok' }] });

    axGlobals.onUsage = async () => {
      throw new Error('async observer failed');
    };
    await expect(
      ai.embed({ texts: ['hello'] })
    ).resolves.toMatchObject<AxEmbedResponse>({ embeddings: [[1, 2, 3]] });
  });
});

describe('global execution guard', () => {
  it('denies a provider request before its limiter or fetch runs', async () => {
    const ai = createService({ stream: true });
    const reason = new Error('Tenant suspended');
    const rateLimiter = vi.fn();
    axGlobals.beforeExecution = async ({ operation, context }) => {
      if (operation === 'chat') throw reason;
      return context.userId !== 'blocked';
    };

    await expect(
      ai.chat(
        { chatPrompt: [{ role: 'user', content: 'hello' }] },
        { rateLimiter }
      )
    ).rejects.toMatchObject({ name: 'AxExecutionDeniedError', cause: reason });
    await expect(
      ai.embed(
        { texts: ['hello'] },
        { usageContext: { userId: 'blocked' }, rateLimiter }
      )
    ).rejects.toBeInstanceOf(AxExecutionDeniedError);
    expect(rateLimiter).not.toHaveBeenCalled();
    expect(ai.getOptions().fetch).not.toHaveBeenCalled();
  });

  it('checks a flow and its generator before blocking the nested model call', async () => {
    const ai = createService();
    const check = vi.fn(
      (event: AxBeforeExecutionEvent) => event.operation !== 'chat'
    );
    axGlobals.beforeExecution = check;
    const workflow = flow<{ question: string }>({
      usageContext: { tenantId: 'tenant-flow', attributes: { flow: true } },
    })
      .node(
        'lookup',
        ax('question -> answer', {
          usageContext: { attributes: { gen: true } },
        })
      )
      .execute('lookup', (state) => ({ question: state.question }), {
        options: { usageContext: { attributes: { node: true } } },
      });

    await expect(
      workflow.forward(
        ai,
        { question: 'hello' },
        {
          usageContext: { userId: 'caller', attributes: { request: true } },
        }
      )
    ).rejects.toBeInstanceOf(AxExecutionDeniedError);

    expect(check.mock.calls.map(([event]) => event.operation)).toEqual([
      'flow',
      'gen',
      'chat',
    ]);
    expect(check.mock.calls[2]?.[0]).toMatchObject({
      executionPath: 'root/lookup',
      context: {
        tenantId: 'tenant-flow',
        userId: 'caller',
        feature: 'assistant',
        attributes: {
          environment: 'test',
          tier: 1,
          flow: true,
          gen: true,
          request: true,
          node: true,
        },
      },
    });
    expect(ai.getOptions().fetch).not.toHaveBeenCalled();
  });

  it('rejects agent and streaming generator runs before they start', async () => {
    const ai = createService();
    const check = vi.fn((_event: AxBeforeExecutionEvent) => false);
    axGlobals.beforeExecution = check;
    const cachingFunction = vi.fn(() => ({ answer: 'cached' }));
    const program = ax('question -> answer', { cachingFunction });
    const assistant = agent('question -> answer', {
      usageContext: { tenantId: 'tenant-agent' },
    });

    await expect(
      program.streamingForward(ai, { question: 'hello' }).next()
    ).rejects.toBeInstanceOf(AxExecutionDeniedError);
    await expect(
      assistant.forward(
        ai,
        { question: 'hello' },
        {
          usageContext: { userId: 'denied' },
        }
      )
    ).rejects.toBeInstanceOf(AxExecutionDeniedError);

    expect(check.mock.calls[1]?.[0]).toMatchObject({
      operation: 'agent',
      context: { tenantId: 'tenant-agent', userId: 'denied' },
    });
    expect(cachingFunction).not.toHaveBeenCalled();
    expect(ai.getOptions().fetch).not.toHaveBeenCalled();
  });

  it('checks each native chat session response with the session context', async () => {
    const model = AxAIOpenAIModel.GPT6Astra;
    const check = vi.fn((_event: AxBeforeExecutionEvent) => true);
    const observer = vi.fn();
    axGlobals.beforeExecution = check;
    axGlobals.onUsage = observer;
    const fetch = vi.fn(
      async () =>
        new Response(
          `data: ${JSON.stringify({
            type: 'response.completed',
            response: {
              id: 'response-1',
              model,
              output: [],
              status: 'completed',
              usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
            },
          })}\n\n`,
          { headers: { 'Content-Type': 'text/event-stream' } }
        )
    );
    const ai = createAI({
      name: 'openai',
      apiKey: 'test',
      config: { model },
      options: { fetch, usageContext: { tenantId: 'tenant-default' } },
    });
    const session = await ai.openChatSession(
      { chatPrompt: [{ role: 'user', content: 'hello' }] },
      { usageContext: { userId: 'session-user' } }
    );
    try {
      const read = session.events()[Symbol.asyncIterator]();
      expect((await read.next()).value).toMatchObject({
        type: 'response.completed',
      });
      check.mockReturnValue(false);
      await expect(session.continue()).rejects.toBeInstanceOf(
        AxExecutionDeniedError
      );
      expect(check).toHaveBeenCalledTimes(2);
      expect(check.mock.calls[1]?.[0]).toMatchObject({
        operation: 'chat',
        streaming: true,
        model,
        context: { tenantId: 'tenant-default', userId: 'session-user' },
      });
      expect(observer).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          context: check.mock.calls[1]?.[0].context,
        })
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      session.close();
    }
  });
});

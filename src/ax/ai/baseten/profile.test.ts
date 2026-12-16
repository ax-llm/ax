// cspell:ignore moonshotai, zai, разговор
import { describe, expect, it } from 'vitest';
import { ax } from '../../dsp/template.js';
import { f, fn } from '../../index.js';
import { axGetSupportedAIModels } from '../catalog.js';
import type { AxAIServiceOptions, AxChatRequest } from '../types.js';
import { ai } from '../wrap.js';

const FLASH = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
const FLASH_1214 = 'deepseek-ai/DeepSeek-V4.1-Flash-1214';
const PIXEL = 'iVBORw0KGgo=';

type Sent = { headers: Headers; body: Record<string, any> };

const reply = (message: Record<string, unknown>, finish_reason = 'stop') =>
  new Response(
    JSON.stringify({
      id: 'x',
      object: 'chat.completion',
      created: 1,
      model: 'm',
      choices: [
        { index: 0, message: { role: 'assistant', ...message }, finish_reason },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );

const service = (
  args: {
    name?: string;
    model?: string;
    config?: Record<string, unknown>;
    options?: AxAIServiceOptions;
  } = {},
  respond: (n: number) => Response = () => reply({ content: 'ok' })
) => {
  const sent: Sent[] = [];
  const llm = ai({
    name: (args.name ?? 'baseten') as 'baseten',
    apiKey: 'key',
    ...(args.name && args.name !== 'baseten'
      ? { apiURL: 'https://provider.test/v1' }
      : {}),
    config: { model: args.model ?? FLASH, stream: false, ...args.config },
    options: {
      ...args.options,
      fetch: (async (_url: unknown, init?: RequestInit) => {
        sent.push({
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)),
        });
        return respond(sent.length - 1);
      }) as typeof fetch,
    },
  });
  return { llm, sent };
};

const hello: AxChatRequest = { chatPrompt: [{ role: 'user', content: 'hi' }] };

const send = async (
  args: Parameters<typeof service>[0] = {},
  request: AxChatRequest = hello,
  options?: AxAIServiceOptions
) => {
  const { llm, sent } = service(args);
  await llm.chat(request, options);
  return sent[0]!;
};

describe('Baseten profile', () => {
  it('caps output as max_tokens, and lets the caller set the cap', async () => {
    const { body } = await send();
    expect(body.max_tokens).toBe(40000);
    expect(body).not.toHaveProperty('max_completion_tokens');

    const configured = await send({ config: { maxTokens: 900 } });
    expect(configured.body.max_tokens).toBe(900);
    const perCall = await send(
      { config: { maxTokens: 900 } },
      { ...hello, modelConfig: { maxTokens: 77 } }
    );
    expect(perCall.body.max_tokens).toBe(77);
  });

  it('drops store', async () => {
    const { body } = await send({ config: { store: true } });
    expect(body).not.toHaveProperty('store');
  });

  // Baseten answers 400 to an effort the model does not list.
  it.each([
    [FLASH, ['none', 'low', 'low', 'medium', 'high', 'max']],
    [FLASH_1214, ['none', 'low', 'low', 'medium', 'high', 'max']],
    ['zai-org/GLM-5.2', ['none', 'none', 'high', 'high', 'high', 'max']],
    ['zai-org/GLM-5.3', ['none', 'low', 'low', 'high', 'high', 'max']],
    ['moonshotai/Kimi-K3', ['none', 'low', 'low', 'high', 'high', 'max']],
    [
      'meta-models/muse-spark-open',
      ['low', 'low', 'low', 'medium', 'high', 'xhigh'],
    ],
    [
      'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B',
      ['none', 'none', 'high', 'high', 'high', 'high'],
    ],
    [
      'openai/gpt-oss-120b',
      ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
    ],
  ])('sends %s only efforts it accepts', async (model, expected) => {
    const levels = [
      'none',
      'minimal',
      'low',
      'medium',
      'high',
      'highest',
    ] as const;
    const efforts: unknown[] = [];
    for (const thinkingTokenBudget of levels) {
      const { body } = await send({ model }, hello, { thinkingTokenBudget });
      efforts.push(body.reasoning_effort);
    }
    expect(efforts).toEqual(expected);
  });

  it('maps a configured effort, and lets a per-call budget win', async () => {
    const config = { reasoningEffort: 'xhigh' };
    expect((await send({ config })).body.reasoning_effort).toBe('max');
    const perCall = await send({ config }, hello, {
      thinkingTokenBudget: 'low',
    });
    expect(perCall.body.reasoning_effort).toBe('low');
    expect((await send()).body).not.toHaveProperty('reasoning_effort');
  });

  it('opts GLM 5.2 into thinking only when the effort sent turns it on', async () => {
    const model = 'zai-org/GLM-5.2';
    const args = async (thinkingTokenBudget?: 'none' | 'minimal' | 'low') =>
      (await send({ model }, hello, { thinkingTokenBudget })).body
        .chat_template_args;
    expect(await args('low')).toEqual({ enable_thinking: true });
    expect(await args('none')).toBeUndefined();
    expect(await args('minimal')).toBeUndefined();
    expect(await args()).toBeUndefined();
    const glm53 = await send({ model: 'zai-org/GLM-5.3' }, hello, {
      thinkingTokenBudget: 'high',
    });
    expect(glm53.body).not.toHaveProperty('chat_template_args');
  });

  it.each([FLASH, 'zai-org/GLM-5.3', 'some-org/new-model', 'custom-model'])(
    'reads reasoning_content from %s',
    async (model) => {
      const { llm } = service({ model }, () =>
        reply({ content: 'ok', reasoning_content: 'because' })
      );
      const response = await llm.chat(hello);
      if (response instanceof ReadableStream) throw new Error('streamed');
      expect(response.results[0]?.thought).toBe('because');
    }
  );

  it('sends past reasoning back to DeepSeek V4.1 Flash only', async () => {
    const request: AxChatRequest = {
      chatPrompt: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          thought: 'because',
          functionCalls: [
            { id: 'c1', type: 'function', function: { name: 'look' } },
          ],
        },
        { role: 'function', functionId: 'c1', result: 'seen' },
      ],
    };
    const assistant = async (model: string) =>
      (await send({ model }, request)).body.messages[1];
    for (const model of [FLASH, FLASH_1214]) {
      expect(await assistant(model)).toMatchObject({
        content: '',
        reasoning_content: 'because',
      });
    }
    for (const model of [
      `${FLASH}-Fast`,
      'zai-org/GLM-5.3',
      'org/other',
      'custom-model',
    ]) {
      const message = await assistant(model);
      expect(message).not.toHaveProperty('reasoning_content');
      expect(message).not.toHaveProperty('content');
    }
  });

  describe('session affinity', () => {
    const header = (sent: Sent) => sent.headers.get('x-session-affinity');

    it('sends promptCacheKey as a header, never in the body', async () => {
      const sent = await send({ options: { promptCacheKey: 'service' } });
      expect(header(sent)).toBe('service');
      expect(sent.headers.get('authorization')).toBe('Bearer key');
      expect(sent.body).not.toHaveProperty('prompt_cache_key');
    });

    it("prefers the call's key to the service's", async () => {
      const options = { promptCacheKey: 'service' };
      expect(
        header(await send({ options }, hello, { promptCacheKey: 'call' }))
      ).toBe('call');
      expect(header(await send({ options }, hello))).toBe('service');
      expect(header(await send())).toBeNull();
    });

    it('never sends a sessionId', async () => {
      const options = { sessionId: 'service-session' };
      const call = { sessionId: 'call-session' };
      expect(header(await send({ options }, hello, call))).toBeNull();
    });

    it.each([
      ['разговор/1', '%D1%80%D0%B0%D0%B7%D0%B3%D0%BE%D0%B2%D0%BE%D1%80%2F1'],
      ['two\nlines', 'two%0Alines'],
    ])('encodes a key a header cannot hold: %j', async (key, encoded) => {
      expect(header(await send({}, hello, { promptCacheKey: key }))).toBe(
        encoded
      );
    });

    it('is sent on a stream', async () => {
      const { llm, sent } = service(
        { options: { promptCacheKey: 'service' }, config: { stream: true } },
        () =>
          new Response('data: [DONE]\n\n', {
            headers: { 'content-type': 'text/event-stream' },
          })
      );
      const stream = await llm.chat(hello, { stream: true });
      if (stream instanceof ReadableStream) await stream.cancel();
      expect(sent[0]?.body.stream).toBe(true);
      expect(header(sent[0]!)).toBe('service');
    });

    it('covers generators, which pass no key of their own', async () => {
      const { llm, sent } = service(
        { options: { promptCacheKey: 'service' } },
        () => reply({ content: 'Response Text: ok' })
      );
      await ax('userInput:string -> responseText:string').forward(llm, {
        userInput: 'hi',
      });
      expect(header(sent[0]!)).toBe('service');
    });

    it('sends nothing on a provider that names no header', async () => {
      const sent = await send(
        { name: 'openai-compatible', model: 'm' },
        hello,
        { promptCacheKey: 'call' }
      );
      expect(header(sent)).toBeNull();
      expect(sent.body).not.toHaveProperty('prompt_cache_key');
    });
  });

  describe('images in tool results', () => {
    const toolResult = (
      content: Extract<
        AxChatRequest['chatPrompt'][number],
        { role: 'function' }
      >['content']
    ): AxChatRequest => ({
      chatPrompt: [
        { role: 'user', content: 'look' },
        {
          role: 'assistant',
          functionCalls: [
            { id: 'c1', type: 'function', function: { name: 'look' } },
            { id: 'c2', type: 'function', function: { name: 'look' } },
          ],
        },
        { role: 'function', functionId: 'c1', result: 'fallback', content },
        { role: 'function', functionId: 'c2', result: 'plain' },
      ],
    });
    const image = {
      type: 'image',
      mimeType: 'image/png',
      image: PIXEL,
      altText: 'a page',
    } as const;

    it.each([FLASH, FLASH_1214])(
      'reach %s inside their own tool message',
      async (model) => {
        const { body } = await send(
          { model },
          toolResult([{ type: 'text', text: 'Loaded.' }, image])
        );
        expect(body.messages.slice(2)).toEqual([
          {
            role: 'tool',
            tool_call_id: 'c1',
            content: [
              { type: 'text', text: 'Loaded.' },
              {
                type: 'image_url',
                image_url: {
                  url: `data:image/png;base64,${PIXEL}`,
                  detail: 'auto',
                },
              },
            ],
          },
          { role: 'tool', tool_call_id: 'c2', content: 'plain' },
        ]);
      }
    );

    it('keep a result without an image as text', async () => {
      const { body } = await send(
        {},
        toolResult([
          { type: 'text', text: 'one' },
          { type: 'text', text: 'two' },
        ])
      );
      expect(body.messages[2].content).toBe('one\ntwo');
    });

    it.each([
      ['baseten', 'zai-org/GLM-5.3'],
      ['openai-compatible', FLASH],
      ['together', 'deepseek-ai/DeepSeek-V4'],
    ])('stay text on %s %s, which has not opted in', async (name, model) => {
      const named = await send({ name, model }, toolResult([image]));
      expect(named.body.messages[2].content).toBe('a page');
      const { altText: _, ...bare } = image;
      const unnamed = await send({ name, model }, toolResult([bare]));
      expect(unnamed.body.messages[2].content).toBe(
        '[MCP image result: image/png]'
      );
    });

    it('go from a tool handler to the model', async () => {
      const { llm, sent } = service({}, (n) =>
        n === 0
          ? reply(
              {
                content: null,
                tool_calls: [
                  {
                    id: 'c1',
                    type: 'function',
                    function: { name: 'screenshot', arguments: '{}' },
                  },
                ],
              },
              'tool_calls'
            )
          : reply({ content: 'Page Title: Example' })
      );
      const screenshot = fn('screenshot')
        .description('Take a screenshot of the page')
        .handler(() => [{ type: 'image', mimeType: 'image/png', image: PIXEL }])
        .build();
      const { pageTitle } = await ax(
        f()
          .input('userInput', f.string())
          .output('pageTitle', f.string())
          .build(),
        { functions: [screenshot] }
      ).forward(llm, { userInput: 'What page is this?' }, { stream: false });
      expect(pageTitle).toBe('Example');
      const tool = sent[1]!.body.messages.find((m: any) => m.role === 'tool');
      expect(tool.content).toEqual([
        {
          type: 'image_url',
          image_url: { url: `data:image/png;base64,${PIXEL}`, detail: 'auto' },
        },
      ]);
    });
  });

  it('reports images, prices and context windows per model', () => {
    const { llm } = service();
    expect(llm.getFeatures(FLASH).media.images.supported).toBe(true);
    expect(llm.getFeatures(FLASH_1214).media.images.supported).toBe(true);
    expect(llm.getFeatures('zai-org/GLM-5.3').media.images.supported).toBe(
      false
    );
    const baseten = axGetSupportedAIModels().find((p) => p.name === 'baseten')!;
    expect(baseten.models).toHaveLength(13);
    for (const model of baseten.models) {
      expect(model.promptTokenCostPer1M).toBeGreaterThan(0);
      expect(model.completionTokenCostPer1M).toBeGreaterThan(0);
      expect(model.contextWindow).toBeGreaterThan(0);
      // A listed model without a rule would be sent efforts it rejects.
      expect(llm.getFeatures(model.name).hasThinkingBudget).toBe(true);
    }
  });
});

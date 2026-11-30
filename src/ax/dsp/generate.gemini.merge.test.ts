import { describe, expect, it, vi } from 'vitest';
import {
  type AxAIGoogleGeminiChatRequest,
  AxAIGoogleGeminiModel,
} from '../ai/google-gemini/types.js';
import {
  type AxFunction,
  type AxFunctionResultContent,
  AxMemory,
  ai,
  ax,
  fn,
} from '../index.js';

function createMockFetch(body: unknown, capture: { lastBody?: any }) {
  return vi
    .fn()
    .mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      try {
        if (init?.body && typeof init.body === 'string') {
          capture.lastBody = JSON.parse(init.body);
        }
      } catch {}
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
}

describe('ax.forward with Google Gemini merges per-key options and config', () => {
  it('merges thinkingTokenBudget and modelConfig from models[key] when selecting model key', async () => {
    const llm = ai({
      name: 'google-gemini',
      apiKey: 'key',
      config: { model: AxAIGoogleGeminiModel.Gemini25Flash },
      models: [
        {
          key: 'key1',
          model: AxAIGoogleGeminiModel.Gemini25Flash,
          description: 'preset with thinking+config',
          // Provider-specific config that should be normalized into modelConfig and per-model options
          config: {
            maxTokens: 1234,
            temperature: 0.3,
            thinking: {
              thinkingTokenBudget: 1000, // maps ~ to 'low' level (≈800 default)
              includeThoughts: true,
            },
          },
        },
      ],
    });

    const capture: { lastBody?: any } = {};
    const fetch = createMockFetch(
      {
        candidates: [
          {
            content: { parts: [{ text: 'ok' }] },
            finishReason: 'STOP',
          },
        ],
      },
      capture
    );

    llm.setOptions({ fetch });

    const gen = ax('userQuestion:string -> responseText:string');

    const out = await gen.forward(
      llm,
      { userQuestion: 'hi' },
      { model: 'key1', stream: false }
    );

    expect(typeof out.responseText === 'string').toBe(true);
    expect(fetch).toHaveBeenCalled();

    // Validate merged request body
    const reqBody = capture.lastBody;
    expect(reqBody?.generationConfig).toBeDefined();
    expect(reqBody.generationConfig.maxOutputTokens).toBe(1234);
    // Temperature maps directly
    expect(reqBody.generationConfig.temperature).toBeCloseTo(0.3, 5);

    // Thinking config merged from per-key options (numeric -> nearest level)
    expect(reqBody.generationConfig.thinkingConfig).toBeDefined();
    // With default Gemini levels, 1000 maps to the 'low' level (~800)
    expect(
      reqBody.generationConfig.thinkingConfig.thinkingBudget
    ).toBeGreaterThan(600);
    expect(reqBody.generationConfig.thinkingConfig.thinkingBudget).toBeLessThan(
      1400
    );
    // includeThoughts should reflect mapped showThoughts (true) when not overridden
    expect(reqBody.generationConfig.thinkingConfig.includeThoughts).toBe(true);
  });
});

describe('ax.forward with Gemini tool results', () => {
  it('replays typed fn content with its tool call ID and formats ordinary results', async () => {
    const image = {
      type: 'image',
      mimeType: 'image/png',
      image: 'aW1hZ2U=',
      altText: 'A product photo',
    } as const;
    const metadata = { content: [image], productId: 42 };
    const requests: AxAIGoogleGeminiChatRequest[] = [];
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      const parts =
        requests.length === 1
          ? [
              { functionCall: { id: 'photo-1', name: 'getPhoto', args: {} } },
              { functionCall: { id: 'meta-1', name: 'getMetadata', args: {} } },
            ]
          : [{ text: 'Answer: Photo received' }];
      return Response.json({
        candidates: [
          { content: { role: 'model', parts }, finishReason: 'STOP' },
        ],
      });
    });
    const llm = ai({
      name: 'google-gemini',
      apiKey: 'key',
      config: { model: AxAIGoogleGeminiModel.Gemini35Flash },
      options: { fetch },
    });
    const getPhoto = fn('getPhoto')
      .description('Return a product photo')
      .handler(() => [image] satisfies AxFunctionResultContent)
      .build();
    const getMetadata = fn('getMetadata')
      .description('Return the product metadata')
      .handler(() => metadata)
      .build();
    const functionResultFormatter = vi.fn((value: unknown) =>
      JSON.stringify(value)
    );
    const mem = new AxMemory();
    const program = ax('question -> answer');

    await expect(
      program.forward(
        llm,
        { question: 'What do the tools return?' },
        {
          functions: [getPhoto, getMetadata],
          functionResultFormatter,
          mem,
          stream: false,
        }
      )
    ).resolves.toEqual({ answer: 'Photo received' });

    expect(requests).toHaveLength(2);
    expect(requests[1]?.contents.at(-1)?.parts).toEqual([
      {
        functionResponse: {
          id: 'photo-1',
          name: 'getPhoto',
          response: { result: image.altText, media: [{ $ref: 'media-1' }] },
          parts: [
            {
              inlineData: {
                mimeType: image.mimeType,
                data: image.image,
                displayName: 'media-1',
              },
            },
          ],
        },
      },
      {
        functionResponse: {
          id: 'meta-1',
          name: 'getMetadata',
          response: { result: JSON.stringify(metadata) },
        },
      },
    ]);
    expect(mem.history(0)).toContainEqual({
      role: 'function',
      functionId: 'photo-1',
      result: image.altText,
      content: [image],
    });
    expect(functionResultFormatter).toHaveBeenCalledExactlyOnceWith(metadata);
  });

  // Runs one tool call and returns the parts of the turn that answers it.
  const toolResultParts = async (
    model: AxAIGoogleGeminiModel,
    tool: AxFunction
  ) => {
    const requests: AxAIGoogleGeminiChatRequest[] = [];
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      const parts =
        requests.length === 1
          ? [{ functionCall: { id: 'doc-1', name: 'getDoc', args: {} } }]
          : [{ text: 'Answer: Read it' }];
      return Response.json({
        candidates: [
          { content: { role: 'model', parts }, finishReason: 'STOP' },
        ],
      });
    });
    const llm = ai({
      name: 'google-gemini',
      apiKey: 'key',
      config: { model },
      options: { fetch },
    });
    await ax('question -> answer').forward(
      llm,
      { question: 'What does the document say?' },
      { functions: [tool], stream: false }
    );
    expect(requests).toHaveLength(2);
    return requests[1]?.contents.at(-1)?.parts;
  };

  const invoiceTool = fn('getDoc')
    .description('Return the invoice')
    .handler(
      () =>
        [
          { type: 'text', text: 'Invoice total is 42 USD' },
          {
            type: 'file',
            mimeType: 'application/pdf',
            data: 'cGRm',
            filename: 'invoice.pdf',
          },
        ] satisfies AxFunctionResultContent
    )
    .build();
  const invoiceText =
    'Invoice total is 42 USD\n[Tool file result: invoice.pdf (application/pdf)]';

  it('sends tool text once beside Gemini 3 media (#929)', async () => {
    await expect(
      toolResultParts(AxAIGoogleGeminiModel.Gemini35Flash, invoiceTool)
    ).resolves.toEqual([
      {
        functionResponse: {
          id: 'doc-1',
          name: 'getDoc',
          response: { result: invoiceText, media: [{ $ref: 'media-1' }] },
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: 'cGRm',
                displayName: 'media-1',
              },
            },
          ],
        },
      },
    ]);
  });

  it('sends tool text once beside inline media on earlier Gemini models (#929)', async () => {
    await expect(
      toolResultParts(AxAIGoogleGeminiModel.Gemini25Flash, invoiceTool)
    ).resolves.toEqual([
      {
        functionResponse: {
          id: 'doc-1',
          name: 'getDoc',
          response: { result: invoiceText },
        },
      },
      { inlineData: { mimeType: 'application/pdf', data: 'cGRm' } },
    ]);
  });

  it('sends MCP tool content once instead of the raw result JSON (#929)', async () => {
    const mcpTool: AxFunction = {
      name: 'getDoc',
      description: 'Return the invoice',
      protocol: { kind: 'mcp', namespace: 'docs', name: 'getDoc' },
      func: async () => ({
        content: [
          { type: 'text', text: 'Invoice total is 42 USD' },
          { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' },
        ],
        structuredContent: { total: 42 },
      }),
    };
    await expect(
      toolResultParts(AxAIGoogleGeminiModel.Gemini35Flash, mcpTool)
    ).resolves.toEqual([
      {
        functionResponse: {
          id: 'doc-1',
          name: 'getDoc',
          response: {
            result: 'Invoice total is 42 USD\n[Tool image result: image/png]',
            structuredContent: { total: 42 },
            media: [{ $ref: 'media-1' }],
          },
          parts: [
            {
              inlineData: {
                mimeType: 'image/png',
                data: 'aW1hZ2U=',
                displayName: 'media-1',
              },
            },
          ],
        },
      },
    ]);
  });
});

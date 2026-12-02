import { describe, expect, it } from 'vitest';
import { ax } from '../../dsp/template.js';
import { mergeFunctionCalls } from '../util.js';
import { ai } from '../wrap.js';

const chunk = (
  delta: Record<string, unknown>,
  finish: string | null = null
) => ({
  id: 'x',
  object: 'chat.completion.chunk',
  created: 0,
  model: 'm',
  choices: [{ index: 0, delta, finish_reason: finish }],
});

const sse = (events: unknown[]) =>
  new Response(
    `${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`,
    { headers: { 'Content-Type': 'text/event-stream' } }
  );

async function runWithFirstToolChunk(firstFunction: Record<string, unknown>) {
  let requests = 0;
  const fetch = async () => {
    requests++;
    if (requests > 1) {
      return sse([
        chunk({ role: 'assistant', content: 'Answer: refunded' }),
        chunk({}, 'stop'),
      ]);
    }
    return sse([
      chunk({ role: 'assistant', content: '' }),
      chunk({
        content: null,
        tool_calls: [
          { id: 'call-1', type: 'function', index: 0, function: firstFunction },
        ],
      }),
      chunk({
        tool_calls: [{ index: 0, function: { arguments: '{"orderId": ' } }],
      }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '"A100"}' } }] }),
      chunk({}, 'tool_calls'),
    ]);
  };

  const llm = ai({
    name: 'openai-compatible',
    apiKey: 'x',
    apiURL: 'https://fake.invalid/v1',
    config: { model: 'm' },
    options: { fetch: fetch as unknown as typeof globalThis.fetch },
  });

  const received: unknown[] = [];
  const result = await ax('refundRequest:string -> answer:string').forward(
    llm,
    { refundRequest: 'Refund order A100' },
    {
      functions: [
        {
          name: 'lookupOrder',
          description: 'Look up an order',
          parameters: {
            type: 'object',
            properties: {
              orderId: { type: 'string', description: 'The order id' },
            },
            required: ['orderId'],
          },
          func: async (args: unknown) => {
            received.push(args);
            return { amount: 20 };
          },
        },
      ],
    }
  );
  return { result, received };
}

describe('streamed tool call arguments (#940)', () => {
  it('joins argument text when the first chunk has no `arguments` key', async () => {
    const { result, received } = await runWithFirstToolChunk({
      name: 'lookupOrder',
    });
    expect(received).toEqual([{ orderId: 'A100' }]);
    expect(result.answer).toBe('refunded');
  });

  it('still works when the first chunk has `arguments: ""`', async () => {
    const { received } = await runWithFirstToolChunk({
      name: 'lookupOrder',
      arguments: '',
    });
    expect(received).toEqual([{ orderId: 'A100' }]);
  });

  it('mergeFunctionCalls treats a missing or null first params as empty', () => {
    const calls: Parameters<typeof mergeFunctionCalls>[0] = [];
    mergeFunctionCalls(calls, [
      { id: 'a', type: 'function', function: { name: 'f' } },
      {
        id: 'b',
        type: 'function',
        function: { name: 'g', params: null as unknown as string },
      },
    ]);
    mergeFunctionCalls(calls, [
      { id: 'a', type: 'function', function: { name: '', params: '{"x":' } },
      { id: 'b', type: 'function', function: { name: '', params: '{"y":' } },
    ]);
    mergeFunctionCalls(calls, [
      { id: 'a', type: 'function', function: { name: '', params: '1}' } },
      { id: 'b', type: 'function', function: { name: '', params: '2}' } },
    ]);
    expect(calls.map((c) => [c.function.name, c.function.params])).toEqual([
      ['f', '{"x":1}'],
      ['g', '{"y":2}'],
    ]);
  });
});

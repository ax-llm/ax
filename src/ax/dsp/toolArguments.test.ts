import { describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { AxFunctionProcessor, FunctionError } from './functions.js';
import { f, fn } from './sig.js';
import { ax } from './template.js';
import { axValidateToolArguments } from './toolArguments.js';

describe('tool dispatch', () => {
  it('returns field feedback and executes only the corrected AxGen call', async () => {
    const handler = vi.fn(() => 'saved');
    const save = fn('save')
      .description('Save the record')
      .arg('key', f.string())
      .handler(handler)
      .build();
    let count = 0;
    const ai = new AxMockAIService<string>({
      features: { functions: true, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        count++;
        if (count === 2) {
          expect(chatPrompt).toContainEqual(
            expect.objectContaining({
              role: 'function',
              functionId: 'c1',
              isError: true,
              result: expect.stringContaining('Expected string'),
            })
          );
        }
        return {
          results: [
            {
              index: 0,
              finishReason: 'stop' as const,
              ...(count < 3
                ? {
                    functionCalls: [
                      {
                        id: `c${count}`,
                        type: 'function' as const,
                        function: {
                          name: 'save',
                          params: JSON.stringify({
                            key: count === 1 ? 7 : 'abc',
                          }),
                        },
                      },
                    ],
                  }
                : { content: 'Answer: done' }),
            },
          ],
        };
      },
    });
    const trace: boolean[] = [];
    const result = await ax('task:string -> answer:string', {
      functions: [save],
    }).forward(
      ai,
      { task: 'Save abc' },
      {
        onFunctionCall: (call) => {
          trace.push(call.ok);
        },
      }
    );
    expect(result.answer).toBe('done');
    expect(trace).toEqual([false, true]);
    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith({ key: 'abc' });
  });

  it('runs the second scroll when the first exceeds the limit in the same turn', async () => {
    const handler = vi.fn(() => 'scrolled');
    const scroll = fn('scroll')
      .description('Scroll a document')
      .arg('pixels', f.number().max(10_000))
      .handler(handler)
      .build();
    const functionCalls = [12_000, 10_000].map((pixels, index) => ({
      id: `scroll-${index}`,
      type: 'function' as const,
      function: { name: 'scroll', params: JSON.stringify({ pixels }) },
    }));
    let turns = 0;
    const ai = new AxMockAIService<string>({
      features: { functions: true, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        if (++turns === 1) {
          return {
            results: [
              { index: 0, functionCalls, finishReason: 'stop' as const },
            ],
          };
        }
        expect(chatPrompt.filter((m) => m.role === 'function')).toMatchObject([
          { isError: true, result: expect.stringContaining('above maximum') },
          { result: 'scrolled' },
        ]);
        return {
          results: [
            {
              index: 0,
              content: 'Answer: done',
              finishReason: 'stop' as const,
            },
          ],
        };
      },
    });

    const result = await ax('task -> answer', { functions: [scroll] }).forward(
      ai,
      { task: 'Scroll the document' }
    );
    expect(result.answer).toBe('done');
    expect(turns).toBe(2);
    expect(handler).toHaveBeenCalledExactlyOnceWith({ pixels: 10_000 });
  });

  it.each([
    '{',
    'null',
    '{}',
    '',
    '{"rows":[{"kind":"bad"}]}',
    '{"rows":[{"kind":"a","key":2}]}',
  ])(
    'rejects %j before running an ordinary handler even with a reserved-looking name',
    async (args) => {
      const func = vi.fn();
      const processor = new AxFunctionProcessor([
        {
          name: '__axOutput',
          description: 'User tool',
          func,
          parameters: {
            type: 'object',
            properties: {
              rows: {
                description: 'Rows',
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    kind: {
                      description: 'kind',
                      type: 'string',
                      enum: ['a', 'b'],
                    },
                  },
                  required: ['kind'],
                  additionalProperties: false,
                },
              },
            },
            required: ['rows'],
          },
        },
      ]);
      await expect(
        processor.execute({ id: 'c1', name: '__axOutput', args })
      ).rejects.toBeInstanceOf(FunctionError);
      expect(func).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['a Unicode property', '^\\p{L}+$', 'café', 'café1'],
    ['a negated Unicode property', '^\\P{L}+$', '123', 'a123'],
    ['a legacy code unit count', '^.{1,2}$', '👍', '👍👍'],
    ['a literal property escape', '^\\\\p\\{L\\}..$', '\\p{L}👍', '\\p{L}👍👍'],
    ['a legacy class range', '^[\\p{L}\\w-.]+$', 'a-b.c', 'a b'],
  ])(
    'runs a tool whose pattern uses %s',
    async (_, pattern, valid, invalid) => {
      const func = vi.fn(() => 'saved');
      const processor = new AxFunctionProcessor([
        {
          name: 'save',
          description: 'Save a name',
          func,
          parameters: {
            type: 'object',
            properties: {
              name: { description: 'Name', type: 'string', pattern },
            },
            required: ['name'],
          },
        },
      ]);
      const call = (name: string) =>
        processor.execute({
          id: 'c1',
          name: 'save',
          args: JSON.stringify({ name }),
        });
      await expect(call(invalid)).rejects.toBeInstanceOf(FunctionError);
      expect(func).not.toHaveBeenCalled();
      await call(valid);
      expect(func).toHaveBeenCalledExactlyOnceWith({ name: valid });
    }
  );

  it('supports optional fields, explicit nullable values, and open objects', () => {
    const schema = {
      type: 'object',
      properties: { kind: { description: 'kind', type: ['string', 'null'] } },
      additionalProperties: true,
    };
    for (const args of [
      {},
      { kind: null },
      { kind: undefined },
      { kind: 'abc', extra: true },
    ])
      expect(() => axValidateToolArguments(schema, args)).not.toThrow();
    expect(() =>
      axValidateToolArguments(
        { ...schema, additionalProperties: false },
        { toString: 'not declared' }
      )
    ).toThrow();
    expect(() =>
      axValidateToolArguments(
        { type: 'array', items: { type: 'number' } },
        new Array(7)
      )
    ).toThrow();
  });
});

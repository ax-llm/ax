import { describe, expect, it } from 'vitest';
import { f, fn } from '../../dsp/sig.js';
import { ax } from '../../dsp/template.js';
import { ai } from '../wrap.js';
import { AxAIOpenAIModel } from './chat_types.js';
import type { AxAIOpenAIResponsesRequest } from './responses_types.js';

const model = AxAIOpenAIModel.GPT61Sol;
type Request = AxAIOpenAIResponsesRequest<typeof model>;

function mockProvider(respond: (request: Request, index: number) => unknown) {
  const requests: Request[] = [];
  const provider = ai({
    name: 'openai',
    apiKey: 'test',
    config: { model, stream: false },
    options: {
      fetch: async (url, init) => {
        expect(String(url)).toContain('/responses');
        const request = JSON.parse(String(init?.body)) as Request;
        requests.push(request);
        return Response.json({
          id: `response-${requests.length}`,
          model,
          status: 'completed',
          output: respond(request, requests.length - 1),
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        });
      },
    },
  });
  return { provider, requests };
}

describe('OpenAI Responses optional tool arguments', () => {
  it('preserves required/optional fields at every nesting level without changing strict output schemas', async () => {
    const tool = fn('lookup')
      .description('Look up records with optional paging and filters.')
      .arg('account', f.string())
      .arg('cursor', f.string().optional())
      .arg(
        'filter',
        f
          .object({
            status: f.class(['open', 'closed']),
            owner: f.string().optional(),
          })
          .optional()
      )
      .arg(
        'rows',
        f
          .object({ id: f.string(), label: f.string().optional() })
          .array()
          .optional()
      )
      .handler(() => [])
      .build();
    const parameters = structuredClone(tool.parameters);
    const outputSchema = {
      name: 'answer',
      strict: true,
      schema: {
        type: 'object',
        properties: { answer: { type: 'string' } },
        required: ['answer'],
        additionalProperties: false,
      },
    };
    const { provider, requests } = mockProvider(() => []);
    await provider.chat(
      {
        chatPrompt: [{ role: 'user', content: 'Look up this account.' }],
        functions: [tool],
        responseFormat: { type: 'json_schema', schema: outputSchema },
      },
      { stream: false }
    );
    const wireTool = requests[0]!.tools?.find(
      (tool) => tool.type === 'function'
    );
    expect(wireTool).toMatchObject({ name: 'lookup', strict: false });
    expect(wireTool?.parameters).toEqual(parameters);
    expect(tool.parameters).toEqual(parameters);
    expect(parameters?.required).toEqual(['account']);
    expect(parameters?.properties?.filter?.required).toEqual(['status']);
    expect(parameters?.properties?.rows?.items?.required).toEqual(['id']);
    expect(requests[0]!.text?.format).toEqual({
      type: 'json_schema',
      ...outputSchema,
    });
  });

  it('executes an omitted first-page cursor and then the exact returned cursor', async () => {
    const cursors: (string | undefined)[] = [];
    const tool = fn('read_page')
      .description(
        'Read a page. Omit cursor for the first page; an empty string is invalid. Use nextCursor for the next page.'
      )
      .arg('cursor', f.string().optional())
      .handler(({ cursor }) => {
        if (cursors.length === 0 && cursor !== undefined)
          throw new Error('First-page cursor must be omitted.');
        if (cursors.length === 1 && cursor !== 'opaque-next-page')
          throw new Error('Use the returned cursor.');
        cursors.push(cursor);
        return cursor === undefined
          ? { row: 'first', nextCursor: 'opaque-next-page' }
          : { row: 'second' };
      })
      .build();
    const { provider, requests } = mockProvider((request, index) => {
      if (index < 2) {
        const wireTool = request.tools?.find(
          (tool) => tool.type === 'function'
        );
        // Reproduce the provider behavior confirmed by the live probe:
        // absent strict normalizes the optional string into a required field.
        const args =
          index === 1
            ? { cursor: 'opaque-next-page' }
            : wireTool?.strict === false
              ? {}
              : { cursor: '' };
        return [
          {
            type: 'function_call',
            id: `function-${index}`,
            call_id: `call-${index}`,
            name: 'read_page',
            arguments: JSON.stringify(args),
            status: 'completed',
          },
        ];
      }
      return [
        {
          type: 'message',
          id: 'message-final',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: 'answer: Read both pages.' }],
        },
      ];
    });
    const program = ax('task:string -> answer:string', {
      functions: [tool],
      functionCallMode: 'native',
      maxSteps: 4,
    });
    expect(
      await program.forward(
        provider,
        { task: 'Read every page.' },
        { stream: false }
      )
    ).toEqual({ answer: 'Read both pages.' });
    expect(cursors).toEqual([undefined, 'opaque-next-page']);
    expect(requests).toHaveLength(3);
    expect(
      requests.every((request) =>
        request.tools?.every(
          (tool) => tool.type !== 'function' || tool.strict === false
        )
      )
    ).toBe(true);
    expect(JSON.stringify(requests[1]!.input)).toContain('opaque-next-page');
  });
});

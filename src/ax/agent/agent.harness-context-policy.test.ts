import { describe, expect, it, vi } from 'vitest';
import { createContextPolicy } from '../../examples/agent-harness-context-policy.js';
import type { AxChatRequest } from '../ai/types.js';

type Message = AxChatRequest['chatPrompt'][number];
type Summarize = Parameters<typeof createContextPolicy>[0]['summarize'];
const exchange = (
  id: string,
  text = `evidence-${id}-${'x'.repeat(600)}`,
  tool = 'read'
): Message[] => [
  {
    role: 'assistant',
    functionCalls: [
      { id, type: 'function', function: { name: tool, params: {} } },
    ],
  },
  { role: 'function', functionId: id, result: text },
];
const history = (): AxChatRequest => ({
  chatPrompt: [
    { role: 'system', content: 'Pinned system instructions.' },
    { role: 'user', content: 'Original task: reconcile all records.' },
    ...exchange('first'),
    ...exchange('second'),
    { role: 'user', content: 'New constraint: exclude retired records.' },
    ...exchange('latest'),
  ],
});
const setup = (
  mode: Parameters<typeof createContextPolicy>[0]['mode'],
  summarize: Summarize = async () => 'Verified state; consult observation-1.'
) =>
  createContextPolicy({
    mode,
    task: 'Reconcile all records.',
    summarize,
    thresholdChars: 500,
    recentExchanges: 1,
    memoryChars: 200,
  });
const assertPairs = (messages: readonly Message[]) => {
  const called = new Set<string>();
  const results = new Set<string>();
  for (const message of messages) {
    if (message.role === 'assistant')
      for (const call of message.functionCalls ?? []) called.add(call.id);
    if (message.role === 'function') {
      expect(called.has(message.functionId)).toBe(true);
      results.add(message.functionId);
    }
  }
  expect(results).toEqual(called);
};
const functionIds = (request: AxChatRequest) =>
  request.chatPrompt.flatMap((message) =>
    message.role === 'function' ? [message.functionId] : []
  );

describe('experimental harness context policies', () => {
  it('leaves full history unchanged while archiving exact result text', async () => {
    const policy = setup('full');
    const request = history();
    const before = structuredClone(request);
    expect(await policy.transform(request)).toEqual(before);
    expect(request).toEqual(before);
    const read = policy.tools.find((tool) => tool.name === 'context_read')!;
    const archived = (await read.func({ id: 'observation-1' })) as {
      text: string;
    };
    expect(archived.text).toBe(
      (request.chatPrompt[3] as Extract<Message, { role: 'function' }>).result
    );
    expect(policy.metrics).toMatchObject({
      archiveReads: 1,
      archivedResults: 3,
      compactions: 0,
      maskedResults: 0,
    });
  });

  it('masks only older results while preserving call/result pairs and all user instructions', async () => {
    const policy = setup('mask');
    const request = history();
    const result = await policy.transform(request);
    assertPairs(result.chatPrompt);
    expect(functionIds(result)).toEqual(['first', 'second', 'latest']);
    expect(result.chatPrompt.filter(({ role }) => role === 'user')).toEqual(
      request.chatPrompt.filter(({ role }) => role === 'user')
    );
    expect(JSON.stringify(result)).not.toContain('evidence-first');
    expect(JSON.stringify(result)).toContain('observation-1');
    expect(JSON.stringify(result)).toContain('evidence-latest');
    expect(JSON.stringify(request)).toContain('evidence-first');
    expect(policy.metrics.maskedResults).toBe(2);
  });

  it('removes alternate structured content when masking, but archives it intact', async () => {
    const policy = setup('mask');
    const request = history();
    const original = request.chatPrompt[3] as Extract<
      Message,
      { role: 'function' }
    >;
    original.content = [{ type: 'text', text: 'ALTERNATE_RAW_PAYLOAD' }];
    const result = await policy.transform(request);
    expect(JSON.stringify(result)).not.toContain('ALTERNATE_RAW_PAYLOAD');
    const read = policy.tools.find((tool) => tool.name === 'context_read')!;
    expect(JSON.stringify(await read.func({ id: 'observation-1' }))).toContain(
      'ALTERNATE_RAW_PAYLOAD'
    );
  });

  it('keeps rereads on canonical source IDs without masking fresh views or merging business receipts', async () => {
    const policy = setup('mask');
    const request = history();
    await policy.transform(request);
    const read = policy.tools.find((tool) => tool.name === 'context_read')!;
    const originalText = (
      request.chatPrompt[3] as Extract<Message, { role: 'function' }>
    ).result;
    for (const iteration of [1, 2]) {
      const view = await read.func({
        id: 'observation-1',
        offset: 3,
        length: 12,
      });
      request.chatPrompt.push(
        ...exchange(`reread-${iteration}`, JSON.stringify(view), 'context_read')
      );
      const fresh = await policy.transform(request);
      expect(fresh.chatPrompt.at(-1)).toMatchObject({
        functionId: `reread-${iteration}`,
        result: JSON.stringify(view),
      });
      // Each independent write gets its own receipt entry, even with identical text.
      request.chatPrompt.push(
        ...exchange(`receipt-${iteration}`, 'same receipt', 'reports_submit')
      );
      const masked = await policy.transform(request);
      assertPairs(masked.chatPrompt);
      const priorView = masked.chatPrompt.find(
        (message) =>
          message.role === 'function' &&
          message.functionId === `reread-${iteration}`
      ) as Extract<Message, { role: 'function' }>;
      expect(priorView.result).toContain(
        'context_read({"id":"observation-1","offset":3,"length":12})'
      );
    }
    const index = (await read.func({})) as {
      results: { id: string; functionId: string }[];
    };
    expect(index.results).toHaveLength(5);
    expect(index.results.slice(-2)).toMatchObject([
      { id: 'observation-4', functionId: 'receipt-1' },
      { id: 'observation-5', functionId: 'receipt-2' },
    ]);
    expect(await read.func({ id: 'observation-1' })).toMatchObject({
      text: originalText,
    });
    request.chatPrompt.push(
      ...exchange('list-index', JSON.stringify(index), 'context_read')
    );
    await policy.transform(request);
    expect(policy.metrics.archivedResults).toBe(5);
    request.chatPrompt.push(
      ...exchange('latest-business-result', 'new result')
    );
    const maskedIndex = await policy.transform(request);
    const indexResult = maskedIndex.chatPrompt.find(
      (message) =>
        message.role === 'function' && message.functionId === 'list-index'
    ) as Extract<Message, { role: 'function' }>;
    expect(indexResult.result).toContain('context_read({})');
    expect(policy.metrics.archivedResults).toBe(6);
  });

  it('compacts complete old exchanges once, then summarizes only newly old history', async () => {
    const summarize = vi.fn<Summarize>(
      async () => 'Verified state; consult observation-1.'
    );
    const policy = setup('rolling', summarize);
    const request = history();
    const result = await policy.transform(request);
    expect(summarize).toHaveBeenCalledTimes(1);
    expect(summarize.mock.calls[0]?.[0]).toBe('');
    expect(summarize.mock.calls[0]?.[1]).toContain('observation-1');
    expect(summarize.mock.calls[0]?.[1]).toContain('evidence-first');
    expect(summarize.mock.calls[0]?.[1]).not.toContain('evidence-latest');
    assertPairs(result.chatPrompt);
    expect(functionIds(result)).toEqual(['latest']);
    expect(JSON.stringify(result)).toContain('exclude retired records');
    expect(JSON.stringify(result)).toContain('Original task');
    expect(JSON.stringify(result)).not.toContain('evidence-first');
    await policy.transform(request);
    expect(summarize).toHaveBeenCalledTimes(1);
    await policy.transform({
      ...request,
      chatPrompt: [...request.chatPrompt, ...exchange('newest')],
    });
    expect(summarize).toHaveBeenCalledTimes(2);
    expect(summarize.mock.calls[1]?.[0]).toContain('Verified state');
    expect(summarize.mock.calls[1]?.[1]).toContain('evidence-latest');
    expect(summarize.mock.calls[1]?.[1]).not.toContain('evidence-first');
    expect(policy.metrics.compactions).toBe(2);
  });

  it('does not discard history when the counted summarizer fails or returns empty output', async () => {
    const summarize = vi
      .fn<Parameters<typeof createContextPolicy>[0]['summarize']>()
      .mockRejectedValueOnce(new Error('Request budget exhausted'))
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('Valid working-state brief.');
    const policy = setup('rolling', summarize);
    const request = history();
    await expect(policy.transform(request)).rejects.toThrow('budget exhausted');
    await expect(policy.transform(request)).rejects.toThrow(
      'empty working-state'
    );
    expect(policy.metrics.compactions).toBe(0);
    expect(policy.metrics.discardedExchanges).toBe(0);
    await policy.transform(request);
    expect(policy.metrics.compactions).toBe(1);
    expect(policy.metrics.discardedExchanges).toBe(2);
  });

  it('records overlong summaries and keeps original evidence retrievable', async () => {
    const policy = setup(
      'rolling',
      vi.fn(async () => 's'.repeat(1000))
    );
    const result = await policy.transform(history());
    expect(JSON.stringify(result)).not.toContain('s'.repeat(201));
    expect(policy.metrics.summaryTruncations).toBe(1);
    const read = policy.tools.find((tool) => tool.name === 'context_read')!;
    expect(JSON.stringify(await read.func({ id: 'observation-1' }))).toContain(
      'evidence-first'
    );
  });

  it('warns editable state before removal, without advancing on an identical retry', async () => {
    const policy = setup('editable');
    const request = history();
    const warning = await policy.transform(request);
    expect(functionIds(warning)).toEqual(['first', 'second', 'latest']);
    expect(JSON.stringify(warning)).toContain('Context budget warning');
    expect(functionIds(await policy.transform(request))).toEqual([
      'first',
      'second',
      'latest',
    ]);
    const write = policy.tools.find((tool) => tool.name === 'context_write')!;
    expect(
      await write.func({ state: 'Keep the latest budget; observation-1.' })
    ).toEqual({
      savedCharacters: 38,
    });
    const next = await policy.transform({
      ...request,
      chatPrompt: [
        ...request.chatPrompt,
        {
          role: 'assistant',
          functionCalls: [
            {
              id: 'save',
              type: 'function',
              function: { name: 'context_write', params: { state: 'saved' } },
            },
          ],
        },
        {
          role: 'function',
          functionId: 'save',
          result: '{"savedCharacters":38}',
        },
      ],
    });
    expect(functionIds(next)).toEqual(['latest', 'save']);
    assertPairs(next.chatPrompt);
    expect(JSON.stringify(next)).toContain('Keep the latest budget');
    expect(JSON.stringify(next)).toContain('exclude retired records');
    expect(policy.metrics).toMatchObject({
      memoryWrites: 1,
      discardedExchanges: 2,
      compactions: 0,
    });
    expect(await write.func({ state: 'x'.repeat(201) })).toMatchObject({
      isError: true,
      error: expect.stringContaining('exceeds 200'),
    });
    expect(policy.metrics.memoryWrites).toBe(1);
  });

  it.each(['mask', 'rolling', 'editable'] as const)(
    'retains incomplete call groups under %s',
    async (mode) => {
      const policy = setup(mode);
      const request = history();
      request.chatPrompt.splice(2, 0, {
        role: 'assistant',
        functionCalls: [
          {
            id: 'pending',
            type: 'function',
            function: { name: 'wait', params: {} },
          },
        ],
      });
      await policy.transform(request);
      const result = await policy.transform({
        ...request,
        chatPrompt: [...request.chatPrompt, ...exchange('newest')],
      });
      expect(JSON.stringify(result)).toContain('"id":"pending"');
    }
  );

  it.each(['full', 'mask', 'rolling', 'editable'] as const)(
    'provides stable paginated archive access in %s with no task oracle',
    async (mode) => {
      const policy = setup(mode);
      await policy.transform(history());
      await policy.transform(history());
      const read = policy.tools.find((tool) => tool.name === 'context_read')!;
      const index = (await read.func({})) as {
        results: {
          id: string;
          functionId: string;
          tool: string;
          characters: number;
        }[];
      };
      expect(index.results).toHaveLength(3);
      expect(index.results[0]).toMatchObject({
        id: 'observation-1',
        functionId: 'first',
        tool: 'read',
      });
      expect(JSON.stringify(index)).not.toContain('evidence-first');
      const first = (await read.func({ id: 'observation-1', length: 4 })) as {
        text: string;
        nextOffset: number;
      };
      const rest = (await read.func({
        id: 'observation-1',
        offset: first.nextOffset,
      })) as { text: string };
      expect(first.text + rest.text).toBe(`evidence-first-${'x'.repeat(600)}`);
      expect(await read.func({ id: 'missing' })).toMatchObject({
        isError: true,
        error: expect.stringContaining('Unknown archive'),
      });
      expect(await read.func({ offset: -1 })).toMatchObject({
        isError: true,
        error: expect.stringContaining('nonnegative'),
      });
      expect(policy.metrics.archivedResults).toBe(3);
    }
  );
});

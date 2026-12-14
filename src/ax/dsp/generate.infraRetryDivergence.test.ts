// cspell:ignore Pariss tial
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AxMockAIService } from '../ai/mock/api.js';
import type { AxChatRequest, AxChatResponse } from '../ai/types.js';
import { AxMemory } from '../mem/memory.js';
import { AxAIServiceNetworkError } from '../util/apicall.js';
import { type AxSignature, f, fn } from './sig.js';
import { ax } from './template.js';
import type { AxGenDeltaOut } from './types.js';
import { mergeDeltas } from './util.js';

type Chunk = Partial<AxChatResponse['results'][number]>;
/** One model call: its chunks, then a dropped connection when `dies`. */
type Reply = { chunks: Chunk[]; dies?: true };

const dies = (...chunks: Chunk[]): Reply => ({ chunks, dies: true });
const ends = (...chunks: Chunk[]): Reply => ({ chunks });
const text = (content: string): Chunk => ({ content });
const thought = (value: string): Chunk => ({ thought: value });
const lookupCall: Chunk = {
  functionCalls: [
    { id: 'c1', type: 'function', function: { name: 'lookup', params: '{}' } },
  ],
  finishReason: 'function_call',
};
const lookup = fn('lookup')
  .description('Look something up')
  .handler(async () => 'green')
  .build();

const scripted = (replies: Reply[]) => {
  const requests: AxChatRequest['chatPrompt'][] = [];
  const llm = new AxMockAIService<string>({
    name: 'mock',
    features: { functions: true, streaming: true, structuredOutputs: true },
    chatResponse: async (req) => {
      const reply = replies[requests.length];
      requests.push(structuredClone(req.chatPrompt) as typeof req.chatPrompt);
      if (!reply) throw new Error('scripted client exhausted');
      const chunks = [...reply.chunks];
      return new ReadableStream<AxChatResponse>({
        pull(controller) {
          const next = chunks.shift();
          if (next) controller.enqueue({ results: [{ index: 0, ...next }] });
          else if (reply.dies)
            controller.error(
              new AxAIServiceNetworkError(
                new Error('socket hang up'),
                '',
                undefined,
                undefined
              )
            );
          else controller.close();
        },
      });
    },
  });
  return { llm, requests };
};

const run = async (
  signature: string | AxSignature,
  replies: Reply[],
  functions: (typeof lookup)[] = []
) => {
  const values = { question: 'q' };
  const streamed = scripted(replies);
  const deltas: AxGenDeltaOut<Record<string, unknown>>[] = [];
  const streaming = (async () => {
    for await (const delta of ax(signature, { functions }).streamingForward(
      streamed.llm,
      values
    )) {
      deltas.push(structuredClone(delta));
    }
  })();
  const forward = ax(signature, { functions }).forward(
    scripted(replies).llm,
    values,
    { stream: true }
  );
  const settled = Promise.all([streaming, forward]);
  settled.catch(() => {});
  await vi.runAllTimersAsync();
  const [, output] = await settled;

  // Consumers discard older versions and merge the rest.
  let buffer: AxGenDeltaOut<Record<string, unknown>>[] = [];
  let version = 0;
  for (const delta of deltas) {
    expect(delta.version).toBeGreaterThanOrEqual(version);
    if (delta.version !== version) buffer = [];
    version = delta.version;
    buffer = mergeDeltas(buffer, structuredClone(delta));
  }
  const merged = buffer[0]?.delta ?? {};
  expect(output).toEqual(merged);
  return { merged, deltas, version, requests: streamed.requests };
};

describe('AxGen retry of a stream that died after output', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, string, Reply[], Record<string, unknown>]>([
    [
      'different text',
      'question:string -> answer:string',
      [dies(text('Answer: par')), ends(text('Answer: wh'), text('ole'))],
      { answer: 'whole' },
    ],
    [
      'text that diverges after a shared prefix',
      'question:string -> answer:string',
      [dies(text('Answer: parse')), ends(text('Answer: par'), text('tial'))],
      { answer: 'partial' },
    ],
    [
      'a shorter text',
      'question:string -> answer:string',
      [dies(text('Answer: Pariss')), ends(text('Answer: Paris'))],
      { answer: 'Paris' },
    ],
    [
      'different code',
      'question:string -> script:code',
      [
        dies(text('Script: ```js\nsend("a")\n'), text('fin')),
        ends(text('Script: ```js\nconst r = send("a")\n```')),
      ],
      { script: 'const r = send("a")' },
    ],
    [
      'a field the retry leaves out',
      'question:string -> answer:string, note?:string',
      [dies(text('Answer: x\nNote: hey')), ends(text('Answer: x'))],
      { answer: 'x' },
    ],
    [
      'a later field that differs',
      'question:string -> answer:string, note:string',
      [
        dies(text('Answer: x\nNote: one')),
        ends(text('Answer: x\nNote: '), text('two')),
      ],
      { answer: 'x', note: 'two' },
    ],
    [
      'a different thought',
      'question:string -> answer:string',
      [
        dies(thought('A one'), text('Answer: x')),
        ends(thought('B two'), text('Answer: x')),
      ],
      { thought: 'B two', answer: 'x' },
    ],
    [
      'a second failure',
      'question:string -> answer:string',
      [
        dies(text('Answer: one')),
        dies(text('Answer: two')),
        ends(text('Answer: three')),
      ],
      { answer: 'three' },
    ],
  ])('returns only the retry: %s', async (_name, signature, replies, want) => {
    const { merged, version } = await run(signature, replies);
    expect(merged).toEqual(want);
    expect(version).toBeGreaterThan(0);
  });

  it('replaces array items that differ', async () => {
    const people = (...names: string[]) =>
      names.map((name) => `{"name":"${name}","bio":"${'long '.repeat(20)}"}`);
    const { merged, deltas } = await run(
      f()
        .input('question', f.string())
        .output(
          'people',
          f.object({ name: f.string(), bio: f.string() }).array()
        )
        .useStructured()
        .build(),
      [
        dies(
          text(`{"people":[${people('Ann', 'Bo').join(',')},`),
          text(`${people('Cy').join(',')},`)
        ),
        ends(
          text(`{"people":[${people('Ann', 'Di').join(',')},`),
          text(`${people('Ed').join(',')}]}`)
        ),
      ]
    );
    const names = (delta: Record<string, unknown>) =>
      (delta.people as { name: string }[]).map((person) => person.name);
    // The dead attempt did yield items, so this covers the array path.
    expect(deltas[0]?.version).toBe(0);
    expect(names(merged)).toEqual(['Ann', 'Di', 'Ed']);
  });

  it('does not append to a rejected answer', async () => {
    const { merged } = await run(
      'question:string -> answer:string, score:number',
      [
        ends(text('Answer: first\nScore: bad')),
        dies(),
        ends(text('Answer: second\nScore: 4')),
      ]
    );
    expect(merged).toEqual({ answer: 'second', score: 4 });
  });

  it('keeps the version when the retry repeats the same text', async () => {
    const { merged, deltas } = await run('question:string -> answer:string', [
      dies(text('Answer: hel')),
      ends(text('Answer: he'), text('llo')),
    ]);
    expect(merged).toEqual({ answer: 'hello' });
    expect(deltas).toEqual([
      { version: 0, index: 0, delta: { answer: 'hel' } },
      { version: 0, index: 0, delta: { answer: 'lo' } },
    ]);
  });

  it('keeps the version when only an earlier step had a thought', async () => {
    const { merged, deltas } = await run(
      'question:string -> answer:string',
      [
        ends(thought('T1 '), lookupCall),
        dies(text('Answer: hel')),
        ends(text('Answer: hel'), text('lo')),
      ],
      [lookup]
    );
    expect(merged).toEqual({ thought: 'T1 ', answer: 'hello' });
    expect(deltas.map((delta) => delta.version)).toEqual([0, 0, 0]);
  });

  it('keeps a finished assistant turn when a request fails outright', async () => {
    const mem = new AxMemory();
    const { llm, requests } = scripted([dies(), ends(text('Answer: ok'))]);
    const gen = ax('question:string -> answer:string');
    // A turn another caller finished after this run's request was added.
    const addRequest = mem.addRequest.bind(mem);
    mem.addRequest = (items, sessionId) => {
      addRequest(items, sessionId);
      mem.addResponse([{ index: 0, content: 'finished' }], sessionId);
    };
    const result = gen.forward(llm, { question: 'q' }, { stream: true, mem });
    result.catch(() => {});
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ answer: 'ok' });
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[0]?.at(-1)).toMatchObject({ content: 'finished' });
  });

  it('keeps the thought of earlier steps', async () => {
    const { merged } = await run(
      'question:string -> answer:string',
      [
        ends(thought('T1 '), lookupCall),
        dies(thought('T2 a'), text('Answer: par')),
        ends(thought('T2 b'), text('Answer: whole')),
      ],
      [lookup]
    );
    expect(merged).toEqual({ thought: 'T1 T2 b', answer: 'whole' });
  });

  it('drops the dead text when the retry calls a tool instead', async () => {
    const { merged } = await run(
      'question:string -> answer:string',
      [
        dies(text('Answer: draft')),
        ends(lookupCall),
        ends(text('Answer: green')),
      ],
      [lookup]
    );
    expect(merged).toEqual({ answer: 'green' });
  });

  it('keeps a finished tool call whose tool lost its connection', async () => {
    // Dropping it would let the model ask again for the tools that did run.
    const ran: string[] = [];
    const tool = (name: string, fails: boolean) =>
      fn(name)
        .description(`Run the ${name} tool`)
        .handler(async () => {
          ran.push(name);
          if (fails && ran.filter((other) => other === name).length === 1) {
            throw new AxAIServiceNetworkError(
              new Error('socket hang up'),
              '',
              undefined,
              undefined
            );
          }
          return 'ok';
        })
        .build();
    const calls: Chunk = {
      functionCalls: ['send', 'ask'].map((name) => ({
        id: name,
        type: 'function' as const,
        function: { name, params: '{}' },
      })),
      finishReason: 'function_call',
    };
    const { llm, requests } = scripted([ends(calls), ends(text('Answer: ok'))]);
    const gen = ax('question:string -> answer:string', {
      functions: [tool('send', false), tool('ask', true)],
    });
    const result = gen.forward(llm, { question: 'q' }, { stream: true });
    result.catch(() => {});
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ answer: 'ok' });
    expect(requests[1]?.at(-1)).toMatchObject({
      role: 'assistant',
      functionCalls: [{ id: 'send' }, { id: 'ask' }],
    });
    expect(ran).toEqual(['send', 'ask']);
  });

  it('does not send the cut-off reply back to the model', async () => {
    const { requests } = await run('question:string -> answer:string', [
      dies(text('Answer: par')),
      ends(text('Answer: whole')),
    ]);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
  });
});

import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import type { AxChatResponse } from '../ai/types.js';
import {
  appendObservation,
  continueAppendPrompt,
  newAppendPromptState,
  noteTurnResults,
} from './agentInternal/appendPrompt.js';
import type { AxTurnRecord } from './agentInternal/turnRecords.js';
import type { ActionLogEntry } from './contextManager.js';
import { agent } from './index.js';

function reply(content: string): AxChatResponse {
  return {
    results: [{ index: 0, content, finishReason: 'stop' }],
    modelUsage: {
      ai: 'mock',
      model: 'mock',
      tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    },
  };
}

const executorReplies = [
  'Javascript Code: const total = 1 + 1; console.log(total)',
  // Two fenced blocks: parsed, but the agent will not run it.
  '```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```',
  'Javascript Code: console.log(total * 3)',
  'Javascript Code: await final("Report the value", { value: total })',
];

type Message = { role: string; content?: unknown; cache?: boolean };

async function run(
  options: Record<string, unknown>,
  forwardOptions: Record<string, unknown> = {}
) {
  const records: AxTurnRecord[] = [];
  const sent: Message[][] = [];
  let executorCalls = 0;
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      sent.push(JSON.parse(JSON.stringify(chatPrompt)));
      const system = String(chatPrompt[0]?.content ?? '');
      if (system.includes('You (`distiller`)')) {
        return reply('Javascript Code: await final("Report the value", {})');
      }
      if (system.includes('You (`executor`)')) {
        return reply(executorReplies[executorCalls++] ?? '');
      }
      return reply('Answer: 2');
    },
  });
  const program = agent('task:string -> answer:number', {
    functionDiscovery: false,
    directResponse: 'off',
    maxTurns: 6,
    ...options,
  });
  const result = await program.forward(
    ai,
    { task: 'Add one and one.' },
    {
      onTurnRecord: (record: Readonly<AxTurnRecord>) => {
        records.push(record as AxTurnRecord);
      },
      ...forwardOptions,
    }
  );
  const executor = records.filter(
    (record) => record.identity.stage === 'executor'
  );
  return { result, records, executor, sent };
}

const shape = (messages: readonly Message[]) =>
  messages.map(({ role, content }) => ({ role, content }));

describe('promptLayout', () => {
  it('renders every executor turn afresh by default', async () => {
    const { executor, result } = await run({});
    expect(result.answer).toBe(2);
    expect(executor).toHaveLength(4);
    for (const record of executor) {
      expect(record.messages.map((message) => message.role)).toEqual([
        'system',
        'user',
      ]);
    }
    const fresh = await run({ promptLayout: 'fresh' });
    expect(fresh.executor.map((record) => record.messages)).toEqual(
      executor.map((record) => record.messages)
    );
  });

  it("extends the previous turn's prompt and reply with 'append'", async () => {
    const { executor, result, records } = await run({
      promptLayout: 'append',
    });
    expect(result.answer).toBe(2);
    expect(executor).toHaveLength(4);
    for (let turn = 1; turn < executor.length; turn++) {
      const before = executor[turn - 1]!;
      const now = executor[turn]!;
      const prefix = [
        ...shape(before.messages),
        { role: 'assistant', content: before.reply },
      ];
      expect(shape(now.messages).slice(0, prefix.length)).toEqual(prefix);
      expect(now.messages).toHaveLength(prefix.length + 1);
      expect(now.messages.at(-1)!.role).toBe('user');
    }
    const observations = executor
      .slice(1)
      .map((record) => String(record.messages.at(-1)!.content));
    // The first result, and the runtime state it changed.
    expect(observations[0]).toMatch(/^Result:\n2\n\nLive Runtime State: /);
    expect(observations[0]).toContain('total');
    // The refused reply: its policy note, and the guidance it added.
    expect(observations[1]).toContain(
      'Result:\n[POLICY] Javascript Code must contain at most one fenced code block.'
    );
    expect(observations[1]).toContain('Guidance Log: - runtime policy,');
    expect(observations[1]).not.toContain('Live Runtime State');
    // The runtime state is shown again when it changed: here the turn read
    // `total`, which its provenance records.
    expect(observations[2]).toMatch(
      /^Result:\n6\n\nLive Runtime State: total: number = 2 \[.*read t3\]/
    );
    // The action log and context pressure are never repeated.
    for (const observation of observations) {
      expect(observation).not.toContain('Action Log:');
      expect(observation).not.toContain('Context Pressure:');
      expect(observation).not.toContain('```javascript');
    }
    // The other stages are unchanged.
    for (const record of records) {
      if (record.identity.stage !== 'executor') {
        expect(record.messages.map((message) => message.role)).toEqual([
          'system',
          'user',
        ]);
      }
    }
  });

  it('keeps one cache breakpoint at the end of the earlier turns', async () => {
    const { executor } = await run(
      { promptLayout: 'append' },
      { contextCache: { cacheBreakpoint: 'after-examples' } }
    );
    const last = executor.at(-1)!.messages as Message[];
    const assistants = last
      .map((message, index) => ({ ...message, index }))
      .filter((message) => message.role === 'assistant');
    expect(assistants).toHaveLength(3);
    expect(assistants.filter((message) => message.cache)).toHaveLength(1);
    expect(assistants.at(-1)!.cache).toBe(true);
  });

  it('refuses an unknown layout', () => {
    expect(() =>
      agent('task:string -> answer:number', {
        promptLayout: 'rewrite' as never,
      })
    ).toThrow("promptLayout must be 'fresh' or 'append'");
  });

  it('starts afresh after a reply that came as a function call', () => {
    const state = newAppendPromptState();
    continueAppendPrompt(state, {
      messages: [{ role: 'user', content: 'go' }],
      outputContract: 'function',
      reply: '',
      functionCalls: [{ name: '__axOutput', arguments: {} }],
      accepted: true,
    });
    expect(state.messages).toBeUndefined();
    continueAppendPrompt(state, undefined);
    expect(state.messages).toBeUndefined();
  });

  it('shows every action-log entry the turn added', () => {
    const entry = (turn: number, code: string, output: string) =>
      ({ turn, code, output, tags: [] }) as unknown as ActionLogEntry;
    const entries = [
      entry(1, 'a()', 'old'),
      entry(2, 'b()', 'first'),
      entry(2, 'c()', 'second'),
    ];
    const state = newAppendPromptState();
    noteTurnResults(state, entries, 1);
    // Nothing to continue from yet: the next turn renders afresh.
    expect(state.results).toEqual([]);
    state.messages = [{ role: 'user', content: 'go' }];
    noteTurnResults(state, entries, 1);
    expect(state.results).toEqual(['Result:\nfirst', 'Result:\nsecond']);
  });

  it('shows only what changed, and the added part of a value that grew', () => {
    const state = newAppendPromptState();
    state.shown = {
      task: 'same',
      guidanceLog: '- a',
      liveRuntimeState: 'x = 1',
    };
    state.results = ['Result:\nok'];
    const fields = [
      { name: 'task', title: 'Task' },
      { name: 'guidanceLog', title: 'Guidance Log' },
      { name: 'actionLog', title: 'Action Log' },
      { name: 'liveRuntimeState', title: 'Live Runtime State' },
    ];
    expect(
      appendObservation(
        state,
        {
          task: 'same',
          guidanceLog: '- a\n- b',
          actionLog: 'anything',
          liveRuntimeState: 'x = 2',
        },
        fields
      )
    ).toBe('Result:\nok\n\nGuidance Log: - b\n\nLive Runtime State: x = 2');
    expect(state.results).toEqual([]);
    expect(
      appendObservation(
        state,
        { guidanceLog: '- a\n- b', liveRuntimeState: 'x = 2' },
        fields
      )
    ).toBe('(no new output)');
  });
});

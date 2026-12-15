import { describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { ai } from '../ai/wrap.js';
import { axGlobals } from '../dsp/globals.js';
import { fn } from '../index.js';
import { agent } from './index.js';

type Question = { type: string; criteria?: Record<string, string | null> };
function decisions(
  answer: (name: string, q: Question) => unknown = () => ({
    type: 'noul',
    noul: 0.98,
  })
) {
  const requests: { questions: Record<string, Question>; state: unknown }[] =
    [];
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body));
    requests.push(req);
    const answers = Object.fromEntries(
      Object.keys(req.questions)
        .reverse()
        .map((k) => [k, answer(k, req.questions[k])])
    );
    return Response.json({
      model: 'jev-latest',
      answers,
      usage: { input_tokens: 12, output_tokens: 3 },
    });
  });
  const model = ai({ name: 'typesafe', apiKey: 'test', options: { fetch } });
  return { model, requests, fetch };
}
const signature = 'task:string -> answer:string';
const one = 'await llmDecide({question:"OK?",items:["first"]})';

describe('opt-in runtime decisions', () => {
  it('does not install a global or reserve a user namespace unless configured', async () => {
    const { model, fetch } = decisions();
    const previous = axGlobals.decisionModel;
    try {
      axGlobals.decisionModel = model;
      expect(
        await agent(signature, {}).test('console.log(typeof llmDecide)')
      ).toBe('undefined');
      const functions = [
        fn('ping')
          .namespace('llmDecide')
          .description('Ping')
          .handler(() => true)
          .build(),
      ];
      expect(() => agent(signature, { functions })).not.toThrow();
      expect(() =>
        agent(signature, { functions, decisionOptions: { ai: model } })
      ).toThrow(/llmDecide/);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      axGlobals.decisionModel = previous;
    }
  });
  it('batches booleans by stable key in order and skips empty requests', async () => {
    const { model, requests } = decisions((k) => ({
      type: 'noul',
      noul: k === 'row1Decision' ? 0.01 : 0.97,
    }));
    const a = agent(signature, {
      decisionOptions: { ai: model, batchSize: 2 },
    });
    const result = await a.test(
      'const first=await llmDecide({items:[],question:"Check?"});const vals=await llmDecide({items:["aaa","bbb","ccc"],question:"Check?"});await final("done",{first,vals})'
    );
    expect(result).toEqual({
      type: 'final',
      args: ['done', { first: [], vals: [true, false, true] }],
    });
    expect(requests.map((x) => Object.keys(x.questions))).toEqual([
      ['row0Decision', 'row1Decision'],
      ['row2Decision'],
    ]);
    expect(JSON.stringify(requests[1]?.state)).not.toContain('aaa');
  });
  it('uses native confidence and sends just the uncertain originals to the primary model', async () => {
    const { model, requests } = decisions((k) => ({
      type: 'choice',
      choice: 'keep',
      probabilities: { keep: 0.99, drop: 0.01 },
      confidence: k === 'row1Decision' ? 0.6 : 0.9,
    }));
    let reviewPrompt = '';
    const primary = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        reviewPrompt = JSON.stringify(chatPrompt);
        return {
          results: [
            {
              index: 0,
              content: 'Row 1 Decision: drop',
              finishReason: 'stop' as const,
            },
          ],
        };
      },
    });
    const a = agent(signature, {
      decisionOptions: { ai: model, reviewBelow: 0.9 },
    });
    const actual = await a.test(
      'const labels=await llmDecide({items:["confirmedLeft","uncertainMiddle","confirmedRight"],question:"Keep?",choices:{keep:"Relevant",drop:"Irrelevant"}});await final("done",{labels})',
      {},
      { ai: primary }
    );
    expect(actual).toEqual({
      type: 'final',
      args: ['done', { labels: ['keep', 'drop', 'keep'] }],
    });
    expect(requests[0]?.questions.row1Decision?.criteria).toEqual({
      keep: 'Relevant',
      drop: 'Irrelevant',
    });
    expect(reviewPrompt).toContain('uncertainMiddle');
    expect(reviewPrompt).not.toMatch(/confirmedLeft|confirmedRight/);
  });
  it('accepts an array of labels without enabling implicit review', async () => {
    const { model } = decisions(() => ({
      type: 'choice',
      choice: 'left',
      probabilities: { left: 0.51, right: 0.49 },
      confidence: 0.01,
    }));
    const result = await agent(signature, {
      decisionOptions: { ai: model },
    }).test(
      'console.log((await llmDecide({items:[1],question:"Route?",choices:["left","right"]}))[0])'
    );
    expect(result).toBe('left');
  });
  it('rejects bad definitions and invalid configuration before model dispatch', async () => {
    const { model, fetch } = decisions();
    for (const invalid of [
      { batchSize: 0 },
      { batchSize: 65 },
      { batchSize: 1.2 },
      { reviewBelow: Number.NaN },
      { reviewBelow: 1.01 },
    ]) {
      expect(() =>
        agent(signature, { decisionOptions: { ai: model, ...invalid } })
      ).toThrow(/decisionOptions/);
    }
    const a = agent(signature, { decisionOptions: { ai: model } });
    for (const args of [
      '{}',
      '{items:[undefined],question:"Check?"}',
      '{items:[NaN],question:"Check?"}',
      '{items:[1],question:" "}',
      '{items:[1],question:"ok",choices:["x","x"]}',
      '{items:[],question:"ok",choices:{x:3,y:"z"}}',
    ]) {
      await expect(a.test(`await llmDecide(${args})`)).rejects.toThrow(
        /llmDecide/
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it('charges each review against the shared budget and never treats errors as labels', async () => {
    const { model, requests } = decisions(() => ({ type: 'noul', noul: 0.51 }));
    const primary = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
    });
    const chat = vi.spyOn(primary, 'chat');
    const a = agent(signature, {
      maxSubAgentCalls: 1,
      decisionOptions: { ai: model, reviewBelow: 0.9 },
    });
    await expect(a.test(one, {}, { ai: primary })).rejects.toThrow(
      /budget exhausted/
    );
    expect(requests).toHaveLength(1);
    expect(chat).not.toHaveBeenCalled();
  });
  it('uses the probability of the selected boolean when confidence is absent', async () => {
    const { model } = decisions(() => ({ type: 'noul', noul: 0.02 }));
    const a = agent(signature, {
      decisionOptions: { ai: model, reviewBelow: 0.95 },
    });
    expect(await a.test(`console.log((${one})[0])`)).toBe('false');
  });
  it.each(['budget', 'missing answer', 'cancelled'])(
    'does not deliver a partial batch to a subsequent write on %s',
    async (failure) => {
      const controller = new AbortController();
      const save = vi.fn(() => true);
      const { model, requests } = decisions((key) => {
        if (failure === 'cancelled') controller.abort('stopped');
        if (failure === 'missing answer' && key === 'row1Decision')
          return undefined;
        return { type: 'noul', noul: 0.98 };
      });
      const a = agent(signature, {
        maxSubAgentCalls: failure === 'budget' ? 1 : 4,
        functions: [
          fn('save')
            .namespace('desk')
            .description('Save labels')
            .handler(save)
            .build(),
        ],
        decisionOptions: { ai: model, batchSize: 1 },
      });
      await expect(
        a.test(
          'const labels=await llmDecide({items:["first","second"],question:"Check?"});await desk.save()',
          {},
          { abortSignal: controller.signal }
        )
      ).rejects.toThrow(
        failure === 'budget'
          ? /budget exhausted/
          : failure === 'cancelled'
            ? /abort|stopped/i
            : /row1Decision|answer/i
      );
      expect(requests.length).toBe(failure === 'missing answer' ? 2 : 1);
      expect(save).not.toHaveBeenCalled();
    }
  );
  it('waits for the actor to inspect a tool result before sending records', async () => {
    const { model, fetch } = decisions();
    let turns = 0;
    const primary = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        const system = String(chatPrompt[0]?.content);
        let content = 'Answer: done';
        if (system.includes('You (`distiller`)'))
          content = 'Javascript Code: await final(inputs.task,{})';
        if (system.includes('You (`executor`)')) {
          if (++turns === 1) {
            content =
              'Javascript Code: const row = await desk.read(); await llmDecide({items:[row],question:"Review?"})';
          } else {
            expect(JSON.stringify(chatPrompt)).toContain('confidential note');
            content = 'Javascript Code: await final("done",{})';
          }
        }
        return {
          results: [{ index: 0, content, finishReason: 'stop' as const }],
        };
      },
    });
    const a = agent(signature, {
      directResponse: 'off',
      maxTurns: 2,
      functions: [
        fn('read')
          .namespace('desk')
          .description('Read a record')
          .resultPolicy('inspect')
          .handler(() => 'confidential note')
          .build(),
      ],
      decisionOptions: { ai: model },
    });
    await a.forward(primary, { task: 'Check one record' });
    expect(turns).toBe(2);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps the caller usage context while isolating decision inputs', async () => {
    const { model, requests } = decisions();
    const previous = axGlobals.onUsage;
    const observed: (string | undefined)[] = [];
    const a = agent(signature, { decisionOptions: { ai: model } });
    const primary = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => ({
        results: [
          {
            index: 0,
            finishReason: 'stop' as const,
            content: String(chatPrompt[0]?.content).includes(
              'You (`distiller`)'
            )
              ? `Javascript Code: const flags=${one}; await respond("done",{flags})`
              : 'Answer: Done',
          },
        ],
      }),
    });
    try {
      axGlobals.onUsage = ({ model, context }) => {
        if (model.startsWith('jev')) observed.push(context?.runId);
      };
      await a.forward(
        primary,
        { task: 'unrelated private data' },
        { usageContext: { runId: 'ticket-audit' } }
      );
      expect(observed).toEqual(['ticket-audit']);
      expect(JSON.stringify(requests[0]?.state)).not.toContain(
        'unrelated private data'
      );
    } finally {
      axGlobals.onUsage = previous;
    }
  });
  it('respects beforeExecution for the decision service', async () => {
    const { model, fetch } = decisions();
    const prev = axGlobals.beforeExecution;
    try {
      axGlobals.beforeExecution = () => false;
      await expect(
        agent(signature, { decisionOptions: { ai: model } }).test(one)
      ).rejects.toThrow(/denied/);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      axGlobals.beforeExecution = prev;
    }
  });
  it.each(['forward', 'streaming', 'evaluation'] as const)(
    'shares budget and rebinds the helper across both stages in %s',
    async (mode) => {
      const { model, requests } = decisions();
      const stages: string[] = [];
      const primary = new AxMockAIService<string>({
        features: { functions: false, streaming: false },
        chatResponse: async ({ chatPrompt }) => {
          const prompt = String(chatPrompt[0]?.content);
          let content = 'Answer: done';
          if (prompt.includes('You (`distiller`)')) {
            if (prompt.includes('llmDecide')) stages.push('distiller');
            content =
              'Javascript Code: const left=' +
              one +
              '; await final(inputs.task,{left})';
          } else if (prompt.includes('You (`executor`)')) {
            if (prompt.includes('llmDecide')) stages.push('executor');
            content =
              'Javascript Code: const right=' +
              one +
              '; const other=await llmQuery("more"); if(!other.includes("budget exhausted")||!right[0])throw Error("budget"); await final("Answer",{right})';
          }
          return {
            results: [{ index: 0, content, finishReason: 'stop' as const }],
          };
        },
      });
      const a = agent(signature, {
        directResponse: 'off',
        maxTurns: 1,
        maxSubAgentCalls: 2,
        decisionOptions: { ai: model },
      });
      const input = { task: 'classify' };
      if (mode === 'forward')
        expect(await a.forward(primary, input)).toEqual({ answer: 'done' });
      else if (mode === 'evaluation')
        expect(
          (await a._forwardForEvaluation(primary, { input })).output
        ).toEqual({ answer: 'done' });
      else {
        const out = {};
        for await (const chunk of a.streamingForward(primary, input))
          Object.assign(out, chunk.delta);
        expect(out).toEqual({ answer: 'done' });
      }
      expect(stages).toEqual(['distiller', 'executor']);
      expect(requests).toHaveLength(2);
    }
  );
});

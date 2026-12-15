import { describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { ai } from '../ai/wrap.js';
import { axGlobals } from '../dsp/globals.js';
import { optimize } from '../dsp/optimize.js';
import { fn } from '../dsp/sig.js';
import type { AxAgentContextEvent } from './contextEvents.js';
import { agent } from './index.js';

const signature = 'task:string -> answer:string';
const task =
  'Get the active client ledger balance using the settlement guide and credit.';
const skillsCatalog = [
  {
    id: 'guide',
    name: 'Settlement',
    content: 'GUIDE_PRIVATE',
    description: 'Current settlement formula',
  },
  { id: 'other', name: 'Contact', content: 'WRONG_GUIDE' },
];
const memoriesCatalog = [
  { id: 'credit', content: 'AVAILABLE_CREDIT' },
  { id: 'phone', content: 'WRONG_PHONE' },
];
function decisions(
  approve = (name: string) => !['use1', 'use3', 'use5'].includes(name)
) {
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body));
    return Response.json({
      model: 'jev-latest',
      answers: Object.fromEntries(
        Object.keys(req.questions)
          .reverse()
          .map((name) => [
            name,
            { type: 'noul', noul: approve(name) ? 0.99 : 0.01 },
          ])
      ),
      usage: { input_tokens: 10, output_tokens: 2 },
    });
  });
  return {
    model: ai({ name: 'typesafe', apiKey: 'test', options: { fetch } }),
    fetch,
  };
}
function actor(code = (_turn: number) => 'await final("answer",{})') {
  const prompts: string[] = [];
  const models: unknown[] = [];
  let turn = 0;
  const primary = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt, model }) => {
      models.push(model);
      const system = String(chatPrompt[0]?.content);
      prompts.push(JSON.stringify(chatPrompt));
      let content = 'Answer: done';
      if (system.includes('You (`distiller`)'))
        content = 'Javascript Code: await final(inputs.task,{})';
      if (system.includes('You (`executor`)'))
        content = `Javascript Code: ${code(++turn)}`;
      return {
        results: [{ index: 0, content, finishReason: 'stop' as const }],
      };
    },
  });
  return { primary, prompts, models };
}
function tools() {
  const read = vi.fn(() => 42);
  const archive = vi.fn(() => 21);
  return {
    read,
    archive,
    functions: [
      fn('read')
        .namespace('ledger')
        .description('READ_CONTRACT')
        .resultPolicy('data')
        .handler(read)
        .build(),
      fn('list')
        .namespace('archive')
        .description('ARCHIVE_CONTRACT')
        .handler(archive)
        .build(),
    ],
  };
}
it('compares advisory and preload modes separately and meters the selector', async () => {
  const decision = decisions();
  const primary = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      const text = JSON.stringify(chatPrompt);
      const saved = text.includes('GUIDE_PRIVATE');
      const tokens = saved ? 5 : 50;
      return {
        results: [
          {
            index: 0,
            content: String(chatPrompt[0]?.content).includes('You (')
              ? 'Javascript Code: await final("answer", {})'
              : 'Answer: done',
          },
        ],
        modelUsage: {
          ai: 'mock',
          model: 'main',
          tokens: {
            promptTokens: tokens - 1,
            completionTokens: 1,
            totalTokens: tokens,
          },
        },
      };
    },
  });
  const createProgram = () =>
    agent(signature, { directResponse: 'off', skillsCatalog });
  const result = await optimize(createProgram(), {
    ai: primary,
    decisionModel: decision.model,
    contextModes: ['rank', 'preload'],
    createProgram,
    examples: [{ input: { task } }],
    validationExamples: [{ input: { task: `${task} Today.` } }],
    revision: 'settlement-v1',
    replaySafe: true,
    budget: { maxEvaluations: 5 },
    constraints: { minQuality: 1 },
    objective: 'tokens',
    metric: (out) => Number(out.answer === 'done'),
  });
  expect(result.plan?.physical.default.context).toBe('preload');
  expect(result.validation?.selected?.tokens).toBe(5 + 5 + 50 + 12);
  expect(decision.fetch).toHaveBeenCalledTimes(3);
});

describe('automatic context selection', () => {
  it.each(['forward', 'stream', 'eval'])(
    'preloads selected context once before the first prompt in %s',
    async (mode) => {
      const { model, fetch } = decisions();
      const { primary, prompts } = actor(
        () =>
          'const balance=await ledger.read(); if(inputs.memories[0].id!=="credit") throw Error("missing credit");await final("answer",{balance})'
      );
      const { read, archive, functions } = tools();
      const events: AxAgentContextEvent[] = [];
      const a = agent(signature, {
        functions,
        functionDiscovery: true,
        directResponse: 'off',
        skillsCatalog,
        memoriesCatalog,
        maxTurns: 1,
        decisionOptions: { ai: model },
        onContextEvent: (e) => {
          events.push(e);
        },
      });
      const input = { task };
      if (mode === 'forward')
        expect(await a.forward(primary, input)).toEqual({ answer: 'done' });
      else if (mode === 'eval')
        expect(
          (await a._forwardForEvaluation(primary, { input })).output
        ).toEqual({ answer: 'done' });
      else {
        const output = {};
        for await (const chunk of a.streamingForward(primary, input))
          Object.assign(output, chunk.delta);
        expect(output).toEqual({ answer: 'done' });
      }
      expect(fetch).toHaveBeenCalledTimes(1);
      const req = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
      expect(JSON.stringify(req.state)).not.toContain('GUIDE_PRIVATE');
      expect(Object.keys(req.questions)).toHaveLength(7);
      expect(events.filter((e) => e.kind === 'context_selection')).toEqual([
        expect.objectContaining({
          stage: 'distiller',
          memories: ['credit'],
          skills: ['guide'],
          tools: ['ledger.read'],
        }),
      ]);
      for (const prompt of prompts.slice(0, 2)) {
        expect(prompt).toContain('GUIDE_PRIVATE');
        expect(prompt).toContain('AVAILABLE_CREDIT');
        expect(prompt).toContain('READ_CONTRACT');
        expect(prompt).toContain('Module `ledger`');
        expect(prompt).not.toMatch(/ARCHIVE_CONTRACT|WRONG_GUIDE/);
      }
      expect(read).toHaveBeenCalledTimes(1);
      expect(archive).not.toHaveBeenCalled();
    }
  );
  it.each([false, true])(
    'only advertises used() when tracking is enabled (%s)',
    async (enabled) => {
      const { primary, prompts } = actor();
      await agent(signature, {
        directResponse: 'off',
        skillsCatalog,
        onUsedSkills: enabled ? vi.fn() : undefined,
      }).forward(primary, { task });
      // Skill attribution belongs to the executor, even with a shared runtime.
      expect(prompts[0]).not.toContain('used(');
      expect(prompts[1]?.includes('used(')).toBe(enabled);
    }
  );
  it('does not use a global decision model when the option is absent', async () => {
    const { model, fetch } = decisions();
    const prev = axGlobals.decisionModel;
    try {
      axGlobals.decisionModel = model;
      const { primary, prompts } = actor();
      await agent(signature, { skillsCatalog, directResponse: 'off' }).forward(
        primary,
        { task }
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(prompts[0]).not.toContain('GUIDE_PRIVATE');
    } finally {
      axGlobals.decisionModel = prev;
    }
  });
  it.each(['unneeded', 'unavailable', 'budget'])(
    'preserves manual discovery on %s',
    async (outcome) => {
      const { model, fetch } = decisions((name) => name !== 'needsContext');
      if (outcome === 'unavailable')
        fetch.mockImplementation(async () =>
          Response.json({
            model: 'jev-latest',
            answers: {},
            usage: { input_tokens: 10, output_tokens: 1 },
          })
        );
      const { primary, prompts } = actor((turn) =>
        turn === 1
          ? 'await discover({tools:["ledger.read"]})'
          : 'const v=await ledger.read();await final("answer",{v})'
      );
      const { functions, read } = tools();
      const events: AxAgentContextEvent[] = [];
      await agent(signature, {
        functions,
        functionDiscovery: true,
        skillsCatalog,
        directResponse: 'off',
        decisionOptions: { ai: model },
        maxSubAgentCalls: outcome === 'budget' ? 0 : 2,
        onContextEvent: (e) => {
          events.push(e);
        },
      }).forward(primary, { task });
      expect(events.filter((e) => e.kind === 'context_selection')).toEqual([
        expect.objectContaining({ outcome }),
      ]);
      expect(prompts[0]).not.toMatch(/GUIDE_PRIVATE|READ_CONTRACT/);
      expect(read).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledTimes(outcome === 'budget' ? 0 : 1);
    }
  );
  it('respects host searches, loaded memory and the shared subquery limit', async () => {
    const { model } = decisions(() => true);
    const onSkillsSearch = vi.fn(() => [
      { id: 'guide', name: 'Guide', content: 'HOST_GUIDE' },
    ]);
    const onMemoriesSearch = vi.fn(() => [
      { id: 'credit', content: 'HOST_CREDIT' },
    ]);
    const { primary, prompts } = actor(
      () =>
        'const s=await llmQuery("extra"); if(!s.includes("budget exhausted"))throw Error("overrun"); await final("answer",{})'
    );
    await agent(signature, {
      skillsCatalog: [skillsCatalog[0]!],
      memoriesCatalog,
      onSkillsSearch,
      onMemoriesSearch,
      decisionOptions: { ai: model },
      maxTurns: 1,
      maxSubAgentCalls: 1,
      directResponse: 'off',
    }).forward(primary, { task, memories: [memoriesCatalog[1]!] });
    expect(onSkillsSearch).toHaveBeenCalledWith(['guide']);
    expect(onMemoriesSearch).toHaveBeenCalledWith(
      ['credit'],
      [memoriesCatalog[1]]
    );
    expect(prompts[0]).toContain('HOST_GUIDE');
    expect(prompts[0]).toContain('HOST_CREDIT');
    expect(prompts[0]).not.toContain('GUIDE_PRIVATE');
  });
  it('applies namespace model rules to the first executor call after preloading', async () => {
    const { model } = decisions(() => true);
    const { primary, models } = actor();
    const { functions, read, archive } = tools();
    await agent(signature, {
      functions,
      functionDiscovery: true,
      decisionOptions: { ai: model },
      directResponse: 'off',
      executorOptions: { model: 'default-model' },
      executorModelPolicy: [{ model: 'ledger-model', namespaces: ['ledger'] }],
    }).forward(primary, { task });
    expect(models[1]).toBe('ledger-model');
    expect(read).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
  });
  it('cancels a pending selection before loading any result or running the actor', async () => {
    const { model, fetch } = decisions(() => true);
    const { primary, prompts } = actor();
    const ctrl = new AbortController();
    const loaded = vi.fn();
    fetch.mockImplementationOnce(async () => {
      ctrl.abort('cancel selection');
      throw new Error('request cancelled');
    });
    await expect(
      agent(signature, {
        skillsCatalog,
        decisionOptions: { ai: model },
        onLoadedSkills: loaded,
      }).forward(primary, { task }, { abortSignal: ctrl.signal })
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
    expect(loaded).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(0);
  });
  it('loads just the namespace index for a broad request without invoking a tool', async () => {
    const { model, fetch } = decisions((name) =>
      ['needsContext', 'use2'].includes(name)
    );
    const { primary, prompts } = actor();
    const handler = vi.fn(() => 12);
    const events: AxAgentContextEvent[] = [];
    await agent(signature, {
      directResponse: 'off',
      functionDiscovery: true,
      decisionOptions: { ai: model },
      functions: [
        {
          namespace: 'ledger',
          title: 'Ledger operations',
          description: 'LIVE_MODULE_DOC',
          functions: [
            fn('read').description('READ_CONTRACT').handler(handler).build(),
            fn('recent')
              .description('RECENT_CONTRACT')
              .handler(handler)
              .build(),
          ],
        },
      ],
      onContextEvent: (e) => {
        events.push(e);
      },
    }).forward(primary, { task: 'Which ledger operations are available?' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'context_selection',
        namespaces: ['ledger'],
        tools: [],
      })
    );
    for (const prompt of prompts.slice(0, 2)) {
      expect(prompt).toContain('Module `ledger`');
      expect(prompt).toContain('LIVE_MODULE_DOC');
      expect(prompt).toContain('`recent`');
      expect(prompt).not.toMatch(/RECENT_CONTRACT|READ_CONTRACT/);
    }
    expect(handler).not.toHaveBeenCalled();
  });
  it('leaves oversized bodies for manual discovery and protects executor presets', async () => {
    const { model, fetch } = decisions(() => true);
    const { primary, prompts } = actor();
    const loaded = vi.fn();
    await agent(signature, {
      skills: [{ id: 'guide', name: 'Guide', content: 'EXPLICIT_GUIDE' }],
      skillsCatalog: [
        skillsCatalog[0]!,
        { id: 'large', name: 'Large', content: 'LARGE_BODY'.repeat(1300) },
      ],
      decisionOptions: { ai: model },
      directResponse: 'off',
      onLoadedSkills: loaded,
    }).forward(primary, { task });
    const request = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(Object.keys(request.questions)).toHaveLength(2);
    expect(loaded).not.toHaveBeenCalled();
    expect(prompts[1]).toContain('EXPLICIT_GUIDE');
    expect(prompts.join('')).not.toMatch(/GUIDE_PRIVATE|LARGE_BODY/);
  });
  it('queries callback-only sources using the task without sending context or recalled bodies', async () => {
    const { model, fetch } = decisions(() => true);
    const { primary, prompts } = actor();
    const onSkillsSearch = vi.fn(() => [skillsCatalog[0]!]);
    const onMemoriesSearch = vi.fn(() => [memoriesCatalog[0]!]);
    await agent('task:string, records:string -> answer:string', {
      decisionOptions: { ai: model },
      directResponse: 'off',
      contextFields: ['records'],
      onSkillsSearch,
      onMemoriesSearch,
    }).forward(primary, { task, records: 'CONFIDENTIAL_RECORDS' });
    expect(onSkillsSearch).toHaveBeenCalledWith([task]);
    expect(onMemoriesSearch).toHaveBeenCalledWith([task], []);
    expect(String(fetch.mock.calls[0]?.[1]?.body)).not.toMatch(
      /CONFIDENTIAL_RECORDS|GUIDE_PRIVATE|AVAILABLE_CREDIT/
    );
    expect(prompts[0]).toContain('GUIDE_PRIVATE');
    expect(prompts[0]).toContain('AVAILABLE_CREDIT');
  });
  it('propagates execution denials before a selection can call the provider', async () => {
    const { model, fetch } = decisions(() => true);
    const { primary, prompts } = actor();
    const prev = axGlobals.beforeExecution;
    try {
      axGlobals.beforeExecution = (e) =>
        !e.executionPath?.includes('/contextSelection/');
      await expect(
        agent(signature, {
          skillsCatalog,
          decisionOptions: { ai: model },
        }).forward(primary, { task })
      ).rejects.toThrow(/execution denied/i);
      expect(fetch).not.toHaveBeenCalled();
      expect(prompts).toHaveLength(0);
    } finally {
      axGlobals.beforeExecution = prev;
    }
  });
  it('never sends action history or repeats selection during a long run', async () => {
    const { model, fetch } = decisions();
    const { primary } = actor((turn) =>
      turn < 10
        ? `console.log("evidence${turn} " + "a".repeat(500))`
        : 'await final("answer",{})'
    );
    await agent(signature, {
      directResponse: 'off',
      skillsCatalog,
      maxTurns: 12,
      decisionOptions: { ai: model },
    }).forward(primary, { task });
    expect(fetch).toHaveBeenCalledOnce();
    expect(String(fetch.mock.calls[0]?.[1]?.body)).not.toContain('evidence1');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { axGlobals } from '../dsp/globals.js';
import { fn } from '../index.js';
import { AxAIServiceAbortedError } from '../util/apicall.js';
import { AxAgentClarificationError, agent } from './index.js';

// Exercise the real worker and pipeline. A marker exists only in generated
// distiller code, so it can return only through persisted history/bindings.
function fixture() {
  const program = agent('task:string -> answer:string', {
    directResponse: 'off',
    maxTurns: 3,
  });
  const seen: string[] = [];
  const hooks: { distill?: () => void; fail?: boolean } = {};
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      const system = String(chatPrompt[0]?.content);
      let content = 'Answer: done';
      if (system.includes('You (`distiller`)')) {
        seen.push(JSON.stringify(chatPrompt.slice(1)));
        hooks.distill?.();
        content = `Javascript Code: var mark="private-marker-${seen.length}"; await final(inputs.task, {tag: inputs.task})`;
      } else if (system.includes('You (`executor`)')) {
        if (hooks.fail) throw new Error('deliberate executor failure');
        content =
          'Javascript Code: await final("Answer", {selected: inputs.distilledContext.tag})';
      }
      return {
        results: [{ content, index: 0, finishReason: 'stop' as const }],
      };
    },
  });
  const run = () => program.forward(ai, { task: 'test' });
  const stream = () => program.streamingForward(ai, { task: 'test' });
  const evaluate = () =>
    program._forwardForEvaluation(ai, {
      input: { task: 'test' },
      criteria: 'Return the answer',
    });
  return { program, run, stream, evaluate, seen, hooks };
}

describe('AxAgent run boundaries', () => {
  it('charges empty executor turns without reusing their turn number', async () => {
    const { program, run, evaluate } = fixture();
    const executor = program.executor as unknown as {
      actorProgram: { forward: () => Promise<{ javascriptCode: string }> };
    };
    const forward = vi.spyOn(executor.actorProgram, 'forward');
    forward.mockResolvedValueOnce({ javascriptCode: ' ' });
    await run();
    expect(forward).toHaveBeenCalledTimes(2);
    expect(
      program.getState()?.actionLogEntries.map((entry) => entry.turn)
    ).toEqual([2]);
    forward.mockResolvedValueOnce({ javascriptCode: ' ' });
    expect((await evaluate()).turnCount).toBe(2);
  });

  it('continues turn numbers after restoring a pruned log', async () => {
    const { program, run } = fixture();
    await run();
    const state = program.getState()!;
    state.actionLogEntries = [{ ...state.actionLogEntries.at(-1)!, turn: 7 }];
    program.setState(state);
    await run();
    expect(
      program.getState()?.actionLogEntries.map((entry) => entry.turn)
    ).toEqual([7, 8]);
  });

  it('consumes one idle stop before model calls, then runs normally', async () => {
    const { program, run, seen } = fixture();
    program.stop();
    await expect(run()).rejects.toBeInstanceOf(AxAIServiceAbortedError);
    expect(seen).toHaveLength(0);
    await expect(run()).resolves.toEqual({ answer: 'done' });
    await expect(run()).resolves.toEqual({ answer: 'done' });
  });
  it('stops a streaming actor once without cancelling the next run', async () => {
    const { program, run, stream, hooks } = fixture();
    hooks.distill = () => program.stop();
    await expect(stream().next()).rejects.toBeInstanceOf(
      AxAIServiceAbortedError
    );
    hooks.distill = undefined;
    await expect(run()).resolves.toEqual({ answer: 'done' });
  });
  it('releases the instance when the consumer closes its iterator early', async () => {
    const { run, stream } = fixture();
    const output = stream();
    expect((await output.next()).done).toBe(false);
    await output.return(undefined);
    await expect(run()).resolves.toEqual({ answer: 'done' });
  });
  it('refuses conflicting calls and state changes before they overwrite a live handoff', async () => {
    const { program, run, stream, evaluate, seen } = fixture();
    const first = run();
    await expect(stream().next()).rejects.toThrow(/already running/);
    await expect(evaluate()).rejects.toThrow(/already running/);
    expect(() => program.setState(undefined)).toThrow(/already running/);
    await expect(first).resolves.toEqual({ answer: 'done' });
    expect(seen).toHaveLength(1);
  });
  it.each([false, true])(
    'clears stale distiller history when replacing state (restore=%s)',
    async (restore) => {
      const { program, run, seen } = fixture();
      await run();
      const saved = program.getState();
      expect(saved).toBeDefined();
      await run();
      program.setState(restore ? saved : undefined);
      await run();
      expect(seen[2]).not.toContain('private-marker-2');
      if (!restore) expect(seen[2]).not.toContain('private-marker-1');
    }
  );
  it.each([false, true])(
    'evaluates with fresh actors and restores both on exit (failure=%s)',
    async (fail) => {
      const { program, run, evaluate, seen, hooks } = fixture();
      await run();
      const before = [
        program.distiller.getState(),
        program.executor.getState(),
      ];
      hooks.fail = fail;
      if (fail) await expect(evaluate()).rejects.toThrow();
      else
        await expect(evaluate()).resolves.toMatchObject({
          output: { answer: 'done' },
        });
      hooks.fail = false;
      expect(seen[1]).not.toContain('private-marker-1');
      expect([
        program.distiller.getState(),
        program.executor.getState(),
      ]).toEqual(before);
      await run();
      expect(seen[2]).not.toContain('private-marker-2');
    }
  );
  it('applies the global agent execution guard to evaluations and releases after denial', async () => {
    const { evaluate, run, seen } = fixture();
    const saved = axGlobals.beforeExecution;
    try {
      axGlobals.beforeExecution = ({ operation }) => operation !== 'agent';
      await expect(evaluate()).rejects.toThrow(/denied for agent/);
      expect(seen).toHaveLength(0);
    } finally {
      axGlobals.beforeExecution = saved;
    }
    await expect(run()).resolves.toEqual({ answer: 'done' });
  });
});

it.each([false, true])(
  'shows only recorded tool calls on resumption, including data calls (called=%s)',
  async (called) => {
    const calls: string[] = [];
    let prompt = '';
    const make = () =>
      agent('task:string -> answer:string', {
        directResponse: 'off',
        functionDiscovery: false,
        maxTurns: 3,
        functions: ['read', 'submit'].map((name) =>
          fn(name)
            .namespace('desk')
            .description('Test tool')
            .resultPolicy('data')
            .handler(() => {
              calls.push(name);
              return 'ok';
            })
            .build()
        ),
      });
    let resumed = false;
    const ai = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        const system = String(chatPrompt[0]?.content);
        let content = 'Answer: done';
        if (system.includes('You (`distiller`)'))
          content = 'Javascript Code: await final(inputs.task, {})';
        else if (system.includes('You (`executor`)')) {
          if (resumed) prompt = JSON.stringify(chatPrompt.slice(1));
          content = resumed
            ? 'Javascript Code: await final("Answer", {})'
            : `Javascript Code: ${called ? 'await desk.read({});' : ''} if(!inputs.approval){await askClarification("Approve?")} else { await desk.submit({}) }`;
        }
        return {
          results: [{ content, index: 0, finishReason: 'stop' as const }],
        };
      },
    });
    const initial = make();
    await expect(initial.forward(ai, { task: 'start' })).rejects.toBeInstanceOf(
      AxAgentClarificationError
    );
    expect(calls).toEqual(called ? ['read'] : []);
    const next = make();
    next.setState(JSON.parse(JSON.stringify(initial.getState())));
    resumed = true;
    await next.forward(ai, { task: 'continue' });
    expect(prompt).toContain(
      called
        ? 'Recorded tool calls this turn: desk.read.'
        : 'Recorded tool calls this turn: none.'
    );
    expect(prompt).not.toContain('Recorded tool calls this turn: desk.submit');
  }
);

it('keeps delegated context inside a single evaluation example', async () => {
  const reader = agent('task:string -> answer:string', {
    agentIdentity: {
      name: 'Reader',
      description: 'Read a record',
      namespace: 'team',
    },
    directResponse: 'off',
    maxTurns: 2,
  });
  const parent = agent('task:string -> answer:string', {
    functions: [reader],
    functionDiscovery: false,
    directResponse: 'off',
    maxTurns: 4,
  });
  const observed: boolean[] = [];
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      const system = String(chatPrompt[0]?.content);
      const text = JSON.stringify(chatPrompt.slice(1));
      const child = !text.includes('PARENT');
      let content = 'Answer: done';
      if (system.includes('You (`distiller`)')) {
        if (child) observed.push(text.includes('private-child-value'));
        content = child
          ? 'Javascript Code: var previous="private-child-value"; await final(inputs.task,{})'
          : 'Javascript Code: await final(inputs.task,{})';
      } else if (system.includes('You (`executor`)')) {
        if (child) content = 'Javascript Code: await final("Answer",{value:1})';
        else if (!text.includes('var first='))
          content =
            'Javascript Code: var first=await team.reader({task:"one"});';
        else if (!text.includes('var second='))
          content =
            'Javascript Code: var second=await team.reader({task:"two"});';
        else content = 'Javascript Code: await final("Answer",{first,second})';
      }
      return {
        results: [{ content, index: 0, finishReason: 'stop' as const }],
      };
    },
  });
  // Give the child a real conversation to preserve while scoring its parent.
  await reader.forward(ai, { task: 'saved conversation' });
  const before = reader.getState();
  for (let index = 0; index < 2; index++) {
    const result = await parent._forwardForEvaluation(ai, {
      input: { task: 'PARENT' },
      criteria: 'done',
    });
    expect(result.functionCalls.map((c) => c.qualifiedName)).toEqual([
      'team.reader',
      'team.reader',
    ]);
    expect(reader.getState()).toEqual(before);
  }
  expect(observed).toEqual([false, false, true, false, true]);
});

it('shares a single subquery across actor stages and resets the limit on each new run', async () => {
  let generations = 0;
  const models: unknown[] = [];
  const child = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      generations++;
      models.push(req.model);
      return {
        results: [
          {
            content: 'Answer: classified',
            index: 0,
            finishReason: 'stop' as const,
          },
        ],
      };
    },
  });
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      const system = String(chatPrompt[0]?.content);
      let content = 'Answer: done';
      if (system.includes('You (`distiller`)')) {
        content =
          'Javascript Code: var label=await llmQuery("first"); if(!label.includes("classified")) throw new Error("wrong result"); await final(inputs.task,{label})';
      } else if (system.includes('You (`executor`)')) {
        content =
          'Javascript Code: var extra=await llmQuery([{query:"second"},{query:"third"}]); if(!extra.every(x=>x.includes("budget exhausted"))) throw new Error("budget bypass"); await final("Answer",{label})';
      }
      return {
        results: [{ content, index: 0, finishReason: 'stop' as const }],
      };
    },
  });
  const program = agent('task:string -> answer:string', {
    directResponse: 'off',
    maxTurns: 2,
    maxSubAgentCalls: 1,
    recursionOptions: { ai: child },
  });
  const input = { task: 'classify' };
  await expect(
    program.forward(ai, input, { model: 'parent-only' })
  ).resolves.toEqual({ answer: 'done' });
  expect(generations).toBe(1);
  for await (const _ of program.streamingForward(ai, input)) {
    /* drain */
  }
  expect(generations).toBe(2);
  await expect(
    program._forwardForEvaluation(ai, { input, criteria: 'done' })
  ).resolves.toMatchObject({ output: { answer: 'done' } });
  expect(generations).toBe(3);
  expect(models).not.toContain('parent-only');
});

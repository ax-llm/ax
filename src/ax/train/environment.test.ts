import { describe, expect, it, vi } from 'vitest';
import { agent } from '../agent/index.js';
import { AxMockAIService } from '../ai/mock/api.js';
import { ax } from '../dsp/template.js';
import { axScenarios, environment } from './environment.js';
import { axGrade, maximize, minimize } from './reward.js';

function fixture() {
  const teardown = vi.fn();
  const env = environment({
    name: 'Find the net amount',
    count: 3,
    setup: ({ seed }) => ({ amount: seed + 2, writes: 1 }),
    reset: ({ world }) => {
      world.writes = 0;
    },
    generateTask: ({ world }) => ({
      input: { question: String(world.amount) },
      expected: { answer: world.amount },
    }),
    verify: ({ prediction, expected, world }) => ({
      answer: prediction.answer === expected.answer,
      unchanged: world.writes === 0,
    }),
    objectives: ({ usage }) => ({ tokens: minimize(usage.totalTokens, 100) }),
    teardown,
  });
  return { env, teardown };
}

describe('environment', () => {
  it('gates costs and rejects empty, non-boolean and non-finite grades', () => {
    expect(axGrade({ correct: false }, { tokens: minimize(0) }).score).toBe(0);
    expect(axGrade({ correct: true }, { revenue: maximize(2, 2) }).score).toBe(
      0.75
    );
    expect(axGrade({ correct: true }, { time: minimize(2, 2) }).score).toBe(
      0.75
    );
    expect(() => axGrade({})).toThrow();
    expect(() => axGrade({ x: 1 as never })).toThrow();
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, -1])
      expect(() => axGrade({ x: true }, { x: minimize(v) })).toThrow();
  });
  it('isolates worlds, hides labels, preserves order and uses disjoint seeds', async () => {
    const { env, teardown } = fixture();
    expect(env.scenarios().map((s) => s.seed)).toEqual([0, 3, 6]);
    expect(env.scenarios('validation').map((s) => s.seed)).toEqual([1, 4, 7]);
    expect(() => axScenarios('test', { seed: 2 ** 32 - 1 })).toThrow();
    const worlds = new Set();
    const results = await env.evaluate(
      async (ctx) => {
        expect(ctx).not.toHaveProperty('expected');
        worlds.add(ctx.world);
        if (ctx.seed === 2) ctx.world.writes++;
        return { answer: Number(ctx.input.question) };
      },
      { concurrency: 2 }
    );
    expect(results.map((r) => r.passed)).toEqual([false, true, true]);
    expect(worlds.size).toBe(3);
    expect(teardown).toHaveBeenCalledTimes(3);
    const comparison = await env.compare({
      baseline: () => ({ answer: 4 }),
      candidate: ({ input }) => ({ answer: +input.question }),
    });
    expect(comparison[1]).toMatchObject({
      wins: 2,
      ties: 1,
      losses: 0,
      passed: 3,
    });
  });
  it('checks grader counterexamples and releases worlds on errors', async () => {
    const { env, teardown } = fixture();
    const report = await env.audit([
      { name: 'gold', passes: true, predict: ({ expected }) => expected },
      {
        name: 'wrong',
        passes: false,
        predict: ({ expected }) => ({ answer: expected.answer + 1 }),
      },
      {
        name: 'silent write',
        passes: false,
        predict: ({ expected, world }) => {
          world.writes++;
          return expected;
        },
      },
      { name: 'bad expectation', passes: true, predict: () => ({ answer: 0 }) },
    ]);
    expect(report.tested).toBe(12);
    expect(report.failures.map((f) => f.probe)).toEqual(
      Array(3).fill('bad expectation')
    );
    teardown.mockClear();
    await expect(
      env.evaluate(
        () => {
          throw new Error('down');
        },
        { concurrency: 2 }
      )
    ).rejects.toThrow('down');
    expect(teardown).toHaveBeenCalledTimes(2);
  });
  it('detects hidden reference drift on repeated seeds', async () => {
    let i = 0;
    const env = environment({
      name: 'reference drift',
      setup: () => null,
      generateTask: () => ({ input: {}, expected: { answer: ++i } }),
      verify: ({ prediction, expected }) => ({
        ok: prediction.answer === expected.answer,
      }),
    });
    await expect(
      env.audit([
        { name: 'gold', passes: true, predict: ({ expected }) => expected },
      ])
    ).rejects.toThrow('did not reproduce');
    const tasks = await env.optimizationTasks();
    const forward = vi.fn();
    await expect(
      env.evaluateAgentTask(tasks.train[0]!, forward)
    ).rejects.toThrow('Environment evaluation failed');
    expect(forward).not.toHaveBeenCalled();
  });
  it('exports verified AxGen targets only', async () => {
    const { env } = fixture();
    const ai = new AxMockAIService({
      features: { streaming: false, functions: false },
      chatResponse: {
        results: [{ index: 0, content: 'Answer: 2', finishReason: 'stop' }],
      },
    });
    const rows = await env.collect(({ input, onTurnRecord }) =>
      ax('question:string -> answer:number').forward(ai, input, {
        onTurnRecord,
      })
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.completion[0]?.content).toBe('Answer: 2');
  });
  it('uses the verifier with a real agent GEPA baseline without exposing expected values', async () => {
    const verify = vi.fn(({ prediction, expected, turns }) => ({
      checks: {
        trajectory: turns.length === 3,
        answer: prediction.answer === expected.answer,
      },
      reward: 0.75,
    }));
    const env = environment({
      name: 'answer',
      withWorld: async (world, run) => {
        world.bound = true;
        try {
          return await run();
        } finally {
          world.bound = false;
        }
      },
      count: 2,
      setup: () => ({ bound: false }),
      generateTask: () => ({
        input: { question: 'Two plus three?' },
        expected: { answer: '5' },
      }),
      verify,
    });
    const ai = new AxMockAIService<string>({
      features: { streaming: false, functions: false },
      chatResponse: async (_req, options) => {
        const stage = options?.stageIdentity?.stage;
        const content =
          stage === 'distiller'
            ? 'Javascript Code: await final("Answer the question", {})'
            : stage === 'executor'
              ? 'Javascript Code: await final("answer", {"answer":"5"})'
              : 'Answer: 5';
        return { results: [{ index: 0, content, finishReason: 'stop' }] };
      },
    });
    const program = agent('question:string -> answer:string', {
      ai,
      directResponse: 'off',
      functionDiscovery: false,
    });
    const tasks = await env.optimizationTasks();
    expect(tasks.validation[0]).not.toHaveProperty('expectedOutput');
    const result = await program.optimize(env, {
      maxMetricCalls: 2,
      apply: false,
      bootstrap: false,
    });
    expect(result.baselineScore).toBe(0.75);
    expect(verify).toHaveBeenCalled();
    expect(verify.mock.calls[0]?.[0].world.bound).toBe(false);
    verify.mockImplementation(() => {
      throw new Error('database down');
    });
    await expect(
      program.optimize(env, {
        maxMetricCalls: 2,
        apply: false,
        bootstrap: false,
      })
    ).rejects.toThrow('Environment evaluation failed');
  });
});

it('keeps custom rewards independent of verification and private targets', async () => {
  const env = environment({
    name: 'Returns',
    count: 2,
    counts: { test: 1 },
    setup: () => ({}),
    generateTask: () => ({ input: {}, expected: 5 }),
    verify: ({ prediction }) => ({
      checks: { amount: prediction === 5 },
      reward: prediction === 5 ? 0 : 0.3,
      info: { method: 'refund' },
    }),
  });
  const [run] = await env.evaluate(() => 4);
  expect(run).toMatchObject({
    score: 0.3,
    passed: false,
    info: { method: 'refund' },
  });
  expect(env.scenarios('test')).toHaveLength(1);
  expect((await env.evaluate(() => 5))[0]).toMatchObject({
    score: 0,
    passed: true,
  });
  for (const reward of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])
    expect(() => axGrade({ amount: true }, {}, reward)).toThrow();
  expect(axGrade({ amount: false }, {}, -2).score).toBe(-2);
});

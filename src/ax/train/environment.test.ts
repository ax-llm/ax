import { describe, expect, it, vi } from 'vitest';
import { wrapFunction } from '../agent/agentInternal/runtimeGlobals.js';
import { agent } from '../agent/index.js';
import { AxMockAIService } from '../ai/mock/api.js';
import { AxFunctionProcessor } from '../dsp/functions.js';
import { ax } from '../dsp/template.js';
import { diagnosticsFor } from '../util/runDiagnostics.js';
import { axScenarios, environment } from './environment.js';
import { AxEnvironmentError, axGrade, maximize, minimize } from './reward.js';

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
      checkChanges: { answer: { improvements: [5, 8], regressions: [] } },
    });
  });
  it('reverses execution order but pairs each trial against its own baseline', async () => {
    const { env, teardown } = fixture();
    const order: string[] = [];
    const report = await env.compare(
      {
        base: ({ trial, seed, input }) => {
          if (seed === 2) order.push('base');
          return { answer: trial === 1 ? 0 : +input.question };
        },
        patch: ({ seed, input }) => {
          if (seed === 2) order.push('patch');
          return { answer: seed === 5 ? 0 : +input.question };
        },
      },
      { trials: 2, verifyPairs: true }
    );
    expect(order).toEqual(['base', 'patch', 'patch', 'base']);
    expect(teardown).toHaveBeenCalledTimes(12);
    expect(report.map((r) => r.name)).toEqual([
      'base',
      'patch',
      'base',
      'patch',
    ]);
    expect(report.summary()).toMatchObject({
      split: 'test',
      trials: 2,
      distinctCases: 3,
      verifyPairs: true,
      policies: [
        { name: 'base', attempts: 6, passed: 3 },
        {
          name: 'patch',
          attempts: 6,
          passed: 4,
          improvements: 2,
          regressions: 1,
          byTrial: [
            {
              trial: 1,
              improvements: 2,
              checkChanges: {
                answer: { improvements: [2, 8], regressions: [] },
              },
            },
            {
              trial: 2,
              regressions: 1,
              checkChanges: { answer: { improvements: [], regressions: [5] } },
              failures: [{ seed: 5, checks: ['answer'] }],
            },
          ],
        },
      ],
    });
    expect(Array.isArray(report)).toBe(true);
    expect(Object.keys(report)).toEqual(['0', '1', '2', '3']);
    expect(report[0]!.runs[0]).not.toHaveProperty('diagnostics');
  });

  it('rejects invalid trial counts and checks task stability across repetitions', async () => {
    let sequence = 0;
    const env = environment({
      name: 'drifting',
      count: 1,
      setup: () => ++sequence,
      generateTask: ({ world }) => ({ input: 1, expected: world }),
      verify: () => ({ ok: true }),
    });
    const policy = vi.fn(() => 1);
    for (const trials of [0, -1, 1.5, Number.NaN]) {
      await expect(env.compare({ policy }, { trials })).rejects.toThrow(
        /trials/
      );
    }
    await expect(
      env.compare({ policy }, { trials: 2, verifyPairs: true })
    ).rejects.toThrow(/did not reproduce/);
    expect(policy).toHaveBeenCalledTimes(1);
  });

  it('checks for a changed verifier even when every policy drifts together', async () => {
    const env = environment({
      name: 'verifier drift',
      count: 1,
      setup: () => ({}),
      generateTask: () => ({ input: 1, expected: 1 }),
      verify: ({ prediction }) => ({ [`check${prediction}`]: true }),
    });
    await expect(
      env.compare(
        { base: ({ trial }) => trial, patch: ({ trial }) => trial },
        { trials: 2, verifyPairs: true }
      )
    ).rejects.toThrow(/Required checks changed/);
  });

  it('summarizes only counters and check names and closes meters on exceptions', async () => {
    const env = environment({
      name: 'private env',
      count: 1,
      setup: () => ({}),
      generateTask: () => ({
        input: 'private input',
        expected: 'private reference',
      }),
      verify: () => ({ checks: { ok: false }, info: { note: 'private info' } }),
    });
    let runId: string | undefined;
    const report = await env.compare(
      {
        base: async ({ runOptions, onTurnRecord }) => {
          expect(runOptions.onTurnRecord).toBe(onTurnRecord);
          runId = runOptions.usageContext!.runId;
          await onTurnRecord({
            identity: {
              agentId: 'root',
              stage: 'executor',
              componentId: 'agent.stage.executor',
              turn: 0,
            },
            messages: [],
            reply: 'private reply',
            outputContract: 'text',
            accepted: false,
            correction: 'private correction',
            execution: {
              isError: true,
              code: 'private code',
              output: 'private output',
            },
          });
          return 'private prediction';
        },
      },
      { diagnostics: true }
    );
    expect(runId).toBeTruthy();
    expect(diagnosticsFor({ runId })).toBeUndefined();
    const summary = report.summary();
    expect(JSON.stringify(summary)).not.toContain('private');
    expect(summary.policies[0]!.diagnostics).toMatchObject({
      modelCalls: null,
      tokens: null,
      meteredAttempts: 0,
      executionErrors: 1,
      corrections: 1,
    });
    await expect(
      env.compare(
        {
          broken: ({ runOptions }) => {
            runId = runOptions.usageContext!.runId;
            expect(diagnosticsFor({ runId })).toBeDefined();
            throw new Error('cancelled');
          },
        },
        { diagnostics: true }
      )
    ).rejects.toThrow('cancelled');
    expect(diagnosticsFor({ runId })).toBeUndefined();
  });

  it('counts rejected, failed, recovered and interrupted tool dispatches', async () => {
    const tool = {
      name: 'readRow',
      description: 'Read one row',
      parameters: {
        type: 'object' as const,
        properties: {
          ref: { type: 'string' as const, description: 'Row reference' },
        },
        required: ['ref'],
      },
      func: async ({ ref }: { ref: string }) => {
        if (ref === 'bad') throw new Error('timeout');
        return ref;
      },
    };
    const { env } = fixture();
    const report = await env.compare(
      {
        both: async ({ runOptions }) => {
          const processor = new AxFunctionProcessor([tool]);
          const call = (args: string, name = 'read_row') =>
            processor.execute({ id: 'a', name, args }, runOptions);
          await expect(call('bad')).rejects.toThrow();
          await expect(call('{}', 'unknown')).rejects.toThrow();
          await expect(call('{"ref":"bad"}')).rejects.toThrow('timeout');
          await call('{"ref":"good"}');
          const controller = new AbortController();
          const wrap = (spec: typeof tool) =>
            wrapFunction(
              spec,
              controller.signal,
              undefined,
              undefined,
              'ledger.readRow',
              undefined,
              'external',
              undefined,
              undefined,
              runOptions
            );
          const read = wrap(tool);
          await expect(read({})).rejects.toThrow(/Fix arguments/);
          await expect(read({ ref: 'bad' })).rejects.toThrow('timeout');
          await read({ ref: 'good' });
          const stop = wrap({
            ...tool,
            func: async () => {
              controller.abort();
              throw new Error('cancelled');
            },
          });
          await expect(stop({ ref: 'stop' })).rejects.toThrow('cancelled');
          return { answer: 0 };
        },
      },
      { diagnostics: true, concurrency: 3 }
    );
    for (const run of report[0]!.runs)
      expect(run.diagnostics).toMatchObject({
        toolCalls: 5,
        toolRejections: 3,
        toolFailures: 2,
        toolInterrupted: 1,
      });
    expect(report.summary().policies[0]!.diagnostics).toMatchObject({
      toolCalls: 15,
      toolRejections: 9,
      toolFailures: 6,
      toolInterrupted: 3,
    });
  });

  it('compares every policy against the first on ordered validation seeds', async () => {
    const { env, teardown } = fixture();
    const [base, changed, same] = await env.compare(
      {
        base: ({ world, seed }) => {
          if (seed === 1) world.writes++;
          return { answer: 0 };
        },
        changed: async ({ world, input, seed }) => {
          if (seed === 1)
            await new Promise((resolve) => setTimeout(resolve, 10));
          if (seed !== 1) world.writes++;
          return { answer: seed === 7 ? +input.question : 0 };
        },
        same: ({ world, seed }) => {
          if (seed === 1) world.writes++;
          return { answer: 0 };
        },
      },
      { split: 'validation', concurrency: 2, verifyPairs: true }
    );
    expect(base?.runs.map((r) => r.scenario.seed)).toEqual([1, 4, 7]);
    expect(changed).toMatchObject({
      improvements: 0,
      regressions: 0,
      ties: 3,
      checkChanges: {
        unchanged: { improvements: [1], regressions: [4, 7] },
        answer: { improvements: [7], regressions: [] },
      },
    });
    expect(same).toMatchObject({ pairedCases: 3, ties: 3, checkChanges: {} });
    expect(teardown).toHaveBeenCalledTimes(9);
  });
  it('drains concurrent attempts and stops the comparison on a failed run', async () => {
    const { env, teardown } = fixture();
    const later = vi.fn(() => ({ answer: 0 }));
    const started: number[] = [];
    await expect(
      env.compare(
        {
          baseline: () => ({ answer: 0 }),
          broken: async ({ seed }) => {
            started.push(seed);
            if (seed === 2) throw new Error('transport failed');
            await new Promise((resolve) => setTimeout(resolve, 10));
            return { answer: 0 };
          },
          later,
        },
        { verifyPairs: true, concurrency: 2 }
      )
    ).rejects.toThrow('transport failed');
    expect(started).toEqual([2, 5]);
    expect(teardown).toHaveBeenCalledTimes(5);
    expect(later).not.toHaveBeenCalled();
  });
  it('isolates overlapping comparisons of the same seed', async () => {
    let attempt = 0;
    const env = environment({
      name: 'two independent revisions',
      count: 1,
      setup: () => null,
      generateTask: () => ({ input: {}, expected: ++attempt % 2 }),
      verify: ({ expected, prediction }) => ({
        correct: expected === prediction,
      }),
    });
    const compare = (answer: number) =>
      env.compare(
        { baseline: () => answer, candidate: () => answer },
        { verifyPairs: true }
      );
    const rows = await Promise.all([compare(1), compare(0)]);
    expect(rows.flat().map((row) => row.passed)).toEqual([1, 1, 1, 1]);
  });
  it.each(['input', 'expected'] as const)(
    'rejects %s drift before invoking the candidate',
    async (field) => {
      let revision = 0;
      const teardown = vi.fn();
      const env = environment({
        name: 'drift',
        count: 1,
        setup: () => null,
        generateTask: () => ({
          input: 'question',
          expected: 'private',
          [field]: `private-${++revision}`,
        }),
        verify: () => ({ ok: true }),
        teardown,
      });
      const candidate = vi.fn(() => 'answer');
      const baseline = (ctx: object) => {
        expect(ctx).not.toHaveProperty('expected');
        return 'answer';
      };
      await expect(
        env.compare({ baseline, candidate }, { verifyPairs: true })
      ).rejects.toThrow(
        new AxEnvironmentError(
          'Scenario did not reproduce its input and reference for test seed 2'
        )
      );
      expect(candidate).not.toHaveBeenCalled();
      expect(teardown).toHaveBeenCalledTimes(2);
      await env.compare({ baseline, candidate });
      expect(candidate).toHaveBeenCalledOnce();
    }
  );
  it('snapshots before verification, ignores key order and preserves array order', async () => {
    let attempt = 0;
    const env = environment({
      name: 'order',
      count: 1,
      setup: () => null,
      generateTask: () => ({
        input: { rows: [++attempt % 2 ? { a: 1, z: 2 } : { z: 2, a: 1 }] },
        expected: { secret: attempt <= 3 ? ['x', 'y'] : ['y', 'x'] },
      }),
      verify: ({ expected }) => {
        expected.secret.reverse();
        return { ok: true };
      },
    });
    const policy = () => ({ secret: [] });
    const policies = { baseline: policy, candidate: policy };
    const rows = await env.compare(policies, {
      split: 'train',
      verifyPairs: true,
    });
    expect(rows[1]?.runs[0]?.scenario.seed).toBe(0);
    expect(JSON.stringify(rows)).not.toContain('["x","y"]');
    await expect(env.compare(policies, { verifyPairs: true })).rejects.toThrow(
      'did not reproduce'
    );
  });
  it('rejects lossy task values without exposing private data', async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const value of [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -0,
      1n,
      new Date(),
      new Set(),
      new Map(),
      Array(1),
      cyclic,
      () => 'private',
    ]) {
      const env = environment({
        name: 'invalid',
        count: 1,
        setup: () => null,
        generateTask: () => ({ input: {}, expected: { private: value } }),
        verify: () => ({ ok: true }),
      });
      const policy = vi.fn(() => ({ private: 0 }));
      await expect(
        env.compare({ policy }, { verifyPairs: true })
      ).rejects.toThrow(
        new AxEnvironmentError(
          'verifyPairs requires plain JSON data for input and reference'
        )
      );
      expect(policy).not.toHaveBeenCalled();
    }
  });
  it('requires matching check names for each pair and allows different cases', async () => {
    const env = environment({
      name: 'conditional checks',
      count: 2,
      setup: () => null,
      generateTask: () => ({ input: {}, expected: 'same' }),
      verify: ({ seed, prediction }) => ({
        [seed === 2 ? 'required' : 'other']: true,
        ...(prediction === 'omit' ? {} : { [prediction]: false }),
      }),
    });
    const baseline = () => 'same';
    await expect(
      env.compare({ baseline, candidate: baseline }, { verifyPairs: true })
    ).resolves.toHaveLength(2);
    for (const change of ['omit', 'rename']) {
      await expect(
        env.compare(
          { baseline, candidate: () => change },
          { verifyPairs: true }
        )
      ).rejects.toThrow('Required checks changed for test seed 2');
    }
  });
  it('separates reward wins from required check regressions', async () => {
    const env = environment({
      name: 'custom reward',
      count: 3,
      counts: { validation: 1 },
      setup: () => null,
      generateTask: () => ({ input: {}, expected: 0 }),
      verify: ({ prediction }) => ({
        checks: { correct: prediction === 0 },
        reward: prediction,
      }),
    });
    const rows = await env.compare(
      { baseline: () => 0, candidate: () => 1 },
      { split: 'validation' }
    );
    expect(rows[1]).toMatchObject({
      wins: 1,
      regressions: 1,
      pairedCases: 1,
      checkChanges: { correct: { regressions: [1] } },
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
    const ai = new AxMockAIService<string>({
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

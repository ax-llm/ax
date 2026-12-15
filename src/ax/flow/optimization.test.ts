import { describe, expect, it, vi } from 'vitest';
import { agent } from '../agent/index.js';
import { AxMockAIService } from '../ai/mock/api.js';
import { optimize } from '../dsp/optimize.js';
import { ax } from '../dsp/template.js';
import { axApplyExecutionPlan, axLogicalPlan } from './executionPlan.js';
import { flow } from './flow.js';
import { axSelectExecution } from './optimization.js';
import type { AxFlowRunReport } from './types.js';

function model(
  name: string,
  tokens: number,
  answer: (prompt: string, system: string) => string = () => 'Answer: correct'
) {
  const calls: string[] = [];
  const ai = new AxMockAIService<string>({
    name,
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      const prompt = JSON.stringify(req.chatPrompt);
      calls.push(prompt);
      const content = answer(prompt, String(req.chatPrompt[0]?.content));
      return {
        results: [{ index: 0, content, finishReason: 'stop' }],
        modelUsage: {
          ai: name,
          model: name,
          tokens: {
            promptTokens: tokens - 1,
            completionTokens: 1,
            totalTokens: tokens,
          },
        },
      };
    },
  });
  return { ai, calls };
}

const cases = (...questions: string[]) =>
  questions.map((question) => ({ input: { question } }));
const service = () =>
  flow({ signature: 'question:string -> answer:string' })
    .node('reply', 'question:string -> answer:string')
    .executeFields('reply', { question: 'question' })
    .returnsNode('reply');
function options() {
  return {
    revision: 'v1',
    ai: model('primary', 20).ai,
    replaySafe: true as const,
    examples: cases('easy', 'hard'),
    validationExamples: cases('easy test', 'hard test'),
    metric: ({ answer }: { answer: string }) => Number(answer === 'correct'),
    constraints: { minQuality: 1, maxQualityRegression: 0 },
    budget: { maxEvaluations: 50 },
    objective: 'tokens' as const,
  };
}

describe('automatic execution optimization', () => {
  it('rejects cheaper scores with missing prices, unequal coverage or a quality regression', () => {
    const base = { cases: 4, cost: 1, tokens: 24, p95Ms: 90, quality: 1 };
    const limits = {
      minQuality: 0.9,
      maxQualityRegression: 0,
      maxLatencyMs: 100,
    };
    expect(
      axSelectExecution(
        base,
        [
          { ...base, cost: 0.1, quality: 0.92 },
          { ...base, cost: undefined },
          { ...base, cost: 0.4, cases: 2 },
          { ...base, cost: 0.65 },
        ],
        'cost',
        limits
      )
    ).toEqual({ index: 3, reason: 'improved' });
    expect(
      axSelectExecution(
        base,
        [{ ...base, cost: 0.001, p95Ms: 120 }],
        'cost',
        limits
      )
    ).toEqual({ index: -1, reason: 'unchanged' });
    expect(
      axSelectExecution(base, [], 'tokens', { ...limits, maxCost: 0.5 })
    ).toEqual({ index: -1, reason: 'infeasible' });
  });
  it('evaluates combinations, serializes an approved plan, preserves defaults and enforces the budget', async () => {
    const source = flow({ signature: 'question:string -> answer:string' })
      .node('one', 'question:string -> answer:string')
      .node('two', 'question:string -> answer:string')
      .executeFields('one', { question: 'question' })
      .execute('two', (s) => ({ question: s.oneResult.answer }))
      .returnsNode('two');
    const small = model('small', 3);
    const opts = {
      ...options(),
      models: { small: small.ai },
      budget: { maxEvaluations: 12 },
    };
    const result = await optimize(source, opts);
    expect(result.status).toBe('recommended');
    expect(result.evaluations).toBe(12);
    expect(result.plan?.physical.default.models).toEqual({
      'root/one': 'small',
      'root/two': 'small',
    });
    expect(result.validation?.selected?.tokens).toBe(6);
    const json = JSON.stringify(result.plan);
    expect(json).not.toMatch(/easy|hard|chatResponse/);
    const saved = JSON.parse(json);
    const bound = axApplyExecutionPlan(source, saved, opts);
    const before = small.calls.length;
    await bound.forward(opts.ai, { question: 'another' });
    expect(small.calls.length - before).toBe(2);
    await source.forward(opts.ai, { question: 'default' });
    expect(small.calls.length - before).toBe(2);
    expect(() =>
      axApplyExecutionPlan(source, saved, { ...opts, revision: 'v2' })
    ).toThrow(/mismatch/);
    expect(() =>
      axApplyExecutionPlan(source, saved, { ...opts, models: {} })
    ).toThrow(/binding/);
    expect(() => axApplyExecutionPlan(service(), saved, opts)).toThrow(
      /mismatch/
    );
  });
  it('learns cost sensitive routing even when a uniformly cheap model fails the quality gate', async () => {
    const small = model('small', 2, (q) =>
      q.includes('hard') ? 'Answer: wrong' : 'Answer: correct'
    );
    const opts = {
      ...options(),
      examples: cases('easy 1', 'easy 2', 'hard 1', 'hard 2'),
      models: { small: small.ai },
      features: ({ question }: { question: string }) => ({
        difficulty: question.startsWith('easy')
          ? 0
          : question.startsWith('hard')
            ? 1
            : 99,
      }),
    };
    const result = await optimize(service(), opts);
    expect(result.plan?.physical.router?.feature).toBe('difficulty');
    expect(result.trials[0]?.eligible).toBe(false);
    expect(result.validation?.selected).toMatchObject({
      quality: 1,
      tokens: 11,
    });
    const selected = axApplyExecutionPlan(service(), result.plan!, opts);
    const before = small.calls.length;
    for (const question of ['easy', 'hard', 'unseen'])
      await selected.forward(opts.ai, { question });
    expect(small.calls.length - before).toBe(1);
  });
  it('charges both attempts and never streams rejected drafts', async () => {
    const small = model('small', 2, (q) =>
      q.includes('hard') ? 'Answer: draft' : 'Answer: correct'
    );
    const opts = {
      ...options(),
      models: { small: small.ai },
      escalation: {
        replaySafe: true as const,
        accept: (_input: unknown, out: { answer: string }) =>
          out.answer !== 'draft',
      },
    };
    const result = await optimize(service(), opts);
    expect(result.validation?.selected?.tokens).toBe(12);
    expect(result.evaluations).toBe(10);
    const selected = axApplyExecutionPlan(service(), result.plan!, opts);
    const chunks = [];
    for await (const chunk of selected.streamingForward(opts.ai, {
      question: 'hard',
    }))
      chunks.push(chunk.delta);
    expect(chunks).toEqual([{ answer: 'correct' }]);
  });
  it('rejects a regression on held-out inputs and never uses them for selection', async () => {
    const small = model('small', 2, (q) =>
      q.includes('test') ? 'Answer: mistake' : 'Answer: correct'
    );
    const secondary = model('secondary', 4);
    const result = await optimize(service(), {
      ...options(),
      models: { small: small.ai, secondary: secondary.ai },
    });
    expect(result.status).toBe('rejected');
    expect(result.plan).toBeUndefined();
    expect(secondary.calls).toHaveLength(2);
  });
  it('enforces independent partitions, hard constraints, failures and cancellation', async () => {
    const opts = options();
    await expect(
      optimize(service(), { ...opts, examples: opts.validationExamples })
    ).rejects.toThrow(/disjoint/);
    await expect(
      optimize(service(), { ...opts, budget: { maxEvaluations: 7 } })
    ).rejects.toThrow(/Budget/);
    await expect(
      optimize(service(), { ...opts, objective: 'cost' })
    ).rejects.toThrow(/price/);
    await expect(
      optimize(service(), { ...opts, abortSignal: AbortSignal.abort() })
    ).rejects.toThrow();
    const bad = model('bad', 1, () => {
      throw new Error('failure');
    });
    const results = await optimize(service(), {
      ...opts,
      models: { bad: bad.ai },
      constraints: { minQuality: 1, maxCost: 0 },
      price: () => 1,
    });
    expect(results.status).toBe('infeasible');
    expect(results.trials[0]?.eligible).toBe(false);
    expect(results.evaluations).toBe(3);
  });
  it('keeps pinned nodes and does not make opaque callbacks eligible for rewrites', async () => {
    const opts = options();
    const small = model('unused', 1);
    const source = flow({ signature: 'question:string -> answer:string' })
      .node('reply', 'question:string -> answer:string')
      .execute('reply', (s) => ({ question: s.question }), { ai: opts.ai })
      .returnsNode('reply');
    const result = await optimize(source, {
      ...opts,
      models: { small: small.ai },
      rewrites: { fuse: true },
    });
    expect(result.status).toBe('unchanged');
    expect(small.calls).toHaveLength(0);
    expect(axLogicalPlan(source, 'v1').operations[0]?.pinned).toBe(true);
  });
  it('never overrides generator model pins or assigns an unobserved branch', async () => {
    const pinned = flow({ signature: 'question:string -> answer:string' })
      .node(
        'reply',
        ax('question:string -> answer:string', { model: 'private' })
      )
      .executeFields('reply', { question: 'question' })
      .returnsNode('reply');
    const opts = { ...options(), models: { small: model('cheap', 1).ai } };
    expect((await optimize(pinned, opts)).trials).toHaveLength(0);
    const branch = flow({ signature: 'question:string -> answer:string' })
      .node('reply', 'question:string -> answer:string')
      .branch((s) => s.question === 'skip')
      .when(true)
      .executeFields('reply', { question: 'question' })
      .merge()
      .returns((s) => ({ answer: s.replyResult?.answer ?? 'correct' }));
    expect((await optimize(branch, opts)).trials[0]?.reason).toBe(
      'unobserved path'
    );
    await expect(
      optimize(branch, {
        ...opts,
        constraints: { minQuality: 1, requiredPaths: ['root/reply'] },
      })
    ).rejects.toThrow(/required execution path/);
  });
  it('rejects overlapping data even if object keys are ordered differently', async () => {
    const source = flow({
      signature: 'question:string, notes?:string -> answer:string',
    })
      .node('reply', 'question:string -> answer:string')
      .executeFields('reply', { question: 'question' })
      .returnsNode('reply');
    await expect(
      optimize(source, {
        ...options(),
        examples: [{ input: { question: 'same', notes: 'same' } }],
        validationExamples: [{ input: { notes: 'same', question: 'same' } }],
      })
    ).rejects.toThrow(/disjoint/);
  });
  it('checks decision candidates before routing and rejects unobserved assignments', async () => {
    const source = flow({ signature: 'question:string -> urgent:boolean' })
      .node('route', 'question:string -> urgent:boolean')
      .executeFields('route', { question: 'question' })
      .returnsNode('route');
    const opts = {
      ...options(),
      ai: model('base', 20, () => 'Urgent: true').ai,
      metric: (out: { urgent: boolean }) => Number(out.urgent),
    };
    const valid = model('decide', 1, () => 'Urgent: true');
    const invalid = model('reject', 2, () => 'Urgent: true');
    Object.assign(invalid.ai, {
      validateChatRequest: vi.fn(() => {
        throw new Error('unsupported');
      }),
    });
    const result = await optimize(source, {
      ...opts,
      decisionModels: { invalid: invalid.ai, valid: valid.ai },
    });
    expect(invalid.calls).toHaveLength(0);
    expect(result.trials[0]?.reason).toBe('unobserved path');
    expect(result.plan?.physical.default.decisions).toEqual({
      'root/route': 'valid',
    });
  });
  it('fuses declarative generators without touching the original graph', async () => {
    const source = flow({
      signature: 'question:string, account?:string -> answer:string',
    })
      .node('extract', 'question:string -> summary:string')
      .node('reply', 'context:json -> answer:string')
      .executeFields('extract', { question: 'question' })
      .executeFields('reply', { context: 'extractResult' })
      .returnsNode('reply');
    const { ai, calls } = model('base', 10, (_, system) =>
      system.includes('Summary (wire key') &&
      !system.includes('Answer (wire key')
        ? 'Summary: text'
        : 'Answer: correct'
    );
    const opts = { ...options(), ai, rewrites: { fuse: true } };
    const result = await optimize(source, opts);
    const selected = axApplyExecutionPlan(source, result.plan!, opts);
    await selected.forward(ai, {
      question: 'other',
      account: 'must stay local',
    });
    expect(calls.at(-1)).not.toContain('must stay local');
    expect(result.plan?.physical.default.rewrite.kind).toBe('fuse');
    expect(result.validation?.selected?.tokens).toBe(10);
    expect(source.getExecutionPlan().totalSteps).toBe(3);
  });
  it('splits structured decisions and text into disjoint typed outputs', async () => {
    const source = flow({
      signature: 'question:string -> urgent:boolean, answer:string',
    })
      .node('all', 'question:string -> urgent:boolean, answer:string')
      .executeFields('all', { question: 'question' })
      .returnsNode('all');
    const ai = model('base', 10, (_, system) =>
      system.includes('Urgent (wire key')
        ? system.includes('Answer (wire key')
          ? 'Urgent: true\nAnswer: correct'
          : 'Urgent: true'
        : 'Answer: correct'
    ).ai;
    const opts = {
      ...options(),
      ai,
      rewrites: { split: true },
      objective: 'cost' as const,
      price: (report: AxFlowRunReport) =>
        report.events.some((e) => e.path === 'root/all') ? 10 : 2,
      metric: (out: { urgent: boolean; answer: string }) =>
        Number(out.urgent && out.answer === 'correct'),
    };
    const result = await optimize(source, opts);
    expect(result.plan?.physical.default.rewrite.kind).toBe('split');
    expect(result.validation?.selected?.quality).toBe(1);
  });
  it('reduces only explicitly allowed optional context', async () => {
    const source = flow({
      signature: 'question:string, notes?:string -> answer:string',
    })
      .node('reply', 'question:string, notes?:string -> answer:string')
      .executeFields('reply', { question: 'question', notes: 'notes' })
      .returnsNode('reply');
    const withNotes = (q: string) => ({
      input: { question: q, notes: 'PRIVATE_NOTES' },
    });
    const { ai, calls } = model('base', 10);
    const opts = {
      ...options(),
      ai,
      examples: [withNotes('train')],
      validationExamples: [withNotes('test')],
      rewrites: { omitOptional: ['notes'] },
      objective: 'cost' as const,
      price: () => (calls.at(-1)?.includes('PRIVATE_NOTES') ? 10 : 1),
    };
    const result = await optimize(source, opts);
    expect(result.plan?.physical.default.rewrite.kind).toBe('reduce');
    expect(calls.map((s) => s.includes('PRIVATE_NOTES'))).toEqual([
      true,
      false,
      true,
      false,
    ]);
    await expect(
      optimize(source, { ...opts, rewrites: { omitOptional: ['question'] } })
    ).rejects.toThrow(/optional/);
  });
});

function stageReply(_: string, system: string) {
  if (
    system.includes('You (`distiller`)') ||
    system.includes('You (`executor`)')
  )
    return 'Javascript Code: await final("Answer the question", {})';
  return 'Answer: correct';
}

describe('agent execution policies', () => {
  it('skips an unneeded distiller only on explicitly stateless tasks', async () => {
    const source = () =>
      agent('question:string -> answer:string', { directResponse: 'off' });
    const ai = model('primary', 20, stageReply);
    const opts = {
      ...options(),
      ai: ai.ai,
      createProgram: source,
      rewrites: { skipDistiller: { stateless: true as const } },
    };
    const result = await optimize(source(), opts);
    expect(result.plan?.physical.default.skipDistiller).toBe(true);
    expect(result.validation?.selected?.tokens).toBe(40);
    expect(() =>
      axApplyExecutionPlan(source(), result.plan!, {
        ...opts,
        rewrites: undefined,
      })
    ).toThrow(/skip distiller/);
    const events: string[] = [];
    for await (const _ of axApplyExecutionPlan(
      source(),
      result.plan!,
      opts
    ).streamingForward(
      ai.ai,
      { question: 'new' },
      { onProgress: (e) => events.push(`${e.path} ${e.status}`) }
    )) {
    }
    expect(events).toContain('root/distiller skipped');
    await expect(
      optimize(source(), {
        ...opts,
        constraints: { ...opts.constraints, requiredPaths: ['root/distiller'] },
      })
    ).rejects.toThrow(/skip distiller/);
  });
  it('accounts for constructor pins in the plan and gives a stage override precedence', async () => {
    const pinned = model('pinned', 20, stageReply);
    const alternate = model('alternate', 5, stageReply);
    const caller = model('caller', 10, stageReply);
    const source = agent('question:string -> answer:string', {
      ai: pinned.ai,
      executorOptions: { ai: alternate.ai },
      directResponse: 'off',
    });
    const nodes = axLogicalPlan(source, 'pins')
      .operations.filter((o) => o.pinned)
      .map((o) => o.path);
    expect(nodes).toEqual(['root/distiller', 'root/executor']);
    await source.forward(
      caller.ai,
      { question: 'pin test' },
      { nodeModels: { 'root/executor': caller.ai } }
    );
    expect([
      pinned.calls.length,
      alternate.calls.length,
      caller.calls.length,
    ]).toEqual([1, 1, 1]);
  });
  it('marks stage-local services and model keys as pinned', () => {
    const source = agent('question:string -> answer:string', {
      contextOptions: { model: 'internal' },
      responderOptions: { ai: model('pinned', 10).ai },
    });
    const operations = axLogicalPlan(source, 'v1').operations;
    expect(operations.filter((o) => o.pinned).map((o) => o.path)).toEqual([
      'root/distiller',
      'root/responder',
    ]);
  });
  it('uses isolated agents and assigns just the requested stage', async () => {
    const base = model('base', 20, stageReply);
    const small = model('cheap', 2, stageReply);
    const createProgram = () =>
      agent('question:string -> answer:string', {
        directResponse: 'off',
        maxTurns: 3,
      });
    const source = createProgram();
    const opts = {
      ...options(),
      ai: base.ai,
      createProgram,
      paths: ['root/responder'],
      models: { small: small.ai },
    };
    const result = await optimize(source, opts);
    expect(result.plan?.physical.default.models).toEqual({
      'root/responder': 'small',
    });
    expect(result.validation?.selected?.tokens).toBe(42);
    expect(source.getState()).toBeUndefined();
    const applied = axApplyExecutionPlan(source, result.plan!, opts);
    const reports: AxFlowRunReport[] = [];
    const onRun = (report: AxFlowRunReport) => {
      reports.push(report);
    };
    await applied.forward(base.ai, { question: 'first' }, { onRun });
    for await (const _ of applied.streamingForward(
      base.ai,
      { question: 'again' },
      { onRun }
    )) {
    }
    expect(
      reports.map((r) =>
        r.usage.reduce((total, u) => total + (u.tokens?.totalTokens ?? 0), 0)
      )
    ).toEqual([42, 42]);
    for (const report of reports)
      expect(
        report.events
          .filter((e) => e.status === 'completed' && e.route === 'candidate')
          .map((e) => e.path)
      ).toEqual(['root/responder']);
    expect(small.calls.every((p) => !p.includes('You ('))).toBe(true);
    await expect(
      optimize(source, { ...opts, createProgram: undefined })
    ).rejects.toThrow(/fresh/);
  });
  it('distills a recurrent successful trajectory with separate demos and a guarded agent fallback', async () => {
    const base = model('base', 20, stageReply);
    const createProgram = () =>
      agent('question:string -> answer:string', {
        directResponse: 'off',
        maxTurns: 3,
      });
    const opts = {
      ...options(),
      ai: base.ai,
      createProgram,
      specializationExamples: cases('private demo 1', 'private demo 2'),
      specialize: { stateless: true as const },
      escalation: {
        replaySafe: true as const,
        accept: (input: { question: string }) => input.question !== 'fallback',
      },
    };
    const result = await optimize(createProgram(), opts);
    expect(result.plan?.physical.default.rewrite).toMatchObject({
      kind: 'specialize',
      trajectory: ['root/distiller', 'root/executor', 'root/responder'],
      support: 2,
    });
    expect(result.demos).toHaveLength(2);
    expect(JSON.stringify(result.plan)).not.toContain('private demo');
    expect(() =>
      axApplyExecutionPlan(createProgram(), result.plan!, opts)
    ).toThrow(/demos/);
    const bound = axApplyExecutionPlan(createProgram(), result.plan!, {
      ...opts,
      demos: result.demos,
    });
    const before = base.calls.length;
    await bound.forward(base.ai, { question: 'fallback' });
    expect(base.calls.length - before).toBe(4);
  });
});

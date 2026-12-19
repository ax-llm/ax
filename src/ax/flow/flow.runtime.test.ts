import { describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { axGlobals } from '../dsp/globals.js';
import {
  evaluateGEPABatch,
  scalarizeGEPAScores,
} from '../dsp/optimizers/gepaEvaluation.js';
import { normalizeEventInputValue } from '../event/mapping.js';
import { axCompareFlowModels, axFlowPolicy } from './evaluation.js';
import { flow } from './flow.js';
import type { AxFlowRunReport } from './types.js';

function mock(reply = 'Blocked: true') {
  const chatResponse = vi.fn(async () => ({
    results: [{ index: 0, content: reply }],
    modelUsage: {
      ai: 'mock',
      model: 'test',
      tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    },
  }));
  return {
    ai: new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse,
    }),
    chatResponse,
  };
}

describe('AxFlow public boundary', () => {
  it('preserves trusted inputs across direct, event and tool calls', async () => {
    const { ai, chatResponse } = mock();
    const support = flow({
      signature: 'ticket:string, failuresIn5m:number -> escalate:boolean',
    })
      .node('triage', 'ticket:string -> blocked:boolean')
      .execute('triage', ({ ticket }) => ({ ticket }))
      .returns(({ failuresIn5m, triageResult }) => ({
        escalate: failuresIn5m >= 5 && triageResult.blocked,
      }))
      .description('checkout', 'Check payment failures');
    const input = { ticket: 'Cannot pay', failuresIn5m: 7 };
    expect(await support.forward(ai, input)).toEqual({ escalate: true });
    expect(
      await support.forward(
        ai,
        normalizeEventInputValue(input, support.getSignature())
      )
    ).toEqual({ escalate: true });
    const tool = support.toFunction();
    expect(tool.description).toBe('Check payment failures');
    expect(Object.keys(tool.parameters!.properties!)).toEqual([
      'ticket',
      'failuresIn5m',
    ]);
    expect(await tool.func!(input, { ai } as any)).toContain('true');
    expect(JSON.stringify(chatResponse.mock.calls)).not.toMatch(
      /failuresIn5m|Failures In/
    );
    await expect(
      support.forward(ai, { ...input, failuresIn5m: '7' } as any)
    ).rejects.toThrow(/failuresIn5m/);
    expect(chatResponse).toHaveBeenCalledTimes(3);
  });

  it('checks missing, invalid and cached outputs and hides internal state', async () => {
    const { ai } = mock();
    const support = flow({ signature: 'ticket:string -> escalate:boolean' });
    await expect(support.forward(ai, { ticket: 'pay' })).rejects.toThrow(
      /Missing flow output/
    );
    await expect(
      support.forward(ai, { ticket: 'pay' }, {
        cachingFunction: () => ({ escalate: 'no' }),
      } as any)
    ).rejects.toThrow(/escalate/);
    expect(
      await support
        .map((s) => ({ ...s, escalate: false }))
        .forward(ai, { ticket: 'pay' })
    ).toEqual({ escalate: false });
  });

  it('keeps optional and numeric Mermaid inputs', () => {
    const wf = flow(
      'flowchart TD\n %%ax check: count:number, active?:boolean -> outcome:string\n check[Check]'
    );
    const schema = wf.toFunction().parameters!;
    expect(schema.required).toEqual(['count']);
    expect(schema.properties?.count?.type).toBe('number');
    expect(schema.properties?.active?.type).toBe('boolean');
  });

  it('never schedules a nested destructuring mapper before its producer', async () => {
    const { ai, chatResponse } = mock('Reply: yes');
    const f = flow<{ price: number; cost?: number; meta: { label: string } }>()
      .node('quote', 'label:string, cost:number -> reply:string')
      .derive('cost', 'price', (price) => price + 1)
      .execute('quote', ({ meta: { label }, cost }) => ({
        label,
        cost: cost ?? 0,
      }));
    expect(f.getExecutionPlan().steps?.[1]?.isBarrier).toBe(true);
    await f.forward(ai, { price: 3, meta: { label: 'USD' } });
    expect(JSON.stringify(chatResponse.mock.calls)).toContain('Cost: 4');
  });

  it('carries the previous draft and critique only on revision', async () => {
    const replies = [
      'Draft Text: first',
      'Verdict: revise\nNote: shorter',
      'Draft Text: second',
      'Verdict: approve',
      'Final Text: sent',
    ];
    const { ai, chatResponse } = mock();
    chatResponse.mockImplementation(async () => ({
      results: [{ index: 0, content: replies.shift()! }],
      modelUsage: {
        ai: 'mock',
        model: 'test',
        tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      },
    }));
    const f = flow(
      [
        'flowchart TD',
        ' %%ax draft: taskText:string, prior?:string, note?:string -> draftText:string',
        ' %%ax check: draftText:string -> verdict:class "approve, revise", note?:string',
        ' %%ax publish: draftText:string -> finalText:string',
        ' draft --> check{verdict}',
        ' check -->|revise, max 2| draft',
        ' check -->|approve| publish',
      ].join('\n'),
      { carry: { draft: { prior: 'draft.draftText', note: 'check.note' } } }
    );
    expect(await f.forward(ai, { taskText: 'summarize' })).toEqual({
      finalText: 'sent',
    });
    const next = JSON.stringify(chatResponse.mock.calls[2]);
    expect(next).toContain('Prior: first');
    expect(next).toContain('Note: shorter');
  });
});

describe('AxFlow accounting', () => {
  const triage = () =>
    flow<{ ticket: string }>()
      .node('triage', 'ticket:string -> blocked:boolean')
      .execute('triage', ({ ticket }) => ({ ticket }))
      .returns((s) => s.triageResult);
  it('charges each visit exactly once, and publishes a new empty report on cache hits', async () => {
    const { ai } = mock();
    const reports: AxFlowRunReport[] = [];
    const f = flow<{ ticket: string }>()
      .node('triage', 'ticket:string -> blocked:boolean')
      .map((s) => ({ ...s, count: 0 }))
      .while((s) => s.count < 3)
      .execute('triage', ({ ticket }) => ({ ticket }))
      .map((s) => ({ ...s, count: s.count + 1 }))
      .endWhile()
      .returns((s) => s.triageResult);
    await f.forward(ai, { ticket: 'pay' }, { onRun: (r) => reports.push(r) });
    expect(f.getUsage()[0]?.tokens?.totalTokens).toBe(45);
    expect(
      reports[0]?.events
        .filter((e) => e.status === 'completed')
        .map((e) => [e.turn, e.tokens])
    ).toEqual([
      [0, 15],
      [1, 15],
      [2, 15],
    ]);
    await f.forward(
      ai,
      { ticket: 'pay' },
      {
        onRun: (r) => reports.push(r),
        cachingFunction: () => ({ blocked: true }),
      }
    );
    expect(reports[1]?.status).toBe('cached');
    expect(f.getUsage()).toEqual([]);
    expect(f.getChatLog()).toEqual([]);
  });
  it('keeps each overlapping run and the last report independent', async () => {
    const { ai } = mock();
    const f = triage();
    const reports: AxFlowRunReport[] = [];
    await Promise.all(
      ['private-a', 'private-b'].map((ticket) =>
        f.forward(ai, { ticket }, { onRun: (r) => reports.push(r) })
      )
    );
    expect(reports.map((r) => r.usage[0]?.tokens?.totalTokens)).toEqual([
      15, 15,
    ]);
    expect(new Set(reports.map((r) => r.runId)).size).toBe(2);
    expect(JSON.stringify(reports)).not.toContain('private-');
    expect(f.getChatLog()).toHaveLength(1);
    expect(f.getUsage()[0]?.tokens?.totalTokens).toBe(15);
  });
  it('distinguishes same-name nested calls and visits components once', async () => {
    const { ai } = mock();
    const f = flow<{ ticket: string }>()
      .node('left', triage())
      .node('right', triage())
      .execute('left', ({ ticket }) => ({ ticket }))
      .execute('right', ({ ticket }) => ({ ticket }));
    const ids: string[] = [];
    await f.forward(
      ai,
      { ticket: 'pay' },
      {
        onProgress: (event) => {
          if (event.status === 'started' && event.path.endsWith('/triage'))
            ids.push(event.path);
        },
      }
    );
    expect(ids.sort()).toEqual(['root/left/triage', 'root/right/triage']);
    const keys = f
      .getOptimizableComponents()
      .filter((c) => c.kind === 'instruction')
      .map((c) => c.key);
    expect(keys).toEqual([
      'root.left.triage::instruction',
      'root.right.triage::instruction',
    ]);
  });
  it('evaluates both GEPA candidates despite global caching', async () => {
    const { ai, chatResponse } = mock();
    const f = triage();
    const previous = axGlobals.cachingFunction;
    const cache = new Map();
    axGlobals.cachingFunction = (k, v) =>
      v === undefined ? cache.get(k) : void cache.set(k, v);
    try {
      for (const flag of [false, true]) {
        chatResponse.mockImplementation(async () => ({
          results: [{ index: 0, content: `Blocked: ${flag}` }],
          modelUsage: {
            ai: 'mock',
            model: 'test',
            tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
          },
        }));
        const result = await evaluateGEPABatch({
          program: f,
          ai,
          set: [{ ticket: 'pay' }],
          metricFn: ({ prediction }) => Number(prediction.blocked),
          cfg: {},
          phase: 'test',
          sampleCount: 1,
          maxMetricCalls: 3,
          state: { totalCalls: 0, observedScoreKeys: new Set() },
          applyConfig: () => f.setNodeInstruction('triage', String(flag)),
          scalarize: (s) => scalarizeGEPAScores(s),
          captureTraces: false,
        });
        expect(result?.scalars).toEqual([Number(flag)]);
      }
      expect(cache.size).toBe(0);
    } finally {
      axGlobals.cachingFunction = previous;
    }
  });
});

describe('AxFlow evaluation and runtime-sized inputs', () => {
  it('replays immutable snapshots and marks unseen outcomes unknown', () => {
    const policy = (threshold: number) =>
      axFlowPolicy(
        String(threshold),
        (input: { failures: number; probability: number }) =>
          input.failures >= 5 && input.probability >= threshold
            ? ('escalate' as const)
            : ('routine' as const)
      );
    const input = { failures: 7, probability: 0.72 };
    const record = policy(0.6).record('ticket', input);
    input.probability = 1;
    expect(policy(0.8).replay([record])).toMatchObject({
      changed: ['ticket'],
      covered: 0,
      total: 1,
      cases: [{ outcome: 'unknown' }],
    });
    expect(policy(0.7).replay([record]).covered).toBe(1);
  });

  it('applies quality limits before prices and leaves the original model intact', async () => {
    const good = mock();
    const bad = mock('Blocked: false');
    const f = flow<{ ticket: string }>()
      .node('check', 'ticket -> blocked:boolean')
      .executeFields('check', { ticket: 'ticket' })
      .returnsNode('check');
    const reports = await axCompareFlowModels(f, {
      ai: bad.ai,
      path: 'root/check',
      candidates: { cheap: bad.ai, accurate: good.ai },
      examples: [{ id: 'a', input: { ticket: 'cannot pay' }, label: true }],
      score: (out, label) => ({
        correct: out.blocked === label,
        stageCorrect: out.blocked === label,
        resolved: true,
        missedIncident: !out.blocked,
      }),
      price: (r) => (r.runId.startsWith('cheap') ? 1 : 2),
      accept: (r) => r.missedIncidents === 0,
    });
    expect(
      reports.map((r) => [r.candidate, r.eligible, r.costPerResolved])
    ).toEqual([
      ['accurate', true, 2],
      ['cheap', false, 1],
    ]);
    expect(await f.forward(bad.ai, { ticket: 'pay' })).toEqual({
      blocked: false,
    });
    expect(f.getExecutionPlan({ detail: true }).operations?.[0]).toMatchObject({
      path: 'root/check',
      reads: ['ticket'],
      decisionEligible: true,
    });
  });

  it('streams only an explicitly projected final node', async () => {
    const ai = new AxMockAIService({
      features: { functions: false, streaming: true },
      chatResponse: new ReadableStream({
        start(controller) {
          controller.enqueue({
            results: [{ index: 0, content: 'Reply: Hello from the ' }],
          });
          controller.enqueue({
            results: [
              {
                index: 0,
                content: 'checkout department.',
                finishReason: 'stop',
              },
            ],
            modelUsage: {
              ai: 'mock',
              model: 'test',
              tokens: {
                promptTokens: 10,
                completionTokens: 5,
                totalTokens: 15,
              },
            },
          });
          controller.close();
        },
      }),
    });
    const f = flow<{ ticket: string }>()
      .node('draft', 'ticket -> reply')
      .executeFields('draft', { ticket: 'ticket' })
      .returnsNode('draft');
    const chunks = [];
    for await (const chunk of f.streamingForward(ai, { ticket: 'pay' }))
      chunks.push(chunk.delta.reply);
    expect(chunks.filter(Boolean).length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe('Hello from the checkout department.');
    expect(f.getUsage()[0]?.tokens?.totalTokens).toBe(15);
  });

  it('bounds concurrency, orders results, rejects duplicate IDs and aggregates cost', async () => {
    const { ai, chatResponse } = mock();
    let active = 0;
    let peak = 0;
    chatResponse.mockImplementation(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active--;
      return {
        results: [{ index: 0, content: 'Relevant: true' }],
        modelUsage: {
          ai: 'mock',
          model: 'test',
          tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        },
      };
    });
    const f = flow<{ docs: string[] }>()
      .node('filter', 'documentText -> relevant:boolean')
      .executeEach('filter', (s) => s.docs, {
        id: (d) => d,
        input: (d) => ({ documentText: d }),
        concurrency: 2,
      })
      .returns((s) => ({
        kept: s.filterResult
          .filter((row) => row.output.relevant)
          .map((row) => row.id),
      }));
    const docs = ['third', 'second', 'first'];
    const paths: string[] = [];
    expect(
      await f.forward(
        ai,
        { docs },
        {
          onProgress: (e) => {
            if (e.status === 'started') paths.push(e.path);
          },
        }
      )
    ).toEqual({ kept: docs });
    expect(paths).toEqual(docs.map((id) => `root/items/${id}/filter`));
    expect(peak).toBe(2);
    expect(f.getUsage()[0]?.tokens?.totalTokens).toBe(45);
    await expect(f.forward(ai, { docs: ['same', 'same'] })).rejects.toThrow(
      /unique/
    );
    expect(chatResponse).toHaveBeenCalledTimes(3);
    const abort = new AbortController();
    await expect(
      f.forward(
        ai,
        { docs },
        {
          abortSignal: abort.signal,
          onProgress: (e) => {
            if (e.status === 'completed') abort.abort();
          },
        }
      )
    ).rejects.toThrow();
    expect(chatResponse.mock.calls.length).toBeLessThanOrEqual(5);
  });
});

describe('AxFlow contracts under revision', () => {
  it('invalidates whole-flow and generator results when a retained child changes', async () => {
    const { ai, chatResponse } = mock();
    const f = flow<{ ticket: string }>()
      .node('check', 'ticket -> blocked:boolean')
      .executeFields('check', { ticket: 'ticket' })
      .returnsNode('check');
    const cache = new Map();
    const cachingFunction = (key: string, value?: unknown) =>
      value === undefined ? cache.get(key) : void cache.set(key, value);
    const run = () => f.forward(ai, { ticket: 'pay' }, { cachingFunction });
    await run();
    await run();
    expect(chatResponse).toHaveBeenCalledTimes(1);
    const child = f.getNodePrograms()[0]!.program;
    child.applyOptimizedComponents!({
      'root.check::instruction': 'Use the current payment status.',
    });
    await run();
    expect(chatResponse).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(chatResponse.mock.calls[1])).toContain(
      'current payment status'
    );
  });
  it('lists unhandled outcomes without running a node', () => {
    const f = flow(
      'flowchart TD\n %%ax check: ticket -> blocked:boolean(evidence, refusal return)\n %%ax review: ticket -> reply\n check{blocked} -->|true| review'
    );
    const plan = f.getExecutionPlan({ detail: true });
    expect(
      plan.operations?.find((x) => x.kind === 'branch')?.unhandled
    ).toEqual([false, 'refused']);
  });
  it('checks nested public outputs and boolean evidence', async () => {
    const { ai } = mock();
    const f = flow({
      signature: 'ticket:string -> blocked:boolean(evidence, threshold 0.9)',
    }).map(() => ({ blocked: { value: true, probability: 0.1 } }));
    await expect(f.forward(ai, { ticket: 'pay' })).rejects.toThrow(/evidence/);
    const invalid = flow({
      signature: 'ticket:string -> audit:object{approved:boolean}',
    }).map(() => ({ audit: { approved: 'yes' } }));
    await expect(invalid.forward(ai, { ticket: 'pay' })).rejects.toThrow(
      /approved/
    );
  });
});

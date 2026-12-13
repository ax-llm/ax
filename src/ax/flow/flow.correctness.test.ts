import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { ax } from '../dsp/template.js';
import { flow } from './flow.js';

const ai = new AxMockAIService();
describe('AxFlow execution invariants', () => {
  it('waits for state dependencies in derive and mixed computed reads', async () => {
    const key = 'cost';
    const node = ax('total:number -> amount:number');
    node.forward = async (_ai, v) => ({
      amount: (v as { total: number }).total,
    });
    const wf = flow<{ count: number; price: number; cost?: number }>()
      .node('discount', node)
      .derive('cost', 'price', (p) => p + 1)
      .derive('total', 'count', (n, _i, s) => n * s!.cost!)
      .execute('discount', (s) => ({ total: s.count * s[key]! }));
    expect(await wf.forward(ai, { price: 3, count: 4 })).toMatchObject({
      total: 16,
      discountResult: { amount: 16 },
    });
  });
  it.each([true, false])(
    'resolves all derive values with autoParallel=%s',
    async (autoParallel) => {
      const wf = flow<{ price: number; items: number[] }>({ autoParallel })
        .derive('cost', 'price', async (p) => p + 1)
        .derive('totals', 'items', async (n) => n + 2);
      expect(await wf.forward(ai, { price: 3, items: [1, 2] })).toMatchObject({
        cost: 4,
        totals: [3, 4],
      });
    }
  );
  it('merges changes from parallel maps against their shared input', async () => {
    const wf = flow<{ price: number; count: number }>().map(
      [(s) => ({ ...s, price: 4 }), (s) => ({ ...s, count: 5 })],
      { parallel: true }
    );
    expect(await wf.forward(ai, { price: 3, count: 4 })).toEqual({
      price: 4,
      count: 5,
    });
  });
  it('keeps different closures with the same signature out of each other’s cache', async () => {
    const store = new Map();
    const cachingFunction = (k: string, v?: unknown) => {
      if (v === undefined) return store.get(k);
      store.set(k, v);
    };
    const run = (add: number) =>
      flow<{ price: number }>()
        .map((s) => ({ cost: s.price + add }))
        .forward(ai, { price: 3 }, { cachingFunction });
    expect(await run(1)).toEqual({ cost: 4 });
    expect(await run(10)).toEqual({ cost: 13 });
  });
  it('isolates decision clients even when they report the same service ID', async () => {
    const store = new Map();
    const cachingFunction = (key: string, value?: unknown) => {
      if (value === undefined) return store.get(key);
      store.set(key, value);
    };
    const wf = flow<{ ticket: string }>()
      .node('triage', 'ticket:string -> urgent:boolean')
      .execute('triage', (state) => ({ ticket: state.ticket }))
      .returns((state) => state.triageResult);
    for (const expected of [true, false]) {
      const decisionModel = new AxMockAIService({
        id: 'shared',
        features: { streaming: false, functions: false },
        chatResponse: {
          results: [{ index: 0, content: `Urgent: ${expected}` }],
        },
      });
      expect(
        await wf.forward(
          ai,
          { ticket: 'Checkout' },
          { cachingFunction, decisionModel }
        )
      ).toEqual({ urgent: expected });
    }
  });
  it('prevents further steps in a sibling after explicit branch failure', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let ran = false;
    const wf = flow<{ price: number }>()
      .parallel([
        (br) =>
          br.map(() => {
            throw new Error('branch failed');
          }),
        (br) =>
          br
            .map(async (s) => {
              await gate;
              return s;
            })
            .map((s) => {
              ran = true;
              return s;
            }),
      ])
      .merge('summary', () => 0);
    await expect(wf.forward(ai, { price: 3 })).rejects.toThrow('branch failed');
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(ran).toBe(false);
  });
});

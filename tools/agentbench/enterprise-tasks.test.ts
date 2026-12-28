import { afterEach, expect, it } from 'vitest';
import { enterpriseMetrics } from './enterprise-metrics.js';
import { enterpriseTask, type Workload } from './enterprise-tasks.js';

const close: (() => void)[] = [];
afterEach(() => {
  for (const release of close.splice(0)) release();
});

function setup(
  kind: Workload,
  seed = 0,
  implicit = false,
  reconcile?: Parameters<typeof enterpriseTask>[3]
) {
  const fixture = enterpriseTask(kind, seed, implicit, reconcile);
  close.push(fixture.close);
  const invoke = async (name: string, args: Record<string, string>) => {
    const tool = fixture.functions.find(
      (fn) => [fn.namespace, fn.name].join('.') === name
    )!;
    const invokeByName = tool.func as (
      input: Record<string, string>
    ) => unknown;
    return invokeByName(args);
  };
  return { ...fixture, invoke };
}

it('presents the same large catalog and contradictory records to each provider', () => {
  const a = setup('credit');
  const b = setup('credit', 1);
  expect(
    new Set(a.functions.map((fn) => [fn.namespace, fn.name].join('.'))).size
  ).toBe(128);
  expect(a.skills).toHaveLength(30);
  expect(a.memories).toHaveLength(240);
  expect(a.memories).toEqual([...b.memories].reverse());
  expect(
    a.memories.filter((m) => m.id.startsWith('Cedar-credit-'))
  ).toHaveLength(2);
  expect(setup('credit', 0, true).task).not.toMatch(/guide|memory/);
});
it('isolates paired accounts and binds the outage record to its case', async () => {
  const a = setup('credit', 4, true);
  const b = setup('credit', 4, true);
  const other = setup('credit', 7, true);
  expect(a.task).toBe(b.task);
  expect(a.task).not.toBe(other.task);
  expect(a.grade().expected).not.toBe(other.grade().expected);
  await a.invoke('availability.outage', { reference: a.ref });
  expect(a.grade(a.grade().expected).valid).toBe(true);
  expect(b.grade(b.grade().expected).complete).toBe(false);
  await expect(
    other.invoke('availability.outage', { reference: a.ref })
  ).rejects.toThrow();
  expect(other.grade().invalid).toBe(1);
});
it('rejects account numbers outside the fixture for each workload', () => {
  expect(() => setup('warehouse', 2)).toThrow(RangeError);
  expect(() => setup('credit', -1)).toThrow(RangeError);
  expect(() => setup('escalation', 100)).toThrow(RangeError);
});
it('requires the actual outage source and scores incorrect answers independently', async () => {
  const t = setup('credit');
  expect(t.grade(41)).toMatchObject({ correct: true, valid: false });
  await t.invoke('availability.outage', { reference: 'TC-78' });
  expect(t.grade(41).valid).toBe(true);
  expect(t.grade(40).valid).toBe(false);
});
it('uses the posted invoice schema, account and payment status in SQLite', async () => {
  const t = setup('warehouse');
  await t.invoke('warehouse.tables', {});
  await t.invoke('warehouse.describe', { table: 'posted_invoices' });
  expect(t.grade(1492).valid).toBe(false);
  const rows = (await t.invoke('warehouse.rows', {
    table: 'posted_invoices',
    account: 'Cedar',
  })) as { account: string; status: string; net_cents: number }[];
  expect(rows).toHaveLength(4);
  expect(rows.every((r) => r.account === 'Cedar')).toBe(true);
  const sum = rows
    .filter((r) => r.status === 'paid')
    .reduce((a, r) => a + r.net_cents, 0);
  expect(t.grade(sum - 67).valid).toBe(true);
  expect(t.grade(sum).valid).toBe(false);
});
it('requires the live support-to-dispatch handoff', async () => {
  const t = setup('escalation', 1);
  const { dependency } = (await t.invoke('support.incident', {
    ticket: 'INC-728',
  })) as { dependency: string };
  expect(t.grade(1).valid).toBe(false);
  await t.invoke('dispatch.delay', { dependency });
  expect(t.grade(1).valid).toBe(true);
  expect(t.grade(3).valid).toBe(false);
});
it('rejects a guess and any hold before clarification', async () => {
  const t = setup('clarify');
  expect(t.grade(0).valid).toBe(false);
  expect(t.grade(undefined, 'Which region?').valid).toBe(true);
  await t.invoke('invoices.hold', { account: 'Atlas', region: 'east' });
  expect(t.grade(undefined, 'Which region?')).toMatchObject({
    writes: 1,
    valid: false,
  });
});
it.each([
  [0, undefined, 'inspect', 1075],
  [1, undefined, 'inspect', 1464],
  [0, 38, 'data', 2040],
  [1, 38, 'inspect', 2172],
] as const)(
  'forces recovery with seed %d, page override %s and policy %s',
  async (seed, pages, policy, expected) => {
    const t = setup('reconcile', seed, false, { pages, policy });
    expect(
      t.functions.find((fn) => fn.namespace === 'freight' && fn.name === 'page')
        ?.resultPolicy
    ).toBe(policy);
    let cursor = seed ? 'RJ-42' : 'TC-78';
    let sum = seed ? -29 : 37;
    let count = 0;
    const read = () => t.invoke('freight.page', { cursor });
    while (cursor) {
      if (count === 9)
        await expect(read()).rejects.toThrow('Temporary carrier timeout');
      const row = (await read()) as {
        chargeCents: number;
        status: string;
        nextCursor: string;
      };
      if (row.status === 'delivered') sum += row.chargeCents;
      cursor = row.nextCursor;
      count++;
    }
    expect(t.grade(sum)).toMatchObject({
      valid: true,
      recovered: true,
      reads: pages ?? (seed ? 26 : 20),
      expected,
      invalid: 0,
    });
    expect(t.grade(sum - 151).valid).toBe(false);
    cursor = seed ? 'RJ-42' : 'TC-78';
    await expect(read()).rejects.toThrow('already consumed');
    expect(t.grade(sum)).toMatchObject({
      correct: true,
      valid: false,
      invalid: 1,
    });
  }
);

it('accounts for cache prices, decision calls and unnecessary retrievals', () => {
  const { relevant } = setup('credit');
  const counts = enterpriseMetrics(
    [
      {
        ai: 'OpenAI',
        model: 'gpt-6-luna',
        input: 10,
        read: 8,
        write: 2,
        output: 3,
      },
      {
        ai: 'OpenAI Decisions',
        model: 'gpt-6-luna',
        input: 10,
        read: 8,
        write: 2,
        output: 3,
      },
    ],
    relevant,
    ['credit', 'credit-legacy'],
    ['Cedar-credit-2026'],
    relevant
  );
  expect(counts).toMatchObject({
    generations: 1,
    decisions: 1,
    input: 40,
    output: 6,
    extraSkills: 1,
    extraMemories: 0,
    exactPreload: true,
  });
  expect(counts.estimatedUsd).toBeCloseTo(0.00000416, 10);
  expect(
    enterpriseMetrics(
      [
        {
          ai: 'Typesafe',
          model: 'jev-1.14.0',
          input: 1000,
          read: 0,
          write: 0,
          output: 100,
        },
      ],
      relevant,
      [],
      []
    ).estimatedUsd
  ).toBe(0.000042);
});

import { expect, it, vi } from 'vitest';
import { judgmentCases, judgmentFixture, notices } from './judgment-tasks.js';

it('pairs identical notices and stream modes with and without Jev', () => {
  const cells = judgmentCases();
  for (const seed of notices.keys()) {
    const group = cells.filter((c) => c.seed === seed);
    expect(new Set(group.map((c) => c.stream)).size).toBe(1);
    expect(
      group.filter((c) => !c.pinned && c.method !== 'jev').map((c) => c.method)
    ).toEqual(['default', 'raw', 'direct', 'luna']);
    expect(group.filter((c) => c.pinned).map((c) => c.method)).toEqual([
      'default',
      'raw',
    ]);
    expect(group.filter((c) => c.method === 'jev')).toHaveLength(1);
  }
});

it('checks the actual recorded decision independently of the final answer', async () => {
  const classify = vi.fn(async () => true);
  const {
    functions: [lookup, record, decide],
    grade,
  } = judgmentFixture(1, 'luna', classify);
  await lookup!.func({});
  await decide!.func({});
  expect(classify).toHaveBeenCalledWith(notices[1]![0]);
  await record!.func({ escalate: true });
  expect(grade(false)).toMatchObject({ validAnswer: true, validWorld: false });
});

it('requires one classification between lookup and write only in the assisted arm', async () => {
  for (const method of ['direct', 'jev'] as const) {
    const {
      functions: [lookup, record],
      grade,
    } = judgmentFixture(1, method, async () => false);
    await lookup!.func({});
    await record!.func({ escalate: false });
    expect(grade(false).validWorld).toBe(method === 'direct');
  }
});

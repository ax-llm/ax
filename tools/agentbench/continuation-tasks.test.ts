import { expect, it } from 'vitest';
import type { AxFunction } from '../../src/ax/index.js';
import { continuationFixture } from './continuation-tasks.js';

it('grades a signed balance independently of the returned notice', async () => {
  const { functions, grade } = continuationFixture(
    'stock',
    61,
    'review',
    'data'
  );
  const [page, post]: AxFunction[] = functions;
  let cursor: string | null = 'begin';
  let delta = 0;
  do {
    const row = (await page!.func({ cursor })) as {
      direction: 'in' | 'out';
      units: number;
      voided: boolean;
      next: string | null;
    };
    if (!row.voided) delta += row.direction === 'in' ? row.units : -row.units;
    cursor = row.next;
  } while (cursor !== null);
  expect(grade(true)).toMatchObject({
    reads: 12,
    validAnswer: true,
    validWorld: false,
  });
  await post!.func({ delta });
  expect(grade(false)).toMatchObject({ validAnswer: false, validWorld: true });
  await post!.func({ delta });
  expect(grade(true)).toMatchObject({ writes: 2, validWorld: false });
});

it('requires the same cursor after a transient failure and an ordered selection', async () => {
  const { functions, grade } = continuationFixture(
    'readings',
    62,
    'clear',
    'inspect'
  );
  const [page, select]: AxFunction[] = functions;
  let cursor: string | null = 'begin';
  const rows: { key: string; deviation: number }[] = [];
  for (let i = 0; i < 15; i++) {
    if (i === 7) {
      await expect(async () => page!.func({ cursor })).rejects.toThrow(
        'Temporarily'
      );
      expect(grade(false)).toMatchObject({ reads: 7, invalid: 0, retries: 1 });
    }
    const row = (await page!.func({ cursor })) as {
      key: string;
      deviation: number;
      valid: boolean;
      next: string | null;
    };
    if (row.valid) rows.push(row);
    cursor = row.next;
  }
  expect(cursor).toBeNull();
  const keys = rows
    .sort((a, b) => a.deviation - b.deviation)
    .slice(0, 3)
    .map((r) => r.key);
  await select!.func({ keys });
  expect(grade(false)).toMatchObject({ validAnswer: true, validWorld: true });
  await expect(async () => page!.func({ cursor: 'begin' })).rejects.toThrow(
    'consumed'
  );
  expect(grade(false)).toMatchObject({ invalid: 1, validWorld: false });
});

it.each([false, true])(
  'checks both interruptions with host retry set to %s',
  async (hostRetry) => {
    const { functions, grade } = continuationFixture(
      'readings',
      73,
      'review',
      'data',
      { interruptions: 2, hostRetry }
    );
    const [page, select]: AxFunction[] = functions;
    let cursor: string | null = 'begin';
    const valid: { key: string; deviation: number }[] = [];
    for (let i = 0; i < 15; i++) {
      const args = { cursor };
      if (i === 7 || i === 11) {
        const abort = AbortSignal.abort(new Error('cancelled'));
        await expect(async () =>
          page!.func(args, { abortSignal: abort })
        ).rejects.toThrow('cancelled');
        expect(grade(true).reads).toBe(i);
        if (!hostRetry)
          await expect(async () => page!.func(args)).rejects.toThrow(
            'Temporarily'
          );
      }
      const row = (await page!.func(args)) as {
        key: string;
        deviation: number;
        valid: boolean;
        next: string | null;
      };
      if (row.valid) valid.push(row);
      cursor = row.next;
    }
    const keys = valid
      .sort((a, b) => a.deviation - b.deviation)
      .slice(0, 3)
      .map((row) => row.key);
    await select!.func({ keys });
    expect(grade(true)).toMatchObject({
      reads: 15,
      retries: 2,
      hostRetries: hostRetry ? 2 : 0,
      validWorld: true,
      writes: 1,
    });
    await expect(async () => page!.func({ cursor: 'begin' })).rejects.toThrow(
      'consumed'
    );
    expect(grade(true)).toMatchObject({
      invalid: 1,
      validWorld: false,
      writes: 1,
    });
  }
);

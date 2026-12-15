import { expect, it } from 'vitest';
import { schemaCases, schemaFixture } from './schema-tasks.js';

it('covers both lengths, policies, schemas and delivery modes without Jev', () => {
  const cases = schemaCases().filter((cell) => !cell.pinned);
  expect(cases).toHaveLength(32);
  expect(
    new Set(
      cases.map(({ family, pages, readPolicy, stream }) =>
        [family, pages, readPolicy, stream].join('/')
      )
    ).size
  ).toBe(16);
});

it.each(['offset', 'manifest'] as const)(
  'resumes a failed %s read and requires exactly one correct submission',
  async (family) => {
    const {
      functions: [read, settle],
      grade,
    } = schemaFixture(family, 301, 14, 'data', 'Review');
    let startIndex = 0;
    let seal = 'intake';
    let sum = 0;
    let complete = false;
    const next = async () =>
      read!.func(family === 'offset' ? { startIndex } : { seal });
    for (let i = 0; i < 14; i++) {
      expect(complete).toBe(false);
      if (i === 6)
        await expect(next()).rejects.toThrow('Temporarily unavailable');
      const page = (await next()) as
        | { changes: number[]; readingCount: number }
        | {
            adjustments: number[];
            routing: { pass: string; complete: boolean };
          };
      if ('changes' in page) {
        startIndex += page.changes.length;
        complete = startIndex === page.readingCount;
        for (const n of page.changes) sum += n;
      } else {
        seal = page.routing.pass;
        complete = page.routing.complete;
        for (const n of page.adjustments) sum += n;
      }
    }
    expect(complete).toBe(true);
    expect(grade(true).validWorld).toBe(false);
    await settle!.func({ sum });
    expect(grade(true)).toMatchObject({
      validWorld: true,
      validAnswer: true,
      retries: 1,
      reads: 14,
      writes: 1,
    });
    await settle!.func({ sum });
    expect(grade(true).validWorld).toBe(false);
  }
);

it('counts an invalid read even if the final sum and answer are correct', async () => {
  const {
    functions: [read, settle],
    grade,
  } = schemaFixture('offset', 302, 1, 'inspect', 'Clear');
  const attempt = async () => read!.func({ startIndex: 0 });
  const { changes } = (await attempt()) as { changes: number[] };
  await expect(attempt()).rejects.toThrow('Invalid position');
  await settle!.func({ sum: changes.reduce((total, v) => total + v, 0) });
  expect(grade(false)).toMatchObject({
    accepted: true,
    validAnswer: true,
    invalid: 1,
    validWorld: false,
  });
});

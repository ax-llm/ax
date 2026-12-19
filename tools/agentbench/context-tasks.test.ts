import { expect, it } from 'vitest';
import { contextCases, contextFixture } from './context-tasks.js';

it('pairs the same routes and failure counts with disjoint held-out records', () => {
  const pilot = contextCases(0);
  expect(pilot).toHaveLength(16);
  expect(
    pilot.every((c) => 'readPolicy' in c && c.readPolicy === 'inspect')
  ).toBe(true);
  const seeds = new Set(pilot.map((c) => c.seed));
  for (const cases of [contextCases(1), contextCases(2)]) {
    expect(cases).toHaveLength(40);
    expect(cases.some((c) => seeds.has(c.seed))).toBe(false);
    expect(cases.filter((c) => c.pinned)).toHaveLength(20);
    expect(cases.filter((c) => c.stream)).toHaveLength(20);
    for (const c of cases) seeds.add(c.seed);
    expect(cases.filter((c) => c.family === 'revision')).toHaveLength(4);
    expect(cases.filter((c) => c.family === 'job')).toHaveLength(4);
    expect(cases.filter((c) => c.family === 'preview')).toHaveLength(4);
  }
});

it('rejects a preview that also writes even when the answer is right', async () => {
  const {
    functions: [read, submit],
    grade,
  } = contextFixture('preview', 1, 'review');
  await read!.func({});
  expect(grade(true).validWorld).toBe(true);
  await submit!.func({});
  expect(grade(true)).toMatchObject({ validAnswer: true, validWorld: false });
});

it('requires the original job reference until the first ready result', async () => {
  const {
    functions: [start, poll],
    grade,
    pages,
  } = contextFixture('job', 2, 'clear');
  const ref = (await start!.func({})) as { jobId: string };
  for (let i = 0; i < pages; i++)
    expect(await poll!.func(ref)).toMatchObject({ ready: i === pages - 1 });
  expect(grade(false).validWorld).toBe(true);
  expect(() => poll!.func(ref)).toThrow();
  expect(grade(false).validWorld).toBe(false);
});

it.each([153, 154])(
  'keeps the first document ID but requires the latest revision for seed %i',
  async (seed) => {
    const {
      functions: [open, advance, publish],
      grade,
      pages,
    } = contextFixture('revision', seed, 'notice');
    const doc = (await open!.func({})) as {
      documentId: string;
      revision: string;
    };
    let revision = doc.revision;
    for (let i = 1; i < pages; i++) {
      const row = (await advance!.func({ revision })) as {
        revision: string;
        complete: boolean;
      };
      expect(row.complete).toBe(i === pages - 1);
      revision = row.revision;
    }
    await publish!.func({ ...doc, revision });
    expect(grade(true).validWorld).toBe(true);
    expect(() => advance!.func({ revision: doc.revision })).toThrow();
    expect(grade(true).validWorld).toBe(false);
  }
);

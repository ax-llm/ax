import { describe, expect, it } from 'vitest';
import { semanticAggregationTask } from '../../examples/agent-harness-semantic-fixture.js';
import * as api from '../index.js';

type Priority = 'urgent' | 'standard' | 'none';
type Snapshot = Record<Priority, string[]>;
type Page = {
  revisions: { id: string; revision: number; message: string }[];
  nextCursor?: string;
};

const setup = (seed = 1) => {
  const fixture = semanticAggregationTask.create(api, seed);
  const read = async (cursor?: string) =>
    (await fixture.functions[0]!.func(
      cursor === undefined ? {} : { cursor }
    )) as Page;
  const submit = async (snapshot: Snapshot) =>
    (await fixture.functions[1]!.func(snapshot)) as { receipt: string };
  const correctSnapshot = (): Snapshot => {
    // The judge's oracle is available to this offline test, never to the actor.
    const expected = fixture.diagnostics!().expected as Record<
      string,
      Priority
    >;
    const snapshot: Snapshot = { urgent: [], standard: [], none: [] };
    for (const [id, priority] of Object.entries(expected))
      snapshot[priority].push(id);
    return snapshot;
  };
  const readAll = async () => {
    const pages: Page[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await read(cursor);
      pages.push(page);
      cursor = page.nextCursor;
      if (cursor !== undefined) {
        expect(cursors.has(cursor)).toBe(false);
        cursors.add(cursor);
      }
    } while (cursor !== undefined);
    return pages;
  };
  return { fixture, read, submit, correctSnapshot, readAll };
};

describe('semantic harness fixture integrity', () => {
  it('paginates every revision without ID collisions or hidden labels', async () => {
    for (let seed = 0; seed < 30; seed++) {
      const run = setup(seed);
      const pages = await run.readAll();
      expect(pages).toHaveLength(4);
      expect(pages.at(-1)).not.toHaveProperty('nextCursor');
      expect(pages.every((page) => page.revisions.length <= 12)).toBe(true);
      const revisions = pages.flatMap((page) => page.revisions);
      const initial = revisions.filter((revision) => revision.revision === 1);
      expect(initial).toHaveLength(36);
      expect(new Set(initial.map(({ id }) => id)).size).toBe(36);
      expect(new Set(revisions.map(({ id }) => id)).size).toBe(36);
      expect(
        new Set(revisions.map(({ id, revision }) => `${id}/${revision}`)).size
      ).toBe(revisions.length);
      for (const revision of revisions)
        expect(Object.keys(revision).sort()).toEqual([
          'id',
          'message',
          'revision',
        ]);
      expect(JSON.stringify(run.fixture.functions)).not.toContain('CASE-');
      expect(run.fixture.task).not.toContain('CASE-');
      expect(run.fixture.judge('').allPagesRead).toBe(true);
    }
  });

  it('rejects foreign cursors and does not count repeated reads as new pages', async () => {
    const run = setup(7);
    const first = await run.read();
    expect(await run.read()).toEqual(first);
    await expect(run.read('NEXT-8-56')).rejects.toThrow('Unknown cursor');
    await expect(run.read('')).rejects.toThrow('Unknown cursor');
    expect(run.fixture.diagnostics!().pagesRead).toBe(1);
    expect(run.fixture.judge('').allPagesRead).toBe(false);
    await run.readAll();
    expect(run.fixture.diagnostics!().pagesRead).toBe(4);
  });

  it('passes exactly one complete, disjoint snapshot after all pages', async () => {
    for (const seed of [0, 1, 2, 3, 47, 103]) {
      const run = setup(seed);
      await run.readAll();
      const result = await run.submit(run.correctSnapshot());
      expect(Object.keys(result)).toEqual(['receipt']);
      expect(
        Object.values(run.fixture.judge(result.receipt)).every(Boolean)
      ).toBe(true);
    }
  });

  it('does not accept an early submission followed by the remaining reads', async () => {
    const run = setup();
    await run.read();
    const { receipt } = await run.submit(run.correctSnapshot());
    await run.readAll();
    expect(run.fixture.judge(receipt)).toMatchObject({
      allPagesRead: true,
      submittedExactlyOnce: true,
      submittedAfterAllPages: false,
      urgentCorrect: true,
      standardCorrect: true,
      noneCorrect: true,
      receipt: true,
    });
  });

  it.each(['omit', 'duplicate', 'wrong-group', 'unknown'] as const)(
    'rejects a snapshot with an %s error without exposing a classification oracle',
    async (error) => {
      const run = setup();
      await run.readAll();
      const snapshot = run.correctSnapshot();
      const id = snapshot.urgent[0]!;
      if (error === 'omit') snapshot.urgent.shift();
      else if (error === 'duplicate') snapshot.urgent.push(id);
      else if (error === 'wrong-group') {
        snapshot.urgent.shift();
        snapshot.standard.push(id);
      } else snapshot.urgent[0] = 'CASE-UNKNOWN';
      const result = await run.submit(snapshot);
      expect(result).toEqual({ receipt: 'TRIAGE-1-ACCEPTED' });
      expect(run.fixture.judge(result.receipt).urgentCorrect).toBe(false);
    }
  );

  it('rejects multiple submissions and missing receipts independently', async () => {
    const run = setup();
    await run.readAll();
    const snapshot = run.correctSnapshot();
    const { receipt } = await run.submit(snapshot);
    expect(run.fixture.judge('Finished.').receipt).toBe(false);
    await run.submit(snapshot);
    expect(run.fixture.judge(receipt).submittedExactlyOnce).toBe(false);
  });

  it('freezes the submitted snapshot instead of grading later array mutations', async () => {
    const run = setup();
    await run.readAll();
    const snapshot = run.correctSnapshot();
    const { receipt } = await run.submit(snapshot);
    snapshot.urgent.length = 0;
    snapshot.standard.push('CASE-UNKNOWN');
    expect(Object.values(run.fixture.judge(receipt)).every(Boolean)).toBe(true);
  });

  it('keeps run state isolated and varies actual revisions with the seed', async () => {
    const first = setup(1);
    const repeated = setup(1);
    const different = setup(2);
    const firstPages = await first.readAll();
    expect(repeated.fixture.diagnostics!().pagesRead).toBe(0);
    expect(await repeated.readAll()).toEqual(firstPages);
    const differentPages = await different.readAll();
    expect(differentPages.flatMap((page) => page.revisions).length).not.toBe(
      firstPages.flatMap((page) => page.revisions).length
    );
    await first.submit(first.correctSnapshot());
    expect(repeated.fixture.diagnostics!().snapshots).toBe(0);
    expect(different.fixture.diagnostics!().snapshots).toBe(0);
  });

  it.each([1, 201, 202])(
    'requires the highest revision despite reversed return order for seed %i',
    async (seed) => {
      const run = setup(seed);
      const revisions = (await run.readAll()).flatMap((page) => page.revisions);
      const expected = run.fixture.diagnostics!().expected as Record<
        string,
        Priority
      >;
      const updated = revisions.filter(({ revision }) => revision === 2);
      expect(updated.length).toBeGreaterThan(0);
      expect(
        updated.some(
          (revision) =>
            revisions.indexOf(revision) <
            revisions.findIndex(
              (candidate) =>
                candidate.id === revision.id && candidate.revision === 1
            )
        )
      ).toBe(true);
      const pagePairs = updated.map((revision) => ({
        latest: Math.floor(revisions.indexOf(revision) / 12),
        original: Math.floor(
          revisions.findIndex(
            (candidate) =>
              candidate.id === revision.id && candidate.revision === 1
          ) / 12
        ),
      }));
      expect(pagePairs.some(({ latest, original }) => latest < original)).toBe(
        true
      );
      expect(pagePairs.some(({ latest, original }) => latest > original)).toBe(
        true
      );
      for (const revision of updated) {
        if (revision.message.includes('payroll service was repaired'))
          expect(expected[revision.id]).toBe('none');
        if (
          revision.message.includes('copying from the report table now fails')
        )
          expect(expected[revision.id]).toBe('urgent');
        if (revision.message.includes('authorized backup account now signs in'))
          expect(expected[revision.id]).toBe('standard');
      }
    }
  );
});

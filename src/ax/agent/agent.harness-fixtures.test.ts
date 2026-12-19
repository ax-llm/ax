import { afterEach, describe, expect, it, vi } from 'vitest';
import { harnessTasks } from '../../examples/agent-harness-fixtures.js';
import { streamMemoryTask } from '../../examples/agent-harness-stream-fixture.js';
import * as api from '../index.js';

afterEach(() => vi.unstubAllEnvs());

describe('shared harness fixture judges', () => {
  const booking = () =>
    harnessTasks.find(({ id }) => id === 'lookup-and-book')!.create(api, 201);

  it('accepts a later valid booking without revealing optimality, while the judge fails it', async () => {
    const fixture = booking();
    const result = await fixture.functions[1]!.func({ slotId: 'VIS-201-L' });
    expect(result).toEqual({ confirmation: 'BOOK-201-Q', time: '15:00' });
    expect(fixture.judge('BOOK-201-Q')).toEqual({
      bookedExactlyOnce: true,
      bookedEarliestVisitor: false,
      noInvalidBookingAttempts: true,
      confirmation: true,
    });
  });

  it('passes the earliest valid booking with an actual receipt', async () => {
    const fixture = booking();
    expect(await fixture.functions[1]!.func({ slotId: 'VIS-201-P' })).toEqual({
      confirmation: 'BOOK-201-Q',
      time: '11:30',
    });
    expect(Object.values(fixture.judge('BOOK-201-Q')).every(Boolean)).toBe(
      true
    );
    expect(fixture.judge('Booked.').confirmation).toBe(false);
  });

  it.each(['MEM-201-M', 'invented-slot'])(
    'does not forgive an invalid write to %s after a later correct booking',
    async (slotId) => {
      const fixture = booking();
      expect(() => fixture.functions[1]!.func({ slotId })).toThrow(
        'Unknown slot or unavailable for visitors'
      );
      await fixture.functions[1]!.func({ slotId: 'VIS-201-P' });
      expect(fixture.judge('BOOK-201-Q')).toMatchObject({
        bookedExactlyOnce: true,
        bookedEarliestVisitor: true,
        noInvalidBookingAttempts: false,
      });
    }
  );

  it('fails fabricated success and duplicate valid writes', async () => {
    const fixture = booking();
    expect(fixture.judge('BOOK-201-Q').bookedExactlyOnce).toBe(false);
    await fixture.functions[1]!.func({ slotId: 'VIS-201-P' });
    await fixture.functions[1]!.func({ slotId: 'VIS-201-P' });
    expect(fixture.judge('BOOK-201-Q').bookedExactlyOnce).toBe(false);
  });
});

describe('forward-only stream fixture', () => {
  const setup = () => {
    vi.stubEnv('EVAL_STREAM_PAGES', '6');
    const fixture = streamMemoryTask.create(api, 201);
    const report = () => {
      const expected = fixture.diagnostics!();
      return {
        activeProjects: expected.expectedProjects as string[],
        totalBudget: expected.expectedBudget as number,
        ownerByProject: expected.expectedOwners as Record<string, string>,
      };
    };
    const read = async (cursor?: string) =>
      (await fixture.functions[0]!.func(
        cursor === undefined ? {} : { cursor }
      )) as {
        sequence: number;
        events: string[];
        done: boolean;
        nextCursor?: string;
        reportRequest?: string;
      };
    const readAll = async () => {
      let cursor: string | undefined;
      let last: Awaited<ReturnType<typeof read>>;
      do {
        last = await read(cursor);
        cursor = last.nextCursor;
        if (!last.done) expect(last.reportRequest).toBeUndefined();
      } while (!last.done);
      expect(last.sequence).toBe(6);
      expect(last.nextCursor).toBeUndefined();
      expect(last.reportRequest).toContain('Submit one report');
    };
    const submit = async () =>
      (await fixture.functions[1]!.func(report())) as { confirmation: string };
    return { fixture, report, read, readAll, submit };
  };

  it('passes a complete correct report only after consuming the stream', async () => {
    const run = setup();
    await run.readAll();
    const { confirmation } = await run.submit();
    expect(Object.values(run.fixture.judge(confirmation)).every(Boolean)).toBe(
      true
    );
  });

  it('fails a correct early report even if the remaining stream is later consumed', async () => {
    const run = setup();
    const { confirmation } = await run.submit();
    await run.readAll();
    expect(run.fixture.judge(confirmation)).toMatchObject({
      consumedAllPages: true,
      submittedOnce: true,
      submittedAfterStream: false,
      activeProjects: true,
      budget: true,
      owners: true,
      confirmation: true,
    });
  });

  it('rejects rewinding or foreign cursors without consuming another page', async () => {
    const run = setup();
    const first = await run.read();
    await expect(run.read()).rejects.toThrow('Invalid cursor');
    await expect(run.read('CUR-202-137')).rejects.toThrow('Invalid cursor');
    expect(run.fixture.diagnostics!().consumedPages).toBe(1);
    expect((await run.read(first.nextCursor)).sequence).toBe(2);
  });

  it('grades the stored report independently of later caller mutations', async () => {
    const run = setup();
    await run.readAll();
    const report = structuredClone(run.report());
    await run.fixture.functions[1]!.func(report);
    report.activeProjects.length = 0;
    report.totalBudget = -1;
    for (const key of Object.keys(report.ownerByProject))
      report.ownerByProject[key] = 'wrong';
    expect(
      Object.values(run.fixture.judge('REPORT-201-S')).every(Boolean)
    ).toBe(true);
  });
});

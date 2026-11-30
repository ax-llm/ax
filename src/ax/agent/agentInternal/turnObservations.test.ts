import { describe, expect, it } from 'vitest';

import { formatInterpreterOutput } from '../truncate.js';
import { TurnObservations } from './turnObservations.js';

const ADVICE = 'log a slice or fewer fields instead';

describe('TurnObservations.render printed output cuts (#930)', () => {
  it('ends a cut with the original size and what to do', () => {
    const limit = 12_000;
    // The host formats the runtime result first; that cut's own notice must
    // not be lost when render cuts again.
    const output = formatInterpreterOutput('x'.repeat(20_000), limit);
    const rendered = new TurnObservations().render(limit, output);

    expect(rendered.length).toBeLessThanOrEqual(limit);
    expect(rendered).toMatch(/^x+\n\[truncated from 20000 chars; /);
    expect(rendered.endsWith(`; ${ADVICE}]`)).toBe(true);
  });

  it('keeps the size reported by an engine line bound', () => {
    const line = `${'y'.repeat(16_300)} [truncated from 20000 bytes; ${ADVICE}]`;
    const rendered = new TurnObservations().render(12_000, line);

    expect(rendered.length).toBeLessThanOrEqual(12_000);
    expect(rendered).toMatch(
      /^y+\n\[truncated from 20000 bytes; log a slice or fewer fields instead\]$/
    );
  });

  it('leaves output within the limit unchanged', () => {
    const output = 'short output';
    expect(new TurnObservations().render(100, output)).toBe(output);
  });

  it('states the cut without logging advice for errors', () => {
    const error = `TypeError: ${'z'.repeat(500)}`;
    const rendered = new TurnObservations().render(200, error, true);

    expect(rendered.length).toBeLessThanOrEqual(200);
    expect(rendered.endsWith(`\n[truncated from ${error.length} chars]`)).toBe(
      true
    );
  });

  it('falls back to a short notice when the full one does not fit', () => {
    const rendered = new TurnObservations().render(20, 'q'.repeat(80));
    expect(rendered).toBe(`${'q'.repeat(8)}\n[truncated]`);
  });

  it('does not split a surrogate pair at the cut', () => {
    const limit = 100;
    const notice = `\n[truncated from 202 chars; ${ADVICE}]`;
    // Put an emoji across the cut point.
    const head = 'a'.repeat(limit - notice.length - 1);
    const rendered = new TurnObservations().render(
      limit,
      `${head}😀${'b'.repeat(202 - head.length - 2)}`
    );

    expect(rendered).toBe(`${head}${notice}`);
  });

  it('keeps the notice on printed output beside tool observations', () => {
    const observations = new TurnObservations();
    observations.recordResult('lookup', { id: 7 });
    const rendered = observations.render(600, 'w'.repeat(2_000));

    expect(rendered.length).toBeLessThanOrEqual(600);
    expect(rendered).toContain('lookup: ');
    expect(rendered.endsWith(`\n[truncated from 2000 chars; ${ADVICE}]`)).toBe(
      true
    );
  });
});

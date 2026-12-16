import { describe, expect, it, vi } from 'vitest';

import { AxMockAIService } from '../ai/mock/api.js';
import type { ActionLogEntry } from './contextManager.js';
import {
  buildActionEvidenceSummary,
  buildActionLog,
  buildActionLogParts,
  buildActionLogReplayPlan,
  buildActionLogWithPolicy,
  buildCheckpointSupersessionNotes,
  buildInspectRuntimeBaselineCode,
  buildInspectRuntimeCode,
  buildRuntimeStateProvenance,
  distillStructuredActionOutput,
  evaluateHindsight,
  extractDeclaredVariables,
  extractDurableWriteTargets,
  extractErrorSignature,
  extractReadIdentifiers,
  extractReferencedIdentifiers,
  extractWorkingCodeState,
  generateCheckpointSummaryAsync,
  generateTombstoneAsync,
  getQualifiedCallableUsages,
  isSuccessfulRetry,
  manageContext,
  mergeCheckpointSummaryWithDeterministicFacts,
  serializeTrajectoryEntries,
  splitCheckpointEntries,
} from './contextManager.js';
import {
  deserializeAgentStateActionLogEntries,
  serializeAgentStateActionLogEntries,
} from './state.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEntry(
  overrides: Partial<ActionLogEntry> & { turn: number }
): ActionLogEntry {
  return {
    code: '',
    output: '',
    tags: [],
    ...overrides,
  };
}

function makeErrorEntry(
  turn: number,
  output = 'TypeError: x is not a function'
): ActionLogEntry {
  return makeEntry({ turn, code: 'badCode()', output, tags: ['error'] });
}

function makeSuccessEntry(
  turn: number,
  code = 'var x = 1',
  output = '1'
): ActionLogEntry {
  return makeEntry({ turn, code, output, tags: [] });
}

const makeModelUsage = () => ({
  ai: 'mock-ai',
  model: 'mock-model',
  tokens: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
});

// ---------------------------------------------------------------------------
// extractErrorSignature
// ---------------------------------------------------------------------------

describe('extractErrorSignature', () => {
  it('should extract the first XxxError line', () => {
    const output =
      'Some preamble\nTypeError: Cannot read property "x" of null\nat foo.js:1';
    expect(extractErrorSignature(output)).toBe(
      'TypeError: Cannot read property "x" of null'
    );
  });

  it('should fall back to first 80 chars when no error pattern', () => {
    const output = 'something went wrong without a standard error pattern';
    expect(extractErrorSignature(output)).toBe(output.slice(0, 80));
  });
});

// ---------------------------------------------------------------------------
// extractDeclaredVariables
// ---------------------------------------------------------------------------

describe('extractDeclaredVariables', () => {
  it('should extract var/let/const declarations', () => {
    expect(
      extractDeclaredVariables('const x = 1; let y = 2; var z = 3')
    ).toEqual(['x', 'y', 'z']);
  });

  it('should handle declarations on separate lines', () => {
    expect(
      extractDeclaredVariables('const data = []\nlet result = null')
    ).toEqual(['data', 'result']);
  });

  it('should return empty for code with no declarations', () => {
    expect(extractDeclaredVariables('console.log("hello")')).toEqual([]);
  });

  it('should ignore block-scoped declarations that do not persist across turns', () => {
    expect(
      extractDeclaredVariables(
        ['const topLevel = 1;', 'if (true) {', '  const inner = 2;', '}'].join(
          '\n'
        )
      )
    ).toEqual(['topLevel']);
  });

  it('tracks turn-scoped var inside control flow and skips nested function scopes', () => {
    expect(
      extractDeclaredVariables(`
      if (ready(check({x: 1}))) {
        var pages = [];
        try { var {next: cursor} = data; } catch { let reason = 'offline'; }
        function local() { if (ready) { var hidden = 1; } }
        rows.map(() => { var nested = 2; });
        class Helper { method() { var privateValue = 3; } }
        const onlyHere = () => { var scoped = false; };
      } else { var fallback = true; }
      let visible = 1;
    `)
    ).toEqual(['pages', 'cursor', 'fallback', 'visible']);
  });

  it('should extract top-level comma-separated and destructured bindings', () => {
    expect(
      extractDeclaredVariables(
        'const a = 1, { b: renamed, c } = obj, [first, ...rest] = items'
      )
    ).toEqual(['a', 'renamed', 'c', 'first', 'rest']);
  });
});

// ---------------------------------------------------------------------------
// extractReferencedIdentifiers
// ---------------------------------------------------------------------------

describe('extractReferencedIdentifiers', () => {
  it('should extract identifiers excluding keywords', () => {
    const ids = extractReferencedIdentifiers('const x = data.map(y => y + 1)');
    expect(ids.has('x')).toBe(true);
    expect(ids.has('data')).toBe(true);
    expect(ids.has('y')).toBe(true);
    expect(ids.has('map')).toBe(true);
    // keywords should be excluded
    expect(ids.has('const')).toBe(false);
  });

  it('should exclude JS keywords', () => {
    const ids = extractReferencedIdentifiers('if (true) { return null }');
    expect(ids.has('if')).toBe(false);
    expect(ids.has('true')).toBe(false);
    expect(ids.has('return')).toBe(false);
    expect(ids.has('null')).toBe(false);
  });

  it('should ignore identifiers that only appear in comments or strings', () => {
    const ids = extractReferencedIdentifiers(
      [
        'const actual = data.length;',
        '// fakeCommentRef',
        'const text = "fakeStringRef";',
      ].join('\n')
    );
    expect(ids.has('actual')).toBe(true);
    expect(ids.has('data')).toBe(true);
    expect(ids.has('length')).toBe(true);
    expect(ids.has('fakeCommentRef')).toBe(false);
    expect(ids.has('fakeStringRef')).toBe(false);
  });
});

it('distinguishes overwrites from reads of an earlier binding', () => {
  expect(extractReadIdentifiers('page = fresh()').has('page')).toBe(false);
  expect(extractReadIdentifiers('page = next(page)').has('page')).toBe(true);
  expect(extractReadIdentifiers('page += 1').has('page')).toBe(true);
  expect(
    extractReadIdentifiers('var page = fresh(); console.log(page)').has('page')
  ).toBe(false);
  expect(
    extractReadIdentifiers('var page = await next(page)').has('page')
  ).toBe(true);
});

it('keeps an earlier binding when a read throws before the assignment', () => {
  const origins = buildRuntimeStateProvenance([
    makeSuccessEntry(1, 'var page = await db.first()'),
    makeEntry({
      turn: 2,
      code: 'page = await db.next(page); var skipped = 1',
      tags: ['error'],
      output: 'read failed',
    }),
  ]);
  expect(origins.get('page')?.createdTurn).toBe(1);
  expect(origins.has('skipped')).toBe(false);
});

describe('extractReadIdentifiers', () => {
  it('should exclude identifiers declared in the current turn', () => {
    const ids = extractReadIdentifiers(
      'const data = computeFresh(); const next = prior + 1;'
    );

    expect(ids.has('data')).toBe(false);
    expect(ids.has('next')).toBe(false);
    expect(ids.has('prior')).toBe(true);
  });
});

describe('extractDurableWriteTargets', () => {
  it('should include bare top-level assignments to existing globals', () => {
    expect(
      extractDurableWriteTargets('rows = await db.search({ query })')
    ).toEqual(['rows']);
  });

  it('should include globalThis writes and top-level overwrites', () => {
    expect(
      extractDurableWriteTargets(
        [
          'const seed = 1;',
          'globalThis.summary = { count: seed };',
          'seed = 2;',
        ].join('\n')
      )
    ).toEqual(['seed', 'summary']);
  });
});

describe('buildRuntimeStateProvenance', () => {
  it('should track the latest producing turn and callable source per variable', () => {
    const provenance = buildRuntimeStateProvenance([
      makeSuccessEntry(
        1,
        'const rows = await db.search({ query: "widgets" })',
        '[{"id":1}]'
      ),
      makeSuccessEntry(2, 'console.log(rows.length)', '1'),
      makeSuccessEntry(3, 'const draft = rows.map(row => row.id)', '[1]'),
    ]);

    expect(provenance.get('rows')).toEqual({
      code: 'const rows = await db.search({ query: "widgets" })',
      createdTurn: 1,
      lastReadTurn: 3,
      source: 'db.search',
      stepKind: 'transform',
    });
    expect(provenance.get('draft')).toEqual({
      code: 'const draft = rows.map(row => row.id)',
      createdTurn: 3,
      source: 'rows.map',
      stepKind: 'transform',
    });
  });

  it('should reset provenance when a variable is overwritten in a later turn', () => {
    const provenance = buildRuntimeStateProvenance([
      makeSuccessEntry(1, 'const rows = await db.search({ query: "old" })'),
      makeSuccessEntry(2, 'const rows = await db.search({ query: "new" })'),
      makeSuccessEntry(3, 'console.log(rows.length)'),
    ]);

    expect(provenance.get('rows')).toEqual({
      code: 'const rows = await db.search({ query: "new" })',
      createdTurn: 2,
      lastReadTurn: 3,
      source: 'db.search',
      stepKind: 'transform',
    });
  });

  it('should capture provenance for bare assignments and globalThis writes', () => {
    const provenance = buildRuntimeStateProvenance([
      makeSuccessEntry(1, 'rows = await db.search({ query: "widgets" })'),
      makeSuccessEntry(2, 'globalThis.bestRow = rows[0]'),
      makeSuccessEntry(3, 'console.log(bestRow.id)'),
    ]);

    expect(provenance.get('rows')).toEqual({
      code: 'rows = await db.search({ query: "widgets" })',
      createdTurn: 1,
      lastReadTurn: 2,
      source: 'db.search',
      stepKind: 'transform',
    });
    expect(provenance.get('bestRow')).toEqual({
      code: 'globalThis.bestRow = rows[0]',
      createdTurn: 2,
      lastReadTurn: 3,
      stepKind: 'transform',
    });
  });

  it('does not attribute every binding to one call on a multi-write turn', () => {
    const provenance = buildRuntimeStateProvenance([
      makeEntry({
        turn: 1,
        code: [
          'const rows = await db.search({ query: "widgets" });',
          'const ids = rows.map(row => row.id);',
        ].join('\n'),
        output: '[1]',
        tags: [],
        _functionCalls: [
          {
            qualifiedName: 'db.search',
            name: 'search',
            arguments: { query: 'widgets' },
            result: [{ id: 1 }],
          },
        ],
      }),
    ]);

    expect(provenance.get('rows')?.source).toBeUndefined();
    expect(provenance.get('ids')?.source).toBeUndefined();
  });

  it('should ignore JS method calls when runtime recorded no tools', () => {
    const entry = makeEntry({
      turn: 1,
      code: 'const ids = rows.map(row => row.id)',
      output: '[1]',
      tags: [],
      _functionCalls: [],
    });

    expect(getQualifiedCallableUsages(entry)).toEqual([]);
    expect(serializeTrajectoryEntries([entry])).toContain(
      'Direct callables: none'
    );
  });
});

// ---------------------------------------------------------------------------
// evaluateHindsight
// ---------------------------------------------------------------------------

describe('evaluateHindsight', () => {
  it('marks a successful retry of the same code as resolved', () => {
    const prev = makeErrorEntry(1);
    const curr = makeSuccessEntry(2, prev.code);
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBe(0);
    expect(prev.tags).toContain('dead-end');
  });

  it('should tag error→error (same signature) as dead-end rank 0', () => {
    const prev = makeErrorEntry(1, 'TypeError: x is not a function');
    const curr = makeErrorEntry(2, 'TypeError: x is not a function');
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBe(0);
    expect(prev.tags).toContain('dead-end');
  });

  it('should tag error→error (different signature) as pivot rank 3', () => {
    const prev = makeErrorEntry(1, 'TypeError: x is not a function');
    const curr = makeErrorEntry(2, 'ReferenceError: y is not defined');
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBe(3);
    expect(prev.tags).toContain('pivot');
  });

  it('should tag success→success (references prev vars) as foundational rank 5', () => {
    const prev = makeSuccessEntry(1, 'const data = [1,2,3]');
    const curr = makeSuccessEntry(2, 'console.log(data.length)');
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBe(5);
    expect(prev.tags).toContain('foundational');
  });

  it('should tag success→success (no reference) as superseded rank 1', () => {
    const prev = makeSuccessEntry(1, 'const approach1 = "a"');
    const curr = makeSuccessEntry(2, 'const approach2 = "b"');
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBe(1);
    expect(prev.tags).toContain('superseded');
  });

  it('should not treat redeclarations in the current turn as foundational references', () => {
    const prev = makeSuccessEntry(1, 'const data = [1,2,3]');
    const curr = makeSuccessEntry(2, 'const data = [4,5,6]');
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBe(1);
    expect(prev.tags).toContain('superseded');
    expect(prev.tags).not.toContain('foundational');
  });

  it('should leave output-only exploration turns unranked when no dependency is clear', () => {
    const prev = makeSuccessEntry(1, 'console.log("preview")', 'preview');
    const curr = makeSuccessEntry(2, 'const answer = 42');
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBeUndefined();
    expect(prev.tags).toEqual([]);
  });

  it('should not tag success→error (regression)', () => {
    const prev = makeSuccessEntry(1, 'const x = 1');
    const curr = makeErrorEntry(2);
    evaluateHindsight(prev, curr);
    expect(prev.rank).toBeUndefined();
    expect(prev.tags).toEqual([]); // unchanged
  });

  it('should not duplicate tags on repeated evaluation', () => {
    const prev = makeErrorEntry(1);
    const curr = makeSuccessEntry(2, prev.code);
    evaluateHindsight(prev, curr);
    evaluateHindsight(prev, curr); // call again
    const deadEndCount = prev.tags.filter((t) => t === 'dead-end').length;
    expect(deadEndCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// manageContext
// ---------------------------------------------------------------------------

describe('manageContext', () => {
  it('keeps mixed tool evidence on either side of a retry', () => {
    const call = { qualifiedName: 'db.read', arguments: { key: 1 } };
    const failed = { ...call, error: 'timeout' };
    const success = { ...call, result: 42 };
    const write = { qualifiedName: 'db.write', result: 'receipt' };
    const first = makeErrorEntry(1);
    const next = makeSuccessEntry(2);
    first._functionCalls = [write, failed];
    next._functionCalls = [success];
    expect(isSuccessfulRetry(first, next)).toBe(false);
    first._functionCalls = [failed];
    next._functionCalls = [success, write];
    expect(isSuccessfulRetry(first, next)).toBe(false);
    next._functionCalls = [success];
    expect(isSuccessfulRetry(first, next)).toBe(true);
  });

  it('retires a checkpointed retry instruction only for the verified call', async () => {
    const config = {
      errorPruning: false,
      hindsightEvaluation: false,
      tombstoning: false,
      pruneRank: 2,
      rankPruneGraceTurns: 0,
      actionReplay: 'checkpointed',
      recentFullActions: 2,
      stateSummary: { enabled: true },
      stateInspection: { enabled: false },
      checkpoints: { enabled: true },
    } as const;
    const call = { qualifiedName: 'ledger.page', arguments: { cursor: 'A' } };
    const failed = { ...call, error: 'Retry this page.' };
    const single = makeErrorEntry(1, 'Retry this page.');
    single._functionCalls = [failed];
    const mixed = makeErrorEntry(2, 'Saved receipt then failed.');
    mixed._functionCalls = [
      { qualifiedName: 'ledger.submit', result: 'receipt' },
      failed,
    ];
    const local = makeErrorEntry(3, 'Unrelated code error.');
    const entries = [single, mixed, local];
    for (const [turn, retry] of [
      [4, { ...call, result: 1, arguments: { cursor: 'B' } }],
      [5, { ...call, result: 1, qualifiedName: 'other.page' }],
      [6, call],
      [7, { ...call, result: 1 }],
    ] as const) {
      const next = makeSuccessEntry(turn, 'badCode()');
      next._functionCalls = [retry];
      entries.push(next);
      await manageContext(entries, entries.length - 1, config);
      if (turn < 7) expect(single.tombstone).toBeUndefined();
    }
    const log = buildActionLogWithPolicy(entries, config);
    expect(log).not.toContain('Retry this page.');
    expect(log).toContain('ledger.page succeeded on turn 7');
    expect(log).toContain('Saved receipt then failed.');
    expect(log).toContain('Unrelated code error.');
    expect(single.output).toBe('Retry this page.');
    expect(single.stateDelta).toContain(
      'Earlier statements may have saved progress'
    );
  });

  it('requires a successful retry of the same recorded call before pruning a failure', async () => {
    const config = {
      errorPruning: true,
      hindsightEvaluation: true,
      tombstoning: false,
      pruneRank: 2,
      rankPruneGraceTurns: 0,
      actionReplay: 'adaptive',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    } as const;
    const failed = makeErrorEntry(1, 'price lookup failed');
    failed._functionCalls = [
      {
        qualifiedName: 'shop.price',
        arguments: { sku: 'A' },
        error: 'timeout',
      },
    ];
    const entries = [failed];
    for (const [turn, sku] of [
      [2, 'B'],
      [3, 'A'],
    ] as const) {
      const next = makeSuccessEntry(turn, 'await shop.price(inputs.item)');
      next._functionCalls = [
        { qualifiedName: 'shop.price', arguments: { sku }, result: 42 },
      ];
      entries.push(next);
      await manageContext(entries, entries.length - 1, config);
      expect(entries).toContain(failed);
      if (turn === 2) {
        expect(failed.tombstone).toBeUndefined();
        expect(failed.tags).not.toContain('dead-end');
      }
    }
    expect(failed.tombstone).toContain(
      'Resolved price lookup failed in turn 3'
    );
  });

  it('should keep resolved errors as deterministic tombstones when errorPruning is enabled', async () => {
    const entries: ActionLogEntry[] = [
      makeErrorEntry(1),
      makeSuccessEntry(2, 'badCode()'),
    ];
    await manageContext(entries, 1, {
      errorPruning: true,
      hindsightEvaluation: false,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]!.turn).toBe(1);
    expect(entries[0]!.tombstone).toBe(
      '[TOMBSTONE]: Resolved TypeError: x is not a function in turn 2.'
    );
  });

  it('should NOT prune error entries when new entry is also an error', async () => {
    const entries: ActionLogEntry[] = [makeErrorEntry(1), makeErrorEntry(2)];
    await manageContext(entries, 1, {
      errorPruning: true,
      hindsightEvaluation: false,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    expect(entries).toHaveLength(2);
  });

  it('should keep low-rank successful entries during the grace window', async () => {
    const entries: ActionLogEntry[] = [
      makeSuccessEntry(1, 'const approach1 = "a"'),
      makeSuccessEntry(2, 'const approach2 = "b"'),
    ];
    await manageContext(entries, 1, {
      errorPruning: false,
      hindsightEvaluation: true,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]!.rank).toBe(1);
  });

  it('should prune superseded transform entries after the grace window expires', async () => {
    const entries: ActionLogEntry[] = [
      makeSuccessEntry(1, 'const approach1 = "a"'),
      makeSuccessEntry(2, 'const approach2 = "b"'),
    ];
    await manageContext(entries, 1, {
      errorPruning: false,
      hindsightEvaluation: true,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    entries.push(makeSuccessEntry(3, 'const approach3 = "c"'));
    await manageContext(entries, 2, {
      errorPruning: false,
      hindsightEvaluation: true,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]!.turn).toBe(2);
    expect(entries[1]!.turn).toBe(3);
  });

  it('should keep foundational entries above pruneRank', async () => {
    const entries: ActionLogEntry[] = [
      makeSuccessEntry(1, 'const data = [1,2,3]'),
      makeSuccessEntry(2, 'console.log(data.length)'),
    ];
    await manageContext(entries, 1, {
      errorPruning: false,
      hindsightEvaluation: true,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    // Turn 1 gets rank 5 (foundational) >= pruneRank 2 → kept
    expect(entries).toHaveLength(2);
  });

  it('should always keep the last entry even if low rank', async () => {
    const entries: ActionLogEntry[] = [makeSuccessEntry(1, 'const x = 1')];
    // Manually set a low rank
    entries[0]!.rank = 0;
    await manageContext(entries, 0, {
      errorPruning: false,
      hindsightEvaluation: true,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    // Last entry is never pruned
    expect(entries).toHaveLength(1);
  });

  it('should keep error entries with tombstone during error pruning', async () => {
    const entries: ActionLogEntry[] = [
      { ...makeErrorEntry(1), tombstone: '[TOMBSTONE]: Fixed it.' },
      makeSuccessEntry(2),
    ];
    await manageContext(entries, 1, {
      errorPruning: true,
      hindsightEvaluation: false,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    // Error with tombstone should be kept
    expect(entries).toHaveLength(2);
    expect(entries[0]!.tombstone).toBe('[TOMBSTONE]: Fixed it.');
  });

  it('should keep error entries with pending tombstone during error pruning', async () => {
    const pendingEntry = makeErrorEntry(1);
    pendingEntry._tombstonePromise = new Promise(() => {}); // never resolves
    const entries: ActionLogEntry[] = [pendingEntry, makeSuccessEntry(2)];
    await manageContext(entries, 1, {
      errorPruning: true,
      hindsightEvaluation: false,
      tombstoning: undefined,
      pruneRank: 2,
      rankPruneGraceTurns: 2,
      actionReplay: 'full',
      recentFullActions: 1,
      stateSummary: { enabled: false },
      stateInspection: { enabled: false },
      checkpoints: { enabled: false },
    });
    // Error with pending tombstone should be kept
    expect(entries).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// generateTombstoneAsync
// ---------------------------------------------------------------------------

describe('generateTombstoneAsync', () => {
  it('should call the internal summarizer and return the result', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content:
              'Tombstone: [TOMBSTONE]: Fixed TypeError. Avoid: bad call.',
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });
    const chatSpy = vi.spyOn(mockAi, 'chat');

    const result = await generateTombstoneAsync(
      mockAi,
      undefined,
      undefined,
      makeErrorEntry(1),
      makeSuccessEntry(2)
    );

    expect(result).toBe('[TOMBSTONE]: Fixed TypeError. Avoid: bad call.');
    expect(chatSpy).toHaveBeenCalledTimes(1);
  });

  it('should let request-level model options override tombstone defaults', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content: 'Tombstone: [TOMBSTONE]: Done.',
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });
    const chatSpy = vi.spyOn(mockAi, 'chat');

    await generateTombstoneAsync(
      mockAi,
      { model: 'summary-model', modelConfig: { temperature: 0.1 } },
      {
        model: 'request-model',
        modelConfig: { temperature: 0.3, maxTokens: 60 },
      },
      makeErrorEntry(1),
      makeSuccessEntry(2)
    );

    const chatReq = chatSpy.mock.calls[0]?.[0];
    expect(chatReq?.model).toBe('request-model');
    expect(chatReq?.modelConfig).toEqual({
      temperature: 0.3,
      maxTokens: 60,
    });
  });

  it('should forward abortSignal to the internal tombstone summarizer', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content: 'Tombstone: [TOMBSTONE]: Done.',
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });
    const chatSpy = vi.spyOn(mockAi, 'chat');
    const abortController = new AbortController();
    const logger = vi.fn();

    await generateTombstoneAsync(
      mockAi,
      undefined,
      { abortSignal: abortController.signal, debug: true, logger },
      makeErrorEntry(1),
      makeSuccessEntry(2)
    );

    const chatOptions = chatSpy.mock.calls[0]?.[1];
    expect(chatOptions?.abortSignal).toBeDefined();
    abortController.abort('stop');
    expect(chatOptions?.abortSignal?.aborted).toBe(true);
    expect(chatOptions?.debug).toBe(true);
  });

  it('should return fallback on error', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      shouldError: true,
      errorMessage: 'network error',
    });

    const result = await generateTombstoneAsync(
      mockAi,
      undefined,
      undefined,
      makeErrorEntry(1),
      makeSuccessEntry(2)
    );

    expect(result).toContain('[TOMBSTONE]');
    expect(result).toContain('Resolved');
  });
});

// ---------------------------------------------------------------------------
// deterministic action-output distillation
// ---------------------------------------------------------------------------

describe('distillStructuredActionOutput', () => {
  it('should distill test output while preserving failure details', () => {
    const summary = distillStructuredActionOutput(
      [
        '============================= test session starts =============================',
        'FAILED tests/auth.test.ts::rejects_bad_token - AssertionError: expected 401 got 200',
        'FAILED tests/user.test.ts::loads_profile - Error: timeout',
        '================ 94 passed, 2 failed, 1 skipped in 3.5s ================',
      ].join('\n')
    );

    expect(summary).toContain('[DISTILLED:test-output]');
    expect(summary).toContain('94 passed');
    expect(summary).toContain('2 failed');
    expect(summary).toContain('tests/auth.test.ts::rejects_bad_token');
    expect(summary).toContain('AssertionError');
  });

  it('should distill tracebacks to the error signature and useful frames', () => {
    const summary = distillStructuredActionOutput(
      [
        'Traceback (most recent call last):',
        '  File "src/app.py", line 10, in main',
        '  File "src/auth.py", line 42, in verify',
        'ValueError: invalid token',
      ].join('\n')
    );

    expect(summary).toContain('[DISTILLED:trace]');
    expect(summary).toContain('ValueError: invalid token');
    expect(summary).toContain('src/auth.py');
  });

  it('should distill diffs to changed files and line counts', () => {
    const summary = distillStructuredActionOutput(
      [
        'diff --git a/src/auth.ts b/src/auth.ts',
        '--- a/src/auth.ts',
        '+++ b/src/auth.ts',
        '@@ -1,3 +1,4 @@',
        '-const oldValue = 1;',
        '+const newValue = 2;',
        '+const extra = true;',
      ].join('\n')
    );

    expect(summary).toContain('[DISTILLED:diff]');
    expect(summary).toContain('src/auth.ts');
    expect(summary).toContain('+2/-1');
  });

  it('should distill large JSON arrays to shape and preview', () => {
    const rows = Array.from({ length: 8 }, (_, index) => ({
      id: index + 1,
      name: `user-${index + 1}`,
      active: index % 2 === 0,
    }));
    const summary = distillStructuredActionOutput(JSON.stringify(rows));

    expect(summary).toContain('[DISTILLED:json]');
    expect(summary).toContain('array(8)');
    expect(summary).toContain('id, name, active');
  });

  it('should not summarize unknown free-form output', () => {
    expect(
      distillStructuredActionOutput('ordinary short note')
    ).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// buildActionLog
// ---------------------------------------------------------------------------

describe('buildActionLog', () => {
  it('should return empty string for no entries', () => {
    expect(buildActionLog([])).toBe('');
  });

  it('should render normal entries with code blocks', () => {
    const entries = [makeSuccessEntry(1, 'var x = 1', 'ok')];
    const log = buildActionLog(entries);
    expect(log).toContain('```javascript');
    expect(log).toContain('var x = 1');
    expect(log).toContain('Result:\nok');
  });

  it('should render tombstoned entries as compact one-liners', () => {
    const entries = [
      { ...makeErrorEntry(1), tombstone: '[TOMBSTONE]: Fixed it.' },
    ];
    const log = buildActionLog(entries);
    expect(log).toContain('[TOMBSTONE]: Fixed it.');
    expect(log).not.toContain('```javascript');
  });

  it('should mix tombstoned and normal entries', () => {
    const entries = [
      { ...makeErrorEntry(1), tombstone: '[TOMBSTONE]: Fixed it.' },
      makeSuccessEntry(2, 'var y = 2', '2'),
    ];
    const log = buildActionLog(entries);
    expect(log).toContain('[TOMBSTONE]');
    expect(log).toContain('```javascript');
    expect(log).toContain('var y = 2');
  });

  it('should replace checkpointed successful turns with a checkpoint block', () => {
    const entries = [
      makeSuccessEntry(1, 'const draft = "v1"', 'draft ready'),
      makeSuccessEntry(2, 'const finalDraft = "v2"', 'final ready'),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'adaptive',
      recentFullActions: 1,
      checkpointSummary: [
        'Objective: refine the draft',
        'Current state and artifacts: draft, finalDraft',
      ].join('\n'),
      checkpointTurns: [1],
    });
    expect(log).toContain('Checkpoint Summary:');
    expect(log).toContain('Objective: refine the draft');
    expect(log).not.toContain('const draft = "v1"');
    expect(log).toContain('const finalDraft = "v2"');
  });

  it('should keep referenced prior steps fully rendered in adaptive mode', () => {
    const entries = [
      makeSuccessEntry(1, 'const data = [1,2,3]', 'data ready'),
      makeSuccessEntry(2, 'const length = data.length', '3'),
      makeSuccessEntry(3, 'final(length)', '(no output)'),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'adaptive',
      recentFullActions: 1,
    });
    expect(log).toContain('const data = [1,2,3]');
    expect(log).toContain('const length = data.length');
  });

  it('should not hide adaptive full-replay entries even when checkpoint turns include them', () => {
    const entries = [
      makeSuccessEntry(1, 'const data = [1,2,3]', 'data ready'),
      makeSuccessEntry(2, 'const length = data.length', '3'),
      makeSuccessEntry(3, 'final(length)', '(no output)'),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'adaptive',
      recentFullActions: 1,
      checkpointSummary:
        'Objective: use prior data\nCurrent state and artifacts: data, length',
      checkpointTurns: [1, 2],
    });

    expect(log).toContain('const data = [1,2,3]');
    expect(log).toContain('const length = data.length');
    expect(log).toContain('Checkpoint Summary:');
  });

  it('should keep full replay before checkpoint activation in checkpointed mode', () => {
    const entries = [
      makeSuccessEntry(1, 'const draft = "v1"', 'draft ready'),
      makeSuccessEntry(2, 'const finalDraft = "v2"', 'final ready'),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'checkpointed',
      recentFullActions: 1,
    });

    expect(log).toContain('const draft = "v1"');
    expect(log).toContain('const finalDraft = "v2"');
    expect(log).not.toContain('Checkpoint Summary:');
  });

  it('should distill structured output when checkpointed replay is under pressure hygiene', () => {
    const entries = [
      makeSuccessEntry(
        1,
        'const testOutput = await runTests()',
        [
          'FAILED tests/auth.test.ts::rejects_bad_token - AssertionError: expected 401 got 200',
          ...Array.from(
            { length: 30 },
            (_, index) => `verbose passing test log line ${index}`
          ),
          '================ 94 passed, 1 failed in 3.5s ================',
        ].join('\n')
      ),
      makeSuccessEntry(2, 'console.log("next")', 'next'),
    ];
    const parts = buildActionLogParts(entries, {
      actionReplay: 'checkpointed',
      recentFullActions: 1,
      hygieneMode: 'pressure',
    });

    expect(parts.history).toContain('const testOutput = await runTests()');
    expect(parts.history).toContain('[DISTILLED:test-output]');
    expect(parts.history).toContain('tests/auth.test.ts::rejects_bad_token');
    expect(parts.history).not.toContain('================ 94 passed');
    expect(parts.compactions).toEqual([
      expect.objectContaining({
        turn: 1,
        mode: 'distill',
        reason: 'structured_output',
      }),
    ]);
  });

  it('should compact superseded successful turns without mutating raw output', () => {
    const entries = [
      makeEntry({
        turn: 1,
        code: 'const rows = await db.search({ query: "old" })',
        output: Array.from(
          { length: 20 },
          (_, index) => `ordinary result line ${index} that is no longer needed`
        ).join('\n'),
        tags: ['superseded'],
      }),
      makeSuccessEntry(2, 'console.log("next")', 'next'),
    ];
    const parts = buildActionLogParts(entries, {
      actionReplay: 'minimal',
      recentFullActions: 1,
      hygieneMode: 'proactive',
    });

    expect(parts.history).toContain('[COMPACT:superseded]');
    expect(parts.history).not.toContain('```javascript\nconst rows');
    expect(entries[0]?.output).toContain('ordinary result line 0');
    expect(parts.compactions[0]).toMatchObject({
      turn: 1,
      mode: 'compact',
      reason: 'superseded',
    });
  });

  it('should keep full replay for full policy even when hygiene is requested', () => {
    const entries = [
      makeSuccessEntry(
        1,
        'const output = await runTests()',
        '================ 94 passed in 3.5s ================'
      ),
    ];
    const parts = buildActionLogParts(entries, {
      actionReplay: 'full',
      recentFullActions: 0,
      hygieneMode: 'aggressive',
    });

    expect(parts.history).toContain('```javascript');
    expect(parts.history).toContain('================ 94 passed');
    expect(parts.compactions).toEqual([]);
  });

  it('should keep unresolved errors fully rendered under hygiene', () => {
    const entries = [
      makeEntry({
        turn: 1,
        code: 'await db.search({ bad: true })',
        output: 'TypeError: invalid query\n    at db.ts:10:2',
        tags: ['error'],
      }),
      makeSuccessEntry(2, 'console.log("next")', 'next'),
    ];
    const parts = buildActionLogParts(entries, {
      actionReplay: 'minimal',
      recentFullActions: 1,
      hygieneMode: 'aggressive',
    });

    expect(parts.history).toContain('await db.search({ bad: true })');
    expect(parts.history).toContain('TypeError: invalid query');
    expect(parts.compactions).toEqual([]);
  });

  it('should omit checkpoint-covered compacted turns from replay history', () => {
    const entries = [
      makeSuccessEntry(
        1,
        'const testOutput = await runTests()',
        '================ 94 passed in 3.5s ================'
      ),
      makeSuccessEntry(2, 'console.log("next")', 'next'),
    ];
    const parts = buildActionLogParts(entries, {
      actionReplay: 'checkpointed',
      recentFullActions: 1,
      checkpointSummary: 'Objective: tests passed',
      checkpointTurns: [1],
      hygieneMode: 'pressure',
    });

    expect(parts.history).not.toContain('const testOutput');
    expect(parts.history).toContain('console.log("next")');
    expect(parts.compactions).toEqual([]);
  });

  it('should replace older successful history with a checkpoint summary in checkpointed mode', () => {
    const entries = [
      makeSuccessEntry(1, 'const draft = "v1"', 'draft ready'),
      makeSuccessEntry(2, 'const finalDraft = "v2"', 'final ready'),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'checkpointed',
      recentFullActions: 1,
      checkpointSummary: [
        'Objective: refine the draft',
        'Current state and artifacts: draft, finalDraft',
        'Exact callables and formats: none',
        'Evidence: draft ready',
        'User constraints and preferences: none',
        'Failures to avoid: none',
        'Next step: finalize answer',
      ].join('\n'),
      checkpointTurns: [1],
    });

    expect(log).toContain('Checkpoint Summary:');
    expect(log).toContain('Objective: refine the draft');
    expect(log).not.toContain('const draft = "v1"');
    expect(log).toContain('const finalDraft = "v2"');
  });

  it('should keep unresolved errors fully rendered in checkpointed mode', () => {
    const entries = [
      makeEntry({
        turn: 1,
        code: 'db.search({ query: "widgets" })',
        output: 'TypeError: bad query',
        tags: ['error'],
      }),
      makeSuccessEntry(2, 'const finalDraft = "v2"', 'final ready'),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'checkpointed',
      recentFullActions: 1,
      checkpointSummary: [
        'Objective: refine the draft',
        'Current state and artifacts: finalDraft',
        'Exact callables and formats: none',
        'Evidence: final ready',
        'User constraints and preferences: none',
        'Failures to avoid: db.search({ query: "widgets" })',
        'Next step: finalize answer',
      ].join('\n'),
      checkpointTurns: [2],
    });

    expect(log).toContain('db.search({ query: "widgets" })');
    expect(log).toContain('TypeError: bad query');
  });

  it('should not include live runtime state in action log (now a separate field)', () => {
    const entries = [makeSuccessEntry(1, 'const total = 5', '5')];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'minimal',
      recentFullActions: 0,
      checkpointSummary:
        'Objective: inspect totals\nCurrent state and artifacts: total',
      checkpointTurns: [1],
    });
    expect(log).not.toContain('Live Runtime State:');
    expect(log).toContain('Checkpoint Summary:');
  });

  it('should render compact summaries for omitted successful turns in minimal mode', () => {
    const entries = [
      makeSuccessEntry(
        1,
        'console.log(rows.slice(0, 2))',
        '[{"id":1},{"id":2}]'
      ),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'minimal',
      recentFullActions: 0,
    });

    expect(log).toContain('[SUMMARY]: Explore step.');
    expect(log).toContain('Result: [{"id":1},{"id":2}]');
    expect(log).not.toContain('```javascript');
  });

  it('should mix tombstones with summarized successful turns', () => {
    const entries = [
      { ...makeErrorEntry(1), tombstone: '[TOMBSTONE]: Fixed it.' },
      makeSuccessEntry(2, 'console.log(summary)', 'north up 12%'),
    ];
    const log = buildActionLogWithPolicy(entries, {
      actionReplay: 'minimal',
      recentFullActions: 0,
    });

    expect(log).toContain('[TOMBSTONE]: Fixed it.');
    expect(log).toContain('[SUMMARY]: Explore step.');
    expect(log).toContain('north up 12%');
    expect(log).not.toContain('```javascript');
  });

  it('should report replay-history chars matching rendered log (state is now separate)', () => {
    const entries = [
      makeSuccessEntry(1, 'const total = 5', '5'),
      makeSuccessEntry(2, 'console.log(total)', '5'),
    ];
    const replayPlan = buildActionLogReplayPlan(entries, {
      actionReplay: 'adaptive',
      recentFullActions: 1,
    });
    const renderedLog = buildActionLogWithPolicy(entries, {
      actionReplay: 'adaptive',
      recentFullActions: 1,
    });

    expect(replayPlan.historyChars).toBe(replayPlan.historyText.length);
    // With stateSummary removed from actionLog, rendered log should match history chars
    expect(renderedLog).toBe(replayPlan.historyText);
  });
});

describe('buildActionEvidenceSummary', () => {
  it('should prefer checkpoint summaries over raw historical code', () => {
    const entries = [
      makeSuccessEntry(1, 'const draft = "v1"', 'draft ready'),
      makeErrorEntry(2, 'ReferenceError: draft2 is not defined'),
    ];
    const summary = buildActionEvidenceSummary(entries, {
      stateSummary: 'draft: string = "v1"',
      checkpointSummary:
        'Objective: draft answer\nCurrent state and artifacts: draft',
      checkpointTurns: [1],
    });
    expect(summary).toContain('Evidence summary');
    expect(summary).toContain('Checkpoint summary');
    expect(summary).toContain('draft: string = "v1"');
    expect(summary).not.toContain('```javascript');
    expect(summary).not.toContain('const draft = "v1"');
  });
});

// ---------------------------------------------------------------------------
// splitCheckpointEntries
// ---------------------------------------------------------------------------

describe('splitCheckpointEntries', () => {
  it('should put the last N non-error entries into working and the rest into trajectory', () => {
    const entries = [
      makeSuccessEntry(1, 'const a = 1', '1'),
      makeSuccessEntry(2, 'const b = 2', '2'),
      makeSuccessEntry(3, 'const c = 3', '3'),
    ];
    const { working, trajectory } = splitCheckpointEntries(entries);
    expect(working.map((e) => e.turn)).toEqual([2, 3]);
    expect(trajectory.map((e) => e.turn)).toEqual([1]);
  });

  it('should put all entries in working when count <= WORKING_STATE_ENTRY_COUNT', () => {
    const entries = [
      makeSuccessEntry(1, 'const a = 1', '1'),
      makeSuccessEntry(2, 'const b = 2', '2'),
    ];
    const { working, trajectory } = splitCheckpointEntries(entries);
    expect(working.map((e) => e.turn)).toEqual([1, 2]);
    expect(trajectory).toHaveLength(0);
  });

  it('should skip error entries when selecting working state', () => {
    const entries = [
      makeSuccessEntry(1, 'const a = 1', '1'),
      makeSuccessEntry(2, 'const b = 2', '2'),
      makeErrorEntry(3, 'TypeError: oops'),
      makeSuccessEntry(4, 'const c = 3', '3'),
    ];
    const { working, trajectory } = splitCheckpointEntries(entries);
    // Working = turns 2 and 4 (skipping error turn 3)
    expect(working.map((e) => e.turn)).toEqual([2, 4]);
    // Trajectory = turn 1; error turn 3 is excluded from working but kept in trajectory
    expect(trajectory.map((e) => e.turn)).toEqual([1, 3]);
  });

  it('should skip tombstoned entries when selecting working state', () => {
    const entries = [
      makeSuccessEntry(1, 'const a = 1', '1'),
      makeEntry({
        turn: 2,
        code: 'bad()',
        output: 'err',
        tags: ['error'],
        tombstone: '[TOMBSTONE]: fixed',
      }),
      makeSuccessEntry(3, 'const c = 3', '3'),
    ];
    const { working, trajectory } = splitCheckpointEntries(entries);
    // Tombstoned entry excluded from working state
    expect(working.map((e) => e.turn)).toEqual([1, 3]);
    expect(trajectory.map((e) => e.turn)).toEqual([2]);
  });

  it('should return empty working and trajectory for empty input', () => {
    const { working, trajectory } = splitCheckpointEntries([]);
    expect(working).toHaveLength(0);
    expect(trajectory).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// extractWorkingCodeState
// ---------------------------------------------------------------------------

describe('extractWorkingCodeState', () => {
  it('should return empty string for no entries', () => {
    expect(extractWorkingCodeState([])).toBe('');
  });

  it('should start with the section header', () => {
    const result = extractWorkingCodeState([
      makeSuccessEntry(1, 'const x = 1', '1'),
    ]);
    expect(result).toMatch(/^=== Working Code State \(verbatim\) ===/);
  });

  it('should NOT include turn number prefixes', () => {
    const result = extractWorkingCodeState([
      makeSuccessEntry(1, 'const a = 1', '1'),
      makeSuccessEntry(2, 'const b = 2', '2'),
    ]);
    expect(result).not.toMatch(/Turn \d+:/);
  });

  it('should start each entry block with "Code:"', () => {
    const result = extractWorkingCodeState([
      makeSuccessEntry(1, 'const x = fetch()', 'ok'),
      makeSuccessEntry(2, 'const y = parse(x)', 'parsed'),
    ]);
    const codeMatches = [...result.matchAll(/^Code:/gm)];
    expect(codeMatches).toHaveLength(2);
  });

  it('should preserve full code verbatim', () => {
    const code =
      'const result = items\n  .filter(x => x.active)\n  .map(x => x.id)';
    const result = extractWorkingCodeState([makeSuccessEntry(1, code, '[]')]);
    expect(result).toContain(code);
  });

  it('should include Produced, Direct callables, State delta, and Output fields', () => {
    const result = extractWorkingCodeState([
      makeSuccessEntry(1, 'const x = 1', 'output here'),
    ]);
    expect(result).toContain('Produced:');
    expect(result).toContain('Direct callables:');
    expect(result).toContain('State delta:');
    expect(result).toContain('Output: output here');
  });

  it('should truncate code at 2000 chars and append truncation marker', () => {
    const longCode = 'x'.repeat(2100);
    const result = extractWorkingCodeState([
      makeSuccessEntry(1, longCode, 'ok'),
    ]);
    expect(result).toContain('// ... (truncated)');
    // Should not contain the full code
    expect(result).not.toContain('x'.repeat(2001));
  });

  it('should separate multiple entries with a blank line', () => {
    const result = extractWorkingCodeState([
      makeSuccessEntry(1, 'const a = 1', '1'),
      makeSuccessEntry(2, 'const b = 2', '2'),
    ]);
    // Two Code: blocks separated by blank line
    expect(result).toContain('Output: 1\n\nCode:');
  });
});

// ---------------------------------------------------------------------------
// serializeTrajectoryEntries
// ---------------------------------------------------------------------------

describe('serializeTrajectoryEntries', () => {
  it('should return empty string for no entries', () => {
    expect(serializeTrajectoryEntries([])).toBe('');
  });

  it('should include Turn, Step kind, Direct callables, and Code excerpt fields', () => {
    const result = serializeTrajectoryEntries([
      makeSuccessEntry(1, 'const x = db.query()', 'rows'),
    ]);
    expect(result).toContain('Turn: 1');
    expect(result).toContain('Step kind:');
    expect(result).toContain('Direct callables:');
    expect(result).toContain('Code excerpt:');
  });

  it('should use tombstone text for tombstoned entries instead of full fields', () => {
    const entry = makeEntry({
      turn: 1,
      code: 'bad()',
      output: 'TypeError: bad is not a function',
      tags: ['error'],
      tombstone: '[TOMBSTONE]: fixed by using good() instead',
    });
    const result = serializeTrajectoryEntries([entry]);
    expect(result).toContain('[TOMBSTONE]: fixed by using good() instead');
    expect(result).not.toContain('Code excerpt:');
  });

  it('should truncate code excerpts more aggressively than working state', () => {
    const longCode = 'a'.repeat(500);
    const result = serializeTrajectoryEntries([
      makeSuccessEntry(1, longCode, 'ok'),
    ]);
    // Trajectory cap is 180 chars
    expect(result).toContain('...');
    expect(result).not.toContain('a'.repeat(200));
  });

  it('should show failure cues for error entries', () => {
    const result = serializeTrajectoryEntries([
      makeErrorEntry(1, 'ReferenceError: x is not defined'),
    ]);
    expect(result).toContain('Failure cues:');
    expect(result).toContain('ReferenceError: x is not defined');
  });

  it('should show "none" for failure cues on success entries', () => {
    const result = serializeTrajectoryEntries([
      makeSuccessEntry(1, 'const x = 1', '1'),
    ]);
    expect(result).toContain('Failure cues: none');
  });

  it('should separate multiple entries with a blank line', () => {
    const result = serializeTrajectoryEntries([
      makeSuccessEntry(1, 'const a = 1', '1'),
      makeSuccessEntry(2, 'const b = 2', '2'),
    ]);
    expect(result).toContain('Turn: 1');
    expect(result).toContain('Turn: 2');
    // Separated by blank line
    expect(result).toMatch(/Turn: 1[\s\S]+?\n\nTurn: 2/);
  });
});

describe('checkpoint deterministic facts', () => {
  it('keeps tool instructions as evidence even when a summarizer calls them user constraints', () => {
    const entries = [
      makeSuccessEntry(
        1,
        'const path = await db.lookup()',
        'user must archive id blue-binders'
      ),
      makeSuccessEntry(2, 'console.log("next")', 'next'),
    ];
    const summary = mergeCheckpointSummaryWithDeterministicFacts(
      'User constraints and preferences: must archive id blue-binders',
      entries
    );
    expect(summary).toMatch(/^User constraints and preferences: none$/m);
    expect(summary).toMatch(/^Evidence: .*id blue-binders/m);
  });

  it('should merge deterministic facts into weak checkpoint summaries', () => {
    const result = mergeCheckpointSummaryWithDeterministicFacts(
      [
        'Objective: weak summary',
        'Current state and artifacts: none',
        'Exact callables and formats: none',
        'Evidence: none',
        'User constraints and preferences: none',
        'Failures to avoid: none',
        'Next step: continue',
      ].join('\n'),
      [
        makeEntry({
          turn: 1,
          code: 'const rows = await db.search({ query: "widgets" })',
          output: '[{"id":1}]',
          tags: [],
          _functionCalls: [
            {
              qualifiedName: 'db.search',
              name: 'search',
              arguments: { query: 'widgets' },
            },
          ],
        }),
        makeErrorEntry(2, 'TypeError: invalid query format'),
      ]
    );

    expect(result).toContain('Exact callables and formats:');
    expect(result).toContain('db.search');
    expect(result).toContain('Current state and artifacts:');
    expect(result).toContain('Updated live runtime values: rows');
    expect(result).toContain('Failures to avoid:');
    expect(result).toContain('TypeError: invalid query format');
  });

  it('should detect checkpointed values superseded by recent replay', () => {
    const checkpointEntries = [
      makeSuccessEntry(1, 'const rows = await db.search({ query: "old" })'),
    ];
    const allEntries = [
      ...checkpointEntries,
      makeSuccessEntry(2, 'const note = "middle"'),
      makeSuccessEntry(3, 'const rows = await db.search({ query: "new" })'),
    ];

    expect(
      buildCheckpointSupersessionNotes(checkpointEntries, allEntries)
    ).toEqual([
      'rows from checkpoint turn 1 was overwritten by turn 3; prefer liveRuntimeState and recent full replay for rows.',
    ]);
  });

  it('restores tool names without retry evidence or stale dependencies', () => {
    const call = {
      qualifiedName: 'db.read',
      arguments: { key: 'private-key' },
      result: 'private-result',
    };
    const saved = serializeAgentStateActionLogEntries([
      makeEntry({
        turn: 1,
        code: 'var page = await db.read(key); if (false) db.write(page)',
        producedVars: ['stale'],
        _functionCalls: [call, call],
      }),
    ]);
    expect(saved[0]?.recordedCallNames).toEqual(['db.read']);
    expect(JSON.stringify(saved)).not.toContain('private-');
    const entries = deserializeAgentStateActionLogEntries(saved);
    expect(entries[0]?._functionCalls).toEqual([{ qualifiedName: 'db.read' }]);
    const origins = buildRuntimeStateProvenance(entries);
    expect(origins.has('stale')).toBe(false);
    expect(origins.get('page')?.createdTurn).toBe(1);
    expect(getQualifiedCallableUsages(entries[0]!)).toEqual(['db.read']);
  });

  it('should keep internal metadata out of serialized agent state entries', () => {
    const [serialized] = serializeAgentStateActionLogEntries([
      makeEntry({
        turn: 1,
        code: 'const rows = await db.search({ query: "widgets" })',
        output: '[{"id":1}]',
        tags: [],
        _functionCalls: [{ qualifiedName: 'db.search', name: 'search' }],
        _durableReads: ['query'],
        _durableWrites: ['rows'],
        _failureHazards: ['do not use bad query format'],
      }),
    ]) as Array<Record<string, unknown>>;

    expect(serialized).not.toHaveProperty('_functionCalls');
    expect(serialized).not.toHaveProperty('_durableReads');
    expect(serialized).not.toHaveProperty('_durableWrites');
    expect(serialized).not.toHaveProperty('_failureHazards');
  });
});

// ---------------------------------------------------------------------------
// generateCheckpointSummaryAsync
// ---------------------------------------------------------------------------

describe('generateCheckpointSummaryAsync', () => {
  it('should use LLM for trajectory and preserve working state verbatim', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content: [
              'Objective: explore data',
              'Current state and artifacts: filtered, report',
              'Exact callables and formats: db.query("SELECT *")',
              'Evidence: query returned 5 rows',
              'User constraints and preferences: none',
              'Failures to avoid: none',
              'Next step: transform data',
            ].join('\n'),
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });
    const chatSpy = vi.spyOn(mockAi, 'chat');

    // 3 entries: first goes to trajectory, last 2 go to working state
    const result = await generateCheckpointSummaryAsync(
      mockAi,
      undefined,
      undefined,
      [
        makeSuccessEntry(1, 'const data = db.query("SELECT *")', '5 rows'),
        makeSuccessEntry(
          2,
          'const filtered = data.filter(x => x.active)',
          '3 rows'
        ),
        makeSuccessEntry(
          3,
          'const report = buildReport(filtered)',
          'report ready'
        ),
      ]
    );

    // Working state should preserve verbatim code from turns 2 and 3
    expect(result).toContain('=== Working Code State (verbatim) ===');
    expect(result).toContain('const filtered = data.filter(x => x.active)');
    expect(result).toContain('const report = buildReport(filtered)');
    // Trajectory should be LLM-summarized
    expect(result).toContain('Objective: explore data');
    // LLM should have been called for the trajectory (turn 1)
    expect(chatSpy).toHaveBeenCalledTimes(1);
  });

  it('should not call LLM when all entries fit in working state', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content: 'Objective: test',
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });
    const chatSpy = vi.spyOn(mockAi, 'chat');

    const result = await generateCheckpointSummaryAsync(
      mockAi,
      undefined,
      undefined,
      [makeSuccessEntry(1, 'const draft = "v1"', 'draft ready')]
    );

    // Only 1 entry → all in working state, no trajectory → no LLM call
    expect(chatSpy).not.toHaveBeenCalled();
    expect(result).toContain('=== Working Code State (verbatim) ===');
    expect(result).toContain('const draft = "v1"');
  });

  it('should let request-level model options override checkpoint defaults', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content:
              'Objective: verify draft\nCurrent state and artifacts: none\nExact callables and formats: none\nEvidence: done\nUser constraints and preferences: none\nFailures to avoid: none\nNext step: finalize',
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });
    const chatSpy = vi.spyOn(mockAi, 'chat');

    // Need 3+ entries so at least 1 goes to trajectory and triggers LLM
    await generateCheckpointSummaryAsync(
      mockAi,
      { model: 'summary-model', modelConfig: { temperature: 0.1 } },
      {
        model: 'request-model',
        modelConfig: { temperature: 0.4, maxTokens: 180 },
      },
      [
        makeSuccessEntry(1, 'const a = 1', '1'),
        makeSuccessEntry(2, 'const b = 2', '2'),
        makeSuccessEntry(3, 'const c = 3', '3'),
      ]
    );

    const chatReq = chatSpy.mock.calls[0]?.[0];
    expect(chatReq?.model).toBe('request-model');
    expect(chatReq?.modelConfig).toEqual({
      temperature: 0.4,
      maxTokens: 180,
    });
  });

  it('should forward abortSignal to the internal checkpoint summarizer', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content:
              'Objective: verify\nCurrent state and artifacts: none\nExact callables and formats: none\nEvidence: done\nUser constraints and preferences: none\nFailures to avoid: none\nNext step: finalize',
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });
    const chatSpy = vi.spyOn(mockAi, 'chat');
    const abortController = new AbortController();
    const logger = vi.fn();

    // Need 3+ entries to trigger LLM
    await generateCheckpointSummaryAsync(
      mockAi,
      undefined,
      { abortSignal: abortController.signal, debug: true, logger },
      [
        makeSuccessEntry(1, 'const a = 1', '1'),
        makeSuccessEntry(2, 'const b = 2', '2'),
        makeSuccessEntry(3, 'const c = 3', '3'),
      ]
    );

    const chatOptions = chatSpy.mock.calls[0]?.[1];
    expect(chatOptions?.abortSignal).toBeDefined();
    abortController.abort('stop');
    expect(chatOptions?.abortSignal?.aborted).toBe(true);
    expect(chatOptions?.debug).toBe(true);
  });

  it('should return a deterministic fallback on LLM error', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      shouldError: true,
      errorMessage: 'network error',
    });

    const result = await generateCheckpointSummaryAsync(
      mockAi,
      undefined,
      undefined,
      [
        makeSuccessEntry(1, 'const data = fetch()', 'fetched'),
        makeSuccessEntry(2, 'const parsed = parse(data)', 'parsed ok'),
        makeSuccessEntry(3, 'const draft = "v1"', 'draft ready'),
      ]
    );

    // Working state (verbatim) should still be present
    expect(result).toContain('=== Working Code State (verbatim) ===');
    expect(result).toContain('const parsed = parse(data)');
    expect(result).toContain('const draft = "v1"');
    // Trajectory fallback should also be present
    expect(result).toContain('Objective:');
    expect(result).toContain('Failures to avoid:');
  });

  it('should skip error entries when selecting working state', async () => {
    const mockAi = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: {
        results: [
          {
            index: 0,
            content:
              'Objective: debug\nCurrent state and artifacts: none\nExact callables and formats: none\nEvidence: error resolved\nUser constraints and preferences: none\nFailures to avoid: bad syntax\nNext step: continue',
            finishReason: 'stop',
          },
        ],
        modelUsage: makeModelUsage(),
      },
    });

    const result = await generateCheckpointSummaryAsync(
      mockAi,
      undefined,
      undefined,
      [
        makeSuccessEntry(1, 'const a = setup()', 'ready'),
        makeSuccessEntry(2, 'const b = process(a)', 'processed'),
        makeErrorEntry(3, 'SyntaxError: unexpected token'),
        makeSuccessEntry(4, 'const c = fixedProcess(a)', 'fixed and processed'),
      ]
    );

    // Working state should have turns 2 and 4 (skipping error turn 3)
    expect(result).toContain('const b = process(a)');
    expect(result).toContain('const c = fixedProcess(a)');
    // Error should not be in the verbatim working state, but should remain as a trajectory hazard.
    const workingState = result.split('\n\nObjective:')[0] ?? result;
    expect(workingState).not.toContain('SyntaxError: unexpected token');
    expect(result).toContain('SyntaxError: unexpected token');
  });
});

// ---------------------------------------------------------------------------
// buildInspectRuntimeCode
// ---------------------------------------------------------------------------

describe('buildInspectRuntimeCode', () => {
  it('should return executable JavaScript code', () => {
    const code = buildInspectRuntimeCode(['llmQuery', 'final']);
    expect(code).toContain('globalThis');
    expect(code).toContain("'llmQuery'");
    expect(code).toContain("'final'");
    expect(code).toContain('Object.getOwnPropertyDescriptor(globalThis, name)');
    expect(code).toContain('JSON.stringify({ version: 1, entries })');
  });

  it('should be a self-executing function', () => {
    const code = buildInspectRuntimeCode([]);
    expect(code.trim().startsWith('(() =>')).toBe(true);
    expect(code.trim().endsWith(')()')).toBe(true);
  });

  it('should include baseline globals in the skip list', () => {
    const code = buildInspectRuntimeCode(['llmQuery'], ['setImmediate']);
    expect(code).toContain("'llmQuery'");
    expect(code).toContain("'setImmediate'");
  });
});

describe('buildInspectRuntimeBaselineCode', () => {
  it('should collect baseline globals from globalThis', () => {
    const code = buildInspectRuntimeBaselineCode();
    expect(code).toContain('Object.getOwnPropertyNames(globalThis)');
    expect(code.trim().startsWith('(() =>')).toBe(true);
  });
});

it('compacts older paused observations and replays the newest result intact', () => {
  const oldest = makeEntry({
    turn: 1,
    code: 'var chosen = await inventory.read(); await inventory.unexecuted();',
    output: `earliest evidence ${'old '.repeat(600)} hidden-middle ${'old '.repeat(600)}
Initialized binding: chosen`,
    tags: ['paused'],
    _functionCalls: [{ qualifiedName: 'inventory.read' }],
  });
  const recent = makeEntry({
    turn: 2,
    output: `fresh start ${'fresh '.repeat(600)} required-middle ${'fresh '.repeat(600)} fresh end`,
    tags: ['paused'],
  });
  const error = makeEntry({
    turn: 3,
    output: `[ERROR] ${'failure '.repeat(400)} exact repair instruction`,
    tags: ['paused', 'error'],
  });
  const policy = {
    actionReplay: 'checkpointed',
    compactOlderObservations: true,
    recentFullActions: 3,
  } as const;

  const next = buildActionLogReplayPlan([oldest, recent], policy);
  expect(next.historyText).toContain(recent.output);
  expect(next.historyText).toContain('inventory.read');
  expect(next.historyText).toContain('Initialized binding: chosen');
  expect(next.historyText).not.toContain('hidden-middle');
  expect(next.historyText).not.toContain('inventory.unexecuted');
  expect(next.compactions).toEqual([
    expect.objectContaining({ turn: 1, reason: 'older_observation' }),
  ]);
  expect(oldest.output).toContain('hidden-middle');
  expect(
    buildActionLogWithPolicy(
      [oldest, recent, error, makeEntry({ turn: 4 })],
      policy
    )
  ).toContain(error.output);
  expect(
    buildActionLogWithPolicy([oldest, recent], { actionReplay: 'full' })
  ).toContain(oldest.output);
});

it('preserves the recovery tail within the working output budget', () => {
  const output = JSON.stringify({
    page: { items: ['a'.repeat(20000)], nextCursor: 'page-9842' },
    notice: 'Read another page',
  });
  const show = (value: string) =>
    extractWorkingCodeState([
      makeSuccessEntry(1, 'const page = await search()', value),
    ]).split('Output: ')[1]!;
  const first = show(output);
  for (const preview of [first, show('x'.repeat(20000) + first)]) {
    expect(preview.length).toBeLessThanOrEqual(800);
    expect(preview).toContain('omitted');
    expect(preview).toContain('page-9842');
    expect(preview).toContain('Read another page');
  }
  expect(show('ok')).toBe('ok');
});

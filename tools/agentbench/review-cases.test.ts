import { expect, it } from 'vitest';
import { parseDrafts, reviewCases, reviewJobs } from './review-cases.js';

const row = {
  runId: '0/1/data',
  i: 0,
  pages: 1,
  policy: 'data',
  answer: true,
  expected: true,
  validWorld: true,
  reads: 1,
  writes: 1,
  invalid: 0,
  accepted: true,
  verified: true,
};

it('matches each fixture seed and covers each experiment once', () => {
  const ids = reviewJobs.map(({ i, pages, policy }) =>
    [i, pages, policy].join('/')
  );
  expect(new Set(ids).size).toBe(68);
  expect(ids.length).toBe(68);
  for (const [i, [, expected]] of reviewCases.entries()) {
    expect(expected).toBe((301 + i) % 2 === 1);
    expect(ids).toContain(`${i}/1/data`);
  }
});

it('keeps wrong answers and incomplete work separate', () => {
  const wrong = { ...row, answer: false };
  const incomplete = { ...row, validWorld: false, invalid: 1 };
  for (const draft of [wrong, incomplete])
    expect(parseDrafts(JSON.stringify(draft))).toEqual([draft]);
});

it('rejects repeated jobs before issuing a request', () => {
  const line = JSON.stringify(row);
  expect(() => parseDrafts(`${line}\n${line}`)).toThrow();
});

it.each([
  { runId: '0/20/data' },
  { expected: false },
  { answer: 'true' },
  { verified: false },
  { error: 'timeout' },
  { writes: 2 },
  { reads: 0 },
  { invalid: 1 },
  { accepted: false },
  { i: 24, pages: 20, runId: '24/20/data' },
])('rejects mismatched evidence %j', (changes) => {
  expect(() => parseDrafts(JSON.stringify({ ...row, ...changes }))).toThrow();
});

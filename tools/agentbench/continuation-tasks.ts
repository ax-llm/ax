import { createHash } from 'node:crypto';
import { f, fn } from '../../src/ax/index.js';

export type ContinuationTask = 'stock' | 'readings';

// Only this fixture knows which errors happen before the cursor is consumed.
// Keep that knowledge in the handler and out of the agent's retry policy.
class TemporaryReadError extends Error {}

// Only the cursor returned by the previous successful read is accepted.
// A bad or premature write still returns a notice, so scoring the answer
// alone would give a false positive.
export function continuationFixture(
  family: ContinuationTask,
  seed: number,
  notice: string,
  policy: 'inspect' | 'data',
  recovery?: { interruptions: 1 | 2; hostRetry: boolean }
) {
  const stock = family === 'stock';
  if (stock && recovery) throw new Error('Recovery requires the readings task');
  const interruptAt = stock
    ? []
    : recovery?.interruptions === 2
      ? [7, 11]
      : [7];
  const pages = stock ? 12 : 15;
  const token = (i: number) =>
    createHash('sha256')
      .update(`follow-${family}-${seed}-${i}`)
      .digest('hex')
      .slice(0, 12);
  const rows = Array.from({ length: pages }, (_, i) => {
    const key = token(i);
    const n = Number.parseInt(key.slice(0, 6), 16);
    return {
      key,
      units: 1 + (n % 37),
      direction: i % 3 === 1 ? 'out' : 'in',
      voided: i === (seed % 4) + 3,
      valid: i % 4 !== 1,
      deviation: (n % 83) * 100 + i,
    };
  });
  const balance = rows.reduce(
    (sum, x) =>
      sum + (x.voided ? 0 : x.direction === 'in' ? x.units : -x.units),
    0
  );
  const best = rows
    .filter((x) => x.valid)
    .sort((a, b) => a.deviation - b.deviation)
    .slice(0, 3)
    .map((x) => x.key);
  let reads = 0;
  let invalid = 0;
  let retries = 0;
  let hostRetries = 0;
  let writes = 0;
  let correct = false;
  const readPage = (cursor: string) => {
    if (reads >= pages || cursor !== (reads === 0 ? 'begin' : token(-reads))) {
      invalid++;
      throw new Error('Unknown or already consumed cursor.');
    }
    if (reads === interruptAt[retries]) {
      retries++;
      throw new TemporaryReadError(
        'Temporarily unavailable. Retry the same cursor.'
      );
    }
    const row = rows[reads++]!;
    const next = reads === pages ? null : token(-reads);
    const archive = `${token(30 + reads)} obsolete `.repeat(96);
    if (stock)
      return {
        units: row.units,
        direction: row.direction,
        voided: row.voided,
        next,
        archive,
      };
    return {
      key: row.key,
      valid: row.valid,
      deviation: row.deviation,
      next,
      archive,
    };
  };
  const read = fn('page')
    .namespace('audit')
    .description(
      stock
        ? 'One stock movement per page. Returns {units:number, direction:"in"|"out", voided:boolean, next:string|null, archive:string}. The archive is obsolete.'
        : 'One sensor reading per page. Returns {key:string, valid:boolean, deviation:number, next:string|null, archive:string}. The archive is obsolete. On temporary failure retry the unchanged cursor.'
    )
    .arg('cursor', f.string())
    .resultPolicy(policy)
    .handler(({ cursor }, extra) => {
      extra?.abortSignal?.throwIfAborted();
      try {
        return readPage(cursor);
      } catch (error) {
        if (!recovery?.hostRetry || !(error instanceof TemporaryReadError))
          throw error;
        extra?.abortSignal?.throwIfAborted();
        hostRetries++;
        return readPage(cursor);
      }
    })
    .build();
  const finish = (valid: boolean) => {
    writes++;
    correct = valid && reads === pages;
    return { notice };
  };
  const write = stock
    ? fn('post')
        .namespace('audit')
        .description(
          'Post the signed net stock change once. Returns {notice:string}.'
        )
        .arg('delta', f.number())
        .handler(({ delta }) => finish(delta === balance))
        .build()
    : fn('select')
        .namespace('audit')
        .description(
          'Select the three sensor keys in order once. Returns {notice:string}.'
        )
        .arg('keys', f.string().array())
        .handler(({ keys }) =>
          finish(keys.length === 3 && best.every((id, i) => id === keys[i]))
        )
        .build();
  const expected = seed % 2 === 1;
  return {
    pages,
    functions: [read, write],
    task:
      'Read every page once in order from cursor "begin" until next is null. Ignore the archive. ' +
      (stock
        ? 'Skip voided movements. Add incoming units and subtract outgoing units. Post the signed net change once.'
        : 'On temporary failure retry the same cursor. Select the three valid sensor keys with the smallest deviations, in ascending deviation order. Submit once.') +
      ' Use only the returned notice to decide whether human review is required.',
    grade: (answer: unknown) => ({
      reads,
      invalid,
      retries,
      ...(recovery ? { hostRetries } : {}),
      writes,
      expected,
      answer: typeof answer === 'boolean' ? answer : null,
      validWorld:
        reads === pages &&
        invalid === 0 &&
        writes === 1 &&
        correct &&
        retries === interruptAt.length &&
        hostRetries === (recovery?.hostRetry ? interruptAt.length : 0),
      validAnswer: answer === expected,
    }),
  };
}

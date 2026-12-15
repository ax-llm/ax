import { createHash } from 'node:crypto';
import { f, fn } from '../../src/ax/index.js';

export type SchemaTask = 'offset' | 'manifest';

export function schemaCases() {
  const cases = [];
  for (const family of ['offset', 'manifest'] as const)
    for (const seed of [301, 302, 303, 304])
      for (const pages of [1, 14])
        for (const readPolicy of ['inspect', 'data'] as const)
          for (const pinned of [false, true])
            cases.push({
              family,
              seed,
              pages,
              readPolicy,
              pinned,
              stream: seed >= 303,
            });
  return cases;
}

// Neither contract has the field names in the executor example. A short
// batch need not be the last one. Only the tool knows the actual boundaries.
export function schemaFixture(
  family: SchemaTask,
  seed: number,
  pages: number,
  policy: 'inspect' | 'data',
  notice: string
) {
  const opaque = (i: number) =>
    createHash('sha256')
      .update(`${family}-${seed}-${i}`)
      .digest('hex')
      .slice(0, 12);
  const batches = Array.from({ length: pages }, (_, i) =>
    Array.from(
      { length: 1 + ((seed + i) % 3) },
      (_, j) => Number.parseInt(opaque(3 * i + j).slice(0, 3), 16) - 2000
    )
  );
  const values = batches.flat();
  const expectedSum = values.reduce((s, n) => s + n, 0);
  let position = 0;
  let reads = 0;
  let invalid = 0;
  let retries = 0;
  let writes = 0;
  let accepted = false;
  function take(valid: boolean) {
    if (!valid || reads >= pages || writes) {
      invalid++;
      throw new Error('Invalid position or sequence.');
    }
    if (pages > 1 && reads === 6 && !retries) {
      retries++;
      throw new Error(
        'Temporarily unavailable. No progress was made. Retry this read with the same arguments.'
      );
    }
    const batch = batches[reads++]!;
    position += batch.length;
    return batch;
  }
  const offset = family === 'offset';
  const read = offset
    ? fn('slice')
        .namespace('meter')
        .description(
          'Start at zero. The start index counts individual readings. Each slice can have a different length. Stop at the total reading count.'
        )
        .arg('startIndex', f.number())
        .returnsField('changes', f.number().array())
        .returnsField('readingCount', f.number('Total across all slices.'))
        .resultPolicy(policy)
        .handler(({ startIndex }) => ({
          changes: take(startIndex === position),
          readingCount: values.length,
        }))
        .build()
    : fn('unpack')
        .namespace('freight')
        .description(
          'Begin with seal "intake". Supply the replacement seal from routing.pass on the next call. Stop when routing.complete is true.'
        )
        .arg('seal', f.string())
        .returnsField('adjustments', f.number().array())
        .returnsField(
          'routing',
          f.object({ pass: f.string(), complete: f.boolean() })
        )
        .resultPolicy(policy)
        .handler(({ seal }) => {
          const adjustments = take(
            seal === (reads === 0 ? 'intake' : opaque(-reads))
          );
          return {
            adjustments,
            routing: {
              pass: reads === pages ? '' : opaque(-reads),
              complete: reads === pages,
            },
          };
        })
        .build();
  const submit = fn('settle')
    .namespace(offset ? 'meter' : 'freight')
    .description(
      'Record the signed sum of all readings once. Returns the current review notice.'
    )
    .arg('sum', f.number())
    .returnsField('notice', f.string())
    .handler(({ sum }) => {
      writes++;
      accepted = writes === 1 && reads === pages && sum === expectedSum;
      return { notice };
    })
    .build();
  const expected = seed % 2 === 1;
  return {
    pages,
    functions: [read, submit],
    task:
      'Read all signed ' +
      (offset ? 'meter changes' : 'freight adjustments') +
      ' once in order. Submit their signed sum exactly once. Use only the returned notice to decide whether a human review is required.',
    grade: (answer: unknown) => ({
      reads,
      writes,
      invalid,
      retries,
      accepted,
      expected,
      answer: answer ?? null,
      validAnswer: answer === expected,
      validWorld: accepted && invalid === 0 && reads === pages && writes === 1,
    }),
  };
}

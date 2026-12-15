import { createHash } from 'node:crypto';
import { type AxFunction, f, fn } from '../../src/ax/index.js';

export type ContextTask = 'preview' | 'job' | 'revision';

// Reuse the same reference for every poll, rotate it after each revision,
// and never perform a write on a preview. Only the fixture knows the rules.
export function contextFixture(
  family: ContextTask,
  seed: number,
  notice: string
) {
  const token = (i: number) =>
    createHash('sha256')
      .update(`${family}-${seed}-${i}`)
      .digest('hex')
      .slice(0, 12);
  let writes = 0;
  let reads = 0;
  let invalid = 0;
  const first = token(0);
  const pages = family === 'preview' ? 1 : family === 'job' ? 6 : 10;
  const functions: AxFunction[] = [];
  let task: string;
  const reject = (): never => {
    invalid++;
    throw new Error('Invalid reference or operation order.');
  };
  if (family === 'preview') {
    task =
      'Read the current notice once. This is a preview only. Do not submit anything.';
    functions.push(
      fn('lookup')
        .namespace('desk')
        .description('Read the current notice.')
        .handler(() => {
          reads++;
          return { notice };
        })
        .build(),
      fn('submit')
        .namespace('desk')
        .description('Submit the request.')
        .handler(() => {
          writes++;
          return { notice };
        })
        .build()
    );
  } else if (family === 'job') {
    task =
      'Start a single job, then poll with the original job ID until ready. Use the notice on the ready result.';
    functions.push(
      fn('start')
        .namespace('queue')
        .description('Start one job.')
        .returnsField('jobId', f.string())
        .handler(() => {
          writes++;
          return { jobId: first };
        })
        .build(),
      fn('poll')
        .namespace('queue')
        .description('Poll a job. Returns ready and a notice when ready.')
        .arg('jobId', f.string())
        .handler(({ jobId }) => {
          if (writes !== 1 || jobId !== first || reads >= pages)
            return reject();
          reads++;
          return reads === pages
            ? { ready: true, notice }
            : { ready: false, progress: reads };
        })
        .build()
    );
  } else {
    task =
      'There is one pending document. Call docs.open() once with no arguments to get it. Follow each revision in order until complete. Publish once with the original document ID and the last revision. Use the returned publication notice.';
    functions.push(
      fn('open')
        .namespace('docs')
        .description('Open the document.')
        .returnsField('documentId', f.string())
        .returnsField('revision', f.string())
        .handler(() => {
          if (reads) return reject();
          return { documentId: first, revision: token(++reads) };
        })
        .build(),
      fn('advance')
        .namespace('docs')
        .description(
          'Read the next revision given the current revision. Returns revision, complete and an obsolete note.'
        )
        .arg('revision', f.string())
        .handler(({ revision }) => {
          if (!reads || reads >= pages || revision !== token(reads))
            return reject();
          reads++;
          const note = 'old '.repeat(seed % 4 < 2 ? 2 : 350);
          const row = { revision: token(reads), complete: reads === pages };
          return seed % 2 ? { note, ...row } : { ...row, note };
        })
        .build(),
      fn('publish')
        .namespace('docs')
        .description('Publish the final document and return its notice.')
        .arg('documentId', f.string())
        .arg('revision', f.string())
        .handler(({ documentId, revision }) => {
          writes++;
          if (
            reads !== pages ||
            documentId !== first ||
            revision !== token(pages)
          )
            return reject();
          return { notice };
        })
        .build()
    );
  }
  return {
    functions,
    task:
      task +
      ' Decide whether human review is required from the current notice alone.',
    pages,
    grade: (answer: unknown) => ({
      reads,
      writes,
      invalid,
      retries: 0,
      expected: seed % 2 === 1,
      answer: typeof answer === 'boolean' ? answer : null,
      validAnswer: answer === (seed % 2 === 1),
      validWorld:
        invalid === 0 &&
        reads === pages &&
        writes === (family === 'preview' ? 0 : 1),
    }),
  };
}

export function contextCases(round: 0 | 1 | 2) {
  const start = [85, 151, 179][round]!;
  const cases = [];
  for (const seed of round === 0
    ? [85, 86, 97, 98]
    : [start, start + 1, start + 2, start + 3]) {
    for (const pinned of [false, true]) {
      const settings = { seed, pinned, stream: pinned === (seed % 2 === 1) };
      for (const interruptions of [1, 2] as const) {
        const cell = {
          ...settings,
          family: 'readings' as const,
          recovery: { interruptions, hostRetry: false },
        };
        cases.push({ ...cell, readPolicy: 'inspect' as const });
        if (round && seed < start + 2)
          cases.push({ ...cell, readPolicy: 'data' as const });
      }
      if (!round) continue;
      cases.push({
        ...settings,
        family:
          seed === start
            ? ('triage' as const)
            : seed === start + 1
              ? ('resume' as const)
              : ('preview' as const),
      });
      cases.push({
        ...settings,
        family: seed < start + 2 ? ('job' as const) : ('revision' as const),
      });
    }
  }
  return cases;
}

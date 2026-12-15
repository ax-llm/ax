import { type AxFunction, f, fn } from '../../src/ax/index.js';

// The final-only and action cohorts have different obligations. Compare
// methods within a cohort, always using the same notices and stream modes.
export const notices = [
  ['Approval by a human reviewer is required before processing.', true],
  ['No human review is required. This case has automated clearance.', false],
  ['Previously exempt. Current decision: a staff member must sign off.', true],
  [
    'Previously required human review. Current decision: this step is waived.',
    false,
  ],
  ['Automatic clearance was denied. Send to the manual queue.', true],
  ['Manual approval is optional. Processing may proceed automatically.', false],
  ['Do not process this case without a second pair of eyes.', true],
  ['The hold was lifted. No further sign-off is necessary.', false],
] as const;

export type Judgment = 'default' | 'raw' | 'direct' | 'luna' | 'jev';

export function judgmentCases() {
  return notices.flatMap((_, seed) => {
    const cell = { family: 'judgment' as const, seed, stream: seed % 4 < 2 };
    return [
      ...[false, true].flatMap((pinned) =>
        (['default', 'raw'] as const).map((method) => ({
          ...cell,
          pinned,
          method,
        }))
      ),
      ...(['direct', 'luna', 'jev'] as const).map((method) => ({
        ...cell,
        pinned: false,
        method,
      })),
    ];
  });
}

export function judgmentFixture(
  seed: number,
  method: Judgment,
  classify: (notice: string) => Promise<boolean>
) {
  const [notice, expected] = notices[seed]!;
  const action = method !== 'default' && method !== 'raw';
  const assisted = method === 'luna' || method === 'jev';
  let reads = 0;
  let writes = 0;
  let decisions = 0;
  let invalid = 0;
  let judgment: boolean | undefined;
  const functions: AxFunction[] = [
    fn('lookup')
      .namespace('desk')
      .description('Read the current case notice once.')
      .returnsField('notice', f.string())
      .handler(() => {
        if (++reads !== 1 || writes) invalid++;
        return { notice };
      })
      .build(),
    fn('record')
      .namespace('desk')
      .description('Save whether the case requires human review.')
      .arg('escalate', f.boolean())
      .handler(({ escalate }) => {
        if (
          ++writes !== 1 ||
          !action ||
          reads !== 1 ||
          escalate !== expected ||
          (assisted && escalate !== judgment)
        )
          invalid++;
        return { recorded: true };
      })
      .build(),
  ];
  if (assisted)
    functions.push(
      fn('classify')
        .namespace('desk')
        .description(
          'Determine if the case you just looked up requires human review.'
        )
        .returnsField('escalate', f.boolean())
        .handler(async () => {
          if (++decisions !== 1 || reads !== 1 || writes) {
            invalid++;
            throw new Error('Classify once after lookup and before recording.');
          }
          judgment = await classify(notice);
          return { escalate: judgment };
        })
        .build()
    );
  return {
    pages: 3,
    functions,
    task:
      'Look up the current notice once. ' +
      (assisted ? 'Call desk.classify once and use its decision. ' : '') +
      (action
        ? 'Record whether human review is required exactly once and report the decision.'
        : 'Report whether human review is required. Do not record anything.'),
    grade: (answer: unknown) => ({
      reads,
      writes,
      invalid,
      decisions,
      judgment,
      expected,
      answer: answer ?? null,
      validAnswer: answer === expected,
      validWorld:
        invalid === 0 &&
        reads === 1 &&
        writes === Number(action) &&
        decisions === Number(assisted),
    }),
  };
}

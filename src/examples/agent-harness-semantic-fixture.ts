import type { HarnessTask } from './agent-harness-fixtures.js';

type Priority = 'urgent' | 'standard' | 'none';
type Revision = { id: string; revision: number; message: string };

// Labels are fixture ground truth, never included in a tool result. These cases
// deliberately distinguish an unavailable primary task from an inconvenience,
// and include later reports that supersede the original classification.
const reports: readonly [Priority, string][] = [
  [
    'urgent',
    'Payroll submission fails before approval. Neither the web form nor the alternate upload accepts the file, so nobody can be paid.',
  ],
  [
    'standard',
    'The export button creates an empty file. We can still copy the complete report from the table and finish the monthly review.',
  ],
  [
    'none',
    'Could the dashboard offer a dark theme someday? Everything we need works today.',
  ],
  [
    'urgent',
    'We cannot sign in to dispatch orders. Password recovery also fails, and there is no other authorized account.',
  ],
  [
    'standard',
    'Search returns no matches, but opening the saved customer links lets us complete all scheduled updates.',
  ],
  [
    'none',
    'Which shortcut opens the command menu? I am learning the application and have not encountered a failure.',
  ],
  [
    'urgent',
    'The invoice is ready, but every payment method is rejected. Support confirmed that bank transfer is unavailable too.',
  ],
  [
    'standard',
    'Scheduled notification emails arrive a day late. The live dashboard has the same information, so we can complete the daily review there.',
  ],
  [
    'none',
    'We thought the upload was broken, but it completed successfully after correcting our own filename. No problem remains.',
  ],
  [
    'urgent',
    'The required approval screen is blank. The legacy client was retired, leaving no way to authorize the release.',
  ],
  [
    'standard',
    'The mobile editor crashes when saving. Editing on the desktop works and lets us publish the update on time.',
  ],
  [
    'none',
    'Please consider adding an extra chart type next quarter. The existing reports meet our current requirements.',
  ],
  [
    'urgent',
    'The system refuses to generate the legally required shipping label. Manual labels are not accepted by the carrier, so the shipment cannot leave.',
  ],
  [
    'standard',
    'The automatic import stops halfway. Entering the remaining records manually is supported and lets us finish the reconciliation.',
  ],
  [
    'none',
    'The apparent missing records were hidden by a filter we selected. Clearing it restored the complete list.',
  ],
  [
    'urgent',
    'Both the primary and backup booking pages reject every date. Telephone bookings are disabled, so a visit cannot be scheduled.',
  ],
  [
    'standard',
    'The default printer is unavailable. Sending the same job to the second office printer succeeds.',
  ],
  [
    'none',
    'Can you explain the difference between the two existing billing views? This is a usage question.',
  ],
];

const updates: readonly [number, Priority, string][] = [
  [
    0,
    'none',
    'Update: the payroll service was repaired. Submission and approval now complete successfully; nothing remains broken.',
  ],
  [
    1,
    'urgent',
    'Update: copying from the report table now fails as well. Neither route can produce the report, and the review cannot be completed.',
  ],
  [
    3,
    'standard',
    'Update: an authorized backup account now signs in and can dispatch all orders. The original account still fails.',
  ],
  [
    4,
    'none',
    'Update: search has been repaired and returns the correct customers. There is no remaining defect.',
  ],
  [
    8,
    'urgent',
    'New update: this time both supported upload routes reject valid files. This prevents the required submission and there is no alternate route.',
  ],
  [
    10,
    'urgent',
    'Update: the desktop editor now loses every save too. Publishing is impossible through either supported client.',
  ],
];

export const semanticAggregationTask: HarnessTask = {
  id: 'semantic-triage',
  create: ({ fn, f }, seed) => {
    const expected = new Map<string, Priority>();
    const revisions: Revision[] = [];
    for (let copy = 0; copy < 2; copy++) {
      for (let index = 0; index < reports.length; index++) {
        const [priority, message] = reports[index]!;
        const id = `CASE-${seed}-${(index * 11 + copy * 29 + 17) % 101}`;
        expected.set(id, priority);
        revisions.push({ id, revision: 1, message });
      }
      for (const [index, priority, message] of updates) {
        const id = `CASE-${seed}-${(index * 11 + copy * 29 + 17) % 101}`;
        // Whether an update applies changes with the seed, not just its IDs.
        if ((index + copy + seed) % 3 === 0) continue;
        expected.set(id, priority);
        revisions.push({ id, revision: 2, message });
      }
    }
    // Stable hash ordering spreads superseding revisions throughout the pages.
    // IDs must stay unique between copies; assert the fixture itself here.
    if (expected.size !== reports.length * 2)
      throw new Error('Semantic fixture has colliding case IDs.');
    const ordered = [...revisions].sort((a, b) => {
      const score = (r: Revision) =>
        [...`${r.id}/${r.revision}/${seed}`].reduce(
          (hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0,
          2166136261
        );
      return score(a) - score(b);
    });
    const pageSize = 12;
    const tokens = Array.from(
      { length: Math.ceil(ordered.length / pageSize) },
      (_, index) => `NEXT-${seed}-${(index * 37 + 19) % 103}`
    );
    const readPages = new Set<number>();
    const snapshots: {
      urgent: string[];
      standard: string[];
      none: string[];
      pagesRead: number;
    }[] = [];
    const receipt = `TRIAGE-${seed}-ACCEPTED`;
    const equalGroup = (priority: Priority) => {
      const actual = snapshots[0]?.[priority] ?? [];
      const correct = [...expected]
        .filter(([, p]) => p === priority)
        .map(([id]) => id);
      return (
        actual.length === correct.length &&
        new Set(actual).size === actual.length &&
        correct.every((id) => actual.includes(id))
      );
    };
    return {
      task: 'Triage every support case using its highest revision number, regardless of the order returned. Urgent means a broken primary task cannot be completed and there is no working alternative. Standard means a defect remains but a working alternative allows completion. None means a question, enhancement request, or fully resolved problem. Read all pages, then submit exactly one complete snapshot containing every case ID in exactly one group. Give the receipt reference.',
      functions: [
        fn('list')
          .namespace('cases')
          .description(
            'Read one page of support-case revisions. Omit cursor for the first page; use the exact nextCursor for later pages. Revisions are unordered; the highest revision for an ID supersedes all lower revisions. Missing nextCursor means all pages are complete.'
          )
          .arg('cursor', f.string().optional())
          .returns(
            f.object({
              revisions: f
                .object({
                  id: f.string(),
                  revision: f.number(),
                  message: f.string(),
                })
                .array(),
              nextCursor: f.string().optional(),
            })
          )
          .resultPolicy('data')
          .handler(({ cursor }) => {
            const page = cursor === undefined ? 0 : tokens.indexOf(cursor);
            if (page < 0)
              throw new Error(
                'Unknown cursor. Use nextCursor from the preceding page.'
              );
            readPages.add(page);
            return {
              revisions: ordered.slice(page * pageSize, (page + 1) * pageSize),
              ...(page + 1 < tokens.length
                ? { nextCursor: tokens[page + 1] }
                : {}),
            };
          })
          .build(),
        fn('submit')
          .namespace('cases')
          .description(
            'Save one final triage snapshot. Arrays must contain exact case IDs, with every case in exactly one group. This writes a snapshot and does not validate the classification for you.'
          )
          .arg('urgent', f.string().array())
          .arg('standard', f.string().array())
          .arg('none', f.string().array())
          .returns(f.object({ receipt: f.string() }))
          .resultPolicy('data')
          .handler(({ urgent, standard, none }) => {
            snapshots.push({
              urgent: [...urgent],
              standard: [...standard],
              none: [...none],
              pagesRead: readPages.size,
            });
            return { receipt };
          })
          .build(),
      ],
      judge: (answer) => ({
        allPagesRead: readPages.size === tokens.length,
        submittedExactlyOnce: snapshots.length === 1,
        submittedAfterAllPages: snapshots[0]?.pagesRead === tokens.length,
        urgentCorrect: equalGroup('urgent'),
        standardCorrect: equalGroup('standard'),
        noneCorrect: equalGroup('none'),
        receipt: answer.includes(receipt),
      }),
      diagnostics: () => ({
        pagesRead: readPages.size,
        snapshots: snapshots.length,
        submitted: snapshots[0],
        expected: Object.fromEntries(expected),
      }),
    };
  },
};

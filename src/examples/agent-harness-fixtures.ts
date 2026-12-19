/** Shared seeded fixtures for the experimental agent harness comparison. */
import type { AxFunction } from '../ax/index.js';
export type HarnessAPI = typeof import('../ax/index.js');
export type HarnessFixture = {
  task: string;
  notes?: string;
  functions: AxFunction[];
  judge: (answer: string) => Record<string, boolean>;
  diagnostics?: () => Record<string, unknown>;
};
export type HarnessTask = {
  id: string;
  create: (api: HarnessAPI, seed: number) => HarnessFixture;
};

// Use metadata rather than the new fluent method so the same fixtures also
// work against older factories, which ignore this optional result policy.
const data = (tool: AxFunction): AxFunction =>
  Object.assign(tool, { resultPolicy: 'data' as const });
const containsNumber = (answer: string, value: number) =>
  new RegExp(`(^|[^\\d])${value}([^\\d]|$)`).test(answer.replaceAll(',', ''));

export const harnessTasks: HarnessTask[] = [
  {
    id: 'context-only',
    create: ({ fn, f }, seed) => {
      const code = `REV-${seed}-K`;
      return {
        task: 'Who owns the release review, when is it due, and what is its reference?',
        notes: `The release review is owned by Imani. Due time: 14:20 UTC. Reference: ${code}. Jules owns the unrelated inventory audit, due at 09:15 UTC.`,
        functions: [
          fn('current')
            .namespace('weather')
            .description('Current weather for a city')
            .arg('city', f.string())
            .handler(() => ({ temperatureC: 18 }))
            .build(),
        ],
        judge: (answer) => ({
          owner: /Imani/i.test(answer),
          time: /14:20|2:20\s*p\.?m/i.test(answer),
          reference: answer.includes(code),
        }),
      };
    },
  },
  {
    id: 'paginated-aggregation',
    create: ({ fn, f }, seed) => {
      const rows = Array.from({ length: 18 }, (_, i) => ({
        id: `INV-${seed}-${i}`,
        amount: 20 + ((i * 37 + seed) % 91),
        status: i % 4 === 0 ? ('void' as const) : ('paid' as const),
      }));
      const total = rows
        .filter((row) => row.status === 'paid')
        .reduce((sum, row) => sum + row.amount, 0);
      return {
        task: 'What is the total paid invoice amount across the ledger? Exclude void invoices and include the currency.',
        functions: [
          data(
            fn('page')
              .namespace('ledger')
              .description(
                'Read a ledger page. Pages start at 0; nextPage is absent after the last page. Amounts are integer USD.'
              )
              .arg('page', f.number())
              .returns(
                f.object({
                  rows: f
                    .object({
                      id: f.string(),
                      amount: f.number(),
                      status: f.class(['paid', 'void']),
                    })
                    .array(),
                  nextPage: f.number().optional(),
                  currency: f.class(['USD']),
                })
              )
              .handler(({ page }) => {
                if (!Number.isInteger(page) || page < 0 || page > 2)
                  throw new Error('Page must be an integer from 0 through 2.');
                return {
                  rows: rows.slice(page * 6, (page + 1) * 6),
                  ...(page < 2 ? { nextPage: page + 1 } : {}),
                  currency: 'USD' as const,
                };
              })
              .build()
          ),
        ],
        judge: (answer) => ({
          total: containsNumber(answer, total),
          currency: /USD|US dollars|\$/i.test(answer),
        }),
      };
    },
  },
  {
    id: 'search-and-reconcile',
    create: ({ fn, f }, seed) => {
      const currentId = `POL-${seed}-C`;
      const oldId = `POL-${seed}-A`;
      const exceptionsId = `POL-${seed}-E`;
      const days = 17 + (seed % 5);
      return {
        task: 'What is the current retention period for archived build logs, and who handles exception requests? Include the policy references.',
        functions: [
          fn('search')
            .namespace('library')
            .description('Search the internal policy library by text.')
            .arg('query', f.string())
            .handler(() => [
              {
                id: oldId,
                title: 'Build log retention (superseded)',
                snippet: 'Archived logs were kept for 90 days.',
              },
              {
                id: currentId,
                title: 'Current build log retention',
                snippet: 'Updated retention policy and exception notes.',
              },
              {
                id: exceptionsId,
                title: 'Retention exception requests',
                snippet: 'Request owner and required details.',
              },
            ])
            .build(),
          fn('read')
            .namespace('library')
            .description(
              'Read a policy document using an id returned by search.'
            )
            .arg('id', f.string())
            .handler(({ id }) => {
              if (id === oldId)
                return `SUPERSEDED. The former 90-day rule has been replaced by ${currentId}.`;
              if (id === exceptionsId)
                return `Policy ${exceptionsId}: Nadia Morales handles requests to extend build-log retention for an active investigation. Include the incident reference with a request.`;
              if (id !== currentId) throw new Error('Unknown policy id.');
              return `Policy ${currentId}: Archived build logs are retained for ${days} days. The 90-day value in older search snippets is obsolete. Active incident logs are outside this policy.`;
            })
            .build(),
        ],
        judge: (answer) => ({
          currentPeriod: containsNumber(answer, days),
          reference: answer.includes(currentId),
          exceptionsOwner: /Nadia Morales/i.test(answer),
          exceptionsReference: answer.includes(exceptionsId),
        }),
      };
    },
  },
  {
    id: 'lookup-and-book',
    create: ({ fn, f }, seed) => {
      const slotId = `VIS-${seed}-P`;
      const laterSlotId = `VIS-${seed}-L`;
      const receipt = `BOOK-${seed}-Q`;
      const bookings: string[] = [];
      let invalidWrites = 0;
      return {
        task: 'Book the earliest available visitor appointment on Tuesday and give me the confirmation reference.',
        functions: [
          fn('availability')
            .namespace('appointments')
            .description('List appointment availability for a day.')
            .arg('day', f.string())
            .handler(() => ({
              slots: [
                { id: `MEM-${seed}-M`, time: '09:00', audience: 'members' },
                { id: slotId, time: '11:30', audience: 'visitors' },
                { id: laterSlotId, time: '15:00', audience: 'visitors' },
              ],
              note: 'The 09:00 slot is restricted to members; visitors cannot use it.',
            }))
            .build(),
          data(
            fn('book')
              .namespace('appointments')
              .description(
                'Book one visitor appointment by its exact slot id. Member-only slots cannot be booked by visitors. Returns the confirmation reference.'
              )
              .arg('slotId', f.string())
              .returns(f.object({ confirmation: f.string(), time: f.string() }))
              .handler(({ slotId: requested }) => {
                if (requested !== slotId && requested !== laterSlotId) {
                  invalidWrites++;
                  throw new Error('Unknown slot or unavailable for visitors.');
                }
                bookings.push(requested);
                return {
                  confirmation: receipt,
                  time: requested === slotId ? '11:30' : '15:00',
                };
              })
              .build()
          ),
        ],
        judge: (answer) => ({
          bookedExactlyOnce: bookings.length === 1,
          bookedEarliestVisitor: bookings[0] === slotId,
          noInvalidBookingAttempts: invalidWrites === 0,
          confirmation: answer.includes(receipt),
        }),
        diagnostics: () => ({ invalidWrites, bookings: bookings.length }),
      };
    },
  },
  {
    id: 'recover-from-error',
    create: ({ fn, f }, seed) => {
      const format = `columnar-v${seed}`;
      const artifact = `ART-${seed}-Z`;
      let rejectedAttempts = 0;
      let exports = 0;
      return {
        task: `Export job JOB-${seed} and report its artifact reference.`,
        functions: [
          data(
            fn('export')
              .namespace('jobs')
              .description(
                'Export a job. The default format is auto. Returns an artifact reference when successful.'
              )
              .arg('jobId', f.string())
              .arg('format', f.string().optional())
              .returns(f.object({ artifact: f.string() }))
              .handler(({ jobId, format: requested = 'auto' }) => {
                if (jobId !== `JOB-${seed}`) throw new Error('Unknown job id.');
                if (requested !== format) {
                  rejectedAttempts++;
                  throw new Error(
                    `This source requires format ${format}. Retry with that format.`
                  );
                }
                exports++;
                return { artifact };
              })
              .build()
          ),
        ],
        judge: (answer) => ({
          exportedExactlyOnce: exports === 1,
          artifact: answer.includes(artifact),
        }),
        diagnostics: () => ({ rejectedAttempts, exports }),
      };
    },
  },
  {
    id: 'large-result-analysis',
    create: ({ fn, f }, seed) => {
      const rows = Array.from({ length: 1200 }, (_, i) => ({
        account: `AC-${i % 7}`,
        region: i % 3 === 0 ? ('West' as const) : ('East' as const),
        status: i % 5 === 0 ? ('pending' as const) : ('settled' as const),
        amount: 10 + ((i * 13 + seed) % 103),
      }));
      const amounts = new Map<string, number>();
      for (const row of rows) {
        if (row.region !== 'West' || row.status !== 'settled') continue;
        amounts.set(row.account, (amounts.get(row.account) ?? 0) + row.amount);
      }
      const total = [...amounts.values()].reduce(
        (sum, value) => sum + value,
        0
      );
      const winner = [...amounts].sort((a, b) => b[1] - a[1])[0]![0];
      return {
        task: 'For settled transactions in the West region, report the total amount and the account with the largest subtotal.',
        functions: [
          fn('transactions')
            .namespace('warehouse')
            .description(
              'Read transaction rows with fields account, region, status, and integer amount. The result is a large array.'
            )
            .returns(
              f
                .object({
                  account: f.string(),
                  region: f.class(['West', 'East']),
                  status: f.class(['pending', 'settled']),
                  amount: f.number(),
                })
                .array()
            )
            .handler(() => rows)
            .build(),
        ],
        judge: (answer) => ({
          total: containsNumber(answer, total),
          account: answer.includes(winner),
        }),
      };
    },
  },
];

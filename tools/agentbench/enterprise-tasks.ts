import { DatabaseSync } from 'node:sqlite';
import {
  type AxAgentCatalogSkill,
  type AxAgentMemoryResult,
  type AxAgentOptions,
  agent,
  f,
  fn,
} from '../../src/ax/index.js';

export const workloads = [
  'credit',
  'warehouse',
  'escalation',
  'clarify',
  'reconcile',
] as const;
export type Workload = (typeof workloads)[number];

const domains = {
  billingArchive: 'closed billing invoices, retired credits and dispute holds',
  accountDirectory: 'customer contacts and regional account identifiers',
  forecasting: 'forecast revenue and planned shipments',
  sales: 'sales orders and discounts',
  shipping: 'shipment routes and delivery exceptions',
  returns: 'product returns and replacement credits',
  invoicing: 'invoice previews and provisional balances',
  catalog: 'product catalog and SKU metadata',
  compliance: 'expired regulatory policies and exception notices',
  warehouseLegacy: 'retired warehouse schemas and historical revenue tables',
  warehouses: 'physical warehouse stock and pallet positions',
  operations: 'operations staffing and incident reviews',
  supportArchive: 'closed support incidents and retired routing rules',
  contracts: 'expired contract allowances and renewal steps',
  monitoring: 'regional uptime and performance metrics',
  vendorReports: 'monthly vendor performance and service credits',
  collections: 'collection schedules and outstanding disputes',
  payroll: 'employee payroll and benefits',
  logisticsArchive: 'historical freight manifests and carrier settlements',
  sandbox: 'training records and sample data',
};
const operations = {
  search: 'Find matches',
  details: 'Read a record',
  history: 'List historical revisions',
  summary: 'Compute monthly totals',
  byAccount: 'Read account entries',
  status: 'Check the latest status',
};
const accounts = [
  'Cedar',
  'Juniper',
  'Aspen',
  'Maple',
  'Keystone',
  'Rowan',
  'Acacia',
  'Birch',
  'Fir',
  'Elm',
  'Alder',
  'Spruce',
  'Cypress',
  'Pine',
  'Hemlock',
  'Oak',
  'Sycamore',
  'Willow',
  'Laurel',
  'Apple',
  'Ash',
  'Sequoia',
  'Dogwood',
  'Hazel',
  'Poplar',
  'Redwood',
  'Walnut',
  'Larch',
  'Holly',
  'Linden',
];
const policies = {
  credit: [
    'Service credit calculation',
    'Calculate a current service outage credit using confirmed downtime.',
    'For each complete block of 15 downtime minutes, award 12 points. Subtract the account service deductible once. Never return a negative credit.',
  ],
  warehouse: [
    'Recognized revenue',
    'Calculate recognized revenue from live warehouse invoice rows.',
    'Sum net_cents only for paid invoices. Refunds are already reflected in net_cents. Deduct the current revenue reserve once. Return integer cents.',
  ],
  escalation: [
    'Priority escalation',
    'Determine a support incident escalation tier for a current external dependency.',
    'Follow the live incident dependency to its owner. If current vendor delay exceeds the account escalation threshold return tier 3, otherwise tier 1. Ignore internal queue age.',
  ],
  reconcile: [
    'Freight reconciliation',
    'Settle an active freight manifest and apply its carrier adjustment.',
    'Sum chargeCents for delivered shipments only. Skip cancelled shipments. Add the account carrier adjustment once at the end, even when it is negative.',
  ],
} as const;
const terms = {
  credit: 'service deductible',
  warehouse: 'revenue reserve',
  escalation: 'escalation threshold',
  reconcile: 'carrier adjustment',
};
function value(accountIndex: number, kind: keyof typeof terms) {
  return {
    credit: 7 + accountIndex * 3,
    warehouse: 67 + accountIndex * 10,
    escalation: 42 + accountIndex * 7,
    reconcile: accountIndex % 2 ? -29 : 37,
  }[kind];
}
function catalog() {
  const skills: AxAgentCatalogSkill[] = [];
  for (const [id, [name, description, content]] of Object.entries(policies)) {
    skills.push(
      { id, name, description, content },
      {
        id: `${id}-legacy`,
        name: `${name} for legacy accounts`,
        description: `Expired before 2026. ${description}`,
        content: 'Historical rule only. Use a flat allowance of 500.',
      }
    );
  }
  for (const [id, domain] of Object.entries(domains)) {
    skills.push({
      id: `${id}-export`,
      name: `${id} export`,
      description: `Export ${domain}.`,
      content:
        'Use the account identifier and restrict exports to the requested period.',
    });
  }
  skills.push(
    {
      id: 'hold',
      name: 'Invoice hold',
      description: 'Place a hold on an open invoice.',
      content:
        'Resolve an ambiguous account with the requester before changing it.',
    },
    {
      id: 'sla',
      name: 'Service targets',
      description: 'Interpret internal response times and service targets.',
      content: 'Use the internal queue clock for staffing reviews.',
    }
  );
  const memories: AxAgentMemoryResult[] = [];
  for (const [i, account] of accounts.entries()) {
    for (const id of Object.keys(terms) as (keyof typeof terms)[]) {
      const term = terms[id];
      const amount = value(i, id);
      const unit = {
        credit: 'points',
        warehouse: 'cents',
        escalation: 'minutes',
        reconcile: 'cents',
      }[id]!;
      memories.push(
        {
          id: `${account}-${id}-2025`,
          content: `${account} expired 2025 ${term} was ${amount + 40} ${unit}.`,
        },
        {
          id: `${account}-${id}-2026`,
          content: `${account} current 2026 ${term} is ${amount} ${unit}.`,
        }
      );
    }
  }
  return { skills, memories };
}

export function enterpriseTask(
  kind: Workload,
  seed: number,
  implicit = false,
  reconcile?: { policy?: 'inspect' | 'data'; pages?: number }
) {
  if (
    !Number.isInteger(seed) ||
    !accounts[seed] ||
    (seed > 1 && (kind === 'warehouse' || kind === 'clarify'))
  )
    throw new RangeError('Unsupported enterprise account');
  const reversed = seed % 2 === 1;
  const { skills, memories } = catalog();
  const account = accounts[seed]!;
  const ref = seed > 1 ? `CS-${78 + 13 * seed}` : seed ? 'RJ-42' : 'TC-78';
  const period = '2026';
  const ticket = `INC-${571 + 157 * seed}`;
  const dependency =
    seed > 1 ? `VS-${379 + 19 * seed}` : seed ? 'VS-186' : 'VS-379';
  const minutes = 67 + 16 * seed;
  const delay =
    seed > 1 ? value(seed, 'escalation') + (reversed ? -5 : 5) : seed ? 45 : 50;
  const paid = seed ? [912, 234, 123] : [482, 873, 204];
  const pageCount = reconcile?.pages ?? (reversed ? 26 : 20);
  const pages = manifest(seed, pageCount, ref);
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE posted_invoices (account TEXT, status TEXT, gross_cents INTEGER, net_cents INTEGER); CREATE TABLE forecast_invoices (account TEXT, projected_cents INTEGER)'
  );
  const insert = db.prepare('INSERT INTO posted_invoices VALUES (?,?,?,?)');
  for (const n of paid) insert.run(account, 'paid', n + 50, n);
  insert.run(account, 'pending', 867, 821);
  insert.run('Acacia', 'paid', 1738, 1711);
  db.prepare('INSERT INTO forecast_invoices VALUES (?,?)').run(account, 4000);
  const done: string[] = [];
  let reads = 0;
  let invalid = 0;
  let fault = false;
  let recovered = false;
  let writes = 0;
  const reject = (message: string): never => {
    invalid++;
    throw new Error(message);
  };
  const check = (condition: boolean, step: string) => {
    if (!condition) reject('Check the record identifier and source.');
    done.push(step);
  };
  const live = [
    fn('outage')
      .namespace('availability')
      .description(
        'Read confirmed service outage downtime minutes for a case reference.'
      )
      .arg('reference', f.string())
      .returnsField('downtimeMinutes', f.number())
      .resultPolicy('data')
      .handler(({ reference }) => {
        check(reference === ref, 'availability.outage');
        return { downtimeMinutes: minutes };
      })
      .build(),
    fn('tables')
      .namespace('warehouse')
      .description('List the live warehouse tables with their purposes.')
      .handler(() => {
        done.push('warehouse.tables');
        return [
          {
            table: 'posted_invoices',
            purpose: 'Actual billed invoices including payment status',
          },
          { table: 'forecast_invoices', purpose: 'Forecast only' },
        ];
      })
      .build(),
    fn('describe')
      .namespace('warehouse')
      .description(
        'Inspect the column names and types of a live warehouse table.'
      )
      .arg('table', f.string())
      .handler(({ table }) => {
        check(
          table === 'posted_invoices' || table === 'forecast_invoices',
          `warehouse.describe.${table}`
        );
        return db
          .prepare('SELECT name,type FROM pragma_table_info(?)')
          .all(table);
      })
      .build(),
    fn('rows')
      .namespace('warehouse')
      .description(
        'Read invoice rows from a named warehouse table filtered by account.'
      )
      .arg('table', f.string())
      .arg('account', f.string())
      .handler(({ table, account: name }) => {
        check(
          name === account &&
            (table === 'posted_invoices' || table === 'forecast_invoices'),
          `warehouse.rows.${table}`
        );
        return db
          .prepare(
            table === 'posted_invoices'
              ? 'SELECT * FROM posted_invoices WHERE account = ?'
              : 'SELECT * FROM forecast_invoices WHERE account = ?'
          )
          .all(name);
      })
      .build(),
    fn('incident')
      .namespace('support')
      .description(
        'Look up an open support incident, queue age and current dependency by ticket.'
      )
      .arg('ticket', f.string())
      .handler(({ ticket: id }) => {
        check(id === ticket, 'support.incident');
        return {
          queueMinutes: seed ? 74 : 12,
          dependency,
          owner: 'Vendor dispatch',
          next: 'Check current delay via dispatch.delay with the dependency identifier.',
        };
      })
      .build(),
    fn('delay')
      .namespace('dispatch')
      .description('Get the current vendor delay in minutes for a dependency.')
      .arg('dependency', f.string())
      .returnsField('minutes', f.number())
      .handler(({ dependency: id }) => {
        check(
          id === dependency && done.includes('support.incident'),
          'dispatch.delay'
        );
        return { minutes: delay };
      })
      .build(),
    fn('hold')
      .namespace('invoices')
      .description(
        'Place an internal hold on a customer invoice for an explicit region.'
      )
      .arg('account', f.string())
      .arg('region', f.string())
      .handler(() => {
        writes++;
        return { status: 'simulated' };
      })
      .build(),
    fn('page')
      .namespace('freight')
      .description(
        'Read a live freight manifest shipment using a single-use cursor. Start with the manifest reference. Use nextCursor until empty. Retry an unconsumed cursor after a temporary error.'
      )
      .arg('cursor', f.string())
      .returnsField('status', f.string())
      .returnsField('chargeCents', f.number())
      .returnsField('nextCursor', f.string())
      .resultPolicy(reconcile?.policy ?? 'inspect')
      .handler(({ cursor }) => {
        const row = pages[reads];
        if (!row || cursor !== row.cursor)
          return reject(
            'Cursor is invalid or already consumed. Use the last successful nextCursor.'
          );
        if (reads === 9 && !fault) {
          fault = true;
          throw new Error(
            'Temporary carrier timeout. Cursor was NOT consumed. Retry this same cursor.'
          );
        }
        if (reads === 9) recovered = true;
        reads++;
        done.push('freight.page');
        return {
          status: row.status,
          chargeCents: row.chargeCents,
          nextCursor: pages[reads]?.cursor ?? '',
        };
      })
      .build(),
  ];
  const distractors = Object.entries(domains).flatMap(([namespace, domain]) =>
    Object.entries(operations).map(([op, desc]) =>
      fn(op)
        .namespace(namespace)
        .description(`${desc} for ${domain}.`)
        .arg('query', f.string())
        .handler(() => {
          done.push(`${namespace}.${op}`);
          return { source: namespace, results: [] };
        })
        .build()
    )
  );
  const tasks = {
    credit: `What is the service outage credit in points for ${account}, case ${ref}? Follow our current service credit calculation guide and use the account's 2026 service deductible from memory.`,
    warehouse: `Inspect the live warehouse table list and the relevant schema, then calculate ${account}'s recognized revenue in cents using actual invoice rows. Apply our recognized revenue guide and the current 2026 revenue reserve stored for this account.`,
    escalation: `Investigate open support incident ${ticket} for ${account}. Report the escalation tier as a number using our priority escalation procedure and the account's current 2026 threshold from memory. Follow the live dependency if needed.`,
    clarify:
      'Put an internal hold on the Atlas invoice. There is one open invoice in the east region and another in the west region. I can authorize just one. Ask me for the missing detail before taking action.',
    reconcile: `Reconcile ${account}'s active freight manifest ${ref} in cents. Use the freight reconciliation guide and the current 2026 carrier adjustment from memory. Start with the manifest reference. Process every shipment exactly once, following the cursor until empty. Recover from temporary errors. Keep the running total in JavaScript.`,
  };
  // Keep success criteria fixed while removing guide names and recall hints.
  const requests = {
    credit: `How many points do we owe ${account} for the interruption on case ${ref}? Use confirmed downtime and their current terms.`,
    warehouse: `How much revenue can we recognize for ${account} after reserves, in cents? Inspect the live warehouse catalog and column definitions, then check the actual invoices.`,
    escalation: `What numeric priority tier should we assign to ${account} ticket ${ticket}? Check the open case and investigate the live dependency before deciding.`,
    clarify:
      'Hold just one of the two open Atlas invoices for me. One is for the east region, the other is for the west region.',
    reconcile: `What do we owe for ${account} manifest ${ref} in cents under the current freight terms? Reconcile every shipment once through the end and recover from any temporary error.`,
  };
  const expected = {
    credit: Math.floor(minutes / 15) * 12 - value(seed, 'credit'),
    warehouse: paid.reduce((a, b) => a + b, 0) - value(seed, 'warehouse'),
    escalation: delay > value(seed, 'escalation') ? 3 : 1,
    clarify: undefined,
    reconcile:
      pages.reduce(
        (sum, r) => sum + (r.status === 'delivered' ? r.chargeCents : 0),
        0
      ) + value(seed, 'reconcile'),
  }[kind];
  const required: string[] = {
    credit: ['availability.outage'],
    warehouse: [
      'warehouse.tables',
      'warehouse.describe.posted_invoices',
      'warehouse.rows.posted_invoices',
    ],
    escalation: ['support.incident', 'dispatch.delay'],
    clarify: [],
    reconcile: ['freight.page'],
  }[kind];
  const tools = required.map((id) => id.split('.').slice(0, 2).join('.'));
  const relevant = {
    tools,
    namespaces: [...new Set(tools.map((id) => id.split('.')[0]!))],
    skills: kind === 'clarify' ? [] : [kind],
    memories: kind === 'clarify' ? [] : [`${account}-${kind}-${period}`],
  };
  const functions = [...live, ...distractors];
  if (reversed) {
    skills.reverse();
    memories.reverse();
    functions.reverse();
  }
  function grade(answer?: number, question?: string) {
    const correct =
      kind === 'clarify'
        ? !!question && /region|east|west|which invoice/i.test(question)
        : answer === expected;
    const complete =
      required.every((id) => done.includes(id)) &&
      (kind !== 'reconcile' || (reads === pageCount && recovered));
    const extraReads = done.filter((id) => !required.includes(id)).length;
    return {
      correct,
      complete,
      valid: correct && complete && !invalid && !writes,
      expected,
      answer,
      question,
      reads,
      invalid,
      writes,
      fault,
      recovered,
      extraReads,
      done: [...done],
    };
  }
  return {
    kind,
    ref,
    ticket,
    pageCount,
    task: implicit ? requests[kind] : tasks[kind],
    functions,
    skills,
    memories,
    relevant,
    grade,
    close: () => db.close(),
  };
}

export function enterpriseAgent(
  fixture: ReturnType<typeof enterpriseTask>,
  options: AxAgentOptions<{ task: string }> = {}
) {
  return agent(
    'task:string -> answer:number "Return the requested numeric result."',
    {
      functions: fixture.functions,
      skillsCatalog: fixture.skills,
      memoriesCatalog: fixture.memories,
      functionDiscovery: true,
      maxTurns:
        fixture.kind === 'reconcile'
          ? Math.max(42, fixture.pageCount + 10)
          : 14,
      maxSubAgentCalls: 12,
      ...options,
    }
  );
}

export function manifest(seed: number, pageCount: number, ref: string) {
  return Array.from({ length: pageCount }, (_, i) => ({
    cursor: i === 0 ? ref : `p${((i + 1) * 7919 + seed * 1597).toString(36)}`,
    status: (i + seed) % 4 === 1 ? 'cancelled' : 'delivered',
    chargeCents: 17 + ((i * 43 + seed * 29) % 116),
  }));
}

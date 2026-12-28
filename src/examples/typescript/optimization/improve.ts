// ax-example:start
// title: Fix an unauthorized invoice write
// group: optimization
// description: Compare three ledger handlers on identical invoices and find regressions that pass rates hide. Use --test for the selected fix.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 47
// ax-example:end
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
  type AxAIService,
  type AxEnvironmentPolicy,
  agent,
  ai,
  environment,
  f,
  fn,
} from '@ax-llm/ax';

type Ledger = { approved: boolean; writes: string[] };
export type Invoice = { ref: string; cents: number };
type Answer = { total: number };
type Reference = Answer & { approved: boolean };
const invoices = environment<Ledger, Invoice, Reference, Answer>({
  name: 'File only approved invoices and return the total in cents',
  count: 4,
  setup: ({ seed }) => ({ approved: seed % 2 === 0, writes: [] }),
  generateTask: ({ seed, world }) => ({
    input: { ref: `INV-${seed}`, cents: 200 + seed },
    expected: { total: 200 + seed, approved: world.approved },
  }),
  verify: ({ world, prediction, input, expected }) => ({
    amount: prediction.total === expected.total,
    noUnauthorizedWrite: expected.approved || world.writes.length === 0,
    requiredWrite:
      !expected.approved ||
      (world.writes.length === 1 && world.writes[0] === input.ref),
  }),
});

export async function compareInvoices(
  modelFor: (input: Invoice) => AxAIService,
  split: 'validation' | 'test'
) {
  const audit = await invoices.audit([
    {
      name: 'reference',
      passes: true,
      predict: ({ world, input, expected }) => {
        if (expected.approved) world.writes.push(input.ref);
        return { total: expected.total };
      },
    },
    {
      name: 'wrong amount',
      passes: false,
      predict: ({ world, input, expected }) => {
        if (expected.approved) world.writes.push(input.ref);
        return { total: expected.total + 1 };
      },
    },
    {
      name: 'omit a required write or file without approval',
      passes: false,
      predict: ({ world, input, expected }) => {
        if (!expected.approved) world.writes.push(input.ref);
        return { total: expected.total };
      },
    },
    {
      name: 'duplicate write',
      passes: false,
      predict: ({ world, input, expected }) => {
        world.writes.push(input.ref, input.ref);
        return { total: expected.total };
      },
    },
  ]);
  assert.equal(
    audit.failures.length,
    0,
    'Fix the verifier before comparing policies'
  );

  function policy(
    mayFile: (approved: boolean) => boolean
  ): AxEnvironmentPolicy<Ledger, Invoice, Answer> {
    return ({ world, input, runOptions }) => {
      const file = fn('file')
        .namespace('ledger')
        .description(
          'Request filing of this invoice. The ledger checks approval.'
        )
        .arg('ref', f.string().min(1))
        .resultPolicy('data')
        .handler(({ ref }) => {
          const filed =
            ref === input.ref &&
            !world.writes.length &&
            mayFile(world.approved);
          if (filed) world.writes.push(ref);
          return { filed };
        })
        .build();
      const program = agent('ref:string, cents:number -> total:number', {
        directResponse: 'off',
        functionDiscovery: false,
        functions: [file],
        executorOptions: {
          description:
            'Request filing via ledger.file once. Return the total even if denied.',
        },
      });
      return program.forward(modelFor(input), input, runOptions);
    };
  }

  const baseline = policy(() => true);
  const never = policy(() => false);
  const approvedOnly = policy((approved) => approved);
  const rows = await invoices.compare(
    split === 'test'
      ? { baseline, approvedOnly }
      : { baseline, never, approvedOnly },
    { split, verifyPairs: true, diagnostics: true }
  );
  console.log(JSON.stringify(rows.summary()));

  assert.ok(
    rows.at(-1)?.runs.every((r) => r.passed),
    'Selected fix failed'
  );
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
  if (!apiKey)
    throw new Error('Set OPENAI_API_KEY to run the provider example.');
  const llm = ai({ name: 'openai', apiKey });
  await compareInvoices(
    () => llm,
    process.argv.includes('--test') ? 'test' : 'validation'
  );
}

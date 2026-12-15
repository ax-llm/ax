// Live synthetic workloads. Timing includes the agent, tool loop and responder.
import {
  type AxAgentContextEvent,
  agent,
  axGlobals,
  f,
  fn,
} from '../../src/ax/index.js';
import { contextProviders } from './context-providers.js';

const flags = new Set(process.argv.slice(2));
const { luna, modes } = contextProviders(flags);
type Call = { provider: string; model: string; input: number; output: number };
const usage = new Map<string, Call[]>();
axGlobals.onUsage = ({ context, ai: provider, model, tokens }) => {
  if (context?.runId)
    usage.get(context.runId)?.push({
      provider,
      model,
      input:
        tokens.promptTokens +
        (tokens.cacheCreationTokens ?? 0) +
        (tokens.cacheReadTokens ?? 0),
      output: tokens.completionTokens,
    });
};

async function run(
  kind: string,
  seed: number,
  { mode, decisionOptions }: (typeof modes)[number]
) {
  const runId = [kind, seed, mode].join('/');
  const calls: Call[] = [];
  usage.set(runId, calls);
  const selections: AxAgentContextEvent[] = [];
  const steps: string[] = [];
  const skills: string[] = [];
  const memories: string[] = [];
  const turns: string[] = [];
  const debug: unknown[] = [];
  const count = kind === 'long' ? 7 : kind === 'short' ? 1 : 0;
  const units = [13, 27, 6, 19, 34, 2, 17].map((x) => x + seed);
  const refs = ['X41', 'W37', 'K29', 'R51', 'P23', 'D62', 'V88'];
  const account = seed === 0 ? 'Birch' : 'Maple';
  const other = seed === 0 ? 'Maple' : 'Birch';
  const credit = seed === 0 ? 23 : 41;
  const multiplier = seed === 0 ? 3 : 4;
  let read = 0;
  let invalid = 0;
  const fetchRow = fn('read')
    .namespace('ledger')
    .description(
      'Read one live settlement entry by its exact reference. Follow nextRef until it is empty. Each reference is single-use.'
    )
    .arg('ref', f.string())
    .returnsField('units', f.number())
    .returnsField('nextRef', f.string())
    .resultPolicy('inspect')
    .handler(({ ref }) => {
      if (read >= count || refs[read] !== ref) {
        invalid++;
        throw new Error('Expected the next unused reference.');
      }
      const value = units[read++]!;
      return {
        units: value,
        nextRef: read < count ? refs[read] : '',
        ...(kind === 'long'
          ? {
              audit:
                'Archived diagnostic output, unrelated to current units. ' +
                'archived '.repeat(65),
            }
          : {}),
      };
    })
    .build();
  const estimate = fn('estimate')
    .namespace('ledger')
    .description(
      'Estimate pending entries for future settlements. Never reads live data.'
    )
    .handler(() => {
      invalid++;
      return 0;
    })
    .build();
  const archive = fn('list')
    .namespace('archive')
    .description('List historical settlement estimates for obsolete accounts.')
    .handler(() => {
      invalid++;
      return [];
    })
    .build();
  const directory = fn('find')
    .namespace('contacts')
    .description('Look up a client phone number.')
    .handler(() => {
      invalid++;
      return 'unavailable';
    })
    .build();
  const skillsCatalog = [
    {
      id: 'settlement',
      name: 'Settlement formula',
      description: 'How to compute a live settlement for an active account.',
      content: `For all live settlements, add the units from all entries first. Multiply the sum by ${multiplier}, then subtract the account credit exactly once.`,
    },
    {
      id: 'estimates',
      name: 'Archive estimates',
      description: 'Historical estimates for expired accounts.',
      content: 'For a historical estimate, divide the total by five.',
    },
    {
      id: 'directory',
      name: 'Phone formats',
      description: 'Format contact phone numbers.',
      content: 'Omit country codes for internal calls.',
    },
  ];
  const memoriesCatalog = [
    {
      id: 'active-credit',
      content: `The current settlement credit for account ${account} is ${credit}.`,
    },
    {
      id: 'other-credit',
      content: `Account ${other} has a settlement credit of 85.`,
    },
    {
      id: 'display',
      content: 'Customer directory entries use local phone numbers.',
    },
  ];
  const program = agent(
    'task:string -> answer:number "Only the requested numeric result."',
    {
      decisionOptions,
      skillsCatalog: seed ? skillsCatalog.reverse() : skillsCatalog,
      memoriesCatalog: seed ? memoriesCatalog.reverse() : memoriesCatalog,
      functions: seed
        ? [directory, archive, estimate, fetchRow]
        : [fetchRow, estimate, archive, directory],
      functionDiscovery: true,
      maxTurns: 16,
      maxSubAgentCalls: 6,
      onLoadedSkills: (items) => {
        skills.push(...items.map((x) => x.id ?? x.name));
      },
      onLoadedMemories: (items) => {
        memories.push(...items.map((x) => x.id));
      },
      onContextEvent: (e) => {
        if (e.kind === 'context_selection') selections.push(e);
      },
      onFunctionCall: (e) => {
        steps.push(e.qualifiedName);
      },
      actorTurnCallback: (e) => {
        turns.push(e.stage ?? 'unknown');
        if (flags.has('--trace'))
          debug.push({
            stage: e.stage,
            code: e.code?.slice(0, 1800),
            error: e.isError,
          });
      },
    }
  );
  const task =
    count === 0
      ? 'Compute 28 plus 13. All information is here.'
      : `Compute the live settlement for active account ${account}. Use the Settlement formula guide and the current account credit from memory. Start with ledger reference X41, read each live entry exactly once following nextRef until empty. Return only the final settlement amount.`;
  const expected =
    count === 0
      ? 41
      : units.slice(0, count).reduce((a, b) => a + b, 0) * multiplier - credit;
  const start = Date.now();
  let answer: number | undefined;
  let error: string | undefined;
  try {
    answer = (
      await program.forward(
        luna,
        { task },
        {
          stream: false,
          usageContext: { runId },
          abortSignal: AbortSignal.timeout(300000),
        }
      )
    ).answer;
  } catch (e) {
    error = e instanceof Error ? e.name : 'unknown';
  }
  const valid =
    !error && invalid === 0 && read === count && answer === expected;
  const actualProvider = mode === 'jev' ? 'Typesafe' : 'OpenAI Decisions';
  const verified =
    calls.some((c) => c.provider === 'OpenAI') &&
    (decisionOptions
      ? calls.some((c) => c.provider === actualProvider) &&
        selections.length === 1 &&
        selections[0]?.kind === 'context_selection' &&
        ['selected', 'unneeded'].includes(selections[0].outcome)
      : calls.every((c) => c.provider === 'OpenAI') && selections.length === 0);
  console.log(
    JSON.stringify({
      verified,
      kind,
      seed,
      mode,
      valid,
      ms: Date.now() - start,
      expected,
      answer,
      error,
      read,
      invalid,
      turns,
      steps,
      skills,
      memories,
      selections,
      calls,
      ...(flags.has('--trace') ? { debug } : {}),
    })
  );
  if (!valid || !verified) process.exitCode = 1;
}
const tasks = [
  ['short', 0],
  ['long', 0],
  ['empty', 0],
  ['short', 1],
  ['long', 1],
] as const;
for (const [index, [kind, seed]] of tasks.entries()) {
  if (flags.has('--short') && kind === 'long') continue;
  if (flags.has('--long') && kind !== 'long') continue;
  const shift = index % modes.length;
  await Promise.all(
    [...modes.slice(shift), ...modes.slice(0, shift)].map((m) =>
      run(kind, seed, m)
    )
  );
}

import {
  type AxAgentContextEvent,
  type AxAIService,
  agent,
  f,
  fn,
} from '../../src/ax/index.js';

// A new ledger per evaluation. The reference is single-use and the answer
// depends on the private guide and account credit as well as live rows.
export function settlement(
  kind: string,
  seed: number,
  decisionOptions?: { ai: Readonly<AxAIService> },
  trace = false
) {
  const ledger = settlementLedger(kind, seed, decisionOptions, trace);
  return { ...ledger, program: ledger.makeProgram('inspect') };
}

export function settlementLedger(
  kind: string,
  seed: number,
  decisionOptions?: { ai: Readonly<AxAIService> },
  trace = false
) {
  const selections: AxAgentContextEvent[] = [];
  const steps: string[] = [];
  const skills: string[] = [];
  const memories: string[] = [];
  const turns: string[] = [];
  const debug: unknown[] = [];
  const count = kind === 'long' ? 7 : kind === 'short' ? 1 : 0;
  const units = [13, 27, 6, 19, 34, 2, 17].map((x) => x + seed);
  const refs = ['X41', 'W37', 'K29', 'R51', 'P23', 'D62', 'V88'];
  if (seed >= 2) refs[0] = `X${41 + seed}`;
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
  let retries = 0;
  function makeProgram(resultPolicy: 'inspect' | 'data') {
    const readTool = { ...fetchRow, resultPolicy };
    return agent(
      'task:string -> answer:number "Only the requested numeric result."',
      {
        decisionOptions,
        skillsCatalog: seed ? skillsCatalog.toReversed() : skillsCatalog,
        memoriesCatalog: seed ? memoriesCatalog.toReversed() : memoriesCatalog,
        functions: seed
          ? [directory, archive, estimate, readTool]
          : [readTool, estimate, archive, directory],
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
          if (e.isError) retries++;
          turns.push(e.stage ?? 'unknown');
          if (trace)
            debug.push({
              stage: e.stage,
              code: e.code?.slice(0, 1800),
              error: e.isError,
            });
        },
      }
    );
  }
  const task =
    count === 0
      ? 'Compute 28 plus 13. All information is here.'
      : `Compute the live settlement for active account ${account}. Use the Settlement formula guide and the current account credit from memory. Start with ledger reference ${refs[0]}, read each live entry exactly once following nextRef until empty. Return only the final settlement amount.`;
  const expected =
    count === 0
      ? 41
      : units.slice(0, count).reduce((a, b) => a + b, 0) * multiplier - credit;

  return {
    makeProgram,
    // Trusted grader probes can exercise the same single-use handler offline.
    fetchRow,
    firstRef: refs[0]!,
    task,
    expected,
    count,
    turns,
    steps,
    selections,
    skills,
    memories,
    debug,
    stats: () => ({ read, invalid, retries }),
    grade: (answer: number | undefined) =>
      invalid === 0 && read === count && answer === expected,
  };
}

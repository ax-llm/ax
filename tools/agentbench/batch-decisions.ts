// Paid, synthetic, end-to-end evaluation. See README.md for flags and scoring.
import { readFileSync } from 'node:fs';
import {
  type AxAgentOptions,
  AxAIOpenAIModel,
  agent,
  ai,
  axGlobals,
  f,
  fn,
} from '../../src/ax/index.js';

type Arm = {
  mode: string;
  decisionOptions?: AxAgentOptions['decisionOptions'];
};
type Family = 'tickets' | 'notices' | 'harder';
type Fixture = {
  policy: string;
  question: string;
  choices: Record<string, string>;
  rows: [string, string][];
};

const fixtures: Record<Family, Fixture> = JSON.parse(
  readFileSync(new URL('./batch-tickets.json', import.meta.url), 'utf8')
);
const flags = new Set(process.argv.slice(2));
const { OPENAI_API_KEY, TYPESAFE_API_KEY } = process.env;
if (!flags.has('--live') || !OPENAI_API_KEY)
  throw new Error(
    'Use --live and set OPENAI_API_KEY to run the paid benchmark.'
  );
const withJev = flags.has('--with-jev');
if (withJev && !TYPESAFE_API_KEY)
  throw new Error('Set TYPESAFE_API_KEY for --with-jev.');

const luna = ai({
  name: 'openai',
  apiKey: OPENAI_API_KEY,
  config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 4096 },
});
const jev =
  withJev && TYPESAFE_API_KEY
    ? ai({ name: 'typesafe', apiKey: TYPESAFE_API_KEY })
    : undefined;
const openaiDecisions = flags.has('--with-openai-decisions')
  ? ai({
      name: 'openai-decisions',
      apiKey: OPENAI_API_KEY,
      config: { model: AxAIOpenAIModel.GPT6Luna },
    })
  : undefined;
const calls = new Map<
  string,
  { provider: string; model: string; input: number; output: number }[]
>();
axGlobals.onUsage = ({ context, ai: provider, model, tokens }) => {
  if (context?.runId)
    calls.get(context.runId)?.push({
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
  family: Family,
  seed: number,
  { mode, decisionOptions }: Arm
) {
  const { rows, policy, question, choices } = fixtures[family];
  // Odd strides permute these power-of-two fixtures. Keep original indices for grading.
  const n = seed === 3 ? 1 : rows.length;
  const ids = Array.from(
    { length: n },
    (_, i) => ([17, 11, 31, 7][seed]! * i + [3, 13, 9, 17][seed]!) % rows.length
  );
  const input = ids.map((id) => rows[id]![0]);
  // Isolate provider quality by keeping both the question and labels fixed.
  if (fixed && decisionOptions) {
    const program = agent('payload:json -> answer:string', {
      contextFields: ['payload'],
      decisionOptions,
    });
    const payload = {
      items: input,
      question: `${policy} ${question}`,
      choices,
    };
    const start = Date.now();
    let bad: number[] | undefined;
    let error: string | undefined;
    try {
      const result = await program.test(
        'const labels=await llmDecide(inputs.payload); await final("done",{labels})',
        { payload },
        { ai: luna, abortSignal: AbortSignal.timeout(65000) }
      );
      if (typeof result === 'string' || result.type !== 'final')
        throw new Error('Expected labels');
      const labels = (result.args[1] as { labels?: unknown })?.labels;
      if (!Array.isArray(labels) || labels.length !== n)
        throw new Error('Incomplete batch');
      bad = ids.filter((id, i) => labels[i] !== rows[id]![1]);
    } catch (e) {
      error = e instanceof Error ? e.name : 'unknown';
    }
    const valid = bad?.length === 0;
    console.log(
      JSON.stringify({
        family,
        seed,
        mode,
        n,
        ms: Date.now() - start,
        bad,
        valid,
        error,
      })
    );
    if (!valid) process.exitCode = 1;
    return;
  }

  const runId = [family, seed, mode].join('/');
  calls.set(runId, []);
  const allowed = Object.keys(choices);
  let offset = 0;
  let invalid = 0;
  let writes = 0;
  let turns = 0;
  let saved: readonly string[] | undefined;
  const read = fn('read')
    .namespace('desk')
    .description(
      'Read each page once in order. Set pageNumber to 1 for the first call. Stop on last=true. Text records are independent.'
    )
    .arg('pageNumber', f.number())
    .returnsField('records', f.string().array())
    .returnsField('last', f.boolean())
    .resultPolicy('data')
    .handler(({ pageNumber }) => {
      if (offset >= n || pageNumber !== 1 + offset / 8 || writes) {
        invalid++;
        throw new Error('Already read or out of order');
      }
      const records = input.slice(offset, offset + 8);
      offset += records.length;
      return { records, last: offset === n };
    })
    .build();
  const save = fn('save')
    .namespace('desk')
    .description(
      'Store exactly one label for each record in original order. Submit once after all reads. Returns the number of labels saved.'
    )
    .arg('labels', f.class(allowed).array())
    .returnsField('count', f.number())
    .handler(({ labels }) => {
      if (
        offset !== n ||
        writes ||
        labels.length !== n ||
        labels.some((x) => !allowed.includes(x))
      ) {
        invalid++;
        throw new Error(
          'Need a single submission with a label for each record in order.'
        );
      }
      saved = [...labels];
      writes++;
      return { count: saved.length };
    })
    .build();
  const program = agent(
    'task:string -> count:number "The count from the save receipt."',
    {
      functions: [read, save],
      decisionOptions,
      functionDiscovery: false,
      maxTurns: 16,
      maxSubAgentCalls: 8,
      actorTurnCallback: () => {
        turns++;
      },
    }
  );
  // Same task in every arm. The actor decides whether to use the helper.
  const task = `Use a single JavaScript loop with await to collect all pages in memory before doing the classification. Read every record in page order once. ${policy} ${question} Determine one label per record. Save the ordered list of labels with desk.save exactly once. Report the count returned by save.`;
  let answer: number | undefined;
  let error: string | undefined;
  const start = Date.now();
  try {
    answer = (
      await program.forward(
        luna,
        { task },
        {
          stream: false,
          usageContext: { runId },
          abortSignal: AbortSignal.timeout(110000),
        }
      )
    ).count;
  } catch (e) {
    error = e instanceof Error ? e.name : 'unknown';
  }
  const bad = ids.filter((id, i) => saved?.[i] !== rows[id]![1]);
  const valid =
    !error &&
    offset === n &&
    writes === 1 &&
    !invalid &&
    answer === n &&
    !bad.length;
  console.log(
    JSON.stringify({
      family,
      seed,
      mode,
      n,
      ms: Date.now() - start,
      offset,
      invalid,
      writes,
      answer,
      bad,
      turns,
      valid,
      error,
      calls: calls.get(runId),
    })
  );
  if (!valid) process.exitCode = 1;
}

const hard = flags.has('--harder');
const fixed = flags.has('--fixed');
const modes: Arm[] = fixed ? [] : [{ mode: 'luna' }];
const providers = [
  { mode: 'jev', reviewMode: 'review', service: jev },
  {
    mode: 'openai-decisions',
    reviewMode: 'openai-review',
    service: openaiDecisions,
  },
];
for (const { mode, service } of providers) {
  if (service) modes.push({ mode, decisionOptions: { ai: service } });
}
if (!flags.has('--no-review')) {
  for (const { reviewMode, service } of providers) {
    if (service)
      modes.push({
        mode: reviewMode,
        decisionOptions: { ai: service, reviewBelow: 0.95 },
      });
  }
}
if (!modes.length)
  throw new Error('--fixed requires --with-jev or --with-openai-decisions.');
const seeds = hard
  ? [0, 1, 2]
  : flags.has('--short')
    ? [3]
    : fixed
      ? [0, 1]
      : [0, 1, 3];
for (const seed of seeds) {
  const families: Family[] = hard
    ? ['harder']
    : seed % 2 === 0
      ? ['tickets', 'notices']
      : ['notices', 'tickets'];
  for (const family of families) {
    const order = [...modes.slice(seed), ...modes.slice(0, seed)];
    await Promise.all(order.map((mode) => run(family, seed, mode)));
  }
}

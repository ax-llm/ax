/**
 * Compares the executor's prompt layouts, 'fresh' (the default) and 'append',
 * on a real provider: answer accuracy, executor turns, prompt tokens and the
 * share of executor prompt tokens served from the provider's prompt cache.
 *
 * It costs money, so it prints an estimate and stops unless given --run.
 *
 *   npx tsx scripts/agent-prompt-layout-bench.ts                  # estimate only
 *   npx tsx scripts/agent-prompt-layout-bench.ts --run            # spend it
 *
 * Options (all optional):
 *   --provider anthropic|openai|google-gemini   (default anthropic)
 *   --model <id>                                 (default per provider)
 *   --tasks <n>        tasks per arm (default 12)
 *   --repeats <n>      runs of each task per arm (default 2)
 *   --max-turns <n>    executor turn limit (default 8)
 *   --price-in <usd>   price per million uncached prompt tokens
 *   --price-out <usd>  price per million completion tokens
 *   --seed <n>         task generator seed (default 7)
 *
 * Keys: ANTHROPIC_APIKEY, OPENAI_APIKEY or GOOGLE_APIKEY.
 *
 * Each task hands the agent a table of orders as a context field and asks a
 * question whose answer is computed here from the same rows, so accuracy is
 * exact. The executor explores the rows in the JavaScript runtime over
 * several turns, which is where the layouts differ. Both arms run with
 * context caching on, the tasks interleaved so neither arm warms the cache
 * for the other's prefix (the prompts differ from the first executor turn's
 * reply on).
 */

import {
  type AxAIService,
  AxJSRuntime,
  type AxTurnRecord,
  agent,
  ai,
} from '../src/ax/index.js';

type Provider = 'anthropic' | 'openai' | 'google-gemini';

const DEFAULTS: Record<
  Provider,
  { model: string; key: string; priceIn: number; priceOut: number }
> = {
  anthropic: {
    model: 'claude-haiku-4-5',
    key: 'ANTHROPIC_APIKEY',
    priceIn: 1,
    priceOut: 5,
  },
  openai: {
    model: 'gpt-5.4-mini',
    key: 'OPENAI_APIKEY',
    priceIn: 0.75,
    priceOut: 4.5,
  },
  'google-gemini': {
    model: 'gemini-2.5-flash',
    key: 'GOOGLE_APIKEY',
    priceIn: 0.3,
    priceOut: 2.5,
  },
};

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const provider = (arg('provider') ?? 'anthropic') as Provider;
if (!(provider in DEFAULTS)) {
  throw new Error(`unknown provider ${provider}`);
}
const defaults = DEFAULTS[provider];
const model = arg('model') ?? defaults.model;
const taskCount = Number(arg('tasks') ?? 12);
const repeats = Number(arg('repeats') ?? 2);
const maxTurns = Number(arg('max-turns') ?? 8);
const priceIn = Number(arg('price-in') ?? defaults.priceIn);
const priceOut = Number(arg('price-out') ?? defaults.priceOut);
const seed = Number(arg('seed') ?? 7);
const run = process.argv.includes('--run');

// ----- tasks -----

type Order = {
  id: number;
  customer: string;
  region: string;
  status: 'paid' | 'refunded' | 'pending';
  items: { sku: string; qty: number; price: number }[];
};
type Task = { question: string; orders: Order[]; answer: string };

function random(state: { value: number }): number {
  state.value = (state.value * 1103515245 + 12345) % 2147483648;
  return state.value / 2147483648;
}

const CUSTOMERS = ['acme', 'globex', 'initech', 'umbrella', 'hooli', 'stark'];
const REGIONS = ['north', 'south', 'east', 'west'];
const SKUS = ['bolt', 'nut', 'gear', 'spring', 'valve', 'pump', 'belt'];
const STATUSES: Order['status'][] = [
  'paid',
  'paid',
  'paid',
  'refunded',
  'pending',
];

function makeTask(index: number): Task {
  const state = { value: seed * 1000 + index };
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(random(state) * list.length)]!;
  const orders: Order[] = Array.from({ length: 120 }, (_, id) => ({
    id: id + 1,
    customer: pick(CUSTOMERS),
    region: pick(REGIONS),
    status: pick(STATUSES),
    items: Array.from({ length: 1 + Math.floor(random(state) * 4) }, () => ({
      sku: pick(SKUS),
      qty: 1 + Math.floor(random(state) * 9),
      price: 5 + Math.floor(random(state) * 95),
    })),
  }));
  const total = (order: Order) =>
    order.items.reduce((sum, item) => sum + item.qty * item.price, 0);
  const region = pick(REGIONS);
  const sku = pick(SKUS);
  switch (index % 3) {
    case 0: {
      const sums = new Map<string, number>();
      for (const order of orders) {
        if (order.status !== 'paid' || order.region !== region) continue;
        sums.set(
          order.customer,
          (sums.get(order.customer) ?? 0) + total(order)
        );
      }
      const [best] = [...sums.entries()].sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
      );
      return {
        question: `Which customer has the largest total of paid orders in the ${region} region? Answer with the customer name only.`,
        orders,
        answer: best?.[0] ?? 'none',
      };
    }
    case 1: {
      const qty = orders
        .filter((order) => order.status !== 'refunded')
        .flatMap((order) => order.items)
        .filter((item) => item.sku === sku)
        .reduce((sum, item) => sum + item.qty, 0);
      return {
        question: `How many units of ${sku} were ordered, leaving out refunded orders? Answer with the number only.`,
        orders,
        answer: String(qty),
      };
    }
    default: {
      const ids = orders
        .filter((order) => order.status === 'pending' && total(order) > 400)
        .map((order) => order.id);
      return {
        question:
          'How many pending orders have a total (quantity times price, summed over items) above 400? Answer with the number only.',
        orders,
        answer: String(ids.length),
      };
    }
  }
}

const tasks = Array.from({ length: taskCount }, (_, index) => makeTask(index));

// ----- estimate -----

// Rough sizes: the executor's system prompt and first message, the growth a
// turn adds, the distiller and the responder, and the reply lengths.
const BASE_PROMPT_TOKENS = 4500;
const TURN_GROWTH_TOKENS = 400;
const REPLY_TOKENS = 250;
const EXPECTED_TURNS = Math.min(5, maxTurns);
const runs = taskCount * repeats;
const executorPromptTokens = (turns: number) =>
  turns * BASE_PROMPT_TOKENS + (TURN_GROWTH_TOKENS * turns * (turns - 1)) / 2;
const perRunPrompt =
  executorPromptTokens(EXPECTED_TURNS) + 2 * BASE_PROMPT_TOKENS;
const perRunCompletion = (EXPECTED_TURNS + 2) * REPLY_TOKENS;
const worstPerRunPrompt =
  executorPromptTokens(maxTurns) + 2 * BASE_PROMPT_TOKENS;
const worstPerRunCompletion = (maxTurns + 2) * REPLY_TOKENS;
const cost = (prompt: number, completion: number) =>
  (prompt * priceIn + completion * priceOut) / 1_000_000;
const expected = 2 * runs * cost(perRunPrompt, perRunCompletion);
const worst = 2 * runs * cost(worstPerRunPrompt, worstPerRunCompletion);

console.log(
  [
    `Prompt layout benchmark: ${provider} ${model}`,
    `  ${taskCount} tasks x ${repeats} repeats x 2 layouts = ${2 * runs} agent runs`,
    `  up to ${2 * runs * (maxTurns + 2)} model calls (${maxTurns} executor turns, distiller, responder)`,
    `  prices: $${priceIn}/M prompt tokens, $${priceOut}/M completion tokens (cache discounts not counted)`,
    `  estimated cost: about $${expected.toFixed(2)}, at most about $${worst.toFixed(2)} if every run uses every turn`,
  ].join('\n')
);

if (!run) {
  console.log('\nNothing was sent. Pass --run to run it and spend this.');
  process.exit(0);
}

const apiKey = process.env[defaults.key];
if (!apiKey) throw new Error(`set ${defaults.key}`);

// ----- run -----

const llm = ai({
  name: provider,
  apiKey,
  config: { model },
} as never) as AxAIService;

type Tally = {
  runs: number;
  correct: number;
  failed: number;
  executorTurns: number;
  executorCalls: number;
  promptTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  completionTokens: number;
};
const newTally = (): Tally => ({
  runs: 0,
  correct: 0,
  failed: 0,
  executorTurns: 0,
  executorCalls: 0,
  promptTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  completionTokens: 0,
});
const tallies = { fresh: newTally(), append: newTally() };

async function runOnce(layout: 'fresh' | 'append', task: Task) {
  const tally = tallies[layout];
  const program = agent(
    'question:string, orders:json "the order rows" -> answer:string',
    {
      contextFields: ['orders'],
      runtime: new AxJSRuntime(),
      promptLayout: layout,
      maxTurns,
    }
  );
  const turns = new Set<number>();
  tally.runs++;
  try {
    const result = await program.forward(
      llm,
      { question: task.question, orders: task.orders },
      {
        contextCache: { cacheBreakpoint: 'after-examples' },
        onTurnRecord: (record: Readonly<AxTurnRecord>) => {
          const usage = record.usage;
          if (record.identity.stage === 'executor') {
            turns.add(record.identity.turn);
            tally.executorCalls++;
            tally.promptTokens += usage?.promptTokens ?? 0;
            tally.cacheReadTokens += usage?.cacheReadTokens ?? 0;
            tally.cacheCreationTokens += usage?.cacheCreationTokens ?? 0;
          }
          tally.completionTokens += usage?.completionTokens ?? 0;
        },
      }
    );
    const answer = String(result.answer ?? '')
      .trim()
      .toLowerCase()
      .replace(/[.\s]+$/, '');
    if (answer === task.answer.toLowerCase()) tally.correct++;
  } catch (error) {
    tally.failed++;
    console.log(
      `  ${layout} failed: ${(error as Error).message.split('\n')[0]}`
    );
  }
  tally.executorTurns += turns.size;
}

for (let repeat = 0; repeat < repeats; repeat++) {
  for (const [index, task] of tasks.entries()) {
    // Alternate which layout goes first, so time-of-day effects even out.
    const order: ('fresh' | 'append')[] =
      (index + repeat) % 2 === 0 ? ['fresh', 'append'] : ['append', 'fresh'];
    for (const layout of order) await runOnce(layout, task);
    console.log(`task ${index + 1}/${tasks.length}, repeat ${repeat + 1}`);
  }
}

const rows = (['fresh', 'append'] as const).map((layout) => {
  const t = tallies[layout];
  const uncached = t.promptTokens - t.cacheReadTokens;
  return {
    layout,
    accuracy: `${t.correct}/${t.runs}`,
    failed: t.failed,
    'turns/run': (t.executorTurns / t.runs).toFixed(2),
    'executor prompt tokens': t.promptTokens,
    'cache hit rate': t.promptTokens
      ? `${((100 * t.cacheReadTokens) / t.promptTokens).toFixed(1)}%`
      : 'n/a',
    'cache writes': t.cacheCreationTokens,
    'cost at list price ($)': cost(uncached, t.completionTokens).toFixed(2),
  };
});
console.table(rows);
console.log(
  'The cost column leaves out cached tokens, which providers bill at a discount, not for free.'
);

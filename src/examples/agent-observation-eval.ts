/**
 * Cross-task agent evaluation. All tools and effects are local fixtures; only
 * model requests use the network. Uses the normal agent discovery, context,
 * and direct-response defaults. Task success and execution cost are separate.
 *
 * npm run tsx src/examples/agent-observation-eval.ts
 * EVAL_MODELS=google-gemini:gemini-3.5-flash-lite,openai:gpt-6.1-sol \
 *   EVAL_REPEATS=2 npm run tsx src/examples/agent-observation-eval.ts
 *
 * Optional --models=..., --tasks=..., --repeats=N, --trace, and
 * --baseline=/absolute/path/to/baseline/dist/index.js. The baseline must expose
 * the same factory API. Both variants use identical fixture seeds and the same
 * provider client. Variant order alternates; each attempt gets a fresh agent.
 * JSONL records include every attempt, including failures and transient retries.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AxFunction, AxProgramUsage } from '../ax/index.js';
import * as candidate from '../ax/index.js';

type Ax = typeof candidate;
type Call = {
  name: string;
  args: unknown;
  kind: string;
  turnIndex: number;
  modelRequest: number;
};
type Turn = {
  stage: string;
  turn: number;
  code: string;
  output: string;
  isError: boolean;
  prompt: string;
};
type Fixture = {
  task: string;
  notes?: string;
  functions: AxFunction[];
  judge: (answer: string) => Record<string, boolean>;
  diagnostics?: () => Record<string, unknown>;
};
type Task = {
  id: string;
  create: (api: Ax, seed: number) => Fixture;
};

const args = process.argv.slice(2);
const option = (name: string, fallback?: string) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ??
  fallback;
const repeats = Math.max(
  1,
  Number(option('repeats', process.env.EVAL_REPEATS ?? '1')) || 1
);
const maxRetries = Math.max(0, Number(process.env.EVAL_RETRIES ?? '0') || 0);
const timeoutMs = Math.max(
  1000,
  Number(process.env.EVAL_TIMEOUT_MS ?? '180000') || 180000
);
const traceAll = args.includes('--trace') || process.env.EVAL_TRACE === '1';
const baselinePath = option('baseline', process.env.AX_OBSERVATION_BASELINE);
const variants: { name: string; api: Ax }[] = [
  {
    name: process.env.AX_OBSERVATION_EVAL_VARIANT ?? 'candidate',
    api: candidate,
  },
];
if (baselinePath) {
  variants.unshift({
    name: 'baseline',
    api: (await import(pathToFileURL(resolve(baselinePath)).href)) as Ax,
  });
}

// Use metadata rather than the new fluent method so the same fixtures also
// work against older factories, which ignore this optional result policy.
const data = (tool: AxFunction): AxFunction =>
  Object.assign(tool, { resultPolicy: 'data' as const });
const containsNumber = (answer: string, value: number) =>
  new RegExp(`(^|[^\\d])${value}([^\\d]|$)`).test(answer.replaceAll(',', ''));

const tasks: Task[] = [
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
                { id: `VIS-${seed}-L`, time: '15:00', audience: 'visitors' },
              ],
              note: 'The 09:00 slot is restricted to members; visitors cannot use it.',
            }))
            .build(),
          data(
            fn('book')
              .namespace('appointments')
              .description(
                'Book one appointment by its exact slot id. Returns the confirmation reference.'
              )
              .arg('slotId', f.string())
              .returns(f.object({ confirmation: f.string(), time: f.string() }))
              .handler(({ slotId: requested }) => {
                if (requested !== slotId) {
                  invalidWrites++;
                  throw new Error(
                    'That is not the earliest visitor appointment.'
                  );
                }
                bookings.push(requested);
                return { confirmation: receipt, time: '11:30' };
              })
              .build()
          ),
        ],
        judge: (answer) => ({
          bookedExactlyOnce: bookings.length === 1,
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

const requestedTasks = option('tasks', process.env.EVAL_TASKS)?.split(',');
const selectedTasks = requestedTasks
  ? tasks.filter((task) => requestedTasks.includes(task.id))
  : tasks;
if (
  selectedTasks.length === 0 ||
  requestedTasks?.some((id) => !tasks.some((task) => task.id === id))
)
  throw new Error(
    `Unknown task selection. Tasks: ${tasks.map((task) => task.id).join(', ')}`
  );

const modelSpecs = option(
  'models',
  process.env.EVAL_MODELS ??
    `google-gemini:${candidate.AxAIGoogleGeminiModel.Gemini35FlashLite},google-gemini:${candidate.AxAIGoogleGeminiModel.Gemini4Hydrogen}`
)!.split(',');
const lanes = modelSpecs.map((spec) => {
  const split = spec.indexOf(':');
  const provider = split < 0 ? 'google-gemini' : spec.slice(0, split);
  const model = split < 0 ? spec : spec.slice(split + 1);
  if (provider === 'google-gemini') {
    const apiKey =
      process.env.GOOGLE_APIKEY ??
      process.env.GEMINI_API_KEY ??
      process.env.GOOGLE_API_KEY;
    if (!apiKey)
      throw new Error('Set GOOGLE_APIKEY, GEMINI_API_KEY, or GOOGLE_API_KEY.');
    return {
      label: `${provider}:${model}`,
      llm: candidate.ai({
        name: 'google-gemini',
        apiKey,
        config: { model: model as candidate.AxAIGoogleGeminiModel },
      }),
    };
  }
  if (provider === 'openai') {
    const apiKey = process.env.OPENAI_APIKEY ?? process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('Set OPENAI_APIKEY or OPENAI_API_KEY.');
    return {
      label: `${provider}:${model}`,
      llm: candidate.ai({
        name: 'openai',
        apiKey,
        config: { model: model as candidate.AxAIOpenAIModel },
      }),
    };
  }
  throw new Error(`Unsupported provider: ${provider}`);
});

const transient =
  /ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed|network|terminated|529|overloaded/i;
const emit = (value: unknown) => console.log(JSON.stringify(value));
const records: Awaited<ReturnType<typeof runOnce>>[] = [];

async function runOnce(
  lane: (typeof lanes)[number],
  variant: (typeof variants)[number],
  task: Task,
  repeat: number,
  attempt: number
) {
  const seed = 101 + repeat * 17 + tasks.indexOf(task);
  const fixture = task.create(variant.api, seed);
  const calls: Call[] = [];
  const turns: Turn[] = [];
  const requests: { index: number; prompt: unknown }[] = [];
  // Usage is aggregated by model in AxGen, so its array length is not the
  // request count. Observe the actual service calls and preserve their prompts
  // to establish what the model could see before any subsequent tool action.
  const measuredLlm = new Proxy(lane.llm, {
    get(target, property, receiver) {
      if (property === 'chat') {
        return (...parameters: Parameters<typeof target.chat>) => {
          requests.push({
            index: requests.length + 1,
            prompt: structuredClone(parameters[0].chatPrompt),
          });
          return target.chat(...parameters);
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const a = variant.api.agent('task:string, notes?:string -> answer:string', {
    functions: fixture.functions,
    onFunctionCall: (call) => {
      calls.push({
        name: call.qualifiedName,
        args: call.args,
        kind: call.kind,
        turnIndex: turns.length,
        modelRequest: requests.length,
      });
    },
    actorTurnCallback: ({
      stage,
      turn,
      code,
      output,
      isError,
      chatLogMessages,
    }) => {
      turns.push({
        stage,
        turn,
        code,
        output,
        isError,
        prompt: (chatLogMessages ?? [])
          .filter((message) => message.role !== 'assistant')
          .map((message) => message.content)
          .join('\n'),
      });
    },
  });
  let answer = '';
  let error: string | undefined;
  const started = performance.now();
  try {
    const result = await a.forward(
      measuredLlm,
      {
        task: fixture.task,
        ...(fixture.notes ? { notes: fixture.notes } : {}),
      },
      { abortSignal: AbortSignal.timeout(timeoutMs) }
    );
    answer = result.answer;
  } catch (caught) {
    error =
      caught instanceof Error
        ? `${caught.name}: ${caught.message}`
        : String(caught);
  }
  const checks = fixture.judge(answer);
  const staged = a.getStagedUsage();
  const usage: AxProgramUsage[] = [
    ...(staged.ctx?.actor ?? []),
    ...(staged.ctx?.responder ?? []),
    ...staged.task.actor,
    ...staged.task.responder,
  ];
  const externalCalls = calls.filter((call) => call.kind !== 'internal');
  const uniqueCalls = new Set(
    externalCalls.map((call) => JSON.stringify([call.name, call.args]))
  );
  const tokens = usage.reduce(
    (sum, entry) => ({
      prompt: sum.prompt + (entry.tokens?.promptTokens ?? 0),
      completion: sum.completion + (entry.tokens?.completionTokens ?? 0),
      total: sum.total + (entry.tokens?.totalTokens ?? 0),
    }),
    { prompt: 0, completion: 0, total: 0 }
  );
  const record = {
    type: 'run',
    model: lane.label,
    variant: variant.name,
    task: task.id,
    repeat,
    attempt,
    seed,
    success: !error && Object.values(checks).every(Boolean),
    checks,
    metrics: {
      elapsedMs: Math.round(performance.now() - started),
      modelRequests: requests.length,
      actorTurns: turns.length,
      executorTurns: turns.filter((turn) => turn.stage === 'executor').length,
      toolCalls: externalCalls.length,
      repeatedIdenticalCalls: externalCalls.length - uniqueCalls.size,
      discoveryCalls: calls.filter((call) => call.name === 'discover').length,
      runtimeErrorTurns: turns.filter((turn) => turn.isError).length,
      tokens,
    },
    diagnostics: fixture.diagnostics?.(),
    answer,
    error,
  };
  emit(record);
  if (!record.success || traceAll) {
    emit({
      type: 'trace',
      model: lane.label,
      variant: variant.name,
      task: task.id,
      repeat,
      attempt,
      calls,
      turns,
      requests,
    });
  }
  return record;
}

emit({
  type: 'config',
  models: lanes.map((lane) => lane.label),
  variants: variants.map((variant) => variant.name),
  tasks: selectedTasks.map((task) => task.id),
  repeats,
  maxRetries,
  timeoutMs,
});
for (let repeat = 0; repeat < repeats; repeat++) {
  for (const task of selectedTasks) {
    for (const lane of lanes) {
      const ordered = repeat % 2 ? [...variants].reverse() : variants;
      for (const variant of ordered) {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          const record = await runOnce(lane, variant, task, repeat, attempt);
          const retry = Boolean(
            record.error && transient.test(record.error) && attempt < maxRetries
          );
          if (!retry) {
            records.push(record);
            break;
          }
          emit({
            type: 'retry',
            model: lane.label,
            variant: variant.name,
            task: task.id,
            repeat,
            attempt,
          });
        }
      }
    }
  }
}

for (const lane of lanes) {
  for (const variant of variants) {
    const runs = records.filter(
      (record) => record.model === lane.label && record.variant === variant.name
    );
    const average = (read: (record: (typeof runs)[number]) => number) =>
      runs.reduce((sum, record) => sum + read(record), 0) /
      Math.max(1, runs.length);
    emit({
      type: 'summary',
      model: lane.label,
      variant: variant.name,
      successes: runs.filter((record) => record.success).length,
      runs: runs.length,
      meanModelRequests: average((record) => record.metrics.modelRequests),
      meanToolCalls: average((record) => record.metrics.toolCalls),
      meanElapsedMs: average((record) => record.metrics.elapsedMs),
      meanTokens: average((record) => record.metrics.tokens.total),
    });
  }
}
if (records.some((record) => !record.success)) process.exitCode = 1;

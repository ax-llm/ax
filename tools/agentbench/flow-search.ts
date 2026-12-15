// Paid synthetic evaluation. Only numeric results and execution metadata are emitted.
import {
  type AxProgramUsage,
  AxAIOpenAIModel,
  ai,
  axGlobals,
  axModelInfoOpenAI,
  axModelInfoOpenAIDecisions,
  axApplyExecutionPlan,
  optimize,
} from '../../src/ax/index.js';
import { contextProviders } from './context-providers.js';
import { settlement } from './settlement.js';
const flags = new Set(process.argv.slice(2));
const { luna, modes } = contextProviders(flags);
const astra = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_API_KEY!,
  config: { model: AxAIOpenAIModel.GPT6Astra, maxTokens: 4096 },
});
type Sample = { kind: 'short' | 'long'; seed: number };
const pair = (seed: number): Sample[] => [
  { kind: 'short', seed },
  { kind: 'long', seed: seed + 1 },
];
const training = pair(2);
const validation = pair(4);
const test = [...pair(6), ...pair(8)];
const make = (
  { kind, seed }: Sample,
  decision?: (typeof modes)[number]['decisionOptions']
) => settlement(kind, seed, decision);
const fixtures = new Map(
  [...training, ...validation].map((s) => [make(s).task, s])
);
const examples = (rows: Sample[]) =>
  rows.map((s) => ({ input: { task: make(s).task } }));
function price({ ai, model, tokens: t }: AxProgramUsage) {
  if (!t || !['OpenAI', 'OpenAI Decisions'].includes(ai)) return undefined;
  const rate =
    ai === 'OpenAI Decisions'
      ? axModelInfoOpenAIDecisions[0]
      : axModelInfoOpenAI.find(
          (r) =>
            r.name === model ||
            (model.startsWith(`${r.name}-`) &&
              [AxAIOpenAIModel.GPT6Luna, AxAIOpenAIModel.GPT6Astra].includes(
                r.name as AxAIOpenAIModel
              ))
        );
  if (
    rate?.promptTokenCostPer1M === undefined ||
    rate.completionTokenCostPer1M === undefined
  )
    return undefined;
  return (
    (t.promptTokens * rate.promptTokenCostPer1M +
      t.completionTokens * rate.completionTokenCostPer1M +
      (t.cacheReadTokens ?? 0) *
        (rate.cacheReadTokenCostPer1M ?? rate.promptTokenCostPer1M) +
      (t.cacheCreationTokens ?? 0) *
        (rate.cacheWriteTokenCostPer1M ?? rate.promptTokenCostPer1M)) /
    1e6
  );
}
const print = (row: unknown) => console.log(JSON.stringify(row));
const bindings = { revision: 'settlement-v1', models: { luna } };
async function learn() {
  let fresh: ReturnType<typeof make>;
  const result = await optimize(make(training[0]!).program, {
    ...bindings,
    ai: astra,
    createProgram: ({ task }) => {
      fresh = make(fixtures.get(task)!);
      return fresh.program;
    },
    examples: examples(training),
    validationExamples: examples(validation),
    replaySafe: true,
    objective: 'cost',
    constraints: {
      minQuality: 1,
      maxQualityRegression: 0,
      requiredPaths: ['root/executor'],
    },
    price(report) {
      return report.usage.reduce((sum, u) => {
        const usd = price(u);
        if (usd === undefined)
          throw new Error(`No pricing for ${u.ai}/${u.model}`);
        return sum + usd;
      }, 0);
    },
    metric(prediction, _example, reports) {
      const pass = fresh.grade(prediction.answer);
      print({
        phase: 'search',
        pass,
        calls: reports.flatMap((r) => r.usage.map((u) => u.model)),
        ...fresh.stats(),
      });
      return Number(pass);
    },
    budget: { maxEvaluations: 20 },
    abortSignal: AbortSignal.timeout(900000),
  });
  print({ phase: 'selection', ...result });
  return result.plan;
}
const usage = new Map<string, AxProgramUsage[]>();
axGlobals.onUsage = ({ context, ai, model, tokens }) => {
  if (context?.runId) usage.get(context.runId)?.push({ ai, model, tokens });
};
const plan = flags.has('--baselines') ? undefined : await learn();
async function evaluate(
  s: Sample,
  { mode, decisionOptions }: (typeof modes)[number]
) {
  const task = make(s, decisionOptions);
  const { program } = task;
  const bound =
    mode === 'optimized' && plan
      ? axApplyExecutionPlan(program, plan, bindings)
      : program;
  const calls: AxProgramUsage[] = [];
  const runId = `${mode}/${s.seed}`;
  usage.set(runId, calls);
  const start = performance.now();
  let answer: number | undefined;
  let error: string | undefined;
  try {
    answer = (
      await bound.forward(
        ['astra', 'optimized'].includes(mode) ? astra : luna,
        { task: task.task },
        { usageContext: { runId }, abortSignal: AbortSignal.timeout(180000) }
      )
    ).answer;
  } catch (e) {
    error = e instanceof Error ? e.name : 'unknown';
  }
  const ms = Math.round(performance.now() - start);
  const extra = [
    ...task.skills.filter((id) => id !== 'settlement'),
    ...task.memories.filter((id) => id !== 'active-credit'),
  ].length;
  const selections = task.selections.filter(
    (e) => e.kind === 'context_selection'
  );
  const verified =
    calls.some((c) => c.ai === 'OpenAI') &&
    (!decisionOptions ||
      (calls.some(
        (c) => c.ai === (mode === 'jev' ? 'Typesafe' : 'OpenAI Decisions')
      ) &&
        selections.some(
          (e) => e.outcome === 'selected' || e.outcome === 'unneeded'
        )));
  const usd = calls.map(price);
  const tokens = calls.reduce(
    (sum, c) => sum + (c.tokens?.totalTokens ?? 0),
    0
  );
  print({
    phase: 'test',
    ...s,
    mode,
    pass: task.grade(answer),
    error,
    verified,
    ms,
    tokens,
    usd:
      usd.length && usd.every((x) => x !== undefined)
        ? usd.reduce((a, b) => a + b, 0)
        : null,
    extra,
    ...task.stats(),
    tools: task.steps.length,
    turns: task.turns.length,
    models: calls.map((c) => c.model),
    decisions: selections.map((e) => e.outcome),
    fallback: mode === 'optimized' && !plan,
  });
}
for (const sample of test) {
  const configs = flags.has('--optimized-only')
    ? []
    : [...modes, { mode: 'astra', decisionOptions: undefined }];
  if (!flags.has('--baselines'))
    configs.push({ mode: 'optimized', decisionOptions: undefined });
  await Promise.all(configs.map((c) => evaluate(sample, c)));
}

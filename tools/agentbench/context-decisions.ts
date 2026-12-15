// Live synthetic workloads. Timing includes the agent, tool loop and responder.
import { axGlobals } from '../../src/ax/index.js';
import { settlement } from './settlement.js';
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
  const {
    program,
    task,
    expected,
    turns,
    steps,
    selections,
    skills,
    memories,
    debug,
    grade,
    stats,
  } = settlement(kind, seed, decisionOptions, flags.has('--trace'));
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
  const { read, invalid } = stats();
  const valid = !error && grade(answer);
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

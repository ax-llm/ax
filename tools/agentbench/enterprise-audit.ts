import {
  AxAgentClarificationError,
  type AxAgentContextEvent,
  type AxUsageEvent,
  agent,
  axGlobals,
} from '../../src/ax/index.js';
import { contextProviders } from './context-providers.js';
import { enterpriseMetrics } from './enterprise-metrics.js';
import {
  enterpriseTask,
  type Workload,
  workloads,
} from './enterprise-tasks.js';

const args = process.argv.slice(2);
const flags = new Set(args);
const single = args.find((a) => a.startsWith('--case='))?.slice(7);
const variant = args.find((a) => a.startsWith('--seed='))?.slice(7);
if (single && !workloads.some((w) => w === single))
  throw new Error('Unknown case');
if (variant !== undefined && !['0', '1'].includes(variant))
  throw new Error('Invalid seed');
const { luna, modes } = contextProviders(flags);
const usage = new Map<string, AxUsageEvent[]>();
axGlobals.onUsage = (e) => {
  if (e.context?.runId) usage.get(e.context.runId)?.push(e);
};
async function run(
  kind: Workload,
  seed: 0 | 1,
  { mode, decisionOptions }: (typeof modes)[number]
) {
  const implicit = flags.has('--implicit');
  const fixture = enterpriseTask(kind, seed, implicit);
  const runId = [kind, seed, mode].join('/');
  const calls: AxUsageEvent[] = [];
  usage.set(runId, calls);
  const selections: Extract<
    AxAgentContextEvent,
    { kind: 'context_selection' }
  >[] = [];
  const skills = new Set<string>();
  const memories = new Set<string>();
  const actions: string[] = [];
  const trace: unknown[] = [];
  let turns = 0;
  let errors = 0;
  let checkpoints = 0;
  const a = agent(
    'task:string -> answer:number "Return the requested numeric result."',
    {
      functions: fixture.functions,
      skillsCatalog: fixture.skills,
      memoriesCatalog: fixture.memories,
      functionDiscovery: true,
      decisionOptions,
      maxTurns: kind === 'reconcile' ? 42 : 14,
      maxSubAgentCalls: 12,
      onLoadedSkills: (xs) => {
        for (const x of xs) skills.add(x.id ?? x.name);
      },
      onLoadedMemories: (xs) => {
        for (const x of xs) memories.add(x.id);
      },
      onFunctionCall: (e) => {
        actions.push(e.qualifiedName);
        if (flags.has('--trace')) trace.push([e.qualifiedName, e.args]);
      },
      onContextEvent: (e) => {
        if (e.kind === 'context_selection') selections.push(e);
        if (e.kind === 'checkpoint_created') checkpoints++;
      },
      actorTurnCallback: (e) => {
        if (e.stage === 'executor') turns++;
        if (e.isError) errors++;
        if (flags.has('--trace'))
          trace.push([e.stage, e.code?.slice(0, 1200), e.output.slice(0, 450)]);
      },
    }
  );
  let answer: number | undefined;
  let question: string | undefined;
  let error: string | undefined;
  const start = Date.now();
  try {
    answer = (
      await a.forward(
        luna,
        { task: fixture.task },
        {
          stream: false,
          usageContext: { runId },
          abortSignal: AbortSignal.timeout(600000),
        }
      )
    ).answer;
  } catch (e) {
    if (e instanceof AxAgentClarificationError) question = e.question;
    else error = e instanceof Error ? e.name : 'unknown';
  } finally {
    fixture.close();
    usage.delete(runId);
  }
  const ms = Date.now() - start;
  const result = fixture.grade(answer, question);
  const provider = mode === 'jev' ? 'Typesafe' : 'OpenAI Decisions';
  const detail = calls.map(({ ai, model, tokens: t }) => ({
    ai,
    model,
    input: t.promptTokens,
    read: t.cacheReadTokens ?? 0,
    write: t.cacheCreationTokens ?? 0,
    output: t.completionTokens,
  }));
  const decisionCalls = calls.filter((c) => c.ai !== 'OpenAI');
  const verified =
    calls.some((c) => c.ai === 'OpenAI' && c.model === 'gpt-6-luna') &&
    (decisionOptions
      ? decisionCalls.length === 1 &&
        decisionCalls[0]!.ai === provider &&
        selections.length === 1 &&
        ['unneeded', 'selected'].includes(selections[0]!.outcome)
      : !decisionCalls.length && !selections.length);
  console.log(
    JSON.stringify({
      kind,
      implicit,
      seed,
      mode,
      ms,
      verified,
      ...result,
      error,
      turns,
      errors,
      checkpoints,
      skills: [...skills],
      memories: [...memories],
      actions,
      selections,
      required: fixture.relevant,
      ...enterpriseMetrics(
        detail,
        fixture.relevant,
        [...skills],
        [...memories],
        selections[0]
      ),
      calls: detail,
      ...(flags.has('--trace') ? { trace } : {}),
    })
  );
  if (!result.valid || !verified || error) process.exitCode = 1;
}
for (const seed of [0, 1] as const) {
  if (variant !== undefined && variant !== String(seed)) continue;
  for (const [index, kind] of workloads.entries()) {
    if (single && kind !== single) continue;
    if (flags.has('--short') && kind === 'reconcile') continue;
    if (flags.has('--long') && kind !== 'reconcile') continue;
    const shift = (index + seed) % modes.length;
    await Promise.all(
      [...modes.slice(shift), ...modes.slice(0, shift)].map((m) =>
        run(kind, seed, m)
      )
    );
  }
}

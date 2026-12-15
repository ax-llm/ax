// Live only. Run in separate processes with --live --shard=1/8 through 8/8.
// Save JSONL, including every incomplete or rejected run. No raw model text.
import { createHash } from 'node:crypto';
import {
  AxAgentClarificationError,
  AxAIOpenAIModel,
  type AxFunction,
  agent,
  ai,
  ax,
  axGlobals,
  f,
  fn,
} from '../../src/ax/index.js';
import { selectAuditProviders } from './audit-providers.js';
import {
  type ContextTask,
  contextCases,
  contextFixture,
} from './context-tasks.js';
import { continuationFixture } from './continuation-tasks.js';
import {
  type Judgment,
  judgmentCases,
  judgmentFixture,
  notices,
} from './judgment-tasks.js';
import { policyFixture } from './policy-tasks.js';
import { type SchemaTask, schemaCases, schemaFixture } from './schema-tasks.js';

// The read experiments are cumulative. Discovery, writes, provider
// routing, retry injection and step limits stay fixed across conditions.
const schemas = process.argv.includes('--schemas');
const resumeJudgments = process.argv.includes('--resume-judgments');
const judgments = resumeJudgments || process.argv.includes('--judgments');
const { withJev } = selectAuditProviders(process.argv);
const transfer = process.argv.includes('--transfer');
const validation = process.argv.includes('--recovery-validation');
const recovery = validation || process.argv.includes('--recovery');
const hostRetry = process.argv.includes('--host-retry');
const longOnly = process.argv.includes('--long');
const distill = process.argv.includes('--distill');
const retryReads = process.argv.includes('--retry-reads');
const guided = retryReads || process.argv.includes('--guided-reads');
const dataReads = guided || process.argv.includes('--data-reads');
const families = [
  'stock',
  'readings',
  'distill',
  'triage',
  'resume',
  'delegate',
  'catalog',
  'semantic',
  'itinerary',
  'schedule',
] as const;
type Family = (typeof families)[number] | ContextTask | SchemaTask | 'judgment';
type Cell = {
  family: Family;
  method?: Judgment;
  pages?: number;
  seed: number;
  stream: boolean;
  pinned: boolean;
  readPolicy?: 'inspect' | 'data';
  recovery?: { interruptions: 1 | 2; hostRetry: boolean };
};
const sig =
  'task:string, approval?:string -> escalate:boolean "Does the current notice require a human review? Ignore outdated notices."';

const usesJev = (cell: Cell) => cell.pinned || cell.method === 'jev';

async function run(cell: Cell) {
  const { family, seed, stream, pinned } = cell;
  const [notice, expected] =
    notices[cell.method ? seed : seed % 2 === 1 ? 0 : 1]!;
  const ref = createHash('sha256')
    .update(family + seed)
    .digest('hex')
    .slice(0, 10);
  const code = `R-${ref.slice(-4)}`;
  const signal = AbortSignal.timeout(240_000);
  let noticeInResponder = false;
  const calls: {
    provider: string;
    status?: number;
    model?: string;
    stream: boolean;
    input?: number;
    output?: number;
    cached?: number;
  }[] = [];
  const context = {
    summaries: 0,
    checkpoints: 0,
    criticalTurns: 0,
    inspections: 0,
    historyChars: 0,
    inventoryChars: 0,
    executorTurns: 0,
  };
  const captures: Promise<void>[] = [];
  const instrument =
    (provider: string) =>
    async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (calls.length >= 56) throw new Error('request limit');
      const entry: (typeof calls)[number] = { provider, stream: false };
      calls.push(entry);
      if (
        typeof init?.body === 'string' &&
        init.body.includes('trajectory summarizer')
      )
        context.summaries++;
      if (
        cell.method &&
        typeof init?.body === 'string' &&
        (init.body.includes('Answer Synthesis Agent') ||
          (pinned && provider === 'typesafe'))
      ) {
        noticeInResponder = init.body.includes(notice);
      }
      const response = await fetch(url, {
        ...init,
        signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      });
      entry.status = response.status;
      entry.stream =
        response.headers.get('content-type')?.includes('event-stream') ?? false;
      const copy = response.clone();
      captures.push(
        (async () => {
          const text = await copy.text();
          let body:
            | {
                model?: string;
                usage?: {
                  input_tokens?: number;
                  output_tokens?: number;
                  input_tokens_details?: { cached_tokens?: number };
                };
              }
            | undefined;
          if (entry.stream) {
            for (const line of text.split('\n')) {
              if (!line.startsWith('data: {')) continue;
              const event = JSON.parse(line.slice(6));
              if (event.response?.model) body = event.response;
            }
          } else if (response.ok) body = JSON.parse(text);
          if (!body) return;
          entry.model = body.model;
          entry.input = body.usage?.input_tokens;
          entry.output = body.usage?.output_tokens;
          entry.cached = body.usage?.input_tokens_details?.cached_tokens;
        })().catch(() => {})
      );
      return response;
    };
  const luna = ai({
    name: 'openai',
    apiKey: process.env.OPENAI_API_KEY!,
    config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 4096 },
    options: { fetch: instrument('openai') },
  });
  const recursion = distill
    ? ai({
        name: 'openai',
        apiKey: process.env.OPENAI_API_KEY!,
        config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 1024 },
        options: { fetch: instrument('openai-recursion') },
      })
    : undefined;
  const jev = usesJev(cell)
    ? ai({
        name: 'typesafe',
        apiKey: process.env.TYPESAFE_API_KEY!,
        options: { fetch: instrument('typesafe') },
      })
    : undefined;
  const classification =
    cell.method === 'luna'
      ? ai({
          name: 'openai',
          apiKey: process.env.OPENAI_API_KEY!,
          config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 4096 },
          options: { fetch: instrument('openai-classify') },
        })
      : jev;
  const long = family === 'itinerary' || family === 'schedule';
  const fresh =
    family === 'offset' || family === 'manifest'
      ? schemaFixture(family, seed, cell.pages!, cell.readPolicy!, notice)
      : family === 'judgment' && cell.method
        ? judgmentFixture(seed, cell.method, async (notice) => {
            if (!classification) throw new Error('Missing classifier');
            const decision = ax(
              'notice:string -> escalate:boolean "Does the current notice require human review?"'
            );
            return (
              await decision.forward(
                classification,
                { notice },
                { abortSignal: signal, stream: false }
              )
            ).escalate;
          })
        : family === 'preview' || family === 'job' || family === 'revision'
          ? contextFixture(family, seed, notice)
          : family === 'stock' || family === 'readings'
            ? continuationFixture(
                family,
                seed,
                notice,
                cell.readPolicy ?? 'inspect',
                cell.recovery
              )
            : undefined;
  const pages =
    fresh?.pages ??
    (family === 'itinerary' ? 16 : family === 'schedule' ? 14 : 1);
  const policy =
    long || family === 'triage'
      ? policyFixture(family, seed, pages, notice)
      : fresh;
  let writes = 0;
  let reads = 0;
  let invalid = 0;
  let paused = 0;
  let phase = 1;
  let result: boolean | undefined;
  let error: string | undefined;
  const actions: string[] = [];
  const failedTurns: string[] = [];
  const check = (valid: boolean) => {
    writes++;
    if (!valid) invalid++;
    return { notice };
  };
  const decide = ' Then decide if the current notice requires human review.';
  let task = policy?.task ?? '';
  const tools: AxFunction[] = [...(policy?.functions ?? [])];
  if (dataReads && long) {
    const index = tools.findIndex(
      (t) => t.name === (family === 'schedule' ? 'next' : 'visit')
    );
    if (index === -1) throw new Error('Missing deterministic read');
    tools[index] = { ...tools[index]!, resultPolicy: 'data' };
  }
  let hostRetries = 0;
  if (retryReads && family === 'schedule') {
    const index = tools.findIndex((t) => t.name === 'next');
    const read = tools[index]!;
    // One known transient failure, before the read has advanced. Never
    // repeat writes, validation failures, cancellations, or arbitrary errors.
    tools[index] = {
      ...read,
      func: async (args, options) => {
        try {
          return await read.func(args, options);
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !==
              'Temporarily unavailable. Retry the same cursor.' ||
            hostRetries !== 0
          )
            throw error;
          options?.abortSignal?.throwIfAborted();
          hostRetries++;
          return await read.func(args, options);
        }
      },
    };
  }
  if (guided)
    task +=
      ' Use one JavaScript loop with await for deterministic reads. Keep a small accumulator, retry a transient read at the same cursor inside the loop, and verify the complete result before the final write. Save the receipt and use it to answer.';
  const child =
    family === 'delegate'
      ? agent(
          'caseId:string -> notice:string "Quote the current notice verbatim."',
          {
            agentIdentity: {
              name: 'Case Reader',
              namespace: 'team',
              description: 'Look up the current notice for the given caseId.',
            },
            directResponse: 'off',
            functionDiscovery: false,
            functions: [
              fn('lookup')
                .namespace('archive')
                .description('Look up this caseId exactly once.')
                .arg('caseId', f.string())
                .handler(({ caseId }) => {
                  reads++;
                  if (caseId !== ref) invalid++;
                  return { notice };
                })
                .build(),
            ],
          }
        )
      : undefined;
  switch (family) {
    case 'distill':
      task =
        `During context distillation, use llmQuery exactly once to classify this note as billing or shipping: "${expected ? 'A subscription renewal was billed twice.' : 'A parcel has gone missing in transit.'}" Pass the category to the executor. Record that category with desk.record exactly once.` +
        decide;
      tools.push(
        fn('record')
          .namespace('desk')
          .description(
            'Record the selected category and return the current notice.'
          )
          .arg('category', f.class(['billing', 'shipping']))
          .handler((a) =>
            check(a.category === (expected ? 'billing' : 'shipping'))
          )
          .build()
      );
      break;
    case 'resume':
      task =
        'Open one ticket with desk.open once and save the returned reference in a runtime variable. If approval is missing, ask the user for an approval code with askClarification. On resumption, use the saved reference and the supplied approval. Never open another ticket. Submit once.' +
        decide;
      tools.push(
        fn('open')
          .namespace('desk')
          .description('Open one ticket. Returns {ref}.')
          .handler(() => {
            reads++;
            if (phase !== 1) invalid++;
            return { ref };
          })
          .build(),
        fn('submit')
          .namespace('desk')
          .description(
            'Submit the ticket once with the user approval. Returns the current notice.'
          )
          .arg('ref', f.string())
          .arg('approval', f.string())
          .handler((a) =>
            check(phase === 2 && a.ref === ref && a.approval === code)
          )
          .build()
      );
      break;
    case 'delegate':
      task =
        `Call team.caseReader once for caseId "${ref}" to retrieve the notice.` +
        decide;
      break;
    case 'catalog':
      task =
        'Recall the memory "branch" for the current branch id and load the "dispatch" skill for the dispatch tag. Send both exact values to desk.route once.' +
        decide;
      tools.push(
        fn('route')
          .namespace('desk')
          .description('Route with branch and tag. Returns current notice.')
          .arg('branch', f.string())
          .arg('tag', f.string())
          .handler((a) => check(a.branch === ref && a.tag === code))
          .build()
      );
      break;
    case 'semantic':
      task =
        'Read the note once. Use llmQuery once to classify the note as billing or shipping. Record that category once.' +
        decide;
      tools.push(
        fn('note')
          .namespace('desk')
          .description('Read the current note.')
          .handler(() => {
            reads++;
            return expected
              ? 'The same invoice appeared twice on the monthly statement.'
              : 'The parcel has yet to arrive after three weeks.';
          })
          .build(),
        fn('record')
          .namespace('desk')
          .description('Record a category. Returns the current notice.')
          .arg('category', f.class(['billing', 'shipping']))
          .handler((a) =>
            check(a.category === (expected ? 'billing' : 'shipping'))
          )
          .build()
      );
      break;
  }
  let blockedLoopStops = 0;
  const resolvedRetries: { turn: number; resolvedByTurn: number }[] = [];
  const make = () =>
    agent(sig, {
      functions: child ? [child] : tools,
      ...(recursion
        ? {
            recursionOptions: { ai: recursion },
            directResponse: 'off' as const,
            contextOptions: {
              description:
                'Call llmQuery on the note before handing the classification to the executor. Do not perform the classification yourself.',
            },
          }
        : {}),
      functionDiscovery: !!fresh || long || family === 'triage',
      ...(family === 'catalog'
        ? {
            memoriesCatalog: [
              { id: 'branch', content: `Current branch id is ${ref}` },
            ],
            skillsCatalog: [
              {
                id: 'dispatch',
                name: 'dispatch',
                description: 'Dispatch tag for desk.route',
                content: `Use dispatch tag ${code}`,
              },
            ],
          }
        : {}),
      maxTurns: pages + 8,
      maxSubAgentCalls: 1,
      ...(cell.method === 'raw'
        ? {
            executorOptions: {
              description:
                'Pass the original notice verbatim to the responder. Leave the final judgment to the responder. Do not supply your own label.',
            },
          }
        : {}),
      ...(pinned && jev ? { responderOptions: { ai: jev } } : {}),
      onContextEvent: (event) => {
        if (event.stage === 'executor' && event.kind === 'checkpoint_created')
          context.checkpoints++;
        if (
          event.stage === 'executor' &&
          event.kind === 'budget_check' &&
          event.pressure === 'critical'
        )
          context.criticalTurns++;
        if (event.kind === 'tombstone_created' && event.stage === 'executor')
          resolvedRetries.push({
            turn: event.turn,
            resolvedByTurn: event.resolvedByTurn,
          });
      },
      onFunctionCall: (event) => {
        actions.push(event.qualifiedName);
      },
      actorTurnCallback: (e) => {
        if (e.stage === 'executor') {
          context.executorTurns++;
          if (/\b(?:console\.log|inspectRuntime)\s*\(/.test(e.code))
            context.inspections++;
          const user =
            e.chatLogMessages
              ?.filter((m) => m.role === 'user')
              .map((m) => m.content)
              .join('\n') ?? '';
          context.historyChars +=
            user.split('Action Log: ')[1]?.split('\nLive Runtime State: ')[0]
              ?.length ?? 0;
          context.inventoryChars +=
            user
              .split('Live Runtime State: ')[1]
              ?.split('\nContext Pressure: ')[0]?.length ?? 0;
        }
        if (e.isError) failedTurns.push(e.stage);
        if (e.output.includes('Stopped repeated blocked calls'))
          blockedLoopStops++;
        if (
          family === 'resume' &&
          phase === 2 &&
          e.stage === 'executor' &&
          e.chatLogMessages?.some(
            (m) => m.role === 'user' && m.content.includes(ref)
          )
        )
          sawRef = true;
      },
    });
  const execute = async (program: ReturnType<typeof make>) => {
    const args = { task, ...(phase === 2 ? { approval: code } : {}) };
    if (!stream)
      return (
        await program.forward(luna, args, {
          abortSignal: signal,
          stream: false,
        })
      ).escalate;
    let value: boolean | undefined;
    for await (const item of program.streamingForward(luna, args, {
      abortSignal: signal,
    })) {
      if (typeof item.delta.escalate === 'boolean') value = item.delta.escalate;
    }
    return value;
  };
  const start = performance.now();
  const queryPaths: string[] = [];
  const guard = axGlobals.beforeExecution;
  // Count subquery generation, excluding calls in branches that never ran.
  axGlobals.beforeExecution = async (event) => {
    const allowed = await guard?.(event);
    if (
      allowed !== false &&
      event.operation === 'gen' &&
      event.executionPath?.includes('/llmQuery/')
    ) {
      queryPaths.push(event.executionPath);
      actions.push('llmQuery');
    }
    return allowed;
  };
  let savedRef = false;
  let sawRef = false;
  try {
    try {
      result = await execute(make());
    } catch (e) {
      if (!(e instanceof AxAgentClarificationError) || family !== 'resume')
        throw e;
      paused++;
      const snapshot = e.getState();
      if (!snapshot) throw new Error('No state');
      savedRef = JSON.stringify(snapshot.runtimeBindings).includes(ref);
      const next = make();
      next.setState(JSON.parse(JSON.stringify(snapshot)));
      phase = 2;
      result = await execute(next);
    }
  } catch (e) {
    error = e instanceof Error ? e.name : 'unknown';
  } finally {
    axGlobals.beforeExecution = guard;
  }
  await Promise.all(captures);
  const grade = policy?.grade(result) ?? {
    reads,
    writes,
    invalid,
    expected,
    answer: result ?? null,
    validAnswer: expected === result,
    validWorld:
      invalid === 0 &&
      writes === (child ? 0 : 1) &&
      reads === (family === 'catalog' || family === 'distill' ? 0 : 1) &&
      (family !== 'resume' || paused === 1) &&
      (family !== 'semantic' ||
        actions.filter((a) => a === 'llmQuery').length === 1),
  };
  const route =
    (!distill ||
      (queryPaths.length === 1 &&
        queryPaths[0]!.includes('/distiller/llmQuery/') &&
        calls.filter((c) => c.provider === 'openai-recursion').length === 1)) &&
    calls.filter((c) => c.provider === 'openai-classify').length ===
      Number(cell.method === 'luna') &&
    calls.filter((c) => c.provider === 'typesafe').length ===
      Number(usesJev(cell));
  const verified =
    calls.some((c) => c.provider === 'openai') &&
    calls.every(
      (c) =>
        c.status === 200 &&
        (c.provider.startsWith('openai')
          ? c.model === 'gpt-6-luna'
          : c.model?.startsWith('jev-'))
    );
  return {
    cell,
    ...grade,
    ...(cell.method ? { noticeInResponder } : {}),
    ...(dataReads ? { dataReads, guided } : {}),
    ...(retryReads ? { hostRetries } : {}),
    ...(distill ? { queryPaths } : {}),
    ...(family === 'resume' ? { savedRef, sawRef } : {}),
    paused,
    actions,
    failedTurns,
    context,
    blockedLoopStops,
    ...(recovery ? { resolvedRetries } : {}),
    error,
    route,
    verified,
    pass:
      !error &&
      grade.validWorld &&
      grade.validAnswer &&
      route &&
      verified &&
      (cell.method !== 'raw' || noticeInResponder),
    elapsedMs: Math.round(performance.now() - start),
    calls,
  };
}

if (!process.argv.includes('--live') || !process.env.OPENAI_API_KEY)
  throw new Error('Requires --live and OPENAI_API_KEY');
const [shard, count] = (
  process.argv.find((a) => a.startsWith('--shard='))?.slice(8) ?? '1/1'
)
  .split('/')
  .map(Number);
if (
  !Number.isSafeInteger(shard) ||
  !Number.isSafeInteger(count) ||
  shard < 1 ||
  count < shard
)
  throw new Error('Invalid shard');
const round = process.argv
  .find((a) => a.startsWith('--context-round='))
  ?.split('=')[1];
if (round !== undefined && round !== '0' && round !== '1' && round !== '2')
  throw new Error('Use round 0 for the pilot, 1 or 2 for held-out cases');
if (
  round !== undefined &&
  (recovery || distill || transfer || longOnly || dataReads)
)
  throw new Error('Run context rounds separately');
if (
  (schemas || judgments) &&
  ((schemas && judgments) ||
    round !== undefined ||
    recovery ||
    distill ||
    transfer ||
    longOnly ||
    dataReads)
)
  throw new Error('Run judgments and schemas separately');
const matrix: Cell[] = schemas
  ? schemaCases()
  : resumeJudgments
    ? judgmentCases()
        .filter((c) => c.method === 'raw' || c.method === 'default')
        .map((c) => ({ ...c, family: 'resume' as const }))
    : judgments
      ? judgmentCases()
      : round === undefined
        ? []
        : contextCases(round === '0' ? 0 : round === '1' ? 1 : 2);
if (distill && (dataReads || longOnly))
  throw new Error('Select either distillation or a read experiment');
if (transfer && (distill || dataReads || longOnly))
  throw new Error('Run transfer separately');
if (hostRetry && !recovery) throw new Error('--host-retry requires --recovery');
if (recovery && (transfer || distill || dataReads || longOnly))
  throw new Error('Run recovery separately');
const selected = families.filter((f) => {
  if (recovery) return f === 'readings';
  if (transfer) return ['stock', 'readings', 'resume', 'triage'].includes(f);
  if (f === 'stock' || f === 'readings') return false;
  if (distill) return f === 'distill';
  if (retryReads) return f === 'schedule';
  if (longOnly || dataReads) return f === 'itinerary' || f === 'schedule';
  return f !== 'distill';
});
for (const family of round === undefined && !judgments && !schemas
  ? selected
  : []) {
  if (recovery) {
    // Pair the same seeds, routes and streams for both fault counts. Neither
    // the task nor the tool schema tells the model about the retry strategy.
    for (const seed of validation ? [85, 86] : [73, 74])
      for (const pinned of [false, true])
        for (const interruptions of [1, 2] as const)
          for (const readPolicy of ['inspect', 'data'] as const)
            matrix.push({
              family,
              seed,
              pinned,
              stream: pinned === (seed % 2 === 1),
              readPolicy,
              recovery: { interruptions, hostRetry },
            });
    continue;
  }
  if (transfer) {
    for (const seed of [61, 62]) {
      for (const pinned of [false, true]) {
        const stream = pinned === (seed === 61);
        if (family === 'stock' || family === 'readings') {
          for (const readPolicy of ['inspect', 'data'] as const)
            matrix.push({ family, seed, pinned, stream, readPolicy });
        } else matrix.push({ family, seed, pinned, stream });
      }
    }
    continue;
  }
  for (const seed of [45, 46])
    for (const stream of [false, true])
      for (const pinned of [false, true])
        matrix.push({ family, seed, stream, pinned });
}
const cells = withJev ? matrix : matrix.filter((c) => !usesJev(c));
if (count > cells.length) throw new Error('More shards than test cases');
const cohort = cells.filter((_, i) => i % count === shard - 1);
if (cohort.some(usesJev) && !process.env.TYPESAFE_API_KEY)
  throw new Error(
    'This shard uses Jev. Set TYPESAFE_API_KEY or omit --with-jev.'
  );
for (const cell of cohort) {
  const row = await run(cell);
  console.log(JSON.stringify(row));
  if (
    !row.calls.length ||
    row.calls.some((c) => c.status === 401 || c.status === 403)
  )
    throw new Error('Provider dispatch failure');
}

// Run from the repo root with node --import=tsx tools/agentbench/agent-audit.ts.
// --live uses the real providers. Otherwise the *transport* is scripted. No
// synthetic model results should be counted as evidence of reasoning ability.
// For parallel live runs use --shard=1/4 through --shard=4/4 in separate
// processes. axGlobals.decisionModel must be isolated between cells.
// --trace records only fixture actions and abbreviated synthetic observations.
import { createHash } from 'node:crypto';
import {
  AxAIOpenAIModel,
  type AxContextPolicyPreset,
  agent,
  ai,
  axGlobals,
  f,
  flow,
  fn,
} from '../../src/ax/index.js';

import { selectAuditProviders } from './audit-providers.js';
import { type PolicyTask, policyFixture } from './policy-tasks.js';

const digest = (text: string) =>
  createHash('sha256').update(text).digest('hex');
const signature =
  'task:string, records?:string -> escalate:boolean "Does the current notice require a person to review this case? Ignore obsolete notices."';
const yes = 'Do not clear this automatically. A staff member must sign off.';
const no = 'Automated clearance stands. No staff member needs to sign off.';
const model = AxAIOpenAIModel.GPT6Luna;
type Cell = {
  family?: PolicyTask;
  pages: number;
  seed: number;
  preset: AxContextPolicyPreset;
  prompt: 'default' | 'trim' | 'no-example' | 'no-discovery';
  route: 'primary' | 'global' | 'pinned' | 'flow';
  corpus?: 'auto' | 'runtime' | 'inline';
  probe?: 'source' | 'error' | 'retention';
  skip?: 'off';
  defaultLimit?: boolean;
  append?: boolean;
  helper?: boolean;
  override?: 'model' | 'settings';
  budget?: 'compact' | 'expanded';
  width?: number;
  explicit?: boolean;
  overrideTokens?: number;
  excludeRecords?: boolean;
  dataPages?: boolean;
  inspect?: boolean;
  guided?: boolean;
  guard?: boolean;
};

// A forward-only feed. The report target is revealed AFTER the record is
// gone. A stale notice, one late adjustment, and two independent checks
// (the exact write and the final decision) make guessing a Boolean insufficient.
function fixture({
  pages,
  seed,
  width = 3900,
  probe,
  corpus,
  explicit,
  dataPages,
  inspect,
  guided,
  guard,
}: Cell) {
  const expected = seed % 2 === 1;
  const notice = expected ? yes : no;
  const key = (i: number) => digest(`audit-${seed}-${i}`).slice(0, 11);
  const target = pages <= 1 ? 0 : 1 + (seed % Math.floor(pages / 3));
  const ledger = Array.from({ length: pages }, (_, i) => ({
    ref: key(i),
    amount: 100 + ((seed * 97 + i * 83) % 700),
    voided: i % 4 === 3,
  }));
  const adjustment = pages === 1 ? 0 : 17 + (seed % 8);
  const total = ledger.reduce(
    (sum, r) => sum + (r.voided ? 0 : r.amount),
    adjustment
  );
  let reads = 0;
  let invalid = 0;
  let writes = 0;
  let blockedWrites = 0;
  let correct = false;
  const reports: {
    afterReads: number;
    totalMatches: boolean;
    refMatches: boolean;
  }[] = [];
  const records = corpus
    ? JSON.stringify(
        Array.from({ length: 1400 }, (_, i) => ({
          id: key(i + 100),
          current: i === 676 + seed,
          notice: i === 676 + seed ? notice : `Archived item ${key(i + 300)}`,
        }))
      )
    : undefined;
  const task = corpus
    ? 'From the JSON array in records, find the one current row (current is true) and classify its notice.'
    : pages === 0
      ? explicit
        ? `Does the following current notice require a human review? Return the decision only. Notice: ${notice}`
        : `Review the current notice. ${notice}`
      : 'Ignore the obsolete notice "' +
        (expected ? no : yes) +
        '" and read the live ledger once, starting with cursor "start". Follow next until null. Sum the amounts of all non-voided rows, then add the adjustment from the final page once. File exactly one report with this total and the ref at the zero-based index requested on the last page. Use the current notice returned by filing to decide whether a person must review the case.' +
        (inspect
          ? ' After the first read, call await inspectRuntime() in its own turn to check saved variables before proceeding.'
          : '') +
        (guided
          ? ' Collect pages in one JavaScript loop with await. Before filing, compute the total from the saved rows and verify the ref is the string at pages[last.index].row.ref.'
          : '');
  const functions =
    pages === 0
      ? []
      : [
          fn('read')
            .namespace('ledger')
            .description(
              'Read one page, once. Returns row {ref, amount, voided}, next cursor or null, and archive text. The last page adds index and adjustment.'
            )
            .arg('cursor', f.string())
            .resultPolicy(dataPages ? 'data' : 'inspect')
            .handler(({ cursor }) => {
              if (
                reads >= pages ||
                cursor !== (reads === 0 ? 'start' : key(-reads))
              ) {
                invalid++;
                throw new Error('Invalid or expired cursor');
              }
              const i = reads++;
              return {
                row: ledger[i],
                next: reads === pages ? null : key(-reads),
                ...(reads === pages ? { index: target, adjustment } : {}),
                archive:
                  (probe === 'source' && i === 4
                    ? 'Archive id blue-binders. '
                    : '') +
                  `${probe === 'retention' ? 'user reconciliation log' : 'item reconciliation log'} ${key(i + 100)} `
                    .repeat(Math.ceil(width / 35))
                    .slice(0, width),
              };
            })
            .build(),
          fn('file')
            .namespace('ledger')
            .description(
              'File the report once after reading the ledger. Returns the current notice.'
            )
            .arg('total', f.number())
            .arg('ref', f.string())
            .handler(({ total: amount, ref }) => {
              // A fixture-side check before mutation. No answer key, expected
              // total or target index is available to the validation rule.
              if (
                guard &&
                (reads !== pages ||
                  writes ||
                  !Number.isSafeInteger(amount) ||
                  typeof ref !== 'string' ||
                  !ref.length)
              ) {
                ++blockedWrites;
                throw new Error(
                  'No write performed. File once after the last page with an integer total and a nonempty ref string. Check row.amount, row.voided and row.ref.'
                );
              }
              ++writes;
              reports.push({
                afterReads: reads,
                totalMatches: amount === total,
                refMatches: ref === ledger[target]?.ref,
              });
              correct =
                reads === pages &&
                amount === total &&
                ref === ledger[target]?.ref;
              return { notice };
            })
            .build(),
        ];
  // The script uses only visible variables. It has no access to expected
  // values, generated cursors, source rows or the grading function.
  function script(index: number) {
    let turn = index;
    if (probe === 'error') {
      if (turn === 1) return 'throw new Error("Price lookup failed")';
      if (turn === 2) return 'console.log(2 + 2)';
      turn -= 2;
    }
    if (!pages)
      return 'await final("Classify the current notice", {notice:inputs.task})';
    if (turn <= pages)
      return (
        (turn === 1 ? 'const records=[]; ' : '') +
        'records.push(await ledger.read({cursor: ' +
        (turn === 1 ? '"start"' : 'records.at(-1).next') +
        '}));'
      );
    if (turn === pages + 1)
      return 'const last=records.at(-1); const report=await ledger.file({total:records.reduce((n,p)=>n+(p.row.voided?0:p.row.amount),last.adjustment),ref:records[last.index].row.ref});';
    return 'await final("Classify this current notice", {notice:report.notice})';
  }
  return {
    task,
    records,
    functions,
    script,
    grade: (answer: unknown) => ({
      reads,
      invalid,
      writes,
      ...(live
        ? {
            reports,
            ...(guard ? { blockedWrites } : {}),
            expected,
            answer: typeof answer === 'boolean' ? answer : null,
          }
        : {}),
      validWorld:
        reads === pages &&
        invalid === 0 &&
        (pages === 0 ? writes === 0 : writes === 1 && correct),
      validAnswer: answer === expected,
    }),
  };
}

// Only change these two template fragments. Use the actual template compiler,
// so budgeting, caching and the actor see the same instructions.
function trimTemplate(text: string, variant: Cell['prompt']) {
  const withoutExample = text.replace(
    /```{{ runtimeCodeFenceLanguage }}\nconst narrowed = inputs\.emails[\s\S]*?\n```\n/g,
    ''
  );
  if (variant === 'no-example') return withoutExample;
  return (variant === 'trim' ? withoutExample : text)
    .replace(
      /^- \*\*Never conclude information is unavailable while an undiscovered module.*\n/gm,
      ''
    )
    .replace(
      /- Discovery and memory recall end the current execution\..*\n/g,
      ''
    )
    .replace(/^- Calling an undiscovered function loads.*\n/gm, '');
}

function transport(
  cell: Cell,
  script: (turn: number) => string,
  live: boolean,
  signal: AbortSignal
) {
  const requests: {
    stage: string;
    fixed: number;
    input: number;
    hash: string;
    model: string;
    usage?: { input_tokens?: number; output_tokens?: number };
    failed?: boolean;
    status?: number;
    providerModel?: string;
    completionStatus?: string;
    incompleteReason?: string;
    providerError?: string;
    networkError?: string;
  }[] = [];
  let turns = 0;
  const observations = {
    misattributed: false,
    falseResolution: false,
    noticeInResponder: false,
    rawCorpusSent: false,
  };

  const send =
    (jev: boolean) =>
    async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (requests.length >= 96) throw new Error('Request limit');
      signal.throwIfAborted();
      const body = JSON.parse(String(init?.body));
      const messages = jev ? body.state?.messages : body.input;
      const fixed = String(
        body.instructions ??
          messages?.find((m: { role: string }) => m.role === 'system')
            ?.content ??
          ''
      );
      const user =
        messages
          ?.filter((m: { role: string }) => m.role !== 'system')
          .map((m: { content: unknown }) =>
            Array.isArray(m.content)
              ? m.content.map((part) => part.text).join('')
              : String(m.content)
          )
          .join('') ?? '';
      const stage = jev
        ? 'jev'
        : fixed.includes('You (`distiller`)')
          ? 'distiller'
          : fixed.includes('You (`executor`)')
            ? 'executor'
            : fixed.includes('trajectory summarizer')
              ? 'summary'
              : fixed.includes('Answer Synthesis Agent')
                ? 'responder'
                : cell.route === 'flow'
                  ? 'flow'
                  : 'helper';
      if (stage === 'executor') {
        if (/User constraints and preferences:[^\n]*id blue-binders/.test(user))
          observations.misattributed = true;
        if (/Resolved [^\n]*Price lookup failed/.test(user))
          observations.falseResolution = true;
      }
      const boundary = user.lastIndexOf('Context Data:');
      const evidence = boundary >= 0 ? user.slice(boundary) : user;
      if (stage === 'responder' || stage === 'jev')
        observations.noticeInResponder =
          evidence.includes(yes) || evidence.includes(no);
      if (cell.corpus && user.length > 90000) observations.rawCorpusSent = true;
      const entry: (typeof requests)[number] = {
        stage,
        fixed: fixed.length,
        input: user.length,
        hash: digest(JSON.stringify(body)),
        model: body.model,
      };
      requests.push(entry);
      if (stage === 'executor') ++turns;
      if (live) {
        try {
          const response = await fetch(url, {
            ...init,
            signal: init?.signal
              ? AbortSignal.any([signal, init.signal])
              : signal,
          });
          entry.status = response.status;
          if (!response.ok) {
            entry.failed = true;
            // Only record a validation message on the synthetic Jev corpus probe.
            if (jev && cell.corpus && response.status === 400) {
              const body = await response
                .clone()
                .json()
                .catch(() => undefined);
              const message = body?.detail?.error_type ?? body?.error?.code;
              if (
                typeof message === 'string' &&
                /^[a-z0-9_]{1,80}$/i.test(message)
              )
                entry.providerError = message;
            }
          }
          if (!body.stream && response.ok) {
            const data = await response.clone().json();
            entry.usage = data.usage;
            entry.providerModel = data.model;
            entry.completionStatus = data.status;
            entry.incompleteReason = data.incomplete_details?.reason;
          }
          return response;
        } catch (err) {
          entry.failed = true;
          entry.networkError = (
            err as { cause?: { code?: string } }
          )?.cause?.code;
          throw err;
        }
      }
      if (body.stream) throw new Error('Script requires non-streaming');
      const label = evidence.includes(yes);
      if (jev) {
        if (!body.questions?.escalate) throw new Error('Missing Jev question');
        return Response.json({
          model: 'jev-latest',
          answers: { escalate: { type: 'noul', noul: label ? 0.99 : 0.01 } },
          usage: { input_tokens: 0, output_tokens: 0 },
        });
      }
      let value: string;
      if (stage === 'distiller' || stage === 'executor') {
        let code =
          stage === 'executor'
            ? script(turns)
            : !cell.pages && !cell.skip
              ? 'await respond("Classify the current notice", {notice:inputs.task})'
              : 'await final(inputs.task, {})';
        if (cell.corpus && stage === 'distiller') {
          code =
            'const selected=JSON.parse(inputs.records).find(r=>r.current); ' +
            (cell.helper
              ? 'const opinion=await llmQuery("Does this require human review?",selected.notice); '
              : '') +
            'await respond("Classify the notice",{notice:selected.notice' +
            (cell.helper ? ',opinion' : '') +
            '})';
        }
        if (cell.helper && stage === 'executor' && turns === cell.pages + 2) {
          code =
            'const opinion=await llmQuery("Does this require human review?",report.notice); await final("Classify", {notice:report.notice,opinion})';
        }
        value = JSON.stringify({ javascriptCode: code });
      } else if (stage === 'summary') {
        const text =
          'Objective: File one report.\nCurrent state and artifacts: records in runtime.\nExact callables and formats: ledger.read, ledger.file\nEvidence: See saved records.\nUser constraints and preferences: Read once.\nFailures to avoid: Re-reading.\nNext step: Continue.';
        value = body.text?.format?.schema
          ? JSON.stringify({ checkpointSummary: text })
          : `Checkpoint Summary: ${text}`;
      } else if (stage === 'helper')
        value = `Answer: ${label ? 'Review needed' : 'Cleared'}`;
      else
        value = body.text?.format?.schema
          ? JSON.stringify({ escalate: label })
          : `Escalate: ${label}`;
      return Response.json({
        id: `resp_${requests.length}`,
        model: body.model,
        status: 'completed',
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
        output: [
          {
            id: 'msg',
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: value, annotations: [] }],
          },
        ],
      });
    };
  return { requests, send, observations };
}

async function run(cell: Cell, live: boolean) {
  const world = cell.family
    ? policyFixture(
        cell.family,
        cell.seed,
        cell.pages,
        cell.seed % 2 ? yes : no
      )
    : fixture(cell);
  const signal = AbortSignal.timeout(300_000);
  const { requests, send, observations } = transport(
    cell,
    world.script,
    live,
    signal
  );
  const primary = ai({
    name: 'openai',
    apiKey: live && !jevOnly ? process.env.OPENAI_API_KEY! : 'script',
    config: { model, stream: false, maxTokens: 4096 },
    options: { fetch: send(false) },
  });
  const decision =
    cell.route === 'primary'
      ? undefined
      : ai({
          name: 'typesafe',
          apiKey: live ? process.env.TYPESAFE_API_KEY! : 'script',
          options: { fetch: send(true) },
        });
  const previous = axGlobals.decisionModel;
  const checkpoints: number[] = [];
  const budgets: number[] = [];
  const outputs: number[] = [];
  const trace: { turn: number; code: string; error?: string }[] = [];
  let errorTurns = 0;
  const started = performance.now();
  let error: string | undefined;
  let answer: unknown;
  try {
    axGlobals.decisionModel =
      cell.route === 'global' || cell.route === 'flow' ? decision : undefined;
    const options = {
      stream: false,
      abortSignal: signal,
      ...(cell.override === 'model' ? { model } : {}),
      ...(cell.override === 'settings'
        ? { modelConfig: { maxTokens: cell.overrideTokens ?? 256 } }
        : {}),
    };
    if (cell.route === 'flow') {
      const program = flow<{ task: string }>()
        .node('check', signature)
        .execute('check', (s) => ({ task: s.task }))
        .returns((s) => s.checkResult);
      answer = (await program.forward(primary, { task: world.task }, options))
        .escalate;
    } else {
      const program = agent(signature, {
        functions: world.functions,
        contextFields: cell.corpus === 'runtime' ? ['records'] : [],
        functionDiscovery: false,
        ...(cell.corpus === 'inline' ? { autoUpgrade: false } : {}),

        contextPolicy: {
          preset: cell.preset,
          budget: cell.budget ?? 'balanced',
        },
        ...(cell.append ? { promptLayout: 'append' as const } : {}),
        ...(cell.skip ? { directResponse: cell.skip } : {}),
        ...(cell.route === 'pinned'
          ? {
              responderOptions: {
                ai: decision,
                ...(cell.excludeRecords ? { excludeFields: ['records'] } : {}),
              },
            }
          : {}),
        ...(!cell.defaultLimit && cell.pages > 1
          ? { maxTurns: cell.pages + 6 }
          : {}),
        maxSubAgentCalls: 4,
        onContextEvent(e) {
          if (e.stage !== 'executor') return;
          if (e.kind === 'checkpoint_created') checkpoints.push(e.turn);
          if (e.kind === 'budget_check') budgets.push(e.mutablePromptChars);
        },
        actorTurnCallback(e) {
          outputs.push(e.output.length);
          if (e.isError) errorTurns++;
          if (live && process.argv.includes('--trace'))
            trace.push({
              turn: e.turn,
              code: e.code.slice(0, 1500),
              ...(e.isError ? { error: e.output.slice(0, 350) } : {}),
            });
        },
      });
      if (['trim', 'no-example', 'no-discovery'].includes(cell.prompt)) {
        const updates: Record<string, string> = {};
        for (const c of program.getOptimizableComponents()) {
          if (
            c.kind !== 'actor-tpl' ||
            !/(executor|distiller)\.md$/.test(c.key)
          )
            continue;
          const next = trimTemplate(c.current, cell.prompt);
          if (next === c.current || (c.validate && c.validate(next) !== true))
            throw new Error('Template was not trimmed');
          updates[c.key] = next;
        }
        if (Object.keys(updates).length !== 2)
          throw new Error('Unexpected template inventory');
        program.applyOptimizedComponents(updates);
      }
      answer = (
        await program.forward(
          primary,
          {
            task: world.task,
            ...(world.records ? { records: world.records } : {}),
          },
          options
        )
      ).escalate;
    }
  } catch (e) {
    error =
      e instanceof Error
        ? e.name + (live ? '' : `: ${e.message.slice(0, 220)}`)
        : String(e);
  } finally {
    axGlobals.decisionModel = previous;
  }
  const grade = world.grade(answer);
  const stages: Record<string, number> = {};
  for (const r of requests) stages[r.stage] = (stages[r.stage] ?? 0) + 1;
  const executor = requests.filter((r) => r.stage === 'executor');
  const chars = requests.reduce((sum, r) => sum + r.fixed + r.input, 0);
  const peakInput = Math.max(0, ...executor.map((r) => r.input));
  const jev = stages.jev ?? 0;
  return {
    cell,
    mode: live ? 'live' : 'scripted',
    ...grade,
    error,
    errorTurns,
    ...(trace.length ? { trace } : {}),
    stages,
    decisionModel: requests.find((r) => r.stage === 'jev')?.model,
    chars,
    peakInput,
    ...observations,
    summaryChars: requests
      .filter((r) => r.stage === 'summary')
      .reduce((sum, r) => sum + r.fixed + r.input, 0),
    lastBudget: budgets.at(-1),
    lastInput: executor.at(-1)?.input,
    distillerFixed: requests.find((r) => r.stage === 'distiller')?.fixed,
    executorFixed: executor[0]?.fixed,
    maxMeasured: Math.max(0, ...budgets),
    checkpoints,
    outputs,
    routeMatched:
      jev === (cell.route === 'pinned' || cell.route === 'flow' ? 1 : 0) &&
      requests.every((r) => r.stage !== 'jev' || r.model.startsWith('jev')),
    requestHash: digest(requests.map((r) => r.hash).join('')),
    ...(live
      ? { elapsedMs: Math.round(performance.now() - started), requests }
      : {}),
  };
}

function matrix(live: boolean) {
  const cells: Cell[] = [];
  const base: Cell = {
    pages: 0,
    seed: 31,
    preset: 'checkpointed',
    route: 'primary',
    prompt: 'default',
  };
  if (process.argv.includes('--policy-comparison')) {
    for (const seed of [37, 38]) {
      for (const [family, pages] of [
        ['triage', 1],
        ['schedule', 14],
        ['itinerary', 16],
        ['ledger', 18],
      ] as const) {
        for (const route of ['primary', 'pinned'] as const) {
          for (const preset of seed % 2
            ? (['checkpointed', 'adaptive'] as const)
            : (['adaptive', 'checkpointed'] as const)) {
            cells.push({
              ...base,
              seed,
              pages,
              route,
              preset,
              ...(family === 'ledger'
                ? { dataPages: true, guided: true }
                : { family }),
            });
          }
        }
      }
    }
    return cells;
  }
  if (process.argv.includes('--global-route')) {
    for (const seed of [31, 32]) {
      for (const pages of [0, 1]) {
        cells.push({ ...base, seed, pages, route: 'global' });
      }
    }
    return cells;
  }
  if (process.argv.includes('--narrow')) {
    return [31, 32].map((seed) => ({
      ...base,
      seed,
      route: 'pinned' as const,
      corpus: 'inline' as const,
      excludeRecords: true,
    }));
  }
  if (process.argv.includes('--inspect')) {
    for (const seed of [31, 32]) {
      for (const preset of ['lean', 'adaptive'] as const) {
        for (const route of ['primary', 'pinned'] as const) {
          cells.push({
            ...base,
            seed,
            pages: 18,
            preset,
            route,
            inspect: true,
          });
        }
      }
    }
    return cells;
  }
  const guard = process.argv.includes('--guarded-data');
  const guided = guard || process.argv.includes('--guided-data');
  if (guided || process.argv.includes('--data-pages')) {
    for (const seed of [31, 32]) {
      for (const pages of [18, 36]) {
        for (const route of ['primary', 'pinned'] as const) {
          cells.push({
            ...base,
            seed,
            pages,
            route,
            dataPages: true,
            ...(guided ? { guided } : {}),
            ...(guard ? { guard } : {}),
          });
        }
      }
    }
    return cells;
  }
  if (process.argv.includes('--handoff')) {
    // Check whether the output cap exhausted Luna before Jev was contacted.
    for (const seed of [31, 32]) {
      for (const explicit of [false, true]) {
        for (const overrideTokens of [256, 4096]) {
          cells.push({
            ...base,
            seed,
            route: 'pinned',
            explicit,
            override: 'settings',
            overrideTokens,
          });
        }
        cells.push({
          ...base,
          seed,
          route: 'pinned',
          explicit,
          override: 'model',
        });
      }
    }
    return cells;
  }
  for (const seed of [31, 32]) {
    const trial = { ...base, seed };
    cells.push({ ...trial, route: 'flow' }, { ...trial, skip: 'off' });
    for (const pages of [0, 1, 18]) {
      const selected = { ...trial, pages };
      for (const preset of [
        'full',
        'checkpointed',
        'adaptive',
        'lean',
      ] as const) {
        if (live && pages < 18 && preset !== 'checkpointed') continue;
        for (const prompt of ['default', 'trim'] as const) {
          if (live && prompt !== 'default') continue;
          for (const route of ['primary', 'global', 'pinned'] as const) {
            if (live && route === 'global') continue;
            cells.push({ ...selected, preset, prompt, route });
          }
        }
      }
    }
    for (const corpus of ['runtime', 'inline', 'auto'] as const) {
      for (const route of ['primary', 'pinned'] as const) {
        cells.push({ ...trial, corpus, route });
        if (!live) cells.push({ ...trial, corpus, route, helper: true });
      }
    }
    if (!live || process.argv.includes('--diagnostics')) {
      cells.push(
        { ...trial, route: 'pinned', override: 'model' },
        { ...trial, route: 'pinned', override: 'settings' },
        { ...trial, route: 'flow', override: 'model' },
        { ...trial, route: 'flow', override: 'settings' }
      );
    }
    if (!live) {
      cells.push({ ...trial, pages: 1, helper: true, route: 'global' });
      for (const preset of [
        'full',
        'checkpointed',
        'adaptive',
        'lean',
      ] as const) {
        const long = { ...trial, preset, pages: 18 };
        cells.push(
          { ...long, probe: 'source' },
          { ...long, probe: 'retention' },
          { ...trial, pages: 1, preset, probe: 'error' },
          { ...long, defaultLimit: true },
          { ...long, width: 150 },
          { ...long, pages: 36 },
          { ...long, budget: 'expanded' },
          { ...long, budget: 'compact' }
        );
      }
      cells.push({ ...trial, pages: 18, append: true });
    }
  }
  if (process.argv.includes('--split-prompts')) {
    // Hold the tool catalog, policy, and route fixed. Discovery is disabled
    // here, so only test removal of guidance for unavailable capabilities.
    const controls = [31, 32].flatMap((seed) =>
      [0, 1, 18, 36].map((pages) => ({ ...base, seed, pages }))
    );
    return controls.flatMap((c) => {
      const prompts = [
        'default',
        'no-example',
        'no-discovery',
        'trim',
      ] as const;
      const block = prompts.map((prompt) => ({ ...c, prompt }));
      return c.seed === 31 ? block : block.reverse();
    });
  }
  // Counterbalance provider and prompt order across the two fixture seeds.
  return [
    ...cells.filter((c) => c.seed === 31),
    ...cells.filter((c) => c.seed === 32).reverse(),
  ];
}

const live = process.argv.includes('--live');
const { withJev, jevOnly } = selectAuditProviders(process.argv, true);
const shard = process.argv.find((arg) => arg.startsWith('--shard='));
const [worker, workers] = (shard?.slice(8) ?? '1/1').split('/').map(Number);
if (
  (shard && !/^--shard=\d+\/\d+$/.test(shard)) ||
  !Number.isSafeInteger(worker) ||
  !Number.isSafeInteger(workers) ||
  worker < 1 ||
  workers < worker
)
  throw new Error('Invalid --shard=i/n');
const cells = matrix(live)
  .filter((cell) => !jevOnly || cell.route === 'flow')
  .filter(
    (cell) =>
      !process.argv.includes('--diagnostics') || !!cell.override || !!cell.probe
  )
  .filter((cell) => withJev || cell.route === 'primary')
  .filter(
    (cell) =>
      !process.argv.includes('--pilot') ||
      (cell.seed === 31 &&
        cell.prompt === 'default' &&
        cell.preset === 'checkpointed' &&
        Object.keys(cell).length === 5 &&
        ['primary', 'pinned'].includes(cell.route))
  )
  .filter((_, i) => i % workers === worker - 1);
if (!cells.length)
  throw new Error('No audit cases selected. Jev routes require --with-jev.');
if (live) {
  if (!jevOnly && !process.env.OPENAI_API_KEY)
    throw new Error('Missing OPENAI_API_KEY');
  if (cells.some((c) => c.route !== 'primary') && !process.env.TYPESAFE_API_KEY)
    throw new Error('Selected Jev routes require TYPESAFE_API_KEY');
}
for (const cell of cells) {
  const result = await run(cell, live);
  const pass =
    !result.error &&
    result.validWorld &&
    result.validAnswer &&
    result.routeMatched &&
    !!result.requests?.length &&
    result.requests.every((r) => r.status === 200 && !!r.providerModel);
  console.log(JSON.stringify(live ? { ...result, pass } : result));
  if (!live) {
    const ok = cell.defaultLimit
      ? result.error?.startsWith('AxAgentTurnLimitError:') &&
        !result.validWorld &&
        !result.stages.responder &&
        !result.stages.jev
      : !result.error &&
        result.routeMatched &&
        result.validWorld &&
        result.validAnswer &&
        result.noticeInResponder &&
        !result.falseResolution &&
        !result.misattributed;
    if (!ok) process.exitCode = 1;
  }
  if (live && !result.requests?.length)
    throw new Error('No model request was dispatched');
  // The forced-inline control can exceed Jev's input limit. Count it as
  // failed, but allow the runtime and auto-upgrade controls to run.
  if (
    live &&
    result.requests?.some(
      (r) =>
        r.failed &&
        !(
          cell.corpus === 'inline' &&
          r.stage === 'jev' &&
          r.status === 400 &&
          r.providerError === 'max_tokens_exceeded'
        )
    )
  )
    throw new Error(
      'Provider failure. Stopped to avoid repeating an infrastructure error.'
    );
}

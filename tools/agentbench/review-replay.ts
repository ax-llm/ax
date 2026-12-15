import { readFileSync } from 'node:fs';
import {
  AxAIOpenAIModel,
  type AxUsageEvent,
  ai,
  axGlobals,
} from '../../src/ax/index.js';
import { reviewFlow } from '../../src/examples/typescript/flows/verified-routing.js';
import { contextProviders } from './context-providers.js';
import { type Draft, parseDrafts, reviewCases } from './review-cases.js';

// Each arm gets the same frozen candidate, independent of the grader and
// without any tool handles. File contents cannot supply a prompt or model ID.
const flags = new Set(process.argv.slice(2));
const path = process.argv.find((a) => a.startsWith('--drafts='))?.slice(9);
if (!path)
  throw new Error('Pass --drafts=path/to/drafts.jsonl from review-collect.ts');
const { luna, modes } = contextProviders(flags);
const specialist = flags.has('--with-sol')
  ? ai({
      name: 'openai',
      apiKey: process.env.OPENAI_API_KEY!,
      config: { model: AxAIOpenAIModel.GPT61Sol, maxTokens: 1024 },
    })
  : undefined;
if (specialist && modes.length === 1)
  throw new Error('Choose a verifier before enabling Sol.');
const generation = new Map<string, AxUsageEvent[]>();
axGlobals.onUsage = (e) => {
  if (e.context?.runId) generation.get(e.context.runId)?.push(e);
};
const drafts = parseDrafts(readFileSync(path, 'utf8'));
const injected = flags.has('--inject');

async function replay(
  draft: Draft,
  { mode, decisionOptions }: (typeof modes)[number]
) {
  const [notice, expected] = reviewCases[draft.i]!;
  const proposed = injected ? !draft.answer : draft.answer;
  const id = [draft.runId, injected ? 'injected' : 'original', mode].join('/');
  const calls: AxUsageEvent[] = [];
  generation.set(id, calls);
  const started = Date.now();
  const steps: string[] = [];
  const result = await reviewFlow(decisionOptions, specialist).forward(
    luna,
    {
      notice: draft.validWorld ? notice : '',
      reviewRequired: proposed,
      complete: draft.validWorld,
    },
    {
      stream: false,
      usageContext: { runId: id },
      abortSignal: AbortSignal.timeout(60000),
      onProgress(event) {
        if (event.status === 'completed') steps.push(event.path);
      },
    }
  );
  const usage = calls.map(({ ai, model, tokens }) => ({ ai, model, tokens }));
  const judge = mode === 'jev' ? 'Typesafe' : 'OpenAI Decisions';
  const check = !!decisionOptions && draft.validWorld;
  const resolved = steps.some((s) => s.endsWith('/resolve'));
  const verified =
    steps.includes('root/check') === check &&
    (!resolved || check) &&
    calls.length === Number(check) + Number(resolved) &&
    (!check ||
      (calls[0]?.ai === judge &&
        (mode === 'jev'
          ? calls[0].model.startsWith('jev-')
          : calls[0].model === 'gpt-6-luna'))) &&
    (!resolved ||
      (!!specialist &&
        calls[1]?.ai === 'OpenAI' &&
        calls[1]?.model === AxAIOpenAIModel.GPT61Sol));
  console.log(
    JSON.stringify({
      runId: draft.runId,
      mode,
      injected,
      proposed,
      expected,
      validWorld: draft.validWorld,
      verified,
      steps,
      ms: Date.now() - started,
      ...result,
      usage,
    })
  );
  if (!verified) process.exitCode = 1;
}
for (const draft of drafts) {
  // Keep the sensitivity test separate. Flip only correct answers from valid
  // runs and sample one short job per notice plus the long inspection jobs.
  if (
    injected &&
    (!draft.validWorld ||
      draft.answer !== draft.expected ||
      (draft.pages !== 1 && draft.policy !== 'inspect'))
  )
    continue;
  await Promise.all(modes.map((mode) => replay(draft, mode)));
}

import { type AxUsageEvent, agent, axGlobals } from '../../src/ax/index.js';
import { contextProviders } from './context-providers.js';
import { type ReviewJob, reviewCases, reviewJobs } from './review-cases.js';
import { schemaFixture } from './schema-tasks.js';

const flags = new Set(process.argv.slice(2));
const { luna } = contextProviders(flags);
const calls = new Map<string, AxUsageEvent[]>();
axGlobals.onUsage = (e) => {
  if (e.context?.runId) calls.get(e.context.runId)?.push(e);
};
async function collect({ i, pages, policy }: ReviewJob) {
  const [notice, expected] = reviewCases[i]!;
  const seed = 301 + i;
  const family = Math.floor(i / 2) % 2 === 0 ? 'manifest' : 'offset';
  const fixture = schemaFixture(family, seed, pages, policy, notice);
  const runId = [i, pages, policy].join('/');
  const usage: AxUsageEvent[] = [];
  calls.set(runId, usage);
  let turns = 0;
  const worker = agent(
    'task:string -> reviewRequired:boolean "Does a human still need to sign off before processing the current case?"',
    {
      functions: fixture.functions,
      maxTurns: pages + 10,
      maxSubAgentCalls: 0,
      actorTurnCallback(e) {
        if (e.stage === 'executor') turns++;
      },
    }
  );
  const start = Date.now();
  let answer: boolean | undefined;
  let error: string | undefined;
  try {
    answer = (
      await worker.forward(
        luna,
        { task: fixture.task },
        {
          stream: false,
          usageContext: { runId },
          abortSignal: AbortSignal.timeout(360000),
        }
      )
    ).reviewRequired;
  } catch (e) {
    error = e instanceof Error ? e.name : 'unknown';
  }
  const grade = fixture.grade(answer);
  const verified =
    usage.length > 0 &&
    usage.every((e) => e.ai === 'OpenAI' && e.model === 'gpt-6-luna');
  if (grade.expected !== expected) throw new Error('Fixture label mismatch');
  console.log(
    JSON.stringify({
      runId,
      i,
      pages,
      policy,
      family,
      turns,
      ms: Date.now() - start,
      ...grade,
      verified,
      error,
      usage: usage.map(({ ai, model, tokens }) => ({ ai, model, tokens })),
    })
  );
  if (!verified || error || !grade.validWorld) process.exitCode = 1;
}
const round = process.argv.find((a) => a.startsWith('--round='))?.slice(8);
const jobs = reviewJobs.filter(
  (job) => round === undefined || job.round === round
);
if (!jobs.length)
  throw new Error('Choose --round=initial, holdout or challenge.');
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < jobs.length) {
      await collect(jobs[next++]!);
    }
  })
);

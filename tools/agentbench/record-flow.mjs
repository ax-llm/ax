import { readFile, writeFile } from 'node:fs/promises';
import { summarizeFlowBenchmark } from '../../scripts/flow-benchmark.mjs';

const rows = (await readFile(process.argv[2], 'utf8'))
  .trim()
  .split('\n')
  .map(JSON.parse);
const reports = rows.filter((r) => r.phase === 'selection');
if (reports.length !== 1) throw new Error('Expected one selection report');
const { status, validation, trials, plan, evaluations, training } = reports[0];
// Retain public measurements only. Never serialize task text, callbacks,
// demonstrations, model credentials, traces or private responses.
const selection = {
  status,
  validation,
  evaluations,
  training,
  trials: trials.map(({ strategy, eligible, reason, score }) => ({
    models: strategy.models,
    eligible,
    reason,
    score,
  })),
  plan: plan && {
    physical: { default: { models: plan.physical.default.models } },
  },
};
const runs = rows
  .filter((r) => r.phase === 'test')
  .map(
    ({
      kind,
      seed,
      mode,
      pass,
      verified,
      ms,
      tokens,
      usd,
      extra,
      read,
      invalid,
      retries,
      tools,
      turns,
      models,
      decisions,
      fallback,
    }) => ({
      kind,
      seed,
      mode,
      pass,
      verified,
      ms,
      tokens,
      usd,
      extra,
      read,
      invalid,
      retries,
      tools,
      turns,
      models,
      decisions,
      fallback,
    })
  );
const report = { selection, runs };
summarizeFlowBenchmark(report);
await writeFile(
  'website/static/flow-measurements.json',
  `${JSON.stringify(report, null, 2)}\n`
);

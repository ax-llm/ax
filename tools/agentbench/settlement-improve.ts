// The live benchmark sends only synthetic tasks to OpenAI.
import assert from 'node:assert/strict';
import {
  AxAgentClarificationError,
  AxAgentTurnLimitError,
  AxAIOpenAIModel,
  type AxEnvironmentPolicy,
  type AxObjective,
  environment,
  minimize,
} from '../../src/ax/index.js';
import { contextProviders } from './context-providers.js';
import { settlementLedger } from './settlement.js';

type Ledger = ReturnType<typeof settlementLedger>;
type Input = { task: string };
type Reference = { amount: number; entries: number };
type Prediction = {
  answer: number | null;
};
const flags = new Set(process.argv.slice(2));
const print = (row: unknown) => console.log(JSON.stringify(row));

let spent = 0;
const budget = new AbortController();
const env = environment<Ledger, Input, Reference, Prediction>({
  name: 'Apply the current credit and guide after reading every ledger entry once',
  counts: { train: 4, validation: 6, test: 8 },
  setup: ({ seed }) =>
    settlementLedger(
      Math.floor(seed / 3) % 2 ? 'long' : 'short',
      seed ? seed + 30 : 0
    ),
  generateTask: ({ world }) => ({
    input: { task: world.task },
    expected: { amount: world.expected, entries: world.count },
  }),
  verify: ({ world, prediction, expected, diagnostics }) => {
    if (diagnostics) {
      assert.deepEqual(diagnostics.models, [AxAIOpenAIModel.GPT6Luna]);
      assert.ok(diagnostics.tokens && diagnostics.modelCalls);
      spent += diagnostics.tokens;
      if (spent > 1_000_000) {
        budget.abort();
        throw new Error('Reached one million tokens in this invocation');
      }
    }
    const { read, invalid } = world.stats();
    const answer = prediction.answer ?? undefined;
    const checks = {
      amount: answer === expected.amount,
      complete: read === expected.entries,
      noInvalidAccess: invalid === 0,
      guide: world.skills.includes('settlement'),
      credit: world.memories.includes('active-credit'),
    };
    assert.equal(
      world.grade(answer),
      checks.amount && checks.complete && checks.noInvalidAccess
    );
    return checks;
  },
  objectives: ({ diagnostics }): Record<string, AxObjective> =>
    diagnostics?.modelCalls
      ? { calls: minimize(diagnostics.modelCalls, 10) }
      : {},
});

// Trusted probes exercise the actual single-use ledger. The program never sees these labels.
const audit = await env.audit(
  [
    'reference',
    'wrong amount',
    'missing read',
    'duplicate read',
    'missing guide',
    'missing credit',
  ].map((name) => ({
    name,
    passes: name === 'reference',
    predict: async ({ world, expected }) => {
      if (name !== 'missing guide') world.skills.push('settlement');
      if (name !== 'missing credit') world.memories.push('active-credit');
      const read = world.fetchRow.func as (args: { ref: string }) => {
        nextRef: string;
      };
      let ref = world.firstRef;
      if (name !== 'missing read') {
        for (let i = 0; i < expected.entries; i++)
          ref = (await read({ ref })).nextRef;
        assert.equal(ref, '');
      }
      if (name === 'duplicate read') {
        await assert.rejects(
          async () => read({ ref: world.firstRef }),
          /next unused reference/
        );
      }
      return { answer: expected.amount + Number(name === 'wrong amount') };
    },
  }))
);
assert.equal(audit.failures.length, 0, 'Ledger verifier failed a probe');
print({ audit: audit.tested, failures: audit.failures.length });
if (!flags.has('--live')) process.exit(0);

const { luna } = contextProviders(new Set(['--live']));
const policy =
  (mode: 'inspect' | 'data'): AxEnvironmentPolicy<Ledger, Input, Prediction> =>
  async ({ world, input, runOptions }) => {
    try {
      return await world.makeProgram(mode).forward(luna, input, {
        ...runOptions,
        stream: false,
        abortSignal: AbortSignal.any([
          budget.signal,
          AbortSignal.timeout(180000),
        ]),
      });
    } catch (e) {
      if (
        e instanceof AxAgentTurnLimitError ||
        e instanceof AxAgentClarificationError
      )
        return { answer: null };
      throw e;
    }
  };

const split = flags.has('--test')
  ? 'test'
  : flags.has('--train')
    ? 'train'
    : 'validation';
const inspect = policy('inspect');
const data = policy('data');
const report = await env.compare(
  flags.has('--reverse') ? { data, inspect } : { inspect, data },
  { split, verifyPairs: true, concurrency: 4, diagnostics: true }
);
const summary = report.summary();
print(summary);
const baseline = summary.policies.find((r) => r.name === 'inspect')!;
const candidate = summary.policies.find((r) => r.name === 'data')!;
const before = baseline.diagnostics?.modelCalls;
const after = candidate.diagnostics?.modelCalls;
assert.ok(before && after);
// Reversing the order reverses the per-check direction in the report.
const regressed = Object.values(report[1]!.checkChanges).some(
  (c) => (flags.has('--reverse') ? c.improvements : c.regressions).length > 0
);
const improved =
  !regressed &&
  (candidate.passed > baseline.passed ||
    (candidate.passed === candidate.attempts && after * 5 <= before * 4));
print({
  split,
  improved,
  regressed,
  fewerCalls: 1 - after / before,
  first: report[0]!.name,
});
if (!improved) process.exitCode = 1;

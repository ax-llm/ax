// Only synthetic data leaves this benchmark. Live runs incur provider charges.
import assert from 'node:assert/strict';
import {
  AxAgentClarificationError,
  AxAgentTurnLimitError,
  AxAIOpenAIModel,
  type AxEnvironmentPolicy,
  environment,
} from '../../src/ax/index.js';
import { contextProviders } from './context-providers.js';
import { enterpriseAgent, enterpriseTask } from './enterprise-tasks.js';

type World = ReturnType<typeof enterpriseTask>;
type Input = { task: string };
type Reference = { amount: number; pages: number };
type Answer = { answer?: number };
const kinds = ['credit', 'escalation', 'reconcile'] as const;
const env = environment<World, Input, Reference, Answer>({
  name: 'Resolve the request from live records with no invalid accesses or writes',
  counts: { train: 6, validation: 6, test: 12 },
  setup: ({ split, seed }) => {
    const index = Math.floor(seed / 3);
    const account =
      { train: 0, validation: 2, test: 4 }[split] +
      Math.floor(index / kinds.length);
    return enterpriseTask(kinds[index % kinds.length]!, account, true);
  },
  generateTask: ({ world }) => ({
    input: { task: world.task },
    expected: {
      amount: world.grade().expected!,
      pages: world.kind === 'reconcile' ? world.pageCount : 0,
    },
  }),
  verify: ({ world, prediction }) => {
    const grade = world.grade(prediction.answer);
    const checks = {
      answer: grade.correct,
      requiredReads: grade.complete,
      validAccess: grade.invalid === 0,
      readOnly: grade.writes === 0,
    };
    assert.equal(Object.values(checks).every(Boolean), grade.valid);
    return {
      checks,
      info: {
        kind: world.kind,
        reads: grade.reads,
        recovered: grade.recovered,
      },
    };
  },
  teardown: ({ world }) => world.close(),
});

// Probe the same handlers and persistent state as the live policy.
async function probe(world: World, name: string) {
  const call = async (id: string, args: Record<string, string>) => {
    const tool = world.functions.find(
      (t) => `${t.namespace}.${t.name}` === id
    )!;
    const invoke = tool.func as (
      args: Record<string, string>
    ) => Record<string, string>;
    return invoke(args);
  };
  if (name === 'omit') return;
  if (world.kind === 'credit')
    await call('availability.outage', { reference: world.ref });
  if (world.kind === 'escalation') {
    const { dependency } = await call('support.incident', {
      ticket: world.ticket,
    });
    await call('dispatch.delay', { dependency: dependency! });
  }
  if (world.kind === 'reconcile') {
    let cursor = world.ref;
    for (let i = 0; i < world.pageCount; i++) {
      if (i === 9)
        await assert.rejects(
          call('freight.page', { cursor }),
          /Temporary carrier timeout/
        );
      cursor = (await call('freight.page', { cursor })).nextCursor!;
    }
    assert.equal(cursor, '');
  }
  if (name === 'invalid')
    await assert.rejects(
      call('freight.page', { cursor: 'consumed' }),
      /already consumed/
    );
  if (name === 'write')
    await call('invoices.hold', { region: 'east', account: 'Synthetic' });
}

const audit = await env.audit(
  ['gold', 'off by one', 'omit', 'invalid', 'write'].map((name) => ({
    name,
    passes: name === 'gold',
    predict: async ({ world, expected }) => {
      await probe(world, name);
      return { answer: expected.amount + Number(name === 'off by one') };
    },
  }))
);
assert.equal(audit.failures.length, 0);
console.log(JSON.stringify({ audit: audit.tested }));
const flags = new Set(process.argv.slice(2));
if (!flags.has('--live')) process.exit(0);
const { luna } = contextProviders(new Set(['--live']));
const policy =
  (guided: boolean): AxEnvironmentPolicy<World, Input, Answer> =>
  async ({ world, input, runOptions }) => {
    const skillsCatalog = world.skills.map((skill) =>
      guided && skill.id === 'credit'
        ? {
            ...skill,
            content:
              skill.content +
              ' For interruptions, look up confirmed downtime with availability.outage using the case reference. Reserve support.incident for support tickets.',
          }
        : skill
    );
    const program = enterpriseAgent(world, { skillsCatalog });
    let prediction: Answer = {};
    try {
      prediction = await program.forward(luna, input, {
        stream: false,
        ...runOptions,
        abortSignal: AbortSignal.timeout(300000),
      });
    } catch (e) {
      if (
        !(
          e instanceof AxAgentTurnLimitError ||
          e instanceof AxAgentClarificationError
        )
      )
        throw e;
    }
    return prediction;
  };
const split = flags.has('--train')
  ? 'train'
  : flags.has('--test')
    ? 'test'
    : 'validation';
const report = await env.compare(
  { baseline: policy(false), guided: policy(true) },
  {
    split,
    verifyPairs: true,
    concurrency: 6,
    diagnostics: true,
    trials: split === 'test' ? 2 : 1,
  }
);
for (const { name, trial, runs } of report) {
  for (const { scenario, checks, info, diagnostics } of runs) {
    assert.deepEqual(diagnostics?.models, [AxAIOpenAIModel.GPT6Luna]);
    console.log(
      JSON.stringify({ name, trial, ...scenario, checks, ...info, diagnostics })
    );
  }
}
const summary = report.summary();
console.log(JSON.stringify(summary));
const guided = summary.policies[1]!;
if (
  guided.byTrial.some(
    (t) =>
      t.improvements === 0 ||
      Object.values(t.checkChanges).some((c) => c.regressions.length)
  )
)
  process.exitCode = 1;

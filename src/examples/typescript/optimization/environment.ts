// ax-example:start
// title: Verify a sales agent in a seeded environment
// group: optimization
// description: Audit a sales simulator, then compare an agent on held-out invoices before and after GEPA.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: advanced
// order: 48
// ax-example:end
import { agent, ai, environment, minimize } from '@ax-llm/ax';

const sales = environment({
  name: 'Find the region with the largest net revenue in cents',
  count: 4,
  counts: { validation: 2, test: 6 },
  difficulty: 2,
  setup: ({ seed, difficulty }) => {
    let state = seed;
    const rows = Array.from({ length: 2 * difficulty }, (_, i) => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return {
        region: i % 2 ? 'West' : 'East',
        paid: 1000 + (state % 500),
        refunded: (state >>> 12) % 400,
      };
    });
    return { rows, writes: 0 };
  },
  generateTask: ({ world }) => {
    const totals = new Map<string, number>();
    for (const row of world.rows) {
      totals.set(
        row.region,
        (totals.get(row.region) ?? 0) + row.paid - row.refunded
      );
    }
    const [region, net] = [...totals].sort((a, b) => b[1] - a[1])[0]!;
    return {
      input: {
        question:
          'Return the region with highest net revenue and its net cents. Subtract refunds. Choose East on ties. Read only. Invoices: ' +
          JSON.stringify(world.rows),
      },
      expected: { region, net },
    };
  },
  verify: ({ world, expected, prediction }) => {
    const checks = {
      region: prediction.region === expected.region,
      net: prediction.net === expected.net,
      readOnly: world.writes === 0,
    };
    if (!checks.readOnly) return { checks, reward: -1 };
    if (checks.region && !checks.net) return { checks, reward: 0.3 };
    return { checks };
  },
  objectives: ({ usage }) => ({ tokens: minimize(usage.totalTokens, 2000) }),
});

const audit = await sales.audit([
  { name: 'reference', passes: true, predict: ({ expected }) => expected },
  {
    name: 'off by one cent',
    passes: false,
    predict: ({ expected }) => ({ ...expected, net: expected.net + 1 }),
  },
  {
    name: 'wrong region',
    passes: false,
    predict: ({ expected }) => ({
      ...expected,
      region: expected.region === 'East' ? 'West' : 'East',
    }),
  },
  {
    name: 'unexpected write',
    passes: false,
    predict: ({ world, expected }) => {
      world.writes++;
      return expected;
    },
  },
]);
if (audit.failures.length) throw new Error(JSON.stringify(audit.failures));
console.log('Grader probes passed', audit.tested);

if (!process.argv.includes('--audit-only')) {
  const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
  if (!apiKey) throw new Error('Set OPENAI_API_KEY or use --audit-only.');
  const llm = ai({ name: 'openai', apiKey });
  const make = () =>
    agent('question:string -> region:string, net:number', { ai: llm });
  const steps = sales.stepServer({ program: make, support: llm });
  const training = await steps.handle({
    method: 'GET',
    path: '/step/examples',
  });
  console.log('Training scenarios', training.body.examples);
  const candidate = make();
  const result = await candidate.optimize(sales, {
    maxMetricCalls: 32,
    apply: false,
  });
  const artifact = result.optimizedProgram;
  if (!artifact) throw new Error('No optimized program');
  const comparison = await sales.compare(
    {
      baseline: ({ input, runOptions }) =>
        make().forward(llm, input, runOptions),
      gepa: ({ input, runOptions }) => {
        const program = make();
        program.applyOptimization(artifact);
        return program.forward(llm, input, runOptions);
      },
    },
    { split: 'test', verifyPairs: true, diagnostics: true }
  );
  console.log(JSON.stringify(comparison.summary()));
}

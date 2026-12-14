// Offline, synthetic tickets. Exercise the real decision adapter without
// making a network request or delivering any external action.
import { ai, axCompareFlowModels, axFlowPolicy, flow } from '@ax-llm/ax';

const tickets = [
  { id: 'A', failures: 7, probability: 0.96, incident: true },
  { id: 'B', failures: 8, probability: 0.86, incident: true },
  { id: 'C', failures: 6, probability: 0.81, incident: false },
  { id: 'D', failures: 9, probability: 0.76, incident: true },
  { id: 'E', failures: 5, probability: 0.63, incident: false },
  { id: 'F', failures: 1, probability: 0.92, incident: false },
  { id: 'G', failures: 2, probability: 0.72, incident: false },
  { id: 'H', failures: 7, probability: 0.12, incident: false },
];

let requests = 0;
function scripted(scores: number[]) {
  let index = 0;
  return ai({
    name: 'typesafe',
    apiKey: 'offline',
    options: {
      fetch: async () => {
        const probability = scores[index++];
        if (probability === undefined)
          throw new Error('Unexpected provider call');
        requests++;
        return Response.json({
          model: 'jev-latest',
          answers: { blocked: { type: 'noul', noul: probability } },
          usage: { input_tokens: 10, output_tokens: 1 },
        });
      },
    },
  });
}
const decisions = scripted(tickets.map((t) => t.probability));
const observe = flow({
  signature: 'ticket:string -> blocked:boolean(evidence, threshold 0.9)',
})
  .node(
    'triage',
    'ticket:string -> blocked:boolean(evidence, threshold 0.9) "Is checkout blocked?"'
  )
  .executeFields('triage', { ticket: 'ticket' })
  .returns((s) => s.triageResult);

type Evidence = { failures: number; probability: number };
type Route = 'routine' | 'review' | 'escalate';
const policy = (threshold: number) =>
  axFlowPolicy<Evidence, Route>(
    `threshold-${threshold}`,
    ({ failures, probability }) =>
      failures < 5 || probability < 0.6
        ? 'routine'
        : probability >= threshold
          ? 'escalate'
          : 'review'
  );

const baseline = policy(0.6);
const records: ReturnType<typeof baseline.record>[] = [];
for (const { id, failures } of tickets) {
  const { blocked } = await observe.forward(decisions, {
    ticket: `Checkout report ${id}`,
  });
  records.push(
    baseline.record(id, { failures, probability: blocked.probability })
  );
}
const before = requests;
const policies = [0.6, 0.8, 0.9].map((threshold) => {
  const { cases, changed, covered } = policy(threshold).replay(records);
  const count = (route: Route, incident?: boolean) =>
    cases.filter(
      (row, i) =>
        row.route === route &&
        (incident === undefined || tickets[i]?.incident === incident)
    ).length;
  return {
    threshold,
    escalate: count('escalate'),
    review: count('review'),
    routine: count('routine'),
    falseEscalations: count('escalate', false),
    missed: count('routine', true),
    covered,
    changed,
    tickets: cases.map(({ id, route, changed }, i) => ({
      ...tickets[i],
      id,
      route,
      changed,
    })),
  };
});
const replayCalls = requests - before;
if (replayCalls !== 0) throw new Error('Replay called a provider');

// A separate synthetic test split. Each candidate runs on the same cases.
// The policy is fixed before scoring. Prices in cents are illustrative.
const heldOut = [
  { id: 'I', failures: 7, incident: true },
  { id: 'J', failures: 8, incident: false },
  { id: 'K', failures: 1, incident: false },
  { id: 'L', failures: 9, incident: true },
  { id: 'M', failures: 6, incident: false },
];
const rule = policy(0.9);
const results = await axCompareFlowModels(observe, {
  ai: decisions,
  path: 'root/triage',
  candidates: {
    baseline: scripted([0.96, 0.2, 0.91, 0.92, 0.15]),
    smaller: scripted([0.95, 0.2, 0.88, 0.76, 0.16]),
    smallest: scripted([0.92, 0.3, 0.76, 0.43, 0.22]),
  },
  examples: heldOut.map((label) => ({
    id: label.id,
    input: { ticket: `Checkout report ${label.id}` },
    label,
  })),
  score: ({ blocked }, label) => {
    const route = rule.decide({
      failures: label.failures,
      probability: blocked.probability,
    });
    const correct = route === (label.incident ? 'escalate' : 'routine');
    return {
      correct,
      review: route === 'review',
      resolved: correct,
      missedIncident: label.incident && route === 'routine',
      falseEscalation: !label.incident && route === 'escalate',
    };
  },
  price: ({ runId }) =>
    runId.startsWith('baseline/')
      ? 2
      : runId.startsWith('smaller/')
        ? 0.8
        : 0.3,
  accept: (r) =>
    r.missedIncidents === 0 && r.falseEscalations === 0 && r.reviews <= 1,
});
// Keep the website and console on the same deterministic results.
// Omit local stub timings, which say nothing about real provider latency.
const comparisons = results.map(
  ({
    candidate,
    eligible,
    correct,
    missedIncidents,
    falseEscalations,
    reviews,
    failedIds,
    costPerResolved,
    cases,
  }) => ({
    candidate,
    eligible,
    correct,
    missedIncidents,
    falseEscalations,
    reviews,
    needsAttention: failedIds.join(', '),
    costPerResolved,
    cases,
  })
);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ policies, replayCalls, comparisons }));
} else {
  console.table(
    policies.map(({ tickets: _, changed, ...counts }) => ({
      ...counts,
      changed: changed.join(', '),
    }))
  );
  console.log(`${before} scripted requests, ${replayCalls} during replay`);
  console.log(
    'Synthetic comparison in cents. A correct automatic route counts as resolved. Review labor is excluded.'
  );
  console.table(comparisons);
}

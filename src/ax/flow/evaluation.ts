import type { AxAIService } from '../ai/types.js';
import type { AxTurnRecord } from '../dsp/modelCallRecorder.js';
import type { AxFlow } from './flow.js';
import type { AxFlowRunReport, AxFlowState } from './types.js';

export type AxFlowPolicyRecord<Input, Route extends string> = Readonly<{
  id: string;
  version: string;
  input: Input;
  route: Route;
}>;

/** The caller declares a synchronous, pure rule. Only the selected inputs
 * are recorded. No flow, provider, tool or sink is invoked during replay. */
export function axFlowPolicy<Input, Route extends string>(
  version: string,
  decide: (input: Readonly<Input>) => Route
) {
  function record(id: string, input: Input): AxFlowPolicyRecord<Input, Route> {
    const snapshot = structuredClone(input);
    const route = decide(structuredClone(snapshot));
    if (typeof route !== 'string')
      throw new Error('Expected a synchronous route label');
    return { id, version, input: snapshot, route };
  }
  return {
    version,
    decide,
    record,
    replay(records: readonly AxFlowPolicyRecord<Input, Route>[]) {
      const cases = records.map((previous) => {
        const next = record(previous.id, previous.input);
        const changed = next.route !== previous.route;
        return {
          id: previous.id,
          previous: previous.route,
          route: next.route,
          changed,
          outcome: changed ? ('unknown' as const) : ('observed' as const),
        };
      });
      const changed = cases.filter((row) => row.changed).map((row) => row.id);
      return {
        version,
        cases,
        changed,
        covered: cases.length - changed.length,
        total: cases.length,
      };
    },
  };
}

export type AxFlowAssessment = {
  correct: boolean;
  stageCorrect?: boolean;
  review?: boolean;
  missedIncident?: boolean;
  falseEscalation?: boolean;
  resolved: boolean;
};

export type AxFlowComparison = {
  candidate: string;
  cases: number;
  evaluated: number;
  correct: number;
  stageCorrect: number;
  stageScored: number;
  reviews: number;
  missedIncidents: number;
  falseEscalations: number;
  resolved: number;
  cost: number;
  costPerResolved: number | null;
  p95Ms: number;
  eligible: boolean;
  failedIds: string[];
};

/**
 * Evaluate explicit model choices on a held-out set. This runs the supplied
 * evaluation program for real. Use read-only tools or test doubles for effects.
 * The caller supplies prices and hard quality limits. No winner is installed.
 */
export async function axCompareFlowModels<IN extends AxFlowState, OUT, Label>(
  program: AxFlow<IN, OUT, any, any>,
  options: {
    ai: Readonly<AxAIService>;
    path: string;
    candidates: Readonly<Record<string, Readonly<AxAIService>>>;
    examples: readonly { id: string; input: IN; label: Label }[];
    score: (
      output: OUT,
      label: Label,
      report: AxFlowRunReport
    ) => AxFlowAssessment;
    price: (report: AxFlowRunReport) => number;
    accept: (result: Readonly<Omit<AxFlowComparison, 'eligible'>>) => boolean;
    signal?: AbortSignal;
    onTurnRecord?: (
      candidate: string,
      id: string,
      record: Readonly<AxTurnRecord>
    ) => void | Promise<void>;
  }
): Promise<AxFlowComparison[]> {
  if (!options.examples.length || !Object.keys(options.candidates).length)
    throw new Error('Expected held-out examples and at least one candidate');
  const results: AxFlowComparison[] = [];
  for (const [candidate, model] of Object.entries(options.candidates)) {
    const times: number[] = [];
    const summary: AxFlowComparison = {
      candidate,
      cases: options.examples.length,
      evaluated: 0,
      correct: 0,
      stageCorrect: 0,
      stageScored: 0,
      reviews: 0,
      missedIncidents: 0,
      falseEscalations: 0,
      resolved: 0,
      cost: 0,
      costPerResolved: null,
      p95Ms: 0,
      eligible: false,
      failedIds: [],
    };
    for (const { id, input, label } of options.examples) {
      options.signal?.throwIfAborted();
      let report: AxFlowRunReport | undefined;
      const output = await program.forward(options.ai, structuredClone(input), {
        nodeModels: { [options.path]: model },
        abortSignal: options.signal,
        usageContext: { runId: `${candidate}/${id}` },
        onRun: (r) => {
          report = r;
        },
        onTurnRecord: options.onTurnRecord
          ? (r) => options.onTurnRecord!(candidate, id, r)
          : undefined,
      });
      if (!report) throw new Error('Missing flow run report');
      if (
        report.events.some(
          (e) =>
            e.path === options.path &&
            e.route === 'candidate' &&
            e.status === 'completed'
        )
      )
        summary.evaluated++;
      const score = options.score(output, label, report);
      const cost = options.price(report);
      if (!Number.isFinite(cost) || cost < 0)
        throw new Error('Invalid flow price');
      summary.cost += cost;
      times.push(report.durationMs);
      if (score.correct) summary.correct++;
      else summary.failedIds.push(id);
      if (score.stageCorrect !== undefined) summary.stageScored++;
      if (score.stageCorrect) summary.stageCorrect++;
      if (score.review) summary.reviews++;
      if (score.missedIncident) summary.missedIncidents++;
      if (score.falseEscalation) summary.falseEscalations++;
      if (score.resolved) summary.resolved++;
    }
    if (!summary.evaluated)
      throw new Error(
        `No candidate ran at ${options.path}. Check the path, pins and example coverage.`
      );
    summary.costPerResolved = summary.resolved
      ? summary.cost / summary.resolved
      : null;
    summary.p95Ms = times.sort((a, b) => a - b)[
      Math.ceil(times.length * 0.95) - 1
    ]!;
    summary.eligible = options.accept(summary);
    results.push(summary);
  }
  return results.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      (a.costPerResolved ?? Number.POSITIVE_INFINITY) -
        (b.costPerResolved ?? Number.POSITIVE_INFINITY) ||
      a.p95Ms - b.p95Ms
  );
}

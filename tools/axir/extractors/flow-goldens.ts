import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agent } from '../../../src/ax/agent/agentInternal/coordinator.js';
import { AxMockAIService } from '../../../src/ax/ai/mock/api.js';
import type { AxAIService } from '../../../src/ax/ai/types.js';
import { ai } from '../../../src/ax/ai/wrap.js';
import { AxGen } from '../../../src/ax/dsp/generate.js';
import { optimize } from '../../../src/ax/dsp/optimize.js';
import { runControl } from '../../../src/ax/dsp/runControl.js';
import { AxSignature, f } from '../../../src/ax/dsp/sig.js';
import { ax } from '../../../src/ax/dsp/template.js';
import type {
  AxChatLogEntry,
  AxProgramUsage,
} from '../../../src/ax/dsp/types.js';
import { axDecisionChecks, axRerank } from '../../../src/ax/flow/decisions.js';
import {
  axCompareFlowModels,
  axFlowPolicy,
} from '../../../src/ax/flow/evaluation.js';
import { axApplyExecutionPlan } from '../../../src/ax/flow/executionPlan.js';
import { AxFlowExecutionPlanner } from '../../../src/ax/flow/executionPlanner.js';
import { executeFlowSteps } from '../../../src/ax/flow/executor.js';
import { flow } from '../../../src/ax/flow/flow.js';
import {
  axOptimizeExecution,
  axSelectExecution,
} from '../../../src/ax/flow/optimization.js';
import { createFlowStep, toPlanStep } from '../../../src/ax/flow/steps.js';
import { AxAIServiceResponseError } from '../../../src/ax/util/apicall.js';

type Fixture = Record<string, unknown>;

const root = process.env.AXIR_CONFORMANCE_OUT_ROOT ?? process.cwd();
const flowDir = join(root, 'ir', 'conformance', 'axflow');
const programDir = join(root, 'ir', 'conformance', 'axprogram');

const writeFixture = (dir: string, name: string, fixture: Fixture) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `${JSON.stringify(fixture, null, 2)}\n`);
};

const source = (name: string, observed: Record<string, unknown> = {}) => ({
  tsDerived: true,
  extractor: 'tools/axir/extractors/flow-goldens.ts',
  reference: [
    'src/ax/flow/flow.ts',
    'src/ax/flow/steps.ts',
    'src/ax/flow/executor.ts',
    'src/ax/flow/executionPlanner.ts',
    'src/ax/flow/mermaid.ts',
    'src/ax/flow/dependencyAnalyzer.ts',
    'src/ax/dsp/program.ts',
  ],
  name,
  observed,
});

class ScriptedProgram {
  private id = 'root';
  private readonly signature: AxSignature;
  private demos: unknown[] = [];
  public readonly calls: Array<Record<string, unknown>> = [];

  constructor(
    signature: string,
    private readonly output: Record<string, unknown>,
    private readonly logName?: string
  ) {
    this.signature = AxSignature.create(signature);
  }

  getSignature() {
    return this.signature;
  }

  setId(id: string) {
    this.id = id;
  }

  getId() {
    return this.id;
  }

  namedPrograms() {
    return [{ id: this.id, signature: this.signature.toString() }];
  }

  namedProgramInstances() {
    return [];
  }

  async forward(
    _ai: Readonly<AxAIService>,
    values: Record<string, unknown>,
    options?: Record<string, unknown>
  ) {
    this.calls.push({ values, options: options ?? {} });
    return this.output;
  }

  setDemos(demos: readonly unknown[]) {
    this.demos = [...demos];
  }

  getDemos() {
    return this.demos;
  }

  getUsage(): AxProgramUsage[] {
    return [
      {
        ai: 'mock',
        model: 'scripted',
        tokens: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
      },
    ];
  }

  getTraces() {
    return [{ programId: this.id, trace: this.output }];
  }

  getChatLog(): readonly AxChatLogEntry[] {
    return [
      {
        name: this.logName,
        model: 'scripted',
        messages: [
          { role: 'user', content: 'fixture input' },
          { role: 'assistant', content: JSON.stringify(this.output) },
        ],
      },
    ];
  }

  resetUsage() {}

  getOptimizableComponents() {
    return [
      {
        id: `${this.id}::instruction`,
        owner: this.id,
        kind: 'instruction',
        current: '',
      },
    ];
  }
}

const normalizePlan = (
  plan: ReturnType<ReturnType<typeof flow>['getExecutionPlan']>
) => {
  const toPortableStep = (step: NonNullable<typeof plan.steps>[number]) => ({
    name: step.nodeName ?? step.produces[0] ?? step.type,
    kind: step.type,
    reads: step.dependencies,
    writes: step.produces,
    barrier: step.isBarrier,
    stepIndex: step.stepIndex,
  });
  return {
    totalSteps: plan.totalSteps,
    parallelGroups: plan.parallelGroups,
    maxParallelism: plan.maxParallelism,
    steps: (plan.steps ?? []).map(toPortableStep),
    groups: (plan.groups ?? []).map((group) => ({
      level: group.level,
      steps: group.steps.map((step) => toPortableStep(step)),
    })),
  };
};

const runSimpleForward = async () => {
  const program = new ScriptedProgram('question:string -> answer:string', {
    answer: 'Paris',
  });
  const wf = flow<{ question: string }, { answer: string }>({
    autoParallel: true,
  })
    .node('qa', program)
    .execute('qa', (state) => ({ question: state.question }))
    .returns((state) => ({ answer: String((state as any).qaResult.answer) }));

  const observedPlan = wf.getExecutionPlan();
  const out = await wf.forward({ name: 'mock' } as unknown as AxAIService, {
    question: 'Capital of France?',
  });

  writeFixture(flowDir, 'simple-forward-returns.json', {
    kind: 'flow',
    name: 'simple-forward-returns',
    program_id: 'qa.flow',
    source: source('simple-forward-returns', {
      output: out,
      plan: normalizePlan(observedPlan),
      chatLogNames: wf.getChatLog().map((entry) => entry.name),
      usageCount: wf.getUsage().length,
      traceCount: wf.getTraces().length,
    }),
    input: { question: 'Capital of France?' },
    steps: [
      {
        kind: 'execute',
        name: 'qa',
        signature: 'question:string -> answer:string',
        options: {
          reads: ['question'],
          writes: ['qaResult'],
          isBarrier: false,
        },
      },
    ],
    returns: { answer: 'answer' },
    responses: [
      {
        content: 'Answer: Paris',
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      },
    ],
    expected_output: { answer: 'Paris' },
    expected_request_count: 1,
    expected_chat_log_subset: [{ name: 'qa' }],
    expected_trace_kinds: [
      'flow_start',
      'flow_step',
      'flow_child_trace',
      'flow_done',
    ],
    expected_trace_subset: [{ kind: 'flow_child_trace', name: 'qa' }],
    expected_usage_subset: {
      qa: [{ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }],
    },
    expected_components_subset: [
      { id: 'qa.flow::graph-plan', kind: 'flow-graph' },
    ],
  });
};

const writeExecutionRuntimeFixtures = async () => {
  const dynamicProgram = new ScriptedProgram(
    'question:string -> answer:string',
    { answer: 'dynamic' }
  );
  const dynamicFlow = flow<{ question: string }, { answer: string }>()
    .node('qa', dynamicProgram)
    .execute('qa', (state) => ({ question: state.question }))
    .returns((state) => ({ answer: String((state as any).qaResult.answer) }));
  const dynamicOut = await dynamicFlow.forward(
    { name: 'mock' } as unknown as AxAIService,
    { question: 'dynamic?' },
    { model: 'gpt-flow-fixture', traceLabel: 'outer' } as any
  );

  writeFixture(flowDir, 'dynamic-options-trace-label.json', {
    kind: 'flow',
    name: 'dynamic-options-trace-label',
    source: source('dynamic-options-trace-label', {
      output: dynamicOut,
      childCallOptions: dynamicProgram.calls[0]?.options,
    }),
    input: { question: 'dynamic?' },
    steps: [
      {
        kind: 'execute',
        name: 'qa',
        signature: 'question:string -> answer:string',
        options: {
          reads: ['question'],
          writes: ['qaResult'],
          isBarrier: false,
        },
      },
    ],
    returns: { answer: 'answer' },
    forward_options: { model: 'gpt-flow-fixture', traceLabel: 'outer' },
    responses: [{ content: 'Answer: dynamic' }],
    expected_output: { answer: 'dynamic' },
    expected_request_count: 1,
    expected_request_contains: ['gpt-flow-fixture'],
  });

  let chosen = '';
  const named = (key: string) =>
    new AxMockAIService<string>({
      chatResponse: async () => {
        chosen = key;
        return { results: [{ index: 0, content: 'Answer: dynamic' }] };
      },
    });
  const routed = flow<{ question: string }>()
    .node('qa', 'question:string -> answer:string')
    .executeFields('qa', { question: 'question' })
    .returnsNode('qa');
  const result = await routed.forward(
    named('original'),
    { question: 'dynamic?' },
    { nodeModels: { 'root/qa': named('ledger-small') } }
  );
  if (chosen !== 'ledger-small')
    throw new Error('Expected the configured service');
  writeFixture(flowDir, 'node-model-routing.json', {
    kind: 'flow',
    name: 'node-model-routing',
    source: source('node-model-routing', { chosen }),
    input: { question: 'dynamic?' },
    steps: [
      {
        kind: 'execute',
        name: 'qa',
        signature: 'question:string -> answer:string',
        options: {
          reads: ['question'],
          writes: ['qaResult'],
          isBarrier: false,
        },
      },
    ],
    returns: { answer: 'answer' },
    forward_options: { nodeModels: { 'root/qa': chosen } },
    responses: [{ content: 'Answer: dynamic' }],
    expected_output: result,
    expected_request_count: 1,
    expected_request_contains: [chosen],
  });

  const parallelInput = { question: 'parallel?' };
  const observed = await flow<typeof parallelInput>()
    .node(
      'left',
      new ScriptedProgram('question:string -> left:string', { left: 'yes' })
    )
    .node(
      'right',
      new ScriptedProgram('question:string -> right:string', { right: 'no' })
    )
    .parallel([
      (branch) => branch.execute('left', (s) => s),
      (branch) => branch.execute('right', (s) => s),
    ])
    .merge('combined', (a: any, b: any) => [a.leftResult, b.rightResult])
    .returns((s) => ({ combined: s.combined }))
    .forward(new AxMockAIService(), parallelInput);
  writeFixture(flowDir, 'explicit-parallel-merge-execution.json', {
    kind: 'flow',
    name: 'explicit-parallel-merge-execution',
    source: source('explicit-parallel-merge-execution', { output: observed }),
    input: parallelInput,
    steps: [
      {
        kind: 'parallel',
        name: 'branches',
        steps: [
          {
            kind: 'execute',
            name: 'left',
            signature: 'question:string -> left:string',
          },
          {
            kind: 'execute',
            name: 'right',
            signature: 'question:string -> right:string',
          },
        ],
      },
      { kind: 'parallelMerge', name: 'combined' },
    ],
    responses: [{ content: 'Left: yes' }, { content: 'Right: no' }],
    returns: { combined: 'combined' },
    expected_output: observed,
    expected_request_count: 2,
  });

  const input = { ticket: 'Checkout failed' };
  for (const test of [
    { id: 'default' },
    { id: 'override', override: 'alternate-service' },
    { id: 'disabled', override: false },
    { id: 'pinned', pin: 'pinned-service' },
    { id: 'mixed', mixed: true },
    { id: 'typesafe', provider: 'typesafe' },
    { id: 'array', array: true },
  ] as const) {
    const name = `decision-route-${test.id}`;
    const called: string[] = [];
    const mixed = 'mixed' in test;
    const array = 'array' in test;
    const content = mixed
      ? 'Urgent: true\nReply: Checking'
      : array
        ? 'Urgent: [true]'
        : 'Urgent: true';
    const service = (key: string) =>
      new AxMockAIService({
        features: { functions: false, streaming: false },
        chatResponse: async () => {
          called.push(key);
          return { results: [{ index: 0, content }] } as never;
        },
      });
    const decision =
      'provider' in test
        ? { model: 'decision-service', provider: test.provider }
        : 'decision-service';
    const override = 'override' in test ? test.override : undefined;
    const signature = mixed
      ? 'ticket:string -> urgent:boolean, reply:string'
      : array
        ? 'ticket:string -> urgent:boolean[]'
        : 'ticket:string -> urgent:boolean';
    const nodeOptions = 'pin' in test ? { model: test.pin } : {};
    const output = await flow<typeof input>({
      decisionModel: service('decision-service'),
    })
      .node('triage', signature)
      .execute('triage', (s) => s, { options: nodeOptions })
      .returns((s) => s.triageResult)
      .forward(service('pin' in test ? test.pin : 'primary-service'), input, {
        model: 'primary-service',
        decisionModel: override && service(override),
      });
    if (called.length !== 1) throw new Error('Expected a single routed call');
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, { called, output }),
      input,
      flow_options: { decisionModel: decision },
      forward_options: { model: 'primary-service', decisionModel: override },
      steps: [
        {
          kind: 'execute',
          name: 'triage',
          signature,
          forward_options: nodeOptions,
        },
      ],
      responses: [{ content }],
      returns: { urgent: 'urgent', ...(mixed ? { reply: 'reply' } : {}) },
      expected_output: output,
      expected_request_count: 1,
      expected_request_contains: called,
    });
  }

  // A box is eligible by signature, but these providers cannot answer it.
  for (const provider of [
    'openai-decisions',
    'google-gemini-decisions',
  ] as const) {
    const name = `decision-route-box-fallback-${provider}`;
    const photo = { mimeType: 'image/png', data: 'aGVsbG8=' };
    const content = JSON.stringify({
      target: { top: 0.2, bottom: 0.8, left: 0.1, right: 0.7 },
    });
    const signature = 'photo:image -> target:box';
    const called: string[] = [];
    const main = new AxMockAIService({
      features: { streaming: false, structuredOutputs: true, functions: true },
      chatResponse: async () => {
        called.push('primary-service');
        return { results: [{ index: 0, content }] } as never;
      },
    });
    const decisionModel = ai({
      name: provider,
      apiKey: 'test',
      options: {
        fetch: async () => {
          throw new Error('Unexpected dispatch after failed preflight');
        },
      },
    });
    const output = await flow<{ photo: typeof photo }>({ decisionModel })
      .node('locate', signature)
      .execute('locate', (state) => ({ photo: state.photo }))
      .returns((state) => state.locateResult)
      .forward(main, { photo });
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, { called, output }),
      input: { photo },
      flow_options: { decisionModel: { model: 'decision-service', provider } },
      forward_options: { model: 'primary-service' },
      steps: [{ kind: 'execute', name: 'locate', signature }],
      responses: [{ content }],
      returns: { target: 'target' },
      expected_output: output,
      expected_request_count: 1,
      expected_request_contains: called,
    });
  }

  const missing = 'derive-missing-input';
  const error = await flow()
    .derive('upper', 'absent', String)
    .forward(new AxMockAIService(), {})
    .then(
      () => '',
      (e) => e.message
    );
  if (!error) throw new Error('missing derive input should fail');
  writeFixture(flowDir, `${missing}.json`, {
    kind: 'flow',
    name: missing,
    source: source(missing, { error }),
    input: {},
    steps: [
      {
        kind: 'derive',
        name: 'upper',
        mapper: { op: 'upper' },
        options: { reads: ['absent'] },
      },
    ],
    expected_error_contains: error,
    expected_request_count: 0,
  });

  const innerProgram = new ScriptedProgram('question:string -> answer:string', {
    answer: 'Nested Paris',
  });
  const innerFlow = flow<{ question: string }, { answer: string }>()
    .node('inner', innerProgram)
    .execute('inner', (state) => ({ question: state.question }))
    .returns((state) => ({
      answer: String((state as any).innerResult.answer),
    }));
  const outerFlow = flow<{ question: string }, { answer: string }>()
    .node('nested', innerFlow as any)
    .execute('nested', (state) => ({ question: state.question }))
    .returns((state) => ({
      answer: String((state as any).nestedResult.answer),
    }));
  const nestedOut = await outerFlow.forward(
    { name: 'mock' } as unknown as AxAIService,
    { question: 'nested?' }
  );

  writeFixture(flowDir, 'nested-flow-program-call.json', {
    kind: 'flow',
    name: 'nested-flow-program-call',
    source: source('nested-flow-program-call', {
      output: nestedOut,
      chatLogNames: outerFlow.getChatLog().map((entry) => entry.name),
    }),
    input: { question: 'nested?' },
    steps: [
      {
        kind: 'execute',
        name: 'nested',
        program: 'flow',
        options: {
          reads: ['question'],
          writes: ['nestedResult'],
          isBarrier: false,
        },
        steps: [
          {
            kind: 'execute',
            name: 'inner',
            signature: 'question:string -> answer:string',
            options: {
              reads: ['question'],
              writes: ['innerResult'],
              isBarrier: false,
            },
          },
        ],
        returns: { answer: 'answer' },
      },
    ],
    returns: { answer: 'answer' },
    responses: [{ content: 'Answer: Nested Paris' }],
    expected_output: { answer: 'Nested Paris' },
    expected_request_count: 1,
    expected_chat_log_subset: [{ name: 'nested.inner' }],
  });

  writeFixture(flowDir, 'abort-before-step.json', {
    kind: 'flow',
    name: 'abort-before-step',
    source: source('abort-before-step', {
      rule: 'TS checks abort before running a planned step.',
    }),
    input: { question: 'stop?' },
    steps: [
      {
        kind: 'execute',
        name: 'qa',
        signature: 'question:string -> answer:string',
      },
    ],
    forward_options: { abort_before_step: true },
    responses: [{ content: '{"answer":"never"}' }],
    expected_error_contains: 'Flow aborted',
  });
};

const writePlanFixtures = () => {
  const plannerFlow = flow<{ question: string }>({ autoParallel: true })
    .node(
      'extract',
      new ScriptedProgram('question:string -> facts:string', { facts: 'f' })
    )
    .execute('extract', (state) => ({ question: state.question }))
    .derive('draft', 'extractResult', (value) => JSON.stringify(value))
    .map((state) => ({ ...state, shaped: true }))
    .returns((state) => ({ final: String((state as any).draft) }));

  const baseline = { cases: 4, quality: 1, cost: 1, p95Ms: 300, tokens: 60 };
  const trials = [
    { ...baseline, cost: 0.05, tokens: 15, quality: 0.8 },
    { ...baseline, cost: 0.35, p95Ms: 310, tokens: 50 },
    { ...baseline, cost: 0.6, p95Ms: 230, tokens: 34 },
  ];
  const checks = [
    { objective: 'cost', constraints: { minQuality: 0.95 } },
    { objective: 'latency', constraints: { minQuality: 1 } },
    {
      objective: 'tokens',
      constraints: { minQuality: 0.75, maxQualityRegression: 0 },
    },
    { objective: 'cost', constraints: { minQuality: 1, maxCost: 0.15 } },
    { objective: 'cost', constraints: { minQuality: 0.9, maxLatencyMs: 280 } },
    {
      objective: 'tokens',
      constraints: { minQuality: 1 },
      candidates: [{ ...baseline, tokens: 88 }],
    },
  ] as const;
  writeFixture(flowDir, 'plan-execution-selection.json', {
    kind: 'flow',
    name: 'plan-execution-selection',
    operation: 'plan',
    source: {
      ...source('plan-execution-selection'),
      reference: ['src/ax/flow/optimization.ts'],
    },
    steps: [{ kind: 'map', name: 'stable', output: { ok: true } }],
    execution_checks: checks.map((c) => {
      const candidates = 'candidates' in c ? c.candidates : trials;
      return {
        baseline,
        candidates,
        ...c,
        expected: axSelectExecution(
          baseline,
          candidates,
          c.objective,
          c.constraints
        ),
      };
    }),
  });
  writeFixture(flowDir, 'plan-barriers.json', {
    kind: 'flow',
    name: 'plan-barriers',
    operation: 'plan',
    source: source('plan-barriers', {
      plan: normalizePlan(plannerFlow.getExecutionPlan()),
    }),
    steps: [
      {
        kind: 'execute',
        name: 'extract',
        signature: 'question:string -> facts:string',
        options: {
          reads: ['question'],
          writes: ['extractResult'],
          isBarrier: false,
        },
      },
      {
        kind: 'derive',
        name: 'draft',
        signature: 'facts:string -> draft:string',
        options: {
          reads: ['extractResult'],
          writes: ['draft'],
          isBarrier: false,
        },
      },
      { kind: 'map', name: 'map', output: { shaped: true } },
    ],
    returns: { final: 'draft' },
    expected_plan: normalizePlan(plannerFlow.getExecutionPlan()),
  });

  const independentFlow = flow<{ question: string }>({ autoParallel: true })
    .node(
      'left',
      new ScriptedProgram('question:string -> left:string', { left: 'l' })
    )
    .node(
      'right',
      new ScriptedProgram('question:string -> right:string', { right: 'r' })
    )
    .execute('left', (state) => ({ question: state.question }))
    .execute('right', (state) => ({ question: state.question }));

  writeFixture(flowDir, 'auto-parallel-independent-executes.json', {
    kind: 'flow',
    name: 'auto-parallel-independent-executes',
    operation: 'plan',
    source: source('auto-parallel-independent-executes', {
      plan: normalizePlan(independentFlow.getExecutionPlan()),
    }),
    steps: [
      {
        kind: 'execute',
        name: 'left',
        signature: 'question:string -> left:string',
        options: {
          reads: ['question'],
          writes: ['leftResult'],
          isBarrier: false,
        },
      },
      {
        kind: 'execute',
        name: 'right',
        signature: 'question:string -> right:string',
        options: {
          reads: ['question'],
          writes: ['rightResult'],
          isBarrier: false,
        },
      },
    ],
    expected_plan: normalizePlan(independentFlow.getExecutionPlan()),
  });

  const unknownReadFlow = flow<{ question: string }>({ autoParallel: true })
    .node(
      'unsafe',
      new ScriptedProgram('question:string -> answer:string', { answer: 'x' })
    )
    .execute('unsafe', (state) => ({
      question: (state as any)[String('question')],
    }));

  writeFixture(flowDir, 'unknown-state-read-barrier.json', {
    kind: 'flow',
    name: 'unknown-state-read-barrier',
    operation: 'plan',
    source: source('unknown-state-read-barrier', {
      plan: normalizePlan(unknownReadFlow.getExecutionPlan()),
    }),
    steps: [
      {
        kind: 'execute',
        name: 'unsafe',
        signature: 'question:string -> answer:string',
        options: {
          reads: [],
          writes: ['unsafeResult'],
          isBarrier: true,
        },
      },
    ],
    expected_plan: normalizePlan(unknownReadFlow.getExecutionPlan()),
  });

  const parallelFlow = flow<{ question: string }>({ autoParallel: true })
    .node(
      'left',
      new ScriptedProgram('question:string -> left:string', { left: 'l' })
    )
    .node(
      'right',
      new ScriptedProgram('question:string -> right:string', { right: 'r' })
    );
  parallelFlow
    .parallel([
      (ctx) => ctx.execute('left', (state) => ({ question: state.question })),
      (ctx) => ctx.execute('right', (state) => ({ question: state.question })),
    ])
    .merge('combined', (...results) => results);

  writeFixture(flowDir, 'explicit-parallel-barrier.json', {
    kind: 'flow',
    name: 'explicit-parallel-barrier',
    operation: 'plan',
    source: source('explicit-parallel-barrier', {
      plan: normalizePlan(parallelFlow.getExecutionPlan()),
    }),
    steps: [
      {
        kind: 'parallel',
        name: '_parallelResults',
        options: {
          writes: ['_parallelResults'],
          isBarrier: true,
        },
      },
      {
        kind: 'parallelMerge',
        name: 'combined',
        options: {
          reads: ['_parallelResults'],
          writes: ['combined'],
          isBarrier: true,
        },
      },
    ],
    expected_plan: normalizePlan(parallelFlow.getExecutionPlan()),
  });
};

const writeMapAndCacheFixtures = async () => {
  const mapOnly = flow<
    { firstName: string; lastName: string },
    { fullName: string }
  >({
    autoParallel: false,
  })
    .map((state) => ({
      fullName: `${state.firstName} ${state.lastName}`,
    }))
    .returns((state) => ({ fullName: String((state as any).fullName) }));

  const out = await mapOnly.forward(
    { name: 'mock' } as unknown as AxAIService,
    {
      firstName: 'Ada',
      lastName: 'Lovelace',
    }
  );

  writeFixture(flowDir, 'map-state-merge-returns.json', {
    kind: 'flow',
    name: 'map-state-merge-returns',
    source: source('map-state-merge-returns', { output: out }),
    input: { firstName: 'Ada', lastName: 'Lovelace' },
    steps: [
      {
        kind: 'map',
        name: 'fullName',
        output: { fullName: 'Ada Lovelace' },
      },
    ],
    returns: { fullName: 'fullName' },
    expected_output: { fullName: 'Ada Lovelace' },
    expected_request_count: 0,
  });

  const directStep = createFlowStep({
    kind: 'map',
    reads: ['firstName', 'lastName'],
    writes: ['fullName'],
    isBarrier: true,
    run: (state) => ({
      ...state,
      fullName: `${state.firstName} ${state.lastName}`,
    }),
  });
  const directPlan = new AxFlowExecutionPlanner([
    directStep,
  ]).getExecutionPlan();
  const directResult = await executeFlowSteps(
    [directStep],
    { firstName: 'Ada', lastName: 'Lovelace' },
    {
      mainAi: { name: 'mock' } as unknown as AxAIService,
      autoParallel: true,
      executeSteps: async () => ({}),
      checkAbort: () => {},
    },
    { autoParallel: true }
  );

  writeFixture(flowDir, 'executor-step-contract.json', {
    kind: 'flow',
    name: 'executor-step-contract',
    operation: 'plan',
    source: source('executor-step-contract', {
      plan: normalizePlan(directPlan),
      firstPlanStep: toPlanStep(directStep, 0),
      executorResult: directResult.finalState,
    }),
    steps: [
      {
        kind: 'map',
        name: 'fullName',
        output: { fullName: 'Ada Lovelace' },
        options: {
          reads: ['firstName', 'lastName'],
          writes: ['fullName'],
          isBarrier: true,
        },
      },
    ],
    expected_plan: normalizePlan(directPlan),
  });
};

const writeControlFlowRuntimeFixtures = async () => {
  const ai = { name: 'mock' } as unknown as AxAIService;

  const whileFlow = flow<{ count: number }, { count: number }>()
    .while((state) => state.count < 3)
    .map((state) => ({ ...state, count: state.count + 1 }))
    .endWhile()
    .returns((state) => ({ count: state.count }));
  const whileOut = await whileFlow.forward(ai, { count: 0 });

  writeFixture(flowDir, 'control-while-execution.json', {
    kind: 'flow',
    name: 'control-while-execution',
    source: source('control-while-execution', {
      output: whileOut,
      plan: normalizePlan(whileFlow.getExecutionPlan()),
    }),
    input: { count: 0 },
    steps: [
      {
        kind: 'while',
        name: 'countLoop',
        condition: { op: 'lt', field: 'count', value: 3 },
        options: { maxIterations: 100 },
        steps: [
          {
            kind: 'map',
            name: 'incrementCount',
            mapper: { op: 'increment', field: 'count' },
          },
        ],
      },
    ],
    returns: { count: 'count' },
    expected_output: { count: 3 },
    expected_request_count: 0,
  });

  const branchFlow = flow<{ needsComplex: boolean }, { strategy: string }>()
    .branch((state) => state.needsComplex)
    .when(true)
    .map((state) => ({ ...state, strategy: 'complex' }))
    .when(false)
    .map((state) => ({ ...state, strategy: 'simple' }))
    .merge()
    .returns((state) => ({ strategy: String((state as any).strategy) }));
  const branchOut = await branchFlow.forward(ai, { needsComplex: true });

  writeFixture(flowDir, 'control-branch-execution.json', {
    kind: 'flow',
    name: 'control-branch-execution',
    source: source('control-branch-execution', {
      output: branchOut,
      plan: normalizePlan(branchFlow.getExecutionPlan()),
    }),
    input: { needsComplex: true },
    steps: [
      {
        kind: 'branch',
        name: 'strategyBranch',
        predicate: { op: 'field', field: 'needsComplex' },
        branches: [
          {
            when: true,
            steps: [
              {
                kind: 'map',
                name: 'complexPath',
                mapper: { op: 'set', values: { strategy: 'complex' } },
              },
            ],
          },
          {
            when: false,
            steps: [
              {
                kind: 'map',
                name: 'simplePath',
                mapper: { op: 'set', values: { strategy: 'simple' } },
              },
            ],
          },
        ],
      },
    ],
    returns: { strategy: 'strategy' },
    expected_output: { strategy: 'complex' },
    expected_request_count: 0,
  });

  const feedbackFlow = flow<{ value: string }, { attempts: number }>()
    .map((state) => ({ ...state, attempts: 0 }))
    .label('retry')
    .map((state) => ({ ...state, attempts: state.attempts + 1 }))
    .feedback((state) => state.attempts < 3, 'retry', 5)
    .returns((state) => ({ attempts: state.attempts }));
  const feedbackOut = await feedbackFlow.forward(ai, { value: 'x' });

  writeFixture(flowDir, 'control-feedback-execution.json', {
    kind: 'flow',
    name: 'control-feedback-execution',
    source: source('control-feedback-execution', {
      output: feedbackOut,
      plan: normalizePlan(feedbackFlow.getExecutionPlan()),
    }),
    input: { value: 'x' },
    steps: [
      {
        kind: 'map',
        name: 'initAttempts',
        mapper: { op: 'set', values: { attempts: 0 } },
      },
      {
        kind: 'map',
        name: 'firstAttempt',
        mapper: { op: 'increment', field: 'attempts' },
      },
      {
        kind: 'feedback',
        name: 'retry',
        condition: { op: 'lt', field: 'attempts', value: 3 },
        options: { maxIterations: 5, label: 'retry' },
        steps: [
          {
            kind: 'map',
            name: 'retryAttempt',
            mapper: { op: 'increment', field: 'attempts' },
          },
        ],
      },
    ],
    returns: { attempts: 'attempts' },
    expected_output: { attempts: 3 },
    expected_request_count: 0,
  });

  const nestedFlow = flow<
    { count: number },
    { count: number; strategy: string }
  >()
    .while((state) => state.count < 2)
    .branch((state) => state.count === 0)
    .when(true)
    .map((state) => ({ ...state, strategy: 'first' }))
    .when(false)
    .map((state) => ({ ...state, strategy: 'later' }))
    .merge()
    .map((state) => ({ ...state, count: state.count + 1 }))
    .endWhile()
    .returns((state) => ({
      count: state.count,
      strategy: String((state as any).strategy),
    }));
  const nestedOut = await nestedFlow.forward(ai, { count: 0 });

  writeFixture(flowDir, 'control-nested-branch-while.json', {
    kind: 'flow',
    name: 'control-nested-branch-while',
    source: source('control-nested-branch-while', {
      output: nestedOut,
      plan: normalizePlan(nestedFlow.getExecutionPlan()),
    }),
    input: { count: 0 },
    steps: [
      {
        kind: 'while',
        name: 'outerLoop',
        condition: { op: 'lt', field: 'count', value: 2 },
        steps: [
          {
            kind: 'branch',
            name: 'firstBranch',
            predicate: { op: 'eq', field: 'count', value: 0 },
            branches: [
              {
                when: true,
                steps: [
                  {
                    kind: 'map',
                    name: 'firstStrategy',
                    mapper: { op: 'set', values: { strategy: 'first' } },
                  },
                ],
              },
              {
                when: false,
                steps: [
                  {
                    kind: 'map',
                    name: 'laterStrategy',
                    mapper: { op: 'set', values: { strategy: 'later' } },
                  },
                ],
              },
            ],
          },
          {
            kind: 'map',
            name: 'incrementNestedCount',
            mapper: { op: 'increment', field: 'count' },
          },
        ],
      },
    ],
    returns: { count: 'count', strategy: 'strategy' },
    expected_output: { count: 2, strategy: 'later' },
    expected_request_count: 0,
  });

  writeFixture(flowDir, 'control-parallel-merge-missing-results-error.json', {
    kind: 'flow',
    name: 'control-parallel-merge-missing-results-error',
    source: source('control-parallel-merge-missing-results-error', {
      rule: 'TS throws when merge runs without parallel results.',
    }),
    input: {},
    steps: [
      {
        kind: 'parallelMerge',
        name: 'combined',
        options: {
          reads: ['_parallelResults'],
          writes: ['combined'],
          isBarrier: true,
        },
      },
    ],
    expected_error_contains: 'No parallel results found for merge',
  });

  writeFixture(flowDir, 'control-stop-during-running-node.json', {
    kind: 'flow',
    name: 'control-stop-during-running-node',
    source: source('control-stop-during-running-node', {
      rule: 'TS stop() aborts an in-flight node through the forwarded abort signal.',
    }),
    input: { question: 'stop during node?' },
    steps: [
      {
        kind: 'execute',
        name: 'slow',
        signature: 'question:string -> answer:string',
      },
    ],
    forward_options: { abort_during_step: true, abort_during_node: 'slow' },
    responses: [{ content: '{"answer":"never"}' }],
    expected_error_contains: 'Flow aborted at flow-node-slow',
  });

  writeFixture(flowDir, 'control-auto-parallel-flow-option-false.json', {
    kind: 'flow',
    name: 'control-auto-parallel-flow-option-false',
    source: source('control-auto-parallel-flow-option-false', {
      rule: 'TS does not re-enable constructor autoParallel:false from forward options.',
    }),
    flow_options: { autoParallel: false },
    input: { question: 'parallel?' },
    steps: [
      {
        kind: 'execute',
        name: 'left',
        signature: 'question:string -> left:string',
        options: {
          reads: ['question'],
          writes: ['leftResult'],
          isBarrier: false,
        },
      },
      {
        kind: 'execute',
        name: 'right',
        signature: 'question:string -> right:string',
        options: {
          reads: ['question'],
          writes: ['rightResult'],
          isBarrier: false,
        },
      },
    ],
    returns: { left: 'leftResult.left', right: 'rightResult.right' },
    forward_options: { autoParallel: true, record_flow_groups: true },
    responses: [{ content: 'Left: l' }, { content: 'Right: r' }],
    expected_output: { left: 'l', right: 'r' },
    expected_trace_kinds: [
      'flow_start',
      'flow_group',
      'flow_step',
      'flow_child_trace',
      'flow_group',
      'flow_step',
      'flow_child_trace',
      'flow_group',
      'flow_done',
    ],
    expected_request_count: 2,
  });

  writeFixture(flowDir, 'control-auto-parallel-forward-override-false.json', {
    kind: 'flow',
    name: 'control-auto-parallel-forward-override-false',
    source: source('control-auto-parallel-forward-override-false', {
      rule: 'TS forward autoParallel:false forces sequential execution for that run.',
    }),
    input: { question: 'override?' },
    steps: [
      {
        kind: 'execute',
        name: 'left',
        signature: 'question:string -> left:string',
        options: {
          reads: ['question'],
          writes: ['leftResult'],
          isBarrier: false,
        },
      },
      {
        kind: 'execute',
        name: 'right',
        signature: 'question:string -> right:string',
        options: {
          reads: ['question'],
          writes: ['rightResult'],
          isBarrier: false,
        },
      },
    ],
    returns: { left: 'leftResult.left', right: 'rightResult.right' },
    forward_options: { autoParallel: false, record_flow_groups: true },
    responses: [{ content: 'Left: l' }, { content: 'Right: r' }],
    expected_output: { left: 'l', right: 'r' },
    expected_trace_kinds: [
      'flow_start',
      'flow_group',
      'flow_step',
      'flow_child_trace',
      'flow_group',
      'flow_step',
      'flow_child_trace',
      'flow_group',
      'flow_done',
    ],
    expected_request_count: 2,
  });

  const extendedFlow = flow().nx(
    'reasoner',
    'userInput:string -> answer:string',
    {
      prependOutputs: [
        { name: 'reasoning', type: f.string('Reasoning').internal() },
      ],
    }
  );
  writeFixture(flowDir, 'control-node-extended-nx-signature.json', {
    kind: 'flow',
    name: 'control-node-extended-nx-signature',
    source: source('control-node-extended-nx-signature', {
      signature: extendedFlow.getSignature().toString(),
    }),
    input: { userInput: 'why?' },
    steps: [
      {
        kind: 'execute',
        name: 'reasoner',
        signature: 'userInput:string -> answer:string',
        extensions: { prependOutputs: ['reasoning!:string'] },
      },
    ],
    returns: { answer: 'reasonerResult.answer' },
    responses: [{ content: 'Reasoning: because\nAnswer: ok' }],
    expected_output: { answer: 'ok' },
    expected_request_count: 1,
  });
};

const writeProgramFixtures = () => {
  writeFixture(programDir, 'axgen-component-contract.json', {
    kind: 'program_contract',
    name: 'axgen-component-contract',
    source: source('axgen-component-contract'),
    program: 'axgen',
    signature: '"Answer questions." question:string -> answer:string',
    options: { id: 'qa' },
    expected_component_ids: ['qa::description', 'qa::instruction'],
  });

  writeFixture(programDir, 'flow-component-contract.json', {
    kind: 'program_contract',
    name: 'flow-component-contract',
    source: source('flow-component-contract'),
    program: 'flow',
    program_id: 'root.flow',
    steps: [
      {
        kind: 'execute',
        name: 'qa',
        signature: 'question:string -> answer:string',
      },
    ],
    expected_components_subset: [
      { id: 'root.flow::graph-plan', owner: 'root.flow', kind: 'flow-graph' },
    ],
  });
};

const writeDemoFixture = () => {
  const wf = flow<{ question: string }>()
    .node(
      'qa',
      new ScriptedProgram('question:string -> answer:string', { answer: 'x' })
    )
    .execute('qa', (state) => ({ question: state.question }));
  let message = '';
  try {
    wf.setDemos([{ programId: 'root.missing', traces: [] }]);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }

  writeFixture(flowDir, 'demos-node-typo.json', {
    kind: 'flow',
    name: 'demos-node-typo',
    source: source('demos-node-typo', { error: message }),
    steps: [
      {
        kind: 'execute',
        name: 'qa',
        signature: 'question:string -> answer:string',
      },
    ],
    demos: [{ programId: 'root.missing', traces: [] }],
    expected_error_contains: 'Unknown program ID',
  });
};

const writeMermaidFixtures = () => {
  const cases: Array<{
    name: string;
    document: string[];
    conditions?: string[];
  }> = [
    {
      name: 'mermaid-linear-extended-signature',
      document: [
        'flowchart TD',
        '  %%ax summarize: documentText:string -> summaryText:string(max 500) "concise summary"',
        '  %%ax format: summaryText:string -> finalReport:string',
        '  summarize[Summarize document] --> format([Format report])',
      ],
    },
    {
      name: 'mermaid-class-branch-join',
      document: [
        'flowchart LR',
        '  %%ax classify: requestText:string -> routeClass:class "support, sales"',
        '  %%ax supportReply: requestText:string -> replyText:string(max 300)',
        '  %%ax salesReply: requestText:string -> replyText:string(max 300)',
        '  %%ax send: replyText:string -> deliveredReply:string',
        '  classify{routeClass} -->|support| supportReply --> send',
        '  classify -->|sales| salesReply --> send',
      ],
    },
    {
      name: 'mermaid-feedback-loop',
      document: [
        'flowchart TD',
        '  %%ax draft: taskText:string -> draftText:string',
        '  %%ax review: draftText:string -> verdict:class "approve, revise"',
        '  draft --> review{verdict}',
        '  review -->|revise, max 3| draft',
      ],
    },
    {
      name: 'mermaid-while-loop-binding',
      conditions: ['keepPolishing'],
      document: [
        'flowchart TD',
        '  %%ax polish: draftText:string -> polishedText:string',
        '  polish -->|while keepPolishing, max 5| polish',
      ],
    },
    {
      name: 'mermaid-fan-out-and-in',
      document: [
        'flowchart TD',
        '  %%ax split: topicText:string -> questionText:string',
        '  %%ax alpha: questionText:string -> alphaAnswer:string',
        '  %%ax beta: questionText:string -> betaAnswer:string',
        '  %%ax joiner: alphaAnswer:string, betaAnswer:string -> combinedAnswer:string',
        '  split --> alpha & beta',
        '  alpha & beta --> joiner',
      ],
    },
    {
      name: 'mermaid-supported-shapes',
      document: [
        'flowchart BT',
        '  %%ax alpha: inputText:string -> alphaText:string',
        '  %%ax beta: alphaText:string -> betaText:string',
        '  %%ax gamma: betaText:string -> gammaText:string',
        '  alpha((Alpha)) --> beta(Beta) --> gamma([Gamma])',
      ],
    },
    {
      name: 'mermaid-chain-roundtrip',
      document: [
        'graph RL',
        '  %%ax first: seedText:string -> firstText:string',
        '  %%ax second: firstText:string -> secondText:string',
        '  %%ax third: secondText:string -> finalText:string',
        '  first --> second --> third',
      ],
    },
  ];

  for (const item of cases) {
    const document = item.document.join('\n');
    const conditions = Object.fromEntries(
      (item.conditions ?? []).map((name) => [name, () => false])
    );
    const bindings = item.conditions ? { conditions } : undefined;
    const first = flow(document, bindings);
    const rendered = String(first);
    const rerendered = String(flow(rendered, bindings));
    writeFixture(flowDir, `${item.name}.json`, {
      kind: 'flow_mermaid',
      name: item.name,
      source: source(item.name, {
        rendered,
        rerendered,
        plan: first.getExecutionPlan(),
      }),
      document,
      condition_names: item.conditions ?? [],
      expected_rendered: rendered,
      expected_rerendered: rerendered,
      expected_direction: first.getExecutionPlan()
        ? item.document[0]?.split(' ')[1]
        : 'TD',
    });
  }

  const built = flow<{ documentText: string }>()
    .node('summarize', 'documentText:string -> summaryText:string')
    .node('format', 'summaryText:string -> finalReport:string')
    .execute('summarize', (state) => ({ documentText: state.documentText }))
    .execute('format', (state) => ({
      summaryText: state.summarizeResult.summaryText,
    }));
  writeFixture(flowDir, 'mermaid-render-from-builder.json', {
    kind: 'flow_mermaid',
    name: 'mermaid-render-from-builder',
    operation: 'builder_render',
    source: source('mermaid-render-from-builder', { rendered: String(built) }),
    builder_steps: [
      {
        name: 'summarize',
        signature: 'documentText:string -> summaryText:string',
        reads: [],
      },
      {
        name: 'format',
        signature: 'summaryText:string -> finalReport:string',
        reads: ['summarizeResult'],
      },
    ],
    expected_rendered: String(built),
  });

  const errors: Array<{ name: string; document: string[]; expected: string }> =
    [
      {
        name: 'mermaid-error-missing-header',
        document: ['alpha --> beta'],
        expected: 'Missing flowchart header',
      },
      {
        name: 'mermaid-error-subgraph',
        document: ['flowchart TD', 'subgraph one', 'a --> b', 'end'],
        expected: 'Unsupported mermaid construct',
      },
      {
        name: 'mermaid-error-unlabeled-back-edge',
        document: [
          'flowchart TD',
          '%%ax alpha: aText:string -> bText:string',
          '%%ax beta: bText:string -> cText:string',
          'alpha --> beta',
          'beta --> alpha',
        ],
        expected: 'Back-edges need a label',
      },
      {
        name: 'mermaid-error-no-signature',
        document: ['flowchart TD', 'mystery --> other'],
        expected: 'No signature for node(s): mystery, other',
      },
      {
        name: 'mermaid-error-ambiguous-producers',
        document: [
          'flowchart TD',
          '%%ax alpha: topicText:string -> answerText:string',
          '%%ax beta: topicText:string -> answerText:string',
          '%%ax joiner: answerText:string -> finalText:string',
          'alpha & beta --> joiner',
        ],
        expected: 'produced by alpha and beta at the same distance',
      },
      {
        name: 'mermaid-error-duplicate-terminal-output',
        document: [
          'flowchart TD',
          '%%ax split: topicText:string -> questionText:string',
          '%%ax alpha: questionText:string -> answerText:string',
          '%%ax beta: questionText:string -> answerText:string',
          'split --> alpha & beta',
        ],
        expected:
          'Output field "answerText" is produced by multiple terminal nodes: alpha, beta',
      },
      {
        name: 'mermaid-error-missing-condition',
        document: [
          'flowchart TD',
          '%%ax polish: draftText:string -> polishedText:string',
          'polish -->|while missingCond| polish',
        ],
        expected: 'Missing condition binding "missingCond"',
      },
    ];
  for (const item of errors) {
    const document = item.document.join('\n');
    let message = '';
    try {
      flow(document);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    writeFixture(flowDir, `${item.name}.json`, {
      kind: 'flow_mermaid',
      name: item.name,
      operation: 'error',
      source: source(item.name, { error: message }),
      document,
      expected_error_contains: item.expected,
    });
  }
};

// Observe TS dependency semantics and results; the traced serial fallback is
// the explicit owned-worker compatibility policy of the generated targets.
const writeOwnedWorkerFallbackFixture = async () => {
  const left = new ScriptedProgram('question:string -> left:string', {
    left: 'l',
  });
  const right = new ScriptedProgram('question:string -> right:string', {
    right: 'r',
  });
  const program = flow<{ question: string }, { left: string; right: string }>()
    .node('left', left)
    .node('right', right)
    .execute('left', (state) => ({ question: state.question }))
    .execute('right', (state) => ({ question: state.question }))
    .returns((state) => ({
      left: String((state as any).leftResult.left),
      right: String((state as any).rightResult.right),
    }));
  const output = await program.forward(
    { name: 'mock' } as unknown as AxAIService,
    { question: 'override?' },
    { autoParallel: false }
  );
  const fixture = {
    kind: 'flow',
    name: 'owned-workers-custom-client-serial-fallback',
    input: {
      question: 'override?',
    },
    steps: [
      {
        kind: 'execute',
        name: 'left',
        signature: 'question:string -> left:string',
        options: {
          reads: ['question'],
          writes: ['leftResult'],
          isBarrier: false,
        },
      },
      {
        kind: 'execute',
        name: 'right',
        signature: 'question:string -> right:string',
        options: {
          reads: ['question'],
          writes: ['rightResult'],
          isBarrier: false,
        },
      },
    ],
    returns: {
      left: 'leftResult.left',
      right: 'rightResult.right',
    },
    forward_options: {},
    responses: [
      {
        content: 'Left: l',
      },
      {
        content: 'Right: r',
      },
    ],
    expected_trace_subset: [
      {
        kind: 'flow_parallel_fallback',
        payload: {
          reason: 'owned-worker-unavailable',
        },
      },
      {
        kind: 'flow_step',
        payload: {
          name: 'left',
        },
      },
      {
        kind: 'flow_step',
        payload: {
          name: 'right',
        },
      },
    ],
    expected_chat_log_subset: [
      {
        name: 'left',
        response: {
          content: 'Left: l',
        },
      },
      {
        name: 'right',
        response: {
          content: 'Right: r',
        },
      },
    ],
  };
  writeFixture(flowDir, 'owned-workers-custom-client-serial-fallback.json', {
    ...fixture,
    source: source(fixture.name, {
      output,
      nodeCalls: left.calls.length + right.calls.length,
      generatedCompatibilityPolicy:
        'Clients without owned workers preserve the TS plan and result, execute the group serially, and report flow_parallel_fallback.',
    }),
    expected_output: output,
    expected_request_count: left.calls.length + right.calls.length,
  });
};

// A ScriptedProgram that returns its scripted outputs in call order.
class QueuedProgram extends ScriptedProgram {
  private next = 0;

  constructor(
    signature: string,
    private readonly outputs: Record<string, unknown>[]
  ) {
    super(signature, outputs[0] ?? {});
  }

  override async forward(
    ai: Readonly<AxAIService>,
    values: Record<string, unknown>,
    options?: Record<string, unknown>
  ) {
    await super.forward(ai, values, options);
    const output = this.outputs[Math.min(this.next, this.outputs.length - 1)];
    this.next++;
    return output;
  }
}

// The reads, writes and barrier TS's planner gives each step of a step list,
// by node name (derive steps by their output field).
const planOptions = (steps: readonly unknown[]) => {
  const plan = new AxFlowExecutionPlanner(steps as any).getExecutionPlan();
  const byName = new Map<string, Record<string, unknown>>();
  for (const step of plan.steps ?? []) {
    byName.set(step.nodeName ?? step.produces[0] ?? step.type, {
      reads: [...step.dependencies],
      writes: [...step.produces],
      isBarrier: step.isBarrier,
    });
  }
  const groups = plan.groups.map((group) =>
    group.steps.map((step) => step.nodeName ?? step.produces[0] ?? step.type)
  );
  return { byName, groups };
};

const expectGroups = (label: string, actual: unknown, expected: unknown) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${label}: TS planned ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`
    );
  }
};

// A parallel group merges each step's changes: a later step in the group must
// not undo an earlier step's update to a key the state already held.
const writeParallelMergeFixtures = async () => {
  const ai = { name: 'mock' } as unknown as AxAIService;

  {
    const name = 'parallel-group-keeps-earlier-step-update';
    const a = new ScriptedProgram('topic:string -> summary:string', {
      summary: 'new',
    });
    const b = new ScriptedProgram('topic:string -> title:string', {
      title: 'title',
    });
    const wf = flow<{ topic: string; aResult?: unknown }>({
      autoParallel: true,
    })
      .node('a', a)
      .node('b', b)
      .execute('a', (state) => ({ topic: state.topic }))
      .execute('b', (state) => ({ topic: state.topic }))
      .returns((state) => ({
        aResult: (state as any).aResult,
        bResult: (state as any).bResult,
      }));
    const { byName, groups } = planOptions((wf as any).steps);
    expectGroups(name, groups, [['a', 'b'], ['returns']]);
    const input = { topic: 'x', aResult: { summary: 'old' } };
    const output = await wf.forward(ai, input);
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, {
        output,
        plan: normalizePlan(wf.getExecutionPlan()),
        rule: 'A later step in a parallel group keeps an earlier step update to a key the state already held.',
      }),
      input,
      steps: [
        {
          kind: 'execute',
          name: 'a',
          signature: 'topic:string -> summary:string',
          options: byName.get('a'),
        },
        {
          kind: 'execute',
          name: 'b',
          signature: 'topic:string -> title:string',
          options: byName.get('b'),
        },
      ],
      returns: { aResult: 'aResult', bResult: 'bResult' },
      responses: [{ content: 'Summary: new' }, { content: 'Title: title' }],
      expected_output: output,
      expected_request_count: 2,
    });
  }

  {
    const name = 'parallel-group-loop-keeps-each-iteration';
    const a = new QueuedProgram('topic:string -> summary:string', [
      { summary: 's1' },
      { summary: 's2' },
    ]);
    const b = new QueuedProgram('topic:string -> title:string', [
      { title: 't1' },
      { title: 't2' },
    ]);
    const wf = flow<{ topic: string; round: number }>({ autoParallel: true })
      .node('a', a)
      .node('b', b)
      .while((state) => state.round < 2)
      .execute('a', (state) => ({ topic: state.topic }))
      .execute('b', (state) => ({ topic: state.topic }))
      .map((state) => ({ ...state, round: state.round + 1 }))
      .endWhile()
      .returns((state) => ({
        aResult: (state as any).aResult,
        bResult: (state as any).bResult,
        round: state.round,
      }));
    const whileStep = (wf as any).steps[0];
    const { byName, groups } = planOptions(whileStep.meta.bodySteps);
    expectGroups(name, groups, [['a', 'b'], ['map']]);
    const input = { topic: 'x', round: 0 };
    const output = await wf.forward(ai, input);
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, {
        output,
        rule: 'Each iteration of a while loop whose body runs a parallel group keeps its updates.',
      }),
      input,
      steps: [
        {
          kind: 'while',
          name: 'rounds',
          condition: { op: 'lt', field: 'round', value: 2 },
          options: { maxIterations: 5 },
          steps: [
            {
              kind: 'execute',
              name: 'a',
              signature: 'topic:string -> summary:string',
              options: byName.get('a'),
            },
            {
              kind: 'execute',
              name: 'b',
              signature: 'topic:string -> title:string',
              options: byName.get('b'),
            },
            {
              kind: 'map',
              name: 'nextRound',
              mapper: { op: 'increment', field: 'round' },
            },
          ],
        },
      ],
      returns: { aResult: 'aResult', bResult: 'bResult', round: 'round' },
      responses: [
        { content: 'Summary: s1' },
        { content: 'Title: t1' },
        { content: 'Summary: s2' },
        { content: 'Title: t2' },
      ],
      expected_output: output,
      expected_request_count: 4,
    });
  }

  {
    const name = 'parallel-group-loop-keeps-derive-update';
    const b = new QueuedProgram('topic:string -> title:string', [
      { title: 't1' },
      { title: 't2' },
    ]);
    const wf = flow<{ topic: string; round: number }>({ autoParallel: true })
      .node('b', b)
      .while((state) => state.round < 2)
      .derive('label', 'round', (value: number) => value)
      .execute('b', (state) => ({ topic: state.topic }))
      .map((state) => ({ ...state, round: state.round + 1 }))
      .endWhile()
      .returns((state) => ({
        label: (state as any).label,
        bResult: (state as any).bResult,
        round: state.round,
      }));
    const whileStep = (wf as any).steps[0];
    const { byName, groups } = planOptions(whileStep.meta.bodySteps);
    expectGroups(name, groups, [['label', 'b'], ['map']]);
    const input = { topic: 'x', round: 0 };
    const output = await wf.forward(ai, input);
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, {
        output,
        rule: 'A derive step in a loop body parallel group keeps each iteration update.',
      }),
      input,
      steps: [
        {
          kind: 'while',
          name: 'rounds',
          condition: { op: 'lt', field: 'round', value: 2 },
          options: { maxIterations: 5 },
          steps: [
            {
              kind: 'derive',
              name: 'label',
              mapper: { op: 'copy', from: '__item', to: '__derived' },
              options: byName.get('label'),
            },
            {
              kind: 'execute',
              name: 'b',
              signature: 'topic:string -> title:string',
              options: byName.get('b'),
            },
            {
              kind: 'map',
              name: 'nextRound',
              mapper: { op: 'increment', field: 'round' },
            },
          ],
        },
      ],
      returns: { label: 'label', bResult: 'bResult', round: 'round' },
      responses: [{ content: 'Title: t1' }, { content: 'Title: t2' }],
      expected_output: output,
      expected_request_count: 2,
    });
  }
};

// A node's own run control (an AxGen constructor control) sees the node's
// path: TS's executor always runs a node at <parent>/<node>, so the events
// are at root/<node>, and at root/<outer>/<inner> inside a nested flow. A
// flow control takes the node's events over. Each fixture's step flag
// constructor_control gives that step's AxGen the recorded control.
const writeNodeControlPathFixtures = async () => {
  const lifecycle = ['started', 'completed', 'failed', 'aborted'];
  type ControlEvent = { type: string; path: string };
  const recorded = () => {
    const control = runControl();
    const events: ControlEvent[] = [];
    control.onEvent(({ type, path }) => {
      if (lifecycle.includes(type)) events.push({ type, path });
    });
    return { control, events };
  };
  const mockAI = () => {
    let requests = 0;
    const ai = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async () => {
        requests++;
        return { results: [{ index: 0, content: 'Answer: ok' }] } as never;
      },
    });
    return { ai, requests: () => requests };
  };
  const signature = 'question:string -> answer:string';
  const step = {
    kind: 'execute',
    name: 'first',
    signature,
    constructor_control: true,
  };
  for (const flowControl of [false, true]) {
    const name = flowControl
      ? 'node-constructor-control-under-flow-control'
      : 'node-constructor-control-path';
    const { ai, requests } = mockAI();
    const node = recorded();
    const wf = flow<{ question: string }, { answer: string }>()
      .node('first', new AxGen(signature, { control: node.control }))
      .execute('first', (state) => ({ question: state.question }))
      .returns((state) => ({
        answer: String((state as any).firstResult.answer),
      }));
    const run = recorded();
    const output = await wf.forward(
      ai,
      { question: 'Status?' },
      flowControl ? { control: run.control } : {}
    );
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, { output }),
      input: { question: 'Status?' },
      steps: [step],
      returns: { answer: 'answer' },
      responses: [{ content: 'Answer: ok' }],
      ...(flowControl
        ? { control: true, expected_control_events: run.events }
        : {}),
      expected_output: output,
      expected_node_control_events: node.events,
      expected_request_count: requests(),
    });
  }
  // A nested flow's node runs at root/<outer>/<inner>. Under a flow control
  // the control hears the outer flow, the nested flow and the node, each at
  // its path.
  for (const flowControl of [false, true]) {
    const { ai, requests } = mockAI();
    const node = recorded();
    const inner = flow<{ question: string }, { answer: string }>()
      .node('inner', new AxGen(signature, { control: node.control }))
      .execute('inner', (state) => ({ question: state.question }))
      .returns((state) => ({
        answer: String((state as any).innerResult.answer),
      }));
    const outer = flow<{ question: string }, { answer: string }>()
      .node('outer', inner)
      .execute('outer', (state) => ({ question: state.question }))
      .returns((state) => ({
        answer: String((state as any).outerResult.answer),
      }));
    const run = recorded();
    const output = await outer.forward(
      ai,
      { question: 'Status?' },
      flowControl ? { control: run.control } : {}
    );
    const name = flowControl
      ? 'node-constructor-control-nested-under-flow-control'
      : 'node-constructor-control-nested-path';
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, { output }),
      input: { question: 'Status?' },
      steps: [
        {
          kind: 'execute',
          name: 'outer',
          program: 'flow',
          signature,
          steps: [{ ...step, name: 'inner' }],
          returns: { answer: 'answer' },
        },
      ],
      returns: { answer: 'answer' },
      responses: [{ content: 'Answer: ok' }],
      ...(flowControl
        ? { control: true, expected_control_events: run.events }
        : {}),
      expected_output: output,
      expected_node_control_events: node.events,
      expected_request_count: requests(),
    });
  }
  // A node that fails fails the flow: the flow control hears the node's
  // failure at root/<node>, then the flow's own at root. The service error
  // is one TS does not retry.
  {
    let requests = 0;
    const ai = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async () => {
        requests++;
        throw new AxAIServiceResponseError(
          'Service fixture failure',
          'mock://chat'
        );
      },
    });
    const node = recorded();
    const wf = flow<{ question: string }, { answer: string }>()
      .node('first', new AxGen(signature, { control: node.control }))
      .execute('first', (state) => ({ question: state.question }))
      .returns((state) => ({
        answer: String((state as any).firstResult.answer),
      }));
    const run = recorded();
    let error = '';
    try {
      await wf.forward(ai, { question: 'Status?' }, { control: run.control });
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    if (!error.includes('Service fixture failure')) {
      throw new Error(`expected the flow to fail, got: ${error}`);
    }
    const name = 'node-constructor-control-failed-under-flow-control';
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      source: source(name, { error }),
      input: { question: 'Status?' },
      steps: [step],
      returns: { answer: 'answer' },
      // One scripted response: a retry would find none and fail otherwise.
      responses: [
        { error: { type: 'response', message: 'Service fixture failure' } },
      ],
      control: true,
      expected_error_contains: 'Service fixture failure',
      expected_control_events: run.events,
      expected_node_control_events: node.events,
    });
    if (requests !== 1) {
      throw new Error(`expected TS to send one request, sent ${requests}`);
    }
  }
};

// Sibling branches of one decision may end the flow with the same output
// field; the flow returns whichever branch ran, whether it is the first or
// the last producer of that field.
const writeMermaidForwardFixtures = async () => {
  const document = [
    'flowchart TD',
    '  %%ax triage: ticketText:string -> kind:class "bug, billing"',
    '  %%ax bugReply: ticketText:string -> replyText:string',
    '  %%ax billingReply: ticketText:string -> replyText:string',
    '  triage{kind}',
    '  triage -->|bug| bugReply',
    '  triage -->|billing| billingReply',
  ].join('\n');
  const cases = [
    {
      document,
      name: 'mermaid-branch-shared-terminal-output-first',
      input: { ticketText: 'The export button crashes.' },
      responses: [
        { content: 'Kind: bug' },
        { content: 'Reply Text: Fix scheduled' },
      ],
    },
    {
      document,
      name: 'mermaid-branch-shared-terminal-output-last',
      input: { ticketText: 'I was charged twice.' },
      responses: [
        { content: 'Kind: billing' },
        { content: 'Reply Text: Refund issued' },
      ],
    },
    ...[false, true, 0.02, 0.9, 0.93].map((value) => ({
      name: `mermaid-boolean-${String(value).replace('.', '-')}`,
      document: [
        'flowchart TD',
        `  %%ax triage: ticketText:string -> blocked:boolean${typeof value === 'number' ? '(evidence, threshold 0.9)' : ''}`,
        '  %%ax escalate: ticketText:string -> incident:string',
        '  %%ax normal: ticketText:string -> acknowledgement:string',
        '  triage{blocked} -->|true| escalate',
        '  triage -->|false| normal',
      ].join('\n'),
      input: { ticketText: 'Checkout failed' },
      responses: [
        {
          content:
            typeof value === 'number'
              ? JSON.stringify({ blocked: { probability: value } })
              : `Blocked: ${value}`,
        },
        {
          content: (typeof value === 'number' ? value >= 0.9 : value)
            ? 'Incident: opened'
            : 'Acknowledgement: received',
        },
      ],
    })),
    {
      name: 'mermaid-refusal',
      document: [
        'flowchart TD',
        '  %%ax triage: ticketText:string -> blocked:boolean(evidence, refusal return)',
        '  %%ax escalate: ticketText:string -> incident:string',
        '  %%ax normal: ticketText:string -> acknowledgement:string',
        '  %%ax human: ticketText:string -> review:string',
        '  triage{blocked} -->|true| escalate',
        '  triage -->|false| normal',
        '  triage -->|refused| human',
      ].join('\n'),
      input: { ticketText: 'Check this' },
      responses: [
        { content: '{"blocked":{"status":"refused"}}' },
        { content: 'Review: required' },
      ],
    },
    ...['approve', 'deny'].map((verdict) => ({
      name: `mermaid-single-${verdict}`,
      document: [
        'flowchart TD',
        '  %%ax check: ticketText:string -> verdict:class "approve, deny"',
        '  %%ax publish: ticketText:string -> resultText:string',
        '  check{verdict} -->|approve| publish',
      ].join('\n'),
      input: { ticketText: 'Check this' },
      responses: [
        { content: `Verdict: ${verdict}` },
        { content: 'Result Text: approved' },
      ],
    })),
    ...['approve', 'revise', 'exhausted'].map((verdict) => ({
      name: `mermaid-retry-${verdict}`,
      document: [
        'flowchart TD',
        '  %%ax draft: ticketText:string -> draftText:string',
        '  %%ax check: draftText:string -> verdict:class "approve, revise"',
        '  %%ax publish: draftText:string -> resultText:string',
        ...(verdict === 'exhausted'
          ? ['  %%ax human: draftText:string -> review:string']
          : []),
        '  draft --> check{verdict}',
        '  check -->|revise, max 2| draft',
        '  check -->|approve| publish',
        ...(verdict === 'exhausted' ? ['  check -->|exhausted| human'] : []),
      ].join('\n'),
      input: { ticketText: 'Check this' },
      responses: [
        { content: 'Draft Text: one' },
        { content: 'Verdict: revise' },
        { content: 'Draft Text: two' },
        { content: `Verdict: ${verdict === 'approve' ? 'approve' : 'revise'}` },
        {
          content:
            verdict === 'exhausted'
              ? 'Review: required'
              : 'Result Text: approved',
        },
      ],
    })),
  ];
  for (const { name, input, responses, document } of cases) {
    let requests = 0;
    const ai = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async () => {
        const content = responses[requests]?.content ?? '';
        requests++;
        return { results: [{ index: 0, content }] } as never;
      },
    });
    const wf = flow(document);
    const rendered = String(wf);
    const rerendered = String(flow(rendered));
    const output = await wf.forward(ai, input);
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow_mermaid',
      name,
      operation: 'forward',
      source: source(name, { rendered, rerendered, output }),
      document,
      condition_names: [],
      expected_rendered: rendered,
      expected_rerendered: rerendered,
      input,
      responses,
      expected_output: output,
      expected_request_count: requests,
    });
  }
};

const writePublicRuntimeFixtures = async () => {
  const signature = 'caseId:string -> answer:string';
  const nodeSignature = 'question:string -> answer:string';
  const ticket = { caseId: 'AX-142', diagnostic: 'private metadata' };
  const attempts: string[] = [];
  const responses = [{ content: 'Answer: checked' }];
  const mock = new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async () => {
      const response = responses.at(attempts.length);
      attempts.push('chat');
      if (!response) throw new Error('scripted client exhausted');
      return { results: [{ index: 0, content: response.content }] };
    },
  });
  const publicFlow = flow({ signature })
    .node('qa', nodeSignature)
    .executeFields('qa', { question: 'caseId' })
    .returnsNode('qa');
  const scope = { runId: 'contract-run' };
  let status: string | undefined;
  const events: { path: string; status: string }[] = [];
  const output = await publicFlow.forward(mock, ticket, {
    usageContext: scope,
    onRun: (report) => {
      status = report.status;
    },
    onProgress: (event) => {
      events.push({ path: event.path, status: event.status });
    },
  });
  const contractSpec = {
    kind: 'flow',
    flow_options: { signature },
    steps: [
      {
        name: 'qa',
        signature: nodeSignature,
        options: { bindings: { question: 'caseId' } },
      },
    ],
    returns_node: 'qa',
  };
  const name = 'public-contract-and-report';
  writeFixture(flowDir, `${name}.json`, {
    ...contractSpec,
    name,
    input: ticket,
    responses,
    forward_options: { usageContext: scope },
    expected_report_subset: { status, runId: scope.runId },
    expected_progress: events,
    expected_output: output,
    expected_request_count: attempts.length,
    expected_request_contains: ['AX-142'],
    source: source(name, { output, events }),
  });
  const missingName = 'public-contract-missing-input';
  let missingError: string | undefined;
  try {
    await publicFlow.forward(mock, {} as typeof ticket);
  } catch (error) {
    missingError = (error as Error).message;
  }
  if (!missingError)
    throw new Error('expected the flow contract to reject missing input');
  writeFixture(flowDir, `${missingName}.json`, {
    ...contractSpec,
    name: missingName,
    input: {},
    expected_error_contains: missingError,
    expected_request_count: 0,
    source: source(missingName, { error: missingError }),
  });

  const items = [
    { id: 'case / 2', question: 'Second?' },
    { id: 'case 1', question: 'First?' },
  ];
  const itemReplies = ['Second', 'First'];
  let itemRequests = 0;
  const itemAI = new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async () => ({
      results: [
        { index: 0, content: `Answer: ${itemReplies[itemRequests++]}` },
      ],
    }),
  });
  const itemFlow = flow<{ items: typeof items }>({ autoParallel: false })
    .node('answer', nodeSignature)
    .executeEach('answer', (s) => s.items, {
      id: (item) => item.id,
      input: (item) => ({ question: item.question }),
      concurrency: 2,
    })
    .returns(({ answerResult }) => ({ answers: answerResult }));
  const itemEvents: { path: string; status: string }[] = [];
  const itemOutput = await itemFlow.forward(
    itemAI,
    { items },
    {
      onProgress: ({ path, status: eventStatus }) => {
        itemEvents.push({ path, status: eventStatus });
      },
    }
  );
  const itemsSpec = {
    kind: 'flow',
    flow_options: { autoParallel: false },
    steps: [
      {
        kind: 'each',
        name: 'answer',
        signature: nodeSignature,
        options: {
          items: 'items',
          itemId: 'id',
          itemBindings: { question: 'question' },
          concurrency: 2,
        },
      },
    ],
    returns: { answers: 'answerResult' },
  };
  const itemName = 'public-execute-each';
  writeFixture(flowDir, `${itemName}.json`, {
    ...itemsSpec,
    name: itemName,
    input: { items },
    responses: itemReplies.map((reply) => ({ content: `Answer: ${reply}` })),
    expected_output: itemOutput,
    expected_request_count: itemRequests,
    expected_progress: itemEvents,
    source: source(itemName, { output: itemOutput, events: itemEvents }),
  });
  const duplicateName = 'public-execute-each-duplicate';
  const duplicateInputs = { items: [items[0]!, items[0]!] };
  let duplicateError: string | undefined;
  try {
    await itemFlow.forward(itemAI, duplicateInputs);
  } catch (error) {
    duplicateError = (error as Error).message;
  }
  if (!duplicateError) throw new Error('expected duplicate item IDs to fail');
  writeFixture(flowDir, `${duplicateName}.json`, {
    ...itemsSpec,
    name: duplicateName,
    input: duplicateInputs,
    expected_error_contains: duplicateError,
    expected_request_count: 0,
    source: source(duplicateName, { error: duplicateError }),
  });

  const chunks = ['Answer: Hello from the ', 'checkout desk.'];
  const streamAI = new AxMockAIService({
    features: { functions: false, streaming: true },
    chatResponse: async () =>
      new ReadableStream({
        start(controller) {
          for (const [index, content] of chunks.entries()) {
            controller.enqueue({
              results: [
                {
                  index: 0,
                  content,
                  ...(index === chunks.length - 1
                    ? { finishReason: 'stop' }
                    : {}),
                },
              ],
            });
          }
          controller.close();
        },
      }),
  });
  const streamOutput = [];
  for await (const delta of publicFlow.streamingForward(streamAI, ticket)) {
    streamOutput.push(delta);
  }
  const streamName = 'public-terminal-stream';
  const streamEvents = chunks.map((content, index) => ({
    results: [
      {
        index: 0,
        content,
        ...(index === chunks.length - 1 ? { finish_reason: 'stop' } : {}),
      },
    ],
  }));
  writeFixture(flowDir, `${streamName}.json`, {
    ...contractSpec,
    name: streamName,
    input: ticket,
    operation: 'streaming',
    responses: [{ stream: streamEvents }],
    stream_events: streamEvents,
    expected_streaming_output: streamOutput,
    expected_request_count: 1,
    source: source(streamName, { streamOutput }),
  });

  const optionalName = 'public-contract-optional-output';
  const optionalSignature = 'ticket:string -> escalate:boolean, reply?:string';
  const optionalFlow = flow({ signature: optionalSignature })
    .map(() => ({ escalate: true }))
    .returns(({ escalate }) => ({ escalate }));
  const optionalInput = { ticket: 'checkout cannot proceed' };
  const optionalOutput = await optionalFlow.forward(mock, optionalInput);
  writeFixture(flowDir, `${optionalName}.json`, {
    kind: 'flow',
    name: optionalName,
    flow_options: { signature: optionalSignature },
    steps: [
      {
        kind: 'map',
        name: 'result',
        output: { escalate: true, privateNote: 'internal' },
      },
    ],
    returns: { escalate: 'escalate', reply: 'writerResult.reply' },
    input: optionalInput,
    expected_output: optionalOutput,
    expected_request_count: 0,
    source: source(optionalName, { output: optionalOutput }),
  });

  const carryName = 'public-mermaid-loop-carry';
  const document = [
    'flowchart TD',
    '  %%ax draft: caseId:string, prior?:string -> draftText:string',
    '  %%ax check: draftText:string -> verdict:class "approve, revise"',
    '  %%ax publish: draftText:string -> answer:string',
    '  draft --> check{verdict}',
    '  check -->|revise, max 2| draft',
    '  check -->|approve| publish',
  ].join('\n');
  const carry = { draft: { prior: 'draft.draftText' } };
  const carryResponses = [
    { content: 'Draft Text: first draft' },
    { content: 'Verdict: revise' },
    { content: 'Draft Text: revised draft' },
    { content: 'Verdict: approve' },
    { content: 'Answer: sent' },
  ];
  const carryRequests: unknown[] = [];
  const carryAI = new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (request) => {
      const response = carryResponses[carryRequests.length]!;
      carryRequests.push(request);
      return { results: [{ index: 0, content: response.content }] };
    },
  });
  const carryFlow = flow(document, { carry });
  const carryInput = { caseId: 'revise this case' };
  const carryOutput = await carryFlow.forward(carryAI, carryInput);
  if (!JSON.stringify(carryRequests[2]).includes('Prior: first draft'))
    throw new Error('expected the revised draft to receive the previous draft');
  writeFixture(flowDir, `${carryName}.json`, {
    kind: 'flow_mermaid',
    name: carryName,
    operation: 'forward',
    document,
    carry,
    input: carryInput,
    responses: carryResponses,
    expected_rendered: String(carryFlow),
    expected_rerendered: String(flow(String(carryFlow), { carry })),
    expected_output: carryOutput,
    expected_request_count: carryRequests.length,
    expected_carry_request: { index: 2, text: 'Prior: first draft' },
    source: source(carryName, { output: carryOutput }),
  });

  const compareName = 'public-compare-models';
  const examples = [{ id: 'held-out', input: ticket, label: 'checked' }];
  const scripted = (content: string) =>
    new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async () => ({ results: [{ index: 0, content }] }),
    });
  const comparisons = await axCompareFlowModels(publicFlow, {
    ai: mock,
    path: 'root/qa',
    candidates: {
      quality: scripted('Answer: checked'),
      economy: scripted('Answer: wrong'),
    },
    examples,
    score: (answer, label) => ({
      correct: answer.answer === label,
      resolved: answer.answer === label,
    }),
    price: (report) => (report.runId.startsWith('quality/') ? 2 : 1),
    accept: (summary) => summary.correct === summary.cases,
  });
  const stableComparisons = comparisons.map(
    ({ p95Ms: _duration, ...summary }) => summary
  );
  writeFixture(flowDir, `${compareName}.json`, {
    ...contractSpec,
    name: compareName,
    operation: 'compare_models',
    comparisons: {
      path: 'root/qa',
      candidates: { economy: 'economy-model', quality: 'quality-model' },
      examples,
    },
    responses: [{ content: 'Answer: wrong' }, { content: 'Answer: checked' }],
    expected_comparisons: stableComparisons,
    source: {
      ...source(compareName, { comparisons: stableComparisons }),
      reference: ['src/ax/flow/evaluation.ts'],
    },
  });

  const cases = [
    { id: 'borderline', input: { risk: 2 } },
    { id: 'critical', input: { risk: 5 } },
  ];
  const prior = axFlowPolicy('before', (input: { risk: number }) =>
    input.risk >= 4 ? 'review' : 'accept'
  );
  const current = axFlowPolicy('after', (input: { risk: number }) =>
    input.risk >= 2 ? 'review' : 'accept'
  );
  const records = cases.map(({ id, input }) => prior.record(id, input));
  const replay = current.replay(records);
  const policyName = 'public-policy-replay';
  writeFixture(flowDir, `${policyName}.json`, {
    kind: 'flow',
    name: policyName,
    operation: 'policy_replay',
    policy_cases: cases,
    expected_policy_records: records,
    expected_policy_replay: replay,
    source: {
      ...source(policyName, { records, replay }),
      reference: ['src/ax/flow/evaluation.ts'],
    },
  });
};

const writeExecutionSearchFixtures = async () => {
  const signature = 'question:string -> answer:string';
  const bindings = { question: 'question' };
  const program = flow({ signature })
    .node('reply', signature)
    .executeFields('reply', bindings)
    .returnsNode('reply');
  const constraints = {
    minQuality: 1,
    maxQualityRegression: 0,
    requiredPaths: ['root/reply'],
  };
  const features = (input: { question: string }) => ({
    length: input.question.startsWith('short')
      ? 1
      : input.question.startsWith('long')
        ? 9
        : 100,
  });
  const metric = (output: { answer: string }) =>
    Number(output.answer === 'correct');
  for (const variant of [
    'saved-plan',
    'rejects-held-out-regression',
    'learned-router',
    'guarded-stream',
    'fused-workflow',
    'split-outputs',
    'omit-optional',
  ]) {
    const learning = variant === 'learned-router';
    const guarded = variant === 'guarded-stream';
    const rejected = variant === 'rejects-held-out-regression';
    const fused = variant === 'fused-workflow';
    const split = variant === 'split-outputs';
    const reduced = variant === 'omit-optional';
    const absentNote = 'Private optional note';
    const extractionSignature = 'question:string -> summary:string';
    const replySignature = 'context:json -> answer:string';
    const splitSignature = 'question:string -> ready:boolean, answer:string';
    const reducedSignature = 'question:string, notes?:string -> answer:string';
    const publicSignature = split
      ? splitSignature
      : reduced
        ? reducedSignature
        : signature;
    const fields = reduced ? { ...bindings, notes: 'notes' } : bindings;
    const linear = flow({ signature })
      .node('prepare', extractionSignature)
      .executeFields('prepare', bindings)
      .node('reply', replySignature)
      .executeFields('reply', { context: 'prepareResult' })
      .returnsNode('reply');
    const original = fused
      ? linear
      : split || reduced
        ? flow({ signature: publicSignature, autoParallel: false })
            .node('reply', publicSignature)
            .executeFields('reply', fields)
            .returnsNode('reply')
        : program;
    const rewrites = fused
      ? { fuse: true }
      : split
        ? { split: true }
        : reduced
          ? { omitOptional: ['notes'] }
          : undefined;
    const replies: { content: string }[] = [];
    const requestModels: string[] = [];
    const scripted = (name: string) =>
      new AxMockAIService({
        name,
        features: { functions: false, streaming: false },
        chatResponse: async (request) => {
          const prompt = JSON.stringify(request.chatPrompt);
          const fails =
            name === 'small-model' &&
            ((rejected && prompt.includes('held-out')) ||
              (learning && prompt.includes('long')) ||
              (guarded && prompt.includes('production')));
          const system = String(request.chatPrompt[0]?.content);
          const extracts =
            fused &&
            system.includes('Summary (wire key') &&
            !system.includes('Answer (wire key');
          const hasReady = system.includes('Ready (wire key');
          const hasAnswer = system.includes('Answer (wire key');
          const content = split
            ? [hasReady && 'Ready: true', hasAnswer && 'Answer: correct']
                .filter(Boolean)
                .join('\n')
            : reduced && prompt.includes(absentNote)
              ? 'Answer: wrong'
              : extracts
                ? 'Summary: extracted'
                : fails
                  ? 'Answer: wrong'
                  : 'Answer: correct';
          replies.push({ content });
          requestModels.push(name);
          return { results: [{ index: 0, content }] };
        },
      });
    const primary = scripted('scripted-chat');
    const candidate = scripted('small-model');
    const examples = (
      learning ? ['short training', 'long training'] : ['training']
    ).map((question) => ({
      input: { question, ...(reduced ? { notes: absentNote } : {}) },
      id: question,
    }));
    const validationExamples = (
      learning ? ['short held-out', 'long held-out'] : ['held-out']
    ).map((question) => ({
      input: { question, ...(reduced ? { notes: absentNote } : {}) },
      id: question,
    }));
    const config = {
      revision: 'answer-v1',
      replaySafe: true as const,
      objective: 'cost' as const,
      constraints: rewrites
        ? { minQuality: 1, maxQualityRegression: 0 }
        : constraints,
      budget: { maxEvaluations: learning ? 8 : guarded ? 6 : 4 },
      examples,
      validationExamples,
      ...(learning ? { minLeafSize: 1 } : {}),
    };
    const runtimeBindings = {
      revision: config.revision,
      models: rewrites ? {} : { small: candidate },
      rewrites,
      ...(learning ? { features } : {}),
      ...(guarded
        ? {
            escalation: {
              replaySafe: true as const,
              accept: (
                _input: { question: string },
                output: { answer: string }
              ) => output.answer === 'correct',
            },
          }
        : {}),
    };
    const result = await axOptimizeExecution(original, {
      ...config,
      ...runtimeBindings,
      ai: primary,
      metric,
      price: (report) =>
        report.events.some(
          (event) =>
            event.route === 'candidate' ||
            event.path === 'root/fused' ||
            event.path === 'root/first'
        )
          ? 1
          : 2,
    });
    const applyInput = {
      question: 'production',
      ...(reduced ? { notes: absentNote } : {}),
    };
    const applied = result.plan
      ? axApplyExecutionPlan(original, result.plan, runtimeBindings)
      : undefined;
    const deltas = [];
    if (guarded && applied) {
      for await (const delta of applied.streamingForward(primary, applyInput)) {
        deltas.push(delta);
      }
    }
    const output =
      applied && !guarded
        ? await applied.forward(primary, applyInput)
        : undefined;
    const expectedSearch = {
      status: result.status,
      evaluations: result.evaluations,
      validationReason: result.validationReason,
      training: {
        baseline: { cost: result.training.baseline.cost },
        selected: { cost: result.training.selected?.cost },
      },
      validation: {
        baseline: { quality: result.validation?.baseline.quality },
        selected: { quality: result.validation?.selected?.quality },
      },
      ...(result.plan
        ? {
            plan: {
              version: result.plan.version,
              physical: result.plan.physical,
            },
          }
        : {}),
    };
    const name = `execution-search-${variant}`;
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      operation: 'execution_search',
      flow_options: {
        signature: publicSignature,
        ...(split || reduced ? { autoParallel: false } : {}),
      },
      steps: fused
        ? [
            {
              name: 'prepare',
              signature: extractionSignature,
              options: { bindings },
            },
            {
              name: 'reply',
              signature: replySignature,
              options: { bindings: { context: 'prepareResult' } },
            },
          ]
        : [
            {
              name: 'reply',
              signature: publicSignature,
              options: { bindings: fields },
            },
          ],
      returns_node: 'reply',
      execution_search: {
        ...config,
        forwardOptions: { model: 'scripted-chat' },
        models: rewrites ? {} : { small: 'small-model' },
        rewrites,
        ...(guarded ? { escalation: { replaySafe: true } } : {}),
      },
      search_features: learning,
      responses: replies,
      expected_search: expectedSearch,
      expected_request_models: requestModels,
      ...(reduced
        ? {
            expected_request_excludes: { indices: [1, 3, 4], text: absentNote },
          }
        : {}),
      ...(applied ? { apply_input: applyInput } : {}),
      ...(output ? { expected_output: output } : {}),
      ...(guarded ? { expected_deltas: deltas } : {}),
      source: {
        ...source(name, { result: expectedSearch, output, deltas }),
        reference: [
          'src/ax/flow/executionPlan.ts',
          'src/ax/flow/optimization.ts',
        ],
      },
    });
  }
};

const writeDecisionExecutionFixtures = async () => {
  const signature = 'question:string -> answer:string';
  const names = { question: 'question' } as const;
  const program = flow({ signature })
    .node('reply', signature)
    .executeFields('reply', names)
    .returnsNode('reply');
  for (const variant of [
    'routes-or-falls-back',
    'rechecks-escalation',
    'blocks-unverified-fallback',
  ]) {
    const routing = variant === 'routes-or-falls-back';
    const blocks = variant === 'blocks-unverified-fallback';
    const replies: { content: string }[] = [];
    const requestModels: string[] = [];
    function record(model: string, content: string) {
      replies.push({ content });
      requestModels.push(model);
    }
    const scripted = (model: string) =>
      new AxMockAIService<string>({
        name: model,
        features: { functions: false, streaming: false },
        chatResponse: async (request) => {
          const text = JSON.stringify(request.chatPrompt);
          const rejected =
            text.includes('block delivery') ||
            (!routing &&
              model === 'small-model' &&
              text.includes('production'));
          const content = rejected ? 'Answer: wrong' : 'Answer: correct';
          record(model, content);
          return { results: [{ index: 0, content }] };
        },
      });
    const primary = scripted('scripted-chat');
    const small = scripted('small-model');
    const long = scripted('long-model');
    const judge = ai({
      name: 'openai-decisions',
      apiKey: 'fixture',
      options: {
        fetch: async (_, request) => {
          const prompt = String(request?.body);
          const values = routing
            ? prompt.includes('tie trial')
              ? [0.8, 0.8]
              : prompt.includes('long case train') ||
                  prompt.includes('long case test')
                ? [0.9, 0.2]
                : [0.2, 0.9]
            : [prompt.includes('wrong') ? 0.1 : 0.9];
          const answers = values.map((probability, i) => ({
            name: `check${i}`,
            type: 'predicate',
            probability,
          }));
          record(
            'judge-model',
            JSON.stringify(
              Object.fromEntries(
                answers.map(({ name, probability }) => [
                  name,
                  { status: 'answered', probability },
                ])
              )
            )
          );
          return Response.json({
            model: 'gpt-6-luna',
            answers,
            usage: {
              input_tokens: 8,
              output_tokens: 2,
              total_tokens: 10,
              input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
              output_tokens_details: { reasoning_tokens: 0 },
            },
          });
        },
      },
    });
    const checks: Record<string, string> = routing
      ? { long: 'Is this a long case?', small: 'Is this a short case?' }
      : { localVerificationId: 'Is the answer supported by the evidence?' };
    const choices: Record<string, AxAIService> = routing
      ? { long, small }
      : { small };
    const routeBinding = {
      path: 'root/reply',
      when: checks,
      query: (input: { question: string }) => input.question,
    };
    const verificationBinding = {
      checks,
      onFailure: 'escalate' as const,
      replaySafe: true as const,
      evidence: (_input: { question: string }, output: { answer: string }) =>
        JSON.stringify(output),
    };
    const bindings = {
      revision: 'reply-v1',
      models: choices,
      decisionModel: judge,
      ...(routing
        ? { routing: routeBinding }
        : { verification: verificationBinding }),
    };
    const examples = (
      routing ? ['short case train', 'long case train'] : ['train']
    ).map((question) => ({ input: { question } }));
    const validationExamples = (
      routing ? ['short case test', 'long case test'] : ['test']
    ).map((question) => ({ input: { question } }));
    const settings = {
      replaySafe: true as const,
      examples,
      validationExamples,
      objective: 'cost' as const,
      constraints: { minQuality: 1, requiredPaths: ['root/reply'] },
      budget: { maxEvaluations: routing ? 8 : 6 },
    };
    const result = await axOptimizeExecution(program, {
      ...bindings,
      ...settings,
      ai: primary,
      metric: (answer) => Number(answer.answer === 'correct'),
      price: (report) =>
        report.events.some(
          (event) =>
            event.route === 'candidate' || event.path === 'root/routing/check'
        )
          ? 1
          : routing
            ? 3
            : 2,
    });
    if (!result.plan)
      throw new Error(
        `Expected a recommended decision plan for ${variant}: ${JSON.stringify(result)}`
      );
    const plan = axApplyExecutionPlan(program, result.plan, bindings);
    const applyInput = {
      question: routing
        ? 'tie trial'
        : blocks
          ? 'block delivery'
          : 'production',
    };
    const deltas = [];
    let streamError: string | undefined;
    try {
      for await (const delta of plan.streamingForward(primary, applyInput))
        deltas.push(delta);
    } catch (error) {
      if (!blocks) throw error;
      streamError = (error as Error).message;
    }
    if (blocks && (!streamError || deltas.length))
      throw new Error('Expected verification to block every delta');
    const strategy = result.plan.physical.default;
    const expectedSearch = {
      status: result.status,
      evaluations: result.evaluations,
      validationReason: result.validationReason,
      training: {
        baseline: { cost: result.training.baseline.cost },
        selected: { cost: result.training.selected?.cost },
      },
      plan: {
        version: result.plan.version,
        physical: {
          default: {
            models: strategy.models,
            decisions: strategy.decisions,
            ...(strategy.routing
              ? {
                  routing: {
                    path: strategy.routing.path,
                    names: strategy.routing.names,
                  },
                }
              : {}),
          },
        },
      },
    };
    const name = `execution-decisions-${variant}`;
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      operation: 'execution_search',
      flow_options: { signature },
      steps: [{ name: 'reply', signature, options: { bindings: names } }],
      returns_node: 'reply',
      client_features: { structured_outputs: true },
      execution_search: {
        ...settings,
        revision: bindings.revision,
        models: routing
          ? { long: 'long-model', small: 'small-model' }
          : { small: 'small-model' },
        decisionModel: 'judge-model',
        forwardOptions: { model: 'scripted-chat' },
        ...(routing
          ? { routing: { path: routeBinding.path, when: checks } }
          : {
              verification: {
                checks,
                onFailure: verificationBinding.onFailure,
                replaySafe: true,
              },
            }),
      },
      responses: replies,
      expected_search: expectedSearch,
      expected_request_models: requestModels,
      apply_input: applyInput,
      expected_deltas: deltas,
      expected_stream_error: streamError,
      ...(!routing
        ? {
            expected_request_excludes: {
              indices: requestModels.flatMap((model, index) =>
                model === 'judge-model' ? [index] : []
              ),
              text: 'localVerificationId',
            },
          }
        : {}),
      source: {
        ...source(name, { result: expectedSearch, deltas, streamError }),
        reference: [
          'src/ax/flow/decisions.ts',
          'src/ax/flow/executionPlan.ts',
          'src/ax/flow/optimization.ts',
        ],
      },
    });
  }
};

const writeAgentSpecializationFixture = async () => {
  const signature = 'question:string -> answer:string';
  const agentOptions = { directResponse: 'off', maxTurns: 3 } as const;
  const createProgram = () => agent(signature, agentOptions);
  const actorCode = 'final("Answer the question", {})';
  const runtime = Array.from({ length: 2 }, () => ({
    expected_code: actorCode,
    result: { type: 'final', args: ['Answer the question', {}] },
  }));
  const usage = { prompt_tokens: 19, completion_tokens: 1, total_tokens: 20 };
  const responses: { content: string; usage: typeof usage }[] = [];
  const requests: string[] = [];
  const client = new AxMockAIService<string>({
    name: 'scripted-chat',
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      const system = String(chatPrompt[0]?.content);
      const prompt = JSON.stringify(chatPrompt);
      const actor =
        system.includes('You (`distiller`)') ||
        system.includes('You (`executor`)');
      const responder = system.includes('Context Data');
      const rejected =
        !actor && !responder && prompt.includes('needs original');
      const content = actor
        ? `Javascript Code: ${actorCode}`
        : rejected
          ? 'Answer: discarded'
          : 'Answer: correct';
      requests.push(prompt);
      responses.push({
        content: actor
          ? JSON.stringify({ javascriptCode: actorCode })
          : content,
        usage,
      });
      return {
        results: [{ index: 0, content }],
        modelUsage: {
          ai: 'scripted-chat',
          model: 'scripted-chat',
          tokens: { promptTokens: 19, completionTokens: 1, totalTokens: 20 },
        },
      };
    },
  });
  const cases = (...questions: string[]) =>
    questions.map((question) => ({ input: { question } }));
  const search = {
    revision: 'v1',
    replaySafe: true,
    examples: cases('train 1', 'train 2'),
    validationExamples: cases('test 1', 'test 2'),
    specializationExamples: cases('private teacher 1', 'private teacher 2'),
    specialize: { stateless: true },
    constraints: { minQuality: 1, maxQualityRegression: 0 },
    budget: { maxEvaluations: 14 },
    objective: 'tokens',
  } as const;
  const accepts = (_input: { question: string }, output: { answer: string }) =>
    output.answer === 'correct';
  const original = createProgram();
  const result = await axOptimizeExecution(original, {
    ...search,
    ai: client,
    createProgram,
    metric: (output) => Number(output.answer === 'correct'),
    escalation: { replaySafe: true, accept: accepts },
  });
  if (
    !result.plan ||
    !result.demos ||
    result.plan.physical.default.rewrite.kind !== 'specialize'
  ) {
    throw new Error(
      'Agent specialization did not improve the held-out results'
    );
  }
  const { trajectory, support } = result.plan.physical.default.rewrite;
  const expectedSearch = {
    status: result.status,
    evaluations: result.evaluations,
    training: {
      baseline: { tokens: result.training.baseline.tokens },
      selected: { tokens: result.training.selected?.tokens },
    },
    validation: {
      baseline: { tokens: result.validation?.baseline.tokens },
      selected: { tokens: result.validation?.selected?.tokens },
    },
    plan: {
      version: result.plan.version,
      physical: {
        default: { rewrite: { kind: 'specialize', trajectory, support } },
      },
    },
    demos: result.demos,
  };
  const input = { question: 'needs original' };
  const bound = axApplyExecutionPlan(createProgram(), result.plan, {
    ...search,
    demos: result.demos,
    escalation: { replaySafe: true, accept: accepts },
  });
  const deltas = [];
  for await (const delta of bound.streamingForward(client, input)) {
    deltas.push(delta);
  }
  if (responses.at(-4)?.content !== 'Answer: discarded') {
    throw new Error(
      'Expected a rejected specialist draft before the full agent'
    );
  }
  if (!requests.at(-4)?.includes('private teacher 1')) {
    throw new Error(
      'The specialist did not receive the private demonstrations'
    );
  }
  const name = 'execution-specializes-agent-with-private-teacher-demos';
  writeFixture(flowDir, `${name}.json`, {
    kind: 'flow',
    name,
    operation: 'execution_search',
    agent_execution: {
      signature,
      options: agentOptions,
      runtime_script: runtime,
    },
    execution_search: {
      ...search,
      escalation: { replaySafe: true },
      forwardOptions: { model: 'scripted-chat' },
    },
    responses,
    expected_search: expectedSearch,
    expected_request_models: responses.map(() => 'scripted-chat'),
    expected_request_includes: {
      indices: [responses.length - 4],
      text: 'private teacher 1',
    },
    apply_input: input,
    expected_deltas: deltas,
    source: {
      ...source(name, { result: expectedSearch, deltas }),
      reference: [
        'src/ax/flow/optimization.ts',
        'src/ax/flow/executionPlan.ts',
      ],
    },
  });
};

const writeOptimizeExecutionPinnedFixture = async () => {
  const signature = 'question:string -> answer:string';
  const programOptions = { model: 'pinned-model' };
  const fields = { question: 'question' } as const;
  const revision = 'reply-v1';
  const program = flow({ signature })
    .node('reply', ax(signature, programOptions))
    .executeFields('reply', fields)
    .returnsNode('reply');
  const responses: { content: string }[] = [];
  const requestModels: string[] = [];
  const client = new AxMockAIService<string>({
    name: 'scripted-chat',
    features: { functions: false, streaming: false },
    chatResponse: async (request) => {
      requestModels.push(String(request.model));
      const content = 'Answer: correct';
      responses.push({ content });
      return { results: [{ index: 0, content }] };
    },
  });
  const alternative = new AxMockAIService<string>({
    name: 'small-model',
    chatResponse: async () => {
      throw new Error('A constructor model pin must not be replaced');
    },
  });
  const config = {
    revision,
    replaySafe: true,
    objective: 'cost',
    constraints: { minQuality: 1 },
    examples: [{ input: { question: 'train' } }],
    validationExamples: [{ input: { question: 'validation' } }],
    budget: { maxEvaluations: 4 },
  } as const;
  const selected = await optimize(program, {
    ...config,
    ai: client,
    models: { small: alternative },
    metric: (output) => Number(output.answer === 'correct'),
    price: () => 2,
  });
  const operation = program.getExecutionPlan({ detail: true }).operations?.[0];
  if (
    !operation?.pinned ||
    selected.trials.length ||
    requestModels[0] !== programOptions.model
  ) {
    throw new Error('Execution search changed the constructor model');
  }
  const pinnedPaths = [operation.path];
  const expected = {
    status: selected.status,
    trials: selected.trials,
    evaluations: selected.evaluations,
  };
  const name = 'execution-optimize-keeps-constructor-model';
  writeFixture(flowDir, `${name}.json`, {
    kind: 'flow',
    name,
    operation: 'execution_search',
    flow_options: { signature },
    steps: [
      {
        name: 'reply',
        signature,
        options: { bindings: fields },
        program_options: programOptions,
      },
    ],
    returns_node: 'reply',
    execution_search: { ...config, models: { small: 'small-model' } },
    responses,
    expected_search: expected,
    expected_pinned_paths: pinnedPaths,
    expected_request_models: requestModels,
    source: {
      ...source(name, { result: expected, pinnedPaths, requestModels }),
      reference: ['src/ax/dsp/optimize.ts', 'src/ax/flow/optimization.test.ts'],
    },
  });
};

const writeStandaloneDecisionFixtures = async () => {
  for (const operation of ['decision_checks', 'rerank'] as const) {
    const requests: string[] = [];
    const responses: { content: string }[] = [];
    const scores: readonly (readonly (number | null)[])[] =
      operation === 'rerank'
        ? [
            [0.9, 0.2, null, 0.83, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.9, 0.88],
            [0.93],
          ]
        : [[0.98, null, 0.2]];
    const client = ai({
      name: 'openai-decisions',
      apiKey: 'fixture',
      options: {
        fetch: async (_, request) => {
          const probabilities = scores[requests.length];
          if (!probabilities) throw new Error('Unexpected decision request');
          requests.push(String(request?.body));
          const responsesForBatch = probabilities.map((probability, i) => [
            `check${i}`,
            probability === null
              ? { status: 'refused' }
              : { status: 'answered', probability },
          ]);
          responses.push({
            content: JSON.stringify(Object.fromEntries(responsesForBatch)),
          });
          return Response.json({
            model: 'gpt-6-luna',
            answers: probabilities.map((probability, i) =>
              probability === null
                ? { name: `check${i}`, type: 'refusal', reason: 'Out of scope' }
                : { name: `check${i}`, type: 'predicate', probability }
            ),
            usage: {
              input_tokens: 8,
              output_tokens: 2,
              total_tokens: 10,
              input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
              output_tokens_details: { reasoning_tokens: 0 },
            },
          });
        },
      },
    });
    const checks = {
      amountPrivateKey: 'Is the amount supported?',
      datePrivateKey: 'Is the invoice date supported?',
      payerPrivateKey: 'Is the payer supported?',
    };
    const evidence = 'Invoice total is USD 12.00. The payer is unknown.';
    const candidates = Array.from({ length: 13 }, (_, i) => ({
      id: `private-id-${i}`,
      text: `Preview ${i}`,
      internal: 'hidden note',
    }));
    const query = 'Find the invoice with the matching total';
    const options = { minProbability: 0.8, topK: 4 };
    const expected =
      operation === 'rerank'
        ? await axRerank(client, query, candidates, options)
        : Object.fromEntries(
            Object.entries(
              await axDecisionChecks(client, evidence, checks, options)
            ).map(([field, { provenance: _provenance, ...answer }]) => [
              field,
              answer,
            ])
          );
    const privateText =
      operation === 'rerank'
        ? ['private-id-', 'hidden note']
        : Object.keys(checks);
    if (
      requests.length !== scores.length ||
      privateText.some((secret) =>
        requests.some((body) => body.includes(secret))
      )
    ) {
      throw new Error(
        'Decision requests leaked local data or used the wrong number of batches'
      );
    }
    const name =
      operation === 'rerank'
        ? 'decision-rerank-keeps-candidate-metadata-local'
        : 'decision-checks-include-refusal-and-threshold';
    writeFixture(flowDir, `${name}.json`, {
      kind: 'flow',
      name,
      operation,
      ...(operation === 'rerank'
        ? { query, candidates }
        : { evidence, checks }),
      decision_options: options,
      client_features: { structured_outputs: true },
      responses,
      expected_output: expected,
      expected_request_count: requests.length,
      private_text: privateText,
      source: {
        ...source(name, { output: expected, count: requests.length }),
        reference: [
          'src/ax/flow/decisions.ts',
          'src/ax/flow/decisions.test.ts',
        ],
      },
    });
  }
};

writeProgramFixtures();
writePlanFixtures();
await runSimpleForward();
await writeParallelMergeFixtures();
await writeOwnedWorkerFallbackFixture();
await writeExecutionRuntimeFixtures();
await writeMapAndCacheFixtures();
await writeControlFlowRuntimeFixtures();
writeDemoFixture();
writeMermaidFixtures();
await writeNodeControlPathFixtures();
await writeMermaidForwardFixtures();
await writePublicRuntimeFixtures();
await writeExecutionSearchFixtures();
await writeDecisionExecutionFixtures();
await writeAgentSpecializationFixture();
await writeOptimizeExecutionPinnedFixture();
await writeStandaloneDecisionFixtures();

console.log('wrote TS-derived AxFlow AxIR conformance fixtures');

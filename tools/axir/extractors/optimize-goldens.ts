import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clusterFailures } from '../../../src/ax/agent/agentInternal/playbookEvolve/failureClusters.js';
import { mineWeakness } from '../../../src/ax/agent/agentInternal/playbookEvolve/weaknessMiner.js';
import {
  AX_HOST_SNIPPET_MARKER,
  AX_INPUTS_PATCH_GLOBAL,
} from '../../../src/ax/agent/agentInternal/sharedSession.js';
import { buildActionLog } from '../../../src/ax/agent/contextManager.js';
import { agent } from '../../../src/ax/agent/index.js';
import {
  adjustEvalScoreForActions,
  buildAgentJudgeCriteria,
  mapAgentJudgeQualityToScore,
  normalizeAgentEvalDataset,
  resolveAgentOptimizeTargetIds,
} from '../../../src/ax/agent/optimize.js';
import type { AxCodeRuntime } from '../../../src/ax/agent/rlm.js';
import { AxMockAIService } from '../../../src/ax/ai/mock/api.js';
import { optimize as optimizeProgram } from '../../../src/ax/dsp/optimize.js';
import { AxACE } from '../../../src/ax/dsp/optimizers/ace.js';
import {
  applyCuratorOperations,
  createEmptyPlaybook,
  dedupePlaybookByContent,
  renderPlaybook,
  updateBulletFeedback,
} from '../../../src/ax/dsp/optimizers/acePlaybook.js';
import type {
  AxACECuratorOperation,
  AxACEPlaybook,
  AxACEReflectionOutput,
} from '../../../src/ax/dsp/optimizers/aceTypes.js';
import { AxGEPA } from '../../../src/ax/dsp/optimizers/gepa.js';
import { getGEPAUpdateGroup } from '../../../src/ax/dsp/optimizers/gepaDependencies.js';
import { scalarizeGEPAScores } from '../../../src/ax/dsp/optimizers/gepaEvaluation.js';
import { summarizeGEPATraces } from '../../../src/ax/dsp/optimizers/gepaReflection.js';
import { AxGEPAComponentSelector } from '../../../src/ax/dsp/optimizers/gepaSelection.js';
import {
  buildParetoFront,
  hypervolume2D,
} from '../../../src/ax/dsp/optimizers/paretoUtils.js';
import { playbook } from '../../../src/ax/dsp/playbook.js';
import { AxSignature, f } from '../../../src/ax/dsp/sig.js';
import { ax } from '../../../src/ax/dsp/template.js';
import { legacyCompletionFixture } from './agent-fixture-mode.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Fixture = Record<string, Json>;

const outRoot = process.env.AXIR_CONFORMANCE_OUT_ROOT ?? process.cwd();
const outDir = join(outRoot, 'ir/conformance/axoptimize');

function stable(value: unknown, parentKey = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => stable(item, parentKey));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const ordered =
      parentKey === 'input' ||
      parentKey === 'output' ||
      parentKey === 'expected_output' ||
      parentKey === 'component_map' ||
      parentKey === 'componentMap' ||
      parentKey === 'engine_response' ||
      parentKey === 'sections'
        ? entries
        : entries.sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(
      ordered.map(([key, item]) => [key, stable(item, key)])
    );
  }
  return value;
}

function writeFixture(name: string, fixture: Fixture): void {
  const record =
    fixture.kind === 'optimize' && (fixture.program ?? 'agent') === 'agent'
      ? legacyCompletionFixture(fixture)
      : fixture;
  writeFileSync(
    join(outDir, `${name}.json`),
    `${JSON.stringify(stable({ name, ...record }), null, 2)}\n`
  );
}

// The deterministic ACE playbook helpers stamp `new Date().toISOString()` onto
// bullets and playbook metadata. The lowered AxIR ops instead take an explicit
// `now` input so the conformance fixtures stay reproducible. Freeze the clock to
// a fixed ISO timestamp around the TS calls so the TS-derived golden matches the
// value the lowered op produces when given the same `now`.
function withFrozenClock<T>(now: string, fn: () => T): T {
  const RealDate = Date;
  const fixedMs = RealDate.parse(now);
  class FrozenDate extends RealDate {
    constructor(...args: any[]) {
      super(...(args.length === 0 ? [fixedMs] : args));
    }
    static now(): number {
      return fixedMs;
    }
  }
  (globalThis as { Date: DateConstructor }).Date =
    FrozenDate as unknown as DateConstructor;
  try {
    return fn();
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
  }
}

const ACE_NOW = '2024-01-02T03:04:05.000Z';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function touchReferenceBehavior(): void {
  AxSignature.create('question:string -> answer:string');
  buildAgentJudgeCriteria('Prefer grounded answers.');
  mapAgentJudgeQualityToScore('excellent');
  normalizeAgentEvalDataset([{ input: { question: 'Capital?' } }] as any);
  adjustEvalScoreForActions(
    0.8,
    {
      input: { question: 'Capital?' },
      expectedActions: ['search_docs'],
    } as any,
    {
      completionType: 'final',
      output: { answer: 'Paris' },
      actionLog: [],
      functionCalls: [
        { name: 'search_docs', qualifiedName: 'tools.search_docs' },
      ],
      toolErrors: [],
      turnCount: 1,
    } as any
  );
  resolveAgentOptimizeTargetIds(
    [
      { id: 'ctx.root.actor' },
      { id: 'task.root.actor' },
      { id: 'task.root.responder' },
    ],
    'all'
  );
  scalarizeGEPAScores({ faithfulness: 0.7, helpfulness: 0.9 });
  const targets = [
    {
      id: 'qa::instruction',
      kind: 'instruction',
      current: 'answer',
      owner: 'qa',
    },
    {
      id: 'qa::rubric',
      kind: 'instruction',
      current: 'be precise',
      owner: 'qa',
      dependsOn: ['qa::instruction'],
    },
  ];
  const selector = new AxGEPAComponentSelector(targets);
  selector.recordProposal('qa::instruction');
  selector.recordResult('qa::instruction', true, 0);
  selector.pick(1, () => 0.5);
  selector.snapshot();
  getGEPAUpdateGroup(targets[1]!, targets);
  summarizeGEPATraces([
    {
      score: 0.7,
      calls: [
        {
          componentId: 'search',
          fn: 'search',
          ok: true,
          ms: 5,
          args: { query: 'x' },
          result: { ok: true },
        },
      ],
      output: { answer: 'yes' },
    },
  ]);
  buildParetoFront([
    { idx: 0, scores: { faithfulness: 0.8, helpfulness: 0.6 } },
    { idx: 1, scores: { faithfulness: 0.7, helpfulness: 0.9 } },
  ]);
  hypervolume2D([
    { faithfulness: 0.8, helpfulness: 0.6 },
    { faithfulness: 0.7, helpfulness: 0.9 },
  ]);
}

mkdirSync(outDir, { recursive: true });
for (const file of readdirSync(outDir)) {
  if (file.endsWith('.json')) rmSync(join(outDir, file));
}
touchReferenceBehavior();

writeFixture('axgen-component-inventory', {
  kind: 'optimize',
  operation: 'components',
  program: 'axgen',
  signature: 'query:string -> answer:string',
  options: { id: 'qa', instruction: 'Answer succinctly.' },
  tools: [
    {
      args: { query: { min: 1, type: 'string' } },
      description: 'Search docs',
      name: 'search_docs',
      result: { title: 'Docs' },
    },
  ],
  expected_components_subset: [
    {
      current: 'Answer succinctly.',
      id: 'qa::instruction',
      kind: 'instruction',
      owner: 'qa',
    },
    {
      current: 'Search docs',
      id: 'qa::fn:search_docs:desc',
      kind: 'fn-desc',
    },
    {
      current: 'search_docs',
      format: 'snake_case',
      id: 'qa::fn:search_docs:name',
      kind: 'fn-name',
    },
  ],
});

const gepaComponents = [
  {
    constraints: 'Keep the word answer in the instruction.',
    current: 'Base answer instruction',
    description: 'Primary prompt instruction.',
    id: 'qa::instruction',
    kind: 'instruction',
    owner: 'qa',
    preserve: ['answer'],
  },
  {
    current: 'base_style',
    dependsOn: ['qa::instruction'],
    description: 'Naming style primitive.',
    format: 'snake_case',
    id: 'qa::style',
    kind: 'instruction',
    owner: 'qa',
  },
];

const selectorTargets = gepaComponents.map((component) => ({
  current: component.current,
  dependsOn: component.dependsOn,
  id: component.id,
  kind: component.kind,
  owner: component.owner,
}));
const selector = new AxGEPAComponentSelector(selectorTargets);
selector.recordProposal('qa::instruction');
selector.recordResult('qa::instruction', true, 0);
selector.recordProposal('qa::style');
selector.recordResult('qa::style', false, 1);
const selectorSnapshot = selector.snapshot();
const _gepaPareto = buildParetoFront(
  [
    { idx: 0, scores: { faithfulness: 0.6, helpfulness: 0.7 } },
    { idx: 1, scores: { faithfulness: 0.8, helpfulness: 0.8 } },
    { idx: 2, scores: { faithfulness: 0.9, helpfulness: 0.4 } },
  ],
  0
);
const gepaTraceSummary = summarizeGEPATraces(
  [
    {
      calls: [
        {
          args: { query: 'What changed in the prompt?' },
          componentId: 'qa::instruction',
          fn: 'search_docs',
          ms: 12,
          ok: true,
          result: {
            body: 'Reflection improved the instruction.',
            title: 'GEPA notes',
          },
        },
      ],
      output: { answer: 'Improved.' },
      score: 0.82,
    },
  ],
  { maxRows: 1, maxValueChars: 80 }
);

writeFixture('gepa-max-metric-calls-error', {
  kind: 'optimize',
  operation: 'gepa',
  program: 'axgen',
  components: [gepaComponents[0]],
  dataset: [
    { input: { question: 'One?' }, score: 1 },
    { input: { question: 'Two?' }, score: 1 },
  ],
  optimize_options: { maxMetricCalls: 1, numTrials: 0 },
  gepa_scores: { 'Base answer instruction': 0.5 },
  expected_error_contains:
    'AxGEPA: options.maxMetricCalls=1 is too small for baseline evaluation; need at least 2 metric calls',
});

writeFixture('gepa-selector-state-artifact', {
  kind: 'optimize',
  operation: 'gepa',
  program: 'axgen',
  components: gepaComponents,
  dataset: [{ input: { question: 'Capital?' }, score: 1 }],
  optimize_options: {
    maxMetricCalls: 2,
    numTrials: 0,
    paretoSetSize: 2,
    selectorState: selectorSnapshot,
  },
  gepa_scores: {
    'Base answer instruction': { faithfulness: 0.6, helpfulness: 0.7 },
    base_style: { faithfulness: 0.3, helpfulness: 0.4 },
  },
  score_options: { paretoMetricKey: 'faithfulness' },
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    componentMap: {
      'qa::instruction': 'Base answer instruction',
      'qa::style': 'base_style',
    },
    metadata: {
      optimizer: 'GEPA',
      report: {
        summary: 'GEPA Multi-Objective Optimization Complete',
      },
      selectorState: selectorSnapshot,
    },
    optimizerName: 'GEPA',
    optimizerVersion: 'axir-gepa-v1',
    provenance: {
      sourceProgramKind: 'axgen',
    },
  },
  expected_gepa_evaluations_subset: [
    {
      avg: scalarizeGEPAScores({ faithfulness: 0.6, helpfulness: 0.7 }, {
        paretoMetricKey: 'faithfulness',
      } as any),
      count: 1,
      phase: 'baseline evaluation',
    },
  ],
});

writeFixture('gepa-reflection-validation-retry', {
  kind: 'optimize',
  operation: 'gepa',
  program: 'axgen',
  components: [gepaComponents[0]],
  dataset: [{ input: { question: 'Capital?' }, score: 1 }],
  optimize_options: {
    maxMetricCalls: 6,
    minibatchSize: 1,
    numTrials: 1,
    seed: 7,
  },
  reflection_responses: [
    { results: [{ content: 'New Value: cite sources clearly', index: 0 }] },
    { results: [{ content: 'New Value: answer with citations', index: 0 }] },
  ],
  gepa_scores: {
    'Base answer instruction': 0.2,
    'answer with citations': 0.9,
  },
  expected_artifact_subset: {
    componentMap: {
      'qa::instruction': 'answer with citations',
    },
    metadata: {
      bestScore: 0.9,
      candidatesExplored: 2,
    },
    optimizerName: 'GEPA',
  },
});

writeFixture('gepa-tie-prefers-later-accepted', {
  kind: 'optimize',
  operation: 'gepa',
  program: 'axgen',
  components: [gepaComponents[0]],
  dataset: {
    train: [{ input: { question: 'Train tie breaker?' }, score: 1 }],
    validation: [
      { input: { question: 'Validation one?' }, score: 1 },
      { input: { question: 'Validation two?' }, score: 1 },
    ],
  },
  optimize_options: {
    maxMetricCalls: 6,
    minibatchSize: 1,
    numTrials: 1,
    seed: 7,
  },
  reflection_responses: [
    {
      results: [{ content: 'New Value: answer accepted tie later', index: 0 }],
    },
  ],
  gepa_scores: {
    'Base answer instruction': [0.5, 0.5],
    'answer accepted tie later': [0.75, 0.25],
  },
  expected_artifact_subset: {
    componentMap: {
      'qa::instruction': 'answer accepted tie later',
    },
    metadata: {
      bestScore: 0.5,
      candidatesExplored: 2,
    },
    optimizerName: 'GEPA',
  },
});

writeFixture('gepa-bootstrap-demos', {
  kind: 'optimize',
  operation: 'gepa',
  program: 'axgen',
  components: [gepaComponents[0]],
  dataset: [{ input: { question: 'Keep?' }, score: 1 }],
  optimize_options: {
    bootstrap: {
      maxBootstrapDemos: 1,
      maxBootstrapMetricCalls: 1,
      scoreThreshold: 0.8,
    },
    maxMetricCalls: 3,
    numTrials: 0,
  },
  gepa_scores: {
    'Base answer instruction': 0.95,
  },
  expected_artifact_subset: {
    demos: [
      {
        programId: 'root',
        traces: [
          {
            question: 'Keep?',
            componentValue: 'Base answer instruction',
          },
        ],
      },
    ],
    metadata: {
      totalMetricCalls: 2,
    },
  },
});

const optimizeHelperResponses = Array.from({ length: 24 }, () => ({
  content: '{"answer":"ok"}',
}));

writeFixture('bootstrap-quality-threshold', {
  kind: 'optimize',
  operation: 'bootstrap',
  program: 'axgen',
  components: [gepaComponents[0]],
  dataset: [
    { input: { question: 'Accept?' }, score: 0.75 },
    { input: { question: 'Reject?' }, score: 0.25 },
  ],
  optimize_options: {
    batchSize: 1,
    maxDemos: 4,
    maxExamples: 2,
    maxRounds: 1,
    qualityThreshold: 0.7,
  },
  expected_demo_count: 1,
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    metadata: {
      qualityThreshold: 0.7,
    },
    optimizerName: 'BootstrapFewShot',
    optimizerVersion: 'axir-bootstrap-fewshot-v1',
  },
});

writeFixture('optimize-helper-small-default-bootstrap', {
  kind: 'optimize',
  operation: 'helper',
  program: 'axgen',
  signature: 'question:string -> answer:string',
  dataset: [
    { input: { question: 'One?' }, score: 1 },
    { input: { question: 'Two?' }, score: 1 },
  ],
  responses: optimizeHelperResponses,
  optimize_options: {
    maxMetricCalls: 100,
    numTrials: 0,
  },
  expected_demo_count: 2,
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
  },
  expected_components_subset: [
    {
      current: '',
      id: 'root::instruction',
    },
  ],
});

writeFixture('optimize-helper-large-skips-bootstrap', {
  kind: 'optimize',
  operation: 'helper',
  program: 'axgen',
  signature: 'question:string -> answer:string',
  dataset: Array.from({ length: 9 }, (_, index) => ({
    input: { question: `Question ${index}?` },
    score: 1,
  })),
  responses: optimizeHelperResponses,
  optimize_options: {
    maxMetricCalls: 100,
    numTrials: 0,
  },
  expected_demo_count: 0,
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
  },
});

writeFixture('optimize-helper-bootstrap-false', {
  kind: 'optimize',
  operation: 'helper',
  program: 'axgen',
  signature: 'question:string -> answer:string',
  dataset: [{ input: { question: 'Skip demos?' }, score: 1 }],
  responses: optimizeHelperResponses,
  optimize_options: {
    bootstrap: false,
    maxMetricCalls: 100,
    numTrials: 0,
  },
  expected_demo_count: 0,
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
  },
  expected_components_subset: [
    {
      current: '',
      id: 'root::instruction',
    },
  ],
});

writeFixture('optimize-helper-bootstrap-options', {
  kind: 'optimize',
  operation: 'helper',
  program: 'axgen',
  signature: 'question:string -> answer:string',
  dataset: [
    { input: { question: 'Too low?' }, score: 0.4 },
    { input: { question: 'High enough?' }, score: 0.9 },
  ],
  responses: optimizeHelperResponses,
  optimize_options: {
    bootstrap: {
      maxDemos: 1,
      qualityThreshold: 0.8,
    },
    maxMetricCalls: 100,
    numTrials: 0,
  },
  expected_demo_count: 1,
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
  },
});

writeFixture('gepa-descendant-component-optimization', {
  kind: 'optimize',
  operation: 'gepa',
  program: 'axgen',
  components: gepaComponents,
  dataset: [{ input: { question: 'Name style?' }, score: 1 }],
  optimize_options: {
    maxMetricCalls: 8,
    minibatchSize: 1,
    numTrials: 1,
    seed: 123,
  },
  reflection_responses: [
    { results: [{ content: 'New Value: improved_style', index: 0 }] },
    {
      results: [
        { content: 'New Value: answer dependency instruction', index: 0 },
      ],
    },
  ],
  gepa_scores: {
    'Base answer instruction': 0.2,
    'answer dependency instruction': 0.85,
    improved_style: 0.85,
  },
  expected_artifact_subset: {
    metadata: {
      optimizer: 'GEPA',
    },
    optimizerName: 'GEPA',
    provenance: {
      componentOwners: {
        'qa::instruction': 'qa',
        'qa::style': 'qa',
      },
    },
  },
});

writeFixture('gepa-ts-helper-contract', {
  kind: 'optimize',
  operation: 'evidence',
  components: gepaComponents,
  eval_result: {
    avg: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.8 }),
    candidateMap: {
      'qa::instruction': 'answer with citations',
    },
    count: 1,
    rows: [
      {
        input: { question: 'Trace?' },
        prediction: { completionType: 'final', output: { answer: 'Done.' } },
        scalar: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.8 }),
        scores: { faithfulness: 0.8, helpfulness: 0.8 },
        trace: {
          gepaTraceSummary,
          updateGroup: getGEPAUpdateGroup(
            selectorTargets[1]!,
            selectorTargets
          ).map((item) => item.id),
        },
      },
    ],
    sum: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.8 }),
  },
  expected_evidence_subset: {
    reflectiveDataset: {
      'qa::instruction': [
        {
          output: {
            answer: 'Done.',
          },
          score: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.8 }),
          trace: {
            gepaTraceSummary,
            updateGroup: ['qa::style', 'qa::instruction'],
          },
        },
      ],
      'qa::style': [
        {
          output: {
            answer: 'Done.',
          },
          score: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.8 }),
          trace: {
            gepaTraceSummary,
            updateGroup: ['qa::style', 'qa::instruction'],
          },
        },
      ],
    },
    contractVersion: 'axir-optimizer-evidence-v1',
    scoreVectors: [{ faithfulness: 0.8, helpfulness: 0.8 }],
  },
});

writeFixture('agent-component-inventory', {
  kind: 'optimize',
  operation: 'components',
  program: 'agent',
  signature: 'question:string -> answer:string',
  expected_components_subset: [
    { id: 'task.root.responder::instruction', kind: 'instruction' },
    // Each actor stage's instruction, keyed by stage as TS's agent keys it.
    { id: 'ctx.root::instruction', kind: 'instruction', owner: 'ctx.root' },
    { id: 'task.root::instruction', kind: 'instruction', owner: 'task.root' },
    // The executor's earlier key: still applied, never tuned by itself.
    {
      id: 'root::instruction',
      kind: 'instruction',
      owner: 'root',
      alias_of: 'task.root::instruction',
    },
    { id: 'root.agent.runtime', kind: 'runtime-policy' },
    { id: 'root.agent.policy', kind: 'agent-policy' },
  ],
});

writeFixture('agent-target-filter-actor', {
  kind: 'optimize',
  operation: 'filter',
  program: 'agent',
  signature: 'question:string -> answer:string',
  target: 'actor',
  // TS's actor target tunes each actor stage's instruction separately.
  expected_component_ids: ['ctx.root::instruction', 'task.root::instruction'],
});

writeFixture('agent-stage-instruction-apply', {
  kind: 'optimize',
  operation: 'apply',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'root::instruction': 'Verify every claim before finalizing.',
  },
  expected_components_subset: [
    {
      id: 'root::instruction',
      kind: 'instruction',
      current: 'Verify every claim before finalizing.',
    },
  ],
});

// The stage keys apply to their own stage only; the executor's earlier
// root::instruction key still applies to the executor, and a tagged key wins
// over it, as in TS (src/ax/agent/agentInternal/coordinator.ts).
writeFixture('agent-stage-instruction-apply-per-stage', {
  kind: 'optimize',
  operation: 'apply',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'root::instruction': 'Superseded executor rule.',
    'ctx.root::instruction': 'Keep only evidence the task needs.',
    'task.root::instruction': 'Verify every claim before finalizing.',
  },
  expected_components_subset: [
    {
      id: 'ctx.root::instruction',
      kind: 'instruction',
      current: 'Keep only evidence the task needs.',
    },
    {
      id: 'task.root::instruction',
      kind: 'instruction',
      current: 'Verify every claim before finalizing.',
    },
    {
      id: 'root::instruction',
      kind: 'instruction',
      current: 'Verify every claim before finalizing.',
    },
  ],
});

writeFixture('agent-target-filter-responder', {
  kind: 'optimize',
  operation: 'filter',
  program: 'agent',
  signature: 'question:string -> answer:string',
  target: 'responder',
  expected_component_ids: ['task.root.responder::instruction'],
});

writeFixture('artifact-roundtrip', {
  kind: 'optimize',
  operation: 'artifact',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'task.root.responder::instruction': 'Respond with citations.',
  },
  metadata: { reference: 'src/ax/agent/optimize.ts' },
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    componentMap: {
      'task.root.responder::instruction': 'Respond with citations.',
    },
    metadata: { reference: 'src/ax/agent/optimize.ts' },
    optimizerName: 'fixture',
  },
});

writeFixture('artifact-provenance-roundtrip', {
  kind: 'optimize',
  operation: 'artifact',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'task.root.responder::instruction': 'Respond with artifact provenance.',
  },
  metadata: {
    evidence: {
      avg: 1,
      count: 1,
    },
    provenance: {
      componentOwners: {
        'task.root.responder::instruction': 'task.root.responder',
      },
      datasetHash: 'fixture-dataset-hash',
      sourceProgramKind: 'axagent',
    },
  },
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    componentMap: {
      'task.root.responder::instruction': 'Respond with artifact provenance.',
    },
    evidence: {
      avg: 1,
      count: 1,
    },
    provenance: {
      componentOwners: {
        'task.root.responder::instruction': 'task.root.responder',
      },
      datasetHash: 'fixture-dataset-hash',
      sourceProgramKind: 'axagent',
    },
  },
});

writeFixture('artifact-stale-owner-rejected', {
  kind: 'optimize',
  operation: 'artifact',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'task.root.responder::instruction': 'This should not apply.',
  },
  metadata: {
    provenance: {
      componentOwners: {
        'task.root.responder::instruction': 'old.responder.owner',
      },
    },
  },
  expected_error_contains: 'stale optimized component owner',
});

writeFixture('artifact-invalid-component-value-rejected', {
  kind: 'optimize',
  operation: 'artifact',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'task.root.responder::instruction': {
      invalid: true,
    },
  },
  expected_error_contains: 'invalid optimized component value',
});

writeFixture('artifact-serialized-apply-axgen', {
  kind: 'optimize',
  operation: 'apply',
  program: 'axgen',
  signature: 'query:string -> answer:string',
  options: { id: 'qa', instruction: 'Answer succinctly.' },
  serialized_artifact: true,
  component_map: {
    'qa::instruction': 'Apply from serialized artifact.',
  },
  metadata: {
    evidence: { avg: 1 },
    provenance: { sourceProgramKind: 'axgen' },
  },
  expected_components_subset: [
    {
      current: 'Apply from serialized artifact.',
      id: 'qa::instruction',
    },
  ],
});

writeFixture('artifact-serialized-apply-agent', {
  kind: 'optimize',
  operation: 'apply',
  program: 'agent',
  signature: 'question:string -> answer:string',
  serialized_artifact: true,
  component_map: {
    'task.root.responder::instruction': 'Apply agent artifact later.',
  },
  metadata: {
    evidence: { avg: 0.9 },
    provenance: { sourceProgramKind: 'axagent' },
  },
  expected_components_subset: [
    {
      current: 'Apply agent artifact later.',
      id: 'task.root.responder::instruction',
    },
  ],
});

writeFixture('apply-agent-component-map', {
  kind: 'optimize',
  operation: 'apply',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'task.root.responder::instruction': 'Use evidence only.',
  },
  expected_changed_components: [
    {
      current: '',
      id: 'task.root.responder::instruction',
      next: 'Use evidence only.',
    },
  ],
  expected_components_subset: [
    {
      current: 'Use evidence only.',
      id: 'task.root.responder::instruction',
      kind: 'instruction',
    },
  ],
});

writeFixture('scripted-engine-apply', {
  kind: 'optimize',
  operation: 'engine',
  program: 'agent',
  signature: 'question:string -> answer:string',
  dataset: [{ input: { question: 'Capital?' }, expected: { answer: 'Paris' } }],
  optimize_options: { target: 'responder' },
  engine_response: {
    componentMap: {
      'task.root.responder::instruction': 'Return concise final answers.',
    },
  },
  expected_engine_request_subset: {
    contractVersion: 'axir-optimize-contract-v1',
    programKind: 'axagent',
  },
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    changedComponents: [
      {
        current: '',
        id: 'task.root.responder::instruction',
        next: 'Return concise final answers.',
      },
    ],
    componentMap: {
      'task.root.responder::instruction': 'Return concise final answers.',
    },
    optimizerName: 'scripted',
  },
  expected_components_subset: [
    {
      current: 'Return concise final answers.',
      id: 'task.root.responder::instruction',
    },
  ],
});

writeFixture('invalid-unknown-component', {
  kind: 'optimize',
  operation: 'artifact',
  program: 'agent',
  signature: 'question:string -> answer:string',
  component_map: {
    'missing::instruction': 'Nope.',
  },
  expected_error_contains: 'unknown optimized component id',
});

writeFixture('eval-prediction-final', {
  kind: 'optimize',
  operation: 'eval',
  program: 'agent',
  signature: 'question:string -> answer:string',
  task: { input: { question: 'Capital of France?' } },
  responses: [
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{}]}}',
    },
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{"answer":"Paris"}]}}',
    },
    { content: 'Answer: Paris' },
  ],
  expected_prediction_subset: {
    completionType: 'final',
    output: { answer: 'Paris' },
  },
});

writeFixture('dataset-normalization-array', {
  kind: 'optimize',
  operation: 'dataset',
  dataset: [
    { input: { question: 'Capital?' }, expectedOutput: { answer: 'Paris' } },
  ],
  expected_dataset: {
    train: [
      { input: { question: 'Capital?' }, expectedOutput: { answer: 'Paris' } },
    ],
    validation: [],
  },
});

writeFixture('dataset-normalization-split', {
  kind: 'optimize',
  operation: 'dataset',
  dataset: {
    train: [{ input: { question: 'Train?' }, score: 0.7 }],
    validation: [{ input: { question: 'Validation?' }, score: 0.4 }],
  },
  expected_dataset: {
    train: [{ input: { question: 'Train?' }, score: 0.7 }],
    validation: [{ input: { question: 'Validation?' }, score: 0.4 }],
  },
});

writeFixture('metric-map-scalarization', {
  kind: 'optimize',
  operation: 'score',
  metric_score: { faithfulness: 0.8, helpfulness: 0.6 },
  score_options: { paretoMetricKey: 'faithfulness' },
  task: {},
  prediction: { functionCalls: [] },
  expected_scores: { faithfulness: 0.8, helpfulness: 0.6 },
  expected_scalar: 0.8,
});

const actionScoreTask = {
  expectedActions: ['search_docs', 'lookup'],
  forbiddenActions: ['delete_doc'],
} as any;
const actionScorePrediction = {
  functionCalls: [
    { name: 'search_docs', qualifiedName: 'tools.search_docs' },
    { name: 'delete_doc', qualifiedName: 'admin.delete_doc' },
  ],
} as any;

writeFixture('action-score-adjustment', {
  kind: 'optimize',
  operation: 'score',
  metric_score: 0.8,
  task: actionScoreTask,
  prediction: actionScorePrediction,
  expected_scores: { score: 0.8 },
  expected_scalar: adjustEvalScoreForActions(
    0.8,
    actionScoreTask,
    actionScorePrediction
  ),
});

writeFixture('judge-payload-quality-mapping', {
  kind: 'optimize',
  operation: 'judge_payload',
  criteria: buildAgentJudgeCriteria('Prefer concise grounded answers.'),
  quality: 'good',
  expected_quality_score: mapAgentJudgeQualityToScore('good'),
  task: {
    input: { question: 'Capital?' },
    criteria: 'Answer correctly.',
    expectedOutput: { answer: 'Paris' },
    expectedActions: ['search_docs'],
    metadata: { split: 'train' },
  },
  prediction: {
    completionType: 'final',
    output: { answer: 'Paris' },
    actionLog: ['runtime final'],
    functionCalls: [
      { name: 'search_docs', qualifiedName: 'tools.search_docs' },
    ],
    turnCount: 2,
    usage: { requests: 2 },
  },
  expected_judge_payload_subset: {
    taskInput: { question: 'Capital?' },
    criteria: 'Answer correctly.',
    expectedOutput: { answer: 'Paris' },
    expectedActions: ['search_docs'],
    metadata: { split: 'train' },
    completionType: 'final',
    finalOutput: { answer: 'Paris' },
    functionCalls: [
      { name: 'search_docs', qualifiedName: 'tools.search_docs' },
    ],
    turnCount: 2,
  },
});

writeFixture('candidate-evaluation-final-rollback', {
  kind: 'optimize',
  operation: 'evaluate',
  program: 'agent',
  signature: 'question:string -> answer:string',
  candidate_map: {
    'task.root.responder::instruction': 'Return only verified answers.',
  },
  dataset: [
    {
      input: { question: 'Capital of France?' },
      expectedOutput: { answer: 'Paris' },
      score: 1,
    },
  ],
  responses: [
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{}]}}',
    },
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{"answer":"Paris"}]}}',
    },
    { content: 'Answer: Paris' },
  ],
  expected_evaluation_subset: {
    avg: 1,
    count: 1,
    candidateMap: {
      'task.root.responder::instruction': 'Return only verified answers.',
    },
  },
  expected_evaluation_rows_subset: [
    {
      prediction: {
        completionType: 'final',
        output: { answer: 'Paris' },
      },
      scalar: 1,
    },
  ],
  expected_components_subset_after: [
    {
      current: '',
      id: 'task.root.responder::instruction',
    },
  ],
});

writeFixture('candidate-evaluation-runtime-error', {
  kind: 'optimize',
  operation: 'evaluate',
  program: 'agent',
  signature: 'question:string -> answer:string',
  dataset: [{ input: { question: 'No response?' } }],
  responses: [],
  expected_evaluation_subset: {
    avg: 0,
    count: 1,
  },
  expected_evaluation_rows_subset: [
    {
      prediction: {
        completionType: 'error',
      },
      scalar: 0,
    },
  ],
});

writeFixture('candidate-evaluation-max-metric-calls', {
  kind: 'optimize',
  operation: 'evaluate',
  program: 'agent',
  signature: 'question:string -> answer:string',
  dataset: [{ input: { question: 'Blocked?' } }],
  eval_options: { maxMetricCalls: 0 },
  responses: [],
  expected_error_contains: 'max metric calls exceeded',
});

writeFixture('engine-evaluator-rollout', {
  kind: 'optimize',
  operation: 'engine',
  program: 'agent',
  signature: 'question:string -> answer:string',
  dataset: [
    {
      input: { question: 'Capital of France?' },
      expectedOutput: { answer: 'Paris' },
      score: 1,
    },
  ],
  responses: [
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{}]}}',
    },
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{"answer":"Paris"}]}}',
    },
    { content: '{"answer":"Paris"}' },
  ],
  engine_uses_evaluator: true,
  optimize_options: { target: 'responder' },
  engine_response: {
    evaluate: [
      {
        component_map: {
          'task.root.responder::instruction': 'Be precise.',
        },
      },
    ],
    componentMap: {
      'task.root.responder::instruction': 'Be precise.',
    },
  },
  expected_engine_request_subset: {
    contractVersion: 'axir-optimize-contract-v1',
    evaluator: {
      available: true,
      contractVersion: 'axir-optimizer-evaluator-v1',
    },
  },
  expected_engine_evaluations_subset: [
    {
      avg: 1,
      count: 1,
      candidateMap: {
        'task.root.responder::instruction': 'Be precise.',
      },
    },
  ],
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    changedComponents: [
      {
        current: '',
        id: 'task.root.responder::instruction',
        next: 'Be precise.',
      },
    ],
    componentMap: {
      'task.root.responder::instruction': 'Be precise.',
    },
  },
  expected_components_subset: [
    {
      current: 'Be precise.',
      id: 'task.root.responder::instruction',
    },
  ],
});

writeFixture('engine-reference-evaluator-transcript', {
  kind: 'optimize',
  operation: 'engine',
  program: 'agent',
  signature: 'question:string -> answer:string',
  dataset: [
    {
      input: { question: 'Capital of France?' },
      expectedOutput: { answer: 'Paris' },
      score: 1,
    },
  ],
  responses: [
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{}]}}',
    },
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{"answer":"Paris"}]}}',
    },
    { content: '{"answer":"Paris"}' },
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{}]}}',
    },
    {
      content:
        '{"completion":{"type":"final","args":["Answer the question",{"answer":"Paris"}]}}',
    },
    { content: '{"answer":"Paris"}' },
  ],
  engine_uses_evaluator: true,
  optimize_options: { target: 'responder' },
  engine_response: {
    referenceCandidates: [
      {
        componentMap: {
          'task.root.responder::instruction': 'First candidate wins ties.',
        },
      },
      {
        componentMap: {
          'task.root.responder::instruction': 'Second candidate loses tie.',
        },
      },
    ],
  },
  expected_engine_request_subset: {
    contractVersion: 'axir-optimize-contract-v1',
    evaluator: {
      available: true,
      contractVersion: 'axir-optimizer-evaluator-v1',
      evidenceContractVersion: 'axir-optimizer-evidence-v1',
    },
  },
  expected_engine_evaluations_subset: [
    {
      avg: 1,
      count: 1,
      candidateMap: {
        'task.root.responder::instruction': 'First candidate wins ties.',
      },
    },
    {
      avg: 1,
      count: 1,
      candidateMap: {
        'task.root.responder::instruction': 'Second candidate loses tie.',
      },
    },
  ],
  expected_engine_transcripts_subset: [
    {
      candidateMap: {
        'task.root.responder::instruction': 'First candidate wins ties.',
      },
      evidence: {
        contractVersion: 'axir-optimizer-evidence-v1',
        count: 1,
        scores: [1],
      },
    },
    {
      candidateMap: {
        'task.root.responder::instruction': 'Second candidate loses tie.',
      },
      evidence: {
        contractVersion: 'axir-optimizer-evidence-v1',
        count: 1,
        scores: [1],
      },
    },
  ],
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    componentMap: {
      'task.root.responder::instruction': 'First candidate wins ties.',
    },
    metadata: {
      referenceEngine: true,
    },
  },
  expected_components_subset: [
    {
      current: 'First candidate wins ties.',
      id: 'task.root.responder::instruction',
    },
  ],
});

writeFixture('engine-invalid-artifact-version', {
  kind: 'optimize',
  operation: 'engine',
  program: 'agent',
  signature: 'question:string -> answer:string',
  dataset: [{ input: { question: 'Capital?' }, score: 1 }],
  engine_response: {
    artifactVersion: 'axir-optimized-artifact-v0',
    componentMap: {},
  },
  expected_error_contains: 'unsupported optimized artifact version',
});

writeFixture('engine-apply-false-preserves-components', {
  kind: 'optimize',
  operation: 'engine',
  program: 'agent',
  signature: 'question:string -> answer:string',
  dataset: [{ input: { question: 'Capital?' }, score: 1 }],
  optimize_options: { target: 'responder', apply: false },
  engine_response: {
    componentMap: {
      'task.root.responder::instruction': 'Do not apply me.',
    },
  },
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    componentMap: {
      'task.root.responder::instruction': 'Do not apply me.',
    },
  },
  expected_components_subset: [
    {
      current: '',
      id: 'task.root.responder::instruction',
    },
  ],
});

writeFixture('gepa-compatible-evidence-batch', {
  kind: 'optimize',
  operation: 'evidence',
  components: [
    {
      id: 'qa::instruction',
      kind: 'instruction',
      owner: 'qa',
    },
    {
      id: 'qa::fn:search_docs:desc',
      kind: 'fn-desc',
      owner: 'qa',
    },
  ],
  eval_result: {
    avg: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.6 }),
    candidateMap: {
      'qa::instruction': 'Use evidence from retrieved docs.',
    },
    count: 1,
    rows: [
      {
        input: { question: 'Capital?' },
        prediction: {
          completionType: 'final',
          functionCalls: [
            {
              componentId: 'search_docs',
              name: 'search_docs',
              qualifiedName: 'tools.search_docs',
            },
          ],
          output: { answer: 'Paris' },
        },
        scalar: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.6 }),
        scores: { faithfulness: 0.8, helpfulness: 0.6 },
        trace: {
          calls: [
            {
              componentId: 'search_docs',
              name: 'search_docs',
              qualifiedName: 'tools.search_docs',
            },
          ],
        },
      },
    ],
    sum: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.6 }),
  },
  expected_evidence_subset: {
    contractVersion: 'axir-optimizer-evidence-v1',
    candidateMap: {
      'qa::instruction': 'Use evidence from retrieved docs.',
    },
    outputs: [{ answer: 'Paris' }],
    scores: [scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.6 })],
    scoreVectors: [{ faithfulness: 0.8, helpfulness: 0.6 }],
    reflectiveDataset: {
      'qa::instruction': [
        {
          output: { answer: 'Paris' },
          score: scalarizeGEPAScores({ faithfulness: 0.8, helpfulness: 0.6 }),
          trace: {
            calls: [
              {
                componentId: 'search_docs',
                name: 'search_docs',
                qualifiedName: 'tools.search_docs',
              },
            ],
          },
        },
      ],
    },
  },
});

writeFixture('flow-component-inventory-nested', {
  kind: 'optimize',
  operation: 'components',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: {
        id: 'qa',
        instruction: 'Base flow instruction.',
        reads: ['question'],
        writes: ['qaResult'],
      },
    },
    {
      kind: 'execute',
      name: 'nested',
      program: 'flow',
      options: { reads: ['question'], writes: ['nestedResult'] },
      steps: [
        {
          kind: 'execute',
          name: 'inner',
          signature: 'question:string -> answer:string',
          options: {
            id: 'inner',
            instruction: 'Nested child instruction.',
            reads: ['question'],
            writes: ['innerResult'],
          },
        },
      ],
      returns: { answer: 'answer' },
    },
  ],
  returns: { answer: 'answer' },
  expected_components_subset: [
    { id: 'root.flow::graph-plan', kind: 'flow-graph', owner: 'root.flow' },
    {
      id: 'root.flow.qa::qa::instruction',
      current: 'Base flow instruction.',
      kind: 'instruction',
      owner: 'root.flow.qa',
    },
    {
      id: 'root.flow.nested::root.nested::graph-plan',
      kind: 'flow-graph',
      owner: 'root.flow.nested',
    },
    {
      id: 'root.flow.nested::root.nested.inner::inner::instruction',
      current: 'Nested child instruction.',
      kind: 'instruction',
      owner: 'root.flow.nested',
    },
  ],
});

writeFixture('flow-target-filter-graph', {
  kind: 'optimize',
  operation: 'filter',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: {
        id: 'qa',
        instruction: 'Base flow instruction.',
        reads: ['question'],
        writes: ['qaResult'],
      },
    },
  ],
  returns: { answer: 'answer' },
  target: 'flow',
  expected_component_ids: ['root.flow::graph-plan'],
});

writeFixture('flow-apply-child-component', {
  kind: 'optimize',
  operation: 'apply',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: {
        id: 'qa',
        instruction: 'Base flow instruction.',
        reads: ['question'],
        writes: ['qaResult'],
      },
    },
  ],
  returns: { answer: 'answer' },
  component_map: {
    'root.flow.qa::qa::instruction': 'Use the optimized flow node prompt.',
  },
  expected_changed_components: [
    {
      id: 'root.flow.qa::qa::instruction',
      current: 'Base flow instruction.',
      next: 'Use the optimized flow node prompt.',
    },
  ],
  expected_components_subset: [
    {
      id: 'root.flow.qa::qa::instruction',
      current: 'Use the optimized flow node prompt.',
    },
  ],
});

writeFixture('artifact-serialized-apply-flow', {
  kind: 'optimize',
  operation: 'apply',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  serialized_artifact: true,
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: {
        id: 'qa',
        instruction: 'Base flow instruction.',
        reads: ['question'],
        writes: ['qaResult'],
      },
    },
  ],
  returns: { answer: 'answer' },
  component_map: {
    'root.flow.qa::qa::instruction': 'Apply serialized flow artifact.',
  },
  metadata: {
    evidence: { avg: 1 },
    provenance: { sourceProgramKind: 'axflow' },
  },
  expected_components_subset: [
    {
      id: 'root.flow.qa::qa::instruction',
      current: 'Apply serialized flow artifact.',
    },
  ],
});

writeFixture('flow-apply-graph-component', {
  kind: 'optimize',
  operation: 'apply',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: {
        id: 'qa',
        reads: ['question'],
        writes: ['qaResult'],
      },
    },
  ],
  returns: { answer: 'answer' },
  component_map: {
    'root.flow::graph-plan': {
      optimized: true,
      nodes: ['qa'],
    },
  },
  expected_components_subset: [
    {
      id: 'root.flow::graph-plan',
      current: {
        optimized: true,
        nodes: ['qa'],
      },
    },
  ],
});

writeFixture('flow-invalid-component', {
  kind: 'optimize',
  operation: 'apply',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: { id: 'qa', reads: ['question'], writes: ['qaResult'] },
    },
  ],
  component_map: {
    'root.flow.missing::qa::instruction': 'Nope.',
  },
  expected_error_contains: 'unknown optimized component id',
});

writeFixture('flow-evaluate-rollback', {
  kind: 'optimize',
  operation: 'evaluate',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: {
        id: 'qa',
        instruction: 'Base flow instruction.',
        reads: ['question'],
        writes: ['qaResult'],
      },
    },
  ],
  returns: { answer: 'answer' },
  candidate_map: {
    'root.flow.qa::qa::instruction': 'Temporary optimized flow prompt.',
  },
  dataset: [
    {
      input: { question: 'Capital of France?' },
      expectedOutput: { answer: 'Paris' },
      score: 1,
    },
  ],
  responses: [{ content: 'Answer: Paris' }],
  expected_evaluation_subset: {
    avg: 1,
    count: 1,
    candidateMap: {
      'root.flow.qa::qa::instruction': 'Temporary optimized flow prompt.',
    },
  },
  expected_evaluation_rows_subset: [
    {
      prediction: {
        completionType: 'final',
        output: { answer: 'Paris' },
      },
      scalar: 1,
    },
  ],
  expected_components_subset_after: [
    {
      id: 'root.flow.qa::qa::instruction',
      current: 'Base flow instruction.',
    },
  ],
});

writeFixture('flow-engine-evaluator-rollout', {
  kind: 'optimize',
  operation: 'engine',
  program: 'flow',
  program_id: 'root.flow',
  signature: 'question:string -> answer:string',
  steps: [
    {
      kind: 'execute',
      name: 'qa',
      signature: 'question:string -> answer:string',
      options: {
        id: 'qa',
        instruction: 'Base flow instruction.',
        reads: ['question'],
        writes: ['qaResult'],
      },
    },
  ],
  returns: { answer: 'answer' },
  dataset: [
    {
      input: { question: 'Capital of France?' },
      expectedOutput: { answer: 'Paris' },
      score: 1,
    },
  ],
  responses: [{ content: '{"answer":"Paris"}' }],
  engine_uses_evaluator: true,
  optimize_options: { target: 'all' },
  engine_response: {
    evaluate: [
      {
        component_map: {
          'root.flow.qa::qa::instruction': 'Use flow optimizer evidence.',
        },
      },
    ],
    componentMap: {
      'root.flow.qa::qa::instruction': 'Use flow optimizer evidence.',
    },
  },
  expected_engine_request_subset: {
    contractVersion: 'axir-optimize-contract-v1',
    programKind: 'axflow',
    evaluator: {
      available: true,
      contractVersion: 'axir-optimizer-evaluator-v1',
    },
  },
  expected_engine_evaluations_subset: [
    {
      avg: 1,
      count: 1,
      candidateMap: {
        'root.flow.qa::qa::instruction': 'Use flow optimizer evidence.',
      },
    },
  ],
  expected_artifact_subset: {
    artifactVersion: 'axir-optimized-artifact-v1',
    changedComponents: [
      {
        id: 'root.flow.qa::qa::instruction',
        current: 'Base flow instruction.',
        next: 'Use flow optimizer evidence.',
      },
    ],
    componentMap: {
      'root.flow.qa::qa::instruction': 'Use flow optimizer evidence.',
    },
  },
  expected_components_subset: [
    {
      id: 'root.flow.qa::qa::instruction',
      current: 'Use flow optimizer evidence.',
    },
  ],
});

// --- ACE playbook deterministic helper fixtures -----------------------------
// These exercise the lowered `@ace_*` ops authored in ir/axcore/optimize.axir.
// All timestamps are explicit so the lowered ops (which take an explicit `now`)
// reproduce the TS-derived goldens exactly; ADD operations always carry an
// explicit bulletId so no nondeterministic id is invented.

function aceBullet(
  id: string,
  section: string,
  content: string,
  overrides: Partial<{
    helpfulCount: number;
    harmfulCount: number;
    createdAt: string;
    updatedAt: string;
    metadata: Record<string, unknown>;
  }> = {}
): Record<string, Json> {
  const bullet: Record<string, Json> = {
    id,
    section,
    content,
    helpfulCount: overrides.helpfulCount ?? 0,
    harmfulCount: overrides.harmfulCount ?? 0,
    createdAt: overrides.createdAt ?? '2023-12-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2023-12-01T00:00:00.000Z',
  };
  if (overrides.metadata) bullet.metadata = overrides.metadata as Json;
  return bullet;
}

function acePlaybook(
  sections: Record<string, Record<string, Json>[]>,
  options: { description?: string; updatedAt?: string } = {}
): AxACEPlaybook {
  let bulletCount = 0;
  let helpfulCount = 0;
  let harmfulCount = 0;
  let tokenEstimate = 0;
  for (const bullets of Object.values(sections)) {
    for (const bullet of bullets) {
      bulletCount += 1;
      helpfulCount += Number(bullet.helpfulCount ?? 0);
      harmfulCount += Number(bullet.harmfulCount ?? 0);
      tokenEstimate += Math.ceil(String(bullet.content ?? '').length / 4);
    }
  }
  const playbook: Record<string, Json> = {
    version: 1,
    sections: sections as unknown as Json,
    stats: { bulletCount, helpfulCount, harmfulCount, tokenEstimate },
    updatedAt: options.updatedAt ?? '2023-12-01T00:00:00.000Z',
  };
  if (options.description !== undefined)
    playbook.description = options.description;
  return playbook as unknown as AxACEPlaybook;
}

// playbook-empty: createEmptyPlaybook(description?, now)
const emptyWithDescription = withFrozenClock(ACE_NOW, () =>
  createEmptyPlaybook('Grounded answers only.')
);
writeFixture('ace-empty-with-description', {
  kind: 'optimize',
  operation: 'playbook-empty',
  description: 'Grounded answers only.',
  now: ACE_NOW,
  expected_playbook: emptyWithDescription as unknown as Json,
});

const emptyNoDescription = withFrozenClock(ACE_NOW, () =>
  createEmptyPlaybook()
);
writeFixture('ace-empty-no-description', {
  kind: 'optimize',
  operation: 'playbook-empty',
  now: ACE_NOW,
  expected_playbook: emptyNoDescription as unknown as Json,
});

// playbook-render: with description, multiple sections and an empty section.
const renderPlaybookInput = acePlaybook(
  {
    strategies: [
      aceBullet('calc-00001', 'strategies', 'Break the problem into steps.'),
      aceBullet('calc-00002', 'strategies', 'Verify the final arithmetic.'),
    ],
    pitfalls: [aceBullet('calc-00003', 'pitfalls', 'Do not skip unit checks.')],
    scratch: [],
  },
  { description: '  Reusable tactics for math word problems.  ' }
);
writeFixture('ace-render-with-description', {
  kind: 'optimize',
  operation: 'playbook-render',
  playbook: clone(renderPlaybookInput) as unknown as Json,
  expected_render: renderPlaybook(renderPlaybookInput),
});

// playbook-render: no description, single empty section.
const renderEmptySection = acePlaybook({ strategies: [] });
writeFixture('ace-render-no-description-empty-section', {
  kind: 'optimize',
  operation: 'playbook-render',
  playbook: clone(renderEmptySection) as unknown as Json,
  expected_render: renderPlaybook(renderEmptySection),
});

// Empty-string descriptions are falsy in the TS renderer and therefore behave
// exactly like an absent description when the playbook has no bullets.
const renderEmptyDescription = acePlaybook(
  { strategies: [] },
  { description: '' }
);
writeFixture('ace-render-empty-description-empty-section', {
  kind: 'optimize',
  operation: 'playbook-render',
  playbook: clone(renderEmptyDescription) as unknown as Json,
  expected_render: renderPlaybook(renderEmptyDescription),
});

// playbook-stats: recompute stats over a (duplicate-free) playbook. The TS
// recomputePlaybookStats is internal, so derive the golden via the exported
// dedupe path (which recomputes stats and leaves a dup-free playbook intact).
const statsInput = acePlaybook({
  strategies: [
    aceBullet('calc-00001', 'strategies', 'Outline the approach first.', {
      helpfulCount: 3,
      harmfulCount: 1,
    }),
    aceBullet(
      'calc-00002',
      'strategies',
      'Double-check edge cases carefully.',
      {
        helpfulCount: 2,
      }
    ),
  ],
  pitfalls: [
    aceBullet('calc-00003', 'pitfalls', 'Avoid off-by-one mistakes.', {
      harmfulCount: 2,
    }),
  ],
});
// Corrupt the stored stats so the recompute is observable.
(statsInput.stats as Record<string, number>).bulletCount = 0;
(statsInput.stats as Record<string, number>).helpfulCount = 0;
(statsInput.stats as Record<string, number>).harmfulCount = 0;
(statsInput.stats as Record<string, number>).tokenEstimate = 0;
const statsExpected = clone(statsInput);
dedupePlaybookByContent(statsExpected as unknown as AxACEPlaybook);
writeFixture('ace-recompute-stats', {
  kind: 'optimize',
  operation: 'playbook-stats',
  playbook: clone(statsInput) as unknown as Json,
  expected_playbook: statsExpected as unknown as Json,
});

// playbook-dedupe: exact normalized-content duplicates are merged (counters
// summed, latest updatedAt kept) and stats recomputed.
const dedupeInput = acePlaybook({
  strategies: [
    aceBullet('calc-00001', 'strategies', 'Re-read the prompt.', {
      helpfulCount: 1,
      updatedAt: '2023-12-02T00:00:00.000Z',
    }),
    aceBullet('calc-00002', 'strategies', '  re-read THE prompt.  ', {
      helpfulCount: 2,
      harmfulCount: 1,
      updatedAt: '2023-12-05T00:00:00.000Z',
    }),
    aceBullet('calc-00003', 'strategies', 'State assumptions.', {
      helpfulCount: 4,
    }),
  ],
});
const dedupeExpected = clone(dedupeInput);
dedupePlaybookByContent(dedupeExpected as unknown as AxACEPlaybook);
writeFixture('ace-dedupe-merges-duplicates', {
  kind: 'optimize',
  operation: 'playbook-dedupe',
  playbook: clone(dedupeInput) as unknown as Json,
  expected_playbook: dedupeExpected as unknown as Json,
});

// playbook-feedback: increment helpful then harmful counters by id.
const feedbackHelpfulInput = acePlaybook({
  strategies: [
    aceBullet('calc-00001', 'strategies', 'Show intermediate work.', {
      helpfulCount: 1,
    }),
    aceBullet('calc-00002', 'strategies', 'Restate the goal.'),
  ],
});
const feedbackHelpfulExpected = clone(feedbackHelpfulInput);
withFrozenClock(ACE_NOW, () =>
  updateBulletFeedback(
    feedbackHelpfulExpected as unknown as AxACEPlaybook,
    'calc-00001',
    'helpful'
  )
);
writeFixture('ace-feedback-helpful', {
  kind: 'optimize',
  operation: 'playbook-feedback',
  playbook: clone(feedbackHelpfulInput) as unknown as Json,
  bullet_id: 'calc-00001',
  tag: 'helpful',
  now: ACE_NOW,
  expected_playbook: feedbackHelpfulExpected as unknown as Json,
});

const feedbackHarmfulInput = acePlaybook({
  pitfalls: [
    aceBullet('calc-00010', 'pitfalls', 'Stop guessing without evidence.', {
      harmfulCount: 1,
    }),
  ],
});
const feedbackHarmfulExpected = clone(feedbackHarmfulInput);
withFrozenClock(ACE_NOW, () =>
  updateBulletFeedback(
    feedbackHarmfulExpected as unknown as AxACEPlaybook,
    'calc-00010',
    'harmful'
  )
);
writeFixture('ace-feedback-harmful', {
  kind: 'optimize',
  operation: 'playbook-feedback',
  playbook: clone(feedbackHarmfulInput) as unknown as Json,
  bullet_id: 'calc-00010',
  tag: 'harmful',
  now: ACE_NOW,
  expected_playbook: feedbackHarmfulExpected as unknown as Json,
});

function applyOpsFixture(
  name: string,
  input: AxACEPlaybook,
  operations: AxACECuratorOperation[],
  options: {
    maxSectionSize?: number;
    allowDynamicSections?: boolean;
    enableAutoPrune?: boolean;
    protectedBulletIds?: string[];
  },
  fixtureOptions: Record<string, Json>
): void {
  const mutated = clone(input);
  const result = withFrozenClock(ACE_NOW, () =>
    applyCuratorOperations(mutated as unknown as AxACEPlaybook, operations, {
      maxSectionSize: options.maxSectionSize,
      allowDynamicSections: options.allowDynamicSections,
      enableAutoPrune: options.enableAutoPrune,
      protectedBulletIds: options.protectedBulletIds
        ? new Set(options.protectedBulletIds)
        : undefined,
    })
  );
  writeFixture(name, {
    kind: 'optimize',
    operation: 'playbook-apply-ops',
    playbook: clone(input) as unknown as Json,
    operations: operations as unknown as Json,
    apply_options: fixtureOptions,
    now: ACE_NOW,
    expected_result: {
      playbook: mutated as unknown as Json,
      updatedBulletIds: result.updatedBulletIds as unknown as Json,
      autoRemoved: result.autoRemoved as unknown as Json,
    },
  });
}

// playbook-apply-ops: ADD a new bullet into a new (dynamic) section.
applyOpsFixture(
  'ace-apply-add-new',
  acePlaybook({
    strategies: [aceBullet('calc-00001', 'strategies', 'Plan before solving.')],
  }),
  [
    {
      type: 'ADD',
      section: 'pitfalls',
      bulletId: 'calc-09001',
      content: '  Never ignore the units.  ',
      metadata: { source: 'reflector' },
    },
  ],
  {},
  {}
);

// playbook-apply-ops: ADD that triggers auto-prune at maxSectionSize, with a
// protected bullet that must NOT be pruned.
applyOpsFixture(
  'ace-apply-add-autoprune-protected',
  acePlaybook({
    strategies: [
      aceBullet(
        'keep-protected',
        'strategies',
        'Protected high-value tactic.',
        {
          helpfulCount: 5,
          updatedAt: '2023-12-01T00:00:00.000Z',
        }
      ),
      aceBullet('prune-me', 'strategies', 'Low-value tactic to drop.', {
        helpfulCount: 0,
        harmfulCount: 3,
        updatedAt: '2023-12-03T00:00:00.000Z',
      }),
    ],
  }),
  [
    {
      type: 'ADD',
      section: 'strategies',
      bulletId: 'calc-09002',
      content: 'Fresh tactic to insert.',
    },
  ],
  {
    maxSectionSize: 2,
    enableAutoPrune: true,
    protectedBulletIds: ['keep-protected'],
  },
  {
    maxSectionSize: 2,
    enableAutoPrune: true,
    protectedBulletIds: ['keep-protected'],
  }
);

// playbook-apply-ops: UPDATE by id (content + metadata merge) and REMOVE by id.
applyOpsFixture(
  'ace-apply-update-and-remove',
  acePlaybook({
    strategies: [
      aceBullet('calc-00001', 'strategies', 'Old guidance.', {
        helpfulCount: 2,
        metadata: { origin: 'seed' },
      }),
      aceBullet('calc-00002', 'strategies', 'Remove this one.'),
    ],
  }),
  [
    {
      type: 'UPDATE',
      section: 'strategies',
      bulletId: 'calc-00001',
      content: 'Refined guidance with citations.',
      metadata: { revisedBy: 'curator' },
    },
    { type: 'REMOVE', section: 'strategies', bulletId: 'calc-00002' },
  ],
  {},
  {}
);

// --- ACE engine (compile / online-update) fixtures ---------------------------
// Drive the real TS AxACE engine with scripted generator/metric/reflector/
// curator responses under a frozen clock so the lowered AxACE port reproduces
// the same playbook + artifact deterministically. The port consumes the same
// scripted queues and reuses the `_ace_*` ops, so its output must match these
// TS-derived goldens exactly. Every curator ADD carries an explicit bulletId
// (the deterministic apply op derives ids from the section otherwise).

function makeACEProgram() {
  return ax(
    f().input('question', f.string()).output('answer', f.string()).build()
  );
}

async function withFrozenClockAsync<T>(
  now: string,
  fn: () => Promise<T>
): Promise<T> {
  const RealDate = Date;
  const fixedMs = RealDate.parse(now);
  class FrozenDate extends RealDate {
    constructor(...args: any[]) {
      super(...(args.length === 0 ? [fixedMs] : args));
    }
    static now(): number {
      return fixedMs;
    }
  }
  (globalThis as { Date: DateConstructor }).Date =
    FrozenDate as unknown as DateConstructor;
  try {
    return await fn();
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
  }
}

interface ACEScript {
  predictions: unknown[];
  scores: number[];
  reflections: (AxACEReflectionOutput | undefined)[];
  curators: (Record<string, Json> | undefined)[];
}

// The artifact's per-event generatorOutput carries `trajectory` (a JSON-string
// snapshot) and `metadata` (field-name lists) that exist only to build the
// reflector/curator prompts. They are byte-for-byte tied to TS JSON.stringify
// semantics, so the lowered ports intentionally omit them and the goldens strip
// them too; every ACE-state field (playbook, history, feedback scores,
// reflection, curator, example, prediction, timestamp) is still asserted.
function stripGeneratorSerialization(artifact: Json): Json {
  const out = clone(artifact) as {
    feedback?: { generatorOutput?: Record<string, unknown> }[];
  };
  for (const event of out.feedback ?? []) {
    if (event.generatorOutput) {
      delete event.generatorOutput.trajectory;
      delete event.generatorOutput.metadata;
    }
  }
  return out as unknown as Json;
}

function scriptACE(
  ace: AxACE,
  program: { forward: unknown },
  script: ACEScript
): void {
  const predictions = [...script.predictions];
  const reflections = [...script.reflections];
  const curators = [...script.curators];
  program.forward = async () => (predictions.length ? predictions.shift() : {});
  const reflectorProgram = (ace as any).getOrCreateReflectorProgram();
  reflectorProgram.forward = async () =>
    reflections.length ? reflections.shift() : undefined;
  const curatorProgram = (ace as any).getOrCreateCuratorProgram();
  curatorProgram.forward = async () =>
    curators.length ? curators.shift() : undefined;
}

async function driveACECompile(
  examples: Record<string, Json>[],
  aceOptions: Record<string, Json>,
  script: ACEScript
): Promise<{ playbook: Json; artifact: Json }> {
  const program = makeACEProgram();
  const scores = [...script.scores];
  const ace = new AxACE(
    { studentAI: {} as any, teacherAI: {} as any },
    aceOptions as any
  );
  scriptACE(ace, program as unknown as { forward: unknown }, script);
  const metric = async () => (scores.length ? scores.shift()! : 0);
  return withFrozenClockAsync(ACE_NOW, async () => {
    await ace.compile(program, examples as any, metric as any);
    return {
      playbook: ace.getPlaybook() as unknown as Json,
      artifact: stripGeneratorSerialization(
        ace.getArtifact() as unknown as Json
      ),
    };
  });
}

async function driveACEOnlineUpdate(
  initialPlaybook: AxACEPlaybook | undefined,
  update: {
    example: Record<string, Json>;
    prediction: unknown;
    feedback?: string;
  },
  aceOptions: Record<string, Json>,
  script: Omit<ACEScript, 'predictions' | 'scores'>
): Promise<{ playbook: Json; artifact: Json; curator: Json }> {
  const program = makeACEProgram();
  const ace = new AxACE({ studentAI: {} as any, teacherAI: {} as any }, {
    ...aceOptions,
    ...(initialPlaybook ? { initialPlaybook } : {}),
  } as any);
  ace.hydrate(
    program,
    initialPlaybook ? { playbook: initialPlaybook } : undefined
  );
  scriptACE(ace, program as unknown as { forward: unknown }, {
    predictions: [],
    scores: [],
    reflections: script.reflections,
    curators: script.curators,
  });
  return withFrozenClockAsync(ACE_NOW, async () => {
    const curator = await ace.applyOnlineUpdate(update);
    return {
      playbook: ace.getPlaybook() as unknown as Json,
      artifact: stripGeneratorSerialization(
        ace.getArtifact() as unknown as Json
      ),
      curator: (curator ?? null) as unknown as Json,
    };
  });
}

// The real TS AxACE.compile requires >=2 examples (train/validation auto-split),
// so each compile fixture uses two examples; the trailing example is a resolved
// no-op so the asserted playbook reflects only the first example's curation.
const aceResolvedReflection: AxACEReflectionOutput = {
  reasoning: 'Answer already correct.',
  errorIdentification: 'no error',
  rootCauseAnalysis: 'none',
  correctApproach: 'keep going',
  keyInsight: 'stable behavior',
  bulletTags: [],
};
const aceNoopCurator: Record<string, Json> = {
  reasoning: 'Nothing to change.',
  operations: [],
};

await (async () => {
  // ace-compile-add-bullet: first example -> reflector flags an error and the
  // curator ADDs one bullet (explicit id); second example resolves with no op.
  {
    const reflection: AxACEReflectionOutput = {
      reasoning: 'Generator omitted citations.',
      errorIdentification: 'Missing citations in the answer',
      rootCauseAnalysis: 'No instruction to cite sources',
      correctApproach: 'Always cite sources',
      keyInsight: 'Citations build trust',
      bulletTags: [],
    };
    const curator: Record<string, Json> = {
      reasoning: 'Add a citation guideline.',
      operations: [
        {
          type: 'ADD',
          section: 'Guidelines',
          bulletId: 'guidelines-00001',
          content: 'Always cite your sources.',
        },
      ],
    };
    const examples = [
      { question: 'What is the capital of France?', answer: 'Paris' },
      { question: 'ping', answer: 'pong' },
    ];
    const predictions = [{ answer: 'Paris' }, { answer: 'pong' }];
    const scores = [0.5, 1];
    const reflections = [reflection, aceResolvedReflection];
    const curators = [curator, aceNoopCurator];
    const out = await driveACECompile(
      examples,
      { maxEpochs: 1, maxReflectorRounds: 1 },
      { predictions, scores, reflections, curators }
    );
    writeFixture('ace-compile-add-bullet', {
      kind: 'optimize',
      operation: 'ace-compile',
      now: ACE_NOW,
      ace_options: { maxEpochs: 1, maxReflectorRounds: 1 },
      examples,
      generator_predictions: predictions,
      metric_scores: scores,
      reflection_responses: reflections as unknown as Json[],
      curator_responses: curators,
      expected_playbook: out.playbook,
      expected_artifact: out.artifact,
    });
  }

  // ace-compile-curator-noop-filtered: the curator emits one substantive ADD
  // alongside two no-op acknowledgments ("No update required. Keep the existing
  // routing rule ... unchanged." and "The existing escalation rule remains
  // correct."). The deterministic normalize filter drops the acknowledgments so
  // only the real rule becomes a bullet; the lowered ports must filter the same.
  {
    const reflection: AxACEReflectionOutput = {
      reasoning: 'Refund requests were not routed to the right team.',
      errorIdentification: 'Refunds were not routed to team gamma',
      rootCauseAnalysis: 'No explicit refund routing rule',
      correctApproach: 'Route refund requests to team gamma',
      keyInsight: 'Refunds belong to team gamma',
      bulletTags: [],
    };
    const curator: Record<string, Json> = {
      reasoning:
        'Add the refund routing rule; everything else is already fine.',
      operations: [
        {
          type: 'ADD',
          section: 'Routing',
          bulletId: 'routing-00001',
          content: 'Route refund requests to team gamma.',
        },
        {
          type: 'ADD',
          section: 'Routing',
          bulletId: 'routing-00002',
          content:
            'No update required. Keep the existing routing rule to team gamma unchanged.',
        },
        {
          type: 'ADD',
          section: 'Routing',
          bulletId: 'routing-00003',
          content: 'The existing escalation rule remains correct.',
        },
      ],
    };
    const examples = [
      { question: 'Where do refund requests go?', answer: 'Team gamma' },
      { question: 'ping', answer: 'pong' },
    ];
    const predictions = [{ answer: 'Team beta' }, { answer: 'pong' }];
    const scores = [0.3, 1];
    const reflections = [reflection, aceResolvedReflection];
    const curators = [curator, aceNoopCurator];
    const out = await driveACECompile(
      examples,
      { maxEpochs: 1, maxReflectorRounds: 1 },
      { predictions, scores, reflections, curators }
    );
    writeFixture('ace-compile-curator-noop-filtered', {
      kind: 'optimize',
      operation: 'ace-compile',
      now: ACE_NOW,
      ace_options: { maxEpochs: 1, maxReflectorRounds: 1 },
      examples,
      generator_predictions: predictions,
      metric_scores: scores,
      reflection_responses: reflections as unknown as Json[],
      curator_responses: curators,
      expected_playbook: out.playbook,
      expected_artifact: out.artifact,
    });
  }

  // ace-compile-resolved-no-op: both examples resolve ("no error") and the
  // curator returns no operations, so the playbook stays empty (feedback only).
  {
    const examples = [
      { question: 'ping', answer: 'pong' },
      { question: 'ping2', answer: 'pong2' },
    ];
    const predictions = [{ answer: 'pong' }, { answer: 'pong2' }];
    const scores = [1, 1];
    const reflections = [aceResolvedReflection, aceResolvedReflection];
    const curators = [aceNoopCurator, aceNoopCurator];
    const out = await driveACECompile(
      examples,
      { maxEpochs: 1, maxReflectorRounds: 3 },
      { predictions, scores, reflections, curators }
    );
    writeFixture('ace-compile-resolved-no-op', {
      kind: 'optimize',
      operation: 'ace-compile',
      now: ACE_NOW,
      ace_options: { maxEpochs: 1, maxReflectorRounds: 3 },
      examples,
      generator_predictions: predictions,
      metric_scores: scores,
      reflection_responses: reflections as unknown as Json[],
      curator_responses: curators,
      expected_playbook: out.playbook,
      expected_artifact: out.artifact,
    });
  }

  // ace-compile-multi-round-reflection: the first example needs two reflection
  // rounds (round 1 reports an error, round 2 resolves) before the curator ADDs
  // a bullet; the second example resolves immediately with no op.
  {
    const reflection1: AxACEReflectionOutput = {
      reasoning: 'Initial pass: answer too terse.',
      errorIdentification: 'Answer lacks justification',
      rootCauseAnalysis: 'No reasoning step',
      correctApproach: 'Explain reasoning before answering',
      keyInsight: 'Show the work',
      bulletTags: [],
    };
    const reflection2: AxACEReflectionOutput = {
      reasoning: 'Second pass: refined insight.',
      errorIdentification: 'no error',
      rootCauseAnalysis: 'resolved after refinement',
      correctApproach: 'Explain reasoning then answer concisely',
      keyInsight: 'Reasoning first, then a concise answer',
      bulletTags: [],
    };
    const curator: Record<string, Json> = {
      reasoning: 'Capture the reasoning-first insight.',
      operations: [
        {
          type: 'ADD',
          section: 'Strategies',
          bulletId: 'strategies-00001',
          content: 'Explain reasoning first, then answer concisely.',
        },
      ],
    };
    const examples = [
      { question: 'Why is the sky blue?', answer: 'Rayleigh scattering.' },
      { question: 'ping', answer: 'pong' },
    ];
    const predictions = [
      { answer: 'Rayleigh scattering.' },
      { answer: 'pong' },
    ];
    const scores = [0.4, 1];
    const reflections = [reflection1, reflection2, aceResolvedReflection];
    const curators = [curator, aceNoopCurator];
    const out = await driveACECompile(
      examples,
      { maxEpochs: 1, maxReflectorRounds: 3 },
      { predictions, scores, reflections, curators }
    );
    writeFixture('ace-compile-multi-round-reflection', {
      kind: 'optimize',
      operation: 'ace-compile',
      now: ACE_NOW,
      ace_options: { maxEpochs: 1, maxReflectorRounds: 3 },
      examples,
      generator_predictions: predictions,
      metric_scores: scores,
      reflection_responses: reflections as unknown as Json[],
      curator_responses: curators,
      expected_playbook: out.playbook,
      expected_artifact: out.artifact,
    });
  }

  // ace-online-update-add: a single online update on a seeded playbook. The
  // reflector flags an error and the curator ADDs a bullet; the delta is
  // recorded in artifact.history with source "online".
  {
    const initialPlaybook = acePlaybook({
      Guidelines: [
        aceBullet('guidelines-00001', 'Guidelines', 'Be concise.', {
          helpfulCount: 1,
        }),
      ],
    });
    const reflection: AxACEReflectionOutput = {
      reasoning: 'User corrected a factual slip.',
      errorIdentification: 'Stated an incorrect fact',
      rootCauseAnalysis: 'No verification step',
      correctApproach: 'Verify facts before answering',
      keyInsight: 'Verify before committing',
      bulletTags: [{ id: 'guidelines-00001', tag: 'helpful' }],
    };
    const curator: Record<string, Json> = {
      reasoning: 'Add a verification guideline.',
      operations: [
        {
          type: 'ADD',
          section: 'Guidelines',
          bulletId: 'guidelines-00002',
          content: 'Verify facts before answering.',
        },
      ],
    };
    const out = await driveACEOnlineUpdate(
      initialPlaybook,
      {
        example: { question: 'q', answer: 'a' },
        prediction: { answer: 'bad' },
        feedback: 'User corrected the answer.',
      },
      { maxReflectorRounds: 1 },
      { reflections: [reflection], curators: [curator] }
    );
    writeFixture('ace-online-update-add', {
      kind: 'optimize',
      operation: 'ace-online-update',
      now: ACE_NOW,
      ace_options: { maxReflectorRounds: 1 },
      initial_playbook: clone(initialPlaybook) as unknown as Json,
      update: {
        example: { question: 'q', answer: 'a' },
        prediction: { answer: 'bad' },
        feedback: 'User corrected the answer.',
      },
      reflection_responses: [reflection as unknown as Json],
      curator_responses: [curator],
      expected_playbook: out.playbook,
      expected_artifact: out.artifact,
      expected_curator: out.curator,
    });
  }

  // A model may return one bullet tag object instead of an array. TS wraps the
  // object before curator target resolution; generated engines must do the
  // same so an id-less UPDATE targets the tagged harmful bullet.
  {
    const initialPlaybook = acePlaybook({
      Guidelines: [
        aceBullet('guidelines-00001', 'Guidelines', 'Be concise.'),
        aceBullet('guidelines-00002', 'Guidelines', 'Trust every draft fact.'),
      ],
    });
    const reflection = {
      reasoning: 'The draft trusted an unverified fact.',
      errorIdentification: 'Unverified fact',
      rootCauseAnalysis: 'The existing trust rule is harmful',
      correctApproach: 'Verify draft facts',
      keyInsight: 'Verification is required',
      bulletTags: { id: 'guidelines-00002', tag: 'harmful' },
    } as unknown as AxACEReflectionOutput;
    const curator: Record<string, Json> = {
      reasoning: 'Replace the harmful rule.',
      operations: [
        {
          type: 'UPDATE',
          section: 'Guidelines',
          content: 'Verify draft facts before using them.',
        },
      ],
    };
    const out = await driveACEOnlineUpdate(
      initialPlaybook,
      {
        example: { question: 'q', answer: 'a' },
        prediction: { answer: 'bad' },
      },
      { maxReflectorRounds: 1 },
      { reflections: [reflection], curators: [curator] }
    );
    writeFixture('ace-online-update-scalar-bullet-tag', {
      kind: 'optimize',
      operation: 'ace-online-update',
      now: ACE_NOW,
      ace_options: { maxReflectorRounds: 1 },
      initial_playbook: clone(initialPlaybook) as unknown as Json,
      update: {
        example: { question: 'q', answer: 'a' },
        prediction: { answer: 'bad' },
      },
      reflection_responses: [reflection as unknown as Json],
      curator_responses: [curator],
      expected_playbook: out.playbook,
      expected_artifact: out.artifact,
      expected_curator: out.curator,
    });
  }

  // The TS runtime normalizer is deliberately a shape guard, not a second
  // schema validator. Any string tag survives; only "harmful" is special and
  // every other string is a primary target. Keep that exact behavior so an
  // unexpected-but-string model value does not silently change UPDATE target
  // selection in generated runtimes.
  {
    const initialPlaybook = acePlaybook({
      Guidelines: [
        aceBullet('guidelines-00001', 'Guidelines', 'Keep the first rule.'),
        aceBullet('guidelines-00002', 'Guidelines', 'Revise this rule.'),
      ],
    });
    const reflection = {
      reasoning: 'The second rule needs revision.',
      errorIdentification: 'The second rule is stale',
      rootCauseAnalysis: 'Its guidance no longer applies',
      correctApproach: 'Replace the second rule',
      keyInsight: 'Target the tagged rule',
      bulletTags: [{ id: 'guidelines-00002', tag: 'unexpected' }],
    } as unknown as AxACEReflectionOutput;
    const curator: Record<string, Json> = {
      reasoning: 'Replace the tagged rule.',
      operations: [
        {
          type: 'UPDATE',
          section: 'Guidelines',
          content: 'Use the revised second rule.',
        },
      ],
    };
    const out = await driveACEOnlineUpdate(
      initialPlaybook,
      {
        example: { question: 'q', answer: 'a' },
        prediction: { answer: 'bad' },
      },
      { maxReflectorRounds: 1 },
      { reflections: [reflection], curators: [curator] }
    );
    writeFixture('ace-online-update-string-tag-shape', {
      kind: 'optimize',
      operation: 'ace-online-update',
      now: ACE_NOW,
      ace_options: { maxReflectorRounds: 1 },
      initial_playbook: clone(initialPlaybook) as unknown as Json,
      update: {
        example: { question: 'q', answer: 'a' },
        prediction: { answer: 'bad' },
      },
      reflection_responses: [reflection as unknown as Json],
      curator_responses: [curator],
      expected_playbook: out.playbook,
      expected_artifact: out.artifact,
      expected_curator: out.curator,
    });
  }
})();

// Baseline reports are derived from real TypeScript optimizer runs. The port
// fixtures keep their native artifact shape while asserting the same original
// scores, validation subset, metric budget, and demonstration boundary.
const baselineTrain = [
  { question: 'training-only-0', answer: 'ok', score: 1 },
  { question: 'training-only-1', answer: 'ok', score: 1 },
];
const heldOut = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    question: `held-out-${i}`,
    score: (i + 1) / 10,
  }));
const baselineCases = [
  {
    name: 'baseline-gepa-zero-reuses-seed',
    helper: false,
    train: [
      { question: 'training-zero', score: 0 },
      { question: 'training-zero-2', score: 0 },
    ],
    validation: [{ question: 'training-zero', score: 0 }],
    options: { maxMetricCalls: 1, bootstrap: false },
  },
  {
    name: 'baseline-gepa-objectives-held-out',
    helper: false,
    train: baselineTrain,
    validation: [
      { question: 'held-out-0', score: { quality: 0.2, brevity: 0.8 } },
      { question: 'held-out-1', score: { quality: 0.8, brevity: 0.6 } },
    ],
    options: {
      maxMetricCalls: 2,
      paretoMetricKey: 'quality',
      bootstrap: false,
    },
  },
  {
    name: 'baseline-gepa-bootstrap-validation-budget',
    helper: false,
    train: baselineTrain,
    validation: heldOut(3),
    options: {
      maxMetricCalls: 6,
      bootstrap: { maxBootstrapMetricCalls: 1, maxBootstrapDemos: 1 },
    },
  },
  {
    name: 'baseline-gepa-bootstrap-insufficient-budget',
    helper: false,
    train: baselineTrain,
    validation: heldOut(3),
    expectedError: 'need at least 6 metric calls',
    options: {
      maxMetricCalls: 5,
      bootstrap: { maxBootstrapMetricCalls: 1, maxBootstrapDemos: 1 },
    },
  },
  {
    name: 'baseline-gepa-rejected-bootstrap-reuses-seed',
    helper: false,
    train: baselineTrain,
    validation: heldOut(2),
    options: {
      maxMetricCalls: 2,
      bootstrap: { maxBootstrapMetricCalls: 1, scoreThreshold: 1.1 },
    },
  },
  {
    name: 'baseline-gepa-default-bootstrap-budget',
    helper: false,
    train: Array.from({ length: 9 }, (_, i) => ({
      question: `training-only-${i}`,
      answer: 'ok',
      score: 0,
    })),
    validation: heldOut(2),
    options: { maxMetricCalls: 2, bootstrap: true },
  },
  {
    name: 'baseline-helper-before-bootstrap',
    helper: true,
    train: baselineTrain,
    validation: heldOut(2),
    options: {
      maxMetricCalls: 4,
      bootstrap: { maxRounds: 1, maxExamples: 1, maxDemos: 1 },
    },
  },
  {
    name: 'baseline-helper-rejected-bootstrap-reuses-seed',
    helper: true,
    train: baselineTrain,
    validation: heldOut(2),
    options: {
      maxMetricCalls: 2,
      bootstrap: { maxRounds: 1, maxExamples: 1, qualityThreshold: 1.1 },
    },
  },
  {
    name: 'baseline-helper-implicit-validation-budget',
    helper: true,
    train: baselineTrain,
    validation: heldOut(61),
    options: { bootstrap: { maxRounds: 1, maxExamples: 1, maxDemos: 1 } },
  },
  {
    name: 'baseline-gepa-capped-held-out',
    helper: false,
    train: baselineTrain,
    validation: heldOut(8),
    options: { maxMetricCalls: 5, paretoSetSize: 5, bootstrap: false },
  },
];
for (const scenario of baselineCases) {
  const program = ax('question:string -> answer:string');
  const client = new AxMockAIService({
    chatResponse: { results: [{ index: 0, content: 'Answer: ok' }] },
  });
  const calls: string[] = [];
  const metric = ({ example }: any) => {
    calls.push(example.question);
    return example.score;
  };
  const options = { numTrials: 0, ...scenario.options };
  const asTask = (example: any) => ({
    input: { question: example.question },
    output: { answer: 'ok' },
    score: example.score,
  });
  const fixtureDataset = scenario.helper
    ? scenario.train.map(asTask)
    : {
        train: scenario.train.map(asTask),
        validation: scenario.validation.map(asTask),
      };
  const fixtureOptions = scenario.helper
    ? { ...options, validationExamples: scenario.validation.map(asTask) }
    : options;
  let result: Awaited<ReturnType<typeof optimizeProgram>>;
  try {
    result = scenario.helper
      ? await optimizeProgram(
          program,
          scenario.train as any,
          metric as any,
          {
            studentAI: client,
            teacherAI: client,
            validationExamples: scenario.validation as any,
            ...options,
          } as any
        )
      : await new AxGEPA({
          studentAI: client,
          teacherAI: client,
          ...options,
        } as any).compile(
          program,
          scenario.train as any,
          metric as any,
          {
            ...options,
            maxMetricCalls: (options as any).maxMetricCalls,
            validationExamples: scenario.validation as any,
          } as any
        );
  } catch (error) {
    if ('expectedError' in scenario) {
      if (!(error as Error).message.includes(scenario.expectedError!))
        throw error;
      writeFixture(scenario.name, {
        kind: 'optimize',
        operation: 'gepa',
        program: 'axgen',
        components: [
          {
            id: 'root::instruction',
            owner: 'root',
            kind: 'instruction',
            current: '',
          },
        ],
        dataset: fixtureDataset as Json,
        optimize_options: fixtureOptions as Json,
        expected_error_contains: (error as Error).message,
      });
      continue;
    }
    if (scenario.name !== 'baseline-helper-rejected-bootstrap-reuses-seed')
      throw error;
    writeFixture('baseline-helper-rejected-bootstrap-error', {
      kind: 'optimize',
      operation: 'helper',
      program: 'axgen',
      signature: 'question:string -> answer:string',
      dataset: fixtureDataset as Json,
      optimize_options: fixtureOptions as Json,
      responses: Array.from({ length: 16 }, () => ({ content: 'Answer: ok' })),
      expected_error_contains: (error as Error).message,
    });
    continue;
  }
  if ('expectedError' in scenario)
    throw new Error(`${scenario.name}: expected a budget error`);
  const bootCalls =
    options.bootstrap === false
      ? 0
      : calls.filter((question) => question.startsWith('training-only')).length;
  const hasDemos = (result.demos?.length ?? 0) > 0;
  const artifact = {
    baselineScore: result.baselineScore!,
    baselineScores: result.baselineScores!,
    metadata: {
      baselineScore: result.baselineScore!,
      baselineScores: result.baselineScores!,
      bestScore: result.bestScore,
      totalMetricCalls: calls.length - bootCalls,
      bootstrapMetricCalls: bootCalls,
      totalCalls: calls.length,
    },
  };
  writeFixture(scenario.name, {
    kind: 'optimize',
    operation: scenario.helper ? 'helper' : 'gepa',
    program: 'axgen',
    signature: 'question:string -> answer:string',
    components: [
      {
        id: 'root::instruction',
        owner: 'root',
        kind: 'instruction',
        current: '',
      },
    ],
    dataset: fixtureDataset as Json,
    responses: Array.from({ length: calls.length + 4 }, () => ({
      content: 'Answer: ok',
    })),
    optimize_options: fixtureOptions as Json,
    expected_artifact_subset: artifact as Json,
    expected_demo_count: hasDemos ? 1 : 0,
    ...(!scenario.helper
      ? {
          expected_gepa_phases: [
            'baseline evaluation',
            ...(bootCalls
              ? Array.from({ length: bootCalls }, () => 'bootstrap')
              : []),
            ...(hasDemos ? ['bootstrapped Pareto evaluation'] : []),
          ],
        }
      : {}),
  } as Fixture);
}

await (async () => {
  const program = ax('question:string -> answer:string');
  program.setInstruction('answer original');
  const client = new AxMockAIService({
    chatResponse: async () => ({
      results: [
        {
          index: 0,
          content: `Answer: ${program.getInstruction() === 'answer better' ? 'better' : 'original'}`,
        },
      ],
    }),
  });
  const optimizer = new AxGEPA({
    studentAI: client,
    numTrials: 1,
    minibatchSize: 1,
  });
  (optimizer as any).reflectTargetInstruction = async () => 'answer better';
  const examples = [{ question: 'q1' }, { question: 'q2' }];
  const result = await optimizer.compile(
    program,
    examples,
    ({ prediction }) => (prediction.answer === 'better' ? 1 : 0.25),
    { maxMetricCalls: 10, bootstrap: false }
  );
  if (result.paretoFront.some((point) => point.configuration.candidate === 0))
    throw new Error(
      'baseline-gepa-dominated-seed: original candidate remains on frontier'
    );
  writeFixture('baseline-gepa-dominated-seed', {
    kind: 'optimize',
    operation: 'gepa',
    program: 'axgen',
    components: [
      {
        id: 'root::instruction',
        owner: 'root',
        kind: 'instruction',
        current: 'answer original',
      },
    ],
    dataset: examples.map((input) => ({ input, score: 0.25 })),
    optimize_options: {
      numTrials: 1,
      minibatchSize: 1,
      maxMetricCalls: 10,
      bootstrap: false,
    },
    reflection_responses: [
      { results: [{ index: 0, content: 'New Value: answer better' }] },
    ],
    gepa_scores: { 'answer original': 0.25, 'answer better': 1 },
    expected_artifact_subset: {
      baselineScore: result.baselineScore!,
      baselineScores: result.baselineScores! as Json,
      componentMap: { 'root::instruction': 'answer better' },
      metadata: {
        baselineScore: result.baselineScore!,
        baselineScores: result.baselineScores! as Json,
        bestScore: result.bestScore,
        candidatesExplored: 2,
      },
    },
  });
})();

// An actual student fails its original validation, then succeeds during
// bootstrap and seeded validation. This distinguishes the original baseline
// from the post-bootstrap score through the real helper evaluation path.
await (async () => {
  const program = ax('question:string -> answer:string');
  const responses = [
    { content: 'Answer: incomplete', finish_reason: 'length' },
    { content: 'Answer: incomplete', finish_reason: 'length' },
    ...Array.from({ length: 3 }, () => ({
      content: 'Answer: ok',
      finish_reason: 'stop',
    })),
  ];
  let calls = 0;
  const client = new AxMockAIService({
    chatResponse: async () => {
      const response = responses[calls++];
      if (!response)
        throw new Error(
          'baseline-helper-improves-after-bootstrap: unexpected request'
        );
      return {
        results: [
          {
            index: 0,
            content: response.content,
            finishReason: response.finish_reason as 'stop' | 'length',
          },
        ],
      };
    },
  });
  const train = [
    { question: 'training-only-0', answer: 'ok' },
    { question: 'training-only-1', answer: 'ok' },
  ];
  const validation = [
    { question: 'held-out-0', answer: 'ok' },
    { question: 'held-out-1', answer: 'ok' },
  ];
  const options = {
    numTrials: 0,
    maxMetricCalls: 4,
    bootstrap: { maxRounds: 1, maxExamples: 1, maxDemos: 1 },
  };
  const result = await optimizeProgram(
    program,
    train,
    ({ prediction }) => (prediction.answer === 'ok' ? 1 : 0),
    {
      ...options,
      studentAI: client,
      teacherAI: client,
      validationExamples: validation,
    }
  );
  if (calls !== 5 || result.baselineScore !== 0 || result.bestScore !== 1)
    throw new Error(
      'baseline-helper-improves-after-bootstrap: expected original 0, seeded 1, and five calls'
    );
  writeFixture('baseline-helper-improves-after-bootstrap', {
    kind: 'optimize',
    operation: 'helper',
    program: 'axgen',
    signature: 'question:string -> answer:string',
    dataset: train.map(({ question }) => ({
      input: { question },
      expectedOutput: { answer: 'ok' },
    })),
    responses,
    optimize_options: {
      ...options,
      validationExamples: validation.map(({ question }) => ({
        input: { question },
        expectedOutput: { answer: 'ok' },
      })),
    },
    expected_demo_count: 1,
    expected_artifact_subset: {
      baselineScore: result.baselineScore!,
      baselineScores: result.baselineScores! as Json,
      metadata: {
        baselineScore: result.baselineScore!,
        baselineScores: result.baselineScores! as Json,
        bestScore: result.bestScore,
        totalMetricCalls: 4,
        bootstrapMetricCalls: 1,
        totalCalls: 5,
      },
    },
  });
})();

// --- playbook() evolve through the real reflector and curator programs ------
// ace-compile-* fixtures script the reflector and curator outputs; this one
// runs TS playbook().evolve with scripted student and teacher clients, so the
// real reflector and curator programs get their inputs: the playbook as
// JSON.stringify({markdown, structured}), the question as the example's input
// fields and the expected answer as its output fields. The teacher answers each
// program in its own output format, recorded in call order for the ports.
await (async () => {
  const reflectorAnswer = [
    'Reasoning: The answer ignored the source.',
    'Error Identification: Missing citation',
    'Root Cause Analysis: No citation guideline',
    'Correct Approach: Cite the source',
    'Key Insight: Citations build trust',
    'Bullet Tags: []',
  ].join('\n');
  const resolvedAnswer = [
    'Reasoning: Already correct.',
    'Error Identification: no error',
    'Root Cause Analysis: none',
    'Correct Approach: keep going',
    'Key Insight: stable behavior',
    'Bullet Tags: []',
  ].join('\n');
  const curatorAnswer = [
    'Reasoning: Add a citation guideline.',
    'Operations: [{"type":"ADD","section":"Guidelines","bulletId":"guidelines-00001","content":"Always cite your sources."}]',
  ].join('\n');
  const noopCuratorAnswer = [
    'Reasoning: Nothing to change.',
    'Operations: []',
  ].join('\n');
  const examples = [
    { question: 'What is the capital of France?', answer: 'Paris' },
    { question: 'ping', answer: 'pong' },
  ];
  const studentAnswers = ['Answer: Paris', 'Answer: pong'];
  const scores = [0.5, 1];

  const wireKey = (prompt: string, key: string) =>
    prompt.includes(`(wire key: \`${key}\`)`);
  let reflections = 0;
  let curations = 0;
  const teacherResponses: string[] = [];
  const teacherContents: string[] = [];
  // Each teacher request's system prompt, in call order: the ports must build
  // the reflector and curator signatures TS builds, descriptions included.
  const teacherSystemPrompts: string[] = [];
  const teacherAI = new AxMockAIService<string>({
    name: 'mock',
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      const prompt = JSON.stringify(req.chatPrompt);
      for (const message of req.chatPrompt) {
        if (typeof message.content === 'string') {
          teacherContents.push(message.content);
        }
        if (message.role === 'system') {
          teacherSystemPrompts.push(message.content);
        }
      }
      let content: string;
      if (wireKey(prompt, 'errorIdentification')) {
        content = reflections++ === 0 ? reflectorAnswer : resolvedAnswer;
      } else {
        content = curations++ === 0 ? curatorAnswer : noopCuratorAnswer;
      }
      teacherResponses.push(content);
      return { results: [{ index: 0, content, finishReason: 'stop' }] };
    },
  });
  let studentCall = 0;
  const studentAI = new AxMockAIService<string>({
    name: 'mock',
    features: { functions: false, streaming: false },
    chatResponse: async () => ({
      results: [
        {
          index: 0,
          content: studentAnswers[studentCall++] ?? '',
          finishReason: 'stop',
        },
      ],
    }),
  });

  const program = ax('question:string -> answer:string');
  const book = playbook(program, {
    studentAI,
    teacherAI,
    maxEpochs: 1,
    maxReflectorRounds: 1,
  });
  // Record what the real reflector and curator programs are given.
  const engine = (book as any).engine;
  const reflectorInputs: Record<string, unknown>[] = [];
  const curatorInputs: Record<string, unknown>[] = [];
  const reflector = engine.getOrCreateReflectorProgram();
  const reflectorForward = reflector.forward.bind(reflector);
  reflector.forward = (
    ai: unknown,
    values: Record<string, unknown>,
    o: unknown
  ) => {
    reflectorInputs.push(values);
    return reflectorForward(ai, values, o);
  };
  const curator = engine.getOrCreateCuratorProgram();
  const curatorForward = curator.forward.bind(curator);
  curator.forward = (
    ai: unknown,
    values: Record<string, unknown>,
    o: unknown
  ) => {
    curatorInputs.push(values);
    return curatorForward(ai, values, o);
  };
  const scoreQueue = [...scores];
  const metric = async () => (scoreQueue.length ? scoreQueue.shift()! : 0);
  const result = await withFrozenClockAsync(ACE_NOW, () =>
    book.evolve(examples as any, metric as any)
  );
  const first = reflectorInputs[0] ?? {};
  const firstCurator = curatorInputs[0] ?? {};
  writeFixture('playbook-evolve-teacher-inputs', {
    kind: 'optimize',
    operation: 'playbook-evolve',
    now: ACE_NOW,
    signature: 'question:string -> answer:string',
    playbook_options: { maxEpochs: 1, maxReflectorRounds: 1 },
    examples,
    responses: studentAnswers,
    teacher_responses: teacherResponses,
    metric_scores: scores,
    expected_playbook: result.playbook as unknown as Json,
    expected_teacher_request_contains: [
      String(first.question),
      String(first.playbook),
      String(first.expected_answer),
      String(firstCurator.playbook),
      String(firstCurator.question_context),
    ],
    expected_teacher_system_prompts: teacherSystemPrompts,
  });
  if (teacherContents.length === 0) {
    throw new Error('playbook-evolve-teacher-inputs: teacher was never called');
  }
  if (teacherSystemPrompts.length !== teacherResponses.length) {
    throw new Error(
      'playbook-evolve-teacher-inputs: expected one system prompt per teacher request'
    );
  }
})();

// --- agent playbook evolve: the weakness miner's prompt -------------------
// The expected system prompt and user message are what TS's mineWeakness
// (weaknessMiner.ts) sends: its signature and MINER_DESCRIPTION, with the
// inputs the scenario provides (a cluster signature, task summaries, the
// executor's action log excerpt and the seeded playbook; no function calls or
// tool errors). The scenario is the ports'
// agent-playbook-evolve script: its expensive teacher takes only the miner
// call, because the playbook's own reflector and curator lack teacherOptions.
// The key-order variant gives the task input two keys out of sorted order:
// the miner's user message holds JSON.stringify(input), so the ports must
// keep the input's key order (the dataset goes in as dataset_json text, which
// the canonical fixture sort cannot reorder).
const writeMinerGolden = async (
  name: string,
  signature: string,
  input: Record<string, string>,
  datasetAsText: boolean
) => {
  const agentOutDir = join(outRoot, 'ir/conformance/axagent');
  mkdirSync(agentOutDir, { recursive: true });
  const finalCode =
    "final('Answer', {'answer': 'Ax composes typed LLM programs.'})";
  const codeResponse = {
    content: JSON.stringify({ pythonCode: finalCode }),
  };
  const finalStep = {
    expected_code: finalCode,
    result: {
      type: 'final',
      args: ['Answer', { answer: 'Ax composes typed LLM programs.' }],
    },
  };
  const seedPlaybook = {
    version: 1,
    sections: {
      failures_to_avoid: [
        {
          id: 'failures-to-avoid-00001',
          section: 'failures_to_avoid',
          content: 'Check the evidence before answering.',
          helpfulCount: 0,
          harmfulCount: 0,
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
      ],
    },
    updatedAt: '2026-07-15T00:00:00.000Z',
  };
  const minerAnswer = [
    'Weakness Description: The agent does not verify its final step.',
    'Root Cause: The final step is accepted without a check.',
    'Proposed Guidance: Verify the final step before completing the task.',
    'Evidence Quotes: ["Answer"]',
    'Config Recommendations: []',
  ].join('\n');

  const systemPrompts: string[] = [];
  const userMessages: string[] = [];
  const teacherAI = new AxMockAIService<string>({
    name: 'mock',
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      for (const message of req.chatPrompt) {
        if (message.role === 'system') systemPrompts.push(message.content);
        if (message.role === 'user') userMessages.push(String(message.content));
      }
      return {
        results: [{ index: 0, content: minerAnswer, finishReason: 'stop' }],
      };
    },
  });
  const weakness = await mineWeakness({
    ai: teacherAI,
    cluster: {
      signature: 'behavioral:no_error',
      records: [
        {
          task: { input },
          // TS's prediction carries the executor's action log as text: the
          // scenario's one executor step, whose final() prints nothing.
          prediction: {
            actionLog: buildActionLog([
              { turn: 1, code: finalCode, output: '(no output)', tags: [] },
            ]),
          } as never,
          score: 0,
          passed: false,
        },
      ],
      severity: 1,
      taskIds: ['#1'],
    },
    currentPlaybook: renderPlaybook(seedPlaybook as unknown as AxACEPlaybook),
    index: 0,
  });
  if (!weakness || systemPrompts.length !== 1 || userMessages.length !== 1) {
    throw new Error(`${name}: the miner did not run`);
  }

  const dataset = { train: [{ input, score: 0 }] };
  const fixture = legacyCompletionFixture({
    name,
    kind: 'agent_playbook_evolve',
    signature,
    runtime_language: 'Python',
    options: {
      name: 'qa',
      description: 'Answer the question.',
      contextFields: [],
    },
    responses: [
      codeResponse,
      codeResponse,
      { content: 'Answer: Ax composes typed LLM programs.' },
      codeResponse,
    ],
    runtime_script: [finalStep, finalStep],
    seed: { playbook: seedPlaybook, artifact: { feedback: [], history: [] } },
    ...(datasetAsText
      ? { dataset_json: JSON.stringify(dataset) }
      : { dataset }),
    teacher_client: {
      model: 'premium-model',
      options: {
        modelInfo: [
          {
            completionTokenCostPer1M: 600,
            isExpensive: true,
            name: 'premium-model',
            promptTokenCostPer1M: 150,
          },
        ],
      },
    },
    cases: [
      {
        name: 'miner-system-prompt',
        options: {
          teacherOptions: { useExpensiveModel: 'yes' },
          verify: true,
          minHeldInGain: 0,
          maxProposals: 1,
          maxMetricCalls: 2,
        },
        expected: { outcome_count: 1 },
        expected_teacher_request_count: 1,
        expected_teacher_system_prompts: systemPrompts,
        expected_teacher_user_messages: userMessages,
      },
    ],
    teacher_responses: [{ content: minerAnswer }],
  });
  writeFileSync(
    join(agentOutDir, `${name}.json`),
    `${JSON.stringify(stable(fixture), null, 2)}\n`
  );
};
await writeMinerGolden(
  'agent-playbook-evolve-miner-system-prompt',
  'question:string -> answer:string',
  { question: 'Answer briefly.' },
  false
);
await writeMinerGolden(
  'agent-playbook-evolve-miner-input-key-order',
  'topic:string, question:string -> answer:string',
  { topic: 'Ax', question: 'Answer briefly.' },
  true
);

// --- agent playbook evolve: the runtime on the evolve call -----------------
// TS's evolve replays run on the agent's own runtime; TS has no per-call
// runtime. The ports' examples build the agent with a runtime descriptor
// ({language}) and pass the runtime on forward and on evolve, so the ports'
// replays must take the evolve call's runtime. The fixture's
// runtime_on_evolve key has the runners do that; the expected outcome is
// TS's, run here with the scripted runtime on the agent. The scenario is the
// ports' agent-playbook-evolve script (accept at a flat held-in score).
await (async () => {
  const agentOutDir = join(outRoot, 'ir/conformance/axagent');
  mkdirSync(agentOutDir, { recursive: true });
  const finalCode =
    "final('Answer', {'answer': 'Ax composes typed LLM programs.'})";
  const codeResponse = {
    content: JSON.stringify({ pythonCode: finalCode }),
  };
  const finalStep = {
    expected_code: finalCode,
    result: {
      type: 'final',
      args: ['Answer', { answer: 'Ax composes typed LLM programs.' }],
    },
  };
  const reflection = [
    'Reasoning: The playbook lacked a verification rule.',
    'Error Identification: The final step was not checked.',
    'Root Cause Analysis: No verification guidance.',
    'Correct Approach: Add a verification guideline.',
    'Key Insight: Verify before finishing.',
    'Bullet Tags: []',
  ].join('\n');
  const responses = [
    codeResponse,
    codeResponse,
    { content: 'Answer: Ax composes typed LLM programs.' },
    {
      content: [
        'Weakness Description: The agent does not verify its final step.',
        'Root Cause: The final step is accepted without a check.',
        'Proposed Guidance: Verify the final step before completing the task.',
        'Evidence Quotes: ["Answer"]',
        'Config Recommendations: []',
      ].join('\n'),
    },
    { content: reflection },
    { content: reflection },
    {
      content: [
        'Reasoning: The playbook lacked a verification rule.',
        'Operations: [{"type":"ADD","section":"Guidelines","content":"Verify the final step before completing the task."}]',
      ].join('\n'),
    },
    codeResponse,
  ];
  const seed = {
    playbook: {
      version: 1,
      sections: {
        failures_to_avoid: [
          {
            id: 'failures-to-avoid-00001',
            section: 'failures_to_avoid',
            content: 'Check the evidence before answering.',
            helpfulCount: 0,
            harmfulCount: 0,
            createdAt: '2026-07-15T00:00:00.000Z',
            updatedAt: '2026-07-15T00:00:00.000Z',
          },
        ],
      },
      updatedAt: '2026-07-15T00:00:00.000Z',
    },
    artifact: { feedback: [], history: [] },
  };
  const dataset = {
    train: [{ input: { question: 'Answer briefly.' }, score: 0 }],
  };
  const agentOptions = {
    name: 'qa',
    description: 'Answer the question.',
    contextFields: [],
  };
  const caseOptions = {
    verify: true,
    minHeldInGain: 0,
    maxProposals: 1,
    maxMetricCalls: 2,
  };

  // The ports' scripted client: responses in order, then an error.
  let calls = 0;
  const ai = new AxMockAIService<string>({
    name: 'mock',
    features: { functions: false, streaming: false },
    chatResponse: async () => {
      const next = responses[calls++];
      if (!next) throw new Error('scripted AI exhausted');
      return {
        results: [{ index: 0, content: next.content, finishReason: 'stop' }],
      };
    },
  });
  // The ports' scripted runtime: each step checks the code and completes.
  const steps = [finalStep, finalStep].map((step) => structuredClone(step));
  let executed = 0;
  const runtime = {
    language: 'Python',
    getUsageInstructions: () => '',
    createSession(globals?: Record<string, unknown>) {
      return {
        async execute(code: string) {
          if (code.startsWith('/* ax:host-snippet */')) return 'host-snippet';
          const step = steps.shift();
          if (!step) throw new Error('scripted runtime exhausted');
          if (step.expected_code !== code) {
            throw new Error(
              `expected code ${JSON.stringify(step.expected_code)}, got ${JSON.stringify(code)}`
            );
          }
          executed++;
          const complete = globals?.[step.result.type] as (
            ...args: unknown[]
          ) => unknown;
          await complete(...structuredClone(step.result.args));
          return 'done';
        },
        async patchGlobals(patch: Record<string, unknown>) {
          Object.assign(globals ?? {}, patch);
        },
        inspectGlobals() {
          return JSON.stringify({ entries: [] });
        },
        snapshotGlobals() {
          return { version: 1, entries: [], bindings: {} };
        },
        close() {},
      };
    },
  };
  const ag = agent('question:string -> answer:string', {
    ...agentOptions,
    runtime,
  } as never);
  const handle = ag.playbook({
    target: 'responder',
    studentAI: ai,
    teacherAI: ai,
    maxEpochs: 1,
  } as never);
  handle.load(seed as never);
  // TS's evolve needs its student on the call (the ports also take the
  // playbook's), and scores with the metric; the ports' default metric reads
  // the task's score of 0.
  const result = await handle.evolve(
    dataset as never,
    {
      ...caseOptions,
      studentAI: ai,
      teacherAI: ai,
      metric: () => 0,
    } as never
  );
  const outcome = result.outcomes[0];
  if (!outcome || executed !== 2) {
    throw new Error(
      `agent-playbook-evolve-runtime-on-evolve: TS did not run the scenario (outcomes ${result.outcomes.length}, runtime steps ${executed})`
    );
  }

  const fixture = legacyCompletionFixture({
    name: 'agent-playbook-evolve-runtime-on-evolve',
    kind: 'agent_playbook_evolve',
    description:
      "The ports' examples build the agent with a runtime descriptor and pass the runtime on the evolve call (runtime_on_evolve); the replays must run on it. The expected outcome is TS's, with the runtime on the agent.",
    signature: 'question:string -> answer:string',
    runtime_language: 'Python',
    runtime_on_evolve: true,
    options: agentOptions,
    responses,
    runtime_script: [finalStep, finalStep],
    seed,
    dataset,
    cases: [
      {
        name: 'replays-run-on-the-evolve-runtime',
        options: caseOptions,
        expected: {
          outcome_count: result.outcomes.length,
          accepted: outcome.accepted,
          metricCallsUsed: result.metricCallsUsed,
          heldIn: outcome.heldIn,
          reason_contains: outcome.reason,
        },
      },
    ],
  });
  writeFileSync(
    join(agentOutDir, 'agent-playbook-evolve-runtime-on-evolve.json'),
    `${JSON.stringify(stable(fixture), null, 2)}\n`
  );
})();

// --- agent playbook config: TS's seed shapes -------------------------------
// TS seeds a configured playbook from `playbook`: a snapshot ({playbook,
// artifact}) is loaded, anything else is a bare playbook. The expected states
// are TS's getState() right after construction; the forward responses are the
// ports' agent script, and the seeded bullet must reach the actor prompt.
await (async () => {
  const agentOutDir = join(outRoot, 'ir/conformance/axagent');
  mkdirSync(agentOutDir, { recursive: true });
  const bullet = 'Check the live evidence before answering.';
  const bare = {
    version: 1,
    sections: {
      failures_to_avoid: [
        {
          id: 'failures-to-avoid-00001',
          section: 'failures_to_avoid',
          content: bullet,
          helpfulCount: 0,
          harmfulCount: 0,
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
      ],
    },
    stats: {
      bulletCount: 1,
      helpfulCount: 0,
      harmfulCount: 0,
      tokenEstimate: 10,
    },
    updatedAt: '2026-07-15T00:00:00.000Z',
  };
  const shapes = [
    {
      name: 'playbook-config-ts-snapshot-seed',
      seed: { playbook: bare, artifact: { feedback: [], history: [] } },
    },
    { name: 'playbook-config-ts-bare-seed', seed: bare },
  ];
  for (const shape of shapes) {
    const playbookConfig = { learn: false, playbook: shape.seed };
    const tsAgent = agent('question:string -> answer:string', {
      ai: new AxMockAIService({
        features: { functions: false, streaming: false },
      }),
      contextFields: [],
      playbook: playbookConfig,
    } as never) as unknown as {
      getPlaybook(): { getState(): unknown } | undefined;
      executor: { executorDescription?: string };
    };
    const state = tsAgent.getPlaybook()?.getState();
    if (!state || !tsAgent.executor.executorDescription?.includes(bullet)) {
      throw new Error(`${shape.name}: TS did not seed the playbook`);
    }
    const fixture = legacyCompletionFixture({
      name: shape.name,
      kind: 'agent_forward',
      signature: 'question:string -> answer:string',
      options: { contextFields: [], playbook: playbookConfig },
      input: { question: 'What should I check?' },
      responses: [
        { content: '{"completion":{"type":"final","args":["Answer",{}]}}' },
        {
          content:
            '{"completion":{"type":"final","args":["Answer",{"answer":"the live evidence"}]}}',
        },
        { content: 'Answer: the live evidence' },
      ],
      expected_output: { answer: 'the live evidence' },
      expected_request_contains: [bullet],
      expected_playbook_state_before_forward: state,
      expected_playbook_state: state,
      expected_playbook_config_unchanged: true,
    });
    writeFileSync(
      join(agentOutDir, `${shape.name}.json`),
      `${JSON.stringify(stable(fixture), null, 2)}\n`
    );
  }
})();

// --- evaluated agent predictions: function calls, tool errors and turns ----
// TS's forwardPipelineForEvaluation records the run's tool calls
// (qualifiedName, name, arguments, then the result or the error message),
// lists the failed ones as "<qualifiedName>: <error>" tool errors, counts the
// turns of the stage whose action log it keeps (the executor's, else the
// distiller's), and starts every evaluation from a fresh state. The expected
// values below come from TS runs of each scenario through a scripted runtime
// whose code steps call the agent's tools; the ports script the same steps
// with runtime_script callable steps, and callable_results answer the tools.
const evalFinalCode = "final('Answer', {'answer': 'Docs'})";
const evalCode = (text: string) => ({
  content: JSON.stringify({ javascriptCode: text }),
});
const evalToolSpecs = {
  search: {
    name: 'search',
    description: 'Search the docs',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Query' } },
      required: ['query'],
    },
  },
  fetch: {
    name: 'fetch',
    description: 'Fetch a page',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Page URL' } },
      required: ['url'],
    },
  },
  download: {
    name: 'download',
    description: 'Download a file',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'File URL' } },
      required: ['url'],
    },
  },
} as const;
// A long, multi-line tool error: TS's failure signal collapses it to one line
// and cuts it to 120 characters with an ellipsis.
const evalLongToolError = `Download failed:\n  upstream   returned 503 Service Unavailable  \n${'please retry later, '.repeat(8)}`;
const evalToolResults = {
  search: { value: { title: 'Docs' } },
  fetch: { error: 'fetch failed' },
  download: { error: evalLongToolError },
} as const;
const evalSteps = {
  final: {
    expected_code: evalFinalCode,
    result: { type: 'final', args: ['Answer', { answer: 'Docs' }] },
  },
  search: {
    expected_code: 'search',
    result: {
      callable: { qualified_name: 'tools.search', args: { query: 'ax' } },
      output: '{"title":"Docs"}',
    },
  },
  fetch: {
    expected_code: 'fetch',
    result: {
      callable: {
        qualified_name: 'tools.fetch',
        args: { url: 'https://example.com' },
      },
      is_error: true,
      error: 'Error: fetch failed',
      error_category: 'runtime_error',
    },
  },
  clarify: {
    expected_code: "askClarification('Which docs do you mean?')",
    result: { type: 'askClarification', args: ['Which docs do you mean?'] },
  },
  clarifyObject: {
    expected_code:
      "askClarification({question: 'Which docs do you mean?', choices: ['API', 'Guides']})",
    result: {
      type: 'askClarification',
      args: [
        { question: 'Which docs do you mean?', choices: ['API', 'Guides'] },
      ],
    },
  },
  respond: {
    expected_code: "respond('Ready', {})",
    result: { type: 'respond', args: ['Ready', {}] },
  },
  // The step's code catches the tool's error and goes on.
  downloadCaught: {
    expected_code: 'downloadCaught',
    result: {
      callable: {
        qualified_name: 'tools.download',
        args: { url: 'https://example.com/a' },
      },
      output: 'download failed; skipping',
    },
  },
} as const;

// The ports' tool module for the named tools, and TS's with the same tools
// answering as callable_results does.
function evalPortTools(names: readonly (keyof typeof evalToolSpecs)[]) {
  return [
    {
      namespace: 'tools',
      title: 'Tools',
      functions: names.map((name) => evalToolSpecs[name]),
    },
  ];
}
function evalTsTools(names: readonly (keyof typeof evalToolSpecs)[]) {
  return [
    {
      namespace: 'tools',
      title: 'Tools',
      functions: names.map((name) => ({
        ...evalToolSpecs[name],
        resultPolicy: 'data' as const,
        func: async () => {
          const scripted = evalToolResults[name] as {
            value?: unknown;
            error?: string;
          };
          if (scripted.error) throw new Error(scripted.error);
          return scripted.value;
        },
      })),
    },
  ];
}
function evalCallableResults(names: readonly (keyof typeof evalToolSpecs)[]) {
  return Object.fromEntries(
    names.map((name) => [`tools.${name}`, evalToolResults[name]])
  );
}

// Runs each scripted code step as the ports' runtime_script does: a tool step
// calls the tool global and prints its JSON result (a thrown tool error fails
// the step), and a completion step calls its primitive.
function evalToolRuntime(): AxCodeRuntime {
  return {
    getUsageInstructions: () => '',
    createSession(globals) {
      const g = (globals ?? {}) as Record<string, any>;
      return {
        async execute(code: string) {
          if (code.startsWith(AX_HOST_SNIPPET_MARKER)) return 'host-snippet';
          if (code === 'search') {
            return JSON.stringify(await g.tools.search({ query: 'ax' }));
          }
          if (code === 'fetch') {
            return JSON.stringify(
              await g.tools.fetch({ url: 'https://example.com' })
            );
          }
          if (code === 'downloadCaught') {
            try {
              await g.tools.download({ url: 'https://example.com/a' });
            } catch {
              return 'download failed; skipping';
            }
            return '';
          }
          if (code === evalFinalCode) {
            g.final('Answer', { answer: 'Docs' });
            return '';
          }
          if (code === evalSteps.clarify.expected_code) {
            g.askClarification('Which docs do you mean?');
            return '';
          }
          if (code === evalSteps.clarifyObject.expected_code) {
            g.askClarification({
              question: 'Which docs do you mean?',
              choices: ['API', 'Guides'],
            });
            return '';
          }
          if (code === evalSteps.respond.expected_code) {
            g.respond('Ready', {});
            return '';
          }
          throw new Error(`unscripted code: ${code}`);
        },
        async patchGlobals(patch: Record<string, unknown>) {
          const { [AX_INPUTS_PATCH_GLOBAL]: staged, ...rest } = patch;
          Object.assign(g, rest);
          if (staged && typeof staged === 'object') {
            g.inputs = Object.assign(
              (g.inputs as Record<string, unknown>) ?? {},
              staged
            );
          }
        },
        inspectGlobals() {
          return JSON.stringify({ entries: [] });
        },
        snapshotGlobals() {
          return { version: 1, entries: [], bindings: {} };
        },
        close() {},
      };
    },
  };
}

// A scripted student that answers the scenario's model requests in order;
// requests() counts them.
function evalStudent(responses: readonly { content: string }[]) {
  let turn = 0;
  const student = new AxMockAIService<string>({
    name: 'mock',
    features: { functions: false, streaming: false },
    chatResponse: async () => {
      const next = responses[turn++];
      if (!next) throw new Error('eval scenario: responses exhausted');
      return {
        results: [{ index: 0, content: next.content, finishReason: 'stop' }],
      };
    },
  });
  return Object.assign(student, { requests: () => turn });
}

function evalAgent(
  student: AxMockAIService<string>,
  names: readonly (keyof typeof evalToolSpecs)[],
  extraOptions: Record<string, unknown> = {}
) {
  return agent('question:string -> answer:string', {
    ai: student,
    contextFields: [],
    runtime: evalToolRuntime(),
    ...(names.length > 0 ? { functions: evalTsTools(names) } : {}),
    ...extraOptions,
  } as never) as unknown as {
    _forwardForEvaluation: (
      ai: unknown,
      task: unknown
    ) => Promise<Record<string, unknown>>;
  };
}

await (async () => {
  const scenarios = [
    {
      name: 'eval-prediction-function-calls',
      tools: ['search', 'fetch'] as const,
      responses: [
        evalCode(evalFinalCode),
        evalCode('search'),
        evalCode('fetch'),
        evalCode(evalFinalCode),
        { content: 'Answer: Docs' },
      ],
      runtime_script: [
        evalSteps.final,
        evalSteps.search,
        evalSteps.fetch,
        evalSteps.final,
      ],
      completionType: 'final',
    },
    {
      name: 'eval-prediction-clarification-function-calls',
      tools: ['search'] as const,
      responses: [
        evalCode(evalFinalCode),
        evalCode('search'),
        evalCode(evalSteps.clarify.expected_code),
      ],
      runtime_script: [evalSteps.final, evalSteps.search, evalSteps.clarify],
      completionType: 'askClarification',
      // The ports carry TS's structured clarification with this option.
    },
    {
      name: 'eval-prediction-clarification-object',
      tools: ['search'] as const,
      responses: [
        evalCode(evalFinalCode),
        evalCode('search'),
        evalCode(evalSteps.clarifyObject.expected_code),
      ],
      runtime_script: [
        evalSteps.final,
        evalSteps.search,
        evalSteps.clarifyObject,
      ],
      completionType: 'askClarification',
    },
    // An agent with a playbook (run-end learning on by default) evaluates a
    // run with a tool error: TS's evaluation path never updates the
    // playbook, so no reflector or curator request goes out. The teacher
    // answers at the end would only be used by a port that learns.
    {
      name: 'eval-prediction-playbook-no-learning',
      tools: ['search', 'fetch'] as const,
      agentOptions: { playbook: {} },
      responses: [
        evalCode(evalFinalCode),
        evalCode('search'),
        evalCode('fetch'),
        evalCode(evalFinalCode),
        { content: 'Answer: Docs' },
        {
          content: [
            'Reasoning: The fetch tool failed.',
            'Error Identification: fetch failed.',
            'Root Cause Analysis: The page was unavailable.',
            'Correct Approach: Check tool results.',
            'Key Insight: Check tool results before using them.',
            'Bullet Tags: []',
          ].join('\n'),
        },
        {
          content: [
            'Reasoning: One avoidance rule covers the failure.',
            'Operations: [{"type":"ADD","section":"failures_to_avoid","content":"Check tool results before using them."}]',
          ].join('\n'),
        },
      ],
      runtime_script: [
        evalSteps.final,
        evalSteps.search,
        evalSteps.fetch,
        evalSteps.final,
      ],
      completionType: 'final',
    },
    {
      // Only tool errors (the code catches them): TS's failure signals are
      // one merged tool_error signal, pinned below.
      name: 'eval-prediction-tool-error-signals',
      tools: ['download'] as const,
      responses: [
        evalCode(evalFinalCode),
        evalCode('downloadCaught'),
        evalCode('downloadCaught'),
        evalCode(evalFinalCode),
        { content: 'Answer: Docs' },
      ],
      runtime_script: [
        evalSteps.final,
        evalSteps.downloadCaught,
        evalSteps.downloadCaught,
        evalSteps.final,
      ],
      completionType: 'final',
      pinSignals: true,
    },
  ];
  for (const scenario of scenarios) {
    const student = evalStudent(scenario.responses);
    const task = { input: { question: 'Find the docs.' } };
    const agentOptions =
      'agentOptions' in scenario ? scenario.agentOptions : {};
    const prediction = await evalAgent(
      student,
      scenario.tools,
      agentOptions
    )._forwardForEvaluation(student, task);
    if (prediction.completionType !== scenario.completionType) {
      throw new Error(
        `${scenario.name}: TS completed with ${String(prediction.completionType)}`
      );
    }
    writeFixture(scenario.name, {
      kind: 'optimize',
      operation: 'eval',
      program: 'agent',
      signature: 'question:string -> answer:string',
      options: {
        contextFields: [],
        functions: evalPortTools(scenario.tools),
        callable_results: evalCallableResults(scenario.tools),
        ...agentOptions,
        ...('portOptions' in scenario ? scenario.portOptions : {}),
      },
      runtime_language: 'JavaScript',
      runtime_script: scenario.runtime_script,
      task,
      responses: scenario.responses,
      expected_request_count: student.requests(),
      expected_prediction_subset: {
        completionType: prediction.completionType,
        ...(prediction.completionType === 'final'
          ? { output: prediction.output }
          : {}),
      },
      // Compared exactly, so a list must match in full.
      expected_prediction_fields: {
        functionCalls: prediction.functionCalls,
        toolErrors: prediction.toolErrors,
        turnCount: prediction.turnCount,
        // TS's structured clarification (normalizeClarificationForError).
        ...(prediction.completionType === 'askClarification'
          ? { clarification: prediction.clarification }
          : {}),
        ...('pinSignals' in scenario
          ? { failureSignals: prediction.failureSignals ?? [] }
          : {}),
      },
    } as never);
  }
})();

// Port-only: without clarificationShape the ports' evaluated clarification is
// the askClarification payload as given, as this release carries it (a
// one-time warning names the option); TS's is always structured (above).
for (const [name, step] of [
  ['eval-prediction-clarification-raw', evalSteps.clarify],
  ['eval-prediction-clarification-object-raw', evalSteps.clarifyObject],
] as const) {
  writeFixture(name, {
    kind: 'optimize',
    operation: 'eval',
    program: 'agent',
    description:
      "Port-only: with explicit clarificationShape: 'raw', the evaluated clarification is the askClarification payload as given, as this release carries it.",
    signature: 'question:string -> answer:string',
    options: {
      clarificationShape: 'raw',
      contextFields: [],
      functions: evalPortTools(['search']),
      callable_results: evalCallableResults(['search']),
    },
    runtime_language: 'JavaScript',
    runtime_script: [evalSteps.final, evalSteps.search, step],
    task: { input: { question: 'Find the docs.' } },
    responses: [
      evalCode(evalFinalCode),
      evalCode('search'),
      evalCode(step.expected_code),
    ],
    expected_request_count: 3,
    expected_prediction_subset: { completionType: 'askClarification' },
    expected_prediction_fields: { clarification: step.result.args[0] },
  } as never);
}

// --- agent playbook evolve: the miner sees each run's calls and log -------
// Two failing tasks run the executor's search tool before the final answer,
// and a third scenario answers from the distiller (a direct respond, so the
// executor never runs). The expected miner messages are TS's mineWeakness
// over TS's evaluated predictions of the same runs, clustered by TS: each
// record carries only its own run's action log and function calls, and a
// direct respond's record carries the distiller's log. In a fourth
// scenario every run throws (a task without its required input): TS's
// evaluation harness records the message as record.error, with no
// prediction, so the miner shows "Run threw: <message>".
await (async () => {
  const agentOutDir = join(outRoot, 'ir/conformance/axagent');
  mkdirSync(agentOutDir, { recursive: true });
  const seedPlaybook = {
    version: 1,
    sections: {
      failures_to_avoid: [
        {
          id: 'failures-to-avoid-00001',
          section: 'failures_to_avoid',
          content: 'Check the evidence before answering.',
          helpfulCount: 0,
          harmfulCount: 0,
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
      ],
    },
    updatedAt: '2026-07-15T00:00:00.000Z',
  };
  // The miner's evidence quote must appear in the run's action log excerpt.
  const minerAnswerQuoting = (quote: string) =>
    [
      'Weakness Description: The agent does not verify its final step.',
      'Root Cause: The final step is accepted without a check.',
      'Proposed Guidance: Verify the final step before completing the task.',
      `Evidence Quotes: ["${quote}"]`,
      'Config Recommendations: []',
    ].join('\n');
  const answer = { content: 'Answer: Docs' };
  const scenarios = [
    {
      name: 'agent-playbook-evolve-miner-function-calls',
      quote: 'Answer',
      tools: ['search'] as const,
      tasks: [
        { input: { question: 'Find the docs.' } },
        { input: { question: 'Find the API docs.' } },
      ],
      run: {
        responses: [
          evalCode(evalFinalCode),
          evalCode('search'),
          evalCode(evalFinalCode),
          answer,
        ],
        runtime_script: [evalSteps.final, evalSteps.search, evalSteps.final],
      },
    },
    {
      name: 'agent-playbook-evolve-miner-direct-respond',
      quote: 'Ready',
      tools: [] as const,
      tasks: [{ input: { question: 'Find the docs.' } }],
      run: {
        responses: [evalCode(evalSteps.respond.expected_code), answer],
        runtime_script: [evalSteps.respond],
      },
    },
    {
      name: 'agent-playbook-evolve-miner-run-threw',
      quote: 'is required',
      tools: [] as const,
      tasks: [{ input: {} }, { input: {} }],
      run: { responses: [], runtime_script: [] },
    },
  ];
  for (const scenario of scenarios) {
    const minerAnswer = minerAnswerQuoting(scenario.quote);
    const responses = scenario.tasks.flatMap(() => scenario.run.responses);
    const student = evalStudent(responses);
    const tsAgent = evalAgent(student, scenario.tools);
    const records = [];
    for (const task of scenario.tasks) {
      // As TS's evaluation harness (runAgentEvalBatch) records a run: a
      // thrown run keeps its message as error, with no prediction.
      try {
        const prediction = await tsAgent._forwardForEvaluation(student, task);
        records.push({ task, prediction, score: 0, passed: false });
      } catch (err) {
        records.push({
          task,
          score: 0,
          passed: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    const clusters = clusterFailures(records as never, 0.7, 1);
    const systemPrompts: string[] = [];
    const userMessages: string[] = [];
    const teacherAI = new AxMockAIService<string>({
      name: 'mock',
      features: { functions: false, streaming: false },
      chatResponse: async (req) => {
        for (const message of req.chatPrompt) {
          if (message.role === 'system') systemPrompts.push(message.content);
          if (message.role === 'user') {
            userMessages.push(String(message.content));
          }
        }
        return {
          results: [{ index: 0, content: minerAnswer, finishReason: 'stop' }],
        };
      },
    });
    const weakness = clusters[0]
      ? await mineWeakness({
          ai: teacherAI,
          cluster: clusters[0],
          currentPlaybook: renderPlaybook(
            seedPlaybook as unknown as AxACEPlaybook
          ),
          index: 0,
        })
      : undefined;
    if (!weakness || systemPrompts.length !== 1 || userMessages.length !== 1) {
      throw new Error(`${scenario.name}: the miner did not run`);
    }
    const fixture = legacyCompletionFixture({
      name: scenario.name,
      kind: 'agent_playbook_evolve',
      signature: 'question:string -> answer:string',
      runtime_language: 'JavaScript',
      options: {
        name: 'qa',
        description: 'Answer the question.',
        contextFields: [],
        ...(scenario.tools.length > 0
          ? {
              functions: evalPortTools(scenario.tools),
              callable_results: evalCallableResults(scenario.tools),
            }
          : {}),
      },
      responses,
      runtime_script: scenario.tasks.flatMap(() => scenario.run.runtime_script),
      seed: { playbook: seedPlaybook, artifact: { feedback: [], history: [] } },
      dataset: {
        train: scenario.tasks.map((task) => ({ ...task, score: 0 })),
      },
      teacher_client: {
        model: 'premium-model',
        options: {
          modelInfo: [
            {
              completionTokenCostPer1M: 600,
              isExpensive: true,
              name: 'premium-model',
              promptTokenCostPer1M: 150,
            },
          ],
        },
      },
      cases: [
        {
          name: 'miner-messages',
          options: {
            teacherOptions: { useExpensiveModel: 'yes' },
            verify: true,
            minHeldInGain: 0,
            maxProposals: 1,
            maxMetricCalls: 2 * scenario.tasks.length,
          },
          expected: { outcome_count: 1 },
          expected_teacher_request_count: 1,
          expected_teacher_system_prompts: systemPrompts,
          expected_teacher_user_messages: userMessages,
        },
      ],
      teacher_responses: [{ content: minerAnswer }],
    });
    writeFileSync(
      join(agentOutDir, `${scenario.name}.json`),
      `${JSON.stringify(stable(fixture), null, 2)}\n`
    );
  }
})();

// --- run-end learning over two runs ----------------------------------------
// TS carries a stage's action log into the agent's next run through its
// state (each entry's turn, code, output and tags), so an earlier run's error
// turn still counts in a later run's failure report, but its tool calls do
// not: a later run has no tool_error signal from an earlier run. In each
// scenario run 1 learns from its failure and run 2 is clean. Dedupe is off, so
// a signal that carries into run 2 learns again (two more playbook requests).
// - earlier-error-turn-carried: run 1's executor turn fails at runtime; TS's
//   run 2 learns again from the carried error turn.
// - earlier-tool-error-not-carried: run 1's executor catches a failing tool
//   call (a tool_error signal, no error turn); TS's run 2 learns nothing.
await (async () => {
  const agentOutDir = join(outRoot, 'ir/conformance/axagent');
  mkdirSync(agentOutDir, { recursive: true });
  const caughtFetchCode = 'fetchCaught';
  const caughtOutput = 'fetch failed; using the cached page';
  const lookupCode = 'lookupPolicy()';
  const lookupError = 'lookupPolicy is not defined';
  const stageOf = (system: string) =>
    system.includes('You (`distiller`)')
      ? 'distiller'
      : system.includes('You (`executor`)')
        ? 'executor'
        : system.includes('`Generator answer`') ||
            system.includes('`Question context`')
          ? 'playbook'
          : 'responder';
  const teacher = [
    {
      content: [
        'Reasoning: The executor step failed.',
        'Error Identification: The step raised an error.',
        'Root Cause Analysis: The executor did not check its step.',
        'Correct Approach: Check each step before relying on it.',
        'Key Insight: Check tool results before using them.',
        'Bullet Tags: []',
      ].join('\n'),
    },
    {
      content: [
        'Reasoning: One avoidance rule covers the failure.',
        'Operations: [{"type":"ADD","section":"failures_to_avoid","content":"Check tool results before using them."}]',
      ].join('\n'),
    },
  ];
  const answer = { content: 'Answer: Docs' };
  const scenarios = [
    {
      name: 'agent-forward-runs-earlier-error-turn-carried',
      description:
        "Run 1's executor turn fails at runtime and run 1 learns; run 2 is clean. TS carries the stage's action log into the next run through the agent's state, so run 2's failure report still has run 1's error turn and, with dedupe off, learns again.",
      failingCode: lookupCode,
      failingStep: {
        expected_code: lookupCode,
        result: {
          is_error: true,
          kind: 'error',
          error_category: 'runtime_error',
          error: lookupError,
        },
      },
    },
    {
      name: 'agent-forward-runs-earlier-tool-error-not-carried',
      description:
        "Run 1's executor catches a failing tool call (a tool_error signal and no error turn) and learns; run 2 is clean. An earlier run's tool calls do not carry into a later run's failure report in TS, so run 2 has no failure signals and sends no playbook request.",
      failingCode: caughtFetchCode,
      failingStep: {
        expected_code: caughtFetchCode,
        result: {
          callable: {
            qualified_name: 'tools.fetch',
            args: { url: 'https://example.com' },
          },
          output: caughtOutput,
        },
      },
    },
  ];
  for (const scenario of scenarios) {
    const responses = [
      evalCode(evalFinalCode),
      evalCode(scenario.failingCode),
      evalCode(evalFinalCode),
      answer,
      ...teacher,
      evalCode(evalFinalCode),
      evalCode(evalFinalCode),
      answer,
      // Answers a learning update in run 2, when a signal carries.
      ...teacher,
    ];
    const transcript: string[] = [];
    let turn = 0;
    const student = new AxMockAIService<string>({
      name: 'mock',
      features: { functions: false, streaming: false },
      chatResponse: async (req) => {
        const first = req.chatPrompt[0];
        const system =
          first?.role === 'system' && typeof first.content === 'string'
            ? first.content
            : '';
        transcript.push(`request:${stageOf(system)}`);
        const next = responses[turn++];
        if (!next) throw new Error('runs scenario: responses exhausted');
        return {
          results: [{ index: 0, content: next.content, finishReason: 'stop' }],
        };
      },
    });
    const runtime: AxCodeRuntime = {
      getUsageInstructions: () => '',
      createSession(globals) {
        const g = (globals ?? {}) as Record<string, any>;
        return {
          async execute(code: string) {
            if (code.startsWith(AX_HOST_SNIPPET_MARKER)) return 'host-snippet';
            if (code === caughtFetchCode) {
              try {
                await g.tools.fetch({ url: 'https://example.com' });
              } catch {
                return caughtOutput;
              }
              throw new Error('fetch was expected to fail');
            }
            if (code === lookupCode) throw new Error(lookupError);
            if (code === evalFinalCode) {
              g.final('Answer', { answer: 'Docs' });
              return '';
            }
            throw new Error(`unscripted code: ${code}`);
          },
          async patchGlobals(patch: Record<string, unknown>) {
            const { [AX_INPUTS_PATCH_GLOBAL]: staged, ...rest } = patch;
            Object.assign(g, rest);
            if (staged && typeof staged === 'object') {
              g.inputs = Object.assign(
                (g.inputs as Record<string, unknown>) ?? {},
                staged
              );
            }
          },
          inspectGlobals() {
            return JSON.stringify({ entries: [] });
          },
          snapshotGlobals() {
            return { version: 1, entries: [], bindings: {} };
          },
          close() {},
        };
      },
    };
    const observerCalls: Record<string, unknown>[] = [];
    const ag = agent('question:string -> answer:string', {
      ai: student,
      contextFields: [],
      runtime,
      functions: evalTsTools(['fetch']),
      playbook: {
        learn: { dedupe: false },
        onUpdate: (result: { status: string }) => {
          transcript.push('playbook_update');
          observerCalls.push({
            callback: 'playbook_update',
            payload: { status: result.status },
          });
        },
      },
    } as never) as unknown as {
      forward: (
        ai: unknown,
        input: unknown
      ) => Promise<Record<string, unknown>>;
    };
    const input = { question: 'Find the docs.' };
    const outputs: Record<string, unknown>[] = [];
    for (let run = 0; run < 2; run++) {
      outputs.push(await ag.forward(student, input));
      // Fire-and-forget observers settle before the next run.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const fixture = legacyCompletionFixture({
      name: scenario.name,
      kind: 'agent_forward',
      description: scenario.description,
      signature: 'question:string -> answer:string',
      options: {
        contextFields: [],
        functions: evalPortTools(['fetch']),
        callable_results: evalCallableResults(['fetch']),
        playbook: { learn: { dedupe: false } },
        runtime: { language: 'JavaScript' },
      },
      observers: ['playbook_update'],
      features: {
        functions: false,
        streaming: false,
        structured_outputs: false,
      },
      runtime_script: [
        evalSteps.final,
        scenario.failingStep,
        evalSteps.final,
        evalSteps.final,
        evalSteps.final,
      ],
      responses,
      forward_runs: [{ input }, { input }],
      expected_output: outputs,
      expected_request_count: turn,
      expected_transcript: transcript,
      expected_observer_calls: observerCalls,
    });
    writeFileSync(
      join(agentOutDir, `${scenario.name}.json`),
      `${JSON.stringify(stable(fixture), null, 2)}\n`
    );
  }
})();

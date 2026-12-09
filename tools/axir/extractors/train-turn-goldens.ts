// TS-golden turn record fixtures for AxGen and AxFlow (#973). Each case runs
// the TypeScript reference with a scripted model and pins what a trainer
// sees: the stage identity on every model call, the turn records handed to
// onTurnRecord, and the AxGen reply contract.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { AxMockAIService } from '../../../src/ax/ai/mock/api.js';
import type { AxAIServiceOptions } from '../../../src/ax/ai/types.js';
import { AxGen } from '../../../src/ax/dsp/generate.js';
import type { AxTurnRecord } from '../../../src/ax/dsp/modelCallRecorder.js';
import { flow } from '../../../src/ax/flow/flow.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonMap = { [key: string]: Json };

const root = process.env.AXIR_CONFORMANCE_OUT_ROOT ?? process.cwd();

const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

function stable(value: unknown, parentKey = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => stable(item, parentKey));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const ordered = ['input', 'expected_output'].includes(parentKey)
      ? entries
      : entries.sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(
      ordered.map(([key, item]) => [key, stable(item, key)])
    );
  }
  return value;
}

function writeFixture(dir: string, name: string, fixture: JsonMap): void {
  const out = join(root, 'ir', 'conformance', dir);
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, `${name}.json`),
    `${JSON.stringify(
      stable({
        name,
        source: {
          tsDerived: true,
          extractor: 'tools/axir/extractors/train-turn-goldens.ts',
          reference: [
            'src/ax/dsp/generate.ts',
            'src/ax/dsp/modelCallRecorder.ts',
            'src/ax/flow/executor.ts',
          ],
        },
        ...fixture,
      }),
      null,
      2
    )}\n`
  );
}

const features = { functions: false, streaming: false };

/** A scripted model: replies in order and keeps each call's stage identity. */
function scripted(replies: string[], streaming = false) {
  const queue = [...replies];
  const identities: Json[] = [];
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming },
    chatResponse: async (_req, options?: Readonly<AxAIServiceOptions>) => {
      identities.push(clone((options?.stageIdentity ?? null) as Json));
      const content = queue.shift();
      if (content === undefined) throw new Error('scripted model ran out');
      return { results: [{ index: 0, content, finishReason: 'stop' }] };
    },
  });
  return { ai, identities };
}

function recorder(failure?: string) {
  const records: JsonMap[] = [];
  const onTurnRecord = (record: Readonly<AxTurnRecord>) => {
    if (failure !== undefined) throw new Error(failure);
    records.push(clone(record) as unknown as JsonMap);
  };
  return { records, onTurnRecord };
}

const responses = (replies: string[]) =>
  replies.map((content) => ({ content }));

async function genCases(): Promise<void> {
  const signature = 'question:string -> answer:number';
  const input = { question: 'What is 1 + 1?' };

  // A refused reply (not a number), the correction Ax sends back, and the
  // accepted retry: two records, both for the default "gen" stage.
  for (const streaming of [false, true]) {
    const replies = ['Answer: two', 'Answer: 2'];
    const { ai, identities } = scripted(replies);
    const gen = new AxGen<{ question: string }, { answer: number }>(signature);
    const { records, onTurnRecord } = recorder();
    const options = { usageContext: { runId: 'run-1' }, onTurnRecord };
    let output: unknown;
    const deltas: Json[] = [];
    if (streaming) {
      for await (const delta of gen.streamingForward(ai, input, options)) {
        deltas.push(clone(delta) as unknown as Json);
      }
      output = { answer: 2 };
    } else {
      output = await gen.forward(ai, input, options);
    }
    if (records.length !== 2) {
      throw new Error(`gen turn records: expected 2, got ${records.length}`);
    }
    const kind = streaming ? 'streaming_forward' : 'forward';
    writeFixture('axgen', `gen-${kind.replace('_', '-')}-turn-records`, {
      kind,
      signature,
      input,
      features,
      forward_options: { usageContext: { runId: 'run-1' } },
      responses: responses(replies),
      expected_output: output as Json,
      expected_request_count: 2,
      expected_chat_stage_identities: identities,
      expected_turn_records: records,
      expected_reply_contract: clone(gen.getReplyContract()) as Json,
      ...(streaming ? { expected_deltas: deltas } : {}),
    });
  }

  // A stage set on the AxGen reports its identity on every call, with no
  // turn records asked for.
  {
    const replies = ['Answer: 2'];
    const { ai, identities } = scripted(replies);
    const gen = new AxGen<{ question: string }, { answer: number }>(signature, {
      stage: 'classify',
    });
    const output = await gen.forward(ai, input);
    writeFixture('axgen', 'gen-forward-stage-option', {
      kind: 'forward',
      signature,
      input,
      features,
      options: { stage: 'classify' },
      responses: responses(replies),
      expected_output: output as Json,
      expected_request_count: 1,
      expected_chat_stage_identities: identities,
    });
  }

  // An error onTurnRecord throws ends the run with that error.
  {
    const replies = ['Answer: 2'];
    const { ai } = scripted(replies);
    const gen = new AxGen<{ question: string }, { answer: number }>(signature);
    const { onTurnRecord } = recorder('trainer is gone');
    let error = '';
    try {
      await gen.forward(ai, input, { onTurnRecord });
    } catch (err) {
      error = (err as Error).message;
    }
    if (!error.includes('trainer is gone')) {
      throw new Error(`gen turn record error: TS ended with ${error}`);
    }
    writeFixture('axgen', 'gen-forward-turn-record-error', {
      kind: 'forward',
      signature,
      input,
      features,
      responses: responses(replies),
      turn_record_error: 'trainer is gone',
      expected_error_contains: 'trainer is gone',
      expected_request_count: 1,
    });
  }
}

async function flowCases(): Promise<void> {
  // classify runs once and draft runs twice: every node's model calls carry
  // the node as their stage and the node's run count as the turn.
  const replies = [
    'Label: billing',
    'Draft Text: first draft',
    'Draft Text: second draft',
  ];
  const { ai, identities } = scripted(replies);
  const { records, onTurnRecord } = recorder();
  const wf = flow<{ question: string; count: number }>()
    .node('classify', 'question:string -> label:string')
    .node('draft', 'question:string -> draftText:string')
    .execute('classify', (state) => ({ question: state.question }))
    .while((state) => (state.count ?? 0) < 2)
    .execute('draft', (state) => ({ question: state.question }))
    .map((state) => ({ ...state, count: (state.count ?? 0) + 1 }))
    .endWhile();
  await wf.forward(ai, { question: 'Why was I charged twice?', count: 0 }, {
    usageContext: { runId: 'run-2' },
    onTurnRecord,
  } as any);
  if (records.length !== 3) {
    throw new Error(`flow turn records: expected 3, got ${records.length}`);
  }
  writeFixture('axflow', 'flow-node-turn-records', {
    kind: 'flow',
    program_id: 'support.flow',
    input: { question: 'Why was I charged twice?', count: 0 },
    steps: [
      {
        kind: 'execute',
        name: 'classify',
        signature: 'question:string -> label:string',
      },
      {
        kind: 'while',
        name: 'draftLoop',
        condition: { op: 'lt', field: 'count', value: 2 },
        options: { maxIterations: 100 },
        steps: [
          {
            kind: 'execute',
            name: 'draft',
            signature: 'question:string -> draftText:string',
          },
          {
            kind: 'map',
            name: 'countDrafts',
            mapper: { op: 'increment', field: 'count' },
          },
        ],
      },
    ],
    forward_options: { usageContext: { runId: 'run-2' } },
    responses: responses(replies),
    expected_request_count: 3,
    expected_chat_stage_identities: identities,
    expected_turn_records: records,
  });
}

await genCases();
await flowCases();

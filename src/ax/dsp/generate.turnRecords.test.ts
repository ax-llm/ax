import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import type {
  AxAIServiceOptions,
  AxChatResponse,
  AxStageIdentity,
} from '../ai/types.js';
import { flow } from '../flow/flow.js';
import { AxGen } from './generate.js';
import type { AxTurnRecord } from './modelCallRecorder.js';

const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };

const reply = (content: string): AxChatResponse => ({
  results: [{ index: 0, content, finishReason: 'stop' }],
  modelUsage: { ai: 'mock', model: 'mock', tokens: usage },
});

/** A scripted model that remembers the stage identity of every call. */
function scripted(answer: (prompt: string, call: number) => string) {
  const identities: (AxStageIdentity | undefined)[] = [];
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async (req, options?: Readonly<AxAIServiceOptions>) => {
      identities.push(options?.stageIdentity);
      return reply(
        answer(JSON.stringify(req.chatPrompt), identities.length - 1)
      );
    },
  });
  return { ai, identities };
}

describe('AxGen turn records', () => {
  for (const streaming of [false, true]) {
    it(`records each call, a refused reply with its correction (${streaming ? 'streaming' : 'forward'})`, async () => {
      // The first answer is not a number, so Ax refuses it and asks again.
      const { ai, identities } = scripted((_, call) =>
        call === 0 ? 'Answer: two' : 'Answer: 2'
      );
      const gen = new AxGen<{ question: string }, { answer: number }>(
        'question:string -> answer:number'
      );
      const records: AxTurnRecord[] = [];
      const options = {
        usageContext: { runId: 'run-1' },
        onTurnRecord: async (record: Readonly<AxTurnRecord>) => {
          records.push(record as AxTurnRecord);
        },
      };
      if (streaming) {
        for await (const _ of gen.streamingForward(
          ai,
          { question: 'What is 1 + 1?' },
          options
        )) {
          // drain
        }
      } else {
        await gen.forward(ai, { question: 'What is 1 + 1?' }, options);
      }

      const identity = {
        agentId: 'root',
        stage: 'gen',
        componentId: 'gen.gen',
        turn: 0,
        runId: 'run-1',
      };
      expect(identities).toEqual([identity, identity]);
      expect(
        records.map((r) => [r.identity, r.reply, r.accepted, !!r.correction])
      ).toEqual([
        [identity, 'Answer: two', false, true],
        [identity, 'Answer: 2', true, false],
      ]);
      expect(records[1]!.outputContract).toBe('text');
      expect(records[1]!.usage).toEqual(usage);
    });
  }

  it('reports its stage when one is set, even without recording', async () => {
    const { ai, identities } = scripted(() => 'Answer: 2');
    const gen = new AxGen('question:string -> answer:number', {
      stage: 'classify',
    });
    await gen.forward(ai, { question: 'What is 1 + 1?' });
    expect(identities).toEqual([
      {
        agentId: 'root',
        stage: 'classify',
        componentId: 'gen.classify',
        turn: 0,
      },
    ]);
  });

  it('reports nothing when it is not recording and has no stage', async () => {
    const { ai, identities } = scripted(() => 'Answer: 2');
    await new AxGen('question:string -> answer:number').forward(ai, {
      question: 'What is 1 + 1?',
    });
    expect(identities).toEqual([undefined]);
  });

  it('ends the run with an error the callback throws', async () => {
    const { ai } = scripted(() => 'Answer: 2');
    const gen = new AxGen('question:string -> answer:number');
    await expect(
      gen.forward(
        ai,
        { question: 'What is 1 + 1?' },
        {
          onTurnRecord: () => {
            throw new Error('trainer is gone');
          },
        }
      )
    ).rejects.toThrow('trainer is gone');
  });

  it('has a reply contract: its output fields', () => {
    const gen = new AxGen(
      'question:string -> answer:number, reason?:string "Why"'
    );
    expect(gen.getReplyContract()).toEqual({
      outputFields: [
        { name: 'answer', title: 'Answer', isOptional: false },
        { name: 'reason', title: 'Reason', isOptional: true },
      ],
    });
  });
});

describe('AxFlow turn records', () => {
  it('labels each node call with the node, counting a looped node’s turns', async () => {
    const { ai, identities } = scripted((prompt) =>
      prompt.includes('Draft Text') ? 'Draft Text: two' : 'Label: math'
    );
    const wf = flow<{ question: string }, { draftText: string }>({
      autoParallel: false,
    })
      .node('classify', 'question:string -> label:string')
      .node('draft', 'question:string, label:string -> draftText:string')
      .map((state) => ({ ...state, rounds: 0 }))
      .execute('classify', (state) => ({ question: state.question }))
      .while((state) => state.rounds < 2)
      .execute('draft', (state) => ({
        question: state.question,
        label: state.classifyResult.label,
      }))
      .map((state) => ({ ...state, rounds: state.rounds + 1 }))
      .endWhile()
      .returns((state) => ({ draftText: state.draftResult.draftText }));

    const records: AxTurnRecord[] = [];
    await wf.forward(
      ai,
      { question: 'What is 1 + 1?' },
      {
        usageContext: { runId: 'run-2' },
        onTurnRecord: (record) => {
          records.push(record as AxTurnRecord);
        },
      }
    );

    const node = (stage: string, turn: number) => ({
      agentId: 'root',
      stage,
      componentId: `flow.node.${stage}`,
      turn,
      runId: 'run-2',
    });
    expect(identities).toEqual([
      node('classify', 0),
      node('draft', 0),
      node('draft', 1),
    ]);
    expect(records.map((r) => [r.identity, r.reply, r.accepted])).toEqual([
      [node('classify', 0), 'Label: math', true],
      [node('draft', 0), 'Draft Text: two', true],
      [node('draft', 1), 'Draft Text: two', true],
    ]);
    expect(wf.getNodeNames()).toEqual(['classify', 'draft']);
    expect(wf.getReplyContract('draft')).toEqual({
      outputFields: [
        { name: 'draftText', title: 'Draft Text', isOptional: false },
      ],
    });
  });

  it('labels node calls without recording too', async () => {
    const { ai, identities } = scripted(() => 'Label: math');
    const wf = flow<{ question: string }, { label: string }>()
      .node('classify', 'question:string -> label:string')
      .execute('classify', (state) => ({ question: state.question }))
      .returns((state) => ({ label: state.classifyResult.label }));
    await wf.forward(ai, { question: 'What is 1 + 1?' });
    expect(identities.map((identity) => identity?.stage)).toEqual(['classify']);
  });
});

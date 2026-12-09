import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import type { AxChatResponse } from '../ai/types.js';
import type { AxTurnRecord } from '../dsp/modelCallRecorder.js';
import { AxAgent, agent } from './index.js';

const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };

function reply(content: string): AxChatResponse {
  return {
    results: [{ index: 0, content, finishReason: 'stop' }],
    modelUsage: { ai: 'mock', model: 'mock', tokens: usage },
  };
}

const executorReplies = [
  // Two fenced blocks: parsed, but the agent will not run it.
  '```js\nconsole.log(1 + 1)\n```\n```js\nconsole.log(2)\n```',
  'Javascript Code: console.log(1 + 1)',
  'Javascript Code: await final("Report the value", { value: 2 })',
];
// The first answer is not a number, so Ax refuses it and asks again.
const responderReplies = ['Answer: two', 'Answer: 2'];

/** Runs the three-stage agent with a scripted model, recording its turns. */
async function runAgent(streaming = false) {
  const records: AxTurnRecord[] = [];
  const sent: unknown[] = [];
  let executorCalls = 0;
  let responderCalls = 0;
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      sent.push(JSON.parse(JSON.stringify(chatPrompt)));
      const system = String(chatPrompt[0]?.content ?? '');
      if (system.includes('You (`distiller`)')) {
        return reply('Javascript Code: await final("Report the value", {})');
      }
      if (system.includes('You (`executor`)')) {
        return reply(executorReplies[executorCalls++] ?? '');
      }
      return reply(responderReplies[responderCalls++] ?? '');
    },
  });
  const program = agent('task:string -> answer:number', {
    functionDiscovery: false,
    directResponse: 'off',
    maxTurns: 5,
  });
  const options = {
    usageContext: { runId: 'run-1' },
    onTurnRecord: async (record: Readonly<AxTurnRecord>) => {
      records.push(record as AxTurnRecord);
    },
  };
  if (streaming) {
    for await (const _ of program.streamingForward(
      ai,
      { task: 'Add one and one.' },
      options
    )) {
      // drain
    }
  } else {
    await program.forward(ai, { task: 'Add one and one.' }, options);
  }
  return { records, sent, program };
}

describe('turn records', () => {
  for (const streaming of [false, true]) {
    it(`records every model call in order (${streaming ? 'streaming' : 'forward'})`, async () => {
      const { records, sent } = await runAgent(streaming);

      // One record per model call, holding exactly the prompt the model was
      // shown: Ax's own finishReason bookkeeping on a remembered assistant
      // message is left out, as no provider sends it.
      const shown = (sent as { role: string; finishReason?: string }[][]).map(
        (prompt) =>
          prompt.map(({ finishReason: _finishReason, ...message }) => message)
      );
      expect(records.map((record) => record.messages)).toEqual(shown);
      expect(JSON.stringify(sent)).toContain('finishReason');
      expect(
        records.map(({ identity }) => [identity.stage, identity.turn])
      ).toEqual([
        ['distiller', 0],
        ['executor', 0],
        ['executor', 1],
        ['executor', 2],
        ['responder', 0],
        ['responder', 0],
      ]);
      for (const record of records) {
        expect(record.identity.runId).toBe('run-1');
        expect(record.usage).toEqual(usage);
      }
      expect(records.map((record) => record.reply)).toEqual([
        'Javascript Code: await final("Report the value", {})',
        ...executorReplies,
        ...responderReplies,
      ]);
      expect(records.map((record) => record.accepted)).toEqual([
        true,
        false,
        true,
        true,
        false,
        true,
      ]);

      const [distiller, refusedTurn, loggedTurn, finalTurn, wrong, right] =
        records;
      expect(distiller!.execution).toEqual({
        code: 'await final("Report the value", {})',
        output: '(no output)',
        isError: false,
      });
      // Refused by the agent: nothing ran, and the correction says why.
      expect(refusedTurn!.execution).toBeUndefined();
      expect(refusedTurn!.correction).toContain(
        'must contain at most one fenced code block'
      );
      expect(loggedTurn!.execution).toEqual({
        code: 'console.log(1 + 1)',
        output: '2',
        isError: false,
      });
      expect(finalTurn!.execution?.code).toBe(
        'await final("Report the value", { value: 2 })'
      );
      // Refused by the parser: the correction is what the retry was sent.
      expect(wrong!.correction).toBeTruthy();
      const retryPrompt = JSON.stringify(right!.messages);
      expect(retryPrompt).toContain(
        JSON.stringify(wrong!.correction).slice(1, 40)
      );
      expect(right!.correction).toBeUndefined();
      expect(right!.execution).toBeUndefined();

      expect(records.map((record) => record.outputContract)).toEqual([
        'json_schema',
        'json_schema',
        'json_schema',
        'json_schema',
        'text',
        'text',
      ]);
    });
  }

  it('says what an executor reply must carry', async () => {
    const { program } = await runAgent();
    expect(program.getReplyContract()).toEqual({
      language: 'JavaScript',
      codeFieldName: 'javascriptCode',
      codeFieldTitle: 'Javascript Code',
      outputFields: [
        {
          name: 'javascriptCode',
          title: 'Javascript Code',
          isOptional: false,
        },
      ],
    });
    expect(program.getReplyContract('distiller').codeFieldName).toBe(
      'javascriptCode'
    );
  });

  it('records the last refused call of a failed run, with no correction', async () => {
    const records: AxTurnRecord[] = [];
    const ai = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        const system = String(chatPrompt[0]?.content ?? '');
        if (
          system.includes('You (`distiller`)') ||
          system.includes('You (`executor`)')
        ) {
          return reply('Javascript Code: await final("Report the value", {})');
        }
        return reply('Answer: two');
      },
    });
    const program = agent('task:string -> answer:number', {
      functionDiscovery: false,
      directResponse: 'off',
    });
    await expect(
      program.forward(
        ai,
        { task: 'x' },
        {
          maxRetries: 1,
          onTurnRecord: (record) => {
            records.push(record as AxTurnRecord);
          },
        }
      )
    ).rejects.toThrow();
    const responder = records.filter(
      (record) => record.identity.stage === 'responder'
    );
    expect(responder.map((record) => record.accepted)).toEqual([false, false]);
    // The first refusal's correction was sent with the retry; the last one's
    // never was.
    expect(responder[0]!.correction).toBeTruthy();
    expect(responder[1]!.correction).toBeUndefined();
  });

  it('gives a reply contract without an agent', () => {
    const config = {
      runtime: {
        language: 'Python',
        getUsageInstructions: () => 'Write Python.',
        createSession: () => {
          throw new Error('no code runs here');
        },
      },
      directResponse: 'off' as const,
    };
    const signature = 'task:string -> answer:number';
    for (const stage of ['executor', 'distiller'] as const) {
      const contract = AxAgent.replyContractFor(signature, config, stage);
      expect(contract).toEqual(
        agent(signature, config).getReplyContract(stage)
      );
      expect(contract.codeFieldName).toBe('pythonCode');
    }
    expect(AxAgent.replyContractFor(signature).language).toBe('JavaScript');
  });

  it('ends the run when onTurnRecord throws', async () => {
    const ai = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async () =>
        reply('Javascript Code: await final("Report the value", {})'),
    });
    const program = agent('task:string -> answer:number', {
      functionDiscovery: false,
      directResponse: 'off',
    });
    await expect(
      program.forward(
        ai,
        { task: 'x' },
        {
          onTurnRecord: () => {
            throw new Error('trainer gone');
          },
        }
      )
    ).rejects.toThrow('trainer gone');
  });
});

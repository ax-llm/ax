import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import type { AxChatResponse } from '../ai/types.js';
import {
  CUT_OFF_REPLY_NOTE,
  forwardWithCutOffRetry,
  isCutOffReplyError,
  MAX_CUT_OFF_REPLY_RETRIES,
  streamWithCutOffRetry,
} from './agentInternal/cutOffReply.js';
import { agent } from './index.js';

type ExecutorReply = Pick<
  AxChatResponse['results'][number],
  'content' | 'finishReason' | 'functionCalls'
>;

/** Runs the three-stage agent against a scripted executor. */
async function runAgent(
  executorReply: (call: number, prompt: string) => ExecutorReply
) {
  let executorCalls = 0;
  const executorPrompts: string[] = [];
  const executorChats: string[] = [];
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }): Promise<AxChatResponse> => {
      const system = String(chatPrompt[0]?.content ?? '');
      const prompt = String(chatPrompt[1]?.content ?? '');
      if (system.includes('You (`distiller`)')) {
        return {
          results: [
            {
              index: 0,
              content:
                'Javascript Code: await final("Complete the task using current evidence", {})',
              finishReason: 'stop',
            },
          ],
        };
      }
      if (system.includes('You (`executor`)')) {
        executorCalls++;
        executorPrompts.push(prompt);
        executorChats.push(JSON.stringify(chatPrompt.slice(1)));
        return {
          results: [{ index: 0, ...executorReply(executorCalls, prompt) }],
        };
      }
      return {
        results: [{ index: 0, content: 'Answer: done', finishReason: 'stop' }],
      };
    },
  });
  const outcome = await agent('task:string -> answer:string', {
    functionDiscovery: false,
    directResponse: 'off',
    maxTurns: 5,
  })
    .forward(ai, { task: 'Complete the requested work.' })
    .then(
      (output) => ({ answer: output.answer, error: undefined }),
      (error: unknown) => ({ answer: undefined, error: error as Error })
    );
  return { ...outcome, executorCalls, executorPrompts, executorChats };
}

const cutOff: ExecutorReply = { content: '', finishReason: 'length' };
const finish: ExecutorReply = {
  content: `Javascript Code: await final('Report the result', { value: 42 });`,
  finishReason: 'stop',
};

describe('actor turn recovery from a cut-off model reply', () => {
  it('asks again unchanged after one cut-off reply and completes', async () => {
    const run = await runAgent((call) => (call === 1 ? cutOff : finish));
    expect(run.answer).toBe('done');
    expect(run.executorCalls).toBe(2);
    expect(run.executorPrompts[1]).toBe(run.executorPrompts[0]);
    expect(run.executorPrompts[1]).not.toContain(CUT_OFF_REPLY_NOTE);
  });

  it('adds a note from the second retry on', async () => {
    const run = await runAgent((call) => (call <= 2 ? cutOff : finish));
    expect(run.answer).toBe('done');
    expect(run.executorCalls).toBe(3);
    expect(run.executorPrompts[1]).not.toContain(CUT_OFF_REPLY_NOTE);
    expect(run.executorPrompts[2]).toContain(CUT_OFF_REPLY_NOTE);
  });

  it('surfaces the original failure when every retry is cut off', async () => {
    const run = await runAgent(() => cutOff);
    expect(run.answer).toBeUndefined();
    expect(run.error?.message).toContain(
      'Max tokens reached before completion'
    );
    expect(run.executorCalls).toBe(1 + MAX_CUT_OFF_REPLY_RETRIES);
  });

  it('asks again unchanged when a cut-off reply has content that does not parse', async () => {
    // The model was cut off right after the field label: the content is not
    // empty, but it is not a usable step either. It is retried as cut off,
    // not corrected as a missing field.
    const labelOnly: ExecutorReply = {
      content: 'Javascript Code:',
      finishReason: 'length',
    };
    const run = await runAgent((call) => (call === 1 ? labelOnly : finish));
    expect(run.answer).toBe('done');
    expect(run.executorCalls).toBe(2);
    expect(run.executorChats[1]).toBe(run.executorChats[0]);
    expect(run.executorChats[1]).not.toContain('Required field is missing');
  });

  it('does not spend an extra call when the reply is usable', async () => {
    const run = await runAgent(() => finish);
    expect(run.answer).toBe('done');
    expect(run.executorCalls).toBe(1);
  });
});

describe('forwardWithCutOffRetry', () => {
  const truncated = () =>
    new Error('Generate failed: Max tokens reached before completion', {
      cause: new Error('Max tokens reached before completion\nContent: '),
    });

  it('recognizes truncated replies through the cause chain', () => {
    expect(isCutOffReplyError(truncated())).toBe(true);
    expect(
      isCutOffReplyError(
        new Error('Generate failed', {
          cause: new Error(
            'Invalid function arguments: {"javascriptCode": "co'
          ),
        })
      )
    ).toBe(true);
    expect(isCutOffReplyError(new Error('HTTP 429 - rate limited'))).toBe(
      false
    );
    expect(isCutOffReplyError(undefined)).toBe(false);
  });

  it('retries a truncated tool-call payload', async () => {
    const logs: string[] = [];
    const result = await forwardWithCutOffRetry(async (log) => {
      logs.push(log);
      if (logs.length === 1)
        throw new Error('Invalid function arguments: {"javascriptCode": "co');
      return 'ok';
    }, 'log');
    expect(result).toBe('ok');
    expect(logs).toEqual(['log', 'log']);
  });

  it('rethrows other failures without retrying', async () => {
    let calls = 0;
    await expect(
      forwardWithCutOffRetry(async () => {
        calls++;
        throw new Error('HTTP 500 - upstream unavailable');
      }, 'log')
    ).rejects.toThrow('HTTP 500');
    expect(calls).toBe(1);
  });

  it('stops after the retry limit', async () => {
    const logs: string[] = [];
    await expect(
      forwardWithCutOffRetry(async (log) => {
        logs.push(log);
        throw truncated();
      }, 'log')
    ).rejects.toThrow('Max tokens reached before completion');
    expect(logs).toEqual([
      'log',
      'log',
      `log\n\n${CUT_OFF_REPLY_NOTE}`,
      `log\n\n${CUT_OFF_REPLY_NOTE}`,
    ]);
  });
});

type ResponderChunk = { content: string; finishReason?: 'stop' | 'length' };

/**
 * Runs the three-stage agent with scripted actor stages and a responder whose
 * reply for each call is a list of chunks. A non-streaming run joins them into
 * one reply.
 */
async function runResponder(
  responderReply: (call: number) => ResponderChunk[],
  stream: boolean
) {
  let responderCalls = 0;
  const responderPrompts: string[] = [];
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: stream },
    chatResponse: async ({ chatPrompt }) => {
      const system = String(chatPrompt[0]?.content ?? '');
      const reply = (content: string): AxChatResponse => ({
        results: [{ index: 0, content, finishReason: 'stop' }],
      });
      if (system.includes('You (`distiller`)')) {
        return reply(
          'Javascript Code: await final("Complete the task using current evidence", {})'
        );
      }
      if (system.includes('You (`executor`)')) {
        return reply(
          `Javascript Code: await final('Report the result', { value: 42 });`
        );
      }
      responderCalls++;
      responderPrompts.push(JSON.stringify(chatPrompt));
      const chunks = responderReply(responderCalls);
      if (!stream) {
        return {
          results: [
            {
              index: 0,
              content: chunks.map((c) => c.content).join(''),
              finishReason: chunks.at(-1)?.finishReason ?? 'stop',
            },
          ],
        } as AxChatResponse;
      }
      const queue = [...chunks];
      return new ReadableStream<AxChatResponse>({
        pull(controller) {
          const chunk = queue.shift();
          if (!chunk) {
            controller.close();
            return;
          }
          controller.enqueue({
            results: [
              {
                index: 0,
                content: chunk.content,
                ...(chunk.finishReason
                  ? { finishReason: chunk.finishReason }
                  : {}),
              },
            ],
          } as AxChatResponse);
        },
      });
    },
  });
  const ag = agent('task:string -> answer:string', {
    functionDiscovery: false,
    directResponse: 'off',
    maxTurns: 5,
  });
  const values = { task: 'Complete the requested work.' };
  const deltas: { version: number; delta: Record<string, unknown> }[] = [];
  let answer: string | undefined;
  let error: Error | undefined;
  try {
    if (stream) {
      for await (const delta of ag.streamingForward(ai, values)) {
        deltas.push(delta as any);
      }
    } else {
      answer = (await ag.forward(ai, values)).answer;
    }
  } catch (err) {
    error = err as Error;
  }
  return { answer, error, deltas, responderCalls, responderPrompts };
}

/** What a consumer that drops older versions ends up with. */
function streamedAnswer(
  deltas: readonly { version: number; delta: Record<string, unknown> }[]
) {
  let version = -1;
  let answer = '';
  for (const { version: v, delta } of deltas) {
    if (v !== version) {
      expect(v).toBeGreaterThan(version);
      version = v;
      answer = '';
    }
    if (typeof delta.answer === 'string') answer += delta.answer;
  }
  return answer;
}

const cutOffAnswer: ResponderChunk[] = [
  { content: 'Answer: The report shows ' },
  { content: 'a value of', finishReason: 'length' },
];
const fullAnswer: ResponderChunk[] = [
  { content: 'Answer: The value ' },
  { content: 'is 42.', finishReason: 'stop' },
];

describe('responder recovery from a cut-off model reply', () => {
  it('asks again unchanged after one cut-off reply and completes', async () => {
    const run = await runResponder(
      (call) => (call === 1 ? cutOffAnswer : fullAnswer),
      false
    );
    expect(run.error).toBeUndefined();
    expect(run.answer).toBe('The value is 42.');
    expect(run.responderCalls).toBe(2);
    expect(run.responderPrompts[1]).toBe(run.responderPrompts[0]);
  });

  it('surfaces the original failure when every reply is cut off', async () => {
    const run = await runResponder(() => cutOffAnswer, false);
    expect(run.answer).toBeUndefined();
    expect(run.error?.message).toContain(
      'Max tokens reached before completion'
    );
    expect(run.responderCalls).toBe(1 + MAX_CUT_OFF_REPLY_RETRIES);
  });

  it('does not spend an extra call when the reply is usable', async () => {
    const run = await runResponder(() => fullAnswer, false);
    expect(run.answer).toBe('The value is 42.');
    expect(run.responderCalls).toBe(1);
  });

  it('replaces a streamed partial answer with the retried one', async () => {
    const run = await runResponder(
      (call) => (call === 1 ? cutOffAnswer : fullAnswer),
      true
    );
    expect(run.error).toBeUndefined();
    expect(run.responderCalls).toBe(2);
    // The cut-off reply did stream part of its answer before failing.
    expect(
      run.deltas.some(
        (d) =>
          typeof d.delta.answer === 'string' &&
          d.delta.answer.includes('The report shows')
      )
    ).toBe(true);
    expect(streamedAnswer(run.deltas)).toBe('The value is 42.');
  });
});

describe('streamWithCutOffRetry', () => {
  const truncated = () =>
    new Error('Generate failed: Max tokens reached before completion');

  it('continues the version numbers after a cut-off attempt', async () => {
    const out: { version: number; text: string }[] = [];
    for await (const delta of streamWithCutOffRetry(async function* (attempt) {
      if (attempt === 0) {
        yield { version: 0, text: 'par' };
        yield { version: 1, text: 'partial' };
        throw truncated();
      }
      yield { version: 0, text: 'full' };
    })) {
      out.push(delta);
    }
    expect(out).toEqual([
      { version: 0, text: 'par' },
      { version: 1, text: 'partial' },
      { version: 2, text: 'full' },
    ]);
  });

  it('rethrows other failures without retrying', async () => {
    let attempts = 0;
    const consume = async () => {
      for await (const _ of streamWithCutOffRetry(async function* () {
        attempts++;
        yield { version: 0 };
        throw new Error('HTTP 500 - upstream unavailable');
      })) {
        // drain
      }
    };
    await expect(consume()).rejects.toThrow('HTTP 500');
    expect(attempts).toBe(1);
  });
});

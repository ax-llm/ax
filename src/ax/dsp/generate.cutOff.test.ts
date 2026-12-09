import { describe, expect, it } from 'vitest';

import { AxMockAIService } from '../ai/mock/api.js';
import type { AxChatRequest, AxChatResponse } from '../ai/types.js';
import { ax } from './template.js';

type Reply = Pick<
  AxChatResponse['results'][number],
  'content' | 'finishReason'
>;

// Each reply is one non-streaming chat call; every call's prompt is recorded.
const scriptedAI = (replies: Reply[]) => {
  const prompts: AxChatRequest['chatPrompt'][] = [];
  const ai = new AxMockAIService<string>({
    name: 'mock',
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      prompts.push(structuredClone(req.chatPrompt));
      const reply = replies[prompts.length - 1];
      if (!reply) throw new Error('scripted client exhausted');
      return { results: [{ index: 0, ...reply }] };
    },
  });
  return { ai, prompts };
};

const run = async (signature: string, replies: Reply[]) => {
  const { ai, prompts } = scriptedAI(replies);
  const outcome = await ax(signature)
    .forward(ai, { question: 'What is the answer?' })
    .then(
      (output) => ({ output, error: undefined }),
      (error: unknown) => ({ output: undefined, error: error as Error })
    );
  return { ...outcome, prompts };
};

// Two outputs, so content without field prefixes does not parse.
const SIG = 'question:string -> answer:string, confidence:string';

const MAX_TOKENS = 'Max tokens reached before completion';

/** The full cause chain of an error, joined, to match wrapped messages. */
const messages = (error: Error | undefined): string => {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join('\n');
};

describe('a non-streaming reply cut off at the token limit', () => {
  it('reports content that does not parse as cut off, without a correction', async () => {
    const result = await run(SIG, [
      {
        content: 'Let me think about this step by step. First',
        finishReason: 'length',
      },
      { content: 'Answer: 42\nConfidence: high', finishReason: 'stop' },
    ]);
    expect(result.output).toBeUndefined();
    expect(messages(result.error)).toContain(MAX_TOKENS);
    expect(messages(result.error)).toContain(
      'Content: Let me think about this step by step. First'
    );
    expect(messages(result.error)).not.toContain('Required field');
    expect(result.prompts).toHaveLength(1);
  });

  it('reports truncated structured JSON as cut off, without a correction', async () => {
    const result = await run(
      'question:string -> answer:object{ value:number }, confidence:string',
      [
        { content: '{"answer": {"value": 4', finishReason: 'length' },
        {
          content: '{"answer": {"value": 42}, "confidence": "high"}',
          finishReason: 'stop',
        },
      ]
    );
    expect(result.output).toBeUndefined();
    expect(messages(result.error)).toContain(MAX_TOKENS);
    expect(result.prompts).toHaveLength(1);
  });

  it('still reports content that parses as cut off, after it parses', async () => {
    const result = await run(SIG, [
      { content: 'Answer: 42\nConfidence: high', finishReason: 'length' },
      { content: 'Answer: 43\nConfidence: high', finishReason: 'stop' },
    ]);
    expect(result.output).toBeUndefined();
    expect(messages(result.error)).toContain(
      `${MAX_TOKENS}\nContent: Answer: 42\nConfidence: high`
    );
    expect(result.prompts).toHaveLength(1);
  });

  it('still reports empty content as cut off', async () => {
    const result = await run(SIG, [
      { content: '', finishReason: 'length' },
      { content: 'Answer: 42\nConfidence: high', finishReason: 'stop' },
    ]);
    expect(result.output).toBeUndefined();
    expect(messages(result.error)).toContain(MAX_TOKENS);
    expect(result.prompts).toHaveLength(1);
  });

  it('keeps correcting content that does not parse when it was not cut off', async () => {
    const result = await run(SIG, [
      {
        content: 'Let me think about this step by step.',
        finishReason: 'stop',
      },
      { content: 'Answer: 42\nConfidence: high', finishReason: 'stop' },
    ]);
    expect(result.error).toBeUndefined();
    expect(result.output?.answer).toBe('42');
    expect(result.prompts).toHaveLength(2);
    expect(JSON.stringify(result.prompts[1])).toContain('Answer');
  });
});

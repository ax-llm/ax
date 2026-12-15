// cspell:ignore jev noul
import { describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { ai } from '../ai/wrap.js';
import { axGlobals } from '../dsp/globals.js';
import { agent } from './index.js';

describe('pinned decision responder', () => {
  it.each(['forward', 'streaming', 'evaluation'] as const)(
    'scopes the primary model settings during %s',
    async (mode) => {
      const primary = new AxMockAIService<string>({
        features: { functions: false, streaming: false },
        chatResponse: {
          results: [
            {
              index: 0,
              content:
                'Javascript Code: await respond("Classify", {notice:"Review required"})',
              finishReason: 'stop',
            },
          ],
        },
      });
      const chat = vi.spyOn(primary, 'chat');
      const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) =>
        Response.json({
          model: 'jev-latest',
          answers: { escalate: { type: 'noul', noul: 0.99 } },
          usage: { input_tokens: 12, output_tokens: 1 },
        })
      );
      const decision = ai({
        name: 'typesafe',
        apiKey: 'test',
        options: { fetch },
      });
      const program = agent('task:string -> escalate:boolean', {
        responderOptions: { ai: decision },
      });
      const input = { task: 'Review required' };
      const options = { model: 'primary', modelConfig: { maxTokens: 256 } };
      if (mode === 'forward') {
        expect(await program.forward(primary, input, options)).toEqual({
          escalate: true,
        });
      } else if (mode === 'evaluation') {
        expect(
          (await program._forwardForEvaluation(primary, { input }, options))
            .output
        ).toEqual({ escalate: true });
      } else {
        const output = {};
        for await (const item of program.streamingForward(
          primary,
          input,
          options
        ))
          Object.assign(output, item.delta);
        expect(output).toEqual({ escalate: true });
      }
      expect(chat).toHaveBeenCalledTimes(1);
      expect(chat.mock.calls[0]?.[0]).toMatchObject(options);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
        model: 'jev-latest',
        questions: { escalate: expect.anything() },
      });
    }
  );
});

it.each(['forward', 'streaming', 'evaluation'] as const)(
  'keeps Boolean answers on the primary agent during %s with a global flow decision model',
  async (mode) => {
    const primary = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => ({
        results: [
          {
            index: 0,
            content: String(chatPrompt[0]?.content).includes(
              'You (`distiller`)'
            )
              ? 'Javascript Code: await respond("Classify", {notice:"Review required"})'
              : 'Escalate: true',
            finishReason: 'stop' as const,
          },
        ],
      }),
    });
    const primaryChat = vi.spyOn(primary, 'chat');
    const fetch = vi.fn(async () => {
      throw new Error('Unexpected decision request');
    });
    const previous = axGlobals.decisionModel;
    try {
      axGlobals.decisionModel = ai({
        name: 'typesafe',
        apiKey: 'test',
        options: { fetch },
      });
      const program = agent('task:string -> escalate:boolean', {});
      const input = { task: 'Review required' };
      const output = {};
      if (mode === 'streaming') {
        for await (const chunk of program.streamingForward(primary, input)) {
          Object.assign(output, chunk.delta);
        }
      } else if (mode === 'evaluation') {
        Object.assign(
          output,
          (await program._forwardForEvaluation(primary, { input })).output
        );
      } else {
        Object.assign(output, await program.forward(primary, input));
      }
      expect(output).toEqual({ escalate: true });
      expect(primaryChat).toHaveBeenCalledTimes(2);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      axGlobals.decisionModel = previous;
    }
  }
);

import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../../src/ax/ai/mock/api.js';
import type { AxChatRequest, AxChatResponse } from '../../src/ax/ai/types.js';
import { fn } from '../../src/ax/dsp/sig.js';
import { runEpisode } from './runner.js';
import type { BenchmarkAdapter, BenchmarkBudgets } from './types.js';

const budgets: BenchmarkBudgets = {
  modelRequests: 16,
  toolCalls: 16,
  outputTokens: 1024,
  timeoutMs: 5000,
  settleTimeoutMs: 30,
  evaluationTimeoutMs: 500,
  dialogueTurns: 4,
  concurrency: 1,
  simulatorRequests: 8,
};
const reply = (content: string): AxChatResponse => ({
  results: [{ index: 0, finishReason: 'stop', content }],
  modelUsage: {
    ai: 'offline',
    model: 'fixture',
    tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
  },
});
const call = (id: string, name: string, args: unknown): AxChatResponse => ({
  ...reply(''),
  results: [
    {
      index: 0,
      finishReason: 'function_call',
      functionCalls: [
        {
          id,
          type: 'function',
          function: { name, params: JSON.stringify(args) },
        },
      ],
    },
  ],
});
const base = {
  runId: 'offline-test',
  task: { suite: 'offline', taskId: 'fixture', seed: 12, attempt: 0 },
  model: 'offline',
  simulatorModel: 'offline-user',
  budgets,
};

describe('external benchmark runner', () => {
  it('classifies malformed user-simulator output separately from actor failure', async () => {
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async () => reply('Answer: Please confirm.'),
    });
    const adapter: BenchmarkAdapter = {
      name: 'offline',
      open: async () => ({
        task: 'Ask for confirmation.',
        functions: [],
        respond: async () => {
          throw new Error('Invalid user simulator response shape.');
        },
        evaluate: async () => ({ metrics: { success: false } }),
        close: () => {},
      }),
    };
    const result = await runEpisode({
      ...base,
      arm: 'hybrid',
      llm,
      simulator: llm,
      adapter,
    });
    expect(result.failureType).toBe('simulator');
    expect(result.metrics.actor.modelRequests).toBe(1);
  });
  it.each(['hybrid', 'staged'] as const)(
    'stops %s at canonical terminal state without another model call or late action',
    async (arm) => {
      let terminal = false;
      let reads = 0;
      let writes = 0;
      let providerRequests = 0;
      const adapter: BenchmarkAdapter = {
        name: 'offline',
        open: async () => ({
          task: 'Read the state.',
          functions: [
            fn('read')
              .description('Read current state.')
              .handler(() => {
                reads++;
                terminal = true;
                return { canonicalMessageLimit: true };
              })
              .build(),
            fn('write')
              .description('Change state.')
              .handler(() => {
                writes++;
                return 'changed';
              })
              .build(),
          ],
          isTerminal: () => terminal,
          evaluate: async () => ({
            metrics: { success: reads === 1 && writes === 0 },
          }),
          close: () => {},
        }),
      };
      const llm = new AxMockAIService({
        features: { functions: arm === 'hybrid', streaming: false },
        chatResponse: async (request) => {
          providerRequests++;
          if (arm === 'staged') {
            const system = String(request.chatPrompt[0]?.content ?? '');
            if (system.includes('You (`distiller`)'))
              return reply('Javascript Code: await final("Read state", {});');
            return reply(
              'Javascript Code: await utils.read(); await utils.write();'
            );
          }
          const first = call('terminal-read', 'utils__read', {});
          first.results[0]!.functionCalls!.push({
            id: 'late-write',
            type: 'function',
            function: { name: 'utils__write', params: '{}' },
          });
          return first;
        },
      });
      const result = await runEpisode({
        ...base,
        arm,
        llm,
        simulator: llm,
        adapter,
      });
      expect(result.failure).toBeUndefined();
      expect(result.termination).toBe('environment');
      expect(result.completed).toBe(true);
      expect(providerRequests).toBe(arm === 'hybrid' ? 1 : 2);
      expect(result.metrics.toolCalls).toBe(1);
      expect(result.metrics.failedToolCalls).toBe(0);
      expect(reads).toBe(1);
      expect(writes).toBe(0);
    }
  );
  it('retains native history and code across dialogue without exposing simulator or grader instructions', async () => {
    const actorPrompts: AxChatRequest[] = [];
    let readCalls = 0;
    let responses = 0;
    let closed = false;
    const simulator = new AxMockAIService({
      chatResponse: async () => reply('Visible user reply.'),
    });
    const adapter: BenchmarkAdapter = {
      name: 'offline',
      open: async ({ simulateUser }) => {
        await simulateUser({
          chatPrompt: [
            { role: 'system', content: 'PRIVATE_SIMULATOR_GOAL' },
            { role: 'user', content: 'Begin.' },
          ],
        });
        return {
          task: 'Read the value and ask for confirmation.',
          functions: [
            fn('read')
              .description('Read the value.')
              .handler(() => {
                readCalls++;
                return { amount: 17 };
              })
              .build(),
          ],
          respond: async () => {
            responses++;
            if (responses > 1) return { done: true };
            const next = await simulateUser({
              chatPrompt: [
                { role: 'system', content: 'PRIVATE_SIMULATOR_GOAL' },
                { role: 'user', content: 'Continue.' },
              ],
            });
            return { done: false, userMessage: next.results[0]!.content! };
          },
          evaluate: async () => {
            expect(actorPrompts).toHaveLength(4);
            return {
              metrics: { success: readCalls === 1 },
              details: 'PRIVATE_GRADING_ORACLE',
            };
          },
          close: () => {
            closed = true;
          },
        };
      },
    };
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async (request) => {
        actorPrompts.push(request);
        if (actorPrompts.length === 1) return call('read-1', 'utils__read', {});
        if (actorPrompts.length === 2) return reply('Answer: Shall I use it?');
        if (actorPrompts.length === 3) {
          expect(JSON.stringify(request.chatPrompt)).toContain(
            'Visible user reply.'
          );
          expect(JSON.stringify(request.chatPrompt)).toContain('amount');
          return call('compute-1', 'run_code', {
            code: 'console.log(results.call1.amount + 1);',
          });
        }
        const result = request.chatPrompt
          .filter((message) => message.role === 'function')
          .at(-1);
        expect(
          result?.role === 'function'
            ? JSON.parse(result.result).output.trim()
            : ''
        ).toBe('18');
        return reply('Answer: confirmed');
      },
    });
    const result = await runEpisode({
      ...base,
      arm: 'hybrid',
      llm,
      simulator,
      adapter,
    });
    expect(result.failure).toBeUndefined();
    expect(result.completed).toBe(true);
    expect(result.metrics.actor.modelRequests).toBe(4);
    expect(result.metrics.simulator.modelRequests).toBe(2);
    expect(result.metrics.actor.tokens.total).toBe(60);
    expect(result.trace.requests.every((request) => request.response)).toBe(
      true
    );
    expect(JSON.stringify(actorPrompts)).not.toMatch(
      /PRIVATE_SIMULATOR_GOAL|PRIVATE_GRADING_ORACLE/
    );
    expect(JSON.stringify(result.trace.simulatorRequests)).toContain(
      'PRIVATE_SIMULATOR_GOAL'
    );
    expect(closed).toBe(true);
  });

  it('resumes staged clarification with its supported saved runtime state', async () => {
    let executor = 0;
    let replies = 0;
    const llm = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async (request) => {
        const system = String(request.chatPrompt[0]?.content ?? '');
        if (system.includes('You (`distiller`)'))
          return reply(
            'Javascript Code: await final("Continue the conversation", {});'
          );
        if (system.includes('You (`executor`)')) {
          executor++;
          if (executor === 1)
            return reply(
              'Javascript Code: var remembered = 17; askClarification("Confirm the amount?");'
            );
          return reply(
            'Javascript Code: await final("Report the remembered amount", {amount: remembered});'
          );
        }
        expect(JSON.stringify(request.chatPrompt)).toContain('17');
        return reply('Answer: confirmed');
      },
    });
    const adapter: BenchmarkAdapter = {
      name: 'offline',
      open: async () => ({
        task: 'Keep the amount while asking for confirmation.',
        functions: [],
        respond: async (answer) => {
          replies++;
          return replies === 1
            ? { done: false, userMessage: `Yes. You asked: ${answer}` }
            : { done: true };
        },
        evaluate: async () => ({
          metrics: { success: executor === 2 && replies === 2 },
        }),
        close: () => {},
      }),
    };
    const result = await runEpisode({
      ...base,
      arm: 'staged',
      llm,
      simulator: llm,
      adapter,
    });
    expect(result.failure).toBeUndefined();
    expect(result.completed).toBe(true);
    expect(result.trace.dialogue.some((message) => message.clarification)).toBe(
      true
    );
    expect(result.evaluation).toEqual({ metrics: { success: true } });
  });

  it('bounds an uncooperative provider and still grades and closes the environment', async () => {
    let closed = false;
    let graded = false;
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async () => new Promise<AxChatResponse>(() => {}),
    });
    const adapter: BenchmarkAdapter = {
      name: 'offline',
      open: async () => ({
        task: 'Wait.',
        functions: [],
        evaluate: async () => {
          graded = true;
          return { metrics: { success: false } };
        },
        close: () => {
          closed = true;
        },
      }),
    };
    const result = await runEpisode({
      ...base,
      budgets: { ...budgets, timeoutMs: 20, settleTimeoutMs: 10 },
      arm: 'hybrid',
      llm,
      simulator: llm,
      adapter,
    });
    expect(result.failureType).toBe('timeout');
    expect(result.metrics.actor.unresolvedModelRequests).toBe(1);
    expect(result.metrics.actor.usageUnknownRequests).toBe(1);
    expect(result.metrics.elapsedMs).toBeLessThan(1000);
    expect(graded && closed).toBe(true);
  });
});

it.each([
  'three-stage-control',
  'three-stage-code',
  'distiller-executor-code',
  'executor-responder-code',
  'single-loop-code',
] as const)(
  'applies the common request cap before synthetic fallback in %s',
  async (arm) => {
    const llm = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async (request) =>
        reply(
          String(request.chatPrompt[0]?.content ?? '').includes(
            'You (`distiller`)'
          )
            ? 'Javascript Code: await final("Keep working", {});'
            : 'Javascript Code: console.log("Still working");'
        ),
    });
    const adapter: BenchmarkAdapter = {
      name: 'offline',
      open: async () => ({
        task: 'Keep working.',
        functions: [],
        evaluate: async () => ({ metrics: { success: false } }),
        close: () => {},
      }),
    };
    const result = await runEpisode({
      ...base,
      budgets: { ...budgets, modelRequests: 2 },
      arm,
      llm,
      simulator: llm,
      adapter,
    });
    expect(result.failureType).toBe('budget');
    expect(result.metrics.actor.modelRequests).toBe(2);
    expect(result.failure).not.toContain('evidence.answer');
    expect(result.metrics.actor.modelRequestsByPurpose).toEqual(
      [
        'three-stage-control',
        'three-stage-code',
        'distiller-executor-code',
      ].includes(arm)
        ? { distiller: 1, executor: 1 }
        : arm === 'single-loop-code'
          ? { 'single-loop': 2 }
          : { executor: 2 }
    );
  }
);

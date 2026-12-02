import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import {
  AX_HOST_SNIPPET_MARKER,
  AX_INPUTS_PATCH_GLOBAL,
} from './agentInternal/sharedSession.js';
import { agent } from './index.js';
import type { AxCodeRuntime } from './rlm.js';

const makeModelUsage = () => ({
  ai: 'mock-ai',
  model: 'mock-model',
  tokens: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
});

/** Runtime: `recall(...)` loads memories, `final(...)` finishes. */
function makeRuntime(): AxCodeRuntime {
  return {
    getUsageInstructions: () => '',
    createSession(globals) {
      return {
        execute: async (code: string) => {
          if (code.startsWith(AX_HOST_SNIPPET_MARKER)) return 'host-snippet';
          if (globals?.final && code.includes('final(')) {
            (globals.final as (...args: unknown[]) => void)('Answer', {
              data: 'done',
            });
            return 'done';
          }
          if (code.includes('recall(') && globals?.recall) {
            await (globals.recall as (v: unknown) => Promise<void>)([
              'currency',
            ]);
            return 'recall ok';
          }
          return 'ok';
        },
        patchGlobals: async (patch: Record<string, unknown>) => {
          const { [AX_INPUTS_PATCH_GLOBAL]: staged, ...rest } = patch;
          Object.assign(globals ?? {}, rest);
          if (globals && staged && typeof staged === 'object') {
            globals.inputs = Object.assign(
              (globals.inputs as Record<string, unknown>) ?? {},
              staged
            );
          }
        },
        close: () => {},
      };
    },
  };
}

/** Executor turn 1 recalls, turn 2 finals; captures the responder prompt. */
function makeMockAI(responder: { system: string; user: string }) {
  let executorTurn = 0;
  return new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      const system = String(req.chatPrompt[0]?.content ?? '');
      const user = String(req.chatPrompt[1]?.content ?? '');
      let content = 'Answer: done';
      if (system.includes('You (`executor`)')) {
        executorTurn++;
        content =
          executorTurn === 1
            ? "Javascript Code: await recall(['currency'])"
            : 'Javascript Code: await final("Answer", { data: "done" })';
      } else if (system.includes('You (`distiller`)')) {
        content = 'Javascript Code: final("Answer the question", {})';
      } else {
        responder.system = system;
        responder.user = user;
      }
      return {
        results: [{ index: 0, content, finishReason: 'stop' as const }],
        modelUsage: makeModelUsage(),
      };
    },
  });
}

const run = async (options: Record<string, unknown>) => {
  const responder = { system: '', user: '' };
  const mockAI = makeMockAI(responder);
  const a = agent('query:string -> answer:string', {
    ai: mockAI,
    runtime: makeRuntime(),
    onMemoriesSearch: async () => [
      { id: 'currency', content: 'RECALLED: amounts in EUR' },
    ],
    directResponse: 'off',
    relevanceRanking: false,
    maxTurns: 4,
    ...options,
  });
  await a.forward(mockAI, {
    query: 'How much is the refund?',
    memories: [{ id: 'units', content: 'PRELOADED: always use metric units' }],
  } as any);
  return responder;
};

describe('responderMemories', () => {
  it('keeps memories out of the responder by default', async () => {
    const responder = await run({});
    expect(responder.system).toContain('`Context Data`');
    expect(responder.system).not.toContain('Memories');
    expect(responder.user).not.toContain('PRELOADED');
    expect(responder.user).not.toContain('RECALLED');
  });

  it('gives the responder the preloaded and recalled memories', async () => {
    const responder = await run({ responderMemories: true });
    expect(responder.system).toContain('`Memories`');
    expect(responder.user).toContain('ID: `units`');
    expect(responder.user).toContain('PRELOADED: always use metric units');
    expect(responder.user).toContain('ID: `currency`');
    expect(responder.user).toContain('RECALLED: amounts in EUR');
  });

  it('responderOptions.excludeFields still removes memories', async () => {
    const responder = await run({
      responderMemories: true,
      responderOptions: { excludeFields: ['memories'] },
    });
    expect(responder.system).not.toContain('`Memories`');
    expect(responder.user).not.toContain('PRELOADED');
  });

  it('does nothing without memories on', async () => {
    const responder = await run({
      responderMemories: true,
      onMemoriesSearch: undefined,
    });
    expect(responder.system).not.toContain('`Memories`');
  });
});

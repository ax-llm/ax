import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import {
  AX_HOST_SNIPPET_MARKER,
  AX_INPUTS_PATCH_GLOBAL,
} from './agentInternal/sharedSession.js';
import { agent } from './index.js';
import type { AxCodeRuntime } from './rlm.js';

// Option shapes that TypeScript's types rule out but untyped callers (and the
// AxIR ports, which take plain maps) can pass. TS used to fail on these with
// raw TypeErrors; it now behaves as the ports do, or fails with its own
// validation message.

const usage = () => ({
  ai: 'mock-ai',
  model: 'mock-model',
  tokens: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
});

const finalRuntime = (): AxCodeRuntime => ({
  getUsageInstructions: () => '',
  createSession(globals) {
    return {
      execute: async (code: string) => {
        if (code.startsWith(AX_HOST_SNIPPET_MARKER)) return 'host-snippet';
        if (globals?.final && code.includes('final(')) {
          (globals.final as (...args: unknown[]) => void)('answer', {
            policy: 'Refunds take 30 days.',
          });
          return 'done';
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
});

const mockAI = (executorSystems: string[]) =>
  new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      const system = String(req.chatPrompt[0]?.content ?? '');
      if (system.includes('You (`executor`)')) executorSystems.push(system);
      const content =
        system.includes('You (`executor`)') ||
        system.includes('You (`distiller`)')
          ? 'Javascript Code: final("answer", {})'
          : 'Answer: Refunds take 30 days.';
      return {
        results: [{ index: 0, content, finishReason: 'stop' as const }],
        modelUsage: usage(),
      };
    },
  });

const lookup = {
  name: 'lookup',
  description: 'Look up a customer by id',
  parameters: {
    type: 'object' as const,
    properties: { id: { type: 'string' as const } },
    required: ['id'],
  },
  func: async () => ({}),
};

describe('agent options outside the TypeScript types', () => {
  it('drops memoriesCatalog entries that recall() can never load', async () => {
    const systems: string[] = [];
    const ai = mockAI(systems);
    const a = agent('question:string -> answer:string', {
      ai,
      runtime: finalRuntime(),
      directResponse: 'off',
      memoriesCatalog: [
        { id: 'mem-refunds', content: 'Refunds settle in 30 days.' },
        { id: 'mem-broken' },
        { id: 7, content: 'Store credit is instant.' },
      ] as never,
    });

    const result = await a.forward(ai, {
      question: 'How long do refunds take?',
    });

    expect(result.answer).toBe('Refunds take 30 days.');
    expect(systems.length).toBeGreaterThan(0);
  });

  it('titles a function group without a title by its namespace', () => {
    const a = agent('question:string -> answer:string', {
      functionDiscovery: true,
      functions: [{ namespace: 'crm', functions: [lookup] }] as never,
    });
    expect(a).toBeDefined();
  });

  it('rejects a function group without a namespace by name', () => {
    expect(() =>
      agent('question:string -> answer:string', {
        functions: [{ title: 'CRM', functions: [lookup] }] as never,
      })
    ).toThrow('Agent function group namespace must be a non-empty string');
  });

  it('rejects a function example without code by name', () => {
    expect(() =>
      agent('question:string -> answer:string', {
        functions: [
          { ...lookup, namespace: 'crm', examples: [{ title: 'Basic' }] },
        ] as never,
      })
    ).toThrow(
      'Agent function "lookup" example at index 0 must define non-empty code'
    );
  });
});

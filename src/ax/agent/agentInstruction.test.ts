import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { agent } from './index.js';

const makeModelUsage = () => ({
  ai: 'mock',
  model: 'mock',
  tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
});

function scriptedAI(capture: {
  executorSystemPrompts: string[];
  distillerSystemPrompts?: string[];
}) {
  return new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      const systemPrompt = String(req.chatPrompt[0]?.content ?? '');
      const reply = (content: string) => ({
        results: [{ index: 0, content, finishReason: 'stop' as const }],
        modelUsage: makeModelUsage() as any,
      });
      if (systemPrompt.includes('You (`distiller`)')) {
        capture.distillerSystemPrompts?.push(systemPrompt);
        return reply('Javascript Code: await final("Answer the question", {})');
      }
      if (systemPrompt.includes('You (`executor`)')) {
        capture.executorSystemPrompts.push(systemPrompt);
        return reply(
          'Javascript Code: await final("Answer the question", { note: "x" })'
        );
      }
      return reply('Answer: ok');
    },
  });
}

const actorPrompt = (ag: any) =>
  (ag.executor as any).actorProgram?.getSignature?.().getDescription?.() ?? '';

/**
 * Regression coverage for the stage `::instruction` optimizable component.
 * Historically the stage exposed instruction knobs on its inner split
 * programs; values set there were silently wiped by rebuilds and never
 * rendered in the actor prompt — a dead optimization surface. The component
 * is now backed by the stage itself and composed into the actor definition.
 */
describe('agent stage instruction component', () => {
  it('exposes exactly one instruction component per actor stage', () => {
    const capture = { executorSystemPrompts: [] as string[] };
    const ag = agent('question:string -> answer:string', {
      ai: scriptedAI(capture),
      directResponse: 'off',
    }) as any;
    const instructionKeys = ag.executor
      .getOptimizableComponents()
      .filter((c: any) => c.kind === 'instruction')
      .map((c: any) => c.key);
    expect(instructionKeys).toEqual(['root::instruction']);
  });

  it('applyOptimizedComponents value renders in the actor definition and survives rebuilds', () => {
    const capture = { executorSystemPrompts: [] as string[] };
    const ag = agent('question:string -> answer:string', {
      ai: scriptedAI(capture),
      directResponse: 'off',
    }) as any;
    const stage = ag.executor;

    stage.applyOptimizedComponents({
      'root::instruction': 'MARKER_STAGE_INSTruction rule',
    });
    expect(actorPrompt(ag)).toContain('MARKER_STAGE_INSTruction');

    stage._buildSplitPrograms();
    expect(actorPrompt(ag)).toContain('MARKER_STAGE_INSTruction');
    const component = stage
      .getOptimizableComponents()
      .find((c: any) => c.key === 'root::instruction');
    expect(component?.current).toBe('MARKER_STAGE_INSTruction rule');
  });

  it('reaches the live executor system prompt during forward()', async () => {
    const capture = { executorSystemPrompts: [] as string[] };
    const ai = scriptedAI(capture);
    const ag = agent('question:string -> answer:string', {
      ai,
      directResponse: 'off',
    }) as any;
    ag.executor.setInstruction('MARKER_LIVE_RULE: verify ids before calling.');

    await ag.forward(ai, { question: 'q' });
    expect(capture.executorSystemPrompts.length).toBeGreaterThan(0);
    expect(
      capture.executorSystemPrompts.every((s) => s.includes('MARKER_LIVE_RULE'))
    ).toBe(true);
  });

  it('applies scoped edits to distinct live actor prompts and keeps the runtime templates', async () => {
    const capture = {
      distillerSystemPrompts: [] as string[],
      executorSystemPrompts: [] as string[],
    };
    const ai = scriptedAI(capture);
    const ag = agent('question:string -> answer:string', {
      ai,
      directResponse: 'off',
      contextOptions: { description: 'ORIGINAL_DISTILLER_GUIDANCE' },
      executorOptions: { description: 'ORIGINAL_EXECUTOR_GUIDANCE' },
    });
    const components = ag.getOptimizableComponents();
    expect(new Set(components.map((entry) => entry.key)).size).toBe(
      components.length
    );
    expect(
      components.find((entry) => entry.key === 'ctx.root.actor::description')
        ?.current
    ).toBe('ORIGINAL_DISTILLER_GUIDANCE');
    expect(
      components.find((entry) => entry.key === 'task.root.actor::description')
        ?.current
    ).toBe('ORIGINAL_EXECUTOR_GUIDANCE');

    ag.applyOptimizedComponents({
      'root.actor::instruction': 'LEGACY_SHARED_INSTRUCTION',
      'ctx.root.actor::description': 'NEW_DISTILLER_GUIDANCE',
      'task.root.actor::description': 'NEW_EXECUTOR_GUIDANCE',
    });
    const executorTarget = (ag as any)
      ._listOptimizationTargetDescriptors()
      .find((entry: { id: string }) => entry.id === 'task.root.actor');
    executorTarget.program.setInstruction('NEW_EXECUTOR_INSTRUCTION');

    await ag.forward(ai, { question: 'q' });
    const distiller = capture.distillerSystemPrompts.join('\n');
    const executor = capture.executorSystemPrompts.join('\n');
    expect(distiller).toContain('LEGACY_SHARED_INSTRUCTION');
    expect(distiller).toContain('NEW_DISTILLER_GUIDANCE');
    expect(distiller).not.toContain('NEW_EXECUTOR_');
    expect(distiller).not.toContain('ORIGINAL_DISTILLER_GUIDANCE');
    expect(distiller).toContain('### Output Contract');
    expect(executor).toContain('NEW_EXECUTOR_INSTRUCTION');
    expect(executor).toContain('NEW_EXECUTOR_GUIDANCE');
    expect(executor).not.toContain('LEGACY_SHARED_INSTRUCTION');
    expect(executor).not.toContain('NEW_DISTILLER_GUIDANCE');
    expect(executor).not.toContain('ORIGINAL_EXECUTOR_GUIDANCE');
    expect(executor).toContain('### Output Contract');
  });

  it('clears with an empty value and composes alongside playbook injection', () => {
    const capture = { executorSystemPrompts: [] as string[] };
    const ag = agent('question:string -> answer:string', {
      ai: scriptedAI(capture),
      directResponse: 'off',
    }) as any;
    const stage = ag.executor;

    stage.setInstruction('MARKER_A');
    ag.playbook({ target: 'actor' }).load({
      playbook: {
        version: 1,
        sections: {
          Strategy: [
            {
              id: 's-1',
              section: 'Strategy',
              content: 'MARKER_PB',
              helpfulCount: 0,
              harmfulCount: 0,
              createdAt: new Date(0).toISOString(),
              updatedAt: new Date(0).toISOString(),
            },
          ],
        },
        stats: {
          bulletCount: 1,
          helpfulCount: 0,
          harmfulCount: 0,
          tokenEstimate: 0,
        },
        updatedAt: new Date(0).toISOString(),
      },
      artifact: { playbook: {} as any, feedback: [], history: [] },
    });
    const prompt = actorPrompt(ag);
    expect(prompt).toContain('MARKER_A');
    expect(prompt).toContain('MARKER_PB');

    ag.applyOptimizedComponents({
      'task.root.actor::description': 'MARKER_DESCRIPTION',
    });
    stage.setInstruction('   ');
    expect(actorPrompt(ag)).not.toContain('MARKER_A');
    expect(actorPrompt(ag)).toContain('MARKER_PB');
    expect(actorPrompt(ag)).toContain('MARKER_DESCRIPTION');
  });
});

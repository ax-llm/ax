import { afterEach, describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { AxOptimizedProgramImpl } from '../dsp/optimizer.js';
import { AxGEPA } from '../dsp/optimizers/gepa.js';
import { agent } from './index.js';

const makeModelUsage = () => ({
  ai: 'mock',
  model: 'mock',
  tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
});

function scriptedAI(capture: { executorSystemPrompts: string[] }) {
  return new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      const systemPrompt = String(req.chatPrompt[0]?.content ?? '');
      const reply = (content: string) => ({
        results: [{ index: 0, content, finishReason: 'stop' as const }],
        modelUsage: makeModelUsage() as any,
      });
      if (systemPrompt.includes('You (`distiller`)')) {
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

    stage.setInstruction('   ');
    expect(actorPrompt(ag)).not.toContain('MARKER_A');
    expect(actorPrompt(ag)).toContain('MARKER_PB');
  });
});

/**
 * Records every request each stage sends, so a test can check which stage's
 * prompt a tuned value reached.
 */
function stagePromptAI() {
  const prompts = {
    distiller: [] as string[],
    executor: [] as string[],
    responder: [] as string[],
  };
  const ai = new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      const systemPrompt = String(req.chatPrompt[0]?.content ?? '');
      const fullPrompt = req.chatPrompt
        .map((m) => (typeof m.content === 'string' ? m.content : ''))
        .join('\n');
      const reply = (content: string) => ({
        results: [{ index: 0, content, finishReason: 'stop' as const }],
        modelUsage: makeModelUsage() as any,
      });
      if (systemPrompt.includes('You (`distiller`)')) {
        prompts.distiller.push(fullPrompt);
        return reply('Javascript Code: await final("Answer the question", {})');
      }
      if (systemPrompt.includes('You (`executor`)')) {
        prompts.executor.push(fullPrompt);
        return reply(
          'Javascript Code: await final("Answer the question", { note: "x" })'
        );
      }
      prompts.responder.push(fullPrompt);
      return reply('Answer: ok');
    },
  });
  return { ai, prompts };
}

const seen = (prompts: readonly string[], marker: string) =>
  prompts.length > 0 && prompts.every((p) => p.includes(marker));
const absent = (prompts: readonly string[], marker: string) =>
  prompts.every((p) => !p.includes(marker));

const optimizeResult = (componentMap?: Record<string, string>) =>
  ({
    demos: [],
    stats: {} as any,
    bestScore: 1,
    paretoFront: [],
    paretoFrontSize: 0,
    finalConfiguration: {},
    optimizedProgram: componentMap
      ? new AxOptimizedProgramImpl({
          bestScore: 1,
          stats: {} as any,
          componentMap,
          demos: [],
          optimizerType: 'GEPA',
          optimizationTime: 1,
          totalRounds: 1,
          converged: true,
        })
      : undefined,
  }) as any;

const task = { input: { question: 'q' }, criteria: 'Answer the question.' };

/**
 * Issue #917: the actor optimize target used to offer the inner actor
 * program's `::description` / `::instruction`, which are rebuilt before every
 * model call, and the distiller and executor shared one set of keys.
 */
describe('agent optimizable components reach the live stage prompts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('offers no rebuilt knobs, no duplicates, and tags keys by stage', () => {
    const { ai } = stagePromptAI();
    const ag = agent('question:string -> answer:string', {
      ai,
      directResponse: 'off',
    }) as any;
    const components = ag.getOptimizableComponents();
    const keys = components.map((c: any) => c.key);

    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain('root.actor::instruction');
    expect(keys).not.toContain('root.actor::description');
    expect(keys).toEqual(
      expect.arrayContaining([
        'ctx.root::instruction',
        'task.root::instruction',
      ])
    );
    // The only description left is the responder's, which is live.
    expect(
      components
        .filter((c: any) => c.kind === 'description')
        .map((c: any) => c.key)
    ).toEqual(['root.responder::description']);
  });

  it('every component the actor optimize target offers reaches only its own stage', async () => {
    const { ai: listAI } = stagePromptAI();
    let offered: { key: string; kind: string; current: string }[] = [];
    vi.spyOn(AxGEPA.prototype, 'compile').mockImplementation(
      async (program) => {
        offered = (program.getOptimizableComponents?.() ?? []) as any;
        return optimizeResult();
      }
    );
    await (
      agent('question:string -> answer:string', {
        ai: listAI,
        directResponse: 'off',
      }) as any
    ).optimize([task], { metric: async () => 1, apply: false });

    expect(offered.length).toBeGreaterThan(0);
    expect(offered.some((c) => c.key.startsWith('ctx.'))).toBe(true);
    expect(offered.some((c) => c.key.startsWith('task.'))).toBe(true);

    for (const [index, component] of offered.entries()) {
      const marker = `MARKER_917_${index}`;
      const value =
        component.kind === 'actor-tpl'
          ? `${component.current}\n\n${marker}`
          : marker;
      const { ai, prompts } = stagePromptAI();
      // Do what GEPA does with a candidate: apply it through the
      // optimization program, then evaluate through that same program.
      vi.spyOn(AxGEPA.prototype, 'compile').mockImplementation(
        async (program) => {
          program.applyOptimizedComponents?.({ [component.key]: value });
          await program.forward(ai, task as any);
          return optimizeResult();
        }
      );
      await (
        agent('question:string -> answer:string', {
          ai,
          directResponse: 'off',
        }) as any
      ).optimize([task], { metric: async () => 1, apply: false });

      const [own, other] = component.key.startsWith('ctx.')
        ? [prompts.distiller, prompts.executor]
        : [prompts.executor, prompts.distiller];
      expect(seen(own, marker), component.key).toBe(true);
      expect(absent(other, marker), component.key).toBe(true);
    }
  });

  it('applies an optimize() result to the stage each key names', async () => {
    const { ai, prompts } = stagePromptAI();
    vi.spyOn(AxGEPA.prototype, 'compile').mockResolvedValue(
      optimizeResult({
        'ctx.root::instruction': 'MARKER_CTX_ONLY',
        'task.root::instruction': 'MARKER_TASK_ONLY',
      })
    );
    const ag = agent('question:string -> answer:string', {
      ai,
      directResponse: 'off',
    }) as any;
    await ag.optimize([task], { metric: async () => 1 });
    await ag.forward(ai, { question: 'q' });

    expect(seen(prompts.distiller, 'MARKER_CTX_ONLY')).toBe(true);
    expect(absent(prompts.executor, 'MARKER_CTX_ONLY')).toBe(true);
    expect(seen(prompts.executor, 'MARKER_TASK_ONLY')).toBe(true);
    expect(absent(prompts.distiller, 'MARKER_TASK_ONLY')).toBe(true);
  });

  it("routes the actor target programs' instruction to their own stage", async () => {
    const { ai, prompts } = stagePromptAI();
    const ag = agent('question:string -> answer:string', {
      ai,
      directResponse: 'off',
    }) as any;
    const target = (id: string) =>
      ag._listOptimizationTargetDescriptors().find((d: any) => d.id === id)
        .program;
    target('ctx.root.actor').setInstruction('MARKER_CTX_STAGE');
    target('task.root.actor').setInstruction('MARKER_TASK_STAGE');

    expect(target('ctx.root.actor').getInstruction()).toBe('MARKER_CTX_STAGE');
    expect(target('task.root.actor').getId()).toBe('root.actor');

    await ag.forward(ai, { question: 'q' });
    expect(seen(prompts.distiller, 'MARKER_CTX_STAGE')).toBe(true);
    expect(absent(prompts.distiller, 'MARKER_TASK_STAGE')).toBe(true);
    expect(seen(prompts.executor, 'MARKER_TASK_STAGE')).toBe(true);
    expect(absent(prompts.executor, 'MARKER_CTX_STAGE')).toBe(true);
  });

  it('still sends an untagged key to every stage', async () => {
    const { ai, prompts } = stagePromptAI();
    const ag = agent('question:string -> answer:string', {
      ai,
      directResponse: 'off',
    }) as any;
    ag.applyOptimizedComponents({ 'root::instruction': 'MARKER_BOTH' });
    await ag.forward(ai, { question: 'q' });

    expect(seen(prompts.distiller, 'MARKER_BOTH')).toBe(true);
    expect(seen(prompts.executor, 'MARKER_BOTH')).toBe(true);
  });
});

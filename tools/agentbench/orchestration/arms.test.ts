import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../../../src/ax/ai/mock/api.js';
import type { AxChatRequest } from '../../../src/ax/ai/types.js';
import { f, fn } from '../../../src/ax/dsp/sig.js';
import {
  createOrchestrationAgent,
  type OrchestrationArm,
  orchestrationArms,
  sharedExecution,
} from './arms.js';

const arms: readonly OrchestrationArm[] = orchestrationArms;
function harness(
  arm: OrchestrationArm,
  functions: any[],
  next: (request: AxChatRequest, turn: number) => string,
  distill: (request: AxChatRequest) => string = () =>
    'await final("Follow the task", {});'
) {
  const stages: string[] = [];
  const outputs: string[] = [];
  const requests: AxChatRequest[] = [];
  const service = (stage: string) =>
    new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async (request) => {
        stages.push(stage);
        expect(request.functions ?? []).toHaveLength(0);
        let content: string;
        if (stage === 'distiller')
          content = `Javascript Code: ${distill(request)}`;
        else if (stage === 'responder') content = 'Answer: 20012';
        else {
          requests.push(request);
          content = `Javascript Code: ${next(request, requests.length)}`;
        }
        return { results: [{ index: 0, content, finishReason: 'stop' }] };
      },
    });
  const driver = createOrchestrationAgent({
    arm,
    functions,
    maxRequests: 12,
    outputTokens: 1024,
    services: {
      distiller: service('distiller'),
      executor: service('executor'),
      responder: service('responder'),
      single: service('single-loop'),
    },
    bubbleErrors: [],
    onTurn: (turn) => {
      if (turn.stage === 'executor') outputs.push(turn.output);
    },
  });
  return { driver, stages, outputs, requests };
}

describe('orchestration-only matched execution', () => {
  it('uses identical discovery, bounded inspection, live values and deterministic batches in both arms', async () => {
    const allOutputs: string[][] = [];
    for (const arm of arms) {
      const calls: string[] = [];
      const tools = [
        fn('read')
          .namespace('probe')
          .description('Read current route.')
          .handler(() => {
            calls.push('read');
            return { blob: 'z'.repeat(20000), note: 'Use the backup route.' };
          })
          .build(),
        fn('write')
          .namespace('probe')
          .description('Record route only after reading.')
          .arg('route', f.string())
          .resultPolicy('data')
          .handler(({ route }) => {
            calls.push(route);
            return route;
          })
          .build(),
        fn('double')
          .namespace('probe')
          .description('Double a number.')
          .arg('value', f.number())
          .resultPolicy('data')
          .handler(({ value }) => {
            calls.push(String(value));
            return value * 2;
          })
          .build(),
      ];
      const h = harness(arm, tools, (request, turn) => {
        const prompt = JSON.stringify(request.chatPrompt);
        if (turn === 1)
          return 'await discover(["probe.read", "probe.write", "probe.double"]); await probe.write({route:"wrong"});';
        expect(prompt).toContain('Record route only after reading');
        if (turn === 2) {
          expect(calls).toEqual([]);
          return 'var result = await probe.read(); await probe.write({route:"wrong"});';
        }
        expect(calls).toEqual(['read']);
        expect(prompt).toContain('Use the backup route');
        expect(prompt).not.toContain('z'.repeat(4000));
        return 'await probe.write({route:"backup"}); var values = await Promise.all([1,2,3].map(value => probe.double({value}))); await final("Done", {answer: String(result.blob.length + values.reduce((a,b)=>a+b,0))});';
      });
      const result = await h.driver.forward(
        { task: 'Read the current route before writing it.' },
        new AbortController().signal
      );
      expect(result).toEqual({ answer: '20012', clarification: false });
      expect(calls).toEqual(['read', 'backup', '1', '2', '3']);
      expect(h.requests).toHaveLength(3);
      expect(h.stages).toEqual([
        ...([
          'three-stage-control',
          'three-stage-code',
          'distiller-executor-code',
        ].includes(arm)
          ? ['distiller']
          : []),
        ...Array(3).fill(
          arm === 'single-loop-code' ? 'single-loop' : 'executor'
        ),
        ...([
          'three-stage-control',
          'three-stage-code',
          'executor-responder-code',
        ].includes(arm)
          ? ['responder']
          : []),
      ]);
      expect(h.outputs.length).toBeGreaterThanOrEqual(2);
      expect(h.outputs[1]).toContain('Use the backup route');
      allOutputs.push(h.outputs.slice(0, 2));
    }
    for (const outputs of allOutputs) expect(outputs).toEqual(allOutputs[0]);
    expect(sharedExecution.maxRuntimeChars).toBe(3000);
  });
  it.each(arms)('retains clarification state in %s', async (arm) => {
    const h = harness(arm, [], (_request, turn) =>
      turn === 1
        ? 'var remembered = 20012; await askClarification("Confirm?");'
        : 'await final("Done", {answer: String(remembered)});'
    );
    expect(
      await h.driver.forward(
        { task: 'Remember the amount.' },
        new AbortController().signal
      )
    ).toEqual({ answer: 'Confirm?', clarification: true });
    expect(
      await h.driver.forward(
        { task: 'Remember the amount.', notes: 'Yes.' },
        new AbortController().signal
      )
    ).toEqual({ answer: '20012', clarification: false });
    expect(h.requests).toHaveLength(2);
  });
  it('has a complete answer contract without a hidden responder', async () => {
    const h = harness('single-loop-code', [], (request) => {
      const prompt = JSON.stringify(request.chatPrompt);
      expect(prompt).toContain('evidence.answer');
      expect(prompt).not.toContain('do not pre-format');
      expect(prompt).not.toContain(
        'Expanded executor request from the distiller'
      );
      expect(prompt).not.toContain(
        'Shape summary of the distiller-stage evidence'
      );
      return 'await final("Done", {answer: "direct"});';
    });
    expect(
      await h.driver.forward({ task: 'Answer.' }, new AbortController().signal)
    ).toEqual({ answer: 'direct', clarification: false });
    expect(h.stages).toEqual(['single-loop']);
  });
  it.each(['three-stage-code', 'distiller-executor-code'] as const)(
    'preserves the actual distiller runtime and discoveries in %s',
    async (arm) => {
      let distillerTurns = 0;
      const read = fn('read')
        .namespace('probe')
        .description('Read once.')
        .resultPolicy('data')
        .handler(() => 20012)
        .build();
      const h = harness(
        arm,
        [read],
        (request) => {
          const prompt = JSON.stringify(request.chatPrompt);
          expect(prompt).toContain('Read once.');
          expect(prompt).toContain('Use distilled evidence');
          return 'await final("Done", {answer: String(inputs.distilledContext.amount + sharedValue)});';
        },
        () =>
          ++distillerTurns === 1
            ? 'await discover(["probe.read"]);'
            : 'var sharedValue = 12; var amount = 20000; await final("Use distilled evidence", {amount});'
      );
      expect(
        await h.driver.forward(
          { task: 'Read and report.' },
          new AbortController().signal
        )
      ).toEqual({ answer: '20012', clarification: false });
      expect(h.stages).toEqual([
        'distiller',
        'distiller',
        'executor',
        ...(arm === 'three-stage-code' ? ['responder'] : []),
      ]);
    }
  );
  it('executor-responder keeps evidence synthesis without a distiller request', async () => {
    const h = harness('executor-responder-code', [], (request) => {
      const prompt = JSON.stringify(request.chatPrompt);
      expect(prompt).toContain('supplied mechanically without a distiller');
      expect(prompt).toContain('A separate (`responder`)');
      expect(prompt).not.toContain('No later model writes the answer');
      expect(prompt).not.toContain(
        'Shape summary of the distiller-stage evidence'
      );
      return 'await final("Report amount", {amount:20012});';
    });
    expect(
      await h.driver.forward(
        { task: 'Report amount.' },
        new AbortController().signal
      )
    ).toEqual({ answer: '20012', clarification: false });
    expect(h.stages).toEqual(['executor', 'responder']);
  });
  it.each(['three-stage-code', 'distiller-executor-code'] as const)(
    'retains distiller clarification state in %s',
    async (arm) => {
      let distillTurns = 0;
      const h = harness(
        arm,
        [],
        () =>
          'await final("Report", {answer:String(inputs.distilledContext.amount)});',
        () =>
          ++distillTurns === 1
            ? 'var beforeQuestion = 20012; await askClarification("Confirm the amount?");'
            : 'await final("Report stored amount", {amount:beforeQuestion});'
      );
      expect(
        await h.driver.forward(
          { task: 'Report after confirmation.' },
          new AbortController().signal
        )
      ).toEqual({ answer: 'Confirm the amount?', clarification: true });
      expect(
        await h.driver.forward(
          { task: 'Report after confirmation.', notes: 'Confirmed.' },
          new AbortController().signal
        )
      ).toEqual({ answer: '20012', clarification: false });
      expect(distillTurns).toBe(2);
    }
  );
});

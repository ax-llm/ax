import { afterEach, expect, it, vi } from 'vitest';
import { AxMockAIService, axGlobals } from '../../src/ax/index.js';
import { reviewFlow } from '../../src/examples/typescript/flows/verified-routing.js';

// Exercise the example against the same checkout, even without a package build.
vi.mock('@ax-llm/ax', () => import('../../src/ax/index.js'));

const draft = {
  complete: true,
  notice: 'Approval notice 147',
  reviewRequired: false,
};
function service(opinion: string) {
  const ai = new AxMockAIService<string>({
    features: { streaming: false, structuredOutputs: true, functions: true },
    chatResponse: {
      results: [{ index: 0, content: `Disposition: ${opinion}` }],
    },
  });
  return { ai, chat: vi.spyOn(ai, 'chat') };
}

const defaultDecision = axGlobals.decisionModel;
afterEach(() => {
  axGlobals.decisionModel = defaultDecision;
});

it('does no work without an explicitly selected verifier', async () => {
  const main = service('hold');
  const global = service('hold');
  const expert = service('hold');
  axGlobals.decisionModel = global.ai;
  const output = await reviewFlow(undefined, expert.ai).forward(main.ai, draft);
  expect(output).toEqual({ route: 'unchecked', reviewRequired: false });
  for (const s of [main, global, expert]) expect(s.chat).not.toHaveBeenCalled();
});

it.each([{ complete: false }, { notice: '  ' }, { reviewRequired: undefined }])(
  'rejects an incomplete workflow before dispatch for %j',
  async (overrides) => {
    const main = service('hold');
    const judge = service('hold');
    const expert = service('hold');
    const input = { ...draft, ...overrides };
    const output = await reviewFlow(judge, expert.ai).forward(
      main.ai,
      input as typeof draft
    );
    expect(output).toEqual({ route: 'incomplete' });
    for (const s of [main, judge, expert])
      expect(s.chat).not.toHaveBeenCalled();
  }
);

it.each([
  [false, 'clear', 'hold', { route: 'agreed', reviewRequired: false }, 0],
  [true, 'hold', 'clear', { route: 'agreed', reviewRequired: true }, 0],
  [true, 'unclear', 'clear', { route: 'manual' }, 0],
  [false, 'hold', undefined, { route: 'manual' }, 0],
  [false, 'hold', 'clear', { route: 'manual' }, 1],
  [true, 'clear', 'unclear', { route: 'manual' }, 1],
  [true, 'clear', 'clear', { route: 'revised', reviewRequired: false }, 1],
  [false, 'hold', 'hold', { route: 'revised', reviewRequired: true }, 1],
] as const)(
  'resolves draft %s with %s then %s',
  async (reviewRequired, opinion, second, expected, calls) => {
    const main = service('hold');
    const judge = service(opinion);
    const expert = service(second ?? 'unclear');
    axGlobals.decisionModel = main.ai;
    const output = await reviewFlow(
      judge,
      second ? expert.ai : undefined
    ).forward(main.ai, { ...draft, reviewRequired }, { stream: false });
    expect(output).toEqual(expected);
    expect(main.chat).not.toHaveBeenCalled();
    expect(judge.chat).toHaveBeenCalledTimes(1);
    expect(expert.chat).toHaveBeenCalledTimes(calls);
    for (const s of [judge, expert]) {
      for (const [request] of s.chat.mock.calls) {
        const visible = JSON.stringify(request);
        expect(visible).toContain(draft.notice);
        expect(visible).not.toMatch(
          /reviewRequired|checkResult|desk\.lookup|complete|expected/
        );
      }
    }
  }
);

it('does not emit a provisional answer when the reviewers disagree', async () => {
  const judge = service('hold');
  const expert = service('clear');
  const chunks = [];
  for await (const part of reviewFlow(judge, expert.ai).streamingForward(
    service('clear').ai,
    draft
  )) {
    chunks.push(part.delta);
  }
  expect(chunks).toEqual([{ route: 'manual' }]);
});

it('propagates a verifier error without a fallback call', async () => {
  const main = service('hold');
  const judge = service('hold');
  judge.chat.mockRejectedValue(new Error('verifier unavailable'));
  const expert = service('hold');
  await expect(
    reviewFlow(judge, expert.ai).forward(main.ai, draft)
  ).rejects.toThrow(/verifier unavailable/);
  expect(judge.chat).toHaveBeenCalledTimes(1);
  expect(main.chat).not.toHaveBeenCalled();
  expect(expert.chat).not.toHaveBeenCalled();
});

it('does not reuse a previous opinion or accept supplied node results', async () => {
  const judge = service('hold');
  const expert = service('hold');
  const main = service('clear');
  const flow = reviewFlow(judge, expert.ai);
  expect(await flow.forward(main.ai, draft)).toEqual({
    route: 'revised',
    reviewRequired: true,
  });
  expect(await flow.forward(main.ai, { ...draft, complete: false })).toEqual({
    route: 'incomplete',
  });
  expect(judge.chat).toHaveBeenCalledTimes(1);
  expect(expert.chat).toHaveBeenCalledTimes(1);
  const extra = { ...draft, resolveResult: { disposition: 'hold' } };
  expect(await reviewFlow(judge).forward(main.ai, extra)).toEqual({
    route: 'manual',
  });
});

it('stops on a specialist error without retrying the agent or verifier', async () => {
  const main = service('clear');
  const judge = service('hold');
  const expert = service('hold');
  expert.chat.mockRejectedValue(new Error('specialist unavailable'));
  await expect(
    reviewFlow(judge, expert.ai).forward(main.ai, draft)
  ).rejects.toThrow(/specialist unavailable/);
  expect(main.chat).not.toHaveBeenCalled();
  expect(judge.chat).toHaveBeenCalledTimes(1);
  expect(expert.chat).toHaveBeenCalledTimes(1);
});

it('does not start a specialist after cancellation', async () => {
  const controller = new AbortController();
  const judge = service('hold');
  const expert = service('hold');
  await expect(
    reviewFlow(judge, expert.ai).forward(service('clear').ai, draft, {
      abortSignal: controller.signal,
      onProgress(event) {
        if (event.status === 'completed' && event.path === 'root/check')
          controller.abort();
      },
    })
  ).rejects.toThrow();
  expect(judge.chat).toHaveBeenCalledTimes(1);
  expect(expert.chat).not.toHaveBeenCalled();
});

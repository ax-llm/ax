import { expect, it } from 'vitest';
import { AxMockAIService } from '../../../src/ax/ai/mock/api.js';
import { f, fn } from '../../../src/ax/dsp/sig.js';
import { createInterfaceAgent, interfaceArms } from './agent.js';

it.each(interfaceArms)(
  'lets the model correct a detached code error in %s without losing saved state',
  async (arm) => {
    let turn = 0;
    const native = arm === 'interface-native';
    const ai = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async (request) => {
        turn++;
        const prompt = JSON.stringify(request.chatPrompt);
        expect(request.functionCall).toBe(native ? 'auto' : 'none');
        if (!native)
          expect(request.responseFormat?.schema?.required).toEqual(['code']);
        if (turn === 2) expect(prompt).toContain('missingTool is not defined');
        if (turn === 3) expect(prompt).toContain('42');
        const code = [
          'var retained = 42; (async () => { await missingTool(); })();',
          'console.log(retained);',
          'finish("recovered");',
        ][turn - 1]!;
        expect(turn).toBeLessThanOrEqual(3);
        return {
          results: [
            {
              index: 0,
              finishReason: 'stop',
              ...(native
                ? {
                    functionCalls: [
                      {
                        id: `call${turn}`,
                        type: 'function' as const,
                        function:
                          turn === 3
                            ? {
                                name: 'finish',
                                params: { answer: 'recovered' },
                              }
                            : { name: 'run_code', params: { code } },
                      },
                    ],
                  }
                : { content: JSON.stringify({ code }) }),
            },
          ],
        };
      },
    });
    const agent = createInterfaceAgent({
      arm,
      ai,
      functions: [],
      outputTokens: 1024,
      timeoutMs: 10000,
      fatal: () => false,
      onTurn: () => {},
    });
    try {
      expect(
        await agent.forward(
          { task: 'Recover from a code error.' },
          new AbortController().signal
        )
      ).toEqual({ answer: 'recovered', clarification: false });
      expect(turn).toBe(3);
    } finally {
      await agent.close();
    }
  }
);

it('matches discovery, inspection boundaries, truncation and retained values across action formats', async () => {
  const observations: string[][] = [];
  for (const arm of interfaceArms) {
    let turn = 0;
    const writes: string[] = [];
    const turns: any[] = [];
    const native = arm === 'interface-native';
    const ai = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async (request) => {
        turn++;
        const prompt = JSON.stringify(request.chatPrompt);
        if (turn === 1)
          expect(
            request.functions?.some((f) => f.name === 'catalog__read')
          ).not.toBe(true);
        if (turn >= 2 && native)
          expect(
            request.functions?.some((f) => f.name === 'catalog__read')
          ).toBe(true);
        if (turn === 3) {
          expect(writes).toEqual([]);
          expect(prompt).toContain('Choose replacement B');
          expect(prompt).not.toContain('x'.repeat(4000));
        }
        if (turn === 4) expect(prompt).toContain('20000');
        const actions = [
          ['discover', { names: ['catalog.read', 'catalog.write'] }],
          ['catalog__read', {}],
          ['run_code', { code: 'console.log(results.r1.payload.length)' }],
          ['catalog__write', { route: 'B' }],
          ['finish', { answer: 'done' }],
        ] as const;
        const [name, params] = actions[turn - 1]!;
        const code = [
          'await discover(["catalog.read","catalog.write"]);',
          'var read = await catalog.read({});',
          'console.log(results.r1.payload.length)',
          'await catalog.write({route:"B"});',
          'finish("done");',
        ][turn - 1];
        return {
          results: [
            {
              index: 0,
              finishReason: 'stop',
              ...(native
                ? {
                    functionCalls: [
                      {
                        id: `f${turn}`,
                        type: 'function' as const,
                        function: { name, params },
                      },
                    ],
                  }
                : { content: code }),
            },
          ],
        };
      },
    });
    const agent = createInterfaceAgent({
      arm,
      ai,
      outputTokens: 1024,
      timeoutMs: 10000,
      fatal: () => false,
      onTurn: (t) => turns.push(t),
      functions: [
        fn('read')
          .namespace('catalog')
          .description('Read routing evidence')
          .handler(() => ({
            payload: 'x'.repeat(20000),
            note: 'Choose replacement B',
          }))
          .build(),
        fn('write')
          .namespace('catalog')
          .description('Write the chosen route')
          .arg('route', f.string())
          .handler(({ route }) => {
            writes.push(route);
            return 'written';
          })
          .build(),
      ],
    });
    try {
      expect(
        await agent.forward(
          { task: 'Read then write.' },
          new AbortController().signal
        )
      ).toEqual({ answer: 'done', clarification: false });
      expect(writes).toEqual(['B']);
      expect(turn).toBe(5);
      expect(turns.every((t) => t.output.length <= 3000)).toBe(true);
      observations.push(turns.map((t) => t.output));
    } finally {
      await agent.close();
    }
  }
  // Equal-sized full result on the first business call: same renderer/bound.
  expect(observations[0]![1]).toEqual(observations[1]![1]);
});

it.each(interfaceArms)(
  'propagates fatal business failures in %s',
  async (arm) => {
    let turn = 0;
    const fatal = new Error('fatal budget');
    const ai = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async () => {
        turn++;
        return {
          results: [
            {
              index: 0,
              finishReason: 'stop',
              ...(arm === 'interface-native'
                ? {
                    functionCalls: [
                      {
                        id: String(turn),
                        type: 'function' as const,
                        function:
                          turn === 1
                            ? {
                                name: 'discover',
                                params: { names: ['catalog.read'] },
                              }
                            : { name: 'catalog__read', params: {} },
                      },
                    ],
                  }
                : {
                    content:
                      turn === 1
                        ? 'await discover(["catalog.read"]);'
                        : 'await catalog.read({});',
                  }),
            },
          ],
        };
      },
    });
    const agent = createInterfaceAgent({
      arm,
      ai,
      outputTokens: 1024,
      timeoutMs: 10000,
      fatal: (e) => e === fatal,
      onTurn: () => {},
      functions: [
        fn('read')
          .namespace('catalog')
          .description('Fail')
          .handler(() => {
            throw fatal;
          })
          .build(),
      ],
    });
    try {
      await expect(
        agent.forward({ task: 'Read.' }, new AbortController().signal)
      ).rejects.toBe(fatal);
    } finally {
      await agent.close();
    }
  }
);

it('waits for unawaited inspection calls and blocks overtaking actions', async () => {
  let turn = 0;
  const calls: string[] = [];
  const ai = new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (request) => {
      turn++;
      if (turn === 3) {
        expect(calls).toEqual(['read']);
        expect(JSON.stringify(request.chatPrompt)).toContain('new route');
      }
      return {
        results: [
          {
            index: 0,
            finishReason: 'stop',
            content: [
              'await discover(["catalog.read","catalog.write"]);',
              'catalog.read({}); await catalog.write({});',
              'finish("done");',
            ][turn - 1],
          },
        ],
      };
    },
  });
  const agent = createInterfaceAgent({
    arm: 'interface-code',
    ai,
    outputTokens: 1024,
    timeoutMs: 10000,
    fatal: () => false,
    onTurn: () => {},
    functions: [
      fn('read')
        .namespace('catalog')
        .description('Read')
        .handler(async () => {
          calls.push('read');
          await new Promise((resolve) => setTimeout(resolve, 10));
          return 'new route';
        })
        .build(),
      fn('write')
        .namespace('catalog')
        .description('Write')
        .handler(() => {
          calls.push('write');
          return 'written';
        })
        .build(),
    ],
  });
  try {
    await agent.forward({ task: 'Read.' }, new AbortController().signal);
    expect(calls).toEqual(['read']);
  } finally {
    await agent.close();
  }
});

it('allows identical independent batches under one shared output budget', async () => {
  const outputs: string[] = [];
  for (const arm of interfaceArms) {
    const called: number[] = [];
    let turn = 0;
    const ai = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async (request) => {
        turn++;
        if (turn === 3) {
          expect(called).toEqual([1, 2]);
          expect(JSON.stringify(request.chatPrompt)).toContain('results.r2');
        }
        const native = arm === 'interface-native';
        const calls =
          turn === 1
            ? [{ name: 'discover', params: { names: ['catalog.read'] } }]
            : turn === 2
              ? [1, 2].map((value) => ({
                  name: 'catalog__read',
                  params: { value },
                }))
              : [{ name: 'finish', params: { answer: 'done' } }];
        return {
          results: [
            {
              index: 0,
              finishReason: 'stop',
              ...(native
                ? {
                    functionCalls: calls.map((call, index) => ({
                      id: `${turn}-${index}`,
                      type: 'function' as const,
                      function: call,
                    })),
                  }
                : {
                    content:
                      turn === 1
                        ? 'await discover(["catalog.read"]);'
                        : turn === 2
                          ? 'var values = await batch([{name:"catalog.read",args:{value:1}},{name:"catalog.read",args:{value:2}}]);'
                          : 'finish("done");',
                  }),
            },
          ],
        };
      },
    });
    const agent = createInterfaceAgent({
      arm,
      ai,
      outputTokens: 1024,
      timeoutMs: 10000,
      fatal: () => false,
      onTurn: (t) => {
        if (t.turn === 2) outputs.push(t.output);
      },
      functions: [
        fn('read')
          .namespace('catalog')
          .description('Read an independent record')
          .arg('value', f.number())
          .handler(({ value }) => {
            called.push(value);
            return { value, body: 'z'.repeat(4000) };
          })
          .build(),
      ],
    });
    try {
      await agent.forward(
        { task: 'Read both records.' },
        new AbortController().signal
      );
    } finally {
      await agent.close();
    }
  }
  expect(outputs[0]).toEqual(outputs[1]);
  expect(outputs[0]!.length).toBeLessThanOrEqual(3000);
});

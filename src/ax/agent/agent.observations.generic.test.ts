import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { f, fn } from '../dsp/sig.js';
import { AxJSRuntime } from '../funcs/jsRuntime.js';
import {
  buildExecutionHelpers,
  type ExecutionHelperDeps,
} from './agentInternal/runtimeExecutionHelpers.js';
import { wrapFunction } from './agentInternal/runtimeGlobals.js';
import { TurnObservations } from './agentInternal/turnObservations.js';
import { agent } from './index.js';
import type { AxCodeRuntime, AxCodeSession } from './rlm.js';

it.each([undefined, 'checkpointed', 'lean'] as const)(
  'observes a bare awaited tool result without a logging correction under %s context',
  async (preset) => {
    const calls: string[] = [];
    let executorTurns = 0;
    const model = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        const system = String(chatPrompt[0]?.content ?? '');
        const prompt = String(chatPrompt[1]?.content ?? '');
        let content: string;
        if (system.includes('You (`distiller`)')) {
          content =
            'Javascript Code: await final("Apply the account update", {})';
        } else if (system.includes('You (`executor`)')) {
          executorTurns++;
          if (executorTurns === 1) {
            content =
              'Javascript Code: const account = await accounts.read({});';
          } else {
            expect(executorTurns).toBe(2);
            expect(prompt).toContain('Use the replacement account new-account');
            expect(prompt).not.toContain('[POLICY]');
            content = `Javascript Code: const updated = await accounts.update({ id: 'new-account', revision: account.revision }); await final('Report the update', { updated });`;
          }
        } else {
          content = 'Answer: Updated the replacement account.';
        }
        return {
          results: [{ index: 0, content, finishReason: 'stop' }],
          modelUsage: {
            ai: 'mock',
            model: 'mock',
            tokens: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          },
        };
      },
    });
    const read = fn('read')
      .namespace('accounts')
      .description('Read the current account and any migration notice')
      .handler(() => {
        calls.push('read');
        return {
          revision: 7,
          note: 'Use the replacement account new-account for this update.',
        };
      })
      .build();
    const update = fn('update')
      .namespace('accounts')
      .description('Update the specified account at its expected revision')
      .arg('id', f.string())
      .arg('revision', f.number())
      .resultPolicy('data')
      .handler(({ id, revision }) => {
        calls.push(`update:${id}:${revision}`);
        return { updated: true };
      })
      .build();
    const assistant = agent('task:string -> answer:string', {
      functions: [read, update],
      directResponse: 'off',
      contextFields: [],
      maxTurns: 2,
      ...(preset ? { contextPolicy: { preset } } : {}),
    });

    await assistant.forward(model, { task: 'Read and update the account.' });

    expect(executorTurns).toBe(2);
    expect(calls).toEqual(['read', 'update:new-account:7']);
  }
);

function executionHelpers(
  observations: TurnObservations,
  execute: AxCodeSession['execute'],
  executeWithStatus?: AxCodeSession['executeWithStatus'],
  options?: Partial<
    Pick<
      ExecutionHelperDeps,
      | 'effectiveAbortSignal'
      | 'completionState'
      | 'detectCompletionSignalCalls'
      | 'waitForCompletionSignal'
    >
  >
) {
  const session: AxCodeSession = {
    execute,
    executeWithStatus,
    patchGlobals: async () => {},
    close: () => {},
  };
  return buildExecutionHelpers({
    shouldBubbleUserError: () => false,
    sessionRef: { current: session },
    protectedRuntimeNames: [],
    completionState: { payload: undefined },
    getMaxRuntimeChars: () => 400,
    waitForCompletionSignal: async () => {},
    detectCompletionSignalCalls: false,
    createSession: () => session,
    ...options,
    observations,
  });
}

describe('bounded observation feedback', () => {
  it('ignores a real tool wrapper result that arrives after its runtime generation ended', async () => {
    const observations = new TurnObservations();
    const recorded: string[] = [];
    let settle!: (value: string) => void;
    const read = fn('read')
      .description('Read a record asynchronously')
      .handler(
        () =>
          new Promise<string>((resolve) => {
            settle = resolve;
          })
      )
      .build();
    const wrapped = wrapFunction(
      read,
      undefined,
      undefined,
      undefined,
      'records.read',
      (call) => recorded.push(call.qualifiedName),
      'external',
      undefined,
      undefined,
      undefined,
      observations
    );
    const pending = wrapped({});
    observations.invalidate();
    observations.recordResult('records.current', 'current result');
    settle('late result from old execution');
    await pending;
    expect(observations.render(400)).toContain('current result');
    expect(observations.render(400)).not.toContain('late result');
    expect(recorded).toEqual([]);
    observations.invalidate();
    expect(() => observations.assertCanAct()).not.toThrow();
  });

  it('preserves a trailing field after a large data field without semantic key rules', () => {
    const observations = new TurnObservations();
    observations.recordResult('records.read', {
      rows: Array.from({ length: 10_000 }, (_, index) => ({
        id: index,
        value: 'payload',
      })),
      detail: 'Use the replacement account new-account.',
    });
    const rendered = observations.render(400, 'unrelated output '.repeat(1000));
    expect(rendered).toContain('"rows":');
    expect(rendered).toContain('"detail":');
    expect(rendered).toContain('Use the replacement account new-account.');
    expect(rendered.length).toBeLessThanOrEqual(400);
  });

  it('keeps small structured results intact', () => {
    const observations = new TurnObservations();
    observations.recordResult('records.read', { id: 'a', count: 2 });
    expect(observations.render(400)).toContain(
      JSON.stringify({ id: 'a', count: 2 }, null, 2)
    );
  });

  it('invalidates pending work without allowing late results or discovery to cross generations', async () => {
    const observations = new TurnObservations();
    const oldGeneration = observations.captureGeneration();
    const finish = observations.beginCall();
    const waiting = observations.waitForPending();
    observations.invalidate();
    await waiting;
    observations.recordResult('records.read', 'stale result', oldGeneration);
    observations.finishDiscovery(oldGeneration);
    finish();
    expect(observations.render(400)).toBe('');
    expect(() => observations.assertCanAct()).not.toThrow();
    observations.recordResult(
      'records.read',
      'current result',
      observations.captureGeneration()
    );
    expect(observations.render(400)).toContain('current result');
  });

  it('blocks a same-name second call until the pending observation is reviewed', () => {
    const observations = new TurnObservations();
    const finish = observations.beginCall();
    expect(() => observations.assertCanAct('records.read')).toThrow();
    finish();
  });

  it.each(['timeout', 'restart', 'abort'] as const)(
    'invalidates late custom runtime results after %s',
    async (reason) => {
      const observations = new TurnObservations();
      const controller = new AbortController();
      let lateResult!: () => void;
      let executions = 0;
      const helpers = executionHelpers(
        observations,
        async () => {
          if (++executions > 1) return 'fresh session';
          const generation = observations.captureGeneration();
          const finish = observations.beginCall();
          lateResult = () => {
            observations.recordResult(
              'records.read',
              'stale result',
              generation
            );
            finish();
          };
          if (reason === 'abort') controller.abort(new Error('Stopped'));
          throw new Error(
            reason === 'timeout'
              ? 'Execution timed out'
              : reason === 'restart'
                ? 'Session is closed'
                : 'Aborted'
          );
        },
        undefined,
        { effectiveAbortSignal: controller.signal }
      );
      if (reason === 'abort')
        await expect(helpers.executeActorCode('ignored')).rejects.toThrow();
      else await helpers.executeActorCode('ignored');
      lateResult();
      await observations.waitForPending();
      expect(observations.render(400)).toBe('');
      expect(() => observations.assertCanAct()).not.toThrow();
    }
  );

  it('retains completed sibling results when a host requests guidance', async () => {
    const observations = new TurnObservations();
    const completionState: ExecutionHelperDeps['completionState'] = {
      payload: undefined,
    };
    const helpers = executionHelpers(
      observations,
      async () => {
        observations.recordResult('records.read', 'Already read record 7.');
        completionState.payload = {
          type: 'guide_agent',
          guidance: 'Use a different input',
          triggeredBy: 'records.update',
        };
        return '(no output)';
      },
      undefined,
      { completionState }
    );
    const result = await helpers.executeActorCode('ignored');
    expect(result.output).toContain('Already read record 7.');
    expect(result.output).toContain('Guidance recorded');
    expect(result.kind).toBe('success');
  });

  it.each(['result', 'pause', 'error'] as const)(
    'retains observation feedback after a closed session retries with %s',
    async (outcome) => {
      const observations = new TurnObservations();
      let calls = 0;
      const helpers = executionHelpers(observations, async () => {
        if (++calls === 1) throw new Error('Session is closed');
        const finish = observations.beginCall();
        setTimeout(() => {
          observations.recordResult('records.read', 'Use new-record.');
          finish();
        }, 5);
        if (outcome === 'pause') observations.assertCanAct();
        if (outcome === 'error') throw new Error('Retry computation failed');
        return '(no output)';
      });
      const result = await helpers.executeActorCode('ignored');
      expect(calls).toBe(2);
      expect(result.kind).toBe(outcome === 'error' ? 'rejected' : 'success');
      expect(result.paused).toBe(outcome === 'pause');
      expect(result.inventory).toBe('refresh');
      expect(result.output).toContain('Use new-record.');
      expect(result.output).toContain('runtime was restarted');
      if (outcome === 'error')
        expect(result.output).toContain('Retry computation failed');
    }
  );

  it('keeps fresh evidence visible within one budget despite large stdout', () => {
    const observations = new TurnObservations();
    observations.recordResult(
      'records.read',
      'The requested record moved to new-record.'
    );
    const rendered = observations.render(300, 'unrelated output '.repeat(1000));
    expect(rendered).toContain('The requested record moved to new-record.');
    expect(rendered.length).toBeLessThanOrEqual(300);
    expect(observations.render(20).length).toBeLessThanOrEqual(20);
  });

  it('includes identical stdout and tool result evidence only once', () => {
    const observations = new TurnObservations();
    observations.recordResult('records.read', 'Use new-record.');
    const rendered = observations.render(300, 'Use new-record.');
    expect(rendered.match(/Use new-record\./g)).toHaveLength(1);
  });

  it('preserves a meaningful error that mentions an observation pause', async () => {
    const observations = new TurnObservations();
    observations.recordResult('records.read', 'Use new-record.');
    expect(() => observations.assertCanAct()).toThrow();
    const helpers = executionHelpers(
      observations,
      async () => '',
      async () => ({
        value:
          'TypeError: AxAgentObservationRequired was caught, but record.id is missing',
        isError: true,
      })
    );
    const result = await helpers.executeActorCode('ignored');
    expect(result.kind).toBe('codeError');
    expect(result.paused).toBe(true);
    expect(result.output).toContain('TypeError:');
    expect(result.output).toContain('record.id is missing');
    expect(result.output).toContain('Use new-record.');
    expect(result.output.length).toBeLessThanOrEqual(400);
  });

  it.each(['actor', 'test'] as const)(
    'settles pending inspection before returning %s feedback from a custom runtime',
    async (mode) => {
      const observations = new TurnObservations();
      const helpers = executionHelpers(observations, async () => {
        const finish = observations.beginCall();
        setTimeout(() => {
          observations.recordResult('records.read', 'Use new-record.');
          finish();
        }, 5);
        return '(no output)';
      });
      const result =
        mode === 'actor'
          ? (await helpers.executeActorCode('ignored')).output
          : await helpers.executeTestCode('ignored');
      expect(result).toContain('Use new-record.');
    }
  );

  it.each(['actor', 'test'] as const)(
    'retains completed inspection when a custom runtime rejects in %s mode',
    async (mode) => {
      const observations = new TurnObservations();
      const helpers = executionHelpers(observations, async () => {
        const finish = observations.beginCall();
        setTimeout(() => {
          observations.recordResult('records.read', 'Use new-record.');
          finish();
        }, 5);
        throw new Error('Computation failed after starting the read');
      });
      if (mode === 'actor') {
        const result = await helpers.executeActorCode('ignored');
        expect(result.kind).toBe('rejected');
        expect(result.output).toContain('Use new-record.');
        expect(result.output).toContain('Computation failed');
      } else {
        await expect(helpers.executeTestCode('ignored')).rejects.toThrow(
          'Use new-record.'
        );
      }
    }
  );

  it.each(['actor', 'test'] as const)(
    'returns pending observation evidence after a custom runtime pause in %s mode',
    async (mode) => {
      const observations = new TurnObservations();
      const helpers = executionHelpers(observations, async () => {
        const finish = observations.beginCall();
        setTimeout(() => {
          observations.recordResult('records.read', 'Use new-record.');
          finish();
        }, 5);
        observations.assertCanAct();
      });
      if (mode === 'actor') {
        const result = await helpers.executeActorCode('ignored');
        expect(result.kind).toBe('success');
        expect(result.paused).toBe(true);
        expect(result.output).toContain('Use new-record.');
      } else {
        expect(await helpers.executeTestCode('ignored')).toContain(
          'Use new-record.'
        );
      }
    }
  );
});

describe('interrupted actor turns', () => {
  it.each([false, true])(
    'awaits a deferred final signal (restarted: %s)',
    async (restart) => {
      const completionState: ExecutionHelperDeps['completionState'] = {
        payload: undefined,
      };
      let attempts = 0;
      const helpers = executionHelpers(
        new TurnObservations(),
        async () => {
          if (++attempts === 1 && restart) throw new Error('Session is closed');
          return '[object Promise]';
        },
        undefined,
        {
          completionState,
          detectCompletionSignalCalls: true,
          waitForCompletionSignal: async () => {
            completionState.payload = { type: 'final', args: ['done', {}] };
          },
        }
      );
      const result = await helpers.executeActorCode('final("done", {})');
      expect(attempts).toBe(restart ? 2 : 1);
      expect(completionState.payload?.type).toBe('final');
      expect(result.result).toBeUndefined();
      expect(result.output).not.toContain('[object Promise]');
    }
  );

  it.each([false, true])(
    'propagates runtime cancellation (restarted: %s)',
    async (restart) => {
      let attempts = 0;
      const cancelled = new Error('Aborted by caller');
      const helpers = executionHelpers(new TurnObservations(), async () => {
        if (++attempts === 1 && restart) throw new Error('Session is closed');
        throw cancelled;
      });
      await expect(helpers.executeActorCode('read()')).rejects.toBe(cancelled);
      expect(attempts).toBe(restart ? 2 : 1);
    }
  );

  it('tries a closed session only once more before dispatch', async () => {
    let attempts = 0;
    const helpers = executionHelpers(new TurnObservations(), async () => {
      attempts++;
      throw new Error('Session is closed');
    });
    const result = await helpers.executeActorCode('read()');
    expect(attempts).toBe(2);
    expect(result.inventory).toBe('clear');
    expect(result.output).toContain('Session is closed');
  });

  it('preserves the previous inventory if the runtime rejects a snippet before execution', async () => {
    const helpers = executionHelpers(new TurnObservations(), async () => {
      throw new SyntaxError('Invalid snippet');
    });
    const result = await helpers.executeActorCode('let =');
    expect(result.kind).toBe('rejected');
    expect(result.inventory).toBe('preserve');
  });

  it('keeps the receipt if a replacement session closes after dispatch', async () => {
    const observations = new TurnObservations();
    let attempts = 0;
    const helpers = executionHelpers(observations, async () => {
      if (++attempts > 1) {
        observations.markDispatched('ledger.post');
        observations.recordResult('ledger.post', 'receipt-42');
      }
      throw new Error('Session is closed');
    });
    const result = await helpers.executeActorCode('await ledger.post({})');
    expect(attempts).toBe(2);
    expect(result.kind).toBe('interrupted');
    expect(result.inventory).toBe('clear');
    expect(result.output).toContain('receipt-42');
    expect(result.output).toContain('Verify external state');
  });

  it('only reports a blocked action when one was attempted', () => {
    const observations = new TurnObservations();
    observations.recordResult('records.read', { next: 'new' });
    const success = observations.render(400);
    expect(success).toContain('new');
    expect(success).not.toMatch(/blocked|paused|reuse assigned/i);
    expect(() => observations.assertCanAct('ledger.post')).toThrow();
    expect(observations.render(400)).toContain('paused before ledger.post');
  });

  it('does not count a burst of blocked siblings against an in-flight inspection', () => {
    const observations = new TurnObservations();
    let stops = 0;
    observations.onRepeatedBlock = () => {
      stops++;
    };
    const finish = observations.beginCall();
    for (let i = 0; i < 40; i++)
      expect(() => observations.assertCanAct()).toThrow();
    finish();
    observations.recordResult('ledger.post', 'posted');
    expect(() => observations.assertCanAct()).toThrow();
    expect(stops).toBe(0);
    expect(observations.render(400)).toContain('posted');
  });

  it.each([
    ['inspect', 'Session is closed'],
    ['data', 'Session is closed'],
    ['inspect', 'Execution timed out'],
    ['data', 'Execution timed out'],
  ] as const)(
    'does not repeat a dispatched %s tool on %s',
    async (policy, interruption) => {
      const observations = new TurnObservations();
      let writes = 0;
      const post = wrapFunction(
        fn('post')
          .description('Post a transaction')
          .resultPolicy(policy)
          .handler(() => ({ number: ++writes }))
          .build(),
        undefined,
        undefined,
        undefined,
        'ledger.post',
        undefined,
        'external',
        undefined,
        undefined,
        undefined,
        observations
      );
      const helpers = executionHelpers(observations, async () => {
        await post({});
        if (writes === 1) throw new Error(interruption);
        return 'replayed';
      });
      const result = await helpers.executeActorCode('await ledger.post({})');
      expect(writes).toBe(1);
      expect(result.kind).toBe('interrupted');
      expect(result.output).toContain('ledger.post');
      expect(result.output).toContain('Verify');
      if (policy === 'inspect') expect(result.output).toContain('number');
      expect(result.output).not.toContain('Reuse assigned values');
      expect(result.output.length).toBeLessThanOrEqual(400);
      expect(observations.hasObservations()).toBe(false);
    }
  );
  it('does not repeat a write whose result is still pending when the session closes', async () => {
    const observations = new TurnObservations();
    let writes = 0;
    let resolve!: () => void;
    const pending = new Promise<void>((finish) => {
      resolve = finish;
    });
    const post = wrapFunction(
      fn('post')
        .description('Post a transaction')
        .handler(async () => {
          writes++;
          await pending;
          return 'settled';
        })
        .build(),
      undefined,
      undefined,
      undefined,
      'ledger.post',
      undefined,
      'external',
      undefined,
      undefined,
      undefined,
      observations
    );
    const calls: Promise<unknown>[] = [];
    const helpers = executionHelpers(observations, async () => {
      calls.push(post({}));
      if (calls.length > 1) resolve();
      throw new Error('Session is closed');
    });
    const result = await helpers.executeActorCode('ledger.post({})');
    resolve();
    await Promise.all(calls);
    expect(writes).toBe(1);
    expect(result.kind).toBe('interrupted');
    expect(observations.hasObservations()).toBe(false);
  });
});

it('reconciles an interrupted batch with a real worker without issuing the write twice', async () => {
  const js = new AxJSRuntime();
  let disconnected = false;
  const runtime: AxCodeRuntime = {
    language: 'JavaScript',
    getUsageInstructions: () => js.getUsageInstructions(),
    createSession(globals, options) {
      const session = js.createSession(globals, options);
      const execute = session.executeWithStatus!.bind(session);
      session.executeWithStatus = async (code, opts) => {
        const outcome = await execute(code, opts);
        if (!disconnected && code.includes('await batch(')) {
          disconnected = true;
          session.close();
          throw new Error('Session is closed');
        }
        return outcome;
      };
      return session;
    },
  };
  const calls: string[] = [];
  const prompts: string[] = [];
  const program = agent('task:string -> answer:string', {
    runtime,
    directResponse: 'off',
    functionDiscovery: false,
    maxTurns: 4,
    functions: [
      fn('post')
        .description('Post the transaction')
        .handler(() => {
          calls.push('post');
          return { receipt: 'receipt-91' };
        })
        .build(),
      fn('check')
        .description('Verify external status')
        .handler(() => {
          calls.push('check');
          return { posted: true };
        })
        .build(),
    ],
  });
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      const system = String(chatPrompt[0]?.content);
      let content = 'Answer: posted';
      if (system.includes('You (`distiller`)'))
        content = 'Javascript Code: await final(inputs.task,{})';
      else if (system.includes('You (`executor`)')) {
        prompts.push(JSON.stringify(chatPrompt.slice(1)));
        const code = [
          'var previousCursor = ["stale","cursor"].join("-"); console.log("ready");',
          'var items=await batch([{name:"utils.post",args:{}}]);',
          'var verified=await utils.check({});',
          'await final("Report the status",{verified})',
        ][prompts.length - 1];
        content = `Javascript Code: ${code}`;
      }
      return {
        results: [{ content, index: 0, finishReason: 'stop' as const }],
      };
    },
  });
  await expect(program.forward(ai, { task: 'Post once' })).resolves.toEqual({
    answer: 'posted',
  });
  expect(disconnected).toBe(true);
  expect(calls).toEqual(['post', 'check']);
  expect(prompts[1]).toContain('stale-cursor');
  expect(prompts[2]).not.toContain('stale-cursor');
  expect(prompts[2]).toContain('receipt-91');
  expect(prompts[2]).toContain('Verify external state');
});

it('stops a worker that catches the inspection pause in a retry loop', async () => {
  const observations = new TurnObservations();
  const js = new AxJSRuntime({ timeout: 1800 });
  let attempts = 0;
  let reads = 0;
  const read = wrapFunction(
    fn('next')
      .description('Read the next record')
      .resultPolicy('data')
      .handler(() => {
        reads++;
        throw new Error('Temporary read failure');
      })
      .build(),
    undefined,
    undefined,
    undefined,
    'ledger.next',
    undefined,
    'external',
    undefined,
    undefined,
    undefined,
    observations
  );
  const createSession = () =>
    js.createSession({
      next: () => {
        attempts++;
        return read({});
      },
    });
  const sessionRef = { current: createSession() };
  const helpers = buildExecutionHelpers({
    shouldBubbleUserError: () => false,
    sessionRef,
    protectedRuntimeNames: [],
    completionState: { payload: undefined },
    getMaxRuntimeChars: () => 600,
    waitForCompletionSignal: async () => {},
    detectCompletionSignalCalls: false,
    createSession,
    observations,
  });
  try {
    const result = await helpers.executeActorCode(
      'while(true) { try { await next(); break } catch {} }'
    );
    expect(reads).toBe(1);
    expect(attempts).toBeLessThan(100);
    expect(result.kind).toBe('interrupted');
    expect(result.output).toContain('Temporary read failure');
    expect(result.output).toContain('blocked');
    expect(result.output).not.toContain('Execution timed out');
    const recovery = await helpers.executeActorCode('42');
    expect(recovery.kind).toBe('success');
    expect(recovery.result).toBe(42);
  } finally {
    helpers.dispose();
    sessionRef.current.close();
  }
});

describe('runtime state after a tool error', () => {
  it.each([
    ['checkpointed', 'Page temporarily unavailable'],
    ['adaptive', 'Page temporarily unavailable'],
    ['lean', 'Page temporarily unavailable'],
    ['full', 'Page temporarily unavailable'],
    ['checkpointed', 'Session is closed'],
    ['checkpointed', 'Execution timed out'],
  ] as const)(
    'resumes two interrupted reads under %s when the tool reports %s',
    async (preset, failure) => {
      const calls: string[] = [];
      const writes: number[] = [];
      const prompts: string[] = [];
      const read = fn('page')
        .description('Read a page at the specified cursor.')
        .arg('cursor', f.string())
        .resultPolicy('data')
        .handler(({ cursor }) => {
          calls.push(cursor);
          if (calls.length === 2 || calls.length === 4)
            throw new Error(failure);
          return {
            next:
              cursor === 'start'
                ? 'opaque-one'
                : cursor === 'opaque-one'
                  ? 'opaque-two'
                  : null,
            amount: 17,
          };
        })
        .build();
      const submit = fn('submit')
        .description('Post the total once.')
        .arg('total', f.number())
        .handler(({ total }) => {
          writes.push(total);
          return { receipt: 'receipt-ok' };
        })
        .build();
      const loop = `while (pageCursor !== null) {
        const page = await utils.page({cursor: pageCursor});
        total += page.amount;
        pageCursor = page.next;
      }
      const receipt = await utils.submit({total});`;
      const model = new AxMockAIService<string>({
        features: { functions: false, streaming: false },
        chatResponse: async ({ chatPrompt }) => {
          const system = String(chatPrompt[0]?.content);
          let content = 'Answer: recorded';
          if (system.includes('You (`distiller`)'))
            content = 'Javascript Code: await final(inputs.task, {})';
          else if (system.includes('You (`executor`)')) {
            prompts.push(JSON.stringify(chatPrompt.slice(1)));
            const code = [
              `let pageCursor = "start"; let total = 0; ${loop}`,
              loop,
              loop,
              'await final("Confirm the receipt", {receipt});',
            ][prompts.length - 1];
            content = `Javascript Code: ${code}`;
          }
          return {
            results: [{ content, index: 0, finishReason: 'stop' as const }],
          };
        },
      });
      const program = agent('task:string -> answer:string', {
        functions: [read, submit],
        directResponse: 'off',
        functionDiscovery: false,
        contextPolicy: { preset },
        maxTurns: 4,
      });
      await program.forward(model, { task: 'Post the total once.' });
      expect(calls).toEqual([
        'start',
        'opaque-one',
        'opaque-one',
        'opaque-two',
        'opaque-two',
      ]);
      expect(writes).toEqual([51]);
      expect(prompts[3]).toContain('receipt-ok');
      for (const [index, cursor] of [
        [1, 'opaque-one'],
        [2, 'opaque-two'],
      ] as const) {
        const prompt = prompts[index]!;
        expect(prompt).toContain(failure);
        expect(prompt).not.toContain('runtime was restarted');
        if (preset === 'full') {
          expect(prompt).not.toContain('Live Runtime State:');
          continue;
        }
        const summary = prompt.split('Live Runtime State:').at(-1);
        expect(summary).toContain(cursor);
        expect(summary).not.toContain('via utils.page');
        expect(summary).toContain(String(index * 17));
        if (index === 2) expect(summary).not.toContain('opaque-one');
      }
    }
  );

  it('stops asking for a retry after the same inspection succeeds', async () => {
    let attempts = 0;
    const prompts: string[] = [];
    const page = fn('page')
      .description('Read a page.')
      .arg('key', f.string())
      .handler(({ key }) => {
        if (++attempts === 1) throw new Error('Please retry this key.');
        return { key, receipt: 'confirmed' };
      })
      .build();
    const program = agent('task:string -> answer:string', {
      functions: [page],
      directResponse: 'off',
      functionDiscovery: false,
      maxTurns: 3,
    });
    const model = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        const system = String(chatPrompt[0]?.content);
        let content = 'Answer: confirmed';
        if (system.includes('You (`distiller`)'))
          content = 'Javascript Code: await final(inputs.task, {})';
        else if (system.includes('You (`executor`)')) {
          prompts.push(JSON.stringify(chatPrompt.slice(1)));
          content =
            prompts.length === 3
              ? 'Javascript Code: await final("Report receipt", {page});'
              : 'Javascript Code: var page = await utils.page({key:"one"});';
        }
        return {
          results: [{ content, index: 0, finishReason: 'stop' as const }],
        };
      },
    });
    await program.forward(model, { task: 'Read the first page.' });
    expect(attempts).toBe(2);
    expect(prompts[1]).toContain('Please retry this key.');
    expect(prompts[2]).not.toContain('Please retry this key.');
    expect(prompts[2]).toContain('utils.page succeeded on turn 2');
    expect(prompts[2]).toContain('confirmed');
  });
});

it('keeps the last successful object usable across a failed reassignment and a checkpoint', async () => {
  const calls: string[] = [];
  const checkpoints: number[] = [];
  const prompts: string[] = [];
  let index = 0;
  let failed = false;
  const read = fn('advance')
    .namespace('records')
    .description('Advance from the supplied revision.')
    .arg('revision', f.string())
    .returnsField('revision', f.string())
    .returnsField('note', f.string())
    .handler(({ revision }) => {
      calls.push(revision);
      if (revision !== `id-${index}`) throw new Error('Stale revision');
      if (index === 7 && !failed) {
        failed = true;
        throw new Error('Read interrupted before advancing');
      }
      index++;
      return { revision: `id-${index}`, note: `entry ${index} `.repeat(280) };
    })
    .build();
  const publish = fn('publish')
    .namespace('records')
    .description('Publish using the original and current revisions.')
    .arg('first', f.string())
    .arg('last', f.string())
    .handler(({ first, last }) => {
      calls.push(`publish ${first} ${last}`);
      return { receipt: 'confirmed' };
    })
    .build();
  // One independent action can be checkpointed. Every other read needs
  // the preceding result, including the retry after the failed assignment.
  const advance =
    'var record = await records.advance({revision: record.revision})';
  const script = [
    'console.log("Inspect the queue")',
    'var record = await records.advance({revision:"id-0"})',
    `var initial = record; ${advance}`,
    ...Array(10).fill(advance),
    'var receipt = await records.publish({first: initial.revision, last: record.revision})',
    'await final("Report", {receipt})',
  ];
  const model = new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }) => {
      const system = String(chatPrompt[0]?.content);
      let content = 'Answer: confirmed';
      if (system.includes('You (`distiller`)'))
        content = 'Javascript Code: await final(inputs.task, {})';
      else if (system.includes('trajectory summarizer'))
        content = 'Checkpoint Summary: Continue reading saved revisions.';
      else if (system.includes('You (`executor`)')) {
        prompts.push(
          chatPrompt
            .slice(1)
            .map((m) => String(m.content))
            .join('\n')
        );
        content = `Javascript Code: ${script[prompts.length - 1]}`;
      }
      return {
        results: [{ content, index: 0, finishReason: 'stop' as const }],
      };
    },
  });
  const program = agent('task:string -> answer:string', {
    functions: [read, publish],
    directResponse: 'off',
    functionDiscovery: false,
    contextPolicy: { preset: 'checkpointed', budget: 'compact' },
    maxTurns: script.length,
    onContextEvent: (event) => {
      if (event.kind === 'checkpoint_created' && event.stage === 'executor')
        checkpoints.push(event.turn);
    },
  });
  await program.forward(model, { task: 'Read 11 revisions and publish once.' });
  const expected = Array.from({ length: 11 }, (_, i) => `id-${i}`);
  expected.splice(7, 0, 'id-7');
  expect(calls).toEqual([...expected, 'publish id-1 id-11']);
  expect(checkpoints.some((turn) => turn < 14)).toBe(true);
  expect(prompts[9]).toContain('Read interrupted before advancing');
  expect(prompts[9]).toContain('record: object');
  expect(prompts.at(-2)).toContain('id-11');
  expect(prompts.at(-2)).toContain('record.revision');
  expect(prompts.at(-1)).toContain('confirmed');
});

it.each([true, false])(
  'keeps only the changes reached before an interrupted read (append first: %s)',
  async (appendFirst) => {
    const calls: string[] = [];
    const prompts: string[] = [];
    const read = fn('read')
      .namespace('desk')
      .description('Read one record.')
      .arg('key', f.string())
      .handler(({ key }) => {
        calls.push(key);
        if (calls.length === 2) throw new Error('Read interrupted');
        return { key };
      })
      .build();
    const append = 'rows.push(row.key);';
    const advance = 'row = await desk.read({key:"second"});';
    const steps = [
      'var rows = []; var row = await desk.read({key:"first"});',
      appendFirst ? append + advance : advance + append,
      appendFirst ? advance + append : append + advance + append,
      'await final("Report", {rows})',
    ];
    const model = new AxMockAIService({
      features: { functions: false, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        const system = String(chatPrompt[0]?.content);
        let content = 'Answer: confirmed';
        if (system.includes('You (`distiller`)'))
          content = 'Javascript Code: await final(inputs.task,{})';
        if (system.includes('You (`executor`)')) {
          prompts.push(
            chatPrompt
              .slice(1)
              .map((m) => m.content)
              .join('\n')
          );
          content = `Javascript Code: ${steps[prompts.length - 1]}`;
        }
        return {
          results: [{ content, index: 0, finishReason: 'stop' as const }],
        };
      },
    });
    const program = agent('task:string -> answer:string', {
      functions: [read],
      functionDiscovery: false,
      directResponse: 'off',
      maxTurns: 4,
    });
    await program.forward(model, { task: 'Read two records once.' });
    expect(calls).toEqual(['first', 'second', 'second']);
    expect(prompts[2]).toContain('Read interrupted');
    expect(prompts[2]).toContain(
      appendFirst ? 'rows: array (1 items)' : 'rows: array (0 items)'
    );
    expect(program.getState()?.runtimeBindings?.rows).toEqual([
      'first',
      'second',
    ]);
  }
);

import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { f, fn } from '../dsp/sig.js';
import {
  buildExecutionHelpers,
  type ExecutionHelperDeps,
} from './agentInternal/runtimeExecutionHelpers.js';
import { wrapFunction } from './agentInternal/runtimeGlobals.js';
import { TurnObservations } from './agentInternal/turnObservations.js';
import { agent } from './index.js';
import type { AxCodeSession } from './rlm.js';

it.each([undefined, 'checkpointed', 'lean'] as const)(
  'observes a bare awaited tool result without a logging correction under %s context',
  async (preset) => {
    const calls: string[] = [];
    let executorTurns = 0;
    const model = new AxMockAIService({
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
    Pick<ExecutionHelperDeps, 'effectiveAbortSignal' | 'completionState'>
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
      undefined,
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
    observations.reset();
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
    const finish = observations.beginCall('records.read');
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
          const finish = observations.beginCall('records.read');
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
        const finish = observations.beginCall('records.read');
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
      expect(result.kind === 'rejected').toBe(outcome === 'error');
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
        const finish = observations.beginCall('records.read');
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
        const finish = observations.beginCall('records.read');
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
        const finish = observations.beginCall('records.read');
        setTimeout(() => {
          observations.recordResult('records.read', 'Use new-record.');
          finish();
        }, 5);
        observations.assertCanAct();
      });
      if (mode === 'actor') {
        const result = await helpers.executeActorCode('ignored');
        expect(result.kind).toBe('success');
        expect(result.output).toContain('Use new-record.');
      } else {
        expect(await helpers.executeTestCode('ignored')).toContain(
          'Use new-record.'
        );
      }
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
});

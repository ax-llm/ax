import { afterEach, describe, expect, it, vi } from 'vitest';
import { Meter, runTask } from '../../examples/agent-harness-eval.js';
import type { HarnessTask } from '../../examples/agent-harness-fixtures.js';
import { AxMockAIService } from '../ai/mock/api.js';
import type { AxChatRequest, AxChatResponse } from '../ai/types.js';
import { f, fn } from '../dsp/sig.js';

const calls = (
  entries: { id: string; name: string; args: Record<string, unknown> }[]
): AxChatResponse => ({
  results: [
    {
      index: 0,
      finishReason: 'function_call',
      functionCalls: entries.map(({ id, name, args }) => ({
        id,
        type: 'function',
        function: { name, params: JSON.stringify(args) },
      })),
    },
  ],
});

const done = (): AxChatResponse => ({
  results: [{ index: 0, finishReason: 'stop', content: 'Answer: confirmed' }],
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('experimental harness evaluation integrity', () => {
  it('declares asynchronous host results in the code tool schema sent to the model', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let providerDescription: string | undefined;
    const task: HarnessTask = {
      id: 'documented-async-contract',
      create: () => ({
        task: 'Confirm the available interface.',
        functions: [
          fn('read')
            .description('Read the current status.')
            .handler(() => ({ status: 'ready' }))
            .build(),
        ],
        judge: (answer) => ({ answer: answer === 'confirmed' }),
      }),
    };
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async (request) => {
        const codeTool = request.functions?.find(
          (tool) => tool.name === 'run_code'
        );
        providerDescription = codeTool?.description;
        return done();
      },
    });
    const result = await runTask(
      { label: 'offline', llm },
      task,
      'code',
      'full',
      0
    );
    expect(result.failure).toBeUndefined();
    expect(result.success).toBe(true);
    expect(providerDescription).toMatch(
      /host (?:tool )?functions[^.]*\bPromises?\b/i
    );
    expect(providerDescription).toMatch(/\bawait\b/);
  });

  it('documents the unwrapped hybrid result shape and makes it accessible to code', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let request = 0;
    const task: HarnessTask = {
      id: 'documented-hybrid-result-contract',
      create: () => ({
        task: 'Add the amounts in the returned rows.',
        functions: [
          fn('read')
            .description('Read the available numeric rows.')
            .returns(f.object({ rows: f.number().array() }))
            .handler(() => ({ rows: [7, 9] }))
            .build(),
        ],
        judge: (answer) => ({ answer: answer === 'confirmed' }),
      }),
    };
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async ({ chatPrompt, functions }) => {
        request++;
        const description = functions?.find(
          (tool) => tool.name === 'run_code'
        )?.description;
        expect(description).toMatch(/unwrapped value/);
        expect(description).toContain(
          "{callId: 'call1', value: {rows: [...]}}"
        );
        expect(description).toContain('results.call1.rows');
        if (request === 1)
          return calls([{ id: 'read-rows', name: 'utils__read', args: {} }]);
        if (request === 2) {
          const result = chatPrompt.find(
            (message) =>
              message.role === 'function' && message.functionId === 'read-rows'
          );
          expect(
            result?.role === 'function' && JSON.parse(result.result)
          ).toEqual({ callId: 'call1', value: { rows: [7, 9] } });
          return calls([
            {
              id: 'sum-rows',
              name: 'run_code',
              args: {
                code: 'console.log(results.call1.rows.reduce((sum, value) => sum + value, 0));',
              },
            },
          ]);
        }
        expect(request).toBe(3);
        const result = chatPrompt.find(
          (message) =>
            message.role === 'function' && message.functionId === 'sum-rows'
        );
        const value =
          result?.role === 'function' ? JSON.parse(result.result) : undefined;
        expect(value).toMatchObject({ isError: false });
        expect(value.output.trim()).toBe('16');
        return done();
      },
    });
    const result = await runTask(
      { label: 'offline', llm },
      task,
      'hybrid',
      'full',
      0
    );
    expect(result.success).toBe(true);
    expect(result.failure).toBeUndefined();
    expect(result.metrics.modelRequests).toBe(3);
    expect(result.metrics.businessToolCalls).toBe(1);
    expect(result.metrics.codeCalls).toBe(1);
  });

  it('requires a new model request before a second code call from the same response can act on inspected evidence', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const writes: { revision: number; request: number }[] = [];
    let request = 0;
    const task: HarnessTask = {
      id: 'observe-before-write',
      create: () => ({
        task: 'Read the current revision and publish it.',
        functions: [
          fn('read')
            .description('Read the current release advisory.')
            .handler(() => 'Revision 7 was withdrawn. Publish revision 9.')
            .build(),
          fn('publish')
            .description('Publish the selected revision.')
            .arg('revision', f.number())
            .resultPolicy('data')
            .handler(({ revision }) => {
              writes.push({ revision, request });
              return { confirmation: 'confirmed' };
            })
            .build(),
        ],
        judge: (answer) => ({
          answer: answer === 'confirmed',
          observedBeforeWrite:
            writes.length === 1 &&
            writes[0]?.revision === 9 &&
            writes[0]?.request === 2,
        }),
      }),
    };
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async ({ chatPrompt }) => {
        request++;
        if (request === 1)
          return calls([
            {
              id: 'read-code',
              name: 'run_code',
              args: { code: 'const advisory = await utils.read();' },
            },
            {
              id: 'premature-write-code',
              name: 'run_code',
              args: { code: 'await utils.publish({ revision: 7 });' },
            },
          ]);
        if (request === 2) {
          expect(writes).toEqual([]);
          const observations = chatPrompt
            .filter((entry) => entry.role === 'function')
            .map((entry) => entry.result)
            .join('\n');
          expect(observations).toContain('Publish revision 9');
          const blocked = chatPrompt.find(
            (entry) =>
              entry.role === 'function' &&
              entry.functionId === 'premature-write-code'
          );
          expect(
            blocked?.role === 'function' && JSON.parse(blocked.result).executed
          ).toBe(false);
          return calls([
            {
              id: 'informed-write-code',
              name: 'run_code',
              args: { code: 'await utils.publish({ revision: 9 });' },
            },
          ]);
        }
        expect(request).toBe(3);
        return done();
      },
    });
    const result = await runTask(
      { label: 'offline', llm },
      task,
      'code',
      'full',
      0
    );
    expect(result.failure).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.metrics.modelRequests).toBe(3);
    expect(result.metrics.businessToolCalls).toBe(2);
    expect(writes).toEqual([{ revision: 9, request: 2 }]);
  });

  it.each(['native', 'hybrid'] as const)(
    '%s retains complete results with their original tool IDs before the next model decision',
    async (arm) => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      let request = 0;
      let completionCount = 0;
      const task: HarnessTask = {
        id: 'parallel-observations',
        create: () => ({
          task: 'Read both sources and confirm receipt.',
          functions: [
            fn('read')
              .description('Read the selected source.')
              .arg('source', f.string())
              .handler(async ({ source }) => {
                if (source === 'slow')
                  await new Promise((resolve) => setTimeout(resolve, 10));
                completionCount++;
                return { source, detail: `complete-${source}-evidence` };
              })
              .build(),
          ],
          judge: (answer) => ({
            answer: answer === 'confirmed',
            allRead: completionCount === 2,
          }),
        }),
      };
      const llm = new AxMockAIService({
        features: { functions: true, streaming: false },
        chatResponse: async ({ chatPrompt }) => {
          request++;
          if (request === 1)
            return calls([
              {
                id: 'original-slow-id',
                name: 'utils__read',
                args: { source: 'slow' },
              },
              {
                id: 'original-fast-id',
                name: 'utils__read',
                args: { source: 'fast' },
              },
            ]);
          expect(request).toBe(2);
          expect(completionCount).toBe(2);
          const outputs = chatPrompt.filter(
            (entry) => entry.role === 'function'
          );
          expect(outputs).toHaveLength(2);
          for (const source of ['slow', 'fast']) {
            const output = outputs.find(
              (entry) => entry.functionId === `original-${source}-id`
            );
            expect(JSON.parse(output!.result)).toEqual({
              callId: source === 'slow' ? 'call1' : 'call2',
              value: { source, detail: `complete-${source}-evidence` },
            });
          }
          return done();
        },
      });
      const result = await runTask(
        { label: 'offline', llm },
        task,
        arm,
        'full',
        0
      );
      expect(result.failure).toBeUndefined();
      expect(result.success).toBe(true);
      expect(result.metrics.modelRequests).toBe(2);
      expect(result.metrics.businessToolCalls).toBe(2);
    }
  );

  it.each(['native', 'hybrid', 'code'] as const)(
    '%s observes ordinary tool failures and successful siblings before retrying with new information',
    async (arm) => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      let request = 0;
      const exports: { format: string; request: number }[] = [];
      const task: HarnessTask = {
        id: 'recover-from-new-error',
        create: () => ({
          task: 'Export the job and confirm receipt.',
          functions: [
            fn('export')
              .description('Export a job using its source format.')
              .arg('format', f.string().optional())
              .resultPolicy('data')
              .handler(({ format }) => {
                if (format !== 'columnar-v47')
                  throw new Error('Use format columnar-v47 for this source.');
                exports.push({ format, request });
                return { artifact: 'confirmed' };
              })
              .build(),
            fn('read')
              .description('Read the job status.')
              .handler(() => ({ status: 'independent-sibling-succeeded' }))
              .build(),
          ],
          judge: (answer) => ({
            answer: answer === 'confirmed',
            retriedAfterFeedback:
              exports.length === 1 && exports[0]?.request === 2,
          }),
        }),
      };
      const llm = new AxMockAIService({
        features: { functions: true, streaming: false },
        chatResponse: async ({ chatPrompt }) => {
          request++;
          if (request === 1)
            return arm === 'code'
              ? calls([
                  {
                    id: 'initial-code',
                    name: 'run_code',
                    args: {
                      code: "await batch([{ name: 'utils.export', args: {} }, { name: 'utils.read', args: {} }]);",
                    },
                  },
                ])
              : calls([
                  { id: 'initial-export', name: 'utils__export', args: {} },
                  { id: 'sibling-read', name: 'utils__read', args: {} },
                ]);
          if (request === 2) {
            expect(exports).toEqual([]);
            const feedback = chatPrompt
              .filter((entry) => entry.role === 'function')
              .map((entry) => entry.result)
              .join('\n');
            expect(feedback).toContain('Use format columnar-v47');
            expect(feedback).toContain('independent-sibling-succeeded');
            return calls([
              arm === 'code'
                ? {
                    id: 'retry-code',
                    name: 'run_code',
                    args: {
                      code: "await utils.export({ format: 'columnar-v47' });",
                    },
                  }
                : {
                    id: 'retry-export',
                    name: 'utils__export',
                    args: { format: 'columnar-v47' },
                  },
            ]);
          }
          expect(request).toBe(3);
          return done();
        },
      });
      const result = await runTask(
        { label: 'offline', llm },
        task,
        arm,
        'full',
        0
      );
      expect(result.failure).toBeUndefined();
      expect(result.success).toBe(true);
      expect(result.metrics.modelRequests).toBe(3);
      expect(result.metrics.failedBusinessCalls).toBe(1);
      expect(exports).toEqual([{ format: 'columnar-v47', request: 2 }]);
    }
  );

  it('executes the first rolling summary and charges it before the next actor request', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('EVAL_CONTEXT_CHARS', '1');
    vi.stubEnv('EVAL_RECENT_EXCHANGES', '1');
    let actorRequests = 0;
    let summaryRequests = 0;
    const task: HarnessTask = {
      id: 'initial-summary',
      create: () => ({
        task: 'Read both revisions and confirm receipt.',
        functions: [
          fn('read')
            .description('Read the selected revision.')
            .arg('revision', f.number())
            .handler(({ revision }) => ({
              revision,
              text: `original-revision-${revision}-evidence`,
            }))
            .build(),
        ],
        judge: (answer) => ({ answer: answer === 'confirmed' }),
        diagnostics: () => ({ hiddenExpected: 'PRIVATE-JUDGE-ORACLE' }),
      }),
    };
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async (request) => {
        const prompt = JSON.stringify(request.chatPrompt);
        expect(prompt).not.toContain('PRIVATE-JUDGE-ORACLE');
        if (!request.functions?.some((tool) => tool.name === 'utils__read')) {
          summaryRequests++;
          expect(summaryRequests).toBe(1);
          expect(prompt).toContain('original-revision-1-evidence');
          return {
            results: [
              {
                index: 0,
                finishReason: 'stop',
                content: 'Summary: The first revision was read successfully.',
              },
            ],
          };
        }
        actorRequests++;
        if (actorRequests <= 2)
          return calls([
            {
              id: `read-${actorRequests}`,
              name: 'utils__read',
              args: { revision: actorRequests },
            },
          ]);
        expect(actorRequests).toBe(3);
        expect(summaryRequests).toBe(1);
        expect(prompt).toContain('The first revision was read successfully.');
        expect(prompt).not.toContain('original-revision-1-evidence');
        expect(prompt).toContain('original-revision-2-evidence');
        const remainingResults = request.chatPrompt.filter(
          (entry) => entry.role === 'function'
        );
        expect(remainingResults.map((entry) => entry.functionId)).toEqual([
          'read-2',
        ]);
        return done();
      },
    });
    const result = await runTask(
      { label: 'offline', llm },
      task,
      'native',
      'rolling',
      0
    );
    expect(result.failure).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.metrics.modelRequests).toBe(4);
    expect(result.metrics.modelRequestsByPurpose).toEqual({
      agent: 3,
      compaction: 1,
    });
    expect(result.metrics.contextManagement?.compactions).toBe(1);
  });

  it('charges helper requests to the common budget without creating a new actor generation', async () => {
    let providerRequests = 0;
    const llm = new AxMockAIService({
      chatResponse: async () => {
        providerRequests++;
        return done();
      },
    });
    const meter = new Meter(new AbortController().signal, 2);
    const actor = meter.service(llm, 'agent');
    const helper = meter.service(llm, 'semantic-helper');
    const request: AxChatRequest = {
      chatPrompt: [{ role: 'user', content: 'Read the evidence.' }],
    };
    await actor.chat(request);
    expect(meter.lastActorRequest).toBe(1);
    await helper.chat(request);
    expect(meter.lastActorRequest).toBe(1);
    await expect(actor.chat(request)).rejects.toThrow('budget 2 exhausted');
    expect(providerRequests).toBe(2);
    expect(meter.requests.map(({ purpose }) => purpose)).toEqual([
      'agent',
      'semantic-helper',
    ]);
  });

  it('cancels and settles an in-flight helper before reporting budget exhaustion', async () => {
    let providerSettled = false;
    const llm = new AxMockAIService({
      chatResponse: async (_request, options) =>
        new Promise<AxChatResponse>((_resolve, reject) => {
          const signal = options!.abortSignal!;
          signal.addEventListener(
            'abort',
            () => {
              providerSettled = true;
              reject(signal.reason);
            },
            { once: true }
          );
        }),
    });
    const meter = new Meter(new AbortController().signal, 1);
    const service = meter.service(llm, 'semantic-helper');
    const request: AxChatRequest = {
      chatPrompt: [{ role: 'user', content: 'Interpret this evidence.' }],
    };
    const first = service.chat(request).catch((error: unknown) => error);
    await expect(service.chat(request)).rejects.toThrow('budget 1 exhausted');
    const lifecycle = await meter.finishRun(100);
    expect(providerSettled).toBe(true);
    expect(lifecycle.unresolvedRequestIndices).toEqual([]);
    expect(lifecycle.settledRequests).toBe(1);
    expect(lifecycle.cancellationRequested).toBe(1);
    expect(await first).toBeInstanceOf(Error);
    expect(meter.requests[0]?.error).toBeDefined();
    expect(meter.requests[0]?.elapsedMs).toEqual(expect.any(Number));
    expect(meter.requests).toHaveLength(1);
  });

  it('bounds an abort-ignoring provider and seals its unresolved usage record', async () => {
    let resolveProvider!: (response: AxChatResponse) => void;
    const llm = new AxMockAIService({
      chatResponse: async () =>
        new Promise<AxChatResponse>((resolve) => {
          resolveProvider = resolve;
        }),
    });
    const meter = new Meter(AbortSignal.timeout(15), 1);
    const started = performance.now();
    await expect(
      meter.service(llm, 'semantic-helper').chat({
        chatPrompt: [{ role: 'user', content: 'Interpret.' }],
      })
    ).rejects.toThrow();
    const lifecycle = await meter.finishRun(15);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(lifecycle.unresolvedRequestIndices).toEqual([1]);
    expect(lifecycle.settledRequests).toBe(0);
    expect(meter.requests[0]?.usage).toBeUndefined();
    const sealed = JSON.stringify(meter.requests);
    resolveProvider({
      ...done(),
      modelUsage: {
        ai: 'offline',
        model: 'late-provider',
        tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.stringify(meter.requests)).toBe(sealed);
  });

  it('retains final token usage returned by a cancelled sibling during drain', async () => {
    const usage = {
      ai: 'offline',
      model: 'settling-provider',
      tokens: { promptTokens: 20, completionTokens: 5, totalTokens: 25 },
    };
    const llm = new AxMockAIService({
      chatResponse: async (_request, options) =>
        new Promise<AxChatResponse>((resolve) => {
          options!.abortSignal!.addEventListener(
            'abort',
            () => {
              setTimeout(() => resolve({ ...done(), modelUsage: usage }), 5);
            },
            { once: true }
          );
        }),
    });
    const meter = new Meter(new AbortController().signal);
    const pending = meter
      .service(llm, 'semantic-helper')
      .chat({ chatPrompt: [{ role: 'user', content: 'Interpret.' }] })
      .catch((error: unknown) => error);
    const lifecycle = await meter.finishRun(100);
    expect(await pending).toBeInstanceOf(Error);
    expect(lifecycle.unresolvedRequestIndices).toEqual([]);
    expect(lifecycle.settledRequests).toBe(1);
    expect(meter.requests[0]?.usage).toEqual(usage);
    expect(meter.requests[0]?.providerSettled).toBe(true);
    expect(meter.requests[0]?.usageComplete).toBe(true);
    expect(meter.requests[0]?.cancellationRequested).toBe(true);
  });

  it('does not mistake a cancelled stream read for completed provider cancellation', async () => {
    const controller = new AbortController();
    const usage = {
      ai: 'offline',
      model: 'partial-stream',
      tokens: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
    };
    const llm = new AxMockAIService({
      chatResponse: async () =>
        new ReadableStream<AxChatResponse>({
          start(stream) {
            stream.enqueue({ results: [], modelUsage: usage });
          },
          pull: () => new Promise<void>(() => {}),
          cancel: () => new Promise<void>(() => {}),
        }),
    });
    const meter = new Meter(controller.signal);
    const stream = await meter.service(llm, 'agent').chat({
      chatPrompt: [{ role: 'user', content: 'Continue.' }],
    });
    expect(stream).toBeInstanceOf(ReadableStream);
    const reader = (stream as ReadableStream<AxChatResponse>).getReader();
    expect((await reader.read()).value?.modelUsage).toEqual(usage);
    const next = reader.read();
    controller.abort(new DOMException('Deadline reached.', 'AbortError'));
    await expect(next).rejects.toThrow('Deadline reached');
    const lifecycle = await meter.finishRun(15);
    expect(lifecycle.unresolvedRequestIndices).toEqual([1]);
    expect(lifecycle.settledRequests).toBe(0);
    expect(meter.requests[0]?.usage).toEqual(usage);
    expect(meter.requests[0]?.usageComplete).toBe(false);
    expect(meter.requests[0]?.providerSettled).toBe(false);
  });

  it('finishes an entire timed-out run even when the model service ignores abort', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const llm = new AxMockAIService({
      features: { functions: true, streaming: false },
      chatResponse: async () => new Promise<AxChatResponse>(() => {}),
    });
    const task: HarnessTask = {
      id: 'unresponsive-provider',
      create: () => ({
        task: 'Confirm receipt.',
        functions: [],
        judge: (answer) => ({ answer: answer === 'confirmed' }),
      }),
    };
    const started = performance.now();
    const result = await runTask(
      { label: 'offline', llm },
      task,
      'native',
      'full',
      0,
      { timeoutMs: 15, settleTimeoutMs: 15 }
    );
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.success).toBe(false);
    expect(result.failure).toMatch(/timeout|aborted/i);
    expect(result.metrics.modelRequests).toBe(1);
    expect(result.metrics.usageMissingRequests).toBe(1);
    expect(result.metrics.usageUnknownRequests).toBe(1);
    expect(result.metrics.unresolvedRequestIndices).toEqual([1]);
    expect(result.metrics.settledModelRequests).toBe(0);
    expect(result.metrics.cancellationRequested).toBe(1);
  });

  it('records callable tool metadata without serializing handlers or changing the actual request', async () => {
    const tool = fn('read')
      .description('Read the available information.')
      .handler(() => 'only a tool result')
      .build();
    let actual: Readonly<AxChatRequest> | undefined;
    const llm = new AxMockAIService({
      chatResponse: async (request) => {
        actual = request;
        return done();
      },
    });
    const meter = new Meter(new AbortController().signal);
    await meter.service(llm, 'agent').chat({
      chatPrompt: [{ role: 'user', content: 'Read.' }],
      functions: [tool],
    });
    expect(actual?.functions?.[0]?.func).toBe(tool.func);
    expect(meter.requests[0]?.request.functions?.[0]?.name).toBe('read');
    expect(meter.requests[0]?.request.functions?.[0]).not.toHaveProperty(
      'func'
    );
    expect(meter.requests[0]?.request.modelConfig?.maxTokens).toBe(
      actual?.modelConfig?.maxTokens
    );
  });

  it('preserves child cancellation while also enforcing the run deadline', async () => {
    const run = new AbortController();
    const child = new AbortController();
    const reason = new Error('Cancelled semantic child.');
    child.abort(reason);
    const llm = new AxMockAIService({
      chatResponse: async (_request, options) => {
        expect(run.signal.aborted).toBe(false);
        expect(options?.abortSignal?.aborted).toBe(true);
        options?.abortSignal?.throwIfAborted();
        return done();
      },
    });
    const meter = new Meter(run.signal);
    await expect(
      meter
        .service(llm, 'semantic-helper')
        .chat(
          { chatPrompt: [{ role: 'user', content: 'Interpret.' }] },
          { abortSignal: child.signal }
        )
    ).rejects.toBe(reason);
    expect(meter.requests[0]?.error).toContain('Cancelled semantic child');
  });
});

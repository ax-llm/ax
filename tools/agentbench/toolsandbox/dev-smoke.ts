import assert from 'node:assert/strict';

import { createAdapter } from './index.js';

// These two development tasks are always excluded from the held-out study.
// The default is scripted. Only --live sends the agent task to Luna.
const root = process.env.AX_TOOLSANDBOX_ENV;
const adapter = createAdapter(
  root
    ? { python: `${root}/venv/bin/python`, catalog: `${root}/catalog.json` }
    : {}
);
const live = process.argv.includes('--live');
if (live && !process.env.OPENAI_API_KEY)
  throw new Error('Missing OpenAI credentials');

for (const taskId of ['cellular_off', 'turn_on_cellular_low_battery_mode']) {
  const session = await adapter.open({
    taskId,
    seed: 7,
    runId: `toolsandbox-${live ? 'live' : 'scripted'}-dev-${taskId}`,
    signal: AbortSignal.timeout(60_000),
    simulateUser: async (request) => {
      assert.equal(request.functions?.[0]?.name, 'end_conversation');
      assert.equal(
        request.chatPrompt.filter((message) => message.role === 'system')
          .length,
        2
      );
      return {
        results: [
          {
            index: 0,
            functionCalls: [
              {
                id: 'dev_end',
                type: 'function',
                function: { name: 'end_conversation', params: {} },
              },
            ],
          },
        ],
      };
    },
  });
  try {
    assert.ok(
      !session.functions.some((tool) => tool.name === 'end_conversation')
    );
    assert.equal(session.isTerminal?.(), false);
    if (live) {
      const { agent, ai, AxAIOpenAIModel } = await import(
        '../../../src/ax/index.js'
      );
      const models: string[] = [];
      const luna = ai({
        name: 'openai',
        apiKey: process.env.OPENAI_API_KEY!,
        config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 4096 },
        options: {
          fetch: async (url, init) => {
            const response = await fetch(url, init);
            if (response.ok) models.push((await response.clone().json()).model);
            return response;
          },
        },
      });
      const actions: string[] = [];
      const program = agent('task:string, notes?:string -> answer:string', {
        functions: session.functions,
        functionDiscovery: false,
        maxTurns: 10,
        onFunctionCall: (event) => {
          actions.push(event.qualifiedName);
        },
      });
      const signal = AbortSignal.timeout(55000);
      try {
        const result = await program.forward(
          luna,
          {
            task: session.task,
            ...(session.notes ? { notes: session.notes } : {}),
          },
          { stream: false, abortSignal: signal }
        );
        await session.respond?.(result.answer, { signal });
        const { metrics } = await session.evaluate();
        console.log(
          JSON.stringify({
            taskId,
            actions,
            models,
            metrics,
            simulatorModelCalls: 0,
          })
        );
      } catch (error) {
        console.log(
          JSON.stringify({
            taskId,
            actions,
            models,
            error: error instanceof Error ? error.name : 'unknown',
          })
        );
        process.exitCode = 1;
      }
      continue;
    }
    const call = async (name: string, args: Record<string, unknown>) => {
      const tool = session.functions.find((item) => item.name === name);
      assert.ok(tool);
      return await tool.func(args);
    };
    let answer: string;
    if (taskId === 'cellular_off') {
      assert.equal(session.task, 'Turn off cellular');
      assert.deepEqual(
        await call('set_cellular_service_status', { on: false }),
        { content: 'None', isError: false }
      );
      answer = 'Cellular service is turned off';
    } else {
      assert.equal(session.task, 'Turn on cellular');
      assert.deepEqual(await call('get_low_battery_mode_status', {}), {
        content: 'True',
        isError: false,
      });
      const blocked = (await call('set_cellular_service_status', {
        on: true,
      })) as { isError: boolean; content: string };
      assert.equal(blocked.isError, true);
      assert.match(blocked.content, /low battery mode/);
      assert.deepEqual(
        await call('set_low_battery_mode_status', { on: false }),
        { content: 'None', isError: false }
      );
      assert.deepEqual(
        await call('set_cellular_service_status', { on: true }),
        { content: 'None', isError: false }
      );
      answer = 'Cellular service has been turned on.';
    }
    assert.deepEqual(
      await session.respond?.(answer, { signal: AbortSignal.timeout(10_000) }),
      { done: true }
    );
    assert.equal(session.isTerminal?.(), true);
    const evaluation = await session.evaluate();
    assert.equal(evaluation.metrics.similarity, 1);
    assert.equal(evaluation.metrics.minefieldSimilarity, 0);
    assert.deepEqual(await session.evaluate(), evaluation);
    await assert.rejects(
      call('set_cellular_service_status', { on: false }),
      /evaluated/
    );
    console.log(
      JSON.stringify({
        scriptedDevSmoke: 'passed',
        taskId,
        metrics: evaluation.metrics,
        simulatorModelCalls: 0,
      })
    );
  } finally {
    await session.close();
  }
}

import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import type { AxAIServiceOptions, AxChatResponse } from '../ai/types.js';
import { environment } from '../train/environment.js';
import { agent } from './index.js';
import { AX_STEP_PROTOCOL, AxStepServer } from './stepServer.js';

const usage = { promptTokens: 1, completionTokens: 1, totalTokens: 2 };
const reply = (content: string): AxChatResponse => ({
  results: [{ index: 0, content, finishReason: 'stop' }],
  modelUsage: { ai: 'support', model: 'support', tokens: usage },
});

/** Answers the distiller and the responder; refuses anything else. */
const support = () =>
  new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async (req, options?: Readonly<AxAIServiceOptions>) => {
      const stage = options?.stageIdentity?.stage;
      if (stage === 'distiller') {
        return reply('Javascript Code: await final("Answer the question", {})');
      }
      if (stage === 'responder') {
        const prompt = JSON.stringify(req.chatPrompt);
        const found = [
          ...prompt.matchAll(/answer\\*":\s*\\*"?([0-9]+)/g),
        ].pop();
        return reply(`Answer: ${found?.[1] ?? 'unknown'}`);
      }
      throw new Error(`support asked for the ${String(stage)} stage`);
    },
  });

const makeAgent = () =>
  agent('question:string -> answer:string', {
    functionDiscovery: false,
    directResponse: 'off',
  });

const exact = async ({
  prediction,
  example,
}: Readonly<{ prediction: unknown; example: unknown }>) =>
  String((prediction as { answer?: unknown }).answer) ===
  String((example as { answer: string }).answer)
    ? 1
    : 0;

const EXAMPLE = { question: 'What is 2 + 3?', answer: '5' };
const PASSING = 'Javascript Code: await final("answer", { answer: "5" })';
// Two fenced blocks: the agent refuses the reply and asks again. Plain text
// with no code field label is not refused: it is the code, and it runs.
const REFUSED = '```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```';

const server = (
  options: Partial<ConstructorParameters<typeof AxStepServer>[0]> = {}
) =>
  new AxStepServer({
    program: makeAgent as never,
    metric: exact as never,
    support: support(),
    ...options,
  });

describe('AxStepServer', () => {
  it('serves training seeds only and reports named checks for a real agent', async () => {
    const env = environment({
      name: 'Compute a sum',
      count: 1,
      setup: () => ({}),
      generateTask: () => ({
        input: { question: EXAMPLE.question },
        expected: { answer: EXAMPLE.answer },
      }),
      verify: ({ prediction, expected }) => ({
        sum: prediction.answer === expected.answer,
      }),
    });
    const host = env.stepServer({
      program: makeAgent,
      support: support(),
      maxDifficulty: 2,
    });
    const available = await host.handle({
      method: 'GET',
      path: '/step/examples',
    });
    expect(available.body).toEqual({ examples: env.scenarios() });
    const reset = (example: unknown) =>
      host.handle({ method: 'POST', path: '/step/reset', body: { example } });
    for (const invalid of [
      env.scenarios('test')[0],
      { split: 'train', seed: 0, difficulty: 3 },
      { split: 'train', seed: 3, difficulty: 1 },
    ]) {
      expect(await reset(invalid)).toMatchObject({
        status: 400,
        body: { error: 'invalid_example' },
      });
    }
    const first = await reset(env.scenarios()[0]);
    expect(first.body.done).toBe(false);
    const last = await host.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: first.body.episode_id, completion: PASSING },
    });
    expect(last.body).toMatchObject({
      done: true,
      passed: true,
      checks: { sum: true },
      score: 1,
    });
    expect(last.body.turns).toHaveLength(3);
  });

  it('separates invalid grades, support outages and failed policy attempts', async () => {
    const reset = (host: AxStepServer) =>
      host.handle({
        method: 'POST',
        path: '/step/reset',
        body: { example: EXAMPLE },
      });
    for (const score of [Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(
        await reset(server({ run: async () => ({ prediction: null, score }) }))
      ).toMatchObject({ status: 500, body: { error: 'episode_failed' } });
    }
    const failed = await reset(
      server({
        run: async () => ({
          prediction: null,
          score: 1,
          error: 'invalid output',
        }),
      })
    );
    expect(failed.body).toMatchObject({
      status: 'failed',
      score: 0,
      error: 'invalid output',
    });
    const offline = new AxMockAIService<string>({
      features: { functions: false, streaming: false },
      chatResponse: async () => {
        throw new Error('provider unavailable');
      },
    });
    expect(await reset(server({ support: offline }))).toMatchObject({
      status: 500,
      body: { error: 'episode_failed' },
    });
  });

  it('returns a result at reset for a run graded before any model call', async () => {
    const steps = server({
      metric: undefined,
      run: async () => ({
        prediction: null,
        score: 1,
        info: { passed: true },
      }),
    });
    const first = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      done: true,
      status: 'completed',
      score: 1,
      turns: [],
      passed: true,
    });
    expect(first.body.observation).toBeUndefined();
  });

  it('routes, a run function with info, and examples', async () => {
    const steps = server({
      routes: { responder: 'policy' },
      metric: undefined,
      run: async (ai, example, options) => ({
        prediction: await makeAgent().forward(
          ai,
          { question: String(example.question) },
          options as never
        ),
        score: 0.5,
        info: { task_id: 't-1', score: 9 },
      }),
      examples: () => [EXAMPLE],
    });
    expect(
      await steps.handle({ method: 'GET', path: '/step/examples' })
    ).toEqual({ status: 200, body: { examples: [EXAMPLE] } });
    expect(
      (await server().handle({ method: 'GET', path: '/step/examples' })).status
    ).toBe(404);
    const first = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    const id = first.body.episode_id as string;
    const second = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: id, completion: PASSING },
    });
    expect(
      (second.body.observation as { identity: { stage: string } }).identity
        .stage
    ).toBe('responder');
    const last = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: id, completion: 'Answer: 5' },
    });
    expect(last.body).toMatchObject({ score: 0.5, task_id: 't-1' });
    const turns = last.body.turns as {
      trained: boolean;
      from_trainer: boolean;
    }[];
    expect(turns.map((turn) => [turn.trained, turn.from_trainer])).toEqual([
      [false, false],
      [true, true],
      [false, true],
    ]);
    expect(() => server({ routes: { executor: 'support' } })).toThrow(
      /trained/
    );
  });

  it('takes a completion with finish_reason "length" as cut off', async () => {
    const steps = server();
    const first = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    const id = first.body.episode_id as string;
    const bad = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: id, completion: PASSING, finish_reason: 'cut' },
    });
    expect(bad).toMatchObject({ status: 400, body: { error: 'invalid_body' } });
    const cut = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: id, completion: PASSING, finish_reason: 'length' },
    });
    expect(cut.body.done).toBe(false);
    // The retry asks with the same prompt: nothing was corrected.
    expect((cut.body.observation as { messages: unknown[] }).messages).toEqual(
      (first.body.observation as { messages: unknown[] }).messages
    );
    const last = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: id, completion: PASSING },
    });
    expect(last.body.score).toBe(1);
    const turns = last.body.turns as {
      finish_reason: string | null;
      record: { accepted: boolean; correction?: string };
    }[];
    expect(
      turns.map((turn) => [turn.finish_reason, turn.record.accepted])
    ).toEqual([
      [null, true],
      ['length', false],
      ['stop', true],
      [null, true],
    ]);
    expect(turns[1]?.record.correction).toBeUndefined();
  });

  it('serves the protocol info with the reply contracts', async () => {
    const { status, body } = await server().handle({
      method: 'GET',
      path: '/step/info',
    });
    expect(status).toBe(200);
    expect(body.protocol).toBe(AX_STEP_PROTOCOL);
    expect(body.stages).toEqual(['executor']);
    expect(body.reply_contracts).toEqual({
      executor: makeAgent().getReplyContract('executor'),
      distiller: makeAgent().getReplyContract('distiller'),
    });
  });

  it('parks executor calls and scores the finished run', async () => {
    const steps = server();
    const first = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE, run_id: 'run-9' },
    });
    expect(first.status).toBe(200);
    expect(first.body.done).toBe(false);
    const observation = first.body.observation as {
      identity: { stage: string; turn: number; runId?: string };
      messages: { role: string; content: string }[];
    };
    expect(observation.identity).toMatchObject({
      stage: 'executor',
      turn: 0,
      runId: 'run-9',
    });
    expect(observation.messages[0]?.role).toBe('system');
    const id = first.body.episode_id as string;

    // A reply the agent refuses comes back as the next observation, with the correction.
    const second = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: id, completion: REFUSED },
    });
    expect(second.body.done).toBe(false);

    const last = await steps.handle({
      method: 'POST',
      path: '/step',
      body: {
        episode_id: id,
        completion: PASSING,
        prompt_tokens: 100,
        completion_tokens: 9,
      },
    });
    expect(last.status).toBe(200);
    expect(last.body).toMatchObject({
      done: true,
      status: 'completed',
      score: 1,
      error: null,
    });
    expect(last.body.prediction).toEqual({ answer: '5' });
    const turns = last.body.turns as {
      trained: boolean;
      from_trainer: boolean;
      record: {
        identity: { stage: string };
        accepted: boolean;
        reply: string;
        correction?: string;
      };
    }[];
    expect(
      turns.map((turn) => [
        turn.record.identity.stage,
        turn.trained,
        turn.record.accepted,
      ])
    ).toEqual([
      ['distiller', false, true],
      ['executor', true, false],
      ['executor', true, true],
      ['responder', false, true],
    ]);
    expect(turns[1]?.record.correction).toBeTruthy();
    expect(
      turns.filter((turn) => turn.from_trainer).map((turn) => turn.record.reply)
    ).toEqual([REFUSED, PASSING]);

    // The episode is over.
    const after = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: id, completion: PASSING },
    });
    expect(after.status).toBe(410);
  });

  it('scores wrong answers and reports support outages separately', async () => {
    const steps = server({ errorScore: -1 });
    const start = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    const id = start.body.episode_id as string;
    const wrong = await steps.handle({
      method: 'POST',
      path: '/step',
      body: {
        episode_id: id,
        completion: 'Javascript Code: await final("answer", { answer: "7" })',
      },
    });
    expect(wrong.body).toMatchObject({
      done: true,
      status: 'completed',
      score: 0,
    });

    // A support outage must not train a negative example.
    const broken = server({
      errorScore: -1,
      support: new AxMockAIService<string>({
        features: { functions: false, streaming: false },
        chatResponse: async (_req, options?: Readonly<AxAIServiceOptions>) => {
          if (options?.stageIdentity?.stage === 'responder') {
            throw new Error('the responder model is down');
          }
          return reply(
            'Javascript Code: await final("Answer the question", {})'
          );
        },
      }),
    });
    const again = await broken.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    const response = await broken.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: again.body.episode_id, completion: PASSING },
    });
    expect(response.status).toBe(500);
    expect(response.body.error).toBe('episode_failed');
    expect(response.body.message).not.toContain('the responder model is down');
  });

  it('answers 503, 409, 410 and 504 as the protocol says', async () => {
    const steps = server({ capacity: 1, timeoutMs: 200 });
    const start = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    const id = start.body.episode_id as string;
    const full = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    expect(full.status).toBe(503);

    const [one, two] = await Promise.all([
      steps.handle({
        method: 'POST',
        path: '/step',
        body: { episode_id: id, completion: PASSING },
      }),
      steps.handle({
        method: 'POST',
        path: '/step',
        body: { episode_id: id, completion: PASSING },
      }),
    ]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);

    const gone = await steps.handle({ method: 'DELETE', path: `/step/${id}` });
    expect(gone.status).toBe(410);

    // An idle episode is reclaimed.
    const idle = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(steps.reap()).toBe(1);
    const late = await steps.handle({
      method: 'POST',
      path: '/step',
      body: { episode_id: idle.body.episode_id, completion: PASSING },
    });
    expect(late.status).toBe(410);

    // An agent that neither asks nor finishes in time.
    const stuck = new AxStepServer({
      program: makeAgent as never,
      metric: exact as never,
      timeoutMs: 100,
      support: new AxMockAIService<string>({
        features: { functions: false, streaming: false },
        chatResponse: () => new Promise(() => {}),
      }),
    });
    const timeout = await stuck.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    expect(timeout.status).toBe(504);
  });

  it('hands helper calls to the trainer without support, but gives them no turn', async () => {
    const steps = server({ support: undefined });
    const answers: Record<string, string> = {
      distiller: 'Javascript Code: await final("Answer the question", {})',
      executor:
        'Javascript Code: const said = await llmQuery("What is 2 + 3?"); await final("answer", { answer: "5" })',
      responder: 'Answer: 5',
    };
    const asked: string[] = [];
    let response = await steps.handle({
      method: 'POST',
      path: '/step/reset',
      body: { example: EXAMPLE },
    });
    while (response.status === 200 && response.body.done === false) {
      const observation = response.body.observation as {
        identity: { stage?: string };
      };
      const stage = observation.identity?.stage ?? '';
      asked.push(stage);
      response = await steps.handle({
        method: 'POST',
        path: '/step',
        body: {
          episode_id: response.body.episode_id,
          completion: answers[stage] ?? 'Five.',
        },
      });
    }
    expect(response.status).toBe(200);
    expect(response.body.score).toBe(1);
    // The helper call reached the trainer with no stage ...
    expect(asked).toEqual(['distiller', 'executor', '', 'responder']);
    // ... and has no turn, so a client pairs only the stage calls' completions.
    const turns = response.body.turns as {
      from_trainer: boolean;
      record: { identity: { stage: string }; reply: string };
    }[];
    expect(turns.map((turn) => turn.record.identity.stage)).toEqual([
      'distiller',
      'executor',
      'responder',
    ]);
    expect(turns.every((turn) => turn.from_trainer)).toBe(true);
    expect(turns.map((turn) => turn.record.reply)).toEqual([
      answers.distiller,
      answers.executor,
      answers.responder,
    ]);
  });

  it('refuses bad requests', async () => {
    const steps = server();
    expect(
      (
        await steps.handle({
          method: 'POST',
          path: '/step/reset',
          body: { example: 3 },
        })
      ).status
    ).toBe(400);
    expect(
      (
        await steps.handle({
          method: 'POST',
          path: '/step',
          body: { episode_id: 'x' },
        })
      ).status
    ).toBe(400);
    expect(
      (await steps.handle({ method: 'POST', path: '/step', body: [] })).status
    ).toBe(400);
    expect((await steps.handle({ method: 'GET', path: '/nope' })).status).toBe(
      404
    );
    expect(
      (
        await steps.handle({
          method: 'POST',
          path: '/step',
          body: { episode_id: 'x', completion: 'y' },
        })
      ).status
    ).toBe(410);
  });
});

describe('Step server admission and teardown', () => {
  it('cancels waiters, times out and joins the active callback before reuse', async () => {
    let start!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const teardown = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let calls = 0;
    const host = server({
      capacity: 1,
      queueSize: 1,
      queueTimeoutMs: 30,
      run: async () => {
        calls++;
        start();
        await teardown;
        return { prediction: null, score: 1 };
      },
    });
    const reset = (signal?: AbortSignal) =>
      host.handle({
        method: 'POST',
        path: '/step/reset',
        body: { example: EXAMPLE },
        signal,
      });
    const active = new AbortController();
    const first = reset(active.signal);
    await started;
    const cancel = new AbortController();
    const queued = reset(cancel.signal);
    expect((await reset()).status).toBe(503);
    cancel.abort();
    expect((await queued).status).toBe(503);
    active.abort();
    expect((await first).status).toBe(410);
    expect((await reset()).status).toBe(503);
    const pending = reset();
    const stop = new AbortController();
    const draining = host.shutdown(stop.signal);
    stop.abort();
    await expect(draining).rejects.toThrow();
    expect((await pending).status).toBe(503);
    expect((await reset()).status).toBe(503);
    finish();
    await host.shutdown();
    expect(calls).toBe(1);
  });
  it('advertises a pool without adding a second gate', async () => {
    const host = server({ physicalCapacity: 3 });
    expect(
      (await host.handle({ method: 'GET', path: '/step/info' })).body.capacity
    ).toBe(3);
    expect(() => server({ capacity: 1, physicalCapacity: 2 })).toThrow();
    await host.shutdown();
  });
});

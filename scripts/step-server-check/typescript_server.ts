// The scripted step server in TypeScript (AxStepServer behind node:http).
//
// Every server in servers.json serves the same scripted agent; see
// step-server-check.mjs for what that agent is. No model is called: a
// scripted support model answers the distiller and the responder, and the
// agent's own JavaScript runtime runs the executor's code.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { agent } from '../../src/ax/agent/index.js';
import { AxStepServer } from '../../src/ax/agent/stepServer.js';
import { AxMockAIService } from '../../src/ax/ai/mock/api.js';
import type {
  AxAIServiceOptions,
  AxChatResponse,
} from '../../src/ax/ai/types.js';
import { environment, minimize } from '../../src/ax/index.js';

const reply = (content: string): AxChatResponse => ({
  results: [{ index: 0, content, finishReason: 'stop' }],
  modelUsage: {
    ai: 'support',
    model: 'support',
    tokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  },
});

const support = new AxMockAIService<string>({
  features: { functions: false, streaming: false },
  chatResponse: async (req, options?: Readonly<AxAIServiceOptions>) => {
    const stage = options?.stageIdentity?.stage;
    if (stage === 'distiller') {
      return reply('Javascript Code: await final("Answer the question", {})');
    }
    if (stage === 'responder') {
      const prompt = JSON.stringify(req.chatPrompt);
      const found = [...prompt.matchAll(/answer\\*":\s*\\*"?([0-9]+)/g)].pop();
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

const steps = new AxStepServer({
  program: makeAgent as never,
  // The run function: the agent's forward, graded here, with the grade as
  // run info beside the score. An example marked "decide" is graded at
  // reset, before any model call.
  run: async (ai, example, options) => {
    if (example.decide) {
      return {
        prediction: null,
        score: 1,
        info: { passed: true, decided_at_reset: true },
      };
    }
    const prediction = (await makeAgent().forward(
      ai,
      { question: String(example.question) },
      options as never
    )) as { answer?: unknown };
    const passed = String(prediction.answer) === String(example.answer);
    return {
      prediction,
      score: passed ? 1 : 0,
      info: { passed, grade: { exact: passed ? 1 : 0 } },
    };
  },
  examples: [{ question: 'What is 2 + 3?', answer: '5' }],
  support,
  capacity: 2,
  timeoutMs: 60_000,
});

const fixture = environment({
  name: 'Refund audit',
  count: 2,
  setup: () => ({ writes: 0 }),
  generateTask: () => ({
    input: { question: 'Two plus three?' },
    expected: { answer: '5', private: 'oracle-only' },
  }),
  verify: ({ prediction, expected, world }) => {
    const answer = prediction.answer === expected.answer;
    return {
      checks: { answer, readOnly: world.writes === 0 },
      reward: answer ? 0.75 : 0.3,
    };
  },
  objectives: ({ turns }) => ({ calls: minimize(turns.length) }),
}).stepServer({
  program: makeAgent,
  support,
  split: 'test',
  capacity: 2,
  queueSize: 2,
  metadata: { fixture: 'audit-1' },
  prepare: (example) => ({ example, metadata: { task: 'addition' } }),
  artifacts: {
    gepa: {
      componentMap: {
        'task.root::instruction': 'CANDIDATE_ONLY. Compute the sum carefully.',
      },
    },
  },
});

const server = createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    // Not JSON: handle() answers 400 invalid_body.
    body = text;
  }
  const controller = new AbortController();
  res.once('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  const host = req.url?.startsWith('/env/') ? fixture : steps;
  const { status, body: out } = await host.handle({
    signal: controller.signal,
    method: req.method ?? 'GET',
    path: req.url?.replace(/^\/env\//, '/') ?? '/',
    body,
  });
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(out));
});
const reaper = setInterval(() => {
  steps.reap();
  fixture.reap();
}, 1000);
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  console.log(`AX_STEP_URL=http://127.0.0.1:${port}`);
});
const stop = () => {
  clearInterval(reaper);
  server.close();
  steps.close();
  fixture.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

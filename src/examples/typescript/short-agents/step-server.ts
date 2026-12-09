// ax-example:start
// title: TypeScript Step Server For Training
// group: short-agents
// description: Serves a TypeScript agent over the ax-step/1 protocol so a Python trainer (TRL, verl, Tinker) can train the model behind its executor. A support model answers the distiller and responder; the metric scores each run on the server.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: advanced
// order: 47
// ax-example:end
import { createServer } from 'node:http';
import {
  AxAIOpenAIModel,
  AxJSRuntime,
  AxStepServer,
  agent,
  ai,
} from '@ax-llm/ax';

const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
if (!apiKey) throw new Error('Set OPENAI_APIKEY to run this example.');

// The stages the trainer does not train (distiller and responder) use this model.
const support = ai({
  name: 'openai',
  apiKey,
  config: { model: AxAIOpenAIModel.GPT54Mini },
});

const steps = new AxStepServer({
  // Every episode runs its own agent.
  program: () =>
    agent('question:string -> answer:string "A number"', {
      runtime: new AxJSRuntime(),
    }),
  // The same metric the optimizers take; it is the trainer's reward.
  metric: ({ prediction, example }) =>
    String((prediction as { answer?: unknown }).answer).trim() ===
    String((example as { answer: string }).answer)
      ? 1
      : 0,
  support,
  stages: ['executor'],
  capacity: 8,
});

createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = null;
  }
  const { status, body: out } = await steps.handle({
    method: req.method ?? 'GET',
    path: req.url ?? '/',
    body,
  });
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(out));
}).listen(8090, () => {
  console.log('ax-step/1 on http://127.0.0.1:8090');
  console.log(
    'From Python: rollout(RemoteAgent("http://127.0.0.1:8090"), example, policy=...)'
  );
});

// Reclaim episodes a crashed trainer left behind.
setInterval(() => steps.reap(), 1000).unref();

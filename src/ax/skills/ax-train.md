---
name: ax-train
description: This skill helps an LLM generate correct model-training code around @ax-llm/ax programs. Use when the user asks about training or fine-tuning the model behind an agent, AxGen or AxFlow, reinforcement learning (RL, GRPO), SFT datasets, onTurnRecord / AxTurnRecord, getReplyContract, AxStepServer / ax-step/1 step servers, promptLayout 'append', the Python axllm.train package, Tinker, Tinker Serving, Inkling, TRL, or verl.
version: "__VERSION__"
---

# Training Codegen Rules (@ax-llm/ax)

Use this skill to train the model behind an Ax program on the program's own
runs, with the examples and metric the optimizers already use. Training
engines are Python (`axllm.train`, `pip install "axllm[tinker]"`, `[trl]` or
`[verl]`). TypeScript provides the two pieces a trainer needs: turn records and
the `AxStepServer`.

## Seeded environments

- Use `environment({ name, setup, reset, generateTask, verify, objectives, teardown })` for stateful tasks. Allocate a fresh sandbox per attempt and return `{ input, expected }` from `generateTask`.
- Compare named policies on the same seeds with verified pairs. Choose the validation split while iterating and reserve test seeds for the final comparison. The check-change report lists the improved and regressed seeds for each check. The native SDK options are listed in [the environment guide](https://github.com/ax-llm/ax/blob/main/docs/ENVIRONMENTS.md#compare-policies-on-the-same-cases).
- Return named boolean checks from `verify`. Check final state and side effects. Rank passing runs with `minimize` or `maximize`. Reject malformed grades and propagate infrastructure failures.
- Audit correct and mutated predictions with `env.audit(probes)` before optimization. Call `agentProgram.optimize(env, options)` without another metric. Compare with `env.compare({ baseline, candidate }, { split: 'validation', verifyPairs: true })`. Inspect `checkChanges` for fixed and regressed seeds per check. Repeat on `split: 'test'` only after selection.
- Forward the policy's `runOptions` to `program.forward(llm, input, runOptions)`. This includes `onTurnRecord` for `env.collect` and an isolated usage context when comparing with `diagnostics: true`. Use `trials: 2` to repeat the same cases in reverse policy order. Inspect `report.summary()` for per-trial failures, calls, tokens, latency and tool outcomes.
- Export training descriptors with `env.stepServer({ program, support, bind })`. The optional `bind(world)` builds an agent with tools bound to the current sandbox.
- In Python, use `axllm.train.environment` and `env.train(client, renderer=renderer, curriculum=Curriculum())`. `sft_records` now keeps verified passes or scalar scores of at least 1 by default. Explicit `min_score=None` removes the scalar cutoff.

- Return `{ checks, reward, info }` for custom credit. Omit `reward` for the standard grade. Zero and negative values are valid. Non-finite grades and infrastructure failures must abort the attempt. A failed mandatory check blocks verified SFT and GEPA demonstrations even when the score is high. Search and RL still receive the reward.
- Use `counts` for unequal split sizes. On a restricted evaluation host set `split: 'test'` and register `artifacts` by name. Pass those names to Python `compare_checkpoints` with the baseline first. Compare paired pass changes as well as reward wins.
- Set `capacity` alone for immediate rejection, or add `queueSize` and `queueTimeoutMs` for bounded waiting. Use `physicalCapacity` alone when an external pool already manages admission. Pass an HTTP abort signal to `handle` and await `shutdown()` before closing resources.
- Inspect the Tinker SDK result with `result.report()`. Check effective groups, weighted tokens and confirmed optimizer updates before comparing checkpoints.

## Use These Defaults

- Record calls with the `onTurnRecord` forward option. It works on `agent()`,
  `ax()` and `flow()` programs and receives one `AxTurnRecord` per model call.
- Serve a TypeScript agent to a Python trainer with `new AxStepServer({ program,
  metric, support, stages, capacity })` and put its `handle()` behind any HTTP
  server. Call `reap()` on an interval.
- Train the agent's `executor` stage (the default). Let a `support` model answer
  the distiller and responder.
- For a first run with no hardware, point users at Tinker's free tier from
  Python: base model `thinkingmachines/Inkling-2-Mini:peft:65536:free` with
  `axllm.train.tinker_sdk.grpo_train`.
- Use the same metric shape as `optimize()`: it gets `{ prediction, example }`
  and returns a number, ideally `0..1`.

## Critical Rules

- `program` in `AxStepServer` is a factory: every episode needs a fresh agent.
- An `AxStepServer` needs `metric` or `run`; it throws without one. `stages`
  defaults to `['executor']`, `capacity` 0 means no limit, `timeoutMs` defaults
  to 5 minutes.
- A stage that is trained cannot be routed to `support`.
- If the `onTurnRecord` callback throws, the run ends with that error.
- `record.messages` is the prompt exactly as sent; `record.reply` is the model
  text; `record.accepted` says whether Ax used it and `record.correction` holds
  the message Ax sent back when it did not; `record.execution` (code stages)
  holds the code, the output the next prompt shows and `isError`.
- Use `agent.getReplyContract('executor')` (or
  `AxAgent.replyContractFor(signature, config, stage)` before an agent exists)
  to write valid code-stage replies; never copy prompt text into a test.
- `promptLayout: 'append'` makes each executor turn extend the previous prompt,
  so engines that train one sequence per run (TRL GRPO, verl) can train every
  executor turn. The distiller and responder keep the default layout.
- An AxGen reports the stage from its `stage` option (`'gen'` when unset); an
  AxFlow labels calls with the node name (`componentId: 'flow.node.<node>'`).
- Step servers serve agents only. Train an AxGen or AxFlow from Python.
- Do not claim a model got better without a held-out comparison; report
  `pass_rate_interval(passed, total)` beside each pass rate.

## Turn Records

```typescript
import { AxJSRuntime, type AxTurnRecord, agent, ai } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });
const analyst = agent('question:string, notes:string -> answer:string', {
  contextFields: ['notes'],
  runtime: new AxJSRuntime(),
});

const records: AxTurnRecord[] = [];
await analyst.forward(
  llm,
  { question: 'Which region grew fastest?', notes: 'north 120 -> 126, south 80 -> 104' },
  { usageContext: { runId: 'run-1' }, onTurnRecord: (r) => { records.push(r); } }
);

// Accepted executor turns whose code ran cleanly, as chat SFT rows.
const rows = records
  .filter((r) => r.identity.stage === 'executor' && r.accepted && !r.execution?.isError)
  .map((r) => ({ messages: [...r.messages, { role: 'assistant', content: r.reply }] }));
```

## Step Server

```typescript
import { createServer } from 'node:http';
import { AxJSRuntime, AxStepServer, agent, ai } from '@ax-llm/ax';

const support = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });

const steps = new AxStepServer({
  program: () =>
    agent('question:string -> answer:string', { runtime: new AxJSRuntime() }),
  metric: ({ prediction, example }) =>
    String((prediction as { answer?: unknown }).answer).trim() ===
    String((example as { answer: string }).answer)
      ? 1
      : 0,
  support,
  stages: ['executor'],
  capacity: 8,
});

const server = createServer(async (req, res) => {
  const disconnect = new AbortController();
  res.once('close', () => {
    if (!res.writableFinished) disconnect.abort();
  });

  let body: unknown;
  try {
    let text = '';
    req.setEncoding('utf8');
    for await (const chunk of req) text += chunk;
    body = text ? JSON.parse(text) : undefined;
  } catch {
    if (res.destroyed) return;
    body = null;
  }
  const { status, body: out } = await steps.handle({
    method: req.method ?? 'GET',
    path: req.url ?? '/',
    body,
    signal: disconnect.signal,
  });
  if (res.destroyed) return;
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(out));
});

server.listen(8090, '127.0.0.1');
const reaper = setInterval(() => steps.reap(), 1000).unref();

async function shutdown() {
  server.close();
  clearInterval(reaper);
  await steps.shutdown();
  // Shared simulator and grading resources can close here.
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
```

The Python trainer then uses `axllm.train.remote.RemoteAgent('http://127.0.0.1:8090')`
wherever it takes a program (`rollout_groups`, `tinker_sdk.grpo_train`, the TRL
rollout function, the verl agent loop), without a metric or support model.

## Using A Model Trained On Tinker

Tinker Serving exposes trained checkpoints through an OpenAI-compatible API.
The model string is the serving model ID and the `tinker://` sampler-weights
path joined by `;`, and the training session that saved the checkpoint must be
finished first.

```typescript
const trained = ai({
  name: 'openai-compatible',
  apiKey: process.env.TINKER_API_KEY!,
  apiURL: 'https://serving.thinkingmachines.dev/prod/oai/api/v1',
  config: {
    model:
      'thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>',
  },
});
```

## Read More

- Website: `/typescript/training/` (overview, Tinker walkthrough, any language,
  engines).
- `docs/AGENT_TRAINING.md` and `docs/AGENT_TRAINING_STEP_PROTOCOL.md` in the
  repository.
- `src/examples/typescript/short-agents/turn-records.ts` and
  `src/examples/typescript/short-agents/step-server.ts`.

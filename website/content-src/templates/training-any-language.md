# Train From Any Language

Training engines are written in Python, but your Ax program does not have to
be. Ax gives every language two pieces: **turn records**, which capture each
model call a run makes, and a **step server**, which lets the Python trainer
play your program in its own process and language.

## Turn Records: Every Call, Exactly As Sent

Pass a turn-record callback when you run a program and Ax hands you one record
per model call as it finishes:

- **identity** — which program, which stage (an agent's distiller, executor or
  responder; an AxGen's own stage; a flow's node) and which turn,
- **messages** — the prompt exactly as it went to the model,
- **reply** — the model's text,
- **accepted** — whether Ax took the reply, and if not, the **correction** it
  sent back,
- **execution** — for an agent's code turns, the code, what it printed, and
  whether it raised an error,
- token usage.

That is all a trainer needs to learn from real production prompts, including
the times the model got the format wrong.

{{trainingTurnRecordsExample}}

The records are useful even without training: they are a complete audit log of
what your program asked the model and what it got back. Write the accepted
turns as chat-format JSONL and you have an SFT dataset.

## Step Servers: Train An Agent Where It Lives

{{< svg "step-server" "Training an agent that runs in another language" >}}

A step server keeps your agent, its tools, its runtime and your metric in your
process. The Python trainer connects over HTTP with the `ax-step/1` protocol:
for each run it asks the server to start an episode, receives the prompt for
each trained turn, writes the reply with the model being trained, and gets the
score at the end. Stages you do not train are answered on the server by a
`support` model you choose.

{{trainingStepServerExample}}

On the trainer's side, `RemoteAgent(url)` goes wherever `axllm.train` takes a
program — `rollout_groups`, Tinker's `grpo_train`, the TRL rollout function or
the verl agent loop — with no metric or support model, because the server owns
those:

```python
from axllm.train import rollout_groups
from axllm.train.remote import RemoteAgent

remote = RemoteAgent("http://127.0.0.1:8090")
groups = rollout_groups(remote, examples, policy=policy, n=8)
```

```mermaid
sequenceDiagram
  participant T as Python trainer
  participant S as Step server
  participant A as Your agent
  T->>S: start an episode for this example
  S->>A: forward(example)
  A-->>S: prompt for the executor turn
  S-->>T: prompt
  T->>T: the model being trained writes a reply
  T->>S: reply
  S->>A: reply, agent runs its code
  A-->>S: finished prediction
  S-->>T: score from your metric
```

Every language's step server has the same shape: a factory that returns a fresh
agent per episode, a metric, an optional support model, the trained stages
(executor by default) and a capacity that caps open episodes. Working servers
in all six languages live in
[scripts/step-server-check](https://github.com/ax-llm/ax/tree/main/scripts/step-server-check)
and are checked against the same Python client in CI.

Step servers serve agents. An AxGen or AxFlow in another process has no step
server yet; train those from Python, or record their turns and train on the
records.

## One simulator, several instruction sets

Use a training host to collect demonstrations and a separate test host for evaluation. Register trusted instructions on the test host under a name such as `gepa`. A Python trainer can try the original weights and the new weights with each instruction set on the same test cases. The server creates a fresh agent each time. [Compare the four combinations](https://github.com/ax-llm/ax/blob/main/docs/ENVIRONMENTS.md#compare-weights-and-instructions-on-one-host).

### Compare two sets of instructions with the same model

Assume a training server on port 8090 and a test server on port 8091. Use the
same frozen policy for both test runs. Only the second run uses the registered
instructions. Replace `policy` with your existing sampling policy.

```python
from axllm.train import compare_checkpoints, rollout_groups
from axllm.train.remote import RemoteAgent

train = RemoteAgent("http://127.0.0.1:8090")
test = RemoteAgent("http://127.0.0.1:8091")
groups = rollout_groups(train, train.examples(), policy=policy, n=2)

rows = compare_checkpoints(
    test, {"original": policy, "revised": policy}, test.examples(),
    artifacts={"revised": "gepa"},
)
print(rows["revised"]["improvements"], rows["revised"]["regressions"])
```

The first number counts cases that changed from fail to pass. The second
counts cases that changed from pass to fail. A scripted policy can test
the wiring. Use an actual model to measure quality.

If you have four simulators, advertise a capacity of four. Add a bounded queue if the next request should wait. When a simulator pool already handles waiting, use physical capacity alone so the trainer still knows how many attempts can run together.

## Run the comparison more than once

Give each policy the same test cases in fresh worlds. Each trial compares both
policies on the same seeds. Ax alternates which one runs first, so you can see
whether an improvement holds across trials even when the order changes.

Turn on diagnostics to see model calls, reported tokens, tool failures and
retries for each policy. The shareable summary shows which cases failed and
which checks they missed. Full runs contain predictions and turn records.

[Compare policies in TypeScript, Python, Go, Java, Rust and C++](https://github.com/ax-llm/ax/blob/main/docs/ENVIRONMENTS.md#repeated-trials-and-diagnostics).

## Using The Trained Model From {{language}}

When training is done, Tinker Serving puts the checkpoint behind an
OpenAI-compatible API, so {{language}} can call it with Ax's OpenAI-compatible
client. See [Serve it to every language](/{{languageId}}/training/tinker/#step-7-serve-it-to-every-language).

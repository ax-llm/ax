---
name: "ax-go-train"
description: "Use when writing Go code with `github.com/ax-llm/ax/packages/go` for training or fine-tuning the model behind an agent, AxGen or AxFlow: turn records, reply contracts, step servers, the Python axllm.train package, GRPO and SFT, Tinker (including its free tier), TRL and verl."
version: "25.6.18"
---
# Ax Training For Go

This skill helps an agent write Go code with the generated Ax package `github.com/ax-llm/ax/packages/go`. Use the generated package API, examples, and manifests; do not import TypeScript-only APIs unless you are editing the TypeScript package.

## When To Use

- Record every model call of a run as a turn record to build SFT or RL data.
- Serve an agent to a Python trainer over the ax-step/1 step-server protocol.
- Train with GRPO or SFT from Python: axllm.train, axllm.train.tinker_sdk, the TRL and verl adapters.
- Check a trained model's replies against a stage's reply contract, and compare checkpoints with an interval, not a bare pass rate.

## Package Facts

- Language: Go.
- Package: `github.com/ax-llm/ax/packages/go`.
- Package API docs: `API.md` and `axir-api.json`.
- Capability manifest: `axir-capabilities.json`.
- Runnable examples: `examples/`.
- Real network support: yes.
- Scripted no-key transport support: yes.
- Runtime profiles: `javascript-goja`.

## Core Pattern

```go
import (
    "net/http"

    ax "github.com/ax-llm/ax/packages/go"
    "github.com/ax-llm/ax/packages/go/train"
)

steps, err := train.NewStepServer(train.StepOptions{
    Program:  makeAgent, // func() *ax.AxAgent: a fresh agent with its runtime
    Metric:   exact,     // func(prediction ax.Value, example map[string]ax.Value) (float64, error)
    Support:  support,   // answers the stages the trainer does not train
    Stages:   []string{"executor"},
    Capacity: 8,
})
if err != nil {
    return err
}
go steps.ReapUntil(ctx)
return http.ListenAndServe("127.0.0.1:8090", steps)
```

## Training Engines Are Python

Training engines (Tinker, TRL, verl) run in Python, in the `axllm.train` package. A Go program gives a trainer two things: turn records of real runs, and a step server that lets a Python trainer play the model behind a Go agent.

## Seeded environments

Create `train.Environment[World]` with `Setup`, `GenerateTask`, `Program` and `Verify`. Set `Counts` per split and register named `Artifacts` on `StepOptions`. Use `train.BindCandidate(ctx, worker)` for fresh workers created inside a custom policy. Call `Shutdown(ctx)` before closing the pool.

Call `CompareReport` with `train.ComparisonReportOptions{Trials: 2, Diagnostics: true, VerifyPairs: true}`. Share `report.Summary`.
Each trial uses fresh worlds, alternating policy order while comparing against the first declared policy. Pass the policy's options to the program so Ax can record turns and scoped diagnostics.

Use fresh worlds per attempt. Only the configured split changes size. Keep the test endpoint separate and select trusted candidate names with `RemoteAgent.with_optimization(name)`. Required checks gate demonstrations independently of partial rewards.

## Turn Records

- Set `"onTurnRecord"` (an `AxTurnRecordFn`, `func(record map[string]Value) error`) in a forward's options to get one record for every model call of the run, in call order. A record holds `identity` (the stage identity: `agentId`, `stage`, `componentId`, `turn`, `runId`), `messages` (the prompt exactly as sent), `reply`, `accepted`, `correction` (what Ax sent back when it refused the reply), `usage`, and for code stages `execution` (`code`, `output`, `isError`).
- Keep accepted turns of passing runs whose code ran cleanly (`accepted` true, `execution.isError` false) as SFT rows: the prompt plus the reply as the assistant message.
- If the callback fails, the run ends with that error.
- `agent.GetReplyContract("executor")` (or `"distiller"`) (or `axllm.AgentReplyContractFor(signature, options, "executor")` before an agent exists) says what a code-stage reply must carry; use it to check a trained model's replies instead of copying prompt text.
- `"promptLayout": "append"` in the agent's options makes each executor turn extend the previous turn's prompt, so engines that train one sequence per run (TRL GRPO, verl) can train every executor turn. The distiller and responder keep the default layout.
- An AxGen reports its `stage` option as the stage (`gen` when unset); an AxFlow labels each node's calls with the node name (`componentId` `flow.node.<name>`).
- The agent-observability skill describes every record field.

## Step Server

A step server speaks `ax-step/1`: it runs the agent, parks every call from a trained stage for the trainer, answers the other stages with `support`, scores the finished run with the metric, and returns the score with the run's turn records.

- `train.NewStepServer(train.StepOptions{...})` in `github.com/ax-llm/ax/packages/go/train` returns an `http.Handler`. Serve it with `net/http` and run `go steps.ReapUntil(ctx)` (or call `Reap()` on an interval); `Close()` abandons open episodes. Options: `Program` (`func() *ax.AxAgent`), `Metric` or `Run`, `Support` (an `ax.AIClient`), `Stages`, `Routes`, `Features`, `ForwardOptions`, `ErrorScore`, `Timeout`, `Capacity` and `Examples` (served at `GET /step/examples`).
- The program is a factory: every episode runs a fresh agent. The server needs a metric or a run function, which runs and grades an episode itself (more than one forward, or a task that grades itself) and returns the prediction, the score and info fields.
- Stages default to `executor`. A trained stage cannot be routed to `support`; without a support model the trainer answers the other stages too, recorded as not trained. Routes map a stage, or `helper` for calls without a stage, to `policy` or `support`.
- Admission lasts through grading and teardown. Set capacity for the server pool, adding a bounded queue if needed. With an external pool, set physical capacity alone. A full queue returns 503. The timeout (5 minutes by default) is how long the server waits for the agent's next call and how long an idle episode lives before it is reaped.
- Step servers serve agents only. Train an AxGen or AxFlow from Python.

## The Python Trainer

Use `axllm.train.environment` with `program=lambda world: RemoteAgent(url)` when Python owns the simulator and verifier. Only generated inputs reach the remote host. Keep private reference state in the trainer and bind each attempt to an isolated sandbox.

`axllm.train.remote.RemoteAgent(url)` goes wherever `axllm.train` takes a program: `rollout_groups`, `axllm.train.tinker_sdk.grpo_train`, the TRL rollout function, the verl agent loop. Leave out the metric and support model, which are the server's; stages default to the server's, and stages that differ from them are refused.

```python
import tinker
from tinker_cookbook import model_info, renderers
from tinker_cookbook.tokenizer_utils import get_tokenizer
from axllm.train.remote import RemoteAgent
from axllm.train.tinker_sdk import check_access, grpo_train

base = "thinkingmachines/Inkling-2-Mini:peft:65536:free"  # Tinker's free tier
renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(base), get_tokenizer(base))
check_access()  # fails at once on a billing (402) or key error
training_client = tinker.ServiceClient().create_lora_training_client(base_model=base, rank=32).result()
result = grpo_train(training_client, RemoteAgent("http://127.0.0.1:8090"), examples,
                    metric=None, renderer=renderer, group_size=8, save_as="ax-grpo")
```

- Tinker Serving serves a trained checkpoint to any language through its OpenAI-compatible API: use this package's `openai-compatible` provider with base URL `https://serving.thinkingmachines.dev/prod/oai/api/v1`, `TINKER_API_KEY` as the key, and a model string that joins a serving model ID and the `tinker://` sampler-weights path with `;` (for example `thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>`). The training session that saved the checkpoint must be finished first.
- Do not claim a model got better without a held-out comparison: report `axllm.train.pass_rate_interval(passed, total)` beside each pass rate.
- See `docs/AGENT_TRAINING.md` and `docs/AGENT_TRAINING_STEP_PROTOCOL.md` in the Ax repository, and `scripts/step-server-check/` for a small working server in each language.
## Relevant API Surface

- Agents And RLM: `axllm.NewAgent`, `axllm.AxAgent`, `AxAgent.AddChildAgent`, `AxAgent.StreamingForward`

## Guardrails

- Start from package examples for exact native syntax before inventing a new call shape.
- Use `provider-api` examples only when the user explicitly has provider credentials available.
- Use `no-key` examples for deterministic local checks and provider request mapping.
- Treat AxIR as the source of generated package truth: if package docs disagree with source code, update the compiler and regenerate packages.
- Do not copy repo-maintainer skills from `tools/*/skills/` into user packages.

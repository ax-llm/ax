---
name: "ax-python-train"
description: "Use when writing Python code with `axllm` for training or fine-tuning the model behind an agent, AxGen or AxFlow: turn records, reply contracts, step servers, the Python axllm.train package, GRPO and SFT, Tinker (including its free tier), TRL and verl."
version: "25.6.18"
---
# Ax Training For Python

This skill helps an agent write Python code with the generated Ax package `axllm`. Use the generated package API, examples, and manifests; do not import TypeScript-only APIs unless you are editing the TypeScript package.

## When To Use

- Record every model call of a run as a turn record to build SFT or RL data.
- Serve an agent to a Python trainer over the ax-step/1 step-server protocol.
- Train with GRPO or SFT from Python: axllm.train, axllm.train.tinker_sdk, the TRL and verl adapters.
- Check a trained model's replies against a stage's reply contract, and compare checkpoints with an interval, not a bare pass rate.

## Package Facts

- Language: Python.
- Package: `axllm`.
- Package API docs: `API.md` and `axir-api.json`.
- Capability manifest: `axir-capabilities.json`.
- Runnable examples: `examples/`.
- Real network support: yes.
- Scripted no-key transport support: yes.
- Runtime profiles: `javascript-quickjs`, `python-pyodide`.

## Core Pattern

```python
from axllm import agent
from axllm.train import pass_rate_interval, rollout_groups, sft_records

def make_agent():  # a fresh agent for every run
    return agent("question:string -> answer:string", {"runtime": runtime})

def exact(payload):  # the optimizers' metric shape
    return 1.0 if str(payload["prediction"].get("answer")).strip() == payload["example"]["answer"] else 0.0

# policy(observation) returns the reply text, or a Completion with token ids.
groups = rollout_groups(make_agent, examples, policy=policy, metric=exact, n=8, support=support)
rows = sft_records(groups, min_score=1.0, prompt_completion=True)
runs = [run for group in groups for run in group.runs]
low, high = pass_rate_interval(sum(run.score == 1.0 for run in runs), len(runs))
```

## axllm.train

Use `environment(setup=..., program=..., generate_task=..., verify=..., stages=...)` for seeded, isolated tasks. Return (inputs, expected) from generate_task and named boolean checks from verify. Use `objectives` to rank passing attempts. Run `env.audit(probes)` on validation scenarios, `env.optimize(teacher, policy=...)` for GEPA, `env.collect(teacher_policy)` for verified SFT, `env.train(client, renderer=renderer, curriculum=Curriculum())` for GRPO, and `env.compare(policies)` for paired held-out evaluation.

By default `sft_records` requires a verified pass or a scalar score of at least one. An explicit `min_score=None` removes the scalar threshold. A verified 0.75 pass qualifies by default. An explicit `min_score=1.0` adds a scalar cutoff and excludes it. Failed checks block both SFT and GEPA demos. A custom run may return a grade at reset without any turns. A plain local program must record its calls.

`axllm.train` needs no extra dependency. The engine adapters need `pip install "axllm[tinker]"`, `"axllm[trl]"` or `"axllm[verl]"` (Linux GPUs with vLLM or SGLang).

- A policy is the model being trained: a function from an `Observation` (`messages`, `identity`, `stage`, `turn`, `episode_id`, `run_id`) to the reply text, or to a `Completion` carrying `prompt_ids`, `completion_ids` and `logprobs` as well. Engines that train on tokens need the `Completion` form. Give `finish_reason="length"` (with empty text) for a reply cut off at the token limit, so the agent asks again instead of correcting it.
- `rollout(program, example, policy=, metric=, support=)` plays one scored `Run` with every call as a `Turn` (`messages`, `reply`, `accepted`, `correction`, `execution`, `trained`). `rollout_groups(program, examples, policy=, metric=, n=8)` returns GRPO `Group`s with `scores` and `advantages` and warns about groups that all scored the same (usually a policy sampling at temperature 0). `lockstep_rollouts(make_agent, examples, policy=batch_policy)` asks for completions in batches; `Episode(program, example, ...)` drives one run a call at a time with `reset()`, `step(completion)` and `abandon()`.
- `program` is an agent, an AxGen, an AxFlow, a function returning a fresh one, or a `RemoteAgent`. `stages=None` means `default_stages(program)`: an agent's `executor`, an AxGen's `stage` option (`gen` when unset), every node of an AxFlow, a step server's own stages.
- The metric has the optimizers' shape: it gets `{"prediction": ..., "example": ...}` and returns a number, ideally 0 to 1. A run the agent cannot finish keeps its error on `run.error` and scores `error_score` (0); an error the policy or the metric raises ends the rollout. `run=` replaces the forward and the metric: `run(client, example, options)` returns `{"prediction", "score", "info"}`; pass `options` to every forward, since it carries `on_turn_record`. A run that makes no model call is refused.
- `support` answers the stages you do not train; without it the policy answers them, recorded as not trained. `routes` maps a stage, or `"helper"` for calls without a stage, to `"policy"` or `"support"`; a trained stage cannot go to support.
- `sft_records(runs, prompt_completion=True)` turns the accepted turns of passing runs into SFT rows, the target being the reply exactly as Ax accepted it; the prompt/completion form keeps the loss on the reply only. `training_sequence(run.turns)` is the one token sequence a run supports, for engines that train one sequence per attempt.
- `check_reply(contract, text)` returns the code a distiller or executor stage would run for a reply, or raises `ValueError` saying why the agent would refuse it; `code_reply(contract, code)` builds the JSON reply a stage asks for. The contract comes from `agent.get_reply_contract("executor")`, `AxAgent.reply_contract_for(signature, options, "executor")` or a `RemoteAgent`'s `get_reply_contract()`.
- `compare_checkpoints` defaults to distinct test seeds. For named cases supply `case_key=lambda case: case['task']` and `held_out=True`. Enable `verify_pairs=True` to compare local inputs and references privately or check an opaque `metadata.task_id` from the host. Never publish the private answer as an ID.
- Use `env.compare_report(policies, trials=2, diagnostics=True, verify_pairs=True)` for a local repeated comparison. Share `report["summary"]` for per-trial outcomes and counters without predictions or turn records.
- `pass_rate_interval(passed, total)` is a 95% Wilson interval. Report it beside each rate. For paired comparisons, count improvements and regressions and estimate uncertainty on their difference. Overlap of separate intervals cannot settle that comparison.
- Records come from the agent's `on_turn_record` forward option, and `"prompt_layout": "append"` makes each executor turn extend the previous prompt for engines that train one sequence per run; the agent-observability skill describes both.

## Tinker: axllm.train.tinker_sdk

Tinker's free tier trains `thinkingmachines/Inkling-2-Mini:peft:65536:free` at $0 (a 64K context limit and rate limits). Use it for a first run with no hardware. Set `TINKER_API_KEY`.

```python
import tinker
from tinker_cookbook import model_info, renderers
from tinker_cookbook.tokenizer_utils import get_tokenizer
from axllm.train.tinker_sdk import ai_from_checkpoint, check_access, grpo_train

base = "thinkingmachines/Inkling-2-Mini:peft:65536:free"
renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(base), get_tokenizer(base))
check_access()  # raises tinker.BillingError (HTTP 402) or AuthenticationError at once
service = tinker.ServiceClient()
training_client = service.create_lora_training_client(base_model=base, rank=32).result()
result = grpo_train(training_client, make_agent, examples, metric=exact, renderer=renderer,
                    group_size=8, groups_per_step=8, steps=20, save_as="ax-grpo")
trained = ai_from_checkpoint(result.checkpoint, renderer=renderer, service_client=service)
prediction = make_agent().forward(trained, {"question": "What is 2 + 3?"})
```

- `grpo_train(training_client, program, examples, metric=, renderer=, group_size=8, ...)` saves the weights for sampling each step, plays `group_size` runs of each example with a `TinkerPolicy`, gives each run its score minus its group's mean, skips groups that all scored the same, and trains on the sampled tokens with the `importance_sampling` loss. `group_size` must be at least 2; sampling defaults to temperature 1.0. `program` is a function returning a fresh agent (runs play `concurrency` at a time) or a `RemoteAgent` (then `metric=None`). It returns a `TrainResult`: `steps` (one metrics dict per step: `mean_score`, `datums`, `groups_skipped`, `coverage`, ...) and `checkpoint`, the `tinker://` path saved when given `save_as`.
- `sft_train(training_client, rows, renderer, epochs=, batch_size=, learning_rate=1e-4)` fine-tunes on `sft_records(..., prompt_completion=True)` rows with the loss on the reply only.
- `TinkerAI(sampling_client, renderer, max_tokens=, temperature=0)` is an Ax client on a `SamplingClient` for any `ax`, agent or flow; `TinkerPolicy` is the matching `axllm.train` policy. `save_checkpoint(training_client, name)` returns a `tinker://` path, and `ai_from_checkpoint(path, renderer=, service_client=)` turns it into a `TinkerAI`.
- Call `check_access()` before a job: while billing is blocked the SDK otherwise waits up to an hour. Every Tinker call gives up after `timeout` seconds (`DEFAULT_TIMEOUT`, 600) with `TinkerTimeoutError`. The loops block on the SDK's futures, so do not call them inside a running event loop.
- Tinker Serving serves a finished training session's checkpoint through an OpenAI-compatible API: `ai("openai-compatible", api_key=os.environ["TINKER_API_KEY"], base_url="https://serving.thinkingmachines.dev/prod/oai/api/v1", model="thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>")`.
- `axllm.train.tinker` plugs runs into the Tinker cookbook's own RL loop instead: `AxEnv`, `AxGroupBuilder`, `AxDataset`, `AxDatasetBuilder` and `sft_dataset_builder`. Tinker samples only the policy there, so a stage you do not train needs a `support` model.
- Package examples: `examples/tinker_sdk_no_key.py` (stand-in clients, no key) and `examples/tinker_sdk_real_run.py` (a real run on the free tier, with a cost estimate and a confirmation).

## Agents In Another Process Or Language

A step server (`ax-step/1`) runs the agent, its support model, runtime and metric, and parks every call from a trained stage for the trainer. TypeScript, Go, Java, Rust and C++ ship step servers too; `axllm.train.remote` has both ends in Python.

```python
from axllm.train import rollout_groups
from axllm.train.remote import RemoteAgent, StepServer

server = StepServer(make_agent, metric=exact, support=support, capacity=8)
url = server.start(port=8090)  # background thread; server.stop() ends it

remote = RemoteAgent(url)  # in the trainer: no metric, no support
groups = rollout_groups(remote, examples, policy=policy, n=8)
```

- `StepServer(program, metric=, support=, stages=, capacity=0, timeout=300.0, routes=, run=, examples=)`: `program` must be a function returning a fresh agent, and a metric or `run` is required. `stages` defaults to `default_stages(program)`. Capacity 0 means no limit; an idle episode is reaped after `timeout` seconds.
- Use separate train and test hosts. `grpo_train` rejects held-out scenarios before sampling and respects advertised capacity by default. Its `policy_prompt_tokens` and `policy_completion_tokens` include helpers and retries. Use `policy_calls` and both observation counts to check coverage.
- `RemoteAgent(url)` goes wherever `axllm.train` takes a program: `rollout`, `rollout_groups`, `Episode`, `grpo_train`, the TRL rollout function, the verl loop and the Tinker dataset builder. Its `stages`, `capacity`, `get_reply_contract()` and `examples()` come from the server. With a remote program, `retries=` on `rollout`, `rollout_groups` and the adapters plays a run again when the server lost it (410), timed it out (504) or had no free slot (503).
- Step servers serve agents only. An AxGen or AxFlow trains in-process.

## TRL And verl

```python
from trl import GRPOConfig, GRPOTrainer, SFTConfig, SFTTrainer
from axllm.train.trl import example_dataset, grpo_rollout_func, metric_reward, sft_dataset

SFTTrainer(model=model_id, train_dataset=sft_dataset(rows),
           args=SFTConfig(completion_only_loss=True, max_length=8192)).train()
GRPOTrainer(model=model_id, reward_funcs=metric_reward, train_dataset=example_dataset(examples),
            rollout_func=grpo_rollout_func(make_agent, metric=exact, support=support),
            args=GRPOConfig(num_generations=8, temperature=0.8)).train()
```

- Agent prompts are long (about 1,700 tokens for a one-field executor), so raise TRL's `max_length` for SFT; at the default 1,024 every row is cut off and dropped. `HFPolicy` samples from a Hugging Face model and keeps its tokens; `grpo_rollout_func(..., lockstep=True)` runs a batch's prompts at once.
- verl: register `axllm.train.verl.AxAgentLoop` in the file named by `actor_rollout_ref.rollout.agent.agent_loop_config_path`, naming `program`, `metric` and optionally `support` as `"package.module:name"` import paths (or `program` as a step server URL). Write the dataset with `axllm.train.verl_data.example_rows(examples)`, which does not import verl, and raise verl's prompt lengths to fit agent prompts.
- TRL and verl train one sequence per run: the first trained turn plus its retries. Set the agent's `"prompt_layout": "append"` so that sequence covers every executor turn.

See `docs/AGENT_TRAINING.md` in the Ax repository and the package examples `examples/agent_training_no_key.py` and `examples/program_training_no_key.py`.
## Relevant API Surface

- Agents And RLM: `agent`, `AxAgent`, `AxAgent.add_child_agent`, `AxAgent.streaming_forward`

## Guardrails

- Start from package examples for exact native syntax before inventing a new call shape.
- Use `provider-api` examples only when the user explicitly has provider credentials available.
- Use `no-key` examples for deterministic local checks and provider request mapping.
- Treat AxIR as the source of generated package truth: if package docs disagree with source code, update the compiler and regenerate packages.
- Do not copy repo-maintainer skills from `tools/*/skills/` into user packages.

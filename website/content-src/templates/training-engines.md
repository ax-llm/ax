# Training Engines

Ax produces scored runs; a training engine turns them into new weights. The
same program, examples and metric work with all three engines below, so you can
start on Tinker's free tier and move to your own GPUs later without changing
your program.

| Engine | Install | Where it runs | Good for |
| --- | --- | --- | --- |
| [Tinker](/{{languageId}}/training/tinker/) SDK | `pip install "axllm[tinker]"` | Tinker's GPUs; your laptop drives it | Starting out, no hardware, free tier |
| Tinker cookbook | `pip install "axllm[tinker]"` | Tinker's GPUs, the cookbook's RL loop | Teams already using the cookbook's recipes |
| Hugging Face TRL | `pip install "axllm[trl]"` | Your Mac, a GPU box | Small models locally, full control |
| verl | `pip install "axllm[verl]"` | A Linux GPU cluster with vLLM or SGLang | Large-scale RL |

All of them sit on the same building blocks in `axllm.train`:

| Function | What it gives you |
| --- | --- |
| `rollout(program, example, policy=, metric=, support=)` | One scored run, with every model call as a turn |
| `rollout_groups(program, examples, n=8, ...)` | GRPO groups: `n` runs of each example, with scores and advantages |
| `environment(setup=..., generate_task=..., program=..., verify=...)` | Reusable seeded worlds for evaluation, GEPA and training |
| `sft_records(runs)` | Verified environment passes or scalar scores of at least 1 by default |
| `sft_records(runs, min_score=1.0)` | Chat SFT rows from passing runs; the target is the reply Ax accepted |
| `training_sequence(run.turns)` | The one token sequence a run supports, for engines that train one sequence per run |
| `Episode(program, example, ...)` | A run driven one model call at a time: `reset()`, `step(completion)` |
| `check_reply(contract, text)` | Checks a reply the way the program would, for offline evaluation |
| `pass_rate_interval(passed, total)` | A 95% interval for a pass rate, to compare checkpoints honestly |

The *policy* is the model being trained: a function from an observation (the
exact prompt, the stage, the turn) to a reply. A *support* model answers the
stages you do not train — for an agent, often the distiller and responder.

## Did the model have anything to learn?

Imagine four attempts at the same invoice. If every answer earns 0.3, the trainer has no better attempt to favor. Check the verifier and try easier cases if the model never succeeds. If every attempt earns full credit, try harder ones.

With the Tinker SDK, call `result.report()`. Look at `groups_flat`, `useful_trajectories` and `signal_updates`. These tell you how often the model had a choice between better and worse answers and whether useful training data reached the optimizer. Compare checkpoints on fresh cases to find out whether the model improved.

## Tinker

The [Tinker walkthrough](/{{languageId}}/training/tinker/) covers the SDK loops
`sft_train` and `grpo_train`, `TinkerAI`, `ai_from_checkpoint` and serving.

The cookbook adapter, `axllm.train.tinker`, turns runs into Tinker cookbook
environments (`AxEnv`, `AxGroupBuilder`, `AxDatasetBuilder`) for
`tinker_cookbook.rl.train`. Tinker samples only the policy, so a call from a
stage you do not train needs a `support` model. Both Tinker paths split a run
into one training example for every place the prompt stops extending, so every
trained turn is trained.

## Hugging Face TRL

```python
from trl import GRPOConfig, GRPOTrainer, SFTConfig, SFTTrainer
from axllm.train import rollout_groups, sft_records
from axllm.train.trl import example_dataset, grpo_rollout_func, metric_reward, sft_dataset

# SFT on good runs from a teacher.
groups = rollout_groups(make_agent, examples, policy=teacher, metric=metric, n=1, support=support)
rows = sft_records(groups, min_score=1.0, prompt_completion=True)
SFTTrainer(model=model_id, train_dataset=sft_dataset(rows),
           args=SFTConfig(completion_only_loss=True, max_length=8192)).train()

# GRPO with the trainer's own model playing the agent.
GRPOTrainer(
    model=model_id,
    reward_funcs=metric_reward,
    train_dataset=example_dataset(examples),
    rollout_func=grpo_rollout_func(make_agent, metric=metric, support=support),
    args=GRPOConfig(num_generations=8, temperature=0.8),
).train()
```

Agent prompts are long — an executor prompt for a one-field signature is about
1,700 tokens — so raise TRL's `max_length`; with the default of 1,024 the reply
is cut off and every row is dropped.

## verl

`axllm.train.verl.AxAgentLoop` is a verl agent loop: verl generates with the
current weights, and the loop returns your metric's score as the reward.
Register it in the file named by
`actor_rollout_ref.rollout.agent.agent_loop_config_path`:

```yaml
- name: axllm
  _target_: axllm.train.verl.AxAgentLoop
  program: my_project.training:make_agent
  metric: my_project.training:metric
  support: my_project.training:make_support
```

Write the dataset with `axllm.train.verl_data.example_rows(examples)`, which
does not import verl, so you can prepare data on a machine without it.

## Which Turns Get Trained

An agent run is several model calls. By default only the **executor** is
trained; `stages=` chooses others. `sft_records` keeps accepted turns and drops
refused replies (and, unless you allow it, turns whose code raised an error).

Engines that train one token sequence per run (TRL's GRPO, verl) can only train
turns whose prompt extends the previous one. With the default prompt layout
each executor turn is rendered afresh, so those engines train the first turn
plus any retries after a correction, and report the share they covered
(`axllm/turn_coverage` in TRL, `axllm_coverage` in verl). The later turns still
play and still count toward the score.

To train every executor turn as one sequence, build the agent with the
**append** prompt layout (`promptLayout: 'append'`; Python
`prompt_layout="append"`). Each later turn then sends the previous prompt
unchanged, the reply as an assistant message, and only what is new. A scripted
four-turn run trains all four executor turns with the append layout and one of
four with the default. The same shared prefix also lets a provider reuse its
prompt cache from turn to turn.

## AxGen And AxFlow

Training is not only for agents. An `ax()` generator is one stage, trained
whole, with no support model needed. A `flow()` labels each node's calls with
the node's name, so you can train one node and let a support model answer the
rest:

```python
from axllm import ax, flow
from axllm.train import rollout

def make_flow():
    fl = flow({"id": "support.flow"})
    fl.execute("classify", ax("question:string -> label:string"))
    fl.execute("draft", ax("question:string -> draftText:string"))
    return fl

run = rollout(make_flow, example, policy=policy, metric=metric,
              support=support, stages=("classify",))
```

## Full Reference

Every option, error case and adapter detail is in
[docs/AGENT_TRAINING.md](https://github.com/ax-llm/ax/blob/main/docs/AGENT_TRAINING.md),
and the step-server wire protocol is in
[docs/AGENT_TRAINING_STEP_PROTOCOL.md](https://github.com/ax-llm/ax/blob/main/docs/AGENT_TRAINING_STEP_PROTOCOL.md).
Runnable examples with no key and no cost live in the Python package:
`examples/agent_training_no_key.py`, `examples/program_training_no_key.py` and
`examples/tinker_sdk_no_key.py`.

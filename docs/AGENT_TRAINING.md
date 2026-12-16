# Training a Model for an Ax Program

You can train the model behind an Ax agent, AxGen or AxFlow on the program's
own runs, using the
examples and metric you already have for the optimizers. Ax plays each run,
records every model call exactly as it was sent, keeps track of what the agent
did with each reply, and scores the run with your metric. A training engine
then uses those runs for supervised fine-tuning (SFT) or reinforcement
learning (GRPO and similar).

For tasks with mutable state, see [Reproducible environments](ENVIRONMENTS.md).
The same verifier can grade agent GEPA, SFT demonstrations and GRPO attempts.
The examples include a sales simulator, grader probes and a paired checkpoint benchmark.

New to training? The website's [Training section](https://axllm.dev/python/training/)
explains SFT, RL and GRPO in plain words and walks through a first run on
Tinker's free tier.

Training happens in three layers. The first two are in every Ax language; the
third is a Python package, because the training engines are Python. An agent
in another process or language is trained through a step server (section 4).
AxGen and AxFlow programs are covered in section 5.

## Choose the learning signal

One environment can supply a different answer to each of three questions.

- **Did the attempt pass?** All mandatory checks must pass. Only verified, accepted replies can become demonstrations. A correct attempt worth 0.75 qualifies.
- **How much progress did it make?** GEPA and GRPO use the scalar. Return `Verdict(checks, reward=0.3)` for a near miss or omit the reward for the standard correctness and efficiency grade.
- **Was the attempt measurable?** Raise on broken fixtures, provider failures, invalid rewards and verification failures. The environment propagates the error through evaluation, collection and training. A scored policy failure on an ordinary program is a separate application choice. Never translate a failed verifier into a scored policy failure.

Compare baseline and candidate instructions against the same held-out scenarios with [registered remote candidates](ENVIRONMENTS.md#compare-weights-and-instructions-on-one-host). `grpo_train` rejects held-out Ax scenarios before sampling. A remote host supplies the metric, so omit it. By default GRPO uses at most eight workers and respects a smaller advertised capacity. Override `concurrency` when needed. Set `retries` to restart lost or timed-out episodes or retry when the host is full. A complete paired comparison is required. Keep training and evaluation endpoints separate.

## 1. Turn records (every language)

An agent run is several model calls: the distiller, one or more executor turns,
and the responder. Pass `onTurnRecord` (Python `on_turn_record`) as a forward
option and the agent hands you one record per call as it finishes:

```ts
const records: AxTurnRecord[] = [];
await agent.forward(ai, values, { onTurnRecord: (r) => records.push(r) });
```

Each record holds:

- `identity`: the agent (`agentId`), the `stage`, the stage's `turn` (retries
  of one turn share it) and the `runId` you passed in `usageContext`,
- `messages`: the prompt exactly as it was sent to the model,
- `reply`: the model's text,
- `accepted`: whether the agent took the reply; when it did not, `correction`
  holds the message the agent sent back,
- `execution`: for a distiller or executor call whose code ran, the code, the
  output the next turn's prompt shows for it, and whether it was an error,
- token usage.

If the callback raises, the run ends with that error, so a trainer that goes
away does not leave runs going.

`getReplyContract(stage)` (Python `get_reply_contract`) says how the executor
or distiller expects a reply to be written: the code language, the name and
title of the code field, and the output fields. Use it to write valid replies
in tests and scripted policies without copying prompt text. When the agent is
built per run and there is none yet, `AxAgent.replyContractFor(signature,
config, stage)` returns the same contract from the signature and config alone
(Python `AxAgent.reply_contract_for`, Go `AgentReplyContractFor`, Java
`AxAgent.replyContractFor`, Rust `AxAgent::reply_contract_for`, C++
`AxAgent::reply_contract_for`).

See `src/examples/typescript/short-agents/turn-records.ts`.

An AxGen and an AxFlow take the same option and hand you the same records
(section 5): an AxGen's calls are its own stage, and an AxFlow's calls are
labelled with the node that made them.

## 2. `axllm.train` (Python, no extra dependencies)

`axllm.train` runs a program on your examples with the model being trained (the
*policy*) answering the stages you train. A separate `support` model answers the
other stages; without one, the policy answers them too, untrained.

Every function and adapter that takes `stages` reads `stages=None` the same
way: it means the program's default stages. For a remote program
(`RemoteAgent`, section 4) those are the stages its step server trains
(`program.stages`); for an agent, the executor; for an AxGen or AxFlow, every
stage it records (an AxGen's own stage, each node of an AxFlow).
`default_stages(program)` returns them; a function that returns a fresh
program counts as that program.

| Function | What it gives you |
| :--- | :--- |
| `rollout(program, example, policy=, metric=, support=)` | One scored `Run`, with every call as a `Turn` |
| `rollout_groups(program, examples, n=8, ...)` | GRPO groups: `n` runs of each example, with `scores` and `advantages` |
| `sft_records(runs)` | Chat SFT rows from passing runs; the target is the reply exactly as the agent accepted it |
| `training_sequence(run.turns)` | The one token sequence a run supports, for engines that train one sequence per attempt |
| `Episode(program, example, ...)` | A run driven one model call at a time: `reset()`, `step(completion)`, `abandon()` |
| `lockstep_rollouts(make_agent, examples, policy=batch_policy)` | Many runs at once, with the policy asked for completions in batches |

The policy is a function from an `Observation` (the messages, the stage and the
turn) to the reply text, or to a `Completion` that also carries the prompt
token ids, the sampled token ids and their log-probabilities. Engines that
train on tokens need the `Completion` form. Set `finish_reason="length"` on a
`Completion` the engine cut off at its token limit: the agent then runs none
of it and asks again, as it does for a provider's cut-off reply, instead of
correcting it as a malformed reply. Until Ax core reports a cut-off reply
that does not parse as cut off, such a completion whose text does not parse
is still corrected as malformed; send empty text with it to be sure.

Each observation also names its run: `episode_id` (an `Episode`'s, or a
step server's episode id), and `run_id` when the run was started with one,
so a batch policy can tell the runs of a batch apart.

`routes` decides who answers a stage you do not train: a stage name, or
`"helper"` for calls without a stage (`llmQuery`; the agent's summarizer
calls carry the stage `summarizer`),
mapped to `"policy"` or `"support"`. A stage routed to the policy is
answered by it but recorded as not trained.

`check_reply(contract, text)` applies a stage's reply contract to a reply the
way the agent does. It returns the code the stage would run, or raises
`ValueError` saying why the agent would refuse the reply and ask again. Use
it to check a trained model's replies offline. `code_reply(contract, code)` is
the other direction: the JSON reply the stage's prompt asks for, carrying
`code`, for building a training target from a recorded program.

`pass_rate_interval(passed, total)` is a 95% Wilson interval on a pass rate.
Report it beside each rate. When both checkpoints see the same cases, count
improvements and regressions on those pairs. For uncertainty about the change,
use an interval for the paired difference. Overlap of two marginal intervals
alone cannot settle the comparison.

The metric is the one the optimizers use: it gets
`{"prediction": ..., "example": ...}` and returns a number. A run the agent
cannot finish (it runs out of steps, say) keeps its error on `run.error` and
scores `error_score` (0 by default). An error the policy or the metric raises
ends the rollout instead, since that is a bug in your setup, not a bad run.

For a run that is more than one forward, or that grades itself, pass
`run=` instead of the metric: `run(client, example, options)` gets the
policy client, the whole example and the forward options (pass them to
every agent forward; they carry `on_turn_record`), and returns
`{"prediction": ..., "score": ..., "info": {...}}`. The `info` lands in
`run.info`, as do a step server's extra result fields.

A custom run may grade a case immediately at reset. It contributes a score and
zero training tokens. A plain local program must record a model call through
the supplied client. A Python verifier wrapping a remote program owns the grade
and reads public host metadata from `run.info["remote_metadata"]`.

Run `examples/agent_training_no_key.py` in the Python package to see all of it
with a scripted policy and no key.

### Which turns get trained

By default `sft_records` requires a structured pass or a scalar score of at least one.
A verified pass with reward `0.75` qualifies by default. Setting `min_score=1.0`
adds a scalar cutoff and discards that example. An explicit `None` disables the cutoff.
GEPA bootstrap requires passing checks as well as its configured score threshold.
A failed run can still earn partial credit for search and RL.
Failed checks and errored runs are excluded even with no cutoff.

`sft_records` keeps the accepted turns of the runs you select. It leaves out
refused replies and, unless you pass `allow_runtime_errors=True`, turns whose
code raised an error.

RL engines such as TRL's `GRPOTrainer` and verl train one token sequence per
run. With the executor's default prompt layout each turn is rendered afresh,
so a later turn's prompt does not extend the earlier one, and only part of a
run fits one sequence. `training_sequence` takes the first trained turn plus
any retries after a refused reply (a retry extends the prompt it corrects).
The later turns are still played by the policy and still count towards the
score. The share of turns that was trained is reported as coverage
(`axllm/turn_coverage` in TRL logs, `axllm_coverage` in verl). Tinker does
not have this limit: the cookbook adapter and `axllm.train.tinker_sdk` both
split a run into one training example for each place the prompt stops
extending, so every trained turn is trained.

To train every turn as one sequence, build the agent with the append prompt
layout (`prompt_layout="append"` in Python, `promptLayout: 'append'` in
TypeScript). The executor's first turn is rendered as usual. Each later turn
sends the previous turn's prompt exactly as it went out, the reply the turn
used as an assistant message, and one user message with what is new: the
turn's result, then each input whose value changed since the model last saw
it (only the added part when a value grew). The result is every action log
entry the turn added, each as the default layout's log shows it but without
the code, since the reply already holds it. A scripted
four-turn run trains all four executor turns in one sequence with the append
layout, and one of four with the default.

What the default layout re-renders each turn is handled like this in the
append layout:

- The action log is never repeated or compacted in the prompt. A long run's
  prompt keeps growing, so give it a model with room for it.
- Checkpoint summaries are off for the executor, since no later turn could
  show one. The summarized actor log (restore notice and checkpoint summary)
  and the context-pressure hint appear on the first turn only.
- The system prompt is the first turn's.
- A reply cut off at the output limit is asked again with the cut-off note at
  the end of the new message, and the next turn continues from the prompt
  that got the reply.
- A reply that came as a function call (the function-calling output
  contract) cannot be followed by a user message, so the turn after it is
  rendered afresh and a new sequence starts. So does a turn whose reply the
  agent never used.

The distiller and the responder keep the default layout. The same prefix lets
a provider reuse its prompt cache from turn to turn; with context caching on,
the cache breakpoint sits on the last reply.

## 3. Training engine adapters (Python extras)

### Hugging Face TRL: `pip install axllm[trl]`

```python
from trl import GRPOConfig, GRPOTrainer, SFTConfig, SFTTrainer
from axllm.train import rollout_groups, sft_records
from axllm.train.trl import example_dataset, grpo_rollout_func, metric_reward, sft_dataset

# SFT on good runs (from a strong model, or a scripted expert).
groups = rollout_groups(make_agent, examples, policy=teacher, metric=metric, n=1, support=support)
rows = sft_records(groups, min_score=1.0, prompt_completion=True)
SFTTrainer(model=model_id, train_dataset=sft_dataset(rows),
           args=SFTConfig(completion_only_loss=True, max_length=8192, ...)).train()

# GRPO with the trainer's own model playing the executor.
GRPOTrainer(
    model=model_id,
    reward_funcs=metric_reward,
    train_dataset=example_dataset(examples),
    rollout_func=grpo_rollout_func(make_agent, metric=metric, support=support),
    args=GRPOConfig(num_generations=8, temperature=0.8, ...),
).train()
```

Agent prompts are long (the executor prompt for a one-field signature is about
1,700 tokens), so raise TRL's `max_length` for SFT; with the default of 1,024
the reply is cut off and every row is dropped.

With `lockstep=True` the rollout function runs a batch's prompts at once, in
waves of `wave` runs. For a step server `wave` defaults to the server's
capacity, because a wave opens all its episodes before answering any.
`retries=` plays a run that lost its remote episode (410, 503 or 504) again,
after `retry_backoff` seconds, doubling each time.

### verl: `pip install axllm[verl]`

`axllm.train.verl.AxAgentLoop` is a verl agent loop. verl generates through
its rollout server with the current weights, and the loop returns the run's
metric score as the reward, so no verl reward function is involved. Register it
in the file named by `actor_rollout_ref.rollout.agent.agent_loop_config_path`:

```yaml
- name: axllm
  _target_: axllm.train.verl.AxAgentLoop
  program: my_project.training:make_agent
  metric: my_project.training:metric
  support: my_project.training:make_support
```

Write the dataset with `axllm.train.verl_data.example_rows(examples)`, which
does not import verl, so it runs on a machine without it (it is also
re-exported as `axllm.train.verl.example_rows`). Each row
has verl's `ability` column: the example's own `ability` field, or else the
`ability=` argument (a string, `"agent"` by default, or a function of the
example). Raise `actor_rollout_ref.rollout.prompt_length` and
`data.max_prompt_length` to fit agent prompts; the loop refuses a first prompt
that does not fit.

`concurrency` is how many runs one loop process plays at once. For a step
server it defaults to the server's capacity, so a process never opens more
episodes than the server holds; otherwise it is 32. Several verl worker
processes each get that many, so lower it when they share one server.
`retries` plays a run that lost its remote episode (410, 503 or 504) again,
after `retry_backoff` seconds, doubling each time; the output's
`extra_fields["axllm_attempts"]` says how many tries it took.

### Tinker: `pip install axllm[tinker]`

Tinker has a free tier: the base model
`thinkingmachines/Inkling-2-Mini:peft:65536:free` is priced at $0 for training
and sampling, with a 64K context limit and rate limits (see Tinker's pricing
page for the current terms; prepaid accounts need a positive balance). Every
example below works with it, and `examples/tinker_sdk_real_run.py` uses it by
default.

There are two ways to train on Tinker. `axllm.train.tinker_sdk` drives the
Tinker SDK's `TrainingClient` and `SamplingClient` itself and needs no
cookbook driver; `axllm.train.tinker` plugs agent runs into the cookbook's own
RL loop.

#### The SDK directly: `axllm.train.tinker_sdk`

```python
import tinker
from tinker_cookbook import model_info, renderers
from tinker_cookbook.tokenizer_utils import get_tokenizer
from axllm.train import rollout_groups, sft_records
from axllm.train.tinker_sdk import ai_from_checkpoint, grpo_train, sft_train

base = "thinkingmachines/Inkling-2-Mini:peft:65536:free"  # Tinker's free tier
renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(base), get_tokenizer(base))
service = tinker.ServiceClient()  # reads TINKER_API_KEY
training_client = service.create_lora_training_client(base_model=base, rank=32).result()

# SFT on good runs: the loss is on the accepted reply only.
rows = sft_records(rollout_groups(make_agent, examples, policy=teacher, metric=metric, n=1,
                                  support=support), min_score=1.0, prompt_completion=True)
sft_train(training_client, rows, renderer, epochs=2, batch_size=8, learning_rate=1e-4)

# GRPO with the current weights playing the agent.
result = grpo_train(training_client, make_agent, examples, metric=metric, renderer=renderer,
                    group_size=8, groups_per_step=8, steps=20, learning_rate=4e-5,
                    save_as="ax-grpo-final")
for step in result.steps:
    print(step["step"], step["mean_score"], step["datums"], step["coverage"])

# The trained weights as an Ax client for any program.
ai = ai_from_checkpoint(result.checkpoint, renderer=renderer, service_client=service)
prediction = make_agent().forward(ai, {"question": "What is 2 + 3?"})
```

| Name | What it does |
| :--- | :--- |
| `TinkerPolicy(sampling_client, renderer, max_tokens=, temperature=, reply_of=)` | An `axllm.train` policy: renders the prompt with the model's chat template, samples one sequence, and returns a `Completion` with the reply text (no thinking, no special tokens), the prompt and sampled token ids and their log-probabilities |
| `TinkerAI(sampling_client, renderer, max_tokens=, temperature=0, reply_of=)` | An Ax AI client on a `SamplingClient`, for `ax`, agents and flows; reports token usage; a request's `max_tokens` and `temperature` override the defaults |
| `reply_of(message)` | The default reading of a parsed reply, the same function as `axllm.train.tinker.reply_of`: its text without thinking, or the arguments of a native call to Ax's output function |
| `sft_train(training_client, rows, renderer, epochs=, batch_size=, learning_rate=)` | Supervised fine-tuning on `sft_records` rows: one `forward_backward` (`cross_entropy`) and one `optim_step` per batch, weight on the last message only (`sft_datums` builds the datums) |
| `grpo_train(training_client, program, examples, metric=, renderer=, group_size=, stages=, ...)` | GRPO: each step saves the weights for sampling, plays `group_size` runs of each example with a `TinkerPolicy`, and trains with `importance_sampling`; without `stages`, the program's default stages |
| `save_checkpoint(training_client, name)` | Saves the weights for sampling and returns their `tinker://` path; the loops do this at the end when given `save_as` |
| `ai_from_checkpoint(path_or_sampling_client, renderer=, renderer_name=, base_model=, service_client=)` | A `TinkerAI` for saved weights; without a renderer it builds the base model's recommended one |

`grpo_train` gives each run its score minus its group's mean as the advantage
and skips a group whose runs all scored the same, since it carries no signal.
It trains every trained turn of a run on the tokens that were sampled, with
the sampler's log-probabilities (`run_datums`, which uses the cookbook's
`trajectory_to_data`): a retry after a refused reply extends the prompt it
corrects and joins its datum, and an executor turn rendered afresh starts a
new one. Runs play `concurrency` at a time (8 by default), so `program` is a
function returning a fresh agent. `stages` names the stages trained; the
policy answers the others too, untrained, unless a `support` model answers
them. Without `stages` the program's default stages are trained: an agent's
executor; every stage any other program records (an AxGen's own stage, each
node of an AxFlow, but never an agent's `summarizer` calls), in which case a
`support` model needs `stages`; and for a `RemoteAgent`, the stages its step
server trains. A run decided without a model call (a step server grading the
episode at reset) has no turns: it counts towards the group's scores and
trains nothing. Each step reports
`mean_score`, `runs`, `run_errors`, `groups_skipped`, `datums`, `tokens`,
`trained_turns`, `coverage` (the share of trained turns that carried a
gradient), `sampled_tokens`, `prompt_tokens` and Tinker's own metrics.

### Check whether the optimizer received a signal

```python
report = result.report()
print(report["status"], report["optimizer_updates"], report["signal_updates"])
print(report["groups_flat"], report["effective_groups"], report["useful_trajectories"])
```

`TrainResult.report()` adds the batches the SDK completed, including short batches and unfinished passes through the dataset. The GRPO loop skips flat groups and groups with an errored run. A mixed group has both passing and failing attempts. Even an unsolved group can carry useful signal when partial rewards differ. Identical predictions and flat rewards are separate counts. `invalid_trajectories` counts errored or turnless attempts. Review `groups_error` and `groups_skipped` alongside it.

A useful GRPO trajectory contributes a nonzero advantage on at least one loss token. `trained_turns` counts selected turns, `signal_turns` counts turns from useful trajectories, and `token_coverage` divides weighted loss tokens by sampled completion tokens. `optimizer_updates` requires a completed SDK optimizer call. `signal_updates` also requires nonzero training weights or advantages. A signal is evidence that training data reached the optimizer. Measure quality on held-out tasks.

In checkpoint comparisons and SDK GRPO, `policy_prompt_tokens` and
`policy_completion_tokens` include every policy response, including helpers
and retries. `policy_calls` counts responses. Compare it with
`policy_prompt_observations` and `policy_completion_observations`. A missing
count makes that column `None`. Explicit zero counts are measured. The older
`prompt_tokens` and `completion_tokens` (`sampled_tokens` in the SDK) count
staged turns only.

Pass `rates=(input_rate, output_rate)` in currency units per million policy tokens for sampling cost and cost per useful trajectory. Support calls and training charges are separate. Missing rates or a missing denominator give `None`. The SDK counts supervised loss tokens for SFT. Rollout group counters apply to GRPO. Use the native engine logs for optimizer steps in TRL, verl and cookbook jobs. Ax cannot infer them from rollouts.

The loops wait on each Tinker call (`.result()`), so call them from ordinary
code rather than inside a running event loop. Every wait gives up after
`timeout` seconds (600 by default; `None` waits forever) with
`TinkerTimeoutError`. That matters most when an account's billing is blocked:
Tinker answers HTTP 402, and the SDK pauses and retries every request for up to
an hour instead of failing. `check_access()` makes the SDK's single,
unretried access check and raises `tinker.BillingError` at once, so call it
before a job. A timeout or a billing, key or permission error ends a loop with
that error. A `TinkerPolicy` that hits one raises it at once on every later
call, so runs playing at the same time stop together.

Both read a reply the way the renderer parses it, without its thinking. A
model trained on tool use may answer with a native tool call, which the
renderer moves out of the text: a call to Ax's output function (`__axOutput`)
is the reply, so its arguments are sent as the reply, and any other call is
sent after the text as `{"name": ..., "arguments": ...}`, so Ax refuses what
the model did rather than an empty reply. Pass `reply_of=` (to `TinkerPolicy`,
`TinkerAI`, `ai_from_checkpoint` or `grpo_train`) to read replies your own
way. A reply the renderer cannot parse (it stopped on a request's own stop
sequence, or ran out of tokens mid-structure) is read token by token, without the
renderer's special tokens and without any thinking, finished or not. A reply
cut off at `max_tokens` comes back with no text and finish reason `length`:
an `ax` program then fails with "Max tokens reached before completion" and an
agent asks the stage again, instead of retrying a half-written answer as a
validation error. What the reply had written outside its thinking is kept in
the `Completion`'s `extra["partial_text"]`, and its tokens are still trained.

`examples/tinker_sdk_no_key.py` runs SFT, a GRPO step and the checkpoint
hand-off against stand-in Tinker clients, with no key.
`examples/tinker_sdk_real_run.py` trains for real, on the free-tier model
unless you pass `--base-model`: it prints a cost estimate
from the token counts and per-million-token prices you give it (or
`--fetch-prices`, the pricing file the cookbook reads; $0.00 for the free
tier), refuses without
`TINKER_API_KEY`, and asks before creating any client. It then runs
`check_access()` and stops with exit code 3 if Tinker refuses the account, and
gives every call `--call-timeout` seconds.

#### Serving the trained model to any language

`ai_from_checkpoint` serves the weights to Python through the Tinker SDK.
Tinker Serving (a paid beta) serves them to anything that speaks the OpenAI
chat API, at `https://serving.thinkingmachines.dev/prod/oai/api/v1` with
`TINKER_API_KEY` as the bearer key. The model string is a serving model ID and
the checkpoint's `tinker://.../sampler_weights/<name>` path joined by `;`, for
example `thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://...`.
Tinker serves a checkpoint only once the training session that saved it is
finished (`service.close("success")`, or leave a `with tinker.ServiceClient()`
block), and only as a LoRA of the same model as the serving ID. Any Ax
language then calls it with its OpenAI-compatible client, for example in
TypeScript:

```ts
const trained = ai({
  name: 'openai-compatible',
  apiKey: process.env.TINKER_API_KEY!,
  apiURL: 'https://serving.thinkingmachines.dev/prod/oai/api/v1',
  config: { model: 'thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>' },
});
```

#### The cookbook's RL loop: `axllm.train.tinker`

`axllm.train.tinker` turns runs into Tinker cookbook environments:
`AxMessageEnv` (a `MessageEnv`), `AxEnv` (which stops the run when the
cookbook ends an episode on its own), `AxGroupBuilder`, `AxDataset`, and
`AxDatasetBuilder` for `tinker_cookbook.rl.train.Config`. Tinker samples only
the policy, so a call from a stage you do not train needs a `support` model;
without one, that call fails the run. An AxGen trained whole needs none. The
score arrives on the last
step; every earlier step earns 0. `sft_dataset_builder(path, ...)` reads a JSONL
file of `sft_records` rows and trains only the last message of each. The
cookbook trains whole batches and drops a partial one, so it refuses a file
with fewer records than `batch_size` (32 by default).

A run can end before the policy is asked anything: a step server may grade
the episode at reset (a task it refuses outright), or the run fails first.
`AxMessageEnv.initial_observation` then raises `EndedAtReset`, which carries
the finished run; `AxEnv` turns it into a finished episode with the run's
score as its reward, no observation and nothing to sample, so training and
the cookbook's evaluation both count it. Its metrics add
`axllm/ended_at_reset` and each numeric field of the run's info as
`axllm/info/<field>`.

The renderer moves a native tool call out of the reply text. The agent is sent
`reply_of(message)`: the text without thinking, or, when the model called Ax's
output function (`__axOutput`), only that call's arguments. Any other call is
added to the text as `{"name": ..., "arguments": ...}`, so the agent refuses
what the model did. Pass your own `reply_of=` to the group builder, or
override `AxMessageEnv.reply_of`. Each reply goes to the agent with its token
counts: the length of the prompt it was sampled from and the number of tokens
sampled.

The group builder and `AxDataset` take these options too. `AxDatasetBuilder`
takes them by name, with functions and classes as import paths, plus
`group_builder` for your own group builder class:

- `max_turns` stops a run after that many replies; it scores `error_score`
  and its last step carries the cookbook's `stop/max_turns` metric.
- `retries` makes the group's rollout strategy the cookbook's
  `RetryOnFailure`, which plays a failed run again in a fresh environment, up
  to `retries` times per run in the group. A start that loses its remote
  episode (410, 503 or 504) is also tried again in place, after
  `retry_backoff` seconds, doubling each time.
- `concurrency` caps the open runs of one program on an event loop. For a
  step server it defaults to the server's capacity; an in-process agent has
  no cap unless you set one.
- `tag_fields` names example fields whose values become logging tags; the
  cookbook reports metrics per tag.
- `message_env_cls` and `env_factory` make each run's environments, so a
  subclass of `AxMessageEnv` or `AxEnv` needs no new `make_envs`;
  `AxDataset(group_builder_cls=...)` does the same for the group builder.

## 4. Agents in another process or language

Training engines are Python, but many agents run in another language. The
agent's process can run a step server instead, and the trainer drives it over
HTTP with the `ax-step/1` protocol (see
[AGENT_TRAINING_STEP_PROTOCOL.md](AGENT_TRAINING_STEP_PROTOCOL.md)):

- TypeScript: `AxStepServer`. Its `handle()` takes one request and returns the
  response, so it works behind any HTTP server. See
  `src/examples/typescript/short-agents/step-server.ts`.
- Go: `train.NewStepServer` in `github.com/ax-llm/ax/packages/go/train`, an
  `http.Handler`.
- Java: `dev.axllm.ax.AxStepServer`, a JDK `HttpHandler` that `start()` serves
  on the JDK's HTTP server.
- Rust: `axllm::train::StepServer`.
- C++: `axllm::train::StepServer` in `axllm/train.hpp`.
- Python: `axllm.train.remote.StepServer`.

`scripts/step-server-check/` has a small working server in each of these
languages, all serving the same scripted agent with no model calls.

The server keeps the agent, the support model, the runtime and the metric. On
the trainer's side, `axllm.train.remote.RemoteAgent(url)` goes wherever
`axllm.train` takes a program, without a metric or support model:

```python
from axllm.train import rollout_groups
from axllm.train.remote import RemoteAgent

remote = RemoteAgent("http://127.0.0.1:8090")
groups = rollout_groups(remote, examples, policy=policy, n=8)
```

The verl loop and the Tinker dataset builder also take the server's URL as
`program`. Without `stages`, the trainer and the adapters train the stages the
server reports; passing `stages` that differ from the server's is refused.

The step servers run agents only; an AxGen or AxFlow in another process has no
step server yet.

## 5. AxGen and AxFlow

An AxGen is a single stage. Every forward reports the stage identity
`{agentId: "root", stage, componentId: "gen.<stage>", turn: 0}`, where `stage`
is the AxGen's `stage` option (set it in the constructor or on the call), or
`"gen"` when you pass `onTurnRecord` without one. Each call is a turn record,
so a reply Ax refuses (a word where a number belongs, a missing field) and the
retry it asks for are two records, the first with the `correction` Ax sent.
`getReplyContract()` (Python `get_reply_contract()`) returns the output fields
a reply must carry: under the text contract each one is written as
`<title>: <value>`, and under a JSON or function contract as an object keyed
by `name`.

An AxFlow labels each node's calls with the node's name:
`{stage: "<node>", componentId: "flow.node.<node>", turn}`, where `turn`
counts the node's runs in this forward, so a node in a loop has turns 0, 1, 2
and so on. A stage you set on the flow call does not reach the nodes.
`getNodeNames()` (Python `get_node_names()`) lists the nodes and
`getReplyContract(node)` returns a node's contract. Calls made inside an agent
node keep the agent's own stages.

`axllm.train` takes either program wherever it takes an agent:

```python
from axllm import ax, flow
from axllm.train import rollout, rollout_groups

# An AxGen trains its one stage; no support model is needed.
groups = rollout_groups(ax("question:string -> answer:number"), examples,
                        policy=policy, metric=metric, n=8)

# Train the classify node of a flow; the support model answers draft.
def make_flow():
    fl = flow({"id": "support.flow"})
    fl.execute("classify", ax("question:string -> label:string"))
    fl.execute("draft", ax("question:string -> draftText:string"))
    return fl

run = rollout(make_flow, example, policy=policy, metric=metric,
              support=support, stages=("classify",))
```

A run that ends without a single turn record is refused: the program made no
model call through the client it was given (a cached output, say, or a
program that does not record turns), so there is nothing to train on.

Run `examples/program_training_no_key.py` in the Python package to see both
with a scripted policy and no key.

## What has been run for real

- TRL SFT ran on a Mac (Apple MPS) with a real Python agent, its real reply
  parser and Qwen2.5-0.5B-Instruct, on addition questions with an exact-match
  metric. Before SFT the model wrote no executor reply the agent accepted (0
  of 16, score 0); after 12 steps on 8 passing runs it wrote accepted replies
  that scored 1.0 on all 8 training questions and all 4 held-out ones.
- TRL GRPO ran real `GRPOTrainer` steps on CPU through `grpo_rollout_func`,
  with the trainer's own model playing the executor. The package tests run one
  real `SFTTrainer` setup and one real `GRPOTrainer` step on a tiny model.
- verl and Tinker: tested only with stand-ins. verl needs Linux GPUs with vLLM
  or SGLang, and Tinker sampling is paid. The tests use verl's own registry,
  config instantiation and output conversion, and the Tinker cookbook's own
  renderer, group rollout, advantages and data assembly, with a scripted
  policy that writes real tokens. Neither adapter has trained a model yet.
- `axllm.train.tinker_sdk`: tested only with stand-in Tinker clients, against
  tinker 0.43 and tinker-cookbook 0.8. The stand-ins return the SDK's own
  response types in the SDK's own futures, and every `forward_backward`
  request they receive is encoded with the SDK's own wire conversion. The SFT
  datums are checked against the cookbook's `build_supervised_example` and
  `datum_from_model_input_weights`, the GRPO datums token by token against the
  sampled prompt, reply and log-probabilities, and `TinkerAI` serves a real
  `ax` program and a real agent. A GRPO loop on an `ax` program also runs
  end to end against stand-in clients with the free-tier model's real
  tokenizer and `tml_v0` renderer. Nothing has run on Tinker's servers yet;
  `examples/tinker_sdk_real_run.py` is ready for the first run, on the free
  tier by default.

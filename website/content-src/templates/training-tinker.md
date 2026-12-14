# Try It Free On Tinker

[Tinker](https://thinkingmachines.ai/tinker/) is a training and serving
service from Thinking Machines. You write the training loop on your laptop;
Tinker runs the heavy maths on its GPUs and keeps your trained weights as a
small LoRA adapter on an open model. When you are done, Tinker Serving can put
that trained model behind an OpenAI-compatible API, so every Ax language can
call it. Ax plugs into both ends: Ax plays your program while Tinker learns
from the runs, and Ax calls the served model afterwards.

Tinker has a **free tier** for training and sampling Inkling 2 Mini, Thinking
Machines' small open model built for agent work. That makes it the easiest way
to watch your own Ax program get better at its job without renting a GPU.

{{< svg "tinker-flow" "Training on Tinker and serving the result" >}}

## Step 1: Get An Account And A Key

1. Sign up from the [Tinker page](https://thinkingmachines.ai/tinker/)
   ("Get started").
2. Create an API key in the Tinker console and export it:

   ```bash
   export TINKER_API_KEY=...
   ```

   Or run `tinker auth login` once the SDK is installed (step 2); the SDK
   then finds the stored credentials itself. `tinker auth status` checks that
   Tinker will serve you.

About "free": as of this writing Tinker's
[pricing page](https://thinkingmachines.ai/tinker/pricing/) lists the free
model at $0.00 for prefill, sampling and training, with a 64K-token context
limit and rate limits. It also says prepaid accounts must have a positive
balance to use the free tier. Check the page for the current terms before you
start.

## Step 2: Install

```bash
pip install "axllm[tinker]"
```

This brings the Tinker SDK and the Tinker cookbook (for chat templates and
renderers). Add `runtime-quickjs` if you will train an agent:
`pip install "axllm[tinker,runtime-quickjs]"`.

`tinker model` lists the models your account can train.

## Step 3: Your Program, Examples And Metric

Start with something small that a model gets wrong often enough to learn from.
Counting letters in a word is a classic:

```python
from axllm import ax

def make_program():
    return ax('word:string, letter:string -> count:number "How many times the letter appears in the word"')

words = ["strawberry", "banana", "mississippi", "bookkeeper", "committee", "parallel", "assessment", "balloon"]
def cases(words):
    # Include an absent letter so an always-positive guess can fail.
    return [{"word": w, "letter": l, "count": w.count(l)}
            for w in words for l in sorted(set(w) | {"z"})]

examples = cases(words)
held_out = cases(["blueberry", "coconut", "puzzle", "zebra"])

def metric(run):
    return 1.0 if run["prediction"].get("count") == run["example"]["count"] else 0.0
```

`make_program` is a function, not a program: Ax plays several runs at once and
each run gets a fresh copy. The metric is the same shape `optimize()` takes: it
gets the prediction and the example and returns a score.

## Step 4: Connect To Tinker

```python
import tinker
from tinker_cookbook import model_info, renderers
from tinker_cookbook.tokenizer_utils import get_tokenizer
from axllm.train.tinker_sdk import check_access

BASE = "thinkingmachines/Inkling-2-Mini:peft:65536:free"  # the free tier

check_access()
renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(BASE), get_tokenizer(BASE))
service = tinker.ServiceClient()
training_client = service.create_lora_training_client(base_model=BASE, rank=16).result()
```

- `check_access()` makes one unretried request and raises at once if the key
  is wrong or billing is blocked. Without it the SDK can sit retrying an HTTP
  402 for up to an hour.
- The **renderer** turns Ax's chat messages into the model's own chat format
  and back. The cookbook picks the right one for each model.
- `rank=16` is the LoRA rank: how big the adapter is. 16 to 32 is plenty to
  start.

## Step 5: Train With GRPO

```python
from axllm.train.tinker_sdk import grpo_train

result = grpo_train(
    training_client, make_program, examples,
    metric=metric, renderer=renderer,
    group_size=8,        # tries per example
    groups_per_step=8,   # examples per training step
    steps=10,
    learning_rate=4e-5,
    save_as="ax-letter-count",
)
for step in result.steps:
    print(step["step"], round(step["mean_score"], 2), step["groups_skipped"])
```

Each step, Ax saves the current weights for sampling, plays 8 tries of 8
examples with them, scores the 64 runs with your metric, and sends Tinker one
training update when there is a learning signal. Compare `mean_score` with performance on `held_out`. `groups_skipped` counts examples
where all 8 tries scored the same (all right or all wrong) — there is nothing
to learn from those, so they are left out. If almost every group is skipped
because the model already gets everything right, pick a harder task; if
everything is wrong, try SFT first (below).

Other useful numbers in each step: `datums` (training sequences sent),
`tokens`, `run_errors` (runs the program could not finish) and `coverage`
(the share of trained turns that carried a gradient).

For generated tasks, `env.train(client, renderer=renderer, steps=8,
curriculum=Curriculum(max_difficulty=4))` can adjust the level after each pass
through the training seeds. Import `Curriculum` from `axllm.train`. Implement
the change in difficulty in your own generator. Inspect `groups_solved`,
`groups_unsolved`, `groups_mixed`, `groups_error` and `groups_identical` to
distinguish a mastered task from a model that repeats the same mistake.

## Step 6: Use Your Trained Model

```python
from axllm.train.tinker_sdk import ai_from_checkpoint

llm = ai_from_checkpoint(result.checkpoint, renderer=renderer, service_client=service)
print(make_program().forward(llm, {"word": "strawberry", "letter": "r"}))
```

`result.checkpoint` is a `tinker://` path to the saved weights.
`ai_from_checkpoint` turns it into an Ax client (`TinkerAI`) that works with
`ax()`, `flow()` and `agent()` like any other model, and reports token usage.

To compare before and after, score the held-out examples twice: once with
`TinkerAI(training_client.save_weights_and_get_sampling_client(), renderer)`
before training, and once with the trained client. Runs of the same model vary,
so `axllm.train.pass_rate_interval(passed, total)` gives a 95% interval to put
beside each pass rate; two checkpoints whose intervals overlap have not been
shown to differ.

## Step 7: Serve It To Every Language

`ai_from_checkpoint` is Python. To call the trained model from TypeScript, Go,
Java, Rust, C++ — or from Python without the Tinker SDK — use
[Tinker Serving](https://tinker-docs.thinkingmachines.ai/tinker/serving/quickstart/).
It speaks the OpenAI chat API at
`https://serving.thinkingmachines.dev/prod/oai/api/v1`, and the model name is a
*serving model ID* and your checkpoint path joined by a semicolon:

```text
thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/ax-letter-count
```

Two rules from Tinker's
[checkpoint eligibility](https://tinker-docs.thinkingmachines.ai/tinker/serving/core-concepts/checkpoint-eligibility/)
page: the checkpoint must be a LoRA of the same model as the serving ID (the
context length does not have to match), and the training session that saved it
must be finished. Finish it when training is done:

```python
service.close("success").result()   # or train inside `with tinker.ServiceClient() as service:`
```

Then point Ax's OpenAI-compatible client at it:

{{trainingServeExample}}

Serving is a paid beta: Inkling 2 Mini is listed at $0.15 per million input
tokens and $0.50 per million output tokens, and you accept Tinker's Serving
Addendum and set up billing first. See the
[pricing page](https://thinkingmachines.ai/tinker/pricing/) for current rates.

## Train An Agent Instead

An agent is several model calls per run: a distiller, one or more executor
turns that write code, and a responder. By default Ax trains the
**executor** — the part that decides what to do — and the same model answers
the other stages untrained.

```python
from axllm import agent, AxQuickJsCodeRuntime

def make_agent():
    return agent("question:string, notes:string -> answer:string", {
        "runtime": AxQuickJsCodeRuntime(),
        "contextFields": ["notes"],
    })

# Examples now carry the agent's inputs: {"question": ..., "notes": ..., "answer": ...}
result = grpo_train(training_client, make_agent, agent_examples, metric=agent_metric, renderer=renderer,
                    group_size=8, steps=20, save_as="ax-agent-grpo")
```

The executor's code runs in the QuickJS sandbox inside your Python process.

Pass `support=` (any Ax client, for example a hosted model) to have a different
model answer the stages you do not train, and `stages=` to choose which stages
are trained. An agent whose executor turns should all land in one training
sequence can use `promptLayout: "append"`; see
[Engines](/{{languageId}}/training/engines/#which-turns-get-trained).

Is your agent written in {{language}} and not Python? Keep it there: run a step
server next to it and pass `RemoteAgent("http://...")` to `grpo_train` instead
of `make_agent`. See [Any Language](/{{languageId}}/training/any-language/).

## Start With SFT When The Model Cannot Do It Yet

RL needs some tries to succeed. If the small model never gets an example right,
every group is skipped. Teach it the format first by copying a teacher. A
teacher is any function from an observation (the exact prompt Ax would send) to
a reply — a scripted expert, or a stronger model you call yourself:

```python
import re
from axllm.train import rollout_groups, sft_records
from axllm.train.tinker_sdk import sft_train

def teacher(observation):  # a scripted expert that always counts right
    prompt = str(observation.messages)
    word = re.findall(r"Word: (\w+)", prompt)[-1]
    letter = re.findall(r"Letter: (\w)", prompt)[-1]
    return f"Count: {word.count(letter)}"

groups = rollout_groups(make_program, examples, policy=teacher, metric=metric, n=1)
rows = sft_records(groups, min_score=1.0, prompt_completion=True)  # keep the runs that passed
sft_train(training_client, rows, renderer, epochs=2, batch_size=8, learning_rate=1e-4)
```

The rows are the program's real prompts with the accepted reply as the target,
so the model learns Ax's reply format along with the answer.
`get_reply_contract()` on a program says what a valid reply looks like, and
`axllm.train.code_reply(contract, code)` builds one for an agent's code stage.

Then run `grpo_train` on the same `training_client`; it continues from the SFT
weights.

## A Ready-Made Agent Run

The Python package's
[examples folder](https://github.com/ax-llm/ax/tree/main/packages/python/examples)
has a complete GRPO run for an agent: it scores the base model on held-out
questions, trains, saves the weights, opens the checkpoint with
`ai_from_checkpoint` and scores it again. Its default model is the free tier.

```bash
python examples/tinker_sdk_real_run.py --fetch-prices --estimate-only
```

`--fetch-prices` reads Tinker's published price list and `--estimate-only`
prints the estimate and stops. For the default free-tier run (8 steps of 8
examples × 8 tries, plus evaluation) it prints about 3.2M prefill, 0.5M
sampled and 1.2M trained tokens at **$0.00**. Drop `--estimate-only` to train;
the script asks before it creates any Tinker client, stops with exit code 3 if
Tinker refuses the account, and gives every call a timeout.

## Before You Spend Money

The free tier is one model with a 64K context limit and rate limits. Other
models are billed per million tokens for prefill, sampling and training, and
agent runs are long (an executor prompt is around 1,700 tokens before any
context). The same run on `Qwen/Qwen3.5-4B` estimates about **$1.42** at the
prices published when this page was written:

```bash
python examples/tinker_sdk_real_run.py --base-model Qwen/Qwen3.5-4B --fetch-prices --estimate-only
```

`examples/tinker_sdk_no_key.py` runs SFT, a GRPO step and the checkpoint
hand-off against stand-in Tinker clients with no key and no cost.

## Honest Status

The Tinker loops are tested against Tinker SDK 0.43 and cookbook 0.8 with
stand-in clients that return the SDK's own response types, and the GRPO
datums are checked token by token. The letter-counting script on this page
runs end to end that way with the free model's real tokenizer and renderer.
The serving request format comes from Tinker's serving quickstart, and Ax's
OpenAI-compatible client in every language was checked against a local stub
that sends exactly that URL, model string and key. Tinker's docs do not say in
so many words whether a checkpoint trained on the free-tier model ID can be
served; if Tinker refuses one, train on the paid `thinkingmachines/Inkling-2-Mini`
ID instead. A first full training run on Tinker's servers has not been
published yet —
if you run one, we would love to hear how it went.

The full option list is in
[docs/AGENT_TRAINING.md](https://github.com/ax-llm/ax/blob/main/docs/AGENT_TRAINING.md#tinker-pip-install-axllmtinker).

# Train Your Own Model

Your Ax program already knows what a good answer looks like. You wrote it down
twice: once as the **examples** you test with, and once as the **metric** that
scores an answer. Training uses exactly those two things to make a model better
at your program's job — not by rewriting the prompt, but by changing the model
itself.

Ax does the fiddly part. It runs your program, records every call the model
made, scores each run with your metric, and hands the result to a training
engine. You get back trained weights, and one line turns them into a client your
program uses like any other model.

You do not need a GPU. [Tinker](https://thinkingmachines.ai/tinker/), from
Thinking Machines, trains and serves small open models for you, and its free
tier trains their small model **Inkling 2 Mini** at no cost:
[try it free on Tinker](/{{languageId}}/training/tinker/).

## New To This? Start Here

**What is a model "weight"?** A language model is a huge list of numbers. When
people say *training* or *fine-tuning*, they mean nudging those numbers so the
model gets better at something. Prompting changes what you say to the model;
training changes the model.

**Why train a small model?** Big hosted models are good at everything and
priced like it. Most real programs do one job over and over — sort these
tickets, pull these fields from an invoice, run this support workflow. A small
model that has practised *your* job can be faster and much cheaper per call
than a big general one, and the trained weights are yours. Small models are
also where prompting runs out first: they can only follow instructions as well
as they already can. Training raises that ceiling.

**What is reinforcement learning (RL)?** Learning by practice with a
scorecard. Think of a new hire doing the same task many times while a manager
marks each attempt right or wrong: the attempts that scored well become habits,
the ones that scored badly fade. In RL the model is the new hire, your Ax
program is the task, and **your metric is the manager**. Nobody has to write
the right answer for every example — the model only needs a way to be scored.
That is why RL fits Ax so well: every Ax program that you evaluate already has a
metric.

**What is SFT?** Learning by copying. Show the model good worked examples
(replies from a stronger model, or a scripted expert) and train it to produce
the same replies. It is the quickest way to teach a small model the shape of
the answers before RL sharpens them.

**What is LoRA?** A cheap way to train. Instead of changing every number in
the model, you train a small add-on (an *adapter*) that sits on top of it. It
trains quickly, stores in megabytes, and is what Tinker gives you back.

**What is Inkling 2 Mini?** A small open-weights model from Thinking Machines,
built for agent work: a mixture-of-experts model with about 26 billion
parameters in total but only a few billion active for each token, which keeps
it fast. It is the model Tinker's free tier trains, and Tinker can serve your
trained version behind an OpenAI-compatible API.

## Three Ways To Make A Program Better

Ax gives you three levers. They all read the same examples and metric, so you
can start with the cheap one and move down the list when you need more.

{{< svg "training-ladder" "Three ways Ax improves a program" >}}

| Lever | What changes | Good for |
| --- | --- | --- |
| [`optimize()`](/{{languageId}}/concepts/optimization/) with GEPA | The instructions and demos in the prompt | Any model, including closed ones; results in minutes |
| [`playbook()`](/{{languageId}}/concepts/playbook/) with ACE | A list of lessons the program carries in its context | Learning from live feedback as the program runs |
| **Training** (this section) | The weights of an open model | Making a small, cheap model really good at one job |

Prompt tuning and playbooks work with any model, including closed ones, so try
them first. Training needs an open model, and it is the lever that moves a
small model's ceiling.

## Why People Get Excited About This

- **Your metric is the teacher.** There is no labelling project. If you can
  score an answer, you can train on it.
- **The model learns the job, not just the answer.** An Ax agent writes code,
  calls tools and returns typed fields. Ax records each of those calls exactly
  as the model saw it, so the model is trained on the real prompts it will see
  in production — and when Ax sends back a correction for a malformed reply,
  the retry is trained in context too.
- **Train and serve without hardware.** Tinker runs the training on its GPUs,
  and Tinker Serving puts your trained model behind an OpenAI-compatible API,
  so any Ax program in any language can call it with `ai()`.
- **Small and cheap at the end.** The output is a LoRA adapter on a small open
  model like Inkling 2 Mini: cheap to run, and yours.
- **Every language.** Your agent can stay in TypeScript, Go, Java, Rust or
  C++. A small step server lets the Python trainer drive it over HTTP. See
  [Any Language](/{{languageId}}/training/any-language/).
- **Pick your engine.** The same runs feed [Tinker](/{{languageId}}/training/tinker/)
  (hosted, no GPUs needed), Hugging Face TRL (your laptop or GPU box) or verl
  (a GPU cluster). See [Engines](/{{languageId}}/training/engines/).

## How It Works, In Plain Words

{{< svg "training-loop" "The Ax training loop" >}}

1. **You bring examples and a metric** — the same ones `optimize()` takes.
2. **Ax plays your program** on each example with the model being trained
   (the *policy*) answering. Every model call is kept as a *turn record*: the
   exact prompt, the reply, and whether Ax accepted it.
3. **Your metric scores each run.** A run the program cannot finish scores 0.
4. **A trainer updates the weights** from the scored runs.
5. **Repeat** with the new weights until the score stops climbing, then load
   the final checkpoint as a client for your program.

## How The Model Learns From Practice

Ax supports both kinds of learning from runs. **SFT** copies good runs: run
your program with a strong model or a scripted expert, keep the runs that
scored well, and train the small model to reproduce those replies.

**RL** practises: the small model plays your program itself, several times per
example, and the trainer nudges it toward the attempts that scored better. Ax
uses **GRPO**, the method behind many recent reasoning models:

{{< svg "grpo-group" "GRPO in one picture" >}}

The model tries one example eight times. Each try's *advantage* is its score
minus the group's average, so above-average tries are reinforced and
below-average ones are discouraged. No separate judge model and no labels are
needed — just your metric. A group where every try scored the same teaches
nothing, so Ax skips it.

A common recipe: SFT first so the model learns the reply format, then GRPO to
push the score up.

## What You Need

- **An Ax program**: an `ax()` generator, a `flow()`, or an `agent()`.
- **Examples**: a few dozen inputs (with expected outputs if your metric needs
  them).
- **A metric**: a function that scores a run from 0 to 1. Keep it
  deterministic, like a GEPA metric.
- **Python 3.10+** for the trainer: `pip install "axllm[tinker]"` (or `[trl]`,
  `[verl]`). The program being trained can be in any Ax language.

## When the task changes the world

Suppose an analyst has to find the region with the highest net revenue.
An answer can name the right region while ignoring refunds. Check the amount
in cents as well, and check that the analyst left the source data unchanged.
Only then reward a solution that used fewer calls.

An Ax `environment` gives each attempt a fresh world. You supply the simulator,
the task generator and the checks. Ax keeps the reference answer separate,
records turns and uses disjoint seeds for training, validation and testing.
You can compare named policies on any split with verified pairs in every SDK.
Ax checks that each pair uses the same generated input, private reference and
required check names. The report lists the seeds where each check improved or
regressed.
Audit the verifier with deliberately wrong answers before spending compute
on a training run.

- [TypeScript invoice example](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/optimization/improve.ts) uses `compare` with `verifyPairs: true` to catch regressions hidden by equal pass rates. The [offline runner](https://github.com/ax-llm/ax/blob/main/src/examples/ax-improve-offline.ts) exercises the same handlers without a provider key. For a reported bug, start with a fix and a small test. [Try the ax-improve walkthrough](/typescript/agents/improve/).
- [TypeScript sales example](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/optimization/environment.ts) runs agent GEPA and compares instructions on held-out invoices. Use [repeated trials and diagnostics](https://github.com/ax-llm/ax/blob/main/docs/ENVIRONMENTS.md#repeated-trials-and-diagnostics-in-typescript) to see failed checks, model usage and tool outcomes in `report.summary()`.
- [Python sales example](https://github.com/ax-llm/ax/blob/main/src/examples/python/optimization/environment.py) collects verified demonstrations and compares baseline, GEPA, SFT, GRPO and a combined run. Use `--audit-only` to exercise the checks offline. Hosted updates require `--train`.
- [Environment guide](https://github.com/ax-llm/ax/blob/main/docs/ENVIRONMENTS.md) explains scoring, curriculum and how to attach agents written in other languages.

## The Whole Thing On One Screen

This trains a small open model with GRPO on Tinker to count letters in words —
a task language models are famously bad at. The model is Tinker's free tier.

```python
import tinker
from tinker_cookbook import model_info, renderers
from tinker_cookbook.tokenizer_utils import get_tokenizer
from axllm import ax
from axllm.train.tinker_sdk import ai_from_checkpoint, check_access, grpo_train

BASE = "thinkingmachines/Inkling-2-Mini:peft:65536:free"  # Tinker's free tier

def make_program():
    return ax('word:string, letter:string -> count:number "How many times the letter appears in the word"')

words = ["strawberry", "banana", "mississippi", "bookkeeper", "committee", "parallel", "assessment", "balloon"]
examples = [{"word": w, "letter": l, "count": w.count(l)} for w in words for l in sorted(set(w))]

def metric(run):
    return 1.0 if run["prediction"].get("count") == run["example"]["count"] else 0.0

check_access()  # fails fast if Tinker will not serve this account
renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(BASE), get_tokenizer(BASE))
service = tinker.ServiceClient()  # reads TINKER_API_KEY
training_client = service.create_lora_training_client(base_model=BASE, rank=16).result()

result = grpo_train(training_client, make_program, examples, metric=metric, renderer=renderer,
                    group_size=8, groups_per_step=8, steps=10, save_as="ax-letter-count")
for step in result.steps:
    print(step["step"], step["mean_score"])

llm = ai_from_checkpoint(result.checkpoint, renderer=renderer, service_client=service)
print(make_program().forward(llm, {"word": "strawberry", "letter": "r"}))
```

The [Tinker walkthrough](/{{languageId}}/training/tinker/) explains each line,
how to get a key, and how to train an agent instead of a single generator.

## What Has Been Run For Real

We would rather you trust these numbers than be surprised later.

- **TRL SFT ran for real** on a Mac (Apple MPS) with a real Python agent and
  Qwen2.5-0.5B-Instruct on addition questions. Before training the model wrote
  no executor reply the agent accepted (0 of 16). After 12 steps on 8 passing
  runs it scored 1.0 on all 8 training questions and all 4 held-out ones.
- **TRL GRPO** ran real `GRPOTrainer` steps on CPU through Ax's rollout
  function, with the trainer's own model playing the agent.
- **Tinker and verl** are tested against the engines' own code — the Tinker
  SDK's response types and wire encoding, the cookbook's renderers and data
  assembly, verl's registry and output conversion — with stand-ins for the
  remote service. The free-tier script above runs end to end that way with the
  free model's real tokenizer and renderer. A first full run on Tinker's
  servers has not been published yet.

## Where Next

- [Try it free on Tinker](/{{languageId}}/training/tinker/) — accounts, keys,
  a first run, and training an agent.
- [Any Language](/{{languageId}}/training/any-language/) — turn records and
  step servers in {{language}}.
- [Engines](/{{languageId}}/training/engines/) — TRL, verl and the Tinker
  cookbook, and which turns get trained.
- The full reference is
  [docs/AGENT_TRAINING.md](https://github.com/ax-llm/ax/blob/main/docs/AGENT_TRAINING.md).

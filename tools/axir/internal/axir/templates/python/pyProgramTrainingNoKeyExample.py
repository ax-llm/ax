"""Collect scored AxGen and AxFlow runs for training, with no model and no key.

An AxGen is one stage, ``"gen"`` unless its ``stage`` option names another, so
the policy plays every call. An AxFlow labels each node's calls with the node's
name, so you train the nodes you pick and a support model answers the rest.
Every reply still goes through Ax's own parser, so a reply Ax would refuse is
refused here too.

The example plays a GRPO group of an AxGen with a scripted policy that
sometimes writes a word where a number belongs, prints each run's turns and
score, writes the passing runs as SFT rows, and then trains only the
``classify`` node of a two-node flow.

Training itself needs an engine: ``pip install axllm[trl]`` (TRL SFT and
GRPO), ``axllm[verl]`` or ``axllm[tinker]``; see ``axllm.train.trl``,
``axllm.train.verl`` and ``axllm.train.tinker``.
"""

import itertools

from axllm import AxBaseAI, ax, flow
from axllm.train import default_stages, rollout, rollout_groups, sft_records


def exact(payload):
    return 1.0 if payload["prediction"].get("answer") == payload["example"]["answer"] else 0.0


# --- An AxGen: one stage, trained whole -------------------------------------

question = ax("question:string -> answer:number")
print("AxGen stages:", default_stages(question))
print("reply contract:", question.get_reply_contract())

# The scripted policy answers in words now and then. Ax refuses that (the field
# is a number) and asks again with a correction; the retry is another turn.
answers = itertools.cycle(["Answer: 5", "Answer: five", "Answer: 5", "Answer: 6"])


def policy(observation):
    return next(answers)


groups = rollout_groups(question, [{"question": "What is 2 + 3?", "answer": 5}],
                        policy=policy, metric=exact, n=3)
for run, advantage in zip(groups[0].runs, groups[0].advantages):
    turns = [(turn.reply, "accepted" if turn.accepted else "refused") for turn in run.turns]
    print(f"score {run.score} advantage {advantage:+.2f} turns {turns}")

rows = sft_records(groups, min_score=1.0, prompt_completion=True)
print("SFT rows:", len(rows), "first target:", rows[0]["completion"][0]["content"])


# --- An AxFlow: train one node, support answers the other --------------------

class DraftSupport(AxBaseAI):
    """A fixed model for the draft node, which nobody trains here."""

    def __init__(self):
        super().__init__(name="support", model="support", embed_model="none",
                         features={"functions": False, "streaming": False}, options={})

    def _embed(self, request, options):
        raise NotImplementedError

    def transcribe(self, request, options=None):
        raise NotImplementedError

    def speak(self, request, options=None):
        raise NotImplementedError

    def _chat(self, request, options):
        return {"results": [{"index": 0, "content": "Draft Text: We will refund the second charge.",
                             "finish_reason": "stop"}]}


def make_flow():
    fl = flow({"id": "support.flow"})
    fl.execute("classify", ax("question:string -> label:class \"billing, shipping\""))
    fl.execute("draft", ax("question:string -> draftText:string"))
    return fl


print("AxFlow nodes:", default_stages(make_flow()))
run = rollout(make_flow, {"question": "Why was I charged twice?", "label": "billing"},
              policy=lambda observation: "Label: billing",
              metric=lambda payload: 1.0 if payload["prediction"]["classifyResult"]["label"] == "billing" else 0.0,
              support=DraftSupport(), stages=("classify",))
for turn in run.turns:
    print(f"{turn.stage}: trained={turn.trained} reply={turn.reply!r}")
print("score:", run.score)

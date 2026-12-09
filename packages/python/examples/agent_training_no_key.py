"""Collect scored agent runs for training, with no model and no key.

A scripted policy plays the executor stage (the stage you would train), and a
scripted support model answers the distiller and the responder. Every reply
still goes through the agent's own parser, so a reply the agent would refuse
is refused here too. The runtime runs only a literal ``final(...)`` call.

The example plays four runs of one question (a GRPO group), prints each run's
score and advantage, writes the runs that scored 1.0 as SFT rows, and then
plays one run step by step the way an RL environment would.

Training itself needs an engine: ``pip install axllm[trl]`` (TRL SFT and
GRPO), ``axllm[verl]`` or ``axllm[tinker]``; see ``axllm.train.trl``,
``axllm.train.verl`` and ``axllm.train.tinker``.
"""

import ast
import json
import re

from axllm import AxBaseAI, AxCodeRuntime, AxCodeSession, RuntimeEnvelope, agent
from axllm.train import Episode, rollout_groups, sft_records


class LiteralSession(AxCodeSession):
    def execute(self, code, options=None):
        try:
            call = ast.parse(code.strip(), mode="eval").body
            assert isinstance(call, ast.Call) and getattr(call.func, "id", "") == "final"
            return RuntimeEnvelope.final(*[ast.literal_eval(arg) for arg in call.args])
        except (SyntaxError, ValueError, AssertionError):
            return RuntimeEnvelope.error("only a literal final(...) call runs here")

    def snapshot_globals(self, options=None):
        return {"version": 1, "bindings": {}, "globals": {}, "closed": False}

    def patch_globals(self, snapshot, options=None):
        return snapshot


class LiteralRuntime(AxCodeRuntime):
    language = "Python"

    def create_session(self, globals, options=None):
        return LiteralSession()


class ScriptedSupport(AxBaseAI):
    """Answers the stages nobody trains: the distiller and the responder."""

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
        stage = (options.get("stageIdentity") or {}).get("stage")
        if stage == "distiller":
            content = json.dumps({"pythonCode": "final('Answer the question', {})"})
        else:
            found = re.findall(r'answer\\\\?": \\\\?"([^"\\\\]*)', json.dumps(request.get("chat_prompt")))
            content = f"Answer: {found[-1] if found else 'unknown'}"
        return {"results": [{"index": 0, "content": content, "finish_reason": "stop"}]}


def make_agent():
    return agent("question:string -> answer:string", {"runtime": LiteralRuntime(), "directResponse": "off"})


def exact(payload):
    return 1.0 if str(payload["prediction"].get("answer")) == payload["example"]["answer"] else 0.0


def main():
    program = make_agent()
    # How the executor wants its reply written, read from the agent itself.
    contract = program.get_reply_contract("executor")

    def write(code):
        return json.dumps({contract["codeFieldName"]: code})

    calls = {"n": 0}

    def policy(observation):
        # Stands in for the model being trained: right on odd calls, wrong on even ones.
        calls["n"] += 1
        return write(f"final('answer', {{'answer': '{5 if calls['n'] % 2 else 7}'}})")

    example = {"question": "What is 2 + 3?", "answer": "5"}
    [group] = rollout_groups(make_agent, [example], policy=policy, metric=exact, n=4, support=ScriptedSupport())
    for run, advantage in zip(group.runs, group.advantages):
        stages = [turn.stage for turn in run.turns]
        print(f"score {run.score:.1f}  advantage {advantage:+.2f}  turns {stages}")

    rows = sft_records([group], min_score=1.0)
    print(f"SFT rows from runs that scored 1.0: {len(rows)}")
    print("last message of the first row:", rows[0]["messages"][-1]["content"])

    episode = Episode(make_agent(), example, metric=exact, support=ScriptedSupport())
    observation = episode.reset()
    print(f"episode asks the policy for the {observation.stage} stage, turn {observation.turn}")
    # A reply without the code field is refused and asked for again.
    observation = episode.step(json.dumps({"answer": "5"}))
    print(f"a reply the agent refuses is sent back with a correction: {observation is not None}")
    assert episode.step(write("final('answer', {'answer': '5'})")) is None
    print(f"episode done, score {episode.run.score:.1f}")


if __name__ == "__main__":
    main()

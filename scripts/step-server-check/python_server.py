"""The scripted step server in Python (axllm.train.remote.StepServer).

Every server in servers.json serves the same scripted agent; see
step-server-check.mjs for what that agent is. No model is called: a scripted
support model answers the distiller and the responder, and the runtime runs
only a literal ``final(...)`` call.
"""

import ast
import json
import re
import signal
import sys
import threading

from axllm import AxBaseAI, AxCodeRuntime, AxCodeSession, RuntimeEnvelope, agent
from axllm.train.remote import StepServer


class LiteralSession(AxCodeSession):
    def execute(self, code, options=None):
        try:
            call = ast.parse(code.strip(), mode="eval").body
        except SyntaxError as error:
            return RuntimeEnvelope.error(f"SyntaxError: {error.msg}")
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Name) and call.func.id == "final"):
            return RuntimeEnvelope.error("only a final(...) call runs here")
        try:
            return RuntimeEnvelope.final(*[ast.literal_eval(arg) for arg in call.args])
        except ValueError:
            return RuntimeEnvelope.error("final(...) takes literal arguments here")

    def snapshot_globals(self, options=None):
        return {"version": 1, "bindings": {}, "globals": {}, "closed": False}

    def patch_globals(self, snapshot, options=None):
        return snapshot


class LiteralRuntime(AxCodeRuntime):
    language = "Python"

    def create_session(self, globals, options=None):
        return LiteralSession()


class Support(AxBaseAI):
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
        stage = ((options or {}).get("stageIdentity") or {}).get("stage")
        if stage == "distiller":
            content = "Python Code: final('Answer the question', {})"
        elif stage == "responder":
            found = re.findall(r'answer\\*":\s*\\*"?([0-9]+)', json.dumps(request.get("chat_prompt")))
            content = f"Answer: {found[-1] if found else 'unknown'}"
        else:
            raise RuntimeError(f"support asked for the {stage} stage")
        return {"results": [{"index": 0, "content": content, "finish_reason": "stop"}]}


def make_agent():
    return agent("question:string -> answer:string", {"runtime": LiteralRuntime(), "directResponse": "off"})


EXAMPLES = [{"question": "What is 2 + 3?", "answer": "5"}]


def run(client, example, options):
    # The run function: the agent's forward, graded here, with the grade as
    # run info beside the score. An example marked "decide" is graded at
    # reset, before any model call.
    if example.get("decide"):
        return {"prediction": None, "score": 1.0, "info": {"passed": True, "decided_at_reset": True}}
    prediction = make_agent().forward(client, {"question": example["question"]}, options)
    passed = str(prediction.get("answer")) == str(example["answer"])
    return {"prediction": prediction, "score": 1.0 if passed else 0.0,
            "info": {"passed": passed, "grade": {"exact": 1 if passed else 0}}}


def main():
    server = StepServer(make_agent, run=run, support=Support(), capacity=2, timeout=60, examples=EXAMPLES)
    url = server.start()
    print(f"AX_STEP_URL={url}", flush=True)
    stopped = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stopped.set())
    signal.signal(signal.SIGINT, lambda *_: stopped.set())
    stopped.wait()
    server.stop()
    sys.exit(0)


if __name__ == "__main__":
    main()

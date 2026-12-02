"""Run the generated Python port on agent option variants.

Reads a JSON list of {"name", "signature", "options", "forwardOptions",
"input"} on stdin. For each, builds agent(signature, options) and forwards
once: the distiller's one scripted turn hands the task to the executor, and
the executor's first request ends the run. Records every message of the
distiller's and the executor's first requests (rendered as "role:" then
content, as input-variants.ts renders TypeScript's), or the error if the run
failed before any request. Writes a JSON list of {"name", "request" | "error"} to
stdout.

Used by input-variants.ts; see docs/AXIR_INPUT_SHAPE_CHECKS.md.
"""

import json
import sys

from axllm import agent
from axllm.conformance import ConformanceScriptedAI, ScriptedCodeRuntime


def render_request(messages):
    parts = []
    for message in messages:
        content = message.get("content")
        text = content if isinstance(content, str) else json.dumps(content, separators=(",", ":"), ensure_ascii=False)
        parts.append(f"{message.get('role')}:\n{text}")
    return "\n".join(parts)


DISTILL = 'final("Answer the question", {})'


def first_request(case):
    client = ConformanceScriptedAI(
        [{"content": json.dumps({"javascriptCode": DISTILL})}],
        [],
        [],
        {"functions": False, "streaming": False, "structured_outputs": False},
    )
    options = dict(case.get("options") or {})
    options["runtime"] = ScriptedCodeRuntime(
        [{"expected_code": DISTILL, "result": {"type": "final", "args": ["Answer the question", {}]}}]
    )
    try:
        ag = agent(case["signature"], options)
        ag.forward(client, case.get("input") or {}, dict(case.get("forwardOptions") or {}))
    except Exception as error:  # the scripted client always ends the run
        if not client.requests:
            return {"error": f"{type(error).__name__}: {error}"}
    if not client.requests:
        return {"error": "no model request"}
    return {
        "request": "\n--- next request ---\n".join(
            render_request(request.get("chat_prompt") or []) for request in client.requests[:2]
        )
    }


def main():
    cases = json.load(sys.stdin)
    out = [{"name": case["name"], **first_request(case)} for case in cases]
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()

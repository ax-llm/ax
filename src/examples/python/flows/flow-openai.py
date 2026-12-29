# ax-example:start
# title: Python Sequential Flow
# group: flows
# description: Uses a public flow signature, explicit field bindings, and a run report.
# provider: openai
# env: OPENAI_API_KEY, OPENAI_APIKEY
# level: beginner
# order: 10
# story: 30
# ax-example:end
import json
import os

from axllm import ai, ax, flow


api_key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not api_key:
    raise SystemExit("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")

client = ai(
    "openai",
    api_key=api_key,
    model=os.getenv("AX_OPENAI_MODEL", "gpt-5.4-mini"),
    model_config={"temperature": 0},
)
step = ax('documentText:string -> summaryText:string')
program = (
    flow({"id": "examples.sequentialFlow", "signature": "documentText:string -> summary:string, note:string"})
    .execute_fields("step", step, {"documentText": "documentText"})
    .map("note", lambda state: {"note": "Mapped flow state after the provider-backed step."})
    .returns({"summary": "stepResult.summaryText", "note": "note"})
)
output = program.forward(client, {"documentText": "Ax gives developers signatures, provider clients, agents, flows, tracing, and optimization."})
assert all(output.get(key) for key in ("summary", "note")), output
assert program.get_last_run_report()["status"] == "completed"
print(json.dumps(output, indent=2, sort_keys=True))

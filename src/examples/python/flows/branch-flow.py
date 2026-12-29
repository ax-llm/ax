# ax-example:start
# title: Python Branching Flow
# group: flows
# description: Binds the classifier’s route to the reply step and validates the public result.
# provider: openai
# env: OPENAI_API_KEY, OPENAI_APIKEY
# level: intermediate
# order: 20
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
    model=os.getenv("AX_OPENAI_MODEL", "gpt-6-sol"),
    model_config={"temperature": 0},
)
classifier = ax('request:string -> route:class "support, sales, engineering"')
responder = ax("request:string, route:string -> response:string")
program = (
    flow({
        "id": "examples.branchFlow",
        "signature": "request:string -> route:string, response:string",
        "decisionModel": "gpt-6-luna",
    })
    .execute_fields("classifier", classifier, {"request": "request"})
    .execute_fields("responder", responder, {"request": "request", "route": "classifierResult.route"})
    .returns({"route": "classifierResult.route", "response": "responderResult.response"})
)
output = program.forward(
    client,
    {"request": "A customer says checkout is down for their enterprise account."},
)
assert all(output.get(key) for key in ("route", "response")), output
print(json.dumps(output, indent=2, sort_keys=True))

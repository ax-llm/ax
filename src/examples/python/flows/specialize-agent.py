# ax-example:start
# title: Teach an agent to answer in one model call
# group: flows
# description: Teach a shorter run from examples and keep the full agent as a fallback.
# provider: openai
# env: OPENAI_API_KEY, OPENAI_APIKEY
# level: advanced
# ax-example:end
import json
import os

from axllm import agent, ai, optimize
from axllm.runtime_quickjs import AxQuickJsCodeRuntime


api_key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not api_key:
    raise SystemExit("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")

client = ai("openai", api_key=api_key, model="gpt-5.4-mini")
signature = 'invoiceText:string -> currency:string "Return only the three-letter currency code"'


def create_program(_input=None):
    return agent(signature, {
        "runtime": AxQuickJsCodeRuntime(),
        "directResponse": "off",
        "maxTurns": 3,
    }).execution_flow()


def currency_matches(row):
    answer = row["output"]["currency"]
    return answer in row["input"]["invoiceText"].split()


program = create_program()
bindings = {
    "revision": "invoice-agent-v1",
    "specialize": {"stateless": True},
    "escalation": {"replaySafe": True, "accept": currency_matches},
}
search = optimize(program, {
    "ai": client,
    "bindings": bindings,
    "createProgram": create_program,
    "replaySafe": True,
    "specializationExamples": [
        {"input": {"invoiceText": "Invoice total: USD 12.00"}, "expected": "USD"},
        {"input": {"invoiceText": "Amount due: EUR 18.00"}, "expected": "EUR"},
    ],
    "examples": [
        {"input": {"invoiceText": "Subtotal: GBP 23.00"}, "expected": "GBP"},
    ],
    "validationExamples": [
        {"input": {"invoiceText": "Balance due: CAD 30.00"}, "expected": "CAD"},
    ],
    "metric": lambda row: float(row["output"]["currency"] == row["example"]["expected"]),
    "objective": "tokens",
    "constraints": {"minQuality": 1, "maxQualityRegression": 0},
    "budget": {"maxEvaluations": 8},
})
options = None
if "plan" in search:
    saved = json.dumps(search["plan"])
    options = {
        "executionPlan": json.loads(saved),
        "executionBindings": {**bindings, "demos": search["demos"]},
    }
answer = program.forward(client, {"invoiceText": "New balance: AUD 14.00"}, options)
print(json.dumps({"search": search["status"], "answer": answer, "validation": search.get("validation")}))

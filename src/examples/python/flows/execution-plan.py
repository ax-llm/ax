# ax-example:start
# title: Save an AxFlow execution plan
# group: flows
# description: Compare two models on examples, check the winner on a separate example, and use the saved plan.
# provider: openai
# env: OPENAI_API_KEY, OPENAI_APIKEY
# level: intermediate
# ax-example:end
import json
import os

from axllm import ai, ax, flow, optimize


api_key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not api_key:
    raise SystemExit("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")

client = ai("openai", api_key=api_key, model="gpt-5.4-mini")
signature = 'invoiceText:string -> currency:string "Return only the three-letter currency code"'
program = (
    flow({"signature": signature})
    .execute_fields("readCurrency", ax(signature), {"invoiceText": "invoiceText"})
    .returns_node("readCurrency")
)
bindings = {
    "revision": "invoice-v1",
    "models": {"small": "gpt-5.4-nano"},
    "decisionModel": "gpt-5.4-mini",
    "verification": {
        "checks": {"currencyMatches": "Does the answer match the currency in the invoice?"},
        "evidence": json.dumps,
        "onFailure": "reject",
    },
}
search = optimize(program, {
    **bindings,
    "ai": client,
    "replaySafe": True,
    "examples": [{"input": {"invoiceText": "Total: USD 12.00"}, "expected": "USD"}],
    "validationExamples": [{"input": {"invoiceText": "Amount due: EUR 18.00"}, "expected": "EUR"}],
    "metric": lambda row: float(row["output"]["currency"] == row["example"]["expected"]),
    "objective": "tokens",
    "constraints": {"minQuality": 1},
    "budget": {"maxEvaluations": 4},
})
saved = json.dumps(search["plan"]) if "plan" in search else None
options = {"executionPlan": json.loads(saved), "executionBindings": bindings} if saved else None
answer = program.forward(client, {"invoiceText": "Subtotal: GBP 23.00"}, options)
print(json.dumps({"search": search["status"], "answer": answer}))

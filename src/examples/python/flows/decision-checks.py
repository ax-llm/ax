# ax-example:start
# title: Rank invoice previews and check the result
# group: flows
# description: Find the relevant document and check two claims against it in one request.
# provider: openai
# env: OPENAI_API_KEY, OPENAI_APIKEY
# level: advanced
# ax-example:end
import json
import os

from axllm import ai, ax_decision_checks, ax_rerank


api_key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not api_key:
    raise SystemExit("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")

judge = ai("openai", api_key=api_key, model="gpt-5.4-mini")
documents = [
    {"id": "closeout", "text": "June maintenance report. No outstanding charges."},
    {"id": "balance", "text": "June repair invoice. Balance due CAD 27.50."},
    {"id": "receipt", "text": "May receipt. Paid USD 27.50."},
]
ranked = ax_rerank(
    judge, "Find the open repair invoice with the Canadian-dollar balance.",
    documents, {"topK": 1, "minProbability": 0.8},
)
if not ranked:
    raise SystemExit("No preview passed the relevance threshold.")
invoice = ranked[0]["item"]
checks = ax_decision_checks(
    judge, invoice["text"],
    {
        "amount": "Is the outstanding balance exactly 27.50?",
        "currency": "Is the balance in Canadian dollars?",
    },
    {"minProbability": 0.8},
)
print(json.dumps({"document": invoice["id"], "checks": checks}))

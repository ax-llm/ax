# ax-example:start
# title: Rank an Agent's Hints
# group: long-agents
# description: Give an agent a decision model to suggest which skill and memory to look at first.
# provider: openai
# env: OPENAI_API_KEY, OPENAI_APIKEY
# level: intermediate
# ax-example:end
import json
import os

from axllm import agent, ai
from axllm.runtime_quickjs import AxQuickJsCodeRuntime

key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not key:
    raise SystemExit("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")

client = ai("openai", api_key=key, model="gpt-5.4-mini")
decision_model = ai("openai", api_key=key, model="gpt-5.4-mini")
support = agent(
    "question:string -> answer:string",
    {
        "decisionOptions": {"mode": "rank", "ai": decision_model},
        "relevanceRanking": {"topK": 1, "decisionTimeoutMs": 10000},
        "directResponse": "off",
        "skillsCatalog": [
            {
                "id": "returns",
                "name": "Return policy",
                "description": "Eligibility for returning store orders",
                "content": "Unopened headphones can be returned within 30 days.",
            },
            {
                "id": "shipping",
                "name": "Shipping policy",
                "description": "Delivery estimates for store orders",
                "content": "Standard delivery takes five business days.",
            },
        ],
        "memoriesCatalog": [
            {"id": "order", "content": "Order 126 is unopened and was delivered ten days ago."}
        ],
        "executorOptions": {"description": "Discover the right policy, then recall the order details."},
    },
)
result = support.forward(
    client,
    {"question": "Can I return the headphones from order 126?"},
    {"runtime": AxQuickJsCodeRuntime()},
)
print(json.dumps({"result": result, "decision_usage": support.get_usage().get("decisions", [])}, indent=2))

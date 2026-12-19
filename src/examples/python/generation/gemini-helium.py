# ax-example:start
# title: Python Gemini Helium
# group: generation
# description: Uses Gemini Helium with its minimal thinking level and an explicit output limit.
# provider: google-gemini
# env: GOOGLE_API_KEY, GOOGLE_APIKEY
# level: beginner
# order: 53
# ax-example:end
import os

from axllm import ai

api_key = os.getenv("GOOGLE_API_KEY") or os.getenv("GOOGLE_APIKEY")
if not api_key:
    raise SystemExit("Set GOOGLE_API_KEY or GOOGLE_APIKEY to run this example.")

client = ai("google-gemini", api_key=api_key, model="gemini-helium")
result = client.chat(
    {
        "chat_prompt": [{"role": "user", "content": "Why does a hash table usually provide fast lookups?"}],
        "model_config": {"max_tokens": 4096},
    },
    {"thinking_token_budget": "minimal"},
)
print(result["results"][0]["content"])

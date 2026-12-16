# ax-example:start
# title: Python Gemini 4 Neon
# group: generation
# description: Try Gemini 4 Neon or set AX_GEMINI_MODEL to gemini-4-carbon to compare the same prompt.
# provider: google-gemini
# env: GOOGLE_API_KEY, GOOGLE_APIKEY
# level: beginner
# order: 52
# ax-example:end
import os

from axllm import ai

api_key = os.getenv("GOOGLE_API_KEY") or os.getenv("GOOGLE_APIKEY")
if not api_key:
    raise SystemExit("Set GOOGLE_API_KEY or GOOGLE_APIKEY to run this example.")

model = os.getenv("AX_GEMINI_MODEL") or "gemini-4-neon"
client = ai("google-gemini", api_key=api_key, model=model)
result = client.chat(
    {
        "chat_prompt": [{"role": "user", "content": "Why does batching improve throughput in model inference?"}],
        "model_config": {"max_tokens": 4096},
    },
    {"thinking_token_budget": "low"},
)
print(result["results"][0]["content"])

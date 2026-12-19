# ax-example:start
# title: Python Grok Responses
# group: generation
# description: Uses Grok 4.7 with automatic Responses routing and encrypted reasoning.
# provider: grok
# env: XAI_API_KEY
# level: beginner
# order: 62
# ax-example:end
import os

from axllm import ai

api_key = os.getenv("XAI_API_KEY")
if not api_key:
    raise SystemExit("Set XAI_API_KEY to run this example.")

client = ai(
    "grok",
    api_key=api_key,
    model="grok-4.7",
)

print(client.chat({"chat_prompt": [{"role": "user", "content": "Explain how a rainbow forms."}]}))

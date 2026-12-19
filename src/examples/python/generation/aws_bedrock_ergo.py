# ax-example:start
# title: Python Amazon Ergo via Bedrock HTTP
# group: generation
# description: Uses Amazon Ergo through the Bedrock Responses profile with a bearer token.
# provider: amazon-bedrock-responses
# env: AWS_BEARER_TOKEN_BEDROCK
# level: beginner
# order: 61
# ax-example:end
import os

from axllm import ai

api_key = os.getenv("AWS_BEARER_TOKEN_BEDROCK")
if not api_key:
    raise SystemExit("Set AWS_BEARER_TOKEN_BEDROCK to run this example.")

region = os.getenv("AWS_REGION", "us-west-2")
client = ai(
    "amazon-bedrock-responses",
    api_key=api_key,
    model="global.amazon.ergo-1.0",
    base_url=f"https://bedrock-runtime.{region}.amazonaws.com/openai/v1",
    model_config={"max_tokens": 8192},
)

print(client.chat({"chat_prompt": [{"role": "user", "content": "Explain how a rainbow forms."}]}))

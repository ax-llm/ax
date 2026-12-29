# ax-example:start
# title: Python Text To Speech
# group: audio
# description: Generates speech audio through OpenAI.
# provider: openai
# env: OPENAI_API_KEY, OPENAI_APIKEY
# level: beginner
# order: 10
# story: 40
# ax-example:end
import base64
import json
import os

from axllm import ai


api_key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not api_key:
    raise SystemExit("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")

# Install axllm[realtime] for the default OpenAI text-to-speech transport.
client = ai("openai", api_key=api_key)
speech = client.speak({"text": "Ax turns LLM prompts into typed programs."})
print(json.dumps({
    "format": speech["format"],
    "sampleRate": speech["sampleRate"],
    "transcript": speech.get("transcript"),
    "audioBytes": len(base64.b64decode(speech["data"])),
}, indent=2))

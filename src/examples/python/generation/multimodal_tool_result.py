# ax-example:start
# title: Python Multimodal Tool Result
# group: generation
# description: Returns a PNG from a plain Ax tool and asks Gemini to describe its color.
# provider: google-gemini
# env: GOOGLE_API_KEY, GOOGLE_APIKEY
# level: intermediate
# ax-example:end
import os

from axllm import ai, ax, fn

key = os.getenv("GOOGLE_API_KEY") or os.getenv("GOOGLE_APIKEY")
if not key:
    raise SystemExit("Set GOOGLE_API_KEY or GOOGLE_APIKEY.")

image = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGN4bmhCU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULALAZMEy50MtOAAAAAElFTkSuQmCC"
client = ai("google-gemini", api_key=key, model="gemini-4-hydrogen")
photo = fn("getPhoto").description("Return a sample PNG for visual inspection").handler(
    lambda _: [{"type": "image", "mimeType": "image/png", "image": image}]
).build()
program = ax("question -> answer", {"functions": [photo]})
result = program.forward(client, {"question": "Call getPhoto and describe the dominant color."})
print(result["answer"])

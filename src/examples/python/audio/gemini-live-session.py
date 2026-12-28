# ax-example:start
# title: Python Gemini Live Session
# group: audio
# description: Opens a Gemini Live 1 WebSocket, sends text, and reads the spoken transcript.
# provider: google-gemini
# env: GOOGLE_API_KEY, GEMINI_API_KEY
# level: advanced
# ax-example:end
import os

from axllm import ai

client = ai(
    "google-gemini",
    api_key=os.environ.get("GOOGLE_API_KEY") or os.environ["GEMINI_API_KEY"],
    model="gemini-live-1",
)
with client.open_realtime_session() as session:
    session.send_text("Say hello in one short sentence.")
    while (event := session.next_event()) is not None:
        if event["type"] != "transcript" or event["source"] != "model":
            continue
        if event.get("text"):
            print(event["text"], end="", flush=True)
        if event["phase"] == "stop":
            session.complete()
            print()
            break

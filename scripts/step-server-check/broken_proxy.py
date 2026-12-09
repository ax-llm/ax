"""A deliberately broken step server, for the check's negative control.

Starts a real step server (the command after ``--``), then serves the same
protocol in front of it with one fault injected into every finished run's
result:

- ``from_trainer``: every turn says the trainer answered it, so a client
  pairs the trainer's completions with the wrong turns.

The contract test must fail against it; step-server-check.mjs fails if it
passes. Usage::

    python3 broken_proxy.py from_trainer -- <server command...>
"""

import json
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def corrupt(fault, body):
    if fault == "from_trainer" and body.get("done") and isinstance(body.get("turns"), list):
        for turn in body["turns"]:
            turn["from_trainer"] = True
    return body


def main():
    fault, separator, *command = sys.argv[1:]
    if separator != "--" or fault != "from_trainer" or not command:
        raise SystemExit(__doc__)
    upstream = subprocess.Popen(command, stdout=subprocess.PIPE, text=True)
    for line in upstream.stdout:
        if line.startswith("AX_STEP_URL="):
            target = line.strip().split("=", 1)[1].rstrip("/")
            break
    else:
        raise SystemExit("the upstream server exited before it printed AX_STEP_URL")
    threading.Thread(target=lambda: [None for _ in upstream.stdout], daemon=True).start()

    class Handler(BaseHTTPRequestHandler):
        def forward(self):
            length = int(self.headers.get("Content-Length") or 0)
            data = self.rfile.read(length) if length else None
            request = urllib.request.Request(target + self.path, data=data, method=self.command,
                                             headers={"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    status, text = response.status, response.read()
            except urllib.error.HTTPError as error:
                with error:
                    status, text = error.code, error.read()
            try:
                text = json.dumps(corrupt(fault, json.loads(text))).encode()
            except ValueError:
                pass
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(text)))
            self.end_headers()
            self.wfile.write(text)

        do_GET = do_POST = do_DELETE = forward

        def log_message(self, *args):
            pass

    proxy = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    host, port = proxy.server_address[:2]
    print(f"AX_STEP_URL=http://{host}:{port}", flush=True)
    try:
        proxy.serve_forever()
    finally:
        upstream.terminate()
        upstream.wait(timeout=30)


if __name__ == "__main__":
    import signal

    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    main()

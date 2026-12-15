"""Check the generated Python agent with real Luna and a synthetic meter."""

import argparse
import json
import os

from axllm import agent, ai
from axllm.runtime_quickjs import AxQuickJsCodeRuntime

READINGS = [29, 11, 23, 13, 17, 2, 7, 37, 19, 3, 31, 5, 41, 43]


def run(client, count):
    readings = READINGS[:count]
    attempts = []
    next_index = 0
    failed_once = False

    def get_reading(args):
        nonlocal next_index, failed_once
        index = args["index"]
        attempts.append(index)
        if index != next_index or index >= count:
            raise ValueError(f"Expected index {next_index}")
        if index == 6 and not failed_once:
            failed_once = True
            raise RuntimeError("Temporary read failure. Retry the same index once.")
        next_index += 1
        return {"value": readings[index], "last": next_index == count}

    meter = {
        "name": "getReading",
        "handler": get_reading,
        "description": (
            "Read one meter reading by index, starting at index 0. Each result "
            "contains the integer value and last, a boolean. Advance by 1 until "
            "last is true. A temporary failure is safe to retry at the same index."
        ),
        "parameters": {
            "type": "object",
            "required": ["index"],
            "properties": {"index": {"type": "integer", "minimum": 0}},
        },
        "returns": {
            "type": "object",
            "properties": {"value": {"type": "integer"}, "last": {"type": "boolean"}},
        },
    }
    reader = agent(
        "question:string -> total:number",
        {
            "runtime": {"language": "JavaScript"},
            "contextPolicy": {"preset": "adaptive"},
            "directResponse": "off",
            "functionDiscovery": False,
            "functions": [meter],
        },
    )
    result = reader.forward(
        client,
        {
            "question": (
                "Use getReading to read the full meter series in order, once per reading. "
                "Return the sum of the readings. Keep progress if a read fails and retry "
                "only the failed index."
            )
        },
        {"runtime": AxQuickJsCodeRuntime(), "max_actor_steps": count + 8},
    )
    expected = list(range(count))
    if count > 6:
        expected.insert(6, 6)
    passed = result["total"] == sum(readings) and attempts == expected
    print(
        json.dumps(
            {
                "readings": count,
                "attempts": attempts,
                "total": result["total"],
                "pass": passed,
            }
        ),
        flush=True,
    )
    return passed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live",
        required=True,
        action="store_true",
        help="Send paid requests to OpenAI",
    )
    parser.parse_args()
    client = ai(
        "openai",
        api_key=os.environ["OPENAI_API_KEY"],
        model="gpt-6-luna",
        model_config={"max_tokens": 4096},
    )
    results = [run(client, count) for count in (1, len(READINGS))]
    raise SystemExit(0 if all(results) else 1)

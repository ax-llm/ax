#!/usr/bin/env python3
"""Private JSONL control bridge for a single AppWorld episode.

Only docs/call are actor tools. The host alone owns open/evaluate/close/catalog.
Benchmark data and canonical evaluation reports must remain outside the repo.
"""

from __future__ import annotations

import contextlib
import hashlib
import importlib.metadata
import json
import os
import re
import sys
from typing import Any


SOURCE_COMMIT = "42b5bcf3cd334fee33f0c37c02070a9f5807add5"
DATA_VERSION = "0.2.0"
BRIDGE_VERSION = 1
SPLITS = ("train", "dev", "test_normal", "test_challenge")


class BridgeToolError(Exception):
    """A recoverable invalid actor request; never contains evaluator details."""


def grade_counts(tracker: Any) -> dict[str, Any]:
    """Export numbers only, never hidden requirements, answers or failure traces."""
    labels: dict[str, dict[str, int]] = {}
    for outcome, tests in (("passed", tracker.passes), ("failed", tracker.failures)):
        for test in tests:
            label = test.get("label") or "unlabeled"
            counts = labels.setdefault(label, {"passed": 0, "failed": 0, "total": 0})
            counts[outcome] += 1
            counts["total"] += 1
    preservation = labels.get("no_op_pass", {"passed": 0, "failed": 0, "total": 0})
    goals = labels.get("no_op_fail", {"passed": 0, "failed": 0, "total": 0})
    return {"metrics": {
        "success": bool(tracker.success),
        "numTests": tracker.num_tests,
        "passedTests": tracker.pass_count,
        "failedTests": tracker.fail_count,
        "preservationPassed": preservation["passed"],
        "preservationFailed": preservation["failed"],
        "preservationTotal": preservation["total"],
        "goalPassed": goals["passed"],
        "goalFailed": goals["failed"],
        "goalTotal": goals["total"],
    }}


class AppWorldBridge:
    def __init__(self) -> None:
        self.world: Any = None
        self.phase = "new"
        self.evaluation: dict[str, Any] | None = None

    def catalog(self, split: str) -> dict[str, Any]:
        # Loading IDs without difficulty filters never opens ground_truth metadata.
        if split not in SPLITS:
            raise ValueError(f"Unknown split. Choose one of {SPLITS}.")
        from appworld import load_task_ids
        from appworld.task import task_id_to_generator_id

        task_ids = load_task_ids(split)
        raw = "\n".join(task_ids).encode()
        return {
            "split": split,
            "tasks": [{"taskId": task_id, "scenarioId": task_id_to_generator_id(task_id)} for task_id in task_ids],
            "taskIdsSha256": hashlib.sha256(raw).hexdigest(),
            "provenance": self.provenance(),
        }

    @staticmethod
    def provenance() -> dict[str, Any]:
        from appworld.common.constants import DATA_VERSION as actual_data_version

        if actual_data_version != DATA_VERSION:
            raise RuntimeError(f"AppWorld data version mismatch: expected {DATA_VERSION}.")
        version = importlib.metadata.version("appworld")
        if version != "0.2.0.dev0":
            raise RuntimeError(f"AppWorld package version mismatch: {version}.")
        return {
            "suite": "appworld",
            "sourceCommit": SOURCE_COMMIT,
            "packageVersion": version,
            "dataVersion": DATA_VERSION,
            "bridgeVersion": BRIDGE_VERSION,
            "pythonVersion": sys.version.split()[0],
        }

    def open(self, task_id: str, run_id: str, seed: int = 100) -> dict[str, Any]:
        if self.phase != "new":
            raise RuntimeError("Each bridge process may open exactly one fresh episode.")
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", task_id):
            raise ValueError("Invalid task ID.")
        if not re.fullmatch(r"[a-zA-Z0-9_.-]+", run_id) or run_id in (".", ".."):
            raise ValueError("Invalid run ID.")
        from appworld import AppWorld

        self.provenance()
        self.world = AppWorld(
            task_id=task_id,
            experiment_name=f"ax-heldout/{run_id}",
            load_ground_truth=False,
            random_seed=seed,
        )
        self.phase = "active"
        task = self.world.task
        return {
            "instruction": task.instruction,
            "supervisor": dict(task.supervisor),
            "datetime": task.datetime.isoformat(),
            "apps": dict(task.app_descriptions),
            "provenance": self.provenance(),
        }

    def _active(self) -> None:
        if self.phase != "active" or self.world is None:
            raise BridgeToolError("The episode is not active; no more API calls are allowed.")

    def call(self, app: str, api: str, parameters: dict[str, Any] | None = None) -> Any:
        self._active()
        parameters = {} if parameters is None else parameters
        if not isinstance(app, str) or not isinstance(api, str) or not isinstance(parameters, dict):
            raise BridgeToolError("app and api must be strings; parameters must be a JSON object.")
        # Whitelist against public task docs, never requester internals/admin/private APIs.
        docs = self.world.task.api_docs
        if app not in docs or api not in docs[app]:
            raise BridgeToolError("Unknown public app/API. Look up its documentation first.")
        allowed = {parameter["name"] for parameter in docs[app][api].get("parameters", [])}
        extra = set(parameters) - allowed
        if extra:
            raise BridgeToolError(f"Undocumented API parameters: {', '.join(sorted(extra))}.")
        try:
            return self.world.apis[app][api](**parameters)
        except Exception as error:
            # API errors are useful observations, but Python tracebacks are not.
            raise BridgeToolError(str(error)) from None

    def docs(self, app: str | None = None, api: str | None = None) -> Any:
        if api is not None and app is None:
            raise BridgeToolError("Supply app when looking up an API.")
        if app is None:
            return self.call("api_docs", "show_app_descriptions")
        if api is None:
            return self.call("api_docs", "show_api_descriptions", {"app_name": app})
        return self.call("api_docs", "show_api_doc", {"app_name": app, "api_name": api})

    def evaluate(self) -> dict[str, Any]:
        if self.evaluation is not None:
            return self.evaluation
        self._active()
        self.phase = "finalized"
        from appworld.evaluator import evaluate_task

        # Direct functional API calls use the official world DBs, but unlike
        # world.execute they do not automatically persist an interaction.
        self.world.save()
        tracker = evaluate_task(
            task_id=self.world.task_id,
            experiment_name=self.world.experiment_name,
            suppress_errors=True,
            save_report=True,
        )
        self.evaluation = grade_counts(tracker)
        return self.evaluation

    def close(self) -> dict[str, bool]:
        if self.world is not None and self.phase != "closed":
            self.world.close()
        self.phase = "closed"
        return {"closed": True}

    def dispatch(self, method: str, params: dict[str, Any]) -> Any:
        if method == "catalog":
            return self.catalog(params["split"])
        if method == "open":
            return self.open(params["taskId"], params["runId"], params.get("seed", 100))
        if method == "docs":
            return self.docs(params.get("app"), params.get("api"))
        if method == "call":
            return self.call(params.get("app"), params.get("api"), params.get("parameters"))
        if method == "evaluate":
            return self.evaluate()
        if method == "close":
            return self.close()
        raise ValueError("Unknown bridge method.")


def main() -> None:
    # Import-time and framework output must not corrupt stdout's JSONL protocol.
    os.umask(0o077)
    protocol_stdout = sys.stdout
    bridge = AppWorldBridge()
    try:
        for line in sys.stdin:
            request: dict[str, Any] = {}
            try:
                request = json.loads(line)
                with contextlib.redirect_stdout(sys.stderr):
                    result = bridge.dispatch(request["method"], request.get("params", {}))
                response = {"id": request.get("id"), "result": result}
            except Exception as error:
                response = {
                    "id": request.get("id"),
                    "error": {"message": str(error), "kind": type(error).__name__ if isinstance(error, BridgeToolError) else "BridgeInfrastructureError"},
                }
            protocol_stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            protocol_stdout.flush()
    finally:
        with contextlib.redirect_stdout(sys.stderr):
            bridge.close()


if __name__ == "__main__":
    main()

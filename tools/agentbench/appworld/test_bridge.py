"""Offline bridge checks. Optional integration uses only the first train task."""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import types
import unittest
import uuid

from bridge import AppWorldBridge, BridgeToolError, grade_counts


class BridgeTests(unittest.TestCase):
    def test_grader_exports_counts_without_hidden_strings(self) -> None:
        tracker = types.SimpleNamespace(
            passes=[{"label": "no_op_pass", "requirement": "HIDDEN_REQUIREMENT"}],
            failures=[{"label": "no_op_fail", "requirement": "HIDDEN_ANSWER", "trace": "SECRET_TRACE"}],
            success=False, num_tests=2, pass_count=1, fail_count=1,
        )
        result = grade_counts(tracker)
        self.assertEqual(result["metrics"]["preservationPassed"], 1)
        self.assertEqual(result["metrics"]["goalFailed"], 1)
        self.assertFalse(result["metrics"]["success"])
        self.assertNotIn("HIDDEN", json.dumps(result))
        self.assertNotIn("SECRET", json.dumps(result))
        self.assertTrue(all(type(value) in (int, bool) for value in result["metrics"].values()))

    def test_public_doc_whitelist_blocks_host_and_private_access(self) -> None:
        received = []
        bridge = AppWorldBridge()
        bridge.phase = "active"
        bridge.world = types.SimpleNamespace(
            task=types.SimpleNamespace(api_docs={"public": {"read": {"parameters": [{"name": "id"}]}}}),
            apis={"public": {"read": lambda **params: received.append(params) or {"ok": True}}},
        )
        for app, api, params in [("admin", "read", {}), ("public", "_private", {}), ("public", "read", {"track": False}), ("public", "read", {"_system_datetime": "future"})]:
            with self.assertRaises(BridgeToolError):
                bridge.call(app, api, params)
        self.assertEqual(received, [])
        with self.assertRaisesRegex(BridgeToolError, "app and api must be strings"):
            bridge.dispatch("call", {"api": "read", "parameters": {}})
        self.assertEqual(bridge.call("public", "read", {"id": 7}), {"ok": True})
        self.assertEqual(received, [{"id": 7}])
        bridge.phase = "finalized"
        with self.assertRaises(BridgeToolError):
            bridge.call("public", "read", {"id": 8})
        self.assertEqual(len(received), 1)

    def test_api_failures_are_recoverable_without_tracebacks(self) -> None:
        def fail(**_params):
            raise ValueError("invalid ordinary parameter")

        bridge = AppWorldBridge()
        bridge.phase = "active"
        bridge.world = types.SimpleNamespace(
            task=types.SimpleNamespace(api_docs={"public": {"read": {"parameters": []}}}),
            apis={"public": {"read": fail}},
        )
        with self.assertRaisesRegex(BridgeToolError, "invalid ordinary parameter"):
            bridge.call("public", "read")
        self.assertEqual(bridge.phase, "active")


@unittest.skipUnless(os.environ.get("APPWORLD_INTEGRATION") == "1", "Set APPWORLD_INTEGRATION=1 for installed train-only integration")
class AppWorldIntegrationTests(unittest.TestCase):
    def test_real_train_reset_errors_and_canonical_grade(self) -> None:
        from appworld import load_task_ids

        task_id = load_task_ids("train")[0]
        first = AppWorldBridge()
        first.open(task_id, f"bridge-test-{uuid.uuid4().hex}")
        try:
            self.assertIsNone(first.world.task.ground_truth)
            self.assertFalse(first.world.task_completed())
            self.assertIsInstance(first.docs(), list)
            with self.assertRaises(BridgeToolError):
                first.call("admin", "anything")
            self.assertIsInstance(first.docs("supervisor", "complete_task"), dict)
            first.call("supervisor", "complete_task", {"status": "success"})
            self.assertTrue(first.world.task_completed())
            result = first.evaluate()
            self.assertEqual(first.evaluate(), result)
            self.assertGreater(result["metrics"]["numTests"], 0)
            self.assertEqual(result["metrics"]["numTests"], result["metrics"]["passedTests"] + result["metrics"]["failedTests"])
            self.assertNotIn("trace", json.dumps(result))
            with self.assertRaises(BridgeToolError):
                first.docs()
        finally:
            first.close()

        second = AppWorldBridge()
        second.open(task_id, f"bridge-test-{uuid.uuid4().hex}")
        try:
            self.assertFalse(second.world.task_completed(), "fresh episode must not inherit completion")
            self.assertIsNone(second.world.task.ground_truth)
        finally:
            second.close()

    def test_jsonl_protocol_and_nonreopening_process(self) -> None:
        from appworld import load_task_ids

        requests = [
            {"id": 1, "method": "open", "params": {"taskId": load_task_ids("train")[0], "runId": f"bridge-protocol-{uuid.uuid4().hex}"}},
            {"id": 2, "method": "call", "params": {"app": "admin", "api": "private", "parameters": {}}},
            {"id": 3, "method": "docs", "params": {}},
            {"id": 4, "method": "close", "params": {}},
            {"id": 5, "method": "open", "params": {"taskId": load_task_ids("train")[0], "runId": "cannot-reuse"}},
        ]
        child = subprocess.run([sys.executable, str(Path(__file__).with_name("bridge.py"))], input="\n".join(json.dumps(item) for item in requests) + "\n", capture_output=True, text=True, timeout=60, check=True)
        responses = [json.loads(line) for line in child.stdout.splitlines()]
        self.assertEqual([item["id"] for item in responses], [1, 2, 3, 4, 5])
        self.assertEqual(responses[1]["error"]["kind"], "BridgeToolError")
        self.assertIsInstance(responses[2]["result"], list)
        self.assertEqual(responses[4]["error"]["kind"], "BridgeInfrastructureError")
        self.assertNotIn("ground_truth", responses[0]["result"])


if __name__ == "__main__":
    unittest.main()

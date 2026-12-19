import importlib.util
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory


spec = importlib.util.spec_from_file_location(
    "luna_profile", Path(__file__).with_name("luna_profile.py")
)
profile = importlib.util.module_from_spec(spec)
spec.loader.exec_module(profile)


class LunaProfileTests(unittest.TestCase):
    def test_concurrent_tools_and_provider_time_are_counted_once(self):
        rows = [
            {"type": "worker-start"},
            {"type": "tool-start", "at": 4, "record": {"id": "a"}},
            {"type": "tool-start", "at": 5, "record": {"id": "b"}},
            {
                "source": "actor",
                "at": 6,
                "event": {
                    "type": "request-settled",
                    "record": {"index": 0, "elapsedMs": 4},
                },
            },
            {"type": "tool-result", "at": 8, "record": {"id": "a"}},
            {
                "source": "actor",
                "at": 9,
                "event": {
                    "type": "request-settled",
                    "record": {"index": 1, "elapsedMs": 4},
                },
            },
            {"type": "tool-error", "at": 11, "record": {"id": "b"}},
        ]
        with TemporaryDirectory() as folder:
            events = Path(folder) / "events.jsonl"
            events.write_text("".join(json.dumps(row) + "\n" for row in rows))
            ledger = profile.app_timing(events, 2)
        self.assertEqual(ledger["providerWallMs"], 7)
        self.assertEqual(ledger["toolOnlyMs"], 2)
        self.assertEqual(ledger["overlappingRequestMs"], 1)
        self.assertEqual(ledger["openToolIntervals"], 0)

    def test_repeated_text_and_disjoint_cache_categories(self):
        history = set()
        text = "Task: x\n\nAction Log: Seen\nSeen\n\nContext Pressure: low"
        system = {"role": "system", "content": "Executor"}
        q = {
            "purpose": "executor",
            "promptChars": 42,
            "usageComplete": True,
            "request": {"chatPrompt": [system, {"role": "user", "content": text}]},
            "usage": {
                "tokens": {
                    "promptTokens": 1,
                    "cacheReadTokens": 8,
                    "cacheCreationTokens": 5,
                    "completionTokens": 3,
                    "reasoningTokens": 2,
                    "totalTokens": 17,
                }
            },
        }
        stage, first, parts = profile.request_stats(q, history)
        self.assertEqual(stage, "executor")
        self.assertEqual(sum(parts.values()), len(text) + len(system["content"]))
        self.assertEqual(first["inputTokens"], 14)
        self.assertEqual(first["tokenReconciliationErrors"], 0)
        self.assertEqual(first["repeatedActionLogLineChars"], 0)
        self.assertEqual(
            profile.request_stats(q, history)[1]["repeatedActionLogLineChars"], 8
        )
        system["content"] = "You are an internal AxAgent trajectory summarizer."
        stage, summary, _ = profile.request_stats(q, history)
        self.assertEqual(stage, "executor checkpoint")
        self.assertEqual(summary["actionLogLineChars"], 0)


if __name__ == "__main__":
    unittest.main()

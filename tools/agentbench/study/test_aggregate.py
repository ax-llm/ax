import copy
import unittest

from aggregate import aggregate, grade_valid, interval, weighted_cluster_interval


class AggregateTest(unittest.TestCase):
    def fixture(self):
        manifest = {
            "tasks": [{"suite": "appworld", "taskId": task, "seed": attempt, "attempt": attempt}
                      for task in ("a", "b") for attempt in (1, 2)],
            "models": ["model"], "arms": ["staged", "hybrid"],
        }
        rows = [{**task, "model": "model", "arm": arm,
                 "evaluation": {"metrics": {"success": arm == "hybrid"}},
                 "completed": True}
                for task in manifest["tasks"] for arm in manifest["arms"]]
        return manifest, rows

    def test_pairs_repeat_attempts_before_resampling(self):
        manifest, rows = self.fixture()
        report = aggregate(manifest, rows, draws=100)
        paired = report["groups"][0]["pairedHybridMinusStaged"]
        self.assertEqual(paired["clusters"], 2)
        self.assertEqual((paired["estimate"], paired["low"], paired["high"]), (1, 1, 1))

    def test_missing_attempt_stays_in_denominator(self):
        manifest, rows = self.fixture()
        rows.pop()  # A missing hybrid attempt must never inflate its score.
        report = aggregate(manifest, rows, draws=100)
        group = report["groups"][0]
        self.assertEqual(report["missing"], 1)
        self.assertEqual(group["arms"]["hybrid"]["primaryScore"], .75)
        self.assertEqual(group["completePairedTasksOnly"]["clusters"], 1)

    def test_infrastructure_failure_keeps_canonical_but_not_usable_grade(self):
        manifest, rows = self.fixture()
        rows[1]["failureType"] = "provider"
        rows[1]["failure"] = "opaque provider error"
        group = aggregate(manifest, rows, draws=100)["groups"][0]
        self.assertEqual(group["arms"]["hybrid"]["validGrading"], 4)
        self.assertEqual(group["arms"]["hybrid"]["usableGrading"], 3)
        self.assertEqual(group["arms"]["hybrid"]["primaryScore"], .75)

    def test_duplicate_cell_rejected(self):
        manifest, rows = self.fixture()
        with self.assertRaises(AssertionError):
            aggregate(manifest, rows + [copy.deepcopy(rows[0])], draws=100)

    def test_fractional_toolsandbox_score_is_primary(self):
        manifest, rows = self.fixture()
        for task in manifest["tasks"]:
            task["suite"] = "toolsandbox"
        for row in rows:
            row["suite"] = "toolsandbox"
            row["evaluation"]["metrics"] = {"similarity": .9 if row["arm"] == "hybrid" else .7, "success": False}
        group = aggregate(manifest, rows, draws=100)["groups"][0]
        self.assertAlmostEqual(group["pairedHybridMinusStaged"]["estimate"], .2)
        self.assertEqual(group["arms"]["hybrid"]["exactFullScoreRate"], 0)

    def test_orchestration_pairs_use_declared_arms(self):
        manifest, rows = self.fixture()
        mapping = {"staged": "three-stage-code", "hybrid": "single-loop-code"}
        manifest["arms"] = list(mapping.values())
        manifest["protocol"] = {"comparisonArms": {"baseline": mapping["staged"], "candidate": mapping["hybrid"]}}
        for row in rows:
            row["arm"] = mapping[row["arm"]]
        group = aggregate(manifest, rows, draws=100)["groups"][0]
        self.assertEqual(group["pairedCandidateMinusBaseline"]["estimate"], 1)
        self.assertNotIn("pairedHybridMinusStaged", group)

    def test_empty_interval_is_unknown(self):
        self.assertIsNone(interval([]))

    def test_duplicate_manifest_cell_rejected(self):
        manifest, rows = self.fixture()
        manifest["tasks"].append(copy.deepcopy(manifest["tasks"][0]))
        with self.assertRaises(AssertionError):
            aggregate(manifest, rows, draws=100)

    def test_nonfinite_or_out_of_range_grades_rejected(self):
        for value in (float("nan"), float("inf"), -0.1, 1.01):
            self.assertFalse(grade_valid({"suite": "toolsandbox", "evaluation": {"metrics": {"similarity": value}}}))

    def test_domain_resampling_retains_task_weighting(self):
        result = weighted_cluster_interval([[1, 1], [0]], draws=100)
        self.assertAlmostEqual(result["estimate"], 2 / 3)


if __name__ == "__main__":
    unittest.main()

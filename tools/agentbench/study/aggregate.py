"""Aggregate sealed episodes without displaying held-out content or task results."""

import argparse
import hashlib
import json
import math
import random
import statistics
from collections import Counter, defaultdict
from pathlib import Path

INFRA_FAILURES = {"environment", "provider", "simulator", "worker"}


def mean(values):
    return statistics.mean(values) if values else None


def numeric(value):
    return isinstance(value, (int, float, bool)) and math.isfinite(value)


def percentile(values, p):
    if not values:
        return None
    ordered = sorted(values)
    index = (len(ordered) - 1) * p
    lower = math.floor(index)
    upper = math.ceil(index)
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (index - lower)


def interval(values, *, draws=10000, seed=61244):
    """Percentile paired cluster bootstrap, after averaging repeats per task."""
    if not values:
        return None
    rng = random.Random(seed)
    sampled = [sum(rng.choices(values, k=len(values))) / len(values) for _ in range(draws)]
    return {"estimate": mean(values), "low": percentile(sampled, .025),
            "high": percentile(sampled, .975), "clusters": len(values), "draws": draws}


def weighted_cluster_interval(clusters, *, draws=10000, seed=61244):
    """Resample domain clusters while retaining the task-weighted estimand."""
    if not clusters:
        return None
    rng = random.Random(seed)
    sampled = []
    for _ in range(draws):
        chosen = rng.choices(clusters, k=len(clusters))
        sampled.append(sum(map(sum, chosen)) / sum(map(len, chosen)))
    return {"estimate": sum(map(sum, clusters)) / sum(map(len, clusters)),
            "low": percentile(sampled, .025), "high": percentile(sampled, .975),
            "clusters": len(clusters), "draws": draws,
            "method": "resample domains; retain task weighting"}


def key(row):
    return (row["suite"], row["taskId"], row["seed"], row["attempt"], row["model"], row["arm"])


def official(row):
    return (row.get("evaluation") or {}).get("metrics") or {}


def grade_valid(row):
    metric = "success" if row["suite"] == "appworld" else "similarity"
    value = official(row).get(metric)
    return (isinstance(value, (int, float, bool)) and math.isfinite(value)
            and 0 <= value <= 1 and (metric != "success" or value in (0, 1))
            and not row.get("evaluatorFailure"))


def usable(row):
    return grade_valid(row) and row.get("failureType") not in INFRA_FAILURES


def score(row, *, conservative=True):
    metric = "success" if row["suite"] == "appworld" else "similarity"
    if not grade_valid(row) or (conservative and not usable(row)):
        return 0.0
    return float(official(row)[metric])


def dist(values):
    return {"n": len(values), "mean": mean(values), "median": percentile(values, .5),
            "p90": percentile(values, .9), "sum": sum(values)}


def get(row, *path):
    value = row
    for segment in path:
        if not isinstance(value, dict):
            return None
        value = value.get(segment)
    return value if isinstance(value, (int, float)) and math.isfinite(value) else None


def summarize_group(rows):
    resources = {}
    fields = {"elapsedMs": ("metrics", "elapsedMs"),
              "actorFinishedMs": ("metrics", "actorFinishedMs"),
              "toolCalls": ("metrics", "toolCalls"),
              "codeCalls": ("metrics", "codeCalls"),
              "dialogueTurns": ("metrics", "dialogueTurns")}
    for party in ("actor", "simulator"):
        for field in ("modelRequests", "usageUnknownRequests", "unresolvedModelRequests"):
            fields[f"{party}.{field}"] = ("metrics", party, field)
        for token in ("prompt", "completion", "total", "thoughts", "reasoning", "cacheRead"):
            fields[f"{party}.tokens.{token}"] = ("metrics", party, "tokens", token)
    for party, trace_key in (("actor", "requests"), ("simulator", "simulatorRequests")):
        resources[f"{party}.cumulativeProviderMs"] = dist([sum(request.get("elapsedMs", 0) for request in row.get("trace", {}).get(trace_key, [])) for row in rows if row.get("trace")])
    for name, path in fields.items():
        resources[name] = dist([value for row in rows if (value := get(row, *path)) is not None])
    for field, path in (("modelRequests", ("modelRequests",)), ("tokens.total", ("tokens", "total"))):
        values = []
        for row in rows:
            actor = get(row, "metrics", "actor", *path)
            simulator = get(row, "metrics", "simulator", *path)
            if actor is not None and simulator is not None:
                values.append(actor + simulator)
        resources[f"combined.{field}"] = dist(values)
    names = sorted({name for row in rows for name, value in official(row).items() if numeric(value)})
    canonical = {name: dist([float(official(row)[name]) for row in rows
                           if numeric(official(row).get(name))]) for name in names}
    by_task = defaultdict(list)
    for row in rows:
        by_task[row["taskId"]].append(score(row))
    return {
        "scheduled": len(rows), "tasks": len(by_task),
        "present": sum(not row.get("missing") for row in rows),
        "validGrading": sum(grade_valid(row) for row in rows),
        "usableGrading": sum(usable(row) for row in rows),
        "completed": sum(bool(row.get("completed")) for row in rows),
        "primaryScore": mean([score(row) for row in rows]),
        "primaryScoreGivenUsableGrading": mean([score(row) for row in rows if usable(row)]),
        "exactFullScoreRate": mean([float(usable(row) and score(row) == 1.0) for row in rows]),
        "repeatReliability": {"tasksAllAttemptsFullScore": sum(all(v == 1.0 for v in values) for values in by_task.values()),
                              "tasksAnyAttemptFullScore": sum(any(v == 1.0 for v in values) for values in by_task.values())},
        "failures": dict(Counter(row.get("failureType", "unspecified") for row in rows if row.get("failure") or row.get("missing"))),
        "evaluatorFailures": sum(bool(row.get("evaluatorFailure")) for row in rows),
        "cleanupFailures": sum(bool(row.get("cleanupFailure")) for row in rows),
        "canonicalMetrics": canonical, "resources": resources,
        "actorRequestsByPurpose": dict(sum((Counter(row.get("metrics", {}).get("actor", {}).get("modelRequestsByPurpose", {})) for row in rows), Counter())),
    }


def aggregate(manifest, episodes, *, draws=10000):
    comparison = manifest.get("protocol", {}).get("comparisonArms", {"baseline": "staged", "candidate": "hybrid"})
    baseline, candidate = comparison["baseline"], comparison["candidate"]
    assert set(manifest["arms"]) == {baseline, candidate}
    paired_key = "pairedHybridMinusStaged" if (baseline, candidate) == ("staged", "hybrid") else "pairedCandidateMinusBaseline"
    expected = [{**task, "model": model, "arm": arm} for task in manifest["tasks"]
                for model in manifest["models"] for arm in manifest["arms"]]
    actual = {}
    for row in episodes:
        assert key(row) not in actual, "Duplicate result cells; refuse ambiguous aggregation"
        actual[key(row)] = row
    expected_keys = {key(row) for row in expected}
    assert len(expected) == len(expected_keys), "Duplicate scheduled cells in manifest"
    assert set(actual) <= expected_keys, "Unexpected cells in result directory"
    rows = [actual.get(key(row), {**row, "missing": True, "failureType": "worker"}) for row in expected]
    metadata = {(row["suite"], row["taskId"]): row for row in manifest.get("protocol", {}).get("selection", [])}
    groups = []
    for suite in sorted({row["suite"] for row in rows}):
        for model in manifest["models"]:
            subset = [row for row in rows if row["suite"] == suite and row["model"] == model]
            partitions = [("all", subset)]
            partition_key = "split" if suite == "appworld" else "generator"
            for value in sorted({metadata.get((suite, row["taskId"]), {}).get(partition_key, "unknown") for row in subset}):
                part = [row for row in subset if metadata.get((suite, row["taskId"]), {}).get(partition_key, "unknown") == value]
                if len({row["taskId"] for row in part}) >= 3:
                    partitions.append((value, part))
            for label, part in partitions:
                arms = {arm: summarize_group([row for row in part if row["arm"] == arm]) for arm in manifest["arms"]}
                pairs = defaultdict(dict)
                for row in part:
                    pairs[(row["taskId"], row["seed"], row["attempt"])][row["arm"]] = row
                differences = defaultdict(list)
                complete_differences = defaultdict(list)
                domains = defaultdict(list)
                for (task, _seed, _attempt), pair in pairs.items():
                    if set(pair) != {baseline, candidate}:
                        continue
                    delta = score(pair[candidate]) - score(pair[baseline])
                    differences[task].append(delta)
                    if all(usable(row) for row in pair.values()):
                        complete_differences[task].append(delta)
                # A complete task requires every scheduled repeat to be paired and usable.
                complete_values = [mean(values) for task, values in complete_differences.items()
                                   if len(values) == len(differences[task])]
                for task, values in differences.items():
                    domain = metadata.get((suite, task), {}).get("domain", task)
                    domains[domain].append(mean(values))
                groups.append({"suite": suite, "model": model, "partition": label, "arms": arms,
                               paired_key: interval([mean(values) for values in differences.values()], draws=draws),
                               "completePairedTasksOnly": interval(complete_values, draws=draws),
                               "domainClusterSensitivity": weighted_cluster_interval(list(domains.values()), draws=draws) if suite == "toolsandbox" else None})
    return {"version": 1, "comparisonArms": comparison, "scheduled": len(expected), "present": len(actual), "missing": len(expected) - len(actual),
            "notes": ["AppWorld primary metric: canonical binary success.",
                      "ToolSandbox primary metric: canonical continuous similarity; full-score rate is secondary.",
                      "Infrastructure failures and missing grading count as zero in the primary all-scheduled estimate.",
                      "Paired bootstrap resamples task means after averaging attempts; intervals are descriptive at this sample size.",
                      "Token totals are known provider-reported tokens only; consult unknown usage counts.",
                      "No task-wise content or outcomes are emitted."], "groups": groups}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("result_dir", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    manifest = json.loads((args.result_dir / "manifest.json").read_text())
    episodes = [record for path in sorted(args.result_dir.glob("episode-*.json"))
                if (record := json.loads(path.read_text())).get("type") == "episode"]
    result = aggregate(manifest, episodes)
    result["manifestSha256"] = hashlib.sha256((args.result_dir / "manifest.json").read_bytes()).hexdigest()
    result["sourceHashes"] = sorted({row["sourceHash"] for row in episodes})
    if args.out:
        with args.out.open("x") as output:
            json.dump(result, output, indent=2)
            output.write("\n")
    for group in result["groups"]:
        if group["partition"] == "all":
            print(json.dumps({"suite": group["suite"], "model": group["model"],
                              "arms": {name: {key: value for key, value in data.items() if key in ("scheduled", "present", "validGrading", "primaryScore", "exactFullScoreRate", "failures", "evaluatorFailures")}
                                       for name, data in group["arms"].items()},
                              "difference": group.get("pairedCandidateMinusBaseline", group.get("pairedHybridMinusStaged"))}))
    print(json.dumps({"scheduled": result["scheduled"], "present": result["present"], "missing": result["missing"]}))


if __name__ == "__main__":
    main()

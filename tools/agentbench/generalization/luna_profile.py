"""Analyze sealed Luna episodes. Emit aggregate statistics only."""

import argparse
import hashlib
import importlib.util
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean, median

spec = importlib.util.spec_from_file_location(
    "paired_scores", Path(__file__).parents[1] / "study/aggregate.py"
)
scoring = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scoring)

CONTROL, FIXED = "three-stage-control", "three-stage-code"
ARMS = (CONTROL, FIXED)
TOKEN_KEYS = (
    "totalTokens",
    "promptTokens",
    "cacheReadTokens",
    "cacheCreationTokens",
    "completionTokens",
    "reasoningTokens",
)
SECTION = re.compile(
    r"(?:^|\n\n)(Task|Notes|Executor Request|Distilled Context Summary|Context Metadata|Context Map|Discovered Tool Docs|Loaded Skills|Summarized Actor Log|Guidance Log|Action Log|Live Runtime State|Context Pressure|Turns): ?"
)


def read(path):
    return json.loads(path.read_bytes())


def union_ms(intervals):
    total = 0
    right = -math.inf
    for start, end in sorted(intervals):
        assert end >= start
        total += max(0, end - max(start, right))
        right = max(right, end)
    return total


def app_timing(path, requests):
    """Use measured provider duration ending at the settlement event. Exclude overlapping time."""
    providers, business, starts = {}, [], {}
    with path.open() as events:
        for line in events:
            item = json.loads(line)
            event = item.get("event", item)
            kind = event.get("type")
            record = event.get("record", {})
            if item.get("source") == "actor" and kind in {
                "request-settled",
                "request-unresolved",
            }:
                at = item["at"]
                providers[record["index"]] = (at - record["elapsedMs"], at)
            elif kind == "tool-start":
                starts[record["id"]] = item["at"]
            elif kind in {"tool-result", "tool-error"} and record["id"] in starts:
                business.append((starts.pop(record["id"]), item["at"]))
    assert len(providers) == requests
    p = list(providers.values())
    provider = union_ms(p)
    return Counter(
        providerWallMs=provider,
        toolOnlyMs=union_ms(p + business) - provider,
        overlappingRequestMs=sum(end - start for start, end in p) - provider,
        openToolIntervals=len(starts),
    )


def rendered_fields(text):
    """Split on the frozen executor's rendered field labels."""
    matches = list(SECTION.finditer(text))
    prefix = text[: matches[0].start()] if matches else text
    yield "Other user text", prefix, prefix
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
        yield match.group(1), text[match.start() : end], text[match.end() : end]


def request_stats(q, prior_action_lines):
    tokens = (q.get("usage") or {}).get("tokens", {})
    out = Counter({k: tokens.get(k, 0) for k in TOKEN_KEYS})
    out["inputTokens"] = (
        out["promptTokens"] + out["cacheReadTokens"] + out["cacheCreationTokens"]
    )
    out["unknown"] = int(not q.get("usageComplete"))
    out["tokenReconciliationErrors"] = int(
        bool(tokens)
        and out["inputTokens"] + out["completionTokens"] != out["totalTokens"]
    )
    out["requests"] = 1
    out["providerMs"] = q.get("elapsedMs", 0)
    out["promptChars"] = q["promptChars"]
    parts = Counter()
    summary_stage = None
    current_action_lines = set()
    for msg in q["request"]["chatPrompt"]:
        value = msg.get("content", "")
        if not isinstance(value, str):
            out["nonStringMessages"] += 1
            continue
        if msg["role"] == "system":
            parts["System"] += len(value)
            if "You are an internal AxAgent trajectory summarizer." in value:
                summary_stage = "checkpoint"
            elif "You are an internal AxAgent tombstone summarizer." in value:
                summary_stage = "tombstone"
        elif msg["role"] == "user":
            for field, rendered, body in rendered_fields(value):
                parts[field] += len(rendered)
                if (
                    field == "Action Log"
                    and q["purpose"] == "executor"
                    and not summary_stage
                ):
                    for line in body.splitlines():
                        if line.strip():
                            current_action_lines.add(line)
                            out["actionLogLineChars"] += len(line)
                            if line in prior_action_lines:
                                out["repeatedActionLogLineChars"] += len(line)
    prior_action_lines.update(current_action_lines)
    stage = q["purpose"]
    # The actual checkpoint generator has one string input, turns. It shares
    # its caller's meter, so the purpose label alone counts it as an actor step.
    if stage in {"distiller", "executor"} and summary_stage:
        stage += " " + summary_stage
    return stage, out, parts


def profile_episode(row, folder):
    trace, metrics = row["trace"], row["metrics"]
    total, sections, stages = Counter(), Counter(), defaultdict(Counter)
    prior_action_lines = set()
    for request in trace["requests"]:
        stage, counts, parts = request_stats(request, prior_action_lines)
        total.update(counts)
        stages[stage].update(counts)
        if stage == "executor":
            sections.update(parts)
    total.update(
        actorMs=metrics["actorFinishedMs"],
        checkpointRequests=sum(
            counts["requests"]
            for stage, counts in stages.items()
            if stage.endswith(" checkpoint")
        ),
        checkpointProviderMs=sum(
            counts["providerMs"]
            for stage, counts in stages.items()
            if stage.endswith(" checkpoint")
        ),
        executorActionLogChars=sections["Action Log"],
        observationTurns=sum("[OBSERVATION]" in t["output"] for t in trace["turns"]),
        blockedObservationTurns=sum(
            "[OBSERVATION] Execution paused" in t["output"] for t in trace["turns"]
        ),
        toolCalls=metrics["toolCalls"],
        rejectedToolCalls=metrics["failedToolCalls"],
        errorTurns=sum(bool(t["isError"]) for t in trace["turns"]),
        turns=len(trace["turns"]),
        turnOutputChars=sum(len(t["output"]) for t in trace["turns"]),
        businessResultChars=sum(t.get("resultChars", 0) for t in trace["calls"]),
        simulatorRequests=metrics["simulator"]["modelRequests"],
        simulatorTokens=metrics["simulator"]["tokens"]["total"],
        simulatorUnknown=metrics["simulator"]["usageUnknownRequests"],
    )
    if row["suite"] == "appworld":
        for call in trace["calls"]:
            label = {"utils.appworld_docs": "docs", "utils.appworld_call": "appApi"}[
                call["name"]
            ]
            total[label + "Calls"] += 1
            total[label + "ResultChars"] += call.get("resultChars", 0)
        total["episodesWithNoAppCalls"] = int(total["appApiCalls"] == 0)
        total["episodesWithNoToolCalls"] = int(total["toolCalls"] == 0)
        total.update(
            app_timing(folder / (row["runId"] + ".events.jsonl"), total["requests"])
        )
        total["otherMs"] = (
            total["actorMs"] - total["providerWallMs"] - total["toolOnlyMs"]
        )
    assert total["totalTokens"] == metrics["actor"]["tokens"]["total"]
    assert total["requests"] == metrics["actor"]["modelRequests"]
    return total, stages, sections


def directions(deltas):
    return {
        "better": sum(d > 1e-10 for d in deltas),
        "same": sum(abs(d) <= 1e-10 for d in deltas),
        "worse": sum(d < -1e-10 for d in deltas),
    }


def quality(pairs):
    diffs = [scoring.score(b) - scoring.score(a) for a, b in pairs]
    return {
        "tasks": len(pairs),
        "control": mean(scoring.score(a) for a, _ in pairs),
        "fixed": mean(scoring.score(b) for _, b in pairs),
        "difference": scoring.interval(diffs),
        "directions": directions(diffs),
    }


def summarize_arm(rows):
    found = [r for r in rows if not r.get("missing")]
    totals = Counter()
    stages, sections = defaultdict(Counter), Counter()
    for r in found:
        totals.update(r["counts"])
        for stage, counts in r["stages"].items():
            stages[stage].update(counts)
        sections.update(r["sections"])
    keys = [
        "success",
        "similarity",
        "goalTotal",
        "goalFailed",
        "preservationFailed",
        "preservationTotal",
        "minefieldSimilarity",
        "milestoneSimilarity",
    ]
    return {
        "episodes": len(rows),
        "present": len(found),
        "usableGrades": sum(scoring.usable(r) for r in rows),
        "fullScores": sum(scoring.usable(r) and scoring.score(r) == 1 for r in rows),
        "episodesWithPreservationFailure": sum(
            scoring.official(r).get("preservationFailed", 0) > 0 for r in found
        ),
        "episodesWithMinefieldHit": sum(
            scoring.official(r).get("minefieldSimilarity", 0) > 0 for r in found
        ),
        "evaluatorFailures": sum(bool(r.get("evaluatorFailure")) for r in found),
        "cleanupFailures": sum(bool(r.get("cleanupFailure")) for r in found),
        "failures": dict(
            Counter(r["failureType"] for r in rows if r.get("failureType"))
        ),
        "canonical": {
            k: scoring.dist(
                [
                    float(scoring.official(r)[k])
                    for r in found
                    if k in scoring.official(r)
                ]
            )
            for k in keys
            if any(k in scoring.official(r) for r in found)
        },
        "counts": dict(totals),
        "stageTotals": {k: dict(v) for k, v in stages.items()},
        "executorPromptCharacters": dict(sections),
    }


def resources(pairs, fields):
    result = {}
    for field in fields:
        ds = []
        for a, b in pairs:
            if a.get("missing") or b.get("missing"):
                continue
            if field.endswith("Tokens") and (
                a["counts"]["unknown"] or b["counts"]["unknown"]
            ):
                continue
            ds.append(b["counts"][field] - a["counts"][field])
        if ds:
            result[field] = {
                "pairs": len(ds),
                "difference": scoring.interval(ds),
                "medianDifference": median(ds),
                "leaveOneOut": [
                    min((sum(ds) - d) / (len(ds) - 1) for d in ds),
                    max((sum(ds) - d) / (len(ds) - 1) for d in ds),
                ]
                if len(ds) > 1
                else None,
                "higher": sum(d > 0 for d in ds),
                "lower": sum(d < 0 for d in ds),
            }
    return result


def summarize(pairs, metadata, suite):
    complete = [(a, b) for a, b in pairs if scoring.usable(a) and scoring.usable(b)]
    subgroups = {}
    for field in (
        ["split"] if suite == "appworld" else ["domain", "generator", "variant"]
    ):
        values = defaultdict(list)
        for a, b in pairs:
            if field in metadata[a["taskId"]]:
                values[metadata[a["taskId"]][field]].append((a, b))
        subgroups[field] = {k: quality(v) for k, v in values.items()}
    fields = [
        "requests",
        "actorMs",
        "totalTokens",
        "inputTokens",
        "completionTokens",
        "reasoningTokens",
        "cacheReadTokens",
        "cacheCreationTokens",
        "toolCalls",
        "checkpointRequests",
        "checkpointProviderMs",
        "executorActionLogChars",
        "observationTurns",
    ]
    if suite == "appworld":
        fields += ["providerWallMs", "toolOnlyMs", "otherMs"]
    groups = {
        "all": quality(pairs),
        "usablePairs": quality(complete) if complete else None,
        "by": subgroups,
        "arms": dict(zip(ARMS, (summarize_arm([p[i] for p in pairs]) for i in (0, 1)))),
        "pairedResources": resources(pairs, fields),
    }
    if suite == "toolsandbox" and subgroups["domain"]:
        domains = defaultdict(list)
        for a, b in pairs:
            if "domain" in metadata[a["taskId"]]:
                domains[metadata[a["taskId"]]["domain"]].append(
                    scoring.score(b) - scoring.score(a)
                )
        groups["domainClusterSensitivity"] = scoring.weighted_cluster_interval(
            list(domains.values())
        )
    if suite == "appworld":
        groups["resourceSensitivities"] = {}
        filters = {
            "sameSuccess": lambda a, b: scoring.score(a) == scoring.score(b),
            "changedSuccess": lambda a, b: scoring.score(a) != scoring.score(b),
            "neitherBudgetExhausted": lambda a, b: all(
                r.get("failureType") != "budget" for r in (a, b)
            ),
        }
        for label, match in filters.items():
            subset = [(a, b) for a, b in complete if match(a, b)]
            groups["resourceSensitivities"][label] = resources(
                subset, ["requests", "totalTokens", "actorMs"]
            )
    return groups


def analyze(folder):
    m = read(folder / "manifest.json")
    sha = hashlib.sha256((folder / "manifest.json").read_bytes()).hexdigest()
    summary = read(folder / "summary.json")
    assert summary["sourceUnchanged"] and summary["manifestHash"] == sha
    assert set(m["arms"]) == set(ARMS) and m["models"] == ["openai:gpt-6-luna"]
    sources = read(folder / "sources-by-arm.json")
    base, candidate = (sources[arm] for arm in ARMS)
    assert base["gitHead"] == candidate["gitHead"] == m["protocol"]["mainCommit"]
    assert base["runtime"] == candidate["runtime"]
    changed_files = sorted(
        path
        for path in base["files"].keys() | candidate["files"].keys()
        if base["files"].get(path) != candidate["files"].get(path)
    )
    assert changed_files and all(path.startswith("src/ax/") for path in changed_files)
    tasks = {(t["suite"], t["taskId"]): t for t in m["tasks"]}
    assert len(tasks) == len(m["tasks"])
    assert len(tasks) == len(
        {(t["suite"], t["family"]) for t in m["protocol"]["selection"]}
    )
    meta = {(r["suite"], r["taskId"]): r for r in m["protocol"]["selection"]}
    assert tasks.keys() == meta.keys()
    records = {}
    audits = Counter()
    model_ids = Counter()
    arm_models = defaultdict(Counter)
    simulator_models = defaultdict(Counter)
    for path in sorted(folder.glob("episode-*.json")):
        if path.name.endswith((".spec.json", ".worker-failure.json")):
            continue
        r = read(path)
        arm = r["arm"]
        key = (r["suite"], r["taskId"])
        assert (
            key in tasks
            and arm in ARMS
            and r["model"] == m["models"][0]
            and r["type"] == "episode"
        )
        assert (
            r["sourceHash"] == summary["sourceHashesByArm"][arm]
            and r["manifestHash"] == sha
        )
        assert (
            r["runId"] + ".json" == path.name
            and r["seed"] == tasks[key]["seed"]
            and r["attempt"] == tasks[key]["attempt"]
        )
        assert (key, arm) not in records
        t = r["trace"]
        budgets = m["budgets"]
        assert (
            len(t["requests"]) <= budgets["modelRequests"]
            and len(t["calls"]) <= budgets["toolCalls"]
            and len(t["simulatorRequests"]) <= budgets["simulatorRequests"]
        )
        for q in t["requests"]:
            assert q["request"]["modelConfig"]["maxTokens"] == budgets["outputTokens"]
            u = q.get("usage") or {}
            model_ids[u.get("model", "unknown")] += 1
            arm_models[arm][u.get("model", "unknown")] += 1
            assert (u.get("tokens") or {}).get("completionTokens", 0) <= budgets[
                "outputTokens"
            ]
        for q in t["simulatorRequests"]:
            simulator_models[arm][(q.get("usage") or {}).get("model", "unknown")] += 1
        result = {
            k: r.get(k)
            for k in [
                "suite",
                "arm",
                "taskId",
                "evaluation",
                "failureType",
                "evaluatorFailure",
                "cleanupFailure",
            ]
        }
        result["catalog"] = t["provenance"].get("toolCatalogHash")
        result["counts"], result["stages"], result["sections"] = profile_episode(
            r, folder
        )
        records[key, arm] = result
    assert (
        len(records) == summary["episodes"]
        and len(records) + summary["workerFailures"] == len(tasks) * 2
    )
    pairs = defaultdict(list)
    for key, t in tasks.items():
        p = tuple(
            records.get(
                (key, a), {**t, "arm": a, "missing": True, "failureType": "worker"}
            )
            for a in ARMS
        )
        if all(not r.get("missing") for r in p):
            assert p[0]["catalog"] and p[0]["catalog"] == p[1]["catalog"]
            audits["catalogPairs"] += 1
        pairs[key[0]].append(p)
    return {
        "manifestSha256": sha,
        "sourceHashes": summary["sourceHashesByArm"],
        "expectedEpisodes": len(tasks) * 2,
        "presentEpisodes": len(records),
        "audit": dict(audits),
        "mainCommit": base["gitHead"],
        "runtime": base["runtime"],
        "implementationFilesDiffering": changed_files,
        "providerReportedModels": dict(model_ids),
        "providerReportedModelsByArm": arm_models,
        "simulatorReportedModelsByArm": simulator_models,
        "suites": {
            s: summarize(ps, {k[1]: v for k, v in meta.items() if k[0] == s}, s)
            for s, ps in pairs.items()
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    data = analyze(args.run)
    with args.out.open("x") as f:
        json.dump(data, f, indent=2, allow_nan=False)
        f.write("\n")

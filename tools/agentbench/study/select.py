"""Deterministic metadata-only selection; never opens benchmark task contents."""

import argparse
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

SEED = "ax-agentbench-2026-11-14-v1"


def rank(scope, value):
    return hashlib.sha256(f"{SEED}:{scope}:{value}".encode()).hexdigest()


def select_appworld(catalog):
    splits = {entry["split"]: entry for entry in catalog["catalogs"]}
    result = []
    used = set()
    for split, count in [("test_normal", 6), ("test_challenge", 6), ("dev", 2)]:
        families = defaultdict(list)
        for task in splits[split]["tasks"]:
            if task["scenarioId"] not in used:
                families[task["scenarioId"]].append(task)
        assert len(families) >= count
        for family in sorted(families, key=lambda v: rank(split, v))[:count]:
            task = min(families[family], key=lambda v: rank(split, v["taskId"]))
            used.add(family)
            result.append({"suite": "appworld", "taskId": task["taskId"],
                           "split": split, "family": family})
    return result


def variant_class(task):
    categories = set(task["categories"])
    if "NO_DISTRACTION_TOOLS" in categories:
        return "base"
    if any("SCRAMBLED" in category for category in categories):
        return "scrambled"
    return "distractors"


def select_toolsandbox(catalog):
    local = [task for task in catalog["scenarios"] if task["localOnly"]]
    dev_ids = {"cellular_off", "turn_on_cellular_low_battery_mode"}
    development = [task for task in local if task["taskId"] in dev_ids]
    assert len(development) == 2
    assert {task["family"] for task in development} == {"device_settings"}
    candidates = [task for task in local if task["family"] != "device_settings"]
    used_bases = set()
    domain_counts = Counter()
    result = []
    generators = sorted({task["generator"] for task in candidates})
    assert len(generators) == 4
    for variant in ("base", "distractors", "scrambled"):
        for generator in sorted(generators, key=lambda v: rank(variant, v)):
            pool = [task for task in candidates
                    if task["generator"] == generator
                    and variant_class(task) == variant
                    and task["baseScenario"] not in used_bases]
            assert pool, (generator, variant)
            # Prefer underrepresented domains, with deterministic random ties.
            task = min(pool, key=lambda v: (domain_counts[v["family"]],
                       rank(f"{generator}:{variant}", v["baseScenario"]),
                       rank("variant", v["taskId"])))
            used_bases.add(task["baseScenario"])
            domain_counts[task["family"]] += 1
            result.append({"suite": "toolsandbox", "taskId": task["taskId"],
                           "split": "study_heldout", "family": task["baseScenario"],
                           "domain": task["family"], "generator": generator,
                           "variant": variant, "categories": task["categories"]})
    for task in development:
        result.append({"suite": "toolsandbox", "taskId": task["taskId"],
                       "split": "dev", "family": task["baseScenario"],
                       "domain": task["family"], "generator": task["generator"],
                       "variant": variant_class(task), "categories": task["categories"]})
    return result


def manifest(selection, *, development):
    selected = [row for row in selection if (row["split"] == "dev") == development]
    attempts = (101,) if development else (101, 102)
    return {
        "version": 1,
        "label": "ax-agentbench-2026-11-14-" + ("dev" if development else "heldout"),
        "adapters": {
            "appworld": {"module": "tools/agentbench/appworld/adapter.ts",
                         "options": {"root": "/tmp/ax-heldout/appworld"}},
            "toolsandbox": {"module": "tools/agentbench/toolsandbox/index.ts",
                            "options": {"root": "/tmp/ax-heldout/toolsandbox"}},
        },
        "models": ["google-gemini:gemini-3.5-flash-lite", "google-gemini:gemini-4-hydrogen"],
        "simulatorModel": "openai:gpt-6.1-sol",
        "arms": ["staged", "hybrid"],
        "tasks": [{"suite": row["suite"], "taskId": row["taskId"],
                   "seed": seed, "attempt": attempt}
                  for row in selected for attempt, seed in enumerate(attempts, start=1)],
        "budgets": {"modelRequests": 64, "toolCalls": 256, "outputTokens": 8192,
                    "timeoutMs": 600000, "settleTimeoutMs": 5000,
                    "evaluationTimeoutMs": 60000, "dialogueTurns": 24,
                    "concurrency": 1, "simulatorRequests": 32},
        "orderSeed": 61244,
        "concurrency": 4,
        "protocol": {"selectionSeed": SEED, "phase": "dev" if development else "heldout",
                     "selection": selected,
                     "worldTime": "2026-11-14T20:00:00+00:00",
                     "timezone": "America/Los_Angeles",
                     "appworldCommit": "42b5bcf3cd334fee33f0c37c02070a9f5807add5",
                     "toolsandboxCommit": "c8571d7854316d2e1c5f288e59fe1e34e53f6dd1"},
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path("/tmp/ax-heldout"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    inputs = {name: args.root / name / "catalog.json" for name in ("appworld", "toolsandbox")}
    catalogs = {name: json.loads(path.read_text()) for name, path in inputs.items()}
    selection = select_appworld(catalogs["appworld"]) + select_toolsandbox(catalogs["toolsandbox"])
    for suite in inputs:
        rows = [row for row in selection if row["suite"] == suite]
        heldout = [row for row in rows if row["split"] != "dev"]
        dev = [row for row in rows if row["split"] == "dev"]
        assert len(heldout) == 12 and len(dev) == 2
        assert len({row["family"] for row in heldout}) == 12
        assert not ({row["family"] for row in heldout} & {row["family"] for row in dev})
    args.out.mkdir(parents=True, exist_ok=False, mode=0o700)
    outputs = {
        "selection.json": {"seed": SEED, "catalogHashes": {
            name: hashlib.sha256(path.read_bytes()).hexdigest() for name, path in inputs.items()},
            "selection": selection},
        "dev-manifest.json": manifest(selection, development=True),
        "heldout-manifest.json": manifest(selection, development=False),
    }
    for name, data in outputs.items():
        path = args.out / name
        with path.open("x") as output:
            json.dump(data, output, indent=2)
            output.write("\n")
        path.chmod(0o600)
    print(json.dumps({"selected": dict(Counter((row["suite"] + ":" + row["split"]) for row in selection)),
                      "domains": dict(Counter(row.get("domain", "appworld") for row in selection if row["split"] != "dev")),
                      "devCells": 16, "heldoutCells": 192, "output": str(args.out)}, indent=2))


if __name__ == "__main__":
    main()

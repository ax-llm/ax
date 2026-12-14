"""Seeded, isolated tasks shared by evaluation, SFT and RL. No engine dependencies."""

from __future__ import annotations

import copy
import math
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence


def finite(value: Any, name: str = "score") -> float:
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number, got {value!r}")
    return float(value)


def _count(n: int, name: str, minimum: int = 1) -> int:
    if type(n) is not int or not minimum <= n <= 2**32 - 1:
        raise ValueError(f"{name} must be an integer in [{minimum}, 4294967295]")
    return n


@dataclass(frozen=True)
class Objective:
    direction: str
    value: float
    scale: float = 1.0

    def utility(self) -> float:
        value, scale = finite(self.value, "objective"), finite(self.scale, "scale")
        if value < 0 or scale <= 0 or self.direction not in ("min", "max"):
            raise ValueError("use a nonnegative objective, a positive scale and min or max")
        cost = 1.0 / (1.0 + value / scale)
        return cost if self.direction == "min" else 1.0 - cost


def minimize(value: float, scale: float = 1.0) -> Objective:
    return Objective("min", value, scale)


def maximize(value: float, scale: float = 1.0) -> Objective:
    return Objective("max", value, scale)


def grade(checks: Mapping[str, bool], objectives: Mapping[str, Objective] | None = None) -> dict:
    """Every check gates the reward. Objectives only rank verified runs."""
    if not isinstance(checks, Mapping) or not checks or any(
        not isinstance(k, str) or not k.strip() or type(v) is not bool for k, v in checks.items()
    ):
        raise ValueError("verify must return nonempty named boolean checks")
    passed = all(checks.values())
    objectives = {} if objectives is None else objectives
    if not isinstance(objectives, Mapping) or any(
        not isinstance(k, str) or not k.strip() or not isinstance(v, Objective) for k, v in objectives.items()
    ):
        raise ValueError("objectives must be named minimize/maximize values")
    utilities = [item.utility() for item in objectives.values()]
    quality = sum(utilities) / len(utilities) if utilities else 1.0
    return {"score": 0.5 + quality / 2 if passed else 0.0, "passed": passed,
            "checks": dict(checks), "objectives": {k: vars(v).copy() for k, v in objectives.items()}}


def scenarios(split: str = "train", *, seed: int = 0, count: int = 8, difficulty: int = 1) -> list[dict]:
    """The same split, seed, count and difficulty produce the same descriptors in TS and Python."""
    offset = ("train", "validation", "test").index(split)
    _count(seed, "seed", 0)
    _count(count, "count")
    _count(difficulty, "difficulty")
    if (seed + count - 1) * 3 + offset > 2**32 - 1:
        raise ValueError("scenario seed overflow")
    return [{"split": split, "seed": (seed + i) * 3 + offset, "difficulty": difficulty}
            for i in range(count)]


def validate_scenario(case: Mapping) -> dict:
    if set(case) != {"split", "seed", "difficulty"}:
        raise ValueError("a scenario contains only split, seed and difficulty")
    seed = _count(case["seed"], "seed", 0)
    if seed % 3 != ("train", "validation", "test").index(case["split"]):
        raise ValueError("seed does not belong to this split")
    _count(case["difficulty"], "difficulty")
    return dict(case)


def _passed(run) -> bool:
    return run.error is None and run.info.get("passed", run.score >= 1.0) is True


def group_report(group) -> dict:
    if not group.runs:
        raise ValueError("empty group")
    passes = sum(map(_passed, group.runs))
    errors = sum(r.error is not None for r in group.runs)
    status = ("error" if errors else "solved" if passes == len(group.runs)
              else "mixed" if passes else "unsolved")
    return {"status": status, "passed": passes, "errors": errors,
            "flat": len(set(group.scores)) == 1,
            "identical": len({repr(r.prediction) for r in group.runs}) == 1}


@dataclass(frozen=True)
class Curriculum:
    """Keep informative groups, advance mastered tasks and revisit easier prerequisites."""
    max_difficulty: int = 8

    def next_batch(self, groups) -> list[dict]:
        _count(self.max_difficulty, "max_difficulty")
        ranked = []
        for group in groups:
            case = validate_scenario(group.example)
            if case["split"] != "train" or case["difficulty"] > self.max_difficulty:
                raise ValueError("curriculum requires training cases within max_difficulty")
            report = group_report(group)
            if report["flat"]:
                delta = {"solved": 1, "unsolved": -1}.get(report["status"], 0)
                case["difficulty"] = max(1, min(self.max_difficulty, case["difficulty"] + delta))
            ranked.append((report["flat"] or report["errors"] > 0, case))
        return [case for _, case in sorted(ranked, key=lambda item: item[0])]


def _parallel(fn, items, concurrency):
    if _count(concurrency, "concurrency") == 1:
        return [fn(item) for item in items]
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        # Bound submissions as well as workers. Do not queue the whole dataset
        # behind a broken verifier or a provider outage.
        results = []
        for start in range(0, len(items), concurrency):
            results.extend(pool.map(fn, items[start:start + concurrency]))
        return results


def compare_checkpoints(program, policies: Mapping[str, Callable], examples: Sequence[Mapping],
                        *, concurrency: int = 1, artifacts: Mapping | None = None, **kwargs) -> dict:
    """Paired evaluation. The first checkpoint is the baseline. Every policy sees identical cases."""
    from . import pass_rate_interval, rollout

    cases = [validate_scenario(ex) for ex in examples]
    if not cases or not policies or any(c["split"] != "test" for c in cases):
        raise ValueError("checkpoint comparison requires policies and held-out test scenarios")
    if len({c["seed"] for c in cases}) != len(cases):
        raise ValueError("use distinct test seeds")
    if artifacts and (not isinstance(program, Environment) or set(artifacts) - set(policies)):
        raise ValueError("artifacts must name policies for a local environment")
    results = {}
    baseline = None
    for name, policy in policies.items():
        candidate = program.with_optimization(artifacts[name]) if artifacts and name in artifacts else program
        runs = _parallel(lambda c: rollout(candidate, dict(c), policy=policy, **kwargs), cases, concurrency)
        passed = sum(map(_passed, runs))
        if baseline is None:
            baseline = runs
        changes = [a.score - b.score for a, b in zip(runs, baseline)]
        results[name] = {"passed": passed, "total": len(runs), "pass_rate": passed / len(runs),
                         "interval": pass_rate_interval(passed, len(runs)),
                         "mean_score": sum(r.score for r in runs) / len(runs),
                         "wins": sum(d > 0 for d in changes), "losses": sum(d < 0 for d in changes),
                         "ties": changes.count(0), "errors": sum(r.error is not None for r in runs),
                         "runs": runs}
    return results


class Environment:
    """One fresh world and program per attempt. Only the task input reaches forward()."""

    def __init__(self, *, setup: Callable, generate_task: Callable, program: Callable, verify: Callable,
                 stages: Sequence[str] = ("executor",), reset: Callable | None = None,
                 teardown: Callable | None = None, objectives: Callable | None = None,
                 seed: int = 0, count: int = 8, difficulty: int = 1):
        self.setup, self.reset, self.teardown = setup, reset, teardown
        self.generate_task, self.program, self.verify, self.objectives = generate_task, program, verify, objectives
        self.stages = tuple(stages)
        if not self.stages or isinstance(stages, str):
            raise ValueError("specify one or more trained stages")
        self.seed, self.count, self.difficulty = seed, count, difficulty

    def examples(self, split="train"):
        return scenarios(split, seed=self.seed, count=self.count, difficulty=self.difficulty)

    @contextmanager
    def _world(self, example):
        case = validate_scenario(example)
        world = self.setup(dict(case))
        try:
            if self.reset:
                self.reset(world, dict(case))
            inputs, expected = self.generate_task(world, dict(case))
            yield world, copy.deepcopy(inputs), copy.deepcopy(expected)
        finally:
            if self.teardown:
                self.teardown(world)

    def _grade(self, world, inputs, prediction, expected, turns):
        ctx = dict(world=world, inputs=inputs, prediction=prediction, expected=expected, turns=turns)
        checks = self.verify(**ctx)
        objectives = self.objectives(**ctx) if self.objectives else None
        return grade(checks, objectives)

    def run(self, client, example, options):
        with self._world(example) as (world, inputs, expected):
            records = []

            def record(turn):
                records.append(turn)
                options["on_turn_record"](turn)

            from . import EpisodeAbandoned, _is_remote, _remote_rollout

            agent = self.program(world)
            if _is_remote(agent):
                # A foreign host executes the program, the trainer owns the private oracle.
                if client.support is not None or set(agent.stages) != client.stages:
                    raise ValueError("match the server's stages and configure support on the server")
                remote = _remote_rollout(agent, copy.deepcopy(inputs), client.policy)
                for turn in remote.turns:
                    client.calls.append((turn.identity, turn.trained, turn.completion))
                    record(turn.record)
                if remote.error is not None:
                    return {"prediction": None, "error": remote.error}
                prediction = remote.prediction
            else:
                try:
                    prediction = agent.forward(client, copy.deepcopy(inputs), {**options, "on_turn_record": record})
                except Exception as error:
                    if isinstance(error, EpisodeAbandoned) or client.failure is not None:
                        raise
                    return {"prediction": None, "error": f"{type(error).__name__}: {error}"}
            if not records:
                raise RuntimeError("environment program finished without a turn record")
            result = self._grade(world, inputs, prediction, expected, records)
            score = result.pop("score")
            return {"prediction": prediction, "score": score, "info": result}

    def evaluate(self, policy, *, split="test", concurrency=1, **kwargs):
        from . import rollout
        return _parallel(lambda case: rollout(self, case, policy=policy, **kwargs),
                         self.examples(split), concurrency)

    def compare(self, policies, **kwargs):
        return compare_checkpoints(self, policies, self.examples("test"), **kwargs)

    def collect(self, policy, **kwargs):
        from . import sft_records
        return sft_records(self.evaluate(policy, split="train", **kwargs), prompt_completion=True)

    def audit(self, probes: Mapping[str, tuple[bool, Callable]], *, split="validation"):
        """Each probe runs in isolation. A probe can deliberately mutate the world."""
        if not probes:
            raise ValueError("provide named probes and expected pass flags")
        failures = []
        for case in self.examples(split):
            with self._world(case) as (_, original, reference):
                pass
            for name, (should_pass, probe) in probes.items():
                with self._world(case) as (world, inputs, expected):
                    if inputs != original or expected != reference:
                        raise ValueError(f"non-reproducible scenario {case}")
                    prediction = probe(world, copy.deepcopy(inputs), copy.deepcopy(expected))
                    result = self._grade(world, inputs, prediction, expected, [])
                    if result["passed"] is not should_pass:
                        failures.append({"name": name, "case": case, **result})
        return {"tested": self.count * len(probes), "failures": failures}

    def step_server(self, program, *, max_difficulty=None, **kwargs):
        """A training-only server. program supplies contracts, self.program(world) runs episodes."""
        from .remote import StepServer

        limit = self.difficulty if max_difficulty is None else _count(max_difficulty, "max_difficulty")
        if limit < self.difficulty:
            raise ValueError("max_difficulty below starting level")
        cases = self.examples()
        seeds = {c["seed"] for c in cases}

        def play(client, example, options):
            case = validate_scenario(example)
            if case["seed"] not in seeds or case["difficulty"] > limit:
                raise ValueError("scenario outside training set")
            return self.run(client, case, options)

        return StepServer(program, run=play, stages=self.stages, examples=cases, **kwargs)

    def with_optimization(self, artifact):
        """Apply an artifact to new programs without changing the baseline."""
        updated = copy.copy(self)

        def make(world):
            agent = self.program(world)
            agent.apply_optimization(artifact)
            return agent

        updated.program = make
        return updated

    def optimize(self, teacher, *, policy, program_kind="axgen", support=None, **options):
        """Run GEPA on local Ax programs. Only public task inputs go into GEPA's dataset."""
        from .. import AxGEPA, OptimizerEvaluator
        from . import rollout

        env = self
        dataset = {"train": [], "validation": []}
        references = {}
        components = None
        for split, tasks in dataset.items():
            for case in self.examples(split):
                with self._world(case) as (world, inputs, expected):
                    if components is None:
                        components = self.program(world).get_optimizable_components()
                    tasks.append({"input": inputs, "metadata": case})
                    references[case["seed"]] = (inputs, expected)

        class Evaluator(OptimizerEvaluator):
            def evaluate(self, candidate_map, options=None):
                opts = options or {}
                candidate = copy.copy(env)

                def make(world):
                    agent = env.program(world)
                    if opts.get("demos"):
                        agent.set_demos(opts["demos"])
                    agent.apply_optimized_components(candidate_map)
                    return agent

                def generate(world, case):
                    inputs, expected = env.generate_task(world, case)
                    if (inputs, expected) != references[case["seed"]]:
                        raise ValueError(f"non-reproducible scenario {case}")
                    return inputs, expected

                candidate.program, candidate.generate_task = make, generate
                rows = []
                for task in opts["dataset"]["train"]:
                    run = rollout(candidate, task["metadata"], policy=policy, support=support)
                    prediction = {"completionType": "error" if run.error else "final",
                                  "output": run.prediction, "error": run.error}
                    rows.append({"input": task, "prediction": prediction, "scalar": run.score,
                                 "scores": {"score": run.score},
                                 "trace": {"turns": [t.record for t in run.turns],
                                           "checks": run.info.get("checks", {})}})
                total = sum(row["scalar"] for row in rows)
                return {"rows": rows, "avg": total / max(1, len(rows)), "sum": total,
                        "count": len(rows), "phase": opts.get("phase"), "candidateMap": candidate_map}

        return AxGEPA(teacher, seed=self.seed).optimize({
            "programKind": program_kind, "components": components, "dataset": dataset,
            "options": {"maxMetricCalls": self.count * 8, **options},
        }, Evaluator())

    def train(self, training_client, *, algorithm="grpo", teacher=None, collect_options=None, **kwargs):
        from .tinker_sdk import grpo_train, sft_train
        if algorithm == "grpo":
            return grpo_train(training_client, self, self.examples(), metric=None, **kwargs)
        if algorithm == "sft" and teacher is not None:
            rows = self.collect(teacher, **(collect_options or {}))
            return sft_train(training_client, rows, **kwargs)
        raise ValueError("choose grpo, or sft with a teacher policy")


def environment(**options) -> Environment:
    return Environment(**options)

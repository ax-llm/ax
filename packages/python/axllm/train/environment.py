"""Seeded, isolated tasks shared by evaluation, SFT and RL. No engine dependencies."""

from __future__ import annotations

import copy
import math
import time
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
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


@dataclass(frozen=True)
class Verdict:
    checks: Mapping[str, bool]
    reward: float | None = None
    info: Mapping[str, Any] | None = None


def grade(checks: Mapping[str, bool], objectives: Mapping[str, Objective] | None = None,
          *, reward: float | None = None) -> dict:
    """Checks determine success independently of an optional scalar reward."""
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
    score = (0.5 + quality / 2 if passed else 0.0) if reward is None else finite(reward, "reward")
    return {"score": score, "passed": passed,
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


def _training_cases(examples, *, strict=False, curriculum=None):
    """Guard Ax scenarios at optimizer boundaries, leaving arbitrary examples alone."""
    for example in examples:
        if not strict and curriculum is None and set(example) != {"split", "seed", "difficulty"}:
            continue
        case = validate_scenario(example)
        if case["split"] != "train":
            raise ValueError("training requires the train split")
        if curriculum is not None and case["difficulty"] > curriculum.max_difficulty:
            raise ValueError("difficulty exceeds curriculum limit")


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


class _PolicyUsage:
    """Count policy responses at sampling time, including helpers and retried attempts."""

    def __init__(self, policy):
        self.policy = policy
        self.lock = threading.Lock()
        self.calls = self.prompts = self.completions = 0
        self.prompt_tokens = self.completion_tokens = 0

    def __call__(self, observation):
        from . import Completion
        reply = Completion.coerce(self.policy(observation))
        with self.lock:
            self.calls += 1
            if reply.prompt_tokens is not None:
                self.prompts += 1
                self.prompt_tokens += reply.prompt_tokens
            if reply.completion_tokens is not None:
                self.completions += 1
                self.completion_tokens += reply.completion_tokens
        return reply

    def totals(self):
        return {"policy_calls": self.calls,
                "policy_prompt_observations": self.prompts,
                "policy_completion_observations": self.completions,
                "policy_prompt_tokens": self.prompt_tokens if self.calls == self.prompts else None,
                "policy_completion_tokens": self.completion_tokens if self.calls == self.completions else None}


def _stage_tokens(completions, field):
    counts = [getattr(c, field) for c in completions]
    return None if None in counts else sum(counts)


def compare_checkpoints(program, policies: Mapping[str, Callable], examples: Sequence[Mapping],
                        *, concurrency: int = 1, artifacts: Mapping | None = None,
                        metrics: Mapping[str, Callable] | None = None,
                        case_key: Callable[[Mapping], str] | None = None, held_out: bool = False,
                        verify_pairs: bool = False, split: str = "test", **kwargs) -> dict:
    """Fail fast on incomplete pairs. Use distinct test seeds per independent comparison.

    Artifacts are local optimization results or names registered by the remote host.
    Metrics map a name to a function of a Run. Report their means over exactly these pairs.
    For named cases without seeds, supply a unique string case_key and held_out=True.
    With verify_pairs, compare local inputs and references privately, or require the
    same opaque metadata.task_id from the host on every attempt at a case.
    Local environments may explicitly select a different split.
    """
    return _compare_checkpoints(program, policies, examples, concurrency=concurrency, artifacts=artifacts,
                                metrics=metrics, case_key=case_key, held_out=held_out,
                                verify_pairs=verify_pairs, split=split, **kwargs)


def _compare_checkpoints(program, policies, examples, *, concurrency=1, artifacts=None,
                         metrics=None, case_key=None, held_out=False, verify_pairs=False,
                         split="test", report=False, trials=1, diagnostics=False, **kwargs):
    from . import rollout, _is_remote
    from ..agent import _environment_comparison_summary, _environment_trial_rows, _environment_verify_pair

    _count(trials, "trials")

    cases = [copy.deepcopy(dict(ex)) for ex in examples]
    if not cases or not policies:
        raise ValueError("checkpoint comparison requires policies and held-out test scenarios")
    if split != "test" and (not isinstance(program, Environment) or case_key is not None):
        raise ValueError("explicit splits require a local seeded environment")
    if case_key is None:
        keys = [validate_scenario(case)["seed"] for case in cases]
        if any(case["split"] != split for case in cases):
            if split == "test":
                raise ValueError("checkpoint comparison requires held-out test scenarios")
            raise ValueError("checkpoint comparison scenarios must match the requested split")
        if len(set(keys)) != len(keys):
            raise ValueError("use distinct test seeds")
    else:
        if held_out is not True or any("seed" in case or "split" in case for case in cases):
            raise ValueError("case_key requires non-seeded cases and held_out=True")
        keys = [case_key(copy.deepcopy(case)) for case in cases]
        if any(not isinstance(k, str) or not k.strip() for k in keys) or len(set(keys)) != len(keys):
            raise ValueError("case_key must return distinct nonempty strings")
    indexed = list(zip(keys, cases))
    if artifacts and (not (isinstance(program, Environment) or _is_remote(program))
                      or set(artifacts) - set(policies)):
        raise ValueError("artifacts must name policies for an environment or step server")
    candidates = {name: program.with_optimization(artifacts[name]) if artifacts and name in artifacts
                  else program for name in policies}
    results = {}
    report_rows, first = [], None
    identities = {}
    snapshots = {}

    def check_pair(key, identity):
        # Cases have distinct keys and each checkpoint finishes before the next starts.
        if key not in identities:
            identities[key] = identity
        elif identities[key] != identity:
            raise ValueError("task changed between checkpoints")

    def checked_environment(env):
        # Keep private references out of run info, metrics, prompts and exceptions.
        checked = copy.copy(env)

        def generate(world, case):
            inputs, expected = env.generate_task(world, case)
            try:
                _environment_verify_pair(snapshots, case, inputs, expected)
            except RuntimeError as error:
                raise ValueError(str(error)) from None
            return inputs, expected

        checked.generate_task = generate
        return checked

    forward_options = kwargs.pop("forward_options", None)
    entries = list(policies.items())
    for trial in range(1, trials + 1):
        batches = {}
        observations = {}
        for name, policy in (entries if trial % 2 else reversed(entries)):
            usage = _PolicyUsage(policy)
            candidate = candidates[name]
            local = isinstance(candidate, Environment)
            if verify_pairs and local:
                candidate = checked_environment(candidate)

            def evaluate(item):
                key, case = item
                start = time.perf_counter()
                options = forward_options
                if report:
                    options = {**(forward_options or {}), "trial": trial}
                    if diagnostics:
                        options["_ax_environment_diagnostics"] = True
                run = rollout(candidate, copy.deepcopy(case), policy=usage, forward_options=options, **kwargs)
                if run.error is not None:
                    raise RuntimeError(f"checkpoint {name} has an incomplete pair for case {key}")
                if verify_pairs and not local:
                    identity = (run.info.get("metadata") or {}).get("task_id")
                    if not isinstance(identity, str) or not identity.strip():
                        raise ValueError("pair verification requires an opaque metadata.task_id")
                    check_pair(key, identity)
                return run, time.perf_counter() - start

            pairs = _parallel(evaluate, indexed, concurrency)
            runs = [r for r, _ in pairs]
            observations[name] = (pairs, runs, usage)
            batches[name] = [
                {
                    "scenario": dict(case) if report else {"seed": key, "split": split},
                    "checks": run.info.get("checks") or {},
                    "passed": _passed(run),
                    "score": run.score,
                    **({
                        "prediction": run.prediction,
                        "info": run.info,
                        "turns": [turn.record for turn in run.turns],
                        **({"diagnostics": run.info["diagnostics"]}
                           if diagnostics and "diagnostics" in run.info else {}),
                    } if report else {}),
                }
                for key, case, run in zip(keys, cases, runs)
            ]
        names = list(policies)
        if trial == 1:
            first = batches[names[0]]
        try:
            rows = _environment_trial_rows(names, batches, first, trial, verify_pairs and local)
        except RuntimeError as error:
            raise ValueError(str(error)) from None
        if report:
            report_rows.extend(rows)
            continue
        for comparisons in rows:
            name = comparisons["name"]
            pairs, runs, usage = observations[name]
            completions = [t.completion for r in runs for t in r.turns if t.completion is not None]
            results[name] = {
                "passed": comparisons["passed"], "total": len(runs), "paired_cases": comparisons["pairedCases"],
                "pass_rate": comparisons["passRate"], "interval": tuple(comparisons["interval"]),
                "mean_score": math.fsum(r.score / len(runs) for r in runs),
                "wins": comparisons["wins"], "losses": comparisons["losses"], "ties": comparisons["ties"],
                "improvements": comparisons["improvements"], "regressions": comparisons["regressions"],
                "check_changes": comparisons["checkChanges"],
                "prompt_tokens": _stage_tokens(completions, "prompt_tokens"),
                "completion_tokens": _stage_tokens(completions, "completion_tokens"),
                **usage.totals(),
                "mean_latency_ms": 1000 * sum(elapsed for _, elapsed in pairs) / len(runs),
                "metrics": {key: math.fsum(finite(fn(r), key) / len(runs) for r in runs)
                            for key, fn in (metrics or {}).items()},
                "errors": 0, "runs": runs,
            }
    if report:
        return {"rows": report_rows, "summary": _environment_comparison_summary(
            report_rows, split, trials, verify_pairs)}
    return results


class Environment:
    """One fresh world and program per attempt. Only the task input reaches forward()."""

    def __init__(self, *, setup: Callable, generate_task: Callable, program: Callable, verify: Callable,
                 stages: Sequence[str] = ("executor",), reset: Callable | None = None,
                 teardown: Callable | None = None, objectives: Callable | None = None,
                 seed: int = 0, count: int = 8, difficulty: int = 1,
                 counts: Mapping[str, int] | None = None):
        self.setup, self.reset, self.teardown = setup, reset, teardown
        self.generate_task, self.program, self.verify, self.objectives = generate_task, program, verify, objectives
        self.stages = tuple(stages)
        if not self.stages or isinstance(stages, str):
            raise ValueError("specify one or more trained stages")
        self.seed, self.count, self.difficulty = seed, count, difficulty
        self.counts = dict(counts or {})
        if self.counts.keys() - {"train", "validation", "test"}:
            raise ValueError("unknown environment split")

    def examples(self, split="train"):
        return scenarios(split, seed=self.seed, count=self.counts.get(split, self.count), difficulty=self.difficulty)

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
        verdict = checks if isinstance(checks, Verdict) else Verdict(checks)
        return {**(verdict.info or {}), **grade(verdict.checks, objectives, reward=verdict.reward)}

    def run(self, client, example, options):
        with self._world(example) as (world, inputs, expected):
            records = []
            lock = threading.RLock()

            def record(turn):
                with lock:
                    records.append(turn)
                    options["on_turn_record"](turn)

            from . import _is_remote, _remote_rollout

            from ..ai import _EnvironmentMeter

            agent = self.program(world)
            options = dict(options)
            diagnostics = options.pop("_ax_environment_diagnostics", False)
            with _EnvironmentMeter() if diagnostics else nullcontext() as meter:
                if meter is not None:
                    context = options.get("usageContext") or options.get("usage_context") or {}
                    options["usageContext"] = {**context, "runId": meter.run_id}
                if _is_remote(agent):
                    # A foreign host executes the program, the trainer owns the private oracle.
                    if client.support is not None or set(agent.stages) != client.stages:
                        raise ValueError("match the server's stages and configure support on the server")
                    usage = options.get("usageContext") or options.get("usage_context") or {}
                    remote = _remote_rollout(agent, copy.deepcopy(inputs), client.policy,
                                             run_id=usage.get("runId") or usage.get("run_id"))
                    for turn in remote.turns:
                        client.calls.append((turn.identity, turn.trained, turn.completion))
                        record(turn.record)
                    if remote.error is not None:
                        raise RuntimeError("remote environment program failed")
                    prediction = remote.prediction
                else:
                    prediction = agent.forward(client, copy.deepcopy(inputs), {**options, "on_turn_record": record})
                    if not records:
                        raise RuntimeError("environment program finished without a turn record")
            result = self._grade(world, inputs, prediction, expected, records)
            if meter is not None:
                result["diagnostics"] = meter.result(records)
            if _is_remote(agent) and "metadata" in remote.info:
                result["remote_metadata"] = remote.info["metadata"]
            score = result.pop("score")
            return {"prediction": prediction, "score": score, "info": result}

    def evaluate(self, policy, *, split="test", concurrency=1, **kwargs):
        from . import rollout
        return _parallel(lambda case: rollout(self, case, policy=policy, **kwargs),
                         self.examples(split), concurrency)

    def compare(self, policies, *, split="test", **kwargs):
        return compare_checkpoints(self, policies, self.examples(split), split=split, **kwargs)

    def compare_report(self, policies, *, split="test", trials=1, diagnostics=False, **kwargs):
        """Repeat paired runs and return detailed rows and a shareable summary."""
        return _compare_checkpoints(self, policies, self.examples(split), split=split,
                                    trials=trials, diagnostics=diagnostics, report=True, **kwargs)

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
        return {"tested": len(self.examples(split)) * len(probes), "failures": failures}

    def step_server(self, program, *, max_difficulty=None, split="train", artifacts=None, **kwargs):
        """Serve a single split. Use a separate restricted test host for held-out cases."""
        from .remote import StepServer

        limit = self.difficulty if max_difficulty is None else _count(max_difficulty, "max_difficulty")
        if limit < self.difficulty:
            raise ValueError("max_difficulty below starting level")
        cases = self.examples(split)
        seeds = {c["seed"] for c in cases}
        normalize = kwargs.pop("prepare", None)

        def prepare(example):
            example, public = normalize(example) if normalize else (example, {})
            case = validate_scenario(example)
            if (case["seed"] not in seeds or case["difficulty"] > limit
                    or (split != "train" and case["difficulty"] != self.difficulty)):
                raise ValueError("scenario outside served split")
            return case, public

        candidates = {}
        for name, artifact in (artifacts or {}).items():
            program().apply_optimization(copy.deepcopy(artifact))
            candidates[name] = self.with_optimization(artifact).run
        return StepServer(program, run=self.run, stages=self.stages, examples=cases,
                          prepare=prepare, candidates=candidates, **kwargs)

    def with_optimization(self, artifact):
        """Apply an artifact to new programs without changing the baseline."""
        updated = copy.copy(self)
        artifact = copy.deepcopy(artifact)

        def make(world):
            from . import _is_remote
            agent = self.program(world)
            if _is_remote(agent):
                return agent.with_optimization(artifact)
            agent.apply_optimization(copy.deepcopy(artifact))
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
                    if run.error is not None:
                        raise RuntimeError("unscored environment attempt during optimization")
                    prediction = {"completionType": "final",
                                  "output": run.prediction, "error": run.error}
                    rows.append({"input": task, "prediction": prediction, "scalar": run.score,
                                 "scores": {"score": run.score}, "demoEligible": run.info["passed"],
                                 "trace": {"turns": [t.record for t in run.turns],
                                           "checks": run.info.get("checks", {})}})
                total = sum(row["scalar"] for row in rows)
                return {"rows": rows, "avg": total / max(1, len(rows)), "sum": total,
                        "count": len(rows), "phase": opts.get("phase"), "candidateMap": candidate_map}

        return AxGEPA(teacher, seed=self.seed).optimize({
            "programKind": program_kind, "components": components, "dataset": dataset,
            "options": {"maxMetricCalls": len(dataset["train"]) * 8, **options},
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

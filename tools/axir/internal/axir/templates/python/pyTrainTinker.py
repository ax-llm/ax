"""Ax agent runs as Tinker cookbook RL environments.

Needs ``pip install axllm[tinker]``. The cookbook trains on ``Env`` objects
grouped by an ``EnvGroupBuilder``; the policy is sampled through Tinker and the
environment sees text. This module adapts :class:`axllm.train.Episode`:

* :class:`AxMessageEnv` is a cookbook ``MessageEnv``: its observations are the
  prompts of the agent's trained-stage calls, its step answers the parked call.
  The run's metric score arrives on the last step and every earlier step earns
  0, so a trajectory's total is the one score the whole run earned.
* :class:`AxEnv` wraps it in the cookbook's ``EnvFromMessageEnv``, which
  renders messages to tokens with the model's renderer, and stops the run when
  the cookbook ends an episode on its own (a reply cut off at ``max_tokens``,
  a reply the renderer cannot parse, a context overflow). Those end with
  reward 0, the score of a failed run; the cookbook's defaults of -1 and -0.1
  are off a metric's usual 0..1 scale.
* :class:`AxGroupBuilder` is one GRPO group: ``group_size`` runs of one example.
* :class:`AxDataset` batches examples into groups.

The cookbook trains every turn: it starts a new training datum wherever an
observation does not extend the last one, which is how executor turns are
rendered by default.

The stages you do not train need a ``support`` model, since Tinker samples
only the policy; without one the environment refuses to start.
"""

from __future__ import annotations

import asyncio
import math
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping

import chz
from tinker_cookbook import renderers
from tinker_cookbook.renderers import TrainOnWhat, get_text_content
from tinker_cookbook.rl import types
from tinker_cookbook.rl.message_env import EnvFromMessageEnv, MessageEnv, MessageStepResult

from tinker_cookbook.supervised.data import FromConversationFileBuilder
from tinker_cookbook.supervised.types import ChatDatasetBuilderCommonConfig
from tinker_cookbook.tokenizer_utils import get_tokenizer

from . import DEFAULT_STAGES, Episode, Metric, Observation, _is_remote, chat_messages, load, make

__all__ = ["AxDataset", "AxDatasetBuilder", "AxEnv", "AxGroupBuilder", "AxMessageEnv", "sft_dataset_builder"]

class _FinishedEarly(Exception):
    """The run ended before its first trained call, so there is nothing to sample."""


# Each open run holds a worker thread while it waits for the policy.
_threads = ThreadPoolExecutor(max_workers=64, thread_name_prefix="axllm-tinker")


class AxMessageEnv(MessageEnv):
    """One agent run on one example, spoken in messages."""

    def __init__(self, program: Any, example: Mapping[str, Any], *, metric: Metric | None, support: Any,
                 stages: Sequence[str] = DEFAULT_STAGES, features: Mapping[str, Any] | None = None,
                 forward_options: Mapping[str, Any] | None = None, error_score: float = 0.0,
                 timeout: float = 600.0):
        if support is None and not _is_remote(program):
            raise ValueError(
                "Tinker samples only the policy, so the stages you do not train need a support model")
        self.example = dict(example)
        self.episode = Episode(program, example, metric=metric, support=support, stages=stages,
                               features=features, forward_options=forward_options, error_score=error_score,
                               timeout=timeout)
        self.turns = 0

    async def _call(self, fn: Callable[..., Any], *args: Any) -> Any:
        return await asyncio.get_running_loop().run_in_executor(_threads, fn, *args)

    async def initial_observation(self) -> list[renderers.Message]:
        try:
            observation = await self._call(self.episode.reset)
        except BaseException:
            await self.abandon()
            raise
        if observation is None:
            raise _FinishedEarly()
        return self._messages(observation)

    async def step(self, message: renderers.Message) -> MessageStepResult:
        self.turns += 1
        try:
            observation = await self._call(self.episode.step, get_text_content(message))
        except BaseException:
            await self.abandon()
            raise
        if observation is None:
            run = self.episode.run
            assert run is not None
            return MessageStepResult(
                reward=run.score, episode_done=True, next_messages=[],
                metrics={"axllm/score": run.score, "axllm/turns": float(len(run.turns)),
                         "axllm/error": 1.0 if run.error else 0.0},
                logs={"error": run.error or ""},
            )
        return MessageStepResult(reward=0.0, episode_done=False, next_messages=self._messages(observation))

    @staticmethod
    def _messages(observation: Observation) -> list[renderers.Message]:
        return [renderers.Message(role=m["role"], content=m["content"]) for m in chat_messages(observation.messages)]

    async def abandon(self) -> None:
        """Stop the run if it is still going. Safe to call twice."""
        await self._call(self.episode.abandon)


class AxEnv(EnvFromMessageEnv):
    """``EnvFromMessageEnv`` that never leaves a run waiting."""

    message_env: AxMessageEnv

    def __init__(self, renderer: renderers.Renderer, message_env: AxMessageEnv, **kwargs: Any):
        kwargs.setdefault("failed_parse_reward", 0.0)
        kwargs.setdefault("context_overflow_reward", 0.0)
        super().__init__(renderer, message_env, **kwargs)

    async def initial_observation(self) -> Any:
        try:
            result = await super().initial_observation()
        except _FinishedEarly:
            # The run ended (usually failed) before the policy was asked
            # anything. End it the cookbook's way for a rollout with nothing to
            # sample: no training tokens, but its score counts in the group.
            episode = self.message_env.episode
            run = episode.run
            score = run.score if run is not None else float(episode._error_score)
            error = run.error if run is not None else "the run ended before the policy was asked anything"
            return types.InitialObservationOverflow(
                reward=score,
                metrics={"axllm/score": score, "axllm/turns": float(len(run.turns)) if run is not None else 0.0,
                         "axllm/error": 1.0 if error else 0.0,
                         f"{types.STOP_METRIC_PREFIX}{types.StopReason.COMPLETED}": 1.0},
                logs={"error": error or ""})
        if isinstance(result, types.InitialObservationOverflow):
            await self.message_env.abandon()
        return result

    async def step(self, action: types.Action, *, extra: types.ActionExtra | None = None) -> types.StepResult:
        try:
            result = await super().step(action, extra=extra)
        except BaseException:
            await self.message_env.abandon()
            raise
        if result.episode_done:
            # The cookbook may end a run without answering it (cut off, parse
            # failure, overflow); the agent is still waiting on a reply.
            await self.message_env.abandon()
        return result


@dataclass(frozen=True)
class AxGroupBuilder(types.EnvGroupBuilder):
    """``group_size`` runs of one example: one GRPO group."""

    program: Any
    example: Mapping[str, Any]
    metric: Metric | None
    support: Any
    group_size: int
    renderer: renderers.Renderer
    stages: tuple[str, ...] = DEFAULT_STAGES
    features: Mapping[str, Any] | None = None
    forward_options: Mapping[str, Any] | None = None
    error_score: float = 0.0
    max_trajectory_tokens: int | None = None
    tag: str = ""
    _made: list[AxMessageEnv] = field(default_factory=list, compare=False, repr=False)

    async def make_envs(self) -> Sequence[types.Env]:
        envs = []
        for _ in range(self.group_size):
            inner = AxMessageEnv(self.program, self.example, metric=self.metric, support=self.support,
                                 stages=self.stages, features=self.features,
                                 forward_options=self.forward_options, error_score=self.error_score)
            self._made.append(inner)
            envs.append(AxEnv(self.renderer, inner, max_trajectory_tokens=self.max_trajectory_tokens))
        return envs

    async def cleanup(self) -> None:
        for inner in self._made:
            try:
                await inner.abandon()
            except Exception:  # noqa: BLE001 - cleanup must not mask the rollout's own error
                pass

    def logging_tags(self) -> list[str]:
        return ["axllm", self.tag] if self.tag else ["axllm"]


class AxDataset(types.RLDataset):
    """Batches of ``groups_per_batch`` examples, each run ``group_size`` times."""

    def __init__(self, program: Any, examples: Sequence[Mapping[str, Any]], *, metric: Metric | None, support: Any,
                 groups_per_batch: int, group_size: int, renderer: renderers.Renderer, epochs: int = 1,
                 stages: Sequence[str] = DEFAULT_STAGES, features: Mapping[str, Any] | None = None,
                 forward_options: Mapping[str, Any] | None = None, error_score: float = 0.0,
                 max_trajectory_tokens: int | None = None):
        if groups_per_batch <= 0 or group_size <= 0 or epochs <= 0:
            raise ValueError("groups_per_batch, group_size and epochs must be positive")
        if not examples:
            raise ValueError("no examples")
        if hasattr(program, "forward"):
            raise TypeError("AxDataset needs a function that returns a fresh agent: runs happen at once")
        self.program = program
        self.examples = tuple(dict(example) for example in examples)
        self.metric = metric
        self.support = support
        self.groups_per_batch = groups_per_batch
        self.group_size = group_size
        self.renderer = renderer
        self.epochs = epochs
        self.stages = tuple(stages)
        self.features = features
        self.forward_options = forward_options
        self.error_score = error_score
        self.max_trajectory_tokens = max_trajectory_tokens

    def __len__(self) -> int:
        return self.epochs * math.ceil(len(self.examples) / self.groups_per_batch)

    def get_batch(self, index: int) -> Sequence[AxGroupBuilder]:
        if not 0 <= index < len(self):
            raise IndexError(f"batch index {index} outside [0, {len(self)})")
        per_epoch = math.ceil(len(self.examples) / self.groups_per_batch)
        start = (index % per_epoch) * self.groups_per_batch
        return [
            AxGroupBuilder(
                program=self.program, example=example, metric=self.metric, support=self.support,
                group_size=self.group_size, renderer=self.renderer, stages=self.stages,
                features=self.features, forward_options=self.forward_options, error_score=self.error_score,
                max_trajectory_tokens=self.max_trajectory_tokens,
            )
            for example in self.examples[start:start + self.groups_per_batch]
        ]


@chz.chz
class AxDatasetBuilder(types.RLDatasetBuilder):
    """Serializable config for :class:`AxDataset`, for ``tinker_cookbook.rl.train.Config``.

    ``program``, ``metric`` and ``support`` name your agent factory, metric and
    support model (or a function making it), and ``examples`` your training
    examples (or a function returning them), as ``"package.module:name"``.
    ``program`` may instead be the URL of a step server, which has its own
    metric and support model.
    ``test_examples``, when given, become the cookbook's evaluation set.
    """

    program: str
    examples: str
    model_name_for_tokenizer: str
    renderer_name: str
    metric: str | None = None
    support: str | None = None
    groups_per_batch: int = 8
    group_size: int = 8
    epochs: int = 1
    test_examples: str | None = None
    test_group_size: int = 4
    stages: tuple[str, ...] = DEFAULT_STAGES
    max_trajectory_tokens: int | None = None

    async def __call__(self) -> tuple[AxDataset, AxDataset | None]:
        renderer = renderers.get_renderer(self.renderer_name, tokenizer=get_tokenizer(self.model_name_for_tokenizer))
        program, metric, support = load(self.program), load(self.metric), make(self.support)

        def build(examples: Any, group_size: int, epochs: int) -> AxDataset:
            return AxDataset(program, make(examples), metric=metric, support=support,
                             groups_per_batch=self.groups_per_batch, group_size=group_size, renderer=renderer,
                             epochs=epochs, stages=self.stages, max_trajectory_tokens=self.max_trajectory_tokens)

        train = build(self.examples, self.group_size, self.epochs)
        test = build(self.test_examples, self.test_group_size, 1) if self.test_examples else None
        return train, test


def sft_dataset_builder(file_path: str, model_name: str, renderer_name: str, *, max_length: int = 32768,
                        batch_size: int = 32) -> FromConversationFileBuilder:
    """A cookbook SFT dataset from a JSONL file of ``axllm.train.sft_records`` rows.

    Only the last message (the reply) is trained: an executor prompt can hold
    the agent's own few-shot examples as assistant messages, and training on
    every assistant message would teach those.
    """
    return FromConversationFileBuilder(
        file_path=file_path,
        common_config=ChatDatasetBuilderCommonConfig(
            model_name_for_tokenizer=model_name, renderer_name=renderer_name, max_length=max_length,
            batch_size=batch_size, train_on_what=TrainOnWhat.LAST_ASSISTANT_MESSAGE,
        ),
    )

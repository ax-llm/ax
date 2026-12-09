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
  are off a metric's usual 0..1 scale. It also sends each reply's token
  counts (the prompt it was sampled from, the tokens sampled) with the reply.
* :class:`AxGroupBuilder` is one GRPO group: ``group_size`` runs of one example.
* :class:`AxDataset` batches examples into groups.

The cookbook trains every turn: it starts a new training datum wherever an
observation does not extend the last one, which is how executor turns are
rendered by default.

The stages you do not train need a ``support`` model, since Tinker samples
only the policy; without one the environment refuses to start.

The renderer parses a native tool call out of the reply text. The agent is
sent :func:`reply_of`: a call to Ax's output function is the reply itself,
and any other call is passed on as JSON, so the agent refuses what the model
actually did rather than receiving an empty reply.

For an agent on a step server, the open runs per event loop default to the
server's capacity, and a run that loses its episode (410, 503, 504) can be
played again (``retries``).
"""

from __future__ import annotations

import asyncio
import inspect
import json
import math
import threading
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, fields
from typing import Any, Callable, Mapping

import chz
from tinker_cookbook import renderers
from tinker_cookbook.renderers import TrainOnWhat, get_text_content
from tinker_cookbook.rl import types
from tinker_cookbook.rl.message_env import EnvFromMessageEnv, MessageEnv, MessageStepResult
from tinker_cookbook.rl.rollout_strategy import RetryOnFailure, RolloutStrategy

from tinker_cookbook.supervised.data import FromConversationFileBuilder
from tinker_cookbook.supervised.types import ChatDatasetBuilderCommonConfig
from tinker_cookbook.tokenizer_utils import get_tokenizer

from . import DEFAULT_STAGES, Completion, Episode, Metric, Observation, Run, _is_remote, chat_messages, load, make
from . import remote as _remote

__all__ = [
    "AxDataset",
    "AxDatasetBuilder",
    "AxEnv",
    "AxGroupBuilder",
    "AxMessageEnv",
    "EndedAtReset",
    "reply_of",
    "sft_dataset_builder",
]

# A remote run lost its episode: it is gone (410), the server had no free
# slot (503), or the server ended it for taking too long (504).
_LOST = getattr(_remote, "RETRYABLE", (_remote.EpisodeGone, _remote.NoCapacity, _remote.EpisodeTimeout))

# Whether Episode reads stages=None as "the step server's stages".
_STAGES_FROM_SERVER = inspect.signature(Episode).parameters["stages"].default is None


def _stages(program: Any, stages: Sequence[str] | None) -> tuple[str, ...] | None:
    """``stages`` as given; left out, the server's for a remote agent, else the default."""
    if stages is not None:
        return tuple(stages)
    if _STAGES_FROM_SERVER:
        return None
    return tuple(program.stages) if _is_remote(program) else DEFAULT_STAGES


class EndedAtReset(Exception):
    """The run ended before the policy was asked anything: nothing to sample.

    A step server may grade an episode at reset (a task it refuses outright,
    say), and a run can fail before its first trained call. ``run`` is the
    finished run, with its score and info; :class:`AxEnv` turns this into a
    finished episode with that reward and no observation.
    """

    def __init__(self, run: Run | None):
        super().__init__("the run ended before the policy was asked anything")
        self.run = run


_FinishedEarly = EndedAtReset


# Each open run holds a worker thread while it waits for the policy. The pool
# grows to fit when the open runs are capped above this.
_DEFAULT_THREADS = 64
_pools_lock = threading.Lock()
_pools: dict[int, ThreadPoolExecutor] = {}


def _pool(size: int) -> ThreadPoolExecutor:
    size = max(_DEFAULT_THREADS, size)
    with _pools_lock:
        pool = _pools.get(size)
        if pool is None:
            pool = _pools[size] = ThreadPoolExecutor(max_workers=size, thread_name_prefix="axllm-tinker")
        return pool


_slots_lock = threading.Lock()
_slots: dict[tuple[int, Any, int], asyncio.Semaphore] = {}


def _slots_for(program: Any, size: int) -> asyncio.Semaphore:
    """The open-run slots of ``program`` on the running event loop."""
    key = (id(asyncio.get_running_loop()), program.url if _is_remote(program) else id(program), size)
    with _slots_lock:
        slots = _slots.get(key)
        if slots is None:
            slots = _slots[key] = asyncio.Semaphore(size)
        return slots


def _capacity(program: Any) -> int:
    """A step server's episode capacity (0: no cap); 0 for an in-process agent."""
    if not _is_remote(program):
        return 0
    capacity = getattr(program, "capacity", None)
    if capacity is None:
        capacity = program.info().get("capacity")
    return max(0, int(capacity or 0))


# The output function Ax offers in function mode, and its older name.
_OUTPUT_FUNCTIONS = frozenset({"__axOutput", "__finalResult"})


def _call_parts(call: Any) -> tuple[str, Any]:
    function = call.get("function") if isinstance(call, Mapping) else getattr(call, "function", None)
    if isinstance(function, Mapping):
        return str(function.get("name") or ""), function.get("arguments")
    return str(getattr(function, "name", "") or ""), getattr(function, "arguments", None)


def _call_reply(name: str, arguments: Any) -> str:
    if name in _OUTPUT_FUNCTIONS:
        return arguments.strip() if isinstance(arguments, str) else json.dumps(arguments)
    if isinstance(arguments, str):
        try:
            arguments = json.loads(arguments)
        except ValueError:
            pass
    return json.dumps({"name": name, "arguments": arguments})


def reply_of(message: Mapping[str, Any]) -> str:
    """The reply Ax reads from a message the renderer parsed: the default ``reply_of``.

    That is the message's text without its thinking, unless the model answered
    with a native tool call, which the renderer moves out of the text. A call
    to Ax's output function (``__axOutput``) carries the reply as its
    arguments, so the arguments alone are the reply. Any other call is added to
    the text as ``{"name": ..., "arguments": ...}``, so Ax refuses what the
    model actually did rather than an empty reply.
    """
    text = get_text_content(message)  # type: ignore[arg-type]
    calls = [_call_parts(call) for call in (message.get("tool_calls") or [])]
    for name, arguments in calls:
        if name in _OUTPUT_FUNCTIONS:
            return _call_reply(name, arguments)
    if not calls:
        return text
    return "\n".join(([text] if text.strip() else []) + [_call_reply(name, arguments) for name, arguments in calls])


_default_reply_of = reply_of


class AxMessageEnv(MessageEnv):
    """One agent run on one example, spoken in messages.

    ``max_turns`` caps the policy's replies; a run that reaches it is stopped
    and scores ``error_score``. ``retries`` is how often a start that loses its
    remote episode (410, 503, 504) is tried again, after ``retry_backoff``
    seconds, doubling each time. A run lost after its first reply cannot be
    started again here, since the cookbook already holds its tokens;
    :class:`AxGroupBuilder` plays it again instead. ``concurrency`` caps the
    open runs of one program per event loop; by default it is a step server's
    capacity, and no cap for an in-process agent. ``reply_of(message)`` is what
    the agent is sent for a reply (default :func:`reply_of`); a subclass can
    override the method instead.
    """

    def __init__(self, program: Any, example: Mapping[str, Any], *, metric: Metric | None, support: Any,
                 stages: Sequence[str] | None = None, features: Mapping[str, Any] | None = None,
                 forward_options: Mapping[str, Any] | None = None, error_score: float = 0.0,
                 timeout: float = 600.0, max_turns: int | None = None, retries: int = 0,
                 retry_backoff: float = 1.0, concurrency: int | None = None,
                 reply_of: Callable[[renderers.Message], str] | None = None):
        if support is None and not _is_remote(program):
            raise ValueError(
                "Tinker samples only the policy, so the stages you do not train need a support model")
        if max_turns is not None and max_turns < 1:
            raise ValueError(f"max_turns must be at least 1, got {max_turns}")
        self.program = program
        self.example = dict(example)
        self._settings: dict[str, Any] = dict(
            metric=metric, support=support, stages=_stages(program, stages), features=features, forward_options=forward_options,
            error_score=error_score, timeout=timeout)
        self.episode = self._new_episode()
        self.error_score = float(error_score)
        self.max_turns = max_turns
        self.retries = max(0, int(retries))
        self.retry_backoff = float(retry_backoff)
        self.concurrency = concurrency
        self._reply_of = reply_of
        self.turns = 0
        self.attempts = 0
        # The token counts of the reply about to be sent; AxEnv sets them.
        self.prompt_tokens = 0
        self.completion_tokens = 0
        self._threads = _pool(concurrency or 0)
        self._held: asyncio.Semaphore | None = None

    def _new_episode(self) -> Episode:
        return Episode(self.program, self.example, **self._settings)

    def reply_of(self, message: renderers.Message) -> str:
        """What the agent is sent for ``message``."""
        return (self._reply_of or _default_reply_of)(message)

    async def _call(self, fn: Callable[..., Any], *args: Any) -> Any:
        return await asyncio.get_running_loop().run_in_executor(self._threads, fn, *args)

    async def _acquire(self) -> None:
        size = self.concurrency
        if size is None:
            size = await self._call(_capacity, self.program)
            self._threads = _pool(size)
        if size > 0:
            slots = _slots_for(self.program, size)
            await slots.acquire()
            self._held = slots

    def _release(self) -> None:
        held, self._held = self._held, None
        if held is not None:
            held.release()

    async def _reset(self) -> Observation | None:
        for attempt in range(self.retries + 1):
            self.attempts = attempt + 1
            if attempt:
                await asyncio.sleep(min(self.retry_backoff * 2 ** (attempt - 1), 30.0))
                self.episode = self._new_episode()
            try:
                return await self._call(self.episode.reset)
            except _LOST:
                if attempt == self.retries:
                    raise
        raise AssertionError("unreachable")

    async def initial_observation(self) -> list[renderers.Message]:
        await self._acquire()
        try:
            observation = await self._reset()
        except BaseException:
            await self.abandon()
            raise
        if observation is None:
            self._release()
            raise EndedAtReset(self.episode.run)
        return self._messages(observation)

    async def step(self, message: renderers.Message) -> MessageStepResult:
        self.turns += 1
        completion = Completion(self.reply_of(message), prompt_tokens=self.prompt_tokens,
                                completion_tokens=self.completion_tokens)
        try:
            observation = await self._call(self.episode.step, completion)
        except BaseException:
            await self.abandon()
            raise
        if observation is None:
            self._release()
            run = self.episode.run
            assert run is not None
            return MessageStepResult(
                reward=run.score, episode_done=True, next_messages=[],
                metrics={"axllm/score": run.score, "axllm/turns": float(len(run.turns)),
                         "axllm/error": 1.0 if run.error else 0.0},
                logs={"error": run.error or ""},
            )
        if self.max_turns is not None and self.turns >= self.max_turns:
            await self.abandon()
            return MessageStepResult(
                reward=self.error_score, episode_done=True, next_messages=[],
                metrics={"axllm/score": self.error_score, "axllm/turns": float(self.turns),
                         "axllm/error": 1.0, "axllm/turn_cap": 1.0,
                         f"{types.STOP_METRIC_PREFIX}{types.StopReason.MAX_TURNS}": 1.0},
                logs={"error": f"stopped after {self.turns} replies (max_turns)"},
            )
        return MessageStepResult(reward=0.0, episode_done=False, next_messages=self._messages(observation))

    @staticmethod
    def _messages(observation: Observation) -> list[renderers.Message]:
        return [renderers.Message(role=m["role"], content=m["content"]) for m in chat_messages(observation.messages)]

    async def abandon(self) -> None:
        """Stop the run if it is still going. Safe to call twice."""
        try:
            await self._call(self.episode.abandon)
        finally:
            self._release()


class AxEnv(EnvFromMessageEnv):
    """``EnvFromMessageEnv`` that never leaves a run waiting, and sends token counts."""

    message_env: AxMessageEnv

    def __init__(self, renderer: renderers.Renderer, message_env: AxMessageEnv, **kwargs: Any):
        kwargs.setdefault("failed_parse_reward", 0.0)
        kwargs.setdefault("context_overflow_reward", 0.0)
        super().__init__(renderer, message_env, **kwargs)
        # The length of the prompt the next reply is sampled from.
        self._observation_tokens = 0

    async def initial_observation(self) -> Any:
        try:
            result = await super().initial_observation()
        except EndedAtReset as ended:
            # The run ended before the policy was asked anything: a step
            # server graded it at reset, or it failed first. End it the
            # cookbook's way for a rollout with nothing to sample: no training
            # tokens, but its score counts in the group and in evaluation.
            run = ended.run
            score = run.score if run is not None else self.message_env.error_score
            error = run.error if run is not None else "the run ended before the policy was asked anything"
            metrics = {"axllm/score": score, "axllm/turns": float(len(run.turns)) if run is not None else 0.0,
                       "axllm/error": 1.0 if error else 0.0, "axllm/ended_at_reset": 1.0,
                       f"{types.STOP_METRIC_PREFIX}{types.StopReason.COMPLETED}": 1.0}
            for key, value in (getattr(run, "info", None) or {}).items():
                if isinstance(value, (bool, int, float)):
                    metrics[f"axllm/info/{key}"] = float(value)
            return types.InitialObservationOverflow(reward=score, metrics=metrics, logs={"error": error or ""})
        if isinstance(result, types.InitialObservationOverflow):
            await self.message_env.abandon()
        else:
            self._observation_tokens = result[0].length
        return result

    async def step(self, action: types.Action, *, extra: types.ActionExtra | None = None) -> types.StepResult:
        self.message_env.prompt_tokens = self._observation_tokens
        self.message_env.completion_tokens = len(action)
        try:
            result = await super().step(action, extra=extra)
        except BaseException:
            await self.message_env.abandon()
            raise
        if result.episode_done:
            # The cookbook may end a run without answering it (cut off, parse
            # failure, overflow); the agent is still waiting on a reply.
            await self.message_env.abandon()
        else:
            self._observation_tokens = result.next_observation.length
        return result


@dataclass(frozen=True)
class AxGroupBuilder(types.EnvGroupBuilder):
    """``group_size`` runs of one example: one GRPO group.

    With ``retries``, the group's rollout strategy is the cookbook's
    ``RetryOnFailure``, which plays a failed run again in a fresh environment,
    up to ``retries`` times per run of the group. ``tag_fields`` names example
    fields whose values become logging tags (the cookbook reports metrics per
    tag). ``message_env_cls`` and ``env_factory`` make each run's message
    environment and environment, for subclasses of :class:`AxMessageEnv` and
    :class:`AxEnv`; extend :meth:`message_env_options` to pass them more.
    """

    program: Any
    example: Mapping[str, Any]
    metric: Metric | None
    support: Any
    group_size: int
    renderer: renderers.Renderer
    stages: tuple[str, ...] | None = None
    features: Mapping[str, Any] | None = None
    forward_options: Mapping[str, Any] | None = None
    error_score: float = 0.0
    max_trajectory_tokens: int | None = None
    tag: str = ""
    tag_fields: tuple[str, ...] = ()
    max_turns: int | None = None
    retries: int = 0
    retry_backoff: float = 1.0
    concurrency: int | None = None
    timeout: float = 600.0
    reply_of: Callable[[renderers.Message], str] | None = None
    message_env_cls: type[AxMessageEnv] = AxMessageEnv
    env_factory: Callable[..., types.Env] = AxEnv
    _made: list[AxMessageEnv] = field(default_factory=list, compare=False, repr=False)

    def message_env_options(self) -> dict[str, Any]:
        """Keyword arguments for ``message_env_cls`` besides the program and example."""
        return dict(metric=self.metric, support=self.support, stages=self.stages, features=self.features,
                    forward_options=self.forward_options, error_score=self.error_score, timeout=self.timeout,
                    max_turns=self.max_turns, retries=self.retries, retry_backoff=self.retry_backoff,
                    concurrency=self.concurrency, reply_of=self.reply_of)

    async def make_envs(self) -> Sequence[types.Env]:
        envs = []
        for _ in range(self.group_size):
            inner = self.message_env_cls(self.program, self.example, **self.message_env_options())
            self._made.append(inner)
            envs.append(self.env_factory(self.renderer, inner, max_trajectory_tokens=self.max_trajectory_tokens))
        return envs

    def rollout_strategy(self) -> RolloutStrategy | None:
        if self.retries > 0:
            return RetryOnFailure(max_retries=self.retries * self.group_size)
        return None

    async def cleanup(self) -> None:
        for inner in self._made:
            try:
                await inner.abandon()
            except Exception:  # noqa: BLE001 - cleanup must not mask the rollout's own error
                pass

    def logging_tags(self) -> list[str]:
        tags = ["axllm"] + ([self.tag] if self.tag else [])
        for name in self.tag_fields:
            value = self.example.get(name)
            if value is not None and str(value) and str(value) not in tags:
                tags.append(str(value))
        return tags


class AxDataset(types.RLDataset):
    """Batches of ``groups_per_batch`` examples, each run ``group_size`` times.

    Every other keyword (``stages``, ``max_turns``, ``retries``, ``tag_fields``
    and the rest) is a field of ``group_builder_cls``, which makes each group
    (default :class:`AxGroupBuilder`).
    """

    def __init__(self, program: Any, examples: Sequence[Mapping[str, Any]], *, metric: Metric | None, support: Any,
                 groups_per_batch: int, group_size: int, renderer: renderers.Renderer, epochs: int = 1,
                 group_builder_cls: type[AxGroupBuilder] = AxGroupBuilder, **options: Any):
        if groups_per_batch <= 0 or group_size <= 0 or epochs <= 0:
            raise ValueError("groups_per_batch, group_size and epochs must be positive")
        if not examples:
            raise ValueError("no examples")
        if hasattr(program, "forward"):
            raise TypeError("AxDataset needs a function that returns a fresh agent: runs happen at once")
        known = {f.name for f in fields(group_builder_cls) if f.init and not f.name.startswith("_")}
        unknown = sorted(set(options) - known)
        if unknown:
            raise TypeError(f"{group_builder_cls.__name__} has no field {', '.join(unknown)}")
        for name in ("stages", "tag_fields"):
            if options.get(name) is not None:
                options[name] = tuple(options[name])
        self.program = program
        self.examples = tuple(dict(example) for example in examples)
        self.metric = metric
        self.support = support
        self.groups_per_batch = groups_per_batch
        self.group_size = group_size
        self.renderer = renderer
        self.epochs = epochs
        self.group_builder_cls = group_builder_cls
        self.options = options
        self.stages = options.get("stages")

    def __len__(self) -> int:
        return self.epochs * math.ceil(len(self.examples) / self.groups_per_batch)

    def get_batch(self, index: int) -> Sequence[AxGroupBuilder]:
        if not 0 <= index < len(self):
            raise IndexError(f"batch index {index} outside [0, {len(self)})")
        per_epoch = math.ceil(len(self.examples) / self.groups_per_batch)
        start = (index % per_epoch) * self.groups_per_batch
        return [
            self.group_builder_cls(
                program=self.program, example=example, metric=self.metric, support=self.support,
                group_size=self.group_size, renderer=self.renderer, **self.options,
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
    ``reply_of``, ``group_builder``, ``message_env_cls`` and ``env_factory``
    name your own reply function, group builder, message environment and
    environment classes the same way.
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
    stages: tuple[str, ...] | None = None
    max_trajectory_tokens: int | None = None
    max_turns: int | None = None
    retries: int = 0
    retry_backoff: float = 1.0
    concurrency: int | None = None
    tag_fields: tuple[str, ...] = ()
    reply_of: str | None = None
    group_builder: str | None = None
    message_env_cls: str | None = None
    env_factory: str | None = None

    async def __call__(self) -> tuple[AxDataset, AxDataset | None]:
        renderer = renderers.get_renderer(self.renderer_name, tokenizer=get_tokenizer(self.model_name_for_tokenizer))
        program, metric, support = load(self.program), load(self.metric), make(self.support)
        options: dict[str, Any] = dict(
            stages=self.stages, max_trajectory_tokens=self.max_trajectory_tokens, max_turns=self.max_turns,
            retries=self.retries, retry_backoff=self.retry_backoff, concurrency=self.concurrency,
            tag_fields=self.tag_fields)
        if self.reply_of:
            options["reply_of"] = load(self.reply_of)
        if self.message_env_cls:
            options["message_env_cls"] = load(self.message_env_cls)
        if self.env_factory:
            options["env_factory"] = load(self.env_factory)
        group_builder_cls = load(self.group_builder) if self.group_builder else AxGroupBuilder

        def build(examples: Any, group_size: int, epochs: int) -> AxDataset:
            return AxDataset(program, make(examples), metric=metric, support=support,
                             groups_per_batch=self.groups_per_batch, group_size=group_size, renderer=renderer,
                             epochs=epochs, group_builder_cls=group_builder_cls, **options)

        train = build(self.examples, self.group_size, self.epochs)
        test = build(self.test_examples, self.test_group_size, 1) if self.test_examples else None
        return train, test


def _count_records(file_path: str) -> int:
    import blobfile

    with blobfile.BlobFile(file_path, "r", streaming=False) as handle:
        return sum(1 for line in handle if line.strip())


def sft_dataset_builder(file_path: str, model_name: str, renderer_name: str, *, max_length: int = 32768,
                        batch_size: int = 32) -> FromConversationFileBuilder:
    """A cookbook SFT dataset from a JSONL file of ``axllm.train.sft_records`` rows.

    Only the last message (the reply) is trained: an executor prompt can hold
    the agent's own few-shot examples as assistant messages, and training on
    every assistant message would teach those.

    The cookbook trains whole batches and drops a partial one, so a file with
    fewer records than ``batch_size`` would train nothing; it is refused.
    """
    if batch_size < 1:
        raise ValueError(f"batch_size must be at least 1, got {batch_size}")
    records = _count_records(file_path)
    if records < batch_size:
        raise ValueError(
            f"{file_path} has {records} records, fewer than batch_size={batch_size}, and the cookbook drops a "
            "partial batch, so nothing would be trained; lower batch_size or collect more records")
    return FromConversationFileBuilder(
        file_path=file_path,
        common_config=ChatDatasetBuilderCommonConfig(
            model_name_for_tokenizer=model_name, renderer_name=renderer_name, max_length=max_length,
            batch_size=batch_size, train_on_what=TrainOnWhat.LAST_ASSISTANT_MESSAGE,
        ),
    )

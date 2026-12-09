"""Train a model for an Ax agent with the examples and metric you already have.

An agent run is several model calls: a distiller, executor turns and a
responder. This module runs an agent on your examples with the model being
trained answering the stages you train and, optionally, a fixed ``support``
model answering the rest. It keeps every call as a turn (the exact prompt,
the reply, whether Ax accepted it, the correction it sent back, and what the
executed code returned, from ``on_turn_record``), scores each run with your
metric, and turns the runs into training data:

* :func:`rollout_groups` -- GRPO groups: ``n`` runs of each example.
* :func:`sft_records` -- chat-format supervised fine-tuning rows from passing
  runs, the target being the reply exactly as Ax accepted it.
* :func:`training_sequence` -- the one token sequence a run supports, for
  engines that train one sequence per attempt (TRL's GRPOTrainer, verl).
* :class:`Episode` -- a run driven one model call at a time, for engines that
  step an environment (verl's agent loop, Tinker).

Nothing here imports a training engine; the adapters for TRL, verl and Tinker
are in ``axllm.train.trl``, ``axllm.train.verl`` and ``axllm.train.tinker``
and need ``pip install axllm[trl]`` (or ``[verl]``, ``[tinker]``).

The metric has the signature the optimizers use: it gets
``{"prediction": ..., "example": ...}`` and returns a number.
"""

from __future__ import annotations

import copy
import importlib
import inspect
import queue
import threading
import warnings
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Mapping, Sequence

from ..ai import AxBaseAI, AxUnsupportedCapabilityError

__all__ = [
    "Completion",
    "Episode",
    "EpisodeAbandoned",
    "Group",
    "Observation",
    "PolicyAI",
    "Run",
    "TrainingSequence",
    "Turn",
    "chat_messages",
    "group_advantages",
    "load",
    "make",
    "lockstep_rollouts",
    "rollout",
    "rollout_groups",
    "sft_records",
    "training_sequence",
]

DEFAULT_STAGES = ("executor",)


@dataclass
class Observation:
    """One model call the agent is asking the policy for.

    ``messages`` is the exact prompt; ``functions`` and ``response_format``
    are what the request sent, if anything. ``identity`` is the call's stage
    identity (``agentId``, ``stage``, ``componentId``, ``turn``, ``runId``).
    """

    identity: dict[str, Any]
    messages: list[dict[str, Any]]
    functions: Any = None
    response_format: Any = None

    @property
    def stage(self) -> str:
        return str(self.identity.get("stage", ""))

    @property
    def turn(self) -> int:
        return int(self.identity.get("turn", 0))


@dataclass
class Completion:
    """What a policy returns for one observation.

    Only ``text`` and ``finish_reason`` reach the agent. ``finish_reason`` is
    ``"stop"``, or ``"length"`` when the engine cut the completion off at its
    token limit: the agent then treats the reply as cut off and asks again,
    instead of correcting it as a malformed reply. The token fields are for the
    trainer: an engine that sampled the completion has the exact prompt and
    completion ids and their log-probabilities, and keeping them with the turn
    means nothing downstream tokenizes the text again and hopes it comes out
    the same.
    """

    text: str
    prompt_ids: list[int] | None = None
    completion_ids: list[int] | None = None
    logprobs: list[float] | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    extra: dict[str, Any] = field(default_factory=dict)
    finish_reason: str = "stop"

    @staticmethod
    def coerce(value: "Completion | str") -> "Completion":
        if isinstance(value, Completion):
            return value
        if isinstance(value, str):
            return Completion(value)
        raise TypeError(f"a policy returns a Completion or a str, not {type(value).__name__}")


Policy = Callable[[Observation], "Completion | str"]
BatchPolicy = Callable[[list[Observation]], "list[Completion | str]"]
Metric = Callable[[dict[str, Any]], float]


@dataclass
class Turn:
    """One model call in a run: its turn record, plus the policy's tokens.

    ``record`` is what ``on_turn_record`` gave: ``identity``, ``messages``,
    ``reply``, ``accepted``, ``correction``, ``execution`` and the rest.
    ``trained`` says whether the call's stage is one being trained; only those
    calls were answered by the policy when a support model was given.
    """

    index: int
    record: dict[str, Any]
    trained: bool
    completion: Completion | None = None

    @property
    def identity(self) -> dict[str, Any]:
        return self.record.get("identity") or {}

    @property
    def stage(self) -> str:
        return str(self.identity.get("stage", ""))

    @property
    def messages(self) -> list[dict[str, Any]]:
        return self.record.get("messages") or []

    @property
    def reply(self) -> str:
        return str(self.record.get("reply", ""))

    @property
    def accepted(self) -> bool:
        return bool(self.record.get("accepted", False))

    @property
    def correction(self) -> str | None:
        return self.record.get("correction")

    @property
    def execution(self) -> dict[str, Any] | None:
        return self.record.get("execution")

    @property
    def prompt_ids(self) -> list[int] | None:
        return self.completion.prompt_ids if self.completion else None

    @property
    def completion_ids(self) -> list[int] | None:
        return self.completion.completion_ids if self.completion else None

    @property
    def logprobs(self) -> list[float] | None:
        return self.completion.logprobs if self.completion else None


@dataclass
class Run:
    """One agent run on one example: every call it made and its score.

    One score covers every turn. The metric scores the finished run, so a
    trainer gives every turn it trains on the same return, which is what
    group-relative methods do anyway. ``error`` is set when the agent's run
    failed; the run then scores ``error_score`` (0.0 unless you said
    otherwise) and its turns up to the failure are kept.
    """

    example: dict[str, Any]
    prediction: Any
    score: float
    turns: list[Turn]
    error: str | None = None

    @property
    def trained_turns(self) -> list[Turn]:
        return [turn for turn in self.turns if turn.trained]


@dataclass
class Group:
    """``n`` runs of one example: the unit GRPO compares."""

    example: dict[str, Any]
    runs: list[Run]

    @property
    def scores(self) -> list[float]:
        return [run.score for run in self.runs]

    @property
    def advantages(self) -> list[float]:
        return group_advantages(self.runs)


def load(reference: Any) -> Any:
    """``"package.module:name"`` as the object it names; anything else as itself.

    An ``http://`` or ``https://`` URL names a step server, as a
    :class:`axllm.train.remote.RemoteAgent`.

    Engines that build the agent loop or dataset from a config file (verl,
    Tinker) name your agent factory, metric and support model this way.
    """
    if not isinstance(reference, str):
        return reference
    if reference.startswith(("http://", "https://")):
        from .remote import RemoteAgent

        return RemoteAgent(reference)
    module, _, name = reference.partition(":")
    if not name:
        raise ValueError(f"{reference!r} is not 'package.module:name'")
    value: Any = importlib.import_module(module)
    for part in name.split("."):
        value = getattr(value, part)
    return value


def make(reference: Any) -> Any:
    """What ``load(reference)`` names, built when it names a class or a function.

    Lets a config name either a ready object or a factory for one, as in
    ``support: my_project.training:make_support``.
    """
    value = load(reference)
    if inspect.isclass(value) or inspect.isfunction(value) or inspect.ismethod(value):
        return value()
    return value


class EpisodeAbandoned(RuntimeError):
    """The episode was abandoned while the agent waited for a completion."""


class PolicyAI(AxBaseAI):
    """An AI client that answers trained stages with a policy.

    Each agent model call carries its stage identity. Calls from a stage in
    ``stages`` go to ``policy``; the rest go to ``support`` when one is given,
    and to the policy otherwise (recorded as not trained). Calls without a
    stage identity (checkpoint summaries, ``llmQuery`` and other helper calls)
    are not part of a pipeline stage and go to ``support`` too, or the policy.

    ``features`` are the client features Ax renders prompts for. Keep them the
    same between collecting data and training on it, or the prompts differ.
    """

    def __init__(
        self,
        policy: Policy,
        *,
        support: Any = None,
        stages: Iterable[str] = DEFAULT_STAGES,
        features: Mapping[str, Any] | None = None,
        name: str = "axllm-train-policy",
        model: str = "policy",
    ):
        if features is None:
            features = {"functions": False, "streaming": False}
        super().__init__(name=name, model=model, embed_model="policy-embed", features=dict(features), options={})
        self.policy = policy
        self.support = support
        self.stages = frozenset(stages)
        # Every call answered, in order: (identity, trained, completion or None).
        self.calls: list[tuple[dict[str, Any], bool, Completion | None]] = []
        self._lock = threading.Lock()

    def _embed(self, request: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
        raise AxUnsupportedCapabilityError("a training policy does not embed")

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        raise AxUnsupportedCapabilityError("a training policy does not transcribe")

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        raise AxUnsupportedCapabilityError("a training policy does not speak")

    def _chat(self, request: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
        options = options or {}
        identity = options.get("stageIdentity") or options.get("stage_identity") or {}
        stage = str(identity.get("stage", "")) if identity else ""
        trained = stage in self.stages
        if not trained and self.support is not None:
            response = self.support.chat(request, {k: v for k, v in options.items() if k != "runtime_hooks"})
            with self._lock:
                self.calls.append((copy.deepcopy(identity), False, None))
            return response
        observation = Observation(
            identity=copy.deepcopy(identity),
            messages=copy.deepcopy(request.get("chat_prompt") or request.get("chatPrompt") or []),
            functions=copy.deepcopy(request.get("functions")),
            response_format=copy.deepcopy(request.get("response_format") or request.get("responseFormat")),
        )
        completion = Completion.coerce(self.policy(observation))
        with self._lock:
            self.calls.append((copy.deepcopy(identity), trained, completion))
        usage = None
        if completion.prompt_tokens or completion.completion_tokens:
            usage = {"tokens": {
                "promptTokens": completion.prompt_tokens,
                "completionTokens": completion.completion_tokens,
                "totalTokens": completion.prompt_tokens + completion.completion_tokens,
            }}
        return {
            "results": [{"index": 0, "content": completion.text, "finish_reason": completion.finish_reason}],
            "model_usage": usage,
        }


def _input_values(program: Any, example: Mapping[str, Any]) -> dict[str, Any]:
    """The example restricted to the program's input fields."""
    signature = getattr(program, "signature", None)
    fields = None
    if isinstance(signature, Mapping):
        fields = signature.get("input_fields") or signature.get("inputFields")
    elif signature is not None and hasattr(signature, "get_input_fields"):
        fields = signature.get_input_fields()
    if not fields:
        return dict(example)
    names = [field.get("name") if isinstance(field, Mapping) else getattr(field, "name", None) for field in fields]
    return {name: example[name] for name in names if name and name in example}


def _join_turns(records: list[dict[str, Any]], client: PolicyAI) -> list[Turn]:
    """Pair each turn record with the call that produced it, in order.

    Only calls from a pipeline stage have a record. Helper calls without a
    stage identity (``llmQuery``, checkpoint summaries) have none and are not
    turns, whoever answered them.
    """
    calls = [call for call in client.calls if call[0].get("stage")]
    if len(calls) != len(records):
        raise RuntimeError(
            f"the run made {len(calls)} stage model calls but recorded {len(records)} turns; "
            "every stage call through the policy client should have one record")
    turns = []
    for index, (record, (identity, trained, completion)) in enumerate(zip(records, calls)):
        if (record.get("identity") or {}) != identity:
            raise RuntimeError(
                f"turn {index} was recorded for {record.get('identity')} but the call was made for {identity}")
        turns.append(Turn(index=index, record=record, trained=trained, completion=completion))
    return turns


def rollout(
    program: Any,
    example: Mapping[str, Any],
    *,
    policy: Policy,
    metric: Metric | None = None,
    support: Any = None,
    stages: Iterable[str] = DEFAULT_STAGES,
    features: Mapping[str, Any] | None = None,
    forward_options: Mapping[str, Any] | None = None,
    error_score: float = 0.0,
) -> Run:
    """Run ``program`` once on ``example`` and score it.

    ``program`` is an agent, or a function that returns a fresh agent. An
    error the policy or the metric raises ends the rollout with that error; an
    error in the agent's own run is kept on the run, which scores
    ``error_score``.

    ``program`` can also be an :class:`axllm.train.remote.RemoteAgent`: the
    run then happens on its step server, which has the metric and support
    model, so leave those out.
    """
    if _is_remote(program):
        _check_remote(program, metric=metric, support=support, stages=stages, features=features,
                      forward_options=forward_options, error_score=error_score)
        return _remote_rollout(program, example, policy)
    if metric is None:
        raise TypeError("rollout needs a metric")
    agent = _agent_of(program)
    failures: list[BaseException] = []

    def guarded(observation: Observation) -> Completion | str:
        try:
            return policy(observation)
        except BaseException as error:  # the trainer's own failure, raised after the run
            failures.append(error)
            raise

    client = PolicyAI(guarded, support=support, stages=stages, features=features)
    records: list[dict[str, Any]] = []
    options = dict(forward_options or {})
    options["on_turn_record"] = records.append
    prediction = None
    error = None
    try:
        prediction = agent.forward(client, _input_values(agent, example), options)
    except BaseException as exc:
        if failures:
            raise failures[0]
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        error = f"{type(exc).__name__}: {exc}"
    turns = _join_turns(records, client)
    if error is not None:
        return Run(example=dict(example), prediction=None, score=float(error_score), turns=turns, error=error)
    score = float(metric({"prediction": prediction, "example": dict(example)}))
    return Run(example=dict(example), prediction=prediction, score=score, turns=turns)


def _is_remote(program: Any) -> bool:
    from .remote import RemoteAgent

    return isinstance(program, RemoteAgent)


def _check_remote(program: Any, *, metric: Any, support: Any, stages: Iterable[str], features: Any,
                  forward_options: Any, error_score: float) -> None:
    """Refuse settings that belong to the step server, so none is silently ignored."""
    if metric is not None or support is not None:
        raise ValueError("a remote agent is scored and supported by its step server; leave out metric and support")
    if features is not None or forward_options is not None or error_score != 0.0:
        raise ValueError("features, forward_options and error_score are set on the step server for a remote agent")
    if set(stages) != set(program.stages):
        raise ValueError(f"the step server trains {sorted(program.stages)}, not {sorted(set(stages))}")


def _remote_rollout(program: Any, example: Mapping[str, Any], policy: Policy) -> Run:
    from .remote import RemoteEpisode

    episode = RemoteEpisode(program, example)
    try:
        observation = episode.reset()
        while observation is not None:
            observation = episode.step(policy(observation))
    except BaseException:
        episode.abandon()
        raise
    assert episode.run is not None
    return episode.run


def _agent_of(program: Any) -> Any:
    if hasattr(program, "forward"):
        return program
    if callable(program):
        return program()
    raise TypeError("program is an agent or a function returning one")


def rollout_groups(
    program: Any,
    examples: Sequence[Mapping[str, Any]],
    *,
    policy: Policy,
    metric: Metric | None = None,
    n: int = 8,
    support: Any = None,
    stages: Iterable[str] = DEFAULT_STAGES,
    features: Mapping[str, Any] | None = None,
    forward_options: Mapping[str, Any] | None = None,
    error_score: float = 0.0,
) -> list[Group]:
    """One group of ``n`` runs per example, each run scored by ``metric``.

    GRPO compares the runs in a group, so a group whose runs all score the
    same teaches nothing. The commonest cause is a policy sampling greedily
    (temperature 0); a warning says how many groups came back flat.
    """
    if n < 1:
        raise ValueError(f"a group needs at least one run, got {n}")
    temperature = getattr(policy, "temperature", None)
    if n > 1 and temperature is not None and float(temperature) == 0.0:
        warnings.warn(
            "the policy samples at temperature 0, so every run in a group is likely the same "
            "and GRPO learns nothing from it", stacklevel=2)
    groups = []
    for example in examples:
        runs = [
            rollout(program, example, policy=policy, metric=metric, support=support, stages=stages,
                    features=features, forward_options=forward_options, error_score=error_score)
            for _ in range(n)
        ]
        groups.append(Group(example=dict(example), runs=runs))
    _warn_flat(groups)
    return groups


def _warn_flat(groups: Sequence[Group]) -> None:
    flat = sum(1 for group in groups if len(group.runs) > 1 and len(set(group.scores)) == 1)
    if flat:
        warnings.warn(
            f"{flat} of {len(groups)} groups scored the same on every run and carry no GRPO signal; "
            "check that the policy samples with a temperature above 0", stacklevel=3)


def group_advantages(group: Sequence[Any]) -> list[float]:
    """Each run's score relative to its group's mean.

    The other runs of the same example are the baseline. A group whose runs
    all score the same yields zeros: correct, and a sign nothing was learned.
    Accepts runs, or anything with a ``score`` or ``reward``.
    """
    if not group:
        return []
    values = [float(getattr(item, "score", getattr(item, "reward", 0.0))) for item in group]
    mean = sum(values) / len(values)
    return [value - mean for value in values]


def chat_messages(messages: Sequence[Mapping[str, Any]]) -> list[dict[str, str]]:
    """An Ax prompt as plain ``{"role", "content"}`` messages for a chat template.

    Text parts are joined. A prompt carrying anything a text chat template
    cannot hold (an image, audio, a file) is refused rather than silently
    trained without it.
    """
    out = []
    for message in messages:
        role = str(message.get("role", "user"))
        content = message.get("content", "")
        if isinstance(content, list):
            texts = []
            for part in content:
                kind = part.get("type", "text") if isinstance(part, Mapping) else "text"
                if kind != "text":
                    raise ValueError(f"a {role} message has a {kind} part, which a text chat template cannot hold")
                texts.append(str(part.get("text", "")) if isinstance(part, Mapping) else str(part))
            content = "".join(texts)
        elif content is None:
            content = ""
        out.append({"role": role, "content": str(content)})
    return out


def sft_records(
    runs: Iterable[Run | Group],
    *,
    min_score: float | None = None,
    stages: Iterable[str] = DEFAULT_STAGES,
    allow_runtime_errors: bool = False,
    prompt_completion: bool = False,
) -> list[dict[str, Any]]:
    """Supervised fine-tuning rows from the accepted turns of good runs.

    A row is ``{"messages": prompt + [the reply]}``, or with
    ``prompt_completion`` TRL's ``{"prompt": ..., "completion": ...}`` form,
    where only the completion carries loss. Prefer that form: an executor
    prompt can hold the agent's own few-shot examples as assistant messages,
    and training on every assistant message would teach those.

    The target is the reply exactly as Ax accepted it, so a model trained on
    it writes replies the runtime takes. Kept turns are from runs without an
    error, scoring at least ``min_score`` when given, in one of ``stages``,
    accepted by Ax, and (unless ``allow_runtime_errors``) whose code ran
    without an error.
    """
    wanted = frozenset(stages)
    rows = []
    for item in runs:
        for run in (item.runs if isinstance(item, Group) else [item]):
            if run.error is not None:
                continue
            if min_score is not None and run.score < min_score:
                continue
            for turn in run.turns:
                if turn.stage not in wanted or not turn.accepted:
                    continue
                execution = turn.execution or {}
                if execution.get("isError") and not allow_runtime_errors:
                    continue
                prompt = chat_messages(turn.messages)
                reply = {"role": "assistant", "content": turn.reply}
                if prompt_completion:
                    rows.append({"prompt": prompt, "completion": [reply]})
                else:
                    rows.append({"messages": prompt + [reply]})
    return rows


@dataclass
class TrainingSequence:
    prompt_ids: list[int]
    completion_ids: list[int]
    # 1 for tokens the policy sampled, 0 for tokens the agent inserted.
    completion_mask: list[int]
    # Aligned with completion_ids; 0.0 where the agent inserted a token. None
    # when the policy did not report log-probabilities.
    logprobs: list[float] | None
    turns_used: int
    turns_trained: int

    @property
    def coverage(self) -> float:
        """The share of the run's trained turns this sequence carries."""
        return self.turns_used / self.turns_trained if self.turns_trained else 0.0


def training_sequence(turns: Sequence[Turn], *, max_completion_tokens: int | None = None) -> TrainingSequence | None:
    """The one token sequence a run supports, or None if it has none.

    Engines such as TRL's GRPOTrainer and verl's agent loop train one sequence
    per attempt: a prompt, then a completion in which the policy's tokens are
    trainable and anything the agent inserted is masked. That is exact only
    when each turn's prompt extends the sequence so far. With the executor's
    default prompt layout each turn is rendered afresh, so only the first
    trained turn, plus retries after a refused reply (whose prompt is the last
    one, the refused reply and a correction), extends it. The sequence stops at
    the first turn that does not; ``coverage`` says how much of the run it is.

    Every trained turn needs the ``prompt_ids`` and ``completion_ids`` the
    policy used. Rebuilding them by tokenizing the text again can disagree
    with what was sampled, so a turn without them is refused.
    """
    trained = [turn for turn in turns if turn.trained]
    if not trained:
        return None
    for turn in trained:
        if turn.prompt_ids is None or turn.completion_ids is None:
            raise ValueError(
                f"turn {turn.index} ({turn.stage}) has no token ids: the policy has to return the "
                "prompt and completion ids it used (axllm.train.Completion) for this layout")

    first = trained[0]
    prompt_ids = list(first.prompt_ids or [])
    completion_ids = list(first.completion_ids or [])
    mask = [1] * len(completion_ids)
    with_logprobs = first.logprobs is not None
    logprobs = list(first.logprobs or []) if with_logprobs else []
    if with_logprobs and len(logprobs) != len(completion_ids):
        raise ValueError(f"turn {first.index} has {len(logprobs)} logprobs for {len(completion_ids)} tokens")
    sequence = prompt_ids + completion_ids
    used = 1

    for turn in trained[1:]:
        ids = list(turn.prompt_ids or [])
        if len(ids) < len(sequence) or ids[: len(sequence)] != sequence:
            break
        inserted = ids[len(sequence):]
        turn_ids = list(turn.completion_ids or [])
        added = len(inserted) + len(turn_ids)
        if max_completion_tokens is not None and len(completion_ids) + added > max_completion_tokens:
            break
        if with_logprobs and (turn.logprobs is None or len(turn.logprobs) != len(turn_ids)):
            break
        completion_ids += inserted + turn_ids
        mask += [0] * len(inserted) + [1] * len(turn_ids)
        if with_logprobs:
            logprobs += [0.0] * len(inserted) + list(turn.logprobs or [])
        sequence = ids + turn_ids
        used += 1

    if max_completion_tokens is not None and len(completion_ids) > max_completion_tokens:
        completion_ids = completion_ids[:max_completion_tokens]
        mask = mask[:max_completion_tokens]
        logprobs = logprobs[:max_completion_tokens]

    return TrainingSequence(
        prompt_ids=prompt_ids,
        completion_ids=completion_ids,
        completion_mask=mask,
        logprobs=logprobs if with_logprobs else None,
        turns_used=used,
        turns_trained=len(trained),
    )


_DONE = object()


class Episode:
    """One agent run driven a model call at a time.

    Engines that step an environment (verl's agent loop, Tinker) want the run
    inverted: ask for an observation, send a completion, get the next one. The
    agent runs on a worker thread; each call from a trained stage is parked
    and handed out as an :class:`Observation`. Stages nobody trains go to
    ``support`` when given, and are handed out too otherwise.

    ``reset()`` returns the first observation, ``step(completion)`` the next,
    and either returns None when the run has finished; :attr:`run` then holds
    it, scored. ``abandon()`` stops a run early. ``program`` should be a fresh
    agent (or a function returning one) per episode: an agent instance runs
    one forward at a time.
    """

    def __init__(
        self,
        program: Any,
        example: Mapping[str, Any],
        *,
        metric: Metric | None = None,
        support: Any = None,
        stages: Iterable[str] = DEFAULT_STAGES,
        features: Mapping[str, Any] | None = None,
        forward_options: Mapping[str, Any] | None = None,
        error_score: float = 0.0,
        timeout: float | None = 600.0,
    ):
        # A remote agent's run happens on its step server; this episode only
        # relays observations and completions.
        self._remote = None
        if _is_remote(program):
            from .remote import RemoteEpisode

            _check_remote(program, metric=metric, support=support, stages=stages, features=features,
                          forward_options=forward_options, error_score=error_score)
            self._remote = RemoteEpisode(program, example)
        elif metric is None:
            raise TypeError("Episode needs a metric")
        self._program = program
        self._example = dict(example)
        self._metric = metric
        self._support = support
        self._stages = tuple(stages)
        self._features = features
        self._forward_options = forward_options
        self._error_score = error_score
        self._timeout = timeout
        self._asks: queue.Queue = queue.Queue()
        self._answers: queue.Queue = queue.Queue()
        self._thread: threading.Thread | None = None
        self._abandoned = threading.Event()
        self._waiting = False
        self.run: Run | None = None
        self.error: BaseException | None = None

    @property
    def done(self) -> bool:
        return self.run is not None or self.error is not None

    def _policy(self, observation: Observation) -> Completion | str:
        if self._abandoned.is_set():
            raise EpisodeAbandoned("the episode was abandoned")
        self._asks.put(observation)
        answer = self._answers.get()
        if answer is _DONE:
            raise EpisodeAbandoned("the episode was abandoned")
        return answer

    def _work(self) -> None:
        try:
            self.run = rollout(
                self._program, self._example, policy=self._policy, metric=self._metric,
                support=self._support, stages=self._stages, features=self._features,
                forward_options=self._forward_options, error_score=self._error_score)
        except BaseException as error:
            self.error = error
        finally:
            self._asks.put(_DONE)

    def _next(self) -> Observation | None:
        try:
            item = self._asks.get(timeout=self._timeout)
        except queue.Empty:
            self.abandon(wait=False)
            raise TimeoutError("the agent neither asked for a completion nor finished in time") from None
        if item is _DONE:
            self._waiting = False
            if self.error is not None and not isinstance(self.error, EpisodeAbandoned):
                raise self.error
            return None
        self._waiting = True
        return item

    def reset(self) -> Observation | None:
        """Start the run and return its first observation, or None if it made no call."""
        if self._remote is not None:
            observation = self._remote.reset()
            self.run = self._remote.run
            return observation
        if self._thread is not None:
            raise RuntimeError("an episode runs once; make a new Episode for another run")
        self._thread = threading.Thread(target=self._work, name="axllm-episode", daemon=True)
        self._thread.start()
        return self._next()

    def step(self, completion: Completion | str) -> Observation | None:
        """Answer the parked call and return the next observation, or None when done."""
        if self._remote is not None:
            observation = self._remote.step(completion)
            self.run = self._remote.run
            return observation
        if not self._waiting:
            raise RuntimeError("the episode is not waiting for a completion")
        self._waiting = False
        self._answers.put(Completion.coerce(completion))
        return self._next()

    def abandon(self, *, wait: bool = True) -> None:
        """Stop the run early. Safe to call more than once or after it finished.

        With ``wait`` it waits (up to the timeout) for the agent to stop. The
        agent notices at its next model call; one stuck in a tool or in code
        keeps its worker thread until that returns.
        """
        if self._remote is not None:
            self._remote.abandon()
            return
        self._abandoned.set()
        if self._waiting:
            self._waiting = False
            self._answers.put(_DONE)
        if wait and self._thread is not None:
            self._thread.join(timeout=self._timeout)


def lockstep_rollouts(
    program: Callable[[], Any],
    examples: Sequence[Mapping[str, Any]],
    *,
    policy: BatchPolicy,
    metric: Metric | None = None,
    support: Any = None,
    stages: Iterable[str] = DEFAULT_STAGES,
    features: Mapping[str, Any] | None = None,
    forward_options: Mapping[str, Any] | None = None,
    error_score: float = 0.0,
    wave: int = 8,
) -> list[Run]:
    """Run every example at once, asking the policy for completions in batches.

    A trainer that generates in batches wants every open run's observation at
    the same time. Runs go in waves of at most ``wave``; each round answers
    every waiting observation of the wave with one ``policy`` call. Runs are
    returned in the order of ``examples``.

    ``program`` must be a function returning a fresh agent: each run needs
    its own, as an agent instance runs one forward at a time.
    """
    if hasattr(program, "forward"):
        raise TypeError("lockstep_rollouts needs a function that returns a fresh agent for each run")
    runs: list[Run | None] = [None] * len(examples)
    size = max(1, wave)
    for start in range(0, len(examples), size):
        indexes = list(range(start, min(start + size, len(examples))))
        episodes = {
            index: Episode(program, examples[index], metric=metric, support=support, stages=stages,
                           features=features, forward_options=forward_options, error_score=error_score)
            for index in indexes
        }
        pending: dict[int, Observation] = {}
        try:
            for index, episode in episodes.items():
                observation = episode.reset()
                if observation is not None:
                    pending[index] = observation
            while pending:
                order = list(pending)
                answers = list(policy([pending[index] for index in order]))
                if len(answers) != len(order):
                    raise RuntimeError(f"the batch policy answered {len(answers)} of {len(order)} observations")
                pending = {}
                for index, answer in zip(order, answers):
                    observation = episodes[index].step(answer)
                    if observation is not None:
                        pending[index] = observation
        except BaseException:
            for episode in episodes.values():
                episode.abandon()
            raise
        for index, episode in episodes.items():
            runs[index] = episode.run
    return [run for run in runs if run is not None]

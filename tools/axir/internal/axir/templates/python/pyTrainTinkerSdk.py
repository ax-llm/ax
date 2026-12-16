"""Train and serve an Ax agent's model with the Tinker SDK directly.

Needs ``pip install axllm[tinker]``. ``axllm.train.tinker`` plugs Ax runs into
the Tinker cookbook's own RL driver; this module needs none of it. It talks to
a Tinker ``TrainingClient`` and ``SamplingClient`` itself:

* :class:`TinkerPolicy` -- an ``axllm.train`` policy sampled from a Tinker
  ``SamplingClient``. Its completions carry the prompt and sampled token ids
  and their log-probabilities, so nothing is tokenized twice.
* :class:`TinkerAI` -- an Ax AI client on a ``SamplingClient``, for any Ax
  program (``ax``, ``agent``, ``flow``).
* :func:`sft_train` -- supervised fine-tuning on ``sft_records`` rows, with the
  loss on the reply only.
* :func:`grpo_train` -- GRPO on your examples and metric: each step plays
  ``group_size`` runs of each example with the current weights and trains on
  the runs' own sampled tokens with Tinker's ``importance_sampling`` loss.
  Without ``stages`` it trains the program's default stages: an agent's
  executor, every stage another program records, a step server's own.
* :func:`save_checkpoint` and :func:`ai_from_checkpoint` -- save the weights
  for sampling and get a ``tinker://`` path back, and turn that path into an
  Ax client.

The calls block until Tinker answers (``.result()`` on the SDK's futures), so
call them from ordinary code, not from inside a running event loop. Each wait
gives up after ``timeout`` seconds (:data:`DEFAULT_TIMEOUT`) with
:class:`TinkerTimeoutError`: while an account's billing is blocked (HTTP 402)
the SDK holds every request for up to an hour instead of failing. Call
:func:`check_access` first to hear about that at once.
"""

from __future__ import annotations

import dataclasses
import math
import random
import re
import warnings
from concurrent.futures import TimeoutError as _FutureTimeout
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Mapping, Sequence

import tinker
from tinker_cookbook import model_info, renderers
from tinker_cookbook.completers import TokensWithLogprobs
from tinker_cookbook.renderers import ParseTermination, TrainOnWhat, get_text_content
from tinker_cookbook.rl.data_processing import trajectory_to_data
from tinker_cookbook.rl.types import Trajectory, Transition
from tinker_cookbook.supervised.common import compute_mean_nll
from tinker_cookbook.supervised.data import conversation_to_datum
from tinker_cookbook.tokenizer_utils import get_tokenizer

from ..agent import AxAgent
from ..ai import AxBaseAI, AxUnsupportedCapabilityError
from . import (
    DEFAULT_STAGES,
    Curriculum, Environment, group_report,
    Completion,
    Group,
    Metric,
    Observation,
    Run,
    _agent_of,
    _is_remote,
    chat_messages,
    rollout,
)
from .environment import _PolicyUsage
from .tinker import reply_of

__all__ = [
    "DEFAULT_TIMEOUT",
    "TinkerAI",
    "TinkerPolicy",
    "TinkerTimeoutError",
    "TrainResult",
    "ai_from_checkpoint",
    "check_access",
    "grpo_train",
    "reply_of",
    "run_datums",
    "save_checkpoint",
    "sft_datums",
    "sft_train",
]


DEFAULT_TIMEOUT = 600.0
"""Seconds one Tinker call may take before it is given up on; ``None`` waits forever."""


class TinkerTimeoutError(TimeoutError):
    """Tinker did not answer a call within its timeout.

    A blocked account is the usual cause: on HTTP 402 the SDK pauses and
    retries every request for up to an hour rather than failing.
    """


# Errors no retry or later call can fix: a sampling policy that hits one stops answering.
_FATAL = (TinkerTimeoutError, tinker.AuthenticationError, tinker.BillingError, tinker.PermissionDeniedError)


def check_access() -> None:
    """Raise at once unless Tinker will serve this account.

    One request, not retried: ``tinker.BillingError`` when billing is blocked
    (HTTP 402), ``tinker.AuthenticationError`` when the key is rejected, and
    another ``tinker.TinkerError`` when there is no key or no connection. Call
    it before a job, because the SDK's own calls wait out a 402 instead.
    """
    tinker.auth.raise_if_tinker_not_accessible()


def _wait(value: Any, timeout: float | None, what: str) -> Any:
    # The SDK's futures take a timeout; the SDK raises concurrent.futures.TimeoutError.
    result = getattr(value, "result", None)
    if not callable(result):
        return value
    if timeout is None:
        return result()
    try:
        return result(timeout)
    except _FutureTimeout as error:
        raise TinkerTimeoutError(
            f"Tinker did not finish {what} within {timeout:g}s. While an account's billing is blocked "
            "(HTTP 402) the SDK holds every request for up to an hour instead of failing; check_access() "
            "reports that at once") from error


def _ready(value: Any, timeout: float | None = DEFAULT_TIMEOUT) -> Any:
    """The client itself, given the client or the SDK's future of one.

    ``create_lora_training_client``, ``create_sampling_client`` and
    ``save_weights_and_get_sampling_client`` return a future of the client.
    """
    return _wait(value, timeout, "creating a client")


def _adam(learning_rate: float) -> tinker.AdamParams:
    # The cookbook's supervised and RL defaults.
    return tinker.AdamParams(learning_rate=learning_rate, beta1=0.9, beta2=0.95, eps=1e-8)


# A thinking block written as text (Qwen3, DeepSeek): closed, or cut off at the end of the reply.
_THINK_BLOCK = re.compile(r"<think>.*?(?:</think>|\Z)", re.DOTALL)


def _special_token_test(tokenizer: Any) -> Callable[[int], bool]:
    """Whether a token id is one of the tokenizer's special tokens."""
    tml = getattr(tokenizer, "tml_tokenizer", None)
    if tml is not None and callable(getattr(tml, "is_special_token", None)):
        return lambda token: bool(tml.is_special_token(token))  # Inkling and other tml_renderers models
    special = set(getattr(tokenizer, "all_special_ids", None) or ())
    for token, added in (getattr(tokenizer, "added_tokens_decoder", None) or {}).items():
        if getattr(added, "special", False):
            special.add(int(token))
    return special.__contains__


def _visible_text(tokens: Sequence[int], tokenizer: Any, is_special: Callable[[int], bool]) -> str:
    """The reply's text with the special tokens and every thinking block taken out.

    Special tokens split the reply into spans; a span opened by a thinking
    token (one whose name says ``think``, such as Inkling's
    ``<|content_thinking|>``, but not a closing ``</think>``) is thinking,
    finished or cut off, and is dropped.
    """
    spans: list[str] = []
    run: list[int] = []
    thinking = False
    for token in [*tokens, None]:
        if token is not None and not is_special(token):
            run.append(token)
            continue
        if run and not thinking:
            spans.append(tokenizer.decode(run))
        run = []
        if token is not None:
            name = tokenizer.decode([token]).strip().lower()
            thinking = "think" in name and not name.startswith("</")
    return _THINK_BLOCK.sub("", "".join(spans)).strip()


# One reading of a parsed reply for both Tinker adapters: the text without thinking, or a
# native call to Ax's output function as the reply (see axllm.train.tinker.reply_of).
_default_reply_of = reply_of


@dataclass
class TrainResult:
    """What a training loop did: one metrics dict per completed batch.

    ``checkpoint`` is the ``tinker://`` path of the weights saved at the end
    when the loop was given ``save_as``; pass it to :func:`ai_from_checkpoint`.
    """

    steps: list[dict[str, Any]] = field(default_factory=list)
    checkpoint: str | None = None

    def report(self, *, rates: tuple[float, float] | None = None) -> dict:
        """Sum completed batches, including partial epochs. Rates are per million sampled tokens."""
        keys = ("groups", "groups_solved", "groups_mixed", "groups_unsolved", "groups_error",
                "groups_flat", "groups_identical", "groups_skipped", "effective_groups", "runs",
                "run_errors", "invalid_trajectories", "useful_trajectories", "trained_turns",
                "signal_turns", "datums", "tokens", "prompt_tokens", "sampled_tokens", "loss_tokens",
                "optimizer_updates", "signal_updates")
        totals = {key: sum(step.get(key, 0) for step in self.steps) for key in keys}
        sampled = totals["sampled_tokens"]
        if any("policy_calls" in step for step in self.steps):
            for key in ("policy_calls", "policy_prompt_observations", "policy_completion_observations",
                        "policy_prompt_tokens", "policy_completion_tokens"):
                values = [step.get(key) for step in self.steps]
                totals[key] = None if None in values else sum(values)
        cost = None
        if rates is not None:
            if len(rates) != 2 or any(type(x) not in (int, float) or not math.isfinite(x) or x < 0 for x in rates):
                raise ValueError("provide nonnegative prompt and completion rates per million tokens")
            prompt = totals.get("policy_prompt_tokens", totals["prompt_tokens"])
            completion = totals.get("policy_completion_tokens", sampled)
            if prompt is not None and completion is not None and any("sampled_tokens" in s for s in self.steps):
                cost = (rates[0] * prompt + rates[1] * completion) / 1_000_000
        useful = totals["useful_trajectories"]
        return {**totals, "sampling_cost": cost,
                "cost_per_useful_trajectory": cost / useful if cost is not None and useful else None,
                "token_coverage": totals["loss_tokens"] / sampled if sampled else None,
                "status": "updated" if totals["signal_updates"] else "zero meaningful updates"}


class TinkerPolicy:
    """An ``axllm.train`` policy sampled from a Tinker ``SamplingClient``.

    Each observation's messages are rendered with ``renderer`` (the model's
    chat template), one sequence is sampled, and the reply text is what the
    renderer parses out of it, read by ``reply_of`` (default :func:`reply_of`:
    the text without any thinking, or the arguments of a native call to Ax's
    output function). A reply the renderer cannot parse (it stopped on a request's own stop sequence, or ran out of
    tokens mid-structure) is read token by token instead: the renderer's
    special tokens are dropped and so is any thinking, finished or not.

    A reply cut off at ``max_tokens`` comes back with ``finish_reason``
    ``"length"`` and empty ``text``, which Ax reports as a cut-off (an agent
    asks again) instead of trying to read a half-written answer. What it had
    written outside its thinking is kept in ``extra["partial_text"]``.

    The :class:`Completion` keeps the exact prompt ids, the sampled ids and
    their log-probabilities, which is what :func:`run_datums` trains on.

    Each sample waits at most ``timeout`` seconds. Once a call fails in a way
    no retry fixes (a timeout, or a billing, authentication or permission
    error) every later call raises that error at once, so runs playing at the
    same time stop instead of each waiting out its own timeout.
    """

    def __init__(self, sampling_client: Any, renderer: renderers.Renderer, *, max_tokens: int = 1024,
                 temperature: float = 1.0, stop: Sequence[str] | Sequence[int] | None = None,
                 timeout: float | None = DEFAULT_TIMEOUT,
                 reply_of: Callable[[Mapping[str, Any]], str] | None = None):
        self.sampling_client = _ready(sampling_client, timeout)
        self.reply_of = reply_of if reply_of is not None else _default_reply_of
        self.timeout = timeout
        self.failure: BaseException | None = None
        self.renderer = renderer
        self.max_tokens = max_tokens
        self.temperature = temperature
        self.stop = list(stop) if stop is not None else list(renderer.get_stop_sequences())
        self._special = _special_token_test(getattr(renderer, "tokenizer", None))

    def __call__(self, observation: Observation) -> Completion:
        return self.complete(chat_messages(observation.messages))

    def complete(self, messages: Sequence[Mapping[str, Any]], *, max_tokens: int | None = None,
                 temperature: float | None = None, stop: Sequence[str] | Sequence[int] | None = None) -> Completion:
        """Sample one reply to plain ``{"role", "content"}`` messages."""
        prompt = self.renderer.build_generation_prompt([dict(message) for message in messages])
        params = tinker.SamplingParams(
            max_tokens=self.max_tokens if max_tokens is None else int(max_tokens),
            temperature=self.temperature if temperature is None else float(temperature),
            stop=self.stop if stop is None else list(stop),
        )
        if self.failure is not None:
            raise self.failure
        try:
            response = _wait(self.sampling_client.sample(prompt=prompt, num_samples=1, sampling_params=params),
                             self.timeout, "a sample")
        except _FATAL as error:
            self.failure = error
            raise
        if len(response.sequences) != 1:
            raise RuntimeError(f"asked Tinker for one sequence and got {len(response.sequences)}")
        sequence = response.sequences[0]
        tokens = [int(token) for token in sequence.tokens]
        logprobs = None if sequence.logprobs is None else [float(value) for value in sequence.logprobs]
        message, termination = self.renderer.parse_response(tokens)
        text = self._reply_text(tokens, message, termination)
        cut = sequence.stop_reason == "length"
        prompt_ids = prompt.to_ints()
        extra = {
            "stop_reason": sequence.stop_reason,
            "termination": str(termination),
            "sequence_id": getattr(sequence, "sequence_id", None),
            "prompt_cache_hit_tokens": int(getattr(response, "prompt_cache_hit_tokens", 0) or 0),
        }
        if cut:
            extra["partial_text"] = text
        return Completion(
            text="" if cut else text,
            prompt_ids=prompt_ids,
            completion_ids=tokens,
            logprobs=logprobs,
            prompt_tokens=len(prompt_ids),
            completion_tokens=len(tokens),
            extra=extra,
            finish_reason="length" if cut else "stop",
        )

    def _reply_text(self, tokens: list[int], message: Mapping[str, Any], termination: Any) -> str:
        content = message.get("content")
        if not isinstance(content, str) or termination != ParseTermination.MALFORMED:
            return self.reply_of(message)  # parsed: text parts, thinking and tool calls apart
        # The renderer fell back to the raw decoded reply, special tokens and thinking included.
        return _visible_text(tokens, self.renderer.tokenizer, self._special)


class TinkerAI(AxBaseAI):
    """An Ax AI client that samples from a Tinker ``SamplingClient``.

    Use it wherever Ax takes a client: ``ax(...).forward(ai, ...)``, an agent,
    a flow. Each chat request is rendered with ``renderer`` and one reply is
    sampled. ``max_tokens`` and ``temperature`` are the defaults; a request's
    model config (``max_tokens``/``maxTokens``, ``temperature``) overrides them.
    Token usage is reported on every response.

    Function calling is off: Ax describes the functions in the prompt and reads
    the calls from the reply, as for any model without native tool calls.

    A reply cut off at the token limit is returned with ``finish_reason``
    ``"length"`` and no content, so Ax raises "Max tokens reached before
    completion" (and an agent asks again) rather than retrying a half-written
    answer as a validation error. See :class:`TinkerPolicy` for how replies
    are read; ``reply_of`` is passed to it.
    """

    def __init__(self, sampling_client: Any, renderer: renderers.Renderer, *, max_tokens: int = 1024,
                 temperature: float = 0.0, model: str = "tinker", name: str = "tinker",
                 features: Mapping[str, Any] | None = None, options: Mapping[str, Any] | None = None,
                 timeout: float | None = DEFAULT_TIMEOUT, reply_of: Callable[[Mapping[str, Any]], str] | None = None):
        if features is None:
            features = {"functions": False, "streaming": False}
        super().__init__(name=name, model=model, embed_model=None, features=dict(features),
                         model_config={"temperature": temperature},
                         options=dict(options or {}))
        self.policy = TinkerPolicy(sampling_client, renderer, max_tokens=max_tokens, temperature=temperature,
                                   timeout=timeout, reply_of=reply_of)

    @property
    def sampling_client(self) -> Any:
        return self.policy.sampling_client

    def _embed(self, request: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
        raise AxUnsupportedCapabilityError("a Tinker sampling client does not embed")

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        raise AxUnsupportedCapabilityError("a Tinker sampling client does not transcribe")

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        raise AxUnsupportedCapabilityError("a Tinker sampling client does not speak")

    def _chat(self, request: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
        config = request.get("model_config") or {}
        max_tokens = config.get("max_tokens", config.get("maxTokens"))
        stop = config.get("stop_sequences") or config.get("stopSequences")
        if stop:
            if not all(isinstance(item, type(stop[0])) for item in [*stop, *self.policy.stop]):
                raise ValueError(
                    "this renderer stops on token ids, so the request's text stop sequences cannot be added")
            stop = [*self.policy.stop, *stop]
        messages = chat_messages(request.get("chat_prompt") or request.get("chatPrompt") or [])
        completion = self.policy.complete(messages, max_tokens=max_tokens, temperature=config.get("temperature"),
                                          stop=stop or None)
        return {
            "results": [{"index": 0, "content": completion.text, "finish_reason": completion.finish_reason}],
            "model_usage": {
                "ai": self.name,
                "model": str(request.get("model") or self.model),
                "tokens": {
                    "promptTokens": completion.prompt_tokens,
                    "completionTokens": completion.completion_tokens,
                    "totalTokens": completion.prompt_tokens + completion.completion_tokens,
                },
            },
        }


def save_checkpoint(training_client: Any, name: str, *, ttl_seconds: int | None = None,
                    timeout: float | None = DEFAULT_TIMEOUT) -> str:
    """Save the current weights for sampling and return their ``tinker://`` path."""
    client = _ready(training_client, timeout)
    if ttl_seconds is None:
        response = _wait(client.save_weights_for_sampler(name), timeout, "saving weights")
    else:
        response = _wait(client.save_weights_for_sampler(name, ttl_seconds=ttl_seconds), timeout, "saving weights")
    return str(response.path)


def ai_from_checkpoint(checkpoint: Any, *, renderer: renderers.Renderer | None = None,
                       renderer_name: str | None = None, base_model: str | None = None,
                       service_client: Any = None, max_tokens: int = 1024, temperature: float = 0.0,
                       timeout: float | None = DEFAULT_TIMEOUT, **ai_options: Any) -> TinkerAI:
    """An Ax client for trained weights.

    ``checkpoint`` is a ``tinker://`` path (from :func:`save_checkpoint` or a
    loop's ``save_as``) or a ``SamplingClient``. A path is opened with
    ``service_client.create_sampling_client(model_path=...)``; without a
    service client one is made, which reads ``TINKER_API_KEY``.

    Give the ``renderer`` you trained with, or its ``renderer_name``. The
    tokenizer is the base model's (``base_model``, or the one the sampling
    client reports); without a renderer name the cookbook's recommended
    renderer for that model is used.
    """
    if isinstance(checkpoint, str):
        if service_client is None:
            service_client = tinker.ServiceClient()
        sampling_client = _ready(service_client.create_sampling_client(model_path=checkpoint), timeout)
        model = checkpoint
    else:
        sampling_client = _ready(checkpoint, timeout)
        model = base_model or "tinker"
    if renderer is None:
        base = base_model or sampling_client.get_base_model()
        name = renderer_name or model_info.get_recommended_renderer_name(base)
        renderer = renderers.get_renderer(name, tokenizer=get_tokenizer(base))
    ai_options.setdefault("model", model)
    return TinkerAI(sampling_client, renderer, max_tokens=max_tokens, temperature=temperature, timeout=timeout,
                    **ai_options)


def _row_messages(row: Mapping[str, Any]) -> list[dict[str, Any]]:
    if "prompt" in row and "completion" in row:
        completion = list(row["completion"])
        if len(completion) != 1 or completion[0].get("role") != "assistant":
            raise ValueError("a prompt/completion row's completion is one assistant message")
        return [*row["prompt"], *completion]
    if "messages" in row:
        messages = list(row["messages"])
        if not messages or messages[-1].get("role") != "assistant":
            raise ValueError("a messages row ends with the assistant reply")
        return messages
    raise ValueError("an SFT row has prompt and completion, or messages (axllm.train.sft_records)")


def sft_datums(rows: Iterable[Mapping[str, Any]], renderer: renderers.Renderer, *, max_length: int | None = None,
               reduction: str = "mean") -> list[tinker.Datum]:
    """Cross-entropy datums from ``sft_records`` rows, with weight on the reply only.

    An executor prompt can hold the agent's own few-shot examples as assistant
    messages, so only the last message (the reply Ax accepted) is trained. The
    datum is the cookbook's own ``conversation_to_datum``. ``reduction="mean"``
    (the cookbook's SFT default) weighs each row equally whatever its length.
    A row whose reply ``max_length`` cuts off entirely is dropped with a
    warning, since it has nothing left to train.
    """
    datums, dropped = [], 0
    for row in rows:
        datum = conversation_to_datum(_row_messages(row), renderer, max_length,
                                      train_on_what=TrainOnWhat.LAST_ASSISTANT_MESSAGE, reduction=reduction)
        if not any(weight > 0 for weight in datum.loss_fn_inputs["weights"].tolist()):
            dropped += 1
            continue
        datums.append(datum)
    if dropped:
        warnings.warn(f"{dropped} SFT rows had no reply tokens left within max_length={max_length} and were "
                      "dropped; raise max_length", stacklevel=2)
    return datums


def _step(training_client: Any, data: list[tinker.Datum], loss_fn: str, learning_rate: float,
          loss_fn_config: Mapping[str, Any] | None, timeout: float | None) -> tuple[Any, Any]:
    # Both requests are sent before either is waited on, so they share Tinker's clock cycle.
    if loss_fn_config is None:
        backward = training_client.forward_backward(data, loss_fn=loss_fn)
    else:
        backward = training_client.forward_backward(data, loss_fn=loss_fn, loss_fn_config=dict(loss_fn_config))
    optim = training_client.optim_step(_adam(learning_rate))
    return _wait(backward, timeout, "forward_backward"), _wait(optim, timeout, "optim_step")


def _engine_metrics(backward: Any, optim: Any) -> dict[str, Any]:
    metrics = dict(getattr(backward, "metrics", None) or {})
    metrics.update(getattr(optim, "metrics", None) or {})
    return metrics


def sft_train(training_client: Any, rows: Sequence[Mapping[str, Any]], renderer: renderers.Renderer, *,
              epochs: int = 1, batch_size: int = 8, learning_rate: float = 1e-4, max_length: int | None = None,
              reduction: str = "mean", shuffle_seed: int | None = 0, save_as: str | None = None,
              on_step: Callable[[dict[str, Any]], None] | None = None,
              timeout: float | None = DEFAULT_TIMEOUT) -> TrainResult:
    """Supervised fine-tuning on ``sft_records(..., prompt_completion=True)`` rows.

    The rows decide which stages are trained: ``sft_records`` keeps executor
    turns unless given ``stages``, which for an agent is what :func:`grpo_train`
    trains by default too. For another program pass the stages to train, for
    example ``stages={turn.stage for run in runs for turn in run.turns}``.

    One ``forward_backward`` (``cross_entropy``) and one ``optim_step`` per
    batch of ``batch_size`` rows, for ``epochs`` passes; rows are shuffled per
    epoch unless ``shuffle_seed`` is None. Each step's metrics hold the batch
    size, its tokens and trained tokens, ``train_mean_nll`` and whatever
    Tinker reported. ``save_as`` saves the weights at the end (see
    :class:`TrainResult`). Each Tinker call waits at most ``timeout`` seconds.
    """
    if epochs <= 0 or batch_size <= 0:
        raise ValueError("epochs and batch_size must be positive")
    client = _ready(training_client, timeout)
    datums = sft_datums(rows, renderer, max_length=max_length, reduction=reduction)
    if not datums:
        raise ValueError("no SFT rows to train on")
    result = TrainResult()
    for epoch in range(epochs):
        order = list(range(len(datums)))
        if shuffle_seed is not None:
            random.Random(shuffle_seed + epoch).shuffle(order)
        for start in range(0, len(order), batch_size):
            batch = [datums[index] for index in order[start:start + batch_size]]
            backward, optim = _step(client, batch, "cross_entropy", learning_rate, None, timeout)
            logprobs = [output["logprobs"] for output in backward.loss_fn_outputs]
            weights = [datum.loss_fn_inputs["weights"] for datum in batch]
            metrics: dict[str, Any] = {
                "step": len(result.steps),
                "epoch": epoch,
                "datums": len(batch),
                "tokens": sum(datum.model_input.length for datum in batch),
                "loss_tokens": sum(sum(1 for w in datum.loss_fn_inputs["weights"].tolist() if w > 0)
                                   for datum in batch),
                "learning_rate": learning_rate,
                "train_mean_nll": compute_mean_nll(logprobs, weights),
            }
            metrics = {**_engine_metrics(backward, optim), **metrics,
                       "optimizer_updates": 1, "signal_updates": int(metrics["loss_tokens"] > 0)}
            result.steps.append(metrics)
            if on_step is not None:
                on_step(metrics)
    if save_as is not None:
        result.checkpoint = save_checkpoint(client, save_as, timeout=timeout)
    return result


def run_datums(run: Run, advantage: float, *, include_provenance: bool = True) -> list[tinker.Datum]:
    """``importance_sampling`` datums for one run's trained turns, all at ``advantage``.

    The trained turns are the ones the rollout marked trained (see
    :func:`grpo_train` for which stages those are by default).

    The turns become a cookbook trajectory and the cookbook's own
    ``trajectory_to_data`` builds the datums: one datum while each turn's
    prompt extends the sequence so far (a retry after a refused reply), and a
    new one where it does not (the executor renders each turn afresh). So
    every trained turn is trained, not only the ones that fit one sequence.
    The datums hold ``target_tokens``, ``logprobs`` (the sampler's),
    ``advantages`` and ``mask``; drop ``mask`` before sending them, as
    :func:`grpo_train` does.

    Every trained turn needs the prompt ids, sampled ids and log-probabilities
    the policy used (a :class:`TinkerPolicy` completion has them).
    """
    transitions = []
    for turn in run.trained_turns:
        completion = turn.completion
        if completion is None or completion.prompt_ids is None or completion.completion_ids is None:
            raise ValueError(f"turn {turn.index} ({turn.stage}) has no token ids: sample it with TinkerPolicy")
        if completion.logprobs is None or len(completion.logprobs) != len(completion.completion_ids):
            raise ValueError(f"turn {turn.index} ({turn.stage}) has no log-probabilities for its sampled tokens")
        action = TokensWithLogprobs(
            tokens=list(completion.completion_ids), maybe_logprobs=list(completion.logprobs),
            stop_reason=completion.extra.get("stop_reason", "stop"),
            sequence_id=completion.extra.get("sequence_id"))
        transitions.append(Transition(ob=tinker.ModelInput.from_ints(list(completion.prompt_ids)), ac=action,
                                      reward=0.0, episode_done=False))
    if not transitions:
        return []
    transitions[-1] = dataclasses.replace(transitions[-1], reward=run.score, episode_done=True)
    trajectory = Trajectory(transitions=transitions, final_ob=tinker.ModelInput.empty())
    return trajectory_to_data(trajectory, float(advantage), include_provenance=include_provenance)


def _without_mask(datum: tinker.Datum) -> tinker.Datum:
    # Tinker's losses take no mask (the advantages are already 0 there); the cookbook drops it too.
    return dataclasses.replace(datum, loss_fn_inputs={k: v for k, v in datum.loss_fn_inputs.items() if k != "mask"})


# Stages no default trains: the agent's context summaries.
_NEVER_DEFAULT = frozenset({"summarizer"})


def _rollout(program: Any, example: Mapping[str, Any], *, policy: TinkerPolicy, stages: tuple[str, ...] | None,
             run_options: dict[str, Any]) -> Run:
    """One run. ``stages=None`` means the program's default stages.

    That is the executor for an agent and every stage the run records for any
    other program (an AxGen's own stage, each node of an AxFlow), except an
    agent's ``summarizer`` calls, which are never trained by default. A remote
    program's stages were resolved to its step server's before this.
    """
    if stages is not None:
        return rollout(program, example, policy=policy, stages=stages, **run_options)
    agent = _agent_of(program)
    if isinstance(agent, AxAgent):
        return rollout(agent, example, policy=policy, stages=DEFAULT_STAGES, **run_options)
    if run_options.get("support") is not None:
        raise ValueError(f"{type(agent).__name__} trains every stage it records by default, which leaves a "
                         "support model nothing to answer; name the trained stages (stages=...)")
    # No stage is marked trained while playing, so the policy answers every call; each turn
    # the program recorded is then trained, whatever its stage. A program that makes no
    # model call is refused by rollout: it has nothing to train on.
    run = rollout(agent, example, policy=policy, stages=(), **run_options)
    return dataclasses.replace(run, turns=[
        dataclasses.replace(turn, trained=turn.completion is not None and turn.stage not in _NEVER_DEFAULT)
        for turn in run.turns])


def _play(program: Any, batch: Sequence[Mapping[str, Any]], *, group_size: int, policy: TinkerPolicy,
          concurrency: int, stages: tuple[str, ...] | None, run_options: dict[str, Any]) -> list[Group]:
    jobs = [example for example in batch for _ in range(group_size)]
    play = dict(policy=policy, stages=stages, run_options=run_options)
    from .environment import _parallel
    runs = _parallel(lambda example: _rollout(program, example, **play), jobs, concurrency)
    return [Group(example=dict(example), runs=runs[index * group_size:(index + 1) * group_size])
            for index, example in enumerate(batch)]


def grpo_train(training_client: Any, program: Any, examples: Sequence[Mapping[str, Any]], *,
               metric: Metric | None = None, renderer: renderers.Renderer, group_size: int = 8,
               groups_per_step: int | None = None, steps: int | None = None, learning_rate: float = 4e-5,
               max_tokens: int = 1024, temperature: float = 1.0, support: Any = None,
               stages: Iterable[str] | None = None, features: Mapping[str, Any] | None = None,
               forward_options: Mapping[str, Any] | None = None, error_score: float = 0.0,
               loss_fn: str = "importance_sampling", loss_fn_config: Mapping[str, Any] | None = None,
               concurrency: int | None = None, retries: int = 0, retry_backoff: float = 1.0,
               save_as: str | None = None,
               on_step: Callable[[dict[str, Any]], None] | None = None,
               curriculum: Curriculum | None = None,
               timeout: float | None = DEFAULT_TIMEOUT,
               reply_of: Callable[[Mapping[str, Any]], str] | None = None) -> TrainResult:
    """GRPO on your examples and metric, on a Tinker ``TrainingClient``.

    Each step saves the current weights for sampling
    (``save_weights_and_get_sampling_client``), plays ``group_size`` runs of
    each of the step's ``groups_per_step`` examples with a
    :class:`TinkerPolicy` on them, scores every run with ``metric``, and gives
    each run its score minus its group's mean as the advantage. A group whose
    runs all scored the same has no signal and is skipped. The rest become
    :func:`run_datums`, sent in one ``forward_backward`` with ``loss_fn``
    (``importance_sampling`` by default: the run's sampled log-probabilities
    correct for the weights moving), then one ``optim_step``.

    Examples are taken ``groups_per_step`` at a time (all of them, up to 8, by
    default) and cycled; ``steps`` defaults to one pass. ``program`` is a
    function returning a fresh agent (runs play ``concurrency`` at a time, and
    an agent runs one forward at a time) or a ``RemoteAgent``.

    ``stages`` names the stages trained; the policy answers the others too,
    untrained, unless ``support`` answers them. Without ``stages`` the
    program's default stages are trained: an agent's executor, every stage
    any other program records (an AxGen's own stage, each node of an AxFlow;
    ``support`` then needs ``stages``), and for a ``RemoteAgent`` the stages
    its step server trains.

    ``reply_of`` turns a parsed reply into the text Ax reads (see
    :class:`TinkerPolicy`); by default the text without thinking, or the
    output function's arguments when the model called it natively.

    Each step's metrics: ``mean_score``, ``runs``, ``run_errors``,
    ``groups_skipped`` (all runs scored the same), ``datums``, ``tokens``
    (sent to ``forward_backward``), ``trained_turns``, ``coverage`` (the share
    of the step's trained turns that carried a gradient), ``sampled_tokens``
    and ``prompt_tokens`` (over every stage call the policy answered),
    ``policy_prompt_tokens`` and ``policy_completion_tokens`` (including helpers) and
    whatever Tinker reported.

    Each Tinker call waits at most ``timeout`` seconds. A timeout, or a
    billing, authentication or permission error, ends the loop with that
    error rather than scoring the runs it broke.
    """
    if group_size < 2:
        raise ValueError("GRPO compares the runs of a group, so group_size must be at least 2")
    if not examples:
        raise ValueError("no examples")
    if groups_per_step is not None and groups_per_step < 1:
        raise ValueError("groups_per_step must be positive")
    from .environment import _training_cases
    examples = [dict(example) for example in examples]
    _training_cases(examples, strict=isinstance(program, Environment), curriculum=curriculum)
    if concurrency is None:
        capacity = program.capacity if _is_remote(program) else 0
        concurrency = min(8, capacity) if capacity > 0 else 8
    if concurrency > 1 and hasattr(program, "forward") and not _is_remote(program):
        raise TypeError("grpo_train plays runs at once, so program must be a function returning a fresh agent")
    if temperature == 0.0:
        warnings.warn("sampling at temperature 0 makes every run in a group alike, and GRPO learns nothing "
                      "from a group that scored the same", stacklevel=2)
    if stages is None and (isinstance(program, Environment) or _is_remote(program)):
        stages = program.stages
    trained = None if stages is None else tuple(stages)
    client = _ready(training_client, timeout)
    per_step = groups_per_step or min(len(examples), 8)
    per_pass = math.ceil(len(examples) / per_step)
    total = steps if steps is not None else per_pass
    run_options = dict(metric=metric, support=support, features=features, forward_options=forward_options,
                       error_score=error_score, retries=retries, retry_backoff=retry_backoff)
    result = TrainResult()
    epoch_groups = []
    for step in range(total):
        start = (step % per_pass) * per_step
        batch = examples[start:start + per_step]
        sampling_client = _ready(client.save_weights_and_get_sampling_client(), timeout)
        policy = TinkerPolicy(sampling_client, renderer, max_tokens=max_tokens, temperature=temperature,
                              timeout=timeout, reply_of=reply_of)
        usage = _PolicyUsage(policy)
        groups = _play(program, batch, group_size=group_size, policy=usage, concurrency=concurrency,
                       stages=trained, run_options=run_options)

        reports = [group_report(group) for group in groups]
        if curriculum is not None:
            epoch_groups.extend(groups)
            if (step + 1) % per_pass == 0:
                examples = curriculum.next_batch(epoch_groups)
                epoch_groups = []
        data: list[tinker.Datum] = []
        skipped = trained_turns = signal_turns = 0
        runs = [run for group in groups for run in group.runs]
        useful = effective = loss_tokens = 0
        for group, report in zip(groups, reports):
            trained_turns += sum(len(run.trained_turns) for run in group.runs)
            if report["flat"] or report["errors"]:
                skipped += 1
                continue
            before = useful
            for run, advantage in zip(group.runs, group.advantages):
                if not advantage:
                    continue
                datums = run_datums(run, advantage)
                weighted = sum(sum(v != 0 for v in d.loss_fn_inputs["advantages"].tolist()) for d in datums)
                if weighted:
                    useful += 1
                    loss_tokens += weighted
                    signal_turns += len(run.trained_turns)
                    data.extend(datums)
            effective += int(useful > before)
            skipped += int(useful == before)
        # Every stage call the policy sampled, trained or not.
        completions = [turn.completion for run in runs for turn in run.turns if turn.completion]
        metrics: dict[str, Any] = {
            "step": step,
            "groups": len(groups),
            "runs": len(runs),
            "mean_score": sum(run.score for run in runs) / len(runs),
            "run_errors": sum(1 for run in runs if run.error is not None),
            "groups_skipped": skipped,
            "groups_flat": sum(r["flat"] for r in reports),
            "invalid_trajectories": sum(r.error is not None or not r.trained_turns for r in runs),
            "effective_groups": effective, "useful_trajectories": useful,
            "signal_turns": signal_turns, "loss_tokens": loss_tokens,
            "optimizer_updates": 0, "signal_updates": 0,
            "groups_identical": sum(r["identical"] for r in reports),
            **{f"groups_{status}": sum(r["status"] == status for r in reports)
               for status in ("solved", "unsolved", "mixed", "error")},
            "datums": len(data),
            "tokens": sum(datum.model_input.length for datum in data),
            "trained_turns": trained_turns,
            "coverage": signal_turns / trained_turns if trained_turns else 0.0,
            **usage.totals(),
            "sampled_tokens": sum(c.completion_tokens for c in completions),
            "prompt_tokens": sum(c.prompt_tokens for c in completions),
            "learning_rate": learning_rate,
        }
        if data:
            backward, optim = _step(client, [_without_mask(datum) for datum in data], loss_fn, learning_rate,
                                    loss_fn_config, timeout)
            metrics = {**_engine_metrics(backward, optim), **metrics,
                       "optimizer_updates": 1, "signal_updates": int(loss_tokens > 0)}
        result.steps.append(metrics)
        if on_step is not None:
            on_step(metrics)
    if save_as is not None:
        result.checkpoint = save_checkpoint(client, save_as, timeout=timeout)
    return result

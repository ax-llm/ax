"""Train an Ax agent's model with Hugging Face TRL.

Needs ``pip install axllm[trl]``.

* :func:`sft_dataset` -- supervised fine-tuning rows (``axllm.train.sft_records``)
  as a dataset for ``trl.SFTTrainer``, in prompt/completion form so only the
  reply carries loss.
* :func:`grpo_rollout_func` -- a ``rollout_func`` for ``trl.GRPOTrainer`` that
  plays each prompt as an agent run, with the trainer's own model answering
  the stages you train, and passes the run's metric score to
  :func:`metric_reward`.
* :class:`HFPolicy` -- answers observations by sampling from a Hugging Face
  model, keeping the exact prompt ids, sampled ids and log-probabilities.

TRL trains one sequence per rollout, and with the executor's default prompt
layout each turn is rendered afresh, so a run's sequence holds its first
trained turn plus any retries after a refused reply
(``axllm.train.training_sequence``). The later turns are still played by the
policy and count towards the score; the share trained is logged as
``axllm/turn_coverage``.

Usage::

    from trl import GRPOConfig, GRPOTrainer
    from axllm.train.trl import example_dataset, grpo_rollout_func, metric_reward

    trainer = GRPOTrainer(
        model=model_id,
        reward_funcs=metric_reward,
        train_dataset=example_dataset(train_examples),
        rollout_func=grpo_rollout_func(make_agent, metric=metric, support=cheap_model),
        args=GRPOConfig(num_generations=8, temperature=0.8, ...),
    )
"""

from __future__ import annotations

import inspect
import json
import statistics
import time
from typing import Any, Callable, Iterable, Mapping, Sequence

import torch
from datasets import Dataset

from . import (
    Completion,
    Metric,
    Observation,
    Run,
    _is_remote,
    chat_messages,
    lockstep_rollouts,
    rollout,
    training_sequence,
)
from . import remote as _remote

__all__ = [
    "HFPolicy",
    "chat_prompt_ids",
    "example_dataset",
    "grpo_rollout_func",
    "metric_reward",
    "sft_dataset",
]


# A remote run lost its episode: it is gone (410), the server had no free
# slot (503), or the server ended it for taking too long (504).
_LOST = getattr(_remote, "RETRYABLE", (_remote.EpisodeGone, _remote.NoCapacity, _remote.EpisodeTimeout))

# What this axllm.train does itself: retry a lost remote run (retries=), and
# size a lockstep wave to the server's capacity (wave=None).
_ROLLOUT = inspect.signature(rollout).parameters
_LOCKSTEP = inspect.signature(lockstep_rollouts).parameters
_ROLLOUT_RETRIES = "retries" in _ROLLOUT
_LOCKSTEP_RETRIES = "retries" in _LOCKSTEP
_LOCKSTEP_SIZES_WAVE = _LOCKSTEP["wave"].default is None


def _capacity(program: Any) -> int:
    if not _is_remote(program):
        return 0
    capacity = getattr(program, "capacity", None)
    if capacity is None:
        capacity = program.info().get("capacity")
    return max(0, int(capacity or 0))


def _backoff(retry_backoff: float, attempt: int) -> None:
    time.sleep(min(retry_backoff * 2 ** (attempt - 1), 30.0))


def sft_dataset(records: Iterable[Mapping[str, Any]]) -> Dataset:
    """SFT rows as a dataset, in TRL's prompt/completion form.

    Accepts the rows ``axllm.train.sft_records`` returns in either form. A
    ``{"messages": [...]}`` row is split before its last message, which must
    be the assistant's reply: an executor prompt can hold the agent's own
    few-shot examples as assistant messages, and the conversational form would
    train on those too.
    """
    rows = []
    for number, record in enumerate(records, 1):
        if "prompt" in record and "completion" in record:
            rows.append({"prompt": list(record["prompt"]), "completion": list(record["completion"])})
            continue
        messages = list(record["messages"])
        if not messages or messages[-1].get("role") != "assistant":
            raise ValueError(f"record {number}: the last message is not the assistant's reply")
        rows.append({"prompt": messages[:-1], "completion": [messages[-1]]})
    return Dataset.from_list(rows)


def example_dataset(examples: Sequence[Mapping[str, Any]]) -> Dataset:
    """Examples as a dataset GRPOTrainer can sample prompts from.

    The ``prompt`` is the example as JSON: the rollout function runs the agent
    on it, and the agent renders the real prompt itself.
    """
    return Dataset.from_list([{"prompt": json.dumps(dict(example), sort_keys=True)} for example in examples])


def chat_prompt_ids(tokenizer: Any, messages: Sequence[Mapping[str, Any]]) -> list[int]:
    """The token ids a chat model is given for ``messages``, generation prompt included."""
    rendered = tokenizer.apply_chat_template(chat_messages(messages), add_generation_prompt=True, tokenize=True)
    if hasattr(rendered, "get") and not isinstance(rendered, list):
        rendered = rendered["input_ids"]
    if rendered and isinstance(rendered[0], list):
        rendered = rendered[0]
    return [int(token) for token in rendered]


def _eos_ids(tokenizer: Any) -> list[int]:
    ids = tokenizer.eos_token_id
    return list(ids) if isinstance(ids, (list, tuple)) else [ids]


class HFPolicy:
    """Answers observations by sampling from a Hugging Face model, keeping its tokens.

    The prompt ids are the ones the model conditioned on and the completion
    ids the ones it sampled, so the trainer's loss is over exactly what
    happened rather than a re-tokenization of the text. Call it with one
    observation, or with a list for a batch.
    """

    def __init__(self, model: Any, tokenizer: Any, *, temperature: float = 1.0, top_p: float = 1.0,
                 max_new_tokens: int = 1024, batch_size: int = 4):
        self.model = model
        self.tokenizer = tokenizer
        self.temperature = temperature
        self.top_p = top_p
        self.max_new_tokens = max_new_tokens
        self.batch_size = max(1, batch_size)

    @staticmethod
    def from_trainer(trainer: Any) -> "HFPolicy":
        args = trainer.args
        return HFPolicy(
            trainer.model, trainer.processing_class,
            temperature=args.temperature if args.temperature is not None else 1.0,
            top_p=args.top_p if args.top_p is not None else 1.0,
            max_new_tokens=args.max_completion_length,
            batch_size=args.per_device_train_batch_size,
        )

    def __call__(self, observations: Observation | list[Observation]) -> Completion | list[Completion]:
        if isinstance(observations, Observation):
            return self._generate([observations])[0]
        out: list[Completion] = []
        for start in range(0, len(observations), self.batch_size):
            out.extend(self._generate(observations[start:start + self.batch_size]))
        return out

    @torch.no_grad()
    def _generate(self, observations: list[Observation]) -> list[Completion]:
        tokenizer = self.tokenizer
        prompts = [chat_prompt_ids(tokenizer, observation.messages) for observation in observations]
        width = max(len(ids) for ids in prompts)
        pad = tokenizer.pad_token_id if tokenizer.pad_token_id is not None else _eos_ids(tokenizer)[0]
        device = next(self.model.parameters()).device
        input_ids = torch.tensor([[pad] * (width - len(ids)) + ids for ids in prompts], device=device)
        attention = torch.tensor([[0] * (width - len(ids)) + [1] * len(ids) for ids in prompts], device=device)
        sample = self.temperature > 0
        settings: dict[str, Any] = {"do_sample": sample}
        if sample:
            settings.update(temperature=self.temperature, top_p=self.top_p)
        was_training = self.model.training
        self.model.eval()
        try:
            output = self.model.generate(
                input_ids=input_ids, attention_mask=attention, max_new_tokens=self.max_new_tokens,
                pad_token_id=pad, return_dict_in_generate=True, output_scores=True, **settings,
            )
            scores = self.model.compute_transition_scores(output.sequences, output.scores, normalize_logits=True)
        finally:
            if was_training:
                self.model.train()
        configured = getattr(getattr(self.model, "generation_config", None), "eos_token_id", None)
        eos = set(_eos_ids(tokenizer) if configured is None else
                  configured if isinstance(configured, (list, tuple)) else [configured])
        completions = []
        for row, prompt_ids in enumerate(prompts):
            generated = output.sequences[row, width:].tolist()
            logprobs = scores[row].tolist()
            ids: list[int] = []
            for token in generated:
                ids.append(token)
                if token in eos:
                    break
            cut = len(ids) >= self.max_new_tokens and ids[-1] not in eos
            completions.append(Completion(
                text="" if cut else tokenizer.decode(ids, skip_special_tokens=True),
                finish_reason="length" if cut else "stop",
                prompt_ids=prompt_ids, completion_ids=ids,
                logprobs=[float(value) for value in logprobs[: len(ids)]],
                prompt_tokens=len(prompt_ids), completion_tokens=len(ids),
            ))
        return completions


def _example_of(prompt: Any) -> dict[str, Any]:
    if isinstance(prompt, list) and prompt and isinstance(prompt[-1], Mapping):
        prompt = prompt[-1].get("content", "")
    if isinstance(prompt, str):
        value = json.loads(prompt)
        if isinstance(value, dict):
            return value
    raise ValueError(f"cannot read an example from prompt {prompt!r}; build the dataset with example_dataset")


def grpo_rollout_func(
    program: Any,
    *,
    metric: Metric | None = None,
    support: Any = None,
    stages: Iterable[str] | None = None,
    features: Mapping[str, Any] | None = None,
    forward_options: Mapping[str, Any] | None = None,
    policy: Callable[[Any], Any] | None = None,
    lockstep: bool = False,
    wave: int | None = None,
    retries: int = 0,
    retry_backoff: float = 1.0,
) -> Callable[[list[Any], Any], dict[str, list]]:
    """A TRL ``rollout_func`` that plays each prompt as a scored agent run.

    ``program`` is an agent or a function returning a fresh one (required with
    ``lockstep``, which runs a batch's prompts at once and samples their
    observations together). ``policy(trainer)`` returns the policy for the
    current weights; by default the trainer's own model samples
    (:class:`HFPolicy`). ``support`` answers the stages you are not training;
    ``stages`` defaults to :func:`axllm.train.default_stages` of the program.

    TRL hands the function each prompt ``num_generations`` times, so each
    prompt is one run, and the runs of one example form its group.

    ``wave`` is how many runs ``lockstep`` opens at once; for a step server it
    defaults to the server's capacity, since a wave opens all its episodes
    before answering any. ``retries`` plays a run that lost its remote episode
    (410, 503, 504) again, after ``retry_backoff`` seconds, doubling each
    time; in lockstep the whole batch is played again, unless
    ``lockstep_rollouts`` retries runs itself.
    """
    make_policy = policy or HFPolicy.from_trainer
    retries = max(0, int(retries))
    # None: default_stages(program), a step server's stages for a remote one.
    wanted = None if stages is None else tuple(stages)

    def lockstep_options() -> dict[str, Any]:
        options: dict[str, Any] = {}
        size = wave
        if size is None and not _LOCKSTEP_SIZES_WAVE:
            size = _capacity(program) or None
        if size is not None:
            options["wave"] = size
        if _LOCKSTEP_RETRIES:
            options.update(retries=retries, retry_backoff=retry_backoff)
        return options

    def one_run(example: dict[str, Any], sample: Any) -> Run:
        retry = {"retries": retries, "retry_backoff": retry_backoff} if _ROLLOUT_RETRIES else {}
        tries = 0 if _ROLLOUT_RETRIES else retries
        for attempt in range(tries + 1):
            if attempt:
                _backoff(retry_backoff, attempt)
            try:
                return rollout(program, example, policy=sample, metric=metric, support=support, stages=wanted,
                               features=features, forward_options=forward_options, **retry)
            except _LOST:
                if attempt == tries:
                    raise
        raise AssertionError("unreachable")

    def batch_runs(examples: list[dict[str, Any]], sample: Any) -> list[Run]:
        tries = 0 if _LOCKSTEP_RETRIES else retries
        for attempt in range(tries + 1):
            if attempt:
                _backoff(retry_backoff, attempt)
            try:
                return lockstep_rollouts(
                    program, examples, policy=sample, metric=metric, support=support, stages=wanted,
                    features=features, forward_options=forward_options, **lockstep_options())
            except _LOST:
                if attempt == tries:
                    raise
        raise AssertionError("unreachable")

    def rollout_func(prompts: list[Any], trainer: Any) -> dict[str, list]:
        tokenizer = trainer.processing_class
        sample = make_policy(trainer)
        examples = [_example_of(prompt) for prompt in prompts]
        runs = batch_runs(examples, sample) if lockstep else [one_run(example, sample) for example in examples]
        if len(runs) != len(examples) or any(run is None for run in runs):
            # TRL pairs each output row with its prompt by position.
            raise RuntimeError(f"{len(runs)} runs came back for {len(examples)} prompts")
        limit = trainer.args.max_completion_length
        fallback = _eos_ids(tokenizer)[:1]
        out: dict[str, list] = {key: [] for key in (
            "prompt_ids", "completion_ids", "logprobs", "env_mask",
            "axllm_score", "axllm_error", "axllm_turns", "axllm_coverage")}
        for example, run in zip(examples, runs):
            sequence = training_sequence(run.turns, max_completion_tokens=limit)
            if sequence is None:
                # No trained turn: the run still belongs to its group, so it
                # keeps its score and contributes no gradient.
                out["prompt_ids"].append(tokenizer(json.dumps(example, sort_keys=True))["input_ids"] or fallback)
                out["completion_ids"].append(fallback)
                out["logprobs"].append([0.0])
                out["env_mask"].append([0])
                out["axllm_coverage"].append(0.0)
            else:
                out["prompt_ids"].append(sequence.prompt_ids)
                out["completion_ids"].append(sequence.completion_ids)
                out["logprobs"].append(sequence.logprobs or [0.0] * len(sequence.completion_ids))
                out["env_mask"].append(sequence.completion_mask)
                out["axllm_coverage"].append(sequence.coverage)
            out["axllm_score"].append(run.score)
            out["axllm_error"].append(run.error or "")
            out["axllm_turns"].append(len(run.turns))
        log = getattr(trainer, "_metrics", None)
        if isinstance(log, dict) and "train" in log and out["axllm_score"]:
            log["train"]["axllm/turn_coverage"].append(statistics.fmean(out["axllm_coverage"]))
            log["train"]["axllm/score"].append(statistics.fmean(out["axllm_score"]))
            log["train"]["axllm/errors"].append(statistics.fmean(1.0 if e else 0.0 for e in out["axllm_error"]))
        return out

    return rollout_func


def metric_reward(prompts: list[Any], completions: list[Any], axllm_score: list[float] | None = None,
                  **_: Any) -> list[float]:
    """The metric score of each run, as TRL's reward.

    The metric scores the whole run; this only passes its number to TRL.
    """
    if axllm_score is None:
        raise ValueError("metric_reward needs the rollout function from grpo_rollout_func")
    return [float(value) for value in axllm_score]

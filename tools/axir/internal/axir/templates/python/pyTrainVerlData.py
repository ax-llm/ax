"""verl dataset rows for Ax examples, without importing verl.

:func:`example_rows` turns examples into the rows verl's ``RLHFDataset`` reads
(write them to parquet with pandas), and :func:`example_of` reads the example
back from a sample, as :class:`axllm.train.verl.AxAgentLoop` does. Neither needs
verl, so the dataset can be written on a machine that cannot install it; both
are re-exported from :mod:`axllm.train.verl`.
"""

from __future__ import annotations

import json
from typing import Any, Callable, Mapping, Sequence

__all__ = ["example_of", "example_rows"]


def example_rows(examples: Sequence[Mapping[str, Any]], *, agent_name: str = "axllm",
                 data_source: str = "axllm",
                 ability: str | Callable[[Mapping[str, Any]], str] = "agent") -> list[dict[str, Any]]:
    """Examples as verl dataset rows (write them to parquet with pandas).

    ``ability`` is verl's task-category column, which its example datasets
    carry and reward or logging code may group by: an example's own
    ``ability`` field, else ``ability`` (a string, or a function of the
    example such as ``lambda example: example["category"]``).
    """
    def ability_of(example: Mapping[str, Any]) -> str:
        if example.get("ability") is not None:
            return str(example["ability"])
        return str(ability(example) if callable(ability) else ability)

    return [{
        "data_source": data_source,
        "agent_name": agent_name,
        "ability": ability_of(example),
        "prompt": [{"role": "user", "content": json.dumps(dict(example), sort_keys=True)}],
        # Unused: the agent loop returns the metric score as the reward.
        "reward_model": {"style": "rule", "ground_truth": ""},
        "extra_info": {"example": dict(example), "index": index},
    } for index, example in enumerate(examples)]


def example_of(kwargs: Mapping[str, Any]) -> dict[str, Any]:
    """The example a sample stands for: ``extra_info.example``, else the prompt's last message as JSON."""
    extra = kwargs.get("extra_info") or {}
    if isinstance(extra, Mapping) and isinstance(extra.get("example"), Mapping):
        return dict(extra["example"])
    prompt = kwargs.get("raw_prompt")
    if prompt is not None and len(prompt) and isinstance(prompt[-1], Mapping):
        value = json.loads(str(prompt[-1].get("content", "")))
        if isinstance(value, dict):
            return value
    raise ValueError("an axllm sample needs extra_info.example or a raw_prompt holding the example as JSON")

"""The verl agent loop, built by verl's own registry and checked with verl's own output conversion.

verl's rollout needs Linux GPUs and vLLM or SGLang, so the server manager here
is a stand-in that answers with scripted text in the tiny model's real tokens.
Everything else is verl's (the registry entry, ``AgentLoopBase`` with its token
builder, ``TokenOutput``, ``AgentLoopOutput.as_dict``) or Ax's: a real agent
parses every reply and refuses what it would refuse.

Skipped unless verl and the tiny test model are installed (``pip install axllm[verl]``).
"""

from __future__ import annotations

import asyncio
import os
import shutil
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, os.path.dirname(__file__))

try:
    from huggingface_hub import snapshot_download
    from omegaconf import OmegaConf
    from transformers import AutoTokenizer
    from verl.experimental.agent_loop.agent_loop import DictConfigWrap, _agent_loop_registry
    from verl.workers.rollout.replica import TokenOutput

    MODEL = snapshot_download("trl-internal-testing/tiny-Qwen2ForCausalLM-2.5", local_files_only=True)
except Exception as error:  # pragma: no cover - environment dependent
    MODEL = None
    SKIP_REASON = f"verl or the tiny test model is unavailable: {error}"
else:
    SKIP_REASON = ""

from train_test import EXAMPLE, REFUSED, Support, exact, make_agent, reply  # noqa: E402

PASSING = "final('answer', {'answer': '5'})"


class ScriptedServerManager:
    """Stands in for verl's server manager: async generate(prompt_ids) -> TokenOutput."""

    def __init__(self, tokenizer, replies):
        self.tokenizer = tokenizer
        self.replies = list(replies)
        self.calls: list[list[int]] = []

    async def generate(self, request_id, *, prompt_ids, sampling_params, **_):
        self.calls.append(list(prompt_ids))
        await asyncio.sleep(0.01)
        text = self.replies.pop(0) if self.replies else "not a reply"
        ids = self.tokenizer(text, add_special_tokens=False)["input_ids"] + [self.tokenizer.eos_token_id]
        return TokenOutput(token_ids=ids, log_probs=[-0.5] * len(ids), stop_reason="completed")


@unittest.skipIf(MODEL is None, SKIP_REASON)
class VerlAgentLoopTest(unittest.TestCase):
    def setUp(self):
        self.tokenizer = AutoTokenizer.from_pretrained(MODEL)
        self.program = make_agent()

    def loop(self, replies, *, prompt_length=16384, response_length=512, **options):
        import hydra

        import axllm.train.verl  # noqa: F401 - registers the loop

        self.assertIn("axllm", _agent_loop_registry)
        config = OmegaConf.create({
            "actor_rollout_ref": {"rollout": {"prompt_length": prompt_length, "response_length": response_length}},
            "data": {"truncation": "error"},
        })
        manager = ScriptedServerManager(self.tokenizer, replies)
        # The instantiate call verl's AgentLoopWorker makes, with the registry
        # entry plus what a user puts in the agent loop yaml.
        entry = {**_agent_loop_registry["axllm"], "program": "train_test:make_agent",
                 "metric": "train_test:exact", "support": "train_test:Support", **options}
        loop = hydra.utils.instantiate(
            config=entry, trainer_config=DictConfigWrap(config=config), server_manager=manager,
            tokenizer=self.tokenizer, processor=None, dataset_cls=None,
            data_config=DictConfigWrap(config.data), hf_model_type="qwen2",
        )
        return loop, manager

    @staticmethod
    def sample(example):
        return {"raw_prompt": [{"role": "user", "content": "unused"}], "extra_info": {"example": example, "index": 0}}

    def test_length_retries_and_abort_interrupts_the_attempt(self):
        loop, manager = self.loop([])
        reasons = iter(["length", "completed", "aborted"])

        async def generate(**kwargs):
            manager.calls.append(kwargs["prompt_ids"])
            ids = self.tokenizer(reply(self.program, PASSING), add_special_tokens=False)["input_ids"]
            return TokenOutput(token_ids=ids, log_probs=[-0.5] * len(ids), stop_reason=next(reasons))

        manager.generate = generate
        output = asyncio.run(loop.run({}, **self.sample(EXAMPLE)))
        self.assertEqual(len(manager.calls), 2)
        self.assertEqual(output.reward_score, 1)
        with self.assertRaises(InterruptedError):
            asyncio.run(loop.run({}, **self.sample(EXAMPLE)))

    def test_a_refused_reply_and_its_retry_become_one_masked_sequence(self):
        loop, manager = self.loop([REFUSED, reply(self.program, PASSING)])
        output = asyncio.run(loop.run({"temperature": 1.0}, **self.sample(EXAMPLE)))
        self.assertEqual(output.reward_score, 1.0)
        self.assertEqual(output.extra_fields["axllm_coverage"], 1.0)
        # Distiller, refused executor reply, accepted executor reply, responder.
        self.assertEqual(output.num_turns, 4)
        first, second = manager.calls
        self.assertEqual(output.prompt_ids, first)
        sampled = [len(self.tokenizer(REFUSED, add_special_tokens=False)["input_ids"]) + 1,
                   len(self.tokenizer(reply(self.program, PASSING), add_special_tokens=False)["input_ids"]) + 1]
        self.assertEqual(sum(output.response_mask), sum(sampled))
        self.assertEqual(output.response_mask[: sampled[0]], [1] * sampled[0])
        self.assertEqual(output.response_mask[-sampled[1]:], [1] * sampled[1])
        self.assertIn(0, output.response_mask)
        self.assertEqual(first + output.response_ids[: len(second) - len(first)], second)
        # verl's own conversion: the reward lands on the last response token.
        tensors = output.as_dict()
        self.assertEqual(tuple(tensors["responses"].shape), (len(output.response_ids),))
        self.assertEqual(float(tensors["rm_scores"][-1]), 1.0)
        self.assertEqual(float(tensors["rm_scores"].sum()), 1.0)

    def test_a_later_turn_is_played_but_not_trained(self):
        loop, manager = self.loop([reply(self.program, "lookup()"), reply(self.program, PASSING)])
        output = asyncio.run(loop.run({}, **self.sample(EXAMPLE)))
        self.assertEqual(output.reward_score, 1.0)
        self.assertEqual(output.extra_fields["axllm_coverage"], 0.5)
        self.assertEqual(output.prompt_ids, manager.calls[0])
        self.assertEqual(output.response_mask, [1] * len(output.response_ids))

    def test_a_step_server_url_is_a_remote_program(self):
        from axllm.train.remote import StepServer

        server = StepServer(make_agent, metric=exact, support=Support())
        url = server.start()
        self.addCleanup(server.stop)
        loop, manager = self.loop([reply(self.program, PASSING)], program=url, metric=None, support=None)
        output = asyncio.run(loop.run({}, **self.sample(EXAMPLE)))
        self.assertEqual(output.reward_score, 1.0)
        self.assertEqual(output.prompt_ids, manager.calls[0])

    def test_a_wrong_answer_scores_zero(self):
        loop, _ = self.loop([reply(self.program, "final('a', {'answer': '7'})")])
        output = asyncio.run(loop.run({}, **self.sample(EXAMPLE)))
        self.assertEqual(output.reward_score, 0.0)

    def test_too_long_a_first_prompt_is_a_config_error(self):
        loop, _ = self.loop([reply(self.program, PASSING)], prompt_length=64)
        with self.assertRaisesRegex(ValueError, "prompt_length"):
            asyncio.run(loop.run({}, **self.sample(EXAMPLE)))

    def test_many_loops_at_once(self):
        loop, manager = self.loop([reply(self.program, PASSING)] * 4)

        async def batch():
            return await asyncio.gather(*(loop.run({}, **self.sample(EXAMPLE)) for _ in range(4)))

        outputs = asyncio.run(batch())
        self.assertEqual([o.reward_score for o in outputs], [1.0] * 4)
        self.assertEqual(len(manager.calls), 4)

    def serve(self, **options):
        from axllm.train.remote import StepServer

        server = StepServer(make_agent, metric=exact, support=Support(), **options)
        url = server.start()
        self.addCleanup(server.stop)
        return server, url

    def test_concurrency_defaults_to_the_servers_capacity(self):
        _, url = self.serve(capacity=3)
        loop, _ = self.loop([], program=url, metric=None, support=None)
        self.assertEqual((loop.concurrency, loop.threads._max_workers), (3, 3))
        loop, _ = self.loop([], program=url, metric=None, support=None, concurrency=5)
        self.assertEqual(loop.concurrency, 5)
        loop, _ = self.loop([])
        self.assertEqual(loop.concurrency, 32)

    def test_a_run_that_loses_its_episode_is_played_again(self):
        from axllm.train.remote import NoCapacity, RemoteAgent, RemoteEpisode

        server, url = self.serve(capacity=1)
        # Another trainer holds the only slot for a moment.
        holder = RemoteEpisode(RemoteAgent(url), EXAMPLE)
        holder.reset()
        timer = threading.Timer(0.3, holder.abandon)
        timer.start()
        self.addCleanup(timer.cancel)
        loop, _ = self.loop([reply(self.program, PASSING)], program=url, metric=None, support=None,
                            retries=8, retry_backoff=0.05)
        output = asyncio.run(loop.run({}, **self.sample(EXAMPLE)))
        self.assertEqual(output.reward_score, 1.0)
        holder = RemoteEpisode(RemoteAgent(url), EXAMPLE)
        holder.reset()
        self.addCleanup(holder.abandon)
        loop, _ = self.loop([reply(self.program, PASSING)], program=url, metric=None, support=None)
        with self.assertRaises(NoCapacity):
            asyncio.run(loop.run({}, **self.sample(EXAMPLE)))

    def test_rows_read_by_verls_dataset_play_as_runs(self):
        import pandas
        from verl.utils.dataset.rl_dataset import RLHFDataset

        from axllm.train.verl import example_rows

        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder)
        path = os.path.join(folder, "train.parquet")
        pandas.DataFrame(example_rows([EXAMPLE, {"question": "What is 1 + 1?", "answer": "2"}])).to_parquet(path)
        dataset = RLHFDataset([path], self.tokenizer, OmegaConf.create(
            {"filter_overlong_prompts": False, "cache_dir": folder}))
        sample = dataset[0]
        self.assertEqual((sample["ability"], sample["agent_name"]), ("agent", "axllm"))
        loop, _ = self.loop([reply(self.program, PASSING)])
        kwargs = {key: value for key, value in sample.items() if key != "dummy_tensor"}
        output = asyncio.run(loop.run({}, **kwargs))
        self.assertEqual(output.reward_score, 1.0)


if __name__ == "__main__":
    unittest.main()

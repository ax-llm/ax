"""The TRL adapter, run by TRL's own trainers on a tiny model.

The SFT test builds a real ``SFTTrainer`` and reads back which tokens carry
loss. The GRPO test runs one real ``GRPOTrainer`` step on CPU, with a scripted
policy that writes its replies in real tokens: half of each group answers
right, so the group's rewards differ and the step has a gradient. A real agent
parses every reply and refuses what it would refuse.

Skipped unless TRL and the tiny test model are installed (``pip install axllm[trl]``).
"""

from __future__ import annotations

import os
import sys
import tempfile
import threading
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(__file__))

try:
    from huggingface_hub import snapshot_download
    from transformers import AutoTokenizer
    from trl import GRPOConfig, GRPOTrainer, SFTConfig, SFTTrainer

    MODEL = snapshot_download("trl-internal-testing/tiny-Qwen2ForCausalLM-2.5", local_files_only=True)
except Exception as error:  # pragma: no cover - environment dependent
    MODEL = None
    SKIP_REASON = f"TRL or the tiny test model is unavailable: {error}"
else:
    SKIP_REASON = ""

from train_test import EXAMPLE, Support, exact, make_agent, reply  # noqa: E402

from axllm.train import Completion, rollout, sft_records  # noqa: E402

PASSING = "final('answer', {'answer': '5'})"
WRONG = "final('answer', {'answer': '7'})"


@unittest.skipIf(MODEL is None, SKIP_REASON)
class TRLTest(unittest.TestCase):
    def setUp(self):
        self.tokenizer = AutoTokenizer.from_pretrained(MODEL)
        self.program = make_agent()
        self.out = tempfile.mkdtemp(prefix="axllm-trl-")

    def test_cap_without_eos_withholds_text_but_keeps_tokens(self):
        import torch
        from axllm.train import Observation
        from axllm.train.trl import HFPolicy

        class Model(torch.nn.Module):
            def __init__(self):
                super().__init__()
                self.parameter = torch.nn.Parameter(torch.ones(1))

            def generate(self, input_ids, **kwargs):
                tokens = torch.tensor([[3, 3], [3, 2]])
                return SimpleNamespace(sequences=torch.cat([input_ids, tokens], dim=1), scores=None)

            def compute_transition_scores(self, *args, **kwargs):
                return torch.full((2, 2), -0.5)

        tokenizer = SimpleNamespace(eos_token_id=2, pad_token_id=0, apply_chat_template=lambda *a, **k: [1],
                                    decode=lambda *a, **k: "answer")
        observation = Observation(identity={}, messages=[])
        cut, full = HFPolicy(Model(), tokenizer, max_new_tokens=2)([observation, observation])
        self.assertEqual((cut.text, cut.finish_reason), ("", "length"))
        self.assertEqual((cut.completion_ids, cut.logprobs), ([3, 3], [-0.5, -0.5]))
        self.assertEqual((full.text, full.finish_reason), ("answer", "stop"))

    def test_sft_trains_only_the_reply(self):
        from axllm.train.trl import sft_dataset

        run = rollout(self.program, EXAMPLE, policy=lambda o: reply(self.program, PASSING), metric=exact,
                      support=Support())
        rows = sft_records([run], prompt_completion=True)
        trainer = SFTTrainer(
            model=MODEL, train_dataset=sft_dataset(rows),
            args=SFTConfig(output_dir=self.out, max_steps=1, completion_only_loss=True, max_length=8192,
                           report_to="none", save_strategy="no", use_cpu=True),
        )
        row = trainer.train_dataset[0]
        # TRL marks the tokens that carry loss in labels (-100 elsewhere).
        trained = self.tokenizer.decode([label for label in row["labels"] if label != -100])
        self.assertIn('"pythonCode"', trained)
        self.assertNotIn("What is 2 + 3", trained)
        self.assertIn("What is 2 + 3", self.tokenizer.decode(row["input_ids"]))

    def test_one_grpo_step_with_a_scored_group(self):
        from axllm.train.trl import chat_prompt_ids, example_dataset, grpo_rollout_func, metric_reward
        from axllm.train import chat_messages

        calls = {"n": 0}
        seen = []

        def scripted(trainer):
            def answer(observation):
                calls["n"] += 1
                text = reply(self.program, PASSING if calls["n"] % 2 else WRONG)
                prompt_ids = chat_prompt_ids(self.tokenizer, chat_messages(observation.messages))
                ids = self.tokenizer(text, add_special_tokens=False)["input_ids"] + [self.tokenizer.eos_token_id]
                return Completion(text=text, prompt_ids=prompt_ids, completion_ids=ids,
                                  logprobs=[-0.5] * len(ids))
            return answer

        from axllm.train import environment
        env = environment(setup=lambda case: {}, program=lambda world: make_agent(),
                          generate_task=lambda world, case: ({"question": EXAMPLE["question"]}, EXAMPLE["answer"]),
                          verify=lambda prediction, expected, **_: {"correct": prediction["answer"] == expected})
        inner = grpo_rollout_func(env, support=Support(), policy=scripted)

        def rollout_func(prompts, trainer):
            seen.append(list(prompts))
            return inner(prompts, trainer)

        trainer = GRPOTrainer(
            model=MODEL, reward_funcs=metric_reward, train_dataset=example_dataset(env.examples()[:1]),
            rollout_func=rollout_func,
            args=GRPOConfig(output_dir=self.out, num_generations=4, per_device_train_batch_size=4, max_steps=1,
                            max_completion_length=64, logging_steps=1, report_to="none", save_strategy="no",
                            use_cpu=True),
        )
        trainer.train()
        # TRL repeats each prompt num_generations times; each is one agent run.
        self.assertEqual([(len(p), len(set(map(str, p)))) for p in seen], [(4, 1)])
        logged = next(entry for entry in trainer.state.log_history if "reward" in entry)
        self.assertAlmostEqual(logged["reward"], 0.5)
        self.assertGreater(logged["reward_std"], 0.0)
        self.assertEqual(logged["axllm/turn_coverage"], 1.0)
        self.assertEqual(logged["axllm/errors"], 0.0)

    def answer(self, observation):
        from axllm.train import chat_messages
        from axllm.train.trl import chat_prompt_ids

        text = reply(self.program, PASSING)
        ids = self.tokenizer(text, add_special_tokens=False)["input_ids"] + [self.tokenizer.eos_token_id]
        return Completion(text=text, prompt_ids=chat_prompt_ids(self.tokenizer, chat_messages(observation.messages)),
                          completion_ids=ids, logprobs=[-0.5] * len(ids))

    def trainer(self):
        return SimpleNamespace(processing_class=self.tokenizer, args=SimpleNamespace(max_completion_length=256))

    def serve(self, capacity):
        from axllm.train.remote import RemoteAgent, StepServer

        server = StepServer(make_agent, metric=exact, support=Support(), capacity=capacity)
        remote = RemoteAgent(server.start())
        self.addCleanup(server.stop)
        return server, remote

    def test_a_lockstep_wave_defaults_to_the_servers_capacity(self):
        from axllm.train.trl import example_dataset, grpo_rollout_func

        server, remote = self.serve(capacity=2)
        rollout_func = grpo_rollout_func(
            remote, lockstep=True, policy=lambda trainer: lambda batch: [self.answer(o) for o in batch])
        prompts = [row["prompt"] for row in example_dataset([EXAMPLE] * 5)]
        # A wave of 8 would open five episodes on a two-slot server at once.
        out = rollout_func(prompts, self.trainer())
        self.assertEqual(out["axllm_score"], [1.0] * 5)
        self.assertEqual(server._open, {})

    def test_a_run_that_loses_its_episode_is_played_again(self):
        from axllm.train.remote import NoCapacity, RemoteEpisode
        from axllm.train.trl import example_dataset, grpo_rollout_func

        _, remote = self.serve(capacity=1)
        holder = RemoteEpisode(remote, EXAMPLE)
        holder.reset()
        timer = threading.Timer(0.3, holder.abandon)
        timer.start()
        self.addCleanup(timer.cancel)
        prompts = [row["prompt"] for row in example_dataset([EXAMPLE])]
        rollout_func = grpo_rollout_func(remote, policy=lambda trainer: self.answer, retries=8, retry_backoff=0.05)
        self.assertEqual(rollout_func(prompts, self.trainer())["axllm_score"], [1.0])
        holder = RemoteEpisode(remote, EXAMPLE)
        holder.reset()
        self.addCleanup(holder.abandon)
        with self.assertRaises(NoCapacity):
            grpo_rollout_func(remote, policy=lambda trainer: self.answer)(prompts, self.trainer())


if __name__ == "__main__":
    unittest.main()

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
import unittest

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

        inner = grpo_rollout_func(make_agent, metric=exact, support=Support(), policy=scripted)

        def rollout_func(prompts, trainer):
            seen.append(list(prompts))
            return inner(prompts, trainer)

        trainer = GRPOTrainer(
            model=MODEL, reward_funcs=metric_reward, train_dataset=example_dataset([EXAMPLE]),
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


if __name__ == "__main__":
    unittest.main()

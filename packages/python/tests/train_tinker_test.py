"""The Tinker adapter, run by the Tinker cookbook's own rollout and data code.

Sampling on Tinker is paid, so the policy is a stand-in ``TokenCompleter`` that
writes scripted replies in real tokens. Everything else is the cookbook's (the
``qwen3`` renderer over the tiny model's tokenizer, ``do_group_rollout``,
``compute_advantages``, ``assemble_training_data``, ``FromConversationFileBuilder``)
or Ax's: a real agent parses every reply and refuses what it would refuse.

Skipped unless the cookbook and the tiny test model are installed
(``pip install axllm[tinker]``).
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, os.path.dirname(__file__))

try:
    from huggingface_hub import snapshot_download
    from tinker_cookbook import renderers
    from tinker_cookbook.completers import TokenCompleter, TokensWithLogprobs
    from tinker_cookbook.rl.data_processing import assemble_training_data, compute_advantages, trajectory_to_data
    from tinker_cookbook.rl.rollouts import do_group_rollout
    from tinker_cookbook.tokenizer_utils import get_tokenizer

    MODEL = snapshot_download("trl-internal-testing/tiny-Qwen2ForCausalLM-2.5", local_files_only=True)
except Exception as error:  # pragma: no cover - environment dependent
    MODEL = None
    SKIP_REASON = f"the Tinker cookbook or the tiny test model is unavailable: {error}"
else:
    SKIP_REASON = ""

    class ScriptedCompleter(TokenCompleter):
        """Answers call n with script(n): (reply text, stop reason)."""

        def __init__(self, tokenizer, renderer, script):
            self.tokenizer = tokenizer
            self.stop = renderer.get_stop_sequences()
            self.script = script
            self.calls = 0
            self.prompts = []

        async def __call__(self, model_input, stop, *, max_tokens=None):
            self.calls += 1
            self.prompts.append(self.tokenizer.decode(model_input.to_ints()))
            text, reason = self.script(self.calls, self.prompts[-1])
            ids = self.tokenizer(text, add_special_tokens=False)["input_ids"]
            if reason != "length":
                ids = ids + list(self.stop)
            await asyncio.sleep(0.01)
            return TokensWithLogprobs(tokens=ids, maybe_logprobs=[-0.5] * len(ids), stop_reason=reason)

from train_test import EXAMPLE, Support, exact, make_agent, reply  # noqa: E402

PASSING = "final('answer', {'answer': '5'})"


def episode_threads():
    return [thread for thread in threading.enumerate() if thread.name == "axllm-episode" and thread.is_alive()]


@unittest.skipIf(MODEL is None, SKIP_REASON)
class TinkerEnvTest(unittest.TestCase):
    def setUp(self):
        self.tokenizer = get_tokenizer(MODEL)
        self.renderer = renderers.get_renderer("qwen3", tokenizer=self.tokenizer)
        self.program = make_agent()

    def group(self, size, script, **options):
        from axllm.train.tinker import AxGroupBuilder

        builder = AxGroupBuilder(program=make_agent, example=EXAMPLE, metric=exact, support=Support(),
                                 group_size=size, renderer=self.renderer, **options)
        policy = ScriptedCompleter(self.tokenizer, self.renderer, script)
        return asyncio.run(do_group_rollout(builder, policy)), policy

    def test_one_score_per_run_and_every_turn_trained(self):
        passing, explore = reply(self.program, PASSING), reply(self.program, "lookup()")

        def script(call, prompt):
            # Run one: a refused reply, then the answer (score 1). Run two:
            # code that fails, a re-rendered turn, then a wrong answer (score 0).
            if "Answer:" in prompt or "Invalid" in prompt or "Follow these" in prompt:
                return passing, "stop"
            if "lookup is not defined" in prompt or "Result:" in prompt:
                return reply(self.program, "final('a', {'answer': '7'})"), "stop"
            return ("not a reply" if call == 1 else explore), "stop"

        group, policy = self.group(2, script)
        self.assertEqual(sorted(group.get_total_rewards()), [0.0, 1.0])
        by_score = {sum(t.reward for t in traj.transitions): traj for traj in group.trajectories_G}
        scored, failed = by_score[1.0], by_score[0.0]
        # The score sits on the last step only.
        self.assertEqual([t.reward for t in scored.transitions], [0.0, 1.0])
        self.assertEqual([t.episode_done for t in scored.transitions], [False, True])
        # The cookbook's own split: a retry after a refused reply extends the
        # prompt it corrects (one datum); a re-rendered executor turn does not (two).
        self.assertEqual(len(trajectory_to_data(scored, 1.0)), 1)
        self.assertEqual(len(trajectory_to_data(failed, 1.0)), 2)
        advantages = compute_advantages([group])
        data, _ = assemble_training_data([group], advantages)
        self.assertEqual(len(data), 3)
        self.assertEqual(sorted(float(a) for a in advantages[0]), [-0.5, 0.5])
        self.assertEqual(episode_threads(), [])

    def test_a_reply_cut_off_stops_the_run(self):
        group, _ = self.group(1, lambda call, prompt: (reply(self.program, PASSING)[:20], "length"))
        self.assertEqual(group.get_total_rewards(), [0.0])
        self.assertEqual(episode_threads(), [])

    def test_a_run_that_fails_before_the_policy_is_asked_scores_and_samples_nothing(self):
        from axllm.train.tinker import AxGroupBuilder

        class BrokenSupport(Support):
            def _chat(self, request, options):
                raise RuntimeError("the support model is down")

        builder = AxGroupBuilder(program=make_agent, example=EXAMPLE, metric=exact, support=BrokenSupport(),
                                 group_size=2, renderer=self.renderer, error_score=-1.0)
        policy = ScriptedCompleter(self.tokenizer, self.renderer,
                                   lambda call, prompt: (reply(self.program, PASSING), "stop"))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [-1.0, -1.0])
        self.assertEqual(policy.calls, 0)
        self.assertEqual(assemble_training_data([group], compute_advantages([group]))[0], [])
        self.assertEqual(episode_threads(), [])

    def test_a_remote_agent_brings_its_own_support(self):
        from axllm.train.remote import RemoteAgent, StepServer
        from axllm.train.tinker import AxGroupBuilder

        server = StepServer(make_agent, metric=exact, support=Support())
        remote = RemoteAgent(server.start())
        self.addCleanup(server.stop)
        builder = AxGroupBuilder(program=remote, example=EXAMPLE, metric=None, support=None, group_size=2,
                                 renderer=self.renderer)
        policy = ScriptedCompleter(self.tokenizer, self.renderer,
                                   lambda call, prompt: (reply(self.program, PASSING), "stop"))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0, 1.0])
        self.assertEqual(server._open, {})

    def test_without_a_support_model_it_refuses(self):
        from axllm.train.tinker import AxMessageEnv

        with self.assertRaisesRegex(ValueError, "support model"):
            AxMessageEnv(make_agent, EXAMPLE, metric=exact, support=None)

    def test_dataset_batches_groups(self):
        from axllm.train.tinker import AxDataset

        dataset = AxDataset(make_agent, [EXAMPLE] * 3, metric=exact, support=Support(), groups_per_batch=2,
                            group_size=4, renderer=self.renderer, epochs=2)
        self.assertEqual(len(dataset), 4)
        self.assertEqual([len(dataset.get_batch(i)) for i in range(4)], [2, 1, 2, 1])
        with self.assertRaises(TypeError):
            AxDataset(self.program, [EXAMPLE], metric=exact, support=Support(), groups_per_batch=1,
                      group_size=1, renderer=self.renderer)

    def test_dataset_builder_reads_import_paths(self):
        from axllm.train.tinker import AxDatasetBuilder

        builder = AxDatasetBuilder(program="train_test:make_agent", examples="train_tinker_test:EXAMPLES",
                                   metric="train_test:exact", support="train_test:Support",
                                   model_name_for_tokenizer=MODEL, renderer_name="qwen3", groups_per_batch=1,
                                   group_size=2)
        train, test = asyncio.run(builder())
        self.assertIsNone(test)
        self.assertEqual(len(train), 2)
        self.assertIsInstance(train.support, Support)


EXAMPLES = [EXAMPLE, {"question": "What is 1 + 1?", "answer": "2"}]


@unittest.skipIf(MODEL is None, SKIP_REASON)
class TinkerSFTTest(unittest.TestCase):
    def test_only_the_reply_carries_weight(self):
        from axllm.train import rollout, sft_records
        from axllm.train.tinker import sft_dataset_builder

        program = make_agent()
        run = rollout(program, EXAMPLE, policy=lambda o: reply(program, PASSING), metric=exact, support=Support())
        rows = sft_records([run])
        self.assertEqual(len(rows), 1)
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as handle:
            handle.write(json.dumps(rows[0]) + "\n")
        train, _ = sft_dataset_builder(handle.name, MODEL, "qwen3", max_length=8192, batch_size=1)()
        datum = train.get_batch(0)[0]
        weights = datum.loss_fn_inputs["weights"]
        targets = datum.loss_fn_inputs["target_tokens"]
        weights = weights.to_numpy() if hasattr(weights, "to_numpy") else weights.data
        target_ids = targets.to_numpy() if hasattr(targets, "to_numpy") else targets.data
        trained = get_tokenizer(MODEL).decode([int(t) for t, w in zip(target_ids, weights) if w > 0])
        self.assertIn('"pythonCode"', trained)
        self.assertNotIn("What is 2 + 3", trained)


if __name__ == "__main__":
    unittest.main()

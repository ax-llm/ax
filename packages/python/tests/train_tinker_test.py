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

    try:
        # Inkling's renderer (tml_v0) writes a native tool call as its own
        # message part; its tokenizer is downloaded once and then cached.
        INKLING = get_tokenizer("thinkingmachines/Inkling-2-Mini:peft:65536:free")
        INKLING_RENDERER = renderers.get_renderer("tml_v0", tokenizer=INKLING)
    except Exception as inkling_error:  # pragma: no cover - environment dependent
        INKLING = None
        INKLING_SKIP = f"the Inkling tokenizer or renderer is unavailable: {inkling_error}"
    else:
        INKLING_SKIP = ""
except Exception as error:  # pragma: no cover - environment dependent
    MODEL = None
    INKLING = None
    SKIP_REASON = f"the Tinker cookbook or the tiny test model is unavailable: {error}"
    INKLING_SKIP = SKIP_REASON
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
            self.prompt_lengths = []
            self.sampled = []

        async def __call__(self, model_input, stop, *, max_tokens=None):
            self.calls += 1
            self.prompts.append(self.tokenizer.decode(model_input.to_ints()))
            self.prompt_lengths.append(model_input.length)
            text, reason = self.script(self.calls, self.prompts[-1])
            ids = self.tokenizer(text, add_special_tokens=False)["input_ids"]
            if reason != "length":
                ids = ids + list(self.stop)
            await asyncio.sleep(0.01)
            self.sampled.append(len(ids))
            return TokensWithLogprobs(tokens=ids, maybe_logprobs=[-0.5] * len(ids), stop_reason=reason)

    class MessageCompleter(TokenCompleter):
        """Answers call n with messages[n] (the last one after that), in the renderer's own tokens."""

        def __init__(self, renderer, *messages):
            # What a model samples after a generation prompt: the rendered
            # conversation with the message, less the prompt without it.
            prompt = [{"role": "user", "content": "x"}]
            start = renderer.build_generation_prompt(prompt).to_ints()
            self.tokens = []
            for message in messages:
                whole = renderer.build_supervised_example(prompt + [message])[0].to_ints()
                assert whole[: len(start)] == start
                self.tokens.append(whole[len(start):])
            self.calls = 0

        async def __call__(self, model_input, stop, *, max_tokens=None):
            tokens = self.tokens[min(self.calls, len(self.tokens) - 1)]
            self.calls += 1
            await asyncio.sleep(0.01)
            return TokensWithLogprobs(tokens=list(tokens), maybe_logprobs=[-0.5] * len(tokens), stop_reason="stop")

    def tool_call(name, arguments):
        from tinker_cookbook.renderers.base import ToolCall

        return {"role": "assistant", "content": "",
                "tool_calls": [ToolCall(function=ToolCall.FunctionBody(name=name, arguments=arguments))]}

from train_test import EXAMPLE, REFUSED, Support, exact, make_agent, reply  # noqa: E402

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
            return (REFUSED if call == 1 else explore), "stop"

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

    def test_a_run_graded_at_reset_scores_samples_nothing_and_evaluates(self):
        from tinker_cookbook.rl.metric_util import RLTestSetEvaluator

        from axllm.train.remote import RemoteAgent, StepServer
        from axllm.train.tinker import AxDataset, AxGroupBuilder

        def run(client, example, options):
            # The server refuses the task at reset: graded, no model call.
            return {"prediction": {"answer": "refused"}, "score": 1.0, "info": {"passed": True}}

        server = StepServer(make_agent, run=run, support=Support())
        remote = RemoteAgent(server.start())
        self.addCleanup(server.stop)
        builder = AxGroupBuilder(program=remote, example=EXAMPLE, metric=None, support=None, group_size=2,
                                 renderer=self.renderer)
        policy = ScriptedCompleter(self.tokenizer, self.renderer,
                                   lambda call, prompt: (reply(self.program, PASSING), "stop"))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0, 1.0])
        self.assertEqual(policy.calls, 0)
        self.assertEqual(assemble_training_data([group], compute_advantages([group]))[0], [])
        self.assertEqual(server._open, {})
        # The cookbook's evaluation of such a test set.
        test = AxDataset(remote, [EXAMPLE, EXAMPLE], metric=None, support=None, groups_per_batch=2, group_size=2,
                         renderer=self.renderer)
        metrics = asyncio.run(RLTestSetEvaluator(test, max_tokens=64).eval_token_completer(policy))
        self.assertEqual(metrics["test/env/all/reward/total"], 1.0)
        self.assertEqual(policy.calls, 0)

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

    def test_without_a_support_model_an_untrained_stage_fails_the_run(self):
        # Tinker samples only the policy: the agent's distiller is not trained
        # here and has no support model, so the run stops on its first call.
        from axllm.train.tinker import AxMessageEnv

        env = AxMessageEnv(make_agent, EXAMPLE, metric=exact, support=None)
        with self.assertRaisesRegex(ValueError, "support model"):
            asyncio.run(env.initial_observation())

    def test_an_axgen_trains_without_a_support_model(self):
        # An AxGen's only call is its own stage, so nothing needs support.
        from axllm import ax
        from axllm.train.tinker import AxGroupBuilder

        builder = AxGroupBuilder(program=lambda: ax("question:string -> answer:string"), example=EXAMPLE,
                                 metric=exact, support=None, group_size=2, renderer=self.renderer)
        policy = ScriptedCompleter(self.tokenizer, self.renderer, lambda call, prompt: ("Answer: 5", "stop"))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0, 1.0])
        self.assertEqual([len(traj.transitions) for traj in group.trajectories_G], [1, 1])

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
        builder = AxDatasetBuilder(program="train_test:make_agent", examples="train_tinker_test:EXAMPLES",
                                   metric="train_test:exact", support="train_test:Support",
                                   model_name_for_tokenizer=MODEL, renderer_name="qwen3", groups_per_batch=1,
                                   group_size=2, max_turns=4, retries=2, concurrency=3, tag_fields=("answer",),
                                   reply_of="axllm.train.tinker:reply_of",
                                   group_builder="train_tinker_test:TaggedGroupBuilder",
                                   message_env_cls="axllm.train.tinker:AxMessageEnv",
                                   env_factory="axllm.train.tinker:AxEnv")
        [group] = asyncio.run(builder())[0].get_batch(0)
        self.assertEqual(type(group).__name__, "TaggedGroupBuilder")
        self.assertEqual((group.max_turns, group.retries, group.concurrency), (4, 2, 3))
        self.assertEqual(group.logging_tags(), ["axllm", "5"])
        [env, _] = asyncio.run(group.make_envs())
        self.assertEqual((env.message_env.max_turns, env.message_env.retries, env.message_env.concurrency),
                         (4, 2, 3))

    def builder(self, **options):
        from axllm.train.tinker import AxGroupBuilder

        options.setdefault("metric", exact)
        options.setdefault("support", Support())
        options.setdefault("program", make_agent)
        options.setdefault("group_size", 1)
        options.setdefault("renderer", self.renderer)
        return AxGroupBuilder(example=EXAMPLE, **options)

    def executor_turns(self, builder):
        return [[turn for turn in inner.episode.run.turns if turn.stage == "executor"]
                for inner in builder._made if inner.episode.run is not None]

    def tool_calls_reach_the_agent(self, renderer):
        """A call to another tool is refused; a call to the output function is the reply."""
        passing = reply(self.program, PASSING)
        lookup = json.dumps({"name": "lookup", "arguments": {"q": "2 + 3"}})
        builder = self.builder(renderer=renderer)
        policy = MessageCompleter(renderer, tool_call("lookup", '{"q": "2 + 3"}'),
                                  tool_call("__axOutput", passing))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0])
        [turns] = self.executor_turns(builder)
        self.assertEqual([(turn.reply, turn.accepted) for turn in turns], [(lookup, False), (passing, True)])
        self.assertEqual(episode_threads(), [])

    def test_native_tool_calls_reach_the_agent(self):
        self.tool_calls_reach_the_agent(self.renderer)

    @unittest.skipIf(INKLING is None, INKLING_SKIP)
    def test_native_tool_calls_reach_the_agent_through_inklings_renderer(self):
        self.tool_calls_reach_the_agent(INKLING_RENDERER)

    def test_reply_of(self):
        from axllm.train.tinker import reply_of

        text = {"role": "assistant", "content": [{"type": "thinking", "thinking": "hmm"},
                                                 {"type": "text", "text": "the reply"}]}
        self.assertEqual(reply_of(text), "the reply")
        output = {**tool_call("__axOutput", ' {"pythonCode": "x"} '), "content": "Here it is:"}
        self.assertEqual(reply_of(output), '{"pythonCode": "x"}')
        self.assertEqual(reply_of(tool_call("__finalResult", '{"a": 1}')), '{"a": 1}')
        other = {**tool_call("lookup", "not json"), "content": "Looking."}
        self.assertEqual(reply_of(other), 'Looking.\n{"name": "lookup", "arguments": "not json"}')

    def test_replies_carry_their_token_counts(self):
        passing = reply(self.program, PASSING)
        builder = self.builder()
        policy = ScriptedCompleter(self.tokenizer, self.renderer,
                                   lambda call, prompt: (REFUSED if call == 1 else passing, "stop"))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0])
        [turns] = self.executor_turns(builder)
        self.assertEqual([turn.completion.prompt_tokens for turn in turns], policy.prompt_lengths)
        self.assertEqual([turn.completion.completion_tokens for turn in turns], policy.sampled)
        self.assertTrue(all(count > 0 for count in policy.prompt_lengths + policy.sampled))

    def test_max_turns_stops_a_run_that_does_not_finish(self):
        explore = reply(self.program, "lookup()")
        builder = self.builder(group_size=2, max_turns=2, error_score=-1.0)
        policy = ScriptedCompleter(self.tokenizer, self.renderer, lambda call, prompt: (explore, "stop"))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [-1.0, -1.0])
        self.assertEqual(policy.calls, 4)
        for trajectory in group.trajectories_G:
            self.assertEqual(len(trajectory.transitions), 2)
            self.assertEqual(trajectory.transitions[-1].metrics["axllm/turn_cap"], 1.0)
            self.assertEqual(trajectory.transitions[-1].metrics["stop/max_turns"], 1.0)
        self.assertEqual(episode_threads(), [])

    def test_a_lost_episode_is_played_again_with_the_env_classes_given(self):
        from axllm.train.remote import EpisodeGone
        from axllm.train.tinker import AxEnv, AxMessageEnv

        lost = []
        made = []

        class LosesOnce(AxMessageEnv):
            async def step(self, message):
                if not lost:
                    lost.append(self)
                    await self.abandon()
                    raise EpisodeGone(410, "episode_gone", "reclaimed")
                return await super().step(message)

        class CountingEnv(AxEnv):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                made.append(self)

        passing = reply(self.program, PASSING)
        builder = self.builder(group_size=2, retries=1, message_env_cls=LosesOnce, env_factory=CountingEnv)
        self.assertEqual(builder.rollout_strategy().max_retries, 2)
        policy = ScriptedCompleter(self.tokenizer, self.renderer, lambda call, prompt: (passing, "stop"))
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0, 1.0])
        self.assertEqual(len(lost), 1)
        self.assertEqual(len(group.rollout_errors), 1)
        self.assertEqual(group.rollout_errors[0].error_type, "EpisodeGone")
        self.assertTrue(all(isinstance(inner, LosesOnce) for inner in builder._made))
        self.assertGreaterEqual(len(made), 3)
        self.assertEqual(episode_threads(), [])

    def test_without_retries_a_lost_episode_fails_the_group(self):
        from axllm.train.remote import EpisodeGone
        from axllm.train.tinker import AxMessageEnv

        class Loses(AxMessageEnv):
            async def step(self, message):
                await self.abandon()
                raise EpisodeGone(410, "episode_gone", "reclaimed")

        builder = self.builder(message_env_cls=Loses)
        self.assertIsNone(builder.rollout_strategy())
        policy = ScriptedCompleter(self.tokenizer, self.renderer,
                                   lambda call, prompt: (reply(self.program, PASSING), "stop"))
        with self.assertRaises(EpisodeGone):
            asyncio.run(do_group_rollout(builder, policy))

    def remote(self, **options):
        from axllm.train.remote import RemoteAgent, StepServer

        server = StepServer(make_agent, metric=exact, support=Support(), **options)
        remote = RemoteAgent(server.start())
        self.addCleanup(server.stop)
        return server, remote

    def test_open_runs_default_to_the_servers_capacity(self):
        server, remote = self.remote(capacity=1)
        builder = self.builder(program=remote, metric=None, support=None, group_size=3)
        policy = ScriptedCompleter(self.tokenizer, self.renderer,
                                   lambda call, prompt: (reply(self.program, PASSING), "stop"))
        # Three runs on a one-slot server, no retries: none is refused (503),
        # since only one is open at a time.
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0, 1.0, 1.0])
        self.assertEqual([inner.attempts for inner in builder._made], [1, 1, 1])
        self.assertEqual(server._open, {})

    def test_a_start_refused_for_capacity_is_tried_again(self):
        from axllm.train.remote import NoCapacity

        server, remote = self.remote(capacity=1)
        policy = ScriptedCompleter(self.tokenizer, self.renderer,
                                   lambda call, prompt: (reply(self.program, PASSING), "stop"))
        # concurrency=0 lifts the cap, so the second start meets a full server.
        builder = self.builder(program=remote, metric=None, support=None, group_size=2, concurrency=0,
                               retries=8, retry_backoff=0.05)
        group = asyncio.run(do_group_rollout(builder, policy))
        self.assertEqual(group.get_total_rewards(), [1.0, 1.0])
        self.assertEqual(sorted(inner.attempts > 1 for inner in builder._made), [False, True])
        uncapped = self.builder(program=remote, metric=None, support=None, group_size=2, concurrency=0)
        with self.assertRaises(NoCapacity):
            asyncio.run(do_group_rollout(uncapped, policy))
        self.assertEqual(server._open, {})

    def test_logging_tags_come_from_the_example(self):
        from axllm.train.tinker import AxGroupBuilder

        builder = AxGroupBuilder(program=make_agent, example={**EXAMPLE, "category": "math"}, metric=exact,
                                 support=Support(), group_size=1, renderer=self.renderer, tag="train",
                                 tag_fields=("category", "missing"))
        self.assertEqual(builder.logging_tags(), ["axllm", "train", "math"])
        self.assertEqual(self.builder().logging_tags(), ["axllm"])

    def test_dataset_passes_options_to_its_group_builder(self):
        from axllm.train.tinker import AxDataset, AxGroupBuilder

        class MyBuilder(AxGroupBuilder):
            pass

        dataset = AxDataset(make_agent, [EXAMPLE], metric=exact, support=Support(), groups_per_batch=1,
                            group_size=2, renderer=self.renderer, group_builder_cls=MyBuilder, max_turns=3,
                            retries=1, tag_fields=["category"], stages=["executor"])
        [built] = dataset.get_batch(0)
        self.assertIsInstance(built, MyBuilder)
        self.assertEqual((built.max_turns, built.retries, built.tag_fields, built.stages),
                         (3, 1, ("category",), ("executor",)))
        with self.assertRaisesRegex(TypeError, "max_turn"):
            AxDataset(make_agent, [EXAMPLE], metric=exact, support=Support(), groups_per_batch=1,
                      group_size=2, renderer=self.renderer, max_turn=3)


EXAMPLES = [EXAMPLE, {"question": "What is 1 + 1?", "answer": "2"}]

if MODEL is not None:
    from axllm.train.tinker import AxGroupBuilder as _AxGroupBuilder

    class TaggedGroupBuilder(_AxGroupBuilder):
        """A group builder of your own, named by import path."""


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

    def test_a_file_smaller_than_one_batch_is_refused(self):
        from axllm.train.tinker import sft_dataset_builder

        row = {"messages": [{"role": "user", "content": "q"}, {"role": "assistant", "content": "a"}]}
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as handle:
            handle.write((json.dumps(row) + "\n") * 3)
        self.addCleanup(os.unlink, handle.name)
        with self.assertRaisesRegex(ValueError, "3 records, fewer than batch_size=32"):
            sft_dataset_builder(handle.name, MODEL, "qwen3")
        train, _ = sft_dataset_builder(handle.name, MODEL, "qwen3", max_length=8192, batch_size=3)()
        self.assertEqual(len(train), 1)


if __name__ == "__main__":
    unittest.main()

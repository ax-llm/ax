"""axllm.train.tinker_sdk against stand-in Tinker clients and the real SDK types.

Tinker sampling and training are paid, so the clients are stand-ins: a
sampler that writes scripted replies in real tokens, and a trainer that
records what it was sent. Everything they hand back is the SDK's own type
(``SampleResponse``, ``SampledSequence``, ``ForwardBackwardOutput``,
``OptimStepResponse``, ``SaveWeightsForSamplerResponse``), wrapped in the
SDK's own future, and every ``forward_backward`` request is encoded to the
wire format with the SDK's own proto conversion. The renderer, the tokenizer
and the datum builders are the cookbook's; the agents are real Ax agents
whose parser reads every reply.

Skipped unless the Tinker SDK, the cookbook and the tiny test model are
installed (``pip install axllm[tinker]``). The cut-off tests also use the
tokenizer and ``tml_v0`` renderer of Tinker's free Inkling model, and are
skipped without them.
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
import unittest
import warnings
from concurrent.futures import Future

sys.path.insert(0, os.path.dirname(__file__))

try:
    import numpy as np
    import tinker
    from huggingface_hub import snapshot_download
    from tinker import types
    from tinker.lib.public_interfaces.api_future import AwaitableConcurrentFuture
    from tinker.proto.request_conv import forward_backward_request_to_proto
    from tinker_cookbook import renderers
    from tinker_cookbook.renderers import TrainOnWhat
    from tinker_cookbook.supervised.common import datum_from_model_input_weights
    from tinker_cookbook.tokenizer_utils import get_tokenizer

    MODEL = snapshot_download("trl-internal-testing/tiny-Qwen2ForCausalLM-2.5", local_files_only=True)
except Exception as error:  # pragma: no cover - environment dependent
    MODEL = None
    SKIP_REASON = f"the Tinker SDK, the cookbook or the tiny test model is unavailable: {error}"
else:
    SKIP_REASON = ""

INKLING = "thinkingmachines/Inkling-2-Mini:peft:65536:free"
try:
    INKLING_TOKENIZER = get_tokenizer(INKLING)
except Exception as error:  # pragma: no cover - environment dependent
    INKLING_TOKENIZER = None
    INKLING_SKIP_REASON = f"the Inkling tokenizer is unavailable: {error}"
else:
    INKLING_SKIP_REASON = ""

from train_test import EXAMPLE, Support, exact, make_agent, reply  # noqa: E402

PASSING = "final('answer', {'answer': '5'})"


def done(value):
    """``value`` in the SDK's own future, already resolved."""
    future = Future()
    future.set_result(value)
    return AwaitableConcurrentFuture(future)


class ScriptedSampler:
    """Stands in for ``tinker.SamplingClient``: ``script(prompt_text)`` gives (reply, stop reason)."""

    def __init__(self, tokenizer, renderer, script, base_model=None):
        self.tokenizer = tokenizer
        self.stop = list(renderer.get_stop_sequences())
        self.script = script
        self.base_model = base_model
        self.requests = []
        self._lock = threading.Lock()

    def sample(self, prompt, num_samples, sampling_params, **options):
        text = self.tokenizer.decode(prompt.to_ints())
        with self._lock:
            self.requests.append((prompt, num_samples, sampling_params))
            index = len(self.requests)
        reply_text, reason = self.script(text)
        ids = self.tokenizer(reply_text, add_special_tokens=False)["input_ids"]
        if reason == "stop":
            ids = ids + self.stop
        logprobs = np.array([-0.25 - 0.01 * (i % 7) for i in range(len(ids))], dtype=np.float32)
        sequence = types.SampledSequence(stop_reason=reason, sequence_id=f"seq-{index}",
                                         tokens_np=np.array(ids, dtype=np.int32), logprobs_np=logprobs)
        return done(types.SampleResponse(sequences=[sequence]))

    def get_base_model(self):
        return self.base_model


class ScriptedTrainer:
    """Stands in for ``tinker.TrainingClient``: records requests, returns the SDK's response types."""

    def __init__(self, sampler):
        self.sampler = sampler
        self.calls = []
        self.wire = []

    def forward_backward(self, data, loss_fn, loss_fn_config=None):
        request = types.ForwardBackwardRequest(
            forward_backward_input=types.ForwardBackwardInput(data=data, loss_fn=loss_fn,
                                                              loss_fn_config=loss_fn_config),
            model_id="scripted-model", seq_id=len(self.calls) + 1)
        self.wire.append(forward_backward_request_to_proto(request).SerializeToString())
        self.calls.append(("forward_backward", data, loss_fn, loss_fn_config))
        outputs = [{"logprobs": tinker.TensorData.from_numpy(
            np.full(len(datum.loss_fn_inputs["target_tokens"].tolist()), -0.5, dtype=np.float32))} for datum in data]
        return done(types.ForwardBackwardOutput(loss_fn_output_type="scripted", loss_fn_outputs=outputs,
                                                metrics={"loss:sum": 1.5}))

    def optim_step(self, optim_params=None, *, adam_params=None):
        self.calls.append(("optim_step", optim_params or adam_params))
        return done(types.OptimStepResponse(metrics={"optim/scripted": 1.0}))

    def save_weights_and_get_sampling_client(self, name=None, **options):
        self.calls.append(("save_weights_and_get_sampling_client",))
        return done(self.sampler)

    def save_weights_for_sampler(self, name, **options):
        self.calls.append(("save_weights_for_sampler", name))
        return done(types.SaveWeightsForSamplerResponse(path=f"tinker://scripted-run/sampler_weights/{name}"))

    def called(self, name):
        return [call for call in self.calls if call[0] == name]


class ScriptedService:
    """Stands in for ``tinker.ServiceClient``."""

    def __init__(self, sampler):
        self.sampler = sampler
        self.paths = []

    def create_sampling_client(self, model_path=None, base_model=None, **options):
        self.paths.append(model_path)
        return done(self.sampler)


def agent_script(program, answers=None):
    """Answers every stage from the prompt: the executor with ``answers(question)``."""

    def script(prompt):
        if "Executor Request" in prompt:
            question = re.findall(r"Question: (What is [^?]*\?)", prompt)[-1]
            answer = answers(question) if answers else "5"
            return reply(program, f"final('answer', {{'answer': '{answer}'}})"), "stop"
        if "Context Data" in prompt:
            found = re.findall(r'"answer": "([^"]*)"', prompt)
            return f"Answer: {found[-1] if found else 'unknown'}", "stop"
        return json.dumps({"pythonCode": "final('Answer the question', {})"}), "stop"

    return script


def as_list(tensor):
    return [float(value) for value in tensor.tolist()]


class TokenSampler:
    """Stands in for ``tinker.SamplingClient``: answers each call with the next (token ids, stop reason)."""

    def __init__(self, replies):
        self.replies = iter(replies)
        self.requests = []

    def sample(self, prompt, num_samples, sampling_params, **options):
        self.requests.append((prompt, num_samples, sampling_params))
        ids, reason = next(self.replies)
        sequence = types.SampledSequence(stop_reason=reason, sequence_id=f"seq-{len(self.requests)}",
                                         tokens_np=np.array(ids, dtype=np.int32),
                                         logprobs_np=np.full(len(ids), -0.2, dtype=np.float32))
        return done(types.SampleResponse(sequences=[sequence]))


def trained_text(tokenizer, datum):
    """The tokens a datum carries an advantage on, decoded."""
    advantages = datum.loss_fn_inputs["advantages"].tolist()
    targets = datum.loss_fn_inputs["target_tokens"].tolist()
    return tokenizer.decode([int(t) for t, a in zip(targets, advantages) if a])


@unittest.skipIf(MODEL is None, SKIP_REASON)
class TinkerSdkTest(unittest.TestCase):
    def setUp(self):
        self.tokenizer = get_tokenizer(MODEL)
        self.renderer = renderers.get_renderer("qwen3", tokenizer=self.tokenizer)
        self.program = make_agent()

    def sampler(self, script, **options):
        return ScriptedSampler(self.tokenizer, self.renderer, script, **options)

    def test_policy_completion_is_the_sample(self):
        from axllm.train import Observation
        from axllm.train.tinker_sdk import TinkerPolicy

        sampler = self.sampler(lambda prompt: ("five", "stop"))
        policy = TinkerPolicy(done(sampler), self.renderer, max_tokens=64, temperature=0.7)
        messages = [{"role": "system", "content": "Be brief."}, {"role": "user", "content": "2 + 3?"}]
        completion = policy(Observation(identity={"stage": "executor"}, messages=messages))
        prompt, num_samples, params = sampler.requests[0]
        self.assertEqual(completion.text, "five")
        self.assertEqual(completion.prompt_ids, self.renderer.build_generation_prompt(messages).to_ints())
        self.assertEqual(completion.prompt_ids, prompt.to_ints())
        expected = self.tokenizer("five", add_special_tokens=False)["input_ids"] + sampler.stop
        self.assertEqual(completion.completion_ids, expected)
        self.assertEqual(len(completion.logprobs), len(expected))
        self.assertAlmostEqual(completion.logprobs[1], -0.26, places=5)
        self.assertEqual((completion.prompt_tokens, completion.completion_tokens), (len(prompt.to_ints()), len(expected)))
        self.assertEqual(completion.extra["sequence_id"], "seq-1")
        self.assertIsInstance(params, types.SamplingParams)
        self.assertEqual((num_samples, params.max_tokens, params.temperature, list(params.stop)),
                         (1, 64, 0.7, sampler.stop))

    def test_tinker_ai_serves_ax_gen_and_reports_usage(self):
        from axllm import ax
        from axllm.train.tinker_sdk import TinkerAI

        sampler = self.sampler(lambda prompt: ("Answer: 5", "stop"))
        ai = TinkerAI(sampler, self.renderer, max_tokens=32)
        result = ax("question:string -> answer:string").forward(ai, {"question": "What is 2 + 3?"})
        self.assertEqual(result["answer"], "5")
        self.assertEqual(sampler.requests[0][2].max_tokens, 32)
        self.assertEqual(sampler.requests[0][2].temperature, 0.0)
        usage = ai.last_model_usage["tokens"]
        self.assertEqual(usage["promptTokens"], len(sampler.requests[0][0].to_ints()))
        self.assertGreater(usage["completionTokens"], 0)
        self.assertIn("What is 2 + 3?", self.tokenizer.decode(sampler.requests[0][0].to_ints()))

        response = ai.chat({"chat_prompt": [{"role": "user", "content": "hi"}],
                            "model_config": {"maxTokens": 8, "temperature": 0.5}})
        self.assertEqual((sampler.requests[-1][2].max_tokens, sampler.requests[-1][2].temperature), (8, 0.5))
        self.assertEqual(response["results"][0]["finish_reason"], "stop")
        cut = TinkerAI(self.sampler(lambda prompt: ("Answer:", "length")), self.renderer)
        self.assertEqual(cut.chat({"chat_prompt": [{"role": "user", "content": "hi"}]})["results"][0]["finish_reason"],
                         "length")

    def test_tinker_ai_runs_an_agent_alone(self):
        from axllm.train.tinker_sdk import TinkerAI

        sampler = self.sampler(agent_script(self.program))
        prediction = self.program.forward(TinkerAI(sampler, self.renderer), {"question": "What is 2 + 3?"})
        self.assertEqual(prediction["answer"], "5")
        # Distiller, executor, responder: all sampled from the one model.
        self.assertEqual(len(sampler.requests), 3)

    def test_an_agent_asks_again_after_a_cut_off_reply(self):
        from axllm.train import rollout
        from axllm.train.tinker_sdk import TinkerAI, TinkerPolicy, run_datums

        def cut_once(script):
            state = {"cut": False}

            def answer(prompt):
                if "Executor Request" in prompt and not state["cut"]:
                    state["cut"] = True
                    return "<think>\nThe user asks for 2 + 3, so the", "length"
                return script(prompt)

            return answer

        # As an Ax client: the cut-off executor reply is asked again, and the agent finishes.
        sampler = self.sampler(cut_once(agent_script(self.program)))
        prediction = self.program.forward(TinkerAI(sampler, self.renderer), {"question": "What is 2 + 3?"})
        self.assertEqual(prediction["answer"], "5")
        self.assertEqual(len(sampler.requests), 4)  # distiller, executor cut off, executor again, responder

        # As a training policy: the cut-off turn is refused without a correction and is still trained.
        run = rollout(make_agent(), EXAMPLE, policy=TinkerPolicy(self.sampler(cut_once(agent_script(self.program))),
                                                                 self.renderer), metric=exact)
        self.assertEqual(run.score, 1.0)
        executor = [turn for turn in run.turns if turn.stage == "executor"]
        self.assertEqual([turn.accepted for turn in executor], [False, True])
        self.assertIsNone(executor[0].correction)
        cut = executor[0].completion
        self.assertEqual((cut.text, cut.finish_reason, cut.extra["partial_text"]), ("", "length", ""))
        self.assertEqual(self.tokenizer.decode(cut.completion_ids), "<think>\nThe user asks for 2 + 3, so the")
        # Asked again with the same prompt, so the cut-off reply is a datum of its own.
        data = run_datums(run, 1.0)
        self.assertEqual(len(data), 2)
        self.assertEqual(trained_text(self.tokenizer, data[0]), "<think>\nThe user asks for 2 + 3, so the")

    def test_reply_of_reads_native_tool_calls(self):
        from axllm.train.tinker_sdk import reply_of

        def call(name, arguments):
            return {"type": "function", "function": {"name": name, "arguments": arguments}}

        text = [{"type": "thinking", "thinking": "Plan."}, {"type": "text", "text": "Done."}]
        self.assertEqual(reply_of({"role": "assistant", "content": text}), "Done.")
        output = {"role": "assistant", "content": text, "tool_calls": [call("__axOutput", ' {"answer": "5"} ')]}
        self.assertEqual(reply_of(output), '{"answer": "5"}')
        both = {"role": "assistant", "content": "", "tool_calls": [call("lookup", '{"id": 1}'),
                                                                     call("__axOutput", {"answer": "5"})]}
        self.assertEqual(reply_of(both), '{"answer": "5"}')
        other = {"role": "assistant", "content": "", "tool_calls": [call("lookup", "not json")]}
        self.assertEqual(json.loads(reply_of(other)), {"name": "lookup", "arguments": "not json"})

    def test_unparsed_replies_lose_special_tokens_and_thinking(self):
        from axllm.train.tinker_sdk import _visible_text

        class Pieces:
            """A tokenizer whose token ids are indexes into a list of pieces."""

            def __init__(self, *pieces):
                self.pieces = pieces

            def decode(self, ids):
                return "".join(self.pieces[i] for i in ids)

        tokens = Pieces("<s>", "<think>", "</think>", "Plan it.", "Answer: 5", "\n")
        special = {0, 1, 2}.__contains__
        self.assertEqual(_visible_text([0, 1, 3, 2, 5, 4, 0], tokens, special), "Answer: 5")
        self.assertEqual(_visible_text([0, 1, 3], tokens, special), "")  # thinking cut off
        # A thinking block written as text rather than special tokens, closed or cut off.
        text = Pieces("<think>\nPlan it.", "</think>\n\nAnswer: 5")
        self.assertEqual(_visible_text([0, 1], text, lambda token: False), "Answer: 5")
        self.assertEqual(_visible_text([0], text, lambda token: False), "")

    def test_sft_datums_are_the_cookbooks_with_weight_on_the_reply(self):
        from axllm.train import rollout, sft_records
        from axllm.train.tinker_sdk import sft_datums

        run = rollout(self.program, EXAMPLE, policy=lambda o: reply(self.program, PASSING), metric=exact,
                      support=Support())
        rows = sft_records([run], prompt_completion=True)
        [datum] = sft_datums(rows, self.renderer)
        messages = rows[0]["prompt"] + rows[0]["completion"]
        model_input, weights = self.renderer.build_supervised_example(
            messages, train_on_what=TrainOnWhat.LAST_ASSISTANT_MESSAGE)
        expected = datum_from_model_input_weights(model_input, weights, reduction="mean")
        self.assertEqual(datum.model_input.to_ints(), expected.model_input.to_ints())
        self.assertEqual(set(datum.loss_fn_inputs), {"weights", "target_tokens"})
        for key in ("weights", "target_tokens"):
            self.assertEqual(datum.loss_fn_inputs[key].tolist(), expected.loss_fn_inputs[key].tolist())
        targets = datum.loss_fn_inputs["target_tokens"].tolist()
        trained = [int(t) for t, w in zip(targets, datum.loss_fn_inputs["weights"].tolist()) if w > 0]
        # The qwen3 renderer writes an empty thinking block before a reply without one.
        text = self.tokenizer.decode(trained)
        self.assertTrue(text.endswith(reply(self.program, PASSING) + "<|im_end|>"), text)
        self.assertNotIn("What is 2 + 3", text)
        self.assertAlmostEqual(sum(datum.loss_fn_inputs["weights"].tolist()), 1.0, places=5)
        # The same rows in messages form train the same tokens.
        [same] = sft_datums(sft_records([run]), self.renderer)
        self.assertEqual(same.loss_fn_inputs["weights"].tolist(), datum.loss_fn_inputs["weights"].tolist())
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            self.assertEqual(sft_datums(rows, self.renderer, max_length=50), [])
        self.assertTrue(any("max_length" in str(w.message) for w in caught))

    def test_sft_train_steps_and_saves(self):
        from axllm.train import rollout, sft_records
        from axllm.train.tinker_sdk import sft_train

        runs = [rollout(self.program, example, policy=lambda o, a=example["answer"]: reply(
            self.program, f"final('answer', {{'answer': '{a}'}})"), metric=exact, support=Support())
            for example in [EXAMPLE, {"question": "What is 1 + 1?", "answer": "2"},
                            {"question": "What is 2 + 2?", "answer": "4"}]]
        rows = sft_records(runs, min_score=1.0, prompt_completion=True)
        trainer = ScriptedTrainer(None)
        seen = []
        result = sft_train(trainer, rows, self.renderer, epochs=2, batch_size=2, learning_rate=2e-4,
                           save_as="sft-final", on_step=seen.append)
        self.assertEqual([step["datums"] for step in result.steps], [2, 1, 2, 1])
        self.assertEqual(seen, result.steps)
        backward = trainer.called("forward_backward")
        self.assertEqual({call[2] for call in backward}, {"cross_entropy"})
        self.assertEqual(len(trainer.wire), 4)
        optim = trainer.called("optim_step")
        self.assertIsInstance(optim[0][1], types.AdamParams)
        self.assertEqual((optim[0][1].learning_rate, optim[0][1].beta2, optim[0][1].eps), (2e-4, 0.95, 1e-8))
        # Every call is a forward_backward then its optim_step.
        self.assertEqual([call[0] for call in trainer.calls[:4]],
                         ["forward_backward", "optim_step", "forward_backward", "optim_step"])
        first = result.steps[0]
        self.assertAlmostEqual(first["train_mean_nll"], 0.5, places=5)
        self.assertEqual(first["loss:sum"], 1.5)
        self.assertEqual(first["optim/scripted"], 1.0)
        self.assertGreater(first["tokens"], first["loss_tokens"])
        self.assertGreater(first["loss_tokens"], 0)
        self.assertEqual(result.checkpoint, "tinker://scripted-run/sampler_weights/sft-final")

    def test_run_datums_hold_the_sampled_tokens_at_the_runs_advantage(self):
        from axllm.train import rollout
        from axllm.train.tinker_sdk import TinkerPolicy, run_datums

        replies = iter([json.dumps({"answer": "5"}), reply(self.program, "lookup()"), reply(self.program, PASSING)])
        sampler = self.sampler(lambda prompt: (next(replies), "stop"))
        run = rollout(self.program, EXAMPLE, policy=TinkerPolicy(sampler, self.renderer), metric=exact,
                      support=Support())
        self.assertEqual(run.score, 1.0)
        turns = run.trained_turns
        self.assertEqual([turn.accepted for turn in turns], [False, True, True])
        data = run_datums(run, 0.25)
        # The retry after the refused reply extends its prompt (one datum); the
        # executor's next turn is rendered afresh (a second datum).
        self.assertEqual(len(data), 2)
        first, second = turns[0].completion, turns[2].completion
        full = second.prompt_ids + second.completion_ids
        datum = data[1]
        self.assertEqual(datum.model_input.to_ints(), full[:-1])
        self.assertEqual(datum.loss_fn_inputs["target_tokens"].tolist(), full[1:])
        prompt_len = len(second.prompt_ids)
        self.assertEqual(as_list(datum.loss_fn_inputs["mask"]),
                         [0.0] * (prompt_len - 1) + [1.0] * len(second.completion_ids))
        self.assertEqual(as_list(datum.loss_fn_inputs["advantages"]),
                         [0.0] * (prompt_len - 1) + [0.25] * len(second.completion_ids))
        self.assertEqual(as_list(datum.loss_fn_inputs["logprobs"])[prompt_len - 1:],
                         [float(np.float32(v)) for v in second.logprobs])
        # The merged datum trains both sampled replies and masks the correction between them.
        merged = data[0]
        mask = as_list(merged.loss_fn_inputs["mask"])
        self.assertEqual(sum(mask), len(first.completion_ids) + len(turns[1].completion_ids))
        trained = [t for t, m in zip(merged.loss_fn_inputs["target_tokens"].tolist(), mask) if m]
        self.assertEqual(trained, first.completion_ids + turns[1].completion_ids)
        # Provenance from the sampled sequence ids, as the cookbook records it.
        self.assertIsNotNone(merged.loss_fn_input_spans)

    def test_sampling_cost_includes_helpers_outside_the_loss(self):
        from axllm import ax
        from axllm.train.tinker_sdk import grpo_train
        class WithHelper:
            def forward(self, client, values, options):
                client.chat({"chat_prompt": [{"role": "user", "content": "helper"}]}, {})
                return ax("question:string -> answer:number").forward(client, values, options)

        sampler = self.sampler(lambda _: ("Answer: 5", "stop"))
        result = grpo_train(ScriptedTrainer(sampler), lambda: WithHelper(), [{"question": "Count?"}],
                            metric=lambda _: 1, renderer=self.renderer, group_size=2,
                            concurrency=1, stages=("gen",))
        actual = sum(prompt.length for prompt, _, _ in sampler.requests)
        report = result.report(rates=(1, 0))
        self.assertEqual(report["policy_calls"], 4)
        self.assertLess(report["prompt_tokens"], actual)
        self.assertEqual(report["policy_prompt_tokens"], actual)
        self.assertEqual(report["sampling_cost"], actual / 1_000_000)

    def test_remote_held_out_cases_never_reach_the_sampler(self):
        from axllm.train import scenarios
        from axllm.train.remote import RemoteAgent, StepServer
        from axllm.train.tinker_sdk import grpo_train

        host = StepServer(make_agent, metric=exact, support=Support(), capacity=1)
        self.addCleanup(host.stop)
        remote = RemoteAgent(host.start())
        sampler = self.sampler(agent_script(self.program))
        trainer = ScriptedTrainer(sampler)
        for split in ("validation", "test"):
            with self.assertRaisesRegex(ValueError, "train split"):
                grpo_train(trainer, remote, scenarios(split, count=1), metric=None,
                           renderer=self.renderer, group_size=2, steps=1)
        self.assertEqual(sampler.requests, [])
        self.assertFalse(trainer.called("optim_step"))
        # Generic mappings still train. One advertised slot serializes the group.
        result = grpo_train(trainer, remote, [EXAMPLE], renderer=self.renderer, group_size=2, steps=1)
        self.assertEqual(result.steps[0]["policy_calls"], 2)

    def test_environment_training_uses_the_next_difficulty_and_only_verified_sft(self):
        from axllm.train import environment, Curriculum
        from axllm import ax
        levels = []

        def setup(case):
            levels.append(case["difficulty"])
            return {}

        env = environment(count=1, setup=setup, stages=("gen",),
                          generate_task=lambda world, case: ({"question": "Two plus three?"}, 5),
                          program=lambda world: ax("question:string -> answer:number"),
                          verify=lambda prediction, expected, **kw: {"correct": prediction["answer"] == expected})
        answers = iter(["5", "5", "5", "4"])
        trainer = ScriptedTrainer(self.sampler(lambda prompt: ("Answer: " + next(answers), "stop")))
        result = env.train(trainer, renderer=self.renderer, curriculum=Curriculum(),
                           group_size=2, steps=2, concurrency=1)
        self.assertEqual(levels, [1, 1, 2, 2])
        self.assertEqual([s["groups_skipped"] for s in result.steps], [1, 0])
        self.assertEqual(result.steps[1]["groups_mixed"], 1)
        report = result.report(rates=(1, 2))
        self.assertEqual((report["groups_flat"], report["effective_groups"], report["useful_trajectories"]), (1, 1, 2))
        self.assertEqual((report["optimizer_updates"], report["signal_updates"]), (1, 1))
        self.assertEqual(report["cost_per_useful_trajectory"], report["sampling_cost"] / 2)
        self.assertGreater(report["token_coverage"], 0)
        self.assertLess(report["token_coverage"], 1)
        self.assertIsNone(result.report()["sampling_cost"])
        self.assertEqual(len(trainer.called("optim_step")), 1)
        env.train(trainer, algorithm="sft", renderer=self.renderer, teacher=lambda obs: "Answer: 5",
                  batch_size=1, epochs=1)
        self.assertEqual(len(trainer.called("optim_step")), 2)

    def test_grpo_trains_only_groups_with_signal(self):
        from axllm.train.tinker_sdk import grpo_train

        counts = {}
        lock = threading.Lock()

        def answers(question):
            if "1 + 1" in question:
                return "2"  # always right: a group with no signal
            with lock:
                counts[question] = counts.get(question, 0) + 1
                return "5" if counts[question] % 2 else "6"

        sampler = self.sampler(agent_script(self.program, answers))
        trainer = ScriptedTrainer(sampler)
        examples = [EXAMPLE, {"question": "What is 1 + 1?", "answer": "2"}]
        # Without stages an agent trains its executor only.
        result = grpo_train(trainer, make_agent, examples, metric=exact, renderer=self.renderer, group_size=2,
                            steps=1, learning_rate=1e-5, concurrency=4, save_as="grpo-final")
        [step] = result.steps
        self.assertEqual((step["runs"], step["groups_skipped"], step["datums"]), (4, 1, 2))
        self.assertEqual(step["mean_score"], 0.75)
        self.assertEqual(step["coverage"], 0.5)
        self.assertEqual(step["trained_turns"], 4)
        self.assertEqual(step["run_errors"], 0)
        self.assertEqual(step["loss:sum"], 1.5)
        self.assertEqual(len(trainer.called("save_weights_and_get_sampling_client")), 1)
        [(_, data, loss_fn, config)] = trainer.called("forward_backward")
        self.assertEqual((loss_fn, config), ("importance_sampling", None))
        for datum in data:
            self.assertEqual(set(datum.loss_fn_inputs), {"target_tokens", "logprobs", "advantages"})
        advantages = sorted({value for datum in data for value in as_list(datum.loss_fn_inputs["advantages"]) if value})
        self.assertEqual(advantages, [-0.5, 0.5])
        self.assertEqual(trainer.called("optim_step")[0][1].learning_rate, 1e-5)
        # The policy (no support model) answered every stage of every run.
        self.assertEqual(len(sampler.requests), 12)
        self.assertEqual(result.checkpoint, "tinker://scripted-run/sampler_weights/grpo-final")
        self.assertEqual(len(trainer.wire), 1)

    def test_grpo_report_includes_short_batches_and_a_partial_second_epoch(self):
        from axllm.train.tinker_sdk import grpo_train
        answers = iter(["5", "4"] * 5)
        trainer = ScriptedTrainer(self.sampler(agent_script(self.program, lambda _: next(answers))))
        result = grpo_train(trainer, make_agent, [EXAMPLE] * 3, metric=exact, renderer=self.renderer,
                            steps=3, groups_per_step=2, group_size=2, concurrency=1)
        report = result.report(rates=(1, 2))
        self.assertEqual([step["groups"] for step in result.steps], [2, 1, 2])
        self.assertEqual(report["groups_mixed"], 5)
        self.assertEqual(report["useful_trajectories"], 10)
        self.assertEqual(report["optimizer_updates"], len(trainer.called("optim_step")))
        self.assertEqual(report["signal_updates"], 3)
        self.assertEqual(report["cost_per_useful_trajectory"], report["sampling_cost"] / 10)
        self.assertIsNone(result.report()["sampling_cost"])

    def test_grpo_named_stages_win_over_the_agents_default(self):
        from axllm.train.tinker_sdk import grpo_train

        counts = {}

        def answers(question):
            counts[question] = counts.get(question, 0) + 1
            return "5" if counts[question] % 2 else "6"

        sampler = self.sampler(agent_script(self.program, answers))
        trainer = ScriptedTrainer(sampler)
        result = grpo_train(trainer, make_agent, [EXAMPLE], metric=exact, renderer=self.renderer, group_size=2,
                            steps=1, concurrency=1, stages=("distiller", "executor", "responder"))
        [step] = result.steps
        # Each run recorded a distiller, an executor and a responder turn, and all of them are trained.
        self.assertEqual((step["runs"], step["trained_turns"], step["coverage"]), (2, 6, 1.0))
        # Each stage renders its own prompt, so every turn is a datum of its own.
        [(_, data, _, _)] = trainer.called("forward_backward")
        self.assertEqual(len(data), 6)
        texts = [trained_text(self.tokenizer, datum) for datum in data]
        self.assertEqual(sum("Answer the question" in text for text in texts), 2)  # the distiller
        self.assertEqual(sum("final('answer'" in text for text in texts), 2)  # the executor
        responder = sorted(found.group(0) for found in (re.search(r"Answer: \d", text) for text in texts) if found)
        self.assertEqual(responder, ["Answer: 5", "Answer: 6"])

    def test_grpo_trains_every_stage_another_program_records(self):
        from axllm.train.tinker_sdk import grpo_train

        class TwoStages:
            """Stands in for an AxFlow of two nodes: one model call per stage, each recorded as a turn.

            Between them it summarizes, as an agent's summarizer does; that stage is never trained by default.
            """

            def forward(self, client, values, options):
                answer = None
                for stage in ("draft", "summarizer", "check"):
                    identity = {"stage": stage, "turn": 0}
                    messages = [{"role": "user", "content": f"{stage}: {values['question']}"}]
                    response = client.chat({"chat_prompt": messages}, {"stageIdentity": identity})
                    answer = response["results"][0]["content"]
                    options["on_turn_record"]({"identity": identity, "messages": messages, "reply": answer,
                                               "accepted": True})
                return {"answer": answer.removeprefix("Answer: ")}

            @staticmethod
            def make():
                return TwoStages()

        flip = {"check": 0}

        def script(prompt):
            if "check:" in prompt:
                flip["check"] += 1
                return f"Answer: {5 if flip['check'] % 2 else 6}", "stop"
            if "summarizer:" in prompt:
                return "in short", "stop"
            return "draft it", "stop"

        trainer = ScriptedTrainer(self.sampler(script))
        result = grpo_train(trainer, TwoStages.make, [EXAMPLE], metric=exact, renderer=self.renderer, group_size=2,
                            steps=1, concurrency=1)
        [step] = result.steps
        self.assertEqual((step["runs"], step["trained_turns"], step["coverage"]), (2, 4, 1.0))
        [(_, data, _, _)] = trainer.called("forward_backward")
        texts = sorted(trained_text(self.tokenizer, datum) for datum in data)
        self.assertEqual(sum("draft it" in text for text in texts), 2)
        self.assertEqual(sum("Answer: " in text for text in texts), 2)
        # Named stages still win; a support model needs them, since by default nothing is left to answer.
        self.assertFalse(any("in short" in text for text in texts))
        named = grpo_train(ScriptedTrainer(self.sampler(script)), TwoStages.make, [EXAMPLE], metric=exact,
                           renderer=self.renderer, group_size=2, steps=1, concurrency=1, stages=("check",))
        self.assertEqual(named.steps[0]["trained_turns"], 2)
        with self.assertRaisesRegex(ValueError, "stages"):
            grpo_train(ScriptedTrainer(self.sampler(script)), TwoStages.make, [EXAMPLE], metric=exact,
                       renderer=self.renderer, group_size=2, steps=1, concurrency=1, support=Support())

    def test_a_run_decided_without_a_model_call_trains_nothing(self):
        from axllm.train import Run
        from axllm.train.tinker_sdk import grpo_train, run_datums

        self.assertEqual(run_datums(Run(example=EXAMPLE, prediction=None, score=1.0, turns=[]), 0.5), [])

        class Decided:
            """Stands in for an episode a step server grades at reset: a score and no model call."""

            calls = 0

            def forward(self, client, values, options):
                Decided.calls += 1
                return {"answer": "5" if Decided.calls % 2 else "6"}

        # A local program that answers without calling the model has nothing to
        # train on, and rollout says so rather than scoring it. (A run a step
        # server decides at reset comes back through the remote path, with
        # its score and no turns.)
        sampler = self.sampler(lambda prompt: ("unused", "stop"))
        trainer = ScriptedTrainer(sampler)
        with self.assertRaisesRegex(RuntimeError, "without a turn record"):
            grpo_train(trainer, lambda: Decided(), [EXAMPLE], metric=exact, renderer=self.renderer, group_size=2,
                       steps=1, concurrency=1)
        self.assertEqual((sampler.requests, trainer.called("forward_backward")), ([], []))

    def test_grpo_with_no_signal_sends_nothing(self):
        from axllm.train.tinker_sdk import grpo_train

        trainer = ScriptedTrainer(self.sampler(agent_script(self.program)))
        result = grpo_train(trainer, make_agent, [EXAMPLE], metric=exact, renderer=self.renderer, group_size=2,
                            steps=2, support=Support(), concurrency=1)
        self.assertEqual([step["groups_skipped"] for step in result.steps], [1, 1])
        report = result.report()
        self.assertEqual((report["optimizer_updates"], report["signal_updates"]), (0, 0))
        self.assertEqual(report["groups_identical"], 2)
        self.assertEqual(report["status"], "zero meaningful updates")
        self.assertEqual(trainer.called("forward_backward"), [])
        self.assertEqual(len(trainer.called("save_weights_and_get_sampling_client")), 2)

    def test_grpo_refuses_what_cannot_work(self):
        from axllm.train.tinker_sdk import grpo_train

        trainer = ScriptedTrainer(None)
        with self.assertRaisesRegex(ValueError, "group_size"):
            grpo_train(trainer, make_agent, [EXAMPLE], metric=exact, renderer=self.renderer, group_size=1)
        with self.assertRaisesRegex(TypeError, "fresh agent"):
            grpo_train(trainer, self.program, [EXAMPLE], metric=exact, renderer=self.renderer, group_size=2)

    def test_checkpoint_to_ai(self):
        from axllm import ax
        from axllm.train.tinker_sdk import TinkerAI, ai_from_checkpoint, save_checkpoint

        sampler = self.sampler(lambda prompt: ("Answer: 5", "stop"), base_model=MODEL)
        trainer = ScriptedTrainer(sampler)
        path = save_checkpoint(trainer, "step-3")
        self.assertEqual(path, "tinker://scripted-run/sampler_weights/step-3")
        service = ScriptedService(sampler)
        ai = ai_from_checkpoint(path, renderer_name="qwen3", service_client=service)
        self.assertEqual(service.paths, [path])
        self.assertIsInstance(ai, TinkerAI)
        self.assertIs(ai.sampling_client, sampler)
        self.assertEqual(ai.get_name(), "tinker")
        result = ax("question:string -> answer:string").forward(ai, {"question": "What is 2 + 3?"})
        self.assertEqual(result["answer"], "5")
        # The same with the base model named and a sampling client handed over directly.
        direct = ai_from_checkpoint(done(sampler), renderer_name="qwen3", base_model=MODEL)
        self.assertIs(direct.sampling_client, sampler)

    def billing_error(self):
        import httpx

        response = httpx.Response(402, request=httpx.Request("POST", "https://tinker.invalid/api/v1/asample"))
        return tinker.BillingError("Access is blocked due to billing status", response=response, body=None)

    def test_a_sample_that_never_returns_times_out_and_stops_the_policy(self):
        from axllm.train.tinker_sdk import TinkerPolicy, TinkerTimeoutError

        class Held:
            """Stands in for a sampler while Tinker holds a 402: the future never resolves."""

            calls = 0

            def sample(self, **request):
                Held.calls += 1
                return AwaitableConcurrentFuture(Future())

        policy = TinkerPolicy(Held(), self.renderer, timeout=0.05)
        messages = [{"role": "user", "content": "2 + 3?"}]
        with self.assertRaisesRegex(TinkerTimeoutError, "402"):
            policy.complete(messages)
        with self.assertRaises(TinkerTimeoutError):
            policy.complete(messages)
        self.assertEqual(Held.calls, 1)  # the second call failed without asking Tinker again

    def test_a_billing_error_ends_grpo_without_training(self):
        from axllm.train.tinker_sdk import grpo_train

        error = self.billing_error()

        class Refused:
            calls = 0

            def sample(self, **request):
                Refused.calls += 1
                future = Future()
                future.set_exception(error)
                return AwaitableConcurrentFuture(future)

        trainer = ScriptedTrainer(Refused())
        with self.assertRaises(tinker.BillingError):
            grpo_train(trainer, make_agent, [EXAMPLE], metric=exact, renderer=self.renderer, group_size=2,
                       steps=1, concurrency=1)
        self.assertEqual(trainer.called("forward_backward"), [])
        self.assertEqual(Refused.calls, 1)  # the second run stopped without asking

    def test_a_billing_error_reaches_the_caller_of_an_ax_program(self):
        from axllm import ax
        from axllm.train.tinker_sdk import TinkerAI

        error = self.billing_error()

        class Refused:
            def sample(self, **request):
                future = Future()
                future.set_exception(error)
                return AwaitableConcurrentFuture(future)

        with self.assertRaises(Exception) as caught:
            ax("question:string -> answer:string").forward(TinkerAI(Refused(), self.renderer),
                                                            {"question": "What is 2 + 3?"})
        chain, seen = caught.exception, []
        while chain is not None and chain not in seen:
            seen.append(chain)
            chain = chain.__cause__ or chain.__context__
        self.assertTrue(any(isinstance(item, tinker.BillingError) for item in seen), seen)

    def test_check_access_is_the_sdks_one_request_check(self):
        from unittest import mock

        from axllm.train.tinker_sdk import check_access

        error = self.billing_error()
        with mock.patch.object(tinker.auth, "raise_if_tinker_not_accessible", side_effect=error) as check:
            with self.assertRaises(tinker.BillingError):
                check_access()
        check.assert_called_once_with()


@unittest.skipIf(MODEL is None or INKLING_TOKENIZER is None, SKIP_REASON or INKLING_SKIP_REASON)
class InklingReplyTest(unittest.TestCase):
    """Replies of Tinker's free Inkling model, cut off and whole, in its real tokens."""

    def setUp(self):
        self.renderer = renderers.get_renderer("tml_v0", tokenizer=INKLING_TOKENIZER)
        messages = [{"role": "user", "content": "What is 2 + 3?"},
                    {"role": "assistant", "content": [
                        {"type": "thinking", "thinking": "The user asks for 2 + 3, which is 5."},
                        {"type": "text", "text": "Answer: 5"}]}]
        model_input, weights = self.renderer.build_supervised_example(
            messages, train_on_what=TrainOnWhat.LAST_ASSISTANT_MESSAGE)
        self.reply = [token for token, weight in zip(model_input.to_ints(), weights.tolist()) if weight > 0]
        names = [INKLING_TOKENIZER.decode([token]) for token in self.reply]
        self.assertEqual(names[-2:], ["<|end_message|>", "<|content_model_end_sampling|>"])
        # Cut off a few words into the thinking block, as seen live.
        self.in_thinking = self.reply[:names.index("<|content_thinking|>") + 4]

    def complete(self, tokens, stop_reason, **options):
        from axllm.train.tinker_sdk import TinkerPolicy

        policy = TinkerPolicy(TokenSampler([(tokens, stop_reason)]), self.renderer, **options)
        return policy.complete([{"role": "user", "content": "What is 2 + 3?"}])

    def sampled(self, content, *calls):
        """The tokens Inkling samples for one reply: ``content`` and native calls of (name, arguments)."""
        message = {"role": "assistant", "content": content}
        if calls:
            message["tool_calls"] = [renderers.ToolCall(function=renderers.ToolCall.FunctionBody(
                name=name, arguments=json.dumps(arguments)), id=f"call_{index}")
                for index, (name, arguments) in enumerate(calls)]
        model_input, weights = self.renderer.build_supervised_example(
            [{"role": "user", "content": "What is 2 + 3?"}, message],
            train_on_what=TrainOnWhat.LAST_ASSISTANT_MESSAGE)
        return [token for token, weight in zip(model_input.to_ints(), weights.tolist()) if weight > 0]

    def test_a_native_call_to_the_output_function_is_the_reply(self):
        code = {"pythonCode": "final('answer', {'answer': '5'})"}
        thinking = {"type": "thinking", "thinking": "I will answer through the output function."}
        tokens = self.sampled([thinking, {"type": "text", "text": "Calling it."}], ("__axOutput", code))
        parsed, _ = self.renderer.parse_response(tokens)
        self.assertEqual(parsed["tool_calls"][0].function.name, "__axOutput")  # moved out of the text
        reply = self.complete(tokens, "stop")
        self.assertEqual((json.loads(reply.text), reply.finish_reason), (code, "stop"))
        # Any other call is passed on, after the text, for Ax to refuse.
        other = self.complete(self.sampled("Looking.", ("llmQuery", {"query": "2 + 3"})), "stop").text
        self.assertEqual(other.split("\n"), ["Looking.", json.dumps({"name": "llmQuery",
                                                                     "arguments": {"query": "2 + 3"}})])
        # reply_of replaces the reading.
        self.assertEqual(self.complete(tokens, "stop", reply_of=lambda message: "mine").text, "mine")

    def test_an_agent_runs_on_inkling_calling_the_output_function(self):
        from axllm.train.tinker_sdk import TinkerAI

        program = make_agent()
        field = program.get_reply_contract("executor")["codeFieldName"]
        sampler = TokenSampler([
            (self.sampled(json.dumps({"pythonCode": "final('Answer the question', {})"})), "stop"),
            (self.sampled("", ("__axOutput", {field: "final('answer', {'answer': '5'})"})), "stop"),
            (self.sampled("Answer: 5"), "stop"),
        ])
        prediction = program.forward(TinkerAI(sampler, self.renderer), {"question": "What is 2 + 3?"})
        self.assertEqual(prediction["answer"], "5")
        self.assertEqual(len(sampler.requests), 3)  # the executor's call was taken as its reply

    def test_reply_text_has_no_special_tokens_and_no_thinking(self):
        whole = self.complete(self.reply, "stop")
        self.assertEqual((whole.text, whole.finish_reason, whole.extra["termination"]),
                         ("Answer: 5", "stop", "stop_sequence"))
        # Stopped (on a request's own stop sequence, say) before the message closed: the
        # renderer falls back to the raw decoded reply, which is read token by token.
        raw, _ = self.renderer.parse_response(self.reply[:-2])
        self.assertIn("<|content_thinking|>", raw["content"])
        unclosed = self.complete(self.reply[:-2], "stop")
        self.assertEqual((unclosed.text, unclosed.finish_reason, unclosed.extra["termination"]),
                         ("Answer: 5", "stop", "malformed"))
        self.assertEqual(self.complete(self.in_thinking, "stop").text, "")

    def test_a_cut_off_reply_is_empty_and_finishes_on_length(self):
        # The live case: the raw fallback holds the special tokens and the unfinished thinking.
        raw, termination = self.renderer.parse_response(self.in_thinking)
        self.assertEqual(str(termination), "malformed")
        self.assertTrue(raw["content"].startswith("<|message_model|><|content_thinking|>The user"), raw)
        cut = self.complete(self.in_thinking, "length")
        self.assertEqual((cut.text, cut.finish_reason, cut.extra["partial_text"]), ("", "length", ""))
        self.assertEqual(cut.completion_ids, self.in_thinking)
        # Cut off in the answer: the answer so far is kept aside, without the thinking.
        late = self.complete(self.reply[:-3], "length")
        self.assertEqual((late.text, late.finish_reason), ("", "length"))
        self.assertTrue(late.extra["partial_text"].startswith("Answer"), late.extra)
        self.assertNotIn("<|", late.extra["partial_text"])

    def test_a_cut_off_reply_ends_an_ax_program_as_a_cut_off(self):
        from axllm import ax
        from axllm.train.tinker_sdk import TinkerAI

        # Two output fields, so the raw text of a cut-off reply would not parse as an answer.
        sampler = TokenSampler([(self.in_thinking, "length")] * 4)
        with self.assertRaises(Exception) as caught:
            ax("question:string -> working:string, answer:string").forward(TinkerAI(sampler, self.renderer),
                                                                            {"question": "What is 2 + 3?"})
        chain, messages = caught.exception, []
        while chain is not None and str(chain) not in messages:
            messages.append(str(chain))
            chain = chain.__cause__ or chain.__context__
        self.assertTrue(any("Max tokens reached before completion" in message for message in messages), messages)
        self.assertFalse(any("Required field" in message for message in messages), messages)
        self.assertEqual(len(sampler.requests), 1)  # reported at once, not retried as a validation error


if __name__ == "__main__":
    unittest.main()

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
installed (``pip install axllm[tinker]``).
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

    def test_grpo_with_no_signal_sends_nothing(self):
        from axllm.train.tinker_sdk import grpo_train

        trainer = ScriptedTrainer(self.sampler(agent_script(self.program)))
        result = grpo_train(trainer, make_agent, [EXAMPLE], metric=exact, renderer=self.renderer, group_size=2,
                            steps=2, support=Support(), concurrency=1)
        self.assertEqual([step["groups_skipped"] for step in result.steps], [1, 1])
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


if __name__ == "__main__":
    unittest.main()

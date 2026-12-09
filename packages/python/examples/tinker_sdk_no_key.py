"""Train an agent's model with the Tinker SDK, against stand-in clients: no key, no cost.

``axllm.train.tinker_sdk`` drives a Tinker ``TrainingClient`` and
``SamplingClient`` itself. Here both are stand-ins that return the SDK's own
types in the SDK's own futures: the sampler writes scripted replies in real
tokens, and the trainer records what it is sent. The agent, its reply parser,
the renderer and the datums are all real.

The example runs supervised fine-tuning on passing runs, one GRPO step, and
then serves the saved checkpoint to the agent as an Ax client. With a real
key, the same calls train on Tinker: see ``tinker_sdk_real_run.py``.

Needs ``pip install axllm[tinker]`` and the tiny test tokenizer
(``huggingface-cli download trl-internal-testing/tiny-Qwen2ForCausalLM-2.5``);
without them it says so and exits.
"""

import ast
import json
import re
import threading
from concurrent.futures import Future

from axllm import AxCodeRuntime, AxCodeSession, RuntimeEnvelope, agent
from axllm.train import rollout_groups, sft_records

TOKENIZER = "trl-internal-testing/tiny-Qwen2ForCausalLM-2.5"


class LiteralSession(AxCodeSession):
    """Runs a literal ``final(...)`` call and nothing else; never executes model text."""

    def execute(self, code, options=None):
        try:
            call = ast.parse(code.strip(), mode="eval").body
            assert isinstance(call, ast.Call) and getattr(call.func, "id", "") == "final"
            return RuntimeEnvelope.final(*[ast.literal_eval(arg) for arg in call.args])
        except (SyntaxError, ValueError, AssertionError):
            return RuntimeEnvelope.error("only a literal final(...) call runs here")

    def snapshot_globals(self, options=None):
        return {"version": 1, "bindings": {}, "globals": {}, "closed": False}

    def patch_globals(self, snapshot, options=None):
        return snapshot


class LiteralRuntime(AxCodeRuntime):
    language = "Python"

    def create_session(self, globals, options=None):
        return LiteralSession()


def make_agent():
    return agent("question:string -> answer:string", {"runtime": LiteralRuntime(), "directResponse": "off"})


def exact(payload):
    return 1.0 if str(payload["prediction"].get("answer")) == payload["example"]["answer"] else 0.0


def main():
    try:
        import numpy as np
        from huggingface_hub import snapshot_download
        from tinker import types
        from tinker.lib.public_interfaces.api_future import AwaitableConcurrentFuture
        from tinker_cookbook import renderers
        from tinker_cookbook.tokenizer_utils import get_tokenizer

        from axllm.train.tinker_sdk import TinkerAI, ai_from_checkpoint, grpo_train, sft_train

        model = snapshot_download(TOKENIZER, local_files_only=True)
    except Exception as error:  # noqa: BLE001 - optional dependencies
        print(f"skipped: needs `pip install axllm[tinker]` and the {TOKENIZER} tokenizer ({error})")
        return

    tokenizer = get_tokenizer(model)
    renderer = renderers.get_renderer("qwen3", tokenizer=tokenizer)
    program = make_agent()
    contract = program.get_reply_contract("executor")

    def write(code):
        return json.dumps({contract["codeFieldName"]: code})

    def done(value):
        future = Future()
        future.set_result(value)
        return AwaitableConcurrentFuture(future)

    class StandInSampler:
        """Answers like a model that gets every other executor call right."""

        def __init__(self):
            self.calls = 0
            self.lock = threading.Lock()

        def sample(self, prompt, num_samples, sampling_params, **options):
            text = tokenizer.decode(prompt.to_ints())
            if "Executor Request" in text:
                with self.lock:
                    self.calls += 1
                    right = self.calls % 2 == 1
                answer = re.findall(r"Question: What is (\d+) \+ (\d+)\?", text)[-1]
                value = int(answer[0]) + int(answer[1]) + (0 if right else 1)
                reply = write(f"final('answer', {{'answer': '{value}'}})")
            elif "Context Data" in text:
                found = re.findall(r'"answer": "([^"]*)"', text)
                reply = f"Answer: {found[-1] if found else 'unknown'}"
            else:
                reply = json.dumps({"pythonCode": "final('Answer the question', {})"})
            ids = tokenizer(reply, add_special_tokens=False)["input_ids"] + list(renderer.get_stop_sequences())
            sequence = types.SampledSequence(stop_reason="stop", sequence_id=f"seq-{id(prompt)}",
                                             tokens_np=np.array(ids, dtype=np.int32),
                                             logprobs_np=np.full(len(ids), -0.3, dtype=np.float32))
            return done(types.SampleResponse(sequences=[sequence]))

    class StandInTrainer:
        """Records each request; answers with the SDK's response types."""

        def __init__(self, sampler):
            self.sampler = sampler

        def forward_backward(self, data, loss_fn, loss_fn_config=None):
            print(f"  forward_backward: {len(data)} datums, loss {loss_fn}, "
                  f"inputs {sorted(data[0].loss_fn_inputs)}")
            outputs = [{"logprobs": types.TensorData.from_numpy(
                np.full(len(d.loss_fn_inputs["target_tokens"].tolist()), -0.4, dtype=np.float32))} for d in data]
            return done(types.ForwardBackwardOutput(loss_fn_output_type="scripted", loss_fn_outputs=outputs))

        def optim_step(self, adam_params):
            return done(types.OptimStepResponse())

        def save_weights_and_get_sampling_client(self, name=None, **options):
            return done(self.sampler)

        def save_weights_for_sampler(self, name, **options):
            return done(types.SaveWeightsForSamplerResponse(path=f"tinker://stand-in/sampler_weights/{name}"))

    class StandInService:
        def __init__(self, sampler):
            self.sampler = sampler

        def create_sampling_client(self, model_path=None, base_model=None, **options):
            print(f"opening {model_path}")
            return done(self.sampler)

    sampler = StandInSampler()
    trainer = StandInTrainer(sampler)
    examples = [{"question": f"What is {a} + {b}?", "answer": str(a + b)} for a, b in [(2, 3), (4, 1), (6, 2)]]

    # SFT on the runs that scored 1.0, with the loss on the accepted reply only.
    def teacher(observation):
        a, b = re.findall(r"What is (\d+) \+ (\d+)\?", json.dumps(observation.messages))[-1]
        return write(f"final('answer', {{'answer': '{int(a) + int(b)}'}})")

    # The distiller and the responder, answered by the sampler through an Ax client.
    support = TinkerAI(StandInSampler(), renderer)
    groups = rollout_groups(make_agent, examples, policy=teacher, metric=exact, n=1, support=support)
    rows = sft_records(groups, min_score=1.0, prompt_completion=True)
    print(f"SFT on {len(rows)} rows")
    sft = sft_train(trainer, rows, renderer, batch_size=2, learning_rate=1e-4, max_length=8192)
    for step in sft.steps:
        print(f"  step {step['step']}: {step['datums']} rows, {step['loss_tokens']} trained tokens, "
              f"nll {step['train_mean_nll']:.2f}")

    # One GRPO step: four runs of each example with the current weights. One
    # run at a time keeps this output the same on every run; on Tinker, play
    # several at once (concurrency=8, the default).
    print("GRPO")
    grpo = grpo_train(trainer, make_agent, examples, metric=exact, renderer=renderer, group_size=4, steps=1,
                      learning_rate=4e-5, concurrency=1, save_as="ax-grpo-1")
    for step in grpo.steps:
        print(f"  step {step['step']}: mean score {step['mean_score']:.2f}, {step['datums']} datums, "
              f"{step['groups_skipped']} groups skipped, coverage {step['coverage']:.2f}")
    print(f"checkpoint {grpo.checkpoint}")

    # The checkpoint as an Ax client for the agent.
    ai = ai_from_checkpoint(grpo.checkpoint, renderer=renderer, service_client=StandInService(sampler))
    prediction = make_agent().forward(ai, {"question": "What is 2 + 3?"})
    print(f"agent on the checkpoint answers {prediction['answer']}; "
          f"usage {ai.last_model_usage['tokens']['totalTokens']} tokens on its last call")


if __name__ == "__main__":
    main()

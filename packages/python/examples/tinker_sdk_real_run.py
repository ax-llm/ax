"""Train an Ax agent's model with GRPO on Tinker. This spends money.

The agent answers addition questions and writes its answer as a literal
``final('answer', {'answer': '5'})`` call; the runtime runs nothing else, so
no model text is ever executed. One model (a LoRA on ``--base-model``) answers
every stage of the agent; GRPO trains its executor replies. The script scores
the base model on held-out questions, trains, saves the weights, opens the
checkpoint as an Ax client with ``ai_from_checkpoint`` and scores it again.

Before it creates any Tinker client it prints a cost estimate and asks you to
confirm (or pass ``--yes``). Then it checks the account once and stops at once
if Tinker refuses it (a blocked billing status is HTTP 402, which the SDK would
otherwise wait out for up to an hour), and every Tinker call gives up after
``--call-timeout`` seconds. Tinker bills four kinds of tokens; give their
USD-per-million prices for your model from the Models & Pricing page, or pass
``--fetch-prices`` to read them from the pricing file the Tinker cookbook uses
(``tinker_cookbook.utils.cost_estimation.PRICING_URL``). The estimate is
rough: it assumes the token counts you give (agent prompts are about 1,700
tokens) and bills every prompt at the uncached prefill rate.

    TINKER_API_KEY=... python examples/tinker_sdk_real_run.py \\
        --prefill-price ... --sample-price ... --train-price ...

The default base model is Tinker's free tier
(``thinkingmachines/Inkling-2-Mini:peft:65536:free``, priced at $0 with a 64K
context limit and rate limits), so ``--fetch-prices`` estimates $0.00 for it.
Pass ``--base-model`` to train another model; ``tinker model`` lists them.

Needs ``pip install axllm[tinker]``.
"""

import argparse
import ast
import json
import os
import random
import sys
import time

from axllm import AxCodeRuntime, AxCodeSession, RuntimeEnvelope, agent


class LiteralSession(AxCodeSession):
    """Runs a literal ``final(...)`` call and nothing else; never executes model text."""

    def execute(self, code, options=None):
        try:
            call = ast.parse(code.strip(), mode="eval").body
            if isinstance(call, ast.Await):  # the agent's prompt writes `await final(...)`
                call = call.value
            assert isinstance(call, ast.Call) and getattr(call.func, "id", "") == "final"
            return RuntimeEnvelope.final(*[ast.literal_eval(arg) for arg in call.args])
        except (SyntaxError, ValueError, AssertionError):
            return RuntimeEnvelope.error(
                "only one literal final call runs here, such as await final('answer', {'answer': '5'}); "
                "compute the value yourself")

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
    return 1.0 if str(payload["prediction"].get("answer")).strip() == payload["example"]["answer"] else 0.0


def questions(count, seed):
    rng = random.Random(seed)
    out = []
    for _ in range(count):
        a, b = rng.randint(10, 99), rng.randint(10, 99)
        out.append({"question": f"What is {a} + {b}?", "answer": str(a + b)})
    return out


def estimate(args):
    """Token counts and USD for the whole run, from the estimates on the command line."""
    completion = min(args.est_completion_tokens, args.max_tokens)
    runs = args.steps * args.groups_per_step * args.group_size
    calls = runs * args.est_calls_per_run
    eval_calls = 2 * args.eval_examples * args.est_calls_per_run  # before and after training
    prefill = (calls + eval_calls) * args.est_prompt_tokens
    sampled = (calls + eval_calls) * completion
    trained = runs * args.est_trained_calls_per_run * (args.est_prompt_tokens + completion)
    usd = (prefill * args.prefill_price + sampled * args.sample_price + trained * args.train_price) / 1_000_000
    return {"runs": runs, "sampling_calls": calls + eval_calls, "prefill_tokens": prefill,
            "sampled_tokens": sampled, "trained_tokens": trained, "usd": usd}


def parse_args(argv):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-model", default="thinkingmachines/Inkling-2-Mini:peft:65536:free")
    parser.add_argument("--renderer", default=None, help="default: the cookbook's recommended renderer")
    parser.add_argument("--lora-rank", type=int, default=32)
    parser.add_argument("--train-examples", type=int, default=16)
    parser.add_argument("--eval-examples", type=int, default=8)
    parser.add_argument("--steps", type=int, default=8)
    parser.add_argument("--groups-per-step", type=int, default=8)
    parser.add_argument("--group-size", type=int, default=8)
    parser.add_argument("--learning-rate", type=float, default=4e-5)
    parser.add_argument("--max-tokens", type=int, default=512)
    parser.add_argument("--temperature", type=float, default=1.0)
    parser.add_argument("--concurrency", type=int, default=8)
    parser.add_argument("--call-timeout", type=float, default=600.0,
                        help="seconds one Tinker call may take before the run stops")
    parser.add_argument("--est-prompt-tokens", type=int, default=2000, help="per sampled call, for the estimate")
    parser.add_argument("--est-completion-tokens", type=int, default=300, help="per sampled call")
    parser.add_argument("--est-calls-per-run", type=int, default=3, help="distiller, executor turns, responder")
    parser.add_argument("--est-trained-calls-per-run", type=int, default=1, help="executor turns")
    parser.add_argument("--prefill-price", type=float, help="USD per million prompt tokens")
    parser.add_argument("--sample-price", type=float, help="USD per million sampled tokens")
    parser.add_argument("--train-price", type=float, help="USD per million trained tokens")
    parser.add_argument("--fetch-prices", action="store_true",
                        help="read the model's prices from the Tinker cookbook's published pricing file")
    parser.add_argument("--estimate-only", action="store_true")
    parser.add_argument("--yes", action="store_true", help="do not ask before spending")
    parser.add_argument("--log", default="tinker_sdk_real_run.jsonl")
    args = parser.parse_args(argv)
    if args.fetch_prices:
        from tinker_cookbook.utils.cost_estimation import PRICING_URL, fetch_model_pricing

        rates = fetch_model_pricing(args.base_model)
        if rates is None:
            parser.error(f"no complete prices for {args.base_model} in {PRICING_URL}; pass them yourself")
        print(f"prices for {args.base_model} from {PRICING_URL}")
        args.prefill_price = args.prefill_price if args.prefill_price is not None else rates.prefill_usd_per_million
        args.sample_price = args.sample_price if args.sample_price is not None else rates.sample_usd_per_million
        args.train_price = args.train_price if args.train_price is not None else rates.train_usd_per_million
    if None in (args.prefill_price, args.sample_price, args.train_price):
        parser.error("give --prefill-price, --sample-price and --train-price (USD per million tokens) "
                     "from Tinker's Models & Pricing page, or --fetch-prices")
    return args


def fatal(error):
    """A Tinker failure no other question would get past: a timeout, billing, key or permission."""
    import tinker

    from axllm.train.tinker_sdk import TinkerTimeoutError

    seen = set()
    while error is not None and id(error) not in seen:
        seen.add(id(error))
        if isinstance(error, (TinkerTimeoutError, tinker.BillingError, tinker.AuthenticationError,
                              tinker.PermissionDeniedError)):
            return error
        error = error.__cause__ or error.__context__
    return None


def score(ai, examples):
    total = 0.0
    for example in examples:
        try:
            prediction = make_agent().forward(ai, {"question": example["question"]})
            total += exact({"prediction": prediction, "example": example})
        except Exception as error:  # noqa: BLE001 - a run the agent cannot finish scores 0
            cause = fatal(error)
            if cause is not None:
                raise cause
            print(f"  {example['question']}: {type(error).__name__}: {error}")
    return total / len(examples)


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    cost = estimate(args)
    print(f"{cost['runs']} training runs ({args.steps} steps x {args.groups_per_step} examples x "
          f"{args.group_size} runs), {cost['sampling_calls']} sampling calls with evaluation")
    print(f"tokens: {cost['prefill_tokens']:,} prefill, {cost['sampled_tokens']:,} sampled, "
          f"{cost['trained_tokens']:,} trained")
    print(f"estimated cost: ${cost['usd']:.2f} "
          f"(prefill ${args.prefill_price}/M, sample ${args.sample_price}/M, train ${args.train_price}/M)")
    if args.estimate_only:
        return 0
    if not os.environ.get("TINKER_API_KEY"):
        print("TINKER_API_KEY is not set; refusing to start", file=sys.stderr)
        return 2
    if not args.yes and input(f"Spend about ${cost['usd']:.2f} on Tinker? Type yes: ").strip() != "yes":
        print("not started")
        return 1

    import tinker
    from tinker_cookbook import model_info, renderers
    from tinker_cookbook.tokenizer_utils import get_tokenizer

    from axllm.train.tinker_sdk import TinkerAI, ai_from_checkpoint, check_access, grpo_train

    try:
        check_access()
    except tinker.BillingError as error:
        print(f"Tinker refused this account's billing status (HTTP 402): {error}. Add a payment method or "
              "prepaid balance in the Tinker console; nothing was started", file=sys.stderr)
        return 3
    except tinker.TinkerError as error:
        print(f"Tinker is not reachable with this key: {type(error).__name__}: {error}; nothing was started",
              file=sys.stderr)
        return 3

    renderer_name = args.renderer or model_info.get_recommended_renderer_name(args.base_model)
    renderer = renderers.get_renderer(renderer_name, tokenizer=get_tokenizer(args.base_model))
    train, held_out = questions(args.train_examples, 1), questions(args.eval_examples, 2)

    service = tinker.ServiceClient()
    training_client = service.create_lora_training_client(base_model=args.base_model,
                                                          rank=args.lora_rank).result(args.call_timeout)
    base = TinkerAI(training_client.save_weights_and_get_sampling_client(), renderer,
                    max_tokens=args.max_tokens, timeout=args.call_timeout)
    before = score(base, held_out)
    print(f"base model: {before:.2f} on {len(held_out)} held-out questions")

    log = open(args.log, "a")
    started = time.time()

    def on_step(metrics):
        print(json.dumps({key: metrics[key] for key in ("step", "mean_score", "datums", "groups_skipped",
                                                        "coverage", "sampled_tokens", "prompt_tokens")}))
        log.write(json.dumps({**metrics, "elapsed": time.time() - started}) + "\n")
        log.flush()

    result = grpo_train(training_client, make_agent, train, metric=exact, renderer=renderer,
                        group_size=args.group_size, groups_per_step=args.groups_per_step, steps=args.steps,
                        learning_rate=args.learning_rate, max_tokens=args.max_tokens,
                        temperature=args.temperature, concurrency=args.concurrency,
                        save_as=f"ax-grpo-{int(started)}", on_step=on_step, timeout=args.call_timeout)
    print(f"checkpoint {result.checkpoint}")
    trained = ai_from_checkpoint(result.checkpoint, renderer=renderer, service_client=service,
                                 max_tokens=args.max_tokens, timeout=args.call_timeout)
    after = score(trained, held_out)
    print(f"after GRPO: {after:.2f} on {len(held_out)} held-out questions (base {before:.2f})")
    log.write(json.dumps({"checkpoint": result.checkpoint, "before": before, "after": after}) + "\n")
    log.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

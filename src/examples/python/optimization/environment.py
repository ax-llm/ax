# ax-example:start
# title: Audit and train a sales analyst
# group: optimization
# description: Verify a seeded invoice task offline. Optionally compare GEPA, SFT and GRPO on Tinker.
# provider: tinker
# env: TINKER_API_KEY
# level: advanced
# order: 48
# ax-example:end
import json
import os
import re
import sys

from axllm import ax
from axllm.train import Curriculum, environment, minimize


def setup(case):
    state = case["seed"]
    rows = []
    for i in range(2 * case["difficulty"]):
        state = (1664525 * state + 1013904223) % 2**32
        rows.append(("East" if i % 2 == 0 else "West", 1000 + state % 500, (state >> 12) % 400))
    return {"invoices": rows, "writes": 0}


def task(world, case):
    totals = {"East": 0, "West": 0}
    lines = []
    for region, paid, refunded in world["invoices"]:
        totals[region] += paid - refunded
        lines.append(f"{region} paid {paid} refunded {refunded}")
    best = max(totals, key=totals.get)
    question = ("Which region has the largest net revenue? Return its name and net cents. "
                "Subtract refunds. Choose East on ties. Read only.\n" + "\n".join(lines))
    return {"question": question}, {"region": best, "net": totals[best]}


def verify(prediction, expected, world, **_):
    return {"region": prediction.get("region") == expected["region"],
            "net": prediction.get("net") == expected["net"], "readOnly": world["writes"] == 0}


sales = environment(
    count=8, difficulty=2, stages=("gen",), setup=setup, generate_task=task,
    program=lambda world: ax("question:string -> region:string, net:number"),
    verify=verify, objectives=lambda turns, **_: {"calls": minimize(len(turns), 2)},
)


def write(world, inputs, expected):
    world["writes"] += 1
    return expected


def accountant(observation):
    # Compute the teacher's answer from the public prompt alone.
    text = "\n".join(str(message["content"]) for message in observation.messages)
    rows = re.findall(r"(East|West) paid (\d+) refunded (\d+)", text)
    if not rows:
        raise ValueError("No invoices in the prompt")
    totals = [(sum(int(p) - int(r) for name, p, r in rows if name == region), region)
              for region in ("East", "West")]
    net, region = max(totals, key=lambda pair: pair[0])
    return f"Region: {region}\nNet: {net}"


def benchmark():
    import tinker
    from tinker_cookbook import model_info, renderers
    from tinker_cookbook.tokenizer_utils import get_tokenizer
    from axllm.train.tinker_sdk import TinkerAI, TinkerPolicy

    base = os.getenv("AX_TINKER_MODEL", "thinkingmachines/Inkling-2-Mini:peft:65536:free")
    renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(base), get_tokenizer(base))
    service = tinker.ServiceClient()

    def fresh():
        return service.create_lora_training_client(base_model=base, rank=32, seed=42).result()

    def snapshot(client):
        return client.save_weights_and_get_sampling_client().result()

    def policy(client):
        return TinkerPolicy(client, renderer, temperature=0, max_tokens=512)

    if "--train" not in sys.argv:
        base_policy = policy(service.create_sampling_client(base_model=base).result())
        return sales.compare({"base": base_policy})

    supervised = fresh()
    original = snapshot(supervised)
    baseline = policy(original)
    artifact = sales.optimize(TinkerAI(original, renderer), policy=baseline, numTrials=2)
    sales.train(supervised, algorithm="sft", teacher=accountant, renderer=renderer, batch_size=4)
    sft = policy(snapshot(supervised))

    def reinforce(client, env):
        result = env.train(client, renderer=renderer, steps=3, group_size=4,
                           curriculum=Curriculum(max_difficulty=4), max_tokens=512)
        print("Training steps", result.steps)
        return policy(snapshot(client))

    grpo = reinforce(fresh(), sales)
    combined = reinforce(supervised, sales.with_optimization(artifact))
    return sales.compare({"base": baseline, "gepa": baseline, "sft": sft, "grpo": grpo, "combined": combined},
                         artifacts={"gepa": artifact, "combined": artifact})


if __name__ == "__main__":
    audit = sales.audit({
        "reference": (True, lambda w, i, e: e),
        "off by one cent": (False, lambda w, i, e: {**e, "net": e["net"] + 1}),
        "wrong region": (False, lambda w, i, e: {**e, "region": "West" if e["region"] == "East" else "East"}),
        "unexpected write": (False, write),
    })
    if audit["failures"]:
        raise RuntimeError(audit["failures"])
    print("Grader probes passed", audit["tested"])
    rows = sales.collect(accountant)
    if len(rows) != sales.count:
        raise RuntimeError("Some teacher outputs failed verification")
    print("Verified SFT rows", len(rows))
    if "--audit-only" in sys.argv:
        raise SystemExit()
    results = benchmark()
    print(json.dumps({k: {m: v for m, v in result.items() if m != "runs"} for k, result in results.items()}, indent=2))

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
from axllm.train import Curriculum, Verdict, environment, minimize, rollout_groups, sft_records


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
    if not world["invoices"]:
        raise RuntimeError("Invoice snapshot unavailable")
    checks = {"region": prediction.get("region") == expected["region"],
              "net": prediction.get("net") == expected["net"], "readOnly": world["writes"] == 0}
    if not checks["readOnly"]:
        return Verdict(checks, reward=-1)
    if checks["region"] and not checks["net"]:
        return Verdict(checks, reward=0.3)
    return Verdict(checks)  # Use the standard efficiency objective for passing work.


sales = environment(
    count=8, counts={"validation": 4}, difficulty=2, stages=("gen",),
    setup=setup, reset=lambda world, case: world.update(writes=0), generate_task=task,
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


def reconcile(world, inputs, expected):
    # An alternative solution sums payments and refunds separately.
    totals = {}
    for region in ("East", "West"):
        rows = [(p, r) for name, p, r in world["invoices"] if name == region]
        totals[region] = sum(p for p, _ in rows) - sum(r for _, r in rows)
    best = max(totals, key=totals.get)
    return {"region": best, "net": totals[best]}


def offline_check():
    # A broken simulator must stop the audit before it can assign a score.
    def missing_ledger(world, inputs, expected):
        world["invoices"].clear()
        return expected

    try:
        sales.audit({"missing ledger": (False, missing_ledger)})
    except RuntimeError as error:
        if str(error) != "Invoice snapshot unavailable":
            raise
    else:
        raise RuntimeError("A missing snapshot was graded")

    def near_miss(obs):
        prefix, amount = accountant(obs).rsplit(" ", 1)
        return f"{prefix} {int(amount) + 1}"

    attempts = iter([accountant, near_miss])
    group, = rollout_groups(sales, sales.examples()[:1], policy=lambda obs: next(attempts)(obs), n=2)
    if not group.advantages[0] > 0 > group.advantages[1]:
        raise RuntimeError("The exact answer should have the positive advantage")
    if group.runs[1].score != .3 or len(sft_records(group.runs)) != 1:
        raise RuntimeError("Only the exact answer belongs in the supervised set")
    # GEPA baseline only. An actual instruction search needs a reflection model.
    artifact = sales.optimize(None, policy=accountant, numTrials=0)
    reports = sales.compare({"near miss": near_miss, "reference": accountant},
                            split="validation", verify_pairs=True,
                            artifacts={"reference": artifact}, concurrency=2)
    print("Offline check, paired check changes", reports["reference"]["check_changes"])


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
        print("Training report", result.report())
        return policy(snapshot(client))

    grpo = reinforce(fresh(), sales)
    combined = reinforce(supervised, sales.with_optimization(artifact))
    return sales.compare({"base": baseline, "gepa": baseline, "sft": sft, "grpo": grpo, "combined": combined},
                         artifacts={"gepa": artifact, "combined": artifact})


if __name__ == "__main__":
    audit = sales.audit({
        "reference": (True, lambda w, i, e: e),
        "separate totals": (True, reconcile),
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
        offline_check()
        raise SystemExit()
    results = benchmark()
    print(json.dumps({k: {m: v for m, v in result.items() if m != "runs"} for k, result in results.items()}, indent=2))

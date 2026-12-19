"""Render aggregate measurements only. Interpretation is added after review."""
import argparse
import json
from pathlib import Path

LABELS = {
    'three-stage-control':'Old three-stage control',
    'three-stage-code':'Fixed three-stage',
    'distiller-executor-code':'Distiller + executor',
    'executor-responder-code':'Executor + responder',
    'single-loop-code':'Single code loop',
}


def table(headers, rows):
    return '\n'.join(['| '+' | '.join(headers)+' |', '| '+' | '.join(['---']*len(headers))+' |'] + ['| '+' | '.join(row)+' |' for row in rows])


def render(data):
    groups = [g for g in data['groups'] if g['partition']=='all']
    names = [('Flash Lite' if 'flash-lite' in g['model'] else 'Hydrogen')+' / '+('AppWorld' if g['suite']=='appworld' else 'ToolSandbox') for g in groups]
    score_rows, time_rows, token_rows = [], [], []
    for arm, label in LABELS.items():
        quality, times, tokens = [label], [label], [label]
        for g in groups:
            a = g['arms'][arm]
            quality.append(f"{round(a['primaryScore']*a['scheduled'])}/{a['scheduled']}" if g['suite']=='appworld' else f"{a['primaryScore']*100:.2f}")
            times.append(f"{a['resources']['actorFinishedMs']['mean']/1000:.1f}")
            tokens.append(f"{a['resources']['actor.tokens.total']['mean']/1000:.1f}")
        score_rows.append(quality); time_rows.append(times); token_rows.append(tokens)
    text = [
        '# Ax stage factorial and feedback fixes — 2026-11-15',
        f"Completed {data['present']} of {data['scheduled']} scheduled held-out episodes. AppWorld uses canonical binary task success; ToolSandbox uses canonical continuous similarity. Full-score rates, repeat reliability, failures and all resource measurements are retained in the [aggregate artifact](evaluations/agent-stage-factorial-heldout-2026-11-15.json).",
        'The old control uses the prior experiment’s frozen core. The other four configurations share the same patched core. Code execution, discovery, tool catalogs, result policies, observation boundaries, output bounds and budgets are identical across those four configurations.',
        'Task quality. Models are Gemini 3.5 Flash Lite and Gemini 4 Hydrogen. AppWorld cells show successful episodes; ToolSandbox cells show similarity on a 0–100 scale, not the percentage of tasks fully solved:',
        table(['Configuration']+names,score_rows),
        'Mean execution time in seconds, including environment setup and visible dialogue, before settlement and grading (`actorFinishedMs`):',
        table(['Configuration']+names,time_rows),
        'Mean known actor tokens per episode, in thousands, including all stages and helpers:',
        table(['Configuration']+names,token_rows),
        'Paired quality differences in points on a 0–100 scale, with descriptive 95% bootstrap intervals. Repetitions are averaged within each family before resampling; these are exploratory intervals without multiplicity correction.',
    ]
    contrasts = {
        'fix':'Fixed full pipeline minus old control',
        'removeDistiller':'Remove distiller from fixed pipeline',
        'removeResponder':'Remove responder from fixed pipeline',
        'singleMinusThree':'Single loop minus fixed full pipeline',
        'distiller':'Distiller on minus off, averaged over responder',
        'responder':'Responder on minus off, averaged over distiller',
        'interaction':'Distiller × responder interaction',
    }
    rows=[]
    for key,label in contrasts.items():
        row=[label]
        for g in groups:
            effect=g['effects'][key]['quality']
            row.append(f"{100*effect['estimate']:+.2f} [{100*effect['low']:+.2f}, {100*effect['high']:+.2f}]")
        rows.append(row)
    text.append(table(['Contrast']+names,rows))
    text += [
        'The distiller main effect averages its contribution with and without a responder. The responder main effect averages its contribution with and without a distiller. The interaction measures how much those contributions depend on each other. The aggregate artifact also contains paired time/token intervals, complete-grade sensitivity and ToolSandbox domain sensitivity.',
        'The patch corrects three generic behaviors: failed discovery no longer claims invented functions were loaded; bounded structured previews preserve readable values and share unused space with nested data; distiller clarification saves runtime bindings before closing the shared session. Preview sizing also stops before traversing a complete large array. Each core bug has a regression that fails against the old core. The combined held-out patch contrast does not identify the contribution of each fix separately.',
        'Selection excluded every family used in either earlier study or development, including ToolSandbox paraphrase, dialogue and augmentation siblings. AppWorld contributes six normal and six challenge families. Only five unused local ToolSandbox families remained, and all five are included: three single-tool, one multiple-tool and one insufficient-information family, using two base, two distractor and one scrambled variant. The selection has no separate multiple-user-turn category; remaining eligibility overlapped another selected normalized family. Each task has two attempts on each actor model, using environment seeds 301 and 302; model sampling is not seeded. External-service tasks requiring unavailable credentials are excluded.',
        'The task interface is `task, notes -> answer:string`. These benchmarks emphasize tool workflows and environment state; they do not establish performance on long-document analysis, software engineering, multimodal work or complex typed output schemas. Both actor models are from one provider family. Five ToolSandbox families provide limited evidence; a zero difference or a narrow interval on a floor-scoring group is not evidence of equivalence.',
        'All five configurations ran through one deterministic shuffled queue with four isolated workers. Limits were 64 actor requests, 8,192 output tokens/request, 256 business calls, 600 seconds, 24 dialogue rounds and 32 separately metered simulator requests. Runtime observations were bounded at 3,000 characters and final evidence at 50,000 characters, with full trajectory replay, discovery enabled, relevance ranking disabled and direct response disabled. ToolSandbox used GPT-6.1 Sol as its separate user simulator and a fixed clock. Canonical environment termination can end a run before a responder call.',
        'Development-only diagnosis and offline checks preceded sealing. Eight discovery-probe episodes and 72 stage-development/smoke episodes are retained separately. No held-out instructions, trajectories, individual outcomes, simulator goals or evaluator details were inspected to tune the patch or prompts. The [predeclared protocol](../tools/agentbench/factorial/PROTOCOL.md) and analysis code define the contrasts and failure treatment.',
    ]
    summary=data['runSummary'];audit=data['audit']
    text.append(f"Integrity: {audit['completeFiveArmSets']} complete matched five-arm sets; {data['missing']} missing episodes; {summary['workerFailures']} worker failures; source unchanged: {summary['sourceUnchanged']}. Control-audit violations: `{json.dumps(audit['violations'],sort_keys=True)}`.")
    hashes=summary['sourceHashesByArm']
    text.append(f"Manifest SHA-256: `{summary['manifestHash']}`. Old-core source SHA-256: `{hashes['three-stage-control']}`. Fixed-core source SHA-256: `{hashes['three-stage-code']}`. Full source archives and private trajectories remain under `/tmp/ax-heldout/factorial-v1/`; archive hashes are in the aggregate artifact.")
    return '\n\n'.join(text)+'\n'


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('analysis',type=Path)
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    with args.out.open('x') as f:f.write(render(json.loads(args.analysis.read_text())))


if __name__=='__main__':main()

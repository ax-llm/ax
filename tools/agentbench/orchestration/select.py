"""Fresh metadata-only selection, excluding previous families and augmentations."""
import argparse
import hashlib
import importlib.util
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

spec = importlib.util.spec_from_file_location('previous', Path(__file__).parents[1] / 'study/select.py')
previous = importlib.util.module_from_spec(spec)
spec.loader.exec_module(previous)
SEED = 'ax-orchestration-2026-11-15-v1'


def rank(scope, value):
    return hashlib.sha256(f'{SEED}:{scope}:{value}'.encode()).hexdigest()


def family(base):
    # Merge paraphrases, missing-information and dialogue siblings, plus the
    # previously sampled remove-contact variants with differing lookup keys.
    if base.startswith('remove_contact_'):
        return 'remove_contact'
    return re.sub(r'_(alt|implicit|multiple_user_turn|insufficient_information|twice)(?=_|$)', '', base)


def select(root, old):
    catalogs = {suite: json.loads((root / suite / 'catalog.json').read_text()) for suite in ('appworld', 'toolsandbox')}
    old_rows = old['selection']
    old_app = {row['family'] for row in old_rows if row['suite'] == 'appworld'}
    old_tool = {family(row['family']) for row in old_rows if row['suite'] == 'toolsandbox'}
    rows = [row for row in old_rows if row['split'] == 'dev']
    for split in ('test_normal', 'test_challenge'):
        groups = defaultdict(list)
        for catalog in catalogs['appworld']['catalogs']:
            if catalog['split'] != split:
                continue
            for task in catalog['tasks']:
                if task['scenarioId'] not in old_app:
                    groups[task['scenarioId']].append(task)
        for group in sorted(groups, key=lambda v: rank(split, v))[:6]:
            task = min(groups[group], key=lambda v: rank(split, v['taskId']))
            rows.append(dict(suite='appworld', taskId=task['taskId'], split=split, family=group))
            old_app.add(group)
    candidates = [t for t in catalogs['toolsandbox']['scenarios'] if t['localOnly'] and t['family'] != 'device_settings' and family(t['baseScenario']) not in old_tool]
    generators = sorted({t['generator'] for t in candidates})
    assert len(generators) == 4
    slots = [(generator, variant) for generator in generators for variant in ('base', 'distractors', 'scrambled')]
    pools = {slot: [t for t in candidates if t['generator'] == slot[0] and previous.variant_class(t) == slot[1]] for slot in slots}
    # Select the most constrained remaining slot first. Deterministic search
    # ensures no sibling family is reused across any of the twelve cells.
    def assign(pending, chosen, used, domains):
        if not pending:
            return chosen
        pool_by_slot = {s: [t for t in pools[s] if family(t['baseScenario']) not in used] for s in pending}
        slot = min(pending, key=lambda s: (len({family(t['baseScenario']) for t in pool_by_slot[s]}), rank('slot', str(s))))
        pool = sorted(pool_by_slot[slot], key=lambda t: (domains[t['family']], rank(str(slot), t['baseScenario']), rank('variant', t['taskId'])))
        for task in pool:
            result = assign([s for s in pending if s != slot], chosen + [task], used | {family(task['baseScenario'])}, domains + Counter([task['family']]))
            if result is not None:
                return result
        return None
    chosen = assign(slots, [], set(), Counter())
    assert chosen is not None
    for task in chosen:
        rows.append(dict(suite='toolsandbox', taskId=task['taskId'], split='study_heldout', family=family(task['baseScenario']), baseScenario=task['baseScenario'], domain=task['family'], generator=task['generator'], variant=previous.variant_class(task), categories=task['categories']))
    for suite in catalogs:
        selected = [r for r in rows if r['suite'] == suite and r['split'] != 'dev']
        assert len(selected) == len({r['family'] for r in selected}) == 12
        excluded = {r['family'] if suite == 'appworld' else family(r['family']) for r in old_rows if r['suite'] == suite}
        assert not {r['family'] for r in selected} & excluded
    return rows


def manifest(rows, development):
    result = previous.manifest(rows, development=development)
    selected = [r for r in rows if (r['split'] == 'dev') == development]
    result['label'] = 'ax-orchestration-2026-11-15-' + ('dev' if development else 'heldout')
    result['arms'] = ['three-stage-code', 'single-loop-code']
    seeds = (201,) if development else (201, 202)
    result['tasks'] = [{k: r[k] for k in ('suite', 'taskId')} | {'seed': seed, 'attempt': attempt} for r in selected for attempt, seed in enumerate(seeds, start=1)]
    result['orderSeed'] = 61515
    result['adapters']['toolsandbox']['options'].update(worldTime='2026-11-15 20:00:00+00:00', timezone='America/Los_Angeles')
    result['protocol'].update(selectionSeed=SEED, selection=selected, worldTime='2026-11-15T20:00:00+00:00', comparisonArms={'baseline':'three-stage-code', 'candidate':'single-loop-code'}, controlledExecution={'implementation':'same ActorAgentRLM executor', 'functionDiscovery':True, 'relevanceRanking':False, 'maxRuntimeChars':3000, 'maxEvidenceChars':50000, 'contextPolicy':'full', 'directResponse':'off', 'nativeBusinessTools':False}, priorStudyExclusion='All previously selected AppWorld scenario IDs and normalized ToolSandbox scenario families; no augmentation, paraphrase or dialogue siblings.')
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path('/tmp/ax-heldout'))
    parser.add_argument('--prior', type=Path, default=Path('/tmp/ax-heldout/study-v1a/selection.json'))
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    rows = select(args.root, json.loads(args.prior.read_text()))
    args.out.mkdir(mode=0o700, exist_ok=False, parents=True)
    outputs = {'selection.json':{'seed':SEED, 'priorSelectionSha256':hashlib.sha256(args.prior.read_bytes()).hexdigest(), 'catalogHashes':{s:hashlib.sha256((args.root / s / 'catalog.json').read_bytes()).hexdigest() for s in ('appworld','toolsandbox')}, 'selection':rows}, 'dev-manifest.json':manifest(rows, True), 'heldout-manifest.json':manifest(rows, False)}
    for name, data in outputs.items():
        path = args.out / name
        path.write_text(json.dumps(data, indent=2) + '\n')
        path.chmod(0o600)
    print(json.dumps({'selected':dict(Counter(r['suite'] + ':' + r['split'] for r in rows)), 'domains':dict(Counter(r.get('domain','appworld') for r in rows if r['split'] != 'dev')), 'freshFamilies':24, 'devCells':16, 'heldoutCells':192}))

if __name__ == '__main__':
    main()

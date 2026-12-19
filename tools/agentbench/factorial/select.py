"""Third study: exclude both prior selections; inspect only catalog metadata."""
import argparse
import hashlib
import importlib.util
import json
from collections import Counter, defaultdict
from pathlib import Path

spec = importlib.util.spec_from_file_location('orchestration', Path(__file__).parents[1] / 'orchestration/select.py')
prior = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prior)
SEED = 'ax-stage-factorial-2026-11-15-v1'
ARMS = ['three-stage-control', 'three-stage-code', 'distiller-executor-code', 'executor-responder-code', 'single-loop-code']


def rank(scope, value):
    return hashlib.sha256(f'{SEED}:{scope}:{value}'.encode()).hexdigest()


def select(root, selections):
    old = [row for selection in selections for row in selection['selection']]
    rows = list({(r['suite'], r['taskId']): r for r in old if r['split'] == 'dev'}.values())
    used_app = {r['family'] for r in old if r['suite'] == 'appworld'}
    used_tool = {prior.family(r.get('baseScenario', r['family'])) for r in old if r['suite'] == 'toolsandbox'}
    apps = json.loads((root / 'appworld/catalog.json').read_text())
    for split in ['test_normal', 'test_challenge']:
        groups = defaultdict(list)
        for catalog in apps['catalogs']:
            if catalog['split'] == split:
                for task in catalog['tasks']:
                    if task['scenarioId'] not in used_app:
                        groups[task['scenarioId']].append(task)
        assert len(groups) >= 6
        for family in sorted(groups, key=lambda v: rank(split, v))[:6]:
            task = min(groups[family], key=lambda v: rank(split, v['taskId']))
            rows.append(dict(suite='appworld', taskId=task['taskId'], split=split, family=family))
            used_app.add(family)
    catalog = json.loads((root / 'toolsandbox/catalog.json').read_text())
    groups = defaultdict(list)
    for task in catalog['scenarios']:
        family = prior.family(task['baseScenario'])
        if task['localOnly'] and task['family'] != 'device_settings' and family not in used_tool:
            groups[family].append(task)
    # Use every remaining independent family; choose variants using metadata
    # coverage only. Do not inflate sample size with sibling scenarios.
    generators, variants = Counter(), Counter()
    for family in sorted(groups, key=lambda f: (len({t['generator'] for t in groups[f]}), rank('family', f))):
        task = min(groups[family], key=lambda t: (generators[t['generator']], variants[prior.previous.variant_class(t)], rank('task', t['taskId'])))
        variant = prior.previous.variant_class(task)
        generators[task['generator']] += 1
        variants[variant] += 1
        rows.append(dict(suite='toolsandbox', taskId=task['taskId'], split='study_heldout', family=family, baseScenario=task['baseScenario'], domain=task['family'], generator=task['generator'], variant=variant, categories=task['categories']))
    for suite in ['appworld', 'toolsandbox']:
        selected = [r for r in rows if r['suite'] == suite and r['split'] != 'dev']
        assert len(selected) == len({r['family'] for r in selected})
        excluded = {r['family'] if suite == 'appworld' else prior.family(r.get('baseScenario', r['family'])) for r in old if r['suite'] == suite}
        assert not {r['family'] for r in selected} & excluded
    return rows


def manifest(rows, development):
    result = prior.manifest(rows, development)
    selected = [r for r in rows if (r['split'] == 'dev') == development]
    result['label'] = SEED + ('-dev' if development else '-heldout')
    result['arms'] = ARMS
    result['orderSeed'] = 615153
    seeds = (301,) if development else (301, 302)
    result['tasks'] = [{k: r[k] for k in ('suite', 'taskId')} | {'seed': seed, 'attempt': attempt} for r in selected for attempt, seed in enumerate(seeds, start=1)]
    result['protocol'].update(selectionSeed=SEED, selection=selected, comparisonArms={'baseline':'three-stage-control', 'candidate':'three-stage-code'}, priorStudyExclusion='Union of both prior studies and development selections; normalized ToolSandbox siblings excluded.', factorial={'distiller':['three-stage-code','distiller-executor-code'], 'responder':['three-stage-code','executor-responder-code'], 'control':'three-stage-control'})
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path('/tmp/ax-heldout'))
    parser.add_argument('--prior', type=Path, action='append', required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    rows = select(args.root, [json.loads(p.read_text()) for p in args.prior])
    args.out.mkdir(mode=0o700, exist_ok=False, parents=True)
    selection = {'seed':SEED, 'priorSelectionHashes':{str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in args.prior}, 'catalogHashes':{s:hashlib.sha256((args.root / s / 'catalog.json').read_bytes()).hexdigest() for s in ['appworld','toolsandbox']}, 'selection':rows}
    for name, value in [('selection.json',selection), ('dev-manifest.json',manifest(rows,True)), ('heldout-manifest.json',manifest(rows,False))]:
        path = args.out / name
        path.write_text(json.dumps(value,indent=2)+'\n')
        path.chmod(0o600)
    print(json.dumps({'selected':dict(Counter(r['suite']+':'+r['split'] for r in rows)), 'toolGenerators':dict(Counter(r.get('generator','') for r in rows if r['suite']=='toolsandbox' and r['split']!='dev')), 'toolVariants':dict(Counter(r.get('variant','') for r in rows if r['suite']=='toolsandbox' and r['split']!='dev'))}))


if __name__ == '__main__':
    main()

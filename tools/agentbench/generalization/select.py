"""Select from metadata only; exclude every previously scheduled task family."""
import argparse
import hashlib
import importlib.util
import json
from collections import Counter, defaultdict
from pathlib import Path

spec = importlib.util.spec_from_file_location('prior_selection', Path(__file__).parents[1] / 'orchestration/select.py')
prior = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prior)
SEED = 'ax-feedback-generalization-2026-11-16-v1'
STUDIES = ['study-v1', 'study-v1a', 'orchestration-v1', 'factorial-v1', 'interface-v1', 'interface-v2', 'interface-v3']


def rank(scope, value):
    return hashlib.sha256(f'{SEED}:{scope}:{value}'.encode()).hexdigest()


def previous_manifests(root):
    result = {}
    for study in STUDIES:
        for path in (root / study).glob('*manifest*.json'):
            value = json.loads(path.read_text())
            if isinstance(value, dict) and 'tasks' in value:
                result[path] = value
    return result


def select(apps, tools, manifests):
    app_by_id = {t['taskId']:t for c in apps['catalogs'] for t in c['tasks']}
    tool_by_id = {t['taskId']:t for t in tools['scenarios']}
    used = defaultdict(set)
    for manifest in manifests:
        for task in manifest['tasks']:
            used[task['suite']].add(task['taskId'])
    used_app = {app_by_id[t]['scenarioId'] for t in used['appworld']}
    used_tool = {prior.family(tool_by_id[t]['baseScenario']) for t in used['toolsandbox']}
    rows = []
    for split in ['test_normal', 'test_challenge']:
        groups = defaultdict(list)
        for catalog in apps['catalogs']:
            if catalog['split'] == split:
                for task in catalog['tasks']:
                    if task['scenarioId'] not in used_app:
                        groups[task['scenarioId']].append(task)
        assert len(groups) >= 12, (split, len(groups))
        for family in sorted(groups, key=lambda f:rank(split,f))[:12]:
            task = min(groups[family], key=lambda t:rank(split,t['taskId']))
            rows.append(dict(suite='appworld', taskId=task['taskId'], family=family, split=split, cohort='fresh-family'))
            used_app.add(family)
    local = [t for t in tools['scenarios'] if t['localOnly']]
    groups = defaultdict(list)
    for task in local:
        family = prior.family(task['baseScenario'])
        if family not in used_tool:
            groups[family].append(task)
    assert len(groups) == 6, 'Audit changed fresh ToolSandbox coverage before selection'
    generators, variants = Counter(), Counter()
    def add(task, cohort):
        variant = prior.previous.variant_class(task)
        rows.append(dict(suite='toolsandbox', taskId=task['taskId'], family=prior.family(task['baseScenario']), split='study_heldout', cohort=cohort, baseScenario=task['baseScenario'], domain=task['family'], generator=task['generator'], variant=variant, categories=task['categories']))
        generators[task['generator']] += 1
        variants[variant] += 1
    for family in sorted(groups,key=lambda f:(len(groups[f]),rank('fresh-tool-family',f))):
        task = min(groups[family],key=lambda t:(generators[t['generator']],variants[prior.previous.variant_class(t)],rank('fresh-tool-variant',t['taskId'])))
        assert task['family'] == 'device_settings'
        add(task,'fresh-family-device')
    # Broader secondary check: exact unseen variants, explicitly not new families.
    candidates = [t for t in local if t['taskId'] not in used['toolsandbox'] and t['family']!='device_settings' and prior.family(t['baseScenario']) in used_tool]
    slots = [(g,v) for g in sorted({t['generator'] for t in candidates}) for v in ['base','distractors','scrambled']]
    assert len(slots)==12
    pools = {s:[t for t in candidates if t['generator']==s[0] and prior.previous.variant_class(t)==s[1]] for s in slots}
    def assign(pending, chosen, families, domains):
        if not pending:return chosen
        available={s:[t for t in pools[s] if prior.family(t['baseScenario']) not in families] for s in pending}
        slot=min(pending,key=lambda s:(len({prior.family(t['baseScenario']) for t in available[s]}),rank('slot',str(s))))
        for task in sorted(available[slot],key=lambda t:(domains[t['family']],rank(str(slot),t['taskId']))):
            result=assign([s for s in pending if s!=slot],chosen+[task],families|{prior.family(task['baseScenario'])},domains+Counter([task['family']]))
            if result is not None:return result
        return None
    secondary=assign(slots,[],set(),Counter())
    assert secondary is not None, 'No balanced unseen-variant assignment'
    for task in secondary:add(task,'unseen-variant')
    assert all(r['taskId'] not in used[r['suite']] for r in rows)
    assert len(rows)==len({(r['suite'],r['family']) for r in rows})==42
    return rows, {'priorExactTasks':{s:len(ids) for s,ids in used.items()},'priorToolFamilies':len(used_tool),'freshToolDomains':['device_settings'],'secondaryIsFamilyHeldout':False}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',type=Path,default=Path('/private/tmp/ax-heldout'))
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    manifests=previous_manifests(args.root)
    catalogs={s:json.loads((args.root/s/'catalog.json').read_text()) for s in ['appworld','toolsandbox']}
    rows, coverage=select(catalogs['appworld'],catalogs['toolsandbox'],manifests.values())
    result=json.loads((args.root/'factorial-v1/heldout-final-manifest.json').read_text())
    result.update(label=SEED,arms=['three-stage-control','three-stage-code'],orderSeed=616601,concurrency=4)
    result['tasks']=[{k:r[k] for k in ['suite','taskId']}|{'seed':seed,'attempt':attempt} for r in rows for attempt,seed in enumerate([601,602],1)]
    result['adapters']['toolsandbox']['options']['worldTime']='2026-11-16 20:00:00+00:00'
    result['protocol']={'phase':'heldout','selectionSeed':SEED,'selection':rows,'coverage':coverage,'comparisonArms':{'baseline':'three-stage-control','candidate':'three-stage-code'},'worldTime':'2026-11-16T20:00:00+00:00','timezone':'America/Los_Angeles','baseline':'pre-fix core used in interface development v2; three-stage pipeline in both arms','controlledExecution':{'stages':['distiller','executor','responder'],'functionDiscovery':True,'relevanceRanking':False,'contextPolicy':'full','maxRuntimeChars':3000,'maxEvidenceChars':50000,'directResponse':'off','nativeBusinessTools':False},'note':'Fresh-family ToolSandbox primary slice is device-setting-only and overlaps the development domain. Unseen variants are a separate secondary estimate, not fresh-family evidence. See tools/agentbench/generalization/PROTOCOL.md.'}
    result['armRoots']={a:str(args.out/('control' if a=='three-stage-control' else 'fixed')) for a in result['arms']}
    selection={'seed':SEED,'priorManifestHashes':{str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in manifests},'catalogHashes':{s:hashlib.sha256((args.root/s/'catalog.json').read_bytes()).hexdigest() for s in catalogs},'coverage':coverage,'selection':rows}
    args.out.mkdir(mode=0o700,parents=True,exist_ok=False)
    for name,value in [('selection.json',selection),('manifest.json',result)]:
        p=args.out/name;p.write_text(json.dumps(value,indent=2)+'\n');p.chmod(0o600)
    print(json.dumps({'coverage':coverage,'selectionCounts':dict(Counter(r['suite']+':'+r['cohort'] for r in rows)),'scheduledEpisodes':len(result['tasks'])*4}))

if __name__=='__main__':main()

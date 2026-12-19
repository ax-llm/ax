"""Aggregate-only factorial analysis; never print task content or outcomes."""
import argparse
import importlib.util
import json
from collections import Counter, defaultdict
from pathlib import Path

spec = importlib.util.spec_from_file_location('shared', Path(__file__).parents[1] / 'study/aggregate.py')
shared = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shared)

STAGES = {
    'three-stage-control': {'distiller','executor','responder'},
    'three-stage-code': {'distiller','executor','responder'},
    'distiller-executor-code': {'distiller','executor'},
    'executor-responder-code': {'executor','responder'},
    'single-loop-code': {'single-loop'},
}
CONTRASTS = {
    'fix': {'three-stage-code':1, 'three-stage-control':-1},
    'distiller': {'three-stage-code':.5, 'distiller-executor-code':.5, 'executor-responder-code':-.5, 'single-loop-code':-.5},
    'responder': {'three-stage-code':.5, 'executor-responder-code':.5, 'distiller-executor-code':-.5, 'single-loop-code':-.5},
    'interaction': {'three-stage-code':1, 'distiller-executor-code':-1, 'executor-responder-code':-1, 'single-loop-code':1},
    'singleMinusThree': {'single-loop-code':1,'three-stage-code':-1},
    'removeDistiller': {'executor-responder-code':1,'three-stage-code':-1},
    'removeResponder': {'distiller-executor-code':1,'three-stage-code':-1},
}


def analyze(manifest, episodes, draws=10000):
    assert set(manifest['arms']) == set(STAGES)
    expected = [{**t, 'model':m, 'arm':a} for t in manifest['tasks'] for m in manifest['models'] for a in manifest['arms']]
    actual = {}
    for row in episodes:
        assert shared.key(row) not in actual, 'Duplicate cell'
        actual[shared.key(row)] = row
    keys = {shared.key(r) for r in expected}
    assert len(expected) == len(keys), 'Duplicate scheduled cell'
    assert set(actual) <= keys, 'Unexpected cell'
    rows = [actual.get(shared.key(r), {**r,'missing':True,'failureType':'worker'}) for r in expected]
    metadata = {(r['suite'],r['taskId']):r for r in manifest['protocol']['selection']}
    groups = []
    for suite in sorted({r['suite'] for r in rows}):
        for model in manifest['models']:
            subset = [r for r in rows if r['suite']==suite and r['model']==model]
            partitions = [('all', subset)]
            if suite == 'appworld':
                for split in ['test_normal','test_challenge']:
                    part = [r for r in subset if metadata[(suite,r['taskId'])]['split']==split]
                    if part: partitions.append((split,part))
            for partition, part in partitions:
                pairs = defaultdict(dict)
                for r in part: pairs[(r['taskId'],r['seed'],r['attempt'])][r['arm']] = r
                effects = {}
                getters = {'quality':shared.score, 'actorFinishedMs':lambda r:shared.get(r,'metrics','actorFinishedMs'), 'actorTokens':lambda r:shared.get(r,'metrics','actor','tokens','total')}
                for name, weights in CONTRASTS.items():
                    effect = {}
                    for measure, get in getters.items():
                        differences, complete, domains = defaultdict(list), defaultdict(list), defaultdict(list)
                        for (task,_seed,_attempt), pair in pairs.items():
                            values = {arm:get(pair[arm]) for arm in weights}
                            if any(v is None for v in values.values()): continue
                            delta = sum(weights[arm]*values[arm] for arm in weights)
                            family = metadata[(suite,task)]['family']
                            differences[family].append(delta)
                            if all(shared.usable(pair[arm]) for arm in weights): complete[family].append(delta)
                        for family, values in differences.items():
                            domain = next((r.get('domain',family) for r in metadata.values() if r['suite']==suite and r['family']==family),family)
                            domains[domain].append(shared.mean(values))
                        effect[measure] = shared.interval([shared.mean(v) for v in differences.values()],draws=draws)
                        if measure == 'quality':
                            effect['completeQuality'] = shared.interval([shared.mean(v) for f,v in complete.items() if len(v)==len(differences[f])],draws=draws)
                            effect['domainSensitivity'] = shared.weighted_cluster_interval(list(domains.values()),draws=draws) if suite=='toolsandbox' else None
                    effects[name] = effect
                groups.append({'suite':suite,'model':model,'partition':partition,'arms':{a:shared.summarize_group([r for r in part if r['arm']==a]) for a in manifest['arms']},'effects':effects})
    violations, purposes, versions, catalogs = Counter(), defaultdict(Counter), defaultdict(Counter), defaultdict(dict)
    for r in episodes:
        trace = r['trace']; arm = r['arm']; budgets = manifest['budgets']
        catalogs[(r['suite'],r['taskId'],r['seed'],r['attempt'],r['model'])][arm] = trace.get('provenance',{}).get('toolCatalogHash')
        violations['actorRequestCap'] += len(trace['requests']) > budgets['modelRequests']
        violations['businessCallCap'] += len(trace['calls']) > budgets['toolCalls']
        violations['simulatorRequestCap'] += len(trace['simulatorRequests']) > budgets['simulatorRequests']
        for request in trace['requests']:
            purposes[arm][request['purpose']] += 1
            violations['unexpectedStage'] += request['purpose'] not in STAGES[arm]
            violations['nativeFunctionExposure'] += bool(request['request'].get('functions'))
            violations['outputTokenCap'] += request['request'].get('modelConfig',{}).get('maxTokens') != budgets['outputTokens']
            version = (request.get('response') or {}).get('providerMetadata',{}).get('google',{}).get('modelVersion')
            if version: versions[r['model']][version] += 1
    complete = [v for v in catalogs.values() if set(v)==set(STAGES)]
    violations['missingCatalogFingerprint'] = sum(not all(v.values()) for v in complete)
    violations['catalogMismatch'] = sum(len(set(v.values()))!=1 for v in complete)
    return {'version':1,'scheduled':len(expected),'present':len(actual),'missing':len(expected)-len(actual),'contrastWeights':CONTRASTS,'groups':groups,'audit':{'completeFiveArmSets':len(complete),'violations':dict(violations),'requestsByStage':{k:dict(v) for k,v in purposes.items()},'providerVersions':{k:dict(v) for k,v in versions.items()}}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('directory',type=Path)
    parser.add_argument('--out',type=Path,required=True)
    args = parser.parse_args()
    manifest = json.loads((args.directory/'manifest.json').read_text())
    rows = [r for p in args.directory.glob('episode-*.json') if (r:=json.loads(p.read_text())).get('type')=='episode']
    result = analyze(manifest,rows)
    result['runSummary'] = json.loads((args.directory/'summary.json').read_text())
    with args.out.open('x') as f: json.dump(result,f,indent=2); f.write('\n')
    print(json.dumps({'scheduled':result['scheduled'],'present':result['present'],'missing':result['missing'],'audit':result['audit']}))


if __name__ == '__main__': main()

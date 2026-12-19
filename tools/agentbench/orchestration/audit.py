"""Aggregate-only control audit. Never emit heldout task content or outcomes."""
import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path


def audit(rows, budgets):
    pairs = defaultdict(dict)
    violations = Counter()
    purposes = defaultdict(Counter)
    versions = defaultdict(Counter)
    max_output = defaultdict(int)
    for row in rows:
        pairs[(row['suite'], row['taskId'], row['seed'], row['attempt'], row['model'])][row['arm']] = row['trace'].get('provenance', {}).get('toolCatalogHash')
        requests = row['trace']['requests']
        violations['actorRequestCap'] += len(requests) > budgets['modelRequests']
        violations['businessCallCap'] += len(row['trace']['calls']) > budgets['toolCalls']
        violations['simulatorRequestCap'] += len(row['trace']['simulatorRequests']) > budgets['simulatorRequests']
        allowed = {'single-loop'} if row['arm'] == 'single-loop-code' else {'distiller', 'executor', 'responder'}
        for request in requests:
            purposes[row['arm']][request['purpose']] += 1
            violations['unexpectedStage'] += request['purpose'] not in allowed
            violations['nativeFunctionExposure'] += bool(request['request'].get('functions'))
            violations['outputTokenCap'] += request['request'].get('modelConfig', {}).get('maxTokens') != budgets['outputTokens']
            version = (request.get('response') or {}).get('providerMetadata', {}).get('google', {}).get('modelVersion')
            if version:
                versions[row['model']][version] += 1
        for turn in row['trace']['turns']:
            max_output[row['arm']] = max(max_output[row['arm']], len(turn.get('output', '')))
    complete = [values for values in pairs.values() if set(values) == {'three-stage-code', 'single-loop-code'}]
    violations['missingCatalogFingerprint'] = sum(not all(values.values()) for values in complete)
    violations['catalogMismatch'] = sum(len(set(values.values())) != 1 for values in complete)
    return {'episodes':len(rows), 'completePairs':len(complete), 'violations':dict(violations), 'requestsByStage':{k:dict(v) for k,v in purposes.items()}, 'providerVersions':{k:dict(v) for k,v in versions.items()}, 'maxRenderedTurnOutputChars':dict(max_output)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('result_dir', type=Path)
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    manifest = json.loads((args.result_dir / 'manifest.json').read_text())
    rows = [r for p in args.result_dir.glob('episode-*.json') if (r:=json.loads(p.read_text())).get('type') == 'episode']
    result = audit(rows, manifest['budgets'])
    if args.out:
        with args.out.open('x') as f:
            json.dump(result, f, indent=2)
            f.write('\n')
    print(json.dumps(result))

if __name__ == '__main__':
    main()

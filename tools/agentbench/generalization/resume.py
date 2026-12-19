"""Resume sealed cells using unchanged frozen workers; never print task outcomes."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import time


def digest(data):
    return hashlib.sha256(data).hexdigest()


def compact(value):
    # Matches JSON.stringify for this manifest's ASCII keys and integer seeds.
    return json.dumps(value, separators=(',', ':'), ensure_ascii=False)


def write_new(path, value):
    data = value if isinstance(value, bytes) else (json.dumps(value, indent=2) + '\n').encode()
    with path.open('xb') as stream:
        stream.write(data)
    path.chmod(0o600)


def verify_sources(manifest, sources):
    for arm, snapshot in sources.items():
        root = Path(manifest['armRoots'][arm])
        actual = {}
        for directory in ['src/ax', 'tools/agentbench']:
            for parent, directories, files in os.walk(root / directory):
                directories[:] = [d for d in directories if d not in {'node_modules', 'dist', '__pycache__', '.venv'}]
                for name in files:
                    path = Path(parent) / name
                    if path.is_file() and not path.is_symlink():
                        actual[str(path.relative_to(root))] = digest(path.read_bytes())
        for name in ['package.json', 'package-lock.json']:
            actual[name] = digest((root / name).read_bytes())
        if actual != snapshot['files']:
            raise ValueError('Frozen source differs from the original snapshot')


def plan_cells(original, manifest, manifest_hash, sources, namespace=None, model=None):
    if namespace is not None and not re.fullmatch(r'[a-z0-9-]{1,32}', namespace):
        raise ValueError('Invalid runtime namespace')
    cells = [{'task': task, 'model': model, 'arm': arm}
             for task in manifest['tasks'] for model in manifest['models'] for arm in manifest['arms']]
    cells.sort(key=lambda cell: digest(f"{manifest['orderSeed']}:{compact(cell)}".encode()))
    if model is not None and model not in manifest['models']:
        raise ValueError('Selected model is absent from the original manifest')
    expected_names = {'episode-' + digest(f'{manifest_hash}:{compact(cell)}'.encode())[:24] + '.json' for cell in cells}
    preserved, remaining = [], []
    for cell in cells:
        if model is not None and cell['model'] != model:
            continue
        run_id = 'episode-' + digest(f'{manifest_hash}:{compact(cell)}'.encode())[:24]
        result = original / (run_id + '.json')
        if result.exists():
            raw = result.read_bytes()
            row = json.loads(raw)
            expected = {**cell['task'], 'model': cell['model'], 'arm': cell['arm'],
                        'type': 'episode', 'runId': run_id, 'manifestHash': manifest_hash,
                        'sourceHash': sources[cell['arm']]['hash']}
            if any(row.get(k) != v for k, v in expected.items()):
                raise ValueError('Completed result identity or provenance mismatch')
            # Preserve successes, failures and ungraded results equally.
            preserved.append({'name': result.name, 'sha256': digest(raw)})
        else:
            if (original / (run_id + '.worker-failure.json')).exists():
                raise ValueError('Refuse to retry a settled worker failure')
            interrupted = (original / (run_id + '.spec.json')).exists()
            remaining.append({**cell, 'originalRunId': run_id,
                              'runId': run_id + '-' + namespace if namespace else run_id + '-resume1' if interrupted else run_id,
                              'interrupted': interrupted})
    if any(p.name not in expected_names for p in original.glob('episode-*.json')
           if not p.name.endswith(('.spec.json', '.worker-failure.json'))):
        raise ValueError('Unexpected original result; refuse ambiguous resumption')
    return preserved, remaining


def prepare(original, output, env_file, node, namespace=None, model=None):
    raw = (original / 'manifest.json').read_bytes()
    manifest = json.loads(raw)
    sources = json.loads((original / 'sources-by-arm.json').read_text())
    verify_sources(manifest, sources)
    node_version = subprocess.check_output([node, '--version'], text=True).strip()
    if any(s['runtime']['node'] != node_version for s in sources.values()):
        raise ValueError('Node version changed since the frozen run')
    preserved, remaining = plan_cells(original, manifest, digest(raw), sources, namespace, model)
    output.mkdir(mode=0o700)
    for name in ['manifest.json', 'source.json', 'sources-by-arm.json']:
        write_new(output / name, (original / name).read_bytes())
    if model is not None:
        analysis_manifest = {**manifest, 'models': [model],
                             'protocol': {**manifest['protocol'], 'analysisScope': 'User-directed model subset; original execution manifest and completed result bytes remain unchanged.'}}
        write_new(output / 'analysis-manifest.json', analysis_manifest)
    write_new(output / 'coordinator.py', Path(__file__).read_bytes())
    for row in preserved:
        write_new(output / row['name'], (original / row['name']).read_bytes())
    plan = {'version': 1, 'original': str(original), 'output': str(output),
            'envFile': str(env_file), 'node': node, 'nodeVersion': node_version,
            'manifestHash': digest(raw), 'coordinatorSha256': digest(Path(__file__).read_bytes()),
            'preparedAt': time.time(), 'preserved': preserved, 'remaining': remaining, 'runtimeNamespace': namespace,
            'models': [model] if model is not None else manifest['models'],
            'note': 'User authorized resumption or model-scope change. Completed selected cells are immutable. Only interruption-only partial cells restart in isolated worlds. No outcome-based retries.'}
    write_new(output / 'resume-plan.json', plan)
    print(json.dumps({'preserved': len(preserved), 'remaining': len(remaining),
                      'interrupted': sum(r['interrupted'] for r in remaining),
                      'sourcesVerified': True, 'nodeVersion': node_version}))


def execute(plan_path):
    plan = json.loads(plan_path.read_text())
    output, original = Path(plan['output']), Path(plan['original'])
    raw = (output / 'manifest.json').read_bytes()
    manifest = json.loads(raw)
    sources = json.loads((output / 'sources-by-arm.json').read_text())
    if digest(raw) != plan['manifestHash'] or digest(Path(__file__).read_bytes()) != plan['coordinatorSha256']:
        raise ValueError('Prepared manifest or coordinator changed')
    verify_sources(manifest, sources)
    assert all(cell['model'] in plan.get('models', manifest['models']) for cell in plan['remaining'])
    for item in plan['preserved']:
        for directory in [original, output]:
            if digest((directory / item['name']).read_bytes()) != item['sha256']:
                raise ValueError('Preserved result changed')
    write_new(output / 'resume-start.json', {'startedAt': time.time(), 'pid': os.getpid()})

    def run(cell):
        spec = {k: cell[k] for k in ['task', 'model', 'arm', 'runId']}
        spec.update(adapter=manifest['adapters'][cell['task']['suite']],
                    simulatorModel=manifest['simulatorModel'], budgets=manifest['budgets'],
                    manifestHash=plan['manifestHash'], sourceHash=sources[cell['arm']]['hash'],
                    outputDir=str(output), implementationRoot=manifest['armRoots'][cell['arm']])
        spec_path = output / (cell['runId'] + '.spec.json')
        write_new(spec_path, spec)
        root = Path(spec['implementationRoot'])
        command = [plan['node'], '--env-file=' + plan['envFile'], '--import=tsx',
                   str(root / 'tools/agentbench/cli.ts'), '--worker', str(spec_path)]
        b = spec['budgets']
        timeout = (b['timeoutMs'] + b['evaluationTimeoutMs'] + b['settleTimeoutMs'] * 3 + 30000) / 1000
        timed_out = False
        with (output / (cell['runId'] + '.worker.log')).open('xb') as log:
            process = subprocess.Popen(command, cwd=root, stdin=subprocess.DEVNULL,
                                       stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            try:
                process.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                timed_out = True
            finally:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
        result = output / (cell['runId'] + '.json')
        try:
            row = json.loads(result.read_text())
            assert row['type'] == 'episode' and row['runId'] == cell['runId']
        except (OSError, ValueError, KeyError, AssertionError):
            write_new(output / (cell['runId'] + '.worker-failure.json'),
                      {'type': 'worker-failure', **cell, 'exitCode': process.returncode,
                       'timedOut': timed_out, 'usageUnknown': True})
            return False
        return True

    with concurrent.futures.ThreadPoolExecutor(max_workers=manifest['concurrency']) as pool:
        results = list(pool.map(run, plan['remaining']))
    verify_sources(manifest, sources)
    for item in plan['preserved']:
        for directory in [original, output]:
            assert digest((directory / item['name']).read_bytes()) == item['sha256']
    summary = {'type': 'aggregate', 'manifestHash': plan['manifestHash'],
               'sourceUnchanged': True, 'preservedResultsUnchanged': True,
               'sourceHashesByArm': {a: s['hash'] for a, s in sources.items()},
               'episodes': len(plan['preserved']) + sum(results),
               'expectedEpisodes': len(plan['preserved']) + len(results),
               'workerFailures': results.count(False), 'preservedEpisodes': len(plan['preserved']),
               'resumedEpisodes': sum(results), 'interruptedRestarts': sum(r['interrupted'] for r in plan['remaining']),
               'analysisModels': plan.get('models', manifest['models']),
               'finishedAt': time.time(), 'resumePlanSha256': digest(plan_path.read_bytes())}
    write_new(output / 'summary.json', summary)
    print(json.dumps(summary))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='command', required=True)
    prep = commands.add_parser('prepare')
    prep.add_argument('original', type=Path)
    prep.add_argument('output', type=Path)
    prep.add_argument('--env-file', type=Path, required=True)
    prep.add_argument('--node', default=shutil.which('node'))
    prep.add_argument('--namespace', help='Fresh runtime names for every unfinished cell after an aborted infrastructure launch')
    prep.add_argument('--model', help='User-directed model subset; preserve and run only this model')
    launch = commands.add_parser('execute')
    launch.add_argument('plan', type=Path)
    args = parser.parse_args()
    if args.command == 'prepare':
        prepare(args.original.resolve(), args.output.resolve(), args.env_file.resolve(), args.node, args.namespace, args.model)
    else:
        execute(args.plan.resolve())

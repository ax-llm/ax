import importlib.util
import json
from pathlib import Path
import pytest

spec = importlib.util.spec_from_file_location('resume', Path(__file__).with_name('resume.py'))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)


def fixture(tmp_path):
    manifest = {'tasks': [{'suite': 'test', 'taskId': 'task', 'seed': 1, 'attempt': 1}],
                'models': ['m'], 'arms': ['a', 'b'], 'orderSeed': 12}
    sources = {a: {'hash': a} for a in manifest['arms']}
    _, cells = r.plan_cells(tmp_path, manifest, 'manifest', sources)
    return manifest, sources, cells


def test_keeps_completed_failure_bytes_and_only_restarts_interrupted_cells(tmp_path):
    manifest, sources, cells = fixture(tmp_path)
    first, second = cells
    result = {'type': 'episode', **first['task'], 'arm': first['arm'], 'model': first['model'],
              'runId': first['runId'], 'manifestHash': 'manifest', 'sourceHash': first['arm'],
              'failure': 'A failed episode must not be rerun'}
    raw = (json.dumps(result, indent=3) + '\n').encode()
    (tmp_path / (first['runId'] + '.json')).write_bytes(raw)
    (tmp_path / (second['runId'] + '.spec.json')).write_text('{}')
    kept, pending = r.plan_cells(tmp_path, manifest, 'manifest', sources)
    assert kept == [{'name': first['runId'] + '.json', 'sha256': r.digest(raw)}]
    assert len(pending) == 1
    assert pending[0]['runId'] == second['runId'] + '-resume1'
    assert pending[0]['task'] == second['task']
    assert (tmp_path / kept[0]['name']).read_bytes() == raw


def test_rejects_result_from_another_source(tmp_path):
    manifest, sources, cells = fixture(tmp_path)
    cell = cells[0]
    row = {'type': 'episode', **cell['task'], 'arm': cell['arm'], 'model': cell['model'],
           'runId': cell['runId'], 'manifestHash': 'manifest', 'sourceHash': 'wrong'}
    (tmp_path / (cell['runId'] + '.json')).write_text(json.dumps(row))
    with pytest.raises(ValueError, match='provenance'):
        r.plan_cells(tmp_path, manifest, 'manifest', sources)


def test_new_namespace_isolates_all_worlds_without_changing_cells_or_order(tmp_path):
    manifest, sources, cells = fixture(tmp_path)
    _, fresh = r.plan_cells(tmp_path, manifest, 'manifest', sources, 'resume2')
    assert len(fresh) == len(cells)
    for old, new in zip(cells, fresh):
        assert new['runId'] == old['originalRunId'] + '-resume2'
        assert all(new[k] == old[k] for k in ['task', 'model', 'arm', 'originalRunId'])
    with pytest.raises(ValueError, match='namespace'):
        r.plan_cells(tmp_path, manifest, 'manifest', sources, '../unsafe')


def test_user_model_subset_preserves_selected_results_and_never_schedules_other_model(tmp_path):
    manifest, sources, _ = fixture(tmp_path)
    manifest['models'] = ['small', 'large']
    _, cells = r.plan_cells(tmp_path, manifest, 'manifest', sources)
    for cell in cells:
        if cell['arm'] != 'a':continue
        row = {'type':'episode', **cell['task'], 'arm':cell['arm'], 'model':cell['model'],
               'runId':cell['runId'], 'manifestHash':'manifest', 'sourceHash':cell['arm']}
        (tmp_path / (cell['runId']+'.json')).write_text(json.dumps(row))
    kept, pending = r.plan_cells(tmp_path, manifest, 'manifest', sources, model='small')
    assert len(kept)==len(pending)==1
    assert pending[0]['model']=='small' and pending[0]['arm']=='b'
    assert json.loads((tmp_path / kept[0]['name']).read_text())['model']=='small'
    assert len(list(tmp_path.glob('episode-*.json')))==2


def test_does_not_retry_settled_worker_failure(tmp_path):
    manifest, sources, cells = fixture(tmp_path)
    (tmp_path / (cells[0]['runId'] + '.worker-failure.json')).write_text('{}')
    with pytest.raises(ValueError, match='settled worker failure'):
        r.plan_cells(tmp_path, manifest, 'manifest', sources)


def test_detects_added_or_modified_frozen_files(tmp_path):
    for directory in ['src/ax', 'tools/agentbench']:
        (tmp_path / directory).mkdir(parents=True)
    files = {}
    for name in ['src/ax/core.ts', 'package.json', 'package-lock.json']:
        (tmp_path / name).write_text('original')
        files[name] = r.digest(b'original')
    manifest = {'armRoots': {'a': str(tmp_path)}}
    sources = {'a': {'files': files}}
    r.verify_sources(manifest, sources)
    (tmp_path / 'src/ax/extra.ts').write_text('new')
    with pytest.raises(ValueError, match='Frozen source'):
        r.verify_sources(manifest, sources)

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('legacy panel skips exact migrated patches but applies pending and fails closed', () => {
  const script = String.raw`
import hashlib, json, tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from app.extra_runtime_patches import apply_extra_runtime_patches

with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    root, patches = base / 'runtime', base / 'patch'
    root.mkdir(); patches.mkdir()
    names = ['apply-context-budget.mjs', 'apply-image-access.mjs', 'apply-metre-lock.mjs']
    for name in names: (patches / name).write_text(name, encoding='utf-8')
    digest = lambda name: hashlib.sha256((patches / name).read_bytes()).hexdigest()
    manifest = root / 'pinkie-patches.json'
    manifest.write_text(json.dumps({'schema':1, 'patches':[
        {'name':names[0][:-4], 'sha256':digest(names[0])},
        {'name':names[1][:-4], 'sha256':'0'*64},
        {'name':names[2][:-4], 'sha256':digest(names[2])}]}), encoding='utf-8')
    resource = lambda *parts: base.joinpath(*parts)
    command = lambda p: ['node', p]
    with patch('app.extra_runtime_patches.subprocess.run', return_value=SimpleNamespace(returncode=0)) as run:
        assert apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        assert run.call_count == 1
        assert run.call_args.args[0][-1].endswith(names[1])
        assert run.call_args.kwargs['env']['OPENCLAW_ROOT'] == str(root)
    manifest.write_text('{broken', encoding='utf-8')
    with patch('app.extra_runtime_patches.subprocess.run') as run:
        assert not apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        run.assert_not_called()
    manifest.unlink()
    with patch('app.extra_runtime_patches.subprocess.run', return_value=SimpleNamespace(returncode=1)) as run:
        assert not apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        assert run.call_count == 1
    with patch('app.extra_runtime_patches.subprocess.run', return_value=SimpleNamespace(returncode=0)) as run:
        assert apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        assert run.call_count == 3
`;
  const result = spawnSync('python', ['-c', script], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

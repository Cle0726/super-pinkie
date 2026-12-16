import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

// K5-5: every migrated extra-runtime patch now lives in cle-core. The legacy
// panel hook is a permanent no-op that always succeeds, logs that nothing
// needs applying, and never shells out (no subprocess at all).
test('apply_extra_runtime_patches is a no-op that always succeeds and logs the migration note', () => {
  const script = String.raw`
import tempfile
from pathlib import Path
from app.extra_runtime_patches import apply_extra_runtime_patches

with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    root = base / 'runtime'
    resource = lambda *parts: base.joinpath(*parts)
    command = lambda p: ['node', p]
    messages = []
    assert apply_extra_runtime_patches(root, resource, command, {}, messages.append) is True
    assert any('已全部迁移至内核' in m for m in messages), messages
`;
  const result = spawnSync(PYTHON, ['-c', script], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

test('apply_extra_runtime_patches never touches subprocess', () => {
  const script = String.raw`
import tempfile
from pathlib import Path
from unittest.mock import patch
import app.extra_runtime_patches as mod

with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    root = base / 'runtime'
    resource = lambda *parts: base.joinpath(*parts)
    command = lambda p: ['node', p]

    assert not hasattr(mod, 'subprocess'), 'no-op module should not import subprocess at all'

    with patch('subprocess.run') as run:
        assert mod.apply_extra_runtime_patches(root, resource, command, {}, lambda _: None) is True
        run.assert_not_called()
`;
  const result = spawnSync(PYTHON, ['-c', script], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

test('apply_extra_runtime_patches succeeds even when root/patch directories do not exist', () => {
  const script = String.raw`
from pathlib import Path
from app.extra_runtime_patches import apply_extra_runtime_patches

root = Path('/nonexistent/pinkie-runtime-path')
resource = lambda *parts: Path('/nonexistent').joinpath(*parts)
command = lambda p: ['node', p]
messages = []
assert apply_extra_runtime_patches(root, resource, command, {}, messages.append) is True
assert messages, 'should still log something'
`;
  const result = spawnSync(PYTHON, ['-c', script], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

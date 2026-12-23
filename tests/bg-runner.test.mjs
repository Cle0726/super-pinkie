import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER_MJS = path.join(ROOT, 'tools/pinkie-toolbox/bg-runner.mjs');
const SYNC_MJS = path.join(ROOT, 'tools/pinkie-toolbox/sync.mjs');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('bg-runner files and automation playbook are synced across all four modes', () => {
  const check = spawnSync(process.execPath, [SYNC_MJS, '--check'], {encoding: 'utf8'});
  assert.equal(check.status, 0, check.stderr);

  const srcPy = fs.readFileSync(path.join(ROOT, 'tools/pinkie-toolbox/bg-runner.py'));
  const srcMjs = fs.readFileSync(path.join(ROOT, 'tools/pinkie-toolbox/bg-runner.mjs'));
  const chatAuto = fs.readFileSync(path.join(ROOT, 'personas/chat/playbooks/automation.md'));
  for (const mode of ['chat', 'project', 'thinking', 'learning']) {
    const dir = path.join(ROOT, 'personas', mode, 'playbooks');
    assert.ok(fs.readFileSync(path.join(dir, 'bg-runner.py')).equals(srcPy), `${mode} bg-runner.py mismatch`);
    assert.ok(fs.readFileSync(path.join(dir, 'bg-runner.mjs')).equals(srcMjs), `${mode} bg-runner.mjs mismatch`);
    const auto = fs.readFileSync(path.join(dir, 'automation.md'));
    assert.ok(auto.equals(chatAuto), `${mode} automation.md mismatch`);
    assert.match(auto.toString('utf8'), /bg-runner\.mjs/);
  }
});

test('bg-runner.mjs forwards run command cleanly', () => {
  const res = spawnSync(process.execPath, [
    RUNNER_MJS, 'run', '--',
    process.execPath, '-e', 'console.log("BG_OK:" + (process.env.PINKIE_BG_HIDDEN || ""))',
  ], {encoding: 'utf8', timeout: 25_000});
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /BG_OK:1/);
});

test('Windows no-Python fallback runs inside a real Win32 hidden desktop and cleans up session', {skip: process.platform !== 'win32'}, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-bg-nopy-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const metaFile = path.join(tmp, 'meta.json');
  const env = {...process.env, PINKIE_BG_NO_PYTHON: '1', PINKIE_BG_STATE_DIR: path.join(tmp, 'state')};

  const run = spawnSync(process.execPath, [
    RUNNER_MJS, 'run', '--desktop', '--meta-file', metaFile, '--',
    process.execPath, '-e', 'process.exit(0)',
  ], {encoding: 'utf8', env, timeout: 30_000});
  assert.equal(run.status, 0, run.stderr);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8').replace(/^\uFEFF/, ''));
  assert.equal(meta.isolation, 'hidden-desktop');
  assert.equal(meta.jobBound, true);
  assert.match(String(meta.desktop || ''), /^PinkieBg_/);

  const start = spawnSync(process.execPath, [
    RUNNER_MJS, 'session', 'start',
    '--name', 'nopy-test',
    '--app', process.execPath,
    '--app-arg', '-e',
    '--app-arg', 'setTimeout(() => {}, 60000)',
    '--desktop',
    '--idle-timeout', '30',
  ], {encoding: 'utf8', env, timeout: 30_000});
  assert.equal(start.status, 0, start.stdout + start.stderr);
  const started = JSON.parse(start.stdout.trim().split(/\r?\n/).pop());
  assert.equal(started.ok, true);
  assert.equal(started.isolation, 'hidden-desktop');
  assert.match(String(started.desktop || ''), /^PinkieBg_/);

  const stop = spawnSync(process.execPath, [
    RUNNER_MJS, 'session', 'stop', '--name', 'nopy-test',
  ], {encoding: 'utf8', env, timeout: 20_000});
  assert.equal(stop.status, 0, stop.stdout + stop.stderr);
  const stopped = JSON.parse(stop.stdout.trim().split(/\r?\n/).pop());
  assert.equal(stopped.ok, true);
  assert.equal(stopped.stopped, true);
});

test('Doubao and Chrome skill scripts enforce zero-popup defaults and safe opt-in flags', () => {
  const doubaoGen = read('skills/pinkie-script-image/vendor/doubao_gen.mjs');
  assert.match(doubaoGen, /PINKIE_BG_HIDDEN\s*!==\s*'1'[\s\S]*Browser\.setWindowBounds/);
  assert.match(doubaoGen, /Emulation\.setDeviceMetricsOverride/);

  const doubaoGet = read('skills/pinkie-script-image/vendor/doubao_get.mjs');
  assert.match(doubaoGet, /PINKIE_BG_HIDDEN\s*!==\s*'1'[\s\S]*ShowWindow/);
  assert.match(doubaoGet, /windowsHide:\s*true/);

  const psPath = path.join(ROOT, 'skills/pinkie-script-image/scripts/ensure-doubao.ps1');
  const psBytes = fs.readFileSync(psPath);
  assert.deepEqual([...psBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'ensure-doubao.ps1 must keep UTF-8 BOM');
  assert.equal(psBytes.includes(Buffer.from('\r\n')), false, 'ensure-doubao.ps1 must keep LF line endings');
  const psText = psBytes.toString('utf8');
  for (const flag of ['[switch]$Visible', '[switch]$Stop', '[switch]$RestartExisting']) {
    assert.ok(psText.includes(flag), `ensure-doubao.ps1 missing ${flag}`);
  }
  assert.match(psText, /bg-runner\.mjs/);
  assert.match(psText, /--desktop/);
  assert.match(psText, /if \(-not \$RestartExisting\)[\s\S]*exit 4/);

  const chromeScript = read('skills/pinkie-script-image/scripts/ensure-chrome.mjs');
  assert.match(chromeScript, /--disable-http2/);
  assert.match(chromeScript, /--visible/);
  assert.match(chromeScript, /--stop/);
  assert.match(chromeScript, /bg-runner\.mjs/);
  assert.match(chromeScript, /--desktop/);

  const genScript = read('skills/pinkie-script-image/scripts/gen.mjs');
  assert.match(genScript, /autoStartEngine/);
  assert.match(genScript, /stopManagedSession/);
  assert.match(genScript, /PINKIE_BG_HIDDEN:\s*'1'/);
  assert.match(genScript, /--visible/);
  assert.match(genScript, /--keep-session/);
  assert.match(genScript, /--no-auto-bg/);

  const skillMd = read('skills/pinkie-script-image/SKILL.md');
  assert.match(skillMd, /^---\ndisable-model-invocation: true\n/);
  assert.match(skillMd, /隐藏虚拟桌面/);
  assert.match(skillMd, /-Visible|--visible/);
});

test('automation playbook documents bg-runner while preserving visible in-app browser contract', () => {
  const auto = read('personas/chat/playbooks/automation.md');
  assert.match(auto, /bg-runner\.mjs/);
  assert.match(auto, /app_browser/);
  const rules = read('services/mode-architecture/evidence-rules.mjs');
  assert.match(rules, /【长时间命令放后台】/);
});

// Every runtime patch must actually be run by the installer (apply-all.mjs is
// only a trial harness and does not count). A patch with a
// passing unit test but no caller looks fixed and never ships (11-13: the
// retry-user-preservation fix sat unwired for two weeks).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installer = ['installer/macos/apply-theme.sh', 'desktop/macos/build.sh', 'install.sh', 'install.ps1']
  .map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
// K5-5: the ui/runtime browser-patch bundle and all but 2 patches are gone;
// the only patches left (apply-computer-v2.mjs, reapply-unrestricted-patch.mjs)
// are both wired directly into the installer scripts.
test('every patch/apply-*.mjs is run by the installer', () => {
  const unwired = fs.readdirSync(path.join(root, 'patch'))
    .filter(n => /^(?:re)?apply-.*\.mjs$/.test(n) && n !== 'apply-all.mjs')
    .filter(n => !installer.includes(n));
  assert.deepEqual(unwired, [], `patches nobody runs: ${unwired.join(', ')}`);
});

// K3-2 / K3-4: the remaining live patch files cannot attest to deleted migrations.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {buildSyncTable, NOT_IN_CORE, parsePinkiePatches, STATUS} from '../tools/cle/patch-sync-table.mjs';

const read = file => fs.readFileSync(new URL('../briefs/cle-core-1120/' + file, import.meta.url), 'utf8');
const map = read('PATCH-MAP.md');
const archive = Array.from(read('progress/K3.md').matchAll(/^((?:re)?apply-[\w-]+)[ \t]+([0-9a-f]{64})\r?$/gm),
  ([, name, sha256]) => ({name, file: 'patch/' + name + '.mjs', sha256}));
const c4 = archive.filter(row => row.name !== 'apply-all');
// #786 changed just this recorded patch hash in c.5; never rewrite the original archive.
const c5 = c4.map(row => row.name === 'apply-image-access'
  ? {...row, sha256: '93abbcf2c929466eed3ebcc173be377ba86f6632371e336ee9547dd84bde3437'} : row);
const migrated = rows => rows.filter(row => !NOT_IN_CORE.has(row.name));
const names = rows => rows.map(row => row.name).sort();
const digest = tuples => createHash('sha256')
  .update(JSON.stringify(tuples.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))).digest('hex');
const encode = patches => JSON.stringify({schema: 1, patches});

test('K3-4: 37 historical entries = one runner, two retained patches and 34 source links', () => {
  const original = Array.from(map.matchAll(/^\| `((?:re)?apply-[\w-]+)\.mjs` \|/gm), m => m[1]);
  assert.equal(new Set(original).size, 37);
  assert.deepEqual(original.sort(), names(archive));
  assert.equal(c4.length, 36);
  assert.deepEqual([...NOT_IN_CORE.keys()].sort(), ['apply-computer-v2', 'reapply-unrestricted-patch']);
  const links = Array.from(map.matchAll(/^\| `(apply-[\w-]+)` \| \[([a-f0-9]{8})\]\(https:\/\/github\.com\/Cle0726\/cle-core\/commit\/([a-f0-9]{40})\) \|\r?$/gm),
    ([, name, short, sha]) => {
      assert.equal(sha.slice(0, 8), short, name);
      return [name, sha];
    });
  assert.equal(links.length, 34);
  assert.deepEqual(links.map(([name]) => name).sort(), names(migrated(c4)));
  // Sorted [name, first migration commit], from 37189022..40953859, not branch tips.
  assert.equal(digest(links), '1754d2abde42ed82c3f8b2c2036f1b9e77ba20a25ab859f7f7139918a74e7213');
});

function verify(rows, text) {
  const manifest = parsePinkiePatches(text);
  assert.equal(manifest.size, 34);
  for (const [name, entry] of manifest) assert.equal(entry.file, 'patch/' + name + '.mjs');
  const table = buildSyncTable(rows, manifest);
  assert.deepEqual(table.orphans, []);
  assert.deepEqual(table.counts, {[STATUS.MIGRATED]: 34, [STATUS.PENDING]: 0, [STATUS.NOT_IN_CORE]: 2});
}

// SHA-256 of sorted [name, file, sha256] from each pinned pinkie-patches.json.
for (const [ref, rows, expected, file] of [
  ['40953859', c4, '44ab32a923a3fd4a732f1c6ccf863bbf770d5cfdb5760e1bd2fd19277d5ed9ea', process.env.K3_C4_MANIFEST],
  ['5d2115a0', c5, 'd24d2fd69ef51a9b586b344c3daa6b7495ae342746e9d69b7945aa512ac0a75d', process.env.K3_C5_MANIFEST],
]) {
  test('K3-2: archived projection and incomplete evidence at ' + ref, () => {
    const patches = migrated(rows);
    assert.equal(digest(patches.map(p => [p.name, p.file, p.sha256])), expected);
    verify(rows, encode(patches));
    const [first, ...rest] = patches;
    for (const bad of [
      [], rest,
      [{...first, name: 'apply-other', file: 'patch/apply-other.mjs'}, ...rest],
      [{...first, sha256: '0'.repeat(64)}, ...rest],
      [{...first, file: 'other/' + first.name + '.mjs'}, ...rest],
      [first, first, ...rest.slice(1)],
    ]) assert.throws(() => verify(rows, encode(bad)));
    assert.throws(() => verify(rows, JSON.stringify({schema: 2, patches})), /schema/);
  });
  if (file) test('K3-2: supplied source manifest at ' + ref, () => verify(rows, fs.readFileSync(file, 'utf8')));
}

test('K3-2: replaying c.4 against c.5 isolates exactly the documented drift', () => {
  const table = buildSyncTable(c4, parsePinkiePatches(encode(migrated(c5))));
  assert.deepEqual(names(table.rows.filter(row => row.status === STATUS.PENDING)), ['apply-image-access']);
});

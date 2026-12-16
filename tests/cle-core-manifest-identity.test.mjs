// K4-4: check the repository and version-derived names in ordinary offline runs.
// This checks metadata only, not the existence, contents or checksum of any asset.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function assertIdentity(cle) {
  const repo = 'Cle0726/cle-core';
  const tag = `cle-core-v${cle.version}`;
  const asset = `${tag}.tgz`;
  assert.equal(cle.repo, repo, 'cle.repo');
  assert.equal(cle.tag, tag, 'cle.tag');
  assert.equal(cle.asset, asset, 'cle.asset');
  assert.equal(cle.url, `https://github.com/${repo}/releases/download/${tag}/${asset}`, 'cle.url');
}

test('K4-4: the checked-in core manifest names one canonical C.le. Core asset', () => {
  const manifest = JSON.parse(readFileSync(new URL('../core-manifest.json', import.meta.url), 'utf8'));
  assertIdentity(manifest.cle);
});

const sample = {
  repo: 'Cle0726/cle-core',
  version: '2026.7.1-2-c.5',
  tag: 'cle-core-v2026.7.1-2-c.5',
  asset: 'cle-core-v2026.7.1-2-c.5.tgz',
  url: 'https://github.com/Cle0726/cle-core/releases/download/cle-core-v2026.7.1-2-c.5/cle-core-v2026.7.1-2-c.5.tgz',
};

test('K4-4: dots in a version and its candidate suffix are valid', () => {
  assertIdentity(sample);
});

for (const [label, field, change] of [
  ['wrong owner', 'repo', { repo: 'Example/cle-core' }],
  ['owner and URL drift together', 'repo', {
    repo: 'Example/cle-core',
    url: sample.url.replace('Cle0726/', 'Example/'),
  }],
  ['display name used as repository', 'repo', { repo: 'Cle0726/C.le.' }],
  ['dotted repository', 'repo', { repo: 'Cle0726/cle.core' }],
  ['version bumped without updating the three derived fields', 'tag', { version: '2027.1.1' }],
  ['wrong tag', 'tag', { tag: 'cle-core-v2026.7.1-2-c.4' }],
  ['wrong asset', 'asset', { asset: 'cle-core-v2026.7.1-2-c.4.tgz' }],
  ['wrong URL tag', 'url', { url: sample.url.replace('c.5/', 'c.4/') }],
  ['wrong URL filename', 'url', { url: sample.url.replace('c.5.tgz', 'c.4.tgz') }],
  ['extra URL suffix', 'url', { url: sample.url + '?other=1' }],
]) {
  test(`K4-4: reject ${label}`, () => {
    assert.throws(() => assertIdentity({ ...sample, ...change }), {
      code: 'ERR_ASSERTION',
      message: new RegExp(`^cle\\.${field}(?:\\n|$)`),
    });
  });
}

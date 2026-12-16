import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const cli = new URL('../tools/work-panel/markdown-file-acceptance.mjs', import.meta.url);
const complete = {h1: 1, h2: 1, strong: 1, table: 1, th: 1, 'pre code': 1, blockquote: 1};

// Exercise the CLI through its browser boundary. Stop after the content checks;
// this locator double must never produce a passing browser report.
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-file-probe-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const probe = path.join(dir, 'tools', 'work-panel', 'markdown-file-acceptance.mjs');
  const harness = path.join(dir, 'tools', 'study-desk', 'harness.mjs');
  for (const file of [probe, harness]) fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.copyFileSync(cli, probe);
  fs.writeFileSync(harness, `
    export function playwright() {
      const {inside, outside, code} = JSON.parse(process.env.PROBE_FIXTURE);
      const item = (counts, key, text) => ({
        count: () => counts[key] ?? 0, innerText: () => text,
      });
      const article = {waitFor() {}, locator: key => item(inside, key, code)};
      const page = {
        on() {}, route() {}, goto() {},
        locator: key => key === '#pinkie-markdown-document[data-rendered=markdown]'
          ? article : item(outside, key, '### literal'),
        evaluate() { throw Error('fixture: article checked'); },
      };
      return {chromium: {launch: () => ({newPage: () => page, close() {}})}};
    }
  `);
  return ({inside = complete, outside = complete, code = '### literal', html = '合成文档\r\n'} = {}) => {
    const input = path.join(dir, 'native-markdown.html');
    fs.writeFileSync(input, html);
    const child = spawnSync(process.execPath, [probe], {
      cwd: dir, encoding: 'utf8', timeout: 15000,
      env: {...process.env, PINKIE_WORK_OUTPUT: dir, PROBE_FIXTURE: JSON.stringify({inside, outside, code})},
    });
    assert.ifError(child.error);
    assert.equal(child.status, 1, child.stdout + child.stderr);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'markdown-file-acceptance.json'), 'utf8'));
    assert.equal(report.status, 'failed');
    assert.equal(fs.readFileSync(input, 'utf8'), html);
    return report;
  };
}

test('page-wide matches cannot fill in an empty or incomplete Markdown article', t => {
  const run = fixture(t);
  assert.match(run({inside: {}}).error, /Markdown article: h1/);
  for (const key of Object.keys(complete)) {
    const report = run({inside: {...complete, [key]: 0}});
    assert.ok(report.error.includes('Markdown article: ' + key), key);
  }
  assert.match(run({code: 'plain'}).error, /### literal/);
});

test('unrelated headings, tables and code outside a complete article do not spoil it', t => {
  const run = fixture(t);
  assert.match(run({outside: {h1: 2, table: 2, 'pre code': 2}}).error, /fixture: article checked/);
});

test('file evidence identifies the raw staged bytes without asserting their producer', t => {
  const run = fixture(t);
  for (const html of ['<p>测试</p>\r\n', '<p>测试</p>\n']) {
    const report = run({html});
    assert.equal(report.document, 'native-markdown.html');
    assert.equal(report.documentBytes, Buffer.byteLength(html));
    assert.equal(report.documentSha256, createHash('sha256').update(html).digest('hex'));
    assert.doesNotMatch(JSON.stringify(report), /MaterialMarkdownDocument/);
  }
});

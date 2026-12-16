// cle-core#512: Pinkie's index.html loaded the entry as /assets/index-*.js?v=<hash>, while the
// core's lazy chunks import it back as ./index-*.js. A module URL is its identity, so the browser
// evaluated main.ts twice and every top-level install ran twice (two first-launch dialogs).
// This runs the CI packaging steps on a migrated-core fixture and counts entry evaluations.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

function migratedCore(tmp) {
  const openclaw = path.join(tmp, 'pkg/node_modules/openclaw');
  const control = path.join(openclaw, 'dist/control-ui');
  fs.mkdirSync(path.join(control, 'assets'), {recursive: true});
  fs.writeFileSync(
    path.join(openclaw, 'pinkie-patches.json'),
    JSON.stringify({schema: 1, patches: [{name: 'apply-pinkie-managed-skills', sha256: 'a'.repeat(64)}]}),
  );
  // Shaped like Vite output: the entry lazily loads chat-page, which imports the entry back.
  fs.writeFileSync(
    path.join(control, 'assets/index-core.js'),
    [
      'window.__entryEvals = (window.__entryEvals || 0) + 1;',
      'export const boot = 1;',
      'import("./chat-page-core.js").then(() => { window.__chatLoaded = true; });',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(control, 'assets/chat-page-core.js'),
    'import { boot } from "./index-core.js";\n// pinkie-process data-pinkie-thinking\nexport const chat = boot;\n',
  );
  fs.writeFileSync(
    path.join(control, 'index.html'),
    '<!doctype html><html lang="en"><head><script type="module" crossorigin src="./assets/index-core.js"></script>' +
      '</head><body><openclaw-app></openclaw-app></body></html>',
  );
  return control;
}

function pack(control) {
  const bundle = path.join(ROOT, 'tools/ui-parity/bundle.py');
  execFileSync(PYTHON, [bundle, 'install', '--root', ROOT, '--control-ui', control], {stdio: 'pipe'});
  execFileSync(process.execPath, [path.join(ROOT, 'tools/assets/stamp.mjs'), '--root', ROOT, '--control-ui', control], {
    stdio: 'pipe',
  });
  execFileSync(PYTHON, [bundle, 'check', '--root', ROOT, '--control-ui', control], {stdio: 'pipe'});
}

function serve(control) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    // Pinkie's own injections are not under test; answer them empty so their side effects stay
    // out of the count. The entry and chunks are served as packed.
    if (!rel.startsWith('assets/') && rel !== 'index.html') {
      res.setHeader('Content-Type', rel.endsWith('.css') ? 'text/css' : 'text/javascript');
      res.end('');
      return;
    }
    const file = path.join(control, rel);
    if (!file.startsWith(control) || !fs.existsSync(file)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Type', rel.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript');
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('packed entry <script src> matches every chunk import of the entry', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-single-entry-'));
  try {
    const control = migratedCore(tmp);
    pack(control);
    const html = fs.readFileSync(path.join(control, 'index.html'), 'utf8');
    const tags = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]*index-core\.js[^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(tags, ['/assets/index-core.js']);
    const chat = fs.readFileSync(path.join(control, 'assets/chat-page-core.js'), 'utf8');
    const imports = [...chat.matchAll(/["'`]\.\/(index-core\.js[^"'`]*)["'`]/g)].map((m) => m[1]);
    assert.deepEqual(imports, ['index-core.js']);
    // Resolved against /assets/, both spell exactly one URL.
    assert.equal(new URL(`./${imports[0]}`, 'http://x/assets/').href, new URL(tags[0], 'http://x/').href);
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
});

test('Pinkie mode evaluates the entry module (main.ts top level) exactly once', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-single-entry-pw-'));
  let server;
  let browser;
  try {
    const control = migratedCore(tmp);
    pack(control);
    server = await serve(control);
    const {chromium} = playwright();
    try {
      browser = await chromium.launch({headless: true});
    } catch {
      browser = await chromium.launch({headless: true, channel: 'chrome'});
    }
    const page = await browser.newPage();
    const entryUrls = new Set();
    page.on('request', (request) => {
      if (/\/assets\/index-core\.js/.test(request.url())) entryUrls.add(request.url());
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.__chatLoaded === true, null, {timeout: 30_000});
    assert.equal(await page.evaluate(() => window.__entryEvals), 1);
    assert.deepEqual([...entryUrls].map((u) => new URL(u).pathname + new URL(u).search), ['/assets/index-core.js']);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, {recursive: true, force: true});
  }
});

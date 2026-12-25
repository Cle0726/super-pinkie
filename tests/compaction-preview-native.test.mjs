import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('compaction preview uses the locked native controller without loading the old injection', {timeout: 120_000}, async () => {
  const child = spawn(process.execPath, ['tools/compaction-preview/serve.cjs'], {
    cwd: root, env: {...process.env, PORT: '0'}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let stdout = '', stderr = '', browser;
  child.stderr.on('data', data => { stderr += data; });
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Preview boot timed out: ${stderr}`)), 60_000);
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('exit', code => { clearTimeout(timer); reject(new Error(`Preview exited ${code}: ${stderr}`)); });
      child.stdout.on('data', data => {
        stdout += data;
        const match = stdout.match(/compaction preview on (http:\/\/\S+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    browser = await launchRealBrowser('chromium');
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    const errors = [], failures = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('requestfailed', request => failures.push(request.url()));
    await page.goto(url);
    await page.waitForFunction(() => window.__laolaoContextCompact?.readCompactionState && document.querySelector('#compaction-preview-controls'), null, {timeout: 20_000});
    assert.equal(await page.locator('script[src*="laolao-context-compact.js"]').count(), 0);
    const key = await page.evaluate(() => window.__fake.SK);
    const state = () => page.evaluate(k => window.__laolaoContextCompact.readCompactionState(k), key);
    const click = name => page.locator('#compaction-preview-controls').getByRole('button', {name, exact: true}).click();
    await click('开始');
    await page.waitForFunction(k => window.__laolaoContextCompact.readCompactionState(k)?.phase === 'active', key);
    await click('完成');
    await page.waitForFunction(k => window.__laolaoContextCompact.readCompactionState(k)?.phase === 'complete', key);
    const completed = await state();
    assert.equal(completed.beforeTokens, 182000);
    assert.equal(completed.afterTokens, 24000);
    await click('开始');
    await click('失败');
    await page.waitForFunction(k => window.__laolaoContextCompact.readCompactionState(k)?.phase === 'failed', key);
    const night = await page.evaluate(() => document.documentElement.hasAttribute('data-pinkie-night'));
    await click('昼/夜');
    await page.waitForFunction(before => document.documentElement.hasAttribute('data-pinkie-night') !== before, night);
    await click('昼/夜');
    await page.waitForFunction(before => document.documentElement.hasAttribute('data-pinkie-night') === before, night);
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
  }
});

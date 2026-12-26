import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  REPO_ROOT,
  assertRealPageLoaded,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

// M5's synthetic page reads these four real legacy files from disk. Keeping
// them is intentional; production's installed entry no longer loads them.
// Remaining disk-only sources stay until their direct readers are migrated.
// The explicit physical-deletion list records the unified retirement result;
// do not infer it from disk so accidental deletion or resurrection still fails.
const FIXTURE_CSS = ['theme','sidebar-surface','metre-skin','night']
  .map(name => 'laolao-' + name + '.css');
const DISK_ONLY_CSS = ['redesign']
  .map(name => 'laolao-' + name + '.css');
const RETIRED_CSS = ['workbench','platform-surface','ui-subtraction','composer-tray']
  .map(name => 'laolao-' + name + '.css');
const RETAINED_CSS = [...FIXTURE_CSS,...DISK_ONLY_CSS];
const NINE = new Set([...RETAINED_CSS, ...RETIRED_CSS]);
const nameOf = url => {
  try { return new URL(url, 'https://pinkie-fixture.invalid/').pathname.split('/').at(-1); }
  catch { return ''; }
};
const references = html => [...html.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)]
  .map(match => nameOf(match[1])).filter(name => NINE.has(name));

test('skin retirement: four synthetic fixtures and one disk-only source stay, four CSS files retire, and all nine production head links are absent', () => {
  const source = path.join(REPO_ROOT, 'ui/injections');
  const config = JSON.parse(fs.readFileSync(path.join(source, 'regions.json'), 'utf8'));
  const head = fs.readFileSync(path.join(source, 'laolao-head.fragment.html'), 'utf8');
  assert.deepEqual(references(head), []);
  const mapped = new Set(config.regions.flatMap(region => region.files ?? []));
  for (const name of RETAINED_CSS) {
    assert.ok(fs.statSync(path.join(source, name)).isFile(), `${name} stays on disk for M5 or other direct readers`);
    assert.ok(mapped.has(name), `${name} retains CSS ownership metadata`);
  }
  for (const name of RETIRED_CSS) {
    assert.equal(fs.existsSync(path.join(source, name)), false, `${name} physically retired`);
    const metadata = JSON.stringify(config);
    assert.ok(!metadata.includes(JSON.stringify(name)), `${name} removed from ownership lists`);
  }
});

test('installed native Control UI does not request retired skin links in sampled real scenes', {timeout: 240_000}, async t => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  let server, browser;
  try {
    const index = fs.readFileSync(path.join(installed.controlUiDir, 'index.html'), 'utf8');
    assert.deepEqual(references(index), [], 'the installed entry must omit all nine CSS link references');
    assert.match(index, /<script[^>]*type="module"[^>]*src="[^"]*assets\/index-[^"]+\.js"/);
    for (const name of RETAINED_CSS) {
      assert.ok(fs.statSync(path.join(installed.controlUiDir, name)).isFile(), `${name} remains packaged as a disk-only source`);
    }
    for (const name of RETIRED_CSS) {
      assert.equal(fs.existsSync(path.join(installed.controlUiDir, name)), false, `${name} absent from package`);
    }
    server = await startRealUiServer({
      controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir,
    });
    browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    // Observe requests before page creation/navigation, not only the final DOM
    // or successful resource timing entries; this catches attempted dynamic
    // loads too. The real harness still supplies the isolated synthetic gateway.
    for (const [scene, theme] of [
      ['home-chat','day'], ['home-project','night'], ['settings','day'], ['metre-board','night'],
    ]) await t.test(`${scene}/${theme}`, async sceneTest => {
      const requested = [];
      const observed = {
        async newContext(options) {
          const context = await browser.newContext(options);
          context.on('request', req => {
            const name = nameOf(req.url());
            if (NINE.has(name)) requested.push(name);
          });
          return context;
        },
      };
      const {context,page,pageErrors,failedRequests} = await openRealScenePage(
        observed, server.origin, scene, theme, {lockPerfClock:true, timezoneId:'UTC'},
      );
      try {
        const proof = await assertRealPageLoaded(page);
        assert.deepEqual(proof.missingEntries, []);
        sceneTest.diagnostic(`retained injection tags: ${proof.laolaoTags}; missing declared entries: ${proof.missingEntries.length}`);
        assert.deepEqual(await page.evaluate(names => [...document.querySelectorAll('link[href]')]
          .map(link => new URL(link.href).pathname.split('/').at(-1))
          .filter(name => names.includes(name)), [...NINE]), []);
        assert.deepEqual(requested, [], 'no removed skin request in this sampled path');
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(failedRequests, []);
        if (scene === 'home-chat' && theme === 'day') {
          const removed = await page.evaluate(() => {
            const tags = [...document.querySelectorAll('script[src]')]
              .filter(node => new URL(node.src).pathname === '/laolao-dom-watch.js');
            tags.forEach(node => node.remove());
            return tags.length;
          });
          assert.equal(removed, 1, 'negative removes one genuine retained declaration');
          await assert.rejects(() => assertRealPageLoaded(page), /Missing declared Pinkie UI entries: \/laolao-dom-watch\.js(?:,|$)/);
        }
      } finally { await context.close(); }
    });
  } finally {
    await browser?.close();
    await server?.close();
    installed.cleanup();
  }
});

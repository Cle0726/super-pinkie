import assert from 'node:assert/strict';
import test from 'node:test';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('skills real page: a failed install requires a fresh preview', {timeout: 120_000}, async t => {
  const ui = installRealControlUi();
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir, ports: [0]});
  t.after(async () => { await server.close(); ui.cleanup(); });
  const browser = await launchRealBrowser();
  let cleanupPage;
  t.after(async () => {
    try { await cleanupPage?.(); } finally { await browser.close(); }
  });
  const {page, context, meta, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board');
  cleanupPage = async () => {
    try {
      await page.evaluate(() => document.querySelector('[data-skill-install-test-host]')?.remove());
    } finally { await context.close(); }
  };
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === server.origin ? route.fallback() : route.abort());
  await page.goto(server.origin + '/skills?harnessSession=active&session=' + encodeURIComponent(meta.sessionKey));
  const skillsPage = page.locator('openclaw-skills-page');
  const pageCard = skillsPage.locator('.pk-skill-install');
  await pageCard.first().waitFor({state: 'visible'});
  await page.waitForFunction(() => typeof window.Pinkie?.skillInstall?.mount === 'function');
  assert.equal(await pageCard.count(), 1);
  const native = skillsPage.locator('pk-skill-install-card');
  let card = pageCard;
  if (await native.count()) {
    assert.equal(await native.locator('.pk-skill-install').count(), 1, 'native card keeps its place');
    await skillsPage.evaluate(element => {
      const host = document.createElement('div');
      host.setAttribute('data-skill-install-test-host', '');
      element.before(host);
      window.Pinkie.skillInstall.mount(host);
    });
    card = page.locator('[data-skill-install-test-host] .pk-skill-install');
  }
  await card.waitFor({state: 'visible'});

  await page.evaluate(() => {
    const bridge = window.__laolaoSidebar;
    const request = bridge.gwRequest;
    const fixture = bridge.confirmFailureFixture = {previews: 0, calls: [], cancels: []};
    bridge.gwRequest = (method, params, timeout) => {
      if (method === 'pinkie.skills.installPreview') return Promise.resolve({
        token: 'preview-' + ++fixture.previews,
        files: [{path: 'example/SKILL.md'}],
        skills: [{name: 'example'}],
        mcpWarnings: ['合成预览警告'],
      });
      if (method === 'pinkie.skills.installCancel') {
        fixture.cancels.push(params.token);
        return Promise.reject(new Error('合成预览已清理'));
      }
      if (method === 'pinkie.skills.installConfirm') {
        fixture.calls.push(params.token);
        if (fixture.calls.length === 1) return Promise.reject(new Error('合成保存失败，预览已失效'));
        return Promise.resolve({ok: true, installed: ['example']});
      }
      return request.call(bridge, method, params, timeout);
    };
  });
  const input = card.locator('.pk-skill-install__url');
  const preview = card.getByRole('button', {name: '预览', exact: true});
  const install = card.locator('.pk-skill-install__confirm');
  const status = card.locator('.pk-skill-install__status');
  await input.fill('https://github.com/synthetic/example');
  await preview.click();
  await install.waitFor({state: 'visible'});
  assert.match(await card.innerText(), /合成预览警告/);
  await install.click();
  await status.filter({hasText: '合成保存失败，预览已失效'}).waitFor();
  assert.equal(await install.isVisible(), false, 'failed confirm must hide the stale install action');
  assert.equal(await card.locator('.pk-skill-install__cancel').isVisible(), false);
  assert.equal(await card.locator('.pk-skill-install__pick').count(), 0);
  assert.equal(await card.locator('.pk-skill-install__path').count(), 0);
  assert.doesNotMatch(await card.innerText(), /合成预览警告/);
  assert.equal(await input.isEditable(), true);
  assert.equal(await input.inputValue(), 'https://github.com/synthetic/example');
  await preview.click();
  await install.waitFor({state: 'visible'});
  await install.click();
  await status.filter({hasText: 'example'}).waitFor();
  assert.deepEqual(await page.evaluate(() => {
    const {calls, cancels} = window.__laolaoSidebar.confirmFailureFixture;
    return {calls, cancels};
  }), {calls: ['preview-1', 'preview-2'], cancels: ['preview-1']});
  assert.equal(await pageCard.count(), 1);
  assert.deepEqual(pageErrors, []);
});

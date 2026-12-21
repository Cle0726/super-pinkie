import assert from 'node:assert/strict';
import test from 'node:test';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('skills real page: opt in to MCP from a skills-free repository', {timeout: 120_000}, async t => {
  const ui = installRealControlUi();
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir, ports: [0]});
  t.after(async () => { await server.close(); ui.cleanup(); });
  const browser = await launchRealBrowser();
  let cleanupPage;
  t.after(async () => {
    try { await cleanupPage?.(); } finally { await browser.close(); }
  });
  const {page, context, meta, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board');
  const host = page.locator('[data-skill-install-test-host]');
  cleanupPage = async () => {
    try {
      await page.evaluate(() => document.querySelector('[data-skill-install-test-host]')?.remove());
    } finally {
      await context.close();
    }
  };
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === server.origin ? route.fallback() : route.abort());
  await page.goto(server.origin + '/skills?harnessSession=active&session=' + encodeURIComponent(meta.sessionKey));
  await page.setViewportSize({width: 820, height: 480});
  const skillsPage = page.locator('openclaw-skills-page');
  const pageCard = skillsPage.locator('.pk-skill-install');
  await pageCard.first().waitFor({state: 'visible'});
  await page.waitForFunction(() => typeof window.Pinkie?.skillInstall?.mount === 'function');
  assert.equal(await pageCard.count(), 1, 'the skills page must only show one install card');
  const nativeCard = skillsPage.locator('pk-skill-install-card');
  let form = pageCard;
  if (await nativeCard.count()) {
    assert.equal(await nativeCard.locator('.pk-skill-install').count(), 1,
      'the injection must yield to the native card');
    await skillsPage.evaluate(element => {
      const target = document.createElement('div');
      target.setAttribute('data-skill-install-test-host', '');
      element.before(target);
      window.Pinkie.skillInstall.mount(target);
    });
    form = host.locator('.pk-skill-install');
    t.diagnostic('Native card left in place; exercising the isolated injection');
  } else {
    t.diagnostic('Exercising the automatically mounted injection');
  }
  await form.waitFor({state: 'visible'});
  const input = form.locator('.pk-skill-install__url');
  const preview = form.getByRole('button', {name: '预览', exact: true});
  const install = form.getByRole('button', {name: '安装', exact: true});
  const out = form.locator('.pk-skill-install__status');
  const first = 'https://github.com/synthetic/alpha';
  const second = 'https://github.com/synthetic/beta';
  await page.evaluate(() => {
    const bridge = window.__laolaoSidebar;
    const original = bridge.gwRequest;
    const fixture = bridge.mcpInstallFixture = {cancels: [], confirms: [], rejectNext: false};
    bridge.gwRequest = (method, params, timeout) => {
      if (method === 'pinkie.skills.installPreview') {
        const token = params.url.split('/').at(-1);
        return Promise.resolve({
          token,
          files: [{path: '.mcp.json'}],
          skills: [],
          mcp: [{name: 'one'}, {name: 'two'}],
          mcpWarnings: ['有一条配置无效，已跳过。'],
        });
      }
      if (method === 'pinkie.skills.installCancel') {
        fixture.cancels.push(params.token);
        return Promise.resolve({ok: true});
      }
      if (method === 'pinkie.skills.installConfirm') {
        fixture.confirms.push(params);
        return new Promise((resolve, reject) => {
          fixture.complete = () => {
            if (fixture.rejectNext) {
              fixture.rejectNext = false;
              reject(new Error('合成的保存失败'));
            } else resolve({ok: true, installed: [], mcpInstalled: ['two']});
          };
        });
      }
      return original.call(bridge, method, params, timeout);
    };
  });

  await input.fill(first);
  await preview.click();
  await form.locator('.pk-skill-install__path').waitFor();
  assert.equal(await install.isVisible(), true, 'MCP-only must show the install action');
  assert.equal(await install.isEnabled(), false, 'connectors are not selected implicitly');
  const one = form.getByRole('checkbox', {name: 'MCP · one', exact: true});
  const two = form.getByRole('checkbox', {name: 'MCP · two', exact: true});
  assert.match(await form.innerText(), /有一条配置无效，已跳过/);
  assert.equal(await one.isChecked(), false);
  await two.focus();
  await two.press('Space');
  assert.equal(await install.isEnabled(), true);
  await two.press('Space');
  assert.equal(await install.isEnabled(), false);

  await input.fill(second);
  assert.equal(await install.isVisible(), false, 'old MCP selections disappear after URL change');
  assert.equal(await one.count(), 0);
  assert.doesNotMatch(await form.innerText(), /有一条配置无效/);
  await preview.click();
  await two.waitFor();
  assert.equal(await two.isChecked(), false);
  await two.check();
  await install.click();
  assert.equal(await input.isEditable(), false, 'the confirmed URL cannot change in flight');
  await page.evaluate(() => window.__laolaoSidebar.mcpInstallFixture.complete());
  await out.filter({hasText: '已安装 MCP：two'}).waitFor();
  assert.equal(await input.isEditable(), true);
  await input.fill(first);
  await preview.click();
  await one.check();
  await page.evaluate(() => { window.__laolaoSidebar.mcpInstallFixture.rejectNext = true; });
  await install.click();
  assert.equal(await input.isEditable(), false);
  await page.evaluate(() => window.__laolaoSidebar.mcpInstallFixture.complete());
  await out.filter({hasText: '合成的保存失败'}).waitFor();
  assert.equal(await input.isEditable(), true, 'a rejected confirm also unlocks the URL');
  await input.fill(second);
  await preview.click();
  await two.waitFor();
  assert.equal(await two.isChecked(), false, 'a fresh preview cannot reuse the previous selection');
  assert.deepEqual(await page.evaluate(() => {
    const {cancels, confirms} = window.__laolaoSidebar.mcpInstallFixture;
    return {cancels, confirms};
  }), {
    cancels: ['alpha', 'alpha'],
    confirms: [{token: 'beta', skills: [], mcp: ['two']}, {token: 'alpha', skills: [], mcp: ['one']}],
  });
  assert.equal(await pageCard.count(), 1, 'the skills page still has only one install card');
  assert.deepEqual(pageErrors, []);
});

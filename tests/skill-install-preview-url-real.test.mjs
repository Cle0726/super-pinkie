import assert from 'node:assert/strict';
import test from 'node:test';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('skills real page: a preview never belongs to a different repository URL', {timeout: 120_000}, async t => {
  const ui = installRealControlUi();
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir, ports: [0]});
  t.after(async () => { await server.close(); ui.cleanup(); });
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {page, context, meta, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board');
  t.after(() => context.close());
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === server.origin ? route.fallback() : route.abort());
  await page.goto(server.origin + '/skills?harnessSession=active&session=' + encodeURIComponent(meta.sessionKey));
  await page.setViewportSize({width: 820, height: 480});
  const form = page.locator('openclaw-skills-page .pk-skill-install');
  await form.waitFor({state: 'visible'});
  const input = form.locator('.pk-skill-install__url');
  const preview = form.getByRole('button', {name: '预览', exact: true});
  const confirm = form.locator('.pk-skill-install__confirm');
  const a = 'https://github.com/synthetic/alpha';
  const b = 'https://github.com/synthetic/beta';
  await page.evaluate(() => {
    const sidebar = window.__laolaoSidebar;
    const original = sidebar.gwRequest;
    const mock = window.__previewFixture = {urls: [], cancels: [], installs: 0};
    sidebar.gwRequest = (method, params, timeout) => {
      if (method === 'pinkie.skills.installPreview') {
        mock.urls.push(params.url);
        return new Promise(resolve => { mock.resolve = resolve; });
      }
      if (method === 'pinkie.skills.installCancel') {
        mock.cancels.push(params.token);
        return Promise.resolve({ok: true});
      }
      if (method === 'pinkie.skills.installConfirm') {
        mock.installs++;
        return Promise.reject(new Error('fixture forbids installation'));
      }
      return original.call(sidebar, method, params, timeout);
    };
  });
  const response = (name) => page.evaluate(name => window.__previewFixture.resolve({
    token: name, files: [{path: name + '/SKILL.md'}], skills: [{name}],
  }), name);
  const count = () => form.locator('.pk-skill-install__pick').count();
  await input.fill(a);
  await preview.click();
  await page.waitForFunction(() => window.__previewFixture.urls.length === 1);
  await input.fill(b);
  await response('alpha');
  await preview.waitFor({state: 'visible'});
  await page.waitForFunction(() => !document.querySelector('.pk-skill-install__preview').disabled);
  assert.deepEqual({hidden: !(await confirm.isVisible()), picks: await count()}, {hidden: true, picks: 0},
    'an old preview must not make its install button or checkboxes available for the new URL');

  await preview.click();
  await page.waitForFunction(() => window.__previewFixture.urls.length === 2);
  await response('beta');
  await confirm.waitFor({state: 'visible'});
  assert.equal(await form.locator('.pk-skill-install__pick').getAttribute('value'), 'beta');
  await input.fill(' ' + b + ' ');
  assert.equal(await confirm.isVisible(), true, 'whitespace does not change the normalized URL');
  await input.fill(a);
  assert.deepEqual({hidden: !(await confirm.isVisible()), picks: await count()}, {hidden: true, picks: 0});
  assert.deepEqual(await page.evaluate(() => {
    const {urls, cancels, installs} = window.__previewFixture;
    return {urls, cancels, installs};
  }), {urls: [a, b], cancels: ['alpha', 'beta'], installs: 0});
  assert.deepEqual(pageErrors, []);
});

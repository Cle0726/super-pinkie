// The packaged boot registry owns the fixture; no retired injection is loaded.
async function openFixture(browser, {live = '', draftSrc = null, draftTgt = null, error = null} = {}) {
  const {bootControlUi} = await import('./control-ui-native.mjs');
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
  const warnings = [];
  const errors = [];
  page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
  page.on('pageerror', e => errors.push(e.message));
  const origin = 'http://desensitize-native.test';
  await page.route('**/*', route => route.abort());
  await page.route(origin + '/', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><html data-theme-mode="light" data-laolao-mode="unrestricted"><body><form class="agent-chat__input"><div class="agent-chat__composer-shell"><div class="agent-chat__composer-combobox"><textarea></textarea></div><div class="agent-chat__composer-actions"></div></div></form></body></html>'}));
  try {
    await page.goto(origin + '/');
    await page.evaluate(({live, draftSrc, draftTgt}) => {
      document.querySelector('.agent-chat__composer-combobox textarea').value = live;
      if (draftSrc !== null) localStorage.setItem('laolao:ds-src', draftSrc);
      if (draftTgt !== null) localStorage.setItem('laolao:ds-tgt', draftTgt);
    }, {live, draftSrc, draftTgt});
    await bootControlUi(page, () => !!window.__pinkieDesensitizeMini);
    // Mode boot initially normalizes the empty fixture to chat; select the
    // unrestricted session using the production mode-change notification.
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-laolao-mode', 'unrestricted');
      window.dispatchEvent(new CustomEvent('laolao:modechange'));
    });
    await page.waitForFunction(() => !!document.querySelector('.laolao-desensitize-btn') && !!document.getElementById('laolao-desensitize-css'));
    if (error !== null) {
      await page.evaluate(message => {
        window.__laolaoSidebar = {...window.__laolaoSidebar, async gwRequest(method) {
          if (method !== 'pinkie.desensitize.rewrite') throw new Error('Unexpected fixture RPC: ' + method);
          throw new Error(message);
        }};
      }, error);
    }
    await page.locator('.laolao-desensitize-btn').click();
    await page.locator('#laolao-desensitize-pop').waitFor();
    return {page, warnings, errors};
  } catch (error) {
    await page.close();
    throw error;
  }
}

module.exports = {openFixture};

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/${name}`, import.meta.url));

test('学习聊天保留三个开发中入口，点击、键盘和分屏均不跳转；不挂载备考倒计时', {timeout: 180000}, async t => {
  const headFragment = fs.readFileSync(injection('laolao-head.fragment.html'), 'utf8');
  assert.doesNotMatch(headFragment, /<(?:script|link)\b[^>]*laolao-learning-reminder/i);

  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({viewport: {width: 1280, height: 800}});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  // Mount the production injections directly on an isolated learning-chat host
  // so this regression stays decoupled from cle-core K6 native rail/reminder modules.
  const url = 'https://dev-entries-fixture.invalid/?session=agent%3Alearning%3Adev-entries';
  await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
    : route.abort());
  await page.goto(url);
  await page.setContent(`<!doctype html><html data-theme-mode="light" data-laolao-mode="learning"><body>
    <style>
      .laolao-toast{position:fixed;left:50%;bottom:24px;opacity:0;visibility:hidden}
      .laolao-toast.laolao-toast--show{opacity:1;visibility:visible}
    </style>
    <aside class="sidebar"><nav class="sidebar-nav"><div class="nav-section__items"></div></nav></aside>
    <main class="shell shell--chat">
      <textarea rows="3"></textarea>
      <aside class="chat-workspace-rail"></aside>
    </main>
  </body></html>`);
  await page.evaluate(() => {
    let timer = null;
    window.__laolaoToast = text => {
      let el = document.querySelector('.laolao-toast');
      if (!el) {
        el = document.createElement('div');
        el.className = 'laolao-toast';
        el.setAttribute('role', 'status');
        document.body.appendChild(el);
      }
      el.textContent = text;
      requestAnimationFrame(() => el.classList.add('laolao-toast--show'));
      clearTimeout(timer);
      timer = setTimeout(() => el.classList.remove('laolao-toast--show'), 2600);
    };
  });
  await page.addStyleTag({path: injection('laolao-study-desk.css')});
  await page.addStyleTag({path: injection('laolao-study-desk-split.css')});
  await page.addScriptTag({path: injection('laolao-party-entry.js')});
  await page.addScriptTag({path: injection('laolao-roundtable-entry.js')});
  await page.addScriptTag({path: injection('laolao-study-desk.js')});
  await page.addScriptTag({path: injection('laolao-study-desk-split.js')});

  const initialUrl = page.url();
  const composer = page.locator('textarea:visible, [contenteditable="true"]:visible').first();
  const draft = '这段学习草稿应保留';
  await composer.fill(draft, {timeout: 8000});
  const notice = page.locator('.laolao-toast--show');
  const check = async action => {
    await page.evaluate(() => document.querySelector('.laolao-toast')?.classList.remove('laolao-toast--show'));
    await action();
    await notice.waitFor({state: 'visible', timeout: 2500});
    assert.equal(await notice.textContent(), '这个模式还在开发中，碧琪先陪你在这里聊吧。');
    assert.equal(page.url(), initialUrl);
    assert.equal(context.pages().length, 1);
    assert.equal(await page.locator('html').getAttribute('data-laolao-mode'), 'learning');
    assert.equal(await page.locator('html').getAttribute('data-pinkie-study-desk'), 'chat');
    assert.equal(await composer.evaluate(el => el.value ?? el.innerText), draft);
  };
  for (const [selector, name] of [['.pinkie-desk-entry', '学习台'], ['#pinkie-party-entry', '派对空间'], ['#pinkie-roundtable-entry', '灵感圆桌']]) {
    const entry = page.locator(selector);
    await entry.waitFor({state: 'visible', timeout: 6000});
    assert.equal(await entry.textContent(), name);
    assert.equal(await entry.getAttribute('href'), null);
    await check(() => entry.click({timeout: 4000}));
    await check(() => entry.press('Enter'));
  }
  await check(() => page.keyboard.press('Meta+j'));
  await check(() => page.evaluate(() => window.__pinkieStudyDesk.go('today')));
  await check(() => page.evaluate(() => window.__pinkieStudyDesk.setLayout('single-chat')));
  await check(() => page.evaluate(() => window.__pinkieStudyDesk.readerContext()));
  assert.equal(await page.locator('#pinkie-learning-reminder, script[src*="laolao-learning-reminder"]').count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.__pinkieLearningReminder)), false);
  assert.deepEqual(pageErrors, []);
});

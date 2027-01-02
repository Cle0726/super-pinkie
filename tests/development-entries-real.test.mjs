import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {withNativeRail} from './helpers/native-rail-entry-check.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/${name}`, import.meta.url));

test('学习台开发中入口：点击、键盘和分屏均不跳转；不挂载备考倒计时', {timeout: 180000}, async t => {
  const headFragment = fs.readFileSync(injection('laolao-head.fragment.html'), 'utf8');
  assert.doesNotMatch(headFragment, /<(?:script|link)\b[^>]*laolao-learning-reminder/i);

  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(() => browser.close());
  const context = await browser.newContext({viewport: {width: 1280, height: 800}});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  // Exercise native Study Desk and reminder through the shipped Control UI
  // registry. Party/roundtable use the actual mounted native rail test below.
  const url = 'http://dev-entries-fixture.invalid/?session=agent%3Alearning%3Adev-entries';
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
      <header class="pk-workspace-header" style="position:fixed;right:0;top:0;width:120px;height:30px"></header>
      <textarea rows="3"></textarea>
      <aside class="chat-workspace-rail"></aside>
    </main>
  </body></html>`);
  await page.evaluate(() => {
    localStorage.setItem('laolao:active-mode', 'learning');
    window.__testDevEntriesCalls = [];
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      window.__testDevEntriesCalls.push([method, params]);
      return {exams: [{id: 'synthetic-exam', name: '模拟考试', date: '2099-12-31', daysLeft: 30}]};
    }};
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
  // bootControlUi mounts the compiled native Study Desk styles.
  await bootControlUi(page, () => !!document.querySelector('.pinkie-desk-entry') && !!window.Pinkie?.learning?.reminder && !!window.Pinkie?.learning?.library);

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
  for (const [selector, name] of [['.pinkie-desk-entry', '学习台']]) {
    const entry = page.locator(selector);
    await entry.waitFor({state: 'visible', timeout: 6000});
    assert.equal(await entry.textContent(), name);
    assert.equal(await entry.getAttribute('href'), null);
    await check(() => entry.click({timeout: 4000}));
    await check(() => entry.press('Enter'));
  }
  await check(() => page.keyboard.press('Meta+j'));
  // The native desk does not expose a window controller. The entry delegates
  // to go(), Cmd+J tests the public split action, and library.open() traverses
  // the real native readerContext() guard before any book RPC. Native direct
  // go/setLayout/readerContext coverage lives in study-desk-core.test.ts.
  await check(() => page.locator('.pinkie-desk-entry').click());
  await check(() => page.evaluate(() => window.Pinkie.learning.library.open('synthetic-book')));
  assert.equal(await page.evaluate(() => window.__testDevEntriesCalls.filter(([method]) => method === 'pinkie.learning.library.book').length), 0);
  await page.evaluate(() => { window.__testDevEntriesCalls.length = 0; });
  await page.evaluate(() => window.Pinkie.learning.reminder.refresh());
  assert.equal(await page.evaluate(() => window.__testDevEntriesCalls.filter(([method]) => method === 'pinkie.learning.desk.today').length), 0);
  assert.deepEqual(await page.evaluate(() => window.Pinkie.learning.reminder.getExams()), []);
  assert.equal(await page.locator('.pinkie-reader').count(), 0);
  assert.equal(await page.locator('#pinkie-learning-reminder, script[src*="laolao-learning-reminder"]').count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.__pinkieLearningReminder)), false);
  assert.deepEqual(pageErrors, []);
});

test('外观定制替代开发中的两个入口；点击和键盘预览均保留草稿与当前模式', {timeout:180000}, async () => {
  await withNativeRail(async ({page,context,pageErrors}) => {
    const initialUrl=page.url();
    const composer=page.locator('.agent-chat__composer-combobox textarea:visible, .agent-chat__input textarea:visible').first();
    const draft='这段学习草稿应保留';
    await composer.fill(draft);
    const entry=page.getByRole('button',{name:'外观定制',exact:true});
    const panel=page.getByRole('dialog',{name:'外观定制'});
    assert.equal(await entry.count(),1);
    assert.equal(await page.locator('#pinkie-party-entry:visible,#pinkie-roundtable-entry:visible').count(),0);
    for(const action of [()=>entry.click(),()=>entry.press('Enter')]){
      await action();
      await panel.waitFor();
      await panel.getByRole('button',{name:'极光'}).click();
      await page.keyboard.press('Escape');
      await panel.waitFor({state:'detached'});
      await page.waitForSelector('#pinkie-appearance-wall',{state:'detached'});
      assert.equal(page.url(),initialUrl);
      assert.equal(context.pages().length,1);
      assert.equal(await page.locator('html').getAttribute('data-laolao-mode'),'learning');
      assert.equal(await composer.inputValue(),draft);
    }
    assert.deepEqual(pageErrors,[]);
  });
});

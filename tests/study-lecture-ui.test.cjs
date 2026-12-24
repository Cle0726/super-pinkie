const assert = require('node:assert/strict');
const test = require('node:test');

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';

let browser, server, installed;
test.before(async () => {
  const h = await import('./visual/lib/real-harness.mjs');
  const executablePath = engine === 'chromium' && process.env.PINKIE_LECTURE_CHROMIUM_PATH;
  if (executablePath) {
    const {playwright} = await import('../tools/study-desk/harness.mjs');
    browser = await playwright().chromium.launch({headless: true, executablePath});
  } else {
    browser = await h.launchRealBrowser(engine);
  }
  installed = h.installRealControlUi({repoRoot: h.REPO_ROOT});
  server = await h.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: h.REPO_ROOT, runDir: installed.runDir});
});
test.after(async () => {
  await browser?.close();
  await server?.close();
  installed?.cleanup();
});

async function fixture(t, {blockedStorage = false} = {}) {
  const ctx = await browser.newContext({viewport: {width: 320, height: 700}});
  t.after(() => ctx.close());
  const origin = server.origin;
  await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  if (blockedStorage) await ctx.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('disabled', 'SecurityError'); }});
  });
  const page = await ctx.newPage();
  await page.goto(origin + '/chat?harnessSession=active');
  async function load() {
    await page.waitForFunction(() => window.Pinkie?.studyLecture?.lectureNode !== undefined);
    await page.evaluate(() => {
      const desk = document.createElement('main');
      desk.id = 'pinkie-study-desk';
      const mount = document.createElement('div');
      mount.className = 'mount';
      mount.style.width = '290px';
      desk.append(mount);
      document.body.replaceChildren(desk);
    });
  }
  return {page, load};
}

const sample = [
  '完整官方译文：我们依靠团队。',
  '先看选项识考点',
  'depend on 是固定搭配。',
  '逐词带读',
  '第 1 句：We depend on our team.',
  'depend 迪盆德 依靠 | 记忆：想象撑棚顶的柱子',
  'on 昂 在……上 ✅',
  '一块块大白话',
  'depend on → 依靠',
  '整句通译：我们依靠自己的团队。',
  '易错点：介词用 on。',
  '四个选项逐词扫',
  'depend on 迪盆德昂 依靠',
  '送分搭配',
  'rely on 也表示依靠。',
  '一句话钉牢：depend 后用 on。'
].join('\r\n');

async function fillLecture(page, text) {
  await page.evaluate(text => document.querySelector('.mount').append(Pinkie.studyLecture.lectureNode(text)), text);
}
async function addControls(page) {
  await page.evaluate(() => {
    const state = {root: document.querySelector('#pinkie-study-desk')};
    const el = (tag, cls, txt) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (txt != null) node.textContent = txt;
      return node;
    };
    const button = (txt, fn, cls) => { const node = el('button', cls, txt); node.type = 'button'; node.onclick = fn; return node; };
    const study = Pinkie.studyLecture.makeControls({state, el, button});
    document.querySelector('.mount').append(study.lectureSizeControl());
  });
}
const sizeOf = locator => locator.evaluate(el => getComputedStyle(el).fontSize);

test('structured explanations render linked steps, glosses, reference, warning and summary as text', async t => {
  const {page, load} = await fixture(t);
  await load();
  const markup = '<b data-spoof>raw text</b>';
  await fillLecture(page, sample + '\r\n' + markup);
  assert.deepEqual(await page.locator('.pkp-sec').evaluateAll(nodes => nodes.map(n => n.dataset.kind)), ['prose', 'words', 'chunks', 'opts', 'prose']);
  assert.equal(await page.locator('.pkp-refbox p').textContent(), '我们依靠团队。');
  assert.equal(await page.locator('.pkp-wrow.has-memo .pkp-memo').textContent(), '记想象撑棚顶的柱子');
  assert.equal(await page.locator('.pkp-wrow.is-hit .pkp-en').textContent(), 'on');
  assert.equal(await page.locator('.pkp-whole').textContent(), '整句我们依靠自己的团队。');
  assert.match(await page.locator('.pkp-pit').textContent(), /介词用 on/);
  assert.match(await page.locator('.pkp-pin .pkp-p').textContent(), /depend 后用 on/);
  assert.equal(await page.locator('.pkp-pin .pkp-p').textContent().then(s => s.endsWith(markup)), true);
  assert.equal(await page.locator('[data-spoof]').count(), 0);
});

test('legacy slash-separated reading preserves prose, syllables and translation', async t => {
  const {page, load} = await fixture(t);
  await load();
  await fillLecture(page, '先看这句。\n带读：We 我们（威）/ depend 依靠（迪 盆 德）\n\n整句：我们依靠自己的团队。');
  assert.equal(await page.locator('.pkp-say').textContent(), '先看这句。');
  assert.deepEqual(await page.locator('.pkp-read .pkp-en').allTextContents(), ['We', 'depend']);
  assert.deepEqual(await page.locator('.pkp-read .pkp-py').allTextContents(), ['威', '迪·盆·德']);
  assert.equal(await page.locator('.pkp-whole').textContent(), '整句我们依靠自己的团队。');
});

test('accessible font control applies immediately, clamps 18–48px and persists across reload', async t => {
  const {page, load} = await fixture(t);
  await load();
  await fillLecture(page, sample);
  await addControls(page);
  const slider = page.getByRole('slider', {name: '讲解字号'});
  const word = page.locator('.pkp-wrow .pkp-en').first();
  const preview = page.locator('.desk-lecture-size-preview');
  assert.equal(await slider.inputValue(), '26');
  assert.equal(await sizeOf(word), '26px');
  await slider.focus(); await page.keyboard.press('Home');
  assert.equal(await sizeOf(word), '18px');
  await page.getByRole('button', {name: '讲解字号减小'}).click();
  assert.equal(await slider.inputValue(), '18');
  await page.getByRole('button', {name: '讲解字号增大'}).click();
  assert.equal(await sizeOf(word), '20px');
  await slider.focus(); await page.keyboard.press('End');
  assert.equal(await sizeOf(word), '48px');
  assert.equal(await sizeOf(preview), '48px');
  await page.getByRole('button', {name: '讲解字号增大'}).click();
  assert.equal(await slider.inputValue(), '48');
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--pkp-lecture')), '');
  await page.reload(); await load(); await addControls(page); await fillLecture(page, sample);
  assert.equal(await slider.inputValue(), '48');
  assert.equal(await sizeOf(word), '48px');
});

test('disabled storage keeps the controls usable until tab reload', async t => {
  const {page, load} = await fixture(t, {blockedStorage: true});
  await load();
  await addControls(page);
  const slider = page.getByRole('slider', {name: '讲解字号'});
  const up = page.getByRole('button', {name: '讲解字号增大'});
  assert.equal(await slider.inputValue(), '26');
  await up.click(); await up.click();
  assert.equal(await slider.inputValue(), '30');
  await page.reload(); await load(); await addControls(page);
  assert.equal(await slider.inputValue(), '26');
});

test('feedback requests each explanation mode independently, retries a failed read, and switches via per-card cache', async t => {
  const {page, load} = await fixture(t);
  await load();
  await page.evaluate(() => {
    const box = document.querySelector('.mount');
    const row = document.createElement('div');
    box.append(row);
    const makeButton = label => {
      const b = document.createElement('button'), text = document.createElement('span');
      text.textContent = label; b.append(text); return b;
    };
    window.qaLecture = {calls: [], opened: 0};
    const request = payload => {
      qaLecture.calls.push(payload);
      if (!payload.mode) return Promise.resolve({text: '逐词带读\ndepend 迪盆德 依靠'});
      if (qaLecture.calls.length === 3) return Promise.resolve({text: '逐词带读\nrely 瑞赖 依赖'});
      return new Promise(resolve => { qaLecture.failedRead = () => resolve({error: '带读暂时失败'}); });
    };
    row.append(...Pinkie.studyLecture.makeExplanation({box, row, makeButton, request, base: {setId:'qa', itemId:'one'}, openModel: () => qaLecture.opened++}));
  });
  const all = page.getByRole('button', {name: '讲给我听'});
  const read = page.getByRole('button', {name: '带读+搭配'});
  const calls = () => page.evaluate(() => qaLecture.calls);
  assert.deepEqual(await calls(), []);
  await all.click();
  assert.equal(await page.locator('[data-mode="full"] .pkp-en').textContent(), 'depend');
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await read.click();
  assert.equal(await all.isDisabled(), true, 'the second request prevents an overlapping full request');
  await page.evaluate(() => qaLecture.failedRead());
  const retry = page.getByRole('button', {name: '重试带读'});
  await retry.waitFor();
  assert.equal(await all.getAttribute('aria-pressed'), 'true', 'preserves the displayed full lecture on a read error');
  await page.getByRole('button', {name: '切换模型'}).click();
  assert.equal(await page.evaluate(() => qaLecture.opened), 1);
  await retry.click();
  assert.equal(await page.locator('[data-mode="read"] .pkp-en').textContent(), 'rely');
  assert.equal(await read.getAttribute('aria-pressed'), 'true');
  await all.click();
  assert.equal(await page.locator('[data-mode="full"] .pkp-en').textContent(), 'depend');
  assert.deepEqual(await calls(), [
    {setId:'qa', itemId:'one'},
    {setId:'qa', itemId:'one', mode:'read'},
    {setId:'qa', itemId:'one', mode:'read'}
  ]);
});

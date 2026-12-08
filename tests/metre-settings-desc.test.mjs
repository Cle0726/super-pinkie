// 协调者 12-08 01:18：Metre 模式的设置页不许有解释性灰字，只留标签、状态、报错、一句操作提示；碧琪模式不动。
// 静态说明一律打标记类 pinkie-user-settings__desc，laolao-settings-user.css 只在
// html[data-laolao-mode="metre"] 下把它藏起来（无 !important，换模式即时生效）。
// 状态 / 计数 / 报错用的 __hint 不打标，两种模式都要看得见。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const inj = (f) => fileURLToPath(new URL('../ui/injections/' + f, import.meta.url));
const src = (f) => readFileSync(inj(f), 'utf8');
const DESC = 'pinkie-user-settings__desc';
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const launch = () => playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})});

test('settings-user row() / card() helpers mark their static hint as a description', () => {
  const s = src('laolao-settings-user.js');
  assert.match(s, /if \(hint\) element\("span", "pinkie-user-settings__hint pinkie-user-settings__desc", copy, hint\)/);
  assert.match(s, /if \(hint\) element\("p", "pinkie-user-settings__card-hint pinkie-user-settings__desc", section, hint\)/);
  // 页头说明、权限说明、外观里的语音说明也是静态说明。
  assert.match(s, /element\("p", "pinkie-user-settings__intro-copy pinkie-user-settings__desc", intro, "把常用的几件事/);
  assert.match(s, /element\("p", "pinkie-user-settings__soft-note pinkie-user-settings__desc", permissionCard,\n\s+"权限修改会/);
  assert.match(s, /element\("p", "pinkie-user-settings__soft-note pinkie-user-settings__desc", appearanceCard, "语音输入和朗读/);
  // 状态 / 署名 / 一句操作提示不打标：设定防护详情、内核署名、代理生效行、扫码指引。
  assert.match(s, /state\.guardDetail = element\("p", "pinkie-user-settings__soft-note pinkie-user-settings__guard-detail", aboutCard\)/);
  assert.match(s, /const effective = element\("p", "pinkie-user-settings__soft-note", proxyCard, ""\)/);
  // 计数器是状态，不打标。
  assert.match(s, /element\("span", "pinkie-user-settings__hint pinkie-user-settings__counter", customWrap, "0 \/ 1000"\)/);
});

test('the other settings cards mark only their explanatory sentence', () => {
  const bang = src('laolao-composer-bang.js');
  assert.match(bang, /el\('span', S \+ 'hint ' \+ S \+ 'desc', DESC\)/);
  const feedback = src('laolao-feedback.js');
  assert.match(feedback, /state\.hint = node\('p', `\$\{S\}card-hint \$\{S\}desc`, '读取中…', card\)/);
  // 开关状态行「已开启 / 已关闭：…」是状态。
  assert.match(feedback, /state\.toggleHint = node\('span', `\$\{S\}hint`, '默认关闭', toggleCopy\)/);
  const model = src('laolao-model-setup.js');
  assert.match(model, /el\("p", "pinkie-user-settings__card-hint pinkie-user-settings__desc", card, "用你自己的服务商和密钥。/);
});

test('the hide rule is Metre-only and plain', () => {
  const css = src('laolao-settings-user.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css.split('}').filter((r) => r.includes(DESC));
  assert.equal(rules.length, 1, rules.join('}\n'));
  assert.match(rules[0], /^\s*html\[data-laolao-mode="metre"\] #laolao-user-settings \.pinkie-user-settings__desc \{ display: none; $/);
  assert.doesNotMatch(rules[0], /!important/);
});

const PAGE = `<!doctype html><html><body>
<div id="laolao-user-settings" class="pinkie-user-settings"><div class="pinkie-user-settings__scroll">
<section class="pinkie-user-settings__card">
  <header class="pinkie-user-settings__card-header"><h3 class="pinkie-user-settings__card-title">帮碧琪变好</h3></header>
  <p id="card-desc" class="pinkie-user-settings__card-hint pinkie-user-settings__desc">默认关闭。开启后…</p>
  <div class="pinkie-user-settings__row"><div class="pinkie-user-settings__row-copy">
    <span class="pinkie-user-settings__row-title">打开</span>
    <span id="row-desc" class="pinkie-user-settings__hint pinkie-user-settings__desc">打开后，以 ! 开头的消息不发给模型…</span>
    <span id="row-status" class="pinkie-user-settings__hint">已关闭：不记录、不上传任何反馈。</span>
  </div><div class="pinkie-user-settings__row-control"></div></div>
</section></div></div></body></html>`;

test('Metre hides descriptions, keeps status; Pinkie shows both (real settings + Metre skin CSS)', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    await page.setContent(PAGE);
    await page.addStyleTag({path: inj('laolao-settings-user.css')});
    await page.addStyleTag({path: inj('laolao-metre-skin.css')});
    const shown = () => page.evaluate(() => Object.fromEntries(['card-desc', 'row-desc', 'row-status'].map((id) => {
      const node = document.getElementById(id);
      return [id, getComputedStyle(node).display !== 'none' && node.getClientRects().length > 0];
    })));
    await page.evaluate(() => document.documentElement.setAttribute('data-laolao-mode', 'project'));
    assert.deepEqual(await shown(), {'card-desc': true, 'row-desc': true, 'row-status': true});
    await page.evaluate(() => document.documentElement.setAttribute('data-laolao-mode', 'metre'));
    assert.deepEqual(await shown(), {'card-desc': false, 'row-desc': false, 'row-status': true});
    // 切回碧琪：不留痕。
    await page.evaluate(() => document.documentElement.setAttribute('data-laolao-mode', 'learning'));
    assert.deepEqual(await shown(), {'card-desc': true, 'row-desc': true, 'row-status': true});
  } finally {
    await browser.close();
  }
});

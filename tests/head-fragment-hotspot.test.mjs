// 热点第 1 名 ui/injections/laolao-head.fragment.html（56 次修复）的复发锁，HOTSPOTS B7 续。
// 近 60 天的 fix 提交大多只是 M2 以前的手写版本号（现在统一 ?v=@hash，由 tests/asset-hash-stamp.test.mjs M2-1 锁住）。
// 已经有测试锁住、这里不重复的：fav / engine-upstream 顺序（e43eeb4c、f3b21fd1 → metre-fav、metre-engine-upstream-ui）、
// display.css（33ef51d5 → metre-display）、contrast.css（615cca29 → metre-contrast-real 的反例）、
// queue-steer（e1215288 → chat-tool-timeline）、quiet 排在 cle-stage.js 前（metre-quiet）。
// 这里补三处此前没有自动化测试抓的修复：
//   23a2fa6e  composer-dock 由内核统一安装，两个使用者共用同一槽位
//   b8d1a9e9  作者的 C.le. 签名回到共享 head：cle-signature.js、cle-stage.css，签名排在 cle-stage.js 前
//   c092fc4b  Mac / Windows 共用这一份 head：只有一个 native-assets 槽、night.js 第一个、全部是 / 开头的绝对路径、
//             不重复、只收自有的 laolao-* / vendor/ 脚本和样式、每个入口都带 ?v=@hash
// 只读文本与内核 bundle 的隔离浏览器验收，不接真实网关、不改产品代码。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {fileURLToPath} from 'node:url';

const inj = (f) => fileURLToPath(new URL('../ui/injections/' + f, import.meta.url));
const read = (f) => fs.readFileSync(inj(f), 'utf8');
const head = read('laolao-head.fragment.html').replace(/\r\n/g, '\n');
const SLOT = '<!-- pinkie-native-assets -->';

// 和 tools/ui-parity/bundle.py 的 TAG / REF 是同一套规则：打包时就是这样从 head 里取入口的。
const TAG = /<script\b[^>]*\bsrc=["'][^"']+["'][^>]*>\s*<\/script>|<link\b[^>]*>/gi;
const REF = /\b(?:src|href)=["']([^"']+)["']/i;
const entries = [...head.matchAll(TAG)].map((m) => {
  const ref = REF.exec(m[0])?.[1] ?? '';
  return {tag: m[0], ref, at: m.index, path: ref.split('?')[0].replace(/^\.?\//, '')};
});
const at = (file) => {
  const hits = entries.filter((e) => e.path === file);
  assert.equal(hits.length, 1, `${file} 在 head 里应当正好一行，现在 ${hits.length} 行`);
  return hits[0].at;
};

/* ── 23a2fa6e 输入框上方的共享槽位 ─────────────────────────────────────── */

test('23a2fa6e：运行状态和深度思考共用内核的 composer dock', () => {
  assert.doesNotMatch(head, /laolao-composer-dock\.js/);
  for (const user of ['laolao-deep-think.js', 'laolao-run-status.js']) {
    at(user);
    assert.match(read(user), /window\.__pinkieComposerDock/);
  }
});

/* ── b8d1a9e9 作者的 C.le. 签名 ───────────────────────────────────────── */

test('b8d1a9e9：C.le. 签名和状态行同属原生入口，旧几何和渲染脚本已退役', async t => {
  assert.doesNotMatch(head, /laolao-cle-stage\.css/);
  assert.equal(fs.existsSync(inj('laolao-cle-stage.css')), false, '不再打包旧状态行样式');
  assert.doesNotMatch(head, /laolao-cle-signature\.js/);
  assert.equal(fs.existsSync(inj('laolao-cle-signature.js')), false, '不再打包旧几何脚本');
  for(const file of ['laolao-cle-stage.js','laolao-cle-steps.js','laolao-cle-classic.js','laolao-cle-forms.js','laolao-cle-ink.js','laolao-cle-kit.js','laolao-cle-space.js']){
    assert.equal(head.includes(file),false,`无重复入口 ${file}`);
    assert.equal(fs.existsSync(inj(file)),false,`不再打包 ${file}`);
  }
  assert.equal(head.split(SLOT).length,2,'单一内核入口');
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = 'http://signature-head-fixture.invalid/';
  await page.route('**/*', route => route.request().url() === url && route.request().isNavigationRequest()
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html><html><body></body></html>'}) : route.abort());
  // The native skin bundle imports the shipped local codicon stylesheet/font.
  // Serve those exact assets in the otherwise offline fixture.
  for (const name of ['codicon.css', 'codicon.ttf']) {
    await page.route(url + 'laolao-vendor-codicons/' + name + '*', route => route.fulfill({
      path: inj('laolao-vendor-codicons/' + name),
    }));
  }
  await page.goto(url);
  await bootControlUi(page, () => window.Pinkie?.cleSignature === window.CleSignature && typeof window.CleSignature?.outline === 'function' && typeof window.Pinkie?.cleStage?.animation?.createInk === 'function');
  assert.deepEqual(await page.evaluate(() => {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    document.body.append(host);
    const muteInk = getComputedStyle(document.documentElement).getPropertyValue('--cle-mute').trim();
    const paths = window.CleSignature.outline(host);
    const result = {
      nativeStageStyles: Boolean(muteInk),
      stageStarted: window.Pinkie.cleStage.controller.started,
      stageOwnsFacade: window.__cleStage?.steps===window.Pinkie.cleStage.controller.steps,
      sharedGeometry: window.Pinkie.cleStage.animation.buildSignature(window.CleSignature).segs.length>0,
      sameOwner: window.CleSignature === window.Pinkie.cleSignature,
      outline: typeof window.CleSignature.outline,
      strokes: paths.length,
      remaining: host.childElementCount,
    };
    host.remove();
    return result;
  }), {nativeStageStyles: true, stageStarted:true, stageOwnsFacade:true, sharedGeometry:true, sameOwner: true, outline: 'function', strokes: 4, remaining: 0});
});

/* ── c092fc4b Mac / Windows 共用一份 head ─────────────────────────────── */

test('c092fc4b：共用的这一份 head 守住打包入口的规矩', () => {
  assert.equal(head.split(SLOT).length - 1, 1, '只能有一个 native-assets 槽');
  const slotAt = head.indexOf(SLOT);
  assert.ok(entries.some((e) => e.at < slotAt) && entries.some((e) => e.at > slotAt), '槽前、槽后都要有入口');
  assert.equal(entries[0].path, 'laolao-night.js', 'night.js 必须是第一个入口（先于上游的主题引导）');
  const seen = new Set();
  for (const {tag, ref, path} of entries) {
    assert.ok(ref.startsWith('/') && !ref.startsWith('//'), `必须是 / 开头的绝对路径：${tag}`);
    assert.match(path, /^(?:laolao-[\w.-]+|vendor\/[\w./-]+)\.(?:js|css)$/, `只收自有的脚本和样式：${tag}`);
    assert.ok(!seen.has(path), `重复的资源：${path}`);
    seen.add(path);
    assert.match(ref, /\?v=@hash$/, `每个入口都带 ?v=@hash：${tag}`);
    assert.ok(fs.existsSync(inj(path)), `文件不存在：${path}`);
  }
  // 每个 <script> / <link> 都要能被上面的规则取到，不能有打包时被漏掉的写法
  assert.equal(entries.length, (head.match(/<(?:script|link)\b/gi) || []).length);
});

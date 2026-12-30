import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {withNativeWhiteboard} from './helpers/native-whiteboard.mjs';
import {createHash} from 'node:crypto';
import {controlAssets, controlStyles} from '../tools/study-desk/control-assets.mjs';
import {fileURLToPath} from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INJ = path.join(ROOT, 'ui/injections');
const JS = fs.readFileSync(path.join(ROOT, 'ui/roundtable/assets/whiteboard.js'), 'utf8');
const compiledCss = await controlStyles('.pk-whiteboard-entry', '.pk-whiteboard__svg', '.pk-whiteboard__scrim');
// Inspect the whole native component, including rules nested in media queries.
// The bundle also has separately owned global glass rules targeting these elements.
const begin = compiledCss.indexOf('.pk-whiteboard-entry{--wb-fg:');
const endMarker = '.pk-whiteboard,.pk-whiteboard-entry{transition:none}}';
const end = compiledCss.indexOf(endMarker, begin);
assert.ok(begin >= 0 && end > begin, '完整的原生白板样式（含 reduced-motion）必须随内核出包');
const component = compiledCss.slice(begin, end + endMarker.length);
const CSS = [...component.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, declarations]) => selector.trim() + '{' + declarations + '}').join('\n');

test('宿主白板由内核独占并只注册一个 1500ms 入口轮询', async () => {
  const retired = ['laolao-whiteboard.css', 'laolao-whiteboard.js'];
  const head = fs.readFileSync(path.join(INJ, 'laolao-head.fragment.html'), 'utf8');
  const files = JSON.parse(fs.readFileSync(path.join(INJ, 'regions.json'), 'utf8')).regions.flatMap(r => r.files);
  for (const name of retired) {
    assert.ok(!head.includes(name) && !files.includes(name) && !fs.existsSync(path.join(INJ, name)), name);
  }
  await withNativeWhiteboard(async page => {
    const result = await page.evaluate(() => {
      const entries=window.__pinkieQuiet.list().filter(r=>r.name==='whiteboard-entry');
      return ({
      api: Object.keys(window.Pinkie.whiteboard).sort(),
      registered:entries.length, polls: window.whiteboardPolls,
      extraGlobals: Object.keys(window).filter(k => /^__.*whiteboard/i.test(k)),
      dialogs: document.querySelectorAll('.pk-whiteboard').length,
      entries: document.querySelectorAll('.pk-whiteboard-entry').length,
    }); });
    assert.deepEqual(result, {api:['allowed','close','exportPng','isOpen','open','toggle'], registered:1, polls:[1500], extraGlobals:[], dialogs:1, entries:1});
  }, 'Linux', true);
});

test('灵感圆桌：独立资源按 data-host="roundtable" 走圆桌服务、只认圆桌会话、用夜色', () => {
  const attrs = {};
  const window = {Pinkie: {domWatch: {poll() {}, every: () => ({stop() {}})}}};
  const document = {body: null, currentScript: {dataset: {host: 'roundtable'}},
    documentElement: {setAttribute: (k, v) => { attrs[k] = v; }},
    querySelector: () => null, createElement: () => ({getContext: () => null})};
  const ownJs = JS;
  const ownCss = fs.readFileSync(path.join(ROOT, 'ui/roundtable/assets/whiteboard.css'), 'utf8');
  assert.equal(createHash('sha256').update(ownJs).digest('hex'), '08c6c4362452b1566792846333ca6741b99f84057d4b6e689c4663245f4fd052');
  assert.equal(createHash('sha256').update(ownCss).digest('hex'), 'a0bacf862383ec3af547d4d7599888f9c4d72e3cf97f55c68392bcbab0cf35a0', '独立圆桌样式未随宿主退役发生变化');
  vm.runInNewContext(ownJs, {window, document, location: {href: 'http://127.0.0.1:18891/'}, URL,
    addEventListener() {}, setTimeout, clearTimeout, console}, {filename: 'laolao-whiteboard.js'});
  const wb = window.Pinkie.whiteboard;
  assert.equal(wb.allowed('0123456789abcdef0123456789abcdef'), true);
  for (const key of ['agent:thinking:main', '0123456789ABCDEF0123456789ABCDEF', 'abc', '']) assert.equal(wb.allowed(key), false, key);
  assert.ok('data-pinkie-night' in attrs);
  const html = fs.readFileSync(path.join(ROOT, 'ui/roundtable/index.html'), 'utf8');
  assert.match(html, /<script src="\/whiteboard\.js" data-host="roundtable" defer><\/script>/);
  assert.match(html, /<script src="\/dom-watch\.js" defer><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/whiteboard\.css">/);
  const server = fs.readFileSync(path.join(ROOT, 'services/roundtable/server.py'), 'utf8');
  for (const file of ['whiteboard.js', 'whiteboard.css', 'dom-watch.js']) assert.match(server, new RegExp("ui/roundtable/assets/" + file.replace('.', '\\.')));
  // 圆桌的输入框行会把按钮去边框；入口要用两个类压过去。
  assert.match(ownCss, /\.pk-whiteboard-entry\.is-inline \{[^}]*border: 1px solid var\(--wb-edge\)/);
});

test('原生白板：按下防失焦，双击只编辑一张便签，分组名描边位于上边界', async () => {
  await withNativeWhiteboard(async page => {
    const note = page.locator('[data-kind=note] rect').first(), box = page.locator('[data-kind=box]');
    const geometry = await box.evaluate(el => { const rect=el.querySelector('rect'), text=el.querySelector('text');
      return {y:+rect.getAttribute('y'),labelY:+text.getAttribute('y'),label:text.textContent,stroke:text.getAttribute('stroke')}; });
    assert.equal(geometry.label, '分组'); assert.equal(geometry.labelY,geometry.y+5); assert.ok(geometry.stroke && geometry.stroke!=='none');
    await page.evaluate(() => { document.addEventListener('pointerdown',e=>{window.whiteboardPressed=e.defaultPrevented;},{once:true}); });
    await note.click();
    assert.equal(await page.evaluate(()=>window.whiteboardPressed),true);
    assert.equal(await page.locator('.pk-whiteboard').evaluate(el=>el===document.activeElement),true);
    // Give this click its own gesture, then dblclick the actual restored note.
    await page.waitForTimeout(460);
    await note.dblclick();
    const ed = page.locator('.pk-whiteboard__edit');
    assert.equal(await ed.inputValue(),'复习');
    assert.equal(await ed.evaluate(el => !el.hidden && el===document.activeElement),true);
    assert.equal(await page.locator('[data-kind=note]').count(),1);
  });
});

test('想法 / 学习 / 项目 / Metre 模式开；不露官方产品名，作者标记与工具来自原生界面', async () => {
  await withNativeWhiteboard(async page => {
    const keys=['agent:thinking:main','agent:thinking:dashboard:abc','agent:learning:main','agent:project:main','agent:metre:main','agent:main:main','agent:unrestricted:main','','thinking','xagent:thinking:main'];
    assert.deepEqual(await page.evaluate(keys=>keys.map(k=>window.Pinkie.whiteboard.allowed(k)),keys),keys.map((_,i)=>i<5));
    const content=await page.locator('.pk-whiteboard').evaluate(el=>[el.textContent,...[...el.querySelectorAll('[title],[aria-label]')].flatMap(x=>[x.title,x.getAttribute('aria-label')])].join(' '));
    assert.doesNotMatch(content,/Claude|OpenClaw|Artifacts?|Ship|Meetings/i);
    assert.match(content,/白板/); assert.match(content,/碧琪做的/);
  });
});

test('反例防线：不新增定时器、观察器、旧全局变量和 !important', async () => {
  // Static ownership guard on the installed native component as well as on
  // roundtable's standalone script. Use DOM/API landmarks, not minifier names.
  const {root, entry} = await controlAssets();
  const source = fs.readFileSync(path.join(root, entry), 'utf8');
  const start = source.indexOf('pk-whiteboard__scrim');
  const finish = /delete\s+[$\w]+\.whiteboard\b/.exec(source.slice(start));
  assert.ok(start >= 0 && finish, '应能识别真实包中从白板 DOM 到独占挂载清理的完整实现');
  const native = source.slice(start, start + finish.index + finish[0].length);
  for (const marker of ['pinkie.whiteboard.get','pinkie.whiteboard.apply','whiteboard-content','whiteboard-entry','exportPng']) assert.ok(native.includes(marker), marker);
  assert.doesNotMatch(native, /\bsetInterval\s*\(|new\s+MutationObserver|\.__[\w$]+\s*=(?!=)|addEventListener\(["'`]dblclick["'`]/);

  assert.doesNotMatch(JS, /\bsetInterval\s*\(/);
  assert.doesNotMatch(JS, /new\s+MutationObserver/);
  assert.doesNotMatch(JS, /window\.__[A-Za-z]+\s*=/);
  assert.doesNotMatch(CSS, /!important/);
  assert.match(CSS, /\.pk-whiteboard-entry\.is-inline\s*\{[^}]*border:\s*1px solid var\(--wb-edge\)/);
  // CSS 只以自己区域的根开头（夜间前缀除外）
  const roots = CSS.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map(b => b.split('{')[0].trim()).filter(sel => sel && !sel.startsWith('@'));
  assert.ok(roots.length > 0);
  for (const sel of roots) for (const part of sel.split(/,(?![^(]*\))/)) {
    const p = part.trim().replace(/^:is\(\[data-pinkie-night\],\s*\[data-theme-mode=(?:"dark"|dark)\]\)\s*/, '');
    assert.match(p, /^\.pk-whiteboard(?:-entry)?(?:__[a-z-]+)?(?![\w-])/, p);
  }
  assert.ok(JS.split('\n').length <= 1500 && CSS.split('\n').length <= 1500);
});

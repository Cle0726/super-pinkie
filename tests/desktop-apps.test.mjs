import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withNativeDesktopApps, mountNativeDesktopAppsCard} from './helpers/native-desktop-apps.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {findSkinRules, selectorKey} from './helpers/native-skin-style.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

// Query rules shipped in the actual Control UI bundle, not retired injection CSS.
// Normalize only minifier spelling/whitespace; keep selectors and declarations intact.
const nativeAppsCss = (await controlStyles('.pk-apps-dialog', '.pk-apps-update'))
  .replace(/\[data-(laolao-mode|theme)=([a-z]+)\]/g, '[data-$1="$2"]')
  .replace(/\s*>\s*/g, ' > ')
  .replace(/@media\s*\(/g, '@media (')
  .replace(/\s*\{\s*/g, ' { ')
  .replace(/\s*\}/g, ' }\n')
  .replace(/(@media \(max-width:780px\) \{ )\s*/g, '$1')
  .replace(/\}\n\s*\}/g, '} }');

// Compare exact selector/property pairs in the shipped CSSOM. Only normalize
// insignificant punctuation whitespace; don't match another selector or a media variant.
const cssValue = value => value.replace(/\s*,\s*/g, ',').replace(/\(\s*/g, '(').replace(/\s*\)/g, ')').trim();
async function exactNativeRule(selector, property) {
  const rules = (await findSkinRules(selector, {property})).filter(rule =>
    selectorKey(rule.selector) === selectorKey(selector) && rule.at.length === 0);
  assert.equal(rules.length, 1, `exact native rule ${selector} ${property}`);
  assert.equal(rules[0].important.includes(property), false, `${selector} ${property} must not be important`);
  return rules[0];
}
async function nativeValue(selector, property) {
  return cssValue((await exactNativeRule(selector, property)).decl[property]);
}

// CSSOM iteration expands var()-based shorthands into unresolved longhands.
// Read just the two actual background shorthands directly, preserving their
// variable/fallback contract rather than relying on declaration order or text.
const appUpdateSelector = '.pk-apps-row .pk-apps-update';
const modalPrimarySelector = ':where(.laolao-modal) .laolao-modal__button--primary';
const artifactDayDialogs = 'html:not(#_pa1):not(#_pa2):not(#_pa3) .laolao-modal:is(.pinkie-project-settings,.pinkie-shortcuts,.pk-apps-dialog)';
const artifactNightDialogs = 'html[data-pinkie-night]:not(#_pa1):not(#_pa2):not(#_pa3) .laolao-modal:is(.pinkie-project-settings,.pinkie-shortcuts,.pk-apps-dialog,.pinkie-art-confirm *)';
let backgrounds;
function nativeBackgrounds() {
  backgrounds ??= (async () => {
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.abort());
      return await page.evaluate(css => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        return [...sheet.cssRules].filter(rule => rule.selectorText && rule.style).map(rule => ({
          selector: rule.selectorText,
          background: rule.style.getPropertyValue('background'),
          important: rule.style.getPropertyPriority('background'),
        })).filter(rule => rule.background);
      }, await controlStyles());
    } finally { await browser.close(); }
  })();
  return backgrounds;
}
async function nativeBackground(selector) {
  const rules = (await nativeBackgrounds()).filter(rule => selectorKey(rule.selector) === selectorKey(selector));
  assert.equal(rules.length, 1, `exact native background ${selector}`);
  assert.equal(rules[0].important, '', `${selector} background must not be important`);
  return cssValue(rules[0].background);
}
const metreNightDialog = 'html[data-laolao-mode="metre"]:is([data-pinkie-night],[data-theme="dark"]) .pk-apps-dialog';
const dayDialog = 'html:not([data-laolao-mode="metre"]):not([data-pinkie-night]) .pk-apps-dialog';
const nightDialog = 'html[data-pinkie-night]:not([data-laolao-mode="metre"]) .pk-apps-dialog';
const appsAccent = 'var(--pk-apps-accent,var(--pa-accent))';
const appsOnAccent = 'var(--pk-apps-on-accent,#fff)';

import {ArtifactStore} from '../services/mode-architecture/artifacts.mjs';
import {DesktopApps, OFFLINE_CSP, appIdFor, icnsFromPng, icoFromPng, registerDesktopApps, safeAppName, withOfflinePolicy}
  from '../services/mode-architecture/desktop-apps.mjs';

// 作品装成桌面应用（PR①）网关这一半：拷副本、默认不联网、图标、重装、卸载。
const tmp = prefix => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const KEY = 'agent:project:dashboard:7d2c1f4e';
// 1×1 透明 PNG（真文件头 + IHDR）。
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ICON = 'data:image/png;base64,' + PNG.toString('base64');

function setup() {
  const dir = tmp('apps-');
  const artifacts = new ArtifactStore(path.join(dir, 'artifacts'));
  const record = (name, body) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, body);
    return artifacts.record({file, sessionKey: KEY, runId: 'r1'});
  };
  let clock = 1000;
  const apps = new DesktopApps(path.join(dir, 'apps'), {artifacts, now: () => ++clock});
  return {dir, artifacts, record, apps};
}
function fakeApi() {
  const methods = {};
  return {
    registerGatewayMethod(name, fn) { methods[name] = fn; },
    async call(name, params) { let out; await methods[name]({params, respond: (ok, value, error) => { out = ok ? value : {rpcError: error}; }}); return out; },
  };
}

test('A1 安装：html 作品拷成 apps/<id>/index.html，CSP 在第一个脚本之前；非网页作品装不了', () => {
  const {record, apps, artifacts} = setup();
  const item = record('game.html', '<!doctype html><html><head><script>window.x=1</script></head><body>hi</body></html>');
  // 前提：作品库里有这件作品、还没装过。
  assert.equal(artifacts.get(item.id).item.kind, 'html');
  assert.equal(apps.forArtifact(item.id).app, null);
  const out = apps.install({id: item.id, name: '单词小游戏', icon: ICON});
  assert.equal(out.ok, true);
  assert.equal(out.replaced, false);
  const html = fs.readFileSync(out.app.entry, 'utf8');
  const csp = html.indexOf('Content-Security-Policy');
  assert.ok(csp > 0 && csp < html.indexOf('<script>'), 'CSP 要在页面脚本之前');
  assert.ok(html.includes("connect-src 'none'"));
  assert.deepEqual(out.app.network, [], 'PR② 起 network 是放行来源清单，空的就是不联网');
  assert.equal(out.app.name, '单词小游戏');
  assert.equal(out.app.id, appIdFor(item.id));
  assert.ok(fs.existsSync(out.app.icon.ico) && fs.existsSync(out.app.icon.icns));
  assert.equal(apps.forArtifact(item.id).app.id, out.app.id);
  // 反例：markdown 作品不能装。
  const md = record('notes.md', '# hi');
  assert.throws(() => apps.install({id: md.id}), /只有网页作品/);
  assert.equal(apps.list().apps.length, 1);
});

test('A2 拷的是快照：原文件之后被改或删掉，已装的应用照样能用', () => {
  const {dir, record, apps} = setup();
  const item = record('tool.html', '<p>v1</p>');
  const {app} = apps.install({id: item.id});
  fs.writeFileSync(path.join(dir, 'tool.html'), '<p>changed</p>');
  fs.rmSync(path.join(dir, 'tool.html'));
  assert.match(fs.readFileSync(app.entry, 'utf8'), /<p>v1<\/p>/);
  assert.ok(!app.entry.startsWith(path.join(dir, 'tool')), '入口在碧琪数据目录里，不指向原文件');
});

test('A3 重装同一件作品：id 不变、覆盖成最新版本、报出旧名字；不留暂存目录', () => {
  const {dir, record, apps} = setup();
  const first = record('page.html', '<p>one</p>');
  const a = apps.install({id: first.id, name: '旧名'});
  record('page.html', '<p>two</p>');
  const b = apps.install({id: first.id, name: '新名'});
  assert.equal(b.app.id, a.app.id);
  assert.equal(b.replaced, true);
  assert.equal(b.previousName, '旧名');
  assert.equal(b.app.version, 2);
  assert.match(fs.readFileSync(b.app.entry, 'utf8'), /two/);
  assert.equal(b.app.installedAt, a.app.installedAt);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'apps')).filter(name => name.includes('staging')), []);
  // 反例：没给图标就没有图标文件（原生端用碧琪默认图标），不会留下上次的。
  assert.equal(b.app.icon.ico, '');
});

test('A4 卸载：副本目录和记录都删掉；再删一次不报错；没装过的 get 报错', () => {
  const {record, apps} = setup();
  const item = record('x.html', '<p>x</p>');
  const {app} = apps.install({id: item.id, icon: ICON});
  assert.ok(fs.existsSync(app.dir));
  assert.deepEqual(apps.remove(app.id), {ok: true, removed: true, name: 'x'});
  assert.equal(fs.existsSync(app.dir), false);
  assert.equal(apps.list().apps.length, 0);
  assert.deepEqual(apps.remove(app.id), {ok: true, removed: false});
  assert.throws(() => apps.get(app.id), /没有装过/);
});

test('A4b 卸载时删目录失败（文件被锁 / 没权限）：记录保留、错误往上抛、网关回 {ok:false}，不留孤儿目录；恢复后能再卸', async t => {
  const {dir, record, artifacts} = setup();
  const api = fakeApi();
  const root = path.join(dir, 'apps3');
  const apps = registerDesktopApps(api, {root, artifacts});
  const item = record('locked.html', '<p>locked</p>');
  const {app} = apps.install({id: item.id, name: '被锁的'});
  assert.ok(fs.existsSync(app.dir));
  // root 下权限失败模拟不出来，打桩：只让删这个应用目录时抛 EBUSY，其余照常。
  const realRm = fs.rmSync;
  const rm = t.mock.method(fs, 'rmSync', (target, ...rest) => {
    if (path.resolve(String(target)) === path.resolve(app.dir)) {
      throw Object.assign(new Error(`EBUSY: resource busy or locked, rm '${target}'`), {code: 'EBUSY'});
    }
    return realRm(target, ...rest);
  });
  assert.throws(() => apps.remove(app.id), /EBUSY/);
  const out = await api.call('pinkie.apps.remove', {id: app.id});
  assert.equal(out.ok, false);
  assert.match(out.error, /EBUSY/);
  // 无孤儿：目录还在，记录也还在（内存里和落盘的 index.json 都在）。
  assert.ok(fs.existsSync(app.dir));
  assert.equal(apps.get(app.id).app.name, '被锁的');
  const fresh = new DesktopApps(root, {artifacts});
  assert.equal(fresh.list().apps.length, 1);
  assert.equal(fresh.get(app.id).app.name, '被锁的');
  // 锁解开后再卸一次就干净了。
  rm.mock.restore();
  assert.deepEqual(apps.remove(app.id), {ok: true, removed: true, name: '被锁的'});
  assert.equal(fs.existsSync(app.dir), false);
  assert.equal(new DesktopApps(root, {artifacts}).list().apps.length, 0);
});

test('A5 名字做文件名：去掉非法字符、保留中文、保留字加后缀、空名兜底', () => {
  assert.equal(safeAppName('我的:游戏/第*1版?.html'), '我的 游戏 第 1版');
  assert.equal(safeAppName('  ...  '), '作品');
  assert.equal(safeAppName('CON'), 'CON 作品');
  assert.equal([...safeAppName('长'.repeat(80))].length, 40);
  // 反例：正常名字原样不动。
  assert.equal(safeAppName('单词卡 Pro'), '单词卡 Pro');
});

// 复发防护：Windows 保留设备名带扩展名（con.txt、lpt1.png）也建不了快捷方式，按第一个点之前的主干判断、不分大小写。
// 每个名字单独一个测试，红的时候能看清是哪一个漏过去。
for (const [raw, want] of [
  ['con.txt', 'con 作品.txt'],
  ['lpt1.png', 'lpt1 作品.png'],
  ['CON.TXT', 'CON 作品.TXT'],
  ['con.tar.gz', 'con 作品.tar.gz'],
  ['con', 'con 作品'],
  ['lpt1', 'lpt1 作品'],
  // 反例：只是以保留字开头的正常名字原样不动。
  ['content.txt', 'content.txt'],
  ['icon.png', 'icon.png'],
]) {
  test(`A5b 保留设备名看主干：${raw} → ${want}`, () => {
    assert.equal(safeAppName(raw), want);
  });
}

test('A6 CSP 插入点：有 head 进 head；只有 html / doctype 跟在后面；片段放最前；规则本身禁网', () => {
  assert.match(withOfflinePolicy('<html lang="zh"><head><title>t</title></head></html>'), /<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"/);
  assert.match(withOfflinePolicy('<!doctype html><html><body>b</body></html>'), /^<!doctype html><html><meta /);
  assert.match(withOfflinePolicy('<p>片段</p><script>1</script>'), /^<meta charset="utf-8"><meta http-equiv/);
  for (const rule of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'"]) assert.ok(OFFLINE_CSP.includes(rule), rule);
  // 反例：不放行任何 http(s) 来源。
  assert.doesNotMatch(OFFLINE_CSP, /https?:|\*/);
});

test('A12 编码：作品没写 charset 时补 utf-8 且在前 1024 字节内；写了的不重复补', () => {
  const charsets = html => (html.match(/<meta\s[^>]*charset\s*=/gi) || []).length;
  for (const page of ['<!doctype html><html><head><title>拼词</title></head><body>拼词</body></html>', '<p>中文片段</p>',
    '<!doctype html><html><body>' + '<!-- 填充 -->'.repeat(200) + '中文</body></html>']) {
    const out = withOfflinePolicy(page);
    assert.equal(charsets(out), 1, page.slice(0, 40));
    assert.ok(Buffer.byteLength(out.slice(0, out.search(/<meta charset="utf-8">/i)), 'utf8') < 1024, '要在浏览器探测编码的前 1024 字节里');
  }
  // 反例：作品自己声明了编码（两种写法、大小写）就不再补，也不改它。
  for (const page of ['<html><head><meta charset="gbk"><title>t</title></head></html>',
    '<html><head><META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8"></head></html>']) {
    const out = withOfflinePolicy(page);
    assert.equal(charsets(out), 1, page);
    assert.doesNotMatch(out, /<meta charset="utf-8">/);
  }
  // 反例：body 脚本字符串里的 <meta charset=x>、name/content 里碰巧出现的 charset= 都不算作品声明，照样补。
  for (const page of ['<html><head></head><body><script>var s="<meta charset=x>"</script></body></html>',
    '<html><head><meta name="x" content="charset=foo"></head><body>中文</body></html>']) {
    assert.match(withOfflinePolicy(page), /<meta charset="utf-8">/, page);
  }
  // doctype 后面一大段注释：补的 charset 紧跟 doctype，标签整个落在前 1024 字节内；CSP 仍进 head。
  const padded = withOfflinePolicy('<!doctype html><!--' + 'x'.repeat(1500) + '--><html><head><title>t</title></head><body>中文</body></html>');
  const at = padded.indexOf('<meta charset="utf-8">');
  assert.ok(at >= 0 && Buffer.byteLength(padded.slice(0, at + '<meta charset="utf-8">'.length), 'utf8') <= 1024, '长注释时 charset 也要在前 1024 字节');
  assert.match(padded, /<head><meta http-equiv="Content-Security-Policy"/);
  // 没有 > 的长输入不能拖成平方级（原来 20000 个 "<meta " 要 3 秒多）。
  const t0 = performance.now();
  assert.match(withOfflinePolicy('<meta '.repeat(20000)), /^<meta charset="utf-8">/);
  assert.ok(performance.now() - t0 < 200, '20000 个 "<meta " 要在 200ms 内');
  // 装出来的副本也带上：没写 charset 的中文作品。
  const {record, apps} = setup();
  const item = record('cn.html', '<!doctype html><html><head><title>拼词</title></head><body>拼词</body></html>');
  const html = fs.readFileSync(apps.install({id: item.id, name: '拼词'}).app.entry, 'utf8');
  assert.ok(html.indexOf('<meta charset="utf-8">') < html.indexOf('Content-Security-Policy'));
  assert.ok(html.includes('<body>拼词</body>'));
});

test('A7 图标：PNG 包成 ICO / ICNS 文件头正确；不是 PNG 的拒收', () => {
  const ico = icoFromPng(PNG);
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 1]);
  assert.equal(ico.readUInt32LE(14), PNG.length);
  assert.ok(ico.subarray(22).equals(PNG));
  const icns = icnsFromPng(PNG);
  assert.equal(icns.toString('latin1', 0, 4), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
  assert.equal(icns.toString('latin1', 8, 12), 'ic08');
  assert.throws(() => icoFromPng(Buffer.from('GIF89a......................')), /不是 PNG/);
  const {record, apps} = setup();
  const item = record('y.html', '<p>y</p>');
  assert.throws(() => apps.install({id: item.id, icon: 'data:image/png;base64,' + Buffer.from('not a png at all, no').toString('base64')}), /图标不对/);
  assert.equal(apps.list().apps.length, 0, '图标不对时什么都不装');
});

test('A9 Metre 夜间装到桌面对话框主按钮字对比度 ≥ 4.5:1（uireview 02:13Z 打回：白字压 #93A5EE 只有 2.37:1）', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const read = file => fs.readFileSync(path.join(root, 'ui/injections', file), 'utf8');
  const skin = read('laolao-metre-skin.css');
  const night = skin.slice(skin.indexOf('[data-theme="dark"] {'));
  const hex = name => night.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))[1];
  const lum = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const accent = hex('metre-accent'), surface = hex('metre-surface');
  assert.equal(accent.toUpperCase(), '#93A5EE');
  assert.ok(ratio('#FFFFFF', accent) < 4.5, '白字本来就不够，这条测试才有意义');
  // 主按钮字跟 --pk-apps-on-accent 走，默认仍是白字（日间和别的对话框不变）。
  assert.equal(await nativeValue(artifactDayDialogs + ' .laolao-modal__button--primary', 'color'), appsOnAccent);
  // 只在 Metre 夜间、只在 .pk-apps-dialog 里换成面板深色。
  const rule = await nativeValue(metreNightDialog, '--pk-apps-on-accent');
  const fallback = rule.match(/^var\(--metre-surface,(#[0-9A-Fa-f]{6})\)$/);
  assert.ok(fallback, '夜间对话框要设 --pk-apps-on-accent');
  assert.equal(fallback[1].toLowerCase(), surface.toLowerCase());
  assert.ok(ratio(surface, accent) >= 4.5, `夜间主按钮 ${surface} / ${accent} = ${ratio(surface, accent).toFixed(2)}`);
});

test('A11 碧琪各模式下装到桌面 / 卸载确认主按钮字对比度 ≥ 4.5:1（CI 截图 7ec74580：项目模式白字压青绿 日 3.78 / 夜 2.03）', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const read = file => fs.readFileSync(path.join(root, 'ui/injections', file), 'utf8');
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lum = c => c.map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  // 日间：主题里每个模式的 --accent（含 :root 默认）；夜间：laolao-night.css 每个模式的 --accent。
  const theme = read('laolao-theme.css');
  // 模式色块都在文件开头（:root 和 html[data-laolao-mode=…] 那几段），后面是各页面自己的规则。
  const head = theme.split('\n').slice(0, theme.split('\n').findIndex((line, i) => i > 0 && /^html\[data-laolao-mode="unrestricted"\] \{/.test(line)) + 10).join('\n');
  const day = [...head.matchAll(/--accent:\s*(#[0-9a-fA-F]{6})/g)].map(m => m[1]);
  const night = [...read('laolao-night.css').matchAll(/html\[data-pinkie-night\]\[data-laolao-mode="[a-z]+"\][^{]*\{[^}]*--accent:\s*(#[0-9a-fA-F]{6})/g)].map(m => m[1]);
  assert.ok(day.length >= 5 && night.length >= 5, `读到日间 ${day.length}、夜间 ${night.length} 个强调色`);
  assert.ok(night.some(c => ratio([255, 255, 255], rgb(c)) < 4.5), '白字本来就不够，这条测试才有意义');
  // 主按钮底跟 --pk-apps-accent 走，默认仍是 --pa-accent（别的对话框不变）。
  assert.equal(await nativeBackground(artifactDayDialogs + ' .laolao-modal__button--primary'), appsAccent);
  const mix = (await nativeValue(dayDialog, '--pk-apps-accent')).match(/^color-mix\(in srgb,var\(--pa-accent\) (\d+)%,#000\)$/);
  assert.ok(mix, '日间对话框要压暗主按钮底');
  const ink = (await nativeValue(nightDialog, '--pk-apps-on-accent')).match(/^(#[0-9a-fA-F]{6})$/);
  assert.ok(ink, '夜间对话框主按钮要换深色字');
  for (const c of day) {
    const bg = rgb(c).map(v => (v * Number(mix[1])) / 100);
    assert.ok(ratio([255, 255, 255], bg) >= 4.5, `日间 ${c} 压到 ${mix[1]}% 白字 ${ratio([255, 255, 255], bg).toFixed(2)}`);
  }
  for (const c of night) assert.ok(ratio(rgb(ink[1]), rgb(c)) >= 4.5, `夜间 ${ink[1]} / ${c} = ${ratio(rgb(ink[1]), rgb(c)).toFixed(2)}`);
});

test('A12 跟进：权限勾选框跟主色、「更新成新版本」是主按钮（同一套对比度变量）、应用行说明栏占满不挤断', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const read = file => fs.readFileSync(path.join(root, 'ui/injections', file), 'utf8');
  const css = nativeAppsCss;
  // ① 勾选框 accent-color 跟主按钮底色同一个变量。
  assert.equal(await nativeValue('.pk-apps-dialog__perm input', 'accent-color'), appsAccent);
  // ② 「更新成新版本」带 pk-apps-update，底 / 字跟对话框主按钮同一套变量；设置卡片里也设了这套变量（日压暗、夜深字、Metre 夜面板色）。
  await withNativeDesktopApps(async page => {
    await mountNativeDesktopAppsCard(page);
    const update = page.locator('#settings .pk-apps-row').getByRole('button', {name:'更新成新版本',exact:true});
    await update.waitFor();
    assert.equal(await update.count(),1);
    assert.ok(await update.evaluate(button=>button.classList.contains('pk-apps-update')));
    assert.equal(await update.evaluate(button=>button.classList.contains('pinkie-art-btn')),false,
      'Metre 描边规则不能覆盖主更新键');
  },{latest:3});
  assert.equal(await nativeBackground(appUpdateSelector), appsAccent);
  assert.equal(await nativeValue(appUpdateSelector, 'color'), appsOnAccent);
  for (const [dialog, property, value] of [
    [dayDialog, '--pk-apps-accent', 'color-mix(in srgb,var(--pa-accent) 85%,#000)'],
    [nightDialog, '--pk-apps-on-accent', '#2a2027'],
    [metreNightDialog, '--pk-apps-on-accent', 'var(--metre-surface,#232321)'],
  ]) {
    assert.equal(await nativeValue(dialog, property), cssValue(value), '对话框那条还在');
    assert.equal(await nativeValue(dialog.replace('.pk-apps-dialog', '.pk-apps-card'), property), cssValue(value), '设置卡片用同一个值（A11 量过的对比度）');
  }
  // Metre 皮肤用 !important 把 .pinkie-art-btn 全压成透明描边：主按钮不挂这个类，自己带尺寸；本文件不加 !important。
  assert.match(css, /^\.pk-apps-row \.pk-apps-update \{ height:28px;/m);
  // The old standalone stylesheet contained no !important. Check the same app-owned
  // rules in the combined native sheet; unrelated legacy-compatible selectors may use it.
  const appRules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
    .filter(([, selector]) => /(?:^|\s)\.pk-apps-(?:row|dialog__perm|card|dialog)(?:[\s.:]|$)/.test(selector.trim()) &&
      !selector.includes('.laolao-modal:is'));
  assert.ok(appRules.length >= 10, 'native app rules found');
  for (const [rule] of appRules) assert.doesNotMatch(rule, /!important/);
  // ③ 应用行说明占满、按钮按内容宽（默认设置行左栏 .34fr 会把「作品有新版本…」挤成两三行）；窄屏照旧上下排。
  // 「第三方许可」那行（.pinkie-user-settings__notices 里）同一条规则（协调者 22:00 ③：820 说明末字别单独一行）。
  const rowSel = '#laolao-user-settings :is\\(\\.pk-apps-row,\\.pinkie-user-settings__notices > \\.pinkie-user-settings__row\\)\\.pinkie-user-settings__row';
  assert.match(css, new RegExp(`^${rowSel} \\{ grid-template-columns:minmax\\(0,1fr\\) auto \\}$`, 'm'));
  assert.match(css, new RegExp(`@media \\(max-width:780px\\) \\{ ${rowSel} \\{ grid-template-columns:1fr \\} \\}`));
});

test('A14 协调者 22:00：共享对话框按钮有圆角形状（碧琪胶囊 / Metre 6px）；减少动态效果时模式切换的「v」箭头仍是转过的（不再显示成「⌟」）', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const read = file => fs.readFileSync(path.join(root, 'ui/injections', file), 'utf8');
  const css = nativeAppsCss, theme = read('laolao-theme.css');
  // ① 原来 .laolao-modal__button 没有任何基础形状（浏览器默认直角）。
  assert.match(css, /^:where\(\.laolao-modal\) \.laolao-modal__button \{[^}]*border-radius:999px/m);
  assert.match(css, /^html\[data-laolao-mode="metre"\] :where\(\.laolao-modal\) \.laolao-modal__button \{ border-radius:6px \}$/m);
  // ② 作品库移除确认框不在共享皮肤里：基础按钮给跟弹层走的底 / 字，主按钮走 --pk-apps-*（CI 图 d7c99f35 夜间灰底深字 1.94）。
  assert.match(css, /^:where\(\.laolao-modal\) \.laolao-modal__button \{[^}]*background:color-mix\(in srgb,currentColor 7%,transparent\);color:inherit;/m);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.equal(await nativeValue(modalPrimarySelector, `border-${side}-color`), 'transparent');
  }
  assert.equal(await nativeBackground(modalPrimarySelector), appsAccent);
  assert.equal(await nativeValue(modalPrimarySelector, 'color'), appsOnAccent);
  // ④ 箭头是 1px 右 / 下边框转 45°画的；减少动态效果那条把它的 transform 清成 none，就成了「⌟」。
  const reduce = theme.match(/@media \(prefers-reduced-motion: reduce\) \{\n  :is\(\.laolao-mode-menu__option,[^{]*\{\n    transition: none !important;\n    transform: none !important;/);
  assert.ok(reduce, '减少动态效果那条还在');
  assert.doesNotMatch(reduce[0], /laolao-mode-button__arrow/, '箭头不能被清掉 transform');
  assert.match(theme, /^\.laolao-mode-button__arrow \{[^}]*transform: rotate\(45deg\);[^}]*transition: transform var\(--motion-fast, \.2s\); \}$/m, '箭头动画时长走 --motion-fast（减少动态效果时 0.01ms）');
});

test('A13 共享皮肤主按钮（项目设置「保存」/ 快捷键一览）用装到桌面那套对比度变量，值跟 .pk-apps-dialog 一致（A11 量过 ≥ 4.5:1）', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const read = file => fs.readFileSync(path.join(root, 'ui/injections', file), 'utf8');
  const apps = nativeAppsCss, skin = apps;
  const scopes = [
    'html:not\\(\\[data-laolao-mode="metre"\\]\\):not\\(\\[data-pinkie-night\\]\\)',
    'html\\[data-pinkie-night\\]:not\\(\\[data-laolao-mode="metre"\\]\\)',
    'html\\[data-laolao-mode="metre"\\]:is\\(\\[data-pinkie-night\\],\\[data-theme="dark"\\]\\)',
  ];
  for (const scope of scopes) {
    const ref = apps.match(new RegExp(`^${scope} \\.pk-apps-dialog \\{ (--pk-apps-[a-z-]+:[^}]+?) \\}$`, 'm'));
    assert.ok(ref, `装到桌面对话框那条还在：${scope}`);
    const line = new RegExp(`^${scope} \\.laolao-modal:is\\(\\.pinkie-project-settings,\\.pinkie-shortcuts,\\.pinkie-art-confirm \\*\\) \\{ ([^}]+?) \\}$`, 'm');
    const got = skin.match(line);
    assert.ok(got, `共享皮肤要设同一个变量：${scope}`);
    assert.equal(got[1], ref[1], '值跟对话框那条一字不差');
  }
  // 项目设置「保存」确实是这组主按钮。
  assert.match(read('laolao-artifacts.js'), /el\('button', 'laolao-modal__button laolao-modal__button--primary', '保存'\)/);
  await withNativeDesktopApps(async page => {
    await page.evaluate(async()=> {
      const old=window.__laolaoSidebar.gwRequest;
      window.__laolaoSidebar.gwRequest=(method,params)=>method==='pinkie.project.settings.get'
        ? Promise.resolve({ok:true,folder:'',instructions:'',pinned:[]}) : old(method,params);
      await window.PinkieArtifacts.openProjectSettings('fixture');
    });
    const save=page.locator('.pinkie-project-settings').getByRole('button',{name:'保存',exact:true});
    await save.waitFor();
    assert.equal(await save.getAttribute('class'),'laolao-modal__button laolao-modal__button--primary');
  });
});

test('A15 作品库「从作品库移除」确认框夜间也用实底深色（截图 #163@83b6812a confirm 夜：还是浅底）', async () => {
  // 确认框的 .pinkie-art-confirm 在遮罩上，弹层本身只有 .laolao-modal.pinkie-tools-modal，所以按「遮罩里的弹层」认。
  assert.equal(await nativeValue(artifactNightDialogs, 'background-color'), 'rgb(42,32,39)');
  assert.equal(await nativeValue(artifactNightDialogs, 'color'), 'rgb(243,233,239)');
  assert.equal(await nativeValue(artifactNightDialogs + '::before', 'display'), 'none', '夜间去掉顶上的白高光');
  // CSSOM restores the original 8% alpha from minified byte 0x14.
  assert.equal(await nativeValue(artifactNightDialogs + ' .laolao-modal__button:not(.laolao-modal__button--primary)', 'background-color'), 'rgba(255,235,245,0.08)');
  // 白天不动：小确认框照旧是玻璃，不进实底那组。
  assert.equal(await nativeValue(artifactDayDialogs, 'background-color'), 'rgb(255,248,251)');
  assert.ok(!artifactDayDialogs.includes('.pinkie-art-confirm'));
  assert.match(fs.readFileSync(path.resolve(import.meta.dirname,'../ui/injections/laolao-artifacts.js'),'utf8'), /el\('div', 'laolao-modal-mask pinkie-tools-mask pinkie-art-confirm'\)/);
  await withNativeDesktopApps(async page => {
    // This is the current Product ownership boundary: the retained sidebar
    // sheet owns the shared modal mask positioning, while artifacts is native.
    await page.addStyleTag({path:path.resolve(import.meta.dirname,'../ui/injections/laolao-sidebar.css')});
    await page.evaluate(() => {
      const old=window.__laolaoSidebar.gwRequest;
      const item={id:'fixture',kind:'doc',title:'fixture.txt',path:'/fixture.txt',exists:true,total:1,size:4,versions:[{v:1,snapshot:true,size:4}]};
      window.__laolaoSidebar.gwRequest=(method,params)=>method==='pinkie.artifacts.get'
        ? Promise.resolve({ok:true,item}) : method==='pinkie.artifacts.read'
          ? Promise.resolve({ok:true,mime:'text/plain',encoding:'utf8',data:'text'}) : old(method,params);
      document.documentElement.setAttribute('data-pinkie-night','');
      document.documentElement.setAttribute('data-theme-mode','dark');
      void window.PinkieArtifacts.openViewer(item.id);
    });
    const remove=page.getByRole('button',{name:'从作品库移除',exact:true});
    await remove.click();
    const confirm=page.locator('.pinkie-art-confirm');
    await confirm.waitFor();
    assert.equal(await confirm.getAttribute('class'),'laolao-modal-mask pinkie-tools-mask pinkie-art-confirm');
    assert.deepEqual(await confirm.locator('.laolao-modal').evaluate(box=>[
      getComputedStyle(box).backgroundColor,getComputedStyle(box).color,getComputedStyle(box,'::before').display
    ]),['rgb(42, 32, 39)','rgb(243, 233, 239)','none']);
    await confirm.getByRole('button',{name:'取消',exact:true}).click();
    await confirm.waitFor({state:'detached'});
  });

});

test('A10 卸载先弹碧琪确认框：取消 / Esc 什么都不动，确认才卸载并提示；卸载键是普通描边键（uireview 01:25Z ① ② ③）', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  // ① 对话框非主按钮也在皮肤那组 :is() 里（主按钮 A9 已管）。
  assert.ok(await nativeBackground(artifactDayDialogs + ' .laolao-modal__button'));
  await withNativeDesktopApps(async page => {
    await mountNativeDesktopAppsCard(page);
    const row=page.locator('#settings .pk-apps-row');
    const uninstallBtn=row.locator('.pk-apps-uninstall');
    const confirmBox=page.locator('.pinkie-art-confirm .laolao-modal');
    const pick=primary=>confirmBox.locator(primary?'.laolao-modal__button.laolao-modal__button--primary':'.laolao-modal__button:not(.laolao-modal__button--primary)');
    const state=()=>page.evaluate(()=>({native:window.fixtureApp.native,rpc:window.fixtureApp.rpc,toasts:window.fixtureApp.toasts,keys:window.fixtureApp.keys.size}));
    assert.equal(await uninstallBtn.getAttribute('class'),'pinkie-art-btn pk-apps-uninstall','② 卸载键跟「打开」一样是普通描边键，不是 --quiet');

    await uninstallBtn.click(); await confirmBox.waitFor();
    assert.equal(await confirmBox.count(),1,'③ 点卸载先弹确认框');
    assert.ok(await confirmBox.evaluate(box=>box.classList.contains('pk-apps-dialog')),'确认框跟装到桌面对话框同一套碧琪皮肤');
    assert.equal(await confirmBox.getAttribute('role'),'alertdialog');
    assert.match(await confirmBox.textContent(),/卸载「单词小游戏」？/);
    assert.equal((await state()).native.length,0,'确认前不碰原生端');
    await pick(false).click(); await confirmBox.waitFor({state:'detached'});
    assert.equal(await confirmBox.count(),0,'取消关掉');
    assert.equal((await state()).native.length,0);
    assert.equal(await row.count(),1,'取消后行还在');
    assert.equal((await state()).toasts.length,0);

    await uninstallBtn.click(); await confirmBox.waitFor();
    await page.keyboard.press('Escape'); await confirmBox.waitFor({state:'detached'});
    assert.equal(await confirmBox.count(),0,'Esc 关掉');
    assert.equal((await state()).native.length,0);
    assert.equal((await state()).keys,0,'键盘监听收走了');

    await page.evaluate(()=>window.fixtureApp.result={ok:false,error:'入口删不掉'});
    await uninstallBtn.click(); await confirmBox.waitFor(); await pick(true).click();
    await page.waitForFunction(()=>window.fixtureApp.toasts.length===1);
    assert.equal(await row.count(),1,'原生端失败时行留着');
    assert.equal((await state()).toasts.at(-1),'没卸载干净：入口删不掉');
    assert.ok(!(await state()).rpc.includes('pinkie.apps.remove'),'入口没删掉就不删副本');

    await page.evaluate(()=>window.fixtureApp.result={ok:true});
    await uninstallBtn.click(); await confirmBox.waitFor(); await pick(true).click();
    await row.waitFor({state:'detached'});
    const final=await state();
    assert.deepEqual(final.native.at(-1),{type:'uninstallApp',appId:'a1'});
    assert.ok(final.rpc.includes('pinkie.apps.remove'));
    assert.equal(await row.count(),0,'确认后行没了');
    assert.equal(await confirmBox.count(),0);
    assert.equal(final.toasts.at(-1),'「单词小游戏」卸载了，图标也删了');
  });
});

test('A8 网关方法：pinkie.apps.* 都在，出错回 {ok:false} 不抛', async () => {
  const {dir, record, artifacts} = setup();
  const api = fakeApi();
  registerDesktopApps(api, {root: path.join(dir, 'apps2'), artifacts});
  const item = record('z.html', '<p>z</p>');
  const out = await api.call('pinkie.apps.install', {id: item.id, name: 'Z'});
  assert.equal(out.ok, true);
  assert.equal((await api.call('pinkie.apps.list', {})).apps.length, 1);
  assert.equal((await api.call('pinkie.apps.forArtifact', {id: item.id})).app.name, 'Z');
  assert.equal((await api.call('pinkie.apps.remove', {id: out.app.id})).removed, true);
  const bad = await api.call('pinkie.apps.install', {id: 'nope'});
  assert.equal(bad.ok, false);
  assert.match(bad.error, /作品库里没有/);
});

test('A16 重装换目录是原子的：新版本挪不进来时旧版本原样留着、记录仍是旧版本、不留暂存 / 备份目录；恢复后能正常装上新版本', () => {
  const {dir, record, apps} = setup();
  const item = record('swap.html', '<p>v1</p>');
  const first = apps.install({id: item.id, name: '换目录'});
  const v1 = fs.readFileSync(first.app.entry, 'utf8');
  assert.match(v1, /v1/);
  record('swap.html', '<p>v2</p>');
  const leftovers = () => fs.readdirSync(path.join(dir, 'apps')).filter(name => /staging|backup/.test(name));
  // 按路径打桩：只让「暂存 → 应用目录」这一步失败，别的 rename（旧目录 → 备份、回滚）照常。
  // 按路径而不是按次数：改回「先 rmSync 再 rename」时也是这一步失败，旧版本已经被删，下面的断言就会红。
  const original = fs.renameSync;
  const swaps = [];
  fs.renameSync = (from, to, ...rest) => {
    if (/\.staging-/.test(String(from)) && path.resolve(String(to)) === path.resolve(first.app.dir)) {
      swaps.push(fs.existsSync(first.app.entry) || fs.readdirSync(path.join(dir, 'apps')).some(name => name.includes('backup')));
      throw Object.assign(new Error('模拟：新版本挪不进来'), {code: 'EPERM'});
    }
    return original(from, to, ...rest);
  };
  try {
    assert.throws(() => apps.install({id: item.id, name: '换目录'}), /模拟：新版本挪不进来/);
  } finally {
    fs.renameSync = original;
  }
  assert.equal(swaps.length, 1, '确实走到了暂存 → 应用目录那一步');
  assert.equal(swaps[0], true, '新版本落位前，旧版本（原目录或备份）一直在');
  assert.equal(fs.readFileSync(first.app.entry, 'utf8'), v1, '旧版本 index.html 原样还在');
  assert.equal(apps.forArtifact(item.id).app.version, 1, '记录仍是旧版本');
  assert.equal(apps.list().apps[0].version, 1);
  assert.deepEqual(leftovers(), [], '失败后不留暂存 / 备份目录');
  // 反例：恢复之后照常装上新版本（也说明回滚留下的是干净状态）。
  const second = apps.install({id: item.id, name: '换目录'});
  assert.equal(second.replaced, true);
  assert.equal(second.app.version, 2);
  assert.match(fs.readFileSync(second.app.entry, 'utf8'), /v2/);
  assert.doesNotMatch(fs.readFileSync(second.app.entry, 'utf8'), /v1/);
  assert.deepEqual(leftovers(), [], '成功后也不留暂存 / 备份目录');
});

test('A16b Windows 上旧应用目录被占用（挪旧目录就 EBUSY）：原错误往上抛、旧版本和记录原样、不留暂存 / 备份目录', t => {
  const {dir, record, apps} = setup();
  const item = record('busy.html', '<p>v1</p>');
  const first = apps.install({id: item.id, name: '被占用'});
  const v1 = fs.readFileSync(first.app.entry, 'utf8');
  record('busy.html', '<p>v2</p>');
  const realRename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to, ...rest) => {
    if (path.resolve(String(from)) === path.resolve(first.app.dir)) {
      throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}'`), {code: 'EBUSY'});
    }
    return realRename(from, to, ...rest);
  });
  assert.throws(() => apps.install({id: item.id, name: '被占用'}), /EBUSY/);
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(first.app.entry, 'utf8'), v1, '旧版本 index.html 原样还在');
  assert.equal(apps.forArtifact(item.id).app.version, 1, '记录仍是旧版本');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'apps')).filter(name => /staging|backup/.test(name)), []);
});

test('A16c 回滚也失败时抛的仍是原来的错误，旧版本还留在备份目录里没丢', t => {
  const {dir, record, apps} = setup();
  const item = record('both.html', '<p>v1</p>');
  const first = apps.install({id: item.id, name: '两头失败'});
  const v1 = fs.readFileSync(first.app.entry, 'utf8');
  record('both.html', '<p>v2</p>');
  const realRename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to, ...rest) => {
    if (path.resolve(String(to)) === path.resolve(first.app.dir)) {
      if (/\.staging-/.test(String(from))) throw Object.assign(new Error('模拟：新版本挪不进来'), {code: 'EPERM'});
      throw Object.assign(new Error('模拟：回滚也挪不回去'), {code: 'EACCES'});
    }
    return realRename(from, to, ...rest);
  });
  assert.throws(() => apps.install({id: item.id, name: '两头失败'}), error => /新版本挪不进来/.test(error.message) && error.code === 'EPERM');
  t.mock.restoreAll();
  const names = fs.readdirSync(path.join(dir, 'apps'));
  assert.deepEqual(names.filter(name => name.includes('staging')), [], '暂存目录照样清掉');
  const backups = names.filter(name => name.includes('backup'));
  assert.equal(backups.length, 1, '旧版本留在备份目录');
  assert.equal(fs.readFileSync(path.join(dir, 'apps', backups[0], 'index.html'), 'utf8'), v1);
  assert.equal(apps.forArtifact(item.id).app.version, 1, '记录没改成新版本');
});

// B11 #261 #6（tools/pr-shots/b11-project-walkthrough.md）：输入框下「未绑定项目文件夹」`#laolao-project-scope`
//   实际 9px（laolao-ui-subtraction.css 的 id 规则），颜色来自 laolao-theme.css 给输入区无类 div 的 --fog-muted（!important，
//   所以 laolao-sidebar.css:19 的 #966b84 根本没生效），日间只有 3.1–3.8:1。
// 修法：laolao-ui-subtraction.css 的 #laolao-project-scope 改 11px + var(--muted-strong)。
// 这里在浏览器里放真原生编译样式 + 仍注册的侧栏样式（按实际 head 顺序），结构同 showScope()，负例只改指定 CSSOM 声明：
//   ① 日间五个碧琪模式：字 ≥ 11px，对白底 ≥ 4.5:1；
//   ② 反例：换回 main 原来的规则块，同一套量法必须是 9px 且不到 4.5:1；
//   ③ 夜间五个模式：颜色和 main 逐项相同（夜间由 laolao-night.css 的无类 div 规则管）；
//   ④ Metre 日夜仍然不显示；非项目模式未绑定时仍然不显示（laolao-composer-tray.css:22）；
//   ⑤ 820 截断（uireview 08:11Z）：标签在输入框网格第 9 列（弹性列），id 规则的 max-width: 42% 压过 theme.css 的 100%，
//      820 下只能用这一格的 42%，「未绑定项目文件夹」被截成「未绑定项目…」，右边还空着。改成 100%；
//      这里按 820 / 1440 的第 9 列宽量 scrollWidth ≤ clientWidth，反例（只把 100% 换回 42%）820 下必须截断。
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

const read = (rel) => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const head = read('../ui/injections/laolao-head.fragment.html');
const nativeCss = await controlStyles('#laolao-project-scope');
const sidebarCss = read('../ui/injections/laolao-sidebar.css');
const MODES = ['chat', 'project', 'thinking', 'learning', 'unrestricted'];
const fixed = 'fixed', reverted = 'reverted', capped = 'capped';

// Mutate the actual native CSSOM declarations, never substitute a copied
// retired stylesheet. Assert the exact affected rules before changing them.
async function applyVariant(p, variant) {
  const result=await p.evaluate(variant=>{
    const rules=[];
    const visit=list=>{for(const rule of list){if(rule.selectorText&&rule.style)rules.push(rule);else if(rule.cssRules)visit(rule.cssRules);}};
    visit(document.querySelector('#native-subtraction-style').sheet.cssRules);
    const width=rules.filter(rule=>rule.selectorText==='#laolao-project-scope' && rule.style.getPropertyValue('max-width')==='100%');
    const label=rules.filter(rule=>rule.selectorText.split(',').some(sel=>sel.trim()==='html .agent-chat__input #laolao-project-scope') && rule.style.getPropertyValue('font-size')==='11px' && rule.style.getPropertyValue('color')==='var(--muted-strong)');
    if(width.length!==1||label.length!==1)throw Error('native project scope rule not unique');
    const before=rules.map(rule=>rule.cssText);
    if(variant!=='fixed')width[0].style.setProperty('max-width','42%');
    if(variant==='reverted'){
      label[0].style.setProperty('padding','0 4px','important');
      label[0].style.setProperty('font-size','9px','important');
      label[0].style.removeProperty('color');
      // Recreate the historical fallback priority, which the native skin
      // deliberately removed. The original 9px/low contrast control must fail.
      const theme=rules.filter(rule=>rule.selectorText.includes('.agent-chat__input > div:not([class])') && rule.style.getPropertyValue('color')==='var(--fog-muted)');
      if(theme.length!==1)throw Error('native fallback color rule not unique');
      theme[0].style.setProperty('color','var(--fog-muted)','important');
    }
    return {changed:rules.filter((rule,index)=>rule.cssText!==before[index]).length,
      width:width[0].style.getPropertyValue('max-width'),
      size:label[0].style.getPropertyValue('font-size'),
      color:label[0].style.getPropertyValue('color'),
      padding:label[0].style.getPropertyValue('padding')};
  },variant);
  assert.equal(result.changed,variant==='fixed'?0:variant==='capped'?1:3,'only the historical width/label/fallback declarations change');
  assert.equal(result.width,variant==='fixed'?'100%':'42%');
  assert.equal(result.size,variant==='reverted'?'9px':'11px');
  assert.equal(result.color,variant==='reverted'?'':'var(--muted-strong)');
  assert.equal(result.padding,'0px 4px');
}

test('B11 #261 #6：生产原生样式保留规则，实际 CSSOM 正反例只改目标声明', async () => {
  assert.ok(head.includes('/laolao-sidebar.css?'));
  const {assertNativeSkinRegistration}=await import('./helpers/native-skin-style.mjs');
  await assertNativeSkinRegistration('laolao-composer-tray.css','laolao-theme.css','laolao-ui-subtraction.css','laolao-night.css','laolao-metre-skin.css');
  const why=await withPage(async p=>{
    for(const variant of [fixed,reverted,capped]){
      await p.setContent(page('project',false,false));
      await applyVariant(p,variant);
    }
  });
  assert.equal(why,'');
});

const rgb = (s) => {
  const srgb = s.match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?/i);
  if (srgb) return [...srgb.slice(1, 4).map((x) => Number(x) * 255), srgb[4] == null ? 1 : Number(srgb[4])];
  const m = s.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/i);
  if (m) return [...m.slice(1, 4).map(Number), m[4] == null ? 1 : Number(m[4])];
  throw new Error('看不懂的颜色：' + s);
};
const lum = (c) => c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
  .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const WHITE = [255, 255, 255];
const onWhite = ({color, opacity}) => { const c = rgb(color), a = c[3] * opacity; return c.slice(0, 3).map((v, i) => v * a + WHITE[i] * (1 - a)); };

// bound=false →「未绑定项目文件夹」（只有项目模式显示）；bound=true →「当前项目 · 路径」（各模式都显示）。
const page = (mode, night, bound) => `<!doctype html><html data-theme="light" data-laolao-mode="${mode}"${night ? ' data-pinkie-night=""' : ''}><head>
  <style id="native-subtraction-style">${nativeCss}</style><style>${sidebarCss}</style>
<style>body{margin:0;background:#fff}</style></head><body>
<div class="agent-chat__input"><div id="laolao-project-scope" role="status" data-error="false" data-bound="${bound}">${bound ? '当前项目 · F:\\proj' : '未绑定项目文件夹'}</div><textarea></textarea></div>
</body></html>`;

async function measure(p) {
  return p.evaluate(() => {
    const n = document.getElementById('laolao-project-scope');
    let opacity = 1; for (let m = n; m; m = m.parentElement) opacity *= Number(getComputedStyle(m).opacity);
    const cs = getComputedStyle(n);
    return {display: cs.display, fontSize: parseFloat(cs.fontSize), color: cs.color, padding: cs.padding, opacity: Math.round(opacity * 1000) / 1000};
  });
}

// 整个文件只开 1 个浏览器、1 个页面：每次 setContent 都整页换掉文档，测试之间不留状态。
let shared;
after(async () => {
  const s = await shared;
  try { await s?.page?.close(); } finally { await s?.browser?.close(); }
});
async function start() {
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page=await browser.newPage({viewport:{width:640,height:200}});
    await page.route('**/*',route=>route.abort());
    return {browser,page};
  } catch(error){await browser.close();throw error;}
}
let metreCss;
function metreStyle(){
  metreCss??=(async()=>{
    const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try{
      const p=await browser.newPage();
      await p.route('**/*',route=>route.abort());
      await p.setContent('<html data-laolao-mode="metre"><head></head><body></body></html>');
      await bootControlUi(p,()=>!!document.querySelector('style[data-cle-skin="metre"]'));
      const css=await p.locator('style[data-cle-skin="metre"]').textContent();
      assert.match(css,/#laolao-project-scope/);
      return css;
    }finally{await browser.close();}
  })();
  return metreCss;
}
async function withPage(fn) {
  shared ??= start();
  const s = await shared;
  await fn(s.page);
  return '';
}

test('B11 #261 #6：日间五个模式字 ≥ 11px、对白底 ≥ 4.5:1；换回 main 的写法就是 9px 且不到 4.5:1', async (t) => {
  const why = await withPage(async (p) => {
    for (const mode of MODES) {
      const bound = mode !== 'project';
      await p.setContent(page(mode, false, bound));
      await applyVariant(p,fixed);
      const got = await measure(p);
      const r = ratio(onWhite(got), WHITE);
      t.diagnostic(`${mode} ${got.fontSize}px ${got.color} × ${got.opacity} → ${r.toFixed(2)}:1`);
      assert.notEqual(got.display, 'none', `${mode} 标签不该被藏`);
      assert.ok(got.fontSize >= 11, `${mode} 只有 ${got.fontSize}px`);
      assert.ok(r >= 4.5, `${mode} 只有 ${r.toFixed(2)}:1`);
      await p.setContent(page(mode, false, bound));
      await applyVariant(p,reverted);
      const old = await measure(p);
      const ro = ratio(onWhite(old), WHITE);
      t.diagnostic(`${mode} main ${old.fontSize}px ${old.color} → ${ro.toFixed(2)}:1`);
      assert.equal(old.fontSize, 9, `反例没生效：${mode} main 是 ${old.fontSize}px`);
      assert.ok(ro < 4.5, `反例没生效：${mode} main 也有 ${ro.toFixed(2)}:1`);
      assert.equal(got.padding, old.padding, `${mode} padding 和 main 不一样（去掉 !important 后被别的规则改了）`);
    }
  });
  assert.equal(why, '');
});

test('B11 #261 #6：夜间五个模式颜色和 main 一样', async (t) => {
  const why = await withPage(async (p) => {
    for (const mode of MODES) {
      const bound = mode !== 'project';
      await p.setContent(page(mode, true, bound));
      await applyVariant(p,fixed);
      const now = await measure(p);
      await p.setContent(page(mode, true, bound));
      await applyVariant(p,reverted);
      const old = await measure(p);
      t.diagnostic(`${mode} night ${now.color} (main ${old.color})`);
      assert.equal(now.color, old.color, `${mode} 夜间颜色被这次改动影响了`);
      assert.equal(now.opacity, old.opacity);
      assert.equal(now.padding, old.padding, `${mode} 夜间 padding 被这次改动影响了`);
    }
  });
  assert.equal(why, '');
});

test('B11 #261 #6：Metre 日夜、非项目模式未绑定时仍然不显示', async (t) => {
  const why = await withPage(async (p) => {
    for (const night of [false, true]) {
      await p.setContent(page('metre', night, true));
      await applyVariant(p,fixed);
      await p.addStyleTag({content:await metreStyle()});
      assert.equal((await measure(p)).display, 'none', `Metre${night ? ' 夜间' : ''} 露出了项目标签`);
    }
    for (const mode of MODES.filter((m) => m !== 'project')) {
      await p.setContent(page(mode, false, false));
      assert.equal((await measure(p)).display, 'none', `${mode} 未绑定时露出了「未绑定项目文件夹」`);
    }
  });
  assert.equal(why, '');
});

// ⑤ 820 截断。第 9 列净宽 = 输入框内容宽 − 第 10 列（模型替身 300px + 两侧 margin 1px）；前8列和11/12列为空。WebKit 非覆盖滚动条占用实体宽度，只补偿实际测到的 gutter，正反例仍严格使用相同的198/230px净列宽。
const gridPage = (night, col) => `<!doctype html><html data-theme="light" data-laolao-mode="project"${night ? ' data-pinkie-night=""' : ''}><head>
  <style id="native-subtraction-style">${nativeCss}</style><style>${sidebarCss}</style>
<style>body{margin:0;background:#fff}</style></head><body>
<div class="agent-chat__input" style="width:${col + 302}px"><div id="laolao-project-scope" role="status" data-error="false" data-bound="false">未绑定项目文件夹</div><div class="chat-composer-model-control" style="width:300px;height:28px"></div></div>
</body></html>`;
async function fitGridFixture(p, night, col) {
  await p.setContent(gridPage(night, col));
  // The fixture specifies a content-track size, not a border-box size.
  // WPE WebKit reserves a 6px scrollbar; Chromium uses an overlay scrollbar.
  // Compensate the measured gutter only, never tune the layout to the result.
  const gutter=await p.evaluate(()=>{
    const input=document.querySelector('.agent-chat__input'), cs=getComputedStyle(input);
    if(parseFloat(cs.paddingLeft)||parseFloat(cs.paddingRight))throw Error('fixture must have zero horizontal padding');
    const box=input.getBoundingClientRect().width;
    const gutter=box-input.clientWidth-parseFloat(cs.borderLeftWidth)-parseFloat(cs.borderRightWidth);
    input.style.width=(parseFloat(input.style.width)+gutter)+'px';
    return gutter;
  });
  assert.ok(gutter>=0 && gutter<=20,'measured scrollbar gutter: '+gutter);
}
async function fit(p) {
  return p.evaluate(() => {
    const n = document.getElementById('laolao-project-scope');
    const cols = getComputedStyle(n.parentElement).gridTemplateColumns.split(' ').map(parseFloat);
    return {scroll: n.scrollWidth, client: n.clientWidth, col: cols[8], text: n.textContent};
  });
}

// 列宽是真页面量的（pr-shots 45973849919，tools/pr-shots/424-scope-probe.mjs，linux / windows 一致）：home-project
// 820 第 9 列 198px（.chat-main 736px，不进 ≤680 的 @container 块），42% 时 client 83 < scroll 95 截断；1440 第 9 列 230px。
// 另加一档只比文字多 2px 的（8 是 theme.css 给的 margin-left）。
test('B11 #261 #6：第 9 列放得下时标签不截断（820 / 1440 / 刚好）；反例 max-width 42% 在 820 下截断', async (t) => {
  const why = await withPage(async (p) => {
    await fitGridFixture(p,false,1100);
    await applyVariant(p,fixed);
    const base = await fit(p);
    for (const night of [false, true]) {
      for (const [name, col] of [['820', 198], ['1440', 230], ['刚好', base.scroll + 8 + 2]]) {
        await fitGridFixture(p,night,col);
        await applyVariant(p,fixed);
        const got = await fit(p);
        t.diagnostic(`${night ? 'night' : 'day'} ${name} col=${got.col} scroll=${got.scroll} client=${got.client}`);
        assert.ok(Math.abs(got.col - col) <= 1, `${name} 第 9 列是 ${got.col}px，应为 ${col}px（网格没按预期排）`);
        assert.ok(got.scroll <= got.client, `${night ? '夜间' : '日间'} ${name}：「${got.text}」被截断（${got.scroll} > ${got.client}）`);
        if (name !== '820') continue;
        await fitGridFixture(p,night,col);
        await applyVariant(p,capped);
        const old = await fit(p);
        t.diagnostic(`${night ? 'night' : 'day'} 820 反例 scroll=${old.scroll} client=${old.client}`);
        assert.ok(Math.abs(old.col-col)<=1, 'negative has the same measured ninth track');
        assert.ok(old.scroll > old.client, `反例没生效：max-width 42% 在 820 下也没截断（${old.scroll} ≤ ${old.client}）`);
      }
    }
  });
  assert.equal(why, '');
});

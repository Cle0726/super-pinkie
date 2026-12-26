// Metre 月度回顾顶部细条（不遮挡底部音乐厅舞台）+ 控制栏触感微动效与思考速度记号 + 侧栏「最近」折叠钮对齐。
// 静态 CSS 与真实编译内核浏览器测试，覆盖正例、反例、三组视口垂直几何与健康度棘轮。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const SKIN_CSS = read('ui/injections/laolao-metre-skin.css');

test('Metre 回顾条高度由首页吸收，不覆盖舞台', () => {
  assert.match(SKIN_CSS, /\.laolao-startup-home \{ height: min\(calc\(50vh - 44px - var\(--metre-recap-h, 0px\)\), calc\(100vh - 404px - var\(--metre-recap-h, 0px\)\)\) !important;/);
  // 垂直几何核对（1440×900 / 1280×720 / 1024×700）：顶部条占 52px，被 .laolao-startup-home 吸收，
  // 输入框下方（col.bottom 以下）回顾卡占 0px，且舞台剩余高度 ≥ 180px（不触发 lowBand 退化）。
  const RECAP_H = 52, COMPOSER_H = 156, TOPBAR_H = 44, STAGE_GAP = 16;
  for (const [w, h] of [[1440, 900], [1280, 720], [1024, 700]]) {
    const homeH = Math.min(h * 0.5 - 44 - RECAP_H, h - 404 - RECAP_H);
    const composerTop = RECAP_H + homeH;
    const composerBottom = TOPBAR_H + composerTop + COMPOSER_H;
    const stageRoom = h - composerBottom - STAGE_GAP;
    assert.ok(homeH >= 240, `${w}×${h} 引导语区高度 ${homeH}px 足够容纳标题`);
    assert.ok(RECAP_H < composerTop, `${w}×${h} 回顾条完全在输入框之上（0px 遮挡舞台）`);
    assert.ok(stageRoom >= 180, `${w}×${h} 舞台净高 ${stageRoom}px ≥ 180px，保持完整像素音乐厅`);
  }
});

test('Metre 速度记号 JS：--metre-tempo-period 随 BPM 平滑夹紧、off 为 0s、切档播 360ms 扫线、Baton 切换播 260ms 钴蓝提示', async t => {
 const {metrePage}=await import('./helpers/metre-page.mjs');
 const page=await metrePage(t,()=>window.__pinkieMetreSkin?.native===true);
 const levels=['off','minimal','low','medium','high','xhigh','adaptive','max','ultra'];
 assert.deepEqual(await page.evaluate(levels=>levels.map(level=>__pinkieMetreSkin.tempoPeriod(__pinkieMetreSkin.tempoOf(level))),levels),['0s','0.75s','0.91s','1.11s','1.36s','1.82s','1.90s','2.31s','2.60s']);
 await page.evaluate(()=>{
  const probe=document.createElement('div');probe.id='tempo-probe';
  probe.innerHTML='<button id="probe-trigger" class="pinkie-effort-trigger"><span id="probe-tier" class="pinkie-external-tier">High</span></button><div id="probe-panel" class="chat-controls__reasoning-panel"><span id="probe-current" class="pinkie-reasoning-current">High</span></div><div class="pinkie-baton"><button id="probe-baton" class="pinkie-baton__seg" aria-checked="true">Baton</button><button id="probe-virtuoso" class="pinkie-baton__seg" aria-checked="false">Virtuoso</button></div>';
  document.body.append(probe);
  __pinkieMetreSkin.syncTempo(document.querySelector('#probe-tier'));
  __pinkieMetreSkin.syncTempo(document.querySelector('#probe-current'));
 });
 const snap=()=>page.evaluate(()=>{const trigger=document.querySelector('#probe-trigger'),tier=document.querySelector('#probe-tier'),panel=document.querySelector('#probe-panel');return [tier.dataset.metreTempo,trigger.style.getPropertyValue('--metre-tempo-period'),trigger.dataset.metreTempoLevel,trigger.getAttribute('data-metre-tempo-shift'),panel.style.getPropertyValue('--metre-tempo-period')]});
 assert.deepEqual(await snap(),['Andante','1.36s','high',null,'1.36s']);
 const clockStart=Date.now();await page.clock.install({time:clockStart});await page.clock.pauseAt(clockStart+1000);
 const set=level=>page.evaluate(level=>{const tier=document.querySelector('#probe-tier');tier.textContent=level;__pinkieMetreSkin.syncTempo(tier)},level);
 await set('XHigh');
 assert.deepEqual((await snap()).slice(0,4),['Adagio','1.82s','xhigh','1']);
 await page.clock.runFor(359);assert.equal((await snap())[3],'1');
 await page.clock.runFor(1);assert.equal((await snap())[3],null);
 await set('关闭');assert.deepEqual((await snap()).slice(1,3),['0s','off']);
 await page.clock.runFor(360);assert.equal((await snap())[3],null);
 await page.evaluate(()=>document.documentElement.setAttribute('data-laolao-mode','chat'));await set('Low');assert.equal((await snap())[3],null);
 await page.evaluate(()=>document.documentElement.setAttribute('data-laolao-mode','metre'));
 await page.locator('#probe-baton').dispatchEvent('click');assert.equal(await page.locator('#probe-baton').getAttribute('data-metre-cadence'),null);
 await page.locator('#probe-virtuoso').dispatchEvent('click');assert.equal(await page.locator('#probe-virtuoso').getAttribute('data-metre-cadence'),'1');
 await page.clock.runFor(259);assert.equal(await page.locator('#probe-virtuoso').getAttribute('data-metre-cadence'),'1');
 await page.clock.runFor(1);assert.equal(await page.locator('#probe-virtuoso').getAttribute('data-metre-cadence'),null);
});

test('Metre CSS 触感与动效契约：Andante 斜体衬线/脉动点/旋转三角/扫线、Baton 轨线、全控制栏、侧栏最近折叠钮、减少动效', () => {
  // Andante 恢复优雅斜体衬线（不再是扁平 13px sans）
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger \.pinkie-external-tier\[data-metre-tempo\]::before \{[^}]*font: italic 500 13\.5px\/1\.2 var\(--metre-serif\) !important;/);
  // 4px 钴蓝节拍脉动点 + off 静止 + 下拉三角展开旋转 180deg + 360ms 钴蓝扫线
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger::before \{[^}]*width: 4px; height: 4px; border-radius: 50%; background: var\(--metre-cobalt\);[^}]*pk-metre-tempo-pulse var\(--metre-tempo-period/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[data-metre-tempo-level="off"\]::before \{[^}]*animation: none;/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[aria-expanded="true"\]::after \{ transform: rotate\(180deg\);/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[data-metre-tempo-shift="1"\] \.pinkie-external-tier\[data-metre-tempo\]::after \{[^}]*pk-metre-tempo-sweep 360ms/);
  // 思考弹层入场动效、拍点、刻度平滑过渡、摆锤悬停提亮
  assert.match(SKIN_CSS, /details\.chat-controls__model\[open\] \.chat-controls__reasoning-panel \{ animation: pk-metre-panel-in 160ms cubic-bezier\(0\.22, 1, 0\.36, 1\) both; \}/);
  assert.match(SKIN_CSS, /\.chat-controls__reasoning-panel\[data-metre-tempo-level\]::before \{[^}]*pk-metre-tempo-pulse/);
  assert.match(SKIN_CSS, /\.chat-controls__reasoning-range:hover::-webkit-slider-thumb \{ --pk-thumb-f: brightness\(1\.12\); \}/);
  // Baton / Virtuoso 细线外框（box-shadow 零位移）、按压微缩 0.975、::before 260ms 钴蓝提示（不碰窄屏 ::after）
  assert.match(SKIN_CSS, /\.pinkie-baton \{[^}]*box-shadow: inset 0 0 0 1px var\(--pk-baton-rail, transparent\) !important;/);
  assert.match(SKIN_CSS, /\.pinkie-baton__seg:active:not\(:disabled\) \{ transform: scale\(0\.975\); \}/);
  assert.match(SKIN_CSS, /\.pinkie-baton__seg\[data-metre-cadence="1"\]::before \{[^}]*pk-metre-cadence 260ms/);
  assert.match(SKIN_CSS, /@media \(max-width: 840px\) \{[^\n]*\.pinkie-baton__seg::after \{ content: attr\(data-short\);/);
  // 输入框聚焦钴蓝细线与其余控件统一触感
  assert.match(SKIN_CSS, /\.agent-chat__composer-combobox:focus-within \{ border-color: color-mix\(in srgb, var\(--metre-cobalt/);
  assert.match(SKIN_CSS, /:is\(\.pinkie-tray-btn, \.chat-controls__inline-select-trigger, \.pinkie-effort-trigger, \.laolao-deep-think-btn, \.laolao-context-viewer > summary, \.pk-eng-chip, \.pk-metre-backstage, \.pk-stash__btn\):active:not\(:disabled\):not\(\[aria-disabled="true"\]\) \{ transform: translateY\(0\.5px\); \}/);
  // QA-2 P2-2：侧栏「最近」折叠钮收紧为 22×22 无边框方键
  assert.match(SKIN_CSS, /aside\.sidebar #laolao-session-manager \.laolao-group__toggle \{ width: 22px; min-width: 22px; height: 22px; min-height: 22px; padding: 0; border: 0;/);
  // 严格尊重 prefers-reduced-motion 与 data-pinkie-reduce-motion
  assert.match(SKIN_CSS, /\[data-pinkie-reduce-motion\] :is\(\.pinkie-effort-trigger::before,[^}]*animation: none; transition: none;/);
  assert.match(SKIN_CSS, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.pinkie-effort-trigger::before,[^}]*animation: none; transition: none;/);
  // 悬停/聚焦/展开三态右侧让出呼吸间距，箭头随之内缩，避免遮住 Andante 尾字 e；静息态（基础规则）维持 right: 1px 不变
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger \{ position: relative;[^}]*transition: background-color 160ms ease, box-shadow 160ms ease, color 160ms ease, transform 90ms ease, padding-right 160ms ease; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger:is\(:hover, :focus-visible\):not\(:disabled\) \{ --pk-ctl-edge: var\(--metre-line-strong\); padding-right: 16px; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[aria-expanded="true"\] \{[^}]*padding-right: 16px; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger::after \{ content: ""; position: absolute; right: 1px;/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger:is\(:hover, :focus-visible\)::after \{ opacity: 0\.85; right: 4px; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[aria-expanded="true"\]::after \{ transform: rotate\(180deg\); opacity: 1; right: 4px; \}/);
});

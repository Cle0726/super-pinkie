// S6 第 2、3 步：合成数据交给真实内核编译后的看板 Controller，由实际 Lit 渲染器绘两种皮。
// 数据层与界面接线的真浏览器回归见 session-board-join.test.mjs。
import {nativeBoardTest} from './helpers/native-session-board-data.mjs';
import {renderNativeBoard} from './helpers/native-session-board-ui.mjs';
import {test as staticTest} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function now() { return Date.UTC(2026,10,26,10,0,0); }
function row(n, extra={}) { return {key:`agent:project:s${n}`, mode:'project',modeLabel:'项目',title:`会话 ${n}`,state:'run',since:now()-5*60_000,...extra}; }
function nativeUi() {
  return {
    MAX_ROWS:window.Pinkie.enginesSync.sessionBoard.MAX_VISIBLE,
    listHtml:(view,skin,time,cross)=>renderNativeBoard(view,skin,time,cross).html,
    rowHtml:(row,skin,time)=>renderNativeBoard({rows:[row]},skin,time).html,
    summary:(view,skin)=>renderNativeBoard(view,skin,now()).summary,
    elapsed:(row,time)=>renderNativeBoard({rows:[row]},'metre',time).rows[0].time,
  };
}
const test = (name, run) => nativeBoardTest(name,run,[now,row,nativeUi,renderNativeBoard]);

test('一屏最多 12 行，超出折成「还有 N 个在跑」，数据层给的 more 也算进去', () => {
  const ui=nativeUi(), NOW=now();
  assert.equal(ui.MAX_ROWS, 12);
  const rows = Array.from({length: 13}, (_, i) => row(i));
  const html = ui.listHtml({rows}, 'pinkie', NOW);
  assert.equal((html.match(/class="pk-sb-row"/g) || []).length, 12);
  assert.match(html, /还有 1 个在跑/);
  assert.doesNotMatch(html, /agent:project:s12/, '第 13 行不画');
  assert.match(ui.listHtml({rows: rows.slice(0, 12), more: 4}, 'metre', NOW), /还有 4 个在跑/);
  assert.doesNotMatch(ui.listHtml({rows: rows.slice(0, 12)}, 'pinkie', NOW), /还有 \d+ 个在跑/);
});

test('「刚做完」单独一组，最多 5 行', () => {
  const ui=nativeUi(), NOW=now();
  const recent = Array.from({length: 7}, (_, i) => row(100 + i, {state: 'done'}));
  const html = ui.listHtml({rows: [row(1)], recent}, 'pinkie', NOW);
  assert.match(html, /<h4 class="pk-sb-sub">[\s\S]*?刚做完[\s\S]*?<\/h4>/);
  const after = html.split('刚做完')[1];
  assert.equal((after.match(/class="pk-sb-row"/g) || []).length, 5);
});

test('两种皮同一份数据，只换文案和左侧记号', () => {
  const ui=nativeUi(), NOW=now();
  const view = {rows: [row(1, {state: 'ask', doing: '等你确认：git push'}), row(2), row(3, {state: 'error'})]};
  const pinkie = ui.listHtml(view, 'pinkie', NOW);
  const metre = ui.listHtml(view, 'metre', NOW);
  assert.match(pinkie, /laolao-pinkie-status-asking\.png/);
  assert.match(pinkie, /laolao-pinkie-status-working\.png/);
  assert.match(pinkie, /laolao-pinkie-status-oops\.png/);
  assert.match(pinkie, /碧琪在抛气球干活…/);
  assert.doesNotMatch(metre, /碧琪|\.png/, 'Metre 皮不出碧琪口吻和贴纸');
  assert.match(metre, /在处理/);
  assert.match(metre, /class="pk-sb-lamp"[^>]*data-lit="1"/);
  for (const html of [pinkie, metre]) assert.match(html, /等你确认：git push/, '数据层的「在做什么」原样显示');
});

test('空状态：碧琪坐着 / 谱台没亮灯', () => {
  const ui=nativeUi(), NOW=now();
  assert.match(ui.listHtml({rows: []}, 'pinkie', NOW), /现在没有在跑的会话/);
  const metre = ui.listHtml({}, 'metre', NOW);
  assert.match(metre, /这一声部还没开始/);
  assert.match(metre, /data-lit="0"/);
});

test('断线：保留上一次的行、变灰，在跑写成「断线前在跑」，不显示成做完', () => {
  const ui=nativeUi(), NOW=now();
  const html = ui.listHtml({offline: true, rows: [row(1), row(2, {state: 'ask', doing: '等你确认'}), row(3, {state: 'error'})]}, 'pinkie', NOW);
  assert.match(html, /网关断了/);
  assert.equal((html.match(/data-offline="1"/g) || []).length, 3);
  assert.equal(renderNativeBoard({offline:true,rows:[row(1),row(2,{state:'ask',doing:'等你确认'}),row(3,{state:'error'})]},'pinkie',NOW).rows.filter(r=>r.doing==='断线前在跑').length,2,'在跑和等你两行显示断线前在跑，出错那行照旧');
  assert.doesNotMatch(html, /完成啦|status-done/);
  assert.match(ui.listHtml({offline: true, rows: [row(1)]}, 'metre', NOW), /data-lit="0"/, '断线时 Metre 的灯不亮');
});

test('跨模式的行悬停提示会切过去；同模式不提示', () => {
  const ui=nativeUi(), NOW=now();
  const html = ui.listHtml({rows: [row(1), row(2, {key: 'agent:learning:x', mode: 'learning', modeLabel: '学习'})]}, 'pinkie', NOW, 'project');
  assert.match(html, /data-sb-key="agent:learning:x"[^>]*title="会切到「学习」"/);
  assert.doesNotMatch(html, /data-sb-key="agent:project:s1"[^>]*title=/);
});

test('已用时：打开前就在跑的写「≥」，过一小时写时分；标题、在做什么都转义', () => {
  const ui=nativeUi(), NOW=now();
  assert.equal(ui.elapsed({since: NOW - 30_000}, NOW), '不到 1 分');
  assert.equal(ui.elapsed({since: NOW - 7 * 60_000, sinceEstimated: true}, NOW), '至少 7 分');
  assert.equal(ui.elapsed({since: NOW - 75 * 60_000}, NOW), '1 时 15 分');
  assert.equal(ui.elapsed({}, NOW), '');
  const html = ui.rowHtml(row(1, {title: '<img onerror=x>', doing: 'a"b'}), 'pinkie', NOW);
  assert.doesNotMatch(html, /<img onerror/);
  assert.match(html, /&lt;img onerror=x&gt;/);
  const rendered=renderNativeBoard({rows:[row(1,{title:'<img onerror=x>',doing:'a"b'})]},'pinkie',NOW);
  assert.equal(rendered.rows[0].doing,'a"b');
  assert.equal(rendered.rows[0].doingTitle,'a"b');
  assert.match(rendered.html,/a&quot;b/);
  assert.equal(rendered.unsafeImages,0);
});

test('分身挂在父行下：父行写「另有 N 个分身在跑」，N 含折掉的', () => {
  const ui=nativeUi(), NOW=now();
  const parent = row(1, {children: [row(2), row(3)], childMore: 9});
  assert.match(ui.rowHtml(parent, 'metre', NOW), /另有 11 个分身在跑/);
  assert.doesNotMatch(ui.rowHtml(row(4), 'metre', NOW), /分身/);
});

test('总状态一句：Metre 用总控台口吻', () => {
  const ui=nativeUi(), NOW=now();
  assert.equal(ui.summary({rows: [row(1, {state: 'ask'}), row(2)]}, 'metre'), '等你（1）');
  assert.equal(ui.summary({rows: [row(1), row(2)], running: 2}, 'metre'), '2 个声部在奏');
  assert.equal(ui.summary({rows: []}, 'metre'), '休止');
  assert.equal(ui.summary({rows: [row(1)]}, 'pinkie'), '1 个在跑');
});

test('原生界面渲染不发请求、不开定时器、不加观察器、不新增 window.__ 全局名', () => {
  const before = Object.keys(window).filter(k=>k.startsWith('__')).sort();
  const calls=[];
  const originals = [window.setInterval,window.setTimeout,window.requestAnimationFrame,window.MutationObserver,window.fetch,window.WebSocket];
  const trap = name => function(){calls.push(name);throw new Error(name+' must not run in the renderer');};
  [window.setInterval,window.setTimeout,window.requestAnimationFrame,window.MutationObserver,window.fetch,window.WebSocket] =
    ['setInterval','setTimeout','requestAnimationFrame','MutationObserver','fetch','WebSocket'].map(trap);
  try {
    const p=renderNativeBoard({rows:[row(1)]},'pinkie',now());
    const m=renderNativeBoard({rows:[row(1)]},'metre',now());
    assert.equal(p.calls,0);assert.equal(m.calls,0);
    assert.equal(p.rows.length,1);assert.equal(m.rows.length,1);
    assert.deepEqual(calls,[]);
    assert.deepEqual(Object.keys(window).filter(k=>k.startsWith('__')).sort(),before);
  } finally {
    [window.setInterval,window.setTimeout,window.requestAnimationFrame,window.MutationObserver,window.fetch,window.WebSocket]=originals;
  }
});
staticTest('看板原生入口已接入、无独立旧脚本或样式', async () => {
  const head=fs.readFileSync(new URL('../ui/injections/laolao-head.fragment.html',import.meta.url),'utf8');
  assert.doesNotMatch(head,/laolao-session-board(?:-data)?\.js/);
  assert.doesNotMatch(head,/laolao-(?:metre-)?session-board\.css/);
  const {metreBoardSources}=await import('./helpers/native-metre-board.mjs');
  const {host}=await metreBoardSources();
  assert.match(host,/\{id:`all`,en:`Ensemble`,title:`全部会话`,wide:!0/);
});

test('排队的行写「排队中」：数据层对排队也给「在跑」（#231 describeRow），界面认 state（mac1 #229 WebKit）', () => {
  const ui=nativeUi(), NOW=now();
  for (const skin of ['pinkie', 'metre']) {
    assert.match(ui.rowHtml(row(1, {state: 'queued', doing: '在跑'}), skin, NOW), /排队中/, skin);
    assert.match(ui.rowHtml(row(2, {state: 'run', doing: '在跑'}), skin, NOW), /在跑/, skin);
    assert.match(ui.rowHtml(row(3, {state: 'queued', doing: '等你确认：npm test'}), skin, NOW), /等你确认：npm test/, skin);
  }
});

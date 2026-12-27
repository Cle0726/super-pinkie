// fix/metre-board-ensemble-columns：总控台「全部会话」一栏，1440 / 820 × 日 / 夜都能看到——剩余时间从一位数分钟
// 跳到两位数分钟、再跳到「时 + 分」时，状态列（pk-sb-doing）整体被挤得左右跳几像素，整列不齐（#729 截图、协调者 21:47 PST 那条单）。
// 根因：内核 session-board.css 里 .pk-sb-row 是 display:grid，但每一行 <li> 各自是一个独立的 grid 容器；
// mode / time 两列原来是 auto 宽（跟内容走），time 文字位数一变，auto 列宽跟着变，title/doing 的 1fr / 1.2fr 分到的剩余空间
// 也跟着变，于是同一「列」在不同行里的左边界不一样——表格感就碎了。
// 做法：把 mode 列和 time 列也改成固定宽（配 tabular-nums + 右对齐），剩余空间对所有行恒定，doing 的 left 就不再跳。
// 这里只量布局（computed layout），不碰真实网关 / sessions.list；合成快照交给已安装内核的原生 Controller。
// 和 session-board-skin.test.mjs 一样直接读取原生 Lit 渲染器实际产生的 DOM。
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {renderNativeBoard} from './helpers/native-session-board-ui.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';

const file = (name) => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));
const read = (name) => fs.readFileSync(file(name), 'utf8');

const NOW = Date.UTC(2026, 10, 30, 10, 0, 0);
// 标题、在做什么、模式标签三处文案长度全部统一，唯一变化的只有「已用时长」的位数：1 位分钟 / 2 位分钟 / 时+分。
const row = (n, sinceMin) => ({
  key: `agent:project:s${n}`, mode: 'project', modeLabel: '项目',
  title: `会话 ${n}：一个不短的标题用来占位`, state: 'run', doing: '在写一段比较长的说明文字',
  since: NOW - sinceMin * 60_000, sinceEstimated: true,
});
const ROWS = [row(1, 5), row(2, 45), row(3, 7505)]; // 分别写成「≥ 5 分」「≥ 45 分」「≥ 125 时 5 分」

let browser = null, why = '';
before(async () => {
  let lib;
  try { lib = playwright(); } catch { why = 'Playwright is not installed here'; return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  try { browser = await launchRealBrowser(engine,lib); }
  catch (error) { why = 'no browser: ' + error.message.split('\n')[0]; return; }
  await waitFirstFrame(browser, 'metre-board-ensemble-columns');
}, {timeout: 120_000});
after(async () => { await browser?.close(); });
function sharedBrowser(t) {
  if (!browser) { t.skip(why || 'no browser'); return null; }
  return browser;
}

async function boot(tab) {
  await tab.route('**/*',route=>route.abort());
  await bootControlUi(tab,()=>!!customElements.get('openclaw-app-sidebar'));
  await tab.addScriptTag({content:'window.nativeBoardRender = '+renderNativeBoard.toString()});
}
async function render(tab) {
  await tab.setContent('<!doctype html><html data-laolao-mode="metre"><body style="margin:0"><div data-metre-board><div class="pk-sb-metre"></div></div></body></html>');
  await boot(tab);
  await tab.evaluate(({rows,now})=>{
    document.documentElement.setAttribute('data-laolao-mode','metre');
    document.querySelector('.pk-sb-metre').innerHTML=window.nativeBoardRender({rows},'metre',now).html;
  },{rows:ROWS,now:NOW});
}

async function measure(tab) {
  return tab.evaluate(() => [...document.querySelectorAll('.pk-sb-row')].map((r) => {
    const doing = r.querySelector('.pk-sb-doing').getBoundingClientRect();
    const time = r.querySelector('.pk-sb-time').getBoundingClientRect();
    return {doingLeft: doing.left, doingRight: doing.right, timeRight: time.right, timeText: r.querySelector('.pk-sb-time').textContent, textAlign: getComputedStyle(r.querySelector('.pk-sb-time')).textAlign, numeric: getComputedStyle(r.querySelector('.pk-sb-time')).fontVariantNumeric};
  }));
}

test('ensemble-columns：总控台「全部会话」一栏，状态列 left 不随已用时长的位数变化（1 位分钟 / 2 位分钟 / 时+分 三种）', {timeout: 60_000}, async (t) => {
  const browser = await sharedBrowser(t); if (!browser) return;
  const context = await browser.newContext({viewport: {width: 1200, height: 600}});
  try {
    const tab = await context.newPage();
    await render(tab);
    const stats = await measure(tab);
    assert.equal(stats.length, 3);
    assert.equal(stats[0].timeText, '至少 5 分');
    assert.equal(stats[1].timeText, '至少 45 分');
    assert.equal(stats[2].timeText, '至少 125 时 5 分');

    for (const stat of stats) {
      assert.equal(stat.textAlign, 'right');
      assert.match(stat.numeric, /tabular-nums/);
    }
    const lefts = stats.map((s) => s.doingLeft);
    assert.ok(lefts.every((l) => l === lefts[0]), `状态列 left 要三行一致（修过的列宽固定），实际 ${lefts.join(' / ')}`);
    const rights = stats.map((s) => s.doingRight);
    assert.ok(rights.every((r) => r === rights[0]), `状态列 right（紧贴时间列左边）也要一致，实际 ${rights.join(' / ')}`);
    const timeRights = stats.map((s) => s.timeRight);
    assert.ok(timeRights.every((r) => r === timeRights[0]), `时间列右边界要一致（右对齐在固定列宽里才站得住），实际 ${timeRights.join(' / ')}`);

    // 反例：改回修之前的 auto / minmax 列宽，状态列 left 应该跟着每行的时长文字跳
    await tab.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = '[data-metre-board] .pk-sb-metre .pk-sb-row { grid-template-columns: 16px auto minmax(0, 1fr) minmax(0, 1.2fr) auto 64px 20px; }';
      document.head.append(style);
    });
    const before = await measure(tab);
    const beforeLefts = before.map((s) => s.doingLeft);
    assert.ok(!beforeLefts.every((l) => l === beforeLefts[0]), `反例没生效：旧的 auto 列宽下状态列 left 本该跟着跳，实际三行都是 ${beforeLefts[0]}`);
  } finally {
    await context.close();
  }
});

test('ensemble-columns：时间列数字用 tabular-nums 等宽数字、右对齐', async t => {
  const browser = sharedBrowser(t); if (!browser) return;
  const tab = await browser.newPage();
  try {
    await render(tab);
    const style = await tab.locator('.pk-sb-time').first().evaluate(el => {
      const css = getComputedStyle(el);
      return [css.fontVariantNumeric, css.textAlign];
    });
    assert.deepEqual(style, ['tabular-nums', 'right']);
  } finally { await tab.close(); }
});

// 设计 S6 §7：只把三份合成快照交给原生渲染器，不接数据层。窄的是总谱容器，不是窗口。
for (const [width, panel] of [[820, 820], [1440, 605]]) {
  test(`ensemble-columns：断线与恢复后，各行状态仍看得见、读得出（总谱 ${panel}px）`, {timeout: 60_000}, async (t) => {
    const browser = sharedBrowser(t); if (!browser) return;
    const context = await browser.newContext({viewport: {width, height: 720}, reducedMotion: 'reduce'});
    try {
      const tab = await context.newPage();
      const docked = panel < width;
      await tab.setContent(`<!doctype html><html data-laolao-mode="metre" data-metre-board="${docked ? 'dock' : 'overlay'}">
        <body><section class="pk-metre-board ${docked ? 'is-docked' : 'is-overlay'}" style="width:${panel}px">
        <div class="pk-metre-board__scroll"><div class="pk-metre-board__grid">
        <article class="pk-metre-board__card pk-metre-board__card--wide" data-metre-slot="all">
        <div class="pk-metre-board__body"><div class="pk-sb-metre"></div></div>
        </article></div></div></section></body></html>`);
      await boot(tab);
      await tab.evaluate(()=>document.documentElement.setAttribute('data-laolao-mode','metre'));
      await tab.addStyleTag({content:read('laolao-metre-skin.css')});
      const {metreBoardCss}=await import('./helpers/native-metre-board.mjs');
      await tab.addStyleTag({content:await metreBoardCss()});
      // WebKit can still be on the first transparent animation frame when
      // the fixture's board styles are inserted. Measure the actual settled
      // board; visibility, geometry, overflow and ARIA checks below are unchanged.
      await tab.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.pk-metre-board')).opacity)===1);
      const offlineNotice = '网关断了，下面是断线前的样子';
      const active = {...row(1, 5), title: '同名会话', doing: '正在整理'};
      const queued = {...row(2, 45), title: active.title, state: 'queued', doing: '在跑'};
      const error = {...row(3, 6), title: '错误会话', state: 'error', doing: ''};
      const recent = [{...row(4, 7), title: '完成会话', state: 'done', doing: ''}];
      // 恢复是新的合成快照：旧在跑行消失，原排队行与另一个同标题新键一起换序。
      const replacement = {...row(5, 8), title: active.title, doing: '正在校对'};
      const snapshots = [
        ['在线', [active, queued, error], ['正在整理', '排队中', '出错', '完成']],
        ['断线', [active, queued, error], ['断线前在跑', '断线前在跑', '出错', '完成']],
        ['恢复', [error, replacement, queued], ['出错', '正在校对', '排队中', '完成']],
      ];
      for (const night of [false, true]) {
        await tab.evaluate((on) => document.documentElement.toggleAttribute('data-pinkie-night', on), night);
        for (const [phase, rows, expected] of snapshots) {
          const offline = phase === '断线';
          const scope = `${panel}px ${night ? '夜' : '日'} ${phase}`;
          const rendered = await tab.evaluate(({rows,recent,offline,now,offlineNotice}) => {
            const list = document.querySelector('.pk-sb-metre');
            list.innerHTML = window.nativeBoardRender({rows,recent,offline},'metre',now,'metre').html;
            const visible = (el) => {
              const box = el.getBoundingClientRect();
              if (!el.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}) || !box.width || !box.height) return null;
              if (box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight || el.scrollWidth > el.clientWidth) return null;
              return el.innerText;
            };
            return {
              notice: [...list.querySelectorAll('.pk-sb-offline')].map(visible),
              // 播报若换成 aria-live 而没有原 class 或 role=status，也不能留下断线文案。
              noticeCount: list.textContent.split(offlineNotice).length - 1,
              titles: [...list.querySelectorAll('.pk-sb-title')].map(visible),
              labels: [...list.querySelectorAll('.pk-sb-doing')].map(visible),
              secondLine: list.querySelector('.pk-sb-doing').getBoundingClientRect().top >= list.querySelector('.pk-sb-time').getBoundingClientRect().bottom,
            };
          }, {rows,recent,offline,now:NOW,offlineNotice});
          const notice = offline ? [offlineNotice] : [];
          const items = [...rows, ...recent];
          assert.deepEqual(rendered.notice, notice, scope + ' 断线提示');
          assert.equal(rendered.noticeCount, notice.length, scope + ' 断线提示文本无残留');
          assert.deepEqual(rendered.titles, items.map((item) => item.title), scope + ' 可见行标题');
          assert.deepEqual(rendered.labels, expected, scope + ' 可见状态');
          assert.equal(rendered.secondLine, panel <= 720, scope + ' 命中对应的容器布局');
          assert.deepEqual(await tab.getByRole('status').allInnerTexts(), notice, scope + ' 状态播报区');
          // 标题或状态可能重复，要按稳定键检查每个播报实际属于哪些行。
          for (const name of ['正在整理', '正在校对', '排队中', '断线前在跑', '出错', '完成']) {
            const keys = await tab.getByRole('option', {name}).evaluateAll((nodes) => nodes.map((node) => node.dataset.sbKey));
            assert.deepEqual(keys, items.filter((_, i) => expected[i] === name).map((item) => item.key), scope + ' 读屏：' + name);
          }
        }
      }
    } finally {
      await context.close();
    }
  });
}

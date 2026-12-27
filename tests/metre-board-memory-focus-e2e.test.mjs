// K8-4 §3.2：只用合成行和真实渲染器。没有悬停也能从搜索框逐个 Tab 到行内按钮；不激活任何操作。
import {metreKeysCss} from './helpers/metre-native-style-subsets.mjs';
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {boardEntry} from './helpers/native-metre-board.mjs';
import {mountControlStyles} from './helpers/control-ui-native.mjs';
import {controlAssets} from '../tools/study-desk/control-assets.mjs';

const file = (name) => fileURLToPath(new URL('../ui/injections/laolao-metre-' + name, import.meta.url));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const url = 'http://127.0.0.1:30127/chat?session=agent:metre:memory-focus';
const buttons = '.pk-mb-memory__acts > button';
let browser;
before(async () => { browser = await launchRealBrowser(engine); });
after(async () => { await browser?.close(); });

async function openMemory(tab) {
  await tab.route('**/*', (route) => route.request().url() === url
    ? route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-laolao-mode="metre" data-pinkie-reduce-motion>
      <body style="margin:0"><div class="shell"><aside class="shell-nav" style="width:260px"></aside></div></body></html>`})
    : route.abort());
  await tab.goto(url);
  await tab.addStyleTag({path: file('skin.css')});
  await tab.addStyleTag({content: await metreKeysCss()});
  await tab.evaluate(() => {
    window.unexpected = [];
    document.addEventListener('click', () => window.unexpected.push('click'), true);
    window.__boardFixtureRequest = async (method, params) => {
      if (method === 'metre.board.snapshot') {
        // The native board also reads the compact snapshot. This synthetic
        // legacy-shaped gateway does not implement it; the rich board still owns the UI.
        throw Error('unsupported compact snapshot');
      }
      if (method === 'pinkie.metre.board') return {ok: true, overview: {}, plan: {}, sessions: [], pending: [], timeline: [], changes: [], runtime: {}, raw: []};
      if (method === 'pinkie.fs.stat') return {stats: []};
      if (method === 'pinkie.metre.memory' && params.action === 'stats') return {ok: true, count: 2, known: 1};
      if (method === 'pinkie.metre.memory' && params.action === 'list') return {ok: true, items: [true, false].map((pinned, i) =>
        ({id: String(i), pinned, text: '合成文本'.repeat(40), category: 'overview', categoryName: '项目概况'}))};
      window.unexpected.push([method, params?.action]);
      throw Error('unexpected call');
    };
  });
  // Expose only the actual compiled board-data entry used by app-sidebar.
  // Do not mount unrelated sidebar feature owners into this board-only
  // fixture: its original unexpected-RPC assertion must remain strict.
  const {entry} = await controlAssets();
  const code = await boardEntry();
  const start = [...code.matchAll(/this\.metreBoardBoot=([\w$]+)\(globalThis,this\.gatewayClient\)/g)];
  assert.equal(start.length, 1, 'unique compiled board-data boot');
  const entryUrl = new URL(entry, tab.url()).href;
  await tab.evaluate(() => localStorage.setItem('laolao:active-mode', 'metre'));
  await mountControlStyles(tab, undefined, {inlineStyles:true});
  await tab.addScriptTag({path:fileURLToPath(new URL('../ui/injections/laolao-dom-watch.js',import.meta.url))});
  await tab.route(entryUrl, route => route.fulfill({contentType:'application/javascript; charset=utf-8', body:code+'\n;export {'+start[0][1]+' as fixtureStartBoard};'}));
  await tab.addScriptTag({type:'module',url:entryUrl});
  await tab.waitForFunction(() => !!window.__pinkieMetreBoard);
  await tab.evaluate(async url => {
    document.documentElement.dataset.laolaoMode = 'metre';
    const mod = await import(url);
    window.__boardFixtureBoot = mod.fixtureStartBoard(window,{request:window.__boardFixtureRequest});
    if (!window.__boardFixtureBoot || !window.__pinkieMetreBoardData) throw Error('native board-data did not start');
  }, entryUrl);
  await tab.evaluate(() => window.__pinkieMetreBoard.open('memory'));
  await tab.locator(buttons).last().waitFor({state: 'attached'});
  assert.deepEqual(await tab.locator(buttons).allTextContents(), ['取消钉住', '编辑', '删除', '钉住', '编辑', '删除']);
  await tab.evaluate(() => {
    // 末尾放一个焦点哨兵，验证反向也能从组外进入，不依赖下一张卡片的内容。
    const end = document.createElement('input');
    end.id = 'after-memory';
    document.querySelector('.pk-mb-memory__list').after(end);
    document.querySelector('.pk-mb-search').focus();
  });
}

function shown(group) {
  const css = getComputedStyle(group);
  return group.clientWidth > 0 && css.opacity !== '0' && css.visibility === 'visible' && css.pointerEvents !== 'none';
}

async function checkFocus(tab, index) {
  const button = tab.locator(buttons).nth(index);
  assert.equal(await button.evaluate((b) => b === document.activeElement), true, '焦点次序 #' + index);
  assert.equal(await button.locator('..').evaluate(shown), true, '焦点行要露出按钮');
  assert.equal(await button.evaluate((b) => {
    const group = b.parentElement, row = b.closest('li'), rect = b.getBoundingClientRect(), bounds = row.getBoundingClientRect();
    return b.matches(':focus-visible') && parseFloat(getComputedStyle(b).outlineWidth) > 0
      && getComputedStyle(group).overflow === 'visible' && rect.width > 0 && rect.height > 0
      && rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 && row.scrollWidth <= row.clientWidth + 1;
  }), true, '焦点环不被操作组裁掉，按钮不溢出 #' + index);
}

for (const [width, touch, resize] of [[1440, false, [1280, 1440]], [820, false, [760, 761, 820]], [390, false, [320, 390]], [820, true, [760, 820]]]) {
  test('项目记忆双向 Tab、同模式变宽保焦：' + width + (touch ? ' 触屏' : ' 鼠标') + ' / ' + engine, {timeout: 45_000}, async () => {
    const tab = await browser.newPage({viewport: {width, height: 960}, hasTouch: touch, reducedMotion: 'reduce', serviceWorkers: 'block'});
    try {
      await openMemory(tab);
      const groups = await tab.locator('.pk-mb-memory__acts').all();
      if (touch || width <= 760) for (const group of groups) assert.equal(await group.evaluate(shown), true, '无悬停也常显');
      for (let i = 0; i < 6; i++) {
        await tab.keyboard.press('Tab');
        await checkFocus(tab, i);
        if (i === 1) {
          const held = await tab.evaluateHandle(() => document.activeElement);
          for (const w of resize) {
            const prev = await tab.locator('#pk-metre-board').evaluate((b) => b.clientWidth);
            await tab.setViewportSize({width: w, height: 960});
            await tab.waitForFunction((old) => document.querySelector('#pk-metre-board').clientWidth !== old, prev);
            assert.equal(await held.evaluate((b) => b === document.activeElement), true, '仍是原焦点 ' + w);
            await checkFocus(tab, i);
          }
          await held.dispose();
        }
      }
      await tab.keyboard.press('Tab');
      assert.equal(await tab.evaluate(() => document.activeElement.id), 'after-memory');
      for (let i = 5; i >= 0; i--) {
        await tab.keyboard.press('Shift+Tab');
        await checkFocus(tab, i);
      }
      await tab.keyboard.press('Shift+Tab');
      assert.equal(await tab.evaluate(() => document.activeElement.matches('.pk-mb-search')), true);
      if (!touch && width > 760) {
        assert.equal(await groups[0].evaluate(shown), false, '焦点离开后桌面行恢复收起');
        await tab.locator('.pk-mb-memory__list li').first().hover();
        assert.equal(await groups[0].evaluate(shown), true, '依旧支持悬停');
      }
      assert.deepEqual(await tab.evaluate(() => window.unexpected), []);
    } finally { await tab.close(); }
  });
}

import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {metreNativeRules, metreRuleText, metreKeysCss} from './helpers/metre-native-style-subsets.mjs';

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
let browser;
before(async () => { browser = await launchRealBrowser(engine); });
after(async () => { await browser?.close(); });

async function fixture(t, width = 1440, reducedMotion) {
  const page = await browser.newPage({viewport: {width, height: 850}, reducedMotion});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!doctype html>
    <html data-laolao-mode="metre" data-laolao-startup-home="1"><body style="margin:0">
    <div class="shell" style="display:flex;height:100vh">
    <aside class="sidebar shell-nav" style="position:relative;transform:none;width:240px;flex:none;box-sizing:border-box"><div class="laolao-session-controls"></div></aside>
    <main class="content" style="flex:1"><div class="laolao-startup-home">
    <div class="agent-chat__welcome" style="min-height:110px"></div></div>
    <div class="agent-chat__input"><button class="chat-send-btn">发送</button></div></main>
    </div></body></html>`}));
  await page.goto('http://metre.test/chat?laolao-dock=1&session=agent:metre:interaction');
  await page.evaluate(() => {
    sessionStorage.setItem('laolao:startup-home-seen', '1');
    localStorage.setItem('laolao:active-mode', 'metre');
  });
  const file = name => fileURLToPath(new URL('../ui/injections/laolao-metre-' + name, import.meta.url));
  await page.addScriptTag({path: file('board.js')});
  // Publish the real native prompt catalogue and stage effects before loading
  // the retained Product home. The isolated fixture still exercises that
  // legacy owner's synchronous interactions, so dispose the real native home
  // and release its configurable ownership slot rather than faking a bridge.
  await bootControlUi(page, () => !!window.PinkieMetreStage && !!window.Pinkie?.metreInteraction && !!window.LaolaoMetrePrompts?.categories?.length && typeof window.__pinkieMetreHome?.destroy === 'function' && document.documentElement.hasAttribute('data-pinkie-metre-interaction-native'));
  assert.equal(await page.evaluate(() => {
    window.__pinkieMetreHome.destroy();
    return Reflect.deleteProperty(window, '__pinkieMetreHome');
  }), true, 'release the disposed native home before mounting Product home');
  await page.addScriptTag({path: file('home.js')});
  assert.equal(await page.evaluate(() => typeof window.__pinkieMetreHome?.pickPrompt === 'function' && typeof window.__pinkieMetreHome?.destroy !== 'function'), true, 'the retained Product home owns the fixture');
  await page.addStyleTag({path: file('board.css')});
  await page.addStyleTag({content: await metreKeysCss()});
  await page.addStyleTag({path: file('skin.css')});
  // Preserve the original final Metre chat layer using the packaged CSSOM,
  // not a second copy of the whole compiled stylesheet or the retired file.
  const chat = (await metreNativeRules()).filter(rule => rule.keyframe === 'pk-metre-pin-flash' ||
    /\[data-laolao-mode=["']?metre["']?\]/.test(rule.selector || '') &&
    (/--metre-chat-small\s*:/.test(rule.text) ||
      /\.(?:slash-menu|chat-reply-pill|chat-reply-preview|chat-new-messages|chat-timeline-overflow|msg-meta|chat-group-timestamp|code-block-|pinkie-outline|chat-attachment-|pk-metre-pin|chat-split-view__pane)/.test(rule.selector)));
  assert.ok(chat.some(rule => /--metre-chat-small\s*:/.test(rule.text)), 'native Metre chat style coverage');
  await page.addStyleTag({content: chat.map(metreRuleText).join('\n')});
  await page.waitForSelector('.pk-metre-prompt__next', {state: 'attached'});
  return page;
}

test('总谱：一次只标记最后一个落点，关闭过程中不可误点，重开不被旧回调关闭', async t => {
  const page = await fixture(t, 920);
  const state = await page.evaluate(() => {
    const api = window.__pinkieMetreBoard;
    const nav = document.querySelector('.pk-metre-nav--board');
    nav.focus();
    api.open('memory');
    api.open('runtime');
    const targets = [...document.querySelectorAll('.is-target')].map(n => n.dataset.metreSlot);
    const expanded = nav.getAttribute('aria-expanded');
    api.close();
    const board = document.querySelector('.pk-metre-board');
    const leaving = [board.inert, document.activeElement === nav];
    api.toggle();
    return {targets, expanded, leaving};
  });
  assert.deepEqual(state, {targets:['runtime'], expanded:'true', leaving:[true,true]});
  await page.waitForTimeout(360); // 超过旧版退出兜底，验证不会误关
  assert.equal(await page.locator('.pk-metre-board').isVisible(), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pk-metre-board', {state:'hidden'});
  assert.equal(await page.locator('.pk-metre-nav--board').getAttribute('aria-expanded'), 'false');
});

test('总谱：方向键、边界、恢复默认，不把焦点弹回聊天', async t => {
  const page = await fixture(t);
  await page.evaluate(() => window.__pinkieMetreBoard.open());
  const grip = page.locator('.pk-metre-board__grip');
  const width = () => page.locator('.pk-metre-board').evaluate(n => n.offsetWidth);
  const start = await width();
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await width(), start + 16);
  await page.keyboard.press('End');
  assert.equal(await width(), 680);
  await page.keyboard.press('Home');
  assert.equal(await width(), 400);
  await page.keyboard.press('Enter');
  assert.equal(await width(), start);
  assert.equal(await grip.evaluate(n => n === document.activeElement), true);
});

test('切会话和减弱动效能打断翻谱与旧引导语', async t => {
  const page = await fixture(t);
  const result = await page.evaluate(() => {
    const line = document.querySelector('.pk-metre-prompt__text');
    window.PinkieMetreStage.melody(line);
    const copies = () => document.querySelectorAll('.pk-metre-fly').length;
    const turn = () => document.querySelectorAll('.pk-metre-turn').length;
    const before = copies();
    window.dispatchEvent(new Event('pinkie:session-selected'));
    const first = [copies(), turn()];
    // Even if drawing the first frame stalled past the 360ms rapid window on a loaded machine,
    // interrupting an active page turn must still suppress starting a second overlapping turn.
    const realNow = performance.now.bind(performance);
    performance.now = () => realNow() + 500;
    let second;
    try {
      window.dispatchEvent(new Event('pinkie:session-selected'));
      second = turn();
    } finally {
      performance.now = realNow;
    }
    document.documentElement.setAttribute('data-pinkie-reduce-motion', '');
    window.dispatchEvent(new CustomEvent('pinkie:motion-change', {detail:{reduce:true}}));
    return [before, first, second, copies(), turn(), line.style.visibility];
  });
  assert.deepEqual(result, [1,[0,1],0,0,0,'']);
});

test('拖动随帧合并，Esc 恢复原宽度，不关面板；拖到新位置再松手才能保存', async t => {
  const page = await fixture(t);
  await page.evaluate(() => window.__pinkieMetreBoard.open());
  const grip = page.locator('.pk-metre-board__grip');
  await page.waitForFunction(() => !document.querySelector('.pk-metre-board').getAnimations().length);
  const {x,y,width,height} = await grip.boundingBox();
  const start = Number(await grip.getAttribute('aria-valuenow'));
  const drag = async () => {
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 - 64, y + height / 2, {steps:4});
  };
  await drag();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(Number(await grip.getAttribute('aria-valuenow')), start);
  assert.equal(await page.evaluate(() => localStorage.getItem('pk.metre.board.width')), null);
  await drag();
  await page.mouse.up();
  assert.equal(Number(await grip.getAttribute('aria-valuenow')), start + 64);
  assert.equal(await page.evaluate(() => Number(localStorage.getItem('pk.metre.board.width'))), start + 64);
});

test('快速换句只展示最后一次；弱动效和切到其他模式不残留副本', async t => {
  const page = await fixture(t);
  const state = await page.evaluate(() => {
    const next = document.querySelector('.pk-metre-prompt__next');
    const line = document.querySelector('.pk-metre-prompt__text');
    for (let i = 0; i < 6; i++) next.click();
    const copied = document.querySelectorAll('.pk-metre-fly').length;
    const latest = line.textContent === line.getAttribute('aria-label');
    document.documentElement.setAttribute('data-pinkie-reduce-motion','');
    window.dispatchEvent(new CustomEvent('pinkie:motion-change', {detail:{reduce:true}}));
    next.click();
    return [copied, latest, document.querySelectorAll('.pk-metre-fly').length, line.style.visibility,
      getComputedStyle(document.querySelector('.pk-metre-quick__title'),'::after').transitionDuration];
  });
  assert.deepEqual(state, [1,true,0,'','0s']);
  await page.evaluate(() => {
    document.documentElement.removeAttribute('data-pinkie-reduce-motion');
    document.querySelector('.pk-metre-prompt__next').click();
    document.documentElement.dataset.laolaoMode = 'normal';
    window.dispatchEvent(new Event('laolao:modechange'));
  });
  assert.equal(await page.locator('.pk-metre-fly').count(), 0);
});

test('总谱刷新时保留异步操作的忙状态；失败给出反馈，能重试', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const calls = {pause:0, read:0, toasts:[]};
    window.mock = calls;
    window.__laolaoSidebar = {
      toast: s => calls.toasts.push(s),
      gwRequest: async method => {
        if (method === 'pinkie.metre.board') {
          calls.read++;
          return {ok:true, overview:{paused:false, state:'进行中', running:1, limit:4}, sessions:[]};
        }
        if (method === 'pinkie.metre.pause') {
          calls.pause++;
          return new Promise(resolve => { calls.finish = resolve; });
        }
        return {ok:true};
      },
    };
  });
  await page.addScriptTag({path:fileURLToPath(new URL('../ui/injections/laolao-metre-board-data.js',import.meta.url))});
  await page.evaluate(() => window.__pinkieMetreBoard.open());
  const btn = page.locator('[data-metre-action="pause"]');
  await btn.click({timeout:5000});
  await page.evaluate(() => window.__pinkieMetreBoardData.refresh());
  await page.waitForFunction(() => window.mock.read >= 2, null, {timeout:5000});
  assert.equal(await btn.getAttribute('aria-busy'),'true');
  assert.equal(await btn.textContent(),'暂停中…');
  assert.equal(await btn.isDisabled(),true);
  await btn.evaluate(n => n.click());
  assert.equal(await page.evaluate(() => window.mock.pause),1);
  await page.evaluate(() => window.mock.finish({ok:false,error:'稍后再试'}));
  await page.waitForSelector('[data-metre-action="pause"]:enabled:not([aria-busy])', {timeout:5000});
  assert.deepEqual(await page.evaluate(() => window.mock.toasts),['稍后再试']);
});


test('舞台灯与任务跳动：单一实例、相同数据不重播、中断后还原原始透明度', async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const board = window.__pinkieMetreBoard;
    board.open();
    const stat = document.querySelector('[data-metre-stat="running"]');
    board.setStat('running', '1/4');
    const top = stat.firstElementChild;
    board.setStat('running', '1/4');
    const sameNode = top === stat.firstElementChild;
    board.setStat('running', '2/4');
    const change = stat.getAnimations().length;
    board.setStat('running', '2/4');
    const repeat = stat.getAnimations().length;
    const src = document.createElement('canvas');
    src.className = 'pk-metre-backdrop';
    src.style.opacity = '0.7';
    document.body.append(src);
    const start = window.PinkieMetreStage.lights();
    void window.PinkieMetreStage.lights();
    const lights = () => document.querySelectorAll('.pk-metre-lights').length;
    const count = lights();
    document.documentElement.setAttribute('data-pinkie-reduce-motion','');
    window.dispatchEvent(new CustomEvent('pinkie:motion-change', {detail:{reduce:true}}));
    await start;
    return [sameNode, change, repeat, count, lights(), src.style.opacity, stat.getAnimations().length];
  });
  assert.deepEqual(result,[true,1,1,1,0,'0.7',0]);
});

test('切到新会话后，上一会话延迟返回的数据不会覆盖当前总谱', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method !== 'pinkie.metre.board') return {ok:true};
      if (params.sessionKey.endsWith(':interaction')) return new Promise(resolve => { window.finishOld = resolve; });
      return {ok:true, overview:{state:'新会话'}, sessions:[]};
    }};
  });
  await page.addScriptTag({path:fileURLToPath(new URL('../ui/injections/laolao-metre-board-data.js',import.meta.url))});
  await page.evaluate(() => window.__pinkieMetreBoard.open());
  await page.waitForFunction(() => typeof window.finishOld === 'function', null, {timeout:5000});
  await page.evaluate(() => {
    window.views = [];
    window.addEventListener('pinkie:metre-board-data', () => window.views.push(window.__pinkieMetreBoardData.data.overview.state));
    history.replaceState(null, '', '?session=agent:metre:next');
    window.dispatchEvent(new Event('pinkie:session-selected'));
    window.finishOld({ok:true,overview:{state:'旧会话'},sessions:[]});
  });
  await page.waitForFunction(() => window.views.includes('新会话'), null, {timeout:5000});
  assert.deepEqual(await page.evaluate(() => window.views),['新会话']);
});

test('日夜模式：发送键和选中模式共用墨色，文字对比度足够；聚焦只改变外缘、不挤动内容', async t => {
  // Start reduced: the home entrance translates the whole composer by 16px before it settles.
  const page = await fixture(t, 1440, 'reduce');
  const samples = await page.evaluate(async () => {
    const input = document.querySelector('.agent-chat__input');
    input.insertAdjacentHTML('afterbegin', '<div class="agent-chat__composer-combobox"><textarea></textarea></div>' +
      '<div class="pinkie-baton"><button class="pinkie-baton__seg" aria-checked="true">Baton</button></div>');
    const settleFocus = async el => {
      // Force transition creation before waiting for the corresponding real focus style.
      getComputedStyle(el).boxShadow;
      await Promise.all(el.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished));
    };
    const rows = [];
    for (const theme of ['light','dark']) {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.themeMode = theme;
      window.Pinkie.night.apply();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const field = input.querySelector('textarea');
      field.blur();
      await settleFocus(input);
      const shadow = getComputedStyle(input).boxShadow;
      const top = field.getBoundingClientRect().top;
      field.focus();
      await settleFocus(input);
      const key = getComputedStyle(input.querySelector('.pinkie-baton__seg'));
      const send = getComputedStyle(input.querySelector('.chat-send-btn'));
      rows.push({
        color:key.color, bg:key.backgroundColor, send:send.backgroundColor, ink:send.color,
        ring:shadow !== getComputedStyle(input).boxShadow, shift:field.getBoundingClientRect().top - top,
      });
    }
    return rows;
  });
  const luminance = rgb => rgb.match(/[\d.]+/g).slice(0,3).map(c => Number(c)/255)
    .map(c => c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
    .reduce((sum,c,i) => sum + c*[.2126,.7152,.0722][i], 0);
  assert.equal(samples[0].bg, "rgb(27, 26, 24)");
  assert.equal(samples[1].bg, "rgb(236, 234, 228)");
  for (const sample of samples) {
    assert.equal(sample.bg, sample.send);
    assert.equal(sample.color, sample.ink);
    const [lo, hi] = [luminance(sample.bg), luminance(sample.color)].sort((a,b) => a-b);
    assert.ok((hi+.05)/(lo+.05) >= 4.5, JSON.stringify(sample));
    assert.equal(sample.ring, true, JSON.stringify(sample));
    assert.equal(sample.shift, 0);
  }
});

test('收住后显示继续图标，恢复后不残留；拖窄后计时与长状态仍可读', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    let stopped = true;
    window.__laolaoSidebar = {gwRequest:async method => {
      if (method === 'pinkie.metre.resume') stopped = false;
      return {ok:true, overview:{state:'Metre 12 分钟没动静', paused:false, stopped}, sessions:[]};
    }};
  });
  await page.addScriptTag({path:fileURLToPath(new URL('../ui/injections/laolao-metre-board-data.js',import.meta.url))});
  await page.evaluate(() => window.__pinkieMetreBoard.open());
  const key = page.locator('[data-metre-action="stop"]');
  await page.waitForSelector('[data-metre-action="stop"][aria-pressed="true"]', {timeout:5000});
  const icon = () => key.evaluate(n => getComputedStyle(n, '::before').clipPath);
  assert.match(await icon(), /polygon/);
  assert.equal(await key.textContent(), '接着奏');
  await key.click();
  await page.waitForSelector('[data-metre-action="stop"][aria-pressed="false"]', {timeout:5000});
  assert.equal(await icon(), 'none');
  assert.equal(await key.textContent(), '全体收住');
  await page.locator('.pk-metre-board__grip').press('Home');
  assert.deepEqual(await page.locator('.pk-metre-board__stats').evaluate(stats => {
    const state = stats.querySelector('[data-metre-stat="state"]');
    return [getComputedStyle(stats).gridTemplateColumns.split(' ').length,
      state.scrollWidth <= state.clientWidth, state.scrollHeight <= state.clientHeight];
  }), [2,true,true]);
});

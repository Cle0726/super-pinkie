import {test} from 'node:test';
import assert from 'node:assert/strict';
import {metrePage} from './helpers/metre-page.mjs';

test('Metre 背景实绘、点击回声、减少动态效果和切换模式', async t => {
  const page = await metrePage(t, () => !!window.Pinkie?.metreBackdrop, () => {
    document.body.innerHTML = '<main class="content content--chat" style="position:fixed;inset:0"><div class="agent-chat__input" style="position:fixed;top:70vh;height:20px"></div></main>';
  });
  await page.emulateMedia({reducedMotion: 'no-preference'});
  const state = await page.evaluate(() => {
    const api = window.Pinkie.metreBackdrop;
    const root = document.documentElement;
    root.removeAttribute('data-pinkie-reduce-motion');
    api.sync();
    const canvas = document.querySelector('canvas.pk-metre-backdrop');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const taps = [];
    window.addEventListener('pinkie:metre-tap', e => taps.push(e.detail));
    const tap = () => document.querySelector('main').dispatchEvent(new PointerEvent('pointerdown', {clientX:600, clientY:500, bubbles:true}));
    tap();
    const chat = [api.mounted, root.hasAttribute('data-pk-metre-backdrop'), pixels.data.some(x => x !== 0)];
    root.setAttribute('data-pinkie-reduce-motion', '');
    api.sync();
    tap();
    const reduced = api.tap(600, 500);
    root.setAttribute('data-laolao-startup-home', '1');
    document.querySelector('.agent-chat__input').style.top = '95vh';
    api.sync();
    const home = [root.hasAttribute('data-metre-band-low'), parseInt(root.style.getPropertyValue('--metre-band')), Number(canvas.dataset.podX)];
    root.dataset.laolaoMode = 'chat';
    api.sync();
    return {chat, home, taps, reduced, removed: !api.mounted && !canvas.isConnected && !root.hasAttribute('data-pk-metre-backdrop')};
  });
  assert.deepEqual(state.chat, [true, true, true]);
  assert.deepEqual(state.taps, [{x:600, y:500}]);
  assert.equal(state.reduced, false);
  assert.equal(state.home[0], true);
  assert.ok(Math.abs(state.home[1] - 144) <= 1, String(state.home));
  assert.ok(state.home[2] > 0);
  assert.equal(state.removed, true);
});

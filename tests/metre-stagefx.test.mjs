import {test} from 'node:test';
import assert from 'node:assert/strict';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

test('内核舞台在减少动效时保持原文，恢复动效后只绘制一层旋律', async t => {
  const browser = await playwright().chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({reducedMotion: 'no-preference'});
  await page.route('http://pinkie.test/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html data-laolao-mode="metre"><body><p id="line"><span class="pk-metre-ch">谱</span></p></body></html>',
  }));
  await page.goto('http://pinkie.test/');
  await page.evaluate(() => localStorage.setItem('laolao:active-mode', 'metre'));
  await bootControlUi(page, () => window.PinkieMetreStage);
  const result = await page.evaluate(() => {
    const stage = window.PinkieMetreStage;
    const line = document.getElementById('line');
    document.documentElement.setAttribute('data-pinkie-reduce-motion', '');
    stage.melody(line);
    const reduced = document.querySelectorAll('.pk-metre-fly').length;
    document.documentElement.removeAttribute('data-pinkie-reduce-motion');
    stage.melody(line);
    const layers = [...document.querySelectorAll('.pk-metre-fly')];
    const active = layers.map(n => n.getAttribute('aria-hidden'));
    const text = line.textContent;
    stage.finishLine();
    return [Object.keys(stage).sort(), reduced, active, text,
      document.querySelectorAll('.pk-metre-fly').length, line.textContent];
  });
  assert.deepEqual(result, [['finishLine', 'lights', 'lowStaff', 'melody', 'turn'], 0, ['true'], '谱', 0, '谱']);
});

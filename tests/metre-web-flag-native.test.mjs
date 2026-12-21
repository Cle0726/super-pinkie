import assert from 'node:assert/strict';
import {test} from 'node:test';
import {metrePage} from './helpers/metre-page.mjs';

test('内核开关不伪造初始状态，迟到的读取不能覆盖写入结果', async t => {
  const page = await metrePage(t, () => !!window.Pinkie?.metreWebFlag);
  for (const outcome of ['success', 'denied', 'offline']) {
    const result = await page.evaluate(async outcome => {
      document.documentElement.dataset.laolaoMode = 'project';
      const host = document.createElement('section');
      host.pinkieKit = {row: () => ({control: host})};
      document.body.append(host);
      const calls = [];
      let settle;
      const initial = new Promise(resolve => { settle = resolve; });
      window.__laolaoSidebar = {gwRequest(method, params, timeout) {
        if (!method.startsWith("pinkie.metreWeb.")) return Promise.resolve({});
        calls.push([method, params, timeout]);
        if (method === 'pinkie.metreWeb.status') return initial;
        return Promise.resolve(outcome === 'success' ? {enabled: true} : {ok: false, error: '写入失败'});
      }};
      for (let i = 0; i < 2; i++) window.dispatchEvent(new CustomEvent('pinkie:settings-engines', {detail: {host}}));
      const state = () => [host.querySelector('[data-pk-metre-web-status]').textContent,
        ...['enable', 'rollback'].map(action => host.querySelector('[data-pk-metre-web-action=' + action + ']').getAttribute('aria-pressed'))];
      const before = state();
      if (outcome !== 'offline') {
        const enable = host.querySelector('[data-pk-metre-web-action=enable]');
        enable.click();
        enable.click();
        host.querySelector('[data-pk-metre-web-action=rollback]').click();
        if (host.querySelectorAll('[data-pk-metre-web-action]:disabled').length !== 2) throw Error('写入中必须禁用两个按钮');
        await Promise.resolve();
      }
      settle(outcome === 'offline' ? {ok: false, enabled: true} : {enabled: false});
      await initial;
      if (host.querySelector('[data-pk-metre-web-action]:disabled')) throw Error('回执后必须恢复两个按钮');
      const after = state();
      host.remove();
      return {before, after, calls};
    }, outcome);
    assert.deepEqual(result.before, ['正在读取开关状态…', 'false', 'false']);
    const calls = [['pinkie.metreWeb.status', {}, 8000]];
    if (outcome !== 'offline') calls.push(['pinkie.metreWeb.set', {enabled: true}, 8000]);
    assert.deepEqual(result.calls, calls);
    assert.deepEqual(result.after, {
      success: ['新版 Metre 已开启（实验性）', 'true', 'false'],
      denied: ['写入失败', 'false', 'true'],
      offline: ['无法读取开关状态，当前状态未确认', 'false', 'false'],
    }[outcome]);
    assert.equal(page.url(), 'http://metre.test/');
  }
});

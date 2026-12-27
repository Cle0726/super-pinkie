const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('用量入口只由内核加载，不再需要行数例外', async () => {
  for (const file of ['laolao-head.fragment.html', 'regions.json']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../ui/injections', file), 'utf8'), /laolao-metre-usage\.(css|js)/);
  }
  assert.equal(fs.existsSync(path.join(__dirname, '../tools/health/exceptions.d/feat-metre-l39-usage-entry.json')), false);
  const {metreBoardCss}=await import('./helpers/native-metre-board.mjs');
  assert.match(await metreBoardCss(), /html:not\(\[data-laolao-mode=["']?metre["']?\]\)\s+\.pk-metre-nav[^{}]*\{\s*display:\s*none/);
});

test('原生用量入口只在 Metre 挂载，重绘不重复，路由和后退同步', async t => {
  const {metrePage} = await import('./helpers/metre-page.mjs');
  const p = await metrePage(t, () => !!window.Pinkie?.metreUsage);
  const button = p.locator('aside.sidebar .laolao-session-controls button.pk-metre-nav--usage');
  for (const mode of ['chat', 'project', 'study', 'unrestricted', 'companion', '', 'metre']) {
    await p.evaluate(mode => {
      document.querySelector('aside.sidebar')?.remove();
      document.documentElement.dataset.laolaoMode = mode;
      document.body.insertAdjacentHTML('beforeend', '<aside class="sidebar"><div class="laolao-session-controls"></div></aside>');
      window.Pinkie.metreUsage.ensure();
      window.Pinkie.metreUsage.ensure();
    }, mode);
    assert.equal(await button.count(), mode === 'metre' ? 1 : 0);
  }
  assert.equal(await button.getAttribute('type'), 'button');
  assert.match(await button.getAttribute('aria-label'), /用量页/);
  assert.equal(await button.locator('span').textContent(), '用量');
  assert.ok(await button.evaluate(el => el.matches('.pinkie-sidebar-entry.pk-metre-nav')));
  assert.equal(await p.evaluate(() => window.Pinkie.metreUsage.openUsage()), 'history');
  assert.equal(new URL(p.url()).pathname, '/usage');
  await p.waitForFunction(() => document.querySelector('.pk-metre-nav--usage')?.getAttribute('aria-current') === 'page');
  await p.evaluate(() => { history.pushState({}, '', '/chat'); dispatchEvent(new PopStateEvent('popstate')); });
  await p.waitForFunction(() => !document.querySelector('.pk-metre-nav--usage').hasAttribute('aria-current'));
});

import assert from 'node:assert/strict';
import {workbenchStyle} from '../tools/study-desk/workbench-style.mjs';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

test('工作台文件树：深层文件名和徽标不被缩进挤出侧栏', {timeout: 30_000}, async (t) => {
  const css = await workbenchStyle();
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(() => browser.close());
  const page = await browser.newPage();
  // WebKit waits for stylesheet imports. Serve the same shipped codicons as
  // the native workbench, rather than aborting its import from about:blank.
  const origin = 'https://workbench-tree-fixture.invalid';
  const vendor = new URL('../ui/injections/laolao-vendor-codicons/', import.meta.url);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<main></main>'});
    if (url.pathname === '/laolao-vendor-codicons/codicon.css') {
      return route.fulfill({path: fileURLToPath(new URL('codicon.css', vendor))});
    }
    if (url.pathname === '/laolao-vendor-codicons/codicon.ttf') {
      return route.fulfill({path: fileURLToPath(new URL('codicon.ttf', vendor))});
    }
    return route.abort();
  });
  await page.goto(origin);
  await page.addStyleTag({content: css});
  for (const width of [170, 220, 280, 400]) {
    const sample = await page.evaluate((width) => {
      const panel = document.createElement('section');
      panel.className = 'pk-wb-side';
      panel.style.width = width + 'px';
      panel.style.height = '180px';
      const body = document.createElement('div');
      body.className = 'pk-wb-side__body';
      const tree = document.createElement('div');
      tree.className = 'pk-wb-tree';
      tree.setAttribute('role', 'tree');
      body.append(tree);
      panel.append(body);
      document.querySelector('main').replaceChildren(panel);
      const bounds = body.getBoundingClientRect();
      const rows = [0, 2, 9, 15, 25].map(depth => {
        const row = document.createElement('div');
        row.className = 'pk-wb-row';
        row.setAttribute('role', 'treeitem');
        row.tabIndex = -1;
        row.style.setProperty('--depth', depth);
        row.innerHTML = '<span class="pk-wb-row__twist"></span><span class="pk-wb-file-icon">◈</span>' +
          '<span class="pk-wb-row__name">synthetic-name-for-a-deeply-nested-file.test.mjs</span>' +
          '<span class="pk-wb-row__dirty"></span><span class="pk-wb-row__git">M</span>';
        tree.append(row);
        const name = row.querySelector('.pk-wb-row__name').getBoundingClientRect();
        const badge = row.querySelector('.pk-wb-row__git').getBoundingClientRect();
        return {indent: parseFloat(getComputedStyle(row).paddingLeft),
          name: Math.min(name.right, bounds.right) - Math.max(name.left, bounds.left),
          badgeInside: badge.left >= bounds.left && badge.right <= bounds.right};
      });
      return {rows, overflow: body.scrollWidth - body.clientWidth};
    }, width);
    assert.equal(sample.overflow, 0, width + 'px: 不能依赖横向滚动看到文件名');
    assert.deepEqual(sample.rows.slice(0, 2).map(row => row.indent), [8, 32]);
    for (const row of sample.rows) {
      assert.ok(row.name >= 24 && row.badgeInside, width + 'px: 文件名和徽标都应可见');
    }
  }
});

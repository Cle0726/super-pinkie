import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {metrePage} from './helpers/metre-page.mjs';

const GREEN = [{name: 'CI', conclusion: 'SUCCESS'}, {name: 'Code health', conclusion: 'SUCCESS'}];
const PR = {number: 7, title: '加一个按钮', state: 'OPEN', isDraft: false, headRefName: 'feat/button', baseRefName: 'main', headRefOid: 'abc12345ffff', statusCheckRollup: GREEN};
const READY = {ready: true, why: '', current: PR, recent: [{number: 7, title: '加一个按钮', headRefName: 'feat/button', isDraft: false}], progress: null};

async function fixture(t, status = READY) {
  const page = await metrePage(t, () => !!window.Pinkie?.metrePr && window.__pinkieWorkbench.extraStatus.has('pr'), status => {
    const box = document.createElement('section');
    box.id = 'pr-test';
    document.body.append(box);
    const data = window.prFixture = {calls: [], opened: []};
    const draw = () => { box.replaceChildren(); data.render(box); };
    window.__pinkieWorkbench = {
      extraStatus: new Map(), renderStatus() {},
      openPage: async (id, title, icon, render) => {
        Object.assign(data, {id, render});
        draw();
      },
      refreshPage: id => { if (data.id === id) draw(); },
      open: (path, options) => data.opened.push([path, options]),
      rpc: async (method, params) => {
        if (!method.startsWith('pinkie.pr.')) return {};
        data.calls.push([method, structuredClone(params)]);
        if (method === 'pinkie.pr.status') return status;
        if (method === 'pinkie.pr.review') return {number: 7, findings: [
          {severity: 'high', file: 'src/a.js', line: 12, title: '会崩', detail: 'x 没定义'},
          {severity: 'low', file: 'README.md', line: 0, title: '错别字', detail: ''},
        ]};
        if (method === 'pinkie.pr.merge') return {number: 7, merged: true, head: 'abc12345ffff'};
        if (method === 'pinkie.pr.followUp') return params.steps.includes('push')
          ? {number: 7, push: {pushed: true, head: 'def67890aaaa'}}
          : {number: 7, ci: [{name: 'test', bucket: 'pass'}]};
        throw Error(method);
      },
    };
  }, status);
  page.setDefaultTimeout(3000);
  const box = page.locator('#pr-test');
  const button = name => box.getByRole('button', {name, exact: true, includeHidden: true});
  const click = name => button(name).evaluate(el => el.click());
  const step = text => box.locator('.pk-mpr__step').filter({hasText: text}).locator('input');
  const calls = method => page.evaluate(m => window.prFixture.calls.filter(([name]) => name === 'pinkie.pr.' + m).map(([, params]) => params), method);
  const open = () => page.evaluate(() => window.Pinkie.metrePr.open());
  return {page, box, button, click, step, calls, open};
}

test('PR 入口只在 Metre 出现，打开时获取状态', async t => {
  const {page, box, calls} = await fixture(t);
  const result = await page.evaluate(async () => {
    const item = window.__pinkieWorkbench.extraStatus.get('pr');
    const root = document.documentElement;
    root.dataset.laolaoMode = 'project';
    const hidden = item() === null;
    await window.Pinkie.metrePr.open();
    const closed = !window.prFixture.id;
    root.dataset.laolaoMode = 'metre';
    const button = item();
    button.click();
    return [hidden, closed, button.tagName, button.textContent, window.prFixture.id];
  });
  assert.deepEqual(result.slice(0, 3), [true, true, 'BUTTON']);
  assert.match(result[3], /PR/);
  assert.equal(result[4], 'pr');
  assert.equal((await calls('status')).length, 1);
  assert.match(await box.textContent(), /feat\/button → main · 头 abc12345 · CI：2 \/ 2 通过/);
  assert.doesNotMatch(await box.textContent(), /Claude|OpenClaw|Copilot/i);
});

test('未登录时只提示准备步骤', async t => {
  const {open, box, button} = await fixture(t, {ready: false, why: '本机 gh 还没登录：在终端里跑 gh auth login。', progress: null});
  await open();
  assert.match(await box.textContent(), /gh auth login/);
  for (const label of ['合并', '让引擎审查', '开始跟进']) assert.equal(await button(label).count(), 0);
});

test('合并条件覆盖无 PR、关闭、草稿、CI 空缺、失败、等待及通过', async t => {
  const {page, open, button, click, calls, box} = await fixture(t, {...READY, current: {...PR, statusCheckRollup: [{name:'CI', conclusion:'FAILURE'}]}});
  const reasons = await page.evaluate(prs => prs.map(pr => window.Pinkie.metrePr.mergeBlock(pr)), [
    null, {...PR, state: 'MERGED'}, {...PR, isDraft: true}, {...PR, statusCheckRollup: []},
    {...PR, statusCheckRollup: [GREEN[0], {name:'x', conclusion:'FAILURE'}]},
    {...PR, statusCheckRollup: [{name:'x', state:'PENDING'}]}, PR,
  ]);
  [/无 PR/, /不是打开的/, /草稿/, /还没有结果/, /没全绿/, /没全绿/, /^$/].forEach((re, i) => assert.match(reasons[i], re));
  await open();
  assert.ok(await button('合并').isDisabled());
  assert.match(await box.textContent(), /CI 还没全绿/);
  await click('合并');
  assert.deepEqual(await calls('merge'), []);
});

test('合并必须二次确认号和头，取消不发请求', async t => {
  const {open, click, calls, box} = await fixture(t);
  await open();
  await click('合并');
  assert.deepEqual(await calls('merge'), []);
  assert.match(await box.textContent(), /把 #7 合并进 main？头 abc12345/);
  await click('取消');
  assert.deepEqual(await calls('merge'), []);
  await click('合并');
  await click('确认合并');
  assert.deepEqual(await calls('merge'), [{number: 7, confirm: '7@abc12345ffff'}]);
  assert.match(await box.textContent(), /#7 已合并（头 abc12345）/);
});

test('审查意见跳到文件行，跟进只带选中的意见', async t => {
  const {page, open, click, calls, step, box} = await fixture(t);
  await open();
  await click('让引擎审查');
  assert.deepEqual(await calls('review'), [{number: 7}]);
  const rows = box.locator('.pk-mpr__finding');
  assert.equal(await rows.count(), 2);
  assert.match(await rows.first().textContent(), /高.*src\/a\.js:12.*会崩/);
  assert.deepEqual(await rows.locator('input').evaluateAll(ns => ns.map(n => n.checked)), [true, false]);
  await click('src/a.js:12');
  assert.deepEqual(await page.evaluate(() => window.prFixture.opened), [['src/a.js', {line: 12}]]);
  await step('按选中的意见改').evaluate(el => el.click());
  await click('开始跟进');
  const [f] = await calls('followUp');
  assert.deepEqual(f.steps.sort(), ['ci', 'fix']);
  assert.deepEqual(f.findings.map(x => x.title), ['会崩']);
  assert.equal(f.confirm, undefined);
});

for (const push of [true, false]) test(push ? '推送后显示新头，不合并' : '明确勾选评论后才带正文和确认，不合并', async t => {
  const {open, box, step, click, calls} = await fixture(t);
  await open();
  const option = step(push ? '推送到 PR 分支（不强推' : '回一条评论');
  assert.equal(await option.isChecked(), false);
  assert.equal(await box.locator('textarea').count(), 0);
  await option.evaluate(el => el.click());
  if (!push) await box.locator('textarea').evaluate(el => {
    el.value = '改好了，麻烦再看一眼';
    el.dispatchEvent(new Event('input', {bubbles: true}));
  });
  await click('开始跟进');
  const [f] = await calls('followUp');
  if (push) {
    assert.deepEqual(f.steps.sort(), ['ci', 'push']);
    assert.match(await box.textContent(), /已推到 PR 分支（头 def67890），等 CI/);
  } else {
    assert.equal(f.body, '改好了，麻烦再看一眼');
    assert.equal(f.confirm, true);
  }
  assert.deepEqual(await calls('merge'), []);
});

test('PR 脚本和样式由内核独立加载', () => {
  for (const file of ['laolao-head.fragment.html', 'regions.json']) {
    const text = fs.readFileSync(new URL('../ui/injections/' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /laolao-metre-pr\.(?:css|js)/);
  }
});

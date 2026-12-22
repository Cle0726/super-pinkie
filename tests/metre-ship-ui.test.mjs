import {test, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {metrePage} from './helpers/metre-page.mjs';

const HEAD = 'abc1234def5678abc1234def5678abc1234def56';
const DIRTY = {ready: true, why: '', folder: '/proj', busy: false, branch: 'feat/x', head: HEAD, remote: true, pr: null,
  files: [{status: 'M', file: 'src/a.js'}, {status: '??', file: 'notes.md'}],
  canCommit: true, commitWhy: '', commitToken: 'commit@0123456789abcdef', canPr: false, prWhy: '还有没提交的改动，先提交。', prToken: ''};
const CLEAN = {...DIRTY, files: [], canCommit: false, commitWhy: '没有要提交的改动。', commitToken: '', canPr: true, prWhy: '', prToken: `pr@feat/x@${HEAD}`};
const sessionKey = 'agent:metre:ship';
let page;
before(async t => {
  page = await metrePage(t, () => !!window.Pinkie?.metre?.ship);
  page.setDefaultTimeout(4000);
});

async function drawer({status = DIRTY, mode = 'metre', session = sessionKey, hidden = false, error, conflict} = {}) {
  await page.evaluate(({status, mode, session, hidden, error, conflict, clean}) => {
    window.shipDrawer?.remove();
    document.documentElement.dataset.laolaoMode = mode;
    history.replaceState({}, '', '/chat?session=' + encodeURIComponent(session));
    window.calls = [];
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (!method.startsWith('pinkie.engines.ship.')) return {};
      window.calls.push([method, structuredClone(params)]);
      if (method === 'pinkie.engines.ship.status') {
        if (error) throw new Error(error);
        return status;
      }
      if (method === 'pinkie.engines.ship.commit') {
        if (conflict) throw Object.assign(new Error('改动变了或没确认，重新看一眼再提交。'), {code: 'CONFLICT'});
        status = clean;
        return {committed: true, head: 'f00dfeed1234', files: 2};
      }
      if (method === 'pinkie.engines.ship.openPr') return {opened:true, url:'https://example.test/pull/9', draft:params.draft};
      throw Error(method);
    }};
    const el = window.shipDrawer = document.createElement('aside');
    el.className = 'pk-eng-drawer';
    el.hidden = hidden;
    el.innerHTML = '<span class="pk-eng-drawer__sum">2 个文件</span>';
    document.body.append(el);
  }, {status, mode, session, hidden, error, conflict, clean:CLEAN});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
const bar = () => page.locator('.pk-eng-drawer .pk-ship');
const button = name => bar().getByRole('button', {name, exact:true, includeHidden:true});
const click = name => button(name).evaluate(el => el.click());
const calls = action => page.evaluate(action => window.calls.filter(([name]) => !action || name === 'pinkie.engines.ship.' + action).map(([,args]) => args), action);
const enter = (selector, text) => bar().locator(selector).evaluate((el, text) => {
  el.value = text;
  el.dispatchEvent(new Event('input', {bubbles:true}));
}, text);

test('内核监听改动面板，只处理 Metre 模式下的 Metre 会话', async () => {
  for (const file of ['laolao-head.fragment.html','regions.json']) {
    assert.doesNotMatch(fs.readFileSync(new URL('../ui/injections/' + file, import.meta.url), 'utf8'), /laolao-metre-ship\.(?:js|css)/);
  }
  for (const opts of [{mode:'project'}, {session:'agent:project:x'}]) {
    await drawer(opts);
    assert.equal(await bar().count(), 0);
    assert.deepEqual(await calls(), []);
  }
  await drawer();
  assert.equal(await bar().count(), 1);
  await page.evaluate(() => {
    document.documentElement.dataset.laolaoMode = 'project';
    window.Pinkie.metre.ship.decorate(window.shipDrawer);
  });
  assert.equal(await bar().count(), 0);
});

test('关闭时不读取，打开和修改文件数各取一次状态', async () => {
  await drawer({hidden:true});
  assert.deepEqual(await calls(), []);
  await page.evaluate(() => {
    window.shipDrawer.hidden = false;
    for (let i = 0; i < 2; i++) window.Pinkie.metre.ship.decorate(window.shipDrawer);
  });
  assert.deepEqual(await calls('status'), [{sessionKey}]);
  await page.evaluate(() => {
    window.shipDrawer.querySelector('.pk-eng-drawer__sum').textContent = '3 个文件';
    window.Pinkie.metre.ship.decorate(window.shipDrawer);
  });
  assert.deepEqual(await calls('status'), [{sessionKey}, {sessionKey}]);
});

test('按钮禁用原因、非仓库和状态读取失败', async () => {
  await drawer();
  assert.equal(await button('提交…').isDisabled(), false);
  assert.equal(await button('开 PR…').isDisabled(), true);
  assert.match(await bar().textContent(), /开 PR：还有没提交的改动，先提交。/);
  assert.match(await bar().textContent(), /feat\/x · 2 个文件没提交/);
  await drawer({status:CLEAN});
  assert.equal(await button('提交…').isDisabled(), true);
  assert.match(await bar().textContent(), /提交：没有要提交的改动。/);
  await click('提交…');
  assert.equal(await button('确认提交').count(), 0);
  await drawer({status:{...DIRTY, ready:false, why:'这个文件夹不是 git 仓库。'}});
  assert.equal(await button('提交…').count(), 0);
  // Core 0d498984f hides the entire block for a non-repository.
  assert.ok(await bar().evaluate(el => el.hidden));
  assert.equal(await bar().textContent(), '');
  await drawer({error:'外部引擎还没打开'});
  assert.match(await bar().textContent(), /读不到 git 状态：外部引擎还没打开/);
});

test('提交前列出文件和分支，取消不提交，确认带状态令牌，冲突后提示重看', async () => {
  await drawer();
  await click('提交…');
  assert.deepEqual(await calls('commit'), []);
  assert.match(await bar().textContent(), /把这 2 个文件提交到 feat\/x？/);
  assert.match(await bar().textContent(), /M src\/a\.js/);
  assert.equal(await button('确认提交').isDisabled(), true);
  await click('取消');
  assert.equal(await button('确认提交').count(), 0);
  assert.deepEqual(await calls('commit'), []);
  await click('提交…');
  await enter('textarea', '修好登录按钮');
  assert.equal(await button('确认提交').isDisabled(), false);
  await click('确认提交');
  assert.deepEqual(await calls('commit'), [{sessionKey, message:'修好登录按钮', confirm:DIRTY.commitToken}]);
  assert.match(await bar().textContent(), /f00dfeed（2 个文件）。/);
  assert.equal(await button('开 PR…').isDisabled(), false);
  await drawer({conflict:true});
  await click('提交…');
  await enter('textarea','x');
  await click('确认提交');
  assert.match(await bar().textContent(), /没提交：改动变了或没确认/);
});

test('开 PR 默认草稿，确认时才传送标题、正文和令牌，取消不发请求', async () => {
  await drawer({status:CLEAN});
  await click('开 PR…');
  assert.deepEqual(await calls('openPr'), []);
  assert.match(await bar().textContent(), /把 feat\/x 推到 origin（普通推送，不强推），再开一个 PR？不会合并。/);
  assert.equal(await button('确认开 PR').isDisabled(), true);
  await enter('input[type=text]', '登录按钮');
  await enter('textarea', '改了颜色');
  assert.equal(await bar().locator('input[type=checkbox]').isChecked(), true);
  await click('确认开 PR');
  assert.deepEqual(await calls('openPr'), [{sessionKey, title:'登录按钮', body:'改了颜色', draft:true, confirm:CLEAN.prToken}]);
  assert.equal(await bar().locator('a').getAttribute('href'), 'https://example.test/pull/9');
  assert.equal(await bar().locator('a').getAttribute('rel'), 'noopener noreferrer');
  assert.match(await bar().textContent(), /已开草稿 PR：/);
  await drawer({status:CLEAN});
  await click('开 PR…');
  await enter('input[type=text]', 'x');
  await bar().locator('input[type=checkbox]').evaluate(el => el.click());
  await click('取消');
  assert.deepEqual(await calls('openPr'), []);
});

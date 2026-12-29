// Use the packaged registry and a page-local gateway. No host permission files are read or written.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {metrePage} from './helpers/metre-page.mjs';

const leak = /gateway|timeout|socket|unavailable|ECONN|Traceback|undefined|\[object|[{}]|\bat\s/i;

async function open(t) {
  return metrePage(t, () => !!window.Pinkie?.metreAllow && !!document.querySelector('.pk-metre-allow__item'), () => {
    document.body.innerHTML = '<div id="laolao-user-settings"><div class="pinkie-user-settings__scroll" style="max-height:100vh;overflow:auto"><footer class="pinkie-user-settings__footer"></footer></div></div>';
    const gw = window.fixture = {
      file: {version: 1, agents: {main: {security: 'deny'}, metre: {security: 'allowlist', ask: 'on-miss', allowlist: [{id: 'a', pattern: 'git'}]}}},
      rev: 1, writes: [], warnings: [],
      failures: [new Error('gateway timeout'), new Error('gateway socket unavailable'), new Error('exec approval not found'), {code: 'UNAVAILABLE'}, undefined, new TypeError('Cannot read properties of undefined')],
    };
    const warn = console.warn.bind(console);
    console.warn = (...args) => { gw.warnings.push(args.join(' ')); warn(...args); };
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === gw.fail) throw gw.failures[gw.index];
      if (method === 'exec.approvals.get') return {hash: 'h' + gw.rev, file: structuredClone(gw.file)};
      if (method !== 'exec.approvals.set') return {};
      gw.writes.push(structuredClone(params));
      if (gw.conflict) {
        gw.conflict = false;
        gw.file.agents.metre.ask = 'always';
        gw.file.agents.metre.allowlist.push({id: 'b', pattern: 'node'});
        gw.rev++;
      }
      if (params.baseHash !== 'h' + gw.rev) throw new Error('exec approvals changed since last load');
      gw.file = structuredClone(params.file);
      return {hash: 'h' + ++gw.rev, file: structuredClone(gw.file)};
    }};
  });
}

test('Metre keeps concurrent approval changes and asks again for a bare wildcard', async t => {
  const p = await open(t);
  const card = p.locator('.pk-metre-allow');
  assert.equal(await card.count(), 1);
  assert.equal(await p.locator('.pk-metre-allow ~ .pinkie-user-settings__footer').count(), 1);
  await card.getByLabel('从允许清单里移除 git').waitFor();
  const field = card.getByLabel('要允许的命令');
  const add = card.locator('.pk-metre-allow__add button');
  assert.ok(await add.isDisabled());
  await p.evaluate(() => window.fixture.conflict = true);
  await field.fill('GIT');
  await add.click();
  await p.waitForFunction(() => window.fixture.rev === 3);
  const {writes, file} = await p.evaluate(() => window.fixture);
  assert.deepEqual(writes.map(w => w.baseHash), ['h1', 'h2']);
  assert.deepEqual(file.agents.main, {security: 'deny'});
  assert.equal(file.agents.metre.ask, 'always');
  assert.equal(file.agents.metre.security, 'allowlist');
  assert.deepEqual(file.agents.metre.allowlist.map(e => e.pattern), ['git', 'node', 'GIT']);
  for (const value of ['*', 'git', '*']) {
    await field.fill(value);
    await add.click();
    assert.equal(await p.evaluate(() => window.fixture.writes.length), 2);
  }
  await add.click();
  await p.waitForFunction(() => window.fixture.rev === 4);
  assert.match(await card.textContent(), /全部命令/);
});

test('Metre translates failed reads and writes and logs the original gateway error', async t => {
  const p = await open(t);
  const status = p.locator('.pk-metre-allow__status');
  for (let index = 0; index < 6; index++) {
    await p.evaluate(async index => {
      Object.assign(window.fixture, {index, fail: 'exec.approvals.get'});
      await window.Pinkie.metreAllow.reload();
    }, index);
    assert.match(await status.textContent(), /^读不到审批设置：[㐀-鿿]/);
    assert.doesNotMatch(await status.textContent(), leak);
    await p.evaluate(async () => {
      window.fixture.fail = 'exec.approvals.set';
      await window.Pinkie.metreAllow.reload();
    });
    await p.locator('.pk-metre-allow__input').fill('pnpm');
    await p.locator('.pk-metre-allow__add button').click();
    assert.match(await status.textContent(), /^没存上：[㐀-鿿]/);
    assert.doesNotMatch(await status.textContent(), leak);
  }
  assert.match(await p.evaluate(() => window.fixture.warnings.join(' ')), /gateway socket unavailable/);
});

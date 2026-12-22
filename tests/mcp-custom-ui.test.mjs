// Exercise both settings cards from the bundled registry. All RPC stays in this page.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {metrePage} from './helpers/metre-page.mjs';

test('连接器和定时任务共用原生设置入口，自定义服务只提交所选配置', async t => {
  const p = await metrePage(t, () => !!window.__pinkieCapabilities, () => {
    document.body.innerHTML = '<div id="laolao-user-settings"><div class="pinkie-user-settings__scroll"><footer class="pinkie-user-settings__footer"></footer></div></div>';
    window.saves = [];
    window.operations = [];
    const server = {name: 'demo', command: 'demo', enabled: true};
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === 'pinkie.connectors.list') return {catalog: [], servers: [server]};
      if (method === 'pinkie.connectors.save') {
        window.saves.push(structuredClone(params));
        return {ok: true};
      }
      if (method === 'pinkie.connectors.probe') {
        window.operations.push([method, params]);
        return {servers: {demo: {tools: 3}}, diagnostics: []};
      }
      if (method === 'pinkie.connectors.toggle') {
        window.operations.push([method, params]);
        server.enabled = params.enabled;
        return {ok: true};
      }
      if (method === 'cron.list') return {jobs: []};
      return {};
    }};
  });
  await p.setViewportSize({width: 1280, height: 1500});
  p.setDefaultTimeout(5000);
  await p.evaluate(() => window.__pinkieCapabilities.mount(document.querySelector('#laolao-user-settings')));
  assert.equal(await p.locator('[data-pinkie-capabilities]').count(), 1);
  assert.equal(await p.locator('[data-pinkie-capabilities] ~ footer').count(), 1);
  const cron = p.getByRole('button', {name: /新的定时任务/});
  await cron.click();
  await p.locator('[data-pinkie-capabilities] .pk-cap__sheet:visible').waitFor();
  const panel = p.locator('#pinkie-connectors');
  const sheet = panel.locator('.pk-cap__sheet');
  const open = () => panel.locator('.pk-cap__grid [data-id="custom"]').click();
  const field = name => sheet.locator('.pk-cap__line').filter({
    has: p.locator('.pk-cap__line-label').getByText(name, {exact: true}),
  }).locator('input, textarea');
  const submit = () => sheet.getByRole('button', {name: '接入', exact: true}).click();
  const saves = () => p.evaluate(() => window.saves);
  await t.test('默认远程服务传地址和令牌', async () => {
    await open();
    assert.equal(await field('启动命令').count(), 0);
    await field('服务地址').fill('https://mcp.example.com/mcp');
    await field('访问令牌').fill('tok');
    await submit();
    const [{config}] = await saves();
    assert.equal(config.url, 'https://mcp.example.com/mcp');
    assert.equal(config.transport, 'streamable-http');
    assert.deepEqual(config.headers, {Authorization: 'Bearer tok'});
  });
  await t.test('空命令和非法名称显示中文且不保存，留空名称按命令起名', async () => {
    await open();
    await sheet.getByText('本地命令', {exact: true}).click();
    await submit();
    assert.match(await sheet.textContent(), /填一下启动命令/);
    await field('名称').fill('bad name!');
    await field('启动命令').fill('npx');
    await submit();
    assert.match(await sheet.textContent(), /名称请用/);
    assert.equal((await saves()).length, 1);
    await field('名称').fill('');
    await field('参数').fill('a b c');
    await field('环境变量').fill('A=1\nB=2');
    await submit();
    const {name, config} = (await saves())[1];
    assert.equal(name, 'npx');
    assert.equal(config.command, 'npx');
    assert.deepEqual(config.args, ['a', 'b', 'c']);
    assert.deepEqual(config.env, {A: '1', B: '2'});
    assert.equal(config.url, undefined);
  });
  await t.test('高级 JSON 优先于服务地址', async () => {
    await open();
    await field('服务地址').fill('https://ignored.example.com/mcp');
    await sheet.locator('summary').click();
    await sheet.locator('textarea[placeholder*="command"]').fill('{"command":"node","args":["x.js"]}');
    await submit();
    const {config} = (await saves())[2];
    assert.equal(config.command, 'node');
    assert.deepEqual(config.args, ['x.js']);
    assert.equal(config.url, undefined);
  });
  await t.test('测试连接和暂停使用产品网关的实际方法名和参数', async () => {
    await panel.getByRole('button', {name: '测试', exact: true}).click();
    assert.match(await panel.textContent(), /有 3 个功能/);
    await panel.getByLabel('暂停「demo」').click();
    await panel.getByLabel('启用「demo」').waitFor();
    assert.deepEqual(await p.evaluate(() => window.operations), [
      ['pinkie.connectors.probe', {name: 'demo'}],
      ['pinkie.connectors.toggle', {name: 'demo', enabled: false}],
    ]);
  });
});

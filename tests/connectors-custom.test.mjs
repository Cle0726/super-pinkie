import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {registerRichRuntime, connectorConfig} from '../services/mode-architecture/rich-runtime.mjs';

const CHINESE = /[一-龥]/;

function harness(initial = {}) {
  const methods = new Map();
  const state = structuredClone(initial);
  const api = {
    registerGatewayMethod: (name, fn) => methods.set(name, fn),
    registerTool() {}, on() {}, registerHttpRoute() {},
    runtime: {
      state: {resolveStateDir: () => os.tmpdir()},
      config: {
        current: () => state,
        async mutateConfigFile({mutate}) {
          const draft = structuredClone(state);
          mutate(draft);
          for (const key of Object.keys(state)) delete state[key];
          Object.assign(state, draft);
          return {};
        },
      },
    },
  };
  registerRichRuntime(api, {store: {}, stateDir: os.tmpdir(), connectorLaunchOptions: {platform: 'linux'}});
  const call = (name, params) => new Promise(resolve => methods.get(name)({params, respond: (ok, value, error) => resolve({ok, value, error})}));
  return {state, call};
}

test('a custom stdio server saves with command, args and env, shows in the list, then removes', async () => {
  const h = harness();
  const saved = await h.call('pinkie.connectors.save', {name: 'my-tools', config: {command: 'node', args: ['server.mjs', '--flag'], env: {API_TOKEN: 'abc123'}}});
  assert.equal(saved.ok, true, saved.error?.message);

  const stored = h.state.mcp.servers['my-tools'];
  assert.equal(stored.command, 'node');
  assert.deepEqual(stored.args, ['server.mjs', '--flag']);
  assert.deepEqual(stored.env, {API_TOKEN: 'abc123'});
  assert.equal(stored.enabled, true);

  const list = await h.call('pinkie.connectors.list', {});
  assert.equal(list.ok, true);
  const server = list.value.servers.find(item => item.name === 'my-tools');
  assert.ok(server, 'custom stdio server should appear in the list');
  assert.equal(server.transport, 'stdio');
  assert.equal(server.command, 'node');
  assert.equal(server.enabled, true);
  assert.equal(server.hasCredentials, true);

  const removed = await h.call('pinkie.connectors.remove', {name: 'my-tools'});
  assert.equal(removed.ok, true, removed.error?.message);
  const after = await h.call('pinkie.connectors.list', {});
  assert.equal(after.value.servers.some(item => item.name === 'my-tools'), false);
  assert.equal(h.state.mcp.servers['my-tools'], undefined);
});

test('a custom http server saves with url, transport and headers, shows in the list, then removes', async () => {
  const h = harness();
  const saved = await h.call('pinkie.connectors.save', {name: 'remote-tools', config: {url: 'https://mcp.example.com/v1/mcp', transport: 'sse', headers: {Authorization: 'Bearer test-token'}}});
  assert.equal(saved.ok, true, saved.error?.message);

  const stored = h.state.mcp.servers['remote-tools'];
  assert.equal(stored.url, 'https://mcp.example.com/v1/mcp');
  assert.equal(stored.transport, 'sse');
  assert.deepEqual(stored.headers, {Authorization: 'Bearer test-token'});

  const list = await h.call('pinkie.connectors.list', {});
  const server = list.value.servers.find(item => item.name === 'remote-tools');
  assert.ok(server, 'custom http server should appear in the list');
  assert.equal(server.transport, 'sse');
  assert.equal(server.url, 'https://mcp.example.com/v1/mcp');
  assert.equal(server.auth, 'token');
  assert.equal(server.hasCredentials, true);

  const removed = await h.call('pinkie.connectors.remove', {name: 'remote-tools'});
  assert.equal(removed.ok, true, removed.error?.message);
  assert.equal(h.state.mcp.servers['remote-tools'], undefined);
});

test('a streamable-http server defaults to streamable-http and localhost http is allowed', async () => {
  const h = harness();
  const saved = await h.call('pinkie.connectors.save', {name: 'local-tools', config: {url: 'http://127.0.0.1:8765/mcp'}});
  assert.equal(saved.ok, true, saved.error?.message);
  assert.equal(h.state.mcp.servers['local-tools'].transport, 'streamable-http');
  const list = await h.call('pinkie.connectors.list', {});
  assert.equal(list.value.servers.find(item => item.name === 'local-tools').transport, 'streamable-http');
});

test('an illegal connector name is rejected with a Chinese message', async () => {
  const h = harness();
  for (const name of ['', 'bad name', 'bad/name', 'a'.repeat(65)]) {
    const result = await h.call('pinkie.connectors.save', {name, config: {command: 'node'}});
    assert.equal(result.ok, false);
    assert.match(result.error.message, CHINESE);
    assert.match(result.error.message, /名称/);
  }
  assert.equal(h.state.mcp, undefined);
});

test('a url that is not http(s) is rejected with a Chinese message', async () => {
  const h = harness();
  for (const url of ['ftp://example.com/mcp', 'ws://example.com/mcp', 'file:///etc/passwd', 'not a url', 'example.com/mcp']) {
    const result = await h.call('pinkie.connectors.save', {name: 'bad-url', config: {url, command: undefined}});
    assert.equal(result.ok, false, `url ${JSON.stringify(url)} should be rejected`);
    assert.match(result.error.message, CHINESE);
    assert.match(result.error.message, /HTTP\/HTTPS/);
  }
  assert.equal(h.state.mcp, undefined);
});

test('an empty url with no command is rejected with a Chinese message', async () => {
  const h = harness();
  const result = await h.call('pinkie.connectors.save', {name: 'bad-url', config: {url: ''}});
  assert.equal(result.ok, false);
  assert.match(result.error.message, CHINESE);
  assert.equal(h.state.mcp, undefined);
});

test('connectorConfig rejects a non-http(s) url with a Chinese message', () => {
  assert.throws(() => connectorConfig({url: 'ftp://example.com/mcp'}), error => CHINESE.test(error.message) && /HTTP\/HTTPS/.test(error.message));
  assert.throws(() => connectorConfig({url: 'not a url'}), error => CHINESE.test(error.message) && /HTTP\/HTTPS/.test(error.message));
  assert.throws(() => connectorConfig({url: 'example.com/mcp'}), error => CHINESE.test(error.message) && /HTTP\/HTTPS/.test(error.message));
});

test('a save with neither url nor command is rejected with a Chinese message', async () => {
  const h = harness();
  const result = await h.call('pinkie.connectors.save', {name: 'empty', config: {}});
  assert.equal(result.ok, false);
  assert.match(result.error.message, CHINESE);
});

test('removing an unknown connector fails with a Chinese message', async () => {
  const h = harness();
  const result = await h.call('pinkie.connectors.remove', {name: 'missing'});
  assert.equal(result.ok, false);
  assert.match(result.error.message, CHINESE);
  assert.match(result.error.message, /没有找到/);
});

test('saving an existing name without replace fails with a Chinese message', async () => {
  const h = harness();
  assert.equal((await h.call('pinkie.connectors.save', {name: 'dup', config: {command: 'node'}})).ok, true);
  const again = await h.call('pinkie.connectors.save', {name: 'dup', config: {command: 'node'}});
  assert.equal(again.ok, false);
  assert.match(again.error.message, CHINESE);
  assert.match(again.error.message, /同名/);
});

test('non-sensitive query parameters are allowed, sensitive ones are rejected', () => {
  const ok = connectorConfig({url: 'https://mcp.example.com/mcp?experimental=1&mode=fast'});
  assert.equal(ok.url, 'https://mcp.example.com/mcp?experimental=1&mode=fast');
  const stored = connectorConfig({url: 'https://mcp.example.com/mcp?experimental=1'});
  assert.match(stored.url, /experimental=1/);
  for (const url of ['https://mcp.example.com/mcp?api_key=x', 'https://mcp.example.com/mcp?Token=xxx',
    'https://mcp.example.com/mcp?secret=abc', 'https://mcp.example.com/mcp?password=p',
    'https://mcp.example.com/mcp?sig=s', 'https://mcp.example.com/mcp?auth=a']) {
    assert.throws(() => connectorConfig({url}), error => CHINESE.test(error.message) && /密钥|查询参数/.test(error.message), url);
  }
});

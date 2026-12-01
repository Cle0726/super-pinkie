import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {detectMcpServers} from '../services/mode-architecture/mcp-detect.mjs';
import {connectorConfig} from '../services/mode-architecture/rich-runtime.mjs';

// 在临时目录里造一个假仓库，返回根目录；结束时由调用方删除。
function repo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-detect-'));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

function withRepo(files, fn) {
  const root = repo(files);
  try { return fn(root); } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

const byName = result => Object.fromEntries(result.servers.map(server => [server.name, server]));

test('detects a stdio server in .mcp.json (command + args + env)', () => {
  withRepo({
    '.mcp.json': {mcpServers: {files: {command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'], env: {TOKEN: 'x'}}}},
  }, root => {
    const result = detectMcpServers(root);
    const servers = byName(result);
    assert.deepEqual(Object.keys(servers), ['files']);
    assert.equal(servers.files.config.command, 'npx');
    assert.deepEqual(servers.files.config.args, ['-y', '@modelcontextprotocol/server-filesystem', '/tmp']);
    assert.deepEqual(servers.files.config.env, {TOKEN: 'x'});
    assert.deepEqual(result.warnings, []);
  });
});

test('detects an http server with transport and headers in .mcp.json', () => {
  withRepo({
    '.mcp.json': {mcpServers: {remote: {url: 'https://mcp.example.com/v1/mcp', type: 'sse', headers: {Authorization: 'Bearer t'}}}},
  }, root => {
    const result = detectMcpServers(root);
    const servers = byName(result);
    assert.equal(servers.remote.config.url, 'https://mcp.example.com/v1/mcp');
    assert.equal(servers.remote.config.transport, 'sse');
    assert.deepEqual(servers.remote.config.headers, {Authorization: 'Bearer t'});
  });
});

test('reads mcp.json, mcp_servers.json and package.json mcpServers', () => {
  withRepo({
    'mcp.json': {mcpServers: {a: {command: 'node', args: ['a.js']}}},
    'mcp_servers.json': {mcpServers: {b: {command: 'node', args: ['b.js']}}},
    'package.json': {name: 'demo', mcpServers: {c: {command: 'node', args: ['c.js']}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.deepEqual(Object.keys(byName(result)).sort(), ['a', 'b', 'c']);
    assert.deepEqual(result.warnings, []);
  });
});

test('reads the openclaw-style mcp.servers block in package.json', () => {
  withRepo({
    'package.json': {name: 'demo', mcp: {servers: {local: {command: 'node', args: ['s.js']}}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.equal(byName(result).local.config.command, 'node');
  });
});

test('finds config files in nested plugin directories and skips .git and node_modules', () => {
  withRepo({
    'plugins/one/.mcp.json': {mcpServers: {one: {command: 'node'}}},
    'plugins/two/.mcp.json': {mcpServers: {two: {command: 'node'}}},
    '.git/.mcp.json': {mcpServers: {ghost: {command: 'node'}}},
    'node_modules/dep/.mcp.json': {mcpServers: {dep: {command: 'node'}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.deepEqual(Object.keys(byName(result)).sort(), ['one', 'two']);
  });
});

test('every detected config is accepted by connectorConfig', () => {
  withRepo({
    '.mcp.json': {mcpServers: {
      stdio: {command: 'npx', args: ['-y', 'pkg'], env: {K: 'v'}},
      http: {url: 'https://mcp.example.com/mcp', headers: {Authorization: 'Bearer t'}},
      local: {url: 'http://127.0.0.1:8765/mcp'},
    }},
  }, root => {
    const result = detectMcpServers(root);
    assert.equal(result.servers.length, 3);
    for (const server of result.servers) {
      const config = connectorConfig(server.config);
      assert.equal(typeof config, 'object');
      assert.equal(config.enabled, true);
    }
  });
});

test('an invalid server name becomes a warning and is skipped', () => {
  withRepo({
    '.mcp.json': {mcpServers: {'bad name!': {command: 'node'}, good: {command: 'node'}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.deepEqual(Object.keys(byName(result)), ['good']);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /bad name!/);
    assert.match(result.warnings[0], /[一-龥]/);
  });
});

test('an entry with neither command nor url becomes a warning and is skipped', () => {
  withRepo({
    '.mcp.json': {mcpServers: {broken: {description: 'nothing here'}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.deepEqual(result.servers, []);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /broken/);
    assert.match(result.warnings[0], /[一-龥]/);
  });
});

test('malformed JSON becomes a warning instead of throwing', () => {
  withRepo({
    '.mcp.json': '{not json',
    'package.json': {mcpServers: {ok: {command: 'node'}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.deepEqual(Object.keys(byName(result)), ['ok']);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /\.mcp\.json/);
    assert.match(result.warnings[0], /[一-龥]/);
  });
});

test('a duplicate name across files is reported and the first one wins', () => {
  withRepo({
    'a/.mcp.json': {mcpServers: {same: {command: 'node', args: ['first.js']}}},
    'b/.mcp.json': {mcpServers: {same: {command: 'node', args: ['second.js']}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.equal(result.servers.length, 1);
    assert.deepEqual(byName(result).same.config.args, ['first.js']);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /same/);
    assert.match(result.warnings[0], /[一-龥]/);
  });
});

test('a missing directory returns an empty result with a Chinese warning', () => {
  const result = detectMcpServers(path.join(os.tmpdir(), 'mcp-detect-does-not-exist-' + process.pid));
  assert.deepEqual(result.servers, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /[一-龥]/);
});

test('a repo with no MCP config returns an empty result and no warnings', () => {
  withRepo({'README.md': '# nothing'}, root => {
    const result = detectMcpServers(root);
    assert.deepEqual(result.servers, []);
    assert.deepEqual(result.warnings, []);
  });
});

test('each server records the file it came from', () => {
  withRepo({
    'plugins/one/.mcp.json': {mcpServers: {one: {command: 'node'}}},
  }, root => {
    const result = detectMcpServers(root);
    assert.equal(result.servers[0].source, 'plugins/one/.mcp.json');
  });
});

test('mcp-config.json is recognized just like .mcp.json', () => {
  withRepo({'mcp-config.json': {mcpServers: {fromConfig: {url: 'https://mcp.example.com/mcp'}}}}, root => {
    const result = detectMcpServers(root);
    assert.equal(result.servers.length, 1);
    assert.equal(result.servers[0].name, 'fromConfig');
    assert.equal(result.servers[0].source, 'mcp-config.json');
    assert.deepEqual(result.warnings, []);
  });
});

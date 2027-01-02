import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EngineBridge, registerEngineBridge, summarizeProjection, summarizeProviders} from '../services/mode-architecture/engines-bridge.mjs';
import {buildEngineHandoffSystemNote, buildPinkieHandoffPrefix, cleanModelOptions, extractEngineHandoffMessages, extractReasoning, quotaDetails, summarizeContext, syncEngineThreadToPinkie, uploadAttachmentsToT3} from '../services/mode-architecture/engines-extras.mjs';
import {EngineUpdater, compareSemver, extractSemver, npmPrefixForBinary} from '../services/mode-architecture/engines-updater.mjs';
import {EngineService, T3_VERSION, registerEngines} from '../services/mode-architecture/engines.mjs';
import {EngineBrowserBridge, registerEngineBrowser} from '../services/mode-architecture/engines-browser.mjs';
import {visibleEngineUserText} from '../services/mode-architecture/engine-history.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync = promisify(execFile);

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pk-eng-extras-'));

test('extractReasoning reads Antigravity thought_level, Codex reasoningEffort, and Claude effort descriptors', () => {
  const agy = extractReasoning({
    slug: 'gemini-4-neon',
    capabilities: {
      optionDescriptors: [{
        id: 'thought_level', label: 'Thinking Level', type: 'select', role: 'reasoning', currentValue: 'high',
        options: [{id: 'low', label: 'Low'}, {id: 'medium', label: 'Medium'}, {id: 'high', label: 'High'}, {id: 'xhigh', label: 'Extra'}],
      }],
    },
  });
  assert.deepEqual(agy, {
    id: 'thought_level',
    label: 'Thinking Level',
    defaultValue: 'high',
    options: [{id: 'low', label: 'Low'}, {id: 'medium', label: 'Medium'}, {id: 'high', label: 'High'}, {id: 'xhigh', label: 'Extra'}],
  });

  const codex = extractReasoning({
    slug: 'gpt-6.2-astra',
    capabilities: {
      optionDescriptors: [{
        id: 'reasoningEffort', label: 'Reasoning', type: 'select', currentValue: 'low',
        options: [{id: 'low', label: 'Low', isDefault: true}, {id: 'high', label: 'High'}],
      }],
    },
  });
  assert.equal(codex.id, 'reasoningEffort');
  assert.equal(codex.defaultValue, 'low');
  assert.equal(extractReasoning({slug: 'plain'}), null);
});

test('summarizeProviders attaches reasoning options and detailed multi-account quotaWindows without leaking emails', () => {
  const rows = summarizeProviders([
    {
      instanceId: 'antigravity', driver: 'antigravity', enabled: true, installed: true, status: 'ready',
      auth: {status: 'authenticated', label: 'a@example.com'},
      usageLimits: {
        checkedAt: '2026-12-31T10:00:00.000Z',
        windows: [
          {id: 'gemini-weekly', label: 'Gemini · Weekly', usedPercent: 25, resetsAt: '2027-01-01T00:00:00.000Z'},
          {id: '3p-weekly', label: 'Claude & GPT (shared) · Weekly', usedPercent: 100, resetsAt: '2027-01-02T00:00:00.000Z'},
        ],
      },
      models: [{
        slug: 'gemini-4-neon', name: 'Gemini Neon', isDefault: true,
        capabilities: {optionDescriptors: [{id: 'thought_level', label: 'Thinking Level', type: 'select', role: 'reasoning', currentValue: 'high', options: [{id: 'low', label: 'Low'}, {id: 'xhigh', label: 'Extra'}]}]},
      }],
    },
  ]);
  const agy = rows.find(r => r.id === 'antigravity');
  assert.equal(agy.models[0].reasoning.id, 'thought_level');
  assert.equal(agy.quotaWindows.length, 2);
  assert.equal(agy.quotaWindows[0].remainingPercent, 75);
  assert.equal(agy.quotaWindows[1].remainingPercent, 0);
  assert.equal(agy.quotaCheckedAt, '2026-12-31T10:00:00.000Z');
  assert.equal(/example\.com/.test(JSON.stringify(agy)), false);
  assert.equal(quotaDetails(null), null);
});

test('summarizeProjection surfaces context window usage, modelOptions, and user message attachments', () => {
  const summary = summarizeProjection({
    thread: {
      id: 't1', title: 'Test', activeProviderThreadId: 'pt-1',
      modelSelection: {instanceId: 'antigravity', model: 'gemini-4-neon', options: {thought_level: 'xhigh'}},
    },
    providerThreads: [{id: 'pt-1', contextUsage: {usedTokens: 125418, maxTokens: 1048576}}],
    providerTurns: [{ordinal: 1, turnTokenUsage: {inputTokens: 125000, outputTokens: 418, reasoningTokens: 113, cachedInputTokens: 90000}}],
    runs: [{id: 'r1', ordinal: 1, status: 'completed'}],
    visibleTurnItems: [{
      position: 1,
      item: {id: 'u1', type: 'user_message', text: 'check this', attachments: [{id: 'a1', type: 'image', name: 'shot.png', mimeType: 'image/png', sizeBytes: 1234}]},
    }],
  });
  assert.deepEqual(summary.thread.modelOptions, {thought_level: 'xhigh'});
  assert.deepEqual(summary.context, {
    usedTokens: 125418, maxTokens: 1048576, percent: 12,
    inputTokens: 125000, outputTokens: 418, reasoningTokens: 113, cachedInputTokens: 90000,
  });
  assert.deepEqual(summary.items[0].attachments, [{id: 'a1', type: 'image', name: 'shot.png', mimeType: 'image/png', sizeBytes: 1234}]);
  assert.equal(summarizeContext({}), null);
});

test('uploadAttachmentsToT3 creates signed upload URLs and POSTs binary bytes', async () => {
  const calls = [];
  const fetches = [];
  const uploaded = await uploadAttachmentsToT3(
    [
      {name: '../dir/notes.txt', mimeType: 'text/plain', dataBase64: Buffer.from('hello').toString('base64')},
      {name: 'pic.png', dataUrl: 'data:image/png;base64,' + Buffer.from('pngbytes').toString('base64')},
    ],
    {
      baseUrl: 'http://127.0.0.1:3790',
      call: async (tag, payload) => {
        calls.push([tag, payload]);
        return {attachmentId: `att-${calls.length}`, relativeUrl: `/api/attachments/upload/tok-${calls.length}`};
      },
      fetchImpl: async (url, init) => {
        fetches.push({url, method: init.method, ct: init.headers['Content-Type'], size: init.body.length});
        return {ok: true, status: 204};
      },
    },
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[0][1].type, 'file');
  assert.equal(calls[0][1].name, 'notes.txt');
  assert.equal(calls[1][1].type, 'image');
  assert.equal(calls[1][1].mimeType, 'image/png');
  assert.equal(fetches[0].url, 'http://127.0.0.1:3790/api/attachments/upload/tok-1');
  assert.equal(fetches[0].method, 'POST');
  assert.equal(uploaded[0].id, 'att-1');
  assert.equal(uploaded[1].type, 'image');
});

test('choose persists modelOptions, sends thread.model-selection.set with options, and clears on model switch', async () => {
  const root = tmp();
  const dispatched = [];
  const service = {root, status: () => ({running: true, port: 3790, url: 'http://127.0.0.1:3790'}), touch: () => {}};
  const handlers = new Map();
  const bridge = registerEngineBridge({logger: null}, {
    service, stateRoot: root, ensureRunning: async () => {}, isEnabled: () => true,
    register: (_api, name, fn) => handlers.set(name, fn),
  });
  bridge.call = async (tag, payload) => {
    dispatched.push([tag, payload]);
    if (tag === 'orchestration.getThreadProjection') return {thread: {id: payload.threadId}, runs: [], turnItems: []};
    return {ok: true};
  };
  bridge.sessions.set('agent:metre:main', {engine: 'antigravity', model: 'gemini-4-neon', threadId: 't-1'});
  await handlers.get('pinkie.engines.choose')({sessionKey: 'agent:metre:main', modelOptions: {thought_level: 'xhigh'}});
  const setCall = dispatched.find(([tag, p]) => tag === 'orchestration.dispatchCommand' && p.type === 'thread.model-selection.set');
  assert.deepEqual(setCall[1].modelSelection, {instanceId: 'antigravity', model: 'gemini-4-neon', options: {thought_level: 'xhigh'}});
  assert.deepEqual(bridge.sessions.get('agent:metre:main').modelOptions, {thought_level: 'xhigh'});

  await handlers.get('pinkie.engines.choose')({sessionKey: 'agent:metre:main', model: 'claude-opus-5-5'});
  assert.equal(bridge.sessions.get('agent:metre:main').modelOptions, null);
  assert.deepEqual(cleanModelOptions({'bad key!': 'x', thought_level: 'low'}), {thought_level: 'low'});
});

test('EngineUpdater compares semver, resolves npm prefixes, and stages newer T3 versions safely', async () => {
  assert.equal(compareSemver('0.1.18', '0.1.11') > 0, true);
  assert.equal(compareSemver('0.1.18', '0.1.18'), 0);
  assert.equal(extractSemver('2.1.358 (Claude Code)'), '2.1.358');
  assert.equal(npmPrefixForBinary('/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js', {realpath: p => p}), '/opt/homebrew');

  const root = tmp();
  const saved = [];
  const installedVers = [];
  const service = new EngineService({
    root, version: T3_VERSION, platform: 'darwin', arch: 'arm64',
    proxy: async () => '',
    exec: async (file, args) => {
      if (file === 'curl') return {code: 0, stdout: JSON.stringify({tag_name: 'v0.1.19', prerelease: false}), stderr: ''};
      if (file === 'which') return {code: 1, stdout: '', stderr: ''};
      return {code: 0, stdout: '', stderr: ''};
    },
  });
  const updater = new EngineUpdater({
    service,
    savePrefs: patch => saved.push(patch),
    createService: ver => ({install: async () => { installedVers.push(ver); }}),
  });
  const res = await updater.run({force: true});
  assert.equal(res.t3.latest, '0.1.19');
  assert.equal(res.t3.status, 'updated');
  assert.deepEqual(installedVers, ['0.1.19']);
  assert.deepEqual(saved, [{preferredVersion: '0.1.19'}]);
  assert.equal(service.version, '0.1.19');
});
test('registerEngines re-registers all bridge and registry RPC methods on plugin reload', () => {
  const base = tmp();
  const prev = globalThis[Symbol.for('pinkie.engines.v1')];
  delete globalThis[Symbol.for('pinkie.engines.v1')];
  try {
    const api1 = new Map();
    const api2 = new Map();
    const reg = map => (_api, name, fn) => map.set(name, fn);
    registerEngines({logger: null}, {base, register: reg(api1)});
    // Simulate OpenClaw gateway plugin reload passing a fresh api registration target
    registerEngines({logger: null}, {base, register: reg(api2)});
    for (const method of [
      'pinkie.engines.status', 'pinkie.engines.enable', 'pinkie.engines.catalog',
      'pinkie.engines.session', 'pinkie.engines.choose', 'pinkie.engines.say',
      'pinkie.engines.thread', 'pinkie.engines.stop', 'pinkie.engines.diff',
      'pinkie.engines.turnOn', 'pinkie.engines.account', 'pinkie.engines.registry',
      'pinkie.engines.players', 'pinkie.engines.update',
    ]) {
      assert.equal(api1.has(method), true, `api1 missing ${method}`);
      assert.equal(api2.has(method), true, `api2 missing ${method} after reload`);
    }
  } finally {
    if (prev !== undefined) globalThis[Symbol.for('pinkie.engines.v1')] = prev;
    else delete globalThis[Symbol.for('pinkie.engines.v1')];
  }
});

test('EngineBrowserBridge lets external engines drive Pinkie app_browser via CLI, strips UI wrapper, and revokes on switch-back', async () => {
  const root = tmp();
  const service = {root, status: () => ({running: true, port: 3790, url: 'http://127.0.0.1:3790'}), touch: () => {}, stop: () => {}};
  const bridge = new EngineBridge({service, stateRoot: root});
  const browserCalls = [];
  const appBrowserTool = ctx => ({
    execute: async (_callId, params) => {
      browserCalls.push({sessionKey: ctx.sessionKey, params});
      return {details: {ok: true, tabId: 'tab-pinkie-1', url: params.url || '', via: 'pinkie-app-browser'}};
    },
  });
  const browserBridge = new EngineBrowserBridge({
    bridge, appBrowserTool, isEnabled: () => true, available: () => true,
  });
  try {
    bridge.sessions.set('agent:metre:main', {engine: 'codex', model: 'gpt-6.2-astra'});
    const decorated = await browserBridge.decorate('agent:metre:main', '帮我打开 example.com');
    assert.match(decorated, /【碧琪内置浏览器】/);
    assert.match(decorated, /engines-browser-cli\.mjs/);
    assert.equal(visibleEngineUserText(decorated), '帮我打开 example.com');

    // Bind thread as startLegacy + afterStart does
    bridge.sessions.set('agent:metre:main', {threadId: 'th-br-1'});
    await browserBridge.afterStart('agent:metre:main', 'th-br-1');

    // Extract URL & token from injected command and execute the real CLI script end-to-end
    const urlMatch = /--url (http:\/\/127\.0\.0\.1:\d+\/browser) --token (\S+)/.exec(decorated);
    assert.ok(urlMatch, 'command should include localhost URL and bearer token');
    const cliPath = path.resolve('services/mode-architecture/engines-browser-cli.mjs');
    const {stdout: out} = await execFileAsync(process.execPath, [cliPath, '--url', urlMatch[1], '--token', urlMatch[2], '{"action":"open","url":"https://example.com"}'], {encoding: 'utf8'});
    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.tabId, 'tab-pinkie-1');
    assert.equal(parsed.via, 'pinkie-app-browser');
    assert.deepEqual(browserCalls[0], {sessionKey: 'agent:metre:main', params: {action: 'open', url: 'https://example.com'}});

    // Switching back to native Metre revokes browser token
    bridge.sessions.set('agent:metre:main', {engine: 'metre'});
    await assert.rejects(browserBridge.call(urlMatch[2], {action: 'status'}), /令牌已失效/);
  } finally {
    browserBridge.close();
  }
});

test('bidirectional handoff syncs Antigravity turns into Pinkie transcript and carries new Pinkie turns back without duplicates', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const transcript = path.join(dir, 'learning-session.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({type: 'session', version: 3, id: 's-learn', timestamp: '2027-01-01T00:00:00.000Z', cwd: dir}) + '\n');

  // Lightweight in-test SessionManager implementing open/getLeafId/getBranch/appendMessage.
  let seq = 0;
  const FakeSessionManager = {
    open(file) {
      const readAll = () => fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
      return {
        getBranch() { return readAll().filter(row => row.type !== 'session'); },
        getLeafId() { const rows = readAll().filter(row => row.type !== 'session'); return rows.at(-1)?.id || ''; },
        appendMessage(message) {
          const rows = readAll().filter(row => row.type !== 'session');
          const id = `e-${++seq}`;
          const entry = {type: 'message', id, parentId: rows.at(-1)?.id || null, timestamp: new Date().toISOString(), message};
          fs.appendFileSync(file, JSON.stringify(entry) + '\n');
          return id;
        },
      };
    },
  };
  let patchedLabel = '';
  const sessionAccess = {
    async entry(key) { return {key, sessionId: 's-learn', label: '新会话 3', transcript}; },
    async sdk(name) {
      if (name === 'agent-sessions') return {SessionManager: FakeSessionManager};
      if (name === 'agent-harness-runtime') return {acquireSessionWriteLock: async () => ({release: async () => {}})};
      return null;
    },
    async rpc(method, params) {
      if (method === 'sessions.patch') patchedLabel = params.label || '';
      return {ok: true};
    },
  };

  // Fake bridge + gateway registration for agent:metre:dashboard:abc
  const sentToEngine = [];
  const summary = {
    thread: {id: 'th-ant-1', title: '技能大赛方案整理', engine: 'antigravity', model: 'gemini-4-neon'},
    status: 'done',
    changes: [{file: '学习中心.html', additions: 10, deletions: 2}],
    items: [
      {id: 'u1', kind: 'you', text: '【碧琪内置浏览器】\n规则\n【碧琪内置浏览器结束】\n\n帮我整理备赛提纲', at: 1000},
      {id: 'e1', kind: 'edit', file: '学习中心.html', additions: 10, deletions: 2, at: 1500},
      {id: 'a1', kind: 'reply', text: '已经把备赛提纲整理好了。', at: 2000},
    ],
  };
  const service = new EngineService({root: path.join(dir, 'engines')});
  service.status = () => ({installed: true, running: true, port: 3790, version: T3_VERSION, error: '', url: 'http://127.0.0.1:3790'});
  const handlers = new Map();
  const bridge = registerEngineBridge(
    {logger: {}},
    {
      service,
      register: (_a, name, fn) => handlers.set(name, fn),
      stateRoot: dir,
      ensureRunning: async () => {},
      isEnabled: () => true,
      sessionAccess,
    },
  );
  bridge.thread = async () => summary;
  bridge.configure = async () => summary;
  bridge.send = async ({text}) => { sentToEngine.push(text); return summary; };

  const key = 'agent:metre:dashboard:abc';
  bridge.sessions.set(key, {engine: 'antigravity', model: 'gemini-4-neon', threadId: 'th-ant-1', folder: dir});

  // 1) Switch back to Pinkie (engine: 'metre'): Antigravity turns sync into native .jsonl transcript.
  const switched = await handlers.get('pinkie.engines.choose')({sessionKey: key, engine: 'metre'});
  assert.equal(switched.pref.engine, 'metre');
  assert.equal(switched.handoff?.synced, 2);
  assert.equal(patchedLabel, '技能大赛方案整理');

  const lines = fs.readFileSync(transcript, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.length, 3); // header + user + assistant
  assert.equal(lines[1].message.role, 'user');
  assert.equal(lines[1].message.content[0].text, '帮我整理备赛提纲');
  assert.equal(lines[2].message.role, 'assistant');
  assert.match(lines[2].message.content[0].text, /已经把备赛提纲整理好了/);
  assert.match(lines[2].message.content[0].text, /学习中心\.html/);

  const sysNote = bridge.pinkieSystemNote(key);
  assert.match(sysNote, /Antigravity/);
  assert.match(sysNote, /学习中心\.html/);

  // 2) Calling choose({ engine: 'metre' }) again is idempotent (0 duplicates).
  const switchedAgain = await handlers.get('pinkie.engines.choose')({sessionKey: key, engine: 'metre'});
  assert.equal(switchedAgain.handoff?.synced, 0);
  assert.equal(fs.readFileSync(transcript, 'utf8').trim().split('\n').length, 3);

  // 3) User chats 1 new turn with native Pinkie, then switches back to Antigravity and sends a message.
  const sm = FakeSessionManager.open(transcript);
  sm.appendMessage({role: 'user', content: [{type: 'text', text: '碧琪，把第3页改成口语版'}], timestamp: 3000});
  sm.appendMessage({role: 'assistant', content: [{type: 'text', text: '好呀，我把第3页改成口语版了！'}], provider: 'official', model: 'deepseek', timestamp: 4000});

  await handlers.get('pinkie.engines.choose')({sessionKey: key, engine: 'antigravity', model: 'gemini-4-neon'});
  await handlers.get('pinkie.engines.say')({sessionKey: key, text: 'Antigravity 接着帮我把这页做成动画'});
  assert.equal(sentToEngine.length, 1);
  assert.match(sentToEngine[0], /【碧琪对话接力】/);
  assert.match(sentToEngine[0], /把第3页改成口语版/);
  assert.match(sentToEngine[0], /我把第3页改成口语版了/);
  // Must NOT re-echo the old Antigravity turn that was synced into Pinkie!
  assert.doesNotMatch(sentToEngine[0], /已经把备赛提纲整理好了/);
  assert.equal(visibleEngineUserText(sentToEngine[0]), 'Antigravity 接着帮我把这页做成动画');

  // 4) Next message to Antigravity does NOT re-send the already handed-off Pinkie turn.
  await handlers.get('pinkie.engines.say')({sessionKey: key, text: '再加个过渡效果'});
  assert.equal(sentToEngine.length, 2);
  assert.doesNotMatch(sentToEngine[1], /【碧琪对话接力】/);

  // 5) Direct helper check for extractEngineHandoffMessages + buildEngineHandoffSystemNote.
  assert.equal(extractEngineHandoffMessages(summary, {syncedIds: ['u1', 'e1', 'a1']}).messages.length, 0);
  assert.equal(buildEngineHandoffSystemNote({engine: 'antigravity'}), '');
  assert.equal((await buildPinkieHandoffPrefix({sessionKey: key, sessionAccess: null})).count, 0);
  assert.equal((await syncEngineThreadToPinkie({sessionKey: key, summary: {items: []}})).synced, 0);
});

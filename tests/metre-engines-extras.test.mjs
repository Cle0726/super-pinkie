import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EngineBridge, registerEngineBridge, summarizeProjection, summarizeProviders} from '../services/mode-architecture/engines-bridge.mjs';
import {cleanModelOptions, extractReasoning, quotaDetails, summarizeContext, uploadAttachmentsToT3} from '../services/mode-architecture/engines-extras.mjs';
import {EngineUpdater, compareSemver, extractSemver, npmPrefixForBinary} from '../services/mode-architecture/engines-updater.mjs';
import {EngineService, T3_VERSION} from '../services/mode-architecture/engines.mjs';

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

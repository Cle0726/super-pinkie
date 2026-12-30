import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createModelSetup, registerModelSetup} from '../services/mode-architecture/model-setup.mjs';
import {createModelSynchronizer} from '../services/mode-architecture/model-sync.mjs';

const ref = {providerId: 'official', modelId: 'vendor/newchat'};
function fixture(t) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'context-model-limit-'));
  t.after(() => fs.rmSync(stateDir, {recursive: true, force: true}));
  const model = {id: ref.modelId, name: '新月', contextWindow: 1_000_000, contextTokens: 1_000_000, maxTokens: 262144};
  const providers = Object.fromEntries(['official', 'other'].map(id => [id, {
    apiKey: 'secret-not-for-ui', baseUrl: 'https://example.invalid/v1',
    models: [{...model}, {id: 'small', contextWindow: 128000, contextTokens: 128000}],
  }]));
  let cfg = {models: {providers}};
  const config = {current: () => cfg, async mutateConfigFile({mutate}) {
    const next = structuredClone(cfg);
    await mutate(next);
    cfg = next;
    return {nextConfig: next};
  }};
  const api = {runtime: {config, state: {resolveStateDir: () => stateDir}}};
  const make = () => createModelSetup({config, stateDir});
  const setup = make();
  const save = limit => setup.setContextLimit({...ref, limit});
  const sync = window => createModelSynchronizer(api, {fetchImpl: async () => Response.json({
    data: [{id: ref.modelId, context_window: window}, {id: ref.modelId + '-high'}],
  })}).catalog({providerId: ref.providerId});
  return {config, api, setup, make, save, sync, models: () => cfg.models.providers.official.models};
}

test('quick cap follows exactly one configured provider/model and Auto restores the declaration', async t => {
  const h = fixture(t);
  const other = structuredClone(h.config.current().models.providers.other);
  const info = h.setup.getContextLimit(ref);
  assert.deepEqual(info.options, [300000, 500000, 800000, 1000000]);
  assert.equal(info.limit, 0);
  assert.doesNotMatch(JSON.stringify(info), /secret-not-for-ui|example\.invalid/);
  for (const n of [300000, 500000, 800000, 1000000, 300000, 0]) {
    const saved = await h.save(n);
    assert.equal(saved.limit, n);
    assert.equal(h.make().getContextLimit(ref).limit, n);
    assert.equal(h.models()[0].contextTokens, n || 1000000);
    assert.equal(h.models()[0].contextWindow, 1000000);
    assert.equal(h.models()[1].contextTokens, 128000);
    assert.deepEqual(h.config.current().models.providers.other, other);
  }
});

test('only safe choices are accepted; no implicit model lookup or client-supplied ceilings', async t => {
  const h = fixture(t);
  const small = {...ref, modelId: 'small'};
  const info = h.setup.getContextLimit(small);
  assert.ok(info.options.length && info.options.every(n => n <= 128000));
  await assert.rejects(h.setup.setContextLimit({...small, limit: 300000, max: 1000000}));
  await assert.rejects(h.setup.setContextLimit({modelId: ref.modelId, limit: 300000}));
  for (const limit of [undefined, null, '300000', -1, 200000, 333333, 1000001]) await assert.rejects(h.save(limit));
  h.config.current().agents = {defaults: {contextTokens: 700000}};
  assert.deepEqual(h.setup.getContextLimit(ref).options, [300000, 500000]);
  await assert.rejects(h.save(800000));
  assert.equal(h.models()[0].contextTokens, 1000000);
  const methods = {};
  registerModelSetup({...h.api, registerGatewayMethod(name, fn, options) { methods[name] = options.scope; }});
  assert.equal(methods['pinkie.modelSetup.getContextLimit'], 'operator.read');
  assert.equal(methods['pinkie.modelSetup.setContextLimit'], 'operator.admin');
});

test('later sync and sign-in retain a cap, never copy it to a new sibling, and obey a tighter upstream window', async t => {
  const h = fixture(t);
  await h.save(500000);
  await h.sync(1000000);
  assert.equal(h.models()[0].contextTokens, 500000);
  assert.equal(h.models().some(model => model.id === 'small'), false, 'an unlisted official model is revoked');
  assert.equal(h.models().find(model => model.id === ref.modelId + '-high').contextTokens, 1000000);
  await h.setup.save({preset: 'official', providerId: 'official', models: [{id: ref.modelId, meta: {contextWindow: 1000000}}]});
  assert.equal(h.models()[0].contextTokens, 500000);
  await h.sync(400000);
  assert.equal(h.models()[0].contextTokens, 400000);
  assert.equal(h.models()[0].contextWindow, 400000);
  await h.sync(960000);
  assert.equal(h.models()[0].contextTokens, 500000);
  await h.save(0);
  assert.equal(h.models()[0].contextTokens, 960000);
  await h.sync(1000000);
  assert.equal(h.models()[0].contextTokens, 1000000);
});

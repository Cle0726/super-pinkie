import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {chatModelIds, createModelSynchronizer, newModelEntries, recognizedModelId, registerModelSync} from '../services/mode-architecture/model-sync.mjs';
import {repairModelName} from '../services/mode-architecture/model-setup.mjs';

test('only chat IDs enter the model catalog, with duplicates removed', () => {
  assert.deepEqual(chatModelIds({data: [
    {id: 'gemini-3.1-pro-high'}, {id: 'gemini-3.1-pro-high'},
    {id: 'grok-imagine-video'}, {id: 'gpt-image-2'}, {id: 'veo-3.1-generate-preview'},
    {id: 'bad//id'}, {id: 'gemini-2.5-flash-lite'},
  ]}), ['gemini-3.1-pro-high', 'gemini-2.5-flash-lite']);
});

test('new effort endpoint inherits known sibling capabilities without modifying it', () => {
  const current = [{id: 'gemini-3.1-pro-low', name: 'Gemini Pro', reasoning: true,
    input: ['text', 'image'], contextWindow: 1000000, compat: {supportedReasoningEfforts: ['low', 'high']}}];
  const [added] = newModelEntries(current, ['gemini-3.1-pro-low', 'gemini-3.1-pro-high']);
  assert.equal(added.id, 'gemini-3.1-pro-high');
  assert.deepEqual(added.input, ['text', 'image']);
  added.input.pop();
  assert.deepEqual(current[0].input, ['text', 'image']);
});

test('new models always enable reasoning transport; verified providers add exact capabilities', () => {
  const [unknown] = newModelEntries([], ['gpt-6-sol']);
  assert.equal(unknown.name, 'GPT-6 Sol');
  assert.equal(unknown.reasoning, true);
  assert.equal(unknown.compat, undefined);
  const [verified] = newModelEntries([], ['gpt-6-sol'], {verifiedGpt6: true});
  assert.equal(verified.reasoning, true);
  assert.deepEqual(verified.input, ['text', 'image']);
  assert.deepEqual(verified.compat.supportedReasoningEfforts, ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('sync adds upstream models once, preserves configured entries, and does not expose the key', async () => {
  const original = {id: 'gemini-2.5-flash', name: 'Custom name', contextWindow: 1000000,
    input: ['text', 'image'], reasoning: true, compat: {supportedReasoningEfforts: ['low', 'high']}};
  const config = {models: {providers: {mm: {baseUrl: 'http://127.0.0.1:1467/v1', apiKey: 'test-secret', models: [original]}}}};
  let writes = 0;
  let requested;
  const api = {runtime: {config: {
    current: () => config,
    async mutateConfigFile({base, afterWrite, mutate}) {
      assert.equal(base, 'source');
      assert.deepEqual(afterWrite, {mode: 'auto'});
      writes++;
      mutate(config);
      return {result: undefined};
    },
  }}};
  const fetchImpl = async (url, options) => {
    requested = {url: String(url), auth: options.headers.Authorization};
    return new Response(JSON.stringify({data: [
      {id: 'gemini-2.5-flash'}, {id: 'gemini-2.5-flash-thinking'},
      {id: 'gemini-2.5-flash-lite'}, {id: 'gpt-image-2'}, {id: 'workbuddy/glm-5.3'},
    ]}), {status: 200});
  };
  const sync = createModelSynchronizer(api, {fetchImpl});
  assert.equal((await sync.sync()).added, 3);
  assert.equal(requested.url, 'http://127.0.0.1:1467/v1/models');
  assert.equal(requested.auth, 'Bearer test-secret');
  assert.equal(writes, 1);
  assert.equal(config.models.providers.mm.models[0], original);
  assert.deepEqual(config.models.providers.mm.models.map((model) => model.id), [
    'gemini-2.5-flash', 'gemini-2.5-flash-thinking', 'gemini-2.5-flash-lite', 'workbuddy/glm-5.3',
  ]);
  for (const model of config.models.providers.mm.models.slice(1)) assert.equal(model.compat.supportsPromptCacheKey, true);
  assert.equal((await sync.sync({force: true})).added, 0);
  assert.equal(writes, 1);
});

test('mm discovery retains explicit false inherited from a sibling', async () => {
  const config = {models: {providers: {mm: {baseUrl: 'http://127.0.0.1:1466/v1', apiKey: 'fixture', models: [
    {id: 'gemini-3.1-pro-low', compat: {supportsPromptCacheKey: false, supportsStore: false}},
  ]}}}};
  const api = {runtime: {config: {current: () => config, async mutateConfigFile({mutate}) { mutate(config); }}}};
  const fetchImpl = async () => new Response(JSON.stringify({data: [{id: 'gemini-3.1-pro-high'}]}));
  await createModelSynchronizer(api, {fetchImpl}).sync();
  assert.deepEqual(config.models.providers.mm.models[1].compat, {supportsPromptCacheKey: false, supportsStore: false});
});

test('prompt cache migration does not prevent WorkBuddy reasoning recovery', async () => {
  const model = {id: 'workbuddy/hy4flash', name: 'HY4FLASH', reasoning: false,
    input: ['text'], compat: {supportsPromptCacheKey: false}};
  const config = {models: {providers: {mm: {baseUrl: 'http://127.0.0.1:1466/v1', apiKey: 'fixture', models: [model]}}}};
  const api = {runtime: {config: {current: () => config, async mutateConfigFile({mutate}) { mutate(config); }}}};
  const fetchImpl = async () => new Response(JSON.stringify({data: [{id: model.id}]}));
  await createModelSynchronizer(api, {fetchImpl}).sync();
  assert.equal(model.reasoning, true);
  assert.deepEqual(model.compat, {supportsPromptCacheKey: false, supportsReasoningEffort: true, supportedReasoningEfforts: ['high']});
});

test('the gateway automatically refreshes /models after startup and adds image input immediately on loopback', async (t) => {
  let rows = [{id: 'workbuddy/hy4flash'}];
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push([req.method, req.url, req.headers.authorization]);
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({data: rows}));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {server.close(resolve); server.closeAllConnections();}));
  const provider = {baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'catalog-fixture', models: []};
  const cfg = {models: {providers: {mm: provider}}};
  const warnings = [];
  let service;
  t.mock.timers.enable({apis: ['setInterval', 'Date'], now: 10_000});
  registerModelSync({registerService(value) {service = value;}, registerGatewayMethod() {}, runtime: {config: {
    current: () => cfg, async mutateConfigFile({mutate}) {mutate(cfg);},
  }}});
  service.start({logger: {warn: message => warnings.push(message)}});
  t.after(() => service.stop());
  async function untilSize(size) {
    for (let i = 0; i < 300 && provider.models.length < size; i++) await delay(10);
    assert.equal(provider.models.length, size, warnings.join('\n'));
  }
  await untilSize(1);
  assert.deepEqual(provider.models[0].input, ['text', 'image']);
  rows = [...rows, {id: 'qwen3-coder-next'}, {id: 'gpt-image-2'}, {id: 'unrecognised-route'}];
  t.mock.timers.tick(5 * 60_000);
  await untilSize(2);
  assert.deepEqual(provider.models.map(({id, input}) => [id, input]), [
    ['workbuddy/hy4flash', ['text', 'image']], ['qwen3-coder-next', ['text', 'image']],
  ]);
  assert.deepEqual(requests, Array(2).fill(['GET', '/v1/models', 'Bearer catalog-fixture']));
  assert.deepEqual(warnings, []);
});

test('new models default to image input across all providers while honoring saved vision=false overrides', async (t) => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-new-vision-'));
  t.after(() => fs.rmSync(state, {recursive: true, force: true}));
  fs.writeFileSync(path.join(state, 'pinkie-model-setup.json'), JSON.stringify({capabilities: {
    'clekk/gpt-6-sol': {vision: false}, 'local/gemini-2.5-flash-high': {vision: false}, 'official/qwen3-32b': {vision: false},
  }}));
  const sibling = {id: 'gemini-2.5-flash', name: 'Saved Gemini', reasoning: true, input: ['text', 'image']};
  const providers = {
    local: {baseUrl: 'http://[::1]:1467/v1', apiKey: 'fixture', models: [sibling]},
    clekk: {baseUrl: 'http://localhost:1467/v1', apiKey: 'fixture', models: []},
    direct: {baseUrl: 'https://provider.invalid/v1', apiKey: 'fixture', models: []},
    official: {baseUrl: 'https://api.cle0726.cv/v1', apiKey: 'fixture', models: [
      {id: 'spark-x2.6', name: 'spark-x2.6', reasoning: true, input: ['text'], contextWindow: 128000, contextTokens: 128000},
      {id: 'qwen3-32b', name: 'qwen3-32b', reasoning: true, input: ['text'], contextWindow: 20000, contextTokens: 20000},
    ]},
  };
  const cfg = {models: {providers}};
  const sync = createModelSynchronizer({runtime: {state: {resolveStateDir: () => state}, config: {
    current: () => cfg, async mutateConfigFile({mutate}) {mutate(cfg);},
  }}}, {fetchImpl: async () => new Response(JSON.stringify({data: [
    {id: 'gpt-6-sol'}, {id: 'gemini-2.5-flash-high'}, {id: 'workbuddy/hy4flash'}, {id: 'gpt-4o-search-preview'},
    {id: 'spark-x2.6'}, {id: 'qwen3-32b'}, {id: 'subq-savant-1.5'}, {id: 'auto-lite'},
  ]}))});
  await sync.sync();
  const input = (provider, id) => providers[provider].models.find(model => model.id === id).input;
  assert.deepEqual(input('local', 'workbuddy/hy4flash'), ['text', 'image']);
  assert.deepEqual(input('local', 'gemini-2.5-flash-high'), ['text']);
  assert.deepEqual(input('clekk', 'gpt-6-sol'), ['text']);
  assert.deepEqual(input('direct', 'workbuddy/hy4flash'), ['text', 'image']);
  assert.deepEqual(input('official', 'spark-x2.6'), ['text', 'image']);
  assert.deepEqual(input('official', 'qwen3-32b'), ['text']);
  assert.deepEqual(input('official', 'subq-savant-1.5'), ['text', 'image']);
  assert.deepEqual(input('official', 'auto-lite'), ['text', 'image']);
  assert.deepEqual(sibling.input, ['text', 'image']);
  assert.equal((await sync.sync({force: true})).added, 0);
});

test('failed upstream fetch never mutates local models', async () => {
  const config = {models: {providers: {mm: {baseUrl: 'http://127.0.0.1:1467/v1', apiKey: 'secret', models: []}}}};
  let writes = 0;
  const sync = createModelSynchronizer({runtime: {config: {
    current: () => config,
    mutateConfigFile: () => { writes++; },
  }}}, {fetchImpl: async () => new Response('no', {status: 503})});
  await assert.rejects(sync.sync(), /503/);
  assert.equal(writes, 0);
});

test('sync also follows the configured clekk catalog without inventing GPT-6 entries', async () => {
  const config = {models: {providers: {
    mm: {baseUrl: 'http://127.0.0.1:1467/v1', apiKey: 'mm-secret', models: []},
    clekk: {baseUrl: 'http://127.0.0.1:54395/v1', apiKey: 'clekk-secret', models: [
      {id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol', input: ['text'], contextWindow: 128000},
    ]},
  }}};
  const api = {runtime: {config: {
    current: () => config,
    async mutateConfigFile({mutate}) { mutate(config); },
  }}};
  const fetchImpl = async (url) => new Response(JSON.stringify({data: String(url).includes('54395')
    ? [{id: 'gpt-5.6-sol'}, {id: 'gpt-5.6-luna'}, {id: 'gpt-image-2'}]
    : [{id: 'gemini-3.8-flash-tiered'}]}), {status: 200});
  const result = await createModelSynchronizer(api, {fetchImpl}).sync();
  assert.equal(result.providers.clekk.added, 1);
  assert.equal(result.providers.mm.added, 1);
  assert.deepEqual(config.models.providers.clekk.models.map((model) => model.id),
    ['gpt-5.6-sol', 'gpt-5.6-luna']);
  assert.equal(config.models.providers.clekk.models.some((model) => model.id.startsWith('gpt-6')), false);
});

test('sync upgrades only its old clekk GPT-6 placeholders, preserving custom and other-provider entries', async () => {
  const placeholder = (id) => ({id, name: `GPT 6 ${id.split('-').at(-1)[0].toUpperCase()}${id.split('-').at(-1).slice(1)}`,
    reasoning: false, input: ['text'], contextWindow: 128000, contextTokens: 128000});
  const custom = {...placeholder('gpt-6-luna'), name: 'My Luna'};
  const config = {models: {providers: {
    mm: {baseUrl: 'http://127.0.0.1:1467/v1', apiKey: 'mm-secret', models: [placeholder('gpt-6-sol')]},
    clekk: {baseUrl: 'http://127.0.0.1:54395/v1', apiKey: 'clekk-secret',
      models: [placeholder('gpt-6-sol'), custom]},
  }}};
  let writes = 0;
  const api = {runtime: {config: {
    current: () => config,
    async mutateConfigFile({mutate}) { writes++; mutate(config); },
  }}};
  const fetchImpl = async () => new Response(JSON.stringify({data: [
    {id: 'gpt-6-sol'}, {id: 'gpt-6-luna'},
  ]}), {status: 200});
  const result = await createModelSynchronizer(api, {fetchImpl}).sync();
  assert.equal(result.added, 1);
  assert.equal(result.upgraded, 1);
  assert.equal(writes, 1);
  assert.equal(config.models.providers.mm.models[0].reasoning, false);
  assert.equal(config.models.providers.clekk.models[0].name, 'GPT-6 Sol');
  assert.equal(config.models.providers.clekk.models[0].reasoning, true);
  assert.deepEqual(config.models.providers.clekk.models[0].input, ['text', 'image']);
  assert.deepEqual(config.models.providers.clekk.models[0].compat.supportedReasoningEfforts,
    ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(config.models.providers.clekk.models[1].name, 'My Luna');
  assert.equal(config.models.providers.clekk.models[1].reasoning, false);
});

test('sync adds image input only to its exact prior clekk GPT-6 entries', async () => {
  const current = (id) => ({id, name: id === 'gpt-6-sol' ? 'GPT-6 Sol' : 'My Astra',
    reasoning: true, input: ['text'], contextWindow: 128000, contextTokens: 128000,
    compat: {supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh']}});
  const config = {models: {providers: {
    clekk: {baseUrl: 'http://127.0.0.1:54395/v1', apiKey: 'secret',
      models: [current('gpt-6-sol'), current('gpt-6-astra')]},
  }}};
  let writes = 0;
  const sync = createModelSynchronizer({runtime: {config: {
    current: () => config,
    async mutateConfigFile({mutate}) { writes++; mutate(config); },
  }}}, {fetchImpl: async () => new Response(JSON.stringify({data: [
    {id: 'gpt-6-sol'}, {id: 'gpt-6-astra'},
  ]}), {status: 200})});
  const result = await sync.sync();
  assert.equal(result.upgraded, 1);
  assert.equal(writes, 1);
  assert.deepEqual(config.models.providers.clekk.models[0].input, ['text', 'image']);
  assert.deepEqual(config.models.providers.clekk.models[1].input, ['text']);
  assert.equal((await sync.sync({force: true})).upgraded, 0);
  assert.equal(writes, 1);
});

test('one unavailable provider does not block a healthy provider catalog', async () => {
  const config = {models: {providers: {
    mm: {baseUrl: 'http://127.0.0.1:1467/v1', apiKey: 'mm-secret', models: []},
    clekk: {baseUrl: 'http://127.0.0.1:54395/v1', apiKey: 'clekk-secret', models: []},
  }}};
  const sync = createModelSynchronizer({runtime: {config: {
    current: () => config,
    async mutateConfigFile({mutate}) { mutate(config); },
  }}}, {fetchImpl: async (url) => String(url).includes('1467')
    ? new Response('unavailable', {status: 503})
    : new Response(JSON.stringify({data: [{id: 'gpt-5.6-sol'}]}), {status: 200})});
  const result = await sync.sync();
  assert.equal(result.failed, 1);
  assert.equal(result.providers.clekk.added, 1);
  assert.deepEqual(config.models.providers.clekk.models.map((model) => model.id), ['gpt-5.6-sol']);
});

test('sync refuses an unencrypted non-local endpoint before sending credentials', async () => {
  let fetched = false;
  const sync = createModelSynchronizer({runtime: {config: {
    current: () => ({models: {providers: {mm: {baseUrl: 'http://example.com/v1', apiKey: 'secret', models: []}}}}),
  }}}, {fetchImpl: async () => { fetched = true; throw new Error('must not fetch'); }});
  await assert.rejects(sync.sync(), /不安全/);
  assert.equal(fetched, false);
});


test('namespaced upstream IDs keep their full routing path and reject malformed IDs and media', () => {
  assert.deepEqual(chatModelIds({data: [
    {id: 'workbuddy/glm-5.3'}, {id: 'workbuddy/glm-5.3'}, {id: 'workbuddy/hy3-x'},
    {id: '../glm-5.3'}, {id: 'workbuddy/../glm-5.3'}, {id: '/workbuddy/glm-5.3'},
    {id: 'workbuddy//glm-5.3'}, {id: 'workbuddy/glm-5.3/'}, {id: 'workbuddy/gpt-image-2'},
    {id: 'workbuddy/image'}, {id: 'x'.repeat(129)},
  ]}), ['workbuddy/glm-5.3', 'workbuddy/hy3-x']);
  const [entry] = newModelEntries([], ['workbuddy/glm-5.3']);
  assert.equal(entry.id, 'workbuddy/glm-5.3');
  assert.equal(entry.name, 'GLM 5.3');
  assert.equal(newModelEntries([], ['workbuddy/deepseek-v4-pro'])[0].name, 'DeepSeek V4 Pro · WB');
  assert.equal(entry.reasoning, true, 'new IDs default to reasoning passthrough');
});

test('explicit upstream windows initialize new models and ignore output-only metadata', async () => {
  const config = {models:{providers:{mm:{baseUrl:'http://127.0.0.1:1467/v1',apiKey:'secret',models:[]}}}};
  const payload = {data:[{id:'workbuddy/deepseek-v4.1-flash',context_window:1000000,max_output_tokens:128000},
    {id:'workbuddy/glm-5.3',context_length:1000000},
    {id:'workbuddy/kimi-k2.7',contextWindow:256000},
    {id:'workbuddy/hy3',maxInputTokens:192000,maxOutputTokens:64000}]};
  const sync = createModelSynchronizer({runtime:{config:{current:()=>config,
    async mutateConfigFile({mutate}){mutate(config);}}}},
    {fetchImpl:async()=>new Response(JSON.stringify(payload))});
  const result = await sync.sync();
  assert.equal(result.added,4);
  assert.deepEqual(config.models.providers.mm.models.map(m=>[m.contextWindow,m.contextTokens]),
    [[1000000,1000000],[1000000,1000000],[256000,256000],[128000,128000]]);
  assert.equal(config.models.providers.mm.models[0].maxTokens,undefined,'output budget is not silently changed');
});

test('sync refreshes existing windows by exact provider and namespace and is idempotent', async () => {
  const entry = {id:'workbuddy/deepseek-v4.1-flash',name:'DeepSeek custom · WB',contextWindow:128000,
    contextTokens:128000,reasoning:true,input:['text','image'],maxTokens:32768,compat:{custom:true}};
  const config = {agents:{defaults:{contextTokens:1000000}},models:{providers:{
    mm:{baseUrl:'http://127.0.0.1:1467/v1',apiKey:'secret',models:[structuredClone(entry),
      {...entry,id:'deepseek-v4.1-flash'}]},
    clekk:{baseUrl:'http://127.0.0.1:54395/v1',apiKey:'other',models:[structuredClone(entry)]}}}};
  const before=structuredClone(config);let writes=0;
  const sync=createModelSynchronizer({runtime:{config:{current:()=>config,
    async mutateConfigFile({mutate}){writes++;mutate(config);}}}},
    {fetchImpl:async url=>new Response(JSON.stringify({data:[{id:entry.id,
      ...(String(url).includes('1467')?{context_window:1000000}: {})}]}))});
  const result=await sync.sync();
  assert.equal(result.contextUpdated,1);
  assert.equal(result.providers.mm.contextUpdated,1);
  assert.deepEqual(config.models.providers.mm.models[0],{...entry,contextWindow:1000000,contextTokens:1000000});
  assert.deepEqual(config.models.providers.mm.models[1],before.models.providers.mm.models[1]);
  assert.deepEqual(config.models.providers.clekk,before.models.providers.clekk);
  assert.deepEqual(config.agents,before.agents);
  assert.equal((await sync.sync({force:true})).contextUpdated,0);
  assert.equal(writes,1);
});

test('invalid windows are ignored and conflicting declarations choose the smaller limit', async () => {
  const models=['missing','zero','negative','fraction','huge','string','conflict','duplicate'].map(id=>
    ({id,contextWindow:128000,contextTokens:128000}));
  const config={models:{providers:{mm:{baseUrl:'http://localhost:1467/v1',apiKey:'secret',models}}}};
  const rows=[{id:'missing',max_output_tokens:1000000},{id:'zero',context_window:0},
    {id:'negative',context_window:-1},{id:'fraction',context_window:1.5},
    {id:'huge',context_window:1e15},{id:'string',context_window:'1000000'},
    {id:'conflict',context_window:1000000,context_length:256000},
    {id:'duplicate',context_window:1000000},{id:'duplicate',context_window:192000},
    {id:'gpt-image-2',context_window:1000000}];
  const sync=createModelSynchronizer({runtime:{config:{current:()=>config,
    async mutateConfigFile({mutate}){mutate(config);}}}},
    {fetchImpl:async()=>new Response(JSON.stringify({data:rows}))});
  const result=await sync.sync();assert.equal(result.contextUpdated,2);
  assert.deepEqual(models.map(m=>m.contextWindow),[128000,128000,128000,128000,128000,128000,256000,192000]);
  assert.equal(result.added,0);
});

test('context sync respects a concurrent config edit while updating unaffected models', async () => {
  const models=[{id:'a',contextWindow:128000,contextTokens:128000},{id:'b',contextWindow:128000,contextTokens:128000}];
  const config={models:{providers:{mm:{baseUrl:'http://localhost:1467/v1',apiKey:'secret',models}}}};
  const sync=createModelSynchronizer({runtime:{config:{current:()=>config,
    async mutateConfigFile({mutate}){models[0].contextTokens=64000;mutate(config);}}}},
    {fetchImpl:async()=>new Response(JSON.stringify({data:[{id:'a',context_window:1000000},{id:'b',context_window:256000}]}))});
  const result=await sync.sync();assert.equal(result.contextUpdated,1);
  assert.equal(models[0].contextTokens,64000);
  assert.equal(models[0].contextWindow,128000);
  assert.equal(models[1].contextTokens,256000);
});

test('every new WorkBuddy model gets reasoning passthrough and verified high support only on the local mm route',()=>{
  const [known]=newModelEntries([],['workbuddy/glm-5.3'],{verifiedWorkBuddy:true});
  assert.equal(known.reasoning,true);
  assert.deepEqual(known.compat,{supportsReasoningEffort:true,supportedReasoningEfforts:['high']});
  assert.equal(newModelEntries([],['workbuddy/glm-5.3'])[0].reasoning,true,'other providers still capture reasoning without inventing effort levels');
  const future=newModelEntries([],['workbuddy/glm-9'],{verifiedWorkBuddy:true})[0];
  assert.equal(future.reasoning,true);
  assert.deepEqual(future.compat,{supportsReasoningEffort:true,supportedReasoningEfforts:['high']});
});

test('hy4free is discovered with reasoning and existing placeholders recover',async()=>{
 const [added]=newModelEntries([],['workbuddy/hy4free'],{verifiedWorkBuddy:true});
 assert.equal(added.reasoning,true);
 assert.deepEqual(added.compat,{supportsReasoningEffort:true,supportedReasoningEfforts:['high']});
 const placeholder={...newModelEntries([],['workbuddy/hy4free'])[0],reasoning:false};
 delete placeholder.compat;
 assert.equal(placeholder.reasoning,false);
 const config={models:{providers:{mm:{baseUrl:'http://localhost:1467/v1',apiKey:'secret',models:[placeholder]}}}};
 const sync=createModelSynchronizer({runtime:{config:{current:()=>config,
   async mutateConfigFile({mutate}){mutate(config);}}}},
   {fetchImpl:async()=>new Response(JSON.stringify({data:[{id:'workbuddy/hy4free'}]}))});
 const result=await sync.sync();
 assert.equal(result.providers.mm.upgraded,1);
 assert.equal(config.models.providers.mm.models[0].reasoning,true);
 assert.deepEqual(config.models.providers.mm.models[0].compat,{supportsReasoningEffort:true,supportedReasoningEfforts:['high']});
});

test('placeholders that got loopback image input still gain reasoning; a saved reasoning=false still wins',async()=>{
  // Real 11-21 Windows catalog: hy4flash-free etc. were text+image and stuck at reasoning:false, so no 「思考了」.
  const stuck=id=>({...newModelEntries([],[id])[0],reasoning:false,input:['text','image']});
  const models=[stuck('workbuddy/hy4flash-free'),stuck('workbuddy/hy4std'),stuck('gemini-3-flash')];
  for(const m of models) delete m.compat;
  const config={models:{providers:{mm:{baseUrl:'http://127.0.0.1:1466/v1',apiKey:'secret',models}}}};
  const fs=await import('node:fs'), os=await import('node:os'), path=await import('node:path');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-sync-'));
  fs.writeFileSync(path.join(dir,'pinkie-model-setup.json'),JSON.stringify({capabilities:{'mm/workbuddy/hy4std':{reasoning:false}}}));
  const sync=createModelSynchronizer({runtime:{state:{resolveStateDir:()=>dir},config:{current:()=>config,
    async mutateConfigFile({mutate}){mutate(config);}}}},
    {fetchImpl:async()=>new Response(JSON.stringify({data:models.map(m=>({id:m.id}))}))});
  await sync.sync();
  const byId=Object.fromEntries(config.models.providers.mm.models.map(m=>[m.id,m]));
  assert.equal(byId['workbuddy/hy4flash-free'].reasoning,true);
  assert.deepEqual(byId['workbuddy/hy4flash-free'].input,['text','image']);
  assert.equal(byId['gemini-3-flash'].reasoning,true);
  assert.equal(byId['workbuddy/hy4std'].reasoning,false,'the user turned reasoning off for this one');
});

test('automatic placeholders gain reasoning on every provider while custom capabilities stay untouched',async()=>{
  const placeholder={...newModelEntries([],['workbuddy/deepseek-v4.1-flash'])[0],reasoning:false};
 delete placeholder.compat;
  placeholder.contextWindow=1000000;placeholder.contextTokens=1000000;
  const custom={...structuredClone(placeholder),id:'workbuddy/glm-5.3',name:'My GLM'};
  const config={models:{providers:{mm:{baseUrl:'http://localhost:1467/v1',apiKey:'secret',models:[placeholder,custom]},
    other:{baseUrl:'http://localhost:12345/v1',apiKey:'secret',models:[structuredClone(placeholder)]}}}};
  const sync=createModelSynchronizer({runtime:{config:{current:()=>config,
    async mutateConfigFile({mutate}){mutate(config);}}}},
    {fetchImpl:async()=>new Response(JSON.stringify({data:[{id:placeholder.id},{id:custom.id}]}))});
  const result=await sync.sync();
  assert.equal(result.providers.mm.upgraded,1);
  assert.equal(result.providers.other.upgraded,1);
  assert.equal(config.models.providers.mm.models[0].reasoning,true);
  assert.deepEqual(config.models.providers.mm.models[0].compat.supportedReasoningEfforts,['high']);
  assert.equal(config.models.providers.mm.models[0].contextTokens,1000000);
  assert.equal(config.models.providers.mm.models[1].reasoning,false);
  assert.equal(config.models.providers.other.models[0].reasoning,true);
  assert.equal(config.models.providers.other.models[0].compat,undefined);
  assert.equal((await sync.sync({force:true})).upgraded,0);
});


test('all default clekk GPT native profiles recover exact levels including 6.1 Sol and Mini', async()=>{
 const entries=['gpt-6.1-sol','gpt-5.4-mini','gpt-5.4','gpt-5.5'].map(id=>({id,name:id.replace('gpt-','GPT-').replace(/-mini$/,' Mini').replace(/-sol$/,' Sol'),reasoning:id==='gpt-5.4'||id==='gpt-5.5',input:['text'],contextWindow:1100000,contextTokens:1100000}));
 const config={models:{providers:{clekk:{baseUrl:'http://127.0.0.1:49684/v1',apiKey:'fixture',models:entries}}}};
 const api={runtime:{config:{current:()=>config,mutateConfigFile:async({mutate})=>mutate(config)}}};
 const sync=createModelSynchronizer(api,{fetchImpl:async()=>new Response(JSON.stringify({data:entries.map(({id})=>({id}))}))});
 assert.equal((await sync.sync()).upgraded,4);
 for(const model of config.models.providers.clekk.models){
  assert.equal(model.reasoning,true);
  assert.deepEqual(model.compat.supportedReasoningEfforts,model.id==='gpt-6.1-sol'?['low','medium','high','xhigh','max']:['none','low','medium','high','xhigh']);
 }
 assert.equal((await sync.sync({force:true})).upgraded,0);
});

test('explicit upstream effort metadata is honored without replacing a custom capability declaration',async()=>{
 const custom={id:'custom',name:'Custom model',reasoning:true,compat:{supportedReasoningEfforts:['high']}};
 const config={models:{providers:{fixture:{baseUrl:'https://example.invalid/v1',apiKey:'fixture',models:[custom,{id:'new-known',name:'New Known',reasoning:false}]}}}};
 const api={runtime:{config:{current:()=>config,mutateConfigFile:async({mutate})=>mutate(config)}}};
 const payload={data:[{id:'custom',reasoning_efforts:['low','max']},{id:'new-known',capabilities:{reasoning:{efforts:['medium','high','max']}}},{id:'qwen9-discovered',supported_reasoning_efforts:['LOW','HIGH']}]};
 await createModelSynchronizer(api,{fetchImpl:async()=>new Response(JSON.stringify(payload))}).sync();
 const models=config.models.providers.fixture.models;assert.deepEqual(custom.compat.supportedReasoningEfforts,['high']);
 assert.deepEqual(models.find(m=>m.id==='new-known').compat.supportedReasoningEfforts,['medium','high','max']);
 assert.deepEqual(models.find(m=>m.id==='qwen9-discovered').compat.supportedReasoningEfforts,['low','high']);
});

// 第三方自动发现保留 11-16 的隐藏规则，官方服务的目录不靠品牌猜测。
test('third-party aliases are not auto-added; the picker treats official routes separately', async () => {
  const fs = await import('node:fs');
  const doubao = ['doubao-web/auto', 'doubao-web/expert', 'doubao-web/fast', 'doubao-web/think'];
  const named = ['gpt-6-sol', 'claude-cli/claude-opus-4-8', 'workbuddy/glm-5.3', 'workbuddy/hy4flash-free', 'gemini-3.6-flash-high', 'o4-mini', 'qwen3-coder-next', 'kimi-k3.1', 'mimo-v2.6-pro', 'step-5-preview', 'workbuddy/space-bunny', 'tab_flash_lite_preview', 'grok-4.7', 'deepseek-v4-pro', 'minimax-m3', 'codex-auto-review', 'spark-x2.6', 'spark-lite', 'generalv3.5', '4.0Ultra', 'typhoon-v2.5-30b-a3b-instruct', 'phi-4', 'vendor/subq-savant-1.4:free', ...doubao];
  const unnamed = ['workbuddy/auto', 'auto', 'github-copilot/copilot-search-a', 'memory4-dream', 'github-copilot/mai-code-1-flash-secondary', 'future-model', 'x', 'smart', 'openai', 'plugsky-lite', 'workbuddy/default-model'];
  for (const id of named) assert.ok(recognizedModelId(id), id);
  for (const id of unnamed) assert.ok(!recognizedModelId(id), id);
  assert.deepEqual(newModelEntries([], [...named.slice(0, 3), ...unnamed]).map((entry) => entry.id), named.slice(0, 3));
  assert.equal(newModelEntries([], ['spark-x2.6'])[0].name, '讯飞星火 X2.6');
  const config = {models: {providers: {fixture: {baseUrl: 'https://example.invalid/v1', apiKey: 'fixture', models: [{id: 'memory4-dream', name: 'Memory4 Dream'}]}}}};
  const api = {runtime: {config: {current: () => config, mutateConfigFile: async ({mutate}) => mutate(config)}}};
  const upstream = ['gpt-6-sol', 'auto', 'copilot-search-a', 'memory4-dream', ...doubao, 'doubao-web/image', 'doubao-web/video'];
  const result = await createModelSynchronizer(api, {fetchImpl: async () => new Response(JSON.stringify({data: upstream.map(id => ({id}))}))}).sync();
  assert.equal(result.added, 5);
  assert.equal(result.unnamed, 2, '认不出名字的两个没加，已经在配置里的不算');
  assert.deepEqual(config.models.providers.fixture.models.map((entry) => entry.id), ['memory4-dream', 'gpt-6-sol', ...doubao]);
  // 选择器（laolao-model-picker.js）的 idBrand 和这里同一套规则
  const picker = fs.readFileSync(new URL('../ui/injections/laolao-model-picker.js', import.meta.url), 'utf8');
  const body = picker.slice(picker.indexOf('function doubaoWebName(id, configuredName) {'), picker.indexOf('function modelBrand(provider, id) {'));
  const idBrand = new Function(`${body}; return idBrand;`)();
  for (const id of [...named, ...unnamed]) assert.equal(Boolean(idBrand(id)), recognizedModelId(id), id);
  assert.deepEqual(newModelEntries([], doubao).map(entry => entry.name),
    ['豆包对话（自动）', '豆包对话（专家）', '豆包对话（快速）', '豆包对话（深度思考）']);
  const {runInNewContext} = await import('node:vm');
  const window = {addEventListener() {}, removeEventListener() {}};
  runInNewContext(picker, {window, document: {addEventListener() {}}, requestAnimationFrame() {}});
  const {present} = window.__laolaoModelPickerCatalog;
  for (const id of unnamed) {
    assert.equal(present([{provider: 'fixture', id}]).length, 0, id);
    assert.equal(present([{provider: 'official', id}]).length, 1, id);
    assert.equal(present([{provider: 'official', id, available: false}]).length, 0, id);
  }
  assert.match(picker, /const unnamed = row !== selected && unnamedModel\(/, '输入框下的模型列表藏起认不出名字的，正在用的那个除外');
});

test('sync respects an explicit vision=false override in pinkie-model-setup.json', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-cap-'));
  fs.writeFileSync(path.join(stateDir, 'pinkie-model-setup.json'), JSON.stringify({
    providers: {}, disabled: {}, capabilities: {'clekk/gpt-6-sol': {vision: false}},
  }));
  const config = {models: {providers: {clekk: {baseUrl: 'http://127.0.0.1:49684/v1', apiKey: 'fixture', models: [
    {id: 'gpt-6-sol', name: 'GPT-6 Sol', reasoning: true, input: ['text'], contextWindow: 128000, contextTokens: 128000,
      compat: {supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max']}},
  ]}}}};
  let writes = 0;
  const api = {runtime: {
    state: {resolveStateDir: () => stateDir},
    config: {current: () => config, mutateConfigFile: async ({mutate}) => { writes++; mutate(config); }},
  }};
  const sync = createModelSynchronizer(api, {fetchImpl: async () => new Response(JSON.stringify({data: [{id: 'gpt-6-sol'}]}))});
  const result = await sync.sync();
  assert.equal(result.upgraded, 0);
  assert.equal(writes, 0);
  assert.deepEqual(config.models.providers.clekk.models[0].input, ['text']);
});

test('sync respects explicit contextWindow and reasoning=false overrides in pinkie-model-setup.json', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-cap-params-'));
  fs.writeFileSync(path.join(stateDir, 'pinkie-model-setup.json'), JSON.stringify({
    providers: {}, disabled: {},
    capabilities: {'fixture/gpt-6-sol': {reasoning: false, contextWindow: 256000}},
  }));
  const config = {models: {providers: {fixture: {baseUrl: 'https://example.invalid/v1', apiKey: 'fixture', models: [
    {id: 'gpt-6-sol', name: 'GPT-6 Sol', reasoning: false, input: ['text'], contextWindow: 256000, contextTokens: 256000},
  ]}}}};
  let writes = 0;
  const api = {runtime: {
    state: {resolveStateDir: () => stateDir},
    config: {current: () => config, mutateConfigFile: async ({mutate}) => { writes++; mutate(config); }},
  }};
  const sync = createModelSynchronizer(api, {
    fetchImpl: async () => new Response(JSON.stringify({
      data: [{id: 'gpt-6-sol', context_window: 1000000, supported_reasoning_efforts: ['low', 'high']}],
    })),
  });
  const result = await sync.sync();
  assert.equal(result.upgraded, 0);
  assert.equal(result.contextUpdated, 0);
  assert.equal(writes, 0);
  assert.equal(config.models.providers.fixture.models[0].reasoning, false);
  assert.equal(config.models.providers.fixture.models[0].contextWindow, 256000);
});

// 11-30 协调者：外部引擎「用哪个模型」列表把 id 直接转成名字，版本号的点丢了
// （「Claude Opus 5 5」应是 5.5）。版本号的两个数字段之间的 - 要变回点。
test('generated names keep the version dot instead of splitting it into two words', () => {
  assert.equal(newModelEntries([], ['claude-opus-5-5'])[0].name, 'Claude Opus 5.5');
  assert.equal(newModelEntries([], ['claude-opus-5-5-high'])[0].name, 'Claude Opus 5.5 High');
  assert.equal(newModelEntries([], ['claude-opus-4-7'])[0].name, 'Claude Opus 4.7');
  assert.equal(newModelEntries([], ['claude-sonnet-4-6-thinking'])[0].name, 'Claude Sonnet 4.6 Thinking');
  // A long numeric tail (a date, not a two-part version) must not be merged.
  assert.equal(newModelEntries([], ['claude-opus-4-20250514'])[0].name, 'Claude Opus 4 20250514');
});

// 11-30 协调者：模型名乱码「DeepSeek V4.1 Flash Â· WB」——UTF-8 的「·」被按 Latin-1 解码存坏了。
// 新存的名字不会再坏；已经存坏的名字在读出来显示时顺手修回。
test('repairModelName fixes a mojibake middle dot without touching a normal name', () => {
  assert.equal(repairModelName('DeepSeek V4.1 Flash Â· WB'), 'DeepSeek V4.1 Flash · WB');
  assert.equal(repairModelName('DeepSeek V4.1 Flash · WB'), 'DeepSeek V4.1 Flash · WB');
  assert.equal(repairModelName('Claude Opus 5.5'), 'Claude Opus 5.5');
  assert.equal(repairModelName(undefined), undefined);
  assert.equal(repairModelName(42), 42);
});

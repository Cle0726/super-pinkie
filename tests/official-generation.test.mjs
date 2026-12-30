import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {orderOfficialGenerationIds, registerOfficialGeneration} from '../services/mode-architecture/official-generation.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createModelSetup} from '../services/mode-architecture/model-setup.mjs';
import {createModelSynchronizer} from '../services/mode-architecture/model-sync.mjs';
import {generationCatalog, mediaEntries, modelKind, replaceGeneration} from '../services/mode-architecture/model-purpose.mjs';
import {catalog, chooseRoleModel, listModels} from '../services/mode-architecture/metre-models.mjs';
import {configuredModels, ModelHealth} from '../services/mode-architecture/model-health.mjs';
import {CodeAssistant} from '../services/mode-architecture/workbench-lsp.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const key = 'sk-test-local-only';
async function relay(t) {
  const calls = [];
  const ids = ['gpt-image-2', 'other-image', 'grok-imagine-video', 'hy4-flash', 'veo-3.1', 'gpt-realtime'];
  const routes = {
    '/v1/models': () => ({data: [...ids.map(id => ({id})), {id: 'blocked-image', available: false}]}),
    // Deliberately swap the conventional endpoints. Names must not decide the path.
    '/api/pricing': () => ({data: [...ids, 'public-image'].map(model_name => ({
      model_name, supported_endpoint_types: [model_name === 'other-image' ? 'image-generation' : 'openai'],
    }))}),
    '/v1/images/generations': () => ({data: [{b64_json: png}]}),
    '/v1/chat/completions': () => ({choices: [{message: {images: [{image_url: {url: 'data:image/png;base64,' + png}}]}}]}),
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({route: req.url, auth: req.headers.authorization, body: raw && JSON.parse(raw)});
    const fn = routes[req.url];
    if (!fn) res.statusCode = 404;
    const value = fn?.(res);
    res.end(Buffer.isBuffer(value) ? value : JSON.stringify(value || {}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const cfg = {tools: {profile: 'minimal'}, agents: {defaults: {model: {primary: 'official/hy4-flash'}}}};
  const config = {current: () => cfg, async mutateConfigFile({mutate}) { await mutate(cfg); return {nextConfig: cfg}; }};
  const setup = createModelSetup({config});
  await setup.save({preset: 'official', models: ids, apiKey: key, baseUrl: origin + '/v1', defaultModel: 'gpt-image-2'});
  const methods = {}, providers = {};
  const api = {runtime: {config},
    registerGatewayMethod(name, fn, opts) {methods[name] = {fn, ...opts};},
    registerImageGenerationProvider(p) {providers.image = p;},
    registerVideoGenerationProvider(p) {providers.video = p;},
  };
  registerOfficialGeneration(api, {pollMs: 5});
  async function rpc(name, params) {
    let result;
    await methods['pinkie.models.' + name].fn({params, respond: (ok, payload, error) => { result = {ok, payload, error}; }});
    return result;
  }
  const image = model => providers.image.generateImage({cfg, model, prompt: '画一棵树'});
  const video = (timeoutMs = 5000) => providers.video.generateVideo({cfg, model: 'veo-3.1', prompt: '树叶在动', timeoutMs});
  return {cfg, setup, config, providers, methods, rpc, image, video, routes, origin, calls, ids};
}

test('account list is authoritative, generation choices preserve chat and are revoked during sync', async t => {
  const {rpc, methods, cfg, config, setup, routes, image, calls} = await relay(t);
  assert.deepEqual(cfg.models.providers.official.models.map(m => m.id), ['hy4-flash']);
  assert.equal(cfg.agents.defaults.model.primary, 'official/hy4-flash');
  assert.equal(methods['pinkie.models.setGeneration'].scope, 'operator.admin');
  await assert.rejects(setup.setDefault({model: 'official/gpt-image-2'}));
  const options = (await rpc('generation')).payload;
  assert.deepEqual(options.models.map(m => m.id).sort(), ['gpt-image-2', 'grok-imagine-video', 'other-image', 'veo-3.1']);
  assert.ok(!JSON.stringify(options).includes(key));
  for (const id of ['public-image', 'blocked-image', 'gpt-realtime', 'hy4-flash']) {
    assert.equal((await rpc('setGeneration', {model: 'official/' + id})).ok, false);
  }
  for (const id of ['gpt-image-2', 'veo-3.1']) assert.ok((await rpc('setGeneration', {model: 'official/' + id})).ok);
  assert.deepEqual(cfg.agents.defaults.imageGenerationModel, {primary: 'official/gpt-image-2'});
  assert.deepEqual(cfg.agents.defaults.videoGenerationModel, {primary: 'official/veo-3.1'});
  assert.equal(cfg.agents.defaults.model.primary, 'official/hy4-flash');
  assert.deepEqual(cfg.tools.alsoAllow, ['image_generate', 'video_generate']);
  assert.equal((await rpc('generation')).payload.models.filter(m => m.selected).length, 2);
  routes['/v1/models'] = () => ({data: [{id: 'glm-5.3'}, {id: 'gpt-image-2', available: false}]});
  await assert.rejects(image('gpt-image-2'), /这个账号/);
  assert.deepEqual(calls.map(c => c.route), ['/v1/models']);
  await createModelSynchronizer({runtime: {config}}).sync();
  assert.deepEqual((await rpc('generation')).payload, {models: [], officialChat: ['glm-5.3']});
  assert.deepEqual(cfg.agents.defaults, {model: {primary: 'official/glm-5.3'}});
});

test('purpose survives alias discovery and revoked routes leave no stale generation fallbacks', async t => {
  const {config, cfg, rpc, image, routes, calls} = await relay(t);
  const defaults = cfg.agents.defaults;
  defaults.imageGenerationModel = {primary: 'official/gpt-image-2', fallbacks: ['official/other-image', 'mine/flux'], timeoutMs: 4000};
  defaults.videoGenerationModel = {primary: 'mine/sora-2', fallbacks: ['official/veo-3.1']};
  routes['/v1/models'] = () => ({data: [{id: 'hy4-flash'}, {id: 'studio', supported_endpoint_types: ['image-generation']},
    {id: 'clip-1', display_name: '生成视频'}, {id: 'private', available: false, name: '生图'}]});
  delete routes['/api/pricing'];
  await createModelSynchronizer({runtime: {config}}).sync();
  assert.deepEqual(defaults.imageGenerationModel, {primary: 'mine/flux', fallbacks: [], timeoutMs: 4000});
  assert.deepEqual(defaults.videoGenerationModel, {primary: 'mine/sora-2', fallbacks: []});
  const choices = (await rpc('generation')).payload;
  assert.deepEqual(choices.officialChat, ['hy4-flash']);
  assert.deepEqual(choices.models.map(({id, kind}) => [id, kind]), [['studio', 'image'], ['clip-1', 'video']]);
  assert.equal((await image('studio')).images[0].mimeType, 'image/png');
  assert.equal(calls.at(-1).route, '/v1/images/generations');
});

test('image endpoint and chat image fields, markdown and URL delivery use declared protocols and isolate credentials', async t => {
  const {image, calls, origin, routes} = await relay(t);
  routes['/art.png'] = () => Buffer.from(png, 'base64');
  const expectPng = result => {
    assert.equal(result.images[0].mimeType, 'image/png');
    assert.equal(result.images[0].buffer.toString('base64'), png);
  };
  expectPng(await image('other-image'));
  expectPng(await image('gpt-image-2'));
  routes['/v1/chat/completions'] = () => ({choices: [{message: {content: '![小树](' + origin + '/art.png)'}}]});
  expectPng(await image('gpt-image-2'));
  assert.deepEqual(calls.filter(c => c.body).map(c => c.route), ['/v1/images/generations', '/v1/chat/completions', '/v1/chat/completions']);
  assert.equal(calls.find(c => c.body).body.prompt, '画一棵树');
  assert.equal(calls.find(c => c.body?.messages).body.messages[0].content, '画一棵树');
  assert.ok(calls.every(c => c.auth === (c.route.startsWith('/v1/') ? 'Bearer ' + key : undefined)));
});

test('pricing outage retries only a missing route, never an ambiguous or denied submission', async t => {
  const {image, routes, calls} = await relay(t);
  delete routes['/api/pricing'];
  delete routes['/v1/chat/completions'];
  assert.equal((await image('other-image')).images[0].mimeType, 'image/png');
  routes['/v1/chat/completions'] = res => { res.statusCode = 403; return {error: key}; };
  await assert.rejects(image('other-image'), {message: '这个账号暂时用不了该模型，请换一个再试。'});
  assert.equal(calls.filter(c => c.route.endsWith('/generations')).length, 1);
});

test('video polling returns a playable asset, handles failures and stops at the overall deadline', async t => {
  const {routes, calls, video} = await relay(t);
  routes['/v1/chat/completions'] = () => ({status: 'queued', task_id: 'test-1'});
  let polls = 0;
  routes['/v1/videos/test-1'] = () => ++polls === 1 ? {status: 'running'} :
    {status: 'completed', video_url: 'https://cdn.example.org/movie.mp4'};
  assert.deepEqual((await video()).videos, [{url: 'https://cdn.example.org/movie.mp4', mimeType: 'video/mp4'}]);
  assert.equal(polls, 2);
  routes['/v1/videos/test-1'] = () => ({status: 'failed', message: key});
  await assert.rejects(video(), {message: '这次没能生成作品，请稍后再试。'});
  routes['/v1/videos/test-1'] = () => ({status: 'running'});
  await assert.rejects(video(120), /等得太久/);
  assert.equal(calls.filter(c => c.body).length, 3);
  routes['/v1/chat/completions'] = () => ({task_id: 'unsafe', status_url: 'https://elsewhere.invalid/v1/task'});
  await assert.rejects(video(), /没能生成/);
});

test('own provider must be registered, usable and explicitly support each model', async () => {
  const cfg = {models: {providers: {mine: {apiKey: key}}}};
  replaceGeneration(cfg, 'mine', mediaEntries('mine', ['sora-2', 'gpt-image-2', 'gpt-image-3', 'gpt-realtime'].map(id => ({id}))));
  const lookup = kind => ({
    image: {models: ['gpt-image-2'], generateImage() {}, isConfigured: () => true},
    video: {models: ['sora-2'], generateVideo() {}, isConfigured: () => false},
    voice: {defaultModel: 'gpt-realtime', createBridge() {}, isConfigured: () => true},
  })[kind];
  assert.deepEqual((await generationCatalog(cfg, lookup)).models.map(m => m.id), ['gpt-image-2', 'gpt-realtime']);
  assert.deepEqual((await generationCatalog(cfg, () => undefined)).models, []);
});

test('existing media entries cannot enter defaults, health suggestions, light tasks or automatic routing', () => {
  const ids = ['gemini-3-flash-image', 'flux', 'grok-imagine-video', 'veo3', 'gpt-image-2', 'doubao-seedance-1', 'cue-1', 'muse-2', 'flow-3'];
  const refs = ids.map(id => 'official/' + id);
  for (const ref of refs) assert.notEqual(modelKind(ref), 'chat', ref);
  const config = {agents: {defaults: {model: {primary: refs[0], fallbacks: refs.slice(1)}}},
    models: {providers: {official: {models: ids.map(id => ({id, input: ['text', 'image']}))}}}};
  assert.deepEqual(catalog(config), []);
  assert.deepEqual(listModels({config, tier: 'light'}).models, []);
  assert.throws(() => chooseRoleModel({config}), /模型目录/);
  assert.deepEqual(configuredModels(config), []);
  const health = new ModelHealth();
  for (const id of ids) health.callEnded({provider: 'official', model: id, outcome: 'completed'});
  assert.equal(health.suggest('failed', refs), '');
  const assistant = new CodeAssistant({}, {routeFile: new URL('./fixtures/absent-route.json', import.meta.url), transport: {catalog: () => ({models: refs.map(ref => ({ref}))})}});
  assistant.data.routes.complete = refs;
  assert.deepEqual(assistant.route('complete'), []);
  assert.deepEqual(assistant.spares('complete', []), []);
  assert.throws(() => assistant.autoRoute('complete'), /测速/);
});

test('self-service setup discovers generation separately and rechecks the saved account', async () => {
  const cfg = {};
  const config = {current: () => cfg, async mutateConfigFile({mutate}) {await mutate(cfg); return {nextConfig: cfg};}};
  let ids = ['gpt-image-2', 'sora-2', 'gpt-6-luna'];
  const setup = createModelSetup({config, fetchImpl: async () => Response.json({data: ids.map(id => ({id}))})});
  const result = await setup.test({preset: 'openai', apiKey: key});
  assert.deepEqual(result.models.map(m => m.id), ['gpt-6-luna']);
  ids = ['gpt-image-2', 'gpt-6-luna'];
  await setup.save({preset: 'openai', apiKey: key, models: result.models, defaultModel: 'gpt-6-luna'});
  const choices = await generationCatalog(cfg, async () => ({models: ['gpt-image-2', 'sora-2'], generateImage() {}, generateVideo() {}}));
  assert.deepEqual(choices.models.map(m => m.id), ['gpt-image-2']);
  assert.deepEqual(cfg.models.providers.openai.models.map(m => m.id), ['gpt-6-luna']);
});

test('video can finish synchronously in the message body without polling', async t => {
  const {routes, video, calls} = await relay(t);
  routes['/v1/chat/completions'] = () => ({choices: [{message: {
    images: [{url: 'https://cdn.example.org/poster.png'}], content: '[视频](https://cdn.example.org/out.mp4?token=demo)',
  }}]});
  assert.equal((await video()).videos[0].url, 'https://cdn.example.org/out.mp4?token=demo');
  assert.equal(calls.filter(c => c.route.startsWith('/v1/videos')).length, 0);
});

test('official generation provider updates models/defaultModel dynamically after login and prefers flagship image/video models', async () => {
  const cfg = {models: {providers: {}}};
  const config = {current: () => cfg, async mutateConfigFile({mutate}) { await mutate(cfg); return {nextConfig: cfg}; }};
  const providers = {};
  registerOfficialGeneration({
    runtime: {config},
    registerGatewayMethod() {},
    registerImageGenerationProvider(p) { providers.image = p; },
    registerVideoGenerationProvider(p) { providers.video = p; },
  });
  // 未登录前：列表为空，defaultModel 为 undefined，isConfigured 为 false
  assert.deepEqual(providers.image.models, []);
  assert.equal(providers.image.defaultModel, undefined);
  assert.equal(providers.image.isConfigured({cfg}), false);

  // 免费档登录后无需重启：立刻自动选 flux
  cfg.models.providers.official = {apiKey: key, baseUrl: 'https://api.cle0726.cv/v1', models: [{id: 'hy4-flash'}]};
  replaceGeneration(cfg, 'official', [{id: 'flux', kind: 'image'}]);
  assert.equal(providers.image.isConfigured({cfg}), true);
  assert.deepEqual(providers.image.models, ['flux']);
  assert.equal(providers.image.defaultModel, 'flux');

  // 升档到 Pro/Max 后无需重启：按质量优先级选 gemini-nano-banana-3，而不是按字母把 dall-e-3 排第一
  replaceGeneration(cfg, 'official', [
    {id: 'dall-e-3', kind: 'image'},
    {id: 'doubao-image', kind: 'image'},
    {id: 'flux', kind: 'image'},
    {id: 'gemini-3.1-flash-image', kind: 'image'},
    {id: 'gemini-nano-banana-3', kind: 'image'},
    {id: 'gpt-image-2.6', kind: 'image'},
    {id: 'doubao-video', kind: 'video'},
    {id: 'flow-veo-3.1-fast', kind: 'video'},
    {id: 'grok-imagine-video-1.5', kind: 'video'},
  ]);
  assert.equal(providers.image.defaultModel, 'gemini-nano-banana-3');
  assert.deepEqual(providers.image.models, [
    'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'gpt-image-2.6', 'doubao-image', 'flux', 'dall-e-3',
  ]);
  assert.equal(providers.video.defaultModel, 'flow-veo-3.1-fast');
  assert.deepEqual(orderOfficialGenerationIds(['dall-e-3', 'zeta-image', 'flux'], 'image'), ['flux', 'dall-e-3', 'zeta-image']);
});

test('all four user personas instruct proactive image_generate without waiting for user prompts', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  for (const mode of ['chat', 'project', 'learning', 'thinking']) {
    const content = fs.readFileSync(path.join(root, 'personas', mode, 'AGENTS.md'), 'utf8');
    assert.match(content, /image_generate/, `${mode}/AGENTS.md must mention image_generate`);
    assert.match(content, /主动.*image_generate/, `${mode}/AGENTS.md must instruct proactive image_generate`);
    assert.match(content, /生图提示词/, `${mode}/AGENTS.md must forbid waiting for the user to write image prompts`);
  }
});

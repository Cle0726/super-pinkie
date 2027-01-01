import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createImagePreview} from '../services/mode-architecture/tool-image-preview.mjs';
import {ToolTraceStore, serveToolImage} from '../services/mode-architecture/tool-trace.mjs';

test('读图和命令结果按调用保存预览，忽略失败、普通输出和没有读过的路径', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-tool-images-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const ctx = {sessionKey: 'agent:project:preview'};
  const store = new ToolTraceStore({root: path.join(dir, 'traces')});
  const file = '页面 截图.png';
  const other = '其他.png';
  for (const name of [file, other]) fs.copyFileSync(new URL('../ui/assets/favicon-32.png', import.meta.url), path.join(dir, name));
  function record(toolName, params, result, toolCallId = toolName) {
    store.afterTool({toolCallId, toolName, params, result}, ctx, [dir]);
    return store.list(ctx.sessionKey).calls[toolCallId]?.images?.map(img => img.name) || [];
  }
  const image = {content: [{type: 'image', omitted: true, mimeType: 'image/png'}]};
  for (const tool of ['view_image', 'image_view', 'read_file', 'open_file']) {
    assert.deepEqual(record(tool, {path: file}, image), [file], tool);
  }
  assert.deepEqual(record('view_image', {path: file}, {isError: true}, 'failed'), []);
  assert.deepEqual(record('computer_flow', {}, {details: {results: [
    {op: 'screenshot', ok: true, path: file}, {op: 'screenshot', ok: false, path: other},
    {op: 'open', ok: true, path: other},
  ]}}), [file]);
  assert.deepEqual(record('exec', {command: 'echo ' + other}, {content: [{type: 'text', text: other}]}), []);
  assert.deepEqual(record('exec', {command: 'make'}, {details: {status: 'failed', aggregated: 'MEDIA: ' + other}}, 'failed-exec'), []);
  assert.deepEqual(record('exec', {command: 'make'}, {content: [{type: 'text', text: 'MEDIA:\n' + other}]}, 'empty-media'), []);
  const cwd = path.join(dir, 'build');
  fs.mkdirSync(cwd);
  fs.copyFileSync(path.join(dir, file), path.join(cwd, '结果.png'));
  assert.deepEqual(record('bash', {command: 'make preview'}, {
    details: {cwd, aggregated: 'MEDIA: 结果.png'},
  }), ['结果.png']);
  assert.deepEqual(record('exec_command', {cmd: 'make preview'}, {
    content: [{type: 'text', text: 'MEDIA: "' + file + '"'}],
  }), [file]);
});

test('项目、命令和工作区有同名图片时，只显示实际读到的文件', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-image-roots-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const projectRoot = path.join(dir, 'project');
  fs.mkdirSync(projectRoot);
  const file = '截图.png';
  const actual = path.join(projectRoot, file);
  for (const dest of [actual, path.join(dir, file)]) fs.copyFileSync(new URL('../ui/assets/favicon-32.png', import.meta.url), dest);
  const store = new ToolTraceStore({root: path.join(dir, 'traces')});
  const ctx = {sessionKey: 'agent:project:preview'};
  for (const [toolCallId, toolName, params, details] of [
    ['project', 'workbench_read', {action: 'read', path: file}, {kind: 'image', path: file, projectRoot}],
    ['single', 'image', {image: file}, {image: actual}],
    ['many', 'image', {images: [file]}, {images: [{image: actual}]}],
    ['command', 'exec', {command: 'make preview'}, {cwd: projectRoot, aggregated: 'MEDIA: ' + file}],
  ]) {
    const call = store.afterTool({toolCallId, toolName, params, result: {details}}, ctx, [dir]);
    assert.deepEqual(call.images.map(img => img.path), [fs.realpathSync.native(actual)], toolCallId);
  }
  const rejected = store.afterTool({toolCallId: 'error', toolName: 'image', params: {image: file},
    result: {details: {error: 'unsupported_image_reference', image: file}}}, ctx, [dir]);
  assert.equal(rejected, null);
});

test('同一会话重复读图复用地址，刷新只查一次文件，修改或切换会话后换地址', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-image-reuse-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const store = new ToolTraceStore({root: path.join(dir, 'traces')});
  const file = path.join(dir, '预览.png');
  fs.copyFileSync(new URL('../ui/assets/favicon-32.png', import.meta.url), file);
  const key = 'agent:project:preview';
  function read(toolCallId, sessionKey = key) {
    store.afterTool({toolName: 'read', toolCallId, params: {path: file}}, {sessionKey});
  }
  for (let i = 0; i < 20; i++) read('img' + i);
  const real = fs.realpathSync.native(file);
  const stat = t.mock.method(fs, 'statSync');
  const images = Object.values(store.list(key).calls).map(call => call.images[0]);
  assert.equal(images.length, 20);
  assert.equal(new Set(images.map(img => img.url)).size, 1);
  assert.equal(stat.mock.calls.filter(call => call.arguments[0] === real).length, 1);
  stat.mock.restore();
  read('other', 'agent:project:other');
  assert.notEqual(store.list('agent:project:other').calls.other.images[0].url, images[0].url);
  fs.copyFileSync(new URL('../ui/assets/laolao-mode-thinking-sm.png', import.meta.url), file);
  read('new');
  assert.notEqual(store.list(key).calls.new.images[0].url, images[0].url);
  fs.unlinkSync(file);
  assert.equal(store.list(key).calls.new.images[0].exists, false);
});

test('缩图按需启动，同图合并、不同图串行，异常后可恢复，空闲退出', async () => {
  const workers = [];
  const jobs = [];
  const preview = createImagePreview({idleMs: 5, spawn() {
    const worker = Object.assign(new EventEmitter(), {
      unref() {}, terminate() { this.stopped = true; },
      postMessage(job) { jobs.push(job); },
    });
    workers.push(worker);
    return worker;
  }});
  assert.equal(workers.length, 0);
  const first = preview('a', {size: 10});
  assert.equal(preview('a', {size: 10}), first);
  const second = preview('a', {size: 11});
  assert.deepEqual(jobs, [{file:'a', size:10}]);
  workers[0].emit('message', 'tiny');
  assert.equal(await first, 'tiny');
  assert.deepEqual(jobs[1], {file:'a', size:11});
  workers[0].emit('error', new Error('bad file'));
  assert.equal(await second, null);
  const next = preview('b', {size: 12});
  workers[0].emit('exit', 1);
  workers[1].emit('message', 'ok');
  assert.equal(await next, 'ok');
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.ok(workers.every(worker => worker.stopped));
});

test('小图也要校验密钥。只在预览请求时缩图，失败时不发送原图', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-thumbnail-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const store = new ToolTraceStore({root: dir});
  const file = path.join(dir, 'a.png');
  fs.copyFileSync(new URL('../ui/assets/favicon-32.png', import.meta.url), file);
  const sessionKey = 'agent:project:preview';
  store.afterTool({toolName:'read', toolCallId:'r', params:{path:file}}, {sessionKey});
  const {url} = store.list(sessionKey).calls.r.images[0];
  let calls = 0;
  async function request(url, method = 'GET') {
    const res = {headers:{}, setHeader(k,v) {this.headers[k] = v;}, end(data) {this.data = data;}};
    await serveToolImage(store, {url,method}, res, () => ++calls === 1 ? Buffer.from('tiny') : null);
    return res;
  }
  const small = url + '&preview=1';
  assert.equal((await request(small.replace('key=', 'key=bad'))).statusCode, 404);
  assert.equal((await request(small, 'HEAD')).statusCode, 200);
  assert.equal((await request(url, 'HEAD')).headers['Content-Length'], String(fs.statSync(file).size));
  assert.equal(calls, 0);
  assert.equal((await request(small)).data.toString(), 'tiny');
  const fallback = await request(small);
  assert.equal(fallback.headers['Content-Type'], 'image/svg+xml');
  assert.equal(fallback.headers['Cache-Control'], 'no-store');
  fs.unlinkSync(file);
  assert.equal((await request(small)).statusCode, 404);
  assert.equal(calls, 2);
});

test('写入很多会话也遵守 64 个会话的缓存上限，旧记录仍能从磁盘恢复', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-history-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const store = new ToolTraceStore({root});
  for (let i = 0; i < 70; i++) store.merge('agent:project:' + i, 'read', {name: String(i)});
  assert.equal(store.cache.size, 64);
  assert.equal(store.list('agent:project:0').calls.read.name, '0');
  assert.equal(store.cache.size, 64);
});

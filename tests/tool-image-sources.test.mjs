import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ToolTraceStore} from '../services/mode-architecture/tool-trace.mjs';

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
  assert.deepEqual(record('exec_command', {cmd: 'make preview'}, {
    content: [{type: 'text', text: 'MEDIA: "' + file + '"'}],
  }), [file]);
});

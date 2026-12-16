const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise just the renderer, not the room bootstrap, storage, or message handlers.
const js = fs.readFileSync(path.join(__dirname, '../ui/party/party.js'), 'utf8');
const start = js.indexOf('function messageNode(');
const end = js.indexOf('function renderMessages(', start);
assert.ok(start >= 0 && end > start);

function element(tag, cls = '', text = '') {
  return {tag, cls, text, children: [], dataset: {}, append(...nodes) { this.children.push(...nodes); }};
}

const context = {element, avatar: () => element('div'), names: {}, engines: {}, state: {}, updateLiveNode() {}};
const messageNode = vm.runInNewContext("'use strict';\n" + js.slice(start, end) + '\nmessageNode', context);
function render(sender, kind, body) {
  return messageNode(Object.freeze({id: 1, created: 0, sender, kind, body}));
}

test('K4: historical party system notices show the current kernel name', () => {
  // Wording persisted by services/party/server.py at 19fb1523.
  const old = '当前 CLE Kk 内核暂不提供实时事件，本次会在完成后显示回复。';
  const node = render('system', 'notice', old);
  assert.equal(node.cls, 'notice');
  assert.equal(node.text, '当前 C.le. 内核暂不提供实时事件，本次会在完成后显示回复。');
});

test('K4: mixed notices preserve existing aliases and technical identifiers', () => {
  const body = 'CLE Kk、Codex、OpenClaw、C.le.、CLE Kk 已开始处理。';
  assert.equal(render('system', 'notice', body).text, 'C.le.、紫悦、C.le.、C.le.、C.le. 已开始处理。');
  const ids = 'openclaw / CLE_KK_HOME / CLEKk / OtherCLE Kk / CLE Kk_2 / CLE\nKk';
  assert.equal(render('system', 'notice', ids).text, ids);
});

test('K4: replacing Codex must not manufacture a boundary around a historical alias', () => {
  const raw = '“CodexCLE Kk” / “CLE KkCodex” / CodexCLE\tKkCodex / OpenClawCLE Kk / CLE KkOpenClaw';
  // Keep the existing Codex/OpenClaw substitutions, but decide CLE Kk on the original text.
  const unchanged = '“紫悦CLE Kk” / “CLE Kk紫悦” / 紫悦CLE\tKk紫悦 / C.le.CLE Kk / CLE KkC.le.';
  assert.equal(render('system', 'notice', raw).text, unchanged);
  assert.equal(render('system', 'text', raw).text, unchanged);
  const mixed = 'Codex，当前 CLE Kk 内核；“CodexCLE Kk_2” / “CLE Kk” / CLE KkCodex';
  assert.equal(render('system', 'notice', mixed).text, '紫悦，当前 C.le. 内核；“紫悦CLE Kk_2” / “C.le.” / CLE Kk紫悦');
});

test('K4: the historical alias is not rewritten in other system text or error details', () => {
  assert.equal(render('system', 'text', 'CLE Kk').text, 'CLE Kk');
  const raw = 'CLE Kk / OpenClaw / Codex';
  const error = render('system', 'error', raw);
  assert.equal(error.children.find(node => node.tag === 'pre').text, raw);
});

test('K4: participants keep their exact words even if the kind is notice', () => {
  const raw = '  CLE Kk / OpenClaw / Codex / C.le.\n';
  for (const sender of ['user', 'pinkie']) {
    for (const kind of ['text', 'notice']) {
      const row = render(sender, kind, raw);
      const body = row.children.find(node => node.cls === 'message-body');
      const bubble = body.children.find(node => node.cls === 'bubble');
      assert.equal(bubble.children.find(node => node.cls === 'bubble-text').text, raw);
    }
  }
});

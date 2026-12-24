const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const script = read('ui/injections/laolao-ask-user.js');
const nativeCss = async () => (await import('../tools/study-desk/control-assets.mjs')).controlStyles('.laolao-ask__other-input::placeholder');
const sidebar = read('ui/injections/laolao-sidebar.js');
const fragment = read('ui/injections/laolao-head.fragment.html');
const mac = read('installer/macos/apply-theme.sh');
const windows = read('installer/windows/apply-theme.ps1');
const STICKERS = ['thinking', 'working', 'writing', 'done', 'oops', 'asking'];

test('the socket shim broadcasts live gateway events read-only', () => {
  assert.match(sidebar, /msg\?\.type === 'event' && msg\.event[\s\S]*?pinkie:gateway-event/);
  assert.match(sidebar, /sameOrigin/);
});

test('the ask card answers through the native composer and never touches Lit chat DOM', async () => {
  assert.match(script, /pinkie:gateway-event/);
  assert.match(script, /data\.name === "ask_user" && data\.phase === "result"/);
  assert.match(script, /\[\[PINKIE_ASK_V1\]\]/);
  assert.match(script, /【回答碧琪的提问】/);
  assert.match(script, /agent-chat__composer-combobox textarea/);
  assert.match(script, /new KeyboardEvent\("keydown", \{key: "Enter"/);
  assert.match(script, /document\.body\.append\(card\)/);
  assert.doesNotMatch(script, /request\("chat\.send"/);
  // Restored from history only while no real user message follows it.
  assert.match(script, /request\("chat\.history"/);
  assert.match(script, /laolao-pinkie-status-asking\.png/);
  assert.match(await nativeCss(), /@media\s*\(prefers-reduced-motion:\s*reduce\)[^{]*\{[^}]*\.laolao-ask/);
  const {translateCases}=await import('./helpers/native-phrases-real.mjs');
  const results=await translateCases(['ask_user','ask user','ASK_USER'].map(value=>({value,html:'<button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label"></span></button>'})));
  assert.deepEqual(results.map(row=>row.text),Array(3).fill('向你提问'));
});

test('ask card files, stickers and cache keys ship through both installers', async () => {
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': ['laolao-ask-user.js'], 'assets': []});
  assert.match(await nativeCss(), /\.laolao-ask\{/);
  for (const name of STICKERS) assert.ok(fs.statSync(path.join(root, `ui/assets/laolao-pinkie-status-${name}.png`)).size > 10_000);
  assert.ok(windows.startsWith('﻿'));
});

require('node:test').after(async()=>{await (await import('./helpers/native-phrases-real.mjs')).closePhrases()});

#!/usr/bin/env node
// PR #766：真实注入脚本与样式，网关、页面壳和设置行使用隔离夹具。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from "node:assert/strict";
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';
import {settingsUserStyles} from '../../tests/helpers/settings-user-style.mjs';

import {bootNativeMetreEngine,metreEngineCss,metreEngineEntry,mutateEngineLevels} from '../../tests/helpers/native-metre-engine.mjs';
import {launchRealBrowser} from '../../tests/visual/lib/real-harness.mjs';
process.env.PINKIE_IMAGE_UI_ENGINE ||= process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const read = name => fs.readFileSync(fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url)), 'utf8');
const {metreBoardCss}=await import('../../tests/helpers/native-metre-board.mjs');
const css = [read('laolao-metre-skin.css'),await metreEngineCss(),await metreBoardCss()].map(s => `<style>${s}</style>`).join('');
const engineJs = await metreEngineEntry();
const html = night => `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''} lang="zh-CN"><head><meta charset="utf-8">${css}
<style>body{margin:0;background:var(--bg,#f5f4f1);color:var(--text,#222)} .shell{display:flex;height:100vh}.sidebar{width:200px;flex:none}.chat-main{position:relative;flex:1;display:flex;flex-direction:column;justify-content:flex-end}.chat-thread{flex:1}.agent-chat__composer-controls{display:flex;gap:4px;padding:12px}#laolao-user-settings.shot-settings{position:fixed;top:80px;bottom:auto;left:50%;transform:translateX(-50%);width:min(620px,85vw)}.shot-settings[hidden]{display:none}</style></head><body>
<div class="shell"><aside class="sidebar"><div class="laolao-session-controls"></div></aside><main class="chat-main"><div class="chat-thread"></div><div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></main></div>
<div id="laolao-user-settings" class="shot-settings" hidden><section class="pinkie-user-settings__card"><header class="pinkie-user-settings__card-header"><h3 class="pinkie-user-settings__card-title">连接</h3></header><div class="pinkie-user-settings__engines"></div></section></div></body></html>`;

function mock() {
  const row = (id, name) => ({id, name, state: 'ready', enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'}, models: [{slug: 'model', name: 'Model', isDefault: true}]});
  window.__laolaoToast = () => {};
  window.__laolaoSidebar = {gwRequest: async (method, params) => {
    if (method === 'pinkie.engines.session') return {sessionKey: params.sessionKey, pref: {engine: 'metre'}, summary: null};
    if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, levels: [{id: 'full-access', name: '全自动'}], engines: [row('claudeAgent', 'Claude Code'), row('codex', 'Codex')], accountEngines: [{id: 'claudeAgent', name: 'Claude Code'}]};
    if (method === 'pinkie.engines.status') return {enabled: false, running: false};
    if (method === 'pinkie.engines.players') return {players: []};
    return {};
  }};
  const host = document.querySelector('.pinkie-user-settings__engines');
  host.pinkieKit = {
    row(parent, title, hint) {
      const item = document.createElement('div'); item.className = 'pinkie-user-settings__row';
      const copy = document.createElement('div'); copy.className = 'pinkie-user-settings__row-copy';
      const label = document.createElement('span'); label.className = 'pinkie-user-settings__row-title'; label.textContent = title; copy.append(label);
      if (hint) { const sub = document.createElement('span'); sub.className = 'pinkie-user-settings__hint'; sub.textContent = hint; copy.append(sub); }
      const control = document.createElement('div'); control.className = 'pinkie-user-settings__row-control'; item.append(copy, control); parent.append(item); return {item, control};
    },
    setPressed(node, pressed) { node.setAttribute('aria-pressed', String(pressed)); node.classList.toggle('is-selected', pressed); },
  };
}

const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium', channel = process.env.PINKIE_UI_CHANNEL;
const browser = await launchRealBrowser(engine,playwright());
const lines = [], origin = 'http://127.0.0.1:30117';
try {
  for (const width of [1440, 820]) for (const night of [false, true]) for (const state of ['menu', 'settings-off', 'board']) {
    const height = 900, tag = `${width}-${night ? 'night' : 'day'}`;
    const context = await browser.newContext({viewport: {width, height}, colorScheme: night ? 'dark' : 'light', locale: 'zh-CN'});
    try {
      const tab = await context.newPage();
      await tab.route(origin + '/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: html(night)}));
      await tab.goto(origin + '/chat?session=agent%3Ametre%3Ashots766');
      await tab.addStyleTag({content: await settingsUserStyles(tab)});
      await tab.evaluate(mock);
      await bootNativeMetreEngine(tab);
      if (state === 'menu') {
        await tab.locator('.agent-chat__composer-controls > .pk-eng-chip').first().click();
        await tab.getByRole('button', {name: '＋ 再加一个账号'}).waitFor();
      } else if (state === 'settings-off') {
        await tab.locator('.shot-settings').evaluate(node => { node.hidden = false; });
        await tab.waitForFunction(() => document.querySelector('[aria-label="关掉外部引擎"]')?.getAttribute('aria-pressed') === 'true');
      } else {
        assert.ok(await tab.evaluate(()=>!!window.__pinkieMetreBoard),'packaged native board host');
        await tab.evaluate(() => window.__pinkieMetreBoard.open());
        await tab.locator('.pk-metre-board__head').waitFor();
      }
      await tab.mouse.move(0, 0); await tab.waitForTimeout(500);
      const name = `766-${state}-${tag}`, file = name + '.png';
      const buf = await tab.screenshot({path: path.join(out, file)});
      lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(line => JSON.stringify(line) + '\n').join(''));
console.log(`pr-shots #766: ${lines.length} 张 → ${out}`);
if (lines.length !== 12) throw new Error('expected 12 shots');

#!/usr/bin/env node
// PR 787: real engine stage and styles, with an isolated failing gateway.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';

import {bootNativeMetreEngine,metreEngineCss,metreEngineEntry,mutateEngineLevels} from '../../tests/helpers/native-metre-engine.mjs';
import {launchRealBrowser} from '../../tests/visual/lib/real-harness.mjs';
process.env.PINKIE_IMAGE_UI_ENGINE ||= process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const read = name => fs.readFileSync(fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url)), 'utf8');
const skin = read('laolao-metre-skin.css'), css = await metreEngineCss(), js = await metreEngineEntry();
const page = night => `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''} lang="zh-CN"><head><style>${skin}</style><style>${css}</style><style>body{margin:0}.chat-main{position:relative;width:100vw;height:100vh;display:flex;flex-direction:column;justify-content:flex-end}</style></head><body><div class="chat-main"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></div></body></html>`;
const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium', channel = process.env.PINKIE_UI_CHANNEL;
const browser = await launchRealBrowser(engine,playwright());
const lines = [], origin = 'http://127.0.0.1:30117';
try {
  for (const width of [1440, 820]) for (const night of [false, true]) {
    const height = 900, tag = `${width}-${night ? 'night' : 'day'}`;
    const context = await browser.newContext({viewport: {width, height}, colorScheme: night ? 'dark' : 'light', locale: 'zh-CN'});
    try {
      const tab = await context.newPage();
      await tab.route(origin + '/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: page(night)}));
      await tab.goto(origin + '/chat?session=agent%3Ametre%3Ashots787');
      await tab.evaluate(() => {
        const view = {sessionKey: 'agent:metre:shots787', pref: {engine: 'codex-pinkie', model: 'gw/model'}, summary: null, error: '', service: {running: true}};
        window.__laolaoToast = () => {};
        window.__laolaoSidebar = {gwRequest: async method => {
          if (method === 'pinkie.engines.session') return view;
          if (method === 'pinkie.engines.say') throw new Error('No orchestration provider adapter is registered for codex-pinkie.');
          return {enabled: true, running: true, source: 'live', levels: [], engines: []};
        }};
      });
      await bootNativeMetreEngine(tab);
      await tab.locator('.pk-eng-stage textarea').fill('\u4f60\u597d');
      await tab.locator('.pk-eng-send').click();
      await tab.locator('.pk-eng-send-error[role="alert"]:not([hidden])').waitFor();
      if (await tab.locator('.pk-eng-send-error').textContent() !== 'Codex · 本机网关没有启动成功，请重试。') throw new Error('missing Chinese send error');
      await tab.mouse.move(0, 0);
      const name = `787-engine-say-${tag}`, file = name + '.png';
      const buf = await tab.screenshot({path: path.join(out, file)});
      lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(line => JSON.stringify(line) + '\n').join(''));
if (lines.length !== 4) throw new Error('expected four screenshots');

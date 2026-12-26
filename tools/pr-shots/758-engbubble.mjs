#!/usr/bin/env node
// 隔离网关夹具：外部引擎失败卡片与用户气泡，日夜 × 宽窄 × 详情开合。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';
import {summarizeProjection} from '../../services/mode-architecture/engines-bridge.mjs';

import {bootNativeMetreEngine,metreEngineCss,metreEngineEntry,mutateEngineLevels} from '../../tests/helpers/native-metre-engine.mjs';
import {launchRealBrowser} from '../../tests/visual/lib/real-harness.mjs';
process.env.PINKIE_IMAGE_UI_ENGINE ||= process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const read = name => fs.readFileSync(fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url)), 'utf8');
const css = await metreEngineCss(), skin = read('laolao-metre-skin.css'), js = await metreEngineEntry();
const page = night => `<!doctype html><html lang="zh-CN" data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''}><head><style>${skin}</style><style>${css}</style><style>body{margin:0}.chat-main{position:relative;width:100vw;height:100vh;display:flex;flex-direction:column;justify-content:flex-end}</style></head><body><div class="chat-main"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__composer-controls" style="display:flex;padding:12px"><div class="pinkie-chip pinkie-baton"></div></div></div></body></html>`;
const note = '【Metre · 派活说明】示例内部说明（不是真令牌）\n这张令牌只在这段对话里有效，不要写进文件或发给别人。\n\n你好，请帮我看看这个问题。';
const summary = summarizeProjection({thread:{id:'t', modelSelection:{instanceId:'codex-pinkie',model:'mm/aws-quick/claude-opus-5-5'}}, runs:[{id:'r',ordinal:1,status:'running',startedAt:new Date(Date.now()-12000).toISOString()}], turnItems:[
  {id:'u',ordinal:1,type:'user_message',text:note},
  {id:'e',ordinal:2,type:'error',status:'completed',failure:{class:'provider_error',message:'unexpected status 502 Bad Gateway: fetch failed, url: http://127.0.0.1:14615/v1/responses'}}]});
const view = {sessionKey:'agent:metre:shots758',pref:{engine:'codex-pinkie',model:'mm/aws-quick/claude-opus-5-5',threadId:'t'},summary,service:{running:true}};
const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium', channel = process.env.PINKIE_UI_CHANNEL;
const browser = await launchRealBrowser(engine,playwright());
const lines = [], origin = 'http://127.0.0.1:30117';
try {
  for (const width of [1440, 820]) for (const night of [false,true]) {
    const height = 900, tag = `${width}-${night ? 'night' : 'day'}`;
    const context = await browser.newContext({viewport:{width,height},colorScheme:night?'dark':'light',locale:'zh-CN'});
    try {
      const tab = await context.newPage();
      await tab.route(origin + '/**', route => route.fulfill({contentType:'text/html',body:page(night)}));
      await tab.goto(origin + '/chat?session=agent%3Ametre%3Ashots758');
      await tab.evaluate(value => {
        window.__laolaoToast = () => {};
        window.__laolaoSidebar = {gwRequest: async method => method === 'pinkie.engines.session' ? value : {enabled:true,running:true,levels:[],engines:[]}};
      }, view);
      await bootNativeMetreEngine(tab);
      await tab.locator('.pk-eng-row--error').waitFor({timeout:15000});
      if (await tab.locator('.pk-eng-row--you').innerText() !== '你好，请帮我看看这个问题。') throw Error('用户气泡不正确');
      if (await tab.locator('.pk-eng-live .cle-status b').innerText() !== '没奏成') throw Error('失败状态未结束');
      for (const state of ['closed','open']) {
        if (state === 'open') await tab.locator('.pk-eng-detail summary').click();
        await tab.mouse.move(0,0);
        const name = `758-engbubble-${tag}-${state}`, file = name + '.png';
        const buf = await tab.screenshot({path:path.join(out,file),animations:'disabled',caret:'hide'});
        lines.push({name,file,os:process.platform,browser:engine,width,height,bytes:buf.length,sha256:crypto.createHash('sha256').update(buf).digest('hex')});
      }
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
fs.appendFileSync(path.join(out,'shots.jsonl'),lines.map(line => JSON.stringify(line)+'\n').join(''));
if (lines.length !== 8) throw Error(`截图数量错误：${lines.length}`);
console.log(`pr-shots #758: ${lines.length} 张 → ${out}`);

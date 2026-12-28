import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {word,pdf} from './helpers/delivery-docs.mjs';
import {fileURLToPath} from 'node:url';
import {ArtifactStore, registerArtifacts} from '../services/mode-architecture/artifacts.mjs';
import {FileDeliveryTracker} from '../services/mode-architecture/file-delivery.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {controlAssets} from '../tools/study-desk/control-assets.mjs';

const key = 'agent:metre:dashboard:example';
const fixture = t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'output-')));
  t.after(() => fs.rmSync(root,{force:true,recursive:true}));
  const workspaceDir = path.join(root,'workspace');
  fs.mkdirSync(workspaceDir);
  return {root, workspaceDir, ctx:{sessionKey:key, workspaceDir, runId:'turn1',toolCallId:'tool1'}};
};

test('命令只给交付过的作品补版本；只读、失败、目录外及临时会话不记', t => {
  const {root, workspaceDir, ctx} = fixture(t);
  const hooks = {};
  const store = registerArtifacts({on(name,fn){hooks[name]=fn;}, registerGatewayMethod(){}},
    {root:path.join(root,'works'), stateDir:root, home:root});
  const put = (name, data = 'output') => fs.writeFileSync(path.join(workspaceDir,name),data);
  for (const name of ['existing.md','报告 初稿.docx','图像 1.png','failed.pdf']) put(name, 'first');
  store.recordDelivery({files:['existing.md','报告 初稿.docx','图像 1.png','failed.pdf'].map(name => path.join(workspaceDir,name)), sessionKey:key});
  const event = {toolName:'exec',params:{command:'python script.py existing.md "报告 初稿.docx" ../outside.md 新图.png'}};
  hooks.before_tool_call(event,ctx);
  put('报告 初稿.docx'); put('../outside.md'); put('图像 1.png'); put('新图.png');
  const later = new Date(Date.now()+1000);
  fs.utimesSync(path.join(workspaceDir,'图像 1.png'),later,later);
  hooks.after_tool_call({...event,result:{content:[{text:'MEDIA:"图像 1.png"'}]}},ctx);
  for (const [name, change, result] of [
    ['failed.pdf', {}, {exitCode:1}],
    ['temp.md',{sessionKey:'agent:main:dashboard:temp-0f8fad5b-d9cb-469f-a165-70867728950e'},{}],
  ]) {
    const call = {toolName:'exec_command',params:{cmd:'export '+name}};
    hooks.before_tool_call(call,{...ctx,...change}); put(name);
    hooks.after_tool_call({...call,result},{...ctx,...change});
  }
  const list = store.list({sessionKey:key, mode:'metre'}).items;
  assert.deepEqual(Object.fromEntries(list.map(i=>[i.title,i.total])), {'报告 初稿.docx':2,'图像 1.png':2,'existing.md':1,'failed.pdf':1});
});

test('已验证的用户交付按回合归档，普通聊天链接和敏感路径不能读取', t => {
  const {root,ctx} = fixture(t);
  const store = new ArtifactStore(path.join(root,'works'));
  const supervisor = {boundContext:()=>({sessionKey:key,ctx}), turns:new Map([[key,{startedAt:Date.now()-2000}]])};
  const tracker = new FileDeliveryTracker({homeDirectory:root,supervisor,onDelivery:r=>store.recordDelivery(r)});
  tracker.noteTurn({prompt:'写报告'},ctx);
  const output = path.join(root,'测试 1.md'), other = path.join(root,'old.md');
  fs.writeFileSync(output,'# Report'); fs.writeFileSync(other,'old');
  tracker.afterTool({toolName:'write',params:{path:output}},ctx);
  const reply = '[报告](' + output.replaceAll('\\','/').replace(' ','%20') + ')';
  tracker.approve(reply+'\n' + other,tracker.record({},ctx));
  assert.deepEqual(store.list({mode:'metre'}).items.map(i=>i.title),['测试 1.md']);
  tracker.afterTool({toolName:'write',params:{path:other}},ctx);
  const explicit = tracker.approve('已完成\nMEDIA:' + other,tracker.record({},ctx));
  assert.deepEqual(explicit, [other]);
  assert.equal(store.list({mode:'metre'}).items.length,2);
});

test('大图片分块预览绑定历史版本，切换版本不能串图', t => {
  const {root,ctx} = fixture(t);
  const store = new ArtifactStore(path.join(root,'works'));
  const file = path.join(root,'big.png'), original = Buffer.alloc(5*1024*1024+1,0x63);
  fs.writeFileSync(file,original);
  const {id} = store.record({...ctx,file});
  const first = store.read(id);
  assert.ok(first.next && first.data.length <= 524288);
  fs.writeFileSync(file,'changed');
  store.record({...ctx,file,sessionKey:'agent:main:dashboard:other'});
  const chunks = [first.data];
  let offset = first.next;
  while (offset) {
    const part = store.read(id,first.v,offset);
    chunks.push(part.data);
    offset = part.next;
  }
  assert.ok(original.equals(Buffer.from(chunks.join(''),'base64')));
  assert.throws(()=>store.read(id,1,-1),/无效/);
});

test('真实浏览器：聊天大图、Word 表格、Markdown 和 PDF 翻页，作品库同一份文件直接预览', async t => {
  const {root,ctx} = fixture(t);
  const store = new ArtifactStore(path.join(root,'works'));
  const sources = {
    '图.svg':Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="700" height="240"><rect width="700" height="240" fill="red"/></svg>'),
    '报告.docx':word(), '总结.md':Buffer.from('# 测试标题\n\n![外链](https://example.invalid/tracker)'), '文档.pdf':pdf(),
  };
  for (const [name,data] of Object.entries(sources)) {
    const file = path.join(root,name); fs.writeFileSync(file,data); store.record({...ctx,file});
  }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'webkit';
  const browser = engine === 'msedge' ? await playwright().chromium.launch({headless:true, channel:'msedge'})
    : await playwright()[engine].launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  const {root: controlRoot} = await controlAssets();
  const productUi = fileURLToPath(new URL('../ui/',import.meta.url));
  const fixtureHtml = '<!doctype html><html data-pinkie-platform="windows" data-laolao-mode="metre"><meta charset="utf-8"><body><openclaw-chat-pane active><div class="chat-thread-inner"><div class="chat-group user"><time datetime="2024-01-01"></time></div><div class="chat-group assistant"><div class="chat-bubble">已完成</div></div></div></openclaw-chat-pane></body>';
  // Service worker registration and worker fetches do not reliably traverse
  // Playwright page routes. Serve the real native and Product resources on an
  // isolated loopback server instead, including the worker's root precache.
  const mime = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json',
    '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp',
    '.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm','.ico':'image/x-icon'};
  const bootstrapPaths = new Set(['/control-ui-config.json','/__openclaw/control-ui-config.json','/__openclaw__/control-ui-config.json']);
  const startupRequests = [];
  const server = http.createServer((req,res)=>{
    const pathname = new URL(req.url,'http://127.0.0.1').pathname;
    if (pathname==='/' || pathname==='/chat') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}); return res.end(fixtureHtml);
    }
    if (bootstrapPaths.has(pathname) || ['/laolao-stats.json','/laolao-quota.json'].includes(pathname)) {
      const payload = bootstrapPaths.has(pathname)
        ? {basePath:'',assistantName:'碧琪',assistantAvatar:'/laolao-mode-chat-hd.png',assistantAgentId:'main'}
        : null;
      startupRequests.push(pathname);
      res.writeHead(200,{'Content-Type':'application/json'}); return res.end(JSON.stringify(payload));
    }
    // Control UI /assets and public files first; Product-only vendor scripts
    // remain under injections, with the same /assets/... fallback as the native harness.
    for (const base of [controlRoot,path.join(productUi,'injections'),productUi,path.join(productUi,'assets')]) {
      const file = path.resolve(base,'.'+pathname);
      if (!file.startsWith(path.resolve(base)+path.sep) || !fs.statSync(file,{throwIfNoEntry:false})?.isFile()) continue;
      if (pathname==='/sw.js') startupRequests.push(pathname);
      res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});
      return res.end(fs.readFileSync(file));
    }
    res.writeHead(404,{'Content-Type':'text/plain'}); res.end('Not Found');
  });
  t.after(()=>new Promise(resolve=>{server.closeAllConnections?.(); server.close(resolve);}));
  await new Promise((resolve,reject)=>{server.once('error',reject); server.listen(0,'127.0.0.1',resolve);});
  const origin = 'http://127.0.0.1:'+server.address().port;
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!==origin) { errors.push(url.hostname); return route.abort(); }
    return route.continue();
  });
  await page.exposeFunction('readWork',(method,p)=>{
    if(method==='pinkie.artifacts.read')return store.read(p.id,p.v,p.offset);
    if(method==='pinkie.artifacts.get')return store.get(p.id);
    if(method==='pinkie.artifacts.list')return store.list(p);
    return {ok:true,sessions:[]};
  });
  await page.goto(origin+'/chat?session='+key);
  await page.evaluate(sessionKey=>{
    window.__laolaoSidebar={mode:'metre',gwRequest:window.readWork};
    // Native artifact ownership scopes rendering to the active pane's history.
    document.querySelector('openclaw-chat-pane').state = {sessionKey,chatMessages:[]};
  },key);
  await bootControlUi(page, () => window.Pinkie?.outputPreview && window.PinkieArtifacts);
  const cards = page.locator('.pinkie-file-card');
  await page.waitForFunction(()=>document.querySelector('.pinkie-output-stage img')?.naturalWidth===700);
  assert.equal(await cards.count(),4);
  assert.ok((await page.locator('.pinkie-output-stage img').boundingBox()).width>400);
  const open = title => cards.filter({hasText:title}).locator('.pinkie-file-card__name').click();
  // 图片铺大图；其余文件是一行链接，不在聊天里铺封面和内容。
  assert.deepEqual((await page.locator('.pinkie-link-file .pinkie-file-card__name').allInnerTexts()).sort(),['总结.md','报告.docx','文档.pdf'].sort());
  assert.equal(await page.locator('.pinkie-link-file .pinkie-cover, .pinkie-link-file canvas, .pinkie-link-file img').count(),0);
  await open('报告.docx');
  await page.locator('.pinkie-doc-preview').getByText('表格测试',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await open('总结.md');
  await page.locator('.pinkie-doc-preview h1').getByText('测试标题',{exact:true}).waitFor();
  assert.equal(await page.locator('.pinkie-doc-preview img').count(),0);
  await page.keyboard.press('Escape');
  await cards.filter({hasText:'文档.pdf'}).locator('.pinkie-file-card__name').press('Enter');
  const firstPage = page.locator('canvas[aria-label*="第 1 页"]');
  await firstPage.waitFor();
  await page.waitForFunction(el => el.getContext('2d').getImageData(10,el.height-10,1,1).data[0] < 30, await firstPage.elementHandle());
  await page.getByText('下一页',{exact:true}).click();
  await page.locator('canvas[aria-label*="第 2 页"]').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{window.PinkieArtifacts.open();});
  await page.locator('.pinkie-art-grid').getByText('报告.docx',{exact:true}).first().click();
  await page.locator('.pinkie-doc-preview').getByText('正文测试',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(b64=>{
    window.PinkieArtifacts.close();
    window.materialCalls=[];
    window.pywebview={api:{preview_material:async payload=>{window.materialCalls.push(payload); return {ok:true,src:'data:application/octet-stream;base64,'+b64};}}};
    const link=document.createElement('a');
    link.href='file:///C:/Users/test/word%20doc.docx'; link.textContent='打开 Word';
    document.querySelector('.chat-bubble').append(link);
  },word().toString('base64'));
  await page.getByText('打开 Word').click();
  try { await page.locator('.laolao-material-preview td').waitFor(); }
  catch (error) {
    t.diagnostic(JSON.stringify(await page.evaluate(() => ({calls:window.materialCalls,platform:document.documentElement.dataset.pinkiePlatform,panel:document.querySelector('.laolao-material-preview')?.outerHTML.slice(0,1000),material:!!window.Pinkie?.materialPreview,toast:document.querySelector('#laolao-material-preview-toast')?.textContent}))));
    throw error;
  }
  t.diagnostic('Native startup routes served: '+[...new Set(startupRequests)].sort().join(', '));
  assert.deepEqual(errors,[]);
});

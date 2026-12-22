import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateRawSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {ArtifactStore, registerArtifacts} from '../services/mode-architecture/artifacts.mjs';
import {FileDeliveryTracker} from '../services/mode-architecture/file-delivery.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

const key = 'agent:metre:dashboard:example';
const fixture = t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'output-')));
  t.after(() => fs.rmSync(root,{force:true,recursive:true}));
  const workspaceDir = path.join(root,'workspace');
  fs.mkdirSync(workspaceDir);
  return {root, workspaceDir, ctx:{sessionKey:key, workspaceDir, runId:'turn1',toolCallId:'tool1'}};
};

test('命令生成的文件进入作品库；只读、失败、目录外及临时会话不收录', t => {
  const {root, workspaceDir, ctx} = fixture(t);
  const hooks = {};
  const store = registerArtifacts({on(name,fn){hooks[name]=fn;}, registerGatewayMethod(){}},
    {root:path.join(root,'works'), stateDir:root, home:root});
  const put = name => fs.writeFileSync(path.join(workspaceDir,name),'output');
  put('existing.md');
  const event = {toolName:'exec',params:{command:'python script.py existing.md "报告 初稿.docx" ../outside.md'}};
  hooks.before_tool_call(event,ctx);
  put('报告 初稿.docx'); put('../outside.md'); put('图像 1.png');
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
  assert.deepEqual(list.map(i=>i.title).sort(),['图像 1.png','报告 初稿.docx']);
  assert.ok(list.every(i=>i.versions[0].sessionKey === key));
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
  assert.deepEqual(explicit.files, [], '已经有 MEDIA 的回复不重复附加文件');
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

function word() {
  const xml = Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>正文测试</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格测试</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
  const zip = deflateRawSync(xml), name = Buffer.from('word/document.xml');
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8,8); local.writeUInt16LE(name.length,26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(8,10); central.writeUInt32LE(zip.length,20);
  central.writeUInt32LE(xml.length,24); central.writeUInt16LE(name.length,28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1,10); end.writeUInt32LE(30+name.length+zip.length,16);
  return Buffer.concat([local,name,zip,central,name,end]);
}

function pdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    ...[1,2].map(()=> '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 120] /Resources << >> /Contents 5 0 R >>'),
    '<< /Length 22 >>\nstream\n0 0 1 rg 0 0 40 40 re f\nendstream'];
  let text = '%PDF-1.4\n';
  const entries = objects.map((body,i) => {
    const offset = text.length;
    text += (i+1)+' 0 obj\n'+body+'\nendobj\n';
    return String(offset).padStart(10,'0')+' 00000 n \n';
  });
  return Buffer.from(text+'xref\n0 6\n0000000000 65535 f \n'+entries.join('')+
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+text.length+'\n%%EOF');
}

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
  const browser = await playwright()[engine].launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  const dir = fileURLToPath(new URL('../ui/injections/',import.meta.url));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.hostname!=='127.0.0.1') { errors.push(url.hostname); return route.abort(); }
    if (url.pathname==='/chat') return route.fulfill({contentType:'text/html',body:'<!doctype html><html data-pinkie-platform="windows" data-laolao-mode="metre"><meta charset="utf-8"><body><openclaw-chat-pane active><div class="chat-thread-inner"><div class="chat-group user"><time datetime="2024-01-01"></time></div><div class="chat-group assistant"><div class="chat-bubble">已完成</div></div></div></openclaw-chat-pane></body>'});
    const file = path.join(dir,url.pathname);
    if(!file.startsWith(dir)||!fs.existsSync(file))return route.abort();
    return route.fulfill({path:file,contentType:file.endsWith('js')?'text/javascript':undefined});
  });
  await page.exposeFunction('readWork',(method,p)=>{
    if(method==='pinkie.artifacts.read')return store.read(p.id,p.v,p.offset);
    if(method==='pinkie.artifacts.get')return store.get(p.id);
    if(method==='pinkie.artifacts.list')return store.list(p);
    return {ok:true,sessions:[]};
  });
  await page.goto('http://127.0.0.1:30295/chat?session='+key);
  await page.evaluate(()=>{window.__laolaoSidebar={mode:'metre',gwRequest:window.readWork};});
  for(const name of ['artifacts','output-preview','material-preview'])await page.addStyleTag({path:path.join(dir,'laolao-'+name+'.css')});
  for(const name of ['session-tools','output-preview','artifacts','material-preview'])await page.addScriptTag({path:path.join(dir,'laolao-'+name+'.js')});
  const cards = page.locator('.pinkie-file-card');
  await page.waitForFunction(()=>document.querySelector('.pinkie-output-stage img')?.naturalWidth===700);
  assert.equal(await cards.count(),4);
  assert.ok((await page.locator('.pinkie-output-stage img').boundingBox()).width>400);
  const open = title => cards.filter({hasText:title}).locator('.pinkie-file-card__name').click();
  const cover = title => page.getByRole('button',{name:'预览文件：'+title,exact:true});
  await cover('报告.docx').getByText('表格测试',{exact:true}).waitFor();
  await cover('总结.md').getByText('测试标题',{exact:true}).waitFor();
  assert.equal(await cover('总结.md').locator('img,a').count(),0);
  await cover('文档.pdf').locator('canvas').waitFor();
  await cards.filter({hasText:'文档.pdf'}).locator('.pinkie-file-card__meta').filter({hasText:'2 页'}).waitFor();
  assert.ok(await cover('文档.pdf').locator('canvas').evaluate(el => el.getContext('2d').getImageData(10,el.height-10,1,1).data[0] < 30));
  await cover('报告.docx').click();
  await page.locator('.pinkie-doc-preview').getByText('表格测试',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await open('总结.md');
  await page.locator('.pinkie-doc-preview h1').waitFor();
  await page.keyboard.press('Escape');
  await cover('文档.pdf').press('Enter');
  await page.locator('canvas[aria-label*="第 1 页"]').waitFor();
  await page.getByText('下一页',{exact:true}).click();
  await page.locator('canvas[aria-label*="第 2 页"]').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{window.PinkieArtifacts.open();});
  await page.locator('.pinkie-art-grid').getByText('报告.docx',{exact:true}).first().click();
  await page.locator('.pinkie-doc-preview').getByText('正文测试',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(b64=>{
    window.PinkieArtifacts.close();
    window.pywebview={api:{preview_material:async()=>({ok:true,src:'data:application/octet-stream;base64,'+b64})}};
    const link=document.createElement('a');
    link.href='file:///C:/Users/test/word%20doc.docx'; link.textContent='打开 Word';
    document.querySelector('.chat-bubble').append(link);
  },word().toString('base64'));
  await page.getByText('打开 Word').click();
  await page.locator('.laolao-material-preview td').waitFor();
  assert.deepEqual(errors,[]);
});

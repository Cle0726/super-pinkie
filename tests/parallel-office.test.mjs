import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,linkSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {controlPlan} from '../services/mode-architecture/parallel-control.mjs';
import {createLiveScreen} from '../services/mode-architecture/live-screen.mjs';
import {registerArtifacts} from '../services/mode-architecture/artifacts.mjs';

const entry=process.env.PINKIE_OPENCLAW_ENTRY;
const draft={action:'sheet_drafts',arguments:{input_file:'source.csv',channel:'qq',recipient:'姓名',template:'{{姓名}}：{{通知}}'},outputFile:'草稿.txt'};
const chat={action:'chat_sheet',arguments:{input_file:'chat.txt',channel:'wechat',layout:'lines'},outputFile:'汇总.xlsx'};
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'duet-office-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=name=>join(dir,name);
  const tool=createCuaComputerTool({workspaceDir:dir},undefined,{},new Proxy({},{
    get(){assert.fail('must not invoke desktop driver or HUD');}
  }));
  return {dir,file,run:(p=draft,signal)=>tool.execute('call',p,signal)};
}

test('explicit exports route to files; browser, negation and live clients do not',()=>{
  assert.match(controlPlan('把微信的报名.txt整理成Excel表格').hint,/chat_sheet/);
  assert.match(controlPlan('根据WPS导出的排班.csv帮我生成QQ草稿').hint,/sheet_drafts/);
  const both=controlPlan('把微信聊天记录.txt整理成名单.xlsx，再根据发言人生成QQ草稿');
  assert.match(both.hint,/chat_sheet.*sheet_drafts/);
  for(const prompt of ['打开微信看有没有消息','网页版的QQ聊天文本整理成表格','Excel如何把CSV文件生成微信草稿','只看QQ聊天文本不要整理成表格'])
    assert.notEqual(controlPlan(prompt)?.kind,'file');
});

test('single-pass templates preserve quoted lines, scalar tokens and evidence; replays do not deliver twice',async t=>{
  const {dir,file,run}=fixture(t);
  writeFileSync(file('source.csv'),'\ufeff姓名,通知\r\n甲,"出席,""东厅""\r\nA"\r\n乙,{{姓名}}$&');
  const hooks={};
  const store=registerArtifacts({on:(id,fn)=>{hooks[id]=fn;},registerGatewayMethod(){}},
    {root:file('history'),stateDir:dir,home:dir});
  const sessionKey='agent:main:phone';
  for(const created of [true,false]){
    const event={toolName:'computer',toolCallId:'t',params:draft};
    const ctx={sessionKey,workspaceDir:dir};
    hooks.before_tool_call(event,ctx);
    const result=await run();
    assert.equal(result.isError,false,JSON.stringify(result));
    assert.equal(result.details.created,created);
    assert.equal(result.details.sent,0);
    assert.doesNotMatch(JSON.stringify(result),/东厅|出席|甲/);
    hooks.after_tool_call({...event,result},ctx);
  }
  assert.equal(store.list({}).items[0]?.versions.length,1);
  assert.match(readFileSync(file('草稿.txt'),'utf8'),/甲：出席,"东厅"\nA[\s\S]+乙：\{\{姓名\}\}\$&/);
  writeFileSync(file('草稿.txt'),'人工内容');
  assert.equal((await run()).isError,true);
  assert.equal(readFileSync(file('草稿.txt'),'utf8'),'人工内容');
});

test('legacy Chinese CSV requires explicit opt-in; Unicode spreadsheet text preserves IDs',async t=>{
  const {file,run}=fixture(t);
  writeFileSync(file('source.csv'),Buffer.from('d0d5c3fb2ccda8d6aa0d0abcd72c414243','hex'));
  assert.equal((await run()).isError,true);
  assert.equal((await run({...draft,arguments:{...draft.arguments,encoding:'gb18030'}})).isError,false);
  assert.match(readFileSync(file('草稿.txt'),'utf8'),/甲：ABC/);
  for(const ext of ['tsv','txt']){
    writeFileSync(file('a.'+ext),Buffer.from('\ufeff姓名\t通知\n甲\t00018','utf16le'));
    assert.equal((await run({...draft,arguments:{...draft.arguments,input_file:'a.'+ext},outputFile:ext+'.txt'})).isError,false);
    assert.match(readFileSync(file(ext+'.txt'),'utf8'),/甲：00018/);
  }
});

test('malformed, ambiguous, changed, oversized or cancelled inputs never publish; no path aliases',async t=>{
  const {file,run,dir}=fixture(t);
  for(const text of ['','姓名,通知\n甲,"oops','姓名,通知\n甲,1,2','姓名,姓名\na,b','姓名,通知\n甲,',
    '姓名,通知\n甲,1\n甲,2','姓名,通知\nA,1\nＡ,2','姓名,通知\n甲,1\u202e','姓名,通知\n甲,"ok"oops',
    '姓名,通知\n'+'甲,通知\n'.repeat(501),'x'.repeat(1048577)]){
    writeFileSync(file('source.csv'),text);
    assert.equal((await run()).isError,true);
  }
  writeFileSync(file('source.csv'),'姓名,通知\n甲,ok');
  for(const a of [{input_file:'../source.csv'},{input_file:'x:source.csv'},{send:true},{channel:'qq-chat'},
    {recipient:'QQ'},{template:'{{不存在}}'},{template:'{{姓名}'}])
    assert.equal((await run({...draft,arguments:{...draft.arguments,...a}})).isError,true);
  assert.equal((await run(draft,AbortSignal.abort())).isError,true);
  linkSync(file('source.csv'),file('alias.csv'));
  assert.equal((await run()).isError,true);
  assert.deepEqual(readdirSync(dir).sort(),['alias.csv','source.csv']);
});

test('no implicit sender for malformed chats; no live desktop session even while watching',async t=>{
  const {file,run}=fixture(t);
  for(const [layout,txt] of [['lines','无冒号'],['timestamp','第一行没有名字'],['timestamp','姓名 2026-12-21 09:30'],
    ['lines','甲 2026-12-21 09:30\n消息正文'],['timestamp','[2026-12-21 09:30] 甲: ok\n[2026-12-21 10:30] ???']]){
    writeFileSync(file('chat.txt'),txt);
    assert.equal((await run({...chat,arguments:{...chat.arguments,layout}})).isError,true);
    assert.equal(existsSync(file(chat.outputFile)),false);
  }
  const session='agent:main:phone';
  const live=createLiveScreen({browserShot:async t=>t.tabId,worker:{async run(job){
    assert.equal(job.op,'encode');return {data:job.pngBase64,hash:job.pngBase64};
  }}});
  await live.gate('app_browser',{action:'snapshot',tabId:'original'},session,'browser');
  for(const params of [chat,draft]){
    await live.gate('computer',params,session,'file');
    live.finished('computer',session,params,true,{},'file');
    assert.equal((await live.frame({source:'desktop'},{who:'phone'})).data,'original');
  }
});

test('real core XLSX: fixed strings only, atomic concurrent requests, changed input aborts', {skip:!entry},async t=>{
  const {file,run}=fixture(t);
  writeFileSync(file('chat.txt'),'甲：=1+1\n乙：0012\n甲：A&B<>');
  const pending=run(chat);
  writeFileSync(file('chat.txt'),'甲：=1+1\n乙：0012\n甲：A&B<>\n丙：@test');
  assert.equal((await pending).isError,true);
  assert.equal(existsSync(file(chat.outputFile)),false);
  const pair=await Promise.all([run(chat),run(chat)]);
  assert.deepEqual(pair.map(r=>r.details.created).sort(),[false,true]);
  const z=await createRequire(entry)('jszip').loadAsync(readFileSync(file(chat.outputFile)));
  assert.equal(Object.keys(z.files).length,5);
  const sheet=await z.file('xl/worksheets/sheet1.xml').async('string');
  assert.doesNotMatch(sheet,/<f[ >]|hyperlink/);
  assert.match(sheet,/inlineStr.*=1\+1.*0012.*A&amp;B&lt;&gt;.*@test/);
});

test('Windows XLSX reader accepts plain data and refuses ambiguous, hidden or computed rows before publication',
  {skip:!entry||process.platform!=='win32',timeout:55_000},async t=>{
    const {file,run}=fixture(t);
    assert.match(controlPlan('用WPS的报名.xlsx为QQ生成逐人草稿').hint,/sheet_drafts/);
    writeFileSync(file('chat.txt'),'甲：00123\n乙：=1+2');
    assert.ok((await run(chat)).details.created);
    const input_file=chat.outputFile;
    const p={...draft,arguments:{...draft.arguments,input_file,recipient:'发言人',template:'{{发言人}}:{{消息}}'}};
    const original=readFileSync(file(input_file));
    assert.equal((await run(p)).details.count,2);
    assert.match(readFileSync(file(p.outputFile),'utf8'),/甲:00123[\s\S]+乙:=1\+2/);
    const z=await createRequire(entry)('jszip').loadAsync(original);
    const sheet='xl/worksheets/sheet1.xml',book='xl/workbook.xml';
    const xml=await z.file(sheet).async('string'),meta=await z.file(book).async('string');
    const outputFile='refused.txt';
    for(const [part,content,reason] of [
      [sheet,xml.replace('<row r="2"','<row hidden="1" r="2"'),/隐藏/],
      [sheet,xml.replace('<cols><col ','<cols><col hidden="true" '),/隐藏/],
      [sheet,xml.replace('<sheetData>','<mergeCells/><sheetData>'),/复杂/],
      [sheet,xml.replace('<is>','<f>1+1</f><is>'),/复杂/],
      [sheet,xml.replace('<row r="2"','<row r="4"'),/连续/],
      [sheet,xml.replace('<worksheet ','<!DOCTYPE worksheet><worksheet '),/安全读取/],
      [book,meta.replace('</sheets>','<sheet name="二" sheetId="2" r:id="rId2"/></sheets>'),/一张可见/],
    ]){
      assert.notEqual(content,part===sheet?xml:meta);
      z.file(part,content);
      writeFileSync(file(input_file),await z.generateAsync({type:'nodebuffer'}));
      z.file(part,part===sheet?xml:meta);
      const result=await run({...p,outputFile});
      assert.equal(result.isError,true);
      assert.match(result.details.error,reason);
      assert.equal(existsSync(file(outputFile)),false);
    }
    writeFileSync(file(input_file),original);
    const controller=new AbortController();
    const running=run({...p,outputFile},controller.signal);
    controller.abort();
    assert.equal((await running).isError,true);
    assert.equal(existsSync(file(outputFile)),false);
  });

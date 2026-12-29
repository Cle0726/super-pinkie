import './fixtures/enable-pc-duet.mjs';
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

const compareArgs={input_file:'报名.csv',key:'编号',other_file:'场次.tsv',other_key:'学号',
  mapping:[{from:'分组',to:'分组'},{from:'地点',to:'场地'}]};
function reconcileLab(t){
  const fixtureRoot=fixture(t);
  const {file}=fixtureRoot;
  writeFileSync(file('报名.csv'),'姓名,编号,分组,场地\n张甲,001,甲组,\n王乙,02,,西厅\n李丙,1,丙组,南厅');
  writeFileSync(file('场次.tsv'),'学号\t地点\t分组\n02\t西厅\t乙组\n001\t东厅\t甲组\n003\t北厅\t丁组');
  return fixtureRoot;
}
test('sheet preview is local and only reports counts; exact keys, not row position or numeric joins',async t=>{
  const {file,run,dir}=reconcileLab(t);
  for(const action of ['sheet_compare','sheet_fill']){
    const reply=await run({action,arguments:{...compareArgs,preview_only:true}});
    assert.equal(reply.isError,false,JSON.stringify(reply.details));
    const r=reply.details;
    assert.deepEqual([r.onlyMain,r.onlyOther,r.matchedRows,r.fillable,r.conflicts,r.created,r.sent],[1,1,2,2,0,false,0]);
    assert.doesNotMatch(JSON.stringify(reply),/张甲|王乙|西厅|003|甲组/);
  }
  assert.equal(readdirSync(dir).length,2);
  assert.ok(!existsSync(file('输出.xlsx')));
  assert.match(controlPlan('请对比两份表 报名.csv 和 场次.tsv 的差异').hint,/sheet_compare/);
  assert.match(controlPlan('只检查报名.csv，找不同').hint,/此次不写入/);
  assert.equal(controlPlan('帮我在在线表格对比两份报名.xlsx').kind,'web');
  assert.match(controlPlan('用人员.xlsx 补齐表格').hint,/sheet_fill/);
  assert.match(controlPlan('在任务.xlsx 调整顺序，移动整行').hint,/sheet_move/);
  assert.doesNotMatch(controlPlan('在浏览器网页打开 文件.xlsx 核对两张表').hint,/sheet_compare/);
});
test('duplicate keys, conflicts, whitespace and ambiguous column mappings fail closed',async t=>{
  const {file,run,dir}=reconcileLab(t);
  const request=(patch={})=>run({action:'sheet_fill',arguments:{...compareArgs,...patch},outputFile:'输出.xlsx'});
  for(const patch of [{key:'姓名',other_key:'不存在'},{other_file:'报名.csv'},{other_file:'..\\场次.tsv'},
      {mapping:[{from:'分组',to:'编号'}]}, {mapping:[{from:'分组',to:'分组'},{from:'地点',to:'分组'}]},
      {preview_only:true},{mapping:[]},{guess:true}])assert.ok((await request(patch)).isError);
  for(const text of ['02\t西厅\t乙组\n02\t东厅\t甲组',' 02\t西厅\t乙组','\t东厅\t甲组','02\t东厅\t乙组']){
    writeFileSync(file('场次.tsv'),'学号\t地点\t分组\n'+text);
    assert.ok((await request()).isError);
  }
  const conflict=await request();
  assert.equal(conflict.details.conflicts,1);
  assert.equal(conflict.details.fillable,1);
  assert.deepEqual(readdirSync(dir).sort(),['场次.tsv','报名.csv'].sort());
});
const reorderArgs={input_file:'报名.csv',key:'编号',move_keys:['1','02'],before_key:'001'};
test('move checks the entire selection, a single anchor, cancellation, and source mutation',async t=>{
  const {file,run}=reconcileLab(t);
  const move=(patch={},signal)=>run({action:'sheet_move',outputFile:'新表.xlsx',arguments:{...reorderArgs,...patch}},signal);
  for(const patch of [{before_key:'1'},{before_key:'missing'},{after_key:'001'},{move_keys:[1]},{move_keys:['02','02']},
      {move_keys:[]},{move_keys:['02','003']},{before_key:null}])assert.ok((await move(patch)).isError);
  assert.ok((await move({},AbortSignal.abort())).isError);
  const changing=move();
  writeFileSync(file('报名.csv'),'编号,姓名\n007,新人');
  assert.ok((await changing).isError);
  assert.equal(existsSync(file('新表.xlsx')),false);
});
test('compare → fill → move → draft roundtrip uses the real Windows reader without opening Excel or overwriting',
 {skip:!entry||process.platform!=='win32'},async t=>{
  const {file,run}=reconcileLab(t);
  const original=readFileSync(file('报名.csv'));
  const compare={action:'sheet_compare',outputFile:'差异.xlsx',arguments:compareArgs};
  const fill={action:'sheet_fill',outputFile:'补齐.xlsx',arguments:compareArgs};
  const move={action:'sheet_move',outputFile:'调整.xlsx',arguments:{...reorderArgs,input_file:'补齐.xlsx'}};
  const xml=async name=>(await createRequire(entry)('jszip').loadAsync(readFileSync(file(name)))).file('xl/worksheets/sheet1.xml').async('string');
  const diff=await run(compare);
  assert.equal(diff.details.count,4,JSON.stringify(diff.details));
  const report=await xml(compare.outputFile);
  assert.match(report,/可补空白/);
  assert.match(report,/仅主表/);
  assert.match(report,/仅对照表/);
  assert.equal((await run(fill)).details.filled,2);
  const moved=await run(move);
  assert.equal(moved.details.count,3,JSON.stringify(moved.details));
  assert.equal((await run(move)).details.created,false);
  const drafts=await run({action:'sheet_drafts',outputFile:'未发送.txt',arguments:{input_file:'调整.xlsx',
    recipient:'姓名',channel:'qq',template:'{{姓名}}：{{编号}} {{分组}} {{场地}}'}});
  assert.ok(!drafts.isError,JSON.stringify(drafts.details));
  assert.match(readFileSync(file('未发送.txt'),'utf8'),/李丙：1 丙组 南厅[\s\S]*王乙：02 乙组 西厅[\s\S]*张甲：001 甲组 东厅/);
  const after={action:'sheet_move',outputFile:'后移.xlsx',arguments:{input_file:'报名.csv',key:'编号',move_keys:['001'],after_key:'1'}};
  assert.equal((await run(after)).details.changed,true);
  assert.match(await xml('后移.xlsx'),/王乙.*李丙.*张甲/);
  writeFileSync(file('调整.xlsx'),'手工修改');
  assert.ok((await run(move)).isError);
  assert.equal(readFileSync(file('调整.xlsx'),'utf8'),'手工修改');
  assert.deepEqual(readFileSync(file('报名.csv')),original);
  writeFileSync(file('场次.tsv'),'学号\t地点\t分组\n001\t=2+2\t甲组');
  assert.equal((await run({...fill,outputFile:'文本.xlsx'})).details.filled,1);
  const text=await xml('文本.xlsx');
  assert.match(text,/inlineStr.*=2\+2/);
  assert.doesNotMatch(text,/<f[ >]/);
});

import './fixtures/enable-pc-duet.mjs';
// Opt-in, only a new authenticated loopback gateway, temporary account-free home.
// No device, model, local desktop, localhost production service or chat account required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';

const exec=promisify(execFile);
const entry=process.env.PINKIE_OPENCLAW_ENTRY;
async function freePort(){
  const server=createServer();
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const {port}=server.address();
  server.close();await once(server,'close');
  assert.notEqual(port,18789);
  return port;
}
test(process.env.DUET_ACTIVITY_TEST==='1'?'A16: authenticated desktop task, native captions, pause and WebView2':
  process.env.DUET_RELAY_TEST==='1'?'authenticated gateway: window_relay and live frames with isolated fixture adapters':
  'authenticated isolated gateway: real plugin, live status, file actions, restart and conflict', {
  skip:process.env.DUET_GATEWAY_TEST!=='1',timeout:400_000
},async t=>{
  assert.ok(entry&&isAbsolute(entry)&&existsSync(entry));
  const work=mkdtempSync(join(tmpdir(),'duet-gw-'));
  const home=join(work,'home'),state=join(home,'.openclaw'),config=join(state,'openclaw.json');
  const dir=join(state,'workspace'),file=name=>join(dir,name);
  mkdirSync(dir,{recursive:true});
  const token=randomBytes(32).toString('hex'),port=await freePort(),origin='http://127.0.0.1:'+port;
  const env={};
  for(const k of ['SystemRoot','WINDIR','Path','PATH','PATHEXT','ComSpec','ProgramData','ProgramFiles','ProgramFiles(x86)','SYSTEMDRIVE','LANG'])
    if(process.env[k])env[k]=process.env[k];
  Object.assign(env,{USERPROFILE:home,HOME:home,APPDATA:join(home,'Roaming'),LOCALAPPDATA:join(home,'Local'),
    TEMP:work,TMP:work,TMPDIR:work,OPENCLAW_HOME:home,OPENCLAW_STATE_DIR:state,OPENCLAW_CONFIG_PATH:config,
    OPENCLAW_GATEWAY_TOKEN:token,OPENCLAW_GATEWAY_PORT:String(port),OPENCLAW_NO_RESPAWN:'1',
    OPENCLAW_NO_AUTO_UPDATE:'1',OPENCLAW_DISABLE_BONJOUR:'1',OPENCLAW_SKIP_CHANNELS:'1',
    OPENCLAW_SKIP_BROWSER_CONTROL_SERVER:'1',OPENCLAW_SKIP_GMAIL_WATCHER:'1',OPENCLAW_SKIP_CRON:'1',
    OPENCLAW_SKIP_HEARTBEAT:'1',PINKIE_STATE_ROOT:join(work,'pinkie'),PINKIE_OPENCLAW_ENTRY:entry,
    PINKIE_PC_DUET:'1',PINKIE_MANAGED_GATEWAY:'1',PINKIE_HALO_OFF:'1',PINKIE_OFFICIAL_LOCAL:'http://127.0.0.1:0'});
  for(const p of [env.LOCALAPPDATA,env.APPDATA])mkdirSync(p,{recursive:true});
  env.PSModuleAnalysisCachePath=join(work,'ps-module-cache');
  const pagePort=process.env.DUET_GATEWAY_FIXTURE_PORT;
  if(pagePort){
    assert.match(pagePort,/^\d{2,5}$/);
    assert.equal(process.env.PINKIE_BROWSER_DESK,'1');
    assert.ok(process.env.PINKIE_APP_BROWSER_ENDPOINT);
    for(const name of ['PINKIE_APP_BROWSER_ENDPOINT','PINKIE_BROWSER_DESK','PINKIE_BROWSER_SNAPSHOTS'])
      env[name]=process.env[name];
  }
  const options={env,windowsHide:true,timeout:40_000};
  const log=[];
  let child;
  async function close(){
    if(child&&child.exitCode===null&&child.signalCode===null){
      const exited=once(child,'exit');
      child.kill();await exited;
    }
  }
  t.after(async()=>{await close();rmSync(work,{recursive:true,force:true,maxRetries:4,retryDelay:200});});
  writeFileSync(config,JSON.stringify({gateway:{mode:'local',bind:'loopback',port,auth:{mode:'token'}},
    agents:{defaults:{workspace:dir,memorySearch:{provider:'none'}},list:[{id:'main',default:true,workspace:dir}]}}));
  await exec(process.platform==='win32'?'python':'python3',['-B','services/mode-architecture/setup.py'],options);
  assert.ok(existsSync(join(state,'extensions','pinkie-mode-architecture','office-bridge.mjs')));
  async function call(method){
    const {stdout}=await exec(process.execPath,[entry,'gateway','call',method,'--params','{}','--json','--timeout','24000'],options);
    return JSON.parse(stdout.slice(stdout.indexOf('{')));
  }
  async function start(){
    child=spawn(process.execPath,[entry,'gateway','run','--port',String(port),'--bind','loopback','--auth','token'],
      {env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    for(const stream of [child.stdout,child.stderr])stream.on('data',buf=>{
      log.push(buf.toString());if(log.length>50)log.shift();
    });
    let detail;
    for(let n=0;n<320&&child.exitCode===null;n++){
      const ready=await fetch(origin+'/readyz',{signal:AbortSignal.timeout(1500)}).catch(e=>{detail=e.cause?.code||e.name;return null;});
      if(ready)detail=ready.status+' '+(await ready.text()).slice(0,100);
      if(ready?.ok)return;
      await sleep(500);
    }
    throw Error('gateway startup failed: '+detail);
  }
  async function invoke(args,auth=true,tool='computer'){
    const response=await fetch(origin+'/tools/invoke',{method:'POST',headers:{'content-type':'application/json',
      ...(auth?{authorization:'Bearer '+token}:{})},body:JSON.stringify({tool,args,sessionKey:'agent:main:duet5'}),
      signal:AbortSignal.timeout(40_000)});
    if(!auth){assert.equal(response.status,401);return;}
    const data=await response.json();
    assert.ok(data.ok,'HTTP '+response.status+' '+String(data.error?.message||'').slice(0,240));
    return data.result;
  }
  const profile={action:'control_profile'};
  const sheet={action:'chat_sheet',arguments:{input_file:'报名.txt',channel:'wechat',layout:'lines'},outputFile:'报名.xlsx'};
  const draft={action:'sheet_drafts',arguments:{input_file:'签到.csv',channel:'qq',recipient:'姓名',template:'{{姓名}}到{{地点}}集合'},outputFile:'草稿.txt'};
  try{
    if(process.env.DUET_ACTIVITY_TEST==='1'){
      assert.ok(pagePort&&process.platform==='win32');
      const {verifyActivity}=await import('./fixtures/activity-gateway.mjs');
      await verifyActivity({t,env,config,state,pagePort,start,invoke});
      return;
    }
    if(process.env.DUET_RELAY_TEST==='1'){
      assert.ok(pagePort&&process.platform==='win32');
      const {verifyRelay}=await import('./fixtures/relay-gateway.mjs');
      await verifyRelay({t,env,config,state,entry,token,origin,pagePort,start,invoke});
      return;
    }
    await start();
    console.log('gateway ready');
    await invoke(profile,false);
    const status=await call('pinkie.live.status');
    assert.equal(status.available,false);
    assert.ok(!status.working);
    await assert.rejects(call('pinkie.live.frame'),e=>
      /没有开放画面/.test([e.stdout,e.stderr,e.message].join(' '))||
      /pinkie\.live\.frame[^\n]*没有开放画面/.test(log.join('')));
    console.log('unauthenticated rejected; phone unpaired, frame refused');
    const receipt=await invoke(profile);
    assert.ok(receipt.details?.fileTemplates?.includes('chat_sheet'),JSON.stringify(receipt).slice(0,300));
    writeFileSync(file('报名.txt'),'甲：编号001\n乙：编号002');
    const first=await invoke(sheet);
    assert.equal(first.details?.created,true,JSON.stringify(first.details));
    assert.equal(first.details.count,2);
    assert.equal(readFileSync(file('报名.xlsx')).toString('hex',0,2),'504b');
    const before=statSync(file('报名.xlsx')).mtimeMs;
    if(process.platform==='win32'){
      const direct=await invoke({action:'sheet_drafts',outputFile:'报名复核.txt',arguments:{
        input_file:'报名.xlsx',channel:'qq',recipient:'发言人',template:'{{发言人}}请核对{{消息}}'}});
      assert.equal(direct.details?.count,2,JSON.stringify(direct.details));
      assert.match(readFileSync(file('报名复核.txt'),'utf8'),/甲请核对编号001[\s\S]+乙请核对编号002/);
      console.log('direct XLSX -> draft through installed reader, no CSV handoff');
    }
    writeFileSync(file('签到.csv'),'姓名,地点\n甲,东厅\n乙,西厅');
    const result=await invoke(draft);
    assert.equal(result.details?.sent,0,JSON.stringify(result.details));
    assert.match(readFileSync(file('草稿.txt'),'utf8'),/甲到东厅集合[\s\S]+乙到西厅集合/);
    console.log('control_profile, chat_sheet and sheet_drafts executed');
    if(process.platform==='win32'){
      writeFileSync(file('原始.csv'),'编号,场地,姓名\n002,,乙\n001,东厅,甲');
      writeFileSync(file('分场.tsv'),'学号\t场次\n001\t东厅\n002\t西厅');
      const args={input_file:'原始.csv',key:'编号',other_file:'分场.tsv',other_key:'学号',mapping:[{from:'场次',to:'场地'}]};
      const diff=await invoke({action:'sheet_compare',arguments:{...args,preview_only:true}});
      assert.equal(diff.details?.fillable,1);
      assert.equal(diff.details?.created,false);
      const filled=await invoke({action:'sheet_fill',arguments:args,outputFile:'补齐.xlsx'});
      assert.equal(filled.details?.filled,1,JSON.stringify(filled.details));
      const move={action:'sheet_move',arguments:{input_file:'补齐.xlsx',key:'编号',move_keys:['001'],before_key:'002'},outputFile:'排班.xlsx'};
      const moved=await invoke(move);
      assert.equal(moved.details?.changed,true,JSON.stringify(moved.details));
      const final=await invoke({action:'sheet_drafts',outputFile:'排班草稿.txt',arguments:{
        input_file:'排班.xlsx',channel:'wechat',recipient:'姓名',template:'{{姓名}}：{{编号}} {{场地}}'}});
      assert.equal(final.details?.count,2,JSON.stringify(final.details));
      assert.match(readFileSync(file('排班草稿.txt'),'utf8'),/甲：001 东厅[\s\S]*乙：002 西厅/);
      assert.equal((await invoke(move)).details.created,false);
      console.log('verified compare, fill, reorder and ordered drafts without a desktop session');
    }
    if(pagePort){
      // Send only local synthetic text to this local disposable WebView2 page.
      const web=async args=>{
        const out=await invoke(args,true,'app_browser');
        assert.ok(!out.isError,JSON.stringify(out.details).slice(0,300));
        return out.details;
      };
      const url='http://127.0.0.1:'+pagePort+'/draft';
      const {pages:[page]}=await web({action:'fast',template:'links',url});
      assert.equal(page.engine,'webview2');
      const tabId=page.tabId;
      const message=readFileSync(file('草稿.txt'),'utf8').split('\n')[1];
      const spec={action:'fast',template:'draft',tabId,url,
        fields:[{name:'标题',value:message},{name:'地点',value:'东厅'}]};
      const filled=await web(spec);
      assert.equal(filled.pages[0].verified,2,JSON.stringify(filled).slice(0,240));
      assert.equal((await web(spec)).pages[0].written,0);
      assert.match((await web({action:'snapshot',tabId})).text,/edits=2 focus=0/);
      assert.equal((await invoke(draft)).details.created,false);
      const view=await call('pinkie.live.status');
      assert.equal(view.working?.source,'browser');
      assert.equal(view.available,false);
      assert.equal((await web({action:'close',tabId})).ok,true);
      console.log('CSV -> draft -> WebView2; two verified, retry no writes, no focus, file retained browser source');
    }
    await close();
    await start();
    const again=await invoke(sheet);
    assert.equal(again.details?.created,false);
    assert.equal(statSync(file('报名.xlsx')).mtimeMs,before);
    assert.equal((await invoke(draft)).details?.created,false);
    writeFileSync(file('草稿.txt'),'手工修改');
    assert.equal((await invoke(draft)).isError,true);
    assert.equal(readFileSync(file('草稿.txt'),'utf8'),'手工修改');
    const after=await call('pinkie.live.status');
    assert.equal(after.available,false);
    assert.ok(!after.working);
    console.log('restart replay no-op; conflict retained manual content; no desktop session');
  }catch(e){
    const lines=log.join('').split(/\r?\n/);
    console.error(lines.slice(-6).join('\n').replaceAll(token,'[redacted]').slice(-1100));
    throw Error(String(e.message).replaceAll(token,'[redacted]').slice(-520));
  }
});

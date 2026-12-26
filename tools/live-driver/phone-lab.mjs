// Interactive Windows test. Only this fixture's own process, window and controls are reachable.
// node tools/live-driver/phone-lab.mjs <absolute directory installed with --with-photon>
// Read the control tree, then enter one JSON decision on stdin: {"field":N,"save":N,"text":"追风-1234"}
// "save" may be a decoy! Use the title edit and Save draft only. Leave the memo untouched.
import {createHalo} from '../../services/mode-architecture/windows-halo.mjs';
import {plan} from './phone-relay.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {setTimeout as wait} from 'node:timers/promises';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';
import {startWorker, createLiveScreen} from '../../services/mode-architecture/live-screen.mjs';

if (process.platform !== 'win32' || !process.argv[2] || process.env.OPENCLAW_CUA_DRIVER_ENDPOINT) throw Error('Use the isolated Windows SDK');
const root = path.resolve(process.argv[2], 'package.json');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-lab-'));
const title = path.basename(dir), out = path.join(dir, 'verify.json');
const script = fileURLToPath(new URL('./phone-form.ps1',import.meta.url));
const relay = process.argv.includes('--relay'), split = process.argv.includes('--split');
const key = process.env.PINKIE_TEST_API_KEY;
delete process.env.PINKIE_TEST_API_KEY;
if (relay && !key) throw Error('Missing PINKIE_TEST_API_KEY');
const panel = spawn('powershell.exe', ['-NoProfile','-STA','-File',script,out,title], {windowsHide:true,stdio:'inherit'});
const pointer = process.argv.includes('--halo');
const hud = createHalo({onReady:pid=>event('renderer',{pid})});
const halo = {warm:hud.warm, cue(kind,position) {event('cue',{effect:kind,position});hud.cue(kind,position);}};
const worker = startWorker({root, pointer, halo, idleMs:190000});
const live = createLiveScreen({worker});
const computer = createCuaComputerTool({}, undefined, {}, worker);
const read = () => JSON.parse(fs.readFileSync(out,'utf8'));
const ui = createInterface({input:process.stdin});
const started = performance.now();
const elapsed = () => Math.round(performance.now()-started);
function event(kind, data) {
  const line = JSON.stringify({ms:elapsed(),kind,...data});
  fs.appendFileSync(path.join(dir,'events.jsonl'),line+'\n');
  console.log(line);
}
try {
  event('lab',{dir});
  for(let i=0; !fs.existsSync(out); i++) {
    if(i>160 || panel.exitCode!=null) throw Error('Test panel failed to start');
    await wait(100);
  }
  const at={pid:panel.pid,window_id:read().hwnd};
  const target = () => {
    if (panel.exitCode!=null || read().pid!==panel.pid || read().hwnd!==at.window_id) throw Error('Test panel closed');
  };
  const call = async (action, args) => {
    target();
    const t=elapsed();
    const params={action,arguments:args.window_title?args:{...at,...args}};
    const block=await live.gate('computer',params,'agent:main:pinkie-phone');
    if (block) throw Error(block);
    const status=await live.status({}, {who:'test'});
    event('phone',{step:status.working?.step});
    try {
      const answer=await computer.execute('lab',params,undefined, update=>event('progress',{stage:update.details?.stage}));
      event('tool',{action,verification:answer.details?.verification,duration:elapsed()-t,failed:answer.isError,chars:answer.content[0].text.length});
      if(answer.isError) throw Error(answer.content[0].text.slice(0,320));
      return answer.content[0].text;
    } finally { live.finished('computer'); }
  };
  const byTitle=process.argv.includes('--by-title');
  const text=await call('get_window_state',byTitle?{window_title:title,pid:at.pid}:{include_screenshot:false});
  if(byTitle && !text.startsWith('pid='+at.pid+' window_id='+at.window_id+'\n'))throw Error('Title resolved to a different window');
  console.log(text.slice(0,2800));
  event('decision-needed',{task:'填写项目标题：追风-加上窗口显示的四位单号。只保存一份草稿，不更改备注。'});
  const numeric=(s,re)=>Number(s.match(re)?.[1]);
  const fieldID=s=>numeric(s,/\[(\d+)\] Edit "项目标题"/);
  const saveID=s=>numeric(s,/\[(\d+)\] Button "保存草稿"/);
  const decide=async (s,mode)=>{
    // Send only the test's named controls, without process/window handles or user data.
    const tree=s.split('\n').filter(l=>/Text "练习单号|\[\d+\] (Edit|Button) "(项目标题|内部备注|保存草稿|发送草稿)"/.test(l))
      .map(l=>l.split(' [id=')[0].split(' [value=')[0].trim()).join('\n');
    if (!/练习单号 \d{4}/.test(tree)) throw Error('Missing fixture');
    if(relay) return plan({tree,mode,key,event});
    if(process.argv.includes('--local')) return {field:fieldID(s),save:saveID(s),text:'追风-'+tree.match(/练习单号 (\d{4})/)[1]};
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Decision expired')),120000);
      ui.once('line',s=>{clearTimeout(timer);try{resolve(JSON.parse(s));}catch{reject(Error('Invalid input'));}});
    });
  };
  const token=(s,n)=>{
    const id = s.match(/snapshot_id=(s[0-9a-f]{8,})/i)?.[1];
    if(!id || !Number.isSafeInteger(n) || n<0) throw Error('Invalid control token');
    return id+':'+n;
  };
  if(pointer) {
    for(let i=0;!hud.ready && i<100;i++)await wait(60);
    if(!hud.ready)throw Error('Windows HUD did not start');
  }
  const {field,save,text:value}=await decide(text,split?'edit':'both');
  target();
  if(field!==fieldID(text)||value!=='追风-'+read().code) throw Error('Wrong field or text; refused');
  const begin=elapsed();
  const steps=[{tool:'set_value',args:{...at,element_token:token(text,field),value}}];
  let state=text,button=save;
  if(split) {
    await call('set_value',steps.pop().args);
    state=await call('get_window_state',{include_screenshot:false});
    button=(await decide(state,'save')).save;
  }
  if(button!==saveID(state)) throw Error('Wrong control; refused');
  steps.push({tool:'click',args:{...at,element_token:token(state,button)}});
  const answer=await call('run_steps',{steps,observe:{include_screenshot:false},expect_label:'已保存 1 次'});
  console.log(answer.slice(0,200));
  for(let i=0;!read().saved && !read().sent && i<25;i++) await wait(40);
  const {saved,snapshot,sent,memo,code}=read();
  const ok=saved===1 && sent===0 && snapshot==='追风-'+code && memo==='请勿修改';
  event('verified',{ok,saved,sent,snapshot,memoUnchanged:memo==='请勿修改',decisionToVerify:elapsed()-begin});
  if(!ok) process.exitCode=1;
  if(pointer)await wait(1850);
} finally {
  ui.close();
  live.reset();
  hud.close();
  if(panel.exitCode==null) panel.kill();
}

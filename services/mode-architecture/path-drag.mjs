import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {requireDuet} from './pc-duet.mjs';

const frames=new WeakMap();
const assert=(ok,message='拖动参数无效。')=>{if(!ok)throw Error(message);};
const integer=(n,max,min=0)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
function only(o,list){
  assert(o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).every(k=>list.includes(k)));
}
function invoke(job,signal) {
  assert(process.platform==='win32' && !signal?.aborted,'仅支持未暂停的 Windows 桌面。');
  return new Promise((resolve,reject)=>{
    const child=spawn(process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',
      fileURLToPath(new URL('./path-drag.ps1',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    // Keep stdin open. EOF, even on parent death, tells the native loop to release.
    const cancel=()=>child.stdin.end();
    const timer=setTimeout(cancel,Math.max(1,job.deadline-Date.now()));
    signal?.addEventListener('abort',cancel,{once:true});
    child.stdin.on('error',()=>{});
    child.stdin.write(JSON.stringify(job)+'\n');
    let data='';
    child.stdout.setEncoding('utf8').on('data',s=>{data+=s;});
    child.on('error',reject);
    child.on('close',code=>{
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      try{if(!code && data)return resolve(JSON.parse(data));}catch{}
      reject(Error('窗口不可用或拖动回执丢失。核对原窗口，不重放。'));
    });
  });
}
export function dragPlan(a,src,dst) {
  only(a,['capture_id','destination_id','path','button','keys','borrow','expect','highlight','control','undo','input']);
  for(const key of ['borrow','undo'])assert(a[key]===undefined || typeof a[key]==='boolean');
  const undo=a.undo===true;
  assert(!undo || (!dst && !a.path && !a.keys && !a.button && !a.control && !a.highlight && a.borrow===true));
  assert(a.button===undefined || ['left','right'].includes(a.button));
  const mods=a.keys??[];
  assert(Array.isArray(mods)&&mods.length<=3&&new Set(mods).size===mods.length);
  const keys=mods.map(k=>{assert(['Ctrl','Shift','Alt'].includes(k));return {Ctrl:17,Shift:16,Alt:18}[k];});
  const input=a.input;
  let operation,content,first,last,delta,vk;
  if(input!==undefined){
    assert(!undo&&!a.borrow&&!dst&&!a.highlight&&!a.control&&!mods.length&&a.path?.length===1);
    operation=input?.kind;
    const fields={text:['text'],select:['start','end'],key:['key'],click:[],wheel:['delta']};
    assert(typeof operation==='string'&&Object.hasOwn(fields,operation));
    only(input,['kind',...fields[operation]]);
    assert(!a.button||operation==='click');
    if(operation==='click'||operation==='wheel')assert(a.expect,'点击和滚轮需指定操作后的 expect 像素。');
    else assert(!a.expect);
    if(operation==='text'){
      content=input.text;
      assert(typeof content==='string'&&content.length>0&&content.length<=2048&&!/[\x00-\x1f\x7f]/.test(content));
    }else if(operation==='select'){
      first=input.start;last=input.end;
      assert(integer(first,65535)&&integer(last,65535,first));
    }else if(operation==='wheel'){
      delta=input.delta;assert(integer(delta,1200,-1200)&&delta!==0);
    }else if(operation==='key'){
      vk={ArrowLeft:37,ArrowRight:39,Home:36,End:35}[input.key];
      assert(Number.isInteger(vk));
    }
  }
  const points=undo?[]:a.path;
  assert(Array.isArray(points) && (undo || integer(points.length,64,input?1:2)));
  function point(p,w){assert(w && integer(p.x,w.width-1) && integer(p.y,w.height-1),'点位超出窗口截图。');}
  const path=points.map((p,i)=>{
    only(p,['x','y','ms','pause','target']);
    assert(p.target===undefined||typeof p.target==='boolean');
    const target=p.target===true;
    assert(i!==0 || !target);
    point(p,target?dst:src);
    const ms=i?p.ms??400:0,pause=p.pause??(i?0:120);
    assert(integer(ms,5000,i?40:0)&&integer(pause,5000));
    return {x:p.x,y:p.y,ms,pause,target};
  });
  assert(undo || path.at(-1).target===Boolean(dst));
  const duration=path.reduce((s,p)=>s+p.ms+p.pause,0);
  assert(duration<=30000,'路径最长 30 秒。');
  function sample(p){
    if(!p)return;
    only(p,['x','y','color','tolerance']);point(p,dst||src);
    assert(/^#[\da-f]{6}$/i.test(p.color)&&integer(p.tolerance??12,60));
    return {x:p.x,y:p.y,rgb:parseInt(p.color.slice(1),16),tolerance:p.tolerance??12};
  }
  const c=a.control;
  if(c){
    only(c,['id','pattern','value','second','window']);
    if(c.window!==undefined)assert(c.window===true && c.id===undefined && ['move','resize'].includes(c.pattern) &&
      !a.borrow && !a.expect && path.length===2,'窗口变换仅支持后台移动或缩放，传两个点。');
    assert(!dst && !mods.length && !a.highlight && a.button!=='right' && (c.id===undefined || typeof c.id==='string' && c.id.length>0 && c.id.length<=160));
    assert(['message','range','scroll','move','resize','rotate'].includes(c.pattern));
    assert(c.pattern==='move'||Number.isFinite(c.value));
    if(c.pattern==='scroll')assert(c.value>=0 && c.value<=100);
    if(c.pattern==='message')assert(integer(c.value,2147483647,-2147483648));
    if(c.pattern==='resize')assert(c.value>0 && Number.isFinite(c.second)&&c.second>0 && c.value*c.second<=24000000);
  }
  return {operation,content,first,last,delta,vk,path,undo,keys,right:a.button==='right',borrow:a.borrow===true,expect:sample(a.expect),highlight:sample(a.highlight),
    windowTransform:c?.window===true,automationId:c?.id,pattern:c?.pattern,value:c?.value,second:c?.second,duration};
}
export async function pathDrag(driver,action,args,owner,end,send=invoke){
  requireDuet();
  assert(owner?.driver && owner.sessionKey && !driver.cancel?.aborted,'需要有效会话。');
  const hud=owner.driver;
  assert(!hud.isPaused?.(),'操控已暂停。');
  let cache=frames.get(owner.driver);
  if(!cache)frames.set(owner.driver,cache=new Map());
  for(const [k,v] of cache)if(v.expiry<=Date.now()||v.epoch!==owner.driver.epoch)cache.delete(k);
  if(action==='window_path_view'){
    only(args,['pid','window_id','window_title']);
    const {window_title:title,pid,window_id}=args;
    assert(!/密码|验证码|支付|付款|转账|授权登录|安全验证|password|passcode|checkout|payment|windows security|微信|wechat|weixin|\bqq\b|\bexcel\b/i.test(title),'敏感窗口请本人接管。');
    assert(integer(pid,0xffffffff,1)&&integer(window_id,Number.MAX_SAFE_INTEGER,1)&&typeof title==='string'&&title.trim()&&title.length<=512);
    hud.card?.(args);
    const {data,...frame}=await send({view:true,source:args,deadline:end},driver.cancel);
    assert(data && frame.digest && !driver.cancel?.aborted && end>Date.now());
    hud.receipt?.(args,'get_window_state',{data:{pid,window_id}});
    const capture_id=randomUUID();
    for(const [id,v] of cache)if(v.window.window_id===window_id)cache.delete(id);
    if(cache.size>=6)cache.delete(cache.keys().next().value);
    cache.set(capture_id,{window:{...args,...frame},epoch:owner.driver.epoch,session:owner.sessionKey,expiry:Date.now()+45000});
    return {ok:true,capture_id,observed:{pid,window_id,title,capture:capture_id,pathView:true},width:frame.width,height:frame.height,image:{type:'image',mimeType:'image/png',data}};
  }
  assert(action==='window_path');
  // 工具层只做后台。用户的鼠标和前台窗口不归我们用。
  assert(!args.borrow && !args.undo,'只在后台操作，不动用户的鼠标。未执行。');
  function get(id){
    const frame=cache.get(id);
    assert(frame && frame.session===owner.sessionKey,'需要本会话 45 秒内的 window_path_view 截图。');
    return frame.window;
  }
  const source=get(args.capture_id),destination=args.destination_id?get(args.destination_id):undefined;
  assert(!destination||destination.window_id!==source.window_id);
  const plan=dragPlan(args,source,destination);
  assert(end-Date.now()>plan.duration+3000,'操作剩余时间不足。');
  cache.clear();
  driver.activity?.(plan.operation==='text'?'typing':plan.operation?'executing':'dragging');
  hud.card?.(source);
  const barrier=hud.getBarrier?.();
  if(hud.getBarrier)assert(barrier && !hud.isPaused() && !driver.cancel?.aborted,'暂停保护未就绪，未执行。');
  const {data,...receipt}=await send({...plan,source,destination,deadline:end,preview:true,barrier},driver.cancel);
  if(!driver.cancel?.aborted)hud.receipt?.(source,'window_path',receipt);
  // Never take another screenshot after releasing the desktop to the user.
  const image=receipt.sent && data && !driver.cancel?.aborted &&
    createHash('sha256').update(data,'base64').digest('base64')===receipt.after
    ? {type:'image',mimeType:'image/png',data}:undefined;
  const ok=receipt.confirmed===true && !driver.cancel?.aborted;
  const note=ok?'已回读目标状态。':
    receipt.reason==='user_input'||driver.cancel?.aborted?'用户接管，已停止。先检查结果，不补做。':
    receipt.reason==='background_unsupported'?'目标不支持后台输入或结果无法确认。只读核实，不重发。':
    receipt.reason==='foreground_required'?'此路径没有可用后台接口，尚未操作。':
    receipt.sent?'尚未确认落点。只读复核，不重放。撤销前先确认应用的上一步和新截图。':'未发出拖动，请重新核对窗口。';
  return {...receipt,ok,image,note};
}

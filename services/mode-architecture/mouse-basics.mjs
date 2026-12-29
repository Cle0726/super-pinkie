// 基础鼠标动作：左键、右键、双击、滚轮四向、按住左键往任意方向拖。
// 先在后台做。滚轮和拖动做完比一次前后画面，因为驱动只知道消息发出去了，
// 浏览器、WPF 这类软件会直接忽略。后台试过不行，才允许短暂借用鼠标，而且要等用户手停下来。
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';

export const MOUSE = new Set(['click','double_click','right_click','scroll','drag']);
const WAYS = {up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
const RETRY_MS = 120_000, IDLE_MS = 800, IDLE_WAIT_MS = 6000;
const attempts = new WeakMap();
const whole = (n,min,max) => Number.isInteger(n) && n>=min && n<=max;
const bad = text => { throw Error(text+' 未执行。'); };

// drag 可以写 {x,y,direction,distance}，换成驱动要的起点和终点。
export function mouseArgs(action,args) {
  if (action==='scroll') {
    if (!Object.hasOwn(WAYS,args.direction)) bad('scroll 要写 direction：up、down、left 或 right。');
    if (args.amount!==undefined && !whole(args.amount,1,50)) bad('scroll 的 amount 是 1–50 的整数。');
    if ((args.x===undefined)!==(args.y===undefined)) bad('scroll 的 x、y 要一起给。');
    return args;
  }
  if (action!=='drag' || args.direction===undefined) return args;
  const {x,y,direction,distance,...rest} = args;
  if (!Object.hasOwn(WAYS,direction) || ![x,y].every(Number.isFinite) || !whole(distance,1,10000) ||
      ['from_x','from_y','to_x','to_y'].some(k=>rest[k]!==undefined))
    bad('拖动写 x、y、direction（up、down、left、right）和 distance，或写 from_x、from_y、to_x、to_y。');
  const [dx,dy] = WAYS[direction];
  return {...rest,from_x:x,from_y:y,to_x:x+dx*distance,to_y:y+dy*distance};
}

const SCRIPT = `Add-Type 'using System;using System.Runtime.InteropServices;public class I{[StructLayout(LayoutKind.Sequential)]struct L{public uint s,t;}
[DllImport("user32.dll")]static extern bool GetLastInputInfo(ref L l);public static uint Ms(){var l=new L();l.s=8;if(!GetLastInputInfo(ref l))return 0;return unchecked((uint)Environment.TickCount-l.t);}}'
$end=[DateTime]::UtcNow.AddMilliseconds(${IDLE_WAIT_MS})
do{ if([I]::Ms() -ge ${IDLE_MS}){'free';exit}; Start-Sleep -Milliseconds 100 }while([DateTime]::UtcNow -lt $end)
'busy'`;
export function handsOff() {
  return new Promise(resolve=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',SCRIPT],
    {windowsHide:true,timeout:IDLE_WAIT_MS+12_000},(error,stdout)=>resolve(!error && stdout.trim()==='free')));
}

const CLASS = id => `Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class C{[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder s,int n);public static string Of(long h){var s=new StringBuilder(256);GetClassName(new IntPtr(h),s,256);return s.ToString();}}'
[C]::Of(${id})`;
const pages = new Map();
// 浏览器和用网页做的软件：后台拖动是模拟笔，页面会当成手写笔平移，拖着拖着滚走了。
export async function webWindow({pid,window_id:id}) {
  if (process.platform!=='win32' || !Number.isSafeInteger(id)) return false;
  const key = pid+':'+id;
  if (!pages.has(key)) {
    const name = await new Promise(resolve=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',CLASS(id)],
      {windowsHide:true,timeout:12_000},(error,stdout)=>resolve(error?'':stdout.trim())));
    if (!name) return false;
    if (pages.size>200) pages.clear();
    pages.set(key,/^Chrome_WidgetWin/.test(name));
  }
  return pages.get(key);
}

const digest = reply => reply?.images?.[0]?.data ? createHash('sha256').update(reply.images[0].data).digest('base64') : '';

// owner 是常驻驱动；send(args) 发一次动作，look() 只读取一次窗口截图。
export async function mouseRun({owner,action,args,send,look,signal,idle=handsOff,web=webWindow,settleMs=250}) {
  const key = [args.pid,args.window_id,action].join(':'), now = Date.now();
  let seen = attempts.get(owner);
  if (!seen) attempts.set(owner,seen=new Map());
  for (const [k,at] of seen) if (now-at>RETRY_MS) seen.delete(k);
  const borrow = args.delivery_mode==='foreground';
  if (borrow) {
    if (!seen.has(key)) bad('先在后台做一次这个动作；后台没有效果，再改 delivery_mode:"foreground"。');
    if (!await idle()) bad('用户正在用鼠标或键盘，等一会儿再借用。');
    if (signal?.aborted) bad('已取消。');
  }
  const refusal = '这个软件不收后台的鼠标动作，这次没有生效。用同样的参数加 delivery_mode:"foreground" 再做一次，会借用鼠标不到一秒。';
  if (action==='drag' && !borrow && await web(args)) {
    seen.set(key,now);
    return {reply:{isError:true,text:'background_unavailable'},refused:true,note:refusal};
  }
  const compare = action==='scroll' || action==='drag';
  const before = compare ? await look() : null;
  if (borrow && action==='scroll' && args.x===undefined) {
    const {screenshot_width:w,screenshot_height:h} = before?.data || {};
    if (!w || !h) bad('没有取到窗口画面，请给出 x、y。');
    args = {...args,x:Math.round(w/2),y:Math.round(h/2)};
  }
  if (!borrow) seen.set(key,now);
  const reply = await send(args);
  const refused = Boolean(reply.isError) && /background_unavailable|foreground/i.test(reply.text||'');
  if (refused && !borrow)
    return {reply,refused,note:refusal};
  if (!compare || reply.isError) return {reply};
  await sleep(settleMs,null,{signal}).catch(()=>{});
  const after = signal?.aborted ? null : await look(), a = digest(before), b = digest(after);
  if (!a || !b) return {reply,note:'没有取到画面，不确定有没有生效，先看一眼窗口。'};
  if (a!==b && action==='drag' && !borrow && /synthetic-pen/i.test(reply.text||''))
    return {reply,after,changed:true,note:'窗口画面有变化，但这个软件可能把拖动当成了滚动。看附图：没拖成就先把画面滚回原位，再用 delivery_mode:"foreground" 做一次，会借用鼠标不到一秒。'};
  if (a!==b) return {reply,after,changed:true,note:'窗口画面有变化，看附图确认位置。'};
  return {reply,after,changed:false,note:borrow?'画面没有变化，可能已经到头，或这个位置不能'+(action==='scroll'?'滚动':'拖动')+'。'+
    (action==='scroll' && ['left','right'].includes(args.direction) ? '有些软件不认左右滚轮，改为拖它底部的滚动条。' : ''):
    '后台做完画面没有变化：可能已经到头，也可能这个软件不收后台的鼠标动作。没到头就用同样的参数加 delivery_mode:"foreground" 再做一次，会借用鼠标不到一秒。'};
}

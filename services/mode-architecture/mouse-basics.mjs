// 基础鼠标动作：左键、右键、双击、滚轮四向、按住左键往任意方向拖。
// 全部在后台做，用碧琪自己的光标，不动用户的鼠标和焦点。滚轮和拖动做完比一次前后画面，
// 因为消息发出去不等于软件认了。
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

export const MOUSE = new Set(['click','double_click','right_click','scroll','drag']);
const WAYS = {up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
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

const digest = reply => reply?.images?.[0]?.data ? createHash('sha256').update(reply.images[0].data).digest('base64') : '';
const WORD = {scroll:'滚不动',drag:'拖不动'};

// send(args) 发一次动作，look() 只读取一次窗口截图。
export async function mouseRun({action,args,send,look,signal,settleMs=250}) {
  const compare = action==='scroll' || action==='drag';
  const before = compare ? await look() : null;
  if (signal?.aborted) bad('已取消。');
  const reply = await send(args);
  const refused = Boolean(reply.isError) && /background_unavailable|foreground/i.test(reply.text||'');
  if (refused) return {reply,refused,note:'这个软件现在'+(WORD[action]||'点不动')+'，这次没有生效。换控件编号、键盘或别的位置再试；还不行就直接告诉用户。'};
  if (!compare || reply.isError) return {reply};
  await sleep(settleMs,null,{signal}).catch(()=>{});
  const after = signal?.aborted ? null : await look(), a = digest(before), b = digest(after);
  if (!a || !b) return {reply,note:'没有取到画面，不确定有没有生效，先看一眼窗口。'};
  if (a!==b) return {reply,after,changed:true,note:'窗口画面有变化，看附图确认位置。'};
  return {reply,after,changed:false,note:'画面没有变化：可能已经到头，或这个位置'+WORD[action]+'。'+
    (action==='scroll' && ['left','right'].includes(args.direction) ? '有些软件不认左右滚轮，改为拖它底部的滚动条。' : '')};
}

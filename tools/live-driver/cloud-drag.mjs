if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Actions only');
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

// WPF 不接受驱动后台拖动。使用同一驱动和提示条，改向另一个自有 WinForms 离屏测试窗。
export async function backgroundDrag(tool,until){
  const title='Duet-'+randomUUID();
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',
    fileURLToPath(new URL('../../tests/fixtures/duet-drag.ps1',import.meta.url)),title],
    {windowsHide:true,stdio:['ignore','pipe','inherit']});
  let state;
  createInterface({input:child.stdout}).on('line',line=>{
    const [hwnd,down,moves,up,bad,first,total,active]=line.trim().split(' ').map(Number);
    state={hwnd,down,moves,up,bad,first,total,active};
  });
  try{
    await until(()=>state?.hwnd>0,10000);
    const target={pid:child.pid,window_id:state.hwnd};
    await sleep(500);
    const snap=await tool.execute('snap',{action:'get_window_state',arguments:{...target,include_screenshot:true}});
    const seen=snap.details?.observed;
    if(!seen?.capture||seen.title!==title||seen.pid!==child.pid||seen.window_id!==state.hwnd)throw Error('unbound drag');
    const result=await tool.execute('drag',{action:'window_drag',arguments:{...target,window_title:title,
      capture_id:seen.capture,from_x:90,from_y:120,to_x:320,to_y:120,duration_ms:1200,expect_label:'Archived'}});
    await until(()=>state.up===1);
    const {down,moves,up,active,bad,total}=state;
    return {down,moves,up,active,bad,total,verified:!result.isError&&result.details.verification==='label_seen'&&
      down===1&&moves>=8&&up===1&&!active&&!bad&&total>=1000};
  }finally{if(child.exitCode===null)child.kill();}
}

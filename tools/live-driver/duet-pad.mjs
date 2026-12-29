import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

// WPF 不接受驱动后台拖动。使用同一驱动和提示条，改向另一个自有 WinForms 离屏测试窗。
export async function backgroundDrag(driver,until){
  // 截图凭据按驱动和会话绑定。此专属工具只服务本次合成拖动。
  const tool=createCuaComputerTool({sessionKey:'agent:duet:pad:'+randomUUID()},undefined,{},driver);
  const title='Duet-'+randomUUID();
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',
    fileURLToPath(new URL('../../tests/fixtures/duet-drag.ps1',import.meta.url)),title],
    {windowsHide:true,stdio:['ignore','pipe','inherit']});
  let state;
  createInterface({input:child.stdout}).on('line',line=>{
    if(!/^\d+( -?\d+){7}$/.test(line.trim()))return;
    const [hwnd,down,moves,up,bad,first,total,active]=line.trim().split(' ').map(Number);
    state={hwnd,down,moves,up,bad,first,total,active};
  });
  try{
    await until(()=>state?.hwnd>0,10000);
    const target={pid:child.pid,window_id:state.hwnd};
    // 首帧可能还没有画完子控件。仅在派发前比对连续两帧，动作从不重放。
    let capture,prior;
    for(let i=0;i<6&&!capture;i++){
      await sleep(i?180:250);
      const snap=await tool.execute('snap',{action:'get_window_state',arguments:{...target,include_screenshot:true}});
      const seen=snap.details?.observed;
      if(state.active||state.hwnd!==target.window_id||snap.isError||seen?.title!==title||
          seen.pid!==target.pid||seen.window_id!==target.window_id)throw Error('unbound drag');
      const image=snap.content.find(c=>c.type==='image')?.data;
      if(image&&image===prior&&seen.capture&&snap.content[0].text.includes('capture_id='+seen.capture))capture=seen.capture;
      prior=image;
    }
    if(!capture)throw Error('no stable session-bound drag frame');
    const result=await tool.execute('drag',{action:'window_drag',arguments:{...target,window_title:title,
      capture_id:capture,from_x:90,from_y:120,to_x:320,to_y:120,duration_ms:1200,expect_label:'Archived'}});
    if(result.isError||result.details?.verification!=='label_seen'){
      const kind=result.details?.mayHaveExecuted?'unconfirmed':'refused';
      throw Error('pad drag '+kind+'; down='+state.down+' up='+state.up+'; no retry');
    }
    await until(()=>state.up>=1);
    const {down,moves,up,active,bad,total}=state;
    return {down,moves,up,active,bad,total,verified:state.hwnd===target.window_id&&
      down===1&&moves>=8&&up===1&&!active&&!bad&&total>=1000};
  }finally{if(child.exitCode===null)child.kill();}
}

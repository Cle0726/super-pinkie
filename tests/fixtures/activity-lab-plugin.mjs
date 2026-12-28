// 仅复制到隔离网关。工具只允许一个合成窗口和一个本地网页。
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createCuaComputerTool} from './computer-tool.mjs';
import {AppBrowserServers,createAppBrowserTool} from './app-browser.mjs';
import {registerLiveScreen,startWorker} from './live-screen.mjs';
import {haloLab} from './duet-halo.mjs';

export default {id:'duet-activity-lab',name:'Duet A16',register(api){
  const {DUET_LAB_DIR:dir,DUET_LAB_SDK:root,DUET_LAB_PAGE:page}=process.env;
  if(!dir||!root||!page||process.env.DUET_ACTIVITY_LAB!=='1')throw Error('lab only');
  const file=k=>join(dir,k);
  const pin=JSON.parse(readFileSync(file('target.json')));
  const slot=Symbol.for('duet.activity.'+dir);
  if(!globalThis[slot]){
    const hud=haloLab({after(){},diagnostic(){}});
    const sdk=startWorker({root,pointer:true,holdBetweenCalls:false,halo:hud.halo});
    const servers=new AppBrowserServers({memoryFile:''});
    servers.backgroundOnly=true;
    globalThis[slot]={hud,sdk,servers,edits:0,reads:0};
  }
  const shared=globalThis[slot],{hud,sdk,servers}=shared;
  const {halo,tap,lines,until,sample}=hud;
  const expect=key=>until(()=>lines.filter(s=>s.startsWith('painted ')).at(-1)==='painted '+key);
  const live=registerLiveScreen(api,{halo,worker:{stop(){}},interrupt:()=>sdk.stop('paused')});
  const driver={
    get epoch(){return sdk.epoch;},get interruption(){return sdk.interruption;},activity:sdk.activity,
    async run(job,options){
      const a=job.args;
      if(job.op!=='tool'||a.pid!==pin.pid||a.window_id!==pin.window_id)throw Error('foreign target');
      if(job.tool==='get_window_state'&&a.include_screenshot===false){
        if(shared.sync)await expect(shared.edits?'verifying':'locating');
        shared.reads++;
      }else if(job.tool==='run_steps'&&a.delivery_mode==='background'&&a.foreground_fallback===false&&
          a.steps.length===1&&a.steps[0].tool==='set_value'&&a.steps[0].args.value==='示例'&&
          a.steps[0].args.delivery_mode==='background'&&!shared.edits){
        await expect('typing');
        shared.edits++;
      }else throw Error('unexpected operation');
      return sdk.run(job,options);
    }
  };
  const save=()=>writeFileSync(file('trace.json'),JSON.stringify({lines:lines.filter(s=>s.startsWith('caption ')),
    edits:shared.edits,reads:shared.reads,held:halo.held}));
  // /tools/invoke 会执行 before_tool_call，部分内核不发 after_tool_call。
  // 复用同一调用 ID 和真实回执通知 finished，重复回执由生产逻辑去重。
  api.on('before_tool_call',(event,ctx)=>{
    shared.current={id:event.toolCallId||ctx?.toolCallId,session:ctx?.sessionKey||event.sessionKey||''};
  },{priority:1000});
  api.registerTool({name:'duet_check',label:'核对测试状态',description:'只读本次测试的计数',
    parameters:{type:'object',properties:{},additionalProperties:false},
    async execute(){
      const {session,id}=shared.current;
      await expect('calling');
      const count=JSON.parse(readFileSync(file('wps.json'))).edits;
      live.finished('duet_check',session,{},true,{},id);
      await expect('thinking');
      return {content:[{type:'text',text:String(count)}],details:{count}};
    }});
  api.registerTool(ctx=>{
    const tool=createCuaComputerTool(ctx,undefined,{},driver);
    return {...tool,execute:async(id,p,...args)=>{
      if(!['get_window_state','window_form','window_wait','run_steps'].includes(p.action)||!shared.current)throw Error('lab only');
      if(p.action==='run_steps'){
        if(JSON.stringify(p.arguments.steps)!=='[]')throw Error('only empty batch');
        await expect('executing');
      }
      const call=shared.current;
      try{
        shared.sync=p.action==='window_form'&&p.arguments.fields[0].name==='通知 B2';
        if(p.action==='window_form'&&!shared.sync)await expect('locating');
        const answer=await tool.execute(id,p,...args);
        live.finished('computer',call.session,p,!answer.isError,answer.details,call.id);
        if(p.action==='window_wait'||answer.isError){
          await expect('blocked');
          if(answer.isError){
            await tap();await expect('paused');
            if(!await live.gate('computer',p,call.session,'paused'))throw Error('pause barrier');
            await tap();
            if(!await live.gate('computer',p,call.session,'stale'))throw Error('refresh barrier');
          }
        }else await expect('thinking');
        return answer;
      }finally{save();}
    }};
  },{name:'computer'});
  api.registerTool(ctx=>{
    const tool=createAppBrowserTool(ctx,{servers});
    return {...tool,execute:async(id,p,...args)=>{
      if(p.action!=='fast'||p.template!=='links'||p.url!==page)throw Error('lab page only');
      try{
        const reply=await tool.execute(id,p,...args);
        await delay(650);
        if((await sample()).active||halo.held)throw Error('strip still visible');
        return reply;
      }finally{save();sdk.stop();halo.close();}
    }};
  },{name:'app_browser'});
}};

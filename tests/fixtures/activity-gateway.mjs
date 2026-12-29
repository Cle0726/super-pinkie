import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {lab} from './duet-offices.mjs';

export async function verifyActivity({t,env,config,state,pagePort,start,invoke}){
  const {dir,pin,check,state:read}=await lab(t);
  const ext=join(state,'extensions','pinkie-mode-architecture'),id='duet-activity-lab';
  const json=(p,v)=>writeFileSync(p,JSON.stringify(v));
  const page='http://127.0.0.1:'+pagePort+'/azure';
  const {pid,window_id,window_title}=pin.wps;
  json(join(dir,'target.json'),pin.wps);
  Object.assign(env,{DUET_LAB_DIR:dir,DUET_LAB_SDK:process.env.PINKIE_PARALLEL_TEST_ROOT,
    DUET_LAB_PAGE:page,DUET_ACTIVITY_LAB:'1',PINKIE_HALO_OFF:'0'});
  copyFileSync(new URL('./activity-lab-plugin.mjs',import.meta.url),join(ext,'activity.mjs'));
  const host=readFileSync(new URL('./duet-halo.mjs',import.meta.url),'utf8');
  writeFileSync(join(ext,'duet-halo.mjs'),host.replace('../../services/mode-architecture/','./'));
  json(join(ext,'package.json'),{name:id,type:'module',version:'1.0.0',openclaw:{extensions:['./activity.mjs']}});
  json(join(ext,'openclaw.plugin.json'),{id,name:id,activation:{onStartup:true},contracts:{tools:['computer','app_browser','duet_check']},
    configSchema:{type:'object',additionalProperties:false,properties:{}}});
  const cfg=JSON.parse(readFileSync(config));
  cfg.plugins={allow:[id],load:{paths:[ext]},entries:{[id]:{enabled:true}}};
  json(config,cfg);
  await start();
  const trace=join(dir,'trace.json');
  const inspect={action:'get_window_state',arguments:{pid,window_id,include_screenshot:false}};
  const form=name=>({action:'window_form',arguments:{...pin.wps,fields:[{name,value:'示例'}]}});
  const ok=async p=>{
    const r=await invoke(p);
    assert.equal(r.isError,false,r.details?.error);
    return r.details;
  };
  try{
    await ok(inspect);
    assert.equal((await invoke({},true,'duet_check')).details.count,0);
    const wait=await ok({action:'window_wait',arguments:{pid,window_id,window_title,expect_labels:['模拟完成标志'],wait_ms:5600}});
    assert.equal(wait.state,'timeout');
    assert.ok(wait.reads>=2);
    const failure=await invoke({action:'run_steps',arguments:{pid,window_id,steps:[]}});
    assert.equal(failure.isError,true);
    assert.equal(read('wps').edits,0);
    await ok(inspect);
    const done=await ok(form('通知 B2'));
    assert.equal(done.verified,1);
    assert.equal(read('wps').first,'示例');
    assert.equal(read('wps').edits,1);
    const browser=await invoke({action:'fast',template:'links',url:page},true,'app_browser');
    assert.equal(browser.details?.pages?.[0]?.engine,'webview2');
    check();
  }finally{
    if(existsSync(trace)){
      const report=JSON.parse(readFileSync(trace));
      console.log('A16',JSON.stringify({...report,lines:report.lines.map(s=>{
        const [,at,elapsed,key,text]=s.split(' ');
        return [+at,+elapsed,key,Buffer.from(text,'base64').toString()];
      })}));
    }
  }
  const result=JSON.parse(readFileSync(trace));
  assert.equal(result.held,false);
  assert.equal(result.edits,1);
  const labels={reading:'读取窗口',thinking:'思考',calling:'调用工具',executing:'操作',waiting:'等待响应',locating:'找窗口',refresh:'复查',typing:'填写',verifying:'核对结果'};
  const sequence=['reading','thinking','calling','thinking','waiting','waiting:elapsed','blocked','executing','blocked','paused','refresh','thinking','locating','typing','verifying','thinking'];
  for(const s of result.lines){
    const [,at,elapsed,key,encoded]=s.split(' ');
    const keyName=key.split(':')[0];
    const caption=Buffer.from(encoded,'base64').toString();
    const seconds=Math.floor(+elapsed/1000);
    assert.ok(+at>=+elapsed&&+elapsed>=0);
    if(key==='paused'||key==='blocked')assert.equal(caption,key==='paused'?'碧琪已暂停操控':'碧琪需要重新核对');
    else if(key==='')assert.equal(caption,'碧琪正在使用电脑');
    else{
      assert.ok(labels[keyName],key);
      assert.equal(caption,seconds<4?'碧琪正在'+labels[keyName]:
        labels[keyName]+(keyName==='waiting'?'':'中')+' · '+seconds+' 秒');
      if(sequence[0]==='waiting:elapsed'&&key==='waiting:elapsed')assert.ok(+elapsed>=4000&&+elapsed<4500);
    }
    if(key===sequence[0])sequence.shift();
  }
  assert.deepEqual(sequence,[]);
}

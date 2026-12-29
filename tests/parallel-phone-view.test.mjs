import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLiveScreen} from '../services/mode-architecture/live-screen.mjs';
import {createBrowserShot} from '../services/mode-architecture/official-service.mjs';
import {browserLane,browserViewFields} from '../services/mode-architecture/app-browser.mjs';

const phone={who:'phone'},session='agent:main:phone',environment={PINKIE_BROWSER_DESK:'1'};
const view={source:'desktop',tabId:'untrusted',session:'ignored'};
function screen(browserShot){
  const jobs=[];
  const live=createLiveScreen({browserShot,worker:{async run(job){
    jobs.push(job);
    const data=job.op==='encode'?(job.pngBase64||'waiting'):(job.window?'window':'desktop');
    return {data,hash:data,source:job.source||data};
  }}});
  return {live,jobs};
}
test('desktop-default phone follows trusted session receipts, first good parallel page and next window, not arbitrary frame params',async()=>{
  const seen=[];
  const {live,jobs}=screen(async target=>{
    seen.push(target);
    return target.tabId;
  });
  const params={action:'fast',pages:[{url:'https://example.test'}]};
  await live.gate('app_browser',params,session,'one');
  assert.equal((await live.frame(view,phone)).data,'waiting');
  assert.deepEqual(seen[0],{session,tabId:undefined});
  live.finished('app_browser',session,params,false,{pages:[{ok:false,tabId:'bad'},{ok:true,tabId:'ok'}]},'one');
  assert.equal((await live.frame(view,phone)).data,'ok');
  await live.gate('app_browser',{action:'snapshot',tabId:'next'},session,'two');
  live.finished('app_browser',session,params,true,{tabId:'obsolete'},'one');
  assert.equal((await live.frame(view,phone)).data,'next');
  assert.ok(jobs.every(j=>j.op==='encode'&&!j.pointer));
  await live.gate('computer',{action:'window_probe',arguments:{pid:3,window_id:5}},session,'three');
  assert.equal((await live.frame({source:'focus'},phone)).data,'window');
  assert.deepEqual(jobs.at(-1).window,{pid:3,window_id:5});
});
test('late tab pixels are discarded on tab or session change; missing screenshots do not reveal desktop',async()=>{
  const delayed=Promise.withResolvers();
  const {live,jobs}=screen(({tabId})=>tabId==='A'?delayed.promise:Promise.resolve(tabId==='B'?'B':null));
  await live.gate('app_browser',{action:'snapshot',tabId:'A'},session);
  const old=live.frame(view,phone);
  await live.gate('app_browser',{action:'snapshot',tabId:'B'},session+'other');
  delayed.resolve('never-return');
  assert.equal((await old).data,'B');
  await live.gate('app_browser',{action:'snapshot',tabId:'C'},session);
  assert.equal((await live.frame(view,phone)).data,'waiting');
  assert.equal(jobs.at(-1).waiting,true);
  assert.ok(jobs.every(j=>j.op==='encode'));
  live.control({action:'take'},phone);
  assert.equal((await live.frame(view,phone)).data,'desktop');
  live.control({action:'release'},phone);
  assert.equal((await live.frame(view,phone)).data,'waiting');
});
test('browser viewer uses the same hashed owner and exact tab as the tool, refuses substitutions and removes screenshots',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'duet-shot-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const first=browserViewFields(session,'A',environment);
  assert.notEqual(first.deskOwner,browserViewFields(session+'other','A',environment).deskOwner);
  assert.equal(first.focus,false);assert.equal(first.fullPage,false);
  assert.equal(first.deskMode,'main');
  assert.equal(browserViewFields('','A',environment),null);
  let calls=0;
  const shot=createBrowserShot({available:()=>true,environment,request:async(action,p)=>{
    calls++;
    assert.equal(action,'screenshot');assert.deepEqual(p,first);
    const path=join(dir,'fixture.png');
    writeFileSync(path,'pixels');
    return {ok:true,result:{path,tabId:calls===1?'B':'A',manual:calls===2}};
  }});
  assert.equal(await shot({session}),null);
  assert.equal(calls,0);
  assert.equal(await shot({session,tabId:'A'}),null);
  assert.equal(await shot({session,tabId:'A'}),null);
  assert.equal(await shot({session,tabId:'A'}),Buffer.from('pixels').toString('base64'));
  assert.deepEqual(readdirSync(dir),[]);
});
test('a phone capture never races an app command; additional passive polls yield, other owners stay independent',async()=>{
  const pending=Promise.withResolvers();
  let writes=0;
  const inFlight=browserLane('x',true,()=>pending.promise);
  const write=browserLane('x',false,async()=>++writes);
  assert.equal(await browserLane('x',true,()=>assert.fail()),null);
  assert.equal(await browserLane('y',true,()=>3),3);
  assert.equal(writes,0);
  pending.resolve('pixels');
  assert.equal(await inFlight,'pixels');
  assert.equal(await write,1);
  const waiting=Promise.withResolvers();
  const command=browserLane('x',false,()=>waiting.promise);
  assert.equal(await browserLane('x',true,()=>assert.fail()),null);
  waiting.resolve();await command;
  assert.equal(await browserLane('x',true,()=>2),2);
});

test('simultaneous Android and gateway views of one tab share the shot, not encoding or later captures',async()=>{
  const pending=Promise.withResolvers();
  let captures=0;
  const {live,jobs}=screen(()=>browserLane('duet-same-owner',true,async()=>{
    captures++;
    return captures===1?pending.promise:'fresh';
  }));
  await live.gate('app_browser',{action:'snapshot',tabId:'A'},session,'a');
  const first=live.frame({...view,maxEdge:480,quality:50},phone);
  await new Promise(resolve=>setImmediate(resolve));
  const other=live.frame({...view,maxEdge:640,quality:64},{who:'other'});
  pending.resolve('same pixels');
  assert.deepEqual((await Promise.all([first,other])).map(r=>r.data),['same pixels','same pixels']);
  assert.equal(captures,1);
  assert.deepEqual(jobs.map(j=>j.maxEdge).sort(),[480,640]);
  assert.equal((await live.frame(view,phone)).data,'fresh');
  assert.equal(captures,2);
  assert.ok(jobs.every(j=>j.op==='encode'&&j.source==='browser'&&!j.waiting));
});
test('switching sessions with the same tab ID invalidates both sizes and does not join another session’s capture',async()=>{
  const old=Promise.withResolvers(),started=Promise.withResolvers();
  const {live,jobs}=screen(async target=>{
    if(target.session===session){started.resolve();return old.promise;}
    return 'second';
  });
  const params={action:'snapshot',tabId:'same-id'};
  await live.gate('app_browser',params,session,'a');
  const viewers=[480,640].map(maxEdge=>live.frame({...view,maxEdge},phone));
  await started.promise;
  await live.gate('app_browser',params,session+'other','b');
  assert.equal((await live.frame(view,phone)).data,'second');
  old.resolve('stale');
  assert.deepEqual((await Promise.all(viewers)).map(r=>r.data),['second','second']);
  assert.ok(jobs.every(j=>j.op==='encode'));
});

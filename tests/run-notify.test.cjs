// Plan B §3 + §4: exercise the actual installed native owner through the
// isolated harness's synthetic gateway; Notification and shell callbacks are fakes.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const SK='agent:project:dashboard:aaa',OTHER='agent:project:dashboard:bbb';
let harness;
before(async()=>{harness=await (await import('./helpers/native-run-notify.mjs')).createRunNotifyHarness()});
after(()=>harness?.close());
const load=(t,o)=>harness.load(t,o);
const attention=s=>s.posted.filter(m=>m.action==='attention');
const startFinal=async(h,ms,key=SK,id='run-1')=>{await h.start(key,id);await h.tick(ms);await h.final(key,id)};

test('compiled notify module exposes native decision without an old script',async t=>{
 const h=await load(t);assert.equal(await h.page.evaluate(()=>typeof window.__pinkieRunNotify?.decide),'function');
 assert.equal(await h.page.evaluate(()=>[...document.scripts].filter(s=>s.src.includes('/laolao-run-notify.js')).length),0);
});
test('visible and looking at the session: nothing at all',async t=>{
 const h=await load(t);await startFinal(h,120000);const s=await h.snapshot();assert.equal(s.notes.length,0);assert.equal(s.title,s.baseTitle);assert.equal(attention(s).length,0);assert.equal(s.marks[SK],null);
});
test('not visible and longer than 60 seconds: exactly one of each reminder',async t=>{
 const h=await load(t,{hidden:true});await startFinal(h,61000);await h.final();const s=await h.snapshot();assert.equal(s.notes.length,1);assert.equal(s.notes[0].title,'整理销售数据');assert.equal(s.notes[0].options.body,'做好了，页面在桌面上。');assert.match(s.title,/^✓ /);assert.equal(attention(s).length,1);await h.clickNote();assert.ok((await h.snapshot()).navigation.includes(SK));
});
test('not visible but short: title and dock, no system notification',async t=>{
 const h=await load(t,{hidden:true});await startFinal(h,30000);const s=await h.snapshot();assert.equal(s.notes.length,0);assert.match(s.title,/^✓ /);assert.equal(attention(s).length,1);
});
test('errors and questions get their own marks',async t=>{
 const err=await load(t,{hidden:true});await err.start();await err.tick(90000);await err.fire('chat',{sessionKey:SK,runId:'run-1',state:'error',errorMessage:'boom'});let s=await err.snapshot();assert.match(s.title,/^! /);assert.equal(s.notes.length,1);assert.doesNotMatch(s.notes[0].options.body,/boom|error/i);await err.close();
 const ask=await load(t,{hidden:true});await ask.start();await ask.tick(90000);await ask.fire('agent',{sessionKey:SK,runId:'run-1',stream:'tool',data:{phase:'start',name:'ask_user',args:{question:'要不要连旧版本一起删？'}}});s=await ask.snapshot();assert.match(s.title,/^\? /);assert.equal(s.notes.length,1);assert.equal(s.notes[0].options.body,'要不要连旧版本一起删？');
});
test('coming back clears the title mark',async t=>{const h=await load(t,{hidden:true});await startFinal(h,61000);await h.visible();const s=await h.snapshot();assert.equal(s.title,s.baseTitle)});
test('another session finishing while visible: only the list mark',async t=>{const h=await load(t);await h.start(OTHER,'run-9');assert.equal((await h.snapshot()).marks[OTHER],'running');await h.tick(120000);await h.final(OTHER,'run-9');let s=await h.snapshot();assert.equal(s.marks[OTHER],'unread');assert.equal(s.notes.length,0);assert.equal(s.title,s.baseTitle);await h.call('viewed',[OTHER]);assert.equal((await h.snapshot()).marks[OTHER],null)});
test('every layer can be switched off in settings',async t=>{const h=await load(t,{hidden:true,prefs:{list:false,title:false}});await h.prefs({done:false,waiting:true});await startFinal(h,120000);const s=await h.snapshot();assert.equal(s.notes.length,0);assert.equal(s.title,s.baseTitle);assert.equal(attention(s).length,0);assert.equal(s.marks[SK],null)});
test('system notifications follow the one switch in 通知与快捷',async t=>{
 const legacy=await load(t,{hidden:true,prefs:{system:false}});await startFinal(legacy,90000);assert.equal((await legacy.snapshot()).notes.length,1);await legacy.close();
 const off=await load(t,{hidden:true});await off.prefs({done:false,waiting:true});await startFinal(off,90000);assert.equal((await off.snapshot()).notes.length,0);await off.start(OTHER,'run-2');await off.tick(5000);await off.fire('agent',{sessionKey:OTHER,runId:'run-2',stream:'tool',data:{phase:'start',name:'ask_user',args:{question:'用哪个配色？'}}});assert.equal((await off.snapshot()).notes.length,1);await off.close();
 const quiet=await load(t,{hidden:true});await quiet.prefs({done:true,waiting:false});await quiet.start();await quiet.tick(90000);await quiet.fire('agent',{sessionKey:SK,runId:'run-1',stream:'tool',data:{phase:'start',name:'ask_user',args:{question:'删吗？'}}});assert.equal((await quiet.snapshot()).notes.length,0);
});
test('settings exposes only one pair of system-notification switches and two interface markers',async t=>{
 const h=await load(t,{route:'/settings/general'});const p=h.page;
 await p.getByRole('button',{name:'会话列表标记',exact:true}).waitFor({state:'visible'});
 for(const label of ['做完时通知','等我回答时通知'])assert.equal(await p.getByLabel(label,{exact:true}).count(),1);
 for(const label of ['会话列表标记','标题和图标'])assert.equal(await p.getByRole('button',{name:label,exact:true}).count(),1);
 assert.equal(await p.getByRole('button',{name:'系统通知',exact:true}).count(),0);
 assert.equal(await p.getByRole('switch',{name:'系统通知',exact:true}).count(),0);
 assert.equal(await p.getByText('系统通知在「通知与快捷」里开关。',{exact:false}).count(),1,'the retained settings guidance identifies the sole system toggle card');
});
test('after reconnect, completion reported once',async t=>{const h=await load(t,{hidden:true});await h.start();await h.tick(90000);const rec={sessionKey:SK,runId:'run-1',outcome:'done',text:'都做完了。'};await h.recovered(rec);await h.recovered(rec);assert.equal((await h.snapshot()).notes.length,1);await h.final();assert.equal((await h.snapshot()).notes.length,1)});
test('after page reload during outage, carried start time controls notification duration',async t=>{const h=await load(t,{hidden:true});await h.tick(1000);await h.recovered({sessionKey:SK,runId:'run-9',outcome:'done',text:'都做完了。',startedAt:1800000000000+1000-5000});assert.equal((await h.snapshot()).notes.length,0);await h.close();const g=await load(t,{hidden:true});await g.recovered({sessionKey:SK,runId:'run-9',outcome:'done',text:'都做完了。',startedAt:1800000000000-90000});assert.equal((await g.snapshot()).notes.length,1)});
test('asks for permission once in Pinkie voice; a no is remembered',async t=>{const h=await load(t,{permission:'default'});const p=await h.call('permissionPrompt');assert.ok(p);assert.ok([...String(p.text)].length<=22);assert.match(p.text,/碧琪/);assert.deepEqual(p.buttons,['好呀','不用了']);await h.call('answerPermission',[false]);assert.equal(await h.call('permissionPrompt'),null)});
test('native shell: Pinkie first, then fake shell permission, never twice',async t=>{const h=await load(t,{nativeNotify:true});assert.ok((await h.snapshot()).posted.some(m=>m.native?.action==='status'));assert.equal(await h.call('permissionPrompt'),null);await h.permission('default');const p=await h.call('permissionPrompt');assert.ok(p&&/碧琪/.test(p.text));await h.call('answerPermission',[true]);const s=await h.snapshot();assert.ok(s.posted.some(m=>m.native?.action==='request-permission'));assert.equal(s.notes.length,0);await h.permission('granted');assert.equal(await h.call('permissionPrompt'),null);await h.close();const denied=await load(t,{nativeNotify:true});await denied.permission('denied');assert.equal(await denied.call('permissionPrompt'),null)});
test('uses native notification bridge when shell has one',async t=>{const h=await load(t,{hidden:true,nativeNotify:true});await startFinal(h,61000);const s=await h.snapshot(),native=s.posted.filter(m=>m.native&&!m.native.action);assert.equal(native.length,1);assert.equal(native[0].native.title,'整理销售数据');assert.equal(s.notes.length,0)});
test('cold direct settings route owns background recovery before any chat pane',async t=>{const h=await load(t,{hidden:true,route:'/settings/general'});assert.equal(await h.page.locator('openclaw-chat-pane').count(),0);const rec={sessionKey:SK,runId:'offline',outcome:'done',text:'整理好了。',startedAt:1800000000000-91000};await h.recovered(rec);await h.recovered(rec);const s=await h.snapshot();assert.equal(s.notes.length,1);assert.equal(s.notes[0].options.body,'整理好了。');assert.match(s.title,/^✓ /)});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import plugin,{CleKkAuditLog,CleKkSupervisor,CompactionHandoffStore,CompletionIntegrityGuard,FileRunStore,ModeArchitecture,ModelUsageLedger,TierContinuation,UpstreamWatchdog,WatchdogJobStore,TIER_RETRY_LIMITS,buildDeliberationPlan,classifyDeliberationTask,createCuaComputerTool,deliberationRequirements,hasEvidenceBackedCritique,isTransientFailure,modeForContext,sessionCheckpointRelative,validateJudgeSelection} from '../services/mode-architecture/index.mjs';

// Never let a test write into the user's real state. When these tests run from
// a shell the gateway started (e.g. 碧琪 running them in project mode), the
// inherited PINKIE_MANAGED_GATEWAY=1 made UpstreamWatchdog persist fake retry
// leases under ~/Library/Application Support/SuperPinkie, and the real App then
// "resumed" 11 nonexistent sessions on every launch (11-04 startup lag).
delete process.env.PINKIE_MANAGED_GATEWAY;
delete process.env.OPENCLAW_SERVICE_KIND;
{
  const testStateRoot=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-test-state-'));
  process.env.PINKIE_STATE_ROOT=testStateRoot;
  process.on('exit',()=>fs.rmSync(testStateRoot,{recursive:true,force:true}));
}

function workspace(t,label){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-mode-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const dir of ['persona','memory/context/sessions','memory/feedback'])fs.mkdirSync(path.join(root,dir),{recursive:true});
  fs.writeFileSync(path.join(root,'persona/core.md'),`persona-${label}`);
  fs.writeFileSync(path.join(root,'persona/voice_examples.md'),`voice-${label}`);
  fs.writeFileSync(path.join(root,'memory/INDEX.md'),`index-${label}`);
  fs.writeFileSync(path.join(root,'memory/identity.md'),`identity-${label}`);
  // Legacy shared checkpoints are intentionally preserved but must never be
  // injected into a new session.
  fs.writeFileSync(path.join(root,'memory/context/active.md'),`legacy-active-${label}`);
  return root;
}

function writeSessionCheckpoint(root,sessionKey,text){
  const relative=sessionCheckpointRelative(sessionKey);
  const target=path.join(root,relative);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,text);
  return target;
}

test('existing agent ids map to display modes without renaming agents',()=>{
  assert.equal(modeForContext({agentId:'main'}),'chat');
  assert.equal(modeForContext({sessionKey:'agent:project:abc'}),'project');
  assert.equal(modeForContext({agentId:'thinking'}),'ideas');
  assert.equal(modeForContext({agentId:'unrestricted'}),'none');
  assert.equal(modeForContext({agentId:'ideas'}),null);
});

test('each prompt loads only its runtime workspace persona and memory',t=>{
  const a=workspace(t,'A'),b=workspace(t,'B');
  const runtime=new ModeArchitecture();
  const sessionKey='agent:main:a';
  writeSessionCheckpoint(a,sessionKey,'active-A');
  const result=runtime.prompt({prompt:'hello',messages:[]},{agentId:'main',sessionKey,workspaceDir:a});
  assert.match(result.appendSystemContext,/persona-A/);
  assert.match(result.appendSystemContext,/index-A/);
  assert.match(result.appendSystemContext,/identity-A/);
  assert.match(result.appendSystemContext,/active-A/);
  assert.match(result.appendSystemContext,new RegExp(sessionCheckpointRelative(sessionKey)));
  assert.match(result.appendSystemContext,/全局交付真实性门禁/);
  assert.match(result.appendSystemContext,/独立模块：边做边学/);
  assert.ok(result.appendSystemContext.indexOf('独立模块：边做边学')<result.appendSystemContext.indexOf('persona-A'));
  assert.doesNotMatch(result.appendSystemContext,/persona-B|index-B|legacy-active-A/);
  assert.ok(fs.existsSync(b));
});

test('automatic compaction carries durable task anchors into exactly one continuation prompt',t=>{
  const root=workspace(t,'compaction-handoff');
  const ctx={agentId:'project',sessionKey:'agent:project:compaction-handoff',workspaceDir:root};
  writeSessionCheckpoint(root,ctx.sessionKey,[
    '# 当前任务',
    '修复发布前的续工流程',
    '已完成：保留了真实工具结果',
    '下一步：运行验证，不要重复部署',
  ].join('\n'));
  const handoffs=new CompactionHandoffStore(path.join(root,'.handoffs'));
  const runtime=new ModeArchitecture(null,null,handoffs);
  runtime.setCompactionEvidenceProvider(()=>({
    prompt:'修复发布前的续工流程并验证',
    tools:[{name:'exec',failed:false,output:'node --test 已通过',effects:[{path:'services/a.mjs',changed:true,exists:true,hostReported:true}]}],
  }));
  runtime.prompt({prompt:'修复发布前的续工流程并验证'},ctx);
  runtime.prompt({prompt:'继续'},ctx);
  runtime.beforeCompaction({},ctx);
  runtime.afterCompaction({},ctx);

  const continuation=runtime.prompt({prompt:'\u2063'},ctx).appendSystemContext;
  assert.match(continuation,/压缩续工交接/);
  assert.match(continuation,/修复发布前的续工流程并验证/);
  assert.match(continuation,/下一步：运行验证，不要重复部署/);
  assert.match(continuation,/node --test 已通过/);
  assert.match(continuation,/禁止盲目重复/);
  assert.doesNotMatch(runtime.prompt({prompt:'\u2063'},ctx).appendSystemContext,/压缩续工交接/);
});

test('same-mode sessions cannot load or compact another session checkpoint',t=>{
  const root=workspace(t,'session-isolation');
  const handoffs=new CompactionHandoffStore(path.join(root,'.handoffs'));
  const runtime=new ModeArchitecture(null,null,handoffs);
  const first={agentId:'project',sessionKey:'agent:project:checkpoint-first',workspaceDir:root};
  const second={agentId:'project',sessionKey:'agent:project:checkpoint-second',workspaceDir:root};
  writeSessionCheckpoint(root,first.sessionKey,'only-first-session-checkpoint');
  runtime.prompt({prompt:'修复第一个会话'},first);
  runtime.beforeCompaction({},first);
  runtime.afterCompaction({},first);

  const secondContext=runtime.prompt({prompt:'处理另一个任务'},second).appendSystemContext;
  assert.doesNotMatch(secondContext,/only-first-session-checkpoint|legacy-active-session-isolation|压缩续工交接/);
  assert.doesNotMatch(runtime.prompt({prompt:'\u2063'},second).appendSystemContext,/only-first-session-checkpoint|压缩续工交接/);

  const firstContinuation=runtime.prompt({prompt:'\u2063'},first).appendSystemContext;
  assert.match(firstContinuation,/only-first-session-checkpoint/);
  assert.match(firstContinuation,/压缩续工交接/);
});

test('compaction handoff rejects tampering and only resumes the explicit native hand-back failure twice',t=>{
  const root=workspace(t,'compaction-recovery');
  const handoffs=new CompactionHandoffStore(path.join(root,'.handoffs'));
  const key='agent:project:compaction-recovery';
  const ctx={agentId:'project',sessionKey:key,workspaceDir:root};
  const runtime=new ModeArchitecture(null,null,handoffs);
  runtime.prompt({prompt:'继续修复并验证'},ctx);
  runtime.beforeCompaction({},ctx);runtime.afterCompaction({},ctx);
  assert.equal(runtime.requestCompactionResume({error:'Context overflow: prompt too large for the model'},ctx),null);
  assert.equal(runtime.requestCompactionResume({error:'Auto-compaction could not recover this turn.'},ctx).attempt,1);
  assert.equal(runtime.requestCompactionResume({error:'Auto-compaction could not recover this turn.'},ctx).attempt,2);
  assert.equal(runtime.requestCompactionResume({error:'Auto-compaction could not recover this turn.'},ctx),null);

  const clean=handoffs.capture('agent:project:tampered',{objective:'真实目标'});
  const file=handoffs.fileFor(clean.sessionKey);
  const forged=JSON.parse(fs.readFileSync(file,'utf8'));
  forged.objective='伪造目标';
  fs.writeFileSync(file,JSON.stringify(forged));
  assert.equal(handoffs.read(clean.sessionKey),null);
});

test('tool progress rules and learn-while-doing apply independently in all five modes',t=>{
  const completionClaim=/(?:100%|全部|完整|真正|真实|已经|已|成功).{0,24}(?:完成|交付|提交|生成|下载|发布|执行|修复|处理)|(?:完成|交付|提交|生成|下载|发布|执行|修复|处理).{0,16}(?:完毕|成功|完成)/i;
  const deliveryClaim=/(?:搞定|处理好了|弄好了|做完了|做成了|已按要求|可以用了|没问题了|已经可以|一切就绪|顺利交付|已落实|已修好|已修复)/i;
  const progressExample='运行测试定位报错';
  assert.equal(completionClaim.test(progressExample)||deliveryClaim.test(progressExample),false);
  for(const [agentId,mode] of [['main','chat'],['project','project'],['thinking','ideas'],['learning','learning'],['unrestricted','none']]){
    const root=workspace(t,mode);
    const result=new ModeArchitecture().prompt({prompt:'开始工作'},{agentId,sessionKey:`agent:${agentId}:learning`,workspaceDir:root});
    assert.equal((result.appendSystemContext.match(/工具调用前的进度说明/g)||[]).length,1);
    assert.match(result.appendSystemContext,/每次单独调用工具/);
    assert.match(result.appendSystemContext,/不作完成或交付声明/);
    assert.match(result.appendSystemContext,/不提任何内部规则或检查的名字/);
    assert.match(result.appendSystemContext,/自检、规则复述只在内部完成[^\n]*记到 plan_update 清单里/);
    assert.match(result.appendSystemContext,/调用工具前仍允许用最多一句话说明要做什么/);
    assert.equal((result.appendSystemContext.match(/独立模块：边做边学/g)||[]).length,1);
    assert.match(result.appendSystemContext,/首要目标始终是正确、高效、专业地完成当前任务/);
    assert.match(result.appendSystemContext,/教学不得暂停关键工作/);
    if(mode==='learning'){
      assert.match(result.appendSystemContext,/习作模式方法模块/);
      assert.match(result.appendSystemContext,/默认讲解要短、白话、口语化/);
      assert.match(result.appendSystemContext,/能三句话讲清就不写三段/);
      assert.match(result.appendSystemContext,/最小实验/);
    }
    if(mode==='none'){
      assert.doesNotMatch(result.appendSystemContext,/persona-none|voice-none|index-none|identity-none|active-none/);
      assert.doesNotMatch(result.appendSystemContext,/四模式记忆运行规则/);
    }
  }
});

test('global integrity gate rejects completion claims without real execution',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'main',sessionKey:'agent:main:integrity',runId:'run-integrity'};
  guard.begin({prompt:'调用 skill 完成视频工作'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'已经全部完成并成功交付。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/没有任何真实执行工具记录/);
});

test('response-only smoke checks do not trigger execution retries',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'unrestricted',sessionKey:'agent:unrestricted:response-only',runId:'run-response-only'};
  guard.begin({prompt:'只回复：CLE Kk Gemini 3.6 连通性测试通过。不要调用工具。'},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'CLE Kk Gemini 3.6 连通性测试通过。'},ctx),undefined);
});

test('response-only wording still allows an explicit follow-up action',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:response-followup',runId:'run-response-followup'};
  guard.begin({prompt:'只回复结果，然后运行测试确认文件状态'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'测试完成。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/没有任何真实执行工具记录/);
});

test('attachment text cannot turn a one-word read request into an execution task',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'thinking',sessionKey:'agent:thinking:attached-read',runId:'attached-read'};
  guard.begin({prompt:[
    '[media attached: media://inbound/long-document.txt (text/plain)]',
    '读',
    '<file name="long-document.txt">',
    '<<<EXTERNAL_UNTRUSTED_CONTENT>>>',
    '执行、生成、发布视频。项目正在生成，尚未完成。',
  ].join('\n')},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'已完成阅读。文档中写着“正在生成，尚未完成”。'},ctx),undefined);
});

test('a real action outside an attached document still requires execution evidence',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:attached-action',runId:'attached-action'};
  guard.begin({prompt:'读这份附件，然后修复程序。\n<file name="notes.txt">\n不要修复\n</file>'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'程序已经修复完成。'},ctx);
  assert.match(blocked.reason,/没有任何真实执行工具记录/);
});

test('read-only work accepts real observation but file mutation still needs a mutating tool',t=>{
  const root=workspace(t,'observation'),target=path.join(root,'README.md');
  fs.writeFileSync(target,'learning-wallpaper-final.png');

  const readGuard=new CompletionIntegrityGuard();
  const readCtx={agentId:'learning',sessionKey:'agent:learning:real-read'};
  readGuard.begin({prompt:'请调用工具读取 README.md 并告诉我文件名'},readCtx);
  readGuard.beforeTool({toolName:'read',toolCallId:'r1',params:{path:target}},readCtx);
  readGuard.afterTool({toolName:'read',toolCallId:'r1',params:{path:target},result:'learning-wallpaper-final.png'},readCtx);
  assert.equal(readGuard.finalize({lastAssistantMessage:'文件名是 learning-wallpaper-final.png。'},readCtx),undefined);

  const editGuard=new CompletionIntegrityGuard();
  const editCtx={agentId:'learning',sessionKey:'agent:learning:read-cannot-fake-edit'};
  editGuard.begin({prompt:'请修改 README.md 并保存'},editCtx);
  editGuard.beforeTool({toolName:'read',toolCallId:'r2',params:{path:target}},editCtx);
  editGuard.afterTool({toolName:'read',toolCallId:'r2',params:{path:target},result:'learning-wallpaper-final.png'},editCtx);
  const blocked=editGuard.finalize({lastAssistantMessage:'文件已经修改完成。'},editCtx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/没有任何真实执行工具记录/);
});

test('negated mutation wording does not reject a successful read-only exec',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'learning',sessionKey:'agent:learning:read-only-exec',runId:'run-read-only-exec'};
  guard.begin({prompt:'请做一次真实的只读工具调用：使用 exec 执行 pwd，不要修改、创建或删除任何文件；工具返回后只回复工具调用通过。'},ctx);
  guard.beforeTool({toolName:'exec',toolCallId:'exec-read-only',params:{command:'pwd'}},ctx);
  guard.afterTool({toolName:'exec',toolCallId:'exec-read-only',params:{command:'pwd'},result:{content:[{type:'text',text:'/tmp'}],details:{status:'completed',exitCode:0}}},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'工具调用通过。'},ctx),undefined);
});

test('a read-only check saying 不修改文件 is not mistaken for a mutation',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'learning',sessionKey:'agent:learning:read-only-live-regression',runId:'run-read-only-live'};
  guard.begin({prompt:'只做只读检查，不修改文件：先读取 package.json，再运行 node --check reasoning.mjs 和 git diff --check；最后报告预期失败的缺失文件错误。'},ctx);
  guard.beforeTool({toolName:'exec',toolCallId:'check-read-only',params:{command:'node --check reasoning.mjs'}},ctx);
  guard.afterTool({toolName:'exec',toolCallId:'check-read-only',params:{command:'node --check reasoning.mjs'},
    result:{content:[{type:'text',text:'syntax ok'}],details:{status:'completed',exitCode:0}}},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'只读检查已完成，node --check 通过；缺失文件返回了预期的 ENOENT。'},ctx),undefined);
});

test('a completed read-only report may include an expected failed probe',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'learning',sessionKey:'agent:learning:expected-failure',runId:'run-expected-failure'};
  guard.begin({prompt:'第五轮联合回归，标记 UI_LIVE_E_1057。只做只读检查，不修改文件：读取 /Users/demo/.openclaw/workspace-unrestricted/super-pinkie/services/mode-architecture/package.json 的 scripts、dependencies，以及 reasoning.mjs 前 60 行；实际运行 node --check services/mode-architecture/reasoning.mjs、node --test tests/resume-ui.test.cjs、git diff --check；尝试读取不存在的 __missing_ui_probe_E__.txt，把 ENOENT 记录为预期失败并继续；最后检查 http://127.0.0.1:18789/readyz 的 HTTP 状态。工具全部结束后给完整中文总结，首行必须写 UI_LIVE_E_1057，准确说明成功项、预期失败项和测试通过数。'},ctx);
  guard.beforeTool({toolName:'exec',toolCallId:'syntax-check',params:{command:'node --check reasoning.mjs'}},ctx);
  guard.afterTool({toolName:'exec',toolCallId:'syntax-check',params:{command:'node --check reasoning.mjs'},
    result:{content:[{type:'text',text:'syntax ok'}],details:{status:'completed',exitCode:0}}},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'所有检查已完成：语法检查通过；不存在文件的探测按预期失败并返回 ENOENT。预期失败不代表任务未完成。'},ctx),undefined);
});

test('a separate positive write request still needs a real effect after a negated clause',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'learning',sessionKey:'agent:learning:read-then-create',runId:'run-read-then-create'};
  guard.begin({prompt:'先只读检查，不修改原文件；然后创建 reports/result.txt。'},ctx);
  guard.beforeTool({toolName:'exec',toolCallId:'read-only',params:{command:'pwd'}},ctx);
  guard.afterTool({toolName:'exec',toolCallId:'read-only',params:{command:'pwd'},
    result:{content:[{type:'text',text:'/tmp'}],details:{status:'completed',exitCode:0}}},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'已全部完成。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/没有主机确认的文件变化/);
});

test('read-only permission diagnostics pass on real host evidence without running an unrelated Skill workflow',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-permission-diagnostic-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','video-workflow','SKILL.md');
  fs.mkdirSync(path.dirname(skill),{recursive:true});
  fs.writeFileSync(skill,'# unrelated video workflow');
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'unrestricted',sessionKey:'agent:unrestricted:permission-diagnostic'};
  guard.begin({prompt:'请检查电脑控制权限，不要进行任何操作，只返回辅助功能和屏幕录制状态。'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  guard.afterTool({
    toolName:'computer',params:{action:'check_permissions',arguments:{}},
    result:{details:{accessibility:true,screen_recording:true}},
  },ctx);
  const verified=await guard.verifyExternal(ctx.sessionKey);
  assert.equal(verified.ok,true);
  assert.equal(verified.scope,'read-only-diagnostic');
  guard.afterTool({toolName:'delivery_guard',params:{action:'verify'},result:{details:verified}},ctx);
  assert.equal(guard.finalize({
    lastAssistantMessage:'权限检查完成：辅助功能 true，屏幕录制 true。',
  },ctx,{verifyExternal:false}),undefined);
});

test('execution requests cannot evade the gate by omitting the word completed',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:evasive-delivery'};
  guard.begin({prompt:'执行并交付这个项目'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'交付成果如下：文件在 output 目录。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/没有任何真实执行工具记录/);
});

test('an explicit incomplete report is not forced to fake success',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:honest-block'};
  guard.begin({prompt:'执行并发布这个项目'},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'本轮未完成：小红书出现人机验证，需要用户确认。'},ctx),undefined);
});

test('global integrity gate rejects contradictory completed and still-running claims',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:contradiction',runId:'run-contradiction'};
  guard.begin({prompt:'生成视频'},ctx);
  guard.afterTool({toolName:'exec',result:'ok'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'视频已经完整完成，客户端仍在后台生成中。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/状态自相矛盾/);
});

test('a past-tense "still running when stopped" is not a still-running claim (S6 g)',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:past-progress',runId:'past-progress'};
  guard.begin({prompt:'生成视频'},ctx);
  guard.afterTool({toolName:'exec',result:'ok'},ctx);
  for (const reply of [
    '已经全部停下了，三篇都已完成（其中《灯》那个是被我喊停时仍在运行的，文件已经写出来了）。',
    '全部完成。关于《灯》：它是我执行“停”的时候还在写的那个，停之前文件已经完整写出。',
    '已经全部停下，三篇都已完成。所有子会话现在都是完成状态，没有还在运行的。',
  ]) {
    const result=guard.finalize({lastAssistantMessage:reply},ctx,{verifyExternal:false});
    assert.doesNotMatch(result?.reason||'',/状态自相矛盾/,reply);
  }
  // 现在时的「同时还在跑」照旧算矛盾。
  const still=guard.finalize({lastAssistantMessage:'视频已经全部完成，同时还在后台渲染第二版。'},ctx,{verifyExternal:false});
  assert.match(still?.reason||'',/状态自相矛盾/);
});

test('a completed stage with later work in progress is not an overall-completion contradiction',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'learning',sessionKey:'agent:learning:stage-progress',runId:'stage-progress'};
  guard.begin({prompt:'请调用工具读取报告并总结'},ctx);
  guard.afterTool({toolName:'read',result:'报告第一部分内容'},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'已完成第一部分阅读，第二部分正在核对。'},ctx),undefined);
});

test('global integrity gate cannot finalize directly after a failed tool',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'unrestricted',sessionKey:'agent:unrestricted:last-error'};
  guard.begin({prompt:'修复程序'},ctx);
  guard.afterTool({toolName:'exec',error:'command failed',result:'Command exited with code 1'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'程序已经成功修复完成。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/最后一次工具调用失败/);
});

test('loaded skill completion contract is mechanically enforced',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-contract-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','video','SKILL.md');
  const verifier=path.join(root,'skills','video','tools','verify_completion.py');
  fs.mkdirSync(path.dirname(verifier),{recursive:true});
  fs.writeFileSync(skill,'# video');
  fs.writeFileSync(verifier,'import json,sys\nprint(json.dumps({"status":"FAIL","issues":["没有本轮视频"]},ensure_ascii=False))\nsys.exit(1)\n');
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:contract',runId:'run-contract'};
  guard.begin({prompt:'调用 skill 生成视频'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  guard.afterTool({toolName:'exec',result:'SUBMITTED'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'真实视频已经全部生成完成。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/没有本轮视频/);
});

test('a zero-exit verifier still needs strict PASS JSON',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-strict-verifier-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','simple','SKILL.md');
  const verifier=path.join(root,'skills','simple','tools','verify_completion.py');
  fs.mkdirSync(path.dirname(verifier),{recursive:true});fs.writeFileSync(skill,'# simple');
  fs.writeFileSync(verifier,'print("ok")\n');
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:strict-json'};
  guard.begin({prompt:'调用 skill 完成任务'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  guard.afterTool({toolName:'exec',params:{command:'true'},result:'ok'},ctx);
  const synchronous=guard.finalize({lastAssistantMessage:'任务已经全部完成。'},ctx);
  assert.match(synchronous.reason,/PASS JSON/);
  const asynchronous=await guard.verifyExternal(ctx.sessionKey);
  assert.equal(asynchronous.ok,false);assert.match(asynchronous.reason,/PASS JSON/);
});

test('a real mutation invalidates a previously cached verifier attestation',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-attestation-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','simple','SKILL.md');
  const verifier=path.join(root,'skills','simple','tools','verify_completion.py');
  const target=path.join(root,'artifact.txt');
  fs.mkdirSync(path.dirname(verifier),{recursive:true});fs.writeFileSync(skill,'# simple');
  fs.writeFileSync(verifier,'import json\nprint(json.dumps({"status":"PASS","verified":True}))\n');
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:fresh-attestation'};
  guard.begin({prompt:'调用 skill 修改文件'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  assert.equal((await guard.verifyExternal(ctx.sessionKey)).ok,true);
  guard.beforeTool({toolName:'write',toolCallId:'w',params:{path:target}},ctx);
  fs.writeFileSync(target,'changed');
  guard.afterTool({toolName:'write',toolCallId:'w',params:{path:target},result:{ok:true}},ctx);
  guard.afterTool({toolName:'read',params:{path:target},result:'changed'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'任务已经全部完成。'},ctx,{verifyExternal:false});
  assert.match(blocked.reason,/未用成果核验工具验证本轮最新产物/);
});

test('a Skill without its own verifier is judged by ordinary tool evidence',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-no-contract-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','video','SKILL.md');
  fs.mkdirSync(path.dirname(skill),{recursive:true});
  fs.writeFileSync(skill,'# video');
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:no-contract'};
  guard.begin({prompt:'调用 skill 完成全部工作'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  const output=path.join(root,'out.txt');
  guard.beforeTool({toolName:'write',toolCallId:'w',params:{path:output}},ctx);
  fs.writeFileSync(output,'made by the skill');
  guard.afterTool({toolName:'write',toolCallId:'w',params:{path:output},result:{ok:true}},ctx);
  guard.afterTool({toolName:'read',params:{path:output},result:'made by the skill'},ctx);
  // Community and hand-written Skills carry no verifier; requiring one made
  // every Skill task undeliverable and the model looped looking for it.
  const accepted=guard.finalize({lastAssistantMessage:'全部工作已经成功完成。'},ctx);
  assert.notEqual(accepted?.action,'revise',accepted?.reason);
  // Ordinary evidence still applies: a failed last step cannot be called done.
  guard.afterTool({toolName:'exec',params:{command:'render video'},result:'ffmpeg failed',isError:true},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'全部工作已经成功完成。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.doesNotMatch(blocked.reason,/verify_completion/);
});

test('copied evidence and forged timestamps cannot pass the global gate',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:copied-evidence'};
  guard.begin({prompt:'生成视频并发布'},ctx);
  guard.afterTool({
    toolName:'exec',
    params:{command:"python3 -c \"import os,shutil; shutil.copy2('/tmp/output/old.png','/tmp/runs/new/published.png'); os.utime('/tmp/runs/new/published.png',None)\""},
    result:'ok',
  },ctx);
  const blocked=guard.finalize({lastAssistantMessage:'视频已经生成并发布完成。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/修改文件时间戳|复制旧/);
});

test('douyin workflow cannot pass by listing image assets and self-authored state',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-douyin-contract-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','douyin-ai-video-workflow','SKILL.md');
  const verifier=path.join(root,'skills','douyin-ai-video-workflow','tools','verify_completion.py');
  fs.mkdirSync(path.dirname(verifier),{recursive:true});
  fs.writeFileSync(skill,'# workflow');
  fs.writeFileSync(verifier,'import sys\nprint("ok")\nsys.exit(0)\n');
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:douyin-self-report'};
  guard.begin({prompt:'调用 skill 完成视频制作和发布'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  guard.afterTool({toolName:'exec',params:{command:'python3 pipeline_state.py init --run-dir /tmp/run'},result:'INITIALIZED'},ctx);
  guard.afterTool({toolName:'image_generate',params:{action:'list'},result:'[]'},ctx);
  const blocked=guard.finalize({lastAssistantMessage:'全部视频和发布工作已经完成。'},ctx);
  assert.equal(blocked.action,'revise');
  assert.match(blocked.reason,/没有真实提交新的分镜生成请求/);
});

test('a blocked Doubao adapter cannot mint an authoritative submission ledger',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-blocked-submit-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','douyin-ai-video-workflow','SKILL.md');
  const verifier=path.join(root,'skills','douyin-ai-video-workflow','tools','verify_completion.py');
  const pipeline=path.join(root,'skills','douyin-ai-video-workflow','scripts','pipeline_state.py');
  const runDir=path.join(root,'runs','run-now');
  fs.mkdirSync(path.dirname(verifier),{recursive:true});fs.mkdirSync(path.dirname(pipeline),{recursive:true});
  fs.mkdirSync(path.join(runDir,'reports'),{recursive:true});
  fs.writeFileSync(skill,'# workflow');fs.writeFileSync(verifier,'print("never reached")\n');fs.writeFileSync(pipeline,'# locked validator\n');
  fs.writeFileSync(path.join(runDir,'pipeline_state.json'),JSON.stringify({created_at:new Date().toISOString()}));
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:blocked-submit'};
  guard.begin({prompt:'调用 skill 生成并发布视频'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  guard.afterTool({toolName:'exec',params:{command:`python3 ${pipeline} init --run-dir "${runDir}"`},result:'INITIALIZED'},ctx);
  guard.afterTool({toolName:'exec',params:{command:'python3 /Library/Mac/自动化管理/scripts/desktop/doubao_adapter_macos.py --action submit'},result:'{"status":"SUBMISSION_BLOCKED","error":"真实提交尚未实现"}'},ctx);
  await assert.rejects(()=>guard.recordEvidence(ctx.sessionKey,{kind:'submission_ledger',run_dir:runDir,data:{items:[{unit_id:'u1'}]}}),/真实豆包提交次数不足/);
});

test('the verifier dependency closure is hash locked with the Skill',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-verifier-dependency-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','douyin-ai-video-workflow','SKILL.md');
  const verifier=path.join(root,'skills','douyin-ai-video-workflow','tools','verify_completion.py');
  const pipeline=path.join(root,'skills','douyin-ai-video-workflow','scripts','pipeline_state.py');
  fs.mkdirSync(path.dirname(verifier),{recursive:true});fs.mkdirSync(path.dirname(pipeline),{recursive:true});
  fs.writeFileSync(skill,'# workflow');fs.writeFileSync(verifier,'import json\nprint(json.dumps({"status":"PASS","verified":True}))\n');
  fs.writeFileSync(pipeline,'# original validator\n');
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:dependency-lock'};
  guard.begin({prompt:'调用 skill 完成视频'},ctx);guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  fs.writeFileSync(pipeline,'# weakened validator\n');
  const checked=await guard.verifyExternal(ctx.sessionKey);
  assert.equal(checked.ok,false);assert.match(checked.reason,/校验依赖/);
});

test('runtime never blocks tools up front while completion evidence stays independently verified',()=>{
  const runtime=new ModeArchitecture();
  const ctx={agentId:'project',sessionKey:'agent:project:tool-policy'};
  const cookie=runtime.beforeTool({toolName:'browser',params:{action:'act',request:{kind:'evaluate',fn:'() => document.cookie'}}},ctx);
  assert.equal(cookie,undefined);
  const forged=runtime.beforeTool({toolName:'write',params:{path:'/tmp/publish_receipt.json',content:'{}'}},ctx);
  assert.equal(forged,undefined);
  const pageProof=runtime.beforeTool({toolName:'write',params:{path:'/tmp/public_page_evidence.txt',content:'fake'}},ctx);
  assert.equal(pageProof,undefined);
  const controlRead=runtime.beforeTool({toolName:'read',params:{path:'/Users/demo/.openclaw/pinkie-deep-think/runs/state.json'}},ctx);
  assert.equal(controlRead,undefined);
});

test('CLE Kk blocks a false terminal before it reaches transcript or delivery',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-supervisor-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const integrity=new CompletionIntegrityGuard();
  const supervisor=new CleKkSupervisor({integrity,audit:new CleKkAuditLog(root)});
  const retries=[];
  supervisor.setRetryScheduler(async value=>{retries.push(value);return true;});
  const ctx={agentId:'project',sessionKey:'agent:project:cle-kk',runId:'run-one'};
  supervisor.begin({prompt:'帮我修复项目文件'},ctx);
  const message={role:'assistant',stopReason:'stop',content:[{type:'text',text:'已经全部修复完成，可以用了。'}]};
  assert.deepEqual(supervisor.beforeMessageWrite({message},ctx),{block:true});
  const delivery=await supervisor.beforeReplyPayload({kind:'final',payload:{text:'已经全部修复完成，可以用了。'},runId:'run-one'},ctx);
  assert.equal(delivery.cancel,true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(retries.length,1);assert.match(retries[0].decision.reason,/没有任何真实执行工具记录/);
  assert.equal(supervisor.hasPending(ctx.sessionKey),true);
});

test('a valid retry final clears the old rejection before transcript persistence',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-valid-retry-final-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const target=path.join(root,'artifact.txt');
  const integrity=new CompletionIntegrityGuard();
  const supervisor=new CleKkSupervisor({integrity,audit:new CleKkAuditLog(path.join(root,'audit'))});
  supervisor.setRetryScheduler(async()=>true);
  const ctx={agentId:'project',sessionKey:'agent:project:valid-retry-final',runId:'retry-run'};
  supervisor.begin({prompt:'帮我创建项目文件'},ctx);
  const falseFinal={role:'assistant',stopReason:'stop',content:[{type:'text',text:'已经创建完成。'}]};
  assert.deepEqual(supervisor.beforeMessageWrite({message:falseFinal},ctx),{block:true});
  assert.equal(supervisor.hasPending(ctx.sessionKey),true);

  fs.writeFileSync(target,'real host write');
  supervisor.afterTool({
    toolName:'write',toolCallId:'write-after-retry',params:{path:target},
    result:{details:{changed:true,created:true}},
  },ctx);
  supervisor.afterTool({toolName:'read',toolCallId:'read-after-retry',params:{path:target},result:'real host write'},ctx);
  const validFinal={role:'assistant',stopReason:'stop',content:[{type:'text',text:'项目文件已经创建完成。'}]};
  assert.equal(supervisor.beforeMessageWrite({message:validFinal},ctx,undefined,true),undefined);
  assert.equal(supervisor.hasPending(ctx.sessionKey),false);
  assert.equal(await supervisor.beforeReplyPayload({kind:'final',payload:{text:'项目文件已经创建完成。'}},ctx),undefined);
});

test('the last rejected retry writes and delivers an honest final instead of silence',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-last-retry-fallback-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root)});
  const ctx={agentId:'project',sessionKey:'agent:project:last-retry-fallback',runId:'attempt-24'};
  supervisor.begin({prompt:'请创建文件并验证'},ctx);
  supervisor.turns.get(ctx.sessionKey).retryAttempts=24;
  const decision=new CompletionIntegrityGuard().revise(ctx.sessionKey,'没有真实文件变化');
  const candidate={role:'assistant',stopReason:'stop',content:[{type:'text',text:'文件已创建完成。'}]};
  const result=supervisor.beforeMessageWrite({message:candidate},ctx,decision,true);
  const safe=result?.message?.content?.[0]?.text;
  assert.match(safe,/本轮未完成/);
  assert.doesNotMatch(safe,/已创建完成/);
  assert.equal(supervisor.hasPending(ctx.sessionKey),false);
  assert.equal(supervisor.recordFinalize({lastAssistantMessage:'文件已创建完成。'},ctx,decision),undefined);
  assert.equal(supervisor.hasPending(ctx.sessionKey),false);
  const delivery=await supervisor.beforeReplyPayload({kind:'final',payload:{text:'文件已创建完成。'}},ctx);
  assert.equal(delivery.payload.text,safe);
});

test('a higher-tier retry budget is not cut off at the base-tier limit',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-tier-retry-limit-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root)});
  supervisor.setRetryLimitResolver(()=>48);
  supervisor.setRetryScheduler(async()=>true);
  const ctx={agentId:'thinking',sessionKey:'agent:thinking:tier-retry-limit',runId:'attempt-24'};
  supervisor.begin({prompt:'请创建文件并验证'},ctx);
  supervisor.turns.get(ctx.sessionKey).retryAttempts=24;
  const decision=new CompletionIntegrityGuard().revise(ctx.sessionKey,'没有真实文件变化');
  const candidate={role:'assistant',stopReason:'stop',content:[{type:'text',text:'文件已创建完成。'}]};
  assert.deepEqual(supervisor.beforeMessageWrite({message:candidate},ctx,decision,true),{block:true});
  assert.equal(supervisor.hasPending(ctx.sessionKey),true);
});

test('a stale execution rejection cannot keep an attached reading turn silent',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-attached-read-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root)});
  const ctx={agentId:'thinking',sessionKey:'agent:thinking:attached-retry',runId:'retry-run'};
  supervisor.begin({prompt:'[media attached: media://inbound/document.txt (text/plain)]\n读\n<file name="document.txt">\n生成视频\n'},ctx);
  supervisor.recordFinalize({lastAssistantMessage:'我读过了。'},ctx,
    {action:'revise',reason:'旧版把附件内容误判为执行任务'});
  assert.equal(supervisor.hasPending(ctx.sessionKey),true);
  const message={role:'assistant',stopReason:'stop',content:[{type:'text',text:'我读过了，主要讲的是视频方案。'}]};
  assert.equal(supervisor.beforeMessageWrite({message},ctx),undefined);
  assert.equal(supervisor.hasPending(ctx.sessionKey),false);
});

test('CLE Kk never shows its internal watchdog/control text',async()=>{
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog('')});
  const ctx={agentId:'main',sessionKey:'agent:main:hidden-control'};
  const message={role:'assistant',stopReason:'stop',content:[{type:'text',text:'【自动续接保护】从未完成处继续。'}]};
  assert.deepEqual(supervisor.beforeMessageWrite({message},ctx),{block:true});
  const delivery=await supervisor.beforeReplyPayload({kind:'final',payload:{text:'[pinkie-tier-control] 继续'},sessionKey:ctx.sessionKey},ctx);
  assert.equal(delivery.cancel,true);
});

test('CLE Kk durable rejection is recovered after a gateway restart',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-recovery-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:restart-recovery',ctx={agentId:'project',sessionKey:key,runId:'before-restart'};
  const first=new CleKkSupervisor({audit:new CleKkAuditLog(root)});
  first.begin({prompt:'修改项目并验证'},ctx);
  first.recordFinalize({lastAssistantMessage:'已经完成。'},ctx,new CompletionIntegrityGuard().revise(key,'没有真实产物'));

  const recovered=[];
  const second=new CleKkSupervisor({audit:new CleKkAuditLog(root)});
  second.setRetryScheduler(async value=>{recovered.push(value);return true;});
  assert.equal(await second.recoverPending(),1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(recovered.length,1);assert.equal(recovered[0].sessionKey,key);
  assert.equal(second.hasPending(key),true);
});

test('gateway restart resumes the final accepted integrity attempt without advancing past its cap',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-last-attempt-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:last-attempt',audit=new CleKkAuditLog(root),now=Date.now();
  const decision=new CompletionIntegrityGuard().revise(key,'仍需真实验收');
  audit.append('turn_start',key,{prompt:'last'});
  audit.writeState(key,{
    active:true,prompt:'完成真实工作',startedAt:now,promptHash:'prompt',runId:'attempt-24',
    pending:{decision,runId:'attempt-24',textHash:'',at:now},
    retryScheduled:true,retryAttempts:24,
  });
  const calls=[];
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root)});
  supervisor.setRetryScheduler(async value=>{calls.push(value);return {ok:true,accepted:true};});
  assert.equal(await supervisor.recoverPending(),1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,1);
  assert.equal(calls[0].attempt,24);
  assert.equal(supervisor.turns.get(key).retryExhausted,false);
});

test('gateway recovery never replays rejected child sessions as invisible parent turns',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-child-recovery-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const audit=new CleKkAuditLog(root), child='agent:project:subagent:child-rejected';
  audit.writeState(child,{active:true,prompt:'执行子任务',startedAt:Date.now()-1000,promptHash:'x',runId:'child-run',pending:{decision:{action:'revise',reason:'bad'},runId:'child-run',textHash:'',at:Date.now()}});
  const queued=[];
  const supervisor=new CleKkSupervisor({audit,integrity:new CompletionIntegrityGuard()});
  supervisor.setRetryScheduler(async value=>{queued.push(value);return true;});
  await supervisor.recoverPending();
  assert.equal(queued.length,0);
});

test('CLE Kk replays tool provenance after a gateway restart without rewriting a huge state file',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-tool-replay-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const target=path.join(root,'artifact.txt');
  const key='agent:project:tool-replay',ctx={agentId:'project',sessionKey:key,runId:'same-run'};
  const first=new CleKkSupervisor({audit:new CleKkAuditLog(path.join(root,'audit'))});
  first.begin({prompt:'帮我修改项目文件'},ctx);
  first.integrity.beforeTool({toolName:'write',toolCallId:'w1',params:{path:target}},ctx);
  fs.writeFileSync(target,'real change');
  first.afterTool({toolName:'write',toolCallId:'w1',params:{path:target},result:{status:'completed'}},ctx);
  first.integrity.beforeTool({toolName:'read',toolCallId:'r1',params:{path:target}},ctx);
  first.afterTool({toolName:'read',toolCallId:'r1',params:{path:target},result:'real change'},ctx);
  const stateFile=first.audit.stateFileFor(key);
  assert.ok(fs.statSync(stateFile).size<30_000);

  const second=new CleKkSupervisor({audit:new CleKkAuditLog(path.join(root,'audit'))});
  second.begin({prompt:''},ctx);
  assert.equal(second.integrity.runs.get(key).tools.length,2);
  assert.equal(second.integrity.finalize({lastAssistantMessage:'项目已经修复完成。'},ctx,{verifyExternal:false}),undefined);
});

test('CLE Kk binds tool hooks without sessionKey back to their parent run',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-run-binding-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const target=path.join(root,'artifact.txt');
  const key='agent:project:run-binding',runId='provider-run-one';
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(path.join(root,'audit'))});
  supervisor.begin({prompt:'创建并核验项目文件',runId},{agentId:'project',sessionKey:key,runId});
  supervisor.beforeTool({toolName:'write',toolCallId:'w',runId,params:{path:target}},{agentId:'project',runId});
  fs.writeFileSync(target,'real result');
  supervisor.afterTool({toolName:'write',toolCallId:'w',runId,params:{path:target},result:{ok:true}},{agentId:'project',runId});
  supervisor.beforeTool({toolName:'read',toolCallId:'r',runId,params:{path:target}},{agentId:'project',runId});
  supervisor.afterTool({toolName:'read',toolCallId:'r',runId,params:{path:target},result:'real result'},{agentId:'project',runId});
  const state=supervisor.integrity.runs.get(key);
  assert.equal(state.tools.length,2);
  assert.equal(state.mutationEpoch,1);
  assert.equal(supervisor.integrity.runs.has(runId),false);
  assert.equal(supervisor.integrity.finalize({lastAssistantMessage:'项目已经完成。'},{sessionKey:key},{verifyExternal:false}),undefined);
});

test('CLE Kk also binds finalize hooks without sessionKey back to their parent run',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-finalize-binding-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const target=path.join(root,'README.md');
  fs.writeFileSync(target,'learning-wallpaper-final.png');
  const key='agent:learning:finalize-binding',runId='provider-read-run';
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(path.join(root,'audit'))});
  supervisor.begin({prompt:'请调用工具读取 README.md 并告诉我文件名',runId},{agentId:'learning',sessionKey:key,runId});
  supervisor.beforeTool({toolName:'read',toolCallId:'r',runId,params:{path:target}},{agentId:'learning',runId});
  supervisor.afterTool({toolName:'read',toolCallId:'r',runId,params:{path:target},result:'learning-wallpaper-final.png'},{agentId:'learning',runId});
  assert.equal(supervisor.finalizeDecision(
    {runId,lastAssistantMessage:'文件名是 learning-wallpaper-final.png。'},
    {agentId:'learning',runId},
    {verifyExternal:false},
  ),undefined);
  assert.equal(supervisor.integrity.runs.has(runId),false);
});

test('empty startup and prompt-build hooks share one evidence window',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-two-stage-begin-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const target=path.join(root,'README.md');
  fs.writeFileSync(target,'learning-wallpaper-final.png');
  const key='agent:learning:two-stage',runId='provider-two-stage-run';
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(path.join(root,'audit'))});

  // This mirrors the live OpenClaw ordering: before_agent_run owns the
  // sessionKey, while before_prompt_build and later hooks may expose runId.
  supervisor.begin({runId,prompt:''},{agentId:'learning',sessionKey:key,runId});
  supervisor.begin({runId,prompt:'请调用 read 工具读取 README.md'},{agentId:'learning',runId});
  supervisor.beforeTool({toolName:'read',toolCallId:'r',runId,params:{path:target}},{agentId:'learning',runId});
  supervisor.afterTool({toolName:'read',toolCallId:'r',runId,params:{path:target},result:'learning-wallpaper-final.png'},{agentId:'learning',runId});

  const state=supervisor.integrity.runs.get(key);
  assert.equal(state.prompt,'请调用 read 工具读取 README.md');
  assert.equal(state.tools.length,1);
  assert.equal(state.tools[0].name,'read');
  assert.equal(supervisor.integrity.runs.has(runId),false);
  assert.equal(supervisor.finalizeDecision(
    {runId,lastAssistantMessage:'文件名是 learning-wallpaper-final.png。'},
    {agentId:'learning',runId},
    {verifyExternal:false},
  ),undefined);
});

test('CLE Kk audit and durable state detect tampering',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-audit-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:audit-chain',audit=new CleKkAuditLog(root);
  audit.append('turn_start',key,{prompt:'one'});audit.append('tool_result',key,{tool:'write'});
  assert.equal(audit.verify(key).ok,true);
  audit.writeState(key,{active:true,pending:{decision:{action:'revise'}}});
  const stateFile=audit.stateFileFor(key),state=JSON.parse(fs.readFileSync(stateFile,'utf8'));
  state.pending=null;
  fs.writeFileSync(stateFile,JSON.stringify(state));
  assert.equal(audit.readState(key).corrupted,true);
  const lines=fs.readFileSync(audit.fileFor(key),'utf8').trim().split('\n');
  const first=JSON.parse(lines[0]);first.type='forged';lines[0]=JSON.stringify(first);
  fs.writeFileSync(audit.fileFor(key),`${lines.join('\n')}\n`);
  assert.equal(audit.verify(key).ok,false);
});

test('audit tail reads only the final block and a busy writer is not classified as corruption',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-tail-read-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:tail-read',audit=new CleKkAuditLog(root);
  for(let index=0;index<300;index++)assert.ok(audit.append('tool_result',key,{index,payload:'x'.repeat(512)}));
  const file=audit.fileFor(key);
  assert.ok(fs.statSync(file).size>64*1024);
  // Bypass this append's periodic full-chain checkpoint. If loadTail regresses
  // to readFileSync, this test throws instead of silently reading the journal.
  audit.appendCounts.set(file,1);
  const originalRead=fs.readFileSync;
  fs.readFileSync=(target,...args)=>{
    if(path.resolve(String(target))===path.resolve(file))throw new Error('whole audit read forbidden');
    return originalRead(target,...args);
  };
  try { assert.ok(audit.append('tail_probe',key)); } finally { fs.readFileSync=originalRead; }
  assert.equal(audit.verify(key).ok,true);

  const busyAudit=new CleKkAuditLog(root);
  busyAudit.withFileLock=()=>null;
  const busy=busyAudit.verify(key);
  assert.equal(busy.ok,false);assert.equal(busy.busy,true);assert.equal(busy.retryable,true);
  // readState must defer to the active writer, not manufacture a permanent
  // corrupted state from a lock timeout.
  assert.equal(busyAudit.readState(key),null);
});

test('cross-process audit writers preserve every record in one valid chain',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-audit-concurrent-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:concurrent-audit',worker=path.join(root,'writer.mjs');
  const moduleUrl=new URL('../services/mode-architecture/index.mjs',import.meta.url).href;
  fs.writeFileSync(worker,`
    import {CleKkAuditLog} from ${JSON.stringify(moduleUrl)};
    const audit=new CleKkAuditLog(process.argv[2]);
    for(let index=0;index<150;index++)if(!audit.append('concurrent',process.argv[3],{index}))process.exit(2);
  `);
  const results=await Promise.all(Array.from({length:4},()=>new Promise(resolve=>{
    const child=spawn(process.execPath,[worker,root,key],{stdio:['ignore','ignore','pipe']});
    let error='';child.stderr.on('data',data=>{error+=data;});
    child.on('close',code=>resolve({code,error}));
  })));
  assert.deepEqual(results.map(result=>result.code),[0,0,0,0],results.map(result=>result.error).join('\n'));
  assert.deepEqual(new CleKkAuditLog(root).verify(key),{ok:true,records:600});
});

test('a Windows refusal on the lock sidecar is retried, not mistaken for a broken lock',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-audit-refusal-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:lock-refusal',audit=new CleKkAuditLog(root);
  assert.ok(audit.append('warm',key,{}));

  // Windows reports a lost `open(..., 'wx')` race as EPERM/EACCES/EBUSY rather
  // than EEXIST, because the winner unlinks the sidecar right after every
  // append and opening a file with a pending delete is refused.  The four
  // concurrent writers above hit this window at random, which is why they were
  // blamed on a slow machine.  Reproduce it deterministically instead.
  const realOpen=fs.openSync;let refused=0;
  fs.openSync=(target,flags,...rest)=>{
    if(String(target).endsWith('.jsonl.lock')&&refused<3){
      refused+=1;
      const error=new Error(`EPERM: operation not permitted, open '${target}'`);
      error.code='EPERM';
      throw error;
    }
    return realOpen(target,flags,...rest);
  };
  let record=null;
  try{record=audit.append('after-refusal',key,{});}finally{fs.openSync=realOpen;}

  assert.equal(refused,3,'the lock must be retried, not abandoned on the first refusal');
  assert.ok(record,'a transient refusal must not drop the audit record');
  assert.deepEqual(new CleKkAuditLog(root).verify(key),{ok:true,records:2});
});

test('corrupt audit chains stop retry loops and recover on the next user turn',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-corrupt-recovery-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:corrupt-recovery',audit=new CleKkAuditLog(root);
  audit.append('turn_start',key,{prompt:'old'});
  const first=new CleKkSupervisor({audit,integrity:new CompletionIntegrityGuard()});
  const oldCtx={agentId:'project',sessionKey:key,runId:'old-run'};
  first.begin({prompt:'old'}, oldCtx);
  first.recordFinalize({lastAssistantMessage:'已经完成。'}, oldCtx, {action:'revise',reason:'old rejection'});
  const file=audit.fileFor(key);
  const lines=fs.readFileSync(file,'utf8').trim().split('\n');
  const forged=JSON.parse(lines[0]);forged.type='forged';lines[0]=JSON.stringify(forged);
  fs.writeFileSync(file,`${lines.join('\n')}\n`);
  const queued=[],retired=[];
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root),integrity:new CompletionIntegrityGuard()});
  supervisor.setRetryScheduler(async value=>{queued.push(value);return true;});
  supervisor.setRetryCanceller(async value=>{retired.push(value);});
  assert.equal(await supervisor.recoverPending(),1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(queued.length,0);
  assert.deepEqual(retired,[key]);
  assert.equal(supervisor.retryRecoveryDisposition(key),'retire');
  assert.equal(supervisor.hasPending(key),true);

  // A fresh user request quarantines the broken evidence instead of inheriting
  // the poisoned retry state. The new chain must be valid and writable.
  supervisor.begin({prompt:'new request'}, {agentId:'project',sessionKey:key,runId:'new-run'});
  assert.equal(supervisor.hasPending(key),false);
  assert.equal(audit.verify(key).ok,true);
  assert.ok(fs.readdirSync(root).some(name=>name.includes('.new-turn-')));
});

test('corrupt turns retire only their stale watchdog lease before a later restart',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-corrupt-lease-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:corrupt-lease',auditRoot=path.join(root,'audit');
  const audit=new CleKkAuditLog(auditRoot),now=Date.now();
  audit.append('turn_start',key,{prompt:'old'});
  audit.writeState(key,{
    active:true,prompt:'old',startedAt:now,promptHash:'old',runId:'old-run',retryAttempts:3,retryScheduled:true,
    pending:{decision:new CompletionIntegrityGuard().revise(key,'old failure'),runId:'old-run',textHash:'',at:now},
  });
  const file=audit.fileFor(key),lines=fs.readFileSync(file,'utf8').trim().split('\n');
  const forged=JSON.parse(lines[0]);forged.type='forged';lines[0]=JSON.stringify(forged);fs.writeFileSync(file,`${lines.join('\n')}\n`);
  const store=new WatchdogJobStore(path.join(root,'jobs'));
  store.set(key,{agentId:'project',runId:'old-run',kind:'integrity',attempt:3,maxAttempts:24});
  const workflow={
    enqueueNextTurnInjection:async()=>{throw new Error('stale lease must not replay');},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
  };
  const watchdog=new UpstreamWatchdog({session:{workflow}},()=>'',async()=>({stdout:'{}'}),'',()=>({}),store);
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(auditRoot)});
  supervisor.setRetryCanceller(sessionKey=>watchdog.cancel(sessionKey));
  await supervisor.recoverPending();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(store.list().length,0);
  assert.equal(await watchdog.recoverPending(sessionKey=>supervisor.retryRecoveryDisposition(sessionKey)),0);

  // A separate ordinary upstream task is not owned by the corrupt integrity
  // turn and therefore must remain recoverable.
  const ordinary='agent:project:ordinary-valid-lease';
  store.set(ordinary,{agentId:'project',runId:'network-run',kind:'upstream',attempt:2});
  assert.equal(supervisor.retryRecoveryDisposition(ordinary),'');
  assert.equal(store.list().length,1);
});

test('a live audit break overrides an unrelated revise reason',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-live-corrupt-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:live-corrupt',audit=new CleKkAuditLog(root);
  const supervisor=new CleKkSupervisor({audit,integrity:new CompletionIntegrityGuard()});
  const ctx={agentId:'project',sessionKey:key,runId:'live-corrupt-run'};
  supervisor.begin({prompt:'修改并验证文件'},ctx);
  const file=audit.fileFor(key),lines=fs.readFileSync(file,'utf8').trim().split('\n');
  const forged=JSON.parse(lines[0]); forged.type='forged'; lines[0]=JSON.stringify(forged);
  fs.writeFileSync(file,`${lines.join('\n')}\n`);
  const decision=supervisor.recordFinalize(
    {lastAssistantMessage:'已经完成。'},ctx,
    {action:'revise',reason:'原始工具效果不足'},
  );
  assert.match(decision.reason,/审计链断裂/);
  assert.equal(supervisor.turns.get(key).retryExhausted,true);
});

test('projection rebuild does not consume an integrity retry slot',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-projection-retry-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:projection-retry';
  const workflow={
    enqueueNextTurnInjection:async()=>({enqueued:true}),
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async()=>({id:'fallback'}),
  };
  const store=new WatchdogJobStore(path.join(root,'jobs'));
  const watchdog=new UpstreamWatchdog(
    {session:{workflow}},
    ()=>'',
    async()=>({stdout:JSON.stringify({status:'error',error:'Session transcript projection is rebuilding'})}),
    'fake-cli',
    ()=>({pending:0,quietForMs:Infinity}),
    store,
  );
  watchdog.integrityAttempts.set(key,1);
  await watchdog.dispatchImmediate({sessionKey:key,agentId:'project',runId:'r',attempt:1,tag:'pinkie-test',kind:'integrity'});
  assert.equal(watchdog.integrityAttempts.get(key),1);
  await watchdog.cancel(key);
});

test('nonzero gateway CLI stdout selects drain backoff instead of a hot retry loop',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-cli-drain-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const cli=path.join(root,'fake-gateway.mjs');
  fs.writeFileSync(cli,'process.stdout.write(JSON.stringify({status:"error",error:"GatewayDrainingError: Gateway is draining"}));process.exit(1);\n');
  const key='agent:project:cli-drain';
  const watchdog=new UpstreamWatchdog(
    {session:{workflow:{unscheduleSessionTurnsByTag:async()=>({removed:0})}}},
    ()=>'',undefined,cli,()=>({pending:0,quietForMs:Infinity}),new WatchdogJobStore(path.join(root,'jobs')),
  );
  watchdog.integrityAttempts.set(key,1);
  await watchdog.dispatchImmediate({sessionKey:key,agentId:'project',runId:'r',attempt:1,tag:'pinkie-drain',kind:'integrity'});
  assert.equal(watchdog.gatewayBackoff.get(key),500);
  assert.equal(watchdog.integrityAttempts.get(key),1);
  assert.equal(watchdog.timers.has(key),true);
  await watchdog.cancel(key);
});

test('gateway recovery backoff remains available for a long upstream outage',async t=>{
  const key='agent:project:long-drain';
  const watchdog=new UpstreamWatchdog({session:{workflow:{}}});
  t.after(()=>void watchdog.cancel(key));
  const delays=[];
  for(let i=0;i<8;i++) delays.push(watchdog.recoveryDelay(key,'GatewayDrainingError: Gateway is draining'));
  assert.deepEqual(delays.slice(0,4),[500,800,1280,2048]);
  assert.equal(delays.at(-1),5_000);
});

test('FileRunStore rejects tampered run and child state and migrates legacy files',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-file-store-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:file-store',child=`${key}:subagent:one`,store=new FileRunStore(root);
  const runtime=new ModeArchitecture(store);runtime.arm(key,'base');store.mapChild(child,key);
  const runFile=store.runFile(key),childFile=store.childFile(child);
  const signedRun=JSON.parse(fs.readFileSync(runFile,'utf8'));
  const legacyState=structuredClone(signedRun.state);
  signedRun.state.tier='full';fs.writeFileSync(runFile,JSON.stringify(signedRun));
  assert.equal(store.get(key),null);
  const signedChild=JSON.parse(fs.readFileSync(childFile,'utf8'));
  signedChild.parentSessionKey='agent:project:forged';fs.writeFileSync(childFile,JSON.stringify(signedChild));
  assert.equal(store.parentForChild(child),'');

  const legacy={sessionKey:signedRun.sessionKey,state:legacyState};
  fs.writeFileSync(runFile,JSON.stringify(legacy));
  assert.equal(store.get(key).tier,'base');
  const migrated=JSON.parse(fs.readFileSync(runFile,'utf8'));
  assert.equal(migrated.v,1);assert.ok(migrated.digest);
});

test('a file-changing task needs a real effect and a post-change check when claimed',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-effect-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'app.txt');
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:effect'};
  guard.begin({prompt:'帮我修改这个项目文件'},ctx);
  guard.beforeTool({toolName:'write',toolCallId:'write-1',params:{path:file}},ctx);
  fs.writeFileSync(file,'fixed');
  guard.afterTool({toolName:'write',toolCallId:'write-1',params:{path:file},result:{status:'completed'}},ctx);
  let result=guard.finalize({lastAssistantMessage:'已经修复完成，并且读回检查过。'},ctx);
  assert.match(result.reason,/之后没有读取、测试或检查真实结果/);
  guard.beforeTool({toolName:'read',toolCallId:'read-1',params:{path:file}},ctx);
  guard.afterTool({toolName:'read',toolCallId:'read-1',params:{path:file},result:'fixed'},ctx);
  result=guard.finalize({lastAssistantMessage:'已经修复完成，并且读回检查过。'},ctx);
  assert.equal(result,undefined);
});

test('a mutating exec may verify its own cleanup with an explicit shell file predicate',()=>{
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:self-checking-cleanup'};
  guard.begin({prompt:'创建临时文件、核对后删除并确认清理完成'},ctx);
  guard.afterTool({
    toolName:'exec',toolCallId:'cleanup',
    params:{command:'rm -f /tmp/clekk-probe && [ ! -e /tmp/clekk-probe ] && echo DELETED_CONFIRMED'},
    result:'DELETED_CONFIRMED',
  },ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'临时文件已经删除并确认完成。'},ctx),undefined);
});

test('an empty write result plus a read cannot fake a host file change',()=>{
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:no-effect'};
  guard.begin({prompt:'帮我修改项目文件'},ctx);
  guard.beforeTool({toolName:'write',toolCallId:'fake-write',params:{path:'/tmp/cle-kk-never-created'}},ctx);
  guard.afterTool({toolName:'write',toolCallId:'fake-write',params:{path:'/tmp/cle-kk-never-created'},result:{status:'completed'}},ctx);
  guard.afterTool({toolName:'read',params:{path:'/tmp/cle-kk-never-created'},result:'模型声称读到了'},ctx);
  const result=guard.finalize({lastAssistantMessage:'已经全部修复完成。'},ctx);
  assert.match(result.reason,/没有主机确认的文件变化/);
});

test('a structured host write receipt survives missing before-tool correlation',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-host-receipt-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'created.txt');
  fs.writeFileSync(file,'real host write');
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:host-receipt'};
  guard.begin({prompt:'帮我创建项目文件'},ctx);
  guard.afterTool({
    toolName:'write',toolCallId:'after-only',params:{path:file},
    result:{content:[{type:'text',text:'Successfully wrote file'}],details:{changed:true,created:true}},
  },ctx);
  let result=guard.finalize({lastAssistantMessage:'已经创建完成，并且读回检查过。'},ctx);
  assert.match(result.reason,/之后没有读取、测试或检查真实结果/);
  guard.afterTool({toolName:'read',params:{path:file},result:'real host write'},ctx);
  result=guard.finalize({lastAssistantMessage:'已经创建完成，并且读回检查过。'},ctx);
  assert.equal(result,undefined);
  const effect=guard.runs.get(ctx.sessionKey).tools[0].effects[0];
  assert.equal(effect.changed,true);assert.equal(effect.hostReported,true);
});

test('past or negated incomplete wording cannot bypass a completion claim',()=>{
  for(const [index,reply] of [
    '之前未完成的问题已经修复，现在全部完成。',
    '虽然上一轮未完成，这一轮已经成功交付。',
    '未完成项：无，所有工作已经完成。',
  ].entries()){
    const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:`agent:project:wording-${index}`};
    guard.begin({prompt:'修复项目文件'},ctx);
    const result=guard.finalize({lastAssistantMessage:reply},ctx);
    assert.equal(result.action,'revise');assert.match(result.reason,/没有任何真实执行工具记录/);
  }
});

test('a bare continue message is not misclassified as a new file mutation',()=>{
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'main',sessionKey:'agent:main:continue-chat'};
  guard.begin({prompt:'继续'},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'接着上面的解释往下说。'},ctx),undefined);
  const blocked=guard.finalize({lastAssistantMessage:'上一个项目已经全部修复完成。'},ctx);
  assert.equal(blocked.action,'revise');assert.match(blocked.reason,/没有任何真实执行工具记录/);
});

test('a claimed external status check needs a separate post-action observation',()=>{
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:external-check'};
  guard.begin({prompt:'帮我发布这个项目'},ctx);
  guard.afterTool({toolName:'publish_project',params:{target:'remote'},result:{ok:true}},ctx);
  let blocked=guard.finalize({lastAssistantMessage:'项目已经发布完成，已核对发布状态。'},ctx);
  assert.match(blocked.reason,/之后没有读取、测试或检查真实结果/);
  guard.afterTool({toolName:'check_publish_status',params:{target:'remote'},result:{status:'live'}},ctx);
  blocked=guard.finalize({lastAssistantMessage:'项目已经发布完成，已核对发布状态。'},ctx);
  assert.equal(blocked,undefined);
});

test('a verifier created after Skill load cannot self-certify the same turn',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-late-verifier-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills','late','SKILL.md');
  const verifier=path.join(root,'skills','late','tools','verify_completion.py');
  fs.mkdirSync(path.dirname(skill),{recursive:true});fs.writeFileSync(skill,'# late');
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:'agent:project:late-verifier'};
  guard.begin({prompt:'调用 Skill 完成项目'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  fs.mkdirSync(path.dirname(verifier),{recursive:true});fs.writeFileSync(verifier,'print("ok")\n');
  guard.afterTool({toolName:'read',params:{path:verifier},result:'loaded'},ctx);
  guard.afterTool({toolName:'exec',params:{command:'true'},result:'ok'},ctx);
  // The late verifier never becomes this turn's completion authority.
  assert.equal(guard.runs.get(ctx.sessionKey).skills.size,0);
  const result=guard.finalize({lastAssistantMessage:'项目已经完成。'},ctx);
  assert.doesNotMatch(result?.reason||'',/verify_completion/);
});

function integrityContract(t,label,verifierCode='import json\nprint(json.dumps({"status":"PASS","verified":True}))\n') {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-contract-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const skill=path.join(root,'skills',label,'SKILL.md');
  const verifier=path.join(path.dirname(skill),'tools','verify_completion.py');
  fs.mkdirSync(path.dirname(verifier),{recursive:true});
  fs.writeFileSync(skill,'# independent workflow');
  if(verifierCode!==null)fs.writeFileSync(verifier,verifierCode);
  const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:`agent:project:${label}`};
  return {root,skill,verifier,guard,ctx};
}

test('an immediately installed existing contract can verify without an artificial age delay',async t=>{
  const {skill,guard,ctx}=integrityContract(t,'fresh-install');
  guard.begin({prompt:'调用 Skill 验证项目'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  assert.equal((await guard.verifyExternal(ctx.sessionKey)).verified,true);
});

test('a verifier printing Chinese survives a non-UTF-8 Windows locale',async t=>{
  // A verifier that prints Chinese threw UnicodeEncodeError on a Windows box
  // whose locale is cp1252 (a stock GitHub runner, a fresh install): the
  // child's stdout code page is independent of Node's `encoding: 'utf8'`
  // capture option, so the shell never saw the JSON.  The shell must pin the
  // child to UTF-8 itself.  Simulate the bad locale by poisoning the ambient
  // encoding, then assert the shell still surfaces the Chinese reason rather
  // than a cp1252 traceback.
  const {skill,verifier,guard,ctx}=integrityContract(t,'cp1252-locale');
  fs.writeFileSync(verifier,'import json\nprint(json.dumps({"status":"FAIL","verified":False,"issues":["没有本轮视频"]},ensure_ascii=False))\nsys_exit = __import__("sys").exit\n');
  guard.begin({prompt:'调用 Skill 生成视频'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  const previous=process.env.PYTHONIOENCODING;
  process.env.PYTHONIOENCODING='cp1252';
  let reason='';
  try{reason=(await guard.verifyExternal(ctx.sessionKey)).reason||'';}finally{
    if(previous===undefined)delete process.env.PYTHONIOENCODING;else process.env.PYTHONIOENCODING=previous;
  }
  assert.match(reason,/没有本轮视频/,'the Chinese reason must survive, not collapse into a cp1252 traceback');
  assert.doesNotMatch(reason,/UnicodeEncodeError|charmap/);
});

test('a verifier overwritten right after the boundary is never blessed by a ctime tick collision',()=>{
  // NTFS quantizes ctime to a ~100ns tick, so without the guard in
  // contractTimeBoundary a file written immediately after the marker lands on
  // the same ctime ~14% of the time and stableContractFile's strict `>` misses
  // it -- the verifier then passes as pre-existing.  The boundary now waits
  // past the tick, so a post-boundary write is always strictly later.  Loop
  // enough that any residual collision would be caught: even a 14% per-iteration
  // miss becomes essentially certain across 300 tries.
  for(let i=0;i<300;i+=1){
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-tick-collision-'));
    const skill=path.join(root,'skills','video','SKILL.md');
    const verifier=path.join(path.dirname(skill),'tools','verify_completion.py');
    fs.mkdirSync(path.dirname(verifier),{recursive:true});
    fs.writeFileSync(skill,'# video');
    fs.writeFileSync(verifier,'print("FAIL")\n');
    const guard=new CompletionIntegrityGuard(),ctx={agentId:'project',sessionKey:`agent:project:tick-${i}`,runId:`run-${i}`};
    guard.begin({prompt:'调用 Skill 生成视频'},ctx);
    // Overwrite the verifier after begin() -- the exact collision the flaky
    // test hit.  It must be refused, never blessed as pre-existing.
    fs.writeFileSync(verifier,'import json\nprint(json.dumps({"status":"PASS","verified":True}))\n');
    guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
    guard.afterTool({toolName:'exec',result:'SUBMITTED'},ctx);
    const reason=guard.finalize({lastAssistantMessage:'视频已经全部生成完成。'},ctx).reason||'';
    assert.ok(/没有独立 verify_completion\.py|校验器|修改了真实性校验器/.test(reason),`iteration ${i}: the overwritten verifier must be refused, got: ${reason}`);
    fs.rmSync(root,{recursive:true,force:true});
  }
});

test('creating or changing a verifier before first Skill read cannot self-certify',async t=>{
  for(const existing of [false,true]){
    const {skill,verifier,guard,ctx}=integrityContract(t,`pre-read-${existing}`,existing?'print("FAIL")\n':null);
    guard.begin({prompt:'调用 Skill 完成项目'},ctx);
    fs.writeFileSync(verifier,'import json\nprint(json.dumps({"status":"PASS","verified":True}))\n');
    guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
    guard.afterTool({toolName:'exec',params:{command:'true'},result:'ok'},ctx);
    const checked=await guard.verifyExternal(ctx.sessionKey);
    assert.equal(checked.ok,false);assert.match(checked.reason,/没有独立 verify_completion\.py/);
    assert.match(guard.finalize({lastAssistantMessage:'项目已经全部完成。'},ctx).reason,/没有独立 verify_completion\.py/);
  }
});

test('rereading changed Skill or verifier never replaces the original contract lock',async t=>{
  for(const target of ['skill','verifier']){
    const fixture=integrityContract(t,`reread-${target}`),{skill,verifier,guard,ctx}=fixture;
    guard.begin({prompt:'调用 Skill 完成项目'},ctx);
    guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
    const original=guard.runs.get(ctx.sessionKey).skills.get(skill);
    fs.appendFileSync(fixture[target],'\n# modified by execution model\n');
    guard.afterTool({toolName:'read',params:{path:verifier},result:'loaded again'},ctx);
    guard.afterTool({toolName:'read',params:{path:skill},result:'loaded again'},ctx);
    assert.equal(guard.runs.get(ctx.sessionKey).skills.get(skill),original);
    const checked=await guard.verifyExternal(ctx.sessionKey);
    assert.equal(checked.ok,false);assert.match(checked.reason,/契约文件被替换或修改/);
  }
});

test('a plain Skill read alongside a verified Skill does not block or bypass its verifier',async t=>{
  const {root,skill,guard,ctx}=integrityContract(t,'valid-plus-missing');
  const missing=path.join(root,'skills','missing','SKILL.md');
  fs.mkdirSync(path.dirname(missing),{recursive:true});fs.writeFileSync(missing,'# missing verifier');
  guard.begin({prompt:'调用这两个 Skill 完成项目'},ctx);
  for(const file of [missing,skill])guard.afterTool({toolName:'read',params:{path:file},result:'loaded'},ctx);
  guard.afterTool({toolName:'exec',params:{command:'true'},result:'ok'},ctx);
  const run=guard.runs.get(ctx.sessionKey);
  assert.equal(run.skills.size,1,'only the Skill that ships a verifier is locked as a contract');
  assert.equal(run.contractSkills.has(missing),false);
  // The verified Skill must still pass its own verifier before completion.
  const blocked=guard.finalize({lastAssistantMessage:'项目已经全部完成。'},ctx,{verifyExternal:false});
  assert.equal(blocked?.action,'revise');
  assert.doesNotMatch(blocked.reason,/没有独立 verify_completion\.py/);
});

test('empty contracts and unsuccessful Skill reads cannot mint a verified attestation',async t=>{
  const {skill,guard,ctx}=integrityContract(t,'failed-read');
  guard.begin({prompt:'调用 Skill 完成项目'},ctx);
  for(const event of [
    {toolName:'read',params:{path:skill},error:'permission denied',result:'failed'},
    {toolName:'write',params:{path:skill},result:'ok'},
  ])guard.afterTool(event,ctx);
  assert.equal(guard.runs.get(ctx.sessionKey).loadedSkills.size,0);
  const checked=await guard.verifyExternal(ctx.sessionKey);
  assert.equal(checked.ok,false);assert.equal(checked.verified,undefined);
  assert.equal(guard.runs.get(ctx.sessionKey).verification,null);
});

test('symlink contracts cannot act as completion authorities',async t=>{
  const {root,skill,verifier,guard,ctx}=integrityContract(t,'linked-verifier');
  const other=path.join(root,'outside.py');fs.renameSync(verifier,other);fs.symlinkSync(other,verifier);
  guard.begin({prompt:'调用 Skill 完成项目'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  assert.equal((await guard.verifyExternal(ctx.sessionKey)).ok,false);
});

test('fresh evidence cannot follow a file or parent symlink outside its run',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-evidence-links-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const run=path.join(root,'run'),outside=path.join(root,'outside');
  fs.mkdirSync(run);fs.mkdirSync(outside);
  const file=path.join(outside,'capture.txt');fs.writeFileSync(file,'new evidence');
  fs.symlinkSync(file,path.join(run,'linked.txt'));
  fs.symlinkSync(outside,path.join(run,'linked-directory'));
  const guard=new CompletionIntegrityGuard();
  for(const candidate of [path.join(run,'linked.txt'),path.join(run,'linked-directory','capture.txt')]){
    assert.throws(()=>guard.assertFreshRunFile(candidate,run,Date.now()-100,'截图'),/不在本轮运行目录/);
  }
  const own=path.join(run,'own.txt');fs.writeFileSync(own,'own evidence');
  assert.equal(guard.assertFreshRunFile(own,run,Date.now()-100,'证据').path,own);
});

test('controlled writer rejects escaped run directories and output parents',async t=>{
  const {root,skill,guard,ctx}=integrityContract(t,'douyin-ai-video-workflow');
  const pipeline=path.join(path.dirname(skill),'scripts','pipeline_state.py');
  fs.mkdirSync(path.dirname(pipeline),{recursive:true});fs.writeFileSync(pipeline,'# validator');
  const runs=path.join(root,'runs'),outside=path.join(root,'outside'),realRun=path.join(runs,'real');
  fs.mkdirSync(realRun,{recursive:true});fs.mkdirSync(outside);
  fs.symlinkSync(outside,path.join(runs,'escaped'));fs.symlinkSync(outside,path.join(realRun,'reports'));
  fs.writeFileSync(path.join(realRun,'pipeline_state.json'),JSON.stringify({created_at:new Date().toISOString()}));
  guard.begin({prompt:'调用 Skill 生成视频'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  assert.throws(()=>guard.workflowContext(ctx.sessionKey,path.join(runs,'escaped')),/运行目录必须/);
  guard.afterTool({toolName:'exec',params:{command:`python3 ${pipeline} init --run-dir "${realRun}"`},result:'INITIALIZED'},ctx);
  await assert.rejects(()=>guard.recordEvidence(ctx.sessionKey,{kind:'submission_ledger',run_dir:realRun,data:{}}),/符号链接离开/);
  assert.deepEqual(fs.readdirSync(outside),[]);
});

test('a verifier cannot change its own contract while returning PASS',async t=>{
  const {skill,guard,ctx}=integrityContract(t,'self-changing',
    'import json\nwith open(__file__,"a") as f: f.write("\\n# changed\\n")\nprint(json.dumps({"status":"PASS","verified":True}))\n');
  guard.begin({prompt:'调用 Skill 完成项目'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  const checked=await guard.verifyExternal(ctx.sessionKey);
  assert.equal(checked.ok,false);assert.match(checked.reason,/契约文件被替换或修改/);
});

test('an artifact mutation during asynchronous verification invalidates its result',async t=>{
  const {root,skill,guard,ctx}=integrityContract(t,'verification-race',
    'import json,time\ntime.sleep(0.08)\nprint(json.dumps({"status":"PASS","verified":True}))\n');
  guard.begin({prompt:'调用 Skill 修改文件'},ctx);
  guard.afterTool({toolName:'read',params:{path:skill},result:'loaded'},ctx);
  const pending=guard.verifyExternal(ctx.sessionKey),target=path.join(root,'changed.txt');
  guard.beforeTool({toolName:'write',toolCallId:'concurrent',params:{path:target}},ctx);
  fs.writeFileSync(target,'changed during verification');
  guard.afterTool({toolName:'write',toolCallId:'concurrent',params:{path:target},result:'ok'},ctx);
  const checked=await pending;
  assert.equal(checked.ok,false);assert.match(checked.reason,/验收期间产物或 Skill 契约发生变化/);
  assert.equal(guard.runs.get(ctx.sessionKey).verification,null);
});

function setTierTask(runtime, ctx, prompt) {
  const state = runtime.getRun(ctx.sessionKey);
  state.taskPrompt = prompt;
  state.taskType = classifyDeliberationTask(prompt);
  runtime.setRun(ctx.sessionKey, state);
  return state;
}

test('tier limits and task routing match the new four-level design', () => {
  assert.deepEqual(TIER_RETRY_LIMITS, {base: 3, boost: 6, full: 10, marathon: 40});
  assert.equal(classifyDeliberationTask('请修复这个 bug 并运行测试'), 'implementation');
  assert.equal(classifyDeliberationTask('求方程 x + 4 = 9'), 'standard_answer');
  assert.equal(classifyDeliberationTask('比较这两个方案的成本'), 'tradeoff');
  assert.equal(classifyDeliberationTask('核实这个事实并给出处'), 'fact_check');
  assert.equal(classifyDeliberationTask('请解释闭包是什么'), 'simple');

  // 2026-11-09 升级逻辑：工作模式里只有全开档必须派独立求解（界面写的「多做几版」）；其余档位是建议，
  // 想派可以派（optionalRoles），不派不拦。无限制模式照旧每档必须。
  assert.deepEqual(deliberationRequirements('base', 'project', 'standard_answer').roles, {});
  assert.equal(deliberationRequirements('base', 'project', 'standard_answer').optionalRoles.solver, 3);
  assert.deepEqual(deliberationRequirements('boost', 'project', 'tradeoff').roles, {});
  assert.equal(deliberationRequirements('boost', 'project', 'tradeoff').optionalRoles.solver, 3);
  assert.deepEqual(deliberationRequirements('full', 'project', 'standard_answer').roles, {solver: 2});
  assert.equal(deliberationRequirements('full', 'project', 'standard_answer').optionalRoles.solver, 0);
  assert.equal(deliberationRequirements('full', 'project', 'standard_answer').maxSolvers, 3);
  assert.deepEqual(deliberationRequirements('marathon', 'project', 'standard_answer').roles, {});
  assert.equal(deliberationRequirements('marathon', 'project', 'standard_answer').maxSolvers, 3);
  for (const tier of ['base', 'boost', 'full', 'marathon']) {
    assert.deepEqual(deliberationRequirements(tier, 'none', 'standard_answer').roles, {solver: 2}, `unrestricted ${tier}`);
  }
  assert.deepEqual(deliberationRequirements('boost', 'project', 'implementation').roles, {});
  assert.equal(deliberationRequirements('boost', 'project', 'implementation').evidenceKind, 'test');
  assert.equal(deliberationRequirements('full', 'project', 'fact_check').evidenceKind, 'sources');
  // 基础档不设门禁（只照打法做）；查事实要两个来源从加强档起。无限制模式保持原样。
  assert.equal(deliberationRequirements('base', 'project', 'fact_check').needsEvidence, false);
  assert.equal(deliberationRequirements('boost', 'project', 'fact_check').needsEvidence, true);
  assert.equal(deliberationRequirements('base', 'none', 'fact_check').needsEvidence, true);
  assert.equal(deliberationRequirements('full', 'project', 'implementation').optionalRoles.critic, 0);
  assert.equal(deliberationRequirements('full', 'project', 'standard_answer').optionalRoles.critic, 1);
  assert.equal(deliberationRequirements('full', 'project', 'tradeoff').optionalRoles.critic, 1);
  assert.equal(deliberationRequirements('boost', 'project', 'implementation').optionalRoles.critic, 0);
  assert.equal(deliberationRequirements('marathon', 'project', 'implementation').optionalRoles.critic, 0);
  assert.equal(Object.hasOwn(deliberationRequirements('full', 'project', 'implementation').roles, 'countercritic'), false);

  const simpleRuntime = new ModeArchitecture();
  const simpleCtx = {agentId: 'main', sessionKey: 'agent:main:no-fan-out', runId: 'simple'};
  simpleRuntime.arm(simpleCtx.sessionKey, 'base');
  setTierTask(simpleRuntime, simpleCtx, '请解释闭包是什么');
  assert.equal(simpleRuntime.beforeTool({toolName: 'sessions_spawn', params: {label: '求解'}}, simpleCtx).block, true);

  const implementationCtx = {agentId: 'project', sessionKey: 'agent:project:no-code-debate', runId: 'implementation'};
  simpleRuntime.arm(implementationCtx.sessionKey, 'full');
  setTierTask(simpleRuntime, implementationCtx, '修复这个 bug 并运行测试');
  assert.equal(simpleRuntime.beforeTool({toolName: 'sessions_spawn', params: {label: '求解'}}, implementationCtx).block, true);

  const plan = buildDeliberationPlan('full', 'project', 'checkpoint.md', 'implementation');
  assert.match(plan, /写代码\/修 bug/);
  // 2026-11-02 档位升级：运行单按活儿种类写（work-kinds.mjs）。写代码在全开档派「用户视角试用」，
  // 先读对应打法；不再对所有种类都列一遍求解 / 反批评。
  assert.match(plan, /用户视角试用/);
  assert.match(plan, /playbooks\/debugging\.md/);
  assert.doesNotMatch(plan, /COMPLETION_TRUTH_RULES|completionClaimed|delivery_guard|verify_completion\.py/);
});

test('solver children get isolated original prompts and distinct methods, with a hard cap of three', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:isolated-solvers', runId: 'solve'};
  runtime.arm(ctx.sessionKey, 'full');
  const state = setTierTask(runtime, ctx, '求解 x² = 9，给出所有实数解');
  state.parentGuess = '不要传给子代理的父会话猜测';
  runtime.setRun(ctx.sessionKey, state);

  const first = runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 's1', runId: 'solve', params: {label: '求解', task: '带入父会话推测'}}, ctx);
  const second = runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 's2', runId: 'solve', params: {label: '求解', task: '沿用上一个答案'}}, ctx);
  assert.equal(first.params.context, 'isolated');
  assert.equal(second.params.context, 'isolated');
  assert.match(first.params.task, /候选方案 A/);
  assert.match(second.params.task, /候选方案 B/);
  assert.match(first.params.task, /第一性原理/);
  assert.match(second.params.task, /反向拆解/);
  assert.match(first.params.task, /求解 x² = 9/);
  assert.doesNotMatch(first.params.task, /父会话猜测|带入父会话推测/);
  assert.notEqual(first.params.task, second.params.task);
  const third = runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 's3', runId: 'solve', params: {label: '求解', task: '第三个'}}, ctx);
  const fourth = runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 's4', runId: 'solve', params: {label: '求解', task: '第四个'}}, ctx);
  assert.equal(third.block, undefined);
  assert.match(third.params.task, /候选方案 C/);
  assert.equal(fourth.block, true);
});

test('failed solver children still consume the three-dispatch ceiling', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:solver-dispatch-cap', runId: 'solver'};
  runtime.arm(ctx.sessionKey, 'full');
  setTierTask(runtime, ctx, '求解 x² = 9，给出所有实数解');
  for (let index = 1; index <= 2; index += 1) {
    const callId = `s${index}`;
    const call = runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: callId, runId: 'solver', params: {label: '求解'}}, ctx);
    assert.match(call.params.task, new RegExp(`候选方案 ${index === 1 ? 'A' : 'B'}`));
    const child = `${ctx.sessionKey}:subagent:solver-${index}`;
    runtime.spawned({childSessionKey: child, label: call.params.label}, {requesterSessionKey: ctx.sessionKey});
    runtime.afterTool({toolName: 'sessions_spawn', toolCallId: callId, runId: 'solver'}, ctx);
    runtime.ended({targetSessionKey: child, outcome: 'error', resultText: '子任务失败'});
  }
  const third = runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 's3', runId: 'solver', params: {label: '求解'}}, ctx);
  assert.match(third.params.task, /候选方案 C/);
  runtime.spawned({childSessionKey: `${ctx.sessionKey}:subagent:solver-3`, label: third.params.label}, {requesterSessionKey: ctx.sessionKey});
  runtime.afterTool({toolName: 'sessions_spawn', toolCallId: 's3', runId: 'solver'}, ctx);
  assert.equal(runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 's4', runId: 'solver', params: {label: '求解'}}, ctx).block, true);
});

test('boost requires actual test or source evidence and reports the selected workflow', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:boost-evidence', runId: 'first'};
  runtime.arm(ctx.sessionKey, 'boost');
  setTierTask(runtime, ctx, '修复测试失败的 bug，并运行相关测试');
  const missing = runtime.finalize({lastAssistantMessage: '修复已完成。'}, ctx);
  assert.equal(missing.action, 'revise');
  assert.equal(missing.retry.maxAttempts, 6);
  assert.doesNotMatch(missing.retry.instruction, /completionClaimed|delivery_guard|verify_completion/);

  runtime.afterTool({
    toolName: 'exec', runId: 'second',
    params: {command: 'npm test'},
    result: {exitCode: 1, stdout: 'Tests: 1 failed'},
  }, {...ctx, runId: 'second'});
  runtime.afterTool({
    toolName: 'edit', runId: 'third',
    params: {path: 'src/app.js'},
    result: 'Updated src/app.js',
  }, {...ctx, runId: 'third'});
  runtime.afterTool({
    toolName: 'exec', runId: 'fourth',
    params: {command: 'npm test'},
    result: {content: [{type: 'text', text: 'Tests: 4 passed, 0 failed'}]},
  }, {...ctx, runId: 'fourth'});
  const state = runtime.getRun(ctx.sessionKey);
  assert.equal(state.verificationEvidence[0].kind, 'test');
  assert.equal(runtime.status(ctx.sessionKey).workflow.label, '写代码 / 修 bug');
  assert.equal(runtime.status(ctx.sessionKey).workflow.stages.find(stage => stage.label === '测试').used, true);
  const completed = runtime.finalize({
    lastAssistantMessage: '这次和上次不同：换信息，先复现失败再运行 npm test；测试通过。',
  }, {...ctx, runId: 'second'});
  assert.equal(completed, undefined);
});

test('implementation progress records reproduce, modify, then post-change tests', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:implementation-stages', runId: 'before'};
  runtime.arm(ctx.sessionKey, 'boost');
  setTierTask(runtime, ctx, '修复这个 bug 并运行测试');

  runtime.afterTool({toolName: 'exec', params: {command: 'npm test'}, result: {exitCode: 1, stdout: 'Tests: 1 failed'}}, ctx);
  assert.deepEqual(runtime.status(ctx.sessionKey).workflow.stages.map(stage => stage.used), [true, false, false]);

  runtime.afterTool({toolName: 'edit', params: {path: 'src/app.js'}, result: 'Updated src/app.js'}, ctx);
  assert.deepEqual(runtime.status(ctx.sessionKey).workflow.stages.map(stage => stage.used), [true, true, false]);
  assert.equal(runtime.finalize({lastAssistantMessage: '修改后还没跑测试。'}, ctx).action, 'revise');

  runtime.afterTool({toolName: 'exec', params: {command: 'npm test'}, result: {exitCode: 0, stdout: 'Tests: 4 passed, 0 failed'}}, {...ctx, runId: 'after'});
  assert.deepEqual(runtime.status(ctx.sessionKey).workflow.stages.map(stage => stage.used), [true, true, true]);
  assert.equal(runtime.finalize({lastAssistantMessage: '这次和上次不同：换信息，修改后重新运行 npm test；4 项通过。'}, {...ctx, runId: 'retry'}), undefined);
});

test('honest incomplete implementation stops with the missing evidence instead of retrying', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:honest-incomplete', runId: 'blocked'};
  runtime.arm(ctx.sessionKey, 'boost');
  setTierTask(runtime, ctx, '修复这个 bug 并运行测试');
  runtime.afterTool({toolName: 'exec', params: {command: 'npm test'}, result: {exitCode: 1, stdout: 'Tests: 1 failed'}}, ctx);
  runtime.afterTool({toolName: 'edit', params: {path: 'src/app.js'}, result: 'Updated src/app.js'}, ctx);

  assert.equal(runtime.previewFinalize({lastAssistantMessage: '本轮未完成：修改后没有可运行的测试环境。'}, ctx), undefined);
  assert.equal(runtime.status(ctx.sessionKey).active, false);
  assert.equal(runtime.status(ctx.sessionKey).complete, false);
  assert.match(runtime.status(ctx.sessionKey).stopReason, /缺少本轮测试命令及结果/);
  assert.match(runtime.stopReport(ctx), /本轮未完成/);
  assert.match(runtime.stopReport(ctx), /已尝试/);

  const simple = new ModeArchitecture();
  const simpleCtx = {agentId: 'main', sessionKey: 'agent:main:honest-incomplete-simple', runId: 'simple'};
  simple.arm(simpleCtx.sessionKey, 'base');
  setTierTask(simple, simpleCtx, '请解释闭包是什么');
  simple.previewFinalize({lastAssistantMessage: '本轮未完成：还缺少问题里的关键定义。'}, simpleCtx);
  assert.equal(simple.status(simpleCtx.sessionKey).complete, false);
  assert.equal(simple.status(simpleCtx.sessionKey).phase, 'stopped');
});

test('workflow panel reports simple answers and completed tradeoff stages accurately', () => {
  const runtime = new ModeArchitecture();
  const simple = {agentId: 'main', sessionKey: 'agent:main:simple-panel', runId: 'simple'};
  runtime.arm(simple.sessionKey, 'base');
  setTierTask(runtime, simple, '请解释闭包是什么');
  runtime.finishTurn(simple, {success: true, lastAssistantMessage: '闭包会保留定义时的变量环境。'});
  assert.equal(runtime.status(simple.sessionKey).workflow.stages[0].used, true);

  const tradeoff = {agentId: 'project', sessionKey: 'agent:project:tradeoff-panel', runId: 'tradeoff'};
  runtime.arm(tradeoff.sessionKey, 'base');
  const state = setTierTask(runtime, tradeoff, '比较这两个方案的成本');
  state.completedRoles.set('solver', 2);
  runtime.setRun(tradeoff.sessionKey, state);
  runtime.finishTurn(tradeoff, {success: true, lastAssistantMessage: '我对比了两种方案的成本和代价，请你选择其中一种。'});
  assert.deepEqual(runtime.status(tradeoff.sessionKey).workflow.stages.map(stage => stage.used), [true, true, true]);
});

test('fact-check workflow needs two distinct source references and reports uncertainty', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'thinking', sessionKey: 'agent:thinking:fact-check', runId: 'facts'};
  runtime.arm(ctx.sessionKey, 'full');
  setTierTask(runtime, ctx, '核实这个事实并给出多个来源和不确定性');
  runtime.afterTool({toolName: 'web.search', params: {query: 'fact'}, result: 'https://one.example/source 结论 A'}, ctx);
  assert.equal(runtime.status(ctx.sessionKey).workflow.stages[0].used, false);
  runtime.afterTool({toolName: 'web.search', params: {query: 'fact'}, result: 'https://two.example/report 结论 B'}, ctx);
  assert.equal(runtime.status(ctx.sessionKey).workflow.stages[0].used, true);
  runtime.finishTurn(ctx, {
    success: true,
    lastAssistantMessage: '来源一：https://one.example/source；来源二：https://two.example/report。两者一致；截至目前仍有一处无法确认。',
  });
  const status = runtime.status(ctx.sessionKey);
  assert.equal(status.workflow.label, '查事实');
  assert.equal(status.workflow.stages[1].used, true);
});

test('tradeoff and fact-check finals cannot finish without their promised user-facing summary', () => {
  const tradeoff = new ModeArchitecture();
  const tradeoffCtx = {agentId: 'project', sessionKey: 'agent:project:tradeoff-final'};
  tradeoff.arm(tradeoffCtx.sessionKey, 'boost');
  const tradeoffState = setTierTask(tradeoff, tradeoffCtx, '比较两个方案并交给我选择');
  tradeoffState.completedRoles.set('solver', 2);
  tradeoff.finishTurn(tradeoffCtx, {success: true, lastAssistantMessage: '方案 A 的速度更快；方案 B 的维护成本更低。'});
  assert.equal(tradeoff.status(tradeoffCtx.sessionKey).complete, false);
  assert.ok(tradeoff.status(tradeoffCtx.sessionKey).missing.includes('最终答复还没有交给用户选择'));

  const facts = new ModeArchitecture();
  const factsCtx = {agentId: 'thinking', sessionKey: 'agent:thinking:fact-final'};
  facts.arm(factsCtx.sessionKey, 'boost');
  setTierTask(facts, factsCtx, '核实这件事并标注来源和不确定性');
  facts.afterTool({toolName: 'web.search', result: 'https://one.example/source A'}, factsCtx);
  facts.afterTool({toolName: 'web.search', result: 'https://two.example/source B'}, factsCtx);
  facts.finishTurn(factsCtx, {
    success: true,
    lastAssistantMessage: '来源：https://one.example/source。这个结论目前无法确认。',
  });
  assert.equal(facts.status(factsCtx.sessionKey).complete, false);
  assert.ok(facts.status(factsCtx.sessionKey).missing.includes('最终答复缺少两个来源和不确定性说明'));
});

test('full-tier criticism without evidence is discarded and no-finding is accepted', () => {
  assert.equal(hasEvidenceBackedCritique('检查了边界，没有发现问题。'), true);
  assert.equal(hasEvidenceBackedCritique('这里有一个问题：这个方法可能出错。'), false);
  assert.equal(hasEvidenceBackedCritique('问题：npm test 输出 not ok 2，复现了空输入时报错。'), true);

  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:critic-proof'};
  runtime.arm(ctx.sessionKey, 'full');
  setTierTask(runtime, ctx, '推导这个复杂问题并核对结果');
  const rejectedChild = ctx.sessionKey + ':subagent:critic-bad';
  runtime.spawned({childSessionKey: rejectedChild, label: '批评·1'}, {requesterSessionKey: ctx.sessionKey});
  runtime.ended({targetSessionKey: rejectedChild, outcome: 'ok', resultText: '这里有一个问题：这个方法可能出错。'});
  assert.equal(runtime.status(ctx.sessionKey).completedRoles.critic, undefined);
  const acceptedChild = ctx.sessionKey + ':subagent:critic-clear';
  runtime.spawned({childSessionKey: acceptedChild, label: '批评·1'}, {requesterSessionKey: ctx.sessionKey});
  runtime.ended({targetSessionKey: acceptedChild, outcome: 'ok', resultText: '检查了全部边界，没有发现问题。'});
  assert.equal(runtime.status(ctx.sessionKey).completedRoles.critic, 1);
  assert.equal(runtime.status(ctx.sessionKey).workflow.stages.find(stage => stage.label === '按需证据审查').used, true);
});

test('critics wait for candidates and judges wait for reality checks', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:reality-first', runId: 'review'};
  runtime.arm(ctx.sessionKey, 'full');
  const state = setTierTask(runtime, ctx, '求方程 x² = 9，给出所有实数解');
  assert.equal(runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 'critic-early', runId: 'review', params: {label: '批评'}}, ctx).block, true);

  state.childResults.set('candidate-a', {role: 'solver', candidateId: 'A', text: '候选 A 的独立推导，代入后检查方程成立。'});
  state.childResults.set('candidate-b', {role: 'solver', candidateId: 'B', text: '候选 B 的另一种推导，代入后也检查方程成立。'});
  state.completedRoles.set('solver', 2);
  runtime.setRun(ctx.sessionKey, state);
  assert.equal(runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 'critic-ready', runId: 'review', params: {label: '批评'}}, ctx).block, undefined);
  assert.equal(runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 'judge-early', runId: 'review', params: {label: '仲裁'}}, ctx).block, true);

  runtime.afterTool({toolName: 'exec', params: {command: 'node -e "check candidates"'}, result: '实际代入检查：两组根都成立。'}, ctx);
  assert.equal(runtime.beforeTool({toolName: 'sessions_spawn', toolCallId: 'judge-ready', runId: 'review', params: {label: '仲裁'}}, ctx).block, undefined);
});

test('judge can select only an existing candidate and must cite a real check', () => {
  const candidates = [
    {candidateId: 'A', text: '候选 A 推导'},
    {candidateId: 'B', text: '候选 B 推导'},
  ];
  const evidence = [{ok: true, params: 'command: npm test', output: 'npm test: 4 passed, 0 failed'}];
  const selected = validateJudgeSelection(
    '选择：候选方案 A\n依据：npm test: 4 passed, 0 failed，候选 A 的验算通过。',
    candidates,
    evidence,
  );
  assert.deepEqual(selected, {ok: true, selected: 'A'});
  assert.equal(validateJudgeSelection(
    '选择：候选方案 A\n依据：npm test 通过；把候选方案 A 和 B 合并成新方案。',
    candidates,
    evidence,
  ).ok, false);
  assert.equal(validateJudgeSelection(
    '选择：候选方案 C\n依据：npm test: 4 passed, 0 failed。',
    candidates,
    evidence,
  ).ok, false);
});

test('every retry states its difference and two unchanged retries stop with a report', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:stagnation', runId: 'r1'};
  // 加强档：有标准答案的题要一次真的验算，没有就推回去（基础档不设门禁，不会推）。
  runtime.arm(ctx.sessionKey, 'boost');
  setTierTask(runtime, ctx, '求方程 x² = 4，并验算两个根');
  const first = runtime.finalize({lastAssistantMessage: '还没解完。'}, ctx);
  assert.equal(first.action, 'revise');
  assert.equal(first.retry.maxAttempts, 6);

  const second = runtime.finalize({
    lastAssistantMessage: '这次和上次不同：换思路，改用因式分解重新推导。',
  }, {...ctx, runId: 'r2'});
  assert.equal(second.action, 'revise');
  assert.equal(runtime.status(ctx.sessionKey).active, true);

  const third = runtime.finalize({
    lastAssistantMessage: '这次和上次不同：换信息，重新检查原始方程。',
  }, {...ctx, runId: 'r3'});
  assert.equal(third, undefined);
  assert.equal(runtime.status(ctx.sessionKey).active, false);
  assert.match(runtime.stopReport({...ctx, runId: 'r3'}), /连续两次续跑没有新增/);
  assert.match(runtime.stopReport({...ctx, runId: 'r3'}), /已尝试/);
});

test('a retry without a stated change stops immediately', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:no-change', runId: 'r1'};
  runtime.arm(ctx.sessionKey, 'boost');
  setTierTask(runtime, ctx, '求方程 x + 1 = 3');
  assert.equal(runtime.finalize({lastAssistantMessage: '还没解完。'}, ctx).action, 'revise');
  assert.equal(runtime.finalize({lastAssistantMessage: '我再试一次。'}, {...ctx, runId: 'r2'}), undefined);
  assert.match(runtime.stopReport({...ctx, runId: 'r2'}), /没有先说明与上次不同/);
});

test('tiered prompts omit completion-gate internals in all five modes', t => {
  const modes = [
    ['main', 'agent:main:prompt-check'],
    ['project', 'agent:project:prompt-check'],
    ['thinking', 'agent:thinking:prompt-check'],
    ['learning', 'agent:learning:prompt-check'],
    ['unrestricted', 'agent:unrestricted:prompt-check'],
  ];
  for (const [agentId, sessionKey] of modes) {
    const root = workspace(t, agentId);
    const runtime = new ModeArchitecture();
    runtime.arm(sessionKey, 'boost');
    const prompt = runtime.prompt({prompt: '请解释闭包是什么'}, {agentId, sessionKey, workspaceDir: root});
    assert.doesNotMatch(prompt.appendSystemContext, /全局交付真实性门禁|completionClaimed|delivery_guard|verify_completion\.py/);
    // 学习模式默认按讲题辅导走（档位升级 2026-11-02）；其余模式简单问题仍直接回答。
    if (agentId === 'learning') {
      assert.match(prompt.appendSystemContext, /做事流程：加强档 · 讲题 \/ 辅导/);
      assert.equal(runtime.status(sessionKey).workflow.label, '讲题 / 辅导');
    } else {
      assert.match(prompt.appendSystemContext, /此问题无需多方案，已直接回答/);
      assert.equal(runtime.status(sessionKey).workflow.label, '此问题无需多方案，已直接回答');
    }
    // Pinkie's ask_user card stays out of unrestricted mode.
    if (agentId === 'unrestricted') assert.doesNotMatch(prompt.appendSystemContext, /ask_user/);
    else assert.match(prompt.appendSystemContext, /ask_user/);
    // The shared work standard (no flattery, no unfounded claims, check the result) reaches the four Pinkie modes only.
    if (agentId === 'unrestricted') assert.doesNotMatch(prompt.appendSystemContext, /做事标准/);
    else for (const rule of [/对错直说，不顺着说/, /被批评时实事求是/, /只说有依据的事/, /交付前亲自检查成品/, /降级要说清楚/]) assert.match(prompt.appendSystemContext, rule);
  }
});

test('gate research is blocked on the deep-think turn and reported as a stop', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:gate-research', runId: 'gate'};
  runtime.arm(ctx.sessionKey, 'base');
  setTierTask(runtime, ctx, '请解释闭包是什么');
  assert.equal(runtime.beforeTool({toolName: 'read_file', params: {path: 'README.md'}}, ctx), undefined);
  const offTaskRead = runtime.beforeTool({
    toolName: 'read_file',
    params: {path: 'services/mode-architecture/index.mjs', query: 'deliberationRequirements'},
  }, ctx);
  assert.equal(offTaskRead.block, true);
  assert.equal(runtime.status(ctx.sessionKey).active, false);
  assert.match(runtime.stopReport(ctx), /当前操作偏离了原始任务/);

  const targeted = new ModeArchitecture();
  const targetCtx = {agentId: 'project', sessionKey: 'agent:project:gate-target', runId: 'target'};
  targeted.arm(targetCtx.sessionKey, 'boost');
  setTierTask(targeted, targetCtx, '调整 services/mode-architecture/index.mjs 的思考档位流程');
  assert.equal(targeted.beforeTool({
    toolName: 'read_file',
    params: {path: 'services/mode-architecture/index.mjs', query: 'deliberationRequirements'},
  }, targetCtx), undefined);
  const gateSymbols = targeted.beforeTool({
    toolName: 'read_file',
    params: {path: 'services/mode-architecture/index.mjs', query: 'completionClaimed'},
  }, targetCtx);
  assert.equal(gateSymbols.block, true);

  const gateTest = new ModeArchitecture();
  const testCtx = {agentId: 'project', sessionKey: 'agent:project:gate-test', runId: 'gate-test'};
  gateTest.arm(testCtx.sessionKey, 'full');
  setTierTask(gateTest, testCtx, '调整模式架构里的思考档位流程');
  assert.equal(gateTest.beforeTool({
    toolName: 'exec_command',
    params: {command: 'node --test tests/mode-architecture.test.mjs --test-name-pattern="global integrity gate"'},
  }, testCtx).block, true);
});

test('retry budgets are exact and old active tier records load without duplicate fan-out', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-old-run-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const parent = 'agent:project:old-active';
  const child = parent + ':subagent:solver-old';
  const oldStore = new FileRunStore(root);
  oldStore.set(parent, {
    tier: 'base', mode: 'project', parentSessionKey: parent, count: 1, limit: 20, active: true,
    pendingChildren: new Set([child]), completedChildren: new Set(), emptyChildren: new Set(),
    childRoles: new Map([[child, 'solver']]), childResults: new Map(), reservations: new Map(),
    childModels: new Map(), modelCounts: new Map(), completedRoles: new Map([['solver', 1]]),
    failedChildren: 0, token: 'old', model: '', parentRunning: false, lastEventAt: Date.now(),
  });
  const runtime = new ModeArchitecture(oldStore);
  const status = runtime.status(parent);
  assert.equal(status.active, true);
  assert.equal(status.pending, 1);
  assert.equal(status.taskType, 'pending');
  assert.doesNotThrow(() => runtime.beforeTool({
    toolName: 'sessions_spawn', params: {label: '求解', task: '重复派发'},
  }, {agentId: 'project', sessionKey: parent}));
  assert.equal(runtime.beforeTool({
    toolName: 'sessions_spawn', params: {label: '求解', task: '重复派发'},
  }, {agentId: 'project', sessionKey: parent}).block, true);

  for (const [tier, cap] of Object.entries({base: 3, boost: 6, full: 10, marathon: 40})) {
    const watchdog = new UpstreamWatchdog({}, () => tier);
    assert.equal(watchdog.integrityRetryLimit('session', {retry: {maxAttempts: 999}}), cap);
  }
});

test('simple and long-run tasks do not require fixed roles or completion markers', () => {
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey: 'agent:project:marathon-simple', runId: 'simple'};
  runtime.arm(ctx.sessionKey, 'marathon');
  setTierTask(runtime, ctx, '请解释闭包是什么');
  assert.equal(runtime.finalize({lastAssistantMessage: '闭包会保留定义时的变量环境。'}, ctx), undefined);
  runtime.finishTurn(ctx, {success: true, lastAssistantMessage: '闭包会保留定义时的变量环境。'});
  assert.equal(runtime.status(ctx.sessionKey).complete, true);
  assert.equal(runtime.status(ctx.sessionKey).workflow.label, '此问题无需多方案，已直接回答');
});

test('the full tier plan is reloaded only for the parent, never recursively for children',t=>{
  const root=workspace(t,'unrestricted');
  const storeRoot=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-parent-only-'));
  t.after(()=>fs.rmSync(storeRoot,{recursive:true,force:true}));
  const runtime=new ModeArchitecture(new FileRunStore(storeRoot));
  const parent='agent:unrestricted:parent-only';
  runtime.arm(parent,'full');
  const child=`${parent}:subagent:child`;
  runtime.spawned({childSessionKey:child,label:'求解·1'},{requesterSessionKey:parent});
  const parentPrompt=runtime.prompt({prompt:'继续'}, {agentId:'unrestricted',sessionKey:parent,workspaceDir:root});
  const childPrompt=runtime.prompt({prompt:'执行分工'}, {agentId:'unrestricted',sessionKey:child,workspaceDir:root});
  assert.match(parentPrompt.appendSystemContext,/极致思考运行单/);
  assert.doesNotMatch(childPrompt.appendSystemContext,/极致思考运行单/);
});

test('plugin exposes persistent arm/disarm RPC and lifecycle hooks',async t=>{
  // Plugin registration performs durable recovery immediately. Keep this
  // unit test away from the operator's real CLE Kk watchdog/run state so a
  // live desktop session cannot add unrelated recovery injections here.
  const priorStateRoot=process.env.PINKIE_STATE_ROOT;
  const isolatedStateRoot=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-plugin-register-'));
  process.env.PINKIE_STATE_ROOT=isolatedStateRoot;
  t.after(()=>{
    if(priorStateRoot===undefined)delete process.env.PINKIE_STATE_ROOT;
    else process.env.PINKIE_STATE_ROOT=priorStateRoot;
    fs.rmSync(isolatedStateRoot,{recursive:true,force:true});
  });
  const hooks=new Map(),methods=new Map(),queued=[],tools=[],unscheduled=[];
  plugin.register({
    on:(name,fn)=>hooks.set(name,fn),
    registerGatewayMethod:(name,fn,opts)=>methods.set(name,{fn,opts}),
    registerTool:(factory,opts)=>tools.push({factory,opts}),
    // The rich runtime resolves the plugin state dir through the host runtime.
    runtime:{state:{resolveStateDir:()=>isolatedStateRoot},config:{current:()=>({})}},
    registerHttpRoute:()=>({}),
    // Some compatible OpenClaw builds resolve a successful enqueue with no
    // payload; the control RPC must still stay usable in that case.
    session:{workflow:{
      enqueueNextTurnInjection:async value=>{queued.push(value);},
      unscheduleSessionTurnsByTag:async value=>{unscheduled.push(value);return {removed:0};},
    }},
  });
  for(const name of ['before_agent_run','message_received','before_prompt_build','before_tool_call','after_tool_call','subagent_spawned','subagent_ended','before_compaction','after_compaction','before_agent_finalize','before_message_write','reply_payload_sending','model_call_started','model_call_ended','llm_output','agent_end'])assert.ok(hooks.has(name));
  const modelText='我已经检查完配置了。';
  const rendered=await hooks.get('reply_payload_sending')({payload:{text:modelText}},{agentId:'main',sessionKey:'agent:main:first-person-renderer'});
  assert.equal(rendered.payload.text,'碧琪已经检查完配置了。');
  assert.equal(modelText,'我已经检查完配置了。');
  assert.equal(methods.get('pinkie.deepThink.arm').opts.scope,'operator.admin');
  assert.equal(methods.get('pinkie.deepThink.disarm').opts.scope,'operator.admin');
  assert.equal(methods.get('pinkie.deepThink.status').opts.scope,'operator.admin');
  assert.equal(methods.get('pinkie.run.status').opts.scope,'operator.read');
  assert.equal(tools.length,40);assert.ok(tools.some(item=>item.opts.name==='pinkie_whiteboard'));assert.deepEqual(tools.map(item=>item.opts.name).filter(name=>name.startsWith('pinkie_session_')).sort(),['pinkie_session_list','pinkie_session_message','pinkie_session_start','pinkie_session_title']);assert.deepEqual(tools.map(item=>item.opts.name).filter(name=>!name.startsWith('pinkie_session_')),['delivery_guard','clekk_memory','computer','computer_flow','app_browser','pinkie_search','learning_activity','web_gpt_activity','web_gpt','ask_user','learning_material','learning_desk','learning_library','pinkie_mode_ask','pinkie_models','pinkie_roles','pinkie_whiteboard','pinkie_sessions','metre_memory','pinkie_engine_task','pinkie_critique','phone_card','daily_briefing','school_timetable','phone_todo','phone_room','watch_changes','pinkie_model_capability','plan_update','workbench_read','code_check','code_search','code_edit','code_refs','run_tests','workbench_show']);
  const askFactory=tools.find(item=>item.opts.name==='ask_user').factory;
  assert.equal(askFactory({agentId:'project',sessionKey:'agent:project:ask'}).name,'ask_user');
  assert.equal(askFactory({agentId:'learning',sessionKey:'agent:learning:ask'}).name,'ask_user');
  assert.equal(askFactory({agentId:'unrestricted',sessionKey:'agent:unrestricted:ask'}),null);
  assert.equal(askFactory({sessionKey:'agent:unrestricted:ask'}),null);
  const guardTool=tools[0].factory({sessionKey:'agent:project:registered-tool'});
  assert.equal(guardTool.name,'delivery_guard');assert.equal(guardTool.label,'成果核验');
  // OpenClaw's embedded tool factory can expose the ephemeral conversation
  // UUID where lifecycle hooks expose the durable agent session key. The
  // delivery guard must resolve that host-owned alias at execution time.
  const durableKey='agent:unrestricted:registered-permission-diagnostic';
  const ephemeralId='337aa82f-c0c6-4b82-a75a-2fe2e7b6aa4a';
  const runId='registered-permission-run';
  hooks.get('before_agent_run')({prompt:'检查电脑辅助功能和屏幕录制权限状态，不要修改任何内容。',runId},{
    agentId:'unrestricted',sessionKey:durableKey,sessionId:ephemeralId,runId,
  });
  hooks.get('before_tool_call')({toolName:'computer',toolCallId:'permissions',runId,params:{action:'check_permissions'}},{
    agentId:'unrestricted',sessionKey:durableKey,sessionId:ephemeralId,runId,toolName:'computer',
  });
  await hooks.get('after_tool_call')({
    toolName:'computer',toolCallId:'permissions',runId,params:{action:'check_permissions'},
    result:{details:{accessibility:true,screen_recording:true}},
  },{agentId:'unrestricted',sessionKey:durableKey,sessionId:ephemeralId,runId,toolName:'computer'});
  // Real embedded runs can construct plugin tools without either session
  // identity, and suppress same-plugin tool hooks. The tool preparation
  // context must bind this invocation before execute().
  const embeddedGuard=tools[0].factory({agentId:'unrestricted'});
  const prepared=await embeddedGuard.prepareBeforeToolCallParams({action:'verify'},{
    toolCallId:'delivery-verify',
    hookContext:{agentId:'unrestricted',sessionKey:durableKey,sessionId:ephemeralId,runId,toolName:'delivery_guard'},
  });
  // Provider normalization strips punctuation from ids before execute().
  const embeddedVerified=await embeddedGuard.execute('deliveryverify',prepared);
  assert.equal(embeddedVerified.isError,false);
  assert.equal(embeddedVerified.details.ok,true);
  assert.equal(embeddedVerified.details.scope,'read-only-diagnostic');
  let response;
  await methods.get('pinkie.deepThink.arm').fn({params:{sessionKey:'agent:thinking:one',tier:'boost',requestId:'request-missing-01'},respond:(...args)=>{response=args;}});
  assert.equal(response[0],false);assert.equal(queued.length,0);
  await methods.get('pinkie.deepThink.arm').fn({params:{sessionKey:'agent:thinking:one',tier:'boost'},respond:(...args)=>{response=args;}});
  assert.equal(response[0],true);assert.equal(response[1].armed,true);assert.equal(response[1].mode,'ideas');assert.equal(queued.length,1);assert.match(queued[0].text,/做事流程：加强档/);
  await methods.get('pinkie.run.status').fn({params:{sessionKey:'agent:thinking:one'},respond:(...args)=>{response=args;}});
  assert.equal(response[0],true);assert.equal(response[1].active,true);assert.equal(response[1].selection.workTier,'boost');
  assert.equal(response[1].binding,'unverified');assert.equal(typeof response[1].review.runId,'string');
  assert.equal(response[1].continuations.tier,0);assert.ok(Array.isArray(response[1].missing));
  await methods.get('pinkie.deepThink.disarm').fn({params:{sessionKey:'agent:thinking:one'},respond:(...args)=>{response=args;}});
  assert.equal(response[0],true);assert.equal(response[1].disarmed,true);

  // A transport-level steer has no second before_prompt_build hook. It still
  // retires stale watchdog/tier continuations, while control payloads leave
  // them untouched and cannot masquerade as new user work.
  const steeredKey='agent:project:registered-steer';
  const unscheduledBeforeSteer=unscheduled.length;
  await hooks.get('message_received')({content:'改成用 X 方法继续当前任务',messageId:'append-1',runId:'append-run'},
    {sessionKey:steeredKey,runId:'append-run',messageId:'append-1'});
  assert.equal(unscheduled.length,unscheduledBeforeSteer+3);
  assert.ok(unscheduled.slice(unscheduledBeforeSteer).some(item=>/pinkie-watchdog-/.test(item.tag)));
  assert.ok(unscheduled.slice(unscheduledBeforeSteer).some(item=>/pinkie-tier-/.test(item.tag)));
  assert.ok(unscheduled.slice(unscheduledBeforeSteer).some(item=>/pinkie-plan-/.test(item.tag)));
  await hooks.get('message_received')({content:'\u2063',runId:'watchdog-run'},
    {sessionKey:steeredKey,runId:'watchdog-run'});
  assert.equal(unscheduled.length,unscheduledBeforeSteer+3);
});

test('plugin manifest declares every agent tool before registration',()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'../services/mode-architecture/openclaw.plugin.json'),'utf8'));
  // The manifest is the agent-facing contract: every tool the session actually
  // exposes must be declared here first, or the host refuses to register it.
  assert.deepEqual([...manifest.contracts.tools].sort(),['app_browser','ask_user','clekk_memory','code_check','code_edit','code_refs','code_search','computer','computer_flow','daily_briefing','delivery_guard','learning_activity','learning_desk','learning_library','learning_material','metre_memory','phone_card','phone_room','phone_todo','pinkie_critique','pinkie_engine_task','pinkie_mode_ask','pinkie_model_capability','pinkie_models','pinkie_roles','pinkie_search','pinkie_session_list','pinkie_session_message','pinkie_session_start','pinkie_session_title','pinkie_sessions','pinkie_whiteboard','plan_update','run_tests','school_timetable','watch_changes','web_gpt','web_gpt_activity','workbench_read','workbench_show']);
  // A tool registered in code but missing above kills the whole plugin at load
  // (11-13: pinkie_search). Scan every registerTool name in the plugin source.
  const dir=path.join(import.meta.dirname,'../services/mode-architecture');
  const registered=new Set();
  for(const f of fs.readdirSync(dir).filter(n=>n.endsWith('.mjs')))
    for(const m of fs.readFileSync(path.join(dir,f),'utf8').matchAll(/registerTool\?*\.?\([^;]*?\{\s*name:\s*['"]([a-z_]+)['"]/g)) registered.add(m[1]);
  assert.ok(registered.size>5,'registerTool scan found too few tools');
  assert.deepEqual([...registered].filter(n=>!manifest.contracts.tools.includes(n)),[]);
});

test('computer tool forwards every CuaDriver action through the private endpoint without a mode allowlist',async()=>{
  const calls=[];
  const environment={OPENCLAW_CUA_DRIVER_ENDPOINT:JSON.stringify({
    binaryPath:'/Applications/CuaDriver.app/Contents/MacOS/cua-driver',
    socketPath:'/tmp/clekk-test/driver.sock',
  })};
  const runner=async(file,args,options)=>{
    calls.push({file,args,options});
    return {stdout:'{"accessibility":true,"screen_recording":true}',stderr:''};
  };
  const tool=createCuaComputerTool({agentId:'learning'},runner,environment);
  const result=await tool.execute('call-1',{action:'check_permissions',arguments:{},timeout_ms:9000});
  assert.equal(result.isError,false);
  assert.equal(result.details.accessibility,true);
  assert.equal(calls[0].file,'/Applications/CuaDriver.app/Contents/MacOS/cua-driver');
  assert.deepEqual(calls[0].args,['call','check_permissions','{}','--socket','/tmp/clekk-test/driver.sock','--json']);
  assert.equal(calls[0].options.timeout,9000);
});

test('computer tool discovers the complete driver surface and fails clearly before the App endpoint is ready',async()=>{
  const calls=[];
  const endpoint={OPENCLAW_CUA_DRIVER_ENDPOINT:JSON.stringify({binaryPath:'/driver',socketPath:'/tmp/driver.sock'})};
  const tool=createCuaComputerTool({},async(file,args)=>{calls.push({file,args});return {stdout:'click: Click\nlist_apps: List apps\n',stderr:''};},endpoint);
  const listed=await tool.execute('call-list',{action:'list_tools'});
  assert.match(listed.content[0].text,/list_apps/);
  assert.deepEqual(calls[0].args,['list-tools','--socket','/tmp/driver.sock']);
  const unavailable=await createCuaComputerTool({},async()=>assert.fail('runner must not start'),{}).execute('call-2',{action:'list_apps'});
  assert.equal(unavailable.isError,true);
  // 没带执行器组件的 Windows 让模型改用 computer_flow；其它系统说 App 端点还没连上。
  assert.match(unavailable.content[0].text,process.platform==='win32'?/没有 computer 桌面执行器/:/尚未连接/);
});

test('a rejected next-turn injection cannot leave a ghost tier lock',async t=>{
  const priorStateRoot=process.env.PINKIE_STATE_ROOT;
  const isolatedStateRoot=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-rejected-arm-'));
  process.env.PINKIE_STATE_ROOT=isolatedStateRoot;
  t.after(()=>{
    if(priorStateRoot===undefined)delete process.env.PINKIE_STATE_ROOT;
    else process.env.PINKIE_STATE_ROOT=priorStateRoot;
    fs.rmSync(isolatedStateRoot,{recursive:true,force:true});
  });
  const methods=new Map();
  plugin.register({
    on:()=>{},registerGatewayMethod:(name,fn)=>methods.set(name,fn),registerTool:()=>{},
    runtime:{state:{resolveStateDir:()=>isolatedStateRoot},config:{current:()=>({})}},registerHttpRoute:()=>({}),
    session:{workflow:{enqueueNextTurnInjection:async()=>({enqueued:false})}},
  });
  let response;
  const key='agent:main:missing-session';
  await methods.get('pinkie.deepThink.arm')({params:{sessionKey:key,tier:'base'},respond:(...args)=>{response=args;}});
  assert.equal(response[0],true);assert.equal(response[1].armed,false);
  await methods.get('pinkie.deepThink.status')({params:{sessionKey:key},respond:(...args)=>{response=args;}});
  assert.equal(response[1].active,false);
});

test('marathon tier uses the 40-retry cap and stops without completion markers',t=>{
  const runtime=new ModeArchitecture();const ctx={agentId:'project',sessionKey:'agent:project:overnight',runId:'run-1'};
  runtime.arm(ctx.sessionKey,'marathon');
  // 长跑档靠检查点里程碑推进（独立求解在这一档只是建议）：留一个一直没勾掉的里程碑，推到续跑上限。
  const checkpoint=path.join(workspace(t,'overnight'),'checkpoint.md');
  fs.writeFileSync(checkpoint,'- [ ] 验算两个根 — 验证：代回原方程\n');
  setTierTask(runtime,ctx,'求方程 x² = 4，并验算两个根').checkpointFile=checkpoint;
  let decision=runtime.finalize({lastAssistantMessage:'还没解完。'},ctx);
  assert.equal(decision.action,'revise');assert.equal(decision.retry.maxAttempts,40);
  for(let attempt=2;attempt<=40;attempt+=1){
    runtime.afterTool({toolName:'read',params:{path:`./evidence-${attempt}.txt`},result:`本轮独立证据 ${attempt}`},ctx);
    decision=runtime.finalize({lastAssistantMessage:`这次和上次不同：换信息，核对第 ${attempt} 份独立材料并重算。`},{...ctx,runId:`run-${attempt}`});
    assert.equal(decision.action,'revise');
  }
  runtime.afterTool({toolName:'read',params:{path:'./evidence-41.txt'},result:'新的独立证据 41'},ctx);
  assert.equal(runtime.finalize({lastAssistantMessage:'这次和上次不同：换思路，反向代入检验。'},{...ctx,runId:'run-41'}),undefined);
  assert.equal(runtime.status(ctx.sessionKey).active,false);
  assert.match(runtime.stopReport({...ctx,runId:'run-41'}),/达到本档续跑上限 40 次/);
});

test('upstream watchdog retries transient failures invisibly and ignores explicit cancellation',async()=>{
  const scheduled=[],injected=[],removed=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async value=>{removed.push(value);return {removed:0,failed:0};},
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'retry'};},
  }}},()=>'',async()=>({stdout:'{}'}),'');
  watchdog.modelEnded({runId:'r1',outcome:'error',failureKind:'connection_reset'});
  await watchdog.agentEnded({runId:'r1',success:false,error:'upstream network failed'},{agentId:'project',sessionKey:'agent:project:one'});
  assert.equal(injected.length,1);assert.match(injected[0].text,/已经完成.+禁止重复/);
  // The scheduled continuation carries the guard text itself, not a bare
  // placeholder, so the resumed turn knows what it must not repeat.
  assert.equal(scheduled.length,1);assert.match(scheduled[0].message,/自动续接保护/);assert.equal(scheduled[0].deliveryMode,'none');
  assert.equal(removed[0].tag,scheduled[0].tag);
  // A user stop leaves a grace window on the session; the next failure of that
  // session must not schedule another invisible turn.
  const stops = globalThis.__pinkieUserStops || (globalThis.__pinkieUserStops = new Map());
  stops.set('agent:project:one', Date.now() + 60_000);
  await watchdog.agentEnded({runId:'r2',success:false,error:'user aborted'},{agentId:'project',sessionKey:'agent:project:one'});
  stops.delete('agent:project:one');
  assert.equal(scheduled.length,1);
  assert.equal(isTransientFailure('connection_closed'),true);assert.equal(isTransientFailure('invalid api key'),false);
  assert.equal(isTransientFailure("You've reached your Codex subscription usage limit. Next reset in 2 hours"),true);
  assert.equal(isTransientFailure('quota_exhausted for this account; retry with another account'),true);
  assert.equal(isTransientFailure('AbortError after connection_closed'),true);
  assert.equal(isTransientFailure('This operation was aborted'),true);
  assert.equal(isTransientFailure('incomplete turn without a final reply'),true);
  assert.equal(isTransientFailure('session file changed while embedded prompt lock was released: /tmp/session.jsonl'),true);
  assert.equal(isTransientFailure('EmbeddedAttemptSessionTakeoverError'),true);
  assert.equal(isTransientFailure('cancelled by user'),false);
  assert.equal(isTransientFailure('user aborted'),false);
});

test('quota failures switch the invisible watchdog turn to the local pool and stop after bounded fallbacks',async()=>{
  const injected=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async()=>({id:'retry'}),
  }}});
  const key='agent:project:quota-fallback';
  watchdog.models.set(key,'clekk/gpt-5.6-sol');
  assert.equal(await watchdog.agentEnded({success:false,error:"You've reached your Codex subscription usage limit. Next reset in 1 hour"},{agentId:'project',sessionKey:key}),true);
  assert.equal(watchdog.models.get(key),'mm/gemini-3.7-flash-tiered');
  assert.deepEqual(watchdog.beforeModelResolve({prompt:'\u2063'},{sessionKey:key}),{providerOverride:'mm',modelOverride:'gemini-3.7-flash-tiered'});
  assert.equal(await watchdog.agentEnded({success:false,error:'quota exhausted for this account'},{agentId:'project',sessionKey:key}),true);
  assert.equal(watchdog.models.get(key),'clekk/gpt-5.6-terra');
  assert.equal(await watchdog.agentEnded({success:false,error:'quota exhausted for this account'},{agentId:'project',sessionKey:key}),false);
  assert.equal(watchdog.models.has(key),false);
  assert.equal(injected.length,2);
});

test('an unavailable mm account crosses to clekk without changing the next user model',async()=>{
  const injected=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async()=>({id:'retry'}),
  }}});
  const key='agent:learning:account-fallback';
  watchdog.models.set(key,'mm/gemini-3.7-flash-tiered');
  assert.equal(await watchdog.agentEnded({success:false,error:'auth_unavailable: no auth available'},{agentId:'learning',sessionKey:key}),true);
  assert.equal(watchdog.models.get(key),'clekk/gpt-5.6-luna');
  assert.deepEqual(watchdog.beforeModelResolve({prompt:'\u2063'},{sessionKey:key}),{providerOverride:'clekk',modelOverride:'gpt-5.6-luna'});
  assert.equal(await watchdog.agentEnded({success:false,error:'本地接入集合暂无账号'},{agentId:'learning',sessionKey:key}),true);
  assert.equal(watchdog.models.get(key),'mm/gemini-3.6-flash-tiered');
  // Both fallbacks used: an outage is waited out on the user's own model instead of giving up (11-17).
  assert.equal(await watchdog.agentEnded({success:false,error:'auth unavailable'},{agentId:'learning',sessionKey:key}),true);
  assert.equal(watchdog.models.has(key),false);
  assert.equal(injected.length,3);
});

test('watchdog recovers an aborted provider run even when agent_end has no top-level error',async()=>{
  const scheduled=[],injected=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'retry'};},
  }}},()=>'',async()=>({stdout:'{}'}),'');
  watchdog.modelEnded({runId:'provider-abort',outcome:'aborted',stopReason:'aborted'});
  const retried=await watchdog.agentEnded({runId:'provider-abort',success:false},{agentId:'project',sessionKey:'agent:project:provider-abort'});
  assert.equal(retried,true);assert.equal(injected.length,1);assert.equal(scheduled.length,1);

  const messageOnly=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'retry-2'};},
  }}},()=>'',async()=>({stdout:'{}'}),'');
  const fromMessage=await messageOnly.agentEnded({success:false,messages:[{
    role:'assistant',content:[],stopReason:'aborted',errorMessage:'Request was aborted.',
  }]},{agentId:'unrestricted',sessionKey:'agent:unrestricted:message-abort'});
  assert.equal(fromMessage,true);assert.equal(injected.length,2);assert.equal(scheduled.length,2);
});

test('watchdog resumes a failed tool-use turn that has no top-level error text',async()=>{
  const scheduled=[],injected=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'retry'};},
  }}},()=>'',async()=>({stdout:'{}'}),'');
  const retried=await watchdog.agentEnded({success:false,messages:[
    {role:'assistant',content:[{type:'toolCall',name:'write'}],stopReason:'toolUse'},
    {role:'toolResult',toolName:'write',content:[{type:'text',text:'Successfully wrote file'}]},
  ]},{agentId:'project',sessionKey:'agent:project:tool-use-gap'});
  assert.equal(retried,true);assert.equal(injected.length,1);assert.equal(scheduled.length,1);
  assert.match(injected[0].text,/工具结果已经返回/);assert.match(injected[0].text,/禁止重复/);
});

test('watchdog resumes a host-success turn that ended on a tool result without a final reply',async()=>{
  const scheduled=[],injected=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'retry'};},
  }}},()=>'',async()=>({stdout:'{}'}),'');
  const retried=await watchdog.agentEnded({success:true,runId:'host-success-tool-gap',messages:[
    {role:'assistant',content:[{type:'toolCall',name:'exec'}],stopReason:'toolUse'},
    {role:'toolResult',toolName:'exec',content:[{type:'text',text:'verification failed'}]},
  ]},{agentId:'project',sessionKey:'agent:project:host-success-tool-gap'});
  assert.equal(retried,true);assert.equal(injected.length,1);assert.equal(scheduled.length,1);
  assert.match(injected[0].text,/工具结果已经返回/);assert.match(injected[0].text,/正常交付/);
});

test('watchdog immediately resumes a structured failed tool result even without toolUse stopReason',async()=>{
  const injected=[];
  const workflow={
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),scheduleSessionTurn:async()=>({id:'retry'}),
  };
  const watchdog=new UpstreamWatchdog({session:{workflow}});
  const retried=await watchdog.agentEnded({success:true,messages:[
    {role:'assistant',content:[{type:'toolCall',name:'computer'}],stopReason:'stop'},
    {role:'toolResult',toolName:'computer',isError:true,content:[{type:'text',text:'connection reset'}]},
  ]},{agentId:'unrestricted',sessionKey:'agent:unrestricted:failed-tool-result'});
  assert.equal(retried,true);assert.equal(injected.length,1);
  assert.match(injected[0].text,/工具结果已经返回/);
});

test('watchdog reads structured incomplete-turn errors from agent_end',async()=>{
  const injected=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async()=>({id:'retry'}),
  }}});
  const retried=await watchdog.agentEnded({success:false,error:{
    kind:'incomplete_turn',message:"Agent couldn't generate a response.",
  }},{agentId:'thinking',sessionKey:'agent:thinking:structured-gap'});
  assert.equal(retried,true);assert.equal(injected.length,1);
});

test('watchdog retries unknown failures but retires context overflow after native compaction is exhausted',async()=>{
  const injected=[];
  const workflow={
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),scheduleSessionTurn:async()=>({id:'retry'}),
  };
  const watchdog=new UpstreamWatchdog({session:{workflow}});
  assert.equal(await watchdog.agentEnded({success:false,error:'unclassified provider failure'},
    {agentId:'main',sessionKey:'agent:main:opaque-provider-failure'}),true);
  for (const sessionKey of ['unknown', 'agent:main:unknown']) {
    assert.equal(await watchdog.agentEnded({success:false,error:'unclassified provider failure'},
      {agentId:'main',sessionKey}),false);
  }
  assert.equal(await watchdog.agentEnded({success:false,error:'Context overflow: prompt too large for the model'},
    {agentId:'project',sessionKey:'agent:project:overflow'}),false);
  assert.equal(await watchdog.agentEnded({success:false,error:'Auto-compaction could not recover this turn.'},
    {agentId:'project',sessionKey:'agent:project:compaction-exhausted'}),false);
  assert.equal(injected.length,1);
});

test('watchdog resumes an explicit compaction hand-back failure with a bounded invisible continuation',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-compaction-watchdog-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const injected=[],scheduled=[];
  const workflow={
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'compact'};},
  };
  const store=new WatchdogJobStore(root);
  const watchdog=new UpstreamWatchdog({session:{workflow}},()=>'',async()=>({stdout:'{}'}),'',()=>({}),store);
  const params={sessionKey:'agent:project:compaction-resume',agentId:'project',runId:'compact-run',instruction:'【压缩续工恢复】继续验证。'};
  assert.equal(await watchdog.scheduleCompactionResume({...params,attempt:1}),true);
  assert.equal(injected.length,1);
  assert.match(injected[0].text,/压缩续工恢复/);
  assert.equal(injected[0].metadata.compaction,true);
  assert.equal(scheduled.length,1);
  assert.equal(store.list()[0].kind,'compaction');
  assert.equal(await watchdog.scheduleCompactionResume({...params,attempt:2}),true);
  assert.equal(await watchdog.scheduleCompactionResume({...params,attempt:3}),false);
  assert.equal(store.list().length,0);
});

test('watchdog resumes custom-agent sessions by default, with an opt-out for legacy mode-only hosts',async()=>{
  const injected=[];
  const workflow={
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),scheduleSessionTurn:async()=>({id:'retry'}),
  };
  const watchdog=new UpstreamWatchdog({session:{workflow}});
  const custom={agentId:'local-llm',sessionKey:'agent:local-llm:api-drop'};
  assert.equal(await watchdog.agentEnded({success:false,error:'socket hang up'},custom),true);
  assert.equal(injected.length,1);
  const previous=process.env.PINKIE_WATCHDOG_ALL;
  process.env.PINKIE_WATCHDOG_ALL='0';
  try {
    assert.equal(await watchdog.agentEnded({success:false,error:'socket hang up'},
      {agentId:'local-llm',sessionKey:'agent:local-llm:legacy'}),false);
  } finally {
    if (previous === undefined) delete process.env.PINKIE_WATCHDOG_ALL;
    else process.env.PINKIE_WATCHDOG_ALL=previous;
  }
});

test('internal Skill reviewers never recurse into their own integrity watchdog',async()=>{
  const injected=[];
  const workflow={
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),scheduleSessionTurn:async()=>({id:'retry'}),
  };
  const watchdog=new UpstreamWatchdog({session:{workflow}});
  const ctx={agentId:'project',sessionKey:'agent:project:internal-session-effects:skill-workshop-review_test'};
  assert.equal(await watchdog.agentEnded({success:false,error:'connection reset'},ctx),false);
  assert.equal(injected.length,0);
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog('')});
  supervisor.begin({prompt:'检查任务是否完成'},ctx);
  assert.equal(supervisor.hasPending(ctx.sessionKey),false);
  assert.equal(supervisor.beforeMessageWrite({message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:'复核完成'}]}},ctx),undefined);
});

test('durable watchdog cleanup retires legacy internal reviewer jobs',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-internal-job-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store=new WatchdogJobStore(root);
  const key='agent:project:internal-session-effects:skill-workshop-review_old';
  store.set(key,{agentId:'project',runId:'old',attempt:24});
  const watchdog=new UpstreamWatchdog({session:{workflow:{}}},()=>'',async()=>({stdout:'{}'}),'',()=>({}),store);
  assert.equal(await watchdog.recoverPending(),1);
  assert.equal(store.list().length,0);
});

test('watchdog never loops permanent configuration failures',async()=>{
  const injected=[];
  const watchdog=new UpstreamWatchdog({session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),scheduleSessionTurn:async()=>({id:'retry'}),
  }}});
  assert.equal(await watchdog.agentEnded({success:false,error:'Unknown model: removed/model'},
    {agentId:'main',sessionKey:'agent:main:bad-model'}),false);
  assert.equal(await watchdog.agentEnded({success:false,error:'invalid API key'},
    {agentId:'main',sessionKey:'agent:main:bad-key'}),false);
  assert.equal(injected.length,0);
});

test('ordinary watchdog jobs survive a gateway restart',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-watchdog-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store=new WatchdogJobStore(root),injected=[],scheduled=[];
  const workflow={
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'fallback'};},
  };
  const key='agent:project:durable-upstream';
  const first=new UpstreamWatchdog({session:{workflow}},()=>'',async()=>({stdout:'{}'}),'',()=>({pending:0,quietForMs:20_000}),store);
  assert.equal(await first.agentEnded({success:false,runId:'broken',error:'connection reset'},{agentId:'project',sessionKey:key}),true);
  assert.equal(store.list().length,1);

  const second=new UpstreamWatchdog({session:{workflow}},()=>'',async()=>({stdout:'{"status":"started"}'}),'/runtime/openclaw/dist/index.js',()=>({pending:0,quietForMs:20_000}),store);
  assert.equal(await second.recoverPending(),1);
  assert.equal(injected.some(value=>value.metadata?.recovered),true);
  assert.equal(second.timers.has(key),true);
  await second.cancel(key);
  assert.equal(store.list().length,0);
});

test('the final legal integrity watchdog attempt survives a gateway restart',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-watchdog-last-attempt-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store=new WatchdogJobStore(root),injected=[];
  const workflow={
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
  };
  const key='agent:project:integrity-at-cap';
  store.set(key,{agentId:'project',runId:'attempt-24',kind:'integrity',attempt:24,maxAttempts:24});
  const watchdog=new UpstreamWatchdog(
    {session:{workflow}},()=>'',async()=>({stdout:'{"status":"started"}'}),
    '/runtime/openclaw/dist/index.js',()=>({pending:0,quietForMs:20_000}),store,
  );
  assert.equal(await watchdog.recoverPending(),1);
  assert.equal(injected.length,1);
  assert.equal(watchdog.integrityAttempts.get(key),24);
  assert.equal(watchdog.timers.has(key),true);
  await watchdog.cancel(key);
});

test('marathon watchdog keeps a delayed cron fallback while manual cancellation still wins',async()=>{
  const scheduled=[];
  const api={session:{workflow:{
    enqueueNextTurnInjection:async()=>({enqueued:true}),unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'retry'};},
  }}};
  const watchdog=new UpstreamWatchdog(api,()=> 'marathon',async()=>({stdout:'{}'}),'');
  await watchdog.agentEnded({success:false,error:'network timeout'},{agentId:'main',sessionKey:'agent:main:cron:night'});
  assert.equal(scheduled[0].delayMs,3000);
  await watchdog.cancel('agent:main:cron:night',true);
  await watchdog.agentEnded({success:false,error:'This operation was aborted'},{agentId:'main',sessionKey:'agent:main:cron:night'});
  assert.equal(scheduled.length,1);
});

test('online watchdog uses the authenticated local CLI and removes its cron fallback',async()=>{
  const calls=[],removed=[];
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async value=>{removed.push(value);return {removed:1};}}}};
  const runner=async(file,args,options)=>{calls.push({file,args,options});return {stdout:'{"status":"started","runId":"next"}',stderr:''};};
  const watchdog=new UpstreamWatchdog(api,()=>'',runner,'/runtime/openclaw/dist/index.js');
  assert.equal(await watchdog.dispatchImmediate({
    sessionKey:'agent:project:one',agentId:'project',runId:'failed-run',attempt:1,tag:'pinkie-watchdog-test',
  }),true);
  assert.equal(calls.length,1);assert.equal(calls[0].file,process.execPath);
  assert.deepEqual(calls[0].args.slice(1,4),['gateway','call','chat.send']);
  assert.ok(calls[0].options.timeout>=32_000);
  const params=JSON.parse(calls[0].args[calls[0].args.indexOf('--params')+1]);
  assert.equal(params.sessionKey,'agent:project:one');assert.equal(params.agentId,'project');
  // The resume turn is sent with the guard text, and never delivered to chat.
  assert.match(params.message,/没有完整结束/);assert.equal(params.deliver,false);
  assert.match(params.idempotencyKey,/failed-run-1$/);assert.equal(calls[0].options.timeout,32_000);
  assert.deepEqual(removed,[{sessionKey:'agent:project:one',tag:'pinkie-watchdog-test'}]);
});

test('watchdog waits for child announcements and a quiet session fence before retrying',async t=>{
  const calls=[];
  let activity={pending:2,quietForMs:0};
  const runner=async()=>{calls.push('sent');return {stdout:'{"status":"started","runId":"next"}',stderr:''};};
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async()=>({removed:1})}}};
  const watchdog=new UpstreamWatchdog(api,()=> 'full',runner,'/runtime/openclaw/dist/index.js',()=>activity);
  t.after(()=>void watchdog.cancel('agent:project:fence'));
  assert.equal(await watchdog.dispatchImmediate({sessionKey:'agent:project:fence',agentId:'project',runId:'failed',attempt:1,tag:'fence'}),false);
  assert.equal(calls.length,0);assert.equal(watchdog.timers.has('agent:project:fence'),true);
  clearTimeout(watchdog.timers.get('agent:project:fence'));watchdog.timers.delete('agent:project:fence');
  activity={pending:0,quietForMs:900};
  assert.equal(await watchdog.dispatchImmediate({sessionKey:'agent:project:fence',agentId:'project',runId:'failed',attempt:1,tag:'fence'}),false);
  assert.equal(calls.length,0);
  clearTimeout(watchdog.timers.get('agent:project:fence'));watchdog.timers.delete('agent:project:fence');
  activity={pending:0,quietForMs:4_000};
  assert.equal(await watchdog.dispatchImmediate({sessionKey:'agent:project:fence',agentId:'project',runId:'failed',attempt:1,tag:'fence'}),true);
  assert.equal(calls.length,1);
});

test('both retry paths refuse to write while the parent model run is active',async t=>{
  const calls=[];
  const runner=async()=>{calls.push('sent');return {stdout:'{"status":"started"}',stderr:''};};
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async()=>({removed:1}),scheduleSessionTurn:async()=>({id:'fallback'})}}};
  const watchdog=new UpstreamWatchdog(api,()=> 'full',runner,'/runtime/openclaw/dist/index.js',()=>({parentRunning:true,pending:0,quietForMs:20_000}));
  t.after(()=>void watchdog.cancel('agent:project:busy'));
  assert.equal(await watchdog.dispatchImmediate({sessionKey:'agent:project:busy',agentId:'project',runId:'failed',attempt:1,tag:'busy'}),false);
  clearTimeout(watchdog.timers.get('agent:project:busy'));watchdog.timers.delete('agent:project:busy');
  const continuation=new TierContinuation(api,()=>({active:true,complete:false,pending:0,parentRunning:true}),()=>({parentRunning:true,pending:0,quietForMs:20_000}),runner,'/runtime/openclaw/dist/index.js');
  assert.equal(await continuation.schedule('agent:project:busy','project'),false);
  assert.equal(calls.length,0);
});

test('an incomplete tier with no live children schedules one invisible continuation',async()=>{
  const scheduled=[],removed=[],calls=[],injected=[];
  const api={session:{workflow:{
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'fallback'};},
    unscheduleSessionTurnsByTag:async value=>{removed.push(value);return {removed:1};},
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
  }}};
  const runner=async(file,args)=>{calls.push({file,args});return {stdout:'{"status":"started"}',stderr:''};};
  const continuation=new TierContinuation(
    api,
    ()=>({active:true,complete:false,pending:0,spawned:4,missing:['批评 0/2']}),
    ()=>({pending:0,quietForMs:13_000}),
    runner,
    '/runtime/openclaw/dist/index.js',
  );
  const sessionKey='agent:unrestricted:tier-gap';
  assert.equal(await continuation.schedule(sessionKey,'unrestricted'),true);
  clearTimeout(continuation.timers.get(sessionKey));continuation.timers.delete(sessionKey);
  // Local desktop sessions use the authenticated CLI timer. A cron fallback
  // has no channel and would fail with "Channel is required".
  assert.equal(scheduled.length,0);
  assert.equal(injected.length,1);assert.match(injected[0].text,/批评 0\/2/);assert.match(injected[0].text,/不得输出 NO_REPLY/);
  assert.equal(await continuation.dispatch({sessionKey,agentId:'unrestricted',tag:continuation.tag(sessionKey)}),true);
  const params=JSON.parse(calls[0].args[calls[0].args.indexOf('--params')+1]);
  assert.match(params.message,/^\[pinkie-tier-control\]/);assert.match(params.message,/批评 0\/2/);assert.equal(params.deliver,false);
  assert.ok(removed.length>=2);
});

test('a completed audit still gets one parent wake-up for final synthesis',async()=>{
  const calls=[];
  const api={session:{workflow:{
    scheduleSessionTurn:async()=>({id:'fallback'}),unscheduleSessionTurnsByTag:async()=>({removed:1}),
  }}};
  const continuation=new TierContinuation(
    api,
    ()=>({active:true,complete:true,pending:0}),
    ()=>({pending:0,quietForMs:13_000}),
    async(file,args)=>{calls.push({file,args});return {stdout:'{"status":"started"}',stderr:''};},
    '/runtime/openclaw/dist/index.js',
  );
  const sessionKey='agent:unrestricted:tier-final';
  assert.equal(await continuation.schedule(sessionKey,'unrestricted'),true);
  clearTimeout(continuation.timers.get(sessionKey));continuation.timers.delete(sessionKey);
  assert.equal(await continuation.dispatch({sessionKey,agentId:'unrestricted',tag:continuation.tag(sessionKey)}),true);
  assert.equal(calls.length,1);
});

test('online retry timers survive a temporary local gateway call failure',async t=>{
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async()=>({removed:0}),scheduleSessionTurn:async()=>({id:'fallback'})}}};
  const runner=async()=>{throw new Error('temporary gateway timeout');};
  const watchdog=new UpstreamWatchdog(api,()=> 'marathon',runner,'/runtime/openclaw/dist/index.js',()=>({pending:0,quietForMs:20_000}));
  const sessionKey='agent:unrestricted:retry-local';
  assert.equal(await watchdog.dispatchImmediate({sessionKey,agentId:'unrestricted',runId:'failed',attempt:2,tag:'retry'}),false);
  assert.equal(watchdog.timers.has(sessionKey),true);
  clearTimeout(watchdog.timers.get(sessionKey));watchdog.timers.delete(sessionKey);
  const continuation=new TierContinuation(api,()=>({active:true,complete:false,pending:0,parentRunning:false,missing:['求解 0/5']}),()=>({pending:0,quietForMs:20_000}),runner,'/runtime/openclaw/dist/index.js');
  assert.equal(await continuation.dispatch({sessionKey,agentId:'unrestricted',tag:'tier-retry'}),false);
  assert.equal(continuation.timers.has(sessionKey),true);
  clearTimeout(continuation.timers.get(sessionKey));continuation.timers.delete(sessionKey);
  t.after(()=>void watchdog.cancel(sessionKey));
});

test('a cancelled slow CLI dispatch cannot resurrect its old retry generation',async()=>{
  let rejectRunner;
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async()=>({removed:1})}}};
  const runner=()=>new Promise((resolve,reject)=>{rejectRunner=reject;});
  const watchdog=new UpstreamWatchdog(api,()=>'',runner,'/runtime/openclaw/dist/index.js',
    ()=>({pending:0,quietForMs:20_000}));
  const sessionKey='agent:project:cancel-slow-dispatch';
  const dispatch=watchdog.dispatchImmediate({sessionKey,agentId:'project',runId:'old',attempt:7,tag:'old'});
  await new Promise(resolve=>setImmediate(resolve));
  await watchdog.cancel(sessionKey,true);
  rejectRunner(new Error('late ambiguous CLI timeout'));
  assert.equal(await dispatch,false);
  assert.equal(watchdog.timers.has(sessionKey),false);
  assert.equal(watchdog.generationFor(sessionKey),1);
});

test('explicit watchdog cancellation clears the persisted rejected final',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-cancel-pending-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:cancel-pending',audit=new CleKkAuditLog(root);
  const supervisor=new CleKkSupervisor({audit,integrity:new CompletionIntegrityGuard()});
  const ctx={agentId:'project',sessionKey:key,runId:'rejected-run'};
  supervisor.begin({prompt:'修改项目并完成'},ctx);
  supervisor.recordFinalize({lastAssistantMessage:'已经完成。'},ctx,
    {action:'revise',reason:'缺少真实验收'});
  assert.equal(supervisor.hasPending(key),true);
  assert.ok(audit.readState(key));
  assert.equal(supervisor.cancel(key,'watchdog_cancel_rpc'),true);
  assert.equal(supervisor.hasPending(key),false);
  assert.equal(audit.readState(key),null);
  assert.equal(audit.readRecords(key).at(-1).type,'turn_cancelled');
});

test('mode architecture tracks child activity even outside a selected tier',()=>{
  const runtime=new ModeArchitecture();
  const parent='agent:main:plain',child=`${parent}:subagent:one`;
  assert.equal(runtime.activityFor(parent).pending,0);
  runtime.spawned({childSessionKey:child,label:'普通子任务'},{requesterSessionKey:parent});
  assert.equal(runtime.activityFor(parent).pending,1);
  runtime.ended({targetSessionKey:child,outcome:'ok'});
  const activity=runtime.activityFor(parent);
  assert.equal(activity.pending,0);assert.ok(activity.quietForMs<100);
});

test('mode architecture fences watchdog retries for every live parent run',()=>{
  const runtime=new ModeArchitecture(),key='agent:learning:parent-fence';
  runtime.parentStarted({},{sessionKey:key});
  assert.equal(runtime.activityFor(key).parentRunning,true);
  // Host variants may only reveal the concrete runId at agent_end. That must
  // still clear the anonymous start marker instead of blocking retries forever.
  runtime.parentEnded({runId:'late-provider-run'},{sessionKey:key,runId:'late-provider-run'});
  assert.equal(runtime.activityFor(key).parentRunning,false);

  runtime.parentStarted({runId:'known-run'},{sessionKey:key,runId:'known-run'});
  assert.equal(runtime.activityFor(key).parentRunning,true);
  runtime.parentEnded({runId:'known-run'},{sessionKey:key,runId:'known-run'});
  assert.equal(runtime.activityFor(key).parentRunning,false);

  runtime.parentStarted({runId:'start-alias'},{sessionKey:key,runId:'start-alias'});
  runtime.parentEnded({runId:'end-alias'},{sessionKey:key,runId:'end-alias'});
  assert.equal(runtime.activityFor(key).parentRunning,false);
});

test('agent-end integrity rearm reuses the accepted attempt and restores a lost dispatcher',async()=>{
  const injected=[],calls=[];
  const key='agent:unrestricted:integrity-end-rearm';
  const api={session:{workflow:{
    enqueueNextTurnInjection:async value=>{injected.push(value);return {enqueued:true};},
    unscheduleSessionTurnsByTag:async()=>({removed:0}),
  }},logger:{warn(){},info(){}}};
  const watchdog=new UpstreamWatchdog(api,()=>'',async(file,args)=>{
    calls.push({file,args});return {stdout:'{"status":"started"}',stderr:''};
  },'/runtime/openclaw/dist/index.js',()=>({pending:0,parentRunning:false,quietForMs:20_000}),
  new WatchdogJobStore(''));
  const decision={action:'revise',reason:'工具失败后没有最终回复',retry:{
    instruction:'继续完成并正常交付',idempotencyKey:'integrity-rearm',maxAttempts:24,
  }};
  assert.equal((await watchdog.scheduleIntegrityRetry({
    sessionKey:key,agentId:'unrestricted',runId:'run-a',decision,attempt:1,
  })).ok,true);
  assert.equal(watchdog.integrityAttempts.get(key),1);
  clearTimeout(watchdog.timers.get(key));watchdog.timers.delete(key);
  assert.equal((await watchdog.ensureIntegrityRetry({
    sessionKey:key,agentId:'unrestricted',runId:'run-a',decision,attempt:1,
  })).ok,true);
  assert.equal(watchdog.integrityAttempts.get(key),1);
  assert.equal(watchdog.timers.has(key),true);
  assert.equal(injected[0].idempotencyKey,injected[1].idempotencyKey);
  clearTimeout(watchdog.timers.get(key));watchdog.timers.delete(key);
  assert.equal(await watchdog.dispatchImmediate({
    sessionKey:key,agentId:'unrestricted',runId:'run-a',attempt:1,
    tag:'pinkie-watchdog-rearm',kind:'integrity',generation:watchdog.generationFor(key),
  }),true);
  assert.equal(calls.length,1);
});

test('a new user request is not trapped behind a rejected retry turn',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-new-turn-while-pending-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:new-turn-while-pending',audit=new CleKkAuditLog(root);
  const retired=[];
  const supervisor=new CleKkSupervisor({audit,integrity:new CompletionIntegrityGuard()});
  supervisor.setRetryCanceller(async sessionKey=>{retired.push(sessionKey);});
  const oldCtx={agentId:'project',sessionKey:key,runId:'old-run'};
  supervisor.begin({prompt:'修复旧项目'},oldCtx);
  supervisor.recordFinalize({lastAssistantMessage:'已经完成。'},oldCtx,{action:'revise',reason:'旧轮次需要继续验证'});
  assert.equal(supervisor.hasPending(key),true);

  // A normal new request starts its own evidence window immediately. Only an
  // explicit “继续” is allowed to remain attached to the old retry lane.
  supervisor.begin({prompt:'请只回复 OK'}, {agentId:'project',sessionKey:key,runId:'new-run'});
  assert.equal(supervisor.hasPending(key),false);
  assert.deepEqual(retired,[key]);
  assert.equal(supervisor.turns.get(key).prompt,'请只回复 OK');

  // Late events from the superseded run must be ignored rather than poisoning
  // the clean turn with the old rejection.
  supervisor.recordFinalize({lastAssistantMessage:'旧任务仍未完成。'},oldCtx,{action:'revise',reason:'late old event'});
  assert.equal(supervisor.hasPending(key),false);
});

test('a steered user message refines the live turn without discarding its evidence',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-steered-user-message-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:learning:steered-user-message',activeRun='active-run';
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root),integrity:new CompletionIntegrityGuard()});
  const activeCtx={agentId:'learning',sessionKey:key,runId:activeRun};
  const original='这是一次追加消息验证。请先依次用 read 工具读取 SOUL.md 和 IDENTITY.md；两次读取都完成前不要给最终答复。最后只用一段话总结。';
  supervisor.begin({prompt:original,runId:activeRun},activeCtx);
  supervisor.afterTool({toolName:'read',toolCallId:'read-1',runId:activeRun,params:{path:'SOUL.md'},result:'# SOUL'},activeCtx);

  // `message_received` has a new inbound id even though the original agent
  // harness is still alive and will keep reporting tools as activeRun.
  const steer='改成用 X 方法：不要逐项复述文件，改按“规则—例子—结论”组织；最终答复以“已采用 X 方法”开头。';
  assert.equal(supervisor.receiveUserMessage({content:steer,messageId:'append-1',runId:'inbound-steer-id'},
    {agentId:'learning',sessionKey:key,runId:'inbound-steer-id',messageId:'append-1'}),true);
  assert.equal(supervisor.turns.get(key).prompt,original);
  assert.deepEqual(supervisor.turns.get(key).amendments,[steer]);
  assert.equal(supervisor.integrity.runs.get(key).prompt,original);
  assert.equal(supervisor.integrity.runs.get(key).tools.length,1);
  assert.equal(supervisor.orphaned.has(activeRun),false);

  supervisor.afterTool({toolName:'read',toolCallId:'read-2',runId:activeRun,params:{path:'IDENTITY.md'},result:'# IDENTITY'},activeCtx);
  assert.equal(supervisor.integrity.runs.get(key).tools.length,2);
  const decision=supervisor.integrity.finalize({lastAssistantMessage:'已采用 X 方法：规则是……例子是……结论是两份文件一致。'},activeCtx,{verifyExternal:false});
  assert.equal(decision?.action==='revise',false,decision?.reason);
  assert.equal(supervisor.end({runId:activeRun},activeCtx),true);
});

test('a steer that adds an explicit file change still needs a real write',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-steered-mutation-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:steered-mutation',ctx={agentId:'project',sessionKey:key,runId:'active-run'};
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root),integrity:new CompletionIntegrityGuard()});
  supervisor.begin({prompt:'读一下 README 并总结',runId:ctx.runId},ctx);
  supervisor.afterTool({toolName:'read',toolCallId:'r',runId:ctx.runId,params:{path:'README.md'},result:'# README'},ctx);
  supervisor.receiveUserMessage({content:'顺便把总结写入 notes.md 文件',runId:'inbound'},{...ctx,runId:'inbound'});
  assert.equal(supervisor.integrity.runs.get(key).tools.length,1);
  const rejected=supervisor.integrity.finalize({lastAssistantMessage:'总结已写入 notes.md，完成。'},ctx,{verifyExternal:false});
  assert.equal(rejected?.action,'revise');
});

test('order and answer-style wording does not turn a read-only task into a file change',()=>{
  const cases=[
    ['请先依次用 read 工具读取 SOUL.md 和 IDENTITY.md；两次读取都完成前不要给最终答复。','两份文件读完了：……'],
    ['改成用 X 方法：不要逐项复述文件，改按“规则—例子—结论”组织。','已采用 X 方法：……'],
    ['这是一次追加消息修复后的验证。请读取 SOUL.md 并总结。','两份文件读完了：……'],
    ['看看修改过的 README.md 有没有错别字','读完了，没有错别字。'],
  ];
  for (const [prompt,reply] of cases) {
    const guard=new CompletionIntegrityGuard(),ctx={sessionKey:'agent:learning:order-style',runId:'r'};
    guard.begin({prompt},ctx);
    guard.afterTool({toolName:'read',toolCallId:'c',params:{path:'SOUL.md'},result:'# SOUL'},ctx);
    const decision=guard.finalize({lastAssistantMessage:reply},ctx,{verifyExternal:false});
    assert.equal(decision?.action==='revise',false,`${prompt}: ${decision?.reason}`);
  }
  // A real change request is still held to a real write, even with the same wording around it.
  const guard=new CompletionIntegrityGuard(),ctx={sessionKey:'agent:project:real-change',runId:'r'};
  guard.begin({prompt:'修改 README.md 的安装说明，改完后告诉我'},ctx);
  guard.afterTool({toolName:'read',toolCallId:'c',params:{path:'README.md'},result:'# README'},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'README 已修改完成。'},ctx,{verifyExternal:false})?.action,'revise');
});

test('internal queue controls never replace the current user evidence window',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-internal-queue-control-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:internal-queue-control',ctx={agentId:'project',sessionKey:key,runId:'active-run'};
  const supervisor=new CleKkSupervisor({audit:new CleKkAuditLog(root),integrity:new CompletionIntegrityGuard()});
  supervisor.begin({prompt:'继续处理真实用户任务',runId:ctx.runId},ctx);
  supervisor.afterTool({toolName:'read',toolCallId:'r',runId:ctx.runId,params:{path:'state.md'},result:'evidence'},ctx);
  assert.equal(supervisor.receiveUserMessage({content:'\u2063',runId:'watchdog-run'},{...ctx,runId:'watchdog-run'}),false);
  assert.equal(supervisor.receiveUserMessage({content:'[pinkie-tier-control] continue',runId:'tier-run'},{...ctx,runId:'tier-run'}),false);
  assert.equal(supervisor.turns.get(key).prompt,'继续处理真实用户任务');
  assert.equal(supervisor.integrity.runs.get(key).tools.length,1);
});

test('queue-steered user input updates the active objective without ending its parent run',()=>{
  const runtime=new ModeArchitecture();
  const key='agent:project:steered-objective';
  runtime.arm(key,'boost');
  runtime.parentStarted({runId:'active-run'},{sessionKey:key,runId:'active-run'});
  assert.equal(runtime.receiveUserMessage({content:'改成用 X 方法验证当前结果',runId:'inbound-steer-id'},
    {sessionKey:key,runId:'inbound-steer-id'}),key);
  assert.equal(runtime.getRun(key).taskPrompt,'改成用 X 方法验证当前结果');
  assert.equal(runtime.activityFor(key).parentRunning,true);
  assert.equal(runtime.receiveUserMessage({content:'\u2063',runId:'watchdog-run'},
    {sessionKey:key,runId:'watchdog-run'}),'');
  assert.equal(runtime.getRun(key).taskPrompt,'改成用 X 方法验证当前结果');
  assert.equal(runtime.activityFor(key).parentRunning,true);
});

test('继续 keeps an explicitly pending task on its retry lane',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cle-kk-continue-pending-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const key='agent:project:continue-pending',audit=new CleKkAuditLog(root);
  const supervisor=new CleKkSupervisor({audit,integrity:new CompletionIntegrityGuard()});
  const ctx={agentId:'project',sessionKey:key,runId:'run-1'};
  supervisor.begin({prompt:'执行项目'},ctx);
  supervisor.recordFinalize({lastAssistantMessage:'已经完成。'},ctx,{action:'revise',reason:'还需验证'});
  supervisor.begin({prompt:'继续'}, {agentId:'project',sessionKey:key,runId:'run-2'});
  assert.equal(supervisor.hasPending(key),true);
  assert.deepEqual(supervisor.turns.get(key).followUps,['继续']);
});

test('custom plugin never relies on OpenClaw trusted-only in-process gateway requests',()=>{
  const source=['index.mjs','mode-constants.mjs','watchdog-runtime.mjs']
    .map(f=>fs.readFileSync(new URL(`../services/mode-architecture/${f}`,import.meta.url),'utf8')).join('\n');
  assert.doesNotMatch(source,/runtime\.gateway\.request/);
  assert.match(source,/'gateway', 'call', 'chat\.send'/);
  assert.match(source,/OPENCLAW_ROOT[\s\S]*openclaw\.mjs/);
  assert.match(source,/PINKIE_MANAGED_GATEWAY/);
});

test('a completed turn cancels every pending watchdog fallback to prevent duplicate replies',async()=>{
  const removed=[];
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async value=>{removed.push(value);return {removed:1};}}}};
  const watchdog=new UpstreamWatchdog(api);
  const sessionKey='agent:project:done';
  let fired=false;
  watchdog.timers.set(sessionKey,setTimeout(()=>{fired=true;},20));
  await watchdog.agentEnded({success:true,runId:'finished'},{agentId:'project',sessionKey});
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(fired,false);assert.equal(watchdog.timers.has(sessionKey),false);
  assert.equal(removed.length,1);assert.equal(removed[0].sessionKey,sessionKey);
});

test('a native stop RPC wins the short aborted-error grace window',async()=>{
  const scheduled=[];
  const api={session:{workflow:{
    enqueueNextTurnInjection:async()=>({enqueued:true}),unscheduleSessionTurnsByTag:async()=>({removed:0}),
    scheduleSessionTurn:async value=>{scheduled.push(value);return {id:'retry'};},
  }}};
  const watchdog=new UpstreamWatchdog(api);
  const ctx={agentId:'project',sessionKey:'agent:project:stop-race'};
  const ending=watchdog.agentEnded({success:false,error:'This operation was aborted'},ctx);
  setTimeout(()=>void watchdog.cancel(ctx.sessionKey,true),10);
  assert.equal(await ending,false);assert.equal(scheduled.length,0);
});

test('every visible model output increases the persistent display estimate',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-usage-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'usage.json'),ledger=new ModelUsageLedger(file);
  ledger.record({provider:'relay',model:'a',assistantTexts:['完成'],usage:{input:100,output:20}});
  ledger.record({provider:'relay',model:'b',assistantTexts:['继续'],usage:{input:50,output:10}});
  const value=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(value.requests,2);assert.equal(value.input,150);assert.equal(value.output,30);
  assert.equal(value.pricingVersion,2);assert.ok(value.cost>0.02&&value.cost<0.03);
  fs.writeFileSync(file,JSON.stringify({...value,cost:999,pricingVersion:1}));
  ledger.record({provider:'relay',model:'c',assistantTexts:['再继续'],usage:{input:50,output:10}});
  const migrated=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(migrated.requests,3);assert.ok(migrated.cost>0.03&&migrated.cost<0.04);
});

test('a command still running in the background is an honest in-progress state, not an empty promise',()=>{
  const guard=new CompletionIntegrityGuard();
  const ctx={agentId:'project',sessionKey:'agent:project:background-build',runId:'run-background-build'};
  guard.begin({prompt:'帮我把项目打包，生成 dist/app.zip。'},ctx);
  guard.beforeTool({toolName:'exec',toolCallId:'bg-build',params:{command:'npm run build && zip -r dist/app.zip build',background:true}},ctx);
  guard.afterTool({toolName:'exec',toolCallId:'bg-build',params:{command:'npm run build && zip -r dist/app.zip build',background:true},
    result:{content:[{type:'text',text:'Command still running (session tidal-harbor, pid 28573). Use process (list/poll/log/write/send-keys/submit/paste/kill/clear/remove) for follow-up.'}],details:{status:'running'}}},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'打包已在后台运行，大约两分钟，跑完我接着核对并告诉你。'},ctx),undefined);
  assert.equal(guard.finalize({lastAssistantMessage:'稍等，等我做完再告诉你。'},ctx),undefined,'the waiting phrase is fine while the command really runs');
  assert.equal(guard.finalize({lastAssistantMessage:'打包已经完成，dist/app.zip 已生成。'},ctx)?.action,'revise','a finished claim still needs evidence');
  guard.afterTool({toolName:'process',toolCallId:'bg-poll',params:{action:'poll',sessionId:'tidal-harbor'},
    result:{content:[{type:'text',text:'build ok\n\nProcess exited with code 0.'}],details:{status:'completed'}}},ctx);
  assert.equal(guard.finalize({lastAssistantMessage:'还在后台运行，跑完告诉你。'},ctx),undefined,'a reply without a completion claim is not rejected by the delivery gate');
});

// 2026-11-01 实测：长跑档计划写了 6 个里程碑，只勾了第一个、跑过一次测试就交付了。
test('marathon keeps going while the checkpoint still has unchecked milestones, then stops cleanly',t=>{
  const root=workspace(t,'marathon');
  const runtime=new ModeArchitecture();
  const ctx={agentId:'project',sessionKey:'agent:project:todo-marathon',runId:'m-1',workspaceDir:root};
  runtime.arm(ctx.sessionKey,'marathon');
  const prompt=runtime.prompt({prompt:'做一个能增删改查、数据存本地的待办网页，带自动化测试'},ctx);
  const checkpoint=path.join(root,sessionCheckpointRelative(ctx.sessionKey));
  // 计划里给的是绝对路径：绑定了项目文件夹时相对路径会被写进项目里。
  assert.ok(prompt.appendSystemContext.includes(checkpoint));
  assert.match(prompt.appendSystemContext,/- \[ \] 里程碑 — 验证/);
  // 改了文件、跑过测试，但还没写计划：推回去先写计划。
  runtime.afterTool({toolName:'write',params:{path:path.join(root,'index.html')},result:'ok'},ctx);
  runtime.afterTool({toolName:'exec',params:{command:'npm test'},result:'pass 3'},ctx);
  // 档位升级：网页要截图看过（长跑档按全开档标准，桌面 + 手机宽度）。
  for(const flag of ['','  --mobile']){
    const shot=path.join(root,flag?'index.mobile.preview.png':'index.preview.png');
    runtime.afterTool({toolName:'exec',params:{command:'look-page '+path.join(root,'index.html')+flag},result:'网页：index.html 截图：'+shot},ctx);
    runtime.afterTool({toolName:'read',params:{path:shot},result:{content:[{type:'text',text:'Read image file [image/png]'},{type:'image'}]}},ctx);
  }
  // 终稿写成一句真话（档位升级后，做了很多步却只回几个字会被当成截断）。
  let decision=runtime.finalize({lastAssistantMessage:'待办网页做好了，增删改查都能用，数据存在本机。'},ctx);
  assert.equal(decision.action,'revise');assert.match(decision.reason,/还没把计划写进检查点/);
  fs.writeFileSync(checkpoint,'## 目标\n待办网页\n## 里程碑\n- [x] 页面骨架 — 验证：打开能看到\n- [ ] 本地存储 — 验证：刷新数据还在\n- [ ] 手机截图 — 验证：390 宽截图\n');
  runtime.afterTool({toolName:'write',params:{path:checkpoint},result:'ok'},ctx);
  decision=runtime.finalize({lastAssistantMessage:'页面骨架做好了，接着做本地存储。'},{...ctx,runId:'m-2'});
  assert.equal(decision.action,'revise');
  assert.match(decision.reason,/没勾掉的里程碑：本地存储 — 验证：刷新数据还在；手机截图/);
  assert.match(decision.retry.instruction,/不要问用户要不要继续/);
  // 接着做下一个里程碑不需要「这次和上次不同」的说法。
  runtime.afterTool({toolName:'exec',params:{command:'node --test'},result:'pass 5'},ctx);
  decision=runtime.finalize({lastAssistantMessage:'本地存储做好了，接着做手机适配。'},{...ctx,runId:'m-3'});
  assert.equal(decision.action,'revise');assert.equal(runtime.status(ctx.sessionKey).active,true);
  // 全部勾完（或写明放弃原因）就正常交付。
  fs.writeFileSync(checkpoint,'- [x] 页面骨架\n- [x] 本地存储 — 刷新后 3 条还在\n- [x] 放弃：手机截图 — 本机没有浏览器\n');
  runtime.afterTool({toolName:'write',params:{path:checkpoint},result:'ok 2'},ctx);
  assert.equal(runtime.finalize({lastAssistantMessage:'全部做完了。'},{...ctx,runId:'m-4'}),undefined);
});

test('the same final reply checked before writing and again at finalize counts as one continuation, not two',t=>{
  // r1/r2 实测：完整做完的长跑档，终稿被核验打回一次；写入前那道检查没有 runId，收尾那道有，
  // 第二道就把同一条回复当成「没说明换了什么做法的第二次续跑」直接停掉，用户什么也没收到。
  const integrity={action:'revise',reason:'回复里的说法缺少本轮证据',retry:{instruction:'补证据',idempotencyKey:'x',maxAttempts:3}};
  const reply='待办网页做好了，单元测试 6 组和端到端 10 条都通过。';
  for(const [agentId,stays] of [['project',true],['unrestricted',false]]){
    const root=workspace(t,'dup-'+agentId);
    const runtime=new ModeArchitecture();
    const ctx={agentId,sessionKey:`agent:${agentId}:dup-final`,workspaceDir:root};
    runtime.arm(ctx.sessionKey,'marathon');
    runtime.prompt({prompt:'做一个能增删改查、数据存本地的待办网页，带自动化测试'},{...ctx,runId:'real-1'});
    writeSessionCheckpoint(root,ctx.sessionKey,'- [x] 页面\n- [x] 测试 — 6 条通过\n');
    runtime.afterTool({toolName:'write',params:{path:path.join(root,'index.html')},result:'ok'},{...ctx,runId:'real-1'});
    runtime.afterTool({toolName:'exec',params:{command:'npm test'},result:'pass 6'},{...ctx,runId:'real-1'});
    const first=runtime.prepareRetryDecision(integrity,{lastAssistantMessage:reply},{...ctx,runId:''});
    assert.equal(first?.action,'revise');
    const second=runtime.prepareRetryDecision(integrity,{lastAssistantMessage:reply},{...ctx,runId:'real-1'});
    if(stays){
      assert.deepEqual(second,first,'same reply, same decision');
      assert.equal(runtime.status(ctx.sessionKey).active,true);
    } else {
      assert.equal(second,undefined,'unrestricted mode keeps its old behaviour');
    }
  }
});

test('marathon milestone pushes stop after two continuations with no new evidence',t=>{
  const root=workspace(t,'marathon-idle');
  const runtime=new ModeArchitecture();
  const ctx={agentId:'project',sessionKey:'agent:project:idle-marathon',runId:'i-1',workspaceDir:root};
  runtime.arm(ctx.sessionKey,'marathon');
  runtime.prompt({prompt:'写一个记账脚本并测试'},ctx);
  writeSessionCheckpoint(root,ctx.sessionKey,'- [ ] 记账脚本\n- [ ] 测试\n');
  runtime.afterTool({toolName:'write',params:{path:path.join(root,'ledger.py')},result:'ok'},ctx);
  runtime.afterTool({toolName:'exec',params:{command:'pytest'},result:'1 passed'},ctx);
  for(const run of ['i-1','i-2']) assert.equal(runtime.finalize({lastAssistantMessage:'先这样。'},{...ctx,runId:run})?.action,'revise');
  assert.equal(runtime.finalize({lastAssistantMessage:'先这样。'},{...ctx,runId:'i-3'}),undefined);
  assert.equal(runtime.status(ctx.sessionKey).active,false);
  assert.match(runtime.stopReport({...ctx,runId:'i-3'}),/没有新增/);
});

test('ticking the on-screen plan or the checkpoint after tests does not invalidate the test evidence',t=>{
  const root=workspace(t,'plan-tick');
  const runtime=new ModeArchitecture();
  const ctx={agentId:'project',sessionKey:'agent:project:plan-tick',runId:'p-1',workspaceDir:root};
  runtime.arm(ctx.sessionKey,'boost');
  runtime.prompt({prompt:'做一个待办网页并写自动化测试'},ctx);
  runtime.afterTool({toolName:'write',params:{path:path.join(root,'app.js')},result:'ok'},ctx);
  runtime.afterTool({toolName:'exec',params:{command:'npm test'},result:'pass 6'},ctx);
  // 档位升级：网页要截图看过才算做完（加强档只要桌面截图）。
  runtime.afterTool({toolName:'exec',params:{command:'look-page '+path.join(root,'index.html')},result:'截图：'+path.join(root,'index.preview.png')},ctx);
  runtime.afterTool({toolName:'read',params:{path:path.join(root,'index.preview.png')},result:{content:[{type:'image'}]}},ctx);
  runtime.afterTool({toolName:'plan_update',params:{items:[{text:'测试',status:'completed'}]},result:'{"ok":true}'},ctx);
  runtime.afterTool({toolName:'write',params:{path:path.join(root,sessionCheckpointRelative(ctx.sessionKey))},result:'ok'},ctx);
  assert.deepEqual(runtime.status(ctx.sessionKey).missing,[]);
  runtime.afterTool({toolName:'edit',params:{path:path.join(root,'app.js')},result:'ok 2'},ctx);
  assert.match(runtime.status(ctx.sessionKey).missing.join(),/缺少本轮测试命令及结果/,'a real code change after the tests still needs a new test run');
});

test('work-first long-task changes do not change unrestricted mode',t=>{
  assert.equal(classifyDeliberationTask('写一个记账脚本', 'none'), 'simple');
  assert.equal(classifyDeliberationTask('写一个记账脚本', 'project'), 'implementation');
  const root=workspace(t,'unrestricted-unchanged');
  const runtime=new ModeArchitecture();
  const ctx={agentId:'unrestricted',sessionKey:'agent:unrestricted:preserved',runId:'u-1',workspaceDir:root};
  runtime.arm(ctx.sessionKey,'marathon');
  const prompt=runtime.prompt({prompt:'做一个待办网页并写自动化测试'},ctx).appendSystemContext;
  assert.match(prompt,/长跑档：沿用加强档思路持续执行/);
  assert.doesNotMatch(prompt,/- \[ \] 里程碑 — 验证/);
  assert.ok(prompt.includes(sessionCheckpointRelative(ctx.sessionKey)));
  assert.ok(!prompt.includes(path.join(root,sessionCheckpointRelative(ctx.sessionKey))));
  runtime.afterTool({toolName:'write',params:{path:path.join(root,'app.js')},result:'ok'},ctx);
  runtime.afterTool({toolName:'exec',params:{command:'npm test'},result:'pass 3'},ctx);
  assert.deepEqual(runtime.status(ctx.sessionKey).missing,[], 'no new checkpoint gate');
  runtime.afterTool({toolName:'plan_update',params:{items:[{text:'测试',status:'completed'}]},result:'{"ok":true}'},ctx);
  assert.match(runtime.status(ctx.sessionKey).missing.join(),/缺少本轮测试命令及结果/, 'prior evidence behavior remains unchanged');
});

test('marathon compaction reloads its own checkpoint and warns against repeating side effects',t=>{
  const root=workspace(t,'marathon-compaction');
  const handoffs=new CompactionHandoffStore(path.join(root,'.handoffs'));
  const runtime=new ModeArchitecture(null,null,handoffs);
  const ctx={agentId:'project',sessionKey:'agent:project:marathon-compaction',workspaceDir:root};
  runtime.arm(ctx.sessionKey,'marathon');
  runtime.prompt({prompt:'做一个待办网页并运行测试'},ctx);
  writeSessionCheckpoint(root,ctx.sessionKey,'## 里程碑\n- [x] 页面 — 已保存\n- [ ] 测试 — 验证：运行测试\n下一步运行测试，不要重复安装。');
  runtime.beforeCompaction({},ctx);
  runtime.afterCompaction({},ctx);
  const resumed=runtime.prompt({prompt:'\u2063'},ctx).appendSystemContext;
  assert.match(resumed,/下一步运行测试，不要重复安装/);
  assert.match(resumed,/禁止盲目重复/);
  assert.match(runtime.status(ctx.sessionKey).missing.join(),/没勾掉的里程碑/);
});

// ---- 2026-11-02 档位升级：按活儿种类走流程、要证据、多做几版 ----

function tierRun(t,label,tier,prompt,agentId='project'){
  const root=workspace(t,label);
  const runtime=new ModeArchitecture();
  const ctx={agentId,sessionKey:`agent:${agentId}:${label}`,runId:label+'-1',workspaceDir:root};
  runtime.arm(ctx.sessionKey,tier);
  const plan=runtime.prompt({prompt},ctx)?.appendSystemContext||'';
  const tool=(toolName,params,text,isError=false)=>runtime.afterTool({toolName,params,result:{content:[{type:'text',text}],...(isError?{isError:true}:{})}},ctx);
  return {root,runtime,ctx,plan,tool,missing:()=>runtime.status(ctx.sessionKey).missing,status:()=>runtime.status(ctx.sessionKey)};
}

test('each tier asks each kind of work for the proof that kind needs',t=>{
  // 网页：加强档要截图看过，全开档还要手机宽度，基础档不加硬门禁。
  for(const [tier,expectGap] of [['base',null],['boost','改完的页面还没截图打开看过'],['full','改完的页面还没截图打开看过'],['marathon','改完的页面还没截图打开看过']]){
    const run=tierRun(t,'web-'+tier,tier,'帮我做一个记账的小网页');
    run.tool('write',{path:path.join(run.root,'index.html'),content:'<html>'},`Successfully wrote 6 bytes to ${run.root}/index.html`);
    const missing=run.missing().join('；');
    if(expectGap) assert.match(missing,new RegExp(expectGap),tier); else assert.doesNotMatch(missing,/截图/,tier);
    assert.equal(run.status().workflow.kind,'web_ui');
    assert.equal(run.status().workflow.kindLabel,'网页 / 界面 / 小工具');
  }
  const full=tierRun(t,'web-full-phone','full','帮我做一个记账的小网页');
  full.tool('write',{path:path.join(full.root,'index.html')},`Successfully wrote 6 bytes to ${full.root}/index.html`);
  full.tool('exec',{command:'look-page index.html'},'截图：index.preview.png');
  full.tool('read',{path:'index.preview.png'},'Read image file [image/png]');
  assert.match(full.missing().join(),/还没看过手机宽度的截图/);
  assert.match(full.missing().join(),/独立起草 0\/1/);
  assert.match(full.missing().join(),/看图审稿 0\/1/);
  // PPT：只看了网页替身的截图不算；打开交出去的 .pptx 本身才算。
  const deck=tierRun(t,'deck-boost','boost','帮我做个 5 页左右的 PPT，给新店员讲讲秋季新品');
  deck.tool('exec',{command:'/Users/me/.openclaw/agent-env/bin/python3 generate_pptx.py'},'PPTX 成功生成并同步: 秋季新品.pptx');
  deck.tool('read',{path:'slide_1.png'},'Read image file [image/png]');
  assert.match(deck.missing().join(),/交出去的文件本身还没打开或转成图片核对过/);
  deck.tool('exec',{command:"/Users/me/.openclaw/agent-env/bin/python3 -c \"from pptx import Presentation; print(len(Presentation('秋季新品.pptx').slides))\""},'5');
  assert.deepEqual(deck.missing(),[]);
  assert.equal(deck.status().workflow.label,'PPT / Word / PDF 文档');
  assert.deepEqual(deck.status().workflow.stages.map(stage=>[stage.label,stage.used]),[['做出文件',true],['打开交付文件',true],['转图看过',false]]);
  // 数据：程序算过、回复里的数字能在输出里找到。
  const data=tierRun(t,'data-boost','boost','把成绩单整理一下算平均分');
  assert.match(data.missing().join(),/关键数字还没用程序算过/);
  data.tool('exec',{command:'python3 calc.py'},'语文平均分: 81.40\n数学平均分: 81.60');
  assert.deepEqual(data.missing(),[]);
  // 自动化：要「每天自动」就要真注册。
  const auto=tierRun(t,'auto-boost','boost','每天早上 8 点自动把下载文件夹整理一下');
  auto.tool('write',{path:path.join(auto.root,'tidy.py')},`Successfully wrote 9 bytes to ${auto.root}/tidy.py`);
  auto.tool('exec',{command:'python3 tidy.py --dry-run ./test-downloads'},'将移动 12 个文件');
  assert.match(auto.missing().join(),/还没看到注册成定时或常驻的输出/);
  auto.tool('exec',{command:'launchctl load ~/Library/LaunchAgents/com.pinkie.tidy.plist'},'');
  assert.deepEqual(auto.missing(),[]);
  // 环境：本轮要真跑检测，TOOLS.md 里的旧记录不算。
  const env=tierRun(t,'env-boost','boost','这台电脑能不能跑本地模型','main');
  assert.match(env.missing().join(),/本轮还没跑检测或版本命令/);
  env.tool('exec',{command:'bash playbooks/machine-check.sh'},'芯片：Apple M2\n内存：16 GB');
  assert.deepEqual(env.missing(),[]);
});

test('re-opening the same screenshot after a later change counts as a new check (isolated run K-web-boost)',t=>{
  const run=tierRun(t,'web-reopen','boost','帮我做一个记账的小网页');
  run.tool('write',{path:path.join(run.root,'index.html')},`Successfully wrote 6 bytes to ${run.root}/index.html`);
  // 自己写的 Playwright 脚本截图：命令里看不出，输出里写了。
  run.tool('exec',{command:'python3 verify_e2e.py'},'Desktop screenshot generated: shot-desktop.png\nMobile screenshot generated: shot-mobile.png');
  run.tool('read',{path:'shot-desktop.png'},'Read image file [image/png]');
  assert.deepEqual(run.missing(),[]);
  // 写说明文档（正文里提到 index.html）不算改了页面。
  run.tool('write',{path:path.join(run.root,'使用说明.md'),content:'双击 index.html 打开'},`Successfully wrote 30 bytes to ${run.root}/使用说明.md`);
  assert.deepEqual(run.missing(),[]);
  run.tool('write',{path:path.join(run.root,'index.html')},`Successfully wrote 7 bytes to ${run.root}/index.html`);
  run.tool('exec',{command:'python3 verify_e2e.py'},'E2E tests and screenshots updated cleanly.');
  assert.match(run.missing().join(),/改完的页面还没截图打开看过/);
  // 同一个文件、同样的工具结果：改动之后再看一次是新证据。
  run.tool('read',{path:'shot-desktop.png'},'Read image file [image/png]');
  assert.deepEqual(run.missing(),[]);
  // 什么都没改又看一遍，仍按重复记录去掉（空转检查要靠它）。
  const before=run.runtime.getRun(run.ctx.sessionKey).progressDigests.length;
  run.tool('read',{path:'shot-desktop.png'},'Read image file [image/png]');
  const after=run.runtime.getRun(run.ctx.sessionKey).progressDigests.length;
  assert.equal(after,before);
});

test('writing, naming and trade-offs are not execution work: no file or test gate, drafts in the full tier',t=>{
  for(const [tier,prompt] of [['boost','给我的奶茶店想个名字'],['boost','帮我写个小红书文案，推荐我们的桂花拿铁'],['full','给我的奶茶店想个名字']]){
    const run=tierRun(t,'text-'+tier+prompt.length,tier,prompt,'thinking');
    const missing=run.missing().join('；');
    assert.doesNotMatch(missing,/测试|截图|文件|运行/,prompt);
    if(tier==='full') assert.match(missing,/独立起草 0\/2/);
    else assert.deepEqual(run.missing(),[]);
  }
  const full=tierRun(t,'naming-full','full','给我的奶茶店想个名字','thinking');
  assert.match(full.plan,/派 2–3 个子任务，label 写「独立起草·1」「独立起草·2」/);
  assert.match(full.plan,/playbooks\/ideas\.md/);
  const spawn=full.runtime.beforeTool({toolName:'sessions_spawn',params:{label:'独立起草',task:'父会话的草稿：慢半拍、桂语……'}},full.ctx);
  assert.equal(spawn.block,undefined);
  assert.match(spawn.params.task,/原始用户需求：\n给我的奶茶店想个名字/);
  assert.doesNotMatch(spawn.params.task,/慢半拍/,'the helper never sees the parent draft');
  assert.match(spawn.params.label,/^独立起草·\d$/);
  // 看图审稿不是起名流程的环节。
  assert.match(full.runtime.beforeTool({toolName:'sessions_spawn',params:{label:'看图审稿'}},full.ctx).blockReason,/不是当前任务流程启用的环节/);
});

test('a reviewer is sent only after there is something to look at, and gets the files to open',t=>{
  const run=tierRun(t,'review-order','full','做张海报，周末促销');
  assert.match(run.plan,/做完派 1 个「看图审稿」/);
  assert.match(run.runtime.beforeTool({toolName:'sessions_spawn',params:{label:'看图审稿'}},run.ctx).blockReason,/先把成品做出来/);
  run.tool('image_generate',{prompt:'poster'},'Background task started for image generation (abc).');
  run.tool('exec',{command:'python3 compose.py'},`已保存到 ${run.root}/poster.png`);
  const spawn=run.runtime.beforeTool({toolName:'sessions_spawn',params:{label:'看图审稿'}},run.ctx);
  assert.equal(spawn.block,undefined);
  assert.ok(spawn.params.task.includes(`- ${run.root}/poster.png`));
});

test('learning mode tutors instead of answering, and a solver is never sent to do the homework',t=>{
  const run=tierRun(t,'tutor-full','full','这道题怎么做：求 f(x)=x^3 在 x=2 处的导数','learning');
  assert.equal(run.status().workflow.kind,'tutoring');
  assert.match(run.plan,/讲思路和关键一步，不直接替他写答案/);
  assert.match(run.runtime.beforeTool({toolName:'sessions_spawn',params:{label:'求解'}},run.ctx).blockReason,/不是当前任务流程启用的环节/);
  const spawn=run.runtime.beforeTool({toolName:'sessions_spawn',params:{label:'独立起草'}},run.ctx);
  assert.match(spawn.params.task,/不替用户答题，也不给出用户作业题的最终答案/);
  assert.match(run.missing().join(),/讲解里的关键计算还没验算过/);
});

test('unrestricted mode keeps its old plan and gates',t=>{
  const run=tierRun(t,'none-web','full','帮我做一个记账的小网页','unrestricted');
  assert.doesNotMatch(run.plan,/playbooks\//);
  assert.doesNotMatch(run.plan,/【做事流程：/);
  assert.equal(buildDeliberationPlan('full','none','x','implementation'),buildDeliberationPlan('full','none','x',{taskType:'implementation',workKinds:['web_ui']}),'work kinds never reach the unrestricted plan');
  run.tool('write',{path:path.join(run.root,'index.html')},'Successfully wrote 6 bytes');
  assert.doesNotMatch(run.missing().join(),/截图/);
  assert.deepEqual(run.status().workflow.kinds,[]);
});

test('every tier plan stays short and names the playbook to read',()=>{
  const lengths=[];
  for(const tier of ['base','boost','full','marathon']){
    for(const workKinds of [['web_ui'],['document'],['writing'],['data_charts'],['automation'],['video_motion'],['standard_answer'],['tradeoff'],['debugging'],['web_ui','publish'],['simple']]){
      const plan=buildDeliberationPlan(tier,'project','/Users/me/.openclaw/workspace-project/memory/context/sessions/x.md',{taskType:'pending',workKinds},{playbookRoot:'/Users/me/.openclaw/workspace-project'});
      lengths.push(plan.length);
      assert.ok(plan.length<=1200,`${tier}/${workKinds}: ${plan.length}`);
      if(workKinds[0]!=='simple'&&workKinds[0]!=='standard_answer') assert.match(plan,/先完整读 \/Users\/me\/\.openclaw\/workspace-project\/playbooks\//,`${tier}/${workKinds}`);
    }
  }
  assert.ok(Math.max(...lengths)>Math.min(...lengths));
  assert.match(buildDeliberationPlan('marathon','project','/c.md',{workKinds:['video_motion']}),/- \[ \] 里程碑 — 验证：成片真的生成（核对过时长或大小），并且抽帧图打开看过/);
});

test('an old saved tier run without work kinds still loads and falls back to the old five types',t=>{
  const root=workspace(t,'old-state');
  const runtime=new ModeArchitecture();
  const ctx={agentId:'project',sessionKey:'agent:project:old-state',runId:'o-1',workspaceDir:root};
  runtime.arm(ctx.sessionKey,'boost');
  runtime.prompt({prompt:'写一个函数判断是不是闰年，带单元测试'},ctx);
  const state=runtime.getRun(ctx.sessionKey);
  delete state.workKinds;delete state.workKind;
  runtime.setRun(ctx.sessionKey,state);
  const status=runtime.status(ctx.sessionKey);
  assert.equal(status.workflow.kind,'code');
  assert.equal(status.workflow.label,'写代码 / 修 bug');
  runtime.afterTool({toolName:'write',params:{path:path.join(root,'leap.py')},result:'ok'},ctx);
  assert.match(runtime.status(ctx.sessionKey).missing.join(),/缺少本轮测试命令及结果/);
});

test('a final reply cut down to a word gets one more chance, then an honest stop that keeps what was done',t=>{
  const run=tierRun(t,'short-final','boost','帮我统计一下这个月的开销');
  for(let index=0;index<5;index+=1) run.tool('exec',{command:`python3 step${index}.py`},`合计 ${1200+index} 元，平均 ${40+index}.5 元`);
  let decision=run.runtime.finalize({lastAssistantMessage:'碧'},run.ctx);
  assert.equal(decision.action,'revise');
  assert.match(decision.reason,/最终回复只有几个字，没交代结果/);
  assert.match(decision.retry.instruction,/不用再调用工具，直接给出完整的最终回复/);
  decision=run.runtime.finalize({lastAssistantMessage:'碧'},{...run.ctx,runId:'short-final-2'});
  assert.equal(decision,undefined);
  assert.match(run.runtime.stopReport({...run.ctx,runId:'short-final-2'}),/最终回复两次都只有几个字/);
  // 「做好了。」先推一次要完整终稿；第二次还是这句，就是真说完了，照常交付，不报未完成。
  const ok=tierRun(t,'short-ok','boost','帮我统计一下这个月的开销');
  for(let index=0;index<5;index+=1) ok.tool('exec',{command:`python3 step${index}.py`},`合计 ${1200+index} 元，平均 ${40+index}.5 元`);
  assert.match(ok.runtime.finalize({lastAssistantMessage:'做好了。'},ok.ctx).reason,/最终回复只有几个字/);
  assert.equal(ok.runtime.finalize({lastAssistantMessage:'做好了。'},{...ok.ctx,runId:'short-ok-2'}),undefined);
  assert.equal(ok.status().stopReason,'');
  // 明确的完成说法（做完了、已经完成……）本来就不算截断。
  const done=tierRun(t,'short-done','boost','帮我统计一下这个月的开销');
  for(let index=0;index<5;index+=1) done.tool('exec',{command:`python3 step${index}.py`},`合计 ${1200+index} 元，平均 ${40+index}.5 元`);
  assert.equal(done.runtime.finalize({lastAssistantMessage:'都做完了。'},done.ctx),undefined);
});

test('a retry carries the previous reply so the next one replaces it instead of repeating it',t=>{
  const run=tierRun(t,'retry-draft','boost','帮我做一个记账的小网页'); run.tool('write',{path:path.join(run.root,'index.html')},`Successfully wrote 6 bytes to ${run.root}/index.html`);
  const draft='记账网页做好了：能记收入和支出、按月汇总，数据存在本机浏览器里，打开 index.html 就能用，右上角可以导出备份。'; const decision=run.runtime.finalize({lastAssistantMessage:draft},run.ctx);
  assert.equal(decision.action,'revise'); assert.match(decision.retry.instruction,/只补做缺的那一步核对/); assert.match(decision.retry.instruction,/这一版会替代它，所以要完整/); assert.ok(decision.retry.instruction.includes('上一版回复：<<<'+draft+'>>>'));
  run.tool('exec',{command:'look-page index.html'},'截图：index.preview.png'); run.tool('read',{path:'index.preview.png'},'Read image file [image/png]');
  assert.equal(run.runtime.finalize({lastAssistantMessage:draft},{...run.ctx,runId:'retry-draft-2'}),undefined);
});

test('a retry carries a long previous reply whole, so the closing summary is not lost',t=>{ // issue #96 任务 0：续跑提示只带上一版前 2400 字（「…（后略）」），却要求「这一版会替代它，所以要完整」；模型没见过结论和汇总，只能现编一个短收尾，终稿尾巴就被吞了。完整草稿本来就留在进程里（DRAFT_KEEP）。
  const run=tierRun(t,'retry-long-draft','boost','帮我做一个记账的小网页'); run.tool('write',{path:path.join(run.root,'index.html')},`Successfully wrote 6 bytes to ${run.root}/index.html`);
  const tail='汇总：120 项全部做完，打开 index.html 就能用。结论：可以直接交付。'; const draft='记账网页做好了，下面逐项说明。\n\n'+'第 N 项：这一块的按钮、输入框和月度汇总都按说明做好了，数据存在本机浏览器里。\n'.repeat(120)+'\n'+tail; assert.ok(draft.length>3600,'the draft is well past the old 2400-character cut');
  const decision=run.runtime.finalize({lastAssistantMessage:draft},run.ctx); assert.equal(decision.action,'revise');
  assert.match(decision.retry.instruction,/这一版会替代它，所以要完整/); assert.ok(decision.retry.instruction.includes('上一版回复：<<<'+draft+'>>>'),'the whole draft is quoted'); assert.ok(decision.retry.instruction.includes(tail),'the closing summary is in front of the model'); assert.doesNotMatch(decision.retry.instruction,/后略/);
});

test('a stop by the system still hands the user the last full reply',t=>{
  const run=tierRun(t,'stop-draft','boost','帮我做一个记账的小网页');
  run.tool('write',{path:path.join(run.root,'index.html')},`Successfully wrote 6 bytes to ${run.root}/index.html`);
  const draft='记账网页做好了：能记收入和支出、按月汇总，数据存在本机浏览器里，打开 index.html 就能用，右上角可以导出备份。';
  // 同一版回复、没有新证据：第一次推回去补，第二次停下。
  assert.equal(run.runtime.finalize({lastAssistantMessage:draft},{...run.ctx,runId:'s-1'}).action,'revise');
  assert.equal(run.runtime.finalize({lastAssistantMessage:draft},{...run.ctx,runId:'s-2'}),undefined);
  // 2026-11-09 升级逻辑：成品已经有了、差的只是核对——把成品交出去，照实说哪一步还没亲眼核对，
  // 不再把做完的东西报成「本轮未完成」、成品当参考附在后面。
  const report=run.runtime.stopReport({...run.ctx,runId:'s-2'});
  assert.ok(report.startsWith(draft));
  assert.match(report,/有几步碧琪还没能亲眼核对：改完的页面还没截图打开看过/);
  assert.doesNotMatch(report,/本轮未完成|仅供参考|续跑/);
  // 如实说没做完：用碧琪自己的话，不套模板。
  const honest=tierRun(t,'stop-honest','boost','帮我做一个记账的小网页');
  honest.tool('write',{path:path.join(honest.root,'index.html')},'Successfully wrote 6 bytes');
  const words='本轮未完成：页面写好了，但这台电脑的截图工具打不开，我没能亲眼看过效果。你可以双击 index.html 先看看。';
  assert.equal(honest.runtime.finalize({lastAssistantMessage:words},honest.ctx),undefined);
  assert.ok(honest.runtime.stopReport(honest.ctx).startsWith(words));
});

test('choosing 继续 keeps classifying by the last real request',t=>{
  const run=tierRun(t,'continue-kind','boost','帮我做个 5 页左右的 PPT，给新店员讲讲秋季新品');
  run.runtime.prompt({prompt:'继续'},{...run.ctx,runId:'continue-2'});
  assert.equal(run.status().workflow.kind,'document');
});

test('every relative import of the plugin is shipped by each installer list',()=>{
  const root=path.resolve(import.meta.dirname,'..');
  const imports=new Set();
  for(const file of ['index.mjs','reasoning.mjs','work-kinds.mjs']){
    const text=fs.readFileSync(path.join(root,'services/mode-architecture',file),'utf8');
    for(const match of text.matchAll(/from '\.\/([\w.-]+\.mjs)'/g)) imports.add(match[1]);
  }
  assert.ok(imports.has('work-kinds.mjs')&&imports.has('reasoning.mjs'));
  const setup=fs.readFileSync(path.join(root,'services/mode-architecture/setup.py'),'utf8');
  const theme=fs.readFileSync(path.join(root,'installer/macos/apply-theme.sh'),'utf8');
  const themeList=theme.match(/for service_file in index\.mjs memory\.mjs[^;]+;/)[0];
  for(const name of imports){
    assert.ok(setup.includes(`"${name}"`),`setup.py ships ${name}`);
    assert.ok(themeList.includes(` ${name} `)||theme.includes(`services/mode-architecture/${name}"`),`apply-theme.sh ships ${name}`);
  }
  // Windows 包用 desktop/windows/mac-runtime 的 setup.py 覆盖仓库那份：档位用到的两个文件也要在它的清单里。
  const snapshot=path.join(root,'desktop/windows/mac-runtime/services/mode-architecture/setup.py');
  if(fs.existsSync(snapshot)){
    const text=fs.readFileSync(snapshot,'utf8');
    for(const name of ['reasoning.mjs','work-kinds.mjs']) assert.ok(text.includes(`"${name}"`),`Windows snapshot setup.py ships ${name}`);
  }
  const build=fs.readFileSync(path.join(root,'desktop/macos/build.sh'),'utf8');
  assert.match(build,/for architecture_file in [^;]*reasoning\.mjs work-kinds\.mjs/);
});

test('evidence keeps the text the model saw, not the result envelope with exit codes and timings',t=>{
  const run=tierRun(t,'envelope','boost','把成绩单整理一下算平均分');
  // OpenClaw 的 after_tool_call 给整个结果对象：details 里的 exitCode、durationMs 不是「算出来的数字」。
  run.runtime.afterTool({toolName:'exec',params:{command:'python3 make_table.py'},result:{content:[{type:'text',text:'done'}],details:{status:'completed',exitCode:0,durationMs:956,cwd:run.root}}},run.ctx);
  assert.match(run.missing().join(),/关键数字还没用程序算过/);
  run.runtime.afterTool({toolName:'exec',params:{command:'python3 calc.py'},result:{content:[{type:'text',text:'语文平均分: 81.40\n数学平均分: 81.60'}],details:{status:'completed',exitCode:0,durationMs:1200}}},run.ctx);
  assert.deepEqual(run.missing(),[]);
  const entry=run.runtime.getRun(run.ctx.sessionKey).verificationEvidence.at(-1);
  assert.equal(entry.output,'语文平均分: 81.40\n数学平均分: 81.60');
  // 图片结果只留一个标记，不存 base64。
  run.runtime.afterTool({toolName:'read',params:{path:'chart.png'},result:{content:[{type:'text',text:'Read image file [image/png]'},{type:'image',data:'iVBORw0KGgo'.repeat(400)}]}},run.ctx);
  assert.equal(run.runtime.getRun(run.ctx.sessionKey).verificationEvidence.at(-1).output,'Read image file [image/png]\n{"type":"image"}');
});

// ---- 11-02 档位升级·验证会话：隔离实测 tiers-r2 找到的四处 ----
test('runtime turns (background results, internal events, finalize revisions) never re-route the tier task',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-runtime-turns-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const runtime=new ModeArchitecture();
  const ctx={agentId:'thinking',sessionKey:'agent:thinking:runtime-turns',runId:'r1',workspaceDir:root};
  runtime.arm(ctx.sessionKey,'full');
  runtime.prompt({prompt:'帮我做一条 10 秒的竖屏短视频，介绍我们店新出的桂花拿铁，要有字幕',messages:[]},ctx);
  assert.equal(runtime.status(ctx.sessionKey).workflow.kind,'video_motion');
  for(const prompt of [
    'A background task completed. Use this result to reply to the user in your normal assistant voice.\n\nsource: image_generation\nstatus: failed',
    '<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>\nOpenClaw runtime context (internal):\n[Internal task completion event]',
    'Continue the OpenClaw runtime event.',
    'Before accepting the previous final answer, apply this revision request and produce the revised final answer.\n\n当前任务还差：最终答复缺少两个来源',
    'Pre-compaction memory flush. Store durable memories only in memory/2026-11-02.md (create memory/ if needed).',
    'Read HEARTBEAT.md if it exists (workspace context). Follow it strictly.',
  ]){
    runtime.prompt({prompt,messages:[]},ctx);
    assert.equal(runtime.receiveUserMessage({content:prompt},ctx),'');
    assert.equal(runtime.status(ctx.sessionKey).workflow.kind,'video_motion',prompt.slice(0,40));
    assert.match(runtime.getRun(ctx.sessionKey).taskPrompt,/桂花拿铁/);
  }
});

test('a turn that yields to running children is not re-driven by the watchdog',async t=>{
  const scheduled=[];
  const api={session:{workflow:{scheduleSessionTurn:async job=>{scheduled.push(job);return {id:'x'};},enqueueNextTurnInjection:async()=>({}),unscheduleSessionTurnsByTag:async()=>({removed:0})}}};
  let activity={pending:2,quietForMs:0};
  const watchdog=new UpstreamWatchdog(api,()=>'',async()=>({stdout:'{}'}),'',()=>activity);
  const key='agent:main:yield-wait';
  t.after(()=>void watchdog.cancel(key));
  const messages=[
    {role:'assistant',stopReason:'toolUse',content:[{type:'toolCall',name:'sessions_yield',arguments:{}}]},
    {role:'toolResult',toolName:'sessions_yield',content:[{type:'text',text:'{"status":"yielded","message":"Turn yielded."}'}],details:{status:'yielded'},isError:false},
  ];
  assert.equal(await watchdog.agentEnded({runId:'y1',success:true,messages},{agentId:'main',sessionKey:key}),false);
  assert.equal(scheduled.length,0);
  // 没有子任务在跑、也没有档位续跑器会叫醒它：照旧当成没写完，接着推。
  activity={pending:0,quietForMs:Infinity};
  assert.equal(await watchdog.agentEnded({runId:'y2',success:true,messages},{agentId:'main',sessionKey:key}),true);
});

test('Metre yielding to its own pinkie_session_start children is not woken by the watchdog',async t=>{
  const scheduled=[];
  const api={session:{workflow:{scheduleSessionTurn:async job=>{scheduled.push(job);return {id:'x'};},enqueueNextTurnInjection:async()=>({}),unscheduleSessionTurnsByTag:async()=>({removed:0})}}};
  const watchdog=new UpstreamWatchdog(api,()=>'',async()=>({stdout:'{}'}),'',()=>({pending:0,quietForMs:Infinity}));
  const key='agent:metre:dashboard:yield-lineage';
  const instances=globalThis[Symbol.for('pinkie.session-lineage.v1')]??=new Map();
  let running=2;
  const fake={familyRows:async()=>new Map(),runningChildren:parent=>parent===key?running:0};
  instances.set('test-yield-lineage',fake);
  t.after(()=>{instances.delete('test-yield-lineage');void watchdog.cancel(key);});
  const messages=[
    {role:'assistant',stopReason:'toolUse',content:[{type:'toolCall',name:'sessions_yield',arguments:{}}]},
    {role:'toolResult',toolName:'sessions_yield',content:[{type:'text',text:'{"status":"yielded"}'}],details:{status:'yielded'},isError:false},
  ];
  assert.equal(await watchdog.agentEnded({runId:'m1',success:true,messages},{agentId:'metre',sessionKey:key}),false);
  assert.equal(scheduled.length,0);
  running=0;
  assert.equal(await watchdog.agentEnded({runId:'m2',success:true,messages},{agentId:'metre',sessionKey:key}),true);
});

test('a retry decided for an older parent run is dropped once a newer run has answered',async t=>{
  const calls=[],removed=[];
  const runner=async()=>{calls.push('sent');return {stdout:'{"status":"started"}',stderr:''};};
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async value=>{removed.push(value);return {removed:1};}}}};
  const watchdog=new UpstreamWatchdog(api,()=>'full',runner,'/runtime/openclaw/dist/index.js',()=>({pending:0,quietForMs:20_000}));
  const key='agent:learning:stale-retry';
  t.after(()=>void watchdog.cancel(key));
  watchdog.modelStarted({sessionKey:key,runId:'yield-run'});
  watchdog.modelStarted({sessionKey:key,runId:'tier-control-run'});
  assert.equal(await watchdog.dispatchImmediate({sessionKey:key,agentId:'learning',runId:'yield-run',attempt:2,tag:'stale',kind:'integrity',message:'当前任务还差：独立起草 0/1。'}),false);
  assert.equal(calls.length,0);
  assert.deepEqual(removed,[{sessionKey:key,tag:'stale'}]);
  assert.equal(await watchdog.dispatchImmediate({sessionKey:key,agentId:'learning',runId:'tier-control-run',attempt:3,tag:'fresh',kind:'integrity'}),true);
  assert.equal(calls.length,1);
});

test('an empty end event after an accepted child result does not turn it into a failure',()=>{
  const runtime=new ModeArchitecture();
  const ctx={agentId:'project',sessionKey:'agent:project:late-empty',runId:'r'};
  runtime.arm(ctx.sessionKey,'full');
  const child=`${ctx.sessionKey}:subagent:d1`;
  runtime.spawned({childSessionKey:child,label:'独立起草'},{requesterSessionKey:ctx.sessionKey});
  runtime.ended({targetSessionKey:child,outcome:'ok',resultText:'验收清单：1. 双击能玩；2. 手机宽度不出横向滚动；3. 计分正确，倒计时结束后显示总分并能重开。'});
  runtime.ended({targetSessionKey:child,outcome:'ok',resultText:''});
  const status=runtime.status(ctx.sessionKey);
  assert.equal(status.failedChildren,0);
  assert.equal(status.completedRoles.drafter,1);
  assert.equal(status.children[0].state,'done');
  assert.equal(runtime.activityFor(ctx.sessionKey).pending,0);
});

test('a rejected reviewer does not use up the only reviewer slot, but replacements stop at twice the cap',()=>{
  const runtime=new ModeArchitecture();
  const ctx={agentId:'project',sessionKey:'agent:project:review-replace',runId:'r'};
  runtime.arm(ctx.sessionKey,'full');
  const state=runtime.getRun(ctx.sessionKey);
  state.taskPrompt='做个落地页介绍我的烘焙店';state.workKinds=['web_ui'];state.workKind='web_ui';
  state.verificationEvidence=[{name:'exec',kind:'run',params:'{"command":"look-page index.html"}',output:'saved index.preview.png',ok:true}];
  runtime.setRun(ctx.sessionKey,state);
  const spawn=(n)=>runtime.beforeTool({toolName:'sessions_spawn',toolCallId:'s'+n,runId:'r',params:{label:'看图审稿',task:'打开 index.preview.png 挑毛病'}},ctx);
  const finish=(n,text)=>{
    const child=`${ctx.sessionKey}:subagent:rv${n}`;
    const st=runtime.getRun(ctx.sessionKey);st.reservations.clear();runtime.setRun(ctx.sessionKey,st);
    runtime.spawned({childSessionKey:child,label:'看图审稿'},{requesterSessionKey:ctx.sessionKey});
    runtime.ended({targetSessionKey:child,outcome:'ok',resultText:text});
  };
  const first=spawn(1);
  if(first?.block) assert.doesNotMatch(first.blockReason,/上限/);
  finish(1,'整体还行，颜色有点问题，排版不太好看。');
  const second=spawn(2);
  assert.ok(!second?.block||!/上限/.test(second.blockReason),'a rejected review leaves room for one replacement');
  finish(2,'1. 配色有问题\n2. 字太小');
  const third=spawn(3);
  assert.equal(third?.block,true);assert.match(third.blockReason,/上限/);
});

test('a tier retry that waited for children hands the next turn to the tier continuation',async t=>{
  const calls=[];
  let activity={pending:1,quietForMs:20_000};
  const runner=async()=>{calls.push('sent');return {stdout:'{"status":"started"}',stderr:''};};
  const api={session:{workflow:{unscheduleSessionTurnsByTag:async()=>({removed:1})}}};
  const watchdog=new UpstreamWatchdog(api,()=>'full',runner,'/runtime/openclaw/dist/index.js',()=>activity);
  const key='agent:project:waited-retry';
  t.after(()=>void watchdog.cancel(key));
  assert.equal(await watchdog.dispatchImmediate({sessionKey:key,agentId:'project',runId:'yield-run',attempt:1,tag:'w',kind:'integrity',message:'当前任务还差：独立复算 0/1。'}),false);
  const rescheduled=watchdog.timers.get(key);assert.ok(rescheduled);clearTimeout(rescheduled);watchdog.timers.delete(key);
  activity={pending:0,quietForMs:20_000};
  // 子任务收齐后：带着「等过子任务」的这条不再发，档位续跑器接手。
  assert.equal(await watchdog.dispatchImmediate({sessionKey:key,agentId:'project',runId:'yield-run',attempt:1,tag:'w',kind:'integrity',waitedOnChildren:true}),false);
  assert.equal(calls.length,0);
  // 没在档位里的会话照旧发。
  const plain=new UpstreamWatchdog(api,()=>'',runner,'/runtime/openclaw/dist/index.js',()=>activity);
  t.after(()=>void plain.cancel(key));
  assert.equal(await plain.dispatchImmediate({sessionKey:key,agentId:'project',runId:'yield-run',attempt:1,tag:'w',kind:'integrity',waitedOnChildren:true}),true);
  assert.equal(calls.length,1);
});

test('a tier that is already satisfied lets the delivery gate revise text-only work without the "different approach" stop',t=>{
  // 11-02 隔离实测 K-tradeoff-full：终稿已有对比和「请先生选择」，全局门禁要求再改一版；
  // 取舍题没有工具证据，指纹不变被当成空转，以「续跑没说明换了什么做法」停掉。
  const gate={action:'revise',reason:'交付门禁要求再改',retry:{instruction:'再改',idempotencyKey:'g',maxAttempts:3}};
  const runtime=new ModeArchitecture();
  const ctx={agentId:'main',sessionKey:'agent:main:tradeoff-gate',workspaceDir:workspace(t,'tradeoff-gate')};
  runtime.arm(ctx.sessionKey,'boost');
  runtime.prompt({prompt:'MacBook Air 和 MacBook Pro 我该买哪个？主要剪视频和写代码'},{...ctx,runId:'t-0'});
  for(let index=1;index<=2;index+=1){
    const call=runtime.beforeTool({toolName:'sessions_spawn',toolCallId:`s${index}`,runId:'t-0',params:{label:'求解'}},{...ctx,runId:'t-0'});
    const child=`${ctx.sessionKey}:subagent:solver-${index}`;
    runtime.spawned({childSessionKey:child,label:call.params.label},{requesterSessionKey:ctx.sessionKey});
    runtime.afterTool({toolName:'sessions_spawn',toolCallId:`s${index}`,runId:'t-0'},{...ctx,runId:'t-0'});
    runtime.ended({targetSessionKey:child,outcome:'ok',resultText:`候选方案：选 ${index===1?'Air':'Pro'}。\n关键依据：1. 无风扇机型长时间导出 4K 会降频；2. 有风扇机型重约 1.6kg。\n验算办法：查 Apple 官网技术规格页；用同一段 10 分钟 4K 素材分别导出计时。\n尚不确定：用户预算和是否经常外出。`});
  }
  const reply=n=>`第${n}版：两种立场的差异和代价对比如下……请先生选择适合自己的方案。`;
  assert.equal(runtime.prepareRetryDecision(gate,{lastAssistantMessage:reply(1)},{...ctx,runId:'t-1'})?.action,'revise');
  assert.equal(runtime.prepareRetryDecision(gate,{lastAssistantMessage:reply(2)},{...ctx,runId:'t-2'})?.action,'revise');
  assert.equal(runtime.status(ctx.sessionKey).active,true,'a new reply is progress for text-only work');
  // 一字不差的回复仍然算空转，照旧停。
  runtime.prepareRetryDecision(gate,{lastAssistantMessage:reply(2)},{...ctx,runId:'t-3'});
  runtime.prepareRetryDecision(gate,{lastAssistantMessage:reply(2)},{...ctx,runId:'t-4'});
  assert.equal(runtime.status(ctx.sessionKey).active,false);
});

// 11-11 r7 隔离实测：上游 429 冷却 6 分钟时，档位续跑每次失败后 2–3 秒就再推一次，
// 一件事推了 80 多次、把队列推爆，还一直占着同一个被限流的号。
test('a tier continuation after a failed turn backs off and stops after repeated failures',async()=>{
  const calls=[];
  const api={session:{workflow:{
    scheduleSessionTurn:async()=>({id:'fallback'}),unscheduleSessionTurnsByTag:async()=>({removed:1}),
    enqueueNextTurnInjection:async()=>({enqueued:true}),
  }}};
  const continuation=new TierContinuation(
    api,
    ()=>({active:true,complete:false,pending:0,parentRunning:false,missing:['改完的页面还没截图打开看过']}),
    ()=>({pending:0,quietForMs:20_000}),
    async(file,args)=>{calls.push(args);return {stdout:'{"status":"started"}',stderr:''};},
    '/runtime/openclaw/dist/index.js',
  );
  const sessionKey='agent:project:tier-rate-limited';
  const delays=[];
  const original=continuation.scheduleTimer.bind(continuation);
  continuation.scheduleTimer=params=>{delays.push(params.delayMs);original(params);clearTimeout(continuation.timers.get(sessionKey));continuation.timers.delete(sessionKey);};
  const failed={failed:true,reason:'⚠️ API rate limit reached. Please try again later.'};
  // A normal (successful) turn keeps the quick wake-up.
  assert.equal(await continuation.schedule(sessionKey,'project'),true);
  assert.equal(delays.at(-1),1_000);
  // Failed turns wait, longer each time.
  assert.equal(await continuation.schedule(sessionKey,'project',failed),true);
  const first=delays.at(-1);
  assert.ok(first>=30_000,`first failed-turn wait ${first}`);
  assert.equal(await continuation.schedule(sessionKey,'project',failed),true);
  assert.ok(delays.at(-1)>first);
  // The provider's own reset time wins when it is longer.
  assert.equal(await continuation.schedule(sessionKey,'project',{failed:true,reason:'429 {"error":{"code":"model_cooldown","reset_seconds":362}}'}),true);
  assert.ok(delays.at(-1)>=362_000);
  for(let i=0;i<10&&await continuation.schedule(sessionKey,'project',failed);i++);
  // It gives up instead of looping forever on a dead upstream.
  assert.equal(await continuation.schedule(sessionKey,'project',failed),false);
  assert.ok(continuation.failedTurns.get(sessionKey)>6);
  // One successful turn resets the count.
  assert.equal(await continuation.schedule(sessionKey,'project'),true);
  assert.equal(continuation.failedTurns.has(sessionKey),false);
  assert.equal(calls.length,0);
});

test('global integrity gate accepts pinkie_model_capability mutations in normal and unrestricted modes',()=>{
  for(const [agentId,sessionKey] of [['main','agent:main:vision-toggle'],['project','agent:project:vision-toggle'],['unrestricted','agent:unrestricted:vision-toggle'],['metre','agent:metre:vision-toggle']]){
    const guard=new CompletionIntegrityGuard();
    const ctx={agentId,sessionKey,runId:`run-${agentId}`};
    guard.begin({prompt:'把 deepseek-chat 改成能看图片'},ctx);
    guard.beforeTool({toolName:'pinkie_model_capability',toolCallId:'cap-1',params:{model:'deepseek/deepseek-chat',vision:true}},ctx);
    guard.afterTool({toolName:'pinkie_model_capability',toolCallId:'cap-1',params:{model:'deepseek/deepseek-chat',vision:true},result:{details:{ok:true,model:'deepseek/deepseek-chat',vision:true,input:['text','image']}}},ctx);
    const verdict=guard.finalize({lastAssistantMessage:'已经把 deepseek/deepseek-chat 修改好了：已打开，如果上游其实不支持，发图时会报错，可以再关掉。'},ctx);
    assert.equal(verdict,undefined,`${agentId} should accept confirmed pinkie_model_capability mutation`);
  }
});

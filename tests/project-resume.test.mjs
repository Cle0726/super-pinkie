import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ModeArchitecture, CompactionHandoffStore, UpstreamWatchdog, WatchdogJobStore, sessionCheckpointRelative} from '../services/mode-architecture/index.mjs';
import {createSessionAccess, scopeUpgradeFallbackRunner} from '../services/mode-architecture/session-titles.mjs';
import {watchdogResumeText} from '../services/mode-architecture/watchdog-runtime.mjs';

const local = {mode:'local', bind:'loopback', auth:{mode:'token'}};
const task = {agentId:'project', sessionKey:'agent:project:one', deliver:false,
  message:'[pinkie-watchdog] continue', idempotencyKey:'pinkie-watchdog-abc-1'};
function setup({gateway=local, env={}, sdk=true, fail=false}={}) {
  const calls = [], cli = 'test-cli.mjs', api = {config:{gateway}};
  const runProcess = async () => { calls.push('child'); return {stdout:'{}'}; };
  const loadSdk = () => sdk ? {callGatewayFromCli:async (...args) => {
    calls.push(args);
    if (fail) throw new Error('timeout');
    return {status:'started',runId:'new'};
  }} : null;
  const access = createSessionAccess(api, {cli, runProcess, loadSdk, env});
  const run = scopeUpgradeFallbackRunner(api, {cli, runProcess, access, env});
  const send = (overrides={}, ...extra) => run(process.execPath, [cli,'gateway','call','chat.send',
    '--params',JSON.stringify({...task,...overrides}),'--json','--timeout','30000',...extra], {});
  return {calls, send};
}

test('project watchdog reuses local SDK once; original payload, timeout and authentication', async () => {
  const {calls,send} = setup();
  assert.equal(JSON.parse((await send()).stdout).status,'started');
  assert.deepEqual(calls,[['chat.send',{json:true,timeout:'30000'},task,undefined]]);
});
test('ambiguous local result is not retried through another transport', async () => {
  const {calls,send} = setup({fail:true});
  await assert.rejects(send(), /timeout/);
  assert.equal(calls.length,1);
});
test('remote, unknown, overridden, missing SDK and unrelated calls retain the CLI route', async () => {
  for (const options of [{gateway:{mode:'remote'}}, {gateway:{}}, {gateway:{...local,bind:'lan'}},
    {env:{OPENCLAW_GATEWAY_URL:'wss://example.test'}}, {sdk:false}]) {
    const {calls,send} = setup(options);
    await send();
    assert.deepEqual(calls,['child']);
  }
  const {calls,send} = setup();
  for (const arg of [{idempotencyKey:'other'}, {deliver:true}, {sessionKey:'agent:main:one'}, {agentId:'main'}]) await send(arg);
  await send({},'--url','wss://example.test');
  assert.deepEqual(calls, Array(5).fill('child'));
});
test('only project recovery carries the cross-command rule in all transient recovery branches', () => {
  for (const params of [{}, {incompleteToolTurn:true}, {stalledMs:86400000}]) {
    const text = watchdogResumeText({...params,sessionKey:'agent:project:one'});
    assert.match(text,/进程.*产物.*重跑/);
    assert.match(text,/验证/);
    assert.equal(watchdogResumeText({...params,sessionKey:'agent:main:one'}),watchdogResumeText(params));
  }
});

function compaction(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'project-resume-'));
  t.after(() => fs.rmSync(root,{force:true,recursive:true}));
  const ctx = {sessionKey:'agent:project:long',agentId:'project',workspaceDir:root};
  const store = new CompactionHandoffStore(path.join(root,'.handoffs'));
  const runtime = new ModeArchitecture(null,null,store);
  return {store,runtime,ctx};
}

test('long handoff is complete JSON: goal, next step, running job and last write all survive', t => {
  const {runtime,ctx,store} = compaction(t);
  const checkpoint = path.join(ctx.workspaceDir,sessionCheckpointRelative(ctx.sessionKey));
  fs.mkdirSync(path.dirname(checkpoint),{recursive:true});
  fs.writeFileSync(checkpoint,'阶段一：'+ '内容"\n'.repeat(4300)+'下一步：手机验收');
  const tools = Array.from({length:14},()=>({name:'read',output:'data'.repeat(370)}));
  tools.push({name:'exec',params:{command:'do-not-serialize'},output:'Command still running (session build7, pid 55)'});
  tools.push({name:'write',output:'done',effects:[{path:'build/result.html',changed:true,exists:true}]});
  runtime.setCompactionEvidenceProvider(()=>({tools}));
  runtime.rememberUserPrompt(ctx.sessionKey,'完成作品'+ '要求'.repeat(5400)+'不要发布');
  runtime.beforeCompaction({},ctx);
  runtime.afterCompaction({},ctx);
  const text = runtime.compactionResumeContext(ctx.sessionKey);
  const json = text.slice(text.indexOf('{'),text.indexOf('续工规则：')).trim();
  assert.ok(json.length<=32000);
  const handoff = JSON.parse(json);
  assert.match(handoff.用户当前目标,/完成作品.*不要发布/s);
  assert.match(handoff.工作检查点,/下一步：手机验收/);
  assert.match(json,/build7/);
  assert.equal(handoff.最近工具证据.at(-1).effects[0].path,'build/result.html');
  assert.doesNotMatch(text,/do-not-serialize/);
  assert.equal(store.read(ctx.sessionKey).tools[0].output.length,1480);
  assert.equal(runtime.compactionResumeContext(ctx.sessionKey),'');
});

test('compaction flags pending, uncertain and failed commands without interpreting generic success', t => {
  const {runtime,ctx} = compaction(t);
  const names = ['exec','exec_command','functions.exec_command','shell','shell_run','bash','powershell','cmd',
    'pwsh','sh','zsh','terminal','code_mode','process','run_tests','code_check'];
  runtime.setCompactionEvidenceProvider(()=>({tools:names.map((name,i)=>({name,failed:i%3===2,
    output:['Command still running (session build7, pid 55)','timeout','exit 1'][i%3]}))}));
  runtime.beforeCompaction({},ctx);
  runtime.afterCompaction({},ctx);
  const rows = runtime.handoffStore.claimForPrompt(ctx.sessionKey).tools;
  for (const [i,row] of rows.entries()) {
    assert.equal(row.name,names[i]);
    assert.match(row.续工,[/原进程/,/核对/,/错误/][i%3]);
  }
});

test('repeat compaction of the same interrupted task cannot reset the two-attempt bound', t => {
  const {runtime,ctx} = compaction(t);
  const task = '打包后检查构建产物';
  runtime.rememberUserPrompt(ctx.sessionKey,task);
  const fail = () => {
    runtime.beforeCompaction({},ctx);
    runtime.afterCompaction({},ctx);
    return runtime.requestCompactionResume({error:'Auto-compaction could not recover this turn.'},ctx);
  };
  assert.equal(fail().attempt,1);
  assert.ok(runtime.compactionResumeContext(ctx.sessionKey));
  assert.equal(fail().attempt,2);
  assert.ok(runtime.compactionResumeContext(ctx.sessionKey));
  assert.equal(fail(),null);
  runtime.acknowledgeCompaction(ctx.sessionKey);
  runtime.rememberUserPrompt(ctx.sessionKey,'新任务');
  assert.equal(fail().attempt,1);
});

test('interrupted compaction resumes through the project watchdog, without discarding earlier effects', async t => {
  const {ctx,runtime,store} = compaction(t);
  const injections = [], queued = [], sent = [];
  const workflow = {
    async enqueueNextTurnInjection(item) { injections.push(item); },
    async unscheduleSessionTurnsByTag() {},
  };
  const cli = 'mock-gateway.mjs';
  const api = {config:{gateway:local},session:{workflow}};
  const access = createSessionAccess(api,{env:{},loadSdk:() => ({
    async callGatewayFromCli(method, options, request) {
      sent.push({method,request});
      return {status:'started'};
    },
  })});
  const runner = scopeUpgradeFallbackRunner(api,{cli,access,env:{},runProcess:() => assert.fail('unexpected CLI')});
  const jobs = new WatchdogJobStore(path.join(ctx.workspaceDir,'.watchdog'));
  const watchdog = new UpstreamWatchdog(api,()=>'',runner,cli,()=>({}),jobs);
  watchdog.scheduleImmediate = item => queued.push(item);
  runtime.rememberUserPrompt(ctx.sessionKey,'完成报告并检查，不再上传');
  runtime.setCompactionEvidenceProvider(()=>({tools:[{name:'write',output:'已保存 report.md'}]}));
  runtime.beforeCompaction({},ctx);
  runtime.afterCompaction({},ctx);
  const resume = runtime.requestCompactionResume({error:'Auto-compaction could not recover this turn.'},ctx);
  assert.equal(await watchdog.scheduleCompactionResume({...resume,runId:'abc'}),true);
  assert.equal(injections.length,1);
  assert.equal(queued.length,1);
  await watchdog.dispatchImmediateNow(queued[0]);
  assert.equal(sent.length,1);
  assert.equal(sent[0].method,'chat.send');
  assert.equal(sent[0].request.deliver,false);
  assert.match(sent[0].request.message,/压缩续工恢复/);
  assert.match(runtime.compactionResumeContext(ctx.sessionKey),/已保存 report.md/);
  runtime.setCompactionEvidenceProvider(()=>({tools:[]}));
  runtime.beforeCompaction({},ctx);
  runtime.afterCompaction({},ctx);
  assert.match(runtime.compactionResumeContext(ctx.sessionKey),/已保存 report.md/);
  assert.equal(runtime.compactionResumeContext(ctx.sessionKey),'');
  runtime.rememberUserPrompt(ctx.sessionKey,'另一件事');
  runtime.beforeCompaction({},ctx);
  runtime.afterCompaction({},ctx);
  assert.doesNotMatch(runtime.compactionResumeContext(ctx.sessionKey),/report.md/);
  assert.equal(store.read(ctx.sessionKey).recoveryAttempts,0);
});

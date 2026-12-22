import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {plan,sampleTimes} from '../tools/pinkie-toolbox/video-studio.mjs';
import {classifyWorkKind,evidenceGaps,evidenceSignals,clipToolOutput} from '../services/mode-architecture/work-kinds.mjs';
import {workCardBlock} from '../services/mode-architecture/work-cards.mjs';
import {auditDeliberation,captureVerificationEvidence,tierRetryInstruction} from '../services/mode-architecture/deliberation-audit.mjs';
import {ModeArchitecture} from '../services/mode-architecture/index.mjs';

test('真实提示钩子：四模式把一句成片需求变成可执行步骤；技术咨询、播放器、网页动效不出片', t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-routing-'));
  const previous=process.env.PINKIE_STATE_ROOT;
  process.env.PINKIE_STATE_ROOT=root;
  t.after(()=>{
    if(previous===undefined) delete process.env.PINKIE_STATE_ROOT;
    else process.env.PINKIE_STATE_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  });
  const runtime = new ModeArchitecture();
  const prompt = '写代码做30秒数据视频，加3D产品主镜、数学公式、配音和字幕';
  for (const agentId of ['main','project','thinking','learning']) {
    const workspaceDir=path.join(root,agentId);
    const dir=path.join(workspaceDir,'playbooks');
    fs.mkdirSync(dir,{recursive:true});
    for(const name of ['toolbox.mjs','video-studio.mjs']) fs.writeFileSync(path.join(dir,name),'');
    const ctx={agentId,sessionKey:'agent:'+agentId+':dashboard:video',workspaceDir};
    const result=runtime.prompt({prompt,messages:[]},ctx);
    const instructions = result.appendSystemContext || '';
    assert.ok(instructions.includes(path.join(dir,'video-studio.mjs')), agentId);
    for (const keyword of ['Remotion','D3','Blender','Three.js','Manim','faster-whisper','MIDI','qc','read','timeline.json'])
      assert.ok(instructions.includes(keyword),agentId+': '+keyword);
    assert.doesNotMatch(instructions,/hyperframes：视频 \/ 动画的总入口/);
  }
  for (const q of ['帮我写一个视频播放器','给网页加个动画','用代码做一个网页3D动画','什么是 Remotion？']) {
    assert.notEqual(classifyWorkKind(q,{mode:'project'}).kind,'video_motion',q);
  }
  for (const q of ['用 Blender 做产品旋转展示','用代码做个三维科普动画','用 Manim 讲傅里叶变换'])
    assert.equal(classifyWorkKind(q,{mode:'project'}).kind,'video_motion',q);
  assert.doesNotMatch(workCardBlock(['video_motion'],'把视频剪掉3秒'),/三栏分镜|Remotion/);
  assert.equal(workCardBlock(['video_motion'],'只做配音'),'');
});

test('分镜按实测音长向上取整；卡点无累计舍入误差，切点前后都取样',()=>{
  const t=plan({fps:24,bpm:109,shots:[{voice:'media\\intro.wav',seconds:88},{seconds:4}]},file=>{
    assert.equal(file,'media/intro.wav');
    return 1.01;
  });
  assert.equal(t.shots[1].from,25);
  assert.equal(t.frames,121);
  assert.equal(t.beats[9],Math.round(9*60*24/109));
  const times=sampleTimes(t.frames/24,t);
  assert.ok(times.includes(1) && times.includes(1.08333));
  for (const name of ['http://host/file','../outside.wav','C:\\outside.wav','/tmp/pic.png','\\\\host\\folder'])
    assert.throws(()=>plan({shots:[{seconds:1,image:name}]}),/工程内/);
  assert.throws(()=>plan({fps:0,shots:[]}));
});

test('安装副本能独立建工程并导出时间轴、A/B 入口、字幕和本地素材；重跑保留前版', t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'video-studio-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const app=path.resolve('personas/project/playbooks/video-studio.mjs');
  const run=(...args)=>spawnSync(process.execPath,[app,...args],{cwd:root,encoding:'utf-8'});
  const init=run('init','项目 A');
  assert.equal(init.status,0,init.stderr);
  assert.notEqual(run('init','项目 A').status,0);
  const input=path.join(root,'项目 A','shots.json');
  fs.writeFileSync(path.join(root,'项目 A','01.png'),'fixture');
  fs.writeFileSync(input,JSON.stringify({shots:[{seconds:2,caption:'这一镜',image:'01.png'}]}));
  const result=run('plan',input);
  assert.equal(result.status,0,result.stderr);
  const {out}=JSON.parse(result.stdout);
  assert.notEqual(JSON.parse(run('plan',input).stdout).out,out);
  assert.match(fs.readFileSync(path.join(out,'captions.srt'),'utf8'),/00:00:02,000\n这一镜/);
  assert.match(fs.readFileSync(path.join(out,'index.jsx'),'utf8'),/staticFile\(shot.image\)/);
  assert.equal(fs.readFileSync(path.join(out,'public','01.png'),'utf8'),'fixture');
  assert.ok(fs.existsSync(path.join(root,'项目 A','model.py')));
});

test('质检必须查看对应的两张拼图；只看别的图、检查依赖或渲染后未重验不通过',()=>{
  const sheets=['F:\\项目 A\\review-a23\\A.png','F:\\项目 A\\review-a23\\B.png'];
  const output=clipToolOutput(JSON.stringify({tool:'pinkie-video-qc',sheets,seconds:7,reports:['x'.repeat(4000)]},null,2));
  const qc={name:'exec',params:{command:'node "D:/my kit/video-studio.mjs" qc A.mp4 B.mp4'},output,ok:true,sequence:1};
  const read=(file,sequence)=>({name:'read',params:{path:file},output:'Read image file [image/png]',ok:true,sequence});
  const missing=entries=>evidenceGaps(['video_motion'],'boost',entries).map(g=>g.id);
  assert.ok(!evidenceSignals({...qc,ok:false}).includes('frames_extracted'));
  assert.ok(!evidenceSignals({...qc,params:{command:'node video-studio.mjs check'}}).includes('frames_extracted'));
  const one=[qc,read(sheets[0],2),read('other/B.png',3)];
  assert.deepEqual(missing(one),['video_frames']);
  const both=[...one,read(sheets[1].replaceAll('\\','/'),4)];
  assert.deepEqual(missing(both),[]);
  assert.ok(missing([...both,{...qc,sequence:5}]).includes('video_frames'));
});

test('离线回放：从用户一句话到交付核对，只提醒补读本轮缺少的 B 版，不要求重新渲染',()=>{
  const taskPrompt='帮我做个3D科普动画，比较两版';
  const {kinds}=classifyWorkKind(taskPrompt,{mode:'project'});
  assert.equal(kinds[0],'video_motion');
  const state={mode:'project',tier:'boost',taskPrompt,workKinds:kinds,progressDigests:[],verificationEvidence:[]};
  const sheets=['A','B'].map(name=>`F:\\项目 A\\review-abc123\\${name}.png`);
  const record=(toolName,params,text)=>captureVerificationEvidence(state,{
    toolName,params,result:{content:[{type:'text',text}],details:{status:'completed',exitCode:0}},
  });
  const read=file=>record('read',{path:file},'Read image file [image/png]');
  const report={tool:'pinkie-video-qc',sheets,seconds:7,reports:['x'.repeat(4000)]};
  record('exec',{command:'node "D:/tool kit/video-studio.mjs" qc A.mp4 B.mp4'},JSON.stringify(report,null,2));
  read(sheets[0]);
  read(sheets[1].replace('abc123','previous'));
  const audit=auditDeliberation(state);
  assert.equal(audit.complete,false);
  const hint=tierRetryInstruction(audit.missing,'evidence');
  assert.match(hint,/read.*B\.png/);
  assert.doesNotMatch(hint,/A\.png|还没抽帧/);
  record('exec',{command:'look-video other.mp4 9'},'时长：10.0 秒\n预览图（9 帧）：other.preview.png');
  read('other.preview.png');
  assert.equal(auditDeliberation(state).complete,false);
  read(sheets[1]);
  assert.deepEqual(auditDeliberation(state).missing,[]);
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {plan,sampleTimes} from '../tools/pinkie-toolbox/video-studio.mjs';
import {classifyWorkKind,evidenceGaps,evidenceSignals,clipToolOutput,workStages} from '../services/mode-architecture/work-kinds.mjs';
import {workCardBlock} from '../services/mode-architecture/work-cards.mjs';
import {routeSkills} from '../services/mode-architecture/skill-routes.mjs';
import {auditDeliberation,captureVerificationEvidence,tierRetryInstruction} from '../services/mode-architecture/deliberation-audit.mjs';
import {ModeArchitecture} from '../services/mode-architecture/index.mjs';
import {createAskUserTool,parseAskToolResult} from '../services/mode-architecture/ask.mjs';

test('创作起步：模糊需求先给可点选的问题，选择后接回原任务；直接做完不等确认',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'creative-brief-'));
  const previous=process.env.PINKIE_STATE_ROOT;
  process.env.PINKIE_STATE_ROOT=root;
  t.after(()=>{
    if(previous===undefined) delete process.env.PINKIE_STATE_ROOT;
    else process.env.PINKIE_STATE_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  });
  const runtime=new ModeArchitecture();
  for(const agentId of ['main','thinking','learning','project','metre']){
    const workspaceDir=path.join(root,agentId);
    fs.mkdirSync(path.join(workspaceDir,'playbooks'),{recursive:true});
    const ctx={agentId,sessionKey:'agent:'+agentId+':dashboard:brief',workspaceDir};
    const turn=(prompt,key=ctx.sessionKey)=>runtime.prompt({prompt,messages:[]},{...ctx,sessionKey:key});
    const first=turn('帮我做个香水广告视频');
    const hint=first.appendContext || '';
    assert.match(hint,/创作起步.*ask_user/,agentId);
    assert.doesNotMatch(first.appendSystemContext,/视频工具入口|这件活：代码视频/);
    const params=JSON.parse(hint.match(/可用：(\{.*\})。等用户/)[1]);
    const result=await createAskUserTool().execute('q1',params);
    const record=parseAskToolResult(result.content[0].text);
    assert.equal(record.options.length,3);
    const answer=(agentId==='metre'?'【回答提问】':'【回答碧琪的提问】')+record.question+'\n我的选择：'+record.options[1].label;
    assert.doesNotMatch(turn(answer,ctx.sessionKey+'-other').appendContext || '',/创作方向已确认/);
    const resume=turn(answer);
    assert.match(resume.appendContext,/创作方向已确认/);
    if(agentId!=='metre') assert.match(resume.appendSystemContext,/三栏分镜/);
    assert.match(turn('做个广告视频，直接做完').appendContext,/创作授权/);
    assert.match(turn('继续').appendContext,/创作授权/);
    const ask=question=>runtime.beforeTool({toolName:'ask_user',params:{question}},ctx);
    assert.equal(ask('运镜风格用哪种？')?.block,true);
    assert.equal(ask('授权付费购买这段配乐吗？')?.block,undefined);
    assert.doesNotMatch(turn('把这段视频剪掉开头两秒').appendContext || '',/创作起步|创作授权/);
    assert.equal(ask('运镜风格用哪种？')?.block,undefined);
    assert.match(turn('帮我做张海报').appendContext,/创作起步/);
    assert.match(turn('直接做完').appendContext,/创作授权/);
    assert.match(turn('写个短剧').appendContext,/创作起步.*开场/);
    assert.doesNotMatch(turn('做一条15秒的竖屏新品宣传视频，电影感，慢推特写后切全景').appendContext || '',/创作起步|创作授权/);
  }
});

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

test('只问技术、只写脚本或做播放器：不启动制片；真要视频或混合交付仍按视频验收',()=>{
  for(const mode of ['chat','project','learning','thinking']) {
    for(const prompt of ['用代码做视频都有哪些技术框架？','说说如何用代码做视频','怎么用 Remotion 做视频？不要直接做',
      '帮我写个短视频文案','视频脚本写一下，不要渲染','写一段短视频脚本','帮我写一个视频上传功能','修复视频播放器全屏黑屏的问题',
      '帮我做一个视频会议网页','为视频做一个封面，不需要出视频']) {
      const {kinds}=classifyWorkKind(prompt,{mode});
      assert.ok(!kinds.includes('video_motion'),mode+' '+prompt);
      assert.doesNotMatch(workCardBlock(kinds,prompt,{mode}),/video-studio/);
    }
    for(const prompt of ['用代码做一条15秒的产品短视频，加配音和逐字字幕','让 Blender 做个转台',
      '先写短视频文案，再做成视频','帮我展示视频播放器的功能，生成一条产品演示视频','帮我做个开业物料：海报、朋友圈文案、一条短视频']) {
      const {kinds}=classifyWorkKind(prompt,{mode});
      assert.ok(kinds.includes('video_motion'),mode+' '+prompt);
    }
  }
  assert.equal(classifyWorkKind('写一段短视频脚本').kind,'writing');
  assert.equal(classifyWorkKind('帮我写一个视频上传功能').kind,'code');
  assert.equal(classifyWorkKind('为视频做一个封面，不需要出视频').kind,'image_print');
});

test('剪短、竖屏、压缩和转码不要求重拍；有新创作需求时保留分镜和对比',()=>{
  for (const q of ['把上个视频改成竖屏','把这个 mp4 剪短 5 秒','把原视频压缩到 10 MB','转成MP4','剪视频，删掉前两秒']) {
    const {kinds}=classifyWorkKind(q);
    const card=workCardBlock(kinds,q);
    assert.match(card,/FFmpeg/,q);
    assert.doesNotMatch(card,/三栏分镜|Remotion|A\/B|两种构图/,q);
    assert.ok(!routeSkills(kinds,q).some(r=>r.skill==='hyperframes'),q);
  }
  for (const q of ['做一条三维产品宣传片，最后压缩到10MB','做个竖屏短视频，先看两个方案']) {
    assert.match(workCardBlock(classifyWorkKind(q).kinds,q),/三栏分镜/,q);
  }
});

test('只提取音轨不出片；验收要核对导出的音频，输入视频、其他音频或旧结果不能代替',()=>{
  const prompt='只提取这段视频的音轨';
  const {kinds}=classifyWorkKind(prompt);
  assert.deepEqual(kinds,['audio']);
  const card=workCardBlock(kinds,prompt);
  assert.match(card,/FFmpeg.*ffprobe/s);
  assert.doesNotMatch(card,/抽帧|video-studio|分镜|Remotion/);
  for(const q of ['给成片配音并渲染视频','先提取音轨，再做成带字幕的视频','把录音配到视频里']) {
    assert.equal(classifyWorkKind(q).kind,'video_motion',q);
  }
  const record=(command,sequence,output='ok')=>({name:'exec',params:{command},output,ok:true,sequence});
  const deliver=seq=>record('ffmpeg -i raw.mp4 -vn -map 0:a:0 track.wav',seq);
  const probe=(file,seq)=>record('ffprobe -show_streams -show_format -of json '+file,seq,'{"streams":[{"codec_type":"audio"}],"format":{"duration":"4.2"}}');
  const audit=entries=>evidenceGaps(kinds,'boost',entries).map(g=>g.id);
  const rows=[deliver(1),probe('raw.mp4',2),probe('other.wav',3)];
  assert.deepEqual(audit(rows),['audio_probe']);
  rows.push(probe('track.wav',4));
  assert.deepEqual(audit(rows),[]);
  rows.push(deliver(5));
  assert.deepEqual(audit(rows),['audio_probe']);
  assert.deepEqual(workStages(kinds,rows).map(s=>s.used),[true,false]);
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
  const spec=JSON.parse(fs.readFileSync(input));
  assert.throws(()=>plan(spec),/脚本/);
  spec.script='封印揭开后，瓶盖在重拍离开，尾拍合拢。';
  const t1=plan(spec);
  fs.writeFileSync(input,JSON.stringify(spec));
  const proof=JSON.parse(run('plan',input).stdout);
  assert.match(proof.next,/只能做 proof/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(proof.out,'timeline.json'))).referenceOnly,true);
  assert.deepEqual(t1.shots.map(s=>[s.from,s.hit,s.frames]),[[0,30,60],[60,45,90],[150,45,90]]);
  const times=sampleTimes(8,t1);
  assert.ok(times.includes(3.5) && times.includes(6.5));
  assert.throws(()=>plan({...spec,shots:[{...spec.shots[0],image:'still.png'}]}),/静帧/);
  assert.throws(()=>plan({...spec,shots:[{...spec.shots[0],voice:'line.wav'}]},()=>2.1),/截断旁白/);
  assert.throws(()=>plan({...spec,shots:[{...spec.shots[0],hitBeat:4}]}),/动作落点/);
  const performed=plan({...spec,shots:[spec.shots[0]],beatTimes:[0,.51,1.125,1.6,2.05]});
  assert.equal(performed.shots[0].hit,34);
  assert.equal(performed.frames,62);
  assert.throws(()=>plan({...spec,beatTimes:[0,2,1]}),/严格递增/);
  const source=fs.readFileSync(path.join(path.dirname(app),'video-composition.jsx'),'utf8');
  assert.doesNotMatch(source,/<svg|<ellipse|<circle|shot\.title/);
  assert.match(source,/staticFile\('plates\/'/);
  assert.match(source,/shot\.from\+f/);
  assert.match(source,/s\.from\+s\.hit/);
  assert.match(source,/OffthreadVideo/);
  const py=spawnSync(process.platform==='win32'?'python':'python3',['-B','-c',[
    'import runpy,json,sys',
    'pose=runpy.run_path(sys.argv[1])["pose"]',
    'shots=json.load(sys.stdin)["shots"]',
    'for s in shots:',
    '  first,hit,last=[pose(s,f,"A") for f in [0,s["hit"],s["frames"]-1]]',
    '  assert first["location"] != last["location"] and first["location"] != pose(s,0,"B")["location"]',
    '  assert first["rim"] < hit["rim"] > last["rim"]',
    '  assert hit["accent"] == 1',
    'assert pose(shots[1],45,"A")["lift"] == pose(shots[2],0,"A")["lift"] == 1',
    'assert pose(shots[2],45,"A")["lift"] == 0',
  ].join('\n'),path.join(root,'项目 A','model.py')],{input:JSON.stringify(t1),encoding:'utf8',env:{...process.env,PYTHONUTF8:'1'}});
  assert.equal(py.status,0,py.stderr);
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

test('样片验收不能顶替新母带：Remotion 和 FFmpeg 重渲后，进度和交付核对同时重置',()=>{
  const kinds=['video_motion'];
  const exec=(command,sequence,output='done')=>({name:'exec',params:{command},output,ok:true,sequence});
  const review=(id,seq,target='final.mp4')=>{
    const file='F:/视频 项目/review-'+id+'/A.png';
    return [
      exec('node video-studio.mjs qc "'+target+'"',seq,JSON.stringify({tool:'pinkie-video-qc',sheets:[file],seconds:5})),
      {name:'read',params:{path:file},output:'Read image file [image/png]',ok:true,sequence:seq+1},
    ];
  };
  const previous=[exec('ffmpeg -i raw.mov final.mp4',1),...review('old',2)];
  const state=rows=>workStages(kinds,rows).map(stage=>stage.used);
  const gaps=rows=>evidenceGaps(kinds,'boost',rows).map(gap=>gap.id);
  assert.deepEqual(state(previous),[true,true,true]);
  for(const [command,target] of [
    ['npx --no-install remotion render "实际路径/index.jsx" A draft-A.mp4 --public-dir="实际路径/public" --scale=0.5','draft-A.mp4'],
    ['npx remotion render index.jsx B "F:/视频 项目/最终版.mp4" --concurrency=2','F:/视频 项目/最终版.mp4'],
    ['ffmpeg -i raw.mov -an preview.mp4','preview.mp4'],
    ['ffmpeg -i raw.mov -vf fps=30 final.mp4','final.mp4'],
    ['ffmpeg -i "raw movie.mov" -an "F:/视频 项目/母带.mp4"','F:/视频 项目/母带.mp4'],
  ]) {
    const redone=[...previous,exec(command,4)];
    assert.deepEqual(gaps(redone),['video_probe','video_frames'],command);
    assert.deepEqual(state(redone),[true,false,false],command);
    assert.deepEqual(gaps([...redone,...review('other',5,'wrong.mp4')]),['video_probe','video_frames']);
    const checked=[...redone,...review('new',5,target)];
    assert.deepEqual(gaps(checked),[]);
    assert.deepEqual(state(checked),[true,true,true]);
  }
  for(const command of ['npx remotion compositions index.jsx','npx remotion render --help',
    'echo "npx remotion render index.jsx A a.mp4"', 'ffprobe -v quiet final.mp4']) {
    assert.deepEqual(gaps([...previous,exec(command,4)]),[],command);
  }
});

test('真实工具事件去重不能吞掉同一命令重渲，旧样片的 qc 不能替代母带',()=>{
  const state={mode:'project',tier:'boost',taskPrompt:'做一个品牌视频',workKinds:['video_motion'],progressDigests:[],verificationEvidence:[]};
  const note=(toolName,params,result)=>captureVerificationEvidence(state,{toolName,params,result});
  const render=()=>note('exec',{command:'npx --no-install remotion render index.jsx A master.mp4'},'done');
  function qc(name,id) {
    const file='F:/cut/review-'+id+'/A.png';
    note('exec',{command:'node video-studio.mjs qc '+name},JSON.stringify({tool:'pinkie-video-qc',sheets:[file],seconds:7}));
    note('read',{path:file},'Read image file [image/png]');
  }
  render();
  qc('draft.mp4','draft');
  assert.equal(auditDeliberation(state).complete,false);
  qc('master.mp4','v1');
  assert.equal(auditDeliberation(state).complete,true);
  assert.ok(render());
  assert.equal(auditDeliberation(state).complete,false);
  qc('master.mp4','v2');
  assert.equal(auditDeliberation(state).complete,true);
});

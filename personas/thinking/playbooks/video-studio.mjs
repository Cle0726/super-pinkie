#!/usr/bin/env node
// Cross-platform, local-only production helper. No shell, downloads or external media URLs.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {CAPABILITIES, which} from './toolbox.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const requireHere = createRequire(path.join(process.cwd(),'package.json'));
const json = value => JSON.stringify(value,null,2)+'\n';
const write = (file,data) => fs.writeFileSync(file,data,{flag:'wx'});
function read(file) {
  const full = path.resolve(file);
  const stat = fs.statSync(full);
  if (!stat.isFile() || stat.size > 2e6) throw Error('需要不超过 2 MB 的 JSON 文件');
  return JSON.parse(fs.readFileSync(full,'utf8').replace(/^\uFEFF/,''));
}
function run(exe,args,input) {
  const r = spawnSync(exe,args,{windowsHide:true,input,timeout:600000,maxBuffer:16*1024*1024});
  if (r.status !== 0) throw Error(r.error?.message || r.stderr.toString().slice(-600) || '命令失败：'+exe);
  return r;
}
function tools() {
  const ffmpeg = which('ffmpeg'), ffprobe = which('ffprobe');
  if (ffmpeg && ffprobe) return {ffmpeg,ffprobe};
  const kit = CAPABILITIES.video.check();
  if (!kit.ok) throw Error(kit.note+'；先运行 node "'+path.join(here,'toolbox.mjs')+'" ensure video');
  return {ffmpeg:kit.path,ffprobe:kit.ffprobe};
}
function check() {
  const modules = {};
  for (const name of ['remotion','@remotion/cli','react','three','@remotion/three','d3','@tonejs/midi','gsap']) {
    try { modules[name] = requireHere.resolve(name); } catch { modules[name] = null; }
  }
  const python = process.env.PINKIE_AGENT_PYTHON || which('python3') || which('python');
  const pythonModules = {};
  if (python) {
    try {
      const args = ['-I','-c','import importlib.util as u,json;print(json.dumps({n:bool(u.find_spec(n)) for n in "manim mido edge_tts faster_whisper".split()}))'];
      Object.assign(pythonModules, JSON.parse(run(python,args).stdout));
    } catch { pythonModules.error='Python 探测失败'; }
  }
  const blender = which('blender') || ['/Applications/Blender.app/Contents/MacOS/Blender',
    path.join(process.env.ProgramFiles || 'C:/Program Files','Blender Foundation','Blender 4.5','blender.exe')].find(f=>fs.existsSync(f));
  const result = {modules,python,pythonModules,blender:blender || null,fluidsynth:which('fluidsynth') || null,
    diskFreeGB:Math.floor(fs.statfsSync('.').bavail*fs.statfsSync('.').bsize/1e9)};
  try {
    Object.assign(result,tools());
    // An encoder listed by ffmpeg may still be unusable on this machine.
    result.encoder = 'libx264';
    try {
      run(result.ffmpeg,['-v','error','-f','lavfi','-i','color=s=320x240','-frames:v','1','-c:v','h264_nvenc','-f','null','-']);
      result.encoder = 'h264_nvenc';
    } catch {}
  } catch (error) { result.missing = error.message; }
  return result;
}
function probe(ffprobe, file) {
  if (!fs.statSync(file).isFile()) throw Error('仅接受本地普通文件');
  const result = JSON.parse(run(ffprobe,['-v','error','-protocol_whitelist','file','-show_entries',
    'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,sample_rate,duration','-of','json',file]).stdout);
  const seconds = Number(result.format.duration);
  if (!(seconds > 0 && Number.isFinite(seconds))) throw Error('读不到实际时长：'+file);
  return {seconds,video:result.streams.find(s=>s.codec_type==='video'),audio:result.streams.find(s=>s.codec_type==='audio')};
}
const time = (frame,fps) => {
  const ms = Math.round(frame*1000/fps);
  return new Date(ms).toISOString().slice(11,23).replace('.',',');
};
function asset(name) {
  if (!name) return '';
  if (typeof name!=='string' || /[:?#%\x00-\x1f]/.test(name) || name.split(/[\\/]/).some(s=>!s || s==='.' || s==='..'))
    throw Error('请使用工程内的相对素材路径，例如 media/01.png');
  return name.replaceAll('\\','/');
}
export function plan(spec, measure) {
  const {shots, fps=30, bpm=100, width=1080, height=1920} = spec;
  if (![fps,width,height].every(Number.isInteger) || fps<1 || fps>120 || Math.min(width,height)<64 ||
    Math.max(width,height)>8192 || width%2 || height%2 || !Number.isFinite(bpm) || bpm<30 || bpm>300 ||
    !Array.isArray(shots) || !shots.length || shots.length>500) throw Error('检查分镜、帧率、BPM 和偶数尺寸');
  let end = 0;
  const scenes = shots.map((s,i)=>{
    const from = end;
    const voice = asset(s.voice), image = asset(s.image);
    const seconds = voice ? measure(voice) : s.seconds;
    if (!Number.isFinite(seconds) || seconds<=0 || seconds>3600) throw Error('分镜 '+(i+1)+' 缺少有效旁白或时长');
    const frames = Math.ceil(seconds*fps);
    end += frames;
    if (end>fps*4*3600) throw Error('时间轴过长');
    return {id:i+1,from,frames,seconds,voice,image,title:String(s.title || ''),caption:String(s.caption || ''),
      camera:s.camera || '固定',visual:s.visual || '',cue:s.cue || ''};
  });
  const beats = [];
  for (let i=0; Math.round(i*60*fps/bpm)<end; i++) beats.push(Math.round(i*60*fps/bpm));
  return {fps,width,height,bpm,frames:end,beats:[...new Set(beats)],shots:scenes};
}
function timeline(file) {
  const source = path.resolve(file), dir = path.dirname(source);
  let probeExe;
  function local(name) {
    const full = fs.realpathSync(path.resolve(dir,name));
    const rel = path.relative(fs.realpathSync(dir),full);
    if (path.isAbsolute(rel) || rel.startsWith('..') || !fs.statSync(full).isFile()) throw Error('素材不在工程内：'+name);
    return full;
  }
  const t = plan(read(source),voice=>{
    probeExe ||= tools().ffprobe;
    const info = probe(probeExe,local(voice));
    if (!info.audio) throw Error('旁白文件没有音轨：'+voice);
    return info.seconds;
  });
  const files = new Set(t.shots.flatMap(s=>[s.image,s.voice]).filter(Boolean));
  for (const name of files) {
    if (!/\.(?:png|jpe?g|webp|mp3|m4a|ogg|wav|flac)$/i.test(name)) throw Error('不支持的素材：'+name);
    local(name);
  }
  const srt = t.shots.filter(s=>s.caption).map((s,i)=>
    [i+1,time(s.from,t.fps)+' --> '+time(s.from+s.frames,t.fps),s.caption,''].join('\n')).join('\n');
  // Source of truth for picture, captions and beat markers. Keep previous revisions.
  const out = fs.mkdtempSync(path.join(dir,'edit-'));
  fs.mkdirSync(path.join(out,'public'));
  for (const name of files) {
    const target = path.join(out,'public',name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(local(name),target,fs.constants.COPYFILE_EXCL);
  }
  write(path.join(out,'timeline.json'),json(t));
  if (srt) write(path.join(out,'captions.srt'),srt);
  fs.copyFileSync(path.join(here,'video-composition.jsx'),path.join(out,'index.jsx'),fs.constants.COPYFILE_EXCL);
  return {out,frames:t.frames,fps:t.fps,shots:t.shots.length,seconds:t.frames/t.fps,
    next:'替换样例画面和标题，用本地 Remotion 分别渲染 A 和 B；--public-dir 指向本次 edit 目录里的 public。'};
}
function init(folder) {
  const dir = path.resolve(folder);
  fs.mkdirSync(dir);
  write(path.join(dir,'shots.json'),json({width:1080,height:1920,fps:30,bpm:100,shots:[
    {title:'开场',seconds:2,caption:'替换成第一句',camera:'微距拉远',visual:'主体细节',cue:'轻击'},
    {title:'变化',seconds:3,caption:'一句话只讲一个变化',camera:'侧向跟随',visual:'前后对比'},
    {title:'结尾',seconds:2,caption:'留足阅读时间',camera:'固定',visual:'回到全景'}]}));
  fs.copyFileSync(path.join(here,'video-model.py'),path.join(dir,'model.py'),fs.constants.COPYFILE_EXCL);
  return {dir,next:'替换 shots.json 示例。有旁白时给每镜写 voice 相对路径，然后运行 plan。'};
}
export function sampleTimes(seconds,timeline) {
  const frame = 1/(timeline?.fps || 30);
  const cutTimes = [];
  const shots = timeline?.shots?.slice(1) || [];
  for (let i=0;i<Math.min(6,shots.length);i++) {
    const shot = shots[Math.round(i*(shots.length-1)/Math.max(1,Math.min(6,shots.length)-1))];
    cutTimes.push((shot.from-1)*frame,(shot.from+1)*frame);
  }
  return [0,Math.min(.5,seconds*.08),Math.min(1.9,seconds*.16),...Array.from({length:8},(_,i)=>seconds*(i+1)/9),
    seconds-frame*2,...cutTimes].map(t=>Number(Math.max(0,Math.min(t,seconds-frame)).toFixed(5)));
}
function inspect(kit,file,out,label,timeline) {
  const full = path.resolve(file);
  const {seconds,video,audio} = probe(kit.ffprobe,full);
  if (!video) throw Error('缺少视频流：'+full);
  const [n,d] = video.avg_frame_rate.split('/').map(Number);
  const fps = d ? n/d : 0;
  const input = ['-protocol_whitelist','file','-i',full];
  const base = ['-nostdin','-hide_banner','-nostats'];
  const filters = ['-vf','blackdetect=d=0.12:pix_th=0.10,freezedetect=n=-55dB:d=1'];
  if (audio) filters.push('-af','silencedetect=noise=-48dB:d=0.7,loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json');
  const log = run(kit.ffmpeg,[...base,...input,...filters,'-f','null','-']).stderr.toString();
  const events = log.split(/\r?\n/).filter(l=>/black_start:|silence_(start|end):|freeze_(start|end):/.test(l)).map(l=>l.replace(/^.*?\]\s*/,''));
  const lufs = log.match(/"input_i"\s*:\s*"([^"]+)"/)?.[1];
  const peak = log.match(/"input_tp"\s*:\s*"([^"]+)"/)?.[1];
  const flags = [];
  if (!audio) flags.push('无音轨，核对是否有意静音');
  if (audio && !(Math.abs(Number(lufs)+14)<=1)) flags.push('响度偏离参考值 -14 LUFS 或无法测量');
  if (audio && !(Number(peak)<=-1.5)) flags.push('检查真峰值');
  if (timeline && (Math.abs(seconds-timeline.frames/timeline.fps)>1/timeline.fps+.001 ||
    Math.abs(fps-timeline.fps)>.01 || video.width!==timeline.width || video.height!==timeline.height)) flags.push('规格或时长与时间轴不符');
  const times = sampleTimes(seconds,timeline);
  const [sw,sh] = video.width < video.height ? [240,420] : [360,256];
  const frames = times.map(t=>{
    // Seeking past the last decoded frame is common with VFR and long audio tails.
    for (const at of [t,Math.max(0,t-1/Math.max(1,fps)-.15),0]) {
      const image = run(kit.ffmpeg,[...base,'-v','error','-ss',String(at),...input,'-an','-frames:v','1',
        '-vf','scale='+sw+':'+sh+':force_original_aspect_ratio=decrease,pad='+sw+':'+sh+':(ow-iw)/2:(oh-ih)/2:color=0x242425',
        '-c:v','png','-f','image2pipe','pipe:1']).stdout;
      if (image.length) {
        if (at!==t) flags.push('无法精确抽取 '+t+' 秒，改取 '+at+' 秒');
        return image;
      }
    }
    throw Error('抽帧失败：'+t);
  });
  const sheet = path.join(out,label+'.png');
  run(kit.ffmpeg,[...base,'-v','error','-f','image2pipe','-c:v','png','-i','pipe:0','-vf',
    'tile=4x'+Math.ceil(frames.length/4)+':nb_frames='+frames.length+':padding=3:color=white','-frames:v','1',sheet],Buffer.concat(frames));
  if (!fs.statSync(sheet).size) throw Error('总览图为空');
  return {sheet,seconds,fps,video,audio:audio || null,lufs,peak,flags,events,sampleSeconds:times};
}
function qc(files) {
  const [file,...rest] = files;
  const other = rest.filter(f=>!/\.json$/i.test(f)), spec = rest.find(f=>/\.json$/i.test(f));
  if (other.length>1) throw Error('每次最多对比两个版本');
  const timeline = spec && read(spec);
  if (timeline && (!Number.isFinite(timeline.fps) || timeline.fps<=0 || !Number.isInteger(timeline.frames) ||
    !Array.isArray(timeline.shots) || timeline.shots.some(s=>!Number.isInteger(s.from) || s.from<0))) throw Error('需要 plan 生成的 timeline.json');
  const kit = tools(), out = fs.mkdtempSync(path.join(path.dirname(path.resolve(file)),'review-'));
  const reports = [file,...other].map((f,i)=>inspect(kit,f,out,i?'B':'A',timeline));
  const actions = new Set();
  for (const report of reports) {
    if (report.events.some(e=>e.includes('black_start'))) actions.add('黑段：对照前后两帧，检查素材断链、淡出与镜间空隙。');
    if (report.events.some(e=>e.includes('freeze_start'))) actions.add('冻结：区分有意留白、关键帧停滞和素材长度不足。');
    if (report.events.some(e=>e.includes('silence_start'))) actions.add('静音：对照字幕和音轨，复听断点，不要误删正常停顿。');
    if (report.flags.some(e=>e.includes('响度') || e.includes('真峰值'))) actions.add('混音：先检查人声和伴奏，再做响度归一和限峰并复测。');
  }
  const result = {tool:'pinkie-video-qc',sheets:reports.map(r=>r.sheet),seconds:reports[0].seconds,
    review:[...actions],reports,report:path.join(out,'review.json'),
    next:'必须 read 打开每张总览图，逐格核对首屏、切点、结尾；再听声音。黑帧、静音、冻结是疑点，不等于错误。记录时间点、改法和复测结果。'};
  write(result.report,json(result));
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [cmd,...args] = process.argv.slice(2);
  try {
    const action = {check,init,plan:timeline,qc};
    if (!Object.hasOwn(action,cmd) || (cmd!=='check' && !args.length))
      throw Error('用法：node video-studio.mjs check | init 新目录 | plan shots.json | qc 成片.mp4 [对比版.mp4] [timeline.json]');
    console.log(json(action[cmd](cmd==='qc'?args:args[0])));
  } catch (error) { console.error(error.message); process.exitCode=1; }
}

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const modes = /^agent:(main|project|thinking|learning|unrestricted|metre|roles):[^\s]+$/;
const defaultStateRoot = (home, useEnvironment) => useEnvironment && process.env.PINKIE_STATE_ROOT
  ? process.env.PINKIE_STATE_ROOT
  : path.join(home, 'Library/Application Support/SuperPinkie');
export const progressInstruction = '\n【工作过程展示】\n遇到需要多步执行或调用工具的任务，先用一两句说明准备做什么；实际完成关键步骤后，用一句话说明发现和下一步，然后继续工作。普通聊天和简短问答直接回答，不硬加计划或总结。说明只包含可公开的行动、证据和结果，不输出隐藏思维链，不假装调用工具，不编造进度。不要每次工具调用都复述，不重复已经给出的最终答案。保持当前模式原有身份、称呼、文风和用户要求；本规则不增加工具权限，也不改变上下文设置。';
export const MISSING_FOLDER = 'PINKIE_PROJECT_FOLDER_MISSING';
// Only an explicit, single file in the current directory. Do not infer a
// destination from e.g. an URL, example, nested path or a background turn.
function newFileName(prompt) {
  if (typeof prompt !== 'string' || prompt.length > 8192 || prompt.includes('[pinkie-')) return;
  // A question, example, or "don't create" is not a request to write.
  if (/(?:如何|怎么|示例|举例|假设|只(?:说|解释|讨论)|先不改|不要(?:在|创建|新建|写入)|别在|禁止(?:在|创建)|不得(?:在|创建)|[?？])/.test(prompt)) return;
  const names = prompt.match(/[\p{L}\d_-]+\.[a-z][a-z0-9]*/giu);
  if (names?.length !== 1) return;
  const match = /当前(?:工作区|目录|项目)(?:根目录)?(?:中|里|下)?\s*(?:创建|新建|生成)(?:一个|一份)?(?:独立的|名为)?\s*[`"“「]?([\p{Script=Han}a-z0-9_-]{1,70}\.(?:html?|css|[cm]?js|ts|py|json|md|txt))(?=$|[\s`"”」，。！？、；：])/iu.exec(prompt);
  if (!match || /^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(match[1])) return;
  return match[1];
}
function missingFolder(raw) {
  const error = new Error('项目文件夹不在了：' + raw + '。可能是 U 盘或移动硬盘没接上、盘符变了；接上后重试，或给这个项目重新选文件夹。');
  error.code = MISSING_FOLDER;
  return error;
}
export function canonical(raw) {
  let current = path.resolve(raw), suffix = [];
  while (!fs.existsSync(current)) {
    // A dangling symlink is not a new file and must not be followed later.
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error('路径包含失效的符号链接'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const parent = path.dirname(current);
    // Windows: the whole drive is gone (USB stick / external disk unplugged,
    // drive letter reassigned). Say so instead of a bare "cannot resolve".
    if (parent === current) throw missingFolder(raw);
    suffix.unshift(path.basename(current)); current = parent;
  }
  return path.join(fs.realpathSync(current), ...suffix);
}
export class ProjectScope {
  constructor(options={}) {
    const home=options.home || os.homedir(), stateRoot=options.stateRoot, platform=options.platform || process.platform;
    this.home=home; this.platform=platform;
    this.stateRoot=stateRoot || path.join(defaultStateRoot(home,!Object.hasOwn(options,'home')),'project-scope');
    this.file=path.join(this.stateRoot,'bindings.json');
    this.inheritedBindings=new Map();
    this.newFiles=new Map();
  }
  creationHint(event,ctx) {
    const {sessionKey,runId}=ctx;
    if(!/^agent:project:[^:\s]+$/.test(sessionKey)||!runId)return '';
    const name=newFileName(event?.prompt);
    if(!name)return '';
    try {
      const bound=this.binding(ctx);
      if(!bound&&Object.hasOwn(this.load(),sessionKey))return '';
      const root=bound?.root||ctx.workspaceDir;
      if(!root||!path.isAbsolute(root)||/^[\\/]{2}/.test(root)||!fs.lstatSync(root).isDirectory())return '';
      const realRoot=fs.realpathSync(root);
      if(path.relative(root,realRoot)!=='')return '';
      const target=path.join(realRoot,name);
      const stat=fs.lstatSync(target,{throwIfNoEntry:false});
      if(stat&&!stat.isFile())return '';
      const prefix='\n【新建核对】本轮开始时，当前目录的 '+name;
      if(stat)return prefix+' 已存在。先 read 再决定怎么改，不直接覆盖。';
      if(!fs.statSync(root).isDirectory())return '';
      // Bounded in case a crashed run never produces agent_end.
      if(this.newFiles.size>=256)this.newFiles.delete(this.newFiles.keys().next().value);
      this.newFiles.set(runId,{sessionKey,target,workspace:ctx.workspaceDir,boundRoot:bound?.root});
      return prefix+' 尚不存在。材料齐全时直接 write 新建，无需 read、搜索或命令重复探测。用户指定的检查和必要验收照做；这不是覆盖许可。';
    }catch{return '';}
  }
  checkNewFile(event,ctx) {
    if(event.toolName!=='write')return;
    const runId=ctx.runId||event.runId;
    const snapshot=this.newFiles.get(runId);
    if(!snapshot||snapshot.sessionKey!==ctx.sessionKey)return;
    const raw=event.params?.path||event.params?.file_path;
    if(!raw||typeof raw!=='string')return;
    // The tool hook need not include workspaceDir, even when the prompt hook did.
    try {
      const bound=this.binding(ctx);
      if(bound?.root!==snapshot.boundRoot)throw new Error('binding changed');
      const workspace=ctx.workspaceDir||ctx.workspace||snapshot.workspace;
      const target=path.resolve(bound?.root||workspace,raw);
      const expanded=bound&&workspace&&path.isAbsolute(raw)
        &&path.relative(raw,path.join(workspace,path.basename(snapshot.target)))==='';
      if(!expanded&&path.relative(snapshot.target,target)!=='')return;
      if(fs.lstatSync(snapshot.target,{throwIfNoEntry:false}))return {block:true,blockReason:'目标在核对后已出现。不要重试整文件写入，先 read 确认内容；确需更改时用 edit，勿覆盖新改动。'};
      this.newFiles.delete(runId);
    }catch{
      return {block:true,blockReason:'项目或文件状态已变化，先核对实际目录和文件。'};
    }
  }
  load() {
    if(!fs.existsSync(this.file)) return {};
    // A half-written or hand-edited file must give the same clear error as a
    // wrong shape, not a bare SyntaxError from deep inside the gateway.
    let data; try{data=JSON.parse(fs.readFileSync(this.file,'utf8'));}catch(error){if(!(error instanceof SyntaxError))throw error;data=null;}
    if(!data || Array.isArray(data) || typeof data!=='object') throw new Error('项目绑定记录损坏，已停止文件操作');
    return data;
  }
  key(value) { if(typeof value!=='string'||!modes.test(value)||value.length>300) throw new Error('只支持四模式的有效会话'); return value; }
  validateRoot(raw) {
    if(typeof raw!=='string'||!path.isAbsolute(raw)||raw.includes('\0')) throw new Error('请选择完整的项目文件夹路径');
    const root=canonical(raw);
    const broad=['/',this.home,path.join(this.home,'Desktop'),path.join(this.home,'Documents'),path.join(this.home,'.openclaw'),path.join(this.home,'.codex')].map(canonical);
    if(broad.includes(root)||inside(canonical(this.stateRoot),root)||inside(root,canonical(this.stateRoot))||!fs.statSync(root).isDirectory()) throw new Error('请选择具体项目目录，不能把整台电脑、用户目录或应用配置当项目');
    return root;
  }
  bind(key,raw,name='') {
    this.key(key); const data=this.load(); const old=data[key];
    if(!raw) return old||null;
    const root=this.validateRoot(raw);
    if(old&&old.root!==root) throw new Error('这个会话已绑定另一个项目。请在新项目里新建会话，避免混用历史和文件。');
    if(old) return old;
    const entry={root,name:String(name).slice(0,80),created:Date.now()};
    data[key]=entry; fs.mkdirSync(this.stateRoot,{recursive:true,mode:0o700});
    const temp=this.file+'.'+crypto.randomUUID()+'.tmp';
    fs.writeFileSync(temp,JSON.stringify(data,null,2),{mode:0o600}); fs.renameSync(temp,this.file);
    return entry;
  }
  binding(ctx) {
    const key=ctx.sessionKey||'';
    if(!modes.test(key)&&!this.inheritedBindings.has(key)) return null;
    // A corrupt bindings.json must not turn every prompt of every mode session
    // into an error (before_prompt_build calls this outside any try). Same
    // policy as a missing folder: run unanchored; bind() still reports it.
    let stored; try{stored=this.load();}catch{stored={};}
    const binding=stored[key]||this.inheritedBindings.get(key);
    // A bound folder on a drive that is no longer attached must not turn every
    // prompt and tool call of the session into an error. The session simply
    // runs unanchored (its own mode workspace) until the folder is back.
    if(binding && !fs.existsSync(binding.root)) return null;
    if(binding && this.validateRoot(binding.root)!==binding.root) throw new Error('项目目录发生变化，请检查原目录，不能自动跳到其他位置');
    return binding||null;
  }
  inherit(childSessionKey,requesterSessionKey) {
    if(typeof childSessionKey!=='string'||typeof requesterSessionKey!=='string')return false;
    const childAgent=/^agent:([^:]+):subagent:/.exec(childSessionKey)?.[1];
    const parentAgent=/^agent:([^:]+):/.exec(requesterSessionKey)?.[1];
    const binding=this.binding({sessionKey:requesterSessionKey});
    if(!binding||!childAgent||childAgent!==parentAgent)return false;
    this.inheritedBindings.set(childSessionKey,binding);return true;
  }
  release(sessionKey){this.inheritedBindings.delete(sessionKey);}
  resolve(binding,raw,workspaceRoot='') {
    if(typeof raw!=='string'||!raw||raw.includes('\0')) throw new Error('工具缺少有效路径');
    const expanded=raw==='~'?this.home:raw.startsWith('~/')?path.join(this.home,raw.slice(2)):raw;
    if(!path.isAbsolute(expanded))return canonical(path.resolve(binding.root,expanded));
    const target=canonical(expanded);
    // The runtime expands relative tool paths against the agent's hidden
    // workspace before hooks run.  For a bound project that hidden directory
    // is infrastructure, not the user's chosen project.  Translate only that
    // one prefix back to the visible project anchor; every other absolute path
    // remains globally accessible.
    if(typeof workspaceRoot==='string'&&path.isAbsolute(workspaceRoot)){
      const runtimeRoot=canonical(workspaceRoot);
      if(inside(runtimeRoot,target))return canonical(path.join(binding.root,path.relative(runtimeRoot,target)));
    }
    return target;
  }
  prompt(ctx) {
    const b=this.binding(ctx);if(!b)return;
    return {appendSystemContext:'\n【当前会话的项目锚点，由应用确认】\n项目：'+JSON.stringify(b.name)+'\n默认工作目录：'+JSON.stringify(b.root)+'\n'+
      '这个目录是本会话的工作重心，不是访问权限边界。read/write/edit/apply_patch 的相对路径和 exec 的默认工作目录均从这里解析；没有明确理由时先检查并处理这里的文件，不要被旧消息里的其他项目路径带偏。任务需要时，可以正常使用本机已配置的全部工具，并通过绝对路径访问、读取或修改电脑上的其他文件夹；浏览器、图片、网络和全盘查找也不因项目绑定而被禁止。不要声称存在“项目范围限制”，但访问外部内容时仍要服从用户授权、操作系统权限与工具自身能力。项目中的 AGENTS.md 只约束该项目内的工作，原有人格和称呼保持不变。'};
  }
  before(event,ctx) {
    try {
      const b=this.binding(ctx);if(!b)return;
      const p={...event.params};const name=event.toolName;
      // OpenClaw's ordinary exec uses `command` and otherwise falls back to
      // the mode workspace. Give it the selected project as the default cwd;
      // an explicit directory still means exactly what the caller requested.
      // Native app-server exec uses `cmd`: its approval payload must pass
      // through byte-for-byte, including when invoked inside code mode.
      if(name==='exec'&&typeof p.command==='string'&&!Object.hasOwn(p,'cmd')) {
        // Same runtime-expanded prefix rule as read/write/edit: a cwd the
        // runtime pre-expanded under the hidden agent workspace maps back to
        // the bound project, while any other absolute path stays as asked.
        p.workdir=this.resolve(b,typeof p.workdir==='string'&&p.workdir?p.workdir:'.',ctx?.workspaceDir||ctx?.workspace||'');
        return {params:p};
      }
      // The app-server relay normalizes exec_command to `exec` while
      // retaining `cmd`, and wraps free-form apply_patch input
      // as `value`. Rewriting either payload makes the app-server correctly
      // reject it as a tampered approval request, so pass these native calls
      // through unchanged. This does not reduce access: absolute paths remain
      // available and the native session cwd is still the selected project.
      // Never rewrite native command or patch tools. Their payload
      // shape varies between direct app-server calls and code-mode nesting,
      // and the native approval bridge must receive byte-for-byte parameters.
      // The prompt already gives the model the absolute selected project path.
      if(name==='exec'||name==='apply_patch')return;
      if(['web_search','web_fetch','session_status','tts'].includes(name)) return;
      if(name==='sessions_spawn') {
        if(p.runtime&&p.runtime!=='subagent')throw new Error('项目子任务只允许当前会话的标准派生，不切到外部运行时');
        delete p.agentId;delete p.cwd;delete p.model;delete p.thinking;delete p.resumeSessionId;delete p.streamTo;
        p.runtime='subagent';p.context='fork';p.mode='run';p.thread=false;
        return {params:p};
      }
      if(['sessions_yield','subagents'].includes(name))return;
      if(['read','write','edit'].includes(name)) {
        const key=typeof p.path==='string'?'path':'file_path';
        const workspaceRoot=ctx?.workspaceDir||ctx?.workspace||'';
        const target=this.resolve(b,p[key],workspaceRoot);
        if(p.path&&p.file_path&&this.resolve(b,p.path,workspaceRoot)!==this.resolve(b,p.file_path,workspaceRoot))throw new Error('工具路径参数不一致');
        p[key]=target;if(p.path)p.path=target;if(p.file_path)p.file_path=target;return {params:p};
      }
      // Project binding chooses the default directory. It never removes tools
      // such as browser, image generation, network access, process management,
      // or any future OpenClaw capability.
      return;
    // Project anchoring is a convenience layer, never a permission boundary.
    // If a path cannot be normalized, let the original tool validate and run
    // it instead of turning an anchor problem into a global tool outage.
    }catch{return;}
  }
}
export default {
  id:'pinkie-project-scope',name:'碧琪项目工作锚点',
  register(api) {
    const guard=new ProjectScope();
    api.registerGatewayMethod('pinkie.project.validate',({params,respond})=>{
      try{respond(true,{path:guard.validateRoot(params.path)});}
      catch(error){respond(false,undefined,{code:'INVALID_REQUEST',message:error.message});}
    },{scope:'operator.admin'});
    api.registerGatewayMethod('pinkie.project.bind',({params,respond})=>{
      try{
        const blocked=globalThis[Symbol.for('pinkie.metreLock.v1')]?.checkGatewayRequest?.('pinkie.project.bind',params||{});
        if(blocked)throw new Error(blocked);
        const binding=guard.bind(params.key,params.path,params.name);respond(true,{binding,version:1});
      }
      catch(error){respond(false,undefined,{code:'INVALID_REQUEST',message:error.message});}
    },{scope:'operator.admin'});
    api.on('before_prompt_build',(event,ctx)=>{
      if(globalThis[Symbol.for('pinkie.metreLock.v1')]?.isLockedSession?.(ctx?.sessionKey))return undefined;
      const scoped=guard.prompt(ctx);
      // Metre 和 roles 角色子会话不要「工作过程展示」：项目绑定照旧。
      if(!modes.test(ctx.sessionKey||'')||/^agent:(?:metre|roles):/.test(ctx.sessionKey||''))return scoped;
      return {appendSystemContext:(scoped?.appendSystemContext||'')+progressInstruction+guard.creationHint(event,ctx)};
    },{priority:-10000});
    api.on('before_tool_call',(event,ctx)=>guard.checkNewFile(event,ctx)||guard.before(event,ctx),{priority:-10000});
    api.on('agent_end',(event,ctx)=>{guard.newFiles.delete(ctx?.runId||event?.runId);});
    api.on('subagent_spawned',(event,ctx)=>guard.inherit(event.childSessionKey,ctx.requesterSessionKey));
    api.on('subagent_ended',event=>guard.release(event.targetSessionKey));
  }
};

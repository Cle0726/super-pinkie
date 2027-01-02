import fs from 'node:fs';
import path from 'node:path';
import {readSessionJson, registerSessionMethod, writeSessionJson} from './session-titles.mjs';

// P1 project settings (PLAN §7, PROMPTS §6). Projects live in the sidebar as
// name → folder; sessions are bound to a folder by the project-scope plugin
// (<state>/project-scope/bindings.json, {root, name} per session key). The
// settings are keyed by the canonical folder, so renaming a project in the
// sidebar keeps them, and every session bound to that folder sees them.
export const MAX_INSTRUCTIONS = 8000;
export const MAX_PINNED = 20;
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'dist', 'build', '.git', 'venv', '.venv']);
const clip = (value, limit) => [...String(value ?? '')].slice(0, limit).join('');
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const real = dir => { try { return fs.realpathSync(dir); } catch { return ''; } };

// 「指令」里一行一条：前面的短横线不算内容。
const bare = line => String(line ?? '').replace(/^\s*[-*]\s*/, '').trim();
const fold = line => bare(line).normalize('NFKC').toLocaleLowerCase().replace(/[\s，。,.、；;！!]+/gu, '');
const linesOf = text => String(text || '').split('\n').map(bare).filter(Boolean);
const holds = (list, line) => list.some(item => fold(item) === fold(line));
// 字面几乎一样的两行：同一条规矩换了说法，或者正好反过来（「用直角不用圆角」和「用圆角不用直角」），都该换掉旧的而不是再加一行。
const pairs = line => new Set([...fold(line)].map((char, index, all) => char + (all[index + 1] || '')).slice(0, -1));
const near = (a, b) => { const x = pairs(a), y = pairs(b), shared = [...x].filter(pair => y.has(pair)).length; return shared / Math.max(1, x.size + y.size - shared) >= 0.65; };
export const RULE_LIMITS = Object.freeze({text: 160, mine: 30, dropped: 40});

export function projectPrompt(name, instructions, pinned = [], mine = []) {
  const body = String(instructions || '').trim();
  const files = pinned.filter(Boolean);
  if (!body && !files.length) return '';
  const lines = [`【项目说明：${name || '这个项目'}】`, mine.length
    ? '这个项目的长期说明，用户写的和碧琪按用户的话记的都在这里，每个会话都适用；前后说法不一样时以靠后的为准：'
    : '这是用户为这个项目写的长期说明，在这个项目的每个会话里都适用：', body || '（没有写说明）'];
  if (files.length) lines.push('【常看资料】（只是路径，需要时再去读）', ...files.map(file => `- ${file}`));
  lines.push('【项目说明结束】');
  return lines.join('\n');
}

export class ProjectSettings {
  constructor(root, {bindingsFile}) {
    this.file = path.join(root, 'project-settings.json');
    this.bindingsFile = bindingsFile;
  }
  load() {
    let data = {};
    try { data = readSessionJson(this.file); } catch { data = {}; }
    return data.projects && typeof data.projects === 'object' ? data.projects : {};
  }
  bindings() { try { return readSessionJson(this.bindingsFile); } catch { return {}; } }
  // folder given → that folder; otherwise any session bound under this name.
  folderFor({name, folder}) {
    if (typeof folder === 'string' && path.isAbsolute(folder)) return real(folder) || path.resolve(folder);
    const wanted = String(name || '');
    for (const [root, entry] of Object.entries(this.load())) if (entry?.name === wanted) return root;
    for (const binding of Object.values(this.bindings())) if (binding?.name === wanted && binding.root) return binding.root;
    return '';
  }
  get(params = {}) {
    const folder = this.folderFor(params);
    const own = folder ? this.load()[folder] || {} : {};
    return {ok: true, name: String(params.name || own.name || ''), folder, instructions: own.instructions || '', pinned: Array.isArray(own.pinned) ? own.pinned : []};
  }
  set(params = {}) {
    const folder = this.folderFor(params);
    if (!folder) throw new Error('这个项目还没有文件夹，先给它选一个文件夹');
    const all = this.load();
    const own = {...(all[folder] || {})};
    own.name = clip(params.name || own.name || '', 80);
    if ('instructions' in params) {
      const text = String(params.instructions ?? '');
      if ([...text].length > MAX_INSTRUCTIONS) throw new Error(`项目说明最多 ${MAX_INSTRUCTIONS} 字`);
      // 用户在界面里删掉、改掉了碧琪记的那几行：记住，她自己整理时不再加回来。
      if (!params.mine) own.dropped = [...(own.dropped || []), ...(own.mine || []).filter(line => !holds(linesOf(text), line))].slice(-RULE_LIMITS.dropped);
      own.mine = (params.mine || own.mine || []).filter(line => holds(linesOf(text), line)).slice(-RULE_LIMITS.mine);
      own.instructions = text;
      if (typeof params.previous === 'string') own.previousInstructions = params.previous;
    }
    if ('pinned' in params) {
      if (!Array.isArray(params.pinned)) throw new Error('常看资料要是一组文件');
      const base = real(folder) || folder;
      const files = [];
      for (const raw of params.pinned) {
        const file = real(path.isAbsolute(String(raw)) ? String(raw) : path.join(base, String(raw)));
        if (!file || !inside(base, file)) throw new Error('常看资料只能从项目文件夹里选');
        try { if (!fs.statSync(file).isFile()) throw new Error(); } catch { throw new Error('常看资料只能选文件：' + path.basename(String(raw))); }
        if (!files.includes(file)) files.push(file);
      }
      if (files.length > MAX_PINNED) throw new Error(`常看资料最多 ${MAX_PINNED} 个`);
      own.pinned = files;
    }
    own.updatedAt = Date.now();
    all[folder] = own;
    writeSessionJson(this.file, {projects: all});
    return {ok: true};
  }
  /** 这段对话绑着的项目「指令」：每一行，和是不是碧琪写的。没绑文件夹回 null。 */
  rules(sessionKey) {
    const binding = this.bindings()[sessionKey];
    if (!binding?.root) return null;
    const folder = this.folderFor({folder: binding.root}), own = this.load()[folder] || {};
    return {folder, name: own.name || binding.name || '', text: own.instructions || '',
      lines: linesOf(own.instructions).map(text => ({text, mine: holds(own.mine || [], text)})), dropped: own.dropped || []};
  }
  // 碧琪写「指令」（clekk_memory 的 rules_add / rules_write，和答完以后自动整理的）。只写这段对话绑定的文件夹，每次留一份旧的。
  // quiet：自动整理。只能换、删自己写过的行；用户删掉过的不加回来。apart：字面像也各是各的（踩过的坑），不拿去换掉别的行。
  write(sessionKey, {action = 'rules_add', text = '', old = '', quiet = false, apart = false} = {}) {
    const now = this.rules(sessionKey), body = String(text || '').trim();
    if (!now) throw new Error('这段对话还没有绑定项目文件夹，指令没有地方放；先存进记忆，用户要用指令就让他给项目选一个文件夹');
    if (/:(?:subagent|pinkie-child):/.test(sessionKey)) throw new Error('子会话不能改项目说明');
    if (!body) throw new Error('内容不能为空');
    const mine = now.lines.filter(line => line.mine).map(line => line.text), save = (instructions, own) => {
      this.set({folder: now.folder, name: now.name, instructions, previous: now.text, mine: own});
      return {ok: true, instructions};
    };
    if (action === 'rules_write') return save(body, linesOf(body));
    const line = bare(body.replace(/\s*\n\s*/g, '；'));
    if ([...line].length > RULE_LIMITS.text && quiet) return {ok: true, unchanged: true, instructions: now.text};
    const target = (old && now.lines.find(item => fold(item.text) === fold(old) && (item.mine || !quiet)))
      || (!old && !apart && now.lines.find(item => item.mine && fold(item.text) !== fold(line) && near(item.text, line)));
    if (old && !target && !quiet) throw new Error('指令里没有 old 这一行，照上面【项目说明】里的原文给');
    const same = now.lines.find(item => fold(item.text) === fold(line));
    if ((same && !target) || (quiet && (holds(now.dropped, line) || (!target && mine.length >= RULE_LIMITS.mine)))) return {ok: true, instructions: now.text, unchanged: true};
    const raw = now.text.trim().split('\n'), at = target ? raw.findIndex(item => bare(item) === target.text) : -1;
    if (at >= 0) raw.splice(at, 1, ...(same ? [] : [`- ${line}`]));
    return save((at >= 0 ? raw : [...raw, `- ${line}`]).join('\n').trim(), [...mine.filter(item => item !== target?.text), line]);
  }
  /** 自动整理删掉自己写过、用户说不要了的一行。 */
  dropRule(sessionKey, text) {
    const now = this.rules(sessionKey), target = now?.lines.find(item => item.mine && fold(item.text) === fold(text));
    if (!target) return false;
    const raw = now.text.split('\n'); raw.splice(raw.findIndex(item => bare(item) === target.text), 1);
    this.set({folder: now.folder, name: now.name, instructions: raw.join('\n').trim(), previous: now.text, mine: now.lines.filter(item => item.mine && item !== target).map(item => item.text)});
    return true;
  }
  // Files to choose 常看资料 from: a bounded walk of the project folder.
  files(params = {}) {
    const folder = this.folderFor(params);
    if (!folder) throw new Error('这个项目还没有文件夹');
    const base = real(folder) || folder;
    const needle = String(params.query || '').trim().toLowerCase();
    const out = [];
    let seen = 0;
    const walk = (dir, depth) => {
      if (depth > 6 || out.length >= 200 || seen > 20000) return;
      let entries = [];
      try { entries = fs.readdirSync(dir, {withFileTypes: true}); } catch { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (out.length >= 200) return;
        seen += 1;
        if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, depth + 1);
        else if (entry.isFile()) {
          const rel = path.relative(base, full);
          if (!needle || rel.toLowerCase().includes(needle)) out.push({path: full, rel});
        }
      }
    };
    walk(base, 0);
    return {ok: true, folder: base, files: out};
  }
  promptFor(sessionKey) {
    const binding = this.bindings()[sessionKey];
    if (!binding?.root) return '';
    const own = this.load()[binding.root] || this.load()[real(binding.root)];
    if (!own) return '';
    return projectPrompt(own.name || binding.name, own.instructions, Array.isArray(own.pinned) ? own.pinned : [], own.mine || []);
  }
}

export function registerProjectSettings(api, {root, bindingsFile}) {
  const settings = new ProjectSettings(root, {bindingsFile});
  const method = (name, fn) => registerSessionMethod(api, name, async params => {
    try { return await fn(params || {}); } catch (error) { return {ok: false, error: error.message}; }
  });
  method('pinkie.project.settings.get', params => settings.get(params));
  method('pinkie.project.settings.set', params => settings.set(params));
  method('pinkie.project.settings.files', params => settings.files(params));
  api.on?.('before_prompt_build', (event, ctx) => {
    try {
      const text = settings.promptFor(String(ctx?.sessionKey || ''));
      return text ? {appendSystemContext: `\n${text}\n`} : undefined;
    } catch { return undefined; }
  }, {priority: -10885});
  return settings;
}

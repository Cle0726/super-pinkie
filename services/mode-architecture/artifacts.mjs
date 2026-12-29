import fs from 'node:fs';
import {inspectArtifact, PREVIEW_FILES, PREVIEW_TEXT} from './artifact-inspect.mjs';
import {OFFICE_TOOLS} from './office-bridge.mjs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {agentWorkspace, openclawStateDir, runtimeConfig} from './openclaw-paths.mjs';
import {agentOf, isInternalSessionKey, isPersona, readSessionJson, registerSessionMethod, writeSessionJson} from './session-titles.mjs';
import {phoneTasksFor, registerPhoneOutputs} from './phone-meter.mjs';
import {agentForMode, isTempKey} from './session-temp.mjs';

// W1 artifact index (PLAN §7). A file becomes a work only when Biqi hands it
// over (see file-delivery.mjs), generates it with a media tool or saves it for
// the user. Later writes, edits and script runs inside a mode workspace, the
// bound project folder or the media output folder only add versions to it.
// Snapshots live under <plugin state>/artifacts/<id>/<v>.<ext>.
// Temp sessions are never recorded.
export const ARTIFACT_EXTS = new Set(['html', 'htm', 'md', 'markdown', 'svg', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'docx', 'pptx', 'xlsx', 'csv', 'tsv', 'mp4', 'mov', 'webm', 'm4v', 'mp3', 'm4a', 'wav', 'avif', 'bmp']);
export const LIMITS = Object.freeze({snapshotBytes: 20 * 1024 * 1024, versions: 50, totalBytes: 2 * 1024 * 1024 * 1024});
const KIND = {html: 'html', htm: 'html', md: 'doc', markdown: 'doc', pdf: 'doc', docx: 'doc', svg: 'image', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', pptx: 'slides', xlsx: 'sheet', csv: 'sheet', tsv: 'sheet',
  mp4: 'video', mov: 'video', webm: 'video', m4v: 'video', mp3: 'audio', m4a: 'audio', wav: 'audio', avif: 'image', bmp: 'image'};
// Source files and plain text are works only when explicitly delivered. Never
// start collecting arbitrary edits to a workspace's code or configuration.
const DELIVERY_TEXT = new Set('txt json js mjs cjs ts tsx jsx css scss py swift go rs rb c h cpp hpp java kt sql sh bash zsh yaml yml xml'.split(' '));
for (const ext of PREVIEW_TEXT) DELIVERY_TEXT.add(ext);
const deliveredType = ext => DELIVERY_TEXT.has(ext) || PREVIEW_FILES.has(ext);
export const KINDS = Object.freeze([...new Set(Object.values(KIND))]);
const BINARY_MIME = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', avif: 'image/avif', bmp: 'image/bmp',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif'};
const WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch', 'multi_edit', 'create', 'update']);
const COMMAND = /^(?:exec|exec_command|shell|shell_run|[a-z_]+_exec)$/i;
const MAKE_TOOLS = /^(?:image_generate|image_gen|generate_image|imagegen|video_generate|canvas|canvas_\w+)$/i;
// The kernel already attaches what these make to the reply.
const GENERATE_TOOLS = /^(?:image_generate|image_gen|generate_image|imagegen|video_generate)$/i;
const PATH_KEYS = ['path', 'file_path', 'filePath', 'target', 'destination', 'dest', 'outputPath', 'output_path', 'output'];

const extOf = file => path.extname(file).slice(1).toLowerCase();
export const kindOf = file => KIND[extOf(file)] || (deliveredType(extOf(file)) ? 'doc' : '');
export const isPlainText = file => DELIVERY_TEXT.has(extOf(file));
// Records from before works needed a handover: Biqi's own notes and plain text stay unlisted.
const AGENT_NOTE = /[\\/]\.openclaw(?:-[^\\/]+)?[\\/]workspace(?:-[^\\/]+)?[\\/](?:(?:AGENTS|SOUL|USER|IDENTITY|TOOLS|HEARTBEAT|BOOTSTRAP|MEMORY)\.md$|memory[\\/])/i;
const isFinished = file => ARTIFACT_EXTS.has(extOf(file)) && !AGENT_NOTE.test(file);
const inside = (root, target) => Boolean(root) && (target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
export function artifactId(file, platform = process.platform) {
  const normal = path.resolve(file);
  return createHash('sha1').update(platform === 'win32' || platform === 'darwin' ? normal.toLowerCase() : normal).digest('hex');
}

function strings(value, seen = new Set(), depth = 0) {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object' || depth > 6 || seen.has(value)) return [];
  seen.add(value);
  return Object.values(value).slice(0, 256).flatMap(item => strings(item, seen, depth + 1));
}

// Paths a tool call says it produced. Writers name the file in their params;
// generators hand it back somewhere in the result.
function computerOutput(event) {
  if (event.toolName !== 'computer' || !['run_steps', 'click', 'hotkey', 'press_key', ...OFFICE_TOOLS].includes(event.params?.action)) return '';
  const file = event.params?.outputFile;
  return typeof file === 'string' && file.length <= 1024 && (ARTIFACT_EXTS.has(extOf(file)) || DELIVERY_TEXT.has(extOf(file))) ? file : '';
}

// Watch only the declared GUI output in the tool's workspace. Never follow a
// replacement symlink or poll an arbitrary model-supplied path outside it.
export function prepareComputerSave(params, workspaceDir) {
  const raw = computerOutput({toolName:'computer', params});
  if (!raw || typeof workspaceDir !== 'string' || !path.isAbsolute(workspaceDir)) return;
  const root = resolvePath(workspaceDir, {});
  if (!root || raw !== raw.trim() || /[\0\r\n]/.test(raw) || /^(?:~|file:|[\\/]{2})/i.test(raw)) return;
  const file = path.resolve(root,raw);
  if (!inside(root,file) || file === root || path.basename(file).includes(':')) return;
  const pinned = resolvePath(file,{newFile:true});
  if (pinned !== file) return;
  function signature() {
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.nlink !== 1 || fs.realpathSync(file) !== pinned) return null;
      return st.size > 0 ? [st.size,st.mtimeMs,st.ctimeMs].join(':') : '';
    } catch (err) { return err.code === 'ENOENT' ? '' : null; }
  }
  const before = signature();
  if (before === null) return;
  return async (deadline, signal) => {
    // GUI applications can finish writing *after* the click returns. Poll
    // metadata only; no extra model request, input, driver call or screenshot.
    const until = Math.min(deadline, Date.now()+2200);
    let last, since;
    while (!signal?.aborted && Date.now() < until) {
      const value = signature();
      if (value === null) break;
      if (value !== last) { last = value; since = Date.now(); }
      if (value && value !== before && Date.now()-since >= 180) return value;
      await new Promise(resolve => setTimeout(resolve,Math.min(60,Math.max(0,until-Date.now()))));
    }
    return '';
  };
}

export function producedPaths(event = {}) {
  const name = String(event.toolName || event.name || '').toLowerCase();
  const params = event.params && typeof event.params === 'object' ? event.params : {};
  const found = [];
  const output = computerOutput(event);
  if (output) return [output];
  if (WRITE_TOOLS.has(name)) {
    for (const key of PATH_KEYS) if (typeof params[key] === 'string') found.push(params[key]);
    if (name === 'apply_patch') {
      for (const text of strings(params)) for (const m of text.matchAll(/^\*\*\* (?:Add File|Update File|Move to):\s*([^\r\n]+)/gm)) found.push(m[1].trim());
    }
  } else if (MAKE_TOOLS.test(name)) {
    for (const key of PATH_KEYS) if (typeof params[key] === 'string') found.push(params[key]);
    for (const text of strings(event.result)) {
      if (text.length > 8192) continue;
      found.push(text.trim().replace(/^MEDIA:\s*/i, ''));
      for (const m of text.matchAll(/(?:file:\/\/)?(?:~|[A-Za-z]:)?[\\/][^\s"'<>|*?`]+/g)) found.push(m[0].replace(/[),.;:\]}]+$/, ''));
    }
  } else return [];
  return [...new Set(found.filter(value => value && ARTIFACT_EXTS.has(extOf(value.replace(/[?#].*$/, '')))))];
}

function resolvePath(raw, {home, cwd, newFile = false}) {
  let value = String(raw || '').trim();
  if (!value || /[\0\r\n]/.test(value) || /^[\\/]{2}/.test(value)) return '';
  if (/^file:\/\/[^/]/i.test(value)) return '';
  if (/^file:\/\//i.test(value)) { try { value = fileURLToPath(value); } catch { return ''; } }
  else if (value === '~' || value.startsWith('~/')) value = path.join(home, value.slice(2));
  if (!path.isAbsolute(value)) {
    if (!cwd || !path.isAbsolute(cwd)) return '';
    value = path.resolve(cwd, value);
  }
  try {
    if (newFile) return path.join(fs.realpathSync(path.dirname(value)), path.basename(value));
    return fs.realpathSync(value);
  } catch { return ''; }
}

// Commands may only contribute named output candidates, never a directory crawl.
// Keep before/after stats so a command that only reads a file cannot publish it.
function commandPaths(event) {
  const paths = new Set();
  const params = event.params || {};
  for (const text of [params.command, params.cmd, ...strings(event.result)]) {
    if (typeof text !== 'string' || text.length > 65536) continue;
    for (const m of text.matchAll(/["'\x60]([^"'\x60\r\n]+)["'\x60]|[^\s"'<>|;=()\x60]+/g)) {
      const value = (m[1] || m[0]).replace(/^MEDIA:/i, '').replace(/[.,:，。]+$/, '');
      if (value.length < 2048 && ARTIFACT_EXTS.has(extOf(value))) paths.add(value);
      if (paths.size >= 40) return [...paths];
    }
  }
  return [...paths];
}

function stamp(file) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? [stat.size, stat.mtimeMs, stat.ctimeMs].join(':') : '';
  } catch { return ''; }
}

// Scripts on Windows often write UTF-16 or GBK; reading those as UTF-8 shows mojibake.
function decodeText(buffer) {
  const bom = buffer.length > 1 ? buffer.readUInt16BE(0) : 0;
  for (const encoding of bom === 0xfffe ? ['utf-16le'] : bom === 0xfeff ? ['utf-16be'] : ['utf-8', 'gb18030']) {
    try { return new TextDecoder(encoding, {fatal: true}).decode(buffer); } catch {}
  }
  return buffer.toString('utf8');
}

// A handed-over text file still has to be readable. Binary under a text name,
// bytes no encoding explains, and text that was already mis-decoded before it
// was saved (UTF-8 read as GBK or Latin-1) are not works.
const READABLE_TYPES = new Set([...DELIVERY_TEXT, 'md', 'markdown', 'csv', 'tsv', 'html', 'htm', 'svg']);
const SNIFF_BYTES = 256 * 1024;
// Characters that UTF-8 Chinese turns into when read as GBK; all rare in real text.
const GBK_MOJIBAKE = /[锛銆鈥鎴鐨鍛鏄鍙涓浠鍚璁鐩瀹绗妫]/g;
const LATIN_MOJIBAKE = /[äåæçèé][\u0080-\u00bf\u0152-\u0192\u02c6-\u02dc\u2013-\u2122]{2}|[ÂÃ][\u0080-\u00bf]|â€./g;

export function looksGarbledText(text) {
  const body = String(text).replace(/\s+/g, '');
  const share = (pattern, width = 1) => {
    const count = (body.match(pattern) || []).length;
    return {count, ratio: count * width / (body.length || 1)};
  };
  const over = ({count, ratio}, least, limit) => count >= least && ratio > limit;
  return over(share(/\ufffd/g), 4, 0.01)
    || over(share(/[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/g), 4, 0.02)
    || over(share(/锟斤拷|烫烫烫烫|屯屯屯屯/g, 3), 2, 0.02)
    || over(share(GBK_MOJIBAKE), 5, 0.06)
    || over(share(LATIN_MOJIBAKE, 2), 5, 0.15);
}

export function isGarbled(file, ext = extOf(file)) {
  if (!READABLE_TYPES.has(ext)) return false;
  let buffer;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      buffer = Buffer.alloc(Math.min(SNIFF_BYTES, fs.fstatSync(fd).size));
      buffer = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0));
    } finally { fs.closeSync(fd); }
  } catch { return false; }
  const bom = buffer.length > 1 ? buffer.readUInt16BE(0) : 0;
  const wide = bom === 0xfffe || bom === 0xfeff;
  if (!wide && buffer.includes(0)) return true;
  for (const encoding of wide ? [bom === 0xfffe ? 'utf-16le' : 'utf-16be'] : ['utf-8', 'gb18030']) {
    // stream: a character cut by the sniff limit is not an error.
    try { return looksGarbledText(new TextDecoder(encoding, {fatal: true}).decode(buffer, {stream: true})); } catch {}
  }
  return true;
}

function hashFile(file) {
  const hash = createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let read;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

export class ArtifactStore {
  constructor(root, {now = Date.now, limits = LIMITS, platform = process.platform} = {}) {
    this.root = root;
    this.file = path.join(root, 'index.json');
    this.now = now;
    this.limits = {...LIMITS, ...limits};
    this.platform = platform;
    this.cache = null;
    this.readable = new Map();
  }
  load() {
    if (this.cache) return this.cache;
    let data = {};
    try { data = readSessionJson(this.file); } catch { data = {}; }
    this.cache = {items: data.items && typeof data.items === 'object' ? data.items : {}};
    return this.cache;
  }
  save() { writeSessionJson(this.file, this.cache); }
  snapshotPath(id, v, ext) { return path.join(this.root, id, `${v}.${ext}`); }

  has(file) { return Boolean(this.load().items[artifactId(file, this.platform)]); }

  // source 'script' = files a command happened to change; never a new work.
  recordDelivery({files, sessionKey, runId, source = 'delivery'}) {
    if (!agentOf(sessionKey) || isTempKey(sessionKey)) return;
    const handed = source === 'delivery';
    const works = files.filter(file => (ARTIFACT_EXTS.has(extOf(file)) || deliveredType(extOf(file))) && (handed || this.has(file)));
    for (const file of works.slice(0, 20)) this.record({file, sessionKey, runId, source: handed ? 'delivery' : 'tool'});
  }

  // One produced file → maybe one new version. Returns the item, or null when
  // the file is not an artifact. Unchanged content adds no version.
  record({file, sessionKey = '', runId = '', source = 'tool'}) {
    if (!file) return null;
    if (!ARTIFACT_EXTS.has(extOf(file)) &&
        !(['delivery', 'restore'].includes(source) && deliveredType(extOf(file)))) return null;
    let stat;
    try { stat = fs.statSync(file); } catch { return null; }
    if (!stat.isFile() || isGarbled(file)) return null;
    const id = artifactId(file, this.platform);
    const data = this.load();
    const sha256 = hashFile(file);
    const ts = this.now();
    let item = data.items[id];
    if (!item) {
      item = {id, path: file, kind: kindOf(file), title: path.basename(file), sessionKey, mode: agentOf(sessionKey) || '', runId, createdAt: ts, updatedAt: ts, versions: []};
      data.items[id] = item;
    }
    const last = item.versions.at(-1);
    const handedOver = source === 'delivery' && !item.delivered;
    if (handedOver) item.delivered = true;
    if (last && last.sha256 === sha256) { if (handedOver) this.save(); return item; }
    const v = (last?.v || 0) + 1;
    let snapshot = null;
    if (stat.size <= this.limits.snapshotBytes) {
      snapshot = this.snapshotPath(id, v, extOf(file));
      fs.mkdirSync(path.dirname(snapshot), {recursive: true, mode: 0o700});
      fs.copyFileSync(file, snapshot);
    }
    const account = phoneTasksFor(path.dirname(this.root))?.account();
    item.versions.push({v, ts, size: stat.size, sha256, snapshot, runId, sessionKey, source,
      ...(account ? {account} : {})});
    item.path = file;
    item.updatedAt = ts;
    if (runId) item.runId = runId;
    if (sessionKey) { item.sessionKey = sessionKey; item.mode = agentOf(sessionKey) || item.mode; }
    this.prune(item);
    this.save();
    return item;
  }

  dropVersion(item, index) {
    const [gone] = item.versions.splice(index, 1);
    if (gone?.snapshot) { try { fs.rmSync(gone.snapshot, {force: true}); } catch {} }
  }
  // Records made before the readability rule may point at garbled files. Judge
  // what the library would open: the latest copy, once per content.
  opens(item) {
    const latest = item.versions.at(-1) || {};
    const key = `${item.id}:${latest.sha256}`;
    let ok = this.readable.get(key);
    if (ok === undefined) {
      const file = latest.snapshot && fs.existsSync(latest.snapshot) ? latest.snapshot : item.path;
      ok = !isGarbled(file, extOf(item.path));
      this.readable.set(key, ok);
      if (this.readable.size > 5000) this.readable.delete(this.readable.keys().next().value);
    }
    return ok;
  }

  // ≤ 50 versions per artifact; ≤ 2 GB of snapshots overall, oldest first.
  // The newest version of any artifact is never removed.
  prune(touched) {
    while (touched && touched.versions.length > this.limits.versions) this.dropVersion(touched, 0);
    const items = Object.values(this.load().items);
    let total = 0;
    for (const item of items) for (const version of item.versions) if (version.snapshot) total += version.size || 0;
    if (total <= this.limits.totalBytes) return;
    const candidates = [];
    for (const item of items) item.versions.forEach((version, index) => {
      if (index < item.versions.length - 1) candidates.push({item, version});
    });
    candidates.sort((a, b) => a.version.ts - b.version.ts || a.version.v - b.version.v);
    for (const {item, version} of candidates) {
      if (total <= this.limits.totalBytes) break;
      const index = item.versions.indexOf(version);
      if (index < 0 || index === item.versions.length - 1) continue;
      total -= version.snapshot ? version.size || 0 : 0;
      this.dropVersion(item, index);
    }
  }

  view(item) {
    if (!item) return null;
    const latest = item.versions.at(-1) || {};
    let exists = false;
    try { exists = fs.statSync(item.path).isFile(); } catch {}
    return {
      id: item.id, path: item.path, kind: item.kind, title: item.title, sessionKey: item.sessionKey, mode: item.mode,
      runId: item.runId, createdAt: item.createdAt, updatedAt: item.updatedAt, exists,
      size: latest.size || 0, version: latest.v || 0, total: item.versions.length,
      versions: item.versions.map(({v, ts, size, runId, source, sessionKey, snapshot}) => ({v, ts, size, runId, source, sessionKey, snapshot: Boolean(snapshot)})),
    };
  }
  list({mode, query, kind, sessionKey, runId, limit = 60, cursor} = {}) {
    const agent = mode && mode !== 'all' ? agentForMode(mode) || String(mode) : '';
    const needle = String(query || '').trim().toLowerCase();
    let items = Object.values(this.load().items)
      // Junk collected earlier stays on disk and in the index, just unlisted.
      .filter(item => item.delivered || isFinished(item.path))
      .filter(item => !agent || item.mode === agent)
      .filter(item => !kind || kind === 'all' || item.kind === kind)
      .filter(item => !sessionKey || item.sessionKey === sessionKey || item.versions.some(v => v.sessionKey === sessionKey))
      .filter(item => !runId || item.runId === runId || item.versions.some(v => v.runId === runId))
      .filter(item => !needle || item.title.toLowerCase().includes(needle) || item.path.toLowerCase().includes(needle))
      .filter(item => this.opens(item))
      .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
    const start = Math.max(0, Number.parseInt(cursor, 10) || 0);
    const size = Math.max(1, Math.min(200, Number(limit) || 60));
    const page = items.slice(start, start + size).map(item => this.view(item));
    return {ok: true, items: page, cursor: start + size < items.length ? String(start + size) : null};
  }
  item(id) {
    const items = this.load().items;
    const item = typeof id === 'string' && Object.hasOwn(items, id) && items[id];
    if (!item || item.id !== id) throw new Error('作品库里没有这件作品');
    return item;
  }
  get(id) { return {ok: true, item: this.view(this.item(id))}; }
  versionPath(id, v) {
    const item = this.item(id);
    const version = item.versions.find(entry => entry.v === Number(v));
    if (!version) throw new Error('没有这个版本');
    if (version.snapshot && fs.existsSync(version.snapshot)) return {ok: true, path: version.snapshot};
    if (version === item.versions.at(-1) && fs.existsSync(item.path)) return {ok: true, path: item.path};
    throw new Error('这个版本太大，没有存副本');
  }
  restore(id, v, {sessionKey = ''} = {}) {
    const item = this.item(id);
    const version = item.versions.find(entry => entry.v === Number(v));
    if (!version) throw new Error('没有这个版本');
    if (!version.snapshot || !fs.existsSync(version.snapshot)) throw new Error('这个版本太大，没有存副本，不能恢复');
    fs.mkdirSync(path.dirname(item.path), {recursive: true});
    const temporary = `${item.path}.pinkie-restore-${process.pid}-${Date.now()}`;
    fs.copyFileSync(version.snapshot, temporary);
    fs.renameSync(temporary, item.path);
    // A restore is itself a new version, even when it equals an older one.
    const last = item.versions.at(-1);
    if (last && last.sha256 === version.sha256) return {ok: true, v: last.v};
    const updated = this.record({file: item.path, sessionKey: sessionKey || item.sessionKey, runId: '', source: 'restore'});
    return {ok: true, v: updated?.versions.at(-1)?.v || last?.v || 0};
  }
  // Send large previews in bounded chunks. Every request addresses an indexed
  // version, never a filesystem path supplied by the renderer.
  read(id, v, offset = 0) {
    const item = this.item(id);
    const version = v ? item.versions.find(entry => entry.v === Number(v)) : item.versions.at(-1);
    if (!version) throw new Error('没有这个版本');
    const snapshot = version.snapshot && fs.existsSync(version.snapshot) ? version.snapshot : '';
    const file = snapshot || (version === item.versions.at(-1) ? item.path : '');
    if (!file || !fs.existsSync(file)) throw new Error('这个版本没有存副本');
    const ext = extOf(item.path);
    const expected = snapshot ? path.join(fs.realpathSync.native(this.root), id, `${version.v}.${ext}`) : file;
    const actual = snapshot ? fs.realpathSync.native(file) : fs.realpathSync(file);
    if (artifactId(actual, this.platform) !== artifactId(expected, this.platform)) throw new Error('原文件位置已变化');
    const size = fs.statSync(file).size;
    const text = DELIVERY_TEXT.has(ext) || ['html', 'htm', 'md', 'markdown', 'csv', 'tsv', 'svg'].includes(ext);
    const limit = text ? 1024 * 1024 : 64 * 1024 * 1024;
    if (size > limit) return {ok: true, tooLarge: true, size, v: version.v};
    if (!text && !BINARY_MIME[ext] && !PREVIEW_FILES.has(ext)) return {ok: true, unsupported: true, size, v: version.v};
    if (!Number.isSafeInteger(offset) || offset < 0 || (offset && (text || offset >= size))) throw new Error('预览位置无效');
    const buffer = Buffer.alloc(text ? size : Math.min(384 * 1024, size - offset));
    const fd = fs.openSync(file, 'r');
    try {
      if (fs.readSync(fd, buffer, 0, buffer.length, offset) !== buffer.length) throw new Error('文件已变化，请重新打开');
    } finally { fs.closeSync(fd); }
    const next = offset + buffer.length;
    return text
      ? {ok: true, v: version.v, size, mime: ext === 'svg' ? 'image/svg+xml' : 'text/plain', encoding: 'utf8', data: decodeText(buffer)}
      : {ok: true, v: version.v, size, mime: BINARY_MIME[ext] || 'application/octet-stream', ...(next < size ? {next} : {}), encoding: 'base64', data: buffer.toString('base64')};
  }
  async inspect({id, v, entry, offset}) {
    const item = this.item(id);
    const version = v == null ? item.versions.at(-1) : item.versions.find(row => row.v === Number(v));
    if (!version) throw new Error('没有这个版本');
    const file = this.versionPath(item.id, version.v).path;
    const ext = extOf(item.path);
    const expected = file === version.snapshot ? path.join(fs.realpathSync.native(this.root), item.id, `${version.v}.${ext}`) : item.path;
    if (artifactId(fs.realpathSync.native(file), this.platform) !== artifactId(expected, this.platform)) throw new Error('原文件位置已变化');
    if (typeof entry !== 'undefined' && (typeof entry !== 'string' || entry.length > 512)) throw new Error('无效的文件名');
    if (offset !== undefined && (!Number.isSafeInteger(offset) || offset < 0)) throw new Error('预览位置无效');
    return inspectArtifact({file, ext, entry, offset, size:version.size, sha256:version.sha256});
  }
  rename(id, title) {
    const item = this.item(id);
    if (typeof title !== 'string' || !title.trim() || title.length > 180 || /[\p{Cc}\p{Cf}]/u.test(title)) throw new Error('请换个作品名称');
    item.title = title.trim();
    this.save();
    return this.get(id);
  }
  remove(id) {
    const data = this.load();
    const item = data.items[String(id || '')];
    if (!item) return {ok: true};
    delete data.items[item.id];
    this.save();
    try { fs.rmSync(path.join(this.root, item.id), {recursive: true, force: true}); } catch {}
    return {ok: true};
  }
}

// Folders whose files count as artifacts for one tool call.
export function artifactRoots(ctx = {}, {stateDir = openclawStateDir(), bindings = () => ({}), home = os.homedir()} = {}) {
  const roots = new Set();
  const add = dir => { if (dir && path.isAbsolute(dir)) { try { roots.add(fs.realpathSync(dir)); } catch {} } };
  add(ctx.workspaceDir || ctx.workspace);
  add(path.join(stateDir, 'media'));
  try { for (const name of fs.readdirSync(stateDir)) if (name === 'workspace' || name.startsWith('workspace-')) add(path.join(stateDir, name)); } catch {}
  const bound = bindings()?.[String(ctx.sessionKey || '')];
  if (bound?.root) add(bound.root);
  return [...roots];
}

const STORE_INSTANCES = Symbol.for('pinkie.artifacts.instances');
export function registerArtifacts(api, {root, phoneAllowed, stateDir = openclawStateDir(), bindingsFile = '', home = os.homedir(), workspaceFor} = {}) {
  const shared = globalThis[STORE_INSTANCES] ??= new Map();
  if (!shared.has(root)) shared.set(root, new ArtifactStore(root));
  const store = shared.get(root);
  if (phoneAllowed) registerPhoneDesk(api, store, phoneAllowed);
  const bindings = () => { if (!bindingsFile) return {}; try { return readSessionJson(bindingsFile); } catch { return {}; } };
  const method = (name, fn) => registerSessionMethod(api, name, async params => {
    try { return await fn(params || {}); } catch (error) { return {ok: false, error: error.message}; }
  });
  method('pinkie.artifacts.list', params => store.list(params));
  method('pinkie.artifacts.get', ({id}) => store.get(id));
  method('pinkie.artifacts.version', ({id, v}) => store.versionPath(id, v));
  method('pinkie.artifacts.restore', ({id, v, key}) => store.restore(id, v, {sessionKey: key}));
  method('pinkie.artifacts.inspect', params => store.inspect(params));
  method('pinkie.artifacts.rename', ({id, title}) => store.rename(id, title));
  method('pinkie.artifacts.remove', ({id}) => store.remove(id));
  method('pinkie.artifacts.read', ({id, v, offset}) => store.read(id, v, offset));
  // after_tool_call's ctx carries no workspace; remember the one the tool
  // started with, and fall back to the agent's configured workspace.
  const started = new Map();
  const agentDir = workspaceFor || (agentId => { try { return agentWorkspace(runtimeConfig(api), agentId, {home}); } catch { return ''; } });
  api.on?.('before_tool_call', (event, ctx = {}) => {
    const id = String(event?.toolCallId || ctx.toolCallId || '');
    const command = COMMAND.test(event.toolName || event.name);
    if (!id || (!command && !MAKE_TOOLS.test(event.toolName || event.name) && !producedPaths(event).length)) return;
    const key = ctx.sessionKey || event.sessionKey || '';
    if (!agentOf(key) || isTempKey(key)) return;
    const dir = ctx.workspaceDir || ctx.workspace || agentDir(agentOf(key));
    const cwd = event.params?.cwd || event.params?.workdir || bindings()[key]?.root || dir;
    const before = new Map();
    const output = computerOutput(event);
    if (output) {
      // Pin the destination before the click. An alias to an existing file or
      // another agent's workspace is not a save by this phone session.
      const file = resolvePath(output, {home, cwd, newFile:true});
      const own = [dir, bindings()[key]?.root].filter(Boolean);
      if (!file || !own.some(root => inside(resolvePath(root, {home}), file))) return;
      before.set(output, {file, stamp:stamp(file)});
    } else if (command) {
      const roots = artifactRoots({...ctx, workspaceDir: dir}, {stateDir, bindings, home});
      for (const raw of commandPaths(event)) {
        const file = resolvePath(raw, {home, cwd});
        before.set(raw, file && roots.some(root => inside(root, file)) ? stamp(file) : '');
      }
    }
    started.set(id, {dir, key, cwd, before, at: Date.now()});
    if (started.size > 500) started.delete(started.keys().next().value);
  }, {priority: -10890});
  api.on?.('after_tool_call', (event, ctx = {}) => {
    try {
      const callId = String(event.toolCallId || ctx.toolCallId || '');
      const start = started.get(callId);
      started.delete(callId);
      const sessionKey = String(ctx.sessionKey || event?.sessionKey || start?.key || '');
      if (start && start.key !== sessionKey) return;
      if (!agentOf(sessionKey) || isTempKey(sessionKey)) return;
      if (event?.error || event?.result?.isError === true) return;
      const command = COMMAND.test(event.toolName || event.name);
      if (command && (!start || event.result?.details?.exitCode > 0 || event.result?.exitCode > 0)) return;
      const raws = command ? [...new Set([...start.before.keys(), ...commandPaths(event)])] : producedPaths(event);
      if (!raws.length) return;
      const params = event.params && typeof event.params === 'object' ? event.params : {};
      const binding = bindings()[sessionKey];
      const workspaceDir = ctx.workspaceDir || ctx.workspace || start?.dir || agentDir(agentOf(sessionKey));
      const cwd = String(params.cwd || params.workdir || start?.cwd || binding?.root || workspaceDir || '');
      const roots = artifactRoots({...ctx, workspaceDir}, {stateDir, bindings, home});
      const runId = String(ctx.runId || event.runId || '');
      for (const raw of raws.slice(0, 20)) {
        const file = resolvePath(raw, {home, cwd});
        if (!file || !roots.some(dir => inside(dir, file))) continue;
        if (event.toolName === 'computer') {
          const target = start?.before.get(raw);
          const current = stamp(file);
          if (!target || file !== target.file || !current || current === target.stamp) continue;
          const receipt = event.result?.details?.saveStamp;
          if (receipt !== undefined && receipt !== current) continue;
        }
        if (command) {
          if (start.before.has(raw) ? stamp(file) === start.before.get(raw) : fs.statSync(file).mtimeMs < start.at) continue;
        }
        // Only a generated image/video or a save done for the user starts a work.
        const handed = event.toolName === 'computer' || GENERATE_TOOLS.test(event.toolName || event.name);
        if (!handed && !store.has(file)) continue;
        store.record({file, sessionKey, runId, source: handed ? 'delivery' : 'tool'});
      }
    } catch (error) {
      api.logger?.warn?.(`[artifacts] record failed: ${error.code || 'error'}`);
    }
  }, {priority: -10890});
  return store;
}

// The phone never receives paths or the desktop's administrative restore/remove methods.
// Read a pinned snapshot (not versionPath's live-file fallback), even if the original changes.
const DESK_TURNS_SLOT = Symbol.for('pinkie.phoneDeskTurns');
function sharedDeskTurns(root, slot = globalThis) {
  const bucket = slot[DESK_TURNS_SLOT] ||= new Map();
  const key = path.resolve(String(root || ''));
  let turns = bucket.get(key);
  if (!turns) { turns = new Map(); bucket.set(key, turns); }
  return turns;
}

// A successful report can publish only explicitly named, unambiguous files
// attributed to that exact delegated run. A tool write alone is not a grant.
function deliveredVersions(store, session, run, report, who) {
  const names = new Set();
  for (const line of String(report).split(/\r?\n/)) {
    const name = /^交付文件[：:]\s*([^/\\\p{Cc}]{1,255})$/u.exec(line.trim())?.[1]?.trim();
    if (name) names.add(name);
    if (names.size >= 20) break;
  }
  if (!names.size) return [];
  const matches = new Map();
  for (const item of Object.values(store.load().items)) {
    const title = path.basename(item.title);
    if (!names.has(title)) continue;
    const version = item.versions.findLast(v=>v.sessionKey===session && v.runId===run && v.account===who);
    if (!version) continue;
    matches.set(title, matches.has(title) ? null : {id:item.id,v:version.v,sha:version.sha256});
  }
  return [...matches.values()].filter(Boolean);
}

function registerPhoneDesk(api, store, allowed) {
  const root = path.dirname(store.root);
  registerPhoneOutputs(root,(...args)=>deliveredVersions(store,...args));
  function view(session, withUsage = true) {
    const book = phoneTasksFor(root), account = book?.account();
    const ctx = book?.forSession(session,withUsage);
    return {
      account, tracks:ctx?.taskFor, usageFor:ctx?.usageFor, usage:ctx?.usage,
      visible(item, version) {
        if (version.account && version.account !== account) return false;
        return version.sessionKey === session || Boolean(ctx?.match(item,version));
      },
    };
  }
  const visible = key => Boolean(agentOf(key)) && !isTempKey(key) && !isPersona(key)
    && !isInternalSessionKey(key) && !/:(cron|heartbeat|internal|hook|acp):/i.test(key);
  // Gateway RPC handlers and agent runtime hooks load this plugin in separate
  // instances within the same process; share the volatile turn table by state root.
  const turns = sharedDeskTurns(store.root);
  const phase = (name, action) => {
    if (name === 'computer') {
      if (action === 'sheet_compare') return '正在按编号核对两张表';
      if (action === 'sheet_fill') return '正在检查空白字段和冲突';
      if (action === 'sheet_move') return '正在核对表格行顺序';
      if (action === 'chat_sheet') return '正在把聊天文本整理成表格';
      if (action === 'sheet_drafts') return '正在逐行核对并生成草稿';
      if (/^get_(window|desktop)_state$/.test(action)) return '查看电脑画面';
      if (/^(set_value|type_text)$/.test(action)) return '填写内容';
    }
    if (name === 'app_browser') return '查看内置浏览器';
    if (['computer','computer_flow','browser','desktop'].includes(name)) return '操作电脑';
    if (COMMAND.test(name)) return '执行命令';
    if (WRITE_TOOLS.has(name)) return '写入文件';
    return '使用工具';
  };
  // Volatile, scoped to one session and run. No prompts, command arguments or screenshots.
  function observe(hook, update) {
    api.on?.(hook, (event = {}, ctx = {}) => {
      const session = ctx.sessionKey || event.sessionKey;
      const id = ctx.runId || event.runId;
      if (!visible(session) || typeof id !== 'string' || !id || id.length > 200) return;
      const key = JSON.stringify([session, id]);
      const row = turns.get(key) || {session, id, account:phoneTasksFor(root)?.account(), state: 'running', since: Date.now(), steps: 0, failed: 0, stage: '整理思路'};
      if (row.state !== 'running') return;
      update(row, event);
      row.at = Date.now();
      turns.delete(key);
      turns.set(key, row);
      if (turns.size > 160) turns.delete(turns.keys().next().value);
    });
  }
  observe('before_agent_run', () => {});
  observe('before_tool_call', (row, event) => {
    const label = phase(event.toolName, event.params?.action);
    row.stage = computerOutput(event) && label === '操作电脑' ? '保存并核对文件' : label;
    row.action = row.stage;
  });
  observe('after_tool_call', (row, event) => {
    if (event.error || event.result?.isError || event.result?.details?.exitCode > 0) row.failed++;
    else row.steps++;
    row.stage = event.toolName !== 'computer' ? '整理结果'
      : event.error || event.result?.isError ? '操作未完成，检查结果'
      : event.result?.details?.preview === true && OFFICE_TOOLS.includes(event.params?.action) ? '表格预检完成，未生成文件'
      : event.result?.details?.verified === true && OFFICE_TOOLS.includes(event.params?.action)
        ? !event.result.details.created ? '文件相同，未重复生成'
          : event.params.action === 'ppt' ? '已保存并回读演示文稿' : event.params.action === 'sheet_drafts' ? '草稿已生成，未发送' : '已生成并核对表格'
      : row.action === '保存并核对文件' ? (event.result?.details?.saveStamp ? '已检测到文件更新' : '核对文件状态')
      : row.action === '查看电脑画面' ? '已查看画面，分析下一步'
      : row.action === '填写内容' ? '已填写，等待下一步' : '检查操作结果';
  });
  observe('agent_end', (row, event) => {
    row.state = event.success === true ? 'done' : 'stopped';
    row.stage = row.state === 'done' ? '本轮已结束' : '本轮中断';
  });

  function expose(name, handler) {
    api.registerGatewayMethod('pinkie.phone.' + name, async ({params, respond, client}) => {
      try {
        if (!allowed() || !client?.connect?.device?.id || !['openclaw-ios','openclaw-android'].includes(client.connect.client?.id)
            || !visible(params?.session))
          return respond(false, undefined, {code:'INVALID_REQUEST', message:'请检查配对和电脑端的手机访问开关。'});
        const value = await handler(params);
        respond(true, value);
      } catch {
        respond(false, undefined, {code:'INVALID_REQUEST', message:'暂时无法读取，请刷新作品列表。'});
      }
    }, {scope:'operator.approvals'});
  }

  expose('desk', ({session, deliveryVersions}) => {
    const files = [], access = view(session);
    const history = deliveryVersions === true && Boolean(access.usageFor);
    for (const item of Object.values(store.load().items)) {
      // Older clients key their lists by artifact id alone. A newer client
      // can show separate grants for successive revisions of a single path.
      let direct = false;
      for (let i = item.versions.length - 1; i >= 0; --i) {
        const version = item.versions[i];
        if (!access.visible(item,version)) continue;
        // Junk recorded before the readability rule stays off the phone too.
        if (!store.opens(item)) break;
        if (version.sessionKey === session) {
          if (direct) continue;
          direct = true;
        }
        files.push({item,version});
        if (!history) break;
      }
    }
    const selected = files.sort((a,b) => b.version.ts - a.version.ts || b.version.v - a.version.v).slice(0,60);
    const latest = selected.map(({item,version}) => ({
      id:item.id, title:path.basename(item.title), kind:item.kind, size:version.size,
      v:version.v, at:version.ts, run:version.runId || '', sha:version.sha256,
      ready:Boolean(version.snapshot && version.size > 0 && version.size <= LIMITS.snapshotBytes && fs.existsSync(version.snapshot)),
    }));
    // The ledger includes the phone, its workers and the final summary.
    // Only the newest visible row for each task carries its whole-task total.
    const labelled = new Set();
    const tasks = [...turns.values()].reverse()
      .filter(row => (!row.account || row.account === access.account)
        && (row.session === session || access.tracks?.(row.session,row.id)))
      .slice(0, 20).map(({session: key, account, action, ...row}) => {
        const usage = access.usageFor?.(key,row.id);
        if (usage && !labelled.has(usage.id)) {
          labelled.add(usage.id);
          row.taskUsage = usage;
        }
        // Avoid indistinguishable "done" rows without retaining user prompts.
        const file = latest.find(item => item.run === row.id);
        if (row.state !== 'running') {
          const label = file?.title || action || '对话';
          row.stage = label + (row.state === 'done' ? ' · 已结束' : ' · 中断');
        } else if (Date.now() - row.at > 30 * 60_000) {
          row.stage = '进度长时间未更新';
          row.state = 'unknown';
        }
        return row;
      });
    // Live activity is volatile. After a restart reconstruct only confirmed
    // deliveries, not a claim that unfinished jobs have stopped or succeeded.
    if (history) for (const {item,version} of selected) {
      if (tasks.length >= 20) break;
      const id = version.runId;
      if (version.sessionKey === session || !id || tasks.some(row => row.id === id)) continue;
      const usage = access.usageFor(version.sessionKey,id);
      if (!usage) continue;
      tasks.push({id, state:'done', restored:true, since:version.ts, at:version.ts, steps:0, failed:0,
        stage:path.basename(item.title) + ' · 已交付版本 ' + version.v,
        ...(!labelled.has(usage.id) ? {taskUsage:usage} : {})});
      labelled.add(usage.id);
    }
    return {tasks, files:latest, ...(access.usage ? {usage:access.usage} : {})};
  });
  expose('chunk', async ({session, id, v, offset}) => {
    if (typeof id !== 'string' || !/^[a-f0-9]{40}$/.test(id) || !Number.isSafeInteger(v) || v < 1) throw Error();
    const item = store.item(id);
    const version = item.versions.find(entry => entry.v === v);
    const access = view(session,false);
    if (!version || !access.visible(item,version)) throw Error();
    if (!version?.snapshot || version.size > LIMITS.snapshotBytes || !Number.isSafeInteger(offset)
        || offset < 0 || offset >= version.size) throw Error();
    const file = store.snapshotPath(id, v, extOf(item.path));
    const expected = path.join(await fs.promises.realpath(store.root), id, `${v}.${extOf(item.path)}`);
    if (file !== version.snapshot || artifactId(await fs.promises.realpath(file), store.platform) !== artifactId(expected, store.platform)) throw Error();
    const fd = await fs.promises.open(file, 'r');
    try {
      const stat = await fd.stat();
      if (!stat.isFile() || stat.size !== version.size) throw Error();
      const bytes = Buffer.alloc(Math.min(stat.size - offset, 256 * 1024));
      if ((await fd.read(bytes, 0, bytes.length, offset)).bytesRead !== bytes.length) throw Error();
      if (!allowed() || access.account !== phoneTasksFor(root)?.account()) throw Error();
      return {offset, data:bytes.toString('base64')};
    } finally { await fd.close(); }
  });
}

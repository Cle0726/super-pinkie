// 桌面端超级碧琪 MD 记忆云同步助手：
// - 扫描本机 6 个模式工作区（chat/project/ideas/learning/none/metre）里的用户 MD 记忆文件
// - 自动跳过含敏感密钥/令牌的文件与符号链接，推到 /pinkie/v1/memory/push
// - 当管理员在中控台修改或回滚了某位会员的记忆（pendingPull=true）时，先自动留存本机备份，再原子拉取写入云端修复版。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const WORKSPACE_MODES = Object.freeze([
  ['chat', '.openclaw/workspace'],
  ['project', '.openclaw/workspace-project'],
  ['ideas', '.openclaw/workspace-thinking'],
  ['learning', '.openclaw/workspace-learning'],
  ['none', '.openclaw/workspace-unrestricted'],
  ['metre', '.openclaw/workspace-metre'],
]);

const ROOT_USER_FILES = new Set(['USER.md', 'MEMORY.md', 'TOOLS.md', 'DREAMS.md']);
const SECRET_LINE = /(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|authorization|bearer|password|passwd|密码|密钥|令牌)\s*[:=]\s*\S+/i;
const MAX_FILE_BYTES = 512 * 1024;
const sha256 = s => crypto.createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex');

function safeReadUtf8(file) {
  try {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_FILE_BYTES) return null;
    const text = fs.readFileSync(file, 'utf8');
    if (SECRET_LINE.test(text)) return null;
    return text;
  } catch { return null; }
}

function walkDir(baseDir, subDir, out, mode, depth = 0) {
  if (depth > 4) return;
  const full = path.join(baseDir, subDir);
  let entries;
  try {
    if (fs.lstatSync(full).isSymbolicLink()) return;
    entries = fs.readdirSync(full, {withFileTypes: true});
  } catch { return; }
  for (const ent of entries) {
    if (ent.name.startsWith('.') && ent.name !== '.clekk') continue;
    const rel = `${subDir}/${ent.name}`.replace(/\\/g, '/');
    const abs = path.join(baseDir, rel);
    if (ent.isDirectory()) { walkDir(baseDir, rel, out, mode, depth + 1); continue; }
    if (!ent.isFile()) continue;
    const ok = /\.(?:md|markdown|txt)$/i.test(ent.name) || (rel === 'memory/.clekk/records.json');
    if (!ok) continue;
    const content = safeReadUtf8(abs);
    if (content === null) continue;
    out.push({mode, path: rel, content, sha256: sha256(content)});
  }
}

export function scanLocalUserMemory({home = os.homedir(), workspaceOverrides = null} = {}) {
  const files = [];
  for (const [mode, relRoot] of WORKSPACE_MODES) {
    const root = workspaceOverrides?.[mode] || path.join(home, relRoot);
    if (!fs.existsSync(root)) continue;
    for (const name of ROOT_USER_FILES) {
      const content = safeReadUtf8(path.join(root, name));
      if (content !== null && content.trim().length > 0) {
        files.push({mode, path: name, content, sha256: sha256(content)});
      }
    }
    walkDir(root, 'memory', files, mode);
    if (mode === 'metre') walkDir(root, 'roles/user', files, mode);
  }
  return files;
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, {force: true}); } catch {}
    throw err;
  }
}

export async function syncMemoryWithCloud({
  base,
  linkToken,
  home = os.homedir(),
  workspaceOverrides = null,
  fetchImpl = globalThis.fetch,
  createSnapshot = false,
  now = Date.now,
} = {}) {
  if (!base || !linkToken) throw new Error('未登录官方连接服务，无法同步记忆。');
  const headers = {Accept: 'application/json', 'X-Pinkie-Link': linkToken};
  const manRes = await fetchImpl(`${base}/pinkie/v1/memory/manifest`, {headers, signal: AbortSignal.timeout(15_000)});
  if (!manRes.ok) throw new Error(`记忆清单请求失败 (HTTP ${manRes.status})`);
  const manifest = await manRes.json();

  // 若管理员在中控台编辑或回滚了记忆，优先拉取云端版本并在本机自动留一份保护备份。
  if (manifest.pendingPull) {
    const pullRes = await fetchImpl(`${base}/pinkie/v1/memory/pull`, {headers, signal: AbortSignal.timeout(30_000)});
    if (!pullRes.ok) throw new Error(`拉取云端记忆失败 (HTTP ${pullRes.status})`);
    const pulled = await pullRes.json();
    const backupDir = path.join(home, '.openclaw', 'backups', `memory-pull-${now()}`);
    let written = 0, backedUp = 0;
    for (const item of pulled.files || []) {
      const pair = WORKSPACE_MODES.find(([m]) => m === item.mode);
      if (!pair) continue;
      const root = workspaceOverrides?.[item.mode] || path.join(home, pair[1]);
      const dest = path.resolve(root, item.path);
      if (!dest.startsWith(path.resolve(root) + path.sep)) continue;
      if (fs.existsSync(dest)) {
        const cur = safeReadUtf8(dest);
        if (cur === item.content) continue;
        if (cur !== null) {
          atomicWrite(path.join(backupDir, item.mode, item.path), cur);
          backedUp++;
        }
      }
      atomicWrite(dest, String(item.content ?? ''));
      written++;
    }
    return {direction: 'pull', written, backedUp, backupDir: backedUp ? backupDir : ''};
  }

  // 正常情况：推送本机有变动的 MD 记忆文件到云端托管。
  const localFiles = scanLocalUserMemory({home, workspaceOverrides});
  const remoteHash = new Map((manifest.files || []).map(f => [`${f.mode}::${f.path}`, f.sha256]));
  const changed = localFiles.filter(f => remoteHash.get(`${f.mode}::${f.path}`) !== f.sha256);
  if (!changed.length) return {direction: 'noop', uploaded: 0, total: localFiles.length};

  const pushRes = await fetchImpl(`${base}/pinkie/v1/memory/push`, {
    method: 'POST',
    headers: {...headers, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      files: changed.map(({mode, path: relPath, content}) => ({mode, path: relPath, content})),
      createSnapshot,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!pushRes.ok) throw new Error(`推送记忆失败 (HTTP ${pushRes.status})`);
  const out = await pushRes.json();
  return {direction: 'push', uploaded: out.updated || 0, unchanged: out.unchanged || 0, pullRequired: Boolean(out.pullRequired)};
}

// 超级碧琪会员 MD 记忆库：云端托管、版本历史、逐行差异、整库快照备份与一键回滚。
// 存储于共享 SQLite（/link/link.db），同时被 cloud-link（用户桌面端自动推拉同步）与 control-center（管理员可视化管理）读写。
import crypto from 'node:crypto';

export const MEMORY_MODES = Object.freeze([
  {id: 'chat', name: '唠嗑', workspace: '.openclaw/workspace'},
  {id: 'project', name: '项目', workspace: '.openclaw/workspace-project'},
  {id: 'ideas', name: '想法', workspace: '.openclaw/workspace-thinking'},
  {id: 'learning', name: '学习', workspace: '.openclaw/workspace-learning'},
  {id: 'none', name: '无限制', workspace: '.openclaw/workspace-unrestricted'},
  {id: 'metre', name: 'Metre', workspace: '.openclaw/workspace-metre'},
]);
const MODE_SET = new Set(MEMORY_MODES.map(m => m.id));

export const STANDARD_MD_TEMPLATES = Object.freeze([
  {path: 'USER.md', label: 'USER.md（用户画像与偏好）', content: '# 用户偏好\n\n- 称呼：\n- 常用语言：简体中文\n- 沟通风格：\n'},
  {path: 'MEMORY.md', label: 'MEMORY.md（长期记忆汇总）', content: '# 长期记忆\n\n## 核心事实\n\n## 稳定偏好\n'},
  {path: 'TOOLS.md', label: 'TOOLS.md（个人工具与环境备注）', content: '# 工具与环境\n\n- 常用设备：\n- 常用项目路径：\n'},
  {path: 'DREAMS.md', label: 'DREAMS.md（灵感与延伸笔记）', content: '# 灵感记录\n\n'},
  {path: 'memory/INDEX.md', label: 'memory/INDEX.md（记忆索引）', content: '# Memory Index\n\n> 一行一条，只放索引和短结论。硬上限：25KB / 200 行。\n'},
  {path: 'memory/identity.md', label: 'memory/identity.md（核心身份）', content: '# Stable Identity Facts\n\n记录该模式下稳定、长期有效且经过确认的事实。\n'},
  {path: 'memory/context/active.md', label: 'memory/context/active.md（当前活跃上下文）', content: '# Active Context\n\n当前没有进行中的任务。\n'},
  {path: 'memory/reference/pointers.md', label: 'memory/reference/pointers.md（参考指针）', content: '# Reference Pointers\n\n只记录外部资料的位置、用途和最后核验时间。\n'},
  {path: 'roles/user/custom.md', label: 'roles/user/custom.md（Metre 自定义角色卡）', content: '# 自定义角色卡\n\n- 职责：\n- 边界：\n'},
]);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES_PER_USER = 200;
const MAX_REVISIONS_PER_FILE = 120;
const MAX_AUTO_BACKUPS = 40;
const MAX_MANUAL_BACKUPS = 60;

class DefaultHttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const sha256 = text => crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
const bytesOf = text => Buffer.byteLength(String(text ?? ''), 'utf8');
const cleanText = (v, max = 120) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

export function normalizeMode(raw, Err = DefaultHttpError) {
  const m = String(raw ?? '').trim().toLowerCase();
  if (m === 'main' || m === 'workspace') return 'chat';
  if (m === 'thinking') return 'ideas';
  if (m === 'unrestricted' || m === 'neutral') return 'none';
  if (!MODE_SET.has(m)) throw new Err(400, 'BAD_REQUEST', `模式不对，仅支持：${MEMORY_MODES.map(x => x.id).join(' / ')}。`);
  return m;
}

export function normalizeRelPath(raw, Err = DefaultHttpError) {
  const p = String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/');
  if (!p || p.length > 180) throw new Err(400, 'BAD_REQUEST', '文件路径长度须在 1 到 180 字符之间。');
  if (p.startsWith('/') || p.endsWith('/') || /[\u0000-\u001f\u007f<>:"|?*]/.test(p)) throw new Err(400, 'BAD_REQUEST', '文件路径包含非法字符。');
  const segs = p.split('/');
  if (segs.some(s => !s || s === '.' || s === '..')) throw new Err(400, 'BAD_REQUEST', '文件路径不能越出工作区目录。');
  const okExt = /\.(?:md|markdown|txt)$/i.test(p) || /^memory\/.+\.json$/i.test(p);
  if (!okExt) throw new Err(400, 'BAD_REQUEST', '仅支持 .md / .markdown / .txt 或 memory/ 下的 .json 记忆文件。');
  return p;
}

export function prepareMemberMemory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS member_memory_files (
      user_id INTEGER NOT NULL,
      mode TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      content TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'console',
      device_id TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, mode, rel_path)
    );
    CREATE INDEX IF NOT EXISTS mmf_user_updated ON member_memory_files (user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS member_memory_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      mode TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      version INTEGER NOT NULL,
      content TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mmr_lookup ON member_memory_revisions (user_id, mode, rel_path, id DESC);

    CREATE TABLE IF NOT EXISTS member_memory_backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'manual',
      mode_scope TEXT NOT NULL DEFAULT 'all',
      file_count INTEGER NOT NULL,
      total_bytes INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mmb_user_created ON member_memory_backups (user_id, id DESC);

    CREATE TABLE IF NOT EXISTS member_memory_sync (
      user_id INTEGER PRIMARY KEY,
      last_push_at INTEGER NOT NULL DEFAULT 0,
      last_pull_at INTEGER NOT NULL DEFAULT 0,
      last_device_id TEXT NOT NULL DEFAULT '',
      server_updated_at INTEGER NOT NULL DEFAULT 0,
      pending_pull INTEGER NOT NULL DEFAULT 0
    );
  `);
}

export function createMemberMemory(db, {HttpError = DefaultHttpError, buildZip = null, now = Date.now} = {}) {
  prepareMemberMemory(db);
  const bad = msg => new HttpError(400, 'BAD_REQUEST', msg);

  const fileMeta = row => ({
    mode: row.mode,
    path: row.rel_path,
    sha256: row.sha256,
    sizeBytes: row.size_bytes,
    version: row.version,
    source: row.source,
    deviceId: row.device_id || '',
    updatedBy: row.updated_by || '',
    updatedAt: row.updated_at,
  });

  const backupMeta = row => ({
    id: row.id,
    label: row.label,
    kind: row.kind,
    modeScope: row.mode_scope ?? row.modeScope ?? 'all',
    fileCount: row.file_count ?? row.fileCount ?? 0,
    totalBytes: row.total_bytes ?? row.totalBytes ?? 0,
    createdBy: row.created_by ?? row.createdBy ?? '',
    createdAt: row.created_at ?? row.createdAt ?? 0,
  });

  const revMeta = row => ({
    id: row.id,
    mode: row.mode,
    path: row.rel_path,
    version: row.version,
    sha256: row.sha256,
    sizeBytes: row.size_bytes,
    action: row.action,
    actor: row.actor || '',
    note: row.note || '',
    createdAt: row.created_at,
    content: row.content,
  });

  function ensureSyncRow(userId) {
    db.prepare('INSERT OR IGNORE INTO member_memory_sync (user_id) VALUES (?)').run(userId);
    return db.prepare('SELECT * FROM member_memory_sync WHERE user_id = ?').get(userId);
  }

  function touchServer(userId, {pendingPull = true, ts = now()} = {}) {
    ensureSyncRow(userId);
    db.prepare('UPDATE member_memory_sync SET server_updated_at = ?, pending_pull = CASE WHEN ? = 1 THEN 1 ELSE pending_pull END WHERE user_id = ?')
      .run(ts, pendingPull ? 1 : 0, userId);
  }

  function trimRevisions(userId, mode, relPath) {
    db.prepare(`DELETE FROM member_memory_revisions
      WHERE user_id = ? AND mode = ? AND rel_path = ?
        AND id NOT IN (
          SELECT id FROM member_memory_revisions
          WHERE user_id = ? AND mode = ? AND rel_path = ?
          ORDER BY id DESC LIMIT ?
        )`).run(userId, mode, relPath, userId, mode, relPath, MAX_REVISIONS_PER_FILE);
  }

  function trimBackups(userId) {
    db.prepare(`DELETE FROM member_memory_backups
      WHERE user_id = ? AND kind != 'manual'
        AND id NOT IN (
          SELECT id FROM member_memory_backups WHERE user_id = ? AND kind != 'manual' ORDER BY id DESC LIMIT ?
        )`).run(userId, userId, MAX_AUTO_BACKUPS);
    db.prepare(`DELETE FROM member_memory_backups
      WHERE user_id = ? AND kind = 'manual'
        AND id NOT IN (
          SELECT id FROM member_memory_backups WHERE user_id = ? AND kind = 'manual' ORDER BY id DESC LIMIT ?
        )`).run(userId, userId, MAX_MANUAL_BACKUPS);
  }

  function overview() {
    const fileRows = db.prepare(`SELECT user_id, COUNT(*) AS file_count, COALESCE(SUM(size_bytes), 0) AS total_bytes, MAX(updated_at) AS last_updated_at
      FROM member_memory_files GROUP BY user_id`).all();
    const backupRows = db.prepare(`SELECT user_id, COUNT(*) AS backup_count, MAX(created_at) AS last_backup_at
      FROM member_memory_backups GROUP BY user_id`).all();
    const syncRows = db.prepare('SELECT * FROM member_memory_sync').all();
    const map = new Map();
    const get = uid => {
      if (!map.has(uid)) map.set(uid, {userId: uid, fileCount: 0, totalBytes: 0, backupCount: 0, lastUpdatedAt: 0, lastBackupAt: 0, lastPushAt: 0, lastPullAt: 0, pendingPull: false});
      return map.get(uid);
    };
    for (const r of fileRows) Object.assign(get(r.user_id), {fileCount: r.file_count, totalBytes: r.total_bytes, lastUpdatedAt: r.last_updated_at || 0});
    for (const r of backupRows) Object.assign(get(r.user_id), {backupCount: r.backup_count, lastBackupAt: r.last_backup_at || 0});
    for (const r of syncRows) Object.assign(get(r.user_id), {lastPushAt: r.last_push_at || 0, lastPullAt: r.last_pull_at || 0, pendingPull: r.pending_pull === 1});
    return map;
  }

  function listMember(userId) {
    const files = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? ORDER BY mode, rel_path').all(userId).map(fileMeta);
    const backups = db.prepare('SELECT id, user_id, label, kind, mode_scope, file_count, total_bytes, created_by, created_at FROM member_memory_backups WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(userId).map(backupMeta);
    const deleted = db.prepare(`SELECT r.id, r.mode, r.rel_path, r.version, r.size_bytes, r.actor, r.note, r.created_at
      FROM member_memory_revisions r
      INNER JOIN (
        SELECT mode, rel_path, MAX(id) AS max_id FROM member_memory_revisions WHERE user_id = ? GROUP BY mode, rel_path
      ) latest ON latest.max_id = r.id
      LEFT JOIN member_memory_files f ON f.user_id = r.user_id AND f.mode = r.mode AND f.rel_path = r.rel_path
      WHERE r.user_id = ? AND f.rel_path IS NULL AND r.action = 'delete'
      ORDER BY r.created_at DESC LIMIT 40`).all(userId, userId).map(r => ({
      revisionId: r.id, mode: r.mode, path: r.rel_path, version: r.version, sizeBytes: r.size_bytes, actor: r.actor, note: r.note, deletedAt: r.created_at,
    }));
    const syncRow = db.prepare('SELECT * FROM member_memory_sync WHERE user_id = ?').get(userId);
    const sync = syncRow ? {
      lastPushAt: syncRow.last_push_at || 0,
      lastPullAt: syncRow.last_pull_at || 0,
      lastDeviceId: syncRow.last_device_id || '',
      serverUpdatedAt: syncRow.server_updated_at || 0,
      pendingPull: syncRow.pending_pull === 1,
    } : {lastPushAt: 0, lastPullAt: 0, lastDeviceId: '', serverUpdatedAt: 0, pendingPull: false};
    return {files, backups, deleted, sync, modes: MEMORY_MODES, templates: STANDARD_MD_TEMPLATES};
  }

  function getFile(userId, rawMode, rawPath) {
    const mode = normalizeMode(rawMode, HttpError), relPath = normalizeRelPath(rawPath, HttpError);
    const row = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? AND mode = ? AND rel_path = ?').get(userId, mode, relPath);
    const revisions = db.prepare('SELECT * FROM member_memory_revisions WHERE user_id = ? AND mode = ? AND rel_path = ? ORDER BY id DESC LIMIT 60').all(userId, mode, relPath).map(revMeta);
    if (!row && !revisions.length) throw new HttpError(404, 'NOT_FOUND', '没有找到这份记忆文件。');
    return {
      file: row ? {...fileMeta(row), content: row.content} : null,
      revisions,
    };
  }

  function putFile(userId, {mode: rawMode, path: rawPath, content, actor = 'admin', source = 'console', deviceId = '', note = '', markPending = true} = {}) {
    const mode = normalizeMode(rawMode, HttpError), relPath = normalizeRelPath(rawPath, HttpError);
    if (typeof content !== 'string') throw bad('文件内容必须是文本。');
    const size = bytesOf(content);
    if (size > MAX_FILE_BYTES) throw bad(`单个记忆文件不能超过 ${Math.round(MAX_FILE_BYTES / 1024)} KB。`);
    const hash = sha256(content), ts = now();
    const existing = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? AND mode = ? AND rel_path = ?').get(userId, mode, relPath);
    if (!existing) {
      const count = db.prepare('SELECT COUNT(*) AS n FROM member_memory_files WHERE user_id = ?').get(userId).n;
      if (count >= MAX_FILES_PER_USER) throw bad(`每位会员最多托管 ${MAX_FILES_PER_USER} 份记忆文件。`);
    } else if (existing.sha256 === hash) {
      return {file: {...fileMeta(existing), content: existing.content}, changed: false};
    }
    const nextVersion = existing ? Number(existing.version) + 1 : 1;
    const action = existing ? (source === 'rollback' ? 'rollback' : source === 'sync' ? 'sync' : source === 'import' ? 'import' : 'edit') : (source === 'sync' ? 'sync' : source === 'import' ? 'import' : 'create');
    db.prepare(`INSERT INTO member_memory_files (user_id, mode, rel_path, content, sha256, size_bytes, version, source, device_id, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, mode, rel_path) DO UPDATE SET
        content=excluded.content, sha256=excluded.sha256, size_bytes=excluded.size_bytes,
        version=excluded.version, source=excluded.source, device_id=excluded.device_id,
        updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
      .run(userId, mode, relPath, content, hash, size, nextVersion, source, cleanText(deviceId, 64), cleanText(actor, 60), ts);
    db.prepare(`INSERT INTO member_memory_revisions (user_id, mode, rel_path, version, content, sha256, size_bytes, action, actor, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(userId, mode, relPath, nextVersion, content, hash, size, action, cleanText(actor, 60), cleanText(note, 120), ts);
    trimRevisions(userId, mode, relPath);
    touchServer(userId, {pendingPull: markPending, ts});
    const saved = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? AND mode = ? AND rel_path = ?').get(userId, mode, relPath);
    return {file: {...fileMeta(saved), content: saved.content}, changed: true};
  }

  function deleteFile(userId, {mode: rawMode, path: rawPath, actor = 'admin', note = ''} = {}) {
    const mode = normalizeMode(rawMode, HttpError), relPath = normalizeRelPath(rawPath, HttpError);
    const existing = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? AND mode = ? AND rel_path = ?').get(userId, mode, relPath);
    if (!existing) throw new HttpError(404, 'NOT_FOUND', '没有找到这份记忆文件。');
    const ts = now();
    db.prepare(`INSERT INTO member_memory_revisions (user_id, mode, rel_path, version, content, sha256, size_bytes, action, actor, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'delete', ?, ?, ?)`)
      .run(userId, mode, relPath, Number(existing.version), existing.content, existing.sha256, existing.size_bytes, cleanText(actor, 60), cleanText(note || '删除前自动留档', 120), ts);
    db.prepare('DELETE FROM member_memory_files WHERE user_id = ? AND mode = ? AND rel_path = ?').run(userId, mode, relPath);
    trimRevisions(userId, mode, relPath);
    touchServer(userId, {pendingPull: true, ts});
    return {ok: true, mode, path: relPath};
  }

  function rollbackFile(userId, {revisionId, actor = 'admin', note = ''} = {}) {
    const revId = Number(revisionId);
    if (!Number.isSafeInteger(revId) || revId <= 0) throw bad('版本编号不对。');
    const rev = db.prepare('SELECT * FROM member_memory_revisions WHERE id = ? AND user_id = ?').get(revId, userId);
    if (!rev) throw new HttpError(404, 'NOT_FOUND', '没有找到这个历史版本。');
    const ts = now();
    const existing = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? AND mode = ? AND rel_path = ?').get(userId, rev.mode, rev.rel_path);
    const nextVersion = existing ? Number(existing.version) + 1 : Number(rev.version) + 1;
    db.prepare(`INSERT INTO member_memory_files (user_id, mode, rel_path, content, sha256, size_bytes, version, source, device_id, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'rollback', '', ?, ?)
      ON CONFLICT(user_id, mode, rel_path) DO UPDATE SET
        content=excluded.content, sha256=excluded.sha256, size_bytes=excluded.size_bytes,
        version=excluded.version, source='rollback', device_id='', updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
      .run(userId, rev.mode, rev.rel_path, rev.content, rev.sha256, rev.size_bytes, nextVersion, cleanText(actor, 60), ts);
    const label = cleanText(note || `回滚至 v${rev.version}（#${rev.id}）`, 120);
    db.prepare(`INSERT INTO member_memory_revisions (user_id, mode, rel_path, version, content, sha256, size_bytes, action, actor, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'rollback', ?, ?, ?)`)
      .run(userId, rev.mode, rev.rel_path, nextVersion, rev.content, rev.sha256, rev.size_bytes, cleanText(actor, 60), label, ts);
    trimRevisions(userId, rev.mode, rev.rel_path);
    touchServer(userId, {pendingPull: true, ts});
    return getFile(userId, rev.mode, rev.rel_path);
  }

  function createBackup(userId, {label = '', kind = 'manual', mode = 'all', actor = 'admin'} = {}) {
    const scope = mode === 'all' || !mode ? 'all' : normalizeMode(mode, HttpError);
    const rows = scope === 'all'
      ? db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? ORDER BY mode, rel_path').all(userId)
      : db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? AND mode = ? ORDER BY rel_path').all(userId, scope);
    const snapshot = rows.map(r => ({mode: r.mode, path: r.rel_path, content: r.content, sha256: r.sha256, sizeBytes: r.size_bytes, version: r.version}));
    const totalBytes = snapshot.reduce((sum, item) => sum + item.sizeBytes, 0);
    const ts = now();
    const safeKind = ['manual', 'auto', 'sync', 'pre_rollback', 'pre_import'].includes(kind) ? kind : 'manual';
    const title = cleanText(label, 80) || (safeKind === 'pre_rollback' ? '回滚前自动保护快照' : safeKind === 'pre_import' ? '导入前自动保护快照' : safeKind === 'sync' ? '桌面端同步快照' : '手动备份');
    const info = db.prepare(`INSERT INTO member_memory_backups (user_id, label, kind, mode_scope, file_count, total_bytes, snapshot_json, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(userId, title, safeKind, scope, snapshot.length, totalBytes, JSON.stringify(snapshot), cleanText(actor, 60), ts);
    trimBackups(userId);
    const saved = db.prepare('SELECT id, user_id, label, kind, mode_scope, file_count, total_bytes, created_by, created_at FROM member_memory_backups WHERE id = ?').get(Number(info.lastInsertRowid));
    return backupMeta(saved);
  }

  function getBackup(userId, backupId) {
    const id = Number(backupId);
    if (!Number.isSafeInteger(id) || id <= 0) throw bad('备份编号不对。');
    const row = db.prepare('SELECT * FROM member_memory_backups WHERE id = ? AND user_id = ?').get(id, userId);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有找到这份备份快照。');
    let files = [];
    try { files = JSON.parse(row.snapshot_json || '[]'); } catch {}
    return {...backupMeta(row), files};
  }

  function restoreBackup(userId, backupId, {actor = 'admin', note = ''} = {}) {
    const snap = getBackup(userId, backupId);
    const safety = createBackup(userId, {label: `回滚到「${snap.label}」前自动保护`, kind: 'pre_rollback', mode: snap.modeScope, actor});
    const currentRows = snap.modeScope === 'all'
      ? db.prepare('SELECT * FROM member_memory_files WHERE user_id = ?').all(userId)
      : db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? AND mode = ?').all(userId, snap.modeScope);
    const targetKeys = new Set();
    let restored = 0, unchanged = 0, removed = 0;
    const revNote = cleanText(note || `整库回滚至备份 #${snap.id}（${snap.label}）`, 120);

    for (const item of snap.files) {
      const mode = normalizeMode(item.mode, HttpError), relPath = normalizeRelPath(item.path, HttpError);
      targetKeys.add(`${mode}::${relPath}`);
      const res = putFile(userId, {mode, path: relPath, content: String(item.content ?? ''), actor, source: 'rollback', note: revNote, markPending: true});
      if (res.changed) restored++; else unchanged++;
    }
    for (const row of currentRows) {
      if (!targetKeys.has(`${row.mode}::${row.rel_path}`)) {
        deleteFile(userId, {mode: row.mode, path: row.rel_path, actor, note: revNote});
        removed++;
      }
    }
    return {backup: backupMeta(snap), safetyBackup: safety, restored, unchanged, removed};
  }

  function deleteBackup(userId, backupId) {
    const id = Number(backupId);
    if (!Number.isSafeInteger(id) || id <= 0) throw bad('备份编号不对。');
    const ch = db.prepare('DELETE FROM member_memory_backups WHERE id = ? AND user_id = ?').run(id, userId).changes;
    if (!ch) throw new HttpError(404, 'NOT_FOUND', '没有找到这份备份快照。');
    return {ok: true};
  }

  function importFiles(userId, {files, replace = false, mode: defaultMode = 'chat', actor = 'admin', note = ''} = {}) {
    if (!Array.isArray(files) || !files.length || files.length > MAX_FILES_PER_USER) throw bad('请提供 1 到 200 份记忆文件。');
    const existingCount = db.prepare('SELECT COUNT(*) AS n FROM member_memory_files WHERE user_id = ?').get(userId).n;
    const safetyBackup = existingCount > 0 ? createBackup(userId, {label: '批量导入前自动保护', kind: 'pre_import', mode: 'all', actor}) : null;
    const importedKeys = new Set();
    let imported = 0, unchanged = 0;
    const skipped = [];
    for (const raw of files) {
      if (!raw || typeof raw !== 'object') { skipped.push({path: '', reason: '条目格式不对'}); continue; }
      try {
        const mode = normalizeMode(raw.mode || defaultMode, HttpError);
        const relPath = normalizeRelPath(raw.path || raw.name, HttpError);
        const content = String(raw.content ?? '');
        const res = putFile(userId, {mode, path: relPath, content, actor, source: 'import', note: cleanText(note || '中控台导入', 120), markPending: true});
        importedKeys.add(`${mode}::${relPath}`);
        if (res.changed) imported++; else unchanged++;
      } catch (err) {
        skipped.push({path: String(raw.path || raw.name || ''), reason: err.message});
      }
    }
    let removed = 0;
    if (replace && importedKeys.size) {
      for (const row of db.prepare('SELECT mode, rel_path FROM member_memory_files WHERE user_id = ?').all(userId)) {
        if (!importedKeys.has(`${row.mode}::${row.rel_path}`)) {
          deleteFile(userId, {mode: row.mode, path: row.rel_path, actor, note: '覆盖导入清理旧文件'});
          removed++;
        }
      }
    }
    return {imported, unchanged, removed, skipped, safetyBackup};
  }

  function exportBundle(userId, username = '') {
    const rows = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? ORDER BY mode, rel_path').all(userId);
    const files = rows.map(r => ({mode: r.mode, path: r.rel_path, content: r.content, sha256: r.sha256, sizeBytes: r.size_bytes, version: r.version, updatedAt: r.updated_at}));
    return {format: 'super-pinkie-member-memory-v1', userId, username, exportedAt: now(), files};
  }

  function exportZip(userId, username = '') {
    if (typeof buildZip !== 'function') throw new HttpError(501, 'NO_ZIP', '当前环境不支持 ZIP 导出。');
    const bundle = exportBundle(userId, username);
    const entries = [
      {name: 'manifest.json', data: Buffer.from(JSON.stringify(bundle, null, 2) + '\n', 'utf8')},
      ...bundle.files.map(f => ({name: `${f.mode}/${f.path}`, data: Buffer.from(f.content, 'utf8')})),
    ];
    return buildZip(entries);
  }

  function manifestForDevice(userId) {
    const files = db.prepare('SELECT mode, rel_path, sha256, size_bytes, version, source, updated_at FROM member_memory_files WHERE user_id = ? ORDER BY mode, rel_path').all(userId)
      .map(r => ({mode: r.mode, path: r.rel_path, sha256: r.sha256, sizeBytes: r.size_bytes, version: r.version, source: r.source, updatedAt: r.updated_at}));
    const sync = ensureSyncRow(userId);
    return {serverUpdatedAt: sync.server_updated_at || 0, lastPushAt: sync.last_push_at || 0, lastPullAt: sync.last_pull_at || 0, pendingPull: sync.pending_pull === 1, files};
  }

  function pushFromDevice(userId, {deviceId = '', files = [], createSnapshot = false, force = false} = {}) {
    const sync = ensureSyncRow(userId);
    if (sync.pending_pull === 1 && !force) {
      return {ok: false, pullRequired: true, serverUpdatedAt: sync.server_updated_at, message: '云端记忆已被管理员更新或回滚，请先拉取最新记忆。'};
    }
    if (!Array.isArray(files) || files.length > MAX_FILES_PER_USER) throw bad('文件列表不对。');
    let updated = 0, unchanged = 0;
    const skipped = [];
    for (const raw of files) {
      try {
        const res = putFile(userId, {
          mode: raw.mode, path: raw.path, content: String(raw.content ?? ''),
          actor: `设备:${cleanText(deviceId, 24) || 'desktop'}`, source: 'sync', deviceId, note: '桌面端同步', markPending: false,
        });
        if (res.changed) updated++; else unchanged++;
      } catch (err) {
        skipped.push({path: String(raw?.path || ''), reason: err.message});
      }
    }
    const ts = now();
    db.prepare('UPDATE member_memory_sync SET last_push_at = ?, last_device_id = ?, server_updated_at = MAX(server_updated_at, ?), pending_pull = 0 WHERE user_id = ?')
      .run(ts, cleanText(deviceId, 64), ts, userId);
    let backup = null;
    if (createSnapshot && updated > 0) {
      backup = createBackup(userId, {label: '桌面端同步快照', kind: 'sync', mode: 'all', actor: `设备:${cleanText(deviceId, 24) || 'desktop'}`});
    }
    return {ok: true, updated, unchanged, skipped, backup, serverUpdatedAt: ts};
  }

  function pullForDevice(userId, {deviceId = ''} = {}) {
    const rows = db.prepare('SELECT * FROM member_memory_files WHERE user_id = ? ORDER BY mode, rel_path').all(userId);
    const ts = now();
    ensureSyncRow(userId);
    db.prepare(`UPDATE member_memory_sync SET last_pull_at = ?, last_device_id = CASE WHEN ? != '' THEN ? ELSE last_device_id END, pending_pull = 0 WHERE user_id = ?`)
      .run(ts, cleanText(deviceId, 64), cleanText(deviceId, 64), userId);
    return {
      ok: true,
      pulledAt: ts,
      files: rows.map(r => ({mode: r.mode, path: r.rel_path, content: r.content, sha256: r.sha256, version: r.version, updatedAt: r.updated_at})),
    };
  }

  function purgeUser(userId) {
    db.prepare('DELETE FROM member_memory_files WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM member_memory_revisions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM member_memory_backups WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM member_memory_sync WHERE user_id = ?').run(userId);
  }

  return {
    overview, listMember, getFile, putFile, deleteFile, rollbackFile,
    createBackup, getBackup, restoreBackup, deleteBackup,
    importFiles, exportBundle, exportZip,
    manifestForDevice, pushFromDevice, pullForDevice, purgeUser,
  };
}

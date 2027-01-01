import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {agentOf, readSessionJson, registerSessionMethod, writeSessionJson} from './session-titles.mjs';

// 白板（想法模式 / 灵感圆桌）：每个会话一块，跟着会话存。
// 并发：每个元素带自己的 rev。改一个元素要带上它的 baseRev（新建填 0）；
// 服务器上这个元素已经被别人改过（rev 更大）就不改，原样退回当前版本，
// 所以用户和碧琪同时改不同元素都生效，同时改同一个元素后到的不会盖掉先到的。
// 删除留墓碑，轮询的一方也能看到。谁改的（by）由服务器按调用方写，不信客户端。
export const KINDS = ['note', 'ink', 'box', 'link'];
export const COLORS = ['sun', 'mint', 'sky', 'rose', 'paper'];
export const INK_COLORS = new Set(['ink', 'pinkie', ...COLORS]);
const HEX_COLOR = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
export const ACTORS = ['user', 'pinkie'];
export const LIMITS = Object.freeze({items: 2000, text: 20000, label: 200, points: 2000, ops: 200, coord: 1e6, size: 2e4, group: 40, archives: 200, archiveTitle: 80, pages: 30, pageTitle: 40});
// 想法 / 学习 / 项目 / Metre 模式的会话都能开白板；灵感圆桌的白板存在圆桌自己的服务里，规则同这里。
export const BOARD_AGENTS = new Set(['thinking', 'learning', 'project', 'metre']);

const ID = /^[A-Za-z0-9_-]{6,40}$/;
const ARCHIVE_ID = /^[A-Za-z0-9_-]{6,48}$/;
const PAGE_ID = /^(?:main|p_[a-f0-9]{6,24})$/;
const AUTO_BACKUP_ID = 'wb_autobackup_last';
const num = (v, lim = LIMITS.coord) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;
const text = (v, max) => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new Error('白板文字格式不对');
  if (v.length > max) throw new Error(`白板文字太长（最多 ${max} 个字）`);
  return v;
};

export function boardAllowed(key) { return BOARD_AGENTS.has(agentOf(key)); }

// 把客户端送来的元素清洗成只含已知字段的对象；不合规就抛错，整批不写。
export function cleanItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('白板元素格式不对');
  const {id, kind} = raw;
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('白板元素编号不对');
  if (!KINDS.includes(kind)) throw new Error('没有这种白板元素');
  const item = {id, kind};
  if (raw.group !== undefined && raw.group !== null && raw.group !== '') item.group = text(raw.group, LIMITS.group);
  if (kind === 'link') {
    for (const end of ['from', 'to']) if (typeof raw[end] !== 'string' || !ID.test(raw[end])) throw new Error('连线两头要连到元素上');
    if (raw.from === raw.to) throw new Error('连线不能连到自己');
    Object.assign(item, {from: raw.from, to: raw.to, label: text(raw.label, LIMITS.label)});
    return item;
  }
  if (kind === 'ink') {
    const pts = raw.points;
    if (!Array.isArray(pts) || pts.length < 2 || pts.length > LIMITS.points) throw new Error('笔迹点数不对');
    item.points = pts.map(p => {
      if (!Array.isArray(p) || p.length !== 2 || !num(p[0]) || !num(p[1])) throw new Error('笔迹坐标不对');
      return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
    });
    if (raw.straight === true) item.straight = true;
    item.width = num(raw.width, 12) && raw.width >= 1 ? raw.width : 2;
    if (typeof raw.color === 'string' && (INK_COLORS.has(raw.color) || HEX_COLOR.test(raw.color))) {
      item.color = raw.color;
    }
    return item;
  }
  for (const k of ['x', 'y']) if (!num(raw[k])) throw new Error('白板位置不对');
  for (const k of ['w', 'h']) if (!num(raw[k], LIMITS.size) || raw[k] < 8) throw new Error('白板大小不对');
  Object.assign(item, {x: raw.x, y: raw.y, w: raw.w, h: raw.h});
  if (kind === 'note') {
    item.text = text(raw.text, LIMITS.text);
    item.color = COLORS.includes(raw.color) ? raw.color : 'sun';
  } else item.label = text(raw.label, LIMITS.label);
  return item;
}

function stripServerFields(item) {
  const clean = cleanItem(item);
  return clean;
}

function summarizeItems(items) {
  const counts = {note: 0, box: 0, ink: 0, link: 0, total: 0};
  for (const it of items) {
    if (it.kind in counts) counts[it.kind] += 1;
    counts.total += 1;
  }
  return counts;
}

function defaultArchiveTitle(items, now = Date.now()) {
  for (const it of items) {
    const raw = it.kind === 'note' ? it.text : it.kind === 'box' ? it.label : '';
    const line = String(raw || '').split(/\r?\n/)[0].trim();
    if (line) return line.slice(0, 28);
  }
  const d = new Date(now);
  const pad = n => String(n).padStart(2, '0');
  return `白板 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function cleanArchiveTitle(raw, items, now = Date.now()) {
  const trimmed = typeof raw === 'string' ? raw.replace(/[\r\n\t]+/g, ' ').trim() : '';
  if (!trimmed) return defaultArchiveTitle(items, now);
  if (trimmed.length > LIMITS.archiveTitle) throw new Error(`存档名称太长（最多 ${LIMITS.archiveTitle} 个字）`);
  return trimmed;
}

function sanitizeSnapshotItems(rawItems) {
  if (!Array.isArray(rawItems)) throw new Error('白板存档内容格式不对');
  if (rawItems.length === 0) throw new Error('白板还是空的，先画点什么再存档');
  if (rawItems.length > LIMITS.items) throw new Error(`白板最多放 ${LIMITS.items} 个元素`);
  const cleaned = [];
  const seen = new Set();
  for (const raw of rawItems) {
    if (!raw || raw.deleted) continue;
    const item = stripServerFields(raw);
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    cleaned.push(item);
  }
  const nonLinkIds = new Set(cleaned.filter(it => it.kind !== 'link').map(it => it.id));
  const valid = cleaned.filter(it => it.kind !== 'link' || (nonLinkIds.has(it.from) && nonLinkIds.has(it.to)));
  if (valid.length === 0) throw new Error('白板还是空的，先画点什么再存档');
  return valid;
}

function itemsBoundingBox(items) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const expand = (x, y) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const it of items) {
    if (it.kind === 'note' || it.kind === 'box') {
      expand(it.x, it.y);
      expand(it.x + it.w, it.y + it.h);
    } else if (it.kind === 'ink' && Array.isArray(it.points)) {
      for (const [px, py] of it.points) expand(px, py);
    }
  }
  return Number.isFinite(minX) ? {minX, minY, maxX, maxY} : null;
}

function archiveMeta(entry) {
  return {
    id: entry.id,
    title: entry.title,
    sourceKey: entry.sourceKey || '',
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    autoBackup: entry.autoBackup === true,
    counts: entry.counts || summarizeItems(entry.items || []),
  };
}

function sameSnapshotItems(a, b) {
  if (a.length !== b.length) return false;
  const norm = list => [...list].map(it => cleanItem(it)).sort((x, y) => x.id.localeCompare(y.id));
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

export class WhiteboardStore {
  constructor(root) { this.dir = path.join(root, 'whiteboards'); }
  file(key) { return path.join(this.dir, crypto.createHash('sha256').update(key).digest('hex').slice(0, 32) + '.json'); }
  pagesFile(baseKey) { return path.join(this.dir, crypto.createHash('sha256').update(baseKey).digest('hex').slice(0, 32) + '-pages.json'); }
  archivesFile() { return path.join(this.dir, 'archives.json'); }
  baseSessionKey(key) {
    return typeof key === 'string' ? key.replace(/:wb:p_[a-f0-9]{6,24}$/u, '') : '';
  }
  readPages(baseKey) {
    const cleanBase = this.baseSessionKey(baseKey);
    const data = readSessionJson(this.pagesFile(cleanBase));
    const saved = Array.isArray(data.pages) ? data.pages : [];
    const mainSaved = saved.find(p => p && p.id === 'main');
    const mainPage = {
      id: 'main',
      key: cleanBase,
      title: typeof mainSaved?.title === 'string' && mainSaved.title.trim() ? mainSaved.title.trim().slice(0, LIMITS.pageTitle) : '主白板',
      primary: true,
      createdAt: Number.isFinite(mainSaved?.createdAt) ? mainSaved.createdAt : 0,
    };
    const drafts = [];
    const seen = new Set(['main']);
    for (const raw of saved) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !PAGE_ID.test(raw.id) || seen.has(raw.id)) continue;
      seen.add(raw.id);
      const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, LIMITS.pageTitle) : '草稿页';
      drafts.push({
        id: raw.id,
        key: `${cleanBase}:wb:${raw.id}`,
        title,
        primary: false,
        createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
      });
    }
    return [mainPage, ...drafts];
  }
  writePages(baseKey, pages) {
    const cleanBase = this.baseSessionKey(baseKey);
    writeSessionJson(this.pagesFile(cleanBase), {version: 1, pages});
  }
  listPages(baseKey) {
    const cleanBase = this.baseSessionKey(baseKey);
    this.check(cleanBase);
    return {ok: true, pages: this.readPages(cleanBase)};
  }
  createPage(baseKey, {title} = {}) {
    const cleanBase = this.baseSessionKey(baseKey);
    this.check(cleanBase);
    const pages = this.readPages(cleanBase);
    const draftCount = pages.length - 1;
    if (draftCount >= LIMITS.pages) throw new Error(`草稿页最多建 ${LIMITS.pages} 个`);
    const trimmed = typeof title === 'string' ? title.replace(/[\r\n\t]+/g, ' ').trim() : '';
    if (trimmed.length > LIMITS.pageTitle) throw new Error(`标签名太长（最多 ${LIMITS.pageTitle} 个字）`);
    let id;
    do { id = 'p_' + crypto.randomBytes(4).toString('hex'); } while (pages.some(p => p.id === id));
    let nextNum = draftCount + 1;
    while (!trimmed && pages.some(p => p.title === `草稿 ${nextNum}`)) nextNum += 1;
    const page = {
      id,
      key: `${cleanBase}:wb:${id}`,
      title: trimmed || `草稿 ${nextNum}`,
      primary: false,
      createdAt: Date.now(),
    };
    const nextPages = [...pages, page];
    this.writePages(cleanBase, nextPages);
    return {ok: true, page, pages: nextPages};
  }
  renamePage(baseKey, {id, title} = {}) {
    const cleanBase = this.baseSessionKey(baseKey);
    this.check(cleanBase);
    if (typeof id !== 'string' || !PAGE_ID.test(id)) throw new Error('白板标签编号不对');
    const trimmed = typeof title === 'string' ? title.replace(/[\r\n\t]+/g, ' ').trim() : '';
    if (!trimmed) throw new Error('标签名不能为空');
    if (trimmed.length > LIMITS.pageTitle) throw new Error(`标签名太长（最多 ${LIMITS.pageTitle} 个字）`);
    const pages = this.readPages(cleanBase);
    const page = pages.find(p => p.id === id);
    if (!page) throw new Error('找不到这个白板标签');
    page.title = trimmed;
    this.writePages(cleanBase, pages);
    return {ok: true, page, pages};
  }
  deletePage(baseKey, {id} = {}) {
    const cleanBase = this.baseSessionKey(baseKey);
    this.check(cleanBase);
    if (id === 'main') throw new Error('主白板不能删除');
    if (typeof id !== 'string' || !PAGE_ID.test(id)) throw new Error('白板标签编号不对');
    const pages = this.readPages(cleanBase);
    const target = pages.find(p => p.id === id);
    if (!target) throw new Error('找不到这个白板标签');
    const nextPages = pages.filter(p => p.id !== id);
    this.writePages(cleanBase, nextPages);
    try { fs.rmSync(this.file(target.key), {force: true}); } catch {}
    return {ok: true, deleted: true, id, pages: nextPages};
  }
  read(key) {
    const data = readSessionJson(this.file(key));
    return {rev: Number.isInteger(data.rev) ? data.rev : 0, items: data.items && typeof data.items === 'object' ? data.items : {}};
  }
  readArchives() {
    const data = readSessionJson(this.archivesFile());
    const list = Array.isArray(data.archives) ? data.archives : [];
    return list.filter(entry => entry && typeof entry === 'object' && typeof entry.id === 'string' && Array.isArray(entry.items));
  }
  writeArchives(list) {
    writeSessionJson(this.archivesFile(), {version: 1, archives: list});
  }
  check(key) { if (!boardAllowed(key)) throw new Error('这个会话不能开白板'); }
  // since=0 拿全部（不含墓碑）；since>0 只拿之后改过的（含墓碑），给轮询用。
  get(key, since = 0) {
    this.check(key);
    const board = this.read(key), from = Number.isInteger(since) && since > 0 ? since : 0;
    const items = Object.values(board.items).filter(it => from ? it.rev > from : !it.deleted);
    return from ? {ok: true, rev: board.rev, items} : {ok: true, rev: board.rev, items, pages: this.readPages(key)};
  }
  apply(key, ops, actor) {
    this.check(key);
    if (!ACTORS.includes(actor)) throw new Error('不知道是谁在改白板');
    if (!Array.isArray(ops) || ops.length === 0 || ops.length > LIMITS.ops) throw new Error('一次改动的条数不对');
    const prepared = ops.map(op => {
      const baseRev = Number.isInteger(op?.baseRev) && op.baseRev >= 0 ? op.baseRev : -1;
      if (baseRev < 0) throw new Error('白板改动缺少版本号');
      if (op.op === 'put') return {op: 'put', baseRev, item: cleanItem(op.item)};
      if (op.op === 'del' && typeof op.id === 'string' && ID.test(op.id)) return {op: 'del', baseRev, id: op.id};
      throw new Error('没有这种白板改动');
    });
    const board = this.read(key), applied = [], conflicts = [], now = Date.now();
    let rev = board.rev;
    for (const op of prepared) {
      const id = op.op === 'put' ? op.item.id : op.id, current = board.items[id];
      const currentRev = current ? current.rev : 0;
      if (currentRev !== op.baseRev) { if (current) conflicts.push(current); else conflicts.push({id, rev: 0, deleted: true}); continue; }
      if (op.op === 'del' && (!current || current.deleted)) continue;
      rev += 1;
      const next = op.op === 'put'
        ? {...op.item, rev, by: actor, updatedAt: now}
        : {id, kind: current.kind, rev, by: actor, updatedAt: now, deleted: true};
      board.items[id] = next; applied.push(next);
    }
    // 连线的两头必须是还在的元素；一头被删的连线跟着删掉（同一批里先放元素再放连线也行）。
    for (const it of Object.values(board.items)) {
      if (it.kind !== 'link' || it.deleted) continue;
      const alive = end => board.items[end] && !board.items[end].deleted && board.items[end].kind !== 'link';
      if (alive(it.from) && alive(it.to)) continue;
      rev += 1;
      const gone = {id: it.id, kind: 'link', rev, by: actor, updatedAt: now, deleted: true};
      board.items[it.id] = gone; applied.push(gone);
    }
    if (Object.values(board.items).filter(it => !it.deleted).length > LIMITS.items) throw new Error(`白板最多放 ${LIMITS.items} 个元素`);
    if (applied.length) writeSessionJson(this.file(key), {version: 1, rev, items: board.items});
    return {ok: true, rev, applied, conflicts};
  }
  listArchives() {
    const list = this.readArchives()
      .slice()
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    return {ok: true, archives: list.map(archiveMeta)};
  }
  getArchive(id) {
    if (typeof id !== 'string' || !ARCHIVE_ID.test(id)) throw new Error('存档编号不对');
    const entry = this.readArchives().find(a => a.id === id);
    if (!entry) throw new Error('找不到这个白板存档');
    return {ok: true, archive: {...archiveMeta(entry), items: entry.items}};
  }
  saveArchive(key, {title, items: rawItems} = {}) {
    this.check(key);
    const live = rawItems !== undefined
      ? sanitizeSnapshotItems(rawItems)
      : sanitizeSnapshotItems(Object.values(this.read(key).items).filter(it => !it.deleted));
    const archives = this.readArchives();
    const manualCount = archives.filter(a => !a.autoBackup).length;
    if (manualCount >= LIMITS.archives) throw new Error(`存档数量已达上限（最多 ${LIMITS.archives} 个），请先删掉不用的存档`);
    const now = Date.now();
    const entry = {
      id: 'wb_' + crypto.randomBytes(6).toString('hex'),
      title: cleanArchiveTitle(title, live, now),
      sourceKey: key,
      createdAt: now,
      updatedAt: now,
      autoBackup: false,
      counts: summarizeItems(live),
      items: live,
    };
    archives.unshift(entry);
    this.writeArchives(archives);
    return {ok: true, archive: archiveMeta(entry)};
  }
  loadArchive(key, {id, mode = 'replace'} = {}) {
    this.check(key);
    if (typeof id !== 'string' || !ARCHIVE_ID.test(id)) throw new Error('存档编号不对');
    if (mode !== 'replace' && mode !== 'append') throw new Error('未知的载入方式');
    const archives = this.readArchives();
    const entry = archives.find(a => a.id === id);
    if (!entry) throw new Error('找不到这个白板存档');
    const snapshot = sanitizeSnapshotItems(entry.items);
    const board = this.read(key);
    const currentLive = Object.values(board.items).filter(it => !it.deleted);
    const now = Date.now();
    let rev = board.rev;
    let backupCreated = false;

    if (mode === 'replace') {
      // Auto-backup non-empty board before overwriting so nothing is lost accidentally.
      if (currentLive.length > 0 && !entry.autoBackup && !sameSnapshotItems(currentLive, snapshot)) {
        const backupItems = currentLive.map(stripServerFields);
        const backupEntry = {
          id: AUTO_BACKUP_ID,
          title: '覆盖前自动备份',
          sourceKey: key,
          createdAt: now,
          updatedAt: now,
          autoBackup: true,
          counts: summarizeItems(backupItems),
          items: backupItems,
        };
        const nextArchives = [backupEntry, ...archives.filter(a => a.id !== AUTO_BACKUP_ID)];
        this.writeArchives(nextArchives);
        backupCreated = true;
      }
      const incomingIds = new Set(snapshot.map(it => it.id));
      for (const existing of currentLive) {
        if (incomingIds.has(existing.id)) continue;
        rev += 1;
        board.items[existing.id] = {id: existing.id, kind: existing.kind, rev, by: 'user', updatedAt: now, deleted: true};
      }
      for (const it of snapshot) {
        rev += 1;
        board.items[it.id] = {...it, rev, by: 'user', updatedAt: now};
      }
      writeSessionJson(this.file(key), {version: 1, rev, items: board.items});
      const liveItems = Object.values(board.items).filter(it => !it.deleted);
      return {ok: true, rev, items: liveItems, archive: archiveMeta(entry), backupCreated};
    }

    // mode === 'append': place alongside existing items with fresh IDs and remapped links.
    if (currentLive.length + snapshot.length > LIMITS.items) {
      throw new Error(`追加后会超过白板上限（最多 ${LIMITS.items} 个元素）`);
    }
    const existingBox = itemsBoundingBox(currentLive);
    const incomingBox = itemsBoundingBox(snapshot);
    const dx = existingBox && incomingBox ? Math.round((existingBox.maxX + 80 - incomingBox.minX) * 10) / 10 : 0;
    const dy = existingBox && incomingBox ? Math.round((existingBox.minY - incomingBox.minY) * 10) / 10 : 0;
    const idMap = new Map();
    const makeId = kind => {
      let next;
      do { next = `${kind[0]}_${crypto.randomBytes(6).toString('hex')}`; } while (board.items[next] || idMap.has(next));
      return next;
    };
    for (const it of snapshot) idMap.set(it.id, makeId(it.kind));
    const added = [];
    for (const it of snapshot) {
      const nextId = idMap.get(it.id);
      let shifted;
      if (it.kind === 'link') {
        shifted = {...it, id: nextId, from: idMap.get(it.from), to: idMap.get(it.to)};
      } else if (it.kind === 'ink') {
        shifted = {...it, id: nextId, points: it.points.map(([px, py]) => [Math.round((px + dx) * 10) / 10, Math.round((py + dy) * 10) / 10])};
      } else {
        shifted = {...it, id: nextId, x: Math.round((it.x + dx) * 10) / 10, y: Math.round((it.y + dy) * 10) / 10};
      }
      const cleaned = cleanItem(shifted);
      rev += 1;
      const saved = {...cleaned, rev, by: 'user', updatedAt: now};
      board.items[nextId] = saved;
      added.push(saved);
    }
    writeSessionJson(this.file(key), {version: 1, rev, items: board.items});
    const liveItems = Object.values(board.items).filter(it => !it.deleted);
    return {ok: true, rev, items: liveItems, archive: archiveMeta(entry), added: added.length};
  }
  renameArchive(id, title) {
    if (typeof id !== 'string' || !ARCHIVE_ID.test(id)) throw new Error('存档编号不对');
    const trimmed = typeof title === 'string' ? title.replace(/[\r\n\t]+/g, ' ').trim() : '';
    if (!trimmed) throw new Error('存档名称不能为空');
    if (trimmed.length > LIMITS.archiveTitle) throw new Error(`存档名称太长（最多 ${LIMITS.archiveTitle} 个字）`);
    const archives = this.readArchives();
    const entry = archives.find(a => a.id === id);
    if (!entry) throw new Error('找不到这个白板存档');
    entry.title = trimmed;
    entry.autoBackup = false;
    entry.updatedAt = Date.now();
    this.writeArchives(archives);
    return {ok: true, archive: archiveMeta(entry)};
  }
  deleteArchive(id) {
    if (typeof id !== 'string' || !ARCHIVE_ID.test(id)) throw new Error('存档编号不对');
    const archives = this.readArchives();
    const next = archives.filter(a => a.id !== id);
    if (next.length === archives.length) throw new Error('找不到这个白板存档');
    this.writeArchives(next);
    return {ok: true, deleted: true, id};
  }
}

const STORES = Symbol.for('pinkie.whiteboard-store.instances');
export function sharedWhiteboardStore(root) {
  const shared = globalThis[STORES] ??= new Map();
  if (!shared.has(root)) shared.set(root, new WhiteboardStore(root));
  return shared.get(root);
}

// 界面上的手动改动走这两个方法，by 一律是 user；碧琪动手的工具（PR ②）另走 actor = pinkie。
export function registerWhiteboard(api, {root}) {
  const store = sharedWhiteboardStore(root);
  registerSessionMethod(api, 'pinkie.whiteboard.get', ({key, since}) => store.get(key, since));
  registerSessionMethod(api, 'pinkie.whiteboard.apply', ({key, ops}) => store.apply(key, ops, 'user'));
  registerSessionMethod(api, 'pinkie.whiteboard.archive.list', () => store.listArchives());
  registerSessionMethod(api, 'pinkie.whiteboard.archive.get', ({id}) => store.getArchive(id));
  registerSessionMethod(api, 'pinkie.whiteboard.archive.save', ({key, title, items}) => store.saveArchive(key, {title, items}));
  registerSessionMethod(api, 'pinkie.whiteboard.archive.load', ({key, id, mode}) => store.loadArchive(key, {id, mode}));
  registerSessionMethod(api, 'pinkie.whiteboard.archive.rename', ({id, title}) => store.renameArchive(id, title));
  registerSessionMethod(api, 'pinkie.whiteboard.archive.delete', ({id}) => store.deleteArchive(id));
  registerSessionMethod(api, 'pinkie.whiteboard.pages.list', ({key}) => store.listPages(key));
  registerSessionMethod(api, 'pinkie.whiteboard.pages.create', ({key, title}) => store.createPage(key, {title}));
  registerSessionMethod(api, 'pinkie.whiteboard.pages.rename', ({key, id, title}) => store.renamePage(key, {id, title}));
  registerSessionMethod(api, 'pinkie.whiteboard.pages.delete', ({key, id}) => store.deletePage(key, {id}));
  return store;
}

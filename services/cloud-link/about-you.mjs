// 记忆小卡片：用户的称呼、语气、习惯、「这类事别再问」，和做东西的喜好。换电脑也记得住。
//
//   GET /about-you  → {version, doc, history, updated_at, writable, tastes}
//   PUT /about-you  {version, doc}   version 是改之前读到的那一版；对不上回 409，让电脑先合并再传
//
// doc.items 是称呼那四类；doc.tastes 是喜好（like）和满意的样子（sample）。旧版电脑不认识 tastes、传上来时不带，那就原样留着。
// 认人和别的接口一样（link_token）。登录了就能写，不分会员免费（1-1 用户：「所有人都同步」）；云端对话那边的会员限制与这里无关。
// 内容用服务器上的 ABOUT_KEY 加密后存；没配密钥这个功能整个关掉，绝不明文落盘。拿着密钥的管理员仍能解开。
// 旧版留几份是为了记歪了能退回；删掉的条目连旧版里的原文一起清掉。
import crypto from 'node:crypto';

const KINDS = new Set(['name', 'tone', 'habit', 'dontask']);
const TASTES = new Set(['like', 'sample']);
const MAX_ITEMS = 100, MAX_TASTES = 140, MAX_TEXT = 200, MAX_DOC = 16 * 1024, MAX_TASTE_DOC = 64 * 1024, KEEP = 4;
export const MAX_ABOUT_BODY = 96 * 1024;

// 只收认识的字段和长度，别的一律丢掉：这里不是通用网盘。
function checkDoc(doc, bad) {
  if (!doc || typeof doc !== 'object' || doc.v !== 1 || !Array.isArray(doc.items) || doc.items.length > MAX_ITEMS) throw bad();
  const seen = new Set();
  const items = doc.items.map(item => {
    const {id, kind, at, said, gone, text, sig} = item ?? {};
    if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id) || seen.has(id) || !KINDS.has(kind) || !Number.isSafeInteger(at) || at < 0 || typeof said !== 'boolean') throw bad();
    seen.add(id);
    if (gone === true) {
      if (!Array.isArray(sig) || sig.length > 48 || !sig.every(part => /^[0-9a-f]{8}$/.test(part))) throw bad();
      return {id, kind, at, said, gone, sig};
    }
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) throw bad();
    return {id, kind, at, said, text};
  });
  const clean = {v: 1, items};
  if (Buffer.byteLength(JSON.stringify(clean)) > MAX_DOC) throw bad();
  return clean;
}

// 喜好按场合记，带着各台电脑数到的次数；样子只有几行看得出来的特点，没有原件。
function checkTastes(list, bad) {
  if (!Array.isArray(list) || list.length > MAX_TASTES) throw bad();
  const seen = new Set();
  const tastes = list.map(item => {
    const {id, kind, at, said, gone, text, scene, by, not, look} = item ?? {};
    if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id) || seen.has(id) || !TASTES.has(kind) || !Number.isSafeInteger(at) || at < 0 || typeof said !== 'boolean') throw bad();
    seen.add(id);
    if (gone === true) return {id, kind, at, said, gone};
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT || !/^[a-z]{2,12}$/.test(scene || '')) throw bad();
    if (kind === 'sample') {
      if (!Array.isArray(look) || !look.length || look.length > 12 || !look.every(line => typeof line === 'string' && line.length <= MAX_TEXT)) throw bad();
      return {id, kind, scene, at, said, text, look};
    }
    const counts = Object.entries(by && typeof by === 'object' && !Array.isArray(by) ? by : {});
    if (counts.length > 16 || !counts.every(([device, value]) => /^[\w-]{1,16}$/.test(device) && Number.isSafeInteger(value) && value > 0) || not !== undefined && !/^[\w-]{1,40}$/.test(not)) throw bad();
    return {id, kind, scene, at, said, text, by: Object.fromEntries(counts), ...(not ? {not} : {})};
  });
  if (Buffer.byteLength(JSON.stringify(tastes)) > MAX_TASTE_DOC) throw bad();
  return tastes;
}

export function createAboutYou({db, secret, HttpError, now = Date.now}) {
  if (String(secret || '').length < 32) return null;
  const key = crypto.createHash('sha256').update(`pinkie-about-you\0${secret}`).digest();
  db.exec('CREATE TABLE IF NOT EXISTS about_you (user_id INTEGER PRIMARY KEY, version INTEGER NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  const find = db.prepare('SELECT version, body, updated_at FROM about_you WHERE user_id = ?');
  const put = db.prepare('INSERT INTO about_you (user_id, version, body, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET version = excluded.version, body = excluded.body, updated_at = excluded.updated_at');
  const bad = () => new HttpError(400, 'BAD_REQUEST', '记忆内容格式不对。');

  // 绑上账号编号：把一个人的密文挪到别人名下解不开。
  function seal(userId, value) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(`user:${userId}`));
    const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  function stored(userId) {
    const row = find.get(userId);
    if (!row) return null;
    try {
      const raw = Buffer.from(row.body, 'base64'), open = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      open.setAAD(Buffer.from(`user:${userId}`));
      open.setAuthTag(raw.subarray(12, 28));
      const value = JSON.parse(Buffer.concat([open.update(raw.subarray(28)), open.final()]).toString('utf8'));
      return {version: row.version, updated_at: row.updated_at, doc: value.doc, history: value.history};
    } catch {
      // 换过密钥或数据坏了：宁可报错，也不能当成没有、让下一次写入把它盖掉。
      throw new HttpError(503, 'ABOUT_UNREADABLE', '记忆内容暂时读不出来，请联系管理员。');
    }
  }

  // writable、tastes 是给电脑端看的：旧版只认 writable，新版看到 tastes 才把喜好传上来。
  function read(userId) {
    const row = stored(userId);
    return {version: row?.version ?? 0, doc: row?.doc ?? null, history: row?.history ?? [], updated_at: row?.updated_at ?? null, writable: true, tastes: true};
  }

  function write(userId, body) {
    const doc = checkDoc(body?.doc, bad), base = body.version;
    if (!Number.isSafeInteger(base) || base < 0) throw bad();
    const sent = body.doc.tastes === undefined ? null : checkTastes(body.doc.tastes, bad);
    // 整个写入没有 await：版本核对和写入不会被别的请求插进来。
    const row = stored(userId);
    if ((row?.version ?? 0) !== base) throw new HttpError(409, 'CONFLICT', '另一台电脑刚改过，请先同步。');
    const tastes = sent ?? row?.doc.tastes ?? [];
    const gone = new Set(doc.items.filter(item => item.gone).map(item => item.id));
    // 旧版只留称呼那四类：喜好天天在变，退回旧的没有意义。
    const history = [row && {version: row.version, at: row.updated_at, doc: {v: 1, items: row.doc.items}}, ...(row?.history ?? [])].filter(Boolean).slice(0, KEEP)
      .map(entry => ({...entry, doc: {...entry.doc, items: entry.doc.items.filter(item => item.gone || !gone.has(item.id))}}));
    put.run(userId, base + 1, seal(userId, {doc: {...doc, ...(tastes.length ? {tastes} : {})}, history}), now());
    return {version: base + 1};
  }

  return {read, write};
}

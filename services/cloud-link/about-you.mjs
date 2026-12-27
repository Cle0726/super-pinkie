// 记忆小卡片：用户的称呼、语气、习惯，和「这类事别再问」。会员换电脑也记得住。
//
//   GET /about-you  → {version, doc, history, updated_at, writable}
//   PUT /about-you  {version, doc}   version 是改之前读到的那一版；对不上回 409，让电脑先合并再传
//
// 认人和别的接口一样（link_token）。会员能写；免费档和到期的只能读和删（新的一版里只许少、不许多）。
// 内容用服务器上的 ABOUT_KEY 加密后存；没配密钥这个功能整个关掉，绝不明文落盘。拿着密钥的管理员仍能解开。
// 旧版留几份是为了记歪了能退回；删掉的条目连旧版里的原文一起清掉。
import crypto from 'node:crypto';

const KINDS = new Set(['name', 'tone', 'habit', 'dontask']);
const MAX_ITEMS = 100, MAX_TEXT = 200, MAX_DOC = 16 * 1024, KEEP = 4;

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

// 没有会员时只允许删：新的一版里每一条现有内容都得原样出现在上一版里。
function onlyRemoves(before, after) {
  if (!before) return false;
  const old = new Map(before.items.filter(item => !item.gone).map(item => [item.id, item]));
  return after.items.every(item => item.gone || (old.get(item.id)?.text === item.text && old.get(item.id)?.kind === item.kind));
}

export function createAboutYou({db, secret, membership, HttpError, now = Date.now}) {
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
  const paid = async userId => Boolean(membership) && (await membership.status(userId)).plan !== 'free';

  async function read(userId) {
    // 会员服务一时连不上，照样能读。
    const writable = await paid(userId).catch(() => false);
    const row = stored(userId);
    return {version: row?.version ?? 0, doc: row?.doc ?? null, history: row?.history ?? [], updated_at: row?.updated_at ?? null, writable};
  }

  async function write(userId, body) {
    const doc = checkDoc(body?.doc, bad), base = body.version;
    if (!Number.isSafeInteger(base) || base < 0) throw bad();
    let member = false, trouble = null;
    try { member = await paid(userId); } catch (error) { trouble = error; }
    // 从这里到写入没有 await：版本核对和写入不会被别的请求插进来。
    const row = stored(userId);
    if ((row?.version ?? 0) !== base) throw new HttpError(409, 'CONFLICT', '另一台电脑刚改过，请先同步。');
    if (!member && !onlyRemoves(row?.doc, doc)) throw trouble || new HttpError(403, 'NOT_MEMBER', '开通会员后换电脑才记得住。');
    const gone = new Set(doc.items.filter(item => item.gone).map(item => item.id));
    const history = [row && {version: row.version, at: row.updated_at, doc: row.doc}, ...(row?.history ?? [])].filter(Boolean).slice(0, KEEP)
      .map(entry => ({...entry, doc: {...entry.doc, items: entry.doc.items.filter(item => item.gone || !gone.has(item.id))}}));
    put.run(userId, base + 1, seal(userId, {doc, history}), now());
    return {version: base + 1};
  }

  return {read, write};
}

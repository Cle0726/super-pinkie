// 云端用户资料（昵称、称呼、简介、头像、印章色、回复风格），挂在官方账号下，跨电脑与双端手机同步。
import {randomUUID} from 'node:crypto';

export const PRESET_AVATARS = new Set(['pinkie', 'star', 'cupcake', 'cat', 'leaf', 'wave', 'ribbon', 'spark']);
export const ACCENT_PRESETS = new Set(['rose', 'sakura', 'cobalt', 'sage', 'amber', 'plum']);
export const PROFILE_STYLES = new Set(['auto', 'short', 'steps']);
export const MAX_AVATAR_B64 = 196608;
export const MAX_PROFILE_BODY = 384 * 1024;
const MIN_DIM = 64;
const MAX_DIM = 512;
const BIDI_OR_CTL = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;

function validPng(b) {
  if (b.length < 33) return false;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!b.subarray(0, 8).equals(sig)) return false;
  if (b.toString('ascii', 12, 16) !== 'IHDR') return false;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  return w === h && w >= MIN_DIM && w <= MAX_DIM;
}

function validJpeg(b) {
  if (b.length < 32 || b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let p = 2; p + 4 < b.length;) {
    if (b[p] !== 0xff) return false;
    while (p < b.length && b[p] === 0xff) p++;
    if (p >= b.length) return false;
    const kind = b[p];
    if (kind === 0xd9) return frame;
    if (kind === 0x01 || (kind >= 0xd0 && kind <= 0xd8)) { p++; continue; }
    if (p + 2 >= b.length) return false;
    const size = b.readUInt16BE(p + 1);
    if (size < 2 || p + 1 + size > b.length) return false;
    if (kind === 0xda) return frame;
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      if (frame || ![0xc0, 0xc2].includes(kind) || size < 11) return false;
      const h = b.readUInt16BE(p + 4), w = b.readUInt16BE(p + 6);
      if (w !== h || w < MIN_DIM || w > MAX_DIM) return false;
      frame = true;
    }
    p += 1 + size;
  }
  return false;
}

export function validAvatar(value) {
  if (value === '') return true;
  if (typeof value !== 'string') return false;
  if (value.startsWith('preset:')) return PRESET_AVATARS.has(value.slice(7));
  if (value.length > MAX_AVATAR_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const b = Buffer.from(value, 'base64');
  if (b.length < 32 || b.toString('base64') !== value) return false;
  return validJpeg(b) || validPng(b);
}

export function normalizeAccent(value) {
  if (value === undefined || value === null || value === '') return 'rose';
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (ACCENT_PRESETS.has(clean)) return clean;
  if (/^#[0-9a-f]{6}$/.test(clean)) return clean;
  return null;
}

export function createCloudProfile({db, HttpError, now = Date.now, lookupUser = null, updateRelayName = null}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id INTEGER PRIMARY KEY,
      display_name TEXT NOT NULL DEFAULT '',
      call_name TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      avatar TEXT NOT NULL DEFAULT '',
      accent TEXT NOT NULL DEFAULT 'rose',
      style TEXT NOT NULL DEFAULT 'auto',
      revision TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  const getStmt = db.prepare('SELECT display_name, call_name, bio, avatar, accent, style, revision, updated_at FROM user_profiles WHERE user_id = ?');
  const upsertStmt = db.prepare(`
    INSERT INTO user_profiles (user_id, display_name, call_name, bio, avatar, accent, style, revision, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      display_name = excluded.display_name,
      call_name = excluded.call_name,
      bio = excluded.bio,
      avatar = excluded.avatar,
      accent = excluded.accent,
      style = excluded.style,
      revision = excluded.revision,
      updated_at = excluded.updated_at
  `);
  const nameCache = new Map();
  const bad = message => new HttpError(400, 'BAD_PROFILE', message);

  async function resolveFallbackName(userId, explicit = '') {
    const clean = typeof explicit === 'string' ? explicit.trim().slice(0, 40) : '';
    if (clean) return clean;
    const hit = nameCache.get(userId);
    if (hit && hit.until > now()) return hit.name;
    if (!lookupUser) return '';
    try {
      const info = await lookupUser(userId);
      const name = String(info?.display_name || info?.username || '').trim().slice(0, 40);
      if (name) {
        if (nameCache.size > 4000) nameCache.clear();
        nameCache.set(userId, {name, until: now() + 300_000});
      }
      return name;
    } catch {
      return '';
    }
  }

  function formatRow(userId, row, fallback) {
    if (!row) {
      return {
        displayName: fallback,
        callName: '',
        bio: '',
        avatar: '',
        accent: 'rose',
        style: 'auto',
        revision: `init-${userId}`,
        updatedAt: 0,
      };
    }
    return {
      displayName: row.display_name || fallback,
      callName: row.call_name || '',
      bio: row.bio || '',
      avatar: validAvatar(row.avatar) ? row.avatar : '',
      accent: normalizeAccent(row.accent) || 'rose',
      style: PROFILE_STYLES.has(row.style) ? row.style : 'auto',
      revision: row.revision,
      updatedAt: Number(row.updated_at) || 0,
    };
  }

  async function read(userId, fallback = '') {
    const row = getStmt.get(userId);
    const name = row?.display_name ? row.display_name : await resolveFallbackName(userId, fallback);
    return formatRow(userId, row, name);
  }

  async function write(userId, body = {}, {fallback = ''} = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('资料格式不对。');
    const existing = getStmt.get(userId);
    const baseName = existing?.display_name || await resolveFallbackName(userId, fallback);
    const current = formatRow(userId, existing, baseName);

    if (body.force !== true && typeof body.revision === 'string' && body.revision && existing && body.revision !== existing.revision) {
      throw new HttpError(409, 'PROFILE_CONFLICT', '资料已在其他设备上更新，请刷新后再保存。');
    }

    let displayName = current.displayName;
    if (body.displayName !== undefined) {
      const clean = typeof body.displayName === 'string' ? body.displayName.trim() : '';
      if (!clean || Array.from(clean).length > 40 || BIDI_OR_CTL.test(clean)) {
        throw bad('昵称需要 1 到 40 个字符，不能包含换行。');
      }
      displayName = clean;
    } else if (!displayName) {
      throw bad('请先填写昵称。');
    }

    let callName = current.callName;
    if (body.callName !== undefined) {
      const clean = typeof body.callName === 'string' ? body.callName.trim() : '';
      if (Array.from(clean).length > 24 || BIDI_OR_CTL.test(clean)) {
        throw bad('称呼最多 24 个字符，不能包含换行。');
      }
      callName = clean;
    }

    let bio = current.bio;
    if (body.bio !== undefined) {
      const clean = typeof body.bio === 'string' ? body.bio.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim() : '';
      if (Array.from(clean).length > 120 || BIDI_OR_CTL.test(clean)) {
        throw bad('简介最多 120 个字符。');
      }
      bio = clean;
    }

    let avatar = current.avatar;
    if (body.avatar !== undefined) {
      if (!validAvatar(body.avatar)) {
        throw bad('头像格式不正确或文件太大，请重新选择。');
      }
      avatar = body.avatar;
    }

    let accent = current.accent;
    if (body.accent !== undefined) {
      const norm = normalizeAccent(body.accent);
      if (!norm) throw bad('主题配色格式不对。');
      accent = norm;
    }

    let style = current.style;
    if (body.style !== undefined) {
      if (!PROFILE_STYLES.has(body.style)) throw bad('请选择回复风格。');
      style = body.style;
    }

    const revision = randomUUID();
    const updatedAt = now();
    upsertStmt.run(userId, displayName, callName, bio, avatar, accent, style, revision, updatedAt);
    nameCache.set(userId, {name: displayName, until: updatedAt + 300_000});

    if (updateRelayName && displayName !== baseName) {
      void Promise.resolve(updateRelayName(userId, displayName)).catch(() => {});
    }

    return {displayName, callName, bio, avatar, accent, style, revision, updatedAt};
  }

  return {read, write};
}

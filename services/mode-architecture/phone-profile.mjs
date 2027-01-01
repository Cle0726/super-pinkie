// Shared by desktop, cloud-link, and connected phones. Not a change to the relay login or a memory entry.
import {createHash, randomUUID} from 'node:crypto';
import path from 'node:path';
import {readJson, writeJson} from './phone-store.mjs';

export const PRESET_AVATARS = new Set(['pinkie', 'star', 'cupcake', 'cat', 'leaf', 'wave', 'ribbon', 'spark']);
export const ACCENT_PRESETS = new Set(['rose', 'sakura', 'cobalt', 'sage', 'amber', 'plum']);
const MAX_AVATAR_B64 = 196608;
const MIN_DIM = 64;
const MAX_DIM = 512;
const BIDI_OR_CTL = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;

const styles = new Map([
  ['auto', ''],
  ['short', '手机对话偏好：先说结论，尽量简短；关键风险和验证结果不能省略。'],
  ['steps', '手机对话偏好：用通俗的分步说明，区分进行中和已核实的结果。'],
]);
const fail = message => { throw Object.assign(new Error(message), {plain: true}); };

function validPng(b) {
  if (b.length < 33) return false;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!b.subarray(0, 8).equals(sig) || b.toString('ascii', 12, 16) !== 'IHDR') return false;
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

// All clients re-encode a square thumbnail or use an official preset stamp. Reject foreign URLs and oversized payloads.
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

export function createProfile(stateDir, account) {
  function current() {
    const user = account();
    if (!stateDir || !user?.username) fail('请先在电脑端登录。');
    const owner = createHash('sha256').update(user.username).digest('hex');
    const file = path.join(stateDir, 'profiles', owner + '.json');
    const row = readJson(file, {});
    const fallback = String(user.displayName || user.username).slice(0, 40);
    return {file, fallback, data: {
      displayName: row.displayName || fallback,
      callName: typeof row.callName === 'string' ? row.callName : '',
      bio: typeof row.bio === 'string' ? row.bio : '',
      avatar: validAvatar(row.avatar) ? row.avatar : '',
      accent: normalizeAccent(row.accent) || 'rose',
      style: styles.has(row.style) ? row.style : 'auto',
      revision: row.revision || owner,
      updatedAt: Number.isFinite(Number(row.updatedAt)) ? Number(row.updatedAt) : 0,
    }};
  }

  function save({displayName, callName, bio, avatar, accent, style, revision, force} = {}) {
    const {file, data, fallback} = current();
    if (force !== true && revision !== data.revision) fail('资料已变更，请重新读取后再保存。');
    const name = typeof displayName === 'string' ? displayName.trim() : '';
    if (!name || Array.from(name).length > 40 || BIDI_OR_CTL.test(name)) fail('昵称需要 1 到 40 个字符，不能包含换行。');

    let nextCallName = data.callName;
    if (callName !== undefined) {
      const clean = typeof callName === 'string' ? callName.trim() : '';
      if (Array.from(clean).length > 24 || BIDI_OR_CTL.test(clean)) fail('称呼最多 24 个字符，不能包含换行。');
      nextCallName = clean;
    }

    let nextBio = data.bio;
    if (bio !== undefined) {
      const clean = typeof bio === 'string' ? bio.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim() : '';
      if (Array.from(clean).length > 120 || BIDI_OR_CTL.test(clean)) fail('简介最多 120 个字符。');
      nextBio = clean;
    }

    const nextAvatar = avatar === undefined ? data.avatar : avatar;
    if (!validAvatar(nextAvatar)) fail('头像格式不正确，请重新选择照片。');

    const nextAccent = accent === undefined ? data.accent : normalizeAccent(accent);
    if (!nextAccent) fail('主题配色格式不对。');

    const nextStyle = style === undefined ? data.style : style;
    if (!styles.has(nextStyle)) fail('请选择回复风格。');

    const next = {
      displayName: name === fallback ? '' : name,
      callName: nextCallName,
      bio: nextBio,
      avatar: nextAvatar,
      accent: nextAccent,
      style: nextStyle,
      revision: randomUUID(),
      updatedAt: Date.now(),
    };
    writeJson(file, next);
    return {...next, displayName: name};
  }

  function applyRemote(remote) {
    if (!remote || typeof remote !== 'object') return current().data;
    const {file, data, fallback} = current();
    const remoteUpdated = Number(remote.updatedAt) || 0;
    if (remoteUpdated <= 0 && data.updatedAt > 0) return data;
    if (data.updatedAt > 0 && remoteUpdated > 0 && remoteUpdated < data.updatedAt) return data;
    const name = typeof remote.displayName === 'string' && remote.displayName.trim() && Array.from(remote.displayName.trim()).length <= 40 && !BIDI_OR_CTL.test(remote.displayName.trim())
      ? remote.displayName.trim()
      : data.displayName;
    const callName = typeof remote.callName === 'string' && Array.from(remote.callName.trim()).length <= 24 && !BIDI_OR_CTL.test(remote.callName.trim())
      ? remote.callName.trim()
      : data.callName;
    const bioRaw = typeof remote.bio === 'string' ? remote.bio.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim() : null;
    const bio = bioRaw !== null && Array.from(bioRaw).length <= 120 && !BIDI_OR_CTL.test(bioRaw) ? bioRaw : data.bio;
    const avatar = validAvatar(remote.avatar) ? remote.avatar : data.avatar;
    const accent = normalizeAccent(remote.accent) || data.accent;
    const style = styles.has(remote.style) ? remote.style : data.style;
    const revision = typeof remote.revision === 'string' && remote.revision ? remote.revision : data.revision;
    const updatedAt = Math.max(remoteUpdated, data.updatedAt);
    const next = {
      displayName: name === fallback ? '' : name,
      callName,
      bio,
      avatar,
      accent,
      style,
      revision,
      updatedAt,
    };
    writeJson(file, next);
    return {...next, displayName: name};
  }

  function preference() {
    try {
      const data = current().data;
      const parts = [];
      if (data.callName) parts.push(`称呼偏好：称呼用户为「${data.callName}」。`);
      const styleNote = styles.get(data.style);
      if (styleNote) parts.push(styleNote);
      return parts.join('\n');
    } catch {
      return '';
    }
  }

  return {get: () => current().data, save, applyRemote, preference};
}

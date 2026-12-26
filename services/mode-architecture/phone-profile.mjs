// Shared by desktop and its connected phones. Not a change to the relay login or a memory entry.
import {createHash, randomUUID} from 'node:crypto';
import path from 'node:path';
import {readJson, writeJson} from './phone-store.mjs';

const styles = new Map([
  ['auto', ''],
  ['short', '手机对话偏好：先说结论，尽量简短；关键风险和验证结果不能省略。'],
  ['steps', '手机对话偏好：用通俗的分步说明，区分进行中和已核实的结果。'],
]);
const fail = message => { throw Object.assign(new Error(message), {plain:true}); };

// All clients re-encode a square thumbnail. Reject foreign URLs, metadata-only data and huge decodes.
function validAvatar(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || value.length > 98304 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const b = Buffer.from(value, 'base64');
  if (b.length < 32 || b.toString('base64') !== value || b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length-2) !== 0xffd9) return false;
  let frame = false;
  for (let p=2; p+4<b.length;) {
    if (b[p] !== 0xff) return false;
    const kind=b[p+1], size=b.readUInt16BE(p+2);
    if (size<2 || p+2+size>=b.length) return false;
    if (kind===0xda) return frame;
    if (kind>=0xc0 && kind<=0xcf && ![0xc4,0xc8,0xcc].includes(kind)) {
      if (frame || ![0xc0,0xc2].includes(kind) || size<11 || b.readUInt16BE(p+5)!==192 || b.readUInt16BE(p+7)!==192) return false;
      frame=true;
    }
    p+=2+size;
  }
  return false;
}

export function createProfile(stateDir, account) {
  function current() {
    const user=account();
    if (!stateDir || !user?.username) fail('请先在电脑端登录。');
    const owner=createHash('sha256').update(user.username).digest('hex');
    const file=path.join(stateDir, 'profiles', owner+'.json');
    const row=readJson(file, {});
    const fallback=String(user.displayName || user.username).slice(0,40);
    return {file, fallback, data:{
      displayName: row.displayName || fallback,
      avatar: validAvatar(row.avatar) ? row.avatar : '',
      style: styles.has(row.style) ? row.style : 'auto',
      revision: row.revision || owner,
    }};
  }
  function save({displayName, avatar, style, revision}={}) {
    const {file, data, fallback}=current();
    if (revision!==data.revision) fail('资料已变更，请重新读取后再保存。');
    const name=typeof displayName==='string' ? displayName.trim() : '';
    if (!name || Array.from(name).length>40 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name)) fail('昵称需要 1 到 40 个字符，不能包含换行。');
    if (!styles.has(style)) fail('请选择回复风格。');
    if (!validAvatar(avatar)) fail('头像格式不正确，请重新选择照片。');
    const next={displayName:name===fallback ? '' : name, avatar, style, revision:randomUUID()};
    writeJson(file,next);
    return {...next,displayName:name};
  }
  function preference() {
    try { return styles.get(current().data.style); } catch { return ''; }
  }
  return {get:()=>current().data, save, preference};
}

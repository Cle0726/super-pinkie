// 注册和找回密码。账号、验证码、发信都归中转站（new-api），这里管邀请码，并把几步合成一步。
//
//   GET  /signup            → {open}
//   POST /signup/code       {email, invite}                         发 6 位验证码
//   POST /signup            {email, code, password, name, invite}   建账号 → 之后用邮箱和密码照常登录
//   POST /password/code     {email}                                 发重设密码的邮件，里面的链接打开 reset.html
//   POST /password/reset    {email, token, password}
//
// 中转站自己的注册接口在公网上也够得着，所以邀请码不只拦在这里：没经过这里的新账号拿不到免费档（allowed）。
import crypto from 'node:crypto';
import fs from 'node:fs/promises';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const cleanInvite = code => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);
const EMAIL = /^[^\s@<>"(),:;\\[\]]{1,40}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export function prepareInvites(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, tail TEXT NOT NULL, room INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS joined (username TEXT PRIMARY KEY, invite TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value TEXT NOT NULL);`);
}

export function mintInvite(db, {room = 1, note = ''} = {}, now = Date.now()) {
  if (!Number.isSafeInteger(room) || room < 1 || room > 1000) throw new Error('人数要在 1 到 1000 之间');
  prepareInvites(db);
  const code = Array.from({length: 10}, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
  db.prepare('INSERT INTO invites (hash, tail, room, note, created_at) VALUES (?, ?, ?, ?, ?)').run(sha256(code), code.slice(-4), room, note, now);
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

export function createSignup({db, base, admin, HttpError, throttle, fetchImpl = globalThis.fetch, now = Date.now}) {
  prepareInvites(db);
  const find = db.prepare('SELECT hash, room, used, enabled FROM invites WHERE hash = ?');
  const take = db.prepare('UPDATE invites SET used = used + 1 WHERE hash = ? AND enabled = 1 AND used < room');
  const giveBack = db.prepare('UPDATE invites SET used = used - 1 WHERE hash = ? AND used > 0');
  const join = db.prepare('INSERT OR REPLACE INTO joined (username, invite, at) VALUES (?, ?, ?)');
  const joined = db.prepare('SELECT 1 FROM joined WHERE username = ?');
  const down = () => new HttpError(503, 'RELAY_DOWN', '账号服务暂时不可用，请稍后再试。');
  const bad = message => new HttpError(400, 'BAD_REQUEST', message);
  let seen = {at: 0, open: false};

  // unsure：没等到回答，不知道做没做成。
  async function call(method, route, {body, token, userId, headers, ip} = {}) {
    let response, json = null;
    try {
      response = await fetchImpl(base + route, {method, redirect: 'error', signal: AbortSignal.timeout(15_000), headers: {Accept: 'application/json', 'Accept-Language': 'en', ...(ip ? {'X-Real-IP': ip, 'X-Forwarded-For': ip} : {}),
        ...(token ? {Authorization: `Bearer ${token}`, 'New-Api-User': String(userId)} : {}), ...(body ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body && JSON.stringify(body)});
      json = JSON.parse(await response.text());
    } catch { if (!response || response.ok) throw Object.assign(down(), {unsure: true}); }
    if (response.status === 429) throw new HttpError(429, 'RATE_LIMITED', '太频繁了，过一分钟再试。');
    if (response.status >= 500) throw Object.assign(down(), {unsure: true});
    return {ok: response.ok && json?.success !== false, data: json?.data, message: String(json?.message ?? '')};
  }
  const asAdmin = (method, route, body) => call(method, route, {body, token: admin.token, userId: admin.userId});

  async function open() {
    if (now() - seen.at > 30_000) {
      const {ok, data} = await call('GET', '/api/status');
      if (!ok) throw down();
      seen = {at: now(), open: data?.register_enabled === true && data?.email_verification === true};
    }
    return seen.open;
  }
  async function needOpen() { if (!await open()) throw new HttpError(503, 'SIGNUP_CLOSED', '现在还不能注册。'); }

  function emailOf(value) {
    const email = String(value ?? '').trim().toLowerCase();
    if (email.length > 50 || !EMAIL.test(email)) throw bad('邮箱不对，请检查后再试。');
    return email;
  }
  function passwordOf(value) {
    const password = typeof value === 'string' ? value : '';
    if (password.length < 8 || password.length > 64) throw bad('密码要 8 到 64 位。');
    return password;
  }
  function inviteOf(value) {
    const row = find.get(sha256(cleanInvite(value)));
    if (!row || !row.enabled) throw new HttpError(404, 'BAD_INVITE', '邀请码不对，请检查后再试。');
    if (row.used >= row.room) throw new HttpError(409, 'INVITE_FULL', '这个邀请码的名额用完了。');
    return row.hash;
  }
  // 猜邀请码、猜验证码、拿别人邮箱刷信，都在这里慢下来。
  function slow(kind, ip, email) { throttle(`${kind}:ip:${ip}`, 10); if (email) throttle(`${kind}:mail:${sha256(email)}`, kind === 'mail' ? 2 : 5); throttle(`${kind}:all`, 120); }

  async function sendCode(body, ip) {
    slow('invite', ip);
    await needOpen();
    const email = emailOf(body.email);
    inviteOf(body.invite);
    slow('mail', ip, email);
    const {ok} = await call('GET', `/api/verification?email=${encodeURIComponent(email)}`, {ip, headers: {'Accept-Language': 'zh-CN'}});
    if (!ok) throw new HttpError(502, 'MAIL_FAILED', '验证码没发出去，请稍后再试。');
    return {ok: true, wait: 60};
  }

  const nameFor = email => `${email.split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 13) || 'pinkie'}_${crypto.randomBytes(3).toString('hex')}`;
  async function register(body, ip) {
    slow('join', ip, String(body.email ?? '').trim().toLowerCase());
    await needOpen();
    const email = emailOf(body.email), password = passwordOf(body.password), code = String(body.code ?? '').trim().toLowerCase();
    const name = String(body.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (!/^[0-9a-z]{6}$/.test(code)) throw new HttpError(400, 'BAD_CODE', '验证码不对或过期了。');
    if ([...name].length > 20) throw bad('名字最多 20 个字。');
    const invite = inviteOf(body.invite), username = nameFor(email);
    // 先占名额再建账号：同一个码不会多放人进来。
    if (take.run(invite).changes !== 1) throw new HttpError(409, 'INVITE_FULL', '这个邀请码的名额用完了。');
    let made;
    try { made = await call('POST', '/api/user/register', {ip, body: {username, password, email, verification_code: code}}); }
    catch (error) { if (error.unsure) join.run(username, invite, now()); else giveBack.run(invite); throw error; }
    if (!made.ok) {
      giveBack.run(invite);
      if (/verification code/i.test(made.message)) throw new HttpError(400, 'BAD_CODE', '验证码不对或过期了。');
      if (/already in use|already exists/i.test(made.message)) throw new HttpError(409, 'EMAIL_TAKEN', '这个邮箱注册过了，直接登录就行。');
      throw new HttpError(502, 'SIGNUP_FAILED', '没有注册成功，请稍后再试。');
    }
    join.run(username, invite, now());
    // 名字没写上不影响用。
    if (name) await rename(username, name).catch(() => {});
    return {ok: true, username, name: name || username};
  }
  async function rename(username, name) {
    const {data} = await asAdmin('GET', `/api/user/search?keyword=${encodeURIComponent(username)}&p=1&page_size=10`);
    const user = (data?.items ?? []).find(row => row.username === username);
    if (user) await asAdmin('PUT', '/api/user/', {id: user.id, username, display_name: name, group: user.group, quota: user.quota, remark: user.remark ?? ''});
  }

  async function sendReset(body, ip) {
    const email = emailOf(body.email);
    slow('mail', ip, email);
    const {ok} = await call('GET', `/api/reset_password?email=${encodeURIComponent(email)}`, {ip, headers: {'Accept-Language': 'zh-CN'}});
    if (!ok) throw new HttpError(502, 'MAIL_FAILED', '邮件没发出去，请稍后再试。');
    // 有没有这个邮箱都一样回答，不让人拿它查谁注册过。
    return {ok: true, wait: 60};
  }
  // 中转站重设后只给一个随机密码，马上拿它登录一次，换成用户自己定的。
  async function reset(body, ip) {
    const email = emailOf(body.email), password = passwordOf(body.password), token = String(body.token ?? '');
    slow('reset', ip, email);
    if (!/^[0-9a-f]{32}$/.test(token)) throw new HttpError(400, 'BAD_LINK', '链接不对或过期了，请重新申请。');
    const first = await call('POST', '/api/user/reset', {ip, body: {email, token}});
    if (!first.ok || typeof first.data !== 'string') throw new HttpError(400, 'BAD_LINK', '链接不对或过期了，请重新申请。');
    const again = () => new HttpError(502, 'RESET_FAILED', '新密码没有存上，请重新申请一封邮件。');
    const login = await call('POST', '/api/user/login', {ip, body: {username: email, password: first.data}}).catch(() => null);
    if (!login?.ok || !login.data?.access_token) throw again();
    const me = {token: login.data.access_token, userId: login.data.user?.id, ip};
    try {
      const proof = await call('POST', '/api/verify', {...me, body: {method: 'password', scope: 'account.password.change', password: first.data}});
      const saved = proof.ok && await call('PUT', '/api/user/self', {...me, headers: {'X-Security-Proof': String(proof.data?.proof_token ?? '')}, body: {password, original_password: first.data}});
      if (!saved?.ok) throw again();
      me.token = saved.data?.access_token || me.token;
    } catch { throw again(); }
    finally { await call('POST', '/api/user/auth/logout', {...me, body: {}}).catch(() => {}); }
    return {ok: true};
  }

  // 免费档只给：装上邀请码之前就有的人，和从这里注册的人。中控台建的人一建好就有档位，走不到这里。
  async function lastOpenUser() {
    let last = Number(db.prepare("SELECT value FROM facts WHERE name = 'last_open_user'").get()?.value);
    if (!last) {
      const {ok, data} = await asAdmin('GET', '/api/user/?p=1&page_size=100');
      const ids = (data?.items ?? []).map(row => row.id);
      if (!ok || !ids.length || data.total > ids.length) throw down();
      last = Math.max(...ids);
      db.prepare("INSERT OR IGNORE INTO facts (name, value) VALUES ('last_open_user', ?)").run(String(last));
    }
    return last;
  }
  async function allowed(userId) {
    if (userId <= await lastOpenUser()) return true;
    const {ok, data} = await asAdmin('GET', `/api/user/${userId}`);
    if (!ok) throw down();
    return Boolean(joined.get(String(data?.username ?? '')));
  }

  const page = () => fs.readFile(new URL('./reset.html', import.meta.url));
  return {open, lastOpenUser, sendCode, register, sendReset, reset, allowed, page};
}

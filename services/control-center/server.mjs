// Super Pinkie 中控台：会员、兑换码、模型线路、号池、记录、服务。接口约定见同目录 README.md。
import http from 'node:http';
import fs from 'node:fs/promises';
import {statfs} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {PLANS, mint, prepare} from '../cloud-link/membership.mjs';
import {mintInvite, prepareInvites} from '../cloud-link/signup.mjs';
import {MailError, sendTest, renderResetGiftMail, sendResetGiftMail, createPinkieMailBridge} from './mail.mjs';
import {HttpError, bad, createRelay} from './relay.mjs';
import {awsPool, createPools, gptPool, workbuddyPool} from './pools.mjs';
import {withWorkbuddy} from './workbuddy-transfer.mjs';
import {createCore, createPlatforms} from './platforms.mjs';
import {createRelayPlatforms} from './relay-platforms.mjs';
import {createSettings} from './settings.mjs';
import {qoderPool} from './qoder.mjs';
import {createDoubaoPool, DOUBAO_MODELS} from './doubao.mjs';
import {createMusePool, createDotPool, MUSE_MODELS, DOT_MODELS} from './muse-dot.mjs';
import {createCuePool, createHarkPool, CUE_MODELS, HARK_MODELS} from './cue-hark.mjs';
import {createFlowPool, FLOW_MODELS} from './flow.mjs';
import {withFlow} from './flow-transfer.mjs';
import {createFreeRouterClient} from './free-router-client.mjs';
import {createMediaBridge, MEDIA_MODELS} from './media-bridge.mjs';
import {createModelRouter, ROUTED_V1_PATHS} from './model-router.mjs';
import {enrichModelsListPayload} from './model-catalog-meta.mjs';
import {buildZip} from './zip.mjs';
import {createLoginBrowser} from './login-browser.mjs';
import {createMemberMemory} from '../cloud-link/member-memory.mjs';
import {readRemoteTraffic} from '../cloud-link/traffic.mjs';

const BASE = '/console/', SESSION_MS = 12 * 3600_000, COOKIE = 'pinkie_console';
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon'};
const HEADERS = {'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"};
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const planName = id => PLANS.find(plan => plan.id === id)?.name ?? id;
const text = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const MAILBOX = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const newPassword = () => Array.from({length: 14}, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');

export function createConsole({db, links, relay, pools, platforms = null, core = null, freeRouter = null, doubao = null, doubaoProxyKey = '', muse = null, museProxyKey = '', dot = null, dotProxyKey = '', cue = null, cueProxyKey = '', hark = null, harkProxyKey = '', flow = null, flowProxyKey = '', media = null, mediaProxyKey = '', modelRouter = null, mailBridge = null, loginBrowser = null, sendMail = sendTest, sendGiftMail = sendResetGiftMail, services = async () => ({}), linkReady = async () => true, root = fileURLToPath(new URL('./public/', import.meta.url)), gateway = 'http://10.88.0.1:8317', now = Date.now, log = console.log}) {
  const browser = loginBrowser ?? (platforms ? createLoginBrowser({platforms, now}) : null);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL DEFAULT '', until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS acts (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notes (hash TEXT PRIMARY KEY, note TEXT NOT NULL);`);
  try { db.exec("ALTER TABLE sessions ADD COLUMN username TEXT NOT NULL DEFAULT ''"); } catch {}
  prepare(links);
  prepareInvites(links);
  links.exec('PRAGMA busy_timeout = 5000');
  const memberMemory = createMemberMemory(links, {HttpError, buildZip, now});
  const settings = createSettings({relay, core, db, links, linkReady});
  const hits = new Map();
  function throttle(key, limit) {
    const minute = Math.floor(now() / 60_000), hit = hits.get(key);
    if (hits.size > 5000) hits.clear();
    if (hit?.minute === minute) { if (++hit.count > limit) throw new HttpError(429, 'RATE_LIMITED', '请求太频繁，请稍后再试。'); }
    else hits.set(key, {minute, count: 1});
  }
  const cookieOf = req => new RegExp(`(?:^|; )${COOKIE}=([\\w-]{43})(?:;|$)`).exec(req.headers.cookie || '')?.[1];
  const cookie = (value, seconds) => `${COOKIE}=${value}; Path=${BASE}; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`;
  function sessionOf(req) {
    const token = cookieOf(req), row = token && db.prepare('SELECT name, username, until FROM sessions WHERE hash = ?').get(sha256(token));
    if (!row || row.until <= now()) throw new HttpError(401, 'UNAUTHORIZED', '请先登录。');
    return {name: row.name, username: row.username || ''};
  }
  const who = req => sessionOf(req).name;
  const act = (name, what) => { db.prepare('INSERT INTO acts (at, who, what) VALUES (?, ?, ?)').run(now(), name, what); };
  function cleanupDeletedMember(userId) {
    let devicesRemoved = 0;
    try { devicesRemoved = Number(links.prepare('DELETE FROM devices WHERE user_id = ?').run(userId).changes) || 0; } catch {}
    try { links.prepare('DELETE FROM events WHERE user_id = ?').run(userId); } catch {}
    try { memberMemory.purgeUser(userId); } catch {}
    return devicesRemoved;
  }

  async function readBody(req, limit = 32_768) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'BAD_TYPE', '只接受 JSON。');
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw new HttpError(413, 'TOO_LARGE', '内容太大。'); chunks.push(chunk); }
    let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw bad('JSON 格式不对。'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('JSON 格式不对。');
    return body;
  }

  async function overview() {
    const [members, rows, all] = await Promise.all([relay.members(), relay.usage(7), platforms ? platforms.all().then(state => { if (state.message) throw new HttpError(503, 'CORE_DOWN', state.message); return state.platforms; }).catch(error => ({message: error.message})) : pools.all()]), week = relay.byDay(rows), today = week.at(-1);
    const byPlan = Object.fromEntries(PLANS.map(plan => [plan.id, members.filter(member => member.plan === plan.id).length])), alerts = [];
    if (platforms) {
      if (!Array.isArray(all)) alerts.push({level: 'bad', text: all.message || '平台内核没有回应。', page: 'pools'});
      else for (const item of all) {
        const on = item.total - item.off;
        if (item.kind === 'custom' || !item.total) continue;
        if (!item.ready) alerts.push({level: 'bad', text: on && item.expired === on ? `${item.name} 登录全部失效` : `${item.name} 没有可用的账号`, page: 'pools'});
        else if (item.expired) alerts.push({level: 'warn', text: `${item.name} 有 ${item.expired} 个账号要重新登录`, page: 'pools'});
      }
    } else for (const pool of all) {
      const on = pool.accounts.filter(account => account.enabled);
      if (!pool.accounts.length) continue;
      if (!on.some(account => account.state === 'ready')) alerts.push({level: 'bad', text: on.length && on.every(account => account.state === 'expired') ? `${pool.name} 号池登录全部失效` : `${pool.name} 号池没有可用的账号`, page: 'pools'});
      else if (on.some(account => account.state === 'expired')) alerts.push({level: 'warn', text: `${pool.name} 有 ${on.filter(account => account.state === 'expired').length} 个账号要重新登录`, page: 'pools'});
    }
    const full = members.filter(member => member.enabled && member.usedPercent >= 100), bare = members.filter(member => member.enabled && !member.plan);
    const line = settings.valueById('alert.percent'), near = members.filter(member => member.enabled && member.usedPercent >= line && member.usedPercent < 100);
    if (full.length) alerts.push({level: 'warn', text: `${full.length} 位会员本周用量已用完`, page: 'members'});
    if (near.length) alerts.push({level: 'warn', text: `${near.length} 位会员本周用量超过 ${line}%`, page: 'members'});
    if (bare.length) alerts.push({level: 'warn', text: `${bare.length} 位会员还没有档位`, page: 'members'});
    return {members: {total: members.length, active7d: members.filter(member => member.lastSeenAt > now() - 7 * 86400_000).length, byPlan}, today: {requests: today.requests, tokens: today.tokens, cost: today.cost}, week, models: relay.byModel(rows).slice(0, 8), alerts};
  }

  function devices(userId) {
    try { return links.prepare('SELECT name, platform, created_at FROM devices WHERE user_id = ? ORDER BY created_at DESC').all(userId).map(row => ({name: row.name, kind: ['android', 'ios'].includes(row.platform) ? 'phone' : 'desktop', addedAt: row.created_at})); }
    catch { return []; }
  }
  const codeId = hash => hash.slice(0, 16);
  function giftHistory() {
    return links.prepare(`SELECT batch_id AS batchId, title, message, sender, created_at AS createdAt, note AS target,
      count(*) AS sentCount, count(seen_at) AS seenCount, count(used_at) AS usedCount, count(revoked_at) AS revokedCount,
      count(reset_pending) AS pendingCount, sum(used_at IS NULL AND revoked_at IS NULL) AS remainingCount
      FROM reset_gifts GROUP BY batch_id ORDER BY created_at DESC, max(rowid) DESC`).all()
      .map(row => {
        let parsed;
        try { parsed = JSON.parse(row.target); } catch { /* 兼容早期纯文字备注。 */ }
        return {...row, scope: parsed?.scope ?? null, plans: parsed?.plans ?? null, target: parsed?.target ?? row.target,
          mail: parsed?.mail ?? null, revoked: row.revokedCount > 0 && row.remainingCount === 0};
      });
  }

  async function giftMailConfig() {
    if (!mailBridge && sendGiftMail !== sendResetGiftMail) {
      return {host: 'mock', port: 465, account: 'mock@pinkie.test', from: 'mock@pinkie.test', password: 'mock'};
    }
    let config;
    try { config = await mailBridge?.loadUpstream?.(); }
    catch { log('reset-gift mail config unavailable'); }
    if (!config?.host || !config.account || !config.password || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
      throw new HttpError(409, 'NO_MAIL', '先在注册页填好发信设置，才能同时发送邮箱贺卡。');
    }
    return config;
  }

  function giftLetter(body) {
    const field = (input, max, label) => {
      const value = typeof input === 'string' ? input.replace(/\r\n?/g, '\n').trim() : '';
      if (!value || [...value].length > max || /[\x00-\x09\x0b-\x1f\x7f]/.test(value) || (label !== '附言' && value.includes('\n'))) {
        throw bad(`${label}请填写 1 到 ${max} 字。`);
      }
      return value;
    };
    const title = field(body.title, 80, '标题'), message = field(body.message, 600, '附言');
    const sender = field(body.sender || 'Super Pinkie · 碧琪', 60, '署名');
    return {title, message, sender};
  }

  async function sendGifts({body, name}) {
    const {scope, userIds} = body;
    if (!['all', 'plans', 'users'].includes(scope)) throw bad('请选择推送对象。');
    const {title, message, sender} = giftLetter(body);
    const plans = scope === 'plans' ? planList(body.plans) : null;
    if (plans && !plans.length) throw bad('请至少选择一个档位。');
    if (scope === 'users' && (!Array.isArray(userIds) || !userIds.length || userIds.some(id => !Number.isSafeInteger(id) || id < 1))) {
      throw bad('请填写有效的会员编号。');
    }
    const sendEmail = body.sendEmail === true;
    const config = sendEmail ? await giftMailConfig() : null;
    const ids = scope === 'users' ? new Set(userIds) : null;
    // relay.members 已排除管理员和已删除账号。按档位推送只匹配当前生效的套餐。
    const candidates = (await relay.members()).filter(m => (!ids || ids.has(m.id)) && (!plans || plans.includes(m.plan)));
    const recipients = new Map(candidates.filter(m => m.enabled === true && !m.admin && !(m.role >= 10)).map(m => [m.id, m]));
    const target = plans ? plans.map(planName).join('、') : ids ? `指定会员（${ids.size} 人）` : '全部启用会员';
    const meta = {scope, target, plans}, note = JSON.stringify(meta);
    const batchId = crypto.randomUUID(), at = now(), sentCount = recipients.size, skippedCount = (ids?.size ?? candidates.length) - sentCount;
    const add = links.prepare('INSERT INTO reset_gifts (id, batch_id, user_id, title, message, sender, created_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    links.exec('BEGIN IMMEDIATE');
    try {
      for (const id of recipients.keys()) add.run(crypto.randomUUID(), batchId, id, title, message, sender, at, note);
      links.exec('COMMIT');
    } catch (error) { links.exec('ROLLBACK'); throw error; }
    // 先提交整批卡片，再逐封发送；不让 SMTP 等待占用卡包的写锁。
    const mail = {enabled: sendEmail, sent: 0, skipped: 0, failed: 0};
    if (sendEmail && sentCount) {
      for (const member of recipients.values()) {
        if (!MAILBOX.test(member.email)) { mail.skipped++; continue; }
        try {
          await sendGiftMail({config, to: member.email, title, message, sender, recipientName: member.displayName});
          mail.sent++;
        } catch {
          mail.failed++;
          log('reset-gift mail failed:', batchId);
        }
      }
      links.prepare('UPDATE reset_gifts SET note = ? WHERE batch_id = ?').run(JSON.stringify({...meta, mail}), batchId);
    }
    const delivery = sendEmail ? ` · 邮件已发 ${mail.sent}，跳过 ${mail.skipped}，失败 ${mail.failed}` : '';
    act(name, `推送重置卡「${title}」· ${target} · 送出 ${sentCount}，跳过 ${skippedCount}${delivery} · ${batchId}`);
    return {batchId, sentCount, skippedCount, mail};
  }

  function revokeGifts({id, name}) {
    if (!links.prepare('SELECT 1 FROM reset_gifts WHERE batch_id = ?').get(id)) throw new HttpError(404, 'NOT_FOUND', '找不到这批贺卡。');
    const {changes} = links.prepare(`UPDATE reset_gifts SET revoked_at = ? WHERE batch_id = ?
      AND used_at IS NULL AND revoked_at IS NULL AND reset_pending IS NULL`).run(now(), id);
    const pendingCount = links.prepare('SELECT count(*) AS n FROM reset_gifts WHERE batch_id = ? AND reset_pending IS NOT NULL').get(id).n;
    act(name, `撤回重置卡 ${changes} 张 · ${id} · ${pendingCount} 张待核实`);
    return {revokedCount: changes, pendingCount};
  }

  async function codes({query}) {
    const kind = query.get('kind') ?? '';
    if (!['', 'membership', 'weekly_reset'].includes(kind)) throw bad('卡种不对。');
    const notes = new Map(db.prepare('SELECT hash, note FROM notes').all().map(row => [row.hash, row.note]));
    const rows = links.prepare("SELECT hash, kind, plan, created_at, used_by, used_at, reset_pending IS NOT NULL AS pending FROM codes WHERE ? = '' OR kind = ? ORDER BY created_at DESC, rowid DESC LIMIT 1000").all(kind, kind);
    const names = rows.some(row => row.used_by !== null) ? new Map((await relay.members()).map(member => [member.id, member.username])) : new Map();
    return rows.map(row => ({id: codeId(row.hash), kind: row.kind, pending: Boolean(row.pending), plan: row.plan || null, createdAt: row.created_at, usedAt: row.used_at, usedBy: row.used_by === null ? null : names.get(row.used_by) ?? `#${row.used_by}`, note: notes.get(row.hash) ?? ''}));
  }

  const freeRouterPlatformRow = async () => {
    if (!freeRouter) return null;
    try {
      const st = await freeRouter.state();
      const s = st.summary;
      return {
        id: 'free-router', name: '免费聚合', kind: 'free-router', flow: null,
        can: {toggle: false, refresh: false, remove: false, edit: false, models: true},
        message: '', ready: s.byokProviders + s.keylessProviders, cooling: 0, expired: 0, off: 0,
        total: s.totalModels, byokProviders: s.byokProviders, keylessProviders: s.keylessProviders,
        keylessEnabled: st.settings.keylessEnabled, totalKeys: s.totalKeys, windows: [],
      };
    } catch (error) {
      return {
        id: 'free-router', name: '免费聚合', kind: 'free-router', flow: null,
        can: {toggle: false, refresh: false, remove: false, edit: false, models: false},
        message: error instanceof HttpError ? error.message : '免费聚合网关没有回应。',
        ready: 0, cooling: 0, expired: 0, off: 0, total: 0, windows: [],
      };
    }
  };
  const syncFreeRouterChannel = async (name, chosenPlans) => {
    if (!freeRouter) throw new HttpError(501, 'NOT_SUPPORTED', '还没有开启免费聚合网关。');
    const models = (await freeRouter.models()).slice(0, 200);
    if (!models.length) throw bad('当前还没有可用的免费模型，先开启免 Key 通道或填一把免费 Key。');
    const all = await relay.channels();
    const existing = all.find(c => c.name === '免费聚合');
    let row, created = false;
    if (existing) {
      const change = {models, ...(chosenPlans ? {plans: planList(chosenPlans)} : {})};
      row = await relay.setChannel(existing.id, change);
      await settings.syncAll(row.id);
      act(name, `同步免费聚合线路（${models.length} 个模型）`);
    } else {
      const tiers = chosenPlans ? planList(chosenPlans) : PLANS.map(p => p.id);
      row = await relay.createChannel({name: '免费聚合', models, plans: tiers, base: freeRouter.gateway, key: freeRouter.key});
      await settings.syncAll(row.id);
      created = true;
      act(name, `新建免费聚合线路（${models.length} 个模型）`);
    }
    return {channel: settings.lineExtra(row), unpriced: await relay.unpriced(models), created};
  };

  const said = (name, platform, verb, {done, failed}) => { if (done.length) act(name, `${verb} ${platform} ${done.length} 个账号${failed.length ? `，${failed.length} 个没成功` : ''}`); };
  const platformRoutes = () => [
    ['GET', 'platforms', async () => {
      const state = await platforms.all();
      const fr = await freeRouterPlatformRow();
      return fr ? {...state, platforms: [fr, ...state.platforms]} : state;
    }],
    ...(freeRouter ? [
      ['GET', 'free-router', () => freeRouter.state()],
      ['PATCH', 'free-router/settings', async ({body, name}) => { const next = await freeRouter.updateSettings(body); act(name, `改免费聚合设置（免 Key ${next.keylessEnabled ? '开' : '关'}）`); return next; }],
      ['PATCH', 'free-router/providers/:q', async ({q, body, name}) => { const next = await freeRouter.updateProvider(q, body); act(name, `${next.enabled ? '启用' : '停用'}免费源 ${next.name}`); return next; }],
      ['POST', 'free-router/providers/:q/keys', async ({q, body, name}) => { const out = await freeRouter.addKeys(q, body.keys); if (out.added?.length) act(name, `添加免费源 ${q} ${out.added.length} 把 Key`); return out; }],
      ['DELETE', 'free-router/providers/:q/keys/:x', async ({q, x, name}) => { const out = await freeRouter.removeKey(q, x); act(name, `删除免费源 ${q} 1 把 Key`); return out; }],
      ['POST', 'free-router/discover', async ({body, name}) => { const out = await freeRouter.discover(body.provider); act(name, `刷新免费模型目录（${out.models} 个）`); return out; }],
      ['POST', 'free-router/probe', ({body}) => freeRouter.probe(body.provider)],
      ['POST', 'free-router/sync-channel', ({body, name}) => syncFreeRouterChannel(name, body.plans)],
    ] : []),
    ['GET', 'platforms/settings', () => platforms.settings()],
    ['PATCH', 'platforms/settings', async ({body, name}) => { const next = await platforms.setSettings(body); act(name, `调度方式改为${next.strategy === 'turns' ? '轮流' : '用完一个再换'}`); return next; }],
    ['POST', 'platforms/import/preview', ({body}) => platforms.previewImport(body.files, body.platform), 4_194_304],
    ['POST', 'platforms/import', async ({body, name}) => { const out = await platforms.importFiles(body.files, {overwrite: body.overwrite === true, platform: body.platform}), updated = out.added.filter(row => row.updated).length; if (out.added.length) act(name, `导入 ${out.added.length} 个账号${updated ? `，覆盖 ${updated} 个` : ''}`); return out; }, 4_194_304],
    ['GET', 'platforms/export-formats', () => ({formats: platforms.exportFormats ? platforms.exportFormats() : []})],
    ['POST', 'platforms/export', async ({body, name}) => { const out = await platforms.exportAccounts(body); const fmt = body.format && body.format !== 'portable' ? `（${body.format}）` : ''; act(name, `导出 ${out.count} 个账号${fmt}`); return out; }],
    ['GET', 'plugins', ({query}) => platforms.pluginStore ? platforms.pluginStore({refresh: query.get('refresh') === '1', target: query.get('target') || 'main'}) : {plugins: [], message: '当前环境不支持插件商店。'}],
    ['POST', 'plugins/install', async ({body, name}) => { if (!platforms.installPlugin) throw new HttpError(501, 'NOT_SUPPORTED', '当前环境不支持安装插件。'); const out = await platforms.installPlugin(body); act(name, `安装插件 ${out.id}`); return out; }],
    ['DELETE', 'plugins/:id', async ({id, query, name}) => { if (!platforms.removePlugin) throw new HttpError(501, 'NOT_SUPPORTED', '当前环境不支持卸载插件。'); const out = await platforms.removePlugin(id, query.get('target') || 'main'); act(name, `卸载插件 ${out.id}`); return out; }],
    ['POST', 'platforms/custom', async ({body, name}) => { const made = await platforms.customCreate(body); act(name, `加平台 ${made.name}`); return made; }, 524_288],
    ['PATCH', 'platforms/:q', async ({q, body, name}) => { const next = await platforms.customEdit(q, body); act(name, `改平台 ${next.name}`); return next; }, 524_288],
    ['DELETE', 'platforms/:q', async ({q, name}) => { const gone = await platforms.customRemove(q); act(name, `删平台 ${gone.name}`); return {ok: true}; }],
    ['GET', 'platforms/:q/accounts', async ({q}) => ({accounts: await platforms.accounts(q)})],
    ['PATCH', 'platforms/:q/accounts', async ({q, body, name}) => { const out = await platforms.edit(q, body); said(name, await platforms.nameOf(q), body.enabled !== undefined ? (body.enabled ? '启用' : '停用') : body.autoCheckin !== undefined ? (body.autoCheckin ? '打开自动签到' : '关掉自动签到') : '修改', out); return out; }],
    ['POST', 'platforms/:q/accounts/refresh', ({q, body}) => platforms.refresh(q, body.ids)],
    ['POST', 'platforms/:q/accounts/remove', async ({q, body, name}) => { const out = await platforms.remove(q, body.ids); said(name, await platforms.nameOf(q), '删除', out); return out; }],
    ['GET', 'platforms/:q/models', async ({q}) => ({models: q === 'free-router' && freeRouter ? await freeRouter.models() : await platforms.models(q)})],
    ['GET', 'platforms/:q/aliases', ({q}) => platforms.aliases(q)],
    ['PUT', 'platforms/:q/aliases', async ({q, body, name}) => { const next = await platforms.setAliases(q, body.aliases); act(name, `改 ${await platforms.nameOf(q)} 的模型映射`); return next; }],
    ['POST', 'platforms/:q/accounts/checkin', async ({q, body, name}) => { const out = await platforms.checkin(q, body.ids); said(name, await platforms.nameOf(q), '签到', out); return out; }],
    ['POST', 'platforms/:q/login', ({q, body}) => platforms.login(q, {realm: body.realm, proxyUrl: body.proxyUrl})],
    ['GET', 'platforms/:q/login/:a', ({q, a}) => platforms.loginState(q, a)],
    ['DELETE', 'platforms/:q/login/:a', ({q, a}) => (platforms.loginCancel ? platforms.loginCancel(q, a) : {ok: true})],
    ['POST', 'platforms/:q/login/:a/callback', ({q, a, body}) => platforms.loginBack(q, a, body.action ? body : body.url)],
    ['POST', 'channels', async ({body, name}) => {
      const platform = String(body.platform ?? ''), title = text(body.name, 60), models = modelList(body.models), tiers = planList(body.plans);
      if (!title) throw bad('给线路起个名字。');
      if (platform === 'free-router' && freeRouter) {
        const offered = new Set(await freeRouter.models()), strange = models.filter(model => !offered.has(model));
        if (strange.length) throw bad(`免费聚合里没有 ${strange.slice(0, 3).join('、')}。`);
        const row = await relay.createChannel({name: title, models, plans: tiers, base: freeRouter.gateway, key: freeRouter.key});
        act(name, `建线路 ${title}：${tiers.length ? tiers.map(planName).join('、') : '未分级'}，${models.length} 个模型`);
        await settings.syncAll(row.id);
        return {channel: settings.lineExtra(row), unpriced: await relay.unpriced(models)};
      }
      const pool = platforms.legacy(platform);
      if (pool && !pool.models) throw new HttpError(501, 'NOT_SUPPORTED', '这个平台的线路不能在这里建。');
      const offered = new Set(await platforms.models(platform)), strange = models.filter(model => !offered.has(model));
      if (strange.length) throw bad(`这个平台没有 ${strange.slice(0, 3).join('、')}。`);
      const row = await relay.createChannel({name: title, models, plans: tiers, base: pool?.gateway ?? platforms.gateway?.(platform) ?? gateway, key: pool?.key ?? await platforms.gatewayKey(platform), selfUse: Boolean(pool?.selfUse ?? platforms.selfUse?.(platform))});
      act(name, `建线路 ${title}：${tiers.length ? tiers.map(planName).join('、') : '未分级'}，${models.length} 个模型`);
      // 新线路也要带上总提示词。
      await settings.syncAll(row.id);
      return {channel: settings.lineExtra(row), unpriced: await relay.unpriced(models)};
    }],
  ];
  function planList(list) { if (!Array.isArray(list) || list.some(id => !PLANS.some(plan => plan.id === id))) throw bad('档位不对。'); return PLANS.map(plan => plan.id).filter(id => list.includes(id)); }
  function modelList(list) {
    if (!Array.isArray(list)) throw bad('模型列表不对。');
    const models = [...new Set(list.map(item => (typeof item === 'string' ? item.trim() : '')).filter(Boolean))];
    if (!models.length || models.length > 200 || models.some(item => item.length > 120 || /[\u0000-\u001f\u007f,]/.test(item))) throw bad('模型名不对，至少留一个。');
    return models;
  }

  const inviteView = row => ({id: codeId(row.hash), tail: row.tail, room: row.room, used: row.used, note: row.note, enabled: row.enabled === 1, createdAt: row.created_at});
  const inviteRow = x => { const row = links.prepare('SELECT * FROM invites WHERE substr(hash, 1, 16) = ?').get(x); if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个邀请码。'); return row; };
  async function signup() {
    const o = await relay.options();
    const real = mailBridge?.getPublicConfig();
    const mail = real || {host: o.get('SMTPServer') || '', port: Number(o.get('SMTPPort')) || 465, account: o.get('SMTPAccount') || '', from: o.get('SMTPFrom') || ''};
    return {open: o.get('RegisterEnabled') === 'true' && o.get('EmailVerificationEnabled') === 'true', mailReady: Boolean(mail.host && mail.account), mail};
  }
  const mailbox = value => { const address = text(value, 100); if (!MAILBOX.test(address)) throw bad('邮箱地址不对。'); return address; };
  async function setMail(body, name) {
    const host = text(body.host, 200).toLowerCase(), port = Number(body.port), account = text(body.account, 200), password = String(body.password ?? '');
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || !/[a-z]/.test(host)) throw bad('发信服务器地址不对。');
    if (![465, 587, 2525].includes(port)) throw bad('端口用 465 或 587。');
    if (!account || /\s/.test(account)) throw bad('请填写发信账号。');
    if (!password || password.length > 500 || /[\r\n\0]/.test(password)) throw bad('请填写发信密码。');
    const from = mailbox(body.from || account), to = mailbox(body.testTo);
    try { await sendMail({host, port, account, password, from, to}); }
    catch (error) { throw new HttpError(400, 'MAIL_FAILED', error instanceof MailError ? error.message : '测试邮件没发出去。'); }
    if (mailBridge) {
      mailBridge.saveUpstream({host, port, account, password, from});
      await relay.setOptions(mailBridge.bridgeOptions(from));
    } else {
      await relay.setOptions([['EmailProvider', 'smtp'], ['SMTPServer', host], ['SMTPPort', String(port)], ['SMTPSSLEnabled', String(port === 465)], ['SMTPStartTLSEnabled', String(port !== 465)], ['SMTPAccount', account], ['SMTPFrom', from], ['SMTPToken', password]]);
    }
    act(name, `改发信设置：${host}`);
    return signup();
  }

  const flag = value => { if (typeof value !== 'boolean') throw bad('enabled 不对。'); return value; };
  const routes = [
    ['GET', 'session', ({name, adminUsername}) => ({user: {name, ...(adminUsername ? {username: adminUsername} : {})}})],
    ['GET', 'overview', overview],
    ['GET', 'plans', async () => { const {weekly} = await relay.plans(); return PLANS.map(({id, name, models}) => ({id, name, weekly: weekly[id], models})); }],
    ['GET', 'settings', () => settings.read()],
    ['PATCH', 'settings', async ({body, name}) => { const item = await settings.write(body.id, body.value); act(name, `设置 ${item.label} → ${item.value === null ? '跟全局' : item.value === true ? '开' : item.value === false ? '关' : item.value}`); return item; }],
    ['GET', 'tiers', () => settings.tiers()],
    ['PATCH', 'tiers/:t', async ({t, body, name}) => { const tier = await settings.setTier(t, body); act(name, `改${planName(t)}档：${[body.weekly !== undefined ? `周额度 $${tier.weekly}` : '', body.models !== undefined ? '可用模型说明' : ''].filter(Boolean).join('、')}`); return tier; }],
    ['POST', 'tiers/:t/apply', async ({t, name}) => { const out = await settings.applyTier(t); if (out.done) act(name, `${out.done} 位${planName(t)}会员换成新额度`); return out; }],
    ['POST', 'tiers/:t/reset', async ({t, body, name}) => { const out = await relay.resetTier(t, {advanceResetTime: body.advanceResetTime === true}); act(name, `重置${planName(t)}档全部会员本周额度（${out.resetCount} 条订阅）`); return out; }],
    ['GET', 'prices', () => settings.prices()],
    ['PATCH', 'prices', async ({body, name}) => { const row = await settings.setPrice({...body, model: text(body.model, 120)}); act(name, `${body.restore ? '恢复' : '改'} ${row.model} 价格`); return row; }],
    ['GET', 'prompt', () => settings.prompt()],
    ['PUT', 'prompt', async ({body, name}) => { const out = await settings.setPrompt(body); act(name, out.enabled ? `打开预设提示词（${out.applied}/${out.lines} 条线路）` : '关闭预设提示词'); return out; }, 65_536],
    ['PUT', 'prompt/model', async ({body, name}) => { const out = await settings.setModelPrompt(body); act(name, `设置模型提示词：${String(body?.model || '').trim()}`); return out; }, 65_536],
    ['POST', 'prompt/model/delete', async ({body, name}) => { const m = String(body?.model || '').trim(); const out = await settings.deleteModelPrompt(m); act(name, `删除模型提示词：${m}`); return out; }],
    ['DELETE', 'prompt/model', async ({query, name}) => { const m = String(query.get('model') || '').trim(); const out = await settings.deleteModelPrompt(m); act(name, `删除模型提示词：${m}`); return out; }],
    ['DELETE', 'prompt/model/:a', async ({a, name}) => { const m = decodeURIComponent(a); const out = await settings.deleteModelPrompt(m); act(name, `删除模型提示词：${m}`); return out; }],
    ['PUT', 'prompt/channels', async ({body, name}) => { const out = await settings.setChannelPrompts(body); const cnt = Array.isArray(body?.ids) ? body.ids.length : 0; act(name, `${body?.text === '' ? '屏蔽全局' : body?.text ? '批量设置' : '恢复跟全局'}线路提示词（${cnt} 条）`); return out; }, 65_536],
    ['GET', 'payment', () => settings.payment()],
    ['PUT', 'payment', async ({body, name}) => { const out = await settings.setPayment(body); act(name, `改收款方式（${out.enabled ? '开' : '关'}，${out.methods.length} 种）`); return out; }, 2_200_000],
    ['GET', 'members', () => relay.members()],
    ['GET', 'members/:n', async ({n}) => ({...await relay.detail(n), devices: devices(n)})],
    ['POST', 'members', async ({body, name}) => {
      const username = text(body.username, 40), displayName = text(body.displayName, 40) || username, plan = String(body.plan ?? 'free');
      if (!/^[A-Za-z0-9_.-]{3,20}$/.test(username)) throw bad('账号名用 3 到 20 个字母、数字、点、横线或下划线。');
      if (body.term !== undefined && body.term !== 'month' && body.term !== 'forever') throw bad('时长只能是 month 或 forever。');
      // 套餐没建好就先不建账号，免得留下半个会员。
      await relay.planFor(plan, body.term === 'forever');
      const password = newPassword(), id = await relay.create({username, displayName, password});
      act(name, `新建会员 ${username}`);
      await relay.setPlan(id, plan, body.term === 'forever');
      act(name, `${username} 设为 ${planName(plan)}`);
      return {member: await relay.one(id), password};
    }],
    ['PATCH', 'members/:n', async ({n, body, name}) => {
      const {username} = await relay.person(n);
      if (body.displayName !== undefined) { const shown = text(body.displayName, 40); if (!shown) throw bad('名字不能空。'); await relay.setUser(n, {display_name: shown}); act(name, `${username} 改名为 ${shown}`); }
      if (body.plan !== undefined || body.term !== undefined) {
        if (body.term !== undefined && body.term !== 'month' && body.term !== 'forever') throw bad('时长只能是 month 或 forever。');
        const plan = body.plan ?? (await relay.one(n)).plan ?? 'free';
        const long = body.term === 'forever';
        await relay.setPlan(n, plan, long, {renew: body.term !== undefined});
        act(name, body.plan === undefined && body.term === 'month' && plan !== 'free'
          ? `${username} 续一个月（${planName(plan)}）`
          : `${username} 设为 ${planName(plan)}${plan !== 'free' && long ? '（长期）' : ''}`);
      }
      if (body.enabled !== undefined) { await relay.setEnabled(n, flag(body.enabled)); act(name, `${body.enabled ? '启用' : '停用'} ${username}`); }
      return relay.one(n);
    }],
    ['POST', 'members/:n/reset', async ({n, body, name}) => {
      const {username} = await relay.person(n);
      const advanceResetTime = body.advanceResetTime === true;
      const syncPlan = body.syncPlan === true;
      await relay.reset(n, {advanceResetTime, syncPlan});
      const tags = [advanceResetTime && '顺延周期', syncPlan && '同步档位额度'].filter(Boolean).join('、');
      act(name, `重置 ${username} 本周额度${tags ? `（${tags}）` : ''}`);
      return relay.one(n);
    }],
    ['POST', 'members/:n/delete', async ({n, body, name, adminUsername, ip}) => {
      throttle(`member-delete:${ip}`, 12);
      const password = String(body.password ?? '');
      if (!password) throw bad('请输入管理员密码以确认删除。');
      const out = await relay.removeMembers([n], {adminUsername, adminName: name, password});
      if (!out.done.length) {
        const err = out.failed[0];
        throw new HttpError(err?.status || 502, err?.code || 'DELETE_FAILED', err?.message || '删除会员失败。');
      }
      const gone = out.done[0];
      const devicesRemoved = cleanupDeletedMember(gone.id);
      act(name, `删除会员 ${gone.username}${devicesRemoved ? `（解绑 ${devicesRemoved} 台设备）` : ''}`);
      return {ok: true, id: gone.id, username: gone.username, devicesRemoved};
    }],
    ['POST', 'members/remove', async ({body, name, adminUsername, ip}) => {
      throttle(`member-delete:${ip}`, 12);
      const password = String(body.password ?? '');
      if (!password) throw bad('请输入管理员密码以确认删除。');
      const out = await relay.removeMembers(body.ids, {adminUsername, adminName: name, password});
      let devicesRemoved = 0;
      for (const gone of out.done) devicesRemoved += cleanupDeletedMember(gone.id);
      if (out.done.length === 1) {
        act(name, `删除会员 ${out.done[0].username}${devicesRemoved ? `（解绑 ${devicesRemoved} 台设备）` : ''}`);
      } else if (out.done.length > 1) {
        act(name, `批量删除 ${out.done.length} 位会员：${out.done.map(x => x.username).join('、')}`);
      }
      return {done: out.done, failed: out.failed, devicesRemoved};
    }],
    // ── 会员 MD 记忆文件管理、版本历史、快照备份与回滚 ──
    ['GET', 'memories', async () => {
      const [list, stats] = [await relay.members(), memberMemory.overview()];
      return {
        members: list.map(m => ({
          id: m.id, username: m.username, displayName: m.displayName, plan: m.plan, enabled: m.enabled,
          ...(stats.get(m.id) || {fileCount: 0, totalBytes: 0, backupCount: 0, lastUpdatedAt: 0, lastBackupAt: 0, lastPushAt: 0, lastPullAt: 0, pendingPull: false}),
        })),
      };
    }],
    ['GET', 'memories/:n', async ({n}) => {
      const m = await relay.one(n);
      return {member: m, ...memberMemory.listMember(n)};
    }],
    ['GET', 'memories/:n/file', async ({n, query}) => {
      await relay.person(n);
      return memberMemory.getFile(n, query.get('mode'), query.get('path'));
    }],
    ['PUT', 'memories/:n/file', async ({n, body, name}) => {
      const {username} = await relay.person(n);
      const out = memberMemory.putFile(n, {mode: body.mode, path: body.path, content: body.content, actor: name, source: 'console', note: body.note || ''});
      if (out.changed) act(name, `编辑 ${username} 记忆 [${out.file.mode}] ${out.file.path} (v${out.file.version})`);
      return out;
    }, 655_360],
    ['POST', 'memories/:n/file/delete', async ({n, body, name}) => {
      const {username} = await relay.person(n);
      const out = memberMemory.deleteFile(n, {mode: body.mode, path: body.path, actor: name, note: body.note || ''});
      act(name, `删除 ${username} 记忆 [${out.mode}] ${out.path}`);
      return out;
    }],
    ['POST', 'memories/:n/file/rollback', async ({n, body, name}) => {
      const {username} = await relay.person(n);
      const out = memberMemory.rollbackFile(n, {revisionId: body.revisionId, actor: name, note: body.note || ''});
      act(name, `回滚 ${username} 记忆 [${out.file.mode}] ${out.file.path} → v${out.file.version}`);
      return out;
    }],
    ['GET', 'memories/:n/backups', async ({n}) => {
      await relay.person(n);
      return {backups: memberMemory.listMember(n).backups};
    }],
    ['POST', 'memories/:n/backups', async ({n, body, name}) => {
      const {username} = await relay.person(n);
      const b = memberMemory.createBackup(n, {label: body.label || '', kind: 'manual', mode: body.mode || 'all', actor: name});
      act(name, `备份 ${username} 记忆快照「${b.label}」（${b.fileCount} 份）`);
      return b;
    }],
    ['GET', 'memories/:n/backups/:k', async ({n, k}) => {
      await relay.person(n);
      return memberMemory.getBackup(n, k);
    }],
    ['POST', 'memories/:n/backups/:k/restore', async ({n, k, body, name}) => {
      const {username} = await relay.person(n);
      const out = memberMemory.restoreBackup(n, k, {actor: name, note: body.note || ''});
      act(name, `整库回滚 ${username} 记忆至「${out.backup.label}」（恢复 ${out.restored} 份，清理 ${out.removed} 份）`);
      return out;
    }],
    ['DELETE', 'memories/:n/backups/:k', async ({n, k, name}) => {
      const {username} = await relay.person(n);
      const out = memberMemory.deleteBackup(n, k);
      act(name, `删除 ${username} 记忆备份 #${k}`);
      return out;
    }],
    ['POST', 'memories/:n/import', async ({n, body, name}) => {
      const {username} = await relay.person(n);
      const out = memberMemory.importFiles(n, {files: body.files, replace: body.replace === true, mode: body.mode || 'chat', actor: name, note: body.note || ''});
      act(name, `导入 ${username} 记忆（写入 ${out.imported} 份，未变 ${out.unchanged} 份）`);
      return out;
    }, 2_200_000],
    ['GET', 'memories/:n/export', async ({n}) => {
      const {username} = await relay.person(n);
      return memberMemory.exportBundle(n, username);
    }],
    ['GET', 'reset-gifts', giftHistory],
    ['POST', 'reset-gifts/preview-mail', ({body}) => {
      const {html} = renderResetGiftMail({...giftLetter(body), recipientName: text(body.recipientName, 100), assetBaseUrl: 'assets/'});
      return {html};
    }],
    ['POST', 'reset-gifts', sendGifts],
    ['DELETE', 'reset-gifts/:id', revokeGifts],
    ['GET', 'codes', codes],
    ['POST', 'codes', ({body, name}) => {
      const note = text(body.note, 60), kind = body.kind ?? 'membership';
      let made; try { made = mint(links, String(body.plan ?? ''), Number(body.count ?? 1), now(), kind); } catch (error) { throw bad(`${error.message}。`); }
      if (note) for (const code of made) db.prepare('INSERT OR REPLACE INTO notes (hash, note) VALUES (?, ?)').run(sha256(code.replace(/^PINKIE-|-/g, '')), note);
      act(name, `开 ${made.length} 个 ${kind === 'weekly_reset' ? '周额度重置卡' : planName(body.plan) + ' 兑换码'}${note ? `（${note}）` : ''}`);
      return {codes: made};
    }],
    ['DELETE', 'codes/:x', ({x, name}) => {
      const row = links.prepare('SELECT hash, kind, plan, used_by FROM codes WHERE substr(hash, 1, 16) = ?').get(x);
      if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个兑换码。');
      if (row.used_by !== null || links.prepare('DELETE FROM codes WHERE hash = ? AND used_by IS NULL').run(row.hash).changes !== 1) throw new HttpError(409, 'USED_CODE', '用过的兑换码不能删。');
      db.prepare('DELETE FROM notes WHERE hash = ?').run(row.hash);
      act(name, `删掉 1 个没用过的 ${row.kind === 'weekly_reset' ? '周额度重置卡' : planName(row.plan) + ' 兑换码'}`);
      return {ok: true};
    }],
    ['GET', 'signup', signup],
    ['PATCH', 'signup', async ({body, name}) => {
      const open = flag(body.open);
      if (open && !(await signup()).mailReady) throw new HttpError(409, 'NO_MAIL', '先填好发信设置，用户才能收到验证码。');
      // 开的时候先开验证再开注册，关的时候反过来：任何时刻都没有不用验证码的注册。
      const steps = [['EmailVerificationEnabled', 'true'], ['RegisterEnabled', String(open)]];
      await relay.setOptions(steps);
      act(name, open ? '开放注册' : '关闭注册');
      return signup();
    }],
    ['PUT', 'signup/mail', ({body, name}) => { throttle('mail-test', 6); return setMail(body, name); }],
    ['GET', 'invites', () => links.prepare('SELECT * FROM invites ORDER BY created_at DESC, rowid DESC LIMIT 1000').all().map(inviteView)],
    ['POST', 'invites', ({body, name}) => {
      const note = text(body.note, 60), room = Number(body.room ?? 1);
      let code; try { code = mintInvite(links, {room, note}, now()); } catch (error) { throw bad(`${error.message}。`); }
      act(name, `开邀请码，可用 ${room} 人${note ? `（${note}）` : ''}`);
      return {code};
    }],
    ['PATCH', 'invites/:x', ({x, body, name}) => { const row = inviteRow(x), on = flag(body.enabled); links.prepare('UPDATE invites SET enabled = ? WHERE hash = ?').run(on ? 1 : 0, row.hash); act(name, `${on ? '启用' : '停用'}邀请码 …${row.tail}`); return inviteView({...row, enabled: on ? 1 : 0}); }],
    ['GET', 'invites/:x/people', ({x}) => links.prepare('SELECT username, at FROM joined WHERE invite = ? ORDER BY at DESC').all(inviteRow(x).hash).map(row => ({username: row.username, at: row.at}))],
    ['GET', 'channels', async () => (await relay.channels()).map(settings.lineExtra)],
    ['POST', 'channels/plans', async ({body, name}) => {
      const tier = String(body.tier ?? ''), enabled = flag(body.enabled);
      const out = await relay.bulkChannelPlans({tier, enabled, ids: body.ids});
      for (const id of out.updated) await settings.syncAll(id);
      if (out.updated.length) act(name, `${enabled ? '全选' : '清空'}${planName(tier)}档（${out.updated.length} 条线路）`);
      return {channels: (await relay.channels()).map(settings.lineExtra), updated: out.updated, skipped: out.skipped};
    }],
    ['PATCH', 'channels/:n', async ({n, body, name}) => {
      const change = {};
      if (body.enabled !== undefined) change.enabled = flag(body.enabled);
      if (body.plans !== undefined) change.plans = planList(body.plans);
      if (body.models !== undefined) change.models = modelList(body.models);
      const {savePrompt, ...extra} = await settings.line(n, {...body, models: change.models});
      Object.assign(change, extra);
      if (!Object.keys(change).length && savePrompt === undefined) throw bad('没有要改的内容。');
      let row = await relay.setChannel(n, change);
      if (savePrompt !== undefined) settings.savePrompt(n, savePrompt);
      // 换了档位或提示词，线路上带的那份跟着换。
      if (savePrompt !== undefined || change.plans !== undefined) {
        const [failed] = await settings.syncAll(n);
        if (failed) throw new HttpError(502, 'NOT_APPLIED', `提示词没写进去：${failed.message}`);
        row = (await relay.channels()).find(item => item.id === n);
      }
      const notes = [];
      if (change.priority !== undefined || change.weight !== undefined) notes.push(`优先级 ${row.priority} 权重 ${row.weight}`);
      if (change.maxOutput !== undefined) notes.push(change.maxOutput ? `回复最长 ${change.maxOutput}` : '回复长度不限');
      if (change.mapping !== undefined) notes.push(`模型路由(${change.mapping.length})`);
      if (savePrompt !== undefined) notes.push(savePrompt === null ? '提示词跟全局' : '单独的提示词');
      if (change.enabled !== undefined) notes.push(change.enabled ? '启用' : '停用');
      if (change.plans !== undefined) notes.push(`分级→${change.plans.length ? change.plans.map(planName).join('、') : '无'}`);
      if (change.models !== undefined) notes.push(`模型(${change.models.length})`);
      act(name, `改线路 ${row.name}：${notes.join('，')}`);
      return settings.lineExtra(row);
    }],
    ['POST', 'channels/:n/test', ({n, body}) => relay.testChannel(n, text(body.model, 100))],
    ...(platforms ? platformRoutes() : []),
    ['GET', 'pools', () => pools.all()],
    ['PATCH', 'pools/:p/accounts/:a', async ({p, a, body, name}) => { const row = await pools.setEnabled(p, a, flag(body.enabled)); act(name, `${body.enabled ? '启用' : '停用'} ${p} 账号 ${row.name}`); return row; }],
    ['POST', 'pools/:p/accounts/:a/refresh', ({p, a}) => pools.refresh(p, a)],
    ['POST', 'pools/:p/login', ({p}) => pools.login(p)],
    ['GET', 'pools/:p/login/:a', ({p, a}) => pools.loginState(p, a)],
    ['GET', 'logs', ({query}) => {
      const before = Number(query.get('before')) || 0, member = Number(query.get('member')) || 0;
      const kind = query.get('kind') || 'request';
      if (kind === 'admin') {
        const rows = db.prepare('SELECT id, at, who, what FROM acts WHERE ? = 0 OR id < ? ORDER BY id DESC LIMIT 51').all(before, before);
        return {items: rows.slice(0, 50), next: rows.length > 50 ? rows[49].id : null};
      }
      if (kind === 'failed' || kind === 'router') {
        if (!modelRouter?.metricsLogs) return {items: [], next: null};
        return modelRouter.metricsLogs({before, ok: kind === 'failed' ? 0 : null});
      }
      return relay.logs({before, member});
    }],
    ['GET', 'browser/status', () => (browser ? browser.available() : {available: false})],
    ['POST', 'browser/start', ({body}) => { if (!browser) throw new HttpError(503, 'NO_BROWSER', '当前环境未启用内置浏览器。'); return browser.start(body); }],
    ['POST', 'browser/:a/input', ({a, body}) => { if (!browser) throw new HttpError(503, 'NO_BROWSER', '当前环境未启用内置浏览器。'); return browser.input(a, body); }],
    ['POST', 'browser/:a/capture', ({a}) => { if (!browser) throw new HttpError(503, 'NO_BROWSER', '当前环境未启用内置浏览器。'); return browser.captureNow(a); }],
    ['DELETE', 'browser/:a', async ({a}) => { if (browser) await browser.close(a); return {ok: true}; }],
    ['GET', 'model-routes', () => { if (!modelRouter) throw new HttpError(404, 'NOT_FOUND', '未启用模型超时路由。'); return modelRouter.listState(); }],
    ['PUT', 'model-routes', ({name, body}) => {
      if (!modelRouter) throw new HttpError(404, 'NOT_FOUND', '未启用模型超时路由。');
      const saved = modelRouter.saveRule(body);
      act(name, `更新模型超时路由：${saved.model}（${saved.timeoutMs}ms）`);
      return saved;
    }],
    ['POST', 'model-routes/reset-cooldowns', ({name, body}) => {
      if (!modelRouter) throw new HttpError(404, 'NOT_FOUND', '未启用模型超时路由。');
      modelRouter.resetCooldowns(body?.model || '');
      act(name, `清空模型路由冷却${body?.model ? `：${body.model}` : '（全部）'}`);
      return {ok: true};
    }],
    ['DELETE', 'model-routes/:a', ({name, a}) => {
      if (!modelRouter) throw new HttpError(404, 'NOT_FOUND', '未启用模型超时路由。');
      modelRouter.deleteRule(decodeURIComponent(a));
      act(name, `恢复默认模型超时路由：${decodeURIComponent(a)}`);
      return {ok: true};
    }],
    ['GET', 'services', async () => {
      const raw = await services();
      const {linkLive = null, ...rest} = raw || {};
      const traffic = readRemoteTraffic(links, {days: 7, now});
      let topUsers = traffic.topUsers;
      if (topUsers.length) {
        try {
          const names = new Map((await relay.members()).map(m => [m.id, m.displayName || m.username]));
          topUsers = topUsers.map(u => ({...u, member: names.get(u.userId) || `#${u.userId}`}));
        } catch {
          topUsers = topUsers.map(u => ({...u, member: `#${u.userId}`}));
        }
      }
      const remoteTraffic = {...traffic, topUsers, live: linkLive};
      const requestHealth = modelRouter?.metricsSummary ? modelRouter.metricsSummary({days: 7, recentLimit: 15}) : null;
      return {...rest, remoteTraffic, requestHealth};
    }],
  ].map(([method, shape, run, limit]) => ({method, run, limit, pattern: new RegExp(`^${shape.replace(/:n/g, '(?<n>[1-9]\\d{0,9})').replace(/:k/g, '(?<k>[1-9]\\d{0,9})').replace(/:x/g, '(?<x>[0-9a-f]{16})').replace(/:t/g, `(?<t>${PLANS.map(plan => plan.id).join('|')})`).replace(/:p/g, '(?<p>[a-z]{1,20})').replace(/:q/g, '(?<q>[a-z][a-z0-9-]{0,39})').replace(/:id/g, '(?<id>[A-Za-z0-9][A-Za-z0-9._-]{0,79})').replace(/:a/g, '(?<a>[\\w.@-]{1,120})')}$`)}));

  async function api(req, res, url) {
    const at = url.pathname.slice(`${BASE}api/`.length), ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
    throttle(`ip:${ip}`, 600);
    if (req.method !== 'GET' && req.headers['x-pinkie-console'] !== '1') throw new HttpError(403, 'FORBIDDEN', '请从中控台页面操作。');
    if (at === 'session' && req.method === 'POST') {
      throttle(`login:${ip}`, 8);
      const body = await readBody(req), username = text(body.username, 100), password = String(body.password ?? '');
      if (!username || !password) throw bad('请填写账号和密码。');
      const user = await relay.signIn(username, password), token = crypto.randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sessions WHERE until <= ?').run(now());
      db.prepare('INSERT INTO sessions (hash, name, username, until) VALUES (?, ?, ?, ?)').run(sha256(token), user.name, user.username ?? username, now() + SESSION_MS);
      act(user.name, '登录中控台');
      res.setHeader('Set-Cookie', cookie(token, SESSION_MS / 1000));
      return {user: {name: user.name, username: user.username ?? username}};
    }
    if (at === 'session' && req.method === 'DELETE') {
      db.prepare('DELETE FROM sessions WHERE hash = ?').run(sha256(cookieOf(req) ?? ''));
      res.setHeader('Set-Cookie', cookie('', 0));
      return {ok: true};
    }
    const {name, username: adminUsername} = sessionOf(req);
    for (const {method, pattern, run, limit} of routes) {
      const found = method === req.method && pattern.exec(at);
      if (!found) continue;
      const {n, k, ...params} = found.groups ?? {};
      return run({...params, ...(n ? {n: Number(n)} : {}), ...(k ? {k: Number(k)} : {}), name, adminUsername, ip, query: url.searchParams, body: req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req, limit)});
    }
    throw new HttpError(404, 'NOT_FOUND', '没有这个接口。');
  }

  async function assetVersion() {
    const names = (await fs.readdir(root, {recursive: true, withFileTypes: true})).filter(item => item.isFile()).map(item => path.join(item.parentPath, item.name)).sort();
    return sha256(Buffer.concat(await Promise.all(names.map(name => fs.readFile(name))))).slice(0, 12);
  }

  async function page(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'BAD_METHOD', '不支持。');
    let wanted; try { wanted = decodeURIComponent(url.pathname.slice(BASE.length)); } catch { throw new HttpError(404, 'NOT_FOUND', '没有这个页面。'); }
    // 脚本和样式的地址带内容版本：更新以后马上换新地址，不会拿到浏览器或 CDN 里存着的旧文件。
    wanted = wanted.replace(/^v-[0-9a-f]{12}\//, '');
    const file = path.resolve(root, wanted || 'index.html'), type = TYPES[path.extname(file).toLowerCase()];
    if (!file.startsWith(path.resolve(root) + path.sep) || !type || wanted.split('/').some(part => part.startsWith('.'))) throw new HttpError(404, 'NOT_FOUND', '没有这个页面。');
    let data; try { data = await fs.readFile(file); } catch { throw new HttpError(404, 'NOT_FOUND', '没有这个页面。'); }
    if (file === path.resolve(root, 'index.html')) data = Buffer.from(data.toString('utf8').replace(/((?:src|href)=")(?=(?:js|css)\/)/g, `$1v-${await assetVersion()}/`));
    const etag = `"${sha256(data).slice(0, 32)}"`;
    res.writeHead(req.headers['if-none-match'] === etag ? 304 : 200, {...HEADERS, 'Content-Type': type, 'Cache-Control': 'private, no-cache', ETag: etag});
    res.end(req.method === 'HEAD' || req.headers['if-none-match'] === etag ? undefined : data);
  }

  const nativeBridges = [
    doubao && doubaoProxyKey && {prefix: '/doubao/v1/', owner: 'doubao', models: DOUBAO_MODELS, pool: doubao, key: doubaoProxyKey},
    muse && museProxyKey && {prefix: '/muse/v1/', owner: 'muse', models: MUSE_MODELS, pool: muse, key: museProxyKey},
    dot && dotProxyKey && {prefix: '/dot/v1/', owner: 'dot', models: DOT_MODELS, pool: dot, key: dotProxyKey},
    cue && cueProxyKey && {prefix: '/cue/v1/', owner: 'cue', models: CUE_MODELS, pool: cue, key: cueProxyKey},
    hark && harkProxyKey && {prefix: '/hark/v1/', owner: 'hark', models: HARK_MODELS, pool: hark, key: harkProxyKey},
    flow && flowProxyKey && {prefix: '/flow/v1/', owner: 'flow', models: FLOW_MODELS, pool: flow, key: flowProxyKey},
    media && mediaProxyKey && {prefix: '/media/v1/', owner: 'media', models: MEDIA_MODELS, pool: media, key: mediaProxyKey},
  ].filter(Boolean);

  let extZipCache = null;
  async function extensionZip() {
    if (extZipCache) return extZipCache;
    const extDir = fileURLToPath(new URL('./extension/', import.meta.url));
    const names = (await fs.readdir(extDir)).filter(n => !n.startsWith('.')).sort();
    const entries = await Promise.all(names.map(async name => ({
      name: `pinkie-login-helper/${name}`,
      data: await fs.readFile(path.join(extDir, name)),
    })));
    return (extZipCache = buildZip(entries));
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      if (url.pathname === '/health') { db.prepare('SELECT 1').get(); res.end('ok'); return; }
      // 按模型粒度的超时路由与故障转移入口（由 Nginx 反代 /v1/chat/completions 等路径到此）
      if (modelRouter && ROUTED_V1_PATHS.has(url.pathname)) {
        req.setTimeout(0);
        res.setTimeout(0);
        await modelRouter.handle(req, res, url.pathname);
        return;
      }
      // 原生协议号池内部 OpenAI 兼容桥（豆包 / Dot / Cue / Hark，仅配对应 *_PROXY_KEY 时开放；兼容非流式与 stream: true SSE）
      const bridge = nativeBridges.find(b => url.pathname.startsWith(b.prefix));
      if (bridge) {
        req.setTimeout(0);
        res.setTimeout(0);
        const rawAuth = String(req.headers.authorization || '');
        const auth = /^Bearer\s+/i.test(rawAuth) ? rawAuth.replace(/^Bearer\s+/i, '').trim() : String(req.headers['x-api-key'] || '').trim();
        const x = Buffer.from(auth), y = Buffer.from(bridge.key);
        if (x.length !== y.length || !crypto.timingSafeEqual(x, y)) throw new HttpError(401, 'UNAUTHORIZED', '口令不对。');
        const sub = url.pathname.slice(bridge.prefix.length);
        if (sub === 'models' && req.method === 'GET') {
          res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          res.end(JSON.stringify(enrichModelsListPayload({object: 'list', data: bridge.models.map(id => ({id, object: 'model', owned_by: bridge.owner}))})));
          return;
        }
        if (sub === 'chat/completions' && req.method === 'POST') {
          const reqBody = await readBody(req, 12_582_912);
          const wantStream = reqBody?.stream === true;
          const reqCtl = new AbortController();
          const onClose = () => { if (!res.writableEnded) reqCtl.abort(); };
          res.on('close', onClose);
          const streamId = `chatcmpl-${bridge.owner}-${crypto.randomBytes(8).toString('hex')}`;
          const streamCreated = Math.floor(now() / 1000);
          const streamModel = String(reqBody?.model || bridge.models[0] || '');
          let headersSent = false;
          let pingTimer = null;
          const ensureStreamHeaders = () => {
            if (headersSent || res.writableEnded || res.destroyed) return;
            headersSent = true;
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-store',
              Connection: 'keep-alive',
              'X-Accel-Buffering': 'no',
            });
            res.write(`data: ${JSON.stringify({id: streamId, object: 'chat.completion.chunk', created: streamCreated, model: streamModel, choices: [{index: 0, delta: {role: 'assistant', content: ''}, finish_reason: null}]})}\n\n`);
            pingTimer = setInterval(() => {
              if (!res.writableEnded && !res.destroyed) { try { res.write(': ping\n\n'); } catch {} }
            }, 10_000);
          };
          const onDelta = wantStream ? ({type, delta}) => {
            if (!delta || res.writableEnded || res.destroyed) return;
            ensureStreamHeaders();
            const deltaObj = type === 'reasoning' ? {reasoning_content: delta} : {content: delta};
            try {
              res.write(`data: ${JSON.stringify({id: streamId, object: 'chat.completion.chunk', created: streamCreated, model: streamModel, choices: [{index: 0, delta: deltaObj, finish_reason: null}]})}\n\n`);
            } catch {}
          } : null;

          let out;
          try {
            out = await bridge.pool.chatOpenAI(reqBody, {onDelta, signal: reqCtl.signal});
          } catch (err) {
            if (pingTimer) clearInterval(pingTimer);
            res.off('close', onClose);
            if (headersSent) {
              if (!res.writableEnded && !res.destroyed) {
                try { res.write(`data: ${JSON.stringify({error: {message: err?.message || '上游流中断', type: 'bridge_stream_error'}})}\n\n`); } catch {}
                try { res.end('data: [DONE]\n\n'); } catch {}
              }
              return;
            }
            throw err;
          } finally {
            if (pingTimer) clearInterval(pingTimer);
            res.off('close', onClose);
          }

          if (wantStream) {
            if (res.writableEnded || res.destroyed) return;
            const msg = out?.choices?.[0]?.message || {};
            const content = typeof msg.content === 'string' ? msg.content : '';
            const reasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : '';
            const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
            const images = Array.isArray(msg.images) ? msg.images : [];
            const finishReason = out?.choices?.[0]?.finish_reason || (toolCalls.length ? 'tool_calls' : 'stop');
            const base = headersSent
              ? {id: streamId, object: 'chat.completion.chunk', created: streamCreated, model: out.model || streamModel}
              : {id: out.id, object: 'chat.completion.chunk', created: out.created, model: out.model};
            if (!headersSent) {
              res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no'});
              res.write(`data: ${JSON.stringify({...base, choices: [{index: 0, delta: {role: 'assistant', content: ''}, finish_reason: null}]})}\n\n`);
              if (reasoning) res.write(`data: ${JSON.stringify({...base, choices: [{index: 0, delta: {reasoning_content: reasoning}, finish_reason: null}]})}\n\n`);
              if (content || images.length) res.write(`data: ${JSON.stringify({...base, choices: [{index: 0, delta: {...(content ? {content} : {}), ...(images.length ? {images} : {})}, finish_reason: null}]})}\n\n`);
            } else if (images.length) {
              res.write(`data: ${JSON.stringify({...base, choices: [{index: 0, delta: {images}, finish_reason: null}]})}\n\n`);
            }
            if (toolCalls.length) {
              res.write(`data: ${JSON.stringify({...base, choices: [{index: 0, delta: {tool_calls: toolCalls.map((tc, index) => ({index, id: tc.id, type: tc.type || 'function', function: {name: tc.function?.name || '', arguments: tc.function?.arguments || '{}'}}))}, finish_reason: null}]})}\n\n`);
            }
            res.write(`data: ${JSON.stringify({...base, choices: [{index: 0, delta: {}, finish_reason: finishReason}], ...(reqBody.stream_options?.include_usage && out.usage ? {usage: out.usage} : {})})}\n\n`);
            res.end('data: [DONE]\n\n');
            return;
          }
          res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          res.end(JSON.stringify(out));
          return;
        }
        if (sub === 'images/generations' && req.method === 'POST' && bridge.pool.generateImageOpenAI) {
          const out = await bridge.pool.generateImageOpenAI(await readBody(req, 12_582_912));
          res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          res.end(JSON.stringify(out));
          return;
        }
        if (sub === 'images/edits' && req.method === 'POST' && bridge.pool.editImageOpenAI) {
          const ct = String(req.headers['content-type'] || '');
          let out;
          if (/^application\/json\b/i.test(ct)) {
            out = await bridge.pool.editImageOpenAI({jsonBody: await readBody(req, 12_582_912), contentType: ct});
          } else {
            const chunks = []; let size = 0;
            for await (const chunk of req) { size += chunk.length; if (size > 25_165_824) throw new HttpError(413, 'TOO_LARGE', '图片太大。'); chunks.push(chunk); }
            out = await bridge.pool.editImageOpenAI({buffer: Buffer.concat(chunks), contentType: ct});
          }
          res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          res.end(JSON.stringify(out));
          return;
        }
        if ((sub === 'videos/generations' || sub === 'video/generations') && req.method === 'POST' && bridge.pool.generateVideoOpenAI) {
          const out = await bridge.pool.generateVideoOpenAI(await readBody(req, 12_582_912));
          res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          res.end(JSON.stringify(out));
          return;
        }
        throw new HttpError(404, 'NOT_FOUND', '没有这个接口。');
      }
      if (url.pathname === BASE.slice(0, -1)) { res.writeHead(308, {Location: BASE}); res.end(); return; }
      if (!url.pathname.startsWith(BASE)) throw new HttpError(404, 'NOT_FOUND', '没有这个页面。');
      if (url.pathname === `${BASE}api/extension.zip` && req.method === 'GET') {
        who(req);
        const zip = await extensionZip();
        res.writeHead(200, {...HEADERS, 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="pinkie-login-helper.zip"', 'Cache-Control': 'no-store'});
        res.end(zip);
        return;
      }
      const memZipMatch = req.method === 'GET' && new RegExp(`^${BASE}api/memories/([1-9]\\d{0,9})/export\\.zip$`).exec(url.pathname);
      if (memZipMatch) {
        who(req);
        const uid = Number(memZipMatch[1]);
        const {username} = await relay.person(uid);
        const zip = memberMemory.exportZip(uid, username);
        const safeName = String(username || `member-${uid}`).replace(/[^A-Za-z0-9_.-]/g, '_');
        res.writeHead(200, {...HEADERS, 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="pinkie-memory-${safeName}.zip"`, 'Cache-Control': 'no-store'});
        res.end(zip);
        return;
      }
      const streamMatch = browser && req.method === 'GET' && /^\/console\/api\/browser\/([0-9a-f]{12,48})\/stream$/.exec(url.pathname);
      if (streamMatch) {
        who(req);
        req.setTimeout(0);
        res.setTimeout(0);
        browser.subscribe(streamMatch[1], res);
        return;
      }
      if (!url.pathname.startsWith(`${BASE}api/`)) return await page(req, res, url);
      const body = JSON.stringify(await api(req, res, url));
      res.writeHead(200, {...HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(body);
    } catch (error) {
      const known = error instanceof HttpError;
      if (!known) log('console error', error?.name, error?.message);
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(known ? error.status : 500, {...HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify({error: {code: known ? error.code : 'INTERNAL', message: known ? error.message : '出了点问题，请稍后再试。'}}));
    }
  });
  server.requestTimeout = 600_000;
  // Must stay above Nginx upstream/client keepalive_timeout (65s) so pooled keep-alive sockets are never closed mid-turn at Node's 5s default.
  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 80_000;
  return {server, close: async () => {
    if (browser) await browser.closeAll().catch(() => {});
    if (mailBridge?.close) await mailBridge.close().catch(() => {});
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }};
}

// 服务是否活着，就看它答不答话。
export function serviceProbe({targets, backupDir, dataDir, fetchImpl = globalThis.fetch, now = Date.now}) {
  const since = new Map();
  return async () => {
    let linkLive = null;
    const services = await Promise.all(targets.map(async ({id, name, url}) => {
      const started = now(); let ok = false, detail = '没有回应';
      try {
        const res = await fetchImpl(url, {signal: AbortSignal.timeout(8000)});
        ok = res.status < 500;
        detail = ok ? `${now() - started} 毫秒` : `出错（${res.status}）`;
        if (ok && id === 'link') {
          try {
            const j = await res.json();
            if (j && typeof j === 'object') {
              linkLive = {hosts: Number(j.hosts) || 0, phones: Number(j.phones) || 0};
              detail = `${now() - started} 毫秒 · 在线电脑 ${linkLive.hosts} / 远程连接 ${linkLive.phones}`;
            }
          } catch {}
        }
      } catch {}
      const before = since.get(id);
      if (before?.ok !== ok) since.set(id, {ok, at: now()});
      return {id, name, ok, since: since.get(id).at, detail};
    }));
    const disk = await statfs(dataDir).catch(() => null), meminfo = await fs.readFile('/proc/meminfo', 'utf8').catch(() => '');
    const free = Number(/MemAvailable:\s+(\d+)/.exec(meminfo)?.[1]) * 1024 || os.freemem();
    let backupAt = null;
    for (const name of await fs.readdir(backupDir).catch(() => [])) backupAt = Math.max(backupAt ?? 0, (await fs.stat(path.join(backupDir, name)).catch(() => ({mtimeMs: 0}))).mtimeMs);
    return {services, linkLive, host: {diskPercent: disk ? Math.round((1 - disk.bavail / disk.blocks) * 100) : null, memoryPercent: Math.round((1 - free / os.totalmem()) * 100)}, backupAt: backupAt ? Math.round(backupAt) : null};
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env, token = String(env.RELAY_ADMIN_TOKEN || ''), base = env.RELAY_BASE || 'http://10.88.0.1:3000', hub = env.HUB_BASE || 'http://10.88.0.1:8788';
  if (!token) { console.error('缺少 RELAY_ADMIN_TOKEN'); process.exit(2); }
  const qoderBase = env.QODER_BASE || 'http://10.88.0.1:8320', relay = createRelay({base, token, adminId: Number(env.RELAY_ADMIN_ID) || 1, own: [qoderBase]}), dataDir = env.CONSOLE_DATA || '/data';
  const db = new DatabaseSync(path.join(dataDir, 'console.db')), hubPool = workbuddyPool({base: hub, password: async () => env.HUB_PASSWORD || fs.readFile(env.HUB_PASSWORD_FILE || path.join(dataDir, 'hub-password'), 'utf8')}), aws = awsPool({relay}), qoder = env.QODER_PROXY_KEY ? qoderPool({file: env.QODER_TOKEN_FILE || '/qoder/token', base: qoderBase, key: env.QODER_PROXY_KEY}) : null, coreBase = env.CORE_BASE || 'http://10.88.0.1:8317';
  const core = env.CORE_PASSWORD ? createCore({base: coreBase, password: env.CORE_PASSWORD}) : null;
  const linkHealth = env.LINK_URL || 'https://api.cle0726.cv/pinkie/v1/health';
  let linkSeen = {at: 0, ready: false};
  const linkReady = async () => {
    if (Date.now() - linkSeen.at > 30_000) {
      const body = await fetch(linkHealth, {signal: AbortSignal.timeout(8000)}).then(res => res.json()).catch(() => null);
      linkSeen = {at: Date.now(), ready: Array.isArray(body?.features) && body.features.includes('console-settings')};
    }
    return linkSeen.ready;
  };
  const port = Number(env.PORT) || 8791;
  const doubaoProxyKey = String(env.DOUBAO_PROXY_KEY || '').trim();
  const doubao = createDoubaoPool({db, secret: env.DOUBAO_SECRET || token, gateway: doubaoProxyKey ? (env.DOUBAO_GATEWAY || `http://10.88.0.1:${port}/doubao`) : null, proxyKey: doubaoProxyKey || null});
  const dotProxyKey = String(env.DOT_PROXY_KEY || '').trim();
  const dot = createDotPool({db, secret: env.DOT_SECRET || token, gateway: dotProxyKey ? (env.DOT_GATEWAY || `http://10.88.0.1:${port}/dot`) : null, proxyKey: dotProxyKey || null});
  const museProxyKey = String(env.MUSE_PROXY_KEY || '').trim();
  const muse = createMusePool({db, secret: env.MUSE_SECRET || token, gateway: museProxyKey ? (env.MUSE_PROXY_BASE || `http://10.88.0.1:${port}/muse`) : null, proxyKey: museProxyKey || null});
  const cueProxyKey = String(env.CUE_PROXY_KEY || '').trim();
  const cue = createCuePool({db, secret: env.CUE_SECRET || token, gateway: cueProxyKey ? (env.CUE_GATEWAY || `http://10.88.0.1:${port}/cue`) : null, proxyKey: cueProxyKey || null});
  const harkProxyKey = String(env.HARK_PROXY_KEY || '').trim();
  const hark = createHarkPool({db, secret: env.HARK_SECRET || token, gateway: harkProxyKey ? (env.HARK_GATEWAY || `http://10.88.0.1:${port}/hark`) : null, proxyKey: harkProxyKey || null});
  const flowProxyKey = String(env.FLOW_PROXY_KEY || '').trim();
  const flow = createFlowPool({
    db, secret: env.FLOW_SECRET || token,
    gateway: flowProxyKey ? (env.FLOW_GATEWAY || `http://10.88.0.1:${port}/flow`) : null,
    proxyKey: flowProxyKey || null,
    upstreamBase: env.FLOW_UPSTREAM_BASE || null,
    upstreamKey: env.FLOW_UPSTREAM_KEY || null,
  });
  const freeRouter = env.FREE_ROUTER_KEY ? createFreeRouterClient({base: env.FREE_ROUTER_BASE || 'http://10.88.0.1:8322', key: env.FREE_ROUTER_KEY, adminKey: env.FREE_ROUTER_ADMIN_KEY || env.FREE_ROUTER_KEY}) : null;
  const mediaProxyKey = String(env.MEDIA_PROXY_KEY || '').trim();
  const media = mediaProxyKey ? createMediaBridge({coreBase, corePassword: env.CORE_PASSWORD || '', cpaKey: env.CORE_API_KEY || ''}) : null;
  const modelRouter = createModelRouter({db, relayBase: base, relay});
  const mailBridgeToken = String(env.MAIL_BRIDGE_TOKEN || '').trim();
  const mailBridge = mailBridgeToken ? createPinkieMailBridge({
    db, secret: env.MAIL_BRIDGE_SECRET || token, bridgeToken: mailBridgeToken,
    bridgeHost: env.MAIL_BRIDGE_HOST || '10.88.0.1', port: Number(env.MAIL_BRIDGE_PORT) || 2525,
  }) : null;
  if (mailBridge) mailBridge.listen().then(() => console.log(`pinkie-mail bridge on ${Number(env.MAIL_BRIDGE_PORT) || 2525}`)).catch(err => console.error('pinkie-mail listen failed:', err?.message));
  // 第二个内核（CodeBuddy、Kiro）没配就当没有
  const extraBase = env.EXTRA_CORE_BASE || 'http://10.88.0.1:8318', main = core ? createPlatforms({core, db, extra: [hubPool, aws, doubao, muse, dot, cue, hark, flow, ...(qoder ? [qoder] : [])]}) : null;
  const every = main && env.EXTRA_CORE_PASSWORD ? createRelayPlatforms({main, core: createCore({base: extraBase, password: env.EXTRA_CORE_PASSWORD}), db, gateway: extraBase}) : main;
  const platforms = every && withFlow(withWorkbuddy(every, hubPool), flow);
  const app = createConsole({
    linkReady, freeRouter, doubao, doubaoProxyKey, muse, museProxyKey, dot, dotProxyKey, cue, cueProxyKey, hark, harkProxyKey, flow, flowProxyKey, media, mediaProxyKey, modelRouter, mailBridge,
    relay, db, core, gateway: coreBase, platforms, links: new DatabaseSync(env.LINK_DB || '/link/link.db'),
    pools: createPools([gptPool({dir: env.GPT_AUTHS || '/gpt'}), hubPool, aws]),
    services: serviceProbe({dataDir, backupDir: env.BACKUPS || '/backups', targets: [
      {id: 'relay', name: '中转站', url: `${base}/api/status`}, {id: 'link', name: '手机连接', url: linkHealth},
      {id: 'gpt', name: '平台内核', url: env.GPT_URL || 'http://10.88.0.1:8317/'}, {id: 'workbuddy', name: 'WorkBuddy 号池', url: `${hub}/health`},
      ...(freeRouter ? [{id: 'free-router', name: '免费聚合网关', url: `${freeRouter.gateway.replace(/\/$/, '')}/health`}] : []),
      {id: 'voice-bridge', name: '语音桥', url: env.VOICE_BRIDGE_URL || 'http://10.88.0.1:8340/health'},
      {id: 'aws', name: 'AWS 桥', url: env.AWS_URL || 'http://10.88.0.1:18765/v1/models'}, {id: 'site', name: '官网', url: env.SITE_URL || 'https://cle0726.cv/'}]}),
  });
  app.server.listen(port, () => console.log(`console on ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close().then(() => process.exit(0)));
}

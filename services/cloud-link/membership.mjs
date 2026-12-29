// 会员：四档，每周一重置的用量，不能花钱买，只能用兑换码换。用量和到期由中转站（new-api 的套餐）记，这里只管档位和兑换码。
//
//   GET  /membership          现在哪一档、这周用了多少、什么时候重置和到期，以及四档各有什么
//   POST /membership/redeem   {code} 用兑换码开通
//
// 开兑换码（在容器里）：node services/cloud-link/membership.mjs mint plus 5
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

// weekly 是中转站价格下的美元；title 与中转站里的套餐同名，用它对上。optional 表示未在中转站建好时不阻断基础四档，也不在普通用户卡片上展示。
export const PLANS = Object.freeze([
  {id: 'free', name: '免费', title: 'pinkie-free', weekly: 1, times: 1, models: ['Hy4 Flash', 'DeepSeek V4.1 Flash', 'Qwen 3.8 Flash', 'GLM 5.3 Flash', 'Kimi K3.2 Flash', 'Muse Ember 1.1']},
  {id: 'plus', name: 'Plus', title: 'pinkie-plus', weekly: 8, times: 8, models: ['免费档全部', 'Qwen4 Max', 'GLM 5.4', 'DeepSeek V4 Pro', 'Kimi K3.1 Pro', 'GPT-6 Luna', 'Gemini Web · 生图']},
  {id: 'pro', name: 'Pro', title: 'pinkie-pro', weekly: 30, times: 30, models: ['Plus 全部', 'Claude Sonnet 5.5', 'GPT-6.2 Sol', 'GPT-6.1 Sol / Terra', 'Gemini 4 Carbon', 'Muse Spark', 'GPT Image 2 · Banana 3']},
  {id: 'max', name: 'Max', title: 'pinkie-max', weekly: 100, times: 100, models: ['Pro 全部', 'Claude Opus 5.5', 'GPT-6.3 Astra', 'Gemini 4 Neon', 'Gemini 4 Hydrogen', 'Cue Manus · Hark', 'Veo 3.1 · Grok 视频']},
  {id: 'dev', name: '开发者', title: 'pinkie-dev', weekly: 500, times: 500, models: ['Max 全部', '全平台全部模型'], optional: true},
]);
const rank = id => PLANS.findIndex(plan => plan.id === id);
// 中控台可以把人设成长期会员：同一档，套餐名多一个 -long。
export const planOfTitle = title => PLANS.find(plan => title === plan.title || title === `${plan.title}-long`) ?? null;

export function prepare(db) {
  db.exec('CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, plan TEXT NOT NULL, created_at INTEGER NOT NULL, used_by INTEGER, used_at INTEGER)');
  db.exec('CREATE TABLE IF NOT EXISTS shared (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
}

// 中控台改、这里读的设置：free.auto（新账号自动开免费档）、tier.models（各档显示的模型）、payment（收款方式）。
export function readShared(db, name, fallback) {
  const row = db.prepare('SELECT value FROM shared WHERE name = ?').get(name);
  try { return row ? JSON.parse(row.value) : fallback; } catch { return fallback; }
}
export function writeShared(db, name, value) {
  db.prepare('INSERT OR REPLACE INTO shared (name, value) VALUES (?, ?)').run(name, JSON.stringify(value));
}

// 去掉容易看错的 0 O 1 I L。
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const clean = code => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^PINKIE/, '');

export function mint(db, plan, count = 1, now = Date.now()) {
  if (rank(plan) < 1) throw new Error('档位只能是 plus、pro、max、dev');
  if (!Number.isSafeInteger(count) || count < 1 || count > 200) throw new Error('一次 1 到 200 个');
  prepare(db);
  const add = db.prepare('INSERT INTO codes (hash, plan, created_at) VALUES (?, ?, ?)');
  return Array.from({length: count}, () => {
    const body = Array.from({length: 16}, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
    add.run(sha256(body), plan, now);
    return `PINKIE-${body.match(/.{4}/g).join('-')}`;
  });
}

export function createMembership({db, request, HttpError, allowed = async () => true, now = Date.now}) {
  prepare(db);
  const claim = db.prepare('UPDATE codes SET used_by = ?, used_at = ? WHERE hash = ? AND used_by IS NULL');
  const release = db.prepare('UPDATE codes SET used_by = NULL, used_at = NULL WHERE hash = ? AND used_by = ?');
  const find = db.prepare('SELECT plan, used_by FROM codes WHERE hash = ?');
  const busy = new Map();   // 同一个人的开通排队，连点两下不会开两份
  const known = new Map();  // 有过档位的人，到期后照样回到免费档
  let ids = null, tiers = null, quota = null;
  const down = () => new HttpError(503, 'MEMBERSHIP_DOWN', '会员服务暂时不可用，请稍后再试。');

  // 中转站里各套餐的编号和周额度。额度在中控台里能改，所以隔半分钟重读一次。
  async function planRows() {
    const {ok, data} = await request('/api/subscription/admin/plans');
    if (!ok || !Array.isArray(data)) throw down();
    const rows = data.map(row => row?.plan ?? row);
    quota = {at: now(), of: new Map(rows.map(plan => [plan?.title, Number(plan?.total_amount) || 0]))};
    return rows;
  }
  // 倍数 = 这一档的周额度 ÷ 免费档的。读不到就用表里写的。
  async function times() {
    if (!quota || now() - quota.at > 30_000) await planRows().catch(() => {});
    const free = quota?.of.get(PLANS[0].title);
    return plan => { const own = quota?.of.get(plan.title); return free > 0 && own > 0 ? Math.max(1, Math.round(own / free)) : plan.times; };
  }

  async function planIds() {
    if (ids) return ids;
    const found = new Map((await planRows()).map(plan => [plan?.title, plan?.id]));
    const next = new Map();
    for (const plan of PLANS) {
      const id = found.get(plan.title);
      if (Number.isSafeInteger(id)) next.set(plan.id, id);
      else if (!plan.optional) throw down();
    }
    tiers = new Map([...found].map(([title, id]) => [id, planOfTitle(title)]));
    return (ids = next);
  }

  async function active(userId) {
    await planIds();
    const {ok, data} = await request(`/api/subscription/admin/users/${userId}/subscriptions`);
    if (!ok) throw down();
    const rows = (Array.isArray(data) ? data : []).map(row => row?.subscription ?? row);
    // 档位表只在第一次读；之后才建的套餐（比如新的长期版）编号不认识，重读一次。
    if (rows.some(row => !tiers.has(row?.plan_id))) { ids = null; await planIds(); }
    known.set(userId, rows.some(row => tiers.get(row?.plan_id)));
    return rows.filter(row => row?.status === 'active' && row.end_time * 1000 > now())
      .map(row => ({row, plan: tiers.get(row.plan_id)}))
      .filter(item => item.plan)
      .sort((a, b) => rank(b.plan.id) - rank(a.plan.id) || b.row.end_time - a.row.end_time);
  }

  async function open(userId, plan) {
    let planId = (await planIds()).get(plan);
    if (!Number.isSafeInteger(planId)) { ids = null; planId = (await planIds()).get(plan); }
    if (!Number.isSafeInteger(planId)) throw down();
    const {ok} = await request(`/api/subscription/admin/users/${userId}/subscriptions`, {method: 'POST', body: {plan_id: planId}});
    if (!ok) throw down();
  }

  async function inTurn(userId, work) {
    const before = busy.get(userId) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(work);
    busy.set(userId, mine);
    try { return await mine; }
    finally { if (busy.get(userId) === mine) busy.delete(userId); }
  }

  // 没有任何档位的人自动有免费档（中控台关掉后，新账号要用兑换码开通；开通过的人到期照样回免费档）。
  async function current(userId) {
    let mine = await active(userId);
    if (!mine.length) {
      if (!known.get(userId) && !await allowed(userId)) throw new HttpError(403, 'NEED_INVITE', '这个账号没有用邀请码注册，还不能使用。');
      if (!known.get(userId) && readShared(db, 'free.auto', true) === false) throw new HttpError(403, 'NO_PLAN', '还没有开通会员，请用兑换码开通。');
      await open(userId, 'free'); mine = await active(userId);
    }
    known.delete(userId);
    if (!mine.length) throw down();
    return mine[0];
  }

  async function shape({plan, row}) {
    const multiple = await times(), shown = readShared(db, 'tier.models', {}), pay = readShared(db, 'payment', null);
    const used = row.amount_total > 0 ? Math.min(100, Math.max(0, row.amount_used / row.amount_total * 100)) : 0;
    return {
      plan: plan.id, name: plan.name,
      // 用了一点也算 1%，用完之前不说 100%。
      used_percent: used >= 100 ? 100 : Math.min(99, Math.ceil(used)),
      resets_at: row.next_reset_time > 0 ? row.next_reset_time * 1000 : null,
      expires_at: plan.id === 'free' ? null : row.end_time * 1000,
      for_sale: false,
      plans: PLANS.filter(item => !item.optional || item.id === plan.id).map(item => ({id: item.id, name: item.name, times: multiple(item), models: shown[item.id] ?? item.models})),
      ...(pay?.enabled && pay.methods?.length ? {payment: pay.methods.map(({name, account, note, qr}) => ({name, account, note, qr}))} : {}),
    };
  }

  const status = userId => inTurn(userId, async () => shape(await current(userId)));

  const redeem = (userId, code) => inTurn(userId, async () => {
    const body = clean(code), hash = sha256(body), found = body.length === 16 ? find.get(hash) : null;
    if (!found) throw new HttpError(404, 'BAD_CODE', '兑换码不对，请检查后再试。');
    if (found.used_by !== null) throw new HttpError(409, 'USED_CODE', '这个兑换码已经用过了。');
    // 免费档关着时，新账号手上没有任何档位，兑换码就是第一个。
    const held = await current(userId).catch(error => { if (error.code === 'NO_PLAN') return null; throw error; });
    if (held && rank(held.plan.id) >= rank(found.plan)) {
      const day = new Date(held.row.end_time * 1000 + 8 * 3600_000);
      throw new HttpError(409, 'ALREADY_MEMBER', `你现在是 ${held.plan.name}，到 ${day.getUTCMonth() + 1} 月 ${day.getUTCDate()} 日。到期后再兑换。`);
    }
    if (claim.run(userId, now(), hash).changes !== 1) throw new HttpError(409, 'USED_CODE', '这个兑换码已经用过了。');
    try { await open(userId, found.plan); }
    catch (error) {
      // 没应答不等于没开通：确认没开成才把码还回去。
      const after = await active(userId).catch(() => null);
      if (after?.[0]?.plan.id !== found.plan) { if (after) release.run(hash, userId); throw error; }
    }
    return shape(await current(userId));
  });

  return {status, redeem};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , action, plan, count = '1'] = process.argv;
  if (action !== 'mint') { console.error('用法：node membership.mjs mint plus|pro|max|dev 数量'); process.exit(2); }
  const {DatabaseSync} = await import('node:sqlite');
  const db = new DatabaseSync(process.env.LINK_DB || '/data/link.db');
  db.exec('PRAGMA busy_timeout = 5000');
  for (const code of mint(db, plan, Number(count))) console.log(code);
  db.close();
}

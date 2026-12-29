// 主内核没有的平台（CodeBuddy / WorkBuddy、Kiro）：放在第二个内核里（services/relay-platforms，装了两个开源插件），
// 管理接口和主内核一样，所以账号列表、启停、删除、登录复用 createPlatforms；这里只管分发和导入导出。
// 账号文件里是登录信息：只在内存里过一遍，不落盘、不进日志、不进报错。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';
import {createPlatforms} from './platforms.mjs';
import {foreign} from './transfer.mjs';

export const EXTRA = [
  {id: 'codebuddy', name: 'CodeBuddy', login: 'workbuddy-auth-url', flow: 'device'},
  {id: 'codebuddy-ai', name: 'CodeBuddy 国际', login: 'workbuddy-ai-auth-url', flow: 'device'},
  {id: 'kiro', name: 'Kiro', login: 'kiro-auth-url', flow: 'device'},
  // 插件作者声明不得共享或转售，所以只给管理员自己用。
  {id: 'cursor', name: 'Cursor', login: 'cursor-auth-url', flow: 'device', selfUse: true},
];
const IDS = new Set(EXTRA.map(item => item.id));
const PANEL = 'plugins/cpa-workbuddy/transfer';
const BUNDLE = 'cle-console.account-transfer';
// 桌面控制台「账号迁移包」里的分区名 → 这边的平台。桌面版的 codebuddy 是国际版，codebuddy_cn 和 workbuddy 是国内版。
const SECTIONS = {kiro: 'kiro', cursor: 'cursor', workbuddy: 'codebuddy', codebuddy_cn: 'codebuddy', codebuddy: 'codebuddy-ai', 'codebuddy-ai': 'codebuddy-ai'};
const CN = ['copilot.tencent.com', 'workbuddy.cn', 'www.workbuddy.cn', 'codebuddy.cn', 'www.codebuddy.cn'];
const AI = ['workbuddy.ai', 'www.workbuddy.ai', 'codebuddy.ai', 'www.codebuddy.ai'];

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const str = value => (typeof value === 'string' && value ? value : undefined);
const tidy = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''));
// 和 platforms.mjs 给页面的账号编号一致
const idOf = row => crypto.createHash('sha256').update(String(row.name)).digest('hex').slice(0, 16);
const millis = value => { const at = typeof value === 'number' ? (value > 1e12 ? value : value * 1000) : Date.parse(value ?? ''); return Number.isFinite(at) && at > 0 && at < 1e14 ? at : undefined; };
const domainOf = item => str(item.domain) ?? str(item.auth_raw?.auth?.domain) ?? str(item.auth_raw?.domain);

// 这一条是不是我们的账号。hint 是迁移包分区名给的。
function classify(item, hint) {
  if (!isObject(item)) return hint ?? null;
  if (hint) return hint;
  const type = String(item.type ?? '').toLowerCase();
  if (type === 'kiro' || type === 'cursor') return type;
  if (type === 'workbuddy') return item.site === 'workbuddy-ai' || AI.includes(domainOf(item)) ? 'codebuddy-ai' : 'codebuddy';
  if (type) return null;
  const domain = domainOf(item);
  if ((item.access_token || item.auth_raw) && CN.includes(domain)) return 'codebuddy';
  if ((item.access_token || item.auth_raw) && AI.includes(domain)) return 'codebuddy-ai';
  if (item.kiro_auth_token_raw || item.idc_region || (item.refreshToken && (item.profileArn || item.clientId))) return 'kiro';
  return null;
}

// 把一个文件拆成「我们的账号」和「交给主内核那套的其余部分」。
function split(file) {
  let value; try { value = JSON.parse(String(file?.content ?? '').replace(/^\uFEFF/, '')); } catch { return {ours: [], rest: file}; }
  const name = String(file?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || '未命名';
  const ours = [], take = (item, platform) => ours.push({item, platform, file: name}), other = data => ({...file, content: JSON.stringify(data)});
  if (isObject(value) && value.schema === BUNDLE && value.version === 1 && isObject(value.platforms)) {
    const left = {};
    for (const [id, section] of Object.entries(value.platforms)) {
      if (!Object.hasOwn(SECTIONS, id)) { left[id] = section; continue; }
      const list = isObject(section) && 'exported_data' in section ? section.exported_data : section;
      for (const item of [list ?? []].flat()) take(item, SECTIONS[id]);
    }
    const rest = Object.values(left).some(section => [section?.exported_data ?? section ?? []].flat().length);
    return {ours, rest: ours.length ? (rest ? other({...value, platforms: left}) : null) : file};
  }
  if (isObject(value) && value.format === 'cle-workbuddy-accounts') { for (const item of [value.accounts ?? []].flat()) take(item, AI.includes(domainOf(item ?? {})) ? 'codebuddy-ai' : 'codebuddy'); return {ours, rest: null}; }
  const list = Array.isArray(value) ? value : Array.isArray(value?.accounts) && value.type !== 'sub2api-data' ? value.accounts : [value];
  const left = [];
  for (const item of list) { const platform = classify(item); if (platform) take(item, platform); else left.push(item); }
  return {ours, rest: !ours.length ? file : left.length ? other(left) : null};
}

// CodeBuddy 的记录交给插件自己写账号文件。
function transferRecord(platform, item) {
  const raw = isObject(item.auth_raw) ? item.auth_raw : undefined, auth = isObject(raw?.auth) ? raw.auth : {};
  const access = str(item.access_token) ?? str(auth.accessToken);
  if (!access) return {error: '文件里没有登录信息。'};
  const uid = str(item.uid) ?? str(raw?.account?.uid) ?? str(raw?.uid);
  if (!uid) return {error: '缺少用户编号（uid），请在桌面控制台里重新导出。'};
  const domain = domainOf(item) ?? (platform === 'codebuddy-ai' ? 'www.codebuddy.ai' : 'copilot.tencent.com');
  if (!(platform === 'codebuddy-ai' ? AI : CN).includes(domain)) return {error: '文件里的接口地址不是官方的，没有收。'};
  return {record: tidy({access_token: access, refresh_token: str(item.refresh_token) ?? str(auth.refreshToken), uid, nickname: str(item.nickname), email: str(item.email), domain,
    expiresAt: millis(item.expiresAt ?? item.expires_at), refreshExpiresAt: millis(item.refreshExpiresAt ?? item.refresh_expires_at), auth_raw: raw})};
}

function kiroFile(item) {
  const raw = isObject(item.kiro_auth_token_raw) ? item.kiro_auth_token_raw : {};
  const pick = (...keys) => { for (const key of keys) { const found = str(item[key]) ?? str(raw[key]); if (found) return found; } return undefined; };
  const accessToken = pick('accessToken', 'access_token'), refreshToken = pick('refreshToken', 'refresh_token');
  if (!accessToken && !refreshToken) return {error: '文件里没有登录信息。'};
  const clientId = pick('clientId', 'client_id'), clientSecret = pick('clientSecret', 'client_secret');
  const region = pick('region'), idcRegion = pick('idcRegion', 'idc_region');
  for (const value of [region, idcRegion]) if (value && !/^[a-z]{2}(-[a-z]+)+-\d$/.test(value)) return {error: '文件里的区域不对，没有收。'};
  const method = pick('authMethod', 'auth_method') ?? (clientId ? 'builder-id' : 'social');
  const at = millis(item.expiresAt ?? item.expires_at ?? raw.expiresAt);
  return {data: tidy({type: 'kiro', accessToken, refreshToken, clientId, clientSecret, authMethod: method, region, idcRegion, profileArn: pick('profileArn', 'profile_arn'), expiresAt: new Date(at ?? 0).toISOString(), email: pick('email')})};
}

// 插件要两枚令牌都在；文件名和插件登录时起的一样，登录和导入同一个号不会变成两个。
function cursorFile(item) {
  if (foreign('cursor', item)) return {error: '文件里的接口地址不是官方的，没有收。'};
  const access = str(item.access_token) ?? str(item.accessToken), refresh = str(item.refresh_token) ?? str(item.refreshToken);
  if (!access || !refresh) return {error: '文件里没有登录信息。'};
  let claims = {}; try { claims = JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString('utf8')) ?? {}; } catch {}
  const account = (typeof claims.sub === 'number' ? String(claims.sub) : str(claims.sub)) ?? str(item.account_id);
  if (!account) return {error: '令牌里没有账号编号，请重新登录。'};
  return {file: `cursor-${crypto.createHash('sha256').update(account.trim()).digest('hex').slice(0, 16)}.json`,
    data: tidy({type: 'cursor', access_token: access, refresh_token: refresh, account_id: account, email: str(item.email), expires_at: new Date(millis(claims.exp ?? item.expires_at) ?? 0).toISOString()})};
}
const FILES = {kiro: kiroFile, cursor: cursorFile};

export function createRelayPlatforms({main, core, db, gateway, now = Date.now}) {
  const known = new Map();
  const download = name => core('GET', `auth-files/download?name=${encodeURIComponent(name)}`);
  // 内核列表里分不出国内 / 国际，读一次账号文件记下来（站点不会变）。
  async function about(row) {
    if (!known.has(row.name)) {
      const file = await download(row.name).catch(() => null);
      if (!file) return {platform: 'codebuddy'};
      known.set(row.name, {platform: file.site === 'workbuddy-ai' ? 'codebuddy-ai' : 'codebuddy', uid: str(file.uid), enterprise: str(file.enterprise_id), name: str(file.display_name)});
    }
    return known.get(row.name);
  }
  // 给 createPlatforms 用的内核：只改账号列表里的平台名。
  async function view(method, route, body, options) {
    const reply = await core(method, route, body, options);
    if (method === 'DELETE' && route.startsWith('auth-files?')) known.clear();
    if (method !== 'GET' || route !== 'auth-files') return reply;
    const files = await Promise.all((reply.files ?? []).map(async row => {
      if (String(row.provider || row.type).toLowerCase() !== 'workbuddy') return row;
      const info = await about(row);
      return {...row, provider: info.platform, type: info.platform, account: row.email || row.account || info.name};
    }));
    return {...reply, files};
  }
  const mine = createPlatforms({core: view, db, now, catalog: EXTRA});
  const route = name => (platform, ...rest) => (IDS.has(platform) ? mine : main)[name](platform, ...rest);
  const none = () => { throw new HttpError(501, 'NOT_SUPPORTED', '这个平台不支持这个操作。'); };
  const rows = async () => (await view('GET', 'auth-files')).files;
  const typeOf = row => String(row.provider || row.type || '').toLowerCase();

  async function all() {
    const [first, second] = await Promise.all([main.all(), mine.all()]);
    const zero = {ready: 0, cooling: 0, expired: 0, off: 0, total: 0, windows: []};
    const extra = second.message
      ? EXTRA.map(({id, name}) => ({id, name, kind: 'account', flow: null, can: {toggle: false, refresh: false, remove: false, edit: false, models: false}, message: second.message, ...zero}))
      : second.platforms.filter(row => IDS.has(row.id)).map(row => ({...row, ...(EXTRA.find(item => item.id === row.id).selfUse ? {selfUse: true} : {}), can: {...row.can, aliases: false}}));
    const at = first.platforms.findIndex(row => row.kind === 'custom'), end = at < 0 ? first.platforms.length : at;
    return {...first, platforms: [...first.platforms.slice(0, end), ...extra, ...first.platforms.slice(end)]};
  }

  // ── 导入导出 ──
  const exists = async () => Promise.all((await rows()).map(async row => ({row, platform: typeOf(row), info: IDS.has(typeOf(row)) && !FILES[typeOf(row)] ? await about(row) : null})));
  async function plan(list) {
    if (!Array.isArray(list) || !list.length || list.length > 300) throw bad('一次导入 1 到 300 个账号文件。');
    const parts = list.map(split), ours = parts.flatMap(part => part.ours), rest = parts.map(part => part.rest).filter(Boolean);
    if (ours.length > 500) throw bad('一次最多导入 500 个账号。');
    const have = ours.length ? await exists() : [], seen = new Set();
    const kiroTokens = new Map();
    if (ours.some(entry => entry.platform === 'kiro')) await Promise.all(have.filter(entry => entry.platform === 'kiro').map(async ({row}) => { const file = await download(row.name).catch(() => null); if (file?.refreshToken) kiroTokens.set(file.refreshToken, row.name); }));
    for (const entry of ours) {
      const item = isObject(entry.item) ? entry.item : {};
      const made = FILES[entry.platform] ? FILES[entry.platform](item) : transferRecord(entry.platform, item);
      const {file: fixed, ...rest_} = made;
      Object.assign(entry, rest_);
      const owner = str(item.email) ?? str(item.nickname);
      entry.shown = owner ? maskName(owner) : '令牌账号';
      if (entry.error) { entry.state = 'bad'; continue; }
      let key, old;
      if (fixed) {
        key = fixed; entry.name = fixed;
        old = have.find(found => found.row.name === fixed)?.row.name;
      } else if (entry.platform === 'kiro') {
        key = `kiro:${entry.data.refreshToken ?? entry.data.accessToken}`;
        old = kiroTokens.get(entry.data.refreshToken);
        // 没见过的账号起个固定名字：同一份文件导两次不会变成两个账号
        entry.name = old ?? `kiro-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}.json`;
        old ??= have.find(found => found.row.name === entry.name)?.row.name;
      } else {
        const enterprise = str(item.auth_raw?.account?.enterpriseId) ?? str(item.enterprise_id);
        key = `${entry.platform}:${entry.record.uid}:${enterprise ?? ''}`;
        old = have.find(found => found.platform === entry.platform && found.info.uid === entry.record.uid && (found.info.enterprise ?? '') === (enterprise ?? ''))?.row.name;
      }
      entry.state = old || seen.has(key) ? 'exists' : 'new';
      entry.repeated = seen.has(key);
      seen.add(key);
    }
    return {ours, rest};
  }
  const nameIn = platform => EXTRA.find(item => item.id === platform).name;

  async function previewImport(list) {
    const {ours, rest} = await plan(list);
    const other = rest.length ? (await main.previewImport(rest)).items : [];
    return {items: [...other, ...ours.map(entry => ({platform: entry.platform, platformName: nameIn(entry.platform), name: entry.shown, file: entry.file, state: entry.state, message: entry.error ?? (entry.repeated ? '文件里重复了。' : '')}))]};
  }

  async function importFiles(list, options = {}) {
    const {ours, rest} = await plan(list);
    const out = rest.length ? await main.importFiles(rest, options) : {added: [], skipped: [], failed: []};
    const write = [];
    for (const entry of ours) {
      const info = {platform: entry.platform, name: entry.shown};
      if (entry.error) out.failed.push({name: entry.shown, file: entry.file, message: entry.error});
      else if (entry.repeated || (entry.state === 'exists' && !options.overwrite)) out.skipped.push(info);
      else write.push({entry, info: {...info, id: null, ...(entry.state === 'exists' ? {updated: true} : {})}});
    }
    const failed = (entries, error) => { for (const {entry, info} of entries) out.failed.push({name: info.name, file: entry.file, message: error instanceof HttpError ? error.message : '没有导入。'}); };
    const buddies = write.filter(({entry}) => entry.record);
    if (buddies.length) {
      try {
        const reply = await core('POST', `${PANEL}/import`, {text: JSON.stringify(buddies.map(({entry}) => entry.record)), indexes: buddies.map((_, i) => i)}, {timeout: 60_000});
        if (Number(reply.imported) < buddies.length) failed(buddies, new HttpError(502, 'IMPORT_PARTIAL', `插件只收下了 ${Number(reply.imported) || 0} 个，请刷新列表核对。`));
        else out.added.push(...buddies.map(({info}) => info));
      } catch (error) { failed(buddies, error); }
      known.clear();
    }
    for (const one of write.filter(({entry}) => entry.data)) {
      try {
        await core('POST', `auth-files?name=${encodeURIComponent(one.entry.name)}`, JSON.stringify(one.entry.data), {raw: true});
        out.added.push(one.info);
      } catch (error) { failed([one], error); }
    }
    return out;
  }

  async function exportOurs(platform, ids) {
    const chosen = (await rows()).filter(row => (platform ? typeOf(row) === platform : IDS.has(typeOf(row))) && (!ids || ids.includes(idOf(row))));
    const sections = {}; let failed = 0, count = 0;
    const put = (id, data) => { (sections[id] ??= []).push(data); count++; };
    for (const id of ['codebuddy', 'codebuddy-ai']) {
      const some = chosen.filter(row => typeOf(row) === id);
      if (!some.length) continue;
      const reply = await core('POST', `${PANEL}/export`, {auth_indexes: some.map(row => row.auth_index)}, {timeout: 60_000});
      for (const record of reply.accounts ?? []) put(id, record);
      failed += some.length - (reply.accounts ?? []).length;
    }
    for (const row of chosen.filter(item => FILES[typeOf(item)])) {
      try { const {proxy_url: _, ...data} = await download(row.name); put(typeOf(row), {...data, type: typeOf(row)}); }
      catch { failed++; }
    }
    return {sections, count, failed};
  }

  async function exportAccounts(body = {}) {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    if (platform && !IDS.has(platform)) return main.exportAccounts(body);
    const ids = body.ids;
    if (ids !== undefined && (!platform || !Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== 'string'))) throw bad('没有选中账号。');
    let base = null;
    if (!platform) base = await main.exportAccounts(body).catch(error => { if (error.code === 'NOT_FOUND') return null; throw error; });
    // 第二个内核没开的时候，「全部导出」照常导主内核的。
    const ours = await exportOurs(platform, ids).catch(error => { if (base && ['CORE_DOWN', 'CORE_OFF'].includes(error.code)) return {sections: {}, count: 0, failed: 0}; throw error; });
    if (!ours.count) { if (base) return {...base, failed: base.failed + ours.failed}; throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。'); }
    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
    if (platform) return {name: `pinkie-${platform}-${stamp}.json`, count: ours.count, failed: ours.failed, data: ours.sections[platform]};
    const data = base?.data ?? {schema: BUNDLE, version: 1, exported_at: new Date(now()).toISOString(), summary: {platform_count: 0, account_count: 0}, platforms: {}};
    for (const [id, list] of Object.entries(ours.sections)) data.platforms[{codebuddy: 'codebuddy_cn', 'codebuddy-ai': 'codebuddy', kiro: 'kiro', cursor: 'cursor'}[id]] = {account_count: list.length, exported_data: list};
    data.summary = {platform_count: Object.keys(data.platforms).length, account_count: (base?.count ?? 0) + ours.count};
    return {name: `pinkie-accounts-${stamp}.json`, count: data.summary.account_count, failed: (base?.failed ?? 0) + ours.failed, data};
  }

  const picked = id => (IDS.has(id) ? mine : main);
  return {
    ...main, all, previewImport, importFiles, exportAccounts,
    accounts: route('accounts'), edit: route('edit'), checkin: route('checkin'), refresh: route('refresh'), remove: route('remove'), models: route('models'),
    login: route('login'), loginState: route('loginState'), nameOf: route('nameOf'),
    loginBack: (platform, ...rest) => (IDS.has(platform) ? none() : main.loginBack(platform, ...rest)),
    aliases: platform => (IDS.has(platform) ? none() : main.aliases(platform)),
    setAliases: (platform, list) => (IDS.has(platform) ? none() : main.setAliases(platform, list)),
    async setSettings(body) { const next = await main.setSettings(body); await mine.setSettings(body).catch(() => {}); return next; },
    // 建线路时用哪个内核的地址和钥匙
    selfUse: platform => Boolean(EXTRA.find(item => item.id === platform)?.selfUse),
    gatewayKey: platform => picked(platform).gatewayKey(),
    gateway: platform => (IDS.has(platform) ? gateway : undefined),
  };
}

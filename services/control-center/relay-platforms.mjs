// 主内核没有的平台（CodeBuddy / WorkBuddy、Kiro、Cursor，及第二个内核上动态装的开源插件）：
// 放在第二个内核里（services/relay-platforms），管理接口和主内核一样，
// 所以账号列表、额度、启停、删除、登录复用 createPlatforms；这里管分发、社区格式导入、多格式导出与签到。
// 账号文件里是登录信息：只在内存里过一遍，不落盘、不进日志、不进报错。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';
import {createPlatforms} from './platforms.mjs';
import {foreign, TO_DESKTOP} from './transfer.mjs';
import {
  BUNDLE, WB_FORMAT, exportFormat, tryParseTable, tryDecodeBase64Json, parseTokenLine, packageExport,
} from './transfer-formats.mjs';

export const EXTRA = [
  {id: 'codebuddy', name: 'CodeBuddy', login: 'workbuddy-auth-url', oauthProvider: 'workbuddy', flow: 'device'},
  {id: 'codebuddy-ai', name: 'CodeBuddy 国际', login: 'workbuddy-ai-auth-url', oauthProvider: 'workbuddy-ai', flow: 'device'},
  {id: 'kiro', name: 'Kiro', login: 'kiro-auth-url', oauthProvider: 'kiro', flow: 'device'},
  // 插件作者声明不得共享或转售，所以只给管理员自己用。
  {id: 'cursor', name: 'Cursor', login: 'cursor-auth-url', oauthProvider: 'cursor', flow: 'device', selfUse: true},
];
const IDS = new Set(EXTRA.map(item => item.id));
const PANEL = 'plugins/cpa-workbuddy/transfer';
// 桌面控制台「账号迁移包」里的分区名 → 这边的平台。桌面版的 codebuddy 是国际版，codebuddy_cn 和 workbuddy 是国内版。
const SECTIONS = {kiro: 'kiro', cursor: 'cursor', workbuddy: 'codebuddy', codebuddy_cn: 'codebuddy', codebuddy: 'codebuddy-ai', 'codebuddy-ai': 'codebuddy-ai', codebuddy_ai: 'codebuddy-ai'};
const TO_BUNDLE_KEY = {...TO_DESKTOP, codebuddy: 'codebuddy_cn', 'codebuddy-ai': 'codebuddy', kiro: 'kiro', cursor: 'cursor'};
const CN = ['copilot.tencent.com', 'workbuddy.cn', 'www.workbuddy.cn', 'codebuddy.cn', 'www.codebuddy.cn'];
const AI = ['workbuddy.ai', 'www.workbuddy.ai', 'codebuddy.ai', 'www.codebuddy.ai'];

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const str = value => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const tidy = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''));
const idOf = row => crypto.createHash('sha256').update(String(row.name)).digest('hex').slice(0, 16);
const millis = value => { const at = typeof value === 'number' ? (value > 1e12 ? value : value * 1000) : Date.parse(value ?? ''); return Number.isFinite(at) && at > 0 && at < 1e14 ? at : undefined; };
const normHost = value => {
  const raw = str(value);
  if (!raw) return undefined;
  try { return new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase(); } catch { return raw.toLowerCase(); }
};
const domainOf = item => normHost(str(item.domain) ?? str(item.auth?.domain) ?? str(item.auth?.baseUrl) ?? str(item.auth_raw?.auth?.domain) ?? str(item.auth_raw?.domain) ?? str(item.auth_raw?.baseUrl));

// 这一条是不是我们的账号（支持 CPA、桌面迁移包、kiro.rs、kiro-go、Cursor state.vscdb、CodeBuddy IDE、Sub2API 等）。
function classify(item, hint) {
  if (!isObject(item)) return hint ?? null;
  if (hint) return hint;
  const type = String(item.type ?? item.platform ?? '').toLowerCase();
  if (type === 'kiro' || type === 'cursor') return type;
  if (type === 'codebuddy' || type === 'codebuddy_cn') return 'codebuddy';
  if (type === 'codebuddy-ai' || type === 'codebuddy_ai') return 'codebuddy-ai';
  if (type === 'workbuddy') return item.site === 'workbuddy-ai' || item.realm === 'intl' || AI.includes(domainOf(item)) ? 'codebuddy-ai' : 'codebuddy';
  if (type) return null;
  const domain = domainOf(item);
  if ((item.access_token || item.accessToken || item.auth_raw || item.auth) && CN.includes(domain)) return 'codebuddy';
  if ((item.access_token || item.accessToken || item.auth_raw || item.auth) && AI.includes(domain)) return 'codebuddy-ai';
  // Cursor state.vscdb 导出
  if (item['cursorAuth/accessToken'] || item['cursorAuth/refreshToken']) return 'cursor';
  // Kiro: kiro-auth-token.json / kiro.rs / kiro-go
  if (item.kiro_auth_token_raw || item.idc_region || item.idcRegion || item.authRegion || item.apiRegion || item.startUrl
    || ((item.refreshToken || item.refresh_token) && (item.profileArn || item.profile_arn || item.clientId || item.client_id || item.machineId || /^(social|idc|builder-id)$/i.test(String(item.authMethod ?? item.auth_method ?? ''))))) return 'kiro';
  if (str(item.refreshToken ?? item.refresh_token)?.startsWith('aor_')) return 'kiro';
  return null;
}

// 把一个文件拆成「我们的账号」和「交给主内核那套的其余部分」。支持 JSON、CSV/TSV、JSONL、Base64、分隔令牌行。
function split(file) {
  const raw = String(file?.content ?? '').replace(/^\uFEFF/, '').trim();
  const name = String(file?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || '未命名';
  const ours = [], take = (item, platform, format) => ours.push({item, platform, format, file: name}), other = data => ({...file, content: typeof data === 'string' ? data : JSON.stringify(data)});

  let value;
  try { value = JSON.parse(raw); } catch { value = tryDecodeBase64Json(raw); }

  if (value === undefined) {
    // CSV / TSV 表格
    const table = tryParseTable(raw);
    if (table) {
      const left = [];
      for (const row of table.items) { const platform = classify(row); if (platform) take(row, platform, table.format); else left.push(row); }
      return {ours, rest: !ours.length ? file : left.length ? other(left) : null};
    }
    // JSONL 或纯令牌/分隔行
    const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!lines.length) return {ours: [], rest: file};
    const leftLines = [];
    for (const line of lines) {
      if (line.startsWith('{')) {
        try {
          const parsed = JSON.parse(line);
          const platform = classify(parsed);
          if (platform) { take(parsed, platform, 'JSONL'); continue; }
        } catch {}
        leftLines.push(line);
        continue;
      }
      const parsed = parseTokenLine(line);
      if (parsed && !parsed.rejected && (parsed.platform === 'kiro' || parsed.platform === 'cursor')) {
        take(parsed.data, parsed.platform, parsed.source);
      } else {
        leftLines.push(line);
      }
    }
    return {ours, rest: !ours.length ? file : leftLines.length ? other(leftLines.join('\n')) : null};
  }

  // 1. 桌面迁移包
  if (isObject(value) && value.schema === BUNDLE && value.version === 1 && isObject(value.platforms)) {
    const left = {};
    for (const [id, section] of Object.entries(value.platforms)) {
      if (!Object.hasOwn(SECTIONS, id)) { left[id] = section; continue; }
      const list = isObject(section) && 'exported_data' in section ? section.exported_data : section;
      for (const item of [list ?? []].flat()) take(item, SECTIONS[id], '迁移包');
    }
    const rest = Object.values(left).some(section => [section?.exported_data ?? section ?? []].flat().length);
    return {ours, rest: ours.length ? (rest ? other({...value, platforms: left}) : null) : file};
  }
  // 2. WorkBuddy 备份
  if (isObject(value) && value.format === WB_FORMAT) {
    for (const item of [value.accounts ?? []].flat()) take(item, AI.includes(domainOf(item ?? {})) ? 'codebuddy-ai' : 'codebuddy', 'WorkBuddy');
    return {ours, rest: null};
  }
  // 3. Sub2API 数据包（含无 type 的 {proxies, accounts}）
  if (isObject(value) && (value.type === 'sub2api-data' || value.type === 'sub2api-bundle' || (Array.isArray(value.accounts) && Array.isArray(value.proxies)))) {
    const leftAcc = [];
    for (const acc of Array.isArray(value.accounts) ? value.accounts : []) {
      const p = SECTIONS[String(acc?.platform ?? '').toLowerCase()];
      if (p && isObject(acc?.credentials)) take({...acc.credentials, email: acc.credentials.email ?? (str(acc.name)?.includes('@') ? acc.name : undefined)}, p, 'Sub2API');
      else leftAcc.push(acc);
    }
    return {ours, rest: !ours.length ? file : leftAcc.length ? other({...value, accounts: leftAcc}) : null};
  }
  // 4. Any2API admin.json（提取 kiroAccounts / cursorConfig）
  if (isObject(value) && isObject(value.providers) && (Array.isArray(value.providers.kiroAccounts) || isObject(value.providers.cursorConfig))) {
    const leftProviders = {...value.providers};
    if (Array.isArray(leftProviders.kiroAccounts)) {
      for (const acc of leftProviders.kiroAccounts) take(acc, 'kiro', 'Any2API');
      delete leftProviders.kiroAccounts;
    }
    if (isObject(leftProviders.cursorConfig) && str(leftProviders.cursorConfig.cookie)) {
      const parsed = parseTokenLine(leftProviders.cursorConfig.cookie);
      if (parsed?.platform === 'cursor') take(parsed.data, 'cursor', 'Any2API');
      delete leftProviders.cursorConfig;
    }
    const hasLeft = Object.keys(leftProviders).length > 0;
    return {ours, rest: !ours.length ? file : hasLeft ? other({...value, providers: leftProviders}) : null};
  }
  // 5. 普通数组 / 包装对象（accounts / records / items / files / data）
  const wrapped = isObject(value) ? (value.accounts ?? value.records ?? value.items ?? value.files ?? (Array.isArray(value.data) ? value.data : undefined)) : undefined;
  const list = Array.isArray(value) ? value : Array.isArray(wrapped) ? wrapped : [value];
  const left = [];
  for (const item of list) {
    const platform = classify(item);
    if (platform) take(item, platform, isObject(item) && (item.authRegion || item.apiRegion) ? 'kiro.rs' : isObject(item) && item['cursorAuth/accessToken'] ? 'Cursor IDE' : 'CPA');
    else left.push(item);
  }
  return {ours, rest: !ours.length ? file : left.length ? other(left) : null};
}

// CodeBuddy 的记录交给插件自己写账号文件。
function transferRecord(platform, item) {
  const raw = isObject(item.auth_raw) ? item.auth_raw : (isObject(item.auth) || isObject(item.account) ? item : undefined);
  const auth = isObject(item.auth) ? item.auth : isObject(raw?.auth) ? raw.auth : {};
  const access = str(item.access_token) ?? str(item.accessToken) ?? str(auth.accessToken);
  if (!access) return {error: '文件里没有登录信息。'};
  const uid = str(item.uid) ?? str(item.account?.uid) ?? str(raw?.account?.uid) ?? str(raw?.uid);
  if (!uid) return {error: '缺少用户编号（uid），请在桌面控制台里重新导出。'};
  const domain = domainOf(item) ?? (platform === 'codebuddy-ai' ? 'www.codebuddy.ai' : 'copilot.tencent.com');
  if (!(platform === 'codebuddy-ai' ? AI : CN).includes(domain)) return {error: '文件里的接口地址不是官方的，没有收。'};
  return {record: tidy({
    access_token: access, refresh_token: str(item.refresh_token) ?? str(item.refreshToken) ?? str(auth.refreshToken),
    uid, nickname: str(item.nickname) ?? str(item.display_name) ?? str(item.account?.nickname), email: str(item.email), domain,
    expiresAt: millis(item.expiresAt ?? item.expires_at ?? auth.expiresAt), refreshExpiresAt: millis(item.refreshExpiresAt ?? item.refresh_expires_at), auth_raw: raw,
  })};
}

// Kiro：兼容 kiro-auth-token.json、kiro.rs（authRegion/apiRegion）、kiro-go、桌面迁移包、Sub2API、Any2API。
function kiroFile(item) {
  const raw = isObject(item.kiro_auth_token_raw) ? item.kiro_auth_token_raw : {};
  const pick = (...keys) => { for (const key of keys) { const found = str(item[key]) ?? str(raw[key]); if (found) return found; } return undefined; };
  const accessToken = pick('accessToken', 'access_token'), refreshToken = pick('refreshToken', 'refresh_token');
  if (!accessToken && !refreshToken) return {error: '文件里没有登录信息。'};
  const clientId = pick('clientId', 'client_id'), clientSecret = pick('clientSecret', 'client_secret');
  const region = pick('apiRegion', 'region'), idcRegion = pick('idcRegion', 'idc_region', 'authRegion');
  for (const value of [region, idcRegion]) if (value && !/^[a-z]{2}(-[a-z]+)+-\d$/.test(value)) return {error: '文件里的区域不对，没有收。'};
  const rawMethod = pick('authMethod', 'auth_method');
  const method = rawMethod ? (/^idc$/i.test(rawMethod) ? 'IdC' : rawMethod) : (clientId ? 'builder-id' : 'social');
  const at = millis(item.expiresAt ?? item.expires_at ?? raw.expiresAt);
  return {data: tidy({type: 'kiro', accessToken, refreshToken, clientId, clientSecret, authMethod: method, region, idcRegion, profileArn: pick('profileArn', 'profile_arn'), expiresAt: new Date(at ?? 0).toISOString(), email: pick('email') ?? (str(item.name)?.includes('@') ? str(item.name) : undefined)})};
}

// Cursor：兼容 CPA 插件、camelCase、Cursor IDE state.vscdb 导出、Sub2API。
function cursorFile(item) {
  if (foreign('cursor', item)) return {error: '文件里的接口地址不是官方的，没有收。'};
  const access = str(item.access_token) ?? str(item.accessToken) ?? str(item['cursorAuth/accessToken']);
  const refresh = str(item.refresh_token) ?? str(item.refreshToken) ?? str(item['cursorAuth/refreshToken']);
  if (!access || !refresh) return {error: access ? '文件里没有登录信息（Cursor 插件需要同时有 access_token 和 refresh_token）。' : '文件里没有登录信息。'};
  let claims = {}; try { claims = JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString('utf8')) ?? {}; } catch {}
  const account = (typeof claims.sub === 'number' ? String(claims.sub) : str(claims.sub)) ?? str(item.account_id) ?? str(item.accountId);
  if (!account) return {error: '令牌里没有账号编号，请重新登录。'};
  return {file: `cursor-${crypto.createHash('sha256').update(account.trim()).digest('hex').slice(0, 16)}.json`,
    data: tidy({type: 'cursor', access_token: access, refresh_token: refresh, account_id: account, email: str(item.email) ?? str(item['cursorAuth/cachedEmail']), expires_at: new Date(millis(claims.exp ?? item.expires_at ?? item.expiresAt) ?? 0).toISOString()})};
}
const FILES = {kiro: kiroFile, cursor: cursorFile};

export function createRelayPlatforms({main, core, db, gateway, now = Date.now}) {
  const known = new Map();
  const download = name => core('GET', `auth-files/download?name=${encodeURIComponent(name)}`);
  async function about(row) {
    if (!known.has(row.name)) {
      const file = await download(row.name).catch(() => null);
      if (!file) return {platform: 'codebuddy'};
      known.set(row.name, {platform: file.site === 'workbuddy-ai' ? 'codebuddy-ai' : 'codebuddy', uid: str(file.uid), enterprise: str(file.enterprise_id), name: str(file.display_name)});
    }
    return known.get(row.name);
  }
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
  const extraIds = new Set(IDS);
  const route = name => (platform, ...rest) => (extraIds.has(platform) ? mine : main)[name](platform, ...rest);
  const none = () => { throw new HttpError(501, 'NOT_SUPPORTED', '这个平台不支持这个操作。'); };
  const rows = async () => (await view('GET', 'auth-files')).files;
  const typeOf = row => String(row.provider || row.type || '').toLowerCase();

  async function all() {
    const [first, second] = await Promise.all([main.all(), mine.all()]);
    const zero = {ready: 0, cooling: 0, expired: 0, off: 0, total: 0, windows: []};
    const firstIds = new Set(first.platforms.map(row => row.id));
    let extra;
    if (second.message) {
      extra = EXTRA.map(({id, name}) => ({id, name, kind: 'account', flow: null, can: {toggle: false, refresh: false, remove: false, edit: false, models: false}, message: second.message, ...zero}));
    } else {
      extra = second.platforms
        .filter(row => row.kind === 'account' && (IDS.has(row.id) || (row.plugin && !firstIds.has(row.id))))
        .map(row => {
          extraIds.add(row.id);
          const meta = EXTRA.find(item => item.id === row.id);
          const canCheckin = row.id === 'codebuddy' || row.id === 'codebuddy-ai';
          return {...row, ...(meta?.selfUse ? {selfUse: true} : {}), can: {...row.can, aliases: false, ...(canCheckin ? {checkin: true} : {})}};
        });
    }
    const at = first.platforms.findIndex(row => row.kind === 'custom'), end = at < 0 ? first.platforms.length : at;
    return {...first, platforms: [...first.platforms.slice(0, end), ...extra, ...first.platforms.slice(end)]};
  }

  // CodeBuddy / WorkBuddy 插件支持每日签到
  async function checkin(platform, ids) {
    if (platform !== 'codebuddy' && platform !== 'codebuddy-ai') return main.checkin(platform, ids);
    if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw bad('没有选中账号。');
    const byId = new Map((await rows()).filter(row => typeOf(row) === platform).map(row => [idOf(row), row]));
    const done = [], failed = [];
    for (const id of [...new Set(ids)]) {
      const row = byId.get(id);
      if (!row) { failed.push({id, message: '没有这个账号。'}); continue; }
      try {
        const reply = await core('POST', 'plugins/cpa-workbuddy/checkin', {auth_index: row.auth_index}, {timeout: 30_000});
        const res = reply?.results?.[0];
        if (res && res.outcome === 'failed') failed.push({id, message: res.message || '签到失败。'});
        else done.push(id);
      } catch (error) {
        failed.push({id, message: error instanceof HttpError ? error.message : '签到失败。'});
      }
    }
    return {done, failed};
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
      const owner = str(item.email) ?? str(item['cursorAuth/cachedEmail']) ?? str(item.nickname) ?? str(item.display_name);
      entry.shown = owner ? maskName(owner) : '令牌账号';
      if (entry.error) { entry.state = 'bad'; continue; }
      let key, old;
      if (fixed) {
        key = fixed; entry.name = fixed;
        old = have.find(found => found.row.name === fixed)?.row.name;
      } else if (entry.platform === 'kiro') {
        key = `kiro:${entry.data.refreshToken ?? entry.data.accessToken}`;
        old = kiroTokens.get(entry.data.refreshToken);
        entry.name = old ?? `kiro-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}.json`;
        old ??= have.find(found => found.row.name === entry.name)?.row.name;
      } else {
        const enterprise = str(item.auth_raw?.account?.enterpriseId) ?? str(item.account?.enterpriseId) ?? str(item.enterprise_id);
        key = `${entry.platform}:${entry.record.uid}:${enterprise ?? ''}`;
        old = have.find(found => found.platform === entry.platform && found.info.uid === entry.record.uid && (found.info.enterprise ?? '') === (enterprise ?? ''))?.row.name;
      }
      entry.state = old || seen.has(key) ? 'exists' : 'new';
      entry.repeated = seen.has(key);
      seen.add(key);
    }
    return {ours, rest};
  }
  const nameIn = platform => EXTRA.find(item => item.id === platform)?.name ?? platform;

  async function previewImport(list) {
    const {ours, rest} = await plan(list);
    const other = rest.length ? (await main.previewImport(rest)).items : [];
    return {items: [...other, ...ours.map(entry => ({platform: entry.platform, platformName: nameIn(entry.platform), format: entry.format ?? '', name: entry.shown, file: entry.file, state: entry.state, message: entry.error ?? (entry.repeated ? '文件里重复了。' : '')}))]};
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

  async function collectOurs(platform, ids) {
    const chosen = (await rows()).filter(row => (platform ? typeOf(row) === platform : extraIds.has(typeOf(row))) && (!ids || ids.includes(idOf(row))));
    const entries = []; let failed = 0;
    for (const id of ['codebuddy', 'codebuddy-ai']) {
      const some = chosen.filter(row => typeOf(row) === id);
      if (!some.length) continue;
      const reply = await core('POST', `${PANEL}/export`, {auth_indexes: some.map(row => row.auth_index)}, {timeout: 60_000});
      for (const record of reply.accounts ?? []) entries.push({type: id, raw: record, portable: record});
      failed += some.length - (reply.accounts ?? []).length;
    }
    for (const row of chosen.filter(item => !['codebuddy', 'codebuddy-ai'].includes(typeOf(item)))) {
      try {
        const {proxy_url: _, ...data} = await download(row.name);
        const type = typeOf(row);
        const record = {...data, type};
        entries.push({type, raw: record, portable: record});
      } catch { failed++; }
    }
    return {entries, failed};
  }

  async function collectExport(body = {}) {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    if (platform && !extraIds.has(platform)) return main.collectExport(body);
    const ids = body.ids;
    if (ids !== undefined && (!platform || !Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== 'string'))) throw bad('没有选中账号。');
    let base = null;
    if (!platform) base = await main.collectExport(body).catch(error => { if (error.code === 'NOT_FOUND') return null; throw error; });
    const ours = await collectOurs(platform, ids).catch(error => { if (base && ['CORE_DOWN', 'CORE_OFF'].includes(error.code)) return {entries: [], failed: 0}; throw error; });
    const entries = [...(base?.entries ?? []), ...ours.entries];
    if (!entries.length) throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。');
    return {entries, failed: (base?.failed ?? 0) + ours.failed};
  }

  async function exportAccounts(body = {}) {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    const format = body.format ?? 'portable';
    exportFormat(format);
    if (platform && !extraIds.has(platform)) return main.exportAccounts(body);
    const collected = await collectExport(body);
    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
    return packageExport({entries: collected.entries, format, platform, stamp, now, failed: collected.failed, toDesktop: TO_BUNDLE_KEY});
  }

  const picked = id => (extraIds.has(id) ? mine : main);
  return {
    ...main, all, previewImport, importFiles, collectExport, exportAccounts, checkin,
    accounts: route('accounts'), edit: route('edit'), refresh: route('refresh'), remove: route('remove'), models: route('models'),
    login: route('login'), loginState: route('loginState'), loginBack: route('loginBack'), loginCancel: route('loginCancel'), nameOf: route('nameOf'),
    aliases: platform => (extraIds.has(platform) ? none() : main.aliases(platform)),
    setAliases: (platform, list) => (extraIds.has(platform) ? none() : main.setAliases(platform, list)),
    async setSettings(body) { const next = await main.setSettings(body); await mine.setSettings(body).catch(() => {}); return next; },
    pluginStore: options => (options?.target === 'extra' ? mine.pluginStore(options) : main.pluginStore(options)),
    installPlugin: options => (options?.target === 'extra' ? mine.installPlugin(options) : main.installPlugin(options)),
    removePlugin: (id, target) => (target === 'extra' ? mine.removePlugin(id) : main.removePlugin(id)),
    selfUse: platform => Boolean(EXTRA.find(item => item.id === platform)?.selfUse),
    gatewayKey: platform => picked(platform).gatewayKey(),
    gateway: platform => (extraIds.has(platform) ? gateway : undefined),
  };
}

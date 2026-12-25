// WorkBuddy 号池的导入导出：认桌面 C.le.控制台、WorkBuddy 客户端、Sub2API、CSV、JSONL、号池自己的账号文件和单独的令牌；支持多种社区导出格式。
// 文件里全是登录信息：只在内存里过一遍，不落盘、不进日志、不进报错；返回给页面的只有打码的名字和结果。
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';
import {BUNDLE, WB_FORMAT, exportFormat, tryParseTable, packageExport} from './transfer-formats.mjs';

const ID = 'workbuddy', NAME = 'WorkBuddy', MAX_FILES = 300, MAX_ACCOUNTS = 500;
// 只认官方域名。国内版和国际版看它。
const DOMAINS = {cn: ['copilot.tencent.com', 'www.codebuddy.cn', 'codebuddy.cn', 'www.workbuddy.cn', 'workbuddy.cn'], intl: ['www.workbuddy.ai', 'workbuddy.ai', 'www.codebuddy.ai', 'codebuddy.ai']};

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const str = value => (typeof value === 'string' ? value.trim() : '');
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };
const content = file => String(file?.content ?? '').replace(/^\uFEFF/, '').trim();
const claims = token => parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) ?? {};
const normDomain = value => {
  const raw = str(value);
  if (!raw) return '';
  try { return new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase(); } catch { return raw.toLowerCase(); }
};

function record(item) {
  if (!isObject(item)) return {error: '认不出这条记录。'};
  if (item.type && !['workbuddy', 'codebuddy', 'codebuddy-ai'].includes(String(item.type).toLowerCase())) return {error: '这不是 WorkBuddy 账号。'};
  const raw = isObject(item.auth_raw) ? item.auth_raw : {};
  const auth = isObject(item.auth) ? item.auth : isObject(raw.auth) ? raw.auth : {};
  const profile = isObject(item.account) ? item.account : isObject(raw.account) ? raw.account : {};
  let token = str(item.access_token) || str(item.accessToken) || str(item.token) || str(auth.accessToken), prefix = '';
  if (token.includes('+') && /^[\w-]+\+ey/.test(token)) [prefix, token] = [token.slice(0, token.indexOf('+')), token.slice(token.indexOf('+') + 1)]; // 客户端里存成 uid+令牌
  if (!token) return {error: '文件里没有登录信息。'};
  const refresh = str(item.refresh_token) || str(item.refreshToken) || str(auth.refreshToken);
  // 令牌会放进请求头：带空格换行的一律不收
  if (![token, refresh].every(value => !value || /^[\w.~+/=-]{16,8192}$/.test(value))) return {error: '令牌格式不对。'};
  const domain = normDomain(str(item.domain) || str(auth.domain) || str(auth.baseUrl) || str(raw.domain) || str(raw.baseUrl));
  const realm = Object.keys(DOMAINS).find(key => DOMAINS[key].includes(domain));
  if (domain && !realm) return {error: '文件里的接口地址不是官方的，没有收。'};
  const uid = str(item.uid) || str(profile.uid) || prefix || str(claims(token).sub);
  if (!/^[\w.@-]{1,128}$/.test(uid)) return {error: '认不出是哪个账号（缺少 uid）。'};
  const nickname = (str(item.nickname) || str(profile.nickname) || str(item.display_name) || str(item.email)).slice(0, 80);
  const expiresAt = Number(item.expiresAt ?? item.expires_at ?? auth.expiresAt) || undefined;
  return {uid, nickname, owner: str(item.email) || nickname,
    data: {uid, nickname, accessToken: token, refreshToken: refresh, domain, expiresAt, enterpriseId: str(item.enterpriseId) || str(item.enterprise_id) || str(profile.enterpriseId),
      realm: realm ?? (['cn', 'intl'].includes(item.realm) ? item.realm : undefined)}};
}

const bundled = value => {
  const section = value.platforms?.[ID];
  return [(isObject(section) && 'exported_data' in section ? section.exported_data : section) ?? []].flat();
};

// 在 WorkBuddy 页面里导入：什么都按 WorkBuddy 认（含 Sub2API、CSV、JSONL）。
function everything(value) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return [value];
  if (value.schema === BUNDLE) return isObject(value.platforms) ? bundled(value) : [];
  if (value.type === 'sub2api-data' || value.type === 'sub2api-bundle' || (Array.isArray(value.accounts) && Array.isArray(value.proxies))) {
    return (Array.isArray(value.accounts) ? value.accounts : []).map(item => (isObject(item?.credentials) ? {...item.credentials, email: item.credentials.email ?? item.name} : item));
  }
  const list = value.format === WB_FORMAT ? value.accounts : !value.auth && !value.access_token && !value.accessToken ? value.accounts ?? value.items ?? value.records ?? value.data : undefined;
  return Array.isArray(list) ? list : [value];
}

function itemsOf(file) {
  const text = content(file), value = parse(text);
  if (value !== undefined) return everything(value);
  const table = tryParseTable(text);
  if (table) return table.items;
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length > 1 && lines.every(line => line.startsWith('{'))) return lines.flatMap(line => { const parsed = parse(line); return parsed !== undefined ? everything(parsed) : [null]; });
  if (/^[[{]/.test(text)) return [null];
  return lines.map(line => (line.includes('----') ? null : {access_token: line}));
}

// 在总的导入框里：只挑走明说是 WorkBuddy 的（迁移包的 workbuddy 分区、WorkBuddy 备份、Sub2API 的 workbuddy 条目），其余原样交给别的平台。
function split(file) {
  const text = content(file), value = parse(text);
  if (isObject(value) && value.format === WB_FORMAT) return {mine: [value.accounts ?? []].flat(), rest: null};
  if (isObject(value) && (value.type === 'sub2api-data' || value.type === 'sub2api-bundle') && Array.isArray(value.accounts)) {
    const mine = [], others = [];
    for (const item of value.accounts) {
      if (String(item?.platform ?? '').toLowerCase() === ID && isObject(item?.credentials)) mine.push({...item.credentials, email: item.credentials.email ?? item.name});
      else others.push(item);
    }
    if (mine.length) return {mine, rest: others.length ? {...file, content: JSON.stringify({...value, accounts: others})} : null};
  }
  if (!isObject(value) || value.schema !== BUNDLE || !isObject(value.platforms) || !(ID in value.platforms)) return {mine: [], rest: file};
  const {[ID]: _, ...others} = value.platforms;
  const more = Object.values(others).some(section => [section?.exported_data ?? section ?? []].flat().length);
  return {mine: bundled(value), rest: more ? {...file, content: JSON.stringify({...value, platforms: others})} : null};
}

export function withWorkbuddy(platforms, pool, {now = Date.now} = {}) {
  function sort(files, platform) {
    if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw bad(`一次导入 1 到 ${MAX_FILES} 个账号文件。`);
    const mine = [], rest = [];
    for (const file of files) {
      const shown = str(file?.name).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80) || '未命名';
      const part = platform === ID ? {mine: itemsOf(file), rest: null} : split(file);
      for (const item of part.mine) mine.push({...record(item), file: shown});
      if (part.rest) rest.push(part.rest);
      if (mine.length > MAX_ACCOUNTS) throw bad(`一次最多导入 ${MAX_ACCOUNTS} 个账号。`);
    }
    if (platform === ID && !mine.length) throw bad('文件里没有 WorkBuddy 账号。');
    return {mine, rest};
  }
  async function plan(mine) {
    const have = new Set((await pool.list()).map(row => row.id)), seen = new Set();
    for (const entry of mine) {
      if (entry.error) { entry.state = 'bad'; continue; }
      entry.repeated = seen.has(entry.uid);
      entry.state = have.has(entry.uid) || entry.repeated ? 'exists' : 'new';
      seen.add(entry.uid);
    }
    return mine;
  }
  const shown = entry => (entry.owner ? maskName(entry.owner) : entry.error ? maskName(entry.file) : '令牌账号');
  const about = entry => ({platform: ID, name: shown(entry)});

  async function previewImport(files, platform) {
    const {mine, rest} = sort(files, platform);
    const other = rest.length ? (await platforms.previewImport(rest)).items : [];
    const ours = mine.length ? (await plan(mine)).map(entry => ({...about(entry), platformName: NAME, format: 'WorkBuddy', file: entry.file, state: entry.state, message: entry.error ?? (entry.repeated ? '文件里重复了。' : '')})) : [];
    return {items: [...other, ...ours]};
  }

  async function importFiles(files, {overwrite = false, platform} = {}) {
    const {mine, rest} = sort(files, platform);
    const out = rest.length ? await platforms.importFiles(rest, {overwrite}) : {added: [], skipped: [], failed: []};
    if (!mine.length) return out;
    const write = [];
    for (const entry of await plan(mine)) {
      if (entry.error) out.failed.push({name: shown(entry), file: entry.file, message: entry.error});
      else if (entry.repeated || (entry.state === 'exists' && !overwrite)) out.skipped.push(about(entry));
      else write.push(entry);
    }
    if (!write.length) return out;
    try {
      const results = new Map((await pool.importRecords(write.map(entry => entry.data), overwrite)).map(row => [row.uid, row]));
      for (const entry of write) {
        const state = results.get(entry.uid)?.state;
        if (state === 'added' || state === 'updated') out.added.push({id: entry.uid, ...about(entry), ...(state === 'updated' ? {updated: true} : {})});
        else if (state === 'skipped') out.skipped.push(about(entry));
        else out.failed.push({name: shown(entry), file: entry.file, message: '号池没收下。'});
      }
    } catch (error) {
      for (const entry of write) out.failed.push({name: shown(entry), file: entry.file, message: error instanceof HttpError ? error.message : '没有导入。'});
    }
    return out;
  }

  // 导出成桌面控制台认的 WorkBuddy 备份
  const portable = row => ({id: row.uid, uid: row.uid, nickname: row.nickname || null, email: str(row.nickname).includes('@') ? row.nickname : '', enterprise_id: row.enterpriseId || null,
    access_token: row.accessToken, refresh_token: row.refreshToken || null, domain: row.domain || null, expires_at: row.expiresAt || null, realm: row.realm, token_type: 'Bearer'});

  async function collectExport(body = {}) {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    if (platform && platform !== ID) return platforms.collectExport ? platforms.collectExport(body) : null;
    const {ids} = body;
    if (ids !== undefined && (!platform || !Array.isArray(ids) || !ids.length || ids.length > MAX_ACCOUNTS || ids.some(id => typeof id !== 'string'))) throw bad('没有选中账号。');
    if (platform) {
      const rows = (await pool.exportRecords(ids)).map(portable);
      if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。');
      return {entries: rows.map(row => ({type: ID, raw: row, portable: row})), failed: ids ? ids.length - rows.length : 0};
    }
    const base = platforms.collectExport ? await platforms.collectExport(body).catch(error => { if (error.code === 'NOT_FOUND') return null; throw error; }) : null;
    const rows = await pool.exportRecords().then(list => list.map(portable)).catch(error => { if (base) return []; throw error; });
    if (!rows.length) { if (base) return base; throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。'); }
    return {entries: [...(base?.entries ?? []), ...rows.map(row => ({type: ID, raw: row, portable: row}))], failed: base?.failed ?? 0};
  }

  async function exportAccounts(body = {}) {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    const format = body.format ?? 'portable';
    exportFormat(format);
    if (platform && platform !== ID) return platforms.exportAccounts(body);
    const {ids} = body;
    if (ids !== undefined && (!platform || !Array.isArray(ids) || !ids.length || ids.length > MAX_ACCOUNTS || ids.some(id => typeof id !== 'string'))) throw bad('没有选中账号。');
    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
    if (platform) {
      const rows = (await pool.exportRecords(ids)).map(portable);
      if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。');
      return packageExport({entries: rows.map(row => ({type: ID, raw: row, portable: row})), format, platform: ID, stamp, now, failed: ids ? ids.length - rows.length : 0});
    }
    // 如果底层支持 collectExport（标准链路），所有格式统一打包；否则保留 portable 合并兼容（单元测试用桩）
    if (platforms.collectExport) {
      const collected = await collectExport(body);
      return packageExport({entries: collected.entries, format, stamp, now, failed: collected.failed, toDesktop: {claude: 'claude_manager', copilot: 'github-copilot', codebuddy: 'codebuddy_cn', 'codebuddy-ai': 'codebuddy'}});
    }
    const base = await platforms.exportAccounts(body).catch(error => { if (error.code === 'NOT_FOUND') return null; throw error; });
    const accounts = await pool.exportRecords().then(rows => rows.map(portable)).catch(error => { if (base) return []; throw error; });
    if (!accounts.length) { if (base) return base; throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。'); }
    if (format !== 'portable') return packageExport({entries: accounts.map(row => ({type: ID, raw: row, portable: row})), format, stamp, now, failed: base?.failed ?? 0});
    const data = base?.data ?? {schema: BUNDLE, version: 1, exported_at: new Date(now()).toISOString(), summary: {platform_count: 0, account_count: 0}, platforms: {}};
    const kept = data.platforms[ID]?.exported_data ?? [];
    data.platforms[ID] = {account_count: kept.length + accounts.length, exported_data: [...kept, ...accounts]};
    const count = (base?.count ?? 0) + accounts.length;
    data.summary = {platform_count: Object.keys(data.platforms).length, account_count: count};
    return {name: base?.name ?? `pinkie-accounts-${stamp}.json`, format, mime: 'application/json', count, failed: base?.failed ?? 0, data};
  }

  return {...platforms, previewImport, importFiles, collectExport, exportAccounts};
}

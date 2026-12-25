// Google Flow 号池的导入导出包装器（模式与 workbuddy-transfer.mjs 一致）：
// 支持 flow2api tokens.json、浏览器 Cookie（Header/JSON/Netscape）、桌面迁移包 flow 分区、CSV、JSONL 与纯 ST/AT 令牌行；
// 导出支持全部 7 种社区格式（portable / flow2api 兼容 / jsonl / csv / tokens 等），凭据只在内存中过一遍，不进日志。
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';
import {BUNDLE, exportFormat, tryParseTable, packageExport} from './transfer-formats.mjs';
import {extractFlowSessionToken, parseFlowCredentialInput} from './flow.mjs';

const ID = 'flow', NAME = 'Google Flow', MAX_FILES = 300, MAX_ACCOUNTS = 500;
const isObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v.trim() : '');
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };
const content = file => String(file?.content ?? '').replace(/^\uFEFF/, '').trim();

function isFlowLikeObject(obj) {
  if (!isObject(obj)) return false;
  const type = String(obj.type ?? obj.platform ?? '').toLowerCase();
  if (type === 'flow' || type === 'google-flow' || type === 'flow2api') return true;
  if (type) return false;
  if (typeof obj.google_cookies === 'string' && obj.google_cookies.trim().length >= 16) return true;
  if (typeof obj.st === 'string' && obj.st.trim().length >= 16) return true;
  if (typeof obj.session_token === 'string' && (obj.project_id || obj.credits !== undefined || obj.userPaygateTier || obj.tier)) return true;
  if (typeof obj.cookie === 'string' && /__secure-next-auth\.session-token/i.test(obj.cookie)) return true;
  return false;
}

function toRecord(item) {
  if (typeof item === 'string') {
    try {
      const cred = parseFlowCredentialInput(item);
      return {owner: cred.email || '', uid: cred.email || (cred.googleCookies || cred.st || cred.at).slice(0, 16), data: cred};
    } catch (e) { return {error: e instanceof HttpError ? e.message : '认不出这条 Flow 凭据。'}; }
  }
  if (!isObject(item)) return {error: '认不出这条记录。'};
  if (item.type && !['flow', 'google-flow', 'flow2api'].includes(String(item.type).toLowerCase())) return {error: '这不是 Google Flow 账号。'};
  try {
    const cred = parseFlowCredentialInput(JSON.stringify(item));
    return {owner: cred.email || str(item.remark) || str(item.name), uid: cred.email || (cred.googleCookies || cred.st || cred.at).slice(0, 16), data: cred};
  } catch (e) {
    return {error: e instanceof HttpError ? e.message : '缺少 Google Flow Cookie / Session Token 或 Access Token。'};
  }
}

function itemsOf(file) {
  const text = content(file), value = parse(text);
  if (value !== undefined) {
    if (Array.isArray(value)) {
      // 如果是浏览器导出的单个账号 Cookie 数组（含 name/value），整体视为 1 个账号
      if (value.length && value.every(c => isObject(c) && 'name' in c && 'value' in c)) return [text];
      return value;
    }
    if (!isObject(value)) return [value];
    if (value.schema === BUNDLE && isObject(value.platforms)) {
      const sec = value.platforms[ID];
      return [(isObject(sec) && 'exported_data' in sec ? sec.exported_data : sec) ?? []].flat();
    }
    const list = value.tokens ?? value.accounts ?? value.items ?? value.records ?? (Array.isArray(value.data) ? value.data : undefined);
    return Array.isArray(list) ? list : [value];
  }
  if (text.includes('\t') && text.split(/\r?\n/).some(l => l.split('\t').length >= 7 && /google/i.test(l))) return [text];
  const table = tryParseTable(text);
  if (table) return table.items;
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length > 1 && lines.every(l => l.startsWith('{'))) return lines.map(l => parse(l) ?? l);
  if (extractFlowSessionToken(text) && text.includes(';') && !text.includes('\n')) return [text];
  return lines;
}

// 在总导入框里：只挑走明确属于 Google Flow 的记录，其余原样交给下游平台
function split(file) {
  const text = content(file), value = parse(text);
  if (isObject(value) && value.schema === BUNDLE && isObject(value.platforms) && (ID in value.platforms)) {
    const {[ID]: sec, ...others} = value.platforms;
    const mine = [(isObject(sec) && 'exported_data' in sec ? sec.exported_data : sec) ?? []].flat();
    const more = Object.values(others).some(s => [s?.exported_data ?? s ?? []].flat().length);
    return {mine, rest: more ? {...file, content: JSON.stringify({...value, platforms: others})} : null};
  }
  if (isObject(value) && Array.isArray(value.tokens) && value.tokens.some(isFlowLikeObject)) {
    const mine = value.tokens.filter(isFlowLikeObject), left = value.tokens.filter(x => !isFlowLikeObject(x));
    return {mine, rest: left.length ? {...file, content: JSON.stringify({...value, tokens: left})} : null};
  }
  if (Array.isArray(value)) {
    if (value.length && value.every(c => isObject(c) && 'name' in c && 'value' in c)) {
      const hasFlowCookie = value.some(c => /__secure-next-auth\.session-token|__secure-1psid|sapisid/i.test(String(c.name ?? '')) && /labs\.google|flow\.google/i.test(String(c.domain ?? '')));
      return hasFlowCookie ? {mine: [text], rest: null} : {mine: [], rest: file};
    }
    const mine = value.filter(isFlowLikeObject), left = value.filter(x => !isFlowLikeObject(x));
    if (mine.length) return {mine, rest: left.length ? {...file, content: JSON.stringify(left)} : null};
  }
  if (isObject(value) && isFlowLikeObject(value)) return {mine: [value], rest: null};
  if (/__secure-next-auth\.session-token=/i.test(text) && /labs\.google|flow\.google/i.test(`${file?.name ?? ''} ${text}`)) {
    return {mine: [text], rest: null};
  }
  return {mine: [], rest: file};
}

export function withFlow(platforms, pool, {now = Date.now} = {}) {
  function sort(files, platform) {
    if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw bad(`一次导入 1 到 ${MAX_FILES} 个账号文件。`);
    const mine = [], rest = [];
    for (const file of files) {
      const shown = str(file?.name).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80) || '未命名';
      const part = platform === ID ? {mine: itemsOf(file), rest: null} : split(file);
      for (const item of part.mine) mine.push({...toRecord(item), file: shown});
      if (part.rest) rest.push(part.rest);
      if (mine.length > MAX_ACCOUNTS) throw bad(`一次最多导入 ${MAX_ACCOUNTS} 个账号。`);
    }
    if (platform === ID && !mine.length) throw bad('文件里没有 Google Flow 账号。');
    return {mine, rest};
  }
  async function plan(mine) {
    const have = new Set((await pool.list()).map(r => r.id)), seen = new Set();
    for (const entry of mine) {
      if (entry.error) { entry.state = 'bad'; continue; }
      entry.repeated = seen.has(entry.uid);
      entry.state = have.has(entry.uid) || entry.repeated ? 'exists' : 'new';
      seen.add(entry.uid);
    }
    return mine;
  }
  const shown = entry => (entry.owner ? maskName(entry.owner) : entry.error ? maskName(entry.file) : 'Flow 账号');
  const about = entry => ({platform: ID, name: shown(entry)});

  async function previewImport(files, platform) {
    const {mine, rest} = sort(files, platform);
    const other = rest.length ? (await platforms.previewImport(rest, platform === ID ? undefined : platform)).items : [];
    const ours = mine.length ? (await plan(mine)).map(entry => ({...about(entry), platformName: NAME, format: 'Google Flow', file: entry.file, state: entry.state, message: entry.error ?? (entry.repeated ? '文件里重复了。' : '')})) : [];
    return {items: [...other, ...ours]};
  }

  async function importFiles(files, {overwrite = false, platform} = {}) {
    const {mine, rest} = sort(files, platform);
    const out = rest.length ? await platforms.importFiles(rest, {overwrite, platform: platform === ID ? undefined : platform}) : {added: [], skipped: [], failed: []};
    if (!mine.length) return out;
    const write = [];
    for (const entry of await plan(mine)) {
      if (entry.error) out.failed.push({name: shown(entry), file: entry.file, message: entry.error});
      else if (entry.repeated || (entry.state === 'exists' && !overwrite)) out.skipped.push(about(entry));
      else write.push(entry);
    }
    if (!write.length) return out;
    const results = await pool.importRecords(write.map(e => ({...e.data, uid: e.uid})), overwrite);
    for (let i = 0; i < write.length; i++) {
      const entry = write[i], r = results[i];
      if (r?.state === 'added' || r?.state === 'updated') out.added.push({id: r.id, platform: ID, name: maskName(r.name || shown(entry)), ...(r.state === 'updated' ? {updated: true} : {})});
      else if (r?.state === 'skipped') out.skipped.push(about(entry));
      else out.failed.push({name: shown(entry), file: entry.file, message: r?.message || '导入失败。'});
    }
    return out;
  }

  async function collectExport(body = {}) {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    if (platform && platform !== ID) return platforms.collectExport ? platforms.collectExport(body) : null;
    const {ids} = body;
    if (ids !== undefined && (!platform || !Array.isArray(ids) || !ids.length || ids.length > MAX_ACCOUNTS || ids.some(id => typeof id !== 'string'))) throw bad('没有选中账号。');
    if (platform) {
      const rows = await pool.exportRecords(ids);
      if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。');
      return {entries: rows.map(row => ({type: ID, raw: row, portable: row})), failed: ids ? ids.length - rows.length : 0};
    }
    const base = platforms.collectExport ? await platforms.collectExport(body).catch(error => { if (error.code === 'NOT_FOUND') return null; throw error; }) : null;
    const rows = await pool.exportRecords().catch(() => []);
    if (!rows.length) { if (base) return base; throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。'); }
    return {entries: [...(base?.entries ?? []), ...rows.map(row => ({type: ID, raw: row, portable: row}))], failed: base?.failed ?? 0};
  }

  async function exportAccounts(body = {}) {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    const format = body.format ?? 'portable';
    exportFormat(format);
    if (platform && platform !== ID) return platforms.exportAccounts(body);
    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
    const collected = await collectExport(body);
    return packageExport({
      entries: collected.entries, format, platform: platform ? ID : undefined, stamp, now, failed: collected.failed,
      toDesktop: {claude: 'claude_manager', copilot: 'github-copilot', codebuddy: 'codebuddy_cn', 'codebuddy-ai': 'codebuddy'},
    });
  }

  return {...platforms, previewImport, importFiles, collectExport, exportAccounts};
}

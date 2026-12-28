// 官方服务：用中转站账号登录，把专用密钥接成服务商「official」。
//
//   pinkie.official.status    登录状态、账号名、会员档位和这周用量
//   pinkie.official.redeem    用兑换码开通会员，并把新档位的模型接进来
//   pinkie.official.login     账号密码登录 → 取专用密钥 → 读模型列表 → 写进配置
//   pinkie.official.logout    从这台电脑移除（默认模型还指着它时换成别的）
//
// 密码只用来换密钥：不落盘、不写日志、不进错误信息。密钥和其他服务商一样只存在 models.providers.official.apiKey。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {OFFICIAL_ID} from './model-setup.mjs';
import {syncMemoryWithCloud} from './memory-cloud-sync.mjs';
import {appBrowserAvailable, requestAppBrowser} from './app-browser.mjs';
import {createPhoneService} from './phone-service.mjs';
import {registerLiveScreen} from './live-screen.mjs';
import {interruptDesk} from './desk.mjs';
import {interruptComputer, windowsDriver} from './computer-tool.mjs';
import {isWatchRun, registerPhoneWork} from './phone-work.mjs';
import {isInternalExecutionSession, resolveGatewayCliEntry} from './mode-constants.mjs';
import {runtimeDist} from './session-titles.mjs';

export const OFFICIAL_BASE = 'https://api.cle0726.cv';
const TOKEN_NAME = '碧琪';
const STATE_FILE = 'pinkie-official.json';
// 登录后默认与保底模型链（严格只含轻量级免费快模，手机和电脑日常共用，绝不自动切去重型/付费旗舰）
export const LIGHTWEIGHT_DEFAULT_MODELS = Object.freeze([
  'hy4-flash',
  'deepseek-v4-flash',
  'qwen3.7-flash',
  'gemini-3-flash-preview',
  'flash',
  '@cf/zai-org/glm-4.7-flash',
  'qwen3.8-flash',
  'deepseek-flash',
  'glm-5.3-flash',
  'minimax-m3.1-flash',
  'minimax-m3',
  'deepseek-v4.1-flash',
  'glm-4.5-flash',
  'auto-fast',
  'spark-x2.6',
  'openai',
]);
const LIGHTWEIGHT_FALLBACK_RE = /flash|mini|lite|nano|fast|spark|auto/i;
const HEAVY_DEFAULT_RE = /opus|sonnet|claude-|gpt-5\.|gpt-6|6\.[123]|qwen4-max|qwen3\.8-max|deepseek-v4-pro|glm-5\.[234]$|kimi-k3$|kimi-k3\.1|minimax-m4|gemini-4-|gemini-3\.8|gemini-helium|dot-|cue-|muse-|hark-|aws-smart|image|video|veo|flux/i;

export function pickLightweightDefaultChain(ids) {
  const list = Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id) : [];
  const available = new Set(list);
  const chain = LIGHTWEIGHT_DEFAULT_MODELS.filter(id => available.has(id));
  if (chain.length) return {primary: chain[0], fallbacks: chain.slice(1)};
  const light = list.filter(id => LIGHTWEIGHT_FALLBACK_RE.test(id) && !HEAVY_DEFAULT_RE.test(id));
  if (light.length) return {primary: light[0], fallbacks: light.slice(1)};
  return {primary: list[0] || '', fallbacks: []};
}
// 中转站记账单位：500000 = 1 美元 = 100 积分。
const QUOTA_PER_POINT = 5000;
// 中转站的 /v1/models 优先读服务端声明的 context_window / max_output_tokens / supported_reasoning_efforts，
// 缺失时用本地家族规则兜底；完全不认识的 ID 按 128K、默认支持视觉（看图）处理。
const HIGH_ONLY = {supportsReasoningEffort: true, supportedReasoningEfforts: ['high']};
const CLAUDE_EFFORTS = {supportsReasoningEffort: true, supportedReasoningEfforts: ['low', 'medium', 'high']};
const GEMINI_EFFORTS = {supportsReasoningEffort: true, supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh']};
const GPT_EFFORTS = {supportsReasoningEffort: true, supportedReasoningEfforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max']};
const GPT_THINK_EFFORTS = {supportsReasoningEffort: true, supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max']};
const MODEL_META = Object.freeze({
  'hy4-flash': {name: 'Hy4 Flash', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'hy4': {name: 'Hy4', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'deepseek-v4.1-flash': {name: 'DeepSeek V4.1 Flash', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 128_000, vision: true},
  'deepseek-v4-pro': {name: 'DeepSeek V4 Pro', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'deepseek-v4-flash': {name: 'DeepSeek V4 Flash', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'glm-5.2': {name: 'GLM 5.2', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 48_000, vision: true},
  'glm-5.3': {name: 'GLM 5.3', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 48_000, vision: true},
  'glm-5.4': {name: 'GLM 5.4', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'kimi-k2.6': {name: 'Kimi K2.6', compat: HIGH_ONLY, contextWindow: 256_000, maxTokens: 32_000, vision: true},
  'kimi-k3': {name: 'Kimi K3', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 32_000, vision: true},
  'gpt-5.6-luna': {name: 'GPT-5.6 Luna', compat: GPT_EFFORTS, contextWindow: 272_000, maxTokens: 128_000, vision: true},
  'gpt-5.6-terra': {name: 'GPT-5.6 Terra', compat: GPT_EFFORTS, contextWindow: 272_000, maxTokens: 128_000, vision: true},
  'gpt-6-luna': {name: 'GPT-6 Luna', compat: GPT_EFFORTS, contextWindow: 272_000, maxTokens: 128_000, vision: true},
  'gemini-web-neon': {name: 'Gemini Web Neon', compat: GEMINI_EFFORTS, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'gemini-web-helium': {name: 'Gemini Web Helium', compat: GEMINI_EFFORTS, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'gemini-web-hydrogen': {name: 'Gemini Web Hydrogen', compat: GEMINI_EFFORTS, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
  'gemini-web-argon': {name: 'Gemini Web Argon', compat: GEMINI_EFFORTS, contextWindow: 1_000_000, maxTokens: 64_000, vision: true},
});

function positiveWindow(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : 0;
}

function fallbackMetaForId(id) {
  if (MODEL_META[id]) return MODEL_META[id];
  const lower = String(id || '').toLowerCase();
  if (/(?:^|[-_/.])(?:image|imagine|banana|imagen|video|veo|dall-e|flux|lyria|audio|tts|embed|rerank)(?:[-_/.]|$)|^flow-gemini-flow-/i.test(lower)) return {};
  const leaf = lower.includes('/') ? lower.split('/').at(-1) : lower;
  if (/^gemini(?:[-_.]|$)/.test(leaf)) return {compat: GEMINI_EFFORTS, contextWindow: 1_000_000, maxTokens: 64_000, vision: true};
  if (/^claude-(?:opus|sonnet|haiku)-(?:5|4-[789])(?:[-_.]|$)/.test(leaf)) return {compat: CLAUDE_EFFORTS, contextWindow: 1_000_000, maxTokens: leaf.includes('opus') ? 128_000 : 64_000, vision: true};
  if (/^(?:dot-)?gpt-(?:6(?:\.\d+)?|5\.[56])(?:[-_.]|$)|^dot-agent$/.test(leaf)) {
    const contextWindow = /(?:6\.2-sol|6\.1-(?:sol|terra))(?:[-_.]|$)/.test(leaf) ? 500_000 : 272_000;
    return {compat: /astra|6\.1-sol/.test(leaf) ? GPT_THINK_EFFORTS : GPT_EFFORTS, contextWindow, maxTokens: 128_000, vision: true};
  }
  if (/^kimi-k2\.8(?:[-_.]|$)/.test(leaf)) return {compat: HIGH_ONLY, contextWindow: 512_000, maxTokens: 32_000, vision: true};
  if (/^(?:deepseek-(?:v4|flash)|glm-5\.[2-9]|hy4(?:[-_.]|$)|qwen(?:4|3\.[789]|3-coder-plus)|kimi-(?:k3|k2\.9)|minimax-(?:m4|m3\.1)|nemotron-?3-(?:nano|omni)|^pro$|^flash$)/.test(leaf)) {
    return {compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 64_000, vision: true};
  }
  if (/^minimax-m3(?:[-_.]|$)/.test(leaf)) return {compat: HIGH_ONLY, contextWindow: 512_000, maxTokens: 128_000, vision: true};
  if (/^codex/.test(leaf)) return {contextWindow: 272_000, maxTokens: 128_000, vision: true};
  if (/^gpt-5\.[34](?:[-_.]|$)/.test(leaf)) return {contextWindow: 272_000, maxTokens: 72_000, vision: true};
  if (/^(?:qwen3(?:\.[0-6])?|kimi-k2\.[567]|doubao|step-5|ling-3\.1|mimo-v2\.6|gemma-4|nemotron-3\.5|auto(?:[-_.]|$))/.test(leaf)) {
    return {contextWindow: 256_000, maxTokens: 32_000, vision: true};
  }
  if (/^(?:claude-|grok-|glm-4\.7|aws-|cue-|hark-|muse-|minimax-m2)/.test(leaf)) return {contextWindow: 200_000, maxTokens: 64_000, vision: true};
  return {};
}

function buildOfficialModelEntry(row) {
  const id = typeof row === 'string' ? row : row.id;
  const {name, vision, ...fallback} = fallbackMetaForId(id);
  const meta = {...fallback};
  if (row && typeof row === 'object') {
    const upstreamWin = Math.max(
      positiveWindow(row.context_window),
      positiveWindow(row.context_length),
      positiveWindow(row.contextWindow),
      positiveWindow(row.contextLength),
    );
    if (upstreamWin > 0) meta.contextWindow = upstreamWin;
    const upstreamMax = Math.max(positiveWindow(row.max_output_tokens), positiveWindow(row.max_tokens));
    if (upstreamMax > 0) meta.maxTokens = upstreamMax;
    if (Array.isArray(row.supported_reasoning_efforts) && row.supported_reasoning_efforts.length) {
      meta.compat = {...meta.compat, supportsReasoningEffort: true, supportedReasoningEfforts: row.supported_reasoning_efforts};
    }
  }
  return {id, name: name || id, vision: vision !== false, meta};
}

const fail = message => Object.assign(new Error(message), {plain: true});
export const toPoints = quota => Math.max(0, Math.floor((Number(quota) || 0) / QUOTA_PER_POINT));
const NETWORK = '连不上官方服务，请检查网络后再试。';

export function createOfficialService({config, setup, fetchImpl = globalThis.fetch, stateDir = '', base = OFFICIAL_BASE, phoneOptions = {}}) {
  const file = stateDir ? path.join(stateDir, STATE_FILE) : '';
  const readState = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
  const writeState = data => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', {mode: 0o600});
    fs.renameSync(temp, file);
  };
  const current = () => config.current() || {};
  const provider = () => current().models?.providers?.[OFFICIAL_ID];
  const primaryModel = () => {
    const model = current().agents?.defaults?.model;
    return String((typeof model === 'string' ? model : model?.primary) || '');
  };

  async function request(route, {token, method = 'GET', body, headers = {}, timeoutMs = 15000} = {}) {
    let response;
    try {
      response = await fetchImpl(base + route, {
        method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: {Accept: 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {}),
          ...(body !== undefined ? {'Content-Type': 'application/json'} : {}), ...headers},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch { throw fail(NETWORK); }
    let json = null;
    try { json = JSON.parse(await response.text()); } catch {}
    return {status: response.status, ok: response.ok, json};
  }

  const gatewayPort = () => Number(process.env.OPENCLAW_GATEWAY_PORT) || Number(current().gateway?.port) || 18789;
  const phone = createPhoneService({readState, writeState, gatewayPort, base, stateDir, fetchImpl, ...phoneOptions});

  // 一台电脑一把密钥，可以单独下线。连接服务不可用时退回共用密钥，登录和聊天不受影响。
  async function registerDevice(auth) {
    const previous = readState().deviceId;
    if (previous) await request(`/pinkie/v1/devices/${encodeURIComponent(previous)}`, {...auth, method: 'DELETE'}).catch(() => {});
    const platform = {win32: 'windows', darwin: 'macos'}[process.platform] || 'linux';
    const res = await request('/pinkie/v1/devices', {...auth, method: 'POST', body: {name: os.hostname(), platform}}).catch(() => null);
    if (res?.status === 409) throw fail(res.json?.error?.message || '登记的设备太多了，请先下线不用的。');
    const {key, link_token: linkToken, device} = res?.json || {};
    return res?.ok && key && linkToken && device?.id ? {key, linkToken, deviceId: device.id} : null;
  }

  // 退路：同一个账号在几台电脑上登录时共用一把「碧琪」密钥，不会越攒越多。
  async function obtainKey(auth) {
    const find = async () => {
      const list = await request('/api/token/?p=1&size=100', auth);
      const items = list.json?.data?.items ?? list.json?.data;
      return Array.isArray(items) ? items.find(item => item?.name === TOKEN_NAME && item.status === 1) : null;
    };
    let token = await find();
    if (!token) {
      const made = await request('/api/token/', {...auth, method: 'POST', body: {
        name: TOKEN_NAME, unlimited_quota: true, remain_quota: 0, expired_time: -1, model_limits_enabled: false, group: '',
      }});
      if (!made.json?.success) throw fail('没能给这个账号开通密钥，请联系管理员。');
      token = await find();
    }
    const shown = token && await request(`/api/token/${encodeURIComponent(token.id)}/key`, {...auth, method: 'POST', body: {}});
    const key = String(shown?.json?.data?.key || '');
    if (!key) throw fail('没能取到这个账号的密钥，请稍后再试。');
    return key.startsWith('sk-') ? key : `sk-${key}`;
  }

  async function listModels(key) {
    const listed = await request('/v1/models', {token: key});
    return (Array.isArray(listed.json?.data) ? listed.json.data : []).filter(row => typeof row?.id === 'string' && row.id);
  }

  async function saveModels(key, rows) {
    const ids = rows.map(row => (typeof row === 'string' ? row : row.id));
    // 用户已经有能用的默认模型就不动它；新登录或原官方默认失效时，只从轻量级日常链挑选默认与保底链。
    const before = setup.list();
    const takeDefault = before.needsSetup || !before.defaultModel || before.defaultModel.startsWith(`${OFFICIAL_ID}/`) && !ids.includes(before.defaultModel.slice(OFFICIAL_ID.length + 1));
    const light = takeDefault ? pickLightweightDefaultChain(ids) : null;
    await setup.save({
      preset: OFFICIAL_ID, ...(provider() ? {providerId: OFFICIAL_ID} : {}), apiKey: key, baseUrl: `${base}/v1`,
      models: rows.map(buildOfficialModelEntry),
      ...(light?.primary ? {defaultModel: light.primary, defaultFallbacks: light.fallbacks} : {}),
    });
  }

  // 会员归连接服务管，凭这台电脑的连接凭证就能查。没有凭证或服务没开通时是 null，界面照旧显示积分。
  const memberOf = body => (body && typeof body.plan === 'string' && Array.isArray(body.plans) ? {
    plan: body.plan, name: String(body.name || ''), usedPercent: Math.min(100, Math.max(0, Number(body.used_percent) || 0)),
    resetsAt: Number(body.resets_at) || null, expiresAt: Number(body.expires_at) || null, plans: body.plans,
  } : null);
  async function membership() {
    const {linkToken} = readState();
    if (!linkToken) return null;
    const res = await request('/pinkie/v1/membership', {headers: {'X-Pinkie-Link': linkToken}, timeoutMs: 10000}).catch(() => null);
    return res?.ok ? memberOf(res.json) : null;
  }

  async function redeem(params = {}) {
    const code = String(params.code ?? '').trim(), {linkToken} = readState(), entry = provider();
    if (!code) throw fail('请填写兑换码。');
    if (!entry?.apiKey || !linkToken) throw fail('请退出后重新登录，再用兑换码。');
    const res = await request('/pinkie/v1/membership/redeem', {method: 'POST', body: {code: code.slice(0, 80)}, headers: {'X-Pinkie-Link': linkToken}, timeoutMs: 40000});
    if (!res.ok || !memberOf(res.json)) throw fail(res.json?.error?.message || '会员服务暂时不可用，请稍后再试。');
    // 已经开通了；模型没更新成也不能说兑换失败。
    try { const ids = await listModels(entry.apiKey); if (ids.length) await saveModels(entry.apiKey, ids); } catch {}
    return status();
  }

  async function login(params = {}) {
    const username = String(params.username ?? '').trim();
    const password = String(params.password ?? '');
    if (!username || !password) throw fail('请填写账号和密码。');
    const res = await request('/api/user/login', {method: 'POST', body: {username, password}});
    if (res.status === 429) throw fail('尝试太频繁，请稍后再试。');
    if (res.status >= 500) throw fail('官方服务暂时不可用，请稍后再试。');
    if (!res.json?.success) throw fail('账号或密码不对，或者账号已停用。');
    const data = res.json.data || {};
    if (data.require_2fa) throw fail('这个账号开了两步验证，暂时不能在碧琪里登录。');
    if (!data.access_token || !data.user?.id) throw fail('官方服务返回的内容不完整，请稍后再试。');
    const auth = {token: data.access_token, headers: {'New-Api-User': String(data.user.id)}};
    let key, ids, device;
    try {
      device = await registerDevice(auth);
      key = device?.key || await obtainKey(auth);
      ids = await listModels(key);
    } finally {
      await request('/api/user/auth/logout', {...auth, method: 'POST', body: {}, timeoutMs: 5000}).catch(() => {});
    }
    if (!ids.length) throw fail('这个账号还没有可用的模型，请联系管理员。');
    await saveModels(key, ids);
    writeState({username: String(data.user.username || username), ...(device ? {deviceId: device.deviceId, linkToken: device.linkToken} : {}), ...(readState().phoneLink === false ? {phoneLink: false} : {}), ...(readState().phoneScreen === false ? {phoneScreen: false} : {})});
    phone.sync();
    return status();
  }

  async function status() {
    const entry = provider();
    if (!entry?.apiKey) return {loggedIn: false};
    const out = {loggedIn: true, username: String(readState().username || ''), modelCount: (entry.models || []).length,
      isDefault: primaryModel().startsWith(`${OFFICIAL_ID}/`), points: null, membership: null, expired: false, message: ''};
    const member = membership();
    try {
      const usage = await request('/api/usage/token/', {token: entry.apiKey, timeoutMs: 10000});
      const quota = usage.json?.data?.user_quota?.total_available;
      if (usage.status === 401 || usage.status === 403) return {...out, expired: true, message: '登录已失效，请重新登录。'};
      if (Number.isFinite(quota)) out.points = toPoints(quota);
      else out.message = '暂时读不到积分。';
    } catch { out.message = '暂时读不到积分。'; }
    out.membership = await member;
    // 有会员就按每周用量算，不再说积分。
    if (out.membership) { out.points = null; out.message = ''; }
    return out;
  }

  async function logout() {
    if (provider()) {
      if (primaryModel().startsWith(`${OFFICIAL_ID}/`)) {
        const next = Object.entries(current().models?.providers || {}).find(([id, row]) => id !== OFFICIAL_ID && row?.apiKey && row.models?.[0]?.id);
        if (next) await setup.setDefault({model: `${next[0]}/${next[1].models[0].id}`});
      }
      await setup.removeOfficial();
    }
    const {linkToken} = readState();
    phone.stop();
    // 注销失败也照样退出：设备列表里还能下线它。
    if (linkToken) await request('/pinkie/v1/self', {method: 'DELETE', headers: {'X-Pinkie-Link': linkToken}, timeoutMs: 5000}).catch(() => {});
    if (file) fs.rmSync(file, {force: true});
    return {loggedIn: false};
  }

  async function syncMemory(params = {}) {
    const {linkToken} = readState();
    if (!linkToken) throw fail('请先登录官方服务，再同步云端记忆。');
    try {
      return await syncMemoryWithCloud({
        base,
        linkToken,
        fetchImpl,
        createSnapshot: Boolean(params.createSnapshot),
      });
    } catch (error) {
      throw fail(error?.message || '同步云端记忆失败，请稍后再试。');
    }
  }

  return {status, login, logout, redeem, phone, syncMemory};
}

// 实时画面一秒要好几帧，App 每次截图都新写一个文件：读完马上删，不然会一直占硬盘。
export function createBrowserShot({available = appBrowserAvailable, request = requestAppBrowser} = {}) {
  return async () => {
    if (!available()) return null;
    const reply = await request('screenshot', {}, {timeoutMs: 4000}).catch(() => null);
    const file = reply?.ok && typeof reply.result?.path === 'string' ? reply.result.path : '';
    if (!file) return null;
    try { return (await fs.promises.readFile(file)).toString('base64'); }
    catch { return null; }
    finally { await fs.promises.rm(file, {force: true}).catch(() => {}); }
  };
}

export function registerOfficialService(api, setup, {work, ...options} = {}) {
  let stateDir = '';
  try { stateDir = api.runtime.state.resolveStateDir(); } catch {}
  const dist = runtimeDist(resolveGatewayCliEntry());
  const issueToken = async () => {
    const sdk = await import(pathToFileURL(path.join(dist, 'plugin-sdk', 'device-bootstrap.js')).href);
    return sdk.issueDeviceBootstrapToken({profile: sdk.PAIRING_SETUP_BOOTSTRAP_PROFILE});
  };
  // 全链路测试用本机的假服务；只认回环地址，不能把登录引到别处。
  const local = String(process.env.PINKIE_OFFICIAL_LOCAL || '');
  const base = /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(local) ? local : OFFICIAL_BASE;
  const service = createOfficialService({config: api.runtime.config, setup, stateDir, base, phoneOptions: dist ? {issueToken} : {}, ...options});
  for (const [name, scope, run] of [
    ['official.status', 'operator.read', service.status], ['official.login', 'operator.admin', service.login], ['official.logout', 'operator.admin', service.logout], ['official.redeem', 'operator.admin', service.redeem],
    ['phone.status', 'operator.read', service.phone.status], ['phone.set', 'operator.admin', service.phone.set],
    ['memory.sync', 'operator.admin', service.syncMemory],
  ]) {
    api.registerGatewayMethod(`pinkie.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      // 只回写好的提示；意外错误的原文可能带着请求内容，不外传。
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '操作没有完成，请稍后再试。'}); }
    }, {scope});
  }
  let memInitTimer = null, memPollTimer = null;
  const stopMemSync = () => {
    if (memInitTimer) { clearTimeout(memInitTimer); memInitTimer = null; }
    if (memPollTimer) { clearInterval(memPollTimer); memPollTimer = null; }
  };
  api.on?.('gateway_start', () => {
    try { service.phone.sync(); } catch { api.logger?.warn?.('[phone] 手机连接没有启动'); }
    stopMemSync();
    const runBg = () => service.syncMemory().catch(() => {});
    memInitTimer = setTimeout(runBg, 8000);
    memInitTimer.unref?.();
    memPollTimer = setInterval(runBg, 10 * 60_000);
    memPollTimer.unref?.();
  });
  api.on?.('gateway_stop', () => { stopMemSync(); service.phone.stop(); });
  registerLiveScreen(api, {root: dist ? path.join(dist, '..', 'package.json') : '', allowed: service.phone.screenAllowed, browserShot: createBrowserShot(), pointer: async () => windowsDriver()?.run({op: 'pointer'}, {timeoutMs: 2000}) ?? null, interrupt: () => { interruptDesk(); interruptComputer(); }, ...options.live});
  const away = work && registerPhoneWork(api, {phone: service.phone, stateDir, driverRoot: windowsDriver() ? path.join(dist, '..', 'package.json') : '', ...work});
  // 一两句话的闲聊不打扰，跑了一会儿的活才提醒。
  api.on?.('agent_end', (event, ctx) => {
    const session = String(ctx?.sessionKey || '');
    if (!session || isInternalExecutionSession(session) || !(event?.durationMs >= 20_000) || isWatchRun(event) || away?.cards.asking(session)) return;
    service.phone.notify({kind: event.success ? 'done' : 'failed', title: event.success ? '任务做完了' : '任务没有做完', session}).catch(() => {});
  });
  // 在等用户授权：碧琪停在那里，要提醒到手机上。
  service.askedForApproval = record => { if (!work?.settled?.(record) && record?.state === 'pending' && !isInternalExecutionSession(record.threadId)) service.phone.notify({kind: 'approval', title: '碧琪在等你确认', session: record.threadId}).catch(() => {}); };
  return service;
}

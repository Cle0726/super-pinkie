// 官方服务：用中转站账号登录，把专用密钥接成服务商「official」。
//
//   pinkie.official.status    登录状态、账号名、会员档位和这周用量
//   pinkie.official.redeem    用兑换码开通会员，并把新档位的模型接进来
//   pinkie.official.login     账号密码登录 → 取专用密钥 → 读模型列表 → 写进配置
//   pinkie.official.logout    从这台电脑移除（默认模型还指着它时换成别的）
//   pinkie.official.signupStatus / signupCode / signup / passwordCode
//                             邮箱 + 邀请码注册（成功后直接登录）、发重设密码邮件
//
// 密码只用来换密钥：不落盘、不写日志、不进错误信息。密钥和其他服务商一样只存在 models.providers.official.apiKey。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {registerPhoneMeter} from './phone-meter.mjs';
import {createProfile} from './phone-profile.mjs';
import {OFFICIAL_ID, officialModelId} from './model-setup.mjs';
import {chatModel, generationEntries} from './model-purpose.mjs';
import {appBrowserAvailable, requestAppBrowser, browserViewFields, browserLane, interruptBrowserTasks} from './app-browser.mjs';
import {createBuildReport} from './build-report.mjs';
import {createPhoneService} from './phone-service.mjs';
import {registerLiveScreen} from './live-screen.mjs';
import {interruptDesk} from './desk.mjs';
import {interruptComputer, windowsDriver} from './computer-tool.mjs';
import {isWatchRun, registerPhoneWork} from './phone-work.mjs';
import {isInternalExecutionSession, resolveGatewayCliEntry} from './mode-constants.mjs';
import {runtimeDist} from './session-titles.mjs';

export const OFFICIAL_BASE = 'https://api.cle0726.cv';
// 全链路测试用本机的假服务；只认回环地址，不能把登录引到别处。
export const officialBase = () => (/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(String(process.env.PINKIE_OFFICIAL_LOCAL || '')) ? process.env.PINKIE_OFFICIAL_LOCAL : OFFICIAL_BASE);
const TOKEN_NAME = '碧琪';
const STATE_FILE = 'pinkie-official.json';
// 登录后默认用哪个，按顺序取账号里有的第一个（用户 12-23 定 hy4-flash，手机和电脑一样）。
const DEFAULT_MODELS = ['hy4-flash', 'deepseek-v4.1-flash'];
// 中转站记账单位：500000 = 1 美元 = 100 积分。
const QUOTA_PER_POINT = 5000;
// 中转站的模型列表不带能力，这里补上；没列到的按 128K、纯文字处理。
const HIGH_ONLY = {supportsReasoningEffort: true, supportedReasoningEfforts: ['high']};
const GPT_EFFORTS = {supportsReasoningEffort: true, supportedReasoningEfforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max']};
const MODEL_META = Object.freeze({
  'hy4-flash': {name: 'Hy4 Flash', compat: HIGH_ONLY, contextWindow: 960_000, vision: true},
  'deepseek-v4.1-flash': {name: 'DeepSeek V4.1 Flash', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 262_144, vision: true},
  'glm-5.2': {name: 'GLM 5.2', compat: HIGH_ONLY, contextWindow: 1_000_000, maxTokens: 262_144, vision: true},
  'glm-5.3': {name: 'GLM 5.3', compat: HIGH_ONLY, contextWindow: 1_000_000, vision: true},
  'kimi-k2.6': {name: 'Kimi K2.6', compat: HIGH_ONLY, contextWindow: 256_000, vision: true},
  'kimi-k3': {name: 'Kimi K3', compat: HIGH_ONLY, contextWindow: 1_000_000, vision: true},
  'gpt-5.6-luna': {name: 'GPT-5.6 Luna', compat: GPT_EFFORTS, vision: true},
  'gpt-5.6-terra': {name: 'GPT-5.6 Terra', compat: GPT_EFFORTS, vision: true},
  'gpt-6-luna': {name: 'GPT-6 Luna', compat: GPT_EFFORTS, vision: true},
});

const fail = message => Object.assign(new Error(message), {plain: true});
export const toPoints = quota => Math.max(0, Math.floor((Number(quota) || 0) / QUOTA_PER_POINT));
const NETWORK = '连不上官方服务，请检查网络后再试。';

export function createOfficialService({config, setup, fetchImpl = globalThis.fetch, stateDir = '', base = OFFICIAL_BASE, phoneOptions = {}, buildOptions = {}, signedIn = () => {}}) {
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
  const profile = createProfile(stateDir, () => provider()?.apiKey && readState());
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

  const buildReport = createBuildReport({request, linkToken: () => readState().linkToken, ...buildOptions});

  // 一台电脑一把密钥，可以单独下线。连接服务不可用时退回共用密钥，登录和聊天不受影响。
  async function registerDevice(auth) {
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

  function upstreamRowMeta(row) {
    const meta = {};
    const posInt = v => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 100_000_000 ? v : 0);
    const windows = ['context_window', 'context_length', 'contextWindow', 'contextLength'].map(k => posInt(row?.[k])).filter(Boolean);
    if (windows.length) meta.contextWindow = Math.min(...windows);
    const outputs = ['max_output_tokens', 'max_tokens', 'maxOutputTokens', 'maxTokens'].map(k => posInt(row?.[k])).filter(Boolean);
    if (outputs.length) meta.maxTokens = Math.min(...outputs);
    const rawEfforts = row?.supported_reasoning_efforts ?? row?.reasoning_efforts ?? row?.compat?.supportedReasoningEfforts;
    const allowed = new Set(['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'adaptive', 'max', 'ultra']);
    if (Array.isArray(rawEfforts) && rawEfforts.length && rawEfforts.length <= 10 && rawEfforts.every(e => typeof e === 'string' && allowed.has(e.toLowerCase()))) {
      meta.compat = {supportsReasoningEffort: true, supportedReasoningEfforts: [...new Set(rawEfforts.map(e => e.toLowerCase()))]};
    }
    const label = [row?.display_name, row?.displayName, row?.name].find(v => typeof v === 'string' && v.trim() && v.trim() !== row.id && v.trim().length <= 160);
    if (label) meta.name = label.trim();
    return meta;
  }

  async function listModels(key) {
    const listed = await request('/v1/models', {token: key});
    if (!listed.ok || !Array.isArray(listed.json?.data)) throw fail('暂时读不到这个账号的模型，请稍后再试。');
    return [...new Map(listed.json.data.filter(row => row?.available !== false && officialModelId(row?.id))
      .map(row => [row.id, row])).values()];
  }

  async function saveModels(key, rows) {
    // 用户已经有能用的默认模型就不动它。
    const before = setup.list();
    const chats = rows.filter(row => chatModel(row, OFFICIAL_ID)).map(row => row.id);
    const takeDefault = before.needsSetup || !before.defaultModel || before.defaultModel.startsWith(`${OFFICIAL_ID}/`) && !chats.includes(before.defaultModel.slice(OFFICIAL_ID.length + 1));
    await setup.save({
      preset: OFFICIAL_ID, ...(provider() ? {providerId: OFFICIAL_ID} : {}), apiKey: key, baseUrl: `${base}/v1`,
      models: rows.map(row => {
        const {id, supported_endpoint_types} = row;
        const {name, vision, ...fallback} = MODEL_META[id] || {};
        const {name: upstreamName, ...limits} = upstreamRowMeta(row);
        const displayName = row.display_name || row.displayName || row.name;
        return {id, name: upstreamName || name || id, displayName, supported_endpoint_types, vision: vision !== false, meta: {...fallback, ...limits}};
      }),
      ...(takeDefault && chats.length ? {defaultModel: DEFAULT_MODELS.find(id => chats.includes(id)) || chats[0]} : {}),
    });
  }

  // 带设备凭据时，会员查询失败不应退回到积分显示。
  let pending = null, lastSeen = null, revision = 0;
  function invalidateAccount() { revision++; pending = null; lastSeen = null; }
  const validMethods = methods => Array.isArray(methods)
      ? methods
        .filter(m => typeof m?.name === 'string' && m.name.trim() && typeof m.qr === 'string' && m.qr.length <= 500_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(m.qr))
        .slice(0, 4)
        .map(m => ({name: m.name.trim().slice(0, 20), qr: m.qr}))
      : [];
  async function support() {
    const res = await request('/pinkie/v1/support', {timeoutMs: 10000});
    if (!res.ok || !Array.isArray(res.json?.methods)) throw fail('暂时无法加载收款码，请重试。');
    return res.json.enabled ? validMethods(res.json.methods) : [];
  }
  const memberOf = body => (body && typeof body.plan === 'string' && Array.isArray(body.plans) ? {
    plan: body.plan, name: String(body.name || ''), usedPercent: Math.min(100, Math.max(0, Number(body.used_percent) || 0)),
    resetsAt: Number(body.resets_at) || null, expiresAt: Number(body.expires_at) || null, plans: body.plans,
    payment: validMethods(body.payment),
    supportAvailable: body.support_available === true,
    gifts: Array.isArray(body.gifts) ? body.gifts.filter(g => typeof g?.id === 'string' && typeof g.message === 'string') : [],
  } : null);
  async function membership() {
    const {linkToken} = readState();
    if (!linkToken) return null;
    const res = await request('/pinkie/v1/membership', {
      headers: {'X-Pinkie-Link': linkToken, 'X-Pinkie-Summary': '1'}, timeoutMs: 10000,
    }).catch(() => null);
    const value = res?.ok && memberOf(res.json);
    if (value) return {value};
    const code = res?.json?.error?.code;
    if (res?.status === 401) return {state:'removed', message:'这台设备已下线，请重新登录。'};
    if (res?.status === 403 && code === 'NEED_INVITE') return {state:'invite', message:res.json.error.message || '该账号需要邀请码。'};
    if (res?.status === 403 && code === 'NO_PLAN') return {state:'noPlan', message:'还没有开通会员，请使用兑换码。'};
    return {state:'unavailable', message:'暂时无法更新会员信息，请稍后刷新。'};
  }

  async function giftRequest(id, route, body) {
    const {linkToken} = readState();
    if (!linkToken || !provider()?.apiKey) throw fail('请登录官方服务后再打开卡包。');
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw fail('重置卡编号无效。');
    const res = await request('/pinkie/v1/membership/gifts/' + id + '/' + route, {
      method: 'POST', headers: {'X-Pinkie-Link': linkToken}, body, timeoutMs: route === 'use' ? 40000 : 10000,
    });
    if (readState().linkToken !== linkToken) throw fail('账号已切换，请刷新卡包。');
    if (res.status === 404 && res.json?.error?.code !== 'GIFT_UNAVAILABLE') throw fail('当前会员服务还不支持赠卡，请稍后再试。');
    if (!res.ok) throw fail(res.json?.error?.message || '暂时无法读取重置卡，请稍后再试。');
    return res.json;
  }

  async function ackGift({id, action} = {}) {
    if (!['seen', 'dismiss'].includes(action)) throw fail('请选择查看或收下。');
    const reply = await giftRequest(id, 'ack', {action});
    invalidateAccount();
    return reply;
  }

  async function useGift({id} = {}) {
    const body = await giftRequest(id, 'use', {});
    const member = memberOf(body);
    if (!member || body.gift_id !== id || body.redeemed_kind !== 'weekly_reset' || body.reset_applied !== true || body.used_percent !== 0) {
      throw fail('重置结果待核实，请稍后在卡包中查看。');
    }
    invalidateAccount();
    return {...await accountStatus(member), resetApplied: true, giftId: id};
  }

  async function codeRequest(params, route) {
    const code = String(params.code ?? '').trim(), {linkToken} = readState(), entry = provider();
    if (!code) throw fail('请填写兑换码。');
    if (!entry?.apiKey || !linkToken) throw fail('请退出后重新登录，再用兑换码。');
    const reply = await request('/pinkie/v1/membership/' + route, {method: 'POST', body: {code: code.slice(0, 80)}, headers: {'X-Pinkie-Link': linkToken}, timeoutMs: 40000});
    if (linkToken !== readState().linkToken) throw fail('账号已切换，请刷新后重试。');
    return reply;
  }

  async function previewCode(params = {}) {
    const res = await codeRequest(params, 'code/preview');
    // 旧服务没有这个路由。BAD_CODE 同样是 404，但绝不能触发第二次请求。
    if (res.status === 404 && (!res.json?.error || res.json.error.code === 'NOT_FOUND')) return {kind: 'legacy'};
    const data = res.json;
    if (!res.ok || !['membership', 'weekly_reset'].includes(data?.kind)) throw fail(data?.error?.message || '无法预览兑换码，请稍后再试。');
    return {kind: data.kind, plan: data.plan, planName: data.plan_name, usedPercent: data.used_percent,
      resetsAt: data.resets_at, expiresAt: data.expires_at, alreadyFull: data.already_full, pending: data.pending === true};
  }

  async function redeem(params = {}) {
    const entry = provider(), res = await codeRequest(params, 'redeem');
    if (!res.ok || !memberOf(res.json)) throw fail(res.json?.error?.message || '会员服务暂时不可用，请稍后再试。');
    invalidateAccount();
    if (res.json.redeemed_kind === 'weekly_reset' && res.json.reset_applied === true) {
      // 直接使用核验过的会员快照，不再拉取模型或用滞后的用量覆盖它。
      return {...await accountStatus(memberOf(res.json)), resetApplied: true};
    }
    // 已经开通了；模型没更新成也不能说兑换失败。
    try { const rows = await listModels(entry.apiKey); if (rows.length) await saveModels(entry.apiKey, rows); } catch {}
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
    const previous = readState();
    const retire = id => request('/pinkie/v1/devices/' + encodeURIComponent(id),
      {...auth, method: 'DELETE', timeoutMs: 5000}).catch(() => {});
    let device;
    try {
      device = await registerDevice(auth);
      if (!device && previous.linkToken) throw fail('新设备登记未完成，已保留原来的登录。请稍后重试。');
      const key = device?.key || await obtainKey(auth);
      const rows = await listModels(key);
      if (!rows.length) throw fail('这个账号还没有可用的模型，请联系管理员。');
      await saveModels(key, rows);
      writeState({username: String(data.user.username || username), displayName: String(data.user.display_name || '').trim().slice(0, 40),
        ...(device ? {deviceId: device.deviceId, linkToken: device.linkToken} : {devicePending: true}),
        ...(previous.phoneLink === false ? {phoneLink: false} : {}), ...(previous.phoneScreen === false ? {phoneScreen: false} : {})});
    } catch (error) {
      if (device && device.deviceId !== previous.deviceId) await retire(device.deviceId);
      throw error;
    } finally {
      if (device && previous.deviceId && previous.deviceId !== device.deviceId && readState().deviceId === device.deviceId) {
        await retire(previous.deviceId);
      }
      await request('/api/user/auth/logout', {...auth, method: 'POST', body: {}, timeoutMs: 5000}).catch(() => {});
    }
    invalidateAccount();
    phone.sync();
    void buildReport.send();
    // 记住的喜好马上取下来，换了电脑头一句话就用得上。
    try { signedIn(); } catch {}
    return status();
  }

  // 注册和找回密码不用登录。失败时把后端的错误码和那句话原样带回界面（界面按错误码引导）。
  async function signupApi(route, body) {
    const res = await request(`/pinkie/v1${route}`, body === undefined ? {} : {method: 'POST', body});
    if (res.ok && res.json) return res.json;
    return {error: {code: String(res.json?.error?.code || ''), message: String(res.json?.error?.message || '官方服务暂时不可用，请稍后再试。')}};
  }
  const emailOf = value => String(value ?? '').trim().toLowerCase().slice(0, 50);
  const inviteOf = value => String(value ?? '').trim().slice(0, 40);
  // 没问到（断网、服务器出错）要说没问到，不能报成「没开放注册」。
  const signupStatus = async () => {
    const reply = await signupApi('/signup');
    if (typeof reply.open !== 'boolean') throw fail(reply.error?.message || NETWORK);
    return {open: reply.open};
  };
  const signupCode = ({email, invite} = {}) => signupApi('/signup/code', {email: emailOf(email), invite: inviteOf(invite)});
  const passwordCode = ({email} = {}) => signupApi('/password/code', {email: emailOf(email)});
  async function signup({email, code, password, name, invite} = {}) {
    const made = await signupApi('/signup', {email: emailOf(email), code: String(code ?? '').trim().slice(0, 12), password: String(password ?? ''), name: String(name ?? '').trim().slice(0, 40), invite: inviteOf(invite)});
    if (made.error) return made;
    // 账号已经建好了；万一登录没成，让用户去登录，别再注册一次。
    try { return await login({username: emailOf(email), password}); }
    catch { return {error: {code: 'LOGIN_AFTER_SIGNUP', message: '注册好了，请用邮箱和密码登录。'}}; }
  }

  // 只合并同一设备正在进行的读取；不让切换账号、退出或兑换前的回包覆盖新状态。
  function status() {
    const token = readState().linkToken, key = provider()?.apiKey;
    if (pending && pending.token === token && pending.key === key) return pending.promise;
    const promise = accountStatus().finally(() => { if (pending?.promise === promise) pending = null; });
    pending = {token, key, promise};
    return promise;
  }
  async function accountStatus(verified) {
    const entry = provider();
    if (!entry?.apiKey) return {loggedIn: false};
    const out = {loggedIn: true, username: String(readState().username || ''), displayName: String(readState().displayName || readState().username || ''), modelCount: (entry.models || []).length + generationEntries(current(), OFFICIAL_ID).length,
      isDefault: primaryModel().startsWith(`${OFFICIAL_ID}/`), points: null, membership: null, expired: false, message: ''};
    if (out.username && stateDir) {
      const personal = profile.get();
      out.displayName = personal.displayName;
      if (personal.avatar) out.avatar = personal.avatar;
      if (personal.accent && personal.accent !== 'rose') out.accent = personal.accent;
      if (personal.callName) out.callName = personal.callName;
      if (personal.bio) out.bio = personal.bio;
    }
    const requestRevision = revision, device = readState();
    const member = verified ? {value:verified} : membership();
    let usage;
    try {
      usage = await request('/api/usage/token/', {token: entry.apiKey, timeoutMs: 10000});
      const quota = usage.json?.data?.user_quota?.total_available;
      if (Number.isFinite(quota)) out.points = toPoints(quota);
      else out.message = '暂时读不到积分。';
    } catch { out.message = '暂时读不到积分。'; }
    const result = await member;
    if (requestRevision !== revision || device.linkToken !== readState().linkToken || entry.apiKey !== provider()?.apiKey) {
      throw fail('账号信息已更新，请刷新。');
    }
    if (usage?.status === 401 || usage?.status === 403) {
      lastSeen = null;
      return {...out, expired: true, points:null, message: '登录已失效，请重新登录。'};
    }
    if (device.devicePending) {
      out.devicePending = true;
      out.message = [out.message, '已登录，手机连接和会员查询尚未完成。请重新登录以登记设备。'].filter(Boolean).join(' ');
    }
    if (result) {
      out.points = null;
      if (result.value) {
        out.membership = result.value;
        out.message = '';
        // 仅记展示用的名字和时间，不能拿旧档位判断权益。
        lastSeen = {token:device.linkToken, name:result.value.name, at:Date.now()};
      } else {
        out.membershipState = result.state;
        out.message = result.message;
        if (result.state === 'removed') out.deviceRemoved = true;
        if (result.state !== 'unavailable') lastSeen = null;
        if (lastSeen?.name && lastSeen.token === device.linkToken) {
          out.message += ' 上次查询：' + lastSeen.name + '（' + new Date(lastSeen.at).toLocaleString('zh-CN') + '）。';
        }
      }
    }
    return out;
  }

  async function logout() {
    if (provider()) {
      if (primaryModel().startsWith(`${OFFICIAL_ID}/`)) {
        const next = Object.entries(current().models?.providers || {}).find(([id, row]) => id !== OFFICIAL_ID && row?.apiKey && row.models?.some(model => chatModel(model, id)));
        if (next) await setup.setDefault({model: `${next[0]}/${next[1].models.find(model => chatModel(model, next[0])).id}`});
      }
      await setup.removeOfficial();
    }
    const {linkToken} = readState();
    invalidateAccount();
    phone.stop();
    // 注销失败也照样退出：设备列表里还能下线它。
    if (linkToken) await request('/pinkie/v1/self', {method: 'DELETE', headers: {'X-Pinkie-Link': linkToken}, timeoutMs: 5000}).catch(() => {});
    if (file) fs.rmSync(file, {force: true});
    invalidateAccount();
    return {loggedIn: false};
  }

  async function profileGet() {
    const local = profile.get();
    const {linkToken} = readState();
    if (!linkToken) return local;
    try {
      const res = await request('/pinkie/v1/profile', {headers: {'X-Pinkie-Link': linkToken}, timeoutMs: 6000});
      if (res.ok && res.json && typeof res.json === 'object' && !res.json.error) {
        return profile.applyRemote(res.json);
      }
    } catch {}
    return local;
  }

  async function profileSave(params = {}) {
    const saved = profile.save(params);
    const {linkToken} = readState();
    if (!linkToken) return {...saved, cloudSynced: false};
    try {
      const res = await request('/pinkie/v1/profile', {
        method: 'PUT',
        headers: {'X-Pinkie-Link': linkToken},
        body: {
          displayName: saved.displayName,
          callName: saved.callName,
          bio: saved.bio,
          avatar: saved.avatar,
          accent: saved.accent,
          style: saved.style,
          force: true,
        },
        timeoutMs: 12000,
      });
      if (res.ok && res.json && typeof res.json === 'object' && !res.json.error) {
        return {...profile.applyRemote(res.json), cloudSynced: true};
      }
    } catch {}
    return {...saved, cloudSynced: false};
  }

  return {profile, profileGet, profileSave, status, support, login, logout, previewCode, redeem, ackGift, useGift, signupStatus, signupCode, signup, passwordCode, phone, buildReport, memoryOwner: () => readState().username};
}

// 实时画面一秒要好几帧，App 每次截图都新写一个文件：读完马上删，不然会一直占硬盘。
export function createBrowserShot({available=appBrowserAvailable,request=requestAppBrowser,environment=process.env}={}) {
  return async ({session,tabId}={})=>{
    if(!available(environment))return null;
    const fields=browserViewFields(session,tabId,environment);
    if(!fields)return null;
    return browserLane(fields.deskOwner,true,async()=>{
      const reply=await request('screenshot',fields,{environment,timeoutMs:4000}).catch(()=>null);
      const data=reply?.result;
      const file=reply?.ok && typeof data?.path==='string'?data.path:'';
      if(!file)return null;
      try {
        if((fields.tabId && data.tabId!==fields.tabId)||data.paused||data.manual||data.loadFailed)return null;
        return (await fs.promises.readFile(file)).toString('base64');
      } catch {return null;}
      finally {await fs.promises.rm(file,{force:true}).catch(()=>{});}
    });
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
  const base = officialBase();
  const service = createOfficialService({config: api.runtime.config, setup, stateDir, base, phoneOptions: dist ? {issueToken} : {}, ...options});
  const latestUsage = registerPhoneMeter(api, stateDir, service.memoryOwner);
  for (const [name, scope, run] of [
    ['official.status', 'operator.read', service.status], ['official.support', 'operator.read', service.support], ['official.login', 'operator.admin', service.login], ['official.logout', 'operator.admin', service.logout], ['official.redeem', 'operator.admin', service.redeem],
    ['official.previewCode', 'operator.admin', service.previewCode],
    ['official.ackGift', 'operator.admin', service.ackGift], ['official.useGift', 'operator.admin', service.useGift],
    ['official.signupStatus', 'operator.read', service.signupStatus], ['official.signupCode', 'operator.admin', service.signupCode], ['official.signup', 'operator.admin', service.signup], ['official.passwordCode', 'operator.admin', service.passwordCode],
    ['official.profile', 'operator.read', async () => ({...await service.profileGet(), latestUsage: latestUsage()})], ['official.profile.save', 'operator.approvals', async params => ({...await service.profileSave(params), latestUsage: latestUsage()})],
    ['phone.status', 'operator.read', service.phone.status], ['phone.set', 'operator.admin', service.phone.set],
  ]) {
    api.registerGatewayMethod(`pinkie.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      // 只回写好的提示；意外错误的原文可能带着请求内容，不外传。
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '操作没有完成，请稍后再试。'}); }
    }, {scope});
  }
  api.on?.('gateway_start', () => { try { service.phone.sync(); } catch { api.logger?.warn?.('[phone] 手机连接没有启动'); } });
  api.on?.('gateway_start', () => service.buildReport.start());
  api.on?.('gateway_stop', () => { service.phone.stop(); service.buildReport.stop(); interruptDesk(); interruptComputer(); });
  registerLiveScreen(api, {root: dist ? path.join(dist, '..', 'package.json') : '', allowed: service.phone.screenAllowed, browserShot: createBrowserShot(), pointer: async () => windowsDriver()?.run({op: 'pointer'}, {timeoutMs: 2000}) ?? null, interrupt: () => { interruptDesk(); interruptComputer(); }, interruptBrowser: interruptBrowserTasks, prewarmHalo: false, ...options.live});
  const away = work && registerPhoneWork(api, {phone: service.phone, memoryOwner: service.memoryOwner, stateDir, driverRoot: windowsDriver() ? path.join(dist, '..', 'package.json') : '', ...work});
  service.phoneMemory = away?.phoneMemory || null;
  if (service.phoneMemory) service.phoneMemory.preference = service.profile.preference;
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

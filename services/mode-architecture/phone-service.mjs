// 手机连接的开关和生命周期。登录官方服务就登记这台电脑并连上，同一个账号登录的手机直接就能用；可以关掉。
//
//   pinkie.phone.status   {available, enabled, state, phones, deviceId, linkUrl}
//   pinkie.phone.set      {enabled?: true|false, screen?: true|false}  screen：手机能不能看画面和接管
import {startPhoneLink} from './phone-link.mjs';
import {loadOrCreateIdentity} from './phone-e2e-crypto.mjs';

// 插件会在同一进程里注册多次，连接只能有一条，否则两边互相顶掉。
const SLOT = Symbol.for('pinkie.phoneLink');

export function createPhoneService({readState, writeState, gatewayPort, base, stateDir = '', startLink = startPhoneLink, issueToken, fetchImpl = globalThis.fetch, slot = globalThis}) {
  const shared = slot[SLOT] ||= {link: null, state: 'stopped', token: ''};
  let identity = null;
  const hostIdentity = () => (identity ||= loadOrCreateIdentity(stateDir));
  const stop = () => { const {link} = shared; Object.assign(shared, {link: null, token: '', state: 'stopped'}); link?.stop(); };
  function sync() {
    const {linkToken = '', phoneLink} = readState();
    if (phoneLink === false || !linkToken) return stop();
    if (shared.link && shared.token === linkToken) return;
    stop();
    shared.token = linkToken;
    shared.link = startLink({
      join: issueToken, identity: hostIdentity(), url: `${base.replace(/^http/, 'ws')}/pinkie/v1/link/host`, linkToken, gatewayUrl: `ws://127.0.0.1:${gatewayPort()}`,
      onState: state => { if (shared.token === linkToken) shared.state = state; },
      isRevoked: async () => (await fetchImpl(`${base}/pinkie/v1/events`, {headers: {'X-Pinkie-Link': linkToken}, signal: AbortSignal.timeout(10_000)})).status === 401,
    });
  }
  function status() {
    const {deviceId = '', linkToken, phoneLink, phoneScreen} = readState();
    return {available: Boolean(linkToken), enabled: Boolean(linkToken) && phoneLink !== false, screen: phoneScreen !== false, state: shared.state, phones: shared.link?.phones || 0, deviceId, linkUrl: base.replace(/^http/, 'ws')};
  }
  function set(params = {}) {
    const {enabled, screen} = params;
    if ([enabled, screen].some(value => value !== undefined && typeof value !== 'boolean') || enabled === undefined && screen === undefined) throw Object.assign(new Error('enabled 和 screen 要写 true 或 false'), {plain: true});
    const state = readState();
    if (enabled && !state.linkToken) throw Object.assign(new Error('请先登录官方服务。'), {plain: true});
    writeState({...state, ...(enabled === undefined ? {} : {phoneLink: enabled}), ...(screen === undefined ? {} : {phoneScreen: screen})});
    sync();
    return status();
  }
  const screenAllowed = () => { const {linkToken, phoneLink, phoneScreen} = readState(); return Boolean(linkToken) && phoneLink !== false && phoneScreen !== false; };
  // 只发「做完了 / 没做完」和会话编号，不带内容：提醒要经过服务器。
  async function notify({kind, title, session = ''}) {
    const {linkToken, phoneLink} = readState();
    if (!linkToken || phoneLink === false) return false;
    const response = await fetchImpl(`${base}/pinkie/v1/events`, {method: 'POST', headers: {'X-Pinkie-Link': linkToken, 'Content-Type': 'application/json'}, body: JSON.stringify({kind, title, session}), signal: AbortSignal.timeout(10_000)});
    return response.ok;
  }
  return {sync, stop, status, set, notify, screenAllowed};
}

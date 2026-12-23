// 手机连接的开关和生命周期。登录官方服务时登记这台电脑；打开后网关一启动就连上，默认关闭。
//
//   pinkie.phone.status   {available, enabled, state, phones, deviceId, linkUrl}
//   pinkie.phone.set      {enabled: true|false}
import {startPhoneLink} from './phone-link.mjs';

// 插件会在同一进程里注册多次，连接只能有一条，否则两边互相顶掉。
const SLOT = Symbol.for('pinkie.phoneLink');

export function createPhoneService({readState, writeState, gatewayPort, base, startLink = startPhoneLink, fetchImpl = globalThis.fetch, slot = globalThis}) {
  const shared = slot[SLOT] ||= {link: null, state: 'stopped', token: ''};
  const stop = () => { const {link} = shared; Object.assign(shared, {link: null, token: '', state: 'stopped'}); link?.stop(); };
  function sync() {
    const {linkToken = '', phoneLink} = readState();
    if (!phoneLink || !linkToken) return stop();
    if (shared.link && shared.token === linkToken) return;
    stop();
    shared.token = linkToken;
    shared.link = startLink({
      url: `${base.replace(/^http/, 'ws')}/pinkie/v1/link/host`, linkToken, gatewayUrl: `ws://127.0.0.1:${gatewayPort()}`,
      onState: state => { if (shared.token === linkToken) shared.state = state; },
      isRevoked: async () => (await fetchImpl(`${base}/pinkie/v1/events`, {headers: {'X-Pinkie-Link': linkToken}, signal: AbortSignal.timeout(10_000)})).status === 401,
    });
  }
  function status() {
    const {deviceId = '', linkToken, phoneLink} = readState();
    return {available: Boolean(linkToken), enabled: Boolean(linkToken && phoneLink), state: shared.state, phones: shared.link?.phones || 0, deviceId, linkUrl: base.replace(/^http/, 'ws')};
  }
  function set(params = {}) {
    if (typeof params.enabled !== 'boolean') throw Object.assign(new Error('enabled 要写 true 或 false'), {plain: true});
    const state = readState();
    if (params.enabled && !state.linkToken) throw Object.assign(new Error('请先登录官方服务。'), {plain: true});
    writeState({...state, phoneLink: params.enabled});
    sync();
    return status();
  }
  return {sync, stop, status, set};
}

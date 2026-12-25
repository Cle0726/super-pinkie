// 中控台连接 1 + 2 免费模型聚合网关（services/free-router/）的客户端。
// 支持两种模式：
// 1. 远程容器模式：通过内网 HTTP（base + key）调 /admin/* 与 /v1/models
// 2. 进程内直连模式（mock / 单测）：直接接 createFreeRouter(...) 实例，零网络开销。
import {HttpError, bad} from './relay.mjs';

export function createFreeRouterClient({base, key, adminKey = key, router = null, fetchImpl = globalThis.fetch}) {
  if (router) {
    return {
      gateway: base || 'http://10.88.0.1:8322',
      key: key || 'free-router-key',
      state: async () => router.snapshot(),
      updateSettings: async body => router.updateSettings(body),
      updateProvider: async (id, body) => router.updateProvider(id, body),
      addKeys: async (id, keys) => {
        if (!Array.isArray(keys) || !keys.length) throw bad('至少填一把免费 API Key。');
        return router.addProviderKeys(id, keys);
      },
      removeKey: async (id, keyId) => router.removeProviderKey(id, keyId),
      discover: async provider => router.discover(provider),
      probe: async provider => router.probe(provider),
      models: async () => router.listModels().map(m => m.id),
    };
  }

  async function call(method, route, body, timeout = 30_000) {
    let res, json = null;
    try {
      res = await fetchImpl(`${base.replace(/\/$/, '')}${route}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(timeout),
        headers: {Accept: 'application/json', Authorization: `Bearer ${adminKey}`, ...(body !== undefined ? {'Content-Type': 'application/json'} : {})},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      json = await res.json().catch(() => null);
    } catch { throw new HttpError(503, 'FREE_ROUTER_DOWN', '免费聚合网关没有回应。'); }
    if (res.status === 401 || res.status === 403) throw new HttpError(503, 'FREE_ROUTER_REFUSED', '免费聚合网关拒绝了口令。');
    if (!res.ok) throw new HttpError(res.status === 404 ? 404 : res.status < 500 ? 400 : 502, 'FREE_ROUTER_ERROR', json?.error?.message || '免费聚合网关返回错误。');
    return json ?? {};
  }

  return {
    gateway: base,
    key,
    state: () => call('GET', '/admin/state'),
    updateSettings: body => call('PATCH', '/admin/settings', body),
    updateProvider: (id, body) => call('PATCH', `/admin/providers/${encodeURIComponent(id)}`, body),
    addKeys: (id, keys) => call('POST', `/admin/providers/${encodeURIComponent(id)}/keys`, {keys}, 45_000),
    removeKey: (id, keyId) => call('DELETE', `/admin/providers/${encodeURIComponent(id)}/keys/${encodeURIComponent(keyId)}`),
    discover: provider => call('POST', '/admin/discover', provider ? {provider} : {}, 45_000),
    probe: provider => call('POST', '/admin/probe', provider ? {provider} : {}, 60_000),
    models: async () => {
      const data = await call('GET', '/v1/models');
      return (Array.isArray(data?.data) ? data.data : []).map(m => m.id).filter(Boolean);
    },
  };
}

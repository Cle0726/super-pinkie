// 1 + 2 智能免费聚合核心引擎：
// - 自动发现各上游真实免费模型（免 Key 通道开箱即发现；官方 Key 池填 Key 即发现，强锁免费）
// - 定时 / 手动探活记录延迟与健康状态
// - 请求智能分层路由：官方免费 Key（多 Key 轮询）→ 遇 429/5xx 无缝切下一家官方免费源 → 免 Key 兜底
// - 流式 SSE 在拿到上游 200 响应头后再透传给下游，确保首包失败也能透明切线不中断。
import {FREE_PROVIDERS, PROVIDER_BY_ID, VIRTUAL_MODELS, VIRTUAL_BY_ID, qualityScore} from './catalog.mjs';
import {createStore} from './store.mjs';

const cleanError = text => {
  const s = String(text ?? '').replace(/https?:\/\/\S+/g, '').replace(/(?:sk|gsk|nvapi|csk|ghp|AIza)[A-Za-z0-9_-]{8,}/g, '***').replace(/\s+/g, ' ').trim();
  if (/429|rate.?limit|quota|too many/i.test(s)) return '上游限流，正在冷却。';
  if (/401|403|invalid.?api.?key|unauthori/i.test(s)) return 'Key 无效或已失效。';
  if (/timeout|abort|econnrefused|fetch failed|network/i.test(s)) return '连不上上游。';
  return s.slice(0, 140) || '上游请求失败。';
};

const retryAfterMs = (res, fallbackSec) => {
  const raw = res?.headers?.get?.('retry-after');
  const sec = Number(raw);
  if (Number.isFinite(sec) && sec > 0 && sec <= 3600) return sec * 1000;
  return Math.max(15, fallbackSec) * 1000;
};

export function createFreeRouter({db, secret = 'free-router-secret', fetchImpl = globalThis.fetch, now = Date.now}) {
  const store = createStore({db, secret});
  let rrCursor = 0;

  // 默认先灌入免 Key 通道的内置种子模型，保证零网络/首次启动立即可用
  function ensureSeeded() {
    if (store.allModels().length) return;
    for (const p of FREE_PROVIDERS) {
      if (p.tier === 'keyless' && p.seeds?.length) store.replaceProviderModels(p.id, p.seeds);
    }
  }
  ensureSeeded();

  const headersFor = (provider, apiKey) => ({
    Accept: 'application/json',
    ...(provider.headers || {}),
    ...(apiKey ? {Authorization: `Bearer ${apiKey}`} : {}),
  });

  // ── 1. 自动发现免费模型 ──
  async function discoverOne(provider) {
    const keys = provider.tier === 'byok' ? store.keysOf(provider.id, {withSecret: true}).filter(k => k.enabled && !k.invalid && k.secret) : [];
    if (provider.tier === 'byok' && !keys.length) {
      store.replaceProviderModels(provider.id, []);
      return {id: provider.id, count: 0, skipped: true};
    }
    const at = now();
    if (!provider.modelsPath) {
      const count = store.replaceProviderModels(provider.id, provider.seeds ?? []);
      store.setProvider(provider.id, {lastDiscoverAt: at, lastError: ''});
      return {id: provider.id, count, source: 'catalog'};
    }
    try {
      const url = `${provider.baseUrl.replace(/\/$/, '')}${provider.modelsPath}`;
      const res = await fetchImpl(url, {method: 'GET', headers: headersFor(provider, keys[0]?.secret), signal: AbortSignal.timeout(12_000)});
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json().catch(() => null);
      const rawList = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
      const filter = provider.filter ?? (m => Boolean(m?.id));
      const norm = provider.normalizeId ?? (id => String(id));
      let ids = rawList.filter(filter).map(m => norm(typeof m === 'string' ? m : m.id)).filter(Boolean);
      if (!ids.length && provider.seeds?.length) ids = [...provider.seeds];
      if (provider.maxModels && ids.length > provider.maxModels) {
        ids.sort((a, b) => qualityScore(provider, b) - qualityScore(provider, a) || a.localeCompare(b));
        ids = ids.slice(0, provider.maxModels);
      }
      const count = store.replaceProviderModels(provider.id, ids);
      store.setProvider(provider.id, {lastDiscoverAt: at, lastError: ''});
      return {id: provider.id, count, source: 'live'};
    } catch (error) {
      const msg = cleanError(error?.message);
      store.setProvider(provider.id, {lastDiscoverAt: at, lastError: msg});
      // 拉取失败时，若原本无模型则保留种子，不把可用列表清空
      const existing = store.allModels().filter(m => m.provider === provider.id);
      if (!existing.length && provider.seeds?.length) store.replaceProviderModels(provider.id, provider.seeds);
      return {id: provider.id, count: existing.length || (provider.seeds?.length ?? 0), error: msg};
    }
  }

  async function discover(providerId) {
    const cfg = store.settings();
    const list = store.allProviders().filter(p => {
      if (providerId) return p.id === providerId;
      if (!p.enabled) return false;
      if (p.tier === 'keyless' && !cfg.keylessEnabled) return false;
      return true;
    });
    const results = await Promise.all(list.map(discoverOne));
    if (!providerId) store.updateSettings({lastDiscoverAt: now()});
    return {results, models: listModels().length};
  }

  // ── 2. 探活（每个活跃源抽测最高分模型，记录延迟和健康状态）──
  async function probeOneModel(provider, model, apiKey) {
    const started = now();
    try {
      const res = await fetchImpl(`${provider.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...headersFor(provider, apiKey)},
        body: JSON.stringify({model: model.upstreamId, messages: [{role: 'user', content: 'hi'}], max_tokens: 4, stream: false}),
        signal: AbortSignal.timeout(15_000),
      });
      const latencyMs = Math.max(1, now() - started);
      if (res.ok) {
        store.recordModelResult(model.id, {ok: true, latencyMs, checkedAt: now()});
        return {id: model.id, ok: true, latencyMs};
      }
      const errText = await res.text().catch(() => '');
      const msg = cleanError(`${res.status} ${errText}`);
      const cd = res.status === 429 ? now() + retryAfterMs(res, store.settings().cooldownSec) : 0;
      store.recordModelResult(model.id, {ok: false, healthy: res.status === 429 ? true : false, cooldownUntil: cd, error: msg, checkedAt: now()});
      return {id: model.id, ok: false, status: res.status, error: msg};
    } catch (error) {
      const msg = cleanError(error?.message);
      store.recordModelResult(model.id, {ok: false, healthy: false, cooldownUntil: now() + 30_000, error: msg, checkedAt: now()});
      return {id: model.id, ok: false, error: msg};
    }
  }

  async function probe(providerId, {perProvider = 2} = {}) {
    const cfg = store.settings();
    const providers = store.allProviders().filter(p => p.enabled && (!providerId || p.id === providerId) && (p.tier !== 'keyless' || cfg.keylessEnabled));
    const all = store.allModels();
    const tasks = [];
    for (const p of providers) {
      const keys = p.tier === 'byok' ? store.keysOf(p.id, {withSecret: true}).filter(k => k.enabled && !k.invalid && k.secret) : [];
      if (p.tier === 'byok' && !keys.length) continue;
      const mine = all.filter(m => m.provider === p.id).sort((a, b) => qualityScore(p, b.upstreamId) - qualityScore(p, a.upstreamId)).slice(0, perProvider);
      for (const m of mine) tasks.push(() => probeOneModel(p, m, keys[0]?.secret));
    }
    const results = [];
    // 限制并发 4，不打爆上游
    for (let i = 0; i < tasks.length; i += 4) results.push(...await Promise.all(tasks.slice(i, i + 4).map(fn => fn())));
    if (!providerId) store.updateSettings({lastProbeAt: now()});
    return {probed: results.length, healthy: results.filter(r => r.ok).length, results};
  }

  // ── 3. 可用模型列表（含 4 个虚拟智能路由 + 全部活跃具体免费模型）──
  function eligibleConcreteModels() {
    const cfg = store.settings();
    const providers = new Map(store.allProviders().map(p => [p.id, p]));
    const byokHasKey = new Map();
    for (const p of providers.values()) {
      if (p.tier === 'byok') byokHasKey.set(p.id, store.keysOf(p.id).some(k => k.enabled && !k.invalid));
    }
    return store.allModels().filter(m => {
      const p = providers.get(m.provider);
      if (!p || !p.enabled) return false;
      if (p.tier === 'keyless' && !cfg.keylessEnabled) return false;
      if (p.tier === 'byok' && !byokHasKey.get(p.id)) return false;
      return true;
    });
  }

  function listModels() {
    const concrete = eligibleConcreteModels();
    const virtuals = concrete.length ? VIRTUAL_MODELS.map(v => ({
      id: v.id, object: 'model', created: 1735000000, owned_by: 'free-router',
      virtual: true, name: v.name, desc: v.desc, tier: 'virtual', healthy: true,
    })) : [];
    return [
      ...virtuals,
      ...concrete.filter(m => m.healthy).map(m => ({
        id: m.id, object: 'model', created: 1735000000, owned_by: m.provider,
        provider: m.provider, providerName: m.providerName, upstreamId: m.upstreamId,
        tier: m.tier, tags: m.tags, healthy: m.healthy, latencyMs: m.latencyMs, cooldownUntil: m.cooldownUntil,
      })),
    ];
  }

  // ── 4. 智能分层候选排序（官方免费 Key 优先 → 延迟低 → 轮询 → 免 Key 兜底）──
  function candidatesFor(requestedModel) {
    const t = now();
    const providers = new Map(store.allProviders().map(p => [p.id, p]));
    const eligible = eligibleConcreteModels();
    const virtual = VIRTUAL_BY_ID.get(requestedModel);
    let pool;
    if (virtual) {
      const tagged = eligible.filter(m => m.tags.includes(virtual.tag));
      pool = tagged.length ? tagged : eligible;
    } else {
      const exact = eligible.filter(m => m.id === requestedModel || m.upstreamId === requestedModel);
      pool = exact;
    }
    const shift = rrCursor++;
    const sorted = pool
      .map((m, idx) => {
        const p = providers.get(m.provider);
        const cooling = m.cooldownUntil > t;
        const score = (p.tier === 'byok' ? 1000 : 100) + qualityScore(p, m.upstreamId)
          + (m.healthy ? 50 : -200)
          + (cooling ? -500 : 0)
          + (virtual?.tag === 'fast' && m.latencyMs ? Math.max(-40, 40 - m.latencyMs / 50) : 0);
        return {model: m, provider: p, score, tie: (idx + shift) % Math.max(1, pool.length)};
      })
      .sort((a, b) => b.score - a.score || a.tie - b.tie);
    // 跨源打散：同一层级内优先每家各取第 1 名，防止某家挂掉时霸占全部重试窗口
    const diversify = items => {
      const buckets = new Map();
      for (const item of items) {
        const key = item.provider.id;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(item);
      }
      const out = [];
      for (let round = 0; out.length < items.length; round++) {
        let added = false;
        for (const list of buckets.values()) {
          if (round < list.length) { out.push(list[round]); added = true; }
        }
        if (!added) break;
      }
      return out;
    };
    const byok = diversify(sorted.filter(x => x.provider.tier === 'byok'));
    const keyless = diversify(sorted.filter(x => x.provider.tier !== 'byok'));
    return [...byok.slice(0, 6), ...keyless.slice(0, 4)];
  }

  // ── 5. 带多 Key 轮询与跨源故障转移的 Chat Completions 代理 ──
  async function chat(body, {signal} = {}) {
    const requested = String(body?.model ?? 'free/auto').trim() || 'free/auto';
    const candidates = candidatesFor(requested);
    if (!candidates.length) {
      return {ok: false, status: 503, error: {type: 'no_free_route', message: `没有可用的免费模型路线（${requested}）。请检查免 Key 通道开关或添加免费 API Key。`}};
    }
    const cfg = store.settings();
    const isStream = body?.stream === true;
    const tried = [];
    let attempts = 0;

    for (const {model, provider} of candidates) {
      const t = now();
      const keyList = provider.tier === 'byok'
        ? store.keysOf(provider.id, {withSecret: true}).filter(k => k.enabled && !k.invalid && k.secret)
            .sort((a, b) => Number(a.cooldownUntil > t) - Number(b.cooldownUntil > t) || a.requests - b.requests)
            .slice(0, 2)
        : [null];

      for (const keyObj of keyList) {
        if (attempts >= 12) break;
        attempts++;
        const started = now();
        const upstreamBody = {...body, model: model.upstreamId};
        let res;
        try {
          res = await fetchImpl(`${provider.baseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', ...headersFor(provider, keyObj?.secret)},
            body: JSON.stringify(upstreamBody),
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
          });
        } catch (error) {
          const msg = cleanError(error?.message);
          store.recordModelResult(model.id, {ok: false, cooldownUntil: now() + 30_000, error: msg});
          if (keyObj) store.recordKeyResult(keyObj.id, {ok: false, cooldownUntil: now() + 15_000, error: msg});
          tried.push(`${model.id}: ${msg}`);
          continue;
        }

        const latencyMs = Math.max(1, now() - started);
        if (res.ok) {
          store.recordModelResult(model.id, {ok: true, latencyMs, checkedAt: now()});
          if (keyObj) store.recordKeyResult(keyObj.id, {ok: true});
          store.incMeta('totalRequests', 1);
          if (attempts > 1) store.incMeta('totalFailovers', 1);
          return {ok: true, status: res.status, stream: isStream, route: model.id, provider: provider.id, latencyMs, response: res};
        }

        const errText = await res.text().catch(() => '');
        const msg = cleanError(`${res.status} ${errText}`);
        if (res.status === 401 || res.status === 403) {
          if (keyObj) store.recordKeyResult(keyObj.id, {ok: false, invalid: true, error: msg});
          else store.recordModelResult(model.id, {ok: false, healthy: false, cooldownUntil: now() + 300_000, error: msg});
          tried.push(`${model.id}: ${msg}`);
          continue;
        }
        if (res.status === 429) {
          const cd = now() + retryAfterMs(res, cfg.cooldownSec);
          if (keyObj) store.recordKeyResult(keyObj.id, {ok: false, cooldownUntil: cd, error: msg});
          else store.recordModelResult(model.id, {ok: false, cooldownUntil: cd, error: msg});
          tried.push(`${model.id}: ${msg}`);
          continue;
        }
        if (res.status >= 500 || res.status === 404 || res.status === 408) {
          store.recordModelResult(model.id, {ok: false, healthy: res.status === 404 ? false : undefined, cooldownUntil: now() + 45_000, error: msg});
          tried.push(`${model.id}: ${msg}`);
          continue;
        }
        // 400 等客户端参数错误直接透传，不重试
        return {ok: false, status: res.status, error: {type: 'upstream_bad_request', message: msg}};
      }
      if (attempts >= 12) break;
    }

    return {ok: false, status: 502, error: {type: 'all_free_routes_failed', message: `尝试了 ${attempts} 条免费路线均不可用：${tried.slice(-2).join('；')}`}};
  }

  // ── 6. 管理面板汇总视图（绝不返回任何明文 Key）──
  function snapshot() {
    const cfg = store.settings();
    const allModels = store.allModels();
    const providers = store.allProviders().map(p => {
      const keys = store.keysOf(p.id);
      const mine = allModels.filter(m => m.provider === p.id);
      return {
        id: p.id, name: p.name, tier: p.tier, priority: p.priority, enabled: p.enabled,
        baseUrl: p.baseUrl, signupUrl: p.signupUrl, hint: p.hint,
        lastDiscoverAt: p.lastDiscoverAt, lastError: p.lastError,
        keyCount: keys.length, activeKeyCount: keys.filter(k => k.enabled && !k.invalid).length,
        keys,
        modelCount: mine.length, healthyCount: mine.filter(m => m.healthy).length,
      };
    });
    const activeModels = listModels();
    const concrete = activeModels.filter(m => !m.virtual);
    return {
      settings: cfg,
      summary: {
        totalModels: concrete.length,
        virtualModels: VIRTUAL_MODELS.length,
        byokProviders: providers.filter(p => p.tier === 'byok' && p.enabled && p.activeKeyCount > 0).length,
        keylessProviders: cfg.keylessEnabled ? providers.filter(p => p.tier === 'keyless' && p.enabled && p.healthyCount > 0).length : 0,
        totalKeys: providers.reduce((sum, p) => sum + p.keyCount, 0),
        totalRequests: cfg.totalRequests,
        totalFailovers: cfg.totalFailovers,
        lastDiscoverAt: cfg.lastDiscoverAt,
        lastProbeAt: cfg.lastProbeAt,
      },
      providers,
      models: [
        ...VIRTUAL_MODELS.map(v => ({...v, virtual: true, provider: 'virtual', providerName: '智能聚合', tier: 'virtual', healthy: concrete.length > 0, latencyMs: null, cooldownUntil: 0, requests: 0, failures: 0, lastError: ''})),
        ...allModels,
      ],
    };
  }

  async function addProviderKeys(providerId, rawKeys) {
    const def = PROVIDER_BY_ID.get(providerId);
    if (!def || def.tier !== 'byok') throw Object.assign(new Error('这个源不需要 API Key。'), {status: 400});
    const out = store.addKeys(providerId, rawKeys, now());
    if (out.added.length) await discoverOne({...def, ...store.providerRow(providerId), enabled: true}).catch(() => {});
    return out;
  }

  function removeProviderKey(providerId, keyId) {
    if (!PROVIDER_BY_ID.has(providerId)) throw Object.assign(new Error('没有这个免费源。'), {status: 404});
    const removed = store.removeKey(providerId, keyId);
    if (!removed) throw Object.assign(new Error('没有这把 Key。'), {status: 404});
    if (!store.keysOf(providerId).length) store.replaceProviderModels(providerId, []);
    return {ok: true};
  }

  function updateProvider(providerId, patch) {
    if (!PROVIDER_BY_ID.has(providerId)) throw Object.assign(new Error('没有这个免费源。'), {status: 404});
    store.setProvider(providerId, patch);
    return snapshot().providers.find(p => p.id === providerId);
  }

  function updateSettings(patch) {
    const clean = {};
    if (patch.keylessEnabled !== undefined) {
      if (typeof patch.keylessEnabled !== 'boolean') throw Object.assign(new Error('keylessEnabled 不对。'), {status: 400});
      clean.keylessEnabled = patch.keylessEnabled;
    }
    if (patch.autoDiscoverHours !== undefined) {
      const h = Number(patch.autoDiscoverHours);
      if (!Number.isInteger(h) || h < 1 || h > 168) throw Object.assign(new Error('自动发现间隔要在 1 到 168 小时之间。'), {status: 400});
      clean.autoDiscoverHours = h;
    }
    if (patch.cooldownSec !== undefined) {
      const s = Number(patch.cooldownSec);
      if (!Number.isInteger(s) || s < 15 || s > 3600) throw Object.assign(new Error('冷却时间要在 15 到 3600 秒之间。'), {status: 400});
      clean.cooldownSec = s;
    }
    return store.updateSettings(clean);
  }

  return {
    discover, probe, listModels, chat, snapshot,
    addProviderKeys, removeProviderKey, updateProvider, updateSettings,
  };
}

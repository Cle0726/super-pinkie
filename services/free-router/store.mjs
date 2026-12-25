// SQLite 存储层（内置 node:sqlite，零外部依赖）：
// - BYOK 免费 API Key 全部使用 AES-256-GCM 加密落盘，明文绝不进日志也不回传接口。
// - 保存源开关、优先级、模型自动发现目录、健康探测结果、冷却期与请求计数。
import crypto from 'node:crypto';
import {FREE_PROVIDERS, PROVIDER_BY_ID, classifyTags} from './catalog.mjs';

const deriveKey = secret => crypto.createHash('sha256').update(String(secret || 'free-router-local-secret')).digest();

export function maskSecret(raw) {
  const s = String(raw ?? '').trim();
  if (s.length <= 8) return `${s.slice(0, 2)}***`;
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export function createStore({db, secret}) {
  const aesKey = deriveKey(secret);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS fr_providers (
      id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL,
      priority INTEGER NOT NULL,
      last_discover_at INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS fr_keys (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      hash TEXT NOT NULL,
      mask TEXT NOT NULL,
      cipher TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      invalid INTEGER NOT NULL DEFAULT 0,
      cooldown_until INTEGER NOT NULL DEFAULT 0,
      requests INTEGER NOT NULL DEFAULT 0,
      failures INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fr_models (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      upstream_id TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '["auto"]',
      active INTEGER NOT NULL DEFAULT 1,
      healthy INTEGER NOT NULL DEFAULT 1,
      latency_ms INTEGER,
      checked_at INTEGER NOT NULL DEFAULT 0,
      cooldown_until INTEGER NOT NULL DEFAULT 0,
      requests INTEGER NOT NULL DEFAULT 0,
      failures INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS fr_meta (
      name TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );`);

  function encrypt(plain) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
  }
  function decrypt(packed) {
    const [ivB64, tagB64, encB64] = String(packed ?? '').split('.');
    if (!ivB64 || !tagB64 || !encB64) return null;
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(ivB64, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(encB64, 'base64url')), decipher.final()]).toString('utf8');
    } catch { return null; }
  }

  // 初始化所有内置源（免 Key 通道默认开启，官方 Key 源也默认开启等待填 Key）
  const seedProvider = db.prepare('INSERT OR IGNORE INTO fr_providers (id, enabled, priority) VALUES (?, ?, ?)');
  for (const p of FREE_PROVIDERS) seedProvider.run(p.id, 1, p.priority);

  const getMeta = (name, fallback) => {
    const row = db.prepare('SELECT value FROM fr_meta WHERE name = ?').get(name);
    try { return row ? JSON.parse(row.value) : fallback; } catch { return fallback; }
  };
  const setMeta = (name, value) => db.prepare('INSERT OR REPLACE INTO fr_meta (name, value) VALUES (?, ?)').run(name, JSON.stringify(value));

  const settings = () => ({
    keylessEnabled: getMeta('keylessEnabled', true) !== false,
    autoDiscoverHours: Number(getMeta('autoDiscoverHours', 6)) || 6,
    cooldownSec: Number(getMeta('cooldownSec', 60)) || 60,
    lastDiscoverAt: Number(getMeta('lastDiscoverAt', 0)) || 0,
    lastProbeAt: Number(getMeta('lastProbeAt', 0)) || 0,
    totalRequests: Number(getMeta('totalRequests', 0)) || 0,
    totalFailovers: Number(getMeta('totalFailovers', 0)) || 0,
  });
  function updateSettings(patch) {
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) setMeta(k, v);
    return settings();
  }
  const incMeta = (name, by = 1) => setMeta(name, (Number(getMeta(name, 0)) || 0) + by);

  function providerRow(id) {
    return db.prepare('SELECT * FROM fr_providers WHERE id = ?').get(id);
  }
  function allProviders() {
    const rows = new Map(db.prepare('SELECT * FROM fr_providers').all().map(r => [r.id, r]));
    return FREE_PROVIDERS.map(def => {
      const r = rows.get(def.id) ?? {enabled: 1, priority: def.priority, last_discover_at: 0, last_error: ''};
      return {...def, enabled: r.enabled === 1, priority: r.priority, lastDiscoverAt: r.last_discover_at || 0, lastError: r.last_error || ''};
    });
  }
  function setProvider(id, {enabled, priority, lastDiscoverAt, lastError}) {
    const cur = providerRow(id);
    if (!cur) return null;
    db.prepare('UPDATE fr_providers SET enabled = ?, priority = ?, last_discover_at = ?, last_error = ? WHERE id = ?')
      .run(enabled === undefined ? cur.enabled : enabled ? 1 : 0, priority ?? cur.priority, lastDiscoverAt ?? cur.last_discover_at, lastError ?? cur.last_error, id);
    return providerRow(id);
  }

  function addKeys(providerId, rawKeys, now = Date.now()) {
    const added = [], skipped = [];
    const check = db.prepare('SELECT id FROM fr_keys WHERE provider = ? AND hash = ?');
    const ins = db.prepare('INSERT INTO fr_keys (id, provider, hash, mask, cipher, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const raw of rawKeys) {
      const clean = String(raw ?? '').trim();
      if (!clean || clean.length > 500 || /[\r\n\0\s]/.test(clean)) continue;
      const hash = crypto.createHash('sha256').update(clean).digest('hex');
      if (check.get(providerId, hash)) { skipped.push(maskSecret(clean)); continue; }
      const id = crypto.randomBytes(8).toString('hex');
      ins.run(id, providerId, hash, maskSecret(clean), encrypt(clean), now);
      added.push({id, mask: maskSecret(clean)});
    }
    return {added, skipped};
  }
  function removeKey(providerId, keyId) {
    return db.prepare('DELETE FROM fr_keys WHERE provider = ? AND id = ?').run(providerId, keyId).changes > 0;
  }
  function keysOf(providerId, {withSecret = false} = {}) {
    const rows = db.prepare('SELECT * FROM fr_keys WHERE provider = ? ORDER BY created_at ASC').all(providerId);
    return rows.map(r => ({
      id: r.id, provider: r.provider, mask: r.mask,
      enabled: r.enabled === 1, invalid: r.invalid === 1,
      cooldownUntil: r.cooldown_until || 0, requests: r.requests, failures: r.failures,
      lastError: r.last_error || '', createdAt: r.created_at,
      ...(withSecret ? {secret: decrypt(r.cipher)} : {}),
    }));
  }
  function recordKeyResult(keyId, {ok, invalid = false, cooldownUntil = 0, error = ''}) {
    if (ok) db.prepare("UPDATE fr_keys SET requests = requests + 1, invalid = 0, cooldown_until = 0, last_error = '' WHERE id = ?").run(keyId);
    else db.prepare('UPDATE fr_keys SET failures = failures + 1, invalid = CASE WHEN ? THEN 1 ELSE invalid END, cooldown_until = MAX(cooldown_until, ?), last_error = ? WHERE id = ?').run(invalid ? 1 : 0, cooldownUntil, String(error).slice(0, 160), keyId);
  }

  function replaceProviderModels(providerId, upstreamIds) {
    const list = [...new Set(upstreamIds.map(x => String(x ?? '').trim()).filter(Boolean))];
    const keepIds = new Set(list.map(u => `${providerId}/${u}`));
    const upsert = db.prepare(`INSERT INTO fr_models (id, provider, upstream_id, tags, active, healthy)
      VALUES (?, ?, ?, ?, 1, 1)
      ON CONFLICT(id) DO UPDATE SET active = 1, tags = excluded.tags`);
    for (const u of list) upsert.run(`${providerId}/${u}`, providerId, u, JSON.stringify(classifyTags(u)));
    const existing = db.prepare('SELECT id FROM fr_models WHERE provider = ?').all(providerId);
    const off = db.prepare('UPDATE fr_models SET active = 0 WHERE id = ?');
    for (const row of existing) if (!keepIds.has(row.id)) off.run(row.id);
    return list.length;
  }
  function allModels({activeOnly = true} = {}) {
    const rows = activeOnly
      ? db.prepare('SELECT * FROM fr_models WHERE active = 1 ORDER BY provider, upstream_id').all()
      : db.prepare('SELECT * FROM fr_models ORDER BY provider, upstream_id').all();
    return rows.map(r => {
      const def = PROVIDER_BY_ID.get(r.provider);
      let tags = ['auto']; try { tags = JSON.parse(r.tags); } catch {}
      return {
        id: r.id, provider: r.provider, providerName: def?.name ?? r.provider, tier: def?.tier ?? 'byok',
        upstreamId: r.upstream_id, tags, active: r.active === 1, healthy: r.healthy === 1,
        latencyMs: r.latency_ms ?? null, checkedAt: r.checked_at || 0, cooldownUntil: r.cooldown_until || 0,
        requests: r.requests, failures: r.failures, lastError: r.last_error || '',
      };
    });
  }
  function recordModelResult(modelId, {ok, latencyMs = null, cooldownUntil = 0, healthy, error = '', checkedAt}) {
    if (ok) {
      db.prepare(`UPDATE fr_models SET requests = requests + 1, healthy = 1, cooldown_until = 0, last_error = '',
        latency_ms = COALESCE(?, latency_ms), checked_at = COALESCE(?, checked_at) WHERE id = ?`)
        .run(latencyMs, checkedAt ?? null, modelId);
    } else {
      db.prepare(`UPDATE fr_models SET failures = failures + 1,
        healthy = CASE WHEN ? IS NOT NULL THEN ? ELSE healthy END,
        cooldown_until = MAX(cooldown_until, ?), last_error = ?,
        checked_at = COALESCE(?, checked_at) WHERE id = ?`)
        .run(healthy === undefined ? null : healthy ? 1 : 0, healthy ? 1 : 0, cooldownUntil, String(error).slice(0, 160), checkedAt ?? null, modelId);
    }
  }

  return {
    settings, updateSettings, incMeta,
    allProviders, providerRow, setProvider,
    addKeys, removeKey, keysOf, recordKeyResult,
    replaceProviderModels, allModels, recordModelResult,
  };
}

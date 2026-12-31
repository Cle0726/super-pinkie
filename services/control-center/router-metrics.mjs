// 路由层请求成功/失败分列持久化统计（存入 console.db）：
// 解决 New-API 仅记录成功计费日志 (type=2)、缺少失败请求明细与成功率趋势的问题。
// 只保存脱敏元数据（模型、状态码、耗时、链路与中文原因），绝不落盘 API Key 或请求正文。

const CN_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 86_400_000;

export function isoDay(ms) {
  return new Date(ms + CN_OFFSET_MS).toISOString().slice(0, 10);
}

export function shortDay(iso) {
  return String(iso || '').slice(5, 10);
}

export function prepareRouterMetrics(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS router_stats_daily (
      day TEXT PRIMARY KEY,
      ok_count INTEGER NOT NULL DEFAULT 0,
      failover_ok_count INTEGER NOT NULL DEFAULT 0,
      fail_count INTEGER NOT NULL DEFAULT 0,
      client_abort_count INTEGER NOT NULL DEFAULT 0,
      upstream_fail_attempts INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS router_request_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      day TEXT NOT NULL,
      token_scope TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL,
      requested_model TEXT NOT NULL,
      served_model TEXT NOT NULL DEFAULT '',
      ok INTEGER NOT NULL,
      failover INTEGER NOT NULL DEFAULT 0,
      status INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 1,
      reason TEXT NOT NULL DEFAULT '',
      chain TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_router_req_logs_ok_id ON router_request_logs (ok, id DESC);
    CREATE INDEX IF NOT EXISTS idx_router_req_logs_day ON router_request_logs (day);
  `);
}

export function summarizeFailureReason({status = 0, reason = '', bodyText = ''} = {}) {
  const combined = `${reason || ''} ${bodyText || ''}`.trim();
  if (/invalid token|无效的令牌|未提供令牌|token.*expired|unauthorized token/i.test(combined)) return '用户密钥无效或已过期';
  if (/insufficient_user_quota|用户额度|余额不足|remain_quota/i.test(combined)) return '用户额度不足';
  if (/context_length_exceeded|context length|too many tokens|maximum context|上下文|超出.*长度/i.test(combined)) return '上下文超长';
  if (/not configured for group|no permission|无权|not allowed/i.test(combined)) return '当前档位无权使用该模型';
  if (/primary_cooldown/i.test(combined)) return '主模型冷却中（已秒切备模）';
  if (/vision_unsupported/i.test(combined)) return '原模型不支持看图（已自动切可看图模型）';
  if (/tool_unsupported|tools_unsupported|does not support tool|node count exceeded|too many tools/i.test(combined)) return '上游不支持工具或工具数超限（已自动切备模）';
  if (/developer_role|role must be one of/i.test(combined)) return '上游不兼容 developer 角色（已自动转为 system）';
  if (/upstream_compat/i.test(combined)) return '上游参数不兼容（已自动切备模）';
  if (/idle_timeout|回答中途断线|stream_error/i.test(combined)) return '流式回答中途断线';
  if (/首字超时|响应超时|timeout|timed out|deadline/i.test(combined) || status === 504) return '上游响应超时';
  if (/429|rate.?limit|cooling|too many requests|限流/i.test(combined) || status === 429) return '上游限流（429）';
  if (/usage.?limit|quota|insufficient|credit|积分|额度用完/i.test(combined) || status === 402) return '上游渠道额度不足';
  if (/invalid_grant|sign in again|401|unauthori/i.test(combined) || status === 401) return '上游鉴权失效（401）';
  if (/空返回|空内容|empty_stream/i.test(combined)) return '上游返回空内容';
  if (/假 200|首包返回错误/i.test(combined)) return '上游返回错误体';
  if (/connection|refused|fetch failed|econn|network|连接中断|读取中断/i.test(combined)) return '上游网络连不上';
  const clean = String(reason || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return clean || (status ? `HTTP ${status} 失败` : '请求失败');
}

export function createRouterMetrics(db, {now = Date.now, keepLogs = 5000, keepDays = 30} = {}) {
  prepareRouterMetrics(db);
  const upsertDaily = db.prepare(`
    INSERT INTO router_stats_daily (day, ok_count, failover_ok_count, fail_count, client_abort_count, upstream_fail_attempts, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET
      ok_count = ok_count + excluded.ok_count,
      failover_ok_count = failover_ok_count + excluded.failover_ok_count,
      fail_count = fail_count + excluded.fail_count,
      client_abort_count = client_abort_count + excluded.client_abort_count,
      upstream_fail_attempts = upstream_fail_attempts + excluded.upstream_fail_attempts,
      updated_at = excluded.updated_at
  `);
  const insertLog = db.prepare(`
    INSERT INTO router_request_logs (at, day, token_scope, path, requested_model, served_model, ok, failover, status, latency_ms, attempts, reason, chain)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const pruneDailyStmt = db.prepare('DELETE FROM router_stats_daily WHERE day < ?');
  const pruneLogsStmt = db.prepare('DELETE FROM router_request_logs WHERE id <= (SELECT COALESCE(MAX(id), 0) - ? FROM router_request_logs)');

  let writes = 0;
  function maybePrune(ts) {
    if (++writes % 200 !== 0) return;
    try {
      pruneDailyStmt.run(isoDay(ts - keepDays * DAY_MS));
      pruneLogsStmt.run(keepLogs);
    } catch {}
  }

  function recordSuccess({
    path = '/v1/chat/completions',
    requestedModel = '',
    servedModel = '',
    failover = false,
    status = 200,
    latencyMs = 0,
    attempts = 1,
    upstreamFails = 0,
    tokenScope = '',
    chain = [],
    reason = '',
  } = {}) {
    const ts = now();
    const day = isoDay(ts);
    const fo = failover ? 1 : 0;
    const upFails = Math.max(0, Math.round(Number(upstreamFails) || 0));
    try {
      upsertDaily.run(day, 1, fo, 0, 0, upFails, ts);
      insertLog.run(
        ts, day, String(tokenScope || '').slice(0, 24), String(path || '').slice(0, 64),
        String(requestedModel || '').slice(0, 120), String(servedModel || requestedModel || '').slice(0, 120),
        1, fo, Math.round(Number(status) || 200), Math.max(0, Math.round(Number(latencyMs) || 0)),
        Math.max(1, Math.round(Number(attempts) || 1)),
        fo ? summarizeFailureReason({reason}).slice(0, 140) : '',
        (Array.isArray(chain) ? chain.join('->') : String(chain || '')).slice(0, 240),
      );
      maybePrune(ts);
    } catch {}
  }

  function recordFailure({
    path = '/v1/chat/completions',
    requestedModel = '',
    servedModel = '',
    status = 502,
    latencyMs = 0,
    attempts = 1,
    upstreamFails = 0,
    tokenScope = '',
    chain = [],
    reason = '',
    bodyText = '',
    clientAbort = false,
  } = {}) {
    const ts = now();
    const day = isoDay(ts);
    const upFails = Math.max(0, Math.round(Number(upstreamFails) || 0));
    try {
      if (clientAbort) {
        upsertDaily.run(day, 0, 0, 0, 1, upFails, ts);
        return;
      }
      const cleanReason = summarizeFailureReason({status, reason, bodyText});
      upsertDaily.run(day, 0, 0, 1, 0, upFails, ts);
      insertLog.run(
        ts, day, String(tokenScope || '').slice(0, 24), String(path || '').slice(0, 64),
        String(requestedModel || '').slice(0, 120), String(servedModel || '').slice(0, 120),
        0, 0, Math.round(Number(status) || 502), Math.max(0, Math.round(Number(latencyMs) || 0)),
        Math.max(1, Math.round(Number(attempts) || 1)),
        cleanReason,
        (Array.isArray(chain) ? chain.join('->') : String(chain || '')).slice(0, 240),
      );
      maybePrune(ts);
    } catch {}
  }

  function summary({days = 7, recentLimit = 15} = {}) {
    const span = Math.max(1, Math.min(30, Math.round(Number(days) || 7)));
    const ts = now();
    const isos = [];
    for (let i = span - 1; i >= 0; i--) isos.push(isoDay(ts - i * DAY_MS));
    const since = isos[0];

    const byDay = new Map();
    for (const row of db.prepare('SELECT day, ok_count, failover_ok_count, fail_count, client_abort_count, upstream_fail_attempts FROM router_stats_daily WHERE day >= ?').all(since)) {
      byDay.set(row.day, row);
    }

    const rateOf = (ok, fail) => (ok + fail > 0 ? Math.round(ok / (ok + fail) * 1000) / 10 : null);
    const series = isos.map(iso => {
      const r = byDay.get(iso);
      const ok = Number(r?.ok_count) || 0;
      const failoverOk = Number(r?.failover_ok_count) || 0;
      const fail = Number(r?.fail_count) || 0;
      const clientAbort = Number(r?.client_abort_count) || 0;
      const upstreamFailAttempts = Number(r?.upstream_fail_attempts) || 0;
      return {
        iso,
        day: shortDay(iso),
        ok,
        directOk: Math.max(0, ok - failoverOk),
        failoverOk,
        fail,
        clientAbort,
        total: ok + fail,
        successRate: rateOf(ok, fail),
        upstreamFailAttempts,
      };
    });

    const today = series.at(-1);
    const sum = series.reduce((a, d) => ({
      ok: a.ok + d.ok,
      directOk: a.directOk + d.directOk,
      failoverOk: a.failoverOk + d.failoverOk,
      fail: a.fail + d.fail,
      clientAbort: a.clientAbort + d.clientAbort,
      upstreamFailAttempts: a.upstreamFailAttempts + d.upstreamFailAttempts,
    }), {ok: 0, directOk: 0, failoverOk: 0, fail: 0, clientAbort: 0, upstreamFailAttempts: 0});
    const total7d = {...sum, total: sum.ok + sum.fail, successRate: rateOf(sum.ok, sum.fail)};

    const topFailures = db.prepare(`
      SELECT requested_model AS model,
             COUNT(*) AS fail_count,
             MAX(at) AS last_at,
             (SELECT r2.reason FROM router_request_logs r2
              WHERE r2.ok = 0 AND r2.day >= ? AND r2.requested_model = router_request_logs.requested_model
              ORDER BY r2.id DESC LIMIT 1) AS last_reason,
             (SELECT r2.status FROM router_request_logs r2
              WHERE r2.ok = 0 AND r2.day >= ? AND r2.requested_model = router_request_logs.requested_model
              ORDER BY r2.id DESC LIMIT 1) AS last_status
      FROM router_request_logs
      WHERE ok = 0 AND day >= ?
      GROUP BY requested_model
      ORDER BY fail_count DESC, last_at DESC
      LIMIT 6
    `).all(since, since, since).map(r => ({
      model: r.model,
      failCount: Number(r.fail_count) || 0,
      lastAt: Number(r.last_at) || 0,
      lastStatus: Number(r.last_status) || 0,
      lastReason: r.last_reason || '',
    }));

    const recentFailures = db.prepare(`
      SELECT id, at, path, requested_model, served_model, status, latency_ms, attempts, reason, chain
      FROM router_request_logs
      WHERE ok = 0
      ORDER BY id DESC
      LIMIT ?
    `).all(Math.max(1, Math.min(50, Math.round(Number(recentLimit) || 15)))).map(r => ({
      id: r.id,
      at: r.at,
      path: r.path,
      model: r.requested_model,
      servedModel: r.served_model || '',
      status: r.status,
      latencyMs: r.latency_ms,
      attempts: r.attempts,
      reason: r.reason || '',
      chain: r.chain || '',
    }));

    return {days: series, today, total7d, topFailures, recentFailures};
  }

  function logs({before = 0, ok = null, limit = 50} = {}) {
    const cap = Math.max(1, Math.min(100, Math.round(Number(limit) || 50)));
    const cur = Math.max(0, Math.round(Number(before) || 0));
    const where = [];
    const args = [];
    if (ok === 0 || ok === 1) { where.push('ok = ?'); args.push(ok); }
    if (cur > 0) { where.push('id < ?'); args.push(cur); }
    const sql = `SELECT id, at, path, requested_model, served_model, ok, failover, status, latency_ms, attempts, reason, chain
                 FROM router_request_logs${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY id DESC LIMIT ?`;
    const rows = db.prepare(sql).all(...args, cap + 1);
    const page = rows.slice(0, cap);
    return {
      items: page.map(r => ({
        id: r.id,
        at: r.at,
        path: r.path,
        model: r.requested_model,
        servedModel: r.served_model || r.requested_model,
        ok: r.ok === 1,
        failover: r.failover === 1,
        status: r.status,
        seconds: Math.round((Number(r.latency_ms) || 0) / 100) / 10,
        latencyMs: r.latency_ms,
        attempts: r.attempts,
        reason: r.reason || '',
        chain: r.chain || '',
      })),
      next: rows.length > cap ? page.at(-1).id : null,
    };
  }

  return {recordSuccess, recordFailure, summary, logs};
}

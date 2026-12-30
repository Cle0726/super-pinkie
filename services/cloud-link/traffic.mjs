// 远程控制电脑（手机 <-> 电脑）每日流量统计：
// 在 /data/link.db 中按北京时间自然日累计转发字节数、会话数与活跃用户数，
// 内存聚合、定时批量落盘，不影响 WebSocket 实时转发性能，且不记录任何通信内容。

const CN_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 86_400_000;

export function isoDay(ms) {
  return new Date(ms + CN_OFFSET_MS).toISOString().slice(0, 10);
}

export function shortDay(iso) {
  return String(iso || '').slice(5, 10);
}

export function prepareTraffic(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS remote_traffic_daily (
      day TEXT PRIMARY KEY,
      host_to_phone_bytes INTEGER NOT NULL DEFAULT 0,
      phone_to_host_bytes INTEGER NOT NULL DEFAULT 0,
      sessions INTEGER NOT NULL DEFAULT 0,
      frames INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS remote_traffic_users (
      day TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      host_to_phone_bytes INTEGER NOT NULL DEFAULT 0,
      phone_to_host_bytes INTEGER NOT NULL DEFAULT 0,
      sessions INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_remote_traffic_users_day ON remote_traffic_users (day);
  `);
}

export function createTrafficRecorder(db, {now = Date.now, flushMs = 5000, keepDays = 90} = {}) {
  prepareTraffic(db);
  const upsertDaily = db.prepare(`
    INSERT INTO remote_traffic_daily (day, host_to_phone_bytes, phone_to_host_bytes, sessions, frames, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET
      host_to_phone_bytes = host_to_phone_bytes + excluded.host_to_phone_bytes,
      phone_to_host_bytes = phone_to_host_bytes + excluded.phone_to_host_bytes,
      sessions = sessions + excluded.sessions,
      frames = frames + excluded.frames,
      updated_at = excluded.updated_at
  `);
  const upsertUser = db.prepare(`
    INSERT INTO remote_traffic_users (day, user_id, host_to_phone_bytes, phone_to_host_bytes, sessions)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(day, user_id) DO UPDATE SET
      host_to_phone_bytes = host_to_phone_bytes + excluded.host_to_phone_bytes,
      phone_to_host_bytes = phone_to_host_bytes + excluded.phone_to_host_bytes,
      sessions = sessions + excluded.sessions
  `);
  const pruneDaily = db.prepare('DELETE FROM remote_traffic_daily WHERE day < ?');
  const pruneUsers = db.prepare('DELETE FROM remote_traffic_users WHERE day < ?');

  const pendingDaily = new Map();
  const pendingUsers = new Map();
  let lastPruneDay = '';

  function dailyBucket(day) {
    let b = pendingDaily.get(day);
    if (!b) { b = {down: 0, up: 0, sessions: 0, frames: 0}; pendingDaily.set(day, b); }
    return b;
  }

  function userBucket(day, userId) {
    const uid = Number(userId) || 0;
    if (uid <= 0) return null;
    const key = `${day}:${uid}`;
    let b = pendingUsers.get(key);
    if (!b) { b = {day, userId: uid, down: 0, up: 0, sessions: 0}; pendingUsers.set(key, b); }
    return b;
  }

  function flush() {
    if (!pendingDaily.size && !pendingUsers.size) return;
    const ts = now();
    const dailyEntries = [...pendingDaily.entries()];
    const userEntries = [...pendingUsers.values()];
    pendingDaily.clear();
    pendingUsers.clear();
    try {
      db.exec('BEGIN');
      for (const [day, b] of dailyEntries) {
        upsertDaily.run(day, b.down, b.up, b.sessions, b.frames, ts);
      }
      for (const u of userEntries) {
        upsertUser.run(u.day, u.userId, u.down, u.up, u.sessions);
      }
      const today = isoDay(ts);
      if (today !== lastPruneDay) {
        const cutoff = isoDay(ts - keepDays * DAY_MS);
        pruneDaily.run(cutoff);
        pruneUsers.run(cutoff);
        lastPruneDay = today;
      }
      db.exec('COMMIT');
    } catch {
      try { db.exec('ROLLBACK'); } catch {}
      // 数据库短暂锁忙时保留增量，下一次 flush 重试不丢流量
      for (const [day, b] of dailyEntries) {
        const cur = dailyBucket(day);
        cur.down += b.down; cur.up += b.up; cur.sessions += b.sessions; cur.frames += b.frames;
      }
      for (const u of userEntries) {
        const cur = userBucket(u.day, u.userId);
        if (cur) { cur.down += u.down; cur.up += u.up; cur.sessions += u.sessions; }
      }
    }
  }

  function recordSession(userId) {
    const day = isoDay(now());
    dailyBucket(day).sessions += 1;
    const ub = userBucket(day, userId);
    if (ub) ub.sessions += 1;
    flush();
  }

  function recordHostToPhone(userId, byteLength) {
    const bytes = Math.max(0, Number(byteLength) || 0);
    const day = isoDay(now());
    const d = dailyBucket(day);
    d.down += bytes;
    d.frames += 1;
    const ub = userBucket(day, userId);
    if (ub) ub.down += bytes;
  }

  function recordPhoneToHost(userId, byteLength) {
    const bytes = Math.max(0, Number(byteLength) || 0);
    const day = isoDay(now());
    const d = dailyBucket(day);
    d.up += bytes;
    d.frames += 1;
    const ub = userBucket(day, userId);
    if (ub) ub.up += bytes;
  }

  const timer = flushMs > 0 ? setInterval(flush, flushMs) : null;
  timer?.unref?.();

  function close() {
    if (timer) clearInterval(timer);
    flush();
  }

  return {recordSession, recordHostToPhone, recordPhoneToHost, flush, close};
}

export function readRemoteTraffic(db, {days = 7, now = Date.now} = {}) {
  const span = Math.max(1, Math.min(30, Math.round(Number(days) || 7)));
  const ts = now();
  const isos = [];
  for (let i = span - 1; i >= 0; i--) isos.push(isoDay(ts - i * DAY_MS));
  const since = isos[0];

  const byDay = new Map();
  const usersByDay = new Map();
  let topUsers = [];
  let activeWindowUsers = 0;

  try {
    prepareTraffic(db);
    for (const row of db.prepare('SELECT day, host_to_phone_bytes, phone_to_host_bytes, sessions, frames FROM remote_traffic_daily WHERE day >= ?').all(since)) {
      byDay.set(row.day, row);
    }
    for (const row of db.prepare('SELECT day, COUNT(DISTINCT user_id) AS cnt FROM remote_traffic_users WHERE day >= ? GROUP BY day').all(since)) {
      usersByDay.set(row.day, Number(row.cnt) || 0);
    }
    activeWindowUsers = Number(db.prepare('SELECT COUNT(DISTINCT user_id) AS cnt FROM remote_traffic_users WHERE day >= ?').get(since)?.cnt) || 0;
    topUsers = db.prepare(`
      SELECT user_id,
             SUM(host_to_phone_bytes) AS down_bytes,
             SUM(phone_to_host_bytes) AS up_bytes,
             SUM(sessions) AS sessions
      FROM remote_traffic_users
      WHERE day >= ?
      GROUP BY user_id
      ORDER BY (SUM(host_to_phone_bytes) + SUM(phone_to_host_bytes)) DESC, SUM(sessions) DESC
      LIMIT 6
    `).all(since).map(r => {
      const downBytes = Number(r.down_bytes) || 0;
      const upBytes = Number(r.up_bytes) || 0;
      return {
        userId: Number(r.user_id),
        downBytes,
        upBytes,
        totalBytes: downBytes + upBytes,
        sessions: Number(r.sessions) || 0,
      };
    });
  } catch {}

  const series = isos.map(iso => {
    const row = byDay.get(iso);
    const downBytes = Number(row?.host_to_phone_bytes) || 0;
    const upBytes = Number(row?.phone_to_host_bytes) || 0;
    return {
      iso,
      day: shortDay(iso),
      downBytes,
      upBytes,
      totalBytes: downBytes + upBytes,
      sessions: Number(row?.sessions) || 0,
      frames: Number(row?.frames) || 0,
      activeUsers: usersByDay.get(iso) || 0,
    };
  });

  const today = series.at(-1);
  const total7d = series.reduce((acc, d) => ({
    downBytes: acc.downBytes + d.downBytes,
    upBytes: acc.upBytes + d.upBytes,
    totalBytes: acc.totalBytes + d.totalBytes,
    sessions: acc.sessions + d.sessions,
    frames: acc.frames + d.frames,
    activeUsers: activeWindowUsers,
  }), {downBytes: 0, upBytes: 0, totalBytes: 0, sessions: 0, frames: 0, activeUsers: activeWindowUsers});

  return {days: series, today, total7d, topUsers};
}

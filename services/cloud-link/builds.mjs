// 每台登记过的设备现在用的是哪一版碧琪。只记录：不影响登录、密钥和会员，谁也不拦。
// 内容是设备自己报的，能伪造，只能当参考。
//
//   POST /build   {version, commit, manifest, channel}   凭设备凭证；同一版只留一行，更新最后一次的时间
//
// 汇总（在容器里）：node services/cloud-link/builds.mjs report
import {pathToFileURL} from 'node:url';

const KEEP = 5; // 一台设备留最近几版

export function createBuilds({db, now = Date.now}) {
  db.exec(`CREATE TABLE IF NOT EXISTS builds (device_id TEXT NOT NULL, user_id INTEGER NOT NULL, platform TEXT NOT NULL, version TEXT NOT NULL,
    commit_id TEXT NOT NULL, manifest TEXT NOT NULL, channel TEXT NOT NULL, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    PRIMARY KEY (device_id, version, commit_id, manifest, channel))`);
  const save = db.prepare(`INSERT INTO builds VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (device_id, version, commit_id, manifest, channel) DO UPDATE SET last_at = excluded.last_at`);
  const trim = db.prepare(`DELETE FROM builds WHERE device_id = ? AND rowid NOT IN
    (SELECT rowid FROM builds WHERE device_id = ? ORDER BY last_at DESC, rowid DESC LIMIT ${KEEP})`);
  const drop = db.prepare('DELETE FROM builds WHERE device_id = ?');
  const match = (value, shape) => (typeof value === 'string' && shape.test(value) ? value : '');
  return {
    record(device, body) {
      const at = now();
      save.run(device.id, device.user_id, device.platform, match(body.version, /^[\w.+-]{1,32}$/), match(body.commit, /^[0-9a-f]{40}$/),
        match(body.manifest, /^[0-9a-f]{64}$/), match(body.channel, /^[a-z]{1,16}$/), at, at);
      trim.run(device.id, device.id);
      return {ok: true};
    },
    forget: id => { drop.run(id); },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {DatabaseSync} = await import('node:sqlite');
  const db = new DatabaseSync(process.env.LINK_DB || '/data/link.db', {readOnly: true});
  const rows = db.prepare(`SELECT version, commit_id, manifest, channel, platform, COUNT(*) AS devices, MAX(last_at) AS last_at
    FROM builds GROUP BY version, commit_id, manifest, channel, platform ORDER BY last_at DESC`).all();
  console.table(rows.map(row => ({版本: row.version, 渠道: row.channel, 平台: row.platform, 设备: row.devices, 提交: row.commit_id.slice(0, 9),
    清单: row.manifest.slice(0, 12), 最后一次: new Date(row.last_at).toISOString()})));
  db.close();
}

const HOUR = 3600e3, DAY = 24 * HOUR;

export const money = (n) => '$' + (Number(n) || 0).toFixed(2);
export const int = (n) => (Number(n) || 0).toLocaleString('en-US');
export const short = (n) => {
  n = Number(n) || 0;
  if (n >= 1e8) return (n / 1e8).toFixed(1) + ' 亿';
  if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + ' 万';
  return int(n);
};
export const bytes = (n) => {
  const v = Math.max(0, Number(n) || 0);
  if (v === 0) return '0 B';
  if (v < 1024) return `${Math.round(v)} B`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(v < 10 * 1024 ? 1 : 0)} KB`;
  if (v < 1024 ** 3) return `${(v / 1024 ** 2).toFixed(v < 100 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(v / 1024 ** 3).toFixed(2)} GB`;
};
export const pct = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : `${Number(n).toFixed(1).replace(/\.0$/, '')}%`);
const pad = (n) => String(n).padStart(2, '0');
export const clock = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const date = (t) => {
  const d = new Date(t);
  const md = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()} 年 ${md}`;
};
export const stamp = (t) => {
  if (!t) return '—';
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString() ? clock(t) : `${d.getMonth() + 1}-${pad(d.getDate())} ${clock(t)}`;
};
// 恢复时间总带日期
export const when = (t) => { const d = new Date(t); return `${d.getMonth() + 1}-${pad(d.getDate())} ${clock(t)}`; };
// 过去的时间：刚刚 / 5 分钟前
export const ago = (t) => {
  if (!t) return '从未';
  const s = Date.now() - t;
  if (s < 90e3) return '刚刚';
  if (s < HOUR) return `${Math.round(s / 60e3)} 分钟前`;
  if (s < DAY) return `${Math.round(s / HOUR)} 小时前`;
  if (s < 60 * DAY) return `${Math.round(s / DAY)} 天前`;
  return date(t);
};
// 将来的时间：2 小时 5 分后
export const until = (t) => {
  if (!t) return '—';
  const s = t - Date.now();
  if (s <= 0) return '现在';
  if (s < HOUR) return `${Math.max(1, Math.round(s / 60e3))} 分钟后`;
  if (s < DAY) { const h = Math.floor(s / HOUR), m = Math.round((s % HOUR) / 60e3); return m && h < 6 ? `${h} 小时 ${m} 分后` : `${h} 小时后`; }
  return `${Math.round(s / DAY)} 天后`;
};
export const inputDate = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// 服务：健康状态、主机资源、控制电脑每日远程流量、请求成功/失败分列统计。
import { api } from '../api.js';
import { h, s, icon, load, empty } from '../ui.js';
import { measure } from '../measure.js';
import { ago, stamp, int, bytes, pct } from '../fmt.js';

const lasted = (t) => {
  const m = Math.max(1, Math.round((Date.now() - t) / 60e3));
  return m < 60 ? `${m} 分钟` : m < 48 * 60 ? `${Math.round(m / 60)} 小时` : `${Math.round(m / 1440)} 天`;
};

const gauge = (name, percent) => h('div', { class: 'host-item' },
  h('p', null, h('span', null, name), h('strong', null, percent === null ? '—' : `${Math.round(percent)}%`)),
  measure(percent, { label: `${name}已用`, off: percent === null }),
);

const kpi = (label, value, sub, cls = '') => h('div', { class: `svc-kpi${cls ? ` ${cls}` : ''}` },
  h('span', { class: 'svc-kpi-label' }, label),
  h('strong', { class: 'svc-kpi-val' }, value),
  sub && h('small', { class: 'svc-kpi-sub' }, sub),
);

function trafficChart(days) {
  const W = 640, H = 228, base = 192, max = Math.max(...days.map((d) => d.totalBytes), 1024);
  const step = W / days.length, bar = Math.min(44, step * 0.5);
  const hatch = s('pattern', { id: 'svc-traffic-hatch', width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
    s('line', { x1: '0', y1: '0', x2: '0', y2: '6', class: 'hatch-line-info' }));
  const svg = s('svg', {
    viewBox: `0 0 ${W} ${H}`, class: 'week svc-chart', role: 'img',
    'aria-label': '近 7 天控制电脑远程流量：' + days.map((d) => `${d.day} ${bytes(d.totalBytes)}`).join('，'),
  }, s('defs', null, hatch));
  days.forEach((d, i) => {
    const x = i * step + (step - bar) / 2;
    const tall = d.totalBytes > 0 ? Math.max(4, (d.totalBytes / max) * (base - 46)) : 2;
    const y = base - tall;
    const upTall = d.totalBytes > 0 && d.upBytes > 0 ? Math.max(2, Math.round(tall * (d.upBytes / d.totalBytes))) : 0;
    const today = i === days.length - 1;
    const g = s('g', { class: `bar traffic-bar${today ? ' today' : ''}${d.totalBytes === 0 ? ' zero' : ''}` },
      s('title', null, `${d.iso}　总流量 ${bytes(d.totalBytes)}（电脑→手机 ${bytes(d.downBytes)} · 手机→电脑 ${bytes(d.upBytes)}）　会话 ${int(d.sessions)} 次　活跃 ${int(d.activeUsers)} 人`),
      s('rect', { x, y, width: bar, height: tall, ...(today ? { class: 'bar-fill-info' } : { fill: 'url(#svc-traffic-hatch)', class: 'bar-stroke-info' }) }),
    );
    if (upTall > 0 && upTall < tall) {
      g.append(s('rect', { x, y, width: bar, height: upTall, class: 'bar-up-slice' }));
    }
    g.append(
      s('line', { x1: x - 3, x2: x + bar + 3, y1: y, y2: y, class: 'cap-info' }),
      s('text', { x: x + bar / 2, y: y - 9, class: 'value svc-val' }, d.totalBytes > 0 ? bytes(d.totalBytes) : '0'),
      s('text', { x: x + bar / 2, y: base + 22, class: 'day' }, today ? '今天' : d.day),
    );
    svg.append(g);
  });
  svg.append(
    s('line', { x1: '0', x2: W, y1: base, y2: base, class: 'ground' }),
    s('line', { x1: '0', x2: W, y1: base + 4, y2: base + 4, class: 'ground' }),
  );
  return svg;
}

function requestChart(days) {
  const W = 640, H = 232, base = 194;
  const max = Math.max(...days.map((d) => Math.max(d.ok, d.fail)), 1);
  const step = W / days.length, bar = Math.min(22, step * 0.28), gap = 4;
  const okHatch = s('pattern', { id: 'svc-ok-hatch', width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
    s('line', { x1: '0', y1: '0', x2: '0', y2: '6', class: 'hatch-line-ok' }));
  const failHatch = s('pattern', { id: 'svc-fail-hatch', width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-45)' },
    s('line', { x1: '0', y1: '0', x2: '0', y2: '6', class: 'hatch-line-bad' }));
  const svg = s('svg', {
    viewBox: `0 0 ${W} ${H}`, class: 'week svc-chart', role: 'img',
    'aria-label': '近 7 天请求成功与失败：' + days.map((d) => `${d.day} 成功 ${d.ok} 失败 ${d.fail}`).join('，'),
  }, s('defs', null, okHatch, failHatch));
  days.forEach((d, i) => {
    const cx = i * step + step / 2;
    const xOk = cx - bar - gap / 2;
    const xFail = cx + gap / 2;
    const hOk = d.ok > 0 ? Math.max(5, (d.ok / max) * (base - 48)) : 2;
    // 哪怕成功几百次里只有 1 次失败，也要在图上清晰可见
    const hFail = d.fail > 0 ? Math.max(7, (d.fail / max) * (base - 48)) : 2;
    const yOk = base - hOk, yFail = base - hFail;
    const today = i === days.length - 1;
    const tip = `${d.iso}　成功 ${int(d.ok)}（直连 ${int(d.directOk)} · 降级救回 ${int(d.failoverOk)}）　失败 ${int(d.fail)}　成功率 ${pct(d.successRate)}${d.clientAbort ? `　用户中止 ${int(d.clientAbort)}` : ''}`;
    svg.append(s('g', { class: `bar req-bar${today ? ' today' : ''}` },
      s('title', null, tip),
      s('rect', { x: xOk, y: yOk, width: bar, height: hOk, class: d.ok ? (today ? 'bar-fill-ok' : 'bar-stroke-ok') : 'bar-zero', ...(d.ok && !today ? { fill: 'url(#svc-ok-hatch)' } : {}) }),
      s('rect', { x: xFail, y: yFail, width: bar, height: hFail, class: d.fail ? (today ? 'bar-fill-bad' : 'bar-stroke-bad') : 'bar-zero', ...(d.fail && !today ? { fill: 'url(#svc-fail-hatch)' } : {}) }),
      d.ok > 0 && s('text', { x: xOk + bar / 2, y: yOk - 6, class: 'svc-num ok' }, int(d.ok)),
      d.fail > 0 && s('text', { x: xFail + bar / 2, y: yFail - 6, class: 'svc-num bad' }, int(d.fail)),
      s('text', { x: cx, y: base + 22, class: 'day' }, today ? '今天' : d.day),
    ));
  });
  svg.append(
    s('line', { x1: '0', x2: W, y1: base, y2: base, class: 'ground' }),
    s('line', { x1: '0', x2: W, y1: base + 4, y2: base + 4, class: 'ground' }),
  );
  return svg;
}

function remoteTrafficPanel(rt) {
  if (!rt) return null;
  const today = rt.today || { totalBytes: 0, downBytes: 0, upBytes: 0, sessions: 0, frames: 0, activeUsers: 0 };
  const t7 = rt.total7d || { totalBytes: 0, downBytes: 0, upBytes: 0, sessions: 0, activeUsers: 0 };
  const live = rt.live;
  const liveText = live ? `在线电脑 ${int(live.hosts)} 台 · 远程连接 ${int(live.phones)} 路` : '实时连接数同步中';
  const topUsers = rt.topUsers || [];
  const topMax = Math.max(...topUsers.map((u) => u.totalBytes), 1);

  return h('section', { class: 'panel svc-span' },
    h('div', { class: 'svc-panel-head' },
      h('div', null,
        h('h2', null, '控制电脑 · 每日远程流量'),
        h('p', { class: 'faint' }, '仅统计手机远程连回电脑的画面与操控转发流量，不含模型对话。'),
      ),
      h('span', { class: 'svc-pill info' }, liveText),
    ),
    h('div', { class: 'svc-kpis' },
      kpi('今日远程流量', bytes(today.totalBytes), `画面下行 ${bytes(today.downBytes)} · 操控上行 ${bytes(today.upBytes)}`),
      kpi('今日远程会话', `${int(today.sessions)} 次`, `活跃会员 ${int(today.activeUsers)} 人`),
      kpi('近 7 天累计流量', bytes(t7.totalBytes), `下行 ${bytes(t7.downBytes)} · 上行 ${bytes(t7.upBytes)}`),
      kpi('近 7 天远程活跃', `${int(t7.activeUsers)} 人`, `累计连接 ${int(t7.sessions)} 次`),
    ),
    h('div', { class: 'svc-split' },
      h('div', { class: 'svc-chart-box' },
        h('div', { class: 'svc-legend' },
          h('span', null, h('i', { class: 'swatch info' }), '电脑 → 手机（画面 / 回复）'),
          h('span', null, h('i', { class: 'swatch gilt' }), '手机 → 电脑（操控指令）'),
        ),
        rt.days?.length ? trafficChart(rt.days) : empty('暂无远程控制流量记录'),
      ),
      h('div', { class: 'svc-side' },
        h('h3', null, '近 7 天远程流量排行'),
        topUsers.length
          ? h('ol', { class: 'svc-rank' }, topUsers.map((u) => h('li', null,
            h('div', { class: 'leader' },
              h('span', { class: 'clip' }, u.member || `#${u.userId}`),
              h('i', { 'aria-hidden': 'true' }),
              h('strong', null, bytes(u.totalBytes)),
            ),
            h('div', { class: 'thin' },
              h('i', { style: { width: `${Math.max(4, (u.totalBytes / topMax) * 100)}%` } }),
              h('span', null, `${int(u.sessions)} 次 · 下行 ${bytes(u.downBytes)}`),
            ),
          )))
          : empty('近 7 天还没有远程控制电脑流量'),
      ),
    ),
  );
}

function requestHealthPanel(rh) {
  if (!rh) return null;
  const today = rh.today || { total: 0, ok: 0, directOk: 0, failoverOk: 0, fail: 0, clientAbort: 0, successRate: null, upstreamFailAttempts: 0 };
  const t7 = rh.total7d || { total: 0, ok: 0, failoverOk: 0, fail: 0, clientAbort: 0, successRate: null, upstreamFailAttempts: 0 };
  const rateCls = today.successRate === null ? '' : today.successRate >= 95 ? 'ok' : today.successRate >= 85 ? 'warn' : 'bad';
  const topFailures = rh.topFailures || [];
  const recentFailures = rh.recentFailures || [];

  return h('section', { class: 'panel svc-span' },
    h('div', { class: 'svc-panel-head' },
      h('div', null,
        h('h2', null, '请求成功与失败统计'),
        h('p', { class: 'faint' }, '由网关路由层独立记录成功、降级救回与真实失败（不含用户主动取消）。'),
      ),
      h('a', { class: 'btn small', href: '#/logs?kind=failed' }, '查看失败明细', icon('next')),
    ),
    h('div', { class: 'svc-kpis' },
      kpi('今日成功率', pct(today.successRate), `近 7 天 ${pct(t7.successRate)}（共 ${int(t7.total)} 次）`, rateCls),
      kpi('今日成功', int(today.ok), `直连 ${int(today.directOk)} · 降级救回 ${int(today.failoverOk)}`, 'ok'),
      kpi('今日失败', int(today.fail), `近 7 天累计失败 ${int(t7.fail)} 次`, today.fail > 0 ? 'bad' : ''),
      kpi('上游异常切线', int(today.upstreamFailAttempts), `近 7 天 ${int(t7.upstreamFailAttempts)} 次 · 用户中止 ${int(today.clientAbort)}`),
    ),
    h('div', { class: 'svc-chart-wrap' },
      h('div', { class: 'svc-legend' },
        h('span', null, h('i', { class: 'swatch ok' }), '成功请求（含降级救回）'),
        h('span', null, h('i', { class: 'swatch bad' }), '失败请求'),
      ),
      rh.days?.length ? requestChart(rh.days) : empty('暂无请求统计'),
    ),
    h('div', { class: 'svc-split svc-fail-split' },
      h('div', { class: 'svc-side' },
        h('h3', null, '近 7 天高频失败模型'),
        topFailures.length
          ? h('ul', { class: 'svc-fail-models' }, topFailures.map((m) => h('li', null,
            h('div', { class: 'svc-fail-model-top' },
              h('span', { class: 'mono clip' }, m.model),
              h('strong', { class: 'bad' }, `${int(m.failCount)} 次`),
            ),
            h('small', { class: 'faint' }, `${m.lastStatus ? `HTTP ${m.lastStatus} · ` : ''}${m.lastReason || '请求失败'} · ${ago(m.lastAt)}`),
          )))
          : empty('近 7 天没有失败模型'),
      ),
      h('div', { class: 'svc-fail-recent' },
        h('h3', null, '最近失败请求'),
        recentFailures.length
          ? h('div', { class: 'svc-fail-scroll' },
            h('table', { class: 'table svc-fail-table' },
              h('thead', null, h('tr', null, ['时间', '模型', '状态', '原因'].map((t) => h('th', { scope: 'col' }, t)))),
              h('tbody', null, recentFailures.slice(0, 10).map((f) => h('tr', { class: 'failed' },
                h('td', { class: 'time' }, stamp(f.at)),
                h('td', { class: 'mono' }, f.model, f.chain && f.chain !== f.model && h('small', { class: 'faint block' }, f.chain)),
                h('td', { class: 'num' }, h('span', { class: 'bad mono' }, f.status || 'ERR')),
                h('td', { class: 'reason' }, f.reason || '失败'),
              ))),
            ))
          : empty('目前没有失败请求记录'),
      ),
    ),
  );
}

function render({ services: list, host, backupAt, remoteTraffic, requestHealth }) {
  const down = list.filter((x) => !x.ok);
  const stale = !backupAt || Date.now() - backupAt > 36 * 3600e3;
  return [
    h('section', { class: 'panel service-list' },
      list.length
        ? [
          h('h2', { class: down.length ? 'bad' : '' }, down.length ? `${down.length} 项异常` : '全部正常'),
          // 坏的排前面
          h('ul', null, list.slice().sort((a, b) => a.ok - b.ok).map((x) => h('li', null,
            h('div', null, h('strong', null, x.name), x.detail && h('small', null, x.detail)),
            h('span', { class: `state-dot ${x.ok ? 'ready' : 'expired'}` }, x.ok ? '正常' : '异常', x.since ? ` ${lasted(x.since)}` : ''),
          ))),
        ]
        : empty('没有服务'),
    ),
    h('section', { class: 'panel machine' },
      h('h2', null, '服务器'),
      h('div', null,
        gauge('硬盘', host.diskPercent),
        gauge('内存', host.memoryPercent),
        h('p', { class: `backup${stale ? ' bad' : ''}` }, h('span', null, '上次备份'), h('strong', null, backupAt ? ago(backupAt) : '没有备份'), backupAt && h('small', null, stamp(backupAt))),
      ),
    ),
    remoteTrafficPanel(remoteTraffic),
    requestHealthPanel(requestHealth),
  ];
}

export function services(host, { alive }) {
  const body = h('div', { class: 'service-grid' });
  host.append(h('div', { class: 'page-head' }, h('h1', null, '服务')), body);
  const reload = load(body, () => api.get('services'), render, alive);
  const timer = setInterval(() => { if (!document.hidden) reload(true); }, 30e3);
  return { dispose: () => clearInterval(timer) };
}

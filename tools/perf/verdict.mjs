// 把量到的数字和上限比一比，用大白话写出结果。纯计算，不碰浏览器，测试直接喂数字。
import fs from 'node:fs';

const RULES_PAGE = new URL('../../docs/NO-LAG.md', import.meta.url);
const LIMITS = new URL('./limits.json', import.meta.url);

// 规矩只写在 docs/NO-LAG.md 的表里，这里读出来用，免得两处说法不一样。
export function readRules(page = fs.readFileSync(RULES_PAGE, 'utf8')) {
  const rules = {};
  for (const row of page.matchAll(/^\| (\d) \| (.+?) \| (.+?) \| (.+?) \|$/gm)) rules[row[1]] = {bad: row[2], good: row[3]};
  return rules;
}
export const readLimits = () => JSON.parse(fs.readFileSync(LIMITS, 'utf8')).limits;

const PHASES = {
  open: {when: '打开长对话', per: '', by: () => 1},
  idle: {when: '打开后放着不动', per: '每秒', by: (p) => p.seconds},
  type: {when: '打字', per: '每个字', by: (p, plan) => plan.keys},
  steps: {when: '跑命令（50 步以后）', per: '每步', by: (p, plan) => plan.steps},
  reply: {when: '写长回复', per: '每段字', by: (p, plan) => plan.pieces},
  after: {when: '活干完以后', per: '每秒', by: (p) => p.seconds},
  hidden: {when: '窗口藏起来', per: '每秒', by: (p) => p.seconds},
};
const KINDS = {
  files: {what: '加载文件', unit: '个', rule: 6},
  megabytes: {what: '加载文件总大小', unit: 'MB', rule: 6, value: (p) => p.bytes / 1e6},
  styled: {what: '重算样式的元素', unit: '个', rule: 2},
  built: {what: '新画的元素', unit: '个', rule: 1, top: 'built'},
  forced: {what: '逼页面当场排版', unit: '次', rule: 3, top: 'forced'},
  lookups: {what: '查找页面元素', unit: '次', rule: 4, top: 'lookups'},
  frames: {what: '逐帧动画', unit: '次', rule: 5, top: 'frames'},
  timers: {what: '定时器', unit: '次', rule: 5, top: 'timers'},
  restyles: {what: '重算样式', unit: '次', rule: 5, value: (p) => p.styleRuns},
};

const round = (n) => n >= 100 ? Math.round(n) : Math.round(n * 10) / 10;

export function readings(result) {
  const out = {};
  for (const [name, phase] of Object.entries(PHASES)) {
    const p = result.phases[name];
    if (!p) continue;
    for (const [kind, k] of Object.entries(KINDS)) {
      const raw = k.value ? (kind === 'megabytes' && p.bytes === undefined ? undefined : k.value(p)) : p[kind];
      if (raw === undefined) continue;
      out[`${name}.${kind}`] = round(raw / phase.by(p, result.plan));
    }
  }
  return out;
}

export function judge(result, limits = readLimits()) {
  const got = readings(result);
  const rows = Object.entries(limits).map(([id, limit]) => {
    const [name, kind] = id.split('.'), phase = PHASES[name], k = KINDS[kind];
    if (!phase || !k) throw new Error(`limits.json 里的 ${id} 不认识`);
    if (!Number.isFinite(got[id])) throw new Error(`没量到 ${id}`);
    // 只报干得最多的那几个，零头不算。
    const top = k.top ? result.phases[name].top?.[k.top] || [] : [];
    const culprits = top.filter((c) => c.n >= top[0].n / 2).slice(0, 2).map((c) => c.from);
    return {id, text: `${phase.when}：${phase.per}${k.what}`, got: got[id], limit, unit: k.unit, rule: k.rule, over: got[id] > limit, culprits};
  });
  return {rows, over: rows.filter((r) => r.over)};
}

export function report(result, verdict = judge(result), rules = readRules()) {
  const {rows, over} = verdict;
  const lines = [over.length ? `### 变卡了：${over.length} 项超过上限` : '### 没变卡，可以推', ''];
  for (const number of [...new Set(over.map((row) => row.rule))].sort()) {
    const broken = over.filter((row) => row.rule === number), rule = rules[number];
    const from = [...new Set(broken.flatMap((row) => row.culprits))];
    lines.push(`**多半犯了第 ${number} 条**：${rule.bad}`, '', `**改成**：${rule.good}`, '');
    if (from.length) lines.push(`**干得最多的**：${from.map((file) => `\`${file}\``).join('、')}`, '');
    lines.push(...broken.map((row) => `- ${row.text} ${row.got} ${row.unit}，上限 ${row.limit}`), '');
  }
  if (over.length) lines.push('请改代码再跑一遍碧琪仓库里的 `node tools/perf/lag-check.mjs`，不要放宽 `tools/perf/limits.json`。确实要多干活，先问用户。八条规矩在 [碧琪仓库的 docs/NO-LAG.md](https://github.com/Cle0726/super-pinkie/blob/main/docs/NO-LAG.md)。', '');
  lines.push('| | 量到 | 上限 |', '|---|---:|---:|', ...rows.map((r) => `| ${r.over ? '❌ ' : ''}${r.text} | ${r.got} ${r.unit} | ${r.limit} |`), '');
  return lines.join('\n');
}

import fs from "node:fs";
import path from "node:path";
const root = process.argv[2];
const read = (name) =>
  fs
    .readFileSync(path.join(root, name + ".jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const med = (a) => a.toSorted((a, b) => a - b)[Math.floor(a.length / 2)];
const fmt = (x, d = 0) => x.toFixed(d);
const range = (a, d = 0) =>
  fmt(med(a), d) + " [" + fmt(Math.min(...a), d) + "–" + fmt(Math.max(...a), d) + "]";
const m = (rows, k) => med(rows.map((r) => r[k]));
const r = (rows, k) => range(rows.map((r) => r[k]));
const groups = (rows) => Object.values(Object.groupBy(rows, (x) => [x.mode, x.n, x.h].join("/")));
const table = (heads, body) =>
  [
    "|" + heads.join("|") + "|",
    "|" + heads.map(() => "---").join("|") + "|",
    ...body.map((row) => "|" + row.join("|") + "|"),
  ].join("\n");
function main(rows) {
  return table(
    [
      "字数",
      "轮",
      "P50",
      "P95",
      "P99",
      "超 50",
      "长任务",
      "任务",
      "脚本 %",
      "样式 %",
      "排版 %",
      "绘制 %",
      "CPU 前→后 %",
    ],
    groups(rows)
      .sort((a, b) => a[0].n - b[0].n || a[0].h - b[0].h)
      .map((g) => [
        g[0].n,
        g[0].h,
        ...["p50", "p95", "p99", "slow", "lt", "TaskDuration"].map((k) => r(g, k)),
        ...["ScriptDuration", "RecalcStyleDuration", "LayoutDuration", "paint"].map((k) =>
          range(
            g.map((x) => (100 * x[k]) / x.TaskDuration),
            1,
          ),
        ),
        r(g, "before") + "→" + r(g, "after"),
      ]),
  );
}
function curve(rows) {
  const sets = groups(rows);
  return table(
    ["进度", ...sets.map((g) => g[0].n + " 字 / " + g[0].h + " 轮")],
    Array.from({ length: 20 }, (_, i) => [
      (i + 1) * 5 + "%",
      ...sets.map((g) => range(g.map((x) => x.cost[i][2]))),
    ]),
  );
}
function controls(rows) {
  const base = rows.filter((x) => x.mode === "base" || x.mode === "warm");
  if (base.length !== 3 || rows.some((x) => x.n !== base[0].n || x.h !== base[0].h))
    throw Error("对照需要同一长度、同一历史和唯一一组基线");
  return table(
    [
      "开关",
      "任务",
      "比基线节省",
      "脚本",
      "样式",
      "排版",
      "绘制",
      "P50",
      "P95",
      "P99",
      "超 50",
      "长任务",
      "CPU 前→后 %",
    ],
    groups(rows)
      .sort((a, b) => m(a, "TaskDuration") - m(b, "TaskDuration"))
      .map((g) => [
        g[0].mode,
        r(g, "TaskDuration"),
        fmt(100 * (1 - m(g, "TaskDuration") / m(base, "TaskDuration")), 1) + "%",
        ...[
          "ScriptDuration",
          "RecalcStyleDuration",
          "LayoutDuration",
          "paint",
          "p50",
          "p95",
          "p99",
          "slow",
          "lt",
        ].map((k) => r(g, k)),
        r(g, "before") + "→" + r(g, "after"),
      ]),
  );
}
function parts(rows) {
  return table(
    ["分块实现", "长度", "20次合计", "实际交给块渲染的字符", "结束时公式 / 代码", "CPU 前→后 %"],
    groups(rows)
      .sort((a, b) => a[0].n - b[0].n)
      .map((g) => [
        g[0].mode,
        g[0].n,
        r(g, "total"),
        g[0].mode === "cle" ? "见整页探针" : r(g, "changed"),
        g[0].formulas + " / " + g[0].code,
        r(g, "before") + "→" + r(g, "after"),
      ]),
  );
}
const rows = process.argv.slice(4).flatMap(read);
if (!rows.length || groups(rows).some((g) => g.length !== 3)) throw Error("每组必须有三次");
const report = { main, curve, controls, parts }[process.argv[3]];
console.log(report(rows));

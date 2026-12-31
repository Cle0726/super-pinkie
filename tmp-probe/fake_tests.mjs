// 假测试：像真的测试那样，在 seconds 秒里均匀打 lines 行。
const [lines, seconds, round] = process.argv.slice(2).map(Number);
const step = 100, total = Math.round(seconds * 1000 / step);
let printed = 0;
for (let i = 1; i <= total; i += 1) {
  const until = Math.round(lines * i / total); let out = '';
  for (; printed < until; printed += 1) out += ` ✓ tests/unit/module-${round}-${printed % 97}.test.mjs > 第 ${printed} 条：saves the row and reloads it (${(printed * 7) % 40} ms)\n`;
  process.stdout.write(out);
  await new Promise(r => setTimeout(r, step));
}
console.log(`Tests  ${lines} passed (${lines})`);

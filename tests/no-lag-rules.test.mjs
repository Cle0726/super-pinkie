// 防卡规矩跟着代码走：GPT 类工具读 AGENTS.md，Claude 类读 CLAUDE.md，两份里的规矩必须一样。
// 自测本身要开浏览器，不在这里跑（见 tools/perf/lag-check.mjs 和 no-lag.yml），所以不拖测试和发版。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {judge, readLimits, readRules, report} from '../tools/perf/verdict.mjs';

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const section = (name) => /^## 不许变卡[\s\S]*?(?=^## )/m.exec(read(name))?.[0];

test('AGENTS.md 和 CLAUDE.md 都写着同一份防卡规矩', () => {
  const rules = section('AGENTS.md');
  assert.ok(rules, 'AGENTS.md 里的「不许变卡」一节不见了');
  assert.equal(section('CLAUDE.md'), rules);
  assert.match(rules, /node tools\/perf\/lag-check\.mjs/);
  assert.equal(rules.match(/^\d\. /gm).length, Object.keys(readRules()).length, '短版和 docs/NO-LAG.md 的条数对不上');
});

// 造一份每一项都正好等于上限的结果。
function atLimit(limits) {
  const plan = {keys: 1, steps: 1, pieces: 1}, phases = {};
  for (const [id, limit] of Object.entries(limits)) {
    const [name, kind] = id.split('.');
    const phase = phases[name] ??= {seconds: 1, top: {}};
    if (kind === 'megabytes') phase.bytes = limit * 1e6;
    else phase[kind === 'restyles' ? 'styleRuns' : kind] = limit;
  }
  return {plan, phases};
}

test('没超上限就过；超了就写明犯了哪条、是哪个文件、怎么改', () => {
  const limits = readLimits(), result = atLimit(limits);
  assert.deepEqual(judge(result, limits).over, []);
  assert.match(report(result), /没变卡，可以推/);

  result.phases.steps.built *= 2;
  result.phases.steps.top.built = [{from: 'laolao-new.js:12', n: 9}];
  const {over} = judge(result, limits), text = report(result);
  assert.deepEqual(over.map((row) => row.id), ['steps.built']);
  assert.match(text, /变卡了：1 项/);
  assert.match(text, /laolao-new\.js:12/);
  assert.ok(text.includes(`第 1 条**：${readRules()[1].bad}`) && text.includes(`改成**：${readRules()[1].good}`));
});

test('少量了一项不能当成过', () => {
  const limits = readLimits(), result = atLimit(limits);
  delete result.phases.reply;
  assert.throws(() => judge(result, limits), /没量到 reply\./);
});

test('Git 上的检查只在 PR 上跑，量不成不拦', () => {
  const workflow = read('.github/workflows/no-lag.yml');
  assert.doesNotMatch(workflow, /^  (?:push|workflow_call|workflow_dispatch|schedule):/m);
  assert.match(read('tools/perf/ci.sh'), /\*\) echo "::warning/);
  for (const name of ['verify', 'release-prepare', 'release-candidate', 'release']) assert.doesNotMatch(read(`.github/workflows/${name}.yml`), /tools\/perf/);
});

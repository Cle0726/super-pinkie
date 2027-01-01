// 用真模型量「平常聊天自动记」（做东西的喜好在 taste.mjs）：同一批没有「记住」「以后」的对话（tests/fixtures/memory-talks.json），看留下了什么、写到了哪。
//
//   PINKIE_EVAL_KEY=... node tools/memory-eval/run.mjs --base https://.../v1 --model <轻量模型> [--api openai-completions]
//
// 只用临时目录，不碰这台电脑上的记忆和项目。结果左边是该留的，右边是真留下的，人看一眼对不对；只管一次的那几句不该出现在右边。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {LearningNotesOrganizer} from '../../services/mode-architecture/learning.mjs';
import {AutoMemory} from '../../services/mode-architecture/memory-auto.mjs';
import {LongTermMemoryStore} from '../../services/mode-architecture/memory.mjs';
import {ProjectSettings} from '../../services/mode-architecture/project-settings.mjs';

const {values: {base, model, api}} = parseArgs({options: {base: {type: 'string'}, model: {type: 'string'}, api: {type: 'string', default: 'openai-completions'}}});
if (!base || !model) throw new Error('要给 --base 和 --model，key 放在环境变量 PINKIE_EVAL_KEY');
const {talks} = JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/memory-talks.json', import.meta.url), 'utf8'));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-memory-eval-')), folder = path.join(home, 'site'), bindingsFile = path.join(home, 'bindings.json');
const keyOf = talk => `agent:${talk.agent}:dashboard:${talk.id}`, MODES = {main: 'chat', project: 'project', learning: 'learning', thinking: 'ideas'};
for (const name of ['', '-project', '-learning', '-thinking']) fs.mkdirSync(path.join(home, `.openclaw/workspace${name}`), {recursive: true});
fs.mkdirSync(folder);
fs.writeFileSync(bindingsFile, JSON.stringify(Object.fromEntries(talks.filter(talk => talk.folder).map(talk => [keyOf(talk), {root: folder, name: '官网'}]))));

const config = {models: {providers: {eval: {baseUrl: base, apiKey: process.env.PINKIE_EVAL_KEY || 'none', api, models: [{id: model, name: model}]}}}};
const memory = new LongTermMemoryStore({home, stateRoot: home}), project = new ProjectSettings(home, {bindingsFile});
const card = {items: [], data: () => ({items: card.items}), change(edit) { card.items = edit(card.items)?.items ?? card.items; }};
const auto = new AutoMemory({memory, project: () => project, about: () => ({store: card}), config: () => config, transport: new LearningNotesOrganizer({config}, null, {timeoutMs: 60_000})});
try {
  for (const talk of talks) {
    for (const {said} of talk.lines) {
      auto.note({mode: MODES[talk.agent], sessionKey: keyOf(talk), prompt: said, trigger: 'user'});
      await auto.ended({sessionKey: keyOf(talk), provider: 'eval', model});
    }
    await auto.flush(keyOf(talk));
  }
  const lines = talks.flatMap(talk => talk.lines), replaced = new Set(lines.map(line => line.replaces));
  const print = (title, want, got) => console.log(`\n${title}：该有 ${want.length} 条，实际 ${got.length} 条\n  该有：${want.join(' / ')}\n  实际：${got.join(' / ')}`);
  print('指令', lines.filter(line => line.to === 'rule' && !replaced.has(line.text)).map(line => line.text), project.get({folder}).instructions.split('\n').filter(Boolean));
  print('长期记忆', lines.filter(line => line.to && !['rule', 'card'].includes(line.to)).map(line => line.text),
    [...new Set(talks.flatMap(talk => memory.list(memory.contextForSession(keyOf(talk))).records.map(record => record.text)))]);
  print('记住的你', lines.filter(line => line.to === 'card').map(line => line.text), card.items.map(item => item.text));
  console.log(`\n只管一次、不该留的：${lines.filter(line => !line.to).map(line => line.said).join(' / ')}\n${JSON.stringify(auto.status())}`);
} finally { auto.stop(); fs.rmSync(home, {recursive: true, force: true}); }

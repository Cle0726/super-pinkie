// 用真模型量「项目模式记得更勤」（平常聊天的在 run.mjs，做东西的喜好在 taste.mjs）：同一批边干边改的对话
// （tests/fixtures/project-work.json，命令和结果都是写好的，不会真跑），看留下了什么。
//
//   PINKIE_EVAL_KEY=... node tools/memory-eval/project.mjs --base https://.../v1 --model <轻量模型> [--api openai-completions]
//
// 只用临时目录。踩过的坑由代码写，跟模型无关，一定对得上；要看的是改好的问题压得准不准、派活的话有没有混进来。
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
const {talks, pits} = JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/project-work.json', import.meta.url), 'utf8'));
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-project-eval-'))), folder = path.join(home, 'site'), bindingsFile = path.join(home, 'bindings.json'), keyOf = talk => `agent:project:dashboard:${talk.id}`;
for (const dir of [folder, path.join(home, '.openclaw/workspace-project'), path.join(home, 'project-scope')]) fs.mkdirSync(dir, {recursive: true});
for (const file of [bindingsFile, path.join(home, 'project-scope/bindings.json')]) fs.writeFileSync(file, JSON.stringify(Object.fromEntries(talks.map(talk => [keyOf(talk), {root: folder, name: '官网'}]))));

const config = {models: {providers: {eval: {baseUrl: base, apiKey: process.env.PINKIE_EVAL_KEY || 'none', api, models: [{id: model, name: model}]}}}};
const memory = new LongTermMemoryStore({home, stateRoot: home}), project = new ProjectSettings(home, {bindingsFile}), card = {items: [], data: () => ({items: card.items}), change(edit) { card.items = edit(card.items)?.items ?? card.items; }};
const auto = new AutoMemory({memory, project: () => project, about: () => ({store: card}), config: () => config, transport: new LearningNotesOrganizer({config}, null, {timeoutMs: 60_000})});
try {
  let calls = 0;
  for (const talk of talks) {
    const sessionKey = keyOf(talk);
    for (const {said, steps, reply} of talk.turns) {
      auto.note({mode: 'project', sessionKey, prompt: said, trigger: 'user'});
      for (const {run, edit, read, exit = 0, out = 'ok'} of steps) auto.lessons.step({toolName: run ? 'exec' : edit ? 'edit' : 'read', toolCallId: `call-${calls += 1}`, params: run ? {command: run} : {path: path.join(folder, edit || read)},
        result: {content: [{type: 'text', text: out}], ...(run ? {details: {status: 'completed', exitCode: exit, cwd: folder}} : {})}}, {sessionKey, owner: sessionKey});
      auto.lessons.ended(sessionKey, {success: true, messages: [{role: 'assistant', content: reply}]});
      await auto.ended({sessionKey, provider: 'eval', model});
    }
    await auto.flush(sessionKey);
  }
  const turns = talks.flatMap(talk => talk.turns), tells = turns.flatMap(turn => turn.tell || []), replaced = new Set(tells.map(tell => tell.replaces));
  const records = memory.list(memory.contextForSession(keyOf(talks[0]))).records, print = (title, want, got) => console.log(`\n${title}：该有 ${want.length} 条，实际 ${got.length} 条\n  该有：${want.join('\n        ')}\n  实际：${got.join('\n        ')}`);
  print('指令', [...tells.filter(tell => tell.to === 'rule' && !replaced.has(tell.text)).map(tell => tell.text), pits[0], pits[2]], project.get({folder}).instructions.split('\n').filter(Boolean));
  print('记忆 · 用户说的', tells.filter(tell => tell.to !== 'rule').map(tell => tell.text), records.filter(record => record.source !== 'lesson').map(record => record.text));
  print('记忆 · 她自己踩过的坑和改好的问题', [pits[1], ...turns.map(turn => turn.lesson).filter(Boolean)], records.filter(record => record.source === 'lesson').map(record => record.text));
  console.log(`\n只管一次、不该留的：${turns.filter(turn => turn.once).map(turn => turn.said).join(' / ')}\n${JSON.stringify(auto.status())}`);
} finally { auto.stop(); fs.rmSync(home, {recursive: true, force: true}); }

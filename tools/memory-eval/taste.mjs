// 用真模型量「从选择和修改里学喜好」：同一批对话（tests/fixtures/taste-talks.json），看学到了什么、哪些攒够了次数。
//
//   PINKIE_EVAL_KEY=... node tools/memory-eval/taste.mjs --base https://.../v1 --model <轻量模型> [--api openai-completions]
//
// 只用临时目录。改错字、换数字、「这次先……」那几句不该留下；sure 的那几条到那时应该已经算数（不带「猜的」）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {settled} from '../../services/mode-architecture/about-you.mjs';
import {createDesktopCard} from '../../services/mode-architecture/about-you-sync.mjs';
import {LearningNotesOrganizer} from '../../services/mode-architecture/learning.mjs';
import {AutoMemory} from '../../services/mode-architecture/memory-auto.mjs';
import {LongTermMemoryStore} from '../../services/mode-architecture/memory.mjs';
import {Taste} from '../../services/mode-architecture/taste.mjs';

const {values: {base, model, api}} = parseArgs({options: {base: {type: 'string'}, model: {type: 'string'}, api: {type: 'string', default: 'openai-completions'}}});
if (!base || !model) throw new Error('要给 --base 和 --model，key 放在环境变量 PINKIE_EVAL_KEY');
const {talks} = JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/taste-talks.json', import.meta.url), 'utf8'));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-taste-eval-'));
fs.mkdirSync(path.join(home, '.openclaw/workspace'), {recursive: true});
const config = {models: {providers: {eval: {baseUrl: base, apiKey: process.env.PINKIE_EVAL_KEY || 'none', api, models: [{id: model, name: model}]}}}};
const memory = new LongTermMemoryStore({home, stateRoot: home});
const about = createDesktopCard({stateDir: home, base, fetchImpl: async () => { throw new Error('offline'); }, config: () => config, memory});
const auto = new AutoMemory({memory, about: () => about, config: () => config, transport: new LearningNotesOrganizer({config}, null, {timeoutMs: 60_000})}), taste = new Taste({about: () => about});
try {
  for (const {id, asks, did = [], then} of talks) {
    const sessionKey = `agent:main:dashboard:${id}`;
    for (const [index, said] of [asks, ...then.map(line => line.said)].entries()) {
      const seen = taste.begin({mode: 'chat', sessionKey, prompt: said, trigger: 'user'});
      auto.note({mode: 'chat', sessionKey, prompt: said, trigger: 'user', scene: seen.scene, occasion: seen.occasion, did: index === 1 ? did.map(text => ({did: text, scene: seen.scene})) : []});
      taste.ended(sessionKey);
      await auto.ended({sessionKey, provider: 'eval', model});
    }
    await auto.flush(sessionKey);
    const likes = about.store.data().items.filter(item => item.kind === 'like' && !item.gone);
    console.log(`\n${asks}\n  该看出：${then.filter(line => line.like).map(line => `${line.like}${line.sure ? '' : '（猜的）'}`).join(' / ')}\n  不该留：${then.filter(line => !line.like).map(line => line.said).join(' / ') || '无'}\n  现在记着：${likes.map(item => `${item.scene}:${item.text}${settled(item) ? '' : '（猜的）'}`).join(' / ')}`);
  }
  console.log(`\n${JSON.stringify(auto.status())}`);
} finally { auto.stop(); about.stop(); fs.rmSync(home, {recursive: true, force: true}); }

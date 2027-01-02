// 学习模式「怎么讲他才懂」、想法模式「不要什么、用过哪些方向」：拿写好的对话走完整条路（拼提示、记、带出来），看留下了什么、每一轮带了什么。
// 平常聊天的在 run.mjs，做东西的喜好在 taste.mjs，项目模式在 project.mjs。
//
//   node tools/memory-eval/modes.mjs                         模拟的整理模型（该留的都留），看代码这边对不对、花多少
//   node tools/memory-eval/modes.mjs --code <另一份仓库>      同一批对话跑另一份代码，左右一对就是改前改后
//   PINKIE_EVAL_KEY=... node tools/memory-eval/modes.mjs --base https://.../v1 --model <轻量模型> [--api openai-completions]   真模型
//
// 只用临时目录，不碰正式的记忆。tests/memory-modes.test.mjs 用的也是 play。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const AGENT = {learning: 'learning', ideas: 'thinking'}, WORKSPACE = {learning: 'workspace-learning', ideas: 'workspace-thinking'};
export const talksOf = mode => JSON.parse(fs.readFileSync(path.join(HERE, `tests/fixtures/${mode === 'learning' ? 'study' : 'ideas'}-talks.json`), 'utf8'));

/** 该留的都留、别的不留的整理模型。认不出新类别的旧代码，就用它原来会用的那一类。 */
export const ideal = talks => (input, system) => ({save: (input.said || []).flatMap(row => talks.flatMap(talk => talk.turns).find(turn => turn.said === row.said)?.tell || [])
  .map(({old, ...item}) => old && !system.includes(`- ${item.kind}：`) ? {...item, kind: old} : item)});

/** 一个假的家：记忆、卡片、作品库、拼提示都是真的。say 说一句、答一句，回这一轮放在消息旁边的字。 */
export async function stage({mode, code = HERE, model = () => ({save: []}), config = null, gapMs = 60_000}) {
  const load = name => import(pathToFileURL(path.join(code, 'services/mode-architecture', name)).href);
  const [{registerAutoMemory}, {LongTermMemoryStore}, {ModeArchitecture}, {Taste}, {createDesktopCard}, {ArtifactStore}, about] = await Promise.all(['memory-auto.mjs', 'memory.mjs', 'mode-architecture-core.mjs', 'taste.mjs', 'about-you-sync.mjs', 'artifacts.mjs', 'about-you.mjs'].map(load));
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-modes-'))), clock = {at: 1_900_000_000_000}, now = () => clock.at, asked = [], hooks = {};
  for (const name of [`.openclaw/${WORKSPACE[mode]}`, '.openclaw/workspace', 'work', 'state']) fs.mkdirSync(path.join(home, name), {recursive: true});
  const memory = new LongTermMemoryStore({home, stateRoot: path.join(home, 'state'), now}), card = createDesktopCard({stateDir: path.join(home, 'state'), base: 'http://cloud', fetchImpl: async () => { throw new Error('offline'); }, config: () => ({}), memory, now});
  const works = new ArtifactStore(path.join(home, 'artifacts'), {now}), providers = {relay: {baseUrl: 'https://relay.example/v1', apiKey: 'k', models: [{id: 'mini-flash'}]}};
  const file = path.join(home, 'state/memory-auto.json'), make = () => registerAutoMemory({on: (name, run) => { hooks[name] = run; }, config}, {memory, about: () => card, config: () => config || {models: {providers}}, now, file});
  const auto = make(), real = auto.transport, provider = config ? 'eval' : 'relay', used = config ? config.models.providers.eval.models[0].id : 'mini-flash';
  auto.transport = {async requestModel(ref, system, messages, vision, options) {
    const input = JSON.parse(options.userText), entry = {system, input, size: system.length + options.userText.length, at: clock.at};
    asked.push(entry);
    return config ? real.requestModel(ref, system, messages, vision, options) : {value: await model(input, system), usage: {input: 1, output: 1}};
  }};
  const taste = new Taste({about: () => card, artifacts: () => works, auto: () => auto, file: path.join(home, 'state/taste.json'), now});
  const runtime = new ModeArchitecture(null, memory);
  Object.assign(runtime, {autoMemory: auto, taste, aboutYou: card});
  const keyOf = id => `agent:${AGENT[mode]}:dashboard:${id}`, history = new Map();
  const rows = key => memory.list(memory.contextForSession(key)).records;
  async function say(id, {said, reply = '好的。', gives = ''}) {
    const key = keyOf(id), messages = history.get(key) || history.set(key, []).get(key);
    clock.at += gapMs;
    const built = runtime.prompt({prompt: said, messages}, {mode, agentId: AGENT[mode], sessionKey: key, trigger: 'user', workspaceDir: path.join(home, '.openclaw', WORKSPACE[mode])}) || {};
    messages.push({role: 'user', content: said}, {role: 'assistant', content: [{type: 'text', text: reply}]});
    if (gives) { const target = path.join(home, 'work', gives); fs.writeFileSync(target, '<body style="background:#fff;color:#222;font-family:serif"><h1 style="font-size:60px">开业</h1></body>'); works.recordDelivery({files: [target], sessionKey: key, runId: 'r', source: 'delivery'}); }
    taste.ended(key);
    hooks.agent_end({messages, success: true}, {sessionKey: key, modelProviderId: provider, modelId: used});
    await auto.chain;
    // 停下来的时间够久，没攒够也会整理。
    if (gapMs >= (auto.pace ? auto.pace(mode) : auto.limits).idleMs) await auto.flush(key);
    return {beside: built.appendContext || built.prependContext || '', system: built.appendSystemContext || '', kept: rows(key)};
  }
  return {home, clock, memory, card, about, works, auto, taste, runtime, asked, keyOf, rows, say, history, flush: id => auto.flush(keyOf(id)), make, close() { auto.stop(); card.stop(); fs.rmSync(home, {recursive: true, force: true}); }};
}

/** 开始之前已经有的喜好和满意过的旧作品。 */
export function seed(f, {memory = [], likes = [], sample} = {}) {
  const ctx = f.memory.contextForSession(f.keyOf('seed'));
  for (const item of memory) f.memory.remember(ctx, {...item, source: 'auto'});
  for (const item of likes) f.card.store.learn(items => f.about.observe(items, {...item, said: true}, f.clock.at));
  if (sample) f.card.store.learn(items => f.about.keepSample(items, {...sample, said: true}, f.clock.at));
}

/** 从头到尾说一遍，记下每一轮带了什么、每一条是说完哪句以后留下的。 */
export async function play(f, {talks, before}) {
  if (before) seed(f, before);
  const turns = [], born = new Map([...f.rows(f.keyOf('seed')), ...f.card.store.data().items].map(item => [item.id, {text: item.text, after: '开始之前'}]));
  for (const talk of talks) {
    for (const turn of talk.turns) {
      const out = await f.say(talk.id, turn);
      for (const record of [...out.kept, ...f.card.store.data().items.filter(item => !item.gone)]) if (!born.has(record.id)) born.set(record.id, {text: record.text, after: turn.said});
      turns.push({...turn, talk: talk.id, ...out});
    }
    await f.flush(talk.id);
  }
  return {turns, kept: f.rows(f.keyOf(talks[0].id)), card: f.card.store.data().items.filter(item => !item.gone), born: [...born.values()]};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({options: {code: {type: 'string', default: HERE}, base: {type: 'string'}, model: {type: 'string'}, api: {type: 'string', default: 'openai-completions'}}});
  const config = values.base && values.model ? {models: {providers: {eval: {baseUrl: values.base, apiKey: process.env.PINKIE_EVAL_KEY || 'none', api: values.api, models: [{id: values.model, name: values.model}]}}}} : null;
  for (const mode of ['learning', 'ideas']) {
    const data = talksOf(mode), f = await stage({mode, code: path.resolve(values.code), model: ideal(data.talks), config});
    try {
      const {turns, kept, card, born} = await play(f, data), said = turns.length;
      console.log(`\n══ ${mode === 'learning' ? '学习模式' : '想法模式'} ══`);
      for (const turn of turns) {
        const blocks = [...turn.beside.matchAll(/【(怎么讲他才懂|先放开想|别重样|用户的喜好|用户不要的|用户满意过的)[^】]*】[\s\S]*?(?=\n【|\n\n|$)/g)].map(match => match[0].replace(/\n/g, ' ').slice(0, 220));
        const memory = [...turn.beside.matchAll(/^\d+\. \[\w+\] "(.+?)"/gm)].map(match => match[1]);
        console.log(`\n> ${turn.said}${turn.phase ? `（${turn.phase}）` : ''}${memory.length ? `\n    记忆：${memory.join(' ｜ ')}` : ''}${blocks.length ? `\n    ${blocks.join('\n    ')}` : ''}`);
      }
      const after = text => born.find(item => item.text === text)?.after || '整段说完以后';
      console.log(`\n长期记忆 ${kept.length} 条：\n  ${kept.map(record => `[${record.source}] ${record.text}  ←「${after(record.text)}」`).join('\n  ')}\n记住的你：\n  ${card.map(item => `${item.kind} ${item.text}  ←「${after(item.text)}」`).join('\n  ') || '没有'}`);
      console.log(`整理：${f.asked.length} 次，平均每句话 ${Math.round(f.asked.reduce((sum, item) => sum + item.size, 0) / said)} 字；消息旁边平均 ${Math.round(turns.reduce((sum, turn) => sum + turn.beside.length, 0) / said)} 字，固定那段 ${turns[0].system.length} 字`);
    } finally { f.close(); }
  }
}

// 从用户怎么选、怎么改里学喜好（taste.mjs）：用写好的对话走完整条路，文件、作品库、卡片都是真的，只有模型是假的。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateRawSync} from 'node:zlib';
import {ArtifactStore} from '../services/mode-architecture/artifacts.mjs';
import {settled} from '../services/mode-architecture/about-you.mjs';
import {createDesktopCard} from '../services/mode-architecture/about-you-sync.mjs';
import {AutoMemory, LIKE_PART} from '../services/mode-architecture/memory-auto.mjs';
import {LongTermMemoryStore} from '../services/mode-architecture/memory.mjs';
import {Taste, approval, keptTraits, sceneFor} from '../services/mode-architecture/taste.mjs';
import {describeChange, inspectLook, proseLook} from '../services/mode-architecture/taste-looks.mjs';

// ── 一份最小的 pptx：压缩包里只放读得到的那几个文件 ──
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const title = Buffer.from(name), raw = Buffer.from(text), data = deflateRawSync(raw), head = Buffer.alloc(30), row = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(title.length, 26);
    row.writeUInt32LE(0x02014b50, 0); row.writeUInt16LE(8, 10); row.writeUInt32LE(data.length, 20); row.writeUInt32LE(raw.length, 24); row.writeUInt16LE(title.length, 28); row.writeUInt32LE(offset, 42);
    parts.push(head, title, data); central.push(row, title);
    offset += 30 + title.length + data.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}
function deck({ground = 'F7F5F0', bar = '1F3A5F', font = '微软雅黑', size = 32, title = '三季度销量涨了 23%'} = {}) {
  const box = (x, y, color) => `<p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${x}" cy="${y}"/></a:xfrm><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></p:spPr></p:sp>`;
  const text = (value, pt) => `<p:sp><p:spPr/><p:txBody><a:p><a:r><a:rPr sz="${pt * 100}"><a:solidFill><a:srgbClr val="333333"/></a:solidFill><a:latin typeface="${font}"/></a:rPr><a:t>${value}</a:t></a:r></a:p></p:txBody></p:sp>`;
  return zip({'ppt/presentation.xml': '<p:presentation><p:sldSz cx="12192000" cy="6858000"/></p:presentation>', 'ppt/theme/theme1.xml': '<a:theme/>',
    'ppt/slides/slide1.xml': `<p:sld><p:cSld><p:spTree>${box(12192000, 6858000, ground)}${box(600000, 6858000, bar)}${text(title, size)}${text('华东区贡献了一半的增长，新客比老客多，老客回来得也更勤', 18)}</p:spTree></p:cSld></p:sld>`});
}

const A = 'agent:main:dashboard:a', B = 'agent:main:dashboard:b', C = 'agent:main:dashboard:c';
function desk(t, {answer = () => ({save: [], drop: []})} = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-taste-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  for (const name of ['.openclaw/workspace', 'work']) fs.mkdirSync(path.join(home, name), {recursive: true});
  const clock = {at: Date.now()}, now = () => clock.at, asked = [];
  const memory = new LongTermMemoryStore({home, stateRoot: path.join(home, 'state'), now});
  const card = createDesktopCard({stateDir: home, base: 'http://cloud', fetchImpl: async () => { throw new Error('offline'); }, config: () => ({}), memory, now});
  const works = new ArtifactStore(path.join(home, 'artifacts'), {now});
  const providers = {relay: {baseUrl: 'https://relay.example/v1', apiKey: 'k', models: [{id: 'gpt-5.4-mini'}]}};
  const transport = {async requestModel(ref, system, messages, vision, options) { const input = JSON.parse(options.userText); asked.push({system, input}); return {value: await answer(input, asked.length), usage: {input: 1, output: 1}}; }};
  const auto = new AutoMemory({memory, about: () => card, config: () => ({models: {providers}}), transport, now});
  const taste = new Taste({about: () => card, artifacts: () => works, auto: () => auto, file: path.join(home, 'state', 'taste.json'), now});
  t.after(() => { auto.stop(); card.stop(); });
  /** 用户说一句，碧琪答一句（顺便交几个文件），答完。 */
  async function turn(prompt, {key = A, mode = 'chat', gives = {}, reply = '做好了。', messages, phone} = {}) {
    clock.at += 60_000;
    const seen = taste.begin({mode, sessionKey: key, prompt, messages, trigger: 'user', phone});
    auto.note({mode, sessionKey: key, prompt, messages, trigger: 'user', ...(seen ? {scene: seen.scene, occasion: seen.occasion, pick: seen.pick, did: seen.did} : {})});
    const notice = auto.notice(key, prompt);
    clock.at += 30_000;
    const files = Object.entries(gives).map(([name, body]) => { const file = path.join(home, 'work', name); put(file, body); return file; });
    if (files.length) works.recordDelivery({files, sessionKey: key, runId: 'r', source: 'delivery'});
    taste.ended(key);
    await auto.ended({sessionKey: key, provider: 'relay', model: 'gpt-5.4-mini'});
    return {...seen, notice, reply};
  }
  const put = (file, body) => { fs.writeFileSync(file, body); fs.utimesSync(file, clock.at / 1000, clock.at / 1000); };
  /** 用户自己打开文件改了。 */
  const edits = (name, body) => { clock.at += 30_000; put(path.join(home, 'work', name), body); };
  const live = kind => card.store.data().items.filter(item => item.kind === kind && !item.gone);
  return {home, clock, card, works, auto, taste, asked, turn, edits, live, flush: key => auto.flush(key), likes: () => live('like').map(item => `${item.scene}:${item.text}${settled(item) ? '' : '?'}`).sort()};
}

const messages = (...pairs) => pairs.flatMap(([user, answer]) => [{role: 'user', content: user}, {role: 'assistant', content: [{type: 'text', text: answer}]}]);

test('认得出是在做什么东西；「PPT 以后别用渐变」不是派活，也知道说的是 PPT', () => {
  for (const [prompt, scene] of [['帮我做一份三季度汇报 PPT', 'slides'], ['写一份放假通知，公文格式', 'word'], ['写一条咖啡店开业的小红书文案', 'copy'], ['做一张开业海报', 'poster'],
    ['做一个个人主页网页', 'web'], ['PPT 以后别用渐变', 'slides'], ['海报上的字再大一点', 'poster'], ['今天天气怎么样', '']]) assert.equal(sceneFor(prompt, 'chat').scene, scene, prompt);
  // 手上正在做 PPT：说的还是这份；点了名、或又要一件新的才算换。
  for (const prompt of ['字太小了', '配色不好看，重做', '渐变太花了，重新做一版', '把封面重新做一下', '给第三页做个饼图', '表格的边框去掉', '第二页换个标题', '再来一版']) assert.equal(sceneFor(prompt, 'chat', 'slides').scene, 'slides', prompt);
  for (const [prompt, scene] of [['帮我做一张开业海报', 'poster'], ['海报上的字再大一点', 'poster'], ['写一条开业的小红书文案', 'copy'], ['翻译一下这句话', ''], ['三极管为什么要加电阻', ''], ['今天天气怎么样', '']]) assert.equal(sceneFor(prompt, 'chat', 'slides').scene, scene, prompt);
});

test('算满意的只有明明白白的点头：有后话的、提问的、没头没尾的都不算', () => {
  for (const text of ['就用这版', '这版可以了', '很满意', '好看！', '太好看了', '不用改了', '定稿']) assert.equal(approval(text), 'pleased', text);
  for (const text of ['以后都照这个风格做', '把这份存成模板', '下次按这版来']) assert.equal(approval(text), 'keep', text);
  for (const text of ['好的', '嗯', '还行', '挺好看的，但是字太小', '好看吗？', '这版不好看', '不满意', '再改改', '这个可以，再加一页', '谢谢', '这个图是什么意思', '以后别照这个做']) assert.equal(approval(text), '', text);
});

test('读得出 pptx 的配色、字体、字号；比得出用户改了哪里；坏文件不报错', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-looks-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = (name, body) => { const at = path.join(dir, name); fs.writeFileSync(at, body); return at; };
  const old = file('a.pptx', deck()), now = file('b.pptx', deck({font: '等线', size: 24, title: '三季度涨了两成'}));
  const look = inspectLook(old).look.join('\n');
  for (const part of ['16:9', '底色：#F7F5F0', '#1F3A5F', '微软雅黑', '标题 32pt，正文 18pt']) assert.ok(look.includes(part), `${part}\n${look}`);
  assert.deepEqual(describeChange(old, now), ['字体 微软雅黑 → 等线', '字号 标题 32pt，正文 18pt → 标题 24pt，正文 18pt', '「三季度销量涨了 23%」→「三季度涨了两成」']);
  assert.deepEqual(describeChange(old, file('c.pptx', deck())), []);
  assert.equal(inspectLook(file('bad.pptx', 'not a zip')), null);
  assert.equal(inspectLook(file('x.mp4', 'video')), null);
  const page = inspectLook(file('p.html', '<style>:root{--a:#B5432F}body{background:#FAF7F2;color:#1a1a1a;font-family:"Source Han Serif SC",serif}h1{font-size:64px;color:var(--a)}.c{border-radius:4px}</style><h1>咖啡</h1>')).look.join('\n');
  for (const part of ['底色：#FAF7F2', '#B5432F', 'Source Han Serif SC', '64px', '圆角：4px']) assert.ok(page.includes(part), page);
  assert.ok(proseLook('周五前定排班。\n\n大家好，排班表发群里了，请每个人核对自己的班次，有问题的周四前告诉我，谢谢大家配合。').join().includes('不用表情'));
});

test('自己动手改了两次同样的地方：第一次只是猜，第二次（另一件活）算习惯，下一件活带上并说一声', async t => {
  const d = desk(t, {answer: input => ({save: (input.did || []).filter(act => act.did.includes('等线')).map(() => ({kind: 'like', text: '字体用等线', quote: '等线', id: input.likes?.[0]?.id}))})});
  await d.turn('帮我做一份三季度汇报 PPT', {gives: {'三季度.pptx': deck()}});
  d.edits('三季度.pptx', deck({font: '等线'}));
  const next = await d.turn('再帮我把第二页的数字核对一下');
  assert.deepEqual(next.did.map(act => [act.scene, act.did.includes('字体 微软雅黑 → 等线')]), [['slides', true]]);
  await d.flush(A);
  assert.deepEqual(d.likes(), ['slides:字体用等线?']);
  assert.equal(d.works.load().items[Object.keys(d.works.load().items)[0]].versions.at(-1).source, 'user', '用户改的也留了一版，退得回来');
  // 一次还不照做。
  assert.equal((await d.turn('帮我做一份年会 PPT', {key: B, gives: {'年会.pptx': deck()}})).block, '');
  d.edits('年会.pptx', deck({font: '等线'}));
  await d.turn('第三页的标题短一点', {key: B});
  await d.flush(B);
  assert.deepEqual(d.likes(), ['slides:字体用等线']);
  const told = await d.turn('顺便检查一下错别字', {key: B});
  assert.match(told.notice, /刚摸清的喜好[\s\S]*PPT：字体用等线/);
  const third = await d.turn('帮我做一份产品介绍 PPT', {key: C});
  assert.match(third.block, /【用户的喜好 · PPT】[\s\S]*- 字体用等线/);
  // 中间问句不相干的不带，回来接着做又带上；做别的东西不带。
  assert.equal((await d.turn('三极管为什么要加电阻', {key: C})).block, '');
  assert.match((await d.turn('第二页的字再大一点', {key: C})).block, /字体用等线/);
  assert.equal((await d.turn('帮我做一张开业海报', {key: C})).block, '');
  assert.equal((await d.turn('今天晚上吃什么好', {key: 'agent:main:dashboard:z'})).block, '');
});

test('为什么要重做：原话里嫌什么，按那件活的场合记；「这次先……」不记；凭空编的不收', async t => {
  const d = desk(t, {answer: () => ({save: [
    {kind: 'like', text: '配色不用渐变', quote: '渐变太花了'}, {kind: 'like', text: '封面用英文', quote: '这次先用英文封面'},
    {kind: 'like', text: '喜欢圆角卡片', quote: '圆角卡片'}, {kind: 'preference', text: '用户不喜欢渐变太花'}]})});
  await d.turn('帮我做一份三季度汇报 PPT', {gives: {'三季度.pptx': deck()}});
  await d.turn('渐变太花了，重新做一版');
  await d.turn('这次先用英文封面吧');
  assert.equal(d.asked.length, 1);
  assert.ok(d.asked[0].system.endsWith(LIKE_PART));
  assert.deepEqual(d.asked[0].input.said.map(row => row.scene), ['PPT', 'PPT', 'PPT']);
  assert.deepEqual(d.likes(), ['slides:配色不用渐变?']);
});

test('直接说出来的马上算；改口马上换', async t => {
  const d = desk(t, {answer: (input, count) => ({save: [count === 1 ? {kind: 'like', text: '标题用深色，不用渐变', quote: '以后 PPT 标题都用深色'} : {kind: 'like', text: '标题用浅色', quote: '我不喜欢深色标题了', against: input.likes[0].id}]})});
  await d.turn('以后 PPT 标题都用深色，别用渐变');
  await d.flush(A);
  assert.deepEqual(d.likes(), ['slides:标题用深色，不用渐变']);
  await d.turn('PPT 我不喜欢深色标题了，换成浅的', {key: B});
  await d.flush(B);
  assert.deepEqual(d.likes(), ['slides:标题用浅色']);
});

test('平常聊天不多带字、不多发请求：没在做东西时，整理用的还是原来那份提示', async t => {
  const d = desk(t);
  for (const text of ['三极管为什么要加电阻', '那电容呢有什么用', '我下周三要考电工电子']) assert.equal((await d.turn(text)).block, '');
  assert.equal(d.asked.length, 1);
  assert.ok(!d.asked[0].system.includes(LIKE_PART) && !('did' in d.asked[0].input) && !('likes' in d.asked[0].input));
});

test('满意的成品存成样子：下次做同类的先拿出来，原件、特点都给；要换风格就不拿；别的东西不拿', async t => {
  const d = desk(t);
  await d.turn('帮我做一份三季度汇报 PPT', {gives: {'三季度汇报.pptx': deck()}});
  const ok = await d.turn('很满意，就用这版');
  assert.match(ok.block, /「?三季度汇报[\s\S]*满意，样子已经记下/);
  const [sample] = d.live('sample');
  assert.deepEqual([sample.scene, sample.text, sample.said], ['slides', '三季度汇报', false]);
  // 用户后来把原来的文件删了也不影响：另存了一份。
  fs.rmSync(path.join(d.home, 'work', '三季度汇报.pptx'));
  const next = await d.turn('帮我做一份四季度汇报 PPT', {key: B});
  assert.equal(next.sample, sample.id);
  assert.match(next.block, /【用户满意过的PPT】"三季度汇报"[\s\S]*底色：#F7F5F0[\s\S]*原件：/);
  const original = /原件：(.+?)。动手前/.exec(next.block)[1];
  assert.ok(fs.existsSync(original));
  assert.ok(next.block.length < 420, `${next.block.length} 字`);
  // 还没交第一版（先问了风格、分几轮做）接着带；交了以后是在改，不再带。
  assert.equal((await d.turn('继续', {key: B, gives: {'四季度汇报.pptx': deck()}})).sample, sample.id);
  assert.equal((await d.turn('第二页换个标题', {key: B})).block, '');
  assert.equal((await d.turn('帮我做一份招聘 PPT，换个风格', {key: C})).sample, '');
  assert.equal((await d.turn('帮我做一张开业海报', {key: C})).sample, '');
  // 设置里删掉，另存的原件也删掉，下次不再拿出来。
  d.card.methods.forget({id: sample.id});
  assert.equal(fs.existsSync(original), false);
  assert.equal((await d.turn('帮我做一份年终总结 PPT', {key: 'agent:main:dashboard:e'})).block, '');
});

test('换了电脑没有原件：照记下的配色、字体、字号来', async t => {
  const d = desk(t);
  d.card.store.learn(items => ({items: [...items, {id: 'far1', kind: 'sample', scene: 'slides', text: '三季度汇报', at: 1, said: false, look: ['尺寸：16:9，6 页', '底色：#F7F5F0', '字体：微软雅黑']}]}));
  const {block} = await d.turn('帮我做一份四季度汇报 PPT');
  assert.match(block, /底色：#F7F5F0；字体：微软雅黑。\n原件不在这台电脑上/);
});

test('没有文件的文案：点了头就存写法，下次写同类的带上', async t => {
  const d = desk(t), text = '第一口是焦糖，咽下去才是咖啡的苦\n\n周六开业，门口那棵桂花树刚好开了。前三十位来的人，我们请你喝手冲。\n\n坐下来慢慢喝，不赶你。';
  await d.turn('写一条咖啡店开业的小红书文案');
  await d.turn('就用这版', {messages: messages(['写一条咖啡店开业的小红书文案', text])});
  const next = await d.turn('再写一条新品拿铁的小红书文案', {key: B});
  assert.match(next.block, /用户满意过的文案和邮件[\s\S]*不用表情[\s\S]*\.md/);
  assert.equal(fs.readFileSync(/原件：(.+?)。动手前/.exec(next.block)[1], 'utf8'), text);
});

test('重新回答以后留下的那版更短：攒够三次才算，只差一点的不算', async t => {
  const d = desk(t), long = '这是一段写得很长的解释，把来龙去脉都讲了一遍。'.repeat(20), short = '一句话：电阻是用来限流的，不加会烧坏，所以要串一个在基极上，大小看电流算，一般几百欧到几千欧。';
  assert.deepEqual(keptTraits(long, `${long}再多一句`), []);
  const ask = async (index, kept) => {
    const question = `第 ${index} 个电路题怎么做`;
    await d.turn(question);
    d.taste.replaced({key: A, dropped: `${index}${long}`});
    await d.turn(question);               // 重新回答：还是原来那句
    await d.turn(`那第 ${index} 题的第二问呢`, {messages: messages([question, kept])});
  };
  await ask(1, short); await ask(2, short);
  assert.deepEqual(d.likes(), ['answer:写短一点，只说要紧的?']);
  await ask(3, short);
  assert.deepEqual(d.likes(), ['answer:写短一点，只说要紧的']);
  assert.match((await d.turn('二极管是什么', {key: B})).block, /写短一点/);
});

test('点赞：赞的是交作品那条才存；取消就撤掉；写了原因的按原话算', async t => {
  const d = desk(t), from = d.clock.at;
  await d.turn('帮我做一张开业海报', {gives: {'开业.html': '<style>body{background:#FAF7F2;font-family:"等线"}h1{color:#B5432F;font-size:90px}</style><h1>开业</h1>'}});
  d.taste.rated({key: A, entryId: 'm1', rating: 'up', from, to: Infinity});
  assert.deepEqual(d.live('sample').map(item => [item.scene, item.text]), [['poster', '开业']]);
  d.taste.rated({key: A, entryId: 'm1', rating: null, from, to: Infinity});
  assert.equal(d.live('sample').length, 0);
  d.taste.rated({key: A, entryId: 'm2', rating: 'up', from: 0, to: 0});
  assert.equal(d.live('sample').length, 0);
  d.taste.rated({key: A, entryId: 'm1', rating: 'down', note: '字体太花哨，看不清', from, to: Infinity});
  assert.deepEqual(d.auto.queues.get(A).rows.at(-1), {said: '字体太花哨，看不清', scene: 'poster', occasion: d.auto.queues.get(A).rows[0].occasion});
});

test('退回旧版：说得出不要的那版差在哪', async t => {
  const d = desk(t);
  await d.turn('帮我做一份三季度汇报 PPT', {gives: {'三季度.pptx': deck()}});
  await d.turn('把底色改成深色试试', {gives: {'三季度.pptx': deck({ground: '101820'})}});
  d.clock.at += 10_000;
  const [item] = Object.values(d.works.load().items);
  d.works.restore(item.id, 1, {sessionKey: A});
  const {did} = await d.turn('其他页也帮我看一下错别字');
  assert.match(did[0].did, /退回了旧版.*底色 #101820 → #F7F5F0/);
  assert.deepEqual((await d.turn('再看看第二页')).did, [], '只算一次');
});

test('关掉「记住的你」、无限制、临时会话、子会话都不看不带；手机发来的只用不学', async t => {
  const d = desk(t);
  await d.turn('帮我做一份三季度汇报 PPT', {gives: {'三季度汇报.pptx': deck()}});
  await d.turn('很满意');
  const ask = (sessionKey, mode, extra) => d.taste.begin({mode, sessionKey, prompt: '帮我做一份四季度汇报 PPT', trigger: 'user', ...extra});
  for (const [key, mode] of [['agent:unrestricted:main', 'none'], ['agent:metre:main', 'metre'], ['agent:main:dashboard:temp-00000000-0000-0000-0000-000000000000', 'chat'], ['agent:main:subagent:1', 'chat']]) assert.equal(ask(key, mode), null, key);
  assert.ok(ask('agent:main:pinkie-phone', 'chat', {phone: true}).sample);
  d.card.methods.set({on: false});
  assert.equal(ask(B, 'chat'), null);
});

test('重启以后接得上：上一件活是什么、文件有没有被动过都还知道', async t => {
  const d = desk(t);
  await d.turn('帮我做一份三季度汇报 PPT', {gives: {'三季度.pptx': deck()}});
  d.edits('三季度.pptx', deck({font: '等线'}));
  const again = new Taste({about: () => d.card, artifacts: () => d.works, file: path.join(d.home, 'state', 'taste.json'), now: () => d.clock.at});
  const seen = again.begin({mode: 'chat', sessionKey: A, prompt: '第二页的字再大一点', trigger: 'user'});
  assert.equal(seen.scene, 'slides');
  assert.equal(seen.did.length, 1);
});

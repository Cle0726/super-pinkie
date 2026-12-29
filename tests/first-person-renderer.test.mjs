import {test,before,after} from 'node:test';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openNativePhrases} from './helpers/native-phrases.mjs';
let browser;
before(async()=>{browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');});
after(async()=>browser?.close());
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

test('the bundled plugin rewrites both outbound reply paths and preserves other payload fields', async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-renderer-'));
  t.after(() => fs.rmSync(temporary, {recursive: true, force: true}));
  const fakeSDK = path.join(temporary, 'node_modules/openclaw');
  fs.mkdirSync(fakeSDK, {recursive: true});
  fs.writeFileSync(path.join(fakeSDK, 'package.json'), JSON.stringify({type: 'module',
    exports: {'./plugin-sdk/plugin-entry': './entry.mjs'}}));
  fs.writeFileSync(path.join(fakeSDK, 'entry.mjs'), 'export const definePluginEntry = value => value;\n');
  const source = fileURLToPath(new URL('../services/first-person-renderer/index.mjs', import.meta.url));
  const entry = path.join(temporary, 'index.mjs');
  fs.copyFileSync(source, entry);
  const {default: plugin} = await import(pathToFileURL(entry));
  const hooks = new Map();
  plugin.register({on: (name, callback) => hooks.set(name, callback)});
  assert.deepEqual(await hooks.get('message_sending')({content: '我来帮你'}), {content: '碧琪来帮你'});
  const payload = {text: '我做好了', content: '我在', caption: '我的图', mediaUrl: '/image.png'};
  const result = await hooks.get('reply_payload_sending')({payload});
  assert.deepEqual(result.payload, {text: '碧琪做好了', content: '碧琪在', caption: '碧琪的图', mediaUrl: '/image.png'});
  assert.deepEqual((await hooks.get('reply_payload_sending')(result)).payload, result.payload);
  assert.equal(await hooks.get('reply_payload_sending')({payload: null}), undefined);
});

test('Metre bypasses the first-person replacement plugin on both outbound paths', async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-renderer-metre-'));
  t.after(() => fs.rmSync(temporary, {recursive: true, force: true}));
  const fakeSDK = path.join(temporary, 'node_modules/openclaw');
  fs.mkdirSync(fakeSDK, {recursive: true});
  fs.writeFileSync(path.join(fakeSDK, 'package.json'), JSON.stringify({type: 'module', exports: {'./plugin-sdk/plugin-entry': './entry.mjs'}}));
  fs.writeFileSync(path.join(fakeSDK, 'entry.mjs'), 'export const definePluginEntry = value => value;\n');
  const entry = path.join(temporary, 'index.mjs');
  fs.copyFileSync(new URL('../services/first-person-renderer/index.mjs', import.meta.url), entry);
  const {default: plugin} = await import(pathToFileURL(entry));
  const hooks = new Map();
  plugin.register({on: (name, callback) => hooks.set(name, callback)});
  for (const ctx of [{agentId: 'metre'}, {sessionKey: 'agent:metre:test'}]) {
    assert.equal(await hooks.get('message_sending')({content: '我来帮你'}, ctx), undefined);
    assert.equal(await hooks.get('reply_payload_sending')({payload: {text: '我做好了'}}, ctx), undefined);
  }
});

test('first-person rendering keeps code, links, 我们 and idioms, and both copies agree', async t => {
  const {renderFirstPerson} = await import('../services/mode-architecture/first-person.mjs');
  const cases = [
    ['我来帮你', '碧琪来帮你'],
    ['我们一起看看，我先打开', '我们一起看看，碧琪先打开'],
    ['先做个自我介绍：我是碧琪，做事忘我', '先做个自我介绍：我是碧琪，做事忘我'],
    ['我改了 `print("我")`，链接 [我的](https://x.cn/我) 也在', '碧琪改了 `print("我")`，链接 [碧琪的](https://x.cn/我) 也在'],
    ['我写好了：\n```js\nconst me = "我";\n```\n我再检查', '碧琪写好了：\n```js\nconst me = "我";\n```\n碧琪再检查'],
    ['见 https://a.cn/我/b 我', '见 https://a.cn/我/b 碧琪'],
    ['看代码：\n```py\nprint(我)\n# 我是注释\n```\n我跑过了', '看代码：\n```py\nprint(我)\n# 我是注释\n```\n碧琪跑过了'],
    ['还没写完：\n```\n第一行\n我是第二行', '还没写完：\n```\n第一行\n我是第二行'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(renderFirstPerson(input), expected);
    assert.equal(renderFirstPerson(expected), expected);
  }
  assert.equal(renderFirstPerson(null), null);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-renderer-same-'));
  t.after(() => fs.rmSync(temporary, {recursive: true, force: true}));
  const fakeSDK = path.join(temporary, 'node_modules/openclaw');
  fs.mkdirSync(fakeSDK, {recursive: true});
  fs.writeFileSync(path.join(fakeSDK, 'package.json'), JSON.stringify({type: 'module', exports: {'./plugin-sdk/plugin-entry': './entry.mjs'}}));
  fs.writeFileSync(path.join(fakeSDK, 'entry.mjs'), 'export const definePluginEntry = value => value;\n');
  const entry = path.join(temporary, 'index.mjs');
  fs.copyFileSync(fileURLToPath(new URL('../services/first-person-renderer/index.mjs', import.meta.url)), entry);
  const {default: plugin} = await import(pathToFileURL(entry));
  const hooks = new Map();
  plugin.register({on: (name, callback) => hooks.set(name, callback)});
  for (const [input, expected] of cases) assert.deepEqual(await hooks.get('message_sending')({content: input}), {content: expected});
  const shared = fs.readFileSync(new URL('../services/mode-architecture/first-person.mjs', import.meta.url), 'utf8');
  const embedded = fs.readFileSync(new URL('../services/first-person-renderer/index.mjs', import.meta.url), 'utf8');
  const rules = text => text.slice(text.indexOf('const KEEP_WORDS'), text.indexOf('\n}\n', text.indexOf('function renderFirstPerson')) ).replace('export ', '');
  assert.equal(rules(embedded), rules(shared));
});

test('Metre keeps plain UI localization when switching modes', async () => {
  const page=await openNativePhrases(browser);
  try {
    const snapshot=await page.evaluate(()=>{
      const root=document.createElement('div');
      root.innerHTML='<span>New messages</span><button class="shell-chrome-controls__custodian" title="Ask C.le." aria-label="Ask C.le.">Ask C.le.</button>';
      document.body.append(root);
      const [plain,ask]=root.children;
      const text=ask.firstChild;
      const state=()=>[plain.textContent,text.nodeValue,ask.title,ask.getAttribute('aria-label')];
      const setMode=mode=>{
        document.documentElement.setAttribute('data-laolao-mode',mode);
        window.dispatchEvent(new CustomEvent('laolao:modechange'));
      };
      setMode('chat');
      window.Pinkie.phrases.localizeAddedSubtree(root);
      const chat=state();
      setMode('metre');
      const metre=state();
      const newPlain=document.createElement('span');
      newPlain.textContent='New messages';
      root.append(newPlain);
      const newAsk=document.createElement('button');
      newAsk.className='shell-chrome-controls__custodian';
      newAsk.title='Ask C.le.';
      newAsk.textContent='Ask C.le.';
      root.append(newAsk);
      window.Pinkie.phrases.localizeAddedSubtree(root);
      const metreNew=[newPlain.textContent,newAsk.textContent,newAsk.title];
      setMode('chat');
      return {chat,metre,metreNew,restored:state(),sameNode:ask.firstChild===text};
    });
    assert.deepEqual(snapshot.chat,['有新消息','问问碧琪','问问碧琪','问问碧琪']);
    assert.deepEqual(snapshot.metre,['有新消息','Ask C.le.','Ask C.le.','Ask C.le.']);
    assert.deepEqual(snapshot.metreNew,['有新消息','Ask C.le.','Ask C.le.']);
    assert.deepEqual(snapshot.restored,snapshot.chat);
    assert.equal(snapshot.sameNode,true);
  }finally{await page.close();}
});

test('first-person rendering leaves alone what 碧琪 is not saying about herself, and does not repeat the name in one sentence', async () => {
  const {renderFirstPerson: r} = await import('../services/mode-architecture/first-person.mjs');
  const cases = [
    // 同一句里逗号后的主语省掉；换了人、换了句、不是主语时不省
    ['我看了一下，我觉得可以，我先改配色。我再截图。', '碧琪看了一下，觉得可以，先改配色。碧琪再截图。'],
    ['我改好了，你看看，我再调', '碧琪改好了，你看看，碧琪再调'],
    ['这是我的方案，我觉得不错', '这是碧琪的方案，碧琪觉得不错'],
    ['我查了，我这边没问题，我的建议是先备份', '碧琪查了，碧琪这边没问题，碧琪的建议是先备份'],
    // 引号里是按钮名、用户的原话、起草的句子
    ['你可以点「帮我改成暗色」，我马上改。', '你可以点「帮我改成暗色」，碧琪马上改。'],
    ['你说“我想要简单点”，我就删了两块', '你说“我想要简单点”，碧琪就删了两块'],
    // 引用行和两条分隔线之间是替用户写的稿子
    ['> 我想请三天假\n我按正式语气写的', '> 我想请三天假\n碧琪按正式语气写的'],
    ['写好了：\n\n---\n大家好，我想请假。\n---\n\n我按正式语气写的。', '写好了：\n\n---\n大家好，我想请假。\n---\n\n碧琪按正式语气写的。'],
    ['大家好，我叫小王，我喜欢画画。\n我写了两版。', '大家好，我叫小王，我喜欢画画。\n碧琪写了两版。'],
    // 路径、文件名、系统里的名字
    ['文件在 ~/Documents/我的项目/a.txt，我的简历.docx 也在。', '文件在 ~/Documents/我的项目/a.txt，我的简历.docx 也在。'],
    ['放在 C:\\Users\\我\\Desktop 了，我没动别的', '放在 C:\\Users\\我\\Desktop 了，碧琪没动别的'],
    ['打开「我的电脑」，我来教你', '打开「我的电脑」，碧琪来教你'],
    ['在我的文档里，我找到了', '在我的文档里，碧琪找到了'],
    // 「我国、我方」不是碧琪自己；「我方案、我省了」是
    ['我国的标准是这样，我方案如下', '我国的标准是这样，碧琪方案如下'],
    ['我方认为可行；我校对了一遍，我省了一步', '我方认为可行；碧琪校对了一遍，省了一步'],
    ['你我之间，我们一起，时不我待', '你我之间，我们一起，时不我待'],
    // 碧琪的自我介绍本来就说出了名字，原样留着（不是「碧琪是碧琪」）；同一句后面的主语照常省掉，别的句子照常换
    ['我是碧琪，我来帮你看看。我先打开文件', '我是碧琪，来帮你看看。碧琪先打开文件'],
    ['大家好，我叫碧琪！我最喜欢派对', '大家好，我叫碧琪！碧琪最喜欢派对'],
    ['我就是碧琪呀，我是来帮你的', '我就是碧琪呀，是来帮你的'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(r(input), expected);
    assert.equal(r(expected), expected, `idempotent: ${input}`);
  }
});

test('first-person rendering replaces 我 that only happens to look like a set phrase, and keeps drafts written for the user', async () => {
  const {renderFirstPerson: r} = await import('../services/mode-architecture/first-person.mjs');
  const replaced = [
    ['剧本我帮你改好啦', '剧本碧琪帮你改好啦'],
    ['除非我记错了', '除非碧琪记错了'],
    ['这是来自我的祝福', '这是来自碧琪的祝福'],
    ['我执行一下这个脚本', '碧琪执行一下这个脚本'],
    ['我叫你起床啦', '碧琪叫你起床啦'],
    ['24/7我都在', '24/7碧琪都在'],
    ['我看了README.md', '碧琪看了README.md'],
    ['打开 https://a.com我帮你看', '打开 https://a.com碧琪帮你看'],
    ['我问了老板，老板回复，我下周出差', '碧琪问了老板，老板回复，碧琪下周出差'],
    ['写好了：\n\n```\n我想请假\n```\n我再检查一遍', '写好了：\n\n```\n我想请假\n```\n碧琪再检查一遍'],
  ];
  for (const [input, expected] of replaced) {
    assert.equal(r(input), expected);
    assert.equal(r(expected), expected, `idempotent: ${input}`);
  }
  const kept = [
    '帮你写好了：\n亲爱的老师：\n我想请一天假。\n\n此致\n敬礼',
    '你可以回他：我明天到。',
    '翻译过来就是：我爱你。',
    '小明：我饿了。',
    '给你推荐《我怀念的》',
    '他发来“我想请假。\n我病了。”',
  ];
  for (const text of kept) assert.equal(r(text), text);
});

test('text still being written is not replaced inside an unclosed quote', async () => {
  const {planFirstPerson, applyFirstPerson} = await import('../services/mode-architecture/first-person.mjs');
  const partial = text => applyFirstPerson(text, planFirstPerson(text, {partial: true}));
  assert.equal(partial('我们走「我不'), '我们走「我不');
  assert.equal(partial('我帮你看看。然后我'), '碧琪帮你看看。然后我');
});

test('a message sent somewhere else on the user\'s behalf keeps the user\'s own 我', async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-renderer-send-'));
  t.after(() => fs.rmSync(temporary, {recursive: true, force: true}));
  const fakeSDK = path.join(temporary, 'node_modules/openclaw');
  fs.mkdirSync(fakeSDK, {recursive: true});
  fs.writeFileSync(path.join(fakeSDK, 'package.json'), JSON.stringify({type: 'module', exports: {'./plugin-sdk/plugin-entry': './entry.mjs'}}));
  fs.writeFileSync(path.join(fakeSDK, 'entry.mjs'), 'export const definePluginEntry = value => value;\n');
  const entry = path.join(temporary, 'index.mjs');
  fs.copyFileSync(new URL('../services/first-person-renderer/index.mjs', import.meta.url), entry);
  const {default: plugin} = await import(pathToFileURL(entry));
  const hooks = new Map();
  plugin.register({on: (name, callback) => hooks.set(name, callback)});
  const ctx = {sessionKey: 'agent:main:main', channelId: 'user:ou_me'};
  const call = (params, toolName = 'message') => hooks.get('before_tool_call')({toolName, params}, ctx);
  const sending = (content, to) => hooks.get('message_sending')({content, to}, {sessionKey: ctx.sessionKey});

  call({action: 'send', target: 'user:ou_zhang', message: '我明天晚上八点到'});
  assert.equal(await sending('我明天晚上八点到', 'user:ou_zhang'), undefined);
  // 回给用户自己的确认照换
  assert.deepEqual(await sending('发好了：我明天晚上八点到。我记下了', 'user:ou_me'),
    {content: '发好了：碧琪明天晚上八点到。碧琪记下了'});
  // 发到当前会话、或没写发给谁：是碧琪在说话
  call({action: 'send', target: 'ou_me', message: '我提醒你喝水'});
  assert.deepEqual(await sending('我提醒你喝水', 'user:ou_me'), {content: '碧琪提醒你喝水'});
  call({action: 'send', message: '我做好啦'});
  assert.deepEqual(await sending('我做好啦', 'user:ou_me'), {content: '碧琪做好啦'});
  // 别的工具不记
  call({target: 'user:ou_zhang', message: '我在路上'}, 'other');
  assert.deepEqual(await sending('我在路上', 'user:ou_zhang'), {content: '碧琪在路上'});
});

test('the phone sees the same replacement as the computer, and only in assistant messages', async () => {
  const {phoneDisplayFrame: show} = await import('../services/mode-architecture/phone-link.mjs');
  const frame = value => JSON.stringify(value);
  const text = value => [{type: 'text', text: value}];
  const delta = JSON.parse(show(frame({type: 'event', event: 'chat', payload: {sessionKey: 'agent:main:main', state: 'delta', deltaText: '我', message: {role: 'assistant', content: text('我来看看我')}}})));
  assert.equal(delta.payload.message.content[0].text, '碧琪来看看我');
  assert.deepEqual([delta.payload.deltaText, delta.payload.replace], ['碧琪来看看我', true]);
  const history = JSON.parse(show(frame({type: 'res', id: '1', ok: true, payload: {sessionKey: 'agent:main:main', messages: [{role: 'user', content: text('我想问')}, {role: 'assistant', content: text('我查到了')}]}})));
  assert.deepEqual(history.payload.messages.map(message => message.content[0].text), ['我想问', '碧琪查到了']);
  const agent = JSON.parse(show(frame({type: 'event', event: 'agent', payload: {sessionKey: 'agent:main:main', stream: 'assistant', data: {text: '我好了。'}}})));
  assert.equal(agent.payload.data.text, '碧琪好了。');
  for (const untouched of [
    frame({type: 'event', event: 'chat', payload: {sessionKey: 'agent:metre:main', state: 'final', message: {role: 'assistant', content: text('我好了')}}}),
    frame({type: 'event', event: 'agent', payload: {stream: 'tool', data: {text: '我'}}}),
    frame({type: 'res', id: '2', ok: true, payload: {messages: [{role: 'user', content: '我'}]}}),
    '不是 JSON 的我', 'ping',
  ]) assert.equal(show(untouched), untouched);
});

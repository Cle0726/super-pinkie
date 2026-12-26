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

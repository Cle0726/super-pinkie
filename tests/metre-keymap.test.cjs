// L38：用内核真实入口验证键盘路由，快捷键表取自产品。
// 1) 单按 ? 打开同一张一览（openShortcuts），输入框 / 编辑器里 / 开着模态弹层时不拦；
// 2) Windows / Linux 的 Ctrl+B 真能显示 / 隐藏侧栏（原生 ⌘B 只认 metaKey）；
// 3) 一览补上 K3 / K2 / ?，发送键偏好为 Ctrl/⌘+Enter 时发送 / 换行按偏好写；
// 4) 模式对照：其他五个模式下一览是同一个数组、按键一个都不拦。
// 移除内核监听后再派发相同按键，检查没有第二套处理器接管。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const INJ = path.join(ROOT, 'ui/injections');
const read = (file) => fs.readFileSync(path.join(INJ, file), 'utf8');
const MODES = ['chat', 'project', 'thinking', 'learning', 'unrestricted', 'metre'];
const OTHER_MODES = MODES.filter((m) => m !== 'metre');
const plain = (v) => JSON.parse(JSON.stringify(v));

const rows = (groups) => plain(groups).flatMap(([title, list]) => list.map(([label, keys]) => [title, label, keys]));
const row = (groups, label) => rows(groups).find(([, l]) => l === label);
for (const mac of [false, true]) test('内核快捷键、输入保护与一览一致 ' + (mac ? 'Mac' : 'Windows'), async t => {
  const {metrePage} = await import('./helpers/metre-page.mjs');
  const page = await metrePage(t, () => !!window.Pinkie?.metreKeymap && !!window.PinkieArtifacts?.shortcutGroups, mac => {
    Object.defineProperty(navigator, 'platform', {value: mac ? 'MacIntel' : 'Win32'});
  }, mac);
  const result = await page.evaluate(({modes}) => {
    const api = window.Pinkie.metreKeymap;
    const list = window.PinkieArtifacts.shortcutGroups().map(({title,items}) => [title,items]);
    const original = JSON.parse(JSON.stringify(list));
    const shell = document.createElement('openclaw-app-shell');
    const textarea = document.createElement('textarea');
    const editor = document.createElement('div');
    editor.className = 'monaco-editor';
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(shell, textarea, editor);
    let opens = 0, toggles = 0;
    shell.toggleNavigationSurface = () => toggles++;
    window.PinkieArtifacts = {openShortcuts: () => { opens++; }};
    const q = {key: '?', shiftKey: true};
    const b = {key: 'b', ctrlKey: true};
    function press(init, target = document.body, prevented = false) {
      const event = new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...init});
      if (prevented) event.preventDefault();
      const prev = [opens, toggles];
      target.dispatchEvent(event);
      return [opens - prev[0], toggles - prev[1], event.defaultPrevented];
    }
    let captured = false;
    document.addEventListener('keydown', e => { captured = e.defaultPrevented; }, {capture: true, once: true});
    const plain = [press(q), press(q), press(b)];
    const ignore = [press(q, textarea), press(q, editor), press({...q, isComposing:true}),
      press({...q, repeat:true}), press({...q, ctrlKey:true}), press(b, editor),
      press({...b, shiftKey:true}), press({...b, altKey:true})];
    document.body.append(modal);
    ignore.push(press(q));
    modal.remove();
    const handled = [press(q, document.body, true), press(b, document.body, true)];
    shell.remove();
    ignore.push(press(b));
    document.body.append(shell);
    const got = api.groups(list);
    localStorage.setItem('pinkie.metre.prefs.sendKey', 'modifier-enter');
    const modified = api.groups(list);
    const others = modes.map(mode => {
      document.documentElement.dataset.laolaoMode = mode;
      return {same: api.groups(list) === list, q: press(q), b: press(b)};
    });
    document.documentElement.dataset.laolaoMode = 'metre';
    window.removeEventListener('keydown', api.question, true);
    document.removeEventListener('keydown', api.sidebar);
    const detached = [press(q), press(b)];
    return {captured, plain, ignore, handled, got, modified, others, list, original, detached};
  }, {modes: OTHER_MODES});
  assert.equal(result.captured, true);
  assert.deepEqual(result.detached, [[0,0,false], [0,0,false]]);
  assert.deepEqual(result.plain, [[1,0,true], [1,0,true], mac ? [0,0,false] : [0,1,true]]);
  for (const [index, action] of result.ignore.entries()) assert.deepEqual(action, [0,0,false], '保护场景 ' + index);
  for (const action of result.handled) assert.deepEqual(action, [0,0,true]);
  for (const mode of result.others) assert.deepEqual(mode, {same:true, q:[0,0,false], b:[0,0,false]});
  assert.deepEqual(result.list, result.original);
  const {got} = result;
  assert.deepEqual(row(got, '打开侧栏第 1–9 个会话'), ['会话', '打开侧栏第 1–9 个会话', mac ? '⌘1 … ⌘9' : 'Ctrl+1 … Ctrl+9']);
  assert.deepEqual(row(got, '下一个 / 上一个会话'), ['会话', '下一个 / 上一个会话', mac ? '⌃Tab / ⌃⇧Tab' : 'Ctrl+Tab / Ctrl+Shift+Tab']);
  assert.deepEqual(row(got, '停止正在回答的这一轮'), ['输入框', '停止正在回答的这一轮', 'Esc']);
  assert.deepEqual(row(got, '清空输入框'), ['输入框', '清空输入框', 'Esc 连按两下']);
  assert.deepEqual(row(got, '快捷键一览'), ['全局', '快捷键一览', (mac ? '⌘/' : 'Ctrl+/') + ' · ?']);
  assert.deepEqual(row(got, '发送'), ['输入框', '发送', 'Enter'], '默认发送键不变');
  // 原有每一行都还在、顺序不变，只多了 4 行
  const before = rows(result.original).map(([t, l]) => t + '/' + l);
  const after = rows(got).map(([t, l]) => t + '/' + l);
  assert.equal(after.length, before.length + 4);
  assert.deepEqual(after.filter((x) => before.includes(x)), before);
  assert.deepEqual(row(result.modified, '发送'), ['输入框', '发送', mac ? '⌘Enter' : 'Ctrl+Enter']);
  assert.deepEqual(row(result.modified, '换行'), ['输入框', '换行', mac ? 'Enter · ⇧Enter' : 'Enter · Shift+Enter']);
});

test('工作区和偏好仍使用快捷键表对应的键位', async t => {
  const {metrePage}=await import('./helpers/metre-page.mjs');
  const page=await metrePage(t,()=>!!window.Pinkie?.metreWorkspace,()=>{
    Object.defineProperty(navigator,'platform',{value:'Win32'});
    document.body.innerHTML='<aside class="sidebar"><div class="laolao-session-controls"></div><div id="laolao-session-manager"><div class="session-row-host sidebar-recent-session--active"><a class="sidebar-recent-session__link">1</a></div><div class="session-row-host"><a class="sidebar-recent-session__link">2</a></div></div></aside><div class="agent-chat__input"><textarea></textarea></div>';
  });
  const r=await page.evaluate(()=>{
    const api=window.Pinkie.metreWorkspace,links=[...document.querySelectorAll('.sidebar-recent-session__link')],clicks=[0,0],box=document.querySelector('.agent-chat__input textarea');links.forEach((l,i)=>l.onclick=()=>clicks[i]++);
    function press(init,target=null,stamp=1000){const e=new KeyboardEvent('keydown',{cancelable:true,...init});Object.defineProperty(e,'target',{value:target});Object.defineProperty(e,'timeStamp',{value:stamp});return [api.handleKey(e),e.defaultPrevented];}
    const digit=press({key:'2',code:'Digit2',ctrlKey:true}),next=press({key:'Tab',ctrlKey:true}),previous=press({key:'Tab',ctrlKey:true,shiftKey:true});
    const stop=document.createElement('button');stop.className='chat-send-btn--stop';stop.textContent='stop';let stops=0;stop.onclick=()=>stops++;box.parentNode.append(stop);const stopped=press({key:'Escape'});stop.remove();
    box.value='draft';const first=press({key:'Escape'},box,2000),at501=press({key:'Escape'},box,2501),still=box.value,at500=press({key:'Escape'},box,3001),cleared=box.value;
    return {digit,next,previous,clicks,stopped,stops,first,at501,still,at500,cleared};
  });
  assert.deepEqual(r,{digit:['jump',true],next:['jump',true],previous:['jump',true],clicks:[0,3],stopped:['stop',true],stops:1,first:[false,false],at501:[false,false],still:'draft',at500:['clear',true],cleared:''});
  // Persisted send-key and IME behavior remain protected in metre-prefs/B81.
  for (const name of ['laolao-head.fragment.html','regions.json']) assert.doesNotMatch(read(name),/laolao-metre-prefs\.js/);
});
test('一览画表时交给 Metre 补行；补行没加载时照旧画原表', async t => {
  const {metrePage} = await import('./helpers/metre-page.mjs');
  const page = await metrePage(t, () => !!window.PinkieArtifacts?.openShortcuts);
  const rendered = await page.evaluate(async () => {
    const api = window.PinkieArtifacts;
    const groups = () => [...document.querySelectorAll('.pinkie-shortcuts__group')].map(group => [
      group.querySelector('h4').textContent,
      [...group.querySelectorAll('.pinkie-shortcuts__row')].map(row => [row.querySelector('dt').textContent,row.querySelector('dd').textContent])
    ]);
    const keymap = Object.getOwnPropertyDescriptor(window.Pinkie,'metreKeymap');
    const injected = [['全局', [['快捷键一览', 'Ctrl+/ · ?']]]];
    try {
      delete window.Pinkie.metreKeymap;
      const first = await api.openShortcuts();
      const fallback = groups();
      const base = api.shortcutGroups().map(({title,items})=>[title,items]);
      first.close();
      Object.defineProperty(window.Pinkie,'metreKeymap',{configurable:true,value:{groups:() => injected}});
      const second = await api.openShortcuts();
      const augmented = groups();
      second.close();
      return {base, fallback, augmented, injected};
    } finally {
      if (keymap) Object.defineProperty(window.Pinkie,'metreKeymap',keymap); else delete window.Pinkie.metreKeymap;
    }
  });
  // Native phrases can localize the displayed Delete key; preserve every
  // row and key while comparing this known spelling equivalent.
  const keySpelling = groups=>groups.map(([title,items])=>[title,items.map(([label,keys])=>[label,keys==='删除'?'Delete':keys])]);
  assert.deepEqual(keySpelling(rendered.fallback), keySpelling(rendered.base), '没有内核接口时原表');
  assert.deepEqual(rendered.augmented, rendered.injected);
});

test('内核独立加载快捷键', () => {
  for (const name of ['laolao-head.fragment.html', 'regions.json']) assert.doesNotMatch(read(name), /laolao-metre-keymap\.js/);
});

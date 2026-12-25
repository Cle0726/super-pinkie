// 输入框下面的「工具箱」、模式专属按钮和首页的空白新会话（11-12 用户反馈）。
// 这几块在 Edge + 假网关里点过、截过图（docs/AUDIT-1112-HANDOFF.md 第 10 节）；这里守住不能被改回去的几条。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

test('the tray is registered and only folds controls while its script marked the page',async()=>{
  const head=read('ui/injections/laolao-head.fragment.html');
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-composer-tray.css');
  assert.match(head,/<script defer src="\/laolao-composer-tray\.js\?v=/);
  const {nativeTrayRules, nativeTrayStyleText} = await import('./helpers/native-composer-tray-style.mjs');
  const css=await nativeTrayStyleText();
  // Every rule that hides an original control, whether important or not,
  // must be gated on html[data-pinkie-tray="1"].
  const hidden = (await nativeTrayRules()).filter(rule => rule.display === 'none');
  assert.ok(hidden.some(rule => rule.selector.includes('.agent-chat__attach-menu')));
  assert.ok(hidden.some(rule => rule.selector.includes('.pinkie-composer-chips')));
  for (const rule of hidden) {
    if (rule.selector.includes('#laolao-project-scope') || rule.selector.includes('data-laolao-plain-composer') && rule.selector.endsWith('.pinkie-tray-btn')) continue;
    assert.match(rule.selector,/html\[data-pinkie-tray="1"\]/,rule.selector);
  }
  // Only controls in their default state fold away; a non-default one stays visible.
  assert.match(css,/\.laolao-research-btn:not\(\.is-on\)/);
  assert.match(css,/\.pinkie-chip--web\[aria-pressed="true"\]/);
  assert.match(css,/\.pinkie-chip--style\[data-style="default"\]/);
  const js=read('ui/injections/laolao-composer-tray.js');
  assert.match(js,/root\.setAttribute\('data-pinkie-tray', '1'\)/);
  // Rows forward the click to the original control instead of re-implementing it.
  assert.match(js,/node\.click\(\)/);
  assert.match(js,/option\.click\(\)/);
});

test('mode-only chips: 工作程度 in project mode, 想法取向 in ideas mode, kept outside the tray',async()=>{
  const {nativeSessionToolsCode}=await import('./helpers/native-session-tools-fixture.mjs');
  const tools=await nativeSessionToolsCode();
  assert.match(tools,/project:\{field:`pace`/);
  assert.match(tools,/thinking:\{field:`lens`/);
  for(const value of ['fast','strict','diverge','converge','critic'])assert.ok(tools.includes('value:`'+value+'`'),value);
  // The mode chip remains a direct child of composer controls, not inside the shared chip host.
  assert.match(tools,/let ([\w$]+)=[\w$]+\.unread\?null:[^;]+,([\w$]+)=([\w$]+)\.querySelector\(`:scope > \.pinkie-chip--mode`\);\1\?\2\?\2\.replaceWith\(\1\):\3\.append\(\1\):\2\?\.remove\(\)/);
  // A missing web field defaults true, and failed reads are marked unread then retried.
  assert.match(tools,/([\w$]+)=>\(\{style:`default`,\.\.\.\1,web:\1\.web!==!1\}\)/);
  assert.match(tools,/\{style:`default`,web:!0,unread:!0\}/);
  assert.match(tools,/unread\)\{[^;]+;for\(let ([\w$]+) of\[[^\]]+\]\)[^}]*?\1\.disabled=!0[^}]*?还没读到这个会话的设置，会自动重试/);
  // Confirm the stored field before announcing a successful change; in-run messages get next-turn copy.
  assert.match(tools,/toast\([\w$]+\([\w$]+,([\w$]+)\.field,([\w$]+)\)\?[\w$]+\(\1\.toast\[\2\]\):[\w$]+\)/);
  assert.match(tools,/([\w$]+)=>[\w$]+\(\)\?`\$\{\1\}（这一轮已经在回了，从下一条消息开始）`:\1/);
  assert.match(tools,/toast\([\w$]+\([\w$]+,`web`,([\w$]+)\)\?\1\?`这个会话可以联网了`:`这个会话不再联网搜索`:[\w$]+\)/);
  // The unbound-folder label is only noise outside project mode.
  assert.match(read('ui/injections/laolao-sidebar.js'),/label\.dataset\.bound=binding\?'true':'false'/);
  assert.match(await (await import('./helpers/native-composer-tray-style.mjs')).nativeTrayStyleText(),/html:not\(\[data-laolao-mode="project"\]\) #laolao-project-scope\[data-bound="false"\]/);
});

test('home binds the composer to a blank new session instead of borrowing the last one',()=>{
  const home=read('ui/injections/laolao-startup-home.js');
  // Prepared quietly and without navigating; the home page decides when to switch.
  assert.match(home,/api\.createSession\(\{quiet: true, stay: true\}\)/);
  // An existing blank session is reused only after its history proves it has no messages.
  assert.match(home,/chat\.history', \{sessionKey: item\.key, limit: 1\}/);
  // Sending from a ready draft neither creates nor navigates again.
  assert.match(home,/if \(useDraft\) \{ \/\*/);
  // The fallback path carries the model and thinking level seen on the home page.
  assert.match(home,/async function carrySettings\(from, to, selected\)/);
  assert.match(home,/patch\.thinkingLevel = row\.thinkingLevel/);
  // The draft is neither a recent item nor a sidebar row before its first message.
  assert.match(home,/item\.key !== draft\?\.key/);
  const list=read('ui/injections/laolao-session-list.js');
  assert.match(list,/s\.key !== homeDraft/);
  const sidebar=read('ui/injections/laolao-sidebar.js');
  assert.match(sidebar,/if\(!options\.stay\)navigateSession\(key\)/);
  assert.match(sidebar,/createSession: \(options = \{\}\) => createProjectSession\(null, \{\.\.\.options, plain: true\}\)/);
});

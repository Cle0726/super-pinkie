import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {metrePage} from './helpers/metre-page.mjs';
import {fileURLToPath} from 'node:url';

const read = rel => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const nativeStyles = await controlStyles('.pk-mcmd__status');
const css = [...nativeStyles.matchAll(/[^{}]*\.pk-mcmd[^{}]*\{[^{}]*\}/g)].map(m => m[0]).join('\n');
const head = read('../ui/injections/laolao-head.fragment.html');
const regions = JSON.parse(read('../ui/injections/regions.json'));
const t = text => [{type: 'text', text}];
const HISTORY = [
  {role: 'user', content: t('跑一下测试'), timestamp: 1},
  {role: 'assistant', content: [{type: 'toolCall', id: 'c1', name: 'exec', arguments: {command: 'npm test -- --grep login'}}], timestamp: 2},
  {role: 'toolResult', toolCallId: 'c1', toolName: 'exec', isError: true, content: t('\x1b[31mFAIL\x1b[0m tests/login.test.js\n\n(Command exited with code 1)'), timestamp: 3},
  {role: 'assistant', content: [{type: 'toolCall', id: 'c2', name: 'exec', arguments: {command: 'npm run dev'}}], timestamp: 4},
  {role: 'toolResult', toolCallId: 'c2', toolName: 'exec', content: t('Command still running (session dawn-glade, pid 29891). Use process for follow-up.'), timestamp: 5},
  {role: 'assistant', content: [{type: 'toolCall', id: 'r1', name: 'read', arguments: {path: 'README.md'}}], timestamp: 6},
  {role: 'toolResult', toolCallId: 'r1', toolName: 'read', content: t('# proj'), timestamp: 7},
];
test('native command headers and stylesheet replace both legacy injections', () => {
  assert.doesNotMatch(head, /laolao-metre-cmdout\.js/);
  assert.doesNotMatch(head, /laolao-metre-cmdout\.css/);
  const files = regions.regions.find(r => r.id === 'metre').files;
  assert.ok(!files.includes('laolao-metre-cmdout.css') && !files.includes('laolao-metre-cmdout.js'));
  assert.doesNotMatch(css, /!\s*important/i);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{/g) || [];
  assert.ok(rules.length >= 5, 'has rules');
  for (const rule of rules) {
    for (const sel of rule.slice(0, -1).split(',')) assert.match(sel.trim(), /^html\[data-laolao-mode=(?:"metre"|metre)\]/, 'scoped to Metre: ' + sel.trim());
  }
});

// linux-review 12:28Z（#444 评论 7218279617）：夜间失败色只写在 [data-pinkie-night] 下，Metre 夜间只带 data-theme="dark" 时
// 会停在日间 #9A3B2F（对夜间底 #151514 约 2.6:1）。颜色必须跟皮肤的日夜变量走，不自己按 data-pinkie-night 分日夜。
test('status colours follow the Metre skin variables, so night works with data-theme="dark" too', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(bare, /\.pk-mcmd__status\[data-kind=(?:"fail"|fail)\]\s*\{\s*color:\s*var\(--metre-danger\b/, 'fail colour is the skin --metre-danger');
  assert.doesNotMatch(bare, /\[data-pinkie-night\]/, 'no rule that only applies under data-pinkie-night');
  for (const m of bare.matchAll(/color:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^var\(--metre-[\w-]+/, 'every colour comes from a Metre skin variable: ' + m[1].trim());
});

// uireview 15:26Z（#444 截图审，run 46009337154）：日间按钮字用 --metre-muted（#77736B）叠在 #F7F6F3 上只有 4.18–4.37，
// 12px 正文要 4.5；命令行用 <code> 时被通用 code 样式铺了一块底色和内边距。按钮字改用 --metre-text，命令行改成 <span>。
test('copy buttons use --metre-text (not the muted grey) and the command line is a plain span, not a <code>', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const btn = bare.match(/\.pk-mcmd__btn\s*\{([^}]*)\}/);
  assert.ok(btn, 'has a .pk-mcmd__btn rule');
  assert.match(btn[1], /(?:^|[;\s])color:\s*var\(--metre-text\b/, 'button text is --metre-text');
  assert.doesNotMatch(btn[1], /--metre-muted/, 'button text is not the muted grey (under 4.5 by day)');
});

test('native command headers and terminal output', async ctx => {
  const page = await metrePage(ctx, () => !!window.Pinkie?.metreCmdout, history => {
    const pane = document.createElement('openclaw-chat-pane');
    pane.state = {chatMessages: history};
    pane.innerHTML = '<div class="pinkie-process">' + ['c1','c2','r1'].map(id =>
      `<div class="chat-tool-msg-collapse"><div class="chat-tool-msg-summary" data-call="${id}"></div><div class="chat-tool-msg-body"><pre>original</pre></div></div>`
    ).join('') + '</div>';
    document.body.append(pane);
    window.__pinkieToolKind = {rowCallId: row => row.dataset.call};
  }, HISTORY);
  const paint = mode => page.evaluate(async mode => {
    document.documentElement.dataset.laolaoMode = mode;
    const api = window.Pinkie.metreCmdout;
    api.paint();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return [...document.querySelectorAll('.chat-tool-msg-body')].map(body => {
      const headers = body.querySelectorAll('.pk-mcmd');
      if (!headers.length) return null;
      const header = headers[0];
      const line = header.querySelector('.pk-mcmd__line');
      const status = header.querySelector('.pk-mcmd__status');
      return [headers.length, body.firstElementChild === header, line.tagName, line.textContent, status.dataset.kind,
        status.textContent, ...[...header.querySelectorAll('button')].map(b => b.textContent)];
    });
  }, mode);
  const expected = [
    [1,true,'SPAN','$ npm test -- --grep login','fail','退出码 1','复制命令','复制输出'],
    [1,true,'SPAN','$ npm run dev','running','还在后台跑','复制命令','复制输出'], null,
  ];
  assert.deepEqual(await paint('metre'), expected);
  assert.deepEqual(await paint('metre'), expected);
  for (const mode of ['chat','project']) assert.deepEqual(await paint(mode), [null,null,null]);
  const invoke = (method, ...args) => page.evaluate(([name, values]) => window.Pinkie.metreCmdout[name](...values), [method, args]);
  await ctx.test('command line comes from the call arguments (object, JSON string, cmd, argv)', async () => {
    assert.equal(await invoke('commandOf', {command: 'npm test'}), 'npm test');
    assert.equal(await invoke('commandOf', '{"command":"git status --short"}'), 'git status --short');
    assert.equal(await invoke('commandOf', {cmd: 'ls -la'}), 'ls -la');
    assert.equal(await invoke('commandOf', {command: ['python', '-m', 'unittest']}), 'python -m unittest');
    assert.equal(await invoke('commandOf', {path: 'a.txt'}), '');
    assert.equal(await invoke('commandOf', 'not json'), '');
    assert.equal(await invoke('model', {name: 'read', args: {command: 'x'}}), null, 'non-command tools get no header');
    assert.equal(await invoke('model', {name: 'exec', args: {}}), null, 'no command, no header');
  });

  await ctx.test('status only says what the output or isError says; otherwise nothing', async () => {
    assert.deepEqual(await invoke('statusOf', 'FAIL a.test.js\n(Command exited with code 1)'), {kind: 'fail', code: 1, text: '退出码 1'});
    assert.deepEqual(await invoke('statusOf', 'build ok\n\nProcess exited with code 0.'), {kind: 'ok', code: 0, text: '退出码 0'});
    assert.deepEqual(await invoke('statusOf', 'Command still running (session tidal-harbor, pid 28573). Use process …'), {kind: 'running', text: '还在后台跑'});
    assert.deepEqual(await invoke('statusOf', 'boom', true), {kind: 'fail', text: '没成功'});
    assert.deepEqual(await invoke('statusOf', 'shared UI check OK', false), {kind: 'ok', text: '跑完了'});
    assert.deepEqual(await invoke('statusOf', 'shared UI check OK'), {kind: '', text: ''}, 'unknown → no guess');
  });

  // linuxwatch 11:48Z（#444 评论 7217495613）在 vm 里实测的三条：两句话出现在命令自己打印的内容里（grep 到源码、子进程日志），
  // 旧实现取第一处、不看 isError，写成「还在后台跑」「退出码 1」，第 3 条甚至把失败写成「退出码 0」（ok）。
  await ctx.test('status: only the leading background line and the trailing exit line count; isError true is never shown as ok', async () => {
    // 1. git grep 命中源码里那句，命令本身末尾退出码 0
    assert.deepEqual(await invoke('statusOf', 'services/mode-architecture/background-jobs.mjs:12:  // e.g. Command still running (session calm-reef, pid 1)\n\n(Command exited with code 0)', false),
      {kind: 'ok', code: 0, text: '退出码 0'}, 'a grep hit is not a background command');
    assert.deepEqual(await invoke('statusOf', 'Command still running (session calm-reef, pid 1)\nfrom a test fixture\n\n(Command exited with code 0)'),
      {kind: 'ok', code: 0, text: '退出码 0'}, 'even at the very start, a trailing exit line means the command finished');
    // 2. 子进程日志里有一行退出码 1，整条命令退出码 0
    assert.deepEqual(await invoke('statusOf', '[worker] Process exited with code 1\nretrying… ok\n\n(Command exited with code 0)', false),
      {kind: 'ok', code: 0, text: '退出码 0'}, 'a child log line is not the command exit code');
    // 3. 子进程日志里有一行退出码 0，整条命令退出码 2，内核 isError 为真
    assert.deepEqual(await invoke('statusOf', '[child] Process exited with code 0\nboom\n\n(Command exited with code 2)', true),
      {kind: 'fail', code: 2, text: '退出码 2'}, 'a failed command is never shown as exit 0');
    // 矛盾时只写「没成功」
    assert.deepEqual(await invoke('statusOf', 'done\n\n(Command exited with code 0)', true), {kind: 'fail', text: '没成功'});
    assert.deepEqual(await invoke('statusOf', 'Command still running (session s1, pid 4242). Use process for follow-up.', true), {kind: 'fail', text: '没成功'});
    // 末尾空白不影响；只在中间出现、末尾没有的不算
    assert.deepEqual(await invoke('statusOf', 'x\n(Command exited with code 3)\n\n  \n'), {kind: 'fail', code: 3, text: '退出码 3'});
    assert.deepEqual(await invoke('statusOf', 'Process exited with code 1\nstill printing'), {kind: '', text: ''});
    assert.deepEqual(await invoke('statusOf', 'log: Command still running (session s1, pid 9)\nmore'), {kind: '', text: ''});
  });

  await ctx.test('copied output drops terminal control codes with the same rule as the R2 session terminal', async () => {
    const raw = '\x1b[32mPASS\x1b[0m tests/a.test.js\r\n\x1b]0;title\x07done\r\n\n';
    const own = await invoke('model', {name: 'exec', args: {command: 'npm test'}, output: raw});
    assert.equal(own.output, 'PASS tests/a.test.js\ndone');
    await page.addScriptTag({path: fileURLToPath(new URL('../ui/injections/laolao-workbench-term.js', import.meta.url))});
    const terminal = await page.evaluate(text => window.Pinkie.workbench.term.plainText(text), raw);
    assert.equal(await invoke('plainText', raw), terminal);
    assert.equal((await invoke('plainText', raw)).replace(/\n+$/, ''), own.output);
  });
});

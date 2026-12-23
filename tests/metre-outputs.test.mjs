import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {metrePage} from './helpers/metre-page.mjs';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const t = text => [{type: 'text', text}];
const call = (id, name, args) => ({type: 'toolCall', id, name, arguments: args});
const HISTORY = [
  {role: 'user', content: t('写个 README，再加一张图'), timestamp: 1},
  {role: 'assistant', content: [call('w1', 'write', {path: '/proj/README.md'}), call('r1', 'read', {path: '/proj/src/app.js'}), call('w2', 'write', {path: '/proj/broken.txt'})], timestamp: 2},
  {role: 'toolResult', toolCallId: 'w1', toolName: 'write', content: t('ok'), timestamp: 3},
  {role: 'toolResult', toolCallId: 'r1', toolName: 'read', content: t('x'), timestamp: 4},
  {role: 'toolResult', toolCallId: 'w2', toolName: 'write', isError: true, content: t('EACCES'), timestamp: 5},
  {role: 'assistant', content: [call('x1', 'exec', {command: 'python gen.py > /proj/out.png'}), ...t('写好了 /proj/mention.md')], timestamp: 6},
  {role: 'user', content: t('【子会话简报】子任务做完了'), timestamp: 7},
  {role: 'assistant', content: [call('w3', 'edit', JSON.stringify({path: '/proj/src/app.js', oldText: 'a', newText: 'b'}))], timestamp: 8},
  {role: 'user', content: t('README 再改一下'), timestamp: 9},
  {role: 'assistant', content: [call('w4', 'edit', {file_path: '/proj/README.md'}), call('w5', 'apply_patch', {path: '/proj/README.md'})], timestamp: 10},
  {role: 'user', content: t('谢谢'), timestamp: 11},
  {role: 'assistant', content: t('不客气。'), timestamp: 12},
];
const ARTIFACTS = [
  {id: 'a1', path: '/proj/README.md', kind: 'doc', title: 'README.md', exists: true},
  {id: 'a2', path: '/proj/out.png', kind: 'image', title: 'out.png', exists: true},
  {id: 'a3', path: '/proj/notes.csv', kind: 'sheet', title: 'notes.csv', exists: false},
];

test('本会话文件的脚本和样式只由内核加载', () => {
  for (const file of ['laolao-head.fragment.html', 'regions.json']) {
    assert.doesNotMatch(read('ui/injections/' + file), /laolao-metre-outputs\.(?:css|js)/);
  }
});

test('本会话文件按轮次合并聊天和作品库，切换会话后不保留旧结果', async ctx => {
  const page = await metrePage(ctx, () => !!window.Pinkie?.metreOutputs, ({history, artifacts}) => {
    const pane = document.createElement('openclaw-chat-pane');
    pane.state = {sessionKey: 'agent:metre:s1', chatMessages: history};
    document.body.append(pane);
    const box = document.createElement('section');
    document.body.append(box);
    const data = {calls: [], opened: [], viewed: [], box, pane};
    window.fixture = data;
    const draw = () => { box.replaceChildren(); data.render(box); };
    window.PinkieArtifacts = {openViewer: id => data.viewed.push(id)};
    window.__pinkieWorkbench = {
      extraStatus: new Map(), state: {visible: true, active: ''}, renderStatus() {},
      rel: path => path.replace(/^\/proj\//, ''),
      rpc: async (method, params) => {
        data.calls.push([method, params]);
        if (data.offline) throw Error('还没连上网关');
        return {ok: true, items: params.sessionKey === 'agent:metre:s1' ? artifacts : []};
      },
      open: async (file, options) => data.opened.push(['open', file, options]),
      diff: async file => data.opened.push(['diff', file]),
      show: async () => true,
      async openPage(id, title, icon, render) {
        data.page = [id, title];
        data.render = render;
        this.state.active = 'page:' + id;
        draw();
      },
      refreshPage(id) { if (this.state.active === 'page:' + id) draw(); },
    };
  }, {history: HISTORY, artifacts: ARTIFACTS});
  const paths = [{role: 'user', content: t('x')}, {role: 'assistant', content: [
    call('a', 'write', {path: 'F:\\p\\a.txt'}), call('b', 'write', '{bad json'), call('c', 'edit', {path: 'a\nb'}),
  ]}];
  assert.deepEqual(await page.evaluate(samples => samples.map(rows => window.Pinkie.metreOutputs.sessionOutputs(rows)), [HISTORY, [], null, paths]), [
    [{path: '/proj/README.md', edits: 3, turns: [1, 2]}, {path: '/proj/src/app.js', edits: 1, turns: [1]}],
    [], [], [{path: 'F:/p/a.txt', edits: 1, turns: [1]}],
  ]);
  const status = () => page.evaluate(() => window.__pinkieWorkbench.extraStatus.get('outputs')()?.textContent);
  assert.equal(await status(), '文件 2');
  await page.evaluate(() => window.__pinkieWorkbench.extraStatus.get('outputs')().click());
  await page.waitForFunction(() => window.fixture.box.querySelectorAll('.pk-mout__row').length === 4, null, {timeout: 4000});
  const layout = await page.evaluate(() => {
    const {box} = window.fixture;
    const list = box.querySelector('.pk-mout__list');
    const row = list.querySelector('.pk-mout__row');
    const columns = [800, 480, 310].map(width => {
      list.style.width = width + 'px';
      return getComputedStyle(row).gridTemplateColumns.split(' ').length;
    });
    list.style.removeProperty('width');
    const pr = document.createElement('span');
    pr.className = 'pk-wb-status__item';
    pr.dataset.opt = 'pr';
    const status = window.__pinkieWorkbench.extraStatus.get('outputs')();
    document.body.append(pr, status);
    const visible = getComputedStyle(status).display !== 'none';
    pr.style.display = 'none';
    const hidden = getComputedStyle(status).display === 'none';
    pr.remove();
    status.remove();
    return {columns, visible, hidden};
  });
  assert.deepEqual(layout, {columns: [3, 2, 1], visible: true, hidden: true});
  const snapshot = () => page.evaluate(() => {
    const {page, box, calls, opened, viewed} = window.fixture;
    const rows = [...box.querySelectorAll('.pk-mout__row')].map(row =>
      [row.dataset.path, ...['name','dir','when'].map(key => row.querySelector('.pk-mout__' + key).textContent)]);
    return {page, rows, calls, opened, viewed, text: box.textContent};
  });
  const first = await snapshot();
  assert.deepEqual(first.page, ['outputs', '本会话文件']);
  const request = sessionKey => ['pinkie.artifacts.list', {sessionKey, mode: 'all', limit: 200}];
  assert.deepEqual(first.calls, [request('agent:metre:s1')]);
  assert.deepEqual(first.rows, [
    ['/proj/README.md', 'README.md', '', '第 2 轮 · 改了 3 次'],
    ['/proj/src/app.js', 'app.js', 'src', '第 1 轮'],
    ['/proj/out.png', 'out.png', '', '作品库'],
    ['/proj/notes.csv', 'notes.csv', '', '作品库 · 原文件已不在'],
  ]);
  assert.match(first.text, /4 个文件/);
  assert.equal(await status(), '文件 4');
  const name = path => page.locator(`.pk-mout__row[data-path="/proj/${path}"] .pk-mout__name`);
  assert.equal(await name('src/app.js').getAttribute('aria-label'), '看改动 /proj/src/app.js');
  for (const path of ['out.png','README.md','notes.csv']) await name(path).evaluate(node => node.click());
  const opened = await snapshot();
  assert.deepEqual(opened.viewed, ['a2']);
  assert.deepEqual(opened.opened, [['diff', 'README.md'], ['open', 'notes.csv', {pinned: true}]]);
  const fire = (sessionKey, stream = 'lifecycle') => page.evaluate(payload => {
    window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: 'agent', payload}}));
  }, {sessionKey, stream, data: {phase: stream === 'lifecycle' ? 'end' : 'start'}});
  await fire('agent:metre:other');
  await fire('agent:metre:s1', 'tool');
  assert.equal((await snapshot()).calls.length, 1);
  await fire('agent:metre:s1');
  assert.equal((await snapshot()).calls.length, 2);
  await page.evaluate(() => {
    window.fixture.pane.state = {sessionKey: 'agent:metre:s2', chatMessages: []};
    window.dispatchEvent(new CustomEvent('pinkie:session-selected', {detail: {}}));
  });
  const second = await snapshot();
  assert.deepEqual(second.calls.at(-1), request('agent:metre:s2'));
  assert.deepEqual(second.rows, []);
  assert.match(second.text, /暂无文件/);
  assert.equal(await status(), '文件');
  await page.evaluate(async history => {
    window.fixture.offline = true;
    window.fixture.pane.state = {sessionKey: 'agent:metre:s1', chatMessages: history};
    await window.Pinkie.metreOutputs.open();
  }, HISTORY);
  const offline = await snapshot();
  assert.match(offline.text, /作品库没取到.*还没连上网关/);
  assert.deepEqual(offline.rows.map(row => row[0]), ['/proj/README.md', '/proj/src/app.js']);
  await page.evaluate(() => {
    document.documentElement.dataset.laolaoMode = 'project';
    window.fixture.box.replaceChildren();
    window.fixture.page = null;
    window.dispatchEvent(new Event('laolao:modechange'));
  });
  assert.equal(await status(), undefined);
  assert.equal(await page.evaluate(() => window.Pinkie.metreOutputs.open()), false);
  await fire('agent:metre:s1');
  const other = await snapshot();
  assert.equal(other.calls.length, offline.calls.length);
  assert.equal(other.page, null);
  assert.equal(other.text, '');
});

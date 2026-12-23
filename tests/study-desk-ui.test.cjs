const nodeTest = require('node:test');
// B55: one case once hung until the 30-minute step limit with no output (run 45841300853). Every case
// here gets a hang limit far above the slowest Windows run (~19 s), so a hang fails by name instead.
const HANG_LIMIT = 120_000;
const test = (name, options, fn) => typeof options === 'function'
  ? nodeTest(name, {timeout: HANG_LIMIT}, options)
  : nodeTest(name, {timeout: HANG_LIMIT, ...options}, fn);
test.before = nodeTest.before; test.after = nodeTest.after;
const assert = require('node:assert/strict');
let harnessModule;
const controlUIRoots = [process.env.PINKIE_CONTROL_UI_ROOT, '/Applications/超級碧琪.app/Contents/Resources/SuperPinkie/runtime/openclaw/dist/control-ui', require('node:path').resolve(__dirname, '../../sandbox/try/dist/control-ui')].filter(Boolean);
const needsControlUI = controlUIRoots.some(root => require('node:fs').existsSync(require('node:path').join(root, 'index.html'))) ? {} : {skip: '没有构建好的 control-ui'};
test.before(async () => { harnessModule = await import('../tools/study-desk/harness.mjs'); });
// 整个文件每种引擎只起一个浏览器（默认 WebKit，chromium 用例用 Chrome）：启动的 promise 只建一次，失败会被记住并在每个用例里重抛（不变成跳过）。
// 每个用例仍各开各的 context（各自的 localStorage、视口、减少动效和页面错误），用完就关，状态不串。
const shared = new Map();
function sharedBrowser(engine) {
  if (!shared.has(engine)) shared.set(engine, harnessModule.playwright()[engine].launch(engine === 'chromium' ? {headless: true, channel: 'chrome'} : {headless: true}).then(browser => ({browser}), error => ({error})));
  return shared.get(engine).then(got => { if (got.error) throw got.error; return got.browser; });
}
test.after(async () => { for (const pending of shared.values()) { const got = await pending; if (got.browser) await got.browser.close(); } });
async function run(options, fn) {
  const {handler = () => ({}), reducedMotion, ...settings} = options;
  const harness = await harnessModule.startHarness({
    ...settings,
    handler(method, params) {
      // These cases exercise the journal and study RPC, without a game service.
      if (method === 'pinkie.learning.game.state') throw Error('unknown method: ' + method);
      return handler(method, params);
    },
  });
  const engine = options?.engine || 'webkit';
  const browser = await harnessModule.launchWithHarness(harness, () => sharedBrowser(engine));
  let context;
  try { context = await browser.newContext({viewport: {width: 1440, height: 900}, ...(reducedMotion ? {reducedMotion} : {})}); if (reducedMotion === 'reduce') await context.addInitScript(() => localStorage.setItem('pinkie.motion.reduce.v1', '1')); const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message)); await page.goto(harness.url); await page.locator('#pinkie-study-desk').waitFor(); await page.evaluate(() => Pinkie.learning.desk.go('today')); await fn(page, harness); assert.deepEqual(errors, []); }
  finally { try { await context?.close(); } finally { await harness.close(); } }
}
test('native desk intercepts the platform workbench shortcut and opens the mode switcher', async () => {
  await run({engine:'chromium'}, async page => {
    const result = await page.evaluate(() => {
      const press = mods => !document.dispatchEvent(new KeyboardEvent('keydown',{
        code:'KeyB', bubbles:true, cancelable:true, ...mods,
      }));
      const checks = [];
      for (const platform of ['MacIntel','Win32']) {
        Object.defineProperty(navigator,'platform',{value:platform, configurable:true});
        checks.push([
          press({altKey:true,ctrlKey:true}), press({altKey:true,metaKey:true}),
          press({ctrlKey:true}), press({altKey:true,ctrlKey:true,shiftKey:true}),
          press({altKey:true,ctrlKey:true,metaKey:true}),
        ]);
      }
      delete navigator.platform;
      const switcher = document.createElement('button');
      switcher.className = 'laolao-mode-switcher';
      document.body.prepend(switcher);
      let clicks = 0;
      switcher.onclick = () => clicks++;
      document.querySelector('#pinkie-study-desk .logo').click();
      return {checks,clicks,chat:document.documentElement.dataset.pinkieStudyDesk};
    });
    assert.deepEqual(result,{checks:[[false,true,false,false,false],[true,false,false,false,false]],clicks:1,chat:'chat'});
  });
});

test('learning shell mounts once, restores native chat, and cleans up across ten mode changes', async () => {
  await run({}, async page => {
    await page.evaluate(() => {
      window.qaMounts = 0; window.qaUnmounts = 0;
      Pinkie.learning.desk.registerView('board', {title: '看板', mount(host) { qaMounts++; host.textContent = '真实挂载'; }, unmount() { qaUnmounts++; }});
    });
    await page.getByRole('button', {name: '看板', exact: true}).click({modifiers: ['Alt']});
    await page.getByText('真实挂载').waitFor();
    await page.getByRole('button', {name: '对话', exact: true}).click();
    assert.equal(await page.locator('.shell').evaluate(n => n.inert), false);
    await page.getByRole('button', {name: '今日', exact: true}).click({modifiers: ['Alt']});
    for (let i = 0; i < 10; i++) {
      await page.evaluate(() => { history.replaceState({}, '', '/chat?session=agent:project:qa'); document.documentElement.dataset.laolaoMode = 'project'; dispatchEvent(new Event('pinkie:session-selected')); });
      assert.equal(await page.locator('#pinkie-study-desk').count(), 0);
      assert.equal(await page.locator('html').getAttribute('data-pinkie-study-desk'), null);
      assert.equal(await page.locator('.shell').evaluate(n => n.inert), false);
      await page.evaluate(() => { history.replaceState({}, '', '/chat?session=agent:learning:study-desk-qa'); document.documentElement.dataset.laolaoMode = 'learning'; dispatchEvent(new Event('pinkie:session-selected')); });
      assert.equal(await page.locator('#pinkie-study-desk').count(), 1);
    }
    assert.deepEqual(await page.evaluate(() => [qaMounts, qaUnmounts]), [1, 1]);
    await page.evaluate(() => Pinkie.learning.desk.go('today'));
    await page.keyboard.press('Alt+Meta+b');
    // The fixture trigger and the bundled workbench panel share .pk-wb.
    assert.equal(await page.locator('.pk-wb:not([role="application"])').isVisible(), false);
    assert.equal(await page.locator('.pk-wb[role="application"]').isVisible(), false);
  });
});
test('pinned GSAP stays isolated, exact prototype tokens follow night mode', async () => {
  await run({handler: method => method.endsWith('desk.today')
    ? {exams: [], mastery: {subjects: []}, focus: {kind: 'set', title: '进度验收', payload: {size: 1}}}
    : {}}, async page => {
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.motion.gsap?.version), '3.13.0');
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.tokens.get('paper').toUpperCase()), '#FAF6F1');
    // Day secondary ink reaches 4.5:1 on paper / paper-2 / card (B11 L7; was #87788D at 3:1, approved 2026-10-26).
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.tokens.get('ink-3').toUpperCase()), '#726577');
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.tokens.get('pk-ink-3').toUpperCase()), '#726577');
    await page.locator('.task .go').waitFor();
    assert.match(await page.locator('.task .go').textContent(), /开始|去学|继续/);
    await page.getByRole('button', {name: '切换日间和夜间'}).click();
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.tokens.get('paper').toUpperCase()), '#1C1620');
    assert.equal(await page.locator('.rail').evaluate(n => n.getBoundingClientRect().width), 76);
  });
});
test('missing libraries and reduced motion render without exceptions or animation', async () => {
  // 一开页就是减少动态，不再靠刷新：WebKit 会把刷新时被切断的 RPC 报成页面错误，等 networkidle 也躲不干净（轮询一直在发）。
  await run({vendor: false, reducedMotion: 'reduce'}, async page => {
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.motion.reduced), true);
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.motion.gsap), null);
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.motion.splitIn(document.querySelector('.greet'))), null);
    assert.equal(await page.evaluate(() => Pinkie.learning.desk.motion.confettiAt({x: .5, y: .5})), null);
    assert.equal(await page.evaluate(() => document.querySelector('#pinkie-study-desk').getAnimations({subtree: true}).length), 0);
  });
});
test('today, exam settings and a complete set use B real RPC; Enter never submits or advances twice', async t => {
  // The final assertion compares a full set with one Shanghai day's progress.
  // Pin only the service clock for this test, leaving browser and timeout timers live.
  t.mock.method(Date, 'now', () => Date.parse('2026-12-17T04:00:00Z'));
  const service = await harnessModule.isolatedService();
  try {
    // legacyUI loads the App theme, whose disabled-button rule must not grey out answered options.
    // v2 的真实 today 会优先选上课；此用例专门回归 v1 判题，固定主任务为 set，其余走真实服务。
    await run({handler: async (method, params) => { const result = await service.handler(method, params); if (method.endsWith('desk.today')) result.focus = {kind: 'set', title: 'C 语言 · 循环结构', payload: {chapter: 'c5', size: 6}}; return result; }, legacyUI: true}, async (page, harness) => {
      await page.locator('.dot').first().waitFor();
      assert.equal(await page.locator('.dot').count(), 144);
      assert.equal(await page.locator('.demo-label').count(), 0);
      await page.getByRole('button', {name: '设置考试日期', exact: true}).first().click();
      await page.locator('input[type=date]').fill('2027-04-25');
      await page.getByRole('button', {name: '保存日期', exact: true}).click();
      await page.locator('dialog').waitFor({state: 'detached'});
      assert.ok(harness.calls.find(c => c.method === 'pinkie.learning.pact.set')?.params.patch.exams);
      await page.getByRole('button', {name: /^开始：/}).click();
      await page.locator('.opt').first().waitFor();
      const question = await page.locator('.q-text').innerText();
      await page.locator('.q-text').evaluate(n => { n.dataset.qaSame = '1'; });
      await page.keyboard.press('1');
      await page.getByRole('button', {name: '很确定', exact: true}).click();
      await page.locator('.confirm-answer').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('.confirm-answer')?.textContent.includes('下一题') || document.querySelector('.confirm-answer')?.textContent.includes('看看这一组'));
      assert.equal(harness.calls.filter(c => c.method.endsWith('desk.answer')).length, 1);
      assert.equal(await page.locator('.q-text').innerText(), question);
      assert.equal(await page.locator('.opt').first().evaluate(n => getComputedStyle(n).opacity), '1');
      // Feedback lands in place: the stem is not rebuilt or replayed, and nothing is washed out.
      assert.equal(await page.locator('.q-text[data-qa-same="1"]').count(), 1);
      assert.deepEqual(await page.locator('.opt.answered').first().evaluate(n => [getComputedStyle(n).opacity, getComputedStyle(n).filter]), ['1', 'none']);
      assert.equal(await page.getByRole('button', {name: '很确定', exact: true}).getAttribute('aria-pressed'), 'true');
      await page.getByRole('button', {name: '对话', exact: true}).click();
      await page.getByRole('button', {name: '舞台', exact: true}).click({modifiers: ['Alt']});
      assert.equal(await page.locator('.q-text').innerText(), question);
      assert.equal(harness.calls.filter(c => c.method.endsWith('desk.set')).length, 1);
      await page.locator('.confirm-answer').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('.q-meta')?.textContent.startsWith('第 2 题'));
      assert.equal(harness.calls.filter(c => c.method.endsWith('desk.answer')).length, 1);
      while (await page.locator('.q-meta').count()) {
        if (await page.locator('.opt').count()) await page.locator('.opt').first().click();
        else await page.locator('.blank-answer').fill('1');
        await page.getByRole('button', {name: '有点把握', exact: true}).click();
        await page.locator('.confirm-answer').click();
        await page.waitForFunction(() => /下一题|看看这一组/.test(document.querySelector('.confirm-answer')?.textContent || ''));
        await page.locator('.confirm-answer').click();
      }
      await page.locator('.summary.on').waitFor();
      const answers = harness.calls.filter(c => c.method.endsWith('desk.answer'));
      assert.ok(answers.length >= 3 && answers.length <= 6);
      assert.equal(new Set(answers.map(c => c.params.questionId)).size, answers.length);
      assert.equal(service.store.pact.today().progress.questions, answers.length);
    });
  } finally { await service.close(); }
});
test('only unknown method activates mock; gateway errors are surfaced', async () => {
  await run({handler: () => { throw Error('unknown method'); }}, async page => {
    await page.getByText('示意数据', {exact: true}).waitFor();
    assert.equal(await page.locator('.dot').count(), 144);
  });
  await run({handler: () => { throw Error('连接超时'); }}, async page => {
    await page.getByText('连接超时', {exact: true}).waitFor();
    assert.equal(await page.locator('.demo-label').count(), 0);
  });
});
test('real control-ui Chromium hosts flashcards, an experiment, a mock paper, both drawers and contextual follow-up', needsControlUI, async () => {
  const service = await harnessModule.isolatedService();
  service.store.saveNote('agent:learning:study-desk-qa', {title: '循环入口', content: 'do-while 至少执行一次。'});
  try {
    await run({handler: service.handler, realUI: true, engine: 'chromium'}, async (page, harness) => {
      const activate = async locator => { const r = await locator.boundingBox(); assert.ok(r); await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); };
      // 索引贴：⌥ 点击 = 在当前卡里换页（普通点击会另摊一张卡）。
      const activateRail = async locator => { await page.keyboard.down('Alt'); try { await activate(locator); } finally { await page.keyboard.up('Alt'); } };
      await page.locator('openclaw-app').waitFor({state: 'attached'});
      await page.locator('.shell').waitFor({state: 'attached'});
      await activateRail(page.getByRole('button', {name: '舞台', exact: true}));
      await activate(page.getByRole('button', {name: '闪卡', exact: true}));
      await page.locator('.flashcard').waitFor();
      await page.locator('.flashcard').focus();
      await page.locator('.other-stage').evaluate(n => { n.tabIndex = -1; n.focus(); });
      await page.keyboard.press('Space');
      await page.locator('.flashcard.flipped').waitFor();
      await page.keyboard.press('3');
      await page.getByText('这一轮复习完成。', {exact: true}).waitFor();
      assert.equal(harness.calls.filter(c => c.method.endsWith('notes.recall.review')).length, 1);
      await activate(page.getByRole('button', {name: '实验', exact: true}));
      await page.locator('.desk-inline-slot .pinkie-learning-inline').waitFor();
      await activate(page.getByRole('button', {name: '模拟考', exact: true}));
      await page.waitForFunction(() => document.querySelector('.desk-inline-slot')?.textContent.includes('专业基础综合课模拟卷'));
      await activateRail(page.getByRole('button', {name: '书架', exact: true}));
      await page.locator('.pinkie-library:not([hidden])').waitFor();
      await activate(page.getByRole('button', {name: '关闭资料库', exact: true}));
      await activateRail(page.getByRole('button', {name: '笔记本', exact: true}));
      // 笔记本 v2：学习台里的整页视图，不再是抽屉；回舞台走左侧导航。
      await page.locator('.pinkie-desk-notes .n-toc').waitFor();
      assert.equal(await page.locator('.pinkie-desk-notes label.n-search input').getAttribute('placeholder'), '搜笔记');
      await page.waitForFunction(() => window.qaCalls.some(c => c.method === 'pinkie.learning.notes.list' && c.params.sessionKey === 'agent:learning:notes-library'));
      assert.equal(await page.locator('.laolao-learning-notes.is-open').count(), 0);
      await activateRail(page.locator('.rail [data-go="stage"]'));
      await activate(page.getByRole('button', {name: '刷题', exact: true}));
      await page.locator('.q-text').waitFor();
      const stem = await page.locator('.q-text').innerText();
      await activate(page.getByRole('button', {name: '换个说法讲', exact: true}));
      await page.waitForFunction(() => Pinkie.learning.desk.conversation.active());
      // The pane becomes active before its async session and send finish.
      await page.getByText('隔离验收回复：已收到这道题的追问，点左侧舞台可回原题。', {exact: true}).waitFor();
      const chat = harness.calls.find(c => c.method === 'chat.send');
      assert.ok(chat, 'the follow-up must send a gateway request');
      assert.match(chat.params.message, /我还没提交答案/); assert.ok(chat.params.message.includes(stem));
      assert.equal(await page.locator('#pinkie-study-desk .rail').isVisible(), true);
      assert.equal(await page.locator('#pinkie-desk-chat .pk-chat-thread').isVisible(), true);
      assert.match(chat.params.sessionKey,/^agent:learning:desk-chat:/);
      await page.getByRole('button',{name:'舞台',exact:true}).click({modifiers: ['Alt']});
      assert.equal(await page.locator('.q-text').innerText(), stem);
    });
  } finally { await service.close(); }
});
test('WebKit reuses real flashcard scheduling and inline experiment cards without the host shell', async () => {
  const service = await harnessModule.isolatedService();
  service.store.saveNote('agent:learning:study-desk-qa', {title: '数组下标', content: 'C 数组下标从 0 开始。'});
  try {
    await run({handler: service.handler, legacyUI: true}, async (page, harness) => {
      await page.getByRole('button', {name: '舞台', exact: true}).click({modifiers: ['Alt']});
      await page.getByRole('button', {name: '闪卡', exact: true}).click();
      await page.locator('.flashcard').waitFor();
      await page.locator('.other-stage').evaluate(n => { n.tabIndex = -1; n.focus(); });
      await page.keyboard.press('Space'); await page.locator('.flashcard.flipped').waitFor(); await page.keyboard.press('3');
      await page.getByText('这一轮复习完成。', {exact: true}).waitFor();
      assert.equal(harness.calls.find(c => c.method.endsWith('notes.recall.review')).params.rating, 'remembered');
      await page.getByRole('button', {name: '实验', exact: true}).click();
      await page.locator('.desk-inline-slot .pinkie-learning-inline').waitFor();
      await page.waitForFunction(() => window.Pinkie.learning.inline.stats().loaded > 0);
    });
  } finally { await service.close(); }
});
test('shared UI registration upgrades stale duplicate desk tags in order and is idempotent', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const {execFileSync} = require('node:child_process');
  const repo = path.resolve(__dirname, '..');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'study-desk-registration-'));
  try {
    const fragment = fs.readFileSync(path.join(repo, 'ui/injections/laolao-head.fragment.html'), 'utf8');
    const desk = fragment.split('<!-- Study desk:')[1].split('-->')[1];
    const code = [
      'import runpy, sys',
      'from pathlib import Path',
      'bundle = runpy.run_path(str(Path.cwd() / "tools/ui-parity/bundle.py"))',
      'root = Path.cwd()',
      'files = bundle["source_files"](root)',
      `html = '<html><head><meta name="keep" content="existing-user-change"><script type="module" src="/assets/index-abc.js"></script><script src="./laolao-study-desk.js?v=old"></script><script src="/laolao-study-desk.js?v=older"></script></head><body><openclaw-app></openclaw-app></body></html>'`,
      'first = bundle["normalize_index"](html, root, files)',
      'assert first == bundle["normalize_index"](first, root, files)',
      'Path(sys.argv[1]).write_text(first, encoding="utf-8")',
    ].join('\n');
    const target = path.join(root, 'index.html');
    execFileSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), ['-c', code, target], {cwd: repo});
    const actual = fs.readFileSync(target, 'utf8');
    assert.ok(actual.includes('existing-user-change'));
    assert.ok(actual.includes('<openclaw-app>'));
    let previous = -1;
    for (const [, resource] of desk.matchAll(/(?:src|href)="(\/[^"?]+)\?v=@hash"/g)) {
      const matched = actual.match(new RegExp(resource.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\?v=[a-f0-9]{10}'));
      assert.ok(matched, `expected stamped hash for ${resource}`);
      const needle = matched[0];
      assert.equal(actual.split(needle).length - 1, 1);
      assert.ok(actual.indexOf(needle) > previous);
      previous = actual.indexOf(needle);
    }
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
test('blank Enter submits once, text entry stays literal, and command-K focuses the asynchronously loaded ask field', async () => {
  await run({handler: (method, p) => {
    if (method.endsWith('desk.today')) return {date: '2026-10-26', exams: [], mastery: {total: 144, subjects: []}, focus: {title: '键盘回归', payload: {size: 1}}};
    if (method.endsWith('desk.set')) return {setId: 'keyboard', title: '键盘回归', questions: [{id: 'blank', k: 'm1', i: 0, kind: 'blank', q: '写下 2 + 2 的结果', o: []}]};
    if (method.endsWith('desk.answer')) return {correct: p.answer === '4', answer: '4', explanation: '2 + 2 = 4', independent: false};
    return {};
  }}, async (page, h) => {
    await page.getByRole('button', {name: /^开始：/}).click();
    await page.locator('.blank-answer').fill('4'); await page.keyboard.press('1');
    assert.equal(await page.locator('.blank-answer').inputValue(), '41');
    assert.equal(h.calls.filter(c => c.method.endsWith('desk.answer')).length, 0);
    await page.locator('.blank-answer').fill('4'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.confirm-answer')?.textContent.includes('看看这一组'));
    assert.equal(h.calls.filter(c => c.method.endsWith('desk.answer')).length, 1);
    await page.keyboard.press('Meta+k');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '问碧琪');
    await page.keyboard.type('1nH');
    assert.equal(h.calls.filter(c => c.method.endsWith('desk.set')).length, 1);
  });
});
test('the workbench stays hidden on desk pages but is usable from the learning conversation', async () => {
  await run({}, async page => {
    // The fixture trigger and the bundled workbench panel share .pk-wb.
    assert.equal(await page.locator('.pk-wb:not([role="application"])').isVisible(), false);
    assert.equal(await page.locator('.pk-wb[role="application"]').isVisible(), false);
    await page.evaluate(() => Pinkie.learning.desk.go('chat')); await page.waitForFunction(() => document.documentElement.dataset.pinkieStudyDesk === 'chat');
    assert.equal(await page.locator('.pk-wb:not([role="application"])').isVisible(), true);
    await page.evaluate(() => Pinkie.learning.desk.go('today')); await page.waitForFunction(() => document.documentElement.dataset.pinkieStudyDesk !== 'chat');
    // The fixture trigger and the bundled workbench panel share .pk-wb.
    assert.equal(await page.locator('.pk-wb:not([role="application"])').isVisible(), false);
    assert.equal(await page.locator('.pk-wb[role="application"]').isVisible(), false);
  });
});
test('today ask bar has a send button, shows sending, keeps the text and explains a failed send', async () => {
  let sends = 0;
  await run({handler: async (method) => {
    if (method.endsWith('desk.today')) return {date: '2026-10-26', exams: [], mastery: {total: 144, subjects: []}, focus: {title: '输入框回归', payload: {size: 1}}};
    if (method === 'chat.send') { sends++; if (sends === 1) throw Error('网关连接断开'); await new Promise(r => setTimeout(r, 400)); return {runId: 'r'}; }
    return {};
  }}, async (page, h) => {
    const send = page.locator('.ask-send'), input = page.getByRole('textbox', {name: '问碧琪'});
    await send.waitFor(); assert.equal(await send.isDisabled(), true);
    await page.locator('.ask').click({position: {x: 30, y: 28}}); await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '问碧琪');
    await page.keyboard.type('讲讲换路定律'); assert.equal(await send.isDisabled(), false);
    await send.click(); await page.getByRole('alert').filter({hasText: '没发出去：网关连接断开'}).waitFor();
    assert.equal(await input.inputValue(), '讲讲换路定律');
    await send.click(); await page.locator('.ask.sending').waitFor(); assert.equal(await page.locator('.ask.sending .ask-send').isDisabled(), true);
    await page.waitForFunction(() => Pinkie.learning.desk.conversation.active());
    assert.equal(h.calls.filter(c => c.method === 'chat.send').length, 2); assert.equal(h.calls.filter(c => c.method === 'chat.send').at(-1).params.message, '讲讲换路定律');
  });
});
test('bank stems keep code on the lined paper, name the blank to fill, and label judgement items', async () => {
  const questions = [
    {id: 'c5-117-b1', k: 'c5', i: 0, kind: 'blank', q: '求和。补全程序：\nint main() {\n  int i, sum = ① ;\n  printf("%d", ⑤ );\n}\n\n①', o: []},
    {id: 'judge', k: 'c5', i: 0, kind: 'single', q: '判断：while 循环至少执行一次。', o: ['正确', '错误'], optionIds: ['1', '2']},
    {id: 'dialog', k: 'e1', i: 0, kind: 'single', q: '— Thank you for helping me.\n— ______', o: ["It's my pleasure.", 'No, thanks.'], optionIds: ['A', 'B']},
  ];
  await run({handler: (method, p) => {
    if (method.endsWith('desk.today')) return {date: '2026-10-26', exams: [], mastery: {total: 144, subjects: []}, focus: {title: '题干格式', payload: {size: 3}}};
    if (method.endsWith('desk.set')) return {setId: 'stems', title: '题干格式', questions};
    if (method.endsWith('desk.answer')) return {correct: false, answer: p.questionId === 'c5-117-b1' ? 'findLast(a,size,n)' : '2', explanation: '', independent: false};
    return {};
  }}, async page => {
    await page.getByRole('button', {name: /^开始：/}).click();
    await page.locator('.q-part').waitFor();
    assert.equal(await page.locator('.q-text').innerText(), '求和。补全程序：');
    assert.match(await page.locator('.q-code').innerText(), /int i, sum = ① ;\n {2}printf/);
    assert.equal(await page.locator('.q-part').innerText(), '填第 ① 空');
    await page.locator('.blank-answer').fill('1'); await page.keyboard.press('Enter');
    await page.getByText('差一点，答案是 findLast(a,size,n)。', {exact: true}).waitFor();
    await page.locator('.confirm-answer').click();
    await page.waitForFunction(() => document.querySelector('.q-meta')?.textContent.includes('第 2 题'));
    assert.match(await page.locator('.q-meta').innerText(), /· 判断 ·/);
    assert.equal(await page.locator('.q-text').innerText(), 'while 循环至少执行一次。');
    assert.equal(await page.locator('.q-code').count(), 0);
    await page.keyboard.press('1'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.confirm-answer')?.textContent.includes('下一题'));
    await page.locator('.confirm-answer').click();
    await page.waitForFunction(() => document.querySelector('.q-meta')?.textContent.includes('第 3 题'));
    await page.waitForFunction(() => document.querySelector('.q-text')?.querySelectorAll('br').length === 1);
    assert.equal(await page.locator('.q-text').innerText(), '— Thank you for helping me.\n— ______');
    assert.equal(await page.locator('.q-code').count(), 0);
  });
});
test('board model chip reports the real model, generation time, duration and usage', async () => {
  const service = await harnessModule.isolatedService();
  try {
    await run({handler: (method, p) => method.endsWith('desk.insight')
      ? {status: 'ok', generatedAt: Date.parse('2026-10-26T18:38:00+08:00'), model: {name: 'Gemini 3.8 Flash Tiered'}, usage: {total: 6607}, ms: 17238, findings: [], plan: null, insightStale: false}
      : service.handler(method, p)}, async page => {
      await page.getByRole('button', {name: '看板', exact: true}).click({modifiers: ['Alt']});
      await page.waitForFunction(() => document.querySelector('.b-model-chip')?.textContent.includes('tokens'));
      assert.equal(await page.locator('.b-model-chip').innerText(), 'Gemini 3.8 Flash Tiered · 18:38 · 用时 17.2 秒 · 6,607 tokens');
    });
  } finally { await service.close(); }
});
test('today retries quietly while the gateway handshake is still pending, but surfaces other errors', async () => {
  let rejected = 0;
  await run({handler: method => {
    if (method.endsWith('desk.today') && rejected < 2) { rejected++; throw Error('invalid handshake: first request must be connect'); }
    if (method.endsWith('desk.today')) return {date: '2026-10-26', exams: [], mastery: {total: 144, subjects: []}, focus: {title: '握手之后', payload: {size: 1}}};
    return {};
  }}, async (page, h) => {
    await page.getByText('握手之后').waitFor();
    assert.equal(rejected, 2);
    assert.ok(h.calls.filter(c => c.method.endsWith('desk.today')).length >= 3);
    assert.equal(await page.locator('.demo-label').count(), 0);
    assert.equal(await page.getByRole('button', {name: '重试', exact: true}).count(), 0);
  });
});
test('desk buttons keep their own colours in day and night: the control reset never outranks them', async () => {
  // Regression (2026-10-26): the reset `:is(button,…):not(…)` had specificity (1,1,1) and turned
  // 「采纳为明天的计划」 and the empty-stage 「开始练习」 into blank pills. It must stay at (1,0,0).
  const service = await harnessModule.isolatedService();
  const contrast = locator => locator.first().evaluate(n => {
    const lum = c => c.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
    const s = getComputedStyle(n), a = lum(s.color), b = lum(s.backgroundColor);
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  });
  try {
    await run({handler: (method, p) => method.endsWith('desk.insight')
      ? {status: 'ok', generatedAt: Date.now(), model: {name: 'QA'}, usage: {total: 1}, ms: 1, findings: [], plan: {id: 'qa-plan', text: '明天先复测循环结构。'}, insightStale: false}
      : service.handler(method, p).then(result => { if (method.endsWith('desk.today')) result.focus = {kind: 'set', title: 'C 语言 · 循环结构', payload: {chapter: 'c5', size: 6}}; return result; })}, async page => {
      for (const theme of ['day', 'night']) {
        if (theme === 'night') await page.getByRole('button', {name: '切换日间和夜间'}).click();
        await page.getByRole('button', {name: '今日', exact: true}).click({modifiers: ['Alt']});
        const [on, off] = await page.evaluate(() => ['.rail-nav button.on', '.rail-nav button:not(.on)'].map(s => getComputedStyle(document.querySelector(s)).color));
        assert.notEqual(on, off, `${theme}: the current rail page looks like the others`);
        // UI-UPGRADE 4.5: the solid brand star uses --on-pink (white by day, dark at night) and must reach 3:1.
        assert.ok(await contrast(page.locator('.logo')) >= 3, `${theme}: logo star`);
        await page.getByRole('button', {name: '看板', exact: true}).click({modifiers: ['Alt']});
        await page.waitForFunction(() => document.querySelector('.b-adopt')?.disabled === false);
        assert.ok(await contrast(page.locator('.b-adopt')) >= 4.5, `${theme}: 采纳为明天的计划`);
        await page.getByRole('button', {name: '舞台', exact: true}).click({modifiers: ['Alt']});
        await page.locator('.stage-empty .confirm').waitFor();
        assert.ok(await contrast(page.locator('.stage-empty .confirm')) >= 4.5, `${theme}: 开始练习`);
      }
      await page.getByRole('button', {name: '今日', exact: true}).click({modifiers: ['Alt']});
      await page.getByRole('button', {name: /^开始：/}).click(); await page.locator('.q-text').waitFor();
      for (const theme of ['night', 'day']) {
        if (theme === 'day') await page.getByRole('button', {name: '切换日间和夜间'}).click();
        assert.ok(await contrast(page.locator('.confirm-answer')) >= 4.5, `${theme}: 确认`);
      }
    });
  } finally { await service.close(); }
});

async function v2Run(options, fn) {
  const {createV2Fixture} = await import('./fixtures/study-desk-v2.mjs');
  const fixture = createV2Fixture(options);
  try { await run({handler: fixture.handler, engine: 'chromium', legacyUI: true}, (page, harness) => fn(page, fixture, harness)); }
  finally { fixture.release(); }
}
test('v2 A1: learning focus, five map states and materials controls use the agreed contract', async () => {
  await v2Run({busy: true, missingTool: true}, async (page, f) => {
    await page.getByText('学 · 换路定律', {exact: true}).waitFor();
    assert.equal(await page.locator('.map-rows .dot').count(), 5);
    assert.equal(await page.locator('.map-rows .dot.learned').count(), 1);
    assert.equal(await page.locator('.map-legend>span').count(), 5);
    await page.locator('.map-rows .dot.learned').hover(); assert.match(await page.locator('.map-cap').innerText(), /学过 · 上过 2 节课 · 答过 3 题/);
    assert.match(await page.locator('.cd-sub').innerText(), /上课 1 \/ 2 节/);
    await page.locator('.materials-status').click(); await page.getByText('缺少 tesseract，对应任务暂不可用。', {exact: true}).waitFor();
    assert.equal(await page.locator('.material-job progress').count(), 5);
    await page.getByRole('button', {name: '立即扫描', exact: true}).click();
    await page.getByRole('button', {name: '全部暂停', exact: true}).click(); await page.getByRole('button', {name: '全部继续', exact: true}).waitFor();
    assert.equal(f.controls.calls.filter(c => c.method.endsWith('jobs.control') && c.params.action === 'pause').length, 5);
    await page.keyboard.press('Escape'); await page.locator('.materials-panel').waitFor({state: 'detached'});
    assert.equal(await page.locator('.materials-status').evaluate(n => n === document.activeElement), true);
    await page.locator('.task').click(); await page.locator('.lesson-outline li').first().waitFor();
    assert.ok(f.controls.calls.some(c => c.method.endsWith('lesson.prepare') && c.params.k === 'ee4' && c.params.i === 2));
    assert.equal(await page.locator('.lesson-outline li').count(), 3);
    await page.getByRole('button', {name: '看原页', exact: true}).click(); await page.locator('.page-image').waitFor();
    await page.keyboard.press('+'); assert.equal(await page.locator('.page-image').evaluate(n => n.style.width), '150%');
    await page.keyboard.press('ArrowRight'); await page.waitForFunction(() => document.querySelector('.lesson-viewer>p')?.textContent.includes('第 13 页'));
    await page.getByRole('button', {name: '在访达中显示', exact: true}).click();
    await page.keyboard.press('Escape');
  });
});
test('v2 A2: offline and document sources remain readable, downgraded outlines and missing sources stay usable', async () => {
  await v2Run({offline: true, ocr: true, degraded: true}, async page => {
    await page.getByText('U盘未插 · 用本机索引', {exact: true}).waitFor();
    await page.locator('.task').click(); await page.getByText('这次用的是简版课纲', {exact: true}).waitFor();
    assert.equal(await page.getByRole('button', {name: '打开视频', exact: true}).isDisabled(), true);
    await page.getByRole('button', {name: '看原页', exact: true}).click(); await page.locator('.page-text').waitFor();
    assert.match(await page.locator('.page-body').innerText(), /插上U盘可以看原页 · 识别文字，公式以原页为准/);
    assert.equal(await page.getByRole('button', {name: '在访达中显示', exact: true}).isDisabled(), true);
    await page.keyboard.press('Escape');
    await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.locator('.lesson-bar').waitFor();
  });
  await v2Run({docx: true}, async (page, f) => {
    await page.locator('.task').click(); await page.locator('.lesson-outline').waitFor();
    // 刷新恢复的课程可能只有 ref，文档类型必须以 read 返回的元数据为准。
    await page.evaluate(() => Pinkie.learning.desk.lesson.openPage({ref: 'm:fixture:12', title: '讲义出处 1'})); await page.locator('.page-text').waitFor();
    assert.equal(f.controls.calls.filter(c => c.method.endsWith('pageImage')).length, 0);
  });
  await v2Run({noSources: true}, async page => {
    await page.locator('.task').click(); await page.getByText('暂无对应讲义，可以照常上课。', {exact: true}).waitFor(); assert.equal(await page.getByRole('button', {name: '开始上课', exact: true}).isEnabled(), true);
  });
});
test('v2 A2: prepare can be cancelled, late results are ignored and 45 second timeout offers a retry', async () => {
  const {createV2Fixture} = await import('./fixtures/study-desk-v2.mjs');
  const f = createV2Fixture({pending: true});
  try { await run({handler: f.handler, engine: 'chromium'}, async page => {
    await page.locator('.task').click(); await page.locator('.lesson-skeleton').waitFor();
    await page.getByRole('button', {name: '取消备课', exact: true}).click(); f.release();
    await page.locator('.task').waitFor(); assert.equal(await page.locator('.lesson-outline').count(), 0);
  }); } finally { f.release(); }
  const g = createV2Fixture({pending: true});
  try { await run({handler: g.handler, engine: 'chromium'}, async page => {
    await page.locator('.task').click(); await page.locator('.lesson-skeleton').waitFor();
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 46000; });
    await page.getByText('备课超时，重试', {exact: true}).waitFor();
    assert.equal(await page.getByRole('button', {name: '重试', exact: true}).count(), 1); g.release();
  }); } finally { g.release(); }
});
test('v2 A2: conflicting lessons require an explicit choice and gateway failures never turn into demo success', async () => {
  await v2Run({conflict: true}, async (page, f) => {
    await page.locator('.task').click(); await page.locator('.lesson-conflict').waitFor();
    assert.equal(f.controls.calls.filter(c => c.method.endsWith('lesson.prepare')).length, 0);
    await page.getByRole('button', {name: '放弃它，开始这一节', exact: true}).click(); await page.locator('.lesson-outline').waitFor();
    assert.ok(f.controls.calls.find(c => c.method.endsWith('lesson.abandon')));
  });
  await v2Run({error: 'lesson.prepare'}, async page => {
    await page.locator('.task').click(); await page.getByText('隔离测试：连接暂时失败', {exact: true}).waitFor();
    assert.equal(await page.locator('.lesson-demo').count(), 0); assert.equal(await page.getByRole('button', {name: '重试', exact: true}).count(), 1);
  });
});
test('v2 A3: an open finish confirmation survives a course bar repaint', async () => {
  await v2Run({}, async (page, f) => {
    await page.locator('.task').click(); await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.locator('.lesson-bar').waitFor();
    await page.getByRole('button', {name: '讲完了，去练', exact: true}).click(); await page.getByText('还没讲完，确定下课吗？', {exact: true}).waitFor();
    // While the question is open the lesson moves on and the desk resyncs
    // (the same clear-and-rebuild a learning-state event triggers in the App).
    f.current({...f.current(), segment: 2});
    const before = await page.locator('.lesson-bar').getAttribute('data-signature');
    await page.evaluate(() => window.dispatchEvent(new Event('pinkie:learning-state')));
    await page.waitForFunction(old => document.querySelector('.lesson-bar')?.dataset.signature !== old, before);
    await page.locator('.lesson-segment-count', {hasText: '2 / 3'}).waitFor();
    const confirm = page.locator('.lesson-finish-confirm');
    assert.equal(await confirm.count(), 1);
    assert.equal(await confirm.evaluate(pop => pop.contains(document.activeElement)), true);
    await page.keyboard.press('Escape');
    await confirm.waitFor({state: 'detached'});
    const trigger = page.getByRole('button', {name: '讲完了，去练', exact: true});
    assert.equal(await trigger.evaluate(n => n === document.activeElement), true);
    assert.equal(f.controls.calls.filter(c => c.method.endsWith('lesson.finish')).length, 0);
    await trigger.click();
    await confirm.getByRole('button', {name: '下课', exact: true}).click({timeout: 5000});
    await page.locator('.lesson-summary-title').waitFor();
  });
});

test('v2 A3: course bar, stuck, pause/resume, guarded finish, clean history and four-question bridge', async () => {
  await v2Run({}, async (page, f) => {
    await page.locator('.task').click(); await page.getByRole('button', {name: '开始上课', exact: true}).click();
    // The bar can be painted before the tonight strip exists; the strip then moves it in. Wait for that end state, not the first paint.
    await page.locator('.pk-tonight .lesson-bar').waitFor();
    assert.ok(await page.locator('.lesson-bar').evaluate(n => n.getBoundingClientRect().height <= 48));
    assert.equal(await page.locator('.lesson-bar').count(), 1);
    await page.getByRole('button', {name: '没懂，换个讲法', exact: true}).click();
    await page.waitForFunction(() => qaCalls.some(c => c.method === 'chat.send' && c.params.message === '这段没懂，换个讲法'));
    await page.getByRole('button', {name: '暂停', exact: true}).click(); await page.getByText('已暂停', {exact: true}).waitFor();
    const pausedFinish = page.locator('.lesson-bar-actions').getByRole('button', {name: '下课', exact: true});
    const confirm = page.locator('.lesson-finish-confirm');
    await pausedFinish.click(); await confirm.waitFor();
    await page.keyboard.press('Escape'); await confirm.waitFor({state: 'detached'});
    assert.equal(await pausedFinish.evaluate(n => n === document.activeElement), true);
    assert.equal(f.controls.calls.filter(c => c.method.endsWith('lesson.finish')).length, 0);
    await page.getByText('已暂停', {exact: true}).waitFor();
    await page.getByRole('button', {name: '继续上课', exact: true}).click(); await page.getByRole('button', {name: '暂停', exact: true}).waitFor();
    assert.match(f.controls.calls.filter(c => c.method === 'chat.send').at(-1).params.message, /^继续上课：换路定律，从第 1 段「哪些量不能突变」接着讲$/);
    await page.getByRole('button', {name: '讲完了，去练', exact: true}).click(); await page.getByText('还没讲完，确定下课吗？', {exact: true}).waitFor();
    await page.getByRole('button', {name: '再听一会', exact: true}).click(); assert.equal(await page.locator('.lesson-finish-confirm').count(), 0);
    await page.getByRole('button', {name: '讲完了，去练', exact: true}).click(); await page.getByRole('button', {name: '下课', exact: true}).click();
    await page.locator('.lesson-summary-title').waitFor(); await page.locator('.lesson-formula .katex').first().waitFor();
    const finish = f.controls.calls.find(c => c.method.endsWith('lesson.finish'));
    assert.equal(finish.params.transcript.length, 1); assert.equal(finish.params.transcript[0].text, '课上讲解'); assert.ok(!JSON.stringify(finish.params.transcript).includes('secret'));
    assert.equal(await page.locator('.lesson-bar').count(), 0); assert.equal(await page.locator('.shell .chat-thread').evaluate(n => n.style.paddingTop), '');
    await page.getByRole('button', {name: '去练 4 道', exact: true}).click(); await page.locator('.q-text').waitFor();
    const setParams=f.controls.calls.find(c=>c.method.endsWith('desk.set')).params;assert.match(setParams.sessionKey,/^agent:learning:desk-chat:/);assert.deepEqual({...setParams,sessionKey:undefined},{sessionKey:undefined,size:4,mode:'practice',chapter:'ee4',item:2});
  });
});
test('v2 A3: summary generation failure still bridges to chat; mock courses never send real chat messages', async () => {
  await v2Run({summaryFailed: true, chatNext: true, ready: true}, async (page, f) => {
    await page.locator('.task').click(); await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.locator('.lesson-bar .lesson-pink').waitFor();
    await page.getByRole('button', {name: '讲完了，去练', exact: true}).click(); await page.getByText('这次没生成笔记，对话记录已经保存。', {exact: true}).waitFor();
    await page.getByRole('button', {name: '让碧琪出题', exact: true}).click(); await page.waitForFunction(() => Pinkie.learning.desk.conversation.active());
    assert.match(f.controls.calls.filter(c => c.method === 'chat.send').at(-1).params.message, /换路定律/);
  });
  await v2Run({unknown: true}, async (page, f) => {
    await page.locator('.task').click(); await page.locator('.lesson-outline').waitFor(); await page.getByText('示意数据', {exact: true}).waitFor();
    await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.locator('.lesson-bar[data-demo=true]').waitFor();
    assert.equal(f.controls.calls.filter(c => c.method === 'chat.send').length, 0);
    await page.evaluate(() => { history.replaceState({}, '', '/chat?session=agent:project:qa'); document.documentElement.dataset.laolaoMode = 'project'; dispatchEvent(new Event('pinkie:session-selected')); });
    assert.equal(await page.locator('.lesson-bar').count(), 0); assert.equal(await page.locator('.shell .chat-thread').evaluate(n => n.style.paddingTop), '');
  });
});
// 课程条会在聊天变化 250ms 后刷新。稳定期和采样期共用同一个聊天计数，
// 避免把稳定期末尾的变化当成采样起点，漏掉尚未执行的延迟刷新。
async function assertNoLessonPolling(currentCalls, chatMoves, wait) {
  for (let attempt = 0; attempt < 5; attempt++) {
    for (let i = 0; i < 10; i++) {
      const moves = await chatMoves();
      const before = currentCalls();
      await wait(700);
      if (await chatMoves() !== moves || currentCalls() !== before) continue;
      await wait(4200);
      if (await chatMoves() !== moves) break;
      assert.equal(currentCalls(), before, '聊天区没动的 4.2s 里 lesson.current 还被调了，是定时轮询');
      return;
    }
  }
  assert.fail('聊天或课程请求持续变动，未取得完整的静默窗口');
}

test('lesson quiet window excludes a late chat refresh but still detects a 4s poll', async () => {
  let elapsed = 0;
  const wait = ms => { elapsed += ms; };
  // 680ms 出现新消息，930ms 才发出刷新请求。
  await assertNoLessonPolling(() => Number(elapsed >= 930), () => Number(elapsed >= 680), wait);
  assert.equal(elapsed, 3 * 700 + 4200);

  elapsed = 0;
  await assert.rejects(
    assertNoLessonPolling(() => Math.floor(elapsed / 4000), () => 0, wait),
    /定时轮询/,
  );
});

test('v2 A4: board learning progress, adopted learn entries and reduced motion remain session scoped', async () => {
  await v2Run({}, async (page, f) => {
    await page.getByRole('button', {name: '看板', exact: true}).click({modifiers: ['Alt']}); await page.locator('.b-learning-row').first().waitFor();
    assert.equal(await page.locator('.b-learning [role=progressbar]').count(), 3);
    assert.match(await page.locator('.b-learning').innerText(), /已学[\s\S]*36 \/ 144[\s\S]*已练[\s\S]*20 \/ 144[\s\S]*已掌握[\s\S]*8 \/ 144/);
    await page.getByText('学 · 换路定律', {exact: true}).waitFor();
    await page.getByRole('button', {name: '去练', exact: true}).click(); await page.locator('.q-text').waitFor();
    await page.emulateMedia({reducedMotion: 'reduce'}); await page.evaluate(() => Pinkie.motionPreference.set(true)); await page.evaluate(() => Pinkie.learning.desk.lesson.open({k: 'ee4', i: 2})); await page.locator('.lesson-outline').waitFor();
    assert.equal(await page.evaluate(() => document.querySelector('#pinkie-study-desk').getAnimations({subtree: true}).length), 0);
    await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.locator('.lesson-bar').waitFor();
    await page.evaluate(() => Pinkie.learning.desk.go('today')); await page.locator('#pinkie-desk-chat .pk-chat-stop').waitFor({state:'hidden'});
    // 聊天区最后一次变动会让课程条按消息刷新一次（250ms 防抖），这不是轮询；等调用数稳定后再看 4 秒内有没有定时轮询。
    const currentCalls = () => f.controls.calls.filter(c => c.method.endsWith('lesson.current')).length;
    // 保留死等：调用数记在 Node 侧的 fixture 里，页面里看不到，用不了 waitForFunction；700ms 一轮是「去抖后不再变」的稳定窗口，4200ms 是要证明「没有定时轮询」这件没发生的事，必须留时间窗。
    // B59：聊天区在稳定窗口之后又动一次，lesson.js:338 会按消息再刷新一次（12 !== 11）。页面里用同一个过滤条件数聊天区变动；
    // 窗口里聊天动过就重开窗口，只认聊天没动的那 4.2s——定时轮询在这样的窗口里照样会多出调用，所以不放宽。
    await page.evaluate(() => { const col = window.Pinkie.learning.desk.chat?.messageColumn?.() || document.querySelector('openclaw-chat-pane[active] .chat-thread, openclaw-chat-pane .chat-thread, .agent-chat__messages, .chat-thread, .chat-messages'); window.__b59ChatMoves = 0;
      if (col) new MutationObserver(rs => { if (rs.some(r => r.type === 'characterData' || [...r.addedNodes].some(n => !n.closest?.('.lesson-bar') && !(n.parentElement?.closest('.lesson-bar'))))) window.__b59ChatMoves++; }).observe(col, {childList: true, characterData: true, subtree: true}); });
    const chatMoves = () => page.evaluate(() => window.__b59ChatMoves);
    await assertNoLessonPolling(currentCalls, chatMoves, ms => page.waitForTimeout(ms));
  });
});
test('v2 A3: independent conversation controls fit their paper and the notebook entry locates the lesson', needsControlUI, async () => {
  const {createV2Fixture}=await import('./fixtures/study-desk-v2.mjs');const f=createV2Fixture({ready:true});
  try{await run({handler:f.handler,engine:'chromium',realUI:true},async page=>{
    await page.locator('.task').click();await page.getByRole('button',{name:'开始上课',exact:true}).click();await page.locator('#pinkie-desk-chat .lesson-bar').waitFor();
    for(const width of [1440,1024]){await page.setViewportSize({width,height:800});await page.waitForFunction(()=>{const n=document.querySelector('#pinkie-desk-chat .lesson-bar'),paper=document.getElementById('pinkie-desk-chat');if(!n||!paper)return false;const a=n.getBoundingClientRect(),b=paper.getBoundingClientRect();return a.left>=b.left&&a.right<=b.right+1&&a.height<=48;},{},{polling:100});}
    await page.getByRole('button',{name:'讲完了，去练',exact:true}).click();await page.locator('.lesson-summary-title').waitFor();await page.getByRole('button',{name:'看笔记',exact:true}).click();await page.locator('.n-card[data-note-id="fixture-note"]').waitFor();
    assert.equal(await page.locator('.n-card[data-note-id="fixture-note"]').evaluate(n=>n===document.activeElement),true);
  });}finally{f.release();}
});
test('v2 A2: retrying an opening message never begins the same lesson twice', async () => {
  const {createV2Fixture} = await import('./fixtures/study-desk-v2.mjs'); const f = createV2Fixture(); let failed = false;
  try { await run({engine: 'chromium', handler: (method, params) => { if (method === 'chat.send' && !failed) { failed = true; throw Error('消息发送暂时失败'); } return f.handler(method, params); }}, async page => {
    await page.locator('.task').click(); await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.getByText('消息发送暂时失败', {exact: true}).waitFor();
    await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.locator('.lesson-bar').waitFor();
    assert.equal(f.controls.calls.filter(c => c.method.endsWith('lesson.begin')).length, 1);
  }); } finally { f.release(); }
});
test('v2 real lesson RPC: empty material roots and no model still complete a lesson and record learned', async () => {
  const service = await harnessModule.isolatedService();
  try { await run({handler: service.handler, engine: 'chromium'}, async page => {
    assert.deepEqual(service.store.materials.definitions, []);
    await page.evaluate(() => Pinkie.learning.desk.lesson.open({k: 'c5', i: 0}));
    await page.getByText('这次用的是简版课纲', {exact: true}).waitFor(); await page.getByText('暂无对应讲义，可以照常上课。', {exact: true}).waitFor();
    assert.match(await page.locator('.lesson-paper>.lesson-meta').first().innerText(), /C.*语言/);
    await page.getByRole('button', {name: '开始上课', exact: true}).click(); await page.locator('.lesson-bar').waitFor();
    await page.getByRole('button', {name: '没懂，换个讲法', exact: true}).click();
    await page.getByRole('button', {name: '讲完了，去练', exact: true}).click(); await page.getByRole('button', {name: '下课', exact: true}).click();
    await page.getByText('这次没生成笔记，对话记录已经保存。', {exact: true}).waitFor();
    const lesson = service.store.lessons.all().at(-1); assert.equal(lesson.status, 'done'); assert.equal(lesson.stuckEvents.length, 1);
    const today = await service.handler('pinkie.learning.desk.today', {sessionKey: 'agent:learning:study-desk-qa'});
    const item = today.mastery.subjects.flatMap(s => s.chapters).find(ch => ch.k === 'c5').items[0]; assert.equal(item.state, 'learned'); assert.equal(today.progress.lessons, 1);
  }); } finally { await service.close(); }
});
test('v2 A1: a learned point without bank questions opens chat practice instead of an empty set', async () => {
  await v2Run({focus: 'set', practiceInChat: true}, async (page, f) => {
    await page.locator('.task').click(); await page.waitForFunction(() => Pinkie.learning.desk.conversation.active());
    assert.equal(f.controls.calls.filter(c => c.method.endsWith('desk.set')).length, 0);
    assert.match(f.controls.calls.find(c => c.method === 'chat.send').params.message, /换路定律.*一道理解练习题/);
  });
});

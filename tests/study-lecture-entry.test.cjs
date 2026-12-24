const assert = require('node:assert/strict');
const test = require('node:test');

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const explanation = '先看选项识考点\ndepend on 是固定搭配。\n逐词带读\ndepend 迪盆德 依靠\n一句话钉牢：depend 后用 on。';

// The native pane can be present in the DOM before the browser is actually
// producing animation frames. Playwright pointer actionability needs painted
// frames even when the app correctly disables every animation. Wait for the
// page itself to deliver the frames; keep the normal pointer click checks.
async function waitForStudyFrames(page) {
  await page.evaluate(() => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Study page did not produce two animation frames')), 10000);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    }));
  }));
}


test('practice feedback loads both lecture modes through the desk entry and applies the dialog font size', {timeout: 30000}, async () => {
  const h = await import('../tools/study-desk/harness.mjs');
  const requests = [];
  const handler = async (method, fields) => {
    if (method.endsWith('game.practice.start')) return {setId:'lecture-qa', title:'隔离真题', mode:'kind', items: [{itemId:'q1', qkind:'choice', stem:'She depends ___ her team.', options:['on', 'in', 'at', 'by']}]};
    if (method.endsWith('game.practice.answer')) return {correct:false, answer:0, key:'A. on', why:'depend on 是依靠', combo:0, awards:[]};
    if (method.endsWith('game.practice.explain')) {
      const {setId, itemId, mode} = fields;
      requests.push({setId, itemId, mode});
      return {text: mode === 'read' ? '逐词带读\nrely 瑞赖 依赖' : explanation, source:'model'};
    }
    if (method.endsWith('builtinModel.status')) return {available:true, model:'qa/model', modelName:'测试模型', defaultModel:'qa/model', defaultModelName:'测试模型', models:[{id:'qa/model', name:'测试模型'}]};
    return {};
  };
  const server = await h.startHarness({handler, legacyUI:true});
  const executablePath = engine === 'chromium' && process.env.PINKIE_LECTURE_CHROMIUM_PATH || undefined;
  const browser = await h.launchWithHarness(server, () => h.playwright()[engine].launch({
    headless:true, ...(executablePath ? {executablePath} : engine === 'chromium' ? {channel:'chrome'} : {})
  }));
  try {
    // A newly launched browser may not have painted its first frame yet.
    await (await import('./helpers/browser-first-frame.mjs')).waitFirstFrame(browser, 'study lecture');
    const page = await browser.newPage({viewport:{width:1200, height:800}, reducedMotion:'reduce'});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // App motion overrides the OS preference. Seed the real persisted setting
    // before native boot, so this reduced-motion interaction fixture is actually still.
    await page.addInitScript(() => localStorage.setItem('pinkie.motion.reduce.v1', '1'));
    await page.goto(server.url);
    await page.waitForFunction(() => window.__pinkieGamePractice && window.Pinkie.learning.desk);
    assert.deepEqual(await page.evaluate(() => ({
      query: matchMedia('(prefers-reduced-motion: reduce)').matches,
      desk: Pinkie.learning.desk.motion.reduced,
      marker: document.documentElement.hasAttribute('data-pinkie-reduce-motion'),
    })), {query:true, desk:true, marker:true}, 'fixture must use the app reduced-motion setting, not just the browser media option');
    await page.evaluate(() => {
      __pinkieGame.equippedForm = () => ({});
      __pinkieGame.play = () => {};
      return __pinkieGamePractice.openSet({mode:'kind', kind:'vc'});
    });
    await waitForStudyFrames(page);
    const set = page.locator('.pkp-set');
    await set.getByRole('button', {name:/^B\s*in$/}).click();
    await set.getByRole('button', {name:/^出手/}).click();
    const feedback = set.locator('.pkq-fb, .pkp-fb');
    const full = feedback.getByRole('button', {name:'讲给我听'});
    await full.waitFor();
    assert.deepEqual(requests, [], 'no model request until the user explicitly asks');
    await full.click();
    await feedback.getByText('depend', {exact:true}).waitFor();
    assert.equal(await feedback.locator('.pkp-wrow .pkp-en').textContent(), 'depend');
    assert.deepEqual(requests, [{setId:'lecture-qa', itemId:'q1', mode:undefined}]);
    const read = feedback.getByRole('button', {name:'带读+搭配'});
    await read.press('Enter');
    await feedback.getByText('rely', {exact:true}).waitFor();
    const word = feedback.locator('.pkp-wrow .pkp-en');
    assert.equal(await word.textContent(), 'rely');
    assert.equal(await read.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(requests, [{setId:'lecture-qa', itemId:'q1', mode:undefined}, {setId:'lecture-qa', itemId:'q1', mode:'read'}]);
    await page.evaluate(() => Pinkie.learning.desk.openBuiltinModel());
    await page.getByRole('dialog', {name:'内置模型'}).getByRole('button', {name:'讲解字号增大'}).click();
    assert.equal(await word.evaluate(node => getComputedStyle(node).fontSize), '28px');
    assert.deepEqual(errors, []);
  } finally { try { await browser.close(); } finally { await server.close(); } }
});

test('term blanks keep drafts apart and never submit another blank with Enter', {timeout:30000}, async () => {
  const h = await import('../tools/study-desk/harness.mjs');
  const answers = [], skills = [];
  const handler = async (method, fields) => {
    if (method.endsWith('game.practice.start')) return {
      setId:'pair-qa', title:'配对', mode:'module', module:'reading', updatedAt:50, drafts:{left:'B'},
      materials:{words:'A — apple\nB — boat\nQ — quiz'},
      battle:{skill:{ready:true, name:'提示'}},
      items:['left','right'].map((itemId,i) => ({itemId, qkind:'term-match', no:47, prompt:i ? '小船' : '苹果', material:'words'})),
    };
    if (method.endsWith('game.practice.answer')) {
      answers.push([fields.itemId, fields.answer]); return {correct:true, key:'A', combo:1, awards:[]};
    }
    if (method.endsWith('game.practice.skill')) skills.push(fields);
    if (method.endsWith('game.practice.saveDraft')) return {ok:true};
    return {};
  };
  const server = await h.startHarness({handler, legacyUI:true});
  const executablePath = engine === 'chromium' && process.env.PINKIE_LECTURE_CHROMIUM_PATH || undefined;
  const browser = await h.launchWithHarness(server, () => h.playwright()[engine].launch({
    headless:true, ...(executablePath ? {executablePath} : engine === 'chromium' ? {channel:'chrome'} : {})
  }));
  try {
    // A newly launched browser may not have painted its first frame yet.
    await (await import('./helpers/browser-first-frame.mjs')).waitFirstFrame(browser, 'study lecture');
    const page = await browser.newPage({viewport:{width:1200,height:800}, reducedMotion:'reduce'});
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // App motion overrides the OS preference. Seed the real persisted setting
    // before native boot, so this reduced-motion interaction fixture is actually still.
    await page.addInitScript(() => localStorage.setItem('pinkie.motion.reduce.v1', '1'));
    await page.goto(server.url);
    await page.waitForFunction(() => window.__pinkieGamePractice && window.Pinkie.learning.desk);
    assert.deepEqual(await page.evaluate(() => ({
      query: matchMedia('(prefers-reduced-motion: reduce)').matches,
      desk: Pinkie.learning.desk.motion.reduced,
      marker: document.documentElement.hasAttribute('data-pinkie-reduce-motion'),
    })), {query:true, desk:true, marker:true}, 'fixture must use the app reduced-motion setting, not just the browser media option');
    await page.evaluate(() => {
      __pinkieGame.equippedForm = () => ({});
      __pinkieGame.play = () => {};
      localStorage.setItem('pinkie-practice-pending:pair-qa', JSON.stringify({at:100,drafts:{left:'A'}}));
      return __pinkieGamePractice.openSet({mode:'module', module:'reading'});
    });
    await waitForStudyFrames(page);
    const set = page.locator('.pkp-set');
    const fire = set.locator('.pkq-fire'), blanks = set.locator('.pkq-term-row button');
    await fire.waitFor();
    assert.equal(await set.locator('.pkq-opt.is-on').getAttribute('data-key'),'A');
    await blanks.nth(1).click();
    await set.locator('.pkq-opt[data-key=B]').click();
    assert.equal(await fire.getAttribute('aria-disabled'), 'true');
    await blanks.nth(1).press('Enter');
    assert.match(await blanks.nth(1).textContent(), /（B）/);
    await page.keyboard.press('q');
    assert.match(await blanks.nth(1).textContent(), /（Q）/);
    assert.deepEqual(skills,[]);
    assert.deepEqual(answers,[]);
    await blanks.first().press('Enter');
    assert.equal(await fire.getAttribute('aria-disabled'),'false');
    await fire.click();
    await set.locator('.pkq-next').waitFor();
    assert.deepEqual(answers,[['left','A']]);
    await set.locator('.pkq-next').click();
    assert.equal(await set.locator('.pkq-opt.is-on').getAttribute('data-key'),'Q');
    assert.deepEqual(errors,[]);
  } finally { try { await browser.close(); } finally { await server.close(); } }
});

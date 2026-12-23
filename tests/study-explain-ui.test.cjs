const test = require('node:test');
const assert = require('node:assert/strict');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';

// 「出手」选中后会跑 is-ready-pop 缩放动画；慢机器上 Playwright 一直判 not stable，把点击超时耗光。先等它和祖先上有限长的动画放完再点。
async function clickWhenSettled(locator) {
  await locator.waitFor();
  await locator.evaluate(el => {
    const runs = [];
    for (let n = el; n; n = n.parentElement) runs.push(...n.getAnimations().filter(a => a.effect?.getComputedTiming().endTime !== Infinity));
    return Promise.all(runs.map(a => a.finished.catch(() => {})));
  });
  await locator.click();
}

test('刷题讲解失败可切模型重试，成功后显示结果并等足后台时间', {timeout: 30000}, async () => {
  const h = await import('../tools/study-desk/harness.mjs');
  let attempts = 0;
  const handler = async method => {
    if (method.endsWith('game.practice.start')) return {setId: 'set-qa', title: '隔离真题', mode: 'kind', items: [{itemId: 'q1', qkind: 'choice', stem: 'She depends ___ her team.', options: ['on', 'in', 'at', 'by']}]};
    if (method.endsWith('game.practice.answer')) return {correct: false, answer: 0, key: 'A. on', why: 'depend on 是依靠', combo: 0, awards: []};
    if (method.endsWith('game.practice.explain')) return ++attempts === 1 ? {text: '', source: 'none', error: '模型服务限流或额度不足，请在内置模型里换一个可用模型。'} : {text: '这里用 depend on，意思是依靠。', source: 'model'};
    if (method.endsWith('builtinModel.status')) return {available:true, selectedModel:'', model:'qa/model', modelName:'测试模型', defaultModel:'qa/model', defaultModelName:'测试模型', models:[{id:'qa/model',name:'测试模型'}]};
    return {};
  };
  const server = await h.startHarness({handler, legacyUI: true});
  const browser = await h.launchWithHarness(server, () => h.playwright()[engine].launch({headless:true, ...(engine === 'chromium' ? {channel:'chrome'} : {})}));
  try {
    const page = await browser.newPage({viewport:{width:1200,height:800}}), errors = [];
    page.setDefaultTimeout(5000); page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.url); await page.waitForFunction(() => window.__pinkieGamePractice && window.Pinkie.learning.desk);
    await page.evaluate(() => {
      __pinkieGame.equippedForm = () => ({});
      __pinkieGame.play = () => {};
      const real = window.__laolaoSidebar.gwRequest;
      window.__laolaoSidebar.gwRequest = (name, params, timeout) => { if (name === 'pinkie.learning.game.practice.explain') window.qaExplainTimeout = timeout; return real(name, params, timeout); };
    });
    await page.evaluate(() => __pinkieGamePractice.openSet({mode:'kind', kind:'vc'}));
    const set = page.locator('.pkp-set');
    const answer = set.getByRole('group', {name:'选项'}).getByRole('button', {name:/^B\s*in$/});
    await answer.click();
    assert.equal(await answer.getAttribute('aria-pressed'), 'true');
    await clickWhenSettled(set.getByRole('button', {name:/^出手/}));
    const box = set.locator('.pkq-fb'); await box.waitFor();
    await box.getByRole('button', {name:'讲给我听'}).click();
    await box.getByText(/限流或额度不足/).waitFor();
    assert.equal(await page.evaluate(() => qaExplainTimeout), 260000);
    await box.getByRole('button', {name:'切换模型'}).click();
    const dialog = page.getByRole('dialog', {name:'内置模型'}); await dialog.waitFor();
    await dialog.getByRole('button', {name:'关闭内置模型'}).click();
    await box.getByRole('button', {name:'再讲一次'}).click();
    await box.getByText('这里用 depend on，意思是依靠。').waitFor();
    assert.equal(attempts, 2);
    assert.equal(await box.getByText(/限流或额度不足/).count(), 0);
    assert.deepEqual(errors, []);
  } finally { try { await browser.close(); } finally { await server.close(); } }
});

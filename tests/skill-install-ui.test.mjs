// Exercise the shipped route and Lit card with isolated gateway receipts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeSkillsPage} from './helpers/native-skills-page.mjs';

const FILES = [
  {path: 'SKILL.md', size: 120, isScript: false},
  {path: 'run.sh', size: 40, isScript: true},
  {path: 'tools/build.py', size: 90, isScript: true},
  {path: 'notes.txt', size: 12, isScript: false},
];
const SKILLS = [
  {name: 'demo-skill', description: '演示技能', dir: '.', skillMdPath: 'SKILL.md', text: '---\nname: demo-skill\n---\n'},
  {name: 'second-skill', description: '第二个', dir: 'second', skillMdPath: 'second/SKILL.md', text: '---\nname: second-skill\n---\n'},
];

test('compiled skills installation: preview, selection, cancellation and confirmations', async t => {
  const page = await nativeSkillsPage(t, 'project', {lateRoute:true});
  const route = page.locator('openclaw-skills-page');
  const card = route.locator('.pk-skill-install');
  const input = card.locator('.pk-skill-install__url');
  const preview = card.locator('.pk-skill-install__preview');
  const install = card.locator('.pk-skill-install__confirm');
  const cancel = card.locator('.pk-skill-install__cancel');
  const status = card.locator('.pk-skill-install__status');
  const picks = card.locator('input.pk-skill-install__pick');
  const url = 'https://github.com/owner/repo';
  await page.evaluate(({files, skills}) => {
    const bridge = window.__laolaoSidebar;
    const original = bridge.gwRequest.bind(bridge);
    const state = bridge.skillFixture = {calls:[], preview:{token:'tok-1', files, skills, warnings:[]}};
    bridge.gwRequest = async (method, params, ...rest) => {
      if (!method.startsWith('pinkie.skills.install')) return original(method, params, ...rest);
      state.calls.push({method, params});
      if (method.endsWith('Preview')) {
        if (state.failure) throw Error(state.failure);
        return structuredClone(state.preview);
      }
      if (method.endsWith('Confirm')) return {ok:true, installed:params.skills.map(s => typeof s === 'string' ? s : s.name)};
      if (method !== 'pinkie.skills.installCancel') throw Error('Unknown fixture RPC: ' + method);
      return {ok:true};
    };
  }, {files:FILES, skills:SKILLS});
  const calls = suffix => page.evaluate(suffix => window.__laolaoSidebar.skillFixture.calls.filter(c => c.method === 'pinkie.skills.install' + suffix), suffix);

  await t.test('late route owns one card below the header; repeat mount cannot steal or duplicate it', async () => {
    assert.equal(await card.count(), 1);
    const geometry = await route.evaluate(el => {
      const {mount} = window.Pinkie.skillInstall;
      mount(el); mount(el);
      const mine = el.querySelector('pk-skill-install-card');
      const body = el.querySelector('.settings-workspace__body');
      const native = body.querySelector('section.card');
      return {count:el.querySelectorAll('.pk-skill-install').length, sameParent:mine.parentElement === body,
        first:body.firstElementChild === mine, second:mine.nextElementSibling === native,
        belowHeader:!!(el.querySelector('.content-header').compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING)};
    });
    assert.deepEqual(geometry,{count:1,sameParent:true,first:true,second:true,belowHeader:true});
  });

  await t.test('concise UI; no confirmation before preview', async () => {
    const labels = await card.evaluate(el => [...el.querySelectorAll('*')].filter(n =>
      !n.children.length && !n.closest('[aria-hidden=true]')).map(n=>n.textContent.trim()).filter(Boolean));
    for (const s of labels) assert.ok(['从 GitHub 安装','仓库地址','预览','安装','取消'].includes(s) && s.length <= 12,s);
    assert.ok(await install.isHidden());
    await install.evaluate(button => button.click());
    assert.deepEqual(await calls('Confirm'), []);
  });

  await t.test('exact URL and ordered file list; only scripts are highlighted', async () => {
    await input.fill(url);
    await preview.click();
    await card.locator('.pk-skill-install__file').first().waitFor();
    assert.deepEqual((await calls('Preview')).map(c=>c.params), [{url}]);
    const list = card.locator('.pk-skill-install__file');
    assert.deepEqual(await list.locator('.pk-skill-install__path').allTextContents(), FILES.map(f=>f.path));
    assert.deepEqual(await card.locator('.pk-skill-install__file--script .pk-skill-install__path').allTextContents(), ['run.sh','tools/build.py']);
  });

  await t.test('default all selected; install only checked skills; reset on success', async () => {
    assert.equal(await picks.count(), 2);
    assert.ok(await picks.nth(0).isChecked() && await picks.nth(1).isChecked());
    await picks.nth(1).uncheck();
    await install.click();
    await status.filter({hasText:'已安装：demo-skill'}).waitFor();
    assert.deepEqual((await calls('Confirm')).map(c=>c.params), [{token:'tok-1', skills:['demo-skill']}]);
    assert.equal(await status.getAttribute('data-state'), 'ok');
    assert.equal(await card.locator('.pk-skill-install__file').count(), 0);
  });

  await t.test('cancel releases exactly the preview token and clears the file list', async () => {
    await preview.click();
    await cancel.click();
    assert.deepEqual((await calls('Cancel')).map(c=>c.params), [{token:'tok-1'}]);
    assert.equal(await card.locator('.pk-skill-install__file').count(), 0);
  });

  await t.test('duplicate names remain distinct; only second directory is confirmed', async () => {
    await page.evaluate(() => { window.__laolaoSidebar.skillFixture.preview = {token:'tok-dup', files:[], warnings:[], skills:[
      {name:'demo', dir:'.'}, {name:'demo',dir:'examples/demo',duplicateOf:'.'}, {name:'unique',dir:'other'},
    ]}; });
    await preview.click();
    await picks.first().waitFor();
    assert.deepEqual(await card.locator('.pk-skill-install__pick-name').allTextContents(), ['demo · .','demo · examples/demo','unique']);
    await picks.nth(0).uncheck();
    await install.click();
    await status.filter({hasText:'已安装：demo、unique'}).waitFor();
    assert.deepEqual((await calls('Confirm')).at(-1).params, {token:'tok-dup',skills:[{name:'demo',dir:'examples/demo'},'unique']});
  });

  await t.test('invalid preview displays a Chinese error without any files', async () => {
    await page.evaluate(() => { window.__laolaoSidebar.skillFixture.failure = '技能仓库地址请用 https://github.com/<所有者>/<仓库> 格式。'; });
    await input.fill('not a url');
    await preview.click();
    await status.filter({hasText:'技能仓库地址'}).waitFor();
    assert.equal(await status.getAttribute('data-state'), 'error');
    assert.equal(await card.locator('.pk-skill-install__file').count(), 0);
  });
});

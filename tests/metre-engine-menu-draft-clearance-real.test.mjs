import assert from 'node:assert/strict';
import test from 'node:test';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

function initScript() {
  const fake = (id, label) => ({id, name: label, state: 'ready', enabled: true, signedIn: true, installed: true, quota: {state: 'ok'}, models: Array.from({length: 28}, (_, i) => ({slug: 'synthetic-' + id + '-' + i, name: '测试模型 ' + label + ' ' + i}))});
  const catalog = {enabled: true, running: true, levels: [], engines: [fake('codex', '模拟 Codex'), fake('opencode', '模拟 OpenCode'), fake('antigravity', '模拟 Antigravity')]};
  const methods = {
    'pinkie.engines.status': () => ({running: true, enabled: true}),
    'pinkie.engines.catalog': () => catalog,
    'pinkie.engines.players': () => ({players: []}),
    'pinkie.engines.session': ({sessionKey}) => ({sessionKey, pref: {engine: 'codex', model: 'synthetic-codex-0', threadId: 'no-live-engine', task: true, parentKey: 'agent:metre:synthetic'}, summary: {status: 'running', changes: [], items: []}}),
    'pinkie.metre.board': () => ({ok: true, overview: {state: '已完成', running: 0, limit: 8}, sessions: [], pending: [], timeline: [], changes: [], raw: [], runtime: {}}),
  };
  window.__chooserAttempts = [];
  let socket = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => socket, set(Cls) {
    const send = Cls.prototype.send;
    Cls.prototype.send = function chooserFixture(data) {
      let req;
      try { req = JSON.parse(data); } catch { return send.call(this, data); }
      if (req.type !== 'req') return send.call(this, data);
      const response = () => this._raw({type: 'res', id: req.id, ok: true, payload: methods[req.method](req.params || {})});
      if (Object.hasOwn(methods, req.method)) {
        if (req.method === 'pinkie.engines.players' && window.__chooserHold) window.__chooserRelease = response;
        else queueMicrotask(response);
        return;
      }
      const denied = /^(?:pinkie\.engines\.|chat\.send|terminal\.|agents\.spawn|exec\.|tools?\.(?:invoke|exec))/.test(req.method);
      if (!denied) return send.call(this, data);
      window.__chooserAttempts.push(req.method);
      queueMicrotask(() => this._raw({type: 'res', id: req.id, ok: false, error: {code: 'INVALID_REQUEST', message: 'read-only fixture'}}));
    };
    socket = Cls;
  }});
}

async function exercise(page) {
  page.setDefaultTimeout(7000);
  await page.setViewportSize({width: 820, height: 900});
  await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
  const area=page.locator('.pk-eng-stage .pk-eng-dock textarea');
  const chip=page.locator('.pk-eng-stage .pk-eng-controls__left > .pk-eng-chip:not(.pk-eng-chip--level):not(.pk-eng-chip--plan)').first();
  const popup=page.locator('.pk-eng-menu');
  const codex=popup.getByRole('menuitemradio',{name:/模拟 Codex/}).first();
  const model=popup.getByRole('menuitemradio',{name:/^测试模型 模拟 Codex 0(?:\s|$)/});
  const back=popup.getByRole('button',{name:/换引擎/});
  const focus=locator=>locator.evaluate(e=>document.activeElement===e);
  const draft=['第一行草稿','第二行草稿','第三行草稿','第四行草稿'].join('\n');
  await area.fill(draft);
  const geom=()=>page.evaluate(()=>{
    const ta=document.querySelector('.pk-eng-dock textarea'), frame=ta.parentElement, m=document.querySelector('.pk-eng-menu');
    const a=ta.getBoundingClientRect(), b=m.getBoundingClientRect(), p=frame.getBoundingClientRect();
    const overlap=Math.max(0,Math.min(p.right,b.right)-Math.max(p.left,b.left))*Math.max(0,Math.min(p.bottom,b.bottom)-Math.max(p.top,b.top));
    const cs=getComputedStyle(ta), y=a.top+parseFloat(cs.paddingTop), lh=parseFloat(cs.lineHeight), x=a.left+parseFloat(cs.paddingLeft)+2;
    const lines=Array.from({length:4},(_,i)=>document.elementFromPoint(x,y+lh*(i+.5))===ta).filter(Boolean).length;
    const hits=[...frame.querySelectorAll('.pk-eng-mode,.pk-eng-stop,.pk-eng-send')].map(btn=>{const r=btn.getBoundingClientRect(); const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2; return r.width>4&&r.height>4&&r.left>=p.left&&r.right<=p.right&&r.top>=p.top&&r.bottom<=p.bottom&&[[x,y],[r.left+2,y],[r.right-2,y],[x,r.top+2],[x,r.bottom-2]].every(([i,j])=>btn.contains(document.elementFromPoint(i,j)));});
    return {overlap,lines,height:a.height,hits,viewport:b.top>=0&&b.bottom<=innerHeight};
  });
  await chip.focus(); await page.keyboard.press('Enter'); await codex.waitFor();
  const first=await geom();
  assert.equal(await focus(codex),true);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  assert.equal(await focus(codex),true);
  await page.keyboard.press('Enter'); await model.waitFor();
  await popup.locator('.pk-fav-row > .pk-fav-star').first().waitFor(); assert.equal(await focus(model),true);
  const second=await geom();
  await page.keyboard.press('ArrowUp'); assert.equal(await focus(back),true);
  await page.setViewportSize({width:820,height:460});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const body=popup.locator('.pk-eng-menu__body');
  const before=await back.boundingBox();
  const rolled=await body.evaluate(e=>{e.scrollTop=e.scrollHeight; return {scroll:e.scrollTop,outer:e.parentElement.scrollTop};});
  const after=await back.boundingBox();
  const short=await geom();
  await page.keyboard.press('Escape'); await popup.waitFor({state:'detached'});
  assert.equal(await focus(chip),true);
  assert.equal(await area.inputValue(),draft);
  const data={first,second,short,rolled,backStill:Math.abs(before.y-after.y)<1};
  console.log(JSON.stringify(data));
  for(const shape of [first,second,short]) {
    assert.equal(shape.overlap,0);
    assert.equal(shape.lines,4);
    assert.ok(shape.height>=96);
    assert.deepEqual(shape.hits,[true,true,true]);
    assert.ok(shape.viewport);
  }
  assert.ok(rolled.scroll>0);
  assert.equal(rolled.outer,0);
  assert.ok(data.backStill);
  const elsewhere=page.locator('#test-engine-external-focus');
  await page.evaluate(()=>{const e=document.createElement('button'); e.id='test-engine-external-focus'; e.textContent='外部焦点'; document.body.append(e); window.__chooserHold=true;});
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>typeof window.__chooserRelease==='function');
  await elsewhere.focus();
  await page.evaluate(()=>{window.__chooserHold=false; window.__chooserRelease();});
  await codex.waitFor(); assert.equal(await focus(elsewhere),true);
  await page.keyboard.press('Escape'); await popup.waitFor({state:'detached'});
  assert.equal(await focus(elsewhere),true);
  await chip.focus(); await page.keyboard.press('Enter'); await codex.waitFor();
  await chip.evaluate(e=>{e.focus=()=>{window.__removedEngineFocus=true;}; e.remove();});
  await page.keyboard.press('Escape'); await popup.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>Boolean(window.__removedEngineFocus)),false);
  await chip.waitFor(); assert.equal(await focus(chip),false);
  await chip.focus(); await page.keyboard.press('Enter'); await codex.waitFor();
  const previous=await chip.elementHandle();
  await page.evaluate(()=>{const to=new URL(location.href);to.searchParams.set('session','agent:metre:menu-clearance-other');history.pushState({},'',to);window.dispatchEvent(new PopStateEvent('popstate'));});
  await popup.waitFor({state:'detached'});
  assert.equal(await previous.evaluate(e=>document.activeElement===e),false);
  assert.deepEqual(await page.evaluate(()=>window.__chooserAttempts.filter(name=>!['pinkie.engines.sessions','exec.approval.list','exec.approvals.get'].includes(name))),[]);
}

test('820px real Metre engine menus do not cover the draft; short windows scroll only choices', {timeout:120_000},async t=>{
  const ui=installRealControlUi({repoRoot:REPO_ROOT}); t.after(()=>ui.cleanup());
  const server=await startRealUiServer({controlUiDir:ui.controlUiDir,repoRoot:REPO_ROOT,runDir:ui.runDir});t.after(()=>server.close());
  const browser=await launchRealBrowser();t.after(()=>browser.close());
  const {page,context,pageErrors}=await openRealScenePage(browser,server.origin,'metre-board','day',{initScript});
  t.after(()=>context.close());
  await exercise(page);
  assert.deepEqual([...pageErrors],[]);
});

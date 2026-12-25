const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const native = async () => (await import('./helpers/native-laser-fixture.mjs')).withNativeLaser;

async function shippedLaser() {
  const {controlAssets} = await import('../tools/study-desk/control-assets.mjs');
  const {root, entry} = await controlAssets();
  const code = fs.readFileSync(path.join(root, entry), 'utf8');
  // Scope textual negative checks to the actual compiled module, not other
  // unrelated animations or observers in the monolithic UI entry.
  const start = code.indexOf('pinkie-laser-toolbar');
  const end = code.indexOf('__pinkieLaserNative', start);
  assert.ok(start >= 0 && end > start && end-start<20000);
  assert.match(code,/Math\.max\(1300,[\w$]+\.trail\*\.8\)/,'native resting time remains linked to trail duration');
  const boot=code.slice(end,end+2200);
  const interval=boot.match(/`__laolaoLaser`,([\w$]+)=1500,/);
  assert.ok(interval,'native mount cadence remains 1500ms');
  assert.ok(boot.includes('.poll(c,'+interval[1]+')')||new RegExp('\\.poll\\([\\w$]+,'+interval[1]+'\\)').test(boot));
  assert.doesNotMatch(boot,/new MutationObserver/);
  assert.match(code,/function [\w$]+\(([\w$]+),([\w$]+),([\w$]+),([\w$]+),[\w$]+\)\{return [^{}]+?\(\1\.push\(\{x:\2,y:\3,t:\4\}\)/,'actual native trail stores timestamped coordinates');
  assert.match(code,/return [\w$]+<56\?`show`:[\w$]+>220\?`hide`:`keep`/,'native edge docking hysteresis unchanged');
  return code.slice(start, end);
}

test('presentation toolbox is deployed by both installers at the same version', {timeout:60000}, async () => {
  const head = require('./fixtures/shared-ui.cjs').sharedUi({});
  assert.doesNotMatch(head,/laolao-laser-pointer\.js/);
  assert.equal(fs.existsSync(path.join(root,'ui/injections/laolao-laser-pointer.js')),false);
  const {installRealControlUi} = await import('./visual/lib/real-harness.mjs');
  const installed = installRealControlUi();
  try {
    const html = fs.readFileSync(path.join(installed.controlUiDir,'index.html'),'utf8');
    assert.doesNotMatch(html,/laolao-laser-pointer\.js/);
    assert.equal(fs.existsSync(path.join(installed.controlUiDir,'laolao-laser-pointer.js')),false);
    assert.equal([...html.matchAll(/<script[^>]*type="module"[^>]*src="[^"]*assets\/index-[^"]+\.js"/g)].length,1);
  } finally {installed.cleanup();}
});

test('toolbox remains in the global sidebar and is available through more tools', {timeout:60000}, async () => {
  const css = await (await import('./helpers/native-side-layout-css.mjs')).nativeSideLayoutCss();
  assert.doesNotMatch(css, /#pinkie-laser-entry/);
  const shell = read('ui/injections/laolao-classic-shell.js');
  assert.match(shell, /#pinkie-laser-entry/);
  assert.match(shell, /presentation-settings/);
  await (await native())(async page => {
    const launcher=page.locator('.sidebar-shell__footer .sidebar-footer-actions > #pinkie-laser-entry');
    assert.equal(await launcher.count(),1);
    assert.match(await launcher.getAttribute('class'),/sidebar-brand__icon sidebar-footer-icon/);
    for(const mode of ['chat','project','thinking','learning','unrestricted']){
      await page.evaluate(mode=>{document.documentElement.dataset.laolaoMode=mode;window.dispatchEvent(new CustomEvent('laolao:modechange',{detail:{mode}}));},mode);
      await launcher.waitFor({state:'attached'});
      assert.equal(await launcher.count(),1);
    }
  });
});

test('toolbox engine follows the observer diet and pointer contracts', {timeout:60000}, async () => {
  const source = await shippedLaser();
  const css=await (await import('../tools/study-desk/control-assets.mjs')).controlStyles('#pinkie-laser-toolbar');
  assert.match(css,/@media\s*\(prefers-reduced-motion:\s*reduce\)[^{]*\{[^}]*#pinkie-laser-toolbar/);
  assert.doesNotMatch(source,/new MutationObserver/);
  assert.match(source,/quadraticCurveTo/);
  assert.match(source,/groupFade/);
  assert.match(source,/\.removeEventListener\(`pointermove`,[\w$]+\)/);
  assert.match(source,/\.cancelAnimationFrame\(/);
  assert.doesNotMatch(source,/flare|pulse/i);
  await (await native())(async page => {
    // A headless WPE page can render a single frame, then throttle the
    // compositor with no physical display. Feed the actual native RAF and
    // performance clock deterministically rather than skipping its cleanup.
    await page.clock.install({time:new Date('2026-12-20T00:00:00Z')});
    await page.clock.pauseAt(new Date('2026-12-20T00:00:01Z'));
    const data=await page.evaluate(()=>{
      const l=window.__laolaoLaser,btn=document.getElementById('pinkie-laser-entry');
      const offCursor=getComputedStyle(document.getElementById('outside')).cursor;
      btn.click();
      const overlay=document.getElementById('pinkie-laser-canvas'),bar=document.getElementById('pinkie-laser-toolbar');
      const bodyCursor=getComputedStyle(document.getElementById('outside')).cursor;
      const barCursor=getComputedStyle(bar.querySelector('button')).cursor;
      const layer=getComputedStyle(overlay).zIndex;
      const reduced=getComputedStyle(bar).transitionDuration;
      const presses=[btn.getAttribute('aria-pressed')];
      btn.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      const panel=document.getElementById('pinkie-laser-settings');
      const label=[...panel.querySelectorAll('label')].find(e=>e.textContent==='轨迹时长');
      const slider=panel.querySelector('#'+label.htmlFor);
      const bounds=[Number(slider.min),Number(slider.max)];
      slider.value='6000';slider.dispatchEvent(new Event('input',{bubbles:true}));
      slider.dispatchEvent(new Event('change',{bubbles:true}));
      const persisted=JSON.parse(localStorage.getItem('laolao:laser-settings.v2')).trail;
      const panelCursor=getComputedStyle(panel.querySelector('h5')).cursor;
      const rangeCursor=getComputedStyle(slider).cursor;
      const esc=()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      esc(); // close the settings popover first
      for(let i=0;i<5;i++) window.dispatchEvent(new PointerEvent('pointermove',{clientX:600+i*30,clientY:300}));
      const points=l.trailPoints();
      const interval=l.settings.trail;
      return {offCursor,bodyCursor,barCursor,layer,reduced,presses,bounds,persisted,panelCursor,rangeCursor,points,interval};
    });
    assert.notEqual(data.offCursor,'none');
    assert.equal(parseFloat(data.reduced)<0.001,true,'reduced motion prevents visible transition');
    assert.deepEqual({...data,offCursor:undefined,reduced:undefined},{
      offCursor:undefined,bodyCursor:'none',barCursor:'pointer',layer:'10002',reduced:undefined,
      presses:['true'],bounds:[400,6000],persisted:6000,panelCursor:'auto',rangeCursor:'pointer',points:5,interval:6000
    });
    // Native drawing code is actually executed on the canvas: a smoothed
    // timestamped trail calls quadraticCurveTo, fades after resting, and
    // shortens under reduced motion. Do not merely match the old regex.
    const tracked=await page.evaluate(()=>{
      const l=window.__laolaoLaser,ctx=document.getElementById('pinkie-laser-canvas').getContext('2d');
      const old=ctx.quadraticCurveTo;
      window.__laserCurveCalls=0;
      ctx.quadraticCurveTo=function(...args){window.__laserCurveCalls++;return old.apply(this,args)};
      for(let i=0;i<12;i++)window.dispatchEvent(new PointerEvent('pointermove',{clientX:400+i*10,clientY:250}));
      return l.trailPoints();
    });
    assert.ok(tracked>=12);
    await page.clock.runFor(32);
    assert.ok(await page.evaluate(()=>window.__laserCurveCalls>0),'actual Canvas quadratic draw occurred');
    await page.clock.runFor(600);
    assert.equal(await page.evaluate(()=>window.__laolaoLaser.trailPoints()),0,'reduced-motion timestamped trail actually expires');
    await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
    assert.equal(await page.locator('#pinkie-laser-canvas').count(),0);
    assert.equal(await page.locator('#pinkie-laser-entry').getAttribute('aria-pressed'),'false');
    assert.notEqual(await page.locator('#outside').evaluate(e=>getComputedStyle(e).cursor),'none');
    assert.equal(await page.evaluate(()=>window.__laolaoLaser.active()),false);
    await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointermove',{clientX:900,clientY:300})));
    assert.equal(await page.evaluate(()=>window.__laolaoLaser.trailPoints()),0,'off removes pointer tracking');
  });
});

test('five tools with mac-first keyboard and wheel interactions', {timeout:60000}, async () => {
  await (await native())(async page => {
    const actual=await page.evaluate(async()=>{
      const l=window.__laolaoLaser,btn=document.getElementById('pinkie-laser-entry');
      // Deliberately deny any display capture in this isolated fixture.
      Object.defineProperty(navigator,'mediaDevices',{value:{getDisplayMedia:async()=>{throw Error('fixture denied')}},configurable:true});
      l.on();
      const keys=[];
      const key=(key,init={})=>{const e=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...init});window.dispatchEvent(e);return e.defaultPrevented};
      for(let i=1;i<=4;i++){key(String(i));keys.push(l.tool())}
      key('5');
      const requested=l.tool();
      await Promise.resolve();await Promise.resolve();
      const denied=l.tool();
      l.setTool('pen');
      window.dispatchEvent(new PointerEvent('pointerdown',{clientX:600,clientY:300,button:0}));
      window.dispatchEvent(new PointerEvent('pointermove',{clientX:620,clientY:320}));
      window.dispatchEvent(new PointerEvent('pointerup',{clientX:620,clientY:320,button:0}));
      const before=l.strokes();
      const cmdUndo=key('z',{metaKey:true}),undone=l.strokes();
      const cmdRedo=key('z',{metaKey:true,shiftKey:true}),redone=l.strokes();
      const ctrlUndo=key('z',{ctrlKey:true}),ctrlUndone=l.strokes();
      const ctrlRedo=key('z',{ctrlKey:true,shiftKey:true}),ctrlRedone=l.strokes();
      const old=l.settings.penWidth;
      const normal=new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true});
      window.dispatchEvent(normal);const unchanged=l.settings.penWidth;
      const shifted=new WheelEvent('wheel',{deltaY:-100,shiftKey:true,bubbles:true,cancelable:true});
      window.dispatchEvent(shifted);const changed=l.settings.penWidth;
      const bar=document.getElementById('pinkie-laser-toolbar');
      const barStyle=getComputedStyle(bar);
      const buttons=[...bar.querySelectorAll('button[data-tool]')].map(x=>x.dataset.tool);
      const actions=[...bar.querySelectorAll('button[data-act]')].map(x=>x.dataset.act);
      const docked=bar.getBoundingClientRect().right;
      window.dispatchEvent(new PointerEvent('pointermove',{clientX:10,clientY:300}));
      const shown=bar.classList.contains('laolao-laser-toolbar--show');
      const styles=[barStyle.flexDirection,barStyle.position];
      window.dispatchEvent(new PointerEvent('pointermove',{clientX:250,clientY:300}));
      bar.querySelector('[data-act="clear"]').click();
      const cleared=l.strokes();
      return {keys,requested,denied,before,cmdUndo,undone,cmdRedo,redone,ctrlUndo,ctrlUndone,ctrlRedo,ctrlRedone,old,unchanged,changed,normal:normal.defaultPrevented,shifted:shifted.defaultPrevented,buttons,actions,docked,shown,styles,cleared};
    });
    assert.deepEqual(actual.keys,['laser','pen','hl','spot']);
    assert.equal(actual.requested,'mag');assert.equal(actual.denied,'spot');
    assert.deepEqual([actual.before,actual.undone,actual.redone,actual.ctrlUndone,actual.ctrlRedone,actual.cleared],[1,0,1,0,1,0]);
    for(const key of ['cmdUndo','cmdRedo','ctrlUndo','ctrlRedo','shifted','shown']) assert.equal(actual[key],true,key);
    assert.equal(actual.normal,false);assert.equal(actual.old,actual.unchanged);assert.notEqual(actual.old,actual.changed);
    assert.deepEqual(actual.buttons,['laser','pen','hl','spot','mag']);
    assert.deepEqual(actual.actions,['undo','redo','clear','close']);
    assert.equal(actual.docked,8);
    assert.deepEqual(actual.styles,['column','fixed']);
    await page.waitForFunction(()=>!document.getElementById('pinkie-laser-toolbar').classList.contains('laolao-laser-toolbar--show'));
    await page.locator('#pinkie-laser-toolbar [data-act="close"]').dispatchEvent('click');
    assert.equal(await page.locator('#pinkie-laser-canvas,#pinkie-laser-toolbar').count(),0);
  });
});

test('launcher mounts into the sidebar footer ahead of the more button, idempotently', {timeout:60000}, async () => {
  await (await native())(async page => {
    const first=await page.evaluate(()=>{
      const b=document.getElementById('pinkie-laser-entry'),actions=document.querySelector('.sidebar-footer-actions');
      return {parent:b.parentElement===actions,first:actions.children[0]===b,icon:b.className.includes('sidebar-footer-icon'),pressed:b.getAttribute('aria-pressed'),api:['toggle','setTool','undo'].map(x=>typeof window.__laolaoLaser[x])};
    });
    assert.deepEqual(first,{parent:true,first:true,icon:true,pressed:'false',api:['function','function','function']});
    // Observe the actual production managed mount cadence with an isolated
    // footer replacement. A 1.5s poll must not produce multiple owners.
    await page.waitForTimeout(1600);
    assert.equal(await page.locator('#pinkie-laser-entry').count(),1);
    await page.evaluate(()=>{
      const old=document.querySelector('.sidebar-shell__footer');
      const footer=document.createElement('div');footer.className='sidebar-shell__footer';
      old.replaceWith(footer);
    });
    await page.waitForFunction(()=>document.getElementById('pinkie-laser-entry')?.parentElement===document.querySelector('.sidebar-shell__footer'));
    assert.equal(await page.locator('#pinkie-laser-entry').count(),1);
    await page.evaluate(()=>document.querySelector('.sidebar-shell__footer').remove());
    await page.waitForFunction(()=>!document.getElementById('pinkie-laser-entry'));
  });
});

test('native retirement leaves one owner, even upgrading a dirty old toolbox install', {timeout:60000}, async () => {
  const {installRealControlUi}=await import('./visual/lib/real-harness.mjs');
  const {execFileSync}=require('node:child_process');
  const installed=installRealControlUi();
  try{
    const stage=path.join(installed.runDir,'laser-dirty');
    const control=path.join(stage,'dist/control-ui');
    fs.cpSync(installed.controlUiDir,control,{recursive:true});
    fs.copyFileSync(path.join(installed.packageDir,'pinkie-patches.json'),path.join(stage,'pinkie-patches.json'));
    const entry=path.join(control,'index.html');
    fs.writeFileSync(path.join(control,'laolao-laser-pointer.js'),'throw Error("stale former native owner executed")');
    fs.writeFileSync(entry,fs.readFileSync(entry,'utf8').replace('</head>','<script defer src="/laolao-laser-pointer.js?v=old"></script></head>'));
    execFileSync(process.platform==='win32'?'python':'python3',[path.join(root,'tools/ui-parity/bundle.py'),'install','--root',root,'--control-ui',control],{stdio:'pipe'});
    assert.equal(fs.existsSync(path.join(control,'laolao-laser-pointer.js')),false);
    assert.doesNotMatch(fs.readFileSync(entry,'utf8'),/laolao-laser-pointer\.js/);
    await (await native())(async page=>{
      assert.equal(await page.evaluate(()=>window.__pinkieLaserNative),true);
      await page.locator('#pinkie-laser-entry').dispatchEvent('click');
      assert.equal(await page.locator('#pinkie-laser-canvas').count(),1);
      await page.locator('#pinkie-laser-entry').dispatchEvent('click');
      assert.equal(await page.locator('#pinkie-laser-canvas').count(),0);
    });
  }finally{installed.cleanup();}
});

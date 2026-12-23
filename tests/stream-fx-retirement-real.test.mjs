import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {installRealControlUi,launchRealBrowser} from './visual/lib/real-harness.mjs';

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';

test('native streaming cursor moves once per chunk, releases finished and detached bubbles, and preserves the Lit cursor', {timeout:120_000}, async () => {
  const installed = installRealControlUi({repoRoot:repo});
  const assetRoot = path.resolve(installed.controlUiDir,'assets');
  const index = fs.readFileSync(path.join(installed.controlUiDir,'index.html'),'utf8');
  const entry = index.match(/<script\b[^>]*type=["']module["'][^>]*src=["'](\.?\/assets\/index-[^"']+\.js)["']/)?.[1];
  assert.ok(entry,'real compiled control-ui entry');
  const styles = fs.readdirSync(assetRoot).filter(name=>/^index-.*\.css$/.test(name));
  assert.ok(styles.length,'real compiled control-ui stylesheet');
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'">
    ${styles.map(name=>`<link rel="stylesheet" href="/assets/${name}">`).join('')}<link rel="stylesheet" href="/laolao-theme.css">
    <body><div class="chat-thread-inner"><div id="fallback" class="chat-bubble streaming"><span>合成流式文本</span></div>
      <div id="canonical" class="chat-bubble streaming" data-pinkie-streaming="true"><span>原生文本</span><span class="pinkie-stream-cursor" data-cle-cursor aria-hidden="true"></span></div></div>
      <script src="/laolao-dom-watch.js"></script><script type="module" src="${entry}"></script></body>`;
  const server = http.createServer((req,res)=>{
    const u = new URL(req.url,'http://127.0.0.1');
    if(u.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
    if(['/laolao-dom-watch.js','/laolao-theme.css'].includes(u.pathname)){
      res.setHeader('Content-Type',u.pathname.endsWith('.js')?'text/javascript':'text/css');res.end(fs.readFileSync(path.join(repo,'ui/injections',u.pathname.slice(1))));return;
    }
    if(u.pathname.startsWith('/assets/')){
      const file=path.resolve(installed.controlUiDir,u.pathname.slice(1));
      if(file.startsWith(assetRoot+path.sep)&&fs.statSync(file,{throwIfNoEntry:false})?.isFile()){
        res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'application/octet-stream');res.end(fs.readFileSync(file));return;
      }
    }
    res.statusCode=404;res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  let browser,page;
  try{
    browser=await launchRealBrowser(engine);
    page=await browser.newPage({viewport:{width:820,height:640},reducedMotion:'reduce',colorScheme:'light',serviceWorkers:'block'});
    await page.context().routeWebSocket('**/*',socket=>socket.close());
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.addInitScript(()=>{
      localStorage.setItem('pinkie.motion.reduce.v1','1');
      localStorage.setItem('laolao:motion-preference','reduce');
      const Native=window.MutationObserver;
      window.fixtureMO=[];
      window.MutationObserver=class extends Native{
        observe(target,opts){ if(target.id==='fallback'||target.id==='canonical'){this.fixtureRecord={target:target.id,active:true,disconnects:0};window.fixtureMO.push(this.fixtureRecord);}return super.observe(target,opts); }
        disconnect(){if(this.fixtureRecord){this.fixtureRecord.active=false;this.fixtureRecord.disconnects++;}return super.disconnect();}
      };
      const append=Element.prototype.appendChild;
      window.fixtureMoves=0;
      Element.prototype.appendChild=function(node){if(this.id==='fallback'&&node?.classList?.contains('pinkie-stream-cursor'))window.fixtureMoves++;return append.call(this,node);};
    });
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto(origin);
    const fallback=page.locator('#fallback');
    await fallback.locator('.pinkie-stream-cursor').waitFor();
    assert.equal(await page.locator('script[src*="laolao-stream-fx.js"]').count(),0);
    assert.equal(await fallback.getAttribute('data-pinkie-streaming'),'true');
    assert.equal(await fallback.locator('.pinkie-stream-cursor').count(),1);
    assert.equal(await page.locator('#canonical .pinkie-stream-cursor').count(),1);
    assert.equal(await page.locator('#canonical .pinkie-stream-cursor[data-cle-cursor]').count(),1);
    const before=await page.evaluate(()=>{
      const bubble=document.querySelector('#fallback'),cursor=bubble.querySelector('.pinkie-stream-cursor');
      window.fixtureBubble=bubble;window.fixtureCursor=cursor;window.fixtureCanonical=document.querySelector('#canonical [data-cle-cursor]');
      const style=getComputedStyle(cursor),content=getComputedStyle(bubble.firstElementChild);
      return {media:matchMedia('(prefers-reduced-motion: reduce)').matches,moves:window.fixtureMoves,active:window.fixtureMO.filter(x=>x.active).map(x=>x.target),animation:style.animationName,opacity:style.opacity,contentAnimation:content.animationName,contentOpacity:content.opacity};
    });
    assert.deepEqual(before.active,['fallback'],'one observer per fallback; native Lit cursor requires no per-bubble observer');
    assert.equal(before.media,true);
    assert.equal(before.animation,'none');assert.equal(before.opacity,'0.6');
    assert.equal(before.contentAnimation,'none');assert.equal(before.contentOpacity,'1');
    await page.evaluate(()=>{const b=window.fixtureBubble;b.append(document.createTextNode('新'),document.createTextNode('块'));});
    await page.waitForFunction(()=>window.fixtureBubble.lastChild===window.fixtureCursor);
    const moves=await page.evaluate(()=>window.fixtureMoves);
    assert.equal(moves,before.moves+1,'one coalesced append for both new chunks');
    await page.evaluate(()=>new Promise(resolve=>{let n=0;const frame=()=>++n===10?resolve():requestAnimationFrame(frame);requestAnimationFrame(frame);}));
    assert.equal(await page.evaluate(()=>window.fixtureMoves),moves,'idle cursor must not keep generating mutations/animation frame appends');
    await fallback.evaluate(el=>el.classList.remove('streaming'));
    await fallback.locator('.pinkie-stream-cursor').waitFor({state:'detached'});
    assert.equal(await fallback.getAttribute('data-pinkie-streaming'),null);
    assert.deepEqual(await page.evaluate(()=>window.fixtureMO.filter(x=>x.target==='fallback').map(({active,disconnects})=>({active,disconnects}))),[{active:false,disconnects:1}]);
    await fallback.evaluate(el=>el.classList.add('streaming'));
    await fallback.locator('.pinkie-stream-cursor').waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureMO.filter(x=>x.target==='fallback'&&x.active).length),1);
    await fallback.evaluate(el=>el.remove());
    await page.waitForFunction(()=>window.fixtureMO.filter(x=>x.target==='fallback').every(x=>!x.active&&x.disconnects===1));
    assert.equal(await page.evaluate(()=>window.fixtureBubble.querySelector('.pinkie-stream-cursor')===null),true,'removed subtree is not retained with a cursor');
    assert.equal(await page.evaluate(()=>document.querySelector('#canonical [data-cle-cursor]')===window.fixtureCanonical),true,'never replace or move native cursor');
  }finally{try{await page?.close();await browser?.close();}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));installed.cleanup();}}
});

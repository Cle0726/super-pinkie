import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {openUiHint} from '../services/mode-architecture/rich-runtime.mjs';

const hint = openUiHint('对比两个方案','agent:main:test');
const sample = hint.split('\n').find(x => x.startsWith('root = '));

test('OpenUI prompt hints stay in supported sessions', () => {
  assert.ok(sample);
  assert.doesNotMatch(openUiHint('给我一个清单','agent:unrestricted:t'),/Choices|Checklist/);
  for (const key of ['agent:metre:test','agent:roles:test','']) assert.equal(openUiHint('对比',key),'');
  for (const prompt of ['你好','用纯文本对比']) assert.equal(openUiHint(prompt,'agent:main:t'),'');
});

const malformed = ['root = Card("x",[Danger("x")])',sample.slice(0,-1),
  'root = Card("x",[$state])','root = Card("x",[Text(@Run("secret"))])',
  sample+'\nq = Query("a")',sample.repeat(200), 'root = Card("x",['+'['.repeat(2500)+'])'];
const parser = 'vendor/openui/lang-core.js';
const html = '<!doctype html><meta charset="utf-8">'+
  '<style>.chat-text table.pk-oui__table{display:block}</style><openclaw-chat-pane active><div class="chat-thread-inner"><div class="chat-group assistant">'+
  '<div class="chat-bubble streaming"><div class="chat-text"><pre><code class="language-openui"></code></pre></div></div></div>'+
  '<div class="chat-group user"><div class="chat-text"><pre><code class="language-openui">user</code></pre></div></div></div>'+
  '<div class="agent-chat__composer-combobox"><textarea>原草稿</textarea></div></openclaw-chat-pane>';

for (const engine of ['chromium','webkit']) test('OpenUI inert chat cards / '+engine,async t=>{
  const browser=await playwright()[engine].launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:760},serviceWorkers:'block'});
  const pageErrors=[]; page.on('pageerror', error=>pageErrors.push(String(error)));
  await page.context().routeWebSocket('**/*', ws => ws.close());
  const external=[],loaded=[],cardRequests=[],bootArt=new Set();
  const expectedWarmups=['chat','project','thinking','learning','unrestricted'].flatMap(mode=>[
    'laolao-mode-transition-'+mode+'.png','laolao-mode-'+mode+'-hd.png','laolao-wallpaper'+(mode==='chat'?'':'-'+mode)+'.png'
  ]);
  let cardPhase=false;
  page.on('request', req=>{ if (!cardPhase) return; const url=new URL(req.url()); if(url.origin!=='http://localhost:30132' || url.pathname!=='/'+parser) cardRequests.push(req.url()); });
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const name=url.pathname.slice(1);
    if(url.origin==='http://localhost:30132'){
      if(!name)return route.fulfill({contentType:'text/html',body:html});
      if(name===parser){
        loaded.push(name);
        return route.fulfill({contentType:name.endsWith('.css')?'text/css':'text/javascript',
          body:readFileSync(new URL('../ui/injections/'+name,import.meta.url))});
      }
    }
    // The packaged boot may prefetch local Product art/fonts; permit only files
    // from the repository's safe static asset directory. A card-triggered unknown
    // same-origin request remains a security failure, just as in the legacy test.
    const nativeArt = /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(name) && !name.includes('..') && existsSync(new URL('../ui/assets/'+name,import.meta.url));
    if (url.origin==='http://localhost:30132' && nativeArt && !cardPhase) {
      bootArt.add(name);
      return route.fulfill({path:fileURLToPath(new URL('../ui/assets/'+name,import.meta.url))});
    }
    external.push(url.href);
    return route.abort();
  });
  await page.goto('http://localhost:30132/');
  await bootControlUi(page,()=>typeof window.__laolaoRichApi?.scan === 'function');
  // Native mode-switcher preloads local art after a delayed idle callback.
  // Confirm its entire five-mode warmup actually completed before exposing
  // any input; merely seeing an early network-idle window is insufficient.
  for (let i=0;i<200 && !expectedWarmups.every(name=>bootArt.has(name));i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.ok(expectedWarmups.every(name=>bootArt.has(name)), 'native boot warmup must finish before card input');
  await page.waitForLoadState('networkidle');
  cardPhase=true;
  await page.evaluate(src=>{
    document.querySelector('openclaw-chat-pane').state={sessionKey:'agent:main:a'};
    document.querySelector('code').textContent=src;
    window.__laolaoRichApi.scan();
  },sample.replace('简短说明','<img src="bad">仅显示文字'.replaceAll('"','\\"')));
  assert.ok(!loaded.includes('vendor/openui/lang-core.js'));
  await page.evaluate(()=>{
    document.querySelector('.chat-bubble').classList.remove('streaming');
    window.__laolaoRichApi.scan();
  });
  const card=page.locator('.pk-oui');
  await card.waitFor({timeout:8000});
  assert.equal(await card.count(),1);
  assert.deepEqual(await card.evaluate(node=>[...node.querySelectorAll('.pk-oui__text,[data-component]')].map(section=>section.dataset.component||'Text')),['Text','Table','Bars','Choices','Checklist']);
  assert.equal(await page.locator('script[src*="/laolao-rich.js"], script[src*="/laolao-openui.js"], link[href*="/laolao-openui.css"]').count(),0);
  assert.equal(await page.locator('.user .pk-rich, .pk-oui img').count(),0);
  assert.ok(loaded.includes('vendor/openui/lang-core.js'));
  assert.equal(await card.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
  assert.ok(await card.locator('table').isHidden());
  assert.ok(await card.locator('input').first().isHidden());
  await card.getByRole('button',{name:'看表格'}).click();
  assert.ok(await card.locator('table').evaluate(n => n.tHead.clientWidth >= n.clientWidth - 2));
  await card.locator('th').nth(1).press('Enter');
  assert.equal(await card.locator('tbody tr:first-child td:first-child').innerText(),'乙');
  await card.getByRole('button',{name:'看图表'}).click();
  await card.getByRole('button',{name:'看占比'}).click();
  assert.equal(await card.locator('.pk-oui__value').first().innerText(),'60.0%');
  await card.locator('summary').click();
  await card.getByRole('checkbox').first().check();
  assert.equal(await card.locator('progress').evaluate(n=>n.value),1);
  await card.getByRole('button',{name:'甲'}).click();
  await card.getByRole('button',{name:'乙'}).click();
  assert.equal(await page.locator('openclaw-chat-pane .agent-chat__composer-combobox textarea').inputValue(),'原草稿\n倾向：乙');
  await page.evaluate(()=>document.querySelector('openclaw-chat-pane').state.sessionKey='agent:main:b');
  await card.getByRole('button',{name:'甲'}).click();
  assert.equal(await page.locator('openclaw-chat-pane .agent-chat__composer-combobox textarea').inputValue(),'原草稿\n倾向：乙');
  for (const source of [...malformed, 'root = Card("bad",[Bars("x","元",["a"],[])])']) {
    const priorErrors = await page.locator('.pk-rich--openui.is-error').count();
    await page.evaluate(src=>{
      const pre=document.createElement('pre');
      const code=document.createElement('code');
      code.className='language-openui';
      code.textContent=src;
      pre.append(code);
      document.querySelector('.assistant .chat-text').append(pre);
      window.__laolaoRichApi.scan();
    }, source);
    const errors=page.locator('.pk-rich--openui.is-error');
    await errors.nth(priorErrors).waitFor();
    assert.equal(await errors.count(),priorErrors+1);
    assert.ok(await page.locator('.assistant pre').last().isVisible());
    assert.equal(await card.count(),1,'malformed input never becomes an interactive card');
  }
  assert.deepEqual(pageErrors,[]);
  assert.deepEqual(external,[]);
  assert.deepEqual(cardRequests,[],'card may only load the pinned local parser; no image, art, or arbitrary requests');
});

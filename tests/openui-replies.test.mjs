import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {parse} from '../ui/injections/vendor/openui/lang-core.js';
import {readCard} from '../ui/injections/laolao-openui.js';
import {openUiHint} from '../services/mode-architecture/rich-runtime.mjs';

const hint = openUiHint('对比两个方案','agent:main:test');
const sample = hint.split('\n').find(x => x.startsWith('root = '));

test('OpenUI prompt examples and the packaged offline parser agree', () => {
  assert.deepEqual(readCard(sample,parse).body.map(n=>n.typeName),['Text','Table','Bars','Choices','Checklist']);
  assert.doesNotMatch(openUiHint('给我一个清单','agent:unrestricted:t'),/Choices|Checklist/);
  for (const key of ['agent:metre:test','agent:roles:test','']) assert.equal(openUiHint('对比',key),'');
  for (const prompt of ['你好','用纯文本对比']) assert.equal(openUiHint(prompt,'agent:main:t'),'');
  for (const bad of ['root = Card("x",[Danger("x")])',sample.slice(0,-1),
    'root = Card("x",[$state])','root = Card("x",[Text(@Run("secret"))])',
    sample+'\nq = Query("a")',sample.repeat(200), 'root = Card("x",['+'['.repeat(2500)+'])']) {
    assert.throws(()=>readCard(bad,parse));
  }
});

const assets = ['laolao-rich.js','laolao-rich.css','laolao-dom-watch.js','laolao-openui.js',
  'laolao-openui.css','vendor/openui/lang-core.js'];
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/laolao-rich.css">'+
  '<style>.chat-text table.pk-oui__table{display:block}</style><openclaw-chat-pane active><div class="chat-thread-inner"><div class="chat-group assistant">'+
  '<div class="chat-bubble streaming"><div class="chat-text"><pre><code class="language-openui"></code></pre></div></div></div>'+
  '<div class="chat-group user"><div class="chat-text"><pre><code class="language-openui">user</code></pre></div></div></div>'+
  '<div class="agent-chat__composer-combobox"><textarea>原草稿</textarea></div></openclaw-chat-pane>'+
  '<script src="/laolao-dom-watch.js"></script><script src="/laolao-rich.js"></script>';

for (const engine of ['chromium','webkit']) test('OpenUI inert chat cards / '+engine,async t=>{
  const browser=await playwright()[engine].launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:760}});
  const external=[],loaded=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const name=url.pathname.slice(1);
    if(url.origin==='http://localhost:30132'){
      if(!name)return route.fulfill({contentType:'text/html',body:html});
      if(assets.includes(name)){
        loaded.push(name);
        return route.fulfill({contentType:name.endsWith('.css')?'text/css':'text/javascript',
          body:readFileSync(new URL('../ui/injections/'+name,import.meta.url))});
      }
    }
    external.push(url.href);
    return route.abort();
  });
  await page.goto('http://localhost:30132/');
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
  assert.equal(await page.locator('textarea').inputValue(),'原草稿\n倾向：乙');
  await page.evaluate(()=>document.querySelector('openclaw-chat-pane').state.sessionKey='agent:main:b');
  await card.getByRole('button',{name:'甲'}).click();
  assert.equal(await page.locator('textarea').inputValue(),'原草稿\n倾向：乙');
  await page.evaluate(()=>{
    const pre=document.createElement('pre');
    const code=document.createElement('code');
    code.className='language-openui';
    code.textContent='root = Card("bad",[Bars("x","元",["a"],[])])';
    pre.append(code);
    document.querySelector('.assistant .chat-text').append(pre);
    window.__laolaoRichApi.scan();
  });
  await page.locator('.pk-rich--openui.is-error').waitFor();
  assert.ok(await page.locator('.assistant pre').last().isVisible());
  assert.deepEqual(external,[]);
});

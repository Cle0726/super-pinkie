import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {controlStyles,controlAssets} from '../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openNativeCleStage} from './helpers/native-cle-stage-fixture.mjs';

const read = (name) => readFileSync(new URL(`../ui/injections/${name}`, import.meta.url), 'utf8');

test('ordinary assistant prose is never folded into a fake 思路 row', {timeout:60000}, async t => {
  const {root,entry}=await controlAssets();
  const bundled=readFileSync(path.join(root,entry),'utf8');
  // The tool-image owner explicitly excludes old plan rows. This single
  // negative selector is not a native plan-shaping implementation.
  const exclusion='.pinkie-process .cle-run:not(.cle-plan)';
  assert.equal(bundled.split(exclusion).length,2,'only the independent tool-image exclusion may mention old plan rows');
  const stage=bundled.replace(exclusion,'');
  const styles = read('laolao-tool-rows.css');
  const nativeStyles = await controlStyles('.pinkie-process', '.chat-group--timeline-step');
  for (const source of [stage, styles, nativeStyles]) {
    assert.doesNotMatch(source, /shapePlans|openPlans|PLAN_MIN|PLAN_TAIL|cle-plan|data-cle-plan/);
  }
  assert.doesNotMatch(stage, /<b>思路<\/b>/);
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(()=>browser.close());
  const page=await openNativeCleStage(browser,{mode:'project'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const actual=await page.evaluate(()=>{
    const text='首先，整理材料。其次，逐项实施。最后，给出完整解释。这里是助手普通正文，不是模型推理。'.repeat(25);
    const thread=document.createElement('div');thread.className='chat-thread-inner';
    thread.innerHTML='<div class="chat-group user"><p>说明方案</p></div><div class="chat-group assistant"><div class="chat-message"><div class="chat-markdown"><p></p></div></div></div>';
    document.body.append(thread);
    const paragraph=thread.querySelector('.assistant p');paragraph.textContent=text;
    const controller=window.Pinkie.cleStage.controller;
    controller.scan();controller.scan();
    return {same:paragraph===thread.querySelector('.assistant p'),text:paragraph.textContent===text,folds:thread.querySelectorAll('.cle-plan,[data-cle-plan],.cle-run,.pinkie-thinking').length,visible:getComputedStyle(paragraph).display!=='none'};
  });
  assert.deepEqual(actual,{same:true,text:true,folds:0,visible:true});
  assert.deepEqual(errors,[]);
});

test('the real model-thinking presentation remains installed', () => {
  const card = read('laolao-process-card.js');
  const styles = read('laolao-process-card.css');
  assert.match(card, /思考了/);
  assert.match(card, /pinkie:gateway-event/);
  assert.match(card, /payload\.stream === "thinking"/);
  assert.match(card, /const MAX_TEXT = 32000/);
  assert.match(card, /const holdFor =/);
  assert.doesNotMatch(card, /hurryTyping\(/);
  assert.match(styles, /\.pinkie-thinking\.is-live \.pinkie-thinking__body \{\s*max-height: 68px; overflow: hidden;/);
  assert.doesNotMatch(styles, /background-color: #17151b|\u274f|SFMono-Regular|repeating-linear-gradient/);
});

test('a closed card with recorded thinking stays visible', async () => {
  const card = read('laolao-process-card.js');
  const stage = await controlStyles('.cle-status');
  assert.match(card, /dataset\.pinkieHasThinking = "1"/);
  assert.match(stage, /\.pinkie-process:not\(\[data-live="1"\]\)[^{}]*:not\(\[data-pinkie-has-thinking="1"\]\)\s*\{[^{}]*display:\s*none/);
});

test('a summary-only history card gets an injection-owned thinking slot', () => {
  const card = read('laolao-process-card.js');
  const styles = read('laolao-process-card.css');
  assert.match(card, /function ensureFallbackSlot/);
  assert.match(card, /pinkie-thinking-fallback/);
  assert.match(styles, /\.pinkie-thinking-fallback \{ order: 3/);
});

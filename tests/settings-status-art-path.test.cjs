const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const SETTINGS_PAGES = ['http://127.0.0.1:18789/settings/', 'http://127.0.0.1:18789/settings/power', 'http://127.0.0.1:18789/chat'];

function assertServedFromRoot(template, names) {
  for (const name of names) {
    const file = template.replace(/\$\{[^}]+\}/, name);
    assert.ok(fs.statSync(path.join(root, 'ui/assets', path.basename(file))).size > 0, `missing ui/assets/${path.basename(file)}`);
    for (const page of SETTINGS_PAGES) {
      assert.equal(new URL(file, page).pathname, `/${path.basename(file)}`, `${file} resolves wrong under ${page}`);
    }
  }
}

test('power settings art loads from the site root, so /settings/ pages do not 404', async () => {
  const {nativePowerSnapshot}=await import('./helpers/native-power-settings.mjs');
  const {controlStyles}=await import('../tools/study-desk/control-assets.mjs');
  const {images,railIcon}=await nativePowerSnapshot();
  // 有轻量模式开关的面板：页头一个小头像；右栏入口是线条图标时不带图，旧入口还有一张贴图。
  assert.notEqual(railIcon,'none','the rail entry lost its icon');
  // 上一版不带贴纸，只剩入口那一张；再旧的版本还有页头和三个档位。
  const sticker=name=>`/laolao-pinkie-${name}.png`;
  const redesigned=(await controlStyles('.pinkie-power__reset')).includes('.pinkie-power__switch');
  const expected=redesigned ? ['/laolao-mode-chat-sm.png',...(railIcon==='image' ? [sticker('status-done')] : [])]
    : (images.length > 1 ? ['status-done','buddy-chat-happy','buddy-chat-sleepy','buddy-chat-rest','buddy-unrestricted-happy'] : ['status-done']).map(sticker);
  for (const src of expected) {
    assert.ok(images.includes(src),`real dialog did not render ${src}`);
    assertServedFromRoot(src,['']);
  }
  if (redesigned) assert.deepEqual([...images].sort(),[...expected].sort());
  else assert.ok(images.every(src=>src.startsWith('/laolao-pinkie-')));
});

test('the packaged update dialog uses a site-root sticker at each stage, even on /settings/', async t => {
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const {mountNativeUpdateStyle,bootNativeUpdater}=await import('./helpers/update-dialog-native-style.mjs');
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent('<html data-laolao-mode="chat"><head></head><body></body></html>');
  await mountNativeUpdateStyle(page);
  await page.evaluate(()=>history.replaceState(null,'','/settings/'));
  await bootNativeUpdater(page);
  await page.evaluate(()=>{
    window.pywebview={api:{
      check_for_updates:()=>new Promise(resolve=>{window.finishCheck=resolve;}),
      prepare_update:()=>new Promise(resolve=>{window.finishPrepare=resolve;}),
      apply_update:async()=>({started:false}),
    }};
    window.__pinkieUpdateDialog.open();
  });
  async function sticker(stage,name) {
    const node=page.locator('#pinkie-update-v2[data-stage="'+stage+'"] .pinkie-upd__mascot img');
    const src=await node.getAttribute('src');
    assert.equal(src,'/laolao-pinkie-status-'+name+'.png');
    assertServedFromRoot(src,['']);
  }
  await sticker('check','thinking');
  await page.evaluate(()=>window.finishCheck({available:false}));
  await sticker('current','writing');
  await page.evaluate(()=>window.__pinkieUpdateDialog.open({available:true,version:'3.0.0',currentVersion:'2.0.0'}));
  await sticker('available','done');
  await page.getByRole('button',{name:'开始下载'}).click();
  await sticker('download','working');
  await page.evaluate(()=>window.__pinkieUpdateProgress({stage:'verify'}));
  await sticker('verify','thinking');
  await page.evaluate(()=>window.finishPrepare({ready:false}));
  await sticker('error','oops');
  await page.evaluate(()=>window.__pinkieUpdateDialog.showInstalled({version:'3.0.0',summary:'安装完成'}));
  await sticker('installed','done');
});

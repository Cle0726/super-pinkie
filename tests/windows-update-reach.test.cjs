const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let playwright;
try { playwright = require(process.env.PINKIE_PLAYWRIGHT_PATH || 'playwright'); } catch {}
const native = fs.readFileSync(path.join(__dirname, '../app/windows_bridge_scripts.py'), 'utf8');
const script = name => native.split(name + ' = r"""')[1].split('"""')[0];

test('Windows 发现、进度、失败重试与内核就绪交接，恢复检查限频', {skip: !playwright, timeout: 30000}, async t => {
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  const {mountNativeUpdateStyle, bootNativeUpdater} = await import('./helpers/update-dialog-native-style.mjs');
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium', playwright);
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:680,height:360},deviceScaleFactor:2});
  t.after(() => page.close());
  await page.setContent('<html data-laolao-mode="chat"><head></head><body tabindex="-1"></body></html>');
  await mountNativeUpdateStyle(page);
  await page.evaluate(() => {
    window.offer = {available:true, allRoutes:true, version:'2.5.59', currentVersion:'2.5.58'};
    window.attempts = 0;
    window.pywebview = {api:{
      check_for_updates:async () => {
        window.Pinkie.updateStatus({stage:'offer', version:offer.version});
        return offer;
      },
      prepare_update:async () => {
        attempts++;
        Pinkie.updateStatus({stage:'metadata', version:offer.version});
        return new Promise(resolve => {
          window.finish = ready => {
            Pinkie.updateStatus({stage:ready ? 'ready' : 'failed'});
            resolve({...offer, ready});
          };
        });
      },
      apply_update:async () => { window.installed = true; },
    }};
    const schedule = window.setTimeout, interval = window.setInterval;
    window.pendingChecks = [];
    window.setTimeout = (cb, ms, ...args) => {
      if (ms >= 600000 && ms <= 630000) return pendingChecks.push({cb,ms});
      return schedule(cb,ms,...args);
    };
    window.setInterval = (cb, ms, ...args) => {
      if (ms === 30000) { window.heartbeat = cb; return 1; }
      return interval(cb,ms,...args);
    };
  });
  await bootNativeUpdater(page);
  await page.addScriptTag({content:script('NATIVE_READING_SCRIPT') + script('BRIDGE_SCRIPT')});
  const button = page.locator('#pinkie-native-window-controls [data-act=update]');
  const notice = page.locator('#pinkie-update-downloading');
  const card = page.locator('#pinkie-update-transfer');
  const capture = async (name,clip) => {
    const dir = process.env.PINKIE_UPDATE_SCREENSHOTS;
    if (dir) await page.screenshot({path:path.join(dir,name+'.png'),clip,animations:'disabled'});
  };
  await page.evaluate(() => {
    dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('resume'));
    const now = Date.now();
    Date.now = () => now + 631000;
    heartbeat();
  });
  assert.equal(await page.evaluate(() => pendingChecks.length),1);
  await page.evaluate(() => pendingChecks[0].cb());
  await notice.waitFor();
  assert.equal(await notice.innerText(), '发现新版 2.5.59，正在后台下载');
  assert.equal(await button.getAttribute('title'), '新版 2.5.59 正在下载 0%');
  assert.equal(await button.evaluate(b => b.classList.contains('has-update')), true);
  assert.equal(await page.locator('dialog,#pinkie-update-v2').count(),0);
  assert.equal(await page.evaluate(() => document.activeElement.tagName),'BODY');
  await capture('discovery-day',{x:290,y:0,width:390,height:132});
  await notice.click();
  await card.waitFor();
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-pinkie-night','');
    document.documentElement.dataset.themeMode='dark';
    const event = {stage:'download', downloaded:37, total:100};
    Pinkie.updateStatus(event);
    window.__pinkieUpdateProgress(event);
  });
  assert.equal(await button.getAttribute('title'),'新版 2.5.59 正在下载 37%');
  assert.equal(await card.locator('progress').getAttribute('value'),'37');
  await capture('download-night');
  await card.getByText('后台继续').click();
  await page.evaluate(() => finish(false));
  await page.waitForFunction(() => attempts === 2);
  assert.equal(await notice.count(),0);
  await page.evaluate(() => finish(false));
  assert.equal(await button.getAttribute('title'),'下载没完成，点一下重试');
  await button.click();
  await page.waitForFunction(() => attempts === 3);
  assert.equal(await notice.count(),0);
  await button.click();
  await card.waitFor();
  await page.evaluate(() => finish(true));
  await page.getByRole('button',{name:'安装并重启'}).waitFor();
  assert.equal(await page.locator('#pinkie-update-ready,#pinkie-update-transfer,#pinkie-update-downloading').count(),0);
  assert.match(await button.getAttribute('title'),/2\.5\.59 已就绪/);
  assert.equal(await page.evaluate(() => window.installed),undefined);
});

// 兼容插件真走一遍：真内核、真碧琪界面、真从 GitHub 装，只有模型是假的（它只决定调不调工具）。
//   node tools/plugin-market/walk.mjs --work <stack.mjs 的临时目录> --out <截图目录>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)('playwright');
const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map(part => part.trim().split(' ')));
const {port, pid} = JSON.parse(fs.readFileSync(path.join(args.work, 'ready.json'), 'utf8'));
const config = () => JSON.parse(fs.readFileSync(path.join(args.work, 'home/.openclaw/openclaw.json'), 'utf8'));
const alive = () => { process.kill(pid, 0); return true; };
const PLUGIN = 'dsh-secure-audit', CARD = '#laolao-user-settings #pinkie-community-plugins';
fs.mkdirSync(args.out, {recursive: true});

const browser = await chromium.launch();
const page = await browser.newPage({viewport: {width: 1440, height: 900}});
page.setDefaultTimeout(30_000);
let step = 0;
const shot = name => page.screenshot({path: path.join(args.out, `${++step}-${name}.png`)});
const home = `http://127.0.0.1:${port}/`;

async function settings() {
  await page.goto(`${home}chat`);
  await page.locator('#laolao-session-manager').waitFor({state: 'attached'});
  await page.locator('#laolao-splash').waitFor({state: 'hidden'}).catch(() => {});
  await page.waitForFunction(() => typeof window.__pinkieModelSetup?.openSettings === 'function');
  await page.evaluate(() => window.__pinkieModelSetup.openSettings());
  await page.locator(`${CARD} [role=switch]:enabled`).waitFor();
  await page.locator(CARD).evaluate(card => card.scrollIntoView({block: 'center'}));
  return page.locator(`${CARD} [role=switch]`);
}
async function flip(on) {
  const toggle = await settings();
  assert.equal(await toggle.getAttribute('aria-checked'), String(!on));
  await toggle.click();
  await page.waitForFunction(([card, want]) => document.querySelector(`${card} [role=switch]`)?.getAttribute('aria-checked') === want, [CARD, String(on)]);
  assert.equal(config().communityPlugins.enabled, on);
  assert.ok(alive(), '开关把内核重启了');
}
const plugin = () => page.locator('openclaw-community-market article', {hasText: PLUGIN});
async function market() {
  await page.locator(CARD).getByRole('button', {name: '插件市场', exact: true}).click();
  await page.locator('openclaw-community-market').waitFor();
}
async function ask(expected, name) {
  await page.goto(`${home}chat?session=${encodeURIComponent(`agent:main:plugin-${name}`)}`);
  await page.locator('#laolao-splash').waitFor({state: 'hidden'}).catch(() => {});
  const box = page.locator('.agent-chat__input textarea, .agent-chat__composer textarea, textarea').first();
  await box.fill('check with the plugin');
  await box.press('Enter');
  await page.getByText(expected).first().waitFor({timeout: 120_000});
  await shot(name);
}

try {
  assert.notEqual(config().communityPlugins?.enabled, true, '默认应该是关的');
  await settings();
  await shot('settings-off');
  await flip(true);
  await shot('settings-on');
  await market();
  await plugin().getByRole('button', {name: '详情'}).click({timeout: 120_000});
  const confirm = page.getByRole('button', {name: '确认安装'});
  await confirm.waitFor({timeout: 120_000});
  assert.match(await page.locator('.community-market__detail').innerText(), /security_scan_text[\s\S]*权限/);
  await shot('permissions');
  await confirm.click();
  await plugin().getByText('已启用').waitFor({timeout: 120_000});
  await shot('installed');
  await ask(/插件回了：.*(risk|block)/i, 'called');
  await flip(false);
  await ask('手上没有这个插件。', 'off-not-callable');
  await flip(true);
  await market();
  await page.getByRole('button', {name: '已安装', exact: true}).click({timeout: 120_000});
  await plugin().getByRole('button', {name: '卸载', exact: true}).click();
  await plugin().getByRole('button', {name: '确认卸载'}).click();
  await plugin().waitFor({state: 'detached'});
  await shot('removed');
  console.log('兼容插件：打开、看权限、安装、对话里调用、关掉就调不到、卸载，都走通');
} catch (error) {
  await shot('failed');
  throw error;
} finally {
  await browser.close();
}

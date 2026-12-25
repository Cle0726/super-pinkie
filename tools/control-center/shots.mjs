// 逐页截图（日 / 夜 × 宽 / 中 / 窄）。先启动 mock.mjs，再：
//   node tools/control-center/shots.mjs <输出目录> [名字过滤...]
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { open, mock, base, sleep } from './browser.mjs';

const [out = 'shots', ...only] = process.argv.slice(2);
const browser = await open();
const { cdp, evaluate, goto, signIn } = browser;
const problems = [];
browser.on((msg) => {
  if (msg.method === 'Runtime.exceptionThrown') problems.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/api\//.test(msg.params.entry.url || '')) problems.push(`${msg.params.entry.text} ${msg.params.entry.url || ''}`);
});

// 页面里用的小工具
const HELPERS = `window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
window.$ = (s) => document.querySelector(s); window.$$ = (s) => [...document.querySelectorAll(s)];
window.until = async (s) => { for (let i = 0; i < 80; i++) { if ($(s)) return $(s); await wait(100); } throw new Error('等不到 ' + s); };
window.fill = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };`;

const click = (sel) => `(await until(${JSON.stringify(sel)})).click()`;
const rows = '.accounts li .arow';
// [名字, 路由, 打开后要做的动作, 数据模式, 是否已登录, WorkBuddy 是否锁着]
const SCENES = [
  ['login', '', null, 'ok', false],
  ['overview', '#/overview'],
  ['members', '#/members'],
  ['member', '#/members/103'],
  ['codes', '#/codes'],
  ['channels', '#/channels'],
  ['signup-new', '#/signup'],
  ['signup-mail-fail', '#/signup', `await until('.mail'); const [, account, password, , to] = $$('.mail input'); fill(account, 'pinkie@example.com'); fill(password, 'wrong-code'); fill(to, 'me@example.com'); $('.mail').requestSubmit(); await until('.mail .form-error:not(:empty)')`],
  ['signup-ready', '#/signup', null, 'ok', true, false, true],
  ['signup-people', '#/signup', click('.invites tbody tr:last-child'), 'ok', true, false, true],
  ['signup-code', '#/signup', `${click('.page-head .btn.solid')}; (await until('dialog form')).requestSubmit(); await until('dialog.secret')`, 'ok', true, false, true],
  ['platforms', '#/pools'],
  ['platforms-coredown', '#/pools', null, 'coredown'],
  ['platforms-empty', '#/pools', null, 'empty'],
  ['platforms-error', '#/pools', null, 'error'],
  ['platforms-loading', '#/pools', null, 'slow'],
  ['import-preview', '#/pools', `${click('[data-key=import]')}; fill(await until('dialog textarea'), JSON.stringify([{type:'codex',email:'new-account@example.com',access_token:'x'},{claudeAiOauth:{accessToken:'x',refreshToken:'r'},email:'b@example.com'},{email:'c@example.com',access_token:'x',selected_auth_type:'oauth-personal'},{hello:1},{type:'codex',email:'new-account@example.com',access_token:'x'}])); $('dialog form').requestSubmit(); await until('dialog .results.preview li')`],
  ['import-failed', '#/pools', `${click('[data-key=import]')}; const n = Date.now(); fill(await until('dialog textarea'), JSON.stringify([{type:'codex',email:'a' + n + '@example.com',access_token:'x'},{type:'claude',email:'b' + n + '@example.com'},{hello:1}])); $('dialog form').requestSubmit(); await until('dialog .results.preview li'); $$('dialog .actions .btn').at(-1).click(); await wait(1500)`],
  ['export-confirm', '#/pools', click('[data-key=export]')],
  ['plugins-store', '#/pools', `${click('[data-key=plugins]')}; await until('dialog .plugin-item')`],
  ['custom-new', '#/pools', click('[data-key=custom]')],
  ['custom-claude', '#/pools', `${click('[data-key=custom]')}; await wait(300); $$('dialog .methods button')[1].click()`],
  ['claude-view', '#/pools', click('.platforms a.prow[href*=custom-claude]')],
  ['accounts', '#/pools/codex'],
  ['accounts-many', '#/pools/gemini'],
  ['accounts-selected', '#/pools/codex', `await until('${rows}'); [1,2,4].forEach((i) => $$('.accounts li input')[i].click())`],
  ['accounts-failed', '#/pools/codex', `await until('${rows}'); [0,1,2].forEach((i) => $$('.accounts li input')[i].click()); ${click('.bulk [data-key=刷新]')}; await until('dialog .results li')`],
  ['accounts-detail', '#/pools/codex', click(rows)],
  ['accounts-aws', '#/pools/aws'],
  ['free-router', '#/pools/free-router'],
  ['free-router-models', '#/pools/free-router', `${click('.fr-cockpit .segmented [data-id=models]')}; await until('.fr-models tbody tr')`],
  ['accounts-doubao', '#/pools/doubao'],
  ['add-doubao-qr', '#/pools/doubao', `${click('[data-key=add]')}; await until('dialog .qr-login-img')`],
  ['accounts-muse', '#/pools/muse'],
  ['accounts-dot', '#/pools/dot'],
  ['add-dot', '#/pools/dot', `${click('[data-key=add]')}; await until('dialog .back input')`],
  ['accounts-cue', '#/pools/cue'],
  ['add-cue', '#/pools/cue', `${click('[data-key=add]')}; await until('dialog .back input')`],
  ['accounts-hark', '#/pools/hark'],
  ['accounts-flow', '#/pools/flow'],
  ['add-flow', '#/pools/flow', `${click('[data-key=add]')}; await until('dialog .back textarea')`],
  ['accounts-codebuddy', '#/pools/codebuddy'],
  ['accounts-kiro', '#/pools/kiro'],
  ['accounts-cursor', '#/pools/cursor'],
  ['line-cursor', '#/pools/cursor', `${click('[data-key=channel]')}; await wait(900)`],
  ['add-qoder', '#/pools/qoder', `${click('[data-key=add]')}; await until('dialog .back input'); await wait(300)`],
  ['add-kiro', '#/pools/kiro', `${click('[data-key=add]')}; await wait(800)`],
  ['accounts-workbuddy', '#/pools/workbuddy'],
  ['workbuddy-detail', '#/pools/workbuddy', `await until('${rows}'); [...$$('${rows}')].find((r) => r.textContent.includes('失败'))?.click(); await wait(400)`],
  ['workbuddy-selected', '#/pools/workbuddy', `await until('${rows}'); [0,1].forEach((i) => $$('.accounts li input')[i].click())`],
  ['workbuddy-add', '#/pools/workbuddy', `${click('[data-key=add]')}; await until('dialog a.btn'); await wait(300)`],
  ['workbuddy-import', '#/pools/workbuddy', `${click('[data-key=add]')}; await wait(200); ${click('dialog .methods [data-id=import]')}; fill(await until('dialog textarea'), JSON.stringify([{uid:'shot-new',nickname:'13700001234',access_token:'shot-access-token-0001'},{uid:'wb-1',nickname:'13800000000',access_token:'shot-access-token-0002'},{uid:'x',access_token:'shot-access-token-0003',domain:'evil.example.com'}])); $('dialog form').requestSubmit(); await until('dialog .results.preview li')`],
  ['workbuddy-nokey', '#/pools/workbuddy', null, 'ok', true, true],
  ['custom-view', '#/pools', `${click('.platforms a.prow[href*=custom-]:not([href*=claude])')}`],
  ['add-paste-back', '#/pools/codex', `${click('[data-key=add]')}; const a = await until('dialog .back input'); fill(a, 'http://localhost:1455/auth/callback?code=abc&state=wrong'); $('dialog .back').requestSubmit(); await wait(600)`],
  ['add-device', '#/pools/xai', `${click('[data-key=add]')}; await until('dialog .user-code')`],
  ['add-import', '#/pools/codex', `${click('[data-key=add]')}; await wait(200); ${click('dialog [data-id=import]')}`],
  ['channel-new', '#/pools/codex', `${click('[data-key=channel]')}; await until('dialog .checks input[value="gpt-6.3-astra"]')`],
  ['channel-unpriced', '#/pools/codex', `${click('[data-key=channel]')}; (await until('dialog .checks input[value="gpt-6.2-sol-preview"]')).click(); $('dialog .checks input[value="gpt-6-luna"]').click(); $('dialog .checks input[value="pro"]').click(); $('dialog form').requestSubmit(); await until('dialog .warn-line')`],
  ['aliases', '#/pools/codex?tab=aliases', `await until('.map-row')`],
  ['logs', '#/logs'],
  ['services', '#/services'],
  ['params-member', '#/params'],
  ['params-price', '#/params/price'],
  ['params-limit', '#/params/limit'],
  ['params-retry', '#/params/retry'],
  ['params-rotate', '#/params/rotate'],
  ['params-prompt', '#/params/prompt'],
  ['params-pay', '#/params/pay', `${click('[data-key=add-pay]')}; fill($('.pay-method input'), '支付宝')`],
  ['params-codes', '#/params/codes'],
  ['channel-params', '#/channels', `${click('.route-params')}; await until('dialog form'); (await until('dialog .field.top .btn.small')).click()`],
];
const SIZES = { wide: [1440, 900, 1], mid: [1024, 768, 1], narrow: [390, 844, 2] };

await mkdir(out, { recursive: true });
for (const [name, route, action, mode = 'ok', signedIn = true, locked = false, mail = false] of SCENES) {
  if (only.length && !only.includes(name)) continue;
  for (const [size, [width, height, scale]] of Object.entries(SIZES)) {
    for (const theme of ['day', 'night']) {
      await mock(`mode=ok&locked=${locked ? 1 : 0}&mail=${mail ? 1 : 0}`);
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: size === 'narrow' });
      await cdp('Network.clearBrowserCookies');
      if (signedIn) await signIn(); else await goto(base);
      await evaluate(`localStorage.setItem('theme', ${JSON.stringify(theme)})`);
      await mock(`mode=${mode}`);
      await goto(base + route);
      try {
        if (action) { await evaluate(`(async () => { ${HELPERS} ${action} })()`); await sleep(700); }
      } catch (error) { problems.push(`${name} ${size} ${theme}: ${error.message.split('\n')[0]}`); }
      const overflow = await evaluate('document.documentElement.scrollWidth - innerWidth');
      const clipped = await evaluate(`[...document.querySelectorAll('.btn,.chip,.nav,.badge,.state-dot,.segmented button')].filter(e=>e.offsetParent&&e.scrollWidth>e.clientWidth+1).map(e=>e.textContent).slice(0,3).join('|')`);
      if (clipped) problems.push(`${name} ${size} ${theme}: 挤字 ${clipped}`);
      if (overflow > 0) problems.push(`${name} ${size} ${theme}: 横向溢出 ${overflow}px`);
      // 有弹窗就按屏幕截，否则整页
      const full = await evaluate(`document.querySelector('dialog[open]') ? 0 : Math.min(document.documentElement.scrollHeight, 1600)`);
      if (full > height) await cdp('Emulation.setDeviceMetricsOverride', { width, height: full, deviceScaleFactor: scale, mobile: size === 'narrow' });
      await sleep(250);
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(out, `${name}-${size}-${theme}.png`), Buffer.from(data, 'base64'));
    }
  }
  console.log(name);
}
await mock('mode=ok');
console.log(problems.length ? '问题：\n' + [...new Set(problems)].join('\n') : '没有脚本错误和横向溢出');
await browser.close();

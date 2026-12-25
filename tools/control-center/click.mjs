// 把每个按钮点一遍，记下打到后端的每个请求。先启动 mock.mjs（后端是真路由表），再：
//   node tools/control-center/click.mjs
// 有点不到的、意料外的 4xx / 5xx 就以非 0 退出。
import { open, mock, base, sleep } from './browser.mjs';

const browser = await open();
const { evaluate, goto, signIn } = browser;
const calls = [], errors = [], failures = [];
const methods = new Map();
browser.on((msg) => {
  if (msg.method === 'Network.requestWillBeSent') methods.set(msg.params.requestId, msg.params.request.method);
  else if (msg.method === 'Network.responseReceived' && msg.params.response.url.includes('/console/api/')) calls.push({ method: methods.get(msg.params.requestId), path: msg.params.response.url.split('/console/api/')[1], status: msg.params.response.status });
  else if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
});

const HELPERS = `window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
window.$ = (s) => document.querySelector(s); window.$$ = (s) => [...document.querySelectorAll(s)];
window.until = async (s, t = 8000) => { for (let i = 0; i < t / 100; i++) { const n = $(s); if (n && !n.disabled) return n; await wait(100); } throw new Error('等不到 ' + s); };
window.tap = async (s) => { (await until(s)).click(); await wait(350); };
window.byText = async (s, text) => { for (let i = 0; i < 60; i++) { const n = $$(s).find((e) => e.textContent.trim() === text && !e.disabled); if (n) { n.click(); await wait(350); return n; } await wait(100); } throw new Error('找不到按钮 ' + text); };
window.fill = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
window.change = async (el, v) => { el.focus(); fill(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); await wait(600); };
window.gone = async (s) => { for (let i = 0; i < 150; i++) { if (!$(s)) return; await wait(100); } throw new Error('没关掉 ' + s); };
window.submit = async (s) => { (await until(s)).requestSubmit(); await wait(600); };`;

const step = async (name, script) => {
  try { await evaluate(`(async () => { ${HELPERS} ${script} })()`); console.log('✓', name); }
  catch (error) { failures.push(`${name}：${error.message.split('\n')[0]}`); console.log('✗', name); }
  await evaluate(`document.querySelectorAll('dialog[open]').forEach((d) => d.querySelector('[aria-label=关闭]')?.click())`);
  await sleep(200);
};
const page = async (route) => { await goto(base + route); };
const ok = `'dialog.confirm .btn.solid'`;

await mock('mode=ok&locked=0');
await goto(base);
await step('登录', `await until('.login-card'); fill($('input[name=username]'), 'admin'); fill($('input[name=password]'), 'pinkie'); await submit('.login-card'); await until('.stats')`);

await page('#/members');
await step('会员：重置用量', `await tap('.entry .row-actions .btn:not(:disabled)'); await tap(${ok})`);
await step('会员：改档位、启停', `await tap('.entry [role=radio][aria-checked=false]'); await tap('dialog.confirm .btn.solid'); await tap('.entry .switch'); await tap(${ok}); await wait(400); await tap('.entry .switch[aria-checked=false]')`);
await step('会员：新建', `await tap('.page-head .btn.solid'); fill($('dialog input[required]'), 'clicktest'); await submit('dialog form'); await tap('dialog.secret .actions .btn.quiet')`);
await step('会员：详情里续期', `await until('.entry'); $$('.entry').find((e) => /plus|pro|max/.test(e.querySelector('[role=radio][aria-checked=true]')?.dataset.id)).querySelector('.who').click(); await until('.pass-body .pass');await tap('[data-key=month]'); await tap(${ok})`);
await page('#/codes');
await step('兑换码：开、作废', `await tap('.page-head .btn.solid'); await submit('dialog form'); await tap('dialog.secret .actions .btn.quiet'); await tap('.codes tbody .btn'); await tap(${ok})`);
await page('#/logs');
await step('记录：更早、操作、按会员', `await tap('.more'); await tap('.segmented [data-id=admin]'); await tap('.segmented [data-id=request]'); await change(await until('.toolbar select'), '101')`);
await page('#/services');
await step('服务', `await until('.service-list li')`);
await mock('mail=0');
await page('#/signup');
await step('注册：发信失败原样显示、填对保存', `await until('.mail'); const [host, account, password, from, to] = $$('.mail input'); fill(account, 'pinkie@example.com'); fill(password, 'wrong-code'); fill(to, 'me@example.com'); await submit('.mail'); await wait(900); if (!$('.mail .form-error').textContent.includes('授权码')) throw new Error('失败原因没显示'); fill(password, 'good-code'); await submit('.mail'); await wait(900); await until('.mail-row')`);
await step('注册：开、关、改发信设置', `await tap('.open-row .switch'); await tap('.open-row .switch[aria-checked=true]'); await tap('[data-key=mail]'); await until('dialog .mail')`);
await step('注册：邀请码新建、停用、启用、看谁用了', `await tap('.page-head .btn.solid'); await submit('dialog form'); await tap('dialog.secret .actions .btn.quiet'); await tap('.invites tbody .switch'); await tap('.invites tbody .switch[aria-checked=false]'); await tap('.invites tbody tr td.mono'); await until('dialog .plain li, dialog .state')`);
await page('#/channels');
await step('线路：分级、列/行全选、开关、测试、改模型', `await tap('.cell[aria-pressed=false]'); await tap('[data-col=dev]'); await tap(${ok}); await wait(400); await tap('[data-col=dev]'); await wait(400); await tap('.row-all'); await wait(400); await tap('.route .switch'); await tap(${ok}); await wait(400); await tap('.route .switch[aria-checked=false]'); await tap('.route-test .btn'); await wait(1500); await tap('.route-edit'); await submit('dialog form')`);
await step('线路：从平台新建', `await tap('[data-key=new]'); await change($('dialog select'), 'gemini'); await until('dialog .checks input[value="gemini-4-neon"]'); await byText('dialog .btn', '全选'); if (!$('dialog .checks input[value="dev"]').checked) throw new Error('开发者档应默认勾选'); $('dialog .checks input[value="max"]').click(); await submit('dialog form'); await wait(800); if (!$('dialog .warn-line')) throw new Error('没显示未定价')`);

await page('#/pools');
await step('总览：调度方式与扩展插件商店', `await tap('.strategy [data-id=first]'); await tap('.strategy [data-id=turns]'); await tap('[data-key=plugins]'); await until('dialog .plugin-item'); await tap('dialog .plugin-item .btn.solid'); await wait(600)`);
await step('总览：导入预览、返回、导入（有失败）', `await tap('[data-key=import]'); fill(await until('dialog textarea'), JSON.stringify([{type:'codex',email:'click01@example.com',access_token:'x'},{type:'claude',email:'click02@example.com'}])); await submit('dialog form'); await until('dialog .results.preview li'); await byText('dialog .btn', '返回'); await submit('dialog form'); await byText('dialog .btn', '导入 1 个'); await byText('dialog .btn', '知道了')`);
await step('总览：导入已有的，勾覆盖', `await tap('[data-key=import]'); fill(await until('dialog textarea'), JSON.stringify({type:'codex',email:'click01@example.com',access_token:'y'})); await submit('dialog form'); (await until('dialog .overwrite input')).click(); await byText('dialog .btn', '导入 1 个'); await gone('dialog[open]')`);
await step('总览：全部导出（切换导出格式）', `await tap('[data-key=export]'); (await until('dialog input[name=export-format][value=sub2api]')).click(); await tap(${ok}); await wait(900)`);
await step('自定义平台：新建、停用、启用、改、建线路、删', `
  await tap('[data-key=custom]'); const f = () => $$('dialog input:not([type=file]):not([type=checkbox]), dialog textarea');
  fill(f()[0], '点验平台'); fill(f()[1], 'https://up.example.com/v1'); fill(f()[2], 'key-one\\nkey-two'); fill(f()[3], 'qwen4-max\\nqwen4-plus=plus'); await submit('dialog form');
  await until('.settings .switch'); await tap('.settings .switch'); await tap(${ok}); await wait(600); await tap('.settings .switch[aria-checked=false]'); await wait(600);
  await tap('[data-key=edit]'); await submit('dialog form'); await wait(600);
  await tap('[data-key=channel]'); await until('dialog .checks input[value="plus"]'); await byText('dialog .btn', '全选'); $('dialog .checks input[value="pro"]').click(); await submit('dialog form'); await wait(600); await byText('dialog .btn', '知道了');
  await tap('[data-key=edit]'); await byText('dialog .btn', '删除'); await tap(${ok}); await wait(800); await until('.platforms')`);
await step('官方钥匙：加进已有的、停用、启用', `
  await tap('[data-key=custom]'); await tap('dialog .methods [data-id=claude]'); fill($$('dialog textarea')[0], 'key-three'); await submit('dialog form');
  await until('.settings .switch'); if (!/3 把/.test($('.settings').textContent)) throw new Error('钥匙没加进去');
  await tap('.settings .switch'); await tap(${ok}); await wait(600); await tap('.settings .switch[aria-checked=false]'); await wait(600)`);

await page('#/pools/codex');
await step('账号表：批量停用、启用、刷新（有失败）', `await change(await until('[data-key=sort]'), 'state'); await until('.accounts li .arow'); [0,1,2].forEach((i) => $$('.accounts li input')[i].click()); await tap('.bulk [data-key=停用]'); await tap(${ok}); await wait(900); await tap('.bulk [data-key=启用]'); await wait(900); await tap('.bulk [data-key=刷新]'); await until('dialog .results li')`);
await step('导出：整个平台、选中、单个', `await tap('.page-head [data-key=export]'); await tap(${ok}); await wait(900); await until('.accounts li .arow'); $$('.accounts li input')[3].click(); await tap('.bulk [data-key=导出]'); await tap(${ok}); await wait(900); await tap('.bulk [data-key=取消选择]'); await tap('.accounts li .arow[aria-label*="可用"]'); await tap('dialog.drawer [data-key=export]'); await tap(${ok}); await wait(900)`);
await step('账号表：批量分组、标签、删除', `await until('.accounts li .arow'); $$('.accounts li input')[5].click(); $$('.accounts li input')[6].click(); await tap('.bulk [data-key=分组]'); fill($('dialog input'), '点验组'); await submit('dialog form'); await wait(900); await tap('.bulk [data-key=标签]'); fill($('dialog input'), 'a b'); await submit('dialog form'); await wait(900); await tap('.bulk [data-key=删除]'); await tap(${ok}); await wait(900)`);
await step('账号详情：改分组、标签、优先级、备注、代理', `await tap('.accounts li .arow[aria-label*="可用"]'); await change(await until('[data-key=group]'), '主力'); await change(await until('[data-key=tags]'), '试 验'); await change(await until('[data-key=priority]'), '7'); await change(await until('[data-key=note]'), '点验备注'); fill(await until('[data-key=proxy]'), 'socks5://127.0.0.1:1080'); $('[data-key=proxy]').closest('form').requestSubmit(); await wait(900); await tap('[data-key=proxy-clear]'); await wait(900)`);
await step('账号详情：刷新、停用、启用、删除', `await tap('.accounts li .arow[aria-label*="可用"]'); await tap('[data-key=refresh]'); await wait(900); await tap('[data-key=flip]'); await tap(${ok}); await wait(900); await tap('[data-key=flip]'); await wait(900); await tap('[data-key=delete]'); await tap(${ok}); await wait(900)`);
await step('网页登录：贴错地址、贴对地址', `await tap('[data-key=add]'); const link = await until('dialog a.btn'); const state = new URL(link.href).searchParams.get('state'); const a = await until('dialog .back input'); fill(a, 'http://localhost:1455/cb?code=1&state=nope'); await submit('dialog .back'); if (!$('dialog .back .form-error').textContent) throw new Error('贴错没提示'); fill(a, 'http://localhost:1455/cb?code=1&state=' + state); await submit('dialog .back'); await gone('dialog[open]')`);
await step('建线路（有未定价）', `await tap('[data-key=channel]'); (await until('dialog .checks input[value="gpt-6.2-sol-preview"]')).click(); $('dialog .checks input[value="pro"]').click(); await submit('dialog form'); await until('dialog .warn-line')`);
await step('模型映射：加、存、删、存', `await byText('.tabs a', '模型映射'); await until('.map-row'); await byText('.settings .btn', '加一行'); const i = $$('.map-row')[1].querySelectorAll('input'); fill(i[0], 'gpt-6.3-astra'); fill(i[1], 'astra'); await submit('form.settings'); $$('.map-row .icon-btn').forEach((b) => b.click()); await submit('form.settings')`);
await page('#/pools/xai');
await step('设备码登录', `await tap('[data-key=add]'); await until('dialog .user-code'); await wait(10000); await gone('dialog[open]')`);
await page('#/pools/workbuddy');
await step('老号池签到：不用密码、全部签到（有失败）、选中签、单个开关', `await until('.accounts li .arow'); if ($('input[type=password]')) throw new Error('不该问密码'); await tap('[data-key=checkin-all]'); await until('dialog .results li'); $$('dialog .actions .btn')[0].click(); await wait(600); $$('.accounts li input')[0].click(); await tap('.bulk [data-key=签到]'); await wait(900); await tap('.bulk [data-key=关自动签到]'); await wait(900); await tap('.bulk [data-key=开自动签到]'); await wait(900); await tap('.bulk [data-key=取消选择]'); await tap('.accounts li .arow'); await tap('dialog.drawer .switch'); await wait(900); await tap('dialog.drawer .switch'); await wait(900); await tap('dialog.drawer [data-key=checkin]'); await wait(900)`);
await step('老号池：停用、启用、刷新、分组', `await until('.accounts li .arow'); $$('.accounts li input')[0].click(); await tap('.bulk [data-key=停用]'); await tap(${ok}); await wait(900); await tap('.bulk [data-key=启用]'); await wait(900); await tap('.bulk [data-key=刷新]'); await wait(900); await tap('.bulk [data-key=分组]'); fill($('dialog input'), '国内'); await submit('dialog form')`);
await step('WorkBuddy 导入（预览、覆盖）和导出', `await tap('[data-key=add]'); await tap('dialog .methods [data-id=import]'); fill(await until('dialog textarea'), JSON.stringify([{uid:'click-wb-1',nickname:'点验号',access_token:'click-access-token-0001',domain:'copilot.tencent.com'},{uid:'wb-1',access_token:'click-access-token-0002'},{hello:1}])); await submit('dialog form'); await until('dialog .results.preview li'); (await until('dialog .overwrite input')).click(); await byText('dialog .btn', '导入 2 个'); await byText('dialog .btn', '知道了'); await tap('.page-head [data-key=export]'); await tap(${ok}); await wait(900)`);
await step('WorkBuddy 网页登录（不用贴）', `await tap('[data-key=add]'); await tap('dialog .methods [data-id=intl]'); await until('dialog a.btn'); if ($('dialog .back')) throw new Error('不该有贴回地址'); await wait(10000); await gone('dialog[open]')`);
await page('#/pools/aws');
await step('AWS：刷新、分组', `await tap('.accounts li .arow'); await tap('[data-key=refresh]'); await change(await until('[data-key=group]'), '桥')`);
await page('#/pools/free-router');
await step('免费聚合（1+2）：发现、探活、切模型表、填 Key、一键同步线路', `await until('.fr-cockpit'); await tap('[data-key=fr-discover]'); await wait(500); await tap('[data-key=fr-probe]'); await wait(500); await tap('[data-key="key-cerebras"]'); fill(await until('dialog textarea'), 'demo-cerebras-key-99'); await submit('dialog form'); await wait(500); await tap('[data-key=fr-sync]'); await wait(600); await tap('.fr-cockpit .segmented [data-id=models]'); await until('.fr-models tbody tr')`);
await page('#/pools/doubao');
await step('豆包（小豆）：网页登录、扫码与短信验证码界面', `await until('.accounts li .arow'); await tap('[data-key=add]'); await until('dialog a.btn'); await tap('dialog .methods [data-id=qr]'); await until('dialog .qr-login-img'); await tap('dialog .methods [data-id=sms]'); await until('dialog .sms-form input[type=tel]'); await tap('dialog .methods [data-id=web]'); fill(await until('dialog textarea'), 'sessionid=demo-cookie-999'); await submit('dialog .back'); await gone('dialog[open]')`);
await page('#/pools/flow');
await step('Google Flow：账号列表、网页登录/Token/导入 与 导出', `await until('.accounts li .arow'); await tap('[data-key=add]'); await until('dialog a.btn'); await tap('dialog .methods [data-id=token]'); await until('dialog textarea'); await tap('dialog .methods [data-id=import]'); fill(await until('dialog textarea'), JSON.stringify([{email:'click-flow@gmail.com',st:'__Secure-next-auth.session-token-click-01'}])); await submit('dialog form'); await until('dialog .results.preview li'); await byText('dialog .btn', '导入 1 个'); await gone('dialog[open]'); await tap('.page-head [data-key=export]'); await tap(${ok}); await wait(700)`);
await page('#/pools/dot');
await step('ChatGPT · Dot：列表、OAuth 登录与 Token/auth.json 登录', `await until('.accounts li .arow'); await tap('[data-key=add]'); await until('dialog a.btn'); await tap('dialog .methods [data-id=token]'); await until('dialog textarea')`);
await page('#/pools/cue');
await step('Cue · Manus：列表、桌面回调与 Token 登录', `await until('.accounts li .arow'); await tap('[data-key=add]'); await until('dialog a.btn'); await tap('dialog .methods [data-id=token]'); await until('dialog textarea')`);
await page('#/pools/hark');
await step('Hark：列表与详情刷新', `await tap('.accounts li .arow'); await tap('[data-key=refresh]'); await wait(500)`);
await page('#/pools/muse');
await step('Muse · Meta：列表与详情刷新', `await tap('.accounts li .arow'); await tap('[data-key=refresh]'); await wait(500)`);

await page('#/params');
await step('参数：改提醒线', `await change(await until('.setting[data-id="alert.percent"] input'), '70'); await until('.setting[data-id="alert.percent"] .saved')`);
await step('参数：免费档开关', `await tap('.setting[data-id="free.auto"] .switch'); await until('.setting[data-id="free.auto"] .saved'); await tap('.setting[data-id="free.auto"] .switch')`);
await step('参数：周额度和模型', `await until('.tier-card:nth-of-type(3) input'); await change($$('.tier-card input[type=number]')[2], '33'); await wait(900); await byText('.tier-card:nth-of-type(4) .btn', '保存模型'); await until('.stale .btn'); await tap('.stale .btn'); await tap(${ok}); await wait(900)`);
await page('#/params/price');
await step('参数：改价', `await change(await until('.table.prices input'), '3'); await until('.table.prices .saved')`);
await page('#/params/limit');
await step('参数：分档限流', `await tap('.setting[data-id="limit.on"] .switch'); await change($$('.tier-limit input')[2], '30'); await wait(500)`);
await page('#/params/retry');
await step('参数：重试、默认', `await change(await until('.setting[data-id="retry.times"] input'), '4'); await until('.setting[data-id="retry.times"] .saved'); await tap('.setting[data-id="retry.times"] .btn.quiet')`);
await page('#/params/rotate');
await step('参数：轮转', `const el = await until('.setting[data-id="rotate.strategy"] select'); el.value = 'fill-first'; el.dispatchEvent(new Event('change')); await until('.setting[data-id="rotate.strategy"] .saved')`);
await page('#/params/prompt');
await step('参数：预设提示词', `await tap('.params .switch'); fill($('.params textarea'), '回答用简体中文。'); await submit('.params form'); await until('.params .saved')`);
await page('#/params/pay');
await step('参数：收款方式', `await tap('[data-key=add-pay]'); const [name, account] = $$('.pay-method input'); fill(name, '支付宝'); fill(account, '测试账号'); await tap('.params .switch'); await submit('.params form'); await until('.params .saved')`);
await page('#/channels');
await step('线路：启停', `await tap('.route .switch'); await tap(${ok}); await wait(600); await tap('.route .switch'); await wait(600)`);
await step('线路：参数', `await tap('.route-params'); await change(await until('dialog input[aria-label="回复长度上限"]'), '2000'); await submit('dialog form'); await gone('dialog[open]')`);
await mock('mode=coredown');
await page('#/pools');
await step('内核没回应', `await until('.notice'); await until('.platforms')`);
await mock('mode=ok&locked=0');
await page('#/overview');
await step('退出', `await tap('.tools .icon-btn:last-child'); await tap(${ok}); await until('.login-card')`);

// 故意做错的那几下
const expected = (c) => (c.status === 401 && c.path === 'session') || (c.status === 400 && /callback$|signup\/mail$/.test(c.path)) || (c.status === 503 && c.path === 'platforms/settings');
const bad = calls.filter((c) => c.status >= 400 && !expected(c));
const shape = (p) => p.split('?')[0].replace(/\/(\d+|[0-9a-f]{16}|custom-[0-9a-f]+)(?=\/|$)/g, '/:id').replace(/\/login\/[^/]+/, '/login/:login').replace(/^(platforms)\/(?!settings|import|export|custom)[^/]+/, '$1/:platform');
console.log('\n打到的接口：\n' + [...new Set(calls.map((c) => `${c.method} ${shape(c.path)}`))].sort().join('\n'));
console.log(`\n请求 ${calls.length} 个，意外的错误 ${bad.length} 个，脚本异常 ${errors.length} 个，没点成 ${failures.length} 步`);
for (const c of bad) console.log('  ', c.status, c.method, c.path);
for (const e of [...new Set(errors)]) console.log('  ', e);
for (const f of failures) console.log('  ', f);
await browser.close();
process.exit(bad.length || errors.length || failures.length ? 1 : 0);

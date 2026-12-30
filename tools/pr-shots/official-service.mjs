#!/usr/bin/env node
// 「官方服务」登录卡片截图：原生 Core 常用设置样式 / official-service.js + 原生 model setup，网关用桩。
// 约定照 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl。不连网关、不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';
import {bootControlUi, mountControlStyles} from '../../tests/helpers/control-ui-native.mjs';
import {settingsUserStyles} from '../../tests/helpers/settings-user-style.mjs';
import {PLANS} from '../../services/cloud-link/membership.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const read = name => fs.readFileSync(fileURLToPath(new URL(`../../ui/injections/${name}`, import.meta.url)), 'utf8');
const MEMBERSHIP_CSS = read('laolao-membership.css');
const JS = [read('laolao-reset-card.js'), read('laolao-official-service.js')];

const account = {loggedIn: true, username: 'studio01', modelCount: 8, isDefault: true, points: 999, expired: false, message: ''};
const plans = PLANS.map(({id, name, times, models}) => ({id, name, times, models}));
const free = {...account, points: null, membership: {plan: 'free', name: '免费', usedPercent: 37, resetsAt: Date.UTC(2027, 2, 8, 4), expiresAt: null, plans}};
const pro = {...account, points: null, modelCount: 21, membership: {plan: 'pro', name: 'Pro', usedPercent: 0, resetsAt: Date.UTC(2027, 2, 8, 4), expiresAt: Date.UTC(2027, 2, 31, 4), plans}};
const SCENES = {
  free: {status: free},
  plans: {status: free, act: 'plans'},
  redeemed: {status: free, redeem: pro, act: 'redeem'},
  badCode: {status: free, redeemError: '兑换码不对，请检查后再试。', act: 'redeem'},
  nearFull: {status: {...free, membership: {...free.membership, usedPercent: 86}}, composer: true},
  usedUp: {status: {...free, membership: {...free.membership, usedPercent: 100}}},
  login: {status: {loggedIn: false}},
  wrong: {status: {loggedIn: false}, loginError: '账号或密码不对，或者账号已停用。', act: 'login'},
  account: {status: {loggedIn: false}, login: account, act: 'login'},
  empty: {status: {...account, points: 0}},
  phoneOff: {status: account, phone: {available: true, enabled: false, screen: true, state: 'stopped', phones: 0}},
  phoneOn: {status: account, phone: {available: true, enabled: true, screen: true, state: 'online', phones: 1}, full: true},
  expired: {status: {...account, expired: true, points: null, message: '登录已失效，请重新登录。'}},
  signupOpen: {status: {loggedIn: false}, signupOpen: true},
  signupEmail: {status: {loggedIn: false}, signupOpen: true, act: 'signup', stop: 'email'},
  signupCode: {status: {loggedIn: false}, signupOpen: true, act: 'signup', stop: 'code'},
  signupTaken: {status: {loggedIn: false}, signupOpen: true, act: 'signup', stop: 'taken'},
  forgot: {status: {loggedIn: false}, signupOpen: true, act: 'forgot'},
  needInvite: {status: {...account, points: null, message: '这个账号不是用邀请码注册的，联系管理员开通。'}},
};
const stub = scene => `window.__laolaoSidebar = {gwRequest: async (method) => {
  const scene = ${JSON.stringify(scene)};
  if (method === 'pinkie.official.status') return scene.status;
  if (method === 'pinkie.official.signupStatus') return {open: Boolean(scene.signupOpen)};
  if (method === 'pinkie.official.signupCode' || method === 'pinkie.official.passwordCode') return {ok: true, wait: 60};
  if (method === 'pinkie.official.signup') return {error: {code: 'EMAIL_TAKEN', message: '这个邮箱注册过了，直接登录。'}};
  if (method === 'pinkie.official.login') { if (scene.loginError) throw new Error(scene.loginError); return scene.login; }
  if (method === 'pinkie.official.previewCode') return {kind: 'membership'};
  if (method === 'pinkie.official.redeem') { if (scene.redeemError) throw new Error(scene.redeemError); return scene.redeem; }
  if (method === 'pinkie.phone.status' || method === 'pinkie.phone.set') return scene.phone || {available: false};
  if (method === 'pinkie.trust.status') return {full: Boolean(scene.full)};
  if (method === 'pinkie.briefing.status') return {enabled: Boolean(scene.full), morning: '08:30', evening: '21:30'};
  if (method === 'pinkie.modelSetup.presets') return {presets: []};
  if (method === 'pinkie.modelSetup.list') return {needsSetup: false, defaultModel: '', providers: [{id: 'deepseek', label: 'DeepSeek 深度求索', enabled: true, managed: true, modelCount: 2, hasKey: true, keyTail: '••••1234', models: []}]};
  return {};
}};`;
const page = theme => `<!doctype html><html ${theme}><head><meta charset="utf-8"></head><body style="margin:0">
  <section id="laolao-user-settings" class="pinkie-user-settings" style="position:static;min-height:100vh"><div id="host" style="max-width:760px;margin:0 auto;padding:24px 16px"></div></section></body></html>`;
// 只看输入框上方的提醒：放一个占位的输入框。
const chat = theme => `<!doctype html><html ${theme}><head><meta charset="utf-8"></head><body style="margin:0;min-height:100vh;display:flex;flex-direction:column;justify-content:flex-end;background:${theme ? '#1b141a' : '#fcf0f3'}">
  <div style="max-width:720px;width:100%;margin:0 auto;padding:0 16px 24px;box-sizing:border-box"><div class="agent-chat__input" style="height:56px;border-radius:28px;background:${theme ? '#2b2329' : '#fff'}"></div></div></body></html>`;

const engine = process.env.PINKIE_SHOTS_ENGINE || process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const browser = await playwright()[engine].launch({headless: true, ...(process.env.PINKIE_SHOTS_CHANNEL ? {channel: process.env.PINKIE_SHOTS_CHANNEL} : {})});
const lines = [];
try {
  for (const [label, theme] of [['day', 'data-theme-mode="light"'], ['night', 'data-theme-mode="dark" data-pinkie-night']]) {
    for (const [scene, data] of Object.entries(SCENES)) {
      for (const width of ['login', 'account', 'phoneOn', 'free', 'plans', 'signupOpen', 'signupCode', 'forgot'].includes(scene) ? [1100, 420] : [1100]) {
        const p = await browser.newPage({serviceWorkers: 'block', viewport: {width, height: data.act === 'plans' || data.act === 'redeem' ? 900 : data.phone || data.status.membership ? 820 : 560}});
        const pageErrors = [];
        p.on('pageerror', error => pageErrors.push(error.message));
        p.setDefaultTimeout(8000);
        await p.route('**/*', route => route.abort());
        await p.route('http://127.0.0.1:30131/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: data.composer ? chat(theme) : page(theme)}));
        // A single-segment settings fixture keeps native relative asset URLs rooted at /assets/.
        await p.goto('http://127.0.0.1:30131/settings');
        // Keep settings-owner rules before Product membership overrides, then
        // boot the real Core bundle exactly as in the native model setup fixture.
        await p.addStyleTag({content: await settingsUserStyles(p)});
        await p.addStyleTag({content: MEMBERSHIP_CSS});
        if (data.composer) {
          // Notification-only fixture has no model-setup surface; do not boot
          // the unrelated app mode registry. Preserve its original isolated CSS.
          await mountControlStyles(p);
          for (const content of [stub(data), ...JS]) await p.addScriptTag({content});
          await p.waitForSelector('#pinkie-usage-notice');
        } else {
          for (const content of [stub(data), ...JS]) await p.addScriptTag({content});
          await bootControlUi(p, () => typeof window.__pinkieModelSetup?.mount === 'function' && typeof window.Pinkie?.pageTools?.putIcon === 'function');
          await p.evaluate(() => { const host = document.getElementById('host'); window.Pinkie.official.mount(host); window.__pinkieModelSetup.mount(host); });
          await p.waitForSelector('#pinkie-official-service button');
        }
        if (data.act === 'plans' || data.act === 'redeem') {
          await p.getByRole('button', {name: '升级', exact: true}).click();
          await p.waitForSelector('#pinkie-plans');
        }
        if (data.act === 'login') {
          await p.getByLabel('账号').fill('studio01');
          await p.getByLabel('密码').fill('not-a-real-password');
          await p.getByRole('button', {name: '登录', exact: true}).click();
          await p.waitForFunction(() => { const s = document.querySelector('#pinkie-official-service .pinkie-model-setup__status'); return !s.hidden && s.dataset.tone; });
          const left = await p.evaluate(() => document.querySelector('#pinkie-official-service input[type=password]')?.value || '');
          if (left) throw new Error('密码没有清空');
        }
        if (data.act === 'signup') {
          await p.getByRole('button', {name: '注册', exact: true}).click();
          await p.getByLabel('邮箱').fill('lin@example.com');
          await p.getByLabel('邀请码').fill('ABCDE-12345');
          if (data.stop !== 'email') {
            await p.getByRole('button', {name: '发验证码'}).click();
            await p.getByLabel('验证码').waitFor();
          }
          if (data.stop === 'taken') {
            await p.getByLabel('验证码').fill('A1B2C3');
            await p.getByLabel('密码').fill('not-a-real-password');
            await p.getByRole('button', {name: '注册', exact: true}).click();
            await p.getByLabel('账号或邮箱').waitFor();
          }
        }
        if (data.act === 'forgot') {
          await p.getByRole('button', {name: '忘记密码'}).click();
          await p.getByLabel('邮箱').fill('lin@example.com');
          await p.getByRole('button', {name: '发送邮件'}).click();
          await p.getByText('去邮箱里点链接').waitFor();
        }
        if (data.act === 'redeem') {
          await p.getByLabel('兑换码').fill('PINKIE-ABCD-EFGH-JKMN-PQRS');
          await p.getByRole('button', {name: '兑换', exact: true}).click();
          await p.waitForFunction(() => { const s = document.querySelector('#pinkie-plans .pinkie-plans__status'); return s && !s.hidden && s.dataset.tone; });
        }
        if (data.phone) await p.getByRole('switch', {name: '手机连接'}).waitFor();
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(250);
        if (pageErrors.length) throw new Error(`official-service ${scene}/${width}/${label}: ${pageErrors.join('; ')}`);
        const name = `official-service-${scene}-${width}-${label}`;
        const buf = await p.screenshot({path: path.join(out, `${name}.png`)});
        await p.close();
        lines.push({name, file: `${name}.png`, os: process.platform, browser: engine, width, height: 560, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
      }
    }
  }
} finally { await browser.close(); }
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(l => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);

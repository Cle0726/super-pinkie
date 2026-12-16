#!/usr/bin/env node
// #778（K7-2c 连接器「其他服务」加本地命令）PR 截图脚本，约定同 tools/pr-shots/minimal.mjs：
// node tools/pr-shots/778-mcp-custom.mjs --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json。
//
// 真页面（tests/visual/lib/real-harness.mjs）的 settings 场景：进入设置页 → 连接器卡片「其他服务」→ 弹层。
// pinkie.connectors.* 由页面里的 WebSocket 夹具直接答（写法照 tests/fixtures/settings-cron-jobs.mjs），
// 不连网关、不碰用户会话、不装任何东西。
//
// 每格（1440 / 820 宽 × 日 / 夜）拍两张：
//   1. 本地命令填好示例（my-tools / node / server.mjs / API_TOKEN=xxx）
//   2. 名字非法时显示中文报错
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

// 连接器网关方法：list 返回目录和已接入的服务，save 先按网关规则校验名字，名字不合法就抛中文错。
// 这样「名字非法」那张图展示的是真实的报错链路（网关错误 → safeError → 弹层状态行）。
const connectorsInit = () => {
  const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
  const catalog = [
    {id: 'github', name: 'GitHub', description: '查仓库、议题与代码；使用你自己的 GitHub 凭据。'},
    {id: 'notion', name: 'Notion', description: '读写你授权的页面与数据库，网页登录授权。'},
    {id: 'files', name: '本地资料夹', description: '把选定资料夹交给官方文件服务；默认只开放读取。'},
  ];
  const answers = {
    'pinkie.connectors.list': () => ({catalog, servers: []}),
    'pinkie.connectors.save': (params) => {
      if (!NAME.test(String(params?.name || ''))) throw new Error('名称请用 1–64 个字母、数字、短横线或下划线。');
      return {ok: true, message: '已保存。新对话会使用这项连接。'};
    },
    'pinkie.connectors.toggle': () => ({ok: true}),
    'pinkie.connectors.remove': () => ({ok: true}),
  };
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__connectorsFixture) return;
    const orig = Cls.prototype.send;
    Cls.prototype.send = function connectorsFixtureSend(data) {
      let f = null; try { f = JSON.parse(data); } catch {}
      if (f && f.type === 'req' && Object.prototype.hasOwnProperty.call(answers, f.method)) {
        let ok = true, payload, error;
        try { payload = answers[f.method](f.params || {}); }
        catch (e) { ok = false; error = {code: 'INVALID_REQUEST', message: e.message}; }
        Promise.resolve().then(() => this._raw?.({type: 'res', id: f.id, ok, payload, error}));
        return;
      }
      return orig.call(this, data);
    };
    Cls.prototype.__connectorsFixture = true;
  };
  let cur = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, enumerable: false, get: () => cur, set: (v) => { patch(v); cur = v; }});
};

const initScript = new Function(`(${connectorsInit.toString()})();`);

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
const engine = H.resolveRealEngine();
const report = [];
const lines = [];

const rec = (name, file, buf, width, height, extra) => {
  lines.push({name, file, os: process.platform, browser: engine || 'chromium', width, height,
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), ...extra});
};

// 打开设置页 → 连接器卡片 → 点「其他服务」→ 切「本地命令」。
async function openCustomSheet(page) {
  await page.waitForSelector('#laolao-user-settings:not([hidden])', {timeout: 15_000});
  await page.waitForFunction(() => Boolean(document.querySelector('#pinkie-connectors .pk-cap__recipe')), null, {timeout: 15_000});
  await page.evaluate(() => document.querySelector('#pinkie-connectors')?.scrollIntoView({block: 'start'}));
  await page.evaluate(() => {
    const tile = [...document.querySelectorAll('#pinkie-connectors .pk-cap__recipe')].find((b) => b.dataset.id === 'custom');
    tile?.click();
  });
  await page.waitForFunction(() => {
    const sheet = document.querySelector('#pinkie-connectors .pk-cap__sheet');
    return sheet && !sheet.hidden && Boolean(sheet.querySelector('.pk-cap__line'));
  }, {timeout: 10_000});
  // 切到「本地命令」
  await page.evaluate(() => {
    const sheet = document.querySelector('#pinkie-connectors .pk-cap__sheet');
    const local = [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim() === '本地命令');
    local?.click();
  });
  await page.waitForFunction(() => {
    const sheet = document.querySelector('#pinkie-connectors .pk-cap__sheet');
    return [...sheet.querySelectorAll('.pk-cap__line-label span')].some((s) => s.textContent.includes('启动命令'));
  }, {timeout: 5_000});
}

// 按标签文字找输入框（每个输入框外面是 .pk-cap__line > .pk-cap__line-label > span）。
async function fill(page, label, value) {
  await page.evaluate(({label, value}) => {
    const sheet = document.querySelector('#pinkie-connectors .pk-cap__sheet');
    for (const row of sheet.querySelectorAll('.pk-cap__line')) {
      const title = row.querySelector('.pk-cap__line-label span')?.textContent || '';
      if (title.includes(label)) {
        const field = row.querySelector('.pk-cap__input');
        if (field) { field.value = value; field.dispatchEvent(new Event('input', {bubbles: true})); }
        return;
      }
    }
  }, {label, value});
}

async function clickConnect(page) {
  await page.evaluate(() => {
    const sheet = document.querySelector('#pinkie-connectors .pk-cap__sheet');
    [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim() === '接入')?.click();
  });
  await page.waitForTimeout(400);
}

async function readSheet(page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('#pinkie-connectors .pk-cap__sheet');
    const status = sheet?.querySelector('.pk-cap__status');
    return {
      labels: [...(sheet?.querySelectorAll('.pk-cap__line-label span') || [])].map((s) => s.textContent),
      values: [...(sheet?.querySelectorAll('.pk-cap__input') || [])].map((i) => i.value),
      status: status ? status.textContent : null,
      statusState: status?.dataset?.state || null,
      hidden: sheet ? sheet.hidden : null,
    };
  });
}

async function cell(theme, width, kind) {
  const HEIGHT = 900;
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'settings', theme, {initScript});
  try {
    await page.setViewportSize({width, height: HEIGHT});
    await openCustomSheet(page);
    if (kind === 'filled') {
      await fill(page, '名称', 'my-tools');
      await fill(page, '启动命令', 'node');
      await fill(page, '参数', 'server.mjs');
      await fill(page, '环境变量', 'API_TOKEN=xxx');
    } else {
      // 名字非法：名称框填一个带空格和感叹号的名字，前端按网关同一条规则报中文错。
      await fill(page, '名称', 'bad name!');
      await fill(page, '启动命令', 'node');
      await fill(page, '参数', 'server.mjs');
    }
    await page.evaluate(() => document.querySelector('#pinkie-connectors .pk-cap__sheet')?.scrollIntoView({block: 'center'}));
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    if (kind === 'invalid') {
      await clickConnect(page);
      await page.waitForFunction(() => {
        const st = document.querySelector('#pinkie-connectors .pk-cap__status');
        return st && st.dataset.state === 'error' && st.textContent.trim();
      }, {timeout: 10_000});
    }
    const info = await readSheet(page);
    const name = `778-mcp-custom-${kind}-${theme}-${width}`;
    const buf = await page.screenshot({path: path.join(out, `${name}.png`), animations: 'disabled', caret: 'hide'});
    rec(name, `${name}.png`, buf, width, HEIGHT, {theme, width, scene: 'settings', kind, ...info});
    report.push({scene: 'settings', kind, theme, width, ...info, pageErrors});
  } catch (error) {
    report.push({scene: 'settings', kind, theme, width, error: error.message, pageErrors});
  } finally {
    await context.close();
  }
}

try {
  for (const theme of ['day', 'night']) {
    for (const width of [1440, 820]) {
      await cell(theme, width, 'filled');
      await cell(theme, width, 'invalid');
    }
  }
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
}

fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) {
  if (r.error) console.log(`pr-shots: ${r.kind} ${r.theme} ${r.width} 出错：${r.error}`);
  else console.log(`pr-shots: ${r.kind} ${r.theme} ${r.width} 字段=${(r.labels || []).join('|')} 状态=${r.status} (${r.statusState})`);
}
if (lines.length !== 8) throw new Error(`expected 8 shots, got ${lines.length}`);

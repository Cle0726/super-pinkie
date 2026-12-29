// 手机全链路测试的电脑侧：假账号服务 + 真连接服务 + 真内核 + 碧琪插件 + 真屏幕。
//
//   node tools/phone-e2e/stack.mjs --core <内核目录> --work <临时目录> (--cert <pem> --key <pem> [--port 8443] | --plain 8480)
//   --plain：iOS 模拟器和电脑共用回环地址，不用证书。
//
// 就绪后往 <work>/ready.json 写 {}。之后每行标准输入是一条命令，结果写到 <work>/reply.json：
//   status        pinkie.live.status
//   outage <秒>   服务器维护：先断开所有连接、谁都连不上，再有一小段只回 502，然后恢复
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import {createRequire} from 'node:module';
import {execFile, spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {crc32, deflateSync} from 'node:zlib';
import {replyAsModel} from './fake-model.mjs';
import {createLinkServer, createRelay, openStore} from '../../services/cloud-link/server.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map(part => part.trim().split(' ')));
const {WebSocketServer, WebSocket} = createRequire(import.meta.url)('ws');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const work = path.resolve(args.work), core = path.resolve(args.core), entry = path.join(core, 'openclaw.mjs');
const listen = (server, port = 0, host = '127.0.0.1') => new Promise(resolve => server.listen(port, host, () => resolve(server.address().port)));
const freePort = async () => { const probe = net.createServer(), port = await listen(probe); await new Promise(resolve => probe.close(resolve)); return port; };
const PASSWORD = 'e2e-password';

// 假模型：交作品时发确认卡；用电脑时一下一下慢慢点，让手机上来得及看到小窗口。
async function answer({said, called, messages}) {
  // Multimodal input can arrive as separate user messages, with only the
  // image in the last one. Inspect only this turn, never earlier uploads.
  const turn = messages.slice(messages.findLastIndex(m => m.role === 'assistant') + 1)
    .filter(m => m.role === 'user').flatMap(m => [m.content].flat());
  const hasPhoto = turn.some(part => part?.type === 'image_url' || part?.type === 'image' || part?.type === 'input_image');
  const text = turn.map(part => typeof part === 'string' ? part : part?.text || '').join('\n');
  if (said.includes('gesture instant')) return {text: '已直接收到。'};
  if (hasPhoto || /gesture files|notes(?:---[a-f0-9-]+)?\.txt/i.test(text)) return {text: '图文已收到。'};
  if (said.includes('direct hello')) return {text: '直连收到。'};
  if (said.includes('closeup')) return {pieces: ['好的。', '先把要交的东西列出来：论文初稿、实验数据和参考文献。', '再按截止时间排一下，今天先做数据表。', '晚上留半小时核对一遍。'], everyMs: 1100};
  if (said.includes('gesture code')) return {text: '示例如下。\n\n```kotlin\nval deckSample = listOf(1, 2, 3)\nprintln(deckSample)\n```'};
  if (said.includes('gesture short')) return {pieces: ['收到短句。', '继续吧。'], everyMs: 1100};
  if (said.includes('gesture long')) return {text: '长文已收到。'};
  if (said.includes('burst one')) return {pieces: ['第一条收到。', '继续。'], everyMs: 17500};
  if (said.includes('burst two')) return {text: '第二条收到。'};
  if (said.includes('retry desktop')) return {text: '电脑重试成功。'};
  if (said.includes('retry direct')) return {pieces: ['手机重试成功。', '继续吧。'], everyMs: 1200};
  if (said.includes('【每日早报】')) return {text: '早上的三件事。\n1. 带好作业和课本。\n2. 整理实验记录，补上数据表。\n3. 午休时确认社团的报名表。'};
  if (said.includes('submit my work')) return called ? {text: '已经发到你手机上了，等你点头。'} : {tool: 'phone_card', args: {title: '把作品发给组委会', body: '您好，附件是参赛作品，请查收。', details: [{label: '收件人', value: 'contest@example.com'}, {label: '附件', value: '作品.pdf'}], editable: true, action: '发送'}};
  if (said.includes('我的选择：视频')) return {text: '那就先做视频。'};
  if (said.includes('【确认卡】')) return {text: '作品已经发出去了。'};
  if (said.includes('tell me slowly')) return {pieces: ['开头一句。', '今晚把这封信整理成了两段。', '\n\n', '```kt\n', 'val title = "星夜"\n', '```\n\n', '[查看说明](https://example.com/) · ', '最后一句。'], everyMs: 2500};
  // 手机上引号外的「我」换成碧琪、引号里的原样：这一句两样都验到
  if (said.includes('are you back')) return {text: '我到啦。「我回来了」'};
  if (said.includes('pick for me')) return called ? {text: '等你选。'} : {tool: 'ask_user', args: {question: '先做哪个？', options: [{label: '海报'}, {label: '视频'}]}};
  // Keep the isolated desktop task alive through hand-back, even on a slow emulator.
  const recording = fs.existsSync(path.join(work, 'checking-window'));
  // 录屏那一轮由脚本拍完后用 checked-window 结束；次数只防跑飞。90 次约两分钟，接管打字还没做完就用光了。
  if (said.includes('use the computer') && called < (recording ? 300 : 40)) {
    // live-screen.finished clears the work window after 4 s of inactivity.
    // Leave time for the tool and the model round trip between observations.
    await new Promise(resolve => setTimeout(resolve, recording ? 1250 : 2500));
    if (!fs.existsSync(path.join(work, 'checked-window'))) {
      return {tool: 'computer', args: {action: 'get_desktop_state', arguments: {}}};
    }
  }
  return {text: '知道了。'};
}

// 一张假桌面：深色底上一个窗口，里面一个黄按钮和一个输入框。
function fakeDesktop(width, height) {
  const rows = Buffer.alloc(height * (width * 3 + 1));
  const paint = (x, y, w, h, color) => { for (let row = y; row < y + h; row += 1) for (let col = x; col < x + w; col += 1) rows.set(color, row * (width * 3 + 1) + 1 + col * 3); };
  paint(0, 0, width, height, [28, 32, 40]); paint(120, 100, 660, 420, [222, 222, 222]); paint(120, 100, 660, 36, [120, 140, 170]);
  paint(170, 190, 560, 90, [250, 210, 20]); paint(170, 330, 560, 70, [255, 255, 255]);
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

// 账号服务：只实现登录要用到的几个接口。
const accounts = {tokens: [], next: 1};
const relayServer = http.createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks) || '{}') : {}, at = `${req.method} ${req.url.split('?')[0]}`;
  const reply = (data, status = 200, extra = {}) => { res.writeHead(status, {'Content-Type': 'application/json'}); res.end(JSON.stringify({success: status < 300, data, ...extra})); };
  // 注册和找回密码是假的，一封信都不发：验证码固定 a1B2c3，taken@example.com 当成注册过。
  const answerAs = (status, data) => { res.writeHead(status, {'Content-Type': 'application/json'}); res.end(JSON.stringify(data)); };
  const refuse = (status, code, message) => answerAs(status, {error: {code, message}});
  if (at === 'GET /pinkie/v1/signup') return answerAs(200, {open: process.env.FILES_ONLY !== 'true'});
  if (at === 'POST /pinkie/v1/signup/code') return String(body.invite).toUpperCase().includes('PINKIE') ? answerAs(200, {ok: true, wait: 60}) : refuse(400, 'BAD_INVITE', '邀请码不对。');
  if (at === 'POST /pinkie/v1/signup') {
    if (body.code !== 'a1B2c3') return refuse(400, 'BAD_CODE', '验证码不对，请再看一下邮件。');
    return body.email === 'taken@example.com' ? refuse(409, 'EMAIL_TAKEN', '这个邮箱注册过了，直接登录就行。') : answerAs(200, {ok: true, username: 'studio', name: body.name});
  }
  if (at === 'POST /pinkie/v1/password/code') return answerAs(200, {ok: true, wait: 60});
  if (at === 'POST /api/user/login') return ['studio', 'new@example.com'].includes(body.username) && body.password === PASSWORD ? reply({access_token: 'e2e-account-token-0123456789', user: {id: 1, username: 'studio'}}) : reply(null, 200, {success: false});
  if (at === 'POST /api/user/auth/logout') return reply(null);
  if (at === 'GET /v1/models') return reply([{id: 'deepseek-v4.1-flash'}]);
  // 手机会自己换备用模型，只拒一次看不到「没有完成」：有 direct-down 标记时每一次都拒。
  if (at === 'POST /v1/chat/completions' && body.messages?.at(-1)?.content === 'retry direct' && fs.existsSync(path.join(work, 'direct-down'))) {
    return refuse(503, 'UNAVAILABLE', '请重试。');
  }
  if (at === 'POST /v1/chat/completions') return await replyAsModel(body, res, answer);
  // 手机更新的本地替身：有 newer 标记时才有一个新版本，平时和「这个发布里没有安卓包」一样回 404。
  if (at === 'GET /update/latest/download/phone-latest.json') {
    if (!fs.existsSync(path.join(work, 'newer'))) return reply(null, 404);
    return answerAs(200, {schema: 1, version: '2.5.99', notes: ['信笺页换了新样子', '左右横滑换页', '一件事开一个子聊天'],
      android: {versionCode: 2_000_000_000, file: 'super-pinkie-android-2.5.99.apk', size: 48_000_000, sha256: 'a'.repeat(64), certs: ['b'.repeat(64)]}});
  }
  if (at === 'GET /api/usage/token/') return reply({user_quota: {total_available: 5_000_000}});
  // 会员用的订阅接口（管理员身份）：这个账号是 Plus，本周用了 86%，手机上能看到快用完的提示。
  if (req.headers.authorization === 'Bearer e2e-admin-token') {
    const day = 86_400, now = Math.floor(Date.now() / 1000);
    if (at === 'GET /api/subscription/admin/plans') return reply(['free', 'plus', 'pro', 'max'].map((name, i) => ({plan: {id: i + 1, title: `pinkie-${name}`}})));
    if (at === 'GET /api/subscription/admin/users/1/subscriptions' && fs.existsSync(path.join(work, 'member-down'))) return reply(null, 500);
    if (at === 'GET /api/subscription/admin/users/1/subscriptions') return reply([{subscription: {plan_id: 2, status: 'active', end_time: now + 30 * day, next_reset_time: now + 3 * day, amount_total: 100, amount_used: fs.existsSync(path.join(work, 'spent')) ? 100 : 86}}]);
    return reply(null, 404);
  }
  if (req.headers.authorization !== 'Bearer e2e-account-token-0123456789') return reply(null, 401);
  if (at === 'GET /api/user/self') return reply({id: 1, username: 'studio', status: 1});
  if (at === 'GET /api/user/sessions') return reply([{sid: 's', current: true}]);
  if (at === 'POST /api/token/') { accounts.tokens.push({id: accounts.next++, name: body.name, status: 1}); return reply(null); }
  if (at === 'GET /api/token/') return reply({items: accounts.tokens});
  if (/^POST \/api\/token\/\d+\/key$/.test(at)) return reply({key: `sk-e2e-${at.split('/')[3]}`});
  if (/^DELETE \/api\//.test(at)) return reply(null);
  reply(null, 404);
});
const relayPort = await listen(relayServer);
const link = createLinkServer({store: openStore(':memory:'), WebSocketServer, admin: {token: 'e2e-admin-token', userId: 99}, relay: createRelay({base: `http://127.0.0.1:${relayPort}`})});
const linkPort = await listen(link.server);

// 和线上的 nginx 一样分流：/pinkie/ 和带连接凭证的升级请求给连接服务，其余给账号服务。
const toAccount = req => /^\/pinkie\/v1\/(signup|password)(\/|\?|$)/.test(req.url);
const toLink = req => !toAccount(req) && req.url.startsWith('/pinkie/') || req.headers.upgrade && req.headers['x-pinkie-link'];
// 维护时的样子：down 是机器关着，starting 是 nginx 起来了、后面的服务还没起来。
let service = 'up', linkPaused = false;
const links = new Set();
const open = new Set();
const front = make => {
  const server = make((req, res) => {
    if (service !== 'up') { req.resume(); return res.writeHead(502).end(); }
    const up = http.request({host: '127.0.0.1', port: toLink(req) ? linkPort : relayPort, method: req.method, path: req.url, headers: req.headers}, got => { res.writeHead(got.statusCode, got.headers); got.pipe(res); });
    up.on('error', () => res.destroy()); req.pipe(up);
  });
  server.on('connection', socket => { if (service === 'down') return socket.destroy(); open.add(socket); socket.on('close', () => open.delete(socket)); });
  server.on('upgrade', (req, socket, head) => {
    if (service !== 'up' || linkPaused) return socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    links.add(socket); socket.on('close', () => links.delete(socket));
    const up = net.connect(linkPort, '127.0.0.1', () => {
      const lines = []; for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`); up.write(head); up.pipe(socket); socket.pipe(up);
    });
    for (const [a, b] of [[up, socket], [socket, up]]) { a.on('error', () => b.destroy()); a.on('close', () => b.destroy()); }
  });
  return server;
};
const plainPort = await listen(front(handler => http.createServer(handler)), Number(args.plain) || 0);
if (args.cert) await listen(front(handler => https.createServer({cert: fs.readFileSync(args.cert), key: fs.readFileSync(args.key)}, handler)), Number(args.port) || 8443, '0.0.0.0');

// 内核：和正式版一样免令牌、只绑回环。
const home = path.join(work, 'home'), state = path.join(home, '.openclaw'), port = await freePort();
fs.mkdirSync(path.join(work, 'pinkie'), {recursive: true}); fs.mkdirSync(state, {recursive: true});
fs.writeFileSync(path.join(state, 'openclaw.json'), JSON.stringify({gateway: {mode: 'local', bind: 'loopback', port, auth: {mode: 'none'}}}));
const env = {...process.env, HOME: home, OPENCLAW_STATE_DIR: state, OPENCLAW_CONFIG_PATH: path.join(state, 'openclaw.json'), OPENCLAW_GATEWAY_PORT: String(port), OPENCLAW_NO_AUTO_UPDATE: '1',
  PINKIE_STATE_ROOT: path.join(work, 'pinkie'), PINKIE_OPENCLAW_ENTRY: entry, PINKIE_MANAGED_GATEWAY: '1', PINKIE_OFFICIAL_LOCAL: `http://127.0.0.1:${plainPort}`};
// CI 的 Mac 给不了屏幕录制权限，用一个只会交一张假桌面的执行器顶上，手机上才有画面可看。
if (process.platform === 'darwin') {
  const driver = path.join(work, 'fake-driver.mjs');
  fs.writeFileSync(driver, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(JSON.stringify({content: [{type: 'image', data: fakeDesktop(1280, 800)}], structuredContent: {screen_width: 1280, screen_height: 800}}))});\n`, {mode: 0o755});
  env.OPENCLAW_CUA_DRIVER_ENDPOINT = JSON.stringify({binaryPath: driver, socketPath: path.join(work, 'fake-driver.sock')});
}
// Seed only the disposable test desktop, before the gateway opens its store.
if (process.env.WORKS === 'true') {
  const {ArtifactStore} = await import('../../services/mode-architecture/artifacts.mjs');
  const store = new ArtifactStore(path.join(work, 'pinkie', 'artifacts'));
  const save = (title, data) => {
    const file = path.join(work, title);
    fs.writeFileSync(file, data);
    store.recordDelivery({files: [file], sessionKey: 'agent:main:pinkie-phone', runId: 'letter-tour'});
  };
  const report = '物理实验报告（含原始数据、误差分析和附录）终稿.md';
  save('港赛评分表.csv', '项目,分数\n创意,30\n完成度,40\n');
  save(report, '初稿');
  save(report, '第 3 组\n相对误差 1.84%');
  save('招新海报-第二版.png', fs.readFileSync(path.join(repo, 'cle-core/apps/android/app/src/main/res/drawable-nodpi/charm_haze.png')));
}
const installed = spawnSync('python3', [path.join(repo, 'services/mode-architecture/setup.py')], {env, encoding: 'utf8'});
if (installed.status !== 0) throw new Error(`插件没装上：${installed.stderr}`);
const gateway = spawn(process.execPath, [entry, 'gateway', 'run', '--port', String(port), '--bind', 'loopback', '--auth', 'none', '--allow-unconfigured'], {env, stdio: ['ignore', fs.openSync(path.join(work, 'gateway.log'), 'w'), 'inherit']});
gateway.on('exit', code => { console.error(`内核退出：${code}`); process.exit(1); });
const call = (method, params = {}) => new Promise((resolve, reject) => execFile(process.execPath, [entry, 'gateway', 'call', method, '--params', JSON.stringify(params), '--json', '--timeout', '90000'], {env, timeout: 100_000},
  (error, stdout, stderr) => { if (error) return reject(new Error(`${method}: ${stderr || stdout || error.message}`)); try { resolve(JSON.parse(stdout.slice(stdout.indexOf('{')))); } catch { reject(new Error(`${method}: ${stdout}`)); } }));
const until = async (read, label, ms = 240_000) => { let last; for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 1000))) { try { const value = await read(); if (value) return value; } catch (error) { last = error; } } throw new Error(`${label}：${last?.message || '超时'}`); };

await until(() => call('pinkie.phone.status'), '内核没起来');
await call('pinkie.official.login', {username: 'studio', password: PASSWORD});
const phone = await until(async () => { const got = await call('pinkie.phone.status'); return got.state === 'online' && got; }, '电脑没连上连接服务');

// 同一个账号的另一台设备，冒充本机控制台，必须进不来。
const made = await (await fetch(`http://127.0.0.1:${plainPort}/pinkie/v1/devices`, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer e2e-account-token-0123456789'}, body: JSON.stringify({name: 'intruder', platform: 'android'})})).json();
const intruder = await new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${plainPort}/`, {headers: {'X-Pinkie-Link': made.link_token, 'X-Pinkie-Host': phone.deviceId}}), seen = [];
  ws.on('message', data => { seen.push(String(data)); if (seen.length === 1) ws.send(JSON.stringify({type: 'req', id: '1', method: 'connect', params: {minProtocol: 3, maxProtocol: 9, client: {id: 'openclaw-control-ui', version: '1', platform: 'web', mode: 'ui'}, role: 'operator', scopes: ['operator.admin'], auth: {}}})); });
  ws.on('close', code => resolve({code, seen})); ws.on('error', reject);
});
if (intruder.code !== 4005 || intruder.seen.some(text => text.includes('hello-ok'))) throw new Error(`冒充控制台进来了：${JSON.stringify(intruder).slice(0, 400)}`);
console.log('冒充控制台：已拦下');

fs.writeFileSync(path.join(work, 'ready.json'), '{}');
console.log('就绪');

for await (const line of readline.createInterface({input: process.stdin})) {
  let reply;
  try {
    if (line === 'status') reply = await call('pinkie.live.status');
    else if (line === 'link-hold') {
      // Drop the pending write at the test relay, then let the driver cut the connection.
      // Observe only length, never log or persist payloads. Ignore small heartbeat frames.
      linkPaused = true;
      const marker = path.join(work, 'in-flight');
      fs.rmSync(marker, {force: true});
      for (const socket of links) {
        socket.unpipe();
        socket.on('data', chunk => {
          if (chunk.length >= 160) fs.writeFileSync(marker, '');
        });
        socket.resume();
      }
      reply = {ok: links.size > 0};
    }
    else if (line === 'link-down' || line === 'link-up') {
      linkPaused = line === 'link-down';
      if (linkPaused) for (const socket of links) socket.destroy();
      reply = {ok: true};
    }
    else if (/^outage \d+$/.test(line)) {
      const pause = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000));
      service = 'down'; for (const socket of open) socket.destroy();
      await pause(Number(line.split(' ')[1])); service = 'starting'; await pause(10); service = 'up'; reply = {ok: true};
    } else reply = {error: 'unknown'};
  } catch (error) { reply = {error: String(error.message).slice(0, 500)}; }
  fs.writeFileSync(path.join(work, 'reply.tmp'), JSON.stringify(reply)); fs.renameSync(path.join(work, 'reply.tmp'), path.join(work, 'reply.json'));
}

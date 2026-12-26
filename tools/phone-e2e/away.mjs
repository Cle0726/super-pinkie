// 用户不在电脑前的几件事，用真内核、假模型走一遍（Windows）：确认卡来回、盯着通知、干到一半内核被杀掉后接着做。
//
//   node tools/phone-e2e/away.mjs --core <内核目录> --work <临时目录>
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {execFile, spawn, spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {replyAsModel} from './fake-model.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map(part => part.trim().split(' ')));
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const work = path.resolve(args.work), core = path.resolve(args.core), entry = path.join(core, 'openclaw.mjs');
const listen = (server, port = 0) => new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server.address().port)));
const freePort = async () => { const probe = net.createServer(), port = await listen(probe); await new Promise(resolve => probe.close(resolve)); return port; };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// 假模型：按用户最后一句话决定调哪个工具；同时顶替连接服务收提醒。
const turns = [], notes = []; let hang = true;
function answer({said, called, messages}) {
  turns.push({said, called, text: JSON.stringify(messages)});
  if (called) return {text: '好，先到这里。'};
  if (said.includes('交作品')) return {tool: 'phone_card', args: {title: '把作品发给组委会', body: '您好，附件是作品。', editable: true, action: '发送'}};
  if (said.includes('帮我选方向')) return {tool: 'ask_user', args: {question: '先做哪个？', options: [{label: '海报'}, {label: '视频'}]}};
  if (said.includes('盯一下通知')) return {tool: 'watch_changes', args: {action: 'start', source: 'notifications', app: 'QQ', then: '有比赛就告诉我', every_seconds: 10}};
  if (hang && said.includes('做一个很久的活')) return {hang: true};
  if (hang && said.includes('跑一个很久的命令')) return {tool: 'exec', args: {command: process.platform === 'win32' ? 'ping -n 90 127.0.0.1' : 'sleep 90', yieldMs: 80_000}};
  return {text: '知道了。'};
}
const server = http.createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
  if (req.url === '/pinkie/v1/events') { notes.push(body); res.writeHead(200, {'Content-Type': 'application/json'}); return res.end('{"seq":1}'); }
  if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); return res.end('{}'); }
  await replyAsModel(body, res, answer);
});
const modelPort = await listen(server);

const home = path.join(work, 'home'), state = path.join(home, '.openclaw'), local = path.join(work, 'local'), port = await freePort();
const toastFile = path.join(local, 'Microsoft/Windows/Notifications/wpndatabase.db');
for (const dir of [state, path.join(work, 'pinkie'), path.dirname(toastFile)]) fs.mkdirSync(dir, {recursive: true});
const toasts = new DatabaseSync(toastFile);
toasts.exec("CREATE TABLE NotificationHandler (RecordId INTEGER PRIMARY KEY, PrimaryId TEXT); CREATE TABLE Notification ([Order] INTEGER PRIMARY KEY, HandlerId INTEGER, Type TEXT, Payload BLOB); INSERT INTO NotificationHandler VALUES (1,'Tencent.QQ')");
const toast = text => toasts.prepare("INSERT INTO Notification (HandlerId, Type, Payload) VALUES (1,'toast',?)").run(Buffer.from(`<toast><text>${text}</text></toast>`));
toast('以前的消息');
fs.writeFileSync(path.join(state, 'openclaw.json'), JSON.stringify({
  gateway: {mode: 'local', bind: 'loopback', port, auth: {mode: 'none'}},
  models: {providers: {fake: {baseUrl: `http://127.0.0.1:${modelPort}/v1`, apiKey: 'none', api: 'openai-completions', models: [{id: 'm', name: 'm', contextWindow: 200000, maxTokens: 4096}]}}},
  agents: {defaults: {model: {primary: 'fake/m'}}},
}));
fs.writeFileSync(path.join(state, 'pinkie-official.json'), JSON.stringify({username: 'e2e', deviceId: '0'.repeat(16), linkToken: 'L'.repeat(43), phoneLink: true}));
const env = {...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: local, OPENCLAW_STATE_DIR: state, OPENCLAW_CONFIG_PATH: path.join(state, 'openclaw.json'), OPENCLAW_GATEWAY_PORT: String(port), OPENCLAW_NO_AUTO_UPDATE: '1',
  PINKIE_STATE_ROOT: path.join(work, 'pinkie'), PINKIE_OPENCLAW_ENTRY: entry, PINKIE_MANAGED_GATEWAY: '1', PINKIE_OFFICIAL_LOCAL: `http://127.0.0.1:${modelPort}`, PYTHONUTF8: '1'};
const installed = spawnSync('python', [path.join(repo, 'services/mode-architecture/setup.py')], {env, encoding: 'utf8'});
if (installed.status !== 0) throw new Error(`插件没装上：${installed.stderr}`);
const log = fs.openSync(path.join(work, 'gateway.log'), 'w');
let gateway;
const boot = () => { gateway = spawn(process.execPath, [entry, 'gateway', 'run', '--port', String(port), '--bind', 'loopback', '--auth', 'none', '--allow-unconfigured'], {env, stdio: ['ignore', log, log], windowsHide: true}); };
const stop = () => spawnSync(process.platform === 'win32' ? 'taskkill' : 'kill', process.platform === 'win32' ? ['/PID', String(gateway.pid), '/T', '/F'] : ['-9', String(gateway.pid)]);

// 同一个进程里直接调网关，比每次起一个命令行快得多。
Object.assign(process.env, env);
const {callGatewayFromCli} = await import(pathToFileURL(path.join(core, 'dist/plugin-sdk/gateway-runtime.js')).href);
const call = (method, params = {}) => callGatewayFromCli(method, {json: true, timeout: '15000'}, params, {clientName: 'gateway-client', mode: 'backend', deviceIdentity: null, scopes: ['operator.admin']});
const until = async (read, label, ms = 60_000) => { let last; for (const end = Date.now() + ms; Date.now() < end; await wait(300)) { try { const value = await read(); if (value) return value; } catch (error) { last = error; } } throw new Error(`没等到：${label}${last ? `（${last.message}）` : ''}\n模型收到过：${turns.map(turn => turn.said.slice(-160)).join('\n---\n')}`); };
const say = (session, message) => call('chat.send', {sessionKey: session, message, deliver: false, idempotencyKey: `e2e-${session}-${Date.now()}`});
const heard = text => turns.find(turn => turn.said.includes(text));

const began = Date.now(), step = text => console.log(`✓ ${text}（${Math.round((Date.now() - began) / 1000)} 秒）`);
try {
  boot();
  await until(() => call('pinkie.phone.status'), '内核没起来', 90_000); step('内核起来了');
  assertFile('手机连着时电脑不睡眠的记号', path.join(work, 'pinkie/stay-awake.json'));

  await say('agent:main:work', '帮我交作品');
  const card = await until(async () => (await call('pinkie.cards.list')).cards[0], '确认卡');
  await until(() => notes.some(note => note.kind === 'approval'), '手机提醒');
  if (JSON.stringify(notes).includes('组委会')) throw new Error('提醒里带了内容'); step('确认卡发出，提醒不带内容');

  const question = async state => (await call('pinkie.cards.list')).cards.find(item => item.kind === 'ask' && item.state === state);
  await say('agent:main:ask', '帮我选方向');
  await call('pinkie.cards.decide', {id: (await until(() => question('waiting'), '提问发到手机')).id, decision: 'answer', picks: ['视频']});
  await until(() => heard('我的选择：视频'), '手机上选的送回对话'); await wait(1500);
  await say('agent:main:ask', '再帮我选方向'); await until(() => question('waiting'), '第二次提问'); await wait(1500);
  await say('agent:main:ask', '我在电脑上答过了'); await until(async () => !await question('waiting'), '电脑上答了以后手机那张收掉'); step('提问在手机上能选，电脑上答了就收掉');

  await say('agent:main:watch', '盯一下通知');
  await until(() => JSON.parse(fs.readFileSync(path.join(state, 'pinkie-watches.json'), 'utf8')).length, '开始盯着');
  await until(() => turns.filter(turn => turn.called).length >= 2, '两轮都收尾'); await wait(3000);
  const quiet = turns.length; await wait(16_000);
  if (turns.length !== quiet) throw new Error('没有新消息也叫了模型');
  toast('群通知：数学建模比赛 1 月 3 日截止'); await until(() => heard('数学建模比赛'), '新通知叫醒碧琪', 40_000);
  if (heard('以前的消息')) throw new Error('翻了旧通知'); step('没有新通知不叫模型，来了才叫');

  await say('agent:main:long', '做一个很久的活'); await say('agent:main:tool', '跑一个很久的命令');
  await until(() => heard('做一个很久的活') && heard('跑一个很久的命令'), '开始干活'); await wait(3000);
  stop(); hang = false; const before = turns.length; boot();
  await until(() => call('pinkie.phone.status'), '重启后没起来', 90_000);
  const after = text => turns.slice(before).find(turn => turn.said.includes('【接着做】') && turn.said.includes(text));
  await until(() => after('做一个很久的活') && after('跑一个很久的命令'), '重启后接着做', 60_000); step('干到一半内核被杀，重启后自己接着做');

  await call('pinkie.cards.decide', {id: card.id, decision: 'approve', body: '您好，附件是参赛作品，请查收。'});
  await until(() => heard('请查收'), '点头后接着做'); step('重启后点头，改过的内容送回原来的对话');
  toast('又来一条'); await until(() => heard('又来一条'), '重启后还在盯', 40_000); step('重启后还在盯');

  await call('pinkie.trust.set', {full: true});
  await say('agent:main:trusted', '再帮我交作品');
  const done = await until(() => turns.find(turn => turn.called && turn.text.includes('用户开了完全授权')), '完全授权时不发确认卡，直接做');
  if (!done.text.includes('【完全授权】')) throw new Error('没有告诉模型已经完全授权');
  if ((await call('pinkie.cards.list')).cards.some(item => item.state === 'waiting' && item.kind === 'confirm')) throw new Error('完全授权还在要确认'); step('完全授权：不发确认卡，直接做完');

  const today = new Date();
  const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const wd = today.getDay() === 0 ? 7 : today.getDay();
  const savedTable = await call('pinkie.timetable.set', {timetable: {school: '测试大学', semesterStart: ymd, totalWeeks: 16, firstDay: 1, slots: [{number: 1, start: '08:00', end: '09:40'}], courses: [{id: 'c1', name: '高等数学', teacher: '张伟', room: '教三-201', day: wd, from: 1, to: 1, weeks: [1]}]}});
  if (savedTable.courseCount !== 1) throw new Error('课表没有同步落盘');
  const briefStatus = await call('pinkie.briefing.set', {enabled: true, morning: '08:30', evening: '21:00'});
  if (!briefStatus.enabled) throw new Error('早晚报开关没有生效');
  await call('pinkie.briefing.run', {slot: 'morning'});
  await until(() => heard('【每日早报】') && heard('教三-201'), '早报送进对话并带上今天的课');
  await until(() => notes.some(note => note.kind === 'done' && note.title === '早报到了'), '早报提醒发出'); step('课表同步与每日早晚报：开关和课表落盘，早报带上今天教室且提醒不带内容');
  console.log('全部通过');
} finally { stop(); server.closeAllConnections(); server.close(); toasts.close(); }
function assertFile(label, file) { if (process.platform === 'win32' && !fs.existsSync(file)) throw new Error(`没有${label}`); }
process.exit(0);

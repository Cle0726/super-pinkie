import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {hasLiteProfile, isLitePhone} from './phone-memory.mjs';
import {getActiveMetreLock} from './metre-lock.mjs';
import {scanRepo, scanSkillsOnly} from './skill-repo-scan.mjs';
import {convertSkill} from './skill-convert.mjs';
import {detectMcpServers, CONFIG_FILES} from './mcp-detect.mjs';

const exec = promisify(execFile);
const digest = value => createHash('sha256').update(String(value)).digest('hex');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const reply = value => ({content: [{type: 'text', text: JSON.stringify(value)}], details: value});
const SESSION = /^agent:[a-z0-9_-]+:.{1,500}$/i;
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const MAX_APP = 512 * 1024;

export const RICH_RULES = `聊天已支持富回复，按需使用，短答照常说话。要动手做几步的活先调用 plan_update，开始/完成一项时更新同一份清单；完成状态必须有实际结果。
按钮/表单用 ui JSON 代码块，图表用 chart，流程用 mermaid，公式用 $…$，追问用 followups。要做可运行的计算器、小游戏或交互图解时，用 app 代码块输出完整的自包含 HTML（可有内联 CSS/JS）。小应用在隔离框架里运行，没有文件、账号、网络权限；不引用 CDN，不假装能直接保存文件或调用模型。应用名写在 <title> 里。页面自带碧琪的配色和控件样式，会跟着白天/夜间变：直接用原生 button、input、select、table 和 class="card"、"row"、"stack"、"muted"、"big"，主要按钮加 class="primary"；要颜色就用 var(--pk-accent)、var(--pk-pink)、var(--pk-fg)、var(--pk-mute)、var(--pk-line)、var(--pk-panel)，不写死白底黑字、阴影和字体，不设 body 背景。
用户让设定时任务时用现有 cron 工具：先查已有任务避免重复，写明时区和投递目标；不替用户新增未请求的周期任务。深度研究使用 pinkie-deep-research 技能，先读来源、核对关键结论，交付带来源的报告。`;

// 干活打不打计划以前看运气：聊天模式的手册没提清单，这里也只有富回复说明里夹着的半句。
// 单独成段，只给看得到计划卡、又有人设手册的四个对话模式；Metre 的固定开销有上限，靠手册和工具说明。
export const PLAN_RULES = '\n【干活先列计划】要动手做两步以上的活（改文件、做出成品、跑命令、操作电脑、查几处资料再整理），动手前先调 plan_update 列出步骤：2 到 8 步，每步写清做什么、怎样算做完。列完直接开工（当前设置要求先等用户点头时除外）。做完一项、核对过就马上标完成，下一项标进行中；做的过程中和清单对不上（多出要做的事、某步走不通要换办法），或用户追加、改了要求：先用 plan_update 改清单再接着干，新事加成新步骤，走不通的改写成新办法，不用做的删掉，做完的保留。收尾前不能留着做完了却没勾的项。步骤只写进清单，不在回复里再抄一遍。聊天、回答问题、查一下就能答的不列。';
export const planRulesFor = key => (/^agent:(?:main|thinking|project|learning):/.test(String(key)) ? PLAN_RULES + '\n' : '');

export const PLAN_TOOL_DESCRIPTION = '干活用的实时清单，用户在聊天里看得到进度。'
  + '什么时候用：要动手做两步以上的活（改文件、做出成品、跑命令、操作电脑、查几处再整理），或用户一次交代了几件事——动手前先列。'
  + '不用：聊天、回答问题、一步就完的小事。'
  + '怎么写：2 到 8 步，每步一句话，写清做什么、怎样算做完；第一步直接标 in_progress。'
  + '怎么维护：每次传完整清单；同时最多一项 in_progress；做完并核对过立刻标 completed 再开下一项，不攒到最后一起勾；'
  + '用户追加或改要求、冒出新步骤、某步走不通时，先改清单再动手：新步骤加上，走不通的改写，作废的删掉，做完的保留；没做成的不标完成。';

// 工具结果里带一句下一步，模型才不会列完就忘了勾。
export function planNextHint(plan) {
  const open = planOpenItems(plan);
  if (!open.length) return '清单都完成了，核对过就直接交结果。';
  const current = open.find(item => item.status === 'in_progress') || open[0];
  return `还有 ${open.length} 项没完成。做完「${current.text}」并核对过，就马上再调一次 plan_update 勾掉它；实际要做的和清单对不上，也当场改清单。`;
}

// 用户追加一句话时，清单只躺在历史里，模型常常接着干却不改它，卡片就停在旧的那几步。
// 清单没做完的这几轮，把它原样摆到眼前。只看一天以内的，陈年清单不再提。
const PLAN_PENDING_MS = 24 * 3_600_000;

export function planPendingNote(plan, prompt = '', now = Date.now()) {
  const open = planOpenItems(plan);
  // 续跑提醒自己就带着清单。
  if (!open.length || now - Number(plan.updatedAt) > PLAN_PENDING_MS || String(prompt).includes(PLAN_CONTROL_MARK)) return '';
  return `【上一份清单还没做完】\n${planLines(plan)}\n`
    + '这条消息要是追加、改要求或让你接着做：先调 plan_update 改好清单再动手（做完的保持 completed，新要求加成新步骤，不做了的删掉）。'
    + '要是另一件事：两步以上就换成新清单，一两步就能办完的直接办，清单不用动。回复里不用提这段。';
}

// 模式手册有几万字，「结论先行」埋在中间，聊天模式也没写过长度，回复就又长又绕。
// 每轮放在说明的最后，模型最听得进。12-28 用 DS4.1 对比十道日常题：中位 357 字 → 207 字，明说要详细的照样写够。
export const REPLY_SHAPE = `

## 这条怎么回（发出前对一遍，不写出来）
1. 第一句就是答案、结果，或者替对方定的选择。不复述问题，不铺垫，不说「看情况」「没有标准答案」。
2. 只留会影响对方判断或下一步的内容。删掉以后对方什么也没少知道的，就删。拿不准的、有风险的、没查证的必须说，不为了短省掉。
3. 长短跟着问题走：闲聊一两句；普通问题一到四句；要比较、要步骤、问怎么准备的，一句结论加三到五条，每条一句，总共 250 字以内，不分小标题。例：「先看启动项，十有八九是它。Ctrl+Shift+Esc，点「启动应用」，把用不着的关掉，重启再看。」对方说了要详细、要讲透，在学习里讲题讲知识点，或者要一篇成品文字，就写够，不硬压。
4. 只推荐一个，带一句理由。别的选项除非真的接近，不提。
5. 做完事按这个顺序说：结果，没验证或没做成的，对方要做的那一件事。不念过程。
6. 自己的味道放在用词里，最多一句，不单独开一段。说完就停：不再总结一遍，不用「要不要再帮你……」「你是想……」收尾；缺了它就没法往下做的问题才问。
7. 替对方写的话（消息、邮件、稿子、教他怎么开口）是从对方嘴里说出来的，用「我」：写「我晚上睡不着」，不写「碧琪睡不着」。`;

// Only pay for the component examples on turns where an interactive answer helps.
export function openUiHint(prompt, key) {
  const text = String(prompt || '').slice(-2400);
  if (!/^agent:(main|thinking|project|learning|unrestricted):/.test(key) ||
      !/(?:对比|比较|选择|选哪|推荐|方案|清单|步骤|优缺点|预算|选项|图表|交互|统计|排行|投票|行程|计划|openui|compare|checklist|choose|recommend)/i.test(text) ||
      /(?:纯文本|只用文字|只要文字|不要(?:卡片|交互|图表)|只输出(?:代码|JSON)|plain text)/i.test(text)) return '';
  const displayOnly = key.startsWith('agent:unrestricted:');
  return '\n本轮如有实际数据对比、选择或清单，先给一句结论，再优先用一个标记为 openui 的 Markdown 代码块，不重复抄表。只用以下 OpenUI Lang 子集，按需选组件，不要照搬示例数值：\n' +
    'root = Card("比较", [Text("简短说明"), Table("费用", ["方案","月费"], [["甲",12],["乙",8]]), Bars("月费","元",["甲","乙"],[12,8])' +
    (displayOnly ? '' : ', Choices("倾向",["甲","乙"]), Checklist("准备",["选时间","订票"])') +
    '])\n单个 root，内联写组件，字符串用双引号。每卡最多 8 项，表最多 30 行 8 列，条形图为非负数。禁止脚本、外链动作、索取凭证、伪造数据。' +
    (displayOnly ? '只展示结果，不要求操作。' : '可排序、勾选；选项只填入草稿，不是用户确认或实际执行。');
}

function sessionKey(value) {
  const raw = String(value || '').trim();
  const key = raw === 'main' ? 'agent:main:main' : raw;
  if (!SESSION.test(key)) throw new Error('没有找到当前聊天，请打开一段对话后重试。');
  return key;
}

// 整次更新一失败，卡片就停在旧清单上。往中间插步骤时模型常只给一部分编号（撞号），
// 忘了收掉上一项时会同时标两个进行中：这两种就地理顺，不打回去。
export function normalizePlan(params = {}) {
  if (!Array.isArray(params.items) || params.items.length < 1 || params.items.length > 20) throw new Error('计划需要 1–20 项。');
  const ids = new Set();
  let active = 0;
  const items = params.items.map((item, index) => {
    if (!object(item)) throw new Error('计划项目格式无效。');
    const text = String(item.text || '').trim();
    let id = String(item.id || index + 1);
    let status = String(item.status || 'pending');
    if (!text || text.length > 200 || id.length > 80) throw new Error('计划文字为空、过长或项目编号过长。');
    if (!['pending', 'in_progress', 'completed'].includes(status)) throw new Error('计划状态必须是 pending、in_progress 或 completed。');
    for (let next = index + 1; ids.has(id); next++) id = String(next);
    if (status === 'in_progress' && ++active > 1) status = 'pending';
    ids.add(id);
    return {id, text, status};
  });
  return {title: String(params.title || '工作计划').trim().slice(0, 80), items, explanation: String(params.explanation || '').slice(0, 500)};
}

// ── 计划清单是合同：清单上还有没做完的项，这一轮结束后自动接着做 ──
// 之前 plan_update 只是把清单画在界面上：清单没做完，碧琪照样可以收工，只有手动选了长跑档才会续跑。
// 这里只放判断（纯函数 + 每个会话一小份状态），真正发续跑消息的是 index.mjs 里和档位续跑同一条通道。
export const PLAN_CONTINUE_LIMIT = 10;
export const PLAN_CONTROL_MARK = '【计划续跑】';
const PLAN_OPEN = new Set(['pending', 'in_progress']);

export function planOpenItems(plan) {
  return Array.isArray(plan?.items) ? plan.items.filter(item => PLAN_OPEN.has(String(item?.status || ''))) : [];
}

export function planFingerprint(plan) {
  return Array.isArray(plan?.items) ? plan.items.map(item => `${item.id}:${item.status}:${item.text}`).join('\n') : '';
}

// 续跑提醒：列出清单现状，从第一项没做完的接着做。写给模型看，界面不显示（前缀是档位续跑同一个）。
function planLines(plan) {
  const items = Array.isArray(plan?.items) ? plan.items : [];
  const mark = status => status === 'completed' ? '已完成' : status === 'in_progress' ? '进行中' : '没做';
  return items.slice(0, 20).map((item, index) => `${index + 1}. [${mark(item.status)}] ${item.text}`).join('\n');
}

export function planControlText(prefix, plan) {
  const open = planOpenItems(plan);
  const list = planLines(plan);
  return `${prefix} ${PLAN_CONTROL_MARK}这是碧琪 App 发的内部续跑提醒，不是用户的新消息。你自己用 plan_update 列的计划清单上还有 ${open.length} 项没做完：\n${list}\n`
    + `从「${open[0]?.text || ''}」接着做：做完一项、真的验证过，就用 plan_update 标成完成，再做下一项，一直做到清单做完。`
    + '不要重做已经完成的项，不要重复执行已经成功的对外操作（发送、发布、付款、删除）。'
    + '如果其实已经做完并验证过，只是没更新清单：更新清单，然后用一两句话收尾，不重复上一条回复的内容。'
    + '如果剩下的某一项确实做不了，或者只有用户能决定：先把不依赖它的项做完，再明确告诉用户本轮没做完、卡在哪、需要他做什么，不要把它标成完成。'
    + '回复里不要提到这条提醒，不得输出 NO_REPLY。';
}

export class PlanContinuationState {
  constructor(store, clock = Date.now) {
    this.store = store;
    this.clock = clock;
    this.sessions = new Map();
  }

  entry(sessionKey) {
    let entry = this.sessions.get(sessionKey);
    // 网关重启后没有记录：从现在算起，重启前留下的旧清单不会凭空触发续跑。
    if (!entry) { entry = {since: this.clock(), attempts: 0, fingerprint: '', stalls: 0, tools: 0, stopped: false, armed: null}; this.sessions.set(sessionKey, entry); }
    return entry;
  }

  // 用户真的发来一条新消息：之前的续跑一笔勾销，从这条消息重新算。
  userMessage(sessionKey) {
    if (!sessionKey) return;
    this.sessions.set(sessionKey, {since: this.clock(), attempts: 0, fingerprint: '', stalls: 0, tools: 0, stopped: false, armed: null});
    if (this.sessions.size > 500) this.sessions.delete(this.sessions.keys().next().value);
  }

  // 这一轮里真正干了活的工具调用（更新清单、记进度不算）。
  toolCalled(sessionKey, name = '', failed = false) {
    if (!sessionKey || failed || /^(?:plan_update|update_plan|todo_write|todowrite)$/i.test(String(name))) return;
    const entry = this.sessions.get(sessionKey);
    if (entry) entry.tools += 1;
  }

  userStopped(sessionKey) {
    const entry = this.sessions.get(sessionKey);
    if (entry) { entry.stopped = true; entry.armed = null; }
  }

  // 一轮结束时问一次：要不要接着做。facts 由引擎给，全是这一轮的事实。
  consider(sessionKey, facts = {}) {
    const no = reason => { const entry = this.sessions.get(sessionKey); if (entry) { entry.armed = null; entry.tools = 0; } return {continue: false, reason}; };
    // 学习模式停下来等用户作答是常态，不自动接着做；无限制模式不加任何新机制。
    if (!sessionKey || facts.internalSession || !['chat', 'project', 'ideas'].includes(facts.mode)) return no('not-applicable');
    let plan = null;
    try { plan = this.store?.plan(sessionKey); } catch { plan = null; }
    const open = planOpenItems(plan);
    if (!plan || !open.length) return no('done');
    const entry = this.entry(sessionKey);
    if (Number(plan.updatedAt) < entry.since) return no('stale-plan');
    if (entry.stopped || facts.userStopped) { entry.stopped = true; return no('user-stopped'); }
    if (facts.success === false) return no('run-failed');
    if (facts.tierActive) return no('tier-owns-continuation');
    if (facts.waitingOnUser) return no('waiting-on-user');
    if (facts.honestIncomplete) return no('reported-blocked');
    if (facts.backgroundRunning) return no('background-running');
    const fingerprint = planFingerprint(plan);
    if (fingerprint === entry.fingerprint) entry.stalls = entry.tools > 0 ? entry.stalls + 1 : 2;
    else { entry.stalls = 0; entry.fingerprint = fingerprint; }
    if (entry.stalls >= 2) return no('stalled');
    if (entry.attempts >= PLAN_CONTINUE_LIMIT) return no('limit');
    entry.attempts += 1;
    entry.tools = 0;
    entry.armed = {attempt: entry.attempts, missing: open.map(item => item.text), text: planControlText(facts.prefix || '', plan)};
    return {continue: true, attempt: entry.attempts, open: open.length};
  }

  // 给续跑发送器看的状态，形状和档位续跑的 status 一样。
  status(sessionKey) {
    const armed = this.sessions.get(sessionKey)?.armed;
    if (!armed) return {active: false};
    return {active: true, complete: false, pending: 0, parentRunning: false, spawned: armed.attempt, missing: armed.missing, message: armed.text};
  }

  disarm(sessionKey) {
    const entry = this.sessions.get(sessionKey);
    if (entry) entry.armed = null;
  }
}

export class RichStore {
  constructor(root, clock = Date.now) { this.root = root; this.clock = clock; }
  directory(kind) {
    const dir = path.join(this.root, kind);
    fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    return dir;
  }
  write(kind, id, value) {
    const dir = this.directory(kind), file = path.join(dir, id + '.json');
    const temp = file + '.' + randomBytes(6).toString('hex') + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify(value), {mode: 0o600, flag: 'wx'});
      fs.renameSync(temp, file);
    } finally { try { fs.unlinkSync(temp); } catch {} }
  }
  read(kind, id) {
    try { return JSON.parse(fs.readFileSync(path.join(this.root, kind, id + '.json'), 'utf8')); }
    catch { return null; }
  }
  updatePlan(key, params, ctx = {}) {
    sessionKey(key);
    const plan = {...normalizePlan(params), sessionKey: key, runId: String(ctx.runId || ''), toolCallId: String(ctx.toolCallId || ''), updatedAt: this.clock()};
    this.write('plans', digest(key), plan);
    return plan;
  }
  plan(key) { return this.read('plans', digest(sessionKey(key))); }
  app(key, source) {
    sessionKey(key);
    if (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > MAX_APP) throw new Error('小应用内容为空或超过 512KB。');
    const id = digest(key + '\0' + source);
    let record = this.read('apps', id);
    if (!record) {
      record = {id, source, token: randomBytes(32).toString('hex'), createdAt: this.clock()};
      this.write('apps', id, record);
    }
    return {id, token: record.token, url: '/pinkie-app/' + id + '?key=' + record.token};
  }
  authorizedApp(id, token) {
    if (!/^[a-f0-9]{64}$/.test(String(id)) || !/^[a-f0-9]{64}$/.test(String(token))) return null;
    const record = this.read('apps', id);
    if (!record || !/^[a-f0-9]{64}$/.test(record.token) || !timingSafeEqual(Buffer.from(record.token, 'hex'), Buffer.from(token, 'hex'))) return null;
    return record;
  }
}

// This frame has an opaque origin (sandbox=allow-scripts). It can run the
// supplied UI but cannot use the parent's gateway, storage, network or files.
//
// Every app starts on Pinkie's palette: the tokens below follow the chat's
// day/night switch, and plain elements (button, input, table, .card) already
// look like the rest of the chat. All defaults sit in :where() so anything the
// app writes itself wins.
const APP_BASE = `*,*::before,*::after{box-sizing:border-box}
:root{color-scheme:light;--pk-fg:#2a2233;--pk-mute:rgba(42,34,51,.58);--pk-line:rgba(42,34,51,.12);--pk-panel:rgba(255,255,255,.72);--pk-chip:rgba(42,34,51,.045);--pk-accent:#2f7bff;--pk-accent-ink:#1f5fd6;--pk-on-accent:#fff;--pk-on:rgba(47,123,255,.12);--pk-on-line:rgba(47,123,255,.42);--pk-pink:#e94f91;--pk-good:#16956f;--pk-bad:#c2412d;--pk-radius:12px;--pk-font:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB",sans-serif;--pk-mono:ui-monospace,"SF Mono",Menlo,monospace}
:root[data-theme=night]{color-scheme:dark;--pk-fg:#ece3e8;--pk-mute:rgba(236,223,230,.56);--pk-line:rgba(236,223,230,.13);--pk-panel:rgba(255,255,255,.045);--pk-chip:rgba(255,255,255,.06);--pk-accent:#8ec0ff;--pk-accent-ink:#a9d0ff;--pk-on-accent:#0d1a2e;--pk-on:rgba(142,192,255,.14);--pk-on-line:rgba(142,192,255,.45);--pk-pink:#ff8cbf;--pk-good:#6fdcb5;--pk-bad:#ff9a8a}
:where(html){background:transparent;color:var(--pk-fg);font:14px/1.6 var(--pk-font);-webkit-font-smoothing:antialiased}
:where(body){margin:0;padding:14px 16px}
:where(h1,h2,h3,h4){margin:0 0 .5em;line-height:1.3;font-weight:650;letter-spacing:.01em}:where(h1){font-size:20px}:where(h2){font-size:17px}:where(h3,h4){font-size:15px}
:where(p){margin:0 0 .6em}:where(small,.muted){color:var(--pk-mute)}:where(a){color:var(--pk-accent-ink)}
:where(button){font:inherit;font-size:13.5px;line-height:20px;padding:6px 14px;border:0;border-radius:999px;background:var(--pk-chip);color:var(--pk-fg);box-shadow:inset 0 0 0 1px var(--pk-line);cursor:pointer;transition:background .18s,box-shadow .18s,color .18s,transform .12s}
:where(button:hover:not(:disabled)){background:var(--pk-on);box-shadow:inset 0 0 0 1px var(--pk-on-line)}
:where(button:active:not(:disabled)){transform:scale(.97)}:where(button:disabled){opacity:.45;cursor:default}
:where(button.primary,button[type=submit]){background:var(--pk-accent);color:var(--pk-on-accent);box-shadow:none;font-weight:500}
:where(button.primary:hover:not(:disabled),button[type=submit]:hover:not(:disabled)){background:var(--pk-accent);filter:brightness(1.06)}
:where(button.is-on,button[aria-pressed=true]){background:var(--pk-on);color:var(--pk-accent-ink);box-shadow:inset 0 0 0 1px var(--pk-on-line)}
:where(input:not([type=range]):not([type=checkbox]):not([type=radio]),select,textarea){font:inherit;color:inherit;background:var(--pk-panel);border:0;border-radius:10px;padding:7px 10px;box-shadow:inset 0 0 0 1px var(--pk-line);min-width:0}
:where(input,select,textarea,button):focus-visible{outline:2px solid var(--pk-accent);outline-offset:2px}
:where(input[type=range],input[type=checkbox],input[type=radio],progress,meter){accent-color:var(--pk-accent)}
:where(label){color:var(--pk-mute);font-size:13px}
:where(input[type=range]){-webkit-appearance:none;appearance:none;height:4px;margin:10px 0;border-radius:4px;background:var(--pk-line);cursor:pointer}
:where(input[type=range])::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:var(--pk-accent);box-shadow:0 0 0 4px var(--pk-on);transition:box-shadow .18s}
:where(input[type=range]):hover::-webkit-slider-thumb{box-shadow:0 0 0 6px var(--pk-on)}
:where(progress){-webkit-appearance:none;appearance:none;height:6px;border:0;border-radius:6px;background:var(--pk-line);overflow:hidden}
:where(progress)::-webkit-progress-bar{background:var(--pk-line)}:where(progress)::-webkit-progress-value{background:var(--pk-accent);border-radius:6px}
:where(table){border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}:where(th,td){padding:7px 10px;border-bottom:1px solid var(--pk-line);text-align:left}:where(th){color:var(--pk-mute);font-weight:500;font-size:12.5px}
:where(.card){background:var(--pk-panel);border-radius:var(--pk-radius);box-shadow:inset 0 0 0 1px var(--pk-line);padding:14px 16px}
:where(.row){display:flex;flex-wrap:wrap;align-items:center;gap:8px}:where(.stack){display:grid;gap:10px}
:where(.big){font-size:34px;font-weight:650;line-height:1.1;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
:where(code,pre,kbd){font-family:var(--pk-mono);font-size:12.5px}:where(hr){border:0;border-top:1px solid var(--pk-line);margin:12px 0}
:where(img,canvas,svg,video){max-width:100%}`;

// The height is the content's own height (not the frame's viewport), so a short
// app shrinks the frame instead of keeping the first guess. The parent's theme
// arrives as a message; only the embedding chat may change it.
function bootScript(record, theme) {
  const message = JSON.stringify({type: 'pinkie-app-size', id: record.id, token: record.token});
  return `<script>(()=>{const m=${message},d=document.documentElement;d.dataset.theme=${JSON.stringify(theme)};let last=0;const size=()=>{const b=document.body;if(!b)return;const cs=getComputedStyle(b),h=Math.ceil(b.getBoundingClientRect().height+parseFloat(cs.marginTop)+parseFloat(cs.marginBottom));if(Math.abs(h-last)>1){last=h;parent.postMessage({...m,height:h},'*')}};addEventListener('message',e=>{if(e.source===parent&&e.data&&e.data.type==='pinkie-app-theme')d.dataset.theme=e.data.night?'night':'day'});addEventListener('DOMContentLoaded',()=>{new ResizeObserver(size).observe(document.body);size()});addEventListener('load',size)})();</script>`;
}

export function appDocument(record, theme = 'day') {
  const mode = theme === 'night' ? 'night' : 'day';
  const boot = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>${APP_BASE}</style>` + bootScript(record, mode);
  const source = record.source.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:refresh|content-security-policy)[\s\S]*?>/gi, '');
  return /<head\b[^>]*>/i.test(source) ? source.replace(/<head\b[^>]*>/i, match => match + boot) : '<!doctype html><html><head><meta charset="utf-8">' + boot + '</head><body>' + source + '</body></html>';
}

export const APP_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; media-src data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts";

function strings(value, max = 100) {
  if (!Array.isArray(value) || value.length > max || value.some(s => typeof s !== 'string' || s.length > 8192)) throw new Error('参数列表格式无效。');
  return value;
}
function entries(value) {
  if (!object(value) || Object.keys(value).length > 100) throw new Error('凭据或环境变量格式无效。');
  for (const [key, val] of Object.entries(value)) if (!key || key.length > 150 || typeof val !== 'string' || val.length > 16384 || /[\r\n\0]/.test(key)) throw new Error('凭据或环境变量格式无效。');
  return {...value};
}

export function connectorConfig(raw, previous = {}) {
  if (!object(raw)) throw new Error('连接器配置需要是 JSON 对象。');
  const next = {...previous};
  if (raw.url) {
    let url;
    try { url = new URL(String(raw.url)); }
    catch { throw new Error('请输入有效的 HTTP/HTTPS 服务地址。'); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('请输入有效的 HTTP/HTTPS 服务地址。');
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('远程服务请使用 HTTPS。');
    if ([...url.searchParams.keys()].some(name => /key|token|secret|auth|password|sig/i.test(name))) {
      throw new Error('请把密钥放在请求头，服务地址不要包含查询参数。');
    }
    if (previous.url && new URL(previous.url).href !== url.href) {
      delete next.headers; delete next.auth; delete next.oauth;
    }
    next.url = url.href;
    next.transport = raw.transport === 'sse' || raw.type === 'sse' ? 'sse' : 'streamable-http';
    delete next.command; delete next.args; delete next.env; delete next.cwd;
    if (raw.auth === 'oauth') next.auth = 'oauth';
    else if (Object.hasOwn(raw, 'auth')) delete next.auth;
    if (Object.hasOwn(raw, 'headers')) next.headers = entries(raw.headers);
    if (object(raw.oauth)) {
      next.oauth = {...raw.oauth};
    }
  } else if (raw.command) {
    const command = String(raw.command).trim();
    if (!command || command.length > 1000 || /[\r\n\0]/.test(command)) throw new Error('启动命令格式无效。');
    if (previous.command && previous.command !== command) delete next.env;
    next.command = command; next.args = strings(raw.args ?? (previous.command === command ? previous.args || [] : []));
    if (Object.hasOwn(raw, 'env')) next.env = entries(raw.env);
    if (raw.cwd) {
      if (!path.isAbsolute(raw.cwd)) throw new Error('工作目录需要使用完整路径。');
      next.cwd = String(raw.cwd);
    }
    delete next.url; delete next.transport; delete next.auth; delete next.oauth; delete next.headers;
  } else throw new Error('请填写服务地址，或本地启动命令。');
  next.enabled = raw.enabled !== false;
  if (object(raw.toolFilter)) {
    next.toolFilter = {};
    for (const key of ['include', 'exclude']) if (raw.toolFilter[key]) next.toolFilter[key] = strings(raw.toolFilter[key]);
  }
  for (const key of ['timeout', 'connectTimeout']) {
    if (raw[key] !== undefined) {
      if (!Number.isFinite(raw[key]) || raw[key] < 1 || raw[key] > 300) throw new Error('超时应为 1–300 秒。');
      next[key] = raw[key];
    }
  }
  return next;
}

export const CONNECTOR_CATALOG = [
  {id: 'github', name: 'GitHub', description: '查仓库、议题与代码；使用你自己的 GitHub 凭据。', source: 'https://github.com/github/github-mcp-server', config: {url: 'https://api.githubcopilot.com/mcp/', transport: 'streamable-http'}, credential: 'bearer'},
  {id: 'notion', name: 'Notion', description: '读写你授权的页面与数据库，网页登录授权。', source: 'https://developers.notion.com/guides/mcp/overview', config: {url: 'https://mcp.notion.com/mcp', transport: 'streamable-http', auth: 'oauth'}, credential: 'oauth'},
  {id: 'files', name: '本地资料夹', description: '把选定资料夹交给官方文件服务；默认只开放读取。', source: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem', config: {command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'], toolFilter: {include: ['read_file', 'read_text_file', 'read_multiple_files', 'list_directory', 'search_files', 'get_file_info', 'list_allowed_directories']}}, credential: 'folder'},
];

// Windows cannot execute npx.cmd through the runtime's shell-free process
// launcher. Invoke the npm CLI with its matching Node executable instead.
export function resolveConnectorLaunch(server, {platform = process.platform, env = process.env, exists = fs.existsSync} = {}) {
  if (platform !== 'win32' || !/^npx(?:\.cmd)?$/i.test(server?.command || '')) return server;
  const dirs = String(env.PATH || env.Path || '').split(';').map(dir => dir.trim().replace(/^"|"$/g, '')).filter(Boolean);
  if (env.ProgramFiles) dirs.push(path.win32.join(env.ProgramFiles, 'nodejs'));
  for (const base of dirs) {
    const node = path.win32.join(base, 'node.exe');
    const npx = path.win32.join(base, 'npx.cmd');
    const cli = path.win32.join(base, 'node_modules', 'npm', 'bin', 'npx-cli.js');
    if (exists(npx) && exists(node) && exists(cli)) return {...server, command: node, args: [cli, ...(server.args || [])]};
  }
  throw new Error('这台电脑没有找到 Node.js 自带的 npx。请先安装 Node.js，再接入这个本地服务。');
}

const publicConnector = (name, config) => ({name, enabled: config.enabled !== false, transport: config.url ? config.transport || 'streamable-http' : 'stdio', url: config.url ? new URL(config.url).origin + new URL(config.url).pathname : '', command: config.command || '', auth: config.auth === 'oauth' ? 'oauth' : config.headers?.Authorization ? 'token' : 'none', hasCredentials: !!(config.headers && Object.keys(config.headers).length || config.env && Object.keys(config.env).length), toolFilter: config.toolFilter || null});

export function parseCliJson(stdout) {
  const value = String(stdout).trim();
  for (let i = 0; i < value.length; i++) if (value[i] === '{' || value[i] === '[') {
    try { return JSON.parse(value.slice(i)); } catch {}
  }
  throw new Error('服务没有返回有效的连接状态。');
}

const PUSH_CHANNELS = ['openclaw-weixin', 'feishu', 'qqbot'];

// Where a scheduled job can push its result: the people who already talk to
// Pinkie on WeChat / Feishu / QQ. Each chat session remembers its delivery
// route, so the settings page can offer "微信 · 最近聊过" instead of asking
// for a raw recipient ID. Newest first, one entry per channel+recipient.
export function pushTargets(stateDir, limit = 12) {
  const found = new Map();
  let agents = [];
  try { agents = fs.readdirSync(path.join(stateDir, 'agents')); } catch { return []; }
  for (const agent of agents) {
    let sessions;
    try { sessions = JSON.parse(fs.readFileSync(path.join(stateDir, 'agents', agent, 'sessions', 'sessions.json'), 'utf8')); } catch { continue; }
    for (const entry of Object.values(sessions || {})) {
      const route = entry?.deliveryContext;
      if (!object(route) || !PUSH_CHANNELS.includes(route.channel) || typeof route.to !== 'string' || !route.to || route.to.length > 300) continue;
      if (entry.chatType && entry.chatType !== 'direct') continue;
      const at = Number(entry.lastInteractionAt || entry.updatedAt || 0);
      const key = route.channel + '\0' + route.to;
      const old = found.get(key);
      if (!old || at > old.at) found.set(key, {channel: route.channel, to: route.to, accountId: typeof route.accountId === 'string' ? route.accountId : '', at});
    }
  }
  return [...found.values()].sort((a, b) => b.at - a.at).slice(0, limit)
    .map(target => ({...target, tail: target.to.replace(/^.*[:_]/, '').slice(-4)}));
}

// 「深度研究」开关：输入框旁的按钮只在网关这边给当前对话做个记号，下一条真正的消息
// 生成提示词时带上研究要求；同一条消息的重试继续带，换一条消息就结束。关掉开关随时撤销。
const CONTROL_PROMPT = /^\s*\[pinkie-(?:watchdog|tier-control|tier)\]/;
const RESEARCH_TTL = 6 * 3600_000;
export const RESEARCH_TURN = '用户在输入框打开了「深度研究」：这一条按 pinkie-deep-research 技能完成。先用 plan_update 列出要回答的 3–6 个问题，实际阅读原始来源并交叉核对，最终回复就是完整报告：先给结论，再用表格比较，关键结论旁放可点开的原文链接，写明局限。信息不足时按最合理的理解直接开工，开头说明你的假设，不先停下来追问。';
export class ResearchSwitch {
  constructor(clock = Date.now) { this.clock = clock; this.map = new Map(); }
  arm(key, on = true) {
    if (on) this.map.set(key, {at: this.clock(), message: ''});
    else this.map.delete(key);
    return this.status(key);
  }
  status(key) {
    const r = this.map.get(key);
    if (r && this.clock() - r.at > RESEARCH_TTL) { this.map.delete(key); return {armed: false}; }
    return {armed: !!r && !r.message, running: !!r?.message};
  }
  take(key, prompt) {
    const r = this.map.get(key);
    if (!r) return '';
    if (this.clock() - r.at > RESEARCH_TTL) { this.map.delete(key); return ''; }
    const text = String(prompt || '').trim();
    if (!text || CONTROL_PROMPT.test(text)) return r.message ? RESEARCH_TURN : '';
    if (!r.message) { r.message = text.slice(0, 4000); return RESEARCH_TURN; }
    if (text === r.message || text.endsWith(r.message)) return RESEARCH_TURN;
    this.map.delete(key);
    return '';
  }
}

// K7-1c：社区技能安装。预览会话只放内存，10 分钟后连同临时目录一起清掉。
const SKILL_INSTALL_TTL = 10 * 60_000;
const skillInstallSessions = new Map();
const GITHUB_REPO = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/tree\/([A-Za-z0-9_.-]+)(?:\/(.+))?)?\/?$/;
const SAFE_SKILL_NAME = /^[a-z0-9-]+$/;

function clearSkillSession(token) {
  const session = skillInstallSessions.get(token);
  if (!session) return false;
  skillInstallSessions.delete(token);
  clearTimeout(session.timer);
  try { fs.rmSync(session.tempDir, {recursive: true, force: true}); } catch {}
  return true;
}

// 复制前整棵目录检查一遍：符号链接一律拒绝整单安装，不让仓库外的文件混进技能。
function assertNoSymlinks(root) {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error(`技能里有符号链接，不能安装：${path.relative(root, full)}。`);
      if (stat.isDirectory()) stack.push(full);
      else if (!stat.isFile()) throw new Error(`技能里有不支持的文件类型，不能安装：${path.relative(root, full)}。`);
    }
  }
}

function skillSubdir(tempDir, subdir) {
  const parts = String(subdir || '').split('/').filter(Boolean);
  if (parts.some(part => part === '.' || part === '..' || /[\\:]/.test(part))) throw new Error('仓库子目录格式无效。');
  const root = path.resolve(tempDir);
  const target = path.resolve(root, ...parts);
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error('仓库子目录格式无效。');
  return target;
}

// K7-1f：大仓库只取要装的技能目录。克隆用 --filter=blob:none --sparse，
// 先只检出 SKILL.md 找到技能目录，再只检出这些目录，仓库根的无关文件既不下载也不计入上限。
// 地址带 /tree/<分支>/<子目录> 时只取那个子目录。
const SKILL_GLOB = '/**/SKILL.md';
// K7-2：稀疏检出只留 SKILL.md 会把仓库根和嵌套目录的 MCP 配置全删掉，预览识别不到任何服务。
// 文件名与 mcp-detect.mjs 的 CONFIG_FILES 共用一份；根用 /name，嵌套用 /**/name（--no-cone 下
// 只写 /name 匹配不到子目录，只写 /**/name 又匹配不到根，两者都要给）。
const MCP_PATTERNS = CONFIG_FILES.flatMap(name => [`/${name}`, `/**/${name}`]);
const CLONE_TIMEOUT = 180_000;

// 本地仓库没有 sparse checkout 可依，按「子目录」或「整个仓库」复制即可。
function copyLocalRepo(source, tempDir, subdir) {
  const from = subdir ? path.join(source, ...subdir.split('/').filter(Boolean)) : source;
  if (!fs.existsSync(from) || !fs.statSync(from).isDirectory()) throw new Error('本地仓库目录不存在。');
  fs.cpSync(from, tempDir, {recursive: true});
}

async function git(args, options) {
  if (options.git) return options.git(args);
  return exec('git', args, {timeout: CLONE_TIMEOUT, maxBuffer: 4 * 1024 * 1024});
}

// 稀疏检出：先拿 SKILL.md 定位技能目录，再只检出这些目录。
// 目录名来自仓库，一律加前导 / 当 pathspec 传，避免形如 `--upload-pack=…` 的目录名被 git 当成选项。
// 根目录技能（dir === '.'）必须用 `/**`：--no-cone 下 `/` 匹配不到任何文件，会把已经检出的 SKILL.md 清空。
const asPattern = dir => (dir === '.' ? '/**' : `/${String(dir).replace(/^\/+/, '')}/**`);
async function sparseCheckout(tempDir, skillDirs, options) {
  // 没有技能目录时（纯 MCP 仓库）不能用 '/**'：那会把整个仓库都检出，白费 K7-1f 的限制。
  // 只留 MCP 配置文件即可；有技能目录时叠加 MCP 模式，避免第二阶段把它们清掉。
  const set = skillDirs.length ? skillDirs.map(asPattern) : [];
  await git(['-C', tempDir, 'sparse-checkout', 'set', '--no-cone', ...set, ...MCP_PATTERNS], options);
}

async function fetchSkillRepo(url, tempDir, allowLocalRepo, branch, subdir, options = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('技能仓库地址无效。'); }
  if (parsed.protocol === 'file:') {
    if (!allowLocalRepo) throw new Error('技能仓库地址请用 https://github.com/<所有者>/<仓库> 格式。');
    let source = '';
    try { source = fileURLToPath(parsed); } catch { source = decodeURIComponent(parsed.pathname); }
    copyLocalRepo(source, tempDir, subdir);
    return;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') throw new Error('技能仓库地址请用 https://github.com/<所有者>/<仓库> 格式。');
  const args = ['clone', '--depth', '1', '--filter=blob:none', '--sparse'];
  if (branch) args.push('--branch', branch);
  const origin = `https://github.com/${parsed.pathname.split('/').filter(Boolean).slice(0, 2).join('/')}`;
  args.push(origin, tempDir);
  // 只有「下载仓库」这一步失败才说下载失败；之后的稀疏检出失败原样抛出，
  // 否则会把 git 的真实报错伪装成网络问题，排查时看不出真正原因。
  try {
    if (options.clone) await options.clone(args);
    else await exec('git', args, {timeout: CLONE_TIMEOUT, maxBuffer: 4 * 1024 * 1024});
  } catch { throw new Error('仓库下载失败，请检查地址和网络后重试。'); }
  // 稀疏检出：注入 clone 时也要跑，否则测试等于没覆盖真实流程。
  const scope = subdir || '';
  const firstSet = scope ? [`/${scope}/**`] : [SKILL_GLOB, ...MCP_PATTERNS];
  await git(['-C', tempDir, 'sparse-checkout', 'set', '--no-cone', ...firstSet], options);
  const root = skillSubdir(tempDir, scope);
  const dirs = subdir ? [] : skillDirectories(root);
  if (dirs.length) await sparseCheckout(tempDir, dirs, options);
}

// 找出所有含 SKILL.md 的目录（相对根，正斜杠；根目录记为 '.'）。
function skillDirectories(root) {
  const found = [];
  const stack = [[root, '']];
  while (stack.length) {
    const [dir, rel] = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, {withFileTypes: true}); } catch { continue; }
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      if (entry.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) stack.push([path.join(dir, entry.name), childRel]);
      else if (entry.name === 'SKILL.md') found.push(rel || '.');
    }
  }
  return [...new Set(found)];
}

export function registerRichRuntime(api, options = {}) {
  const stateDir = options.stateDir || api.runtime.state.resolveStateDir();
  const store = options.store || new RichStore(path.join(stateDir, 'pinkie-rich'));
  const cli = options.cli || path.resolve(path.dirname(process.argv[1] || ''), 'openclaw.mjs');
  const runner = options.runner || (args => exec(process.execPath, [cli, 'mcp', ...args], {timeout: 60_000, maxBuffer: 2 * 1024 * 1024, env: {...process.env, FORCE_COLOR: '0'}}));
  const config = () => api.runtime.config.current();
  const safeError = error => {
    let text = String(error?.message || '操作未完成。').slice(0, 600);
    for (const server of Object.values(config()?.mcp?.servers || {})) for (const value of [...Object.values(server.headers || {}), ...Object.values(server.env || {})]) {
      if (typeof value === 'string' && value.length > 5) text = text.split(value).join('•••');
    }
    return text.replace(/Bearer\s+\S+/gi, 'Bearer •••').replace(/(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|ntn_[A-Za-z0-9_]+)/g, '•••');
  };
  const method = (name, scope, fn) => api.registerGatewayMethod(name, async ({params, respond}) => {
    try {
      const blocked = getActiveMetreLock()?.checkGatewayRequest?.(name, params || {});
      if (blocked) throw new Error(blocked);
      respond(true, await fn(params || {}));
    }
    catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: safeError(error)}); }
  }, {scope});

  api.registerTool?.(ctx => getActiveMetreLock()?.isLockedSession?.(ctx?.sessionKey) ? null : ({
    name: 'plan_update', label: '更新工作计划',
    description: PLAN_TOOL_DESCRIPTION,
    parameters: {type: 'object', additionalProperties: false, properties: {title: {type: 'string'}, explanation: {type: 'string'}, items: {type: 'array', minItems: 1, maxItems: 20, items: {type: 'object', additionalProperties: false, properties: {id: {type: 'string'}, text: {type: 'string'}, status: {type: 'string', enum: ['pending', 'in_progress', 'completed']}}, required: ['text', 'status']}}}, required: ['items']},
    async execute(toolCallId, params) {
      try {
        getActiveMetreLock()?.assertSessionAllowed?.(ctx?.sessionKey);
        const plan = store.updatePlan(ctx.sessionKey, params, {...ctx, toolCallId});
        return reply({...plan, next: planNextHint(plan)});
      }
      catch (error) { return {...reply({error: safeError(error)}), isError: true}; }
    },
  }), {name: 'plan_update'});
  method('pinkie.plan.get', 'operator.read', params => ({plan: store.plan(params.sessionKey)}));
  method('pinkie.rich.app.put', 'operator.admin', params => store.app(params.sessionKey, params.html));
  // The plugin is loaded more than once per gateway; one switch per process.
  const research = globalThis.__pinkieResearchSwitch ||= new ResearchSwitch();
  api.on('before_prompt_build', (event, ctx) => {
    const key = String(ctx.sessionKey || '');
    if (getActiveMetreLock()?.isLockedSession?.(key)) return undefined;
    const asked = key ? research.take(key, event?.prompt) : '';
    let pending = '';
    if (/^agent:(?:main|thinking|project|learning|metre):/.test(key) && !/:(?:pinkie-child|subagent|cron):/.test(key)) {
      try { pending = planPendingNote(store.plan(key), event?.prompt); } catch {}
    }
    const turn = [asked, pending].filter(Boolean).join('\n\n');
    // The lite profile has neither plan_update nor the desktop research skill.
    // Consume an explicit research request, but hand the work off via its own tools.
    if (isLitePhone(key) && hasLiteProfile(api.config))
      return asked ? {appendContext:'用户已选择深度研究：把目标、范围和引用要求写入独立简报，交给 project 模式核实来源并交付报告。'} : undefined;
    // Metre 与 roles 角色子会话不给富回复说明（固定开销预算）。
    if (key.startsWith('agent:metre:') || key.startsWith('agent:roles:')) return turn ? {appendContext: turn} : undefined;
    return {
      appendSystemContext: planRulesFor(key) + RICH_RULES + openUiHint(event?.prompt, key) + (key.startsWith('agent:unrestricted:') ? '\n无限模式只用组件展示结果，不用 ui 表单或选择按钮让用户确认、挑方案；沿用当前模式规则直接执行。' : '') + REPLY_SHAPE,
      ...(turn ? {appendContext: turn} : {}),
    };
  }, {priority: -11000});
  method('pinkie.research.arm', 'operator.admin', params => research.arm(sessionKey(params.sessionKey), params.on !== false));
  method('pinkie.research.status', 'operator.read', params => research.status(String(params.sessionKey || '')));
  api.registerHttpRoute({path: '/pinkie-app/', match: 'prefix', auth: 'plugin', handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const id = url.pathname.slice('/pinkie-app/'.length), record = store.authorizedApp(id, url.searchParams.get('key'));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!record) { res.statusCode = 404; res.end('Not found'); return true; }
    if (!['GET', 'HEAD'].includes(req.method)) { res.statusCode = 405; res.end(); return true; }
    res.setHeader('Content-Security-Policy', APP_CSP);
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=()');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.statusCode = 200;
    res.end(req.method === 'HEAD' ? undefined : appDocument(record, url.searchParams.get('theme')));
    return true;
  }});

  method('pinkie.connectors.list', 'operator.admin', () => ({catalog: CONNECTOR_CATALOG, servers: Object.entries(config()?.mcp?.servers || {}).map(([name, cfg]) => publicConnector(name, cfg))}));
  // K7-2f：连接器保存只有这一份实现，网关方法与技能安装确认都走它。
  // K7-2g：一批里任何一项不合格就整批报错，先全部算好再一起写，不存半截。
  const prepareConnectors = (list, servers = {}, replace = false) => {
    const prepared = [];
    for (const {name, config} of list) {
      if (!NAME.test(String(name || ''))) throw new Error('名称请用 1–64 个字母、数字、短横线或下划线。');
      if (prepared.some(item => item.name === name)) throw new Error(`同一次重复选了连接器「${name}」。`);
      const old = servers[name];
      if (old && !replace) throw new Error('同名连接器已经存在，请编辑它或换一个名称。');
      prepared.push({name, server: resolveConnectorLaunch(connectorConfig(config, old), options.connectorLaunchOptions)});
    }
    return prepared;
  };
  const saveConnectors = async (list, replace = false) => {
    return api.runtime.config.mutateConfigFile({base: 'source', afterWrite: {mode: 'auto'}, mutate(draft) {
      const prepared = prepareConnectors(list, draft.mcp?.servers, replace);
      draft.mcp ||= {}; draft.mcp.servers ||= {};
      for (const {name, server} of prepared) draft.mcp.servers[name] = server;
    }});
  };
  method('pinkie.connectors.save', 'operator.admin', async params => {
    const result = await saveConnectors([{name: params.name, config: params.config}], params.replace);
    return {ok: true, followUp: result.followUp, message: '已保存。新对话会使用这项连接。'};
  });
  method('pinkie.connectors.toggle', 'operator.admin', async params => {
    if (!NAME.test(String(params.name || '')) || typeof params.enabled !== 'boolean') throw new Error('连接器参数无效。');
    await api.runtime.config.mutateConfigFile({base: 'source', afterWrite: {mode: 'auto'}, mutate(draft) {
      const server = draft.mcp?.servers?.[params.name];
      if (!server) throw new Error('没有找到这个连接器。');
      server.enabled = params.enabled;
    }});
    return {ok: true};
  });
  method('pinkie.connectors.remove', 'operator.admin', async params => {
    if (!NAME.test(String(params.name || ''))) throw new Error('连接器名称无效。');
    await api.runtime.config.mutateConfigFile({base: 'source', afterWrite: {mode: 'auto'}, mutate(draft) {
      if (!draft.mcp?.servers?.[params.name]) throw new Error('没有找到这个连接器。');
      delete draft.mcp.servers[params.name];
    }});
    return {ok: true};
  });
  const serverNamed = name => {
    if (!NAME.test(String(name || ''))) throw new Error('连接器名称无效。');
    const server = config()?.mcp?.servers?.[name];
    if (!server) throw new Error('没有找到这个连接器。');
    return server;
  };
  method('pinkie.connectors.probe', 'operator.admin', async params => {
    const server = serverNamed(params.name);
    if (server.enabled === false) throw new Error('先启用连接器，再测试连接。');
    const {stdout} = await runner(['probe', params.name, '--json']);
    const data = parseCliJson(stdout);
    return {servers: data.servers || {}, diagnostics: (data.diagnostics || []).map(d => ({serverName: d.serverName, message: safeError({message: d.message})}))};
  });
  method('pinkie.connectors.login', 'operator.admin', async params => {
    const server = serverNamed(params.name);
    if (server.auth !== 'oauth') throw new Error('这个服务使用密钥，不需要网页登录授权。');
    const args = ['login', params.name];
    if (params.code) {
      if (typeof params.code !== 'string' || params.code.length > 8192 || /[\r\n\0]/.test(params.code)) throw new Error('授权码格式无效。');
      args.push('--code', params.code);
    }
    const {stdout} = await runner(args);
    const url = String(stdout).match(/^https:\/\/\S+$/m)?.[0];
    return {authorized: !url && /credentials saved|authorized/i.test(stdout), url: url || null};
  });
  // K7-1c：从 GitHub 仓库安装技能。预览只返回清单，用户确认后才复制文件。
  method('pinkie.skills.installPreview', 'operator.admin', async params => {
    const url = String(params.url || '').trim();
    const match = options.allowLocalRepo && /^file:\/\//.test(url) ? null : GITHUB_REPO.exec(url);
    if (!match && !(options.allowLocalRepo && /^file:\/\//.test(url))) throw new Error('技能仓库地址请用 https://github.com/<所有者>/<仓库> 格式。');
    const branch = match?.[3] || '';
    const tempRoot = options.tempRoot || path.join(os.tmpdir(), 'pinkie-skill-install');
    fs.mkdirSync(tempRoot, {recursive: true});
    const tempDir = fs.mkdtempSync(path.join(tempRoot, 'repo-'));
    try {
      const subdir = match?.[4] || '';
      await fetchSkillRepo(url, tempDir, options.allowLocalRepo, branch, subdir, options);
      const root = skillSubdir(tempDir, subdir);
      const scanned = scanSkillsOnly(root);
      // 同一个仓库里可能有多个目录转换出同一个 name（真实仓库见过：OpenViking 有 96 个技能、
      // 其中大量重名）。预览里标出 duplicateOf = 第一个出现的 dir，界面据此提示；
      // installConfirm 用它对「同一批里两个同名」报错，避免装了第一个、第二个静默撞车。
      const firstDirByName = new Map();
      const skills = scanned.skills.map(skill => {
        // scanSkillsOnly 的 skillMdPath 相对技能目录，读文件时要拼上 dir。
        const file = skill.dir === '.' ? skill.skillMdPath : `${skill.dir}/${skill.skillMdPath}`;
        const text = fs.readFileSync(path.join(root, file), 'utf8');
        const fallback = path.posix.basename(path.posix.dirname(skill.skillMdPath));
        const converted = convertSkill(text, skill.dir === '.' ? fallback : path.posix.basename(skill.dir));
        const duplicateOf = firstDirByName.get(converted.name);
        if (duplicateOf === undefined) firstDirByName.set(converted.name, skill.dir);
        return {...converted, dir: skill.dir, skillMdPath: skill.skillMdPath, ...(duplicateOf === undefined ? {} : {duplicateOf})};
      });
      const detected = detectMcpServers(root);
      const token = randomUUID();
      const timer = setTimeout(() => clearSkillSession(token), SKILL_INSTALL_TTL);
      timer.unref?.();
      skillInstallSessions.set(token, {tempDir, root, skills, mcp: detected.servers, createdAt: Date.now(), timer});
      return {token, files: scanned.files, skills, mcp: detected.servers, warnings: scanned.warnings, mcpWarnings: detected.warnings};
    } catch (error) {
      try { fs.rmSync(tempDir, {recursive: true, force: true}); } catch {}
      throw error;
    }
  });
  method('pinkie.skills.installConfirm', 'operator.admin', async params => {
    const token = String(params.token || '');
    const session = skillInstallSessions.get(token);
    if (!session) throw new Error('预览已过期或没有找到，请重新预览。');
    if (!Array.isArray(params.skills)) throw new Error('要安装的技能格式无效。');
    if (!params.skills.length && (params.mcp === undefined || (Array.isArray(params.mcp) && !params.mcp.length))) {
      throw new Error('请至少选择一项技能或一个 MCP 服务。');
    }
    // 选择项可以是名字（选中所有同名的）或 {name, dir}（精确选中某一个同名技能）。
    const byName = new Set(), byNameDir = new Set();
    for (const item of params.skills) {
      if (typeof item === 'string') byName.add(item);
      // 只给 name 不给 dir：等同传字符串（按名字选），别让它变成「找不到技能」。
      else if (item && typeof item === 'object' && typeof item.name === 'string') {
        if (typeof item.dir === 'string' && item.dir) byNameDir.add(`${item.name}\0${item.dir}`);
        else byName.add(item.name);
      }
    }
    const destinations = [];
    for (const skill of session.skills) {
      const picked = byName.has(skill.name) || byNameDir.has(`${skill.name}\0${skill.dir}`);
      if (!picked) continue;
      if (!SAFE_SKILL_NAME.test(skill.name)) throw new Error('技能名称无效，不能安装。');
      destinations.push(skill);
    }
    if (params.skills.length && !destinations.length) throw new Error('没有找到选中的技能，请重新预览。');
    // 同一批里两个同名技能会装到同一个目录：先报错，一个文件都不写。
    const seen = new Set();
    for (const skill of destinations) {
      if (seen.has(skill.name)) throw new Error(`同一次安装里有两个同名技能：${skill.name}`);
      seen.add(skill.name);
    }
    const skillsRoot = path.join(stateDir, 'skills');
    let createdSkillsRoot = false;
    const installed = [];
    const written = [];
    const mcpSelected = [];
    try {
      // K7-2g：技能和 MCP 都先校验完再写盘；写到一半出错就撤掉本次写的技能，不留半截。
      const copies = destinations.map(skill => {
        const target = path.join(skillsRoot, skill.name);
        if (fs.existsSync(target)) throw new Error(`本机已经装有技能「${skill.name}」，没有覆盖。`);
        const source = skillSubdir(session.root, skill.dir === '.' ? '' : skill.dir);
        assertNoSymlinks(source);
        return {skill, source, target};
      });
      if (params.mcp !== undefined) {
        if (!Array.isArray(params.mcp)) throw new Error('要安装的 MCP 服务格式无效。');
        for (const name of params.mcp) {
          const server = (session.mcp || []).find(item => item.name === name);
          if (!server) throw new Error(`没有找到预览中的 MCP 服务「${name}」，请重新预览。`);
          mcpSelected.push({name: server.name, config: server.config});
        }
        prepareConnectors(mcpSelected, config()?.mcp?.servers);
      }
      if (copies.length) {
        fs.mkdirSync(stateDir, {recursive: true});
        try {
          fs.mkdirSync(skillsRoot);
          createdSkillsRoot = true;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      for (const {skill, source, target} of copies) {
        if (fs.existsSync(target)) throw new Error(`本机已经装有技能「${skill.name}」，没有覆盖。`);
        written.push(target);
        fs.cpSync(source, target, {recursive: true, dereference: false, filter: entry => path.basename(entry) !== '.git' && !fs.lstatSync(entry).isSymbolicLink()});
        fs.writeFileSync(path.join(target, 'SKILL.md'), skill.text, 'utf8');
        installed.push(skill.name);
      }
      if (mcpSelected.length) await saveConnectors(mcpSelected);
    } catch (error) {
      // 失败要回到开工前的样子：撤掉本次写的技能，并把预览的临时克隆一起清掉（K7-mac-evidence §2.4）。
      for (const target of written) {
        try { fs.rmSync(target, {recursive: true, force: true, maxRetries: 3}); } catch {}
      }
      // Only remove a root created by this attempt, and never delete other files in it.
      if (createdSkillsRoot) {
        for (let attempt = 0; attempt <= 3; attempt++) {
          try { fs.rmdirSync(skillsRoot); break; }
          catch (cleanupError) {
            if (attempt === 3 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(cleanupError.code)) break;
            await new Promise(resolve => setTimeout(resolve, 40 * (attempt + 1)));
          }
        }
      }
      clearSkillSession(token);
      throw error;
    }
    const mcpInstalled = mcpSelected.map(item => item.name);
    clearSkillSession(token);
    return {ok: true, installed, ...(params.mcp !== undefined ? {mcpInstalled} : {})};
  });
  method('pinkie.skills.installCancel', 'operator.admin', params => {
    if (!clearSkillSession(String(params.token || ''))) throw new Error('预览已过期或没有找到，无需取消。');
    return {ok: true};
  });
  method('pinkie.cron.targets', 'operator.admin', () => ({targets: pushTargets(stateDir)}));
  return {store};
}

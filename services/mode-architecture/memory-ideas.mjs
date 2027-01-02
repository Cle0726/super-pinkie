// 想法模式专用：勤记他不要什么、用过哪些方向；找方向的时候，喜欢什么先不带。
//
// 1-2 用户：想法模式也想越用越懂他，「但是我又害怕想法模式去做了这个记忆以后呢，就会扰乱它那个发散性的一些特别的创新，还有方向」。
// 所以分两段：
// - 找方向（要点子、要名字、换一批、新做一件要好看的东西的第一版）：他喜欢什么、满意过的旧作品都不带，只带他不要的和用过的方向，用来避开。
// - 打磨（挑定了一个、在第一版上改）：喜好照常带上；满意过的旧作品只当做工参考，不照搬样子。
// 他自己说「照上次那个来」，就都带上。
//
// 用过的方向由代码从碧琪的回答里认名字，不问模型，不花钱；一个题目一条，记忆匣里看得到，删了就当没用过。
// 他不要的由那次安静的整理（memory-auto.mjs）提炼，说不要的时候马上整理，别的话照平常的节奏。
import {createHash} from 'node:crypto';
import {sensitiveReason} from './about-you.mjs';
import {AUTO_SOURCE, IDEA_SOURCE, saidByUser} from './memory.mjs';
import {CONTINUATION_ONLY_PROMPT, promptInstructionText, workFirstPrompt} from './mode-constants.mjs';

const DAY = 24 * 3600_000;
export const IDEA_LIMITS = Object.freeze({gapMs: 6 * 3600_000, sessions: 30, topics: 40, names: 24, perReply: 8, same: 16, other: 8, otherMs: 60 * DAY, topic: 24, avoid: 60});

const squeeze = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const clip = (text, limit) => { const chars = [...squeeze(text)]; return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : chars.join(''); };
const hash = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

// ── 这句话是在找方向，还是在打磨 ──
const ASKS = /(?:想|出|给|来|要|有|求|找|缺|列|整|提|推荐|几个|一些)[^，。！？\n]{0,8}(?:点子|主意|创意|脑洞|灵感|选题|玩法|方向|方案|思路|想法|概念|主题|名字|店名|标题|口号|slogan|花样)|头脑风暴|脑暴|(?:起|取)[^，。！？\n]{0,6}名|叫什么(?:名字|好)|怎么(?:做|弄|搞|玩|拍|设计|办)[^，。！？\n]{0,6}(?:有意思|好玩|特别|新颖|不一样|出彩|吸引)|(?:做|搞|办|拍|写|送|买|玩|穿|画|讲)[^，。！？\n]{0,8}什么(?:好|呢|合适|$)|换(?:个|一种|种)(?:风格|样子|方向|思路|感觉)|没(?:有)?(?:想法|头绪|思路)/i;
const AGAIN = /再(?:来|给|想|出|换)(?:几|一?些|点|两|三|一?批|一组|别的)|换(?:一?批|几个|一组|一?个(?:方向|思路|角度|路子|说法|风格)?(?:[，。！!吧]|$)|别的|新的)|还有(?:别的|其他|没有|吗)|^别的呢|都(?:不(?:行|好|喜欢|要|满意|对|够)|一般|差点)|(?:一|这几)个都(?:没|不)|重新想|从头想/;
// 嫌不新鲜：说的是整个方向才算，「这个标题太普通」是在改手上这件。
const STALE = /不够(?:新|特别|有意思|大胆|好玩)|(?:太|有点)(?:普通|常见|老套|俗|无聊|平淡|像模板)|没(?:新意|感觉|意思)|老套|套路/, PART = /标题|字|颜色|配色|背景|按钮|图|排版|间距|这[句段页行]|第.{1,3}[页段行]|开头|结尾/;
// 又要一件新的，不是在说手上这件（「重新做一版」「给第三页做个饼图」都还是手上这件）。taste.mjs 也用。
const FRESH = /(?:做|写|画|出|设计|生成|来|弄|整|搞)(?:一(?![下遍版次点些直起定])|个|份|张|篇|封|段(?!落)|套|两(?!点)|几(?!点))|再(?:做|来|写|画|出)(?:一?[个份张篇封段套]|两|几)|新的一?[个份张篇]/;
const INSIDE = /第.{1,3}[页章段张]|[放加插](?:到|进|在)|[这那]一?[页章段]|里面/;
export const isFresh = text => FRESH.test(text) && !INSIDE.test(text);
// 想法模式里一次要几条也算（「写三条小红书文案」）。
const wantsWork = text => isFresh(text) || /(?:做|写|画|出|想|来)[三四五六七八九十\d]+(?:个|条|张|版|份|句|套)/.test(text) && !INSIDE.test(text);
// 不是来找新鲜的：公文、汇报、代码、表格，照他平常的喜好做。
const PLAIN = /公文|通知|合同|协议|请假|申请|证明|纪要|汇报|述职|答辩|总结|报表|表格|数据|代码|脚本|程序|函数|接口|插件/;
// 点名要照以前的来：喜好和旧作品都带上。
const LIKE_BEFORE = /(?:照着?|按照?|跟|像|沿用|延续|参考|用)[^，。！？\n]{0,6}(?:上次|以前|之前|上回|老样子|我的(?:喜好|口味|风格|习惯)|我喜欢的)/;
const NOT_BEFORE = /(?:别|不要|不想|不)[^，。！？\n]{0,6}(?:上次|以前|之前|上回)|(?:上次|以前|之前)[^，。！？\n]{0,6}(?:不一样|不同|别再)/;
// 在手上这件上接着做：「做成一张海报」「把它画出来」「就按这个」。
const CARRY_ON = /(?:做|画|写|拍|变|改)成|把(?:它|这|那)|(?:按|照|用|就)(?:你|这|它|那)|展开|细化|深入|落地|完善/;
// 定下来了，或者在改：进打磨。
const SETTLED = /就(?:用|要|按|定|选|走)?(?:这|它|那)|(?:这|那)(?:个|版|张|套)(?:就)?(?:好|行|可以|不错)|定了|选好了/, EDITS = /改|换成|调(?:大|小|高|低|整|一)|(?:大|小|深|浅|亮|暗|短|长|密|松|快|慢)一?点|加(?:上|个|一)|去掉|删|挪|移到|(?:画|写|做)出来/;
const ORDINAL = /第\s*([一二三四五六七八九十\d])\s*(?:个|号|条|版|种|套|款|张)?|(?:方向|方案|选)\s*([A-Ha-h一二三四五六七八\d])(?![a-z\d个款张条种])|(?:^|[^A-Za-z])([A-H])(?:\s*(?:方向|方案|吧|不|好|可以|那个|这个)|$)/g;
const BACK = /(?<!要)不(?!错)|(?<![区特级性类分个])别|太|没(?!问题)|差|去掉|删|pass|算了|土|俗|丑|怪/i;
const TAKE = /就|选|定|用|要|喜欢|不错|可以|好|行|棒|有意思|按/;
/** 说的是第几个：[{index, no, why}]。一句一句看，「第一个不行，第二个不错」分得开。 */
export function points(text) {
  const found = [];
  let last = null;
  for (const part of String(text).match(/[^。！!？?；;，,\n]+/g) || []) {
    const spots = [...part.matchAll(ORDINAL)];
    if (!spots.length) { if (last?.no && !last.why && /太|不|没|像|有点/.test(part)) last.why = clip(part, 16); continue; }
    for (const spot of spots) {
      const mark = spot[1] || spot[2] || spot[3], at = '一二三四五六七八九十'.indexOf(mark), index = at >= 0 ? at : /\d/.test(mark) ? Number(mark) - 1 : mark.toUpperCase().charCodeAt(0) - 65;
      const rest = squeeze(part.slice(spot.index + spot[0].length)), ask = /[?？吗呢]|多少|怎么|什么|哪/.test(part), no = !ask && (BACK.test(rest) || /不要|不喜欢|去掉|别/.test(part.slice(0, spot.index)));
      last = {index, no, yes: !ask && !no && TAKE.test(part), why: BACK.test(rest) && /太|像|没|土|俗|丑|怪/.test(rest) ? clip(rest.replace(/^[的，\s]+/, ''), 16) : ''};
      found.push(last);
    }
  }
  return found;
}

// ── 碧琪这次给了哪几个方向：只要名字 ──
const HEADS = /^(?:推荐|理由|代价|优点|缺点|亮点|风险|预算|成本|适合|下一步|接下来|关键|假设|为什么|一句话|说明|备注|注意|总结|结论|目标|限制|步骤|时间|地点|准备|清单|其他|另外|更多|选它|感觉|画面|文案|配色|字体|构图|标题|副标题|怎么做|谁|什么|第.{1,2}步|第.{1,2}天)/;
const tidy = name => squeeze(String(name).replace(/[*_`#>]/g, '').replace(/\p{Extended_Pictographic}|️/gu, '')).replace(/^(?:我?最?推荐|首选|备选|主|副)?\s*(?:方向|方案|点子|名字|选项|路线)\s*(?:[A-Ha-h一二三四五六七八九十\d]{1,2}\s*(?:[·•:：、.．)）\-—–|]|\s|$)|[·•:：、.．)）\-—–|])\s*|^[A-Ha-h一二三四五六七八九十\d]{1,2}\s*[·•:：、.．)）\-—–|]\s*/i, '').replace(/^[「『“"《【]+|[」』”"》】]+$/g, '').trim();
const fits = name => { const size = [...name].length; return size >= 2 && size <= 16 && !HEADS.test(name) && !/[。！？!?，,；;=<>{}]|https?:|\d{3,}|\.\w{2,4}$/.test(name) && /[\p{L}]/u.test(name); };
/** loose：他就是来要点子的，列出来的都算。不然（直接做了一件东西）只认明说是方向、备选的。 */
export function directionNames(reply, {loose = true} = {}) {
  const found = [], add = raw => { const name = tidy(raw); if (fits(name) && !found.includes(name)) found.push(name); }, text = String(reply || '');
  for (const [, body] of text.matchAll(/```ui\s*\n([\s\S]*?)```/g)) try { for (const card of JSON.parse(body).cards || []) add(card.title); } catch {}
  for (const line of text.replace(/```[\s\S]*?```/g, '\n').split('\n')) {
    const row = line.trim(), item = /^(?:[-*•]|\d+[.、)）]|[A-H][.、)）:：])\s+|^#{1,4}\s+|^\**(?:方向|方案|点子|名字|选项)\s*[A-Ha-h一二三四五六七八\d]/.test(row);
    // 列出来的：加粗的、「」里的，或者冒号前面那几个字。
    if (item && (loose || /方向|方案|备选/.test(row))) { add(/\*\*(.+?)\*\*/.exec(row)?.[1] ?? /[「『](.+?)[」』]/.exec(row)?.[1] ?? tidy(row.replace(/^(?:[-*•]|\d+[.、)）]|[A-H][.、)）:：]|#{1,4})\s+/, '')).split(/[：:—–]/)[0]); continue; }
    // 写在一段话里的：「慢半拍」走什么、推荐「慢半拍」。别的引号是在引用，不算。
    for (const match of row.matchAll(/(?:(推荐|首选|备选|方向|方案|选|叫)[^「」，。]{0,4})?[「『]([^」』]{2,16})[」』]\**\s*(走|[:：—（(]|是(?!什么)|更|则|主打|适合)?/g)) if ((loose || /备选|方向|方案/.test(row)) && (match[1] || match[3])) add(match[2]);
  }
  return found.slice(0, IDEA_LIMITS.perReply);
}

// 哪一类题目：起名用过的名字，不用拿去提醒做海报的。
const SORTS = [['名字', /名|口号|slogan|标题/i], ['视频', /视频|短片|短剧|分镜|vlog|拍/i], ['画面', /海报|封面|logo|图标|配色|风格|界面|网页|网站|页面|主页|插画|PPT|包装|视觉|头像|传单/i], ['活动', /活动|开业|促销|团建|派对|招新|聚会|生日|婚礼|年会/], ['文案', /文案|小红书|朋友圈|推文|公众号|文章|故事|剧本|小说/], ['产品', /产品|App|小程序|功能|游戏|工具|软件|周边/i]];
const sortOf = text => SORTS.find(([, pattern]) => pattern.test(text))?.[0] || '点子';
const FILLER = /名字?|店名|标题|口号|海报|封面|视频|活动|方案|方向|点子|创意|想法|思路|帮我|给我|我的|我们|我想|想要|请|麻烦|一下|几个|一个|一些|一批|再来|有没有|什么|怎么|可以|做|想|给|个|的|吗|呢|吧/g;
const pairs = text => { const run = String(text).replace(FILLER, ' ').toLowerCase(), out = new Set(run.match(/[a-z0-9]{2,}/g) || []); for (const part of run.match(/\p{Script=Han}{2,}/gu) || []) for (let i = 0; i < part.length - 1; i += 1) out.add(part.slice(i, i + 2)); return out; };
const alike = (a, b) => { const left = pairs(a), right = pairs(b), shared = [...left].filter(pair => right.has(pair)).length; return shared / Math.max(1, Math.min(left.size, right.size)); };

// ── 记着的喜好里，哪些是「不要什么」 ──
const NOT = /不(?!错|同)|(?<![区特级性类分个])别|无(?!论)|没|去掉|避免|少用|少放|禁|讨厌|嫌|拒绝/;
const RULED = /以后|今后|每(?:次|回)|一律|统一|必须|始终|永远|固定|都(?:要|得|用|按|写|叫)/;
/** 只留说不要的那半句：「海报用奶油色，不用亮色」留「海报，不用亮色」，说的是哪样东西还看得出。没有就是空串。 */
export function onlyNot(text) {
  const parts = squeeze(text).split(/[，,；;。]/).map(part => part.trim()).filter(Boolean), no = parts.filter(part => NOT.test(part));
  if (!no.length || no.length === parts.length) return no.join('，');
  const about = no.includes(parts[0]) ? '' : parts[0].split(/(?:都|就|统一|更|最|很)?(?:喜欢|爱|偏|用|要|走|选|是)/)[0], size = [...about].length;
  return [...(size >= 2 && size <= 16 ? [about] : []), ...no].join('，');
}
/** 找方向时这条记忆怎么带：原样、只带不要的那半句，还是先不带（null）。memory.mjs 的 retrieve 用。 */
export function whileOpen(record) {
  if (!['preference', 'feedback'].includes(record.kind) || saidByUser(record) && RULED.test(record.text)) return record;
  const text = onlyNot(record.text);
  return !text ? null : text.length === squeeze(record.text).length ? record : {...record, text};
}

/** 想法模式整理时接在后面。 */
export const IDEA_PART = `

这是想法模式。多一类，也最要紧：
- avoid：他不要的：嫌过的方向、风格、说法、套路。写清是想什么东西时不要什么，说了为什么就带上，不超过 40 字（「给奶茶店起名不要英文的，他说客人念不出来」）。带上 quote：said 里说不要的那几个字，一字不差。before 用来看懂「这种」指什么。
只嫌眼前一处的（「标题再大点」）不写。他没说不要的，别替他推。
他夸了哪个、选了哪个，只是这一件东西上的，不写成以后都要这样；要记就写清是哪一件。写成 avoid 的不再写成 preference、feedback。
{"save":[{"kind":"avoid","text":"给奶茶店起名不要英文的","quote":"别整英文"}],"drop":[]}`;

const TURNED_DOWN = /不(?:要|想|喜欢|行|好看?|对|够|适合)|别(?:再|搞|用|来|整|弄|写|做|老|总)|太(?:土|俗|普通|老套|常见|幼稚|可爱|正经|花|像|尬|油|浮夸|网红)|讨厌|受不了|烦|老套|套路|没(?:意思|新意)|腻/;
const ONLY_NOW = /[这那]一?(?:次|回)|今天|暂时|先这样/;

export class Ideas {
  /** auto 是 AutoMemory：借它的记忆库、开关和存盘。talks 只在内存里；topics 记着每个题目用过哪些方向，跟着 memory-auto.json 存。 */
  constructor(auto) { Object.assign(this, {auto, talks: new Map(), topics: {}}); }

  /**
   * 每一轮开始。返回 null（这段对话不适用，或者没在想方向），或者 {open, block}：
   * open 为真就是在找方向：喜好和旧作品先不带；block 是放在这条消息旁边的那几行；same：他点名要照以前的来。
   */
  begin(sessionKey, prompt) {
    const now = this.auto.now(), mark = hash(prompt), old = this.talks.get(sessionKey);
    if (old?.mark === mark) return old.result;
    this.refresh(sessionKey);
    // 提问卡的回答只看他选的那几个字；那是在答话，不是又来要点子。
    const reply = /^【回答(?:碧琪的)?提问】/.test(prompt), text = squeeze(promptInstructionText(workFirstPrompt(reply ? prompt.replace(/^[\s\S]*?\n我的选择[:：]/, '') : prompt))), recent = old && now - old.at < IDEA_LIMITS.gapMs ? old : null;
    const talk = {...(recent || {topic: this.latest(sessionKey, now), open: false}), mark, at: now};
    // 先认名字再认第几个：「第三杯不错」说的是叫「第三杯」的那个。
    const topic = this.topics[talk.topic], named = topic ? topic.names.filter(item => text.includes(item.name)) : [], spots = topic ? points(named.reduce((left, item) => left.split(item.name).join(' '), text)) : [];
    let picked = false;
    for (const spot of spots) {
      const item = this.shown(topic)[spot.index];
      if (item && spot.no) item.no = spot.why || '没看上';
      if (item && spot.yes) { topic.picked = item.name; picked = true; }
    }
    for (const item of named) {
      const [after] = text.split(item.name).pop().split(/[，,。；;！!]/);
      if (BACK.test(after)) item.no = /太|像|没|土|俗|丑|怪/.test(after) ? clip(after.replace(/^(?:这个|那个|的)/, ''), 16) : '没看上';
      else if (reply || TAKE.test(text) && !/[?？吗呢]|多少|怎么|什么/.test(text)) { topic.picked = item.name; picked = true; }
    }
    if (spots.some(spot => spot.no || spot.yes) || named.length) this.keep(sessionKey, talk.topic);

    const going = Boolean(topic) && (CARRY_ON.test(text) || SETTLED.test(text) || EDITS.test(text));
    const same = LIKE_BEFORE.test(text) && !NOT_BEFORE.test(text);
    if (same || picked) Object.assign(talk, {open: false, want: ''}, same && (wantsWork(text) || ASKS.test(text)) ? {want: 'list', topic: this.find(text) || this.start(sessionKey, text, now)} : {});
    else if (topic && (AGAIN.test(text) || STALE.test(text) && !PART.test(text))) Object.assign(talk, {open: true, want: 'list'});
    else if (reply) talk.open = Boolean(talk.open);
    else if (wantsWork(text) && PLAIN.test(text) && !ASKS.test(text)) { this.remember(sessionKey, {...talk, open: false, topic: '', result: null}); return null; }
    else if (ASKS.test(text) || wantsWork(text) && !(topic && CARRY_ON.test(text))) Object.assign(talk, {open: true, want: ASKS.test(text) ? 'list' : 'made', topic: this.find(text) || this.start(sessionKey, text, now)});
    else if (going) Object.assign(talk, {open: false, want: ''});
    // 别的话（「第一个大概要多少钱」）：还没挑定就还在找方向。没在想方向的对话，和以前一样。
    const result = this.topics[talk.topic] || talk.open || same ? {open: talk.open, block: talk.open ? this.block(talk.topic, now) : '', ...(same ? {same} : {})} : null;
    this.remember(sessionKey, {...talk, result});
    return result;
  }

  remember(sessionKey, talk) {
    this.talks.delete(sessionKey);
    this.talks.set(sessionKey, talk);
    while (this.talks.size > IDEA_LIMITS.sessions) this.talks.delete(this.talks.keys().next().value);
  }

  // 重启过：接着这段对话上一个题目。
  latest(sessionKey, now) { const from = hash(sessionKey); return Object.entries(this.topics).filter(([, topic]) => topic.from === from && now - topic.at < IDEA_LIMITS.gapMs).sort((a, b) => b[1].at - a[1].at)[0]?.[0] || ''; }
  find(text) { return Object.entries(this.topics).map(([id, topic]) => ({id, near: topic.sort === sortOf(text) ? alike(topic.text, text) : 0})).filter(item => item.near >= 0.6).sort((a, b) => b.near - a.near)[0]?.id || ''; }
  start(sessionKey, text, now) {
    const id = hash(`${sessionKey}|${text}|${now}`);
    for (const [old, topic] of Object.entries(this.topics)) if (!topic.names.length && topic.from === hash(sessionKey)) delete this.topics[old];
    this.topics[id] = {text: sensitiveReason(text) ? sortOf(text) : clip(text, IDEA_LIMITS.topic), sort: sortOf(text), names: [], at: now, from: hash(sessionKey)};
    for (const old of Object.entries(this.topics).sort((a, b) => b[1].at - a[1].at).slice(IDEA_LIMITS.topics)) { this.forget(sessionKey, old[1]); delete this.topics[old[0]]; }
    return id;
  }
  // 「第二个」说的是最近那一批里的。
  shown(topic) { const batch = Math.max(0, ...topic.names.map(item => item.batch)); return topic.names.filter(item => item.batch === batch); }

  /** 一轮答完：碧琪给了几个方向，记下名字。 */
  ended(sessionKey, {messages = [], success = true} = {}) {
    this.refresh(sessionKey);
    const talk = this.talks.get(sessionKey), topic = this.topics[talk?.topic];
    // 先问了一句、下一轮才给的也算，所以记到名字为止；之后聊别的，回答里列的东西不算。
    if (!talk?.want || !topic || success === false) return;
    const names = directionNames(answer(messages), {loose: talk.want === 'list'}).filter(name => !sensitiveReason(name));
    if (!names.length) return;
    talk.want = '';
    const batch = 1 + Math.max(0, ...topic.names.map(item => item.batch));
    for (const name of names) { const had = topic.names.find(item => item.name === name); if (had) had.batch = batch; else topic.names.push({name, batch}); }
    topic.names = topic.names.sort((a, b) => a.batch - b.batch).slice(-IDEA_LIMITS.names);
    Object.assign(topic, {at: this.auto.now(), from: hash(sessionKey)});
    this.keep(sessionKey, talk.topic);
  }

  /** 写进记忆匣：一个题目一条。 */
  keep(sessionKey, id) {
    const topic = this.topics[id];
    if (!topic?.names.length) return;
    try {
      const {memory} = this.auto, ctx = memory.contextForSession(sessionKey), turned = topic.names.filter(item => item.no);
      const text = [`「${topic.text}」用过的方向：${topic.names.map(item => item.name).join('、')}`, topic.picked && `选了${topic.picked}`, turned.length && `没看上：${turned.map(item => item.no === '没看上' ? item.name : `${item.name}（${item.no}）`).join('、')}`].filter(Boolean).join('；');
      topic.id = memory.remember(ctx, {id: topic.id || undefined, kind: 'fact', text, key: `idea:${id}`, tags: ['用过的方向', topic.sort], source: IDEA_SOURCE}).record.id;
      this.auto.stats.ideas = Object.keys(this.topics).length;
    } catch {}
    this.auto.persist();
  }
  forget(sessionKey, topic) { try { if (topic.id) this.auto.memory.forget(this.auto.memory.contextForSession(sessionKey), {id: topic.id}); } catch {} }

  /** 他在记忆匣里删掉的，当没用过；改过的，照他留下的算。 */
  refresh(sessionKey) {
    if (!Object.values(this.topics).some(topic => topic.id)) return;
    let live;
    try { live = new Map(this.auto.memory.list(this.auto.memory.contextForSession(sessionKey), {limit: 500}).records.map(record => [record.id, record])); } catch { return; }
    for (const [id, topic] of Object.entries(this.topics)) {
      if (!topic.id) continue;
      const record = live.get(topic.id);
      if (!record) delete this.topics[id];
      else if (record.source !== IDEA_SOURCE) { topic.names = topic.names.filter(item => record.text.includes(item.name)); topic.id = ''; }
    }
  }

  block(id, now) {
    const topic = this.topics[id], used = topic?.names.map(item => item.name).slice(-IDEA_LIMITS.same) || [];
    const others = Object.entries(this.topics).filter(([other, item]) => other !== id && item.sort === topic?.sort && now - item.at < IDEA_LIMITS.otherMs).sort((a, b) => b[1].at - a[1].at)
      .flatMap(([, item]) => item.names.map(row => row.name)).filter(name => !used.includes(name)).slice(0, IDEA_LIMITS.other);
    const turned = topic?.names.filter(item => item.no && item.no !== '没看上').slice(-5) || [];
    return [used.length && `这个题目给过他的：${used.join('、')}。别再给一样的，换个说法也不算新。`,
      turned.length && `他没看上的原因：${turned.map(item => `${item.name}（${item.no}）`).join('、')}。`,
      others.length && `别的题目最近用过的：${others.join('、')}。避开同一个路子。`].filter(Boolean).join('\n');
  }

  /** 他不要的。引得出原话、真在说不要才收。返回收了几条和剩下的。 */
  apply(ctx, reply, rows) {
    let saved = 0;
    const rest = [];
    for (const item of Array.isArray(reply.save) ? reply.save : []) {
      if (item?.kind !== 'avoid') { rest.push(item); continue; }
      const text = squeeze(item.text), quote = squeeze(item.quote), row = quote.length >= 2 && rows.find(entry => entry.said.includes(quote));
      if (!row || [...text].length < 4 || [...text].length > IDEA_LIMITS.avoid || !NOT.test(text) || sensitiveReason(text) || ONLY_NOW.test(row.said) && !RULED.test(row.said)) continue;
      try { if (!this.auto.memory.remember(ctx, {kind: 'feedback', text, tags: ['不要的'], source: AUTO_SOURCE}).kept) saved += 1; } catch {}
    }
    this.auto.stats.avoided = (this.auto.stats.avoided || 0) + saved;
    return {saved, rest};
  }

  clear() { this.topics = {}; this.talks.clear(); }
}

/** 说了不要：这一轮答完马上整理。只点了第几个的，代码已经记下，不急。 */
export const turnedDown = text => TURNED_DOWN.test(text) && !(points(text).length && [...squeeze(text)].length <= 14);

/** 找方向时放在这条消息旁边的那几行。held：有没有先收起来没带的喜好。 */
export const openNote = (block, held) => [held && '【先放开想】这一轮在找方向：他以前喜欢的样子和做过的旧作品先收着，没带给你，也不用去查，别往那边靠。他挑定了再按他的喜好打磨。', block && `${held ? '' : '【别重样】'}${block}`].filter(Boolean).join('\n');

function answer(messages) {
  for (const entry of [...(Array.isArray(messages) ? messages : [])].reverse()) {
    const message = entry?.message ?? entry;
    if (message?.role !== 'assistant') continue;
    const text = typeof message.content === 'string' ? message.content : (Array.isArray(message.content) ? message.content : []).map(part => part?.type === 'text' ? part.text : '').join('\n');
    if (text.trim()) return text.slice(0, 12_000);
  }
  return '';
}

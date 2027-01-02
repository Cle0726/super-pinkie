// 从用户怎么选、怎么改里学喜好，做同类的东西时拿出来照着做（1-1 用户：「怎么让碧琪越来越记住用户的喜好」）。
//
// 看的都是真动作：自己动手改了碧琪交的文件、把作品退回旧版、重新回答以后留了哪一版、从几个方案里挑了哪个、
// 为什么要重做（他的原话）、给哪次交付点了赞。没动静、关掉对话，都不算满意，也不算不满意。
//
// - 文件改了什么、话里嫌什么，交给 memory-auto.mjs 那次安静的整理一起提炼，不多发请求；留哪一版这种数得出来的，直接数。
// - 一次只是猜测，攒够次数才照做；亲口说的马上算（about-you.mjs 的 observe）。按「做什么东西」分开记。
// - 说了「就用这版」「很满意」的成品存成样子，下次做同类的先照它起一版。
// - 动手前只带和这件活有关的几条喜好，加一个最像的样子。
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {forget, keepSample, observe, PICK, sceneName, sensitiveReason, settled} from './about-you.mjs';
import {aboutEligible} from './about-you-sync.mjs';
import {ASK_ANSWER_PREFIX} from './ask.mjs';
import {DESKTOP} from './memory-auto.mjs';
import {isFresh, onlyNot} from './memory-ideas.mjs';
import {CONTINUATION_ONLY_PROMPT, PLUGIN_BUILD} from './mode-constants.mjs';
import {describeChange, inspectLook, MAX_BYTES, proseLook, readable} from './taste-looks.mjs';
import {classifyWorkKind} from './work-kinds.mjs';
import {pickCard, routingKinds} from './work-cards.mjs';

const HOUR = 3600_000;
export const LIMITS = Object.freeze({follow: 6, gapMs: 2 * HOUR, worksMs: 14 * 24 * HOUR, works: 5, likes: 5, sessions: 40});
const CHILD = /:(?:subagent|pinkie-child):/;

const OF_CARD = {'document.slides': 'slides', 'document.word': 'word', 'writing.copy': 'copy', 'image_print.poster': 'poster', video_motion: 'video', web_ui: 'web', data_charts: 'data'};
const OF_KIND = {image_print: 'poster', video_motion: 'video', web_ui: 'web', data_charts: 'data', code: 'code', debugging: 'code'};
// 「PPT 以后别用渐变」不是在派活，分类器认不出种类，可说的就是 PPT。
const OF_WORD = [['slides', /ppt|幻灯片|演示文稿|课件/i], ['poster', /海报|封面|传单|宣传图/], ['word', /word|公文|\.docx/i], ['data', /表格|图表|excel|柱状图|折线图|饼图/i], ['web', /网页|网站|页面|界面/], ['video', /视频|短片/], ['copy', /文案|小红书|朋友圈|邮件|推文|公众号/]];
const OF_FILE = {pptx: ['slides'], docx: ['word'], xlsx: ['data'], html: ['web', 'poster', 'slides', 'data', 'video'], htm: ['web', 'poster', 'slides'], png: ['poster', 'web', 'data', 'video'], svg: ['poster', 'web', 'data'], md: ['copy', 'word'], markdown: ['copy', 'word'], txt: ['copy', 'word']};

// 手上有活时，只有点名说另一种东西才算换了（做着 PPT 说「海报上的字大一点」）。
const NAMED = [['slides', /ppt|幻灯片|课件/i], ['poster', /海报|传单/], ['copy', /小红书|朋友圈|邮件|公众号|推文/], ['word', /公文/]];
// 做到一半问了句不相干的（「三极管为什么要加电阻」）：这一句不算在做这件活，下一句再接上。
const ASKS = /为什么|什么|怎么|如何|吗|多少|哪|谁|几[个点天]/, ON_IT = /页|标题|字|色|图|版|排|底|背景|封面|动画|模板|风格|[这那它改换删太]/;
const LOOSE = new Set(['simple', 'pending', 'craft', 'document', 'web_ui', 'image_print', 'data_charts', 'video_motion']);

/**
 * 这句话是在做哪种东西。current 是手上正在做的那种：「字太小了」「配色不好看，重做」分类器会认成网页，
 * 可说的就是手上这件，所以没点名、也不是要新的一件时，还算手上这件。own：认得出是在派活。
 */
export function sceneFor(prompt, mode = '', current = '') {
  const {kinds = []} = routingKinds(classifyWorkKind(prompt, {mode}), prompt, {mode}), card = pickCard(kinds, prompt, {mode}), fresh = isFresh(prompt);
  const own = OF_CARD[card] || (card.startsWith('code.') ? 'code' : '') || OF_KIND[kinds[0]] || '';
  const aside = () => kinds.every(kind => kind === 'simple') && ASKS.test(prompt) && !ON_IT.test(prompt);
  const stays = () => ({scene: NAMED.find(([, pattern]) => pattern.test(prompt))?.[0] || (!aside() && (kinds.every(kind => LOOSE.has(kind)) || own === current) ? current : ''), own: false, fresh: false});
  if (current && !(fresh && own)) return stays();
  return own ? {scene: own, own: true, fresh} : {scene: OF_WORD.find(([, pattern]) => pattern.test(prompt))?.[0] || '', own: false, fresh};
}

// 说的是手上这件成品，而且没有后话（「不错，但是……」「好看，再改改」都不算定下来）。
const PLEASED = /就(?:用|要|按|定)(?:这|它)|[这那](?:个|版|份|张|套|样)?.{0,6}(?:就(?:行|可以|好)|定了|可以了|没问题)|定稿|(?:很|太|挺|真|超|非常|特别|十分|都)(?:满意|喜欢|好看|棒|漂亮|不错|完美|好了)|^(?:满意|完美|好看|漂亮|喜欢)|不用(?:再)?改了|不改了/;
const UNSURE = /不(?!用(?:再)?改了|改了|错)|没(?!问题)|但|可是|不过|再(?!改了)|改(?!了)|吗|[?？]|换|如果|能不能|要是|还/;
const KEEP_IT = /(?:以后|下次|今后).{0,12}(?:照|按|用|跟)着?(?:这|它|刚才|上面).{0,10}(?:做|来|写|样|版|风格|排版|模板)|(?:存|当|留|设)(?:成|作|为|个).{0,4}(?:样本|模板|范本|样板)/;
/** 用户对交出去的成品点头了没有：空串、pleased（满意）、keep（明说以后照这个做）。 */
export function approval(prompt) {
  const text = String(prompt || '').trim(), size = [...text].length;
  if (size <= 80 && KEEP_IT.test(text) && !/不|别|[?？吗]/.test(text)) return 'keep';
  return size <= 40 && PLEASED.test(text) && !UNSURE.test(text) ? 'pleased' : '';
}
// 用户这次要新样子，或者自己给了样子：喜好照带，以前的成品就不拿出来了。
const NEW_LOOK = /换(?:个|一种|一套|种|套)?.{0,4}(?:风格|样子|样式|配色|设计|版式)|(?:别|不要|不想|不).{0,6}(?:上次|之前|以前|一样)|(?:按|照|用|套).{0,10}(?:模板|附件|参考图|这张|这份)/;

// ── 留下的那版和换掉的那版差在哪：只说数得出来的。 ──
const OPPOSITE = {'写短一点，只说要紧的': '写详细一点，别太短', '分点列出来，别写成大段': '用整段话写，少分点'};
for (const [a, b] of Object.entries(OPPOSITE)) OPPOSITE[b] = a;
function shape(text) {
  const rows = String(text).split('\n').map(row => row.trim()).filter(Boolean);
  return {size: [...String(text).replace(/\s/g, '')].length, points: rows.filter(row => /^(?:[-*•]|\d+[.、)）])\s*/.test(row)).length / (rows.length || 1), table: rows.some(row => /^\|.+\|$/.test(row)), emoji: (String(text).match(/\p{Extended_Pictographic}/gu) || []).length};
}
export function keptTraits(dropped, kept) {
  const a = shape(dropped), b = shape(kept), found = [];
  if (Math.min(a.size, b.size) < 30) return found;
  if (a.size >= 200 && b.size <= a.size * 0.6) found.push('写短一点，只说要紧的');
  else if (b.size >= 200 && b.size >= a.size * 1.7) found.push('写详细一点，别太短');
  if (b.points >= 0.5 && a.points < 0.2) found.push('分点列出来，别写成大段');
  else if (a.points >= 0.5 && b.points < 0.2) found.push('用整段话写，少分点');
  if (b.table && !a.table) found.push('能比较的用表格列出来');
  if (a.emoji >= 3 && !b.emoji) found.push('不用表情符号');
  return found.slice(0, 2);
}

const digest = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
const clip = (text, limit) => { const chars = [...String(text).replace(/\s+/g, ' ').trim()]; return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : chars.join(''); };
const extOf = file => path.extname(file).slice(1).toLowerCase();
const stampOf = file => { try { const stat = fs.statSync(file); return stat.isFile() ? `${stat.size}:${Math.round(stat.mtimeMs)}` : ''; } catch { return ''; } };
const textOf = message => typeof message?.content === 'string' ? message.content : (Array.isArray(message?.content) ? message.content : []).map(part => part?.type === 'text' ? part.text : '').join('\n');
const lastAnswer = messages => { for (const entry of [...(messages || [])].reverse()) { const message = entry?.message ?? entry, text = message?.role === 'assistant' ? textOf(message).trim() : ''; if (text) return text; } return ''; };
const bigrams = text => { const run = String(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); return new Set([...run].slice(1).map((char, index) => run[index] + char)); };

export class Taste {
  constructor({about, artifacts = () => null, auto = () => null, file = '', now = Date.now}) {
    Object.assign(this, {about, artifacts, auto, file, now, sessions: new Map(), replies: new Map(), liked: new Map()});
    try { for (const [key, job] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) if (DESKTOP.test(key)) this.sessions.set(key, job); } catch {}
  }

  persist() {
    if (!this.file) return;
    try {
      const temp = `${this.file}.${randomUUID().slice(0, 8)}.tmp`, rows = [...this.sessions].filter(([key]) => DESKTOP.test(key)).map(([key, {result, digest: _, ...job}]) => [key, job]);
      fs.mkdirSync(path.dirname(this.file), {recursive: true, mode: 0o700});
      fs.writeFileSync(temp, JSON.stringify(Object.fromEntries(rows)), {mode: 0o600});
      fs.renameSync(temp, this.file);
    } catch {}
  }

  /** 这段对话里交给用户、看得懂样子的作品，新的在前。 */
  works(sessionKey, since = 0) {
    const from = Math.max(since, this.now() - LIMITS.worksMs);
    return Object.values(this.artifacts()?.load().items || {}).filter(item => item.delivered && item.sessionKey === sessionKey && item.updatedAt >= from && readable(item.path))
      .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, LIMITS.works);
  }

  /**
   * 每一轮开始。返回 null（这段对话不适用），或者：
   * scene/occasion/pick/did：交给 memory-auto 一起提炼；block：放到这条消息旁边的喜好和样子；sample：这次照着哪个样子做。
   * open：想法模式正在找方向（memory-ideas.mjs），只带不要的那几条；held：因此先收着没带的有几条。loose：想法模式挑定了方向，以前的成品只比做工。
   */
  begin({mode, sessionKey = '', prompt = '', work = prompt, messages, trigger, phone = false, background = false, open = false, loose = false}) {
    const about = this.about(), store = about?.store;
    if (!store || !prompt || !aboutEligible(mode, sessionKey) || CHILD.test(sessionKey) || store.data().off) return null;
    const now = this.now(), old = this.sessions.get(sessionKey), mark = digest(prompt);
    // 同一句重新拼提示：照上次的给，不重复数。
    if (old?.digest === mark && old.result) return old.result;
    const learns = !phone && DESKTOP.test(sessionKey) && (!trigger || trigger === 'user' || trigger === 'manual');
    const did = learns && !background ? this.changes(sessionKey, old) : [];
    if (learns) this.settleReply(sessionKey, messages, old?.scene);

    const idle = old && this.works(sessionKey, old.at).length ? 0 : old?.idle, same = old && now - old.at < LIMITS.gapMs && idle < LIMITS.follow;
    const current = same ? old.scene : '', found = CONTINUATION_ONLY_PROMPT.test(work) ? {scene: current} : sceneFor(work, mode, current), {scene} = found;
    // 同一件活里说几遍只数一次。隔了很久、换了一种东西、上一件已经交了又要一件新的，才算另一件。
    const begun = same ? {...old.begun} : {}, hold = scene || current, next = !begun[hold] || Boolean(found.own && found.fresh && this.works(sessionKey, begun[hold]).length);
    if (next) begun[hold] = now;
    const verdict = learns && old ? approval(prompt) : '';
    const kept = verdict ? this.keep(sessionKey, old, verdict === 'keep', messages) : [];
    const began = begun[hold], job = {mode, scene: hold, began, begun, at: now, idle: found.own || verdict ? 0 : (same ? idle : 0) + 1, stamps: old?.stamps || {}, digest: mark};
    // 样子在交出第一版之前都带着（先问风格、分几轮做的也用得上）；交了以后就是在改，不再带。
    job.make = next ? Boolean(found.own) : old.make;
    const show = Boolean(scene) && !verdict && job.make && (found.own || scene !== 'copy') && !this.works(sessionKey, began).length;
    const {text, sample, held} = this.block(scene || 'answer', work, {store, samples: about.samples, show, open: open && Boolean(scene), loose});
    job.result = {
      scene, occasion: digest(`${sessionKey}:${began}`), pick: prompt.startsWith(ASK_ANSWER_PREFIX), did, sample, held,
      block: [text, kept.length ? `【这一轮】用户对${kept.map(title => JSON.stringify(title)).join('、')}满意，样子已经记下，以后做同类的先照它来。顺口说一句，不用列细节。` : ''].filter(Boolean).join('\n'),
    };
    this.sessions.delete(sessionKey);
    this.sessions.set(sessionKey, job);
    while (this.sessions.size > LIMITS.sessions) this.sessions.delete(this.sessions.keys().next().value);
    this.persist();
    return job.result;
  }

  /** 一轮答完：她自己后来改的先补记下来，之后再变的才是用户动的手。 */
  ended(sessionKey) {
    const job = this.sessions.get(sessionKey);
    if (!job) return;
    job.result = undefined; job.digest = '';
    job.stamps = {};
    for (const item of this.works(sessionKey)) {
      const stamp = stampOf(item.path), latest = item.versions.at(-1);
      try { if (stamp && fs.statSync(item.path).mtimeMs > latest.ts) this.artifacts().record({file: item.path, sessionKey, source: 'tool'}); } catch {}
      if (stamp) job.stamps[item.path] = stamp;
    }
    this.persist();
  }

  /** 两轮之间用户自己动过的作品：改了哪里、退回哪一版。 */
  changes(sessionKey, job) {
    const found = [], store = this.artifacts();
    for (const item of this.works(sessionKey)) {
      const latest = item.versions.at(-1), stamp = stampOf(item.path), since = job?.at ?? this.now() - LIMITS.gapMs;
      let rows = [], what = '';
      try {
        if (latest.source === 'restore' && latest.ts > since) {
          what = '不要后来那版，退回了旧版'; rows = describeChange(item.versions.at(-2)?.snapshot || '', item.path, extOf(item.path));
        } else if (stamp && latest.snapshot && (job?.stamps?.[item.path] ? job.stamps[item.path] !== stamp : fs.statSync(item.path).mtimeMs > latest.ts + 2000)) {
          what = '自己动手改了'; rows = describeChange(latest.snapshot, item.path, extOf(item.path));
          store.record({file: item.path, sessionKey, source: 'user'});
        }
      } catch {}
      rows = rows.filter(row => !sensitiveReason(row));
      if (rows.length) found.push({did: `用户${what}《${clip(item.title, 30)}》：${rows.join('；')}`, scene: this.sceneOfFile(item.path, job?.scene), occasion: digest(`${sessionKey}:${job?.began}`)});
    }
    return found;
  }

  sceneOfFile(file, scene = '') {
    const fits = OF_FILE[extOf(file)] || [];
    return fits.includes(scene) ? scene : fits[0] || scene;
  }

  /** 重新回答、切换版本：先记下换掉的那版，用户接着往下聊了，才算留下了现在这版。 */
  replaced({key, dropped = '', kept = ''}) { if (DESKTOP.test(key) && dropped) this.replies.set(key, {dropped, kept, rerun: !kept}); }
  settleReply(sessionKey, messages, scene) {
    const reply = this.replies.get(sessionKey);
    if (!reply) return;
    if (reply.rerun) { reply.rerun = false; return; }
    this.replies.delete(sessionKey);
    for (const text of keptTraits(reply.dropped, reply.kept || lastAnswer(messages))) this.count(scene === 'copy' ? 'copy' : 'answer', text, digest(reply.dropped));
  }
  count(scene, text, occasion) {
    const store = this.about().store, {device} = store.data();
    store.learn(items => observe(items, {scene, text, points: PICK, device, occasion, against: items.find(item => item.kind === 'like' && !item.gone && item.scene === scene && item.text === OPPOSITE[text])?.id || ''}, this.now()));
  }

  /** 用户点头的成品存成样子。没有文件的文案，就存那段话的写法。 */
  keep(sessionKey, job, said, messages) {
    const works = this.works(sessionKey, job.began), scenes = new Set(), titles = [];
    for (const item of works) {
      const scene = this.sceneOfFile(item.path, job.scene);
      if (scenes.has(scene)) continue;
      const title = this.save({scene, title: path.basename(item.title, path.extname(item.title)), look: inspectLook(item.path)?.look, file: item.path, said});
      if (title) { scenes.add(scene); titles.push(title); }
    }
    const text = lastAnswer(messages);
    if (!works.length && job.scene === 'copy' && text) {
      const title = this.save({scene: 'copy', title: clip(text.split('\n').find(row => row.trim())?.replace(/^[#*\s]+|\*+$/g, '') || '', 30), look: proseLook(text), text, said});
      if (title) titles.push(title);
    }
    return titles;
  }
  save({scene, title, look, file, text, said}) {
    if (!scene || !look?.length) return '';
    const about = this.about();
    let result;
    about.store.learn(items => (result = keepSample(items, {scene, text: title, look, said}, this.now())));
    if (result.error) return '';
    about.samples?.keep(result.item.id, file ? extOf(file) : 'md', {file, text});
    return result.item.text;
  }

  /** 点赞点踩。赞的是交了作品的那条，就存成样子；写了原因的，原因按用户说的话算。 */
  rated({key, entryId, rating, note = '', from = 0, to = 0}) {
    const store = this.about()?.store, job = this.sessions.get(key);
    if (!store || store.data().off || !DESKTOP.test(key)) return;
    for (const id of this.liked.get(entryId) || []) store.learn(items => forget(items, id, this.now(), false));
    this.liked.delete(entryId);
    if (rating === 'up' && from) {
      const before = new Set(store.data().items.map(item => item.id));
      for (const item of this.works(key, from).filter(entry => entry.versions.some(version => version.ts >= from && version.ts < to)))
        this.save({scene: this.sceneOfFile(item.path, job?.scene), title: path.basename(item.title, path.extname(item.title)), look: inspectLook(item.path)?.look, file: item.path, said: false});
      this.liked.set(entryId, store.data().items.filter(item => !before.has(item.id)).map(item => item.id));
      if (this.liked.size > 200) this.liked.delete(this.liked.keys().next().value);
    }
    if (note && job) this.auto()?.remark({mode: job.mode, sessionKey: key, said: note, scene: job.scene, occasion: digest(`${key}:${job.began}`)});
  }

  /**
   * 动手前带上的：这种东西的几条喜好；刚开始做时再加一个最像的成品。什么都没有就不加字。
   * open：还在找方向，样子不带，喜好只留不要的那半句。loose：想法模式里挑定了方向，以前的成品只看做工，不照搬样子，免得越做越像。
   */
  block(scene, prompt, {store, samples, show, open = false, loose = false}) {
    const live = store.data().items.filter(item => !item.gone && item.scene === scene), name = sceneName(scene), sum = item => Object.values(item.by || {}).reduce((total, value) => total + value, 0);
    const likes = live.filter(item => item.kind === 'like' && settled(item)).sort((a, b) => Number(b.said) - Number(a.said) || sum(b) - sum(a) || b.at - a.at).slice(0, LIMITS.likes);
    if (open) {
      const no = likes.map(item => onlyNot(item.text)).filter(Boolean);
      return {text: no.length ? [`【用户不要的 · ${name}】`, ...no.map(line => `- ${line}`)].join('\n') : '', sample: '', held: likes.filter(item => onlyNot(item.text).length !== item.text.length).length + (show ? live.filter(item => item.kind === 'sample').length : 0)};
    }
    const wanted = bigrams(prompt), close = item => [...bigrams(item.text)].filter(pair => wanted.has(pair)).length;
    const sample = show && !NEW_LOOK.test(prompt) ? live.filter(item => item.kind === 'sample').sort((a, b) => close(b) - close(a) || b.at - a.at)[0] : undefined, out = [];
    if (likes.length) out.push(`【用户的喜好 · ${name}】以前选的、改的里看出来的，照着做；和这次说的不一样，听这次的。`, ...likes.map(item => `- ${item.text}`));
    if (sample) {
      const original = samples?.find(sample.id);
      out.push(`【用户满意过的${name}】${JSON.stringify(sample.text)}，${sample.look.join('；')}。`,
        loose ? `${original ? `原件：${original}。` : ''}只拿它比做工：字号、留白、层次做到什么程度。配色、构图和点子照这次挑定的方向，不照它。`
          : original ? `原件：${original}。动手前先打开看，配色、字体、版式照它来，内容重新写，别改这份原件。` : '原件不在这台电脑上，照上面几样来。');
    }
    return {text: out.join('\n'), sample: sample?.id || '', held: 0};
  }
}

const shared = globalThis.__pinkieTaste instanceof Map ? globalThis.__pinkieTaste : (globalThis.__pinkieTaste = new Map());
/** 插件会被装载好几份，跑钩子的和答接口的不是同一份：记着的全进程只留一个。 */
export function registerTaste(api, {file, ...parts}) {
  const id = `${PLUGIN_BUILD}:${file}`, taste = shared.get(id) || new Taste({file, ...parts});
  Object.assign(taste, parts);
  shared.set(id, taste);
  api.on?.('agent_end', (event = {}, ctx = {}) => { try { taste.ended(ctx.sessionKey || event.sessionKey || ''); } catch {} });
  return taste;
}

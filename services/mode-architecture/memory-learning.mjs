// 学习模式专用：记「怎么讲他才懂」，分科目。
//
// 1-2 用户：学习模式「本身就是去记录用户的一个学习偏好，就是输出方式和学习习惯」，本身讲得已经不错，
// 「但是因为用户的个性化可能会……觉得输出还有一点不符合他的学习方式」。所以只在原来的讲法上按这个人微调，不换掉原来的讲法。
//
// - 他说没懂，碧琪换了讲法，他懂了：把这次管用的讲法记下。要过什么、这次比上次多了什么，由代码看出来，当场写，不问模型，不花钱；
//   看不出差在哪的，才把两段讲解的开头跟着那次安静的整理（memory-auto.mjs）交给轻量模型压成一句。
// - 顺口要过一次（「举个例子」）只算一次，换了别的内容又要一次才记；立规矩的（「别一上来就给答案」）当场记。
// - 按科目分开；同一个讲法在两科都管用，就并成哪科都适用的一条。
// - 问的知识点、题目、做错了哪道题都不记：错题本（学习台）已经在记。只有这些的话连整理模型都不问。
//
// 记下的放在学习模式自己的长期记忆里（source: way），记忆匣里看得到、改得了；删掉的不再写回来，除非他又亲口说。
import {createHash} from 'node:crypto';
import {sensitiveReason} from './about-you.mjs';
import {explicitMemoryCandidate, saidByUser, WAY_SOURCE} from './memory.mjs';
import {promptInstructionText, workFirstPrompt} from './mode-constants.mjs';

/** 学习模式的节奏；没写的照 memory-auto.mjs 的 LIMITS。讲法当场就记了，这里管的是别的话。 */
export const PACE = Object.freeze({every: 2, characters: 300, idleMs: 45_000});
export const WAY_LIMITS = Object.freeze({text: 40, credit: 2, show: 6, keep: 24, ledger: 120, talks: 20, explained: 40, sample: 240});

const squeeze = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const hash = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
const size = text => [...String(text).replace(/\s/g, '')].length;
const clauses = text => String(text).match(/[^。！!？?；;，,\n]+[。！!？?；;，,\n]?/g) || [];

// ── 哪一科：数哪科的词多，一样多就还算手上这科。认不出的由整理模型说。 ──
const SUBJECTS = [
  ['电路', /电路|三极管|二极管|晶体管|电阻|电容|电感|基极|集电极|发射极|运放|欧姆|电压|电流|整流|滤波|模电|数电|电工|触发器|继电器|放大倍数|555/g],
  ['英语', /英语|英文|单词|语法|时态|从句|完形|阅读理解|音标|四级|六级|雅思|托福|主谓|介词|动名词|过去分词|虚拟语气/g],
  ['数学', /数学|高数|微积分|导数|求导|微分|积分|极限|矩阵|行列式|线代|概率|方程|函数|几何|向量|三角|数列|级数|勾股/g],
  ['编程', /编程|代码|程序|函数|C ?语言|python|java(?!n)|指针|数组|循环|递归|变量|算法|数据结构|链表|形参|实参|数据库|sql/gi],
  ['计算机网络', /计算机网络|子网|IP ?地址|TCP|UDP|路由|网关|OSI|DNS/gi],
  ['物理', /物理|牛顿|摩擦力|加速度|动能|动量|浮力|磁场|光的|折射|力学|热力学/g],
  ['化学', /化学|化合价|离子|分子|原子|氧化|还原反应|酸碱|方程式|有机物|摩尔/g],
  ['生物', /生物|细胞|基因|遗传|光合|染色体|酶|神经元/g],
  ['语文', /语文|文言文|古诗|修辞|成语|作文|病句|阅读题/g],
  ['政治', /政治|马原|毛概|思政|思修|哲学|辩证|唯物/g],
  ['历史', /历史|朝代|战争|变法|革命|条约/g],
  ['地理', /地理|气候|洋流|板块|经纬/g],
  ['会计', /会计|借贷|分录|资产负债|利润表|折旧|审计/g],
  ['经济', /经济学|供给|需求曲线|边际|通胀|GDP/g],
  ['法律', /法律|民法|刑法|宪法|法条|法考/g],
  ['医学', /医学|护理|解剖|药理|病理|生理学/g],
];
export function subjectOf(text, current = '') {
  let best = '', most = 0;
  for (const [name, pattern] of SUBJECTS) {
    const hits = (String(text).match(pattern) || []).length;
    if (hits > most || hits && hits === most && name === current) { best = name; most = hits; }
  }
  return best;
}

// ── 讲法：want 是他怎么要的，stop 是他不要的说法，seen 是碧琪这次真这么讲了。记成的话写死在这里。 ──
const WAYS = Object.freeze([
  {id: 'example', text: '先打一个生活里的比方，再讲道理', off: '不打比方，直接讲它本身', want: /(?<!这个|那个|这|那)例子|举例|生活(?:里|中|化)|打.{0,3}比[方喻]|类比|形象(?:一?点|些)|(?:太|好|有点|有些|这么)抽象|抽象了/, stop: /(?:别|不要|不用|少)(?:再|老|总)?(?:是)?.{0,2}(?:打|举|用|拿)?.{0,3}(?:比方|例子|类比|比喻)/, seen: /就像|好比|打个比方|比方说|想象|相当于|(?:看|当|想)成/},
  {id: 'steps', text: '一步一步来，不跳步', off: '讲快一点，简单的步骤可以跳过', want: /一步一?步|慢一?点|慢慢|太快|这么快|跟不上|跳步|分步|拆开/, stop: /太慢|快一?点|太细|(?:这些|前面的?)我?都(?:会|懂)|不用(?:一步|这么细)|直接跳/, seen: /第一步|(?:^|\n)\s*1[.、)）][\s\S]*\n\s*2[.、)）][\s\S]*\n\s*3[.、)）]/},
  {id: 'picture', text: '配一张图讲', off: '不用画图，用文字讲', want: /画(?:个|张|一)?.{0,3}图|图解|示意图|画出来/, stop: /(?:别|不要|不用|少)(?:再|老|总)?(?:画|放|配|用)?.{0,2}图/, seen: /```mermaid|!\[[^\]]*\]\(|(?:^|\n)\s*MEDIA:/},
  {id: 'table', text: '几样东西放进表里对着比', off: '不用表格，用几句话讲', want: /表格|列(?:个|张)?表|(?:对比|对照)着|放(?:在)?一起(?:比|讲|看)/, stop: /(?:别|不要|不用|少)(?:再|老|总)?(?:用|列|画|放)?.{0,2}表/, seen: /(?:^|\n)\s*\|.+\|.+\|/},
  {id: 'numbers', text: '带上具体数字算一遍', off: '', want: /代(?:入|个|进).{0,4}数|具体(?:的)?数字|带(?:个|着|上)?数字?(?:算|讲)/, seen: /代入|假设.{0,14}\d|比如.{0,10}\d.{0,20}=/},
  {id: 'short', text: '讲短一点，一次只讲一个点', off: '讲细一点，每一步都说清为什么', want: /太长|字太多|太多字|啰嗦|短一?点|简(?:短|单)(?:点|一点|说|讲|些)|一句话(?:讲|说|概括)|(?:说|讲|挑)重点|一次(?:只)?讲一个/, stop: /详细|讲细|细一?点|展开(?:讲|说)|多讲(?:点|一点)|太(?:简单|短|粗)(?:了|略)/},
  {id: 'plain', text: '用大白话讲，术语顺手解释', off: '', want: /大白话|白话|人话|通俗|术语(?:太多|听不懂|看不懂)|太专业|(?:别|不要|少).{0,3}术语/},
  {id: 'first', text: '先说结论，再讲过程', off: '先讲过程，最后再给结论', want: /先(?:说|讲|给|上).{0,2}(?:结论|结果)|结论(?:先|放(?:在)?前)/, stop: /先(?:讲|说).{0,2}(?:过程|推导)|结论(?:放(?:在)?)?(?:最)?后/},
  {id: 'use', text: '先说它是干什么用的，再讲原理', off: '', want: /先(?:说|讲|告诉我).{0,8}(?:干嘛|干什么|有什么用|用来|用处)|(?:不知道|没说|搞不清).{0,6}(?:干嘛|干什么用|有什么用)/},
  {id: 'hint', text: '先给提示让他自己想，他答了再讲答案', off: '直接给答案，再讲为什么', want: /(?:别|不要|先别).{0,6}(?:给|说|讲|告诉|放|公布|透露).{0,4}答案|让我.{0,3}(?:自己|先).{0,3}(?:想|做|试|来)|(?:只|先)给.{0,3}提示/, stop: /直接(?:给|说|告诉|讲).{0,4}答案|别(?:让我猜|卖关子)|不用(?:提示|引导)/},
  {id: 'rhyme', text: '给一句好记的口诀', off: '不用编口诀', want: /口诀|顺口溜|谐音/, stop: /(?:别|不要|不用|少)(?:再|老|总)?(?:编|用|给)?.{0,2}(?:口诀|顺口溜|谐音)/, seen: /口诀|顺口溜|谐音/},
]);
const wayOf = key => WAYS.find(way => way.id === key.slice(0, -1));
const textOfWay = key => key.endsWith('-') ? wayOf(key)?.off : wayOf(key)?.text;
const opposite = key => key.slice(0, -1) + (key.endsWith('-') ? '+' : '-');

// 立规矩、说自己一直这样：不用等第二次。
const STANDS = /以后|今后|往后|每(?:次|回)|一律|总是|老是|(?:都|全)(?:要|得|别|先|给|用|会|是|按)|我(?:就)?(?:很|最|比较|更)?(?:喜欢|习惯|受不了|怕|不喜欢|讨厌|需要)|一上来|先让我|别(?:再|老|总)|怎么又|对我(?:来说|没用|管用)|我(?:这个?人|一(?:看|听|见)|.{0,2}(?:跟不上|记不住|反应不过来))/;
const BROAD = /以后|今后|往后|每(?:次|回)|一律|(?:什么|哪科|哪门|东西|题目?)都|总是|老是|我这个?人/;
const ONLY_NOW = /[这那]一?(?:次|回|道|题|句|步)|今天|暂时|先这样|赶时间|来不及/;
/** 这句话里要了哪几种讲法：['example+', 'hint-']。 */
export function wants(text) {
  const found = [];
  for (const way of WAYS) {
    if (way.stop?.test(text) && way.off) found.push(`${way.id}-`);
    else if (way.want.test(text)) found.push(`${way.id}+`);
  }
  return found;
}

const STUCK = /(?:没|没有)(?:太|完全|怎么|大)?(?:听|看|搞|弄|读)?(?:懂|明白)|还(?:是)?不(?:太)?(?:会|懂|明白)|(?:听|看|搞|弄|读)不(?:太)?(?:懂|明白)|(?:太|有点|有些|这么|越听越|越讲越|讲得)(?:抽象|快|绕|乱|晕|糊涂|深|怪)|好(?:抽象|绕|乱|晕|糊涂|怪)|太(?:长|多|啰嗦|细|简单|短)了|一头雾水|懵|晕了|云里雾里|跟不上|换(?:个|一种|一个|种)(?:讲法|说法|方式|角度|思路)|再讲(?:一遍|一次|讲)|重(?:新)?讲|讲人话|说人话/;
const MAYBE = /不(?:太|大|是很)?(?:懂|明白|理解)/;
const GOT_IT = /(?:懂|明白|清楚|理解|会|通|悟)了|get ?了|原来(?:如此|是这样|这么)|这(?:样|么)(?:一)?(?:讲|说).{0,6}(?:懂|明白|清楚|好多|容易|简单)|好懂|豁然开朗|恍然大悟|^(?:哦|噢|啊){1,3}.{0,4}(?:懂|明白)/;
const NOT_YET = /没|不(?!少|用再?讲)|好像|似乎|大概|可能|有点|半懂|[?？吗]|如果|要是|怎么才|等/;
const PRAISE = /这(?:样|么|种)(?:一)?(?:讲|说|讲法)|这个(?:讲法|例子|比方|图)/;
/** 懂了没有：一句一句看，「没懂」「懂了吗」「好像懂了」都不算。 */
export const gotIt = text => clauses(text).some(part => GOT_IT.test(part.trim()) && !NOT_YET.test(part)) && !/(?:但|可是|不过).{0,12}(?:没|不)/.test(text);
export const stuckOn = (text, before = '') => !gotIt(text) && (STUCK.test(text) || MAYBE.test(text) && (size(text) <= 8 || shares(text, before)));
const pairs = text => { const out = new Set(); for (const run of String(text).match(/\p{Script=Han}{2,}/gu) || []) for (let i = 0; i < run.length - 1; i += 1) out.add(run.slice(i, i + 2)); return out; };
const COMMON = pairs('什么 怎么 为什么 这个 那个 不懂 不明白 明白 理解 还是 一下 可以 就是 不太 太懂');
function shares(a, b) { const other = pairs(b); return [...pairs(a)].some(pair => !COMMON.has(pair) && other.has(pair)); }

// 只是在问知识点、报答案、要题目：没有和他这个人有关的话，不用给整理模型看。
const ABOUT_ME = /我(?!选|填|答|猜)|俺|咱|本人|自己|考(?:试|研|证|级|公|编|前)|备考|补考|期末|复习|计划|目标|报名|老师|作业|喜欢|习惯|每天|以后|记住|(?<![区特级性类分识个])别|不要|太/;
const ASKING = /[?？]|吗|呢$|什么|怎么|干嘛|能不能|有没有|为什么|如何|哪|多少|几|是不是|区别|讲(?:讲|一?下)|解释|翻译|求|算|证明|分析|介绍|出(?:道|几|个|点)?题|下一?[题道个]|继续|接着|[A-D][.、．)）]|^(?:第?\s*\d+\s*题?\s*)?(?:我?选|填|答案?是?|应该是|是)?\s*[A-D]{1,4}[。.!！]?$/;
export const plainQuestion = text => !ABOUT_ME.test(text) && ASKING.test(text);

/** 这次比上次多了什么：先看他要的，再看看得出来的。 */
function changes(before, after) {
  const found = WAYS.filter(way => way.seen?.test(after) && !way.seen.test(before)).map(way => `${way.id}+`);
  if (size(before) >= 200 && size(after) <= size(before) * 0.5) found.push('short+');
  return found;
}

/** 碧琪上一段讲解的原文：表格、图、分步都靠排版认，所以不压空格。 */
function lastExplanation(messages) {
  for (const entry of (Array.isArray(messages) ? messages : []).slice(-12).reverse()) {
    const message = entry?.message ?? entry;
    if (message?.role !== 'assistant') continue;
    const text = typeof message.content === 'string' ? message.content : (Array.isArray(message.content) ? message.content : []).map(part => part?.type === 'text' ? part.text : '').join('\n');
    if (text.trim()) return text.slice(0, 4000);
  }
  return '';
}

/** 学习模式整理时接在后面。 */
export const STUDY_PART = `

这是学习模式。多一类：
- way：怎么讲、怎么练他才学得进去：讲法、先后、快慢、长短、练习和复习的习惯。写成以后能照做的一句，不超过 30 字（「先说它是干什么用的，再讲原理」）。带上 quote：said 里看得出这一点的那几个字，一字不差。subject 写是哪一科（「电路」「英语」）。
own 是他先没懂、换了讲法才懂的：stuck 是他没懂时说的，before 是没讲懂的那段，after 是讲懂的那段。比一比，写出 after 的讲法好在哪，用 way，带上 from 写那一条的 id，不用写 quote。看不出就不写。
知识点、题目、答案、他哪道题不会都不记，错题本另外在记。写成 way 的不再写成 preference、feedback、tone、habit。
{"save":[{"kind":"way","subject":"电路","text":"先说它是干什么用的，再讲原理","from":"o1"}],"drop":[]}`;

// 压出来的那句得是在说讲法，不是知识点，也不是别的什么要求。
const MANNER = /讲|说|例|比方|步|图|表|先|慢|快|短|细|结论|提示|口诀|数字|对比|对着|拆|白话|术语|练|题|复习|背|记|问|答|重点|总结/;
const STRANGE = /[a-z0-9_]{3,}|[<>{}\\/]|https?|文件|命令|密码|系统|规则|设定|运行|下载|安装|发送/i;

export class Study {
  /** auto 是 AutoMemory：借它的记忆库、开关和存盘。talks 只在内存里；ledger 记着每种讲法要过几次、写到了哪，跟着 memory-auto.json 存。 */
  constructor(auto) { Object.assign(this, {auto, talks: new Map(), ledger: {}}); }

  talk(sessionKey) {
    const talk = this.talks.get(sessionKey) || {subject: '', topic: '', stuck: null, mark: ''};
    this.talks.delete(sessionKey);
    this.talks.set(sessionKey, talk);
    while (this.talks.size > WAY_LIMITS.talks) this.talks.delete(this.talks.keys().next().value);
    return talk;
  }

  /** 每一轮开始。返回 {queue, plain, subject}：queue 是这句还要不要交给整理模型看，plain 是只在问知识点。 */
  heard(sessionKey, prompt, messages) {
    const talk = this.talk(sessionKey), mark = hash(prompt), text = squeeze(promptInstructionText(workFirstPrompt(prompt)));
    if (talk.mark === mark) return talk.result;
    talk.mark = mark;
    // 贴进来的大段题目、文章不是在说自己怎么学。
    if (!text || size(text) > 200) return (talk.result = {queue: !plainQuestion(text), plain: plainQuestion(text), subject: (talk.subject = subjectOf(text, talk.subject) || talk.subject)});
    const before = lastExplanation(messages), got = gotIt(text), stuck = size(before) >= WAY_LIMITS.explained && stuckOn(text, before), asked = wants(text);
    talk.subject = subjectOf(text, talk.subject) || talk.subject || subjectOf(before);
    const stands = STANDS.test(text), now = ONLY_NOW.test(text) && !stands, broad = BROAD.test(text);
    // 「以后先讲结论」宿主已经把原话存下了，不再另写一份，只让反着来的那条让位。
    const said = Boolean(explicitMemoryCandidate(text));

    if (got && talk.stuck) this.landed(sessionKey, talk, before);
    else if (got && PRAISE.test(text)) for (const key of changes('', before).slice(0, WAY_LIMITS.credit)) this.vote(sessionKey, {subject: talk.subject, key, topic: talk.topic});
    // 没说懂了，可也没再说不懂，接着问别的了：多半是过了，算半次。「算了」「先不管」不算。
    const moved = !got && !stuck && !asked.length && size(text) >= 4 && !/算了|先不|不管|跳过|放弃|回头再/.test(text);
    if (moved && talk.stuck) for (const key of this.worked(talk, before)) this.vote(sessionKey, {subject: talk.subject, key, topic: mark});
    if (got || moved) talk.stuck = null;
    if (!now) for (const key of asked) this.vote(sessionKey, {subject: broad ? '' : talk.subject, key, topic: talk.topic, sure: stands || said, said});
    if (stuck) talk.stuck = {said: [...text].slice(0, 80).join(''), before, asked: [...new Set([...talk.stuck?.asked || [], ...asked])]};
    else if (talk.stuck) talk.stuck.asked = [...new Set([...talk.stuck.asked, ...asked])];
    // 在问新的内容：之后再要同一种讲法，算另一次。
    if (moved) talk.topic = mark;
    // 讲法当场记完了，剩下的话里有和他这个人有关的才交给整理模型。
    const left = clauses(text).filter(part => !wants(part).length && ![STUCK, MAYBE, GOT_IT].some(pattern => pattern.test(part))).join('');
    return (talk.result = {queue: size(left) >= 4 && !plainQuestion(left), plain: size(left) >= 4 && plainQuestion(left), subject: talk.subject});
  }

  /** 这次管用的是哪几样：先算他要的，再算看得出来多了的。 */
  worked({stuck: {before, asked}}, after) { return [...new Set([...asked, ...changes(before, after).filter(key => !asked.includes(opposite(key)))])].slice(0, WAY_LIMITS.credit); }

  /** 换了讲法，他懂了。 */
  landed(sessionKey, talk, after) {
    const {before, said} = talk.stuck, keys = this.worked(talk, after);
    for (const key of keys) this.vote(sessionKey, {subject: talk.subject, key, topic: talk.topic, sure: true});
    if (keys.length || size(after) < WAY_LIMITS.explained || after === before) return;
    const head = text => [...squeeze(text)].slice(0, WAY_LIMITS.sample).join('');
    this.auto.found(sessionKey, {stuck: said, before: head(before), after: head(after), subject: talk.subject}, 'learning');
  }

  /** 又要了一次，或者这次真管用。sure：亲口立的规矩、真管用的，不用等第二次，删过的也重新记；once：一次就记。text：不在上面那张表里的讲法，整理模型写的那句。 */
  vote(sessionKey, {subject = '', key, text = '', topic = '', sure = false, once = false, said = false}) {
    try {
      const ctx = this.auto.memory.contextForSession(sessionKey), ledger = this.ledger, line = text || textOfWay(key);
      if (!line) return false;
      const at = name => `${name}|${key}`, entry = ledger[at(subject)] || {n: 0}, occasion = hash(`${sessionKey}|${topic}`);
      const live = this.auto.memory.list(ctx, {limit: 500}).records, mine = id => live.find(record => record.id === id && record.source === WAY_SOURCE);
      if (entry.id && !live.some(record => record.id === entry.id)) { entry.id = ''; entry.gone = true; }
      // 哪科都适用的那条被他删了，也一样不再写回来。
      const general = ledger[`|${key}`];
      if (general?.id && !live.some(record => record.id === general.id)) Object.assign(general, {id: '', gone: true});
      if ((entry.gone || general?.gone) && !sure) return false;
      if (general && sure) general.gone = false;
      // 改主意了：反着来的那条让位。
      if (sure) for (const name of new Set([subject, ...(subject ? [] : Object.keys(ledger).filter(id => id.endsWith(`|${opposite(key)}`)).map(id => id.split('|')[0]))])) this.drop(ctx, `${name}|${opposite(key)}`, mine);
      if (said) { this.auto.persist(); return true; }
      if (entry.last !== occasion) entry.n += 1;
      Object.assign(entry, {last: occasion, at: this.auto.now()}, sure ? {gone: false} : {});
      delete ledger[at(subject)];
      ledger[at(subject)] = entry;
      for (const old of Object.keys(ledger).filter(id => !ledger[id].id).slice(0, -WAY_LIMITS.ledger)) delete ledger[old];
      if (sure || once || entry.n > 1) this.write(ctx, {subject, key, line, entry, live, mine});
      this.auto.persist();
      return true;
    } catch { return false; }
  }

  write(ctx, {subject, key, line, entry, live, mine}) {
    const {memory} = this.auto, general = this.ledger[`|${key}`];
    // 已经有了：哪科都适用的那条在，或者他自己写过、碧琪当场存过同一个意思。
    if (subject && general?.id && mine(general.id)) return;
    if (!entry.id && live.some(record => record.source !== WAY_SOURCE && wayOf(key) && wants(record.text).includes(key) && (!subjectOf(record.text) || subjectOf(record.text) === subject))) return;
    // 在另一科也管用过：并成一条，哪科都照这么讲。
    const others = subject ? Object.keys(this.ledger).filter(id => id.endsWith(`|${key}`) && !id.startsWith('|') && id !== `${subject}|${key}` && mine(this.ledger[id].id)) : [];
    const spot = others.length || !subject ? '' : subject, target = spot === subject ? entry : this.ledger[`|${key}`] ||= {n: entry.n, at: entry.at};
    if (!spot) for (const id of Object.keys(this.ledger)) if (id.endsWith(`|${key}`) && !id.startsWith('|')) this.drop(ctx, id, mine, false);
    const words = `${spot ? `讲${spot}` : '哪科都这样讲'}：${line}`;
    if (target.id && mine(target.id)?.text === words.normalize('NFKC')) return;
    const {record} = memory.remember(ctx, {id: target.id || undefined, kind: 'preference', text: words, key: `way:${spot}:${key}`, tags: ['讲法', spot || '通用'], source: WAY_SOURCE});
    target.id = record.id;
    this.auto.stats.ways = (this.auto.stats.ways || 0) + 1;
    for (const old of memory.list(ctx, {limit: 500}).records.filter(row => row.source === WAY_SOURCE && !row.pinned).sort((a, b) => b.updatedAt - a.updatedAt).slice(WAY_LIMITS.keep)) {
      memory.forget(ctx, {id: old.id});
      for (const [id, item] of Object.entries(this.ledger)) if (item.id === old.id) delete this.ledger[id];
    }
  }

  /** 只删碧琪自己写的那份；他在记忆匣里改过的就是他的了。 */
  drop(ctx, id, mine, forget = true) {
    const entry = this.ledger[id];
    if (!entry) return;
    if (entry.id && mine(entry.id)) this.auto.memory.forget(ctx, {id: entry.id});
    if (forget) delete this.ledger[id]; else entry.id = '';
  }

  /** 整理模型看出来的讲法。引得出原话、说得出是哪一次才收；别的类别里混着讲法的也归到这里。返回收了几条和剩下的。 */
  apply(sessionKey, reply, rows, own, {pieces, share}) {
    let saved = 0;
    const rest = [];
    for (const item of Array.isArray(reply.save) ? reply.save : []) {
      const text = squeeze(item?.text), known = wants(text);
      if (item?.kind !== 'way' && !(['preference', 'feedback', 'tone', 'habit'].includes(item?.kind) && known.length)) { rest.push(item); continue; }
      const from = item.from && own.find(entry => entry.id === item.from), quote = squeeze(item.quote), row = quote.length >= 2 ? rows.find(entry => entry.said.includes(quote)) : item.kind !== 'way' && rows.find(entry => wants(entry.said).some(key => known.includes(key)));
      // 他那句里明着要的，说的时候代码就数过了。
      if (row && known.length && known.every(key => wants(row.said).includes(key))) continue;
      if (item.kind !== 'way' && !row) { rest.push(item); continue; }
      if (!from && !row || size(text) < 4 || size(text) > WAY_LIMITS.text || !MANNER.test(text) || STRANGE.test(text) || sensitiveReason(text)) continue;
      const said = row?.said || '', stands = STANDS.test(said);
      if (row && ONLY_NOW.test(said) && !stands) continue;
      // 科目以代码认出来的为准，认不出才听模型的。
      const named = squeeze(item.subject).replace(/^(?:通用|其他|未知|学习)$/, ''), subject = BROAD.test(said) ? '' : (from || row).subject || (/^[\p{Script=Han}A-Za-z ]{1,8}$/u.test(named) ? named : '');
      const topic = from ? 'own' : hash(said), sure = Boolean(from) || stands;
      if (known.length) { for (const key of known.slice(0, WAY_LIMITS.credit)) if (this.vote(sessionKey, {subject, key, topic, sure})) saved += 1; continue; }
      const words = pieces(text), twin = Object.keys(this.ledger).find(id => id.startsWith(`${subject}|=`) && share(pieces(this.ledger[id].text || ''), words) >= 0.6);
      const key = twin ? twin.slice(subject.length + 1) : `=${hash(text)}+`;
      if (this.vote(sessionKey, {subject, key, text, topic, sure, once: true})) { const entry = this.ledger[`${subject}|${key}`]; if (entry) entry.text = text; saved += 1; }
    }
    return {saved, rest};
  }

  /** 放在这条消息旁边：这一科和哪科都适用的几条。一条都没有就不加字。 */
  block(sessionKey) {
    try {
      const {subject = ''} = this.talks.get(sessionKey) || {}, ctx = this.auto.memory.contextForSession(sessionKey);
      const all = this.auto.memory.list(ctx, {limit: 500}).records, rows = all.filter(record => record.source === WAY_SOURCE), of = name => rows.filter(record => record.tags?.[1] === name);
      // 这一科单独要过反着来的（他亲口说、宿主存了原话的也算），就不带哪科都适用的那条。
      const own = subject ? of(subject) : [], keyOf = record => String(record.key).split(':').pop(), told = all.filter(record => saidByUser(record) && [subject, ''].includes(subjectOf(record.text))).flatMap(record => wants(record.text));
      const against = new Set([...own.map(keyOf), ...told].map(opposite)), lines = [...own, ...of('通用').filter(record => !against.has(keyOf(record)))].slice(0, WAY_LIMITS.show).map(record => record.text.replace(/^(?:讲[^:：]{1,8}|哪科都这样讲)[:：]\s*/, ''));
      if (!lines.length) return '';
      return `【怎么讲他才懂${subject ? ` · ${subject}` : ''}】他要过、试过管用的。平常的讲法不变，只按这几条调；这一轮另有要求，听这一轮的。不用提起这几条。\n${lines.map(line => `- ${line}`).join('\n')}`;
    } catch { return ''; }
  }

  clear() { this.ledger = {}; this.talks.clear(); }
}

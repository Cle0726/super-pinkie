import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

// 与 services/mode-architecture/first-person.mjs 同一份规则（测试检查一致），见那里的说明。
// --- first-person rules begin ---
// 这些「我」不是碧琪在说自己。下面三组按可靠程度分开。
// 一直保留：成语、固定说法、复数、系统里的名字、碧琪自己的自我介绍。
const KEEP_WORDS = ['唯我独尊', '唯我獨尊', '尔虞我诈', '爾虞我詐', '卿卿我我', '我行我素', '舍我其谁', '捨我其誰',
  '时不我待', '時不我待', '我见犹怜', '我見猶憐', '依然故我', '我思故我在', '人不犯我', '我不犯人', '你死我活', '你情我愿', '你來我往', '你来我往',
  '非我莫属', '非我莫屬', '非我族类', '非我族類', '物我两忘', '物我兩忘', '有你无我', '舍小我', '成大我', '超越小我', '放下小我',
  '小我[与和]大我', '大我[与和]小我', '不分你我', '分什么你我', '你我他', '(?<![帮给替陪为跟和对让叫看找问谢到等爱想])你我(?=之间|之間|都是|皆|共同|同在|双方|雙方|二人|两人|兩人)',
  '真我风采', '真我風采', '做自己的?真我', '活出真我', '找回真我', '展现真我', '做事忘我', '忘我地',
  '我们', '我們', '我俩', '我倆', '我辈', '我輩', '我(?=[*_]{1,2}[们們俩倆])',
  // 系统和软件里的名字，改了用户就找不到了
  '我的电脑', '我的電腦', '我的文档', '我的文檔', '我的图片', '我的音乐', '我的视频', '我的下载', '我的收藏', '我的订单', '我的訂單', '我的主页', '我的账户', '我的帐户', '我的钱包', '我的关注', '我的云盘',
  '我(?:就|便)?(?:是|叫做?|名叫)碧琪']; // 末项：碧琪的自我介绍本来就说出了名字，原样留着（换了就成「碧琪是碧琪」）
// 这些容易被前后的字碰巧拼出来（版本我、除非我、我执行、我院子），分词上确实是一个词才保留。
// 「我国、我方」这类里的「我」是「我们这边」，不是碧琪自己。
const KEEP_IF_WORD = ['自我', '(?<![别別勿莫]|不要|记得)忘我', '无我', '無我', '敌我', '敵我', '我执', '我執',
  '我国(?!庆)', '我國(?!慶)', '我方(?![案法便向式才面])', '我军', '我軍', '我党', '我黨', '我省(?=[的各内]|[\\s，。；：！？、]|$)', '我市(?=[的各内]|[\\s，。；：！？、]|$)', '我县', '我縣', '我校(?![对验正准])', '我院', '我司', '我局(?![限部])', '我厂', '我廠', '我单位', '我公司'];
const KEEP = new RegExp(KEEP_WORDS.join('|'), 'g');
const KEEP_WORD = new RegExp(KEEP_IF_WORD.join('|'), 'g');
// 「本我、超我」只在聊心理学时是词（「笔记本我带来了」「超我喜欢」不是）。
const TOPIC_WORDS = /本我|超我/g;
const TOPIC = /弗洛伊德|人格|心理学|(?:本我|超我|自我)[与和、，]{1,2}(?:本我|超我|自我)/;
const SEGMENTER = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', {granularity: 'word'}) : null;

const STOP = '\\s，。；：！？、「」『』“”（）()《》';
// 这些地方的字不是碧琪在说自己，原样留着（留着「我」只是不够可爱，换错了会把意思说错）：
// 代码、链接地址、网址；引用行和两条分隔线之间（替用户起草的稿子或转述）；
// 引号和书名号里的话（按钮名、用户原话、歌名书名）；路径和文件名。
const PROTECTED_PARTS = [
  '```[\\s\\S]*?(?:```|(?![\\s\\S]))', '~~~[\\s\\S]*?(?:~~~|(?![\\s\\S]))', '`[^`\\n]*`', '\\]\\([^)\\s]*\\)',
  // 网址后面直接接中文时（「a.com我帮你看」），只有跟在 / = # ? & _ - 后面的中文才算网址的一部分
  'https?:\\/\\/(?:[A-Za-z0-9\\-._~:\\/?#\\[\\]@!$&\'*+,;=%]|(?<=[\\/=#?&_\\-])[^\\x00-\\x7F\\s（），。；：！？、「」]+)+',
  '^[ \\t]*>[^\\n]*',
  '^[ \\t]*(?:-{3,}|\\*{3,}|_{3,})[ \\t]*\\n[\\s\\S]*?\\n[ \\t]*(?:-{3,}|\\*{3,}|_{3,})[ \\t]*$',
  '「[^「」]{0,600}」', '『[^『』]{0,600}』', '“[^“”]{0,600}”', '‘[^‘’]{0,600}’', '(?<![0-9A-Za-z])"(?=[^\\s"])[^"\\n]{0,300}"',
  '《[^《》\\n]{0,100}》',
  // 路径。「和/或」「24/7」「A/B」里的斜杠不算
  `(?:~|\\.{1,2})[\\\\/][^${STOP}]+`,
  `(?<![0-9A-Za-z\\u3400-\\u9fff)）])[\\\\/][^${STOP}]+`,
  `[\\\\/](?=[^${STOP}\\\\/]*[A-Za-z_])[^${STOP}\\\\/]+[\\\\/][^${STOP}]*`,
  `[A-Za-z0-9_.\\-]+[\\\\/]我[^${STOP}]*`,
  `[A-Za-z]:\\\\[^${STOP}]*`,
  // 文件名。「README.md」「Node.js」前面的「我看了」「我觉得」不算
  '我(?:的)?[A-Za-z0-9_\\-]*\\.[A-Za-z][A-Za-z0-9]{0,4}(?![A-Za-z0-9])',
  `我的[^${STOP}/\\\\.在是了把给到和跟里已]{0,24}\\.[A-Za-z][A-Za-z0-9]{0,4}(?![A-Za-z0-9])`,
  `(?<![\\u3400-\\u9fff])我[^${STOP}/\\\\.了把帮给将在是]{0,20}\\.(?:docx?|xlsx?|pptx?|pdf|txt|md|csv|png|jpe?g|gif|mp3|mp4|mov|zip)(?![A-Za-z0-9])`,
  // 「你刚才说：……」冒号后面是别人的原话
  '(?<=(?:你|他|她|对方|老板|老师|妈妈|爸爸|同事|客户|朋友|TA)(?:刚才|之前|昨天|上次)?(?:说|问|写|发来|回|答|讲)(?:的是|道|过|的)?[：:])[^。！？!?\\n]+',
];
const PROTECTED = new RegExp(PROTECTED_PARTS.join('|'), 'gm');
// 话还没说完时（流式输出），没闭合的引号、书名号和单独一条分隔线后面先不动。
// 成对的已经被上面盖住了，还露在外面的就是没闭合的。
const OPENERS = /[「『“《]|(?<![0-9A-Za-z])"|^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm;
// 替用户起草、翻译、举例的句子：冒号后面这一行不动；冒号后面直接换行的，下一段不动。
const SAY_FOR_USER = /(?:(?:回复?|发给?|写给?|说给?)(?:他|她|TA|ta|对方|老板|老师|妈妈|爸爸|同事|客户)(?:说)?(?:的(?:话|消息|短信|内容|版本))?|(?:可以|建议)你?这[样么](?:回|说|发|写)|这[样么](?:回|发)|(?:帮你|给你)(?:写|改|拟)了?一?(?:条|版|段|封)[^：:\n]{0,8}|参考(?:回复|版本|写法|话术)|回复(?:模板|示例)|草稿|文案|话术|译文|翻译(?:过来)?(?:就是|是)?|意思是|例句|例[0-9一二三四五]|造句|范文|范例|模板|参考答案|原文|原句|(?:可以|建议)?改(?:成|为)|(?:修改|润色|优化)(?:后|版)|版本[一二三四1-4A-D]|拟了?一?(?:条|版|段))(?:如下)?[：:]/;
// 这类开头后面常常是碧琪自己的话，只有冒号后面直接换行时才把下一段当稿子
const DRAFT_BELOW = /(?:(?:写|改|拟)(?:好|完)了?|(?:润色|优化|修改|翻译)了?(?:一下|好了?)?|(?:写|改|拟)了[一二两三几]?(?:条|版|段|封|个版本)[^：:\n]{0,8}|可以这[样么](?:写|说|回|发)?|(?:草稿|内容|文案|邮件|短信|消息|请假条|申请书|朋友圈|开场白|自我介绍)(?:如下|是这样)?)[：:][ \t*]*$/;
// 剧本和对话里的台词是角色在说话
const DIALOGUE = /^[ \t]*(?:\*\*)?(?:小[明红华刚丽美王李张]|妈妈|爸爸|老师|同学|客户|顾客|店员|服务员|面试官|主持人|旁白|男生?|女生?|甲|乙|丙|[AB])(?:\*\*)?[ \t]*[：:]/;
// 书信、请假条：从称呼行到落款不动
const SALUTATION = /^[ \t]*(?:\*\*)?(?:(?:尊敬的|敬爱的)[^，,。：:\n]{1,14}[：:，,]|亲爱的[^，,。：:\n]{1,12}[：:]|[^，,。：:\s问找跟给告和对向请]{0,4}(?:老师|经理|主管|领导|总监|主任|校长|院长|辅导员|同学们|爸爸|妈妈|爸妈)(?:您好|好)?[：:]|您好[：:])(?:\*\*)?[ \t]*$/;
const SIGNOFF = /^[ \t]*(?:此致|敬礼|祝好|顺祝|敬上|落款|(?:学生|员工|申请人|请假人)[：:]|——)/;
const BACK_TO_USER = /碧琪|你看|要不要|需要(?:我|碧琪)|可以改|帮你|如果(?:你|需要)|要改|语气/;
// 这一行是在替用户写自我介绍（「大家好，我叫小王」「我是一名设计师」），整行不动。
// 「我叫你起床」「我是一位很懂你的小马」是碧琪自己说话，照换。
const SPOKEN_FOR_USER = /(?:大家(?:好|下午好|晚上好|早上好)|各位[^，。！!\n]{0,8}好|尊敬的[^，。\n]{0,12}|(?:面试官|老师|阿姨|叔叔)[^，。\n]{0,4}好)[^\n]{0,30}?(?:我叫|我是)(?!碧琪)|我叫(?!碧琪)(?![你他她它您个了醒一上来來过過人车車外起出回得着著住做停喊到去大的])[^，。！？!?,.\s]{1,4}(?=[，,。.！!]|[ \t]*$|今年)|我是(?:一名|一位|一个)[^，。！？!?\n]{0,12}(?:师|師|生|员|員|者|经理|主播|博主|爱好者)(?![\u3400-\u9fff])|我是来自[^，。！？!?\n]{0,16}(?:大学|学院|学校|公司|部门|专业|班级|省|市|县)/;

// 同一句话里已经说过一次「碧琪」，逗号后面紧跟着的主语「我」就省掉：
// 「我看了一下，我觉得可以」读成「碧琪看了一下，觉得可以」，不是一句里连着两三个「碧琪」。
// 只在上一个分句的主语也是碧琪时才省：「我问了老板，老板回复，我下周出差」省了就换了人。
const SENTENCE_END = '。！？!?；;';
const OTHER_PERSON = '你您他她它';
const NOT_SUBJECT = '的们們这這那俩倆';
const LEAD_IN = /^(?:[ \t\-*#>+•]|\d+[.)、])*(?:(?:好的?|好呀|好嘞|嗯+|那么?|然后|所以|另外|现在|接下来|刚才|刚刚|先|再|也|这就|马上)[ \t]*)*(?:\*\*)?$/;

// 返回要改哪些字：[{at, to}]，at 是那个「我」在原文里的位置。
function planFirstPerson(value, options = {}) {
  if (typeof value !== 'string' || !value.includes('我')) return [];
  const masked = new Uint8Array(value.length);
  const mask = (from, to) => masked.fill(1, from, to);
  for (const match of value.matchAll(PROTECTED)) mask(match.index, match.index + match[0].length);
  if (options.partial) {
    for (const open of value.matchAll(OPENERS)) if (!masked[open.index]) { mask(open.index, value.length); break; }
  }
  const edits = [];
  let offset = 0;
  // draft：称呼行之后；signed：落款之后；below：冒号后面换行的那一段
  let draft = false, signed = false, below = 0, blank = false;
  for (const line of value.split('\n')) {
    const start = offset;
    offset += line.length + 1;
    const empty = !line.trim();
    if (draft) {
      if (signed ? (!empty && (line.trim().length > 20 || BACK_TO_USER.test(line))) : (blank && !empty && BACK_TO_USER.test(line))) {
        draft = false; signed = false;
      } else {
        if (SIGNOFF.test(line)) signed = true;
        blank = empty;
        continue;
      }
    }
    // 整行都在代码、引号这些不动的地方里：不拿它当称呼或稿子开头；冒号后面接的就是它时，稿子已经自带标记
    const lead = line.length - line.trimStart().length;
    if (!empty && masked.subarray(start + lead, start + lead + line.trim().length).every(Boolean)) {
      if (below === 1) below = 0;
      continue;
    }
    if (SALUTATION.test(line)) { draft = true; signed = false; blank = false; below = 0; continue; }
    if (below) {
      if (!empty) { below = 2; continue; }
      if (below === 2) below = 0;
      continue;
    }
    if (DRAFT_BELOW.test(line)) below = 1;
    const marker = SAY_FOR_USER.exec(line);
    if (marker) {
      const end = marker.index + marker[0].length;
      if (line.slice(end).replace(/[\s*]/g, '')) mask(start + end, start + line.length);
      else below = 1;
    }
    if (!line.includes('我') || SPOKEN_FOR_USER.test(line) || DIALOGUE.test(line)) continue;
    planLine(line, start, masked, edits);
  }
  if (options.partial && value.endsWith('我')) return edits.filter((edit) => edit.at !== value.length - 1);
  return edits;
}

function planLine(line, offset, masked, edits) {
  const boundaries = new Set([line.length]);
  if (SEGMENTER) for (const part of SEGMENTER.segment(line)) boundaries.add(part.index);
  const kept = new Map();
  for (const match of line.matchAll(KEEP)) kept.set(match.index, match[0]);
  for (const match of line.matchAll(KEEP_WORD)) {
    const end = match.index + match[0].length;
    if (!SEGMENTER || (boundaries.has(match.index) && boundaries.has(end))) kept.set(match.index, match[0]);
  }
  if (TOPIC.test(line)) for (const match of line.matchAll(TOPIC_WORDS)) kept.set(match.index, match[0]);
  let said = false, self = false, previousSelf = false, clause = 0;
  for (let i = 0; i < line.length; i += 1) {
    const word = kept.get(i);
    if (word) {
      if (word.endsWith('碧琪')) { said = true; self = true; }
      i += word.length - 1;
      continue;
    }
    const ch = line[i];
    if (ch !== '我' || masked[offset + i]) {
      if ('，,'.includes(ch)) { previousSelf = self; self = false; clause = i + 1; }
      else if (SENTENCE_END.includes(ch)) { said = false; self = false; previousSelf = false; clause = i + 1; }
      else if (OTHER_PERSON.includes(ch) && !masked[offset + i]) { said = false; previousSelf = false; }
      continue;
    }
    const next = line[i + 1] || '';
    const subject = Boolean(next) && !NOT_SUBJECT.includes(next);
    if (said && subject && previousSelf && clause > 0 && !line.slice(clause, i).trim()) {
      edits.push({at: offset + i, to: ''});
      self = true;
      continue;
    }
    edits.push({at: offset + i, to: '碧琪'});
    if (subject) {
      said = true;
      if (LEAD_IN.test(line.slice(clause, i))) self = true;
    }
  }
}

function applyFirstPerson(value, edits) {
  let out = '', last = 0;
  for (const {at, to} of edits) {
    out += value.slice(last, at) + to;
    last = at + 1;
  }
  return out + value.slice(last);
}

function renderFirstPerson(value) {
  if (typeof value !== 'string' || !value.includes('我')) return value;
  return applyFirstPerson(value, planFirstPerson(value));
}
// --- first-person rules end ---
const replaceFirstPerson = renderFirstPerson;

// 碧琪用发消息工具替用户往别处发的话（「帮我跟张三说我明天到」）是用户在说话，不能换。
// message_sending 分不出是不是代发，所以在工具调用时记下发往别处的正文，和当时所在的会话。
const SENT_TEXT_KEYS = ['message', 'caption', 'text', 'content', 'SendMessage'];
const SENT_TO_KEYS = ['target', 'targets', 'to', 'channelId'];
const bareId = value => String(value ?? '').trim().toLowerCase().replace(/^(?:[a-z][a-z-]*:)+/, '');
function createOutbox() {
  const outgoing = [];
  return {
    note(event, ctx) {
      if (event?.toolName !== 'message') return;
      const params = event.params || {};
      const here = bareId(ctx?.channelId);
      const current = new Set([here, ...String(ctx?.sessionKey || '').toLowerCase().split(':')].filter(Boolean));
      const targets = SENT_TO_KEYS.flatMap(key => params[key] ?? []).map(bareId).filter(Boolean);
      // 没写发给谁、或写的就是当前会话：是碧琪在跟用户说话，照换
      if (params.action !== 'broadcast' && targets.every(target => current.has(target))) return;
      for (const key of SENT_TEXT_KEYS) {
        const text = typeof params[key] === 'string' ? params[key].trim() : '';
        if (text.includes('我')) outgoing.push({text, here, until: Date.now() + 10 * 60_000});
      }
      outgoing.splice(0, outgoing.length - 50);
    },
    // 长消息会被切段、前后会被加东西，所以按包含关系认；发回当前会话的回复不算
    holds(event) {
      const text = String(event?.content ?? '').trim();
      if (!text) return false;
      const to = bareId(event.to);
      return outgoing.some(sent => sent.until > Date.now() && !(to && to === sent.here)
        && (text === sent.text || (sent.text.length >= 4 && text.includes(sent.text))
          || (text.length >= 4 && sent.text.includes(text))));
    },
  };
}
const isMetre = (event, ctx) => ctx?.agentId === "metre"
  || String(ctx?.sessionKey || event?.sessionKey || "").startsWith("agent:metre:");

export default definePluginEntry({
  id: "pinkie-first-person-renderer",
  name: "Pinkie First-Person Renderer",
  register(api) {
    const outbox = createOutbox();
    // 优先级放最低：等别的插件改完参数再记
    api.on("before_tool_call", (event, ctx) => { outbox.note(event, ctx); }, { priority: -30000 });

    api.on(
      "message_sending",
      async (event, ctx) => isMetre(event, ctx) || outbox.holds(event)
        ? undefined
        : ({ content: replaceFirstPerson(event.content) }),
      { priority: 1000 },
    );

    api.on(
      "reply_payload_sending",
      async (event, ctx) => {
        if (isMetre(event, ctx)) return;
        const payload = event.payload;
        if (!payload || typeof payload !== "object") return;

        return {
          payload: {
            ...payload,
            text: replaceFirstPerson(payload.text),
            content: replaceFirstPerson(payload.content),
            caption: replaceFirstPerson(payload.caption),
          },
        };
      },
      { priority: 1000 },
    );
  },
});

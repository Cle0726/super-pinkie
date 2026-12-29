// 碧琪主动提问：给用户一张带 2–4 个选项的提问卡。
//
// 这个工具不阻塞等待。它把问题写进工具结果后立即返回，模型随即结束本轮；
// 用户在聊天页点选后，选择作为下一条普通消息发回来。这样提问不会让一轮
// 运行长时间挂起，也不会被看门狗当成“中断”而自动续跑。
//
// 工具结果以 ASK_MARKER + JSON 开头：网关的 chat.history 会去掉工具调用参数，
// 但保留工具结果，刷新后聊天页仍能从这里还原还没回答的提问卡。

export const ASK_USER_TOOL = 'ask_user';
export const ASK_MARKER = '[[PINKIE_ASK_V1]]';
export const ASK_ANSWER_PREFIX = '【回答碧琪的提问】', ASK_ANSWER_PREFIX_METRE = '【回答提问】';

const MAX_QUESTION = 400;
const MAX_HEADER = 12;
const MAX_LABEL = 40;
const MAX_DESCRIPTION = 160;

export const ASK_USER_RULES = `
【主动提问】
- 需要用户在几个明确方向里拍板（方案取舍、范围、风格、要不要做有风险或不可撤销的操作），或缺少一个关键偏好、猜错了要大返工时，调用 ask_user，给一个问题和 2–4 个选项，每个选项附一句说明利弊；推荐的放第一个，并在标签后写“（推荐）”。不要在正文里列选项让用户手打。
- 能从项目、记录或常识自己判断的事不要问；风格、范围、小细节能按合理默认值先做出第一版的，先做出来给对方改，不在开工前问。一次只问真正卡住的那一件事。选项互斥；确实需要多选时设 multi_select。用户总能选“其他”自己写，不用为此加选项。
- 调用 ask_user 后本轮就此停下：最多再说一句“选好我就接着做”，不要继续调用工具，也不要替用户假设答案。用户的选择会以“${ASK_ANSWER_PREFIX}”开头作为下一条消息发来，收到后按选择继续原来的任务。
`.trim();

const clean = (value, limit) => String(value ?? '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, limit);

const delegated = /(?:直接|一口气|一次性|自行|自己)(?:给我|帮我|把它)?(?:做完|做到底|完成|出片|交付|搞定|全部做|做吧)|(?:别|不用|不要|无需|不必)(?:再|一直|来)?(?:问|确认|等我)|你(?:来|自己)?(?:决定|做主|定吧|定了|看着办|全权负责)|^你定[。！!]?$/;
const answering = /^【回答(?:碧琪的)?提问】/;
const automatic = '【创作授权】用户让你直接做完。不要再为风格、脚本、分镜或样片调用 ask_user 或等点头；自行选方向、制作、复查、修正到交付。付费、对外发布、不可逆操作仍须独立授权。';

export function delegatedPreference(brief,params) {
  if (!brief?.auto || Date.now()-brief.at>=3600000) return false;
  const question = [params?.header,params?.question].join(' ');
  if (/付费|费用|预算|扣费|收费|付款|金额|元|额度|公开|外发|发布|联网|云端|下载|上传|删除|覆盖|隐私|权限|授权|版权|不可逆|订单|账号|敏感|确认发送/.test(JSON.stringify(params))) return false;
  return /创作方向|创意方向|节奏|风格|画风|配色|构图|运镜|脚本|分镜|配乐|画幅|样片|字体|色调|转场|机位|旁白|字幕/.test(question);
}

// Only a short-lived, per-thread creative brief can be resumed by a card result.
// Never treat a later unrelated request as consent or as a reply to this brief.
export function creativeTurn(memory, key, text, {video = false, edit = false} = {}) {
  if (!key || !text || key.includes(':subagent:')) return {};
  const last = memory.get(key);
  const recent = last && Date.now()-last.at < 3600000;
  const answer = answering.test(text);
  const direct = (delegated.test(text) || /(?:你定|你看着办|直接做)[吧。！!，,\s]*$/.test(text)) &&
    !/(?:别|不要|不用)直接做|(?:先问我|先确认|先让我看)/.test(text);
  const follow = recent && ((answer && (last.asked || last.choice===text)) ||
    /^(?:好[，, ]*)?(?:继续|直接做完|你定|按这个做|按你推荐的|不用问了|别问了|不用问了[，, ]*直接做完)[吧。!！\s]*$/.test(text));
  if (follow) {
    last.auto ||= direct;
    if (answer) last.choice = text.slice(0,600);
    last.asked = false;
    return {prompt:last.request+'\n'+(last.choice || text), hint:last.auto ? automatic :
      '【创作方向已确认】沿用这次选择继续原任务，不重复问题。还有足以改变整个方案的缺口才再问一个。'};
  }
  if (answer) return {};
  if (text !== last?.request) memory.delete(key);
  const fresh = /(?:做|制作|设计|写|画|创作|生成|拍|剪|来|出)(?:一|个|点|张|段|条|份|支|部|款|些|组|套|篇|幅|首|本|视频|动画|海报|宣传片|品牌|产品|短片|短视频|故事|插画|logo)/i.test(text);
  const writing = /故事|短剧|文案|小说|剧本|广告词|歌词/.test(text);
  const creative = video || writing || /海报|封面|插画|画册|品牌形象|LOGO|创意方案|宣传页|宣传片|动画|短片|概念图|壁纸|张图|幅画|图标|绘本/i.test(text);
  if (!creative || edit || /^(?:如何|怎么|什么是|讲讲)|(?:修复|改一下|上一版|上一条|照原样|已有素材|只改|剪掉|翻译|润色|视频播放器|上传功能)/.test(text)) return {};
  if (!fresh && !direct) return {};
  const slot = {request:text.slice(0,2000),at:Date.now(),auto:direct};
  if (memory.size >= 128) memory.delete(memory.keys().next().value);
  memory.set(key,slot);
  if (direct) return {hint:automatic};
  if (text.length > 85 || /(?:沿用|照着|按照|按照上次|参考图|按上次|按这|继续|用这段|给这段|明确指定)/.test(text)) return {};
  const choices = writing && !video
    ? [['场景切入（推荐）','用一个具体动作开场，让读者代入。'],['先抛悬念','先给反常结果，再倒叙揭开原因。'],['直入主题','第一句讲清重点，篇幅更紧凑。']]
    : video
    ? [['电影叙事（推荐）','从一个细节切入，用跟拍和场景变化讲出转折。'],['节奏冲击','用动作落点、机位切换和重拍制造爆发力。'],['产品特写','用材质、灯光和环绕镜头突出卖点。']]
    : [['克制留白（推荐）','突出一个主体，适合高端品牌。'],['鲜明有力','强对比、大尺度，适合快速吸引注意。'],['温暖叙事','把内容放进具体生活场景，强调亲近感。']];
  const style = /电影感|写实|纪实|赛博|极简|复古|水墨|插画风|黏土|治愈|黑金|未来感|风格[：:]|暗调|科技感|手绘|水彩|黑白|卡通/.test(text);
  const purpose = /给.{1,10}看|抖音|小红书|电商|发布会|科普|新品|宣传|广告|带货|招聘|开业|教学|演示|品牌|纪念|产品/.test(text);
  const specific = /(?:\d+\s*(?:秒|分钟|s\b|分半)|横屏|竖屏|16:9|9:16|运镜|分镜|卡点|建模|脚本|字幕|配音|三维|3d|remotion|manim|blender)/i.test(text);
  if ((style && (purpose || specific)) || (specific && purpose && (text.length >= 20 || /抖音|小红书|电商|发布会/.test(text)))) return {};
  const needSubject = /^(?:请|想|帮我|给我|我想|能不能|麻烦|做|制作|来|一|个|条|段|支|短|部|好看|高级|的|视频|动画|海报|封面|插画|短片|吧|。|！|\s)+$/.test(text);
  const question = needSubject ? '这次最想让观众记住什么？' :
    style ? '这次想重点表现什么？' : video ? '你想让观众先感受到哪种节奏和画面？' : writing ? '你更喜欢哪种开场？' : '这件作品更想传递哪种感觉？';
  const options = (needSubject || style ? [
    ['产品或品牌（推荐）','突出一个具体卖点，适合推广。'],['人物故事','围绕人物的选择与变化，适合引发共鸣。'],['知识或观点','用场景和对比把一件事讲清楚。'],
  ] : choices).map(([label,description])=>({label,description}));
  slot.asked = true;
  const params = {header:'创作方向',question,options};
  return {ask:params,hint:'【创作起步】当前缺少决定方向的信息。先检查上文，已明确的不要再问；否则第一步只调用 ask_user，选项应紧扣本题，可用：'+JSON.stringify(params)+'。等用户回答再制作，别先装工具、建工程或渲染。'};
}

/** Validate and normalize the model's arguments; throws a Chinese message the model can act on. */
export function normalizeAskParams(params = {}) {
  const question = clean(params.question, MAX_QUESTION);
  if (!question) throw new Error('ask_user 需要 question：用一句话写清要用户决定什么');
  const raw = Array.isArray(params.options) ? params.options : [];
  const options = raw.map((option) => (typeof option === 'string'
    ? {label: clean(option, MAX_LABEL), description: ''}
    : {label: clean(option?.label, MAX_LABEL), description: clean(option?.description, MAX_DESCRIPTION)}))
    .filter((option) => option.label);
  const labels = new Set(options.map((option) => option.label));
  if (options.length < 2 || options.length > 4) throw new Error('ask_user 需要 2–4 个选项');
  if (labels.size !== options.length) throw new Error('ask_user 的选项标签不能重复');
  return {
    question,
    header: clean(params.header, MAX_HEADER),
    options,
    multiSelect: params.multi_select === true || params.multiSelect === true,
  };
}

export function askToolResultText(record) {
  return `${ASK_MARKER}${JSON.stringify(record)}\n已把问题展示给用户，正在等用户选择。本轮到此为止：不要继续调用工具，也不要替用户假设答案；用户的选择会作为下一条消息发来。`;
}

/** Parse a stored ask_user tool result back into its question card. */
export function parseAskToolResult(text = '') {
  const value = String(text || '');
  const start = value.indexOf(ASK_MARKER);
  if (start < 0) return null;
  const body = value.slice(start + ASK_MARKER.length).split('\n')[0];
  try {
    const record = JSON.parse(body);
    return record && typeof record.question === 'string' && Array.isArray(record.options) ? record : null;
  } catch {
    return null;
  }
}

export function createAskUserTool() {
  return {
    name: ASK_USER_TOOL,
    label: '向你提问',
    description: '需要用户在几个明确方案中拍板、或缺少一个关键偏好时调用：在聊天页弹出一张提问卡，给 2–4 个可点选的选项（用户也可以选“其他”自己写）。调用后本轮立即结束，等用户的选择作为下一条消息发来。不要用正文列选项代替。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        question: {type: 'string', description: '要用户决定的问题，一句话，以问号结尾'},
        header: {type: 'string', description: '可选，2–6 个字的小标题，例如“方案”“范围”'},
        options: {
          type: 'array', minItems: 2, maxItems: 4,
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              label: {type: 'string', description: '1–8 个字的选项名；推荐项放第一个并在后面写“（推荐）”'},
              description: {type: 'string', description: '一句话说明选这个会怎样、利弊是什么'},
            },
            required: ['label'],
          },
        },
        multi_select: {type: 'boolean', description: '选项可以同时选多个时设为 true'},
      },
      required: ['question', 'options'],
    },
    async execute(toolCallId, params = {}) {
      try {
        const record = {id: String(toolCallId || ''), ...normalizeAskParams(params)};
        return {content: [{type: 'text', text: askToolResultText(record)}], details: record, isError: false};
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {content: [{type: 'text', text: message}], details: {error: message}, isError: true};
      }
    },
  };
}

const isAskName = (name) => String(name || '') === ASK_USER_TOOL;
const messageOf = (entry) => (entry?.message && typeof entry.message === 'object' ? entry.message : entry);

/**
 * True when a transcript tail ends with a successful ask_user call: the turn
 * is deliberately waiting for the user, not an interrupted tool lane.
 */
export function endsWithUserQuestion(messages = []) {
  const tail = (Array.isArray(messages) ? messages.slice(-8) : []).map(messageOf).filter(Boolean);
  const last = tail.at(-1);
  if (!last) return false;
  if (/^(?:toolResult|tool_result|tool)$/i.test(String(last.role || ''))) {
    if (!isAskName(last.toolName || last.tool_name || last.name)) return false;
    return last.isError !== true;
  }
  if (String(last.role || '') !== 'assistant') return false;
  const parts = Array.isArray(last.content) ? last.content : [];
  return parts.some((part) => /^tool_?(?:call|use)$/i.test(String(part?.type || '').replace(/[-\s]/g, '_')) && isAskName(part?.name))
    && !parts.some((part) => /^tool_?(?:call|use)$/i.test(String(part?.type || '').replace(/[-\s]/g, '_')) && !isAskName(part?.name));
}

// Metre 看到的工具说明不叫「先生」「碧琪」（PLAN F5 答复里记的小事）：工具定义里的说明文字换成中性说法。
// 只改给模型看的 description / label，参数名和行为不变；别的模式原样返回。
export function metreWording(tool, sessionKey = '') {
  if (!tool || !String(sessionKey || '').startsWith('agent:metre:')) return tool;
  const plain = text => String(text).replace(/碧琪自带的/g, 'App 自带的').replace(/先生/g, '用户').replace(/碧琪/g, '你');
  const walk = value => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [key, (key === 'description' || key === 'label') && typeof item === 'string' ? plain(item) : walk(item)]));
  };
  const {execute, ...rest} = tool;
  return {...walk(rest), ...(execute ? {execute} : {})};
}

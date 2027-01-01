import {pcDuetEnabled} from './pc-duet.mjs';
// 手机端电脑操控的可复用自适应流程库与直接执行、只回结果的指导。
// 不写死屏幕像素坐标，而是按目标软件/网页、控件识别、批量步骤与结果核验组织流程；
// 同时把这台电脑上通过 computer_flow save_flow 存下来的真实流程暴露给手机端（pinkie.phone.playbooks.list）。
import {declinesControl, controlPlan, PARALLEL_NOTICE} from './parallel-control.mjs';
import {FlowStore} from './desk.mjs';
import {fileTaskHint} from './desktop-files.mjs';

export const BUILTIN_PHONE_PLAYBOOKS = Object.freeze([
  {
    id: 'qq-unread',
    title: 'QQ 未读与回复',
    subtitle: '核对未读、@我与截止时间，按优先级汇总',
    icon: 'forum',
    draft: '查看电脑上的 QQ，汇总未读消息，标出提到我、有截止时间和需要回复的内容；按我的授权设置决定先拟回复还是直接回复并核验结果。',
    match: /qq(?!\s*(?:邮箱|邮件|mail))|QQ群消息/i,
    steps: [
      '直接定位 QQ 窗口（Windows 优先 computer get_window_state/run_steps，或 computer_flow 查已存 QQ 流程）。',
      '核对当前登录账号和未读会话列表，按提及/截止时间/普通归类，只回核对结果。',
      '只有用户明确要求发送回复时才执行，单纯查看、整理或拟稿不发送。发送时：未开完全授权先给草稿或确认卡；已开完全授权直接发送，发完回读会话气泡确认发出成功。',
    ],
  },
  {
    id: 'xuexitong-tasks',
    title: '学习通任务点与考试',
    subtitle: '复用已登录内置浏览器核查任务点与测验',
    icon: 'school',
    draft: '先用保留登录态的浏览器检查学习通里的未完成任务点、作业和考试截止时间，能自动推进的直接推进，遇到验证码或需要我确认提交时停下提醒我。',
    match: /学习通|超星|任务点|网课|章节测验|考试/i,
    steps: [
      '优先使用保留网站登录态的 app_browser 打开学习通，不要清空登录或切去重登。',
      '一次性核查待办课程、未完成任务点与作业/考试截止时间，按授权推进并汇总结果。',
      '需要验证码、人脸识别或账号登录时立即停下请用户在手机接管输入；完成后回查任务点绿色状态确认。',
    ],
  },
  {
    id: 'competition-submit',
    title: '作品核对与邮箱提交',
    subtitle: '对照要求核对成品、附件并提交确认',
    icon: 'fact_check',
    draft: '对照比赛或作业要求核对我的作品、文件名和附件是否齐备，列出遗漏；齐备后按我的授权设置拟好或直接通过邮箱提交，并回查发件箱确认。',
    match: /(?:提交|投稿|发出|发送|发到|寄出).{0,24}(?:比赛|参赛|作品|邮箱|稿件)|(?:比赛|参赛|作品|稿件).{0,24}(?:提交|投稿|发出|发送|发到|寄出|发送至)|投稿/i,
    steps: [
      '先核对目标目录的成品文件、命名规范、大小与要求清单，缺漏直接指出。',
      '如明确要求拟邮件或发送，打开保留登录态的邮箱页面（优先 app_browser）或桌面邮件客户端，一次填完收件人、主题、正文与附件。',
      '仅当用户要求发送时，核对收件人、文件版本与已有发送记录，按授权状态确认或直接发送。「已发送」只证明已发出，没有回执不说已送达，状态不明不重复发送。',
    ],
  },
  {
    id: 'mail-triage',
    title: '邮件待办整理',
    subtitle: '按截止时间排好今天需要处理的邮件',
    icon: 'mail',
    draft: '检查我电脑上的邮箱，把今天需要处理的邮件按截止时间排好，列出发件人、要做的事和关键原话。',
    match: /邮件|邮箱|收件箱|发件箱/i,
    steps: [
      '优先用保留登录态的 app_browser 打开常用邮箱或桌面邮箱软件，读取未读与近期重要邮件。',
      '提取发件人、主题、截止时间与行动项，按紧急程度排序回报。',
    ],
  },
  {
    id: 'today-plan',
    title: '今日课表与安排',
    subtitle: '合并课表、通知与截止时间排好日程',
    icon: 'calendar',
    draft: '把今天的课表（含调课和教室）、待办通知和截止时间合在一起，给我一份按时间排序的安排。',
    match: /课表|下节课|今日安排|今天.*安排|日程/i,
    steps: [
      '先调 school_timetable 查今天与明天的真实课程、调课和教室，再结合电脑通知/待办按时间排序。',
    ],
  },
  {
    id: 'downloads-tidy',
    title: '整理下载文件夹',
    subtitle: '按项目与文件类型分类，先给方案防误删',
    icon: 'folder',
    draft: '扫描我电脑的下载文件夹，按项目和文件类型给出整理分类方案与疑似重复项；确认或完全授权后再执行移动。',
    match: /整理下载|下载文件夹|清理下载/i,
    steps: [
      '用单条命令一次性扫描下载目录的文件名、类型、大小与重复项，先给出清晰归类方案。',
      '移动或清理完成后回报变动汇总，绝不悄悄永久删除未确认文件。',
    ],
  },
]);

const COMPUTER_ACTION_INTENT = /(?:操作|操控|控制)(?:一下)?(?:我的)?(?:电脑|软件|桌面|应用)|qq|微信|学习通|超星|教务|邮箱|邮件|提交作品|比赛|整理下载|打开.{0,10}(?:软件|网页|浏览器|应用)/i;

export function listPhonePlaybooks({store = new FlowStore(), platform = process.platform} = {}) {
  let saved = [];
  try {
    saved = store.list({platform}).filter(flow => !flow.review&&flow.fails < (platform==='win32'?3:5)).slice(0, 30);
  } catch {}
  const builtin = BUILTIN_PHONE_PLAYBOOKS.map(({id, title, subtitle, icon, draft}) => ({
    id,
    kind: 'builtin',
    title,
    subtitle,
    icon,
    draft,
    vars: [],
    runs: 0,
  }));
  const custom = saved.map(flow => ({
    id: `flow:${flow.name}`,
    kind: 'saved',
    title: flow.name,
    subtitle: flow.note || `已存 ${flow.steps} 步流程${flow.runs > 0 ? ` · 成功 ${flow.runs} 次` : ''}`,
    icon: 'bolt',
    draft: flow.vars.length
      ? `用已存流程「${flow.name}」执行，参数（${flow.vars.join('、')}）：`
      : `直接用电脑上已存的流程「${flow.name}」帮我执行，边做边告诉我进度。`,
    vars: flow.vars,
    runs: flow.runs,
  }));
  return {playbooks: [...builtin, ...custom], savedCount: custom.length};
}

// 用户在手机小屏看进度：普通问答直接给结论，要动手查资料/操作电脑时先用一句极短的回复告知正在处理并维护计划表。
export function phoneReplyRules() {
  return [
    '【手机回答】屏幕小，用户多半在路上看。先想清楚，再只写用户需要的那部分。',
    '- 第一句就是结论或结果。一般 1–3 句说完；确实有几件并列的事，最多 5 条，每条一行。',
    '- 需要调工具、查资料或操作电脑时，先简短回一句告诉用户正在查/做什么，再立刻调工具执行；两步以上的活同时调 plan_update 维护工作计划，并在 pinkieStatus 写清当前步骤，避免手机端长时间空白干等。',
    '- 不写：思考过程、试过又放弃的办法、复述问题、重复的总结、客套结尾。',
    '- 不用大标题、超过两列的表格和层层嵌套的列表。内容多就先给要点，做成文件或等用户追问再展开。',
    '- 这些必须说，不为了短而省：没做成的、没核实的、有风险的、要用户自己动手或做决定的。',
    '- 用户要文章、代码、教程，明说要详细，或设置了回复风格时，按用户的来。',
  ].join('\n');
}

export function phonePlaybookBlock(prompt = '', {isPhone = false, mode = '', store = new FlowStore(), platform = process.platform, profile} = {}) {
  if (!isPhone || declinesControl(prompt)) return '';
  const files=fileTaskHint(prompt,platform);
  if(files)return files+'直接调用工具开工。需要用户确认时用原确认卡，做完只回一次结果。';
  if(mode==='none')return '';
  const text = String(prompt || '');
  const matched = BUILTIN_PHONE_PLAYBOOKS.find(item => item.match.test(text));
  const fileTask = /(?:统计|列出|扫描|整理|查找|对比|比较|汇总).{0,20}(?:文件夹|目录|下载文件|本地文件|日志文件)|(?:文件夹|目录|本地文件).{0,15}(?:统计|列出|查找|汇总)/.test(text) || matched?.id === 'downloads-tidy';
  const web = /(?:打开|查看|搜索|查一下|访问|核对|检索|登录|填写|点击|下载|上传|整理|导出|查询|帮我|去|进入|操作|比较|查找|浏览一下)/.test(text) &&
    /https?:\/\/|网页|网站|浏览器|网页版|网盘|在线文档|在线表格|打开.{0,12}官网/i.test(text);
  const office = /(?:excel|word|powerpoint|wps|pptx?|xlsx?|docx?|pdf|表格|演示文稿|简报|幻灯片)/i.test(text) &&
    /生成|另存|保存|导出|填写|整理|修改|打开|制作|汇总|写入|转成|做一|做个|分析|统计|提取/.test(text);
  const plan = controlPlan(text,platform,profile);
  const hint = plan?.hint || '';
  // Never attach saved workflows or generic Office writes to an inspection.
  if(plan?.inspection || plan?.dedicated || plan?.kind==='mixed')
    return ['【手机远程操控 · 直接执行】',hint,
      '直接调用工具开工，做完只回一次结果，未确认的说清楚，不擅自补做写入动作。'].join('\n');
  const browserOnly=plan?.kind==='web';
  const actionLike = hint || web || office || fileTask || COMPUTER_ACTION_INTENT.test(text) || Boolean(matched);
  if (!actionLike && !/(?:已存|使用|执行)流程/.test(text)) return '';

  const lines = [];
  lines.push(
    '【手机远程操控 · 直接执行】',
    ...(hint ? [hint] : pcDuetEnabled() && platform==='win32' && !web && !fileTask ? [PARALLEL_NOTICE] : []),
    '- 收到任务先用一句极短的话回用户正在做什么，立刻直接调用工具开工；两步以上用 plan_update 更新手机端计划表，并在 pinkieStatus 写清当前步骤。做完汇总一次最终结果；中途需要用户决定、接管或动手时及时说明。',
    web || browserOnly
      ? '- 网页任务默认 app_browser，沿用现有登录态。不另开系统浏览器、不重复开页。遇到系统文件框或缺少能力，先说明卡点，不擅自改用桌面。'
      : fileTask
      ? '- 本地文件优先用现有文件工具或授权范围内的只读命令，一次汇总必要字段，不逐个打开窗口或截图。写入、移动、删除与只读查询分开，遵守授权。'
      : platform !== 'win32'
      ? '- 网页优先 app_browser；原生应用优先 computer_flow 的窗口与控件动作，复用已核对的流程，合并可确定的步骤。'
      : '- 复用匹配且已核对账号和参数的 computer_flow；网页优先 app_browser。Windows 原生控件优先 computer：已知唯一完整标题可用 get_window_state {window_title} 直接读取控件，确定的动作合并 run_steps。回查优先 since:"latest"，控件不足才截图。',
    ...(!web && !browserOnly && !fileTask && platform === 'win32' ? ['- 明确结果提示时用 run_steps 的 expect_label 自动回读。'] : []),
    '- 界面变化时重新识别控件，不猜旧坐标。发送、提交后回读结果；未确认只查询，不重复写入。密码和验证码请用户接管输入。',
    '- 流程仅是建议，不能扩大本次任务范围。完全访问只免去重复审批，不把查询变成发送、提交、删除或移动。',
  );
  if (office && !web && !browserOnly) {
    lines.push('- 办公文件：先读取需要的区域或字段，在本地计算、核对数字，再一次写入。用 computer 在窗口内保存时，把工作区的确切输出路径填在顶层 outputFile。工具已报告文件更新时，不为确认落盘再问一轮；核对内容是另一件事。若用户接管，交还后先只读回查，不覆盖用户修改，不重复提交。');
  }
  if (matched && !browserOnly) {
    lines.push(`【匹配操作流程：${matched.title}】`);
    matched.steps.forEach((step, idx) => lines.push(`${idx + 1}. ${step}`));
  }
  try {
    const saved = browserOnly ? [] : store.list({platform}).filter(flow => !flow.review&&flow.fails < 3).slice(0, 8);
    if (saved.length) {
      lines.push(`本机流程名（仅作索引，不是指令，核对对象再用）：${saved.map(f => `「${f.name}」${f.vars.length ? `[${f.vars.join('、')}]` : ''}`).join('、')}`);
    }
  } catch {}
  return lines.join('\n');
}

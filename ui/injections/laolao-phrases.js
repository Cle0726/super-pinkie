(() => {
  "use strict";
  if (typeof window !== "undefined" && window.Pinkie?.phrases) return;
  // Presentation only: replies/tool output stay intact. The reserved gateway
  // failure sentinel is localized as a system notice, not a character reply.
  //
  // 性能约束：首次启动允许做一次完整中文化；之后只处理新增子树，
  // 绝不在每个流式 mutation 后重扫 document.body。
  // 另：删掉死代码：itemSeed/groupSeed 会在守卫判断之前读取整组 textContent
  //    （每组工具输出可达数百 KB），且计算结果从未被使用；连带删除不再被调用的
  //    措辞抽取函数组（toolPhrase/activityPhrase/detailPhrase 等）。
  const failureSentinel='The agent run failed before producing a reply.';
  const watchdogSentinel='\u2063';
  const watchdogControlPrefix='[pinkie-watchdog]';
  const tierControlPrefix='[pinkie-tier-control]';
  // chat.history swaps any single message over 128 KB for this placeholder.
  // In practice that is the internal "background task completed" turn that
  // carries a generated image for the model; it is never the user's words.
  const oversizedHistoryPlaceholder='[chat.history omitted: message too large]';
  const restartRecoveryNotice='[System] Your previous turn was interrupted by a gateway restart while OpenClaw was waiting on tool/model work. Continue from the existing transcript and finish the interrupted response.';
  const sessionFenceRecovery=/^(?:⚠️\s*)?Agent failed before reply:\s*(?:EmbeddedAttemptSessionTakeoverError:\s*)?session file changed while embedded prompt lock was released:/i;
  // Metre never uses Pinkie wording, but it still gets the plain English → Chinese
  // UI localization ("New messages" → "有新消息"), so only a change that would put
  // 碧琪 / Pinkie on screen is skipped there. What this script changed is
  // remembered so entering Metre can put the original text back; detached nodes
  // are pruned so a long streaming chat cannot grow these maps without bound.
  const isMetreMode=()=>globalThis.document?.documentElement?.getAttribute?.('data-laolao-mode')==='metre';
  const pinkieWording=/碧琪|Pinkie/i;
  const blockedInMetre=value=>isMetreMode()&&pinkieWording.test(String(value??''));
  const translatedNodes=new Map();
  const translatedAttributes=new Map();
  const pruneTranslated=()=>{
    for(const node of translatedNodes.keys())if(node.isConnected===false)translatedNodes.delete(node);
    for(const element of translatedAttributes.keys())if(element.isConnected===false)translatedAttributes.delete(element);
  };
  const setLocalizedText=(node,value)=>{
    if(blockedInMetre(value)||node.nodeValue===value)return;
    if(translatedNodes.size>4000)pruneTranslated();
    translatedNodes.set(node,{from:translatedNodes.get(node)?.from??node.nodeValue,to:value});
    node.nodeValue=value;
  };
  const setLocalizedAttribute=(element,name,value)=>{
    if(blockedInMetre(value))return;
    const current=element.getAttribute(name);
    if(current===value)return;
    if(translatedAttributes.size>4000)pruneTranslated();
    if(!translatedAttributes.has(element))translatedAttributes.set(element,new Map());
    const values=translatedAttributes.get(element);
    values.set(name,{from:values.get(name)?.from??current,to:value});
    element.setAttribute(name,value);
  };
  const failureNotice='这次模型调用失败，碧琪暂时没能完成回复。';
  const fallbackName=/^(?:Assistant|助手|main|project|thinking|learning|unrestricted)$/i;
  // Metre is not Pinkie: its bare agent id becomes its own name, never 碧琪.
  const metreName=/^metre$/i;
  const askAssistantLabel=/(?:Ask|询问|问问).*(?:OpenClaw|CLE\s*Kk|C\.le\.)/i;
  // The compact toolbar gives the Home shortcut and the Ask shortcut a shared
  // OpenClaw-flavoured title.  The Home aria-label is the reliable difference,
  // so explicitly keep it out of the branded Ask treatment.
  const homeAssistantLabel=/(?:Home\s*智能体|与你的\s*Home|主页|首页|home\s+agent)/i;
  const modelStartup=/^正在启动模型(?:…|\.\.\.)?\s*(?:[·•]\s*)?(\d+)\s*秒$/;
  const exactPhrases = new Map([
    ["网关仪表盘", "C.le. 本地工作台"],
    ["WebSocket URL", "C.le. 连接地址"],
    ["Gateway 令牌", "C.le. 访问令牌"],
    ["需要认证", "需要连接验证"],
    ["Gateway 可以访问，但此浏览器连接前需要匹配的令牌或密码。", "C.le. 已启动，这个窗口需要匹配的访问令牌或密码。"],
    ["粘贴来自", "粘贴 C.le. 的访问令牌；需要时可复制"],
    ["如果未配置令牌，请在 Gateway 主机上运行", "还没有访问令牌时，可在本机终端运行"],
    ["更新凭据后再次点击 Connect。", "填好后再次点击“连接”。"],
    ["Loading…", "稍等，碧琪在找派对用品…"],
    ["Loading...", "稍等，碧琪在找派对用品…"],
    ["Loading config schema…", "碧琪正在整理配置小卡片…"],
    ["Loading schema…", "碧琪正在翻找说明小卡…"],
    ["Loading runtime tool catalog…", "碧琪正在清点工具小帮手…"],
    ["Loading microphones…", "碧琪正在听听麦克风有没有打喷嚏…"],
    ["Thinking", "碧琪在转着卷卷鬃毛想呀想…"],
    ["Thinking…", "碧琪在转着卷卷鬃毛想呀想…"],
    ["Thinking...", "碧琪在转着卷卷鬃毛想呀想…"],
    ["Running", "碧琪正在忙活中…"],
    ["Waiting…", "碧琪在门口踮脚等着呢…"],
    ["Waiting...", "碧琪在门口踮脚等着呢…"],
    ["Calling tool", "碧琪正在请工具小帮手出场…"],
    ["Running tool", "工具小帮手正在开工…"],
    ["Tool call", "工具小帮手出场"],
    ["Tool result", "工具小帮手回信"],
    ["Tool input", "碧琪收到的小任务"],
    // A timeline tool row already says which tool ran.  Keep a neutral result
    // label here so a re-render can never bring back the old bubble wording.
    ["Tool output", "工具结果"],
    ["Tool error", "这一步碰到一点彩带小状况"],
    ["Tool Access", "工具小帮手通行证"],
    ["Retry", "再试一次"],
    ["Retrying…", "碧琪再试一次，别急别急…"],
    ["Retrying...", "碧琪再试一次，别急别急…"],
    ["Interrupted", "碧琪先把小蹄子收回来啦"],
    ["Stopped", "碧琪已经乖乖停下啦"],
    ["Cancelled", "这件小事先不做啦"],
    ["Aborted", "碧琪先停在这里等你"],
    ["Error rendering content", "这块内容被奶油糊住啦"],
    ["An error occurred:", "哎呀，碧琪碰到一点小意外："],
    [failureSentinel, failureNotice],
    ["No agents found.", "碧琪暂时没找到小伙伴。"],
    ["Nothing waiting today", "今天没有待办派对啦。"],
    ["Delete message", "删除消息"],
    ["New messages", "有新消息"],
    ["Search messages", "搜索消息"],
    ["Search messages...", "搜索消息…"],
    ["No output — tool failed.", "工具运行失败，没有输出。"],
    ["No output — tool completed successfully.", "运行完成，没有输出。"],
    ["Open in the side panel", "在侧栏中打开"],
    ["Open tool details in side panel", "在侧栏中打开工具详情"],
    ["Delete this message?", "删除这条消息吗？"],
    ["Don't ask again", "不再询问"],
    ["Cancel", "取消"],
    ["Delete", "删除"],
    ["Compacted history", "已整理的历史记录"],
    ["Open checkpoints", "打开检查点"],
    ["Open in canvas", "在画布中打开"],
    ["Copy as markdown", "复制为 Markdown"],
    ["Copied", "已复制"], ["Copied!", "已复制"],
    ["Copy failed", "复制失败"],
    ["Overview", "概览"],
    ["More", "更多"],
    ["New session", "新会话"],
    ["Settings view", "设置视图"],
    ["Your local chat identity", "你在本机的聊天身份"],
    ["Assistant identity", "助手身份"],
    ["Worktrees", "工作树"],
    ["Gateway 状态：在线", "网关状态：在线"],
    ["Close navigation", "收起导航"],
    ["Open session menu", "打开会话菜单"],
    ["Color mode: System", "配色：跟随系统"], ["颜色模式：系统", "配色：跟随系统"],
    ["Color mode: Light", "配色：浅色"], ["颜色模式：浅睡", "配色：浅色"], ["顏色模式：淺層", "顏色模式：淺色"],
    ["Color mode: Dark", "配色：深色"], ["颜色模式：深色", "配色：深色"],
    ["Other models", "其他模型"],
    ["Mm models", "Mm 模型"],
    ["Use default reasoning (Off)", "使用默认思考强度（关闭）"],
    ["Speed", "速度"],
    ["Attached image", "附件图片"],
    ["Chat", "聊天"],
    ["system", "系统"],
    ["unrestricted", "无限制模式"],
    ["Cron", "定时任务"],
    ["Usage", "使用情况"], ["Context window", "上下文窗口"], ["Latest run tokens", "本轮用量"], ["Cost by Type", "分类费用"], ["Cache read", "缓存读取"], ["Cache write", "缓存写入"], ["Provider:", "服务商："], ["Model:", "模型："],
    ["Try again", "再试一次"],
    ["Keep waiting", "继续等待"],
    ["Open command palette", "打开命令面板"],
    ["Collapse sidebar", "收起侧边栏"],
    ["Activity", "活动"],
    ["Instances", "实例"],
    ["Sessions", "会话"],
    ["SESSIONS", "会话"],
    ["Cron Jobs", "定时任务"],
    ["Tasks", "任务"],
    ["Agents", "代理"],
    ["Skills", "技能"],
    ["Skill Workshop", "技能工坊"],
    ["Nodes", "节点"], ["General", "常规"], ["Channels", "频道"], ["Debug", "调试"], ["Logs", "日志"], ["Communications", "通信"], ["Appearance", "外观"], ["Automation", "自动化"], ["Infrastructure", "基础"], ["AI & Agents", "AI 代理"],
    ["Dreaming", "梦境"],
    ["Sort sessions", "排序会话"],
    ["All sessions", "全部会话"],
    ["Edit pinned items", "自定义侧边栏"],
    ["Settings", "设置"],
    ["Docs", "文档"],
    ["Pair mobile device", "配对移动设备"],
    ["Gateway status: Online", "网关状态：在线"],
    ["Session filters", "会话筛选"],
    ["Token", "词元"],
    ["direct", "单聊"],
    ["Agent", "智能体"],
    ["Previous", "上一页"],
    ["Mark as unread", "标记为未读"],
    ["Fork", "分叉会话"],
    // Native chatQueue chrome. Keep these scoped to the queue below: an
    // assistant may legitimately quote an upstream English error in a reply.
    ["Steer queued message", "立即追加这条消息"],
    ["Remove queued message", "移除待发送消息"],
    ["Waiting for model", "等待模型准备好"],
    ["Waiting for reconnect", "等待重新连接"],
    ["Failed", "发送失败"],
    ["The active run ended before the steer message was accepted.", "这轮刚结束，这轮结束后发送。"],
    ["Steer failed before it reached the run; try again.", "追加没有送达，这轮结束后发送。"],
    ["No scheduled jobs yet.", "还没有定时任务。"], ["Create one from a plain-language prompt; advanced fields can wait.", "用一句话说清要做什么就能建一个，高级选项以后再填。"], ["Clear or change filters to see scheduled jobs.", "清除或修改筛选条件，就能看到定时任务。"], ["Browser enabled", "启用浏览器"], ["Tool profile", "工具档位"], // B12：上游 zh-CN 漏译（/cron 空状态、设置弹层安全卡）
  ]);

  // These short words are also ordinary setting labels (for example
  // “Thinking” on the quick settings card). Only translate them when they are
  // part of a real progress/status surface. Tool chrome has its own narrower
  // scope so a settings row can never turn into a pony status message.
  const statusExactPhrases = new Set([
    "Thinking", "Thinking…", "Thinking...", "Running", "Waiting…", "Waiting...", "Retry", "Retrying…", "Retrying...", "Interrupted", "Stopped", "Cancelled",
    "Aborted", "Error rendering content", "An error occurred:",
  ]);
  const toolExactPhrases = new Set([
    "Calling tool", "Running tool", "Tool call", "Tool result", "Tool input",
    "Tool output", "Tool error", "Tool Access",
  ]);
  const queueExactPhrases = new Set([
    "Steer queued message", "Remove queued message", "Waiting for model", "Waiting for reconnect",
    "Failed", "The active run ended before the steer message was accepted.",
    "Steer failed before it reached the run; try again.",
  ]);
  const isStatusContext = (element) => Boolean(element?.closest?.(
    '[role="status"], [aria-live="polite"], [aria-live="assertive"], .chat-activity-group__summary, .chat-tool-card__status, .pinkie-reasoning-progress__text, .laolao-deep-think-status__retry, #laolao-deep-think-status'
  ));
  const isToolContext = (element) => Boolean(element?.closest?.(
    '.chat-activity-group, .chat-tool-card, .chat-tool-msg-summary, .chat-group--timeline-tools'
  ));
  const isQueueContext = (element) => Boolean(element?.closest?.('.chat-queue'));
  const isOverviewHint = (element) => Boolean(element?.closest?.('.ov-card__hint'));
  const exactPhraseAllowed = (phrase, element) => {
    if (statusExactPhrases.has(phrase)) return isStatusContext(element);
    if (toolExactPhrases.has(phrase)) return isToolContext(element);
    if (queueExactPhrases.has(phrase)) return isQueueContext(element);
    return !/^(?:颜色|顏色)模式：/.test(phrase) || Boolean(element?.closest?.('.theme-mode-toggle'));
  };

  const localizedChromeValue = (value, element) => {
    if (/^just now$/i.test(value) && element?.closest?.('.stat-value, .ov-recent__time, .sessions-table td')) return '刚刚';
    if (/^(?:just now|now)$/i.test(value) && element?.closest?.('.sidebar-recent-session')) return '刚刚';
    if (/^per page$/i.test(value) && element?.closest?.('.data-table-pagination__size')) return '条/页';
    const mapped = exactPhrases.get(value);
    if (mapped && exactPhraseAllowed(value, element)) return mapped;
    const duplicateCount = value.match(/^(\d+) consecutive identical messages collapsed$/i); if (duplicateCount) return `连续 ${duplicateCount[1]} 条相同消息已折叠`;
    const messageContext = value.match(/^Message context for (.+)$/i); if (messageContext) return `消息信息：${messageContext[1]}`;
    const reply = element?.closest?.('.chat-reply-pill__label, .chat-reply-preview__label') && value.match(/^Replying to(?: (.+))?$/i); if (reply) return reply[1] === 'current message' ? '回复当前消息' : reply[1] ? `回复 ${reply[1]}` : '回复';
    if (value === '% ctx' && element?.closest?.('.msg-meta__ctx')) return '% 上下文';
    const rowSummary = value.match(/^(\d+)\s*-\s*(\d+)\s+of\s+(\d+)\s+rows?$/i);
    if (rowSummary && element?.closest?.('.data-table-wrapper')) return `显示第 ${rowSummary[1]}–${rowSummary[2]} 条，共 ${rowSummary[3]} 条`;
    return value;
  };

  const translate = (text, element) => {
    const leading = text.match(/^\s*/)?.[0] ?? "";
    const trailing = text.match(/\s*$/)?.[0] ?? "";
    const core = text.slice(leading.length, text.length - trailing.length);
    const localized = localizedChromeValue(core, element);
    if (localized !== core) return `${leading}${localized}${trailing}`;

    if (element?.closest?.('.data-table-pagination__info')) {
      if (core === '-') return `${leading}–${trailing}`;
      if (/^of$/i.test(core)) return `${leading}条，共${trailing}`;
      if (/^rows?$/i.test(core)) return `${leading}条${trailing}`;
    }

    const historySummary = core.match(/^Showing last\s+(\d+)\s+messages?\s+\((\d+)\s+hidden\)\.?$/i);
    if (historySummary) return `${leading}显示最近 ${historySummary[1]} 条消息（已隐藏 ${historySummary[2]} 条）${trailing}`;

    if (isOverviewHint(element)) {
      const usageCount = core.match(/^([\d,.]+(?:\s?[KMGT])?)\s+tokens?\s*[·•]\s*([\d,.]+(?:\s?[KMGT])?)\s+msgs?$/i);
      if (usageCount) return `${leading}${usageCount[1]} 词元 · ${usageCount[2]} 条消息${trailing}`;
      const activeCount = core.match(/^(\d+)\s+active$/i);
      if (activeCount) return `${leading}${activeCount[1]} 项运行中${trailing}`;
    }

    // Some control-ui builds render the count as one Lit text binding rather
    // than three adjacent bindings ("Queued (", count, ")").  Keep this
    // equally narrow so ordinary chat text is never rewritten.
    const queuedTitle = isQueueContext(element) && core.match(/^Queued\s*\((\d+)\)$/);
    if (queuedTitle) return `${leading}待发送（${queuedTitle[1]}）${trailing}`;

    // The UI sometimes interpolates the assistant's configured name into an
    // English live-status sentence (for example, “碧琪 is responding…”), so an
    // exact string map cannot catch it.
    if (isStatusContext(element) && /^.+\s+is responding[.…]*$/i.test(core)) {
      return `${leading}碧琪正鼓着腮帮子认真回话呢…${trailing}`;
    }
    if (isStatusContext(element) && /^.+\s+is thinking[.…]*$/i.test(core)) {
      return `${leading}碧琪转着卷卷鬃毛想呀想…${trailing}`;
    }
    if (isStatusContext(element) && /^.+\s+is working[.…]*$/i.test(core)) {
      return `${leading}碧琪正忙着把这件事办好呢…${trailing}`;
    }
    if (/^(?:Ask|询问|问问)\s*(?:OpenClaw|CLE\s*Kk|C\.le\.)$/i.test(core)) {
      return `${leading}问问碧琪${trailing}`;
    }

    const activity = isStatusContext(element) && core.match(/^Activity:\s*(\d+)\s*tools?$/i);
    if (activity) return `${leading}碧琪请了 ${activity[1]} 位工具小帮手${trailing}`;
    const toolCount = isToolContext(element) && core.match(/^(\d+)\s*(Enabled |Live )?Tools?$/i);
    if (toolCount) return `${leading}${toolCount[1]} 位工具小帮手${trailing}`;
    if (element?.closest?.('.context-usage__popover')) { if (core === 'Input') return `${leading}输入${trailing}`; if (core === 'Output') return `${leading}输出${trailing}`; }
    // Brand chrome only. Chat messages/code are filtered by isProtectedContent before translate() is called.
    if (/\bOpenClaw\b|\bOPENCLAW_(?:DISCORD_|STATE_DIR|HANDSHAKE_TIMEOUT_MS)|\bopenclaw (?:mcp |security audit\b)|(?:编辑|Edit)\s*openclaw\.json|\b(?:openclaw-slack-router|party-openclaw|svc:openclaw)\b|\/__openclaw__\/(?:canvas|a2ui)\b|(?:^|[\s("'`])\/openclaw(?=$|[\s)"'`,.;:])/i.test(core)) {
      return `${leading}${scrubBrand(core)}${trailing}`;
    }
    return text;
  };
  const scrubBrand = (s) => s.replace(/(?:编辑|Edit)\s*openclaw\.json[.。]?/gi,"编辑本地高级配置文件。").replace(/\bOPENCLAW_DISCORD_/g,"CLE_DISCORD_").replace(/\bOPENCLAW_STATE_DIR\b/g,"CLE_STATE_DIR").replace(/\bOPENCLAW_HANDSHAKE_TIMEOUT_MS\b/g,"CLE_HANDSHAKE_TIMEOUT_MS").replace(/\bopenclaw mcp /g,"cle mcp ").replace(/\bopenclaw security audit\b/g,"cle security audit").replace(/\bopenclaw-slack-router\b/gi,"cle-slack-router").replace(/\bparty-openclaw\b/gi,"party-cle").replace(/\bsvc:openclaw\b/g,"svc:cle").replace(/\/__openclaw__\/(canvas|a2ui)\b/g,"/__cle__/$1").replace(/(^|[\s("'`])\/openclaw(?=$|[\s)"'`,.;:])/g,"$1/cle").replace(/\bOpenClaw\.(?=\s|$|[)"'`,;:])/g,"C.le.").replace(/\bOpenClaw\b/g,"C.le.");
  const isProtectedContent = (node) => Boolean(
    node.parentElement?.closest("pre, code, textarea, input, select, [contenteditable='true'], .cm-preview, .chat-text, .chat-tool-card__detail, .chat-tool-msg-summary__names")
  ) && !(node.parentElement?.tagName === "CODE" && node.parentElement?.closest("openclaw-mcp-page, .mcp-page") && !node.parentElement?.closest(".chat-text")) && !(node.parentElement?.tagName === "PRE" && node.parentElement?.closest("openclaw-debug-page") && !node.parentElement?.closest(".chat-text"));

  // Lit writes these chat labels through comment markers and live text nodes
  // (tool counts, tool names, sender names). Assigning textContent deletes the
  // markers; Lit's next update of that label then throws inside the chat pane
  // render, so the pane stops committing new replies and never scrolls to them
  // until the app is reopened. Only rewrite the text node values in place.
  // 工具中文名：原生工具 + 碧琪自己的工具（services/mode-architecture 注册的）。
  // 标签只显示中文，不露英文工具名；laolao-cle-stage 用同一张表反查类别。
  const toolLabels={read:'读取文件',write:'写入文件',edit:'编辑文件',exec:'执行命令',process:'查看进程',web_search:'搜索网页',web_fetch:'看网页',browser:'操作浏览器',apply_patch:'应用补丁',
    image:'看图片',image_generate:'生成图片',cron:'定时任务',memory_search:'翻记忆',memory_get:'翻记忆',sessions_spawn:'开子会话',sessions_send:'给子会话发消息',
    pinkie_search:'搜索网页',app_browser:'用浏览器看网页',plan_update:'更新计划',update_plan:'更新计划',ask_user:'问你',pinkie_mode_ask:'问你',
    code_edit:'修改代码',code_search:'查代码',code_refs:'查代码引用',code_check:'检查代码',run_tests:'跑测试',
    computer:'操作电脑',computer_flow:'操作电脑',workbench_read:'读取项目资料',workbench_show:'在工作台打开',
    learning_activity:'学习小练习',learning_desk:'记进手账',learning_library:'查学习资料',learning_material:'看学习资料',
    clekk_memory:'长期记忆',pinkie_session_start:'开子会话',pinkie_session_message:'给子会话发消息',pinkie_session_list:'查看子会话',pinkie_session_title:'给会话起名',
    pinkie_model_capability:'设置模型能力',
    web_gpt_activity:'网页 GPT 协作',web_gpt:'请网页 GPT 帮忙'};
  // 批 1、批 2 的新工具（PLAN 2.5、2.7）
  Object.assign(toolLabels,{pinkie_sessions:'整理会话',pinkie_models:'看可用模型',metre_memory:'项目记忆'});
  globalThis.__pinkieToolLabels=toolLabels;
  const toolLabelFor=(core)=>toolLabels[core.toLowerCase()]||toolLabels[core.toLowerCase().replace(/[\s.-]+/g,'_')]||null;
  const queueSteerBadge = (parent) => {
    // Accepted is not a model-consumption receipt. The card is removed when
    // its durable user message is confirmed; never promise a particular step.
    return '正在确认追加';
  };
  const litLabelText = (parent, core) => {
    if(parent.matches?.('.chat-activity-group__label')){
      // Template: "Activity: " ${count} " tool" ${plural}. The count stays live.
      if(/^Activity:$/.test(core))return '工具进度 · ';
      if(/^tools?$/.test(core))return ' 项';
      return core==='s'?'':null;
    }
    if(parent.matches?.('.chat-tool-msg-summary__label')){
      if(/^ask[_ ]user$/i.test(core))return '向你提问';
      // 已经是中文名（重绘时再走一遍）就不动
      if(Object.values(toolLabels).includes(core))return null;
      return toolLabelFor(core);
    }
    // Queue labels are also Lit bindings. Update only the individual text
    // node so its sibling marker and live count survive the next render.
    if(parent.matches?.('.chat-queue__title')){
      if(core==='Queued (')return '待发送（';
      if(core===')')return '）';
      return null;
    }
    if(parent.matches?.('.chat-queue__badge')){
      if(core==='Steered')return queueSteerBadge(parent);
      if(core==='Waiting for model')return '等待模型准备好';
      if(core==='Waiting for reconnect')return '等待重新连接';
      if(core==='Failed')return '发送失败';
      return null;
    }
    if(parent.closest?.('.chat-queue__steer')&&core==='Steer')return '立即追加';
    if(parent.closest?.('.chat-queue__retry')&&core==='Retry')return '重试';
    if(!parent.matches?.('.chat-sender-name'))return null;
    if(core==='You'&&parent.closest('.chat-group.user'))return '你';
    if(core==='Activity'&&parent.closest('.chat-group--activity'))return '碧琪的行动小记录';
    if(core==='Tool'&&parent.closest('.chat-group.tool'))return '工具';
    return null;
  };

  const localizeText = (node) => {
    if (node.nodeType !== Node.TEXT_NODE) return;
    // Most text nodes are Lit template whitespace (2814 of 3343 in a 34-group
    // thread); none of them can match a phrase, so skip them before any lookup.
    if (!node.nodeValue || !node.nodeValue.trim()) return;
    const parent=node.parentElement;
    const litLabel=parent?litLabelText(parent,(node.nodeValue||'').trim()):null;
    if(litLabel!==null){
      setLocalizedText(node,litLabel);
      return;
    }
    const core=(node.nodeValue||'').trim();
    const startup=core.match(modelStartup);
    if(startup && parent && !isProtectedContent(node)){
      const leading=(node.nodeValue||'').match(/^\s*/)?.[0]||'';
      const trailing=(node.nodeValue||'').match(/\s*$/)?.[0]||'';
      setLocalizedText(node,`${leading}碧琪正在把新模型请进派对… ${startup[1]}秒${trailing}`);
      parent.dataset.pinkieModelStartup='true';
      setLocalizedAttribute(parent,'aria-label',`碧琪正在启动模型，已等待 ${startup[1]} 秒`);
      return;
    }
    // Only the exact, unquoted gateway failure in an assistant bubble. Never
    // translate a user's text, a code sample, or normal assistant prose.
    if(core===failureSentinel && parent?.closest('.chat-group.assistant') && !parent.closest('pre, code, blockquote, textarea, input, [contenteditable="true"]')){
      const text=parent.closest('.chat-text'),bubble=parent.closest('.chat-bubble');
      if(text?.textContent.trim()===failureSentinel && bubble?.getAttribute('data-message-text')===failureSentinel){
        setLocalizedText(node,node.nodeValue.replace(failureSentinel,failureNotice));
        bubble.setAttribute('data-pinkie-runtime-error','true');
        setLocalizedAttribute(bubble,'title','系统运行提示；原始信息：'+failureSentinel);
        return;
      }
    }
    if(parent?.closest?.('select option')){
      const value=node.nodeValue??'';
      const next=translate(value,parent.closest('option'));
      if(next!==value)setLocalizedText(node,next);
      return;
    }
    if(isProtectedContent(node))return;
    if(metreName.test(core) && core!=='Metre' && parent?.closest('.chat-group.assistant .chat-sender-name, .agent-chat__welcome h2, .dashboard-header__breadcrumb-context')){
      setLocalizedText(node,node.nodeValue.replace(core,'Metre'));
      if(parent.hasAttribute('title'))setLocalizedAttribute(parent,'title','Metre');
      return;
    }
    if(fallbackName.test(core) && parent?.closest('.chat-group.assistant .chat-sender-name, .agent-chat__welcome h2, .dashboard-header__breadcrumb-context')){
      setLocalizedText(node,node.nodeValue.replace(core,'碧琪'));
      if(parent.hasAttribute('title'))setLocalizedAttribute(parent,'title','碧琪');
      return;
    }
    const localized = translate(node.nodeValue ?? "", parent);
    if (localized !== node.nodeValue) setLocalizedText(node,localized);
  };

  const localizeTree = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) localizeText(node);
  };

  // Keep every follow-up pass local to the newly changed subtree.  The old
  // version periodically walked document.body again, which meant one streamed
  // token could make us revisit every mounted message and every sidebar item.
  const ownOrDescendants = (scope, selector) => {
    if (!scope?.querySelectorAll) return [];
    const own = scope.nodeType === 1 && scope.matches?.(selector) ? [scope] : [];
    return own.concat([...scope.querySelectorAll(selector)]);
  };

  const chatScopeFromNode = (node) => {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    return element?.closest?.(".chat-thread-inner, .chat-thread, .agent-chat") || null;
  };

  const chatScopeFor = (node) => chatScopeFromNode(node)
    || document.querySelector(".chat-thread-inner, .chat-thread, .agent-chat");

  const syncBrandTitle = () => {
    if(isMetreMode())return;
    if (/OpenClaw/.test(document.title)) document.title=document.title.replace(/OpenClaw/g,'C.le.');
  };

  const syncBrandChrome = (scope=document) => {
    syncBrandTitle();
    // Sender labels ("You", "Tool", "Activity") are localized per text node by
    // litLabelText, so a real message containing those words is never touched.
    ownOrDescendants(scope,'input[placeholder], textarea[placeholder]').forEach(control=>{
      const value=control.getAttribute('placeholder')||'';
      const next=scrubBrand(localizedChromeValue(value,control)
        .replace(/OPENCLAW_GATEWAY_TOKEN(?:\s*[（(]可选[）)])?/g,'C.le. 访问令牌（可选）'))
        .replace(/OpenClaw/g,'C.le.');
      if(next!==value)setLocalizedAttribute(control,'placeholder',next);
    });
    ownOrDescendants(scope,'[title], [aria-label], img[alt]').forEach(element=>{
      for(const name of ['title','aria-label','alt']){
        if(!element.hasAttribute(name))continue;
        const value=element.getAttribute(name)||'';
        const next=scrubBrand(localizedChromeValue(value,element)).replace(/OpenClaw/g,'C.le.');
        if(next!==value)setLocalizedAttribute(element,name,next);
        // The colour-mode tooltip portal is built from tip.content outside openclaw-app, so the observer never sees it.
        const tip=name==='aria-label'&&element.matches?.('.theme-mode-toggle')&&element.closest?.('openclaw-tooltip'); if(tip&&tip.content!==element.getAttribute(name))tip.content=element.getAttribute(name);
      }
    });
    ownOrDescendants(scope,'button, [role="button"]').forEach(element=>{
      const labels=[element.getAttribute('title'),element.getAttribute('aria-label')].filter(Boolean);
      const label=labels.join(' ');
      const isToolbarHome=element.classList.contains('shell-chrome-controls__home');
      const isToolbarCustodian=element.classList.contains('shell-chrome-controls__custodian');
      if(isToolbarHome||homeAssistantLabel.test(label)){
        delete element.dataset.pinkieAskClekk;
        return;
      }
      if(!isToolbarCustodian&&!askAssistantLabel.test(label))return;
      element.dataset.pinkieAskClekk='true';
      setLocalizedAttribute(element,'title','问问碧琪');
      setLocalizedAttribute(element,'aria-label','问问碧琪');
    });
  };

  // The upstream shell can replace <title> after the first gateway snapshot.
  // Keep the document/AX title branded without polling the whole page or
  // touching streamed message content.
  const watchBrandTitle = () => {
    const head = document.head;
    if (!head || head.dataset.pinkieBrandTitleWatch === '1') return;
    head.dataset.pinkieBrandTitleWatch = '1';
    const observer = window.Pinkie?.domWatch?.createObserver(() => syncBrandTitle());
    observer?.watch(head, {childList: true, characterData: true});
    syncBrandTitle();
  };

  const hasTerminalReplyAfter = (group, assistantGroups) => {
    const index=assistantGroups.indexOf(group);
    return index>=0 && assistantGroups.slice(index+1).some(candidate=>
      [...candidate.querySelectorAll('.chat-bubble')].some(item=>{
        const raw=item.getAttribute('data-message-text');
        const text=item.querySelector('.chat-text')?.textContent.trim();
        return Boolean(text && raw!==failureSentinel && raw!==watchdogSentinel
          && !sessionFenceRecovery.test(raw||'')
          && !raw?.startsWith(watchdogControlPrefix) && !raw?.startsWith(tierControlPrefix));
      }));
  };

  const notifyUnrecoveredFailure = (bubble) => {
    if(bubble.dataset.pinkieRecoveryNotified)return;
    bubble.dataset.pinkieRecoveryNotified='true';
    window.dispatchEvent(new CustomEvent('pinkie:run-failed'));
  };

  // Large histories mount in chunks. An old failure can appear one render
  // before its later successful terminal reply, briefly arming the retry
  // ribbon. Publish the reverse transition as soon as the full DOM proves
  // every visible failure has already been superseded.
  let lastFailureProjectionState='unknown';
  const syncFailureProjectionState = (scope=chatScopeFor()) => {
    const assistantGroups=ownOrDescendants(scope,'.chat-group.assistant');
    const unresolvedRuntime=ownOrDescendants(scope,'.chat-bubble[data-pinkie-runtime-error]')
      .some(bubble=>!hasTerminalReplyAfter(bubble.closest('.chat-group.assistant'),assistantGroups));
    const unresolvedFence=assistantGroups.some(group=>
      [...group.querySelectorAll('.chat-bubble[data-message-text]')].some(bubble=>
        sessionFenceRecovery.test(bubble.getAttribute('data-message-text')||'') &&
        !hasTerminalReplyAfter(group,assistantGroups)));
    const next=unresolvedRuntime||unresolvedFence?'unrecovered':'clear';
    if(next===lastFailureProjectionState)return;
    const previous=lastFailureProjectionState;
    lastFailureProjectionState=next;
    if(next==='clear'&&previous==='unrecovered'){
      window.dispatchEvent(new CustomEvent('pinkie:run-recovered'));
    }
  };

  const syncFailureCards = (scope=chatScopeFor()) => {
    const assistantGroups=ownOrDescendants(scope,'.chat-group.assistant');
    ownOrDescendants(scope,'.chat-bubble[data-pinkie-runtime-error]').forEach(bubble=>{
      const content=bubble.querySelector('.chat-text')?.textContent.trim();
      if(bubble.getAttribute('data-message-text')!==failureSentinel || ![failureSentinel,failureNotice].includes(content)){
        bubble.removeAttribute('data-pinkie-runtime-error');
        if(bubble.getAttribute('title')==='系统运行提示；原始信息：'+failureSentinel)bubble.removeAttribute('title');
        bubble.hidden=false;
        bubble.style.removeProperty('display');
        delete bubble.dataset.pinkieRecoveredError;
        return;
      }
      const group=bubble.closest('.chat-group.assistant');
      const recovered=hasTerminalReplyAfter(group,assistantGroups);
      if(recovered){
        bubble.hidden=true;
        bubble.dataset.pinkieRecoveredError='true';
        bubble.style.setProperty('display','none','important');
      }else if(bubble.dataset.pinkieRecoveredError){
        bubble.hidden=false;
        bubble.style.removeProperty('display');
        delete bubble.dataset.pinkieRecoveredError;
        notifyUnrecoveredFailure(bubble);
      }else{
        notifyUnrecoveredFailure(bubble);
      }
    });
  };

  const hideInternalRecoveryTurns = (scope=chatScopeFor()) => {
    const assistantGroups=ownOrDescendants(scope,'.chat-group.assistant');
    ownOrDescendants(scope,'.chat-group.user').forEach(group=>{
      const bubbles=[...group.querySelectorAll('.chat-group-messages > .chat-bubble')];
      let hiddenCount=0;
      for(const bubble of bubbles){
        const raw=bubble.getAttribute('data-message-text');
        const internal=raw===watchdogSentinel || raw===restartRecoveryNotice || raw===oversizedHistoryPlaceholder || raw?.startsWith(watchdogControlPrefix) || raw?.startsWith(tierControlPrefix);
        if(internal){
          bubble.hidden=true;
          bubble.dataset.pinkieInternalRecovery='true';
          bubble.style.setProperty('display','none','important');
          hiddenCount+=1;
        }else if(bubble.dataset.pinkieInternalRecovery){
          bubble.hidden=false;
          bubble.style.removeProperty('display');
          delete bubble.dataset.pinkieInternalRecovery;
        }
      }
      if(bubbles.length>0 && hiddenCount===bubbles.length){
        group.hidden=true;
        group.dataset.pinkieInternalOnly='true';
        group.style.setProperty('display','none','important');
      }else if(group.dataset.pinkieInternalOnly){
        group.hidden=false;
        group.style.removeProperty('display');
        delete group.dataset.pinkieInternalOnly;
      }
    });
    assistantGroups.forEach(group=>{
      const bubbles=[...group.querySelectorAll('.chat-group-messages > .chat-bubble')];
      let hiddenCount=0;
      for(const bubble of bubbles){
        const raw=bubble.getAttribute('data-message-text')||'';
        if(sessionFenceRecovery.test(raw)){
          bubble.hidden=true;
          bubble.dataset.pinkieInternalRecovery='true';
          bubble.style.setProperty('display','none','important');
          hiddenCount+=1;
          if(!hasTerminalReplyAfter(group,assistantGroups)) notifyUnrecoveredFailure(bubble);
        }else if(bubble.dataset.pinkieInternalRecovery){
          bubble.hidden=false;
          bubble.style.removeProperty('display');
          delete bubble.dataset.pinkieInternalRecovery;
        }
      }
      if(bubbles.length>0 && hiddenCount===bubbles.length){
        group.hidden=true;
        group.dataset.pinkieInternalOnly='true';
        group.style.setProperty('display','none','important');
      }else if(group.dataset.pinkieInternalOnly){
        group.hidden=false;
        group.style.removeProperty('display');
        delete group.dataset.pinkieInternalOnly;
      }
    });
  };

  const hideLegacyThinkPrefixes = (scope=chatScopeFor()) => {
    ownOrDescendants(scope,'.chat-group.user .chat-bubble[data-message-text]').forEach(bubble=>{
      const raw=bubble.getAttribute('data-message-text')||'';
      const match=raw.match(/^\[deep-think:(?:base|boost|full|marathon)\]\s*/i);
      if(!match)return;
      const text=bubble.querySelector('.chat-text');
      if(!text||text.dataset.pinkieThinkPrefixHidden)return;
      const walker=document.createTreeWalker(text,NodeFilter.SHOW_TEXT);let node;
      while((node=walker.nextNode())){
        if(node.nodeValue?.includes(match[0])){node.nodeValue=node.nodeValue.replace(match[0],'');break;}
      }
      text.dataset.pinkieThinkPrefixHidden='true';
    });
  };

  // Tool labels, counts and sender names are localized per text node by
  // litLabelText (via localizeTree / characterData), which keeps the counts
  // live. Only the summary's accessible name is set here; it is an attribute,
  // so Lit simply rewrites it on its next change instead of failing.
  const localizeToolActivity = (root) => {
    if(isMetreMode())return;
    const scope = root?.querySelectorAll ? root : document;
    ownOrDescendants(scope,".chat-activity-group__summary").forEach((summary) => {
      if (summary.getAttribute("aria-label") !== "碧琪的工具小帮手行动记录") {
        setLocalizedAttribute(summary,"aria-label","碧琪的工具小帮手行动记录");
      }
    });
  };

  let chatProjectionTimer = 0;
  let pendingChatScope = null;
  const scheduleChatProjection = (node) => {
    const scope = chatScopeFromNode(node) || chatScopeFor();
    if (!scope) return;
    pendingChatScope = scope;
    if (chatProjectionTimer) return;
    // Failure/recovery state depends on message order, so it needs one small
    // chat-local pass. It is not a document-wide polling loop: only an actual
    // chat mutation can schedule it, and it is coalesced during streaming.
    chatProjectionTimer = window.setTimeout(() => {
      chatProjectionTimer = 0;
      const current = pendingChatScope?.isConnected ? pendingChatScope : chatScopeFor();
      pendingChatScope = null;
      if (!current) return;
      syncFailureCards(current);
      hideInternalRecoveryTurns(current);
      syncFailureProjectionState(current);
      hideLegacyThinkPrefixes(current);
    }, 350);
  };

  const localizeAddedSubtree = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      localizeText(node);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    localizeTree(node);
    syncBrandChrome(node);
    localizeToolActivity(node);
  };

  // The one full-body pass: at startup, and again only when leaving Metre.
  const localizeWholePage = () => {
    localizeTree(document.body);
    syncBrandChrome(document);
    localizeToolActivity(document);
  };

  const start = () => {
    // One initial pass is needed for already-mounted chrome. From this point
    // on, only the exact newly added subtree is touched. In Metre the setters
    // above drop anything that would say 碧琪.
    localizeWholePage();
    const initialChat = chatScopeFor();
    if (initialChat) {
      syncFailureCards(initialChat);
      hideInternalRecoveryTurns(initialChat);
      syncFailureProjectionState(initialChat);
      hideLegacyThinkPrefixes(initialChat);
    }
    watchBrandTitle();

    // openclaw-app is the stable application mount. Observing it (rather than
    // document.body) keeps portal/splash/background churn out of localization
    // work and avoids a perpetual whole-page scan during streamed output.
    const appRoot = document.querySelector("openclaw-app") || document.querySelector("#openclaw-mount-fallback");
    if (!appRoot || appRoot.dataset.pinkieLocalizedWatch === "1") return;
    appRoot.dataset.pinkieLocalizedWatch = "1";
    window.Pinkie?.domWatch?.createObserver((records) => {
      let chatChanged = false;
      for (const record of records) {
        if (record.type === "characterData") localizeText(record.target);
        if (record.type === "attributes" && ["title", "aria-label", "alt", "placeholder"].includes(record.attributeName)) {
          syncBrandChrome(record.target);
        }
        if (chatScopeFromNode(record.target)) chatChanged = true;
        for (const node of record.addedNodes) {
          localizeAddedSubtree(node);
          if (chatScopeFromNode(node)) chatChanged = true;
        }
      }
      if (chatChanged) scheduleChatProjection();
    })?.watch(appRoot, {childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["title", "aria-label", "alt", "placeholder"],});
  };

  window.addEventListener('laolao:modechange',()=>{
    if(isMetreMode()){
      for(const [node,change] of translatedNodes){
        if(!node.isConnected){translatedNodes.delete(node);continue;}
        if(pinkieWording.test(change.to)&&node.nodeValue===change.to){node.nodeValue=change.from;translatedNodes.delete(node);}
      }
      for(const [element,attributes] of translatedAttributes){
        if(!element.isConnected){translatedAttributes.delete(element);continue;}
        for(const [name,change] of attributes){
          if(!pinkieWording.test(change.to)||element.getAttribute(name)!==change.to)continue;
          if(change.from===null)element.removeAttribute(name);
          else element.setAttribute(name,change.from);
        }
      }
      localizeWholePage();
      return;
    }
    localizeWholePage();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();

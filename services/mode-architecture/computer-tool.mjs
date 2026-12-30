import {pcDuetEnabled, requireDuet, duetPlan, disablePcDuet} from './pc-duet.mjs';
// computer：像人一样看屏幕、操作任何软件。底层是 cua-driver：优先按控件操作，在后台做，不抢用户的鼠标和焦点。
//
// Mac 走 App 自带的 CuaDriver（系统授权在它名下）；Windows 走常驻子进程，一次动作几毫秒到几十毫秒。
import {pathDrag} from './path-drag.mjs';
import {MOUSE, mouseRun} from './mouse-basics.mjs';
import fs from 'node:fs';
import {officeBridge,OFFICE_TOOLS,SHEET_TOOLS} from './office-bridge.mjs';
import {prepareComputerSave} from './artifacts.mjs';
import path from 'node:path';
import {resolveGatewayCliEntry, runProcess} from './mode-constants.mjs';
import {withDesktopLease, parallelArgs, PARALLEL_NOTICE, windowDrag, rememberDragFrame, windowForm, WINDOW_CHECKS, windowChecks, windowStatus, windowFind, windowProbe, windowWait, windowTransfer, windowRelay} from './parallel-control.mjs';
import {startWorker, beginWindowRelay} from './live-screen.mjs';
import {agentHalo} from './windows-halo.mjs';
import {appBrowserAvailable} from './app-browser.mjs';
import {runtimeDist} from './session-titles.mjs';

function computerToolResult(value, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return {
    content: [{type: 'text', text}],
    details: typeof value === 'string' ? {text: value} : value,
    isError,
  };
}

// Mac 的 CuaDriver 把截图放在回复的 JSON 里。原样当文字交回去，模型看不到画面，上下文还被塞满。
const PICTURE = /^(?:iVBORw0KGgo|\/9j\/)/;
function cliResult(json) {
  const data = json?.structuredContent || json || {};
  const content = Array.isArray(json?.content) ? json.content : [];
  const block = content.find(item => item?.type === 'image');
  const picture = [block?.data, data.screenshot_png_b64, data.screenshot].find(v => typeof v === 'string' && PICTURE.test(v));
  if (!picture) return computerToolResult(json);
  const {screenshot_png_b64, screenshot, ...rest} = data;
  const text = json.structuredContent ? {...json, structuredContent: rest, content: content.filter(item => item?.type !== 'image')} : rest;
  const result = computerToolResult(text);
  result.content.push({type: 'image', data: picture, mimeType: picture.startsWith('/9j/') ? 'image/jpeg' : 'image/png'});
  return result;
}

// 这台 Windows 的常驻执行器。没装组件（旧安装包、ARM 电脑）时返回 null。
const SLOT = Symbol.for('pinkie.computerWorker');
export function windowsDriver(slot = globalThis) {
  if (process.platform !== 'win32') return null;
  if (slot[SLOT] !== undefined) return slot[SLOT];
  const dist = runtimeDist(resolveGatewayCliEntry()), root = dist && path.join(dist, '..', 'package.json');
  // 控件编号只在同一个进程里有效，所以留久一点再退出。
  return slot[SLOT] = root && fs.existsSync(path.join(dist, '..', 'node_modules', '@trycua', 'cua-driver')) ? startWorker({root, pointer: true, holdBetweenCalls: false, onCrash:disablePcDuet, idleMs: 15 * 60_000}) : null;
}
// Only inspect installed components. The App may publish its endpoint after
// gateway startup, so refresh that flag when a relevant turn is planned.
export function startupControlProfile(environment=process.env,driver=windowsDriver(),platform=process.platform) {
  if(platform!=='win32' || !pcDuetEnabled())return;
  const overlay=environment.PINKIE_HALO_OFF!=='1' &&
    ['PinkieHalo.cs','pinkie-pointer.png'].every(name=>fs.existsSync(new URL(name,import.meta.url)));
  const desktop=!overlay?'unavailable':driver?'background_only':'read_only';
  const inspect=()=>({desktop,embeddedBrowser:appBrowserAvailable(environment),
    fast:environment.PINKIE_BROWSER_DESK==='1'});
  const initial=duetPlan(inspect);
  return initial && {initial,inspect};
}
// 用户从手机上接管时，正在做的一串动作马上停。
export const interruptComputer = (slot = globalThis) => slot[SLOT]?.stop('用户接管了电脑，这串动作停在中间。等交还后重新看画面再继续。');

const OFFICE_GUIDE = 'Windows 演示文稿用 ppt，outputFile 填全新 .pptx，arguments 填 input_file?、steps:[{op:"slide"},{op:"text",page:1,x:60,y:80,w:600,h:60,text:"标题",size:32}]、pdf?、preview_page?。页从 1 起，坐标为磅。改副本，按页回读，检查 warnings 和预览。' + '跨软件只用用户指定的工作区根目录文件，禁止读取私人聊天或代发。computer 的 arguments 传 input_file、channel=wechat|qq；chat_sheet 另传 layout=lines（姓名：消息）或 timestamp（姓名 日期 时间换行正文），.txt 转 .xlsx；sheet_drafts 另传 recipient=收件人列名、template（含 {{列名}}），Windows 简单单页 .xlsx 或 Excel/WPS 导出的 .csv、.tsv 或 Unicode 制表符 .txt 转未发送 .txt。默认 UTF-8/带 BOM 的 UTF-16LE，已知旧中文编码才传 encoding=gb18030。顶层 outputFile 填新文件名，不覆盖、不操控窗口。';
const TABLE_GUIDE = '表格仅用工作区内指定的简单 CSV、TSV、Excel Unicode .txt 或 Windows 单表 .xlsx。用 arguments.input_file、key（唯一编号列名）；sheet_compare 输出差异，sheet_fill 仅按编号补空格且有冲突整批停止，另给 other_file、other_key、mapping:[{from:"对照列",to:"主表列"}]。sheet_move 整行重排，传 move_keys（按期望顺序的编号字符串数组）及 before_key 或 after_key。只读用 preview_only:true，不填 outputFile；执行必须把顶层 outputFile 指定为新的 .xlsx 数据副本，不保留原格式，不发送。';
const WINDOWS_GUIDE = [
  '操作这台 Windows 电脑上已经打开、支持后台动作的软件：查看、点按、打字、滚动、拖动。不抢用户的鼠标和焦点。',
  '除已授权的 window_path 外，'+PARALLEL_NOTICE,
  '只在能力不确定时用 control_profile 检查驱动、提示层和内置浏览器配置，不读屏、不唤醒软件。',
  '传文件给联系人、填写打开窗口用 computer_flow 的 send_files、choose_files。网页附件用 app_browser upload。',
  '需要仅在本机展示某个已核对窗口时用 window_capture {pid,window_id}，只返回捕获状态，不传图。可与原有后台动作搭配。',
  '网页任务走 app_browser；常规桌面写入必须给 pid、window_id，delivery_mode 只能是 background。',
  '1. 已知完整窗口标题时直接 get_window_state {window_title:"完整标题"}，自动定位唯一窗口并返回 pid、window_id 和控件，默认不带图；找不到或重名再用 list_windows。',
  '2. get_window_state {pid, window_id, query?} 看控件和截图。每个控件一行，编号是 "<snapshot_id>:<行号>"，填到 element_token。再看同一个窗口加 since:"latest"，只回变化。',
  '3. 已经知道的动作放进一次 run_steps，直接调用无需先 describe_tool：arguments 传 {pid, window_id, steps:[{tool:"set_value", args:{element_token:"...", value:"..."}}, {tool:"click", args:{element_token:"..."}}], observe:{}}，一轮做完并带回结果。不要一步一轮。',
  '   有明确的结果提示时，在 run_steps 的 arguments 填 expect_label（预期出现的完整新状态文本，非输入值），并带 pid、window_id；若已返回「已确认预期状态文字」及/或文件更新回执，即已完成主机核验，直接回复用户，无需再额外截图重读。未验证不代表失败，先核实，切勿重复提交。',
  '优先文件/办公接口，网页用 app_browser，原生控件用后台 UIA。遮挡窗口可用 window_path_view + window_path，单点 path 配 input:{kind:"text",text}、{kind:"select",start,end}、{kind:"key",key}、{kind:"click"} 或 {kind:"wheel",delta}。点击、滚轮和消息拖动必须给 expect:{x,y,color:"#RRGGBB"}。未确认只读核查。',
  '复杂拖动例外：window_path_view 传 pid、window_id、window_title，45 秒内 window_path 传 capture_id、path:[{x,y,pause},{x,y,ms}]，可加 keys、button、control、expect。跨窗先分别取图，传 destination_id，终点加 target:true。',
  '常规后台拖动用 window_drag：先 get_window_state 传 pid、window_id、include_screenshot:true 取原图，45 秒内传 pid、window_id、window_title、capture_id、截图像素 from_x/from_y、to_x/to_y、duration_ms（200–3000）和 expect_label（预期新状态文字）。不用于聊天、敏感操作和文件投递。无凭据、画面变化、后台不支持就停下，不改用低层拖动。原地长按再移动：网页用 app_browser drag 的 holdMs。原生后台长按仅支持明确提供 PinkieHold1:路线:标识:ready 的应用，先确认用户指定的路线含义，改用 window_hold_drag，传相同的窗口身份、capture_id、expect_label 及 route（仅路线名）、hold_ms（200–3000），不传坐标。禁止直接点击协议按钮；无接入就停下，慢拖不是长按。',
  '找窗口 window_find：title_contains 给至少两字的标题片段，只列候选。后续 window_probe 和 window_wait 均需核对过的 pid、window_id、window_title（完整标题）。',
  '核对窗口按钮和字段 window_probe：names 给 1–8 个准确名称，只读不点，不回传输入值。状态 listed 不代表可安全操作。',
  '等待明确状态 window_wait：expect_labels 给 1–4 个完整静态提示，可加 stop_labels 异常提示和 wait_ms（默认 6000，上限 20000）。只读，already_present 表示本来就有；出现文字不证明导出成功，超时或冲突停下，不重放。',
  '多窗口只读：window_blanks 查漏填，window_match 按顺序对照首窗与其余窗口的文本框（至少两窗），window_checklist 逐项核对静态状态文字和异常。arguments.windows 给 1–4 个 {pid,window_id,window_title,names}，每项 names 为 1–8 个准确名称，微信/QQ/WPS 加 context_label；清单可加 stop_labels。结果按顺序，未见不代表不存在。只用简单非敏感字段。',
  'window_duplicates 按完全相同原文找重复组，window_total 合计同单位整数数量。沿用 windows 给 2–4 个独立窗口，每窗 names 仅一个相同名称。合计限数量、件数、人数、份数、箱数、库存数量、Quantity 或 Count，0–999999999，无前导零。缺值不下结论。',
  '进度模板 window_status：window_titles 传 1–4 个完整窗口标题，一次只读提取状态文字，找不到或有重名不猜。',
  '微信、QQ 和 WPS 的 window_transfer / window_form 必须在对应窗口参数中带 context_label（用户指定的会话或工作表完整名称），来源也要。先用 window_probe 带 context_label 核对；无唯一活动标题、发生切换或无法确认就停，不改用低层动作，不发送。',
  '跨三个窗口传短文本用 window_relay：arguments 的顶层是终点，另给 source 和 via；三处各有 pid、window_id、window_title，微信/QQ/WPS 另带 context_label。单项三处各指定 field；多项改用 arguments.mapping:[{from,via,to}]，1–8 组字段名，不与 field 混用。preview_only:true 只读预检。一次核对全链路，先中转再到最终草稿，不覆盖、不发送，回读未确认停下。',
  '跨软件短文本转填 window_transfer：目标 pid、window_id、window_title 放 arguments，来源放 source:{pid,window_id,window_title}，mapping:[{from:"项目",to:"标题"}]。限用户指定的 1–8 对不同窗口非敏感普通 Edit，值不经过对话，不覆盖、不提交。preview_only:true 只预检。已有冲突、暂停或未确认时停下，勿重放。',
  'window_transfer 与 window_relay 的 preview_only:true 仅预检，diff.rows 按 at（via 中转、destination 目标）和 fieldIndex（从 1 开始）列出 same 同值、empty 空白、conflict 有冲突、unconfirmed 旧写入未核实。冲突只说明组号与处理建议，不显示字段内容，不能换用低层工具覆盖。',
  'window_relay 返回 resume_id 表示存在未完成接力，断点仅在当前会话、同一驱动内暂存 15 分钟。先把 resume_id 加到原 arguments，传 preview_only:true 重新核对；reviewed:true 且用户确认后才带同一断点继续。缺失、冲突或过期不自动重发。',
  '填表模板 window_form：传入已核对的 pid、window_id、window_title 和 fields:[{name:"标题",value:"草稿"}]。精确定位空白 Edit，批量填写并回读；不覆盖已有内容，不提交，不能用于密码。',
  '4. 鼠标：click 左键、right_click 右键、double_click 双击，用 element_token 或截图里的 x、y。滚轮 scroll {direction:"up|down|left|right", amount:3, x?, y?}。按住左键拖 drag {x, y, direction:"up|down|left|right", distance} 或 {from_x, from_y, to_x, to_y, duration_ms?}。都要带 pid、window_id。滚轮和拖动会自动带回做完后的截图。',
  '5. 鼠标动作都在后台做，不动用户的鼠标。回执说没有效果就换控件编号、键盘或别的位置再试；还不行就告诉用户这个软件现在操作不了哪一步。遇到 background_unavailable 就停下说明，不重放已经执行的步骤。',
  '键盘：press_key、hotkey、type_text 都带 pid、window_id 发到指定窗口。系统限制：很多软件在后台收不到 Ctrl、Shift、Alt 组合键（菜单里写着快捷键的老式软件、控件上标了快捷键的除外），浏览器和用网页技术做的软件收不到后台按键和打字，终端和部分老框架软件也收不到；回 background_unavailable 就换控件点按或 set_value，还不行照实说。复制粘贴用的是和用户共用的剪贴板。',
  '6. 常规动作只操作已核对窗口内的控件或窗口截图坐标，禁止 target:desktop、run_script。软件没开时用 launch_app {name} 或 {path} 打开，不抢前台。',
  '陌生或改版表单：window_form 使用 preview_only:true 核对每个目标，字段可附 aliases（最多 3 个已核准同义名称，不要推测），plan.fieldIndex 是字段序号，choiceIndex 从原名 1 算起。只有唯一的 empty 可写，同值跳过，冲突或 unconfirmedIndex 只读核对，禁止重放。预览不代表写入授权。',
  '参数不确定时用 describe_tool（动作名放 arguments.name），全部动作用 list_tools，详细用法用 get_guide。',
  '哪些步骤要先问用户，按系统提示里的【授权】来；密码和验证码让用户自己输。',
].join('\n');

function progress(update, stage, text) {
  if (!update) return;
  try { Promise.resolve(update({content:[{type:'text',text}],details:{stage}})).catch(()=>{}); } catch {}
}

// 裁掉 UIA 树里既没有控件索引 [N] 也没有名称/值的纯结构占位行，减少 Office/Electron 窗口的无效 token。
export function compactTree(tree) {
  if (typeof tree !== 'string' || !tree) return '';
  const kept = [];
  for (const line of tree.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Unlabelled controls may still be actionable. Remove structural shells only.
    if (/^-\s+(?:Group|Pane|Separator)\s+""(?:\s*\[bounds=[\d., -]+\])*$/.test(trimmed)) continue;
    kept.push(line);
  }
  return kept.join('\n');
}

async function runWindows(driver, action, args, timeoutMs, signal, update, show, relayOwner) {
  const end = Date.now()+timeoutMs;
  if(action==='window_capture') {
    const {pid,window_id}=args;
    if(![pid,window_id].every(n=>Number.isSafeInteger(n)&&n>0) || Object.keys(args).some(k=>!['pid','window_id'].includes(k)))
      throw Error('仅接受已核对窗口的 pid、window_id。');
    const status=await relayOwner.driver.capture?.({pid,window_id},end-Date.now()) || 'unavailable';
    const ok=status==='wgc'||status==='print';
    return computerToolResult({ok,status,note:ok?'已在本机显示窗口。':
      ({closed:'窗口已关闭。',minimized:'窗口已最小化。',protected:'窗口受保护。'})[status]||'暂时无法捕获窗口。'},!ok);
  }
  if (action==='window_path_view'||action==='window_path') {
    const {image,...result}=await pathDrag(driver,action,args,relayOwner,end);
    const response=computerToolResult(result,!result.ok);
    if(image)response.content.push(image);
    return response;
  }
  if (action==='window_drag'||action==='window_hold_drag') {
    const result=await windowDrag(driver,args,end,signal,(stage,text)=>progress(update,stage,text),relayOwner,action==='window_hold_drag');
    return computerToolResult(result,!result.ok);
  }
  if (WINDOW_CHECKS.includes(action)) return computerToolResult(await windowChecks(driver,action,args,end,signal));
  if (action==='window_find') return computerToolResult(await windowFind(driver,args,end,signal));
  if (action==='window_probe') return computerToolResult(await windowProbe(driver,args,end,signal));
  if (action==='window_wait') return computerToolResult(await windowWait(driver,args,end,signal,(stage,text)=>progress(update,stage,text)));
  if (action==='window_status') return computerToolResult(await windowStatus(driver,args,end,signal));
  if (action==='window_transfer'||action==='window_relay') {
    const transfer=action==='window_relay'?windowRelay:windowTransfer;
    const result=await transfer(driver,args,end,signal,(stage,text)=>{
      driver.activity?.(stage);
      progress(update,stage,text);
    },show,relayOwner);
    return computerToolResult(result,!result.ok);
  }
  if (action==='window_form') {
    const result=await windowForm(driver,args,end,signal,(stage,text)=>{
      driver.activity?.(stage);
      progress(update,stage,text);
    });
    return computerToolResult(result,!result.ok);
  }
  let prefix='', matchedTitle;
  if(action==='get_window_state' && args.window_title!==undefined) {
    // Bind a text-only read to one exact window. Do not select a foreground,
    // partial or "most likely" match, and never infer a target for a write.
    const {window_title:title,pid,window_id}=args;
    if(typeof title!=='string' || !title.trim() || title.length>512 || window_id!==undefined || args.target!==undefined ||
       (pid!==undefined && (!Number.isSafeInteger(pid) || pid<=0))) throw Error('请提供完整标题和可选的进程编号，或直接用 pid、window_id。');
    if(signal?.aborted)throw Error('已取消，未执行。');
    progress(update,'locating','正在定位窗口和控件…');
    const listed=await driver.run({op:'tool',tool:'list_windows',args:{}},{timeoutMs});
    const windows=listed.data?.windows;
    if(listed.isError || !Array.isArray(windows))throw Error('无法读取窗口列表，请检查电脑连接。');
    const matches=windows.filter(w=>w.title===title && (pid===undefined || w.pid===pid));
    const win=matches[0];
    if(matches.length!==1 || ![win.pid,win.window_id].every(v=>Number.isSafeInteger(v)&&v>0))
      throw Error('未找到唯一匹配的窗口。请用 list_windows 核对 pid 与 window_id，不要猜测。');
    timeoutMs=end-Date.now();
    if(timeoutMs<=0)throw Error('定位窗口超时。');
    args={...args,pid:win.pid,window_id:win.window_id,include_screenshot:args.include_screenshot===true};
    matchedTitle=title;
    delete args.window_title;
    prefix='pid='+win.pid+' window_id='+win.window_id+'\n';
  }
  const label = action==='run_steps' ? args.expect_label : undefined;
  if (label!==undefined) {
    if (typeof label!=='string' || !label.trim() || label.length>120 || /[\r\n"]/.test(label) ||
        ![args.pid,args.window_id].every(x=>Number.isSafeInteger(x) && x>0)) {
      throw Error('自动核对需要 pid、window_id 和完整的状态文字；未执行。');
    }
    args={...args};
    delete args.expect_label;
  }
  // run_steps 的 observe 默认不带整张截图，除非调用方显式要求 include_screenshot: true，避免每轮多耗 ~2000 视觉 token。
  if (action==='run_steps' && args.observe && typeof args.observe==='object' && args.observe.include_screenshot===undefined) {
    args={...args, observe:{include_screenshot:false, ...args.observe}};
  }
  args=parallelArgs(action,args);
  if (signal?.aborted) throw Error('已取消，未执行。');
  if (action==='drag') progress(update,'dragging','碧琪正在按住拖动…');
  if (MOUSE.has(action)) {
    const left=()=>Math.max(1,end-Date.now());
    const {reply,note,after,changed,refused}=await mouseRun({action,args,signal,
      send:sent=>driver.run({op:'tool',tool:action,args:sent},{timeoutMs:left()}),
      look:()=>driver.run({op:'tool',tool:'get_window_state',args:{pid:args.pid,window_id:args.window_id,include_screenshot:true}},{timeoutMs:Math.min(8000,left())})});
    return {content:[{type:'text',text:[note,refused?'（background_unavailable）':reply.text||JSON.stringify(reply.data??{ok:!reply.isError,action})].filter(Boolean).join('\n')},
      ...(after?.images||reply.images||[]).slice(0,1).map(image=>({type:'image',data:image.data,mimeType:image.mimeType}))],
    details:{action,mode:args.delivery_mode,...(changed===undefined?{}:{changed}),...(reply.isError?{error:refused?'background_unavailable':reply.text}:{})},
    isError:Boolean(reply.isError)};
  }
  if (action==='run_steps') progress(update,'executing','正在操作电脑…');
  const {text = '', data, images = [], isError:failed} = await driver.run({op: 'tool', tool: action, args}, {timeoutMs});
  const isError = failed || (action==='run_steps' && Array.isArray(data?.steps) &&
    (data.steps.length!==args.steps.length || data.steps.some(step=>step?.ok!==true)));
  if (isError && /background_unavailable|use foreground|foreground delivery/i.test(text)) {
    return computerToolResult({ok:false,action,error:'background_unavailable：当前控件不支持后台操作。'+PARALLEL_NOTICE+' 批量操作可能部分生效，只读核实，不重复执行。',
      completed:data?.steps?.filter(step=>step.ok).length},true);
  }
  const verifiedTarget=action==='get_window_state' && !isError && Number.isSafeInteger(data?.pid) &&
    data.pid===args.pid && data.window_id===args.window_id && Number.isSafeInteger(data.window_id) &&
    (data.tree_markdown || images.length) ? {pid:data.pid,window_id:data.window_id,title:data.window_title??data.title,
      snapshot:data.snapshot_id,capture:images.length ? data.capture_id : undefined} : undefined;
  if(prefix && !isError && (data?.pid!==args.pid || data?.window_id!==args.window_id ||
      (typeof (data.window_title??data.title)==='string' && (data.window_title??data.title)!==matchedTitle)))
    throw Error('窗口已变化，忽略此次读取，请重新核对窗口。');
  if (action==='get_window_state') {
    const capture=pcDuetEnabled() && rememberDragFrame(relayOwner,verifiedTarget ? data : null,images);
    if(capture)prefix+='capture_id='+capture+' ('+data.screenshot_width+'×'+data.screenshot_height+')\n';
  }
  // 说明文字是写给模型看的；控件列表不在里面时补上（裁掉无索引空壳行省 token），都没有就给原始数据。
  const rawTree = typeof data?.tree_markdown === 'string' && !text.includes(data.tree_markdown.slice(0, 200)) ? compactTree(data.tree_markdown) : '';
  const body = [text, rawTree].filter(Boolean).join('\n\n') || JSON.stringify(data ?? {ok: !isError, action});
  if (label!==undefined) {
    // Only an exact, static Text label in the same fresh window counts. Never inspect the command echo.
    let matched=false;
    driver.activity?.('verifying');
    progress(update,'verifying','正在核对窗口结果…');
    if (!signal?.aborted && end-Date.now()>100) {
      try {
        await new Promise(resolve=>setTimeout(resolve,80));
        const {pid, window_id}=args;
        if (!signal?.aborted && end>Date.now()) {
          const fresh=await driver.run({op:'tool', tool:'get_window_state', args:{pid,window_id,include_screenshot:false}},
            {timeoutMs:Math.max(1,Math.min(4000,end-Date.now()))});
          const tree=fresh.data?.tree_markdown;
          matched=!signal?.aborted && !fresh.isError && fresh.data?.pid===pid && fresh.data?.window_id===window_id &&
            typeof tree==='string' && tree.split('\n').some(line => {
              const title = line.trim().match(/^- (?:\[\d+\] )?Text "([^"]+)"(?: \[|$)/);
              return title?.[1] === label;
            });
        }
      } catch { /* A missing observation must not trigger a second write. */ }
    }
    const notice=matched ? `回读同一窗口，已确认预期状态文字「${label}」。无需再额外截图重读。` : '结果未确认，操作可能已经生效；禁止重复执行，请先只读核实。';
    return {content:[{type:'text',text:notice+'\n'+body}, ...images.map(image=>({type:'image',data:image.data,mimeType:image.mimeType}))],
      details:{action,verification:matched?'label_seen':'unconfirmed'},isError:Boolean(isError)};
  }
  return {content: [{type: 'text', text: prefix+body}, ...images.map(image => ({type: 'image', data: image.data, mimeType: image.mimeType}))], details: {action, ...(verifiedTarget?{observed:verifiedTarget}:{}), ...(isError ? {error: text} : {})}, isError: Boolean(isError)};
}

export function cuaEndpoint(environment = process.env) {
  const raw = String(environment.OPENCLAW_CUA_DRIVER_ENDPOINT || '').trim();
  // 走到这里说明这台 Windows 没带执行器组件；别让碧琪以为稍后会连上而反复重试。
  if (!raw && process.platform === 'win32') throw new Error('这台 Windows 电脑上没有 computer 桌面执行器，不要重试它。computer_flow 仅可只读查看窗口与控件，不执行写入。');
  if (!raw) throw new Error('C.le. 桌面执行器尚未连接，App 会自动重连；请稍后重试当前操作');
  let endpoint;
  try {
    endpoint = JSON.parse(raw);
  } catch {
    throw new Error('C.le. 桌面执行器端点格式无效');
  }
  const binaryPath = String(endpoint?.binaryPath || '');
  const socketPath = String(endpoint?.socketPath || '');
  if (!path.isAbsolute(binaryPath) || !path.isAbsolute(socketPath)) {
    throw new Error('C.le. 桌面执行器端点不完整');
  }
  return {binaryPath, socketPath};
}

// The pinned OpenClaw runtime can publish computer.act on a node, but its
// generic nodes tool intentionally refuses to invoke that command and this
// build has no dedicated cua-computer agent tool. Expose the App-owned private
// driver endpoint as a normal tool so all five modes get the same capability.
export function createCuaComputerTool(
  context = {},
  runner = runProcess,
  environment = process.env,
  driver = windowsDriver(),
) {
  return {
    name: 'computer',
    label: '电脑操控',
    description: (pcDuetEnabled() ? OFFICE_GUIDE + TABLE_GUIDE : '') + (driver ? (pcDuetEnabled() ? WINDOWS_GUIDE :
      '先在后台做，不抢用户的鼠标和焦点。查看窗口用 list_windows 或 get_window_state，软件没开用 launch_app。已核对的窗口用 pid、window_id 和控件编号调用 click、right_click、double_click、set_value 或 run_steps，滚轮用 scroll {direction, amount}，拖动用 drag {x, y, direction, distance}。鼠标动作都在后台做，不动用户的鼠标。网页只用 app_browser。不要重发未确认的写入。密码、验证码请本人输入，发送、付款、删除须按授权规则确认。') : process.platform==='win32' ? '本机未发现后台执行器。网页使用 app_browser，桌面仅可通过 computer_flow 只读查看。'+PARALLEL_NOTICE : '通过 C.le. App 自带的本机桌面执行器查看并操控电脑。没有模式级文件、应用或命令限制。动作都在后台做（不传 delivery_mode:"foreground"），不抢用户的鼠标、键盘和焦点。action 直接填写 CuaDriver 动作名；不确定参数时先用 list_tools，查看单个动作结构时用 describe_tool，并把动作名放在 arguments.name。常用动作有 get_desktop_state、get_window_state、list_apps、list_windows、click、double_click、right_click、scroll、drag、type_text、press_key、hotkey、launch_app、kill_app、set_window_frame、browser_prepare、get_browser_state、browser_click、browser_type、browser_navigate。'),
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        action: {type: 'string', minLength: 1},
        arguments: {type: 'object', additionalProperties: true},
        outputFile: {type: 'string', maxLength: 1024, description: '在窗口保存作品时填工作区内本次输出的确切路径。自动等待文件更新并交付手机，勿填输入文件。'},
        timeout_ms: {type: 'integer', minimum: 1_000, maximum: 600_000},
      },
      required: ['action'],
    },
    async execute(_toolCallId, params = {}, signal, onUpdate) {
      try {
        const action = String(params.action || '').trim();
        if (!action) throw new Error('action 不能为空');
        if (action==='control_profile' || action.startsWith('window_') || OFFICE_TOOLS.includes(action)) requireDuet();
        if (action.startsWith('window_') && !driver) throw Error('需要 Windows 后台驱动，未执行。');
        if(['drag','window_drag','run_steps'].includes(action) &&
           Object.keys(params).some(k=>/hold|dwell|delay|long_?press|press_?ms/i.test(k)))
          throw Error('不能用桌面慢拖代替原地长按，未执行。');
        if (action==='control_profile') {
          // Local presence only: a configured endpoint is not proof of liveness.
          const windows=Boolean(driver) || process.platform==='win32';
          const profile=windows && startupControlProfile(environment,driver,'win32')?.initial;
          if(windows && !profile) return computerToolResult({action,desktop:'unavailable',templates:[]});
          const enabled=profile?.desktop==='background_only';
          return computerToolResult({action,platform:process.platform,
            fileTemplates:[...OFFICE_TOOLS],
            embeddedBrowser:appBrowserAvailable(environment)?'configured':'not_configured',
            browserDesk:environment.PINKIE_BROWSER_DESK==='1',
            ...(windows?{desktop:profile.desktop,
              desktopDrag:enabled?'held_motion_and_opt_in_hold':'unavailable',
              halo:agentHalo.paused?'paused':agentHalo.ready?'ready':'not_ready',
              templates:enabled?[...WINDOW_CHECKS,'window_find','window_probe','window_wait','window_status','window_drag','window_hold_drag','window_capture','window_path_view','window_path','window_form','window_transfer','window_relay']:[],
              note:'仅检查本机配置。网页用 app_browser，桌面优先控件。'}:
              {desktop:'not_verified'})});
        }
        const timeout = Math.min(600_000, Number(params.timeout_ms) || (driver ? 120_000 : 300_000));
        const deadline = Date.now() + timeout;
        if(WINDOW_CHECKS.includes(action) && params.outputFile!==undefined)throw Error('只读核对不接受另存文件。');
        if((action==='window_capture'||action.startsWith('window_path')||action==='window_transfer'||action==='window_relay'||action==='window_drag'||action==='window_hold_drag') && (params.outputFile!==undefined || !driver))
          throw Error('转填或窗口拖动需要 Windows 后台驱动，不支持另存文件。');
        if(action==='window_form'&&params.arguments?.preview_only&&params.outputFile!==undefined)
          throw Error('只读表单核对不接受另存文件。');
        const probe = prepareComputerSave(params, context?.workspaceDir);
        if(OFFICE_TOOLS.includes(action)){
          const preview=SHEET_TOOLS.includes(action)&&params.arguments?.preview_only===true;
          if(!probe&&!preview)throw Error('需要工作区内有效的输出文件名。');
          progress(onUpdate,'checking_file','正在核对文件、字段和输出…');
          const receipt=await officeBridge(params,context.workspaceDir,signal);
          const {image,moreImages=[],...details}=receipt;
          const reply=computerToolResult(details,!receipt.ok);
          if(image)reply.content.push({type:'image',mimeType:'image/png',data:image});
          for(const data of moreImages)reply.content.push({type:'image',mimeType:'image/png',data});
          return reply;
        }
        async function finish(result) {
          if (!probe || result.isError) return result;
          driver?.activity?.('verifying');
          progress(onUpdate, 'checking_file', '正在核对保存的文件…');
          const saveStamp = await probe(deadline, signal);
          const note = saveStamp
            ? '本机已检测到目标文件更新且大小暂时稳定。无需再查是否落盘；这不证明内容正确。'
            : '暂未确认目标文件写入完成，请先只读核对，不要重复保存。';
          return {...result, content:[{type:'text',text:note}, ...result.content],
            details:{...result.details,saveStamp,saveState:saveStamp?'changed':'unconfirmed'}};
        }
        if (driver) {
          // Keep the original single SDK call when disabled. The common input
          // validator and foreground guard apply to both paths.
          if (!pcDuetEnabled()) return await finish(await runWindows(driver,action,params.arguments || {},timeout,signal,onUpdate));
          const result=await withDesktopLease(driver,signal,async scoped=>{
            const relay=action==='window_relay'&&beginWindowRelay(context.sessionKey,_toolCallId);
            let response;
            try{
              response=await runWindows(scoped,action,params.arguments || {},timeout,signal,onUpdate,relay?.show,
                {driver,sessionKey:context?.sessionKey,workspaceDir:context?.workspaceDir});
              return response;
            }finally{if(relay)relay.end(!response||response.isError);}
          });
          return await finish(result);
        }
        const {binaryPath, socketPath} = cuaEndpoint(environment);
        if (process.platform === 'win32' && !['list_tools','describe_tool','check_permissions'].includes(action)) throw Error('未连接可验证的后台执行器。'+PARALLEL_NOTICE);
        let args;
        if (action === 'list_tools') {
          args = ['list-tools', '--socket', socketPath];
        } else if (action === 'describe_tool') {
          const name = String(params.arguments?.name || '').trim();
          if (!name) throw new Error('describe_tool 需要 arguments.name');
          args = ['describe', name, '--socket', socketPath];
        } else {
          args = ['call', action, JSON.stringify(params.arguments || {}), '--socket', socketPath, '--json'];
        }
        const {stdout, stderr} = await runner(binaryPath, args, {
          timeout: Number(params.timeout_ms) || 300_000,
          maxBuffer: 64 * 1024 * 1024,
          env: environment,
        });
        const output = String(stdout || stderr || '').trim();
        if (!output) return finish(computerToolResult({ok: true, action}));
        try {
          return finish(cliResult(JSON.parse(output)));
        } catch {
          return finish(computerToolResult(output));
        }
      } catch (error) {
        const message = [
          error instanceof Error ? error.message : String(error),
          error?.stdout,
          error?.stderr,
        ].filter(Boolean).map(String).join('\n').trim();
        return computerToolResult({ok: false, error: message || '桌面执行器调用失败',
          ...(params.arguments?.expect_label!==undefined ? {verification:'unconfirmed'} : {}),
          ...(params.outputFile ? {saveState:'unconfirmed'} : {})}, true);
      }
    },
  };
}

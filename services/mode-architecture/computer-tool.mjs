// computer：像人一样看屏幕、操作任何软件。底层是 cua-driver：优先按控件操作，在后台做，不抢用户的鼠标和焦点。
//
// Mac 走 App 自带的 CuaDriver（系统授权在它名下）；Windows 走常驻子进程，一次动作几毫秒到几十毫秒。
import fs from 'node:fs';
import {prepareComputerSave} from './artifacts.mjs';
import path from 'node:path';
import {resolveGatewayCliEntry, runProcess} from './mode-constants.mjs';
import {startWorker} from './live-screen.mjs';
import {runtimeDist} from './session-titles.mjs';

function computerToolResult(value, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return {
    content: [{type: 'text', text}],
    details: typeof value === 'string' ? {text: value} : value,
    isError,
  };
}

// 这台 Windows 的常驻执行器。没装组件（旧安装包、ARM 电脑）时返回 null。
const SLOT = Symbol.for('pinkie.computerWorker');
export function windowsDriver(slot = globalThis) {
  if (process.platform !== 'win32') return null;
  if (slot[SLOT] !== undefined) return slot[SLOT];
  const dist = runtimeDist(resolveGatewayCliEntry()), root = dist && path.join(dist, '..', 'package.json');
  // 控件编号只在同一个进程里有效，所以留久一点再退出。
  return slot[SLOT] = root && fs.existsSync(path.join(dist, '..', 'node_modules', '@trycua', 'cua-driver')) ? startWorker({root, pointer: true, idleMs: 15 * 60_000}) : null;
}
// 用户从手机上接管时，正在做的一串动作马上停。
export const interruptComputer = (slot = globalThis) => slot[SLOT]?.stop('用户接管了电脑，这串动作停在中间。等交还后重新看画面再继续。');

const WINDOWS_GUIDE = [
  '像人一样操作这台 Windows 电脑上的任何软件：看窗口和屏幕、点按、打字、滚动、拖动、开关软件。默认在后台做，不抢用户的鼠标和焦点。',
  '怎么又快又准：',
  '1. 已知完整窗口标题时直接 get_window_state {window_title:"完整标题"}，自动定位唯一窗口并返回 pid、window_id 和控件，默认不带图；找不到或重名再用 list_windows。',
  '2. get_window_state {pid, window_id, query?} 看控件和截图。每个控件一行，编号是 "<snapshot_id>:<行号>"，填到 element_token。再看同一个窗口加 since:"latest"，只回变化。',
  '3. 已经知道的动作放进一次 run_steps，直接调用无需先 describe_tool：arguments 传 {pid, window_id, steps:[{tool:"set_value", args:{element_token:"...", value:"..."}}, {tool:"click", args:{element_token:"..."}}], observe:{}}，一轮做完并带回结果；要循环或判断用 run_script。不要一步一轮。',
  '   有明确的结果提示时，在 run_steps 的 arguments 填 expect_label（预期出现的完整新状态文本，非输入值），并带 pid、window_id；若已返回「已确认预期状态文字」及/或文件更新回执，即已完成主机核验，直接回复用户，无需再额外截图重读。未验证不代表失败，先核实，切勿重复提交。',
  '4. 控件列表里没有的（游戏、画布、自绘界面）才按坐标：窗口用 get_window_state 截图里的 x、y；整个屏幕用 get_desktop_state，动作带 target:{kind:"desktop",display_id:"primary"} 和 delivery_mode:"foreground"。',
  '5. 后台做不了（background_unavailable）再改 delivery_mode:"foreground"，会短暂占用鼠标。关键步骤后用 verify_state 或再看一眼确认。',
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

async function runWindows(driver, action, args, timeoutMs, signal, update) {
  const end = Date.now()+timeoutMs;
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
  if (signal?.aborted) throw Error('已取消，未执行。');
  if (action==='run_steps') progress(update,'executing','正在操作电脑…');
  const {text = '', data, images = [], isError} = await driver.run({op: 'tool', tool: action, args}, {timeoutMs});
  if(prefix && !isError && (data?.pid!==args.pid || data?.window_id!==args.window_id ||
      (typeof data.title==='string' && data.title!==matchedTitle)))
    throw Error('窗口已变化，忽略此次读取，请重新核对窗口。');
  // 说明文字是写给模型看的；控件列表不在里面时补上（裁掉无索引空壳行省 token），都没有就给原始数据。
  const rawTree = typeof data?.tree_markdown === 'string' && !text.includes(data.tree_markdown.slice(0, 200)) ? compactTree(data.tree_markdown) : '';
  const body = [text, rawTree].filter(Boolean).join('\n\n') || JSON.stringify(data ?? {ok: !isError, action});
  if (label!==undefined) {
    // Only an exact, static Text label in the same fresh window counts. Never inspect the command echo.
    let matched=false;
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
  return {content: [{type: 'text', text: prefix+body}, ...images.map(image => ({type: 'image', data: image.data, mimeType: image.mimeType}))], details: {action, ...(isError ? {error: text} : {})}, isError: Boolean(isError)};
}

function cuaEndpoint(environment = process.env) {
  const raw = String(environment.OPENCLAW_CUA_DRIVER_ENDPOINT || '').trim();
  // 走到这里说明这台 Windows 没带执行器组件；别让碧琪以为稍后会连上而反复重试。
  if (!raw && process.platform === 'win32') throw new Error('这台 Windows 电脑上没有 computer 桌面执行器，不要重试它。操控软件改用 computer_flow：按名字找窗口和控件、一次连做多步，不用现写脚本。');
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
    description: driver ? WINDOWS_GUIDE : '通过 C.le. App 自带的本机桌面执行器查看并操控电脑。没有模式级文件、应用或命令限制。action 直接填写 CuaDriver 动作名；不确定参数时先用 list_tools，查看单个动作结构时用 describe_tool，并把动作名放在 arguments.name。常用动作有 get_desktop_state、get_window_state、list_apps、list_windows、click、double_click、right_click、scroll、drag、type_text、press_key、hotkey、launch_app、kill_app、set_window_frame、browser_prepare、get_browser_state、browser_click、browser_type、browser_navigate。',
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
        const timeout = Math.min(600_000, Number(params.timeout_ms) || (driver ? 120_000 : 300_000));
        const deadline = Date.now() + timeout;
        const probe = prepareComputerSave(params, context?.workspaceDir);
        async function finish(result) {
          if (!probe || result.isError) return result;
          progress(onUpdate, 'checking_file', '正在核对保存的文件…');
          const saveStamp = await probe(deadline, signal);
          const note = saveStamp
            ? '本机已检测到目标文件更新且大小暂时稳定。无需再查是否落盘；这不证明内容正确。'
            : '暂未确认目标文件写入完成，请先只读核对，不要重复保存。';
          return {...result, content:[{type:'text',text:note}, ...result.content],
            details:{...result.details,saveStamp,saveState:saveStamp?'changed':'unconfirmed'}};
        }
        if (driver) return finish(await runWindows(driver, action, params.arguments || {}, timeout, signal, onUpdate));
        const {binaryPath, socketPath} = cuaEndpoint(environment);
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
          return finish(computerToolResult(JSON.parse(output)));
        } catch {
          return finish(computerToolResult(output));
        }
      } catch (error) {
        const message = [
          error instanceof Error ? error.message : String(error),
          error?.stdout,
          error?.stderr,
        ].filter(Boolean).map(String).join('\n').trim();
        return computerToolResult({ok: false, error: message || '桌面执行器调用失败'}, true);
      }
    },
  };
}

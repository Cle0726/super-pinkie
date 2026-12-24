// computer：像人一样看屏幕、操作任何软件。底层是 cua-driver：优先按控件操作，在后台做，不抢用户的鼠标和焦点。
//
// Mac 走 App 自带的 CuaDriver（系统授权在它名下）；Windows 走常驻子进程，一次动作几毫秒到几十毫秒。
import fs from 'node:fs';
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
  '1. list_windows 找到 pid 和 window_id（没开就 launch_app {name}）。',
  '2. get_window_state {pid, window_id, query?} 看控件和截图。每个控件一行，编号是 "<snapshot_id>:<行号>"，填到 element_token。再看同一个窗口加 since:"latest"，只回变化。',
  '3. 已经知道的动作放进一次 run_steps {steps:[{tool, args}…], pid, window_id, observe:{}}，一轮做完并带回结果；要循环或判断用 run_script。不要一步一轮。',
  '4. 控件列表里没有的（游戏、画布、自绘界面）才按坐标：窗口用 get_window_state 截图里的 x、y；整个屏幕用 get_desktop_state，动作带 target:{kind:"desktop",display_id:"primary"} 和 delivery_mode:"foreground"。',
  '5. 后台做不了（background_unavailable）再改 delivery_mode:"foreground"，会短暂占用鼠标。关键步骤后用 verify_state 或再看一眼确认。',
  '参数不确定时用 describe_tool（动作名放 arguments.name），全部动作用 list_tools，详细用法用 get_guide。',
  '哪些步骤要先问用户，按系统提示里的【授权】来；密码和验证码让用户自己输。',
].join('\n');

async function runWindows(driver, action, args, timeoutMs) {
  const {text = '', data, images = [], isError} = await driver.run({op: 'tool', tool: action, args}, {timeoutMs});
  // 说明文字是写给模型看的；控件列表不在里面时补上，都没有就给原始数据。
  const tree = typeof data?.tree_markdown === 'string' && !text.includes(data.tree_markdown.slice(0, 200)) ? data.tree_markdown : '';
  const body = [text, tree].filter(Boolean).join('\n\n') || JSON.stringify(data ?? {ok: !isError, action});
  return {content: [{type: 'text', text: body}, ...images.map(image => ({type: 'image', data: image.data, mimeType: image.mimeType}))], details: {action, ...(isError ? {error: text} : {})}, isError: Boolean(isError)};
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
  _context = {},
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
        timeout_ms: {type: 'integer', minimum: 1_000, maximum: 600_000},
      },
      required: ['action'],
    },
    async execute(_toolCallId, params = {}) {
      try {
        const action = String(params.action || '').trim();
        if (!action) throw new Error('action 不能为空');
        if (driver) return await runWindows(driver, action, params.arguments || {}, Math.min(600_000, Number(params.timeout_ms) || 120_000));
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
        if (!output) return computerToolResult({ok: true, action});
        try {
          return computerToolResult(JSON.parse(output));
        } catch {
          return computerToolResult(output);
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

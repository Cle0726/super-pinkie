# PC-DUET-1227｜Windows 入口与边界

检查范围：下一版隔离分支，基线 93b6c36。这里的“严格并行”是内置自动桌面工具的执行策略，不是给 Windows 安装全局输入拦截器，也不是一个隔离操作系统。不能由下表推导出所有第三方应用、脚本或插件都不会干扰前台。

| 入口 | 实际路径 | 核实与边界 |
|---|---|---|
| 电脑 / 手机让助手操作已开窗口 | index.mjs 注册 computer → computer-tool.mjs → parallel-control.mjs → live-screen.startWorker → live-worker.mjs | Windows 驱动必须存在；仅允许只读或绑定窗口的后台投递；每次写入前要求提示层验证前台句柄不同、目标 PID 与 HWND 对应。不请求前台降级。启动软件可能激活已有窗口，故拒绝。不是跨软件的原子锁，检查后目标仍可能自行弹窗。 |
| 流程 / 历史模板 | index.mjs 注册 computer_flow → desk.mjs → 同一执行占用锁与 SDK；无驱动时 desk-win.mjs | 先替换变量、整批验证，实际每次重新找控件，旧前台流程拒绝。PowerShell 只读。连续失败 3 次停用重放，保留原记录；新写入流程只能从会话中刚成功的步骤泛化，输入值用变量。流程名、备注仍是本机用户填写的文字，不能当指令或凭证库。 |
| 网页、网页模板 | registerAppBrowserLifecycle → app-browser.mjs → app/inapp_browser_desk.py、inapp_browser_host.py 或 BrowserChromium.mjs | 注册给助手的 Windows 路径固定不主动聚焦，不使用系统打开器，拦截内核 browser；WebView2 的指针与按键走标签内 CDP，Chromium 是独立内核。桌面提示不用于纯网页。用户自己打开预览、接管、系统应用打开文件是不同的路径，不用这些路径兜底。 |
| 人工接管 / 远程画面 | official-service.mjs → registerLiveScreen → pinkie.live.{status,frame,control,input} | 只有接管者可用人工通道；显式人工 input 才有前台输入，接管时中断自动桌面动作。手机只看画面走 frame，不是写入。Windows 完整画面含分层窗，聚焦窗口只叠加原生层认可的位置。浏览器和无位置时不合成光标。 |
| 观察、能力与预热 | phone-work.mjs probe、control_profile、工具说明、启动预热 | probe 只读指定窗口；能力检查只报告平台、配置和就绪状态，配置不等于服务在线，不枚举文档或账号、不触发桌面操作。查看工具说明不应启用额外 SDK 指针。 |
| 一般命令、预览服务、辅助程序 | exec、run_tests、nodes、app_browser serve、shell-run、外部扩展 | before_tool_call 检查前四类中明显的系统输入/剪贴板调用，不做脚本解释器；不承诺覆盖间接调用、动态脚本、独立插件、宿主外部进程。独立程序不受此窗口策略保护。禁止把命令工具作为桌面操作失败后的兜底。 |
| 其他平台 | macOS 现有执行器及 JXA | 不把 Windows 原生 HUD、暂停或无干扰测试结果推广到 macOS。Mac 的前台能力需单独验收。 |

### P3 新增入口（不新增执行通道）

- 共同提示：parallel-control.mjs 的 controlPlan 为 deskHintBlock 和 phonePlaybookBlock 返回本轮分支与只读标记。browserTurnHint 复用 browserReadingHint，不把用户提供的私密字符串写进提示。提示只负责选路，不代表已授权。
- 内置页：app_browser → fast → browser-performance.mjs。find_text 用 terms，prices 不附加字段；目标 pages 为 1–4 个 url 或 tabId。只读模板不能混入 steps、goal 或 vision；复用现有标签锁、用户接管和敏感检查。新建标签读到较长摘要时在同一标签补读一次，地址改变则不混合。scope=snapshot 不是整站扫描。
- Windows：computer → withDesktopLease → runWindows → windowFind / windowProbe / windowWait。window_find 只发 list_windows；后两者只发固定 pid、window_id 且 include_screenshot=false 的 get_window_state，校验完整标题。window_wait 以 750 ms 为间隔，单次最多 20 秒、28 次读取请求；底层只读提供器可能另作一次受限补读。用户暂停、会话取消、窗口变更即停，不在后台留下定时任务。
- 观察提示层：live-screen 的 LOOKING 允许只读动作，desktopRead 恢复写入的条件未放宽。control_profile 只展示有驱动时的模板名，不代表目标控件可用。

未放行条件：同轮长时间输入和移动、等待阶段持续移动、显示器热插拔、多终端断线与恢复、第三方控件突发激活、正式安装包和网关联调。开发阶段仅使用本机合成数据，不应靠测试合格数推断这些条件已经通过。

### P4 执行与手机观看

- app_browser 的 fast template=draft 必须绑定已有 tabId 与当前完整 url，不允许 pages、submitName、steps。浏览器内脚本复用 BrowserControl.js，并同步 Swift 嵌入副本。不能读到可靠的文本框状态就停下，不降级成普通 type。
- computer action=window_transfer 固定两边窗口，用户明确指定字段。来源 source，目标放 arguments 顶层，mapping 仅传 from、to；preview_only 可做预检。每次只写一项，回查双侧，整个过程使用同一桌面任务租约。
- 手机继续调用 pinkie.live.frame。已有安卓/iOS 观看器默认请求 desktop，服务端识别网页工作状态后优先返回 browser（接管除外）。桌面任务恢复原有整屏/聚焦偏好。浏览器使用桌面工具相同的会话派生规则及标签号；多页取首个成功结果，忙碌时截图让位，旧请求和切换后的缓存不可混用。
- Android 测试入口为 tests/windows_browser_desk_live_test.py Live.test_android_follow，调试桥只接受随机测试编号及状态、观看两种方法；测试入口仅在专用 Duet 模拟器上使用。

### P10 · 注册入口核对（Windows，A15）

核查范围是本仓库 services/mode-architecture 在当前工作树注册的工具与服务、现有原生浏览器和随附测试。检查方式：从 index.mjs 的 toolApi.registerTool、各模块 registerTool / registerGatewayMethod 和官方服务绑定出发，复查 startWorker、call.raw、op:input、delivery_mode、系统启动器及键鼠、剪贴板调用。此处只列能产生桌面副作用或影响操控策略的路径。

| 入口群 | 执行和边界 |
|---|---|
| computer、computer_flow | Windows 生产 windowsDriver 固定 pointer:true、holdBetweenCalls:false，自动动作在 parallelArgs、桌面占用锁、startWorker 验证。HUD 关闭 SDK 指针无确认即不投递。UIA 名称、同义备选及保存流程均要重新读当前控件。desk-win 的 PowerShell 只读路径在执行层也拒绝 ui_click、ui_set、keys、focus 等。桌面写入不能切到独立 CLI 或注册其他键鼠。 |
| app_browser、内核 browser | Windows 注册工具 backgroundOnly 禁止系统打开器兜底；内核 browser 由注册钩子阻止。原生 WebView2 指针/按键使用标签内部 CDP，页面自身也可能弹窗，不能把“后台发出”当成所有网页零干扰的保证。app/inapp_browser_host.py 中 external 分支是用户自己选择外部浏览器，不是自动任务后备方式。未绑定代理策略的旧预览 API 仍有显式打开器。 |
| pinkie.live.* 和手机工具 | frame 为已授权观看，input 为本人明确接管的独立输入通道，不交给自动桌面工具。手机接管中止在途网页批次，不关闭用户标签。Windows watch 走独立 probe 读取指定窗口，不授予写入。卡片、简报、课表、文件投递和工作区处理不是桌面驱动。 |
| 独立命令、外部工具、其他平台 | 核心 exec、run_tests、nodes、本机预览命令只做显式输入调用防护，不等于拦截任意脚本。pinkie.shell.run 为独立 operator.admin 路径，遵循自身配置和确认，不受桌面工具占用锁约束。其他插件、系统服务、代理外自行启动的程序、原生应用自发激活、Mac JXA 不属于 Windows 严格并行保证。没有改动用户的权限或拦截全局输入。 |
| 学习、记忆、会话、文件、模型、搜索、白板、协作 | 对本版本注册点和 Windows 驱动调用点交叉查找，未见另一条直接以自动输入身份调用该 Windows SDK 的生产路径。未审计独立私有内核和第三方二进制内部行为。 |

K01/K02/K04 复验了驱动投递、注册离线拒绝、手机断线与交还；人工测试通道只对测试记录器生效。上文早期“未放行条件”是阶段记录，最终剩余项以 ACCEPTANCE 和 REPORT 末尾为准。

### P12 · 写入前权限时点
Windows 自动工具仍固定先过 parallelArgs 和背景目标检查。M01 原生层按当前及所属窗口判断占用，不按整个进程一刀切。M02 从 live-screen.dispatch 到 live-worker.tool 增加单次二次核验；只在受管 Windows 写入跨进程传递 task ID 与短时允许/拒绝结果。无 SDK 重试，暂停与过期不会释放旧队列。核验无法将应用代码、窗口管理器和 SDK 合并成原子操作。手机明确人工接管和 app_browser 的边界不变。

### P15、Q01–Q02

- 网关启动调用 startupControlProfile，电脑和手机提示共用 controlPlan。未连接时不转外部窗口。运行时的独占、提示层和暂停检查继续生效。
- 文件动作 sheet_compare、sheet_fill、sheet_move 共用 officeBridge 和已有作品交付，只读预检不参与屏幕任务。仅限明确指定的工作区根目录文件。
- window_blanks、window_match、window_checklist 共用 windowChecks 和现有桌面租约，受 LOOKING 约束，只调用按句柄绑定的 get_window_state，无截图、不改值、不能据此解除暂停后的写入屏障。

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

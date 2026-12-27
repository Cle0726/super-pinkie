# 碧琪电脑操控｜开发接力卡

**任务 PC-DUET-1227 · 记录日期 2026-12-27 · 已开始执行，按下方记录续做**
必须保留的约定：**碧琪自己的鼠标在操控时必须像氛围动画一样常驻；先把计划写细，避免压缩上下文后丢失。** 之前已选择「严格并行，绝不借用我的键鼠，做不了的步骤停下告诉我」。无须重新询问这两点。

## 开发阶段记录（最新在前）

### F05｜Windows 直接读取单表 XLSX，真实 Excel 和网关复验通过 · 2026-12-27 05:58 -08:00

- 阶段链：1a9b3217e 文件接力、b6e4f10c5 网关、a4a3d9c19 模拟器 8 帧；本次直接 XLSX 生成草稿。真实 Excel 另存文件与 CSV 结果一致，网关重新安装后实测通过。专项 42/42，综合 261 通过、2 项其他平台跳过。最新证据 p5-xlsx、p5-xlsx-gateway、p5-xlsx-guard、p5-final、p5-android。
- 所有输入均为合成样例，未使用用户登录会话，未发送。测试网关、Excel 独立实例、模拟器均已关闭。用户只要模拟器，双屏暂缓。
- 下一步：F04 仍是独立缺口：微信、QQ、WPS 的原生窗口须在额外的独立测试环境和专用账号做，不碰当前电脑中的私人会话。不要把文件兼容或独立模拟器观看当成三方客户端或正式远程链路验收。

### F03｜Android 模拟器跨任务保持浏览器画面 · 2026-12-27 05:53 -08:00

- 真实网关与 WebView2 上一步 b6e4f10c5；本次另在模拟器中插入草稿成功、同名冲突两步，两次均检测到新浏览器采样，画面未切回桌面，8 张截图通过。测试桥与正式配对分开。专属模拟器已关闭。
- 回归 261 通过、2 项跨平台跳过，p5-final.log。F04 三方原生 UI 暂未验（无隔离环境，禁止私用账号）。
- 下一步：减少人工导出：F05 在 Windows 只读处理简单 XLSX，拒绝公式、歧义表和隐藏行，再复测 Excel 并打本地包。

### F02｜真实网关、内置浏览器和跨软件草稿联调通过 · 2026-12-27 05:49 -08:00

- 前置 F01 为 1a9b3217e。隔离网关 2 次独立测试均含重启及防覆盖，WebView2 实测 2 项回读、重试零写入，未配对的屏幕请求被拒。阶段提示与文件交付回归 28/28。日志 p5-gateway、p5-gateway-web、p5-card。无网关进程遗留。
- 只测本地网关与测试表单，没有手机真机或真实聊天账号。微信/QQ/WPS 原生 UI 未验。
- 下一步：F03：专属无窗口安卓模拟器，在浏览器观看中穿插文件整理，验证不切错画面。

### F01｜聊天文本与表格双向转换，真实 Excel 回读通过 · 2026-12-27 04:23 -08:00

- 新增 computer.chat_sheet、sheet_drafts，复用工作区交付，不申请桌面控制。正常文件输入可用，其他操作仍按原有控制门槛。
- 真实 Excel 两轮 5 条，自动化 76 项通过。未接触私人聊天、账号或真实工作簿，未向微信、QQ 发消息；WPS 和微信未检测到，QQ 无专用登录环境。见 REPORT.md。
- 下一步：F02：隔离启动 C.le. 2027.1.9 进行工具调用与重连验收。

### E05｜Android 模拟器与 Windows 内置 WebView2 观看联测通过 · 2026-12-27 04:10 -08:00

- 使用现有 Android 调试版（5bddc0f3）DeskTestActivity，现有全屏观看器持续发送默认 desktop 参数。p4-android-transition.log 验证合成桌面→实际内置网页 A→网页 B→A→等待→合成桌面，六张截图逐张取样均达标。没有按聚焦、没有录制用户桌面。测试页原“草稿未提交”文案被保守策略拒绝，调整的是测试文案而非安全门槛。
- 本轮已有 3593c472a 浏览器草稿、06d91214e 桌面转填、7a5e2596f 手机跟随、6fad6d80e 两端选路和 WebView2 实测。只在本地提交。手机使用模拟器足够，不需要真机。正式配对、网关、安装包、第三方应用兼容性与 iOS 未验。
- 下一步：本轮验收完成，无长操作；模拟器关闭、反向端口已释放。工作目录保留测试模拟器缓存。后续优先验证真实软件兼容性和网络波动；保持当前版本和发布流程不变。

### P4-C｜执行任务提示与内置 WebView2 复测 · 2026-12-27 04:06 -08:00

- 电脑和手机共用选路，明确的网页草稿走既有 fast template=draft，跨软件转填走 window_transfer；只读核对不加通用写入步骤。p4-webview.log 真实 Windows 内置浏览器宿主：两项写入、控件重建、复跑零写入、无焦点事件，另一个会话取不到该标签截图。
- p4-overall.log 262 项，260 通过、0 失败，跳过 2 项（Unix socket、原生 Mac 重连）。另有 P4 模式定向 2/2、Python 内置网页 132 项含 1 个预期失败、安装配置 27 项含 1 个跳过。
- 下一步：E05 安卓模拟器联测，用户明确只需模拟器，不再等真机。已单独启动无窗口 Duet 测试模拟器，完成后关闭并清理。

### P4 补充｜手机观看自动切到内置网页 · 2026-12-27 04:02 -08:00

- 两端手机源码默认发 source=desktop，原实现仅 focus 才跟随。现沿用 app_browser 的会话归属、指定标签截图与 pinkie.live.frame，观看自动跟随本次浏览器目标；平行多页取首个成功页。切换会话或标签丢弃迟到帧；网页暂不可用时发动态等待帧，不回退到个人桌面。用户主动接管仍看整屏。截图避让正在执行的命令，不另开网页通道。
- p4-phone-ready.log：66/66。真实隔离 Chromium 两个页面红→蓝→红，使用现有 JPEG 编码器逐帧验证中心像素，待机帧实际可解码；服务测试另覆盖切页、并发、错误标签、接管及截图清理。未连接物理手机、未启用正式网关或读取个人桌面。
- 下一步：P4-C 完善自然语言选路与边界回归，附示例和可验证备份。

### P4-B｜Windows 跨软件字段转填 · 2026-12-27 03:58 -08:00

- window_transfer：固定来源和目标的进程、窗口号、完整标题，只处理用户指定的短文本字段。preview_only 预检；逐项读取两边，目标最后读取。只写空白，联动同值跳过；控件暂缺只补读一次，来源变化、写入失联、冲突或接管时停止。暂停后需要重新核对两个窗口。无剪贴板、键鼠或脚本兜底，工具结果不带原文。
- p4-transfer-ready.log：67/67。真实 Windows SDK、两个独立进程，WinForms 来源 → WPF 草稿，两项准确到达，目标两次修改，复跑零新增修改；来源没变、两个测试窗均无激活事件。只访问测试进程，测试会话不展示生产提示层。故障、接管和重定位另有模拟测试。不保证不支持标准控件的软件可用；两个进程之间不是原子事务。
- 下一步：按新增要求优先完善手机观看跟随内置标签，再做 P4 路由与隔离回归。浏览器沿用现有 app_browser，不能另建控制通道。

### P4-A｜网页批量草稿与写入前复查 · 2026-12-27 03:54 -08:00

- app_browser fast template=draft：绑定已有 tabId 和当前完整 url，1–8 个简单短文本字段，预检全部、每步回读；同值跳过。DOM 在写入前同步复查版本、可见性、焦点和空值。只有明确未写的页面变化允许重定位一次，不回放失联写入，不存配方。
- p4-draft-ready.log：62 项，61 通过、0 失败、1 项 Unix socket 跳过。隔离 Chromium 三字段：替换第二个控件、自动带出第三项后共写两次，焦点事件为零，无表单提交。复跑零写入；第二个网页在预检后模拟用户填字，实际守卫拒写、补读后保留原文。不是用户真人或第三方网站试验。
- 下一步：P4-B：验证两个独立后台进程间转填与变化时停止。

### P3-C｜两端场景选择、隔离回归和用法 · 2026-12-27 03:50 -08:00

- P3-A 3eadba09b，P3-B 5c8798ea8；本阶段将五个工具接入电脑和手机提示。纯网页不唤起桌面，混合任务分开核对。只读分支不附带已存流程或通用写入提示。补测并修复“本地 Excel”空格导致的错分；新增 SCENARIOS.md 用法。
- p3-final.log：229 项，227 通过、0 失败、2 跳过（Unix socket、原生 macOS 重连）。另有 p3-mode 2/2；浏览器 Python 132 项中 1 项预期失败，安装配置 27 项中 1 项跳过。隔离 Chromium 和屏幕外 WPF 的新工具集成用例均通过；不是手机实机或正式客户端端到端验收。
- 下一步：双屏按用户要求暂缓。优先在隔离账号和测试文件中验证真实第三方软件、手机与网关切换；控件不支持后台时停下说明。不要动正在发布的版本，不借用键鼠，不做无人批准的真人测试。

### P3-B｜Windows 找窗口、查控件、等待状态 · 2026-12-27 03:44 -08:00

- window_find 按标题片段过滤候选；window_probe 用窗口编号、进程、完整标题绑定，一次核对至多 8 个控件，不回传值或操作令牌；window_wait 只比对指定的完整静态提示，区分已有、后来出现、失败、歧义和超时。默认 6 秒，上限 20 秒。只读不点、不截屏，不自动重发任务。
- inspect-halo.log：75/75。真实 Windows 驱动+屏幕范围外的独立 WPF 测试窗口：片段定位、按钮与文本框核对、等待文字由 Rendering 变为 Render complete；无激活、无按钮点击、无截图，不回传测试框内容。仅测试驱动会话不展示提示层。
- 自动测试覆盖目标替换、权限不足、截断、否定文字、错误与成功同时出现、暂停取消及过期租约。模拟提示层验证三个工具共用一次 hold，暂停后不能凭只读摘要解锁写入。没有重跑真人键鼠或双屏。
- 下一步：P3-C：完善手机与电脑两条入口的场景选择，补用法和隔离回归。

### P3-A｜内置浏览器查原文与摘报价 · 2026-12-27 03:40 -08:00

- 新增 fast 模板 find_text（每页同时核对 1–6 个短语）和 prices（保留原币种、单位及上下文）。只读已给出的公开页面，未命中不是不存在，长文同标签补读至多一次；不排名、不跟链接、不提交。
- reading-ready.log：59 项，58 通过、0 失败，Windows 跳过 1 项 Unix socket。真实隔离 Chromium 测试中，超过首次观察长度的报价被找到，隐藏内容未入选，原标签继续查词没有再加载页面；模拟测试涵盖多页、重定向、敏感表单及截断。
- 下一步：P3-B：Windows 后台定位与状态等待。用户指定暂不做双屏。

### 控件暂时无响应的处理｜自动回归完成，保留放行限制 · 2026-12-27 03:34 -08:00

- WPF 提供器在并行测试中出现过控件快照未响应文本。只对同一 PID 和窗口编号、明确要求无图的读取补查一次，暂停或超时则终止，目标替换、二次失效均不放行。无任何写入重试。provider-guard.log 65/65。
- switch-final-2.log：216 项，213 通过、0 失败、3 跳过（物理双屏、Unix socket、真正的 macOS 重连）。含真实后台表单动作 20 轮、原生暂停、182 次模拟跨屏位置检查，最大误差 1 像素。真人切窗测试在 8cf038ab0 完成，之后的只读刷新由自动回归覆盖。
- 本地 Git 分阶段保存，不上传。工作目录的历史备份以输出 pc-duet-local-dev.zip 为最新，勿套用旧包。真人测试、驱动和提示层均已结束。
- 下一步：本轮无需用户再配合。下次有扩展屏时做物理跨屏、不同 DPI 和拔插；仍待长期混合输入、手机/网关、安装包与第三方软件实测，不标记已发布。

### A17 真人切窗验证通过｜用户切离后剩余 16 轮全部完成 · 2026-12-27 03:33 -08:00

- 实际代码 8cf038ab0，switch-human.log。19.951 秒前台变化 3 次，A 在第 4 轮后失去前台，后 16 轮 B 的点击均在其他应用居前时完成。B 20/20、未激活，提示层没有抢前台，剪贴板序号没有变化。12 个一秒时段有移动，13 次点击前 600ms 内观察到移动。此处 focusLoss=true 是目标条件，不是失败。
- 301 次图层采样无缺失，等待末段 38 次原生位置检测无漂移；末段本人没有可观测的鼠标移动，不能据此证明所有静止情景。真人键入和切窗移动分轮通过。新步骤已写入计划和验收表。
- 自动化冷启动回归 switch-final.log 另发现 WPF 偶发返回控件暂未响应占位符，不能据此写入。修复与复查作为下一提交保留。
- 下一步：记录只读刷新和最终回归证据；待真实第二块屏幕和长时间混合输入。

### A07 返工｜把切窗改为必要验收动作，取消因 A 失焦而中止 · 2026-12-27 03:29 -08:00

- 用户指出上一版验收方向不合格。已撤下未开始的旧测试（human-mouse-03.log 0 轮，不计结果）。新测试点击其他应用不停止、不抢回前台；必须有切换、至少 5 次操作在其他窗口居前时完成并核对后台结果。只统计切换/移动次数，不输出其他窗口名称或鼠标轨迹。
- 原生验证也补了一项真实竞态：切换瞬间若系统前台句柄短暂为空，只做有限次只读复查，不把空前台当授权，也不重试已发操作。前台确实是 B、目标已变化、暂停、持续无法核验时均拒绝投递。switch-1.log 34 项通过，含过期回执和暂停中断；switch-smoke.log 3/3。
- 下一步：用更新的 --mouse 试验允许用户主动离开 A，核对有几次写入在其他窗口居前时仍然正常完成。

### A07 鼠标分项第二轮｜用户确认主动切窗中断 · 2026-12-27 03:27 -08:00

- human-mouse-02.log 在第 10/20 轮中断，B 未激活，93 次图层采样无缺失。用户后续确认点了其他地方；不算碧琪抢焦点，也不记通过。这是测试台的前台约束，生产路径不会因任意切窗而停止。
- 增加仅区分测试窗、后台目标、提示层、其他或无前台的诊断，不记录外部窗口标识；键盘测试仍需编辑框保持焦点，鼠标测试不再对只读占位文字要求输入焦点。fixture-focus.log 自检 3/3。调整指针后 displays-small.log 182 次检查最大偏差 1px，物理双屏跳过。pointer-regression.log 208 项 206 通过 2 跳过。
- 下一步：最后再做一次只移动鼠标的 20 轮试验，用户可关闭退出。如不便配合，不按已通过记录。

### A03/A06｜按实际箭头高度调小，拆出只移动鼠标的测试模式 · 2026-12-27 03:23 -08:00

- pointer-original.log、pointer-195.log：150% 缩放下系统箭头可见高 27 像素，原碧琪高 57 像素，改为 19.5 DIP 绘制后可见高 27 像素。减弱光影、缩小点击波纹和按压幅度，停靠中心对齐状态条；聚焦流画面缩略图改为 18–24 像素。四周 64 DIP 光晕不变。
- smaller-1.log 54/54，新加四角与五档 DPI 下可见尺寸、尖端偏移验证。测试工具新增 --mouse，单独检查等待期碧琪指针漂移，修正辅助结构引用后 fixture-small2.log 3/3。
- 下一步：请用户在测试窗口 A 内持续移动鼠标，核对后台 20 次动作及等待期的指针是否漂移。

### A05｜原生窗口模拟多屏通过，实际副屏未接入 · 2026-12-27 03:20 -08:00

- tests/halo-displays.test.mjs：真实 Win32 分层窗口，使用测试时钟和虚拟布局，不安装虚拟显示器，不改系统屏幕设置。首轮因编译时固定 false 被 Add-Type 提升为错误，改为仅在物理测试中生成屏幕数判断。
- displays-run2.log：左、右竖屏、上、下四种拓扑与 100/125/150/200% 四档缩放，182 次原生位置验证，最大误差 1 像素；含暂停中拔除、缩放变化、无效位置恢复、旧窗口销毁。实际仅 1 屏，2560×1600、150%，双屏实机用例明确跳过。
- 下一步：先继续真人鼠标实测；有扩展屏后单独复测真实跨屏及拔插。

### A07 真人第一轮｜打字及常驻图层有实测，持续移动证据不足 · 2026-12-27 03:20 -08:00

- human-01.log：29 秒，人工窗口 A 输入 20 位全部正确、13 个一秒时段有输入，11 次点击前 1.2 秒内有输入；WPF 后台 B 20/20，未激活。A 无失焦、剪贴板序号未变，350 次采样唯一指针、四周边框、暂停按钮均存在。
- A 内仅 34 次移动事件，1 个一秒时段、1 次点击前 600ms 观察到移动，未达到预设门槛。humanOverlap=false，故退出码 1；保留部分证据，不宣称持续键鼠并行已通过。
- 下一步：拆出只移动鼠标的独立测试模式，并在测试框中显示有效移动时间，避免反复打字。

### A07｜新增可复用的真人并发验收工具 · 2026-12-27 03:17 -08:00

- 上一批代码已提交 8e6871380。新增 tools/live-driver/duet-human.mjs 与 duet-fixture.ps1，只能显式启动。真人模式由用户在测试窗 A 点击开始，后台 B 是本次新建的唯一操作目标。期间只统计 A 内数字匹配、鼠标移动、焦点和剪贴板序号变化，以及测试渲染器自身的图层数量。不读取其他应用文字、不保存键值或坐标。
- 初次自检发现 WPF 按钮及内部文本同名，改按控件类型和名称精确定位。fixture3.log：--smoke 3/3，55 次采样指针、四边和按钮均存在，无失焦或剪贴板序号变化。离屏无有效坐标，指针停靠，不能当真人结果。
- 下一步：由用户在 A 中输入指定数字并移动鼠标，同时 B 执行 20 轮。只对实际完成的范围记验收。

### 本地版本管理｜固化上一轮开发成果 · 2026-12-27 03:14 -08:00

- 已核对分支和最新 origin/main 基线均为 93b6c36fa。上轮的 22 个代码和测试文件、验收计划与历史接力卡作为一个互相依赖的本地检查点提交。原代码补丁已验证；不伪造早期时间或历史分拆。
- 用户选择只保留本地提交，不推送、不打开 PR。现在可配合真人输入，Windows 仅报告一块活动显示器。
- 下一步：实现单独的测试编辑器和可人工触发的真实并发试验；多屏另做模拟测试。

用户要求按阶段更新接力卡，**仅本地分阶段提交，不推送、不开 PR、不发版**。以当前分支 Git 日志和 progress/PC-DUET.md 为准。下方补丁为早期开发检查点，不包含后续提交。

### P2｜已完成四场景对照与本机回归，未放行发布 · 2026-12-27 03:01 -0800

- 当前分支 feat/pc-duet-1227，基线 93b6c36，17 个已跟踪文件与 5 个新增代码/测试文件，另有 briefs/pc-duet-1227 文档。没有提交、合并、推送或发版。**先读 REPORT.md、ENTRIES.md、ACCEPTANCE.md；下方早期检查点仅用于追溯。**
- 最终 regression-final.log：211 项，209 通过、0 失败、2 跳过（Unix socket、真实 Mac）。其中 Windows 真实后台 WPF 20 轮通过，模拟编辑器 92 次追加，未观察到鼠标位置、前台窗口、剪贴板序号变化，选区正常；原生暂停后立即继续并读回，没有补发第二击。另跑 WebView2 真实后台窗口测试 1/1；Python 浏览器 132 项中 1 项预期失败，安装相关 27 项中 1 跳过；模式入口 2/2。
- 本机新旧四场景各冷、热 20 次，共 320 样本。按标题核对四个窗口的工具调用 4→1，单字段填入并核对 3→1。表单 P95、网页冷启动本轮变慢，不宣称所有场景提速。原始数据 desk-bench-20.json、browser-bench-20.json；基准为动效补充前的功能版本，不能拿来表示完整客户端延迟。
- 补丁 pc-duet-1227-development.patch 已对干净 HEAD 临时索引做正向校验并在现工作区反向校验；git diff --check 通过。输出备份 SHA256 460F1E3C9404415389E950CFBD15AAC7DBD25DD492B9DEAB50E692BFEC688B37。不要在已含这些改动的工作区重复套用。
- 下一阶段需要独立的真人前台输入环境、双屏热插拔与真实手机/网关联调，未完成之前不能放行。不要在用户正在工作的正式桌面发送模拟键鼠。

### P0-A 增补｜动态状态文字、等待动效、计时 · 2026-12-27 02:59 -0800

- 操控条按实际阶段显示「碧琪正在思考 / 调用工具 / 操作 / 找窗口 / 读取窗口 / 填写 / 核对结果 / 等待响应 / 复查」，失败、暂停立即停止忙碌效果。三个微光点只调整透明度；系统关闭动画时保持静态。非关键快速状态按 420ms 合并；单阶段持续 4 秒后显示已用秒数，满一分钟显示分:秒。浏览器和未开始整机操作的普通聊天不点亮提示。
- motion2.log：63/63；regression-motion.log：210 项，208 通过，2 跳过。程序从现有 C# 原生绘制方法离屏输出 205 帧的 halo-activity.gif、上下对照 halo-preview.png；为合成示例时间线，不是用户桌面录像。新增验收 A16。
- 此后补充了等待前台校验期间取消的保护、崩溃时只自动恢复一次暂停界面。下一步收集最终回归、对照数据和待验证项。

### P0-B 复查｜等待可中断、继续不接受旧坐标 · 2026-12-27 02:55 -0800

- 驱动重置会立即取消批次中的延时并释放执行占用。p0-wakeup.log 43/43，其中真实 WPF 编辑 20 轮，按钮测试在暂停后 1ms 内观察到旧批次已退出；立即恢复并重新读取，原定第二击没有补发。此 1ms 是控制器确认后的观测间隔，不是用户按下到响应的完整耗时。
- 恢复后拒绝旧控件编号和无法对应新截图的坐标；附加禁止剪贴板菜单与可能切换窗口的组合键。回归发现中断回执缺少 unconfirmed，补回后 p0-resume2.log 69/69。接到新要求：正在工作和等待要有明确动效。下一步更新原生条并测试。

### P1-B｜配置、指针回执与入口检查 · 2026-12-27 02:51 -0800

- 新增 computer.control_profile，只读报告可用配置（不声称服务在线）。原生层仅反馈已验收的坐标；停靠清除位置。手机聚焦不再借用上一次 SDK 坐标，文档查询不重启第二只指针。提示层崩溃时先中断，稍后仅尝试恢复暂停按钮，不恢复任务。
- 保存 Windows 流程需来自本会话最近 10 分钟内成功的步骤；输入值必须参数化；连续失败三次只读检查、不重放。补查 exec / run_tests / nodes / 网页预览命令中明显的系统输入调用。入口详见 ENTRIES.md，通用脚本和第三方软件不能据此宣称系统级隔离。
- p1b-again.log：87 项通过，零跳过。合成控制覆盖了旧回执、暂停时切换、能力查询、连续失败和桌面与网页切换；未完成真人键鼠/多显示器复测。后续按 P2 整理本机基准与回归。

### P1-A｜场景选择与真实内置浏览器内核 · 2026-12-27 02:45 -0800

- 电脑和手机发起的任务共用选择提示，网页优先内置 app_browser；dates 按原文找有效日期与时间，links 只列可见入口。桌面 window_status 一次列窗、分别读状态，单个窗口缺失不丢其他结果；window_form 先检查全体字段，每次后续写入前重新绑定并核对，最后回读，不提交。拒绝同名、受保护、已有冲突内容。Windows 拒绝直接 launch_app：最小化启动不等于不会激活已有窗口。
- 日志 p1a.log：92 项，91 通过，1 项 Unix socket 跳过。Windows 下使用独立 Chromium headless shell 1187 和本地测试页，实际验证只访问目标页、日期原文准确、只列公开链接，未点隐藏链接或下载；原有浏览器真实标签、人工交还测试也通过。修复旧测试在 Windows 上先删 Chromium 正占用目录的问题。并非运行了 Mac 或用户当前的客户端。
- B03/B04 的变更、重名、跨站、敏感页等边界主要是合成回执；仍需完整客户端联调。下一步 P1-B 运行时能力与入口审查。

### P0-B 第二段｜Windows 20 轮实机与原生按钮 · 2026-12-27 02:37 -0800

- 扩展 tests/parallel-control-real.test.mjs；真实 WPF 测试窗口 B 进行 20 轮读取、后台填入不同值、点击按钮，逐次检查最终字段、点击计数和是否曾激活；独立合成编辑器 A 同期定时追加 65 次，内容与选区均正确。前台窗口、系统剪贴板序号和鼠标位置在本轮采样中各变化 0 次。A 是程序内模拟编辑，并非真人持续打字或移动系统鼠标，故 A07 仍保留实地复验。
- 日志 native-20.log：20 轮全部通过，热执行中位 94.5 ms、P95 153 ms（本地窗口测试，不含网络或模型）。对本次创建的原生按钮窗口派发按钮抬起消息，暂停真实进行中的两步点击，提前恢复后等到原定时刻，第二次点击未发生，窗口计数精确为 23。没有动用户真实鼠标。
- 下一步补充入口审计、暂停竞态和 P1 场景模板对照。

### P0-B 第一段｜暂停、目标绑定、并发保护 · 2026-12-27 02:36 -0800

- 两条自动桌面工具共用一个执行占用标记。批次保留单次模型调用，但逐步下发：每次写入前由原生 HUD 验证 PID、窗口句柄和当前前台窗口；正在使用的目标不写。暂停代次变化使余下步骤失效；旧流程填已有内容须核对 previous。继续后的成功回读按会话、调用编号、目标匹配。
- 新增 parallel-control.test.mjs，guard3.log 7/7 通过。batchgate.log 18/18 通过，覆盖 WPF 实机。暂停按钮与网关联合实测、20 轮并发及边界加固仍待做。

### P0-A 增补｜加宽四周光晕 · 2026-12-27 02:33 -0800

- 按用户新增要求调整四边的渐变范围。在 1080p、100% 缩放下为 64 像素，原为 22 像素；限制最大覆盖范围，保持亮边 2 像素。存量窗口照常点击穿透。
- p0a-width.log：9 项通过，原生位图抽样验证四个方向和内圈透明度。下一步继续 P0-B。

### P0-A 指针生命周期 · 2026-12-27 02:31 -08:00

- 实机先复现：旧 HUD 在时钟 0 毫秒报 missing pointer，两个新用例均失败，见 red-halo.log。已改 PinkieHalo.cs：初始停靠、持有中不空闲淡出、暂停冻结、恢复清旧位置、切窗停靠、实际绘制后才报告可见。同步 windows-halo.mjs 和 live-screen.mjs。
- Windows PowerShell 5.1 编译真实分层窗口，用测试时钟走到 5 分钟，开关动画各一遍，经按钮自己的消息处理流程验证暂停/继续、退场、静止不重绘；负坐标及多 DPI 仅为几何测试。不是五分钟真实计时，也不是物理双屏实测。
- halo-residency、windows-halo、live-screen、parallel-control-real 共 32 项通过（p0a.log）。接下来 P0-B：暂停代次、同目标复核、执行前严格检查和 20 轮并发实测。

---

## 1. 恢复时第一件事

从下列目录读 `PLAN.md`、`ACCEPTANCE.md` 和本文件，不要从主目录旧分支重新开工。以最上面的最新记录为准，以下是计划阶段的历史检查点。

```powershell
Set-Location -LiteralPath 'F:\Projects\pinkie-wt\pc-duet-1227'
git branch --show-current
git rev-parse HEAD
git status --short --untracked-files=all
git diff --stat
Get-Content -Raw -Encoding utf8 briefs/pc-duet-1227/PLAN.md
Get-Content -Raw -Encoding utf8 briefs/pc-duet-1227/ACCEPTANCE.md
Get-Content -Raw -Encoding utf8 briefs/pc-duet-1227/HANDOFF.md
```

- 隔离工作区：`F:\Projects\pinkie-wt\pc-duet-1227`；分支 `feat/pc-duet-1227`；基线 `93b6c36fa1eaeece8dbbf7cb9722be3b6fc0472d`，开工时的 origin/main。主仓库 `F:\Projects\super-pinkie` 检出的是历史分支，禁止在那里改、切换或清理。
- **最初检查点的记录（现已变化）**，14 个已跟踪文件有变更，另有新模块 `parallel-control.mjs`、新实机测试 `parallel-control-real.test.mjs` 及计划目录。没有 commit、push、PR、合并或发版。不要 reset、clean、强制 checkout、丢掉未跟踪文件或盲目重放补丁。
- 本地仅代码备份（含两个新代码文件，共 16 个文件）：`work/pc-duet-1227-source-checkpoint.patch`。已在当前工作区通过 `git apply --check --reverse` 的只检查模式。仅当工作区丢失时，先在相同基线新建空白工作区，用 `git apply --check` 确认后才考虑恢复。不要对现有工作区重复应用。计划文本另有 outputs 副本。
- 读仓库 `AGENTS.md`、`docs/ARCHITECTURE.md`、`briefs/program-1120/CONCURRENCY.md`。恢复前复核正在发版及并行工作的文件认领。不要推送、合并或发版；正式应用、真实用户目录和网关 18789 不用于测试。
- 工作目录是隔离环境，不是已安装客户端。不要以旧分支、源代码注释或假驱动的通过代替真实结果。

## 2. 历史存档：最初检查点（非当前进度，勿按表中旧待办重做）

以下服务文件相对 `services/mode-architecture/`。

| 文件 | 检查点现状 | 下一步 |
|---|---|---|
| PinkieHalo.cs | 已写原生暂停/继续按钮和不激活窗口样式，C# 可编译；原静止淡出仍在 | **第一优先**：搜索 idlePtr、1980、located、SetPaused、reportVisible；首次停靠、无坐标常驻、暂停冻结、先绘制再确认 |
| windows-halo.mjs | 已写 pause/resume、visible 管道、等待就绪和丢失保护 | 补断管、过期回执、连续暂停/恢复、不同持有者交错验证 |
| live-screen.mjs | 驻留进程与任务的边框持有期分开，浏览器段释放同一会话，已写本地暂停和继续后读屏检查 | 当前 freshSessions 按会话而非目标，继续后需细化到窗口与代次；验证手动接管优先级 |
| computer-tool.mjs、parallel-control.mjs | 已有限制前台/回退的初版；后台批次、window_form、window_status、窗口与字段核对、意图提示 | 复核所有参数形式，补直通和绕路入口审计；窗口状态、敏感字段、取消重试等负例不能省 |
| desk.mjs、desk-win.mjs | Windows 写操作和保存的流程改走后台驱动；PowerShell 不再提供前台输入、聚焦和粘贴写入 | 缺驱动、旧流程、混合截图、切换目标、同窗并发补测；旧流程不可静默重放 |
| app-browser.mjs、browser-performance.mjs、phone-playbooks.mjs | 内置浏览器优先与无焦点请求、dates / links 模板、手机和桌面场景提示初版 | 日期误匹配和可见链接需专测；真实内置宿主、浏览器切换与提示层联调未完成 |
| setup.py、installer/macos/apply-theme.sh | 新共享模块加入安装清单 | 对照 Windows 打包产物与 macOS 兼容性；不动内核版本 |
| tests/ | 适配 computer-tool、desk、phone-desk 旧样例；新增隔离 WPF 实机用例 | 新增 P0 行为回归。原样例的非法输入改为合法目标，不等于已充分验证拒绝逻辑 |

**重要的已知反例**：旧 PowerShell 控件调用即使不移动真实鼠标，也曾让隔离 WPF 目标窗口被激活（`native6.log`）。不能把 UIAutomation 等同于不会抢焦点。已将写入改走后台 SDK；当前合成 WPF 窗口未激活。驱动对窗口标题实际返回字段是 `window_title`，不能只看 `title`。Windows 表单与不同 UI 框架的识别能力可能不同，需要分别验收。

## 3. 历史存档：最初检查点的测试证据

- 已重跑 20 个测试文件：**160 项，157 通过、0 失败、3 跳过**。跳过的是 Unix socket、真实隔离 Chromium 和 macOS 重连。日志 `work\checkpoint.log`。
- 另跑一个原生 Windows 实机测试：**1 通过**，用仓库锁定的 @trycua/cua-driver 0.85.0 和本地合成 WPF 窗口，验证 window_form、后台批次、保存按钮计数、后台流程回放、未激活合成窗口以及任务后空闲驱动不保持边框。日志 `work\checkpoint-native.log`。
- `git diff --check` 通过。新文件不在普通 git diff 中；打包、提交前单独核对。
- **没有验证**真实用户持续打字并发、所有第三方软件、真实暂停按钮中断长任务、静止指针常驻、跨显示器、真实手机观看、全部模板、实际提速、全量打包和当前正式客户端。不可写成已验证。

## 4. 隔离复测命令

最终复测以 REPORT.md 及附件中的 REPLAY.md 为准。核心测试名称如下（在下面的隔离环境配置后执行）：

```powershell
$env:PINKIE_PARALLEL_TEST_ROOT="$w\drv\package.json"
$env:PLAYWRIGHT_BROWSERS_PATH="$w\pw\isolated"
$env:PINKIE_TEST_MAC_RUNTIME="$w\pw"
$names='computer-tool desk live-screen windows-halo phone-work phone-desk phone-memory phone-profile mac-browser-performance app-browser-windows-fallback app-browser-windows-endpoint browser-fast browser-first-frame browser-memory browser-pointer mac-browser-desk mac-browser-recovery app-browser-abort-stop-reject app-browser-serve-stop-tree-b86 code-health-ratchet halo-residency parallel-control parallel-control-real parallel-browser-real artifacts-project installers-skip-migrated macos-build-ships-installer-deps'.Split(' ')
$files=@($names | ForEach-Object { "tests/$_.test.mjs" })
node --test --test-concurrency=3 $files
```

下方为最初检查点的复测方法，保留用于回溯。

仅在本工作区运行，使用原有隔离驱动。不要运行会在用户正常桌面合成真实键鼠动作的其他实机测试。无须新装正式应用。

```powershell
Set-Location -LiteralPath 'F:\Projects\pinkie-wt\pc-duet-1227'
$w=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\2026-12-27\new-chat\work'
$env:TEMP=$env:TMP=$w
$env:HOME=$env:USERPROFILE="$w\user"
$env:APPDATA="$w\user\AppData\Roaming"
$env:LOCALAPPDATA="$w\user\AppData\Local"
$env:OPENCLAW_STATE_DIR=$env:PINKIE_STATE_ROOT="$w\user\state"
$env:OPENCLAW_HOME="$w\user"
$names=@(
  'computer-tool'
  'desk'
  'live-screen'
  'windows-halo'
  'phone-work'
  'phone-desk'
  'phone-memory'
  'phone-profile'
  'mac-browser-performance'
  'app-browser-windows-fallback'
  'app-browser-windows-endpoint'
  'browser-fast'
  'browser-first-frame'
  'browser-memory'
  'browser-pointer'
  'mac-browser-desk'
  'mac-browser-recovery'
  'app-browser-abort-stop-reject'
  'app-browser-serve-stop-tree-b86'
  'code-health-ratchet'
)
$files=$names | ForEach-Object { "tests/$_.test.mjs" }
node --test --test-concurrency=3 @files *> "$w\recheck.log"
if ($LASTEXITCODE -ne 0) { throw '先查 recheck.log' }
$env:PINKIE_PARALLEL_TEST_ROOT="$w\drv\package.json"
if (!(Test-Path $env:PINKIE_PARALLEL_TEST_ROOT)) { throw '缺少隔离驱动，不能把 skip 算成实测' }
node --test tests/parallel-control-real.test.mjs *> "$w\recheck-native.log"
if ($LASTEXITCODE -ne 0) { throw '先查 recheck-native.log' }
Get-Content "$w\recheck.log","$w\recheck-native.log" | Select-String 'pass|fail|skipped'
git diff --check
```

## 5. 每次停工前更新

保存：最近完成的验收编号、变更文件、最后成功命令、失败样例、下一步具体到函数和断言、本地提交或补丁、是否有正在跑的进程。每次恢复先看接力卡，再以工作区实际内容为准。当前没有需要等待的测试任务。

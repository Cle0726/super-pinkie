# 提示词：让碧琪有自己独立的一套鼠标键盘

直接复制下面整段给接手的人（或 AI）就能开工。写于 2026-12-30。

---

## 背景

仓库 `Cle0726/super-pinkie`（碧琪桌面版）。产品主人要的是一句话：**我用自己的鼠标键盘时，不影响碧琪；碧琪也能自由地开软件、点、打字、按组合键。**

现在（2.5.60）碧琪在 Windows 上是“往窗口发消息”的后台输入，不是第二套键鼠，所以有这些做不到的：

| 做不到的 | 原因 |
|---|---|
| 大部分 Ctrl / Alt 组合键（记事本这类经典菜单快捷键除外） | 发消息改不了系统的按键状态 |
| 往 Chrome、Edge、Electron 这类软件窗口里打字 | 这类窗口丢弃发来的按键消息 |
| 部分 WPF / Tk / GTK 软件、终端 | 同上或驱动拒绝 |
| 按 Ctrl+C 复制会盖掉用户的剪贴板 | 同一个桌面只有一个剪贴板 |
| 打开软件那一下可能抢一下焦点（随即还回来） | 系统启动程序的行为 |
| 鼠标悬停 | 驱动没有后台悬停 |

已有的相关代码：

- `services/mode-architecture/computer-tool.mjs`：`computer` 工具入口。
- `services/mode-architecture/desk.mjs`：`computer_flow`（一次发多步）。
- `services/mode-architecture/parallel-control.mjs`：“只许后台”的关卡（`checkMode` / `parallelArgs`）。
- `services/mode-architecture/live-screen.mjs`、`live-worker.mjs`：驱动子进程，`sdkDriver()` / `connectHosted()` 是连驱动的地方。
- `services/mode-architecture/PinkieHalo.cs`、`windows-halo.mjs`：氛围边框和暂停条（只有 Windows 有）。
- `services/mode-architecture/path-drag.mjs`、`PathDrag.cs`（Codex 做的，PR #1378 / #1393）：后台复杂拖动。它的验收报告 `briefs/pc-parallel-io-1228/REPORT.md` 在分支 `feat/pc-parallel-io` 上，开头就写明“不是第二套硬件键鼠”。它能做到后台移动和缩放窗口、原生软件和 Chromium 里点击拖动滚轮、往经典编辑框里写字；上表的组合键和浏览器类软件打字它管不了。
- `tools/pinkie-toolbox/bg-runner.mjs`：在隐藏桌面里启动程序、用调试端口（`cdp-exec`）操作它。只对自己启动的实例有效。
- PR #1406：把自家多拦的动作放开（开软件、点、打字、按键）。先看它合了没有，别重复改。

## 方案：第二个桌面（Windows 子会话）

Windows 自带“子会话”：同一个账号下的第二个桌面，有自己的鼠标指针、键盘焦点和前台窗口，显示在一个普通窗口里。微软的 Power Automate 画中画就是这个办法。
文档：<https://learn.microsoft.com/windows/win32/termserv/child-sessions>

**限制（先告诉用户，别藏）**

- 家庭版不支持。家庭版保持现在的后台模式。
- 第一次开启要管理员确认一次。
- 同一时间只能有一个子会话。
- 用户桌面上已经开着的软件，在第二个桌面里看不到，要在里面另开。微信这类单开软件、Office 不能两边同时开。
- 浏览器两边要用不同的用户数据目录。
- 文件和账号是共用的，这不是安全隔离。

### 要做的

起点是 `tools/pc-child/`（`ChildDesktop.cs` 宿主窗口、`probe.ps1` / `inside.ps1` 试验、工作流 `pc-child-desktop.yml`）。试到哪一步见本文末尾。

1. **宿主窗口**：窗口名“碧琪的桌面”，用 `ChildDesktop.cs` 的做法连接；默认关闭，用户在设置里打开才启用；不共享剪贴板、磁盘、打印机；客户端注册表 `RemoteDesktop_SuppressWhenMinimized=2` 让最小化后照常工作。
2. **里面的代理**：子会话登录时自动启动一个小进程（开机自启项里判断“当前会话号等于 `WTSGetChildSessionId` 才继续”），由它用 `connectHosted()` 的办法起 `cua-driver`，把命名管道地址写给外面。命名管道要只允许当前账号访问。
3. **路由**：开启后，`computer` 和 `computer_flow` 的驱动调用连到子会话里的驱动（`sdk.CuaDriver.connect(管道)`）。子会话里可以用 `delivery_mode:"foreground"`（那是碧琪自己的键鼠），所以组合键、浏览器类软件打字都能做。用户桌面那一侧仍然只许后台，`parallel-control.mjs` 现在的关卡不能因此放宽。
4. **照旧的停手**：登录、验证码、支付照现在的规矩停下请用户接手。暂停条的“暂停”对子会话里的操作同样有效。
5. **开不了就退回**：家庭版、没开启、连接失败，都退回现在的后台模式，并用一句话告诉用户原因。
6. **安装清单**：新增模块要同时加进 `setup.py` 和 `installer/macos/apply-theme.sh` 的文件清单；单文件不超过 1500 行；界面文件加行要过健康检查（`tools/health`）。

### 怎么验

- 试验脚本三轮（窗口可见、最小化、移出屏幕）：里面能点、能打字、能 Ctrl+A / Ctrl+C、能截图；外面的鼠标位置、前台窗口、剪贴板没变。
- 真机（Windows 11 专业版）：用户一边在自己桌面打字移鼠标，碧琪一边在第二个桌面用记事本、Edge、一个 Electron 软件打字和按组合键；两边都不丢字、不串。
- 家庭版：提示清楚、退回后台模式、不弹系统错误。
- 账号带 Windows Hello PIN 或微软账号时能不能自动进子会话。
- 重启、睡眠唤醒、锁屏以后还能不能用。

## Mac

Mac 没有子会话。从驱动代码看（CuaDriver 0.22.0），后台打字、按键、快捷键、开软件都按进程投递，不用把软件切到前台；带修饰键的点击需要前台。**这些没有在真 Mac 上试过。**
要做的：在 Mac 上逐项试（备忘录、Safari、Chrome、一个 Electron 软件），记下哪些要切前台、哪些会移动用户的指针；要切前台的就停下说明，不偷偷切。

## 顺带的小事（不挡主线）

- 家庭版下往浏览器类软件打字：可以对碧琪自己启动的实例走调试端口（参考 `bg-runner.mjs` 的 `cdp-exec`），用户已经开着的那个不行。
- 复制类快捷键执行前后保存并还原用户剪贴板。

## 交付要求

- 从最新 `main` 切分支，开 PR，不自己合并、不发版。
- 提交者和作者用仓库主人自己的账号，不加 AI 署名（见 `AGENTS.md`）。
- 没验过的写在 PR 描述里，别写成验过。
- 子会话的代码照微软文档自己写。网上同类开源项目有的是 GPL 协议，不要抄。

## 试到哪一步了（2026-12-30）

- GitHub 测试机（Windows Server 2025）上：开启子会话成功；系统远程桌面控件连到本机，开出了“碧琪的桌面”窗口；随后系统弹出 Windows 安全登录框要账号密码，测试机给不了，停在这里。放行本机凭据的组策略试过，还是弹。
- 所以第二个桌面里能不能点、打字、按组合键，最小化或移出屏幕后还能不能用，剪贴板是否隔开，**都没验过**。
- 两个验证脚本本身在同一个桌面里跑通了：点得到、打得出字、Shift 选中加 Ctrl+C 复制到了、截图正常。同桌面对照里“你的鼠标没动”为否，说明这项检查能查出干扰。
- **第一步**：找一台 Windows 专业版或企业版真机，双击 `tools/pc-child/check-on-real-pc.cmd`，弹出登录框输一次自己的密码，看最后三行中文结果。第二个桌面的窗口别点关闭，跑完它自己收尾。
- 脚本会临时开启子会话、加一个开机自启项、改一项远程桌面设置，跑完都撤掉。中途强行关掉窗口的话，自启项 `PinkieChildProbe`（当前账号的 Run 项）要手动删。

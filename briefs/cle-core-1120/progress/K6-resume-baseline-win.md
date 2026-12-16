# K6 首块 · `resume` 迁移前 Windows 行为对照（#805 A5 · Win，kx3）

> 本文件只是**迁移前基线证据**。本任务**未改任何产品源码**、**未迁移 `resume` 进 cle-core**、**未删任何注入文件**、**未更新 `tests/visual/baseline/` 或 `tests/visual/real-baseline/`**、**未改 `K6-plan.md`**。真正的迁移与删除仍按 K6 计划在 cle-core PR + 碧琪 PR 中完成。
>
> 对应 Mac 侧同一块的记录：`K6-resume-baseline-mac.md`（MK20）。本文件只补它明确标出「需 Windows」的两项：win32 专用用例、Windows 上同场景冒烟；方法、字段和判定口径与 Mac 侧对齐，便于逐行对照。

- 基准提交：`origin/main@e3dcbbf31e031b2b059beffae5c4cb48c3644ba6`（`win/a5-k6-resume-baseline` 切出点）
- 被测注入：`ui/injections/laolao-resume.js`（2611 行，sha256 `c0e740f9726d98a6fc5f34a4bcc17b1996d26c580a1fbf1bd6e25404fbc68843`，与 Mac 侧 MK20 记录的哈希一致）
- 内核清单：`core-manifest.json` 默认 `cle` `2026.7.1-2-c.5`（sha256 `5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`），上游 `openclaw 2026.7.1-2`
- 执行分支：`win/a5-k6-resume-baseline`
- 执行时间：2026-12-03（-08:00）

## 1. 执行环境与工具版本

| 项 | 值 |
|---|---|
| Windows | 11（10.0.26200），win32 |
| Node | v24.16.0 |
| Python | 3.13.13（仅用于 `tools/ui-parity/bundle.py` 覆盖 UI） |
| Playwright | 1.64.1（仓库外 `NODE_PATH`，`F:\Projects\super-pinkie\build\quick-run\m3-4\deps\node_modules`） |
| 浏览器 | Playwright 自带 Chromium headless `156.0.8078.4`（单实例） |
| 隔离网关 | 本机 `npm install openclaw@2026.7.1-2` 到 `F:\tmp\win-a5-resume\gw`（309 包），用包内 `openclaw.mjs gateway run` 起真实网关，随机端口（本轮 **8394**，≠18789） |
| 隔离根 | `HOME`/`USERPROFILE`/`OPENCLAW_STATE_DIR`/`PINKIE_STATE_ROOT`/`TEMP` 全在 `F:\tmp\win-a5-resume\{gwhome,gwstate,gwtmp}` |

**为什么用上游 `openclaw@2026.7.1-2` 而不是 c.5 包**：本机没有现成的 c.5 解包目录（`core-manifest.json` 只登记 URL/sha，本地 `cle-core-v2026.7.1-2-c.5.tgz` 不存在），本单也不授权下载/安装内核包。`resume` 注入本身是纯前端、与内核版本无关（K6 迁移的目标就是把这段前端逻辑搬进内核）；因此用**同版本上游 openclaw 的真实网关**做真实页 + 真实 WS 证据，同时如实标注内核不是 c.5。**这是本文件与 Mac 侧唯一的环境差异，不影响被观测的 resume 行为**（被观测对象是 `ui/injections/laolao-resume.js`，哈希与 Mac 侧一致）。

**UI 覆盖**：`python tools/ui-parity/bundle.py install --root <repo> --control-ui <gw>/node_modules/openclaw/dist/control-ui` → `shared UI install OK: 292 entries, 1786 resources`；`node tools/assets/stamp.mjs` 无输出；`bundle.py check` → `shared UI check OK: 292 entries, 1786 resources`。即真实 Control UI + 真实碧琪注入，不是手写骨架。

单浏览器、单进程；未 `taskkill /im node.exe`，只 `SIGTERM` 自己记录的两个网关 PID；收尾核对无残留监听、无残留 `openclaw.mjs` 进程（见 §5）。

## 2. 已有 `resume` 相关测试实跑（基准 SHA 下，串行）

命令统一为 `node --test --test-concurrency=1 <file>`，在 `e3dcbbf31` 工作区运行，原始输出留档在 `F:\Projects\super-pinkie\build\quick-run\a5-resume\logs\*.tap`。

| 测试文件 | 退出码 | 用例 | 与 Mac 侧对照 |
|---|---|---|---|
| `tests/resume-ui.test.cjs` | 0 | **107/107** 通过（1200ms） | 与 Mac 一致（107/107） |
| `tests/resume-hotspot.test.cjs` | 0 | **3/3** 通过（220ms） | 与 Mac 一致（3/3） |
| `tests/resume-hotspot-2.test.cjs` | 0 | **8/8** 通过（169ms） | 与 Mac 一致（8/8） |
| `tests/windows-resume-status.test.cjs` | 0 | **3/3** 通过（164ms） | 与 Mac 一致（3/3） |
| `tests/windows-shared-chat.test.cjs` | 1 → 见下 | 1 通过 + **1 失败**（win32 专用用例，Mac 侧为 skip） | **Windows 独有缺口，Mac 无法测** |

### 2.1 `tests/windows-shared-chat.test.cjs` 的 win32 专用用例（重点）

Mac 侧记录为「1 通过 + 1 跳过（`{skip: process.platform !== 'win32'}`），需 Windows 补测」。本机实跑结果：

- 用例 1「Windows build verifies the shared renderer after installing the shared bundle」：**通过**（73ms，纯静态断言，任何平台都跑）。
- 用例 2「Windows build checks the shared chat actually referenced by the entry, not an older upstream chunk」：**失败**，`AssertionError: Expected values to be strictly equal: null !== 0`（`windows-shared-chat.test.cjs:34`）。
- 根因：该用例 `spawnSync('pwsh.exe', …)`。本机**没有安装 PowerShell 7**（`pwsh.exe` 不存在；只有系统自带 `powershell.exe` 5.1，`/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe`），`spawnSync` 返回 `status: null` 且 `error.code='ENOENT'`，所以断言拿 `null` 去比 `0`。
- **不是产品缺陷**：为把「环境缺 pwsh」与「脚本本身有问题」分开，用**同一套 fixture**（与测试代码逐字相同的 source/assets 目录）直接跑 `tools/windows-package/check_shared_chat.ps1`：
  - `powershell.exe`（5.1）→ **exit 0**（正例通过）；
  - 三个反例全部被拦住：改坏打包后的 chat 渲染器 → exit 1；入口 import 指向旧 chunk → exit 1；出现第二个共享渲染器 → exit 1；
  - `pwsh.exe` → `ENOENT`（不存在）。
  - 结论：脚本逻辑在 Windows PowerShell 5.1 上完整正确，三个反例都能精准拦截；用例失败**只因为本机缺 `pwsh`**。CI 的 `windows-checks`（GitHub runner 自带 pwsh）不受影响。
- 待办建议（不在本单范围，交 K6-1 或单独小单）：把该用例的 `pwsh.exe` 改成「先找 `pwsh.exe`，找不到回退 `powershell.exe`」，让本机也能实跑；这不改产品行为，只改测试的启动方式。

> **2026-12-14 静态补记**：原记录不变：Windows 本机 1 通过、1 失败，Mac 侧 1 通过、1 跳过。只看用例 2：#807（`32054ebc`）的 [Windows 首次作业](https://github.com/Cle0726/super-pinkie/actions/runs/46836489971/job/143306110323)整体失败，但该项通过；[重跑](https://github.com/Cle0726/super-pinkie/actions/runs/46836489971/job/143319464358)时作业和该项均通过。
>
> #830（`b487e3c4`）的 [Windows 首次作业](https://github.com/Cle0726/super-pinkie/actions/runs/47141777266/job/144378956069)与 [第 2 次尝试所列作业](https://github.com/Cle0726/super-pinkie/actions/runs/47141777266/job/144417426230)均显示该项通过，起止时间和该项的时间戳相同，不重复计次。两单的 Ubuntu 作业（[#807](https://github.com/Cle0726/super-pinkie/actions/runs/46836489971/job/143319517604)、[#830](https://github.com/Cle0726/super-pinkie/actions/runs/47141777266/job/144417517169)）虽绿，该项均为 `SKIP`。
>
> §2 表中五个测试文件在 Mac 基线 [`b2ac1dbc`](https://github.com/Cle0726/super-pinkie/tree/b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2/tests)、Windows 基线 [`e3dcbbf3`](https://github.com/Cle0726/super-pinkie/tree/e3dcbbf31e031b2b059beffae5c4cb48c3644ba6/tests) 和上述两个 PR 头逐一相同。到 [`17fe08c0`](https://github.com/Cle0726/super-pinkie/tree/17fe08c00d49b388a9d144aaf3c8fec5febaac88/tests)，其中仅 `resume-ui.test.cjs` 的 blob 改变（`65fa8b15` → `1722481d`）。本次未重跑，历史结果不作当前验收。

## 3. 三场景迁移前对照（真实网关 + 真实 `laolao-resume.js`，Windows Chromium 单页）

**方法**：在隔离根写 `openclaw.json`（随机端口 + 随机 token）与两个会话（`agent:main:dashboard:a5resumea`、`agent:main:dashboard:a5resumeb`，各 3 轮，标记 `A5-A-U1/R1…`、`A5-B-…-R3`；文件格式按 openclaw 自己的 v3：`session` 头 + 带 `id/parentId` 的 `message` 条目）。起真实网关 → 打开真实 Control UI → **走真实连接表单填 token**（token 的 localStorage 键按网关 URL 命名空间，手写种子不是产品路径）→ 进 `/chat?session=…a5resumea`。页面证明：`resumeLoaded: true`、注入脚本已加载、pane 会话键 `agent:main:dashboard:a5resumea`、初始 6 条消息。脚本：`F:\Projects\super-pinkie\build\quick-run\a5-resume\run-resume-scenarios.mjs`；原始结果：`...\a5-resume\results.json`。

### A · 切后台 → 回前台（隐藏期间会话新增消息）

| 断言 | 实测 | 结论 |
|---|---|---|
| 期间向会话 A 的 jsonl 追加 1 问 1 答（`A5-A-U4/R4`），再派发 `visibilitychange` + `pinkie:app-foreground` | — | — |
| 停在原会话 | `sameSession: true` | ✅ |
| 未整页重载 | `sameDocNoReload: true`（`framenavigated` 在 A 阶段无新记录） | ✅ |
| 回前台确实触发前台事件 | `foregroundEvents: 1` | ✅ |
| 新消息被回填 | `newMessageBackfilled: true`，消息 6 → 8 | ✅ |
| 同一条不重复 | `duplicateBubbles: 0` | ✅ |
| 无幽灵流式残留 | `busyAfter: false`，`streamingAttrAfter: null` | ✅ |
| 未中止模型 | 全程 `chat.abort` 0 次 | ✅ |

与 Mac 侧逐项一致（Mac：`sameSession/sameDocNoReload/newMessageBackfilled/duplicateBubbles: []/busyAfter: false`）。

### B · 真实 WS 断线 → 重连

| 步骤/断言 | 实测 | 结论 |
|---|---|---|
| 只 `SIGTERM` 自己记录的网关 PID（本轮 26820），保持 2.5s 再重启（新 PID 30924，同端口 8394） | 期间页面显示 WS 连接失败（预期断线） | — |
| 断线期间页面未自行跳会话 | `offlineDocSame: true`，`offlineSameSession: true` | ✅ |
| 网关恢复后重连 | `gatewayRestarted: true`；`framenavigated` 在 B 阶段出现 1 次同 URL 导航 | ✅（见下行说明） |
| 停在原会话 | `sameSession: true` | ✅ |
| 消息列表正确回填、不重复 | 消息 8 → 8，`duplicateBubbles: 0` | ✅ |
| 无幽灵流式残留 | `busyAfter: false`，`streamingAttrAfter: null` | ✅ |
| 未中止模型 | 全程 `chat.abort` 0 次 | ✅ |
| **整页重载** | `sameDocNoReload: false`：断线超过 6s 宽限、`/readyz` 已就绪而 socket 仍未连上时，注入按设计走**一次受控 reload**（`RECONNECT_RELOAD_AT` 30s 内只一次） | ⚠️ 设计内行为，与 Mac 侧记录一致（不是 bug） |
| `pinkie:session-resynced` | 本轮 `resyncedEvents: 0`（受控 reload 后是全新文档，reload 前的监听计数归零） | 与 Mac 侧差异：Mac 记录 `7` 次未 reload 路径。见下 |
| `pinkie:gateway-reconnected` 事件 | `reconnectedEvent: false`（同上，reload 后新文档没有捕获到） | 与 Mac 侧一致（Mac 也是 false） |

说明：B 的「重载」与 Mac 侧同一路径（网关完全重启 >6s、`/readyz` 已就绪的窗口触发 `probeReadyForSocketRecovery` 的受控 reload）。Mac 那次 socket 在 30s 内重连成功、走的是 `pinkie:session-resynced` 增量路径；Windows 这次 socket 重连慢于 6s 宽限，先触发了受控 reload，所以看不到 resync 事件计数。**两种结果都在设计内**：受控 reload 的护栏（30s 内至多一次、保留草稿、只对当前会话）由 `tests/resume-ui.test.cjs` 单测覆盖，本场景只补真实页证据。K6 迁移时必须原样保留该护栏。

### C · 切会话 A → B → A（含在 B 上叠一次前后台）

| 断言 | 实测 | 结论 |
|---|---|---|
| 点侧栏 B 行切到 B | `clickB.found: true`，`bUrl: ?session=…a5resumeb`，`bPaneKey: …a5resumeb` | ✅ |
| B 上不含 A 的消息 | `bHasA: false` | ✅ |
| 在 B 上切后台再回前台 | 仍停 B（`bKeyAfterForeground: true`），`bForegroundEvents: 1` | ✅ |
| 再切回 A | `clickA.found: true`，`a2Url: ?session=…a5resumea`，`a2PaneKey: …a5resumea` | ✅ |
| A 上不含 B 的消息 | `a2HasB: false` | ✅ |
| 两会话均无重复消息 | `duplicateOnB: 0`，`duplicateOnA2: 0` | ✅ |
| 无幽灵流式残留 | `busyOnB/OnA2: false`，`streamingOnA2: null` | ✅ |
| 切换过程不整页重载 | `sameDocNoReload: true`（两次都是 SPA 内导航，`framenavigated` 记录的是同源 `/chat` 路由） | ✅ |

与 Mac 侧逐项一致。

### 3.1 未捕获错误 / 失败请求（如实）

- **`pageErrors: []`**，全程 0 个未捕获 JS 错误（含 resume 路径）。
- **`chat.abort` 调用 0 次**（通过 `page.on('websocket')` 的 `framesent` 抓全部出站帧）。
- 网关日志里的 `unknown method: pinkie.metre.today / pinkie.deepThink.status / pinkie.session.temp.list / pinkie.modelSetup.list / pinkie.work.status` 等：**这是本单用上游 `openclaw@2026.7.1-2` 网关、没有 c.5 内核扩展方法**导致的，与 resume 无关（Mac 侧用 c.5 包，这些方法存在）。如实记录，不影响 A/B/C 的 resume 判定。
- 页面顶部「有可用更新：v2026.12.1」与「项目未就绪 · 目录保护未连接」：上游包在隔离环境的正常提示，与本块无关。

### 3.2 复跑步骤（可复现）

1. 准备：`npm install openclaw@2026.7.1-2` 到 `F:\tmp\win-a5-resume\gw`（约 2 分钟，309 包）。
2. 覆盖 UI：`python tools/ui-parity/bundle.py install --root <repo> --control-ui F:\tmp\win-a5-resume\gw\node_modules\openclaw\dist\control-ui`，再 `node tools/assets/stamp.mjs --root <repo> --control-ui <同上>`，最后 `bundle.py check` 应报 `shared UI install/check OK`。
3. 起网关：以隔离 `HOME/OPENCLAW_STATE_DIR/TEMP` 运行 `node <gw>/node_modules/openclaw/openclaw.mjs gateway run --port <随机≠18789> --bind loopback --auth token --allow-unconfigured`（脚本内记录 PID）。
4. 运行 `node <a5-resume 留档目录>\run-resume-scenarios.mjs <repo> <gw> <workDir>`（`NODE_PATH` 指向仓库外 Playwright）：单 Chromium 浏览器走真实连接表单 → 打开会话 A → 依次跑 A/B/C，结束 `context.close()`/`browser.close()` 并只 `SIGTERM` 自己记录的网关 PID。
5. 断言口径即上表字段；结果写 `results.json`。

## 4. 正式环境零变化证明（C4，只读）

| 对象 | 开工（2026-12-03T14:5xZ） | 收工（2026-12-03T15:3xZ） | 变化 |
|---|---|---|---|
| `~/.openclaw/openclaw.json`（配置） | mtime `2026-12-01 16:43:35.818437100 -0800` | 完全相同 | 无 |
| `%LOCALAPPDATA%\Programs\SuperPinkie`（安装目录） | mtime `2026-12-01 16:38:36.950679600 -0800` | 完全相同 | 无 |
| 18789 监听 | 0 条（无监听） | 0 条 | 无 |

补充：隔离网关的 `HOME`/`OPENCLAW_STATE_DIR`/`PINKIE_STATE_ROOT` 全部指向 `F:\tmp\win-a5-resume\*`，未读写正式配置；`logging.file` 也重定向到隔离根（与 Mac 侧 MK20 记录的「日志泄漏到共享 `/tmp`」不同，本单已避免）。测试结束 `F:\tmp\win-a5-resume` 整体删除，无残留隔离网关进程/监听（已核对 `netstat` 与 `wmic process`）。

## 5. 收尾小结

- **已完成（SHA / 实测）**：在 `e3dcbbf31` 上实跑 5 个已有 resume 测试文件（122 用例：121 通过 + 1 失败，失败仅因本机缺 `pwsh.exe`，同 fixture 用 `powershell.exe` 5.1 正例通过、三反例全拦），并用真实 `openclaw@2026.7.1-2` 隔离网关 + 真实 `laolao-resume.js`（哈希与 Mac 一致）+ Windows Chromium 单页跑通 A/B/C：A 回前台回填新消息不重载不重复、B 断线重启后回到原会话不重复（含一次设计内受控 reload）、C 三连切会话严格隔离无重复无幽灵流式；全程 0 `pageerror`、0 `chat.abort`。
- **与 Mac 侧差异（如实）**：① 网关用同版本上游而非 c.5 包（本机无 c.5 解包、本单不授权下载），导致日志里有一批 `unknown method: pinkie.*`，与 resume 无关；② B 场景 socket 重连慢于 6s 宽限，先走受控 reload，因此没有 `pinkie:session-resynced` 计数（Mac 那次走的是增量路径）；③ `windows-shared-chat.test.cjs` 的 win32 用例在本机因缺 `pwsh` 失败（CI 不受影响）。
- **可继续**：逻辑级回归可直接复用上述 5 个测试；K6-1 迁移时按 `resume-ui.test.cjs` 对齐 `chat-resume` 行为，并保留「30s 内至多一次受控 reload」护栏。
- **建议另开小单**：`windows-shared-chat.test.cjs` 的 `pwsh.exe` 加 `powershell.exe` 回退（只改测试启动方式，不改产品）。
- **待用户 / 待 K5**：`resume` 真正迁入 cle-core `chat-resume`、删 2611 行注入、升 `core-manifest.json` 属 K6-1 正式改动；本文件只提供迁移前对照，不触发任何产品变更。视觉 3× 确定性与棘轮数字属 K6-1 PR 验收项。
- **声明**：本任务**源码零改动**；`git diff tests/visual/baseline/ tests/visual/real-baseline/` 为空；仓库唯一改动为新增本文件。

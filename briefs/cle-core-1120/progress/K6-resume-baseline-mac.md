# K6 首块 · `resume` 迁移前 Mac 行为对照（MK20 / #805 A5 · Mac）

> 本文件只是**迁移前基线证据**。本任务**未改任何产品源码**、**未迁移 `resume` 进 cle-core**、**未删任何注入文件**、**未更新 `tests/visual/baseline/`**、**未改 `K6-plan.md`**。真正的迁移与删除仍按 K6 计划在 cle-core PR + 碧琪 PR 中完成（删除注入留给 K5-3 正式切换 / K5-5 清理）。

- 基准提交：`origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`
- 内核：`cle-core-v2026.7.1-2-c.5`，`coreSha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`
- 被测注入：`ui/injections/laolao-resume.js`（2611 行，sha256 `c0e740f9726d98a6fc5f34a4bcc17b1996d26c580a1fbf1bd6e25404fbc68843`）；实测包内同文件哈希一致（c.5 打包产物 + 真实页缓存均相同）
- 执行分支：`mac/mk20-k6-resume-baseline`（本地提交，未 push）
- 执行时间：2026-12-02（-08:00）

## 1. 执行环境与工具版本

| 项 | 值 |
|---|---|
| macOS | 26.4.1（25E253），arm64 |
| Node | v24.20.0 |
| Python | 3.14.7 |
| Playwright | 1.65.1（`/Users/Admin/pinkie-mac/pw/node_modules`） |
| WebKit（主） | `webkit-2388`（另有 `webkit-2370`） |
| Chromium（辅） | `chromium-1255` / `chromium_headless_shell-1255` |
| 隔离网关 | c.5 包内 `runtime/bin/node` + `runtime/openclaw/openclaw.mjs`，随机端口 **63053**（≠18789），`HOME`/`OPENCLAW_STATE_DIR`/`PINKIE_STATE_ROOT` 全在 `/private/tmp/mk20-resume/gw` 下 |

单浏览器、单进程：全程只开 1 个 WebKit 浏览器，用完立即 `browser.close()`；未并发跑任何测试；未 `pkill/killall` 任何 `openclaw`/`node`；隔离网关只 `kill` 自己记录的 PID（见 §4.2）。

## 2. 已有 `resume` 相关测试实跑（基准 SHA 下，串行）

命令统一为 `node --test --test-concurrency=1 <file>`，在 `b2ac1dbc` 工作区、隔离环境运行。

| 测试文件 | 退出码 | 用例 | 覆盖场景（可复用性） |
|---|---|---|---|
| `tests/resume-ui.test.cjs` | 0 | 107/107 通过（1260.7ms） | **可直接复用**：run-state 发布、回前台刷新头部恢复、分屏逐 pane 恢复、路由切换陈旧结果栅栏、队列恢复幂等、终端同步/重绘、陈旧 busy 作用域、非分屏后台聊天不动、7.1 毒化 WS 单次受控 reload、原生在线时不刷 reload、回前台绝不点停止、历史分页/世代、会话隔离 |
| `tests/resume-hotspot.test.cjs` | 0 | 3/3（280.1ms） | **可直接复用**：原生红色失败条先问问看门狗、同文案不重复问 |
| `tests/resume-hotspot-2.test.cjs` | 0 | 8/8（232.2ms） | **可直接复用**：运行中刷新恢复更早轮次而非只恢复当前轮 |
| `tests/windows-resume-status.test.cjs` | 0 | 3/3（120.3ms） | **可直接复用**：插件检查超时可重试、不假装插件存在 |
| `tests/windows-shared-chat.test.cjs` | 0 | 1 通过 + 1 跳过 | 跳过项为 win32 专用（`{skip: process.platform !== 'win32'}`），**Mac 不可复用**，需 Windows 补测 |

结论：以上测试以 VM harness 加载**真实注入源码**，逻辑级覆盖很强；缺口是**真实 WebKit 页面 + 真实网关 WS** 下的端到端行为证据（§3 补齐）。原始日志已脱敏摘要留档：`/Users/Admin/pinkie-mac/reports/mk20-evidence/existing-tests-summary.txt`。

## 3. 三场景迁移前对照（真实 c.5 隔离网关 + 真实 `laolao-resume.js`，WebKit 单页）

**方法**：起 c.5 包内隔离网关（随机端口 63053，隔离 HOME/STATE），在隔离 `~/.openclaw/agents/main/sessions` 合成两个会话（`agent:main:dashboard:mk20a`、`agent:main:dashboard:mk20b`，各 3 轮，标记 `MK20-A-U1/R1…A-R3`、`MK20-B-…-R3`），用 WebKit 打开真实 Control UI（先走真实连接表单填 token，再进 `/chat?session=…mk20a`）。页面证明：`resumeLoaded: true`、`__laolaoSyncSelectedSession: "function"`、初始 6 条气泡、会话键 `agent:main:dashboard:mk20a`。脚本：`/Users/Admin/pinkie-mac/reports/mk20-evidence/scripts/final-abc.mjs`；原始结果：`…/mk20-evidence/final-abc-results.json`。

### A · 切后台 → 回前台（隐藏期间会话新增消息）

| 断言 | 实测 | 结论 |
|---|---|---|
| 期间向会话 A 的 jsonl 追加 1 问 1 答（`MK20-A-U4/R4`），再派发 hidden→visible + `pinkie:app-foreground` | — | — |
| 停在原会话 | `sameSession: true`，`?session=…mk20a` | ✅ |
| 未整页重载 | `sameDocNoReload: true` | ✅ |
| 回前台确实触发前台事件 | `foregroundEvents: 1` | ✅ |
| 新消息被回填 | `newMessageBackfilled: true`，气泡 6 → 8 | ✅ |
| 同一条不重复 | `newMessageRenders: 1`，`duplicateBubbles: []` | ✅ |
| 无幽灵流式残留 | `busyAfter: false`，`streamingAttrAfter: null` | ✅ |
| 未中止模型 | 全程无 `chat.abort`（见 §4.3） | ✅ |

### B · 真实 WS 断线 → 重连

| 步骤/断言 | 实测 | 结论 |
|---|---|---|
| 只 `SIGTERM` 自己记录的网关 PID（boot 89259），保持 2.5s 再重启（新 PID 90297，同端口） | 期间页面显示 WS 连接失败（console 记录，属预期断线） | — |
| 断线期间页面未自行跳会话 | `offlineDocSame: true`，`offlinePaneKey: …mk20a` | ✅ |
| 网关恢复后重连 | `gatewayRestarted: true`，`resyncedEvents: 7`（`pinkie:session-resynced`） | ✅ |
| 停在原会话 | `sameSession: true` | ✅ |
| 消息列表正确回填、不重复 | 气泡 8 → 8，`duplicateBubbles: []` | ✅ |
| 无幽灵流式残留 | `busyAfter: false`，`streamingAttrAfter: null` | ✅ |
| 未中止模型 | 全程无 `chat.abort` | ✅ |
| **整页重载** | `sameDocNoReload: false`：断线超过 6s 宽限、`/readyz` 报 ready 而 socket 仍未连上时，注入按设计走**一次受控 reload**（`RECONNECT_RELOAD_AT` 30s 内只一次）；导航记录可见 A 会话 URL 连续出现两次 | ⚠️ 设计内行为，如实记录（不是 bug） |
| `pinkie:gateway-reconnected` 事件 | 本轮未观察到（`reconnectedEvent: false`）；重连后的回填由 `pinkie:session-resynced` ×7 证明 | 记录差异 |

说明：B 的“重载”发生在网关**完全重启**（>6s）后、`/readyz` 已就绪的窗口，正是注入里 `probeReadyForSocketRecovery` 的受控路径；K6 迁移时必须保留“30s 内至多一次、保留草稿、只对当前会话”的护栏（`resume-ui` 已有对应单测）。

### C · 切会话 A → B → A（含在 B 上叠一次前后台）

| 断言 | 实测 | 结论 |
|---|---|---|
| 点侧栏 B 行切到 B | `clickB.found: true`，`bKey: …mk20b`，`bHasB: true` | ✅ |
| B 上不含 A 的消息 | `bHasA: false` | ✅ |
| 在 B 上切后台再回前台 | 仍停 B（`bKey: …mk20b`），`bForegroundEvents: 1` | ✅ |
| 再切回 A | `clickA.found: true`，`a2Key: …mk20a`，`a2HasA: true` | ✅ |
| A 上不含 B 的消息 | `a2HasB: false` | ✅ |
| 两会话均无重复气泡 | `duplicateOnB: []`，`duplicateOnA2: []` | ✅ |
| 无幽灵流式残留 | `busyOnB/OnA2: false`，`streamingOnB/OnA2: null` | ✅ |
| 切换过程不整页重载 | `sameDocNoReload: true`（SPA 内切换） | ✅ |

### 3.1 未捕获错误 / 失败请求（如实）

- **无来自 resume 的未捕获 JS 错误**。唯一 `pageerror` 是 `laolao-quota.json` 的 CORS 读取失败——来自 `laolao-usage-stats.js` 在隔离静态服务上取静态配额文件，与本块无关（非 resume 路径）。
- `consoleErrors` 全部出现在 B 的**故意断网关窗口**（`WebSocket connection … failed` / 资源加载失败）；`failedRequests` 含断线窗口的 `/readyz`、`/laolao-stats.json` 失败与 B 受控 reload 时被取消的图片请求，均属预期。
- 环境边界：隔离网关的 `logging.file` 未重定向，落到了共享的 `/tmp/openclaw/openclaw-2026-12-01.log`（K5 已记录的同类泄漏点）；已核对**该日志中不含隔离令牌**（出现次数 0），只有带端口 63053 的脱敏条目。隔离根内仅 `openclaw.json` 与 `.last-good` 含令牌，随目录整体删除。

### 3.2 复跑步骤（可复现）

1. 环境：`export PATH="/Users/Admin/pinkie-mac/py-shim:/Users/Admin/.nvm/versions/node/v24.20.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"`、`export NODE_PATH="/Users/Admin/pinkie-mac/pw/node_modules"`。
2. 准备隔离根 `$R=/private/tmp/mk20-resume/gw`：写 `$R/home/.openclaw/openclaw.json`（随机端口 ≠18789 + 随机 token）、两个会话的 `sessions.json` 索引与 `<sid>.jsonl` 记录、`$R/state/sessions/prefs.json`。
3. 用 c.5 包内 `runtime/bin/node runtime/openclaw/openclaw.mjs gateway run --port <P> --bind loopback --auth token --allow-unconfigured` 以隔离 `HOME/OPENCLAW_STATE_DIR/PINKIE_STATE_ROOT`、`detached` 启动（脚本内记录 PID）。
4. 运行 `node /Users/Admin/pinkie-mac/reports/mk20-evidence/scripts/final-abc.mjs`：单 WebKit 浏览器登录真实 Control UI → 打开会话 A → 依次跑 A/B/C，结束时 `context.close()`/`browser.close()` 并只 `kill` 自己记录的网关 PID（SIGTERM，必要时 SIGKILL），校验端口无监听。
5. 断言口径即上表字段；结果写 `final-abc-results.json`。

## 4. 正式环境零变化证明（C4，只读）

| 对象 | 开工（2026-12-02T06:38:56Z） | 收工（2026-12-02T07:44Z 前后） | 变化 |
|---|---|---|---|
| `~/.openclaw/openclaw.json`（配置） | mtime Nov 30 16:30:58 / inode 1796085058 / 173741 B | 完全相同 | 无 |
| `/Applications/超級碧琪.app` | Nov 30 16:30:19 / 1796085019 / 96 B（目录项） | 完全相同 | 无 |
| `~/Library/LaunchAgents` | Nov 30 23:10:12 / 1796109012 / 1056 B | 完全相同 | 无 |
| 18789 监听 | node PID **11290**（127.0.0.1 + [::1]） | 仍为 PID **11290** | 无 |
| 18789 进程 | `openclaw-gateway`，启动 Tue Dec 1 22:09:47 2026 | 同上 | 无 |

补充：`~/.openclaw` **目录本身**的 mtime 在实测期间持续变化，原因是**用户正在使用的正式 18789 网关**在写自己的运行态（`state/openclaw.sqlite*`、`exec-approvals.json`、`freeze-watch/` 心跳、日志），与 MK20 无关；MK20 的隔离网关 `HOME`/`OPENCLAW_STATE_DIR`/`PINKIE_STATE_ROOT` 全部指向 `/private/tmp/mk20-resume/gw`，未读写正式配置。正式进程（804/811/827 守护脚本、11290 网关）启动时间均早于本任务，全程未重启、未被信号影响。`/private/tmp/mk20-resume*` 已清理；无残留隔离网关进程/端口。

## 5. 收尾小结

- **已完成（SHA / 实测）**：在 `b2ac1dbc`（c.5）上实跑 5 个已有 resume 测试文件（122 用例：121 通过 + 1 win32 跳过，全部退出码 0），并用真实 c.5 隔离网关 + 真实 `laolao-resume.js` + WebKit 单页跑通 A/B/C：A 回前台回填新消息不重载不重复、B 断线重启后回到原会话不重复（含一次设计内受控 reload）、C 三连切会话严格隔离无重复无幽灵流式；全程无 resume 未捕获错误、无 `chat.abort`。
- **可继续**：逻辑级回归可直接复用上述 5 个测试；`resume-ui.test.cjs` 已覆盖受控 reload/不点停止/分屏等关键护栏，K6-1 迁移时按它对齐 `chat-resume` 行为。
- **需 Windows**：`tests/windows-shared-chat.test.cjs` 的 win32 专用用例；以及 Windows 打包产物上的同场景冒烟。
- **待用户 / 待 K5**：`resume` 真正迁入 cle-core `chat-resume`、删 2611 行注入、升 `core-manifest.json` 属 K6-1 正式改动（按计划 cle-core PR 先发版）；本文件只提供迁移前对照，不触发任何产品变更。视觉 3× 确定性与棘轮数字属 K6-1 PR 验收项，届时在改动提交上跑。
- **声明**：本任务**源码零改动**；`git diff tests/visual/baseline/` 为空（0 行）；仓库唯一改动为新增本文件。

# K8 Metre 换代对账与核验 · Windows（#805 A7 · Win）

> 执行者：`kx1` ｜ 分支：`win/a7-k8-win-audit` ｜ 基于 `origin/main@e3dcbbf31e031b2b059beffae5c4cb48c3644ba6`
> 日期：2026-12-03 ｜ 对应 Mac 文档：[`K8-mac-audit.md`](K8-mac-audit.md)（MK22）
> 本单只补 **Windows 侧对账与实机核验证据**：未改任何产品源码、未动 K8-5 默认开关、未删旧 Metre、未扩 K8-6、未改 `tests/visual/baseline/`。

## 0. 本阶段边界

- **只加一份文档**：`briefs/cle-core-1120/progress/K8-win-audit.md`（本文件）。产品源码零改动。
- **不碰正式环境**：未读写 `~/.openclaw` 内容（只 `stat` 元数据）、未启停 18789、未 `taskkill` 任何 `node.exe`/`msedge.exe`。
- **隔离与清理**：临时目录 `F:/tmp/win-a7-k8`（脚本）与系统临时目录里的 `win-a7-k8-state-*`（每次跑完脚本自己 `rm -rf`）；端口 `listen(0)` 随机分配，显式拒绝 18789。
- **真实性红线**：mock / 隔离 shim 一律标明；未安装 / 未登录的引擎如实记「未测」；未打印任何凭据、配置文件内容或环境变量。

环境：Windows 11（10.0.26200）· Node **v24.16.0** · 浏览器 **Microsoft Edge**（Playwright `chromium` channel=`msedge`，headless）。

---

## 1. 本机引擎只读探测（只记版本，不碰凭据）

> 命令只用 `where <bin>` 与 `<bin> --version`；**未读任何环境变量 / 配置文件 / 登录状态**。

| 引擎 | 适配器入口 | 本机二进制 | 版本 | 可用性结论 |
|---|---|---|---|---|
| Claude Code | `adapters/claude.mjs` | `F:\npm-global\claude` | **2.1.330 (Claude Code)** | 已安装；**登录态未测**（不读凭据） |
| Codex | `adapters/codex.mjs` | `F:\npm-global\codex` | **codex-cli 0.172.0** | 已安装；**登录态未测** |
| Antigravity | `adapters/antigravity.mjs`（`agy_acp_server`） | **未找到** | — | **未测（未安装）** |
| （旁证）gemini | 无独立适配器（走 legacy） | `F:\npm-global\gemini` | 0.53.1 | 已安装；登录态未测 |
| （旁证）opencode | 无独立适配器（走 legacy） | `F:\npm-global\opencode.exe` | 1.18.35 | 已安装；登录态未测 |
| （旁证）cursor / grok / kiro / pi | — | cursor 有桌面客户端；其余**未找到** | — | 未测 |

> 与 Mac 的差异：Windows 上 **gemini / opencode 也在 PATH**（Mac 记「未找到」），但两者都没有 `adapters/*.mjs` 入口，走 legacy 路由，不属 K8-2 的三家 adapter。
> Antigravity 两侧都未安装，结论一致。

**适配器源码与 Mac §2 完全一致**（同一 commit 的两侧副本）：

| 文件 | 行数 | 与 Mac 文档对照 |
|---|---|---|
| `adapters/claude.mjs` | 438 | 一致 |
| `adapters/codex.mjs` | 326 | 一致 |
| `adapters/antigravity.mjs` | 220 | 一致 |
| `provider-adapter.mjs` | 92 | 一致 |

因此 Mac §2 的「三家引擎适配器源码差异表」在 Windows 上**同样成立**（同一份源码，跨平台无分支差异）。

---

## 2. K8-0 ～ K8-6 对账（Windows 视角）

> 口径沿用 Mac 三列：**已实现 / 真机或隔离已验 / 还缺**。本节只补 Windows 侧新增或改判的格子。

| 编号 | 内容 | Windows 结论 |
|---|---|---|
| **K8-0** | T3 Code 摸底 | **仍缺隔离真跑样本**（与 Mac 一致：`T3-RUN.md` L108 未合并）。Windows 本阶段未补（不属本单范围）。 |
| **K8-1** | 会话事件流 `thread-events` | **是（纯 Node）**：Windows 上 `thread-events` / `thread-lifecycle` / `pending-requests` / `thread-runtime` / `thread-runtime-entry` 共 **68/68 pass**（§3）。**真浏览器 30s 断线重连**：Windows 隔离 E2E 覆盖了「断线 → 断线前在奏 → 恢复后读数一致」（§5 阶段 4），但未跑满 30s 的时长验证。 |
| **K8-2** | 外部智能体桥 | **部分**：adapter 契约纯 Node 测试 Windows 全绿（§3）。**三家真发消息未验**（Antigravity 未安装；Claude/Codex 登录态未测）。 |
| **K8-3** | Metre 新前台 `apps/metre-web` | **否**：Windows 上同样**无 `apps/` 目录**（§6 核实）。但 Mac 把「分栏对齐」记在 K8-3 下——Windows 实跑了 `metre-board-ensemble-columns.test.mjs` **2/2 pass**（§4），即**现有注入式前台的列对齐在 Windows Edge 上无回归**。 |
| **K8-4** | 总谱重做 | **是（纯 Node）**：`metre-board*` 系列 Windows 全绿（§3）。**真按键契约**：`metre-board-button-contract-e2e.test.mjs` Windows Edge **28 pass / 1 已知 skip**（§4），与 Mac WebKit 数字一致。 |
| **K8-5** | 切换开关 | **否**：Windows 上同样**不存在「新版 Metre」开关**；grep `新版 Metre`/`metreV2`/`metre_v2`/`data-metre-version`/`newMetre` **零命中**，`metre-v2` 仅命中 CSS 颜色令牌 `--metre-v2`（§6）。 |
| **K8-6** | 跨模式推广 | **否**，本单按要求**不扩**。 |

---

## 3. 纯 Node 单测（Windows，串行 `--test-concurrency=1`）

### 3.1 K8-1 / K8-2 核心与引擎

| 文件 | tests | pass | fail |
|---|---|---|---|
| `thread-events.test.mjs` | 26 | 26 | 0 |
| `thread-lifecycle.test.mjs` | 23 | 23 | 0 |
| `pending-requests.test.mjs` | 10 | 10 | 0 |
| `thread-runtime.test.mjs` | 7 | 7 | 0 |
| `thread-runtime-entry.test.mjs` | 2 | 2 | 0 |
| `engines-dispatch-contract.test.mjs` | 13 | 13 | 0 |
| `engines-dispatch-null-reject.test.mjs` | 2 | 2 | 0（见下方说明） |
| `engines-dispatch-then-reject.test.mjs` | 3 | 3 | 0 |
| `engine-routes.test.mjs` | 22 | 22 | 0 |
| `engine-history.test.mjs` | 3 | 3 | 0 |
| `engine-say-regression.test.mjs` | 2 | 2 | 0 |
| `engine-bubble-regression.test.mjs` | 2 | 2 | 0 |
| **合计** | **115** | **115** | **0** |

### 3.2 引擎上游 / 总谱后端

| 文件 | tests | pass | fail |
|---|---|---|---|
| `metre-engines.test.mjs` | 20 | 20 | 0 |
| `metre-engines-bridge.test.mjs` | 22 | 22 | 0 |
| `metre-engines-dispatch.test.mjs` | 14 | 14 | 0 |
| `metre-engines-registry.test.mjs` | 5 | 5 | 0 |
| `metre-engines-ship.test.mjs` | 11 | 11 | 0 |
| `metre-engines-upstream.test.mjs` | 11 | 11 | 0 |
| `metre-engines-upstream-codex.test.mjs` | 6 | 6 | 0 |
| `metre-engines-upstream-opencode.test.mjs` | 7 | 7 | 0 |
| `metre-engines-upstream-gaps.test.mjs` | 16 | 16 | 0 |
| `metre-engines-upstream-timeout.test.mjs` | 6 | 6 | 0 |
| `metre-board.test.mjs` | 14 | 14 | 0 |
| `metre-board-spec-backend.test.mjs` | 8 | 8 | 0 |
| `metre-board-cues.test.mjs` | 8 | 8 | 0 |
| `metre-board-engine-stop.test.mjs` | 3 | 3 | 0 |
| `metre-board-cues-ui.test.mjs` | 3 | 3 | 0 |
| **合计** | **154** | **154** | **0** |

> **如实记录一处不稳定**：把上述 15 个文件串成一个进程跑时，有**一次**出现 `tests 154 / pass 153 / fail 1`；同一命令随后连跑 **5 次**均 154/154，单文件 `engines-dispatch-null-reject.test.mjs` 单独连跑 **10 次**、在 CPU 满载下再跑 **6 次**、默认并发再跑 **8 次**全部通过。该测试用 `fetch` 打本机随机端口 + `AbortSignal.timeout(3000)`，怀疑是机器负载下的**本机回环超时抖动**，**未复现、未定位到根因**，不算「干净全绿」——后续有人再遇到请按此线索查（不是产品逻辑失败，断言是「status 200 + ok:false + 无 unhandledRejection」）。

---

## 4. Windows 真浏览器（Microsoft Edge，单浏览器串行）

| 测试 | 命令要点 | 结果 |
|---|---|---|
| **K8-4 按键契约** | `PINKIE_IMAGE_UI_ENGINE=chromium PINKIE_UI_CHANNEL=msedge node --test --test-concurrency=1 tests/metre-board-button-contract-e2e.test.mjs` | **tests 29 / pass 28 / fail 0 / skip 1**（skip = 已知「输入框 Esc 是死代码」现状，与 Mac 相同） |
| **K8-3 分栏对齐** | 同上环境跑 `tests/metre-board-ensemble-columns.test.mjs` | **tests 2 / pass 2 / fail 0** |
| **总谱刷新不乱跳** | 同上环境跑 `tests/metre-board-scroll-e2e.test.mjs` | **tests 2 / pass 2 / fail 0**（1500px / 900px 两种宽度） |

> 说明：`metre-board-button-contract-e2e.test.mjs` 默认引擎是 WebKit；Windows 上没有 WebKit，故用 `PINKIE_IMAGE_UI_ENGINE=chromium` + `PINKIE_UI_CHANNEL=msedge`。这是**同一套真实页面断言**在 Edge/Chromium 内核上的执行，**不是**在 Windows 上伪造 WebKit 结果。Mac 的 28/1 是 WebKit 数字，两侧**内核不同**但**结论一致**（无 fail）。

---

## 5. Windows 隔离端到端（真后端 + 真前端，只换网关传输）

> 脚本：`F:/tmp/win-a7-k8/run-k8-e2e.mjs`（**不进 git**，用完即删）。

**真实模块（不是 mock 引擎）**：
- 后端：**真** `MetreBoard` + **真** `SessionLineage`（真 JSON 落盘到临时目录）+ **真** `createPendingRequestStore` / `createThreadEventStore`。
- 前端：**真** `ui/injections/laolao-metre-board.js` + `laolao-metre-board-data.js` + `laolao-metre-board.css` / `laolao-metre-skin.css` / `laolao-metre-keys.css`。
- 唯一替换是「网关」：`window.__laolaoSidebar.gwRequest` 指向本机 HTTP `/rpc`，转发给**真实注册**的网关方法（`pinkie.metre.board` 等）。

**可控响应边界（如实标明）**：`sessions.list`（网关会话列表）由脚本提供确定性行；`chat.abort` 由脚本记录调用并回 `{ok:true}`。总谱视图本身（声部 / 等你 / 停止 / 断线数字）来自**真 `MetreBoard.board()`**，不是前端编造。**未接入任何真引擎**。

**四段断言（Windows Edge 实测，全部 OK）**：
```
[k8-e2e] OK 空总谱 state=休止 running=0
[k8-e2e] OK 派活后在奏=1 行状态=running doing=改 fake-file.txt
[k8-e2e] OK 等你 1 条
[k8-e2e] 隔离服务就绪：root=... port=3611 (parent=agent:metre:e2e-main)
[k8-e2e] OK 总谱在奏/上限=18            # 拍号两个 <b>：1 与 8
[k8-e2e] OK 声部行=... 页面骨架 项目模式 · mm/glm-5 在跑 在改 fa...
[k8-e2e] OK 等你卡出现
[k8-e2e] OK 停止按钮发出 chat.abort（点了=true http=1）
[k8-e2e] OK 断线时声部状态=... 断线前在奏 打开
[k8-e2e] OK 恢复后读数一致=18
[k8-e2e] OK 无未捕获 JS 错误（无）
[k8-e2e] 全部通过
```
- **阶段 1（派发无副作用小任务 → 真实进度）**：只写临时目录假文件；总谱「声部」出现该行、「在奏 1 / 上限 8」、数据来自真 `pinkie.metre.board`。
- **阶段 2（等确认）**：子会话 `ask_user` →「等你」卡真实出现（来自真 pending 存储）。
- **阶段 3（中途停止）**：点「停止」→ 前端 `chat.abort` 真被调用（HTTP `/rpc` 收到 1 次）。
- **阶段 4（断线 + 恢复）**：断网关 + 读失败 → 顶上「断线」、在跑行变「断线前在奏」；恢复后读数与断线前一致（18）。
- **无未捕获 JS 错误**（页面 `error` / `console.error` 收集为空；只屏蔽本机静态 404）。

> 首轮调试中出现的 3 处失败都是**脚本写法**问题，非产品缺陷：① 把拍号 `1`+`8` 当 `1/8` 断言；② 点「停止」后没有等 `chat.abort` 的 HTTP 往返就断言；③ 把 favicon/图标 404 当 JS 错误。均已据实修正断言，未改任何产品代码。

---

## 6. K8-5 开关与旧界面隔离（Windows 代码级复核）

1. **「新版 Metre」开关不存在**：`grep -rn "新版 Metre\|metreV2\|metre_v2\|data-metre-version\|newMetre" ui services tests` **零命中**；`metre-v2` 仅命中 `ui/injections/laolao-metre-board.css` 的颜色令牌 `--metre-v2` / `--metre-v2-soft`。与 Mac §6 结论一致。
2. **旧 Metre 未动**：`laolao-metre-board.js`（骨架）+ `laolao-metre-board-data.js`（数据层）仍是当前 Metre 前台；本单未删、未替换、未改默认。
3. **K8-3 未起步**：仓库**无 `apps/` 目录**（Windows 核实）。
4. **K8-6 未扩**：未新增任何跨模式前台推广。

---

## 7. 正式环境前后零变化（只读核对）

| 项 | 开工前 | 收工后 |
|---|---|---|
| 18789 监听 | `netstat` 无 18789 条目 | 仍无（本单未启停） |
| `~/.openclaw` | 只读 `stat`：mtime `2026-12-01 16:51:45`，47 个条目 | 未读写内容（本单只 `stat`） |
| 隔离临时目录 | `F:/tmp/win-a7-k8`（脚本） | **已删除**；`win-a7-k8-state-*` 每次跑完脚本自己删 |
| 隔离进程 | 无 | **无残留**（脚本 `finally` 关浏览器/服务；未 `taskkill` 任何进程） |

---

## 8. 收尾小结

**已完成（Windows 侧）**
- K8-0～K8-6 对账表 Windows 视角（§2），补上 K8-3 分栏对齐与 K8-4 按键契约在 Edge 的实测。
- 本机引擎只读探测（§1）：Claude 2.1.330 / Codex 0.172.0 已装（登录态未测）；gemini 0.53.1 / opencode 1.18.35 也在 PATH（无 adapter）；Antigravity 未装。
- 纯 Node 单测 Windows 串行实跑（§3）：K8-1/K8-2 **115/115**、引擎上游/总谱后端 **154/154**（一处未复现的抖动已如实记录）。
- 真浏览器 Edge（§4）：K8-4 按键契约 **28/28**（1 已知 skip）、K8-3 分栏 **2/2**、总谱刷新不乱跳 **2/2**。
- Windows 隔离端到端（§5）：真后端 + 真前端，四段断言全过，无未捕获 JS 错误。
- C4 正式环境前后零变化（§7）。

**可继续（无需等待）**
- 断线重连跑满 30s 的时长验证（本单只验了断线→恢复的一致性，未验 30s 窗口）。
- `engines-dispatch-null-reject` 偶发抖动的根因（见 §3 说明）。

**需用户 / 待 K5 后**
- K8-2 三家真机发消息：需用户点头 + 已登录引擎环境（Antigravity 需先安装）。
- K8-3 `apps/metre-web`：未起步的大块，需单独立项。
- 真正的 K8-5「新版 Metre」开关与旧/新界面隔离、旧 Metre 删除、K8-6 跨模式推广。

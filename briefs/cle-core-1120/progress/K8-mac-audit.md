# K8 Metre 换代对账与核验 · Mac（MK22 / #805 A7）

> 执行者：`mk22-k8-mac-audit` ｜ 分支：`mac/mk22-k8-mac-audit`（基于 `origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`，内核 `cle-core-v2026.7.1-2-c.5`）
> 状态：**Phase 1（零浏览器）草稿 + Phase 2（单浏览器窗口）实测已补入 §9**。Phase 2 已跑完隔离端到端与 K8-3/K8-4 WebKit 实测，本文件将随本阶段本地 commit（不 push）。
> 日期：2026-12-01（Phase 1）｜ 2026-12-02（Phase 2）

## 0. 本阶段边界（务必先读）

- **严格零浏览器**：本阶段未启动任何 Playwright / Chromium / WebKit，未跑任何浏览器 e2e。
- **零重测试**：只引用**之前已经跑过**的纯 Node 单测结果（见 §5），本阶段没有重跑测试；`--test-concurrency=1` 单文件原则。
- **不碰正式环境**：全程未读写 `~/.openclaw`、`/Applications/超級碧琪.app`、`~/Library/LaunchAgents`、`18789`；未 `pkill`/`killall`。
- **不碰他人独占文件**：未改 `laolao-mode-switcher.js`、`laolao-metre-usage.*`、`laolao-model-*`、`laolao-session-list.js`、`laolao-skill-install.*`、`services/first-person-renderer/setup.py`。
- **不改默认、不删旧 Metre、不扩 K8-6**：K8-5 开关默认值未动，旧 Metre 未删，K8-6 未扩。
- **真实性红线**：mock / 模拟一律不写成真引擎实测；未安装 / 未登录的引擎如实记「未测」；未打印任何密钥或环境变量。

---

## 1. 本机引擎只读探测（只记版本，不碰凭据）

> 命令只用 `command -v` 与 `<bin> --version`，**未读任何环境变量 / 配置文件 / 登录状态**。

| 引擎 | 适配器入口 | 本机二进制 | 版本 | 可用性结论 |
|---|---|---|---|---|
| Claude Code | `adapters/claude.mjs`（`spawn('claude', …stream-json…)`） | `/Users/Admin/.nvm/versions/node/v24.20.0/bin/claude` | **2.1.263 (Claude Code)** | 已安装；**登录态未测**（不读凭据，无法判定是否已登录） |
| Codex | `adapters/codex.mjs`（`spawn('codex',['app-server'])`） | `/opt/homebrew/bin/codex` | **codex-cli 0.172.0** | 已安装；**登录态未测**（同上；MK12 另有走查证据见 §4） |
| Antigravity | `adapters/antigravity.mjs`（`spawn('agy_acp_server')`，ACP JSON-RPC） | **未找到** | — | **未测（未安装）**：`agy_acp_server` / `antigravity` 均不在 PATH |
| （旁证）cursor / opencode / grok / kiro / pi | — | 均 **未找到** | — | 未测（未安装） |

> 说明：Claude Code / Codex **二进制在**，但「本机是否已登录」属于凭据范畴，本阶段按红线不读、不测，记「登录态未测」。真实发消息能力见 §4（MK12 Codex 走查，且其上游是回环 mock，**不是**用户的付费登录）。

---

## 2. 三家引擎适配器源码差异表（读代码得出）

> 全部来自 `services/mode-architecture/adapters/*.mjs` 与 `engine-routes.mjs` 静态阅读；三家都实现同一份 `ProviderAdapter` 契约（`provider-adapter.mjs`），差异如下。

| 维度 | Claude（`claude.mjs`, 438 行） | Codex（`codex.mjs`, 326 行） | Antigravity（`antigravity.mjs`, 220 行） |
|---|---|---|---|
| 传输 | `claude -p --input-format stream-json --output-format stream-json --verbose` 走 stdio | `codex app-server` JSON-RPC（stdin/stdout，逐行 JSON） | `agy_acp_server` ACP JSON-RPC（protocolVersion 1） |
| 握手 | 流式 `system` 帧 | `initialize` → `initialized` | `initialize` 校验 `protocolVersion===1` |
| 线程续跑 | `--resume <providerThreadId>` | `thread/resume` | `session/load`（**要求** `agentCapabilities.loadSession`，否则 `unsupported`） |
| 开新线程 | 首帧隐式 | `thread/start`（带 approvalPolicy/sandbox） | `session/new` |
| 一轮开始 | `assistant/user/stream_event` 解析 | `turn/start`（含 input/cwd/sandboxPolicy） | `session/prompt`（**不阻塞** startTurn，等其 resolve 才收尾） |
| 流式增量 | `stream_event` | `item/agentMessage/delta`、`item/commandExecution/outputDelta` | `session/update`：`agent_message_chunk` / `agent_thought_chunk` |
| 计划 | — | `turn/plan/updated` | `session/update` → `plan` |
| 工具项 | — | `item/started` / `item/completed`（`commandExecution` 记 background） | `tool_call` / `tool_call_update`（`execute`→background，`think`+`_meta.subagentId`→子代理） |
| 审批请求 | `control_request`（`can_use_tool`）→ `runtime_request.updated` | `onRequest`（`threadId`/`turnId`）→ `runtime_request.updated`；未知线程回 `decline` | `session/request_permission` → `runtime_request.updated`（带 options） |
| 审批回复 | `respondToRuntimeRequest` allow/deny | `respondToRuntimeRequest` `{decision,result}` | `respondToRuntimeRequest` 按 `optionId` |
| 打断 | control `{subtype:'interrupt'}` + 有界 settle（`interruptSettleMs 3000`） | `turn/interrupt` | `session/cancel`（先把本地 turn 收尾再发） |
| 转向 / 回滚 / 分叉 | — | `steerTurn` / `rollbackThread` / `forkThread` 均支持 | **均 `unsupported`**（`steerTurn`/`rollbackThread`/`forkThread`） |
| 运行策略 | `--permission-mode` 等 | `approvalPolicy` + `sandbox`（`workspace-write` / `danger-full-access`） | **只支持 `full-access`**；ACP 无标准 sandbox/plan，其它策略 `unsupported`（不假装能约束） |
| 限流 | `rate_limit_event` → `resetsAt` | 错误里带 `data.resetAt` | 错误里带 `data.resetAt` |
| 断线处理 | — | 正在跑的 turn 收为 `failed`/`broken`，清 `providerThreadId` | 同左（`failed`/`broken`，清 `sessionId`） |
| 凭据 | **不读登录态** | **不读登录态**（注释明示） | **不读登录态**（注释明示） |

**路由选择**（`engine-routes.mjs` `selectEngineRoute`）：
- `antigravity` → 恒走 **legacy**（「instance login managed by T3」），不进 adapter 路径。
- `claudeAgent` / `codex` → 仅当账号目录为**绝对路径**、且未被继承环境覆盖时走 adapter；否则回退 legacy。
- adapter 事件经 `projectAdapterEvent` 映射为总谱行（`message.updated` / `turn_item.updated` / `command_output.delta` / `runtime_request.updated` / `turn.terminal` → items/pending/status/failure）。

---

## 3. K8-0 ～ K8-6 全量对账表

> 口径三列：**已实现**（代码在基线里）/ **真机或隔离已验**（有真跑或纯 Node 隔离测试证据）/ **还缺**。
> 证据来源：`PLAN.md`、`METRE-NEXT.md`、`briefs/metre-engines-1122/{PLAN,PROGRESS}`、`K8-1-P5-0.md`、`T3-PORT-PLAN.md`、#736/#756/#720/#751，以及本仓纯 Node 单测（§5）。

| 编号 | 内容 | 已实现 | 真机或隔离已验 | 还缺 |
|---|---|---|---|---|
| **K8-0** | T3 Code 摸底（浅克隆、许可证图、事件协议对照、隔离真跑样本 → `T3-MAP.md` + 结论） | 部分：`T3-PORT-PLAN.md` 有迁移单元表（搬/照着写/不要）、许可证/NOTICE、事件映射 | **否**：`T3-PORT-PLAN.md` 第 108 行记 **L108（`T3-RUN.md` 隔离真跑样本）未合并**，所有结论均为「读代码得出」 | **缺隔离真跑样本**（L108）；缺 `T3-MAP.md` 定稿结论 |
| **K8-1** | 会话事件流 `thread-events`（seq / replay / 替换事件；30s 重连一致性、跨零点/压缩/新会话测试） | **是**：`thread-events.mjs`（纯内存、128 条/1MiB、`session_replaced` 原因 `compaction`/`midnight_rollover`/`new_session`）；`thread-lifecycle.mjs` 8 态；`pending-requests.mjs` | **是（纯 Node）**：`tests/thread-runtime.test.mjs` 等 K8 核心 191/191 通过（§5） | 真浏览器 30s 断线重连的端到端一致性（待单浏览器窗口；脚本已备，§7） |
| **K8-2** | 外部智能体桥 `agents-bridge`（Claude/Codex/Antigravity，仅检测凭据，审批走既有卡） | **是**：`adapters/{claude,codex,antigravity}.mjs` + `provider-adapter.mjs` 契约 + `engine-routes.mjs`（AdapterRoutes） | **部分**：adapter 契约纯 Node 测试通过；**三家真发消息**未在本阶段验（Antigravity 未安装；Claude/Codex 登录态未测） | 三家的真机发消息（待用户点头 + 登录环境）；MK12 Codex 走查的上游是 mock，见 §4 |
| **K8-3** | Metre 新前台 `apps/metre-web`（T3/Metre 并排按键对照） | **否**：仓库**无 `apps/` 目录**，无 `metre-web`；当前 Metre 前台仍是注入式（`laolao-metre-board.js`） | **否** | 整个 `apps/metre-web` 未起步；并排按键对照未做 |
| **K8-4** | 总谱重做（数据全来自 thread-events；按键契约测试；「正在读取」不显示示例图） | **是**：`metre-board.mjs`（`pinkie.metre.board` 九块）；`laolao-metre-board-data.js`（数据层）；骨架占位「正在读取…」 | **部分（纯 Node）**：`metre-board.test.mjs`、`metre-board-spec-backend.test.mjs` 等通过；**WebKit 按键契约**（`metre-board-button-contract-e2e.test.mjs`，3.1–3.4 真点击 + 反例变异）**本阶段未重跑** | K8-4 的 **WebKit 真按键实测**（待单浏览器窗口）；`runtime.errors` 只留基础设施错误已纯 Node 锁住 |
| **K8-5** | 切换开关（设置「新版 Metre」默认 OFF；默认开启后保留旧 2 个版本再删） | **否**：代码里**不存在**「新版 Metre」开关（grep `新版 Metre`/`metre-v2`/`data-metre-version` 仅命中 CSS 变量 `--metre-v2` 与文档）。**唯一相关开关是 E7「外部引擎总开关」**（默认 OFF，见 §6） | **是（纯 Node）**：E7 外部引擎开关默认 OFF 由 `prefs().enabled === true` 保证（`engines.mjs`） | 真正的 K8-5「新版 Metre」开关与旧/新界面隔离；旧 Metre 删除（属 K5 后） |
| **K8-6** | 复用到其他模式（整套新前台跨模式推广） | **否**（按 METRE-NEXT 推迟，单列计划） | **否** | 未开始（本阶段按要求**不扩**） |

**一句话结论**：K8-1 / K8-4 后端与数据层**已实现且纯 Node 已验**；K8-2 三家适配器**已实现**但**真机发消息未验**；K8-0 **缺隔离真跑样本**；K8-3 **未起步**；K8-5 **开关不存在**（只有 E7 外部引擎开关）。

---

## 4. MK12 Codex 走查证据（直接引用，不重做）

> 来源：`/Users/Admin/pinkie-mac/mk12-walk/shots-c5-final/walkthrough-result.json`，`generatedAt 2026-12-02T01:20:34.222Z`，被测 App `/Users/Admin/pinkie-mac/mk12-walk/build-c5/超級碧琪.app`，网关端口 **56896（隔离）**。

- `05-codex-engine` **4/4 PASS**：
  1. 目录里出现 `codex-pinkie` 与模型 `mm/gpt-6-astra`；
  2. 派发层**未**报「No orchestration provider adapter」；
  3. `pinkie.engines.say` **确实发出**（无 `sayError`）；
  4. 记录了完整状态。
- **关键边界（不可当「真引擎实测」）**：其上游是**回环 mock 的 OpenAI Responses 服务**，返回字面量 `'MK12_CODEX_OK'`（`walkthrough-mac.mjs` 第 225 行），**不是**用户付费 Codex 登录；目录同时提示「Codex CLI is not authenticated. Run `codex login`」。
- 因此 MK12 证明的是「**派发 → 桥 → 发消息**这条链路通」，**不等于**「真 Codex 引擎跑通」。

---

## 5. 本阶段引用的纯 Node 单测证据（已跑过，本阶段未重跑）

> 均为 `--test-concurrency=1` 的纯 Node 测试；**无浏览器**。以下为之前运行的结果，本阶段直接引用。

| 批次 | 范围 | 结果 |
|---|---|---|
| K8 核心 | `thread-events` / `thread-lifecycle` / `pending-requests` / `thread-runtime` 等 | **191 / 191 pass** |
| 引擎 | `engines*` / `metre-engines-*` / adapter 契约 | **152 / 152 pass**（exit 0） |
| 总谱后端（纯 Node） | `metre-board.test.mjs`、`metre-board-spec-backend.test.mjs` 等 | 含在总谱批中通过（见下） |
| 总谱批（含 WebKit e2e 的 11 文件批） | 曾后台跑 | **53 pass / 1 skip / 聚合 fail 0**，但 **3 个文件**（`metre-board.test.mjs`、`metre-board-spec-backend.test.mjs`、`metre-board-scroll-e2e.test.mjs`）末尾出现 `Promise resolution is still pending…`——这是**后台 shell 被终止时的 teardown 标记，不是断言失败**。**如实记为「被中断」，不算干净全绿**。 |

> 待单浏览器窗口：单文件、`--test-concurrency=1` 重跑**纯 Node** 的 `metre-board.test.mjs`、`metre-board-spec-backend.test.mjs`、`metre-board-cues.test.mjs`、`metre-board-engine-stop.test.mjs`、`metre-board-cues-ui.test.mjs`，拿干净退出码；**不**在本阶段跑任何 WebKit e2e 文件（`metre-board-*-e2e.test.mjs`、`metre-board-ensemble-columns.test.mjs`）。

---

## 6. K8-5 开关与旧界面隔离核验（代码级）

> 本阶段不改默认、不删旧 Metre、不扩 K8-6。

1. **「新版 Metre」开关不存在**：全仓 grep `新版 Metre` / `metre-v2` / `metreV2` / `metre_v2` / `data-metre-version` / `newMetre` 仅命中：
   - `ui/injections/laolao-metre-board.css`、`laolao-metre-chat.css`、`laolao-metre-keys.css` 中的 CSS 变量 `--metre-v2`（**颜色令牌，不是开关**）；
   - `tests/metre-skin-cat.test.cjs` 对 `--metre-v2` 颜色断言。
   → 结论：**K8-5 的「新版 Metre」切换功能尚未实现**，旧/新界面隔离无从谈起（因为尚无「新界面」独立开关）。
2. **唯一真实存在的 Metre 相关开关 = E7「外部引擎总开关」**：
   - 前端：`laolao-settings-user.js:622` 建 `.pinkie-user-settings__engines` 空位并发 `pinkie:settings-engines`；`laolao-metre-engine.js:1267` 监听并 `mountSettings`，调 `pinkie.engines.enable {on}`。
   - 后端：`engines.mjs:406` `pinkie.engines.enable` → `savePrefs({enabled: on===true})`；`status()` 的 `enabled: prefs().enabled === true`（`engines.mjs:404`）；`autostart` 仅当 `prefs().enabled === true`（`engines.mjs:450`）。
   → **默认 OFF 成立**：未写 `prefs.json` 时 `prefs()` 返回 `{}`，`enabled` 为 `false`，不下载、不启动。
3. **旧 Metre 未动**：`laolao-metre-board.js`（骨架）+ `laolao-metre-board-data.js`（数据层）仍是当前 Metre 前台；未删、未替换、未改默认。
4. **K8-6 未扩**：未新增任何跨模式前台推广。

---

## 7. Mac 隔离端到端（待下一轮单浏览器窗口补全）

> **本阶段只写好脚本、未启浏览器**（零浏览器红线）。脚本路径 **`/private/tmp/mk22-e2e/run-k8-e2e.mjs`（不进 git）**。
> 本阶段仅用 `--no-browser` 自检后端接线，**exit 0**（真实 `pinkie.metre.board` 返回 `ok`、`pinkie.thread.pending` 可用；隔离 root 在 `/private/tmp/mk22-e2e/state-*`，跑完自动 `rm -rf`）。

**脚本设计（真后端 + 真前端，无 mock 引擎、无假数据）**：
- 后端：**真** `MetreBoard` + **真** `registerThreadRuntime` + **真** `SessionLineage`（真 JSON 落盘）+ `thread-events` / `pending-requests`。
- 前端：**真** `ui/injections/laolao-metre-board.js` + `-data.js`，只把网关替换成本地 HTTP `/rpc`，转发给真实注册的网关方法。
- 端口：`listen(0)` 系统分配，**显式拒绝 18789**；单进程、单浏览器、单页面，`finally` 关浏览器/关服务/删临时目录。

**四段断言（对应 K8 端到端缺口）**：
1. **派小活（无副作用，只写 `/private/tmp` 假文件）** → 总谱「声部」出现该行、`在奏 1 / 上限` 数字真实、数据来自真实 `pinkie.metre.board`。
2. **子会话 `ask_user`** →「等你」卡真实出现（来自真实 pending 存储）。
3. **点「停止」** → 走 `chat.abort` → 该行离开「在奏」。
4. **断线**（`window.__down=true`）→ 顶上「断线」、在跑行变「断线前在奏」；恢复后读数一致；全程无未捕获 JS 错误。

**下一轮单浏览器窗口运行命令**：
```bash
export PATH="/Users/Admin/pinkie-mac/py-shim:/Users/Admin/.nvm/versions/node/v24.20.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export NODE_PATH="/Users/Admin/pinkie-mac/pw/node_modules"
node /private/tmp/mk22-e2e/run-k8-e2e.mjs          # 只开 1 个 WebKit，测完自动收
```

**同窗口一并补**：K8-3 / K8-4 的 WebKit 真按键实测（`tests/metre-board-button-contract-e2e.test.mjs` 3.1–3.4 真点击 + 反例变异），单文件、`--test-concurrency=1`。

---

## 8. 收尾小结

**已完成（本阶段）**
- K8-0～K8-6 全量对账表（§3），严格区分「已实现 / 真机或隔离已验 / 还缺」。
- 三家引擎本机只读探测（版本 + 可用性，§1）+ 适配器源码差异表（§2）。
- K8-5 开关与旧界面隔离代码级核验（§6）：确认「新版 Metre」开关不存在，唯一开关是默认 OFF 的 E7 外部引擎开关。
- 隔离端到端脚本 `/private/tmp/mk22-e2e/run-k8-e2e.mjs` 写完并通过 `--no-browser` 自检（§7）。
- 纯 Node 单测证据引用（§5）：K8 核心 191/191、引擎 152/152；总谱批「被中断」如实记录。

**可继续（无需等待）**
- 纯 Node 单文件重跑总谱后端测试拿干净退出码（`--test-concurrency=1`，**仅纯 Node 文件**）。

**需 Windows / 需用户**
- K8-2 三家真机发消息：需用户点头 + 已登录的引擎环境（Antigravity 需先安装）；Claude/Codex 登录态本机未测。
- K8-3 `apps/metre-web`：属未起步的大块，需单独立项。

**待单浏览器窗口**
- §7 隔离端到端四段 + K8-3/K8-4 WebKit 真按键实测；跑完把结果补进本文件并**一并 commit**。

**待 K5 后**
- 真正的 K8-5「新版 Metre」开关与旧/新界面隔离；旧 Metre 删除；K8-6 跨模式推广。

---

## 9. Phase 2 实测结果（单浏览器窗口，2026-12-02）

> 纪律：单浏览器实例串行；临时隔离后端随机端口（`listen(0)`，本次 50333/50530/50608/50685/50782，**均 ≠ 18789**）；结束只清理自己记录的隔离 root；未 `pkill`/`killall` 任何 openclaw/node；未碰 `~/.openclaw`、`/Applications/超級碧琪.app`、`18789`；未碰 #793/#794 独占文件。

### 9.1 隔离端到端（`/private/tmp/mk22-e2e/run-k8-e2e.mjs`，单 WebKit）

**真实模块（不是 mock 引擎）**：后端为**真** `MetreBoard` + **真** `registerThreadRuntime` + **真** `SessionLineage`（真 JSON 落盘）+ `thread-events` / `pending-requests`；前端为**真** `ui/injections/laolao-metre-board.js` + `-data.js`。唯一替换是「网关」：把 `window.__laolaoSidebar.gwRequest` 指向本地 `/rpc`，再转发给真实注册的网关方法。

**可控响应边界（如实标明）**：`sessions.list` / `chat.history` / `chat.send` / `chat.abort` / `pinkie.metre.memory` / `pinkie.fs.stat` 由脚本内的隔离 shim 提供**确定性响应**（模拟网关），但**总谱视图本身**由真 `MetreBoard.board()` 基于真钩子记账生成——即「进度/等你/停止/断线」这些 DOM 数字来自真后端逻辑，不是前端编造。**未接入任何真引擎**（Claude/Codex/Antigravity 未在此链路发消息）。

**四段断言全部通过（exit 0）**：
```
[k8-e2e] 隔离后端就绪：root=/private/tmp/mk22-e2e/state-… port=50782 (parent=agent:metre:e2e-main)
[k8-e2e] 阶段1 OK：派活后总谱显示真实声部与在奏数
[k8-e2e] 阶段2 OK：ask_user 出现在「等你」
[k8-e2e] 阶段3 OK：停止走 chat.abort，状态离开「在奏」
[k8-e2e] 阶段4 OK：断线显示「断线前在奏」，恢复后一致
[k8-e2e] 全部通过
E2E_EXIT=0
```
- **阶段1（派发无副作用小任务 → 真实进度）**：派活只写 `/private/tmp` 假文件（无副作用）；总谱「声部」出现该行、`在奏 1 / 上限` 数字真实、`pinkie.metre.board` 真被调用。
- **阶段2（等确认）**：子会话 `ask_user` →「等你」卡真实出现（来自真 pending 存储）。
- **阶段3（中途停止）**：点「停止」→ 走 `chat.abort` → 该行离开「在跑」。
- **阶段4（断线重连 + 前后台一致）**：`__pinkieRunStatus.conn.online=false` + 读失败 → 顶上「断线」、在跑行变「断线前在奏」；恢复后重读一致，DOM 与后端 `board()` 输出一致。
- **无未捕获 JS 错误**（页面 `error` / `unhandledrejection` 收集为空）。

> 备注：脚本首轮断言用了「在奏」，实测后端 `STATUS_WORDS` 真实值是「在跑」；已据实修正断言（非改后端），证明「真实后端词汇」而非猜测。Stage 3/4 首轮因 `refresh()` 仅调度异步 RPC、断言读旧 DOM 而误报，改为 `waitForFunction` 等 DOM 真变后通过——均为**测试写法**问题，非产品缺陷。

### 9.2 K8-4 真按键契约（WebKit，单文件 `--test-concurrency=1`）

命令：`node --test --test-concurrency=1 tests/metre-board-button-contract-e2e.test.mjs`
结果：**tests 29 / pass 28 / fail 0 / skipped 1 / cancelled 0**（skip 是已知「输入框 Esc 死代码」现状，按设计跳过）。
覆盖 3.1 头部（暂停/继续、全体收住/接着奏、禁用条件、收起+Esc）、3.2 声部（打开/停止/发消息、外部引擎走 `pinkie.engines.stop`/`pinkie.engines.say`）、等你/改谱/记忆（搜索/钉住/编辑/删除及失败提示）、3.4 入口、以及「无假按键」表。**每条正例配反例变异**（删处理函数 → 对应调用消失）。全程真 WebKit 真点击，**单浏览器串行**。

### 9.3 K8-3 分栏（全部会话列布局，WebKit）

命令：`node --test --test-concurrency=1 tests/metre-board-ensemble-columns.test.mjs`
结果：**tests 2 / pass 2 / fail 0**（exit 0）。覆盖「全部会话」分栏在 1440/820 × 日/夜下各列对齐不跳（#729）。

### 9.4 C4 正式环境前后零变化（只读核对）

| 项 | 开工前（07:45:30Z） | 收工后 |
|---|---|---|
| 18789 LISTEN | `node PID 11290`（IPv4+IPv6 127.0.0.1/[::1]） | 仍为 `PID 11290`，未启停 |
| `/Applications/超級碧琪.app` mtime | `Nov 30 16:30:19 2026` | 未变 |
| `~/.openclaw` 目录 | 仅只读 `stat` 元数据，未读写内容 | 未触碰内容 |
| 隔离临时目录 `/private/tmp/mk22*` | 存在（脚本+临时 state） | **已全部删除** |
| mk22 隔离进程 | 无 | **无残留**（`pgrep` 为空） |

### 9.5 Phase 2 小结（已完成｜可继续｜需 Windows｜待用户/待 K5）

- **已完成（SHA/PR/实测）**：
  - 基线 SHA `b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`，分支 `mac/mk22-k8-mac-audit`，**PR 未开**（本阶段按要求只本地 commit、不 push、不开 PR）。
  - **隔离端到端 4/4 段通过（exit 0）**；**K8-4 按键契约 28/28 真 WebKit 通过（1 已知 skip）**；**K8-3 分栏 2/2 通过**。
  - C4 正式环境前后零变化。
- **可继续**：纯 Node 总谱后端单文件重跑拿干净退出码（可选，无阻塞）。
- **需 Windows**：跨平台包 / 内核侧行为（`cle-core`）相关验证。
- **待用户**：K8-2 三家真机发消息（需已登录引擎环境 + Antigravity 先安装）；K8-3 `apps/metre-web` 立项。
- **待 K5 后**：真正的 K8-5「新版 Metre」开关与旧/新界面隔离、旧 Metre 删除、K8-6 跨模式推广。


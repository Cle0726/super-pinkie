# K8-0 静态证据缺口核查与三家外部智能体真实样本缺失清单

> 任务来源：`[win-coord] #805#7404715867`（Task 2：K8-0 静态证据缺口核查）  
> 核查日期：2026-12-04（UTC `2026-12-04T07:38Z`）  
> 交付位置：`briefs/cle-core-1120/progress/K8-0-static-evidence-gaps.md`  
> 结论摘要：**K8-0 当前不能判为通过**。`T3-RUN.md`（L108）在 `main` 及所有分支/历史中**完全不存在**；`T3-LICENSES.md` 与 `T3-EVENTS.md` 虽已合入，但均存在明确的静态核查空白与版本/代码口径漂移；`cle-core@4f2b0a20` 已合入的 `#44`/`#45`/`#47`（及前序 K8 PR）测试夹具 **100% 为手写合成假进程/内存桩**，三家外部智能体（**Claude Code / Codex / Antigravity**，非 Gemini CLI）的真实交互录包为 **0/29**，T3 Code `orchestrationV2` WS 隔离实跑样本为 **0/3**（合计缺失 **32 项**真实样本）。

> **2026-12-14 补记（K8-0 S1）**：下文 §1.1 和 S1 表所记的 K8 章节缺口是 [`6fff58fe`](https://github.com/Cle0726/super-pinkie/commit/6fff58fe0f74f8e0ec701303569c2b2b9518af11) 的历史结论。[#847 · `37235605`](https://github.com/Cle0726/super-pinkie/commit/3723560587e40b53c5c8d296630ebd6cf8bdb327) 合入时及 [#854 合入前的主线 `634ea9b8`](https://github.com/Cle0726/super-pinkie/blob/634ea9b85294deb8ba60df74e77fd0c2738c55b0/briefs/cle-core-1120/ACCEPTANCE.md#L83-L90) 中，验收文档仍止于 K7。
>
> [#854 · `db88284a`](https://github.com/Cle0726/super-pinkie/commit/db88284ac2e3fac82680b3156b6326d9654c8d60) 已补入 [K8 验收章节](https://github.com/Cle0726/super-pinkie/blob/db88284ac2e3fac82680b3156b6326d9654c8d60/briefs/cle-core-1120/ACCEPTANCE.md#L92-L102) 和 [S1 逐项回填及统一事件词典](https://github.com/Cle0726/super-pinkie/blob/db88284ac2e3fac82680b3156b6326d9654c8d60/briefs/cle-core-1120/T3-EVENTS.md#L205-L236)。产品 `17fe08c0` 仍保留相同的 [K8 段](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120/ACCEPTANCE.md#L92-L102) 与 [「七·补」](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120/T3-EVENTS.md#L205-L236)，无需重复新建。该验收章节列的是 K8-1 至 K8-7，没有独立 K8-0 条目。
>
> **补文档不等于逐条签核。** [该树的计划目录](https://github.com/Cle0726/super-pinkie/tree/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120) 下未见 `T3-RUN.md`。本次只核 Git 历史，未采集或复验真实样本、未运行应用或 CI；保留下文「阻塞 3」的样本与签核要求，不据此判定 K8-0 通过。

---

## 一、核查基线与审计方法

| 维度 | 基线值 / 约束 |
|---|---|
| `super-pinkie` 基线 | `origin/main@6fff58fe0f74f8e0ec701303569c2b2b9518af11`（隔离工作树 `/Users/Admin/pinkie-mac/wt-sp-k8-0`，分支 `mac/k8-0-static-evidence-gaps`） |
| `cle-core` 基线 | `origin/main@4f2b0a20b67241f5fdc8e75d3d5aa6a037da6a4c`（只读 `git show` / `git grep` / `git ls-tree` 检索，未修改任何文件） |
| 核查范围 | `super-pinkie` 的 `briefs/cle-core-1120/{ACCEPTANCE,METRE-NEXT,PLAN,PROGRESS,T3-MAP,T3-LICENSES,T3-EVENTS,T3-PORT-PLAN}.md`、`progress/{K8-mac-audit,K8-win-audit,K8-1-P5-0}.md`、`briefs/metre-engines-1122/NOTICES-draft.md`、`services/mode-architecture/{adapters/*.mjs,engines.mjs,engine-routes.mjs}` 及对应单测；`cle-core@4f2b0a20` 的 `src/gateway/agents-bridge/*`、`src/gateway/thread-*`、`src/gateway/pending-requests*`、`src/gateway/continuation-wake*`、`src/gateway/child-requests*`、`src/gateway/server-methods/thread-events*`、`server-runtime-state.ts`、`NOTICE`、`UPSTREAM.md`、`package.json` |
| 核查方法与红线 | **纯静态文档、源码、单测与 `git` 历史审计**。**零账号调用、零凭据触碰、零网络拉包、零浏览器**：全程未运行 `claude` / `codex` / `gemini` / `agy_acp_server`，未读写 `~/.openclaw`，未触碰 `18789` 端口与已安装 App |

### 1.1 验收标准归属与三家 Provider 口径确认

1. **K8-0 验收标准载体缺口**：`briefs/cle-core-1120/ACCEPTANCE.md`（90 行）目前仅覆盖 **K0–K7**，**尚未写入 K8 验收章节**。当前 K8-0 验收口径散见于：
   - `briefs/cle-core-1120/METRE-NEXT.md` §四 K8-0（第 73–79 行）：① 浅克隆固定提交；② 模块、依赖与许可证清单；③ 事件协议逐个对照；④ 隔离环境装好 T3 Code，用三家各跑一个小任务录下脱敏事件流样本并附入 `T3-MAP.md` 附录；⑤ 交出 `T3-MAP.md` 与“搬 / 照着写 / 不要”定稿结论。
   - `briefs/cle-core-1120/T3-PORT-PLAN.md` §六（第 94–100 行）：3 项点名待 L108（`T3-RUN.md`）实跑补验事项。
2. **正式纳管的三家外部智能体口径（已交叉核实，非 Gemini CLI）**：
   - `METRE-NEXT.md` §一 N1 / §三 / §四 K8-0 & K8-2、`T3-MAP.md` §2.2、`T3-PORT-PLAN.md` §一 & §四 P5、`K8-mac-audit.md` §1–2、`K8-win-audit.md` §1、`super-pinkie` 的 `services/mode-architecture/adapters/{claude,codex,antigravity}.mjs`，以及 `cle-core@4f2b0a20` 的 `src/gateway/agents-bridge/index.ts`（`EXTERNAL_PROVIDERS = ["claude", "codex", "antigravity"]`）口径完全一致：
     1. **Claude Code**（`claude`，stdio `stream-json`）
     2. **Codex**（`codex`，`codex app-server` stdio JSON-RPC）
     3. **Antigravity**（`antigravity`，`agy_acp_server` ACP `protocolVersion: 1` stdio JSON-RPC）
   - `gemini`（仅 Windows `K8-win-audit.md` §1 作为旁证记为 PATH 存在 `0.53.1`）与 `opencode` 均无 `adapters/*.mjs` / `agents-bridge` 适配器实现，不属 K8-0 / K8-2 三家纳管范围。

---

## 二、三份核心文档在 `main` 的存在性与完整度核查表

> 核查基线：`super-pinkie@6fff58fe`；附同批关联文档 `T3-MAP.md` 与 `T3-PORT-PLAN.md` 以便核对引用闭环。

| 文档 | `main` 存在性 | 实际路径 | 行数 / 字节 | `git log` / 全仓检索结论 | 完整度判定 | 逐条缺口（对照 K8-0 验收标准） |
|---|---|---|---|---|---|---|
| **`T3-RUN.md`**（L108） | **不存在（完全缺失）** | `briefs/cle-core-1120/T3-RUN.md`（预期路径，**缺失**） | 0 行 / 0 B | `git ls-tree -r HEAD` 零命中；`git log --all --stat -- '*T3-RUN*'` **零提交**；`git branch -a` / `tag` / `stash` 无任何 `L108`/`t3-run` 分支或暂存（仅有 `origin/linux/L105-t3-map`、`L106-t3-licenses`、`L107-t3-events`）；`cle-core` 仓库提交历史亦无 `T3-RUN`/`L108`。`git grep -n "T3-RUN" HEAD` 仅命中 **7 处文档引用**（`T3-EVENTS.md:4`、`T3-MAP.md:5`、`T3-PORT-PLAN.md:5,90,96`、`K8-mac-audit.md:70`、`K8-win-audit.md:53`），均为姊妹篇预告或明确记为「尚未合入」。 | **0%（硬缺口）** | 1. 缺失整份隔离实跑文档（从未创建或合并）；<br>2. 缺失三家外部智能体（Claude Code / Codex / Antigravity）真实脱敏事件流样本（0/29）；<br>3. 缺失 T3 Code `orchestrationV2` WS 真实断线重连（`ws.ts:909–1140`）、`turn-item.updated`（尤其 `compaction`、`run_interrupt_request/result`）实测载荷、以及 `orchestrationV2.ts:2028–2172` 与 `2975–3119` 两组同名事件定义差别的核对（`T3-PORT-PLAN.md` §六 3 条全未闭环）。 |
| **`T3-LICENSES.md`**（L106） | **存在** | `briefs/cle-core-1120/T3-LICENSES.md` | 184 行 / 19,041 B | 提交 `2cdea543`（2026-11-28，`origin/linux/L106-t3-licenses`）经 PR `#574`（`10671344`）合入 `main`，此后无更新。审计对象为 `t3code@1cb7c46e`（`0.1.13`）。 | **部分完成（约 50%）** | 1. **npm 传递依赖覆盖率低（§3.1/§6）**：锁文件 2,199 包（生产并集 ~1,562 包）中仅凭本机 pnpm 缓存核实 424 包，**约 1,790 包未核实**；其中关键 `apps/server` 生产闭包 314 包有 **156 包（49.7%）** 留在附录 A 标「未核实」；<br>2. **三大智能体 SDK 原文缺失（§0/§3.2）**：`@anthropic-ai/claude-agent-sdk@0.3.321` 为 `SEE LICENSE IN README.md`（非 SPDX 且未读到 README 原文），`@cursor/sdk@1.5.0`、`@muse-code/sdk@1.4.6` 完全未核实；<br>3. **关键待选库未终审（§3.2/§5、`T3-PORT-PLAN.md` §二/§七）**：K8-3 差异审阅库 `@pierre/diffs@1.7.0-beta.4`（含 t3code 补丁）与 `@pierre/trees` 未读包内 LICENSE 原文，仍挂「待 L106 核实/裁定」；`effect@4.1.6` 发布包未核原文（注：`cle-core` 已改走零 `effect` 路线，但文档未同步结案）；<br>4. **高关注包名未结案（§3.3）**：`node-forge`、`dompurify`、`@img/sharp-libvips-*`、`caniuse-lite`、`mdn-data`、`electron` 仅留待查线索；<br>5. **非 npm 依赖未核实（§4）**：206 个 Rust crate（3 个原生工具）与 Android Gradle 依赖全未核（虽标不搬，未闭环存档）；<br>6. **官方发布包清单未核 + 版本漂移（§1/§6）**：`super-pinkie` `services/mode-architecture/engines.mjs:19` 固定 `T3_VERSION = '0.1.11'`（与 `T3-MAP.md` 一致），而本文审的是 `0.1.13`（`1cb7c46e`），且未提取官方 `v0.1.11` 发布包自带 `third-party-licenses.json` 及核验 Linux 包内 `lib/libatomic.so.1.LICENSE` 保留情况；<br>7. **`cle-core/NOTICE` 现状未登记**：`cle-core@4f2b0a20` 的 `NOTICE` 仅载 OpenClaw MIT（因 K8-1/K8-2 全为洁净室重写、未搬 T3 源码），需明确登记此合规前提与未来搬运触发条件。 |
| **`T3-EVENTS.md`**（L107） | **存在** | `briefs/cle-core-1120/T3-EVENTS.md` | 203 行 / 23,116 B | 提交 `3e359689`（2026-11-28，`origin/linux/L107-t3-events`）经 PR `#567`（`ea872faa`）合入 `main`，此后无更新。审计对象为 `t3code@1cb7c46e`（`orchestrationV2.ts`，189,729 B）。 | **部分完成（静态契约完备，源码实核与实跑均缺）** | 1. **C.le. 侧 5 类核心事件未核对 `cle-core` 真实源码（§0/§1.2/§七 #1）**：撰写时仅能看裁剪 dist，`sessions.changed`、`session.message`、`session.tool`、`exec.approval.*`、`plugin.approval.*` 的载荷全凭 UI 监听代码与 `fake-gateway.js` 反推。现 `cle-core@4f2b0a20` 完整源码已在位（发送点：`src/gateway/server-methods/session-change-event.ts:49`、`server-session-events.ts:222,245,282`、`server-chat.ts:732,1365,1511`、`server-methods/exec-approval.ts:368`、`server-methods/plugin-approval.ts:130`、`node-invoke-plugin-policy.ts:96,104`），尚未回填核实；<br>2. **零真实事件流样本（§七 #2）**：全文均为读 `orchestrationV2.ts` 契约文件得出，未经实跑样本核验；<br>3. **缺失“三家原始协议帧 → `ProviderAdapterV2Event` → `thread-events`”映射层（§七 #3）**：文档将该层推给 `T3-MAP.md`，但 `T3-MAP.md` §3.1 仅列了 15 个事件名，导致 Claude `stream-json` / Codex `app-server` / Antigravity ACP 原始字段到统一事件流的映射文档整体空缺；<br>4. **两组同名事件定义差异未核（`T3-MAP.md` §3.5 / `T3-PORT-PLAN.md` §六 #3）**：`orchestrationV2.ts:2028–2172` 与 `2975–3119`（`59651c17` 行号）差异仍未查清；<br>5. **与 `cle-core` 已落地代码口径脱节**：§六建议信封字段 `sessionKey`/`occurredAt` 与事件名 `run.updated`/`runtime-request.updated`，而 `cle-core@4f2b0a20` 实际落地信封为 `{id, sequence, threadId, kind, at, payload, commandId?}`，且 `agents-bridge`（`assistant_message`/`tool_call`/`approval_request`/`turn_completed`/`turn_failed`）与 `thread-events-chat-bridge`（`run.started`/`run.completed`/`run.aborted`/`run.failed`）存在两套并存命名，文档未回写对齐。 |
| （关联）`T3-MAP.md`（L105） | 存在 | `briefs/cle-core-1120/T3-MAP.md` | 246 行 / 29,114 B | 提交 `0ea0ae3b` 经 PR `#566`（`a470c01f`）合入。基于 `t3code v0.1.11`（`59651c17`）。 | 静态地图完整，**未定稿** | 与 `T3-LICENSES.md` / `T3-EVENTS.md`（`1cb7c46e`）存在基线提交漂移；按 `METRE-NEXT.md` K8-0 #4–5 要求应附实跑事件流样本附录并更新定稿结论，目前缺失（`K8-mac-audit.md` §3 记「缺 `T3-MAP.md` 定稿结论」）。 |
| （关联）`T3-PORT-PLAN.md`（L123） | 存在 | `briefs/cle-core-1120/T3-PORT-PLAN.md` | 110 行 / 13,882 B | 提交 `3931d351` 经 PR `#673`（`314502f7`）合入。 | 草案状态（待 L108 核对） | §五/§七遗留的 `effect` 依赖决策未回写（`cle-core` 已实作零 `effect` 路线）；§六 3 项待 L108 核对事项全部悬空；`@pierre/diffs` 许可仍未裁定。 |

---

## 三、现有静态证据 vs `cle-core@4f2b0a20` 已合入代码（`#44` / `#45` / `#47`）交叉核对

> 注：任务提纲中的 `src/agents-bridge/` 与 `src/thread-events/` 在 `cle-core@4f2b0a20` 中的实际目录为 `src/gateway/agents-bridge/`、`src/gateway/thread-*.ts` 及 `src/gateway/server-methods/thread-events.ts`。全套 K8 代码均遵循**洁净室手写**（无 `effect` 依赖，未复制 `t3code` 源码；`src/gateway/thread-events.ts:7` 明确声明不搬运或引用任何 t3code 源码）。

### 3.1 `cle-core@4f2b0a20` 已合入 K8 模块与测试夹具盘点

| 归属 PR（合入 SHA） | `cle-core` 源码文件（行数） | 测试文件（行数 / 用例数） | 测试夹具性质（合成 vs 真实录包） | 生产接线状态 |
|---|---|---|---|---|
| K8-1 基础 `#28`（`5c277c1f`）、`#27`（`8ea863ca`）、`#32`（`408e41b4`） | `thread-events.ts`（434L）、`thread-lifecycle.ts`（278L）、`thread-runtime.ts`（721L）、`pending-requests.ts`（380L）、`continuation-wake.ts`（258L）、`child-requests.ts`（243L） | `thread-events.test.ts`（947L / 56）、`pending-requests.test.ts`（333L / 10）、`continuation-wake.test.ts`（310L / 23）、`child-requests.test.ts`（402L / 7 定义含循环 8 用例） | **100% 内存合成事件/假历史** | 作为子系统构件由 `#44` 组合 |
| **K8-1d `#44`**（`bea04237`，2026-12-03） | `thread-events-subsystem.ts`（303L）、`server-methods/thread-events.ts`（213L）、`methods/core-descriptors.ts`、`server-methods.ts`、`server-methods-list.ts` | `server-methods/thread-events.test.ts`（408L / 13） | **100% 内存子系统直接调 handler** | **已接网关 RPC**：注册 5 个方法（`thread.events.replay`、`thread.pending.list`、`thread.pending.resolve`、`thread.pending.cancel`、`thread.background.list`）与广播事件 `thread.event` |
| K8-2a–d `#26`（`f24af078`）、`#39`（`8b989d8b`）、`#38`（`cc2b85c9`）、`#40`（`6d2607f2`） | `agents-bridge/provider-adapter.ts`（264L）、`claude.ts`（1045L）、`codex.ts`（696L）、`antigravity.ts`（733L） | `provider-adapter.test.ts`（358L / 6）、`claude.test.ts`（940L / 26）、`codex.test.ts`（470L / 13）、`antigravity.test.ts`（395L / 9） | **100% 合成**：`claude.test.ts` 用内存 `PassThrough` 管道；`codex.test.ts` 与 `antigravity.test.ts` 用 `spawn(process.execPath, ["-e", fake])` 启动内联假脚本。**零真实 CLI、零真实录包** | 被 `#45` 统一封装 |
| **K8-2e `#45`**（`3c920401`，2026-12-03，随 `c.6`） | `agents-bridge/index.ts`（732L，`createAgentsBridge`） | `agents-bridge/bridge-integration.test.ts`（593L / 6） | **100% 合成**：内置 `createFakeClaudeSpawn` / `createFakeCodexSpawn` / `createFakeAntigravitySpawn` 三套内存管道桩 | **未接网关运行时**：全仓 `git grep` 证实 `createAgentsBridge` / `createExternalProviderAdapter` **零生产调用方**（仅单测引用），无对应网关 RPC |
| **K8-3 `#47`**（`9d0eb9c4`，2026-12-03，随 `v2027.1.1`） | `thread-events-chat-bridge.ts`（326L）、`server-runtime-state.ts`、`server-broadcast.ts` | `thread-events-chat-bridge.test.ts`（580L / 12） | **100% 合成**：内存 `broadcast("chat", ...)` 载荷 + 假 WS 客户端 | **部分接线**：仅在 `server-runtime-state.ts:165,171` 拦截 `event === "chat"`，只产出 `run.started` / `run.completed` / `run.aborted` / `run.failed` 四类信封并转发 `thread.event`；**未桥接** `agent` 流、`exec.approval.*` / `plugin.approval.*`、`session.operation`、`sessions.changed`（`session_replaced`） |

> 同步核对 `super-pinkie@6fff58fe` 侧：`tests/{provider-adapter-contract,claude-adapter,codex-adapter,antigravity-adapter,engine-routes}.test.mjs`（合计 75 用例）同样 **100% 为手写假进程/内存管道**；`K8-mac-audit.md` §4 的 MK12 Codex 走查上游是回环 mock OpenAI Responses 服务（返回字面量 `'MK12_CODEX_OK'`），并非真 Codex 认证账号。`super-pinkie` 侧的 `engine-routes.mjs:73` 至今仍把 `antigravity` 恒路由至 legacy T3。

### 3.2 交叉核对暴露的静态协议空白与 1 处潜伏缺陷

| 核对维度 | 已有静态覆盖（`cle-core@4f2b0a20`） | 真实录包与协议解析空白（静态可证） |
|---|---|---|
| **唯一上游真实 CLI 夹具未被 K8 消费** | `cle-core@4f2b0a20` 自带上游 OpenClaw 夹具 `test/fixtures/cli/claude-2.1-thinking-progress.jsonl`（20 行），仅被 `src/agents/cli-output.test.ts:1525` 使用 | 该 20 行真实 Claude 2.1 `stream-json` 样本含 `message_start`（带 `usage`）、`content_block_start(thinking)`、`thinking_delta`、`signature_delta`、`assistant(thinking + usage)`、`text_delta`；而 `agents-bridge/claude.ts:500-505,608-646` **完全丢弃** `thinking_delta`、`thinking` 块和全部 `usage` 字段，仅认 `delta.type === "text_delta"`！ |
| **Codex 上游已知协议 vs `agents-bridge/codex.ts`** | `agents-bridge/codex.ts:624-685` 仅处理 8 种通知（`turn/completed`、`error`、`item/started`、`item/completed`、`item/agentMessage/delta`、`item/commandExecution/outputDelta`、`thread/status/changed`、`turn/plan/updated`） | 同仓上游 `extensions/codex/src/app-server/event-projector.ts:676-712` 已处理 14 种真实通知：`agents-bridge/codex.ts` 缺失 `item/reasoning/summaryTextDelta`、`item/reasoning/textDelta`、`item/plan/delta`、`thread/tokenUsage/updated`、`item/autoApprovalReview/started\|completed`、`hook/started\|completed`，也缺失 `turn/diff/updated`、上下文压缩通知与 `account/rateLimits/updated`；`onRequest`（`:606-620`）未区分命令审批、改文件审批与 `requestUserInput` 的不同应答 schema；`initialize`（`:123-125`）未声明能力协商字段。 |
| **Antigravity ACP 全链路假设未经实机核验** | `agents-bridge/antigravity.ts` 默认启动 `agy_acp_server`（`:98`），硬校验 `protocolVersion === 1`（`:154`），仅解析 `agent_message_chunk` / `agent_thought_chunk` / `plan` / `tool_call` / `tool_call_update` / `session/request_permission` | Mac 与 Windows 两侧均**未安装** `agy_acp_server`（`K8-mac-audit.md` §1、`K8-win-audit.md` §1）。以下关键假设**零实机样本支撑**：① 真实二进制名与参数；② `agentCapabilities.loadSession` 是否为真；③ `kind === "execute"` 表示后台命令、`kind === "think"` 且带 `_meta.subagentId` 表示子智能体（`:694-710`）；④ 限流错误是否真通过 `error.data.resetAt` 返回（`:231`）；⑤ 缺失 `usage_update` / `session_info_update` / `current_mode_update` / `user_message_chunk`（`session/load` 历史回放）与 `tool_call` diff/locations 解析。 |
| **三家适配器均丢弃 `stderr` 与 Token 用量** | `claude.ts:315`、`codex.ts:111`、`antigravity.ts:135` 均为 `stdio: ["pipe", "pipe", "ignore"]`；三家适配器均无任何 token 用量解析代码 | 真实 CLI 启动报错、未登录提示、TLS/代理异常多打在 `stderr`，当前被完全吞掉；三家均无法产出 `T3-EVENTS.md` §3.3/§六要求的每轮 `tokenUsage` / `turnTokenUsage`。 |
| **🔴 潜伏代码缺陷：`SENSITIVE_KEY` 误杀 Token 用量字段** | `src/gateway/agents-bridge/index.ts:168` 定义 `SENSITIVE_KEY = /token\|secret\|password\|passwd\|credential\|api[_-]?key\|authorization\|cookie\|bearer/i` 并在 `sanitizeFields()`（`:178-186`）过滤全部事件顶层键 | 正则中的无边界 `token` 会把未来任何带 `token` 字样的用量键（如 `tokenUsage`、`turnTokenUsage`、`input_tokens`、`output_tokens`、`tokens`）**静默剥离**，必须收窄为仅匹配鉴权凭据键。 |
| **进程组回收未落地** | `T3-MAP.md` §6.2 / `T3-PORT-PLAN.md` §一要求照着写 `spawnClaudeProcessGroup` 进程组 + 看门脚本 | `claude.ts:312` 仍为直接 `spawn` + `detach()` 里单进程 `child.kill()`，网关异常崩溃时子进程孤儿回收尚未验证。 |

---

## 四、缺失的三家外部智能体真实样本清单与补采规范

> **缺失统计总览**：三家外部智能体交互录包缺失 **29 项**（Claude Code 10 + Codex 10 + Antigravity 9，**当前已采 0/29**），另缺 T3 Code `orchestrationV2` WS 隔离实跑对照样本 **3 项**（`T3-RUN.md` / L108，**当前已采 0/3**），**总计缺失 32 项真实样本**。  
> （说明：`cle-core` 上游的 `test/fixtures/cli/claude-2.1-thinking-progress.jsonl` 仅为单次非交互式 thinking+text 片段且未被 `agents-bridge` 消费，不计入 K8-0 完整交互样本。）

### 4.1 Claude Code 缺失真实样本清单（10 项：`CLD-01` ~ `CLD-10`）

传输协议：`claude -p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio --permission-mode <mode>`（stdout/stdin NDJSON + stderr）。

| 编号 | 缺失场景 | 当前状态 | 需实录并核对的关键帧 / 字段 | 对应代码核验点 |
|---|---|---|---|---|
| `CLD-01` | 会话启动与首轮流式回复 | 仅合成桩 | `system(subtype:"init")` 含 `session_id` / `tools` / `model`、`stream_event(message_start / content_block_start / text_delta / content_block_stop / message_stop)`、`assistant(text)`、`result(subtype:"success")` | `claude.ts:545-556,499-505,690-725` |
| `CLD-02` | 思考过程流式输出 | 仅上游片段，无交互录包 | 交互式 `stream-json` 下 `content_block_start(thinking)`、`thinking_delta`、`signature_delta`、`assistant.message.content[].type="thinking"`（及 `redacted_thinking`） | `claude.ts:499-505,608-615`（当前未解析） |
| `CLD-03` | 工具调用、工具结果与文件改动 | 仅合成桩 | `content_block_delta(input_json_delta)`、`assistant(tool_use)`、`user(tool_result)` 正常与 `is_error:true`（含 `Bash` / `Edit` / `Write` 真实载荷） | `claude.ts:616-646` |
| `CLD-04` | 审批请求、允许/拒绝与取消 | 仅合成桩 | `control_request(subtype:"can_use_tool")` 真实 `request_id`/`tool_name`/`input`、`control_response` allow 与 deny 回执、以及打断或超时触发的 `control_cancel_request` | `claude.ts:513-533,649-688` |
| `CLD-05` | 中途取消 / 打断与 settle 时序 | 仅合成桩 | 写入 `control_request(subtype:"interrupt")` 后 CLI 真实回包延迟、是否稳定返回 `result(subtype:"error_during_execution")` 及下一轮同进程续跑行为 | `claude.ts:840-905`（`interruptSettleMs: 3000`） |
| `CLD-06` | 后台任务与子智能体越界存活 | 仅合成桩 | `Task`/`Agent`（`run_in_background:true`）、`system(task_started)`、父 turn `result` 先结束、随后异步到达的 `system(task_notification)`（`completed`/`stopped`/`failed`） | `claude.ts:557-585,620-645` |
| `CLD-07` | 错误、未登录与 429 限流 | 仅合成桩 | 未登录/401 真实 stderr 与退出码、`rate_limit_event`（`rate_limit_info.status` 与 `resetsAt` 真实单位：秒还是毫秒）、`result(is_error:true)` 真实 `api_error_status` 与文案格式 | `claude.ts:506-512,707-720` |
| `CLD-08` | Token 用量与成本字段 | **完全空白** | `message_start` / `message_delta` / `result` 中的 `usage`（`input_tokens`/`output_tokens`/`cache_creation_input_tokens`/`cache_read_input_tokens`）、`modelUsage`、`total_cost_usd` | `claude.ts` 全文未解析；`index.ts:168` 存在脱敏误删风险 |
| `CLD-09` | 多轮续跑、分叉与回滚 | 仅合成桩 | 同进程第 2 轮 `user` 写入；重启进程带 `--resume <uuid>`、`--fork-session --session-id <new>`、`--resume-session-at <assistant_uuid>` 的真实 CLI 版本兼容性与输出帧 | `claude.ts:288-305,749-790,945-995` |
| `CLD-10` | 上下文压缩与运行中切换模式/模型 | 仅合成桩 | 触发 `/compact` 或长上下文后的 `system(compact_boundary)` / `system(status)` 真实字段；`control_request(set_permission_mode / set_model)` 回执 | `claude.ts:586-592,775-785,1010-1025` |

### 4.2 Codex 缺失真实样本清单（10 项：`CDX-01` ~ `CDX-10`）

传输协议：`codex app-server`（stdio JSON-RPC 2.0 逐行 JSON + stderr）。

| 编号 | 缺失场景 | 当前状态 | 需实录并核对的关键帧 / 字段 | 对应代码核验点 |
|---|---|---|---|---|
| `CDX-01` | 握手、建线程与首轮流式回复 | 仅合成桩 | `initialize` 真实响应（含服务端版本/能力）→ `initialized` → `thread/start` → `turn/start` → `item/started` / `item/agentMessage/delta` / `item/completed` → `turn/completed` | `codex.ts:123-126,330-438,628-672` |
| `CDX-02` | 推理思考流与计划更新 | **完全空白**（仅测过 `turn/plan/updated` 桩） | `item/reasoning/summaryTextDelta`、`item/reasoning/textDelta`、`item/plan/delta`、`turn/plan/updated` 真实结构 | `codex.ts:682-684`（其余未解析） |
| `CDX-03` | 命令执行流式输出与文件改动/Diff | 仅合成桩 | `item/started\|completed(type:"commandExecution")`、`item/commandExecution/outputDelta`、文件编辑 `item` 与 `turn/diff/updated` 真实载荷 | `codex.ts:639-679` |
| `CDX-04` | 多类审批与异步提问往返 | 仅合成桩 | 服务端真实发出的 `request` method 与 params（命令审批、改文件审批、`requestUserInput` 异步提问等），验证 `decision` / 复合 `result` 应答结构 | `codex.ts:523-534,606-621` |
| `CDX-05` | 中途打断与运行中转向 | 仅合成桩 | `turn/interrupt` 响应 + `turn/completed(status:"interrupted")` 及挂起审批清理；`turn/steer(expectedTurnId, input)` 真实回包 | `codex.ts:440-472` |
| `CDX-06` | 子智能体协同与后台命令越界存活 | 仅合成桩 | `item/started\|completed(type:"collabAgentToolCall")` 真实 `receiverThreadIds`/`agentsStates`；父 turn 结束后后台命令或子线程仍存活的真实通知序列 | `codex.ts:643-665` |
| `CDX-07` | 错误、自动重试、未登录与限流 | 仅合成桩 | 未登录调用 `thread/start` 真实错误码；`error` 通知含 `willRetry:true` 与 `willRetry:false`；429/额度耗尽真实 `error.data.resetAt` 或 `account/rateLimits/updated` | `codex.ts:183-195,636-637` |
| `CDX-08` | Token 用量与上下文压缩 | **完全空白** | `thread/tokenUsage/updated` 真实字段（每轮/累计/窗口上限）；长对话压缩产生的 `contextCompaction` 或 `thread/compacted` 通知 | `codex.ts` 全文未解析 |
| `CDX-09` | 多轮续跑与 `thread/read` 快照 | 仅合成桩 | `thread/resume`、`thread/status/changed`、`thread/read(includeTurns:true)` 真实返回的完整 `thread` 嵌套结构 | `codex.ts:365-380,536-559,680-681` |
| `CDX-10` | 回滚与分叉 | 仅合成桩 | `thread/rollback(numTurns)` 与 `thread/fork` 真实返回值及后续 `turn/start` 行为 | `codex.ts:561-594` |

### 4.3 Antigravity 缺失真实样本清单（9 项：`AGY-01` ~ `AGY-09`）

传输协议：官方 Antigravity ACP 可执行文件（`antigravity.ts` 当前假设为 `agy_acp_server`，ACP `protocolVersion: 1` stdio JSON-RPC + stderr）。**注：Mac 与 Windows 当前均未安装该二进制，全部协议假设均属未实证状态。**

| 编号 | 缺失场景 | 当前状态 | 需实录并核对的关键帧 / 字段 | 对应代码核验点 |
|---|---|---|---|---|
| `AGY-01` | 真实二进制探测与 ACP 握手能力 | **无二进制 / 零实证** | 官方 ACP 二进制真实名称与启动参数；`initialize` 真实 `protocolVersion`、`agentCapabilities`（`loadSession` 等）、`promptCapabilities`、`authMethods` | `antigravity.ts:98,148-156` |
| `AGY-02` | 新建会话与首轮文本/思考流 | 仅合成桩 | `session/new` 返回 `sessionId` → `session/prompt` 期间的 `session/update`（`agent_message_chunk`、`agent_thought_chunk`）→ `session/prompt` 最终 `result.stopReason` | `antigravity.ts:421-435,494-518,665-675` |
| `AGY-03` | 工具调用、命令执行与计划更新 | 仅合成桩 | `session/update` 中 `tool_call` / `tool_call_update` 的真实 `kind`/`status`/`content`（含 diff/terminal）/ `locations`，以及 `plan` 条目格式 | `antigravity.ts:676-693` |
| `AGY-04` | 权限审批请求与多选项应答 | 仅合成桩 | `session/request_permission` 真实 `options`（`allow_once`/`allow_always`/`reject_once`/`reject_always`）与 `toolCall` 载荷；回包 `{outcome:{outcome:"selected", optionId}}` 与 `{outcome:{outcome:"cancelled"}}` | `antigravity.ts:593-608,630-651` |
| `AGY-05` | 中途取消与并发竞态保护 | 仅合成桩 | 发送 `session/cancel` 后，进行中 `session/prompt` 返回 `stopReason:"cancelled"` 的真实时序，以及挂起 `session/request_permission` 是否干净关闭 | `antigravity.ts:525-560` |
| `AGY-06` | 后台执行与子代理扩展字段核验 | 仅合成桩（高风险假设） | 核验真实 `agy_acp_server` 是否真的使用 `kind:"execute"` 与 `kind:"think" + _meta.subagentId` 标识后台命令和子智能体，抑或另有 ACP 扩展字段 | `antigravity.ts:694-710` |
| `AGY-07` | 错误、未登录与限流格式 | 仅合成桩 | 未登录/鉴权失败真实 JSON-RPC error `code`/`message`/`data`；429/额度耗尽错误是否真的包含 `error.data.resetAt` | `antigravity.ts:224-236` |
| `AGY-08` | Token 用量与会话状态扩展更新 | **完全空白** | 核验 `session/update` 是否发出 `usage_update`、`session_info_update`、`current_mode_update`、`available_commands_update`、`config_option_update` | `antigravity.ts:654-712`（当前全忽略） |
| `AGY-09` | 多轮对话与 `session/load` 续跑 | 仅合成桩 | 同 `sessionId` 第 2 轮 `session/prompt`；若 `loadSession:true`，实录 `session/load` 重放的 `user_message_chunk` / `agent_message_chunk` 历史帧 | `antigravity.ts:446-462` |

### 4.4 T3 Code `orchestrationV2` WS 隔离实跑对照样本（3 项：`T3WS-01` ~ `T3WS-03`，对应 `T3-RUN.md` / L108）

| 编号 | 缺失场景 | 对应验收要求 | 需实录并核对的内容 |
|---|---|---|---|
| `T3WS-01` | 线程订阅与真实断线重连 | `T3-PORT-PLAN.md` §六 #1 | `ws://127.0.0.1:<port>/ws?orchestrationProtocol=2` 上 `orchestration.subscribeThread` 三种场景（无 `afterSequence` / 窗口内补发 + `synchronized` / 超 128 条或 1 MiB 回退 `snapshot`）实录帧 |
| `T3WS-02` | 完整 `turn-item.updated` 与领域事件实录 | `T3-PORT-PLAN.md` §六 #2–3 | 真实运行中产出的 `compaction`、`run_interrupt_request` / `run_interrupt_result`、`runtime-request.updated` 载荷，与 `T3-EVENTS.md` §3.5 逐字段对照 |
| `T3WS-03` | 外壳流与 T3 内置三家驱动端到端对照 | `METRE-NEXT.md` K8-0 #4 | `orchestration.subscribeShell` + T3 官方二进制分别驱动 Claude Code / Codex / Antigravity 完成一次最小任务的脱敏领域事件流，汇总写入 `T3-RUN.md` 与 `T3-MAP.md` 附录 |

### 4.5 补采目标格式、脱敏红线与无个人账号前置条件

#### 1. 目标录包格式（供后续操作者入库）
- 文档入口：`briefs/cle-core-1120/T3-RUN.md`（汇总实验环境、版本、每条场景核对结论及与 `T3-EVENTS.md`/`T3-MAP.md` 的差异表）。
- 原始脱敏录包建议放入 `cle-core` 测试夹具目录（如 `test/fixtures/agents-bridge/<provider>/<scenario-id>.jsonl`，`super-pinkie` 侧只保留摘要或同步引用）：
  - 第 1 行为元数据头 JSON：
    ```json
    {"_meta":true,"scenarioId":"CLD-01","provider":"claude","cliVersion":"<ver>","protocolVersion":"stream-json","os":"<os>","capturedAtUtc":"<iso8601>","redacted":true,"redactorVersion":"1"}
    ```
  - 第 2 行起为逐帧时间序列 JSON：
    ```json
    {"tMs":120,"dir":"out","stream":"stdout","raw":{...}}
    ```
    其中 `dir` 取 `"in"`（发往子进程 stdin）/`"out"`（子进程 stdout/stderr），`stream` 取 `"stdin"`/`"stdout"`/`"stderr"`，完整保留真实 JSON 结构与错误/退出码。

#### 2. 脱敏红线（入库前必须机器扫描 + 人工复核双通过）
1. **零凭据**：严禁出现任何 API Key、OAuth / Refresh / Access Token、Bearer、Cookie、Session JWT、Authorization 头、私钥、`sk-*`、`sk-ant-*`、`ghp_*`、`gho_*`、`AIza*`。
2. **零个人/账号/组织标识**：邮箱、账号 UID、组织名、订阅账单号、真实主机名统一替换为占位符（如 `redacted@example.invalid`、`org_REDACTED`、`host-redacted`）。
3. **零真实路径与网络拓扑**：绝对家目录与工作区路径（`/Users/<name>`、`C:\Users\<name>`、内网 IP、带鉴权代理 URL）统一替换为 `/tmp/redacted-ws` 与 `127.0.0.1`。
4. **零业务敏感内容**：录制提示词一律使用无害固定模板（如 `"Reply OK, then run echo K8_CAPTURE_OK"`），工作目录仅为空临时目录，不包含任何项目源码或用户聊天历史。
5. **非敏感技术字段保留**：保留真实事件名、字段键名、枚举值、数值型 token 统计、时间戳格式形态（可整体平移基准时间但须保留精度/单位如秒 vs 毫秒，以供验证 `toMs` / `resetAt` 解析）。

#### 3. 不借用用户个人账号的补采前置条件
- **隔离账号**：必须由协调者/测试负责人提供**独立专用测试账号或测试 API Key**；**严禁**借用、读取、复制开发机用户个人的 `~/.openclaw`、`~/.claude`、`~/.codex` 或浏览器/桌面登录态。
- **隔离运行目录**：录制时必须显式隔离配置与数据目录（如 `CLAUDE_CONFIG_DIR=<tmp>`、`CODEX_HOME=<tmp>`、独立临时 `HOME` 与隔离 `cwd=/tmp/k8-0-capture-*`），显式排除端口 `18789`，结束后立即销毁临时目录与临时环境变量。
- **Antigravity 硬前置**：须先在隔离测试环境安装官方 Antigravity ACP 二进制并确认可执行文件名、协议版本与测试登录方式，否则 `AGY-01`~`AGY-09` 与 `T3WS-03`（Antigravity 部分）物理不可采集。

---

## 五、建议补齐路径（无账号静态可做 vs 🔴 测试账号实采阻塞项）

### 5.1 无需账号、可立即由静态分析与代码改动补齐（4 项）

| 序号 | 任务项 | 具体动作 | 收益与消缺目标 |
|---|---|---|---|
| **S1** | `T3-EVENTS.md` 源码回填与统一事件词典 | 读 `cle-core@4f2b0a20` 中 `session-change-event.ts`、`server-session-events.ts`、`server-chat.ts`、`exec-approval.ts`、`plugin-approval.ts` 完整源码，补全 `T3-EVENTS.md` §1.2/§七 #1 的 5 类未知发送载荷；并整理 `thread-events` / `agents-bridge` / `thread-events-chat-bridge` 的统一事件词典，消解当前命名分叉；同时在 `ACCEPTANCE.md` 补入 K8 验收章节 | 消解 `T3-EVENTS.md` §七 #1 与口径漂移；补齐 `ACCEPTANCE.md` K8 缺失章节 |
| **S2** | `T3-LICENSES.md` / `T3-MAP.md` / `T3-PORT-PLAN.md` 静态对齐与官方包清单核验 | ① 在隔离只读环境中下载无修改官方 `t3code@0.1.11`（与 `engines.mjs` 固定版本一致）及 `0.1.13` 发布包，提取其自带 `third-party-licenses.json`（无需账号、不跑 CLI），一次性核清附录 A 156 个未核包、`@pierre/diffs`/`@pierre/trees`（解除 K8-3 许可悬案）及 Linux 包 `lib/libatomic.so.1.LICENSE`；② 静态比对 `orchestrationV2.ts:2028–2172` 与 `2975–3119` 差异；③ 回写 `T3-PORT-PLAN.md` 确认 `cle-core` 零 `effect` 洁净室路线，并登记 `cle-core/NOTICE` 触发边界 | 消解 `T3-LICENSES.md` 大部分未核依赖与版本漂移；关闭 `T3-PORT-PLAN.md` §六 #3 与 §七悬案 |
| **S3** | `cle-core` 静态已知协议缺口与潜伏缺陷修复 | ① 修复 `src/gateway/agents-bridge/index.ts:168` `SENSITIVE_KEY` 宽泛匹配 `/token/i` 导致误删 `tokenUsage`/`turnTokenUsage` 的潜伏缺陷；② 复用同仓上游真实夹具 `test/fixtures/cli/claude-2.1-thinking-progress.jsonl` 与 `extensions/codex/src/app-server/event-projector.ts` 协议定义，补齐 `claude.ts`（`thinking_delta`/`thinking`/`usage`）与 `codex.ts`（`reasoning` delta、`thread/tokenUsage/updated`、`turn/diff/updated`、多类审批分流）的解析与回归测试；③ 明确 PR `#45`（`agents-bridge`）接网关运行时与 PR `#47` 补齐 `agent`/`approval`/`session_replaced` 桥接的后续单据 | 提前消灭已知静态缺陷，不干等测试账号 |
| **S4** | 录包脱敏校验器与回放测试脚手架 | 编写独立的录包脱敏扫描脚本（检测密钥/路径/账号泄漏）与 `agents-bridge` JSONL 回放测试基座（先用合成 JSONL 跑通脚手架验证） | 一旦操作者提供真实脱敏录包，可立即接入 CI 做协议回归，零手工核对成本 |

### 5.2 🔴 阻塞项：必须等独立测试账号 / 隔离环境实采（严禁静态代签）

> [!CAUTION]
> 以下阻塞项**不可由无账号静态分析、手写 mock 或回环 stub 替代**，亦**严禁**借用用户个人账号补采；未补齐前对应里程碑**不得标记验收通过**：

1. 🔴 **阻塞 1（核心阻塞 — `T3-RUN.md` / L108 与 32 项真实样本空白）**：
   - Claude Code（`CLD-01`~`CLD-10`）、Codex（`CDX-01`~`CDX-10`）、Antigravity（`AGY-01`~`AGY-09`）共 **29 项** 真实 CLI 交互录包，以及 T3 Code `orchestrationV2` WS **3 项**（`T3WS-01`~`T3WS-03`）隔离实跑录包，必须等待操作者在**独立测试账号 + 隔离环境**下实采并脱敏入库，完成 `T3-RUN.md` 撰写与 `T3-MAP.md` 定稿附录回写。
2. 🔴 **阻塞 2（环境阻塞 — Antigravity 双平台无官方 ACP 二进制）**：
   - 当前 Mac 与 Windows 均未安装 `agy_acp_server`（`K8-mac-audit.md` §1、`K8-win-audit.md` §1）。在官方 Antigravity ACP 二进制于隔离环境安装到位并产出 `AGY-01`~`AGY-09` 真实样本前，`agents-bridge/antigravity.ts` 的全部协议假设均属未证实状态，无法解除 Antigravity 适配器阻塞。
3. 🔴 **阻塞 3（验收门槛 — K8-0 与 K8-2 不可提前结项）**：
   - **K8-0 结项门槛**：需同时满足 ① S1–S2 静态文档缺口补齐；② 阻塞 1 的 `T3-RUN.md`（含三家脱敏实跑样本）合入；③ `T3-MAP.md` 定稿结论落盘；④ `ACCEPTANCE.md` 补入 K8 条款并完成逐条签核。在此之前，K8-0 维持**未通过（缺真实样本证据）**结论。
   - **K8-2 结项门槛**：除上述真实样本回放外，还须完成 `agents-bridge` 接网关运行时（PR `#45` 接线补单）并在获得用户点头与独立登录环境后完成三家真机发消息、审批、中途停止、重连与额度用完端到端实测。

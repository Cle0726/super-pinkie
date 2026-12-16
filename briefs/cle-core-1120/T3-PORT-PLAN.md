# T3-PORT-PLAN · T3 Code 源码迁移到 cle-core 的可执行方案（K8-0 · L123）

> 批次：L123（win-coord #96 7236152367；认领 #96 7236199862）。只新增本文档，不改动任何产品代码；2026-11-28 · linux2。
> 依据：`T3-MAP.md`（L105，模块地图）、`T3-LICENSES.md`（L106，许可证）、`T3-EVENTS.md`（L107，事件协议对照）、`METRE-BOARD-SPEC.md`（K8-4 前置，总谱现状）。
> **缺口说明**：计划原文要求综合“四份 T3-*.md”，但撰写本文时 `briefs/cle-core-1120/` 下只有上述三份（`git ls-files` / `find` 均未发现 `T3-RUN.md`）；`T3-RUN.md`（L108，隔离环境实跑样本）尚未合入 `origin/main`。`T3-EVENTS.md` 第七节已自述“没跑 T3（那是 L108），上面全是读契约文件得到的，没有真事件流样本”。本文据此把所有结论标注为“读代码得出”，不作为阻塞项；待 L108 合入后，在 K8-1 真正落地前应补一次核对（见第六节）。
> 对象版本：T3-MAP/T3-LICENSES 对应 t3code 提交 `59651c17`/`1cb7c46e`（见各文件 §0），T3-EVENTS 对应提交 `1cb7c46e`；三者行号口径不完全一致，本文只整理结论，不引用行号。

---

## 一、迁移单元与优先级（据 T3-MAP §6 整理）

| 单元 | 处理 | 优先级 | 依赖 / 理由 |
|---|---|---|---|
| `packages/effect-acp`（ACP 客户端协议） | 搬 | 高 | K8-2 Antigravity 适配器要用；前提是 `cle-core` 接受 `effect` 作依赖 |
| `packages/effect-codex-app-server` | 搬 | 中 | 同上，Codex app-server 协议，带回放 |
| `ProviderAdapter.ts` 契约子集（事件联合类型 / `SessionRuntime` 方法表 / 错误类型 / `RuntimePolicy`） | 搬 | 高 | K8-2 `agents-bridge` 要照它定接口；这是“驱动外部智能体那一层”的边界本身 |
| `orchestrationV2.ts` 线程流相关 schema 子集（`ThreadStreamItem`、`SubscribeThreadInput`、turn item 各类型、`ExecutionNode`、`Subagent`、`RuntimeRequest`） | 搬（按需拆子集） | 高 | 整文件 4690 行超 1500 行上限，只能按需拆；`thread-events`（K8-1）的线格式直接用它 |
| `ThreadStream.ts`（118 行） | 搬 | 中 | 补发 / 快照判定是纯函数，正是 N2“断网重连逐条一致”要的东西 |
| client-runtime 纯逻辑（`orchestrationV2Projection.ts`、`threadHistoryMerge.ts`） | 搬 | 低 | 和界面无关，可选，K8-3 用得上再搬 |
| `Orchestrator.ts` / `EventSink.ts` / `EffectWorker.ts` / `ProjectionStore.ts` | 照着写 | 高 | 太大且与 T3 内部耦合；`cle-core` 的 `thread-events` 按这个顺序（命令→事件→同一事务提交投影和 outbox→提交后广播→副作用后做再回喂）写，不搬实现 |
| `ws.ts` 的 `subscribeOrchestrationV2Thread`（909–1140） | 照着写 | 高 | 补发 / 去重 / 128 条或 1 MiB 上限 / 清理后改发快照 / `synchronized` 标记，这几条判定要点照抄逻辑，不抄代码 |
| `ClaudeAdapterV2.ts` / `CodexAdapterV2.ts` | 照着写 | 中 | 太大且直接读写编排内部结构；按“搬”一行的契约重写三家适配器，`adding-a-provider.md`“Traps”清单逐条当验收 |
| `spawnClaudeProcessGroup` 进程组 + 看门脚本 | 照着写 | 中 | 服务端崩了子进程也能回收；Windows 要另写等价物 |
| `ProviderContinuationService.ts` / `ProviderContinuationRequests.ts` | 照着写 | 高 | “后台命令跑完叫醒 Metre”的根治做法，对应 PROGRESS.md 已知缺口 |
| `DelegatedTaskQuestionReactor.ts` / `ChildThreadApprovals.tsx` | 照着写 | 中 | 子会话的审批 / 提问上浮到父会话，接碧翠现有确认卡片 |
| `apps/web` 第四节全部组件 | 照着写（K8-3，长期） | 低 | Metre 自己的样子，不留 T3 的名字标志配色；按“按键清单和交互”重写，不是重写组件代码 |
| 差异审阅库（`@pierre/diffs`、`@pierre/trees`） | 待 L106 裁定 | 低 | 若许可可用就直接当 npm 依赖用，组件照着写交互；不行就换别的差异库 |
| 登录与凭据流程（`AntigravityAuth.ts` 等） | 不要 | — | 违反“不读、不存、不转发登录信息”“不代管用户在外部智能体上的登录” |
| 安装与更新（`AntigravityInstallation.ts`、`providerMaintenanceRunner.ts` 等） | 不要 | — | 碧翠不替用户装外部智能体，只检测 |
| 三个智能体 SDK（`@anthropic-ai/claude-agent-sdk`、`@cursor/sdk`、`@muse-code/sdk`）依赖的代码 | 不要（核清前） | — | 许可未声明或未核（见第二节） |
| Cursor / OpenCode / Pi / Grok / Kiro / Muse / Fx / ACP Registry 驱动 | 不要（本轮） | — | 本计划只接 Claude Code / Codex / Antigravity 三家 |
| `apps/mobile`、`apps/desktop`、`apps/marketing`、`infra/*` | 不要 | — | 与 Metre 无关 |
| PR / issue / 云中继 / 访客分享 / 设备 / 预览 / 语音 / 终端（ghostty）/ 遥测 / Clerk 登录 | 不要 | — | 与 Metre 无关；体量大 |

---

## 二、许可证与 NOTICE 清单（据 T3-LICENSES 整理，供 cle-core NOTICE 用）

| 对象 | 结论 | 搬运前要做的事 |
|---|---|---|
| t3code 自有源码（`apps/*`、`packages/*` 等） | MIT，`Copyright (c) 2026 T3 Tools Inc.` | 能搬；搬的每段代码必须带原文件路径、t3code 提交号、原版权行和 MIT 全文 |
| T3 品牌资产（名字 / 字标 / 图标 / `assets/` / `T3Wordmark`） | 不在 MIT 内（`TRADEMARK.md`） | 不能搬；界面不出现 T3 名字和标志（与现有“不出现 OpenClaw”口径一致） |
| `libatomic.so.1`（Linux CLI 自带 GCC 运行库） | GPL-3.0-or-later WITH GCC-exception-3.1 | 不搬；仅 t3code 自己 Linux 打包用，与 provider 层无关，列出仅为完整性 |
| `@anthropic-ai/claude-agent-sdk`、`@cursor/sdk`、`@muse-code/sdk` | 未声明开源许可或未核实 | 不搬这三个 SDK 的任何代码；`cle-core` 只调用用户机器上已装的官方 CLI / SDK，自己不分发 |
| `@pierre/diffs`、`@pierre/trees`（差异审阅库） | 待 L106 核实（元数据写 Apache-2.0，本轮未装未核原文） | 核实通过后当 npm 依赖用，组件代码按交互重写 |
| `effect` 及 `@effect/platform-node(-shared)` | 未核实（`.repos/effect` 快照为 MIT，不代表发布包） | 若 `cle-core` 接受 `effect` 作依赖，需在正式迁移前单独核实并记入本清单 |
| opencode Office 预览、Ionic 键盘适配、KaTeX 字体等 vendored 组件 | 各自 MIT/OFL-1.1，已逐项读过原文（见 T3-LICENSES §2） | 仅当对应组件被“搬”时才引入，随组件一起带版权行 |

一句话：**能搬的是 t3code 自有的 MIT 源码（去掉品牌）；不能搬的是 libatomic（GPL）、品牌资产，以及三个智能体 SDK（许可未声明或未核实）。**

静态对齐（K8 §3.6 S2）：`t3code@0.1.11` 与 `0.1.13` 的自有源码版权行一致（`2026 T3 Tools Inc.`）、根 LICENSE 均为 MIT、商标都不在 MIT 内，故上表分档对两个版本都成立；官方发布包自带的 `third-party-licenses.json` 是构建时生成的终态清单，本轮**没有拿到发布包**，因此表内「未核实」只表示本机静态摸底读不到原文，不能据此说官方包缺许可证。收口动作归 L108（隔离环境拿包只读核验）。

---

## 三、事件流到 cle-core `thread-events` 的映射摘要（据 T3-EVENTS 整理，供 K8-1 落地用）

- **信封**：`{sequence, commandId?, event: {id, sessionKey, runId?, type, occurredAt, payload}}`；订阅带 `afterSequence`；先 `snapshot` 再 `synchronized` 再逐条增量；不认识的 `type` 只推进序号、不报错——照 T3 的判定逻辑写，不搬代码（许可见第二节）。
- **要适配的高优先级几类**（T3-EVENTS §六）：
  1. 信封本身（见上），这是“最大的缺口是信封、不是事件名”——C.le. 现在没有全局序号、没有断线续传、不认识的事件也没有统一跳过规则。
  2. 记录更换（压缩 / 凌晨 4 点换记录 / 用户点新会话三种原因合成一类事件，带清旧记录、新记录、原因）。
  3. 后台命令完成后的叫醒信号，对齐 T3 `command_execution` 的 `monitor`/`completionWake` 和 `run.background-work-cancelled`。
  4. 运行状态要补：`queued`、`waiting`、`interrupted`（C.le. 目前只有“开始 / 结束 / 出错 / 中止”四种）。
  5. 待办请求：审批 + 提问三个来源合成一类，带 `pending`/`resolved`/`expired`/`cancelled`，解决“打开前就在等的审批拿不到”的问题。
- **C.le. 有、T3 事件流里没有的，明确保留**：`chat.side_result`（旁问结果）、`terminal.data`/`terminal.exit`（T3 终端走独立 RPC，不进领域事件，C.le. 也保留现状不进 `thread-events`）、`plugin.pinkie.*`（碧翠工作台插件自定义事件）。
- **T3 有、C.le. 明确“不要”的**（不进 `thread-events`，T3 自有产品功能，K8 用不到）：收件箱式整理（`settled`/`snoozed`）、置顶 / 排序、标签 / 已读、PR / issue 关联、访客分享。
- **一轮对话过程条目**（`turn-item.updated` 的 `payload` 类型）：`user_message`/`reasoning`/`file_search`/`web_search`/`dynamic_tool`/`subagent` 与 C.le. 现状直接对应；`assistant_message`/`command_execution`/`file_change`/`approval_request`/`user_input_request`/`proposed_plan`/`compaction`/`error`/`run_interrupt_*`/`handoff`/`fork`/`thread_created` 都标“要适配”（T3 整条记录覆盖式，C.le. 是开始/增量/结束三段式）；`checkpoint`/`secret_request`/`link_request`/`feedback_request` 标“C.le. 缺”或“不要”。

---

## 四、分步小 PR 拆解与每步验收（供 K8-1 / K8-2 按序派发，一步一提交一测试）

| 步骤 | 范围 | 前置依赖 | 验收要点 | 对应 CLAUDE.md 红线 |
|---|---|---|---|---|
| P1 | 新增 `thread-events` 信封 + snapshot/synchronized/afterSequence 判定纯函数（仿 `ws.ts:1036-1138`、`ThreadStream.ts` 原样搬运，许可见第二节） | 无 | 造 3 种场景（无 `afterSequence` / 游标在保留区间内 / 游标超限或已删）各自应返回快照还是增量，各写一个单测 | 新文件 ≤1500 行；不涉及 UI，不新增 `!important`/观察器 |
| P2 | “记录更换”合并事件（压缩 / 凌晨切 / 新会话三源合一），替换现在分散在压缩流 / `session.operation` / `sessions.changed` 里的拼法 | P1 | 先造故障复现红测（模拟三种触发源，断言能收到一条“记录更换”事件），再交最小修复，证明“只回退修复、测试会变红” | 修 bug 必带复现测试；不放宽断言 |
| P3 | 运行状态补全：`queued`/`waiting`/`interrupted` 对齐 `lifecycle` 事件 | P1 | 正反例单测全绿；覆盖“排队中 / 等待中 / 被中断”三态的事件产出 | 一个改动一个提交 |
| P4 | 待办请求合成（审批 + 提问三来源合一，`pending`/`resolved`/`expired`/`cancelled` 状态机） | P1 | 覆盖“打开前就在等的审批能被拿到”这条已知缺口（对应 PROGRESS.md / METRE-BOARD-SPEC §一 S6） | 同上 |
| P5 | Claude / Codex / Antigravity 三家适配器按 `ProviderAdapterV2` 契约重写（每家单开 PR） | P1–P4 | `docs/internals/adding-a-provider.md`“Traps several providers hit”逐条当验收清单（中途停止前审批不留打开、子任务比父回合活得久、失败/停止后额度归为 `usage_limit` 等） | 补丁 / 内核边界：改完同一 PR 删对应旧东西 |
| P6 | 后台命令完成后叫醒父线程（`ProviderContinuationService` 等价实现） | P1, P3 | 子任务跑完后台命令，父会话必须被唤醒，不当“空闲”释放 | 必要最小修复，带复现测试 |
| P7 | 子会话审批 / 提问上浮父会话（`DelegatedTaskQuestionReactor` 等价实现） | P4 | 子会话审批卡片能在父会话界面出现并可操作 | 界面红线：改动需走截图基线确认 |
| P8 | 网页端重写（K8-3，长期，不在本计划展开） | P1–P7 完成后视情况 | 按“按键清单和交互”重写，不留 T3 名字标志配色；另案立项，参见 `METRE-BOARD-SPEC.md` 的处理方式 |

---

## 五、风险与回退

| 风险 | 后果 | 怎么防 |
|---|---|---|
| `effect` 依赖是否接受未决定 | P1 里“搬”的单元（`effect-acp`、`orchestrationV2.ts` 子集）全部卡住 | K8-1 开工前必须由执行者或用户先定下来；本文不代为决定 |
| 三个智能体 SDK 许可一直核不实 | P5 迟迟不能对齐官方 SDK 行为 | 按“未声明开源许可”先当黑盒处理：只调用用户机器已装的官方 CLI，不读其内部实现 |
| `orchestrationV2.ts` 整文件 4690 行超限，拆子集时漏拆依赖 | 搬进来的 schema 子集编译不过 | 每次只拆一个子集，配一个提交，跑类型检查 |
| T3-RUN.md（L108）合入后发现事件流和本文摘要不一致 | P1–P4 的判定逻辑要改 | 第六节列出待核对点；L108 合入后先补核对，再继续派发 P5 之后的步骤 |

---

## 六、待 L108 补验事项

T3-EVENTS.md / T3-MAP.md 中标“读代码得出”“没有真事件流样本”的结论，均需在 `T3-RUN.md`（L108，隔离环境实跑）合入后核对一遍，重点：

1. 信封判定逻辑（`ws.ts:909-1140`）在真实断线重连场景下的行为，是否与本文第三节描述一致。
2. `turn-item.updated` 各类型（尤其 `compaction`、`run_interrupt_request`/`run_interrupt_result`）payload 的真实字段，是否与 T3-EVENTS §三 3.5 的表一致。
3. [T3-MAP.md](T3-MAP.md) §3.5 的两组同名定义是**同一组事件的两种表示**，不是两路事件。K8-0 S2 已静态核对下列两个提交的 `packages/contracts/src/orchestrationV2.ts`；L108 仍需用隔离实录核对时间戳及嵌套字段的传输编码，不能把类型声明当成收到的帧。

   | 固定源码 | 领域定义及基础字段 | JSON 定义及基础字段 | 每组展开结果 | 线程流引用 |
   |---|---|---|---|---|
   | T3-MAP · `59651c17` | [2014–2175](https://github.com/pingdotgg/t3code/blob/59651c1761f6c63e9b6056839067066968e6a406/packages/contracts/src/orchestrationV2.ts#L2014-L2175) | [2967–3122](https://github.com/pingdotgg/t3code/blob/59651c1761f6c63e9b6056839067066968e6a406/packages/contracts/src/orchestrationV2.ts#L2967-L3122) | 25 个分支，48 个事件名 | [4238–4261](https://github.com/pingdotgg/t3code/blob/59651c1761f6c63e9b6056839067066968e6a406/packages/contracts/src/orchestrationV2.ts#L4238-L4261) |
   | T3-EVENTS · `1cb7c46e` | [2186–2352](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/packages/contracts/src/orchestrationV2.ts#L2186-L2352) | [3153–3313](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/packages/contracts/src/orchestrationV2.ts#L3153-L3313) | 26 个分支，49 个事件名 | [4458–4481](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/packages/contracts/src/orchestrationV2.ts#L4458-L4481) |

   - **按事件名比，不按行号或顺序比。** 展开每个分支的 `type`（含 `Schema.Literals`）后，同一提交内两组名称集合相等；`thread.metadata-updated` 在两条同步事件（`thread.pull-request-synced`、`thread.issue-synced`）之前，JSON 组则在它们之后。跨提交只多出 `run.output-submitted` 这一个事件名。
   - **时间字段和载荷引用不同。** `OrchestrationV2DomainEvent` 的 `occurredAt` 用 `Schema.DateTimeUtc`；`OrchestrationV2DomainEventJson` 复用基础字段，但把该字段改为 `Schema.DateTimeUtcFromString`。两个版本各有 45 个事件名的 `payload` 引用改用带 `Json` 后缀的定义；`thread.pull-request-link-updated`、`run.background-work-cancelled`、`plan.updated` 及新版新增的 `run.output-submitted` 沿用各自原引用。
   - **本次未实跑。** 两版 `OrchestrationV2ThreadStreamItem` 的已知 `kind: "event"` 分支均引用前者，`sequence` 与 `event` 并列。后续核对时先按实测版本选择契约，再比对编解码前后的表示；引用前者不能证明传输层没有转换。

---

## 七、本文没做的

- 没碰任何产品代码，只新增本文档。
- 没有把 `effect` 是否接受为依赖这件事定下来——这是 P1 的前置开工条件，由执行者或用户在 K8-1 开工前决定。
- 没有展开 K8-3（网页端重写）详细设计，留给 `METRE-BOARD-SPEC.md` 式的另案专篇处理。
- 没有对 `@pierre/diffs`/`@pierre/trees`/`effect` 等待核许可做出最终裁定，等 L106 的后续核实结果。
- 行号与版本只对文中写明的 t3code 提交（`59651c17`/`1cb7c46e`）有效，换提交需重数。

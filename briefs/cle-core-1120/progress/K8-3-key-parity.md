# K8-3 T2 · 键位对照核验表（PR-5 评审签收）

## 接力卡（最后更新：2026-12-08 UTC，Grok-Linux-k8c3 @ Linux，#880 刷新）

- 状态：刷新完成（只读核验，文档）；计数见 §4.3
- 分支和 PR：`cursor/k8-3-key-parity-a9d9`，PR #880
- 已完成：
  1. 按设计 §5.3 末尾「功能键位逐项对照」拆成具体按键，对照 T3 原版与 Metre 新前台是否真调后端
- 正在做：无
- 下一步：CI 绿后按 CONCURRENCY 4.3 合并（无界面改动）
- 没推送的东西：无
- 环境：只读克隆 `/tmp/cle-core`、`/tmp/t3code`；没起浏览器、没跑网关、没碰 18789
- 正在跑的长操作：无
- 踩过的坑：`K8-3-gap.md` 的基线是 cle-core `da1303b9`。其后主线已合入 `chat.history`、乐观回显、外部引擎派活。本表以当前主线为准，不沿用那份缺口表的结论。cle-core #392 的 `shortcut-contract.test.ts` 是「旧注入键盘 vs 新前台键盘」，不是本表。
- 待用户决定：无

## 0. 读法

设计出处：`K8-3-FRONTEND-DESIGN.md` §5.3 末尾清单——「线程列表、子任务嵌套、审批、提问、放手程度、引擎/模型/思考档位、差异审阅、排队/插话/停止全部有真后端按钮，无假按键」（并对照 `METRE-NEXT.md` K8-3 第 4 条）。

| 侧 | 仓库 | 提交 |
|---|---|---|
| T3 原版 | `pingdotgg/t3code` tag `v0.1.11` | `59651c1761f6c63e9b6056839067066968e6a406` |
| Metre 新版 | `Cle0726/cle-core` `main` | `9491e1b7e47c5140bb5e1421732a96d8d0025c2b`（#451） |

T3 路径相对 `t3code/`。Metre 路径相对 `cle-core/apps/metre-web/src/`，另注测试名。

判据（和 `K8-3-gap.md` 相同，本表重读了当前源码）：组件文件在，不等于被 `metre-app.ts` 的 `renderLive()` 挂上，也不等于 `main.ts` 的 `paint()` / `bindLiveShellActions()` 真的调了 RPC。只在测试里被 import 的桥，记 **未接**。

状态：

- **已接**：live 路径上的点击（或等价提交）会打到后端命令 / RPC。
- **部分**：同一控件有一条路通了，清单里点名的另一半没有。
- **未接**：没有 live 调用。按钮若已经画在 `renderLive()` 里、点了没有 RPC，笔记里写明「假按键」。

本表是读代码得出的，没有在浏览器里点过。

## 1. 计数

31 行：已接 17，部分 1，未接 13（其中 11 行有在途 PR，2 行暂无）。基线见 §4。

未接里的假按键（侧栏每一行的「置顶」「归档」，`metre-sidebar-panel.ts` 的 `renderRow`）在 main 上仍在，由在途 cle-core#574 接线。其余未接大多是组件或桥已经在仓库里，live 壳没引用。（此段为 2026-12-07 的写法；最新计数以本节首行和 §4 为准。）

## 2. 对照表

### 2.1 线程列表

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 点选会话 | `packages/client-runtime` 用 `subscribeShell` 喂侧栏（`state/shell-sync.test.ts` 钉住该方法）；点行进入线程 | `main.ts:954` `sessions.list`；`metre-app.ts:912-917` 侧栏 `@metre-sidebar-select` → `metre-session-jump`；`metre-app.ts:853-860` 选中后 `bridge.sync`（先 `chat.history` 再 `thread.events.replay`，`MetreThreadBridge.sync` `metre-app.ts:353-357`）。测试 `live-shell-e2e.test.ts`「场景6（W1）」 | 已接 | 只补当前选中会话，不是侧栏里每一条都预读 |
| 新建会话 | `commands.ts:474-478` `thread.create`；发送路径 `useComposerSend.ts:1444` `createThread` | 侧栏「新建」`metre-app.ts:918-919` → `main.ts:705-707` `setSelectedKey(null)`；第一条消息 `main.ts:669-687` 现造 `agent:metre:…` 再 `chat.send`（外部引擎见 §2.5） | 已接 | `Ctrl/⌘+N` 仍无工作区效果，见 `shortcut-contract.test.ts` 行 `new-session-mod-n`（`missing`）。按钮本身通 |
| 关键字筛选 | 侧栏搜索走 client-runtime `thread-search`（`T3-MAP.md` §4） | `metre-sidebar-panel.ts:299-305` 输入框，`keyword-filter.ts` `filterSessionTreeByKeyword`，面板已在 `renderLive()` | 已接 | 筛的是已经拉下来的 `sessions.list`，没有单独的搜索 RPC |
| 状态筛选（全部 / 在跑 / 等你 / 未读 / 出错） | 侧栏按 pinned / active / settled 分段（`Sidebar.tsx:499` 一带） | 纯函数 `session-tree-store.ts:7` `SessionFilter`、`:73` `filterSessionTree`。唯一编排者 `sidebar-controller.ts:4` 自写「不接线」，全仓非测试文件没有 import 它。`renderLive()` 的侧栏没传筛选 | 未接（在途 cle-core#574 N17，OPEN） | live 侧栏没有这五个筛选项 |
| 置顶 | `Sidebar.tsx:1888-1890` `pinThread` → `commands.ts:576-581` `thread.pin` | 每行都有「置顶」按钮 `metre-sidebar-panel.ts:395-401`，事件 `metre-sidebar-toggle-pin`。`renderLive()`（`metre-app.ts:912-921`）不听这个事件，也不传 `metaByKey`。`sidebar-management-bridge.ts:188` 会调 `sessions.patch { pinned }`，但只有它自己的测试 import | 未接（在途 cle-core#574 N17，OPEN） | **假按键**：点了界面不变、没有 RPC |
| 归档 | `Sidebar.tsx:2861` `archiveThread` → `commands.ts:558-561` `thread.archive` | 每行「归档」`metre-sidebar-panel.ts:403-409`，事件 `metre-sidebar-toggle-archive`，同样没人听。桥 `sidebar-management-bridge.ts:188` `sessions.patch`（归档参数 `archived`），测试 `sidebar-management-bridge.test.ts` 断言 `{ archived: true }`；live 未引用该桥 | 未接（在途 cle-core#574 N17，OPEN） | **假按键** |
| 重命名 | `commands.ts:702-715` `thread.metadata.update` 带 `title` | 桥 `sidebar-management-bridge.ts:13` `sessions.patch { label }`，仅测试引用。live 侧栏行上没有重命名键 | 未接（在途 cle-core#574 N17、#647 K7，OPEN） | 没放按钮，所以还不是假按键 |
| 删除 | `commands.ts:512` `thread.delete`；`Sidebar.tsx:2894` `deleteThread` | 桥 `sidebar-management-bridge.ts:281` `sessions.delete`，仅测试引用。live 没有删除键 | 未接（在途 cle-core#574 N17、#647 K7，OPEN） | 同上 |

### 2.2 子任务嵌套

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 侧栏父子树，点开子会话 | `ThreadRelationshipsControl.tsx` 与侧栏行展示子线程；数据在 client-runtime `state/threadSubagents.ts`（`T3-MAP.md` §4） | `metre-app.ts:882` `buildSessionTree`（`session-tree-store.ts:42`，按 `parentSessionKey` / key 形状嵌套）。点子会话就是 §2.1 的点选 | 已接 | 只保证树和跳转。没有「子任务右栏」那种独立面板 |
| 时间线里的子任务条目 | `ThreadRelationshipsControl.tsx:538` 读 `childThreadId`；时间线有子任务行 | `thread-store.ts` / `metre-turn-item.ts` 没有 subagent / 子会话条目分支 | 已接 | cle-core#461 已合（6742e0bb）：`turn-item-formatters.ts` 读 `childThreadId`，`metre-turn-item.ts` 画「打开子会话」 |
| 停止子任务 | `ThreadRelationshipsControl.tsx:738-747` `interruptTurn`，带 `subagentId` → `commands.ts:885-897` `subagent.stop` | 前台没有「停止子任务」按钮，也没有 `subagent.stop` 调用 | 未接（在途 cle-core#627 K2，OPEN） | 停止键只停当前选中会话的这一轮（§2.8） |

### 2.3 审批

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 允许一次 | `ChildThreadApprovals.tsx:57-64` `respond` → `commands.ts:980-989` `runtime-request.respond` | `metre-approval-modal.ts:323`「允许一次」→ `runAction(..., "resolve")` `:434-438` `{ decision: "approve" }` → `approval-controller.ts:60` `thread.pending.resolve`。弹窗在 `renderLive()` `metre-app.ts:1035-1041`，控制器由 `main.ts:888` 用 live RPC 构造，`main.ts:980-1002` 刷新。测试 `approval-controller.test.ts`、`metre-approval-modal.test.ts` | 已接 | 外部引擎上，同一条 resolve 若能在 `agents.bridge.listSessions` 里对上打开的会话，会改走 `agents.bridge.respondApproval`（`external-engine-dispatch.ts:57-64`）。测试 `external-engine-dispatch.test.ts` |
| 排队里的允许 / 拒绝 | 同一套 `runtime-request.respond`，排队在 composer 待办里 | `metre-approval-modal.ts:403-417` 每条排队「拒绝」「允许」，走同一个 `runAction` | 已接 | |
| 拒绝（可写理由） | `respondToThreadApproval` 带可选 `feedback`（`commands.ts:988`） | 主卡「拒绝」`metre-approval-modal.ts:315`，理由框 `:275`；`approval-controller.ts:72-83` `thread.pending.cancel` 带 `reason`。测试 `metre-approval-modal.test.ts` 断言 cancel | 已接 | |
| 始终允许 | 审批决定走 `runtime-request.respond` 的 decision；放手档位是另一条 `thread.runtime-mode.set`（§2.5） | 弹窗没有「始终允许」。`thread-rpc-client.ts:367` 有 `exec.approvals.set`，这条按钮没接上。resolve 永远是 `{ decision: "approve" }` | 已接 | 弹窗有「始终允许」`metre-approval-modal.ts:376`，`ApprovalController.resolveAlways` 写允许清单（`approval-controller.ts:81-104`），`main.ts` 把 `safety.execApprovalsGateway` 交给控制器 |
| 子会话上浮 | `ChildThreadApprovals.tsx:18` `respondToApproval`，`:89` 无待办则不画 | `approval-controller.ts:40-46` `thread.pending.list` `includeDescendants: true`，后代进同一队列；卡片标「子会话」`metre-approval-modal.ts:341-342`。`main.ts:1030-1032` 相关事件会刷新 | 已接 | 只查**当前选中**会话的后代，不是侧栏里每个父会话 |

### 2.4 提问

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 选项 / 自填提交 | `usePendingThreadRequests.ts:300` `respondToUserInput`，`:473` 提交 `answers` → `commands.ts:993-1004` `runtime-request.respond` | `user_question` 画 `metre-ask-card`（`metre-approval-modal.ts:346-351`）。提交 `runQuestionAnswer` `:364` `thread.pending.resolve` `{ answer }`。测试 `metre-approval-modal.test.ts`「renders metre-ask-card」 | 已接 | 多选若后端用选项数组，前台这条 resolve 只送一个 `answer` 字符串 |
| 跳过 | `usePendingThreadRequests.ts:303` `dismissUserInput`，`:505` → `commands.ts:1008-1015` `thread.user-input.dismiss` | `metre-ask-card.ts:154`「跳过」→ `runQuestionSkip` `metre-approval-modal.ts:375-381` `thread.pending.cancel`（不带 reason）。测试 `metre-approval-modal.test.ts`「cancels (skip)」 | 已接 | |

### 2.5 放手程度

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 内置三档（自动 / 问我 / 不跑命令） | `commands.ts:729-736` `thread.runtime-mode.set`；composer 用 `runtimeModeConfig.ts` 画可选项 | `perm-policy.ts:129` `setApprovalLevel` → `exec.approvals.get/set`（`withBaseHashRetry` `:69`）。芯片 `metre-perm-chips.ts:219-225` `pickLevel`。`renderLive()` 不挂 `<metre-perm-chips>`。场景模式挂了但 `.gateway=${null}`（`metre-app-scenario.ts:117-120`），`pickLevel` 见 gateway 为空直接 return。`main.ts` 的 `paint()` 不设 `model.safety`，`metre-app.ts:1304-1312` 因此不建 `SafetyAndA11yController` | 已接 | `metre-app.ts:1093` 在 `model.safety` 存在时挂 `<metre-perm-chips>`，`main.ts` 已传入 `safety`；仅内置引擎可用 |
| 外部四档 | `runtimeModeConfig.ts` 按 `supportedRuntimeModes` 裁剪；`useSideChat.ts:45` `setRuntimeMode` | 芯片在传入 `runtimePolicy` 时追加 runtime-mode（`metre-perm-chips.test.ts`）。live 没挂芯片，也没把策略交给它 | 未接（在途 cle-core#572 N18，OPEN） | 外部引擎下芯片仍整体 disabled，live 不传 `runtimePolicy` |
| 允许清单增删 | 运行模式本身由 `thread.runtime-mode.set` 管；清单不是 T3 这条命令 | `allowlist-store.ts:142` `addAllowlistEntry` 走 `withBaseHashRetry` / `exec.approvals.set`。调用方是 `metre-perm-chips.ts:241`，而芯片没挂上 live | 已接 | 芯片已挂，`addAllowlistEntry` 经 `allowlist-store.ts` 写 `exec.approvals.set`；仅内置引擎 |

### 2.6 引擎 / 模型 / 思考档位

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 切换引擎 | 换提供方走 provider 切换；下一条 `message.dispatch` 带当时的 `modelSelection`（`commands.ts:842`） | 菜单在 `renderLive()` `metre-app.ts:939-948`。选项来自 `agents.bridge.catalog`（`provider-availability-client.ts:450`，`live-shell-facade.ts:116`）。选中写入 `main.ts:902-904`。发送时 `external-engine-dispatch.ts:35-48`：选了 claude / codex / antigravity 就 `agents.bridge.start` + `sendTurn`，不再 `chat.send`。`main.ts:856-864` 把这个包装器交给 `bindLiveShellActions`（`:1057-1058`）。测试 `external-engine-dispatch.test.ts` | 已接 | 内置引擎仍走 `chat.send`（`main.ts:682-687`） |
| 切换模型 | `useApplyThreadModelPick.ts:20-36` `setModelSelection` → `commands.ts:717-723` `thread.model-selection.set` | 菜单能选模型 `metre-engine-menu.ts:197-206`。外部引擎在 `capabilities.supportsModelSelection` 时把 catalog 的 id 填进菜单（`main.ts:275-278`），`sendTurn` 带 `model`（`external-engine-dispatch.ts:44-48`）。内置引擎 `models` 写死 `[]`（`main.ts:267`），`chat.send` 参数里没有 model | 部分 | 外部引擎有模型概念时，选择进 `sendTurn`。内置引擎没有模型列表，选了也不进 `chat.send` |
| 思考档位（Andante） | `ComposerModelEffort.tsx` 改 reasoning，经 `thread.model-selection.set` 落到模型选择 | `<metre-tempo-chip>` 挂在 `metre-app.ts:950`，没有 `.tier` 入参。确认时只派 `metre-tempo-change`（`metre-tempo-chip.ts:210-212`）。`metre-app.ts` / `main.ts` 都不听这个事件，`chat.send` / `sendTurn` 也不带档位 | 未接（在途 cle-core#569 N19，OPEN；#428 仍 OPEN） | 芯片能展开，档位留在组件内部 |

### 2.7 差异审阅

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 文件树 + 差异正文 | `DiffPanel.tsx:272` `reviewEnvironment.diffFileContents`；另有 turn / full diff 与 git status（同文件 `:273` 一带） | 顶栏能切到 diff 面板，`metre-app.ts:1145-1146` 挂 `<metre-diff-panel .diffText>`。`paint()`（`main.ts:918-948`）从不写 `diffText`，于是永远是空串。`diff-workbench-bridge.ts` 会聚 `agent_patch` 或调 `pinkie.engines.diff`，只有测试 import | 未接（在途 cle-core#648 K6，draft） | 面板在，数据不在。树和正文组件吃到空 diff 就没有文件 |
| 回滚检查点 | `useTimelineRewind.ts:89` `revertCheckpoint`，`chatViewSend.ts:221` 调用 → `commands.ts:1019-1028` `checkpoint.rollback` | 差异面板和 turn item 都没有回滚按钮，也没有对应 RPC | 未接（在途 cle-core#458 L3，OPEN） | |

### 2.8 排队 / 插话 / 停止

| 控件 | T3 原版 | Metre 新版 | 状态 | 笔记 |
|---|---|---|---|---|
| 发送 | `useComposerSend.ts:412` `dispatchMode`，`commands.ts:821-848` `message.dispatch`（`start_immediately` / `queue_after_active`） | 发送钮 `metre-composer-bar.ts:379-385` → `metre-app.ts:1197-1206` `metre-send-message` → `main.ts:658-687`。内置 `chat.send`；外部见 §2.6。发送前 `main.ts:1091-1092` 乐观回显。测试 `live-shell-e2e.test.ts` 场景6、`shortcut-contract.test.ts` 行 `send-enter` | 已接 | 内置 `chat.send` 失败仍被 `main.ts:689-691` 吞掉，不进 `runtimeError`。外部失败会经 `describeDispatchError` 写上 `runtimeError`（`main.ts:860-863`） |
| 发送键偏好 | 设置里 Queue / Steer，修饰键发送与默认相反（`SettingsPanels.tsx` follow-up 段） | 设置面板能把 `sendKey` 存进 localStorage（`main.ts:892-894`，`settings-store.ts`）。`metre-composer-bar.ts` 没有 `sendKey` 属性；`renderLive()` 也不传。单按 Enter 一律提交。测试 `shortcut-contract.test.ts` 行 `send-key-preference-modifier`（`missing`） | 未接（在途 cle-core#569 N19，OPEN） | 偏好存了，发送不读 |
| 运行中排队 | `commands.ts:854-857` `dispatchMode: queue_after_active`；`commands.ts:1131` `queue.resume` | `composer-queue-store.ts` 与 `ComposerController` 只被测试引用（控制器文件头写明收拢队列，没有进 `main.ts`）。`renderLive()` 不传 `queuedCount`。运行中再发送仍直接 `chat.send` / `sendTurn` | 未接 | 输入框有「排队 N 条」徽章（`metre-composer-bar.ts:358-359`），live 没人给数字 |
| 插话 | `commands.ts:878` `deliveryIntent` 可为 `steer`；`commands.ts:1143-1151` `queued-message.promote-to-steer` | 没有「现在插话」按钮，也没有 steer RPC | 未接 | 后端 `queued-message.promote-to-steer` 已随 cle-core#460 合入（5540e8c0）；前台没有「现在插话」按钮，也没有调用 |
| 停止 | `threadCommands.ts:110` `interruptTurn` → `commands.ts:885` `interruptThreadTurn` / `run.interrupt` | 停止钮 `metre-composer-bar.ts:499-503` → `metre-app.ts:1209-1215` `metre-abort-turn` → `main.ts:694-700` `chat.abort`。若该会话在桥上是 `open`，`external-engine-dispatch.ts:51-55` 改走 `agents.bridge.stop`，不再 `chat.abort`。`streaming` 来自 `main.ts:932` `isSelectedSessionStreaming`。测试 `external-engine-dispatch.test.ts` | 已接 | 键盘 Esc 停轮仍是纯函数：`composerEscAction` 只被孤儿 `composer-controller` 用。`shortcut-contract.test.ts` 行 `esc-stop-running-turn` 为 `logic-only`。按钮这条是通的 |

## 3. 和 PR-5 清单的对应

§5.3 那句「全部有真后端按钮，无假按键」在本提交上**不能签过**。通的是：点选 / 新建、关键字筛选、侧栏嵌套跳转、允许一次 / 拒绝 / 排队批拒、子会话上浮、提问提交与跳过、切换引擎（外部走桥）、发送、停止按钮。

签不过的是：置顶和归档两颗假按键；状态筛选、重命名、删除、时间线子任务、停止子任务、始终允许、放手三档 / 四档 / 允许清单、思考档位、差异正文、回滚、发送键偏好、排队、插话。模型选择只对带模型目录的外部引擎进 `sendTurn`。

`cle-core` `shortcut-contract.test.ts`（#392）继续负责键盘对照，不在本表改状态。本表写的时候，那份测试仍把 `Ctrl/⌘+N`、`Ctrl/⌘+F`、发送键偏好记为 missing，把 Esc 停轮 / 双 Esc 清空记为 logic-only。

## 4. 刷新（#880 键位表刷新，2026-12-08，Grok-Linux-k8c3）

基线：cle-core `origin/main` c316c72e；super-pinkie `origin/main` 413d63e。§2 的状态列按该 cle-core main 重读（grep 源码 + `gh pr view`），笔记列里的行号仍是 9491e1b7 时的，不另改。没有在浏览器里点过。

### 4.1 已合

| PR | 合入 | 对应行 | 状态变化 |
|---|---|---|---|
| cle-core#461 L1 | 6742e0bb | 2.2 时间线里的子任务条目 | 未接 → 已接 |
| cle-core#460 L4 | 5540e8c0 | 2.8 插话 | 仍未接：只合了后端 `queued-message.promote-to-steer`，前台没有按钮和调用 |
| cle-core#475 | 35afbbb9 | 2.6 切换模型 | 仍为部分：只是 `projectBuiltInModels` 纯函数，非测试代码无人 import |
| cle-core#469 | 3921b1bb | 2.6 切换模型 | 仍为部分：`ChatSendParams.model` 后端已有，前台不传 |

另有三行变已接，不是上面四个 PR 的功劳，而是 main 上已有接线：始终允许（`resolveAlways`）、内置三档、允许清单增删（`<metre-perm-chips>` 在 `model.safety` 存在时挂上，`main.ts` 已传 `safety`）。外部引擎下芯片仍整体禁用。

### 4.2 在途（全部 OPEN，截至 10:35 UTC）

| PR | 状态 | 对应行 |
|---|---|---|
| cle-core#572 N18 | OPEN，CI 通过 | 2.5 外部四档 |
| cle-core#574 N17 | OPEN，CI 通过 | 2.1 置顶、归档、重命名、删除、状态筛选 |
| cle-core#569 N19 | OPEN，无 CI 记录 | 2.6 思考档位；2.8 发送键偏好 |
| cle-core#627 K2 | OPEN，CI 通过 | 2.2 停止子任务 |
| cle-core#647 K7 | OPEN，draft | 2.1 重命名、删除（与 #574 重叠） |
| cle-core#648 K6 | OPEN，draft，CI 有取消 | 2.7 文件树 + 差异正文 |
| cle-core#458 L3 | OPEN，CI 通过 | 2.7 回滚检查点 |
| cle-core#428 | OPEN | 思考档位前台依赖，见 #475 描述 |

暂无在途 PR：运行中排队、插话前台。合一个改一行。

### 4.3 新计数

31 行：已接 17，部分 1，未接 13。上一版（§1 旧值）是已接 13，部分 1，未接 17。

PR-5 的「无假按键」仍签不过：置顶、归档两颗假按键在 main 上仍在，等 #574。


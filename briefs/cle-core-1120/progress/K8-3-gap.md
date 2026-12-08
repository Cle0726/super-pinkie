# K8-3 缺口重核（N8，对 cle-core `main`=`5540e8c0` / open PR，2026-12-08）

> 本节叠在下方 2026-12 初盘点（基线 `da1303b9`）之上，只标「谁做了」，不改原表。条目号见下方「§3 拆单」。
> 判据：PR 号来自 `gh pr list -R Cle0726/cle-core`；「接线」以 main 的 `main.ts` / `components/metre-app.ts` grep 为准（读代码，未实测）。
> **「已合」= 代码已进 main；若注明「未接线」，指组件/桥已合但 main 的 live 路径尚未引用，接线 PR 在途。**

## 没人做（最上面）

| 单 | 内容 | 依据 |
|---|---|---|
| W12 余项 | 通知中心 / onboarding 卡仍无引用；孤儿控制器（composer/message/pane/runtime/shell/sidebar）与 `app-view-model.ts` 仍在，守卫测试无 | 仅 #438 在途（通知/onboarding/孤儿清理），#446 已关；无其他 PR 覆盖旁问卡、会话详情/版本切换（`metre-session-meta`、`metre-version-switcher` 未挂） |
| W5b | 附件 / 引用回复 / 斜杠命令接线 | 仅 #428 在途覆盖发送键/队列/档位/中文报错；附件、引用、斜杠无 PR |
| W7 余项 | 页内搜索 UI 挂载（`in-page-search`）；筛选 | #420 在途只做 Ctrl/Cmd+F 找页内栏，#440 在途做置顶/归档/重命名/删除+状态筛选；未读/出错筛选无 PR（未核） |
| W9 余项 | 首页月回顾顶栏/遥测条已在 #442 在途；无遗留 | — |
| W2 子项 | 子会话条目的“停止”之外的回报跳转 | #461/#466 在途；其余无 |
| B 单 · 总谱 | 无遗留（B1–B5 均已合） | #399 #421 #425 #429 #430 |
| S1 | 新版 Metre 开关与导航：SP 侧在途 #858；CC 侧 K3 已合 | #858 OPEN |
| T1 浏览器 E2E 的“外部引擎假适配器派活 / 双窗口”分项 | #878 已合的是 harness 与回环 WS 契约；双窗口/假适配器场景是否覆盖**未核** | #878 |

> 注：严格“完全无 PR”的只有 **W5b（附件/引用/斜杠）、W12 的旁问卡与会话详情/版本切换挂载、W7 的未读/出错筛选与页内搜索 UI**。其余都有已合或在途 PR。

## 逐单状态

| 单 | 状态 | PR / 说明 |
|---|---|---|
| K1 用户消息进事件流 | 已合 #416 | |
| K2 总谱写方法 pause/stopAll/resume | 已合 #403 | |
| K3 新版开关后端偏好 | 已合 #434 | fail-closed `metreWebEnabled` |
| W0 拆 metre-app.ts | 已合 #424 | main 现 1357 行 |
| W1 历史 + 用户消息回显 | 已合 #394 | 场景夹具保留 user_message 另见在途 #464 |
| W2 时间线补全 | 已合 #449 | #398 已关，代码随 #449 合集进 main；子任务进时间线在途 #461，停止子任务 #466（叠 #461） |
| W3 重连补齐 + background.list | 已合 #449 | #400 已关，`reconnect-catchup.ts` 随 #449 进 main |
| W4 外部引擎派活 | 已合 #423、#453 | `main.ts` 已引用 `external-engine-dispatch`；模型目录辅助在途 #475，一轮模型覆盖后端在途 #469 |
| W5a 发送键/队列/档位/中文报错 | 在途 #428 | main 上 `sendKey`/`metre-tempo-change` 无接线 |
| W5b 附件/引用/斜杠 | 没人做 | 见上 |
| W5c 档位 | 在途 #428 | |
| W6 放手程度/允许清单/始终允许 | 在途 #422 | main 的 `main.ts` 已有 `exec.approvals`，perm-chips 仅场景模式挂载，以 #422 为准 |
| W7 侧栏管理 | 桥已合 #426（未接线）；接线在途 #440 | 页内搜索 #420 在途 |
| W8 差异与工作台 | 桥已合 #390（未接线）；接线在途 #443 | |
| W9a 回顾与遥测 | 加载器已合 #415（未接线）；接线在途 #442 | |
| W9b 全部会话看板 | 在途 #419；接线 #448 | |
| W10 并排答 | 控制器已合 #396（未接线）；接线在途 #445 | |
| W11 切回经典版 | 在途 #391 | |
| W12 记忆编辑器 | 桥已合 #431（未接线）；接线在途 #447 | |
| W12 通知/onboarding/孤儿清理 | 在途 #438 | #446 已关 |
| B1 总谱数据 | 已合 #399、#421 | |
| B2 声部/节目单/等你 | 已合 #425 | |
| B3 小节/改谱/调音/记忆/排练 | 已合 #429 | |
| B4+B5 总谱按键 + 契约测试 | 已合 #430 | 接到 live 快照在途 #471 |
| 总谱摘要区渲染 | 已合 #452（#474 为重复在途） | |
| S1 SP 开关与导航 | 在途 #858（SP） | 另见 SP #861/#862 已合 |
| T1 真浏览器 E2E | 已合 #878（SP，harness 部分） | 见上“未核” |
| T2 键位对照核验表 | 已合 #392（CC）、#880/#881（SP） | |
| 外观 1:1 | 已合 #449；#374/#377–#387 等单 PR 已关（并入 #449） | 不在本单范围 |

---

# K8-3 新前台功能缺口盘点（只看功能，不看外观）

- 基线：`cle-core` `gh/main` = `da1303b9`（#375）；设计出处 `K8-3-FRONTEND-DESIGN.md`（下称「设计」）、`METRE-NEXT.md` §四、`ACCEPTANCE.md` K8 节、`METRE-BOARD-SPEC.md`、`T3-EVENTS.md` §七·补。
- 范围：`apps/metre-web`。外观 1:1 重做（cle-core #374–#384）不在本单。
- 方法：只读源码，没有起浏览器、没有跑真网关。判据是「接线」：组件文件存在 ≠ 被 `metre-app.ts` 的 `renderLive()` 挂载 ≠ `main.ts` 的 `paint()` 给了数据 / 听了事件。**读代码得出，未实测。**
- 下面的行号都是 `gh/main` 的 `apps/metre-web/src/` 下。

## 0. 先说结论

1. **已真接线的主干**：网关握手 + 重连（`main.ts:802` 的 `GatewayClient`）、`sessions.list` 侧栏会话树（`main.ts:924`）、`thread.events.replay` 补发 + 序号断层自愈 + 重连补齐（`metre-app.ts:1087-1160` + `thread-stream-client.ts`）、`chat.send` / `chat.abort`（`main.ts:664/681`）、审批弹窗（含子会话上浮）+ `ask_user` 卡（`approval-controller.ts:40-79`）、Metre 锁屏（`pinkie.guard.*`）、总谱「声部列表」（`metre.board.*` 三个只读 RPC）、导出脱敏下载、命令面板、快捷键一览、设置面板、顶栏日夜 / 锁定。
2. **能用来聊天的最小闭环有洞**：用户自己发的话不会出现在时间线里（内核不发 `user_message`、前台也不回显）；打开旧会话看不到历史（没调 `chat.history`，只靠内核内存里 128 条窗口的事件流）；助手的流式输出每个增量一行、没合并。这三条不补，新前台没法替代旧 Metre 日常用。
3. **大头是「组件做了、没挂上」**：`components/` 下约 40 个自定义元素里，`renderLive()` 只挂了 20 个左右；`controllers/` 里 `composer / message / pane / runtime / shell / sidebar` 六个控制器**没有任何非测试文件引用**（孤儿），`state/app-view-model.ts` 只被测试引用。附件、引用回复、斜杠菜单、排队、权限芯片、放手程度、并排答、用量弹层、记忆编辑、会话详情、版本切换、置顶 / 归档、通知中心、onboarding、页内搜索、模型选择器等都在这一类。
4. **引擎菜单是假的**：能选「外部引擎」，但选了不影响发送——`handleSendMessage` 永远走 `chat.send`（`main.ts:664`），全前台没有任何地方调 `agents.bridge.start / sendTurn / stop / respondApproval`（`bridge-client.ts` 只有 `runtime-controller.ts` 引用，而它是孤儿）。N1（派活给 Claude Code / Codex / Antigravity）在新前台**走不通**。
5. **总谱只做了「声部」一块**：`METRE-BOARD-SPEC.md` 的五问里，只有「谁在做」有（声部列表），「做到哪（节目单）/ 等你 / 小节 / 改谱 / 调音 / 记忆 / 排练」和头部三个按键（暂停 / 全体收住 / 接着奏）都没有。内核只有 `metre.board.snapshot/pendingCount/externalVoices` 三个只读方法，没有暂停 / 收住 / 恢复的写方法。
6. **K8-5 切换整条没做**：没有 `/metre/` 的进入入口（旧 UI / 碧琪设置里没有「新版 Metre」开关，`super-pinkie` 里没有任何指向 `/metre/` 的导航），`pinkie.metreWeb.set` 只出现在锁屏拒绝名单里、内核没有实现；`metre-settings-panel` 里放了一个「启用新版界面」开关，但它只写本页 localStorage，没有任何效果；「回退旧版界面」只改本地设置值，不跳转。
7. 内核侧 G1/G2 已基本补齐（`thread-events-gateway-bridge.ts`、`agents.bridge.*` 八个 RPC、`session_replaced` 桥），所以大部分缺口在前台，不用先等内核。内核仍缺的见 §3 的 K 单。

## 1. 逐条对照表

状态：**A** = 已实现且接线；**B** = 只有组件 / 状态库，没接进 `renderLive()` / `main.ts`；**C** = 没做；**A-** = 接了但有明确缺口（写在证据里）。

### 1.1 设计 §2 / §4：骨架、传输、事件流（K8-3 PR-1/PR-2）

| 设计条目 | 现状 | 证据 | 建议拆单 |
|---|---|---|---|
| §2.1 `gateway-client`：握手、req/res、心跳、重连 | A | `main.ts:802` `new GatewayClient`；`gateway-client.ts`；`main.ts:979` `gateway.onState` 连上后重读 sessions / 锁 / 审批 | — |
| §2.1 `thread-stream-client`：先挂缓冲再 replay、去重、`seq>last+1` 补洞、未知 kind 跳过 | A | `thread-stream-client.ts`（`ingestLive` / `sync` / `flushBuffered`）；`metre-app.ts:1087-1160` 选会话时 `sync`、重连时 `handleConnectionRestored` | — |
| §2.3B 断线重连后对「主栏+副栏+侧栏关注项」并发 replay + `thread.pending.list` + `thread.background.list` | A- | 只对**当前选中**会话做 replay（`metre-app.ts:1131-1160`）和 pending（`main.ts:979` → `refreshApprovals`）；**`thread.background.list` 全前台没人调**（grep 无结果）；侧栏其他会话不预读 | W3 |
| §2.1 `thread-store`：`Envelope[] -> Timeline / Lifecycle / Pending / Background / Lineage` | A- | `state/thread-store.ts` 只有 `projectTurnItems`（会话换记录 / 唤醒 / 通用事件三类）；没有 Lifecycle、Background、Lineage 投影，8 态运行状态没用上（只靠 `sessions.list` 的 `hasActiveRun` 判断在跑，`main.ts:308`） | W2 |
| §2.1 `session-tree-store`：父子嵌套、筛选（全部/在跑/等你/未读/出错）、未读计数 | A- | 嵌套 A：`metre-app.ts:1170` `buildSessionTree`；筛选 / 未读 / 徽标有组件（`sidebar/keyword-filter.ts`、`badges.ts`）但 `metre-sidebar-panel` 在 `renderLive()` 里没传筛选与元数据（`metre-app.ts:1201-1215` 只传 `roots` / `selectedKey`） | W7 |
| §2.1 `prefs-store`：sendKey、日夜、减动效、高对比、停靠宽度 | A- | 日夜 / 高对比 / 减动效 A（`main.ts:449`、`handleSettingsChange`）；**`sendKey` 存了但发送不读**（`metre-composer-bar` 在 `metre-app.ts:1217` 没传 sendKey）；停靠宽度没存 | W5 |
| §2.2 `/metre/` 静态托管 + CSP + bootstrap 配置 | A | 内核 `src/gateway/metre-web.ts`、`control-ui-routing.ts`；`main.ts:130 readBootstrap` | — |
| T3-EVENTS §七·补 `thread.event` 词典：assistant / thinking / tool / command_output / patch / error / lifecycle | A- | 渲染分支：`agent_thinking`、`tool_call`、`command_output.delta`、消息类（`metre-turn-item.ts:271-310`）。**`agent_patch`、`agent_error`、`agent_lifecycle`、`plan.updated`、`approval_request`、`turn_failed` 只有一个中文标签，内容当 JSON `<pre>` 打出来**（`metre-turn-item.ts:25-44` + `:300-309`） | W2 |
| 助手流式输出合并 | C | `projectTurnItems`（`thread-store.ts`）一条事件一行，没有按 run 合并增量；内核 `thread-events-chat-bridge.ts` 对 `delta` 逐条发 | W2 |
| 用户消息显示 | C | 内核 `src/gateway` 里没有 `user_message` 发送处；前台只在标签表里有 `user_message`（`metre-turn-item.ts:30`），`handleComposerSubmit`（`metre-app.ts:1488`）不做本地回显 | W1（先做前台回显 + 历史），K1（内核补事件） |
| 打开旧会话的历史记录 | C | 前台没调 `chat.history`（RPC 名清单里无）；`thread.events.replay` 只有内核内存窗口（默认 128 条 / 1 MiB，重启清空） | W1 |
| `session_replaced` 三种原因的横幅 | A | `thread-store.ts:30-90` 文案 + `metre-turn-item.ts:231` 渲染；内核 `thread-events-session-replacement.ts` 已接 | — |
| `continuation_wake` 提示 | A | `metre-turn-item.ts:233` | — |
| 粘底 / 上滚锚点 /「回到底部」 | A | `metre-timeline.ts:123`；`scroll-anchor.ts` | — |
| 子任务嵌套进时间线（子会话开始 / 回报条目、`subagent.updated`） | C | `metre-turn-item.ts` 无子会话条目；子会话只在侧栏树里出现 | W2 |
| 附件 / 引用回复 / 斜杠菜单 | B | 组件在 `metre-composer-bar.ts:94-100` 有属性，但 `renderLive()` 没传 attachments / quotedReply / slashCommands（`metre-app.ts:1217-1240`）→ 永不出现；`composer-controller.ts` 是孤儿 | W5 |

### 1.2 设计 §3.2：审批 / 权限 / 锁（K8-3 PR-3）

| 设计条目 | 现状 | 证据 | 建议拆单 |
|---|---|---|---|
| 审批弹窗：整像素居中、队列、允许 / 拒绝、子会话上浮标识 | A | `metre-app.ts:1325` 挂 `metre-approval-modal`；`approval-controller.ts:40-79` 调 `thread.pending.list(includeDescendants)` / `resolve` / `cancel`；`main.ts:997-1003` 事件触发刷新 | — |
| 「允许一次 / 始终允许 / 拒绝理由」三决 | A- | 控制器只走 `thread.pending.resolve/cancel`；「始终允许」要写允许清单（`exec.approvals.set`，`thread-rpc-client.ts:335` 有方法）但弹窗里没接 | W6 |
| 外部引擎审批走 `agents.bridge.respondApproval` | C | 全前台无调用（`bridge-client.ts:239` 只被孤儿 `runtime-controller` 引用）；当前靠 `thread.pending.resolve`，内核是否对外部引擎同样有效**未验证** | W4 |
| `ask_user` 卡（选项 / 多选 / 自填 / 跳过） | A | `metre-approval-modal.ts:256` 对 `user_question` 渲染 `metre-ask-card` | — |
| Metre 锁屏门禁 | A | `metre-app.ts:1333`；`main.ts` `lockController`、`refreshLockStatus`；顶栏锁定 → `pinkie.guard.metreLock`（`main.ts:700` `handleLock`） | — |
| 放手程度（内置三档 / 外部四档）+ 允许清单 | B | `metre-perm-chips.ts`、`allowlist-store.ts`、`perm-policy.ts` 齐全；只在 **场景模式**挂载（`metre-app.ts:1669`），live 路径无；`safety` 端口 `main.ts` 从未设置（`SafetyAndA11yController` 永不实例化，`metre-app.ts:1588-1606`） | W6 |
| 浮层定位 / 托盘避让（`floating-anchor`） | B | 组件在，随 perm-chips 一起没挂 | W6 |

### 1.3 设计 §3.3 / §3.4：分栏、控制条、快捷键（K8-3 PR-3/PR-4）

| 设计条目 | 现状 | 证据 | 建议拆单 |
|---|---|---|---|
| 主栏 / 副栏停靠（≥920px）与窄屏浮层 | A | `metre-live-layout.ts`；`metre-app.ts:1181` `splitMode`；`resolveSplitModeFromMedia` | — |
| 副栏：总谱 / 差异 / 工作台切换 | A- | 顶栏切换 A（`metre-app.ts:1481` `handleTopbarPaneSelect`）；内容见下三行 | — |
| 差异审阅（文件树 + 差异正文） | B | `metre-diff-panel` 已挂但 `diffText` 从不赋值（`main.ts:895-` `paint()` 无此字段；`metre-app.ts:1435` 取 `?? ""`）→ 永远空；设计 §2.3D G5 要求先接 `pinkie.engines.diff` 或工作区 git diff，**没接** | W8 |
| 工作台（文件 / 终端） | B | `metre-app.ts:1437` 硬写 `.tabs=${[]}`；`terminal.data/exit`、`pinkie.fs.*` 没人调 | W8 |
| 总谱（声部列表） | A | `metre-app.ts:1439` 挂 `metre-ensemble-board`；`live-shell-facade.ts` → `metre-board-client.ts:461-501` 三个 RPC；选声部 / 开等你会跳会话 | — |
| 总谱其余区块 + 头部三按键 | C | 见 §2 | B1–B4 |
| 「全部会话」全模式看板（从总谱解耦） | C | `all-sessions-store.ts` 孤儿；无 `metre-ensemble-view`；`sessions.usage` 行内展开无人调（`usage-popover` 只在场景模式，`metre-app.ts:1822`） | W9 |
| 并排答 | B | `metre-compare.ts` + `compare-state.ts` 只在场景模式挂（`metre-app.ts:1835`）；没有发送两路 `chat.send` 的接线 | W10 |
| 底栏：`Andante ⌄` 速度芯片 + 思考档位 popover | B | `<metre-tempo-chip slot="tempo">` 已挂（`metre-app.ts:1239`）但无 model，也**没人听 `metre-tempo-change`**（grep 仅 `metre-tempo-chip.ts` 内部），档位不进 `chat.send` | W5 |
| 引擎菜单 / 模型选择 | A- | 菜单 A；内容只有「内置引擎 + 外部引擎 N」，`models: []`（`main.ts:256-283`）；选择不影响发送；`model-selector` 组件没挂 | W4 |
| 紧凑 30px 排队条 / 插话 / 运行中发送入队 | B | `composer-queue-store.ts` 只被孤儿控制器引用；运行中发送仍直接 `chat.send` | W5 |
| 发送 / 停止 / 双 Esc 清空 | A- | 发送 / 停止 A（`main.ts:664/681`、`streaming` 判断 `main.ts:308`）；`chat.send` 失败**静默吞掉**（`main.ts:670` `.catch(() => {})`），用户看不到错误；双 Esc 清空未确认 | W5 |
| `ShortcutRouter` 8 层 + `FocusManager` | A- | 路由与 Esc 栈 A（`metre-app.ts:1016-1043`）；快捷键一览 A；`Ctrl+N` 新会话、`1..9`、`Ctrl+Tab` 在 `resolveWorkspaceShortcut`，行为未实测 | — |
| 命令面板 | A | `metre-app.ts:1267`；候选只有会话 + 3 个动作 | — |
| 页内搜索 | B | `in-page-search.ts` 逻辑在，没有 UI 挂载 | W7 |
| 设置面板（发送键 / 高对比 / 减动效） | A- | 面板挂了、改了会存（`main.ts:863 handleSettingsChange`）；`sendKey` 没人读（见上）；**入口只有命令面板**，`metre-open-settings` 事件没人发 | W5 |
| 导出（脱敏 JSON / Markdown） | A | `metre-app.ts:1310` + `main.ts:365 triggerRedactedFileDownload` | — |
| 顶栏「切回经典版」入口 | C | 全前台无「经典」入口（grep 仅设置面板里的「回退旧版界面」，且不导航） | W11 |
| 离线横幅 / 写入禁用 | A | `metre-app.ts:1177`；`writeGuard`；声部「断线前在奏」未做 | — |
| 错误卡（中文化） | A- | 组件挂了（`metre-app.ts:1393`），但 `runtimeError` 从未赋值；`chat.send` 的失败没送进来 | W5 |
| Toast | A- | 组件挂了，`toasts` 从未赋值 | W5 |
| 月回顾顶栏 / 首页舞台 / 遥测条 | A- | 首页舞台 A；`recap`（`metre-app.ts:1409`）与 `telemetrySummary`（`:1420`）`main.ts` 都没喂 → 不显示；上下文占用 / 用量要 `sessions.usage`（慢方法），没人调 | W9 |
| 会话详情 / 版本切换（改写重答） / 置顶 / 归档 / 重命名 / 删除 | B | `metre-session-meta`、`metre-version-switcher`、`pin-bar`、`pin-archive` 都不在 `renderLive()`；侧栏发出的 `metre-sidebar-toggle-pin/archive` 事件**没人听**（`metre-app.ts:1201-1215` 只听 select / new / close）；没有 `sessions.patch/delete` 之类调用 | W7 |
| 通知中心 / 桌面通知 / onboarding / 记忆编辑器 / 旁问卡 | B | `metre-notification-center`、`desktop-notify-bridge`、`metre-onboarding-card`、`metre-memory-editor`、`metre-side-ask-card` 均无引用 | W12 |

### 1.4 K8-4 总谱（`METRE-BOARD-SPEC.md` + ACCEPTANCE K8-4）

| 规格条目 | 现状 | 证据 | 建议拆单 |
|---|---|---|---|
| 「谁在做」声部：一行一个，记号 done / run / fail / wait | A- | `metre-ensemble-board.ts`；数据 `metre.board.snapshot`；**没有时间段 / 用时 / 用量 / 「N 没动静」，没有「打开 / 停止 / 发消息」行按键**（只有选中跳转与刷新，`metre-ensemble-board.ts:285-340`） | B2 |
| 「做到哪」节目单（plan_update） | C | 无组件；内核 `metre.board.snapshot` 是否带 plan **未核** | B1（先核）→ B2 |
| 「等你」卡片（含**打开前就在等的审批**，ACCEPTANCE K8-4） | A- | 只有 `pendingCount` 数字徽标（`projectBoardStateToEnsembleModel`，`main.ts:229`）；没有列表卡；「打开前就在等」靠 `thread.pending.list(includeDescendants)`，只对当前选中会话查 | B2 |
| 「小节」时间线 / 「改谱」按声部分组的文件增删 / 「调音」/ 「项目记忆」/ 「排练记录」 | C | 无组件（`metre-memory-editor` 孤儿） | B3 |
| 头部：暂停分谱 / 全体收住 / 接着奏 | C | 内核只有 `metre.board.{snapshot,pendingCount,externalVoices}`（`core-descriptors.ts:301-303`）；旧实现的 `pinkie.metre.pause/stopAll/resume` 在 `super-pinkie/services/mode-architecture/metre-board.mjs`，cle-core 里无对应 | K2 → B4 |
| 外部引擎声部「停止」走 `agents.bridge.stop`（不走 `chat.abort`） | C | 前台没有任何停止入口；`stopChild` 对应能力在内核（`agents.bridge.stop`） | B4 |
| 示例图 / 假按键清零、「数据没到显示正在读取」 | A | 新总谱没有示例数据；`loading` / `stale` 态有（`metre-ensemble-board.ts` 的 `loading`/`stale`） | — |
| 每个按键一条契约测试（点 → 调哪个 RPC → 状态 → 界面） | C | 现有测试是组件单测 + `live-shell-e2e.test.ts`；没有逐按键契约表 | B5 |
| 项目记忆失败要有提示 | C | 记忆编辑器没接线 | W12 |

### 1.5 K8-5 切换（设计 §2.2 / §4 PR-5、ACCEPTANCE K8-5）

| 条目 | 现状 | 证据 | 建议拆单 |
|---|---|---|---|
| 旧 UI 设置里「新版 Metre」开关，默认关 | C | `super-pinkie` 的 `ui/`、`services/` 里没有 `metreWeb` / `/metre/` 引用 | S1 |
| 后端偏好 `prefs.metreWebEnabled` + 写方法 | C | `pinkie.metreWeb.set` 只在锁屏拒绝名单（`pinkie-metre-lock.ts:152`、`metre-lock.mjs:410`），没有实现；`/metre/control-ui-config.json` 把 `metreWebEnabled` 写死 `true`（`src/gateway/metre-web.ts:158`） | K3 |
| 开关打开 → 切入 Metre 时整页导航到 `/metre/?session=<key>`；从 `/metre/` 切往五个老模式 / 点「切回经典版」导航回 `/?mode=…&session=…` | C | 两端都没有 | S1、W11 |
| 默认关 = 旧注入行为 100% 不变 | A（天然成立） | 新前台完全没有被引用 | — |
| `core-manifest.json` 带 `metre-web` 产物 | 未核 | `super-pinkie` 是否消费 `dist/metre-web/` 未查 | S1 |
| 事件作用域不削弱（ACCEPTANCE K8-5：READ / APPROVALS / ADMIN / PAIRING） | A（内核侧） | `thread.event` 守卫 `READ_SCOPE`（`server-broadcast.ts:41`）；前台不越权 | — |

### 1.6 验收基础设施（设计 §5）

| 条目 | 现状 | 证据 | 建议拆单 |
|---|---|---|---|
| 场景截图脚本 `tools/pr-shots/metre-web-suite.mjs` + 契约测试 | A | `super-pinkie` 已有（`tools/pr-shots/metre-web-suite.mjs`、`tests/metre-web-suite-contract.test.mjs`）；但场景模式**不走 live 路径**，截的是 `renderScenario`，不证明功能接线 | — |
| 基线回归 `tests/visual-metre-web-baseline.test.mjs` | C | `super-pinkie/tests` 里没有 | 属外观线（#374–#384），不在本单 |
| 浏览器 E2E：30s 断线重连逐条一致、双窗口一致 | A- | `testing/live-shell-e2e.test.ts`、`testing/live-gateway-smoke.test.ts` 是 vitest 内存级；没有真浏览器 + 真网关的 E2E | T1 |
| 按键契约表（T3 原版 / Metre 新版键位对照） | C | 无 | B5、T1 |

## 2. 重点缺口的依据（供派单人核对）

- **孤儿控制器**：在 `src` 下对 `controllers/{composer,message,pane,runtime,shell,sidebar}-controller` 搜 import，只命中它们自己的测试。`board`（经 `live-shell-facade`）、`provider-availability`（同）、`safety`（`metre-app.ts:105`，但 `model.safety` 没人给）是仅有的被引用者。
- **`paint()` 实际给 `<metre-app>` 的字段**（`main.ts:895-921`）：`sessions / connection / selectedKey / rpc / onManualRetry / theme / locked / streaming / lockStatus / lockController / onLockUnlocked / approvalQueue / approvalController / onApprovalQueueChanged / settings / onSettingsChange / boardSnapshot / engineMenuState / onEngineMenuChange`。`MetreAppModel`（`metre-app.ts:186-262`）里其余的 `recap / telemetrySummary / safety / diffText / runtimeError / toasts / onLockCancel` 全是「预留位、没人填」。
- **`main.ts` 只听这些 `<metre-app>` 事件**：`metre-send-message / metre-abort-turn / metre-new-session / metre-topbar-theme-toggle / metre-topbar-lock / metre-export-confirm / metre-board-refresh / metre-session-jump`（`main.ts:740-746`、`:1008`）。其余事件（`metre-tempo-change`、`metre-sidebar-toggle-pin/archive`、`metre-toast-*`、`metre-composer-quote-clear`、`metre-recap-dismissed`）都没人接。

## 3. 做完 K8-3 还差哪几单（按依赖排序，可直接派）

仓库缩写：**CC** = `Cle0726/cle-core`（`apps/metre-web` 与内核）；**SP** = `Cle0726/super-pinkie`。规模：小 ≤ 半天、中 ≈ 1 天、大 ≥ 2 天。每单都要：Vitest 单测 + 新增 / 更新 `live-shell-e2e` 场景；界面改动附 CI 截图（`pr-shots`，叠碧琪模式），**不加解释性文字**。

**第 0 层：内核薄补（不依赖前台，可先并行）**

1. **K1 · 用户消息进事件流**｜CC｜`src/gateway/thread-events-chat-bridge.ts`（或 `thread-events-gateway-bridge.ts`）：`chat.send` 落盘时 append `user_message { text, role:"user", messageId }`｜验收：vitest 断言 `chat.send` 后 `thread.events.replay` 含该事件；`projectTurnItems` 渲染为「你」｜小。
2. **K2 · 总谱写方法**｜CC｜`src/gateway/server-methods/metre-board.ts` + `core-descriptors.ts`：新增 `metre.board.pause / stopAll / resume`（参照 `super-pinkie/services/mode-architecture/metre-board.mjs` 的语义；外部引擎声部先 `agents.bridge.stop`；scope `operator.write`；过 `pinkie-metre-lock` 的锁屏拒绝）｜验收：方法单测 + 锁屏态拒绝测试｜中。
3. **K3 · 新版开关的后端偏好**｜CC｜新增 `pinkie.metreWeb.get/set`（或 `config` 键 `prefs.metreWebEnabled`，默认 `false`），`metre-web.ts:158` 改读它而不是写死 `true`；`/metre/` 在关闭时仍可直接访问（调试用）但不被导航到｜验收：`metre-web.http.test.ts` 补两态；锁屏下 `set` 被拒（已有名单）｜小。

**第 1 层：让聊天闭环成立（依赖 K1 的前半可先做）**

4. **W1 · 历史记录与用户消息回显**｜CC｜`apps/metre-web/src/transport/` 新增 `chat.history` 调用，`state/thread-store.ts` 把历史与事件流按序合并去重（以 `messageId`/时间戳）；`main.ts`/`metre-app.ts` 选会话时先载历史再 `replay`；发送时做乐观回显，收到 K1 事件后替换｜验收：e2e：开旧会话看得到之前的对话；发一句话时间线立刻出现；断线 30s 重连不重复｜中。
5. **W2 · 时间线条目补全**｜CC｜`state/thread-store.ts` + `components/thread/metre-turn-item.ts`：按 run 合并助手增量；渲染 `agent_patch`（文件名 + 增删行）、`agent_error`（走 `error-zh-mapper`）、`agent_lifecycle`/`turn_failed`（状态条）、`plan.updated`（清单）、子会话开始 / 回报（可点击跳转）；补 Lifecycle / Background 投影｜验收：对 `T3-EVENTS.md` §七·补词典里每个 kind 一条单测；未知 kind 仍只推进序号｜中。
6. **W3 · 重连补齐覆盖面**｜CC｜`main.ts` + `metre-app.ts`：重连后对「选中 + 副栏 + 侧栏前 N 个」并发 `replay` + `thread.pending.list` + `thread.background.list`；后台任务条显示在时间线 / 顶栏｜验收：e2e：开着会话 A 看会话 B 时 B 的审批在回到 B 前已就位｜小。

**第 2 层：输入侧与控制条（依赖 W1）**

7. **W5 · 输入框真接线**｜CC｜`metre-app.ts` 的 `renderLive()` + `main.ts`：传入 `sendKey`（设置里已有）、附件托盘、引用回复、斜杠命令；运行中发送进 30px 队列（接 `composer-queue-store`）；接 `metre-tempo-change` 把档位带进 `chat.send`；`chat.send` 失败写入 `runtimeError` / toast（去掉 `main.ts:670` 的静默吞错）；设置入口加到顶栏｜验收：每项一个 e2e；失败注入测试看得到中文报错｜大（可拆 W5a 发送 / 队列 / 错误，W5b 附件 / 引用 / 斜杠，W5c 档位）。
8. **W4 · 外部引擎真能派活**｜CC｜`main.ts` 发送分支：引擎菜单选中外部引擎时走 `agents.bridge.start`（首次）/`sendTurn`，停止走 `agents.bridge.stop`，审批回应走 `agents.bridge.respondApproval`；菜单填模型（`agents.bridge.catalog`）；不可用的引擎显示去哪里登录；Antigravity 不显示不支持的档位 / 插话｜验收：用内核的 fake adapter 做 e2e：三家各派一件活、停止、额度用完三种态；全程不读不打印凭据｜大。
9. **W6 · 放手程度 + 允许清单 + 「始终允许」**｜CC｜`metre-app.ts` 挂 `metre-perm-chips`，`main.ts` 给 `safety` 端口（`exec.approvals.get/set`，带 `baseHash` 乐观锁）；审批弹窗接「始终允许」｜验收：契约测试：改档位 → `exec.approvals.set` 参数 → 界面；锁屏下不可改｜中。

**第 3 层：侧栏与副栏**

10. **W7 · 侧栏管理**｜CC｜听 `metre-sidebar-toggle-pin/archive`，接置顶 / 归档 / 重命名 / 删除（先核内核有哪些 `sessions.*` 写方法；缺的列进 K 单），筛选（全部 / 在跑 / 等你 / 未读 / 出错）+ 页内搜索挂载｜验收：每个按键一条契约测试（点 → RPC → 状态 → 界面）；没后端的不放按键｜中。
11. **W8 · 差异与工作台**｜CC｜`diffText` 接工作区 git diff（或 `agents.bridge` 的 patch 事件聚合）；工作台 tabs 接 `pinkie.fs.*` / `terminal.*`｜验收：改文件事件 → 差异面板出现该文件；无后端支持的 tab 不放｜中。
12. **W9 · 首页回顾与遥测**｜CC｜`main.ts` 给 `recap` / `telemetrySummary`（`sessions.usage`，慢方法要节流 + 失败态）；并实现独立「全部会话」看板（接 `all-sessions-store`，行内 `sessions.usage` 展开）｜验收：1440 / 1024 视口各一张 CI 截图 + 数值与 RPC 返回一致｜中。
13. **W10 · 并排答**｜CC｜把 `metre-compare` 挂进 live 路径，两路 `chat.send`（不同模型、禁附件、比较态锁普通发送），「留下这一边 / 都不留」｜验收：e2e 双路流式 + 单边停止｜中。
14. **W11 · 顶栏「切回经典版」**｜CC｜`metre-topbar` 加入口，导航 `/?mode=<target>&session=<key>`；设置面板里的「回退旧版界面」改成真导航，并删掉无效的「启用新版界面」开关（它在新前台里没意义）｜验收：e2e 断言 `location` 变化与会话 key 保留｜小。
15. **W12 · 余下组件收口**｜CC｜通知中心 + 桌面通知、onboarding 卡、记忆编辑器（失败要有提示）、旁问卡、会话详情 / 版本切换：**逐个判断**是接线还是删除（做不了的功能不放按键，也不留孤儿文件）；同时清理孤儿控制器 `composer / message / pane / runtime / shell / sidebar` 与 `app-view-model.ts`——被 W5–W10 吸收的就并入，没用的删掉，`code-health` 棘轮同步变小｜验收：`src` 下无未引用的非测试文件（加一条守卫测试）｜中。

**第 4 层：总谱（依赖 K2、W2）**

16. **B1 · 总谱数据核对**｜CC｜读 `metre.board.snapshot` 的真实返回，列出缺字段（节目单、小节、改谱、调音、用量、「没动静」）并在 `src/gateway/metre-board-projection.ts` 补齐；写 `progress/K8-4-board-data.md`｜验收：字段表 + 投影单测｜中。
17. **B2 · 声部 + 节目单 + 等你**｜CC｜`components/ensemble/` 补节目单、声部时间段 / 用时 / 用量、「等你」卡片列表（含打开前就在等的审批，带「去回答」）；每个数字只在一处出现｜验收：`ACCEPTANCE.md` K8-4 第二句：开页面前就挂着的审批，打开后「等你」里有｜中。
18. **B3 · 小节 / 改谱 / 调音 / 记忆 / 排练**｜CC｜新区块组件，数据来自 B1；记忆区块接 W12 的编辑器｜验收：每区块一个数据到位态 + 「正在读取」态，不画示例图｜大。
19. **B4 · 总谱按键**｜CC｜暂停 / 全体收住 / 接着奏（接 K2）；声部「打开 / 停止 / 发消息」，外部引擎声部停止走 `agents.bridge.stop`；失败行内提示｜验收：见 B5｜中。
20. **B5 · 按键契约测试**｜CC｜`apps/metre-web/src/testing/board-button-contract.test.ts`：表驱动，每个按键 = 点击 → 断言 RPC 名和参数 → 后端状态 → 界面变化；断线 / 锁屏态按键禁用并有说明｜验收：表里每个按键一行、CI 全绿；表外不允许有 `<button>`（守卫）｜中。

**第 5 层：切换与验收（依赖前面基本完成）**

21. **S1 · 旧 UI 里的「新版 Metre」开关与导航**｜SP（`ui/` 设置页，按铁规矩不加注入补丁——先确认走 CC 的 `ui/src` 还是 SP 的设置注入）+ CC（K3）｜开关默认关；开启后模式切换器切入 Metre 时整页导航到 `/metre/?session=<encodedKey>`；`core-manifest.json` 带上 `dist/metre-web`｜验收：默认关回归零变化（`tests/visual-real-baseline` ≤0.1%）；开 / 关两态 e2e｜中。
22. **T1 · 真浏览器 E2E**｜CC / SP `tools/pr-shots`｜起真网关（随机端口，不碰 18789），Chromium（Windows 加 msedge）+ WebKit（Mac）：断线 30s 重连逐条一致、双窗口同会话一致、审批上浮、锁屏阻断、外部引擎假适配器派活｜验收：CI 绿 + 截图叠碧琪模式给协调者看 2–4 张｜大。
23. **T2 · 键位对照核验表**｜SP `briefs/cle-core-1120/progress/`｜按设计 §5.3 末尾清单，逐项列「T3 原版 / Metre 新版」每个按键是否真接后端（本表更新版）；这是 PR-5 评审必签件，不是 K8-5 默认打开的前置以外的东西｜验收：每行有证据行号 / 测试名｜小。

### 建议派发顺序

- **立刻并行**：K1、K3、W11、T2 草稿（都小，互不依赖）；B1（读代码）。
- **第二批**：W1 → W2 → W3（同一人顺序做，都动 `thread-store` / `metre-app.ts`，并行会冲突）；K2 并行。
- **第三批**：W5a、W4、W6、W7（动 `metre-app.ts` 的 `renderLive()` 与 `main.ts`，**串行或分文件**，否则必冲突——先抽出 `main.ts` 的 paint / actions 为小模块再并行，可作为 W5 的第 0 步）。
- **第四批**：B2 → B3 → B4 → B5，W8 / W9 / W10 / W12 与之并行。
- **最后**：S1、T1；之后才谈 K8-5 默认打开（要用户点头、实测 3 天以上）。

### 备注

- 不在本表的事：外观 1:1（cle-core #374–#384）、视觉基线、PR-6 退场旧注入（要先默认打开并稳定 ≥2 个正式版 + 用户点头）。
- 多处 W 单会同时动 `metre-app.ts`（1868 行）和 `main.ts`（1082 行）；设计要求单文件 ≤1500 行，`metre-app.ts` 已超，任何 W 单都应顺手拆出模块，不要继续往里加。
- 这份盘点是读代码得出；W 单开工前，工人先在本机起 `/metre/` 对着真网关点一遍对应功能，和本表不符的以实测为准并回写本表。

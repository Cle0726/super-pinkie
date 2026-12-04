# K8-3 新前台施工设计：`apps/metre-web`（Metre 多智能体独立前台）

> **任务出处**：`[win-coord]` `#805#7404715867`（K8-3 新前台施工设计）
> **编制日期**：2026-12-04 ｜ **编制分支**：`mac/k8-3-frontend-design`（基于 `super-pinkie` `origin/main@6fff58fe`）
> **对照基线**：
> - `super-pinkie`：`6fff58fe`（含 `#822` `c0d8d59d`、`#834` `daa27f72`、`#839` `4ab63b95`、`#842` `02afcac3` / `9b181d1b` / `1b0f9b03`、`8ad73e7b`）
> - `cle-core`：`4f2b0a20`（`origin/main`，含 `#44` `bea04237` / `96eab776`、`#45` `3c920401`、`#47` `9d0eb9c4`、`#48` `60b84393`、`#55` `4f2b0a20`、`#56` `8bb3f670`、`#57` `ef08a63b`）
> - 前置文档：`T3-MAP.md`、`T3-LICENSES.md`、`T3-EVENTS.md`、`T3-PORT-PLAN.md`、`METRE-BOARD-SPEC.md`、`METRE-NEXT.md`、`progress/K8-mac-audit.md`、`progress/K8-win-audit.md`

---

## 0. 状态声明与施工红线（务必先读）

> **【明确状态：纯施工设计稿，尚未开始编码实现】**
> 1. 本文档仅完成 `apps/metre-web` 的架构、契约、交互、视觉与验收施工设计；**截至 `super-pinkie@6fff58fe` 与 `cle-core@4f2b0a20`，两侧仓库均尚无 `apps/metre-web/` 目录，尚未编写任何新前台业务代码**。
> 2. 本文档**不替代**当前生产路径：Metre 模式现行界面仍由 `super-pinkie/ui/injections/laolao-metre-*.{js,css}`（共 **80 个** Metre 注入文件）及 `services/mode-architecture/` 驱动；**K8-5 的「新版 Metre」设置开关尚未实现**（当前唯一相关开关为默认 OFF 的 E7「外部引擎」总开关，见 `K8-mac-audit.md` §6）。
> 3. **严守五老模式边界（`PLAN.md` H3 / `METRE-NEXT.md` §一）**：唠嗑、项目、想法、学习、无限制五个老模式继续运行在现有 Control UI（`/`）上，其外观与交互一字不动；K8-3 只覆盖 Metre 模式，K8-6（跨模式推广）不在本施工范围。
> 4. **严守真实性边界**：下文严格区分三类事实——`[已落地]`（已实读源码确认在基线中）、`[缺口/待补]`（基线源码尚未接线或未实跑）、`[施工设计]`（本稿规划，尚未编码）。

---

## 1. 固定 T3 版本与许可证核对

### 1.1 固定基线提交与版本口径收敛

综合 `briefs/cle-core-1120/T3-MAP.md`（§0）、`T3-LICENSES.md`（开头）、`T3-EVENTS.md`（§〇）与 `T3-PORT-PLAN.md`（开头）：

| 摸底文件 | 仓库 | 实读提交 SHA | 对应版本 | 根许可证 | 备注 |
|---|---|---|---|---|---|
| `T3-MAP.md`（L105） | `pingdotgg/t3code` | `59651c1761f6c63e9b6056839067066968e6a406`（2026-11-19） | tag `v0.1.11`（包内 `version: 0.1.10`） | MIT，`Copyright (c) 2026 T3 Tools Inc.` | 与现行 `services/mode-architecture/engines.mjs` 固定引擎版本一致 |
| `T3-LICENSES.md`（L106） | `pingdotgg/t3code` | `1cb7c46eac3a2914d613641f4b98c4669bef36b9`（2026-11-27） | `apps/server` `0.1.13` | 同上 | 静态扫描 `pnpm-lock.yaml`（2199 包）及本机 pnpm 缓存 |
| `T3-EVENTS.md`（L107） | `pingdotgg/t3code` | `1cb7c46eac3a2914d613641f4b98c4669bef36b9` | 同上 | 同上 | 仅读 `packages/contracts/src/orchestrationV2.ts`，无真事件样本 |
| `T3-RUN.md`（L108） | — | **尚未合入 `origin/main`** | — | — | `[缺口/待补]`：隔离环境实跑事件样本未补入，上列事件细节均为「读代码得出」 |

**K8-3 施工版本锁定裁定**：
1. **`apps/metre-web` 不直接搬运 `t3code/apps/web` 源码**（对齐 `T3-PORT-PLAN.md` §一、`T3-MAP.md` §6.2）：原 `apps/web` 单组件动辄 1900–4157 行（`ChatView.tsx` 4157、`ChatComposer.tsx` 3949、`Sidebar.tsx` 3728），且强耦合 `effect` / `@effect/atom-react` / `gt-react` / React Compiler 规则。K8-3 采取**纯自研重写、按交互与按键清单逐项对齐**策略，源码零搬运、不引入 `effect` 依赖（`cle-core@4f2b0a20` 的 `thread-events` 与 `agents-bridge` 也已验证可 100% 零 `effect` 实现）。
2. 若 PR-2 期间确需参考 `packages/client-runtime` 的纯函数算法（如 `orchestrationV2Projection.ts` 468 行、`threadHistoryMerge.ts` 230 行），**仅借鉴算法逻辑并用纯 TypeScript 照着写**；若例外发生实际代码搬运，必须统一钉死单一基线提交（优先 `59651c1761f6c63e9b6056839067066968e6a406`），在 `cle-core/NOTICE` 与 `THIRD_PARTY_NOTICES.md` 登记原文件路径、提交号、`Copyright (c) 2026 T3 Tools Inc.` 与 MIT 全文。

### 1.2 可移植 / 照着写 / 绝对禁止边界

| 分类 | 对象 | 处置 | 依据与工程理由 |
|---|---|---|---|
| **照着写（交互与契约对齐）** | 侧栏线程树与嵌套（`Sidebar.tsx` / `SidebarThreadRow.tsx`）、时间线与输入框（`ChatView.tsx` / `MessagesTimeline.tsx` / `ChatComposer.tsx`）、子任务右栏（`ThreadRelationshipsControl.tsx` / `SideChatPane.tsx`）、审批与上浮（`ComposerPendingApprovalActions.tsx` / `ChildThreadApprovals.tsx`）、模型与档位（`ProviderModelPicker.tsx` / `ComposerModelEffort.tsx`）、差异审阅交互（`DiffPanel.tsx` / `DiffFileTree.tsx`） | **独立重写进 `apps/metre-web`** | 保留成熟产品的交互完整度与快捷键闭环，同时 100% 采用 Metre 视觉体系，单文件严守 `<= 1500` 行红线 |
| **可评估为 npm 依赖（须先核原文）** | `@pierre/diffs`（差异视图）、`markdown-it` / `highlight.js` / `dompurify` | **核清许可文本后引入** | `cle-core@4f2b0a20` 的 `ui/package.json` 已使用 `lit@3.3.3`、`markdown-it@14.3.0`、`highlight.js@11.11.1`、`dompurify@3.4.11`（注：`dompurify` 须按 `T3-LICENSES.md` §3.3 明确选择 Apache-2.0 分支并记入 `THIRD_PARTY_NOTICES.md`）；`cle-core/pnpm-workspace.yaml` 虽已出现 `@pierre/diffs@1.2.3`，仍须在 PR-4 引入前于隔离环境核对包内 Apache-2.0 `LICENSE` 原文（如含补丁则按 Apache-2.0 第 4 条注明修改） |
| **已由 `cle-core` 自研替代（无需搬 T3）** | `ThreadStream.ts` 补发判定、`ProviderAdapter.ts` 契约、三家适配器、`ContinuationService`、`DelegatedTaskQuestionReactor` | **直接对接 `cle-core@4f2b0a20`** | 已以纯 TS 零 `effect` 落入 `src/gateway/thread-*.ts`、`pending-requests.ts`、`continuation-wake.ts`、`child-requests.ts`、`agents-bridge/*.ts` |
| **绝对禁止（法务 / 品牌 / 安全红线）** | ① T3 品牌资产（名称 `T3 Code` / `T3 Connect` / `T3 Tools`、字标、`T3Wordmark`、Logo、`assets/`、配色）<br>② `libatomic.so.1`（`GPL-3.0-or-later WITH GCC-exception-3.1`）<br>③ 三个非开源/未核 SDK：`@anthropic-ai/claude-agent-sdk`（`SEE LICENSE IN README.md`）、`@cursor/sdk`、`@muse-code/sdk`<br>④ 凭据/登录/代装模块（`AntigravityAuth.ts`、`ProviderCredentialStore.ts`、`provider.auth.*`、`provider.install.*`）<br>⑤ `apps/mobile`、`apps/desktop`、`apps/marketing`、`infra/*`、PR/issue/云中继/访客分享/Clerk/遥测/Rust 截图工具/Android Gradle<br>⑥ 把 T3 页面用 iframe 或注入脚本嵌进旧 Control UI | **一律不搬、不引、不分发** | `TRADEMARK.md` 排除品牌；全仓唯一 GPL 传染隔离；不分发专有 SDK（只调用本机已装官方 CLI）；严守「不读、不存、不转发登录凭据、不代装」红线 |

### 1.3 品牌与 MIT 许可归属规则（对齐 `#822` `c0d8d59d`）

根据 `super-pinkie` PR `#822`（`c0d8d59d`）及回归测试 `tests/clean-about-and-settings-p1.test.mjs`（第 19–45 行），施工必须同时满足两条刚性规则：

1. **前端 UI 零第三方名红线（界面层）**：
   - `apps/metre-web` 任何用户可见文本、设置页、关于页、引擎菜单、错误提示、占位文案中，**严禁出现** `T3`、`t3.codes`、`T3 Tools`、`OpenMaus`、`Maus`、`OpenClaw`、`OpenClaw Foundation`、`Artifacts` 或 `09-about`「第三方许可」弹窗入口；
   - 内核署名统一为纯 `C.le.` 品牌（例如 `C.le. 内核 <version>`），所有 UI 词汇沿用 Metre 音乐体系（总谱 / 声部 / 小节 / 改谱 / 调音 / Baton / Virtuoso / Andante 等）。
2. **分发包与仓库磁盘合规保留（合规层）**：
   - 仓库根目录及安装包内的 `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md` **必须完整保留**上游 MIT / Apache-2.0 全文与版权声明（含 `cle-core/NOTICE` 的 `Copyright (c) 2026 OpenClaw Foundation`、`cle-core/THIRD_PARTY_NOTICES.md`，以及若引入 `jszip` 则明示选 `MIT` 分支、若引入 `@pierre/diffs` 则保留 `Apache-2.0` 全文与修改说明）；
   - 如仍通过 E7 原样调用官方引擎包，**严禁剥离或篡改**包内自带的 `third-party-licenses.json` 与 Linux 版 `lib/libatomic.so.1.LICENSE`。

---

## 2. 组件架构与事件契约（落地 `apps/metre-web`）

### 2.1 仓库落点、技术栈选型与目录结构

- **仓库落点**：新建在 **`Cle0726/cle-core` 仓库的 `apps/metre-web/`**，纳入 `cle-core/pnpm-workspace.yaml`（新增 `apps/metre-web` 条目），构建产物输出至 `cle-core/dist/metre-web/`（与 `cle-core/dist/control-ui/` 并列），随 `cle-core` 小版本发布并通过 `super-pinkie/core-manifest.json`（当前 `cle-core-v2027.1.1`）消费。这严格遵循 `CLAUDE.md` §3「不再向 `super-pinkie` 新增补丁，内核与原生 UI 改动统一进 `cle-core`」的红线。
- **技术栈决策**：采用 **TypeScript + Lit 3（Web Components）+ Vite 8 + 原生 CSS Custom Properties**（与 `cle-core/ui/package.json` 完全同构：`lit@3.3.3`、`vite@8.1.3`、`vitest@4.1.9`、`markdown-it@14.3.0`、`highlight.js@11.11.1`、`dompurify@3.4.11`）。
  - **选型理由**：① 与 `cle-core/ui` 共享同一构建/测试/CSP 工具链，零额外框架传递依赖审计成本；② 可直接复用 K6 已迁入 `cle-core/ui/src/pages/chat/` 的纯逻辑模块（`chat-resume.ts`、`side-by-side-controller.ts`、`session-board-data.ts`、`process-card-helpers.ts`、`model-display.ts`、`pinkie-engines.ts`）；③ 彻底消灭 `ui/injections/` 的 121 个外部脚本与子树 `MutationObserver`，零 `!important`。
  - *备选说明*：若团队评审要求改用 React，须在 PR-1 前独立完成 React 生态及虚拟列表依赖的全量许可核验（参考 `T3-LICENSES.md` §3.1），且不得引入 `effect` / `gt-react`。

**`apps/metre-web/` 目录规划（所有单文件严格 `<= 1500` 行，目标单文件 `<= 400` 行）**：

```text
apps/metre-web/
├── index.html                        # 强制 <html lang="zh-CN">，无内联业务脚本，挂 <metre-app>
├── package.json                      # 复用 cle-core workspace 依赖，无私有/未核 SDK
├── tsconfig.json
├── vite.config.ts                    # base: "/metre/"，outDir: "../../dist/metre-web"
└── src/
    ├── main.ts                       # 启动引导、读 bootstrap 配置、注册单一命名空间 window.Pinkie.metreWeb
    ├── transport/
    │   ├── gateway-client.ts         # WS 握手（connect.challenge/hello-ok）、req/res 帧、心跳、指数退避重连
    │   ├── thread-stream-client.ts   # 封装 thread.events.replay + "thread.event" 广播去重/缺口自愈/未知 kind 跳过
    │   └── rpc-types.ts              # cle-core RPC 与事件信封强类型契约（零 any）
    ├── state/
    │   ├── thread-store.ts           # 纯函数投影器：Envelope[] -> Timeline / Lifecycle / Pending / Background / Lineage
    │   ├── session-tree-store.ts     # 会话列表、父子嵌套树、筛选（全部/在跑/等你/未读/出错）、未读计数
    │   ├── pane-store.ts             # 主栏/副栏/总谱/并排答/差异/工作台布局状态与宽屏/窄屏模式
    │   └── prefs-store.ts            # sendKey、日/夜主题、data-pinkie-reduce-motion、高对比、停靠宽度
    ├── a11y/
    │   ├── focus-manager.ts          # 弹层焦点栈、Esc 归还锚点、底栏重画焦点保活（#842）
    │   └── shortcut-router.ts        # 统一 8 层优先级快捷键路由与冲突仲裁
    ├── components/
    │   ├── shell/
    │   │   ├── metre-app.ts          # 顶层壳：lang/theme/motion 同步、锁屏门禁、断线条
    │   │   ├── metre-topbar.ts       # 顶栏（含窄屏汉堡键，保证浮层绝不遮挡 #834）与回退旧版入口
    │   │   ├── metre-sidebar.ts      # 侧栏会话树（父子嵌套）、筛选菜单、悬停/聚焦预览卡
    │   │   ├── metre-recap-bar.ts    # 月度回顾 52px 顶栏（不遮舞台，绝对定位展开浮层）
    │   │   └── metre-home-stage.ts   # 空态像素 M / 衬线引导语 / 黑猫状态条 / 音乐厅舞台
    │   ├── thread/
    │   │   ├── metre-timeline.ts     # 对话时间线、粘底与上滚锚点、session_replaced 分隔横幅
    │   │   ├── metre-turn-item.ts    # 消息/思考/工具/命令输出/改文件/计划/出错/子代理条目渲染
    │   │   ├── metre-composer.ts     # 输入盒、附件、并排答开关、发送/停止/双 Esc 清空
    │   │   ├── metre-queue-strip.ts  # 30px 紧凑待发送队列（上移/下移/编辑/立即插话/清空）
    │   │   └── metre-controls-bar.ts # 引擎芯片、放手程度、Baton/Virtuoso、Andante ⌄（#839）与思考档位 popover
    │   ├── approval/
    │   │   ├── metre-approval-modal.ts  # 整像素居中审批卡 + 多条待批队列 + 子会话上浮标识
    │   │   ├── metre-ask-card.ts        # ask_user 提问卡（选项/多选/自填/跳过）
    │   │   └── metre-lock-gate.ts       # Metre 密码锁定/解锁幕布与冷却倒计时
    │   └── panes/
    │       ├── metre-split-layout.ts    # 停靠(>=920px)/浮层(<920px)分栏与拖拽手柄
    │       ├── metre-board-view.ts      # K8-4 总谱视图（声部/节目单/等你/小节/改谱/调音/记忆/排练）
    │       ├── metre-ensemble-view.ts   # 独立的「全部会话」全模式看板（从单会话总谱解耦）
    │       ├── metre-side-by-side.ts    # 并排答双栏（复用 K6 side-by-side 契约）
    │       └── metre-diff-panel.ts      # 差异文件树与代码差异视图
    └── styles/
        ├── tokens.css                # 唯一日/夜/高对比 --metre-* 令牌源
        ├── motion.css                # --motion-* 变量 + prefers-reduced-motion + [data-pinkie-reduce-motion]
        ├── layout.css                # 栅格、分栏、z-index 层级表（零 !important）
        └── components.css            # 控件基线样式（零 !important）
```

### 2.2 与 `cle-core` Control UI 的共存与路由切换策略

基于对 `cle-core@4f2b0a20` `src/gateway/control-ui-routing.ts`、`src/gateway/control-ui.ts`、`src/gateway/control-ui-csp.ts`、`src/gateway/server-http.ts`（第 715–760 行）的实读：

1. **HTTP 静态托管落点（独立前缀 `/metre/`，不侵入 `/`）**：
   - 在 `src/gateway/control-ui-routing.ts` 的 `classifyControlUiRequest`（`!basePath` 分支，第 18–37 行）中，与 `/plugins/`、`/api/` 并列排除 `/metre` 与 `/metre/`（返回 `{ kind: "not-control-ui" }`）；当 `basePath` 非空时相应挂载在 `${basePath}/metre/`。
   - 在 `src/gateway/server-http.ts` 中，`handleControlUiHttpRequest` 之前挂载 `handleMetreWebHttpRequest`：
     - `/metre` → `302` 重定向至 `/metre/${search}`；
     - `/metre/control-ui-config.json` → 复用 Control UI 的 bootstrap 配置（返回 `{ basePath: "/metre", assistantName, assistantAvatar, metreWebEnabled }`）；
     - 静态文件从 `dist/metre-web/` 边界安全读取（复用 `openRootFileSync` 与 `STATIC_ASSET_EXTENSIONS` 规则：缺失静态后缀返回 404，其余 SPA 路径回退 `dist/metre-web/index.html`）；
     - 响应头强制复用 `applyControlUiSecurityHeaders`：`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Content-Security-Policy`（复用 `buildControlUiCspHeader`，保持 `frame-ancestors 'none'`、`object-src 'none'` 与 `clekk-material:` 媒体放行，零新增危险策略）。
2. **与旧界面共存及 K8-5 开关切换**：
   - **完全隔离，禁止混跑**：`/metre/index.html` **绝不**经由 `tools/ui-parity/bundle.py` 注入 `laolao-head.fragment.html` 或任何 `ui/injections/laolao-*.js`，从根源消除旧注入脚本与新前台的 DOM 争抢。
   - **K8-5 切换开关（PR-5 引入，默认 OFF）**：
     - 偏好键：`prefs.metreWebEnabled`（后端用户偏好，默认 `false`）；
     - 关闭态（默认）：切入 Metre 模式继续停留在 Control UI `/` + 现行 80 个 `laolao-metre-*` 注入文件，行为 100% 不变；
     - 开启态：从设置或模式切换器切入 Metre 时，由模式切换桥执行整页导航至 `/metre/?session=<encodedKey>`（共享同一网关 `127.0.0.1:<port>` WS 通道与鉴权）；
     - 从 `/metre/` 切往五个老模式（唠嗑/项目/想法/学习/无限制），或点击 `/metre/` 顶栏「切回经典版」按钮时，直接导航回 `/?mode=<target>&session=<key>`（零重启、零丢会话）。

### 2.3 精确对接 `cle-core@4f2b0a20` 已落地契约

#### A. 5 个 `thread-events` 网关 RPC（`[已落地]`：PR `#44` `bea04237` + 取消原因修复 `96eab776`）

定义于 `src/gateway/server-methods/thread-events.ts`（213 行），注册于 `src/gateway/methods/core-descriptors.ts:274-278` 与 `src/gateway/server-methods.ts:506-515`，底层由单例 `getDefaultThreadEventsSubsystem()`（`src/gateway/thread-events-subsystem.ts`，303 行）统一持有 6 个内存存储。所有域校验错误（`TypeError` / `RangeError`）均映射为 `ErrorCodes.INVALID_REQUEST`。

| RPC 方法名 | 权限 Scope | 入参 Schema | 出参 Schema | 关键语义与约束 |
|---|---|---|---|---|
| `thread.events.replay` | `operator.read` | `{ threadId: string, afterSequence?: number }` | `{ threadId: string, mode: "snapshot" \| "delta", events: ThreadEventEnvelope[], lastSequence: number, synchronized: true }` | 窗口默认 `DEFAULT_MAX_ITEMS = 128` 条或 `DEFAULT_MAX_BYTES = 1 MiB`（`thread-events.ts:25-26`）。无 `afterSequence`、游标 `> latestSequence`、或游标 `< prunedUpTo` 时返回 `mode: "snapshot"`，否则返回区间增量 `mode: "delta"`；未知 `kind` 原样透传推进序号 |
| `thread.pending.list` | `operator.read` | `{ threadId: string, includeDescendants?: boolean, at?: number }` | `{ threadId: string, pending: PendingRequestRecord[], descendants?: ChildRequestListItem[] }` | 查询前自动 `sweepExpired(at)`；`includeDescendants: true` 时 BFS 聚合所有后代子会话待办，附带 `childThreadId`、`childTitle`（默认 `"子会话"`），按 `createdAt` 升序 |
| `thread.pending.resolve` | `operator.approvals` | `{ threadId: string, requestId: string, resolution?: unknown, actor?: string, at?: number, descendant?: boolean }` | `{ threadId: string, request: PendingRequestRecord, actor?: string }` | `descendant: false` 校验 `existing.threadId === threadId`；`descendant: true` 校验属后代树且对同 `resolution` 重复送达幂等；状态由 `pending -> resolved` 并追加全量覆盖 `pending_request` 事件 |
| `thread.pending.cancel` | `operator.approvals` | `{ threadId: string, requestId: string, reason?: string, at?: number, descendant?: boolean }` | `{ threadId: string, request: PendingRequestRecord }` | **取消原因持久化（`96eab776`）**：若 `reason` 为非空去空白字符串，统一转换为 `{ resolution: { reason } }` 传入 `pending.cancel` 与 `childRequests.cancel`，写入 `record.resolution` 并写入 `pending_request` 事件信封，断线重连后可完整还原取消原因 |
| `thread.background.list` | `operator.read` | `{ threadId: string }` | `{ threadId: string, jobs: BackgroundWorkRecord[] }` | 返回该线程尚未完成/取消的后台任务列表（`{ jobId, detail, startedAt }`，最旧在前） |

**公共数据结构（`src/gateway/thread-events.ts`、`pending-requests.ts`、`thread-lifecycle.ts`）**：
- `ThreadEventEnvelope`：`{ id: string, sequence: number, threadId: string, kind: string, at: number, payload: unknown, commandId?: string }`
- `PendingRequestRecord`：`{ id, threadId, source: "exec_approval" | "session_action_approval" | "user_question", state: "pending" | "resolved" | "expired" | "cancelled", createdAt, expiresAt: number | null, payload, resolvedAt: number | null, resolution, commandId? }`
- `RunState`（8 态）：`"idle" | "queued" | "running" | "waiting" | "interrupted" | "completed" | "failed" | "aborted"`；其中 `EMITTED_LIFECYCLE_STATES = ["queued", "waiting", "interrupted"]` 经 `appendLifecycle` 上线，且 `projectMetreBoardStatus` 统一投影为总谱 4 记号 `"run" | "wait" | "done" | "fail"`。

#### B. 实时增量订阅与聊天桥（`[已落地]`：PR `#47` `9d0eb9c4`）

- **网关广播通道**：`GATEWAY_EVENTS` 注册 `"thread.event"`（`src/gateway/server-methods-list.ts:69`），权限守卫 `EVENT_SCOPE_GUARDS["thread.event"] = [READ_SCOPE]`（`src/gateway/server-broadcast.ts:41`）。
- **子系统转发**：`src/gateway/server-runtime-state.ts:158-174` 订阅 `threadEventsSubsystem.subscribe((envelope) => rawBroadcast("thread.event", envelope, { dropIfSlow: true }))`，并拦截所有 `broadcast("chat", ...)` 与 `broadcastToConnIds("chat", ...)` 喂入 `createChatThreadEventsBridge`（`src/gateway/thread-events-chat-bridge.ts`，326 行）。
- **聊天桥产出事件**：`delta -> run.started`、`final -> run.completed`、`aborted -> run.aborted`、`error -> run.failed`（载荷含 `{ runId, state, lifecycleState?, agentId?, seq?, stopReason?, errorMessage?(<=4096B), errorKind? }`、`commandId: runId`），同时自动注册线程、按 `spawnedBy > parentSessionKey > :subagent:` 推断父线程、校验并推进 `lifecycle`、更新 `continuation.markThreadActive/Idle`，内部 `trackedRuns` 去重上限 `2048` 条且异常隔离。
- **`apps/metre-web` 订阅与断线自愈算法（`thread-stream-client.ts`）**：
  1. 订阅某 `threadId` 时**先挂载本地 `"thread.event"` 内存缓冲队列**，再调用 `thread.events.replay({ threadId, afterSequence: lastSeq })`；
  2. 收到 `replay` 响应：若 `mode === "snapshot"` 则重置该线程投影状态并顺序应用 `events`；若 `mode === "delta"` 则过滤 `e.sequence <= lastSeq` 后顺序应用；随后冲刷缓冲队列中 `e.sequence > lastSeq` 的实时事件；
  3. 实时态收到 `envelope`：若 `envelope.sequence <= lastSeq` 静默去重；若 `envelope.sequence === lastSeq + 1` 立即投影并更新 `lastSeq`；若 **`envelope.sequence > lastSeq + 1`**（因服务端 `dropIfSlow: true` 丢帧）则立即触发一次 `thread.events.replay({ threadId, afterSequence: lastSeq })` 补洞；
  4. **向前兼容**：不认识的 `envelope.kind` 一律只推进 `lastSeq`，不抛错、不中断渲染；
  5. WS 断线重连后对当前可见线程（主栏 + 副栏 + 侧栏关注项）并发执行 `replay` + `thread.pending.list({ includeDescendants: true })` + `thread.background.list`。

#### C. `agents-bridge` 三家适配器状态流（`[已落地库层]`：PR `#26/#38/#39/#40/#45`，`3c920401`）

位于 `src/gateway/agents-bridge/`：`provider-adapter.ts`、`claude.ts`、`codex.ts`、`antigravity.ts`、`index.ts`（732 行，`createAgentsBridge`）。

- **统一投影映射（`createAgentsBridge.projectEvent`，`index.ts:320-476`）**：

| 适配器事件（`ADAPTER_EVENT_KINDS`） | 写入 `threadEventStore` 的 `kind` | 联动副效应 |
|---|---|---|
| `message.updated` | `assistant_message` | 透传 `{ provider, ...sanitizedFields }` |
| `turn_item.updated` | `tool_call` | 同上 |
| `runtime_request.updated`（`pending`） | `approval_request` | 注册 `pendingRequestStore`（`exec_approval` / `session_action_approval`）+ 推进 `lifecycle("waiting")` |
| `runtime_request.updated`（非 `pending`） | `approval_request` | `completed` 调 `pending.resolve`，其余调 `pending.cancel` |
| `background_work.updated` | `background_work` | 联动 `continuationTracker`（`register` / `markBackgroundWorkDone` 产 `continuation_wake` / `cancel` 产 `continuation_cancelled`），唤醒路由指向 `parentThreadId ?? threadId` |
| `provider_turn.updated`（`running`） | `provider_turn.updated` | 推进 `lifecycle("running")` + `continuation.markThreadActive` |
| `turn.terminal`（`completed`） | `turn_completed` | 推进 `lifecycle("completed")` + `markThreadIdle` |
| `turn.terminal`（`failed`） | `turn_failed` | 附脱敏 `ClassifiedAdapterFailure`（`usage_limit` 含 `resetAt` / `auth` / `network` / `interrupted` / `unknown`）+ `lifecycle("failed")` + `markThreadIdle` |
| `turn.terminal`（`interrupted`/`cancelled`） | `turn_failed` | **`cancelPendingForSession` 清零悬空审批** + `lifecycle("interrupted")` + `markThreadIdle` |
| `stopSession()` | `session_closed` | 中断在跑 turn + 取消全部悬空审批（输出 `cancelledPendingIds`）+ 取消后台任务 + `unloadThread` + `lifecycle("interrupted")` |
| 其余（`app_thread.created` / `provider_session.updated` / `provider_thread.updated` / `node.updated` / `subagent.updated` / `steer.updated` / `command_output.delta` / `prompt_suggestion.updated` / `plan.updated`） | 原样写入 `event.kind` | `provider_thread.updated` 同步刷新 `session.providerThreadId` |

- **三家适配器能力矩阵（前端严禁按 provider 字符串写死分支，必须按能力声明渲染）**：

| 能力项 | Claude Code（`claude.ts`） | Codex（`codex.ts`） | Antigravity（`antigravity.ts`） |
|---|---|---|---|
| 本地传输协议 | `claude -p --input/output-format stream-json --verbose` | `codex app-server` 逐行 JSON-RPC | `agy_acp_server` ACP JSON-RPC v1 |
| 续跑 / 线程恢复 | `--resume <providerThreadId>` | `thread/resume` | `session/load`（需 `agentCapabilities.loadSession`） |
| 运行策略档位 | 4 档（映射到 `--permission-mode`） | 4 档（`approvalPolicy` + `sandbox`） | **仅 `full-access`**，其余抛 `unsupported` |
| 中途插话（`steerTurn`）/ 回滚 / 分叉 | 视 CLI 支持 | 全部支持 | **均 `unsupported`**（UI 按能力隐藏对应按钮） |
| 额度限流重置时间 | `rate_limit_event -> resetsAt` | `error.data.resetAt` | `error.data.resetAt` |
| 凭据红线 | 不读、不存、不转发任何登录态 | 同左 | 同左 |

#### D. `T3-EVENTS.md` 事件映射与现状缺口总表（已实现 vs 缺口）

| T3 领域事件 / 条目 | `cle-core@4f2b0a20` 现状 | 状态 | 缺口编号与 K8-3 应对 |
|---|---|---|---|
| 信封 `{sequence, commandId?, event}` + `afterSequence` 补发 + `unknown-event` 跳过 | `thread.events.replay` + `"thread.event"` 全局广播 + `thread-events.ts` | `[已落地]` | **缺口 G3 / G4**：`"thread.event"` 尚无服务端按 `threadId` 过滤；`replay` 未单独返回 `prunedUpTo`/`historyCursor` 且纯内存重启清空 → PR-1 客户端本地过滤 + 序号断层自动 `replay` + 首屏结合 `chat.history` 水合 |
| `run.created` / `run.updated`（含 `queued`/`waiting`/`interrupted`） | `thread-lifecycle.ts`（8 态）+ `thread-events-chat-bridge.ts`（`run.started/completed/aborted/failed`） | `[部分落地]` | **缺口 G2**：`queued` 排队入列与 `agent` `lifecycle` 细节尚未自动桥入 `threadEventsSubsystem` → PR-2 前置内核补桥，过渡期辅听网关 `"agent"` 事件 |
| 记录更换（`compaction` / 凌晨切 / 新会话） | `thread-events.ts` 已实现 `appendSessionReplaced`（3 原因：`compaction` / `midnight_rollover` / `new_session`） | `[部分落地]` | **缺口 G2**：`server-runtime-state.ts` 尚未把 `session.operation(compact)` 与会话轮换接到 `appendSessionReplaced` → 需在 PR-2 同批补桥 |
| `runtime-request.updated` + 子会话上浮 | `pending-requests.ts` + `child-requests.ts` + `thread.pending.{list,resolve,cancel}`（含取消原因持久化） | `[部分落地]` | **缺口 G2**：`exec.approval.requested/resolved` 与 `plugin.approval.*` 尚未在 `server-runtime-state.ts` 自动写入 `threadEventsSubsystem.pending`（目前仅 `thread-runtime.ts` 插件侧有 `pinkie.thread.pending`）→ PR-3 须先在 `cle-core` 统一桥接，UI 同步兼容 `exec/plugin.approval.resolve` |
| `command_execution`（`completionWake`）+ `run.background-work-cancelled` | `continuation-wake.ts`（`continuation_wake` / `continuation_cancelled`）+ `thread.background.list` | `[已落地]` | `agents-bridge` 已接线；内置会话的后台命令需在 G2 同步接入 `continuationTracker` |
| `message.updated` / `reasoning` / `tool` / `command_output` / `patch` / `plan.updated` | `agents-bridge` 已投影 `assistant_message` / `tool_call` / `command_output.delta` / `plan.updated`；内置聊天仍走网关 `"chat"` + `"agent"` 散流 | `[缺口/待补]` | **缺口 G2**：内置会话的 `agent` 各 `stream`（`thinking`/`tool`/`command_output`/`patch`/`item`）需补桥进 `thread-events`（或由 `apps/metre-web` 在 PR-2 阶段通过统一 `EventNormalizer` 同时消费 `"thread.event"` 与 `"agent"`/`"chat"`，待内核合桥后删掉直听分支） |
| `provider-session.*` / `provider-thread.*` / `provider-turn.*` | `src/gateway/agents-bridge/` 库层已完整实现并单测通过 | `[缺口/待补]` | **缺口 G1**：`createAgentsBridge` 尚未暴露网关 RPC（当前生产仍走插件 `pinkie.engines.*`）→ 须在 `cle-core` 新增 `agents.bridge.*` RPC 或把 `pinkie.engines.*` 底层切至 `createAgentsBridge` |
| `subscribeShell`（侧栏整行增量） | 暂无；当前靠 `sessions.changed` 触发重读 `sessions.list` | `[缺口/待补]` | **缺口 G3**：PR-1 沿用 `sessions.list` + `sessions.changed` 防抖刷新，后续视性能在 `cle-core` 增补 `thread.shell.list/event` |
| `file_change` 差异正文 / `checkpoint` / `rollback` / `queued-run` 重排 / `turnTokenUsage` 事件 | `cle-core` 仅 `patch` 含文件名，`sessions.usage` 为慢方法 | `[缺口/待补]` | **缺口 G5**：PR-4 差异面板先接现有 `pinkie.engines.diff` 与工作区 git diff 方法；`checkpoint.rollback` 在内核未提供前不放假按钮（遵循 `METRE-BOARD-SPEC.md`「做不了不放按键」） |
| C.le. 独有事件：`chat.side_result`、`terminal.data/exit`、`plugin.pinkie.*` | 保留原通道，不进 `thread-events`（对齐 `T3-EVENTS.md` §四） | `[保留]` | `apps/metre-web` 旁问、工作台终端与插件进度直连既有网关事件 |
| T3 明确不要的事件：`settled`/`snoozed`/`pinned`/`tags`/`PR`/`issue`/`guest-share`/`secret_request` | 不实现 | `[不要]` | 严格排除出 `apps/metre-web` 契约 |

---

## 3. 视觉 / 审批 / 分栏 / 按键逐项对照表

### 3.1 视觉规范对照表

| 维度 | 现行 Metre 注入实现（精确出处） | `apps/metre-web` 施工目标 | 验收标准 / 回归红线 |
|---|---|---|---|
| **日间主题令牌** | `laolao-metre-skin.css:994-1055`、`laolao-metre-board.css:9-18`、`laolao-metre-skin.css:1199-1202`：底 `#F7F6F3`、面/卡 `#FFFFFF`、正文 `#1B1A18`、次要 `#77736B`、侧栏次要 `#66625A`（≥4.7:1）、细线 `#E4E2DC`、强线 `#D3D0C8`、钴蓝强调 `#2F4BB0`（柔底 `rgba(47,75,176,0.10)`）、危险 `#A8432F`、侧栏 `#F0EFEB`（悬停 `#E8E6E0` / 选中 `#E1DED7`）；声部四色 `--metre-v1..v5`（`#2F4BB0`/`#6F8466`/`#7A7468`/`#B0463A`/`#B5B1A8`） | 完整迁入 `styles/tokens.css` 为唯一令牌源，彻底移除所有 `:not(#_m1):not(#_m2)` 权重 hack 与 `!important`；保持无玻璃（`backdrop-filter: none`）、无渐变、无粉色、无头像、无碧琪装饰元素 | 正文对比度 ≥ 4.5:1，侧栏日期/时间对底与选中行对比度 ≥ 4.7:1，控件边框 ≥ 3:1；零 `!important` |
| **夜间主题 & 高对比** | `laolao-metre-skin.css:1079-1105,1205-1208`、`laolao-metre-board.css:22-31`、`laolao-metre-contrast.css:13-23`：底 `#151514`、面 `#232321`、卡 `#1B1B1A`、正文 `#ECEAE4`、次要 `#918D84`、细线 `#272725`、强线 `#393835`、钴蓝 `#93A5EE` / `#8496E6`、危险 `#D0705A`、侧栏 `#111110`（悬停 `#1C1C1B` / 选中 `#292927`）；`@media (prefers-contrast: more)` 加深 `--metre-muted` 与线色 | 由 `<html data-theme="dark">` 与 `@media (prefers-contrast: more)` 驱动同一套语义变量，实时切换零闪烁 | 日/夜全场景通过对比度脚本与视觉 diff；高对比模式下次要字与线色同步加深 |
| **月度回顾顶栏（不遮舞台）** | `laolao-recap.css` + `laolao-recap.js` + `laolao-metre-skin.css`（验证见 `tests/metre-recap-and-motion.test.mjs:124-233`）：`order: -1` 顶部 52px 实底细条（`--metre-surface`），通过 `--metre-recap-h: 52px` 由首页引导区吸收高度；多行默认折叠，展开正文为 `position: absolute` 浮层不顶下输入框；短句无「展开」键，仅「收起」键；Esc 收拢并把焦点还给「展开」键 | `metre-recap-bar.ts` 作为首页顶槽独立组件渲染（1–7 日窗口），严格保持 52px 高度扣减与绝对定位展开层；设置页预览复用同卡片但剥离首页操作键 | 几何断言覆盖 `1440×900`、`1280×720`、`1024×700`：回顾卡在输入框下方占 **0px**，底部音乐厅舞台净高 **≥ 180px**，引导语区 **≥ 240px** |
| **`Andante ⌄` 速度芯片（含 `#839`）** | `laolao-metre-skin.js` + `laolao-metre-skin.css`（`#839` `4ab63b95`，验证见 `tests/metre-recap-and-motion.test.mjs:235-377`）：斜体衬线 `italic 500 13.5px/1.2 var(--metre-serif)`；4px 钴蓝脉动点按 `--metre-tempo-period`（`off: 0s`、`minimal: 0.75s`、`low: 0.91s`、`medium: 1.11s`、`high: 1.36s`、`xhigh: 1.82s`、`adaptive: 1.90s`、`max: 2.31s`、`ultra: 2.60s`）；切档播 360ms 钴蓝扫线（首帧不闪）；`#839` 静息态箭头 `right: 1px`，悬停/聚焦/展开三态 `padding-right: 16px` 且箭头内缩 `right: 4px`（展开旋转 180°）避开 `Andante` 尾字 `e` | `metre-controls-bar.ts` 原生组件实现（不再靠 `::before`/`content: attr()` 劫持 DOM 文本），直接渲染真实 `<span>` 斜体速度词 + SVG 箭头 + 独立 4px 拍点，保留完全一致的周期表、360ms 切档扫线及 `#839` 三态右让位几何 | 单测校验全部 9 档 `--metre-tempo-period`、首帧零扫线；截图与 bbox 测量断言悬停/聚焦/展开态箭头左缘严格大于 `Andante` 文本右缘（零重叠） |
| **克制动效与 `prefers-reduced-motion`** | `docs/UI-MOTION.md`、`laolao-motion-system.css`、`laolao-metre-skin.css:2531-2551`、`laolao-recap.css`：变量 `--motion-instant: 90ms` / `--motion-fast: 160ms` / `--motion-base: 220ms` / `--motion-slow: 420ms`；仅动画 `transform/opacity/color`；Baton/Virtuoso 按压 `scale(0.975)` + 260ms 钴蓝提示（不干扰 `<=840px` 缩写）；同时支持 `@media (prefers-reduced-motion: reduce)` 与 `[data-pinkie-reduce-motion]` | 全部动效收口至 `styles/motion.css`，所有过渡引用 `--motion-*` 变量；两套减动效开关同时归零时长与位移；页面入场不从 `opacity: 0` 起（防止 WebKit 分屏停时钟黑屏） | 静态检查禁动画 `width/height/top/left`；减动效模式下 `getComputedStyle` 断言 `animationName === 'none'` 且 `transitionDuration === '0s'` |
| **`<html lang="zh-CN">` 中文字形（`8ad73e7b`）** | `tools/ui-parity/bundle.py:279-290` 在覆盖 C.le. 模板时将 `<html lang="en">` 规范化为 `<html lang="zh-CN">`，配合 `--metre-sans` 中文字体栈，修复 Windows Chromium 日文异体字回退 | `apps/metre-web/index.html` 源码即声明 `<html lang="zh-CN">`（零运行期补丁），`tokens.css` 固化 `--metre-sans` / `--metre-serif` / `--metre-mono` 栈 | HTML 静态单测 + Windows Chromium 截图实测「直/骨/关/复」等高敏感字形为简体中文，无日文回退 |

### 3.2 审批流对照表

| 维度 | 现行 Metre 注入实现（精确出处） | `apps/metre-web` 施工目标 | 验收标准 / 回归红线 |
|---|---|---|---|
| **`exec` / `plugin` 审批卡与待办合成** | `laolao-metre-perm.js:183-250`、`laolao-metre-perm.css`：换皮原生 `openclaw-exec-approval` Modal，向 Shadow DOM 注入 `inset: 0; height: fit-content; margin: auto; transform: none` 解决 `translate(-50%,-50%)` 奇数高半像素发虚；中文化副标题/倒计时每秒刷新；英文标签转中文别名；卡内追加 `.pk-perm-q` 列其余待批项；`zh()` 过滤英文堆栈不上界面 | `metre-approval-modal.ts` 原生 `<dialog>` 居中（天然整像素，无需 Shadow DOM `adoptedStyleSheets` 补丁）；统一消费 `thread.pending.list({ includeDescendants: true })` + `"thread.event"`（`pending_request`），将 `exec_approval`、`session_action_approval`、`user_question` 及后代子会话上浮请求合为单一视图（带 `childTitle` 标签与来源跳转），解决「打开前就在等的审批拿不到」缺口 | 打开新窗口/刷新后，此前已挂起的审批与子会话审批 100% 出现；卡框与按钮 1px 线在 1x/2x DPR 下无半像素发虚；错误文案零英文堆栈/JSON 泄漏 |
| **一键批准 / 拒绝 / 取消原因** | 首条支持原生三决（允许一次 / 始终允许 / 拒绝）；排队列表每条提供「允许一次（钴蓝描边）/ 拒绝」，调 `exec.approval.resolve` / `plugin.approval.resolve`；操作时禁用该行按钮，失败行内写 `data-error`；后台时经 `laolao-run-notify.js` 发标题 `? ` / 任务栏 / 系统通知 | 主卡提供「允许一次 / 始终允许（仅 `allowedDecisions` 允许时）/ 拒绝（可展开附理由）」；排队列表每条一键批/拒；写入走 `thread.pending.resolve` / `thread.pending.cancel`（`reason` 持久化至 `record.resolution`，对齐 `96eab776`），在 G2 未全桥前兼容直调 `exec/plugin.approval.resolve`；中断或关闭会话自动清零悬空审批 | 契约测试覆盖：批准、拒绝带 `reason` 后断线重连 `replay` 仍读回 `resolution.reason`、重复 resolve 幂等、父会话代批后代请求、断跑后悬空审批数为 0 |
| **放手程度与允许清单** | `laolao-metre-perm.js:61-75`（`exec.approvals.get/set` 带 `baseHash` 乐观锁最多重试 3 次，改 `agents.metre` 的三档：自动/问我/不跑命令）+ `laolao-metre-engine.js`（外部引擎 4 档：`full-access`/`auto`/`auto-accept-edits`/`approval-required`）+ `laolao-metre-allow.js`（允许清单增删） | 统一放手程度选择控件：内置会话走 `exec.approvals.get/set`（保留 `baseHash` 3 次冲突重试）；外部引擎会话走适配器 `RuntimePolicy`（自动受 `maxRuntimeMode` 封顶，Antigravity 等仅支持 `full-access` 的引擎按能力只显可用项并给出中文说明） | `baseHash` 冲突模拟测试 3 次内自动合并成功；Antigravity 不展示虚假的「每步都问」选项 |
| **权限托盘避让与浮层定位** | `laolao-metre-perm.js:259-269`、`laolao-metre-perm.css:100-136`、`laolao-metre-engine.js:196-206`：底栏芯片 `pk-perm-chips` 随窄宽收拢至第 3 档 `⋯` 溢出键，永不把发送键挤换行；浮层按 `anchor` 上下最大空间动态算 `maxHeight: clamp(120, room, 520)`，优先朝上且下沿贴齐输入框上沿不压输入框/托盘 | 抽离公共 `FloatingAnchor` 定位器与统一 `z-index` 阶梯（内容 `1` → 顶栏/底栏 `20` → 停靠副栏 `40` → 窄屏浮层 `60` → 悬浮菜单/Popover `120` → 审批 Modal `200` → 锁屏幕布 `300`）；底栏容器使用 `ResizeObserver` 自适应折叠非核心芯片进 `⋯`，绝不遮挡输入框、托盘或发送键 | `1440×900` / `1024×700` / `820×1180` / `320×420` 几何断言：任何浮层/菜单 bbox 与发送键、输入区、托盘零重叠且不裁切出视口 |
| **锁定与解锁** | `laolao-metre-lock.js` + `.css`：`pinkie.guard.metreStatus` / `metreUnlock` / `metreLock`；锁定态显示全屏幕布 `laolao-metre-lock-curtain` 含密码表单、错误反馈、`COOLDOWN` / `lockedUntil` 倒计时、`Escape` 关闭弹窗、派发 `pinkie:metre-lock-change` | `metre-lock-gate.ts` 挂于 `metre-app.ts` 顶层，未解锁时惰性挂载锁屏幕布并阻断底层对话渲染与键盘穿透（对底栏设 `inert`），保留 `COOLDOWN` 倒计时与状态同步；锁定期间预览卡与通知不泄露会话正文 | 锁定态按任意全局快捷键（`⌘K`/`?`/`⌘1`）均不穿透；错误密码触发冷却后提交按钮禁用至倒计时归零；解锁后自动恢复事件订阅 |

### 3.3 分栏与多会话并行对照表

| 维度 | 现行 Metre 注入实现（精确出处） | `apps/metre-web` 施工目标 | 验收标准 / 回归红线 |
|---|---|---|---|
| **主栏 / 副栏停靠与窄屏浮层（含 `#834`）** | `laolao-metre-board.js:160-200`、`tests/metre-overlay-hamburger-click-real.test.mjs`（`#834` `daa27f72`）：`PANEL_MIN = 400`、`CHAT_MIN = 520`；`room >= 920px` 时右侧停靠（宽 `clamp(400, saved || 0.42*room, min(room-520, 900))`，存 `pk.metre.board.width`，拖左手柄/双击复原）；`room < 920px` 退为覆盖浮层（`bottom: var(--metre-bs-room, 0px)`，且**顶部让出顶栏高度，汉堡键 `.topbar-nav-toggle` 必须可点击**）；自动隐藏侧栏浮出时不触发停靠/浮层跳变 | `metre-split-layout.ts` 统一承载右侧副栏（可切换「子会话详情 / 总谱 / 差异审阅 / 工作台」）：严格沿用 `400 + 520 = 920px` 阈值与拖拽持久化；窄屏浮层通过布局区本身位于顶栏之下（天然 `top: var(--topbar-h)`），从结构上彻底杜绝 `#834` 盖住汉堡按钮；子会话在侧栏嵌套 + 右栏打开，**不切模式、父会话不丢、返回零重载** | `820×900` 打开浮层后对汉堡按钮执行 `elementFromPoint` 命中为 `true` 且真点击立刻展开抽屉（含反例变异测试）；侧栏浮出/收起时副栏模式零跳变 |
| **看板 `all` 栏与 K8-4 总谱解耦** | `laolao-session-board.js`（借住总谱第 9 张 `all` 卡，数据源为全模式 `sessions.list`，与单会话总谱同名不同源；且「还有 N 个在跑」仅加未使用的 `is-unfolded` 类属假按键，见 `METRE-BOARD-SPEC.md` §3.3/§4） | 按 `METRE-BOARD-SPEC.md` §一：单会话总谱只保留回答 5 个核心问题的区块（每问只答一次、删除重复数字与全部示意假图、未就绪显示「正在读取…」）；将「全部会话」拆为独立的 `metre-ensemble-view.ts`（侧栏「在跑 N」胶囊呼出），彻底移除 `MAX_VISIBLE` 死截断，实现真实折叠/展开与 `sessions.usage` 行内展开 | `metre-board-ensemble-columns` 跨 `1440/1024/820 × 日/夜` 列对齐零错位；按键契约测试覆盖总谱全部按钮（含外部引擎停止走 `stopSession`/`pinkie.engines.stop` 而非误走 `chat.abort`） |
| **并排答（Side-by-Side）** | `laolao-side-by-side.js` + `cle-core` K6-8c 已迁入 `ui/src/pages/chat/side-by-side-controller.ts`（`#57` `ef08a63b`）：输入框开关（单次生效）+ 回复条「并排再答」；双模型并行流式渲染；提供「留下这一边 / 都不留，回到刚才」与单边停止；校验两模型不同、禁附件、比较态锁普通发送 | `metre-side-by-side.ts` 直接复用 `cle-core` 的 `side-by-side-controller` 状态机，以双列等宽卡片嵌入主对话流，支持窄屏自动折为标签页/上下两栏切换，采纳后无缝刷新历史版本切换器 | 单测 + 浏览器实测覆盖：开启→双流→单停→采纳/放弃→锁发送解锁全闭环，无残留临时会话键泄漏至侧栏 |
| **断线与离线态** | `laolao-metre-board-data.js:374-420`、`K8-mac-audit.md` §9.1、`K8-win-audit.md` §5：断网后顶条提示「断线：连接断了，正在重连…」，在跑行变「断线前在奏」，暂停/收住按钮禁用，恢复后自动重读一致 | `metre-app.ts` 监听 `gateway-client` 连接状态：断线立即展示顶部细横幅（不挤压舞台几何），所有 `running` 声部与任务态降级标记「断线前在奏」，所有写操作按钮禁用并附中文原因；恢复后自动执行 `thread.events.replay(afterSequence)` + `thread.pending.list` 增量对齐 | 隔离 E2E 跑满 **30 秒断线窗口**（填补 `K8-win-audit.md` §2 缺口）：断线态标签正确、恢复后双窗口与服务端逐条一致、零 `pageErrors` |
| **滚动锚点** | `laolao-metre-board.js:230-241` `keepPlace()`、`tests/metre-board-scroll-e2e.test.mjs`（1500px/900px 刷新不跳） | ① 主时间线：距底 `<= 48px` 自动粘底跟随流式输出，用户向上滚动即锁定阅读位置并展示「回到底部」胶囊；② 历史分页上拉：记录首可见消息 `offsetTop` 差值原地补偿；③ 总谱/副栏：每次局部重渲染用可视区首个 `data-block-id` 锚点校正 `scrollTop`（误差 `< 1px`） | 1440px / 1024px / 820px 下连续推送 50 条事件与 10 次总谱刷新，用户停留在中段时可视锚点位移 `<= 1px` |

### 3.4 按键、键盘无障碍与快捷键冲突矩阵

#### A. 关键交互按键与无障碍契约

| 控件 / 流程 | 现行实现与近期修复 | `apps/metre-web` 目标契约 |
|---|---|---|
| **引擎菜单 Esc 回焦点 & 重画保活（`#842`）** | `laolao-metre-engine.js`（`9b181d1b` + `1b0f9b03`、`tests/metre-engine-menu-esc.test.mjs`）：菜单打开时 `window` 捕获阶段拦截 `Escape`（`preventDefault` + `stopImmediatePropagation`），关菜单并归还焦点至触发芯片，不穿透抽屉/总谱；`paintDock` 重画前记录聚焦芯片索引，重画后恢复焦点；菜单关闭时 Esc 完整放行 | `FocusManager.pushLayer({ id: 'engine-menu', anchorEl, onDismiss })` 统一托管；组件采用 Lit 细粒度差分更新（不整片销毁重建节点），从根源避免刷新冲掉焦点，同时对动态芯片列表提供 `anchorKey` 焦点兜底；单测与浏览器测试保留 `#842` 全部正反例 |
| **思维档位 Popover（`Andante ⌄`）** | `laolao-metre-skin.css:2051-2075`：滑块 + 音乐速度标题 + 拍点；依赖原生 `<details>` 与 `input[type=range]` | 触发按钮带 `aria-haspopup="dialog"`、`aria-expanded`、`aria-controls`；面板内支持 `ArrowLeft/Right` 逐档步进、`Home/End` 跳首尾、`Esc` 关闭并归还焦点到 `Andante ⌄` 芯片；`aria-valuetext` 播报「Andante · 高思考」 |
| **发送 / 停止 / 跳过 / 排队** | `laolao-metre-prefs.js`（`sendKey`: `enter` / `modifier-enter`）、`laolao-metre-workspace.js`（K2：运行中 `Esc` 停、空闲 500ms 双 `Esc` 清空）、`laolao-metre-queue.js`（上移/下移/编辑/立即插话/清空）、`laolao-ask-user.js`（`Esc` 或按钮暂缓/跳过） | 发送严格校验 `!event.isComposing && event.keyCode !== 229`；运行中按发送默认进 30px 紧凑队列（支持一键「现在插话」）；运行中按 `Esc` 停当前轮（内置走 `chat.abort`，外部引擎走 `stopSession`）；提问卡支持键盘方向键选选项 + `Enter` 提交 + `Esc`/「稍后再答」跳过；**修复现存 `metre-board-button-contract-e2e` 已知 skip 的记忆行内编辑 Esc 死代码**（行内编辑 `Esc` 必取消编辑、归还焦点且不关总谱） |

#### B. 全局快捷键冲突矩阵（`ShortcutRouter` 8 层优先级栈）

所有键盘事件由 `apps/metre-web/src/a11y/shortcut-router.ts` 在单一捕获入口分发，**严格按优先级 1 → 8 仲裁，命中即止，严禁多处散落 `window.addEventListener('keydown')` 互相踩踏**：

| 优先级 | 场景层 | `Escape` 行为 | `Enter` / `⌘·Ctrl+Enter` | `?` / `⌘·Ctrl+/` | `⌘·Ctrl+B` | `⌘·Ctrl+K` / `1..9` / `⌃Tab` |
|---|---|---|---|---|---|---|
| **1** | **IME 组字态**（`isComposing \|\| keyCode===229`） | 放行给输入法 | 放行给输入法 | 放行 | 放行 | 放行 |
| **2** | **锁屏幕布 / 审批 Modal** | 锁屏弹窗可取消，全屏锁屏幕布禁止穿透；审批 Modal 仅关次级理由框，不误拒主审批 | 表单提交 / 确认焦点按钮 | 拦截禁用 | 拦截禁用 | 拦截禁用 |
| **3** | **顶层浮层 / Popover**（引擎菜单 `#842`、思考档位、放手程度、会话详情、筛选菜单、聚焦态预览卡、月回顾展开层） | **关闭当前最顶层一项，焦点归还触发锚点，绝不穿透** | 激活当前菜单项 | 穿透仅在非输入菜单时禁止 | 关浮层或拦截 | 仅 `⌘K` 先关浮层再开命令面板 |
| **4** | **工作台代码编辑器 / 终端**（Monaco / CodeMirror / xterm） | 归编辑器/终端 | 归编辑器/终端 | 归编辑器（输入 `?`） | 归工作台自身侧栏（不切主侧栏） | `⌘K` 视焦点策略；数字键放行 |
| **5** | **行内输入/编辑态**（项目记忆行内编辑、搜索框、允许清单输入） | **仅取消当前行内编辑并归还焦点，不关总谱/抽屉** | 提交行内编辑 / 执行搜索 | 输入字符 `?` | 主侧栏切换（非编辑器） | 输入框内放行默认编辑行为 |
| **6** | **对话辅助层**（斜杠菜单、引用回复 pill、旁问结果、页内查找、`ask_user` 卡） | 依次关闭最上层辅助元素 | 斜杠选命令 / `ask_user` 提交 | 聚焦文本输入时输入 `?` | 切换主侧栏 | 正常生效 |
| **7** | **副栏 / 总谱浮层**（`overlay` 模式或焦点位于副栏内） | 关闭副栏/总谱，焦点回呼出按钮 | 激活焦点控件 | 非输入态唤出快捷键一览 | 切换主侧栏 | 正常生效 |
| **8** | **主工作区默认态** | **在跑**：停本轮；**空闲且输入框有字**：500ms 内连按两下清空输入框 | 按 `sendKey` 偏好发送或换行（运行中入队） | 非输入态单按 `?` 或任意态 `⌘/`(`Ctrl+/`) 开/关快捷键一览 | `⌘B`（macOS）/ `Ctrl+B`（Win/Linux）切换主侧栏 | `⌘/Ctrl+K` 命令面板；`⌘/Ctrl+N` 新会话；`⌘/Ctrl+1..9` 跳过隐藏行切第 N 会话；`Ctrl+Tab / Ctrl+Shift+Tab` 切上下会话 |

---

## 4. PR 拆分路线图与逐单门禁

为避免巨石 PR 与回归黑洞，K8-3 拆分为 **6 个可独立评审、逐单合入、单单可回滚** 的小 PR（配合 2 个前置/并行内核薄桥 PR 补齐缺口 G1/G2）：

| PR 编号 | 主题与目标 | 前置依赖 | 改动仓库与文件边界 | 必须通过的自动化门禁 | 严禁越界红线 |
|---|---|---|---|---|---|
| **前置内核 PR-0a / 0b** *(可选并行)* | **补齐契约缺口 G1 & G2**：<br>0a：在 `cle-core` 将 `agent` 流、`exec/plugin.approval.*`、`session_replaced` 桥入 `threadEventsSubsystem`；<br>0b：将 `agents-bridge` 暴露为网关 RPC | `cle-core@4f2b0a20` | 仅 `cle-core/src/gateway/server-runtime-state.ts`、`server-methods/` 及对应 Vitest 单测 | Vitest 全绿 + 现有网关 RPC 鉴权/限流回归全绿 | 不改现有 `chat`/`agent` 原始广播格式（向后兼容旧 Control UI） |
| **PR-1** | **骨架与只读连接**：建立 `apps/metre-web/` 工程、`/metre/` 静态托管与 CSP、`lang="zh-CN"`、`tokens.css`/`motion.css`、`gateway-client` + `thread-stream-client` + 侧栏只读会话树 | 无（可立即独立评审） | `cle-core/apps/metre-web/`、`cle-core/pnpm-workspace.yaml`、`cle-core/src/gateway/{control-ui-routing,control-ui,server-http}.ts` | ① `pnpm --filter metre-web build` & Vitest 单测（`replay` 3 场景、断层补洞、未知 `kind` 跳过）；② 路由/CSP 集成测试；③ `super-pinkie` 24 张存量视觉基线零变化 | 绝不改动 `/` Control UI 行为；不修改 `super-pinkie/ui/injections/`；单文件 `<= 1500` 行；零 `!important`；零第三方品牌词 |
| **PR-2** | **时间线与事件流**：`thread-store` 纯函数投影、`metre-timeline`、`metre-turn-item`、流式渲染、`session_replaced` 显性提示横幅、`continuation_wake` 提示、粘底/上滚锚点、30s 断线重连一致性 | PR-1（建议 PR-0a；若 0a 未合则先经 `EventNormalizer` 双源兼容并在代码中标 TODO） | 仅 `cle-core/apps/metre-web/src/{state,components/thread}/` 及对应测试 | ① 纯单测覆盖全部 `turn-item` 与 3 种 `session_replaced`；② 浏览器隔离 E2E 验证 **30s 断线重连逐条一致** + 双窗口同会话一致 | 不触碰旧 Control UI；不得在组件内直接 `querySelector` 读其他区块 DOM 拼数据（严守 N2 单一事件源） |
| **PR-3** | **审批与控制条**：统一整像素审批 Modal + 排队批/拒 + 子会话上浮审批 + `thread.pending.cancel` 原因持久化、`ask_user` 卡片、Metre 锁屏门禁、底栏控制条（`Andante ⌄` `#839`、思考档位 popover、Baton/Virtuoso、引擎芯片、紧凑 30px 队列、发送/停止/跳过） | PR-2（建议 PR-0b；若 0b 未合则引擎操控兼容 `pinkie.engines.*`） | 仅 `cle-core/apps/metre-web/src/components/{approval,thread}/`、`a11y/focus-manager.ts` 及测试 | ① 审批契约单测（含 `reason` 持久化、后代代批、断跑清零）；② 浏览器测试验证 `#839` 箭头避让、9 档节拍周期、锁屏阻断穿透；③ 托盘零重叠几何测试 | 绝不绕过 `operator.approvals` 权限；绝不读取/存储/打印任何外部引擎凭据；Antigravity 不暴露不支持的策略档位 |
| **PR-4** | **分栏与键盘无障碍**：主栏/副栏停靠（`>=920px`）与窄屏浮层（`#834` 顶栏避让）、K8-4 事件流总谱 + 独立 `all` 全部会话视图（清零假按键）、并排答双栏、差异审阅面板、`ShortcutRouter` 8 层矩阵（含 `#842` Esc 回焦点保活与修复记忆编辑 Esc 死代码） | PR-3 | 仅 `cle-core/apps/metre-web/src/components/panes/`、`a11y/shortcut-router.ts` 及 E2E 测试 | ① WebKit + Chromium 双核按键契约测试（正例 + 反例变异）；② `#834` 820px 汉堡命中测试；③ `#842` Esc 焦点保活测试；④ 滚动锚点 1440/1024/820 零跳动测试 | 差异审阅库引入前须完成许可原文核对并入 `THIRD_PARTY_NOTICES.md`；无后端支持的按钮一律不放 |
| **PR-5** | **视觉对齐与灰度切换（K8-5 前半段）**：月回顾 52px 顶栏、像素 M / 黑猫状态条 / 音乐厅舞台、高对比与减动效全核、T3/Metre 并排功能键位核验图、接入默认 **OFF** 的「新版 Metre」设置开关与一键回退、`super-pinkie` 更新 `core-manifest.json` | PR-4 | `cle-core/apps/metre-web/src/components/shell/`、`super-pinkie` 设置页开关接入（默认 OFF）+ `core-manifest.json` + 新增 `tools/pr-shots/metre-web-*.mjs` & `tests/visual-metre-web-baseline.test.mjs` | ① **存量 24 张基线（`visual-real-baseline.test.mjs`）<= 0.1% 全绿**；② 新前台 `1440×900` & `1024×700`（+ `820×1180`）× 日/夜 × WebKit/Chromium 全量截图通过与人工逐图签核；③ 默认 OFF 回归测试 | **默认开关必须为 OFF**；未经用户实测 3 天以上并明确点头，禁止改默认 ON；禁止改动老 24 张视觉基线 |
| **PR-6** | **退场旧注入（K8-5 后半段）**：删除老 Metre 注入脚本与样式（`ui/injections/laolao-metre-*.{js,css}` 中仅属旧前台部分），同步收紧 `regions.json`、`laolao-head.fragment.html` 与 `tools/health/baseline.json` 棘轮 | PR-5 默认开启后稳定保留老界面 **>= 2 个正式版** + **用户明确点头** | `super-pinkie/ui/injections/`、`tools/health/baseline.json`、旧测试迁移/清理 | 全量 `node tools/release-gate/run-tests.mjs` + `code-health-ratchet.test.mjs` + `ui-region-ownership.test.mjs` 全绿 | 保留五个老模式所有文件零受影响；删除旧文件前确认无任何跨模式共享依赖被误删 |

---

## 5. 截图验收方案（双核 + 双视口 + 机器与人工双轨）

严格对齐现行 `tests/visual-real-baseline.test.mjs`（201 行）、`tests/visual/lib/real-harness.mjs` 与 `tools/pr-shots/`（参照 `metre-engine-menu-esc.mjs` 与 `b11-metre-walkthrough.mjs` 规范）：

### 5.1 双轨机制与环境纪律

1. **隔离零污染纪律**：全部截图与回归在随机空闲端口（`listen(0)`，显式拒绝 `18789`）与临时状态目录运行，严禁触碰 `/Applications/超級碧琪.app`、`~/.openclaw` 或正式 `18789` 网关；执行单浏览器实例串行（`--test-concurrency=1`）。
2. **轨 A — 存量零回归保护（现有 24 张基线）**：
   - 运行既有 `node --test tests/visual-real-baseline.test.mjs`（固定 `1280×800`，12 场景 × 日/夜，`tests/visual/real-baseline/{linux,win32}/`）；
   - 阈值：`MAX_DIFF_PERCENT = 0.1`（`<= 0.1%` 像素差），重复抓取 `PINKIE_VISUAL_REPEAT=3` 必须 **0 px 抖动**；CI 严禁 `PINKIE_VISUAL_UPDATE=1`。PR-1～PR-5 期间此轨必须保持 100% 绿灯。
3. **轨 B — `apps/metre-web` 专项截图验收（新增）**：
   - 专项 PR 截图脚本：`tools/pr-shots/metre-web-suite.mjs`（标准接口：`node tools/pr-shots/metre-web-suite.mjs --out <dir>`，产出 PNG + `shots.jsonl`（含 `name/file/os/browser/width/height/bytes/sha256`）+ `report.json`（含对比度/几何/焦点/错误断言））；
   - 专项基线回归：`tests/visual-metre-web-baseline.test.mjs`（自 PR-5 起锁定 `tests/visual/metre-web-baseline/{darwin-webkit,linux-chromium,win32-chromium}/`，阈值同为 `<= 0.1%` 且同机 `repeat=3` 0 px 抖动）。

### 5.2 视口 × 主题 × 浏览器内核矩阵

| 维度 | 必测组合 | 覆盖目的 |
|---|---|---|
| **视口** | **`1440×900`**（必测主宽屏）<br>**`1024×700`**（必测紧凑屏）<br>**`820×1180`**（窄屏专项） | `1440×900` 验停靠副栏与完整音乐厅舞台；`1024×700` 验临界空间（回退/收拢/月回顾 52px 不遮舞台 ≥180px）；`820×1180` 验 `#834` 浮层让出汉堡键与 `#842` 引擎菜单 |
| **主题** | **`day`（日间）** × **`night`（夜间）** | 验证全部 `--metre-*` 令牌、对比度、阴影与高对比回退 |
| **双内核** | **macOS：Playwright WebKit + Chromium**<br>**Windows / Linux CI：Playwright Chromium（Win 含 `msedge`）** | WebKit 对齐 macOS WKWebView（滑块、分屏动画时钟、整像素 Modal）；Chromium/Edge 对齐 Windows WebView2（`lang="zh-CN"` 中文字形与高 DPI 清晰度） |
| **确定性冻结** | `installRealCaptureFontFreeze(browser)` + `lockPerfClock: true` + `animations: 'disabled'` + `caret: 'hide'` + 固定 `FROZEN_TIME_MS` | 消除时钟、光标、字体晚载与动画相位导致的假 diff，确保 `repeat=3` 严格 `0 px` 抖动 |

### 5.3 核心验收场景清单（12 场景）与人工逐图核验表

每项场景在 `1440×900` & `1024×700`（标 `*` 者加拍 `820×1180`）× 日/夜拍摄，并在 `report.json` 附自动指标：

| # | 场景 ID | 覆盖范围与自动断言要点 |
|---|---|---|
| 1 | `mw-home-recap` | 空态首页 + 像素 M + 52px 月回顾顶栏（折叠/展开两态）+ 底部音乐厅舞台；断言舞台净高 ≥ 180px、回顾卡遮挡舞台 = 0px |
| 2 | `mw-timeline-stream` | 长对话 + 思考块 + 工具调用 + 命令输出 + `session_replaced` 换记录分隔条 + 上滚悬浮「回到底部」胶囊 |
| 3 | `mw-tempo-chip` | 底栏 `Andante ⌄` 静息 / 悬停 / 展开三态 + 思考档位 Popover；断言 `#839` 箭头左缘 > 文本右缘、零裁切 |
| 4 | `mw-engine-menu-esc`* | 引擎菜单打开态 vs 按 `Esc` 关闭态；断言 `#842` 菜单消失、焦点回芯片且重画 4.6s 后焦点仍在芯片、不触发抽屉/总谱 |
| 5 | `mw-approval-queue` | 审批 Modal（含主卡 + 多条排队 + 子会话上浮标识）+ 底栏权限托盘；断言整像素居中、按钮无换行、与托盘零重叠 |
| 6 | `mw-ask-user` | `ask_user` 单选/多选 + 自填框 + 「稍后再答/跳过」状态 |
| 7 | `mw-split-board`* | 主对话 + 右侧总谱（1440 停靠 / 820 浮层）；断言 820 浮层下 `.topbar-nav-toggle` `elementFromPoint` 命中且可点开（`#834`），且总谱零示意假图 |
| 8 | `mw-ensemble-all`* | 独立「全部会话」看板（含展开真实超 12 行与行内 `sessions.usage` 详情）；断言多列水平对齐不抖 |
| 9 | `mw-side-by-side` | 并排答双栏流式完成态（「留下这一边 / 都不留」动作条） |
| 10 | `mw-diff-panel` | 右侧差异审阅文件树 + 代码差异视图 |
| 11 | `mw-offline-recover` | 断线离线横幅 + 声部「断线前在奏」+ 写按钮禁用态 |
| 12 | `mw-lock-curtain` | Metre 锁屏幕布 + 密码框 + 冷却提示态 |

**交图前人工逐图核验清单（PR-5 评审必签，配合「T3 原版 / Metre 新版」并排键位对照图，遵循 `METRE-NEXT.md` K8-3 第 4 条）**：
- [ ] **纯品牌零泄漏**：全图无 `T3`、`OpenClaw`、`OpenMaus`、`Artifacts` 或任何第三方字标与「第三方许可」弹层（`#822`）；
- [ ] **中文字形与文案纯净**：Windows/Chromium 图上中文无日文异体字回退（`lang="zh-CN"`），无英文原始报错/堆栈/未翻译字段；
- [ ] **对比度与清晰度**：正文 ≥ 4.5:1、侧栏弱化字 ≥ 4.7:1、按钮/卡片 1px 描边清晰无半像素发虚；
- [ ] **几何零遮挡**：月回顾顶栏 0px 遮挡舞台、`Andante ⌄` 箭头不压尾字 `e`（`#839`）、820 浮层不压汉堡按钮（`#834`）、浮层不压输入盒与托盘、按钮不挤换行；
- [ ] **动效与减负**：减动效模式截图无残影或停在半透明中间态；
- [ ] **功能键位逐项对照**：与 T3 Code 对应画面并排对比，线程列表、子任务嵌套、审批、提问、放手程度、引擎/模型/思考档位、差异审阅、排队/插话/停止全部有真后端按钮，无假按键。

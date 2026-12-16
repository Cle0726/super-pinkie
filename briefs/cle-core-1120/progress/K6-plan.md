# K6 · 界面迁入 cle-core 源码（首期蓝图 + 第 1 块实施详设）

> 本文件是 **纯文档蓝图**，由 mk15-blueprint 依据实测（`briefs/maintenance-1120/HOTSPOTS.md`、`ui/parity-policy.json`、`ui/injections/`、`ui/injections/REGIONS.md`、只读参考 `/Users/Admin/pinkie-mac/cle-core-c7` @ `37189022`）写成于 2026-12-01，未改动任何源码。
> 依据：`briefs/cle-core-1120/PLAN.md` K6（第 146–152 行）——**一块一 PR、逐像素一致、两仓同合、棘轮基线每块缩小**。
> 前置：K5-3 切换发版、K5-5 清理完成（`K5-5-cleanup-plan.md`）。K5-5 只删内核旧路，**不碰 `ui/injections/`**；K6 才逐块搬皮肤。

## 接力卡（最后更新：2026-12-01，mk15-blueprint @ Mac wt-mk15-plan）

- 状态：蓝图完成，未开工；等待 K5-3/K5-5。
- 已完成：30 个热点交叉核对、4 个候选模块与 cle-core 落点映射、前 5 块评分、第 1 块（resume）实施详设。
- 下一步：K6-1 在 cle-core 仓库开分支 `ui/k6-1-resume`，按第 4 节写 `chat-resume.ts`。
- 待用户决定：无（若第 1 块验收通过，直接进第 2 块）。

---

## 1. 现状与边界

| 事实 | 依据 |
|---|---|
| 单 UI 入口：`ui/injections/laolao-head.fragment.html`，296 行、291 个资源引用，全部 `?v=@hash` | 实测 |
| 注入文件按 13 个区域登记（`ui/injections/regions.json` / `REGIONS.md`，296 个文件） | 实测 |
| `ui/parity-policy.json` 的 `native_only_assets` 只有图标 + 4 个启动图，`platform_differences` 为 `[]` | 实测 |
| cle-core `ui/src/` 571 个文件，Lit + TS；对话页 `chat-page.ts`（`openclaw-chat-page`）、`chat-pane.ts`（`openclaw-chat-pane`）、`chat-history.ts`、`chat-composer.ts`（2455 行）、`app-sidebar.ts`（1750 行）、`app-host.ts`（`openclaw-app` / `openclaw-app-shell`） | 实测 |
| cle-core 已有手动压缩 UI：`chat-composer.ts` 的 `CONTEXT_NOTICE_RATIO 0.85` / `CONTEXT_COMPACT_RATIO 0.9`、Compact 按钮、"Context compacted" toast；RPC `sessions.compact`（`ui/src/lib/sessions/index.ts:340`） | 实测 |
| cle-core 主题：`ui/src/app/theme.ts` 为 `claw|knot|dash|custom` × `system|light|dark`；`styles/base.css` 用 `[data-theme-mode]` / `[data-theme]`，**没有 `light-dark()`** | 实测 |
| cle-core 源码内没有 `C.le.` 品牌字样、没有 `pinkie-*` 标记 | 实测 |
| `chat-pane.ts` 已有断线重连（`applyGatewaySnapshot`），但**没有** `visibilitychange` / `pageshow` / `online` 监听 | 实测 |

**K6 的硬约束**（每块都要满足）：

1. 迁移后视觉逐像素一致（`tests/visual-baseline.test.mjs` 12 场景 × 2 主题，≤0.1% 差异，3× 确定性 0 抖动）。
2. 不新增 `!important`、不新增 `MutationObserver`（`laolao-dom-watch.js` 是唯一子树观察器）、不新增 `window.__*` 全局（新全局挂 `window.Pinkie.<region>`，迁进 cle-core 的代码则直接用组件状态）。
3. 不破坏 6 模式（4 主题 × 明暗）与 light-dark 兼容：cle-core 用 `[data-theme-mode]`/`[data-theme]`，Pinkie 迁入的 CSS 必须换成这两组属性选择器，不得引入 `light-dark()`。
4. 棘轮基线每块同步缩小（`node tools/health/measure.mjs --write-baseline` 与删除同提交）。
5. 两仓 PR 成对：cle-core 先合、发内核小版本；碧琪后合（升 `core-manifest.json` + 删注入文件）。

---

## 2. 前 5 块迁移优先级（客观评分）

评分维度（各 1–5 分，越高越好）：**热度**（HOTSPOTS 修复提交数）、**边界**（改的是事件/数据还是抢 DOM）、**可测**（能否独立单测 + 真实 harness）、**低重叠**（cle-core 已有实现越少越高）、**体量**（越小越高）、**低风险**（回退越容易越高）。满分 30。

| 排名 | 模块 | 热度 | 边界 | 可测 | 低重叠 | 体量 | 低风险 | 总分 | 结论 |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | `laolao-resume.js`（2611 行，15 次修复，#10） | 5 | 5 | 4 | 4 | 2 | 4 | **24** | **首块**：纯行为（监听前后台 + 重拉当前会话），不抢 DOM |
| 2 | `laolao-session-list.js`（918 行，10 次，#18） | 4 | 3 | 5 | 3 | 4 | 3 | **22** | 标题规则已与 `session-titles.mjs` 双向对照，可先迁纯函数 |
| 3 | `laolao-context-compact.js`（812 行，10 次，#17） | 4 | 4 | 4 | 2 | 4 | 3 | **21** | cle-core 已有压缩 UI，是「增强现有组件」而非新建，冲突面大 |
| 4 | `laolao-tool-stream.js` + `.css`（未进前 30） | 2 | 3 | 3 | 4 | 3 | 3 | **18** | cle-core 有 `tool-stream.ts` 落点，但改动面在消息流渲染 |
| 5 | `laolao-model-picker.js`（2049 行）+ `.css`（477 行） | 2 | 3 | 3 | 3 | 1 | 2 | **14** | 弹层布局/推理档位复杂，`chat-controls.ts` 已有实现，最后做 |

**排除项**（按任务要求）：
- 纯多模式壳子：`laolao-mode-switcher.js`（9 次修复但属模式切换壳）、`laolao-mode-transition-fx.js`、`laolao-classic-shell.js` —— 留到最后或与模式引擎一起处理。
- Metre 引擎台近期高频变动：`laolao-metre-*.js/css`、`laolao-session-board*.js`、`laolao-metre-board*.js` —— 等 Metre 稳定后再迁。

**排名理由（客观依据）**：
- resume 热度最高且是**纯行为模块**：它监听 `visibilitychange` / `pageshow` / `online` / 网关断线，回到前台只重拉当前会话；不接管任何 Lit 节点，迁移后不会与 `chat-pane` 的渲染打架。cle-core 恰好在 `chat-pane.ts` 缺这几个监听（实测），是真实缺口。
- session-list 次之：标题规则（`lowInformation` / `emptyTitle` / `badTitle` / 字素长度）是纯函数，已有 `tests` 与 `session-titles.mjs` 对照，可先把规则迁进 `ui/src/lib/` 再迁渲染。
- context-compact 虽热度同级，但 cle-core 的 `chat-composer.ts` 已经自带压缩按钮与 toast，Pinkie 版再叠一套会出现双 UI 风险，必须先做「合并」而不是「搬入」。
- model-picker 体量最大（2526 行合计）、弹层与推理档位逻辑最重，且 `chat-model-controls.ts` / `chat-controls.ts` 已有 `renderChatModelControls`，重叠最高，放最后。

---

## 3. 每块的通用验收（写在每个 PR 的 description 里）

```bash
# 1. 逐像素 + 3× 确定性（Linux/Chromium，1280×800，12 场景 × 2 主题）
PINKIE_VISUAL_REPEAT=3 node --test --test-force-exit --import ./tests/helpers/leak-exit-check.mjs tests/visual-baseline.test.mjs
# 2. 不碰基线：git status tests/visual/baseline/ 必须为空
# 3. 棘轮：注入总量必须变小
node tools/health/measure.mjs
node tools/health/measure.mjs --write-baseline
node --test tests/code-health-ratchet.test.mjs
# HEALTH_TARGET 填独立、干净的目标工作树绝对路径（检出最新 main），不要填分支名或当前 PR 目录。
node tools/health/compare-baseline.mjs --target "${HEALTH_TARGET:?请先指定目标工作树}"
# 4. 区域负责（注入文件删减后仍要登记一致）
node --test tests/ui-region-ownership.test.mjs
# 5. 热点回归
node --test tests/hotspot-ui-regression.test.mjs
```

**两仓合并顺序**（每块相同）：

1. cle-core 仓库 `Cle0726/cle-core`：分支 `ui/k6-<n>-<name>`，PR 合入 `main`，发内核小版本（c.5、c.6…），产物 sha256 写入 release。
2. 碧琪仓库：分支 `mac/k6-<n>-<name>`，同一 PR 做三件事——升 `core-manifest.json` 的 `cle.version/tag/url/sha256`、删对应注入文件与其 `laolao-head.fragment.html` 行、`measure --write-baseline`。
3. 碧琪 PR 的 CI（`cle-core-checks`）会拉新内核跑视觉基线；两仓 PR 互相引用（cle-core PR 写「碧琪侧 PR #xxx」，碧琪 PR 写「内核 c.N」）。
4. **顺序不可颠倒**：碧琪先合会短暂加载「旧内核 + 已删注入」，视觉与功能都会掉。

---

## 4. K6 第 1 块实施详设：`laolao-resume.js` → cle-core `chat-resume`

### 4.1 目标

把「WKWebView 切后台被挂起 → 网关 WS 静默断开（code 1006）→ 回前台时状态卡在生成中」的恢复逻辑，从碧琪注入脚本迁进 cle-core 对话页源码，行为等价、视觉零变化。

### 4.2 碧琪侧要删 / 要改（一个 PR 内）

| 文件 | 动作 |
|---|---|
| `ui/injections/laolao-resume.js`（2611 行） | 删除 |
| `ui/injections/laolao-head.fragment.html` 第 68 行 `<script defer src="/laolao-resume.js?v=@hash"></script>` | 删除该行（实测 `?v=@hash` 引用 291 → 290） |
| `ui/injections/regions.json` | 删掉 `regions[5]`（`id: "chat-thread"`，54 个文件）`files` 数组里第 24 项 `laolao-resume.js`；该区域 54 → 53，全仓合计 296 → 295 |
| `ui/injections/REGIONS.md` | **无需改**：实测 `grep -c 'laolao-resume' ui/injections/REGIONS.md` = 0（该文件只登记区域与根选择器，不列单个文件） |
| `ui/parity-policy.json` | **无需改**：实测 `grep -n 'resume' ui/parity-policy.json` 为空（不在 `native_only_assets`，`platform_differences` 也是 `[]`） |
| `ui/injections/laolao-dom-watch.js` | 不动（resume 不注册观察器） |

**删除前必查的跨文件依赖（实测：run 状态是三个注入共享的契约，不能随 resume 一起消失）**：

```bash
grep -rn '__pinkieActiveChatRunIds\|__pinkieActiveChatRuns' ui/injections/ tests/ app/ services/
```

实测结果：

| 文件 | 角色 |
|---|---|
| `ui/injections/laolao-resume.js` | 写 `__pinkieActiveChatRuns` / `__pinkieActiveChatRunIds`（6 处） |
| `ui/injections/laolao-process-card.js` | **写** `__pinkieActiveChatRuns`（`publishRunState`，L44–50） |
| `ui/injections/laolao-tool-stream.js` | **读** `__pinkieActiveChatRuns`（`runActive()`，L58），读不到时回退 DOM / `pane.state` |
| `tests/resume-ui.test.cjs`、`tests/process-card-hotspot.test.cjs`、`tests/chat-tool-timeline.test.mjs`、`tests/process-card-ui.test.cjs` | 断言这两个全局 |

此外 resume 还**对外发布**了被其它未迁移注入读取的 API（实测）：

| 发布的全局 | 读取方 |
|---|---|
| `window.__laolaoQueueRecovery`（`isDelivered` / `pruneDelivered`） | `ui/injections/laolao-queue-steer.js` L95、L120、L127 |
| `window.__laolaoRefreshCurrentChat` | `ui/injections/laolao-web-gpt-collab.js` L893、L960；`ui/injections/laolao-deep-think.js` L396 |
| `window.__pinkieActiveChatRuns` | 见上表 |
| `window.__pinkieChatViewport`（**读**） | 定义在 `laolao-perf.js` L348；resume 在 L521、L907 读取 `preserve` / `follow` |

因此 K6-1 的处理是**兼容桥，而不是直接删全局**：

1. cle-core `chat-resume.ts` 作为 run 状态与恢复逻辑的权威来源，按 M3 规矩发布到新命名空间 `window.Pinkie.runState`（`window.Pinkie` 下，不再新增 `window.__*` 名字）。
2. 同一模块继续写**已有的**三个旧名字作为桥，让尚未迁移的注入行为不变（不是新名字，是保留旧契约）：
   - `window.__pinkieActiveChatRuns`（Map，`process-card.js` / `tool-stream.js` 读）；
   - `window.__laolaoQueueRecovery`（`queue-steer.js` 读）；
   - `window.__laolaoRefreshCurrentChat`（`web-gpt-collab.js` / `deep-think.js` 读）。
   代码注释写明「K6-2/3/4 迁完对应读取方后删除此桥」。
3. 其余只被 resume 自己或测试用的名字删除：`__pinkieActiveChatRunIds`、`__laolaoLoadEarlierHistory`、`__laolaoRecoverCurrentChat`、`__laolaoHistoryStatus`、`__laolaoMessageWindowTestHooks`、`__laolaoHistoryTestHooks`、`__laolaoGatewayTestHooks`、`__laolaoTerminalSync`、`__laolaoStaleBusy`、`__laolaoSyncSelectedSession`、`__pinkieLegacyHistoryViews`。
4. `__pinkieChatViewport` 的读取改为「可选」：cle-core 内部用自己的视图保持逻辑，只有在旧全局存在时才借用 `preserve` / `follow`，不强制依赖。
5. 测试同步：`tests/resume-ui.test.cjs`、`tests/resume-hotspot.test.cjs`、`tests/resume-hotspot-2.test.cjs` 里的钩子断言改为 `window.Pinkie.runState`；`tests/queue-steer.test.cjs`、`tests/web-gpt-collab.test.cjs`、`tests/chat-viewport.test.cjs` 保持行为断言（桥仍提供旧名字）。
6. 棘轮：`lines` 减少 2611；resume 单文件 `windowGlobals` 基线为 **14**（`baseline.json` 实测），迁出后该文件条目整体消失。全仓 `windowGlobals` 去重名数是否下降取决于其它注入是否也引用被删的名字（`windowGlobalsPerFileSum` 现为 128，去重后 124），**以 `measure.mjs --write-baseline` 实测为准，不要手填**。

### 4.3 cle-core 侧目标文件（新建 + 修改）

| 文件 | 动作 |
|---|---|
| `ui/src/pages/chat/chat-resume.ts`（新建，目标 ≤ 400 行） | 恢复逻辑本体：监听 `visibilitychange`、`pageshow`、`online`、网关连接状态；回前台且当前会话在跑时，按会话重拉历史与 run 状态 |
| `ui/src/pages/chat/chat-resume.test.ts`（新建） | 单测：隐藏→可见只重拉一次；`pageshow.persisted` 只重拉当前会话；断线重连后不重复拉；不可见时零请求 |
| `ui/src/pages/chat/chat-pane.ts` | 在 `connectedCallback` 启动 `startChatResume(this)`，`disconnectedCallback` 停止；**不要**合成点击停止按钮 |
| `ui/src/pages/chat/chat-history.ts` | 复用 `loadChatHistory`（L777 附近，`CHAT_HISTORY_REQUEST_LIMIT 100`）；需要时暴露「只重拉某会话」的入口 |
| `ui/src/pages/chat/run-lifecycle.ts` | 若 run 状态需外部重置，在这里加纯函数（不改现有语义） |
| `ui/src/styles/` | **不改**：resume 无样式 |

### 4.4 状态与 WS 接线

- **状态来源**：cle-core 已有 `chat-state.ts`（`chatMessagesBySession`）与 `run-lifecycle.ts`；不要新造全局 Map，也不要用 `window.__*`。
- **RPC**：用现有 gateway 客户端（`ui/src/app/gateway.ts` / `gateway-store.ts`）的会话历史接口，等价于 `sessions.history`；断线重连沿用 `chat-pane.ts` 的 `applyGatewaySnapshot`，resume 只在「快照未覆盖的断线窗口」补一次拉取。
- **重连判定**：WS `close` 且 `event.code === 1006` 或 `readyState !== OPEN` → 记「断线中」；回前台时若「断线中或超过 N 秒未收到 run 事件」→ 重拉当前会话。阈值照抄注入脚本现有常量（迁移时逐条抄，不重新拍）。
- **绝对禁止**：合成点击 `[aria-label*="停止"]` / `.chat-composer__stop` 之类来「复位」。注入脚本头部注释明确写过：切后台时模型通常仍在跑，合成点击会把健康请求变成 aborted。迁移后这条规则写进 `chat-resume.ts` 顶部注释与单测。
- **多 pane**：cle-core `chat-pane` 可能有多个实例（`active === true`），resume 只处理活动 pane + 路由 `?session=` 指定的会话，与注入版 `activePane()` 行为一致。

### 4.5 CSS / 主题 / 6 模式兼容

- 本块**不新增任何 CSS**，6 模式（`claw|knot|dash|custom` × `system|light|dark`）不受影响。
- 迁移代码里若出现颜色/动效判断（注入版可能读 `document.documentElement.dataset.theme`），一律改为 cle-core 的 `[data-theme-mode]` / `[data-theme]` 语义；**禁止 `light-dark()`**。
- 若发现注入版读取了 `data-laolao-mode`（Pinkie 自定义模式），先 `grep -n 'laolao-mode' ui/injections/laolao-resume.js`：有则在 cle-core 里用 `document.documentElement.dataset.laolaoMode` 的**可选**读取并降级为默认行为，不能引入对 `data-laolao-mode` 的硬依赖。

### 4.6 验收标准（K6-1 专用，全部要过）

1. `PINKIE_VISUAL_REPEAT=3` 跑 `tests/visual-baseline.test.mjs`：24 张图全部 ≤0.1% 差异，3 次重复 0 像素抖动；**`tests/visual/baseline/` 零改动**。
2. 单测：`chat-resume.test.ts` 全绿；`chat-pane.test.ts` / `chat-history.test.ts` 不回归。
3. 棘轮：
   - 旧基线的 2611 行是 `injections["ui/injections/laolao-resume.js"].lines` 的单文件值，不是固定的净减少量。用 `node tools/health/measure.mjs --root "${HEALTH_TARGET:?请先指定目标工作树}"` 测目标树，`node tools/health/measure.mjs` 测本分支；分别对 `injections` 下的 `lines` 逐文件求和，记录两边合计和净减少量（`injectionTotals` 不含行数）；
   - `windowGlobals` 随 resume 的 14 个名字条目消失而下降（其中 3 个桥名保留）；具体数字以 `measure.mjs` 实测为准；
   - `node --test tests/code-health-ratchet.test.mjs` 7 项全绿；按 §3 用 `compare-baseline.mjs --target` 对比独立目标工作树，退出码为 0；
   - `measure --write-baseline` 与删除同提交。
4. 区域负责：`tests/ui-region-ownership.test.mjs` 全绿，`regions.json` 合计 296 → 295（`chat-thread` 54 → 53）。
5. 真实场景手测（隔离环境，绝不碰正式 App / `~/.openclaw` / 18789）：
   - 生成中切后台 ≥30 秒再回前台：状态正确恢复，不再「永远转」；
   - 生成中切后台、期间回复完成、回前台：消息出现且不重复；
   - 断网 10 秒再恢复：只重拉一次，不刷屏；
   - 切后台时模型仍在跑：**没有被中止**（这是本块最容易回归的一条，必须在 PR 里贴证据）。
6. 两仓顺序：cle-core PR 先合并发 `cle-core-v2026.7.1-2-c.5`；碧琪 PR 升 `core-manifest.json`（version/tag/url/sha256 四处一致）+ 删注入文件，CI `cle-core-checks` 全绿。

### 4.7 回退

- 碧琪侧 revert 本块 PR 即可恢复注入脚本（`archive/` 分支不必动用）；cle-core 侧 `chat-resume.ts` 留在源码里无害（碧琪旧注入与它同时存在时会双拉取——所以**回退时必须两仓同时 revert**，或 cle-core 侧用 `feature flag` 关闭）。

---

## 5. 后续块（摘要，开工前再细化）

| 块 | 模块 | cle-core 落点 | 关键风险 |
|---|---|---|---|
| K6-2 | `laolao-session-list.js` | `app-sidebar.ts`（1750 行）+ 新建 `ui/src/lib/session-titles/` | 标题规则必须与 `session-titles.mjs` 逐条对齐，双写测试；侧栏是 `regions.json` 的 `sidebar` 区域 |
| K6-3 | `laolao-context-compact.js` | 合并进 `chat-composer.ts`（已有 Compact 按钮/toast）与 `lib/sessions/index.ts`（`sessions.compact`） | 双 UI 冲突；glyph/通知动效要在 `[data-theme]` 下一致 |
| K6-4 | `laolao-tool-stream.js` + `.css` | `chat/tool-stream.ts` + `styles/chat/` | 工具流渲染在视觉基线里占比大，逐像素最难 |
| K6-5 | `laolao-model-picker.js` + `.css` | `components/chat-model-controls.ts` / `chat-controls.ts` | 弹层布局、推理档位、菜单重启逻辑最重 |

---

## 6. 与 K5-5 的衔接

- K5-5 删 `ui/runtime/`（上游分块）与 `mac-runtime/`（内核快照），**不删 `ui/injections/`**。
- K6 每块删除注入文件后，`laolao-head.fragment.html` 引用数递减；`ui/injections/` 最终整体退役（届时 `ui/parity-policy.json`、`regions.json`、`REGIONS.md` 与 `tools/assets/stamp.mjs` 的注入条目一并清理，作为 K6 收尾 PR）。
- 两套基线必须同步缩小：`injectionTotals`（每块减）与 `patchApplyFiles`（K5-5 一次减到 1），互不干扰。

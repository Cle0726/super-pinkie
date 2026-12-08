# K6 · 注入文件删除总账（delete ledger）

> N4 · 只记账，**不删任何文件**。真正删除要等 cle-core 发 `2027.1.2`，并与 #875 同 PR 升 `core-manifest.json`。
> 基线：`origin/main` a940c6f；cle-core 主干 ccf6ad9f；`core-manifest.json` 现为 `cle-core-v2027.1.1`；cle-core 最新 Release 也是 `v2027.1.1`（`2027.1.2` 尚未发布）。
> 数据来源：`gh pr list -R Cle0726/cle-core`（共 463 个 PR，384 已合 / 54 OPEN / 25 CLOSED）与 `ui/injections/` 现状（355 个文件，合并为下表 217 个模块行；另有 `vendor/`、`laolao-katex/` 目录与 `REGIONS.md`、`regions.json` 不在表内）。

## 判定口径

- **PR 列**：正文或标题里写明该注入文件名（`laolao-xxx`）的 cle-core PR。"迁移"=纯模块搬进 `ui/src/lib/`；"接线"=把它接进真实页面；"提及"=仅在正文里出现，类型未细分。已合 PR 给出合并 SHA（9 位）。
> 这是**按文件名自动匹配**的结果，可能漏掉用简称写的 PR（例如 `metre-ship` 的 PR 标题没带 `laolao-` 前缀时按简名补查过，但未全部人工确认）。
- **静态引用列**：在 cle-core `ui/src` 里找同名 `lib/<名>` 是否被非测试代码 import。只是辅助线索，会漏判（例如目录名与模块名不同）也会误判，**不作为结论**。
- **能否进 #875**：只有满足"cle-core 迁移与**渲染接线**都已合并，且旧注入没有其它未迁移读取方"才写"是"。
  - "是"：仅 #875 描述里已人工核实的两块。
  - "否"：#875 描述已逐项核实不能删的（原因照抄），或 cle-core 没有迁移 PR / 属第三方资产。
  - "否(待核实)"：有迁移 PR，但本次**未**核实接线与读取方，因此不能算进删除批。**这不是说它们不能删，而是缺证据。**

## #875（批 1，Draft）

分支 `win/k6-remove-injections-batch1`，14 个文件，**需 cle-core v2027.1.2**，同 PR 升 manifest 后再转 Ready。

| 块 | 删的注入文件 | cle-core 迁移 | cle-core 接线 | 状态 |
|---|---|---|---|---|
| workspace-focus | `laolao-workspace-focus.js/.css` | #145 已合 `2b8c67425` | #193 已合 `f11e5125b` | 可进批 1 |
| chat-usage | `laolao-chat-usage.js/.css` | #148 已合 `fb8925f3d` | #220 已合 `78c4bde08` | 可进批 1 |

## 汇总

| 判定 | 模块数 |
|---|---|
| 是（#875 批 1） | 2 |
| 是（批 2，见下节） | 1 |
| 否（#875 已核实不能删 / 无迁移 PR / 第三方资产） | 65 |
| 否（批 2 已核实：缺接线 / 有剩余读取方） | 49 |
| 否（待核实：有迁移 PR，缺接线与读取方证据） | 100 |

待核实的 100 项是下一批的候选池，要先逐项核实 cle-core 渲染接线与剩余读取方，再决定进批。

## 批 2 核实（待核实第 51–100 行：`laolao-metre-cat` … `laolao-platform-surface`）

> 基线：cle-core `main@c316c72e`，super-pinkie `origin/main@d21bf911f`（2026-12-08）。

核实方法（每行三项）：

1. **迁移是否已合**：按 PR 的源文件列表与导出名在 cle-core main 里找，不只按文件名找。
2. **是否真接上页面**：以 cle-core 自带的 `ui/src/testing/no-orphan-modules.test.ts` 为准（它从 `main.ts` 沿 import 追踪，白名单里的就是不可达的孤儿）；CSS 看是否被 `ui/src/styles.css` 的 `@import` 链引到；再确认 `main.ts` 或页面组件真的调用了它（不只是 import 进 `pinkie-engines` 桶）。
3. **剩余读取方**：在 super-pinkie 里按文件名找（不算 `laolao-head.fragment.html`、`regions.json`、`tools/health/*`、`tools/study-desk-materials/*.tap` 这些删除 PR 会顺手改掉的清单），并提取注入发布的全局，看其它注入 / services / installer 是否还在读、cle-core 是否发布同一个全局。①② 不满足的行没有再查 ③。

结论：

- **是（批 2）1 个**：`laolao-page-warmup`（#408 的 native boot 由 main.ts:56 调用，与注入一样监听 hover/focus、`laolao:splash-cleared`、`laolao:modechange` 并做空闲预取）。删除 PR 要同时去掉 `laolao-head.fragment.html`、`regions.json` 里的条目和 `tools/health/baseline.json` 里的记录。
- **差一点的 5 个**：`plan` 等 #482 补计划卡绘制层；`metre-session-board` 只缺 1 条 CSS 规则；`phrases` 等 cle-stage 退场；`night`、`platform-surface` 的 JS 已接好，CSS 还没迁。
- **metre-web 说明**：`metre-pins`、`metre-queue`、`metre-lock`、`metre-perm` 在 `apps/metre-web` 有对应件，但 `/metre/` 前端受 `metreWeb` 开关控制（`src/gateway/metre-web.ts`），默认的 Metre 模式仍是 Control UI 加 `html[data-laolao-mode="metre"]` 注入，所以不算已接线。
- **只迁了一部分或还有读取方的 5 个**：`metre-display`（19 条规则只迁了 2 条）、`model-picker`、`motion`、`motion-preference`、`perf`，原因见各行。
- 其余 35 行的纯函数或样式表在 cle-core 里还是孤儿。多数已有 OPEN 的接线 / 迁移 PR（各行标「待 #N OPEN」），合入后再核；没有 PR 的列进 super-pinkie#805 的待接线清单。

## 其它 PR 状态备注

- #171、#174、#200、#201、#221 在 cle-core 为 CLOSED（未合），对应模块不能算已迁移；#221 的 immersion 接线即为 CLOSED。
- #437、#439、#442、#454、#455、#456、#462、#463 等仍 OPEN，对应接线未完成。

## 总账

| 注入模块 | 文件数 | cle-core PR（状态 / 合并 SHA） | 静态引用 | 能否进 #875 |
|---|---|---|---|---|
| `laolao-artifacts` | 2 | 迁移 #81 已合 `bda4781e1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-ask-user` | 2 | 提及 #93 已合 `72eb7769f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-biqi-notices` | 1 | 提及 #78 已合 `bf6e2c45d` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-body.fragment` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-buddy-rig` | 1 | 迁移 #69 已合 `4ae8f5bbb` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-capabilities` | 1 | 提及 #99 已合 `6305872f2` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-chat-usage` | 2 | 迁移 #148 已合 `fb8925f3d` | 静态引用 1 处 | 是(#875 批 1) |
| `laolao-checkpoint` | 2 | 迁移 #81 已合 `bda4781e1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-classic-shell` | 2 | 迁移 #144 已合 `3489fc955` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-cle-classic` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-forms` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-ink` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-kit` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-mark` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-signature` | 1 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-cle-space` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-stage` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-steps` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-compaction-glyph` | 1 | 迁移 #143 已合 `383a2249f`<br>接线 #418 已合 `4db48516b` | 静态引用 1 处 | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-companion` | 2 | 迁移 #69 已合 `4ae8f5bbb` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-composer-bang` | 2 | 迁移 #456 OPEN | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-composer-dock` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-composer-history` | 1 | 迁移 #454 OPEN | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-composer-shot` | 1 | 迁移 #455 OPEN | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-composer-tray` | 2 | 迁移 #455 OPEN | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-context-compact` | 1 | 接线 #418 已合 `4db48516b`<br>提及 #23 已合 `2bc6b7931`、#56 已合 `8bb3f6700`、#437 OPEN | 无同名 lib | 否:#56 零 DOM,等 K6-3d 切换;#437 仍 OPEN |
| `laolao-crew` | 2 | 迁移 #195 已合 `2cec9551d`<br>接线 #417 已合 `7e4bc1123`<br>提及 #101 已合 `c0550d3aa` | 静态引用 1 处 | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-deep-think` | 1 | 提及 #34 已合 `a4bb8953b`、#436 已合 `1aff1cd0c` | 无同名 lib | 否:只接了档位标签,~1119 行行为未迁(#63) |
| `laolao-desensitize` | 1 | 迁移 #121 已合 `27a552279`、#146 已合 `2b030aee4` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-desk-chat` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-desk-kit` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-desk-reward` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-desktop-apps` | 2 | 提及 #74 已合 `9d57601e5` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-divider` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-dom-watch` | 1 | 接线 #406 已合 `73ef71f8a` | 静态引用 1 处 | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-feedback` | 2 | 迁移 #100 已合 `0918123ae` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-first-person` | 1 | 接线 #414 已合 `a642f0aad`<br>提及 #83 已合 `ff38f051c` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-game-battle` | 2 | 迁移 #77 已合 `a53412bcf`<br>提及 #139 CLOSED(未合) | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-demo` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-game-exam` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-form-stage` | 1 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-fx` | 2 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-hud` | 2 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-loadout` | 2 | 迁移 #77 已合 `a53412bcf`<br>提及 #141 CLOSED(未合) | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-practice` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-shop` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-sig` | 1 | 迁移 #87 已合 `53a8e5123`<br>提及 #140 CLOSED(未合) | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-stage` | 2 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-game-world` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-handoff-bootstrap` | 1 | 迁移 #150 已合 `593585cf3` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-head.fragment` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-icons` | 2 | 迁移 #90 已合 `9bd0b81cd` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-image-viewer` | 1 | 迁移 #162 CLOSED(未合)<br>接线 #404 已合 `00c64b0eb`<br>提及 #89 已合 `745d756e8` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-immersion` | 1 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-laser-pointer` | 1 | 提及 #126 已合 `6927f4fe3` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-learning-devices` | 2 | 迁移 #128 已合 `ba6720d7b` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-learning-devices-engine` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-explore` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-inline` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-library` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-practice` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-reminder` | 2 | 提及 #171 CLOSED(未合) | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-learning-stage` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-link-viewer` | 1 | 迁移 #75 已合 `292edb760` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-live-voice` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-markdown-preview` | 1 | 迁移 #462 OPEN | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-material-preview` | 2 | 迁移 #114 已合 `a46475567` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-memory` | 2 | 迁移 #95 已合 `d94f1ac18` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-message-actions` | 2 | 接线 #393 已合 `8f0510a94`<br>提及 #33 已合 `ddce8a85d`、#53 已合 `1038e84b7` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-metre-allow` | 2 | 迁移 #199 已合 `c5913b263`<br>提及 #252 已合 `d3928d3e4` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-metre-backdrop` | 2 | 迁移 #289 已合 `e304b7d04`<br>提及 #387 OPEN | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-metre-backstage` | 1 | 迁移 #191 已合 `434e0b29c` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-metre-board` | 2 | 提及 #379 OPEN、#405 已合 `ba2f9911e` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-metre-board-data` | 1 | 迁移 #196 已合 `1e2b72e0b` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-metre-brand` | 2 | 提及 #379 OPEN、#387 OPEN | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-metre-cat` | 2 | 迁移 #198 已合 `f08db0133` | 有目录无引用 | 否:`lib/metre-cat` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #537 OPEN |
| `laolao-metre-cat-frames` | 1 | 迁移 #229 已合 `47c1fd371`<br>提及 #387 OPEN | 有目录无引用 | 否:`lib/metre-cat-frames` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #537 OPEN |
| `laolao-metre-chat` | 1 | 迁移 #288 已合 `b69149639`、#457 OPEN | 无同名 lib | 否:`styles/metre-chat.css` 无生产引用(未 @import 进 styles.css);待 #556 OPEN |
| `laolao-metre-children` | 1 | 迁移 #290 已合 `35b17f127` | 无同名 lib | 否:`styles/metre-children.css` 无生产引用(未 @import 进 styles.css);待 #555 OPEN |
| `laolao-metre-cite` | 2 | 迁移 #194 已合 `1d28d93e8` | 有目录无引用 | 否:`lib/metre-cite` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #510 OPEN |
| `laolao-metre-cmdout` | 2 | 迁移 #214 已合 `4f7fbd69e` | 有目录无引用 | 否:`lib/metre-cmdout` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #514 OPEN |
| `laolao-metre-code` | 1 | 迁移 #214 已合 `4f7fbd69e`、#312 已合 `49e8c7e46`<br>提及 #378 OPEN | 无同名 lib | 否:`styles/metre-code.css` 无生产引用(未 @import 进 styles.css);待 #557 OPEN |
| `laolao-metre-contrast` | 1 | 迁移 #287 已合 `8091f5a16` | 无同名 lib | 否:`styles/metre-contrast.css` 无生产引用(未 @import 进 styles.css);待 #554 OPEN |
| `laolao-metre-display` | 1 | 迁移 #216 已合 `8fc89bfe4`<br>提及 #89 已合 `745d756e8` | 无同名 lib | 否:`styles/chat/metre-display.css` 已进 styles.css 链,但只迁了 19 条规则里的 2 条(缩略图 B-I3/4/6);表格、编辑态、复制钮、920px 断点、`pk-mq-born` 动画未迁;`tools/pr-shots/L55-metre-msg-keys.mjs` 也读它;缺补迁 PR |
| `laolao-metre-engine` | 2 | 迁移 #208 已合 `b4abb2631`<br>提及 #459 OPEN | 无同名 lib | 否:#208 的 `lib/metre-engine-upstream` 在孤儿白名单;metre-web 的 engine-menu 是另一套实现,metre-web(/metre/)受开关控制,Control UI 的 Metre 模式仍靠注入;缺接线 PR |
| `laolao-metre-engine-upstream` | 1 | 迁移 #208 已合 `b4abb2631` | 有目录无引用 | 否:`lib/metre-engine-upstream` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #504 OPEN |
| `laolao-metre-fav` | 2 | 迁移 #216 已合 `8fc89bfe4`、#243 已合 `1dcc99afa` | 有目录无引用 | 否:`lib/metre-fav` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #517 OPEN |
| `laolao-metre-files` | 2 | 迁移 #203 已合 `057e6f79c`<br>提及 #207 已合 `cf77cb45e` | 有目录无引用 | 否:`lib/metre-files` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #511 OPEN |
| `laolao-metre-find` | 2 | 迁移 #278 已合 `efd9dd0bf`<br>提及 #420 OPEN | 有目录无引用 | 否:`lib/metre-find` 在孤儿白名单,`metre-find.css` 只被该孤儿引用;#420 OPEN 是 metre-web 的查找栏;待 #559 OPEN |
| `laolao-metre-home` | 1 | 迁移 #279 已合 `1b842dd29` | 有目录无引用 | 否:`lib/metre-home` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #516 OPEN |
| `laolao-metre-keymap` | 1 | 提及 #420 OPEN | 有目录无引用 | 否:#204 已合 `3ef2501de` 迁了 `lib/metre-keymap`,但仍在孤儿白名单;待 #478 OPEN |
| `laolao-metre-keys` | 1 | 迁移 #226 已合 `1f76eca9a` | 无同名 lib | 否:`styles/metre-keys.css` 无生产引用(未 @import 进 styles.css);待 #530 OPEN |
| `laolao-metre-library` | 2 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-metre-list` | 1 | 迁移 #223 已合 `cbf91ad2a` | 有目录无引用 | 否:`lib/metre-list` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #498 OPEN |
| `laolao-metre-lock` | 2 | 迁移 #199 已合 `c5913b263` | 有目录无引用 | 否:`lib/metre-lock` 在孤儿白名单;metre-web 的 `metre-lock-gate` 已挂 metre-app.ts,但metre-web(/metre/)受开关控制,Control UI 的 Metre 模式仍靠注入;缺 Control UI 接线 PR |
| `laolao-metre-minimap` | 2 | 迁移 #280 已合 `a753e0bb6` | 有目录无引用 | 否:`lib/metre-minimap` 在孤儿白名单,`metre-minimap.css` 无生产引用;待 #520 OPEN |
| `laolao-metre-notify` | 2 | 迁移 #222 已合 `5ef159458` | 有目录无引用 | 否:`lib/metre-notify` 在孤儿白名单,`metre-notify.css` 无生产引用;待 #594 OPEN |
| `laolao-metre-outputs` | 2 | 迁移 #203 已合 `057e6f79c` | 有目录无引用 | 否:`lib/metre-outputs` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);缺接线 PR |
| `laolao-metre-peek` | 2 | 迁移 #202 已合 `be110945b` | 有目录无引用 | 否:`lib/metre-peek` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #503 OPEN |
| `laolao-metre-perm` | 2 | 迁移 #199 已合 `c5913b263`<br>提及 #209 已合 `f039f0d47`、#227 已合 `d5f34d127`、#252 已合 `d3928d3e4` | 有目录无引用 | 否:`lib/metre-perm` 在孤儿白名单;metre-web `metre-perm-chips` 只被场景页 metre-app-scenario.ts 引用;缺接线 PR |
| `laolao-metre-pins` | 1 | 迁移 #457 已合 `434537cf4` | 无同名 lib | 否:#457 已合 `434537cf4`,但落在 metre-web(pin-bar,挂 metre-timeline),metre-web(/metre/)受开关控制,Control UI 的 Metre 模式仍靠注入;缺 Control UI 接线或 Metre 默认切 metre-web |
| `laolao-metre-plan` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-metre-pr` | 2 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-metre-prefs` | 1 | 迁移 #231 已合 `acb64c8d7` | 有目录无引用 | 否:`lib/metre-prefs` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #540 OPEN |
| `laolao-metre-preview` | 2 | 迁移 #203 已合 `057e6f79c`、#211 已合 `011450e3f` | 有目录无引用 | 否:`lib/metre-preview` 在孤儿白名单,`metre-preview.css` 无生产引用;待 #542 OPEN |
| `laolao-metre-prompts` | 1 | 迁移 #282 已合 `e4788b440` | 有目录无引用 | 否:`lib/metre-prompts` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #516 OPEN |
| `laolao-metre-queue` | 1 | 迁移 #240 已合 `411b3bedb` | 无同名 lib | 否:#240 的 `state/composer-queue-store.ts` 只被 metre-web app-view-model 引用,metre-web(/metre/)受开关控制,Control UI 的 Metre 模式仍靠注入;待 #518 OPEN |
| `laolao-metre-read` | 1 | 迁移 #215 已合 `05df3b330` | 有目录无引用 | 否:`lib/metre-read` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #524 OPEN |
| `laolao-metre-session-board` | 1 | 提及 #405 已合 `ba2f9911e` | 无同名 lib | 否:#405 的 `styles/chat/session-board.css` 已进 styles.css,34 条选择器缺 1 条(`[data-metre-board] .pk-sb-metre .pk-sb-fold, … .pk-sb-kid-more`);补这条即可 |
| `laolao-metre-ship` | 2 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-metre-skin` | 2 | 迁移 #210 已合 `f6d287ab6`、#226 已合 `1f76eca9a`<br>提及 #380 OPEN、#387 OPEN | 有目录无引用 | 否:`lib/metre-skin` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #566 OPEN |
| `laolao-metre-stagefx` | 1 | 迁移 #219 已合 `1991f771a` | 有目录无引用 | 否:`lib/metre-stagefx` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #521 OPEN |
| `laolao-metre-stash` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-metre-suggest` | 2 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-metre-tasks` | 2 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-metre-thumbs` | 1 | 迁移 #283 已合 `230b8df94` | 有目录无引用 | 否:`lib/metre-thumbs` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #509 OPEN |
| `laolao-metre-transition` | 1 | 迁移 #233 已合 `d76fb14c6` | 有目录无引用 | 否:`lib/metre-transition` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #513 OPEN |
| `laolao-metre-undo` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-metre-usage` | 2 | 迁移 #206 已合 `3b61a8fb1` | 有目录无引用 | 否:`lib/metre-usage` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #515 OPEN |
| `laolao-metre-workspace` | 2 | 迁移 #284 已合 `10de3ba9d` | 有目录无引用 | 否:`lib/metre-workspace` 在孤儿白名单,`metre-workspace.css` 无生产引用;待 #534 OPEN |
| `laolao-metre-worktree` | 2 | 接线 #463 OPEN | 有目录无引用 | 否:`lib/metre-worktree` 在孤儿白名单;接线 #463 OPEN |
| `laolao-mode-menu-fx` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-mode-switcher` | 1 | 迁移 #153 已合 `3c601e423`<br>提及 #157 已合 `480a8dd2f` | 无同名 lib | 否:`lib/mode-switch/mode-session.ts`(#153)与 `lib/mode-transition/mode-transition-fx.ts`(#157)都在孤儿白名单;待 #610 OPEN |
| `laolao-mode-transition-fx` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-model-name-util` | 1 | 迁移 #208 已合 `b4abb2631`<br>提及 #427 CLOSED(未合) | 无同名 lib | 否:`window.Pinkie.modelNameUtil` 仍被 deep-think/metre-engine-upstream/model-picker/settings-user 使用 |
| `laolao-model-picker` | 2 | 接线 #65 已合 `856dd3418`、#412 OPEN<br>提及 #37 已合 `bddfa5449` | 无同名 lib | 否:#65 只把 `modelSelectionPatch` 接进 chat-model-controls;#412(档位折叠接线)OPEN;`__laolaoModelPickerCatalog` 仍被 message-actions / settings-user / side-by-side 注入读;待 #616、#623 OPEN |
| `laolao-model-setup` | 2 | 迁移 #113 已合 `db68f0767` | 无同名 lib | 否:`pages/config/model-setup-helpers.ts` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #563 OPEN |
| `laolao-motion` | 1 | 迁移 #111 已合 `711247c59`<br>接线 #410 已合 `ca05e1d4b` | 无同名 lib | 否:JS 已由 #410 接(main.ts `installPinkieMotion`,发布 `PinkieMotion`),但 `services/party/server.py:1174` 直接把该文件当 `/party-motion.js` 提供;handoff-bootstrap / mode-switcher / splash 也读 `PinkieMotion`,加载时序未核 |
| `laolao-motion-preference` | 1 | 迁移 #120 已合 `3e26295a6` | 有目录无引用 | 否:native `motion-preference-boot`(main.ts:45)已发布 `__pinkieMotion`,但 `laolao-tuning.js:23` 要求紧随其后同步加载,crew / deep-think / message-actions / metre-cat / metre-home / power-settings 也读它;main.ts 是模块脚本,晚于 head 里的同步注入,时序未证 |
| `laolao-motion-system` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-native` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-night` | 2 | 迁移 #118 已合 `4740112b2`<br>接线 #401 已合 `cfeeb5abe` | 无同名 lib | 否:JS 已由 #401 接(`__pinkieNight`),但 `laolao-night.css`(543 行)在 cle-core 没有对应样式;sidebar / study-desk 注入读 `__pinkieNight`;待 #523、#653 OPEN |
| `laolao-page-warmup` | 1 | 迁移 #110 已合 `176b7eb54`<br>接线 #408 已合 `ccc7ed3b3` | 有目录无引用 | 是(批 2):#408 的 `page-warmup-boot` 在 main.ts:56 调用 `installPageWarmup`;注入不发布全局,只读 `PinkieMotion` / `PinkieTuning`(native 都已发布),无其它读取方 |
| `laolao-party-entry` | 1 | 迁移 #150 已合 `593585cf3` | 无同名 lib | 否:`lib/entry-routes` 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #525 OPEN |
| `laolao-perf` | 1 | 迁移 #117 已合 `e496f3e7c` | 无同名 lib | 否:只把 `perf-keys` 纯函数放进 pinkie-engines 桶,没有 boot;注入定义的 `__pinkieChatViewport` 被 native `chat-timeline-view.ts:587` 与 learning-inline / process-card / resume 注入读,cle-core 无定义方;待 #495 OPEN |
| `laolao-phrases` | 1 | 提及 #80 已合 `8e9f9240e`、#99 已合 `6305872f2` | 无同名 lib | 否:#80 的 `phrases.ts` 已接 chat-message / chat-tool-cards,但注入发布的 `__pinkieToolLabels` 仍被 `laolao-cle-stage.js:94` 读;cle-stage 退场(#589)后再核;待 #603 OPEN |
| `laolao-plan` | 1 | 迁移 #82 已合 `2c55f6d4c` | 无同名 lib | 否:#82 只迁了数据侧(`plan-helpers` / `plan-controller` 挂在 chat-pane,`__pinkiePlan` 只用来判断旧注入在不在),计划卡绘制层仍只在注入;待 #482 OPEN(补 `plan-card-dom.ts`) |
| `laolao-platform-surface` | 2 | 迁移 #105 已合 `0be5e3eba`<br>接线 #402 已合 `8fe2afcc8` | 有目录无引用 | 否:JS 已由 #402 接(`__pinkieSurface`,无读取方),但 `laolao-platform-surface.css`(41 行:Pinkie UI 字体、study-desk 关闭键避让)在 cle-core 没有对应样式;待 #528、#653 OPEN |
| `laolao-power-settings` | 2 | 迁移 #97 已合 `2dbb9060b` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-process-card` | 2 | 接线 #64 CLOSED(未合)、#439 OPEN<br>提及 #42 已合 `3520be5f6`、#62 已合 `ab224b863` | 无同名 lib | 否:控制器零 DOM/零 CSS(#62);process-card.css 未迁 |
| `laolao-progress` | 1 | 迁移 #79 已合 `a3faec07f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-queue-steer` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-quiet` | 1 | 迁移 #122 已合 `70278bd1c` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-quota` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-reading-view` | 2 | 提及 #102 已合 `e0c835f47` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-reasoning-assets` | 27 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-recap` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-redesign` | 1 | 迁移 #124 已合 `939749642` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-rest` | 1 | 迁移 #94 已合 `e3bdb1f91` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-resume` | 1 | 迁移 #51 已合 `306332641`、#52 已合 `5c5a8a6cd`<br>提及 #21 已合 `ca014e368`、#49 已合 `2ad29481f`、#435 已合 `882398d63` | 无同名 lib | 否:`pinkie:gateway-reconnected` 等仍被 run-status/thread-events 监听,cle-core 无发射方;等 run-status 接线(#397) |
| `laolao-rich` | 2 | 提及 #320 已合 `4705f53e5` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-rich-chart` | 2 | 迁移 #151 已合 `d522762c7` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-roundtable-entry` | 1 | 迁移 #150 已合 `593585cf3` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-run-notify` | 1 | 提及 #84 已合 `d1921c8df` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-run-status` | 2 | 接线 #397 OPEN<br>提及 #36 已合 `a65be95f2` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-selection-actions` | 1 | 迁移 #85 已合 `5d2ac9499` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-session-board` | 2 | 提及 #61 已合 `8f47798b4`、#405 已合 `ba2f9911e` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-session-board-data` | 1 | 提及 #43 已合 `161418f7f`、#61 已合 `8f47798b4`、#405 已合 `ba2f9911e` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-session-cards` | 2 | 接线 #417 已合 `7e4bc1123`<br>提及 #103 已合 `7dfdb4b23` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-session-list` | 1 | 接线 #450 已合 `ccf6ad9f4`<br>提及 #59 已合 `d7ee4205e` | 无同名 lib | 否:`window.PinkieSessionList` 仍被 9 个注入与 13+ 测试使用;#450 才接 app-sidebar(未在本批核实) |
| `laolao-session-tools` | 2 | 迁移 #194 已合 `1d28d93e8`<br>提及 #101 已合 `c0550d3aa` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-settings-user` | 2 | 迁移 #115 已合 `c98fba5e1`<br>提及 #17 已合 `409538592` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-side-by-side` | 2 | 提及 #35 已合 `132ed0487`、#57 已合 `ef08a63b7`、#441 OPEN | 无同名 lib | 否:控制器零 DOM/零 CSS(#57),等 K6-8d 切换 |
| `laolao-side-layout` | 2 | 迁移 #152 已合 `0387ac06a` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-sidebar` | 2 | 迁移 #176 已合 `c7e4c1b9a`、#182 已合 `a34cc4587`、#184 已合 `ca344e2ae`、#186 已合 `3e2c20fe8`、#187 已合 `b7d626fcd`、#188 已合 `c64438ee8`、#189 已合 `b29253e89`、#456 OPEN<br>提及 #61 已合 `8f47798b4`、#101 已合 `c0550d3aa`、#106 已合 `867845fb3`、#109 已合 `9be7c0305` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-sidebar-autohide` | 1 | 迁移 #160 已合 `eb39b852e` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-sidebar-surface` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-skill-install` | 2 | 提及 #107 已合 `d825b863a` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-splash` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-splash-fx` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-startup-home` | 2 | 迁移 #69 已合 `4ae8f5bbb` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-stream-fx` | 1 | 提及 #149 已合 `9453afdcd` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk` | 2 | 迁移 #71 已合 `52cabdd6f` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-board` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-conversation` | 1 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-drill` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-handbook` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-ink` | 1 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-lesson` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-notes` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-panes` | 1 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-split` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-study-desk-vocab` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-theme` | 1 | 迁移 #124 已合 `939749642`<br>提及 #89 已合 `745d756e8` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-thread-events` | 1 | 迁移 #142 已合 `22b1e67dc` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-token-format` | 1 | 迁移 #91 已合 `ce93b464c`、#161 CLOSED(未合) | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-tool-images` | 2 | 提及 #138 已合 `3967a24ae` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-tool-kind` | 1 | 接线 #433 OPEN<br>提及 #96 已合 `f86597fb3` | 无同名 lib | 否:纯函数搬家无 DOM 接线;run-status/cle-stage 仍读 |
| `laolao-tool-rows` | 1 | 提及 #159 已合 `b1710c0bd` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-tool-stream` | 2 | 接线 #60 已合 `6f6885c7b`、#433 OPEN<br>提及 #22 已合 `3146706dd` | 无同名 lib | 否:`tool-stream-display.ts` 纯数据,261 行 CSS 未迁(#60) |
| `laolao-tuning` | 1 | 迁移 #119 已合 `34dd7b59c`<br>接线 #407 已合 `d876e64ff` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;见接线 PR 状态 |
| `laolao-ui-subtraction` | 1 | 迁移 #124 已合 `939749642` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-update-dialog` | 2 | 迁移 #92 已合 `c17383ad3` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-usage-cache` | 2 | 迁移 #81 已合 `bda4781e1`、#136 已合 `41377a698` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-usage-stats` | 2 | 迁移 #81 已合 `bda4781e1`、#136 已合 `41377a698` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-vendor-chart` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-chart.LICENSE.md` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-epub.LICENSE.txt` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-epub.mjs` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-fflate.LICENSE.txt` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-gsap` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-mermaid` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-mermaid.LICENSE.txt` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-pdf-compat` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-pdf-worker.mjs` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-pdf.LICENSE.txt` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-pdf.mjs` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-three` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-three-addons` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-vendor-three.core` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-web-gpt-collab` | 1 | 迁移 #123 已合 `98cf92265` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-whiteboard` | 2 | 迁移 #73 已合 `5ce106def` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-workbench` | 2 | 迁移 #131 已合 `627c8cd57` | 有目录无引用 | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-workbench-code` | 1 | 迁移 #131 已合 `627c8cd57` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-workbench-notebook` | 2 | 迁移 #131 已合 `627c8cd57` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-workbench-term` | 1 | 迁移 #131 已合 `627c8cd57` | 无同名 lib | 否(待核实):未核实 cle-core 渲染接线已合;有迁移 PR 但无接线 PR |
| `laolao-workspace-focus` | 2 | 迁移 #131 已合 `627c8cd57`、#145 已合 `2b8c67425`<br>接线 #193 已合 `f11e5125b` | 静态引用 1 处 | 是(#875 批 1) |

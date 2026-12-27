# 第二次统一验收 · 预审总检查台账（`summary` 组 · K6 以外非保护项收口版，附 12-27 K6 收口增量）

## 2026-12-27 · K6 当前收口回执（七批合入、六个正式 Core 包）

- 冻结证据：Product [main@99d5dab7dd](https://github.com/Cle0726/super-pinkie/commit/99d5dab7dd57daeba0c1afe5beefe2ff0610cd88)；Core 官方 [v2027.1.9](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.9) target `e6833071b336aa15fda4c97db4c53afd92853563`。Product `core-manifest.json` 默认 `cle`，锁 `2027.1.9`，SHA-256 `bc4e8ed999fedb12ae320f9642d64d2f9e2b1ad6367b624ff467ecb055853b2c`。
- 净退役 **280 = 180 + 9 + 21 + 25 + 23 + 16 + 6**，初始 320 个非 vendor 顶层 JS/CSS 中 6 个保护，故可退役口径 **280/314 = 89.2%**；现存 **40 = 6 保护 + 34 保留**，另有 7 个第三方顶层 vendor JS（不在分母）。严格按 Git 树物理删除，不把仅摘 head、草稿或未测计入。逐文件证据：[K6-delete-ledger](../cle-core-1120/progress/K6-delete-ledger.md)。
- 七批最终 PR 同头 Hosted 检查均绿；#1320 的 9/9 对应 `aec2914b` / 合装 `e2af0249`，实际合入后 `99d5dab7` 含中间 #1321 的 41 个无路径交集文件，合后检查为另一棵树，不拿 PR 绿灯代签合后全测；截至本轮对账 health 已绿，main CI [52035756058](https://github.com/Cle0726/super-pinkie/actions/runs/52035756058) / WebKit [52035756012](https://github.com/Cle0726/super-pinkie/actions/runs/52035756012) 仍待完整结果。非保护项中真实阻塞及有意安全/UX差异保留，不代签全量 K6-1★/K6-2★。
- **未跨用户审批门禁**：不打 Product `v*` tag、不推用户正式更新；`K1-1★` Core 尚未切回 `PRIVATE`，待批准后复测私有拉包；对比度/UX 视觉基线审批 [#891](https://github.com/Cle0726/super-pinkie/pull/891)、[#1025](https://github.com/Cle0726/super-pinkie/pull/1025)、[cle-core#755](https://github.com/Cle0726/cle-core/pull/755)、[cle-core#1457](https://github.com/Cle0726/cle-core/pull/1457) 待明确批准，未改基线。其他批次历史验收与免测记录不被本回执代签。

本节是对原 2026-12-23 综合预审的增量，不重复签署其他批；K8 用户 12-24 决定免真机测试（免测≠通过，见 review/K8.md）；Mac #876 补证、K5-3 与终审等非 K6 门禁仍按各自文件/用户决定执行。Product 用户正式版仍是此前已发版本，不把当前 main 的 v2027.1.9 内核锁误认为用户已收到新 App。详见 [K6 review](../cle-core-1120/review/K6.md)。

### 六个官方 Core 包（已发布；有缺陷的 v2027.1.3 未采用，不等于从未发布）

| 正式版本 | target | 发布时间 UTC | SHA-256 | 字节 | Hosted release |
|---|---|---|---|---:|---|
| [v2027.1.4](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.4) | `52afe92090997e9657609b8b161014569f7828ee` | 2026-12-24T06:11:57Z | `f2d19a11c487b9a835fdb858d9df0864308694aafbd80ce965fffa674f86273f` | 22,855,111 | [51514500629](https://github.com/Cle0726/cle-core/actions/runs/51514500629) 7/7 |
| [v2027.1.5](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.5) | `9942981d8efca65f61396488fc00cd23c7ba39fe` | 2026-12-25T01:12:32Z | `0386ddb10ea12a951c451f74ff14478a860b50ee1b57da0b7ebb15d07fd99d51` | 22,897,434 | [51693804375](https://github.com/Cle0726/cle-core/actions/runs/51693804375) 7/7 |
| [v2027.1.6](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.6) | `f7ae61c17bd1fbf87b15477e9fe8ed0f6d129653` | 2026-12-25T15:47:38Z | `0445ceeea710b79422e2791fa22fad83f35a554bc01494ba05d0c04ba635cdbb` | 22,923,281 | [51801304839](https://github.com/Cle0726/cle-core/actions/runs/51801304839) 8/8 |
| [v2027.1.7](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.7) | `46e35d022fc4baa80cd472048d6a0e6fc72244f3` | 2026-12-26T00:35:32Z | `d9b74772076549f251d442a26da080a51ceadbe7c5e72148b6b34b93df46f0a7` | — | [51863596435](https://github.com/Cle0726/cle-core/actions/runs/51863596435) 8/8 |
| [v2027.1.8](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.8) | `00b94206d057229986b74705acfb3f72b51e260e` | 2026-12-26T05:33:47Z | `58d094024895b64369b6a83b78855012c3ebd48ad36c3e5029a46613c81e978c` | 22,955,107 | [51897849305](https://github.com/Cle0726/cle-core/actions/runs/51897849305) 8/8 |
| [v2027.1.9](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.9) | `e6833071b336aa15fda4c97db4c53afd92853563` | 2026-12-26T18:41:33Z | `bc4e8ed999fedb12ae320f9642d64d2f9e2b1ad6367b624ff467ecb055853b2c` | 22,960,140 | [51980294015](https://github.com/Cle0726/cle-core/actions/runs/51980294015) 8/8 |

包内及 SHA-256 验签沿用各次正式发布/锁包实测回执（本次文档对账非重新下载全部包）：v2027.1.4/.5 已核对 .tgz 与 sidecar/内部版本；v2027.1.9 22,960,140 bytes、.sha256 一致，package.json、npm-shrinkwrap 根和 @openclaw/ai、内嵌 cle-vendor/openclaw-ai.tgz 均 2027.1.9，markdown-preview.iife.js 与 pinkie-patches.json 存在。[cle-core#1742](https://github.com/Cle0726/cle-core/pull/1742) Wave 25 合装 `40cf9df4672b241eda605a0b755ad35a8b895b01` 吸收 #1739–#1741，[cle-core#1746](https://github.com/Cle0726/cle-core/pull/1746) 升版本 `d7505d5e29c312da50671053de18085927b63658`。历史 Core [cle-core#1651](https://github.com/Cle0726/cle-core/pull/1651) `51455a1f3c304f6f7cf1a3ae69d263cb52f2b1ac` CI [51602446896](https://github.com/Cle0726/cle-core/actions/runs/51602446896) 6/6；[cle-core#1665](https://github.com/Cle0726/cle-core/pull/1665) `9942981d8efca65f61396488fc00cd23c7ba39fe` 合装 #1660–#1664，CI [51682941459](https://github.com/Cle0726/cle-core/actions/runs/51682941459) 6/6（发布 job skipped）。

### 七批 Product 实际合入（不是候选数）

| PR / Core 锁定 | main 合并 SHA | 合入 UTC | 本批 | 累计 | 剩余 | 同头 Hosted |
|---|---|---|---:|---:|---:|---|
| [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) v2027.1.4 | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` | 2026-12-24T16:36:51Z | 180 | 180 | 140 | [51596583707](https://github.com/Cle0726/super-pinkie/actions/runs/51596583707) / [51596583618](https://github.com/Cle0726/super-pinkie/actions/runs/51596583618) / [51596583597](https://github.com/Cle0726/super-pinkie/actions/runs/51596583597) / [51596583576](https://github.com/Cle0726/super-pinkie/actions/runs/51596583576) 9/9 |
| [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) v2027.1.4 | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` | 2026-12-24T19:54:20Z | 9 | 189 | 131 | [51639956139](https://github.com/Cle0726/super-pinkie/actions/runs/51639956139) / [51639956164](https://github.com/Cle0726/super-pinkie/actions/runs/51639956164) / [51639956168](https://github.com/Cle0726/super-pinkie/actions/runs/51639956168) / [51639956156](https://github.com/Cle0726/super-pinkie/actions/runs/51639956156) 9/9 |
| [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) v2027.1.5 | `faa6241246330f0939de1379ebb2cb421e2efedf` | 2026-12-25T05:26:11Z | 21 | 210 | 110 | [51718175414](https://github.com/Cle0726/super-pinkie/actions/runs/51718175414) / [51718175469](https://github.com/Cle0726/super-pinkie/actions/runs/51718175469) / [51718175426](https://github.com/Cle0726/super-pinkie/actions/runs/51718175426) / [51718175448](https://github.com/Cle0726/super-pinkie/actions/runs/51718175448) 9/9 |
| [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) v2027.1.6 | `256cc1a6660102f5b08aaa361f7266f65528e776` | 2026-12-25T20:10:02Z | 25 | 235 | 85 | [51832404467](https://github.com/Cle0726/super-pinkie/actions/runs/51832404467) / [51832404413](https://github.com/Cle0726/super-pinkie/actions/runs/51832404413) / [51832404426](https://github.com/Cle0726/super-pinkie/actions/runs/51832404426) / [51832404457](https://github.com/Cle0726/super-pinkie/actions/runs/51832404457) 9/9 |
| [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) v2027.1.7 | `09ab133d5be46ddb3f517f69cf99a947b97398bf` | 2026-12-26T05:28:06Z | 23 | 258 | 62 | [51880791107](https://github.com/Cle0726/super-pinkie/actions/runs/51880791107) / [51880791149](https://github.com/Cle0726/super-pinkie/actions/runs/51880791149) / [51880791118](https://github.com/Cle0726/super-pinkie/actions/runs/51880791118) / [51880791105](https://github.com/Cle0726/super-pinkie/actions/runs/51880791105) 9/9 |
| [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) v2027.1.8 | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` | 2026-12-26T13:47:49Z | 16 | 274 | 46 | [51938545807](https://github.com/Cle0726/super-pinkie/actions/runs/51938545807) / [51938545789](https://github.com/Cle0726/super-pinkie/actions/runs/51938545789) / [51938545911](https://github.com/Cle0726/super-pinkie/actions/runs/51938545911) / [51938545865](https://github.com/Cle0726/super-pinkie/actions/runs/51938545865) 9/9 |
| [#1320](https://github.com/Cle0726/super-pinkie/pull/1320) v2027.1.9 | `99d5dab7dd57daeba0c1afe5beefe2ff0610cd88` | 2026-12-27T01:06:28Z | 6 | 280 | 40 | [52005347155](https://github.com/Cle0726/super-pinkie/actions/runs/52005347155) / [52005347153](https://github.com/Cle0726/super-pinkie/actions/runs/52005347153) / [52005347149](https://github.com/Cle0726/super-pinkie/actions/runs/52005347149) / [52005347185](https://github.com/Cle0726/super-pinkie/actions/runs/52005347185) 9/9 |

- #1254 包含 Product #468 / Core #1669 queue-steer interrupt、<=1100px glass drawer B11·S5 对比度修正；初稿 181/10/32 不等于最终 180/9/21。#1233/#1254 恢复的 artifacts.css、study-desk.css、phrases.js 在后来各自验证通过的批次才物理删除；#1246 `91da95a83b734b5b2547585907d5057543ef1f98` 是 metre-workspace/recap 夹具修硬（0 退役、7/7 CI）。
- #1289 吸收 #1285–#1288；#1305 吸收 #1290–#1296、#1298–#1300、#1302–#1304（[#1019 回执](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-8085545809)；候选26，**最终23**）；#1316 吸收 #1308、#1310、#1312、#1313（[#1019 回执](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-8094575269)），另有 checkpoint-ui / native-tool-stream-fixture 严格夹具防抖。
- #1320 吸收 #1317/#1318（[#1019 回执](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-8108207953)，二者均 MERGED）；最后保留既有断言的 native gateway hook 修正 `aec2914bcf628eda949932867b4a4b8af3a5b98e`，第五次 C.le. Node 5,430 项（5,357 pass / 0 fail / 55 skip / 18 TODO），Python 2,191 项 OK（187 skip、14 expected failures），真页 24/24、M5 2/2；portable/Windows 0 fail，真实 macOS WebKit 74/74，合前全部九项绿。前几轮外层 45min 超时与一次配色 locale 初始化间歇失败不抹去；隔离配色防抖方案未进入本树，不以重跑绿宣称已修复该竞态。
- superseded K6 退役 Draft 已按协调回执归档 `archive/2026-12/*` 并 CLOSED/MERGED；曾核定 #875、#886、#1167、#1199、#1200、#1202–#1211、#1227–#1229、#1242–#1253（除 #1246）共29个归档 tag。现阶段无未合入的已验 K6 退役候选；Product #1025 仍是待审批对比度 Draft，#891 仍 OPEN 非 Draft；Core #1457 与 #755 是审批保护 Draft、#1743 是可选未来 Wave 25A chat-4 Draft，未吸收。其他非 K6 产品/设计/中控台等 PR 不在本收口范围。归档不等于候选全数通过；本次文档不操作这些历史 PR/tag。

### 健康棘轮（合并树 tools/health/baseline.json 实读）

| 指标 | #1212 后 | #1233 后 | #1254 后 | #1289 后 | #1305 后 | #1316 后 | #1320 后 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `injections 追踪条目` | 164 | 155 | 134 | 109 | 86 | 70 | 64 |
| `injections 行合计` | 68,844 | 66,645 | 60,917 | 52,349 | 43,616 | 36,777 | 31,992 |
| `important` | 4,734 | 4,714 | 4,441 | 4,093 | 3,865 | 3,839 | 3,836 |
| `importantIndirect` | 7 | 7 | 7 | 7 | 2 | 2 | 2 |
| `mutationObservers` | 21 | 21 | 20 | 19 | 17 | 12 | 7 |
| `mutationObserverRefs` | 13 | 12 | 12 | 10 | 9 | 8 | 8 |
| `subtreeObserverCalls` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `observeUnclear` | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| `setIntervals` | 24 | 24 | 23 | 19 | 18 | 16 | 14 |
| `setIntervalRefs` | 6 | 6 | 5 | 5 | 5 | 5 | 5 |
| `windowGlobals` | 73 | 73 | 66 | 54 | 49 | 40 | 36 |
| `windowGlobalsPerFileSum` | 76 | 76 | 69 | 57 | 52 | 43 | 38 |
| `windowGlobalsIndirect` | 1 | 1 | 1 | 1 | 0 | 0 | 0 |

棘轮包含非 JS/CSS 项，64 追踪条目不同于 40 个物理旧注入；逐批物理集合与当前 head 直接引用另行核验。

---

## 历史综合预审（2026-12-23；以下保留原始时点的证据和判断）

## 接力卡（最后更新：2026-12-23 05:25Z，Antigravity-Win-2752 @ Windows）

- **核对的双主线基准**：
  - `Cle0726/super-pinkie` `main`：`8f32bed83eadd4065aafa3d12e468dd7e8d93c3a`（含 `#1186`、`#1189`、`#1191`–`#1195`；其中 `#1195` 合后 `CI · main` [`51222024198`](https://github.com/Cle0726/super-pinkie/actions/runs/51222024198) **5/5 全绿**、`Code health` [`51222024238`](https://github.com/Cle0726/super-pinkie/actions/runs/51222024238) **绿**；`#1193` `154677c5` `WebKit · main` [`51145641105`](https://github.com/Cle0726/super-pinkie/actions/runs/51145641105) **绿**）。
  - `Cle0726/cle-core` `main`：`62dab513df59012f01d56a62817aefc8dd6b6217`（含 K8 Wave 1–3b `#1564`–`#1574`、真页跨层联测 `#1575` 及 K8 跨层真虫三连修 `#1576`–`#1578`；`#1576` 合后主线 CI [`51243668898`](https://github.com/Cle0726/cle-core/actions/runs/51243668898) **6/6 全绿含 C7**、`Main core pack` `51243668892` 绿；`#1577` CI [`51244390656`](https://github.com/Cle0726/cle-core/actions/runs/51244390656) **6/6 全绿含 C7**；`#1578` CI [`51250551707`](https://github.com/Cle0726/cle-core/actions/runs/51250551707) 全绿含 C7）。
- **已核对范围**：`ACCEPTANCE.md` §2.3 全部 8 条总检查项（G1–G6、H1–H7、H3 界面基线、前后对比表、805 文件本地全量门禁与托管 CI、C4 正式环境连续快照、遗留分支与开放 PR 核对、**第二次统一验收新人测验逐字问答**、M0–M5/M7/K0–K8 汇总）；本稿只做只读汇总与预审台账，**绝不代签未闭环的 K6、用户真机 `K8-2★`、Mac `#876` 补证与 `K1-1★` 转私有**。
- **环境**：Windows 隔离工作树；未占用 18789 端口、未触碰正式 App 与 `~/.openclaw`；未改动 `tests/visual/baseline/`、`tests/visual/real-baseline/`、`tools/release-gate/known-failures.json` 与 `core-manifest.json`。

---

## 给用户的一页总结（大白话）

**一句话结论：第二次统一验收尚未最终签收「全计划通过」；但除 K6（Mac 集成线）及需你本人真机/拍板的 4 项硬门禁外，全部维护计划（M0–M5、M7）与内核接管计划（K0–K4、K5 Windows 端、K7、K8 代码/契约/真页跨层联测）已经全部落实并经实证闭环。**

- **做了什么 & 现在和以前好在哪（核心前后对比）**：
  - 碧琪已经切到自有内核 **`C.le.`（`cle-core v2027.1.1`）** 并发出正式切换版 `v2.5.55`、`v2.5.56`、`v2.5.57`；
  - `!important` 锁在 `5071`（较 M0 基线 `5090` 净降 19），`MutationObserver` 从 `74` 降到 **`29`**（整页共用观察器 `subtree=1`），`setInterval` 从 `91` 降到 **`45`**（减半达标），手写版本号从 `311` **彻底清零为 `0`**，超过 1500 行的手写巨文件从 `16` 个降到 **`11`** 个（`index.mjs`、`windows_desktop.py`、`Launcher.swift` 全部拆小），内核热补丁从 `34` 个缩至 **`1`** 个（仅保留按设计不进内核的 `apply-computer-v2.mjs`），Node 门禁测试从 `274` 份扩充到 **`805`** 份 + Python **`197`** 份；
  - 界面视觉基线自 M5 初始提交后**从未擅自改写**；Windows Edge × `v2027.1.1` 复跑 24 合成画面×3 次 0 抖动与 21/21 热点测试全绿；
  - K7（DeepSeek Harness 技能/MCP/工具类兼容层与安全市场）已独立验收通过；K8（Metre 事件流、三家适配器契约、新前台词典、总谱按钮、权限隔离、脱敏校验器、生产三源到真页跨层联测与总谱逐键实点）代码与测试层全部合入双仓全绿；
  - **第二次统一验收「新人测验」**：全新零上下文 AI 仅读 `CLAUDE.md` 与 `docs/ARCHITECTURE.md`（`cb9607b6`），5 道架构/协作题 **5/5 全对**。
- **还剩什么没做（4 项硬门禁，须完成后再正式改签本报告为「通过」）**：
  1. **K6 Mac 集成线**（严格避让保护中）：`cle-core#1554` / `#1464` / `#1457` / `#623`、`super-pinkie#1167` / `#1132` / `#886` / `#875` 等；另 `tools/work-panel/build-markdown-preview.mjs` 待 Mac Swift 迁移。
  2. **`K8-2★` + `K8-6` 三家真实登录态 CLI 同头复测**：需在同时具备 **Claude Code / Codex / Antigravity（`agy acp`）** 真实可用登录态的用户机器上，基于 `cle-core/main@62dab513+` 完成三家真机任务、补丁、审批消费、运行中中断、断线重连及脱敏录包过 `validateJsonlRecording()`（2026-12-23 Windows 本机实测：`codex.exe 0.172.0` 经 `#1576` 修复后在线探针 `tool_call=0`、`failure={class:"usage_limit"}`、`rateLimits` 脱敏归一化、31.2s 断线重连 11/11 + 中断通过，且脱敏录包 0 发现；`claude` 报 `failureClass=auth`，本机未装 `agy` CLI）。
  3. **Mac 侧 K5 `#876` 补证 & 对比度基线类 PR 收口**：Mac `v2027.1.1` `#876` 补齐 `openclaw.json` 逐 key diff 归档；会改变视觉基线像素的对比度 PR（`#1025` 已由总协调者按 H3 裁定保持草稿不改基线，随 K6 收尾与 `#891` / `cle-core#755` 统一做一次经审计的基线刷新）。
  4. **收尾转私有（`K1-1★`）与终审签收**：全计划收尾时经用户明确点头，将 `Cle0726/cle-core` 切回 `PRIVATE` 并复测私有态 `CLE_CORE_TOKEN` 拉包 CI 全绿，最后由 `summary` 组正式改签本报告为「通过」。

---

## 一、对照用户最初的目标（G1–G6、H1–H7）

### 1.1 维护计划目标 G1–G6

| 编号 | 用户要什么 | 判定 | 最新证据（`super-pinkie@cb9607b6`） |
|---|---|---|---|
| **G1** | 修一处不再牵连别处 | **做到了** | M3 `regions.json` + 区域测试、共用观察器 `laolao-dom-watch.js`（`subtree=1`）、M5 合成/真页视觉基线与 20 项热点全部在 CI 护栏中持续生效；本轮三批修虫 `#1191`/`#1192`/`#1193` 全部 7/7 CI 一次绿且零视觉回退。 |
| **G2** | 修好的东西用户确实能拿到 | **做到了** | `manualVersions.total = 0`（311 → 0）；`stamp.mjs` 接入全部打包与安装路径；旧 `mac-runtime` 快照已于 K5-6 `#841` 退役，`#1194` 清理完残留配置注释。 |
| **G3** | 修好的东西不会在合并时丢失或被改回去 | **做到了** | M1 49 条旧分支已归档清理；本轮清点并关闭已 100% 吸收/合入的 9 张修虫草稿与过时列车 `#1135`。 |
| **G4** | 接手的 AI 有一份准确的地图 | **做到了** | `#1194` 同步更新 `CLAUDE.md` 与 `docs/ARCHITECTURE.md`（去除已退役 `refresh_mac_runtime.py`/`mac-runtime` 并补齐 K7 运行时安装入口）；全新会话新人测验 **5/5 全对**（见第七节）。 |
| **G5** | 混乱程度只降不升 | **做到了** | `Code health` 棘轮在每次 PR 与主线（`51145641098`、`51213377137`）持续绿；各项指标均 ≤ 基线，手写版本号锁定为 0，巨文件由 16 降至 11。 |
| **G6** | 用户感觉不到任何变化 | **做到了（除 K4 允许的文字区）** | `tests/visual/baseline/` 自 M5 初建 `3d233029` 后未改写；`v2027.1.1` 下 Windows Edge 3× 合成基线 0 抖动 + 热点 10/10 + 真页热点 11/11 全绿。 |

### 1.2 内核接管计划目标 H1–H7

| 编号 | 用户要什么 | 判定 | 最新证据（`super-pinkie@cb9607b6` × `cle-core@8dde8605`） |
|---|---|---|---|
| **H1** | 内核是自己的：源码在自己仓库、自己编译 | **做到了（收尾待切私有）** | `Cle0726/cle-core` 独立编译发布 `cle-core-v2027.1.1`（及主线持续打包 `51082595789`）；`core-manifest.json` 唯一内核为 `cle` `2027.1.1`；按用户 12-04 决定全计划收尾再切回 `PRIVATE`。 |
| **H2** | 不推倒重来：沿用 OpenClaw 全部结构 | **做到了** | 首提交与上游 `v2026.7.1-2` 逐文件一致；34 条补丁逐条入库并记于 `SYNC.md`（待同步 = 0）；`K0-1★` 双端官方 ZIP 9,179 文件 SHA-256 已于 2026-12-23 独立逐字节复验通过。 |
| **H3** | **界面不能变**（用户最在意） | **做到了（K6 搬迁块待 K6 终验）** | M5 合成基线自 `3d233029` 零改写；`154677c5` 托管 CI `portable-checks`/`windows-checks`/`C.le. 内核` 视觉全绿；Windows Edge × `v2027.1.1` 合成 3× 2/2、热点 10/10、真页热点 11/11 全绿；K6 迁入块像素等价随 K6 集成单终验。 |
| **H4** | 现有用户不受影响 | **大部分做到（余 Mac `#876` diff 归档）** | 已发正式切换版 `v2.5.55`–`v2.5.57`；**Windows `K5-1★/K5-2★`（`v2.5.54 ↔ v2027.1.1`）三阶段 6 类数据与回退已 100% 闭环**；`K2-5★` Windows `v2027.1.1` 产物冒烟已通过；C5 内部技术名（`~/.openclaw`、`openclaw.json`、包名 `openclaw`）全程未改；Mac `#876` 尚留 `openclaw.json` 逐 key diff 待归档。 |
| **H5** | 不再在成品上打补丁 | **做到了** | 34 条已搬补丁与旧 OpenClaw 打包路径/`mac-runtime`/`ui/runtime` 已于 K5-6 `#841` 删除并留底 `archive/openclaw-path`；`#1194` 清理 5 处残留配置注释；`patch/` 仅余按设计不进内核的 2 项（`patchApplyFiles = 1`），棘轮锁死不再新增。 |
| **H6** | 对用户显示的内核名是 C.le. | **做到了** | K4 全仓收口；`K4-2★` 随包 `LICENSE`（SHA-256 `73571b25...`）与 `THIRD_PARTY_NOTICES.md`（1575 B）在 `154677c5` Windows 产物实测核对通过。 |
| **H7** | 以后能用 DeepSeek Harness 社区插件 | **做到了（隔离实测闭环）** | K7 全部 5 项带 ★ 必过项及 K7-6 均经独立验收通过（见 `briefs/cle-core-1120/review/K7.md`），含 5/5 真实技能仓、3/3 MCP 服务、3/3 工具类 dsh 插件实调与 3/3 越界插件拒绝，边界修复 `#1179` 与文档 `#1178` 已合入。 |

---

## 二、界面不能变（H3）专项核对

- `tests/visual/baseline/`（24 PNG）与 `tests/visual/real-baseline/` 未在本轮任何提交中被修改。
- 2026-12-23 Windows 本机 Edge × `cle-core-v2027.1.1.tgz`（SHA-256 `d131a83d...`）在 `main@154677c5` 上独立复跑：
  - `tests/visual-baseline.test.mjs`（`PINKIE_VISUAL_ENGINE=msedge PINKIE_VISUAL_REPEAT=3`）：**2/2 PASS**（24 画面×3 次 0.000% 抖动，101.2s）；
  - `tests/hotspot-ui-regression.test.mjs`：**10/10 PASS**（H1–H10）；
  - `tests/hotspot-real-ui-regression.test.mjs`：**11/11 PASS**（H1–H10，0 失败 0 跳过，84.9s）。
- 托管 CI 严格像素对照（`main@154677c5`，run [`51145641325`](https://github.com/Cle0726/super-pinkie/actions/runs/51145641325)）：`portable-checks`（Linux 3× ≤0.1%）、`C.le. 内核`、`windows-checks` 全绿。
- 涉及改变视觉基线像素的对比度 PR（`#1025`、`#891` / `cle-core#755`）按规矩未擅自刷新基线，保留待用户拍板。

---

## 三、前后对比表（M0 基线 `2c1fa0bb` → 当前 `154677c5` / `cb9607b6`）

实测命令：`node tools/health/measure.mjs --root <wt>`（2026-12-22 采集于 `154677c5`，`#1194` 仅改文档与脚本注释，所有代码度量保持不变）：

| 指标 | M0 基线（`2c1fa0bb`） | 第一次统一验收（`b2ac1dbc`） | 当前主线（`154677c5` / `cb9607b6`） | 总变化 | 说明 |
|---|---:|---:|---:|---:|---|
| `!important`（注入） | 5090（CSS 5052） | 5072 | **5071** | **−19** | 严格 ≤ 棘轮基线（另 `otherUi` 34） |
| `new MutationObserver`（注入） | 74（含第三方 78） | 29 | **29** | **−45** | 整页共用观察器 `subtreeObserverCalls = 1`（原 47） |
| `setInterval(`（注入） | 91（含第三方 94） | 45 | **45** | **−46** | 减半目标持续达标（另 `otherUi` 1） |
| `window.__*` 全局名（注入去重） | 124（含第三方按文件 129） | 126 | **126** | +2（均登记） | 新代码统一挂 `window.Pinkie.*` |
| 手写版本号（`manualVersions`） | 311 | 0 | **0** | **−311（归零）** | 棘轮锁定为 0 |
| 超过 1500 行手写文件 | 16 | 12 | **11** | **−5** | `index.mjs`、`windows_desktop.py`、`Launcher.swift` 均已拆至 ≤1500 行 |
| `patch/apply-*.mjs` | 34（含调度器） | 36 | **1** | **−33** | 仅余 `patch/apply-computer-v2.mjs`（按设计不进内核） |
| 测试文件数（Node 门禁 / Python） | 274 / 63 | 673 / 181 | **805 / 197** | **+531 / +134** | 大量真浏览器复发测试纳入主线 |
| 截图画面数 | 0 | 24 基准 + 24×2 真页 | **24 基准 + 24×2 真页** | **+72** | `baseline/` 24 + `real-baseline/{linux,win32}` 各 24 |
| 远端未清理旧规划分支 | 49（M1 清单） | 99 | `maint/*`: **0**；`core/*`: **0**（双仓共 50 条已归档至 `archive/2026-12/*` 并清理） | **清零** | 2026-12-23 完成双仓归档（`super-pinkie` 10 条 + `cle-core` 40 条），验证 0 残留 |

---

## 四、各批互不影响与全量门禁复核

1. **双主线托管 CI 全部全绿**：
   - `Cle0726/super-pinkie` `main@154677c5`：[`51145641325`](https://github.com/Cle0726/super-pinkie/actions/runs/51145641325) **5/5 全绿**（`macos-check` / `portable-checks` / `windows-checks` / `C.le. 内核` / `windows-build`）、`WebKit · main` [`51145641105`](https://github.com/Cle0726/super-pinkie/actions/runs/51145641105) 绿、`Code health` [`51145641098`](https://github.com/Cle0726/super-pinkie/actions/runs/51145641098) 绿；`cb9607b6`（`#1194`）合前 6/6 全绿（`51203820913` / `51203304364`）。
   - `Cle0726/cle-core` `main@a79f0fe6`：[`51082595881`](https://github.com/Cle0726/cle-core/actions/runs/51082595881) **6/6 全绿（含 C7）**、`Main core pack` `51082595789` 绿；`#1575`（`8dde8605`）[`51208039751`](https://github.com/Cle0726/cle-core/actions/runs/51208039751) 全绿含 C7。
2. **本机不中断全量 `node tools/release-gate/run-tests.mjs --jobs 4` 实跑（2026-12-23，Windows，`154677c5` × `cle-core-v2027.1.1.tgz`）**：
   - 完整不中断跑完 **805 个测试文件**（耗时 `1403.6s` = 23m24s，0 进程挂死、C4 正式环境未变、`known-failures.json` 零新增）。
   - **779 / 805 文件直接通过**；其余 26 个文件中的 113 条失败经逐一日志归因与单跑复核，**100% 属本机环境差异、0 业务回归**：
     - 未安装 Playwright `webkit` 二进制（`metre-board-*`、`b11-*`、`learning-library-l8-webkit`、`openui-replies`、`sidebar-handshake`、`study-desk-*` 等，已由托管 `WebKit · main` `51145641105` 覆盖通过）；
     - 本机无 `python3` 别名（仅 `python.exe`，影响 `mode-architecture.test.mjs` 7 条、`sec-sweep-unc-paths.test.mjs` 1 条、`night-mode.test.cjs` 1 条）；
     - 外层隔离环境变量 `OPENCLAW_STATE_DIR` 覆盖（取消该外层变量单独复跑 `openclaw-paths.test.mjs` 与 `settings-guard.test.mjs` 均 100% 通过）；
     - 本机 Edge 与 CI Chromium 字体光栅化差异（`visual-real-baseline.test.mjs` 17 条）及临时目录中文路径 GBK 权限（`pinkie-toolbox.test.mjs` 1 条）。

---

## 五、正式环境全程未碰（C4 连续只读证据）

| 时间点（UTC） | `%USERPROFILE%\.openclaw\openclaw.json` | `%LOCALAPPDATA%\Programs\SuperPinkie` | `18789` 监听 |
|---|---|---|---|
| 2026-12-07 09:53Z（第二次验收开工） | `Length=53645, LastWriteTimeUtc=2026-12-03T17:48:56Z` | 存在（`2026-12-03`） | 0 |
| 2026-12-21 18:22Z（K7 独立终验） | `LastWriteTimeUtc=2026-12-03T17:48:56Z` | `NOT_FOUND` | 0 |
| 2026-12-22 19:13Z（Batch 1–3 合完） | `Length=53645, LastWriteTimeUtc=2026-12-03T17:48:56Z` | `NOT_FOUND` | 0 |
| 2026-12-23 00:36Z（K2-5 `v2027.1.1` 冒烟收工） | `Length=53645, LastWriteTimeUtc=2026-12-03T17:48:56Z` | `NOT_FOUND` | 0 |
| 2026-12-23 01:00Z（805 文件本地门禁收工） | `Length=53645, LastWriteTimeUtc=2026-12-03T17:48:56Z` | `NOT_FOUND` | 0 |
| 2026-12-23 05:08Z（`#1576`–`#1578` 收口复核） | `Length=53645, LastWriteTimeUtc=2026-12-03T17:48:56Z` | `NOT_FOUND` | 0 |

---

## 六、遗留分支与开放 PR 核对（截至 2026-12-23 05:25Z）

- **`Cle0726/super-pinkie` 开放 PR（0 张遗漏非 K6 计划修虫单）**：
  - K6 / 保护线：`#1167`、`#1132`、`#886`、`#875`、`#891`（均严格避让）；
  - 视觉基线按 H3 裁定延后至 K6 收尾统一刷新：`#1025`（总协调者已留裁定，保持草稿不改基线与 `real-ignore-boxes.mjs`）；
  - 历史诊断草稿 `#937` 已归档标签 `archive/2026-12/win/k5-signed-max-diagnostic`、关闭 PR 并删除远端分支；
  - 计划外新增功能单：`#1196`（`feat/silent-bg-runner`，按规矩不介入）。
- **`Cle0726/cle-core` 仅余 7 张开放 PR（`#1576`–`#1578` 已全部合入删分支）**：
  - K6 / 对比度保护线：`#1554`、`#1464`、`#1457`、`#623`、`#755`（均严格避让）；
  - Dependabot 依赖单：`#1557`（Android）、`#760`（Swift）。
- **本机协调者工作区与远端旧规划分支**：`F:\tmp\ag-coord-wt`、`F:\Projects\pinkie-wt\cle-ag-2752` 干净，临时探针目录已清理；双仓远端残留 `maint/*` 与 `core/*` 共 50 条已全部先打 `archive/2026-12/*` 标签归档后删除（双仓当前均为 **`0 / 0`**）。

---

## 七、第二次统一验收 · 新人测验（`ACCEPTANCE.md` §2.3 第 7 条）

- **测验对象**：全新零历史只读子代理会话 `deb88021-2ace-419f-85f9-34d20d2d3e7a`（2026-12-23 01:01Z）。
- **输入限制**：严格只允许读取 `super-pinkie@cb9607b6` 的 `CLAUDE.md` 与 `docs/ARCHITECTURE.md`，禁止打开任何其他文件。
- **测验结论**：**5/5 全部答对（通过）**。问答原文如下：

> **1. 改侧栏背景色改哪个文件？**
> - 答案：只改 `ui/injections/laolao-sidebar-surface.css`（它是侧栏背景色与表面样式的负责文件；受区域负责表约束，非负责 CSS 禁止以其他区域的根选择器开头）。
> - 出处：`CLAUDE.md` §2 第 13 行；`docs/ARCHITECTURE.md` §二 第 47 行、§四 第 2 条第 114 行。
>
> **2. 新加一个注入文件要做哪几步？**
> - 答案：共 4 步：
>   1. 放入 `ui/injections/`，不手写 `?v=xxx`，保证 ≤ 1500 行、0 新增 `!important`、0 新增 `MutationObserver`（统一走 `ui/injections/laolao-dom-watch.js` 的 `window.__pinkieDom.watch(selector, handler)`）、0 新增 `window.__*`（新全局变量挂在 `window.Pinkie.<region>`）；
>   2. 在 `ui/injections/laolao-head.fragment.html` 中统一以 `?v=@hash` 引入（JS 懒加载走 `window.__pinkieAsset('<filename>')`，由 `tools/assets/stamp.mjs` 自动生成内容哈希）；
>   3. 在 `ui/injections/regions.json`（及 `ui/injections/REGIONS.md`）登记归属区域，严禁非负责 CSS 以其他区域根选择器开头；
>   4. 运行 `tests/ui-region-ownership.test.mjs`、`tests/code-health-ratchet.test.mjs`、`tests/visual-baseline.test.mjs` 验证通过（不擅自更新 `tests/visual/baseline/`）。
> - 出处：`docs/ARCHITECTURE.md` §四 第 1–2 条；`CLAUDE.md` §2–4。
>
> **3. 修一个内核的问题要在哪个仓库改、改完怎么让碧琪用上？**
> - 答案：一律在自有内核 C.le. 私有源码仓库 `Cle0726/cle-core` 中修改（自 PLAN 7.1-6 起碧琪不再新增 `patch/apply-*.mjs`；旧补丁迁进后删文件需同步删 `tools/health/patch-files.json` 对应行）。改完后在 `Cle0726/cle-core` 跑三平台编译与反向 CI、发布新 `.tgz` Release，再回碧琪仓库更新 `core-manifest.json` 的版本号与 SHA-256，Windows 与 macOS 均按清单安装（`tests/core-manifest.test.mjs` 校验）。
> - 出处：`CLAUDE.md` §3 第 20–21 行；`docs/ARCHITECTURE.md` §一 第 2 层、§二 第 59 行、§四 第 4 条。
>
> **4. 怎么装一个社区技能？**
> - 答案：区分两种方式：① **运行时从 GitHub 安装**：在「技能」页（`/skills`）打开「从 GitHub 安装」，粘贴仓库地址点「预览」，检查文件清单与脚本标记，选择技能并按需显式勾选 MCP 服务（默认不勾选），再确认安装；② **仓内随产品分发**：放入 `skills/<name>/SKILL.md`，登记到 `skills/community-skills.json` 并在 `skills/THIRD_PARTY_SKILLS.md` 注明来源，`services/mode-architecture/skill-routes.mjs` 与双端打包脚本会自动收录。
> - 出处：`CLAUDE.md` §3 第 22 行；`docs/ARCHITECTURE.md` §一 第 5 层、§二 第 58 行、§四 第 5 条。
>
> **5. 多个 AI 同时干活时，怎么知道别人在做什么？**
> - 答案：开工前先执行 `git fetch origin`，查看三处状态避免碰他人独占文件与工作区：① `gh pr list --state open`；② 两份 `PROGRESS.md` 总表；③ 对应批次的 `briefs/<计划>/progress/<批号>.md` 接力卡；完整规矩见 `briefs/program-1120/CONCURRENCY.md`。
> - 出处：`CLAUDE.md` 导读与 §1；`docs/ARCHITECTURE.md` §四 第 6 条。

---

## 八、各批次最终汇总与剩余门禁

| 批次 | 状态（截至 2026-12-23） | 关键收口实证 | 剩余门禁 |
|---|---|---|---|
| **M0–M5、M7**（M6 取消） | **全部通过** | 含 `#826`/`#827`/`#833`/`#834` 补测及 2026-12-23 `M5-5` Edge × `v2027.1.1`（2/2 + 10/10 + 11/11）全绿 | 无 |
| **K0** 摸底 | **通过** | `#803` 补齐 37 条 PATCH-MAP；2026-12-23 HTTP Range 独立逐文件校验 `v2.5.51` 双端 ZIP（各 9,179 文件）64 位清单 SHA-256 与 `K0.md` 完全一致（`K0-1★` 闭环） | 无 |
| **K1** 建内核仓库 | **代码通过；仓库可见性按用户决定收尾转私有** | 首提交/LICENSE/三平台 CI 全过 | `K1-1★` 收尾切 `PRIVATE` + 复跑私有拉包 CI |
| **K2** 双内核 | **通过** | `#54`/`#795`/`#800`/`#827` 及 2026-12-23 `v2027.1.1` Windows 产物（`51145641325`）隔离网关/7 WS RPC/真聊冒烟闭环 | 无（Mac `v2027.1.1` 随 `#876` 一起收尾） |
| **K3 / K4** 补丁与显示名 | **通过** | 34 条补丁全部入 `cle-core`（待同步 0）；`K4-2★` `LICENSE`（`73571b25...`）与 `THIRD_PARTY_NOTICES.md` 在 `v2027.1.1` 产物复核通过 | 无 |
| **K5** 正式切换 | **Windows 闭环 + 已发 `v2.5.55`–`v2.5.57`；Mac 留 1 项补证** | Windows `v2027.1.1` 三阶段升级/回退 6 类数据全一致；`K5-6★` `#841` + `#1194` 清理到位 | Mac `#876` 补齐 `openclaw.json` 逐 key diff 归档；`K5-3★` 用户 3 天试用/书面免除记录 |
| **K6** 界面搬进源码 | **进行中（Codex Mac 保护线）** | 本轮严格避让 `#1554`/`#1167` 等全部 K6 保护单 | K6 Mac 集成合入与像素/热点/棘轮收尾 |
| **K7** DSH 插件兼容 | **独立验收通过** | `review/K7.md`（5 项 ★ + K7-6 全过，含 `#1178`/`#1179`） | 无 |
| **K8** Metre 换代 | **代码/契约/真页跨层/跨层真虫修复/脱敏校验全闭环；待用户真机 `K8-2★`** | `cle-core#1564`–`#1578`（`62dab513`）+ `super-pinkie#1182`–`#1186` 全绿；含 `#1575` 生产三源跨层与总谱逐键实跑、`#1576` 总谱根父动作 + Codex 0.172 协议兼容、`#1577` 三家思考流与终端用量投影、`#1578` 外部错误/计划/ACP 审批展示；两轮非作者独立复审完成 | 用户本机三家真实登录态（Claude Code / Codex / Antigravity `agy`）在 `62dab513+` 完成 `K8-2★` + `K8-6` 脱敏真录包校验 |

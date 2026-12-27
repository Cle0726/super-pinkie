# K6 · 注入文件删除总账（delete ledger）

## 2026-12-27 · K6 当前收口回执（七批合入、六个正式 Core 包）

- 冻结证据：Product [main@99d5dab7dd](https://github.com/Cle0726/super-pinkie/commit/99d5dab7dd57daeba0c1afe5beefe2ff0610cd88)；Core 官方 [v2027.1.9](https://github.com/Cle0726/cle-core/releases/tag/cle-core-v2027.1.9) target `e6833071b336aa15fda4c97db4c53afd92853563`。Product `core-manifest.json` 默认 `cle`，锁 `2027.1.9`，SHA-256 `bc4e8ed999fedb12ae320f9642d64d2f9e2b1ad6367b624ff467ecb055853b2c`。
- 净退役 **280 = 180 + 9 + 21 + 25 + 23 + 16 + 6**，初始 320 个非 vendor 顶层 JS/CSS 中 6 个保护，故可退役口径 **280/314 = 89.2%**；现存 **40 = 6 保护 + 34 保留**，另有 7 个第三方顶层 vendor JS（不在分母）。严格按 Git 树物理删除，不把仅摘 head、草稿或未测计入。逐文件证据：本页当前逐文件表。
- 七批最终 PR 同头 Hosted 检查均绿；#1320 的 9/9 对应 `aec2914b` / 合装 `e2af0249`，实际合入后 `99d5dab7` 含中间 #1321 的 41 个无路径交集文件，合后检查为另一棵树，不拿 PR 绿灯代签合后全测；截至本轮对账 health 已绿，main CI [52035756058](https://github.com/Cle0726/super-pinkie/actions/runs/52035756058) / WebKit [52035756012](https://github.com/Cle0726/super-pinkie/actions/runs/52035756012) 仍待完整结果。非保护项中真实阻塞及有意安全/UX差异保留，不代签全量 K6-1★/K6-2★。
- **未跨用户审批门禁**：不打 Product `v*` tag、不推用户正式更新；`K1-1★` Core 尚未切回 `PRIVATE`，待批准后复测私有拉包；对比度/UX 视觉基线审批 [#891](https://github.com/Cle0726/super-pinkie/pull/891)、[#1025](https://github.com/Cle0726/super-pinkie/pull/1025)、[cle-core#755](https://github.com/Cle0726/cle-core/pull/755)、[cle-core#1457](https://github.com/Cle0726/cle-core/pull/1457) 待明确批准，未改基线。其他批次历史验收与免测记录不被本回执代签。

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

## 当前逐文件总账：仍存在（40 个）

口径：`git ls-tree -r --name-only 99d5dab7dd57 ui/injections`，仅顶层 laolao-*.js/css、排除 laolao-vendor*。head 直引只按实际片段文件名匹配，不等于未加载；以下按五类互斥分组。理由来自对应候选时点的实证或边界，不冒充 v1.9 已重跑所有保留项；旧 12-25 总账仍可从 [30c8fa24f6](https://github.com/Cle0726/super-pinkie/commit/30c8fa24f6) 追溯。

| 文件 | 当前状态 | head 直引 | 证据与保留原因 |
|---|---|---|---|
| `ui/injections/laolao-membership.css` | 保护（永久保护） | 有 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) / [#1231](https://github.com/Cle0726/super-pinkie/pull/1231)：官方服务/会员宿主边界，独立产品服务、会员菜单与资产需保留；不属本批批准退役范围。 |
| `ui/injections/laolao-metre-skin.css` | 保护（永久保护） | 无 | [#891](https://github.com/Cle0726/super-pinkie/pull/891)：弱化色/占位字对比度变更待用户批准，不能借退役改截图基线；#891 保护（未批准视觉改动） |
| `ui/injections/laolao-night.css` | 保护（永久保护） | 无 | [#1025](https://github.com/Cle0726/super-pinkie/pull/1025)：夜间顶栏前景对比度待用户批准；夜间解析期脚本与样式需分别验收；#1025 视觉审批待定 |
| `ui/injections/laolao-official-service.js` | 保护（永久保护） | 有 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) / [#1231](https://github.com/Cle0726/super-pinkie/pull/1231)：官方服务/会员宿主边界，独立产品服务、会员菜单与资产需保留；不属本批批准退役范围。 |
| `ui/injections/laolao-redesign.css` | 保护（永久保护） | 无 | [#1221](https://github.com/Cle0726/super-pinkie/pull/1221)：已批准的玻璃主题基线所有权；后续删减须另审 cascade 和视觉批准；glass #1221 保护 |
| `ui/injections/laolao-theme.css` | 保护（永久保护） | 无 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254)：混合新旧样式的主题及 cascade 基础，后加载规则仍影响学习台答题选项等；不得越界删除。 |
| `ui/injections/laolao-buddy-rig.js` | 保留（部署 / Demo） | 有 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) / [#1245](https://github.com/Cle0726/super-pinkie/pull/1245)：正式 Demo / Python部署与 VM、坏图、tuning 读取；独立资产与companion耦合未全迁。 |
| `ui/injections/laolao-companion.css` | 保留（部署 / Demo） | 有 | [#1245](https://github.com/Cle0726/super-pinkie/pull/1245)：正式 Demo / Python部署、buddy-rig原子资产与直接读取；不单独退役。 |
| `ui/injections/laolao-companion.js` | 保留（部署 / Demo） | 有 | [#1245](https://github.com/Cle0726/super-pinkie/pull/1245)：正式 Demo / Python部署、buddy-rig原子资产；保留正式产品路径。 |
| `ui/injections/laolao-context-compact.js` | 保留（部署 / Demo） | 有 | [#1247](https://github.com/Cle0726/super-pinkie/pull/1247)：tools/compaction-preview/serve.cjs、tools/claude-deploy/deploy-browser-memory-compaction.py 正式部署仍读取/复制。 |
| `ui/injections/laolao-model-picker.css` | 保留（有意不变量） | 有 | [#1309](https://github.com/Cle0726/super-pinkie/pull/1309)：与JS原子留存，Core chat-model-controls.ts:1691–1715 有意Save UX及 reasoning:true 推导，不降级无障碍或对比度门禁。 |
| `ui/injections/laolao-model-picker.js` | 保留（有意不变量） | 有 | [#1309](https://github.com/Cle0726/super-pinkie/pull/1309)：tests/model-picker.test.cjs:591–601旧即时单次合并patch vs native Save 两次RPC并关闭；保留 reasoning:true 推导，不弱化断言。 |
| `ui/injections/laolao-motion-system.css` | 保留（有意不变量） | 有 | [#1245](https://github.com/Cle0726/super-pinkie/pull/1245)：减少动效与 selector specificity 的剩余差异，未签完整旧/新等价；保留 reduced-motion 等视觉/交互契约 |
| `ui/injections/laolao-run-status.css` | 保留（有意不变量） | 有 | [cle-core#1723](https://github.com/Cle0726/cle-core/pull/1723)：warn/slow/done 日间 #831a4a AA 4.80:1，旧 #c2457c 2.39:1；有意对比度差异，不恢复不合格颜色。 |
| `ui/injections/laolao-tool-rows.css` | 保留（有意不变量） | 有 | [#1247](https://github.com/Cle0726/super-pinkie/pull/1247)：四 CSS + stream JS 原子组，全动效展开历史思考差 2,303/1,024,000px；真实 live entering/typeout 未证实，过程卡旧 JS 仍加状态类；对比度 / 动效契约，不自动退役 |
| `ui/injections/laolao-web-gpt-collab.js` | 保留（有意不变量） | 有 | [cle-core#1732](https://github.com/Cle0726/cle-core/pull/1732) / [#1309](https://github.com/Cle0726/super-pinkie/pull/1309)：原生 project-auto 安全禁用 vs 旧 role=switch 直接读者，保留安全边界，不降低 tests/web-gpt-collab.test.cjs 检查。 |
| `ui/injections/laolao-classic-shell.js` | 保留（结构 / 宿主） | 有 | [#1248](https://github.com/Cle0726/super-pinkie/pull/1248)：JS-only day raw0、会员/菜单/焦点动作等价，但 >12 hard readers，820/night 原菜单超时；不签完整；结构性宿主归属及 #891/窄窗契约 |
| `ui/injections/laolao-composer-shot.js` | 保留（结构 / 宿主） | 有 | [#1309](https://github.com/Cle0726/super-pinkie/pull/1309)：与tray原子保留；WebKit 真视频帧正例两owner均不能解码，非证实Core独有故障但双引擎100%门禁未闭环。待 model-picker hit-test 390/820 及I5复验。 |
| `ui/injections/laolao-composer-tray.js` | 保留（结构 / 宿主） | 有 | [#1309](https://github.com/Cle0726/super-pinkie/pull/1309)：同 composer-shot，真实视频帧 WebKit 未取得正例，model-picker 点击命中依赖未闭环；CSS 已独立退休不表示 JS 可删。 |
| `ui/injections/laolao-dom-watch.js` | 保留（结构 / 宿主） | 有 | [#1249](https://github.com/Cle0726/super-pinkie/pull/1249)：同步 motion-preference/sidebar 注册早于 deferred boot040；当时 M5 harness 与 46 个留存消费者依赖，不可替空占位。 |
| `ui/injections/laolao-handoff-bootstrap.js` | 保留（结构 / 宿主） | 无 | [#1249](https://github.com/Cle0726/super-pinkie/pull/1249)：bundle.py:221–227,332–333,483–485 强制应用前一个同步 versioned script；首次 parser handoff 尚需旧契约。 |
| `ui/injections/laolao-mode-switcher.js` | 保留（结构 / 宿主） | 有 | [#1248](https://github.com/Cle0726/super-pinkie/pull/1248)：2/2 raw0 加键盘通过，CI workflow:88–95 及独立工具/夹具仍直接读旧脚本；宿主模式切换与早期接线 |
| `ui/injections/laolao-motion-preference.js` | 保留（结构 / 宿主） | 有 | [#1249](https://github.com/Cle0726/super-pinkie/pull/1249)：同步 handoff 在 native020 包装 matchMedia 前读取，应用/系统默认差异影响首帧 title/splash；B83/tuning/desktop 直接 probes 未迁；parser-time/同步 motion 初始化 |
| `ui/injections/laolao-motion.js` | 保留（结构 / 宿主） | 有 | [#1249](https://github.com/Cle0726/super-pinkie/pull/1249)：mode-controls fixture、motion.test.cjs、K8-7、work-panel/Party 独立读者未迁；parser shim 不是整套序列等价证明；保留 host motion 接线 |
| `ui/injections/laolao-night.js` | 保留（结构 / 宿主） | 有 | [#1249](https://github.com/Cle0726/super-pinkie/pull/1249)：bundle.py:208–215,257–260/build-win.ps1:206 首个 head script 与 versioned asset，早期主题桥未完全替代；统一系统外观 parser-time 判定 |
| `ui/injections/laolao-quiet.js` | 保留（结构 / 宿主） | 有 | [#1249](https://github.com/Cle0726/super-pinkie/pull/1249)：同步 head 在 module 前；#1249 当时尚存的 whiteboard.js:665–667 一次性选 fallback poll（该文件后已退役），sidebar.js:2023 早于 native090；首帧 CPU/quiet 合同未证；宿主调度/quiet契约 |
| `ui/injections/laolao-session-list.js` | 保留（结构 / 宿主） | 有 | [#1253](https://github.com/Cle0726/super-pinkie/pull/1253)：app-sidebar.ts:2061 遇任一 legacy sidebar 或 session-list 即 nativeManagedMode null；旧 sidebar 要 PinkieSessionList.render DOM，原生 shim 仅 invalidate，原子 owner 仍冲突；会话侧栏 owner/宿主契约 |
| `ui/injections/laolao-sidebar-surface.css` | 保留（结构 / 宿主） | 无 | [#1253](https://github.com/Cle0726/super-pinkie/pull/1253) / [#1239](https://github.com/Cle0726/super-pinkie/pull/1239) / [#1254](https://github.com/Cle0726/super-pinkie/pull/1254)：#1253 当时 #1239 账号栏存在并行修改（现已合入）；旧侧栏/列表原子 ownership 与 M5 合成 CSS direct link 仍未完成删除门禁。#1254 另在 sidebar.css 修 <=1100px glass drawer B11·S5 对比度；不是已退役；共享侧栏布局/外观契约 |
| `ui/injections/laolao-sidebar.css` | 保留（结构 / 宿主） | 有 | [#1253](https://github.com/Cle0726/super-pinkie/pull/1253) / [#1239](https://github.com/Cle0726/super-pinkie/pull/1239) / [#1254](https://github.com/Cle0726/super-pinkie/pull/1254)：#1253 当时 #1239 账号栏存在并行修改（现已合入）；旧侧栏/列表原子 ownership 与 M5 合成 CSS direct link 仍未完成删除门禁。#1254 另在 sidebar.css 修 <=1100px glass drawer B11·S5 对比度；不是已退役；共享侧栏宿主与布局 |
| `ui/injections/laolao-sidebar.js` | 保留（结构 / 宿主） | 有 | [#1253](https://github.com/Cle0726/super-pinkie/pull/1253) / [#1239](https://github.com/Cle0726/super-pinkie/pull/1239) / [#1254](https://github.com/Cle0726/super-pinkie/pull/1254)：#1253 当时 #1239 账号栏存在并行修改（现已合入）；旧侧栏/列表原子 ownership 与 M5 合成 CSS direct link 仍未完成删除门禁。#1254 另在 sidebar.css 修 <=1100px glass drawer B11·S5 对比度；不是已退役；共享侧栏网关/宿主接口 |
| `ui/injections/laolao-splash-fx.js` | 保留（结构 / 宿主） | 有 | [#1317](https://github.com/Cle0726/super-pinkie/pull/1317)：Chromium35/35压力、WebKit7/7；WebKit night 9px x183..185/y724..726 sidebar Sun glyph，旧 sidebar.js:1883–1891,1910–1921；同owner也复现，GL/2D hashes10/10 相等，非已证实Core本体故障但未达完整raw0。 |
| `ui/injections/laolao-splash.js` | 保留（结构 / 宿主） | 有 | [#1250](https://github.com/Cle0726/super-pinkie/pull/1250)：冷启动动效原子组；旧 splash.js:90 调 FX；400/700/2600/5000/6500/30000ms、无 WebGL/资源失败/进度所有权和 FX 直接读取未迁齐；parser-time 初次开屏与 host 时机 |
| `ui/injections/laolao-deep-think.js` | 保留（实测阻塞） | 有 | [#1317](https://github.com/Cle0726/super-pinkie/pull/1317)：展开 learning-home WebKit 840 底部 532.765625 vs 515.8125（约17px）；Core ui/src/lib/deep-think/panels.css:217–250，panel-views.ts Work pill SVG，dock.ts:316–344。菜单4/4 raw0 不代表展开卡片等价。 |
| `ui/injections/laolao-message-actions.js` | 保留（实测阻塞） | 有 | [#1319](https://github.com/Cle0726/super-pinkie/pull/1319)：Core ui/src/pages/chat/components/chat-message.ts:2416–2448,2458–2484 与 chat-send.ts:1475–1493 edit single-flight/generation fence，A迟到回执清掉B编辑器、第二RPC误发；tests/message-edit-single-flight-real.test.mjs:51,55,78–82,107–111。 |
| `ui/injections/laolao-process-card.css` | 保留（实测阻塞） | 有 | [#1319](https://github.com/Cle0726/super-pinkie/pull/1319)：原子对，同下；process-thinking-box.ts:51–52,90–109 opened set 未随 optimistic→durable episodeKey 迁移，严格 ui-polish-thinking-segments:171–184 双引擎失败。 |
| `ui/injections/laolao-process-card.js` | 保留（实测阻塞） | 有 | [#1319](https://github.com/Cle0726/super-pinkie/pull/1319)：Core ui/src/pages/chat/components/process-thinking-box.ts:51–52,90–109，process-card-controller.ts:1021,1068–1093；手动展开 live thought 在 durable key 接管时折叠，原子保留。 |
| `ui/injections/laolao-resume.js` | 保留（实测阻塞） | 有 | [#1319](https://github.com/Cle0726/super-pinkie/pull/1319)：Core chat-resume-compat.ts:56–68,188–197、chat-resume.ts:363–368 vs legacy:1777–1801；tests/resume-ui.test.cjs:1929–1940 旧按文本接收不匹配 steered receipt，原生拒绝是 durable ID 安全边界，不降级。 |
| `ui/injections/laolao-run-status.js` | 保留（实测阻塞） | 有 | [cle-core#1741](https://github.com/Cle0726/cle-core/pull/1741)：dock 46/153px、Escape及单owner已对齐；实际day 52/1556/52、night236/4204/236px；composer shell identity transform 形成 fixed containing block/clip，styles/chat/run-status.css:267–268 night meta #a8959f vs #b39faa；不得绕过 WCAG/保护层。 |
| `ui/injections/laolao-settings-user.js` | 保留（实测阻塞） | 有 | [#1318](https://github.com/Cle0726/super-pinkie/pull/1318)：Core ui/src/pages/config/settings-user-cards.ts:1869–1871 缺底部「高级设置（开发者）　›」，legacy:678–679,1494–1501；scrollHeight 5302 vs5157，245,415px。连接卡/关于的有意安全诊断和提示不能为等价删除。 |
| `ui/injections/laolao-side-by-side.js` | 保留（实测阻塞） | 有 | [#1319](https://github.com/Cle0726/super-pinkie/pull/1319)：WebKit night 43px及重复924px 均在header（A/A926、B/B75，同owner也有抖动）；未证实SBS功能本体缺陷但严格0px未闭环，5类直接读取仍待迁（k5-r2-wave7、k5-frontend-wave1、side-by-side-draft-real、side-by-side-history-round-real、side-by-side-ui-e2e及夹具）。 |

## 当前逐文件总账：已删除（280 个）

每行由相邻已合入 cutover Git 树的 `git diff --diff-filter=D --name-only` 生成，与第一父合入净删集合一致；以下每项在 99d5dab7dd57 树不存在，head 无此文件名直引。

| 文件 | 状态 | Product PR | 实际合入 SHA |
|---|---|---|---|
| `ui/injections/laolao-ask-user.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-biqi-notices.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-capabilities.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-chat-usage.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-chat-usage.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-cle-signature.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-compaction-glyph.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-composer-bang.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-composer-bang.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-composer-dock.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-composer-history.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-crew.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-crew.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-desk-chat.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-desk-chat.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-desk-kit.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-desk-kit.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-desk-reward.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-desktop-apps.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-feedback.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-feedback.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-first-person.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-battle.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-battle.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-demo.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-exam-forms.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-exam-hall.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-exam-review.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-exam-review.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-exam.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-exam.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-form-stage.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-fx.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-fx.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-hud.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-hud.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-lecture.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-lecture.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-loadout.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-loadout.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-practice-session.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-practice-session.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-practice.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-practice.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-progress.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-shop.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-shop.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-sig.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-stage.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-stage.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-world.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-game-world.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-image-viewer.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-devices-engine.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-devices.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-explore.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-inline.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-library.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-practice.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-reminder.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-reminder.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-stage.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-live-voice.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-markdown-preview.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-material-preview.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-allow.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-allow.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-backdrop.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-brand.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-brand.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-cat-frames.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-cat.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-children.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-cite.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-cite.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-cmdout.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-cmdout.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-code.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-contrast.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-engine-upstream.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-fav.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-fav.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-files.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-files.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-find.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-find.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-interaction.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-interaction.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-keymap.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-library.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-library.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-lock.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-lock.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-minimap.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-minimap.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-notify.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-notify.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-outputs.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-outputs.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-peek.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-peek.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-pins.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-plan.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-pr.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-pr.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-preview.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-preview.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-queue.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-read.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-session-board.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-ship.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-ship.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-stagefx.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-stash.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-stash.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-suggest.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-suggest.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-tasks.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-tasks.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-thumbs.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-transition.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-undo.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-usage.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-usage.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-web-flag.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-workspace.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-worktree.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-metre-worktree.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-model-name-util.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-model-setup.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-output-preview.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-output-preview.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-page-warmup.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-plan.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-platform-surface.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-platform-surface.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-power-settings.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-progress.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-reading-view.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-reading-view.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-recap.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-recap.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-rest.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-roundtable-entry.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-session-board.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-session-tools.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-side-by-side.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-side-layout.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-sidebar-autohide.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-stream-fx.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-board.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-board.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-conversation.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-drill.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-drill.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-handbook.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-handbook.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-ink.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-lesson.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-lesson.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-notes.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-notes.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-panes.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-split.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-split.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-vocab.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk-vocab.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-study-desk.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-token-format.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-tool-images.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-tool-kind.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-update-background.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-update-dialog.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-usage-cache.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-usage-cache.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-usage-stats.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-workbench-notebook.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-workbench-notebook.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-workspace-focus.css` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-workspace-focus.js` | 已删除 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) | `61d4dc60edf73d3c85b520c4a57354e6af22cc0b` |
| `ui/injections/laolao-learning-devices.css` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-learning-explore.css` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-learning-inline.css` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-learning-practice.css` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-metre-chat.css` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-metre-display.css` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-metre-prompts.js` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-party-entry.js` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-power-settings.css` | 已删除 | [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) | `2cbfa468f937ac9ac9f261e3af29e26407fbea3f` |
| `ui/injections/laolao-desk-reward.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-desktop-apps.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-icons.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-metre-prefs.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-mode-menu-fx.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-model-setup.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-openui.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-openui.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-page-tools.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-queue-steer.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-rich-chart.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-rich.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-rich.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-selection-actions.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-session-cards.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-settings-user.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-startup-home.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-thread-events.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-tool-images.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-ui-subtraction.css` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-usage-stats.js` | 已删除 | [#1254](https://github.com/Cle0726/super-pinkie/pull/1254) | `faa6241246330f0939de1379ebb2cb421e2efedf` |
| `ui/injections/laolao-cle-stage.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-desensitize.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-divider.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-link-viewer.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-material-preview.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-memory.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-memory.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-metre-backdrop.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-metre-backstage.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-metre-cat.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-metre-keys.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-metre-list.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-metre-workspace.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-native.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-perf.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-rich-chart.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-session-cards.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-session-tools.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-side-layout.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-skill-install.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-splash.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-update-dialog.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-whiteboard.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-whiteboard.js` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-workbench.css` | 已删除 | [#1289](https://github.com/Cle0726/super-pinkie/pull/1289) | `256cc1a6660102f5b08aaa361f7266f65528e776` |
| `ui/injections/laolao-artifacts.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-ask-user.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-checkpoint.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-checkpoint.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-classic-shell.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-composer-tray.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-icons.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-immersion.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-laser-pointer.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-learning-library.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-learning-stage.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-message-actions.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-mode-transition-fx.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-mode-transition-fx.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-page-tools.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-phrases.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-session-board-data.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-session-board.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-skill-install.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-startup-home.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-tool-stream.css` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-tool-stream.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-tuning.js` | 已删除 | [#1305](https://github.com/Cle0726/super-pinkie/pull/1305) | `09ab133d5be46ddb3f517f69cf99a947b97398bf` |
| `ui/injections/laolao-artifacts.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-cle-classic.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-cle-forms.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-cle-ink.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-cle-kit.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-cle-space.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-cle-stage.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-cle-steps.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-metre-engine.css` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-metre-engine.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-metre-home.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-metre-perm.css` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-metre-perm.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-metre-skin.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-run-notify.js` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-study-desk.css` | 已删除 | [#1316](https://github.com/Cle0726/super-pinkie/pull/1316) | `cd84fa8c3a8c3f9ffaca45a2f3ba2f17b968c2ad` |
| `ui/injections/laolao-metre-board-data.js` | 已删除 | [#1320](https://github.com/Cle0726/super-pinkie/pull/1320) | `99d5dab7dd57daeba0c1afe5beefe2ff0610cd88` |
| `ui/injections/laolao-metre-board.css` | 已删除 | [#1320](https://github.com/Cle0726/super-pinkie/pull/1320) | `99d5dab7dd57daeba0c1afe5beefe2ff0610cd88` |
| `ui/injections/laolao-metre-board.js` | 已删除 | [#1320](https://github.com/Cle0726/super-pinkie/pull/1320) | `99d5dab7dd57daeba0c1afe5beefe2ff0610cd88` |
| `ui/injections/laolao-workbench-code.js` | 已删除 | [#1320](https://github.com/Cle0726/super-pinkie/pull/1320) | `99d5dab7dd57daeba0c1afe5beefe2ff0610cd88` |
| `ui/injections/laolao-workbench-term.js` | 已删除 | [#1320](https://github.com/Cle0726/super-pinkie/pull/1320) | `99d5dab7dd57daeba0c1afe5beefe2ff0610cd88` |
| `ui/injections/laolao-workbench.js` | 已删除 | [#1320](https://github.com/Cle0726/super-pinkie/pull/1320) | `99d5dab7dd57daeba0c1afe5beefe2ff0610cd88` |

校验：初始 `5732589cf78183e46af3708c2823c85cb915e2fa` 320；七批集合互斥，净删 280，保留 40，无新增、漏列、重复或幽灵项。#1289/#1305/#1316/#1320 的新增删除记录 25+23+16+6=70。历史 217 模块行属于不同口径，仅作追溯。

---

## 历史凭证（2026-12-08 前后；下方状态仅对应原基准，已由上方当前台账替代）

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
| 是（批 2，已核实迁移 + 渲染接线 + 读取方；第 1–50 行 7、第 51–100 行 1、第 101–150 行 6；另 #885 复核 1） | 15 |
| 否（#875 已核实不能删 / 无迁移 PR / 第三方资产） | 65 |
| 否（批 2 已核实：缺接线 / 有未迁移读取方，原因写在行里） | 135 |
| 否（待核实：有迁移 PR，缺接线与读取方证据） | 0 |

原待核实的 2 项已复核：截图等待升内核后与托盘同批；Markdown 预览保留，待 Mac 壳切换和验证。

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

## 批 2 核实（总账第 1–50 个「否(待核实)」行，`laolao-artifacts` … `laolao-metre-brand`）

> 基线：cle-core `gh/main` c316c72e；super-pinkie `origin/main` 5d1a269d7。`laolao-composer-shot`、`laolao-markdown-preview` 两行由 #885 核实，本批不改。

- **接线**：从 `ui/src/main.ts` 与 `apps/metre-web/src/main.ts` 出发沿非测试 import（含 CSS `@import`）求可达文件；迁移代码只在测试里或不可达，算「没接线」。
- **读取方**：在 super-pinkie（不含 tests / briefs / docs / pr-shots / health 基线）里搜旧注入发布的全局名与文件名；head 片段、`regions.json` 是删除本身要改的，不算读取方。
- **加载顺序**：原生 `main.ts` 在 `ui/index.html` body 末尾，晚于全部 head 注入。旧读取方在加载时（模块顶层）就取的全局，原生补不上，只能等读取方先迁；只在事件 / 渲染里懒读的，原生挂上同名全局即可。
- **是(批 2)** 的行：删除 PR 要同时删 head 片段 / `regions.json` 里的引用和只测旧注入的 tests；行内写了额外条件的（compaction-glyph、composer-tray）照做。

## 其它 PR 状态备注

- #171、#174、#200、#201、#221 在 cle-core 为 CLOSED（未合），对应模块不能算已迁移；#221 的 immersion 接线即为 CLOSED。
- #437、#439、#442、#454、#456、#463 等在原盘点时仍 OPEN，对应接线未完成。

## 总账

| 注入模块 | 文件数 | cle-core PR（状态 / 合并 SHA） | 静态引用 | 能否进 #875 |
|---|---|---|---|---|
| `laolao-artifacts` | 2 | 迁移 #81 已合 `bda4781e1` | 无同名 lib | 否:cle-core 只迁了展示用纯函数 `pages/chat/artifact-display.ts`，作品面板 DOM / `pinkie:art-viewer` 查看器 / `window.PinkieArtifacts` 原生都没接；缺作品面板接线 PR |
| `laolao-ask-user` | 2 | 提及 #93 已合 `72eb7769f` | 无同名 lib | 否:问答卡已由 #93 `72eb7769f` 接进 chat-pane，但 `laolao-native.js:150/212` 还读 `window.__laolaoAskUser.parseRecord`，原生不挂这个全局；缺 parseRecord 兼容桥（或 laolao-native 改读原生） |
| `laolao-biqi-notices` | 1 | 提及 #78 已合 `bf6e2c45d` | 无同名 lib | 否:只有纯翻译 `biqi-notices.ts` + 样式在 live 图里，`biqi-notices-controller.ts` 没被任何入口 import；缺控制器接线 PR |
| `laolao-body.fragment` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-buddy-rig` | 1 | 迁移 #69 已合 `4ae8f5bbb` | 无同名 lib | 否:`lib/companion/buddy-rig.ts` 不在 live 图里；`laolao-companion.js`、`laolao-game-form-stage.js` 还读 `__pinkieBuddyRig`；随 companion 接线 |
| `laolao-capabilities` | 1 | 提及 #99 已合 `6305872f2` | 无同名 lib | 否:只有研究开关（`research-toggle*`）接进 chat-composer；`__pinkieCapabilities` 还被 `laolao-settings-user.js` 读，`__laolaoProjectFolderResult` 是 Win 桥 / Mac `LauncherWebBridge.swift` / sidebar / workbench / party / roundtable 的回调，原生都不挂；缺能力面板 + 选文件夹回调接线 |
| `laolao-chat-usage` | 2 | 迁移 #148 已合 `fb8925f3d` | 静态引用 1 处 | 是(#875 批 1) |
| `laolao-checkpoint` | 2 | 迁移 #81 已合 `bda4781e1` | 无同名 lib | 否:只有 `checkpoint-helpers.ts` 在 live 图里，`checkpoint-controller.ts` 没被 import；缺控制器接线 PR |
| `laolao-classic-shell` | 2 | 迁移 #144 已合 `3489fc955` | 有目录无引用 | 否:`lib/classic-shell/` 与 classic-shell / side-layout / workbench 样式都不在 live 图里；`app/windows_bridge_scripts.py` 还引用；缺接线 PR |
| `laolao-cle-classic` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-forms` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-ink` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-kit` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-mark` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-signature` | 1 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-cle-space` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-stage` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-cle-steps` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-compaction-glyph` | 1 | 迁移 #143 已合 `383a2249f`<br>接线 #418 已合 `4db48516b` | 静态引用 1 处 | 是(批 2):接线 #418 `4db48516b`（boot 进 main.ts，挂 `window.__pinkieCompactionGlyph`）；唯一读取方 `laolao-context-compact.js` 在挂载时懒读，原生已挂就不会再加载旧文件。删除 PR 要同时去掉 `laolao-context-compact.js:22` 动态加载 `./laolao-compaction-glyph.js` 的回退 |
| `laolao-companion` | 2 | 迁移 #69 已合 `4ae8f5bbb` | 有目录无引用 | 否:`lib/companion/`（controller / startup-home / buddy-rig）不在 live 图里，`rest-boot.ts` 只为它保留 `__pinkieBuddy` 契约；`laolao-power-settings.js`、`laolao-rest.js` 还读；缺接线 PR |
| `laolao-composer-bang` | 2 | 迁移 #456 OPEN | 无同名 lib | 是(批 2):迁移 + 接线 #456 已合 `611a20b88`（`composer-bang-boot.ts` 进 main.ts，挂 `Pinkie.composerBang`）；读取方 `laolao-sidebar.js:198` 在请求里懒读，原生可接 |
| `laolao-composer-dock` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-composer-history` | 1 | 迁移 #454 OPEN | 无同名 lib | 否:cle-core main 没有对应原生代码（#454 仍 OPEN）；缺迁移 + 接线 |
| `laolao-composer-shot` | 1 | 迁移 cle-core#455 已合 `72285161c`<br>接线 cle-core#479 已合 `b75b8fe5a` | `ui/src/boot/480-composer-tray.ts` → `lib/composer-extensions/tray.ts`（`buildScreenshotRow`，`attach-shot`） | 是(批 2,须与 composer-tray 同删):原生托盘已画截图入口并走原生照片附件，旧 shot 不发布全局；当前碧琪仍锁内核 `v2027.1.1` 并加载旧注入。升至含接线的内核并验证截图入附件后，再与 `laolao-composer-tray.js/.css` 同批删，清理 head fragment 与 `regions.json` 登记及旧注入测试 |
| `laolao-composer-tray` | 2 | 接线 cle-core#479 已合 `b75b8fe5a`（合并车 cle-core#582 `82c9d7f54`） | `ui/src/boot/480-composer-tray.ts` → `lib/composer-extensions/composer-tray-boot.ts`；`styles.css` 引用 `styles/composer-extensions.css` | 是(批 2):原生已接线，旧注入占用 `__pinkieComposerTray` 时让位；原生保留 `.pinkie-tray-btn`，供 `laolao-session-tools.js` 定位菜单。升内核后与 composer-shot 同批删 |
| `laolao-context-compact` | 1 | 接线 #418 已合 `4db48516b`<br>提及 #23 已合 `2bc6b7931`、#56 已合 `8bb3f6700`、#437 OPEN | 无同名 lib | 否:#56 零 DOM,等 K6-3d 切换;#437 仍 OPEN |
| `laolao-crew` | 2 | 迁移 #195 已合 `2cec9551d`<br>接线 #417 已合 `7e4bc1123`<br>提及 #101 已合 `c0550d3aa` | 静态引用 1 处 | 是(批 2):接线已合（`crew-boot.ts` 进 main.ts，挂 `window.PinkieCrew`，随合并车 #432 `ebc9e00f0`）；读取方 `laolao-session-cards.js:383/443` 懒读 |
| `laolao-deep-think` | 1 | 提及 #34 已合 `a4bb8953b`、#436 已合 `1aff1cd0c` | 无同名 lib | 否:只接了档位标签,~1119 行行为未迁(#63) |
| `laolao-desensitize` | 1 | 迁移 #121 已合 `27a552279`、#146 已合 `2b030aee4` | 有目录无引用 | 否:只有错误文案 `friendly-error.ts` 在 live 图里，脱敏按钮 / 小浮层 `lib/desensitize/` 没被 import；缺接线 PR |
| `laolao-desk-chat` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否:`lib/study-desk/desk-chat.ts` 不在 live 图里；8 个学习桌注入还读 `__pinkieDeskChat`；依赖 study-desk 宿主（Linux N10） |
| `laolao-desk-kit` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否:`lib/study-desk/desk-kit.ts` 不在 live 图里；desk-chat 与 study-desk-* 共 5 个注入还读 `__pinkieDeskKit`；依赖 study-desk 宿主 |
| `laolao-desk-reward` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否:`lib/study-desk-views/reward.ts` 不在 live 图里；game-battle / learning-stage / study-desk-* 还读 `__pinkieDeskReward`；依赖 study-desk 宿主 |
| `laolao-desktop-apps` | 2 | 提及 #74 已合 `9d57601e5` | 无同名 lib | 否:只有 `desktop-apps-name.ts` + 样式在 live 图里，`desktop-apps-controller.ts` 没被 import；`laolao-metre-library.js/.css` 还引用；缺控制器接线 PR |
| `laolao-divider` | 1 | 迁移 cle-core#702 OPEN（`37dcafaa`，`ui/src/styles/divider.css`，0 个 important） | 纯样式，`styles.css` 引入 | 否:#702 合后也不能删——夜间 `laolao-night.css` 的 `html[data-pinkie-night]:not(#_n) … !important`（1,5,1）接管聊天气泡，原生 divider 压不过，现在靠旧 divider 的 `:not(#p1):not(#p2):not(#p3)`+important 压住；**等 night 样式随 cle-core#653 迁完再撤**（协调者 12-08 08:44 定，不准用 !important 压 night） |
| `laolao-dom-watch` | 1 | 接线 #406 已合 `73ef71f8a` | 静态引用 1 处 | 否:已接线 #406，但原生 boot 在 body 末尾的 main.ts 里跑，晚于所有 head 注入；artifacts:704、ask-user:269、biqi-notices:276、capabilities:588、chat-usage:191、cle-stage:349 等在加载时就调 `Pinkie.domWatch`，删了会静默不挂观察器。只能等这些读取方全迁完最后删 |
| `laolao-feedback` | 2 | 迁移 #100 已合 `0918123ae` | 无同名 lib | 否:`pages/config/feedback-panel.ts` 不在 live 图里；缺接线 PR |
| `laolao-first-person` | 1 | 接线 #414 已合 `a642f0aad`<br>提及 #83 已合 `ff38f051c` | 无同名 lib | 是(批 2):接线 #414 `a642f0aad`（`first-person-boot.ts` 进 main.ts，挂 `__pinkieFirstPerson` 兼容桥）；无其它读取方 |
| `laolao-game-battle` | 2 | 迁移 #77 已合 `a53412bcf`<br>提及 #139 CLOSED(未合) | 无同名 lib | 否:`lib/study-game-modes/battle.ts` 不在 live 图里；`laolao-study-desk-drill.js` 还读 `__pinkieGameBattle`；依赖学习游戏宿主 |
| `laolao-game-demo` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-game-exam` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否:`lib/study-game-modes/exam.ts` 不在 live 图里；缺接线 PR（随学习游戏宿主） |
| `laolao-game-form-stage` | 1 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否:`lib/study-game/form-stage.ts` 不在 live 图里；game-battle / hud / shop 还读 `__pinkieFormStage`；依赖学习游戏宿主 |
| `laolao-game-fx` | 2 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否:原生 game-fx 不在 live 图里（`motion-preference-boot.ts` 只是注释提及）；game-battle / demo / exam / hud / loadout / practice 等还读 `__pinkieGameFx`；依赖学习游戏宿主 |
| `laolao-game-hud` | 2 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否:原生 hud 不在 live 图里；game-battle / exam / form-stage / loadout / practice 还读 `__pinkieGame`；依赖学习游戏宿主 |
| `laolao-game-loadout` | 2 | 迁移 #77 已合 `a53412bcf`<br>提及 #141 CLOSED(未合) | 无同名 lib | 否:原生 loadout 不在 live 图里；game-battle / hud / practice / shop / stage / world 还读 `__pinkieLoadout`；依赖学习游戏宿主 |
| `laolao-game-practice` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否:原生 practice 不在 live 图里；`laolao-game-hud.js` 还读 `__pinkieGamePractice`；依赖学习游戏宿主 |
| `laolao-game-shop` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否:原生 shop 不在 live 图里；`laolao-game-loadout.js` 还引用；依赖学习游戏宿主 |
| `laolao-game-sig` | 1 | 迁移 #87 已合 `53a8e5123`<br>提及 #140 CLOSED(未合) | 无同名 lib | 否:原生 sig 不在 live 图里；game-fx / hud 还读 `__pinkieGameSig`；依赖学习游戏宿主 |
| `laolao-game-stage` | 2 | 迁移 #87 已合 `53a8e5123` | 无同名 lib | 否:原生 stage 不在 live 图里；game-battle / practice / shop 还读 `__pinkieGameStage`；依赖学习游戏宿主 |
| `laolao-game-world` | 2 | 迁移 #77 已合 `a53412bcf` | 无同名 lib | 否:原生 world 不在 live 图里；缺接线 PR（随学习游戏宿主） |
| `laolao-handoff-bootstrap` | 1 | 迁移 #150 已合 `593585cf3` | 无同名 lib | 否:#150 迁的代码不在 live 图里；`tools/assets/stamp.mjs`、`tools/ui-parity/bundle.py`、`laolao-splash.css` 还引用；缺接线 PR |
| `laolao-head.fragment` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-icons` | 2 | 迁移 #90 已合 `9bd0b81cd` | 无同名 lib | 否:原生已挂 `window.PinkieIcons`（#90，读取方都懒读），但 `laolao-icons.css` 的 `.pinkie-ic` 线条样式原生只在工具箱范围（`styles/composer-extensions.css:132`）；sidebar / session-list / session-tools / laser / link-viewer / classic-shell 的图标会丢样式；缺全局 `.pinkie-ic` 样式迁移 |
| `laolao-image-viewer` | 1 | 迁移 #162 CLOSED(未合)<br>接线 #404 已合 `00c64b0eb`<br>提及 #89 已合 `745d756e8` | 无同名 lib | 是(批 2):接线 #404 `00c64b0eb`（`image-viewer-boot.ts` 进 main.ts，挂 `__laolaoImageViewer`，DOM id 仍是 `laolao-image-viewer`，皮肤样式照用）；读取方 material-preview:620 / metre-thumbs:30 / tool-images:164 都在点开时懒读 |
| `laolao-immersion` | 1 | — 未找到 | 有目录无引用 | 否:cle-core 无迁移 PR |
| `laolao-laser-pointer` | 1 | 提及 #126 已合 `6927f4fe3` | 无同名 lib | 否:只有 `lib/laser-settings.ts` 在 live 图里，激光笔工具本身没原生；`laolao-classic-shell.js` 还读 `__laolaoLaser`；缺迁移 + 接线 |
| `laolao-learning-devices` | 2 | 迁移 #128 已合 `ba6720d7b` | 无同名 lib | 否:原生不在 live 图里；learning-inline / learning-practice 还读 `__pinkieLearningDevices`；依赖学习宿主 |
| `laolao-learning-devices-engine` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-explore` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-inline` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-library` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-practice` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-learning-reminder` | 2 | 提及 #171 CLOSED(未合) | 无同名 lib | 否:原生不在 live 图里（#171 CLOSED）；缺迁移 + 接线 |
| `laolao-learning-stage` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-link-viewer` | 1 | 迁移 #75 已合 `292edb760` | 无同名 lib | 否:原生只接了点击分流 + App 浏览器桥（#75 `4713074f` 的 `link-viewer-controller.ts` 进 chat-pane）；纯网页的 iframe 预览面板（`.laolao-link-viewer__iframe`）和地球按钮（:297）没原生；缺预览面板接线 |
| `laolao-live-voice` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-markdown-preview` | 1 | 迁移 cle-core#462 已合 `3a01a733b` | `ui/src/lib/markdown-preview/`；Control UI 不加载 | 否:不在 head fragment 或 `regions.json`，Mac 原生 `desktop/macos/pinkie/Sources/MaterialPreview.swift` 仍从包内加载旧 bundle。待 Swift 改用 cle-core 构建产物并在 Mac 验证公式、增强模式和相对图片后，再与 `tools/work-panel/build-markdown-preview.mjs` 同删；该生成器未覆盖以上三项，不要拿它重生成现有 bundle |
| `laolao-material-preview` | 2 | 迁移 #114 已合 `a46475567` | 无同名 lib | 否:原生不在 live 图里（`image-viewer-boot.ts` 只是注释提及）；Mac `LauncherWebBridge.swift` 回调 `__laolaoMaterialPreviewResult` / `__laolaoMaterialPreviewToast`；缺接线 PR |
| `laolao-memory` | 2 | 迁移 #95 已合 `d94f1ac18` | 无同名 lib | 否:原生不在 live 图里；`laolao-classic-shell.js/.css` 还引用；缺接线 PR |
| `laolao-message-actions` | 2 | 接线 #393 已合 `8f0510a94`<br>提及 #33 已合 `ddce8a85d`、#53 已合 `1038e84b7` | 无同名 lib | 否:消息操作按钮已原生（#393 `8f0510a94`），但原生不挂 `__pinkieMessageActions`；artifacts / chat-usage / metre-backstage / metre-cite / metre-files / metre-preview / session-tools 7 个注入还读；缺兼容桥 |
| `laolao-metre-allow` | 2 | 迁移 #199 已合 `c5913b263`<br>提及 #252 已合 `d3928d3e4` | 无同名 lib | 是(批 2):迁移 + 接线已合（`metre-allow-boot.ts` 进 main.ts，挂 `Pinkie.metreAllow`，随合并车 #582 `82c9d7f54`）；无运行时读取方（metre-lock / metre-perm 只是注释提及） |
| `laolao-metre-backdrop` | 2 | 迁移 #289 已合 `e304b7d04`<br>提及 #387 OPEN | 有目录无引用 | 否:`lib/metre-backdrop` 不在 live 图里，apps/metre-web 只照抄了调色板；`laolao-metre-stagefx.js` 还引用；缺接线 PR |
| `laolao-metre-backstage` | 1 | 迁移 #191 已合 `434e0b29c`<br>接线 cle-core#543（降级接线） | 有目录无引用 | 否:降级接线，旧注入保留（cle-core#543 只接状态带，不可交互 role=status，旧注入在时原生让位；队列深度 / 引擎可用性 / 外部引擎声部 / 明细 popover / 同步 未迁，由叠 #543 的后续单迁完后再删）；`laolao-metre-board.js` 还引用 |
| `laolao-metre-board` | 2 | 提及 cle-core#379 已关闭（未合）、cle-core#405 已合 `ba2f9911e`；JS 宿主 cle-core#728 已合 `5eb78f2e3` | `ui/src/boot/730-metre-board.ts` → `lib/metre-board/metre-board-boot.ts` | 否:原生与旧注入互相让位，均兼容 `__pinkieMetreBoard`；碧琪仍加载旧 JS/CSS。样式仍靠 `laolao-metre-board.css` 两条 `!important` 隐藏非 Metre 的入口和覆盖停靠边距。待 sidebar-surface（cle-core#727 已合 `6c66f89ac`）、side-layout（cle-core#500 已合 `9c9bd6462`）、ui-subtraction（cle-core#653 已关闭未合）的旧注入退出后再迁样式并验收；原生接线已合不等于旧样式已退出 |
| `laolao-metre-board-data` | 1 | 迁移 #196 已合 `1e2b72e0b` | 有目录无引用 | 否:原生不在 live 图里；metre-backdrop / metre-backstage 还读 `__pinkieMetreBoardData`；缺接线 PR |
| `laolao-metre-brand` | 2 | 提及 #379 OPEN、#387 OPEN | 有目录无引用 | 否:apps/metre-web 只照抄了 LOGO 网格；metre-backdrop / metre-board / splash 还读 `__pinkieMetreBrand`；缺兼容桥或随读取方一起迁 |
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
| `laolao-power-settings` | 2 | 迁移 #97 已合 `2dbb9060b` | 无同名 lib | 否:`pages/config/power-settings-model.ts` 只迁了纯数据模型,仍在 cle-core no-orphan 白名单(main.ts 不可达);DOM 与 16 KB CSS 未迁,companion.js 仍读 `__pinkiePower`;待 #562 OPEN |
| `laolao-process-card` | 2 | 接线 #64 CLOSED(未合)、#439 OPEN<br>提及 #42 已合 `3520be5f6`、#62 已合 `ab224b863` | 无同名 lib | 否:控制器零 DOM/零 CSS(#62);process-card.css 未迁 |
| `laolao-progress` | 1 | 迁移 #79 已合 `a3faec07f` | 无同名 lib | 否:`public-progress-controller` 已由 chat-pane 接上(设置迁移 + 名字别名),但 pane 标记类 `pinkie-public-progress` 仍由注入添加(chat-pane.ts:774 注释写明),`laolao-theme.css` / `styles/skin-theme.css` 的过程样式都靠它;待 #496 OPEN |
| `laolao-queue-steer` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-quiet` | 1 | 迁移 #122 已合 `70278bd1c` | 无同名 lib | 否:`lib/quiet-pacing.ts` 只进了纯引擎桶 `pinkie-engines.ts`(`Pinkie.enginesSync`),没有 DOM 启动;原生无人发布 `__pinkieQuiet`,rest-boot 与 cle-stage / companion / immersion 注入都读它;无接线 PR |
| `laolao-quota` | 1 | — 未找到 | 无同名 lib | 否:第三方/数据资产,无迁移对象 |
| `laolao-reading-view` | 2 | 提及 #102 已合 `e0c835f47` | 无同名 lib | 是(批 2):#102 已合 `e0c835f47` 的 `reading-view-controller` 由 chat-page.ts 挂上,并发布同形 `__pinkieReadingViews`;`styles/chat/reading-view.css` 已 @import,注入 9 个类全在;super-pinkie 只剩测试读它 |
| `laolao-reasoning-assets` | 27 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-recap` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-redesign` | 1 | 迁移 #124 已合 `939749642` | 无同名 lib | 否:`styles/skin-redesign.css` 未 @import 进 styles.css,`lib/skin` 仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #653 OPEN |
| `laolao-rest` | 1 | 迁移 #94 已合 `e3bdb1f91` | 无同名 lib | 是(批 2):接线是 #490 已合 `d2abc607a`(本行 PR 列漏了它):`rest-boot.ts` 由 main.ts:54 调用,发布同形 `__pinkieRest`(别名 `Pinkie.rest`),听 `pinkie:tuning-change`,向 `__pinkieQuiet` 注册 "rest";buddy-rig / companion / power-settings 读的是全局,不读文件 |
| `laolao-resume` | 1 | 迁移 #51 已合 `306332641`、#52 已合 `5c5a8a6cd`<br>提及 #21 已合 `ca014e368`、#49 已合 `2ad29481f`、#435 已合 `882398d63` | 无同名 lib | 否:`pinkie:gateway-reconnected` 等仍被 run-status/thread-events 监听,cle-core 无发射方;等 run-status 接线(#397) |
| `laolao-rich` | 2 | 提及 #320 已合 `4705f53e5` | 无同名 lib | 否:#320 只迁了 KaTeX 按需加载;`__laolaoRich` / `__laolaoRichApi` 原生无发布,capabilities.js / plan.js 仍读,42 KB CSS 未迁;待 #608 OPEN |
| `laolao-rich-chart` | 2 | 迁移 #151 已合 `d522762c7` | 有目录无引用 | 否:`lib/rich-chart` 仍在 cle-core no-orphan 白名单(main.ts 不可达),`styles/rich-chart.css` 未 @import;roundtable server.py:1182 直接伺服注入文件,composer-shot / desktop-apps 注入仍引用;待 #548 / #608 OPEN |
| `laolao-roundtable-entry` | 1 | 迁移 #150 已合 `593585cf3` | 无同名 lib | 否:`lib/entry-routes` 仍在 cle-core no-orphan 白名单(main.ts 不可达)(server.py 只引用同名 png,不算读取方);待 #519 OPEN |
| `laolao-run-notify` | 1 | 提及 #84 已合 `d1921c8df` | 无同名 lib | 否:run-notify 控制器已由 app-host / 侧栏挂上,但原生不发布 `__pinkieRunNotify` / `__pinkieNotifyPermission`:Mac LauncherWebBridge.swift:232 回调 `__pinkieNotifyPermission`,metre-notify 注入与 `lib/metre-notify` 都转给 `__pinkieRunNotify`;待 #486 OPEN |
| `laolao-run-status` | 2 | 接线 #397 OPEN<br>提及 #36 已合 `a65be95f2` | 无同名 lib | 否:#36 只迁描述器,接线 #397 仍 OPEN;`__pinkieRunStatus` 原生无发布,chat-ui-harness 脚本仍读 |
| `laolao-selection-actions` | 1 | 迁移 #85 已合 `5d2ac9499` | 无同名 lib | 否:原生 boot(main.ts:75)只发布 `Pinkie.selectionActions`,不发布 `__pinkieSelectionActions`;companion.js:1051 / learning-stage.js:591 / study-desk-vocab.js:388 仍调 `__pinkieSelectionActions.register`;待 #485 OPEN |
| `laolao-session-board` | 2 | 提及 #61 已合 `8f47798b4`、#405 已合 `ba2f9911e` | 无同名 lib | 是(批 2,须与 session-board-data 同删):#405 已合 `ba2f9911e` 的 `SessionBoardController` 由 app-sidebar.ts 挂上,`styles/chat/session-board.css` 已 @import,注入 27 个类全在;`Pinkie.sessionBoardUi` 只有测试读 |
| `laolao-session-board-data` | 1 | 提及 #43 已合 `161418f7f`、#61 已合 `8f47798b4`、#405 已合 `ba2f9911e` | 无同名 lib | 是(批 2,须与 session-board 同删):#43 / #405 的 `session-board-data.ts` 经 `session-board-source` 由侧栏控制器使用;原生不发布 `window.Pinkie.sessionBoard`,剩余读取方只有 `laolao-session-board.js`(同删)和 `tools/pr-shots/729-unfold.mjs`(删除 PR 顺手改);`pinkie:session-board-ready` 只有 session-board.js 听 |
| `laolao-session-cards` | 2 | 接线 #417 已合 `7e4bc1123`<br>提及 #103 已合 `7dfdb4b23` | 无同名 lib | 否:#417 接的是 crew 条(`PinkieCrew`),`pages/chat/session-cards.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`PinkieSessionCards` 原生无发布,session-list.js 仍读;无接线 PR |
| `laolao-session-list` | 1 | 接线 #450 已合 `ccf6ad9f4`<br>提及 #59 已合 `d7ee4205e` | 无同名 lib | 否:`window.PinkieSessionList` 仍被 9 个注入与 13+ 测试使用;#450 才接 app-sidebar(未在本批核实) |
| `laolao-session-tools` | 2 | 迁移 #194 已合 `1d28d93e8`<br>提及 #101 已合 `c0550d3aa` | 无同名 lib | 否:`session-tools-*` / `crew-summary` / `lib/metre-cite` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`PinkieSessionTools` 被 artifacts / metre-workspace / sidebar / startup-home 注入读;待 #597 OPEN |
| `laolao-settings-user` | 2 | 迁移 #115 已合 `c98fba5e1`<br>提及 #17 已合 `409538592` | 无同名 lib | 否:`user-settings-rules.ts` 只迁纯规则,仍在 cle-core no-orphan 白名单(main.ts 不可达);87 KB DOM 与 25 KB CSS 未迁,`__laolaoProjectFolderResult` 由 windows_bridge_scripts.py / Mac LauncherWebBridge 回调;无接线 PR |
| `laolao-side-by-side` | 2 | 提及 #35 已合 `132ed0487`、#57 已合 `ef08a63b7`、#441 OPEN | 无同名 lib | 否:控制器零 DOM/零 CSS(#57),等 K6-8d 切换 |
| `laolao-side-layout` | 2 | 迁移 #152 已合 `0387ac06a` | 有目录无引用 | 否:`lib/side-layout` 仍在 cle-core no-orphan 白名单(main.ts 不可达),`styles/side-layout.css` 未 @import;classic-shell.css 仍引用;待 #500 OPEN |
| `laolao-sidebar` | 2 | 迁移 #176 已合 `c7e4c1b9a`、#182 已合 `a34cc4587`、#184 已合 `ca344e2ae`、#186 已合 `3e2c20fe8`、#187 已合 `b7d626fcd`、#188 已合 `c64438ee8`、#189 已合 `b29253e89`、#456 OPEN<br>提及 #61 已合 `8f47798b4`、#101 已合 `c0550d3aa`、#106 已合 `867845fb3`、#109 已合 `9be7c0305` | 无同名 lib | 否:#176–#189、#101 / #106 / #109 只迁了纯函数,仍在 cle-core no-orphan 白名单(main.ts 不可达)(#456 / #61 是别的模块);100 KB 注入的 DOM 未迁,`__laolaoSidebar` 被 windows_bridge.py 等读;无整体接线 PR |
| `laolao-sidebar-autohide` | 1 | 迁移 #160 已合 `eb39b852e` | 有目录无引用 | 否:`lib/sidebar-autohide` 仍在 cle-core no-orphan 白名单(main.ts 不可达);metre-board.js / sidebar-surface.css 仍引用;待 #494 OPEN |
| `laolao-sidebar-surface` | 1 | 迁移 cle-core#727 OPEN（`a8e87caa`，`ui/src/styles/sidebar-surface.css`，0 个 important；协调者 12-08 10:08 看图过） | 纯样式，`styles.css` 引入 | 否:#727 合后也不能删——注入里 `#laolao-session-manager` 分组行、`.laolao-session-controls` 搜索胶囊与 `.pinkie-sidebar-entry`、`.pinkie-session-search-*` 搜索弹窗、`.pinkie-connection-status` 连接状态胶囊的样式，只给旧 `laolao-session-list.js` / `laolao-sidebar.js` 建的 DOM 用，原生不画这些（#727 PARITY 记在 `injectionDomOnly`）；**等 `laolao-session-list.js`（及连接状态胶囊）原生化后才删**（协调者 12-08 10:08 定下线顺序） |
| `laolao-skill-install` | 2 | 提及 #107 已合 `d825b863a` | 无同名 lib | 是(批 2):#107 已合 `d825b863a` 的技能安装卡片由 skills-page.ts 挂上,`styles/skill-install.css` 已 @import,注入 24 个类全在;注入不发布全局,剩余读取方只有测试与 pr-shots 注释 |
| `laolao-splash` | 2 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-splash-fx` | 1 | — 未找到 | 无同名 lib | 否:cle-core 无迁移 PR |
| `laolao-startup-home` | 2 | 迁移 #69 已合 `4ae8f5bbb` | 无同名 lib | 否:`lib/companion/startup-home-*` 仍在 cle-core no-orphan 白名单(main.ts 不可达),`styles/startup-home.css` 未 @import;`__laolaoStartupHome` 原生无发布;待 #588 OPEN |
| `laolao-stream-fx` | 1 | 提及 #149 已合 `9453afdcd` | 无同名 lib | 否:`stream-fx.ts` 只进纯引擎桶,没有 DOM 启动;laolao-theme.css 仍引用;待 #533 OPEN |
| `laolao-study-desk` | 2 | 迁移 #71 已合 `52cabdd6f` | 有目录无引用 | 否:`lib/study-desk/*` 整簇 仍在 cle-core no-orphan 白名单(main.ts 不可达),`styles/study-desk-core.css` 未 @import;`__pinkieStudyDesk` 原生无发布,game-hud / desk-chat 注入听它的事件;待 #604 OPEN |
| `laolao-study-desk-board` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否:`lib/study-desk/board.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #570 OPEN |
| `laolao-study-desk-conversation` | 1 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否:`lib/study-desk/conversation.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`__pinkieStudyConversation` 被 desk-chat / learning-stage / handbook / notes 注入读;无接线 PR |
| `laolao-study-desk-drill` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否:`lib/study-desk-views/drill.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达),`styles/study-desk-views.css` 未 @import;`__pinkieDrill` 被 game-battle / game-hud 注入与 tools/study-desk 读;待 #575 OPEN |
| `laolao-study-desk-handbook` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否:`lib/study-desk-views/handbook.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`__pinkieDeskHandbook` 被 game-hud / study-desk 注入读;无接线 PR |
| `laolao-study-desk-ink` | 1 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否:只有 55 KB CSS,对应的 `styles/study-desk-core.css` 未 @import;study-desk-split.css 仍引用;无接线 PR |
| `laolao-study-desk-lesson` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否:`lib/study-desk-views/lesson.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`__pinkieStudyDeskLesson` 被 game-hud / handbook / study-desk 注入读;无接线 PR |
| `laolao-study-desk-notes` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否:`lib/study-desk-views/notes.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);study-desk.js 仍引用;无接线 PR |
| `laolao-study-desk-panes` | 1 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否:只有 22 KB CSS,对应的 `styles/study-desk-core.css` 未 @import;无接线 PR |
| `laolao-study-desk-split` | 2 | 迁移 #71 已合 `52cabdd6f` | 无同名 lib | 否:`lib/study-desk/split.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`__pinkieDeskSplit` 被 desk-chat / study-desk-conversation / study-desk 注入读;无接线 PR |
| `laolao-study-desk-vocab` | 2 | 迁移 #76 已合 `9451e9fb1` | 无同名 lib | 否:`lib/study-desk-views/vocab` 仍在 cle-core no-orphan 白名单(main.ts 不可达);待 #573 OPEN |
| `laolao-theme` | 1 | 迁移 #124 已合 `939749642`<br>提及 #89 已合 `745d756e8` | 无同名 lib | 否:`styles/skin-theme.css` 未 @import(注入 237 KB);#89 是 image-viewer,不是主题;windows-smoke / work-panel 工具仍引用;待 #653 OPEN |
| `laolao-thread-events` | 1 | 迁移 #142 已合 `22b1e67dc` | 有目录无引用 | 否:`lib/thread-events` 仍在 cle-core no-orphan 白名单(main.ts 不可达);metre-board-data.js 听 `pinkie:thread-events-updated`;待 #536 OPEN |
| `laolao-token-format` | 1 | 迁移 #91 已合 `ce93b464c`、#161 CLOSED(未合) | 有目录无引用 | 否:原生 `Pinkie.tokenFormat` 已由 main.ts:50 发布(#91),但 `services/token-format/format.mjs:2` 直接 import 注入文件;先把服务改指向别处再删;无 PR |
| `laolao-tool-images` | 2 | 提及 #138 已合 `3967a24ae` | 无同名 lib | 否:`tool-images.ts` 只进纯引擎桶;`__pinkieToolImages` 原生无发布,cle-stage.js 与 cle-core#659 的 cle-stage-boot 都读它,image-viewer.js 调用;待 #522 OPEN |
| `laolao-tool-kind` | 1 | 接线 #433 OPEN<br>提及 #96 已合 `f86597fb3` | 无同名 lib | 否:纯函数搬家无 DOM 接线;run-status/cle-stage 仍读 |
| `laolao-tool-rows` | 1 | 提及 #159 已合 `b1710c0bd` | 无同名 lib | 否:#159 只补了 `styles/cle-stage.css` 的选择器,该文件在 main 上未 @import(cle-core#659 OPEN 才 import);metre-cmdout / metre-skin / tool-images 注入仍引用;待 #639 / #659 OPEN |
| `laolao-tool-stream` | 2 | 接线 #60 已合 `6f6885c7b`、#433 OPEN<br>提及 #22 已合 `3146706dd` | 无同名 lib | 否:`tool-stream-display.ts` 纯数据,261 行 CSS 未迁(#60) |
| `laolao-tuning` | 1 | 迁移 #119 已合 `34dd7b59c`<br>接线 #407 已合 `d876e64ff` | 无同名 lib | 是(批 2):#407 已合 `d876e64ff` 的 `tuning-config-boot.ts` 由 main.ts:52 调用,发布同形 `PinkieTuning` 并派发 `pinkie:tuning-change`;power-settings / buddy-rig / companion / rest / cle-space 注入读的是全局,不读文件 |
| `laolao-ui-subtraction` | 1 | 迁移 #124 已合 `939749642` | 无同名 lib | 否:`styles/skin-ui-subtraction.css` 未 @import;metre-prefs.js / metre-skin.css / theme.css 仍引用;待 #653 OPEN |
| `laolao-update-dialog` | 2 | 迁移 #92 已合 `c17383ad3` | 无同名 lib | 否:`pages/config/update-dialog.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);Mac Launcher.swift / windows_bridge.py / launcher-loading.html 调 `__pinkieUpdateProgress` / `__pinkieUpdateResult` / `__pinkieUpdateDialog`;待 #505 OPEN |
| `laolao-usage-cache` | 2 | 迁移 #81 已合 `bda4781e1`、#136 已合 `41377a698` | 无同名 lib | 否:`pages/usage/*` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`services/usage-cache/metrics.mjs:2` 直接 import 注入文件;待 #499 OPEN |
| `laolao-usage-stats` | 2 | 迁移 #81 已合 `bda4781e1`、#136 已合 `41377a698` | 无同名 lib | 否:`pages/usage/*` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`services/party/server.py:1177` 伺服注入文件,`__laolaoUsage` 被 resume / settings-user / sidebar 注入读;待 #590 OPEN |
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
| `laolao-web-gpt-collab` | 1 | 迁移 #123 已合 `98cf92265` | 无同名 lib | 否:#123 只迁了 composer 扩展纯函数(dock / history / queue-steer 仍在白名单);Mac LauncherBrowser.swift 回调 `__laolaoBrowserControlResult`,deep-think.js 调 `__laolaoWebGpt*`;待 #631 OPEN |
| `laolao-whiteboard` | 2 | 迁移 #73 已合 `5ce106def` | 无同名 lib | 否:`chat-whiteboard.ts` 只进纯引擎桶;注入 18 个类在 cle-core 可达 CSS 里一个都没有;roundtable server.py:1179 伺服注入文件;待 #601 OPEN |
| `laolao-workbench` | 2 | 迁移 #131 已合 `627c8cd57` | 有目录无引用 | 否:`lib/workbench/*` 整簇 仍在 cle-core no-orphan 白名单(main.ts 不可达),`styles/workbench.css` 未 @import;`__pinkieWorkbench` 被 services/mode-architecture/workbench.mjs 读;待 #539 OPEN(只覆盖终端逻辑) |
| `laolao-workbench-code` | 1 | 迁移 #131 已合 `627c8cd57` | 无同名 lib | 否:`lib/workbench/code-editor.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);workbench.js 读 `__pinkieWorkbenchCode`;无接线 PR |
| `laolao-workbench-notebook` | 2 | 迁移 #131 已合 `627c8cd57` | 无同名 lib | 否:`lib/workbench/notebook.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);`__pinkieNotebook` 被 services/mode-architecture/workbench.mjs 读;无接线 PR |
| `laolao-workbench-term` | 1 | 迁移 #131 已合 `627c8cd57` | 无同名 lib | 否:`lib/workbench/terminal.ts` 仍在 cle-core no-orphan 白名单(main.ts 不可达);metre-cmdout.js / workbench.js 仍引用;待 #539 OPEN |
| `laolao-workspace-focus` | 2 | 迁移 #131 已合 `627c8cd57`、#145 已合 `2b8c67425`<br>接线 #193 已合 `f11e5125b` | 静态引用 1 处 | 是(#875 批 1) |

## 批 2 核实（待核实第 101–150 行：`laolao-power-settings` … `laolao-workbench-term`）

> 基线：cle-core `main@c316c72e`，super-pinkie `origin/main@413d63e92`（2026-12-08）。只改本节与这 50 行的结论列；上方计数表留给最后合入的核实 PR 统一改，免得三份核实 PR 互撞。

核实方法（每行三项，同第 51–100 行一节）：

1. **迁移是否已合**：取 PR 列每个 PR 的 `ui/src` 非测试文件，看 main 上是否还在，并按注入发布的全局名（`window.__pinkie*` / `Pinkie.*` / `Pinkie*`）在 cle-core `ui/src` 搜原生发布方，不只按文件名。
2. **是否真接上页面**：用 `no-orphan-modules.test.ts` 同一套解析从 `main.ts` 沿 import 追踪；CSS 看 `styles.css` 的 @import 链；可达后再看是谁调用——只进 `pages/chat/pinkie-engines.ts`（`Pinkie.enginesSync` 纯引擎桶）不算接线，要有 main.ts 的 boot 或页面组件真的实例化。有 CSS 的行再比对注入 CSS 的类名在可达 CSS 里是否都有。
3. **剩余读取方**：在 super-pinkie 按文件名和导出全局搜（不算 `tests/`、`laolao-head.fragment.html`、`regions.json`、`REGIONS.md`、`tools/health/*`、`*.tap` 这些删除 PR 会顺手改的清单），重点看其它注入、`services/`、`app/`、`desktop/` 的原生壳回调。

结论：

- **是（批 2）6 个**：`reading-view`（#102）、`rest`（#490，PR 列原来漏了）、`session-board` + `session-board-data`（#405，两行必须同一个删除 PR）、`skill-install`（#107）、`tuning`（#407）。原生都发布了注入同形的全局或由页面组件挂上，CSS 类名全在。删除 PR 要同时去掉 head fragment / regions / tools/health 的条目，改掉读这些文件的测试，以及 `tools/pr-shots/729-unfold.mjs`（它调 `window.Pinkie.sessionBoard.start()`，原生没有这个全局）。
- **接上了但还差一块的 4 个**：`progress`（pane 标记类 `pinkie-public-progress` 仍归注入，待 #496）、`selection-actions`（原生只发布 `Pinkie.selectionActions`，三个注入仍调 `__pinkieSelectionActions.register`，待 #485）、`run-notify`（Mac 壳回调 `__pinkieNotifyPermission`，原生无，待 #486）、`token-format`（`services/token-format/format.mjs` 直接 import 注入文件）。
- **只进了纯引擎桶的 4 个**：`quiet`、`stream-fx`、`tool-images`、`whiteboard`——main.ts 可达，但只是 `Pinkie.enginesSync` 里的纯函数，没有 DOM 启动。
- 其余 36 行的纯函数或样式表在 cle-core 里还是孤儿 / 未 @import，或被原生壳、services 直接读；有 OPEN PR 的各行标「待 #N OPEN」，合入后再核。没有 PR 的列进 super-pinkie#805 的待接线清单。

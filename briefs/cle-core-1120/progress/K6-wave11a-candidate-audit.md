# K6 Wave 11A · A 域候选包退役预验（2026-12-25）

## 基线与结论

- Product `main@a609487d9a2fd63de47bdd3db5dca4a063a8f355`（#1271 已合入）；[Core #1700](https://github.com/Cle0726/cle-core/pull/1700) `9b5b04d00a0e82d242cd08fd992454a0bb6d21ac)，[Run 51782647031](https://github.com/Cle0726/cle-core/actions/runs/51782647031) artifact `cle-core-pack-linux` / 17848677940。
- ZIP SHA-256 `363daa488a2deb367d62dc54e7c3dc70d6c0c04062bccf4869ba73726cb1b347`；tgz SHA-256 `6af718845138672f3ae85d02eb87fcfdedfd800858720b668747f4e737a80768` 与包内 sidecar 一致，package.version 为 `2027.1.5`。这是 #1700 候选产物，**不宣称正式 1.6 发布**。使用测试 tarball override，未修改 manifest。
- 六个隔离席；只对下面 15 项做删除候选诊断。**净退役 0/15，全数保留。** 未有任一文件同时满足 100% raw 0、所有相关真实行为和全部直接读者迁移。未改 head、regions、健康基线、其他域、保护路径或视觉基准；不把仅摘头、局部通过、超时、未跑或原生源码存在等同于退役。
- Chromium 149.0.7827.55；真实页面用隔离安装、假网关。测试中临时摘头/删除均在独立 worktree；实际分支只保存本回执。

## 逐文件记录

| A 域文件（位于 ui/injections/） | 决定 | 具体证据 / 下一步 |
|---|---|---|
| laolao-study-desk.css | 保留 | 实际 native drill 只移除该 link，820×840 日 747px (0.10845%)、夜 5366px (0.77904%)；1440 日 746px (0.05756%)、夜 4044px (0.31204%)，4/4 非零、无 page error。M5 `tests/visual/lib/harness.mjs:267` 仍硬链接；`tests/development-entries-real.test.mjs:65` 直接读。 |
| laolao-learning-library.css | 保留 | 820 日真实带书书架同页摘 link raw 0；删除按钮色 rgb(114,101,119)、font 17px/width 36px/padding 0 不变。但重新加载候选页点击书架超时；`tests/learning-library-l8-webkit.test.cjs:125` PDF 夹具与 `tools/study-desk/harness.mjs` legacyUI/realUI 链接未迁测，不能以同页摘头证明完整退役。 |
| laolao-phrases.js | 保留 | 原生有 B12/Metre 翻译和 __pinkieToolLabels，但 21+ 直接读者尚未迁：`phrases-native-guard.test.cjs:7` VM 所有权/fallback、`phrases-b12-cron-quick-settings.test.cjs:51` 负例、`reading-layout.test.cjs:57`、`first-person-renderer.test.mjs:82`、`tool-kind-words.test.cjs:213` 等；保留 CLE stage :94 仍读工具名全局。 |
| laolao-icons.css | 保留 | `tests/session-cross-mode-ui.test.cjs:223–226` 直接读 3 条精确规则。老折叠 balloon inline-flex!important、新 flex；隐藏 plus 和 reduced-motion 的 important 优先级也不同。需实际级联及窄窗行为验真；没有 raw 0 证据。 |
| laolao-artifacts.css | 保留 | 老 CSS :14 filter gap 8px 12px，Core `ui/src/styles/chat/artifacts.css:111–118` gap 12px。两文件同撤后 820px viewer quiet action 右边界 x854 >820，settings/unrestricted 日夜均不命中；CSS 单撤未闭环，不能归因于 CSS 单撤实测。 |
| laolao-artifacts.js | 保留 | 两文件同撤实际 8/12 过、4/12 败：窄屏缺音频 filter（Core artifact-display.ts:14–24 无 audio vs 旧 :64 有）；错误 toast “找不到这个作品” vs “这个作品打不开”；快捷键 Escape 搜索焦点未复原；viewer 按钮超出边界。独立 intact/仅 CSS 验证中断，基线相同项目未全测；具体行为差和读者仍阻断。 |
| laolao-checkpoint.css | 保留 | Core footer .pinkie-ckpt order 2 vs 旧 order 1；旧 `tools/pr-shots/m6-checkpoint.mjs:74–75,96` 仍直读 CSS/JS。与 JS/link 三件同摘仅 home-chat/day raw 0；不能外推。 |
| laolao-checkpoint.js | 保留 | `tests/checkpoint-ui.test.mjs` 11 原行为（含 sessions history 200、RPC/焦点）仍用旧 VM；真实 `checkpoint-cancel-focus-real` 820/night、1280/day 超时，整个测试 100s 且孤立 server 未关闭；共享资源竞争下不能断定内核回归，未完成迁测。 |
| laolao-link-viewer.js | 保留 | `tests/browser-workspace.test.cjs:68,81,167` 必须迁 Mac/Windows bridge、全模式 rail/icon、script loader 静态合同；`session-cross-mode-ui.test.cjs:221` 图标 fallback。真页焦点测试中断，未通过。 |
| laolao-immersion.js | 保留 | 摘头后 `tests/metre-quiet.test.mjs:90–95` 先行 quiet 与显式注册合同红；需测试原生注册实际行为。受保护 companion.js:232/1127–1129 仍读 floatMark/pointer/energy；其他 reading-layout/night-mode/b81-ime/metre-prefs 直接读。 |
| laolao-desensitize.js | 保留 | #1700 `desensitize.ts:460` 仅记录脱敏诊断类别（upstream）；旧 `tests/desensitize-error-zh-p4.test.cjs:102` 要求日志包含旧异常原文。不得恢复敏感原文或弱化断言，应由安全合同 owner 明确迁测。原旧模块 13/13 过；真页候选测试中断。 |
| laolao-ask-user.js | 保留 | 原生 Lit `chat-pane.ts:1063–1084` 直接 handleSendChat(restoreDraft)，旧 `ask-user-ui.test.cjs:20–38` 直读 body.append、synthetic Enter 和 gateway event；`ask-user-focus-real.test.mjs` literal injection()、`metre-real-app-ui.test.cjs:8,36–49` 未迁。必须验证真实网关/回答/焦点/草稿，不能仅删除旧断言。 |
| laolao-deep-think.js | 保留 | #1698 已修四静态场景按钮定位；#1700 单独物理删除实测 home-thinking/long-conversation 日夜 4/4 raw0；但真页打开档位菜单日 162231px (15.84287%) / 夜 142710px (13.93652%)，旧 334×221.765625、新 292×324.34375，旧 hint 存在，新无，0 pageErrors/failedRequests。#1700 原生菜单 `deep-think-boot.ts:469–496` head/short/footer 无旧独立 hint 节点，而 `tests/visual/lib/deep-think-menu-contrast.mjs:4–8,65–68` 要求全部 4 项，保护 Metre CSS 亦读取旧 hint。Windows smoke :569、work-panel acceptance :78、dock-exit acceptance :28,106 仍硬加载旧脚本。 |
| laolao-context-compact.js | 保留 | [#1278](https://github.com/Cle0726/super-pinkie/pull/1278) 开放，scratch 验证其 native CSS 对比度 2/2 过，但 preview server 启动超时，未复制其在途文件。实际 `tools/claude-deploy/deploy-browser-memory-compaction.py:30–32` 仍向 App 克隆复制旧 JS，未运行或修改部署；其余 VM/hotspot 读取未闭环。 |
| laolao-laser-pointer.js | 保留 | 原旧 VM/source 6/6 过；`tests/subpage-navigation-real.test.mjs:167` 独立 injection、`tests/laser-pointer.test.cjs:179–211` first-statement guard/1500ms observer/五种工具等合同尚未迁入真页。无完整 raw 0 证明。 |

三件摘头（phrases/icons/immersion）因并发资源压力未完成有效截图，不计过或失败；静态保留源 7/7 过。没有用局部截图替代真实全量退役门禁。

## 健康棘轮

`tools/health/baseline.json` 原样不变：134 个计量 entries / 60903 lines / 4441 important / 66 windowGlobals。当前 main 真实量测为 134 / 61316 / 4470 / 66，属本单开始前已存在的差异；不改其他域、保护项或棘轮来掩盖。净变化 0。 `node --test tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs` 15/15 过。


## 主线候选包全量视觉与热点（所有注入保留）

- 首次并发采集只完成 4/24，停下后串行重跑全部 24/24，12 场景 × 日夜，0 pageErrors / failedRequests。该组是同包同机后续摘除比较的参照，不是 15 项整体摘除通过。
- 未做 mask 或容差放宽，将完整参照的实际 PNG 与仓库现存 linux-glass PNG 直接 raw 比较：8/24 raw0，16/24 >0.1%（最大 Metre 看板日 33097px / 3.23213%），候选包本身已有跨版本差异；不将这些归因于本单零删除，也未修改任何基线。此项是未遮罩诊断，非签署原 CI 专门的 mask 规则。
- Deep Think 单独物理删除（独立 Product worktree 的文件/头/region）同 #1700：home-thinking 日夜、long-conversation 日夜全部 raw0、0 pageErrors / failedRequests。但实际点击档位菜单日夜分别非零 162231/142710px，且漏提示和推荐标记，故继续保持 BLOCKED，不能把 #1698 静态修复扩大为整个菜单等价。
- 真实热点 H1–H10 10/10；合成热点 H1–H10 10/10（保留注入主线）。未完成的其他各席候选摘除回归如上表。

- `PINKIE_VISUAL_REPEAT=3 node --test --test-force-exit --test-concurrency=1 --import ./tests/helpers/leak-exit-check.mjs tests/visual-baseline.test.mjs tests/hotspot-ui-regression.test.mjs tests/hotspot-real-ui-regression.test.mjs tests/head-fragment-hotspot.test.mjs`（同候选包）：27/27，通过合成 M5 全 24 图 ×3 确定性及≤0.1%门禁。无基准修改。

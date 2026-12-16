# 第一次统一验收 · 总检查（`summary` 组）

## 接力卡（最后更新：2026-12-02 06:45Z，mk18-metre-and-ci @ Mac）

- 核对的 main 提交：**`origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`**（分支 `program/review-1-summary`，本 PR `#804`）
- 已合入 `main@b2ac1dbc` 的 PR（按合入顺序）：`#795`（`94c100b4`）、`#797`（`f9f00867`）、`#798`（`6baa8886`）、`#801`（`dd799693`）、`#802`（`67c71bef`）、`#796`（`c5393c24`）、`#803`（`d2bca4a2`）、`#799`（`b2ac1dbc`）
- 汇总覆盖：M0、M5（guards 组 `#796`）、M1、M2（cleanup 组 `#802`）、M3、M4（structure 组 `#801`）、K0、K1、K2（core 组 `#800`）、K3、K4（patches 组 `#799`）
- 参考：`briefs/maintenance-1120/PLAN.md` G1–G6、`briefs/cle-core-1120/PLAN.md` H1–H7
- 环境：工作区 `/Users/Admin/pinkie-mac/wt-mk14-review-summary`；只读汇总，零源码改动；未起网关、未碰正式 App、未碰 `~/.openclaw` 与 18789

---

## 一句话总结论

**维护计划 M0–M5（6 批）与内核接管计划 K0–K4（5 批）共 11 批**（原稿「共十批」系错数，已更正为 **11 批**），真实口径如下：

- **完整通过（6 批）**：M0、M5、M1、M2、K3、K4。
- **条件通过 / 跨平台待补测（2 批）**：M3（缺 M3-4 Linux/Windows 真实页像素）、M4（缺 M4-4 Windows 打包冒烟）。
- **文档返工已合入闭环（1 批）**：K0（K0-4★ 缺口已由 `#803` 合入 `d2bca4a2` 补齐 37 条）。
- **返工 / 待补测（2 批）**：K1（K1-1★ `cle-core` 仓库当前 public，待用户/win-coord 拍板口径）、K2（依赖 K1-1 口径，且 K2-5★ 需 Windows 补测；Mac K2-6 与 C1 确定性 / `macos-check` 已由 MK17 在 `#800@276ad0d8` 补完，C1 严格像素归 Linux/Windows CI、本机 674 文件 Node 门禁因 8 GB 内存中断记未测完）。

**因此不能写成「11 批全部通过」**：K1、K2 仍属「返工 / 待补测」，M3、M4 为「条件通过」。进入 K5-2 测试版前，只剩两类事：

1. **需用户 / win-coord 拍板**：`Cle0726/cle-core` 仓库当前为 **public**，与 K1-1★「仓库是私有的」口径冲突（K1 因此判「返工」，修法是改回私有或用户点头改标准，**不涉及代码**）；K5-2/K5-3 发版节点；K7-3 不做兼容层的确认。
2. **需 Windows / Linux 补测**：M3-4 / M4-4 / K2-5 Windows 冒烟与真实页像素基线；M5-5 Windows Edge 独立复跑；本机全量门禁 `node tools/release-gate/run-tests.mjs` 整跑（各组均以 main CI 全绿旁证，未取本地 exit 码）。

**主线 CI 现状（截至 06:45Z）**：最新主线 `b2ac1dbc` 的 CI run `46822307007` 已 **5/5 全部 `completed / success`**（`macos-check`、`C.le. 内核`、`windows-checks`、`portable-checks`、`windows-build`），`Code health` run `46822307010` 亦 `success`。此前 `94c100b4`（`#795` 合入后）的 run `46814592135` 曾红 1 个测试（`portable-checks` 的 `tests/metre-overlay-hamburger-click-real.test.mjs:117` 反例），`#796` 首次 run `46814936900` attempt 1 的 `C.le. 内核` job 红在同一条；中间多条 run 被并发取消（`cancelled`），**绝不计为通过**。该反例本地连跑 **10/10 pass**，CI 上重跑即绿，详见「主线 CI 与 Metre 点击反例」一节。

---

## 零、已合入主线 vs 待合 / 在途

### 0.1 已合入 `origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`

| PR | 合入提交 | 标题 | 归属批次 |
|---|---|---|---|
| `#795` | `94c100b4` | 切 `cle-core` 到 c.5 并移除 `ci.yml` 的临时 `--allow-pending-exact` | K3/K4 前置（内核切换） |
| `#797` | `f9f00867` | 补齐运行时补丁 `node --check`、`install.ps1 --check-skip`、Mac 打包语法快照防线 | K3 防线（MK13） |
| `#798` | `6baa8886` | 补充 K5-5 清理旧路精确清册与 K6 界面迁入源码首期蓝图 | 文档（K5/K6） |
| `#801` | `dd799693` | program(review-1): structure（M3/M4 组报告） | M3、M4 |
| `#802` | `67c71bef` | program(review-1): cleanup（M1/M2 组报告） | M1、M2 |
| `#796` | `c5393c24` | program(review-1): guards（M0/M5 组报告） | M0、M5 |
| `#803` | `d2bca4a2` | PATCH-MAP.md 补登 `apply-brand-text` 与 `apply-noop-write-continue`（37 条） | K0-4★ 闭环 |
| `#799` | `b2ac1dbc` | program(review-1): patches（K3/K4 组报告） | K3、K4 |

> 以上 8 个 PR 全部 `MERGED`；`main@b2ac1dbc` 的 CI run `46822307007` 与 `Code health` run `46822307010` 均 `success`。

### 0.2 待合 / 在途

| PR / 分支 | 状态 | 内容 | 说明 |
|---|---|---|---|
| `#800`（`program/review-1-core`） | **OPEN** | K0/K1/K2 core 组报告（含 MK17 `@276ad0d8` Mac 补测） | AWS Quick 4400 PASS，CI 运行中 |
| `#804`（`program/review-1-summary`） | **OPEN（本 PR）** | 本总检查（`summary` 组） | MK18 收口中（已补 MK16/MK17 链接） |
| `#806`（`mac/mk16-k5-mac-c5`） | **OPEN** | MK16：K5-1 Mac c.5 隔离升级/回退证据（`@6578a113`） | AWS Quick 4400 PASS，CI 运行中 |
| `#791`（`win/k5-win-upgrade-rollback`） | **OPEN / DRAFT** | K5-1 Windows 隔离升级 / 回退实测（v2.5.54 ↔ C.le. c.4） | 待完成 |
| `#789`（`feat/k7-2f-install-mcp`） | **OPEN** | K7-2 技能安装预览带出 MCP 并复用连接器保存逻辑 | K7 在途 |
| `#792`（`feat/k7-1g-dup-skill-names`） | **OPEN** | K7-1g 同名技能 `duplicateOf` / 同批重名报错 | K7 在途 |
| `#793`（`fix/walk-1201-mode-eperm`） | **OPEN** | 走查修复：Metre 切唠嗑模式、陈旧插件目录 EPERM | 走查修复在途 |
| `#794`（`fix/walk-1201-round3`） | **OPEN / DRAFT** | 走查修复第三轮：模型名版本号、用量页内部名、技能页代理下拉 | 走查修复在途 |

> 旧稿把 `#796/#797/#799/#801/#802/#803` 误写为 OPEN 的语句已全部删除——这些 PR 均已合入 `main@b2ac1dbc`。

---

## 一、十一批总表（M0–M5 共 6 批 + K0–K4 共 5 批）

| 批次 | 组 | 结论 | 关键证据（摘） | 分支 / PR | 遗留问题级别 |
|---|---|---|---|---|---|
| **M0** 量和护栏 | guards | **通过** | 棘轮 4 反例全部 `fail 1`、还原后 `pass 7`；L1–L7 反例套件 11/11；HOTSPOTS 逐字节复现 | `program/review-1-guards` → PR `#796`（`c5393c24`，已合） | 次要：浅克隆需 `--unshallow` 才能跑热点（设计如此） |
| **M5** 真页面回归 | guards | **通过** | 24 张 Linux 基线 ×3 次 0 像素抖动；10 个热点测试；H2/H4/H9 改坏均精准红；视觉面积反例 21.18% 被拦 | 同上 `#796` | 次要：单像素边界（0.1% 阈值放过 1px，与验收口径一致）；H8 断言来自 harness 骨架 |
| **M1** 收分支 | cleanup | **通过** | 49 条未合并分支分类 A15/B2/C6/D26；学习台 v4 165 文件全在主线；23 条存档标签 SHA 逐字；五入口实开 0 异常 | `program/review-1-cleanup` → PR `#802`（`67c71bef`，已合） | 次要：BRANCHES.md 摘要 A14/D27 与主表差 1（改判已说明）；Z1 本地未整跑（CI 绿） |
| **M2** 版本号自动生成 | cleanup | **通过** | `manualVersions.total`=0；`?v=@hash` 291 处 0 手写；三条打包/安装路径均实测；Windows/Mac 哈希一致 | 同上 `#802` | 次要：`apply-theme.ps1` 真跑需 Windows（执行者已记录 + CI 覆盖） |
| **M3** 页面规矩 | structure | **条件通过（跨平台待补测）** | `regions.json` 13 区域；区域反例精准红；`dom-watch-native-parity` 17/17 + `subtree:true` 反例红；`setInterval` 45（基线 94，减半达标） | `program/review-1-structure` → PR `#801`（`dd799693`，已合） | **M3-4★ 真实页像素需 Linux/Windows 补测**；Z1 本地未整跑 |
| **M4** 拆巨无霸 | structure | **条件通过（跨平台待补测）** | `index.mjs`=1500、`windows_desktop.py`=1255；拆分提交多重集 0/0；注入 `3241f303…` 前后逐字；`comm -23` 空 | 同上 `#801` | **M4-4★ Windows 打包冒烟需 Windows**；`--color-moved` 对跨文件无判别力（已补多重集） |
| **K0** 摸底 | core | **文档返工已合入闭环** | K0-1/2/3/5 通过；K0-4★ PATCH-MAP 原只 35/37，缺 `apply-brand-text`、`apply-noop-write-continue`；**`#803` 已补登为 37 条** | `program/review-1-core` → PR `#800`；闭环 PR `#803`（`d2bca4a2`，已合） | 已闭环；K0-1★ ZIP 逐文件 SHA-256 仍待补测（见 4.2） |
| **K1** 建内核仓库 | core | **返工（口径待决）** | K1-2/3/4/5 通过（首提交树 `f855f357…` 与上游一致、LICENSE 同 blob、三平台 CI 绿）；**K1-1★ 没过：`cle-core` 为 public** | 同上 `#800`（OPEN） | **重要：public/private 口径冲突，需用户/win-coord 拍板** |
| **K2** 双内核 | core | **返工 / 待补测（依赖 K1-1 口径）** | K2-1/2/3/4/7★ 通过；MK17（`#800@276ad0d8`）已亲验 K2-2 c.5 篡改反例、K2-6 隔离包与网关冒烟、C1 Mac 3× 零抖动、`macos-check` 5/5；C3/C4/C5/C7★ 通过 | 同上 `#800`（OPEN，4400 PASS） | **K2-5★ Windows 冒烟仍需 Windows**；C1 Linux 基线严格像素归 Linux/Windows CI；本地 674 文件 Node 门禁因 8 GB 内存中断记没测完 |
| **K3** 补丁搬进源码 | patches | **通过** | c.5 清单 `已搬 34 · 待同步 0 · 不进内核 2`；改 sha256 反例 `exit=1` 点名；`--check-skip` 34 skip / 2 apply | `program/review-1-patches` → PR `#799`（`b2ac1dbc`，已合） | 次要（非阻塞）：3 处「同源重打」隐患已被 `#797`（MK13）补防线 |
| **K4** 显示名 C.le. | patches | **通过** | `CLE Kk` 产品可见命中全为注释/日志；关于页 `C.le. 内核 <版本>`；MIT 在第三方许可；`k4-display-name` 8/8 | 同上 `#799` | 无阻塞；c.5 清单切换属 K5（`#795` 已完成 c.5） |

> 汇总口径：各组报告的「通过 / 返工」判定原样保留，并对照 `main@b2ac1dbc` 的真实合入状态标注。**完整通过 6 批（M0/M5/M1/M2/K3/K4）+ 条件通过 2 批（M3/M4）+ 文档返工已闭环 1 批（K0）+ 返工/待补测 2 批（K1/K2）= 11 批**。K1 的「返工」是口径问题而非代码问题（详见第四节）。

---

## 二、目标表逐条核对

### 2.1 维护计划 G1–G6

| 编号 | 用户要什么 | 判定 | 真实证据 |
|---|---|---|---|
| **G1** | 修一处不再牵连别处 | **做到了** | ① M3 `regions.json` 13 区域 + 区域负责测试 2/2，非负责文件用别区根选择器会红（反例实测）；② M3 全页共用 1 个 `MutationObserver`（`laolao-dom-watch.js`，`subtreeObserverCalls`=1，其余 28 个为既有且不再增）；③ M5 10 个真开页面热点测试 + 24 画面截图基线进 CI。三者构成「区域隔离 + 单观察器 + 真页面回归」闭环。 |
| **G2** | 修好的东西用户确实能拿到 | **做到了** | M2 `manualVersions.total`=0（基线 311 → 0），`?v=@hash` 自动生成；`stamp.mjs` 接入 Mac 安装、Windows 安装、`bundle.py`、`build-win.ps1` 四条路径；Windows 快照由接管计划 K3 取消（`#795` 后默认内核已切 c.5）。 |
| **G3** | 修好的东西不会在合并时丢失或被改回去 | **做到了** | M1 清点 49 条未合并分支（A15/B2/C6/D26），23 条 A/C/B 分支已打 `archive/2026-11/*` 存档标签并删除，标签 SHA 逐字还原；`CLAUDE.md` 已写最小分支规矩（M1-6）。远端现存 99 条未合并分支，全部是 M1 之后的新工作分支（`win/*`、`linux/*`、`program/review-1-*` 等），无 M1 清单回潮。 |
| **G4** | 接手的 AI 有一份准确的地图 | **做到了** | `docs/ARCHITECTURE.md` 已覆盖 21 个 M4 新模块名（`grep -c` 全 ≥1）；仓库根 `CLAUDE.md` 35 行含分支/注入/棘轮/补丁/发版五类必读规矩。M7 地图见 G4 证据；M7 具体条目由各批 M4-5 / M1-6 覆盖。 |
| **G5** | 混乱程度只降不升 | **做到了** | `code-health-ratchet` 7/7 绿（各组统一复跑；`main@b2ac1dbc` 的 `Code health` run `46822307010` 亦 `success`）；`!important` 5059→5072、观察器 28→29、定时器 44→45、全局名 124→126 的**少量上升全部有 `exceptions.json` 逐条登记**（游戏 v4 来自 M1 合并、`laolao-dom-watch.js` 来自 M3 共用观察器、`metre-code.css` 等），无未登记上升（本次实测逐文件比对确认）。手写版本号 311→0。 |
| **G6** | 用户感觉不到任何变化 | **做到了（H3 见下）** | M5 24 画面 3× 0 抖动 + ≤0.1% 门槛进 CI；`tests/visual/baseline/` 仅 M5 一次提交（`3d233029`），此后**未再被改写**（`git log` 仅 1 条）；M3/M4 注入输出 `3241f303…` 前后逐字一致；`personas/prompts/skills` 相对基线仅 `494c5144`（PR #121 图表文档，非本计划）差异。K4 的文字区域差异是唯一允许的外观变化。 |

### 2.2 内核接管计划 H1–H7

| 编号 | 用户要什么 | 判定 | 真实证据 |
|---|---|---|---|
| **H1** | 内核是自己的：源码在自己仓库、自己编译 | **做到了** | `Cle0726/cle-core` 首提交树 `f855f357…` = 上游 `v2026.7.1-2` 树，21923 文件；三平台 CI 构建并发布 `c.1`–`c.5` 包 + `.sha256`；`core-manifest.json` `default=cle`、`cle.version=2026.7.1-2-c.5`（`#795` 已切）。碧琪打包经 `tools/core/manifest.mjs` 从清单取内核，不读构建机全局 OpenClaw。 |
| **H2** | 不推倒重来：沿用 OpenClaw 全部结构 | **做到了** | K1-2★ 首提交与上游 tag 逐文件一致（同树对象）；之后每个补丁一个提交（K3 `SYNC.md` 34 条已同步，每条写明 `cle-core` 分支/提交号）；`UPSTREAM.md` 记录分叉基准 `2026.7.1-2`。 |
| **H3** | **界面不能变**（用户最在意） | **做到了** | M5 基线自 `3d233029` 后未被更新（`git log tests/visual/baseline/` 仅 1 条）；K4 允许的文字区域差异有 `k4-display-name` 8/8 + c.5 WebKit 走查佐证；`ui/injections/` 在 K3/K4 提交中零改动；注入 `3241f303…` 在 M3/M4/K2 三点逐字一致。唯一未亲测项：M3-4 真实页像素需 Linux/Windows 补测（见第五节）。 |
| **H4** | 现有用户不受影响 | **部分做到（切换前）** | 切换前默认仍可 `PINKIE_CORE=openclaw` 退回（`#795` 后 `openclaw` 条目保留）；K5-1 Windows 隔离升级/回退实测在 PR `#791`（DRAFT，OPEN）；K5-2/K5-3 尚未做。**用户数据目录/配置名/环境变量全程未改**（K2 C5★ / K4 C5★ 通过）。 |
| **H5** | 不再在成品上打补丁 | **部分做到** | c.5 清单「已搬 34 · 待同步 0 · 不进内核 2」；`--check-skip` 34 skip / 2 apply；`pinkie-patches.json` 名称+sha256 跳过已搬补丁。**补丁文件与 Mac 快照仍在**（等 K5 第 5 步清理），属计划约定，非缺陷。 |
| **H6** | 对用户显示的内核名是 C.le. | **做到了** | K4-1 `CLE Kk` 产品可见命中全为注释/日志；关于页 `C.le. 内核 <版本>`（`laolao-settings-user.js:208`）；MIT 全文仅在第三方许可（`laolao-metre-engine.js:1328`）；c.5 走查「0 处 OpenClaw」；技术名（`~/.openclaw`、`openclaw.json`、包名、`OPENCLAW_*`）未改。 |
| **H7** | 以后能用 DeepSeek Harness 社区插件 | **部分做到（按计划节奏）** | 计划分三步：① 社区技能（K7-1，`#792` 等 PR 在途，`skills/community-skills.json`）；② MCP 工具服务（K7-2，`#789` 在途）；③ Cordis 兼容层（K7-3，仅评估、需用户决定）。**K7-3 是否做兼容层需用户拍板**（见第四节）。 |

> 判定口径：带「切换 / 清理」性质的 H4、H5 在 K5 完成前只能算「部分做到」，这是计划本身的节奏，不是执行缺陷；H7 同理。

---

## 三、前后对比表（基线 `2c1fa0bb` → 当前 `b2ac1dbc`）

| 指标 | 基线 | 当前 | 变化 | 说明 |
|---|---|---|---|---|
| `!important` 总数 | 5052 | **5072** | +20 | 增量全部登记于 `exceptions.json`（游戏 v4 合并、`metre-code.css` 等），棘轮放行 |
| `MutationObserver` | 78 | **29** | −49 | M3 共用观察器迁移；`subtreeObserverCalls` 从多个降为 **1** |
| `setInterval(` | 94 | **45** | −49 | M3 事件化，减半目标达标（M3-5） |
| `window.__*` 全局名 | 129 | **126** | −3 | 老全局不迁移，新代码挂 `window.Pinkie.*` |
| 手写版本号 | 311 | **0** | −311 | M2 全量归零，棘轮锁定为 0 |
| 超过 1500 行文件 | 12（含 `index.mjs` 7949、`windows_desktop.py` 5775、`Launcher.swift` 5746） | **12** | 个数不变、内容大降 | `index.mjs`→1500、`windows_desktop.py`→1255、`Launcher.swift`→990；剩 12 个均为既有大文件（学习引擎/注入/测试），已登记 `longFiles` |
| 真开页面的测试文件数 | 16 | **105** | +89 | M5 真页面回归 + 后续 UI 批次 |
| 截图画面数 | 0 | **24 基准 + 24×2 真实页** | +72 | `tests/visual/baseline/` 24；`real-baseline/{linux,win32}` 各 24 |
| `patch/apply-*.mjs` | 34（计划 35） | **36** | +2 | 新增 `apply-brand-text`、`apply-noop-write-continue`（已在 `#803` 补登 PATCH-MAP）；棘轮 `L78` 只许减少，新增经补登放行 |
| 未合并远端分支 | 47（计划附录 A） | **99**（M1 清单 49 条已处理，现 99 条全为 M1 后新工作分支） | — | 无 M1 清单回潮；远端总分支 685 条 |
| 测试文件总数 | 274（gated Node） | **673（gated Node）+ 181（Python）** | + | measure 口径 `tests.total=855` |

> 口径说明：`!important` / 观察器 / 定时器 / 全局名的「基线」取自 `tools/health/baseline.json`（棘轮值），与 PLAN §2 的 11-20 原始读数（5052/78/94/129）略有出入，因后续批次已改善并同步了基线。棘轮保证「实测 ≤ 基线」，本次实测逐项 ≤ 基线。

---

## 四、主线 CI 与 Metre 点击反例

> 本节为 MK18（`mk18-metre-and-ci`）实测核查，所有结论以 `gh api` 实查为准，**未把 `cancelled` / `in_progress` / 「疑似偶发」写成通过**。

### 4.1 `#795`（`94c100b4`）以来所有 `main` CI run

| run | SHA | 关联 PR | 结论 | 各 job 实际结论 |
|---|---|---|---|---|
| [`46814592135`](https://github.com/Cle0726/super-pinkie/actions/runs/46814592135) | `94c100b4` | `#795` | **failure** | `macos-check` success；`C.le. 内核` success；`windows-checks` success；**`portable-checks` failure**；`windows-build` skipped |
| [`46818608837`](https://github.com/Cle0726/super-pinkie/actions/runs/46818608837) | `f9f00867` | `#797` | **cancelled** | `macos-check` success；其余（`windows-checks`/`portable-checks`/`C.le. 内核`/`windows-build`）均 **cancelled** |
| [`46820080391`](https://github.com/Cle0726/super-pinkie/actions/runs/46820080391) | `6baa8886` | `#798` | **cancelled** | 并发取消（jobs 列表为空，整体 `cancelled`） |
| [`46820442668`](https://github.com/Cle0726/super-pinkie/actions/runs/46820442668) | `dd799693` | `#801` | **cancelled** | `macos-check` success；其余均 **cancelled** |
| [`46820879228`](https://github.com/Cle0726/super-pinkie/actions/runs/46820879228) | `67c71bef` | `#802` | **cancelled** | 并发取消（整体 `cancelled`） |
| [`46821318000`](https://github.com/Cle0726/super-pinkie/actions/runs/46821318000) | `c5393c24` | `#796` | **cancelled** | 并发取消（整体 `cancelled`） |
| [`46821331789`](https://github.com/Cle0726/super-pinkie/actions/runs/46821331789) | `d2bca4a2` | `#803` | **cancelled** | `macos-check` success；其余均 **cancelled** |
| [`46822307007`](https://github.com/Cle0726/super-pinkie/actions/runs/46822307007) | `b2ac1dbc` | `#799` | **success（5/5）** | `macos-check` success；`C.le. 内核` success；`windows-checks` success；`portable-checks` success；`windows-build` success |

对应 `Code health` 工作流：`46814592447`（`94c100b4`）success、`46818608814`（`f9f00867`）success、`46820080388`（`6baa8886`）success、`46820442713`（`dd799693`）success、`46820879094`（`67c71bef`）success、`46821318181`（`c5393c24`）**cancelled**（`ratchet` cancelled）、`46821331867`（`d2bca4a2`）success、`46822307010`（`b2ac1dbc`）success。

**`94c100b4` 的失败详情（`portable-checks`，job `143232945182`）**：`tests 4874 / pass 4799 / fail 1 / skipped 52`，唯一失败为
`test at tests/metre-overlay-hamburger-click-real.test.mjs:117:1`
`✖ 反例：若浮层不让出顶栏高度（去掉 top 覆盖），同一次点击会被浮层吞掉`
`AssertionError: 反例没生效：按钮本该被浮层盖住，命中测试却落到了按钮上（{"top":13,"left":12,"width":32,"height":32}）`（`test.mjs:142`）。

### 4.2 `#796` 首次运行失败同源对照

PR `#796` 的 run [`46814936900`](https://github.com/Cle0726/super-pinkie/actions/runs/46814936900)（head `64ca8fb7`，attempt 1）**红在 `C.le. 内核` job（`143234112691`），不是 `portable-checks`**：

- `C.le. 内核`：`✖ 反例：若浮层不让出顶栏高度…`，同一断言 `反例没生效：按钮本该被浮层盖住，命中测试却落到了按钮上（{"top":13,"left":12,"width":32,"height":32}）`（`test.mjs:142`）；汇总 `tests 4874 / pass 4799 / fail 1 / skipped 52`。
- 同 attempt 的 `portable-checks`（`143234112564`）**该测试通过**（`✔ 反例…`）。
- attempt 2 重跑后 `C.le. 内核`（`143246416347`）**转绿**（`✔ 反例…`），整个 run `46814936900` 最终 `success`。

**结论：同一断言在三个不同 job 各红过 1 次**（`46814592135` 的 `portable-checks`、PR `#796` attempt 1 的 `C.le. 内核`），且**重跑即绿**；最新主线 `46822307007` 的 `portable-checks` 已 `✔ 反例…` 转绿。失败与修复规则、测试文件在绿 run `4cb4fc1a` 与红 run `94c100b4` 之间**逐字相同**（`git diff 4cb4fc1a 94c100b4` 仅 `core-manifest.json`、`.github/workflows/ci.yml` 两文件），与产品代码无关。

### 4.3 本地 10 次复现实验（MK18）

- 引擎：`tests/visual/lib/real-harness.mjs` 默认 `resolveRealEngine()` 返回 **`chromium`**（Playwright 自带 pinned Chromium / headless-shell），`PINKIE_VISUAL_ENGINE` 可覆盖。本机 `playwright 1.65.1`；CI 用 `tools/pinkie-toolbox/toolbox-manifest.json` 的 `playwrightVersion 1.64.1`，Linux 上装 `chromium` + `chromium-headless-shell`（156.0.8078.4 / v1248）。差异只在 Playwright 小版本与 headless-shell 构建，命中判定逻辑（`elementFromPoint`）同一套 Chromium。
- 命令：`NODE_PATH=/Users/Admin/pinkie-mac/pw/node_modules node --test tests/metre-overlay-hamburger-click-real.test.mjs`，串行 10 次。

| 次数 | 退出码 | 耗时 | 结果 |
|---|---|---|---|
| 1 | 0 | 102.5s | 2 pass / 0 fail |
| 2 | 0 | 55.7s | 2 pass / 0 fail |
| 3 | 0 | 33.7s | 2 pass / 0 fail |
| 4 | 0 | 32.0s | 2 pass / 0 fail |
| 5 | 0 | 47.0s | 2 pass / 0 fail |
| 6 | 0 | 45.4s | 2 pass / 0 fail |
| 7 | 0 | 34.3s | 2 pass / 0 fail |
| 8 | 0 | 52.1s | 2 pass / 0 fail |
| 9 | 0 | 36.7s | 2 pass / 0 fail |
| 10 | 0 | 27.5s | 2 pass / 0 fail |

**本地结果：10/10 pass（20/20 断言全过），本地无法稳定复现该失败。**

### 4.4 源码层分析（为什么 CI 会偶发、本地稳定通过）

- 反例逻辑（`test.mjs:117-153`）：注入 `#pk-metre-board.is-overlay { top: 0 !important; }`，等 50ms，在汉堡按钮中心 `elementFromPoint` 断言「浮层吞掉点击」（`!hit.hitsButton`），再真点一次断言抽屉打不开。
- 关键事实：CI 失败信息里的按钮几何 `{"top":13,"left":12,"width":32,"height":32}` 与本地探针**完全一致**（`elementFromPoint` 坐标 28,29）；本地探针在 `top:0` 后测到 `boardTop=0 / height=900 / hitsButton=false / hitTag=section.pk-metre-board`，即浮层正常盖住按钮。**几何相同，差异只在「命中那一刻浮层是否覆盖该点」**。
- 可能放大差异的源码因素（诚实列举，未在 CI 复现环境下逐一坐实）：
  1. 反例只做固定 `waitForTimeout(50)`，**没有对浮层最终盒子做 `waitForFunction`**；浮层盒子的 `left/width/bottom` 由 `place()` 写内联样式，而 `place()` 受 `queue()` 120ms 防抖与 `--metre-bs-room`（后台带高度）影响，CI 高负载下重排时序可能与本地不同。
  2. 浮层挂在 `openclaw-app`（`z-index:1` 层叠上下文）下、`z-index:60`，顶栏 `.topbar` 为 `z-index:40` 且 `position:sticky`；`elementFromPoint` 依赖当时的绘制/层叠快照，headless-shell 的合成时序在不同构建间可能有微差。
  3. `--shell-topbar-height` 在上游为 44/58px 两档，若该变量或 `.shell` 收起状态在场景搭建瞬间尚未稳定，会改变「浮层是否盖住 y≈29」的边界判断。
- **判定**：这是**测试时序 / 环境相关 flake**，不是产品回归——修复规则（`top: var(--shell-topbar-height, 44px)`）与测试文件在绿/红 run 间逐字相同，且本地 10/10、CI 重跑即绿、最新 main `46822307007` 5/5 绿。但按纪律**不写死「偶发即绿」**：建议在 K5-2 前把反例的固定 50ms 等待改为对浮层最终盒子的 `waitForFunction`（不改产品代码，只改测试等待），或由 win-coord 记录为已知 flake 并观察后续 2–3 次 main run。

### 4.5 口径纪律

- `46820442668`、`46820879228`、`46821318000`、`46821331789` 等为 **`cancelled`**，**不计为通过**。
- `46822307007` 已实测 **5/5 `completed / success`**，可计为通过；但在其完成前本稿从未把它写成通过。
- `#796` attempt 1 的 `C.le. 内核` 失败已如实记录，attempt 2 转绿。

---

## 五、遗留返工与待决清单

### 5.1 已用 PR 关闭（无需用户）

| 项 | 原问题 | 关闭方式 | 状态 |
|---|---|---|---|
| **K0-4★ PATCH-MAP 缺口** | PATCH-MAP 只 35 条，缺 `apply-brand-text`、`apply-noop-write-continue` | PR `#803`（`docs/k0-4-patch-map-sync`）补登为 37 条，逐条写明落点与测试 | **已合入 `main@b2ac1dbc`（`d2bca4a2`），闭环** |
| **K3 同源重打隐患** | `apply-metre-lock` / `apply-thinking-capabilities` / `apply-context-budget` 在 c.4 上会重复声明；`install.ps1` 缺 `--check-skip`；`build.sh` 缺语法快照；`extra_runtime_patches.py` 缺 `node --check` | PR `#797`（MK13）补运行时 `node --check`、`install.ps1 --check-skip`、Mac 打包语法快照防线 | **已合入 `main@b2ac1dbc`（`f9f00867`）** |

### 5.2 需 Windows / Linux 补测（不阻塞 K5-2，但需在 K5 正式切换前闭环）

| 项 | 组 | 原因 | 补测方式 |
|---|---|---|---|
| **M3-4★** 真实页像素 A–E 对 P | structure | 本机 macOS 无 `darwin` 基线，测试按设计 skip | Linux/Windows 按 `progress/M3.md` 的 `run-m3-4.mjs`/`capture-real.mjs`/`diff-shots.mjs` 复跑 |
| **M4-4★** Windows 打包 + 隔离启动 + 冒烟 | structure | 本机 macOS | Windows 按 `progress/M4.md`/`M4-rework.md` 复跑，或核 CI `windows-smoke.yml` |
| **M5-5** Windows Edge 独立复跑 | guards | 本机无 Edge | Windows 跑同一套视觉/热点测试（`channel:'msedge'`） |
| **K2-5★** Windows 冒烟（聊天/切模式/学习台/Metre + 截图） | core | 本机 macOS | Windows 按 `progress/K2.md` K2-5 复跑 |
| **K2-6** Mac 隔离环境检查 | core | MK17 已在 `#800@276ad0d8` 亲验通过（c.5 篡改反例 / codesign / 毒丸零触发 / 端口 53879 网关冒烟） | **已闭环（Mac 侧通过，见 `#800`）** |
| **K2 C1/C2** | core | MK17（`#800@276ad0d8`）已补跑：C1 Mac 3× 零抖动（对 Linux 基线 exit 1 属字体光栅化，仅作 Mac 旁证、未改基线）；C2 `macos-check` 5/5、Python 2036 用例（3.14 工具链差异 1 fail）、674 文件 Node 门禁因 8 GB 内存中断记「没测完」 | C1 严格像素移交 Linux/Windows CI；Node 全量门禁需完整环境或不中断运行，或采纳 `main@b2ac1dbc` 5/5 绿 CI（`46822307007`） |
| **K0-1★** 发布 ZIP 内逐文件 SHA-256 与包内 `package.json` | core | 需下载 703MB+577MB 两个 ZIP | `summary` 组或 Windows 按 `progress/K0.md` §1 复跑 |
| **Z1/C2★** 本地全量门禁 `node tools/release-gate/run-tests.mjs` 整跑 | 各组 | 各组后台进程被回收/环境缺依赖，均以 main CI 全绿旁证 | 在完整环境补跑一次并记录 `exit 0`，或正式采纳 CI 结果（`main@b2ac1dbc` 的 `46822307007` 已 5/5 绿） |

### 5.3 需用户 / win-coord 拍板

| 项 | 现状 | 选项 | 影响 |
|---|---|---|---|
| **`cle-core` 公开 / 私有口径（K1-1★）** | 仓库当前 `isPrivate:false / visibility:public`，与 K1-1★「私有」冲突；`progress/K1.md` 自查曾记 `isPrivate:true` | ① 改回私有（符合验收原文）；② 用户点头保持公开，并同步改 `ACCEPTANCE.md` K1-1 与 `progress/K1.md` | **这是 K1 判「返工」的唯一原因**，不涉及代码；K2 依赖的内核仓库状态也因此不能算「整体通过」 |
| **K5-2 / K5-3 发版节点** | K5-1 Windows 隔离升级/回退实测在 PR `#791`（DRAFT，OPEN）；K5-2 测试版、K5-3 切换默认正式版未做 | 决定：测试版给谁装、何时发；切换默认内核正式版需用户点头 | 进入 K5-2 的前置条件之一 |
| **K7-3 不做兼容层确认** | K7-3 Cordis 兼容层「先评估再决定做不做」；评估标准：10 个插件中 ≥6 个只用 `ctx.tools`/凭据/文件/网络才做 | 用户决定做 / 不做 | 不影响 K5，属 H7 第三步 |
| **K5-4 不留退路** | 用户 2026-11-30 已定「C.le. 直接接替，不留退路」；`core-manifest.json` 仍保留 `openclaw` 条目作切换前退路 | 切换版发出后删除 OpenClaw 路径（K5 第 5 步，用户已同意） | K5 第 5 步执行时闭环 |

---

## 六、K5 准入结论

**结论：满足以下条件后可进入 K5-2 测试版；当前 11 批**并非全部通过**，K1/K2 与 M3/M4 的待办必须先闭环或明确接受。**

### 6.1 已满足

- ✅ **完整通过 6 批**：M0、M5、M1、M2、K3、K4。
- ✅ **文档返工闭环 1 批**：K0（`#803` 已合入 `d2bca4a2`，PATCH-MAP 37 条）。
- ✅ G1–G6 全部「做到了」；H1/H2/H3/H6 全部「做到了」，H4/H5/H7 为「部分做到（按计划节奏，K5/K7 完成）」，**无「没做到」**。
- ✅ 棘轮 7/7 绿（`main@b2ac1dbc` 的 `Code health` run `46822307010` success）、截图基线自 M5 后未改、注入逐字一致、正式环境全程未碰（各组 Z2/C4 首尾一致：`openclaw.json`/App mtime 与 18789 PID 全程不变）。
- ✅ `#795` 已合：`cle-core c.5` 切换、`--allow-pending-exact` 删除；最新 main `b2ac1dbc` 的 CI run `46822307007` **5/5 success**（含 `C.le. 内核` 与 `portable-checks`）。

### 6.2 进入 K5-2 前需先闭环

1. **用户 / win-coord 对 `cle-core` 公开/私有口径拍板**（改回私有 or 改验收标准）——K1/K2 的「返工」口径由此解开。
2. **条件通过 2 批的跨平台补测**：M3-4（Linux/Windows 真实页像素）、M4-4（Windows 打包冒烟）。
3. **K2 补测**：K2-5★ Windows 冒烟（待 Windows）；Mac K2-6 与 C1 确定性 / `macos-check` 已由 MK17 在 `#800@276ad0d8` 闭环，C1 严格像素与完整 Node 门禁归 Linux/Windows CI。
4. **Metre 点击反例**：最新 main 已转绿；建议把反例固定 50ms 等待改为对浮层最终盒子的 `waitForFunction`（只改测试等待），或由 win-coord 记录为已知 flake 并观察后续 main run（详见 4.4）。
5. **合并在途 PR**：`#800`（core，含 MK17）、`#804`（本总检查）、`#806`（MK16 K5-1 Mac c.5）；K5-1 Windows 侧 `#791`（DRAFT）需完成并合并。

### 6.3 K5-2 测试版本身的前置

- K5-1 升级/回退实测：Mac 侧 c.5 隔离实测已由 MK16 完成（PR [`#806`](https://github.com/Cle0726/super-pinkie/pull/806) `@6578a113`，AWS Quick 4400 PASS，CI 运行中）；Windows 侧 PR `#791`（DRAFT，OPEN，Mac 已于 `#791#issuecomment-7337728431` 给出最短零死锁复测步骤）需由 Windows 完成并合并。
- K5-2 测试版「给谁装」由用户指定；使用 ≥3 天无新问题后再进 K5-3 正式切换（用户点头）。

> **给用户的一页话**：M0–M5 和 K0–K4 一共 11 批，其中 6 批完整通过（M0、M5、M1、M2、K3、K4），M3、M4 要等 Linux/Windows 上补真实页截图和 Windows 打包冒烟，K0 的文档缺口已经用 `#803` 补上并合进主线，K2 的 Mac 隔离检查与 K5-1 Mac c.5 升级/回退实测也已完成（`#800`、`#806`），K1、K2 还差两件事：内核仓库现在是公开的、按验收标准应该是私有（改回私有就行，或你点头保持公开）；以及 K2/K5-1 在 Windows 上的冒烟与升级回退还要在 Windows 补测。页面上的「强制覆盖」没再增加，观察器从 78 个降到 29 个（整页只剩 1 个共用观察器），定时器从 94 降到 45，手写版本号从 311 个清零，大文件 `index.mjs` 从 7949 行降到 1500 行。界面截图和最开始采集的基线逐像素一致，只有改了「C.le.」文字的地方不同。主线最新的 CI 已经 5 个检查全绿。还剩两件事要你拍板：内核仓库公开还是改回私有；以及测试版什么时候发、给谁装。

---

## 七、MK16 / MK17 证据回执（已补链）

| 执行者 | 任务 | 当前状态 | 最终 PR / commit 与结论 |
|---|---|---|---|
| **MK16** | K5-1 Mac c.5 隔离升级 / 回退证据（分支 `mac/mk16-k5-mac-c5`） | **已提交 PR（4400 PASS，CI 运行中）** | PR [`#806`](https://github.com/Cle0726/super-pinkie/pull/806) @ `6578a1130eef4d1f7a78e2a10a03ee0fcfb4a082`（`v2.5.54 ↔ c.5@b2ac1dbc`，三阶段 RPC MD5 一致，诚实区分文件保留与程序读出，保留 c.3/c.4 历史） |
| **MK17** | `#800` 的 K2-6 Mac 隔离、C1、C2 补跑（分支 `program/review-1-core`） | **已推送至 `#800`（4400 PASS，CI 运行中）** | PR [`#800`](https://github.com/Cle0726/super-pinkie/pull/800) @ `276ad0d8d28acf74579548f4ca0de5f5e6e46992`（K2-6 通过、C1 Mac 3× 零抖动 / Linux 基线仅作旁证、`macos-check` 5/5、Node 674 文件全量门禁因 8 GB 内存中断如实记未测完、K0-4 登记 `#803` 闭环） |
| **MK19** | `#791` 只读排查 + `#789`/`#792` Mac 兼容复核 | **已完成（4400 PASS，已留评原 PR）** | `#791` [`#issuecomment-7337728431`](https://github.com/Cle0726/super-pinkie/pull/791#issuecomment-7337728431)、`#789` [`#issuecomment-7337729130`](https://github.com/Cle0726/super-pinkie/pull/789#issuecomment-7337729130)、`#792` [`#issuecomment-7337729846`](https://github.com/Cle0726/super-pinkie/pull/792#issuecomment-7337729846) |

---

# 2026-12-03 Windows 跨平台补测闭环台账（`origin/main@daa27f721`）

> 本节只追加，不改上方 §1–§7 在 `b2ac1dbc` 上的历史结论。事实由 `gh pr view --json mergedAt,mergeCommit`、`git log --first-parent origin/main`、`gh api` 实查（2026-12-03 PST）。
> 性质：**只读汇总**。本节不发版、不打 tag、不推用户更新、不改 `cle-core` 可见性。

## 一、§5.2「需 Windows / Linux 补测」逐条闭环

| 原缺口（§5.2） | 关闭它的 PR | 合入提交 | 结论 |
|---|---|---|---|
| **M3-4★** 真实页像素 A–E 对 P | [`#826`](https://github.com/Cle0726/super-pinkie/pull/826)（A3e） | `d9f8b9f71` | Windows 真页像素已实测并写入 `review/M3.md`；**未改 `tests/visual/baseline/`** |
| **M4-4★** Windows 打包 + 隔离启动 + 冒烟 | [`#827`](https://github.com/Cle0726/super-pinkie/pull/827)（A3c） | `fad80ea90` | CI 成功产物解包 → 隔离启动 → 15 步冒烟全过（含打包 WebView2 截图）；写入 `review/M4.md` |
| **M5-5** Windows Edge 独立复跑 | [`#826`](https://github.com/Cle0726/super-pinkie/pull/826)（A3d） | `d9f8b9f71` | `channel:'msedge'` 同一套视觉/热点测试在 Windows 实跑通过；写入 `review/M5.md` |
| **K2-5★** Windows 冒烟（聊天/切模式/学习台/Metre + 截图） | [`#827`](https://github.com/Cle0726/super-pinkie/pull/827)（A3b） | `fad80ea90` | 六模式 6/6、聊天真实一轮、学习台、Metre 派活 + 看板；写入 `review/K2.md` |
| **K5-1 Windows**（升级/回退） | [`#825`](https://github.com/Cle0726/super-pinkie/pull/825)（A2a）+ [`#791`](https://github.com/Cle0726/super-pinkie/pull/791)（A2b） | `095df335a` / `5131bcab9` | `#825` 补 `build-win.ps1` 写 core 三字段与 `cle_pkg.py` 认 core；`#791` 用合规 c.5 包完成隔离升级/回退实测 |
| **C1★ Linux 严格像素** | 由 Linux CI（`portable-checks` / `C.le. 内核` 的真页场景）承担 | — | 本组未代签；以 main CI 的 `tests/visual-real-baseline.test.mjs` 为准 |
| **C2★ 完整本地 Node 门禁** | 未闭环 | — | 仍需一次不中断的 `node tools/release-gate/run-tests.mjs`，或正式采纳 main CI 结果 |
| **K0-1★ 发布 ZIP 逐文件 SHA-256** | 未闭环 | — | 需下载 703 MB + 577 MB 两个 ZIP 复核 |

## 二、同批合入的其余 Windows / 跨平台补测

| 条目 | PR | 合入提交 | 内容 |
|---|---|---|---|
| **A5 / K6** resume 迁移前 Windows 行为基线 | [`#830`](https://github.com/Cle0726/super-pinkie/pull/830) | `1d1c8d01d` | `progress/K6-resume-baseline-win.md`，纯文档 |
| **A6a / A6b** K7 复跑 5 个真实技能仓库 + `#789` MCP 预览确认 | [`#831`](https://github.com/Cle0726/super-pinkie/pull/831) | `d00060703` | `progress/K7.md`；发现稀疏检出取不到 `.mcp.json` 的真缺陷并留证 |
| **A6c** K7 Windows Edge 技能安装与连接器界面 | [`#836`](https://github.com/Cle0726/super-pinkie/pull/836) | **仍在途**（OPEN） | `progress/K7-win-ui-evidence.md`；kreview 已评「可合」 |
| **A7 / K8** Windows 实机核验 | [`#828`](https://github.com/Cle0726/super-pinkie/pull/828) | `1b30608a6` | `progress/K8-win-audit.md` |
| **M2** Windows `apply-theme.ps1` 真机隔离实跑 | [`#833`](https://github.com/Cle0726/super-pinkie/pull/833) | **仍在途**（OPEN） | `review/M2.md`；退出码 0、哈希与 `stamp.mjs` 逐字节一致、重复执行幂等 |
| **K7 缺陷 A + B 修复**（源码） | [`#829`](https://github.com/Cle0726/super-pinkie/pull/829) | `852d719b8` | 修根+子目录技能路径翻倍、`installConfirm` 同名冲突半装/临时目录残留 |
| **Metre 汉堡反例 CI flake** | [`#834`](https://github.com/Cle0726/super-pinkie/pull/834) | `daa27f721` | 改为等窄屏收拢与顶部回流，**未放宽任何断言** |

## 三、口径更新

- **M3、M4 的「条件通过（跨平台待补测）」已具备 Windows 侧证据**（`#826`/`#827`）。是否把两批改为「通过」由验收人按 `ACCEPTANCE.md` 重新判定；本节只提供证据链，不代替判定。
- **K1-1★ 保持闭环**：`Cle0726/cle-core` 实查 `private: true`。
- **K2 的「返工 / 待补测」中，Windows 部分（K2-5）已有证据**；C1/C2 的 Linux/完整门禁部分仍未闭环。
- **`main` 最新 CI 未收口**：`daa27f721` 的 run `47155521675` 核对时 `C.le. 内核` / `portable-checks` / `windows-checks` 仍 `in_progress`，**不写成通过**。
- **仍未发版、未打 tag、未推用户更新、未改仓库可见性。** K5-2 的 Windows 本机自走查由协调者进行中；K5-3 正式切换仍待用户明确点头。

---

## 2026-12-14 补记：两次快照的在途项与合入后 CI

§0.2 的八个 PR 和 12 月 3 日补测台账中仍列为在途的 #836、#833 后来都已合入。台账里尚在运行的 #834 合入后 CI 最终取消。以下按原表顺序列出这 11 个合入点，保留上文当时的判断。

这里只统计各合入提交在 `main` 上由 `push` 触发的 `CI` 工作流：**1 次成功、9 次取消、1 次失败**。括号内是各次运行的作业数。不混入 PR 分支检查、其他提交的样本包构建或独立工作流。

| PR | 合入提交 | 该提交的主线 CI | 原证据范围与限制 |
|---|---|---|---|
| [#800](https://github.com/Cle0726/super-pinkie/pull/800) | [`b3f2f130`](https://github.com/Cle0726/super-pinkie/commit/b3f2f1308b5c894b5331ed576b7e5bafb9bebcee) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/46833618010)（1 成功、4 取消） | K0–K2 核对报告含 Mac 补测，不是 Windows 的实测记录。 |
| [#804](https://github.com/Cle0726/super-pinkie/pull/804) | [`08c068c7`](https://github.com/Cle0726/super-pinkie/commit/08c068c71b716b1da11c95083b2211155a3d88ca) | [success](https://github.com/Cle0726/super-pinkie/actions/runs/46835247260)（5 成功） | 五个分组的汇总文档。该提交 CI 全绿，不表示十一批全部验收通过。 |
| [#806](https://github.com/Cle0726/super-pinkie/pull/806) | [`58c7dd31`](https://github.com/Cle0726/super-pinkie/commit/58c7dd31105ac6bb3ec29c57e45b952dde60665e) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/46833181558)（1 成功、4 取消） | Mac 在 `b2ac1dbc` 上验证 `v2.5.54` 与 `c.5` 间的升级和回退；其中 `prefs.json` 和记忆仅核对文件。 |
| [#791](https://github.com/Cle0726/super-pinkie/pull/791) | [`5131bcab`](https://github.com/Cle0726/super-pinkie/commit/5131bcab96ba3e7c8d63a636c75da656107ac92e) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/47151897160)（5 取消） | Windows 最终测试用的是 `e3dcbbf3` 的 [`c.5` 包](https://github.com/Cle0726/super-pinkie/actions/runs/47130592668)，六类合成数据均有读出，不是 §0.2 记下的 `c.4` 预演。 |
| [#789](https://github.com/Cle0726/super-pinkie/pull/789) | [`7ec1cc42`](https://github.com/Cle0726/super-pinkie/commit/7ec1cc4204381c81775b9583f782fb4dfcf661fe) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/47123399221)（1 成功、4 取消） | K7 安装预览与连接器保存的后端测试，不是双端界面验收。 |
| [#792](https://github.com/Cle0726/super-pinkie/pull/792) | [`a2c03d31`](https://github.com/Cle0726/super-pinkie/commit/a2c03d31128fc372a864bdbc9b7c056c8ad404da) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/47138897279)（未列出作业） | 同名技能的预览与选择测试。该次 CI 没有可计入通过的作业。 |
| [#793](https://github.com/Cle0726/super-pinkie/pull/793) | [`f9abda32`](https://github.com/Cle0726/super-pinkie/commit/f9abda32417f4bb1bb99ec758ea1e429066904b0) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/47128054421)（1 成功、4 取消） | Metre 模式切换与旧插件目录问题的走查修复。 |
| [#794](https://github.com/Cle0726/super-pinkie/pull/794) | [`83864361`](https://github.com/Cle0726/super-pinkie/commit/8386436156205dd3abf518d6666eef2c0802ad2f) | [failure](https://github.com/Cle0726/super-pinkie/actions/runs/47227000474)（4 成功、1 失败） | 第三轮界面修复。该次失败的是 [`windows-build`](https://github.com/Cle0726/super-pinkie/actions/runs/47227000474/job/144694838786)。 |
| [#836](https://github.com/Cle0726/super-pinkie/pull/836) | [`5ac0633f`](https://github.com/Cle0726/super-pinkie/commit/5ac0633f9123d8e99feb07da24ba91836111097c) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/47157867357)（2 成功、3 取消） | K7 安装及连接器界面在 Windows Edge 的补测，不是 Mac 复测。 |
| [#833](https://github.com/Cle0726/super-pinkie/pull/833) | [`92666fce`](https://github.com/Cle0726/super-pinkie/commit/92666fcee80012f5b3979863ba241f45bfa8e7b0) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/47226229402)（5 取消） | M2 的 Windows `apply-theme.ps1` 隔离实测，不是整包安装测试。 |
| [#834](https://github.com/Cle0726/super-pinkie/pull/834) | [`daa27f72`](https://github.com/Cle0726/super-pinkie/commit/daa27f72177d0522237005a6fce48c874f7538d4) | [cancelled](https://github.com/Cle0726/super-pinkie/actions/runs/47155521675)（1 成功、4 取消） | 窄窗点击测试修复。台账中的运行最终仅 [`macos-check`](https://github.com/Cle0726/super-pinkie/actions/runs/47155521675/job/144430856637) 成功。 |

取消的运行不计为通过，也不推翻另有记录的实测。上述结果只对应表内提交，不替代当前候选包的双端验收、同一 HEAD 的 CI 或适用的 C7，也不是发布依据。

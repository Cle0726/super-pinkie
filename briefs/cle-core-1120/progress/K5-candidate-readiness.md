# K5 候选版发版前准备总表（A8 · `mk23-a8-candidate`，`#805` A8 · 任一）

> **2026-12-13 更新：** [§10 候选身份与证据边界](#10-候选身份与证据边界) 区分已发布的 2.5.54、主线检查和 2.5.55 草稿候选。§1–9 的“当前”只指各节记录时的提交。

> 性质：**只读汇总 + 发版前准备清单**。本文件**不发版、不打 tag、不分发任何包、不推用户更新、不改 `cle-core`**。
> 唯一新增仓库文件即本文件；未碰任何源码 / 补丁 / `core-manifest.json` / 测试基线。
> 事实来源：`git`（本工作区，`origin/main` 已 fetch）、`gh api`（PR / CI run / release）、仓内已有证据文档（`briefs/cle-core-1120/**`、`briefs/program-1120/UNIFIED-REVIEW-1.md`）与本机 `reports/` 摘要。**未起浏览器、未跑重测试、未打包。**
> 整理时间：2026-12-02（PST）。用户最新决定：2026-12-01 23:57–23:59 PST（见 §1、§7）。

---

## 1. 当前候选提交与版本锚点

### 1.1 `super-pinkie` 最新 `origin/main`

- **完整 SHA：`08c068c71b716b1da11c95083b2211155a3d88ca`**（`git rev-parse origin/main`，2026-12-02 核对）。
- 本工作区分支 `mac/a8-candidate-readiness`，HEAD 与 `origin/main` 同 SHA；整理前 `git status --short` 为空。

**最近合入的 PR 链（`git log --first-parent origin/main` 实测顺序，自旧到新）：**

| 顺序 | PR | 合入提交（完整前缀） | 标题要点 | 状态 |
|---|---|---|---|---|
| 1 | [`#795`](https://github.com/Cle0726/super-pinkie/pull/795) | `94c100b4f16217701f87ceb8bd146c20104612a8` | 切 `cle-core` 到 `c.5`，移除 `ci.yml` 临时 `--allow-pending-exact`（MK11） | MERGED |
| 2 | [`#797`](https://github.com/Cle0726/super-pinkie/pull/797) | `f9f00867c9a36b738b004a32ffe2224c041f695a` | 运行时补丁 `node --check`、`install.ps1 --check-skip`、Mac 打包语法快照防线（MK13） | MERGED |
| 3 | [`#798`](https://github.com/Cle0726/super-pinkie/pull/798) | `6baa8886021a598c974d041250cacf8a4b4b58b6` | K5-5 清理旧路精确清册 + K6 界面迁入源码首期蓝图（MK15） | MERGED |
| 4 | [`#801`](https://github.com/Cle0726/super-pinkie/pull/801) | `dd7996934fa4f8ccaef9f176c35b2c1eefc0945a` | 统一验收 structure 组（M3/M4） | MERGED |
| 5 | [`#802`](https://github.com/Cle0726/super-pinkie/pull/802) | `67c71bef1541cd7cf9866b963eb5432bba6063a8` | 统一验收 cleanup 组（M1/M2） | MERGED |
| 6 | [`#796`](https://github.com/Cle0726/super-pinkie/pull/796) | `c5393c244401f5507aedcae0deb6c0b7e32beb62` | 统一验收 guards 组（M0/M5） | MERGED |
| 7 | [`#803`](https://github.com/Cle0726/super-pinkie/pull/803) | `d2bca4a22177e0c1d4e041e3bc01afc1300f9139` | PATCH-MAP 补登 2 条为 37 条（K0-4★ 闭环） | MERGED |
| 8 | [`#799`](https://github.com/Cle0726/super-pinkie/pull/799) | `b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2` | 统一验收 patches 组（K3/K4） | MERGED |
| 9 | [`#806`](https://github.com/Cle0726/super-pinkie/pull/806) | `58c7dd31105ac6bb3ec29c57e45b952dde60665e` | MK16：K5-1 **Mac** c.5 隔离升级/回退证据（分支提交 `6578a113`） | MERGED |
| 10 | [`#800`](https://github.com/Cle0726/super-pinkie/pull/800) | `b3f2f1308b5c894b5331ed576b7e5bafb9bebcee` | 统一验收 core 组（K0/K1/K2，含 MK17 `276ad0d8`） | MERGED |
| 11 | [`#804`](https://github.com/Cle0726/super-pinkie/pull/804) | `08c068c71b716b1da11c95083b2211155a3d88ca` | 第一次统一验收总检查（summary 组，11 批） | MERGED |

**在途 / 未合入（截至整理时，`gh pr view` 实测）：**

| PR / 分支 | 状态 | head 提交 | 内容 |
|---|---|---|---|
| [`#791`](https://github.com/Cle0726/super-pinkie/pull/791) | **OPEN / DRAFT** | `2e7b7d51bc725fa95daf06436e5b8ccf8739554a` | K5-1 Windows 隔离升级/回退实测（v2.5.54 ↔ C.le. c.4 预演）+ `build-win.ps1` 写 core 字段 + `cle_pkg.py` 认 `core=cle` |
| [`#789`](https://github.com/Cle0726/super-pinkie/pull/789) | OPEN | `2f37b798a…` | K7-2f 技能安装预览带出 MCP 并复用连接器保存（`rich-runtime.mjs`） |
| [`#792`](https://github.com/Cle0726/super-pinkie/pull/792) | OPEN | `af6efbae0…` | K7-1g 同名技能 `duplicateOf` / 同批重名报错（`rich-runtime.mjs`） |
| [`#793`](https://github.com/Cle0726/super-pinkie/pull/793) | OPEN | `404745c27…` | 走查修复：Metre 切唠嗑模式、陈旧插件目录 EPERM（UI 注入 + `setup.py`） |
| [`#794`](https://github.com/Cle0726/super-pinkie/pull/794) | **OPEN / DRAFT** | `1e472502a…` | 走查修复第三轮：模型名版本号、用量页内部名、技能页代理下拉（6 个 UI 注入文件） |
| [`#807`](https://github.com/Cle0726/super-pinkie/pull/807) | OPEN | `32054ebc2…` | MK20：K6 `resume` 迁移前 Mac 行为对照基线（纯文档，AWS Quick 4400 PASS） |
| [`#808`](https://github.com/Cle0726/super-pinkie/pull/808) | OPEN | `b92157cb3…` | MK21：K7 Mac 5 技能 + 3 MCP + WebKit 实测（纯文档，AWS Quick 4400 PASS） |
| [`#809`](https://github.com/Cle0726/super-pinkie/pull/809)（MK22 / A7） | OPEN（CI 中） | `7ea82286`（`mac/mk22-k8-mac-audit`） | K8 对账 + 4/4 Mac 隔离端到端；AWS Quick 4400 `macwatch-mk22` PASS，CI 运行中 |

> 旧稿中 `#800/#804/#806` 曾记为 OPEN，均已合入；`#796/#797/#799/#801/#802/#803` 亦全部合入。以上以本次 `gh` 实查为准。

### 1.2 `Cle0726/cle-core` 最新 release

- tag：**`cle-core-v2026.7.1-2-c.5`**（`gh api repos/Cle0726/cle-core/releases/tags/...`）。
- tag commit：**`5d2115a0950a1b2ec1487a726de548bca86c8a33`**；发布时间 `2026-12-02T01:07:48Z`。
- 发布 run：**[`46780360971`](https://github.com/Cle0726/cle-core/actions/runs/46780360971)**（`C.le. Core CI & Release`）`completed / success`，`head_sha=5d2115a0…`。
- tgz：`cle-core-v2026.7.1-2-c.5.tgz`，sha256 **`5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`**（与 `core-manifest.json` 逐字一致）。
- 仓库可见性：**已转回私有**（用户 2026-12-01 23:57–23:59 PST 拍板并执行；`isPrivate: true` / `visibility: PRIVATE`，见 §6 K1-1）。`ci.yml` 两处均走 `CLE_CORE_TOKEN`，c.5 资产实测可读（用户回执 `#96#issuecomment-7338840698`、`#805#issuecomment-7338841469`）。

### 1.3 `core-manifest.json`（`origin/main@08c068c7` 实读）

| 字段 | 值 | 核对 |
|---|---|---|
| `default` | `cle` | ✅ |
| `cle.version` | `2026.7.1-2-c.5` | ✅ |
| `cle.sha256` | `5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79` | ✅ 与 release tgz 一致 |
| `openclaw.version` | `2026.7.1-2` | ✅（技术名/基准版本未改，C5★） |
| `node` | `24.20.0` | ✅ |

> **口径红线：`main` 的 `default=cle` ≠ 已向用户推送。** 这只表示「从 `main` 打包时默认取 C.le. 内核」；当前没有任何正式版 / tag / 用户更新指向 c.5。`openclaw` 条目仍保留作切换前退路（K5-4 决策：正式切换后由 K5-5 一次性删除）。

---

## 2. 双端构建身份与校验值对照（Mac vs Windows）

### 2.1 Mac 侧（证据充分）

来源：`#806`（`K5-mac.md`、`K5-mac-evidence-summary.md`）与本机隔离构建（`b2ac1dbc`，2026-12-02）。

| 项 | 正式旧包 | 隔离新包（候选） |
|---|---|---|
| 来源 | GitHub Release **`v2.5.54`** zip | `super-pinkie origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`（含 `#795` c.5、`#797` MK13）用 `PINKIE_CORE=cle` + `cle-core-v2026.7.1-2-c.5` 构建 |
| 归档 sha256 | **`b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685`** | 隔离产物（本机 `new-dist`，未归档发布） |
| `build-info.json` | `guard=true`、`channel=release`、`version=2.5.54`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`，**无 core 字段** | `guard=false`、`channel=dev`、`version=2.5.54`、`commit=b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`；**`core=cle`、`coreVersion=2026.7.1-2-c.5`、`coreSha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`** |
| `codesign --verify --deep --strict` | ✅ 通过 | ✅ 通过 |
| 运行时清单 | — | `arm64` / node `24.20.0` / npm `11.19.0` / openclaw `2026.7.1-2` / cuaDriver `0.22.0` / python `3.13.12` / `external-user-state` |
| 补丁快照 | — | `pinkie-patches.json` `pinkieMain=258ca088`，已搬 **34** 个（升级后 App 内实测同为 34） |
| 放行规则 | 老包看 `channel=cle` | `install-cle.sh --yes`、`restore.sh --yes` 均未设 `CLE_EXPECT_CHANNEL`，各一次通过 |

> 注意：包内 `runtime/openclaw/cle-vendor/openclaw-ai.tgz` 是重打包运行时（实测 `a63cbdfb…f0a2`），**不等于**源 tgz；`coreSha256` 指「构建输入的源 cle-core 包」。

### 2.2 Windows 侧（**如实对照：身份缺口仍在**）

| 项 | 现状（`origin/main@08c068c7`） | 说明 |
|---|---|---|
| `build-win.ps1:393` | `$buildInfo = [ordered]@{ guard; channel; version; commit }` —— **缺 `core/coreVersion/coreSha256`** | 修复在 `#791`（`+ core = $coreInfo.core; coreVersion = ...; coreSha256 = ...`），**未合入** |
| `build-win.ps1:366` | `$guardChannel = if (PINKIE_RELEASE_BUILD=1) 'release' elseif ($coreInfo.core -eq 'cle') 'cle' else 'dev'` | 所以 c.5 包 `channel` 恰为 `cle`；**这是现行 `cle_pkg.py` 仍能放行的唯一原因，不是 core 校验** |
| `tools/cle-pkg-win/cle_pkg.py` | `grep -c core` = **0**；`verify_channel` 只认 `channel == 'cle'` | `#791` 改为「有 `core` 字段就核 `core=cle`，否则核 `channel=cle`」，未合入 |
| 最近绿色 `main` CI | run **[`46822307007`](https://github.com/Cle0726/super-pinkie/actions/runs/46822307007)**（`b2ac1dbc`）**5/5 success**：`macos-check` / `C.le. 内核` / `windows-checks` / `portable-checks` / `windows-build`；artifact **`super-pinkie-windows`**（596,576,119 B，06:33Z 生成） | 该包由 c.5 清单构建，但按 `build-win.ps1:393` 现状 **build-info 仍无 core 字段**；本表**未下载该 artifact 复核**，不代签 |
| `#791` 的 c.4 预演 | 新包来自 main CI `46768598713` 的 `windows-build`（该 job 成功、**整条 CI 随后被新 main 运行取消**）；`build-info` `channel=cle`、`commit=258ca088`、**无 core**；包内 `runtime/runtime-manifest.json` 可读 `core=cle`、`coreVersion=2026.7.1-2-c.4` | `backup/install/restore` 均 exit 0；17 文件快照、网关读出三阶段一致；但**作者本人明确写「不能据此宣称 K5-1 通过」** |
| 旧包 | `v2.5.54` Windows portable zip sha256 `89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`（与 release 的 `.sha256` 一致） | — |

> **绝不代签 Windows 验收。** Windows 侧 K5-1 必须等 `#791` 合入后，用「一条完整成功 CI 打出的、build-info 带 core 三字段的 c.5 包」重跑；c.4 预演只能作方法学参考。

---

## 3. 已有实测与缺失测试矩阵

### 3.1 已通过并合入 / 已留证的条目

| 条目 | 证据（PR / run / 文档） | 结论 |
|---|---|---|
| 第一次统一验收 11 批总检查 | [`#804`](https://github.com/Cle0726/super-pinkie/pull/804) @ `08c068c7`；`briefs/program-1120/UNIFIED-REVIEW-1.md` | 6 批完整通过（M0/M5/M1/M2/K3/K4）、2 批条件通过（M3/M4）、1 批文档闭环（K0）、2 批返工/待补测（K1/K2）；**不写「11 批全过」** |
| M0/M5 guards 组 | [`#796`](https://github.com/Cle0726/super-pinkie/pull/796) @ `c5393c24` | 棘轮 4 反例 + L1–L7 11/11；24 张 Linux 基线 ×3 次 0 抖动 |
| M1/M2 cleanup 组 | [`#802`](https://github.com/Cle0726/super-pinkie/pull/802) @ `67c71bef` | `manualVersions.total=0`；`?v=@hash` 291 处 0 手写 |
| M3/M4 structure 组 | [`#801`](https://github.com/Cle0726/super-pinkie/pull/801) @ `dd799693` | `regions.json` 13 区域；单观察器；`index.mjs`=1500、`windows_desktop.py`=1255 |
| K0–K4 core/patches 组 | [`#800`](https://github.com/Cle0726/super-pinkie/pull/800) @ `b3f2f130`（含 MK17 `276ad0d8`）；[`#799`](https://github.com/Cle0726/super-pinkie/pull/799) @ `b2ac1dbc` | K3 清单「已搬 34 · 待同步 0 · 不进内核 2」；K4 显示名 8/8 |
| K0-4★ PATCH-MAP 缺口 | [`#803`](https://github.com/Cle0726/super-pinkie/pull/803) @ `d2bca4a2` | 35 → **37 条**，闭环 |
| MK11 内核切 c.5 | [`#795`](https://github.com/Cle0726/super-pinkie/pull/795) @ `94c100b4` | 默认 `cle`；`--allow-pending-exact` 已删；C.le. job 绿 |
| MK12 Mac 走查（c.5 包） | `reports/mk12-mac-code-audit.md`；本机 `mk12-walk/shots-c5-final/walkthrough-result.json` | UI 0 处 `Â·`；`openclaw.json` 已修盘；Metre 用量页 / 技能页 / GitHub 预览 / Codex 派发 4 项 pass；**`agents/*/models.json` 修盘断言 fail（见 §6）**；`pageErrors=[]` |
| MK13 语法/跳过防线 | [`#797`](https://github.com/Cle0726/super-pinkie/pull/797) @ `f9f00867` | 34 skip / 2 apply；`node --check` + 语法快照 |
| MK15 K5-5/K6 蓝图 | [`#798`](https://github.com/Cle0726/super-pinkie/pull/798) @ `6baa8886` | 纯文档，未执行 |
| MK16 K5-1 **Mac** c.5 | [`#806`](https://github.com/Cle0726/super-pinkie/pull/806) @ `58c7dd31`（分支 `6578a113`）；`K5-mac.md` / `K5-mac-evidence-summary.md` | 三阶段 6 类数据：网关 8 项读出 md5 全同 `fa524f96…`；`openclaw.json` 仅新增 `/session/reset/mode="idle"`；`core=cle` 放行；C4 正式环境零变化 |
| MK17 K2/C1/C2 补测 | `#800` @ `276ad0d8`；`review/K2.md` | K2-2 c.5 篡改反例 exit 1、K2-6 c.5 隔离检查、C1 Mac 3× 零抖动（Linux 基线仅旁证）、`macos-check` 5/5、棘轮 7/7 |
| MK18 Metre flake 分析 | `#804`；`UNIFIED-REVIEW-1.md` §4 | 本地 10/10；CI 三 job 各红 1 次、重跑即绿；最新绿 run `46822307007` |
| MK20 K6 resume Mac 基线 | [`#807`](https://github.com/Cle0726/super-pinkie/pull/807) @ `32054ebc`（OPEN，AWS 4400 PASS） | resume 5 套测试 107/107、3/3、8/8、3/3、1+1 skip；隔离网关 63053 + WebKit A/B/C 全过 |
| MK21 K7 Mac 补证 | [`#808`](https://github.com/Cle0726/super-pinkie/pull/808) @ `b92157cb`（OPEN，AWS 4400 PASS） | 5 技能仓库 3 真过 / 1 真失败 / 1 部分；3 MCP 4 服务全链路；WebKit/Chromium 17/17；零裸 `OpenClaw`/`ClawHub` |
| MK22 K8 对账 | PR `#809` @ `7ea82286`（AWS Quick 4400 PASS，CI 中） | 隔离端到端 4/4 exit 0；K8-4 28 pass/1 skip；K8-3 2/2；棘轮 7/7；C4 零变化 |

### 3.2 仍缺失 / 待 Windows 或 Linux 补测（不得写成通过）

| 条目 | 组 | 缺什么 | 补测方式 |
|---|---|---|---|
| **M3-4★** 真实页像素 A–E 对 P | structure | 本机 macOS 无 `darwin` 基线（按设计 skip） | Linux/Windows 按 `progress/M3.md` 的 `run-m3-4.mjs` / `capture-real.mjs` / `diff-shots.mjs` 复跑 |
| **M4-4★** Windows 打包 + 隔离启动 + 冒烟 | structure | 本机 macOS | Windows 按 `progress/M4.md` / `M4-rework.md`，或核 `windows-smoke.yml` |
| **M5-5** Windows Edge 独立复跑 | guards | 本机无 Edge | Windows 用 `channel:'msedge'` 跑同一套视觉/热点测试 |
| **K2-5★** Windows 冒烟（聊天/切模式/学习台/Metre + 截图） | core | 本机 macOS；历史 Windows 记录属他人执行者，本轮未亲测 | Windows 按 `progress/K2.md` K2-5 复跑 |
| **K5-1 Windows** | core | `#791` 仍 DRAFT；现行包 build-info 无 core 字段 | `#791` 合入 → 完整成功 CI 打 c.5 包 → 用该包跑隔离升级/回退 |
| **C1★ Linux 严格像素** | core/visual | Mac 只作旁证（24/24 >0.1%，字体光栅化差异；未改基线） | Linux/Windows CI 的 `tests/visual-baseline.test.mjs` |
| **C2★ 完整本地 Node 门禁** | core | 两次被外部中断，无退出码；674 个测试文件 | 一次不中断运行 `node tools/release-gate/run-tests.mjs`，或正式采纳 CI（`46822307007` 5/5） |
| **K0-1★** 发布 ZIP 逐文件 SHA-256 | core | 需下载 703 MB + 577 MB 两个 ZIP | 按 `progress/K0.md` §1 复跑 |
| Z1 本地全量门禁整跑 | 各组 | 同上，均以 main CI 全绿旁证 | 同 C2 |

---

## 4. 候选版本变更时的证据适用性矩阵

### 4.1 若候选 SHA 只新增纯文档 PR（`#806` / `#807` / `#808` / `#809`）

`b2ac1dbc` 上的 Mac c.5 打包 / K5-1 / K2-6 / 走查证据**仍适用**：源码、补丁、`core-manifest.json` 零变化。

**实证（本次实跑）：**

```
$ git diff --stat b2ac1dbc..HEAD
 briefs/cle-core-1120/progress/K5-mac-evidence-summary.md |  64 +++++
 briefs/cle-core-1120/progress/K5-mac.md                  | 125 +++++++++-
 briefs/cle-core-1120/review/K0.md                        |  38 +++
 briefs/cle-core-1120/review/K1.md                        |  35 +++
 briefs/cle-core-1120/review/K2.md                        | 243 ++++++++++++++++++
 briefs/program-1120/UNIFIED-REVIEW-1.md                  | 274 +++++++++++++++++++++
 6 files changed, 778 insertions(+), 1 deletion(-)
```

6 个文件全部在 `briefs/`；`git diff --name-only` 无任何源码/补丁/清单/测试基线。→ **无需重打 Mac 包、无需重跑 K5-1 Mac**。

### 4.2 若后续合入源码 PR

| 后续 PR | 触及 | 需重跑 | 不需重跑 |
|---|---|---|---|
| `#791`（`build-win.ps1`、`cle_pkg.py`、两个 Windows 测试） | Windows 打包身份 + 安装器放行 | **Windows K5-1 必重跑**（新包 build-info 带 core 三字段）；Windows `cle_pkg_win_test` / `build_channel_test` | Mac 任何证据（文件与 Mac 工具零变化） |
| `#789` / `#792`（`services/mode-architecture/rich-runtime.mjs`） | 技能安装预览/确认 | MK21 的 nuwa / OpenViking 两项必须**对新头复核**；MCP 预览（`#789` 衔接）复跑；相关 Node 单测 | K5-1 Mac/Windows 数据迁移（数据路径不变）；K2 内核等价性 |
| `#793` / `#794`（`ui/injections/*`、`services/first-person-renderer/setup.py`） | 界面注入 | UI/技能走查（MK12 5 项、MK21 17/17）对新头复核；视觉基线 + 热点回归重跑（`tests/visual-baseline.test.mjs`、`tests/hotspot-ui-regression.test.mjs`）；如要试用包含这些修复，**需重新打包**（`git diff` 已不再是文档-only） | K5-1 数据保留结论（同一内核、同一数据路径）；K6 resume 基线（未触及 `laolao-resume.js`） |
| 内核 `cle-core` 升到 `c.6+` | `core-manifest.json` | **K2-2 / K2-4 / K2-6 / K5-1 双端全量重测**，全部以新 tgz sha256 为准；K3 补丁同步表需重核；Windows 包身份重取 | 纯 UI 证据（若 UI 未变） |

> 判定原则：**证据跟「源码 + 补丁 + 清单」三者的 SHA 走**。三者任一变化 → 打包身份作废，K5-1 双端按新包重跑；仅文档变化 → 原证据有效并附 `git diff` 证明。

---

## 5. 备份与回退操作步骤（Mac & Windows）

> 通用前提：**先退出碧琪 App / 停网关**；备份/安装/还原**不带 `--yes` 只列计划**（退出码 2），确认无误再加 `--yes`（成功 0 / 失败 1 / 安全检查不过 3 / 用法错 64）。所有路径可用环境变量改到隔离目录；**正式操作前先在隔离根演练一遍**。

### 5.1 Mac（`tools/cle-pkg-mac/`）

```bash
export PATH="/Users/Admin/pinkie-mac/py-shim:/Users/Admin/.nvm/versions/node/v24.20.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# 0) 退出 App；确认无网关进程（不要 pkill 正式网关，先正常退出 App）
# 1) 备份（写 <stamp>.partial，完成 manifest.txt 后改名；未完成的不会被当成备份）
bash tools/cle-pkg-mac/backup-current.sh          # 只列计划
bash tools/cle-pkg-mac/backup-current.sh --yes    # 备份 App + 5 个 LaunchAgents plist
cat "$HOME/Library/Application Support/SuperPinkie-cle-pkg/backups/<stamp>/manifest.txt"

# 2) 安装 C.le. 包（旧 App 原地改名 超級碧琪.app.cle-replaced-<stamp>，不删除）
CLE_PKG="/path/to/超級碧琪.app" bash tools/cle-pkg-mac/install-cle.sh
CLE_PKG="/path/to/超級碧琪.app" bash tools/cle-pkg-mac/install-cle.sh --yes

# 3) 升级后核验（三件套）
codesign --verify --deep --strict "/Applications/超級碧琪.app"
python3 -c 'import json;d=json.load(open("/Applications/超級碧琪.app/Contents/Resources/SuperPinkie/build-info.json"));print(d.get("core"),d.get("coreVersion"),d.get("coreSha256"))'
#   期望：cle 2026.7.1-2-c.5 5b628a16…f9b79（若打包输入仍是 c.5）
cat "$HOME/Library/Application Support/SuperPinkie-cle-pkg/backups/<stamp>/../installs.tsv" 2>/dev/null || true

# 4) 回退（不指定 --backup 就用最新完整备份；现装 App 挪进 <备份>/after-install/<stamp>/，不删）
bash tools/cle-pkg-mac/restore.sh
bash tools/cle-pkg-mac/restore.sh --yes
bash tools/cle-pkg-mac/restore.sh --yes --backup <备份目录名>   # 指定某份备份

# 5) 回退后核验
codesign --verify --deep --strict "/Applications/超級碧琪.app"
#   旧包 build-info 应无 core 字段、channel=release、commit=ca183547…；plist 状态对照 manifest.txt
```

放行规则（`lib.sh: cle_pkg_refusal`）：**build-info 有 `core` 字段 → 必须 `core=cle`**（设了 `CLE_EXPECT_CHANNEL` 才再核 channel）；**无 core 的老包 → 必须 `channel=${CLE_EXPECT_CHANNEL:-cle}`**。`CLE_ISO_ROOT` 可强制所有路径落在隔离根、系统命令换假命令。

### 5.2 Windows（`tools/cle-pkg-win/`，当前 `main` 版）

```powershell
# 0) 退出碧琪 App；确认计划任务/网关未在跑
# 1) 备份（App + %USERPROFILE%\.openclaw 顶层文件 + 计划任务 + 注册表 Run 值）
python tools\cle-pkg-win\backup-current.py            # 只列计划，exit 2
python tools\cle-pkg-win\backup-current.py --yes      # 备份到 %LOCALAPPDATA%\SuperPinkie-cle-pkg\backups\<stamp>\

# 2) 安装 C.le. 包（onedir 目录或 zip；旧 App 原地改名保留）
python tools\cle-pkg-win\install-cle.py --pkg "D:\path\超級碧琪"
python tools\cle-pkg-win\install-cle.py --pkg "D:\path\超級碧琪" --yes

# 3) 升级后核验
#   build-info.json 位置：<app>\_internal\build-info.json 或 <app>\build-info.json
#   期望（#791 合入后的 c.5 包）：core=cle、coreVersion=2026.7.1-2-c.5、coreSha256=5b628a16…f9b79
#   注意：现行 main 的 build-win.ps1 不写 core 字段，c.5 包只有 channel=cle。

# 4) 回退（备份目录由 --backup-dir 指定，默认 %LOCALAPPDATA%\SuperPinkie-cle-pkg\backups；现装 App 挪进 备份\after-install\<时间>\）
python tools\cle-pkg-win\restore.py
python tools\cle-pkg-win\restore.py --yes
```

**Windows 关键限制（必须写清）：**

- 现行 `main` 的 `cle_pkg.py` **完全不认 `core` 字段**（`grep -c core` = 0），只要求 `channel == 'cle'`。c.5 包能装**仅因** `build-win.ps1:366` 在 `core=cle` 时把 `channel` 设成 `'cle'`；**这不是 core 校验**。`#791` 才把「有 core 就核 `core=cle`」补上——**合入前不得宣称 Windows 安装器已认内核身份**。
- `#791` 的 c.4 预演不是操作系统级沙箱：路径重定向 + 假 schtasks + JSON 假注册表；真注册表/真计划任务/桌面安装器未测。
- 回退只还原 App 与配置顶层文件；**用户 HOME 下的插件安装文件不随 App 回退**（回退后插件仍来自用户扩展）。

---

## 6. 已知问题与风险清单（如实记录，不美化）

| # | 问题 | 现状 / 证据 | 影响与建议 |
|---|---|---|---|
| 1 | **K1-1★ `cle-core` 公开/私有** | **已闭环**：用户 2026-12-01 23:57–23:59 PST 拍板并已执行转私有（`isPrivate: true` / `visibility: PRIVATE`）；回执 `Cle0726/cle-core` `#96` comment `7338840698`、[`#805` comment](https://github.com/Cle0726/super-pinkie/pull/805#issuecomment-7338841469)。`ci.yml` 两处走 `CLE_CORE_TOKEN`，c.5 资产实测可读 | 不再阻塞；待「私有状态下的 PR CI 绿」作进一步佐证。**不涉及代码** |
| 2 | **Metre 汉堡点击反例 CI 偶发 flake** | `tests/metre-overlay-hamburger-click-real.test.mjs:117`；CI 在 run `46814592135` 的 `portable-checks` 与 `#796` attempt 1 的 `C.le. 内核` 各红 1 次，重跑即绿；本地串行 10/10；最新绿 run `46822307007` | 非产品回归。建议把反例固定 `waitForTimeout(50)` 改为对浮层最终盒子的 `waitForFunction`（只改测试等待），或由 win-coord 记为已知 flake 并观察后续 2–3 次 main run |
| 3 | **MK21 技能边界：`nuwa-skill`** | 在 `main@b2ac1dbc` 实测预览 `ENOENT`：`installPreview`（`services/mode-architecture/rich-runtime.mjs:648`）假定 `skillMdPath` 相对技能目录，根目录同时有 `SKILL.md` + 子目录技能时路径翻倍（`sub/sub/SKILL.md`）；`skill-repo-scan.mjs` 根因未修 | 任何「仓库根有 SKILL.md + 子目录技能」的真实仓库预览必失败。需单独修复 + 复发测试；MK21 只留证未改代码 |
| 4 | **MK21 技能边界：`OpenViking`** | 安装首个技能报「本机已装有同名技能」后仍残留 `state/skills/openviking-memory/` 2 个文件（半装）；`installConfirm` 抛错路径不清临时 clone（残留 `repo-YQPFqQ`）；与 `#792` 衔接：`#792` 可消除「同批同名」路径，但「本机已装同名」仍在中途抛错 | 建议 `#792` 作者顺带加「存在性预检 + 失败回滚/清临时目录」；合入后 MK21 两样本需对新头复核 |
| 5 | **MK16 `prefs.json` / `MEMORY.md` 无网关 RPC** | 隔离 `probe` 未调用 `prefs/settings`、`memory`（命中 0）；只有文件逐字节快照；桌面 UI 读出未在隔离脚本内直测 | 只能表述为「文件逐字节保留」；UI 读出另见 MK12 走查（设置/记忆页未在 MK12 5 项内），**不得写成功能读出验收** |
| 6 | **MK12 走查：`openclaw.json` 首次修复窗口 `models.json` 瞬态** | `config-floor.mjs` 的 `repairStoredModelNames` 在 `gateway_start` 原子写（临时文件 + rename）修 `openclaw.json` 与 `agents/*/agent/models.json`；c.5 走查结果 `mk12-walk/shots-c5-final/walkthrough-result.json`：`01-chat-models` **pass=false**，唯一失败断言为「服务端已修盘（agents/*/models.json 无 Â·）」，而 UI 0 处 `Â·`、`openclaw.json` 已修盘、`pageErrors=[]`；另 4 项 pass | 属首启修复窗口内的瞬态；需「重启网关后再读 `agents/*/models.json`」复核，确认重启即清；**不写成已闭环**。`walk-c5.exit=1` 即由此断言导致 |
| 7 | **Windows 包身份缺口** | 见 §2.2：`build-win.ps1:393` 无 core 三字段；`cle_pkg.py` 不认 core；`#791` DRAFT 未合；c.4 预演包来自被取消的整条 CI | K5-1 Windows 与 K5-2 Windows 试用包**必须等 `#791` 合入 + 完整成功 CI**；不得用 c.4 预演代签 |
| 8 | **当前 main CI 未收口** | `08c068c7` 的 CI run [`46835247260`](https://github.com/Cle0726/super-pinkie/actions/runs/46835247260) 整理时仍 `in_progress`（`macos-check` success，其余 3 项运行中）；`Code health` run `46835246676` success | **不把 in_progress 写成通过**；最新完整绿仍是 `b2ac1dbc` 的 `46822307007`（5/5）。文档-only 变更完成后应复核该 run |
| 9 | **K0-1★ / C2★ / Z1 未闭环** | ZIP 逐文件 SHA 未核；本地全量 Node 门禁两次被中断；`known-failures.json` 零改动 | 正式切换前需一次不中断门禁或正式采纳 CI 结果（见 §7 B2） |
| 10 | **MK22（`#809`）待合** | `mac/mk22-k8-mac-audit` @ `7ea82286` 已开 PR `#809`（AWS Quick 4400 PASS），CI 运行中 | 不影响候选包；等 CI 全绿合并后 K8 证据即入库可审计 |

---

## 7. 阻断试用（B1 / K5-2）与阻断正式切换（B2 / K5-3）清单

### 7.1 B1 —— 阻断进入 **K5-2 小范围试用**

> 用户已拍板（2026-12-01 23:57–23:59 PST）：**K5-2 试用对象 = 用户本机 Windows 装包体验**；「K5-2 试用版 Windows 装体验没有问题就开始正式切换，然后就继续推进」。

| # | 条件 | 状态 |
|---|---|---|
| B1-① | **K5-1 Windows `#791` 完成并合入**（`build-win.ps1` 写 `core/coreVersion/coreSha256`；`cle_pkg.py` 认 `core=cle`） | ❌ **未满足**（OPEN / DRAFT，head `2e7b7d51b`） |
| B1-② | 用「完整成功 CI 打出的、build-info 带 core 三字段的 c.5 Windows 包」完成隔离升级/回退实测 | ❌ **未满足**（现有 c.4 预演包身份不合规） |
| B1-③ | 用户对 `cle-core` public/private 口径拍板 | ✅ **已满足**（已转私有，K1-1 闭环） |
| B1-④ | 用户指定试用对象并批准开启试用 | ✅ **已满足**（对象 = 用户本机 Windows 装包体验；批准继续推进） |

**结论：K5-2 仍被 B1-①/② 阻断。** Mac 侧 K5-1 已通过，但试用版按用户决定落在 Windows，必须先有合规 Windows 包。

### 7.2 B2 —— 阻断进入 **K5-3 正式切换发布**

| # | 条件 | 状态 |
|---|---|---|
| B2-① | K5-2 Windows 试用装包体验无问题（用户实装确认） | ❌ 未开始（待 B1） |
| B2-② | Windows 补齐 **M3-4 / M4-4 / M5-5 / K2-5** 闭环 | ❌ 未满足 |
| B2-③ | 发版前最终门禁全绿：main CI 5/5（含 `C.le. 内核`、`portable-checks`、`windows-build`）、棘轮 7/7、视觉/热点回归、`known-failures.json` 零新增（C2/Z1 用不中断整跑或正式采纳 CI） | ⚠️ 部分（`b2ac1dbc` 5/5 绿；`08c068c7` 的 run 未收口；C2/Z1 未整跑） |
| B2-④ | **用户明确书面批准正式切换与发布**（含是否打 tag、发版范围） | ❌ 待用户 |
| B2-⑤ | K5-5 清理旧路 / K6 源码迁移**只在 K5-3 发版且用户点头后**执行 | ⏸ 按约定不提前（用户已明确） |

**结论：K5-3 全部阻断项未满足；双端不发正式切换版、不打 tag、不推普通用户更新。**

### 7.3 收尾表：已完成｜还在做｜转 Windows｜待用户

| 已完成 | 还在做 | 转 Windows | 待用户 |
|---|---|---|---|
| K1-1 私有化闭环；Mac K5-1 c.5（MK16 `#806`）；K2-2/K2-6/C1 Mac 旁证/C6（MK17 `#800`）；11 批总检查（MK18 `#804`）；K0-4 闭环（`#803`）；MK13 防线（`#797`）；MK20 `#807`（AWS PASS，CI 中）；MK21 `#808`（AWS PASS，CI 中）；MK22 `#809`（AWS PASS，CI 中） | `#791` 收尾与合入；`#789/#792` 技能边界修复；`#793/#794` 走查修复；`08c068c7` 的 main CI 收口；C2/Z1 一次不中断门禁；MK12 `models.json` 重启复核 | M3-4 真实页像素；M4-4 打包冒烟；M5-5 Edge；K2-5 冒烟；**K5-1 Windows（用合规 c.5 包）**；K5-2 Windows 实装试用 | 正式切换/发版/tag 的书面批准；K7-3 兼容层做不做；K5-5 执行时点（已定：K5-3 后） |

---

## 8. 2026-12-02 增补刷新（`origin/main@09fec902`）

> 本节只追加、不删改 §1–§7 的 `08c068c7` 快照记录。以下事实均由本工作区 `git log --first-parent origin/main`、`git show <sha>:core-manifest.json` 与 `gh pr view` / `gh api` 实查（2026-12-02 PST）。

### 8.1 候选基线推进

- **候选基线：`09fec902593721600fc01f1d311ced41b8a9d63d`**（`Merge pull request #815`）。`core-manifest.json` 实读仍为 `default=cle`、`cle.version=2026.7.1-2-c.5`、`sha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`。
- 相比 `08c068c7` 新增合入 **`#807`–`#817`**（`git log --first-parent` 实测，自旧到新）：`#809`（K8 Mac 对账）→ `#807`（K6 resume Mac 基线）→ `#808`（K7 Mac 证据）→ `#810`（A8 候选准备总表，即本文件）→ `#811` Wave 1 → `#812` Wave 2 → `#813` Wave 3 → `#814` Wave 3b → `#815` Wave 4 → `#816` Wave 6 → `#817` Wave 5。
- **Mac K5-2 隔离试用两轮真机深验**：第一轮 Part 1–3（真实对话 / 全模式动画与响应式 / 源码审计）产出 Wave 1–3b；第二轮 Round 2 真浏览器深度体验（`#815`/`#816`/`#817` 均写明 126 张截图人工复核）产出 Wave 4–6。
- **Wave 1–6 共 7 个 PR（含 Wave 3b）全部合入**：每个 PR 的检查 `portable-checks` / `ratchet` / `webkit-suite` / `macos-check` / `windows-checks` / `C.le. 内核` / `windows-build` **7/7 均为 SUCCESS**（`gh pr view <n> --json statusCheckRollup` 实查）。`09fec902` 的 main CI run [`46933581068`](https://github.com/Cle0726/super-pinkie/actions/runs/46933581068) 五 job 全绿（`macos-check` / `portable-checks` / `C.le. 内核` / `windows-checks` / `windows-build`）。
- 适用性提醒：Wave 1–6 触及 `ui/injections/*` 与 `tests/k5-*.test.mjs`，按 §4.2 需对新头复核 UI 走查与视觉/热点回归；**K5-1 Mac 数据保留结论（同一内核、同一数据路径）不受影响**。

### 8.2 `K1-1★` 闭环实证

- `Cle0726/cle-core` 仓库实查：**`isPrivate: true` / `visibility: PRIVATE`**。
- 私有态下，`#811`–`#817` 的 `C.le. 内核` 与 `windows-build` 均成功：各合入点 `core-manifest.json` 逐字为 c.5（`git show <merge>:core-manifest.json` 实查 `7cc162dc`、`baa2f482`、`3312a5cb`、`30115e4d`、`64f20d27`、`0bf7510f`、`f35523a8`、`c0a933bd`、`2fd532e4`、`3dc21e07`、`09fec902`、`1b047687` 共 12 个合入提交全部为 `2026.7.1-2-c.5` / `5b628a16…`）；`09fec902` 的 `C.le. 内核` job `143650010690`、`windows-build` job `143653072099` 均 `success`，后者日志步骤 `Download C.le. core tarball (SHA-256)` 成功——即私有仓库下按清单 sha256 拉取 c.5 跑绿。
- 回执：`Cle0726/cle-core#96#issuecomment-7338840698`、`#805#issuecomment-7338841469`（转私有与资产可读）。

### 8.3 仍开放的 PR（截至本节核对）

| PR / 分支 | 状态 | head | 内容 |
|---|---|---|---|
| [`#789`](https://github.com/Cle0726/super-pinkie/pull/789) | OPEN | `2f37b798` | K7-2f 技能安装预览带出 MCP（`rich-runtime.mjs`） |
| [`#791`](https://github.com/Cle0726/super-pinkie/pull/791) | **OPEN / DRAFT** | `2e7b7d51` | K5-1 Windows 隔离升级/回退（`build-win.ps1` 写 core 三字段 + `cle_pkg.py` 认 `core=cle`） |
| [`#792`](https://github.com/Cle0726/super-pinkie/pull/792) | OPEN | `af6efbae` | K7-1g 同名技能 `duplicateOf` / 同批重名报错 |
| [`#793`](https://github.com/Cle0726/super-pinkie/pull/793) | OPEN | `404745c2` | 走查修复：Metre 切唠嗑模式、陈旧插件目录 EPERM |
| [`#794`](https://github.com/Cle0726/super-pinkie/pull/794) | **OPEN / DRAFT** | `1e472502` | 走查修复第三轮：模型名版本号、用量页内部名、技能页代理下拉 |

**Mac 侧在途 / 后续：**

| PR / 分支 | 状态 | head | 内容 |
|---|---|---|---|
| [`#819`](https://github.com/Cle0726/super-pinkie/pull/819) | OPEN | `d228b289` | Wave 7：高级设置与用量浮层词条、c.5 不支持时隐藏并排再答、夜间转场对比度 |
| [`#818`](https://github.com/Cle0726/super-pinkie/pull/818) | MERGED（`09fec902` 之后） | merge `1b047687` | Wave 8：tooltip 内双复制键、Metre 引擎行高、项目工作台图标 |

> 说明：任务锚点为 `09fec902`；核对期间 `origin/main` 已前进至 `1b047687`（`#818` 于 2026-12-03T02:11Z 合入，即 12-02 PST 晚间）。`1b047687` 的 `C.le. 内核` / `windows-checks` / `portable-checks` 整理时仍 `in_progress`，**不写成通过**；`macos-check` 与 `webkit-suite` 已 success。

**`cle-core` 侧 K6 首批：**

| 分支 / PR | 状态 | head | 内容 |
|---|---|---|---|
| `ui/k6-1-chat-resume`（无 PR） | 分支在，CI 运行中（run `47017792226`） | `3606ee2d` | K6-1 `chat-resume`：前台/重连恢复 |
| [`#20`](https://github.com/Cle0726/cle-core/pull/20)（`ui/k6-2-session-titles`） | OPEN，CI 运行中（run `47017111032`） | `e574dd73` | K6-2 `session-titles` 纯函数模块 + Vitest |

### 8.4 结论口径

- 最新 release 仍是 **`cle-core-v2026.7.1-2-c.5`**（2026-12-02T01:07:48Z），无新 tag、无新内核版本。
- K5-2 的 Windows 试用仍被 §7.1 B1-①/② 阻断（`#791` 未合入）；K5-3 正式切换仍待用户书面批准（B2-④）。
- `cle-core` K6 源码迁入已启动（K6-1 分支、K6-2 `#20`），**未合入、未发版**；K6-4 尚未开分支。

---

## 附：本次整理边界（自证）

- 零浏览器、零重测试、零打包、零发版、零 tag、零分发、零 `cle-core` 改动。
- 未碰 `~/.openclaw`、`/Applications/超級碧琪.app`、`18789`；未运行 `env` / `printenv` / `set`，未打印任何密钥或环境变量值。
- 命令均在 `PATH="/Users/Admin/pinkie-mac/py-shim:/Users/Admin/.nvm/versions/node/v24.20.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"` 下执行。
- 唯一新增文件：`briefs/cle-core-1120/progress/K5-candidate-readiness.md`（本地 commit，**不 push**）。

---

## 9. 2026-12-03 增补刷新（`origin/main@daa27f721`，A8 / W14）

> 本节只追加，不删改 §1–§8 的历史快照。所有事实由本工作区 `git log --first-parent origin/main`、`git show origin/main:<file>`、`gh pr view`、`gh api` 实查（2026-12-03 PST）。**本节未发版、未打 tag、未推用户更新、未改可见性、未跑打包。**

### 9.1 候选基线

- **完整 SHA：`daa27f72177d0522237005a6fce48c874f7538d4`**（`Merge`/`#834` 合入提交，`git rev-parse origin/main`）。
- `core-manifest.json`（`git show origin/main:core-manifest.json` 实读）**仍是 c.5**：`default=cle`、`cle.version=2026.7.1-2-c.5`、`sha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`、`openclaw.version=2026.7.1-2`、`node=24.20.0`。
  → **`main` 上的默认内核还没升到 c.6 / 2027.1.1**；那一步在 `#837`（OPEN，未合）。
- `main` 最新 CI（run [`47155521675`](https://github.com/Cle0726/super-pinkie/actions/runs/47155521675)，`daa27f721`）：`macos-check` 已 success，`C.le. 内核` / `portable-checks` / `windows-checks` 核对时仍 `in_progress`。**不把 in_progress 写成通过**；最近一次完整五绿仍是前序 run。

### 9.2 自 §8（`09fec902`）以来新合入的 PR 链

`git log --first-parent origin/main` 实测（自旧到新，均已 `gh pr view --json mergedAt` 核对 `MERGED`）：

| PR | 合入提交 | 内容 |
|---|---|---|
| [`#819`](https://github.com/Cle0726/super-pinkie/pull/819) | `0acf61f2f` | Mac Wave 7：高级设置与用量浮层词条、c.5 不支持时隐藏并排再答、夜间转场对比度 |
| [`#818`](https://github.com/Cle0726/super-pinkie/pull/818) | `1b047687f` | Mac Wave 8：tooltip 内双复制键、Metre 引擎行高、项目工作台图标 |
| [`#820`](https://github.com/Cle0726/super-pinkie/pull/820) | `e212833ea` | K5 进度文档同步 |
| [`#821`](https://github.com/Cle0726/super-pinkie/pull/821) | `fbfe8d00c` | Mac Wave 9：高级设置余下 5 个英文 Tab 汉化、1440 屏 Logs 孤立折行 |
| [`#789`](https://github.com/Cle0726/super-pinkie/pull/789) | `7ec1cc420` | K7-2f 技能安装预览带出仓库 MCP + K7-2g 先校验后写盘 |
| [`#825`](https://github.com/Cle0726/super-pinkie/pull/825) | `095df335a` | **A2a**：`build-win.ps1` 写 core 元数据 + `cle_pkg.py` 优先校验 `core=cle` |
| [`#822`](https://github.com/Cle0726/super-pinkie/pull/822) | `c0d8d59de` | 移除 09-about 提示、纯 C.le. 品牌、设置与 Metre P1 |
| [`#793`](https://github.com/Cle0726/super-pinkie/pull/793) | `f9abda324` | 走查修复：Metre 切唠嗑退场释放时序、陈旧插件目录 EPERM 容错 |
| [`#823`](https://github.com/Cle0726/super-pinkie/pull/823) | `e3dcbbf31` | C6 QA P1/P2 修复 |
| [`#826`](https://github.com/Cle0726/super-pinkie/pull/826) | `d9f8b9f71` | **A3d + A3e**：M5-5 Windows Edge 独立复跑 + M3-4 真实页像素 |
| [`#792`](https://github.com/Cle0726/super-pinkie/pull/792) | `a2c03d311` | K7-1g 同名技能 `duplicateOf` / 同批重名报错 |
| [`#824`](https://github.com/Cle0726/super-pinkie/pull/824) | `9483bf6da` | Metre 顶部月回顾细条 + 控制栏速度记号动效 |
| [`#827`](https://github.com/Cle0726/super-pinkie/pull/827) | `fad80ea90` | **A3b + A3c**：K2-5 Windows 冒烟 + M4-4 Windows 打包冒烟 |
| [`#791`](https://github.com/Cle0726/super-pinkie/pull/791) | `5131bcab9` | **A2b**：K5-1 Windows 隔离升级/回退实测（c.5） |
| [`#829`](https://github.com/Cle0726/super-pinkie/pull/829) | `852d719b8` | W7：修 K7 缺陷 A（根+子目录技能路径翻倍）+ 缺陷 B（`installConfirm` 半装/临时目录残留） |
| [`#828`](https://github.com/Cle0726/super-pinkie/pull/828) | `1b30608a6` | **A7**：K8 Windows 实机核验 |
| [`#830`](https://github.com/Cle0726/super-pinkie/pull/830) | `1d1c8d01d` | **A5**：K6 resume 迁移前 Windows 行为基线 |
| [`#831`](https://github.com/Cle0726/super-pinkie/pull/831) | `d00060703` | **A6a + A6b**：K7 复跑 5 个真实技能仓库 + `#789` MCP 预览确认 |
| [`#834`](https://github.com/Cle0726/super-pinkie/pull/834) | `daa27f721` | 修 Metre 汉堡点击反例的 CI flake（改为等窄屏收拢与顶部回流，不加弱断言） |

### 9.3 Windows 包身份缺口：**已闭环**

§2.2 与 §6 第 7 条记录的缺口（`build-win.ps1` 不写 core 三字段、`cle_pkg.py` 不认 core）随 `#791` 合入 `main@5131bcab` 解决。`git show origin/main` 实查：

- `build-win.ps1:393`：`$buildInfo = [ordered]@{ guard; channel; version; commit; core = $coreInfo.core; coreVersion = $coreInfo.version; coreSha256 = $coreInfo.sha256 }` —— 三字段已在。
- `tools/cle-pkg-win/cle_pkg.py:341-350`：`"""有 core 时优先核对 core；老包没有 core 时才核对 channel。"""`、`field = "core" if "core" in info else "channel"` —— 已认 core。

→ **B1-① 满足。** 但 B1-② 仍需「用带 core 三字段的 c.5 包重跑一次隔离升级/回退」作最终确认（`#791` 自己的证据用的是 `229664f8` 头、由完整成功 CI 打出的包）。

### 9.4 `Cle0726/cle-core` 最新发布（`gh api repos/Cle0726/cle-core/releases?per_page=5` 实查）

| tag | 发布时间 | 目标提交 | tgz sha256 | 说明 |
|---|---|---|---|---|
| **`cle-core-v2027.1.1`** | `2026-12-03T16:52:32Z` | `2ad29481f37dd2f8364334a9f85ece0c9a564e35` | `d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b` | 新版号系列；发布说明写明三平台编译与上游基线测试通过 |
| `cle-core-v2026.7.1-2-c.6` | `2026-12-03T12:19:47Z` | `3c920401fed2ae3629e4aef05cf16ad74967524a` | `b45f6e596ee9a3a4b62df6a51790a70c416179de4659be4650d80a4540fd73ea` | 基于 OpenClaw `v2026.7.1-2`，提交 `0790d9f5` |
| `cle-core-v2026.7.1-2-c.5` | `2026-12-02T01:07:48Z` | `5d2115a0…` | `5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79` | **`main` 当前清单仍指向这一个** |

- 仓库可见性：**`private: true` / `visibility: PRIVATE`**（`gh api repos/Cle0726/cle-core` 实查）——K1-1★ 保持闭环。
- **三个版本都已发布，但 `super-pinkie` 的 `core-manifest.json` 只有 c.5**；升到 c.6 或 2027.1.1 需要单独改清单 + 按 §4.2 重跑 K2-2/K2-4/K2-6/K5-1 双端与 K3 同步表核对。当前这件事挂在 `#837`（OPEN，未合）。

### 9.5 仍在途的 PR（`gh pr list --state open` 实查）

| PR | 状态 | head | 内容 |
|---|---|---|---|
| [`#837`](https://github.com/Cle0726/super-pinkie/pull/837) | **OPEN**，MERGEABLE | `9115cf91f` | 把默认内核从 c.5 升到 `cle-core-v2027.1.1`（改 `core-manifest.json`） |
| [`#836`](https://github.com/Cle0726/super-pinkie/pull/836) | **OPEN**，MERGEABLE | `5b1b3120a` | **A6c**：Windows Edge 技能安装与连接器界面实测（纯文档，kreview 已可合） |
| [`#835`](https://github.com/Cle0726/super-pinkie/pull/835) | **OPEN**，MERGEABLE | `f11099909` | Metre 总谱重绘销毁已打开声部输入框的竞态（消除 CI flake） |
| [`#833`](https://github.com/Cle0726/super-pinkie/pull/833) | **OPEN**，MERGEABLE | `0d9f5861b` | **M2** Windows `apply-theme.ps1` 真机隔离实跑（纯文档） |
| [`#794`](https://github.com/Cle0726/super-pinkie/pull/794) | **OPEN**，MERGEABLE | `64300d9f6` | 走查修复第三轮：模型名版本号、用量页内部名、技能页代理下拉 |
| `#763` / `#419` / `#361` / `#80` / `#60` / `#58` / `#57` | 长期 OPEN / DRAFT | — | 与本次候选版无关的旧分支（`#763` 服务端 4xx 排空、其余 CI/安装/审计类草稿） |

### 9.6 K5-2 Windows 本机自走查：进行中

协调者 2026-12-03 08:33 PST 在 `watch.todo` 记录：「PR #791 … 已合入 main（5131bcab）… 协调者开始执行 K5-2 真机安装（main@9483bf6d）与全页自走查（期间 18789 正式 App 会被协调者安装并启动，后续隔离任务照常隔开 18789 即可）」。

→ **K5-2 正在协调者本机 Windows 上进行，尚未有结论。** 本节不预设它通过；B2-① 仍为未满足。

### 9.7 阻断项状态更新（对照 §7）

| 条件 | §7 原状态 | 2026-12-03 实查 |
|---|---|---|
| B1-① K5-1 Windows `#791` 合入 | ❌ | ✅ **已满足**（`main@5131bcab`，代码已验） |
| B1-② 用带 core 三字段的 c.5 包重跑隔离升/回退 | ❌ | ⚠️ **待最终确认**（`#791` 自带证据已用合规包，但需以当前 main 重打复核） |
| B1-③ cle-core 可见性拍板 | ✅ | ✅ 仍私有 |
| B1-④ 用户指定试用对象 | ✅ | ✅ 对象 = 用户本机 Windows 装包体验 |
| B2-② Windows 补齐 M3-4 / M4-4 / M5-5 / K2-5 | ❌ | ✅ **四项均已合入**：`#826`（A3d/A3e）、`#827`（A3b/A3c） |
| B2-③ 发版前门禁全绿 | ⚠️ | ⚠️ `daa27f721` 的 CI 核对时 `in_progress`；不写成通过 |
| B2-④ 用户书面批准正式切换与发布 | ❌ | ❌ **仍待用户** |

**结论（不变）**：**仍未发版、未打 tag、未推用户更新、未改仓库可见性。** K5-2 的 Windows 自走查进行中；K5-3 正式切换仍只差用户点头与门禁收口。

### 9.8 一页话（给用户）

内核这边今天补掉了一大块：Windows 打包现在会把 `core/coreVersion/coreSha256` 写进 `build-info.json`，安装器也优先认 `core=cle` 了（`#791`/`#825`），所以「Windows 包身份」不再是缺口。统一验收留给 Windows 的四项（K2-5 冒烟、M4-4 打包冒烟、M5-5 Edge、M3-4 真实页像素）都已经实测合入（`#826`/`#827`）；K6 resume、K7 五个真实技能仓库、K8 Windows 核验也都补完了（`#828`/`#830`/`#831`），K7 的两个真缺陷（路径翻倍、半装残留）也修了（`#829`）。`cle-core` 侧今天发了 `c.6` 和 `2027.1.1` 两个新版本，但碧琪的清单还停在 `c.5`——要不要升级是 `#837` 在等的决定。**目前没有任何正式版、tag 或用户更新被推出去。** 还差两件事需要你：一是 K5-2 的 Windows 装包体验（协调者正在本机走查），二是正式切换和发版需要你明确点头。

---

## 9.9 追加更正（2026-12-03 19:0xZ：#837 已合入，默认内核升到 2027.1.1）

> 本节更正 §9.1 / §9.4 / §9.5 / §9.7 中「清单仍指 c.5、升级挂在 #837（OPEN）」的历史快照。**§9 原文保留不动**，以本节为最新事实。

- [`#837`](https://github.com/Cle0726/super-pinkie/pull/837) 已于 **2026-12-03T17:29:35Z 合入 main**，merge commit **`eed11160dd88765c4e1e7d227e83a885d590a8f2`**。
- `git show origin/main:core-manifest.json` **实读**（`origin/main@4ab63b951`）：
  - `cle.version = 2027.1.1`，`tag = cle-core-v2027.1.1`，`asset = cle-core-v2027.1.1.tgz`
  - `cle.sha256 = d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b`
  - `default = cle`、`openclaw.version = 2026.7.1-2`、`node = 24.20.0`（后三项未变）
- 即：**默认内核已从 c.5 升到 `cle-core-v2027.1.1`**；c.5 与 c.6 仍作为历史 release 存在。
- 按 §4.2 的「内核升级 → K2-2 / K2-4 / K2-6 / K5-1 双端全量重测、K3 补丁同步表重核、Windows 包身份重取」口径，**升版后这些证据需要按新 tgz 重跑**；本节只记录事实，不宣称重测已完成。
- `main` 最新提交 `4ab63b951`（另含 #839 控制栏留白）的 CI 尚未核对，**不写成通过**。
- **口径不变**：仍未发版、未打 tag、未推用户更新、未改仓库可见性；K5-2 Windows 自走查仍待协调者结论。

---

### 9.9.1 新候选证据对账快照（2026-12-04，`origin/main@6fff58fe0` · 含 `#837` + `#841`）

> 性质：**只读对账 + Windows 脚本可补证据核验（不装机、不发版、不打 tag、不改源码/基线/可见性）**。上方 19:0xZ 记录原样保留；本节及 §9.9.2–§9.9.4 以 2026-12-04 实查结果为准。所有不能确认的项一律标「未验」，不以旧 c.5 证据或本机界面走查自动代签。

- **当前候选 `super-pinkie` SHA**：**`6fff58fe0f74f8e0ec701303569c2b2b9518af11`**（[`#841`](https://github.com/Cle0726/super-pinkie/pull/841) 于 `2026-12-04T03:27:43Z` 合入 `origin/main`）。
- **自 `daa27f721`（§9.1）以来新增合入 PR 链**（`git log --first-parent daa27f721..origin/main` 实测，自旧到新）：
  `#836`（`5ac0633f9`，A6c Windows K7 界面实测）→ [`#837`](https://github.com/Cle0726/super-pinkie/pull/837)（`eed11160d`，升 `core-manifest.json` 到 `cle-core-v2027.1.1`）→ `#839`（`4ab63b951`，Metre effort chevron 留白）→ `#833`（`92666fcee`，M2 `apply-theme.ps1` Windows 实跑）→ `#794`（`838643615`，走查修复第三轮）→ `#838`（`41f1eb32c`，A8 准备总表 §9）→ `#840`（`024ce1aac`，Metre 引擎模型名）→ `#835`（`35007d681`，Metre 看板输入框竞态 flake）→ `#842`（`02afcac39`，Metre 引擎菜单 Esc 关闭与焦点恢复）→ [`#841`](https://github.com/Cle0726/super-pinkie/pull/841)（`6fff58fe0`，K5-5 删除旧 OpenClaw 路径：移除 34 个已搬补丁、`desktop/windows/mac-runtime/`、`ui/runtime/`、`openclaw` 清单键、`verify-cle-patches`/`verify-equivalence` 及 38 个旧补丁单测；保留 `#21` `reapply-unrestricted-patch.mjs`、`#34` `apply-computer-v2.mjs` 与 `lib-precompressed.mjs`；`bundle.py` 规范 `<html lang="zh-CN">` 修复 Windows 中文字形回退）。
- **`core-manifest.json` 实读（`6fff58fe0`）**：`openclaw` 分支已随 `#841` 删除，当前仅剩 `default="cle"`、`node="24.20.0"`、`cle.version="2027.1.1"`、`cle.tag="cle-core-v2027.1.1"`、`cle.asset="cle-core-v2027.1.1.tgz"`、`cle.sha256="d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b"`。
- **K5-5 归档留底分支**：`git ls-remote origin refs/heads/archive/openclaw-path` 实查存在且指向 `eed11160dd88765c4e1e7d227e83a885d590a8f2`（`#837` 合入点、`#841` 清理前留底）。
- **`Cle0726/cle-core` 仓库可见性更新**：`gh api repos/Cle0726/cle-core` 实查为 **`visibility: public` / `private: false`**。此变化系用户 2026-12-04 明确拍板（[`#805` comment `7400331006`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7400331006)、[`#805` comment `7400416392`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7400416392)：「所有干完内核再转不然会很麻烦」），K6 / K7-3 收尾前保持公开，全部内核计划完成后由协调者一次性切回 `PRIVATE`。
- **正式发布状态核验**：`Cle0726/super-pinkie` 最新 GitHub Release 仍为 **`v2.5.54`**（2026-11-22，`ca183547e`）；`release.yml` 与 `release-candidate.yml` 无新运行。**仍未发正式版、未打 release tag、未推用户更新。**
- **旧证据失效红线（依 §4.2）**：`#837` 切换内核为 `cle-core-v2027.1.1` 且 `#841` 删除旧路并修改双端打包与安装脚本，因此 **c.5 旧升级/回退证据（Mac [`#806`](https://github.com/Cle0726/super-pinkie/pull/806) @ `b2ac1dbc`、Windows [`#791`](https://github.com/Cle0726/super-pinkie/pull/791)/[`#825`](https://github.com/Cle0726/super-pinkie/pull/825) @ `e3dcbbf3`）不能自动代签新候选 `6fff58fe0`**；[`#805` comment `7401007241`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7401007241) 的 Windows 装机走查为本机覆盖安装界面检查（K5-2），**不能代签** K5-1 隔离六类数据真实可读与旧正式包回退。

### 9.9.2 新候选证据差异表（`origin/main@6fff58fe0` + `cle-core-v2027.1.1` × 双端）

> 标记口径：**新候选已验（证据链接）** / **只有 c.5 旧证据（旧证据链接）；新候选未验** / **没有（未验）**。

| 核对项 | Windows | Mac |
|---|---|---|
| **候选 SHA** | **新候选已验**（`6fff58fe0f74f8e0ec701303569c2b2b9518af11`，主线 CI [`47259353940`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940) `windows-build` / `windows-checks` 全绿、产物 `build-info.json` 实核同 SHA；K5-2 本机走查 [`#805#7401007241`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7401007241)） | **没有（未验）**（`6fff58fe0` 仅有 CI `macos-check` [`144796233749`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940/job/144796233749) 静态/WebKit 契约检查，无 `6fff58fe0` 的 Mac `.app` 构建；[`#805#7397306701`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7397306701) 的 `2027.1.1` 隔离试跑包打在 `#841`/`#842` 合入前且无提交号与包哈希留证；已有正式证据停在 c.5 [`#806`](https://github.com/Cle0726/super-pinkie/pull/806) @ `b2ac1dbc`） |
| **包身份 / 哈希** | **新候选已验**（本单脚本实核 CI [`47259353940`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940) artifact `15807718255` `super-pinkie-windows`：595,721,129 B、SHA-256 `f1056d4d…548c` 与 API digest 一致；`build-info.json` 实含 `commit=6fff58fe…` / `core=cle` / `coreVersion=2027.1.1` / `coreSha256=d131a83d…`；`cle_pkg.py` 按 `core=cle` 放行；包内 K5-5 清理与 `<html lang="zh-CN">` 实查，详 §9.9.3） | **只有 c.5 旧证据**（[`#806`](https://github.com/Cle0726/super-pinkie/pull/806) `K5-mac.md` / `K5-mac-evidence-summary.md` §11：`b2ac1dbc` + `c.5`，`coreSha256=5b628a16…`，`codesign` 通过）；**新候选 `6fff58fe0` 未验**（无 Mac `.app` 的 `build-info.json`、`runtime-manifest.json`、包内 K5-5 清理核验与 `codesign` 实证） |
| **六类数据真实可读**（聊天 / 设置 / 记忆 / 模型 / 技能 / 连接器） | **只有 c.5 旧证据**（[`#791`](https://github.com/Cle0726/super-pinkie/pull/791) `K5-win.md` / `K5-win-evidence-summary.md` 在 `e3dcbbf3` + `c.5` 实测六类文件哈希 + 网关/函数/CLI 运行时读出，记忆未测真实 LLM 引用）；**新候选 `6fff58fe0` 未验**（[`#805#7401007241`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7401007241) 本机走查未记录六类数据哈希与运行时读出，不可代签） | **只有 c.5 旧证据**（[`#806`](https://github.com/Cle0726/super-pinkie/pull/806) `K5-mac.md` §3 在 `b2ac1dbc` + `c.5` 实测聊天/模型/技能/连接器 4 类网关读出，**设置与记忆 2 类在 c.5 时也只有文件哈希、无程序读出**）；**新候选 `6fff58fe0` 未验**（已由 [`#805#7404715867`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7404715867) 第 4 条派 Mac 补测） |
| **旧正式包回退**（`v2.5.54` → 新候选 → 回退 `v2.5.54`） | **只有 c.5 旧证据**（[`#791`](https://github.com/Cle0726/super-pinkie/pull/791) `K5-win.md` 在 `v2.5.54` portable `89f68cd9…` ↔ `c.5` 上 `backup-current.py` / `install-cle.py` / `restore.py` 全 exit 0、11 文件回退逐字节一致；真注册表/计划任务未测）；**新候选 `6fff58fe0` 未验**（`#805#7401007241` 未测回退） | **只有 c.5 旧证据**（[`#806`](https://github.com/Cle0726/super-pinkie/pull/806) `K5-mac.md` 在 `v2.5.54` zip `b207107d…` ↔ `c.5` 上 `backup-current.sh` / `install-cle.sh` / `restore.sh` 全 exit 0；真机 launchd 未测）；**新候选 `6fff58fe0` 未验**（[`#805#7404715867`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7404715867) 第 4 条待 Mac 补测） |
| **同步表**（`patch-sync-table` + `SYNC.md` + `pinkie-patches.json`） | **新候选已验**（本单在 Windows 对 `cle-core-v2027.1.1.tgz` 与 Windows 产物 `15807718255` 包内 `pinkie-patches.json` 实跑 `patch-sync-table.mjs --fail-on-pending` 均 exit 0：`patch/` 共 2 个：已搬 0 · 待同步 0 · 不进内核 2，清单独有 34 与 `archive/openclaw-path@eed11160` 34/34 逐字匹配；与 CI `C.le. 内核` [`144796233857`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940/job/144796233857) 及 `cle-core` `SYNC.md` 待同步 0 一致，详 §9.9.3） | **源码/tarball 同步表：新候选已验**（平台无关，见左栏及 Linux CI [`144796233857`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940/job/144796233857)）；**Mac `.app` 包内 `pinkie-patches.json`：只有 c.5 旧证据**（[`#806`](https://github.com/Cle0726/super-pinkie/pull/806) 核过 34 条），**新候选 `6fff58fe0` 未验** |
| **门禁 · 主线 `CI` 核心 5 job** | **新候选已验**（`6fff58fe0` run [`47259353940`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940) 5/5 `success`：`windows-checks` [`144796233171`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940/job/144796233171) Chrome 5/5 + Node 4602 pass/0 fail + Py 2034 OK；`windows-build` [`144804454298`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940/job/144804454298) 绿；`portable-checks` / `C.le. 内核` 均 Node 4616 pass/0 fail + Py 2034 OK） | **新候选已验**（`6fff58fe0` run [`47259353940`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940) `macos-check` [`144796233749`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940/job/144796233749) `success`：Swift typecheck + 35/35 契约 + 5/5 WebKit e2e） |
| **门禁 · `Code health` 棘轮 & 区域负责** | **新候选已验**（`6fff58fe0` [`47259353929`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353929) `ratchet` 24/24 `success`；本单 Windows 本地实跑 `code-health-ratchet` + `ui-region-ownership` + `cle-patch-sync-table` + `core-manifest` **40/40 pass**、`build_channel_test` + `cle_pkg_win_test` **19/19 OK**；`patchApplyFiles=1`、`known-failures.json` 零新增） | **新候选已验**（平台无关，`6fff58fe0` [`47259353929`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353929) `ratchet` 24/24 `success`） |
| **门禁 · `macOS WebKit` 完整套件** | 不适用（macOS 专用工作流） | **没有（新候选未验 — `main@6fff58fe0` 失败未收口）**：`6fff58fe0` run [`47259353896`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353896)（job [`144794681112`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353896/job/144794681112)）因 GitHub 托管 macOS arm64 runner 容量未获配（`The job was not acquired by Runner of type hosted even after multiple attempts`，0 步执行）以 `failure` 结束；虽 `#841@8ad73e7b`（[`47251310524`](https://github.com/Cle0726/super-pinkie/actions/runs/47251310524)）与 `#842@02afcac39`（[`47256246968`](https://github.com/Cle0726/super-pinkie/actions/runs/47256246968)）各自通过，但**不代签 `6fff58fe0` 合并提交**，需重跑转绿 |
| **门禁 · 视觉基线与热点回归（M5 / C1★）** | **新候选已验（CI）**：`6fff58fe0` [`47259353940`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940) `windows-checks` 中 `visual-baseline`（24 PNG）、`visual-real-baseline`（win32 24 PNG，含 `#841` `lang=zh-CN` 修复）与 `M5 real-page hotspot`（10+10）全过；`C.le. 内核` / `portable-checks` Linux 3× 确定性与 ≤0.1% 全过；基线 PNG 零改动。**M5-5 本机 Edge 独立复跑只有 c.5 旧证据**（[`#826`](https://github.com/Cle0726/super-pinkie/pull/826)），新候选未重跑 | **只有 c.5 旧证据（旁证）**：Mac 无 `darwin` 像素基线，[`#800`](https://github.com/Cle0726/super-pinkie/pull/800) MK17 在 c.5 下做过 Mac 3× 零抖动旁证；新候选 `6fff58fe0` 依赖 Linux/Windows CI 视觉门禁 |
| **门禁 · `cle-core` 三平台构建 & C7 反向测试** | **新候选已验**：① `cle-core-v2027.1.1` 发包 run [`47147187060`](https://github.com/Cle0726/cle-core/actions/runs/47147187060) 5/5 绿（`windows`/`linux`/`macos`/`C7` 对 `super-pinkie@fad80ea` 4891 pass / 2041 OK / `Publish`）；② `cle-core` 后续 `main@ef08a63b7` run [`47272183744`](https://github.com/Cle0726/cle-core/actions/runs/47272183744)（job `144841409755`，05:23–05:43Z）C7 实拉 `super-pinkie@6fff58fe` 跑绿（visual 2/2、Node 4616 pass/0 fail、Py 2034 OK），注意该 run 内核提交晚于 `2027.1.1` tag `2ad29481f` | 同左（跨三平台 CI；`47147187060` 含 `macos` job `144398340370` 绿、`47272183744` 含 `macos` job `144837308434` 绿） |
| **门禁 · K5-2 实机装包走查** | **新候选已验**（[`#805#7401007241`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7401007241)：协调者本机覆盖安装 `main@6fff58fe` 包，各页零 `openclaw` 品牌残留、关于页 `C.le. 内核 2027.1.1`、`lang=zh-CN` 中文字形正常、Metre 引擎菜单 Esc 修复生效） | **只有旧证据 / pre-`#841` 试跑**（c.5 Wave 1–9 见 `#811`–`#821`；`2027.1.1` 试跑见 [`#805#7397306701`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7397306701)，但早于 `#841`/`#842`）；**`6fff58fe0` 未验** |
| **门禁 · `C2★` 本地全量门禁 & `K2-5★`/`K2-6` 升版冒烟 & `K0-1★` ZIP 逐文件核验** | **只有 c.5 旧证据 / 未验**：`K2-5★`（[`#827`](https://github.com/Cle0726/super-pinkie/pull/827)）与 `M4-4★`（[`#827`](https://github.com/Cle0726/super-pinkie/pull/827)）为 c.5 旧证据，新候选 `6fff58fe0` 未重跑（`windows-smoke.yml` 最近成功停在 2026-11-24）；`C2★` 本地不中断 `run-tests.mjs` 与 `K0-1★` 发布 ZIP 逐文件 SHA-256 仍未闭环（现以 CI `47259353940` 旁证） | **只有 c.5 旧证据 / 未验**：`K2-6`（[`#800`](https://github.com/Cle0726/super-pinkie/pull/800) MK17）为 c.5 旧证据，新候选 `6fff58fe0` 未重跑；`C2★` 本地完整 Node 门禁（8 GB 内存中断）与 `K0-1★` 仍未闭环 |

### 9.9.3 Windows 本单脚本补齐的实证（2026-12-04，只读核验）

以下全部由本工作区脚本直接对远端 release 资产、CI 产物压缩包（流式下载算哈希、仅 `zipfile` 读内部清单、未解压且核毕即删临时目录）与本机单测实查得出：

1. **内核源包 `cle-core-v2027.1.1.tgz` 实核**：
   - 下载自 `Cle0726/cle-core` release `cle-core-v2027.1.1`（tag 提交 `2ad29481f37dd2f8364334a9f85ece0c9a564e35`）：大小 `20,062,209` B，实算 SHA-256 **`d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b`**，与 `.sha256` 资产、`core-manifest.json`（`node tools/core/manifest.mjs info --core cle`）逐字一致。
   - 包内 `package/package.json`：`name="openclaw"`（C5★ 技术包名未改）、`version="2027.1.1"`。
   - 包内 `package/pinkie-patches.json`：29,975 B，SHA-256 `46e964fedc39045d0be4d79feaa3e22a5cc1b3eeb0fc5b43fa2835f0af4e75ad`，`schema=1`、`pinkieMain="258ca088"`、`34` 条补丁。
2. **Windows 新候选 CI 产物核验（run [`47259353940`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353940) · artifact `15807718255` `super-pinkie-windows`）**：
   - 归档大小 `595,721,129` B（39,121 条目，顶层 `超級碧琪/`）；流式实算 SHA-256 **`f1056d4d2d256d90daf43c1c8bda4348cbf6145c421ecfec45c64fdfc814548c`**，与 GitHub API digest 及 `windows-build` 上传日志逐字一致。
   - `超級碧琪/_internal/build-info.json`（258 B，SHA-256 `d0f9e697b484c881483d71c7d8c08955d843b2506bb9ff8cd84b3a7cedcc65ec`）：
     `guard=false`、`channel="cle"`、`version="2.5.54"`、`commit="6fff58fe0f74f8e0ec701303569c2b2b9518af11"`、`core="cle"`、`coreVersion="2027.1.1"`、`coreSha256="d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b"`。
   - 安装器身份门禁复核：以该 `build-info.json`、未设 `CLE_EXPECT_CHANNEL` 调用 `tools/cle-pkg-win/cle_pkg.py` 的 `cle_identity()` 与 `verify_channel()`，实测 `ok=True, field="core", value="cle"` 放行（仅调用函数核验，未执行装机）。
   - 包内内核自证：`超級碧琪/_internal/runtime/node_modules/openclaw/dist/build-info.json`（125 B，SHA-256 `b6e9d6bd…`）为 `version="2027.1.1"`、`commit="2ad29481f37dd2f8364334a9f85ece0c9a564e35"`、`builtAt="2026-12-03T16:13:23.914Z"`；`openclaw/package.json` 为 `name="openclaw"`、`version="2027.1.1"`；`runtime-manifest.json`（177 B，SHA-256 `bc944722…`）为 `core="cle"`、`coreVersion="2027.1.1"`、`openclaw="2027.1.1"`、`node="24.20.0"`、`python="3.12.10"`、`architecture="AMD64"`、`webview="6.2.1"`。
   - 包内 `pinkie-patches.json`：`超級碧琪/_internal/runtime/node_modules/openclaw/pinkie-patches.json` 大小 29,975 B、SHA-256 **`46e964fedc39045d0be4d79feaa3e22a5cc1b3eeb0fc5b43fa2835f0af4e75ad`**，与源 `cle-core-v2027.1.1.tgz` 逐字节一致。
   - K5-5（`#841`）清理与修复在包内落地：`mac-runtime` 命中 **0**、`ui/runtime` 命中 **0**、`超級碧琪/_internal/patch/` 仅余 3 个保留文件（`apply-computer-v2.mjs`、`lib-precompressed.mjs`、`reapply-unrestricted-patch.mjs`），34 个已搬补丁均已消失；`control-ui/index.html` 实含 `<html lang="zh-CN" data-pinkie-native-glass="1">` 与内容哈希 `?v=af9a8f627d` / `?v=5c50b7099b`。另记录：`超級碧琪/超級碧琪.exe` 7,283,143 B（SHA-256 `b3b02564…`）；包内重打包 `cle-vendor/openclaw-ai.tgz` 123,486 B（SHA-256 `0cd53704…`，同 Mac 口径，≠ 源 tgz）。
   - 旧正式包基线复核（GitHub Release `v2.5.54`）：`super-pinkie-windows-2.5.54-portable.zip` 577,282,422 B（API digest `sha256:89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`）；`super-pinkie-windows-2.5.54.exe` 566,495,436 B（`sha256:a3485685…`）。
3. **补丁同步表与 `SYNC.md` 实核**：
   - `node tools/cle/patch-sync-table.mjs --tarball <cle-core-v2027.1.1.tgz> --fail-on-pending` 与 `--manifest <产物包内 pinkie-patches.json> --fail-on-pending` 均 **exit 0**：`patch/ 共 2 个：已搬 0 · 待同步 0 · 不进内核 2`（`patch/apply-computer-v2.mjs` `aa091e427bff`、`patch/reapply-unrestricted-patch.mjs` `45906efa2de2`），`内核清单有、碧琪 patch/ 里没有（34）`；与 `47259353940` `C.le. 内核` job `144796233857` 日志逐字一致。
   - 交叉比对 `cle-core-v2027.1.1` `pinkie-patches.json` 的 34 条哈希与存档分支 `archive/openclaw-path`（`eed11160`，`#841` 删除前）的 34 个补丁文件：**34/34 全匹配、0 漂移**。
   - `Cle0726/cle-core` `SYNC.md`（tag `cle-core-v2027.1.1` 与 `main` 同 blob `4552cb7a1e6de46c008ceba9f4477dec73a42864`）：34 条已同步、**待同步 = 0**。
4. **Windows 本地相关门禁实跑（本单）**：
   - `node --test tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs tests/cle-patch-sync-table.test.mjs tests/core-manifest.test.mjs`：**40/40 pass**（0 fail / 0 skip）。
   - `python -m unittest tests/build_channel_test.py tests/cle_pkg_win_test.py -v`：**19/19 OK**。
   - `tools/health/patch-files.json` 实读：`files` 1 条（`patch/apply-computer-v2.mjs`）、`loaded` 2 条；`tools/health/baseline.json` `patchApplyFiles=1`；`tools/release-gate/known-failures.json` 仍 4 条零新增。

### 9.9.4 不能由脚本补齐的缺口清单（需谁做什么）

| # | 缺失项 | 责任人 / 平台 | 具体动作 | 阻断影响 |
|---|---|---|---|---|
| 1 | **K5-1 Windows 新候选隔离升级 / 回退 + 六类数据真实可读** | **Windows 执行者**（需磁盘空间 ≥ 5 GB 隔离根，不碰 18789 / `~/.openclaw`） | 下载 `v2.5.54` portable zip（`89f68cd9…`）与 `47259353940` 产物 `15807718255`（或更新绿色 `main` CI 产物），完整跑 `backup-current.py --yes` → `install-cle.py --yes` → `restore.py --yes`，记录三阶段全文件 SHA-256 与六类运行时真实读出（聊天 / 设置 / 记忆 / 模型 / 技能 / 连接器），更新 `K5-win.md`、`K5-win-evidence-summary.md` 与 §9.9 | **阻断 K5-3 正式切换**（c.5 `#791` 与 K5-2 本机走查均不可代签） |
| 2 | **K5-1 Mac 新候选打包身份 / 哈希 + 隔离升级 / 回退 + 六类数据真实可读** | **Mac 执行者**（[`#805#7404715867`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7404715867) 第 4 条已派发） | 在 `origin/main@6fff58fe0`（或最新同源 `main`）用 `desktop/macos/build.sh` 打带 `core=cle / 2027.1.1 / d131a83d…` 的 `.app`（`codesign --verify --deep --strict` + 核 `build-info.json` / `runtime-manifest.json` / `pinkie-patches.json` 与 K5-5 清理），跑 `v2.5.54 → 新包 → v2.5.54` 隔离升/回退，并**补齐设置与记忆两类的运行时真实读出**（c.5 `#806` 仅核文件哈希），更新 `K5-mac.md`、`K5-mac-evidence-summary.md` 与 §9.9 | **阻断 K5-3 正式切换** |
| 3 | **`main@6fff58fe0` 上 `macOS WebKit` 门禁重跑转绿** | **任一协调者**（GitHub Actions） | 重跑 `6fff58fe0` 的 `macOS WebKit`（[`47259353896`](https://github.com/Cle0726/super-pinkie/actions/runs/47259353896) 因托管 runner 容量未获配而 `failure`），或在最终发版候选 SHA 上拿到 `completed / success` | **阻断 B2-③ 发版前最终门禁全绿** |
| 4 | **K2 升版 `2027.1.1` 双端隔离冒烟复核（`K2-5★` / `K2-6` / `M4-4★`）** | **Windows & Mac 执行者**（或协调者裁定覆盖口径） | 按 §4.2 内核升版口径，在 `2027.1.1` 新包上补跑隔离冒烟与截图（或由协调者书面确认以最新 K5-1 + K5-2 实机走查 + CI 覆盖）；注：`K2-4`（对照 npm OpenClaw 跑旧补丁）已随 `#841` K5-5 退场 | 若按 §4.2 严核，阻断 K5-3；待协调者裁定或补跑 |
| 5 | **历史未闭环通用项（`C2★` 本地全量门禁、`K0-1★` 发布 ZIP 逐文件核验、M5-5 Edge 新候选复跑、真机注册表/计划任务/launchd）** | **验收人（`review-2`） / 协调者** | 在充足磁盘环境跑一次不中断 `node tools/release-gate/run-tests.mjs` 或由验收人书面采纳主线 CI `47259353940`；决定 `K0-1★` 与 M5-5 Edge 是否在发版前补跑；真机安装器/计划任务/launchd 如仍不测需在发版说明如实保留边界 | 影响 B2-③ 门禁收口与第二次统一验收 |
| 6 | **`cle-core` 收尾切回私有 & K5-3 正式切换发版拍板** | **协调者 & 用户** | ① 整个内核计划（K6 / K7-3 等）收尾后，按用户决定（[`#805#7400416392`](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7400416392)）由协调者将 `Cle0726/cle-core` 一次性切回 `PRIVATE` 并复测私有态 `CLE_CORE_TOKEN` 拉包；② 双端新候选 K5-1 与门禁收口后，**由用户明确书面点头**再执行 K5-3 正式切换、打 release tag 与推用户更新 | **阻断 K5-3 正式切换发布**（B2-④） |

**当前对账结论**：`origin/main@6fff58fe0`（`cle-core-v2027.1.1` + `#841` K5-5 清理）的 **Windows 包身份 / 哈希、补丁同步表、`CI` 5/5、`Code health`、K5-2 Windows 装机走查**已在新候选上实证通过；但 **双端 K5-1 新候选隔离升级 / 回退与六类数据真实可读**、**Mac 新候选构建身份** 与 **`main@6fff58fe0` `macOS WebKit` 转绿**均仍为**未验 / 未收口**。**维持口径：不装机、不发版、不打 tag、不推用户更新，正式切换仍待上述缺口补齐与用户明确点头。**

### 9.9.5 Mac 侧新候选隔离升级 / 回退与六类数据复核实证（2026-12-04，`origin/main@6fff58fe` · 含 `#837` + `#841`）

> 本节为 Mac 侧对 `#837`（`cle-core-v2027.1.1`）与 `#841`（K5-5 清理旧 OpenClaw 路径、`bundle.py` `<html lang="zh-CN">` 规范化）合入后的最新候选 `origin/main@6fff58fe0f74f8e0ec701303569c2b2b9518af11` 所做的独立隔离升级 / 回退实测（执行时间：`2026-12-04T07:56:39Z`，与 Windows `#845` 的 §9.9.1–§9.9.4 互补）。**不改源码/UI/基线图、不打 tag、不发版、零触碰本机正式 App 与 `~/.openclaw`。**

#### 1) 参与复核的两个隔离构建包身份

| 角色 | 源码提交 | `build-info.json` 核验字段 | 内核包 `package.json` | 实测提供首页 `<html …>` | 归档信息 |
|---|---|---|---|---|---|
| 升级前基线 / 回退目标（c.5） | `daa27f72177d0522237005a6fce48c874f7538d4` | `core: "cle"`, `coreVersion: "2026.7.1-2-c.5"`, `coreSha256: "5b628a16…1f9b79"` | `openclaw@2026.7.1-2` | `<html … lang="en" data-pinkie-native-glass="1">` | 隔离构建 `base-app-backup.app` |
| 当前新候选（`#837`+`#841` 后） | `6fff58fe0f74f8e0ec701303569c2b2b9518af11` | `core: "cle"`, `coreVersion: "2027.1.1"`, `coreSha256: "d131a83d…2ed660b5b"` | `openclaw@2027.1.1` | `<html … lang="zh-CN" data-pinkie-native-glass="1">` | 候选 `.zip` sha256 `81bc3f9cb547ce3b23968d3f9d9a64a58374675733ec54c879e62232cd52d3a7`（`722,626,533` B） |

#### 2) 三阶段隔离流转实测（独立 `HOME` + 独立 `OPENCLAW_STATE_DIR` + 独立端口 `28789` + `poison-bin/openclaw`）

1. **阶段 1 — 基线 `c.5` 冷启建态**：`5.96s` 到达 HTTP `200`，9 插件加载就绪，6 类合成金丝雀数据经真实网关 WebSocket RPC 全部可读。
2. **阶段 2 — `.app` 原地覆盖升级至新候选 `main@6fff58fe`（`v2027.1.1`）**：沿用同一隔离状态目录，`5.71s` 到达 HTTP `200`；实测首页已带 `<html … lang="zh-CN" data-pinkie-native-glass="1">`；6 类数据经真实 RPC 全部可读且文件 SHA-256 逐字节未变；随后向每日记忆追加升级后写入标记 `K5_POST_UPGRADE_WRITE_CANARY`。
3. **阶段 3 — 覆盖回退至基线 `c.5`**：沿用升级后同一隔离状态目录，`6.00s` 到达 HTTP `200`，优雅停机 `129ms`；6 类数据与升级后写入标记 `K5_POST_UPGRADE_WRITE_CANARY` 全部完整可读、零损坏。

#### 3) 六类数据可读性与逐字节完整性表（实测 RPC + SHA-256）

| 类别 | 校验手段（真实隔离网关 RPC / 文件） | 阶段 1 基线 c.5 | 阶段 2 升级 `6fff58fe` (`2027.1.1`) | 阶段 3 回退 c.5 | 文件 SHA-256（三阶段一致） |
|---|---|---|---|---|---|
| 1. 聊天记录 | `sessions.list` + `chat.history` 查双轮金丝雀 `K5_RECHECK_CHAT_CANARY_6FFF58FE` / `K5_RECHECK_REPLY_CANARY_OK` | ✅（174ms / 105ms） | ✅（172ms / 命中） | ✅（179ms / 135ms） | `2f42d4bd…fa34d3` |
| 2. 设置 | `config.get` 查 `ui.assistant.name = K5_SETTING_CANARY_PINKIE` 与 `gateway.port = 28789` | ✅（500ms） | ✅（446ms） | ✅（380ms） | — |
| 3. 记忆 | `workspace/MEMORY.md` 金丝雀 + `workspace/memory/2026-12-04.md` 每日记忆与升级后写入标记 | ✅（基线金丝雀命中） | ✅（金丝雀命中 + 写入标记） | ✅（含升级后写入标记 `K5_POST_UPGRADE_WRITE_CANARY`） | `2e6c9081…291e9bc` |
| 4. 模型配置 | `config.get` + `models.list` 查 `k5-canary-provider/k5-canary-model` | ✅（84ms） | ✅（80ms） | ✅（131ms） | — |
| 5. 技能 | `skills.status` 查 `workspace/skills/k5-recheck-skill/SKILL.md` | ✅（147ms） | ✅（108ms） | ✅（159ms） | `cbfe81e7…ef2f23` |
| 6. 连接器 / MCP | `config.get` 查 `mcp.servers["k5-canary-mcp"]`（`K5_RECHECK_MCP_CANARY_6FFF58FE`） | ✅ | ✅ | ✅ | — |

#### 4) 正式环境零干扰核验（`formal_unchanged = true`）

- 隔离端口 `28789`：三阶段结束后已完全关闭并核验无监听进程。
- 正式网关 `127.0.0.1:18789`：复核前后 PID 均为 `786`，HTTP `200` 正常响应。
- 正式配置 `/Users/Admin/.openclaw/openclaw.json`：复核前后 `mtime=1796320436`、`size=173741` 完全一致。
- 正式应用 `/Applications/超級碧琪.app/Contents/Resources/SuperPinkie/build-info.json`：复核前后 `sha256=f369fbfff525f55d3597c7c616cd2e7731aae99bafaeca25f20d78e0bf8fca46`、`mtime=1795345559`、`size=120` 完全一致；`~/Library/LaunchAgents` 文件数维持 `31` 个零增减。
- **Mac 侧结论**：`origin/main@6fff58fe`（`cle-core-v2027.1.1`）在 Mac 隔离环境下的覆盖升级、回退与六类数据可读性复核**全部通过**；正式发版与 tag 仍待用户点头。

---

## 10. 候选身份与证据边界

**2026-12-13 15:24 UTC · [#805 A8](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7674930131)**。此时 [#939](https://github.com/Cle0726/super-pinkie/pull/939) 仍为草稿，2.5.55 的三包验收没有最终结论。以下只核对仓库文件、GitHub 发布元数据和 Actions 结果；未下载或重算安装包摘要，未在 Windows / Mac 实机补测。

### 10.1 旧版基准：三个不同的文件

[正式版 v2.5.54](https://github.com/Cle0726/super-pinkie/releases/tag/v2.5.54) 对应提交 `ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`。下表来自 [GitHub Release 的资产摘要](https://api.github.com/repos/Cle0726/super-pinkie/releases/tags/v2.5.54)，不是同名 `.sha256` 文本文件的摘要，也不是 Actions 工件外层 ZIP 的摘要。

| 正式版文件 | SHA-256 |
|---|---|
| `super-pinkie-macos-2.5.54.zip` | `b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685` |
| `super-pinkie-windows-2.5.54-portable.zip` | `89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9` |
| `super-pinkie-windows-2.5.54.exe` | `a3485685a0413a7cc8bde9ab76e2853c8fa9c8bac36ca667b9019d4df2b4ca82` |

### 10.2 主线通过了什么，候选还缺什么

| 对象 | 已核对的证据 | 适用范围 |
|---|---|---|
| 主线 [2f64b8a8](https://github.com/Cle0726/super-pinkie/commit/2f64b8a8fe5d1ab6d97a8a6067550728207f7488) · [2.5.54](https://github.com/Cle0726/super-pinkie/blob/2f64b8a8fe5d1ab6d97a8a6067550728207f7488/VERSION) | [CI](https://github.com/Cle0726/super-pinkie/actions/runs/49091570766)、[Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49091570834) 成功 | 主线源码检查，不是旧版发布提交，也不是 2.5.55 原包验收。 |
| 早一轮 2.5.55 · `bd6878d7` | [48985396080](https://github.com/Cle0726/super-pinkie/actions/runs/48985396080) 成功；[原包回执](https://github.com/Cle0726/super-pinkie/pull/939#issuecomment-7653730151) 列出 Windows、Mac 两包摘要 | 不覆盖新提交或 Windows 单文件版。随后 `8f3f0363` 的 [49061383742](https://github.com/Cle0726/super-pinkie/actions/runs/49061383742)、`07a6cf06` 的 [49093854290](https://github.com/Cle0726/super-pinkie/actions/runs/49093854290) 均失败，分开记录。 |
| #939 · [7e42aed7](https://github.com/Cle0726/super-pinkie/commit/7e42aed768f771ebfd05c1895c25d0e4c1fc829e) · [2.5.55](https://github.com/Cle0726/super-pinkie/blob/7e42aed768f771ebfd05c1895c25d0e4c1fc829e/VERSION) | [49126755817](https://github.com/Cle0726/super-pinkie/actions/runs/49126755817) 第 1 次运行中 | Mac ZIP、Windows 便携 ZIP、Windows 单文件 EXE 的最终摘要及同包验收以本轮回执为准，不从旧轮补齐。 |

[主线清单](https://github.com/Cle0726/super-pinkie/blob/2f64b8a8fe5d1ab6d97a8a6067550728207f7488/core-manifest.json) 与 [候选清单](https://github.com/Cle0726/super-pinkie/blob/7e42aed768f771ebfd05c1895c25d0e4c1fc829e/core-manifest.json) 都指定 `cle-core-v2027.1.1.tgz`，SHA-256 为 `d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b`。**这只说明指定的内核归档相同，不代表桌面包相同。** 后续核对按提交、运行编号及尝试次数、平台与包型、原包 SHA-256 对应到[迁移记录](https://github.com/Cle0726/super-pinkie/blob/7e42aed768f771ebfd05c1895c25d0e4c1fc829e/briefs/cle-core-1120/progress/K5-candidate-migration-check.md)。换包后旧记录只作对照；本表不作试用或发布结论。

**2026-12-14 UTC 补记：** 上表的[候选运行 49126755817](https://github.com/Cle0726/super-pinkie/actions/runs/49126755817) 最终失败。Windows 便携版迁移、单文件版迁移和 `windows-smoke` 均未通过，`candidate-evidence` 已跳过。后续的[Windows 单文件 EXE 复验](https://github.com/Cle0726/super-pinkie/actions/runs/49178586775)通过，不代表该轮三包验收通过。

---

## 11. 2026-12-22 增补：Windows `v2027.1.1` 隔离实测补齐与实际发版事实台账

> 本节只追加、不删改 §1–§10 历史快照。事实均于 2026-12-22 经 GitHub Release API 与 Windows 隔离实测复核。

### 11.1 Windows `K5-1★ / K5-2★`（`v2.5.54 ↔ eb663182 / v2027.1.1`）已补齐

- 已按 `review/K5.md` §2.3 完成 Windows 端 `v2.5.54` 官方便携包（`89f68cd9...`）↔ 全绿主线 CI [`50982594579`](https://github.com/Cle0726/super-pinkie/actions/runs/50982594579) `super-pinkie-windows` 产物（artifact `17516573527`，`eb663182`，SHA-256 `0b49b41a...`，`core=cle / coreVersion=2027.1.1 / coreSha256=d131a83d...`）三阶段隔离升级/回退实测。
- 关键结果：`backup-current.py --yes` / `install-cle.py --yes` / `restore.py --yes` 及两阶段 4/4 `setup.py` 全 `rc=0`；6 类合成数据三阶段运行时真实读出完全一致（`all_reads_equal=true`）；10 个非配置用户文件三阶段逐字节一致，`openclaw.json` 升级后仅新增 `/session/reset/mode = "idle"`，回退后 11 个文件全部与升级前逐字节一致（`rollback_hashes_equal_s1=true`）；C4 正式环境快照开工/收工一致（`c4_unchanged=true`）；`build_channel_test.py` + `cle_pkg_win_test.py` **19/19 OK**。详 [K5-win.md](K5-win.md) 与 [K5-win-evidence-summary.md](K5-win-evidence-summary.md)。

### 11.2 正式发版台账核实（修正早期「仍停在 v2.5.54」表述）

经 GitHub Releases API 实查，`Cle0726/super-pinkie` 已发布两版基于 `cle-core-v2027.1.1` 的正式版：

| 版本 | 发布时间（UTC） | Tag 对象 SHA | 关键资产 SHA-256 | 说明 |
|---|---|---|---|---|
| [`v2.5.55`](https://github.com/Cle0726/super-pinkie/releases/tag/v2.5.55) | `2026-12-16T17:52:04Z` | `eb66f8553f6abb996554bb9211f908241a0e0be4` | Win 便携 `7bd32f18...`、Win EXE `952835b0...`、Mac `8875a6f4...` | C.le. 工作底座切换正式版（「碧琪换上了自己的工作底座」） |
| [`v2.5.56`](https://github.com/Cle0726/super-pinkie/releases/tag/v2.5.56) | `2026-12-20T16:18:40Z` | `4a660086dfad2f9f9023303c4753596871ef12ba` | Win 便携 `e3a90358...`、Win EXE `ecddbe60...`、Mac `cfcb82b6...` | 当前最新正式版 |

`Cle0726/cle-core` 最新 Release 仍为 `cle-core-v2027.1.1`（`2026-12-03T16:52:32Z`，tag 提交 `2ad29481`），仓库当前仍为 `public`（按用户 2026-12-04 决定延后至全计划收尾一次性转回私有）。

### 11.3 K5 仍未闭环项（如实保留，不代签）

1. **Mac `K5-1★ / K5-2★` `v2027.1.1` 逐 key diff 缺口**：PR [`#876`](https://github.com/Cle0726/super-pinkie/pull/876) 已于 `2026-12-07` 合入（`ccddfdb3`），但其 §18/§20 如实记录 `openclaw.json` 在 `v2027.1.1` 升级/回退后的逐 key 归一化 diff 未归档，且设置/记忆未在该脚本内直测 RPC（仅靠 `#850` §9.9.5 旁证）；待 Mac 侧按需补齐或由 `UNIFIED-REVIEW-2.md` 最终裁定。
2. **`K1-1★` 仓库收尾转私有**：待全计划（K6/K7/K8）最终收尾时一次性将 `Cle0726/cle-core` 切回 `PRIVATE` 并复跑私有态 `CLE_CORE_TOKEN` 拉包 CI。
3. **`K5-6★` 历史失效补丁引用收尾**：原 3 处非主路径脚本中 2 处（`tools/work-panel/markdown-acceptance.mjs`、`tools/claude-deploy/prepare-work-first-completion.py`）已不再引用已删补丁；仅余 `tools/work-panel/build-markdown-preview.mjs` 一处（待 Mac Swift 迁移后处理）。
4. **`UNIFIED-REVIEW-1.md` 改签与 `UNIFIED-REVIEW-2.md` 终审**：归 `summary` 组于全计划统一验收统一裁定。

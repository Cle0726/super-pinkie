# K5 · Mac 升级 / 回退实测（tools/cle-pkg-mac）

## 最新状态（2026-12-23，Item #10 · #876 逐 key diff 补证）

**K5-1 Mac `v2027.1.1` 的 `openclaw.json` 哈希变化已补齐结构归因证据**：2026-12-07 原始隔离实测的逐 key diff 未留档；2026-12-23 Mac 本机按同等合成种子与同提交的 4 个 `setup.py` 在 `sandbox-exec` 下独立复现，确认唯一新增 `/session/reset/mode = "idle"`，删除键 0、已有键值变化 0。当前 Product main `32a8fef0` 对照结果同型。原始 `after == restored` 的 SHA-256 完全一致，支持本轮网关运行／回退前后无持久配置改写；回退按设计保留该兼容字段。

- 原始脚本的两处数据一致性 fail（同一文件分别归于 4-models/6-connectors）和真实路径指纹 fail 保留原文；不将复现哈希冒充原档哈希。
- 逐路径 diff、原始完整哈希、复现哈希前缀与隔离边界见下方 2026-12-23 补证节及 [证据摘要 §21](K5-mac-evidence-summary.md#21-2026-12-23--876-openclawjson-逐-key-diff-补证)。
- 本次只归档 Mac 提供的合成种子复现证据，不重新运行网关、安装/回退、正式 App 或真机 launchd；K5-3★ 用户 3 天试用／免除仍待用户确认，不作正式验收签字。

以下 2026-12-07 顶栏及全部既有章节为当时记录，原文保留；本次补证不回填或改写历史结果。

## 最新状态（2026-12-07，[v2027-1-1-evidence] · v2027.1.1）

**K5-1 Mac 隔离升级 / 回退在「真实正式版 `v2.5.54` ↔ 真实 `cle-core-v2027.1.1` 新包（`aa2924e5`）」上本轮实测，存在一项未闭环记录**；`c.3`/`c.4`/`c.5` 的全部历史记录原样保留在下方。

- 新包：`super-pinkie origin/main@aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff` 用 `PINKIE_CORE=cle` + `cle-core-v2027.1.1` 隔离构建，`build-info.json` 带 `guard=false` / `channel=dev` / `core=cle` / `coreVersion=2027.1.1` / `coreSha256=d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b`；源 tgz sha256 复核一致；`pinkie-patches` 补丁数 0。
- 旧包：GitHub Release 正式版 `v2.5.54`，`guard=true`、`channel=release`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`，**无 `core` 字段**。
- `install-cle --yes`、`restore --yes` 均一次通过：`install.log` 记「已装 version=2.5.54 core=cle coreVersion=2027.1.1」；回退后 App 为「version=2.5.54 core=<无>」，身份正确恢复。
- 6 类用户数据中，`1-chat`/`2-settings`/`3-memory`/`5-skills`（共 14 文件）三阶段逐字节一致；8 项网关 RPC 读出三阶段 MD5 一致（均为 `fa524f9671db4d77818f617866be313f`）；但 `4-models`/`6-connectors`（同指向 `home/.openclaw/openclaw.json`）脚本判定「升级后数据一致」「回退后数据一致」均为 **fail**——本轮未归档逐 key diff，只能证明语义字段与网关读出三阶段一致、回退后文件与升级后文件逐字节相同，**不能证明该文件哈希变化仅是无害的架构默认字段**，如实记为缺口（详见 `K5-mac-evidence-summary.md` 第 18 节）。
- 「真实路径零写入」脚本判定同样为 fail，已排查为宿主活跃服务（生产日志、freeze-watch 采样、stats-sync）在测试窗口内的正常增长，隔离根字符串在宿主日志命中为 0；C4 正式环境只读复核（`build-info.json`、`openclaw.json` 元数据、`LaunchAgents` 计数、18789 监听）开工收工一致（详见 `K5-mac-evidence-summary.md` 第 19 节）。
- 详细记录见 `K5-mac-evidence-summary.md` 第 16–20 节；脱敏证据归档 `<USER_HOME>/pinkie-mac/reports/k5-v2027-1-1-evidence/`（隔离根 `/private/tmp/pk-k5-v2027-1-1` 跑完已清理）。
- 范围：只做 K5 第 1 步；**未发版、未打 tag、未推用户更新**；K5 第 2、3 步与 K6 等用户点头；真机 launchd、Windows 未测；本轮 `openclaw.json` 逐 key diff 缺口建议下一轮补齐。

## 历史状态（2026-12-02，[mk16-evidence] · c.5）

**K5-1 Mac 隔离升级 / 回退在「真实正式版 `v2.5.54` ↔ 真实 `cle-core-v2026.7.1-2-c.5` 新包（`b2ac1dbc`）」上实测通过**；`c.3`（2026-11-27）与 `c.4`（`#785`，2026-12-01）的全部历史记录原样保留在下方。

- 新包：`super-pinkie origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`（含 `#795` c.5 与 `#797` MK13 语法快照防线）用 `PINKIE_CORE=cle` + `cle-core-v2026.7.1-2-c.5` 隔离构建，`build-info.json` 带 `core=cle` / `coreVersion=2026.7.1-2-c.5` / `coreSha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79` / `commit=b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`。
- 旧包：GitHub Release 正式版 `v2.5.54`，`channel=release`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`、**无 `core` 字段**；归档 zip sha256 `b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685`（本机复核一致）。
- **`core=cle` 放行规则再次实测**：`install-cle.sh --yes`、`restore.sh --yes` 都没有设 `CLE_EXPECT_CHANNEL`，各自一次通过（`install.log`：「有 core 字段要 core=cle；老包要 channel=cle」）。
- 6 类用户数据：升级前 = 升级 `c.5` 后 = 回退 `v2.5.54` 后；隔离网关 8 项读出三阶段逐字节一致（`gw-{before,after,restored}.json` md5 全同 `fa524f9671db4d77818f617866be313f`）；唯一文件哈希差异是 `home/.openclaw/openclaw.json` 的**单处**架构默认字段新增 `/session/reset/mode = "idle"`（见下文 §3，用户数据零丢失）。
- 详细三阶段「文件在 vs 程序读得到」对照见下文「2026-12-02 · c.5」节与 `K5-mac-evidence-summary.md` 第 11 节；脱敏证据归档 `/Users/Admin/pinkie-mac/reports/mk16-c5-evidence/`（隔离根 `/private/tmp/pk-k5-mk16-c5` 跑完已清理，释放约 5.5 GB）。
- 范围：只做 K5 第 1 步；**未发版、未打 tag、未推用户更新**；K5 第 2、3 步与 K6 等用户点头；真机 launchd 仍未测。

## 历史状态（2026-12-01，[mk7-evidence] · c.4）

**K5-1 Mac 隔离升级 / 回退在「真实正式版 `v2.5.54` ↔ 真实 `cle-core-v2026.7.1-2-c.4` 新包」上实测通过**，2026-11-27 的 `c.3` 记录（下文「接力卡」起）原样保留作历史。

- 新包：`super-pinkie main@c30281334da0cc8c4ee5c4678ab1f72232531a81`（`#782` 合入后）用 `PINKIE_CORE=cle` + `cle-core-v2026.7.1-2-c.4` 本地隔离构建，`build-info.json` 带 `core=cle` / `coreVersion=2026.7.1-2-c.4` / `coreSha256=638814fedd23b4bbabf4210a4cd2cf62c61dc692aeae0e26627b3f17a43c57a8`。
- 旧包：GitHub Release 正式版 `v2.5.54`，`channel=release`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`、**无 `core` 字段**；zip sha256 `b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685`（本机对归档 zip 复核一致）。
- **首次实测新 `build-info.json` 的 `core=cle` 放行规则**：`install-cle.sh --yes`、`restore.sh --yes` 都没有设 `CLE_EXPECT_CHANNEL`，各自一次通过（`install.log` 里规则显示「有 core 字段要 core=cle；老包要 channel=cle」）。
- 6 类用户数据：升级前 = 升级 `c.4` 后 = 回退 `v2.5.54` 后；隔离网关 8 项读出三阶段逐字节一致；唯一文件哈希差异是 `home/.openclaw/openclaw.json` 的架构默认字段（见下文第 3 条，语义零丢失）。
- 详细数据见 `K5-mac-evidence-summary.md` 第 6 节；原始证据归档在 `/Users/Admin/pinkie-mac/reports/mk7-c4-evidence/`（隔离根 `/Users/Admin/pinkie-mac/k5-baseline/k5-run-c4` 跑完已清理）。
- 范围：只做 K5 第 1 步；**未发版、未打 tag、未推用户更新**；K5 第 2、3 步与 K6 等用户点头；真机 launchd 仍未测。

## 接力卡（最后更新：2026-11-27 13:20 -08:00，Claude @ Mac wt-macdev1-k5）

- 状态：Mac 隔离环境里 `backup-current.sh` → `install-cle.sh` → `restore.sh` 全流程跑通，6 类资产在升级后、回退后都和升级前一致。两份包装的内核不同（cle@2026.7.1-2-c.3 对 openclaw@2026.7.1-2，见「要先说清的限制」第 1 条），换内核后 6 类资产仍可读。**缺口是 build-info.json 不记内核，脚本只能靠 `CLE_EXPECT_CHANNEL=dev` 放行；本分支已补 build.sh 写 core 字段、cle-pkg-mac 认 core=cle，需要用新 build.sh 打出的包再跑一次才算 K5-1/K5-2 的正式结论。**
- 分支：`mac/k5-mac-upgrade-rollback`（基于 `origin/main` `62760668`），本文件、证据摘要 `K5-mac-evidence-summary.md` 与代码修复一起提交（draft PR）；788KB 原始证据 `K5-mac-evidence/` 只留本机。
- 依据：`ACCEPTANCE.md` K5-1、K5-2。
- 隔离根：`/private/tmp/pk-k5-20261127T160257Z`（跑完已清理，关键证据摘要见本文件和 `K5-mac-evidence-summary.md`）。
- 待用户决定：见末尾「待决定」。

## 隔离做法

- 一切都在 `$R=/private/tmp/pk-k5-20261127T160257Z` 下：`Applications/`（隔离 App）、`home/`（隔离 HOME，含 `.openclaw`）、`state/`、`cache/`、`logs/`、`snap/`、`backups/`、`LaunchAgents/`（空）。
- 脚本经 `$R/cle-run.sh` 调用，导出 `HOME`、`CLE_ISO_ROOT`、`CLE_APP_DIR`、`CLE_BACKUP_DIR`、`CLE_AGENTS_DIR`、`CLE_PKG`；`launchctl`/`pgrep`/`codesign` 换成桩（`fake-launchctl` 只记日志；`fake-pgrep` 恒报「没在运行」；`fake-codesign` 只放行 `--verify`，转给真 `/usr/bin/codesign`）。`lib.sh` 的 `cle_guard_path` / `cle_guard_tool` 确认了所有路径都在隔离根下、没用真命令。
- 隔离网关端口 51038（随机，≠18789），`HOME` / `OPENCLAW_STATE_DIR` / `PINKIE_STATE_ROOT` 全在 `$R` 下。没碰真实 `/Applications/超級碧琪.app`、`~/.openclaw`、`~/Library/LaunchAgents`、`launchctl`、18789。
- 资产由 `seed-assets.py` 合成（不复制任何真实数据）：
  - 1 聊天：`agent:main:dashboard:k5a`「K5 会话甲」、`k5b`「K5 会话乙」，各 3 轮（6 条）
  - 2 设置：`state/sessions/prefs.json`、`session-titles.json`
  - 3 记忆：`USER.md`、`MEMORY.md`、`memory/2026-11-27.md`
  - 4 模型：provider `k5fake`（`http://127.0.0.1:9/v1`，假 key），模型 `k5-model-a`/`k5-model-b`，默认 `k5fake/k5-model-a`
  - 5 技能：`skills/k5-probe`、`pinkie-skills/k5-extra`（extraDirs）
  - 6 连接器：`k5-http`（streamable-http，启用）、`k5-local`（stdio `/usr/bin/true`，停用）

## 两种核对方式

1. 文件快照 `snap.py <label>`：6 类资产的文件清单 + sha256 + 关键字段。
2. 网关读出 `probe.py <label>`：起隔离网关，并行调 `pinkie.connectors.list`、`pinkie.modelSetup.list`、`sessions.list`、`chat.history`（k5a/k5b）、`pinkie.usage.get`、`skills list --json`、`plugins list --enabled --json`，摘要成 `<label>-gw.json`。

## 过程与结果

| 步骤 | 命令 | 结果 |
|---|---|---|
| 备份 | `backup-current.sh --yes` | exit 0，`backups/20261127-084324`（manifest：app.present=1、version 2.5.54、channel dev、commit 6276…、5 个 plist 都是 0） |
| 拒装证据 | `install-cle.sh`（默认期望 channel=cle） | 拒装：包的 channel 是 `dev`，不是 `cle`（`logs/install-cle-noexpect-dry.log`） |
| 升级 | `CLE_EXPECT_CHANNEL=dev install-cle.sh --yes` | exit 0；旧 App 改名 `超級碧琪.app.cle-replaced-20261127-085601`；新 App 与 `dist-cle` 包 `diff -rq` 一致；codesign 调了 1 次 `--verify --deep`，launchctl 0 次 |
| 重装插件 | 4 个 `setup.py` | 全部 exit 0 |
| 升级后核对 | `snap.py after` / `probe.py after` | 文件快照除 label 外完全一致；网关读出 9 项全部 same |
| 回退计划 | `restore.sh` | exit 2，只列计划：现装 App 挪走、`cle-replaced` 那份改名回来（指纹和备份相同）、5 个 plist 都跳过 |
| 回退 | `restore.sh --yes` | exit 0；`Applications/` 只剩 `超級碧琪.app`，inode 101308791 = 原 `cle-replaced` 那份；升级装的 App（inode 101639057）挪到 `after-install/20261127-090146/app`；还原后 App 与备份里的 App `diff -rq` 一致；launchctl 0 次 |
| 回退后核对 | `snap.py restored` / `probe.py restored`（用还原后的 App 起网关） | 文件快照 fields/files 都 same；网关读出 9 项全部 same |

网关读出（升级前 = 升级后 = 回退后）：

- 1-chat：2 个会话，k5a 6 条、k5b 6 条
- 4-models：`k5fake`，hasKey=true，`[k5-model-a, K5 Model A]`、`[k5-model-b, K5 Model B]`；defaultModel `k5fake/k5-model-a`
- 5-skills：`[k5-extra, k5-probe]`
- 6-connectors：`k5-http`（url `http://127.0.0.1:9/mcp`，streamable-http，enabled true）、`k5-local`（command `/usr/bin/true`，stdio，enabled false）
- plugins：`pinkie-first-person-renderer`、`pinkie-mode-architecture`、`pinkie-project-scope`
- usage-ok：true
- 2-settings、3-memory 网关没有读接口，靠文件快照（sha256 全同）

证据里扫过网关令牌和假 provider key，均无命中。

## 要先说清的限制

1. **两份包内核不同，但 build-info 不记内核**（此条已更正：之前写成「同一份内核」是错的）。
   - 构建日志证实内核不同：`build-cle.log:10` 装的是 `cle@2026.7.1-2-c.3`（sha256 `4418ab09…ce59f`），`build-openclaw.log:15` 装的是 `openclaw@2026.7.1-2`（sha256 null）；两份日志都以 `build exit=0` 结尾。文件数 44811 对 44805。
   - 真正的缺口：build.sh 生成 build-info.json 只写 guard/channel/version/commit，两份包 build-info 完全一样（channel `dev`、2.5.54、commit `62760668508d30dc8283cc1d70c0698aef2776ac`、sha 前缀 `a455a667e94c6dbf`）。所以 `install-cle.sh` 只能用 `CLE_EXPECT_CHANNEL=dev` 装，`installs.tsv` 新旧指纹都是 `4242819991-120`。
   - 本分支的修复：build.sh 截取 `manifest.mjs install` 最后一行，在 build-info.json 里追加 `core` / `coreVersion` / `coreSha256`（`GUARD_CHANNEL` 与原四字段不变，channel 仍只有 dev / release 给 guard.mjs 用）；cle-pkg-mac 见到 core 字段默认只要求 core=cle，显式设 `CLE_EXPECT_CHANNEL` 才另核 channel；没有 core 字段的老包照旧要求 channel=cle。
   - 本次实测资产结论成立；K5-1/K5-2 正式结论要用新 build.sh 打出的包（build-info 带 core=cle、不需要 `CLE_EXPECT_CHANNEL`）再跑一次。
2. LaunchAgents 路径：本次隔离实测里 5 个 plist 都不存在，`restore_plist` / `restore_plist_away` 走「跳过」分支，launchctl 0 次。已在 `tests/cle_pkg_mac_test.py` 用假 plist + 假 launchctl 补单测：`test_core_pkg_with_launch_agents_and_bootstrap_failure` 覆盖 core=cle 包 + 放回 plist + 挪走多出的 plist + bootstrap 失败提示分支（原 `test_full_cycle_backup_install_restore` 已覆盖 bootout/bootstrap 正常路径）。真机 launchd 仍没测。
3. 没有截图（K5-1 写「逐项截图或贴出数据对比」，这里只有数据对比）。
4. Windows 没测（K5-1 要求 Mac 和 Windows 各一次）。

## 顺带发现

- **隔离漏点**：隔离网关的日志写进了共享的 `/tmp/openclaw/openclaw-2026-11-27.log`（网关启动日志里写着 `log file: /tmp/openclaw/...`），该文件里有 105 行带隔离根路径。日志目录没跟 `HOME`/`OPENCLAW_STATE_DIR` 走，以后的隔离脚本要另设日志目录。共享日志没删。
- **modelSetup 对 input 做了规范化**：种子里 `k5-model-a` 的 `input` 只有 `["text"]`，`pinkie.modelSetup.list` 读出来是 `["text","image"]`、`vision: true`。升级前后、回退后一致，不是回归，但「模型配置原样保留」要以文件快照为准。
- **偶发 exit 1**：有一轮 probe 8 个调用全部 exit 1、输出为空，单独调用正常；加了 stderr 记录后重跑全部正常、stderr 为空，没复现。疑似和同时进行的其他调用冲突。
- probe 早期问题（已在脚本里解决，非产品问题）：CLI 冷启动慢，串行调用会超时 → 改并行、单次 300 秒；`iso-gateway.py cli` 截断 stdout 到 6000 字符导致 skills/plugins JSON 解析失败 → `K5_FULL=1` 输出全文。

## 待决定（2026-11-27 旧记录，已解决项见下）

1. 用新 build.sh 打出带 core=cle 的 Mac 包，由谁、什么时候打，用来重跑 K5-1/K5-2。（**2026-12-01 已完成**：见下节。）
2. 是否给隔离脚本补「日志目录也隔离」（例如设 OpenClaw 日志目录到 `$R/logs`）。（**2026-12-01 已落实**：新隔离脚本把 `logging.file` 指到隔离根，三次网关日志都落在 `<隔离根>/logs/openclaw-gateway.log`，不再写 `/tmp/openclaw`。）

---

# 2026-12-01 · K5-1 Mac 实测：正式版 v2.5.54 ↔ 真实 cle-core-v2026.7.1-2-c.4（[mk7-evidence]）

本节为追加记录；上文 2026-11-27 的 `c.3` 数据与 sha256 原样保留，未删改。原始证据归档：`/Users/Admin/pinkie-mac/reports/mk7-c4-evidence/`（`report.md`、`summary.json`、`results.tsv`、各日志与 `snap/`）。隔离根 `/Users/Admin/pinkie-mac/k5-baseline/k5-run-c4`（跑完已清理）。时间窗口 2026-12-01 12:10–12:12 -08:00。

## 1. 旧包 / 新包身份

| 项 | 旧包（升级前 / 回退后） | 新包（升级目标） |
|---|---|---|
| 来源 | GitHub Release 正式版 `v2.5.54`（macOS zip `super-pinkie-macos-2.5.54.zip`，703,641,094 字节，sha256 `b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685`，本机对归档 zip 复核一致） | `super-pinkie main@c30281334da0cc8c4ee5c4678ab1f72232531a81`（合入 `#782` 后）用 `PINKIE_CORE=cle` + `cle-core-v2026.7.1-2-c.4` 本地隔离构建（`desktop/macos/build.sh`） |
| build-info.json | `guard=true`、`channel=release`、`version=2.5.54`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`、**无 `core` 字段** | `guard=false`、`channel=dev`、`version=2.5.54`、`commit=c30281334da0cc8c4ee5c4678ab1f72232531a81`、`core=cle`、`coreVersion=2026.7.1-2-c.4`、`coreSha256=638814fedd23b4bbabf4210a4cd2cf62c61dc692aeae0e26627b3f17a43c57a8` |

- c.4 压缩包与 `core-manifest.json` 的 sha256 一致（`638814…c57a8`）；构建日志 `manifest.mjs install` 输出 `{"core":"cle","version":"2026.7.1-2-c.4","node":"24.20.0","sha256":"638814…c57a8",…}`。
- **首次实测新 `build-info.json` 的 `core=cle` 放行规则**：`install-cle.sh --yes` 与 `restore.sh --yes` 都没有设 `CLE_EXPECT_CHANNEL`，各一次通过（`install.log` 规则行：「有 core 字段要 core=cle；老包要 channel=cle」）。上一轮 `c.3` 需要 `CLE_EXPECT_CHANNEL=dev` 兜底的缺口至此关闭。
- 构建日志（`build-c4-mac.log`）：23 条 `migrated … already in cle-core source, skipped`（22 个补丁 + `apply-pinkie-managed-skills.mjs`）；`apply-computer-v2.mjs` 打印 `error: no computer-tool chunk found` / `warning: Computer Use v2 patch skipped`（该运行时无对应 chunk，构建继续）；`shared UI install/check OK: 287 entries, 1777 resources`；`Mac mode plugin fresh-install import OK`；`{"stamped":17}`；`codesign` 重新签名通过（ad-hoc）。

## 2. 过程与结果（`results.tsv` / `report.md` 原文）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 种子数据（6 类） | ok | 聊天 2 会话×6 条、设置 2 份、记忆 7 文件、模型 `k5fake`、技能 2、连接器 2 |
| 插件安装（升级前） | ok | 4 个 `setup.py` |
| 升级前快照 + 网关读出 | ok | `snap/before.json` / `before-gw.json` |
| `backup-current.sh --yes` | ok | `backups/20261201-121039`；manifest `app.version=2.5.54`、`channel=release`、`commit=ca183547…`，5 个 plist 都不存在 |
| `install-cle.sh --yes` | ok | 装 `staging/超級碧琪.app`；旧 App 改名 `超級碧琪.app.cle-replaced-20261201-121111`；`codesign --verify --deep` 走 fake-codesign 转真 codesign |
| 升级后 build-info `core=cle` | ok | `coreVersion=2026.7.1-2-c.4`、`coreSha256=638814…c57a8` |
| 插件安装（升级后） | ok | 4 个 `setup.py` |
| K5-1 升级后数据一致 | **fail（见 §3 归因）** | `logs/compare-before-after.log`：2 处，均为同一文件 `openclaw.json` |
| `restore.sh --yes` | ok | 现装 App 挪到 `after-install/20261201-121149/app`，`cle-replaced` 那份改名回来；5 个 plist 均「跳过」 |
| 回退后 App 是原正式版 | ok | `version=2.5.54 core=<无>` |
| K5-2 回退后数据一致 | **fail（同一处归因）** | `logs/compare-before-restored.log`：2 处，均为 `openclaw.json` |
| 隔离 LaunchAgents | ok | 隔离目录为空 |
| launchctl 全走假命令 | ok | fake-launchctl 调用 0 次 |
| 网关日志路径隔离 | ok | `log file: /Users/Admin/pinkie-mac/k5-baseline/k5-run-c4/logs/openclaw-gateway.log` |
| 隔离日志文件已生成 | ok | 同上文件，95,472 字节 |
| 真实路径零写入 | **fail（见 §5 归因）** | `logs/real-paths.diff` 有变化 |
| 隔离进程已清理 | ok | 隔离根下无残留进程 |

## 3. 6 类用户数据对比（升级前 vs 升级 c.4 后 vs 回退 v2.5.54 后）

**隔离网关 8 项实时读出**（`snap/{before,after,restored}-gw.json`，三份文件 md5 均为 `fa524f9671db4d77818f617866be313f`，`cmp` 逐字节一致）：

- 聊天：`agent:main:dashboard:k5a`「K5 会话甲」6 条、`k5b`「K5 会话乙」6 条；
- 模型：`k5fake`（baseUrl `http://127.0.0.1:9/v1`，hasKey=true，`k5-model-a`/K5 Model A、`k5-model-b`/K5 Model B），默认 `k5fake/k5-model-a`；
- 连接器：`k5-http`（`http://127.0.0.1:9/mcp`，streamable-http，enabled=true）、`k5-local`（`/usr/bin/true`，stdio，enabled=false）；
- 技能：`[k5-extra, k5-probe]`；插件 id：`[pinkie-first-person-renderer, pinkie-mode-architecture, pinkie-project-scope]`；`usage-ok=true`。

**语义字段快照**（`snap/*.json` 的 `fields`：聊天、设置 prefs/session-titles、模型 provider 与默认模型、连接器、网关端口 64786 与隔离日志路径、authSha）：三阶段完全相同（程序比对 `True`）。

**文件 SHA-256**（`snap/*.json` 的 `files`）：

| 类别 | 文件数 | 三阶段一致性 |
|---|---|---|
| 1-聊天 | 3 | 100% 逐字节一致 |
| 2-设置 | 2 | 100% 逐字节一致 |
| 3-记忆 | 7 | 100% 逐字节一致 |
| 5-技能 | 2 | 100% 逐字节一致 |
| 4-模型 / 6-连接器 | 各 1（都指 `home/.openclaw/openclaw.json`） | 升级后与回退后都是 `c5b5fbef…`；升级前 `b96e8f88…`（唯一差异，见下） |

`after.json` vs `restored.json`：全部 6 类文件 100% 逐字节一致（程序比对 `True`）。

**唯一文件哈希差异的诚实归因**：`home/.openclaw/openclaw.json` 在升级后由新包的 `mode-architecture/setup.py` 重写，`b96e8f884f713053203d0841a1003ace66b35de674f947f03d002815143fba47` → `c5b5fbef731483f26f61d5f88a493dfd6da14d11ad6f75738cc27eb7d3ecb954`。为核实原因，用同一份种子配置在临时 HOME 分别重跑「v2.5.54 包内 4 个 `setup.py`」与「c3028133 仓库 4 个 `setup.py`」，归一化后**只差两处**：新增 `session.reset = {"mode":"idle"}`（K7 防凌晨 4 点重置会话）与 `plugins.allow` / `skills.load.paths` 里 `pinkie-project-scope` 排到 `pinkie-mode-architecture` 之前。`roles` agent 与 `midTurnPrecheck`/`postIndexSync` 在 v2.5.54 包内 `setup.py` 里**本来就有**（grep 命中且重跑复现），不是本次新增；早前把差异归因于这两项的说法据此更正。用户的 `models`（provider `k5fake`、两个模型、apiKey 未变）、`agents.defaults.model`（primary `k5fake/k5-model-a`，fallback `k5-model-b`）、`mcp.servers` 两个连接器、`gateway`（端口 64786、auth）、`logging.file` 全部零丢失；三阶段语义字段与网关读出全同。因此 `compare` 脚本记的 2 处 fail 是同一文件被 4-models/6-connectors 两个类别各记一次，属可解释的架构默认字段新增，不是用户数据丢失。

**K4 显示名实证**：`install-plugins.log` 升级前一轮打印「CLE Kk 模式隔离记忆…已安装」，升级后一轮打印「C.le. 模式隔离记忆…已安装」；网关 `plugins` 原始元数据里插件名也由「CLE Kk · C.le. 执行控制层」变为「C.le. 执行控制层」，并新增 `pinkie_engine_task`、`pinkie_whiteboard` 两个工具契约。扩展装在用户 HOME 的 `extensions/`，回退 App 不会回退扩展，所以回退后原始插件元数据与升级后相同；网关摘要里的插件 id 列表三阶段仍一致。另：`sessions.list` 原始输出仅 `ts` 时间戳不同（探活时刻），摘要字段不受影响。

## 4. 隔离与零主机泄漏

- 三次网关（before/after/restored）都在 `sandbox-exec` 下首次拉起，日志里没有「改用无 sandbox 重试」记录。策略 `deny file-write*` 覆盖 `/tmp/openclaw`、`/private/tmp/openclaw`、`~/.openclaw`、`~/Library/Application Support/SuperPinkie`、`~/Library/LaunchAgents`、`/Applications`、`/Library/LaunchAgents`。
- 隔离端口 64786（随机，≠18789）；`HOME`/`OPENCLAW_STATE_DIR`/`OPENCLAW_CONFIG_PATH`/`PINKIE_STATE_ROOT`/`TMPDIR`/`XDG_*` 全在隔离根；`launchctl`/`pgrep`/`codesign` 为假命令（`codesign` 只放行 `--verify`）。
- 网关日志严格写隔离路径 `<隔离根>/logs/openclaw-gateway.log`（95,472 字节），三次 `log file:` 行都指向它。
- 宿主复查（本次已复核）：`/tmp/openclaw/openclaw-2026-12-01.log` 中 `k5-run-c4` 命中 **0**、`k5-baseline` 命中 **0**；`/Applications/超級碧琪.app`、`~/Library/LaunchAgents`、`~/.openclaw/openclaw.json` 的 mtime 分别停在 2026-11-30 16:30:19、23:10:12、16:30:58，均早于本次 12:10–12:12 运行窗口，即零写入。
- **诚实说明 `真实路径零写入=fail`**：归档证据里没有 `real-paths.diff` 原文（隔离根已清理），只有 `results.tsv`/`report.md` 的判定。指纹变化来自本机正在运行的生产碧琪网关（PID 73016，12-01 00:28:55 起监听 18789）与其 freeze-watch 对宿主 `/tmp/openclaw` 日志、`~/.openclaw/freeze-watch`、`~/.openclaw/logs/laolao-stats-sync.log`、`~/.openclaw/state/openclaw.sqlite-wal` 的常规写入，不是隔离进程写入（隔离路径命中为 0）。生产网关全程未被打扰。

## 5. 执行者的决定（MK7 隔离脚本的工程修正）

1. **旧包 Python 回退**：`install_plugins()` 先用包内 `runtime/python/bin/python3`，不可执行或 `import sys` 失败时回退 `/usr/bin/python3`。真实 `v2.5.54` 官包的 Python 3.12 在本机缺系统框架，直接调用会失败；回退后 4 个 `setup.py` 两轮都 exit 0。
2. **新包先暂存进隔离根**：把 `--new-app` `ditto` 到 `<隔离根>/staging/超級碧琪.app` 再交给 `install-cle.sh`，避免直接对构建目录动手，并让 `CLE_ISO_ROOT` 守卫覆盖安装包路径。
3. **先 seed 后 install_plugins**：先写种子 `openclaw.json`（含 `logging.file` 指隔离根），再装 4 个插件，保证升级前网关看到的是「用户数据 + 已装插件」的真实状态，快照与读出才有意义。
4. **零泄漏实证方式**：保留宿主生产网关（18789）不动，用 `sandbox-exec` 拒绝写真实路径，跑完用 `grep -c` 查宿主日志（`k5-run-c4`=0）并核对真实路径 mtime，比「停掉生产网关再测」更贴近用户现场。

## 6. 范围与未做项

- 本次只做 **K5 第 1 步**（Mac 隔离升级 / 回退实测）：**未发版、未打 tag、未推用户更新**。
- K5 第 2、3 步（测试版、切换默认正式版）与 K6 不在本次范围，等用户点头。
- 真机 launchd 未测：隔离环境用 `fake-launchctl`（调用 0 次），备份/回退时 5 个 plist 都不存在，走「跳过」分支。
- 没有截图，只有数据对比（K5-1 允许「逐项截图或贴出数据对比」）。
- Windows 侧未测。

---

# 2026-12-02 · K5-1 Mac 实测：正式版 v2.5.54 ↔ 真实 cle-core-v2026.7.1-2-c.5（`b2ac1dbc`，[mk16-evidence]）

本节为追加记录；上文 2026-11-27 的 `c.3` 与 2026-12-01 的 `c.4` 数据与 sha256 原样保留，未删改。脱敏证据归档：`/Users/Admin/pinkie-mac/reports/mk16-c5-evidence/`（`report.md`、`summary.json`、`results.tsv`、`snap-*.json`、`gw-*.json`、`compare-*`、`real-paths.diff`、`build-info-compare.txt`、`openclaw-json-normalized-diff.txt` 等）。隔离根 `/private/tmp/pk-k5-mk16-c5`（跑完已清理，释放约 5.5 GB）。运行窗口 2026-12-01 22:40–22:45 -08:00。执行者：MK16（`#805` A1 · Mac，分支 `mac/mk16-k5-mac-c5`）。

## 1. 旧包 / 新包身份

| 项 | 旧包（升级前 / 回退后） | 新包（升级目标） |
|---|---|---|
| 来源 | GitHub Release 正式版 `v2.5.54`（macOS zip `super-pinkie-macos-2.5.54.zip`，sha256 `b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685`，本机复核一致；`codesign --verify --deep --strict` 通过） | `super-pinkie origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`（含 `#795` c.5 与 `#797` MK13 语法快照防线）用 `PINKIE_CORE=cle` + `cle-core-v2026.7.1-2-c.5` 隔离构建（`codesign --verify --deep --strict` 通过） |
| build-info.json | `guard=true`、`channel=release`、`version=2.5.54`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`、**无 `core` 字段** | `guard=false`、`channel=dev`、`version=2.5.54`、`commit=b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`、`core=cle`、`coreVersion=2026.7.1-2-c.5`、`coreSha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79` |

- **c.5 源 tgz 与 `build-info.coreSha256` 一致**：`cle-core-v2026.7.1-2-c.5.tgz` 实测 sha256 `5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`（`k5-c5/cache/` 与 `c5-release/` 两份副本相同），与 `build-info.json` 的 `coreSha256` 逐位吻合。构建标记 `c5build.ok`：`OK b2ac1dbc… 5b628a16… /…/new-dist/超級碧琪.app`；`prep.status`：`STATUS=DONE_C5`、`FORMAL_DIFF=ZERO_DIFF`。
- **包内 `runtime/openclaw/cle-vendor/openclaw-ai.tgz` 是重打包后的运行时**（实测 sha256 `a63cbdfb…f0a2`，≠源 tgz `5b628a16…`），与 `build-info.coreSha256` 指代的是构建时输入的源包，不是同一文件——`coreSha256` 应理解为「构建用的源 cle-core 包哈希」，非包内重打包产物哈希。这是 c.4 以来就存在的语义，特此记录以免误读。
- `runtime/runtime-manifest.json`：`architecture=arm64`、`node=24.20.0`、`npm=11.19.0`、`openclaw=2026.7.1-2`、`cuaDriver=0.22.0`、`python=3.13.12`、`configuration=external-user-state`。
- `runtime/openclaw/pinkie-patches.json`：`schema=1`、`pinkieMain=258ca088`，`patches` **34 个**（与 `#795` c.5 一致；升级后 App 内实测同为 34）。清单：`apply-same-session-recovery`、`apply-loopback-model-reliability`、`apply-work-thinking`、`apply-control-ui-cache`、`apply-material-preview-csp`、`apply-pinkie-managed-skills`、`apply-preflight-compaction-events`、`apply-overflow-compaction-events`、`apply-chat-linebreaks`、`apply-retry-user-preservation`、`apply-retry-single-user`、`apply-compaction-boundary-recovery`、`apply-context-budget`、`apply-history-image-thumbnails`、`apply-thinking-capabilities`、`apply-steer-images`、`apply-steer-fallback-wait`、`apply-work-first-media-gate`、`apply-queue-unconfirmed`、`apply-control-ui-workspace-media`、`apply-image-access`、`apply-local-unrestricted-policy`、`apply-fake-ip-benchmark-v6`、`apply-metre-lock`、`apply-chat-timeline`、`apply-optimistic-user-reconcile`、`apply-work-first-chat`、`apply-chat-math`、`apply-composer-drafts`、`apply-control-ui-file-delivery`、`apply-steer-identity`、`apply-stream-survive-steer`、`apply-noop-write-continue`、`apply-brand-text`。
- **`core=cle` 放行规则再次实测**：`install-cle.sh --yes` 与 `restore.sh --yes` 均未设 `CLE_EXPECT_CHANNEL`，各一次通过（`install.log`：「有 core 字段要 core=cle；老包要 channel=cle」）。

## 2. 过程与结果（`results.tsv` / `report.md` 原文）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 种子数据（6 类） | ok | 聊天 2 会话×6 条、设置 2 份、记忆 7 文件、模型 `k5fake`、技能 2、连接器 2 |
| 插件安装（升级前） | ok | 4 个 `setup.py`（旧包 Python 回退 `/usr/bin/python3`） |
| 升级前快照 + 网关读出 | ok | `snap/before.json` / `before-gw.json` |
| `backup-current.sh --yes` | ok | `backups/20261201-224209`；manifest `app.version=2.5.54`、`channel=release`、`commit=ca183547…`，5 个 plist 都不存在 |
| `install-cle.sh --yes` | ok | 装 `staging/超級碧琪.app`；旧 App 改名 `超級碧琪.app.cle-replaced-20261201-224300`；`codesign --verify --deep` 走 fake-codesign 转真 codesign |
| 升级后 build-info `core=cle` | ok | `coreVersion=2026.7.1-2-c.5`、`coreSha256=5b628a16…f9b79` |
| 插件安装（升级后） | ok | 4 个 `setup.py` |
| K5-1 升级后数据一致 | **fail（见 §3 归因）** | `compare-before-after.log`：2 处，均为同一文件 `openclaw.json` |
| `restore.sh --yes` | ok | 现装 App 挪到 `after-install/20261201-224418/app`，`cle-replaced` 那份改名回来；5 个 plist 均「跳过」 |
| 回退后 App 是原正式版 | ok | `version=2.5.54 core=<无>` |
| K5-2 回退后数据一致 | **fail（同一处归因）** | `compare-before-restored.log`：2 处，均为 `openclaw.json` |
| 隔离 LaunchAgents | ok | 隔离目录为空 |
| launchctl 全走假命令 | ok | fake-launchctl 调用 0 次 |
| 网关日志路径隔离 | ok | `log file: /private/tmp/pk-k5-mk16-c5/logs/openclaw-gateway.log` |
| 隔离日志文件已生成 | ok | 同上文件，94,588 字节 |
| 真实路径零写入 | **fail（见 §5 诚实说明）** | `real-paths.diff` 有变化，均为宿主活跃服务常规日志增量 |
| 隔离进程已清理 | ok | 隔离根下无残留进程 |

## 3. 6 类用户数据：三阶段「文件在」vs「程序实际读得到」

> 本节严格区分两栏：**① 磁盘文件保留（「文件在」）** 与 **② 程序/网关运行时实际读出（「程序实际读得到」）**。绝不以「文件存在」冒充「程序读出」。

阶段定义：**阶段 1 = 升级前 v2.5.54**；**阶段 2 = 升级后 c.5 开发包（`b2ac1dbc`）**；**阶段 3 = 回退后 v2.5.54**。

**网关运行时读出总证据**：`gw-{before,after,restored}.json` 三份 md5 全为 `fa524f9671db4d77818f617866be313f`，`cmp` 逐字节一致——即下面「程序读得到」的 5 类在三阶段完全相同。

| 类别 | ① 文件在（`snap-*.json` 的 `files`，sha256） | ② 程序实际读得到（隔离网关 RPC/CLI 真实返回） |
|---|---|---|
| **1 聊天** | 3 个文件（`sessions.json` + 两个会话 jsonl），阶段 1 = 2 = 3 逐字节一致 | `sessions.list` → 2 会话「K5 会话甲 / K5 会话乙」；`chat.history`（`agent:main:dashboard:k5a` / `k5b`）各 **6 条**消息，内容完整（含 `K5-CHAT-00/01` 标记）；三阶段逐字节同 |
| **2 设置** | 2 个文件（`prefs.json` + `session-titles.json`），阶段 1 = 2 = 3 逐字节一致 | **无对应网关 RPC**：`probe` 未调用任何 `prefs/settings` 接口（`grep prefs\|settings` 命中 0）。诚实标注：**`prefs.json`/`session-titles.json` 文件逐字节保留；桌面 UI 读出未在本隔离脚本内直测**。语义字段（`snap` 的 `2-settings`：`customStyle=K5-STYLE-a1`、`defaultStyle=concise`、`notify`、会话标题「K5 标题甲/乙」）三阶段相同。 |
| **3 记忆** | 7 个文件（`USER.md`、`MEMORY.md`、`memory/2026-12-01.md` 等），阶段 1 = 2 = 3 逐字节一致 | **无对应网关 RPC**：`probe` 未调用 `memory` 接口（命中 0）。诚实标注：**记忆文件逐字节保留；agent 运行时记忆加载/桌面读出未在本隔离脚本内直测**。 |
| **4 模型** | 1 个文件（`home/.openclaw/openclaw.json`，与 6 连接器同文件） | `pinkie.modelSetup.list` → provider `k5fake`（baseUrl `http://127.0.0.1:9/v1`，hasKey=true，模型 `k5-model-a`/K5 Model A、`k5-model-b`/K5 Model B），默认 `k5fake/k5-model-a`；三阶段逐字节同 |
| **5 技能** | 2 个文件（`skills/k5-probe/SKILL.md`、`pinkie-skills/k5-extra/SKILL.md`），阶段 1 = 2 = 3 逐字节一致 | `skills list --json` → 命中 `k5-probe`、`k5-extra`（`[k5-extra, k5-probe]`）；三阶段逐字节同 |
| **6 连接器** | 1 个文件（`home/.openclaw/openclaw.json`） | `pinkie.connectors.list` → `k5-http`（url `http://127.0.0.1:9/mcp`，streamable-http，enabled=true）、`k5-local`（command `/usr/bin/true`，stdio，enabled=false）；三阶段逐字节同 |

补充：`plugins list --enabled` → `[pinkie-first-person-renderer, pinkie-mode-architecture, pinkie-project-scope]`，`pinkie.usage.get` → `usage-ok=true`，三阶段一致。

**唯一文件哈希差异的诚实归因**：`home/.openclaw/openclaw.json` 在升级后由新包 `mode-architecture/setup.py` 重写，`d470673e3461d871…`（阶段 1）→ `77d3c68e12445d99…`（阶段 2 = 阶段 3）。对两份 JSON 做**递归 key 路径归一化 diff**（`openclaw-json-normalized-diff.txt`）后**只差一处**：新增 `/session/reset/mode = "idle"`（K7 防凌晨 4 点重置会话的架构默认字段），**无删除、无值变化**。用户字段 `models.providers.k5fake`（provider、两模型、baseUrl、apiKey）、`agents.defaults.model`（primary `k5fake/k5-model-a`、fallback `k5-model-b`）、`mcp.servers` 两连接器、`gateway`（端口 54847、auth、bind）、`logging.file` 全部零丢失。`compare-*.log` 各记 2 处 fail 是同一文件被 `4-models`/`6-connectors` 两类各记一次，属可解释的架构默认字段新增，**不是用户数据丢失**。

## 4. 隔离与零主机泄漏

- 三次网关（before/after/restored）均在 `sandbox-exec` 下首次拉起，策略 `deny file-write*` 覆盖 `/tmp/openclaw`、`/private/tmp/openclaw`、`~/.openclaw`、`~/Library/Application Support/SuperPinkie`、`~/Library/LaunchAgents`、`/Applications`、`/Library/LaunchAgents`。
- 隔离端口 **54847**（随机，≠18789）；`HOME`/`OPENCLAW_STATE_DIR`/`OPENCLAW_CONFIG_PATH`/`PINKIE_STATE_ROOT`/`TMPDIR`/`XDG_*` 全在隔离根；`launchctl`/`pgrep`/`codesign` 为假命令（`codesign` 只放行 `--verify`）。
- 网关日志严格写 `<隔离根>/logs/openclaw-gateway.log`（94,588 字节），三次 `log file:` 行都指向它。
- **宿主零泄漏实证**：`grep -c 'pk-k5-mk16-c5'` 在 `/tmp/openclaw/openclaw-2026-12-01.log`、`~/.openclaw/freeze-watch/watch.log`、`~/.openclaw/logs/laolao-stats-sync.log` 中命中均为 **0**——隔离进程没有任何写入落到宿主真实路径。

## 5. 关于 `真实路径零写入=fail` 的诚实说明（宿主活跃服务 vs 沙箱零写入）

脚本判定 `真实路径零写入=fail`，因为 `real-paths-before.txt` 与 `real-paths-after.txt` 之间指纹有变化。**逐一核对 `real-paths.diff`（50 行）后确认：所有变化都是宿主上正在运行的正式服务在运行窗口内的常规日志增量，与隔离进程无关**：

- `/tmp/openclaw/openclaw-2026-12-01.log`：宿主生产网关（PID 11290，2026-12-01 22:09:47 起监听 18789）持续写日志，size 与 mtime 自然增长。
- `~/.openclaw/freeze-watch/`：`freeze-20261201-224244.{sample.txt,txt}`、`hit.58168`、`last.58168`、`watch.log`、目录本身——freeze-watch 守护进程每 5 分钟采样写入。
- `~/.openclaw/logs/laolao-stats-sync.log`：laolao-stats-sync 定时任务追加。
- `real-paths.diff` 里唯一出现 `pk-k5-mk16-c5` 的两行是 diff 的 `---`/`+++` 文件头（被比较的两个指纹文件本身路径），**不是内容命中**。
- 反向证据：上述三个宿主日志中隔离根字符串命中均为 **0**（§4）。

因此：**沙箱内对真实路径的写入为零（sandbox 拒绝 + 内容零命中）；diff 中的变化全部来自宿主活跃服务的正常日志增长。** 这与 c.4 同型，是「保留生产网关不动」这一更贴近用户现场的测法带来的预期副作用，不是隔离泄漏。

## 6. C4 正式环境前后一致证明（只读）

- `/Applications/超級碧琪.app/Contents/Resources/SuperPinkie/build-info.json`：开工与收工 `mtime=1795345559`、`size=120`、`sha256=f369fbfff525f55d3597c7c616cd2e7731aae99bafaeca25f20d78e0bf8fca46`，**完全一致**。
- 端口 18789 全程由原生产网关 PID 11290 监听，未被打扰；隔离端口 54847 跑完无监听。
- `~/.openclaw/openclaw.json` mtime `1796085058`，早于本次 22:40–22:45 运行窗口，未写入。
- `~/Library/LaunchAgents` 31 项，开工/收工一致；隔离 `LaunchAgents/` 为空，`fake-launchctl` 调用 0 次。

## 7. 一键复跑步骤

```bash
export PATH="/Users/Admin/pinkie-mac/py-shim:/Users/Admin/.nvm/versions/node/v24.20.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
K5_REPO=/Users/Admin/pinkie-mac/wt-mk16-k5-mac-c5 \
bash /Users/Admin/pinkie-mac/tools-mk7/run-k5-mac-isolated.sh \
  --old-app /Users/Admin/pinkie-mac/k5-c5/old-app/超級碧琪.app \
  --new-app /Users/Admin/pinkie-mac/k5-c5/new-dist/超級碧琪.app \
  --out /private/tmp/pk-k5-mk16-c5
# 跑完读 report.md / summary.json / results.tsv 与 snap/{before,after,restored}{,-gw}.json
# 证据脱敏后归档到 /Users/Admin/pinkie-mac/reports/mk16-c5-evidence/，再 rm -rf /private/tmp/pk-k5-mk16-c5
```

预期：`backup-current.sh`/`install-cle.sh`/`restore.sh` 均 exit 0；`compare-*` 各记 2 处（均为 `openclaw.json` 的 `/session/reset/mode=idle`）；`真实路径零写入` 会因宿主活跃服务日志增长而记 fail，需按 §5 手工核内容零命中。

## 8. 范围与未做项

- 本次只做 **K5 第 1 步**（Mac 隔离升级 / 回退实测）：**未发版、未打 tag、未推用户更新、未分发**。
- K5 第 2、3 步（测试版、切换默认正式版）与 K6 不在本次范围，等用户点头。
- 真机 launchd 未测：隔离环境用 `fake-launchctl`（调用 0 次），备份/回退时 5 个 plist 都不存在，走「跳过」分支。
- 设置（`prefs.json`）与记忆（`MEMORY.md` 等）**只有文件快照验证，无网关 RPC 读出**（桌面 UI 读出未在本隔离脚本内直测），已在 §3 如实标注。
- 没有截图，只有数据对比（K5-1 允许「逐项截图或贴出数据对比」）。
- Windows 侧未测。

---

## 2026-12-23 · #876 `openclaw.json` 逐 key diff 补证（Item #10）

### 原档与补证时间线

- 原档：[Product #876](https://github.com/Cle0726/super-pinkie/pull/876)，2026-12-07 的 Mac 隔离升级/回退：旧正式版 `v2.5.54`（[ca183547](https://github.com/Cle0726/super-pinkie/commit/ca183547e6ba8b223cf89b6df1b8bc28289e1f8b)）→ 含 `cle-core-v2027.1.1` 的新包（[aa2924e5](https://github.com/Cle0726/super-pinkie/commit/aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff)）→ 回退旧包。原隔离根 `/private/tmp/pk-k5-v2027-1-1` 已清理，未归档原 `openclaw.json` 的逐 key diff。
- 2026-12-23：根据 Mac 本机提供的脱敏 `sandbox-exec` 归因复现结果新增本节；本次文档整理不重新执行 Mac 实测，不以新快照替换原档。

原档 `home/.openclaw/openclaw.json` SHA-256（完整值）：

| 阶段 | 原档 SHA-256 |
|---|---|
| before | `e22b80b1817b954d018e3600084a7d8755b2f174604246c44f30688eb5b5f062` |
| after | `30ad2f14d5a43978887530886a6f62c8db1fb1926067fd6c492e6cb5994d3b8b` |
| restored | `30ad2f14d5a43978887530886a6f62c8db1fb1926067fd6c492e6cb5994d3b8b` |

原档 `after` 在 `v2027.1.1` 网关启动前采集；`restored` 在该网关启动、探活、停止及 `restore.sh` 后采集。两份文件逐字节一致，证明该次隔离运行及回退之后配置未发生持久改写（不等同逐次文件写入事件的追踪）。原档的结构化语义字段与 8 项 RPC 读出三阶段一致（MD5 `fa524f9671db4d77818f617866be313f`），升级后和回退后两次文件级一致性 fail 实为同一文件分别计入模型／连接器，原记录不改。

### 2026-12-23 Mac 本机归因复现

- 种子与 `tools-mk7/run-k5-mac-isolated.sh` 中 `iso.py seed` 完全一致：隔离 port `65369`，假 provider `k5fake` 含 `k5-model-a` / `k5-model-b`，`mcp.servers` 含 `k5-http` / `k5-local`，隔离 `logging.file`，合成脱敏 token。全部敏感字段已脱敏，0 凭据输出。
- macOS `sandbox-exec` 的 `deny file-write*` 锁定 `/tmp/openclaw`、`~/.openclaw`、`~/Library/Application Support/SuperPinkie`、`~/Library/LaunchAgents`、`/Applications`、`/Library/LaunchAgents`。
- 每组先运行正式版 `v2.5.54`（`ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`）的 `services/{context,project-scope,mode-architecture,first-person-renderer}/setup.py` 四个脚本，采集 before；再分别运行 `aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff`（原 `v2027.1.1` 产品实测提交）或 [Product main 32a8fef0](https://github.com/Cle0726/super-pinkie/commit/32a8fef0e4ace911fc64f15ded288984db482570)（当日对照提交）的同四个脚本，采集各组 after。不是在真实用户配置上执行。

归一化递归 key 路径 diff（复现 SHA-256 仅保留前 12 位，非原档哈希）：

| 对照组 | before 前 12 位 | after 前 12 位 | only_before（删除） | only_after（新增） | changed（既有值变化） |
|---|---|---|---|---|---|
| `v2.5.54 (ca183547)` → `v2027.1.1 (aa2924e5)` | `a03a1238a6d7` | `66642ebac216` | 0 | 1 | 0 |
| `v2.5.54 (ca183547)` → `main (32a8fef0)` | `cc5960f477c3` | `44eadace7ab9` | 0 | 1 | 0 |

两组唯一新增路径及值：

```diff
+ /session/reset/mode = "idle"
```

`models`、`agents.defaults.model`、`mcp.servers`、`gateway`、`logging`、`plugins`、`skills` 等已有键和值均零修改、零丢失。Mac 提供的 `git diff ca183547..aa2924e5 -- '*setup.py'` 与同提交复现共同归因至 `services/mode-architecture/setup.py` 新增的架构默认字段（K7 防凌晨 4 点重置会话），结构结果与 c.5、Windows K5-1 `v2027.1.1` 实测一致。

### 结论与诚实边界

- 2026-12-07 原档证实程序语义读出不变、after 与 restored 字节相同；2026-12-23 补证在同提交、同等合成种子和隔离策略下明确归因：升级阶段唯一结构变化为单处 `/session/reset/mode = "idle"`，并非模型、连接器或其他已有字段被改写/删除。两项证据相互补充，补齐 #876 的逐 key 结构归因缺口；不把旧脚本 fail 改写为原始 pass。
- 原临时隔离根已清理，原随机合成 token 未保留，所以复现 SHA-256 前缀不等于 2026-12-07 的原始文件哈希；这是结构等价复现，不是取回原始 JSON 或重新跑完整升级、网关、回退流程。回退按设计不撤销已写入的 `/session/reset/mode = "idle"`（无害兼容字段），所以原档 restored 与 after 相等而非与 before 相等。
- 原包的真机 launchd 仍未做，K5-3★ 用户 3 天试用/免除仍待用户确认；本补证不替代真实正式环境/签名/发包验收，未发版、未打 tag、未推用户更新。

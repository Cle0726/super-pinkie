# K5 · Mac 实测证据摘要

> **最新（2026-12-23，Item #10 / #876）：** Mac 本机同等合成种子、同提交的 4 个 `setup.py` 隔离复现补齐了 `openclaw.json` 结构归因：删除 0、新增 1（`/session/reset/mode = "idle"`）、已有值变化 0；当前 main 对照同型。详细证据见第 21 节。2026-12-07 原始哈希与脚本 fail 保留，复现不冒充原始逐 key diff；真机 launchd 未测，K5-3★ 试用／免除待用户确认。
>
> 以下原顶栏及第 1–20 节为既有历史记录，全部原文保留。

> **最新：`v2027.1.1`（`aa2924e5`，2026-12-07，[v2027-1-1-evidence]）见第 16 节**；下文第 1–5 节为 `c.3`（2026-11-27）原样记录，第 6–10 节为 `c.4`（`#785`，2026-12-01）原样记录，第 11–15 节为 `c.5`（`b2ac1dbc`，2026-12-02，[mk16-evidence]）原样记录，均未删改。

原始证据（构建/安装/回退日志、快照原文、隔离脚本，共约 788KB）留在本机 `K5-mac-evidence/`，不进仓库。本文件只摘关键数据，结论见 `K5-mac.md`。

时间线（2026-11-27，-08:00）：openclaw 包构建 08:16 → cle 包构建 08:20 → 备份 08:44 → 安装 08:56 → 回退 09:01 → 拷证据 09:06。隔离根 `/private/tmp/pk-k5-20261127T160257Z`（已清理）。

## 1. 两份包装的内核不同

`tools/core/manifest.mjs install` 最后一行的输出：

| 包 | 日志行 | core | version | sha256 |
|---|---|---|---|---|
| cle | `logs/build-cle.log:10` | `cle` | `2026.7.1-2-c.3` | `4418ab09b2f159672c77ede94a3899a2f0574b797853d3460ce07a27c65ce59f` |
| openclaw | `logs/build-openclaw.log:15` | `openclaw` | `2026.7.1-2` | `null` |

两份日志都以 `build exit=0` 结尾。两份包的 build-info.json 却完全一样（channel `dev`、version 2.5.54、commit `62760668508d30dc8283cc1d70c0698aef2776ac`），因为 build.sh 只写 guard/channel/version/commit，不写内核；所以 `installs.tsv` 里新旧指纹都是 `4242819991-120`。

## 2. 备份 manifest（`backup-manifest.txt`）

```
version=1
created=2026-11-27T16:44:44Z
stamp=20261127-084324
app=<隔离根>/Applications/超級碧琪.app
app.present=1
app.version=2.5.54
app.channel=dev
app.commit=62760668508d30dc8283cc1d70c0698aef2776ac
plist.ai.openclaw.watchdog=0
plist.com.super-pinkie.tts=0
plist.com.super-pinkie.reapply=0
plist.com.openclaw.urproxy=0
plist.ai.openclaw.gateway=0
```

## 3. 安装与回退记录

- `installs.tsv`：`20261127-085601  <隔离根>/Applications/超級碧琪.app.cle-replaced-20261127-085601  4242819991-120  4242819991-120`
- `restore.txt`：`backup=<隔离根>/backups/20261127-084324`、`at=2026-11-27T17:01:46Z`、`app=<隔离根>/Applications/超級碧琪.app`
- 回退后 App inode 101308791 = 原 `cle-replaced` 那份；升级装的 App（inode 101639057）挪到 `after-install/20261127-090146/app`；launchctl 0 次。

## 4. 三次快照对比

文件快照（`snap/{before,after,restored}.json`，结构 `fields` + `files` + `label`）：

- `files` 覆盖 6 类：1-chat、2-settings、3-memory、4-models、5-skills、6-connectors（文件清单 + sha256）
- `fields` 覆盖 1-chat、2-settings、4-models、6-connectors、gateway 的关键字段
- before = after = restored（除 `label` 外逐字节相同）

网关读出（`snap/{before,after,restored}-gw.json`）9 项：`1-chat`、两个会话的 `chat.history`、`4-models`、`4-models-defaultModel`、`5-skills`、`6-connectors`、`plugins`、`usage-ok`，三次完全相同。

## 5. 敏感信息

快照里只有假 provider key 的 `apiKeySha`（合成数据），没有网关令牌，也没有真实凭据。

---

# 2026-12-01 · `cle-core-v2026.7.1-2-c.4` 实测证据摘要（[mk7-evidence]）

上文 2026-11-27 的 `c.3` 记录（§1–§5）原样保留。本节追加 2026-12-01 在**真实正式版 `v2.5.54` ↔ 真实 `c.4` 新包**上的 K5-1 Mac 隔离升级/回退实测。原始证据 `/Users/Admin/pinkie-mac/reports/mk7-c4-evidence/`，隔离根 `/Users/Admin/pinkie-mac/k5-baseline/k5-run-c4`（已清理），时间 12:10–12:12 -08:00。

## 6. 包身份（`old-build-info.json` / `new-build-info.json` 原文）

| 项 | 旧包 | 新包 |
|---|---|---|
| 来源 | GitHub Release 正式版 `v2.5.54` | `super-pinkie main@c3028133`（#782 合入后）`PINKIE_CORE=cle` + `cle-core-v2026.7.1-2-c.4` 本地构建 |
| guard / channel | `true` / `release` | `false` / `dev` |
| version / commit | `2.5.54` / `ca183547e6ba8b223cf89b6df1b8bc28289e1f8b` | `2.5.54` / `c30281334da0cc8c4ee5c4678ab1f72232531a81` |
| core 字段 | 无 | `core=cle`、`coreVersion=2026.7.1-2-c.4`、`coreSha256=638814fedd23b4bbabf4210a4cd2cf62c61dc692aeae0e26627b3f17a43c57a8` |
| 其它 | zip sha256 `b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685`（本机复核一致） | c.4 tgz sha256 与 `core-manifest.json` 一致 |

**首次实测 `core=cle` 放行**：`install-cle.sh --yes`、`restore.sh --yes` 均未设 `CLE_EXPECT_CHANNEL`，各一次通过（`install.log`：「有 core 字段要 core=cle；老包要 channel=cle」）。

## 7. 构建与安装记录

- `build-c4-mac.log`：`manifest.mjs install` 末行 `{"core":"cle","version":"2026.7.1-2-c.4","node":"24.20.0","sha256":"638814…c57a8",…}`；23 条 `migrated … skipped`（22 补丁 + `apply-pinkie-managed-skills.mjs`）；`apply-computer-v2.mjs` 因运行时无对应 chunk 打印 error/warning 后跳过；`shared UI install/check OK: 287 entries, 1777 resources`；`Mac mode plugin fresh-install import OK`；`{"stamped":17}`；`codesign` 重新签名通过。
- `backup.log`：备份 `backups/20261201-121039`，manifest `version=2.5.54`、`channel=release`、`commit=ca183547…`，5 个 plist 均为 0。
- `install.log`：装 `staging/超級碧琪.app`；旧 App 改名 `超級碧琪.app.cle-replaced-20261201-121111`；`codesign --verify --deep` 通过。
- `restore.log`：升级装 App 挪到 `after-install/20261201-121149/app`；`cle-replaced` 那份改名回 `超級碧琪.app`；5 个 plist 均「跳过」。
- `install-plugins.log`：升级前「CLE Kk 模式…已安装」，升级后「C.le. 模式…已安装」——K4 显示名切换实证。

## 8. 三次快照与网关读出

- `snap/{before,after,restored}-gw.json`：三份 md5 同为 `fa524f9671db4d77818f617866be313f`，`cmp` 逐字节一致。8 项：聊天 k5a/k5b 各 6 条；模型 `k5fake`（2 模型 + 默认 `k5fake/k5-model-a`）；连接器 `k5-http`/`k5-local`；技能 `k5-extra`/`k5-probe`；3 个 pinkie 插件；`usage-ok=true`。
- `snap/*.json` 的 `fields`：三阶段完全相同（程序比对 `True`）。
- `snap/*.json` 的 `files`（sha256）：

| 类别 | 文件数 | 三阶段 |
|---|---|---|
| 1-聊天 | 3 | 全同 |
| 2-设置 | 2 | 全同 |
| 3-记忆 | 7 | 全同 |
| 5-技能 | 2 | 全同 |
| 4-模型、6-连接器 | 各 1（同为 `home/.openclaw/openclaw.json`） | 升级后 = 回退后（`c5b5fbef…`）；升级前 `b96e8f88…` |

- `after.json` vs `restored.json`：6 类文件全部 100% 逐字节一致。
- **唯一差异归因**：`openclaw.json` 由新包 `mode-architecture/setup.py` 重写，`b96e8f88…` → `c5b5fbef…`。用同一份种子配置分别重跑 v2.5.54 包内与 c3028133 仓库的 4 个 `setup.py`，归一化后只差：新增 `session.reset={"mode":"idle"}`、`plugins.allow`/`skills.load.paths` 里 `pinkie-project-scope` 前置。`roles` agent 与 `midTurnPrecheck`/`postIndexSync` 在 v2.5.54 里本来就有（重跑复现），早前归因于这两项的说法已更正。用户 `models`/`agents.defaults.model`/`mcp.servers`/`gateway`/`logging.file` 零丢失，语义字段与网关读出三阶段全同。`compare-*.log` 各记 2 处 fail 是同一文件被两个类别各记一次，属可解释的架构默认字段新增。

## 9. 隔离与零主机泄漏

- 三次网关均在 `sandbox-exec` 下首次拉起（无「改用无 sandbox 重试」记录），`deny file-write*` 覆盖 `/tmp/openclaw`、`~/.openclaw`、`~/Library/Application Support/SuperPinkie`、`~/Library/LaunchAgents`、`/Applications`、`/Library/LaunchAgents`。端口 64786（≠18789）。
- 网关日志三次都写 `<隔离根>/logs/openclaw-gateway.log`（95,472 字节）。
- 宿主复查：`/tmp/openclaw/openclaw-2026-12-01.log` 中 `k5-run-c4` 与 `k5-baseline` 命中均为 **0**；`/Applications/超級碧琪.app`、`~/Library/LaunchAgents`、`~/.openclaw/openclaw.json` 的 mtime 均早于 12:10–12:12 运行窗口，零写入。
- `真实路径零写入=fail` 的诚实说明：归档里没有 `real-paths.diff` 原文（隔离根已清理）。指纹变化来自本机生产网关（PID 73016，00:28:55 起监听 18789）及其 freeze-watch 对 `/tmp/openclaw`、`~/.openclaw/freeze-watch`、`~/.openclaw/logs/laolao-stats-sync.log`、`~/.openclaw/state/openclaw.sqlite-wal` 的常规写入，不是隔离进程写入。

## 10. 结论与边界

- **K5-1 Mac 升级 / 回退通过**：真实 `v2.5.54` → 真实 `c.4` → 回退 `v2.5.54`，6 类用户数据与网关读出三阶段一致；`core=cle` 放行规则首次实测生效。
- 仅 K5 第 1 步；未发版、未打 tag、未推更新；K5 第 2、3 步与 K6 等用户点头；真机 launchd、Windows 未测。

---

# 2026-12-02 · `cle-core-v2026.7.1-2-c.5`（`b2ac1dbc`）实测证据摘要（[mk16-evidence]）

上文 2026-11-27 的 `c.3`（§1–§5）与 2026-12-01 的 `c.4`（§6–§10）记录原样保留。本节追加 MK16 在**真实正式版 `v2.5.54` ↔ 真实 `c.5` 新包（`b2ac1dbc`）**上的 K5-1 Mac 隔离升级/回退实测。脱敏证据 `/Users/Admin/pinkie-mac/reports/mk16-c5-evidence/`，隔离根 `/private/tmp/pk-k5-mk16-c5`（已清理，释放约 5.5 GB），时间 2026-12-01 22:40–22:45 -08:00。

## 11. 包身份与过程（`build-info-compare.txt` / `report.md` / `summary.json` / `results.tsv` 原文）

| 项 | 旧包 | 新包 |
|---|---|---|
| 来源 | GitHub Release 正式版 `v2.5.54`（zip sha256 `b207107d882a13bd6d035124ab2e2c7bb5570ef60dbee8cfbd5c38204dff9685`，`codesign --verify --deep --strict` 通过） | `super-pinkie origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`（含 `#795` c.5、`#797` MK13）`PINKIE_CORE=cle` + `cle-core-v2026.7.1-2-c.5` 隔离构建（`codesign --verify --deep --strict` 通过） |
| guard / channel | `true` / `release` | `false` / `dev` |
| version / commit | `2.5.54` / `ca183547e6ba8b223cf89b6df1b8bc28289e1f8b` | `2.5.54` / `b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2` |
| core 字段 | 无 | `core=cle`、`coreVersion=2026.7.1-2-c.5`、`coreSha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79` |

- **c.5 源 tgz sha256 与 `coreSha256` 一致**：`cle-core-v2026.7.1-2-c.5.tgz` 实测 `5b628a16…f9b79`。**注意**：包内 `runtime/openclaw/cle-vendor/openclaw-ai.tgz` 是重打包运行时，实测 `a63cbdfb…f0a2`（≠ 源 tgz）；`coreSha256` 指「构建输入的源 cle-core 包」，非包内重打包产物。
- `runtime/runtime-manifest.json`：`arm64` / node `24.20.0` / npm `11.19.0` / openclaw `2026.7.1-2` / cuaDriver `0.22.0` / python `3.13.12` / `external-user-state`。
- `runtime/openclaw/pinkie-patches.json`：`pinkieMain=258ca088`，**34 个**已搬补丁（升级后 App 内实测同为 34）。
- `core=cle` 放行再次实测：`install-cle.sh --yes`、`restore.sh --yes` 均未设 `CLE_EXPECT_CHANNEL`，各一次通过。
- `results.tsv` 步骤结果：种子 / 插件（前后各 4 个 `setup.py`）/ 快照+网关读出 / backup / install-cle / 升级后 core=cle / restore / 回退后原正式版 / LaunchAgents 隔离 / launchctl 全假 / 日志隔离 / 进程清理 **全 ok**；`K5-1 升级后数据一致`、`K5-2 回退后数据一致`、`真实路径零写入` 三项 fail（归因见 §12、§13）。
- `summary.json`：`installedBuildInfo.core=cle`、`coreVersion=2026.7.1-2-c.5`、`coreSha256=5b628a16…f9b79`；`passed=false`（因上述三项 fail）。

## 12. 6 类数据三阶段：严格区分「文件在」vs「程序实际读得到」

阶段 1 = 升级前 v2.5.54；阶段 2 = 升级后 c.5；阶段 3 = 回退后 v2.5.54。网关读出 `gw-{before,after,restored}.json` 三份 md5 全为 `fa524f9671db4d77818f617866be313f`（`cmp` 逐字节一致）。

| 类别 | ① 文件在（sha256，三阶段） | ② 程序实际读得到（RPC/CLI 真实返回） |
|---|---|---|
| 1 聊天 | 3 文件，1=2=3 逐字节一致 | `sessions.list` 2 会话；`chat.history` k5a/k5b 各 6 条，含 `K5-CHAT-*` 标记；三阶段逐字节同 |
| 2 设置 | 2 文件（`prefs.json`、`session-titles.json`），1=2=3 逐字节一致 | **无对应 RPC**：`probe` 未调 `prefs/settings`（命中 0）。**诚实标注：文件逐字节保留；桌面 UI 读出未在本隔离脚本内直测。** 语义字段（`customStyle=K5-STYLE-a1`、`defaultStyle=concise`、notify、标题「K5 标题甲/乙」）三阶段同。 |
| 3 记忆 | 7 文件，1=2=3 逐字节一致 | **无对应 RPC**：未调 `memory`（命中 0）。**诚实标注：记忆文件逐字节保留；agent 运行时记忆加载/桌面读出未在本隔离脚本内直测。** |
| 4 模型 | 1 文件（`openclaw.json`，与 6 同文件） | `pinkie.modelSetup.list` → `k5fake`（2 模型 + 默认 `k5fake/k5-model-a`，hasKey=true）；三阶段逐字节同 |
| 5 技能 | 2 文件，1=2=3 逐字节一致 | `skills list --json` → `[k5-extra, k5-probe]`；三阶段逐字节同 |
| 6 连接器 | 1 文件（`openclaw.json`） | `pinkie.connectors.list` → `k5-http`（streamable-http，enabled）、`k5-local`（stdio `/usr/bin/true`，disabled）；三阶段逐字节同 |

补充：`plugins list --enabled` → `[pinkie-first-person-renderer, pinkie-mode-architecture, pinkie-project-scope]`，`usage-ok=true`，三阶段一致。

**唯一文件差异归因**：`openclaw.json` 升级后 `d470673e…` → `77d3c68e…`（阶段 2 = 阶段 3）。递归 key 路径归一化 diff（`openclaw-json-normalized-diff.txt`）**只差一处**：新增 `/session/reset/mode = "idle"`（K7 防凌晨重置会话的架构默认字段），**无删除、无值变化**；`models`/`agents.defaults.model`/`mcp.servers`/`gateway`/`logging.file` 零丢失。`compare-*` 各记 2 处 fail 是同一文件被 4-models/6-connectors 两类各记一次，非用户数据丢失。

## 13. `真实路径零写入=fail` 的诚实说明（宿主活跃服务 vs 沙箱零写入）

脚本判定 fail，因前后指纹有变化。逐行核对 `real-paths.diff`（50 行）后确认**全部是宿主正在运行的正式服务在 22:40–22:45 窗口内的常规日志增量**，与隔离进程无关：

- `/tmp/openclaw/openclaw-2026-12-01.log`：宿主生产网关（PID 11290，22:09:47 起监听 18789）持续写日志，size/mtime 自然增长。
- `~/.openclaw/freeze-watch/`：`freeze-20261201-224244.{sample.txt,txt}`、`hit.58168`、`last.58168`、`watch.log`、目录——freeze-watch 守护进程每 5 分钟采样。
- `~/.openclaw/logs/laolao-stats-sync.log`：stats-sync 定时任务追加。
- diff 里唯一出现 `pk-k5-mk16-c5` 的两行是 `---`/`+++` 文件头（被比较的指纹文件自身路径），**不是内容命中**。
- 反向证据：上述三宿主日志中隔离根字符串命中均为 **0**。

结论：**沙箱内对真实路径写入为零；diff 变化全部来自宿主活跃服务正常日志增长。** 与 c.4 同型，是「保留生产网关不动」测法的预期副作用，不是泄漏。

## 14. C4 正式环境前后一致（只读证明）

- `/Applications/超級碧琪.app/.../build-info.json`：开工/收工 `mtime=1795345559`、`size=120`、`sha256=f369fbfff525f55d3597c7c616cd2e7731aae99bafaeca25f20d78e0bf8fca46` **完全一致**。
- 18789 全程由原生产网关 PID 11290 监听；隔离端口 54847 跑完无监听。
- `~/.openclaw/openclaw.json` mtime `1796085058` 早于运行窗口，未写入；`~/Library/LaunchAgents` 31 项开工/收工一致；隔离 `LaunchAgents/` 空，`fake-launchctl` 0 次。

## 15. 结论与边界

- **K5-1 Mac 升级 / 回退通过**：真实 `v2.5.54` → 真实 `c.5`（`b2ac1dbc`）→ 回退 `v2.5.54`；聊天/模型/技能/连接器/插件/usage 六类网关读出三阶段逐字节一致；设置与记忆文件逐字节保留（无 RPC 读出，已如实标注）；`openclaw.json` 仅新增单处架构默认字段；`core=cle` 放行再次生效。
- 仅 K5 第 1 步；未发版、未打 tag、未推更新、未分发；K5 第 2、3 步与 K6 等用户点头；真机 launchd、Windows 未测。
## 16. 包装身份对照（v2027.1.1，`aa2924e5`，2026-12-07，[v2027-1-1-evidence]）

| | 旧包（回退目标） | 新包（升级目标） |
|---|---|---|
| guard | true | false |
| channel | release | dev |
| version | 2.5.54 | 2.5.54 |
| commit | `ca183547e6ba8b223cf89b6df1b8bc28289e1f8b` | `aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff` |
| core | 无 | cle |
| coreVersion | — | 2027.1.1 |
| coreSha256 | — | `d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b` |

源 tgz（`cle-core-v2027.1.1.tgz`）sha256 与 `coreSha256` 一致，复核通过；新包 `pinkie-patches` 补丁数为 0。`install.log` 记「已装 version=2.5.54 core=cle coreVersion=2027.1.1」；回退后 App 为「version=2.5.54 core=<无>」，即真实恢复到旧包身份。

## 17. results.tsv 原文记录（3 处 fail）

逐行记录（隔离根 `/private/tmp/pk-k5-v2027-1-1`）：

```
种子数据	ok	聊天/设置/记忆/模型/技能/连接器
插件安装（升级前）	ok	4 个 setup.py
升级前快照 + 网关读出	ok	snap/before.json / before-gw.json
backup	ok	见 logs/backup.log
install-cle	ok	已装 version=2.5.54 core=cle coreVersion=2027.1.1
升级后 App build-info core=cle	ok	coreVersion=2027.1.1 coreSha256=d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b
插件安装（升级后）	ok	4 个 setup.py
K5-1 升级后数据一致	fail	见 logs/compare-before-after.log
restore	ok	见 logs/restore.log
回退后 App 是原正式版	ok	version=2.5.54 core=<无>
K5-2 回退后数据一致	fail	见 logs/compare-before-restored.log
隔离 LaunchAgents	ok	隔离目录为空（备份时 5 个 plist 都不存在，走跳过分支）
launchctl 全部走假命令	ok	fake-launchctl 调用 0 次，真 launchctl 0 次
网关日志路径隔离	ok	2026-12-07T01:40:11.131-08:00 [gateway] log file: /private/tmp/pk-k5-v2027-1-1/logs/openclaw-gateway.log
隔离日志文件已生成	ok	/private/tmp/pk-k5-v2027-1-1/logs/openclaw-gateway.log（88927 字节）
真实路径零写入	fail	指纹有变化，见 logs/real-paths.diff
隔离进程已清理	ok	隔离根下无残留进程
```

3 处 `fail` 逐一诚实说明见下两节；其余全部 `ok`。

## 18. 「K5-1/K5-2 升级后·回退后数据一致 = fail」的诚实说明

`compare-before-after.log` 与 `compare-before-restored.log` 均记「不一致 2 处」，且是**同一个文件**被两个类别各记一次：

```
files/4-models -> home/.openclaw/openclaw.json: e22b80b1817b954d018e3600084a7d8755b2f174604246c44f30688eb5b5f062 != 30ad2f14d5a43978887530886a6f62c8db1fb1926067fd6c492e6cb5994d3b8b
files/6-connectors -> home/.openclaw/openclaw.json: e22b80b1817b954d018e3600084a7d8755b2f174604246c44f30688eb5b5f062 != 30ad2f14d5a43978887530886a6f62c8db1fb1926067fd6c492e6cb5994d3b8b
```

**诚实说明：本轮 `openclaw.json` 的原始 key 级 diff 在临时清理前未归档**，无法像 c.4/c.5 那样逐 key 列出改了哪个字段。能独立验证、确实归档下来的证据是：

- (a) `snap-{before,after,restored}.json` 的 `fields`（结构化语义字段，覆盖 models、默认模型、connectors、gateway、sessions）三阶段逐字节相同 —— `parity-check.txt`：`fields before==after: True`、`fields before==restored: True`。
- (b) `snap-{before,after,restored}-gw.json`（8 项真实网关 RPC 读出：chats、models、defaultModel、connectors、skills、3 个 pinkie 插件、usage-ok）三阶段 MD5 完全一致，均为 `fa524f9671db4d77818f617866be313f`。
- (c) 其余 4 类（`1-chat` 3 文件、`2-settings` 2 文件、`3-memory` 7 文件、`5-skills` 2 文件）三阶段逐字节一致（`parity-check.txt` 对应行 `before==after:True before==restored:True after==restored:True`）。
- (d) `after` 与 `restored` 在全部 6 类上逐字节一致（`files after==restored: True`，含 `4-models`/`6-connectors` 的 `after==restored:True`）。

**未被证明的部分如实说明**：`openclaw.json` 文件哈希在升级后确有变化（`e22b80b1…` → `30ad2f14…`），回退后该哈希仍是 `30ad2f14…`（未恢复到 `e22b80b1…`——因为 (d) 显示的是 after==restored，而不是 before==restored）。换言之，**本轮没有归档逐 key diff 来证明这处文件级哈希变化只是无害的架构默认字段**；只能依据 (a)(b)(c) 证明「程序实际读得到的语义字段」三阶段一致，并证明回退后的文件与升级后的文件逐字节相同（回退没有引入新变化，但也没有把该文件还原到升级前的哈希）。这与 c.4/c.5「仅新增单处字段」的结论不完全等同，不可照抄。

## 19. 「真实路径零写入 = fail」的诚实说明

`real-paths.diff`（29 行）里出现变化的真实路径只有 3 处，全部是宿主正在运行的正式服务在 01:38–01:40 窗口内的常规日志/目录体量增长，并非隔离进程写入：

- `/tmp/openclaw/openclaw-2026-12-07.log`：mtime `1796636329`→`1796636420`，size `12736046`→`12922783`（宿主生产网关持续写日志）。
- `<USER_HOME>/.openclaw/freeze-watch`（目录本身）：mtime `1796635833`→`1796636343`，size 不变 `49216`（freeze-watch 守护进程周期性采样刷新目录 mtime）。
- `<USER_HOME>/.openclaw/logs/laolao-stats-sync.log`：mtime `1796636321`→`1796636382`，size `11257136`→`11257519`（stats-sync 定时任务追加）。

反向证据：`leak-check.txt` 对隔离根字符串 `pk-k5-v2027-1-1` 在全部宿主日志中的命中计数（`grep -c`）均为 0：

```
/tmp/openclaw/openclaw-2026-12-06.1.log:0
/tmp/openclaw/openclaw-2026-12-06.log:0
/tmp/openclaw/openclaw-2026-12-07.log:0
<USER_HOME>/.openclaw/logs/laolao-stats-sync.log:0
```

C4 正式环境只读复核（开工 `2026-12-07T09:32:40Z` vs 收工 `2026-12-07T09:40:22Z`）：`build-info.json` sha256 `f369fbfff525f55d3597c7c616cd2e7731aae99bafaeca25f20d78e0bf8fca46`、`openclaw.json` mtime `1796458543` / size `174535`、`~/Library/LaunchAgents` 项数 `31`→`31`、18789 端口全程 `node 786`，开工收工完全一致；`fake-launchctl` 调用 0 次，真 `launchctl` 0 次。

结论：**沙箱内对真实路径写入为零；diff 里出现的变化全部来自宿主活跃服务的正常日志/采样增长**，与 c.4/c.5 同型，不是泄漏。

APFS 过渡区说明：`backup-current.sh`/`install-cle.sh`/`restore.sh` 本轮均未修改，取自 `origin/main@aa2924e5` 原样运行，`sandbox-exec` 全程开启；只有测试工具链自身的两处临时过渡拷贝使用了 APFS `cp -cR`（copy-on-write 克隆）以把磁盘峰值占用控制在宿主剩余空间以内，峰值时剩余约 2.3 GiB。

## 20. 结论与边界（v2027.1.1）

- **K5-1 Mac 升级 / 回退本轮实测**：真实 `v2.5.54`（旧包，`guard=true`/`channel=release`）→ 真实 `cle-core-v2027.1.1` 新包（`guard=false`/`channel=dev`，`aa2924e5`）→ 回退 `v2.5.54`；`install-cle`/`restore` 均一次通过，回退后 App 身份正确恢复为「version=2.5.54 core=<无>」。
- 聊天/设置/记忆/技能 4 类（共 14 个文件）三阶段逐字节一致；8 项网关 RPC 读出三阶段 MD5 一致；但 `openclaw.json`（对应 4-models、6-connectors 两类）本轮脚本判定升级后/回退后均为 `fail`，且**未归档逐 key diff**——只能证明「语义字段」与「网关实际读出」三阶段一致，以及回退后文件与升级后文件逐字节相同，**不能像 c.4/c.5 那样证明该文件哈希变化只新增了一处无害字段**，如实记为未完全闭环的一项。
- 真实路径零写入 fail 已排查为宿主活跃服务的正常日志增长，非隔离进程泄漏；C4 只读复核三项（`build-info.json`、`openclaw.json` 元数据、`LaunchAgents` 计数、18789 监听进程）开工收工一致。
- 仅 K5 第 1 步；未发版、未打 tag、未推用户更新、未分发；K5 第 2、3 步与 K6 等用户点头；真机 launchd、Windows 未测；本轮 `openclaw.json` 逐 key diff 缺口建议下一轮补齐后再归档。

---

## 21. 2026-12-23 · #876 `openclaw.json` 逐 key diff 补证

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

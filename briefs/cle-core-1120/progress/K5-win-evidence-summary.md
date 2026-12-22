# K5 · Windows 预演证据摘要

## 最新状态（2026-12-22 · v2027.1.1 正式隔离实测）

旧包 Release `v2.5.54`：`89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`（`guard=true, channel="release", version="2.5.54", commit="ca183547..."`，无 `core` 字段）；新包来自全绿主线 CI [50982594579](https://github.com/Cle0726/super-pinkie/actions/runs/50982594579) artifact `17516573527`（commit `eb6631821ca0d91b491ba5546523dfdb7e4ccd8c`，归档 SHA-256 `0b49b41a88f45357c5e3ef089c15b6cbeae2fc9abe08489a91cb74c5bd28cfb5`），`build-info.json` 实查 `guard=false`、`channel="cle"`、`version="2.5.56"`、`core="cle"`、`coreVersion="2027.1.1"`、`coreSha256="d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b"`。

未设 `CLE_EXPECT_CHANNEL`，`backup-current.py --yes` / `install-cle.py --yes` / `restore.py --yes` 及两阶段 4/4 `setup.py` 均 `rc=0`。六类合成资产在隔离端口 `3962` 下三阶段均经网关 RPC、包内 `SessionTitles.record` 与技能 CLI 实际读出且完全一致（`all_reads_equal=true`）；10 个非配置用户文件三阶段逐字节一致，`openclaw.json` 升级后唯一递归 diff 为新增 `/session/reset/mode = "idle"`（`c70064bb...` → `4a7051dc...`），回退后 11 个文件全与升级前逐字节一致（`rollback_hashes_equal_s1=true`）。C4 正式环境快照开工/收工一致（`c4_unchanged=true`），隔离目录 `F:\tmp\k5-win-v2027-1-1` 已清理。指定单元测试 `build_channel_test.py` + `cle_pkg_win_test.py` **19/19 OK**。完整逐类读出与全部 SHA-256 见 [K5-win.md](K5-win.md)。

限制：未测真实 LLM 引用、真注册表/真计划任务/桌面安装器，未使用 OS 级写入沙箱，正式目录仅比对根元数据与 18789 端口快照，用户 HOME 扩展不随 App 回退。

## 历史状态（2026-12-03 · c.5 正式隔离实测）

旧包 Release v2.5.54：`89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`；新包来自成功主线 CI [47130592668](https://github.com/Cle0726/super-pinkie/actions/runs/47130592668)，commit `e3dcbbf31e031b2b059beffae5c4cb48c3644ba6`，归档 `5d036c83457f03ade8f633b688430f6a28a5d0e4cf4e8e3fbc3c5d9688a137a3`，build-info 的 `core=cle`、`coreVersion=2026.7.1-2-c.5`、`coreSha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79` 已实查。

未设 `CLE_EXPECT_CHANNEL`，backup / install / restore 均 exit 0。六类合成资产三阶段不仅有文件哈希，还分别经过网关、包内真实函数或技能 CLI 读出；11 个文件中升级后仅配置增加 session 默认值，回退后全与升级前一致。首次回退读取超时，关闭网关并延长超时后重试成功。完整逐类读法与所有哈希见 [K5-win.md](K5-win.md)。

限制：记忆未通过真实 LLM 引用；真实注册表、计划任务和桌面安装器未测；正式目录只比较根元数据，不能证明所有后代文件零变化，未使用 OS 级写入沙箱。此次不发版、不推送用户更新。

## 历史 c.4 预演

## 包身份

| 项 | 正式旧包 | 预演新包 |
|---|---|---|
| 来源 | GitHub Release `v2.5.54` Windows portable zip | main CI `46768598713` 的 `super-pinkie-windows` 产物；Windows 构建任务成功，整条 CI 后被取消 |
| SHA-256 | `89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`，与 release 的 sha256 文件一致 | CI artifact zip `9c703c45cc6a670a8ea04aabea1ab4a8c497e5a75e218ed635eb5c54c7db297c`，与 GitHub artifact digest 一致 |
| build-info | `guard=true`、`channel=release`、`version=2.5.54`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`；无 core 字段 | `guard=false`、`channel=cle`、`version=2.5.54`、`commit=258ca088afa024c760f29c377453cc3b62bc78a4`；无 core 字段 |
| 包内 runtime manifest | 不作为本次身份依据 | `core=cle`、`coreVersion=2026.7.1-2-c.4`、Node `24.20.0` |

新包 commit 包含 `5c47725e4a63f770bd0d3813ceb060c0a955fc5a`。整条 CI 被取消，因此它不是要求的「最近成功 CI」；包内 runtime manifest 也不是要求的 build-info。这里保留两个缺口，不改写产物伪造证据。

## 预演记录

- backup、install、restore 均退出 0；假计划任务均不存在，假注册表为空，未覆盖真实计划任务和注册表恢复行为。
- 快照 17 个文件：会话 3、工作区 10、技能 2、配置 2。新包阶段仅 `openclaw.json` 内容不同；恢复后所有哈希与原始快照一致。关键配置 `models`、`agents.defaults.model`、`mcp`、`gateway`、`logging` 升级前后相同；唯一结构差异为新增 `session`。
- `openclaw.json` SHA-256：前 `7e8681bedab4d6715d1f37c42519c6a5d9def6204fe5300aa7a01473910f91fa`；后 `21b3bc97999558e093be0589d8ca5b805a273ab59943993e0c46c03f7d596b2a`；回退后与前相同。
- 网关 `sessions.list`、两次 `chat.history`、`pinkie.modelSetup.list`、`pinkie.connectors.list`、`skills.status` 三阶段均成功；合成会话 key、消息内容、模型/连接器/技能关键读出一致。网关 `plugins.list` 返回 unknown method，改用离线 CLI 查看插件列表，三阶段均有三个 Pinkie 插件处于 loaded。
- 首次 CLI 只自动配对只读权限；隔离数据中授予合成设备管理权限后重试。新包首次读出因冷启动超时而中断，关闭该隔离网关后延长超时重试；上述成功记录来自重试，不把失败隐藏。

## 验证及边界

Windows 安装工具测试 14 项、构建身份测试 4 项通过；健康度和区域负责测试 9 项通过。新增身份测试在修复前失败，修复后通过。未运行全量浏览器套件。原始日志和快照只留隔离根本机，不提交；不含真实用户数据。没有 OS 级写入沙箱或真计划任务的覆盖证据。

设置仅是合成 `settings.json` 的文件哈希，未验证桌面实际使用该文件；记忆仅核对文件，未验证模型调用。两项不能当成功能读取验收。

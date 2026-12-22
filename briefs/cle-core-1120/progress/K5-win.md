# K5-1 · Windows 隔离升级 / 回退

## 最新状态（2026-12-22 · v2027.1.1 正式隔离实测）

**结论：六类合成数据在正式旧包 `v2.5.54`、升级至 `cle-core-v2027.1.1` 新包（`eb663182`）与回退 `v2.5.54` 三阶段均实际读出且完全一致（`all_reads_equal=true`）；`backup-current.py --yes`、`install-cle.py --yes`、`restore.py --yes` 均退出 0；10 个非配置用户文件三阶段逐字节一致，`openclaw.json` 升级后唯一结构变化为新增 `/session/reset/mode = "idle"`，回退后 11 个文件全部与升级前逐字节一致（`rollback_hashes_equal_s1=true`）。** 这补齐了 `review/K5.md` §2.3 所缺的 Windows `v2027.1.1` 隔离升级/回退证据；不代表真实用户环境、真注册表/真计划任务、完整桌面安装器或 LLM 记忆引用已验收，限制同下方历史记录。

### 包身份与操作

- 旧包：GitHub Release `v2.5.54` 的 `super-pinkie-windows-2.5.54-portable.zip`，SHA-256 `89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`；包内 `build-info.json` 为 `guard=true`、`channel="release"`、`version="2.5.54"`、`commit="ca183547e6ba8b223cf89b6df1b8bc28289e1f8b"`，无 `core` 字段。
- 新包：全绿主线 CI [50982594579](https://github.com/Cle0726/super-pinkie/actions/runs/50982594579) 的 `super-pinkie-windows` 产物（artifact `17516573527`），commit `eb6631821ca0d91b491ba5546523dfdb7e4ccd8c`；归档实算 SHA-256 `0b49b41a88f45357c5e3ef089c15b6cbeae2fc9abe08489a91cb74c5bd28cfb5`。包内 `build-info.json`：`guard=false`、`channel="cle"`、`version="2.5.56"`、`commit="eb6631821ca0d91b491ba5546523dfdb7e4ccd8c"`、`core="cle"`、`coreVersion="2027.1.1"`、`coreSha256="d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b"`。
- `backup-current.py --yes`（`rc=0`）→ `install-cle.py --yes`（`rc=0`）→ `restore.py --yes`（`rc=0`）；未设置 `CLE_EXPECT_CHANNEL`，按 `core=cle` 直接放行。阶段 1 与阶段 2 的 4 个包内 `setup.py`（`context`/`first-person-renderer`/`mode-architecture`/`project-scope`）均 `rc=0`（阶段 1 输出「CLE Kk 模式…」、阶段 2 输出「C.le. 模式…」）。三阶段使用隔离回环端口 `3962`（≠`18789`），各起一个隔离网关，用完关闭；未调用外部模型。隔离根 `F:\tmp\k5-win-v2027-1-1` 跑完已完整清理。

### 六类对照：文件在 vs 程序读得到（`v2.5.54 ↔ eb663182 / v2027.1.1`）

| 类别 | 文件在（3 阶段） | 程序实际读得到（3 阶段一致） |
|---|---|---|
| 1 聊天 | `sessions.json` + 2 份 jsonl，三阶段哈希相同 | 隔离网关 `sessions.list` 读到 `["agent:main:k5a", "agent:main:k5b"]`；`chat.history` 验证 `chat_a_ok=true`、`chat_b_ok=true`。 |
| 2 设置 | `prefs.json`、`session-titles.json` 三阶段哈希相同；`openclaw.json` 见下 | `pinkie.prefs.get` 读出 `defaultStyle="concise"`、`customStyle="K5-STYLE-2027"`；逐阶段直接调用包内 `SessionTitles.record` 读出 `{"a": "K5 会话A", "b": "K5 会话B"}`（代码路径直调，非桌面点击）。 |
| 3 记忆 | `USER.md`、`MEMORY.md`、`memory/2026-12-22.md` 三阶段哈希相同 | 网关 `agents.files.get(USER.md)` 读出 `memory_user_ok=true`；本地 `/tools/invoke memory_get` 读出 `memory_long_ok=true`、`memory_day_ok=true`（未调用 LLM）。 |
| 4 模型 | `openclaw.json`（见下） | `pinkie.modelSetup.list` 读出 `providers=["k5fake"]`、`defaultModel="k5fake/k5-model-a"`。 |
| 5 技能 | `k5-probe/SKILL.md`、`extra-skills/k5-extra/SKILL.md` 三阶段哈希相同 | 网关 `skills.status` RPC 与离线 `skills list --json` CLI 均读出 `["k5-extra", "k5-probe"]`。 |
| 6 连接器 | `openclaw.json`（与模型共用） | `pinkie.connectors.list` 读出 `[["k5-http", "streamable-http", true], ["k5-local", "stdio", false]]`。 |

### 文件清单与 SHA-256（`v2.5.54 ↔ eb663182 / v2027.1.1`）

| 隔离根内相对文件 | 阶段 1 / 阶段 3（回退后相同）SHA-256 | 阶段 2（`v2027.1.1`）SHA-256 |
|---|---|---|
| `extra-skills/k5-extra/SKILL.md` | `54bfd872b04790f174834fb03b04a044acc0edd65a6eabef61c278c8b5bd771e` | `54bfd872b04790f174834fb03b04a044acc0edd65a6eabef61c278c8b5bd771e` |
| `home/.openclaw/agents/main/sessions/2d68fb52-6342-4927-b7c1-6890a18725a0.jsonl` | `cd19da3cc9174c81b4f36df3319963c91c5bc79b9c8bd04eaf016ff08a514773` | `cd19da3cc9174c81b4f36df3319963c91c5bc79b9c8bd04eaf016ff08a514773` |
| `home/.openclaw/agents/main/sessions/595e9e43-1cbe-420f-a28f-22f463dbb286.jsonl` | `95ce6664eba0d9f6df7e2a44a74e8631f250768e978bfad97f9f0cf800e7638a` | `95ce6664eba0d9f6df7e2a44a74e8631f250768e978bfad97f9f0cf800e7638a` |
| `home/.openclaw/agents/main/sessions/sessions.json` | `220c85973e8e42b73ba03b6d760dd19105016d023556d42b51937cb998fc3c0c` | `220c85973e8e42b73ba03b6d760dd19105016d023556d42b51937cb998fc3c0c` |
| `home/.openclaw/openclaw.json` | `c70064bb484d231f8eb267b0f616074a720d365688f4c9780670e2d03970b8db` | `4a7051dc9119da6a45e7144029f740832f821a22474ccfcf8444653ff31f4f3e` |
| `home/.openclaw/workspace/MEMORY.md` | `e1dc85e796a65571796d16f15a1d1c5b7fce705b3f198ff5b00d3ee552ffce0b` | `e1dc85e796a65571796d16f15a1d1c5b7fce705b3f198ff5b00d3ee552ffce0b` |
| `home/.openclaw/workspace/USER.md` | `7f18f49b9e17e346df9864c58c16f0ad9a92cd6cd7df42b545637d0fc99284c4` | `7f18f49b9e17e346df9864c58c16f0ad9a92cd6cd7df42b545637d0fc99284c4` |
| `home/.openclaw/workspace/memory/2026-12-22.md` | `946c623db79360249c4fda66f9f6d67bf91b03c5efca9cd60c0493ad340c5db8` | `946c623db79360249c4fda66f9f6d67bf91b03c5efca9cd60c0493ad340c5db8` |
| `home/.openclaw/workspace/skills/k5-probe/SKILL.md` | `b7b83bfe753f5c37487b3a05858cae0d4bded6df4604c47c69755aafcc688556` | `b7b83bfe753f5c37487b3a05858cae0d4bded6df4604c47c69755aafcc688556` |
| `AppData/Local/SuperPinkie/sessions/prefs.json` | `211444bf14a1042e160321b127326070dc6dd4e62cda1979334d190b4b77c5a9` | `211444bf14a1042e160321b127326070dc6dd4e62cda1979334d190b4b77c5a9` |
| `AppData/Local/SuperPinkie/sessions/session-titles.json` | `3fa583518da96f2db525f4b51c9f30b3709ecdcf9cebbedaf26027b0d8d1c3f5` | `3fa583518da96f2db525f4b51c9f30b3709ecdcf9cebbedaf26027b0d8d1c3f5` |

- `openclaw.json` 递归归一化 diff：阶段 1 → 阶段 2 仅 `[{"path": "/session", "kind": "added", "after": {"reset": {"mode": "idle"}}}]`；阶段 1 → 阶段 3 为 `[]`（`rollback_hashes_equal_s1=true`）。
- C4 正式环境快照（开工 `2026-12-22T08:24:24Z` vs 收工 `2026-12-22T08:57:10Z`）：`c4_unchanged=true`（`openclaw.json` `size=53645, mtime_ns=1796320136218025900`、`formal_app_dir.exists=false`、`formal_state_dir` `size=12288, mtime_ns=1796357534023724000`、`port_18789_open=false`）。
- 指定回归测试：`python -X utf8 -m unittest tests/build_channel_test.py tests/cle_pkg_win_test.py -v` **19/19 OK**。
- 限制：与下方 2026-12-03 `c.5` 实测相同（未测真实 LLM 引用、真注册表/真计划任务/桌面安装器，未使用 OS 级写入沙箱，C4 为根元数据与端口快照，用户 HOME 扩展不随 App 回退）。

## 历史状态（2026-12-03 · c.5 正式隔离实测）

**结论：六类合成数据在旧包、升级后和回退后三阶段均实际读出；备份、安装、回退均退出 0。** 这验证了 #805 A2b 的隔离升级 / 回退读取链，不代表真实用户环境、完整桌面安装器或模型引用已验收。真实目录仅比较根目录元数据，不能证明其全部后代文件零变化；见限制。

### 包身份与操作

- 旧包：GitHub Release `v2.5.54` 的 `super-pinkie-windows-2.5.54-portable.zip`，SHA-256 `89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`；包内 `build-info.json` 为 `channel=release`、`version=2.5.54`、`commit=ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`，无 `core` 字段。
- 新包：**整条成功的**主线 CI [47130592668](https://github.com/Cle0726/super-pinkie/actions/runs/47130592668)，commit `e3dcbbf31e031b2b059beffae5c4cb48c3644ba6`（包含 #825）；`super-pinkie-windows` 归档实算 SHA-256 `5d036c83457f03ade8f633b688430f6a28a5d0e4cf4e8e3fbc3c5d9688a137a3`，与 GitHub artifact digest 一致。包内 `build-info.json`：`channel=cle`、`core=cle`、`coreVersion=2026.7.1-2-c.5`、`coreSha256=5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79`，commit 与该主线提交一致。
- `backup-current.py --yes` → `install-cle.py --yes` → `restore.py --yes` 均退出 0；子进程环境未设置 `CLE_EXPECT_CHANNEL`，安装以 `core=cle` 直接放行。三阶段各起一个隔离网关，用完关闭；未调用外部模型，provider 使用回环地址及合成凭据。假注册表为空、假计划任务不存在，因此不代表真实系统接口也测过。
- 回退阶段第一次 `sessions.list` 的 CLI 在 55 秒超时，网关已关闭后延长超时重试；以下回退读数来自重试，不隐去失败。

### 六类对照：文件在 vs 程序读得到

阶段 1 / 2 / 3 分别是旧包 / c.5 / 回退旧包；下表运行时读数三阶段均相同。文件逐项完整哈希在下一表，不能用文件存在代替读取。

| 类别 | 文件在（3 阶段） | 程序实际读得到（3 阶段） |
|---|---|---|
| 1 聊天 | `sessions.json` + 2 份 jsonl，三阶段哈希相同 | 隔离网关 `sessions.list` 读到 `k5a`/`k5b`；`chat.history` 各 6 条，逐一包含原始 `K5-CHAT-A-0` 至 `A-5`、`K5-CHAT-B-0` 至 `B-5`。 |
| 2 设置 | `prefs.json`、`session-titles.json` 不变；`openclaw.json` 见差异 | `pinkie.prefs.get` 读出 `defaultStyle=concise`、`customStyle=K5-STYLE-a1`；逐阶段直接调用对应包内 `SessionTitles.record(key)` 读取标题 `K5 会话A/B`；`pinkie.modelSetup.list` 从配置读出默认模型 `k5fake/k5-model-a`。这是实际代码路径调用，非桌面界面点击。 |
| 3 记忆 | `USER.md`、`MEMORY.md`、`memory/2026-12-03.md` 均不变 | 网关 `agents.files.get` 读出 `K5-MEM-USER-ORCHID`；`memory_get` 经本地 `/tools/invoke` 读出 `K5-MEM-LONG-ASTER` 和 `K5-MEM-DAY-CEDAR`。日期文件的 `agents.files.get` 不支持，改用实际 memory 工具；未调用 LLM，不能证明模型实际引用。 |
| 4 模型 | `openclaw.json`（见下） | `pinkie.modelSetup.list` 读出 `k5fake`、`k5-model-a/b` 与默认 `k5fake/k5-model-a`。 |
| 5 技能 | `k5-probe/SKILL.md`、extraDirs 下 `k5-extra/SKILL.md` 不变 | 包内 `skills list --json` 读到 `k5-probe`、`k5-extra`。 |
| 6 连接器 | `openclaw.json`（与模型共用） | `pinkie.connectors.list` 读到 `k5-http`（streamable-http，启用）和 `k5-local`（stdio，停用）。 |

### 文件清单与 SHA-256

| 隔离根内相对文件 | 升级前 SHA-256（回退后相同） | 升级后 SHA-256 |
|---|---|---|
| `extra-skills/k5-extra/SKILL.md` | `4ea1aef25970329e81d750d6c0c3be4a3bdc14d8c1fdef37e796092ed335e3cf` | `4ea1aef25970329e81d750d6c0c3be4a3bdc14d8c1fdef37e796092ed335e3cf` |
| `home/.openclaw/agents/main/sessions/2d68fb52-6342-4927-b7c1-6890a18725a0.jsonl` | `8eb4977ab01b6bf2f97fae7b8a12835eaaf21c628fe3cc991c31199b8a5d4841` | `8eb4977ab01b6bf2f97fae7b8a12835eaaf21c628fe3cc991c31199b8a5d4841` |
| `home/.openclaw/agents/main/sessions/595e9e43-1cbe-420f-a28f-22f463dbb286.jsonl` | `cd4a149155ef4b46617e717247a130d04559396c7796d3d0397cd17bca991e2e` | `cd4a149155ef4b46617e717247a130d04559396c7796d3d0397cd17bca991e2e` |
| `home/.openclaw/agents/main/sessions/sessions.json` | `2a547374fbc66d0e4d1978c4dced3e76cafc6c641de1d591f0b1f7b9e4aceeca` | `2a547374fbc66d0e4d1978c4dced3e76cafc6c641de1d591f0b1f7b9e4aceeca` |
| `home/.openclaw/openclaw.json` | `5c186e059c8ef3a1b0967de25bf9071990d353df7b14ff6cf971893fcd718771` | `106c8b9be14a8d09a39f58f90b98aa915f410744c8aea394fcae94a87fe3a1d0` |
| `home/.openclaw/workspace/MEMORY.md` | `b8cc3094682392391b24dff3d7e109d6b9f2124322287c5f9a3e059ee1a5cea6` | `b8cc3094682392391b24dff3d7e109d6b9f2124322287c5f9a3e059ee1a5cea6` |
| `home/.openclaw/workspace/USER.md` | `88b118929b56703e8e1e13507d2dc75883b21c3bca8b19fa873e82d3fc17aafd` | `88b118929b56703e8e1e13507d2dc75883b21c3bca8b19fa873e82d3fc17aafd` |
| `home/.openclaw/workspace/memory/2026-12-03.md` | `344dd312ec1c67bbda007d5386f4f43272059986aacb48325f2ea665e505b3b7` | `344dd312ec1c67bbda007d5386f4f43272059986aacb48325f2ea665e505b3b7` |
| `home/.openclaw/workspace/skills/k5-probe/SKILL.md` | `6ee15ce0764d01ea5b08297a7b0947ec14461a36a11077d3b742922778b3cfbc` | `6ee15ce0764d01ea5b08297a7b0947ec14461a36a11077d3b742922778b3cfbc` |
| `state/sessions/prefs.json` | `bb3b4dc46c1bc6ed18c546622655c5a13381aa7fd4fe8f267f59746ba2471234` | `bb3b4dc46c1bc6ed18c546622655c5a13381aa7fd4fe8f267f59746ba2471234` |
| `state/sessions/session-titles.json` | `38a9d6a4cf002386aec42ef0daf9663106ad07dabc3ff015ca2c7dd1c4754181` | `38a9d6a4cf002386aec42ef0daf9663106ad07dabc3ff015ca2c7dd1c4754181` |


### 指定回归测试

- `python -m unittest tests/build_channel_test.py tests/cle_pkg_win_test.py`：19 项通过。
- `node --test tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs`：9 项通过。

### 差异和限制

- 升级后仅 `openclaw.json` 的哈希变化；递归比较唯一新增 `/session/reset/mode=idle`，`models`、`mcp`、`gateway`、`logging`、`skills` 均未变。回退后该文件及其余 10 文件与升级前逐字节一致。用户 HOME 中已安装的扩展不会随 App 回退；回退阶段网关使用保留的扩展，不能称扩展版本也已回退。
- 隔离路径、假系统接口与随机回环端口均在临时根内；开始时及结束时 18789 监听数均为 0，隔离端口结束时无监听；真实 App 和配置目录根的存在状态及根最后修改时间前后相同。**这些只是根元数据和端点快照，不是对子目录所有文件的全量审计，也不是 OS 写入沙箱，因此不能据此证明正式环境全部内容零变化。** 未使用真实注册表或计划任务；未测正式安装器和实际 LLM 引用。
- 旧包插件 setup 和新包插件 setup 均在隔离 HOME 执行；没有复制真实用户数据。没有发版、推送用户更新或切换默认内核。

## 历史 c.4 预演（不作为本次正式证据）

## 结论（未完成验收）

已在合成数据上完成一次 `v2.5.54 → C.le. c.4 → v2.5.54` 的隔离预演：六类数据的关键字段及会话读出保留。但**不能据此宣称 K5-1 通过**：新包来自主线 CI 中成功的 Windows 构建任务，而该次整条 CI 随后被新主线运行取消；并且该包的 `build-info.json` 没有要求的 `core` 字段。后者可从包内 `runtime/runtime-manifest.json` 独立读到 `core=cle`、`coreVersion=2026.7.1-2-c.4`，但不能冒充 build-info 或成功 CI 的证据。具体身份与复现见 [证据摘要](K5-win-evidence-summary.md)。

## 做法

- 在 `F:/tmp/k5win-20261201/` 内用正式版便携包、独立 HOME、状态目录、备份、JSON 假注册表与假 schtasks；不使用桌面启动器，网关使用隔离配置和随机回环端口 13273，一次只起一个，用完停止。没有连接 18789。
- 合成两个会话、各三轮对话、设置、三份记忆文件、一个假 provider 的两个模型、两个技能及 HTTP/stdio 两个连接器；不复制真实用户数据。分别在旧包、新包、回退旧包三个阶段取文件清单及 SHA-256，再调用隔离网关读取会话、历史、模型、连接器和技能。
- 先运行旧包内四个插件 setup，再备份；安装新包并运行新包 setup；用 `restore.py` 回退。设备配对权限只在隔离配置中为合成设备授予。插件状态另用各阶段包内 `plugins list --json` 读取：本次网关不支持 `plugins.list` RPC，不能把 CLI 结果说成网关 RPC。

## 三阶段比较

| 类别 | 升级前 | 升级后 | 回退后 |
|---|---|---|---|
| 聊天 | 2 会话，各 6 条消息 | 同前 | 同前 |
| 设置 | 合成设置文件快照 | 哈希相同 | 哈希相同 |
| 记忆 | 三个合成记忆文件 | 哈希相同 | 哈希相同 |
| 模型 | 2 个模型及默认模型 | 关键字段相同 | 相同 |
| 技能 | 2 个合成技能 | 文件及读出相同 | 相同 |
| 连接器 | HTTP、stdio 各 1 | 关键字段相同 | 相同 |
| 插件 | 3 个 Pinkie 插件 CLI 状态 loaded | 相同 | 相同 |

17 个快照文件中升级后只有 `openclaw.json` 哈希变化；回退后 17 个全部与升级前一致。配置结构比较仅发现新增 `session`；模型、默认模型、连接器、网关及日志配置相同。新包 setup 增加默认配置，回退工具恢复备份的顶层配置。用户 HOME 下的插件安装文件不随 App 回退，故回退后的插件状态来自保留的用户扩展，不能理解为扩展版本也已回退。

## 修复与限制

- Windows 安装脚本原先只认 `channel=cle`；现改为有 `core` 时严格核对 `core=cle`，没有时才兼容旧 `channel=cle`。补充先红后绿的回归测试。Windows 构建也补写 core 身份字段，已有 CI 产物不会因此被追溯修改。
- 设置项只核对了合成的 `settings.json` 文件，没有证明该文件被桌面设置界面实际读取；记忆只核对了文件，没有验证模型能引用它们。不能把这两项文件保留等同于完整功能验收。
- 这次 Windows 隔离使用路径重定向和假系统接口，并非操作系统级写入沙箱；没有证明所有真实路径均不可写。真注册表、真计划任务和桌面安装器均未测试。
- 没有正式发版、打 tag 或推送用户更新；预演不是完整的 K5-1 验收，也不代表 K5-2 测试版使用验证完成。

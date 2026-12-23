## 接力卡（最后更新：2026-12-21，K7-D 隔离闭环）

- 状态：**已合并，K7-1★ 真实技能从历史 4/5 补到当前 5/5**。产品 [#941](https://github.com/Cle0726/super-pinkie/pull/941)、[#943](https://github.com/Cle0726/super-pinkie/pull/943)、[#1034](https://github.com/Cle0726/super-pinkie/pull/1034)、[#1174](https://github.com/Cle0726/super-pinkie/pull/1174) 均已入主线。#1034 保留 YAML 多行块，#1174 补单行特殊字符的安全引号。
- [Track K7-D](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7922501560)：`super-pinkie@3c1a290486234b089f488ef8b48af2f7621db158` × `cle-core@175c7ed89d4fa41b20bb79355b9c1f0a81d3abbe`。第五项 `huashu-nuwa` 真实仓安装后，Core 读回 344 字符的多行描述、报告 `eligible:true`，并实际进入技能提示词快照。是隔离技能发现与提示词验收，不是带账号真实 LLM 对话。
- 以下保留旧基准的历史接力记录与当时的未测项；不再表示当前在途或当前门禁状态。最终口径见 [K7 收口](K7.md#k7-最终收口2026-12-21)。

## 历史接力卡（2026-12-16 19:57 UTC+8，Dot iOS 协调 · 云端 Linux）

- 状态：**卡住，未自查通过，保持草稿**。K7-1★ 第五项历史实测失败且新头未补测，C2、C7 等证据未齐。
- 分支和 PR：[产品 #1034](https://github.com/Cle0726/super-pinkie/pull/1034)，分支 dot/20261216-k7-multiline-description；已核代码 HEAD 5f62f0490e3523ac21e4e17c1762b63e60b38e58。当前主线基准 ac1fd35b42432b364c7c536bac88124e8e1a1b7f。
- 已完成：仅改 services/mode-architecture/skill-convert.mjs 与 tests/skill-convert-fence.test.mjs。修正缩进分隔线误截和 YAML description 字面/折叠块丢失，保留原块写出，无新增依赖、不改调用路径。最新 main 加上述两文件重放树 474c4e3022cfc1d3029d67cd3daf2af22fc2da62，Node v24.24.0：多行回归 56/56、健康棘轮 7/7，单独合计 63/63；git diff --cached --check 通过。该工作区为全树检出，**只跑这两套定向，不是仓库全量**。[旧基线同代码头 Mac 独立复验](https://github.com/Cle0726/super-pinkie/pull/1034#issuecomment-7766807653)。
- 正在做：整理原头证据及整车缺项；[原头草稿完整 CI](https://github.com/Cle0726/super-pinkie/actions/runs/49769397133) 确为跳过，只有 [Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49769397327/job/153324008342) 成功。本轮不转正、不主动触发完整 CI；仓内文档发布后，新头的检查另计。
- 下一步：各稿原负责人按下表补自己证据；第 5 个真实技能需由有权限的验收方在批准的隔离环境复验。待同头 CI、适用★、双仓同步和冻结核实后交 Windows 协调，不由本席合并。
- 没推送的东西：截至上述代码头，无待推源码；未把整车组合或 Windows 本地候选推入本稿。
- 环境／正在跑的长操作：独立 Linux 云端工作区、Node v24.24.0；无网关、无服务端口、无后台任务。本轮整理未重跑测试。
- 踩过的坑：原代码把块标记误作描述；现有单行带冒号引号序列化另有[历史复现](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7727201306)，不在本稿范围。未取得 [Windows 本地候选](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7749438136)，不能认定内容等同。
- 待用户决定：无本轮须拍板项；第五项真机/授权未补，不降级门禁。

### 适用自查（不代签）

| 项 | 状态与证据 |
| --- | --- |
| C1★ M5 截图 | 没测。此稿无 UI 文件；整车含 #941 的 UI 选择变更，需另核当前组合画面和原基线，不改截图基线。 |
| C2★ 本地全量 Node 与相关 Python | 没测。当前树只有 56+7 定向；未跑 release-gate 全量与相关 Python，无 known-failures 改动。原头远端完整工作流跳过。 |
| C3★ 注入逐字对照 | 没测。#1034 无注入差分；五个老模式及 Metre 各 3 样例运行对照未做，不把静态白名单当通过。 |
| C4★ 正式环境前/后 | 没测。本席未触碰正式 App、配置或网关，当前云端回放无正式环境双快照；[Mac 原头只读记录](https://github.com/Cle0726/super-pinkie/pull/1034#issuecomment-7766807653)只覆盖其执行。 |
| C5★ 内部技术名 | 过（静态）。最新基准到回放树严格只有两路径；git diff --cached --quiet -- services/mode-architecture/openclaw-paths.mjs app core-manifest.json installer，及变更行 grep 的 OPENCLAW_、.openclaw、openclaw.json、openclaw 均无命中。 |
| C6 健康棘轮 | 过（当前回放树 7/7、原头 Code health 绿）；不等于完整 CI 或截图护栏反例。 |
| C7★ 双仓同步 | 没测齐。[产品当前 main 的 C.le. 内核](https://github.com/Cle0726/super-pinkie/actions/runs/49787181766/job/153385150360)成功；未确认 [当前内核 main 检查](https://github.com/Cle0726/cle-core/actions/runs/49781271789)有检出此产品 SHA 的反向测试证据，SYNC.md 未复核。 |
| K7-1★ 真实技能 | **没过：已有实证 4/5**。[Mac 原件](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7730573684)第五项 huashu-nuwa 落盘但未出现在技能列表/对话，按路径读取不等于调用；本头未重验第 5 项，也未重验真实预览、高亮、取消零残留。 |
| K7-2★ 至 K7-5★ | 本小项没测。不改 MCP、兼容层或权限策略；历史 Mac MCP 3/3 仅归其原件，K7-3～5 的兼容/安全项另轨，不据本卡结案。 |

### 整车清单（仍是三份独立分支）

| 草稿/精确代码头 | 独占路径 | 本车要补 |
| --- | --- | --- |
| [#1034](https://github.com/Cle0726/super-pinkie/pull/1034) 5f62f0490e3523ac21e4e17c1762b63e60b38e58 | services/mode-architecture/skill-convert.mjs；tests/skill-convert-fence.test.mjs | 真实第五、完整门禁、当前双仓证据。 |
| [#943](https://github.com/Cle0726/super-pinkie/pull/943) ff7c925592f599f1c4a4a8dba1aad35394da7a00 | services/mode-architecture/skill-repo-scan.mjs；tests/skill-repo-scan.test.mjs | 预览告警来源独立审查；[旧基线 Mac 已核](https://github.com/Cle0726/super-pinkie/pull/943#issuecomment-7736263430)，不能替代当前整车。 |
| [#941](https://github.com/Cle0726/super-pinkie/pull/941) 669b280db333145eeadcd39f4507942f46cdb301 | ui/injections/laolao-skill-install.js；tests/skill-install-ui.test.mjs | 同名目录选择及 M5，须按当前基线核 UI；[旧基线 Mac 核查与限制](https://github.com/Cle0726/super-pinkie/pull/941#issuecomment-7736261165)。 |

六路径不交叉。旧基准 995c5e5e 上六文件模拟 85/85，是隔离单元/模拟交互证据，并非 ac1fd35b 整车全量。三个代码头未变，不重复跑这批旧检查。无代码强制合先后；建议先收敛 #1034 → #943 → #941，各稿独立核同头门禁、前一稿进主线后重核下一稿；冻结、发布互斥及主线状态由 Windows 协调实核。不互改、不替代原稿，不换基线、不新增已知失败，不代签、不合并、不发版。

依据：[接力卡/合并规则](https://github.com/Cle0726/super-pinkie/blob/ac1fd35b42432b364c7c536bac88124e8e1a1b7f/briefs/program-1120/CONCURRENCY.md#L11-L48) · [通用 C1–C7 与 K7★](https://github.com/Cle0726/super-pinkie/blob/ac1fd35b42432b364c7c536bac88124e8e1a1b7f/briefs/cle-core-1120/ACCEPTANCE.md#L15-L23) · [K7 硬验收](https://github.com/Cle0726/super-pinkie/blob/ac1fd35b42432b364c7c536bac88124e8e1a1b7f/briefs/cle-core-1120/ACCEPTANCE.md#L83-L90)。

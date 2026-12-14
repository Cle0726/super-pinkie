# K8-0 S4 · 录包凭据形态检查接力

## 接力卡（最后更新：2026-12-13 16:02，Codex-Win-9v42）

- 状态：卡住；本机 C1/C2 未通过，C4 无法完整证明，新提交的 C7 尚待 CI。不得标自查通过或合并。
- 代码：cle-core [#860](https://github.com/Cle0726/cle-core/pull/860)，分支 `codex/k8-recording-redaction`，提交 `dbb6d10afce2134c6971e29ceb2a152a5bcd3d3f`，所依 core main `6b8b5767449e1796cd762cb459e7edeb38dac9a1`。本记录只作为代码 PR 的配套接力，不是重复认领。
- 已完成：仅在录包检查的递归字符串分支识别原有凭据形态，覆盖数组、根字符串；修复前新增回归失败、修复后通过。变基前后产品差异 patch-id 均为 `da555b1b6803822783142e2cafe63bc9904c4ae6`。变基后 Windows 隔离测试分片 8 文件 104/104 通过，日志 `F:\tmp\pinkie-k8-0-exec-9v42\rebase-6b8b-tests.log`。
- 下一步：等新 CI 和 super-pinkie [#951](https://github.com/Cle0726/super-pinkie/pull/951) 的修复及 main CI，核对最新两仓 main、独占文件和冻结，再重测候选包及逐条自查。C1/C2/C4 没有达到既定要求前保持草稿，不以旧结果代签。
- 环境：代码工作区 `C:\Users\34786\.codex\worktrees\k8-recording-redaction\cle-core`；隔离 HOME/APPDATA/TEMP 在 `F:\tmp\pinkie-k8-0-exec-9v42`。旧分支提交保存在该 clone 的 `refs/codex/backup/k8-recording-before-6b8b5767`。不碰正式 App、真实用户数据或 18789。
- 正在跑的长操作：GitHub CI（以 #860 checks 为准）；Windows 候选包全量门禁准备于 2026-12-13 15:49 PST 启动，预计 25–35 分钟：在独立工作区运行 `node tools/release-gate/run-tests.mjs --jobs 2`，显式 `PINKIE_CORE=cle` 和本 PR CI 包，HOME/APPDATA/TEMP 使用 `C:\Users\34786\.codex\worktrees\k8-860-candidate-gate-9v42` 下独立目录；日志该目录 `full-candidate-gate.log`。包 SHA-256 `6278c7d1782b792699dfda73d51cd2cea63bcceeb3e69feaf7bba30f27ad337e`，来自 run 49179885016 的 Windows 构建，已校验随包 sha256。截图更新关闭；若考试后营地测试失败，不绕过。
- 第二路长操作：准备于 2026-12-13 16:02 PST 在独立工作区/独立 HOME/TEMP、假服务端口 5285 比较最新 core main 6b8b5767 与本 PR dbb6d10a 的 Windows CI 包，各 24 场景，基线重复两次验证稳定性；预计 10–20 分钟。脚本 `C:\Users\34786\.codex\worktrees\k8-c1-compare-9v42\compare-pr860-6b8b.mjs` SHA-256 `a9d003a861ac8dd122b53d930f1c7c75d2e756d60c36894f56480229a22878c8`，输出同目录 comparison 和 comparison.log。基线包 SHA-256 `2a42785d9802abee1de34bfa528c7d149a62ab61dea1fa7a4923097bb0b5d03e`；候选包见上一条。此测试不能代替 0.1% 基线验收。
- 踩过的坑：先前误将门禁脚本 `--help` 当作帮助，实际短暂启动未完整隔离的部分门禁，已终止并在 [#860 留言](https://github.com/Cle0726/cle-core/pull/860#issuecomment-7674855945) 记账；开工前无完整正式环境基线，不能断言 C4 通过。并行许可取证另一次 HOME 配置失误见 [#952](https://github.com/Cle0726/super-pinkie/pull/952)，同样不能由顶层时间戳证明全部间接影响不存在。
- 待用户决定：暂不申请把 #938 的例外用于本项；不发版、不打 tag、不切换默认内核、不清理旧路。

## 当前自查证据与缺口

| 项 | 当前结论和依据 |
|---|---|
| C1 ★ | **没过**。未改动的 super-pinkie `2f64b8a8` 在 Windows 严格截图比较有超 0.1% 的画面；旧 core base `77b141c4` 与旧候选 `3d879bf0` 的 24 场景同机对照各 0 像素差，base 两次亦均 0，但不能替代基线通过，也不证明变基后的候选。结果 `F:\tmp\pinkie-k8-exec-8c44\comparison\summary.json`。 |
| C2 ★ | **没过**。固定依赖下、未指定候选内核的 super-pinkie 默认路径完整门禁：669 文件、22 条失败结果、2 条既有跳过；它不是候选包门禁。日志 `F:\tmp\pinkie-k8-exec-9v42\full-gate-pinned.log`。 |
| C3 ★ | **部分**。super-pinkie main 2f64b8a8 的隔离假插件采样，与 CI 固定参照 cb7931c30 的 5 个老模式 + Metre 各 3 条样例对比通过；Metre 已校验，路径/分隔符替换均为 0。工具未加载本 PR 的候选内核包，不能代替候选运行时的完整 C3。 |
| C5 ★ | **部分**。两份分支的 package.json / 路径解析文件与各自最新 core base 相同；隔离源代码检查默认目录、配置名及两项覆盖变量通过，包名 openclaw、版本 2027.1.1。未核完整候选包与全部变量，不能记整项通过。 |
| C4 ★ | **未能完整证明**，原因见事故记录；已检查配置文件和 App 顶层目录时间戳，但不是完整的前后快照。 |
| C6 | super-pinkie main 隔离健康棘轮 7/7；故意加一处 `!important` 时失败，恢复后通过；视觉按钮平移反例也确实触发差异。需要针对最终基线重核。 |
| C7 ★ | 旧提交 `3d879bf0` 的 [CI run 49096200318](https://github.com/Cle0726/cle-core/actions/runs/49096200318) 全绿；新提交 CI 在运行，不能沿用旧结论。 |

本项只修合成录包校验脚手架；目前没有证据证明该函数已接入生产运行路径，也不声称覆盖所有凭据形态。没有修改截图基线、阈值或 known-failures。
## C3 局部复核（2026-12-13，Windows）

- CI 固定参照树 `cb7931c30ef82b7ac591bec456bd0c2bb7ee048f` 在独立工作区；用当前工具从参照树采集到临时文件 `F:\tmp\pinkie-k8-c3-exec-9v42\reference.json`，未覆盖仓库基线。先设 `PINKIE_CORE=openclaw` 采集，再以 `PINKIE_CORE=cle` 对当前 super-pinkie main `2f64b8a8` 运行 `node tools/metre/inject-inventory.mjs --verify-baseline <临时文件> --require-metre`。
- 输出 `ok: true`、`metreChecked: true`、`profileReplacements: 0`、`portableMatches: 0`、`diffs: []`；五旧模式总哈希两边均 `567b1fa1c3ef0806c84cc8d72ae670a4da6973444cbe5279f0399d5dad064b66`。随后 `tests/metre-inject.test.mjs` 7/7。日志在同一临时目录。
- 这是该工具模拟插件的文本对照，不启动或安装 #860/#861 候选内核；不能把环境变量切换说成候选包端到端验证。
## C5 局部复核（2026-12-13，Windows）

- 隔离 HOME 下执行 `F:\tmp\pinkie-k8-c5-exec-9v42\identity-check.mjs`：#860 和 #861 的源代码均返回默认状态目录末尾 `.openclaw`、配置名 `openclaw.json`，`OPENCLAW_STATE_DIR` 和 `OPENCLAW_CONFIG_PATH` 覆盖断言通过；两份 package.json 的 `name=openclaw`、`version=2027.1.1`。日志分别为同目录 `identity-860.log` / `identity-861.log`。
- 两个代码 PR 相对其 base 的 diff 均未修改 `src/config/paths.ts` 或 `package.json`；对新增/删除行做指定名字和变量模式搜索无命中。这不是对所有环境变量及最终安装包的完整检查。
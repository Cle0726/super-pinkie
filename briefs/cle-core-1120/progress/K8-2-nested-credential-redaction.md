# K8-2 · 适配器事件嵌套字段清理接力

## 接力卡（最后更新：2026-12-13 15:58，Codex-Win-9v42）

- 状态：卡住；旧提交 C7 未通过，最新提交 CI 尚待结果；本机 C1/C2/C4 仍未满足，保持草稿。
- 代码：cle-core [#861](https://github.com/Cle0726/cle-core/pull/861)，分支 `codex/k8-2-bridge-cred-4f82`，提交 `86f9ff1a2ea45ed0b3d138283d438117b0ddde5a`，所依 core main `6b8b5767449e1796cd762cb459e7edeb38dac9a1`。本记录是代码 PR 的配套接力，不重复认领。
- 接手：用户明确授权“授权现在接手”；原协作者的未提交文件先逐字节备份，见 `C:\Users\34786\.codex\worktrees\k8-2-bridge-cred-4f82\takeover-7c2e-20261213-0259` 和该目录 SHA256SUMS。
- 已完成：对 JSON 形态的事件/审批嵌套字段做不修改原输入的清理；顶层与嵌套层统一保留普通字段及已知数值用量字段，覆盖深层 JSON、待审批、决策和失败重试。新顶层反例在旧策略下缺少 secretary 和数值 input_tokens，修复后通过；敏感字段和字符串型伪用量仍过滤。当前提交隔离目标分片 24 文件 212/212、格式检查通过；日志 `F:\tmp\pinkie-k8-2-exec-9v42\final-86f9-tests.log`。初次变基前后的 patch-id 均为 `0019efe6eddaa11c2ff3fac7f16a2b7ea0df1cc8`，之后另有本次顶层修正提交。
- 下一步：等 super-pinkie [#951](https://github.com/Cle0726/super-pinkie/pull/951) 修复和 main CI 后，基于届时最新 main 重跑候选 C7；核对本地完整门禁、截图和其余必验项。只要任一 ★ 未过，不标自查通过、不合并。
- 环境：代码工作区 `C:\Users\34786\.codex\worktrees\k8-2-bridge-cred-4f82\cle-core`；本次复测 HOME/APPDATA/TEMP 在 `F:\tmp\pinkie-k8-2-exec-9v42`。旧分支提交在该 clone 的 `refs/codex/backup/k8-2-before-6b8b5767`。不碰正式 App、真实用户数据或 18789。
- 正在跑的长操作：新提交 GitHub CI（状态以 #861 当前 checks 为准）；无本任务本机全量门禁进程。
- 踩过的坑：旧提交 f05b31fa 的类型感知窄范围 oxlint 有 11 条诊断，与旧 HEAD 对照逐项一致；最新提交尚未重跑，不称全仓 lint 通过。正式环境隔离证据不能补成完整前后快照：误启动门禁见 [#860](https://github.com/Cle0726/cle-core/pull/860#issuecomment-7674855945)，并行许可取证 HOME 失误见 [#952](https://github.com/Cle0726/super-pinkie/pull/952)。
- 待用户决定：不自动沿用仅适用于 #938 的例外；不发版、不打 tag、不切换默认内核、不清理旧路。

## 当前自查证据与缺口

| 项 | 当前结论和依据 |
|---|---|
| C1 ★ | **未通过完整本机截图验收**；super-pinkie main Windows 既有严格截图超差，#860 旧候选对照不能替代本提交的截图测试。 |
| C2 ★ | **没过**。super-pinkie `2f64b8a8` 默认路径本机隔离门禁 669 文件有 22 条失败结果、2 条既有跳过，不是本 PR 候选内核完整门禁。 |
| C3 ★ | **部分**。super-pinkie main 2f64b8a8 的隔离假插件采样，与 CI 固定参照 cb7931c30 的 5 个老模式 + Metre 各 3 条样例对比通过；Metre 已校验，路径/分隔符替换均为 0。工具未加载本 PR 的候选内核包，不能代替候选运行时的完整 C3。 |
| C5 ★ | **部分**。两份分支的 package.json / 路径解析文件与各自最新 core base 相同；隔离源代码检查默认目录、配置名及两项覆盖变量通过，包名 openclaw、版本 2027.1.1。未核完整候选包与全部变量，不能记整项通过。 |
| C4 ★ | **未能完整证明**，仅有局部元数据证据。 |
| C6 | super-pinkie main 健康棘轮 7/7 和反例通过；最终基线仍需复核。 |
| C7 ★ | 旧提交 `09747a9e` 的 [CI run 49128248583](https://github.com/Cle0726/cle-core/actions/runs/49128248583) Linux/Windows/macOS 成功，但 C7 在学习营地已考卡文字对比度失败。只改变隔离测试进程日期可复现从通过变失败；详情见 [#861 留言](https://github.com/Cle0726/cle-core/pull/861#issuecomment-7682619132)。#951 当前 Windows 局部补测 10/10，但未合并，不能将本 C7 标绿。新提交 CI 尚待结果。 |

安全边界：现有实现针对 JSON 形态、按字段名清理；自定义原型对象沿用旧行为，普通字符串中的凭据形态不属于本项覆盖。测试使用合成数据，不是三家真实 CLI/账号验收。
## C3 局部复核（2026-12-13，Windows）

- CI 固定参照树 `cb7931c30ef82b7ac591bec456bd0c2bb7ee048f` 在独立工作区；用当前工具从参照树采集到临时文件 `F:\tmp\pinkie-k8-c3-exec-9v42\reference.json`，未覆盖仓库基线。先设 `PINKIE_CORE=openclaw` 采集，再以 `PINKIE_CORE=cle` 对当前 super-pinkie main `2f64b8a8` 运行 `node tools/metre/inject-inventory.mjs --verify-baseline <临时文件> --require-metre`。
- 输出 `ok: true`、`metreChecked: true`、`profileReplacements: 0`、`portableMatches: 0`、`diffs: []`；五旧模式总哈希两边均 `567b1fa1c3ef0806c84cc8d72ae670a4da6973444cbe5279f0399d5dad064b66`。随后 `tests/metre-inject.test.mjs` 7/7。日志在同一临时目录。
- 这是该工具模拟插件的文本对照，不启动或安装 #860/#861 候选内核；不能把环境变量切换说成候选包端到端验证。
## C5 局部复核（2026-12-13，Windows）

- 隔离 HOME 下执行 `F:\tmp\pinkie-k8-c5-exec-9v42\identity-check.mjs`：#860 和 #861 的源代码均返回默认状态目录末尾 `.openclaw`、配置名 `openclaw.json`，`OPENCLAW_STATE_DIR` 和 `OPENCLAW_CONFIG_PATH` 覆盖断言通过；两份 package.json 的 `name=openclaw`、`version=2027.1.1`。日志分别为同目录 `identity-860.log` / `identity-861-86f9.log`。
- 两个代码 PR 相对其 base 的 diff 均未修改 `src/config/paths.ts` 或 `package.json`；对新增/删除行做指定名字和变量模式搜索无命中。这不是对所有环境变量及最终安装包的完整检查。
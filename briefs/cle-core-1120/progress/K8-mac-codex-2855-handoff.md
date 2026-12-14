# K8 Mac 内核草稿接力

## 接力卡（最后更新：2026-12-14 00:42 PST，Codex-Mac-2855）

- 状态：进行中；以下内核 PR 都是草稿，尚未满足合并门禁。
- 本卡分支/PR：`codex/k8-handoff-2855`，[super-pinkie #955](https://github.com/Cle0726/super-pinkie/pull/955)。
- 当前主线：产品 `17fe08c00d49b388a9d144aaf3c8fec5febaac88`；内核 `f0641f817d9a760615dbfc4d5b42944f1e26e395`。#867/#881 基于 `97ebf176`，其余五单基于 `7836189e`；合并前须同步并按新头复验。此卡是时间点记录，续做前重新 fetch 和核对 PR 实际头。
- 已完成：下表各修复已推送、目标测试和当前头 CI 状态已记录；各 PR 最新留言也有独立接力。
- 正在做：产品 [#951](https://github.com/Cle0726/super-pinkie/pull/951) 已合到 `17fe08c0`，产品主线 Windows 重试通过；内核 `6b8b5767` 的 [C7 第 2 次](https://github.com/Cle0726/cle-core/actions/runs/49167729862/job/151312235196) 确认读取该产品提交并通过，内核 `7836189e` 主线 CI 也已通过。内核 main 随后前进至 `97ebf176`；继续遵守协调者的串行合并规则。
- 下一步：先解决 Mac 隔离 C2 的浏览器网络护栏，再运行产品侧全量门禁；仅能证明所用产品提交和包，不替代每个未合内核草稿的集成验证。七单当前头 CI 均已通过实际调度的检查与 C7，#978 没有调度 macOS/Windows；先前 #950 的旧头 macOS 取消与 OOM 原因仍未证实。补齐 C1–C6、棘轮与截图等必过项及真实平台验证后，才考虑按串行规则合并。
- 没推送的东西：本卡涉及的七个内核草稿均已推送；其他会话的工作区不归本卡管理。
- 环境：本卡工作区 `/Users/Admin/.codex/worktrees/k8-handoff-2855/super-pinkie`；C2 隔离准备目录 `/private/tmp/pinkie-c2-2855.k9t5n8`。内核独立工作区见下表；没有本卡正在运行的后台进程或占用端口。#867 的独立进程验证脚本和合成数据在 `/private/tmp/pinkie-k81-process-gug8ja17/`，是本机临时证据而非可移植工件。
- 正在跑的长操作：无；C2 未启动。隔离目录已下载 Playwright 1.64.1 / ws 8.23.0 和匹配清单 SHA 的 C.le. 包；使用隔离 HOME 的小范围健康度、归属及 WebKit 营地测试 10/10 通过，但不足以证明安全隔离或全量门禁。
- 踩过的坑：全量测试既需要回环网络，又必须禁止访问正式 18789。新版 sandbox 对 Node 进程通过随机端口、IPv4/IPv6、绑定及其他用户目录读取反例；但 WebKit 在同一 profile 下仍能访问被禁止的**合成随机端口**，服务器实收 1 次请求。原因未确认，不能推断浏览器子进程也受网络限制；`/private/tmp/pinkie-c2-2855.k9t5n8/isolation.sb` 不可用于完整 C2。两个随机监听都不是 18789，未连接正式网关。另：#950 的 macOS tsdown 曾在 10GB Node 堆溢出；C7 曾统一卡在产品营地日间文字对比度，不得改阈值或盲重跑。
- 待用户决定：本卡不请求发布或切换；K5 试用对象、正式发布与默认切换仍依原计划。

## 当前精确头和证据

| 内核 PR / 头 | 变更与本机证据 | 当前头 CI / 未完成项 |
|---|---|---|
| [#867](https://github.com/Cle0726/cle-core/pull/867) `2f6bd4bfcfe1622a4bab6d89a4cbf5a108f3b6e0` | 同步 `97ebf176` 后，网关 RPC/隔离 WebSocket 42/42、Metre 客户端及应用 95/95、控制台客户端 23/23；两个独立隔离网关进程与真实 WebSocket 重启对照重跑通过。工作区 `/Users/Admin/.codex/worktrees/k8-1-restart-2855/cle-core`。 | 新头 CI 含 C7 通过；旧头 [C7](https://github.com/Cle0726/cle-core/actions/runs/49147328317/job/151192003023) 失败于 #951 营地对比度。未验真实模型与完整 App。 |
| [#881](https://github.com/Cle0726/cle-core/pull/881) `a93830e7272dc4cf6500f059b76675e94a1ec42d` | 识别 Codex `item/tool/requestUserInput`；同步 `97ebf176` 后合成测试 164/164。工作区 `/Users/Admin/.codex/worktrees/k8-2-codex-input-2855/cle-core`。 | 新头 CI 含 C7 通过，不能称端到端完成：在途 #861 占用的 bridge 投影仍把 `user_input` 当执行审批且丢弃完整问题；`thread-events.ts` 的回答也尚未送回后端。等独占依赖解决后联调。 |
| [#941](https://github.com/Cle0726/cle-core/pull/941) `2501dd4e3b9775a00bafb9cd7b2808aa8a8ab383` | Antigravity Windows `.cmd` 启动转义；同步 `7836189e` 后 Mac 合成 112 通过、4 个 Windows 测试跳过，命令工具 4/4。工作区 `/Users/Admin/.codex/worktrees/k8-2-acp-cmd-2855/cle-core`。 | 新头 CI 含 C7 通过；新增 Windows 原生用例在 Mac 跳过，现有 Windows CI 未执行该文件；需要 Windows 机器按 PR 命令补验。 |
| [#950](https://github.com/Cle0726/cle-core/pull/950) `49c834e38e6436c595ba331ffae5b4923b2a581f` | stderr 跨块字段脱敏、UTF-8 解码、过长行和常见终端控制序列处理；同步 `7836189e` 后相关 16 文件 312/312，oxlint/oxfmt/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-2-stderr-chunks-2855/cle-core`。 | 最新头 CI 含 C7 通过；旧头 `99ecce66` 的 [macOS](https://github.com/Cle0726/cle-core/actions/runs/49185660712/job/151308657335) 被取消、C7 跳过，更早头 `1bfaab9e` 的 [macOS tsdown](https://github.com/Cle0726/cle-core/actions/runs/49172599228/job/151266707421) 堆溢出，原因均未定。只识别有限凭据格式与常见控制序列，未验真实引擎。 |
| [#968](https://github.com/Cle0726/cle-core/pull/968) `b5c358218c254d1ac2e7debf2845d6a0c29ec991` | 限制额度错误的 `resetAt` 文本；同步 `7836189e` 后相关 28 文件 412/412，oxlint/oxfmt/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-2-reset-validation-2855/cle-core`。 | 新头 CI 含 C7 通过。真实供应方时间格式未验，非 ISO 字符串会被丢弃。 |
| [#970](https://github.com/Cle0726/cle-core/pull/970) `0e02b1e9dad805049a6ee5bca9582af7892bd331` | Claude watchdog 启动错误时尽力清理子进程；同步 `7836189e` 后相关 12 文件 264/264，Mac 真实隔离子进程回归通过，oxlint/oxfmt/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-2-process-start-cleanup-2855/cle-core`。 | 新头 CI 含 C7 通过；未验 Windows 真机和真实 Claude，组回收是尽力而为。 |
| [#978](https://github.com/Cle0726/cle-core/pull/978) `c49228e154a619f0bc3e96edc52179f095efe517` | 已连接过的会话由离线进入连接时显示重连；同步 `7836189e` 后相关 4 文件 131/131，oxlint --no-ignore/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-1-connection-banner-2855/cle-core`。 | 新头 CI 已运行项含 C7 通过，macOS/Windows 未调度；未接真实网关或完整 App。 |

## 共通验收缺口

- 全部草稿：完整本地 Node 全量门禁（C2）、棘轮/截图反例与对应带星验收未逐项完成；正式环境未修改不等于已经完成 C4 的逐项证据。不能将目标测试或 CI 代替完整验收。#955 @ `51be305c` 的 Windows 测试第 1 次有三例同一页面加载超时，第 2 次通过；只说明重试结果，不对原因定性。
- 每次推送前重新看 PR 留言、认领池和两仓最新 main；发现接手或文件冲突按并发规则停下协调。不要修改他人独占分支。
- 本卡只收录 Codex-Mac-2855 负责的范围；其他执行者成果及独占文件以 #805 和各自接力卡为准。

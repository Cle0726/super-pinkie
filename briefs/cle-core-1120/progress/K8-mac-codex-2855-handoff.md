# K8 Mac 内核草稿接力

## 接力卡（最后更新：2026-12-13 16:32 PST，Codex-Mac-2855）

- 状态：进行中；以下内核 PR 都是草稿，尚未满足合并门禁。
- 本卡分支/PR：`codex/k8-handoff-2855`，[super-pinkie #955](https://github.com/Cle0726/super-pinkie/pull/955)。
- 基准：产品 main `2f64b8a8fe5d1ab6d97a8a6067550728207f7488`；内核 main `6b8b5767449e1796cd762cb459e7edeb38dac9a1`。此卡是时间点记录，续做前重新 fetch 和核对 PR 实际头。
- 已完成：下表各修复已推送、目标测试和当前头 CI 状态已记录；各 PR 最新留言也有独立接力。
- 正在做：等待产品 [#951](https://github.com/Cle0726/super-pinkie/pull/951) 的协调与主线 CI，继续挑选无占用的计划内工作；不并发合主线。
- 下一步：#951 真正合并并完成主线 CI 后，先检查其是否成为 C7 实际基准；再逐个复核下面的原头和失败日志。#950 新头 CI 正在跑，旧头 macOS OOM 原因仍需核实。补齐 C1–C6、全量门禁、棘轮与截图等必过项及真实平台验证后，才考虑按串行规则合并。
- 没推送的东西：本卡涉及的七个内核草稿均已推送；其他会话的工作区不归本卡管理。
- 环境：本卡工作区 `/Users/Admin/.codex/worktrees/k8-handoff-2855/super-pinkie`。内核独立工作区见下表；没有本卡正在运行的后台进程或占用端口。#867 的独立进程验证脚本和合成数据在 `/private/tmp/pinkie-k81-process-gug8ja17/`，是本机临时证据而非可移植工件。
- 正在跑的长操作：无。
- 踩过的坑：#950 的 macOS tsdown 在 10GB Node 堆上溢出，不能把其他 PR 的 macOS 成功当本单通过；C7 曾统一卡在产品营地日间文字对比度，不得改阈值或盲重跑。
- 待用户决定：本卡不请求发布或切换；K5 试用对象、正式发布与默认切换仍依原计划。

## 当前精确头和证据

| 内核 PR / 头 | 变更与本机证据 | 当前头 CI / 未完成项 |
|---|---|---|
| [#867](https://github.com/Cle0726/cle-core/pull/867) `70bb92d85fd5f17acdddd379aa634ff4a66febac` | 网关重启后的事件流 ID 与重放恢复；控制台 39/39、网关 RPC/隔离 WebSocket 42/42，另用两个独立隔离网关进程和真实 WebSocket 检验重启。工作区 `/Users/Admin/.codex/worktrees/k8-1-restart-2855/cle-core`。 | 常规 CI 通过；[C7](https://github.com/Cle0726/cle-core/actions/runs/49147328317/job/151192003023) 失败于 #951 营地对比度。未验真实模型与完整 App。 |
| [#881](https://github.com/Cle0726/cle-core/pull/881) `ca215ccea4403915478f189def051ea307af5688` | 识别 Codex `item/tool/requestUserInput`；合成测试 164/164。工作区 `/Users/Admin/.codex/worktrees/k8-2-codex-input-2855/cle-core`。 | 当前头 CI 全绿，但不能称端到端完成：在途 #861 占用的 bridge 投影仍把 `user_input` 当执行审批且丢弃完整问题；`thread-events.ts` 的回答也尚未送回后端。等独占依赖解决后联调。 |
| [#941](https://github.com/Cle0726/cle-core/pull/941) `ec7c74470f6da78e53e6748ee67e7813ffd4b121` | Antigravity Windows `.cmd` 启动转义；Mac 合成测试通过。工作区 `/Users/Admin/.codex/worktrees/k8-2-acp-cmd-2855/cle-core`。 | 常规 CI 通过；[C7](https://github.com/Cle0726/cle-core/actions/runs/49140684239/job/151166568977) 失败于 #951。新增 Windows 原生用例在 Mac 跳过，现有 Windows CI 未执行该文件；需要 Windows 机器按 PR 命令补验。 |
| [#950](https://github.com/Cle0726/cle-core/pull/950) `99ecce6631dddb5ecedbb9f28f3e597201276b79` | stderr 跨块字段脱敏、UTF-8 解码、过长行和常见终端控制序列处理；相关 16 文件 312/312，oxlint/oxfmt/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-2-stderr-chunks-2855/cle-core`。 | 新头 CI 待跑；旧头 `1bfaab9e` 的 [macOS tsdown](https://github.com/Cle0726/cle-core/actions/runs/49172599228/job/151266707421) 堆溢出，C7 跳过，根因未定。只识别有限凭据格式与常见控制序列，未验真实引擎。 |
| [#968](https://github.com/Cle0726/cle-core/pull/968) `6b3d23057c8d1fb90591a8950eb045f1b7f5e636` | 限制额度错误的 `resetAt` 文本；相关 28 文件 412/412，oxlint/oxfmt/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-2-reset-validation-2855/cle-core`。 | 常规 CI 成功；[C7](https://github.com/Cle0726/cle-core/actions/runs/49173038442/job/151271393816) 唯一失败为 #951。真实供应方时间格式未验，非 ISO 字符串会被丢弃。 |
| [#970](https://github.com/Cle0726/cle-core/pull/970) `5e6b075f0f88f82651ca6c4cf530784195534e53` | Claude watchdog 同步及异步启动错误时尽力清理子进程；相关 12 文件 264/264，Mac 真实隔离子进程回归通过，oxlint/oxfmt/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-2-process-start-cleanup-2855/cle-core`。 | 常规 CI 成功；[C7](https://github.com/Cle0726/cle-core/actions/runs/49179027689/job/151292084327) 唯一失败为 #951。未验 Windows 真机和真实 Claude，组回收是尽力而为。 |
| [#978](https://github.com/Cle0726/cle-core/pull/978) `783a21d10a9fce34dc6493f5bf73628be3cd9f3a` | 已连接过的会话由离线进入连接时显示重连；相关 4 文件 131/131，oxlint --no-ignore/diff 通过。工作区 `/Users/Admin/.codex/worktrees/k8-1-connection-banner-2855/cle-core`。 | scope/Metre/Linux 成功，[C7](https://github.com/Cle0726/cle-core/actions/runs/49179365675/job/151290201681) 唯一失败为 #951；本次 CI 未列 Windows/macOS 作业。未接真实网关或完整 App。 |

## 共通验收缺口

- 全部草稿：完整本地 Node 全量门禁（C2）、棘轮/截图反例与对应带星验收未逐项完成；正式环境未修改不等于已经完成 C4 的逐项证据。不能将目标测试或 CI 代替完整验收。
- 每次推送前重新看 PR 留言、认领池和两仓最新 main；发现接手或文件冲突按并发规则停下协调。不要修改他人独占分支。
- 本卡只收录 Codex-Mac-2855 负责的范围；其他执行者成果及独占文件以 #805 和各自接力卡为准。

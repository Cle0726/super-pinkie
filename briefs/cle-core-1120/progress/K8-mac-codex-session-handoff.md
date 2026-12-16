# K8 Mac 本会话接力卡

最后核对：2026-12-14 00:40 PST，Codex-Mac-session。状态：**开发草稿，未完成全部自查，未合并、未发版**。这是本会话的 8 单；其他 Mac 线见 #955 的独立接力卡，互不接管。

- 基准：super-pinkie `17fe08c00d49b388a9d144aaf3c8fec5febaac88`；本次核对的 cle-core main `f0641f817d9a760615dbfc4d5b42944f1e26e395`。下面八单都落后于此基准；旧头 CI 通过不替代最新基准复验。
- 协调：#951 已合，内核主线继续串行推进。八单均为草稿、未完成完整自查和评审；不得并发合并或自行发版。
- 安全边界：所有功能测试用合成数据、回环临时端口或 mock；未连正式 18789、未用真实外部引擎或用户账号。真实引擎、完整 App、跨平台人工验收均未由本线代签。

| cle-core 草稿 | 当前头 | 已做与定向证据 | 原头 CI / 缺口 |
|---|---|---|---|
| [#868](https://github.com/Cle0726/cle-core/pull/868) 审批受限参数 | `cd50d42ea30a892695b39c5bce45c2665e27f9f4` | 基于 `7836189e`；受限规则不误判无条件允许，61/61、lint / diff 通过 | 同头 scope / Metre / Linux 通过，C7 首轮 B82 等待超时，重跑通过；根因未确定，完整自查与评审待核 |
| [#874](https://github.com/Cle0726/cle-core/pull/874) 后台任务重连 | `4a2c7898bf15c098df29670b13eede9b22d19131` | 基于 `97ebf176`；重连/RPC/前端联动 54/54、lint / diff 通过 | 同头 scope / Metre / Linux / C7 通过；完整自查与评审待核 |
| [#878](https://github.com/Cle0726/cle-core/pull/878) 外部声部发消息 | `f3f9b7912757cce0140a720753a1f886db278f7d` | 基于 `66ca8193`；合成 bridge 接真实 handler、按钮和 board client 73/73、lint / diff 通过 | 同头 scope / Metre / Linux / C7 通过；真实引擎与完整自查未验 |
| [#880](https://github.com/Cle0726/cle-core/pull/880) 节目单状态 | `8e0e0bc45480cd10aa304917a347c26d505efdad` | 基于 `66ca8193`；投影/卡片/控制器 61/61，合成卡片 Chrome 截图三种标签正常 | 同头 scope / Metre / Linux / C7 通过；本机组件截图不代表完整 App 或项目规定界面验收 |
| [#882](https://github.com/Cle0726/cle-core/pull/882) 外部会话校验 | `4070c8d18b8729fe19cb0ddbd57b00c564383f41` | 基于 `66ca8193`；bridge/dispatch/审批 67/67；与 #887 旧头组合合成前端 85/85、网关 4/4 | 同头 scope / Metre / Linux / C7 通过；真实外部引擎、完整 App 与 C2 未验 |
| [#887](https://github.com/Cle0726/cle-core/pull/887) 外部引擎启动时停止 | `2349c4c432a875686b210ad31860feb2155ae700` | 基于 `66ca8193`；前端 69/69、真实 bridge/RPC 接合成 runtime 网关 4/4；与 #882 组合合成验证见上 | 同头 scope / Metre / Linux / Windows / macOS / C7 通过；真实引擎、完整 App 与 C2 未验 |
| [#945](https://github.com/Cle0726/cle-core/pull/945) 网关连接与握手 | `13f3fd3d9dd93a0397be857564754787a3c66956` | 基于 `7836189e`；网关、回环、bridge、重连 56/56、lint / diff 通过 | 同头 scope / Metre / Linux / C7 通过；C7 的 home-chat-night 通过一次，旧头 0.6796% 截图差异原因未明 |
| [#969](https://github.com/Cle0726/cle-core/pull/969) Claude 审批隔离 | `acab734f39af40426d7d2aeb6d2c943a65f7aba9` | 基于 `66ca8193`；Claude / bridge / provider / RPC 网关 14 文件 232/232、oxfmt / oxlint / diff 通过 | 同头 scope / Metre / Linux / Windows / macOS / C7 通过；真实 Claude、跨平台真机及完整 C2 未验 |

## 接手和下一步

1. 先读本卡、各 PR 正文和最新评论；每次推送前检查是否有人已接手。不得动其他会话工作区或覆盖未提交内容。以 GitHub 当前头及 CI 为准。
2. 八单当前头各自的 CI 均通过；#868 C7 曾超时，重跑通过，根因未定；#945 旧截图差异原因未明，新头用例通过一次。同步最新基准后仍须重新验各自新头。
3. 对拟推进的每单在自己的隔离工作区同步最新内核 main，重跑各 PR 列出的定向测试、规定的完整自查和对应 CI。#880 的界面证据、#887/#969 的真实引擎验证未完成；不要把 mock 或单平台 CI 当作真实验证。
4. 合并必须满足项目 CONCURRENCY §4.3 和协调顺序；本卡只汇总，不授予发版或绕过门禁权限。

本卡独占文件为 `briefs/cle-core-1120/progress/K8-mac-codex-session-handoff.md`。对应源码工作区均在 `~/.codex/worktrees/`，代码已推送；本卡只读汇总，无本线后台进程或端口留存。

本卡 PR #956 旧头 `6b0bad7e` 的 Windows 因 `metre-board-day` 截图差异 0.1674%（阈值 0.1%）失败，失败项重跑被取消；后续 `2206f7a4` 和 `4c5f5e99` 各项 CI 通过。旧失败原因仍未确认。

补记：原代码头 fceae8fe 的 [Windows Step 8](https://github.com/Cle0726/super-pinkie/actions/runs/49246572923/job/151505888470#step:8) 是实页 metre-board-night 0.1673%（1713/1024000 px，阈值 0.1%）失败，和上段旧头的白天场景分开记录。[2026-12-16 产品 main ac1fd35b 的 Windows](https://github.com/Cle0726/super-pinkie/actions/runs/49787181766/job/153385149866)该夜景通过，但未在本文档新头重跑，原因仍未确认，不签 Windows 验收。

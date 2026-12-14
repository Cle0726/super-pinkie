# K8 Mac 本会话接力卡

最后核对：2026-12-13 20:33 PST，Codex-Mac-session。状态：**开发草稿，未完成全部自查，未合并、未发版**。这是本会话的 8 单；其他 Mac 线见 #955 的独立接力卡，互不接管。

- 基准：super-pinkie `17fe08c00d49b388a9d144aaf3c8fec5febaac88`；cle-core 已核 main `97ebf176c238a772eaf176ab1ba05509be239b7b`。#874 已同步该基准；#868、#945 基于 `7836189e`，#878–#887 从更早的 `77b141c4` 切出，合并前必须按并发规则同步最新 main 并重验；旧头绿灯不代表当前基准通过。
- 协调：#805 的协调者已串行合入 super-pinkie #951；内核 main C7 重试读取 `17fe08c0` 并通过。产品 main 的 Windows 旧目录锁定回退测试同提交重跑通过；#858、#958 随后串行合入。内核 #986 已串行合入 `97ebf176`，该主线 CI 全过，继续遵守串行准入。
- 安全边界：所有功能测试用合成数据、回环临时端口或 mock；未连正式 18789、未用真实外部引擎或用户账号。真实引擎、完整 App、跨平台人工验收均未由本线代签。

| cle-core 草稿 | 当前头 | 已做与定向证据 | 原头 CI / 缺口 |
|---|---|---|---|
| [#868](https://github.com/Cle0726/cle-core/pull/868) 审批受限参数 | `cd50d42ea30a892695b39c5bce45c2665e27f9f4` | 参数受限规则不会被当成无条件允许；同步 `7836189e` 后相关 61/61、lint 和 diff 通过 | 当前头 scope / Metre / Linux 通过；C7 首轮 B82 固定浅色 Chromium 反例等待 5 秒超时，原因未明，已重跑；完整自查待核 |
| [#874](https://github.com/Cle0726/cle-core/pull/874) 后台任务重连 | `4a2c7898bf15c098df29670b13eede9b22d19131` | 旧列表返回时保留期间的新增/结束事件；同步 `97ebf176` 后重连/RPC/前端联动 54/54、lint 和 diff 通过 | 上一头 CI 全过；当前头 CI 和完整自查待核 |
| [#878](https://github.com/Cle0726/cle-core/pull/878) 外部声部发消息 | `5adb31f974d03e36249081754a5532cc030dc6ce` | 修正 bridge 的 turnId/input；真实网关 handler 接合成 bridge、按钮测试共 36/36；旧按钮断言按 #866 释放后更新 | scope / Metre / Linux 通过；C7 的营地日间文字对比度失败，#951 已合，待新基准复验；真实引擎未测 |
| [#880](https://github.com/Cle0726/cle-core/pull/880) 节目单状态 | `6f1bca98c50c0b57179daa1c305553ddf9707721` | 修复进行中/完成状态显示空白，补同文件类型收窄；真实 Lit DOM 与相关测试 61/61 | scope / Metre / Linux 通过；旧基准 C7 营地对比度失败，待新基准复验；真实浏览器/项目规定界面证据待补 |
| [#882](https://github.com/Cle0726/cle-core/pull/882) 外部会话校验 | `1f2f0d4bdb4945887068b31807bec21d4d4387ec` | 非法状态、会话 ID、列表或待审批 ID 不误作有效/空会话；合成派发路径 100/100 | scope / Metre / Linux 通过；旧基准 C7 营地对比度失败，待新基准复验；与 #887 集成及真实引擎未测 |
| [#887](https://github.com/Cle0726/cle-core/pull/887) 外部引擎启动时停止 | `e2425faad6e58d65ab38a9a5f9d59a48c0ca0460` | 队列取消、启动完成后清理、未发消息留在 composer；前端 89/89、真实 bridge/RPC 接合成 runtime 四测试项目 4/4 | scope / Metre / Linux / Windows / macOS 通过；旧基准 C7 营地对比度失败，待新基准复验；真实外部引擎、#882 组合未测 |
| [#945](https://github.com/Cle0726/cle-core/pull/945) 网关连接与握手 | `13f3fd3d9dd93a0397be857564754787a3c66956` | 防止重复 start 丢连接等；同步 `7836189e` 后含真实回环等 4 组测试 56/56、lint 和 diff 通过 | 当前头 scope / Metre / Linux / C7 通过；C7 读取产品 `17fe08c`，home-chat-night 通过一次；旧头 0.6796% 截图差异原因未明，完整自查待核 |
| [#969](https://github.com/Cle0726/cle-core/pull/969) Claude 审批隔离 | `ef86b60f3f2b7d86ded57e40020c87ad6ac22e7d` | 相同 provider request ID 按线程隔离，省略线程且有歧义时拒绝猜测；合成进程及桥接四项目 184/184 | scope / Metre / Linux / Windows / macOS 通过；旧基准 C7 营地对比度失败，待新基准复验；真实 Claude 未测 |

## 接手和下一步

1. 先读本卡、各 PR 正文和最新评论；每次推送前检查是否有人已接手。不得动其他会话工作区或覆盖未提交内容。以 GitHub 当前头及 CI 为准。
2. #951 已进入产品 main，内核 main C7 重试通过；产品 main Windows 复测已通过，内核 `97ebf176` 主线 CI 已全过；按协调顺序复验各单。#945 新头 C7 的截图用例通过一次，旧失败原因仍未明；不要假定与营地对比度同因。
3. 对拟推进的每单在自己的隔离工作区同步最新内核 main，重跑各 PR 列出的定向测试、规定的完整自查和对应 CI。#880 的界面证据、#887/#969 的真实引擎验证未完成；不要把 mock 或单平台 CI 当作真实验证。
4. 合并必须满足项目 CONCURRENCY §4.3 和协调顺序；本卡只汇总，不授予发版或绕过门禁权限。

本卡独占文件为 `briefs/cle-core-1120/progress/K8-mac-codex-session-handoff.md`。对应源码工作区均在 `/Users/Admin/.codex/worktrees/`，代码已推送；本卡只读汇总，无本线后台进程或端口留存。

本卡 PR #956 旧头 `6b0bad7e` 的 Windows 因 `metre-board-day` 截图差异 0.1674%（阈值 0.1%）失败，失败项重跑被取消；新头 `2206f7a4` 全项 CI 通过。旧失败原因仍未确认，与产品 main 旧目录锁定测试不是同一失败。

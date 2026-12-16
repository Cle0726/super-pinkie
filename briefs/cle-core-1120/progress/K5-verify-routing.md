## 接力卡（2026-12-12，Codex @ Windows）

- 状态：已合并。ci/k5-linux-verify-core-routing / #938，合并提交 `33c737ad0408cdab1544a710b75c496f066b944a`。用户明确交接；仅修发布 Verify，未发布、未切换默认、未打标签。
- 已完成：4bd9f5ea 原 PR 六项绿（48733117212、48733117258）；实际 C.le. 完整 Verify 48961636582 通过。独立回归覆盖两个调用方、双浏览器、显式内核、非授权回落反例。Windows 静态测试过，Bash 分支交 Linux CI。
- C1★ 截图：标准 Windows job 150668768914 与 Linux job 150668768818 按仓库 0.1% 原阈值通过。本机全量 `gate3.log` 669 个文件中 17 个失败结果均属真实页面截图（16 场景及父项）；同机未修改 main b860be60 与本 PR dd7638de 24 场景 PNG SHA-256 逐张相同（清单 SHA-256 `fa078d9b00eb61c74e419b03b7261d557ccb5bbbee8df30d1815a4722e9c6059`）。用户对 #938 明确选“同意，仅限 #938”用标准环境和同机对照替代该项本机截图验收。未改基线和门槛，不推广至其他 PR。
- C2★ 全量：原始非发布候选 48985396080 的 Verify（Linux / C.le.）669 文件无新失败、Python 2069 项通过，4 项既有平台不适用；本机 gate3 原样输出如 C1（未声称全绿，未改 known-failures.json）。#938 原 head dd7638de 6/6 CI 全绿，额外路由回归 Linux 两项通过。
- 已完成：同一 Verify 实现的签名候选 48985396080 九项成功，Windows / Mac 原包升级、回退及数据验收见 #939 接力卡。
- 已核查：C3★ 过，按 CI 的 cb7931c3 在 Windows 生成五模式和 Metre 三组对照，逐字无差异（仅抽部分文件时漏掉 personas，已补齐）。C5★ 过，git diff 仅工作流、独立测试与此卡，无产品和技术名变化。棘轮 7/7；反例 !important 186→187 被拦，已还原。M5 页面内按钮偏移 8px 后 8905 像素 0.8696% 超线，未动基线。C7 对照主线 48430196101 / 内核 48907818582 的 C7 绿。
- 环境：隔离目录 C:\Users\34786\.codex\k5-verify-938；C4 开工只读元数据：配置时间 UTC 2026-12-03T17:48:56.2180259Z，LocalAppData 及其 Programs 下的同名目录均不存在，18789 无监听。未启动本机产品。
- C4★ 受检元数据：收工时相同配置 mtime、相同两个候选安装目录状态和 18789 无监听，测试使用隔离目录。未对任意可能的自定义安装路径做全盘枚举。
- 历史核验（2026-12-14）：#938 最终 HEAD `ef40a64dfeaa3695de4798e691ddde059cfe9d10`（[CI](https://github.com/Cle0726/super-pinkie/actions/runs/49055664258)、[Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49055664232)）；#938 合入 main `33c737ad0408cdab1544a710b75c496f066b944a`（[CI](https://github.com/Cle0726/super-pinkie/actions/runs/49057736974)、[Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49057736937)）；#940 收尾卡合入 main `2f64b8a8fe5d1ab6d97a8a6067550728207f7488`（[CI](https://github.com/Cle0726/super-pinkie/actions/runs/49091570766)、[Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49091570834)）。各自同 SHA 的 CI 5/5、Code health 1/1 均通过，不作当前候选或发布依据。用户要求先固定代码、验收并复用同一批包；正式发布仍须用户确认。遵守不打标签的约定，暂留未存档远端分支。没推送的东西：无。

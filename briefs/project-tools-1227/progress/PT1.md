## 接力卡（最后更新：2026-12-27 07:22 UTC，Codex-Win-e83d @ Windows）

- 状态：自查通过，合并前追加手册复核；等新 HEAD 的完整 CI，不独立发版。
- 分支和 PR：`maint/pt1-project-recovery-1227`，#1332；初始基线 `a5a7914dc`；已在 #1331 后变基，下面的哈希为原始实验记录，实际回退按合入后的提交主题定位。
- 已完成：
  1. 备份并校验未改的项目身份（全部 24 份 Markdown）和涉及的服务脚本；认领 `8de8cd26b`。
  2. `775e11d33`：单文件新建提示与变更检查、搜索超时、项目看门狗本地 SDK 续接、压缩交接的回执预算与同任务恢复计数。原手册只加 7 行，未删条款。没有改内核、安装入口、中转站或他人批次代码。
  3. 官方案例、隔离网关、命令入口和项目回归测试，见下面。
- 正在做：按用户追加要求补前端、发散和设计复查方法；不删除历史修正条款。
- 下一步：确认主线、CI 和发版窗口，条件满足后随主线合并；在 Mac 补 zsh、在长项目里抽测真模型压缩后的继续工作和主动停止，不要自动重跑计费测试。
- 没推送的东西：仅本机的手册备份、官方账单摘要、测试工作区和作品，均不放进仓库。
- 环境：Windows 独立工作区 `project-tools`，同级 `project-before-1227`、`project-retest-1227`、`tmp/prj-tool-tests-1227`。临时 HOME、状态目录、回环随机端口；本批测试网关已关。独立测试账户已恢复暂停。
- 正在跑的长操作：无。
- 踩过的坑：真实 before_tool_call 可能没有 workspaceDir；预检时保存本轮的原目录，避免写入时误拦，已加测试。隔离 UI 需要显式设置已核验的 PINKIE_CORE_CACHE_DIR。
- 待用户决定：本批不直接发布。

### 证据与复核

- 在按仓库规矩隔离 HOME、应用状态和 Python 后，运行 `node --test --test-concurrency=1 tests/project-tool-choices.test.mjs tests/project-resume.test.mjs tests/code-tools.test.mjs tests/project-scope.test.mjs tests/session-local-gateway.test.mjs tests/mode-architecture.test.mjs`。扩展组另含 missing-project-folder、watchdog-*、windows-watchdog、session-titles*、guard-startup、lint-cards、pinkie-toolbox、video-studio 和 code-health-ratchet，332 通过，2 跳过，1 TODO，0 失败。独立 UI/健康门禁组（含两个 project-scope 真 UI、区域、视觉和热点）34 通过，包含同一健康检查，不加总作独立用例。没改视觉基线。
- 五个真实 shell（Windows PowerShell、pwsh、CMD、Git Bash、sh）在隔离项目目录分别验证非零退出码和修正后成功。原生、嵌套及后台入口仅验证回执和参数透传，不增加权限，不用字符串等价判定硬拦重试。
- 真网关、模拟响应：写入成功后 502，恢复请求保留相同工具 ID，原 12.57 秒，两次成功复测为 3.27、3.12 秒。长历史 + 写入 + 模拟超限 → 内核实际 compaction → 原目标和成功回执仍在 → read 成功 → 结束，未重写。该路径由内核直接续跑；插件备用交接另用测试覆盖长 JSON、单次注入、空快照、任务切换和连续恢复上限。
- 上轮对照与本轮同型号同用户题目，输出上限不变。单文件题：请求 3 → 2、工具 2 → 1、实际扣量 7935 → 5184；缺文件题仍按要求读、写、读，7847 → 7913。单次观察不是稳定省量比例。实测后补了边界判断和备用恢复保护，未再重复扣费。
- 回退：仅手册可对照基线移除新增段落；本批代码和测试可在独立分支整体回退「项目新建目标核对、命令回执和断线与压缩后续工」对应的提交。不要覆盖其他批次的后续改动。

### 合并前追加：前端和发散方法

- 对照 `db9a307c7`，仅在项目模式原有 4 份 Markdown 中增加内容，逐行验证旧内容顺序不变。常驻手册新增 2 条（不计换行 198 字符），细节仍在 web-and-ui、ideas、design-review，未新增必读项、强制出图或工具调用。
- 重点：先选用户的关键动作，再决定信息顺序和构图。用同一组修复照片示范「看手艺」和「判断能不能修」如何产生不同界面；借别的领域解决问题的办法，不借皮肤；常用控件、已有风格和用户明确要求优先。
- 过：persona_bundle_test.py 的文件和引用测试；Windows 上该组另一个平台限定项跳过。使用 Git Bash 在隔离临时目录实跑 sync-personas.sh，逐个核对 4 份新版和自动备份哈希，模拟记忆未改。不是 macOS 真机测试。
- 上面的正式模型对照测于本次追加之前，不宣称新手册已经有真模型设计质量评分。可单独回退本次手册提交，不需要回退故障续工代码。

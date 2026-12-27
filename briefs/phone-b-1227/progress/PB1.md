## 接力卡（2026-12-27，Codex-Win-e83d）

- 状态：进行中。用户确认 B 方案，12-27 要求「落实」。仅草稿，非发版。
- 分支与 PR：feat/phone-b-1227 / #1330，基线 8581d14fa。#1321 与 Core #1729 均已合入。
- 范围：PB1 + PB3 + PB4，轻量身份默认关闭，手机发起的任务和子会话关联、指定版本回传、用量去重与合计。
- 已做：核对并行 PR；CSS 临时反例被健康度棘轮拦截（186→187），已经恢复。隔离视觉发送按钮平移 140px，比较差 5042px / 0.492%，超过 0.1% 阈值；不改基线。
- 已做：先跑 tests/phone-task-delivery.test.mjs：2 项预期失败，原对话无文件，usage 不存在。再补手机原对话交付权限与同单计量，复测 phone-* 等 162 项（161 过，1 条平台跳过，0 失败）。
- 进展：#1324 已留言协调，用户要求先保当前更新、并行做新能力。未改其文件。#1330 首批远端 ratchet、phone 均通过。App 草稿 Cle0726/cle-core#1753（用量部分 e483d65 Android 测试及 APK、iOS app 均绿；ad922f7 新增握手 Android tests / apk 与 iOS app 均过，a77695c 正在跑）。
- PB3：phone_lite.py 提供显式开启的独立工作区与 64K、12 项白名单；phone-memory.mjs 短提示 / 专用派发工具只可去项目、想法、学习；不读项目文件夹绑定（无需改 project-scope）。补真实续接、改稿归单、文件与进度按账号/对话关联、部分统计不冒充总额。手机记忆摘要须安装配置和共用偏好桥都在才回 liteSession，旧电脑不变。
- PB4：同一任务只在原对话工作台最新一条关联记录展示整单数值，避免把几轮加两遍。App 在确认可重试的连接错误时最多两次读取同一文件同一版本同一偏移，拒绝或校验不符不继续。两种安装配置实测能被轻量条件识别，独立提示正文 458 字符，不是模型实际消耗。
- 验证：隔离 Python 2 过，Node 419 项（417 过，1 平台跳过，1 已有 TODO，0 失败）；健康、区域、热点和视觉 28 过。先遇到系统无 python3，已在隔离 venv 补 python3 入口；并发跑既有 stop-and-archive 计时断言曾超时，未改断言，串行全组通过。命令见下。Win 视觉仅当前平台检查，不改基线。
- 环境：Windows，C 盘独立工作区 phone-b / phone-apps，临时目录 tmp/pinkie-phoneb-exec-e83d（隔离 HOME / AppData / node_modules / verified-browser / pb3-venv，Core 2027.1.9 按清单校验），无常驻端口。未推送：无。长操作：无本地后台，远端 CI 以 PR 最新提交为准。
- 下一步：确认 #1324 合入或明确释放后再接安装/分发、完整性和共用偏好桥；双端首页/列表仍被占用，待释放后选择新建会话、旧会话不改键。不发正式版。不报真机、真模型或实际扣额结论。

```text
python -m unittest discover -s tests -p 'phone_lite_test.py'
node --test --test-concurrency=1 tests/completion-integrity.test.mjs tests/delegation-gate.test.mjs tests/metre-dispatch.test.mjs tests/metre-inject.test.mjs tests/metre-roles.test.mjs tests/mode-architecture.test.mjs tests/phone-*.test.mjs tests/artifacts-project.test.mjs tests/session-lineage.test.mjs tests/official-service.test.mjs tests/project-scope.test.mjs tests/turn-checkpoints.test.mjs
node --test --test-concurrency=1 tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs tests/visual-baseline.test.mjs tests/hotspot-ui-regression.test.mjs
```

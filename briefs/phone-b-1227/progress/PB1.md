## 接力卡（2026-12-27，Codex-Win-e83d）

- 状态：进行中。用户确认 B 方案，12-27 要求「落实」。仅草稿，非发版。
- 分支与 PR：feat/phone-b-1227 / #1330，基线 8581d14fa。#1321 与 Core #1729 均已合入。
- 范围：PB1 + PB3 + PB4 + PB5 + PB6 + PB7，轻量身份默认关闭，手机发起的任务和子会话关联、指定版本回传、用量去重与合计。
- 已做：核对并行 PR；CSS 临时反例被健康度棘轮拦截（186→187），已经恢复。隔离视觉发送按钮平移 140px，比较差 5042px / 0.492%，超过 0.1% 阈值；不改基线。
- 已做：先跑 tests/phone-task-delivery.test.mjs：2 项预期失败，原对话无文件，usage 不存在。再补手机原对话交付权限与同单计量，复测 phone-* 等 162 项（161 过，1 条平台跳过，0 失败）。
- 进展：#1324 已留言协调，用户要求先保当前更新、并行做新能力。未改其文件。#1330 首批远端 ratchet、phone 均通过。App 草稿 Cle0726/cle-core#1753（用量部分 e483d65 Android 测试及 APK、iOS app 均绿；ad922f7 新增握手 Android tests / apk 与 iOS app 均过，a77695c 发现测试格式问题已修；e0e0c7f iOS 模拟器构建和单测通过、安卓 Long 重复转换被 -Werror 拦，733c7ee 已去掉重复转换，Android apk 和 tests 均通过）。
- PB3：phone_lite.py 提供显式开启的独立工作区与 64K、12 项白名单；phone-memory.mjs 短提示 / 专用派发工具只可去项目、想法、学习；不读项目文件夹绑定（无需改 project-scope）。补真实续接、改稿归单、文件与进度按账号/对话关联、部分统计不冒充总额。手机记忆摘要须安装配置和共用偏好桥都在才回 liteSession，旧电脑不变。
- PB4：同一任务只在原对话工作台最新一条关联记录展示整单数值，避免把几轮加两遍。App 在确认可重试的连接错误时最多两次读取同一文件同一版本同一偏移，拒绝或校验不符不继续。两种安装配置实测能被轻量条件识别，独立提示正文 458 字符，不是模型实际消耗。
- PB5：先复现同名不同版本列表漏旧版、跨夜排队日期不对、迟到单次回执漏账，再修。新客户端通过 deliveryVersions: true 请求已交付的版本，旧端仍收到一行。第二个 Node 进程重新打开同一隔离目录，分别拿回两版内容和任务小计；同一账号其他对话、换账号不可取。超限、空文件、快照失效且原件已变不冒充可取。跨日分别计入，晚到单次回执只补原单一次，无法确定多次回执归属不猜。
- PB6：用 Python 配置 → 实际插件注册 → 17 个 before_prompt_build 钩子检查，发现富回复引导轻量会话使用被禁用的 plan_update 与研究技能。回归先失败后通过，只在已配置的轻量会话取消这段说明；保留提醒查重，研究请求交给 project。隔离无网络探测脚本 tmp/pinkie-phoneb-exec-e83d/pb6-offline-register.ps1：同一问候场景、无登录、无手机，插件额外上下文从 1210 到 638 字符（非 token，不含内核、工具和真实偏好）。手机关闭时课表、早晚报、确认卡未提供；不是开通后 12 项全部可用的证明。
- App 衔接：Core #1751 已合入 c02c6bcf，检查变更路径与 #1753 无重叠；#1659、#1667、#1641、#1636 等仍占首页。继续按现有更新优先，不要求对方提前交出文件。
- 验证：隔离 Python 2 过，Node 438 项（436 过，1 平台跳过，1 已有 TODO，0 失败）；健康、区域、热点和视觉 28 过。先遇到系统无 python3，已在隔离 venv 补 python3 入口；并发跑既有 stop-and-archive 计时断言曾超时，未改断言，串行全组通过。命令见下。Win 视觉仅当前平台检查，不改基线。
- 环境：Windows，C 盘独立工作区 phone-b / phone-apps，临时目录 tmp/pinkie-phoneb-exec-e83d（隔离 HOME / AppData / node_modules / verified-browser / pb3-venv，Core 2027.1.9 按清单校验），无常驻端口。未推送：无。长操作：无本地后台，远端 CI 以 PR 最新提交为准。
- PB7：在隔离目录用锁定版 C.le.、真实插件、同一问候和回环假服务检查实际请求。模拟手机开关开启时旧手机会话 51 工具、137798 字节，轻量 12 工具、34780 字节；未连接时轻量只剩 9 项，不含课表、早晚报和确认卡。为测实际请求显式指定会话键，不代表 App 已完成握手，也不代表费用。脚本 tmp/pinkie-modelab-exec-0f6e3316/phoneprobe.py，结果 profile-60571b81。
- PB7：先复现关连接仍下发 liteSession，再统一工具可用性与新会话能力判断。状态读取报错、开关关闭、注册时无配置或当前配置移除、缺偏好桥都不宣告新能力；恢复后重新查询即可，不删历史、不重新派活。隔离 Node 439 项（437 过、1 跳过、1 TODO），Python 2 过，健康/区域/视觉/热点 28 过。
- 更新先行：8581d14fa 与 #1324 f15df96cf 做 git merge-tree，加入 #1330 前后均只在 macOS 分发、安装和 index.mjs 有三处原有冲突，已留言 #1324。不要在本批替另一批处理冲突。旧 App + 新电脑：沿用已有 key；新 App + 旧电脑：缺 liteSession 沿用旧 key；双新：配置、共用偏好和手机连接均就绪才向新对话开放；升级中断：原会话与任务不搬迁。后两项仍需首页接线、实机验证。
- 下一步：确认 #1324 合入或明确释放后再接安装/分发、完整性和共用偏好桥；双端首页/列表仍被占用，待释放后选择新建会话、旧会话不改键。不发正式版。不报真机、真模型或实际扣额结论。

### 接入顺序（不阻塞当前发版）

1. 同步最新 main，再查并行占用。确认 #1324 已释放后，安装脚本显式调用 stage_phone_lite；同步 Mac 分发、完整性与关闭路径。不能把 phone 加入全局四种可派往模式。关闭时保留历史数据和旧任务回传。
2. 偏好接入时保留 #1321 的手机独立记忆读写。#1324 的 turn 入口目前只允许四种模式，返回对象而非文本。需给手机明确的授权分支，只取短卡片内容，不借用桌面身份；不开启或不可用时不要偷偷切到唠嗑记忆。验证开关、账户切换、共用称呼与手机偏好不互相覆盖。
3. 双端首页占用释放后，连接检测完成才在首开或新建时用 newPhoneMain，列表中区分原手机主对话和新主对话。Android 电脑主对话要从 mainKey 推导，不能从轻量手机 key 反推。断线重连、草稿、历史、仍在运行的任务不自动改 key。
4. 仍需做真实模型、真实文件、双端实机、旧客户端与新电脑交叉测试。无逐笔扣额依据只展示 tokens；不把分片短暂重试当作 App 被杀后的续传，不把副本失效当作已恢复。未合入，不发版。

```text
python -m unittest discover -s tests -p 'phone_lite_test.py'
node --test --test-concurrency=1 tests/completion-integrity.test.mjs tests/delegation-gate.test.mjs tests/metre-dispatch.test.mjs tests/metre-inject.test.mjs tests/metre-roles.test.mjs tests/mode-architecture.test.mjs tests/phone-*.test.mjs tests/artifacts-project.test.mjs tests/session-lineage.test.mjs tests/official-service.test.mjs tests/project-scope.test.mjs tests/turn-checkpoints.test.mjs tests/rich-rules.test.mjs tests/openui-replies.test.mjs tests/plan-contract.test.mjs
node --test --test-concurrency=1 tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs tests/visual-baseline.test.mjs tests/hotspot-ui-regression.test.mjs
```

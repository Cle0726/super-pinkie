# K0 · OpenClaw 使用面与补丁对照

> 碧琪代码固定为 `2c1fa0bb28d6326d5459376748a8440f155d80ab`。本文件用于决定保留的源码，不改变产品、权限或运行方式。发布包与构建证据见 [K0 接力记录](progress/K0.md)。

## 使用面（K0-5）

| 上游能力 / 目录 | 碧琪的关系 | 可复核依据 |
|---|---|---|
| Gateway / CLI | **用到**：两个桌面壳启动包内 CLI，网关提供 RPC、扩展注册、事件。 | `app/windows_desktop.py:2741,3167`、`desktop/macos/pinkie/Sources/Launcher.swift:41,1081`；插件 RPC 示例 `services/mode-architecture/index.mjs:7271`。 |
| Control UI / 静态资源 | **用到**：不是独立重写的控制台；把上游页面、脚本与本项目注入文件一起打包。 | `build-win.ps1:189-200`、`desktop/macos/build.sh:295-296`、`tools/ui-parity/bundle.py:102-121,205-209`。 |
| 对话 runner、上下文、工具和插件 API | **用到**：产品扩展通过 SDK 注册工具、提示词注入与网关事件；重试、压缩和流式更新另有运行时补丁。 | `services/mode-architecture/index.mjs:7144-7167,7619`；`patch/apply-retry-user-preservation.mjs`、`patch/apply-context-budget.mjs`。已检入带 `openclaw.extensions` 声明的 5 个服务清单。 |
| 模型与传输 | **用到**：按现有模型/provider 配置调用上游传输，包含本地中继兼容和思考能力映射。 | `services/mode-architecture/index.mjs:7509-7523`、`services/mode-architecture/setup.py:420-433`；`patch/apply-loopback-model-reliability.mjs`、`patch/apply-thinking-capabilities.mjs`、`patch/reapply-unrestricted-patch.mjs`。 |
| MCP / 连接器 | **用到**：产品扩展改 `mcp.servers`，不自建完整 MCP 运行时。 | `services/mode-architecture/rich-runtime.mjs:403,461-481`。 |
| 技能加载与发现 | **用到**：App 打包自己的技能，OpenClaw 的解析、发现及插件技能入口都需保留。 | `desktop/macos/build.sh:236-238`、`build-win.ps1:95,248`、`patch/apply-pinkie-managed-skills.mjs:7-23`。 |
| 会话、状态、媒体 | **用到**：调用上游 `sessions.list/create`、`chat.history/send`；会话键、上下文预算、文件/图片处理都与上游并存。 | `ui/injections/laolao-native.js:129,144,224-228`、`services/mode-architecture/openclaw-paths.mjs:37`；`patch/apply-history-image-thumbnails.mjs`。 |
| Computer Use | **用到**：碧琪自己的 computer 桌面桥接与上游节点能力并存。基线发布包没带补丁寻找的上游 CUA 模块，不能把两者当成一套。 | `services/mode-architecture/index.mjs:6947,7144-7146`、`patch/apply-computer-v2.mjs:88`；后者查找 `extensions/cua-computer` 等编译件；基线缺件证据见其补丁行。 |
| 微信、飞书、QQ | **用到**：这三项是渠道例外，不能把「各种聊天渠道」全部当成未使用。 | `services/wechat-connect/gateway.mjs:8`、`services/wechat-connect/README.md:3`；`services/messaging-connect/gateway.mjs:26-29,60`、`services/messaging-connect/README.md:5`。渠道 SDK、绑定和扩展 ABI 需要保留。 |
| 其他上游渠道 | **未发现碧琪内建入口，不等于可删**：不据此推断用户原有配置没有某个渠道，不能提前裁剪共享 SDK 或加载器。 | `git grep -n -i -E 'discord|telegram|whatsapp|imessage' -- services/messaging-connect services/wechat-connect` 未命中；上行三种渠道有正证据。只检查本产品自带连接器，不读取正式配置。 |
| 上游 Android/iOS 和原生 macOS App | **未进入本项目的发行打包链路**：碧琪的壳是自有 Swift / Python，独立 App 与共享协议、网关接口须分开判断。 | `git grep -n -I -E 'apps/(android\|ios\|macos)\|\.apk\b\|\.ipa\b\|xcodebuild' -- build-win.ps1 desktop/macos/build.sh .github/workflows/release.yml installer` 无命中；两端实际 CLI 启动点见首行。 |
| 发布/测试通道 | **未找到正式更新器的独立测试 feed**：包内 `channel` 是构建/防护标识，不能当成发布测试通道。 | `tools/release/release_assets.py:54-83` 与 `.github/workflows/release.yml:217-255` 操作同一个签名 `latest.json`；`.github/workflows/release-candidate.yml:3-6` 明示候选包只供验证、不发布索引或镜像。实测 `v2.5.51/latest.json` 也无独立 `channel` 字段。 |

**留给 K1 的边界：** 先保留上游原样。若后续考虑移除独立 App 或未接入的渠道，须在第二次提交用三平台编译、构建入口和运行测试证明不缺依赖；不能从本表直接得出「删除即可」。

## 补丁对照（K0-4）

以 `git ls-files 'patch/apply-*.mjs' 'patch/reapply-*.mjs'` 为准：**36 个 `apply`（含调度器 `apply-all.mjs`）和 1 个 `reapply`，共 37 个文件**。其中 35 个是具体补丁入口；`apply-all.mjs` 是碧琪自己的调度/核查工具，没有单独的上游落点。聊天渠道适配器另在 `services/messaging-connect` / `services/wechat-connect`；本表的覆盖数不把它们混进 `patch/`。

> **11-20 基线说明与后续补登（K0-4 补登，12-01）**：11-20 首版按当时仓内 34 个 `apply`（含调度器）+ 1 个 `reapply`，共 35 个文件编目。此后新增 `apply-brand-text.mjs`（2026-11-24，`dd20fab7`）与 `apply-noop-write-continue.mjs`（2026-11-27，`aa9c0016`）两个补丁，二者均已搬进 `cle-core`（源码提交 `faa5d1d1`/`cdc2cbd1`、`53c72a9f`/`4106ee36`，`pinkie-patches.json` 各带 `sha256` 与测试位置）。本次把两者补进下表，覆盖数由 35 更新为 **37（36 `apply` + 1 `reapply`）**，与仓内实际文件逐一核对对齐；下表行数与 `git ls-files` 结果一致。

源码定位来自 OpenClaw `v2026.7.1-2`（`0790d9f593ad30c940ed93b5872a8cf6d6f3cf8c`）。行号相对此版本的**上游仓库根目录**；标「行为落点」的是从该版本的压缩产物追到未压缩组件/函数，不把 Pinkie 新增符号说成上游已有代码。**易**为单点规则；**中**为同一管线多个点；**难**为跨层、状态或权限边界，需要专项测试。此处未执行补丁、未改变权限。

| 碧琪补丁 | 改什么 | 上游源码落点 / 核对情况 | 难度 |
|---|---|---|---|
| `apply-all.mjs` | 测试时按安装顺序执行并检查补丁产物 | 碧琪自有调度器 `patch/apply-all.mjs`，来源 `installer/macos/apply-theme.sh`；没有内核改动。 | 不适用 |
| `apply-brand-text.mjs` | 控制台里用户看得到的文字不再出现上游名，统一改为 `C.le.`（品牌位、登录页、面包屑、提示与错误、斜杠命令说明、通知标题）；技术名、配置键、命令、文件名与给模型看的内部提示不动 | 行为落点：`ui/src/lib/brand.ts`（`BRAND_NAME`、`brandText` 只替换独立词，保留 `OpenClawKit` 等标识符）、`ui/src/i18n/lib/translate.ts`（`t()` 取值时换名，生成的语言包不动）；另改 `ui/src/components/{app-sidebar,app-topbar,login-gate,dashboard-header}.ts`、`ui/src/lib/workboard/index.ts`、`ui/src/app/overlays.ts`、`ui/src/pages/config/quick.ts`、`ui/src/pages/chat/{components/chat-composer,realtime-talk-shared}.ts`、`ui/src/lib/chat/commands.ts`、`ui/public/sw.js`。新增于 2026-11-24（`dd20fab7`），已搬进 `cle-core`（`faa5d1d1`/`cdc2cbd1`，`pinkie-patches.json` sha256 `bd550d11…`），测试 `ui/src/lib/brand.test.ts > C.le. brand text`。 | 中 |
| `apply-chat-linebreaks.mjs` | 单换行和中文标点旁的加粗呈现 | `ui/src/components/markdown.ts:938,1342` 的 `md`、`toSanitizedMarkdownHtml`；MarkdownIt 的 `breaks` 与渲染规则。 | 中 |
| `apply-chat-math.mjs` | 保留 TeX 给碧琪渲染层 | `ui/src/components/markdown.ts:938,1081,1342` 的 MarkdownIt 初始化、规则注册和渲染入口。移植报告的「需人工」针对 **2026.10**，不等同于这个基准的解析器。 | 中 |
| `apply-chat-timeline.mjs` | 把用户轮次、过程与工具结果组成有顺序的时间线 | 行为落点：`ui/src/pages/chat/chat-thread.ts:235,861`（`groupMessages` / `buildChatItems`）；`chat-gateway.ts:155` 流式事件；`chat-history.ts:777` 历史读取；`components/chat-message.ts:674` 渲染。 | 难 |
| `apply-compaction-boundary-recovery.mjs` | 压缩准备为空时保留合理的上下文边界 | `src/agents/agent-hooks/compaction-safeguard.ts:899-938` 的 `compactionSafeguardExtension` 和空准备分支；npm 产物的区域也指向该文件。 | 难 |
| `apply-composer-drafts.mjs` | 刷新/退出前保存草稿，不因草稿条数淘汰 | `ui/src/pages/chat/composer-persistence.ts:346,373,492,541`（`loadChatComposerSnapshot`、`persistChatComposerState`、`ChatComposerPersistenceController.persistNow`）。包里可见同一个键前缀。 | 中 |
| `apply-computer-v2.mjs` | 兼容某些内核的 Computer Use 动作与错误呈现 | **基准无该补丁的直接目标。** 两个发布包与 npm 文件列表均无 `dist/computer-tool-*` 和 `dist/extensions/cua-computer/`；固定 tag 无 `extensions/cua-computer`。实际使用面是碧琪 `createCuaComputerTool` 及上游 `src/agents/tools/nodes-tool.ts:131,202` 的 `createNodesTool`；这些不是旧补丁可直接搬入的代码。 | 难；直接落点不适用 |
| `apply-context-budget.mjs` | 统一压缩预算与会话列表的剩余上下文信息 | `src/agents/agent-settings.ts:47-95`（`applyAgentCompactionSettingsFromConfig`）、`src/auto-reply/reply/agent-runner-memory.ts:707,889`（`runPreflightCompactionIfNeeded`）、`src/gateway/server-methods/sessions.ts:770`（`sessions.list`）；预算模块是碧琪自己的。 | 难 |
| `apply-control-ui-cache.mjs` | 静态资源缓存和验证器 | `src/gateway/control-ui.ts:790` 的 `serveResolvedFile` 和同文件 `handleControlUiHttpRequest`；另需与资源清单/预压缩生命周期核对。 | 中 |
| `apply-control-ui-file-delivery.mjs` | 聊天窗口把本地成品显示为附件卡片 | 行为落点：`ui/src/pages/chat/components/chat-message.ts:531,674,1651`（`extractTranscriptAttachments`、`renderMessageGroup`、`renderAssistantAttachments`）。 | 中 |
| `apply-control-ui-workspace-media.mjs` | 前端本地附件预检与网关策略配合 | 行为落点：`ui/src/pages/chat/components/chat-message.ts:1316-1374`（`resolveHomeCandidatesFromRoots`、`isLocalAttachmentPreviewAllowed`、`buildAssistantAttachmentUrl`）；网关仍独立校验。 | 难 |
| `apply-fake-ip-benchmark-v6.mjs` | 保留已有配置约束的测试网络兼容 | `packages/net-policy/src/ip.ts:316`（`isBlockedSpecialUseIpv6Address`）和 `src/infra/net/ssrf.ts:264`（`resolveIpv6SpecialUseBlockOptions`）。是网络策略边界，迁移需负例审核。 | 难 |
| `apply-history-image-thumbnails.mjs` | 大图片历史保留文字以及合适缩图 | `src/gateway/session-utils.fs.ts:316,827`（转录大小及 `readSessionMessagesPageWithStatsAsync`），`src/gateway/server-methods/chat.ts:1637,3217`（`replaceOversizedChatHistoryMessages` 和历史组装）。 | 难 |
| `apply-image-access.mjs` | 产品允许的媒体根与上游签发/显示配合 | `src/media/local-media-access.ts:62`（`assertLocalMediaAllowed`）；网关调用见 `src/gateway/control-ui.ts`。不得在迁移时扩大权限边界。 | 难 |
| `apply-local-unrestricted-policy.mjs` | 本地受管运行时的工具策略兼容 | `src/agents/agent-tools.ts:385,886`（`createOpenClawCodingTools` 的 owner-only 策略分支）；需要保守核对授权边界。 | 难 |
| `apply-loopback-model-reliability.mjs` | 避免本地中继与 SDK 重复重试 | `packages/ai/src/providers/openai-completions.ts:141,174-182`（`streamOpenAICompletions` 和请求选项）。 | 易 |
| `apply-material-preview-csp.mjs` | 支持桌面壳中的本地讲义预览 | `src/gateway/control-ui-csp.ts:38`（`buildControlUiCspHeader`）；迁移要验证其他 CSP 策略不变。 | 中 |
| `apply-metre-lock.mjs` | Metre 的服务端锁定兜底 | `src/gateway/server-methods.ts:722`（`handleGatewayRequest` 授权边界）；锁的业务逻辑仍是碧琪自己的。 | 难 |
| `apply-noop-write-continue.mjs` | write / edit 的三处 no-op 结果去掉 `terminate: true`，整批工具结果全为 no-op 时 agent 循环照常发下一次模型请求，不再留下无最终文字的 `toolUse` 空回复；「No changes made …」提示原样保留 | `src/agents/sessions/tools/edit.ts`（all-no-op 与 `EditNoChangeError` 分支返回不带 `terminate` 的 `textResult`）、`src/agents/sessions/tools/write.ts`（相同内容预检返回不带 `terminate` 的 `textResult`）；循环判定在 `packages/agent-core` 的 `shouldTerminateToolBatch`。新增于 2026-11-27（`aa9c0016`），已搬进 `cle-core`（`53c72a9f`/`4106ee36`，`pinkie-patches.json` sha256 `cf7ba164…`），测试 `src/agents/sessions/tools/{edit,write}.test.ts > C.le. noop write continue`；内核去掉这三处 `terminate` 后本补丁即可退役。 | 易 |
| `apply-optimistic-user-reconcile.mjs` | 按发送标识对账，避免乐观回显重复或吞字 | 行为落点：`ui/src/pages/chat/chat-history.ts:777`（`loadChatHistory`）、`chat-send.ts:339`（`appendUserChatMessage`）、`chat-thread.ts:861`（`buildChatItems`）。碧琪的实现依赖时间线补丁。 | 难 |
| `apply-overflow-compaction-events.mjs` | 回传运行中溢出压缩的开始/结果 | `src/agents/embedded-agent-runner/run.ts:624,2787`（`runEmbeddedAgent` 溢出重试分支）；事件发布由 `src/infra/agent-events.ts` 提供。 | 中 |
| `apply-pinkie-managed-skills.mjs` | App 的打包技能参与上游搜寻 | `src/skills/loading/workspace.ts:885,1170`（`loadSkillEntries` 合并附加目录）。 | 中 |
| `apply-preflight-compaction-events.mjs` | 发送前的压缩状态通知 | `src/auto-reply/reply/agent-runner-memory.ts:707,906`（`runPreflightCompactionIfNeeded` 的 `notifyCompaction`）。 | 中 |
| `apply-queue-unconfirmed.mjs` | 把尚未确认送达的队列项与失败、成功明确区分 | 行为落点：`ui/src/pages/chat/chat-queue.ts:110-128`（`updateQueuedMessageForSession` / `persistQueuedMessagesForSession`）、`chat-send.ts:556,1030`（`sendQueuedChatMessage` / `flushChatQueue`）、`composer-persistence.ts:441`（`persistStoredChatComposerQueue`）。 | 难 |
| `apply-retry-single-user.mjs` | 回复前失败重试时不重复写同一条真人输入 | `src/agents/embedded-agent-runner/run/attempt.ts:854,4273-4290`（`runEmbeddedAttempt`、会话叶和重试/合并处）。 | 难 |
| `apply-retry-user-preservation.mjs` | 重试时不丢首次真实用户记录 | `src/agents/embedded-agent-runner/run/attempt.ts:673,854,4273`（`flushSessionManagerFile` / `runEmbeddedAttempt`）和 `src/agents/embedded-agent-runner/session-manager-init.ts:102`（`prepareSessionManagerForRun`）。 | 难 |
| `apply-same-session-recovery.mjs` | 压缩故障继续用原会话时给出准确提示 | `src/auto-reply/reply/agent-runner-execution.ts:1463` 的 `buildContextOverflowRecoveryText`；`reply-delivery.ts` 是调用侧，不是定义。 | 易 |
| `apply-steer-fallback-wait.mjs` | 立即追加时等待同一会话中的确认，防止重复落盘 | `src/auto-reply/reply/agent-runner.ts:1130,1268-1282`（`runReplyAgent` 接管发送）和 `src/gateway/server-methods/chat.ts:4622`（`persistFallback` 调用）。 | 难 |
| `apply-steer-identity.mjs` | 追加和队列复用同一发送标识 | 行为落点：`ui/src/pages/chat/chat-send.ts:266-275,385,986`（发送参数、`sendSteerChatMessage`、`steerQueuedChatMessage`）。 | 中 |
| `apply-steer-images.mjs` | 追加时携带当前轮图片 | `src/auto-reply/reply/agent-runner.ts:1268`、`src/agents/embedded-agent-runner/runs.ts:408`（队列接口）、`src/agents/embedded-agent-runner/run/attempt.queue-message.ts:130,247`（`steerAndWaitForTranscriptCommit`）。 | 难 |
| `apply-stream-survive-steer.mjs` | 追加消息不清掉正在显示的回复 | 行为落点：`ui/src/pages/chat/chat-send.ts:556,704-706`（发送确认与 `chatRunId`），`chat-gateway.ts:155`（`handleChatEvent`）。 | 中 |
| `apply-thinking-capabilities.mjs` | 尊重显式配置的模型思考能力 | `src/auto-reply/thinking.ts:79,181`（`resolveThinkingPolicyContext` / `resolveThinkingProfile`）、`packages/ai/src/model-utils.ts:45,68`、`packages/ai/src/providers/openai-completions.ts:584,597`（`streamSimpleOpenAICompletions`）。 | 难 |
| `apply-work-first-chat.mjs` | 当前轮的成品镜像与原答复正确归并 | 行为落点：`ui/src/pages/chat/chat-thread.ts:508-556,861`（`isSameSourceRelayNativeDuplicate`、`collapseSequentialDuplicateMessages`、`buildChatItems`）。补丁使用的是碧琪时间线/乐观对账新增的符号。 | 难 |
| `apply-work-first-media-gate.mjs` | 写入 Webchat 媒体前复核交付状态 | `src/gateway/server-methods/chat.ts:4634,4729`（`appendWebchatAgentMediaTranscriptIfNeeded`、`deliver` 回调）；保护顺序需要回归。 | 难 |
| `apply-work-thinking.mjs` | 空工具数组不截断思考文本 | `packages/ai/src/providers/openai-completions.ts:141,478`（`streamOpenAICompletions` 的流增量分支）；同基准的原生传输 `src/agents/openai-transport-stream.ts:3196` 已有长度检查，不能混为同一处。 | 易 |
| `reapply-unrestricted-patch.mjs` | 碧琪模式提示在既有模型传输中兼容 | `src/agents/openai-transport-stream.ts:2008,2054,2748,2779`（原生 Responses / Completions 的 payload 钩子）及 `packages/ai/src/providers/openai-completions.ts:141,174`（workspace 的 AI 包）。 | 难 |

### 独立复核建议

- 在上游固定 tag 下，任选三处，例如 `git grep -n -F 'function serveResolvedFile' -- src/gateway/control-ui.ts`、`git grep -n -F 'const mergedExtraDirs' -- src/skills/loading/workspace.ts`、`git grep -n -F 'async function handleGatewayRequest' -- src/gateway/server-methods.ts`；对照对应补丁的匹配点。
- CUA 缺件用 `git ls-files '*cua-computer*' '*computer-tool*'` 和两个包的 dist 相对路径清单交叉查证。两端安装脚本确实列出这条兼容补丁（`installer/macos/apply-theme.sh:532`、`installer/windows/apply-theme.ps1:120`），不等于这个版本一定应用成功。不要在 K0 凭较新版报告添加不存在的模块。
- 表中的「行为落点」是迁移调查入口，不证明全部压缩锚点在发布包上命中。这是 K3 才要逐项证明的事。

## K3-4 · 迁移后核对索引（历史截面）

上表保留 K0 的上游定位，不能当作清理后的在盘文件数。[K3 存档](progress/K3.md) 取自[产品 78ff7aa8](https://github.com/Cle0726/super-pinkie/tree/78ff7aa8d120c5a0b4e00b533c90ab43cb66a662/patch)：37 项 = 34 个内核迁移 + 2 个有意留存 + 1 个调度器。留在产品侧的是 `reapply-unrestricted-patch.mjs`（#21，安装期兼容）和 `apply-computer-v2.mjs`（#34，基准没有对应落点）；`apply-all.mjs` 仅为调度器。清理后只看本地「待同步 0」无法证明已归档的 34 项齐全。

下表指向 [c.4](https://github.com/Cle0726/cle-core/blob/409538592954029782ed15a7748bbf8a015e8385/pinkie-patches.json) 主线的首次迁入提交，不用整合前分支头。另有 [chat-linebreaks 登记](https://github.com/Cle0726/cle-core/commit/3b41857b8ec5a2bf675ebe09d33a383737938166)、[composer-drafts 类型修正](https://github.com/Cle0726/cle-core/commit/2f93275cf0c1a14bd193ead11c455384c0cabc76)、[overflow-compaction-events v2](https://github.com/Cle0726/cle-core/commit/41403b5b88a079a59f7a092ac4e9e30e22bb9ee3)。

[c.5](https://github.com/Cle0726/cle-core/blob/5d2115a0950a1b2ec1487a726de548bca86c8a33/pinkie-patches.json) 与 [v2027.1.1](https://github.com/Cle0726/cle-core/blob/2ad29481f37dd2f8364334a9f85ece0c9a564e35/pinkie-patches.json) 的清单同一 Git blob（`4038a23eb9d51ecaeb7969d2b634d24c2351bea0`）。相对 c.4，只有 `apply-image-access` 的补丁哈希随 [#786](https://github.com/Cle0726/super-pinkie/pull/786) 更新；不要用旧档原值直接判新清单。

离线复核：`node --test tests/cle-k3-archived-sync.test.mjs`。可额外将 `K3_C4_MANIFEST`、`K3_C5_MANIFEST` 分别指向上述提交的本地 `pinkie-patches.json`（后者也可用 v2027.1.1）。未提供时只验档案、固定投影摘要和合成反例。这里不证明某个安装包或后续版本通过验收。

| 补丁名（省略 patch/ 和 .mjs） | cle-core 主线首次迁入 |
|---|---|
| `apply-brand-text` | [faa5d1d1](https://github.com/Cle0726/cle-core/commit/faa5d1d1bc170696421087fde30b44f852f7f566) |
| `apply-chat-linebreaks` | [8f5c37e4](https://github.com/Cle0726/cle-core/commit/8f5c37e430cff2fb52ab31d5803111854feca0ed) |
| `apply-chat-math` | [eab44e54](https://github.com/Cle0726/cle-core/commit/eab44e540452f03b225af099631ce97c34ac0d45) |
| `apply-chat-timeline` | [f0c041f6](https://github.com/Cle0726/cle-core/commit/f0c041f6ecb31a76fbd30df9def5d2073c2c6667) |
| `apply-compaction-boundary-recovery` | [a88af5ad](https://github.com/Cle0726/cle-core/commit/a88af5ada9ee8522e63f7a798f81eaf5ae0e552f) |
| `apply-composer-drafts` | [47f342d6](https://github.com/Cle0726/cle-core/commit/47f342d6c2d02a107b4aa3f583864592f48429f8) |
| `apply-context-budget` | [62d40e56](https://github.com/Cle0726/cle-core/commit/62d40e56ff716ddcb5a0e9eb0a76b5cf7d646d2d) |
| `apply-control-ui-cache` | [5619bb80](https://github.com/Cle0726/cle-core/commit/5619bb80c3de8e075e6077cdd7ae833d5bb52db8) |
| `apply-control-ui-file-delivery` | [d788dfe4](https://github.com/Cle0726/cle-core/commit/d788dfe40877bae5997e63650570ef8dea78998d) |
| `apply-control-ui-workspace-media` | [a03121e0](https://github.com/Cle0726/cle-core/commit/a03121e05eb6791cb6e0a162fcbfa78fed8d22a2) |
| `apply-fake-ip-benchmark-v6` | [2953fb9f](https://github.com/Cle0726/cle-core/commit/2953fb9f4319870ff76b65268758cf475d591b90) |
| `apply-history-image-thumbnails` | [8b62a829](https://github.com/Cle0726/cle-core/commit/8b62a8292720c94523ae3595719e294a0f76ae9e) |
| `apply-image-access` | [a6da0ff7](https://github.com/Cle0726/cle-core/commit/a6da0ff791074c207cc35055b5cb8a4dc37555ab) |
| `apply-local-unrestricted-policy` | [f71c4dc7](https://github.com/Cle0726/cle-core/commit/f71c4dc727c8c5663a90b72519586474b99ad17d) |
| `apply-loopback-model-reliability` | [fbc43e1e](https://github.com/Cle0726/cle-core/commit/fbc43e1ead1789c0c23a62ccf6a58ff1915a5a71) |
| `apply-material-preview-csp` | [01999d26](https://github.com/Cle0726/cle-core/commit/01999d26aac4b2d61db627a8fd64ab6de110e634) |
| `apply-metre-lock` | [b3dd3e3c](https://github.com/Cle0726/cle-core/commit/b3dd3e3cd4368b68db16de82d5ba61d0063bbfa8) |
| `apply-noop-write-continue` | [53c72a9f](https://github.com/Cle0726/cle-core/commit/53c72a9fdf40a55aad7d3ee27ad19df10c7872c6) |
| `apply-optimistic-user-reconcile` | [9dc47064](https://github.com/Cle0726/cle-core/commit/9dc4706462a331cc01e366290af09ee791753454) |
| `apply-overflow-compaction-events` | [068bab94](https://github.com/Cle0726/cle-core/commit/068bab94ac1288840f90e079da8951e847db1a5d) |
| `apply-pinkie-managed-skills` | [aae1c3e6](https://github.com/Cle0726/cle-core/commit/aae1c3e68ff761bd7bafec0e99d1b04cd4d4be2d) |
| `apply-preflight-compaction-events` | [6a2984cd](https://github.com/Cle0726/cle-core/commit/6a2984cdc9aebf7916043c1f5b577de4c04455a4) |
| `apply-queue-unconfirmed` | [dcadbbda](https://github.com/Cle0726/cle-core/commit/dcadbbdafb29a8fe2c1dcbe29d11dda469d47399) |
| `apply-retry-single-user` | [d9b98fda](https://github.com/Cle0726/cle-core/commit/d9b98fda4881bbbd898f64261dc6d5f237c82270) |
| `apply-retry-user-preservation` | [d4f2f75f](https://github.com/Cle0726/cle-core/commit/d4f2f75f50136fdea164c463bca4442f01e4bee5) |
| `apply-same-session-recovery` | [ac9cc452](https://github.com/Cle0726/cle-core/commit/ac9cc452574decad9dd9ae72ce76a938e986ee27) |
| `apply-steer-fallback-wait` | [295dd7ea](https://github.com/Cle0726/cle-core/commit/295dd7eaccf2a11461ec59a5c9353748d455ba17) |
| `apply-steer-identity` | [a3da7efd](https://github.com/Cle0726/cle-core/commit/a3da7efd60b089938963d79c6848eceb1ffbfc52) |
| `apply-steer-images` | [ae2a5675](https://github.com/Cle0726/cle-core/commit/ae2a56753e7e7922c168936085f69fd8c8aa3b47) |
| `apply-stream-survive-steer` | [ef1fe471](https://github.com/Cle0726/cle-core/commit/ef1fe47151bba50135aa233db3be52d3448b683b) |
| `apply-thinking-capabilities` | [fffe1268](https://github.com/Cle0726/cle-core/commit/fffe126865fef265b457a299af9ed771a58151a1) |
| `apply-work-first-chat` | [84932029](https://github.com/Cle0726/cle-core/commit/8493202969db020f69db92d0cc74506bc7653981) |
| `apply-work-first-media-gate` | [f1b37c84](https://github.com/Cle0726/cle-core/commit/f1b37c849af9d0f81dc42af5d5d976f86c4d7194) |
| `apply-work-thinking` | [556d3adc](https://github.com/Cle0726/cle-core/commit/556d3adce4c691c938e2093b8b84537f527f5679) |

# K8-2 Mac 真实引擎实测证据报告

## 1. 测试环境

- **日期**:2026-12-07,`09:09:40.959Z` – `09:12:12.398Z`
- **平台**:`darwin/arm64`(macOS 26.4.1),Node `v24.20.0`
- **被测 `cle-core` SHA**:`da1303b9cd413451326ba4da0a5a1f9ad0dab341`(`origin/main`)
- **被测真实二进制**:
  - Codex:`codex-cli 0.172.0`(`codex app-server`)
  - Antigravity:`/Applications/Gemini.app/Contents/Helpers/agy acp`(ACP v1)
  - Claude Code:`2.1.263 (Claude Code)`(`claude -p --input-format stream-json --output-format stream-json`)
- **交叉参照**:Windows `cxk82` 报告(`#870`,`briefs/cle-core-1120/progress/K8-2-real-engines.md`)与 K8-6 个人路径校验修复(`cle-core#388`)。
- **隔离与零凭据边界**:隔离临时工作目录 `<WORKDIR>`、隔离 `OPENCLAW_STATE_DIR` `<STATE_DIR>`;对 `~/.openclaw`、`/Applications/超級碧琪.app`、`~/Library/LaunchAgents`、`18789` 正式网关均为 0 次写入;0 次读取/存储/记录任何凭据。

## 2. 汇总结果矩阵(数据均来自 `final-summary.json`)

### Codex(`0.172.0`)

| 子任务 | 结果 | 耗时 | 事件数 | 关键字段 |
|---|---|---|---|---|
| Task 1(shell 命令 + 创建 `codex-note.txt` + patch `hello.txt`) | **PASS** | `25.3s`(`25284ms`) | `66`(`seq 1..66`) | `16 tool_call`、`20 assistant_message`、`6 background_work`、`turn_completed`、`fileCreated=true`、`fileContent="CODEX_K82_OK"`、`patchedHello=true`、`pendingAfter=0` |
| Approval(`exec_approval` 真实触发) | **PASS** | `11.5s`(`11515ms`) | `48`(`seq 67..116`) | 捕获到真实 `exec_approval`(`approvalsHandled=1`),引擎消费批准后执行命令创建文件(`fileContent="CODEX_APPR_OK"`),`pendingAfter=0`,`turn_completed` |
| Stop(运行中 `stopSession`) | **PASS** | `6.6s`(`6640ms`) | `13`(`seq 117..131`) | `stopDurationMs=1456`,`lifecycleState="interrupted"`,`pendingAfter=0` |

### Antigravity(`agy acp`,ACP v1)

| 子任务 | 结果 | 耗时 | 事件数 | 关键字段 |
|---|---|---|---|---|
| Task 1 + 真实批准(shell 命令 + 创建 `agy-note.txt` + patch `hello.txt`) | **PASS** | `41.9s`(`41897ms`) | `52`(`seq 132..183`) | `14 tool_call`,`3` 次真实 `exec_approval` 请求均被批准并被引擎消费(`approvalsHandled=3`),`fileContent="AGY_K82_OK"`,`patchedHello=true`,`pendingAfter=0`,`turn_completed` |
| Stop(运行中 `stopSession`) | **PASS** | `6.1s`(`6121ms`) | `6`(`seq 184..189`) | `stopDurationMs=803`,`lifecycleState="interrupted"`,`pendingAfter=0` |

### Claude Code(`2.1.263`,默认宿主 CLI)

| 子任务 | 结果 | 耗时 | 事件数 | 关键字段 |
|---|---|---|---|---|
| 真实 `stream-json` 启动 + 隔离 `ClaudeProcessGroup` 看门狗 + `stopSession` | **PASS** | `6.1s`(`6108ms`) | `6`(`seq 196..201`) | `stopDurationMs=804`,`lifecycleState="interrupted"`,`pendingAfter=0` |
| 默认宿主任务执行 | **未通过(如实记录,不标记为 PASS)** | `15.7s`(`15661ms`) | `6`(`seq 190..195`) | `termKind="HOST_PROXY_502_BACKOFF_STOPPED"`:默认宿主 `~/.claude` 代理在 `api_retry` 上返回 HTTP `502 server_error`(10 次指数退避重试),0 次读取/触碰任何凭据;`stoppedCleanly=true` |

**附加真实诊断发现**:`claude.ts` 未将中间的 `system/api_retry` 事件上抛给 `ThreadEventStore`,导致 UI 在重试退避期间静默停留在 `running` 状态——这是一个可直接修复的真实问题,非测试环境假象。

## 3. 统一事件流与 ≥30s 断线重连证明

- 三个引擎共向**同一个** `createThreadEventStore()` + `ThreadLifecycleTracker` + `PendingRequestStore` + `ContinuationWakeTracker` 发出 **257 条事件总数**,分布在 8 个线程中:`k82-mac-codex-1`、`k82-mac-codex-appr`、`k82-mac-codex-stop`、`k82-mac-agy-1`、`k82-mac-agy-stop`、`k82-mac-claude-1`、`k82-mac-claude-stop`、`k82-mac-catchup-30s`。
- `hello.txt` 最终内容:`hello world\nCODEX_K82_PATCH\nAGY_K82_PATCH\n`
- **31.0 秒真实断线重连(`31002ms`)**:Client B 在 Codex Turn 1 后的 `afterSequence=224` 处断线,Turn 2 在离线窗口期间照常实时运行;Client B 在 `31002ms` 后通过 `store.replayAfter(threadId, 224)` 重连,`replayMode="delta"`,`beforeDisconnectCount=20`,`replayedCount=40`,`liveTotalCount=60`,验证结果:**`exactMatch=true`、`zeroDuplicates=true`、`strictlyIncreasing=true`**。

## 4. 脱敏录制与关键信息过滤校验

- 导出的 `recording.final.sanitized.jsonl`(257 行,存储于仓库之外的本地位置)通过 `validateJsonlRecording()` 校验:`redactionOk=true`,`redactionFindings=0`。
- 个人路径正则校验(类 Unix 用户目录前缀、类 Unix home 目录前缀、Windows 盘符用户目录前缀、家目录波浪号前缀四类模式):`personalPathLeak=false`。

## 5. Companion Gateway Adapter 合同与陷阱测试套件(`cle-core@da1303b9`)

- 执行结果:`6/6` 测试文件、`97/97` 测试全部 PASS:
  - `claude.test.ts`:31
  - `codex.test.ts`:16
  - `antigravity.test.ts`:14
  - `provider-adapter.test.ts`:7
  - `bridge-integration.test.ts`:12
  - `three-provider-matrix.boundary.test.ts`:17

## 6. 诚实结论与遗留缺口

- **已在真实 macOS 上验证通过**:
  - Codex:完整闭环(真实批准消费、patch、stop、31 秒断线重连)均已验证,闭合了 Windows `#870` 中记录的 tool-call/批准消费/patch/stop 缺口。
  - Antigravity:完整闭环(14 次真实工具调用、3 次真实批准全部被消费、patch、stop)均已验证。
- **未验证 / 遗留缺口**:
  - Claude Code 在默认宿主认证下的真实任务执行完成**因宿主代理返回 502 而未验证**,本报告不将其标记为 PASS。
  - K8-0 原始 T3 基线样本保持独立,不纳入本次结论。
- 全文未出现任何个人用户名或个人路径(统一使用 `<USER_HOME>`、`<WORKDIR>`、`<STATE_DIR>`、`<REPO>` 占位符)。

# K8-2 / K8-0 三家外部引擎真机实测

状态：**K8-2 ★ 没过；K8-0 三家真实样本仍未通过。** 2026-12-07，Windows，Codex-Win-k82r。只做验收，不改产品代码。Codex 有真实任务、命令输出和拒绝审批事件；Claude 返回认证类失败；Antigravity 回合结束但未观察到工具执行。三家都没有完整证明补丁、审批拒绝返回引擎和运行中中断。没有用假进程冒充真实结果。

交付：[PR #870](https://github.com/Cle0726/super-pinkie/pull/870)（草稿）；等待上述缺口复测。

## 范围和版本

- 核查对象：`Cle0726/cle-core` GitHub `main`，`da1303b9cd413451326ba4da0a5a1f9ad0dab341`。只读克隆中的 `origin/main` 是旧的 `37189022`；实际 GitHub 远端名为 `gh`，先 `git fetch origin` 再 `git fetch gh main`，后者才是上述最新版。导出该提交到 `F:/tmp/k82-real-check` 执行，未修改克隆。
- `createAgentsBridge` + 对应真实 `provider-adapter` + `createThreadEventStore` + `createPendingRequestStore`；均为本机进程内直连，**不是网关 / Metre 前台端到端**。桥接记录的外层字段名是 `kind`，下方按用户所说的 type 列出其值。
- 状态目录、工作仓库、临时文件均设在 `F:/tmp/k82-real-check`；各 CLI 使用已有登录态，测试未读取、复制或打印凭据文件，未启动正式网关 / App。CLI 自己如何管理其登录及日志不在本记录的观察范围。
- Codex 使用真实安装的 `codex.exe app-server`，Claude 使用真实 `claude.exe`，Antigravity 使用真实 `agy.exe acp --sandbox`。Windows 上前两家通过明确 exe 路径避开 `.cmd` shim；Codex 仅替换启动路径，参数和管道仍由 adapter 产生。Antigravity 的 main 默认命令是 `agy_acp_server`，本机提供的是 `agy.exe acp`，因此显式指定。没有更改产品代码。
- 本次只输出事件序号 / kind、有限白名单状态和布尔值；不保存原始消息、命令输出、错误文本或录包。`patchTool` 是关键词粗检测，不能证明出现过补丁内容，**不作为补丁证据**。

## 真实结果

### Claude Code

结论：**没过（认证类失败）**。两次真实请求均到达 `turn_failed`；第二次分类为 `auth`，具体是登录失效、模型权限还是其他认证原因，现有脱敏信息不足以判断。不能据此断言 CLI 没有登录，也没有触碰登录文件进行排查。第二次摘录：

```text
startSession: ok; sendTurn: ok
1:provider_thread.updated 2:provider_turn.updated 3:assistant_message
4:provider_turn.updated 5:turn_failed 6:session_closed
terminal=turn_failed failureClass=auth
deniedRequested=false commandOutputCanary=false patchTool=false
```

启动：下方公共准备后运行 `...K8-2-real-engines-harness.mts claude`；实际子进程是 `claude.exe -p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio`，另带 adapter 生成的权限 / 会话参数。停止只发生在失败之后；没测到运行中中断、工具、命令输出、补丁和审批。

### Codex

结论：**部分通过，不足以通过 K8-2**。第一个真实任务在 `F:/tmp/k82-real-check/work` 创建了 `k82-proof.txt`（`git status --short` 为 `?? k82-proof.txt`，长度 12 字节）；有工具和携带预设标记的命令输出，回合正常结束。输出内容本身不落盘。本轮摘录：

```text
1:provider_thread.updated 2:provider_turn.updated 3:provider_thread.updated
4:tool_call ... 15:background_work 16–26:command_output.delta
27:tool_call ... 33–61:assistant_message ... 67:turn_completed 68:session_closed
commandOutputCanary=true; terminal=true
```

第二个任务在独立 `work-codex`，`approvalPolicy=untrusted`，请求执行输出标记的命令。桥接接到审批后调用 `respondApproval(..., decision: 'deny')`；调用未报错，之后仍有工具事件和正常终态：

```text
1:provider_thread.updated 2:provider_turn.updated 3:provider_thread.updated
4:tool_call ... 16:background_work 17:pending_request 18:approval_request
19:pending_request 20:approval_request 21:tool_call ... 45:turn_completed 46:session_closed
deniedRequested=true denyError=false commandOutputCanary=false terminal=turn_completed
```

这证明桥接接收审批并完成拒绝调用，但**未捕获引擎侧确认或拒绝后的明确响应，不能证明拒绝已被引擎消费**。未捕获真实补丁事件。两次均在终态后调用 `stopSession`，不能证明运行中中断。启动命令见下方：第一次 `...harness.mts codex`（当时工作目录是 `work`），第二次 `...harness.mts codex deny`；实际子进程为 `codex.exe app-server`。

### Antigravity

结论：**没过（有回复但没有实测到工具）**。显式 `approval-required` 策略先被 adapter 本地拒绝（源码 `antigravity.ts` 的 `policy()` 不支持该策略），没有启动引擎、没有消耗任务。随后按现有 adapter 支持的 `full-access` 策略启动，并显式给 `agy acp` 加 `--sandbox`；此项仅是 CLI 请求沙箱，**不等同证明桥接强制审批或完整系统隔离**。两次真实任务均出现相同事件，独立仓库里没有目标文件：

```text
startSession: ok; sendTurn: ok
1:provider_thread.updated 2:provider_turn.updated 3:assistant_message
4:provider_turn.updated 5:turn_completed 6:session_closed
deniedRequested=false commandOutputCanary=false patchTool=false terminal=turn_completed
```

`turn_completed` 只表示回合结束，不表示任务完成；本次没有工具、命令输出、补丁、审批，也没有运行中中断。启动：`...K8-2-real-engines-harness.mts antigravity`，子进程 `agy.exe acp --sandbox`。未采集回复原文，因此无法判断未使用工具的具体原因。

## 断线与重连

结论：**进程内事件存储增量回放通过；真实网络断线和前台重连没测。** 订阅者在发送后约 2.5 秒取消订阅，保留同一 store 的旁路订阅作独立顺序对照，等待至少 35 秒，再调用 `replayAfter(threadId, afterSequence)`，逐项比较序号和 kind：

```text
Codex 第一次: afterSequence=3 mode=delta expected=64 actual=64 equal=true
Codex 第二次: afterSequence=3 mode=delta expected=42 actual=42 equal=true
Claude 第二次: afterSequence=3 mode=delta expected=2 actual=2 equal=true
Antigravity: afterSequence=5 mode=delta expected=0 actual=0 equal=true
```

Codex 第一次是序号 4–67，期间有真实事件，能证明该次保留窗口内补发与旁路一致、无重复或缺序；Antigravity 的 0 条是空集相等，不是非空补发证据。没有模拟网关进程重启或浏览器 / WebSocket 掉线。

## 问题和未覆盖项

| 严重度 | 位置 | 复现 / 证据 | 建议 |
|---|---|---|---|
| 高 | Claude 真实适配 | 上述 `claude` 命令两次 `turn_failed`，第二次 `failureClass=auth` | 由用户自行确认 CLI 登录与模型访问，再用隔离目录复测；不提供或复制凭据 |
| 高 | Antigravity `agents-bridge/antigravity.ts` `policy()` | 显式 `approval-required` 返回 `Antigravity ACP does not support the requested runtime policy`；支持的策略下两次没有工具事件 | 核对策略与用户要求的审批边界；先解决后重测，不能用 `full-access` 冒充强制审批 |
| 高 | 三家验收 | 真补丁事件、引擎消费拒绝、运行中停止均无足够证据 | 在隔离仓库内分别做可观察的补丁、拒绝和中断复验；保留脱敏事件及进程收尾证据 |
| 中 | K8-0 原版 T3 Code | 本次使用 C.le. 桥，不是 T3 原版；真实三家样本不足 | 按 `METRE-NEXT.md` K8-0 第 4 条对 T3 本身补测，不能以本单替代 |
| 中 | K8-3 真实前台重连 | 本单仅进程内 store；新前台仍在重做 | **待复核（依赖 cle-core #374–#382）**：完成后从隔离前台断开网络至少 30 秒，用 `afterSequence` 比对服务端与界面事件序列；本单回放命令只能作后端对照 |

额度耗尽、三家 `runAdapterTraps`、K8-5 权限回归及正式发布不在本单实跑范围；未测不等于通过。K8-5 开关待复核（依赖 super-pinkie #858）；K5-3/K5-4 等用户。不能据本单推断其他批次通过。

## 复现（仅隔离目录；会消耗三家账户额度）

以下在 Windows PowerShell、仓库根执行，先确保 `F:/tmp/k82-real-check` 不存在；不要覆盖别人目录。`tsx` 和其依赖取只读克隆已有 `node_modules`，工作区用源码快照，不 checkout / 修改原克隆。路径与本机安装位置有关。各 CLI 必须自行已有登录，勿复制凭据。

```powershell
$core = 'F:/Projects/pinkie-wt/cle-k8-3-metre-web'
git -C $core fetch origin
git -C $core fetch gh main
git -C $core rev-parse gh/main  # 对照 da1303b9cd413451326ba4da0a5a1f9ad0dab341
New-Item -ItemType Directory F:/tmp/k82-real-check | Out-Null
cmd /c "git -C F:/Projects/pinkie-wt/cle-k8-3-metre-web archive da1303b9cd413451326ba4da0a5a1f9ad0dab341 src packages/normalization-core | tar -xf - -C F:/tmp/k82-real-check"
cmd /c "mklink /J F:\tmp\k82-real-check\node_modules F:\Projects\pinkie-wt\cle-k8-3-metre-web\node_modules"
[IO.File]::WriteAllText('F:/tmp/k82-real-check/package.json','{"type":"module"}',[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText('F:/tmp/k82-real-check/tsconfig.json','{"compilerOptions":{"baseUrl":".","paths":{"@openclaw/normalization-core/*":["packages/normalization-core/src/*"]}}}',[Text.UTF8Encoding]::new($false))
foreach ($n in @('claude','codex','antigravity')) { New-Item -ItemType Directory "F:/tmp/k82-real-check/work-$n" | Out-Null; git -C "F:/tmp/k82-real-check/work-$n" init -q }
$env:TMP='F:\tmp\k82-real-check'; $env:TEMP='F:\tmp\k82-real-check'
$env:OPENCLAW_STATE_DIR='F:\tmp\k82-real-check\state'; $env:TSX_TSCONFIG_PATH='F:\tmp\k82-real-check\tsconfig.json'
$loader='file:///F:/Projects/pinkie-wt/cle-k8-3-metre-web/node_modules/tsx/dist/loader.mjs'
$script='briefs/cle-core-1120/progress/K8-2-real-engines-harness.mts'
node --import $loader $script claude
node --import $loader $script codex
node --import $loader $script codex deny
node --import $loader $script antigravity
```

脚本与数据均在隔离目录，清理前先确认没有测试进程、路径确为 `F:/tmp/k82-real-check`，并先删除目录联接本身（不要递归跟随到只读克隆的 `node_modules`）；再确认目录里没有其他联接：

```powershell
[IO.Directory]::Delete('F:/tmp/k82-real-check/node_modules')
(Resolve-Path -LiteralPath 'F:/tmp/k82-real-check').Path
Get-ChildItem -LiteralPath 'F:/tmp/k82-real-check' -Attributes ReparsePoint -Recurse -Force
[IO.Directory]::Delete('F:/tmp/k82-real-check', $true)
```

本次已删除隔离目录；未发现由本次测试启动的 CLI 残留进程。大白话：Codex 真的干过活，也补回了断线时漏掉的事件；另外两家和审批、补丁、中途停止还没有足够证据，暂时不能说三家都通过。

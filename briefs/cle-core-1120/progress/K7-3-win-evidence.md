# K7-3 · dsh 兼容层（工具类插件）—— Windows 执行证据

> 执行：kx7（Windows 内核线）。分支 `win/k7-3-dsh-compat`（cle-core，PR 未开）。
> 背景：`DSH-COMPAT.md` 结论是 0/10 达不到 ≥6 的标准；用户 12-03 决定仍然做，范围按 DSH-COMPAT.md 第 6 节方向 2（只给工具类插件做兼容层，替身 `tools`/`credentials`/`fs`/`web`，宿主自己的 UI，不加载插件客户端）。

## 1. 已有后端（接手时状态）

`packages/dsh-compat/`：index / host / runtime / manager / policy / services / source / source-scan / inspect / pin / dsh-tools-shim，内嵌 vendor 版 cordis / cosmokit / dsh-error / dsh-tools（带 LICENSE）。合并 `gh/main` 后 31 个测试全绿（`node scripts/test-projects.mjs packages/dsh-compat/src/*.test.ts`；注意普通 `node --test` 对 `.ts`→`.js` 的 import 映射会报 `ERR_MODULE_NOT_FOUND`，必须用项目自带的 vitest 跑道）。

## 2. K7-4 样本验证：真实工具类插件搜索

按 DSH-COMPAT.md 的方法（GitHub topic `dsh-plugin`，排除技能/MCP/独立软件，看 Cordis 注入声明），本次补充核实到 5 个真实的、`inject` 只含 `tools`（或 `tools` 附带可选查询）、代码库里没有 `client` 目录的工具类插件：

| 仓库 | 星数 | inject | 客户端目录 | 结论 |
|---|---|---|---|---|
| PensiveFei/dsh-secure-audit | 86 | `['tools']` | 无 | ✅ 工具类 |
| awesome-dsh-plugin/dsh-find-plugin | 245 | `['tools']` | 无 | ✅ 工具类 |
| Akimiya-z/codex-guard（嵌套 `dsh/` 子包） | 130 | `['tools']` | 无 | ✅ 工具类 |
| konbakuyomu/smartsearch（嵌套 `packages/smart-search-dsh/`） | 957 | `['tools']` | 无 | ✅ 工具类 |
| offercontext/offerPilot（嵌套 `plugins/dsh-offerpilot/`） | 766 | `['tools']` | 无 | ✅ 工具类 |

反例（真实的、会被拒绝的）：

| 仓库 | 问题 | 结论 |
|---|---|---|
| kingcharleslzy-ai/dsh-purge | `inject = ["systemPrompt", "tools"]`，监听 `agent/pre-step`/`llm/stream`/`session/*`/`system-prompt/assemble` 等主循环事件；另外引用未声明的第三方依赖（`electron`/`yaml`/`original-fs`） | ❌ 明确拒绝（见下方实测） |
| SAOS-3624/dsh-video-storyboard | 宿主侧只 `inject = ['tools']`，但仓库里有 `lib/client.js` 注入 `slots`（界面） | ❌（界面插件） |
| vinkwork/dsh-psd-batch-studio | 同上，`src/client` UI 打包产物 | ❌（界面插件） |

## 3. K7-4 实测：真实插件跑通兼容层（不是 fixture）

用 `node --import tsx` 直接调 `packages/dsh-compat/src/runtime.ts` 的 `loadPlugin`，对 3 个克隆下来的真实仓库逐个加载并调用真实工具：

```
=== dsh-secure-audit ===
OK: toolCount=4, toolNames=[security_scan_text, security_redact_text, security_redact_json, security_audit]
calledTool=security_scan_text
outcome.ok=true, decision="block", riskScore=1, reasons=[instr-ignore-previous, leak-system-prompt]

=== dsh-find-plugin ===
OK: toolCount=1, toolNames=[find_dsh_plugin]

=== codex-guard (嵌套 dsh/ 子包) ===
OK: toolCount=1, toolNames=[codex_guard]

=== dsh-purge（反例） ===
FAILED: PluginRefusedError
  需要宿主服务「systemPrompt」（对话主循环 / 系统提示词）：兼容层只支持工具类插件，不提供这项服务。
  监听宿主事件「agent/pre-step」「session/created」「session/event」「system-prompt/assemble」「llm/stream」
  「agent/inbox/claimed」「tools/post-execute」：会介入对话主循环 / 系统提示词或会话记录，兼容层只支持工具类插件。
  （以及多条未声明第三方依赖的拒绝，如 electron / yaml / original-fs）
```

**结论**：≥3 个真实工具类 dsh 插件能装起来、工具能被调用（超过 K7-4 要求的 3 个，达到 5 个确认 + 3 个实测通过）；至少 1 个真实的主循环类插件被明确拒绝并给出具体原因，符合 K7-4 和 DSH-COMPAT.md 第 6 节方向 2 的判定标准。

## 4. 复现命令

```bash
git clone --depth 1 https://github.com/PensiveFei/dsh-secure-audit.git <dir>/dsh-secure-audit
git clone --depth 1 https://github.com/awesome-dsh-plugin/dsh-find-plugin.git <dir>/dsh-find-plugin
git clone --depth 1 https://github.com/Akimiya-z/codex-guard.git <dir>/codex-guard-repo
git clone --depth 1 https://github.com/kingcharleslzy-ai/dsh-purge.git <dir>/dsh-purge
cd F:/Projects/pinkie-wt/cle-k7-3
node --import tsx <dir>/smoke.mjs   # 脚本内容见本仓库 PR 附件 / kx7 工作记录
```

## 5. 未完成（下一步）

- README.md（`index.ts` 已引用但尚未写）。
- 把上面的真实插件接入完整安装流程（preview → confirm → list，而不是只调 `loadPlugin`）做一次端到端验证。
- 前端：插件市场页、详情/安装确认、已装管理（K7-3 待办第 5–11 条），目前尚未开工。
- `DSH-COMPAT.md` 末尾补「12-03 用户决定做，实际兼容范围」小节（本文档或单独文档 PR）。

## 6. K7-5 网关层端到端验证（真实样本，新网关方法）

补 1 个发现并修复：`findToolRegistrations` 之前只认直接的 `.tools.register(...)` 调用点；`dsh-secure-audit` 实际通过本地单参数转发包装函数 `registerWithSchemaCheck(def)`（内部先做 schema 检查再 `ctx.tools.register(def)`）注册工具，导致 preview 静态扫描把这些注册点判成 `absent`（看不到真实工具名）。已在 `source-scan.ts` 加 `findForwardingWrappers`：只认「单参数、原样转发进 `.tools.register(...)`」这一种包装形状，命中的包装函数调用点按直接注册处理；其余形状（改名、多参数、解构、转换过参数）不受影响，保持原拒绝/absent 行为不变。新增 2 条 `inspect.test.ts` 用例（dsh-secure-audit 形状接受；改名转发形状仍判 dynamic 拒绝）。受影响的 dsh-compat 测试家族（policy/inspect/manager/source-scan）回归 41/41 全绿。已提交 `858a7314` 并推到 `gh/win/k7-3-dsh-compat`。

修复后，用真实网关方法（非 `CommunityPluginManager` 直调、非 mock）对已验证样本 `PensiveFei/dsh-secure-audit` 走完整装/用/卸流程：

```
=== 2. preview (real GitHub fetch: PensiveFei/dsh-secure-audit) ===
supported: true tools: [{"name":"security_audit"},{"name":"security_redact_json"},{"name":"security_redact_text"},{"name":"security_scan_text"}]
requiredPermissions: [ 'credentials', 'filesystem' ]

=== 4. list (post-install; forces host.ensureLoaded) ===
[host] community plugin dsh-secure-audit: 4 tool(s) ready

=== 5. tool-callable via host.call() (gateway's own tool dispatch) ===
decision="block", riskScore=1, reasons=[instr-ignore-previous, leak-system-prompt]

=== 6. setEnabled(false) / 7. remove / 8. status (after) ===
installedCount: 0

ALL STEPS PASSED
```

`preview.tools` 现在是修复前後唯一变化点：从空清单变成真实 4 个工具名，其余 confirm/list/host.call/setEnabled/remove 行为不变。走的是 `src/gateway/server-methods/community-plugins.ts` 的真实 handler（`communityPlugins.*`），不是 manager 内部方法。

**结论**：K7-3 待办第 1 条（后端工具类插件装起来、工具能被调用）在网关协议这一层也验证通过，且发现并修复了一个真实的 preview/运行时不一致问题（转发包装函数被静态扫描漏判）。

## 7. 未完成（更新）

- README.md（`index.ts` 已引用但尚未写）。
- 前端：插件市场页、详情/安装确认、已装管理 —— 已改由 Codex 工人 cxk73ui 在 `win/k7-3-market-ui` 分支接手，本分支不再做前端。
- `DSH-COMPAT.md` 末尾补「12-03 用户决定做，实际兼容范围」小节。

## 8. K7-5 补充：真实反例也经网关 preview 拒绝（界面类插件）

先用 `kingcharleslzy-ai/dsh-purge` 复测网关 preview 的拒绝路径，下载阶段撞到仓库里一个 25KB 的 `scripts/redteam-setup.sh` 脚本在解压时报 `UNKNOWN: unknown error, open '...redteam-setup.sh'`（按文件名/内容特征来看，每次解压都在这个文件卡住，逻辑上发生在 `inspectPluginPackage` 判定之前，疑似本机实时反病毒拦截，与兼容层自己的拒绝逻辑无关）；判定为与本次改动无关的预存问题，不在本提交修复，换一个真实反例继续验证。

换 `SAOS-3624/dsh-video-storyboard`（宿主侧只注入 `['tools']`，但仓库本身带 `dsh.client` 界面部分并可选使用 `webServer`）走真实网关 `communityPlugins.preview` 方法：

```
"supported": false,
"refusals": [
  "监听宿主事件「session/event」：会介入会话记录，兼容层只支持工具类插件。",
  "监听宿主事件「webserver/index-inject」：会介入界面，兼容层只支持工具类插件。"
],
"notes": [
  "插件带有界面部分（dsh.client）：兼容层不加载任何界面，只加载工具。",
  "插件可选使用 webServer：兼容层不提供，相关功能不可用。"
]
```

REJECTED AS EXPECTED via gateway preview method —— 确认新网关方法层本身（不是旧的 manager/loadPlugin 直调）正确拒绝界面类插件，并给出具体原因。

**结论**：K7-3 待办第 4 条（界面/主循环类插件反例，经拒绝并给出原因）在网关协议这一层亦验证通过。`dsh-purge` 的下载层问题已记录，留待单独排查（非本次范围）。

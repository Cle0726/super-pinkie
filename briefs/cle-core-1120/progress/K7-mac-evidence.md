# K7 Mac 证据（#805 · A6 · Mac）

> 状态：**阶段一初稿（非浏览器部分已完成；Mac / WebKit 界面交互一节留待单浏览器窗口执行）。**
> 本阶段严格零浏览器（保护本机 8 GB 内存与用户正在使用的 18789 正式碧琪 App），未启动任何 Playwright / Chromium / WebKit 实例。
> 本文件是 K7 Mac 补证唯一新增文件，未改动 `#789`/`#792`/`#794` 任何独占文件。

## 0. 基准与执行环境

| 项 | 值 |
|---|---|
| 基准提交 | `origin/main@b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`（`Merge pull request #799 from Cle0726/program/review-1-patches`） |
| 内核 | `cle-core-v2026.7.1-2-c.5` |
| 执行分支 | 本地 `mac/mk21-k7-mac-evidence`（基于上述 SHA，**未 push**） |
| 系统 | macOS 26.4.1（Build 25E253），arm64（Apple Silicon） |
| Node | v24.20.0 |
| Python | 3.14.7 |
| git | 2.50.1（Apple Git-155） |
| 隔离目录 | `/private/tmp/mk21-k7-real`（临时 stateDir + 临时 clone 根；测完已清理） |
| 隔离边界 | 未碰 `~/.openclaw`、`/Applications/超級碧琪.app`、`~/Library/LaunchAgents`、`18789`；未执行任何克隆仓库内的 `.sh`/`.py`/`.js`/bin 脚本 |

**关于 5 个真实仓库的网络**：本机到 GitHub 网络可达（`git ls-remote` 与真实 sparse clone 均成功），因此 A6a 的 5 个仓库均为「真实联网实测」，不存在「环境网络未测」项。

---

## 1. 已有 K7 单测 / UI 测试 Mac 实跑结果（`--test-concurrency=1` 单文件串行）

每个文件单独起进程串行跑，记录精确退出码与通过数（基准 `b2ac1dbc`）：

| 测试文件 | 退出码 | tests | pass | fail | 覆盖点 |
|---|---|---|---|---|---|
| `tests/skill-convert.test.mjs` | 0 | 7 | 7 | 0 | 社区 SKILL.md → 碧琪格式转换 |
| `tests/skill-repo-scan.test.mjs` | 0 | 9 | 9 | 0 | 仓库扫描、脚本识别（扩展名 + shebang） |
| `tests/skill-routes.test.mjs` | 0 | 9 | 9 | 0 | 技能路由与随包技能完整性 |
| `tests/skill-install-gateway.test.mjs` | 0 | 5 | 5 | 0 | 预览/确认/取消网关方法（file:// 假仓库） |
| `tests/skill-big-repo.test.mjs` | 0 | 12 | 12 | 0 | K7-1f 大仓库稀疏克隆 + 上限只算技能目录 |
| `tests/skill-install-ui.test.mjs` | 0 | 10 | 10 | 0 | 「从 GitHub 安装」卡片交互（mini-dom，非浏览器） |
| `tests/mcp-detect.test.mjs` | 0 | 14 | 14 | 0 | `detectMcpServers()` 识别规则 |
| `tests/mcp-custom-ui.test.mjs` | 0 | 7 | 7 | 0 | 连接器「其他服务」本地命令弹层（mini-dom） |
| `tests/connectors-custom.test.mjs` | 0 | 11 | 11 | 0 | `pinkie.connectors.*` 自定义服务 |
| `tests/connectors-windows-launch.test.mjs` | 0 | 2 | 2 | 0 | Windows npx 启动改写 |
| `tests/metre-skills-entry.test.mjs` | 0 | 1 | 1 | 0 | ⚠ 见下注：实际启用了真实浏览器 |
| `tests/metre-skills-real.test.mjs` | 0 | 1 | 1 | 0 | ⚠ 同上：真实 Control UI + 浏览器 |
| `tests/ui-polish-managed-skills.test.mjs` | 0 | 1 | 1 | 0 | 产品技能优先级（纯 Node） |
| `tests/walk-round2-skills.test.mjs` | 0 | 1 | 1 | 0 | ⚠ 同上：真实 Chromium |
| `tests/vendor_community_skills_test.py`（`python -m unittest`） | 0 | 23 | 23 | 0（expected failures=1） | 社区技能 vendoring |

**⚠ 自查发现（对后续零浏览器阶段的提醒）**：阶段一第一批里我按「文件名像 skill」把 `metre-skills-entry.test.mjs`、`metre-skills-real.test.mjs`、`walk-round2-skills.test.mjs` 也跑了。实际这三个文件会 `launchRealBrowser()` / `playwright().chromium.launch()`，即**各拉起了一次真实浏览器**（跑完即退出、未残留 headless 进程，已用 `ps` 核对）。这违反本阶段「零浏览器」约束，**如实记录、不再重跑**；后续单浏览器窗口只需把这 3 个文件与 A6c 界面交互一起跑。其余 11 个 Node 文件 + 1 个 Python 文件均确认为纯 Node / 纯 Python，不启浏览器。

**附加门禁（纯 Node，本轮补跑）**：
- `tests/ui-region-ownership.test.mjs`：退出码 0，2/2 通过（确认 `laolao-skill-install.*` 已在 `regions.json` 登记）。
- `tests/code-health-ratchet.test.mjs`：退出码 0，7/7 通过。

`vendor_community_skills_test.py` 的 1 个 expected failure 是测试里显式声明的已知源码 bug（「块状 description 把它后面所有缩进行都收进来」），**不是回归**。

**关于 `#784` sparse-clone 是否修复早期旧失败**：是。K7.md 记录的「改前 5 仓库只有 2 个能预览、3 个被 50 MB / 2000 文件 / 60s 超时挡住」在 `b2ac1dbc`（已含 `#784`）上已改变——见第 2 节，5 个仓库**全部能进入真实 sparse clone 阶段**，旧的「被大小/文件数上限挡住」已不再复现。但复核同时发现**两个新的真实缺陷**（见第 2.3、2.4 节），它们与 `#784` 无关，是既有代码在真实仓库上的行为缺口。

---

## 2. A6a · 5 个真实社区技能仓库实测（Mac 隔离环境）

方法：`/private/tmp/mk21-k7-real` 下独立 `stateDir` + `tempRoot`，用临时脚本调用仓库自己的网关方法 `pinkie.skills.installPreview` → `installConfirm`（装第一个技能）→ 再 `installPreview` 拿新 token → `installCancel`，走真实 `git clone --depth 1 --filter=blob:none --sparse`（真实网络）。**未执行仓库内任何脚本。**

### 2.1 分栏结果

| # | 仓库 | 分栏 | 预览技能数 | 文件数 | 脚本数 | 耗时 | 安装 | 取消 | 临时目录残留 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `mvanhorn/last30days-skill` | ✅ 真实成功 | 1（`last30days`） | 207 | 177 | 66.7s | ✅ 装成，`state/skills/last30days/SKILL.md` 落盘 | ✅ | 安装后 `[]`、取消后 `[]` |
| 2 | `alchaincyf/nuwa-skill` | ❌ 真实失败（代码缺陷） | — | — | — | 174.2s | 未执行 | 未执行 | 预览失败后 `[]` |
| 3 | `tt-a1i/archify` | ✅ 真实成功 | 6 | 632 | 421 | 49.5s | ✅ 装成 `archify-review` | ✅ | `[]` / `[]` |
| 4 | `volcengine/OpenViking` | ⚠ 部分成功（见 2.4） | 96 | 126 | 12 | 12.6s | ❌ 报「本机已经装有技能「openviking-memory」，没有覆盖。」 | ✅ | 安装后**残留** `repo-YQPFqQ`（见 2.4） |
| 5 | `freestylefly/awesome-gpt-image-2` | ✅ 真实成功 | 1（`gpt-image-2-style-library`） | 6 | 1 | 16.9s | ✅ 装成 | ✅ | 见 2.4（残留来自上一行的同目录克隆） |

- **真实成功**：1、3、5 走完 preview → confirm → cancel，技能文件真实落到隔离 stateDir。
- **被限制拦住**：本轮**无**。旧的「仓库太大 / 文件太多 / 下载超时」三类失败在 `#784` 后均未复现（5/5 都能完成 sparse clone 并进入扫描）。
- **环境网络未测**：**无**（GitHub 可达，5 个都真实联网）。
- **真实失败（代码缺陷，非网络/上限）**：2（nuwa-skill，见 2.3）。

> 与 K7.md 的差异：K7.md「K7-1f 重跑」记录 nuwa 预览 15 个技能、装成 `huashu-nuwa`。本轮在同一基准上 nuwa **预览直接抛 ENOENT 失败**。差异原因见 2.3——nuwa 仓库根目录同时有 `SKILL.md`（根技能 `huashu-nuwa`）和 15 个子目录技能，触发了一个路径拼接缺陷；K7.md 当时能过，与本轮仓库快照/代码组合不同，本轮以 `b2ac1dbc` 实测为准，并已最小复现。

### 2.2 脚本提示（静态契约，界面高亮待浏览器窗口）

预览返回的 `files[]` 带 `isScript` 标记（扩展名 `.sh/.py/.js/.mjs/...` 或 shebang 首行判定）。本轮真实样本的脚本计数已确认：last30days 177、archify 421、OpenViking 12、gpt-image-2 1。界面把这行渲染为 `.pk-skill-install__file--script` + 「脚本」徽标（`ui/injections/laolao-skill-install.js:87-98`），**只展示不执行**。视觉高亮与不遮挡待单浏览器窗口截图核实（第 6 节）。

### 2.3 【缺陷 A】仓库根有 `SKILL.md` 且同时有子目录技能时，预览抛 ENOENT（路径翻倍）

- **现象**：`alchaincyf/nuwa-skill` 预览报 `ENOENT: ... /examples/andrej-karpathy-perspective/examples/andrej-karpathy-perspective/SKILL.md`。
- **最小复现**（`/private/tmp/mk21-k7-real/scripts/repro-root-skill.mjs`，不联网、不执行脚本）：临时仓库根放一个 `SKILL.md`、`sub/SKILL.md` 放另一个 →
  ```
  scanSkillsOnly skills: [
    { dir: '.',    skillMdPath: 'SKILL.md',       name: 'root-skill' },
    { dir: 'sub',  skillMdPath: 'sub/SKILL.md',   name: 'sub-skill' }   ← 应为 'SKILL.md'
  ]
  installPreview ok: false  ENOENT .../repo-.../sub/sub/SKILL.md
  ```
- **根因**：
  1. `scanSkillsOnly`（`services/mode-architecture/skill-repo-scan.mjs`）只扫「最外层技能目录」。当根目录 `.` 本身含 `SKILL.md` 时，`.` 覆盖全仓库，于是只扫 `.`；`scanRepo` 产出的每个技能 `skillMdPath` 是**相对仓库根**（如 `sub/SKILL.md`），而 `dir` 是 `sub`。
  2. `installPreview`（`services/mode-architecture/rich-runtime.mjs:648`）注释假定「`skillMdPath` 相对技能目录」，于是拼出 `${dir}/${skillMdPath}` = `sub/sub/SKILL.md` → ENOENT。
- **历史核对**：用 `git show` 取 `daa253dd`（K7-1f 首个提交）与 `41956e0e`（K7-1f 自查提交）的 `skill-repo-scan.mjs` 对同一真实 nuwa 仓库跑 `scanSkillsOnly`：两者都产出 15 条 `skillMdPath` 以 `dir/` 开头的条目（`brokenPathEntries=15`）；`daa253dd` 因还重复列出内层条目，技能数 31，`41956e0e` 去重后 16。**即 `41956e0e` 只修了「重复计数」，没有修「`skillMdPath` 为仓库相对路径」这个根因**，所以只要根目录有 `SKILL.md`，`installPreview` 仍会路径翻倍。
- **影响面**：任何「仓库根有 `SKILL.md` + 还有子目录技能」的真实仓库（nuwa 就是这种常见布局）预览必失败。
- **未修改**：按本单红线，不擅自改他人文件；此处精确记录复现步骤与位置，供决定。修复方向（供参考，不在本单实施）：`installPreview` 读文件时对 `dir === '.'` 的情况用 `skill.skillMdPath`（已相对仓库根），或统一让 `scanSkillsOnly` 把 `skillMdPath` 归一化为「相对技能目录」。

### 2.4 【缺陷 B】`installConfirm` 部分写入后遇错抛异常：留下半装技能 + 残留临时目录

- **现象 1（半装）**：`volcengine/OpenViking` 安装首个技能报「本机已经装有技能「openviking-memory」，没有覆盖。」，但隔离 stateDir 里**仍留下** `state/skills/openviking-memory/{SKILL.md, references/optional-tools.md}` 共 2 个文件——一个不完整、未登记的技能目录被留在磁盘上。
- **最小复现**（`/private/tmp/mk21-k7-real/scripts/probe-partial.mjs`）：同一批两个同名技能 `dup`，`installConfirm` 先复制第一个（写入 `SKILL.md` + `scripts/`），复制第二个时命中「已装有同名技能」抛错；`confirm ok: false`，但 `partial dir exists: true files: [ 'SKILL.md', 'scripts' ]`。即**报错的同时把第一个写了一半的目录留在了 `state/skills/`**。
- **现象 2（残留临时目录）**：`installConfirm` 抛错路径不调用 `clearSkillSession`，预览的临时 clone 目录不清；此后同一 `tempRoot` 下后续成功的 install/cancel 也清不掉它。本轮 OpenViking 报错后，`temps/` 持续残留 `repo-YQPFqQ`（`git remote` 确认是 OpenViking 克隆），直到手动清理。
- **与 `#792` 的关系**：`#792`（`feat/k7-1g-dup-skill-names`，head `af6efbae`，**未合入 main**）在 `installConfirm` 里新增「同批两个同名 → 先报错、一个文件都不写」的预检，并在预览里标 `duplicateOf`。这会**消除缺陷 B 的「同批同名」触发路径**（先检查后写入），但 **「本机已装有同名技能」这一条仍是在 `fs.cpSync` 循环中途抛出**，`#792` 的 diff 未把「已存在」检查提前到写入前、也未在抛错时清理已写目录/临时 session。因此 `#792` 合入后，OpenViking 这类「本机已装同名」的半装问题**大概率仍在**，建议 `#792` 作者顺带把「存在性预检 + 失败回滚」一并纳入。
- **未修改**：同缺陷 A，只记录，不改 `#792` 独占文件与 `rich-runtime.mjs`。

---

## 3. A6b · 3 个真实 MCP 样本实测（Mac 隔离环境）

方法：`git clone --depth 1 --filter=blob:none --sparse` 三个仓库（只取配置文件），`detectMcpServers()` 识别 → 用户确认 → `pinkie.connectors.save` → `pinkie.connectors.list` 可见 → `pinkie.connectors.remove` → 再 `list` 消失。`connectors.*` 跑真实 `rich-runtime.mjs`，仅把配置读写换成内存对象（不连真网关、不碰用户数据、不装任何东西）。

| 仓库 | 服务 | 来源文件 | 识别出的 config | 保存 | 列表可见 | 删除 | 删除后消失 |
|---|---|---|---|---|---|---|---|
| `getsentry/sentry-mcp` | `sentry` | `.mcp.json` | `{"command":"sentry","args":["mcp","sentry/mcp-server","--experimental"]}` | ✅ | ✅ `transport=stdio, command=sentry` | ✅ | ✅ |
| `getsentry/sentry-mcp` | `sentry-dev` | `.mcp.json` | `{"url":"http://localhost:5173/mcp/sentry/mcp-server?experimental=1"}` | ✅（见 3.1） | ✅ `transport=streamable-http` | ✅ | ✅ |
| `modelcontextprotocol/servers` | `mcp-docs` | `.mcp.json` | `{"url":"https://modelcontextprotocol.io/mcp"}` | ✅ | ✅ `transport=streamable-http` | ✅ | ✅ |
| `github/github-mcp-server` | `github` | `agent-plugin/mcp.json`（子目录） | `{"url":"https://api.githubcopilot.com/mcp/","transport":"streamable-http"}` | ✅ | ✅ `transport=streamable-http` | ✅ | ✅ |

- 3 个仓库、4 个服务条目：**4/4 全链路通过**（识别 → 确认 → 保存 → 列表可见 → 删除 → 再列表消失）。
- 识别阶段的 warnings：sentry 仓库 `plugins/sentry-mcp/mcp.json` 与 `plugins/sentry-mcp-experimental/mcp.json` 各有一个 `sentry`，与根 `.mcp.json` 重名，按规则保留先出现的、跳过其余并记 warning——**重名去重符合预期**。
- 子目录查找（`github/github-mcp-server` 的 `agent-plugin/mcp.json`）与显式 `transport: streamable-http` 均正确识别。

### 3.1 `sentry-dev` 带 query 参数边界（对照 `#783`）

K7.md 记录当时 `sentry-dev` 的 `?experimental=1` 被 `connectorConfig` 一律拒绝（规则早于本计划）。本轮在 `b2ac1dbc`（已含 `#783`「放行非敏感查询参数」）实测：

| 输入 | 结果 |
|---|---|
| `http://localhost:5173/mcp/sentry/mcp-server?experimental=1`（非敏感 query） | ✅ 保存成功 |
| `https://mcp.example.com/mcp?token=abc`（敏感 query） | ❌ 「请把密钥放在请求头，服务地址不要包含查询参数。」 |

- **结论**：`#783` 后 `sentry-dev` 的互操作缺口**已修复**——非敏感 query（`experimental`）放行，敏感参数名（`token/secret/auth/...`）仍拒绝。K7.md 里的「sentry-dev 被拒」是 `#783` 合入前的旧现状，本单以 `b2ac1dbc` 为准更新为「已放行」。
- 保存后 `list` 里 `sentry-dev` 的 `url` 显示为 `http://localhost:5173/mcp/sentry/mcp-server`（`URL.href` 归一化后的地址），query 在展示层不单列，属现有展示行为，非缺陷。

### 3.2 与 `#789` 的衔接现状（`main@b2ac1dbc` 尚未合入）

- 探测 `installPreview` 返回字段：`['token','files','skills','warnings']`，**没有 `mcp` 字段**——即 `main` 上「从 GitHub 安装技能」的预览**不会带出仓库里的 MCP 配置**，也没有「预览→保存 MCP」这一步。这正是 `#789`（`feat/k7-2f-install-mcp`，head `2f37b798`）要补的能力：预览带出 `mcp` / `mcpWarnings`，`installConfirm` 增加 `mcp` 参数并复用统一的 `saveConnector`。
- 因此 A6b 的「识别 → 用户确认 → 保存」在 `main` 上只能靠**独立的 `detectMcpServers()` + 连接器「其他服务」弹层**完成（本单即用此路径实测通过）；「技能预览里一并勾选安装 MCP」要等 `#789` 合入后另测。

### 3.3 与 `#792` 的衔接现状（`main@b2ac1dbc` 尚未合入）

- `main` 上同批两个同名技能：预览**不标** `duplicateOf`（两者都是 `duplicateOf: undefined`）；`installConfirm({skills:['dup']})` 命中「本机已经装有技能「dup」，没有覆盖。」并**留下半装目录**（见 2.4）。
- `#792`（head `af6efbae`）会：预览标 `duplicateOf`（指向第一个出现的 `dir`），`installConfirm` 接受 `{name,dir}` 精确选择，并对「同批两个同名」先报错、一个文件不写。合入后同名提示与选择语义会变，需在界面窗口复测同名提示文案。

---

## 4. A6c · Mac 端界面文案与权限提示（静态核查部分；交互待浏览器窗口）

**静态核查（本轮已做，纯读源码）**：
- `ui/injections/laolao-skill-install.js` 的用户可见文案：卡片标题「从 GitHub 安装」、标签「仓库地址」、按钮「预览 / 安装 / 取消」、状态「正在预览… / 已安装：… / 这个仓库里没有找到技能。」、脚本徽标「脚本」——均为中文，无「说明段落/副标题/灰色提示」（`skill-install-ui.test.mjs` 的白名单测试也覆盖）。
- 零 `OpenClaw` / `ClawHub`：`laolao-skill-install.js:208` 的 `localize()` 对原生页面文本统一做 `ClawHub → 技能库`、`OpenClaw → 网关` 替换；两个注入文件里出现的 `OpenClaw`/`ClawHub` 仅存在于**替换规则本身**和**注释**，不存在直接渲染给用户的裸字符串。`laolao-capabilities.js` 连接器文案全中文（连接器 / 其他服务 / 接入方式 / 远程服务 / 本地命令 / 启动命令 / 服务地址 / 访问令牌 / 移除 / 测试）。
- 连接器「本地命令」表单与「其他服务」弹层的中文标签已在 `mcp-custom-ui.test.mjs`（mini-dom）覆盖。
- 区域登记：`regions.json` 已登记 `laolao-capabilities.js`、`laolao-skill-install.css`、`laolao-skill-install.js`；`ui-region-ownership.test.mjs` 2/2 通过。

**待单浏览器窗口核实（本轮未做，不造假）**：
- 真实 WebKit 下「输入地址 → 预览列表（技能数 + 文件清单）」的实际渲染；
- 脚本行（`.pk-skill-install__file--script` 橙色底 + 「脚本」徽标）的视觉高亮、日夜两版、无遮挡；
- 同名技能在界面上的展示与提示（当前 `main` 无 `duplicateOf`，界面只按名字列出，选同名只会装到第一个）；
- 确认安装后技能在技能页可见、取消后无文件与临时目录残留的**端到端**（本轮已在网关层验证 cancel 清理临时目录，界面层待测）；
- 连接器页「接入 → 列表可见 → 移除 → 消失」的真实渲染与中文文案、零 `OpenClaw/ClawHub` 的实际页面断言。

---

## 5. 与 `#789` / `#792` / `#794` 的衔接 + K7-3 声明

- **`#789`（`feat/k7-2f-install-mcp`，head `2f37b798`，未合入）**：补「技能预览带出 MCP + 复用连接器保存」。本单已确认 `main` 无 `mcp` 字段（3.2），合入后需补测「预览里勾选 MCP → confirm 保存」。
- **`#792`（`feat/k7-1g-dup-skill-names`，head `af6efbae`，未合入）**：补「同名技能 `duplicateOf` + 同批重名预检」。本单已确认 `main` 同名行为（3.3）并指出其未覆盖「本机已装同名」的半装回滚（2.4）。
- **`#794`（`fix/walk-1201-round3`，未合入）**：改 `laolao-skill-install.js` 的 `localize()`（新增 `(default) → （默认）` 与重名 `<select>` 选项补后缀）与 `.css`（Metre 下隐藏页面副标题）。本单**未改**这两文件；Phase 2 界面核查基于 `main@b2ac1dbc`（实测「不限（默认）」已正确显示），`#794` 合入后需复测这些文案。
- **K7-3 Cordis 兼容层：不做。** 抽样 0/10 < 6/10 门槛（见 `briefs/cle-core-1120/DSH-COMPAT.md` 与 PLAN 第六节），保留给用户决定；本单不开发兼容层。

---

## 6. Mac / WebKit 界面交互（Phase 2 · 单浏览器窗口，已完成）

**性质说明**：本节界面交互跑的是**隔离 harness**（`page.setContent` 骨架 + 真实 `ui/injections/laolao-skill-install.js(+css)`、`laolao-capabilities.js`+`laolao-rich.css`，`window.__laolaoSidebar.gwRequest` 换成本地 mock），**不是真网关、不连 18789、不碰 `~/.openclaw`**。技能「真实仓库」的落盘/取消清理已在第 2 节用真实 sparse clone 验证；本节用同一形状的 mock 预览验证**界面层**渲染与交互。

**引擎与执行**：
- 主引擎 **WebKit 27.2**（`webkit.launch({headless:true})`），单实例、跑完立即 `browser.close()`。
- **WebKit 截图在本机产出 0 字节 PNG**（已最小验证：空白页 WebKit 截图 `size 0`，Chromium `size 5984`），属本机 WebKit 截图能力的环境限制，非页面问题。为留视觉证据，同一脚本用**单次 Chromium 159.0.8154.6** 再跑一遍截图；交互断言两引擎均 **17/17 通过**、`console` 错误 0。
- 脚本：`/private/tmp/mk21-phase2/ui-evidence.mjs`（临时，验收后已删除，不进仓库）；结果 `ui-evidence.json` 同上。

### 6.1 结果（17/17 checks，WebKit 与 Chromium 均通过）

| # | 检查 | 结果 | 证据 |
|---|---|---|---|
| 1 | 「从 GitHub 安装」卡片挂到原生技能页 | ✅ | `.pk-skill-install` 出现 |
| 2 | 输入地址 → 预览 → 列出全部文件 | ✅ | 4 个文件行；调用 `installPreview({url})` 且 url 已 trim |
| 3 | 预览列出技能 | ✅ | 2 个技能勾选项 |
| 4 | 脚本行高亮 + 「脚本」徽标 | ✅ | `scripts/setup.sh`、`scripts/build.py` 两行 `--script` 类，徽标「脚本」；日间底色 `rgba(255,226,205,.85)` |
| 5 | 普通行不高亮 | ✅ | `notes.txt` 背景透明 |
| 6 | 夜版脚本高亮 | ✅ | 底色 `rgba(120,62,20,.5)`，文字清晰 |
| 7 | **同名技能当前表现** | ✅ | `main` 预览不标 `duplicateOf`，界面列出两条同名 `demo-skill`（交叉引用 3.3：`#792` 合入后会标 `duplicateOf` 并禁止同批重名） |
| 8 | 确认安装 → `installConfirm` | ✅ | 取消一个同名后仅传 `skills:['demo-skill']`；状态「已安装：demo-skill」；清单清空 |
| 9 | 取消安装 → `installCancel` | ✅ | 传 `{token}`；清单清空（网关层真实取消清理见 2.1 第 1/3/5 行 `tempsAfterCancel=[]`） |
| 10 | 零 `OpenClaw` / `ClawHub`（技能页） | ✅ | 可见文本 + `title/aria-label/placeholder` 均无 |
| 11 | 连接器「其他服务 → 本地命令 → 接入」 | ✅ | 填 `npx` + 参数 + 名称 `demo-local` → `connectors.save` → 列表出现 |
| 12 | 连接器列表可见 | ✅ | `demo-local` 行（测试 / 移除 / 开关） |
| 13 | 连接器删除 → 列表消失 | ✅ | 点「移除」→ 内联确认 → `connectors.remove` → 列表为空 |
| 14 | 零 `OpenClaw` / `ClawHub`（连接器页） | ✅ | 同上 |
| 15 | 页面 console 无错误 | ✅ | 0 条 |
| 16–17 | 脚本风险提示不执行 | ✅ | 仅渲染文件路径与徽标，未加载/执行任何 `.sh`/`.py` |

截图（Chromium，验收时存于 `/private/tmp/mk21-phase2/shots-chromium/`，已随临时目录清理）：`skills-preview-day.png`、`skills-preview-night.png`、`connectors-sheet-day.png`、`connectors-list-day.png`。目视：脚本行橙色底 + 「脚本」徽标、无遮挡、中文文案、同名两条；连接器 `demo-local` 行与「测试/移除/开关」齐全。

### 6.2 一并补跑阶段一误跑过的 3 个浏览器测试（正式留证）

| 测试文件 | 引擎 | 退出码 | tests | pass | fail |
|---|---|---|---|---|---|
| `tests/walk-round2-skills.test.mjs` | Chromium（`channel:'chrome'`） | 0 | 1 | 1 | 0 |
| `tests/metre-skills-entry.test.mjs` | Chromium（`launchRealBrowser` 默认） | 0 | 1 | 1 | 0 |
| `tests/metre-skills-real.test.mjs` | Chromium（`launchRealBrowser` 默认） | 0 | 1 | 1 | 0 |

三者均单文件 `--test-concurrency=1` 串行、跑完即关；本机 8 GB 下逐个执行，`ps` 核对无残留 headless 进程。

### 6.3 C4 正式环境前后零变化（只读证明）

- `~/.openclaw`、`/Applications/超級碧琪.app`、`~/Library/LaunchAgents` 全程**只做过 `stat`/`ls` 只读**；本单所有运行都在 `/private/tmp/mk21-phase2` 的 `setContent` 页面 + mock 网关里，无写入正式路径。
- 18789 正式网关由用户自己的进程（PID 11290）监听，本单未连接、未重启、未 `pkill`。`~/.openclaw` 的 mtime 变化来自该正在运行的正式 App 自身写入，与本单无关。
- 本单未启动任何长期浏览器；每次 `webkit.launch`/`chromium.launch` 后立即 `browser.close()`，`ps` 核对无 `headless_shell`/Playwright WebKit 残留。

---

## 7. 收尾汇总

### 已完成（SHA / 实测）
- 基准 `b2ac1dbc0b2ead269d1abd9bf579ab98fceae9e2`，Mac（macOS 26.4.1 / arm64 / Node v24.20.0 / Python 3.14.7）。
- 11 个纯 Node K7 测试文件 + 1 个 Python 测试文件：**全部退出码 0、0 失败**（见第 1 节）；附加 `ui-region-ownership` 2/2、`code-health-ratchet` 7/7 通过。
- A6a：5 个真实技能仓库联网实测——3 个真实成功（last30days / archify / gpt-image-2）、1 个真实失败（nuwa，缺陷 A，已最小复现）、1 个部分成功（OpenViking，缺陷 B，已最小复现）；旧的大小/文件数/超时限制在 `#784` 后均未复现。
- A6b：3 个真实 MCP 仓库、4 个服务条目全链路通过；`sentry-dev` 非敏感 query 在 `#783` 后已放行、敏感 query 仍拒绝；确认 `main` 的 `installPreview` 无 `mcp` 字段（待 `#789`）。
- 静态文案核查：两注入文件用户可见文案全中文，`OpenClaw/ClawHub` 仅存在于替换规则/注释。
- **Phase 2 界面（第 6 节）**：WebKit 27.2 与 Chromium 159 单实例各跑 17/17 通过——预览列表、脚本高亮（日/夜）、同名两条、确认/取消、连接器接入→列表→删除、零 `OpenClaw/ClawHub`、console 0 错误；3 个浏览器测试正式补跑均 1/1 通过。

### 可继续
- `#789` 合入后补测「预览勾选 MCP → confirm 保存」。
- `#792` 合入后复测同名提示文案与选择语义。

### 需 Windows
- 本轮为 Mac 证据；Windows 侧既有 K7.md 记录仍有效，如需跨平台对齐可另跑（不在本单）。

### 待用户 / 待 K5
- 缺陷 A（根 `SKILL.md` + 子目录技能 → 路径翻倍）与缺陷 B（installConfirm 半装 + 临时目录残留）需决定是否另立修复单；建议与 `#792` 作者协同（B 的「同批同名」触发可被 `#792` 预检消除，但「本机已装同名」回滚仍需补）。
- K7-3 兼容层：0/10 < 6/10，不做，待用户决定。

**2026-12-14 后注（只核 Git 历史）**：上文“需决定是否另立修复单”是 [#808](https://github.com/Cle0726/super-pinkie/pull/808) 当时的待办。§2.3 的根与子目录路径翻倍、§2.4 的本机同名冲突半装和临时目录残留已有对应修复，不按旧记录重复派工。

- [#829](https://github.com/Cle0726/super-pinkie/pull/829)（修复提交 [`f8dc7597`](https://github.com/Cle0726/super-pinkie/commit/f8dc7597b88271cbfdc0d6d6e3e6ee8ebb7f8f10)）于 12 月 3 日 16:33 UTC 合入 [`852d719b`](https://github.com/Cle0726/super-pinkie/commit/852d719b8e5fe485f7cb428b49ad0c3e1a7c9fbd)，记录的是离线回归。
- [#831](https://github.com/Cle0726/super-pinkie/pull/831)（复跑记录 [`9d95f699`](https://github.com/Cle0726/super-pinkie/commit/9d95f699258ee4016e194384884937a01ca9fb67)）于同日 16:50 UTC 合入 [`d0006070`](https://github.com/Cle0726/super-pinkie/commit/d000607039e003497dd4c3f841274d056859ebf8)，只改 `briefs/cle-core-1120/progress/K7.md`。两个分支提交的唯一父提交都是 [`9483bf6d`](https://github.com/Cle0726/super-pinkie/commit/9483bf6da29dee24dc6112583ba896475713f358)，这也是 #831 声明的实测基准。该记录中的 `nuwa-skill` 预览失败来自修复前的基准，不是 #829 合入后的回归证据。

本次未跑真实仓库或真机。修后效果仍需在包含 #829 的版本上另行核实；旧 CI 不代替复测或当前门禁。K7-3 仍未完成，待用户决定。

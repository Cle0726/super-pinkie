# K7 · Windows Edge 技能安装与连接器界面实测（#805 A6c · Win，kx3）

> 本文件只补 **Windows 真机浏览器证据**。本任务**未改任何产品源码**、**未改 `tests/visual/baseline/`**、**未改 `K7-mac-evidence.md`**。界面交互跑在仓库自己的真实页 harness（真实安装的 Control UI + 真实 `ui/injections/`）上，网关方法用与 `rich-runtime.mjs` 同形状的夹具作答（同 Mac MK21 §6 的做法），不连 18789、不碰 `~/.openclaw`。
>
> 对应 Mac 侧记录：`K7-mac-evidence.md` §4（静态核查）与 §6（WebKit/Chromium 17 项界面断言）。本文件把 §4「待单浏览器窗口核实」的 5 项与 §6 的 17 项在 **Windows Edge** 上重做一遍。

- 基准提交：`origin/main@9483bf6da29dee24dc6112583ba896475713f358`（`win/a6c-k7-win-ui` 切出点）
- 执行分支：`win/a6c-k7-win-ui`
- 执行时间：2026-12-03（-08:00）

## 1. 环境

| 项 | 值 |
|---|---|
| Windows | 11（10.0.26200），win32 |
| Node | v24.16.0 |
| Playwright | 1.64.1（仓库外 `NODE_PATH`） |
| 浏览器 | **Edge `155.0.4283.45`**（`channel:'msedge'`，headless，单实例） |
| 被测 UI | 真实 `openclaw@2026.7.1-2` 的 `dist/control-ui` + `tools/ui-parity/bundle.py install` + `tools/assets/stamp.mjs`（`shared UI check OK: 292 entries, 1786 resources`） |
| 注入 | 真实 `ui/injections/laolao-skill-install.js(+css)`、`laolao-capabilities.js`、`laolao-rich.css` |
| 临时目录 | `F:\tmp\win-a6c`（测完已删） |

## 2. 既有 K7 单元 / 浏览器测试（Windows 实跑，串行）

| 测试文件 | 退出码 | 结果 |
|---|---|---|
| `tests/skill-install-ui.test.mjs` | 0 | 10/10 通过 |
| `tests/mcp-custom-ui.test.mjs` | 0 | 7/7 通过 |
| `tests/connectors-windows-launch.test.mjs` | 0 | 2/2 通过（Windows `npx` → `node <npx-cli.js>` 不走 shell，参数原样） |
| `tests/skill-dup-names.test.mjs` | 0 | 5/5 通过（`duplicateOf` + 同批重名拒绝） |
| `tests/walk-round2-skills.test.mjs`（Edge） | 0 | 1/1 通过 |
| `tests/metre-skills-entry.test.mjs`（Edge） | 0 | 1/1 通过 |
| `tests/metre-skills-real.test.mjs`（Edge） | 0 | 1/1 通过 |

后三个即 Mac `K7-mac-evidence.md` §6.2 列出的 3 个浏览器测试；Mac 用 Chromium，本单在 Windows 用 **Edge** 重跑，全部通过。

## 3. 真实页实测（Edge，日/夜 × 1440/820）

脚本：`F:\tmp\win-a6c\w9-evidence.mjs`（临时，验收后已删；形状与 `tools/pr-shots/780-skill-install.mjs`、`778-mcp-custom.mjs` 一致）。36 格 = 9 种场景 × 日/夜 × 1440/820，全部**无 `pageError`、无 console 错误、无品牌泄露、无横向溢出**。

命令：
```
PINKIE_VISUAL_ENGINE=msedge node w9-evidence.mjs --out <dir>
```

### 3.1 技能页「从 GitHub 安装」

| 检查 | 实测（日/夜 × 1440/820 四格一致） | 结论 |
|---|---|---|
| 卡片挂到原生技能页 | `openclaw-skills-page .pk-skill-install` 出现 | ✅ |
| 空态 | 文件 0 / 技能 0，无多余提示 | ✅ |
| 预览列全部文件 | **6 个文件行** | ✅ |
| 脚本行高亮 + 「脚本」徽标 | **3 行** `--script` 类，徽标文字全部为「脚本」 | ✅ |
| 脚本行底色 | 日 `rgba(255, 226, 205, 0.85)`；夜 `rgba(120, 62, 20, 0.5)` | ✅ |
| 普通行不高亮 | 背景 `rgba(0, 0, 0, 0)`（透明） | ✅ |
| 同名技能两条展示（对照 #792 `duplicateOf`） | 勾选列表 `['demo-skill', 'demo-skill', 'unique-skill']` 共 3 条，两条同名并排 | ✅ |
| 同批选两个同名 → 中文报错 | 状态行 `同一次安装里有两个同名技能：demo-skill`（`data-state="error"`），清单不清空、脚本高亮保留 | ✅ |
| 确认安装 → 列表可见 | 状态 `已安装：unique-skill`（`data-state="ok"`），文件/勾选清单清空 | ✅ |
| 取消 → 无残留 | 文件 0，夹具记录 `cancelled: ['tok-w9']`，`tempDirs` 归 0 | ✅ |

截图目视（`w9-skills-preview-day-1440.png`、`w9-skills-dupes-night-1440.png`）：「从 GitHub 安装」卡片、三行橙色底 + 「脚本」徽标、两条同名 `demo-skill` 均正确；无 `OpenClaw`/`ClawHub`。

### 3.2 连接器「其他服务」

| 检查 | 实测 | 结论 |
|---|---|---|
| 弹层标签 | `['名称', '启动命令', '参数', '环境变量', '接入方式']`，含「远程服务 / 本地命令」切换 | ✅ |
| 弹层尺寸 | 1440：1020×517；820：680×517；夜版 1011/671×517 | ✅ |
| 横向溢出 | `scrollWidth > innerWidth` = **false**（四格全部） | ✅ |
| 本地命令接入 → 列表可见 | 填 `npx` + `-y @example/server` + `API_TOKEN=xxx` → `servers: ['w9-local']`，行内「测试 / 移除 / 开关」齐全 | ✅ |
| 远程服务接入 → 列表可见 | 填 `https://example.test/mcp` + 令牌 → `servers: ['w9-remote']` | ✅ |
| 移除 → 列表消失 | 点「移除」→ 行内二次确认「移除」→ `servers: []`，DOM 里 `[data-name="w9-local"]` 消失 | ✅ |
| 中文文案 | 标签、按钮、状态全中文（`连接器` / `其他服务` / `接入` / `已接入` / `移除` / `测试` / `还没测试`） | ✅ |

截图目视（`w9-connectors-sheet-local-day-1440.png`、`w9-connectors-local-night-820.png`）：五个中文标签与「远程服务 / 本地命令」切换齐全，弹层完整无裁切，底部「接入 / 取消」可见。

### 3.3 零 `OpenClaw` / `ClawHub` 泄露

对每格做全页扫描：所有可见文本节点（排除 `SCRIPT`/`STYLE`/`NOSCRIPT`/`TEMPLATE`，避免把内联脚本源码当页面文字）+ 全部 `title`/`aria-label`/`placeholder` 属性。

- 36 格全部 `brandHits: []`（命中数 **0**）。
- 说明：初次扫描曾在每格命中 1 条，追查是 `index.html` 里挂载兜底的内联 `<script>` 源码（`var tagName = "openclaw-app"` 等），不是渲染给用户的文字；排除脚本节点后归零。这与 Mac §4 的结论一致。

### 3.4 console / pageErrors

- 36 格全部 `pageErrors: []`，脚本内也记录了 console error 监听，无输出。

## 4. C4 正式环境零变化（只读）

| 对象 | 开工 / 收工 | 变化 |
|---|---|---|
| `~/.openclaw/openclaw.json` | mtime `2026-12-01 16:43:35.818437100 -0800`（两次相同） | 无 |
| `%LOCALAPPDATA%\Programs\SuperPinkie` | mtime `2026-12-01 16:38:36.950679600 -0800`（两次相同） | 无 |
| 18789 监听 | 0 条（两次相同） | 无 |
| 本单浏览器 | 每次 `browser.close()` 后无 Playwright 残留进程；机器上现存 `msedge.exe` 进程创建于 06:22:35（用户自己的），早于本单全部运行 | 无 |

`F:\tmp\win-a6c` 已整体删除；`F:\tmp\playwright-artifacts-*` 是 Playwright 的公共临时目录，不是本单产物，未动。

## 5. 与 Mac 侧对照

| Mac（MK21 §6） | Windows（本单） |
|---|---|
| WebKit 27.2 主 + Chromium 159 补截图 | **Edge 155.0.4283.45**（用户本机唯一可用的真浏览器通道） |
| 17 项界面断言，两引擎均通过 | 9 场景 × 日/夜 × 2 宽 = **36 格**，全部通过 |
| 同名技能「当前 main 不标 `duplicateOf`」（MK21 时点） | **`#792` 已合入**：预览两条同名并排，同批全选报中文错「同一次安装里有两个同名技能：demo-skill」 |
| 脚本行高亮日 `rgba(255,226,205,.85)` / 夜 `rgba(120,62,20,.5)` | **完全相同**（同一份 CSS，跨引擎一致） |
| 连接器「本地命令」表单 | 相同五标签 + 远程/本地切换；另补「远程服务」路径与「移除」全链路 |

## 6. 收尾

- **已完成**：Windows Edge 上 7 个既有测试全绿；真实页 36 格覆盖技能页（空态/预览/同名冲突/安装/取消）与连接器页（弹层/本地命令接入/远程服务接入/移除），全部无 pageError、无品牌泄露、无溢出；脚本行高亮日夜两版数值与 Mac 完全一致。
- **没做**：不改产品源码、不改基线、不改 Mac 证据文档；不连真网关、不跑真实 clone（真实 sparse clone 的落盘/取消清理已在 `K7.md` 与 `K7-mac-evidence.md` §2 用真仓库验证）。
- **证据留档**：`F:\Projects\super-pinkie\build\quick-run\a6c\`（`report.json`、`shots.jsonl`、`summary.txt`、9 类场景各 4 张 PNG 共 36 张）。

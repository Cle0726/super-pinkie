# K4 · `#822` 后分发许可与归属核对报告

> 核对日期：2026-12-04（PST） · 执行：[mac-k4-lic] @ Mac  
> 对应派单：`[win-coord] #805#7404715867`（Task 3：K4 分发许可核对）  
> 核对基线：
> - `super-pinkie`：`origin/main@6fff58fe`（分支 `mac/k4-license-audit`，含 `#822` `c0d8d59d`、`#837` `eed11160`、`#841` `6fff58fe`）
> - `cle-core`：`origin/main@4f2b0a20`（分支 `mac/k4-upstream-license-sync`，本轮更新 `UPSTREAM.md` 提交 `a92cb6c7bd7fc3b9f08047a96921c135284e5dca`）
> - 实测 macOS 成品包：`/Users/Admin/pinkie-mac/k5-2-trial/dist/超級碧琪.app` 与 `super-pinkie-macos-2.5.54.zip`（只读核验；构建自含 `#822` 的提交 `9115cf91` + `cle-core-v2027.1.1.tgz`）
> - 实测内核包缓存：`/Users/Admin/pinkie-mac/k5-2-trial/cache/cle-core-v2027.1.1.tgz`（只读核验）
>
> **红线遵守**：未恢复任何已移除 UI（`09-about` / `第三方许可` 弹窗）；未改动 `cle-core/LICENSE`；未触碰 `/Applications/超級碧琪.app`、`~/.openclaw` 或 `18789` 端口；未执行重构建/全量 vitest。

---

## 0. 结论先行

1. **`cle-core` 仓库许可原文完整未改、`UPSTREAM.md` 遗留已清**：
   - `cle-core` 根目录 `LICENSE`（1170 B，sha256 `73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d`）与 `THIRD_PARTY_NOTICES.md`（1575 B，sha256 `c84200f7a9bb8b3abc8563520433316716a9eb83915cfe7c3063d5e6fce5e7ca`）经 `git diff upstream/v2026.7.1-2 HEAD` 验证**逐字节与上游 `v2026.7.1-2` 一致**；`NOTICE`（245 B）准确。
   - `UPSTREAM.md` 的 4 处陈旧遗留（11-24 已停每月巡检上游、旧 `cle-core-v2026.7.1-2-c.<序号>` 版本号未同步 `v2027.1.1`、历史表停在 `c.1`、K7-3 `dsh` 仍写「待评估」）已在 `Cle0726/cle-core` 分支 `mac/k4-upstream-license-sync` 提交 **`a92cb6c7`** 收口并通过 `oxfmt --check`。
2. **`#822` 移除界面「第三方许可」UI 后，OpenClaw MIT 合规在分发包层完整满足**：
   - 共享内核包 `cle-core-v2027.1.1.tgz`（sha256 `d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b`）原样携带 `package/LICENSE`、`package/THIRD_PARTY_NOTICES.md` 与 `package/package.json`（`version: "2027.1.1"`, `license: "MIT"`）。
   - **macOS 实际 `.app` 与 `.zip`（实测）**：完整包含 `runtime/openclaw/LICENSE`、`runtime/openclaw/THIRD_PARTY_NOTICES.md`、`runtime/licenses/OpenClaw-LICENSE`、`runtime/THIRD_PARTY_NOTICES.md`（以及 Node.js / npm / Python / Cua Driver / 技能 / 前端 vendor 许可），SHA-256 与上游原文件逐字节一致。
   - **Windows 便携包流水线（源码 + 共享 tarball 审计）**：`build-win.ps1` + `.github/workflows/release.yml` 完整打包 `_internal\runtime\node_modules\openclaw\{LICENSE,THIRD_PARTY_NOTICES.md,package.json}` 与 `_internal\runtime\THIRD_PARTY_NOTICES.md`（含 mihomo v1.19.33 GPL-3.0 声明），`#837` / `#841` 未删除或破坏任何许可打包步骤。
3. **绝对禁止恢复 `09-about` / 界面「第三方许可」UI**：
   - PR `#822`（`c0d8d59d`）是按用户明确指令移除界面第三方文字与弹窗。MIT 许可证要求在分发副本中保留原版权声明与许可全文，**不要求在图形界面弹窗展示**；分发包层已完全满足合规要求，后续任何人不得依据旧版 K4 文档恢复 `09-about` UI。

---

## 1. `cle-core` 仓库许可文件与 `UPSTREAM.md` 核查

核查路径：`/Users/Admin/pinkie-mac/wt-cc-k4-lic`（切自 `origin/main@4f2b0a20`）。

| 文件 | 大小 | SHA-256 | 核查结果 |
|---|---|---|---|
| `LICENSE` | 1170 B | `73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d` | `git diff upstream/v2026.7.1-2 HEAD -- LICENSE` 为空；原样保留 `Copyright (c) 2026 OpenClaw Foundation`、MIT 全文（第 1–21 行）及 `THIRD_PARTY_NOTICES.md` 索引（第 23–24 行）。**未改动** |
| `THIRD_PARTY_NOTICES.md` | 1575 B | `c84200f7a9bb8b3abc8563520433316716a9eb83915cfe7c3063d5e6fce5e7ca` | `git diff upstream/v2026.7.1-2 HEAD -- THIRD_PARTY_NOTICES.md` 为空；原样保留 Pi / pi-mono MIT 全文（`Copyright (c) 2025 Mario Zechner`）。已列入 `package.json` `"files"` 且受 `test/package-manager-config.test.ts:72` 断言锁定。**未改动** |
| `NOTICE` | 245 B | `5e803b2d8886c8b72b61f668c644b9e4278e7b625ec754ed3c5f6b68659ee99a` | 原文准确写明「C.le. 内核基于 OpenClaw（MIT 许可证，Copyright (c) 2026 OpenClaw Foundation）」并指向根目录 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`。**未改动**（注：`NOTICE` 未列入 `package.json` `"files"`，故仅位于源码仓根；MIT 许可证不要求单独 `NOTICE` 文件，非阻塞） |
| `package.json` | 116062 B | — | `name: "openclaw"`（技术名未改，C5★），`version: "2027.1.1"`，`license: "MIT"`，`"files"` 包含 `"LICENSE"` 与 `"THIRD_PARTY_NOTICES.md"` |
| K8 / 品牌杂项核对 | — | — | `git grep -l "CLE Kk"` = 0 文件；`src/gateway/thread-events.ts:7` 明确为净室实现（`It does not port or quote any t3code source`），未拷贝第三方 t3code / OpenMausBot 源码 |

### `UPSTREAM.md` 遗留清理（提交 `a92cb6c7bd7fc3b9f08047a96921c135284e5dca`）

此前 `briefs/cle-core-1120/progress/K4.md`（第 131 行）与 `PROGRESS.md`（第 14 行）均记为「待协调者分配」的 `cle-core` 仓库 `UPSTREAM.md` 存在 4 处陈旧点，已在本轮一次收口：

1. **同步策略过时**：原 §二 仍写「每月查看一次上游 Releases 与安全公告」「安全修复必须挑」，与 2026-11-24 用户决定及 `PLAN.md §7.2` 冲突 → 已更新为「2026-11-24 起独立自维护、不再巡检上游或持续维护挑选表，仅按需针对影响已用模块的公开安全漏洞自修」。
2. **版本线过时**：原第 25 行仍写 `cle-core-v2026.7.1-2-c.<序号>` → 已同步 `v2027.1.1` 毕业版本线（`scripts/lib/cle-build-identity.mjs`）及 `name: "openclaw"` 不变原则。
3. **演进表断档**：原 §三 仅有一条 2026-11-21 `c.1` 记录（提及 `v2.5.51`）→ 已补齐并封存为分叉历史表（`v2026.7.1-2` / `c.1` → `c.3` 等价基线 → `11-24` 自维护切换 → `c.4`/`c.5` K3+K4 收口 → `c.6` → `cle-core-v2027.1.1`）。
4. **K7-3 状态过时 & 缺少分发归属说明**：原 §四 仍写 `dsh`「待 K7-3 评估后锁定」→ 已同步 `DSH-COMPAT.md`（`dsh-v0.2.2-rc.5` 提交 `9c2670d3`，0/10 < 6/10 不建兼容层结论），并新增 §四 说明 `LICENSE` / `THIRD_PARTY_NOTICES.md` 随 `cle-core-v2027.1.1.tgz` 与碧琪双端分发包履行 MIT 合规义务。

格式化复核：`/Users/Admin/pinkie-mac/cle-core-macK3/node_modules/.bin/oxfmt --check UPSTREAM.md` → `All matched files use the correct format.`。

---

## 2. 实际分发包与打包流水线 MIT 许可核验

### 2.1 共享内核 tarball 实测（`cle-core-v2027.1.1.tgz`）

只读核验 `/Users/Admin/pinkie-mac/k5-2-trial/cache/cle-core-v2027.1.1.tgz`（同时对照缓存中的 `c.5` / `c.6`）：

- 归档 SHA-256：`d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b`（与 `core-manifest.json` 逐字一致）。
- 包内顶层许可与元数据文件：
  - `package/LICENSE` — sha256 `73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d`（与上游 OpenClaw `v2026.7.1-2` 逐字节一致）✅
  - `package/THIRD_PARTY_NOTICES.md` — sha256 `c84200f7a9bb8b3abc8563520433316716a9eb83915cfe7c3063d5e6fce5e7ca`（与上游 Pi/pi-mono 声明逐字节一致）✅
  - `package/package.json` — `name: "openclaw"`, `version: "2027.1.1"`, `license: "MIT"`, `homepage: "https://github.com/openclaw/openclaw#readme"`, `repository.url: "git+https://github.com/openclaw/openclaw.git"` ✅
  - `package/pinkie-patches.json`（29975 B）✅
- 对照 `cle-core-v2026.7.1-2-c.5.tgz` 与 `c.6.tgz`：`package/LICENSE` 与 `package/THIRD_PARTY_NOTICES.md` SHA-256 完全相同，升版至 `v2027.1.1` 未丢失任何许可文件。

### 2.2 macOS 实际 `.app` 与 `.zip` 实测（`#822` 后）

只读核验对象：`/Users/Admin/pinkie-mac/k5-2-trial/dist/超級碧琪.app` 及同目录归档 `super-pinkie-macos-2.5.54.zip`（723,548,110 B）。

- **构建身份确认**：
  - `Contents/Resources/SuperPinkie/build-info.json`：`version: "2.5.54"`, `commit: "9115cf91f0a479d8a47e4df8262b013df58c8463"`, `core: "cle"`, `coreVersion: "2027.1.1"`, `coreSha256: "d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b"`。
  - `git merge-base --is-ancestor c0d8d59d 9115cf91` 退出 0：**确认该 `.app` 包含 PR `#822`（移除 `09-about` 第三方许可 UI）**。
  - `Contents/Resources/SuperPinkie/runtime/runtime-manifest.json`：`architecture: "arm64"`, `node: "24.20.0"`, `npm: "11.19.0"`, `openclaw: "2027.1.1"`, `cuaDriver: "0.22.0"`, `python: "3.13.12"`。

- **`.app` 与 `.zip` 内许可/归属文件实测清单**：

| 包内路径（相对 `超級碧琪.app/Contents/Resources/SuperPinkie/`） | 大小 | SHA-256 / 关键内容 | `.zip` 内存在 | 来源（`desktop/macos/build.sh`） |
|---|---|---|---|---|
| `runtime/openclaw/LICENSE` | 1170 B | `73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d`（OpenClaw MIT 原文） | ✅ | `:305` `ditto "$OPENCLAW_ROOT" "$RUNTIME_ROOT/openclaw"` |
| `runtime/openclaw/THIRD_PARTY_NOTICES.md` | 1575 B | `c84200f7a9bb8b3abc8563520433316716a9eb83915cfe7c3063d5e6fce5e7ca`（Pi / pi-mono MIT 原文） | ✅ | `:305` 同上 |
| `runtime/openclaw/package.json` | 115708 B | `name="openclaw"`, `version="2027.1.1"`, `license="MIT"` | ✅ | `:305` 同上 |
| `runtime/licenses/OpenClaw-LICENSE` | 1170 B | `73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d`（逐字节同上） | ✅ | `:319` `cp "$OPENCLAW_ROOT/LICENSE" "$RUNTIME_ROOT/licenses/OpenClaw-LICENSE"` |
| `runtime/licenses/Node.js-LICENSE` | 157609 B | Node.js 许可原文 | ✅ | `:320` |
| `runtime/licenses/npm-LICENSE` | 9742 B | npm Artistic License 2.0 原文 | ✅ | `:321` |
| `runtime/licenses/Python-LICENSE.txt` | 13809 B | Python PSF 许可原文 | ✅ | `:322` |
| `runtime/THIRD_PARTY_NOTICES.md` | 1079 B | `4c59bcf11f4c4c7f1af1e878536efa4ea53bcf46649491075c3d656046b7e821`（与 `desktop/macos/THIRD_PARTY_NOTICES.md` 一致；明示 OpenClaw MIT → `licenses/OpenClaw-LICENSE` 及 Node.js / npm / Cua Driver MIT / Python） | ✅ | `:323` |
| `bundled-skills/THIRD_PARTY_SKILLS.md` 及各技能 `LICENSE` / `NOTICE` | 19257 B 等 | 社区技能第三方许可汇总与逐目录原文 | ✅ | `:295,297` |
| `ui/assets/laolao-provider-icons-LICENSE.txt` 与 `ui/injections/laolao-vendor-{chart,epub,fflate,mermaid,pdf}.LICENSE.*` | 1069–10174 B | 前端内置库与图标许可原文 | ✅ | `:249-250` `ditto "$REPO_ROOT/ui"` |

- **`.app` 内 UI 现状复核**：
  - `runtime/openclaw/dist/control-ui/laolao-metre-engine.js`：`OpenClaw` 0 处、`第三方许可` 0 处 ✅
  - `runtime/openclaw/dist/control-ui/laolao-settings-user.js`：`第三方许可` 0 处；`OpenClaw` 仅第 2 行文件头注释 `/* … 原生设置仍由 OpenClaw/Lit 管理。 */`（不渲染）✅
- **`#837` / `#841` 对 macOS 打包链路的影响**：
  - `#837` 未修改 `desktop/macos/build.sh`；`#841` 仅移除旧 OpenClaw 退路与已迁入内核的补丁校验并收紧 `core.core !== 'cle'`，**第 297、305、319–323 行全部许可复制步骤未改动**；`installer/macos/apply-theme.sh` 对 `LICENSE` / `THIRD_PARTY_NOTICES.md` 零触碰。

### 2.3 Windows 便携包与打包流水线核验（`#822` / `#837` / `#841` 后）

> 注：本机为 macOS，无本机 Windows 成品 ZIP，以下为 `build-win.ps1`、`tools/core/{manifest,locked-install}.mjs`、`installer/windows/apply-theme.ps1`、`tools/windows-package/{clean_ui,check_runtime}.py`、`.github/workflows/release.yml` 及 `desktop/windows/THIRD_PARTY_NOTICES.md` 的全链路源码审计，并结合 §2.1 实测共享内核包 `cle-core-v2027.1.1.tgz` 交叉确认。

1. **内核解压与保留**：`build-win.ps1:114` 调用 `tools/core/manifest.mjs install` → `tools/core/locked-install.mjs`（`npm ci --omit=dev`），将 SHA-256 校验通过的 `cle-core-v2027.1.1.tgz` 完整解压至 `build\windows-runtime\node_modules\openclaw`。因此 `openclaw\LICENSE`（1170 B，sha256 `73571b25...`）、`openclaw\THIRD_PARTY_NOTICES.md`（1575 B，sha256 `c84200f7...`）与 `openclaw\package.json`（`version: "2027.1.1"`, `license: "MIT"`）均完整落盘。
2. **后处理无剥离**：`installer\windows\apply-theme.ps1`（`:123`）、`app.super_pinkie.apply_patch`（`:124`）、`tools/windows-package/clean_ui.py`（`:181`，只删 `CLeAppIcon.icns`）、`tools/ui-parity/bundle.py install`（`:185`）均不删改 `openclaw\LICENSE` 或 `THIRD_PARTY_NOTICES.md`。
3. **PyInstaller 打包与 ZIP 归档**：
   - `build-win.ps1:242`：`"--add-data", "$runtimeModules;runtime\node_modules"` 将整个 `node_modules` 打入 `dist\超級碧琪\_internal\runtime\node_modules`（`--onedir` 与 `-LegacyOneFile` 均使用 `$pyInstallerCommonArgs`），随 `.github/workflows/release.yml:173`（`Compress-Archive -Path 'dist\超級碧琪'`）完整进入 `super-pinkie-windows-<version>-portable.zip`：
     - `超級碧琪\_internal\runtime\node_modules\openclaw\LICENSE`（OpenClaw MIT 原文）✅
     - `超級碧琪\_internal\runtime\node_modules\openclaw\THIRD_PARTY_NOTICES.md`（Pi / pi-mono MIT 原文）✅
     - `超級碧琪\_internal\runtime\node_modules\openclaw\package.json` ✅
   - `build-win.ps1:260`：`"--add-data", "desktop\windows\THIRD_PARTY_NOTICES.md;runtime"` 打入 `超級碧琪\_internal\runtime\THIRD_PARTY_NOTICES.md`（明示内置 Node.js / OpenClaw / Python / pywebview / aiohttp / edge-tts 沿用各自原许可证，以及 mihomo v1.19.33 GPL-3.0 声明与源码链接 `https://github.com/MetaCubeX/mihomo/tree/v1.19.33`、PyYAML MIT）✅
   - `build-win.ps1:171,250,252`：保留 `bundled-skills\THIRD_PARTY_SKILLS.md`、各社区技能 `LICENSE` 以及 `ui\` 内前端 vendor 许可文件 ✅
4. **`#837` / `#841` 影响核对**：`#837` 未改 `build-win.ps1`；`#841` 仅移除 `desktop\windows\mac-runtime` 旧快照叠层，**第 114、171、242、250、252、260 行许可打包链路原封未动**。

### 2.4 非阻塞观察（仅记录，不改动打包脚本）

- **双端目录结构差异（非合规缺口）**：macOS 除 `runtime/openclaw/LICENSE` 外，还在 `runtime/licenses/` 建了便捷镜像目录（含 `OpenClaw-LICENSE`、`Node.js-LICENSE`、`npm-LICENSE`、`Python-LICENSE.txt`）；Windows 将 OpenClaw MIT 原文保留在 `_internal\runtime\node_modules\openclaw\LICENSE`（完全满足 MIT 要求），但未另设 `_internal\runtime\licenses\` 汇总目录，且单拷 `node.exe`（`build-win.ps1:51`）时未另附 `Node.js-LICENSE`（若后续统一双端合规细节，可在独立小 PR 中顺手补齐，不影响本次 K4 / OpenClaw MIT 核对）。
- **`cle-core/NOTICE` 未进 tarball**：`cle-core/package.json` `"files"` 包含 `"LICENSE"` 与 `"THIRD_PARTY_NOTICES.md"`，不含仓库根 `"NOTICE"`。MIT 仅要求版权声明与许可条款，已由 `LICENSE` 全文满足；无需为 K4 修改 `package.json`。
- **`super-pinkie` 自身根目录 `LICENSE`**：为 `Copyright (c) 2026 Cle0726`（MIT），随 `super-pinkie-full-<version>.zip`（`git archive`）分发；著作权人分发自有二进制产品不构成第三方许可缺口。

---

## 3. `#822` 后口径对账与防误操作红线

### 3.1 `#822`（`c0d8d59de417c80b72b8c352219b10e9d8a31400`，2026-12-03）改动边界

依据用户指令（`"关于与第三方许可（09-about）也可以滚了，以后只叫C.le.,不要别人的名字"`），PR `#822` 做了精确的 UI 清理，未触及任何分发包许可文件：

- **UI 已移除项（严禁恢复）**：
  - `ui/injections/laolao-settings-user.js:670`：删除 `.pinkie-user-settings__notices` 占位与 `pinkie:settings-notices` 事件派发。
  - `ui/injections/laolao-metre-engine.js`：删除 `NOTICES-BEGIN`..`NOTICES-END` 文本块与 `mountNotices()` 弹窗（约 97 行）。
  - `ui/injections/laolao-metre-engine.css`：删除 `.pk-notices*` 弹窗样式（7 行）。
- **UI 保留项**：
  - `ui/injections/laolao-settings-user.js:208,670,1446`：保留纯品牌署名 `C.le. 内核 <版本>`（由网关 `serverVersion` 动态填充，不写第三方名）。
- **自动化测试锁定**：
  - `tests/k4-display-name.test.cjs`、`tests/clean-about-and-settings-p1.test.mjs`、`tests/metre-engine-ui.test.mjs` 均已断言设置关于页与引擎台**不得**再出现 `第三方许可`、`NOTICES-BEGIN`、`pinkie:settings-notices` 或 `OpenClaw` / `T3` / `OpenMaus`。

### 3.2 各第三方组件分发合规矩阵

| 第三方组件 | 许可证 | 是否随安装包分发代码 / 二进制 | 合规满足方式（`#822` 后） |
|---|---|---|---|
| **OpenClaw**（`v2026.7.1-2` 分叉基线） | MIT（`Copyright (c) 2026 OpenClaw Foundation`） | 是（作为 C.le. 内核源码基线编入 `cle-core-v2027.1.1.tgz` 与双端安装包） | **分发包层满足**：`cle-core` 仓库与 tarball 均原样保留 `LICENSE`；macOS `.app`/`.zip` 保留 `runtime/openclaw/LICENSE` + `runtime/licenses/OpenClaw-LICENSE` + `runtime/THIRD_PARTY_NOTICES.md`；Windows 保留 `_internal/runtime/node_modules/openclaw/LICENSE` + `_internal/runtime/THIRD_PARTY_NOTICES.md` |
| **Pi / pi-mono**（上游内嵌代码） | MIT（`Copyright (c) 2025 Mario Zechner`） | 是（随 OpenClaw / `cle-core` 源码） | **分发包层满足**：原样 `THIRD_PARTY_NOTICES.md` 随 `cle-core` tarball 与双端包 `openclaw/THIRD_PARTY_NOTICES.md` 完整保留 |
| **T3 Code**（`pingdotgg/t3code`） | MIT（`Copyright (c) 2026 T3 Tools Inc.`） | **否**（仅在用户启用外部引擎时按需下载未修改官方包，官方包自带 `third-party-licenses.json`；`cle-core` K8 `thread-events.ts` 为净室实现） | 不随 App 打包，无需 App 内展示；官方包自携完整许可清单 |
| **OpenMausBot** | Apache-2.0（不含 `enterprise/`） | **否**（仅交互/功能设计借鉴，零源码复制） | 无分发代码，不触发 Apache-2.0 分发通知义务 |
| **Cua Driver**（macOS） / **mihomo**（Windows） | MIT / GPL-3.0（未修改独立进程） | 是（各平台对应包内） | 保留于 `runtime/THIRD_PARTY_NOTICES.md`（macOS 标明 Cua Driver MIT；Windows 标明 mihomo v1.19.33 GPL-3.0 及源码链接） |

---

## 4. 本地复核命令与验证结果

以下只读与轻量单测均在 `/Users/Admin/pinkie-mac/wt-sp-k4-lic` 与 `/Users/Admin/pinkie-mac/wt-cc-k4-lic` 实跑通过：

```bash
# 1. 核对 cle-core LICENSE / THIRD_PARTY_NOTICES.md 与上游逐字节一致
git -C /Users/Admin/pinkie-mac/wt-cc-k4-lic diff upstream/v2026.7.1-2 HEAD -- LICENSE THIRD_PARTY_NOTICES.md  # 空输出

# 2. 核对 cle-core-v2027.1.1.tgz 与实测 Mac .app 内 LICENSE / THIRD_PARTY_NOTICES.md SHA-256
shasum -a 256 \
  /Users/Admin/pinkie-mac/wt-cc-k4-lic/LICENSE \
  "/Users/Admin/pinkie-mac/k5-2-trial/dist/超級碧琪.app/Contents/Resources/SuperPinkie/runtime/openclaw/LICENSE" \
  "/Users/Admin/pinkie-mac/k5-2-trial/dist/超級碧琪.app/Contents/Resources/SuperPinkie/runtime/licenses/OpenClaw-LICENSE"
# 全部一致：73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d

tar -xOf /Users/Admin/pinkie-mac/k5-2-trial/cache/cle-core-v2027.1.1.tgz package/LICENSE | shasum -a 256
# 73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d

# 3. 核对 Mac .zip 归档包含全部 runtime 许可文件
unzip -l /Users/Admin/pinkie-mac/k5-2-trial/dist/super-pinkie-macos-2.5.54.zip | grep -E '(runtime/(licenses/|THIRD_PARTY_NOTICES\.md|openclaw/(LICENSE|THIRD_PARTY_NOTICES\.md|package\.json))|bundled-skills/THIRD_PARTY_SKILLS\.md)'

# 4. 核对 K4、#822、清单、双端自包含与代码健康棘轮测试（Node 24.20.0）
node --test tests/k4-display-name.test.cjs tests/clean-about-and-settings-p1.test.mjs tests/core-manifest.test.mjs tests/self-contained-app.test.cjs tests/windows-self-contained.test.cjs
# tests 72 / pass 72 / fail 0

node --test tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs
# tests 9 / pass 9 / fail 0
```

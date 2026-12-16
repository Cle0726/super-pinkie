# K5-5 · 清理旧 OpenClaw 路（精确清册 + 风险清单）

> **历史蓝图，请不要重复执行。** 下方接力卡的「未执行」和 §7 的步骤是当时的计划。旧路清理已于 2026-12-04 通过 [#841](https://github.com/Cle0726/super-pinkie/pull/841) 合入主线（[`6fff58fe`](https://github.com/Cle0726/super-pinkie/commit/6fff58fe0f74f8e0ec701303569c2b2b9518af11)）。清理前的源码留档 `archive/openclaw-path` 指向 [`eed11160`](https://github.com/Cle0726/super-pinkie/commit/eed11160dd88765c4e1e7d227e83a885d590a8f2)。合入和留档都不代表候选包已通过验收或正式发布。
>
> **§1.3 的例外：** `patch/lib-precompressed.mjs` 虽列在「可删」表中，实际已保留。[资源脚本 `tools/assets/stamp.mjs`](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/tools/assets/stamp.mjs#L15) 仍直接导入它。

> 本文件是 **纯文档蓝图**，由 mk15-blueprint 依据 `git ls-files` / `grep` 实测于 2026-12-01（基线 `origin/main@4cb4fc1a`）写成，未改动任何源码。
> 执行时机：K5-3（默认内核切到 `cle`）发版且用户点头之后，**一次性**执行，无回退期（用户 2026-11-30 决定）。
> 依据：`briefs/cle-core-1120/PLAN.md` K5-5（第 143–144 行）、`PROGRESS.md`、`K3.md` 最终事实（34 migrated / 0 pending / 2 not-in-core）。

## 接力卡（最后更新：2026-12-01，mk15-blueprint @ Mac wt-mk15-plan）

- 状态：蓝图完成，**未执行**；等待 K5-3 发版与用户点头。
- 分支和 PR：本文件所在分支 `mac/mk15-k5-5-and-k6-blueprint`；无 PR（只提交文档）。
- 已完成：全仓实测清册（补丁 43 文件 / 快照 24 文件 / 运行时 25 分块 / CI 与打包脚本行号 / 测试波及面）。
- 下一步：按「⑦ 执行顺序」逐项做；每做一步先跑对应验证命令（见每节「验证」）。
- 没推送的东西：无。
- 踩过的坑：见「⑧ 已知不一致」——`baseline.json` 的 `patchApplyFiles` 记的是 34，实际 36；`apply-image-access.mjs` 本地 sha256 与 c.4 记录不一致，CI 仍带着 `--allow-pending-exact`。
- 待用户决定：K5-3 发版时间；`apply-computer-v2.mjs` / `reapply-unrestricted-patch.mjs` 去留（本文建议保留）。

---

## 0. 前置动作：先存档，再删

K5-5 是**不可逆**的（删文件、删分支配置、删 CI 作业）。开工第一步：

```bash
git fetch origin
git branch archive/openclaw-path origin/main
git push origin archive/openclaw-path          # 需要用户点头后才推
```

**验证**（三条全过才继续）：

```bash
git rev-parse archive/openclaw-path            # 与执行时的 origin/main 相同
git ls-remote origin refs/heads/archive/openclaw-path   # 远端存在且 SHA 一致
git rev-list --count origin/main..archive/openclaw-path # 0
```

> 备注：`archive/openclaw-path` 是分支名，按 `CONCURRENCY.md` 规矩，删任何远端分支前还要打 `archive/2026-11/<原分支名>` 标签；本次只新增存档分支，不删任何远端分支，所以只做上面三条。

---

## 1. 补丁清册（`patch/` 实测 43 个文件）

实测：`git ls-files 'patch/*'` = **43**；其中 `patch/apply-*.mjs` = **36**，其余 7 个 = 1 个报告 + 2 个 lib + 3 个 trial + `reapply-unrestricted-patch.mjs`。

- 具体补丁共 36 个（35 个 `apply-*.mjs` 去掉总入口 `apply-all.mjs`，加 `reapply-unrestricted-patch.mjs`）。
- K3 对 c.4 实测：**34 migrated / 0 pending / 2 not-in-core**（`NOT_IN_CORE` 见 `tools/cle/patch-sync-table.mjs` 第 39–40 行：#21 `reapply-unrestricted-patch`、#34 `apply-computer-v2`）。

### 1.1 可删：34 个已进内核的补丁

| # | 文件 | 备注 |
|---:|---|---|
| 1 | `patch/apply-brand-text.mjs` | 不在任何加载名单（`loaded` 未登记） |
| 2 | `patch/apply-chat-linebreaks.mjs` | apply-theme.sh / apply-all |
| 3 | `patch/apply-chat-math.mjs` | apply-theme.sh / apply-all |
| 4 | `patch/apply-chat-timeline.mjs` | apply-theme.sh / apply-all；`baseline.json` longFiles 唯一补丁条目 |
| 5 | `patch/apply-compaction-boundary-recovery.mjs` | apply-theme.sh / apply-all |
| 6 | `patch/apply-composer-drafts.mjs` | apply-theme.sh / apply-all |
| 7 | `patch/apply-context-budget.mjs` | apply-theme.sh / apply-all；`app/extra_runtime_patches.py` 也调 |
| 8 | `patch/apply-control-ui-cache.mjs` | apply-theme.sh / apply-all |
| 9 | `patch/apply-control-ui-file-delivery.mjs` | apply-theme.sh / apply-all |
| 10 | `patch/apply-control-ui-workspace-media.mjs` | apply-theme.sh / apply-all |
| 11 | `patch/apply-fake-ip-benchmark-v6.mjs` | apply-theme.sh / apply-all |
| 12 | `patch/apply-history-image-thumbnails.mjs` | apply-theme.sh / apply-all |
| 13 | `patch/apply-image-access.mjs` | ⚠ **删除前必须过 §8.2 的 pending-sync 闸门** |
| 14 | `patch/apply-local-unrestricted-policy.mjs` | apply-theme.sh / apply-all |
| 15 | `patch/apply-loopback-model-reliability.mjs` | 需 SDK（`@openclaw/ai`） |
| 16 | `patch/apply-material-preview-csp.mjs` | apply-theme.sh / apply-all |
| 17 | `patch/apply-metre-lock.mjs` | apply-theme.sh / apply-all；`app/extra_runtime_patches.py` 也调 |
| 18 | `patch/apply-noop-write-continue.mjs` | apply-theme.sh / apply-all |
| 19 | `patch/apply-optimistic-user-reconcile.mjs` | 不在任何加载名单 |
| 20 | `patch/apply-overflow-compaction-events.mjs` | apply-theme.sh / apply-all |
| 21 | `patch/apply-pinkie-managed-skills.mjs` | build.sh / build-win 用 `--check-skip` 调 |
| 22 | `patch/apply-preflight-compaction-events.mjs` | apply-theme.sh / apply-all |
| 23 | `patch/apply-queue-unconfirmed.mjs` | 不在任何加载名单 |
| 24 | `patch/apply-retry-single-user.mjs` | apply-theme.sh / apply-all |
| 25 | `patch/apply-retry-user-preservation.mjs` | apply-theme.sh / apply-all |
| 26 | `patch/apply-same-session-recovery.mjs` | apply-theme.sh / apply-all |
| 27 | `patch/apply-steer-fallback-wait.mjs` | apply-theme.sh / apply-all |
| 28 | `patch/apply-steer-identity.mjs` | 不在任何加载名单 |
| 29 | `patch/apply-steer-images.mjs` | apply-theme.sh / apply-all |
| 30 | `patch/apply-stream-survive-steer.mjs` | apply-theme.sh / apply-all |
| 31 | `patch/apply-thinking-capabilities.mjs` | 需 SDK |
| 32 | `patch/apply-work-first-chat.mjs` | 不在任何加载名单 |
| 33 | `patch/apply-work-first-media-gate.mjs` | apply-theme.sh / apply-all |
| 34 | `patch/apply-work-thinking.mjs` | 需 SDK |

> 标「不在任何加载名单」的 5 个（brand-text / optimistic-user-reconcile / queue-unconfirmed / steer-identity / work-first-chat）不在 `apply-all ORDER`、`installer/macos/apply-theme.sh`、`install.sh` 三份加载名单里，属于死补丁；它们仍被 K3 计为 migrated，删除最安全，但删除前先确认没有测试以外的引用（`grep -rn '<名字>' --include='*.mjs' --include='*.py' --include='*.sh' --include='*.ps1' .`）。

### 1.2 必须保留：2 个不进内核的补丁（建议保留，见 §8.3）

| 文件 | 现状引用 | 去留建议 |
|---|---|---|
| `patch/reapply-unrestricted-patch.mjs` | `install.sh:29`、`install.ps1:35`、`apply-all ORDER`、`tools/core/verify-cle-patches.mjs:31`、`tests/reapply-unrestricted.test.mjs`、`tests/uninstall_full_test.py:98`（卸载时 `--remove`） | **保留**。它改的是传输层/`unrestricted` 策略，c.4 没有对应落点（#21）。 |
| `patch/apply-computer-v2.mjs` | `apply-theme.sh`（`if ! ... then warning`）、`apply-theme.ps1`、`apply-all ORDER`（`OPTIONAL`）、`patch-files.json` files+loaded、`tests/computer-v2.test.mjs`、`tests/macos_apply_theme_computer_v2_core_manifest_test.py` | **保留**。基准内核没有 computer-tool / cua-computer 落点（#34），碧琪继续自己打。 |

### 1.3 可删：加载器 / 工具脚本 / 历史报告（6 + 1 个）

| 文件 | 原因 |
|---|---|
| `patch/apply-all.mjs` | 总入口，只为跑那 34 个补丁；删后 `apply-all-order.test.mjs` 一并删 |
| `patch/lib-apply-dist.mjs` | 补丁公共库，只被 `apply-*.mjs` 引用 |
| `patch/lib-precompressed.mjs` | 同上（预压缩孪生文件） |
| `patch/trial-all.mjs` | 试验脚本 |
| `patch/trial-one.mjs` | 试验脚本 |
| `patch/trial-run.mjs` | 试验脚本；⚠ `tools/core/verify-cle-patches.mjs:22` 从它 import `hashes/diffHashes` |
| `patch/PORT-REPORT-2026.10.md` | 历史报告；随 `patch/` 目录一起归档（存档分支里仍可查） |

> `trial-run.mjs` 的 import 决定了 §4 的顺序：**先决定 `verify-cle-patches.mjs` 的去留**（本文建议整体删除，理由见 §4.3），再删 `patch/` 目录，否则 CI 在中间提交会红。

### 1.4 同步改：`tools/health/patch-files.json`（同一个 PR，只许删）

- `files` 现有 36 条（= 全部 `apply-*.mjs`）→ 删掉 35 条，只留 `patch/apply-computer-v2.mjs`。
- `loaded` 现有 31 条（30 个 apply + reapply）→ 删掉 29 条，只留 `patch/apply-computer-v2.mjs`、`patch/reapply-unrestricted-patch.mjs`。
- 棘轮语义（`tools/health/patch-list.mjs`）：工作树里多出没登记的文件会红；登记了但文件已删也会红。所以**文件删除与清单删行必须同一提交**。

---

## 2. 目录 / 脚本清理

### 2.1 `desktop/windows/mac-runtime/`（实测 24 文件，2,744,832 字节）

内容全部是「Mac 已打补丁的 OpenClaw 后端」快照：

| 子路径 | 文件数 | 说明 |
|---|---:|---|
| `SHA256SUMS` | 1 | 快照清单（`tools/health/third-party.json` 登记为 generated） |
| `ai/` | 2 | `@openclaw/ai` 的 `model-utils`、`openai-completions` |
| `openclaw/dist/` | 20 | agent-runner、sessions、selection、chat-pg、server-methods、`pinkie-context-budget.mjs` 等 |
| `openclaw/ui/preview/` | 1 | `index.html`（手工维护，`refresh_mac_runtime.py` 的 `owned()` 明确排除） |

- **当前没有 `services/` 目录**（`refresh_mac_runtime.py` 的 `SERVICE_DIRS` 只用于 `--check` 报告漂移，快照里已无 services 条目）。
- 删除整个目录 + 删除 `tools/windows-package/refresh_mac_runtime.py`（159 行）+ 删除 `tests/windows_mac_refresh_drop_test.py`、改写 `tests/windows_mac_snapshot_test.py`。
- `tools/windows-package/check_runtime.py` 依赖快照（内置技能检查在 L89–93 附近）：改成只查内核自带文件，或删除并移除其调用点（`grep -rn 'check_runtime' .`）。

**验证**：`grep -rn 'mac-runtime' --include='*.py' --include='*.ps1' --include='*.sh' --include='*.mjs' --include='*.json' .` 只剩历史 briefs。

### 2.2 `ui/runtime/`（实测 25 个 `.js`，2,565,610 字节）——全部是上游分块

逐个核对结论：**25 个全是 control-ui 的 Vite 构建产物，不是碧琪手写资产**。

| 文件 | 字节 | 性质 |
|---|---:|---|
| `chat-page-DrPkxqJK.js` | 533,674 | control-ui 对话页分块（含历史补丁改动） |
| `index-Bvtt7vVx.js` | 377,937 | control-ui 入口分块 |
| `hi-C26aMvAF.js` / `th-B6zQsO5b.js` / `ru-…` / `uk-…` / `fa-…` / `ar-…` / `ja-JP-…` / `vi-…` / `fr-…` / `es-…` / `ko-…` / `de-…` / `tr-…` / `pl-…` / `it-…` / `pt-BR-…` / `nl-…` / `id-…` / `zh-TW-…` / `zh-CN-…` | 58K–108K 各 | i18n 语言分块 |
| `i18n-Cb2Gon67.js` | 61,994 | i18n 运行时 |
| `markdown-DgASfUKf.js` | 20,403 | markdown 渲染分块 |

判断依据：文件名/哈希形态与 cle-core 自己的 Vite 产物一致；`tools/ui-parity/bundle.py` 只在**非迁移内核**时把 `ui/runtime → assets/` 拷进 control-ui（L109），迁移内核走 `core_source_files()`（排除 `ui/runtime`）；`build.sh:379` 用 `--control-ui "$RUNTIME_ROOT/openclaw/dist/control-ui"` 直接检查内核自带 UI。K6 把界面迁进 cle-core 源码后，这批分块永远不再生成。

- 删除整个 `ui/runtime/` 目录。
- 同步改：`tools/ui-parity/bundle.py`（`source_files`/`core_source_files` 去掉 ui/runtime 分支）、`tests/visual/lib/real-harness.mjs:270` 的 `INSTALL_INPUT_DIRS`、`tools/health/measure.mjs:219` 的 runtime 版本号统计、`tools/health/third-party.json:7`、`installer/macos/apply-theme.sh:168-172`（`ui/runtime` 拷贝）。
- `ui/assets/`、`ui/injections/`、`ui/vendor/` **不动**（碧琪自有皮肤与资源）。

**验证**：`grep -rn 'ui/runtime' --include='*.py' --include='*.mjs' --include='*.cjs' --include='*.sh' --include='*.json' .` 只剩 briefs/存档说明。

### 2.3 `core-manifest.json` 的 `openclaw` 分支

现文件（实测）：

```json
{"default":"cle","node":"24.20.0","openclaw":{"version":"2026.7.1-2"},"cle":{...c.4...}}
```

- 删除 `"openclaw"` 键，`default` 保持 `"cle"`。
- 同步改 `tools/core/manifest.mjs`（521 行）：
  - `VALID_CORES` 去掉 `openclaw`；
  - L54–55 的「必须有 `openclaw.version`」校验删除；
  - L230 附近 fallback 提示文案删除；
  - L358–366 的 `npm install openclaw@<version>` 安装路径删除；
  - `install --core openclaw` 变成非法参数（测试要断言报错）。
- `tools/core/locked-install.mjs`（147 行）保留（仍用于 cle 下载与去 token）。

---

## 3. 打包 / 安装脚本清理（精确行号）

> 行号基于 `origin/main@4cb4fc1a`；执行时先 `grep -n` 复核，改动后行号会漂移。

### 3.1 `desktop/macos/build.sh`（458 行）

| 区块 | 行号 | 动作 |
|---|---|---|
| 内核安装（`manifest.mjs install`，输出 core/version/sha256） | L104–127 | 保留，但只允许 `cle`；L123–127 的 `OPENCLAW_ROOT` 存在性检查保留 |
| CUA 兼容 stage（`STAGED_OPENCLAW_ROOT`） | L129–159 | 先核对 c.4 是否还需要 CUA 兼容；不需要则删 |
| 拷 `tools/cle/patch-sync-table.mjs` 进包 | L255 | 保留（安装器仍用它判断保留的 2 个补丁） |
| `runtime-manifest.json` 的 sed（`@OPENCLAW_VERSION@`） | L324–331 | 去掉 openclaw 版本替换（或保留占位符但填 cle 版本） |
| 调 `installer/macos/apply-theme.sh` | L335–344 | 保留（脚本会只剩 2 个补丁要打） |
| `apply-pinkie-managed-skills.mjs --check-skip` 区块 | L346–368 | **整段删除**（补丁文件在 §1 已删） |
| build-info 写 `core` 字段 | L404–427（含 L410 校验） | 保留，去掉 `'openclaw'` 合法值 |

### 3.2 `build-win.ps1`（440 行）

| 区块 | 行号 | 动作 |
|---|---|---|
| 内核安装 | L109–127（`$openclawRoot` L116–118、`$hasMigratedCore` L127） | 保留；`$hasMigratedCore` 恒真后可简化 |
| `PINKIE_SKIP_RUNTIME_PATCHES` 分支 | L132–139 | 删除（不再有非迁移内核） |
| `desktop\windows\mac-runtime` 覆盖 | L145–243（`$overlayRoot` L149、`$sums` L150–151、`Install-MacSnapshot` L197–208、快照循环 L210–243） | **整段删除**（快照目录已删） |
| managed-skills `--check-skip` | L244–258 | **整段删除** |
| `runtime-manifest` 写 `openclaw = $coreInfo.version` | L303–312 | 改成写 `cle` 版本或去掉该键 |
| 最终 UI 检查（control-ui 打包） | L419–426 | 保留 |

### 3.3 `installer/macos/apply-theme.sh`（615 行）

| 区块 | 行号 | 动作 |
|---|---|---|
| `run_runtime_patch()` 帮助函数 | L33–50 | 保留（还要跑 2 个补丁） |
| `apply_ui_skin()` | L52–87 | 保留（注入皮肤与 K6 无关） |
| `ui/runtime` 拷贝 | L168–172 | 删除（§2.2） |
| 23 处 runtime patch 调用 | L526–595 | 删掉 21 处，只留 `apply-computer-v2.mjs`（`if ! … then warning` 结构保留）与任何 §8.2 闸门判定仍为 `apply` 的补丁 |

### 3.4 `installer/windows/apply-theme.ps1`（220 行）

| 区块 | 行号 | 动作 |
|---|---|---|
| `Invoke-RuntimePatch()` | L50–69 | 保留 |
| 内核安装 | L114–122 | 保留 |
| 23 处补丁调用 | L157–181 | 与 §3.3 同口径：只留 computer-v2（及闸门未过者） |

### 3.5 `install.sh`（164 行）/ `install.ps1`（305 行）

| 文件 | 区块 | 行号 | 动作 |
|---|---|---|---|
| `install.sh` | `PATCH_SCRIPT`（reapply） | L29 | 保留 |
| `install.sh` | `run_patch()` | L38–55 | 保留 |
| `install.sh` | 9 处补丁调用 | L89–97 | 只留 `reapply-unrestricted-patch.mjs` |
| `install.ps1` | `$PatchScript`（reapply） | L35 | 保留 |
| `install.ps1` | openclaw CLI 注册 | L213–229 | 删除或改成只注册 cle 运行时 |

### 3.6 应用侧

- `app/super_pinkie.py`：`apply_patch()`（L411）与 `app/extra_runtime_patches.py` 对 context-budget / image-access / metre-lock 的直接调用 → 在 `cle` 内核下这些补丁已迁移，改成恒跳过或删除整个模块（含其测试）。
- `tools/metre/iso/setup.py:115`：`snapshot = REPO / 'desktop/windows/mac-runtime'` → 改为使用内核自带运行时，或删除该 ISO 步骤。
- `tools/windows-package/check_shared_chat.ps1`：其中「迁移内核」分支检查 `pinkie-process`、`data-pinkie-thinking`，保留；非迁移分支随快照删除。

---

## 4. CI 清理（`.github/workflows/`）

### 4.1 `ci.yml`（299 行）

| 位置 | 行号 | 动作 |
|---|---|---|
| `windows-build` 的 C.le. tarball 下载（带 `if field core == cle` 判断） | L126–141 | 保留（cle 是唯一内核后 `if` 可去掉） |
| `cle-core-checks` 作业头（`if` / `PINKIE_CORE: cle`） | L233–238 | 保留 |
| 「Prove C.le. equals npm openclaw…」步骤 | L261–278 | **拆分**：删 `manifest.mjs install --core openclaw`（L267）、`verify-equivalence` 两次（L269、L277）、`verify-cle-patches` 两次（L270–271）；保留 `manifest.mjs install --core cle`（L268） |
| `patch-sync-table --fail-on-pending --allow-pending-exact apply-image-access:…` | L275–276 | 保留到 §8.2 闸门通过；闸门通过后删除该步骤（或缩成只检查 2 个保留补丁） |
| 视觉基线（3× 确定性） | L285–289 | 保留 |
| 全量 Node/Python 套件 | L290–299 | 保留 |

### 4.2 发版 / UI 一致性工作流

| 文件 | 位置 | 动作 |
|---|---|---|
| `release.yml` | L43–44（`runtime-manifest.json` 的 `openclaw` 字段 → `npm install -g openclaw@$version`） | 删除该分支 |
| `release-candidate.yml` | L52–53 同上；L136 control-ui 路径 | 删除 openclaw 分支；核对 control-ui 路径 |
| `ui-parity.yml` | L35–36 同上；L61、L68 control-ui 路径 | 删除 openclaw 分支；核对路径 |

**验证**：`grep -rn 'core openclaw\|openclaw@\|"openclaw"' .github/ tools/core/ build-win.ps1 desktop/macos/build.sh` 应只剩注释/历史说明。

### 4.3 `tools/core/verify-cle-patches.mjs` / `verify-equivalence.mjs` 的去留

- `verify-cle-patches.mjs`（217 行）：`RUNTIME_PATCHES`（L28–47）列了 18 个补丁，其中 17 个将在 §1 删除；它还 import 将删除的 `patch/trial-run.mjs`。**建议整体删除**（连同 `tests/verify-cle-patches-skip-migrated.test.mjs`），并把 `build-win.ps1` L130、L259 的语法快照检查替换为「只对 cle 内核做 `node --check`」或删除。
- `verify-equivalence.mjs`（240 行）：只在「npm openclaw ↔ cle」对比时有意义，**建议删除**（连同 `tests/core-cle-preflight.test.mjs` 中的等价性断言）。
- `tools/cle/patch-sync-table.mjs` **保留**：安装器/build 仍用它判断 `apply-computer-v2` / `reapply-unrestricted-patch`；`NOT_IN_CORE` 两条正好就是保留的两个。

---

## 5. 测试同步清单（删除旧路必须同一批处理，避免 CI 爆红）

> 依据：`grep -rln 'patch/apply-\|mac-runtime\|ui/runtime' tests/`。下面按「动作」分类；**每类都给了核实命令**，执行时先跑一遍确认再动手。

### 5.1 直接执行某个将被删补丁的单元测试 → **删除**

`tests/apply-chat-math.test.mjs`、`tests/chat-linebreaks.test.mjs`、`tests/chat-timeline-hotspot.test.mjs`、`tests/chat-timeline-hotspot-2.test.mjs`、`tests/chat-tool-timeline.test.mjs`、`tests/compaction-boundary-recovery.test.mjs`、`tests/composer-drafts.test.mjs`、`tests/context-budget.test.mjs`、`tests/context-budget-2026.test.mjs`、`tests/control-ui-cache.test.mjs`、`tests/control-ui-file-delivery.test.mjs`、`tests/control-ui-workspace-media.test.mjs`、`tests/fake-ip-benchmark-v6.test.mjs`、`tests/frame-limit-overflow.test.mjs`、`tests/history-image-thumbnails.test.mjs`、`tests/image-access.test.mjs`、`tests/local-unrestricted.test.mjs`、`tests/loopback-model-reliability.test.mjs`、`tests/material-preview-csp.test.mjs`、`tests/material-preview.test.cjs`、`tests/metre-lock.test.mjs`、`tests/noop-write-continue.test.mjs`、`tests/optimistic-user-reconcile.test.mjs`、`tests/overflow-compaction-events.test.mjs`、`tests/preflight-compaction-events.test.mjs`、`tests/queue-unconfirmed.test.mjs`、`tests/retry-single-user.test.mjs`、`tests/retry-user-preservation.test.mjs`、`tests/send-echo.test.mjs`、`tests/steer-fallback-wait.test.mjs`、`tests/steer-identity.test.mjs`、`tests/steer-images.test.mjs`、`tests/stream-survive-steer.test.mjs`、`tests/thinking-capabilities.test.mjs`、`tests/work-first-regressions.test.mjs`、`tests/work-thinking-parser.test.mjs`、`tests/prepare_work_first_completion_test.py`、`tests/apply-all-order.test.mjs`（随 `apply-all.mjs` 删）。

核实：`grep -ln "patch/apply-" tests/*.test.mjs tests/*.test.cjs tests/*_test.py | xargs grep -L "fixture\|tmpdir"`（若测试只读 fixture 副本、不读真实补丁，则属于 5.3 改写而不是删）。

### 5.2 断言「加载名单 / 补丁清单」的基础设施测试 → **改写**

| 测试 | 改动 |
|---|---|
| `tests/patches-wired.test.mjs` | 只断言 2 个保留补丁在 apply-theme.sh / install.sh 里被调用 |
| `tests/installers-skip-migrated.test.mjs` | fixture 名单缩到 2 个 |
| `tests/patch-apply-skip-migrated.test.mjs` | 保留（reapply fixture） |
| `tests/cle-patch-sync-table.test.mjs` | 保留；`NOT_IN_CORE` 仍 2 条 |
| `tests/verify-cle-patches-skip-migrated.test.mjs` | 随 `verify-cle-patches.mjs` 删除 |
| `tests/core-manifest.test.mjs` | 去掉 `openclaw` 内核断言，新增「`--core openclaw` 必须报错」 |
| `tests/core-openclaw-fallback.test.mjs` | **删除或重写**：它断言 ci.yml 有 OpenClaw 通道、≥10 个 token 步骤、可翻转回 openclaw，与 K5-5 直接冲突 |
| `tests/core-cle-preflight.test.mjs` | 去掉等价性/回退断言 |
| `tests/code-health-ratchet.test.mjs` | 保留（内部 fixture，不依赖真实补丁） |
| `tests/reapply-unrestricted.test.mjs`、`tests/computer-v2.test.mjs`、`tests/macos_apply_theme_computer_v2_core_manifest_test.py`、`tests/uninstall_full_test.py` | 保留（2 个保留补丁） |

### 5.3 引用 `mac-runtime` / `ui/runtime` 的测试 → **改写**

- mac-runtime：`tests/windows_mac_refresh_drop_test.py`（删）、`tests/windows_mac_snapshot_test.py`、`tests/macos_package_runtime_test.py`、`tests/macos_check_runtime_boundary_test.py`、`tests/windows_runtime_files_test.py`、`tests/windows_party_retry_test.py`、`tests/windows_tts_startup_test.py`、`tests/windows-self-contained.test.cjs`、`tests/windows-watchdog.test.mjs`、`tests/macos-launcher-hotspot.test.mjs`、`tests/mode-architecture.test.mjs`、`tests/skill-routes.test.mjs`、`tests/missing-project-folder.test.mjs`、`tests/memory_search_choice_test.py`、`tests/watchdog-startup-queue.test.mjs`、`tests/k4-display-name.test.cjs`、`tests/apply-all-order.test.mjs`、`tests/control-ui-cache.test.mjs`、`tests/preflight-compaction-events.test.mjs`。
- ui/runtime：`tests/apply-theme-hotspot.test.mjs`、`tests/asset-hash-stamp.test.mjs`、`tests/color-mode-light-phrase.test.cjs`、`tests/metre-keymap.test.cjs`、`tests/metre-real-app-ui.test.cjs`、`tests/metre-thumbs.test.mjs`、`tests/resume-ui.test.cjs`、`tests/self-contained-app.test.cjs`、`tests/ui_parity_test.py`、`tests/ui-real-thinking-only.test.mjs`、`tests/workbench-term-session-e2e.test.mjs`、`tests/visual/lib/real-harness.mjs`（`INSTALL_INPUT_DIRS` 去掉 `ui/runtime`）、`tests/visual-baseline.test.mjs`（阈值不动，跑通即可）、`tests/macos_apply_theme_skin_icon_resources_test.py`。

核实命令：

```bash
grep -rln 'mac-runtime' tests/
grep -rln 'ui/runtime' tests/
grep -rln "patch/apply-" tests/
```

### 5.4 视觉基线

- **不更新 `tests/visual/baseline/` 任何 PNG**（M5 规矩：除非用户明确点头的外观改动）。K5-5 只删代码路径，界面不变。
- 若 `tests/visual/lib/real-harness.mjs` 去掉 `ui/runtime` 后场景仍能装出同样页面（迁移内核自带 control-ui），基线应逐像素不变。

---

## 6. 棘轮基线与验证命令

### 6.1 预期变化（`tools/health/baseline.json`）

| 指标 | 当前记录 | 清理后 | 说明 |
|---|---:|---:|---|
| `patchApplyFiles` | **34**（⚠ 实测 36，记录已陈旧） | **1** | 只剩 `patch/apply-computer-v2.mjs`；`syncBaseline` 用 `Math.min`，但必须跑 `--write-baseline` 落盘 |
| `longFiles` | 含 `patch/apply-chat-timeline.mjs` | 该条消失 | 文件删除后自动出表 |
| `injectionTotals` | 不变 | 不变 | `patch/` 不计入注入指标 |
| `manualVersions` / `pageVersions` | 不变 | 不变 | 注入文件不动 |
| `tests` | 只作参考 | 可更新 | 不计入棘轮 |

> ⚠ 记录值 34 ≠ 实测 36：`git ls-files 'patch/apply-*.mjs' | wc -l` = 36，`patchApplyFileNames()` 也数 36。原因是基线自 36 个补丁时代起就没同步过。**K5-5 提交时不要试图「先补到 36」**——直接删到 1 再 `--write-baseline`，方向只会变小，棘轮不会红。

### 6.2 验证命令（每步都跑，全部在隔离环境）

```bash
node tools/health/measure.mjs                       # 看 patchApplyFiles / longFiles 实测值
node tools/health/measure.mjs --write-baseline      # 与删除同提交
node --test tests/code-health-ratchet.test.mjs      # 7 项全绿
node tools/health/compare-baseline.mjs --base origin/main   # CI 同款目标分支对比
node tools/release-gate/run-tests.mjs               # 全量 Node 门禁（不许新增 known-failures）
python -m unittest discover -s tests -p '*_test.py'
node --test tests/ui-region-ownership.test.mjs
node --test tests/visual-baseline.test.mjs tests/hotspot-ui-regression.test.mjs
```

---

## 7. 执行顺序（一个 PR，按顺序提交；中途任何一步失败就停）

1. 推 `archive/openclaw-path`，跑 §0 三条验证。
2. 先删 CI 里依赖 openclaw 的作业与工具（`verify-cle-patches` / `verify-equivalence` / `ci.yml` L261–278），改 `core-manifest.json` 与 `tools/core/manifest.mjs`，跑 `tests/core-manifest.test.mjs`。
3. 删 `patch/` 34 个迁移补丁 + 6 个加载器/工具 + 报告，同一提交删 `patch-files.json` 对应行，跑 `tests/code-health-ratchet.test.mjs` 与 `tests/patches-wired.test.mjs`。
4. 删 `desktop/windows/mac-runtime/`、`refresh_mac_runtime.py`、`ui/runtime/`，改 `build-win.ps1` / `build.sh` / `apply-theme.sh` / `apply-theme.ps1` / `install.sh` / `install.ps1`，跑 §5.3 改写的测试。
5. 改发版工作流（release / rc / ui-parity），删 `third-party.json` 两条登记，`measure --write-baseline`。
6. 跑 §6.2 全部命令 + 一次 Mac 隔离构建（`PINKIE_CORE=cle`），确认包内不再有 `patch/`、`ui/runtime`、`mac-runtime`。
7. 提交说明建议：`chore(K5-5): 删除旧 OpenClaw 路（补丁/快照/运行时/CI），保留 2 个不进内核补丁`。

**回滚**：K5-5 的 PR 可整体 revert；被删文件全在 `archive/openclaw-path` 分支。不要单独 revert 其中一步（补丁文件与清单、CI 与测试是耦合的）。

---

## 8. 已知不一致与必须的闸门（执行前逐条确认）

### 8.1 `patchApplyFiles` 记录 34 vs 实测 36

见 §6.1。处理：直接删到 1 后 `--write-baseline`，不要在中间提交里「补到 36」。

### 8.2 ⚠ `apply-image-access.mjs` 的 pending-sync 闸门（**删它之前必须过**）

- 本地 `patch/apply-image-access.mjs` 的 sha256 实测为 `93abbcf2c929…`（最后改动 `3852c714`，是 HEAD 的祖先）。
- c.4 内核 `pinkie-patches.json` 里记录的 image-access sha256 是 `ab65b0cc7957…`（K3.md 记录），两者不同 → `patch-sync-table` 会把该补丁判为 **pending-sync**（内核已收编但碧琪之后又改过）。
- `ci.yml` L275–276 至今保留 `--allow-pending-exact apply-image-access:93abbcf2…:ab65b0cc…`，注释写「c.4 records image-access as migrated but still needs this runtime compatibility fix」。
- 结论：**在删 `apply-image-access.mjs` 之前**，必须用当时实际内核包重跑：

```bash
node tools/cle/patch-sync-table.mjs --manifest <内核>/pinkie-patches.json --tarball <cle-core tgz>
# 或对已装内核：--check-skip <内核根> patch/apply-image-access.mjs
```

只有输出为 `skip` 才能删；若仍是 `pending-sync` / `apply`，说明 c.4 内核还没带上碧琪最后那版兼容修复，**该补丁本轮保留**，并把 CI 的 `--allow-pending-exact` 行一起保留，记进 K5-5 完成报告。

### 8.3 两个保留补丁的最终去留（需用户确认）

- `reapply-unrestricted-patch.mjs`：`unrestricted` 模式的传输层重打，内核无对应落点（#21）。建议保留，`install.sh` / `install.ps1` / 卸载流程（`--remove`）继续用它。
- `apply-computer-v2.mjs`：基准内核没有 computer-tool / cua-computer 落点（#34）。建议保留，`apply-theme.sh` / `apply-theme.ps1` 的 warning 包裹继续用它。
- 若用户决定这两个也删，则 `patch/` 目录整体消失、`patch-files.json` 只剩空数组（棘轮要求清单不能整个删掉）、`install.sh`/`install.ps1`/apply-theme 的补丁调用与 `app/extra_runtime_patches.py` 全部删除；那是一个更大的清理 PR，需另行点头。

### 8.4 K5-5 与 K6 的边界

K5-5 删的是**内核旧路**（补丁 / 快照 / 上游运行时分块 / CI 等价性）。`ui/injections/` 的碧琪皮肤**不在 K5-5 范围**，它们由 K6 逐块迁入 cle-core 源码（见 `K6-plan.md`）。两份 PR 不要混做。

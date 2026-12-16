# K6 批 1：两份删除草稿的 Windows 排队依据

**只按一批排队。** [总账的批 1](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120/progress/K6-delete-ledger.md#L17-L24) 列出 `workspace-focus` 与 `chat-usage`。产品 #875 和 #886 对这两块的改动相同，不应当作两次交付顺序合入。以下只比对两份草稿，不替原作者选线、关闭分支或批准删除。

复核时点（2026-12-14）：产品 [`17fe08c0`](https://github.com/Cle0726/super-pinkie/commit/17fe08c00d49b388a9d144aaf3c8fec5febaac88)、[内核 `f0641f81`](https://github.com/Cle0726/cle-core/commit/f0641f817d9a760615dbfc4d5b42944f1e26e395)。内核提交只标明复核时的主线，不代表产品已包含该提交。

## 固定提交与差异

| 产品草稿 | 第一父提交 → HEAD | 相对另一份草稿独有的变化 |
|---|---|---|
| [#875](https://github.com/Cle0726/super-pinkie/pull/875) | [`aa2924e5`](https://github.com/Cle0726/super-pinkie/commit/aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff) → [`2efe9e53`](https://github.com/Cle0726/super-pinkie/commit/2efe9e53449320e6e03b1d99e48a05b1ef40f6bc) | 无 |
| [#886](https://github.com/Cle0726/super-pinkie/pull/886) | [`5d1a269d`](https://github.com/Cle0726/super-pinkie/commit/5d1a269d705e140e963b671a386bc233c9229597) → [`34b7fade`](https://github.com/Cle0726/super-pinkie/commit/34b7faded396b8831f57347b0897ee402e35c5f0) | 仅新增 [N6-delete-list.md](https://github.com/Cle0726/super-pinkie/blob/34b7faded396b8831f57347b0897ee402e35c5f0/briefs/cle-core-1120/progress/N6-delete-list.md)（27 行） |

两份草稿共有 14 条改动（+7/−963），路径、状态、文件级补丁逐项一致。在两个第一父提交和产品复核基准中，这 14 个路径的文件对象 ID 逐一相同。两份草稿都删了其中 8 个文件，另外 6 个文件修改后的对象 ID 也逐一相同。这个结论只针对这 14 个路径，不是说整棵树相同。

- 同删：`ui/injections/` 下 `laolao-workspace-focus`、`laolao-chat-usage` 各自的 `.js` 和 `.css`，以及 `services/chat-usage/metrics.mjs`、`tests/chat-usage-line.test.mjs`、`tests/chat-usage-ui.test.cjs`、`tests/workspace-focus.test.cjs`。
- 同改：`ui/injections/` 下的 `laolao-head.fragment.html`、`regions.json`、`REGIONS.md`，另有 `tests/qa-c6-ui-p1-fixes.test.mjs`、`tools/health/baseline.json`、`tools/health/exceptions.json`。两边 `injectionTotals` 的 `important` 都是 5059 → 5058，`mutationObserverRefs` 都是 20 → 19，不能重复扣减。

两个父树、两个 HEAD 与产品复核基准共五处 [core-manifest.json](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/core-manifest.json) 均为同一对象 `908c99419ffac2ef482fc7caa7c7321ed6418823`，仍指向 `2027.1.1`。按总账，批 1 应在同一 PR 升至 `2027.1.2`，上述两个 HEAD 都没有完成这一步。

## 各自 HEAD 的历史作业

六次运行均核对了作业的 `head_sha`。下表是各运行第 1 次尝试的结果；数字为失败步骤号。Code health 和 WebKit 是独立工作流，不替代 CI。

| HEAD | CI | 失败的回归步骤 | 成功 | 跳过 |
|---|---|---|---|---|
| `2efe9e53` | [失败](https://github.com/Cle0726/super-pinkie/actions/runs/47796476111/attempts/1) | [Windows #8](https://github.com/Cle0726/super-pinkie/actions/runs/47796476111/job/146551378570)、[portable #10](https://github.com/Cle0726/super-pinkie/actions/runs/47796476111/job/146551379079)、[C.le. 内核 #10](https://github.com/Cle0726/super-pinkie/actions/runs/47796476111/job/146551379113) | [macos-check](https://github.com/Cle0726/super-pinkie/actions/runs/47796476111/job/146551379311)、[Code health](https://github.com/Cle0726/super-pinkie/actions/runs/47796475916/job/146551377726)、[WebKit](https://github.com/Cle0726/super-pinkie/actions/runs/47796476122/job/146551378404) | [windows-build](https://github.com/Cle0726/super-pinkie/actions/runs/47796476111/job/146570042581) |
| `34b7fade` | [失败](https://github.com/Cle0726/super-pinkie/actions/runs/47971235152/attempts/1) | [Windows #8](https://github.com/Cle0726/super-pinkie/actions/runs/47971235152/job/147157571639)、[portable #10](https://github.com/Cle0726/super-pinkie/actions/runs/47971235152/job/147157571268)、[C.le. 内核 #10](https://github.com/Cle0726/super-pinkie/actions/runs/47971235152/job/147157571578) | [macos-check](https://github.com/Cle0726/super-pinkie/actions/runs/47971235152/job/147157571697)、[Code health](https://github.com/Cle0726/super-pinkie/actions/runs/47971235164/job/147157571619)、[WebKit](https://github.com/Cle0726/super-pinkie/actions/runs/47971235201/job/147157571533) | [windows-build](https://github.com/Cle0726/super-pinkie/actions/runs/47971235152/job/147175268406) |

相同的失败步骤不证明同一根因；`windows-build` 跳过也不是构建失败。这里没有取包、重跑测试或核对像素图。若后续选定一路，须按更新后的实际 HEAD 重新核清单与 [K6-1～3](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120/ACCEPTANCE.md#L77-L81) 的注入删除、逐像素和热点结果、棘轮变化；表中结果不是当前主线或新提交的门禁结论。

只读复核：在本地已有表中提交对象时，对两行分别用 `git diff --raw --no-abbrev --no-renames` 后接第一父提交和 HEAD 的 SHA，比对路径、状态和前后对象 ID；用各行链接核对相应 Actions 作业。

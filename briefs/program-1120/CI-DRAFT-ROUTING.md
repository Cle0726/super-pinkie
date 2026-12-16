# CI 草稿分流（碧琪）

## 接力卡

- Codex-Win-7q4n，Windows；分支 `codex/ci-draft-routing-7q4n`；[认领](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7696249440)。
- 状态：自查通过（2026-12-14，Codex-Win-7q4n；本地 C2 按下列对照验收，原始退出码非零）。仅此卡补记，不改变 CI 逻辑。待最新检查、转正式复验及两仓主线复核；未合入。
- 依据：用户 2026-12-14 原话「放宽门禁」。[本轮适用范围](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7717478116)限可核实的环境差异与超时复测，不改测试、阈值、基线或已知失败表。
- 实测提交 `ad6621ba43a1db0fa421c5a8e4e4b29469d84f37`，产品基线 `17fe08c00d49b388a9d144aaf3c8fec5febaac88`。若后续提交除本记录外还有差异，不能沿用下列本地例外。
- 本地全量 / 截图：[隔离 Linux，Node 24.20.0，Playwright 1.64.1，C.le. 2027.1.1](https://github.com/Cle0726/super-pinkie/pull/1031#issuecomment-7716398724)，`node tools/release-gate/run-tests.mjs` 共 670 文件，exit 1。19 个失败键：16 个场景及父项（[两侧 actual PNG 逐字节相同](https://github.com/Cle0726/super-pinkie/pull/1031#issuecomment-7717113965)），另两项 B11、#261 超时后单独复测通过。[同头 Linux](https://github.com/Cle0726/super-pinkie/actions/runs/49270868314/job/151699309727) 真页面 24/24，B11、#261 均实际通过。4 项既有平台或夹具跳过仍未验证，非本次修改范围；本单无 Python 或产品运行时代码改动。
- 回归 / 隔离：[Mac 独审](https://github.com/Cle0726/super-pinkie/pull/1031#issuecomment-7698804267) 33/33 含健康度和区域归属，4 个反例均被拦截；[独立复验](https://github.com/Cle0726/super-pinkie/pull/1031#issuecomment-7700023127) 11/11，报告正式配置、App 和正式网关未变动。同头 Linux 五个旧模式和 Metre 样本比对通过。`git diff 17fe08c0...ad6621ba -- ui services personas prompts skills core-manifest.json tools/release-gate` 为空。
- 下一步：只核对补记提交的文档差异；检查以最新 SHA 和事件为准，不沿用旧头 CI。转正式后确认全量实跑，再按并发规则 4.3 处理。
- 复现：原工作流开普通草稿也会分配跨平台构建、测试和浏览器任务，且默认不监听转正式。按 PR 的并发组只能淘汰同一 PR 的旧运行，不能限制大量不同草稿。
- 本地：新增契约用例在修改前 2 失败 1 通过，修改后与现有浏览器、macOS、内核、健康度及区域检查共 33/33 通过。运行命令见下方。

## 执行者怎么用

| 场景 | 检查 |
| --- | --- |
| 草稿开单、重开、推送 | Code health 照跑。CI 和符合路径的 WebKit 标为 `Draft · deferred`，重任务不分配 runner。 |
| **自查准备完毕、仍是草稿** | **在最终推送之前**把标题加上 `[full-ci] ` 前缀；开单或下一次推送触发原有全套适用检查。已推完且没有后续代码变化的，可在自己的分支上补一条空提交触发并核验新 HEAD。 |
| 转为可审阅、非草稿开单、重开、再推送 | 不看标题，自动完整复验。合并前必须等本次实际运行完成，不能引用上次结果。 |
| main 推送、手动 WebKit | 仍按原路径与触发条件执行。 |

只改标题不会触发 CI，重跑旧事件也不会读取新标题。持续开发时可在下一次推送前去掉前缀。无需额外权限或新标签。前缀不会开放外部仓库 PR 的内核任务。
**灰色跳过不是自查通过。** 仍按 CONCURRENCY 4.3、ACCEPTANCE 先在草稿期完成本地门禁和带前缀的适用远端检查，再转可审阅。禁止用待分流、旧 SHA、取消或漏跑的结果代签。
本变更不会取消已经入队的历史任务。不要批量重跑；按合并顺序更新候选。不要在不同 PR 之间共用会取消其他分支的并发组。

## 核验

```sh
node --test --test-concurrency=1 tests/ci-draft-routing.test.cjs tests/ci-browser-setup.test.cjs tests/macos-ci-contract.test.cjs tests/macos-webkit-ci-hardening.test.mjs tests/core-manifest.test.mjs tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs
```

查看 PR 最新 SHA 对应的 Actions jobs：普通草稿应仅分配健康度任务；标题前缀草稿及正式 PR 上，按既有平台依赖、路径及同仓限制核对所有适用任务。若需回退，整单回退即可恢复原触发设置，不依赖仓库变量。

## 草稿阶段实测记录

- 初始提交 `07a57a052`：[CI](https://github.com/Cle0726/super-pinkie/actions/runs/49270585884) 的五个任务、[WebKit](https://github.com/Cle0726/super-pinkie/actions/runs/49270585680) 的一个任务全部 skipped，仍创建 [Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49270585855)，符合预期。这不是全量通过。
- 第二步：给 #1031 加全量前缀后推送本记录，验证同一草稿能按需进入既有全量流程。不得为验证而直接转为正式或合入。

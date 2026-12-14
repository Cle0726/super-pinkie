# C3 ★ 差异清单（五个老模式 + Metre 注入逐字对比）

采集：隔离状态目录（TMP/TEMP 指到 F:\tmp 下的临时目录，PINKIE_STATE_ROOT 由工具自己建），`origin/main` aa2924e5b（win/sp-sn-c3 基线）。跑完已删。

## 结论

1. 统一验收报的 exit 1 是**拿错了基线**：`--verify-baseline` 不带路径时默认读 `briefs/metre-roles-1118/legacy-inject-baseline.json`。这是 R0（11-19，提交 0f5d43d16 入库，内容采自原始 main `1d83ad3b6`）的**历史存档**，ACCEPTANCE.md 第 16 行规定「不更改，验收报告照列差异」。仓库里真正在用的回归基线是 `main-inject-baseline.json`（测试 `five legacy mode snapshots match the pinned main regression baseline` 用它），现在 `--verify-baseline briefs/metre-roles-1118/main-inject-baseline.json` exit 0（diffs 空，6 处只是 `~/.openclaw` 默认路径换成隔离目录）。
2. 对历史存档的 15 条样例 + 4 处工作区 + 3 类 Metre 差异，逐条核对：**全部是有意变化，没有回归**。验证方法：把存档样例文本做「先生/先生或老板→用户、去掉 4 类新增行、工作区路径行占位」后，和现在的文本逐行比，15 条残差都为空。
3. CI 的 `METRE_MAIN_REFERENCE`（cb7931c30）重采的 overallSha256 与现在完全相同（`249397c1…6a16`），Metre 三样例也逐字相同。
4. 本 PR 同时修了两个工具问题：默认基线改为 `main-inject-baseline.json`；Metre 三样例补上逐字对比（见下）。**没有改任何基线文件。**

## 差异来源（一共 5 类文本变化 + 3 类工作区变化 + Metre 工具快照）

| 代号 | 差异摘要 | 引入提交 / PR | 判定 |
|---|---|---|---|
| T1 | 注入文本里「先生 / 先生或老板」→「用户」（工作台、行为规则 1/3/4/9/10/12、App 指南、ask_user、技能说明等）；main 13 行、project 14、thinking 13、learning 33、unrestricted 2，样例 #3 各多 1 行（提示词里的回显） | 6538d7b13 `feat(services): backend lines and prompts drop 先生/老板`（11-17，PR #25） | 有意（去默认称呼，用户要求） |
| T2 | 新增【少走几步】段（5 行）：互不依赖的工具调用同一步发、命令合成一次 exec | 59db01bbb `feat(prompt): independent tool calls…`（11-17，PR #21）；后搬进 evidence-rules.mjs 为 4a5d27da0（M4 纯搬家，文本不变） | 有意 |
| T3 | 新增一条 pinkie_model_capability（调整已有模型能力和上限）说明，main/project/thinking/learning 各 1 行；unrestricted 没有 | 573eb777d `fix(model-setup)…`（11-18，PR #25） | 有意 |
| T4 | 新增一条「记忆要改、要并、要删，不只加」，main/project/thinking/learning 各 1 行 | a85a74491（PR #31 `fix(memory)`，11-19；此提交在本仓库是根提交，`git log -S` 只能指到它，PR 标题即来源） | 有意 |
| T5 | 工作区路径行 `当前项目/默认工作目录` / `当前模式自己的工作区`：存档里是 `C:\Users\34786\.openclaw\workspace-<模式>`，现在是隔离目录 | 不是内容变化；`profileNeutralSample` 已按设计忽略 | 非差异（环境） |

## 逐条清单

| 模式 | 样例 | 差异摘要 | 引入提交 / PR | 判定 | 建议 |
|---|---|---|---|---|---|
| main | #1 #2 #3 | T1 + T2 + T3 + T4（残差为空） | 见上 | 有意 | 以 main-inject-baseline 为准，历史存档不动 |
| project | #1 #2 #3 | T1 + T2 + T3 + T4（残差为空） | 见上 | 有意 | 同上 |
| thinking | #1 #2 #3 | T1 + T2 + T3 + T4（残差为空） | 见上 | 有意 | 同上 |
| learning | #1 #2 #3 | T1 + T2 + T3 + T4（残差为空） | 见上 | 有意 | 同上 |
| unrestricted | #1 #2 #3 | T1 + T2（残差为空；无 T3 / T4） | 见上 | 有意 | 同上 |
| main | 工作区 | SOUL.md 2822→2975 字：称呼规则改为「对方说过怎么叫就照叫，否则用『你』」 | 8ca06e147 `feat(personas): stop defaulting to 先生/老板`（11-17，PR #25） | 有意 | 同上 |
| project | 工作区 | SOUL.md 839→958（同上）；AGENTS.md 23220→23460（聊天里 chart 用法） | 8ca06e147（PR #25）；494c51442（11-25，PR #121，同 PR 已重采 main-inject-baseline 的 project / thinking） | 有意 | 同上 |
| thinking | 工作区 | SOUL.md 805→924；AGENTS.md 17413→17690 | 同 project | 有意 | 同上 |
| learning | 工作区 | SOUL.md 918→1046 | 8ca06e147（PR #25） | 有意 | 同上 |
| unrestricted | 工作区 | 无变化 | | 一致 | |
| 五个老模式 | 工具快照（pinkie_session_start / pinkie_mode_ask） | 无变化（toolSnapshotsSha256 全部相等） | | 一致 | |
| Metre | 样例 #1 #2 #3（相对原始 main 1d83ad3b6） | `【本轮：派发】` 一行扩成 Baton 派发说明；新增一行【少走几步】；三条样例彼此相同（Metre 注入不随提示词变） | Baton：22c698323（11-17，PR #22）；少走几步：59db01bbb（PR #21） | 有意 | Metre 基准见下 |
| Metre | 样例 #1 #2 #3（相对 99c3716a / a85a74491 / cb7931c30） | 逐字相同 | | 一致 | |
| Metre | 工作区 AGENTS.md | 5428→5333（PR #22）→5348（#29 的 e4a28ec02 / 0f5d43d16）；SOUL / IDENTITY 不变 | PR #22、#29 | 有意 | |
| Metre | metreToolsBefore（存档里的「改动前」工具快照，metreRoles 关闭时的形状） | 现在默认开启时 pinkie_session_start / pinkie_mode_ask 多 `role`、`of`，`mode` 不再必填 | 0f5d43d16 / e4a28ec02 / 9b5453b3d（PR #29 Metre role agent） | 有意；该快照本来就只与「关闭 metreRoles」比，由 tests/metre-roles.test.mjs 的 R1-11 逐字断言 | 不要拿它和默认开启状态比 |

统计：有意 12 处（5 模式样例组 + 4 工作区 + Metre 样例 / 工作区 / 工具各 1）、回归 0 处、不确定 0 处。T5（路径）不计。

## Metre 三样例逐字对比（本 PR 新增）

- `collectBaseline()` 现在对 Metre 也跑 3 条样例，写进基线的 `metre` 字段（含 workspace、工具快照、3 条样例全文和 sha256）和 `metreSha256`；**`overallSha256` 算法不变**（仍只算五个老模式），所以已归档的基线继续有效。
- `verifyBaseline(path, {requireMetre})` 对 Metre 用和老模式同一套逐条比较（sha256，不一致再试路径中性化 / 分隔符中性化）。老基线没有 `metre` 字段时：默认只报 `metreChecked: false`，加 `--require-metre`（或 `requireMetre: true`）才算失败。
- 新测试 `C3 Metre three samples are recorded and verified verbatim`（tests/metre-roles.test.mjs）：改样例 #2 的一个词，必须只报 `metre sample #2`；缺 `metre` 字段在 `requireMetre` 下必须失败。
- **Metre 的基准取哪个提交**：Metre 在原始 main（1d83ad3b6）之后才有 Roles，没有「改动前」的逐字存档可比，也不该有。取 CI 钉住的 `METRE_MAIN_REFERENCE`（现为 cb7931c30，ci.yml 第 13 行）：CI 已经会对它跑 `--save-baseline` 再 `--verify-baseline`，用本 PR 的工具这一步会自动带上 Metre 三样例。cle-core 验收（C3 在 C.le. 这条路上）沿用 K2 的做法：同一隔离状态目录先后对 origin/main、K2 默认、`PINKIE_CORE=cle` 各 `--save-baseline` 一次，用 `--verify-baseline <main 那份> --require-metre` 比。
- 已确认的事实：cb7931c30 / a85a74491 / 99c3716a3 三个提交采出的 Metre 样例与现在逐字相同；同一进程重复采集两次 JSON 逐字相同（确定性）。

## 命令

以下 Bash 示例复现固定版本，不随 `main` 漂移。准备两个干净的隔离产品仓检出：在 [super-pinkie `17fe08c0`](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/tools/metre/inject-inventory.mjs#L320-L335) 根目录执行，先把 `C3_REF` 设为 [同仓固定参考树 `cb7931c3`](https://github.com/Cle0726/super-pinkie/tree/cb7931c30ef82b7ac591bec456bd0c2bb7ee048f) 的绝对路径。配对的 [cle-core `f0641f81`](https://github.com/Cle0726/cle-core/tree/f0641f817d9a760615dbfc4d5b42944f1e26e395) 只标明复核时点，不是采集源；这组命令不验证内核或 C7。

**不要省略输出路径。** 本版 `--verify-baseline` 省略路径时读 `main-inject-baseline.json`，但 `--save-baseline` 省略路径仍会写 `legacy-inject-baseline.json`。两份归档都不要覆盖。五个老模式的归档只作历史对照，**不是六模式复现的前置条件**。单列归档退出码，非零也继续；整段退出码不代表旧档通过。参考树采集失败时停止，不复用旧输出。

```bash
(
  set -eu
  : "${C3_REF:?请先设置独立参考检出的路径}"
  test "$(git rev-parse HEAD)" = 17fe08c00d49b388a9d144aaf3c8fec5febaac88
  test "$(git -C "$C3_REF" rev-parse HEAD)" = cb7931c30ef82b7ac591bec456bd0c2bb7ee048f
  for dir in . "$C3_REF"; do
    state=$(git --no-optional-locks -C "$dir" status --porcelain --untracked-files=all)
    test -z "$state"
  done
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/pinkie-c3.XXXXXXXX")
  printf '临时目录：%s\n' "$tmp"
  export HOME="$tmp" USERPROFILE="$tmp" TMPDIR="$tmp" TMP="$tmp" TEMP="$tmp"
  export PINKIE_STATE_ROOT="$tmp/metre-inv-baseline-state"
  unset PINKIE_INVENTORY_SOURCE_ROOT
  tool=tools/metre/inject-inventory.mjs

  # 1. 旧档只读对照，单独报告。
  archive_status=0
  node "$tool" --verify-baseline briefs/metre-roles-1118/main-inject-baseline.json || archive_status=$?
  printf '旧档对照 exit=%s（与下方严格对比独立）\n' "$archive_status"

  # 2. 仅从固定参考树采集到新临时文件，再用当前树严格核对含 Metre 的六模式。
  PINKIE_INVENTORY_SOURCE_ROOT="$C3_REF" node "$tool" --save-baseline "$tmp/main.json"
  node "$tool" --verify-baseline "$tmp/main.json" --require-metre
)
```

上文提到的 CI 对比与最后一行有区别。[产品 CI](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/.github/workflows/ci.yml#L300-L308) 通过 `PINKIE_METRE_MAIN_BASELINE` 传入临时文件，[回归测试](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/tests/metre-roles.test.mjs#L1085-L1089) 调用 `verifyBaseline` 时未显式要求 `requireMetre: true`。不要把该项通过当作严格命令已执行。

## 重定基线（不执行，需协调者点头）

全部差异都是有意变化，但**不建议动历史存档** `legacy-inject-baseline.json`（ACCEPTANCE 规定不改）。如果协调者希望仓库里也留一份带 Metre 三样例的固定基线，建议按 origin/main aa2924e5b（或当时的 main 头）在干净工作树里新增，而不是覆盖旧文件：

```
node tools/metre/inject-inventory.mjs --save-baseline briefs/metre-roles-1118/main-inject-baseline-metre.json
```

（只新增文件、不覆盖 `main-inject-baseline.json` / `legacy-inject-baseline.json`；`main-inject-baseline.json` 里的老模式 15 条已经与现在逐字一致，不需要重采。）建议按以上提交重定基线，需协调者点头。

# N6 · 注入删除清单（linux 线，批 1 · Draft）

> 依据 K6-delete-ledger.md（N4）。本线只删总账判定“是”的模块；不升 core-manifest（仍为 cle-core-v2027.1.1）；等 cle-core 2027.1.2 切版后再转 Ready。
> 与 #875（win/k6-remove-injections-batch1）内容相同、独立分支，互不推送。#885 只改总账 shot/markdown-preview 两行，本 PR 不改总账。

## 本批删除（2 块）

| 模块 | 删除内容 | cle-core 依据 |
|---|---|---|
| laolao-workspace-focus | .js/.css、head fragment 2 行、regions.json 条目、tests/workspace-focus.test.cjs | #145 已合 `2b8c67425` + #193 已合 `f11e5125b` |
| laolao-chat-usage | .js/.css、head fragment 2 行、regions.json 2 行、services/chat-usage/metrics.mjs、tests/chat-usage-ui.test.cjs、tests/chat-usage-line.test.mjs、qa-c6 用量按钮 SVG 一条 | #148 已合 `fb8925f3d` + #220 已合 `78c4bde08` |

棘轮同提交缩小：tools/health/baseline.json（injectionTotals 扣减）、exceptions.json（head 片段 237→233、regions.json 400→395，只降不升）。

## 最后删（不在本批）

| 模块 | 状态 | 依赖 |
|---|---|---|
| `laolao-quiet.js` | **最后删**；不迁、不特批，保留到最后整体删（协调者 #805 comment 7503305517）。第一批不删。 | 使用 `window.__pinkieQuiet` 的 11 个注入（rest、companion、laser-pointer、metre-engine、mode-transition-fx、whiteboard、party-entry、immersion、cle-stage、roundtable-entry、learning-library），以及 head fragment 里 33 个 `type=application/x-pinkie-legacy` 脚本 |

## 本批不删

其余模块按总账：65 项“否”（接线/读取方未清、无迁移 PR、第三方资产）与 150 项“否(待核实)”（缺接线与读取方证据，为下一批候选池）均不在本批。

## 转 Ready 前

1. cle-core 发 2027.1.2；2. 同 PR 升 core-manifest；3. pr-shots 碧琪模式截图（文件栏聚焦、用量行/合计胶囊/侧栏用量入口）；4. 再次确认 #885 / #875 状态，避免重复。

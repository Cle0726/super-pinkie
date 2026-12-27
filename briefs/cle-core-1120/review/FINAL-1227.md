# C.le. 内核计划 · 总验收（2026-12-27）

用户 12-27 要求：复查 K6，再验收整个内核计划，小问题直接改。

核对对象：super-pinkie `main@db5a2d7`，cle-core `main@ca2a806`，内核包 `cle-core-v2027.1.9`。
环境：云端 Linux，不是真机；没碰任何人的正式环境、18789 端口和 `~/.openclaw`（C4 本次不适用）。

## 结论

**验收做完：没发现要改方向的问题；下面几项是保留或等用户决定的，不记为通过。**

| 批 | 结论 | 本次重核 | 沿用以前记录 |
|---|---|---|---|
| K0 摸底 | 过 | 无 | `review/K0.md`（K0-4 由 #803 补齐） |
| K1 建仓库 | 过，K1-1★ 一项未满足 | 仓库仍是 `public`；首提交树 `f855f357…` 与记录的上游一致；LICENSE blob `ebaebf7c…`；CLAUDE.md 与 AGENTS.md 相同；内核包 sha256 与清单一致 | `review/K1.md` |
| K2 换内核 | 过 | 故意改错清单 sha256，`fetch-cle` 报 mismatch 退出 1；主线 `C.le. 内核` 任务绿 | `review/K2.md`、`review/K5.md` |
| K3 补丁进源码 | 过 | `pinkie-patches.json` 34 条；`patch-sync-table --fail-on-pending` 待同步 0；K3-2 反例用例在全量里通过 | K3-1★ 的改坏再测没有重做，见 `review/K3.md` |
| K4 显示名 | 过 | 包内 LICENSE `73571b25…`、THIRD_PARTY_NOTICES 在；`CLE Kk` 在内核源码只剩注释 | `review/K4.md` |
| K5 切换 | 按用户确认记为已完成（见下注） | 旧路（`mac-runtime`、`ui/runtime`）已删，留底分支在；`SYNC.md` 记录无待办；Mac #876 缺的逐 key diff 已在 12-23 用复现补上 | `review/K5.md`、`progress/K5-win.md`、`progress/K5-mac.md` |
| K6 界面进源码 | 已删部分过；**40 个保留项不算过** | 见下节 | `review/K6.md`、`progress/K6-delete-ledger.md` |
| K7 插件兼容 | 过 | 主线全量测试通过 | `review/K7.md` |
| K8 Metre | 代码部分过；**K8-2★ 免测** | 脱敏校验器 12/12 合成反例拦下、干净样例放过 | `review/K8.md`（用户 12-24 免真机测试） |

K5 注：用户 12-23 确认 K5 已完成；仓库记录里的试用 3 天没有另外的试用或免测记录，K5-3★ 不记为试用实测通过。

## 通用项（主线 `db5a2d7`，CI run 52074669617 的 `C.le. 内核` 任务）

同一次里 `portable-checks`、`macos-check`、`windows-build` 绿，`windows-checks` 红（见「发现的问题」）。

- Node 全量：5,481 项，5,407 过、0 失败、56 跳过、18 TODO。
- Python：2,191 项 OK（跳过 187，预期失败 14）。
- 视觉基线（3 次、差异 ≤0.1%）和 Metre 注入对比在同一任务里通过。
- `tests/visual/baseline/` 自 2026-11-21 建立后没有提交改过。真页面基线（`real-baseline/`）12-24、12-25 因界面改动重采过。
- 棘轮、区域负责表：本地另跑一遍，全过。
- C7★（`cle-core` CI 用碧琪最新 main 反向跑）：`ca2a806` 这次（run 52070174135）红，只挂上面那条中文语言包偶发用例（5,481 项挂 1）；前一次 `c02c6bcf5`（run 52062936829）绿。本 PR 合入后这条不该再挂。
- `known-failures.json` 现有 4 条（Linux 缺沙箱 2 条、笔记本 v2 未提交的工具 2 条）。

## K6 复查

- 删除总账和代码树一致：保留 40 个（6 保护 + 34 保留），逐个对得上；总账列为已删的 280 个文件都不在树里。
- 产品代码里没有还在运行时读取已删文件的地方，剩下的提及是注释；`laolao-head.fragment.html` 引用的文件都在。
- `tools/pr-shots/`、`tools/study-desk*` 里有几个一次性脚本仍写着已删文件名，不参与打包和运行，没改。
- 删除总账写着「合后 main CI 仍待结果」：`99d5dab` 那次是 `portable-checks` 超过 45 分钟超时；紧接着的 `8581d14`（含 #1320）五个任务全绿。超时上限已由 #1331 放宽。
- 逐块新旧像素对比本次没有重做，沿用各批 PR 的记录。

## 发现的问题

| 严重程度 | 位置 | 现象 | 处理 |
|---|---|---|---|
| 低 | `tests/helpers/native-phrases.mjs` | 中文语言包异步装载，助手不等它，`color-mode-light-phrase` 第一个用例偶发失败（run 52066715839） | 本 PR 修，带复发测试；只加测试时 CI 红（5,475 项里只挂这一条，读到 `Color mode: Dark`） |
| 低 | `tests/artifacts-closed-library-preview-real.test.mjs` | 键盘打开卡片偶发超时（主线 Windows run 52074669617 的 820 夜间、本 PR Linux run 52098107409 的 1280 白天）。按代码推断：作品库打开时用 0ms 定时器把焦点放到搜索框，定时器晚到就把焦点从卡片抢走 | 本 PR 修（先等搜索框拿到焦点再按卡片）；本地没浏览器，没复现过 |
| 低 | 全量门禁的 `--test-force-exit` | 报告的用例总数每次不同（5,461–5,481）。本地在并发下复现：同一个文件 60 次里有 23 次少报结果。造了一条必挂用例试 288 次，退出码都是 1，没见假绿 | 没改（去掉这个参数会重新出现挂住不退的问题），建议另立一项查 |
| 低 | `windows-checks`（主线 run 52074669617） | `db5a2d7` 上 2 个测试挂：热点 H8 读资源报 `net::ERR_NO_BUFFER_SPACE`（机器网络缓冲用尽）；作品库 820 夜间键盘用例等待超时（原因见上一行）。同一测试在此前 4 次 Windows 任务里都过 | 没改代码。本 PR 的 Windows 任务（run 52089812357，5,482 项挂 3）也红，但换了 3 条：两条同样报 `ERR_NO_BUFFER_SPACE`，一条学习台对话用例超时。B55 已有网络诊断，建议接着那条线查 |

## 还差的（要用户决定，本次没动）

1. K1-1★：`cle-core` 改回私有（用户 12-04 定的是全部收尾时再转）。
2. K6 保留项里要看图拍板的：#891、#1025、cle-core#755、cle-core#1457。
3. 给用户发版（打 `v*` tag）：最新正式版仍是 `v2.5.57`，内核锁在主线上的 2027.1.9 还没发给用户。

## 复现命令

```bash
node tools/core/manifest.mjs info --core cle
node tools/cle/patch-sync-table.mjs --manifest <解包目录>/package/pinkie-patches.json --fail-on-pending
node --test tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs
```

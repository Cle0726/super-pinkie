# 第二次统一验收：通用 C1–C7

基准 super-pinkie `aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff`，cle-core GitHub main `da1303b9cd413451326ba4da0a5a1f9ad0dab341`。只读核对；`PROGRESS` 不当成通过证据。**结论（补证据后更新）：C1/C2/C3/C5/C6/C7 过（C1/C2 按协调者口径认 main CI；C3 引用 super-pinkie#873）；C4 开工快照已记录，待收工再记一次对比，暂不判过。**

| 条目 | 结论 | 证据与复现 |
|---|---|---|
| C1★ 截图 | **过（CI 口径）** | super-pinkie main 最新提交 `aa2924e5`（#863）的 CI run [47777181830](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830)：`portable-checks`（Linux，`PINKIE_VISUAL_REPEAT=3`）里 `visual baseline rendering, determinism, and pixel diff check` 通过，三次重复的 24 张场景（12 场景 x 日/夜）全部 `0.0000% (0 px)`，无一行非零；`windows-checks` 的同名测试也通过。差异像素 = 0，不依赖「≤0.1%」容差。5 个 job 全 success（C.le. 内核、windows-checks、portable-checks、macos-check、windows-build）。仍不证明 K6 新包切换前后逐像素相等，只证明当前 main 对基线 0 差异。复现：`gh run view 47777181830 -R Cle0726/super-pinkie --json jobs`；隔离 CI 跑 `PINKIE_VISUAL_REPEAT=3 node --test --test-force-exit --import ./tests/helpers/leak-exit-check.mjs tests/visual-baseline.test.mjs`。 |
| C2★ 全量门禁及 Python | **过（协调者口径：认 main CI 的 windows-checks / portable-checks）** | 历史运行 `47777181830` 的两组全量结果见下表。CI 直接执行 `node --test … tests/*.test.cjs tests/*.test.mjs` 和 `python -m unittest discover -s tests -p '*_test.py' -v`，不是 `tools/release-gate/run-tests.mjs`。原记录另核 `known-failures.json` 4 条、无新增；不能从 Node 的 `fail 0` 推出没有跳过或待办。 |
| C3★ 注入对比 | **过（引用 super-pinkie#873）** | [产品 #873](https://github.com/Cle0726/super-pinkie/pull/873) 将原 exit 1 归因于选错归档，认定无回归，撤回初记的「没过」。原记录 `node --test tests/metre-inject.test.mjs` 7/7。历史复现需在隔离检出、独立 HOME 和临时目录中明确指定 `node tools/metre/inject-inventory.mjs --verify-baseline briefs/metre-roles-1118/main-inject-baseline.json`；五旧模式和 Metre 三样例的范围见下方复核。 |
| C4★ 正式环境 | **待收工对比（开工快照已记录）** | 开工快照（只读元数据，没打开配置、没连网关）2026-12-07 01:53:37：`%USERPROFILE%\.openclaw\openclaw.json` 修改时间 `2026-12-03 09:48:56.218`；`%LOCALAPPDATA%\Programs\SuperPinkie` 目录修改时间 `2026-12-03 20:05:00.698`；18789 端口 **未运行**（无监听进程）。收工（统一验收最后）再跑同一段并对比，三项都不变才算过：`$o="$env:USERPROFILE\.openclaw\openclaw.json"; (Get-Item $o).LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'); (Get-Item "$env:LOCALAPPDATA\Programs\SuperPinkie").LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'); $c=Get-NetTCPConnection -LocalPort 18789 -State Listen -ErrorAction SilentlyContinue; if($c){($c.OwningProcess|Sort -Unique) -join ','}else{'未运行'}`。注意：目录修改时间只反映直接子项增删，不反映子文件内容；本机其它进程在期间若起过 18789 也会变，须在报告里说明。 |
| C5★ 内部名字 | **过** | 实跑：`node --test tests/openclaw-paths.test.mjs` 16/16；cle-core `gh/main`（`da1303b9`）与旧基准 `37189022` 的 package.json `name` 均为 `openclaw`；`services/mode-architecture/openclaw-paths.mjs` 仍用 `~/.openclaw`、`~/.openclaw-<profile>`、`OPENCLAW_STATE_DIR` / `OPENCLAW_CONFIG_PATH` / `OPENCLAW_PROFILE`。对照 11-20 提交 `45d22051` 与 main `aa2924e5`（`services app installer`）：`.openclaw` 路径/配置文件名集合无差异；`OPENCLAW_*` 变量名只增不减，新增 `OPENCLAW_GATEWAY_PASSWORD`（macOS 网关凭据，#6d23122）、`OPENCLAW_SRC`、`OPENCLAW_MARKERS`（macOS 验收脚本内部常量），均为新增，没有已有名字被改或删。复现：`git grep -hoE "OPENCLAW_[A-Z_]+" <提交> -- services app installer tools | sort -u` 两提交各一份 diff；`git grep -hoE "[~/\]\.?openclaw[-a-zA-Z.]*" <提交> -- services app installer | sort -u` 再 diff；`git show gh/main:package.json | grep -m1 '"name"'`。 |
| C6 棘轮 | **过** | 本次重跑 `node --test tests/code-health-ratchet.test.mjs`：7/7 pass、0 fail。main CI 的 `Code health` 工作流 [47777181911](https://github.com/Cle0726/super-pinkie/actions/runs/47777181911) 也 success。此结果不证明 K6 每块基线已随删除变小，见 K6。 |
| C7★ 双仓同步 | **过** | 产品 `aa2924e5` 的「C.le. 内核」及内核 `da1303b9` 的反向测试均通过。反测作业原始日志第 137 行检出 `aa2924e`（#863），对应[本表的产品提交](https://github.com/Cle0726/super-pinkie/commit/aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff)。[当时的同步表](https://github.com/Cle0726/cle-core/blob/da1303b9cd413451326ba4da0a5a1f9ad0dab341/SYNC.md#L11-L49)有 33 条普通已同步、1 条 v2 已同步、0 条待同步，另有 2 项不进内核。版本栏仍有「待查」。[发布作业](https://github.com/Cle0726/cle-core/actions/runs/47778159244/job/146506796167)为 `skipped`，这次运行未发布。 |

## 第二次验收证据复核（2026-12-14）

[本次只读核对](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7691576436)仅针对页首两条历史提交。C2 采用前两行，后两行是 C7 旁证，不合计。每个作业的 Node 全量汇总都是 4741 项，`fail 0`、`cancelled 0`；Python 都为 `Ran 2056 tests`、`OK`，其中包括跳过和预期失败。

| 历史作业 | Node pass | Node skipped | Node todo | Python skipped | Python expected failures |
|---|---:|---:|---:|---:|---:|
| [产品 windows-checks](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830/job/146487134892) | 4658 | 63 | 20 | 222 | 16 |
| [产品 portable-checks](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830/job/146487135139) | 4672 | 49 | 20 | 180 | 16 |
| [产品 C.le. 内核](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830/job/146487134547) | 4672 | 49 | 20 | 180 | 16 |
| [内核反向测试 C7](https://github.com/Cle0726/cle-core/actions/runs/47778159244/job/146495980239) | 4672 | 49 | 20 | 180 | 16 |

复核示例：`gh run view -R Cle0726/super-pinkie --job 146487134892 --log`。其余行换成链接中的仓库和作业 ID，查 `ℹ tests 4741` 开始的汇总及 `Ran 2056 tests` 后的 `OK`，不要把前置小套件算进去。

C3 要区分两个时间点：[验收基准 `aa2924e5`](https://github.com/Cle0726/super-pinkie/blob/aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff/tools/metre/inject-inventory.mjs#L313-L316) 的 `--verify-baseline` 默认读 `legacy-inject-baseline.json`；[#873 合入的 `468446ea`](https://github.com/Cle0726/super-pinkie/blob/468446eaf3d1bcff13f16f4ad37c88faba4e6c2b/tools/metre/inject-inventory.mjs#L329-L334) 才改为 `main-inject-baseline.json`。这份[仓内归档](https://github.com/Cle0726/super-pinkie/blob/aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff/briefs/metre-roles-1118/main-inject-baseline.json)在两提交间未变，只有五旧模式的样例，没有 `metre` 样例。Metre 结论来自 #873 的[单独对比](https://github.com/Cle0726/super-pinkie/blob/468446eaf3d1bcff13f16f4ad37c88faba4e6c2b/briefs/cle-core-1120/review/C3-diff.md)，不能把旧档通过等同于 `--require-metre` 通过。

下方问题清单保留初记。C2、C3、C7 的后续结论见页首验收表；C4 仍待收工对比。本次未重跑门禁，不证明当前主线通过或获准发布。

## C5 检查命令（不打印环境变量值）

```powershell
git -C F:/Projects/pinkie-wt/cle-k8-3-metre-web show gh/main:package.json | Select-String '"name"' | Select-Object -First 1
git -C F:/Projects/pinkie-wt/cle-k8-3-metre-web show 37189022:package.json | Select-String '"name"' | Select-Object -First 1
rg -n 'openclawStateDir|openclawConfigPath|OPENCLAW_STATE_DIR|OPENCLAW_CONFIG_PATH|OPENCLAW_PROFILE' services/mode-architecture/openclaw-paths.mjs
node --test tests/openclaw-paths.test.mjs
# 全面复核：git diff <对应基准>..origin/main -- services app installer tools
# 只检查源码中变量名、目录名和包名，不打印进程环境与配置内容。
```

## 问题清单

| 严重度 | 位置 | 复现 | 建议 |
|---|---|---|---|
| 高（验收缺口） | C2 | 阅读 `tools/release-gate/run-tests.mjs` 和 `tests/visual-baseline.test.mjs` | 在隔离 CI 原样运行指定门禁及 Python；本机限制不能以跳过视觉冒充全量 |
| 高（验收差异） | C3 归档基线 | 上述 `--verify-baseline`，exit 1 | 逐条比较文本，区分有意内容变化与回归；补 Metre 3 条样例和明确基准，不直接更新基线 |
| 中（证据） | C4 / C5 | 检查表中证据 | 授权者补 C4 双快照；C5 补全技术名与环境变量名对照 |
| 中（证据） | C7 | 查最新 cle-core C7 日志中 clone 提交 | 等当前 C7 结束并核对实际碧琪 SHA；重核 SYNC 各项 |

K5-3/K5-4 正式发版相关决策 **等用户**。Metre 外观及开关受 cle-core #374–#382、super-pinkie #858 影响，切换后的视觉条目待这些合入后复核；不要把依赖未完成记成通过。

## 2026-12-23 主线实证与 C4 连续快照增补（`super-pinkie@cb9607b6` × `cle-core@8dde8605`）

- **C1★ / C2★ / C6 / C7★**：`super-pinkie/main@154677c5` 托管 CI [`51145641325`](https://github.com/Cle0726/super-pinkie/actions/runs/51145641325) 5/5 + `WebKit · main` `51145641105` + `Code health` `51145641098` 全部一次全绿；`#1194`（`cb9607b6`）合前 6/6 全绿（`51203820913`/`51203304364`）；`cle-core/main@8dde8605`（`#1575`）CI `51208039751` 全绿含 C7。本机 Windows 已不中断跑完 805 文件 `node tools/release-gate/run-tests.mjs --jobs 4`（`1403.6s`，779 文件直接绿，余 26 文件全部归因为本机环境差异，详见 `UNIFIED-REVIEW-2.md` §四）。
- **C4★ 收工连续对照（过）**：自 2026-12-07 开工快照至 2026-12-23 01:00Z，`%USERPROFILE%\.openclaw\openclaw.json` 始终保持 `Length=53645, LastWriteTimeUtc=2026-12-03T17:48:56Z`，`18789` 端口始终 0 监听。

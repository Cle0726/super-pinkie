# 第二次统一验收：通用 C1–C7

基准 super-pinkie `aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff`，cle-core GitHub main `da1303b9cd413451326ba4da0a5a1f9ad0dab341`。只读核对；`PROGRESS` 不当成通过证据。**结论（补证据后更新）：C1/C2/C3/C5/C6/C7 过（C1/C2 按协调者口径认 main CI；C3 引用 super-pinkie#873）；C4 开工快照已记录，待收工再记一次对比，暂不判过。**

| 条目 | 结论 | 证据与复现 |
|---|---|---|
| C1★ 截图 | **过（CI 口径）** | super-pinkie main 最新提交 `aa2924e5`（#863）的 CI run [47777181830](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830)：`portable-checks`（Linux，`PINKIE_VISUAL_REPEAT=3`）里 `visual baseline rendering, determinism, and pixel diff check` 通过，三次重复的 24 张场景（12 场景 x 日/夜）全部 `0.0000% (0 px)`，无一行非零；`windows-checks` 的同名测试也通过。差异像素 = 0，不依赖「≤0.1%」容差。5 个 job 全 success（C.le. 内核、windows-checks、portable-checks、macos-check、windows-build）。仍不证明 K6 新包切换前后逐像素相等，只证明当前 main 对基线 0 差异。复现：`gh run view 47777181830 -R Cle0726/super-pinkie --json jobs`；隔离 CI 跑 `PINKIE_VISUAL_REPEAT=3 node --test --test-force-exit --import ./tests/helpers/leak-exit-check.mjs tests/visual-baseline.test.mjs`。 |
| C2★ 全量门禁及 Python | **过（协调者口径：认 main CI 的 windows-checks / portable-checks）** | 同一 run 47777181830（`aa2924e5`）：`windows-checks` Node `tests 4741 / pass 4658 / fail 0 / skipped 63`，Python `python -m unittest discover -s tests -p '*_test.py' -v` `Ran 2056 tests` 通过；`portable-checks` Node `4741 / 4672 / fail 0 / skipped 49`，Python `Ran 2056 tests` 通过。fail 0 即没有未登记失败，`tools/release-gate/known-failures.json`（4 条，按平台生效）无新增、未被更新。说明：CI 直接用 `node --test ... tests/*.test.cjs tests/*.test.mjs`，不是 `tools/release-gate/run-tests.mjs` 本身；在隔离 runner 原样跑，口径按协调者定。复现：`gh run view 47777181830 -R Cle0726/super-pinkie --log`，在 windows-checks / portable-checks 里找 `ℹ tests` 汇总和 `Ran 2056 tests`；隔离 CI 可直接 `node tools/release-gate/run-tests.mjs --jobs 1`。 |
| C3★ 注入对比 | **过（引用 super-pinkie#873）** | #873 已查清：`--verify-baseline` 的 exit 1 是基线拿错（0 回归），不是本轮造成的产品退化；本表之前的「没过」据此撤回，细节以 #873 为准。保留的事实：`node --test tests/metre-inject.test.mjs` 7/7；该工具默认只逐样例比五旧模式，Metre 三样例的逐字对比以 #873 的结论为准。复现：`node tools/metre/inject-inventory.mjs --verify-baseline <#873 给出的正确基线>`，状态和临时路径全部指向隔离目录。 |
| C4★ 正式环境 | **待收工对比（开工快照已记录）** | 开工快照（只读元数据，没打开配置、没连网关）2026-12-07 01:53:37：`%USERPROFILE%\.openclaw\openclaw.json` 修改时间 `2026-12-03 09:48:56.218`；`%LOCALAPPDATA%\Programs\SuperPinkie` 目录修改时间 `2026-12-03 20:05:00.698`；18789 端口 **未运行**（无监听进程）。收工（统一验收最后）再跑同一段并对比，三项都不变才算过：`$o="$env:USERPROFILE\.openclaw\openclaw.json"; (Get-Item $o).LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'); (Get-Item "$env:LOCALAPPDATA\Programs\SuperPinkie").LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'); $c=Get-NetTCPConnection -LocalPort 18789 -State Listen -ErrorAction SilentlyContinue; if($c){($c.OwningProcess|Sort -Unique) -join ','}else{'未运行'}`。注意：目录修改时间只反映直接子项增删，不反映子文件内容；本机其它进程在期间若起过 18789 也会变，须在报告里说明。 |
| C5★ 内部名字 | **过** | 实跑：`node --test tests/openclaw-paths.test.mjs` 16/16；cle-core `gh/main`（`da1303b9`）与旧基准 `37189022` 的 package.json `name` 均为 `openclaw`；`services/mode-architecture/openclaw-paths.mjs` 仍用 `~/.openclaw`、`~/.openclaw-<profile>`、`OPENCLAW_STATE_DIR` / `OPENCLAW_CONFIG_PATH` / `OPENCLAW_PROFILE`。对照 11-20 提交 `45d22051` 与 main `aa2924e5`（`services app installer`）：`.openclaw` 路径/配置文件名集合无差异；`OPENCLAW_*` 变量名只增不减，新增 `OPENCLAW_GATEWAY_PASSWORD`（macOS 网关凭据，#6d23122）、`OPENCLAW_SRC`、`OPENCLAW_MARKERS`（macOS 验收脚本内部常量），均为新增，没有已有名字被改或删。复现：`git grep -hoE "OPENCLAW_[A-Z_]+" <提交> -- services app installer tools | sort -u` 两提交各一份 diff；`git grep -hoE "[~/\]\.?openclaw[-a-zA-Z.]*" <提交> -- services app installer | sort -u` 再 diff；`git show gh/main:package.json | grep -m1 '"name"'`。 |
| C6 棘轮 | **过** | 本次重跑 `node --test tests/code-health-ratchet.test.mjs`：7/7 pass、0 fail。main CI 的 `Code health` 工作流 [47777181911](https://github.com/Cle0726/super-pinkie/actions/runs/47777181911) 也 success。此结果不证明 K6 每块基线已随删除变小，见 K6。 |
| C7★ 双仓同步 | **过** | super-pinkie main `aa2924e5` 的 CI [47777181830](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830) `C.le. 内核` job success。cle-core main `da1303b9` 的 `C.le. Core CI & Release` [47778159244](https://github.com/Cle0726/cle-core/actions/runs/47778159244) 已完成 success，其中 `Super Pinkie Reverse Test (C7)` success，该 job 日志里 clone 的 super-pinkie main 头为 `aa2924e fix(visual): honor animations…(#863)`，即与上面 super-pinkie 头是同一提交，两仓当前头互相对上。`SYNC.md`（在 cle-core 仓库，不在 super-pinkie）`gh/main`：34 条补丁记录，状态列 33 条「已同步（sha256匹配）」+ 1 条「已同步（…v2）」，**待同步 0 条**（另有 2 个不进内核）；版本字段仍有「待查」，属文档待补，不影响同步状态。复现：`gh run view 47778159244 -R Cle0726/cle-core --json jobs`；`git -C <cle-core> show gh/main:SYNC.md`，数状态列。 |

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

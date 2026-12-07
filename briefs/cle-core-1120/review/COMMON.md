# 第二次统一验收：通用 C1–C7

基准 super-pinkie `aa2924e5b8e0a6c1da0eb9c5059760afcdc3d0ff`，cle-core GitHub main `da1303b9cd413451326ba4da0a5a1f9ad0dab341`。只读核对；`PROGRESS` 不当成通过证据。**结论：通用项尚不能通过**（C2/C3/C4/C5/C7 均存在未满足或未验证内容；C1 仅有 CI 旁证，未亲自重跑）。

| 条目 | 结论 | 证据与复现 |
|---|---|---|
| C1★ 截图 | **没测（个人重跑）；CI 旁证通过** | [main CI 47777181830](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830) 对基准 SHA 的 `portable-checks` 已 success，工作流该 job 包含 Linux 24 图、3 次重复和 ≤0.1% 比对；`C.le. 内核` job 亦 success。整条 CI 当时仍在跑。由于用户禁止本机整套截图，未亲自重跑；CI 成功不等于每张 0 像素，也不证明 K6 新包切换前后相等。复现：在隔离 CI `PINKIE_VISUAL_REPEAT=3 node --test --test-force-exit --import ./tests/helpers/leak-exit-check.mjs tests/visual-baseline.test.mjs`；`gh run view 47777181830 -R Cle0726/super-pinkie --json jobs`。 |
| C2★ 全量门禁及 Python | **没测，不算过** | 按要求检查了 `tools/release-gate/run-tests.mjs`：无排除视觉开关，会运行 `tests/visual-baseline.test.mjs` 整套 24 图，与本机不得跑整套截图的明确红线冲突，因此本机没有执行该命令，不能伪称通过。Python 全量也未跑。CI portable job 的 Node/Python 全量测试 success 是旁证，不是亲跑指定门禁。复核：在隔离 CI 直接运行 `node tools/release-gate/run-tests.mjs --jobs 1` 和 `python -m unittest discover -s tests -p '*_test.py'`；不得更新 known-failures。 |
| C3★ 注入对比 | **没过原始基线；Metre 三样例没测** | 隔离 F:/tmp 亲跑 `node tools/metre/inject-inventory.mjs --verify-baseline`，exit 1；五旧模式各 3 样例均 SHA 不匹配、4 模式 workspace 不匹配。归档基线与当前内容可能跨版本已变化，不能仅凭这一差异断言本轮造成产品退化。该基线工具默认只逐样例比较五旧模式；Metre 只采首条工具快照，未实现 Metre 三条逐字对比，不能说六模式都通过。`node --test tests/metre-inject.test.mjs` 7/7 通过，不等价逐字基线。复现 `node tools/metre/inject-inventory.mjs --verify-baseline briefs/metre-roles-1118/legacy-inject-baseline.json`，状态和临时路径先全部指向隔离目录。注意首次因隔离 home 目录不存在而注册失败，不作为结论；创建后重跑得到上述结果。 |
| C4★ 正式环境 | **没测，不算过** | 依用户不碰正式环境要求，未读取正式配置、安装目录时间或 18789 进程信息，因此没有规定的开工/收工双快照，不能证明两次一致；本次测试与临时数据仅使用 F:/tmp。复核须由获授权的人按验收条款记录时间与 PID，且不读配置内容、不连接网关；本报告不输出环境变量或密钥。 |
| C5★ 内部名字 | **部分核对，未完全通过** | `openclaw-paths.test.mjs` 在隔离 home 和无状态覆盖的条件 16/16 通过；cle-core `gh/main:package.json` 和旧基准 `37189022:package.json` 的 name 均为 `openclaw`。这是抽查，不等于所有环境变量名、技术名逐项与基准一致。先前显式指定隔离状态目录使一个测试断言路径失败，撤去覆盖并保持隔离 home 后 16/16；不可把第一次归咎产品。检查命令见下。 |
| C6 棘轮 | **过（当前计数未超过已登记基线）** | 隔离运行 `node --test tests/code-health-ratchet.test.mjs`：7/7、0 失败；其含每文件计数与收紧同步检查。此结果不证明 K6 每块的基线已随删除变小，见 K6。 |
| C7★ 双仓同步 | **没测完整当前组合** | [super-pinkie main CI 47777181830](https://github.com/Cle0726/super-pinkie/actions/runs/47777181830) 的 `C.le. 内核` job success。cle-core 最近已完成 run [47762429462](https://github.com/Cle0726/cle-core/actions/runs/47762429462) 的 `Super Pinkie Reverse Test (C7)` success；但该 run 核心 SHA `2578b7e7` 而非本次 `da1303b9`，也未核实其实际 checkout 的碧琪 SHA，不能证明对当前两仓头绿。新 run [47778159244](https://github.com/Cle0726/cle-core/actions/runs/47778159244) 当时 in_progress。`gh/main:SYNC.md` 有 34 条补丁记录，状态栏无待同步，历史版本字段仍多处「未发布/版本待查」；只证明文档待同步数，不证明记录实时准确。`git -C <cle-core> show gh/main:SYNC.md`；`gh run view 47778159244 -R Cle0726/cle-core --json jobs`，核查 C7 日志 checkout SHA 与两仓头后再判。 |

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

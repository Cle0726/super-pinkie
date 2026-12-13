# K8-0：T3 Code 官方发布包许可清单核验

## 接力卡（最后更新：2026-12-13 15:59 PST，Codex-Win-t3a7 @ Windows）

- 状态：进行中（所选资产的静态核验已记录，CI / C4 待处理）；只认领官方发布包许可信息的静态核验，不代表 K8-0 整体通过。
- 分支和 PR：`codex/k8-0-t3-release-license`，[草稿 PR #952](https://github.com/Cle0726/super-pinkie/pull/952)。认领：[共用待办 #805](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7682601860)。
- 已完成：确认本批从 `super-pinkie/main@2f64b8a8fe5d1ab6d97a8a6067550728207f7488` 建立独立工作区；检查 39 个开放 PR 的文件清单及 #805 最新留言，#865 的 178 个文件另按 REST 分页核对。未发现该证据文件的其他认领；#870 正修改 `T3-MAP.md`，本批不碰该文件。`services/mode-architecture/engines.mjs:19,27-30` 当前选用 `v0.1.11` 的平台专属 CLI 资产，后续必须区分 CLI 包和桌面 App 包。
- 正在做：两版 release 元数据、原始 `SHA256SUMS` 和 4 个 Win/Linux x64 CLI 包已下载并校验；两版 Windows ZIP 与 Linux tar.gz 的清单均已与附录 A 展开的 156 项对照，并只读核对选定许可文件。隔离配置失误详见下方，不能将通用 C4 判为通过。
- 下一步：静态结果和脚本快照已保存，等待 CI / 协调者处理 C4 证据限制；不得把本单改为自查通过或合并。其他平台、其他许可及三家真实运行仍未覆盖。
- 没推送的东西：无（以本提交为准）。
- 环境：工作区 `C:\Users\34786\.codex\worktrees\k8-0-t3-release-license\super-pinkie`；计划使用同一任务目录下的独立临时目录 `C:\Users\34786\.codex\worktrees\k8-0-t3-release-license\pinkie-k8-0-exec-t3a7`；不用测试端口；当前无本批后台进程。工作区附件工具当前不可用。
- 正在跑的长操作：无。下载与校验脚本 15:36:56 PST 退出 0；日志 `pinkie-k8-0-exec-t3a7\cli-checks.log`。`run-isolated-linux-stream.ps1` / `inspect-linux-stream.py` 在 15:55:40–15:55:43 PST 流式扫描 v0.1.11、15:56:43–15:56:46 PST 扫描 v0.1.13，均退出 0；结果与日志保存在任务目录。
- 踩过的坑：`gh pr view --json files` 对 #865 只返回 100 条，不能当作全量；已用 REST 分页核到 178 条。`C:\tmp` 创建隔离目录被拒绝，未创建文件；改用本任务目录。推送 `4e0067faa` 首次得到 `Empty reply from server`，查询远端确认未收到，再看 PR 留言后重试成功。**隔离配置失误**：首次只读 ZIP 目录时使用了与只读 `$HOME` 大小写不敏感冲突的 `$home`，赋值失败但命令继续，`New-Item -ItemType Directory -Force` 的参数因此包括已存在的用户主目录，子进程 HOME/USERPROFILE/APPDATA/LOCALAPPDATA 也指向该主目录而非预期目录。执行的是 `python -I -B` 只读列举已校验 ZIP 目录；没有启动 T3、没有有意读写 `.openclaw` / 已安装 App 或访问 18789。没有事前主目录元数据快照，不能证明没有任何元数据变化。后续使用 `$isolatedHome` 和 `$ErrorActionPreference = 'Stop'`，不重用该错误写法。
- 待用户决定：无。本批不执行或安装第三方程序、不登录账户、不访问正式数据和网关、不发布，不替法律审查作裁定。

## 范围与未完成项

- 依据：本项开始前，[`T3-LICENSES.md` §1.1](../T3-LICENSES.md) 和 [`T3-PORT-PLAN.md`](../T3-PORT-PLAN.md) 将两个官方版本的发布包许可清单列为尚未实际读取的事项。
- 拟核：两个版本分别对应的官方发布资产、发布方公布的 SHA-256、归档实际包含的许可清单和适用范围；保留无法核对的部分。
- 明确不覆盖：三家真实外部智能体的运行、认证与事件流；本批结果不能单独证明 K8-0 实跑或 K8-2 真实引擎验收通过。

## 发布元数据与资产校验

1. [`v0.1.11/SHA256SUMS`](https://github.com/pingdotgg/t3code/releases/download/v0.1.11/SHA256SUMS) 原始文件 SHA-256 为 `d5a8593b2fc4f81bc12d9589071b9b9a40f1e35d398b864740f124ce169bc65a`；[release API](https://api.github.com/repos/pingdotgg/t3code/releases/tags/v0.1.11) 的该资产 digest 与之相同。
2. [`v0.1.13/SHA256SUMS`](https://github.com/pingdotgg/t3code/releases/download/v0.1.13/SHA256SUMS) 原始文件 SHA-256 为 `79b81212bfe6c19e1997220e58f5c6216807e823d43bf49cf8824c0768ea9df6`；[release API](https://api.github.com/repos/pingdotgg/t3code/releases/tags/v0.1.13) 的该资产 digest 与之相同。
3. 两份清单各列 5 个平台 CLI 包，**不包含**桌面 `T3-Code-<版本>-x64.zip`。桌面 ZIP 的 GitHub API 另给 SHA-256 digest，但不能记作已通过 `SHA256SUMS`。校验文件和 API 同处发布渠道，此处核的是字节一致性，不声称验证了独立签名。
4. `v0.1.11` Linux x64 包 185,860,354 字节，SHA-256 `2b691c07f5bcb5adea4a863d5324aae7db21bd6d82280cec7787836dcaa013e1`；Windows x64 包 170,186,982 字节，SHA-256 `02c92be05c4007339119c39cfc7db06335ee17563dd17c4ada72bcc43cba9d34`。两项均与对应发布 `SHA256SUMS` 条目及 API 的资产 digest 一致。Windows ZIP 的 `client/third-party-licenses.json` 已解析并对照，见下节。
5. `v0.1.13` Linux x64 包 185,312,913 字节，SHA-256 `64e0f8446d3f618b157d4e5a0a6808ab3c8bf1a1b3e44eab3100e554be05e5d7`；Windows x64 包 170,018,815 字节，SHA-256 `691457b9fb0fec2de132a0da1e801997a79e9be9c148981d291c37bf6d312a3e`。两项与对应 `SHA256SUMS` 和 API digest 一致；两平台清单核验见下节。
6. **版本名相同不等于源码提交相同**：官方 [`v0.1.11` release](https://api.github.com/repos/pingdotgg/t3code/releases/tags/v0.1.11) 指向 `59651c1761f6c63e9b6056839067066968e6a406`；官方 [`v0.1.13` release](https://api.github.com/repos/pingdotgg/t3code/releases/tags/v0.1.13) 指向 `bc0f04da94f64b5e487c598761a43b4cf06b2ac9`（2026-11-26 19:04 UTC）。但 `T3-LICENSES.md` 第 0 节的静态摸底对象是 [`1cb7c46eac3a2914d613641f4b98c4669bef36b9`](https://github.com/pingdotgg/t3code/commit/1cb7c46eac3a2914d613641f4b98c4669bef36b9)（2026-11-28 02:02 UTC），虽写同为 0.1.13，它不是官方 v0.1.13 tag 的同一提交。对照缺项时必须把两者分开，不能假设锁文件与发布物完全一样。

## Windows x64 CLI 包内许可清单：结构核验

两次只读前都在新 shell 将 `HOME`、`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`TEMP`、`TMP` 和 `TMPDIR` 指向任务根下的专用目录，并逐一验证路径在该根目录内且不等于实际用户主目录；隔离根路径的祖先均检查过不是 reparse point。Python 以 `-I -B` 只打开 ZIP，不执行包内代码。

| 官方版本 | ZIP 内清单 | 字节数 | SHA-256 | 清单条目数 |
|---|---|---:|---|---:|
| v0.1.11 | `t3-0.1.11-win32-x64/client/third-party-licenses.json` | 1,057,831 | `05865ea32c14299113229e3c1348aef72e5c38931fc1f05e70ea44218d9392b1` | 466 |
| v0.1.13 | `t3-0.1.13-win32-x64/client/third-party-licenses.json` | 1,065,833 | `a452e39a6f493588b65f1f2bb67c405b32107e70cde75d1b576853f609951e8b` | 462 |

这些是清单对象 `entries` 的长度，不等同于已核实依赖包总数；其中两版的 `@anthropic-ai/claude-agent-sdk@0.3.321` 项自报 license 为 `SEE LICENSE IN README.md`，不据此判断授权范围或证明 README 原文已核。对附录待核项仅按清单名称和版本匹配，未逐一核实原始许可证。

本机可复核工件位于本卡所记临时目录（只记录 SHA-256，不把第三方许可证全文提交到本仓）：

- 只读检查器 `inspect-win-manifest.py`：`df70942149b3654571acdafc600e258a18b5aeae68ef9d43608eb7dea2b176f6`；隔离断言包装器 `run-isolated-win-manifest.ps1`：`e9e545aaea34477e0ac41a6ecbd6af848d92446387216ebed3afbb49da86fbc4`。
- 断言与输出日志 `isolation-0.1.11.log`：`3c1acfec6b0a2a84c3c7234e6f636208429825f7724db58985efa3c6b2fec1f3`；`isolation-0.1.13.log`：`8db732e757478d399a1ad9a3eed348f2afdf8e6dcde5819bafb6078f47a12851`。
- 资产下载核验脚本 `verify-cli-assets.ps1`：`ef9dbe54636d7880aa76c883ecc96d12f9feca9d25d01b22e67c6e0e90fd8dae`；`cli-checks.log`：`541a714b87849808c17056145f835c0f8d6239847c6975223e498ff87161639a`。

### 附录 A 的 156 项与 Windows 清单对照

将 `T3-LICENSES.md` 附录 A 的 `{a,b}` 组展开，特殊 npm 别名 `micromark-extension-math@(npm:micromark-extension-llm-math@3.1.0)` 同时按别名和真实包名匹配，得到 156 个不重复待核规格。只以清单里的**精确名称 + 版本**作为命中；有多个版本时只要有一个精确版本就归为精确命中。

| Windows x64 CLI 包内清单 | 名称和版本精确列出 | 同名但只有其他版本 | 名称未列 | 合计 |
|---|---:|---:|---:|---:|
| v0.1.11 | 79 | 5 | 72 | 156 |
| v0.1.13 | 81 | 3 | 72 | 156 |

“精确列出”只证明这份清单自报了该包名和版本；并不自动核实其原始许可证或可搬运性。“名称未列”只表示两份 Windows 清单中没有对应名称，不等于源码、其他平台或发布包中一定不存在；特别是源码快照 `1cb7c46e` 与官方 `v0.1.13` tag 并非同一提交。v0.1.13 中 3 个同名不同版本项分别是 `@effect/platform-node-shared`、`@effect/platform-node`、`effect`：附录为 `4.1.6`，清单列 `4.1.5`。

下表是清单字段，不是法律结论；它们的 `noticeText` 字段均非空，但目前没有证明该字段等于所指文件原文，也没有据此认定分发权限。

| 包 | v0.1.11 清单自报 | v0.1.13 清单自报 |
|---|---|---|
| `@anthropic-ai/claude-agent-sdk` | `0.3.321`，`SEE LICENSE IN README.md` | `0.3.321`，`SEE LICENSE IN README.md` |
| `@cursor/sdk` | `1.3.1`，`SEE LICENSE IN LICENSE.md` | `1.5.0`，`SEE LICENSE IN LICENSE.md` |
| `@muse-code/sdk` | `1.4.6`，`MIT` | `1.4.6`，`MIT` |
| `@pierre/diffs` | `1.7.0-beta.4`，`apache-2.0` | `1.7.0-beta.4`，`apache-2.0` |
| `@pierre/trees` | `1.0.0-beta.6`，`apache-2.0` | `1.0.0`，`apache-2.0` |

完整逐项机器可读报告 `win-coverage.json` 的 SHA-256 为 `fe8a5dca0d691200c8558cc34955c9d2c0419069628f8f9628c260d7970a41b9`；复核脚本 `compare-win-coverage.py` 为 `933a984c50c08e17a2cdb729594e7dd5885bc566d1ce72e1b1a816a336644a7e`，隔离断言包装器 `run-isolated-coverage.ps1` 为 `3202c9ec7af6466feae9e619766defba92bbf7e4af6d6d8be76646b59b86c6e9`，断言日志 `isolation-coverage.log` 为 `c93455aa70349653fb6d1d1dd8019bdc149637b7fe77e045e277091e2f99b650`。均保存在本卡所记临时目录。

### 重点包的指定 `node_modules` 路径

同样经过 7 项环境变量断言，仅只读匹配包的 `package.json`、`LICENSE*`、`README.md`，未运行或解压任何程序。`node_modules/@cursor/sdk/` 在两版 Windows CLI ZIP 中都有 `LICENSE.md`：均为 145 字节、SHA-256 `8d17330e28e36f8fef39ccc6facd4b7ddc2855313b679b394f0547dde44408c4`。两版 `package.json` 分别记录版本 1.3.1 / 1.5.0，license 均指向该文件；该文件内容和对应清单 `noticeText` 经 CRLF→LF 并去除首尾空白后相同。相同只说明两份文本一致，不判断授权权限。

另外，两个 ZIP 的 `node_modules/@anthropic-ai/claude-agent-sdk/`、`node_modules/@muse-code/sdk/`、`node_modules/@pierre/diffs/` 和 `node_modules/@pierre/trees/` 这些**精确前缀**均无成员，而清单有这些包的条目；不能把这个路径没有成员扩大成包一定不在构建或其他目录内。上述四个包的原始许可文件是否以其他方式被包含，本次尚未核实。

只读检查器 `inspect-sdk-files.py` SHA-256 `aeaef6a1a5213ed5747354aea79c9f1c84e02e2fffef97b7d27b7e992f251345`；隔离包装器 `run-isolated-sdk-files.ps1` 为 `513c396803a92788b25492fc6899c9a31365ad9b6fd5abeeeb44f450864c9e22`；断言日志 `isolation-sdk-files.log` 为 `a14172f7ef428e02b0d884977acc25c598e288a9e0915a90da1ec1f1cb4c7fc2`；逐文件摘要 `sdk-files.json` 为 `e0671f167eef06c2269f598d404c9ebf428d05e7e429ef8c4375191e091ce36b`。文件均保存在本卡的任务临时目录。

## Linux x64 CLI：流式只读核验

v0.1.11 的 tar.gz 先重新计算 SHA-256，与发布 `SHA256SUMS` 一致；随后 `tarfile` 使用 `r|gz` 顺序遍历 3,971 个条目，仅把选定清单、`libatomic` 许可及指定 SDK 许可文件读入内存，不整体解压、不执行任何包内程序。7 个隔离环境变量均在任务根内且不等于用户主目录。

- `client/third-party-licenses.json` 为 1,057,831 字节，SHA-256 `05865ea32c14299113229e3c1348aef72e5c38931fc1f05e70ea44218d9392b1`，与相同版本 Windows 清单的哈希和长度一致；466 条，附录对照 79 / 5 / 72。
- `lib/libatomic.so.1` 条目为 35,120 字节的常规文件；相邻 `lib/libatomic.so.1.LICENSE` 38,791 字节，SHA-256 `38caf6ac3faba8ede664f6942c2d766a4e768c8752c0eb8ca44d29e3e51d9182`，文件包含 GNU GPL 和 GCC Runtime Library Exception 的标题；本记录仅报告文件与文本特征，不裁定分发权利。
- `node_modules/@cursor/sdk` 为 1.3.1，所查 `LICENSE.md` SHA-256 与 Windows 对应文件相同，且与本清单 noticeText 经换行归一和去首尾空白后一致。Anthropic、Muse 和两个 Pierre 包的指定 `node_modules` 前缀无成员，不能由此推断其在其他位置不存在。
- 本机报告 `linux-stream-0.1.11.json` SHA-256 `5fa0e6580183e7e4428ac5d063ac534fdb7d9eef4721d63fda4364ac2e9f12e2`；7 项断言日志 `isolation-linux-0.1.11.log` 为 `a2e2ced9bba4a8bfbbb16b22cf27ef81e8a077585f1e0c989c90daa6a63c0681`。

v0.1.13 同法校验归档 SHA 并顺序遍历 3,951 条：

- `client/third-party-licenses.json` 1,065,833 字节，SHA-256 `a452e39a6f493588b65f1f2bb67c405b32107e70cde75d1b576853f609951e8b`，与同版 Windows 清单的哈希和长度一致；462 条，附录对照 81 / 3 / 72。除哈希外还逐项比较了 Windows / Linux 的精确、同名不同版本、名称未列三个规格集合，两个版本均一致。
- `lib/libatomic.so.1` 同为 35,120 字节常规文件；`lib/libatomic.so.1.LICENSE` 亦为 38,791 字节，SHA-256 与 v0.1.11 相同，包含相同两种标题，不由此作法律裁定。
- `node_modules/@cursor/sdk` 为 1.5.0，`LICENSE.md` 与 v0.1.11 同 SHA-256，并与本清单 noticeText 经相同归一后一致；其余四个重点包的指定路径同样无成员，不代表其他路径或构建中不存在。
- 本机报告 `linux-stream-0.1.13.json` SHA-256 `4768bed80c59b038575508e5c9723a2e3c8055e1b5aaeab3c55b49ad198927da`；断言日志 `isolation-linux-0.1.13.log` 为 `908be01262582933a204f0d84045bd124c89d6ead63fe94c658bda24707d9e1b`。流式检查器 `inspect-linux-stream.py` SHA-256 `502007d258d4ae6bd93a432b39b1cb149682fc48984776518008174ae173265a`；包装器 `run-isolated-linux-stream.ps1` 为 `3494d3906e0f36779381babd1adbfd6e5507b295e3c7f753d94f22cbee3202a1`。

## 隔离配置失误：留存记录（未作为 C4 通过证据）

首次列 ZIP 目录的命令如下。PowerShell 变量名不区分大小写，`$home` 就是只读的 `$HOME`；该赋值报错后因为当时没有设置错误即停，后续命令仍执行。工具返回总退出码 **0**，不代表隔离配置成功。

```powershell
$root='C:\Users\34786\.codex\worktrees\k8-0-t3-release-license\pinkie-k8-0-exec-t3a7'; $tmp=Join-Path $root 'tmp'; $home=Join-Path $root 'home'; New-Item -ItemType Directory -Path $tmp,$home -Force | Out-Null; $env:TEMP=$tmp; $env:TMP=$tmp; $env:TMPDIR=$tmp; $env:HOME=$home; $env:USERPROFILE=$home; $env:APPDATA=$home; $env:LOCALAPPDATA=$home; $env:PYTHONDONTWRITEBYTECODE='1'; $zip=Join-Path $root '0.1.11\t3-0.1.11-win32-x64.zip'; python -I -B -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); files=z.infolist(); targets=[f for f in files if any(k in f.filename.lower() for k in ('license','licence','notice'))]; print('entries=',len(files),'license_or_notice_names=',len(targets)); [print(f.filename, 'bytes=', f.file_size) for f in targets[:100]]; print('exact_manifest=',[f.filename for f in files if f.filename.lower().endswith('third-party-licenses.json')])" $zip; if($LASTEXITCODE -ne 0){throw 'ZIP listing failed'}
```

- 实际 `$HOME` 为已存在的 `C:\Users\34786`；`New-Item -ItemType Directory -Force` 的第二个参数指向该目录，未记录此前元数据，不能断言该目录元数据没有变化。任务临时根下的 `tmp` 已存在，而预期 `home` 未创建。上述 Python 代码只列指定 ZIP 中央目录，使用 `-I -B`，不运行 T3；没有有意读取或写入正式配置、App、`.openclaw` 或 18789，但不能据此证明系统或依赖没有间接影响。
- 工具输出的文字转录和原命令保存在临时目录 `zip-list-attempt-incident.txt`，SHA-256 `2f47f6b5e6184769e56c03bf640eb52a5110d94d22bd0cc72af42c6c79018903`；这是工具返回文本的副本，**不是**预先重定向获得的进程原始字节流。
- 协调者只读核对时，正式配置和 App 顶层时间戳与先前记录一致，18789 无监听；这些观察仍不足以证明全部间接影响，C4 不记通过。不得因本批只做文档就忽略该事件。

## 自查与当前状态

- 原始对照文档 `T3-LICENSES.md` 在基线 `2f64b8a8` 的 Git blob 为 `1fc205b940a75155cd62530c7980e8542078899e`，文件 SHA-256 为 `d281f39eefbf2900cfca0ded1bfe4586259a7871195624e72dc1ccf11e559d70`。
- 独立读取 `win-coverage.json` 复核两版均为 156 个无重复规格、三个分类互不重叠且精确命中项确实对应名称和版本；读取 `sdk-files.json` 复核两版 Cursor 文件哈希和归一比较结果，均通过。
- 下方 7 段脚本快照与本机实际运行的对应脚本经 CRLF→LF 归一后逐字一致；Windows / Linux 两版的 3 类规格集合与选定许可哈希另已复核，`git diff --check` 通过。以上只验证文档与本次取证数据，不替代产品全量测试。
- 本批未运行产品全量测试或真实外部引擎；PR CI 状态以当前提交的 GitHub 检查为准。C4 因上面的隔离配置失误仍不能记过；本单保持草稿，不自行合并。

## 跨机器复核说明（Windows）

以下脚本是本次实际运行脚本的文本副本，保留在这份接力记录中，避免只能依赖本机临时目录。先从仓库所记基线建立独立工作区；在该工作区的**同级**另建专用证据根（不得复用用户目录），布局为 `.../<任务>/super-pinkie/` 和 `.../<任务>/<证据根>/`。把下列脚本按标题中的文件名保存到证据根，准备 Python 3.10+ 与 GitHub CLI；不要执行 T3 发布包中的任何程序。手工复制时的换行差异可能改变脚本自身 SHA，核对以源码内容为准。

1. 在证据根下分别创建 `0.1.11`、`0.1.13` 子目录。各版 `gh api repos/pingdotgg/t3code/releases/tags/v<版本>` 的 JSON 保存为对应 `release.json`，`gh release download v<版本> --repo pingdotgg/t3code --pattern SHA256SUMS --dir <该版本目录>` 获取原始清单。
2. 运行 `verify-cli-assets.ps1`：它只下载清单所列的两个对应 x64 CLI 包，并检查大小、清单 SHA-256 与 API digest。脚本在本机检查 C/F 盘空间；其他 Windows 机器若无 F 盘，需按自身磁盘安全阈值修改检查，不得简单忽略空间不足。API 与清单同渠道，不构成独立签名验证。
3. 在新的 PowerShell 中运行 `run-isolated-coverage.ps1` 和 `run-isolated-sdk-files.ps1`。它们在调用 `python -I -B` 前分别验证 7 个隔离环境变量、拒绝用户主目录及 reparse point；报告若已存在会停下而不是覆盖。第一个脚本要求同级 `super-pinkie/briefs/cle-core-1120/T3-LICENSES.md` 是上述同一基线。
4. 检查 `win-coverage.json` 与 `sdk-files.json`：本次结果为 156 项展开，0.1.11 的精确 / 同名不同版本 / 名称未列 = 79 / 5 / 72，0.1.13 = 81 / 3 / 72；这些仅是清单对照，不是法律裁定或运行验收。不要因此将 C4 标为通过。

### verify-cli-assets.ps1

```powershell
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$log = Join-Path $root 'cli-checks.log'
function Write-Log([string]$message) {
  $line = '{0} {1}' -f (Get-Date -Format o), $message
  Write-Output $line
  Add-Content -LiteralPath $log -Value $line -Encoding utf8
}
try {
  foreach ($version in @('0.1.11', '0.1.13')) {
    if ((Get-PSDrive C).Free -lt 3.5GB -or (Get-PSDrive F).Free -lt 3GB) {
      throw 'Disk below safety threshold; no next download started'
    }
    $directory = Join-Path $root $version
    $release = Get-Content -LiteralPath (Join-Path $directory 'release.json') -Raw | ConvertFrom-Json
    if ($release.tag_name -cne "v$version") { throw "Unexpected release tag for $version" }
    $sums = Join-Path $directory 'SHA256SUMS'
    $sumAsset = @($release.assets | Where-Object { $_.name -ceq 'SHA256SUMS' })
    if ($sumAsset.Count -ne 1) { throw "Expected one SHA256SUMS asset for $version" }
    $sumDigest = (Get-FileHash -Algorithm SHA256 -LiteralPath $sums).Hash.ToLowerInvariant()
    if ($sumAsset[0].digest -cne "sha256:$sumDigest") { throw "SHA256SUMS digest mismatch for $version" }
    $linux = "t3-$version-linux-x64.tar.gz"
    $windows = "t3-$version-win32-x64.zip"
    Write-Log "Start $version CLI assets; SHA256SUMS asset digest verified: $sumDigest"
    & gh release download "v$version" --repo pingdotgg/t3code --pattern $linux --pattern $windows --dir $directory 2>&1 | ForEach-Object { Write-Log "gh: $_" }
    if ($LASTEXITCODE -ne 0) { throw "Download failed for $version (exit $LASTEXITCODE)" }
    foreach ($name in @($linux, $windows)) {
      $matches = @(Get-Content -LiteralPath $sums | Where-Object { $_ -cmatch ('^[0-9a-f]{64}  ' + [regex]::Escape($name) + '$') })
      if ($matches.Count -ne 1) { throw "Checksum entry not unique for $name" }
      $expected = $matches[0].Substring(0, 64)
      $asset = @($release.assets | Where-Object { $_.name -ceq $name })
      if ($asset.Count -ne 1 -or $asset[0].digest -cne "sha256:$expected") { throw "Release metadata mismatch for $name" }
      $path = Join-Path $directory $name
      $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
      $size = (Get-Item -LiteralPath $path).Length
      if ($actual -cne $expected -or $size -ne $asset[0].size) { throw "Digest or size mismatch for $name" }
      Write-Log "PASS $name bytes=$size sha256=$actual matches=SHA256SUMS,release-asset-digest"
    }
  }
  Write-Log 'All four listed CLI assets passed byte-integrity checks; no binary executed.'
} catch {
  Write-Log "FAILED $($_.Exception.Message)"
  exit 1
}
```


### compare-win-coverage.py

```python
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path


doc_path, archive11, archive13 = sys.argv[1:]
source = Path(doc_path).read_text(encoding="utf-8")
section = source.split("## 附录 A：", 1)[1].split("## 附录 B：", 1)[0]
block = section.split("```", 2)[1]


def expand_braces(token):
    match = re.search(r"\{([^{}]+)\}", token)
    if not match:
        return [token]
    return [
        expanded
        for option in match.group(1).split(",")
        for expanded in expand_braces(token[: match.start()] + option + token[match.end() :])
    ]


specs = []
for token in block.split():
    if token == "micromark-extension-math@(npm:micromark-extension-llm-math@3.1.0)":
        specs.append(
            {
                "spec": token,
                "candidates": [
                    ["micromark-extension-math", "3.1.0"],
                    ["micromark-extension-llm-math", "3.1.0"],
                ],
            }
        )
        continue
    for expanded in expand_braces(token):
        name, separator, version = expanded.rpartition("@")
        if not separator or not name or not re.fullmatch(r"[0-9][0-9A-Za-z.+-]*", version):
            raise ValueError(f"Could not parse appendix token {expanded!r}")
        specs.append({"spec": expanded, "candidates": [[name, version]]})

if len({item["spec"] for item in specs}) != len(specs):
    raise ValueError("Appendix produced duplicate specifications")

priority = {
    "@anthropic-ai/claude-agent-sdk",
    "@cursor/sdk",
    "@muse-code/sdk",
    "@pierre/diffs",
    "@pierre/trees",
    "effect",
    "ffi-rs",
    "node-pty",
    "playwright-core",
    "undici",
    "zod",
    "diff",
}


def entry_metadata(entry):
    notice = entry.get("noticeText")
    return {
        "name": entry.get("name"),
        "version": entry.get("version"),
        "kind": entry.get("kind"),
        "license": entry.get("license"),
        "bundles": entry.get("bundles"),
        "notice_nonempty": isinstance(notice, str) and bool(notice.strip()),
        "notice_sha256": hashlib.sha256(notice.encode("utf-8")).hexdigest()
        if isinstance(notice, str) and notice
        else None,
    }


result = {"appendix_specs_parsed": len(specs), "appendix_specs_documented": 156, "versions": {}}
for version, archive_path in (("0.1.11", archive11), ("0.1.13", archive13)):
    member = f"t3-{version}-win32-x64/client/third-party-licenses.json"
    with zipfile.ZipFile(archive_path) as archive:
        matches = [entry for entry in archive.infolist() if entry.filename == member]
        if len(matches) != 1 or matches[0].file_size > 20_000_000:
            raise ValueError(f"manifest absent, ambiguous, or over size limit: {version}")
        payload = archive.read(matches[0])
    manifest = json.loads(payload)
    entries = manifest.get("entries")
    if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
        raise ValueError(f"unexpected manifest structure: {version}")

    exact = []
    different_version = []
    missing_name = []
    for item in specs:
        candidate_pairs = {tuple(pair) for pair in item["candidates"]}
        candidate_names = {name for name, _ in candidate_pairs}
        exact_entries = [entry for entry in entries if (entry.get("name"), entry.get("version")) in candidate_pairs]
        same_name = [entry for entry in entries if entry.get("name") in candidate_names]
        record = {"spec": item["spec"]}
        if exact_entries:
            record["matches"] = [entry_metadata(entry) for entry in exact_entries]
            exact.append(record)
        elif same_name:
            record["matches"] = [entry_metadata(entry) for entry in same_name]
            different_version.append(record)
        else:
            missing_name.append(record)
    result["versions"][version] = {
        "manifest_sha256": hashlib.sha256(payload).hexdigest(),
        "entry_count": len(entries),
        "exact": exact,
        "same_name_different_version": different_version,
        "name_not_listed": missing_name,
        "priority_names": [entry_metadata(entry) for entry in entries if entry.get("name") in priority],
    }

print(json.dumps(result, ensure_ascii=False, indent=2))
```


### run-isolated-coverage.ps1

```powershell
$ErrorActionPreference = 'Stop'
$rootItem = Get-Item -LiteralPath $PSScriptRoot
$root = $rootItem.FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
$realHome = [IO.Path]::GetFullPath($HOME).TrimEnd([IO.Path]::DirectorySeparatorChar)
$prefix = $root + [IO.Path]::DirectorySeparatorChar
for ($ancestor = $rootItem; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
  if (($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "Reparse point on isolated root ancestry: $($ancestor.FullName)"
  }
}

$directories = @{}
foreach ($name in @('isolated-home', 'isolated-appdata', 'isolated-localappdata', 'tmp')) {
  $dir = Join-Path $root $name
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  $item = Get-Item -LiteralPath $dir
  if (-not $item.PSIsContainer -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
    throw "Not a plain directory: $dir"
  }
  $directories[$name] = $item.FullName
}

[Environment]::SetEnvironmentVariable('HOME', $directories['isolated-home'], 'Process')
[Environment]::SetEnvironmentVariable('USERPROFILE', $directories['isolated-home'], 'Process')
[Environment]::SetEnvironmentVariable('APPDATA', $directories['isolated-appdata'], 'Process')
[Environment]::SetEnvironmentVariable('LOCALAPPDATA', $directories['isolated-localappdata'], 'Process')
foreach ($name in @('TEMP', 'TMP', 'TMPDIR')) {
  [Environment]::SetEnvironmentVariable($name, $directories['tmp'], 'Process')
}
[Environment]::SetEnvironmentVariable('PYTHONDONTWRITEBYTECODE', '1', 'Process')

foreach ($name in @('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR')) {
  $value = [Environment]::GetEnvironmentVariable($name, 'Process')
  if ([string]::IsNullOrWhiteSpace($value)) { throw "$name is empty" }
  $actual = (Get-Item -LiteralPath $value).FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
  if ($actual.Equals($realHome, [StringComparison]::OrdinalIgnoreCase) -or
      -not $actual.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Isolation assertion failed for $name"
  }
  Write-Output "ISOLATION PASS $name=$actual"
}

$doc = Join-Path (Join-Path $rootItem.Parent.FullName 'super-pinkie') 'briefs\cle-core-1120\T3-LICENSES.md'
$zip11 = Join-Path $root '0.1.11\t3-0.1.11-win32-x64.zip'
$zip13 = Join-Path $root '0.1.13\t3-0.1.13-win32-x64.zip'
$report = Join-Path $root 'win-coverage.json'
foreach ($path in @($doc, $zip11, $zip13)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Expected source missing: $path" }
}
if (Test-Path -LiteralPath $report) { throw "Refusing to overwrite report: $report" }
& python -I -B (Join-Path $root 'compare-win-coverage.py') $doc $zip11 $zip13 | Set-Content -LiteralPath $report -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw "Read-only ZIP inspection failed: $LASTEXITCODE" }
$summary = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
Write-Output "REPORT $report"
Write-Output "APPENDIX parsed=$($summary.appendix_specs_parsed) documented=$($summary.appendix_specs_documented)"
foreach ($version in @('0.1.11', '0.1.13')) {
  $v = $summary.versions.$version
  Write-Output "v$version entries=$($v.entry_count) exact=$($v.exact.Count) same_name_different_version=$($v.same_name_different_version.Count) name_not_listed=$($v.name_not_listed.Count)"
}
```


### inspect-sdk-files.py

```python
import hashlib
import json
import sys
import zipfile


packages = (
    "@anthropic-ai/claude-agent-sdk",
    "@cursor/sdk",
    "@muse-code/sdk",
    "@pierre/diffs",
    "@pierre/trees",
)
filenames = ("package.json", "LICENSE", "LICENSE.md", "LICENSE.txt", "README.md")
result = {}
for version, archive_path in zip(("0.1.11", "0.1.13"), sys.argv[1:], strict=True):
    prefix = f"t3-{version}-win32-x64/"
    with zipfile.ZipFile(archive_path) as archive:
        infos = archive.infolist()
        manifest_path = prefix + "client/third-party-licenses.json"
        manifest_infos = [entry for entry in infos if entry.filename == manifest_path]
        if len(manifest_infos) != 1 or manifest_infos[0].file_size > 20_000_000:
            raise ValueError(f"invalid manifest in {version}")
        manifest = json.loads(archive.read(manifest_infos[0]))
        rows = []
        for package in packages:
            package_prefix = prefix + "node_modules/" + package + "/"
            children = [entry for entry in infos if entry.filename.startswith(package_prefix)]
            file_data = {}
            metadata = None
            for filename in filenames:
                matches = [entry for entry in infos if entry.filename == package_prefix + filename]
                if len(matches) > 1:
                    raise ValueError(f"duplicate member: {package_prefix + filename}")
                if not matches:
                    continue
                entry = matches[0]
                if entry.is_dir() or entry.file_size > 4_000_000:
                    raise ValueError(f"invalid metadata file: {entry.filename}")
                payload = archive.read(entry)
                file_data[filename] = payload
                if filename == "package.json":
                    metadata = json.loads(payload)
            pkg_version = metadata.get("version") if isinstance(metadata, dict) else None
            matching_entries = [
                entry
                for entry in manifest["entries"]
                if entry.get("name") == package and entry.get("version") == pkg_version
            ]
            notices = [entry.get("noticeText") for entry in matching_entries if isinstance(entry.get("noticeText"), str)]
            files = []
            for filename, payload in file_data.items():
                normalized = payload.decode("utf-8", errors="replace").replace("\r\n", "\n").strip()
                files.append(
                    {
                        "member": package_prefix + filename,
                        "bytes": len(payload),
                        "sha256": hashlib.sha256(payload).hexdigest(),
                        "matches_notice_after_newline_trim": any(
                            normalized == notice.replace("\r\n", "\n").strip() for notice in notices
                        ),
                    }
                )
            rows.append(
                {
                    "package": package,
                    "archive_members_under_package": len(children),
                    "package_json_name": metadata.get("name") if isinstance(metadata, dict) else None,
                    "package_json_version": pkg_version,
                    "package_json_license": metadata.get("license") if isinstance(metadata, dict) else None,
                    "manifest_matching_package_version": len(matching_entries),
                    "files": files,
                }
            )
    result[version] = rows
print(json.dumps(result, ensure_ascii=False, indent=2))
```


### run-isolated-sdk-files.ps1

```powershell
$ErrorActionPreference = 'Stop'
$rootItem = Get-Item -LiteralPath $PSScriptRoot
$root = $rootItem.FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
$realHome = [IO.Path]::GetFullPath($HOME).TrimEnd([IO.Path]::DirectorySeparatorChar)
$prefix = $root + [IO.Path]::DirectorySeparatorChar
for ($ancestor = $rootItem; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
  if (($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "Reparse point on isolated root ancestry: $($ancestor.FullName)"
  }
}

$directories = @{}
foreach ($name in @('isolated-home', 'isolated-appdata', 'isolated-localappdata', 'tmp')) {
  $dir = Join-Path $root $name
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  $item = Get-Item -LiteralPath $dir
  if (-not $item.PSIsContainer -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
    throw "Not a plain directory: $dir"
  }
  $directories[$name] = $item.FullName
}

[Environment]::SetEnvironmentVariable('HOME', $directories['isolated-home'], 'Process')
[Environment]::SetEnvironmentVariable('USERPROFILE', $directories['isolated-home'], 'Process')
[Environment]::SetEnvironmentVariable('APPDATA', $directories['isolated-appdata'], 'Process')
[Environment]::SetEnvironmentVariable('LOCALAPPDATA', $directories['isolated-localappdata'], 'Process')
foreach ($name in @('TEMP', 'TMP', 'TMPDIR')) {
  [Environment]::SetEnvironmentVariable($name, $directories['tmp'], 'Process')
}
[Environment]::SetEnvironmentVariable('PYTHONDONTWRITEBYTECODE', '1', 'Process')

foreach ($name in @('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR')) {
  $value = [Environment]::GetEnvironmentVariable($name, 'Process')
  if ([string]::IsNullOrWhiteSpace($value)) { throw "$name is empty" }
  $actual = (Get-Item -LiteralPath $value).FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
  if ($actual.Equals($realHome, [StringComparison]::OrdinalIgnoreCase) -or
      -not $actual.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Isolation assertion failed for $name"
  }
  Write-Output "ISOLATION PASS $name=$actual"
}

$zip11 = Join-Path $root '0.1.11\t3-0.1.11-win32-x64.zip'
$zip13 = Join-Path $root '0.1.13\t3-0.1.13-win32-x64.zip'
$report = Join-Path $root 'sdk-files.json'
foreach ($path in @($zip11, $zip13)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Expected ZIP missing: $path" }
}
if (Test-Path -LiteralPath $report) { throw "Refusing to overwrite report: $report" }
& python -I -B (Join-Path $root 'inspect-sdk-files.py') $zip11 $zip13 | Set-Content -LiteralPath $report -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw "Read-only ZIP inspection failed: $LASTEXITCODE" }
Write-Output "REPORT $report"
```

### Linux x64 流式复核补充

同一个隔离证据根中，运行 `run-isolated-linux-stream.ps1 -Version 0.1.11` 和 `run-isolated-linux-stream.ps1 -Version 0.1.13`。每次调用前包装器检查 7 项隔离变量及空间，Python 再次核对对应归档的 SHA-256，并以 `tarfile` 的 `r|gz` 顺序扫描，只把选定的清单、许可证和 SDK 元数据读入内存，报告文件已存在时拒绝覆盖；不要执行包内文件。下面两段是实际运行脚本的文本副本。

### inspect-linux-stream.py

```python
import hashlib
import json
import re
import sys
import tarfile
from pathlib import Path


archive_path, version, doc_path = sys.argv[1:]
expected = {
    "0.1.11": "2b691c07f5bcb5adea4a863d5324aae7db21bd6d82280cec7787836dcaa013e1",
    "0.1.13": "64e0f8446d3f618b157d4e5a0a6808ab3c8bf1a1b3e44eab3100e554be05e5d7",
}
if version not in expected:
    raise ValueError("unexpected version")

hasher = hashlib.sha256()
with open(archive_path, "rb") as archive_bytes:
    for chunk in iter(lambda: archive_bytes.read(1024 * 1024), b""):
        hasher.update(chunk)
actual_hash = hasher.hexdigest()
if actual_hash != expected[version]:
    raise ValueError("archive SHA-256 mismatch")

doc = Path(doc_path).read_text(encoding="utf-8")
section = doc.split("## 附录 A：", 1)[1].split("## 附录 B：", 1)[0]
block = section.split("```", 2)[1]


def expand_braces(token):
    match = re.search(r"\{([^{}]+)\}", token)
    if not match:
        return [token]
    return [
        expanded
        for option in match.group(1).split(",")
        for expanded in expand_braces(token[: match.start()] + option + token[match.end() :])
    ]


specs = []
for token in block.split():
    if token == "micromark-extension-math@(npm:micromark-extension-llm-math@3.1.0)":
        specs.append({"spec": token, "candidates": [["micromark-extension-math", "3.1.0"], ["micromark-extension-llm-math", "3.1.0"]]})
        continue
    for item in expand_braces(token):
        name, separator, item_version = item.rpartition("@")
        if not separator or not name or not re.fullmatch(r"[0-9][0-9A-Za-z.+-]*", item_version):
            raise ValueError(f"Could not parse appendix token {item!r}")
        specs.append({"spec": item, "candidates": [[name, item_version]]})
if len(specs) != 156 or len({item["spec"] for item in specs}) != 156:
    raise ValueError("appendix did not expand to 156 unique specifications")

packages = ("@anthropic-ai/claude-agent-sdk", "@cursor/sdk", "@muse-code/sdk", "@pierre/diffs", "@pierre/trees")
filenames = ("package.json", "LICENSE", "LICENSE.md", "LICENSE.txt", "README.md")
selected = {}
package_member_counts = {package: 0 for package in packages}
sample = []
entry_count = 0
license_names = []
libatomic_binary = []

with tarfile.open(archive_path, mode="r|gz") as archive:
    for entry in archive:
        entry_count += 1
        name = entry.name.replace("\\", "/")
        if len(sample) < 12:
            sample.append(name)
        lower = name.lower()
        if "license" in lower or "licence" in lower or "notice" in lower:
            license_names.append(name)
        if name.endswith("/lib/libatomic.so.1") or name == "lib/libatomic.so.1":
            libatomic_binary.append({"member": name, "bytes": entry.size, "regular_file": entry.isfile(), "symlink": entry.issym()})
        for package in packages:
            if "/node_modules/" + package + "/" in "/" + name:
                package_member_counts[package] += 1
        target = None
        if name.endswith("/client/third-party-licenses.json") or name == "client/third-party-licenses.json":
            target = "manifest"
        elif name.endswith("/lib/libatomic.so.1.LICENSE") or name == "lib/libatomic.so.1.LICENSE":
            target = "libatomic_license"
        else:
            for package in packages:
                for filename in filenames:
                    if name.endswith("/node_modules/" + package + "/" + filename) or name == "node_modules/" + package + "/" + filename:
                        target = f"sdk:{package}:{filename}"
                        break
                if target:
                    break
        if not target:
            continue
        if not entry.isfile():
            raise ValueError(f"selected member is not a regular file: {name}")
        limit = 20_000_000 if target == "manifest" else 4_000_000
        if entry.size > limit or target in selected:
            raise ValueError(f"selected member too large or ambiguous: {name}")
        handle = archive.extractfile(entry)
        if handle is None:
            raise ValueError(f"cannot read selected member: {name}")
        payload = handle.read(limit + 1)
        if len(payload) != entry.size:
            raise ValueError(f"selected member size mismatch: {name}")
        selected[target] = {"member": name, "payload": payload}


def file_metadata(item):
    payload = item["payload"]
    return {"member": item["member"], "bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()}


result = {
    "version": version,
    "archive_sha256": actual_hash,
    "archive_bytes": Path(archive_path).stat().st_size,
    "member_count": entry_count,
    "first_members": sample,
    "license_named_count": len(license_names),
    "license_named_sample": license_names[:40],
    "libatomic_binary_members": libatomic_binary,
    "manifest": None,
    "libatomic_license": None,
    "sdk": [],
}
manifest = None
if "manifest" in selected:
    item = selected["manifest"]
    manifest = json.loads(item["payload"])
    entries = manifest.get("entries")
    if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
        raise ValueError("unexpected manifest structure")
    result["manifest"] = file_metadata(item)
    result["manifest"]["entry_count"] = len(entries)
    exact = []
    different = []
    absent = []
    for spec in specs:
        pairs = {tuple(pair) for pair in spec["candidates"]}
        names = {name for name, _ in pairs}
        matched = [entry for entry in entries if (entry.get("name"), entry.get("version")) in pairs]
        same_name = [entry for entry in entries if entry.get("name") in names]
        record = {"spec": spec["spec"]}
        if matched:
            record["listed"] = [{"name": entry.get("name"), "version": entry.get("version"), "license": entry.get("license")} for entry in matched]
            exact.append(record)
        elif same_name:
            record["listed"] = [{"name": entry.get("name"), "version": entry.get("version"), "license": entry.get("license")} for entry in same_name]
            different.append(record)
        else:
            absent.append(record)
    result["manifest"]["appendix"] = {"spec_count": len(specs), "exact": exact, "same_name_different_version": different, "name_not_listed": absent}

if "libatomic_license" in selected:
    item = selected["libatomic_license"]
    text = item["payload"].decode("utf-8", errors="replace")
    result["libatomic_license"] = file_metadata(item)
    result["libatomic_license"]["contains_gpl_heading"] = "GNU GENERAL PUBLIC LICENSE" in text
    result["libatomic_license"]["contains_gcc_runtime_exception_heading"] = "GCC RUNTIME LIBRARY EXCEPTION" in text

for package in packages:
    pkg_key = f"sdk:{package}:package.json"
    metadata = json.loads(selected[pkg_key]["payload"]) if pkg_key in selected else None
    pkg_version = metadata.get("version") if isinstance(metadata, dict) else None
    manifest_entries = [entry for entry in manifest["entries"] if entry.get("name") == package and entry.get("version") == pkg_version] if manifest is not None else []
    notices = [entry.get("noticeText") for entry in manifest_entries if isinstance(entry.get("noticeText"), str)]
    files = []
    for filename in filenames:
        key = f"sdk:{package}:{filename}"
        if key not in selected:
            continue
        item = selected[key]
        file_info = file_metadata(item)
        text = item["payload"].decode("utf-8", errors="replace").replace("\r\n", "\n").strip()
        file_info["matches_notice_after_newline_trim"] = any(text == notice.replace("\r\n", "\n").strip() for notice in notices)
        files.append(file_info)
    result["sdk"].append({"package": package, "archive_members_under_package": package_member_counts[package], "package_json_name": metadata.get("name") if isinstance(metadata, dict) else None, "package_json_version": pkg_version, "package_json_license": metadata.get("license") if isinstance(metadata, dict) else None, "manifest_matching_package_version": len(manifest_entries), "files": files})

print(json.dumps(result, ensure_ascii=False, indent=2))
```


### run-isolated-linux-stream.ps1

```powershell
param([Parameter(Mandatory = $true)][ValidateSet('0.1.11', '0.1.13')][string]$Version)

$ErrorActionPreference = 'Stop'
$rootItem = Get-Item -LiteralPath $PSScriptRoot
$root = $rootItem.FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
$realHome = [IO.Path]::GetFullPath($HOME).TrimEnd([IO.Path]::DirectorySeparatorChar)
$prefix = $root + [IO.Path]::DirectorySeparatorChar
for ($ancestor = $rootItem; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
  if (($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "Reparse point on isolated root ancestry: $($ancestor.FullName)"
  }
}
if ((Get-PSDrive C).Free -lt 3.5GB -or (Get-PSDrive F).Free -lt 3GB) {
  throw 'Disk below safety threshold; archive scan not started'
}

$directories = @{}
foreach ($name in @('isolated-home', 'isolated-appdata', 'isolated-localappdata', 'tmp')) {
  $dir = Join-Path $root $name
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  $item = Get-Item -LiteralPath $dir
  if (-not $item.PSIsContainer -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
    throw "Not a plain directory: $dir"
  }
  $directories[$name] = $item.FullName
}
[Environment]::SetEnvironmentVariable('HOME', $directories['isolated-home'], 'Process')
[Environment]::SetEnvironmentVariable('USERPROFILE', $directories['isolated-home'], 'Process')
[Environment]::SetEnvironmentVariable('APPDATA', $directories['isolated-appdata'], 'Process')
[Environment]::SetEnvironmentVariable('LOCALAPPDATA', $directories['isolated-localappdata'], 'Process')
foreach ($name in @('TEMP', 'TMP', 'TMPDIR')) {
  [Environment]::SetEnvironmentVariable($name, $directories['tmp'], 'Process')
}
[Environment]::SetEnvironmentVariable('PYTHONDONTWRITEBYTECODE', '1', 'Process')
foreach ($name in @('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR')) {
  $value = [Environment]::GetEnvironmentVariable($name, 'Process')
  if ([string]::IsNullOrWhiteSpace($value)) { throw "$name is empty" }
  $actual = (Get-Item -LiteralPath $value).FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
  if ($actual.Equals($realHome, [StringComparison]::OrdinalIgnoreCase) -or
      -not $actual.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Isolation assertion failed for $name"
  }
  Write-Output "ISOLATION PASS $name=$actual"
}

$doc = Join-Path (Join-Path $rootItem.Parent.FullName 'super-pinkie') 'briefs\cle-core-1120\T3-LICENSES.md'
$archive = Join-Path $root "$Version\t3-$Version-linux-x64.tar.gz"
$report = Join-Path $root "linux-stream-$Version.json"
foreach ($path in @($doc, $archive)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Expected source missing: $path" }
}
if (Test-Path -LiteralPath $report) { throw "Refusing to overwrite report: $report" }
Write-Output "START version=$Version at=$(Get-Date -Format o)"
& python -I -B (Join-Path $root 'inspect-linux-stream.py') $archive $Version $doc | Set-Content -LiteralPath $report -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw "Stream inspection failed: $LASTEXITCODE" }
$result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
Write-Output "REPORT $report members=$($result.member_count) sha256=$($result.archive_sha256)"
if ($null -eq $result.manifest) {
  Write-Output 'MANIFEST not found by exact selected suffix; no coverage result'
} else {
  $a = $result.manifest.appendix
  Write-Output "MANIFEST member=$($result.manifest.member) bytes=$($result.manifest.bytes) sha256=$($result.manifest.sha256) entries=$($result.manifest.entry_count) exact=$($a.exact.Count) same_name_different_version=$($a.same_name_different_version.Count) name_not_listed=$($a.name_not_listed.Count)"
}
if ($null -eq $result.libatomic_license) {
  Write-Output 'LIBATOMIC license not found by exact selected suffix'
} else {
  Write-Output "LIBATOMIC member=$($result.libatomic_license.member) bytes=$($result.libatomic_license.bytes) sha256=$($result.libatomic_license.sha256) gpl_heading=$($result.libatomic_license.contains_gpl_heading) gcc_exception_heading=$($result.libatomic_license.contains_gcc_runtime_exception_heading)"
}
Write-Output "END version=$Version at=$(Get-Date -Format o)"
```

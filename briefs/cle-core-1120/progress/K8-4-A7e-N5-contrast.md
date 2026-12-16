# K8-4 · A7e / N5 总览实际文字对比度（产品 #999）

## 接力卡（最后更新：2026-12-16 08:46 UTC，海风 / Astra-Score @ 隔离 Linux 云端）

- 状态：自查通过（前头 `4e0924c6` 托管 CI / WebKit / Code health 7/7 全绿，Windows C2/C3 与 Mac 独审均通过；现由 Windows 总协调同步最新 `main@995c5e5e` 并转正式复验合入）。
- 分支和 PR：`dot-cl2-5422/k8-board-summary-actual-contrast`，[产品 #999](https://github.com/Cle0726/super-pinkie/pull/999)；[原认领 A7e](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7692473840)；[补卡要求](https://github.com/Cle0726/super-pinkie/pull/999#issuecomment-7764483012)。
- 已完成：日夜四个统计标签、五个着色文字值；加载或无数据时等待入场结束再取样，仍用原 15 秒预算与既有对比阈值。已有数据断线的 0.55 对照保留。只改既有合成测试，不改产品动画、样式、阈值、既有失败表或快照基线。
- 正在做：将已完成的自查与独立回执按下列范围入卡。被测提交为 `3a917c3dd1d2534ce358c9e428230118122ee72c`，树 `b03940f31442eb4a7d4c551b0ba8d0cc5c9df421`，与 Windows 本地实测头 `2441ee73a1c55eed6bbe9044074495eac7cf0757` 同树。本次补卡是文档增量，不把上述 CI 移签到文档新头。
- 下一步：等待文档新头适用检查，核实未测项和冻结/串行合并窗口；只由 Windows 转正式并复核，本文不授权合并。
- 没推送的东西：无额外代码；既有明确要求留本地的改动不属于本卡。
- 环境：隔离 Linux Git 检出、临时 HOME 与测试数据，另有 Windows 独立 WinProfile 和 Mac 隔离复核。没有保留网关、服务进程或待运行命令。
- 正在跑的长操作：作者没有启动本地长操作；文档新头的托管状态以原 PR 为准。
- 踩过的坑：本地真页面在同机主线也出现相同截图差异；保留原退出码，不能用补测或草稿跳过改写历史结果。
- 待用户决定：无；Windows 串行协调。

## 逐项自查

基线：产品 `ce48c28d461f8a34eb3a7393d7a80647d4571c29`；内核 `a2181afa91dc1e0d32905ce9ba72ab7b6c47dd4e`。[规则](../ACCEPTANCE.md)及[正式 Windows 补验](https://github.com/Cle0726/super-pinkie/pull/999#issuecomment-7763722466)。

| 项目 | 结论与证据 |
| --- | --- |
| C1 ★ 截图 | 托管实测通过：[Linux portable](https://github.com/Cle0726/super-pinkie/actions/runs/49751049353/job/153262295856)、[Linux C.le.](https://github.com/Cle0726/super-pinkie/actions/runs/49751049353/job/153262296394) 与 [Windows](https://github.com/Cle0726/super-pinkie/actions/runs/49751049353/job/153262296323) 各 24/24 条真页面，全程保留 0.1% 原阈值；Windows 本机原始截图差异见 C2。 |
| C2 ★ 全量 | Windows 本地原命令 671 文件 exit 1，17 个失败键只有 16 张实图及父项；16 张与同机主线逐字节相同，无其他失败。原 2 项跳过另按原夹具补验 2/2；本地 Python 2,062 项 exit 0，207 跳过、16 预期失败。按[环境对照规则](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7718775759)，保留原红，本头标准环境实图已通过。托管 Linux 两路 Node 各 4,722/4,791 通过、0 失败、49 跳过、20 待办，Python 各 2,062 项 OK；托管 Windows Node 4,708/4,791 通过、0 失败、63 跳过、20 待办，Python 2,062 项 OK（225 跳过、16 预期失败）。未改已知失败表。 |
| C3 ★ 注入 | Windows 同树比对 `metreChecked=true`、`diffs=[]`；托管 Linux、C.le. 和 Windows 日志均实跑五个旧模式及 Metre 的固定参考对照，未改注入及基线。 |
| C4 ★ 正式环境 | 海风隔离云端开工、收工检查一致，未读取正式用户数据、安装目录或连接正式网关；[Mac 独审](https://github.com/Cle0726/super-pinkie/pull/999#issuecomment-7763811541)记录本机 C4 不变。无本批 Windows 正式设备 App／配置／网关 PID 前后读数，不代签。 |
| C5 ★ 技术名 | 对主线的已测差异仅一份测试；运行清单、配置路径、内部包名、环境变量和版本相关文件未改。未以静态差异证明实体安装身份。 |
| C6 棘轮 | 作者隔离运行 7/7；临时加一条 `!important`，计数 3→4 被拦截后逐字还原。Mac 独审 7/7；[同头 Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49751049318)绿。 |
| C7 ★ 双主线 | [产品主线 C.le.](https://github.com/Cle0726/super-pinkie/actions/runs/49546286302/job/152548320254)及[内核主线反测](https://github.com/Cle0726/cle-core/actions/runs/49536695245/job/153253853491)通过；后者实际检出产品 `ce48c28`，内核包来自 `a2181afa`，`cb7931c` 是单独注入对照，不是被测产品。源码静态同步表 0 待同步，不代签 K5 发版。 |
| K8-4 ★ 本单范围 | 总览对比度专项通过：Linux 两路和 Windows 各执行原测试 5/5（昼夜加载/无数据四项、旧数据断线一项）；[作者回执](https://github.com/Cle0726/super-pinkie/pull/999#issuecomment-7760398012)保留延迟和低对比负例。真实按钮动作、打开前已有审批、真实网关和设备不在本单范围，未代签整条 K8-4。 |

- 已测头的 [完整 CI](https://github.com/Cle0726/super-pinkie/actions/runs/49751049353)、[独立 WebKit 套件](https://github.com/Cle0726/super-pinkie/actions/runs/49751049554)、[Code health](https://github.com/Cle0726/super-pinkie/actions/runs/49751049318)均通过。独立 WebKit 套件绿不代替上述全量中的加载专项。
- 未测：本批 Windows 正式设备 C4 前后读数；真实 App 里的按钮和既有审批动作、实体设备、签名包升级/回退及发版。不因补文档重跑旧头；新头同头 CI 和 Windows 复核另记。

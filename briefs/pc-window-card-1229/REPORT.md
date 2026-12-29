# Windows 窗口捕获与角落画中画小卡验收报告（`sp#1384` / `feat/pc-window-card`）

- **结论**：云端托管 Windows 验收 run [`52523561446`](https://github.com/Cle0726/super-pinkie/actions/runs/52523561446)（头 `1e7207c5de41493461b8315aff56a9b4ed4cc3db`）**全部通过**；原始截图（19 张 PNG）与操作录屏（`walkthrough.gif`）保存在该次运行的 Actions 产物 `window-card-results` 中，不进仓库；完整机器汇总 JSON 保留在 [summary-52523561446.json](summary-52523561446.json)。
- **默认开关**：`PINKIE_PC_DUET` 默认保持关闭；关闭时拒绝 `window_capture` 且不触碰提示层。

## 1. 隔离单测与健康门禁
- 云端 `Isolated unit tests + gesture cold start`：**34 / 34 全过**（`tests/pc-window-card.test.mjs`、`tests/windows-halo.test.mjs`、`tests/parallel-gesture-receipts.test.mjs`、`tests/pc-duet-release.test.mjs`、`tests/code-health-ratchet.test.mjs`）。
- 托管 Windows 离屏光标圈探针已改为按需预编译，消除 `parallel-gesture-receipts.test.mjs` 在满载云端机上的冷启动超时；真实客户端仍保留原 PowerShell 启动并在网关启动时传 `prewarmHalo: true` 提前预热（`official-service.mjs:304`）。

## 2. 云端 Windows 实测数据（run `52523561446`）

| 指标 | 实测值 | 说明 |
|---|---|---|
| 未预热冷启动耗时 | `36,580 ms`（上两轮 `21,283` / `27,983 ms`） | 托管满载机首次 PowerShell `Add-Type` 编译耗时；正式客户端通过 `prewarmHalo` 提前预热 |
| 窗口捕获首帧 | `485 ms`（`wgc`） | `Windows.Graphics.Capture` 优先，失败自动退 `PrintWindow` |
| 画面更新率（活动画布） | `3.36 FPS`（前轮 `3.86 FPS`） | 遮挡画布持续绘制，21+ 唯一帧摘要，缩略图像素实测变化 |
| 渲染进程 CPU | 整机 `1.38%` / 单核 `5.53%`（4 核） | 遮挡捕获与连续点击 8.47 s 采样 |
| 渲染进程内存 | 工作集 `79.53 MB` / 私有 `54.08 MB` / 峰值 `87.22 MB` | 同上采样窗口 |
| 防泄露与防抢焦 | `WDA_EXCLUDEFROMCAPTURE = 0x11`，桌面截屏泄露 `0 px` | `WS_EX_NOACTIVATE` 生效，且切换目标复用小卡窗口无闪烁 |
| 隐私保护 | 输入正文 `PrivateSecret987` 未进入管道（`secret_leaked_to_pipe: false`） | 小卡只显示「正在输入」及「已按下 Ctrl+W」等真实执行回执 |
| 暂停 / 接管 / 放回 | 全部通过 | 暂停后 Node 门禁、工具层及内核 `EventWaitHandle` 屏障三层阻断，零输入发出；接管时拦手机接管并忽略顶栏继续；放回后轮换屏障、关闭小卡、要求重新查看 |
| 异常窗口状态 | `minimized` / `protected` / `closed` 全部明确回报 | 立即清空旧帧显示状态文字，不拿旧画面冒充新画面 |
| 前台真人仿真并发 | 第一轮 `931` 字 + 第二轮 `843` 字 = **`1,774` 字** | **0 丢字 / 0 错字 / 0 非预期焦点变化** |
| 多屏与 DPI 几何 | `15 / 15` 场景通过 | 覆盖 100% / 150% / 200% 缩放及负坐标左屏、顶/左/底任务栏工作区，全部不盖任务栏 |

## 3. 未验证项（如实列明）
- 真实多显示器物理硬件环境（云端为单屏 + 15 组多屏工作区几何与三档 DPI 渲染验证）。
- Windows 10 / 11 家用版真机及真人手动持续操作。
- 真实第三方重负载桌面软件（如 Photoshop、WPS、大型视频会议窗口等）。
- 小卡质感精修（按任务书已留集中样式入口，视觉精修留待后续 Sonnet 专项）。

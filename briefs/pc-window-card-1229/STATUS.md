# 窗口捕获与小卡 · 接力

2026-12-29 进行中。基于已推送的 `feat/pc-parallel-io`（`902fd235a`），分支 `feat/pc-window-card`，草稿 PR 目标 `feat/pc-parallel-io`，不合并、不发版。

已完善 `WindowCapture.cs`（窗口缩放重建帧池、关闭监听、无边框尝试、静态窗节流）、`PinkieHalo.cs`（停止屏障先于 `ready`/`resume`/`back` 发送、同目标不闪烁重开、WGC 静态保活与 PrintWindow 回退、扩展固定快捷键回执、集中小卡样式入口）、`windows-halo.mjs`、`live-screen.mjs`、`computer-tool.mjs`、`PathDrag.cs` 与两端运行时检查，并补齐 `tests/pc-window-card.test.mjs` 与 `tests/parallel-gesture-receipts.test.mjs`（等待放宽至 30s 并记录冷启动耗时）。

已新增托管 Windows 验收脚本 `tools/pc-window-card/` 与工作流 `.github/workflows/pc-window-card.yml`（双通道：未改动生产渲染器并发验收 + 可视化截图/录屏与真实 FPS 采样，截图和录屏仅放 Actions 产物）。即将推送并启动首轮云端 Windows 验收。

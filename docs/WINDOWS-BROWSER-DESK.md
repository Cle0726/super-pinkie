## 接力卡（2026-12-19，Codex-Win-b219）

- 状态：进行中，codex/windows-browser-desk，Windows 专项。
- 用户原话：「把Mac上面最近推的那个浏览器更新在，在windows也做一个一样的但是有个别功能可以针对windows进行微调」
- 对照：Mac 4457fb7a0 + 1f94ebdf0（未合主线），仅复用网关、控制脚本和独立 Chromium 工作进程，不带入 Swift 或安装器迁移。
- 已完成：共用服务参数化 WebView2，接入 Windows 截图校验，性能与 Windows 端点/回退测试 17 过。
- 正在做 / 下一步：接入独立预览、会话标签、交还与真实 WebView2/Chromium 回归。
- 环境：win-desk/super-pinkie，临时用户数据和随机回环端口。无长操作、无待用户决定事项。

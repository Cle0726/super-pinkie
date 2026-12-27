# DA1 · 桌面注册和 Free 升档动效

- 最后更新：Codex-Win-a7f2，Windows，2026-12-27 UTC。状态：交互稿自查通过，等待设计和更新清单确认，不合并。
- 已完成：[草稿 #1327](https://github.com/Cle0726/super-pinkie/pull/1327) 基于 `99d5dab7d`。登录、注册、找回密码、注册后「欢迎使用碧琪」、离线 Free → Plus / Pro / Max、日夜和减少动效，见 [预览说明](../../../design/desktop-account/README.md)。
- 环境：独立 worktree，测试目录 `F:\tmp\pinkie-upgrade-exec-a7f2`。已结束临时登录、关闭测试窗口。未改正式 App、用户本地配置、正式网关、截图基线。没有正在跑的长操作。
- 下一步：如确认设计，先协调 #1324 的桌面端文件及 #1230 的服务端部署口径，再接入产品；检查实际返回模型与免费档展示口径。没有实际兑换，未测正式安装包。主线 [CI 52035756058](https://github.com/Cle0726/super-pinkie/actions/runs/52035756058) 的跨平台回归超时。
- 发布决定（2026-12-27 UTC）：「先做动画和预览，发版前让我确认更新清单」。不合并、不打标签、不推用户更新。

## 证据与限定

- 本地反例：增加一处强制覆盖被健康检查拦下（29 → 30，已恢复）；在隔离页面把模式按钮移 11 px，与未移时对比差异 3400 px。正式基线未改。
- Node 24，Playwright 1.64.1，ws 8.23.0，验证过清单哈希的 C.le. 2027.1.9。`node --test tests/official-service.test.mjs tests/membership.test.mjs tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs tests/visual-baseline.test.mjs tests/hotspot-ui-regression.test.mjs` 50/50。首次隔离目录缺 ws，按 CI 装齐后重跑。Windows 的 24 场景验证不等于 Linux 严格像素比对。
- `node design/desktop-account/check.mjs` 和打包后的单 HTML 均在 Chromium、WebKit 跑通；测试五种宽度、错误码、动态开关、弱网迟到模拟与档位选择。隔离联测另外使用主线账号服务、#1230 注册逻辑、临时 SQLite 与模拟邮件中转，验证错误邀请码、错误验证码归还名额、注册、退出、重新登录。
- 经同意在独立桌面测试窗口由用户本人填写资料，线上发信、注册、自动登录、二次会员读回成功。随后退出测试设备会话，保留账号。最后的登录美术和文案、密码找回及兑换是离线验证，不是线上验收。没有保存用户输入或把实测入口打入样稿。

小结：设计可试用，注册真实走通；此次不改变用户安装的版本。

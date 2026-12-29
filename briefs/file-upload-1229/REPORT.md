# 2.5.60 文件收发验收

草稿 [#1383](https://github.com/Cle0726/super-pinkie/pull/1383)。默认开放 `app_browser` 和 Windows `computer_flow` 文件动作。未合并、未打包、未发版。场景明细见 [SCENES.md](SCENES.md)，真机抽检见 [WECHAT-QQ-TEST.md](WECHAT-QQ-TEST.md)。

## 证据

- [52510419809](https://github.com/Cle0726/super-pinkie/actions/runs/52510419809)（头 `77b1ce29b`）**云端 Windows 全绿，0 失败**：
  - 隔离测试 95/95：`probe2` 29/29、`file-upload-language` 25/25、`file-upload-review` 11/11（含模式工作区成品放行与 `.env`/`MEMORY.md`/`USER.md`/`SOUL.md`/`memory/`/`.git/` 拦截、刚下载/另存回执须用户点名且改内容失效）、`file-transfer` 5/5、`file-upload-plan` 3/3（含折行多行链接定位与遮挡拦截）、`desktop-files` 8/8、`file-submit` 5/5、`file-phone` 4/4（含电脑与手机六模式工具提示、QQ 聊天与 QQ 邮箱分流）、`file_download_test.py` 5/5（含 `SaveFileSecurityCheckStarting` 仅对活跃下载放行默认策略）。
  - 真 WebView2 与真 Chromium 双引擎 **38/38**（各 19/19）：普通框、隐藏框、按钮唤起、拖放、同源 iframe、多文件、拒收格式、接受格式、50 MB、目录上传；直接/按钮/blob/新标签/inline data/可执行 `.exe` data 下载（均校验不覆盖与内容一致，`.exe` 仅保存未运行）；邮件多框顺序提交与收件人核对、旧状态与草稿额外附件拦截、进度与取消上传。正例均核对服务端文件名、大小、顺序和 SHA-256。
  - Windows 真窗口与仿真桌面 **31/31**：真 Edge 系统选择框 4/4（错 PID 拒、单文件 SHA-256、错句柄拒、多文件 SHA-256）、真另存为 1/1、JPG 295×413 (<200 KB) 与 ZIP 副本 2/2、剪贴板 PNG 读回不改原剪贴板 1/1、微信/QQ/钉钉仿真收件另存 3/3、钉钉/飞书/企微/Telegram 仿真发送 4/4、微信与 QQ 仿真发送及全部反例 16/16（成功、错会话、失败不重发、同名不唯一、切会话、未登录、超大、草稿）。
- 历史云端记录：[52496451850](https://github.com/Cle0726/super-pinkie/actions/runs/52496451850)（18/18）、[52501673712](https://github.com/Cle0726/super-pinkie/actions/runs/52501673712)（32/34）、[52505782127](https://github.com/Cle0726/super-pinkie/actions/runs/52505782127)（桌面 31/31 通过，双引擎 35/38 定位出折行链接与 WebView2 `.exe` 策略问题，已在 `77b1ce29b` 修复并通过 `52510419809`）。
- 本机串行隔离测试全部通过：上述 9 组文件专项测试 95/95，外加 `browser-fast` 6/6（跳过 Unix 套接字 1 项）、`browser-memory` 7/7、`app-browser-windows-fallback` 4/4、`desk` 8/8、`phone-work` 17/17、`pc-duet-release` 11/11、`session-manage` 18/18、`code-health-ratchet` 9/9，以及 Python `py_compile` 语法检查通过。
- 本机未操作真实客户端、鼠标、键盘或浏览器资料；未安装软件或打包。

## 交付边界

- 上传先报选中文件。`upload_status` 只根据网页明确的完成、失败、冲突、验证及进度信号判断，无法核验的按未知处理。`submit_files` 点击一次后仍需查站点回执；取消只请求站点停止，服务器残留未知；刷新或切换会话后不自动重发。
- 模式工作区（`.openclaw/workspace*`）仅放行本轮工具实证生成的成品；旧文件、密钥（`.env` 等）与工作区私有/设定文件（`MEMORY.md`/`USER.md`/`SOUL.md`/`AGENTS.md`/`memory/`/`.git/` 等）照旧拦截。
- Windows 发送要求 UIA 可核对唯一会话、待发附件和发出记录；客户端未暴露这些信息时停止。剪贴板仅在用户授权、目标已在前台、编辑框有焦点且能备份支持的格式时使用。批次记录只在当前任务内有效，重启后先看聊天记录。
- **未验项**：真微信、真 QQ、钉钉、飞书、企业微信、Telegram、真实邮箱、网盘、作业站和发布站没验；跨域 iframe 没验；Mac WebKit 单次文件面板、Mac Chromium 没验（WebKit 拖放和下载需切换 Chromium）；Office 导 PDF、HEIC 解码依赖本机组件，没验；OneDrive 占位文件和 8.3 短路径卷没验；手机真机没验。
- 手机使用现有确认卡的标题、正文、操作和会话字段，不改手机界面；后端核对同一个卡片编号，不能改内容或二次批准。

## 真机检查

完整 6 步指南（约 4 分钟，仅碰测试文件与自己会话，不碰真实联系人）见 [WECHAT-QQ-TEST.md](WECHAT-QQ-TEST.md)。

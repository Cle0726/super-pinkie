# 2.5.60 文件收发验收

草稿 [#1383](https://github.com/Cle0726/super-pinkie/pull/1383)。默认开放 app_browser 和 Windows computer_flow 文件动作。未合并、未打包、未发版。场景明细见 [SCENES.md](SCENES.md)。

## 证据

- [52496451850](https://github.com/Cle0726/super-pinkie/actions/runs/52496451850) 真 WebView2 和真 Chromium 各 9/9。普通框、隐藏框、按钮唤起、拖放、同源 iframe、多文件、拒收格式、接受格式、50 MB。正例核对服务端文件名、大小、顺序和 SHA-256，反例确认没有收到文件。
- [52498720033](https://github.com/Cle0726/super-pinkie/actions/runs/52498720033) 上传 18/18。新增的下载、桌面和副本验收失败。已分开下载状态与任务状态，改用浏览器内部点击，并加强窗口检查。
- [52501673712](https://github.com/Cle0726/super-pinkie/actions/runs/52501673712) 双引擎 32/34。WebView2 可执行 data 下载和后续新页未通过。Edge 错 PID 拒绝，合法窗口被拒。真另存为、剪贴板 PNG、三个仿真另存为、六种仿真发送及微信 QQ 全部反例通过。副本脚本缺 Get-FileHash，已改用流式 SHA-256。本机仅对临时数据跑了 JPG 裁切、大小和 ZIP 解包比对，2/2。
- 本机串行隔离测试通过。probe2 29/29。file-upload-language 25/25、file-upload-review 9/9、file-transfer 5/5、file-upload-plan 2/2、desktop-files 8/8、file-submit 5/5、file-phone 3/3、file_download_test 4/4。涵盖取消、敏感路径、网页诱导、换站、确认后替换、重复发送、手机拒绝和六模式批准。
- 旧测试通过项为 phone-work 17、desk 8、pc-duet-release 11、browser-fast 6（另跳过 Unix 套接字 1 项）、browser-memory 7、app-browser-windows-fallback 4、session-manage 18、code-health-ratchet 9。chat-output-preview 的非浏览器 3 项通过，浏览器预览因本机没有 Playwright 没验。Windows 运行时源文件清单、C# 编译、Node 与 Python 语法检查通过。
- 本机未操作真实客户端、鼠标、键盘或浏览器资料。未安装软件。

## 交付边界

- 上传先报选中文件。upload_status 只根据网页明确的完成、失败、冲突、验证及进度信号判断。无法核验的按未知处理。submit_files 点击一次后仍需查站点回执。取消只请求站点停止，服务器残留未知。刷新或切换会话后不自动重发。
- Windows 发送要求 UIA 可核对唯一会话、待发附件和发出记录。客户端未暴露这些信息时停止。剪贴板仅在用户授权、目标已在前台、编辑框有焦点且能备份支持的格式时使用。批次记录只在当前任务内有效，重启后先看聊天记录。
- 真微信、真 QQ、钉钉、飞书、企业微信、Telegram、真实邮箱、网盘、作业站和发布站没验。跨域 iframe 没验。Mac WebKit 单次文件面板、Mac Chromium 没验。WebKit 拖放和下载需切换 Chromium。Office 导 PDF、HEIC 解码依赖本机组件，没验。OneDrive 占位文件和短路径卷没验。
- 手机使用现有确认卡的标题、正文、操作和会话字段，不改手机界面。后端核对同一个卡片编号，不能改内容或二次批准。手机真机没验。

## 真机检查，约 4 分钟

1. 用没有隐私的测试文件，例如桌面上的「收发 测试.txt」。确保未开启完全授权，先打开微信「文件传输助手」和 QQ 自己的测试会话。不要选真实联系人。
2. 让碧琪把该文件发给微信「文件传输助手」。先核对卡上的会话全名、文件名和字节数，点拒绝，确认没有发出。再次明确要求发送并批准，核对消息仅一条、没有红色失败标记。
3. 在 QQ 测试会话重复一次，收到后用另存为存进下载目录。存在同名文件时应保留旧文件。若客户端不能回读，记录提示并停下，先人工查看会话，勿重发。
4. 手机上发起一次同样的请求，出现卡片后先切换电脑上的会话，再批准。应停止，新会话不应收到附件。确认结束后关闭测试窗口，恢复原授权偏好。

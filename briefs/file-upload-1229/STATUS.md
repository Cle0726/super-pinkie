# 2.5.60 文件收发 · 草稿 #1383

分支 `feat/file-upload`，基线 `feat/pc-hard-ops`（`#1367` 仍开放，待合入 `main` 后再改基线并同步 `main`）。保持草稿，不合并、不发版。

## 当前结果（全绿待验收）

- 最新代码提交：`77b1ce29b`（在 `c3e630b9b` 之上并入模式工作区成品与六模式提示，补全工作区私有文件拦截，修复折行链接点击定位与 WebView2 可执行下载安全策略死锁）。
- 云端 `File upload Windows`：[52510419809](https://github.com/Cle0726/super-pinkie/actions/runs/52510419809) **100% 通过**（0 失败）：
  - 隔离单测：95/95（`probe2` 29/29、语言 25/25、复核 11/11、传输 5/5、上传计划 3/3、桌面 8/8、提交 5/5、手机 4/4、下载 Python 5/5）。
  - 双引擎真浏览器：38/38（WebView2 19/19、Chromium 19/19，含 50 MB、目录、6 种下载含新标签与 `.exe` 仅保存、多框/旧状态/额外附件/取消）。
  - Windows 真窗口与仿真桌面：31/31（真 Edge 4/4、真另存为 1/1、JPG/ZIP 副本 2/2、剪贴板 PNG 1/1、收件另存 3/3、钉钉/飞书/企微/Telegram 4/4、微信仿真 8/8、QQ 仿真 8/8）。
- 本机隔离单测与健康棘轮全绿（含 `code-health-ratchet` 9/9、`browser-fast` 6/6、`desk` 8/8、`phone-work` 17/17、`pc-duet-release` 11/11），未碰本机鼠标键盘、前台窗口或打包。
- 真微信、真 QQ 抽检指南（6 步，约 4 分钟）：见 [WECHAT-QQ-TEST.md](WECHAT-QQ-TEST.md)。
- **未验项**：真微信、真 QQ、钉钉/飞书/企微/Telegram 真客户端、真实邮箱/网盘/作业站、Mac WebKit/Chromium、手机真机、Office 转 PDF / HEIC 组件、OneDrive 占位文件与 8.3 短路径卷、跨域 iframe。

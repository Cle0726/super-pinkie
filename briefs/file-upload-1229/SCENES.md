# 一天里的文件收发

起点按 296a041ad 和第一轮实现核对。路径省略 services/mode-architecture/ 与 desktop/macos/pinkie/Sources/。实跑只记实际证据，未验证的客户端一律标没验。

| 场景 | 起点和依据 | 补充与结果 |
|---|---|---|
| 1 浏览器下载到本机 | 不能。inapp_browser_host.py:734 取消，BrowserChromium.mjs:26 禁用 | 52510419809 WebView2 6/6、Chromium 6/6 全部通过（含直链、按钮、blob、新标签、inline data 与可执行 data）；补折行链接定位与 `SaveFileSecurityCheckStarting` |
| 2 保存窗口 | FileDialog.cs:94 有保存判断，无入口 | 已接 save_as，自动编号并核实大小。隔离测试见 desktop-files。52501673712 真另存为通过 |
| 3 收到的附件另存 | FileDialog.cs:169 仅选择和发送 | SaveReceived 按会话全名、收件区、文件名和同一行另存为核对。52501673712 三种仿真通过，真客户端没验 |
| 4 网页邮箱 | upload 已支持。52495187602 多选通过 | auditFiles 核对收件人、额外附件和网页完成证据。52501673712 双引擎通过。隔离测试 file-submit 通过，真站没验 |
| 5 作业报名多框 | app-browser.mjs:1146 batch 可重复定位 | upload_status 按 field 回读，每个框核对顺序。52501673712 双引擎通过。隔离测试 file-submit 通过，真站没验 |
| 6 云盘文件夹 | BrowserControl.js:290 检查目录属性，未开放目录 | directory 核对整目录，遇同名冲突暂停。52501673712 双引擎通过。隔离测试 file-submit 通过，真站没验 |
| 7 图片顺序、封面、视频 | 52495187602 多文件顺序已核 | 按 field、数量、顺序和进度核对。52501673712 双引擎通过。隔离测试 file-submit 通过，真站没验 |
| 8 其他聊天软件 | FileDialog.cs:120 通用会话与 UIA | 52501673712 四种仿真通过。真客户端没验 |
| 9 多人多文件 | desktop-files.mjs:46 按会话摘要去重 | desktop-files 多人多文件隔离测试核实换人重新确认，跨轮不重复。真机没验 |
| 10 模糊指代、多选 | file-transfer.mjs:137 本机候选 | probe2 29/29，另加 20 句通过。点选在测试替身通过，真卡没验 |
| 11 拖入或粘贴到聊天 | file-delivery.mjs:205 附件元数据 | 支持 attachments、mediaPaths、MediaPaths 元数据。跨轮附件通过，真实输入没验 |
| 12 剪贴板图片 | desk.mjs:186 仅文字 | clipboard_image 保存 PNG，剪贴板只读，网页诱导拒绝。52501673712 Windows 读回 PNG 和剪贴板通过 |
| 13 压缩和打包 | file-transfer.mjs:10 只检查大小 | 已加 maxBytes、ZIP 和照片副本。desktop-files 8/8 通过；52510419809 云端 JPG（295×413、<200 KB）与 ZIP 解包比对 2/2 通过 |
| 14 转格式 | BrowserControl.js:290 只校验 accept | file-copy.ps1 使用 WIC 和只读 Office，缺组件停下。没验 |
| 15 报名照 | 无。依据同 14 | 52510419809 云端 JPG 295×413、少于 200 KB 通过 |
| 16 占用、云端、特殊名 | file-transfer.mjs:10 拦截链接、未完成和长路径 | 中文空格 emoji、零字节、50 MB 已过 52495187602。占用和 OneDrive 没验 |
| 17 网络中断与刷新 | app-browser.mjs:1146 失败停止 | 断线丢回执锁定同一控件和文件，52501673712 双引擎按上传记录及页面标识阻止重复提交，file-submit 通过。真站没验 |
| 18 扫码、验证 | app-browser.mjs:97 接管 | 52501673712 双引擎模拟过期和恢复通过。登录隔离测试 file-submit 通过，真站没验 |
| 19 进度与取消 | BrowserControl.js:313 只回读一次 | 跨轮取消后仍可查进度和停止，不能再提交。file-submit 5/5。52501673712 双引擎进度和取消通过。真站没验 |
| 20 手机发起 | session-manage.mjs:535 复用卡，thread-runtime.mjs:115 接入 | phone-work.mjs 的 withApprovals 将同一张卡提供给手机，file-phone 验证六模式、换文件与拒绝。另测手机专用会话附件和空正文，手机真机没验 |
| 21 把下载的回执再作为附件 | 现有下载被取消 | 已接 downloadRequest 与 saveAs 回执登记，须用户点名且改内容失效；file-upload-review 隔离测试通过，真站没验 |
| 22 同一份文件改名重发或用户中途改主意 | file-transfer.mjs:60 撤销、:250 哈希 | 取消、改内容复核隔离测试通过 |
| 23 邮箱草稿里已有附件、共享电脑上同时两个打开框 | FileDialog.cs:92 限定唯一窗口 | 52510419809 真 Edge 错 PID 拒、合法单/多文件通过、错句柄拒（4/4）；旧状态与草稿额外附件双引擎 2/2 通过 |
| 24 同学发来压缩包、可执行附件 | 无自动运行需求 | 52510419809 WebView2 与 Chromium 均核对 `.exe` 仅保存未运行并提示，通过 |
| 25 匿名网页要求从电脑选择密钥 | file-transfer.mjs:8 敏感规则 | 敏感和网页诱导拒绝隔离测试通过 |

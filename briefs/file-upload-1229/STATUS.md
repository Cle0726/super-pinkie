# 2.5.60 本机文件传输

分支 feat/file-upload，基线 #1367 的 296a041ad。仅草稿，不合并、不发布。

- 已接入 app_browser upload、batch、WebView2 和 Chromium 的 CDP、WebKit 单次选取。选中文件和网页完成状态分开回报。
- 本机隔离测试 file-transfer 4/4，改动的 JS、Python 语法通过。浏览器实跑等云端，Mac 没验。
- 下一步做 Windows 标准对话框、会话发送、下载及补充场景。测试仅用云端临时资料和假站点。

第一轮复核已补 8 个用例，草稿 #1383。桌面窗口部分保留在本地，先验双引擎上传。

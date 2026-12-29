# 接力 · feat/pc-parallel-io

基于 #1367 的 d8921af09。已核对分支与既有接力。先实现原生后台输入，随后验证内置浏览器与隐藏桌面。仅 GitHub 托管 Windows 可运行交互验收。

原生消息路径已接入现有 window_path。仅借前台监听全局输入，后台在用户进入目标窗口时中止。本机 C# 编译、pc-hard 与新增参数测试共 13 项通过。正在准备托管 Windows 测试，原始结果保存 proof/。

首轮托管测试启动，edit、transform、canvas、unsupported 四组预计 3–6 分钟。工作流只匹配本分支；验收程序另查托管环境。

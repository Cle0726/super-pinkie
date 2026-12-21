# Windows 离线安装向导（草稿）

2026-12-20，codex/windows-offline-setup，基于 b0b2c7b2a。用户已确认界面，要求等后续需求一起发布。本分支不改官网、版本号、更新通道或发布工作流。线路改进另见 #1164。

## 面向新用户的单文件安装包

- Windows x64，.NET Framework 4.8，WPF。下载后不需要再联网获取运行文件。以当前用户权限运行，不提权。
- 快速安装选用 %LOCALAPPDATA%\Programs\SuperPinkie，当路径较长时尝试 Apps 代替 Programs。自定义安装可点盘符，也可通过「浏览」选其他本地固定盘的文件夹。安装器总会追加 SuperPinkie 子目录；路径过长、空间不足、目录已存在或指向链接时拒绝安装。
- 先验证内嵌 ZIP 哈希，再在同一盘的临时目录解压，显示真实进度；提交前可以取消。成功后将暂存目录改名，建立当前用户卸载入口、开始菜单及可选桌面快捷方式。不自动启动。
- 安装根下的 App 目录交给现有便携版更新器整体替换。安装器记录和卸载程序在其外侧。卸载只处理安装清单里的路径，不递归删除用户目录或未登记文件。已有安装请从应用内更新。暂不处理旧便携版迁移、修复安装或跨版本新增文件的卸载清单同步。

## 本地构建和验收

要求 Python 3.11+、Node、64 位 Windows 的 Framework64 v4.0.30319 编译器和 WPF。使用相同正式版本的 latest.json 和 portable.zip，不能用开发包替代。先校验发行签名及指定资产签名、大小、版本、提交、guard、ZIP 路径。外层 EXE 仍须在正式分发前另行签名、验证；内部 ZIP 的签名不等于 Windows 代码签名。

~~~powershell
python tests/windows_offline_setup_test.py
node --test tests/code-health-ratchet.test.mjs
# 设置 $zip、$manifest、$out 和一个短路径的独立测试目录 $sandbox。
$env:TMP = $env:TEMP = $sandbox
python installer/windows/build_setup.py --portable $zip --manifest $manifest --out $out --test-build
& "$out\test-installer.exe"
# 正常构建（仅生成文件，不执行，不发布）
python installer/windows/build_setup.py --portable $zip --manifest $manifest --out $out
~~~

测试入口只在随机临时子目录中写文件及测试快捷方式，跳过真实注册表、开始菜单、桌面和应用启动。2.5.56 测试包已验证向导切换、快速路径取消回滚、自定义路径完整解压 39371 个文件、拒绝覆盖、路径逃逸拦截及按清单卸载。外层本地样包内嵌 ZIP 与正式发布的 2.5.56 完全一致，不含尚未合并的更新线路改动。

## 一起发布之前

等用户确定下一批需求后，以最终版本重建。仍需在独立干净的 Windows 环境验收真实快捷方式、系统卸载入口、首次启动、升级后卸载、不同用户名长度和显示缩放，再接官网和签名分发流程。保留旧客户端依赖的 ZIP 和单文件更新资产。不要将 test-installer.exe 或本地样包发布给用户。

# PC-DUET-1227｜R6 分组复测与 R7 开发包

本地源码差异包。先核对包内「说明.txt」中的提交及树号。补丁基线是 b837f12241390a88c8eeb741c477a77628cbc1e5，性能比较的 93b6c36 不是补丁基线。在另建的干净基线副本中，先执行 git apply --check 检查 work/pc-duet-1227-development.patch，再按需对该副本应用。不要在已开发的分支上重套补丁。旧版基准及 P–Q 组的原始操作说明保存在包内历史附件。

## 隔离前提

在独立 Windows 测试会话、仓库根目录执行。只使用专用测试资源。请在新开的测试用 PowerShell 内运行，下列进程环境用完即退出。以下命令按组执行，不能把最后一组的环境带回第一组。真实桌面接管、可见窗口、系统设置、个人资料、正式网关和真实聊天账号不属于本地测试。只在确认单屏时运行带物理检测的 halo-displays，双屏机器须改用获准的专用环境。

解压包后，令 $w 为包内 work 的绝对路径。自备隔离的 drv/package.json（SDK 0.85.0 和 Photon）、pw/node_modules/playwright-core、pw/isolated 中匹配的无头 Chromium、gateway5/node_modules/openclaw（本轮为 2027.1.9，含 jszip）。将经过 core-manifest.json 校验的界面压缩包放在 $w/core-cache。实际运行依赖不装进开发包。Node 24、Python 3.13、WebView2、Windows PowerShell 和 .NET Framework 4 编译器由测试机提供。

~~~powershell
$lists=Join-Path (Split-Path $w) 'evidence/r6'
$python=(Get-Command python.exe).Source
$originalPath=$env:PATH
function Set-DuetIsolation([string]$group) {
  Get-ChildItem Env: | Where-Object Name -match '^(PINKIE_|OPENCLAW_|DUET_|PLAYWRIGHT_|NODE_OPTIONS$|PYTHONHOME$|NODE_PATH$)' |
    ForEach-Object { Remove-Item -LiteralPath ("Env:"+$_.Name) }
  $env:PATH=$originalPath
  # 仅在已隔离的验收进程内选择新版操控，正式默认关闭。
  $env:PINKIE_PC_DUET='1'
  $env:GIT_TERMINAL_PROMPT='0'
  $env:GCM_INTERACTIVE='never'
  $env:OPENCLAW_GATEWAY_PORT=$env:PINKIE_GATEWAY_PORT='1'
  $env:OPENCLAW_GATEWAY_URL='ws://127.0.0.1:1'
  $root=Join-Path $w ("run-"+$group+"-"+[guid]::NewGuid().ToString('N'))
  $env:TEMP=$env:TMP=$env:TMPDIR=Join-Path $root 'tmp'
  $env:HOME=$env:USERPROFILE=$env:OPENCLAW_HOME=Join-Path $root 'user'
  $env:HOMEDRIVE=[IO.Path]::GetPathRoot($env:HOME).TrimEnd('\')
  $env:HOMEPATH=$env:HOME.Substring($env:HOMEDRIVE.Length)
  $env:APPDATA=Join-Path $env:HOME 'AppData/Roaming'
  $env:LOCALAPPDATA=Join-Path $env:HOME 'AppData/Local'
  $env:OPENCLAW_STATE_DIR=$env:PINKIE_STATE_ROOT=Join-Path $env:HOME 'state'
  New-Item -Type Directory -Force -Path $env:TEMP,$env:APPDATA,$env:LOCALAPPDATA,$env:OPENCLAW_STATE_DIR | Out-Null
  $env:PYTHONDONTWRITEBYTECODE=$env:PYTHONUTF8='1'
  $env:PINKIE_PARALLEL_TEST_ROOT=(Resolve-Path "$w/drv/package.json").Path
  $env:PINKIE_TEST_MAC_RUNTIME=(Resolve-Path "$w/pw").Path
  $env:PLAYWRIGHT_BROWSERS_PATH=(Resolve-Path "$w/pw/isolated").Path
  if ($group -in 'ui-main2','mode','ui-mode') {
    $env:NODE_PATH="$w/pw/node_modules"
    $env:PINKIE_CORE_CACHE_DIR="$w/core-cache"
    # 仅限普通 Python 安装，先让两个命令指向同一套解释器。
    if ((Get-Command python3.exe -ErrorAction SilentlyContinue).Source -ne $python) {
      $env:PYTHONHOME=(& $python -c 'import sys;print(sys.prefix)')
      Copy-Item -LiteralPath $python -Destination "$root/python3.exe"
      $env:PATH="$root;$(Split-Path $python);$originalPath"
    }
    & python3.exe -V
    if ($LASTEXITCODE) { throw "python3 unavailable" }
  }
  if ($group -eq 'native') { $env:DUET_OVERLAP_TEST=$env:DUET_CHECK_BENCH='1' }
  if ($group -eq 'hud') { $env:DUET_LONG_HUD='1' }
  if ($group -in 'office','gate','a16') {
    $env:PINKIE_OPENCLAW_ENTRY=(Resolve-Path "$w/gateway5/node_modules/openclaw/openclaw.mjs").Path
  }
}
foreach ($g in 'ui-main2','mode','ui-mode','native','hud','office','health5') {
  Set-DuetIsolation $g
  $files=@(Get-Content -Encoding UTF8 "$lists/$g.txt")
  if (!$files.Count -or @($files | Where-Object { $_ -notmatch '^tests/[a-zA-Z0-9_.-]+\.test\.[cm]?js$' }).Count) { throw "missing list $g" }
  node --test --test-concurrency=1 @files
  if ($LASTEXITCODE) { throw "inspect $g" }
}
~~~

清单按最终文件拆分。加入的云端启动用例会自动随 parallel-cloud 运行，第三轮的纯坐标规划回归在 parallel-cloud 内，本机不执行输入接口。第二轮会话凭据和真实离屏拖动回归在 native 的 parallel-held-drag-real 中。night-mode 所需 python3 已在界面组准备。health5 等价于 node --test tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs。原生长测约 6 分钟。不得设置 PINKIE_LIVE_REAL_ROOT，不手工设置 GITHUB_ACTIONS 或 RUNNER_ENVIRONMENT。每个进程退出后才清理对应临时目录。

## Python、离屏网关与安卓

~~~powershell
foreach ($pattern in 'inapp_browser*_test.py','mode_architecture_setup*_test.py','windows_frozen_imports_test.py','macos_apply_theme_computer_v2_core_manifest_test.py','windows_browser_nodes_test.py') {
  Set-DuetIsolation 'python'
  if ($pattern -eq 'windows_browser_nodes_test.py') { $env:PINKIE_TEST_WIN_DESK='1' }
  & $python -B -X utf8 -m unittest discover -v -s tests -p $pattern
  if ($LASTEXITCODE) { throw $pattern }
}
Set-DuetIsolation 'webview'
$env:PINKIE_TEST_WIN_DESK='1'
$env:PINKIE_NODE_BIN=(Get-Command node.exe).Source
$env:PINKIE_OPENCLAW_ENTRY="$w/pw/openclaw/openclaw.mjs" # 只用于定位隔离的 playwright-core
& $python -B -X utf8 tests/windows_browser_desk_live_test.py Live.test_background Live.test_long_drag
if ($LASTEXITCODE) { throw 'webview' }
foreach ($g in 'gate','a16') {
  Set-DuetIsolation $g
  $env:DUET_GATEWAY_TEST=$env:PINKIE_TEST_WIN_DESK='1'
  if ($g -eq 'a16') { $env:DUET_ACTIVITY_TEST='1' }
  & $python -B -X utf8 tests/windows_browser_desk_live_test.py Live.test_gateway_office
  if ($LASTEXITCODE) { throw $g }
}
Set-DuetIsolation 'track'
node tools/live-driver/duet-human.mjs --track-check-long
if ($LASTEXITCODE) { throw "track" }
~~~

网关由 parallel-gateway 自行创建临时配置、鉴权令牌和随机回环端口。不要直接指向现有网关。离屏滚动只检查 B，不计真人。安卓另起全新组，需专用 Duet Android 35 调试模拟器、已有的 DeskTestActivity，启动参数含 -port 5594 -no-window -no-snapshot -no-audio -read-only。独立 ADB 服务用 5597，核验 emulator-5594 名称、模拟器标志和调试身份后，给该组指定 PINKIE_DUET_ADB 和 PINKIE_TEST_WIN_DESK=1，执行 python -B -X utf8 tests/windows_browser_desk_live_test.py Live.test_android_follow。核对 1–6、3a/3b 和退出结果，关闭本次专属模拟器及专属服务。不得使用个人设备。

云端模拟输入和改显示偏好只允许托管工作流执行。本地不调用 --cloud、--human、--track 或可见浮窗用例。真人清单见 REPORT.md 文末。

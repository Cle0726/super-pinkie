# 确保豆包桌面版在跑，并且带调试端口（默认 9225）。
# 默认使用后台无感模式：通过 bg-runner.mjs 在 Windows 隐藏虚拟桌面中启动，不弹窗口、不抢焦点；
# 完成后可用 -Stop 一键清理整个进程树；首次登录或人工切号时传 -Visible 在当前桌面打开。
# 用法:
#   powershell -ExecutionPolicy Bypass -File ensure-doubao.ps1
#   powershell -ExecutionPolicy Bypass -File ensure-doubao.ps1 -Visible
#   powershell -ExecutionPolicy Bypass -File ensure-doubao.ps1 -Stop
param(
  [switch]$Visible,
  [switch]$Stop,
  [switch]$RestartExisting,
  [int]$Port = 9225,
  [int]$IdleTimeout = 900,
  [string]$ExePath = ''
)

$ErrorActionPreference = 'Stop'

function Test-Cdp {
  try {
    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/json/version")
    $req.Method = 'GET'
    $req.Timeout = 2000
    $req.Proxy = $null
    $resp = $req.GetResponse()
    try { return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400) } finally { $resp.Close() }
  } catch { return $false }
}

function Find-NodeBin {
  if ($env:PINKIE_NODE_BIN -and (Test-Path -LiteralPath $env:PINKIE_NODE_BIN)) { return $env:PINKIE_NODE_BIN }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  return $null
}

function Find-BgRunner {
  $here = Split-Path -Parent $PSCommandPath
  $candidates = @()
  if ($env:PINKIE_BG_RUNNER) { $candidates += $env:PINKIE_BG_RUNNER }
  $candidates += (Join-Path $here '..\..\..\tools\pinkie-toolbox\bg-runner.mjs')
  $candidates += (Join-Path $here '..\..\..\personas\chat\playbooks\bg-runner.mjs')
  $candidates += (Join-Path $here '..\..\personas\chat\playbooks\bg-runner.mjs')
  if ($env:PINKIE_MANAGED_SKILLS_DIR) {
    $candidates += (Join-Path $env:PINKIE_MANAGED_SKILLS_DIR '..\personas\chat\playbooks\bg-runner.mjs')
  }
  $candidates += (Join-Path (Get-Location).Path 'playbooks\bg-runner.mjs')
  $stateDir = if ($env:OPENCLAW_STATE_DIR) { $env:OPENCLAW_STATE_DIR } else { Join-Path $HOME '.openclaw' }
  $candidates += (Join-Path $stateDir 'workspace\playbooks\bg-runner.mjs')
  foreach ($c in $candidates) {
    if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) {
      return (Resolve-Path -LiteralPath $c).Path
    }
  }
  return $null
}

if ($Stop) {
  $nodeBin = Find-NodeBin
  $bgRunner = Find-BgRunner
  if ($nodeBin -and $bgRunner) {
    $out = & $nodeBin $bgRunner session stop --name doubao
    $code = $LASTEXITCODE
    if ($out) { Write-Output ($out -join "`n") }
    exit $code
  }
  Write-Output '{"ok":true,"name":"doubao","stopped":false,"note":"bg-runner not available"}'
  exit 0
}

if (Test-Cdp) {
  $hidden = $false
  $nodeBin = Find-NodeBin
  $bgRunner = Find-BgRunner
  if ($nodeBin -and $bgRunner) {
    try {
      $stRaw = & $nodeBin $bgRunner session status --name doubao
      if ($LASTEXITCODE -eq 0 -and $stRaw) {
        $st = ($stRaw -join "`n") | ConvertFrom-Json
        if ($st.running -and $st.hidden) { $hidden = $true }
      }
    } catch {}
  }
  $hiddenJson = if ($hidden) { 'true' } else { 'false' }
  Write-Output ('{"ok":true,"reused":true,"hidden":' + $hiddenJson + ',"port":' + $Port + '}')
  exit 0
}

$candidates = @()
if ($ExePath) { $candidates += $ExePath }
if ($env:DOUBAO_EXE) { $candidates += $env:DOUBAO_EXE }
$candidates += @(
  'F:\Doubao\app\Doubao.exe',
  'C:\Program Files\Doubao\Doubao.exe',
  "$env:LOCALAPPDATA\Doubao\Doubao.exe",
  "$env:LOCALAPPDATA\Programs\Doubao\Doubao.exe"
)
$exe = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $exe) {
  $found = Get-ChildItem -Path 'C:\Program Files','F:\' -Filter 'Doubao.exe' -Recurse -Depth 3 -ErrorAction SilentlyContinue |
           Select-Object -First 1 -ExpandProperty FullName
  $exe = $found
}
if (-not $exe) {
  Write-Output '{"ok":false,"error":"找不到豆包。装一个，或把 Doubao.exe 的完整路径告诉碧琪。"}'
  exit 2
}

$running = Get-Process -Name 'Doubao' -ErrorAction SilentlyContinue
if ($running) {
  if (-not $RestartExisting) {
    Write-Output '{"ok":false,"error":"豆包已经开着但没有调试端口。请先完全退出豆包（右下角托盘图标也要退），或在确认不影响当前窗口后传 -RestartExisting 重跑。"}'
    exit 4
  }
  $running | Stop-Process -Force -ErrorAction SilentlyContinue
  for ($w = 0; $w -lt 20; $w++) {
    Start-Sleep -Milliseconds 300
    if (-not (Get-Process -Name 'Doubao' -ErrorAction SilentlyContinue)) { break }
  }
}

if (-not $Visible) {
  $nodeBin = Find-NodeBin
  $bgRunner = Find-BgRunner
  if ($nodeBin -and $bgRunner) {
    $out = & $nodeBin $bgRunner session start `
      --name doubao `
      --app $exe `
      --port $Port `
      --desktop `
      --idle-timeout $IdleTimeout `
      --app-arg "--remote-debugging-port=$Port"
    $code = $LASTEXITCODE
    if ($out) { Write-Output ($out -join "`n") }
    exit $code
  }
  Start-Process -FilePath $exe -ArgumentList "--remote-debugging-port=$Port" -WindowStyle Hidden
} else {
  Start-Process -FilePath $exe -ArgumentList "--remote-debugging-port=$Port"
}

for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 800
  if (Test-Cdp) {
    $hiddenJson = if ($Visible) { 'false' } else { 'true' }
    Write-Output ('{"ok":true,"reused":false,"hidden":' + $hiddenJson + ',"port":' + $Port + ',"exe":"' + $exe.Replace('\','\\') + '"}')
    exit 0
  }
}
Write-Output ('{"ok":false,"error":"豆包起了但调试端口 ' + $Port + ' 没通"}')
exit 3

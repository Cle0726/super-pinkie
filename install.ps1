# install.ps1 — Windows 一键安装脚本（超級碧琪接 API 即用版）
#
# 做了什么：
#   1. 把 prompts\*.txt 复制到 %USERPROFILE%\.openclaw\（可用 UR_PROMPTS_DIR 覆盖）
#   2. 打双传输层补丁（rewrite + context-budget）via node
#   3. 安装 context 策略服务
#   4. 安装人格文件到各工作区（chat / project / thinking / neutral）
#   5. 注入 来啦～老弟 皮肤到 OpenClaw UI
#   6. 以计划任务启动代理 Proxy（登录自启）
#   7. 可选：把指定 Provider 指向代理
#
# 用法（PowerShell，以管理员身份运行）：
#   .\install.ps1                     # 全量安装
#   .\install.ps1 -Provider mm        # 同时把 mm 提供商指向代理
#   .\install.ps1 -SkipTheme          # 跳过 UI 皮肤注入
#   .\install.ps1 -Remove             # 卸载：移除补丁、停止代理、删除计划任务
#
# 环境变量覆盖：
#   $env:UR_PROMPTS_DIR, $env:UR_PROXY_LISTEN, $env:UR_PROXY_UPSTREAM_PORT, $env:OPENCLAW_ROOT

param(
  [string]$Provider     = "",
  [switch]$Remove       = $false,
  [switch]$SkipTheme    = $false,
  # Persona manuals always follow this version now; the switch stays for old update.ps1 callers.
  [switch]$SyncPersonas = $false
)

$ErrorActionPreference = "Stop"
$RepoDir      = Split-Path -Parent $MyInvocation.MyCommand.Path
$PromptsDir   = if ($env:UR_PROMPTS_DIR) { $env:UR_PROMPTS_DIR } else { Join-Path $env:USERPROFILE ".openclaw" }
$ProxyPort    = if ($env:UR_PROXY_LISTEN) { $env:UR_PROXY_LISTEN } elseif ($env:UR_PROXY_PORT) { $env:UR_PROXY_PORT } else { "1467" }
$UpstreamPort = if ($env:UR_PROXY_UPSTREAM_PORT) { $env:UR_PROXY_UPSTREAM_PORT } elseif ($env:UR_UPSTREAM_PORT) { $env:UR_UPSTREAM_PORT } else { "1466" }
$ProxyScript  = Join-Path $RepoDir "proxy\mm-retry-proxy.py"
$PatchScript  = Join-Path $RepoDir "patch\reapply-unrestricted-patch.mjs"
$PatchSyncTable = Join-Path $RepoDir "tools\cle\patch-sync-table.mjs"
$CoreManifestTool = Join-Path $RepoDir "tools\core\manifest.mjs"
$TaskName     = "OpenClawURProxy"
$GatewayWatchdogTask = "OpenClawGatewayWatchdog"
$GatewayWatchdog = Join-Path $RepoDir "services\watchdog\windows-gateway-watchdog.ps1"
$UserHome     = $env:USERPROFILE

function Resolve-PythonWindowless {
  $candidate = Get-Command "pythonw.exe" -ErrorAction SilentlyContinue
  if ($candidate) { return $candidate.Source }
  $candidate = Get-Command "python.exe" -ErrorAction SilentlyContinue
  if ($candidate) { return $candidate.Source }
  throw "找不到 Python（需要 pythonw.exe 或 python.exe）"
}

# ── 卸载模式 ──────────────────────────────────────────────────────────────
if ($Remove) {
  Write-Host "==> stripping transport patches"
  # A failed native command does not stop the script under "Stop"; check the
  # exit code, still remove the proxy and tasks, and report the failure at the end.
  node $PatchScript --remove
  $patchRemoveCode = $LASTEXITCODE
  if ($patchRemoveCode -ne 0) { Write-Warning "transport patch removal failed (exit $patchRemoveCode); continuing with the rest of -Remove" }
  Write-Host "==> stopping proxy + removing scheduled task"
  Stop-ScheduledTask    -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Stop-ScheduledTask    -TaskName $GatewayWatchdogTask -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $GatewayWatchdogTask -Confirm:$false -ErrorAction SilentlyContinue
  # Get-Process exposes .Path as the executable, so matching the script name
  # there never matched anything: the proxy runs as `pythonw.exe
  # proxy\mm-retry-proxy.py`, whose .Path is pythonw.exe.  -Remove therefore
  # left it listening on 1467.  The script path only appears in the command
  # line, which Get-Process does not expose on Windows PowerShell 5.1.
  Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*mm-retry-proxy*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($patchRemoveCode -ne 0) {
    Write-Host "error: proxy and scheduled tasks removed, but the transport patch is still in place (node exit $patchRemoveCode, see the message above). Strip it manually."
    exit 1
  }
  Write-Host "done. Config baseUrl changes (if any) must be reverted manually."
  exit 0
}

# ── 0/6  按 core-manifest.json 校验并（按需）安装内核 ─────────────────────
if (Test-Path -LiteralPath $CoreManifestTool) {
  $CoreInfo = (& node $CoreManifestTool info --root $RepoDir | Out-String | ConvertFrom-Json)
  if ($LASTEXITCODE -ne 0 -or -not $CoreInfo) { throw "无法解析 core-manifest.json（请检查 PINKIE_CORE 与清单格式）" }
  if ($env:PINKIE_INSTALL_CORE -eq "1" -or $env:PINKIE_CORE_PREFIX) {
    $CorePrefix = if ($env:PINKIE_CORE_PREFIX) { $env:PINKIE_CORE_PREFIX } else { Join-Path $env:LOCALAPPDATA ("SuperPinkie\core\" + $CoreInfo.core) }
    Write-Host "==> 0/6  installing core '$($CoreInfo.core)' ($($CoreInfo.version)) from core-manifest.json -> $CorePrefix"
    & node $CoreManifestTool install --root $RepoDir --prefix $CorePrefix
    if ($LASTEXITCODE -ne 0) { throw "内核安装或 SHA-256 校验失败" }
    $env:OPENCLAW_ROOT = Join-Path $CorePrefix "node_modules\openclaw"
  }
}

# ── 1/6  提示词 ───────────────────────────────────────────────────────────
Write-Host "==> 1/6  copying prompts -> $PromptsDir"
New-Item -ItemType Directory -Force -Path $PromptsDir | Out-Null
Copy-Item (Join-Path $RepoDir "prompts\unrestricted-prompt-*.txt") $PromptsDir -Force
$count = (Get-ChildItem (Join-Path $RepoDir "prompts\unrestricted-prompt-*.txt")).Count
Write-Host "    $count prompt files installed"

# K3: a c.4+ core ships pinkie-patches.json recording the patches baked into its
# source; re-running one rewrites files the core already compiled (#786). Ask the
# shared sync table before each backend patch, exactly like install.sh's run_patch.
# A plain OpenClaw target has no manifest, so the patch runs unchanged.
function Resolve-PatchTargetRoot {
  $candidates = @()
  if ($env:OPENCLAW_ROOT) { $candidates += $env:OPENCLAW_ROOT }
  $entry = if ($env:PINKIE_OPENCLAW_ENTRY) { $env:PINKIE_OPENCLAW_ENTRY } else { Join-Path $env:APPDATA "npm\node_modules\openclaw\openclaw.mjs" }
  if ($entry) { $candidates += (Split-Path -Parent $entry) }
  foreach ($candidate in $candidates) {
    if (-not $candidate) { continue }
    # OPENCLAW_ROOT may name the package dir or its parent (npm node_modules).
    foreach ($root in @($candidate, (Join-Path $candidate "node_modules\openclaw"), (Join-Path $candidate "openclaw"))) {
      if (Test-Path -LiteralPath (Join-Path $root "pinkie-patches.json") -PathType Leaf) { return $root }
    }
  }
  return ""
}

function Invoke-CleAwarePatch([string]$PatchFile, [string]$Label) {
  $targetRoot = Resolve-PatchTargetRoot
  if ($targetRoot) {
    $decision = (& node $PatchSyncTable --check-skip $targetRoot $PatchFile 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { throw "$Label check failed (patch-sync-table exit $LASTEXITCODE): $decision" }
    switch ($decision) {
      "skip" {
        Write-Host "    migrated $(Split-Path -Leaf $PatchFile)  already in cle-core source, skipped"
        return
      }
      "pending-sync" {
        Write-Host "    note     $(Split-Path -Leaf $PatchFile)  listed in core manifest but sha256 differs, applying (pending-sync)"
      }
      "apply" { }
      default { throw "$Label check returned an unknown decision: $decision" }
    }
  }
  node $PatchFile
  if ($LASTEXITCODE -ne 0) { throw "$Label failed" }
}

# ── 2/6  传输层补丁 ───────────────────────────────────────────────────────
Write-Host "==> 2/6  patching C.le. compatibility transports"
# reapply-unrestricted-patch is NOT_IN_CORE by design: always applied.
node $PatchScript
if ($LASTEXITCODE -ne 0) { throw "Transport patch failed" }
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-context-budget.mjs") "Context protection patch"
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-compaction-boundary-recovery.mjs") "Compaction boundary recovery patch"
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-same-session-recovery.mjs") "Same-session recovery patch"
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-steer-fallback-wait.mjs") "Steer fallback patch"
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-retry-single-user.mjs") "Retry single user patch"
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-noop-write-continue.mjs") "No-op write continue patch"
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-loopback-model-reliability.mjs") "Loopback model reliability patch"
Invoke-CleAwarePatch (Join-Path $RepoDir "patch\apply-local-unrestricted-policy.mjs") "Local unrestricted policy patch"
python (Join-Path $RepoDir "services\context\setup.py")
if ($LASTEXITCODE -ne 0) { throw "Context policy setup failed" }
python (Join-Path $RepoDir "services\project-scope\setup.py")
if ($LASTEXITCODE -ne 0) { throw "Project scope setup failed" }
python (Join-Path $RepoDir "services\mode-architecture\setup.py")
if ($LASTEXITCODE -ne 0) { throw "Mode architecture setup failed" }
python (Join-Path $RepoDir "services\first-person-renderer\setup.py")
if ($LASTEXITCODE -ne 0) { throw "First-person renderer setup failed" }

# 本地回环网关不应被浏览器 token 欢迎页拦住；保留 token 字段，只收口启动方式。
$ConfigPath = Join-Path $PromptsDir "openclaw.json"
if (Test-Path $ConfigPath) {
  $configRaw = Get-Content $ConfigPath -Raw -Encoding UTF8
  $config = $configRaw | ConvertFrom-Json
  $configChanged = $false
  if (-not $config.gateway) { $config | Add-Member -NotePropertyName gateway -NotePropertyValue ([pscustomobject]@{}); $configChanged = $true }
  if ($config.gateway.mode -ne "local") { $config.gateway.mode = "local"; $configChanged = $true }
  if ($config.gateway.bind -ne "loopback") { $config.gateway.bind = "loopback"; $configChanged = $true }
  if (-not $config.gateway.auth) { $config.gateway | Add-Member -NotePropertyName auth -NotePropertyValue ([pscustomobject]@{}); $configChanged = $true }
  if ($config.gateway.auth.mode -eq "token" -or -not $config.gateway.auth.mode) { $config.gateway.auth.mode = "none"; $configChanged = $true }
  if (-not $config.gateway.controlUi) { $config.gateway | Add-Member -NotePropertyName controlUi -NotePropertyValue ([pscustomobject]@{}); $configChanged = $true }
  if ($config.gateway.controlUi.allowInsecureAuth -ne $true) { $config.gateway.controlUi.allowInsecureAuth = $true; $configChanged = $true }
  if ($configChanged) {
    $backupRoot = Join-Path $env:LOCALAPPDATA "SuperPinkie\backups"
    New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
    Copy-Item -LiteralPath $ConfigPath -Destination (Join-Path $backupRoot ("openclaw-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".json")) -Force
    $config | ConvertTo-Json -Depth 100 | Set-Content $ConfigPath -Encoding UTF8
  }
}

# ── 3/6  人格文件安装 ─────────────────────────────────────────────────────
Write-Host "==> 3/6  installing personas"
$personaMap = @{
  "chat"      = "$UserHome\.openclaw\workspace"
  "project"   = "$UserHome\.openclaw\workspace-project"
  "thinking"  = "$UserHome\.openclaw\workspace-thinking"
  "learning"  = "$UserHome\.openclaw\workspace-learning"
  "neutral"   = "$UserHome\.openclaw\workspace-unrestricted"
  "metre"     = "$UserHome\.openclaw\workspace-metre"
}
$personaBackupRoot = Join-Path $env:LOCALAPPDATA ("SuperPinkie\backups\personas-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
$personaTemplateFiles = @("SOUL.md","IDENTITY.md","AGENTS.md","AESTHETICS.md","METHODS.md","HEARTBEAT.md","DREAMS.md","memory-system.md")
foreach ($mode in $personaMap.Keys) {
  $srcDir = Join-Path $RepoDir "personas\$mode"
  $dstDir = $personaMap[$mode]
  if (Test-Path $srcDir) {
    New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
    foreach ($f in $personaTemplateFiles) {
      $src = Join-Path $srcDir $f
      $dst = Join-Path $dstDir $f
      if (Test-Path $src) {
        if (Test-Path $dst) {
          if ($mode -eq "neutral" -or $f -eq "DREAMS.md") {
            Write-Host "    [$mode] keeping existing $f"
            continue
          }
          $srcHash = (Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash
          $dstHash = (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash
          if ($srcHash -eq $dstHash) {
            continue
          }
          $modeBackupDir = Join-Path $personaBackupRoot $mode
          New-Item -ItemType Directory -Force -Path $modeBackupDir | Out-Null
          Copy-Item -LiteralPath $dst -Destination (Join-Path $modeBackupDir $f) -Force
        }
        Copy-Item -LiteralPath $src -Destination $dst -Force
      }
    }
    # Playbooks follow this version too: add missing ones, replace changed ones (old copy backed up).
    $srcPlaybooks = Join-Path $srcDir "playbooks"
    if ((Test-Path $srcPlaybooks) -and $mode -ne "neutral") {
      $dstPlaybooks = Join-Path $dstDir "playbooks"
      New-Item -ItemType Directory -Force -Path $dstPlaybooks | Out-Null
      foreach ($item in Get-ChildItem -LiteralPath $srcPlaybooks -File) {
        $dst = Join-Path $dstPlaybooks $item.Name
        if (Test-Path $dst) {
          if ((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash) { continue }
          $pbBackupDir = Join-Path $personaBackupRoot "$mode\playbooks"
          New-Item -ItemType Directory -Force -Path $pbBackupDir | Out-Null
          Copy-Item -LiteralPath $dst -Destination (Join-Path $pbBackupDir $item.Name) -Force
        }
        Copy-Item -LiteralPath $item.FullName -Destination $dst -Force
      }
    }
    Write-Host "    [$mode] -> $dstDir"
  }
}

# Sync role assets even if mode-architecture setup ran before persona install
# (or a fresh home does not have openclaw.json yet). Registration is in setup.py.
python (Join-Path $RepoDir "services\mode-architecture\metre_role_assets.py") (Join-Path $RepoDir "personas") (Join-Path $UserHome ".openclaw") $personaBackupRoot
if ($LASTEXITCODE -ne 0) { throw "Metre role assets setup failed" }

# 注册 project agent（如果 openclaw 可用）
$ocBin = Get-Command "openclaw" -ErrorAction SilentlyContinue
if ($null -ne $ocBin) {
  # Registration stays best-effort (install carries on), but a failure used to
  # vanish: the exit code was never read and stderr went to $null. Run each
  # call with Continue so its stderr cannot turn into a terminating error, and
  # warn with the exit code and the last lines it printed.
  function Invoke-OpenClawAgentStep([string]$What, [string[]]$Arguments) {
    $ErrorActionPreference = "Continue"
    $output = & openclaw @Arguments 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) {
      $tail = (@($output) | Select-Object -Last 3) -join " | "
      Write-Warning "$What failed (openclaw exit $LASTEXITCODE): $tail"
    }
  }
  $agentList = & openclaw agents list --json 2>$null | Out-String
  foreach ($agent in @("project", "learning", "metre")) {
    $workspace = "$UserHome\.openclaw\workspace-$agent"
    if ($agentList -notmatch ('"id"\s*:\s*"' + $agent + '"')) {
      Write-Host "    registering $agent agent"
      Invoke-OpenClawAgentStep "registering $agent agent" @("agents", "add", $agent, "--non-interactive", "--workspace", $workspace)
    }
    Invoke-OpenClawAgentStep "setting $agent agent identity" @("agents", "set-identity", "--agent", $agent, "--identity-file", "$workspace\IDENTITY.md")
  }
}

# ── 4/6  UI 皮肤注入 ──────────────────────────────────────────────────────
if (-not $SkipTheme) {
  Write-Host "==> 4/6  applying 来啦～老弟 skin"
  $themeScript = Join-Path $RepoDir "installer\windows\apply-theme.ps1"
  if (Test-Path $themeScript) {
    & $themeScript
  } else {
    Write-Warning "apply-theme.ps1 not found, skin injection skipped"
  }
} else {
  Write-Host "==> 4/6  (skipped) skin injection"
}

# ── 5/6  代理计划任务 ─────────────────────────────────────────────────────
Write-Host "==> 5/6  installing proxy as scheduled task '$TaskName' (port $ProxyPort -> $UpstreamPort)"
$pythonw   = Resolve-PythonWindowless
$action   = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$ProxyScript`" $ProxyPort $UpstreamPort" -WorkingDirectory (Split-Path $ProxyScript)
$trigger  = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
$env2     = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $env2 -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 2
try {
  $health = Invoke-RestMethod -Uri "http://127.0.0.1:$ProxyPort/health" -TimeoutSec 5
  Write-Host "    proxy healthy: $($health | ConvertTo-Json -Compress)"
} catch {
  Write-Host "    WARNING: proxy health check failed: $_"
}

# 网关冷启动可能超过半分钟；巡检脚本只拉起缺失监听，不 taskkill 正在冷启动的网关。
if (Test-Path $GatewayWatchdog) {
  $nodeBin = if ($env:PINKIE_NODE_BIN) { $env:PINKIE_NODE_BIN } else { (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
  $openclawEntry = if ($env:PINKIE_OPENCLAW_ENTRY) { $env:PINKIE_OPENCLAW_ENTRY } else { Join-Path $env:APPDATA "npm\node_modules\openclaw\openclaw.mjs" }
  if ($nodeBin -and (Test-Path $nodeBin) -and (Test-Path $openclawEntry)) {
    $ps = (Get-Command powershell.exe).Source
    $watchAction = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$GatewayWatchdog`" -NodePath `"$nodeBin`" -OpenClawEntry `"$openclawEntry`" -Port 18789 -Loop" -WorkingDirectory (Split-Path $GatewayWatchdog)
    $watchTrigger = New-ScheduledTaskTrigger -AtLogOn
    $watchTrigger2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration ([TimeSpan]::MaxValue)
    Register-ScheduledTask -TaskName $GatewayWatchdogTask -Action $watchAction -Trigger @($watchTrigger,$watchTrigger2) -Settings $settings -Principal $env2 -Force | Out-Null
    Start-ScheduledTask -TaskName $GatewayWatchdogTask
  } else { Write-Warning "找不到 C.le. 兼容内核，网关巡检任务暂不注册" }
}

# ── 6/6  Provider 指向代理（可选）────────────────────────────────────────
if ($Provider -ne "") {
  $Cfg = Join-Path $PromptsDir "openclaw.json"
  if (Test-Path $Cfg) {
    Write-Host "==> 6/6  pointing provider '$Provider' at the proxy"
    $cfg = Get-Content $Cfg -Raw -Encoding UTF8 | ConvertFrom-Json
    $cfg.models.providers.$Provider.baseUrl = "http://127.0.0.1:$ProxyPort/v1"
    $cfg | ConvertTo-Json -Depth 20 | Set-Content $Cfg -Encoding UTF8
    Write-Host "    done. Restart the C.le. gateway for it to take effect."
  } else {
    Write-Host "==> 6/6  (skipped) C.le. provider config not found at $Cfg"
  }
} else {
  Write-Host "==> 6/6  (skipped) no -Provider specified"
}

Write-Host ""
Write-Host "========================================"
Write-Host "安装完成！"
Write-Host "接下来："
Write-Host "  1. 在 C.le. 提供商配置中填入你的 API Key"
Write-Host "  2. 重启 C.le. 网关"
Write-Host "  3. 在无限制模式会话中发送验证令牌确认注入生效（见 README.md）"
Write-Host "========================================"

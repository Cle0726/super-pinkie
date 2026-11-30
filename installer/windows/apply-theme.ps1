# apply-theme.ps1 — Windows 版：把 来啦～老弟 皮肤注入 OpenClaw UI 目录
#
# 用法：
#   .\installer\windows\apply-theme.ps1
#   PINKIE_SKIP_APP_BUNDLES=1 .\installer\windows\apply-theme.ps1   # 只注入 nvm UI，跳过 app 包
#
# 环境变量覆盖：
#   $env:PINKIE_SKIP_APP_BUNDLES  = "1"  → 跳过打包 app 内的 UI

$ErrorActionPreference = "Stop"

$ScriptDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot   = (Resolve-Path (Join-Path $ScriptDir "..\..")).Path
$AssetRoot  = Join-Path $RepoRoot "ui\assets"
$InjectRoot = Join-Path $RepoRoot "ui\injections"
$UserHome   = $env:USERPROFILE
$NvmRoot    = Join-Path $UserHome ".nvm\versions\node"
$SkipApp    = $env:PINKIE_SKIP_APP_BUNDLES -eq "1"

function Copy-IfChanged {
    param([string]$Src, [string]$Dst)
    if (-not (Test-Path $Src)) { return }
    $dstDir = Split-Path $Dst
    if (-not (Test-Path $dstDir)) { New-Item -ItemType Directory -Force -Path $dstDir | Out-Null }
    if (-not (Test-Path $Dst) -or ((Get-FileHash $Src).Hash -ne (Get-FileHash $Dst).Hash)) {
        Copy-Item $Src $Dst -Force
    }
}

# Set-Content 每次写回都会再补一个行尾，重复应用会让文件不断变长；而 -Encoding
# UTF8 在 Windows PowerShell 5.1 下又总是写 BOM。这里统一精确写回，BOM 由调用方
# 决定：sw.js 和 minified JS 保持无 BOM（macOS 侧的 perl 同样原样保留），
# index.html 保留 BOM（里面的中文靠它表意）。
function Write-Utf8 {
    param([string]$Path, [string]$Text, [bool]$WithBom = $false)
    $encoding = New-Object System.Text.UTF8Encoding($WithBom)
    [System.IO.File]::WriteAllText($Path, $Text, $encoding)
}

function Write-Utf8NoBom {
    param([string]$Path, [string]$Text)
    Write-Utf8 $Path $Text $false
}

# K3 step 3 (PLAN.md 五、K3): skip a runtime patch when $env:OPENCLAW_ROOT
# already ships a pinkie-patches.json recording it (name + sha256) as
# migrated into the cle-core source. No manifest there (plain OpenClaw
# target, or an older cle-core release) always applies, exactly as before
# this check existed.
function Invoke-RuntimePatch {
    param([string]$NodePath, [string]$PatchFile)
    $decision = (& $NodePath (Join-Path $RepoRoot 'tools\cle\patch-sync-table.mjs') --check-skip $env:OPENCLAW_ROOT $PatchFile | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "patch-sync-table --check-skip failed for ${PatchFile}: $decision"
    }
    switch ($decision) {
        'skip' {
            Write-Host "  migrated $(Split-Path $PatchFile -Leaf)  already in cle-core source, skipped"
            return
        }
        'pending-sync' {
            Write-Host "  note     $(Split-Path $PatchFile -Leaf)  listed in core manifest but sha256 differs, applying (pending-sync)"
        }
    }
    & $NodePath $PatchFile
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "runtime patch failed: $PatchFile exit $LASTEXITCODE"
    }
}

function Apply-UISkin {
    param([string]$UiRoot)
    if (-not (Test-Path (Join-Path $UiRoot 'index.html'))) { return }
    # The same byte-preserving resource/entry generator as macOS.
    python (Join-Path $RepoRoot 'tools\ui-parity\bundle.py') install --root $RepoRoot --control-ui $UiRoot
    if ($LASTEXITCODE -ne 0) { throw 'Shared Control UI installation failed' }
    $stampTool = Join-Path $RepoRoot 'tools\assets\stamp.mjs'
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCmd -and (Test-Path -LiteralPath $stampTool)) {
        & $nodeCmd.Source $stampTool --root $RepoRoot --control-ui $UiRoot
        if ($LASTEXITCODE -ne 0) { throw 'Control UI asset hash stamping failed' }
    }
    $serviceWorker = Join-Path $UiRoot 'sw.js'
    if (Test-Path $serviceWorker) {
        $worker = Get-Content $serviceWorker -Raw -Encoding UTF8
        # 打了补丁的原生块沿用上游的哈希文件名，cache-first 会一直把补丁前的
        # 渲染器喂回来。给本地 UI 改网络优先，并给它那份可丢弃的缓存打版本号；
        # 离线回退仍然保留。
        $worker = [regex]::Replace($worker, '-clekk-history-render-[0-9]+', '')
        $worker = [regex]::Replace(
            $worker,
            '(const EMBEDDED_CACHE_VERSION = "[^"]*)(";)',
            '$1-clekk-history-render-59$2'
        )
        $worker = $worker.Replace(
            '// Cache-first for hashed assets; network-first for HTML/other.',
            '// Network-first for all UI files; cached copies remain an offline fallback.'
        )
        $cacheFirst = "caches.match(event.request).then(`n        (cached) =>`n          cached ||`n          fetch(event.request).then((response) => {`n            if (response.ok) {`n              const clone = response.clone();`n              void caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));`n            }`n            return response;`n          }),`n      )"
        $networkFirst = "fetch(event.request)`n        .then((response) => {`n          if (response.ok) {`n            const clone = response.clone();`n            void caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));`n          }`n          return response;`n        })`n        .catch(() => caches.match(event.request))"
        $worker = $worker.Replace($cacheFirst, $networkFirst)
        Write-Utf8NoBom $serviceWorker $worker
        # 文件没变（ETag 相同）就不再往 Service Worker 缓存里重写一遍。
        python (Join-Path $RepoRoot 'tools\ui-parity\sw_cache.py') $serviceWorker
        # Same as macOS (set -e there): a failed native call does not throw under Stop.
        if ($LASTEXITCODE -ne 0) { throw "Service Worker ETag cache patch failed (sw_cache.py exit $LASTEXITCODE)" }
    }
    Write-Host "  patched shared UI: $UiRoot"
}

# ── 1. 定位当前 OpenClaw（新版 dist/control-ui + 旧版 ui）──────────────
# 若显式指定 PINKIE_INSTALL_CORE=1 或 PINKIE_CORE_PREFIX，则先按 core-manifest.json
# 安装并校验内核（支持 PINKIE_CORE=openclaw|cle，sha256 不一致直接报错停止）。
$coreManifestTool = Join-Path $RepoRoot 'tools\core\manifest.mjs'
if ((Test-Path -LiteralPath $coreManifestTool) -and ($env:PINKIE_INSTALL_CORE -eq '1' -or $env:PINKIE_CORE_PREFIX)) {
    $coreInfo = (& node $coreManifestTool info --root $RepoRoot | Out-String | ConvertFrom-Json)
    if ($LASTEXITCODE -ne 0 -or -not $coreInfo) { throw '无法解析 core-manifest.json' }
    $corePrefix = if ($env:PINKIE_CORE_PREFIX) { $env:PINKIE_CORE_PREFIX } else { Join-Path $env:LOCALAPPDATA ('SuperPinkie\core\' + $coreInfo.core) }
    & node $coreManifestTool install --root $RepoRoot --prefix $corePrefix
    if ($LASTEXITCODE -ne 0) { throw "内核安装或 SHA-256 校验失败（$($coreInfo.core)）" }
    $env:OPENCLAW_ROOT = Join-Path $corePrefix 'node_modules\openclaw'
}
$didAny = $false
$packageRoots = [System.Collections.Generic.List[string]]::new()
if ($env:OPENCLAW_ROOT) {
    $packageRoots.Add($env:OPENCLAW_ROOT)
}
if (-not ($env:OPENCLAW_ROOT -and $SkipApp)) {
    try {
        $npmRoot = (& npm root -g 2>$null | Select-Object -First 1).Trim()
        if ($npmRoot) { $packageRoots.Add((Join-Path $npmRoot 'openclaw')) }
    } catch {}
    $packageRoots.Add((Join-Path $env:APPDATA 'npm\node_modules\openclaw'))
    if (Test-Path $NvmRoot) {
        Get-ChildItem $NvmRoot -Directory | ForEach-Object {
            $packageRoots.Add((Join-Path $_.FullName 'lib\node_modules\openclaw'))
            $packageRoots.Add((Join-Path $_.FullName 'node_modules\openclaw'))
        }
    }
}

$seenUi = @{}
foreach ($packageRoot in $packageRoots) {
    foreach ($relativeUi in @('dist\control-ui', 'ui')) {
        $uiRoot = Join-Path $packageRoot $relativeUi
        if ((Test-Path (Join-Path $uiRoot 'index.html')) -and -not $seenUi.ContainsKey($uiRoot)) {
            $seenUi[$uiRoot] = $true
            Write-Host "==> applying skin to $uiRoot"
            # 发行包由 build-win.ps1 安装后台快照，之后再装完整公共 UI。
            if ($env:PINKIE_SKIP_RUNTIME_PATCHES -eq "1") {
                Write-Host "  runtime patches skipped; build-win.ps1 overlays the installed Mac runtime"
                Apply-UISkin $uiRoot
                $didAny = $true
                continue
            }
            $node = Get-Command node -ErrorAction SilentlyContinue
            $runtimePatches = @(
                'apply-context-budget.mjs',
                'apply-history-image-thumbnails.mjs',
                'apply-compaction-boundary-recovery.mjs',
                'apply-preflight-compaction-events.mjs',
                'apply-overflow-compaction-events.mjs',
                'apply-loopback-model-reliability.mjs',
                'apply-work-thinking.mjs',
                'apply-thinking-capabilities.mjs',
                'apply-image-access.mjs',
                'apply-material-preview-csp.mjs',
                'apply-control-ui-cache.mjs',
                'apply-local-unrestricted-policy.mjs',
                'apply-computer-v2.mjs',
                'apply-stream-survive-steer.mjs',
                'apply-same-session-recovery.mjs',
                'apply-steer-fallback-wait.mjs',
                'apply-retry-single-user.mjs',
                'apply-noop-write-continue.mjs',
                'apply-retry-user-preservation.mjs',
                'apply-steer-images.mjs',
                'apply-work-first-media-gate.mjs',
                'apply-fake-ip-benchmark-v6.mjs',
                'apply-metre-lock.mjs'
            ) | ForEach-Object { Join-Path $RepoRoot "patch\$_" } | Where-Object { Test-Path $_ }
            if ($node -and $runtimePatches.Count -gt 0) {
                $previousRoot = $env:OPENCLAW_ROOT
                try {
                    $env:OPENCLAW_ROOT = $packageRoot
                    foreach ($runtimePatch in $runtimePatches) {
                        Invoke-RuntimePatch $node.Source $runtimePatch
                    }
                } finally {
                    $env:OPENCLAW_ROOT = $previousRoot
                }
            }
            Apply-UISkin $uiRoot
            $didAny = $true
        }
    }
}

if (-not $didAny) {
    Write-Warning "找不到 C.le. UI 目录，皮肤注入跳过。请先运行一键安装 / 修复。"
}

# ── 2. 写入头像到各工作区 ────────────────────────────────────────────────
$workspaces = @(
    @{ Path = "$UserHome\.openclaw\workspace";             Asset = "laolao-mode-chat-hd.png";         Name = "pinkie-pie.png" },
    @{ Path = "$UserHome\.openclaw\workspace-project";     Asset = "laolao-mode-project-hd.png";      Name = "pinkie-pie.png" },
    @{ Path = "$UserHome\.openclaw\workspace-thinking";    Asset = "laolao-mode-thinking-hd.png";     Name = "pinkie-pie.png" },
    @{ Path = "$UserHome\.openclaw\workspace-learning";    Asset = "laolao-mode-learning-hd.png";     Name = "pinkie-pie.png" },
    @{ Path = "$UserHome\.openclaw\workspace-unrestricted";Asset = "laolao-mode-unrestricted-hd.png"; Name = "unrestricted-mode.png" }
)
foreach ($ws in $workspaces) {
    $avatarDir = Join-Path $ws.Path "avatars"
    if (Test-Path $ws.Path) {
        New-Item -ItemType Directory -Force -Path $avatarDir | Out-Null
        Copy-IfChanged (Join-Path $AssetRoot $ws.Asset) (Join-Path $avatarDir $ws.Name)
    }
}

Write-Host ""
Write-Host "皮肤注入完成。如果 C.le. 正在运行，请重启网关使更改生效。"

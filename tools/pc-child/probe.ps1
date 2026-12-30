# 验证一件事：碧琪在第二个桌面里点和打字时，用户自己的鼠标、前台窗口、剪贴板会不会被动到；
# 第二个桌面的窗口最小化、藏起来以后还能不能操作。只在一次性的测试机上跑。
# 用法：powershell -STA -ExecutionPolicy Bypass -File probe.ps1 [-KeepRendering] [-Delegate]
param([switch]$KeepRendering, [switch]$Delegate, [string]$Out = 'proof')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Path "$PSScriptRoot\ChildDesktop.cs" -ReferencedAssemblies System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class Outer {
  [DllImport("user32")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32")] public static extern bool GetCursorPos(out Point p);
  [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
}
'@
$dir = 'C:\pinkie-child-probe'
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$client = 'HKCU:\Software\Microsoft\Terminal Server Client'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item "$PSScriptRoot\inside.ps1" $dir

$report = [ordered]@{
    keepRendering = [bool]$KeepRendering; delegate = [bool]$Delegate
    os = (Get-CimInstance Win32_OperatingSystem).Caption
    parentSession = [Diagnostics.Process]::GetCurrentProcess().SessionId
}
$report.parentSession | Set-Content "$dir\parent-session.txt"

function Pump($ms) {
    $until = (Get-Date).AddMilliseconds($ms)
    while ((Get-Date) -lt $until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 15 }
}
function Wait-File($path, $seconds) {
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) { if (Test-Path $path) { return $true }; Pump 200 }
    return (Test-Path $path)
}

$form = $null; $rdp = $null
function Step($text) { Write-Host "$(Get-Date -Format HH:mm:ss) $text" }
$watch = Start-Process powershell -NoNewWindow -PassThru -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$PSScriptRoot\watch.ps1"
try {
    Step '开始'
    foreach ($key in $client, $run) { if (-not (Test-Path $key)) { New-Item -Force $key | Out-Null } }
    if ($KeepRendering) { Set-ItemProperty $client RemoteDesktop_SuppressWhenMinimized 2 -Type DWord }
    else { Remove-ItemProperty $client RemoteDesktop_SuppressWhenMinimized -ErrorAction SilentlyContinue }
    if ($Delegate) {
        # 系统不肯自动把当前账号带进子会话时才用：只放行本机。
        $policy = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\CredentialsDelegation'
        foreach ($pair in @(@('AllowDefaultCredentials', 'ConcatenateDefaults_AllowDefault'), @('AllowDefCredentialsWhenNTLMOnly', 'ConcatenateDefaults_AllowDefNTLMOnly'))) {
            New-Item -Force "$policy\$($pair[0])" | Out-Null
            Set-ItemProperty "$policy\$($pair[0])" 1 'TERMSRV/*'
            Set-ItemProperty $policy $pair[0] 1 -Type DWord
            Set-ItemProperty $policy $pair[1] 1 -Type DWord
        }
    }
    Step '开启子会话'
    [PinkieChild.Sessions]::Enable()
    $report.enabled = [PinkieChild.Sessions]::Enabled()
    Set-ItemProperty $run PinkieChildProbe "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dir\inside.ps1`""

    $clsid = '{A0C63C30-F08D-4AB4-907C-34905D770C7D}', '{8B918B82-7985-4C24-89DF-C33AD2BBFBCD}', '{54D38BF7-B1EF-4479-9674-1BD6EA465258}' |
        Where-Object { Test-Path "Registry::HKEY_CLASSES_ROOT\CLSID\$_" } | Select-Object -First 1
    if (-not $clsid) { throw '这台电脑没有远程桌面控件。' }
    $report.control = $clsid

    Set-Clipboard -Value 'PARENT-CLIP'
    $form = New-Object Windows.Forms.Form
    $form.Text = '碧琪的桌面'; $form.ClientSize = '1024,768'; $form.StartPosition = 'Manual'; $form.Location = '0,0'
    $rdp = New-Object PinkieChild.Host($clsid)
    $rdp.Dock = 'Fill'
    $form.Controls.Add($rdp)
    Step '显示窗口'
    $form.Show(); Pump 500
    Step '连接'
    $rdp.Start(1024, 768, $false)
    Step "连接已发出，state=$($rdp.Link)"
    $report.skipped = $rdp.Skipped

    $states = New-Object Collections.Generic.List[string]
    $until = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $until -and -not (Test-Path "$dir\ready.txt")) {
        $now = "$($rdp.Link)/$([PinkieChild.Sessions]::ChildId())"
        if ($states.Count -eq 0 -or $states[$states.Count - 1] -ne $now) { $states.Add($now); Step "state/child=$now" }
        Pump 1000
    }
    $report.states = $states -join ' '
    $report.childSession = [PinkieChild.Sessions]::ChildId()
    if (-not (Test-Path "$dir\ready.txt")) {
        $report.connect = "没连上或子会话里的程序没启动：state=$($rdp.Link) $($rdp.Why)"
        try {
            $shot = New-Object Drawing.Bitmap 1024, 768
            $form.DrawToBitmap($shot, (New-Object Drawing.Rectangle 0, 0, 1024, 768))
            $shot.Save("$Out\not-connected.png"); $shot.Dispose()
        } catch {}
    } else {
        $report.connect = 'ok'
        Pump 3000
        $rounds = [ordered]@{
            visible   = { $form.Show(); $form.WindowState = 'Normal' }
            minimized = { $form.WindowState = 'Minimized' }
            hidden    = { $form.WindowState = 'Normal'; $form.Location = '-4000,-4000' }
        }
        foreach ($name in $rounds.Keys) {
            Step "一轮：$name"
            & $rounds[$name]; Pump 4000
            [void][Outer]::SetCursorPos(17, 23)
            $front = [Outer]::GetForegroundWindow()
            New-Item -ItemType File -Force "$dir\go-$name.txt" | Out-Null
            $got = Wait-File "$dir\result-$name.json" 40
            $p = New-Object Drawing.Point
            [void][Outer]::GetCursorPos([ref]$p)
            $report["$name"] = [ordered]@{
                child = $(if ($got) { Get-Content -Raw -Encoding UTF8 "$dir\result-$name.json" | ConvertFrom-Json } else { '没有回应' })
                userCursor = "$($p.X),$($p.Y)"
                userCursorUntouched = ($p.X -eq 17 -and $p.Y -eq 23)
                userFrontUntouched = ([Outer]::GetForegroundWindow() -eq $front)
                userClipboard = (Get-Clipboard -Raw)
            }
        }
    }
} catch {
    $report.error = $_.Exception.ToString()
} finally {
    Step '收尾'
    if ($watch -and -not $watch.HasExited) { Stop-Process -Id $watch.Id -Force -ErrorAction SilentlyContinue }
    New-Item -ItemType File -Force "$dir\stop.txt" -ErrorAction SilentlyContinue | Out-Null
    if (Test-Path "$dir\inside-error.txt") { $report.insideError = Get-Content -Raw "$dir\inside-error.txt" }
    $report.sessions = (query session 2>&1 | Out-String)
    Remove-ItemProperty $run PinkieChildProbe -ErrorAction SilentlyContinue
    if ($rdp) { $rdp.Stop() }
    if ($form) { $form.Close() }
    try { [PinkieChild.Sessions]::Logoff([PinkieChild.Sessions]::ChildId()) } catch { $report.logoff = $_.Exception.Message }
    $json = $report | ConvertTo-Json -Depth 6
    $name = "summary-$(if ($KeepRendering) { 'keep' } else { 'default' })$(if ($Delegate) { '-delegate' }).json"
    $json | Set-Content -Encoding UTF8 "$Out\$name"
    $json
}

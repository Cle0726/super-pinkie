# 验一件事：碧琪在第二个桌面里点和打字时，你自己的鼠标、前台窗口、剪贴板会不会被动到；
# 第二个桌面的窗口最小化、藏起来以后她还能不能操作。
# 真机：双击 check-on-real-pc.cmd（要管理员，家庭版不支持），弹出 Windows 登录框时输一次自己的密码。
# -Local 不开第二个桌面，只在当前桌面把两个脚本走一遍，用来查脚本本身有没有错。
param([switch]$KeepRendering, [switch]$Local, [string]$Out = (Join-Path $PSScriptRoot 'proof'))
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
    local = [bool]$Local; keepRendering = [bool]$KeepRendering
    os = (Get-CimInstance Win32_OperatingSystem).Caption
    parentSession = [Diagnostics.Process]::GetCurrentProcess().SessionId
}
# 里面的脚本靠这个认出自己是不是在第二个桌面；本地走脚本时故意写 -1。
$(if ($Local) { -1 } else { $report.parentSession }) | Set-Content "$dir\parent-session.txt"

function Step($text) { Write-Host "$(Get-Date -Format HH:mm:ss) $text" }
function Pump($ms) {
    $until = (Get-Date).AddMilliseconds($ms)
    while ((Get-Date) -lt $until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 15 }
}
function Wait-File($path, $seconds) {
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) { if (Test-Path $path) { return $true }; Pump 200 }
    return (Test-Path $path)
}

$form = $null; $rdp = $null; $wasEnabled = $true; $oldSuppress = $null
try {
    Set-Clipboard -Value 'PARENT-CLIP'
    if ($Local) {
        Step '本地走一遍脚本'
        Start-Process powershell -ArgumentList '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', "$dir\inside.ps1"
    } else {
        foreach ($key in $client, $run) { if (-not (Test-Path $key)) { New-Item -Force $key | Out-Null } }
        $oldSuppress = (Get-ItemProperty $client).RemoteDesktop_SuppressWhenMinimized
        if ($KeepRendering) { Set-ItemProperty $client RemoteDesktop_SuppressWhenMinimized 2 -Type DWord }
        Step '开启子会话'
        $wasEnabled = [PinkieChild.Sessions]::Enabled()
        [PinkieChild.Sessions]::Enable()
        $report.enabled = [PinkieChild.Sessions]::Enabled()
        Set-ItemProperty $run PinkieChildProbe "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dir\inside.ps1`""
        $clsid = '{A0C63C30-F08D-4AB4-907C-34905D770C7D}', '{8B918B82-7985-4C24-89DF-C33AD2BBFBCD}', '{54D38BF7-B1EF-4479-9674-1BD6EA465258}' |
            Where-Object { Test-Path "Registry::HKEY_CLASSES_ROOT\CLSID\$_" } | Select-Object -First 1
        if (-not $clsid) { throw '这台电脑没有远程桌面控件。' }
        $report.control = $clsid
        $form = New-Object Windows.Forms.Form
        $form.Text = '碧琪的桌面'; $form.ClientSize = '1024,768'; $form.StartPosition = 'Manual'; $form.Location = '0,0'
        $rdp = New-Object PinkieChild.Host($clsid)
        $rdp.Dock = 'Fill'
        $form.Controls.Add($rdp)
        $form.Show(); Pump 500
        Step '连接第二个桌面（弹出登录框就输一次密码）'
        $rdp.Start(1024, 768, $false)
        $report.skipped = $rdp.Skipped
    }

    $until = (Get-Date).AddSeconds(180)
    $last = ''
    while ((Get-Date) -lt $until -and -not (Test-Path "$dir\ready.txt")) {
        if ($rdp) {
            $now = "state=$($rdp.Link) child=$([PinkieChild.Sessions]::ChildId())"
            if ($now -ne $last) { $last = $now; Step $now }
        }
        Pump 1000
    }
    if (-not (Test-Path "$dir\ready.txt")) {
        $report.connect = "没连上，或第二个桌面里的脚本没启动。$last $(if ($rdp) { $rdp.Why })"
    } else {
        $report.connect = 'ok'
        Pump 3000
        $rounds = [ordered]@{
            visible   = { if ($form) { $form.Show(); $form.WindowState = 'Normal' } }
            minimized = { if ($form) { $form.WindowState = 'Minimized' } }
            hidden    = { if ($form) { $form.WindowState = 'Normal'; $form.Location = '-4000,-4000' } }
        }
        foreach ($name in $rounds.Keys) {
            Step "试一轮：$name"
            & $rounds[$name]; Pump 3000
            [void][Outer]::SetCursorPos(17, 23)
            Set-Clipboard -Value 'PARENT-CLIP'
            $front = [Outer]::GetForegroundWindow()
            New-Item -ItemType File -Force "$dir\go-$name.txt" | Out-Null
            $got = Wait-File "$dir\result-$name.json" 40
            $p = New-Object Drawing.Point
            [void][Outer]::GetCursorPos([ref]$p)
            $report[$name] = [ordered]@{
                child = $(if ($got) { Get-Content -Raw -Encoding UTF8 "$dir\result-$name.json" | ConvertFrom-Json } else { $null })
                userCursorUntouched = ($p.X -eq 17 -and $p.Y -eq 23)
                userFrontUntouched = ([Outer]::GetForegroundWindow() -eq $front)
                userClipboardUntouched = ((Get-Clipboard -Raw) -eq 'PARENT-CLIP')
            }
        }
    }
} catch {
    $report.error = $_.Exception.Message
} finally {
    Step '收尾'
    New-Item -ItemType File -Force "$dir\stop.txt" -ErrorAction SilentlyContinue | Out-Null
    if (Test-Path "$dir\inside-error.txt") { $report.insideError = Get-Content -Raw -Encoding UTF8 "$dir\inside-error.txt" }
    if (-not $Local) {
        Remove-ItemProperty $run PinkieChildProbe -ErrorAction SilentlyContinue
        if ($rdp) { $rdp.Stop() }
        if ($form) { $form.Close() }
        try { [PinkieChild.Sessions]::Logoff([PinkieChild.Sessions]::ChildId()) } catch { $report.logoff = $_.Exception.Message }
        if (-not $wasEnabled) { try { [PinkieChild.Sessions]::Disable() } catch {} }
        if ($KeepRendering) {
            if ($null -eq $oldSuppress) { Remove-ItemProperty $client RemoteDesktop_SuppressWhenMinimized -ErrorAction SilentlyContinue }
            else { Set-ItemProperty $client RemoteDesktop_SuppressWhenMinimized $oldSuppress -Type DWord }
        }
    }
    $json = $report | ConvertTo-Json -Depth 6
    $json | Set-Content -Encoding UTF8 (Join-Path $Out 'summary.json')
    $json
    $yes = { param($ok) if ($ok) { '是' } else { '否' } }
    foreach ($name in 'visible', 'minimized', 'hidden') {
        $r = $report[$name]
        if (-not $r) { continue }
        $c = $r.child
        Write-Host ("{0}：里面点到了 {1}，打出字了 {2}，复制组合键可用 {3}；你的鼠标没动 {4}，前台没变 {5}，剪贴板没变 {6}" -f $name,
            (& $yes ($c.clicks -ge 1)), (& $yes ($c.typed -eq "hello $name")), (& $yes ($c.childClipboard -eq "hello $name")),
            (& $yes $r.userCursorUntouched), (& $yes $r.userFrontUntouched), (& $yes $r.userClipboardUntouched))
    }
}

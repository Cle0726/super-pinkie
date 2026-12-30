# 在第二个桌面里跑：开一个自己的测试窗口，按指令用本会话的鼠标键盘点和打字，把结果写回文件。
# 只给 probe.ps1 用，不是产品代码。
$ErrorActionPreference = 'Stop'
$dir = 'C:\pinkie-child-probe'
$me = [Diagnostics.Process]::GetCurrentProcess().SessionId
try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    # 同一个开机自启项也会在别的新会话里跑，只认子会话。
    if ($me -eq [int](Get-Content "$dir\parent-session.txt")) { exit }
    Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class PinkieInput {
  [DllImport("user32")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32")] public static extern void mouse_event(uint flags,int dx,int dy,uint data,UIntPtr extra);
  [DllImport("user32")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] public static extern bool GetCursorPos(out Point p);
}
'@
    $form = New-Object Windows.Forms.Form
    $form.Text = 'pinkie child probe'
    $form.StartPosition = 'Manual'; $form.Location = '60,60'; $form.ClientSize = '420,200'
    $form.TopMost = $true
    $form.BackColor = [Drawing.Color]::FromArgb(30, 180, 90)
    $box = New-Object Windows.Forms.TextBox; $box.Location = '20,20'; $box.Width = 380
    $button = New-Object Windows.Forms.Button; $button.Location = '20,70'; $button.Size = '160,50'; $button.Text = 'click me'
    $script:clicks = 0
    $button.Add_Click({ $script:clicks++ })
    $form.Controls.AddRange(@($box, $button))

    function Pump($ms) {
        $until = (Get-Date).AddMilliseconds($ms)
        while ((Get-Date) -lt $until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 15 }
    }
    function Run-Round($name) {
        $result = [ordered]@{ round = $name; session = $me }
        try {
            $box.Text = ''; $script:clicks = 0
            [void][PinkieInput]::SetForegroundWindow($form.Handle); $form.Activate(); Pump 300
            $p = $button.PointToScreen((New-Object Drawing.Point 80, 25))
            $result.moved = [PinkieInput]::SetCursorPos($p.X, $p.Y); Pump 100
            [PinkieInput]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
            [PinkieInput]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Pump 300
            [void]$box.Focus(); Pump 100
            [Windows.Forms.SendKeys]::SendWait("hello $name"); Pump 400
            $result.typed = $box.Text
            # 组合键：后台消息发不了的那一类，这里走本会话的真实输入。
            [Windows.Forms.Clipboard]::SetText('CHILD-before')
            [Windows.Forms.SendKeys]::SendWait('{END}+{HOME}'); Pump 200
            $result.selected = $box.SelectionLength
            [Windows.Forms.SendKeys]::SendWait('^c'); Pump 300
            $result.childClipboard = [Windows.Forms.Clipboard]::GetText()
            $result.clicks = $script:clicks
            $cursor = New-Object Drawing.Point
            [void][PinkieInput]::GetCursorPos([ref]$cursor)
            $result.cursor = "$($cursor.X),$($cursor.Y)"
            $result.front = ([PinkieInput]::GetForegroundWindow() -eq $form.Handle)
            try {
                $at = $form.PointToScreen((New-Object Drawing.Point 300, 150))
                $shot = New-Object Drawing.Bitmap 1, 1
                $g = [Drawing.Graphics]::FromImage($shot)
                $g.CopyFromScreen($at.X, $at.Y, 0, 0, $shot.Size)
                $c = $shot.GetPixel(0, 0); $result.pixel = "$($c.R),$($c.G),$($c.B)"
                $g.Dispose(); $shot.Dispose()
            } catch { $result.pixel = "截图失败：$($_.Exception.Message)" }
        } catch { $result.error = $_.Exception.Message }
        ($result | ConvertTo-Json -Compress) | Set-Content -Encoding UTF8 "$dir\result-$name.tmp"
        Move-Item -Force "$dir\result-$name.tmp" "$dir\result-$name.json"
    }

    $form.Show(); Pump 500
    "$me" | Set-Content "$dir\ready.txt"
    $until = (Get-Date).AddMinutes(4)
    while ((Get-Date) -lt $until -and -not (Test-Path "$dir\stop.txt")) {
        foreach ($go in Get-ChildItem $dir -Filter 'go-*.txt' -ErrorAction SilentlyContinue) {
            $name = $go.BaseName.Substring(3)
            Remove-Item $go.FullName
            Run-Round $name
        }
        Pump 200
    }
    $form.Close()
} catch {
    "session $me : $($_.Exception.Message)" | Add-Content "$dir\inside-error.txt"
}

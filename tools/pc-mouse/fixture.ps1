# 只在云端跑的测试窗口：一块两个方向都能滚的面板，一块记录按键和拖动的画布。
param([string]$Out)
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'hosted only' }
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$form=New-Object Windows.Forms.Form
$form.Text='Mouse pad'; $form.ClientSize=New-Object Drawing.Size(700,420); $form.StartPosition='Manual'; $form.Location=New-Object Drawing.Point(40,40)
$panel=New-Object Windows.Forms.Panel; $panel.SetBounds(10,10,320,390); $panel.AutoScroll=$true; $panel.BackColor='White'
0..39 | % { $l=New-Object Windows.Forms.Label; $l.Text="Row $_ ---------------- wide text to make the panel scroll sideways as well ----------------"; $l.AutoSize=$true; $l.Location=New-Object Drawing.Point(4,(4+$_*30)); $panel.Controls.Add($l) }
$pad=New-Object Windows.Forms.PictureBox; $pad.SetBounds(350,10,340,390); $pad.BackColor='Beige'
$pad.Image=New-Object Drawing.Bitmap(340,390)
$script:log=New-Object Collections.ArrayList; $script:down=$null
$pad.Add_MouseDown({ $script:down=$_.Location; [void]$script:log.Add("down $($_.Button) $($_.X) $($_.Y)") })
$pad.Add_MouseMove({ if($script:down -and $_.Button -eq 'Left'){ $g=[Drawing.Graphics]::FromImage($pad.Image); $g.DrawLine((New-Object Drawing.Pen([Drawing.Color]::Navy,5)),$script:down,$_.Location); $g.Dispose(); $script:down=$_.Location; $pad.Refresh() } })
$pad.Add_MouseUp({ [void]$script:log.Add("up $($_.Button) $($_.X) $($_.Y)"); $script:down=$null })
$form.Controls.Add($panel); $form.Controls.Add($pad)
$timer=New-Object Windows.Forms.Timer; $timer.Interval=60
$timer.Add_Tick({ $p=$panel.AutoScrollPosition; $j=@{x=-$p.X;y=-$p.Y;log=@($script:log)}|ConvertTo-Json -Compress; try{[IO.File]::WriteAllText($Out,$j)}catch{} })
$timer.Start(); [Windows.Forms.Application]::Run($form)

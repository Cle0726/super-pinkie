# 只在云端跑的测试窗口：一个两个方向都能滚的系统列表，一块记录按键和拖动的画布。WinForms 的面板本来就不收横向滚轮，所以用列表。
param([string]$Out)
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'hosted only' }
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form=New-Object Windows.Forms.Form
$form.Text='Mouse pad'; $form.ClientSize=New-Object Drawing.Size(700,420); $form.StartPosition='Manual'; $form.Location=New-Object Drawing.Point(40,40)
$panel=New-Object Windows.Forms.ListView; $panel.SetBounds(10,10,320,390); $panel.View='Details'
0..5 | % { [void]$panel.Columns.Add("Column $_",200) }
0..79 | % { $row=New-Object Windows.Forms.ListViewItem("Row $_"); 1..5 | % { [void]$row.SubItems.Add("cell $_") }; [void]$panel.Items.Add($row) }
$pad=New-Object Windows.Forms.PictureBox; $pad.SetBounds(350,10,340,390); $pad.BackColor='Beige'
$pad.Image=New-Object Drawing.Bitmap(340,390)
$script:log=New-Object Collections.ArrayList; $script:down=$null
$pad.Add_MouseDown({ $script:down=$_.Location; [void]$script:log.Add("down $($_.Button) $($_.X) $($_.Y)") })
$pad.Add_MouseMove({ if($script:down -and $_.Button -eq 'Left'){ $g=[Drawing.Graphics]::FromImage($pad.Image); $g.DrawLine((New-Object Drawing.Pen([Drawing.Color]::Navy,5)),$script:down,$_.Location); $g.Dispose(); $script:down=$_.Location; $pad.Refresh() } })
$pad.Add_MouseUp({ [void]$script:log.Add("up $($_.Button) $($_.X) $($_.Y)"); $script:down=$null })
$form.Controls.Add($panel); $form.Controls.Add($pad)
$timer=New-Object Windows.Forms.Timer; $timer.Interval=60
$timer.Add_Tick({ $p=$panel.Items[0].Bounds; $j=@{x=-$p.X;y=-$p.Y;log=@($script:log)}|ConvertTo-Json -Compress; try{[IO.File]::WriteAllText($Out,$j)}catch{} })
$timer.Start(); [Windows.Forms.Application]::Run($form)

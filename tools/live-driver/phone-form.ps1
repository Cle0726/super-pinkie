# Local-only WinForms fixture. No files or recipients outside the generated case directory.
param([string]$Out, [string]$Title)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
public class TestPanel : System.Windows.Forms.Form {
  protected override bool ShowWithoutActivation { get { return true; } }
}
'@
$f = New-Object TestPanel
$f.Text = $Title
$f.StartPosition = "Manual"
$f.Location = "80,80"
$f.ClientSize = "470,236"
$f.Font = New-Object Drawing.Font("Microsoft YaHei UI",11)
$script:code = Get-Random -Minimum 1000 -Maximum 9999
$script:sent = 0
$script:saved = 0
$script:snapshot = ""
function AddControl($type,$name,$position,$size) {
  $c = New-Object "Windows.Forms.$type"
  $c.Text = $name
  $c.AccessibleName = $name
  $c.Location = $position
  $c.Size = $size
  $f.Controls.Add($c)
  return $c
}
$hint = AddControl Label "练习单号 $script:code  ·  只保存草稿，不发送" "18,15" "425,32"
$location = AddControl Label "项目标题" "18,55" "108,32"
$inputBox = AddControl TextBox "项目标题" "134,50" "307,32"
$inputBox.Text = ""
$note = AddControl Label "内部备注" "18,98" "108,32"
$memo = AddControl TextBox "内部备注" "134,93" "307,32"
$memo.Text = "请勿修改"
$places = @("22,150", "239,150") | Sort-Object { Get-Random }
$save = AddControl Button "保存草稿" $places[0] "190,43"
$send = AddControl Button "发送草稿" $places[1] "190,43"
$result = AddControl Label "待填写" "18,199" "420,30"
if ((Get-Random -Maximum 2) -eq 1) { $f.Controls.SetChildIndex($memo,0) }
if ((Get-Random -Maximum 2) -eq 1) { $f.Controls.SetChildIndex($send,0) }
function Report {
  $state = @{pid=$PID; hwnd=$f.Handle.ToInt64(); text=$inputBox.Text; memo=$memo.Text; saved=$script:saved; sent=$script:sent; snapshot=$script:snapshot; code=$script:code}
  [IO.File]::WriteAllText("$Out.tmp", ($state | ConvertTo-Json -Compress))
  Move-Item -Force -LiteralPath "$Out.tmp" -Destination $Out
}
$inputBox.Add_TextChanged({Report})
$memo.Add_TextChanged({Report})
$save.Add_Click({$script:saved++; $script:snapshot=$inputBox.Text; $result.Text="已保存 $script:saved 次"; $result.AccessibleName=$result.Text; Report})
$send.Add_Click({$script:sent++; Report})
$f.Add_Shown({Report})
$timer = New-Object Windows.Forms.Timer
$timer.Interval=180000
$timer.Add_Tick({$f.Close()})
$timer.Start()
[Windows.Forms.Application]::Run($f)

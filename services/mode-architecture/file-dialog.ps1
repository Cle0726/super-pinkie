$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -Path "$PSScriptRoot/FileDialog.cs" -ReferencedAssemblies System.Windows.Forms,System.Drawing,UIAutomationClient,UIAutomationTypes,WindowsBase,System.Core
$request = [Console]::ReadLine() | ConvertFrom-Json
$job = New-Object FileDialogTask
foreach ($name in 'pid','window_id','window_title','dialog_id','recipient','operation','entry','files','hashes','clipboard') {
    $job.$name = $request.$name
}
try {
    $state = $job.Run()
    @{ok=$true;state=$state} | ConvertTo-Json -Compress
} catch {
    $reason = $_.Exception.GetBaseException().Message
    if ($reason -notmatch '^[一-龥]' -or $reason -match '[/\\:]') { $reason = '控件或窗口已变化，先核对结果，请勿重发。' }
    @{ok=$false;reason=$reason} | ConvertTo-Json -Compress
}

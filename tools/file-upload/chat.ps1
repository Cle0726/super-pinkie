param([string]$App,[string]$Mode,[string]$Root)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework
$window=New-Object Windows.Window
$window.Title="Fixture $App $Mode"
$window.Width=620
$window.Height=480
$panel=New-Object Windows.Controls.StackPanel
$window.Content=$panel
function Add-FixtureControl([string]$Type,[string]$Name,[string]$Id) {
    $control=New-Object "Windows.Controls.$Type"
    [Windows.Automation.AutomationProperties]::SetAutomationId($control,$Id)
    [Windows.Automation.AutomationProperties]::SetName($control,$Name)
    if($Type -eq 'TextBlock') { $control.Text=$Name } else { $control.Content=$Name }
    $control.Height=36
    [void]$panel.Children.Add($control)
    return $control
}
$headerId=@{DingTalk='chat_title';WeCom='sessionName';Telegram='chat-header';Lark='conversation_title'}[$App]
if(!$headerId){$headerId='ConversationHeader'}
$title=Add-FixtureControl TextBlock '赵小明' $headerId
$attach=Add-FixtureControl Button '发送文件' 'Attach'
$pending=Add-FixtureControl TextBlock '空' 'PendingFile'
$send=Add-FixtureControl Button '发送' 'Send'
$sent=Add-FixtureControl TextBlock '空' 'OutgoingFile'
$indicator=Add-FixtureControl TextBlock '待命' 'Status'
if($Mode -eq 'duplicate'){ $other=Add-FixtureControl TextBlock '赵小明' 'ChatTitle' }
if($Mode -eq 'draft'){
    $draft=New-Object Windows.Controls.TextBox
    [Windows.Automation.AutomationProperties]::SetAutomationId($draft,'MessageInput')
    $draft.Text='unsent'
    [void]$panel.Children.Add($draft)
}
if($Mode -eq 'login'){ $login=Add-FixtureControl TextBlock '请登录' 'Login' }
function Set-FixtureText($element,$text) {
    $element.Text=$text
    [Windows.Automation.AutomationProperties]::SetName($element,$text)
}
$attach.Add_Click({
    $picker=New-Object Microsoft.Win32.OpenFileDialog
    $picker.Multiselect=$true
    if($picker.ShowDialog($window)){
        Set-FixtureText $pending ([IO.Path]::GetFileName($picker.FileName))
        if($Mode -eq 'large'){ Set-FixtureText $indicator '文件过大' }
        if($Mode -eq 'switch'){ Set-FixtureText $title '王同学' }
    }
})
$send.Add_Click({
    [IO.File]::AppendAllText((Join-Path $Root 'attempts.txt'),'1')
    if($Mode -eq 'failure'){ Set-FixtureText $indicator '发送失败' }
    else { Set-FixtureText $sent $pending.Text }
    Set-FixtureText $pending '空'
})
if($Mode -eq 'receive'){
    $incoming=Add-FixtureControl TextBlock '资料.pdf' 'IncomingFile'
    $save=Add-FixtureControl Button '另存为' 'SaveAttachment'
    $save.Add_Click({
        $picker=New-Object Microsoft.Win32.SaveFileDialog
        if($picker.ShowDialog($window)){[IO.File]::WriteAllText($picker.FileName,'received')}
    })
}
if($Mode -eq 'save'){
    $window.Add_ContentRendered({
        $picker=New-Object Microsoft.Win32.SaveFileDialog
        $picker.AddExtension=$false
        if($picker.ShowDialog($window)){[IO.File]::WriteAllText($picker.FileName,'saved')}
    })
}
[void]$window.ShowDialog()

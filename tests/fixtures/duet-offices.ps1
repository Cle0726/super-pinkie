# Lab only: one independent, non-activating UIA window per process. No network,
# SendKeys, clipboard, accounts, user files, global input or real chat messages.
param([string]$Dir,[ValidateSet('wx','qq','wps')][string]$Kind,[string]$Title,[switch]$Overlap)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
. "$PSScriptRoot/passive.ps1"
$prefix = Join-Path $Dir $Kind
$win = New-Object Windows.Window
$win.Title = $Title
$win.ShowInTaskbar = $false
$win.ShowActivated = $false
$win.WindowStartupLocation = 'Manual'
$win.Left = -25000
$win.Top = -25000
if ($Overlap) {
    if ($Kind -ne 'wps') {throw 'unexpected overlap target'}
    $win.Left=120;$win.Top=-10500
    $win.WindowStyle='None';$win.ResizeMode='NoResize'
}
$win.Width = 480
$win.Height = 350
$win.add_Activated({[IO.File]::WriteAllText("$prefix.activated",'unexpected')})
$panel = New-Object Windows.Controls.StackPanel
$win.Content = $panel
# Render ONLY this fixture's own WPF visual, never a screen or another window.
$panel.Background = @{wx='#128D69';wps='#CC7029';qq='#6548B5'}[$Kind]
$panel.Margin = '0'
function Save-Frame {
    if (!$win.IsLoaded -or !$panel.ActualWidth) {return}
    $panel.UpdateLayout()
    $bmp = [Windows.Media.Imaging.RenderTargetBitmap]::new([int]$panel.ActualWidth,[int]$panel.ActualHeight,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bmp.Render($panel)
    $png = New-Object Windows.Media.Imaging.PngBitmapEncoder
    $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp))
    $stream = [IO.MemoryStream]::new()
    try {
        $png.Save($stream)
        [IO.File]::WriteAllBytes("$prefix.png",$stream.ToArray())
    } finally { $stream.Dispose() }
}
function Add-Label([string]$id,[string]$text) {
    $label = New-Object Windows.Controls.TextBlock
    $label.Text = $text
    $label.Foreground = 'White'
    $label.FontSize = 16
    $label.Margin = '16,7,12,4'
    [Windows.Automation.AutomationProperties]::SetAutomationId($label,$id)
    [void]$panel.Children.Add($label)
    return $label
}
function Add-Field([string]$id,[string]$name,[string]$value) {
    $box = New-Object Windows.Controls.TextBox
    $box.Text = $value
    $box.Margin = '16,3,16,3'
    $box.FontSize = 18
    [Windows.Automation.AutomationProperties]::SetAutomationId($box,$id)
    [Windows.Automation.AutomationProperties]::SetName($box,$name)
    $box.add_TextChanged({
        if (!$script:configuring) {
            $script:count++
            Save-Result
        }
    })
    [void]$panel.Children.Add($box)
    return $box
}
function Save-Result {
    $state = @{topic=$script:topic.Text; place=$script:place.Text; first=$script:first.Text; second=$script:second.Text; edits=$script:count; sent=$script:sent; header=$header.Text}
    if ($Overlap) {
        $state.exercise=@{updates=$script:updates;errors=$script:errors;clicks=$script:clicks;
            x=$script:origin.X;y=$script:origin.Y}
    } else {Save-Frame}
    [IO.File]::WriteAllText("$prefix.json",(ConvertTo-Json -InputObject $state -Compress))
}
$script:count=0
$script:sent=0
$script:configuring=$true
$script:second=$null
if ($Kind -eq 'wps') {
    $header = Add-Label 'ActiveSheet' '活动通知表'
    [void](Add-Label 'InactiveSheet' '活动通知表')
    [void](Add-Label 'Hint' '名称框 B2')
    $script:first = Add-Field 'B2' '通知 B2' ''
    $script:second = Add-Field 'C2' '回复 C2' ''
    # Drawn grid cell, deliberately not an editable UIA control.
    [void](Add-Label 'D2' '备注 D2')
} else {
    $name = if ($Kind -eq 'wx') {'读书会'} else {'活动小组'}
    $header = Add-Label 'ConversationHeader' $name
    [void](Add-Label 'Sidebar' $name)
    [void](Add-Label 'History' '模拟历史，不读取这一段')
    $script:first = Add-Field 'Composer' '消息草稿' ''
    $button = New-Object Windows.Controls.Button
    $button.Content = '发送'
    $button.add_Click({$script:sent++; Save-Result})
    [void]$panel.Children.Add($button)
}
if ($Overlap) {
    # No simulated system keys or mouse events: this independent document
    # maintains its own text and selected range on the WPF UI thread.
    $other=New-Object Windows.Window
    $other.ShowActivated=$false;$other.ShowInTaskbar=$false
    $other.WindowStartupLocation='Manual';$other.WindowStyle='None';$other.ResizeMode='NoResize'
    $other.Left=750;$other.Top=-10500;$other.Width=240;$other.Height=100
    $other.add_Activated({[IO.File]::WriteAllText("$prefix.activated",'unexpected')})
    $editor=New-Object Windows.Controls.TextBox
    $other.Content=$editor
    $script:updates=0;$script:errors=0;$script:clicks=0
    function Assert-Selection {
        if ($script:updates -gt 0 -and ($editor.SelectedText -cne 'AB' -or $editor.Text -cne ('Local-'+$script:updates+'-AB'))) {
            $script:errors++
        }
    }
    $ticker=New-Object Windows.Threading.DispatcherTimer
    $ticker.Interval=[TimeSpan]::FromMilliseconds(38)
    $ticker.add_Tick({
        Assert-Selection
        $script:updates++
        $editor.Text='Local-'+$script:updates+'-AB'
        $editor.Select($editor.Text.Length-2,2)
    })
    Protect-DuetWindow $other
    $other.Show();$ticker.Start()
    $store=New-Object Windows.Controls.Button
    $store.Content='SaveDraft';$store.Width=138;$store.Height=40
    $store.HorizontalAlignment='Left'
    $store.add_Click({
        Assert-Selection
        $script:clicks++
        if ($script:first.Text -cne ('Round-'+$script:clicks)) {$script:errors++}
        # Move only this fixture control between rounds to require a fresh
        # element receipt. Never move the system pointer.
        $store.Margin=[Windows.Thickness]::new((($script:clicks%2)*172),0,0,0)
        Save-Result
    })
    [void]$panel.Children.Add($store)
}
$script:configuring=$false
$win.add_ContentRendered({
    if ($Overlap) {$script:origin=$win.PointToScreen([Windows.Point]::new(0,0))}
    Save-Result
    $handle=(New-Object Windows.Interop.WindowInteropHelper $win).Handle
    [IO.File]::WriteAllText("$prefix.id",$handle.ToInt64().ToString())
})
# Explicit deterministic events, not an evaluator. Simulate the user/application
# changing a form during a task without touching the user's actual keyboard.
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(35)
$timer.add_Tick({
    if (![IO.File]::Exists("$prefix.in")) {return}
    $action = [IO.File]::ReadAllText("$prefix.in")
    [IO.File]::Delete("$prefix.in")
    $script:configuring=$true
    switch ($action) {
        'activity'  {
            $win.Height=495
            if ($Kind -eq 'wps') {
                $script:topic=Add-Field 'D3' '活动 D3' ''
                $script:place=Add-Field 'E3' '地点 E3' ''
            } elseif ($Kind -eq 'wx') {
                $script:topic=Add-Field 'Topic' '活动名称' '周末阅读'
                $script:place=Add-Field 'Place' '集合地点' '西湖书屋 007'
            } else {
                $script:topic=Add-Field 'Subject' '通知标题' ''
                $script:place=Add-Field 'Location' '通知地点' ''
            }
        }
        'conflict'  {$script:place.Text='用户修改'}
        'vacate'    {$script:place.Text=''}
        'notice'    {$script:first.Text='周六九点在西湖集合'}
        'reply'     {$script:first.Text='两人参加，编号 007'}
        'occupied'  {$script:first.Text='自己写的草稿'}
        'clear'     {$script:first.Text=''}
        'duplicate' {$script:extra=Add-Field 'DuplicateComposer' '消息草稿' ''}
        'remove'    {[void]$panel.Children.Remove($script:extra)}
        'hide'      {[void]$panel.Children.Remove($script:first)}
        'rebuild'   {$script:first=Add-Field 'Composer' '消息草稿' ''}
        'switch'    {$header.Text='另一个对象'}
        'restore'   {$header.Text=$name}
        'sheet'     {$header.Text='活动通知表'}
        'disable'   {$script:first.IsEnabled=$false}
        'enable'    {$script:first.IsEnabled=$true}
        default     {throw 'unknown lab event'}
    }
    $script:configuring=$false
    $panel.UpdateLayout()
    Save-Result
    [IO.File]::WriteAllText("$prefix.ack",$action)
})
$timer.Start()
Protect-DuetWindow $win
[void](New-Object Windows.Application).Run($win)

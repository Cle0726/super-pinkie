param([string]$Dir,[string]$Title,[int]$Renderer,[int]$Smoke,[int]$MouseOnly,[int]$Track=0,[int]$Cloud=0)
if($Cloud -and ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted')){throw 'Hosted Actions only'}
# Input text is confined to the fixture. In opt-in switching mode count
# movement and window changes only, without saving coordinates or identities.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class DuetWindows {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out R r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int owner);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int n);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int n,int value);
  public static void PassiveFixture(IntPtr h){
    int pid;
    if(GetWindowThreadProcessId(h,out pid)==0 || pid!=System.Diagnostics.Process.GetCurrentProcess().Id)
      throw new InvalidOperationException("not our fixture");
    SetWindowLong(h,-20,GetWindowLong(h,-20)|0x08000000);
    if((GetWindowLong(h,-20)&0x08000000)==0)throw new InvalidOperationException("noactivate failed");
  }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr mode);
  [StructLayout(LayoutKind.Sequential)] struct R {public int x,y,x2,y2;}
  delegate bool Visit(IntPtr h,IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit fn,IntPtr p);
  public static int Displays() {return GetSystemMetrics(80);}
  [StructLayout(LayoutKind.Sequential)] struct XY {public int x,y;}
  [DllImport("user32.dll")] static extern bool GetCursorPos(out XY p);
  static XY last;
  static bool sampled;
  public static bool Moved(){
    XY p;if(!GetCursorPos(out p))return false;
    bool changed=sampled && (p.x!=last.x || p.y!=last.y);
    sampled=true;last=p;return changed;
  }
  static IntPtr previousFront;
  public static int Switches;
  // Never return the identity of another app, even on interruption.
  public static string ForegroundKind(IntPtr editor,IntPtr target,int renderer){
    IntPtr front=GetForegroundWindow();
    if(front!=IntPtr.Zero){
      if(previousFront!=IntPtr.Zero && previousFront!=front)Switches++;
      previousFront=front;
    }
    if(front==editor)return "editor";
    if(front==target)return "background";
    if(front==IntPtr.Zero)return "none";
    int process;GetWindowThreadProcessId(front,out process);
    return process==renderer?"renderer":"other";
  }
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  // Check for ONE non-activating 132-DIP square sprite, four edge strips
  // and the sole active pause button in this test's renderer, not other apps.
  static R previousTip;
  static bool tracking;
  public static int StillSamples, StillJumps;
  public static bool Layers(int renderer,bool waiting) {
    int tips=0, buttons=0, edges=0;
    IntPtr previous=SetThreadDpiAwarenessContext(new IntPtr(-4));
    try {
      EnumWindows(delegate(IntPtr h,IntPtr p) {
        int owner; GetWindowThreadProcessId(h,out owner);
        if(owner!=renderer || !IsWindowVisible(h))return true;
        int style=GetWindowLong(h,-20);R rect;
        if((style&0x08080088)!=0x08080088 || !GetWindowRect(h,out rect))return true;
        int w=rect.x2-rect.x, height=rect.y2-rect.y;
        if((style&32)==0)buttons++;
        else if(w==height && w>=64){
          tips++;
          if(waiting){
            if(tracking && (previousTip.x!=rect.x || previousTip.y!=rect.y))StillJumps++;
            tracking=true;previousTip=rect;StillSamples++;
          }
        }
        else if(Math.Max(w,height)>=8*Math.Min(w,height))edges++;
        return true;
      },IntPtr.Zero);
      return tips==1 && buttons==1 && edges==4;
    }finally{if(previous!=IntPtr.Zero)SetThreadDpiAwarenessContext(previous);}
  }
}
'@
[xml]$layout=@'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
 Title="碧琪 · 并发测试 A" Background="#F8F7FC" FontFamily="Microsoft YaHei UI" FontSize="15"
 Width="560" Height="425" ResizeMode="NoResize" ShowActivated="False" WindowStartupLocation="Manual">
 <StackPanel Margin="24,19">
  <TextBlock Name="heading" FontSize="23" Foreground="#332842" FontWeight="SemiBold">你的输入区</TextBlock>
  <TextBlock Name="guide" Margin="0,10,0,10" Foreground="#4B4259" LineHeight="26" TextWrapping="Wrap">点开始，等到出现「请打字」。用一只手慢慢输入下面 20 个数字，同时用另一只手在本窗口内来回移动鼠标，无需点击。</TextBlock>
  <Border CornerRadius="12" Background="White" Padding="16">
   <StackPanel>
    <TextBlock Name="prompt" Foreground="#8C3361" FontFamily="Consolas" FontSize="24" Text="12345  12345  12345  12345"/>
    <TextBox Name="editor" IsReadOnly="True" MaxLength="20" FontFamily="Consolas" FontSize="23" Height="45" Padding="6" Margin="0,9,0,0"/>
   </StackPanel>
  </Border>
  <TextBlock Name="help" Foreground="#675E78" FontSize="13" Margin="0,9,0,0">不用空格或回车。只输入示例数字，输完后继续移动至结束。</TextBlock>
  <ProgressBar Name="progress" Maximum="20" Height="6" Margin="0,14,0,9" Foreground="#D64D92"/>
  <TextBlock Name="status" Foreground="#483555" FontWeight="SemiBold">约 35 秒 · 本轮请留在 A，关闭测试窗口可停止。</TextBlock>
  <Button Name="start" Background="#4B365B" Foreground="White" BorderThickness="0" Margin="0,15,0,0" Height="41">开始测试</Button>
 </StackPanel>
</Window>
'@
$a=[Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($layout))
$edit=$a.FindName('editor');$start=$a.FindName('start')
$progress=$a.FindName('progress');$status=$a.FindName('status')
$prompt=$a.FindName('prompt')
if($MouseOnly){
 $a.Title='碧琪 · 鼠标测试 A'
 $a.FindName('heading').Text='只移动鼠标，不用打字'
 $a.FindName('guide').Text='点开始后，请切到其他窗口，照常点击并移动鼠标。碧琪会继续工作，不用留在这里。只需避开右侧测试目标 B。'
 $prompt.FontFamily='Microsoft YaHei UI';$prompt.FontSize=18
 $prompt.Text='等待开始'
 $edit.BorderThickness='0';$edit.FontSize=14;$edit.FontFamily='Microsoft YaHei UI'
 $edit.Text='粉色箭头由碧琪控制，不需要跟随它。'
 $edit.IsHitTestVisible=$false;$edit.Focusable=$false
 $a.FindName('help').Text='开始后只统计移动与切窗次数，不保存坐标、窗口名称或按键。'
 $status.Text='约 20 秒 · 关闭测试窗口可随时停止。'
 $start.Content='开始切窗测试'
}
[Windows.Input.InputMethod]::SetIsInputMethodEnabled($edit,$false)
[Windows.DataObject]::AddPastingHandler($edit,[Windows.DataObjectPastingEventHandler]{param($sender,$e)$e.CancelCommand()})
$edit.AllowDrop=$false
$b=New-Object Windows.Window
$b.Title=$Title;$b.ShowInTaskbar=$false;$b.ShowActivated=$false
$b.Width=310;$b.Height=205;$b.WindowStartupLocation='Manual'
$stack=New-Object Windows.Controls.StackPanel;$stack.Margin='18'
$desc=New-Object Windows.Controls.TextBlock;$desc.Text='碧琪的后台测试窗口 B';$desc.FontSize=17
$field=New-Object Windows.Controls.TextBox;$field.Height=36;$field.FontSize=18;$field.Margin='0,12'
[Windows.Automation.AutomationProperties]::SetName($field,'Subject')
$save=New-Object Windows.Controls.Button;$save.Content='SaveDraft';$save.Height=40
$save.HorizontalAlignment='Left';$save.Width=115
foreach($c in @($desc,$field,$save)){[void]$stack.Children.Add($c)}
$b.Content=$stack
if($Track){
    . "$PSScriptRoot\duet-track.ps1"
    $selection=$edit
    if($Cloud){
        [DuetTrack]::CloudPath="$Dir\received.txt"
        $edit.Text=''
        $selection=New-Object Windows.Controls.TextBox
        $selection.Text='保持选中';$selection.IsReadOnly=$true;$selection.Focusable=$false
        $selection.IsInactiveSelectionHighlightEnabled=$true
        [void]$edit.Parent.Children.Add($selection)
    }
    $script:selectionErrors=0;$script:wheelRounds=0;$script:dragRounds=0
    $script:lastWheel=0;$script:lastDrag=0
}
$area=[Windows.SystemParameters]::WorkArea
$a.Left=[Math]::Max($area.X,$area.X+($area.Width-894)/2)
$a.Top=[Math]::Max($area.Y,$area.Y+($area.Height-$a.Height)/2)
# Show B as non-activating only once the user starts. Its alternating
# button locations provide one distinct, verifiable receipt per round.
$b.Left=$a.Left+581;$b.Top=$a.Top+85
if($Smoke -or $area.Width -lt 900){
    $b.Left=-23000;$b.Top=-23000
    $b.WindowStyle='None';$b.ResizeMode='NoResize'
    if(!$Smoke){$a.Left=[Math]::Max($area.X,$area.X+($area.Width-$a.Width)/2)}
}
$win=New-Object Windows.Interop.WindowInteropHelper $b
$user=New-Object Windows.Interop.WindowInteropHelper $a
$script:state='ready'; $script:round=0;$script:started=$false
$script:badField=$false;$script:activated=$false;$script:focusLoss=$false;$script:copied=$false
$script:samples=0;$script:gaps=0;$script:moves=0;$script:inputs=0;$script:valid=$false
$script:outside=0;$script:shiftedRound=-1
$script:deactivated=$false;$script:fieldBlur=$false;$script:frontChange='';$script:rendererSeen=$false
$script:bins=@{};$script:moveBins=@{};$script:overlap=0;$script:typingOverlap=0;$script:mixed=0
$script:lastType=-5000;$script:lastMove=-5000;$script:lastClick=0;$script:waitMoves=0
$clock=[Diagnostics.Stopwatch]::new()
$edit.Add_PreviewTextInput({
 param($sender,$e)
 if($MouseOnly -or $script:state -ne 'running' -or $e.Text -notmatch '^[0-9]$'){$e.Handled=$true;return}
 $script:inputs++;$script:lastType=$clock.ElapsedMilliseconds
 $script:bins[[int][Math]::Floor($script:lastType/1000)]=$true
})
function Count-Move {
 if($script:state -eq 'running'){
   $script:moves++;$script:lastMove=$clock.ElapsedMilliseconds
   if($script:round -eq 20 -and $script:lastMove-$script:lastClick -gt 700){$script:waitMoves++}
   $script:moveBins[[int][Math]::Floor($script:lastMove/1000)]=$true
 }
}
$a.Add_PreviewMouseMove({if(!$MouseOnly){Count-Move}})
$save.Add_Click({
 if(!$Smoke -and [DuetWindows]::ForegroundKind($user.Handle,$win.Handle,$Renderer) -eq 'other'){$script:outside++}
 $script:round++;$script:lastClick=$clock.ElapsedMilliseconds
 if($field.Text -cne ('Round-'+$script:round)){$script:badField=$true}
 if(($clock.ElapsedMilliseconds-$script:lastMove) -lt 600){$script:overlap++}
 if(($clock.ElapsedMilliseconds-$script:lastType) -lt 1200){
    $script:typingOverlap++
    if(($clock.ElapsedMilliseconds-$script:lastMove) -lt 600){$script:mixed++}
 }
 $save.Margin=[Windows.Thickness]::new((($script:round%2)*135),0,0,0)
 if($Track){
    $wheels=[DuetTrack]::WheelUp+[DuetTrack]::WheelDown
    $drags=[DuetTrack]::Left+[DuetTrack]::Right
    if($wheels -gt $script:lastWheel){$script:wheelRounds++}
    if($drags -gt $script:lastDrag -or [DuetTrack]::Dragging){$script:dragRounds++}
    $script:lastWheel=$wheels;$script:lastDrag=$drags
 }
 $progress.Value=$script:round
})
$b.Add_Activated({$script:activated=$true})
$a.Add_Deactivated({if($script:state -eq 'running'){$script:deactivated=$true}})
$edit.Add_LostKeyboardFocus({if($script:state -eq 'running'){$script:fieldBlur=$true}})
$start.Add_Click({
 if($script:state -eq 'stopped'){$app.Shutdown();return}
 if($script:started){return}
 [void][DuetWindows]::ForegroundKind($user.Handle,$win.Handle,$Renderer)
 $script:started=$true;$script:state='arming';$start.IsEnabled=$false
 $start.Content='测试准备中';$status.Text='正在核验后台窗口与常驻指针…'
 if(!$MouseOnly){[void]$edit.Focus()}
 if(!$b.IsVisible){$b.Show()}
 if($Track){$selection.SelectAll()}
})
function Report {
 # No contents, raw coordinates or individual keystrokes are returned.
 $counts=@{state=$script:state;hwnd=$win.Handle.ToInt64();round=$script:round;
  switches=[DuetWindows]::Switches;outsideRounds=$script:outside;firstSwitchRound=$script:shiftedRound;
  deactivated=$script:deactivated;fieldBlur=$script:fieldBlur;
  foregroundChange=$script:frontChange;rendererForeground=$script:rendererSeen;
  badField=$script:badField;activated=$script:activated;focusLoss=$script:focusLoss;
  clipboardChanged=$script:copied;samples=$script:samples;layerGaps=$script:gaps;
  screens=[DuetWindows]::Displays();elapsed=$clock.ElapsedMilliseconds;
  correct=$script:valid;mixedRounds=$script:mixed;moveRounds=$script:overlap;typingRounds=$script:typingOverlap;
  moveSeconds=$script:moveBins.Count;typingSeconds=$script:bins.Count;moves=$script:moves;
  stillSamples=[DuetWindows]::StillSamples;tipJumps=[DuetWindows]::StillJumps;
  waitingMoves=$script:waitMoves;digits=$script:inputs}
 if($Track){
    $counts.track=@{up=[DuetTrack]::WheelUp;down=[DuetTrack]::WheelDown;left=[DuetTrack]::Left;right=[DuetTrack]::Right;
        dropped=[DuetTrack]::LostCapture;samples=[DuetTrack]::Samples;peak=[DuetTrack]::Peak;invalid=[DuetTrack]::Invalid;
        scrolls=[DuetTrack]::Scrolls;offset=[DuetTrack]::ScrollOffset;
        selectionErrors=$script:selectionErrors;wheelRounds=$script:wheelRounds;dragRounds=$script:dragRounds}
 }
 [Console]::WriteLine(($counts|ConvertTo-Json -Compress))
 [Console]::Out.Flush()
}
$script:end=0
$t=New-Object Windows.Threading.DispatcherTimer
$t.Interval=[TimeSpan]::FromMilliseconds(50)
$t.Add_Tick({
 if(![IO.Directory]::Exists($Dir) -or [IO.File]::Exists("$Dir\cancel")){$t.Stop();$app.Shutdown();return}
 if(!$Smoke -and [IO.File]::Exists("$Dir\stopped")){
    $script:state='stopped';$edit.IsReadOnly=$true
    $status.Text='本轮已停止，不再输入。可以关闭窗口并返回聊天。'
    $start.Content='关闭测试窗口';$start.IsEnabled=$true
    return
 }
 if($script:state -eq 'arming' -and [IO.File]::Exists("$Dir\armed")){
    $script:clip=[DuetWindows]::GetClipboardSequenceNumber()
    $script:state='running';$clock.Start()
    if(!$Smoke){$edit.IsReadOnly=[bool]($MouseOnly -or ($Track -and !$Cloud));$start.Content='正在测试，结束时会自动提示'}
    if($Track){$pad.IsEnabled=$true;$script:offset=0}
    if($Cloud){
        $a.UpdateLayout()
        $p=$pad.PointToScreen([Windows.Point]::new(36,55))
        $q=$pad.PointToScreen([Windows.Point]::new(($pad.ActualWidth-36),55))
        [IO.File]::WriteAllText("$Dir\area",(@($user.Handle.ToInt64(),[int]$p.X,[int]$q.X,[int]$p.Y) -join ' '))
    }
 }
 if($script:state -eq 'running'){
   if(!$Smoke) {
     $front=[DuetWindows]::ForegroundKind($user.Handle,$win.Handle,$Renderer)
     if($front -ne 'editor' -and !$script:frontChange){$script:frontChange=$front}
     if($front -eq 'renderer'){$script:rendererSeen=$true}
     if(!$MouseOnly -and !$edit.IsKeyboardFocused){$script:fieldBlur=$true}
     # A is not the SDK target. Track user switches but never stop or
     # refocus A when they click elsewhere. Protect only the actual target.
     if($front -eq 'other' -and $script:shiftedRound -lt 0){$script:shiftedRound=$script:round}
     if($MouseOnly -and [DuetWindows]::Moved()){Count-Move}
     if($script:deactivated -or $script:frontChange -or (!$MouseOnly -and $script:fieldBlur)){$script:focusLoss=$true}
   }
   if($script:clip -ne [DuetWindows]::GetClipboardSequenceNumber()){$script:copied=$true}
   $script:samples++
   if($Renderer -gt 0 -and ![DuetWindows]::Layers($Renderer,($script:round -eq 20 -and ($clock.ElapsedMilliseconds-$script:lastClick) -gt 700))){$script:gaps++}
   if($Track -and !$Smoke -and $selection.SelectedText -cne '保持选中'){$script:selectionErrors++}
   $script:valid=if($MouseOnly -or ($Track -and !$Cloud)){$null}else{($edit.Text -ceq '12345123451234512345')}
   if($script:rendererSeen -or $script:activated -or $script:badField){$script:state='interrupted'}
   elseif($Track){
      Show-TrackStep
      if($script:offset -ne [DuetTrack]::ScrollOffset){
         $script:offset=[DuetTrack]::ScrollOffset
         $desc.Text="后台测试窗口 B　·　滚动 $([DuetTrack]::Scrolls) 次"
      }
      $status.Text=if($script:round -eq 20){'最后 3 秒 · 松开按键，在粉色区域内继续移鼠'}else{"请按粉色区域内的提示操作　·　后台 $script:round / 20"}
   }
   elseif($MouseOnly){
     $prompt.Text="已切窗 $([DuetWindows]::Switches) 次　·　$($script:moveBins.Count) 个活跃秒"
     $status.Text=if($script:round -eq 20){'最后 3 秒 · 继续移动，正在检测粉色指针是否跟随'}else{"后台测试　$script:round / 20　·　请切到其他窗口正常使用"}
   }
   elseif($script:valid -and $script:round -eq 20){$status.Text='最后 3 秒 · 请在这个窗口里继续轻轻移动鼠标'}
   elseif($script:valid){$status.Text="数字正确 · 继续移动鼠标　$script:round / 20"}
   elseif($script:round -ge 20){$status.Text='请补完数字，输错可退格修改。'}
   else{$status.Text="请打字，同时移动鼠标　·　后台 $script:round / 20　·　同步 $script:mixed 次"}
   if([IO.File]::Exists("$Dir\done")){
      $script:state='done';$edit.IsReadOnly=$true;$status.Text="已结束　·　后台 $script:round 次　·　可返回聊天"
      if($MouseOnly){$prompt.Text='已结束，谢谢配合'}
      $start.Content='测试结束';$script:end=$clock.ElapsedMilliseconds
   }
 }
 Report
 if($script:state -eq 'done' -and ($Smoke -or $clock.ElapsedMilliseconds-$script:end -gt 2600)){$t.Stop();$app.Shutdown()}
})
$app=New-Object Windows.Application
$app.ShutdownMode='OnExplicitShutdown'
$a.Add_Closed({if(!$app.Dispatcher.HasShutdownStarted){$app.Shutdown()}});$b.Add_Closed({if(!$app.Dispatcher.HasShutdownStarted){$app.Shutdown()}})
[DuetWindows]::PassiveFixture($win.EnsureHandle())
if($Track){[DuetTrack]::Setup($user.EnsureHandle(),$win.Handle,$pad,$trackPanel.FindName('knob'),$trackPanel.FindName('totals'))}
if(!$Smoke){$a.Show()}else{$b.Show();$script:state='arming'}
if($Cloud){
    if(!$a.Activate()){throw 'No interactive desktop'}
    $start.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
}
$t.Start()
[void]$app.Run()

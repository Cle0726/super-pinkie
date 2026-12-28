# Only attached to A's WPF client area and B's own synthetic controls.
# No global hooks or cursor sampling. Persist counts and max error only.
Add-Type -ReferencedAssemblies PresentationFramework,PresentationCore,WindowsBase,System.Xaml -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
public static class DuetTrack {
    [DllImport("user32.dll")] static extern uint GetMessagePos();
    [StructLayout(LayoutKind.Sequential)] struct XY {public int x,y;}
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h,ref XY pt);
    public static int Samples,Peak,Invalid,WheelUp,WheelDown,Left,Right,Misses,LostCapture;
    public static int Scrolls,ScrollOffset;
    public static bool Dragging;
    static double start;
    static int X(IntPtr p){return (short)(p.ToInt64()&65535);}
    static int Y(IntPtr p){return (short)((p.ToInt64()>>16)&65535);}
    static IntPtr ObserveA(IntPtr h,int msg,IntPtr w,IntPtr l,ref bool handled) {
        if(Dragging && msg==0x200 && (w.ToInt64()&1)!=0){
            var at=new XY{x=X(l),y=Y(l)};
            uint pos=GetMessagePos();
            if(!ClientToScreen(h,ref at))Invalid++;
            else{
                Samples++;
                Peak=Math.Max(Peak,Math.Max(Math.Abs(at.x-(short)(pos&65535)),Math.Abs(at.y-(short)(pos>>16))));
            }
        }
        return IntPtr.Zero;
    }
    static IntPtr ObserveB(IntPtr h,int msg,IntPtr w,IntPtr l,ref bool handled) {
        // A dedicated test scroll surface in B; a synthetic line moves
        // the index by one. Never inject a keyboard or mouse event.
        if(msg==0x115){
            var op=(int)(w.ToInt64()&65535);
            if(op>=0 && op<=3){Scrolls++;ScrollOffset+=op%2==0?-1:1;}
            handled=true;
        }
        return IntPtr.Zero;
    }
    public static void Setup(IntPtr h,IntPtr target,Canvas pad,Border knob,TextBlock status) {
        HwndSource.FromHwnd(h).AddHook(ObserveA);
        HwndSource.FromHwnd(target).AddHook(ObserveB);
        pad.MouseWheel+=(s,e)=>{
            if(e.Delta>0)WheelUp++;else if(e.Delta<0)WheelDown++;
            status.Text="上滚 "+WheelUp+"    下滚 "+WheelDown+"    左拖 "+Left+"    右拖 "+Right;
            e.Handled=true;
        };
        Action<double> place=x=>Canvas.SetLeft(knob,Math.Max(0,Math.Min(pad.ActualWidth-knob.Width,x-knob.Width/2)));
        pad.MouseLeftButtonDown+=(s,e)=>{
            start=e.GetPosition(pad).X;
            Dragging=pad.CaptureMouse();
            if(Dragging)place(start);
            e.Handled=true;
        };
        pad.MouseMove+=(s,e)=>{if(Dragging)place(e.GetPosition(pad).X);};
        pad.MouseLeftButtonUp+=(s,e)=>{
            if(!Dragging)return;
            var x=e.GetPosition(pad).X;
            place(x);
            if(x-start>pad.ActualWidth*0.45)Right++;
            else if(start-x>pad.ActualWidth*0.45)Left++;
            else Misses++;
            Dragging=false;
            pad.ReleaseMouseCapture();
            status.Text="上滚 "+WheelUp+"    下滚 "+WheelDown+"    左拖 "+Left+"    右拖 "+Right;
            e.Handled=true;
        };
        pad.LostMouseCapture+=(s,e)=>{if(Dragging){LostCapture++;Dragging=false;}};
    }
}
'@
[xml]$trackLayout=@'
<StackPanel xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation">
 <Canvas Name="pad" Height="105" Background="#F6E8F4" ClipToBounds="True">
  <Border Canvas.Left="12" Canvas.Top="10" Width="82" Height="85" CornerRadius="14" Background="#FFF9FC"/>
  <Border Canvas.Right="12" Canvas.Top="10" Width="82" Height="85" CornerRadius="14" Background="#FFF9FC"/>
  <TextBlock Canvas.Left="136" Canvas.Top="42" FontSize="15" Foreground="#7B5577" Text="在色块内滚动、左右拖动"/>
  <Border Name="knob" Width="62" Height="62" CornerRadius="31" Canvas.Left="22" Canvas.Top="21" Background="#B92F73">
   <TextBlock HorizontalAlignment="Center" VerticalAlignment="Center" Foreground="White" FontSize="28" Text="↔"/>
  </Border>
 </Canvas>
 <TextBlock Name="totals" Foreground="#8C3361" Margin="0,6,0,0" FontSize="14" Text="等待开始"/>
</StackPanel>
'@
$trackPanel=[Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($trackLayout))
$pad=$trackPanel.FindName('pad')
$pad.IsEnabled=$false
$a.Height=492
$a.Title='碧琪 · 滚动和拖动测试 A'
$a.FindName('heading').Text='滚动和拖动 · 不用打字'
$a.FindName('guide').Text='点开始后，在粉色区域上滚和下滚。再按住鼠标左键，从左端拖到右端松开，再拖回来。反复交替，直到提示结束。'
$prompt.Visibility='Collapsed'
$edit.Text='保持选中';$edit.FontSize=14;$edit.Height=29;$edit.Padding='3'
$edit.IsReadOnly=$true
$edit.Parent.Children.Add($trackPanel)|Out-Null
$a.FindName('help').Text='只在粉色区域操作。不要点右边 B，也不要切换窗口。'
$status.Text='约 30 秒 · 只记录计数与误差，不保存鼠标轨迹。'

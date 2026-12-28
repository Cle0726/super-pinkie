// 在自有 WPF 夹具第一次可见之前设置原生样式。只接受当前进程的离屏窗口。
export const passiveWindow=String.raw`
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PassiveDuet {
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int k);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int k,int v);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    public static void Apply(IntPtr h){
        int pid;
        if(GetWindowThreadProcessId(h,out pid)==0||pid!=System.Diagnostics.Process.GetCurrentProcess().Id)
            throw new InvalidOperationException("not our fixture");
        const int style=0x08000080;
        SetWindowLong(h,-20,GetWindowLong(h,-20)|style);
        if((GetWindowLong(h,-20)&style)!=style)throw new InvalidOperationException("NOACTIVATE");
    }
}
'@
function Protect-DuetWindow($window){
    $bounds=[Windows.Rect]::new($window.Left,$window.Top,$window.Width,$window.Height)
    $desktop=[Windows.Rect]::new([Windows.SystemParameters]::VirtualScreenLeft,[Windows.SystemParameters]::VirtualScreenTop,
        [Windows.SystemParameters]::VirtualScreenWidth,[Windows.SystemParameters]::VirtualScreenHeight)
    if($window.ShowActivated -or $window.ShowInTaskbar -or $bounds.IntersectsWith($desktop)){throw 'not offscreen'}
    $helper=[Windows.Interop.WindowInteropHelper]::new($window)
    [PassiveDuet]::Apply($helper.EnsureHandle())
}
`;

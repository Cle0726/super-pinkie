# 试验卡住时看一眼桌面上有什么窗口（多半是系统弹了个要人点的框）。
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Look {
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr p);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  static string Line(IntPtr h) {
    var t=new StringBuilder(300); var c=new StringBuilder(100);
    GetWindowText(h,t,300); GetClassName(h,c,100);
    return "["+c+"] "+t;
  }
  public static List<string> All() {
    var list=new List<string>();
    EnumWindows((h,p)=>{
      if(!IsWindowVisible(h))return true;
      list.Add(Line(h));
      EnumChildWindows(h,(k,q)=>{ var s=Line(k); if(!s.EndsWith("] ") && list.Count<200)list.Add("    "+s); return true; },IntPtr.Zero);
      return true;
    },IntPtr.Zero);
    return list;
  }
}
'@
foreach ($wait in 60, 90) {
    Start-Sleep -Seconds $wait
    Write-Host "---- $(Get-Date -Format HH:mm:ss) 桌面上的窗口 ----"
    [Look]::All() | ForEach-Object { Write-Host $_ }
}

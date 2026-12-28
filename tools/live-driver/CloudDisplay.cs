using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Drawing.Imaging;
using System.Windows.Forms;
using System.Threading;

public static class CloudDisplay {
    [StructLayout(LayoutKind.Sequential)] struct Contrast { public int size,flags; public IntPtr scheme; }
    [DllImport("user32.dll",EntryPoint="SystemParametersInfoW")] static extern bool Spi(int op,int count,ref Contrast value,int flags);
    [DllImport("user32.dll",EntryPoint="SystemParametersInfoW")] static extern bool Read(int op,int count,out int value,int flags);
    [DllImport("user32.dll",EntryPoint="SystemParametersInfoW")] static extern bool Set(int op,int count,IntPtr value,int flags);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h,IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr dst,int x,int y,int w,int h,IntPtr src,int sx,int sy,int mode);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit fn,IntPtr param);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd,out int pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int x,y,r,b; }
    delegate bool Visit(IntPtr hwnd,IntPtr param);
    static void Require(bool ok,string label){if(!ok)throw new Exception(label);}
    static int Flag(int code){
        int value;Require(Read(code,0,out value,0),"read animation");return value;
    }
    static Contrast Current(){
        var value=new Contrast{size=Marshal.SizeOf(typeof(Contrast))};
        Require(Spi(0x42,value.size,ref value,0),"read contrast");
        value.scheme=IntPtr.Zero;return value;
    }
    static void Apply(Contrast high,int motion,int menu){
        Require(Spi(0x43,high.size,ref high,3),"set contrast");
        Require(Set(0x1043,0,new IntPtr(motion),3),"set motion");
        Require(Set(0x1003,0,new IntPtr(menu),3),"set menu");
    }
    static void Wait(int ms){
        for(int i=0;i<ms;i+=20){Application.DoEvents();Thread.Sleep(20);}
    }
    static int Count(int owner){
        int tips=0;
        Visit visit=delegate(IntPtr h,IntPtr unused){
            int pid;Rect r;GetWindowThreadProcessId(h,out pid);
            if(pid==owner && IsWindowVisible(h) && GetWindowRect(h,out r) &&
               r.r-r.x>=64 && r.r-r.x==r.b-r.y)tips++;
            return true;
        };
        Require(EnumWindows(visit,IntPtr.Zero),"surface count");return tips;
    }
    public static void Run(int owner,string folder){
        Require(Environment.GetEnvironmentVariable("GITHUB_ACTIONS")=="true"&&Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT")=="github-hosted"&&Environment.UserInteractive,"hosted CI only");
        SetProcessDPIAware();
        var original=Current();
        int motion=Flag(0x1042),menu=Flag(0x1002);
        using(var form=new Form{FormBorderStyle=FormBorderStyle.None,StartPosition=FormStartPosition.Manual,
            Bounds=Screen.PrimaryScreen.Bounds,ShowInTaskbar=false}){
            Require(form.Width>=800&&form.Height>=600,"interactive screen required");
            form.Show();
            try{
                foreach(int h in new[]{0,1})foreach(int a in new[]{0,1}){
                    var next=original;next.flags=(next.flags&~1)|h;
                    Apply(next,a,a);
                    Wait(2200);
                    Require((Current().flags&1)==h&&Flag(0x1042)==a&&Flag(0x1002)==a,"preferences not applied");
                    foreach(int bg in new[]{32,236}){
                        form.BackColor=Color.FromArgb(bg,bg,bg);form.Refresh();Wait(400);
                        for(int i=0;i<6;i++){
                            string name=h+"-"+a+"-"+bg+"-"+i;
                            using(var image=new Bitmap(form.Width,form.Height))
                            using(var g=Graphics.FromImage(image)){
                                var src=GetDC(IntPtr.Zero);var dst=g.GetHdc();
                                try{Require(BitBlt(dst,0,0,image.Width,image.Height,src,0,0,0x40CC0020),"capture");}
                                finally{g.ReleaseHdc(dst);ReleaseDC(IntPtr.Zero,src);}
                                image.Save(Path.Combine(folder,name+".png"),ImageFormat.Png);
                                Console.WriteLine(name+" "+Count(owner));
                            }
                            Wait(75);
                        }
                    }
                }
            }finally{Apply(original,motion,menu);}
        }
    }
}

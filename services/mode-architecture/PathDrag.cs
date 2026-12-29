using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

public sealed class PathDrag {
    public sealed class Window {
        public long window_id;
        public int pid;
        public string window_title, digest;
        public int width, height;
        public Point origin;
        public IntPtr Handle { get { return new IntPtr(window_id); } }
    }
    public sealed class Waypoint {
        public int x, y, ms, pause;
        public bool target;
    }
    public sealed class Probe {
        public int x,y,rgb,tolerance;
    }
    public Window source, destination;
    public Waypoint[] path;
    public Probe highlight, expect;
    public int[] keys;
    public bool borrow, right, undo, windowTransform;
    public string automationId, pattern;
    public double value, second;
    public long deadline;
    public volatile bool cancelled;
    public bool sent, released, restored, changed, confirmed, dragProvider;
    public string route="none", reason, before, after;
    public byte[] ResultFrame { get; private set; }
    public int step, errorPx;
    public double reading;
    [DllImport("user32")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern bool GetClientRect(IntPtr h,out Rectangle rect);
    [DllImport("user32")] static extern bool ClientToScreen(IntPtr h,ref Point p);
    [DllImport("user32")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32")] static extern IntPtr GetLastActivePopup(IntPtr h);
    [DllImport("user32")] static extern int GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
    [DllImport("user32")] static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr h,int flags);
    [DllImport("user32")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32")] static extern int GetSystemMetrics(int n);
    [DllImport("user32")] static extern void mouse_event(uint flags,int dx,int dy,int data,UIntPtr info);
    [DllImport("user32")] static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr info);
    [DllImport("user32")] static extern IntPtr SendMessageTimeout(IntPtr h,int msg,IntPtr w,IntPtr l,int flags,int timeout,out IntPtr result);
    [DllImport("user32")] static extern IntPtr SetWindowsHookEx(int n,Hook callback,IntPtr module,uint t);
    [DllImport("kernel32")] static extern IntPtr GetModuleHandle(string module);
    [DllImport("user32")] static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32")] static extern IntPtr CallNextHookEx(IntPtr h,int n,IntPtr w,IntPtr l);
    delegate IntPtr Hook(int n,IntPtr w,IntPtr l);
    readonly UIntPtr tag = new UIntPtr((uint)Guid.NewGuid().GetHashCode() | 1U);
    Hook mouse, keyboard;
    IntPtr mh,kh;
    volatile bool external;
    IntPtr OnInput(int n,IntPtr w,IntPtr l,bool pointer) {
        int offset=pointer ? (IntPtr.Size==8?24:20) : 16;
        if(n>=0 && (uint)Marshal.ReadInt32(l,offset)!=tag.ToUInt32()) external=true;
        return CallNextHookEx(IntPtr.Zero,n,w,l);
    }
    static void Require(bool ok,string code) { if(!ok)throw new InvalidOperationException(code); }
    static void Check(Window w,bool initial) {
        IntPtr h=w.Handle;
        int pid; Rectangle rect; Point origin=new Point();
        StringBuilder title=new StringBuilder(1024);
        GetWindowThreadProcessId(h,out pid);
        GetWindowText(h,title,title.Capacity);
        Require(pid==w.pid && w.window_title==title.ToString() && IsWindowVisible(h) && !IsIconic(h),"window_changed");
        Require(IsWindowEnabled(h) && GetLastActivePopup(h)==h,"dialog");
        Require(GetClientRect(h,out rect) && rect.Width>0 && rect.Height>0 &&
            (long)rect.Width*rect.Height<=24000000 && ClientToScreen(h,ref origin),"geometry");
        if(initial) { w.width=rect.Width; w.height=rect.Height; w.origin=origin; }
        else Require(w.width==rect.Width && w.height==rect.Height && w.origin==origin,"window_moved");
    }
    static byte[] Capture(Window w,bool initial) {
        Check(w,initial);
        using(var bmp=new Bitmap(w.width,w.height,PixelFormat.Format24bppRgb))
        using(var g=Graphics.FromImage(bmp))
        using(var stream=new MemoryStream()) {
            IntPtr dc=g.GetHdc();
            try { Require(PrintWindow(w.Handle,dc,3),"no_frame"); }
            finally { g.ReleaseHdc(dc); }
            bmp.Save(stream,ImageFormat.Png);
            Check(w,false);
            return stream.ToArray();
        }
    }
    static string Hash(byte[] data) {
        using(var hash=SHA256.Create())return Convert.ToBase64String(hash.ComputeHash(data));
    }
    public static string View(Window w) {
        Require(SetThreadDpiAwarenessContext(new IntPtr(-4))!=IntPtr.Zero,"dpi");
        byte[] data=Capture(w,true);
        w.digest=Hash(data);
        return Convert.ToBase64String(data);
    }
    static bool Matches(byte[] frame,Probe p) {
        if(p==null)return false;
        using(var stream=new MemoryStream(frame))
        using(var bmp=new Bitmap(stream)){
            Color c=bmp.GetPixel(p.x,p.y),e=Color.FromArgb(p.rgb);
            return Math.Max(Math.Abs(c.R-e.R),Math.Max(Math.Abs(c.G-e.G),Math.Abs(c.B-e.B)))<=p.tolerance;
        }
    }
    void Guard(bool active) {
        Application.DoEvents();
        Require(!external,"user_input");
        Require(!cancelled && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()<deadline,"cancelled");
        Check(source,false);
        if(destination!=null)Check(destination,false);
        if(active)Require(GetForegroundWindow()==source.Handle,"focus_changed");
    }
    void Wait(int ms,bool active) {
        Stopwatch sw=Stopwatch.StartNew();
        do { Guard(active); if(sw.ElapsedMilliseconds>=ms)return; Thread.Sleep(5); }while(true);
    }
    public static Point Absolute(Point p,Rectangle desktop) {
        Require(desktop.Contains(p) && desktop.Width<=65536 && desktop.Height<=65536,"off_desktop");
        // Use the first representable input at or after the pixel's left edge.
        // Rounding to the nearest centre fails on very wide virtual desktops.
        return new Point((int)Math.Ceiling((p.X-desktop.X)*65536.0/desktop.Width),
                         (int)Math.Ceiling((p.Y-desktop.Y)*65536.0/desktop.Height));
    }
    void Move(Point p) {
        Point input=Absolute(p,new Rectangle(GetSystemMetrics(76),GetSystemMetrics(77),GetSystemMetrics(78),GetSystemMetrics(79)));
        mouse_event(0xc001,input.X,input.Y,0,tag);
    }
    Point At(Waypoint p) {
        Window w=p.target?destination:source;
        Require(w!=null && p.x>=0 && p.y>=0 && p.x<w.width && p.y<w.height,"outside_window");
        return new Point(w.origin.X+p.x,w.origin.Y+p.y);
    }
    void Key(int k,bool up) { keybd_event((byte)k,0,up?2U:0U,tag); }
    void Hit(Point p,Window w) {
        Require(GetAncestor(WindowFromPoint(p),2)==w.Handle,"covered");
        Point actual; Require(GetCursorPos(out actual),"no_cursor");
        errorPx=Math.Max(Math.Abs(actual.X-p.X),Math.Abs(actual.Y-p.Y));
        Require(errorPx<=1,"cursor_mismatch");
    }
    bool TransformWindow(AutomationElement el,TransformPattern provider,System.Windows.Rect rect,Point start) {
        // A top-level UIA provider can activate or hide its window on Move.
        // Keep UIA for capability and readback, and require NOACTIVATE on delivery.
        bool move=pattern=="move";
        Require(move?provider.Current.CanMove:provider.Current.CanResize,"transform_unavailable");
        Require(el.Current.NativeWindowHandle==source.Handle.ToInt32(),"control_changed");
        Point finish=At(path[path.Length-1]);
        int x=(int)Math.Round(rect.X),y=(int)Math.Round(rect.Y);
        int w=(int)Math.Round(rect.Width),h=(int)Math.Round(rect.Height);
        if(move){x+=finish.X-start.X;y+=finish.Y-start.Y;}
        else{w=(int)Math.Round(value);h=(int)Math.Round(second);}
        Require(w>0 && h>0 && (long)w*h<=24000000,"geometry");
        var next=new Rectangle(x,y,w,h);
        Require(Array.Exists(Screen.AllScreens,s=>s.WorkingArea.IntersectsWith(new Rectangle(next.X,next.Y,next.Width,30))),"off_desktop");
        IntPtr previous=GetForegroundWindow();
        Guard(false);
        route=move?"SetWindowPos.Move":"SetWindowPos.Resize";
        sent=true;
        Require(SetWindowPos(source.Handle,IntPtr.Zero,x,y,w,h,0x0214U|(move?1U:2U)),"transform_failed");
        Check(source,true);
        Wait(100,false);
        Require(previous==GetForegroundWindow(),"focus_changed");
        var actual=el.Current.BoundingRectangle;
        confirmed=Math.Abs(actual.X-x)<=1 && Math.Abs(actual.Y-y)<=1 &&
            Math.Abs(actual.Width-w)<=1 && Math.Abs(actual.Height-h)<=1;
        return true;
    }
    // Only opt into providers whose semantics the caller specified. UIA Drag
    // is read-only. RangeValue and Transform have actual mutation methods.
    bool Background() {
        if(undo)return false;
        Point start=At(path[0]);
        AutomationElement el;
        if(windowTransform){
            Require(!borrow && (pattern=="move" || pattern=="resize"),"window_transform");
            el=AutomationElement.FromHandle(source.Handle);
        }else if(String.IsNullOrEmpty(automationId)){
            if(GetAncestor(WindowFromPoint(start),2)!=source.Handle){
                Require(String.IsNullOrEmpty(pattern),"covered");
                return false;
            }
            el=AutomationElement.FromPoint(new System.Windows.Point(start.X,start.Y));
            Require(el!=null && !el.Current.IsPassword,"protected_control");
        }else{
            var root=AutomationElement.FromHandle(source.Handle);
            var matches=root.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,automationId));
            Require(matches.Count==1,"ambiguous_control");
            el=matches[0];
        }
        foreach(var supported in el.GetSupportedPatterns())
            if(supported!=null && supported.Id==10030)dragProvider=true;
        // Never infer a value or units from an arbitrary pixel path.
        if(String.IsNullOrEmpty(pattern))return false;
        object provider;
        var rect=el.Current.BoundingRectangle;
        Require(el.Current.IsEnabled && !el.Current.IsPassword && rect.Contains(start.X,start.Y),"control_changed");
        Guard(false);
        if(pattern=="range" && el.TryGetCurrentPattern(RangeValuePattern.Pattern,out provider)){
            var range=(RangeValuePattern)provider;
            Require(!range.Current.IsReadOnly && value>=range.Current.Minimum && value<=range.Current.Maximum,"range");
            route="RangeValue"; Guard(false); sent=true; range.SetValue(value); Wait(80,false);
            reading=range.Current.Value; confirmed=Math.Abs(reading-value)<.001; return true;
        }
        if(pattern=="scroll" && el.TryGetCurrentPattern(ScrollPattern.Pattern,out provider)){
            var scroll=(ScrollPattern)provider;
            route="Scroll"; Guard(false); sent=true; scroll.SetScrollPercent(-1,value); Wait(80,false);
            reading=scroll.Current.VerticalScrollPercent; confirmed=Math.Abs(reading-value)<.1; return true;
        }
        if(pattern=="message" && el.Current.ClassName=="msctls_trackbar32"){
            var handle=new IntPtr(el.Current.NativeWindowHandle); IntPtr pos;
            Require(handle!=IntPtr.Zero && GetAncestor(handle,2)==source.Handle,"control_changed");
            route="TBM_SETPOS"; Guard(false); sent=true;
            Require(SendMessageTimeout(handle,0x405,new IntPtr(1),new IntPtr((int)value),2,300,out pos)!=IntPtr.Zero &&
                SendMessageTimeout(handle,0x400,IntPtr.Zero,IntPtr.Zero,2,300,out pos)!=IntPtr.Zero,"message_timeout");
            reading=pos.ToInt32(); confirmed=reading==value; return true;
        }
        if(el.TryGetCurrentPattern(TransformPattern.Pattern,out provider)){
            var transform=(TransformPattern)provider;
            if(windowTransform)return TransformWindow(el,transform,rect,start);
            Require(el.Current.NativeWindowHandle!=source.Handle.ToInt32(),"explicit_window_required");
            if(pattern=="move" && transform.Current.CanMove){
                Point finish=At(path[path.Length-1]);
                double x=rect.X+finish.X-start.X,y=rect.Y+finish.Y-start.Y;
                route="Transform.Move"; Guard(false); sent=true; transform.Move(x,y);
                Wait(80,false);
                rect=el.Current.BoundingRectangle;
                confirmed=Math.Abs(rect.X-x)<=1 && Math.Abs(rect.Y-y)<=1; return true;
            }
            if(pattern=="resize" && transform.Current.CanResize){
                route="Transform.Resize"; Guard(false); sent=true; transform.Resize(value,second);
                Wait(80,false);
                rect=el.Current.BoundingRectangle;
                confirmed=Math.Abs(rect.Width-value)<=1 && Math.Abs(rect.Height-second)<=1; return true;
            }
            if(pattern=="rotate" && transform.Current.CanRotate){
                route="Transform.Rotate"; Guard(false); sent=true; transform.Rotate(value); return true;
            }
        }
        Require(!windowTransform,"transform_unavailable");
        return false;
    }
    sealed class Notice:Form {
        protected override bool ShowWithoutActivation {get{return true;}}
        protected override CreateParams CreateParams {get{
            var cp=base.CreateParams; cp.ExStyle|=0x080000a0;return cp;
        }}
    }
    byte[] HighlightFrame(Window w) {
        // Keep the hook thread pumping while another application paints.
        var task=System.Threading.Tasks.Task.Factory.StartNew(delegate {
            IntPtr old=SetThreadDpiAwarenessContext(new IntPtr(-4));
            try { return Capture(w,false); }
            finally { SetThreadDpiAwarenessContext(old); }
        });
        var watch=Stopwatch.StartNew();
        while(!task.IsCompleted){
            Require(watch.ElapsedMilliseconds<500,"highlight_timeout");
            Wait(5,true);
        }
        return task.Result;
    }
    void Foreground() {
        Require(borrow,"foreground_required");
        route=undo?"undo":"foreground";
        IntPtr old=GetForegroundWindow(); Point cursor;
        Require(GetCursorPos(out cursor),"no_cursor");
        for(int k=1;k<=254;k++)Require(GetAsyncKeyState(k)>=0,"input_busy");
        using(var notice=new Notice()){
            notice.FormBorderStyle=FormBorderStyle.None; notice.ShowInTaskbar=false;
            notice.StartPosition=FormStartPosition.Manual; notice.TopMost=true;
            notice.Bounds=new Rectangle(source.origin.X+6,source.origin.Y+6,260,36);
            notice.BackColor=Color.FromArgb(74,26,60);
            notice.Controls.Add(new Label{Dock=DockStyle.Fill,ForeColor=Color.White,
                TextAlign=ContentAlignment.MiddleCenter,Text="碧琪正在操作 · 移动鼠标或按键即停"});
            notice.Show(); notice.Refresh();
            var down=new Stack<int>(); bool held=false;
            try {
                Wait(280,false);
                Require(GetForegroundWindow()==old,"focus_changed");
                if(old!=source.Handle)Require(SetForegroundWindow(source.Handle),"activation_denied");
                Wait(100,true);
                Require(Hash(Capture(source,false))==source.digest,"stale_source");
                if(destination!=null)Require(Hash(Capture(destination,false))==destination.digest,"stale_destination");
                Guard(true);
                if(undo) {
                    Guard(true); sent=true; down.Push(17); Key(17,false);
                    Guard(true); down.Push(90); Key(90,false); return;
                }
                Point a=At(path[0]);
                Move(a); Wait(65,true); Hit(a,source);
                foreach(int k in keys){Guard(true);down.Push(k);Key(k,false);}
                if(keys.Length>0)Wait(35,true);
                Guard(true); sent=true; held=true; step=1;
                mouse_event(right?8U:2U,0,0,0,tag);
                Wait(path[0].pause,true);
                for(int i=1;i<path.Length;i++){
                    step=i+1; var p=path[i]; Point b=At(p);
                    var timer=Stopwatch.StartNew();
                    double t;
                    do {
                        Wait(8,true); t=Math.Min(1.0,timer.Elapsed.TotalMilliseconds/p.ms);
                        double ease=t*t*(3-2*t);
                        Move(new Point(a.X+(int)Math.Round((b.X-a.X)*ease),a.Y+(int)Math.Round((b.Y-a.Y)*ease)));
                    }while(t<1);
                    Wait(p.pause,true); a=b;
                }
                Window end=destination??source;
                Wait(70,true);
                if(highlight!=null) {
                    var sw=Stopwatch.StartNew();
                    while(!Matches(HighlightFrame(end),highlight)){
                        Require(sw.ElapsedMilliseconds<1500,"highlight_timeout");Wait(30,true);
                    }
                }
                Guard(true); Hit(a,end); Guard(true); finishReady=true;
            } finally {
                if(held) {
                    // A modal owner may still be foreground while its popup opens.
                    // Escape in that interval can dismiss someone else's dialog.
                    if(!finishReady && IsWindowEnabled(source.Handle) &&
                       GetLastActivePopup(source.Handle)==source.Handle && GetForegroundWindow()==source.Handle){
                        Key(27,false);Key(27,true);
                    }
                    mouse_event(right?16U:4U,0,0,0,tag);
                    // OLE can sample the current key state and pointer after WM_LBUTTONUP.
                    // Keep both stable briefly, without delaying release on takeover.
                    if(finishReady){
                        var drain=Stopwatch.StartNew();
                        while(!external && !cancelled && drain.ElapsedMilliseconds<160 &&
                              GetForegroundWindow()==source.Handle){
                            Application.DoEvents(); Thread.Sleep(4);
                        }
                    }
                }
                while(down.Count>0)Key(down.Pop(),true);
                released=true;
                Application.DoEvents();
                IntPtr active=GetForegroundWindow();
                if(!external && !cancelled && (finishReady || (undo && sent)) && (active==source.Handle ||
                    (finishReady && destination!=null && active==destination.Handle))) {
                    if(!undo)Move(cursor);
                    restored=active==old || SetForegroundWindow(old);
                }
                notice.Close();
            }
        }
    }
    bool finishReady;
    public void Run() {
        var monitor = new Thread(new ThreadStart(delegate { Console.ReadLine(); cancelled=true; }));
        monitor.IsBackground=true; monitor.Start();
        try {
            Require(SetThreadDpiAwarenessContext(new IntPtr(-4))!=IntPtr.Zero,"dpi");
            mouse=(n,w,l)=>OnInput(n,w,l,true); keyboard=(n,w,l)=>OnInput(n,w,l,false);
            mh=SetWindowsHookEx(14,mouse,GetModuleHandle(null),0);
            kh=SetWindowsHookEx(13,keyboard,GetModuleHandle(null),0);
            Require(mh!=IntPtr.Zero && kh!=IntPtr.Zero,"input_guard");
            Guard(false);
            var data=Capture(source,false);
            Require(Hash(data)==source.digest,"stale_source");
            if(destination!=null)data=Capture(destination,false);
            before=Hash(data);
            Require(destination==null || before==destination.digest,"stale_destination");
            Require(!Matches(data,expect) && !Matches(data,highlight),"already_present");
            Guard(false);
            if(!Background()) {
                Guard(false);
                Require(Hash(Capture(source,false))==source.digest,"stale_source");
                if(destination!=null)Require(Hash(Capture(destination,false))==destination.digest,"stale_destination");
                Guard(false);
                Foreground();
            }
            Wait(destination==null?300:850,false);
            data=Capture(destination??source,false);
            after=Hash(data);changed=before!=after;
            Guard(false);
            ResultFrame=data;
            if(expect!=null)confirmed=changed && Matches(data,expect);
            if(!confirmed)reason=changed?"changed_unconfirmed":"no_effect";
        }catch(Exception e){confirmed=false;reason=e.Message;}
        finally{
            if(mh!=IntPtr.Zero)UnhookWindowsHookEx(mh);
            if(kh!=IntPtr.Zero)UnhookWindowsHookEx(kh);
        }
    }
}

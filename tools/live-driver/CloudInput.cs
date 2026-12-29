using System;
using System.IO;
using System.Threading;
using System.Runtime.InteropServices;
public static class CloudInput {
    [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x,y,data,flags,time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct Key { public ushort vk,scan; public int flags,time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct Packet { [FieldOffset(0)] public Mouse m; [FieldOffset(0)] public Key k; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public int type; public Packet data; }
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] data,int size);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int n);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    static IntPtr editor;
    static int seq;
    static StreamWriter log;
    static void Send(Input input,string line) {
        if(GetForegroundWindow()!=editor)throw new Exception("A lost foreground");
        if(SendInput(1,new[]{input},Marshal.SizeOf(typeof(Input)))!=1)throw new Exception("SendInput");
        log.WriteLine(line);
    }
    static void Move(int x,int y) {
        int w=GetSystemMetrics(0),h=GetSystemMetrics(1);
        if(x<0||x>=w||y<0||y>=h)throw new Exception("outside primary");
        int id=++seq;
        Send(new Input{data=new Packet{m=new Mouse{x=(x*65536+32768)/w,y=(y*65536+32768)/h,
            flags=0xA001,extra=new IntPtr(0x51A00000+id)}}},"move "+id+" "+x+" "+y);
        Thread.Sleep(22);
    }
    static void Button(int flags,int delta) {
        Send(new Input{data=new Packet{m=new Mouse{flags=flags,data=delta}}},"button "+flags+" "+delta);
    }
    static void Digit(int n){
        foreach(int flags in new[]{0,2})Send(new Input{type=1,data=new Packet{k=new Key{vk=(ushort)(48+n),flags=flags}}},"key "+n+" "+flags);
    }
    // Plan only. Hosted input and the offline recording test use the same path.
    public static void PlanRound(int r,int left,int right,int y,Action<int,int> move,Action<int> digit,Action<int,int> button) {
        int start=r%2==1?left:right, stop=r%2==1?right:left;
        // Between adjacent rounds the previous release may still be at (start,y).
        // Approach from a distinct point, also different from idle motion at y+6.
        move(start,y+3);
        move(start,y);
        digit((r-1)%5+1);
        button(0x800,r%2==1?120:-120);
        button(2,0);
        for(int i=1;i<=24;i++)move(start+(stop-start)*i/24,y);
        button(4,0);
    }
    public static void Run(string dir,string output) {
        if(Environment.GetEnvironmentVariable("GITHUB_ACTIONS")!="true" || Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT")!="github-hosted" || !Environment.UserInteractive)throw new Exception("CI only");
        SetProcessDPIAware();
        var data=Array.ConvertAll(File.ReadAllText(Path.Combine(dir,"area")).Split(' '),long.Parse);
        editor=new IntPtr(data[0]);
        int left=(int)data[1],right=(int)data[2],y=(int)data[3];
        if(editor==IntPtr.Zero||right-left<160)throw new Exception("fixture geometry");
        using(log=new StreamWriter(output)){
            log.AutoFlush=true;
            int r=0;
            DateTime end=DateTime.UtcNow.AddSeconds(100);
            while(!File.Exists(Path.Combine(dir,"finish"))){
                if(DateTime.UtcNow>end||!Directory.Exists(dir))throw new Exception("deadline");
                if(r<20 && File.Exists(Path.Combine(dir,"round-"+(r+1)))){
                    r++;
                    log.WriteLine("round "+r);
                    PlanRound(r,left,right,y,Move,Digit,Button);
                    File.WriteAllText(Path.Combine(dir,"sent-"+r),"ok");
                }else Move(left+seq%100,y+6);
            }
            if(r!=20)throw new Exception("missing rounds");
        }
    }
}

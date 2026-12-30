// Windows 子会话：同一个账号下的第二个桌面，有它自己的鼠标指针、键盘焦点和前台窗口。
// 这里只做一件事：用系统自带的远程桌面控件（mstscax.dll）连到本机自己的子会话。
// 依据：learn.microsoft.com/windows/win32/termserv/child-sessions
// 家庭版不支持；开启子会话要管理员运行一次；同一时间只能有一个子会话。
using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace PinkieChild {
    [ComImport, Guid("302D8188-0052-4807-806A-362B628F9AC5"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMsRdpExtendedSettings {
        [PreserveSig] int put_Property([MarshalAs(UnmanagedType.BStr)] string name, ref object value);
        [PreserveSig] int get_Property([MarshalAs(UnmanagedType.BStr)] string name, out object value);
    }

    public static class Sessions {
        [DllImport("wtsapi32", SetLastError=true)] static extern bool WTSEnableChildSessions(bool enable);
        [DllImport("wtsapi32", SetLastError=true)] static extern bool WTSIsChildSessionsEnabled(out bool enabled);
        [DllImport("wtsapi32", SetLastError=true)] static extern bool WTSGetChildSessionId(out uint id);
        [DllImport("wtsapi32", SetLastError=true)] static extern bool WTSLogoffSession(IntPtr server, int id, bool wait);

        static void Check(bool ok, string call) {
            if(!ok)throw new InvalidOperationException(call+" 失败，系统错误 "+Marshal.GetLastWin32Error());
        }
        public static bool Enabled() { bool on; Check(WTSIsChildSessionsEnabled(out on),"WTSIsChildSessionsEnabled"); return on; }
        public static void Enable() { Check(WTSEnableChildSessions(true),"WTSEnableChildSessions"); }
        public static void Disable() { Check(WTSEnableChildSessions(false),"WTSEnableChildSessions"); }
        // 没有子会话时返回 -1。
        public static int ChildId() {
            uint id;
            if(!WTSGetChildSessionId(out id) || id==0xFFFFFFFF)return -1;
            return (int)id;
        }
        public static void Logoff(int id) { if(id>0)Check(WTSLogoffSession(IntPtr.Zero,id,true),"WTSLogoffSession"); }
    }

    public sealed class Host : AxHost {
        object ocx;
        public Host(string clsid) : base(clsid) {}
        protected override void AttachInterfaces() { ocx=GetOcx(); }

        static object Get(object target,string name) {
            return target.GetType().InvokeMember(name,BindingFlags.GetProperty,null,target,null);
        }
        static void Set(object target,string name,object value) {
            target.GetType().InvokeMember(name,BindingFlags.SetProperty,null,target,new[]{value});
        }
        // 某些旧控件没有个别属性，跳过并记下来，不让它挡住连接。
        public string Skipped="";
        void Try(object target,string name,object value) {
            try { Set(target,name,value); } catch(Exception) { Skipped+=name+" "; }
        }

        public void Start(int width,int height,bool clipboard) {
            if(ocx==null)throw new InvalidOperationException("远程桌面控件没有建立，先把窗口显示出来。");
            Set(ocx,"Server","localhost");
            Set(ocx,"DesktopWidth",width);
            Set(ocx,"DesktopHeight",height);
            Try(ocx,"ColorDepth",32);
            object advanced=Get(ocx,"AdvancedSettings9");
            // 剪贴板默认不共享：碧琪在子会话里复制东西，不能盖掉用户的剪贴板。
            Set(advanced,"RedirectClipboard",clipboard);
            Try(advanced,"RedirectDrives",false);
            Try(advanced,"RedirectPrinters",false);
            Try(advanced,"RedirectSmartCards",false);
            Try(advanced,"RedirectPorts",false);
            Try(advanced,"AudioCaptureRedirectionMode",false);
            Try(advanced,"EnableCredSspSupport",true);
            Try(advanced,"AuthenticationLevel",(uint)0);
            try { Set(Get(ocx,"SecuredSettings3"),"AudioRedirectionMode",2); } catch(Exception) { Skipped+="AudioRedirectionMode "; }
            object yes=true;
            int hr=((IMsRdpExtendedSettings)ocx).put_Property("ConnectToChildSession",ref yes);
            if(hr!=0)throw new InvalidOperationException("设置 ConnectToChildSession 失败 0x"+hr.ToString("X8"));
            ocx.GetType().InvokeMember("Connect",BindingFlags.InvokeMethod,null,ocx,null);
        }

        // 0 未连接，1 已连接，2 连接中。
        public int Link { get { return ocx==null?0:Convert.ToInt32(Get(ocx,"Connected")); } }
        public string Why {
            get {
                if(ocx==null)return "";
                try { return "extended="+Convert.ToInt32(Get(ocx,"ExtendedDisconnectReason")); }
                catch(Exception e) { return e.GetType().Name; }
            }
        }
        public void Stop() {
            try { if(Link!=0)ocx.GetType().InvokeMember("Disconnect",BindingFlags.InvokeMethod,null,ocx,null); }
            catch(Exception) {}
        }
    }
}

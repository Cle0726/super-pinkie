using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;
using A = System.Windows.Automation.AutomationElement;

// UI Automation only. Never direct keyboard input to whichever window becomes active.
public sealed class FileDialogTask {
    public int pid;
    public long window_id, dialog_id;
    public string window_title, recipient, operation, entry;
    public string[] files, hashes;
    public bool clipboard;
    IntPtr owner { get { return new IntPtr(window_id); } }
    delegate bool Visit(IntPtr h, IntPtr unused);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, int kind);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int id);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int n);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int n);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint msg,IntPtr w,IntPtr l,uint flags,uint timeout,out IntPtr result);
    static void Require(bool ok,string message) { if(!ok) throw new InvalidOperationException(message); }
    bool Mine(IntPtr h) {
        int id;
        GetWindowThreadProcessId(h,out id);
        return id==pid && IsWindowVisible(h);
    }
    A Root() {
        Require(Mine(owner),"目标窗口已关闭或进程不符。");
        var title=new StringBuilder(1024);
        GetWindowText(owner,title,title.Capacity);
        Require(title.ToString()==window_title,"目标窗口标题已变化。");
        return A.FromHandle(owner);
    }
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(int rights,bool inherit,int processId);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr process,int flags,StringBuilder buffer,ref int length);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    static string ImagePath(int processId){
        var handle=OpenProcess(0x1000,false,processId);
        if(handle==IntPtr.Zero)return null;
        try {
            int length=32768;
            var value=new StringBuilder(length);
            return QueryFullProcessImageName(handle,0,value,ref length)?value.ToString():null;
        } finally { CloseHandle(handle); }
    }
    bool OwnsPicker(IntPtr h){
        int child;
        GetWindowThreadProcessId(h,out child);
        if(child==pid)return true;
        // Chromium can delegate its common dialog to a separate browser process.
        // Require the exact owner HWND, session and executable, never title or process name alone.
        if(child<=0||GetWindow(h,4)!=owner)return false;
        try{
            var file=ImagePath(pid);
            return !String.IsNullOrEmpty(file) &&
                String.Equals(file,ImagePath(child),StringComparison.OrdinalIgnoreCase) &&
                Process.GetProcessById(child).SessionId==Process.GetProcessById(pid).SessionId;
        }catch{return false;}
    }
    List<IntPtr> Dialogs() {
        var list=new List<IntPtr>();
        EnumWindows(delegate(IntPtr h,IntPtr unused){
            if(!IsWindowVisible(h))return true;
            var name=new StringBuilder(256);
            GetClassName(h,name,256);
            if(name.ToString()!="#32770")return true;
            var parent=h;
            for(int depth=0;depth<8;depth++){
                parent=GetWindow(parent,4);
                if(parent==IntPtr.Zero)break;
                if(parent==owner){if(OwnsPicker(h)||depth>0)list.Add(h);break;}
            }
            return true;
        },IntPtr.Zero);
        return list;
    }
    static A[] Children(A root) {
        return root.FindAll(TreeScope.Descendants,Condition.TrueCondition).Cast<A>().ToArray();
    }
    static bool Is(A e,ControlType type){return e.Current.ControlType==type;}
    static string Name(A e){return e.Current.Name.Trim();}
    static bool Visible(A e){return !e.Current.IsOffscreen;}
    static A Unique(IEnumerable<A> elements,string error) {
        var list=elements.Take(2).ToArray();
        Require(list.Length==1,error);
        return list[0];
    }
    static void Invoke(A e){
        Require(e.Current.IsEnabled && Visible(e),"按钮当前不可用。");
        var pattern=(InvokePattern)e.GetCurrentPattern(InvokePattern.Pattern);
        pattern.Invoke();
    }
    static bool Wait(Func<bool> test,int ms) {
        var timer=Stopwatch.StartNew();
        do { if(test())return true; Thread.Sleep(100); }while(timer.ElapsedMilliseconds<ms);
        return false;
    }
    void ValidateFiles(){
        for(int i=0;i<files.Length;i++){
            var info=new FileInfo(files[i]);
            Require(info.Exists && (info.Attributes & (FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"文件不可用或链接已改变。");
            using(var stream=info.OpenRead())
            using(var sha=System.Security.Cryptography.SHA256.Create())
                Require(BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant()==hashes[i],"确认后文件已改变。");
        }
    }
    void CheckDialog(IntPtr dialog,string step) {
        Root();
        var dialogs=Dialogs();
        Require(dialogs.Contains(dialog)&&OwnsPicker(dialog),step+"时选择窗口不属于目标软件或已变化。");
        Require(dialogs.Count==1,step+"时发现多个对话框，请先处理提示或报错。");
    }
    void Choose(bool save) {
        var dialog=new IntPtr(dialog_id);
        CheckDialog(dialog,"定位");
        var root=A.FromHandle(dialog);
        Require(Wait(()=>root.FindFirst(TreeScope.Descendants,new PropertyCondition(A.AutomationIdProperty,"1"))!=null,3500),
            "没有找到系统文件窗口的确认按钮。");
        var controls=Children(root);
        var edit=Unique(controls.Where(e=>Is(e,ControlType.Edit) && Visible(e) &&
            (e.Current.AutomationId=="1148" || e.Current.AutomationId=="1001" ||
             Name(e).StartsWith("文件名") || Name(e).StartsWith("File name",StringComparison.OrdinalIgnoreCase))),
            "无法唯一核对文件名输入框。");
        var submit=Unique(controls.Where(e=>Is(e,ControlType.Button) && e.Current.AutomationId=="1" &&
            System.Text.RegularExpressions.Regex.IsMatch(Name(e).Replace("&",""),save?@"^(保存|Save)(\(S\))?$":@"^(打开|选择|Open|Upload|上传)(\([OU]\))?$",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase)),"没有匹配的打开或保存按钮。");
        var value=(ValuePattern)edit.GetCurrentPattern(ValuePattern.Pattern);
        var text=files.Length==1?files[0]:String.Join(" ",files.Select(f=>"\""+f+"\""));
        if(!save)ValidateFiles();
        CheckDialog(dialog,"填写前");
        if(!String.IsNullOrEmpty(recipient))Chat();
        value.SetValue(text);
        Require(value.Current.Value==text,"文件名回读不一致，已停止。");
        CheckDialog(dialog,"回读后");
        if(!String.IsNullOrEmpty(recipient))Chat();
        if(save)Require(!File.Exists(text),"文件已存在，未覆盖。");
        CheckDialog(dialog,"确认前");
        Require(value.Current.Value==text,"确认前文件名已改变。");
        Invoke(submit);
        Require(Wait(()=>!IsWindowVisible(dialog)||Dialogs().Count>1,6500),"文件窗口仍打开，请查看提示。");
        Thread.Sleep(350);
        Require(!IsWindowVisible(dialog)&&Dialogs().Count==0,"出现报错或覆盖询问，请手动核对。");
    }
    A[] Chat(){
        var all=Children(Root()).Where(Visible).ToArray();
        Require(!all.Any(e=>new[]{"登录","请登录","扫码登录","Log in","Sign in"}.Contains(Name(e))),"请先登录。");
        var headers=all.Where(e=>System.Text.RegularExpressions.Regex.IsMatch(e.Current.AutomationId,
            @"^(?:current[_-]?)?(?:conversation|chat|session)[_-]?(?:header|title|name)$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase) ||
            (Is(e,ControlType.Header)||Is(e,ControlType.TitleBar)) && Name(e)==recipient);
        var header=Unique(headers,"没有唯一的会话标题，请先打开指定会话。");
        Require(Name(header)==recipient,"当前会话全名与收件人不符。");
        Require(all.Count(e=>Is(e,ControlType.ListItem)&&Name(e)==recipient)<=1,"会话列表存在同名对象，请先核对。");
        Require(!all.Any(e=>System.Text.RegularExpressions.Regex.IsMatch(Name(e),@"^(发送失败|文件过大|文件太大|超过大小限制|未发送|Send failed|File too large|Retry|重试)")),"发送失败或文件过大，请核对，未重发。");
        return all;
    }
    static void CheckDraft(A[] all){
        foreach(var e in all.Where(e=>Is(e,ControlType.Edit)||Is(e,ControlType.Document))){
            if(!System.Text.RegularExpressions.Regex.IsMatch(e.Current.AutomationId+" "+Name(e),
                @"message.?input|chat.?input|compose|draft|输入消息|消息输入|编辑消息|发送消息|type a message",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase))continue;
            object pattern;
            string value;
            if(e.TryGetCurrentPattern(ValuePattern.Pattern,out pattern))value=((ValuePattern)pattern).Current.Value;
            else if(e.TryGetCurrentPattern(TextPattern.Pattern,out pattern))value=((TextPattern)pattern).DocumentRange.GetText(80);
            else throw new InvalidOperationException("不能确认聊天草稿是否为空，请先核对。");
            Require(String.IsNullOrWhiteSpace(value),"聊天框已有草稿，未发送，请先保存或清空草稿。");
        }
    }
    static bool InArea(A e,string pattern){
        for(int i=0;i<7 && e!=null;i++,e=TreeWalker.ControlViewWalker.GetParent(e))
            if(System.Text.RegularExpressions.Regex.IsMatch(e.Current.AutomationId+" "+Name(e),pattern,
                System.Text.RegularExpressions.RegexOptions.IgnoreCase))return true;
        return false;
    }
    string[] Attachments(A[] all,bool pending){
        return all.Where(e=>(Is(e,ControlType.Text)||Is(e,ControlType.ListItem)||Is(e,ControlType.DataItem)) &&
            InArea(e,pending?@"pendingfile|attachmentpreview|draftfiles|待发送文件|附件预览":@"outgoingfile|sentfiles|sentmessage|已发送文件|我发送的文件"))
            .Select(Name).Where(n=>!String.IsNullOrEmpty(Path.GetExtension(n))).OrderBy(n=>n).ToArray();
    }
    void Paste(A[] all){
        var editor=Unique(all.Where(e=>Is(e,ControlType.Edit)&&e.Current.HasKeyboardFocus),"没有已聚焦的聊天输入框，不借用前台。");
        IntPtr h=new IntPtr(editor.Current.NativeWindowHandle);
        Require(Mine(h)&&GetForegroundWindow()==owner,"未取得前台授权，未使用剪贴板。");
        uint initial=GetClipboardSequenceNumber();
        var saved=Clipboard.GetDataObject();
        var snapshot=new DataObject();
        if(saved!=null)foreach(var fmt in saved.GetFormats(false)){
            Require(fmt==DataFormats.UnicodeText||fmt==DataFormats.Text||fmt==DataFormats.StringFormat||
                fmt==DataFormats.FileDrop,"当前剪贴板无法原样还原，已停下。");
            var data=saved.GetData(fmt,false);
            Require(data is string || data is string[],"剪贴板内容不支持安全备份。");
            snapshot.SetData(fmt,false,data);
        }
        Chat();
        var paths=new System.Collections.Specialized.StringCollection();
        paths.AddRange(files);
        Require(initial==GetClipboardSequenceNumber(),"剪贴板已改变。");
        Clipboard.SetFileDropList(paths);
        uint seq=GetClipboardSequenceNumber();
        try {
            Require(GetForegroundWindow()==owner&&editor.Current.HasKeyboardFocus,"前台已改变。");
            CheckDraft(Chat());
            IntPtr result;
            Require(SendMessageTimeout(h,0x302,IntPtr.Zero,IntPtr.Zero,2,1500,out result)!=IntPtr.Zero,"未核实粘贴。");
        } finally {
            if(seq==GetClipboardSequenceNumber()){
                if(saved==null||snapshot.GetFormats(false).Length==0)Clipboard.Clear();
                else Clipboard.SetDataObject(snapshot,true,5,100);
            }
        }
    }
    void SaveReceived(){
        var all=Chat();
        var label=Unique(all.Where(e=>Name(e)==entry&&InArea(e,@"receivedfile|incomingfile|收到的文件|接收的文件")),"没有唯一的接收附件，请核对文件名。");
        Require(Dialogs().Count==0,"已有窗口，未操作。");
        var row=TreeWalker.ControlViewWalker.GetParent(label);
        Require(row!=null,"无法确认附件所属位置。");
        var button=Unique(Children(row).Where(e=>Is(e,ControlType.Button)&&
            new[]{"另存为","另存为…","保存到","Save as","Save As"}.Contains(Name(e))),"请在该附件旁打开另存为，使用 save_as。");
        Chat();
        Invoke(button);
        Require(Wait(()=>Dialogs().Count>0,5000),"没有打开保存窗口。");
        dialog_id=Dialogs().Single().ToInt64();
        Choose(true);
    }
    public string Run(){
        var held=new List<FileStream>();
        try {
            if(operation=="send"||operation=="open")
                foreach(var file in files)held.Add(new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read));
            return Execute();
        } catch(IOException) {
            throw new InvalidOperationException("文件已被占用或不可用，请先关闭占用程序并确认文件已下载到本机。");
        } finally {
            foreach(var stream in held)stream.Dispose();
        }
    }
    string Execute(){
        if(operation=="clipboard"){
            Require(Clipboard.ContainsImage(),"剪贴板中没有可用图片。");
            using(var bitmap=Clipboard.GetImage())
            using(var stream=new FileStream(files[0],FileMode.CreateNew,FileAccess.Write))
                bitmap.Save(stream,System.Drawing.Imaging.ImageFormat.Png);
            return "saved";
        }
        Root();
        if(operation=="receive"){SaveReceived();return "closed";}
        if(operation=="open"||operation=="save"){
            Choose(operation=="save");
            return "closed";
        }
        var all=Chat();
        var names=files.Select(f=>Path.GetFileName(f)).OrderBy(n=>n).ToArray();
        var before=Attachments(all,false);
        Require(!before.Intersect(names).Any(),"会话已有同名文件，请先核对，未重发。");
        Require(!Attachments(all,true).Any(),"已有待发附件，请先处理。");
        CheckDraft(all);
        if(operation=="probe")return "verified";
        ValidateFiles();
        var buttons=all.Where(e=>Is(e,ControlType.Button)&&new[]{"发送文件","文件","添加附件","附件","Send file","Attach file","Attach files","上传文件"}.Contains(Name(e))).ToArray();
        Require(Dialogs().Count==0,"已有对话框，未操作。");
        if(buttons.Length==0 && clipboard)Paste(all);
        else {
            var button=Unique(buttons,"没有唯一的发送文件入口。");
            Chat();
            Invoke(button);
            Require(Wait(()=>Dialogs().Count>0,6500),"没有打开文件选择窗口。");
            dialog_id=Dialogs().Single().ToInt64();
            Choose(false);
        }
        Require(Wait(()=>Attachments(Chat(),true).SequenceEqual(names),5000),"待发文件不符或无法核实，未点击发送。");
        ValidateFiles();
        all=Chat();
        CheckDraft(all);
        Require(Attachments(all,true).SequenceEqual(names),"待发附件已改变。");
        var send=Unique(all.Where(e=>Is(e,ControlType.Button)&&new[]{"发送","Send","发送(S)"}.Contains(Name(e))),"没有唯一的发送按钮。");
        Invoke(send);
        Require(Wait(()=>{var current=Chat();return !Attachments(current,true).Any()&&names.All(n=>Attachments(current,false).Contains(n));},12000),
            "未核实会话中的新文件，请查看发送状态，禁止重发。");
        Thread.Sleep(500);
        Chat();
        return "sent";
    }
}

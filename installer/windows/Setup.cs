using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Diagnostics;
using System.Runtime.InteropServices;

internal static class Payload {
    const string Prefix = "超級碧琪/";
    internal const long Required = Build.Size + 256L * 1024 * 1024;
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateDirectory(string path, IntPtr security);

    internal static Stream Resource(string name) {
        var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (s == null) throw new InvalidDataException("安装包不完整，请重新下载。");
        return s;
    }

    // 返回 true：这里已经装过，走覆盖重装。
    internal static bool Check(string root, bool space = true) {
        Existing.RequireSamePlace(root);
        Existing.RefuseDuringUpdate();
        bool again = Existing.Owned(root);
        if (root != Path.GetFullPath(root) || root.StartsWith(@"\\") || Path.GetFileName(root) != "SuperPinkie"
            || new DriveInfo(Path.GetPathRoot(root)).DriveType != DriveType.Fixed)
            throw new IOException("请选择本机硬盘上的安装位置。");
        if (!again && (Directory.Exists(root) || File.Exists(root)))
            throw new IOException("安装位置已存在，不会覆盖原文件。请换一个文件夹。");
        Integration.CheckParents(root);
        if (Path.Combine(root, "App").Length + 1 + Build.Longest >= 260)
            throw new IOException("安装路径太长，请选择更靠近盘符的文件夹。");
        if (space && new DriveInfo(Path.GetPathRoot(root)).AvailableFreeSpace < Required)
            throw new IOException(again ? "磁盘空间不足，请先清理一些空间。" : "磁盘空间不足，请换一个盘。");
        return again;
    }

    static void Verify(Stream src, CancellationToken token, Action<int,string,string> report) {
        using (var hash = SHA256.Create()) {
            byte[] buffer = new byte[1024 * 1024];
            int count, last = -1;
            while ((count = src.Read(buffer, 0, buffer.Length)) > 0) {
                token.ThrowIfCancellationRequested();
                hash.TransformBlock(buffer, 0, count, null, 0);
                int pct = (int)(src.Position * 5 / src.Length);
                if (last != pct) report(last = pct, "正在校验安装包", "正在检查离线文件是否完整…");
            }
            hash.TransformFinalBlock(buffer, 0, 0);
            if (BitConverter.ToString(hash.Hash).Replace("-", "").ToLowerInvariant() != Build.Hash)
                throw new InvalidDataException("安装包校验失败，请重新下载安装包。");
        }
        src.Position = 0;
    }

    static void Extract(Stream src, string stage, List<string> files, CancellationToken token,
                        Action<int,string,string> report) {
        long done = 0;
        int last = -1;
        byte[] buffer = new byte[81920];
        using (var zip = new ZipArchive(src, ZipArchiveMode.Read)) {
            foreach (var entry in zip.Entries) {
                token.ThrowIfCancellationRequested();
                if (entry.FullName.EndsWith("/")) continue;
                if (!entry.FullName.StartsWith(Prefix, StringComparison.Ordinal))
                    throw new InvalidDataException("安装包目录不正确。");
                string rel = @"App\" + entry.FullName.Substring(Prefix.Length).Replace('/', '\\');
                string path = Integration.CheckedFile(stage, rel);
                if (path.Length >= 260) throw new PathTooLongException();
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                using (var input = entry.Open())
                using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    files.Add(rel);
                    int read;
                    while ((read = input.Read(buffer, 0, buffer.Length)) > 0) {
                        token.ThrowIfCancellationRequested();
                        output.Write(buffer, 0, read);
                        done += read;
                        int pct = 5 + (int)(done * 93 / Build.Size);
                        if (pct != last) report(last = pct, "正在解压程序文件",
                            String.Format("已解压 {0:N0} MB   /   {1:N0} MB", done / 1048576.0, Build.Size / 1048576.0));
                    }
                    if (output.Length != entry.Length) throw new InvalidDataException("解压文件不完整。");
                }
            }
        }
        if (done != Build.Size || !File.Exists(Integration.Program(stage)) ||
            !File.Exists(Path.Combine(stage, @"App\_internal\build-info.json")))
            throw new InvalidDataException("安装文件不完整。");
    }

    internal static bool Install(string root, bool shortcut, CancellationToken token, Action<int,string,string> report) {
        bool again = Check(root);
        string parent = Path.GetDirectoryName(root);
        string stage = Path.Combine(parent, ".p" + Guid.NewGuid().ToString("N").Substring(0, 9));
        var files = new List<string>();
        bool moved = false;
        using (var src = Resource("Portable")) {
            Verify(src, token, report);
            token.ThrowIfCancellationRequested();
            Directory.CreateDirectory(parent);
            if (!CreateDirectory(stage, IntPtr.Zero))
                throw new IOException("无法创建安装文件夹，请选择有写入权限的位置。");
            try {
                Extract(src, stage, files, token, report);
                using (var output = File.Open(Path.Combine(stage, "Uninstall.exe"), FileMode.CreateNew, FileAccess.Write)) {
                    using (var uninstaller = Resource("Remove")) uninstaller.CopyTo(output);
                }
                using (var list = new StreamWriter(File.Open(Path.Combine(stage, "install-files.txt"), FileMode.CreateNew, FileAccess.Write)))
                    foreach (var item in files) list.WriteLine(item);
                report(99, again ? "正在替换程序文件" : "正在完成安装", "正在创建快捷方式和卸载入口…");
                token.ThrowIfCancellationRequested();
                if (Check(root, false) != again) throw new IOException("安装位置刚刚有变化，请重试。");
                Existing.Stop(root);
                if (again) {
                    bool linked = Existing.Swap(root, stage, shortcut);
                    Integration.RemoveFiles(stage, new [] { "Uninstall.exe", "install-files.txt" });
                    return linked;
                }
                Directory.Move(stage, root);
                moved = true;
                return Integration.Register(root, shortcut);
            } catch {
                if (moved) Integration.Unregister(root);
                Integration.RemoveFiles(moved ? root : stage, files.Concat(new [] { "Uninstall.exe", "install-files.txt" }));
                throw;
            }
        }
    }
}

internal sealed class Wizard {
    readonly Window win;
    readonly string quick;
    readonly string found;
    string target;
    bool custom, complete, committing;
    CancellationTokenSource active;
    T El<T>(string id) where T : FrameworkElement { return (T)win.FindName(id); }
    void Text(string id, string value) { El<TextBlock>(id).Text = value; }
    Button Primary { get { return El<Button>("Primary"); } }
    Button Secondary { get { return El<Button>("Secondary"); } }

    Wizard(string local) {
        quick = Path.Combine(local, "Programs", "SuperPinkie");
        if (quick.Length + 5 + Build.Longest >= 260)
            quick = Path.Combine(local, "Apps", "SuperPinkie");
        using (var stream = Payload.Resource("Wizard")) win = (Window)XamlReader.Load(stream);
        using (var stream = Payload.Resource("Logo")) {
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.StreamSource = stream;
            image.EndInit();
            El<Image>("Logo").Source = image;
        }
        Text("Version", "版本 " + Build.Version);
        El<Border>("Drag").MouseLeftButtonDown += delegate { win.DragMove(); };
        El<Button>("Minimize").Click += delegate { win.WindowState = WindowState.Minimized; };
        El<Button>("Close").Click += delegate { win.Close(); };
        win.Closing += (sender, e) => {
            if (active != null) { e.Cancel = true; Cancel(); }
        };
        Primary.Click += delegate {
            if (active != null) win.WindowState = WindowState.Minimized;
            else if (complete) Launch();
            else Begin();
        };
        Secondary.Click += delegate {
            if (active != null) Cancel();
            else if (complete || found != null) win.Close();
            else Options(!custom, quick);
        };
        El<Button>("Browse").Click += delegate {
            using (var dlg = new System.Windows.Forms.FolderBrowserDialog()) {
                dlg.Description = "选择要存放 Super Pinkie 的文件夹，程序将自动创建 SuperPinkie 子目录。";
                dlg.SelectedPath = Path.GetDirectoryName(target);
                if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                    Choose(Path.Combine(dlg.SelectedPath, "SuperPinkie"));
            }
        };
        found = Existing.Find(quick);
        El<CheckBox>("Shortcut").IsChecked = found == null || Integration.OnDesktop(found);
        Options(false, found ?? quick);
    }

    void Options(bool advanced, string path) {
        custom = advanced;
        Text("Heading", custom ? "自定义安装" : "安装 Super Pinkie");
        Text("Intro", custom ? "选择安装盘，也可以浏览文件夹指定位置。" : "无需解压，安装完成后即可使用。");
        El<StackPanel>("Options").Visibility = Visibility.Visible;
        El<StackPanel>("Work").Visibility = Visibility.Collapsed;
        El<Button>("Browse").Visibility = El<StackPanel>("Drives").Visibility =
            custom ? Visibility.Visible : Visibility.Collapsed;
        Primary.Content = custom ? "开始安装" : "安装";
        Secondary.Content = custom ? "返回" : "自定义安装";
        if (found != null) {
            Text("Heading", "重新安装 Super Pinkie");
            Primary.Content = "重新安装";
            Secondary.Content = "取消";
        }
        if (found != null || Existing.Running(path))
            Text("Intro", "记忆、设置和项目会保留，正在运行的碧琪会先关闭。");
        Choose(path);
    }

    void Choose(string path) {
        target = path;
        Text("Location", target);
        El<TextBlock>("Location").ToolTip = target;
        string drive = Path.GetPathRoot(path);
        var buttons = El<StackPanel>("Drives").Children;
        buttons.Clear();
        try {
            var disk = new DriveInfo(drive);
            if (disk.DriveType != DriveType.Fixed) throw new IOException();
            Text("Space", String.Format("需要约 {0:F1} GB    ·    {1} 盘可用 {2:F1} GB",
                Math.Ceiling(Payload.Required / 107374182.4) / 10, drive[0], disk.AvailableFreeSpace / 1073741824.0));
            if (!custom) return;
            foreach (var d in DriveInfo.GetDrives().Where(x => x.DriveType == DriveType.Fixed && x.IsReady).Take(3)) {
                bool selected = String.Equals(d.Name, drive, StringComparison.OrdinalIgnoreCase);
                var button = new Button {
                    Width = 110, Height = 36, Margin = new Thickness(0, 0, 8, 0),
                    Content = d.Name[0] + " 盘" + (selected ? "  ✓" : ""),
                    Background = (Brush)new BrushConverter().ConvertFromString(selected ? "#E4E4E7" : "#F7F7F8"),
                    Foreground = (Brush)new BrushConverter().ConvertFromString(selected ? "#1D1D1F" : "#6E6E73")
                };
                string next = d.Name == Path.GetPathRoot(quick) ? quick : Path.Combine(d.Name, "SuperPinkie");
                button.Click += delegate { Choose(next); };
                buttons.Add(button);
            }
        } catch (Exception) { Text("Space", "无法读取磁盘空间，请重新选择本机安装位置。"); }
    }

    void Progress(int percent, string stage, string detail) {
        Text("Stage", stage);
        Text("Percent", percent + "%");
        Text("Detail", detail);
        var bar = El<Border>("Fill");
        bar.Width = ((Border)bar.Parent).ActualWidth * percent / 100;
        if (percent == 99) {
            committing = true;
            Secondary.IsEnabled = false;
        }
    }

    void Cancel() {
        if (committing || active.IsCancellationRequested) return;
        if (MessageBox.Show(win, "要取消安装并清理本次解压的文件吗？", Integration.Product,
            MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) == MessageBoxResult.Yes
            && active != null && !committing) {
            active.Cancel();
            Secondary.IsEnabled = false;
            Text("Stage", "正在清理本次安装文件…");
        }
    }

    async void Begin() {
        if (Existing.Newer(target) && MessageBox.Show(win, "已安装的版本比 " + Build.Version + " 新，仍要换成这一版吗？",
            Integration.Product, MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
        active = new CancellationTokenSource();
        bool shortcut = El<CheckBox>("Shortcut").IsChecked == true;
        El<StackPanel>("Options").Visibility = Visibility.Collapsed;
        El<StackPanel>("Work").Visibility = Visibility.Visible;
        Text("Heading", "正在安装 Super Pinkie");
        Text("Intro", "可以最小化窗口，安装会在后台继续。");
        Primary.Content = "最小化";
        Secondary.Content = "取消安装";
        Progress(0, "正在准备安装", "检查安装位置…");
        try {
            bool linked = await Task.Run(() => Payload.Install(target, shortcut, active.Token, (p, s, d) =>
                win.Dispatcher.Invoke(new Action(() => Progress(p, s, d)))));
            complete = true;
            Text("Heading", "Super Pinkie 已安装");
            Text("Intro", "现在可以打开使用。");
            Progress(100, "安装完成", linked ? target : "未能创建快捷方式。安装位置：" + target);
            Primary.Content = "立即打开";
            Secondary.Content = "完成";
        } catch (OperationCanceledException) {
            Options(custom, target);
        } catch (Exception ex) {
            Options(custom, target);
            MessageBox.Show(win, ex.Message, "安装未完成", MessageBoxButton.OK, MessageBoxImage.Warning);
        } finally {
            active.Dispose();
            active = null;
            committing = false;
            Secondary.IsEnabled = true;
        }
    }

    void Launch() {
#if !TEST_INSTALLER
        try {
            string exe = Integration.Program(target);
            Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = Path.GetDirectoryName(exe), UseShellExecute = false });
            win.Close();
        } catch (Exception ex) { MessageBox.Show(win, ex.Message, Integration.Product); }
#endif
    }

    [STAThread]
    static int Main() {
#if TEST_INSTALLER
        try { return Test(); }
        catch (Exception e) { Console.Error.WriteLine(e.GetType().Name + ": " + e.Message + "\n" + e.StackTrace); return 1; }
#else
        bool owns;
        using (var mutex = new Mutex(true, @"Local\SuperPinkie.Windows.Setup", out owns)) {
            if (!owns) { MessageBox.Show("安装程序已在运行。", Integration.Product); return 1; }
            try {
                var wizard = new Wizard(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
                return new Application().Run(wizard.win);
            } catch (Exception ex) { MessageBox.Show(ex.Message, Integration.Product); return 1; }
        }
#endif
    }

#if TEST_INSTALLER
    internal static void Assert(bool ok, string msg) { if (!ok) throw new Exception(msg); }
    static int Test() {
        string sandbox = Path.Combine(Path.GetTempPath(), "pk" + Guid.NewGuid().ToString("N").Substring(0, 8));
        Console.WriteLine("Sandbox: " + sandbox);
        string root = Path.Combine(sandbox, "SuperPinkie");
        if (Directory.Exists(sandbox)) return 1;
        Directory.CreateDirectory(sandbox);
        var ui = new Wizard(sandbox);
        Assert(ui.target == ui.quick && ui.quick.StartsWith(sandbox + "\\"), "quick path");
        ui.Secondary.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert(ui.custom && ui.El<Button>("Browse").Visibility == Visibility.Visible, "custom");
        ui.Choose(root);
        Assert(ui.target == root, "custom path");
        ui.Secondary.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert(ui.target == ui.quick, "back");
        Console.WriteLine("PASS wizard and quick/custom choices");
        string record = Path.Combine(root, "install-files.txt");
        string keep = Path.Combine(root, "keep.txt");
        var stop = new CancellationTokenSource();
        try {
            Payload.Install(ui.quick, false, stop.Token, (pct, stage, detail) => {
                if (pct >= 6) stop.Cancel();
            });
            throw new Exception("did not cancel");
        } catch (OperationCanceledException) {}
        Assert(!Directory.EnumerateFileSystemEntries(Path.GetDirectoryName(ui.quick)).Any(), "rollback");
        Directory.Delete(Path.GetDirectoryName(ui.quick));
        Console.WriteLine("PASS cancel during extraction and rollback");
        int last = -1;
        Payload.Install(root, true, CancellationToken.None, (pct, stage, detail) => {
            Assert(pct >= last, "progress");
            last = pct;
            if (pct % 10 == 0) Console.WriteLine(pct + "%");
        });
        string link = Path.Combine(sandbox, Integration.Product + ".lnk");
        Assert(last == 99 && File.Exists(link) && File.Exists(Path.Combine(root, "Uninstall.exe")), "integration");
        var files = File.ReadAllLines(record);
        Assert(files.All(f => File.Exists(Path.Combine(root, f))), "file list");
        Console.WriteLine("PASS verified extraction: " + files.Length + " files, shortcut, uninstall entry");
        File.WriteAllText(keep, "keep");
        string foreign = Path.Combine(sandbox, "other", "SuperPinkie");
        Directory.CreateDirectory(foreign);
        try { Payload.Check(foreign); throw new Exception("overwrite"); } catch (IOException) {}
        Directory.Delete(Path.GetDirectoryName(foreign), true);
        try {
            Integration.RemoveFiles(root, new [] { files[0], @"App\_internal\..\..\keep.txt" });
            throw new Exception("traversal");
        } catch (InvalidDataException) {}
        Assert(File.Exists(Path.Combine(root, files[0])), "preflight");
        ReinstallTest.Run(sandbox, root, files);
        files = File.ReadAllLines(record);
        Integration.RemoveFiles(root, files.Concat(new [] { "Uninstall.exe", "install-files.txt" }));
        Integration.Unregister(root);
        Assert(File.ReadAllText(keep) == "keep" && !File.Exists(link) && !Directory.Exists(Path.Combine(root, "App")), "uninstall");
        File.Delete(keep);
        Directory.Delete(root);
        Directory.Delete(sandbox);
        Console.WriteLine("PASS refuse overwrite, traversal and selective uninstall");
        return 0;
    }
#endif
}

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

// 覆盖重装：认出已有安装、关掉正在跑的碧琪、整包换掉 App 目录，换不成就换回旧的。
internal static class Existing {
    static readonly string[] Records = { "Uninstall.exe", "install-files.txt" };
    static readonly string[] Helpers = { "msedgewebview2.exe", "msedge.exe", "chrome.exe", "node.exe",
                                         "python.exe", "pythonw.exe", "cmd.exe", "conhost.exe" };
    // 应用内更新器中途留下的整包也叫这几个名字（app/windows_updater.py）。
    static readonly Regex Leftover = new Regex(@"^App\.(previous|failed|partial|restoring)-[0-9a-f]{32}$");
#if TEST_INSTALLER
    internal static Action BeforeRegister = delegate {};
#endif

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern uint GetLongPathName(string path, StringBuilder result, uint size);

    static bool Same(string a, string b) { return String.Equals(a, b, StringComparison.OrdinalIgnoreCase); }

    static string Registered() {
        string root = Integration.Installed();
        try {
            if (String.IsNullOrEmpty(root) || !Path.IsPathRooted(root) || !Same(Path.GetFileName(root), "SuperPinkie")
                || !Directory.Exists(root)) return null;
            return Path.GetFullPath(root);
        } catch (Exception) { return null; }
    }

    // 登记丢了也认自己装的目录；别人的同名目录不认。
    internal static bool Owned(string root) {
        return Directory.Exists(root) && (Same(Registered(), root) || Records.All(n => File.Exists(Path.Combine(root, n))));
    }

    internal static string Find(string quick) { return Registered() ?? (Owned(quick) ? quick : null); }

    internal static void RequireSamePlace(string root) {
        string found = Registered();
        if (found != null && !Same(found, root)) throw new IOException("已安装在 " + found + "，请重新打开安装程序。");
    }

    internal static bool Newer(string root) {
        try {
            string info = File.ReadAllText(Path.Combine(root, @"App\_internal\build-info.json"));
            var found = Regex.Match(info, "\"version\"\\s*:\\s*\"([0-9]+\\.[0-9]+\\.[0-9]+)\"");
            return found.Success && new Version(found.Groups[1].Value) > new Version(Build.Version);
        } catch (Exception) { return false; }
    }

    static string Long(string path) {
        var full = new StringBuilder(1024);
        uint size = GetLongPathName(path, full, (uint)full.Capacity);
        return size > 0 && size < full.Capacity ? full.ToString() : path;
    }

#if !TEST_INSTALLER
    static string State() {
        string custom = Environment.GetEnvironmentVariable("PINKIE_STATE_ROOT");
        return String.IsNullOrEmpty(custom)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SuperPinkie") : custom;
    }

    static string Read(string name) {
        try { return File.ReadAllText(Path.Combine(State(), name)); } catch (Exception) { return ""; }
    }

    static int Pid(string json) {
        int pid;
        return Int32.TryParse(Regex.Match(json, "\"pid\"\\s*:\\s*([0-9]+)").Groups[1].Value, out pid) ? pid : -1;
    }
#endif

    internal static void RefuseDuringUpdate() {
#if !TEST_INSTALLER
        int pid = Pid(Read(@"updates\in-progress.json"));
        try {
            using (var helper = Process.GetProcessById(pid))
                if (!Same(helper.ProcessName, "powershell")) return;
        } catch (Exception) { return; }
        throw new IOException("碧琪正在更新，请等更新完成后再安装。");
#endif
    }

    // 只认：装在这里的程序、碧琪主程序（旧便携版也算）、它登记过的网关、用着它文件的浏览器和脚本进程。
    static List<int> Processes(string root) {
        string app = Path.Combine(root, "App") + "\\";
        var places = new [] { app, Long(root) + @"\App\" };
        Func<string, bool> names = text => places.Any(p => text.IndexOf(p, StringComparison.OrdinalIgnoreCase) >= 0);
        var result = new List<int>();
#if !TEST_INSTALLER
        string owner = Read("gateway-owner.json"), state = State() + "\\";
        int gateway = Pid(owner);
#endif
        int self = Process.GetCurrentProcess().Id;
        using (var query = new ManagementObjectSearcher("SELECT ProcessId, Name, ExecutablePath, CommandLine FROM Win32_Process"))
        foreach (ManagementObject item in query.Get()) {
            int pid = Convert.ToInt32(item["ProcessId"]);
            string name = item["Name"] as string ?? "", exe = item["ExecutablePath"] as string ?? "",
                line = item["CommandLine"] as string ?? "";
            if (pid == self) continue;
            bool ours = places.Any(p => exe.StartsWith(p, StringComparison.OrdinalIgnoreCase))
                || (Helpers.Contains(name.ToLowerInvariant()) && names(line));
#if !TEST_INSTALLER
            ours = ours || Same(name, Integration.Exe)
                || (pid == gateway && exe.EndsWith(@"\runtime\bin\node.exe", StringComparison.OrdinalIgnoreCase)
                    && owner.IndexOf(exe.Replace("\\", "\\\\"), StringComparison.OrdinalIgnoreCase) >= 0)
                || (Same(name, "msedgewebview2.exe") && line.Contains("--user-data-dir=")
                    && line.IndexOf(state, StringComparison.OrdinalIgnoreCase) >= 0);
#endif
            if (ours) result.Add(pid);
        }
        return result;
    }

    internal static bool Running(string root) {
        try { return Processes(root).Count > 0; } catch (Exception) { return false; }
    }

    static void Each(IEnumerable<int> pids, Action<Process> action) {
        foreach (int pid in pids) {
            try { using (var process = Process.GetProcessById(pid)) action(process); } catch (Exception) {}
        }
    }

    internal static void Stop(string root) {
        var running = Processes(root);
        if (running.Count == 0) return;
#if !TEST_INSTALLER
        // 看门狗看到这个标记就不会把刚关掉的网关又拉起来；碧琪下次打开时自己删。
        try { File.WriteAllText(Path.Combine(State(), "gateway-closed-by-app"), "setup"); } catch (Exception) {}
#endif
        var asked = new List<int>();
        Each(running, p => { if (p.CloseMainWindow()) asked.Add(p.Id); });
        for (int i = 0; i < 16 && Processes(root).Intersect(asked).Any(); i++) Thread.Sleep(500);
        for (int i = 0; i < 40; i++) {
            running = Processes(root);
            if (running.Count == 0) return;
            Each(running, p => p.Kill());
            Thread.Sleep(500);
        }
        throw new IOException("碧琪还在运行，请退出后重试。");
    }

    // 刚解压完，杀毒软件常会占着文件几秒到几十秒，改名要等它放手。
    static void Move(string from, string to, string root, int seconds) {
        for (DateTime end = DateTime.UtcNow.AddSeconds(seconds);;) {
            if (root != null) Stop(root);
            try { Directory.Move(from, to); return; }
            catch (Exception ex) {
                if (!(ex is IOException || ex is UnauthorizedAccessException)) throw;
                if (DateTime.UtcNow > end) throw new IOException("程序文件正被占用，请重启电脑后再试。", ex);
                Thread.Sleep(500);
            }
        }
    }

    static void Write(string path, byte[] data) {
        if (File.Exists(path)) File.SetAttributes(path, FileAttributes.Normal);
        if (data != null) File.WriteAllBytes(path, data);
        else File.Delete(path);
    }

    static byte[] Load(string path) { return File.Exists(path) ? File.ReadAllBytes(path) : null; }

    internal static bool Swap(string root, string stage, bool desktop) {
        string app = Path.Combine(root, "App"), fresh = Path.Combine(stage, "App"),
            old = app + ".previous-" + Guid.NewGuid().ToString("N");
        Integration.CheckParents(app);
        var before = Records.ToDictionary(n => n, n => Load(Path.Combine(root, n)));
        bool saved = false, placed = false, linked;
        try {
            // 上次断在半路时 App 可能已经不在了，直接放新的。
            if (Directory.Exists(app)) { Move(app, old, root, 60); saved = true; }
            Move(fresh, app, null, 60);
            placed = true;
            foreach (string name in Records) Write(Path.Combine(root, name), Load(Path.Combine(stage, name)));
#if TEST_INSTALLER
            BeforeRegister();
#endif
            linked = Integration.Register(root, desktop);
        } catch (Exception) {
            if (placed) Move(app, fresh, root, 60);
            if (saved) Move(old, app, root, 60);
            foreach (string name in Records) Write(Path.Combine(root, name), before[name]);
            throw;
        }
        foreach (string dir in Directory.GetDirectories(root).Where(d => Leftover.IsMatch(Path.GetFileName(d)))) Discard(dir);
#if !TEST_INSTALLER
        // 旧包留下的「不能继续使用」说的是换掉的那份。
        if (Regex.IsMatch(Read(@"guard\pending-alert.json"), "\"blocked\"\\s*:\\s*true"))
            try { File.Delete(Path.Combine(State(), @"guard\pending-alert.json")); } catch (Exception) {}
#endif
        return linked;
    }

    // 删不干净不算安装失败，下次重装会再删。
    static void Discard(string dir) {
        if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0) return;
        try { Directory.Delete(dir, true); return; } catch (Exception) {}
        try {
            var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                "/d /c rd /s /q \"\\\\?\\" + dir + "\"") { UseShellExecute = false, CreateNoWindow = true };
            using (var process = Process.Start(info)) process.WaitForExit(120000);
        } catch (Exception) {}
    }
}

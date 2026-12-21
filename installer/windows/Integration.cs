using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Microsoft.Win32;

internal static class Integration {
    internal const string Product = "超级碧琪";
    internal const string Exe = "超級碧琪.exe";
    const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\SuperPinkie.Windows";
    internal static string Program(string folder) { return Path.Combine(folder, "App", Exe); }

    internal static string Installed() {
#if TEST_INSTALLER
        return null;
#else
        using (RegistryKey k = Registry.CurrentUser.OpenSubKey(Key))
            return k == null ? null : k.GetValue("InstallLocation") as string;
#endif
    }

    static void Link(string folder, string target, bool remove) {
        if (String.IsNullOrWhiteSpace(folder)) return;
        string path = Path.Combine(folder, Product + ".lnk");
        if (remove != File.Exists(path)) return;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(path);
        if (remove) {
            if (String.Equals((string)link.TargetPath, target, StringComparison.OrdinalIgnoreCase))
                File.Delete(path);
        } else {
            link.TargetPath = target;
            link.WorkingDirectory = Path.GetDirectoryName(target);
            link.IconLocation = target + ",0";
            link.Save();
        }
    }

    internal static bool Register(string folder, bool desktop) {
        string exe = Program(folder);
#if TEST_INSTALLER
        Link(Path.GetDirectoryName(folder), exe, false);
        return true;
#else
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Key)) {
            k.SetValue("InstallLocation", folder);
            k.SetValue("DisplayName", Product);
            k.SetValue("DisplayIcon", exe);
            k.SetValue("Publisher", "Super Pinkie");
            k.SetValue("NoModify", 1);
            k.SetValue("NoRepair", 1);
            k.SetValue("UninstallString", "\"" + Path.Combine(folder, "Uninstall.exe") + "\"");
        }
        bool ok = true;
        try { Link(Environment.GetFolderPath(Environment.SpecialFolder.Programs), exe, false); }
        catch { ok = false; }
        if (desktop) {
            try { Link(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), exe, false); }
            catch { ok = false; }
        }
        return ok;
#endif
    }

    internal static void Unregister(string folder) {
        string exe = Program(folder);
#if TEST_INSTALLER
        Link(Path.GetDirectoryName(folder), exe, true);
#else
        if (!String.Equals(Installed(), folder, StringComparison.OrdinalIgnoreCase)) return;
        foreach (var kind in new [] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.Programs }) {
            try { Link(Environment.GetFolderPath(kind), exe, true); } catch {}
        }
        Registry.CurrentUser.DeleteSubKey(Key, false);
#endif
    }

    internal static void CheckParents(string path) {
        for (var dir = new DirectoryInfo(path); dir != null; dir = dir.Parent)
            if (dir.Exists && (dir.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("请选择本机文件夹，不要使用链接或重定向目录。");
    }

    internal static string CheckedFile(string root, string rel) {
        string prefix = Path.GetFullPath(root).TrimEnd('\\') + "\\";
        string file = Path.GetFullPath(Path.Combine(root, rel));
        if (rel.Split('\\').Any(n => n.Length == 0 || n.EndsWith(" ") || n.EndsWith("."))
                || rel.Contains(":") || !file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                || file != Path.Combine(root, rel)
                || !(rel == @"App\" + Exe || rel.StartsWith(@"App\_internal\", StringComparison.Ordinal)
                     || rel == "Uninstall.exe" || rel == "install-files.txt"))
                throw new InvalidDataException("安装记录的路径无效，已停止清理。");
        return file;
    }

    // Remove only files recorded at installation. Do not recurse into untracked folders.
    internal static void RemoveFiles(string root, IEnumerable<string> paths) {
        CheckParents(root);
        var dirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string prefix = Path.GetFullPath(root).TrimEnd('\\') + "\\";
        var files = new List<string>();
        foreach (string rel in paths) {
            string file = CheckedFile(root, rel);
            files.Add(file);
            for (string dir = Path.GetDirectoryName(file); dir.Length >= prefix.Length; dir = Path.GetDirectoryName(dir)) {
                if (!dirs.Add(dir)) break;
                CheckParents(dir);
            }
        }
        foreach (string file in files)
            if (File.Exists(file)) File.Delete(file);
        foreach (string dir in dirs.OrderByDescending(d => d.Length))
            if (Directory.Exists(dir) && !Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
        if (Directory.Exists(root) && !Directory.EnumerateFileSystemEntries(root).Any()) Directory.Delete(root);
    }
}

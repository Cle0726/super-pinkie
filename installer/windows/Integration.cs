using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using Microsoft.Win32;

[ComImport, Guid("00021401-0000-0000-C000-000000000046")]
internal class ShellLink {}

[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
internal interface IShellLinkW {
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
    void GetIDList(out IntPtr ppidl);
    void SetIDList(IntPtr pidl);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
    void GetHotkey(out ushort pwHotkey);
    void SetHotkey(ushort wHotkey);
    void GetShowCmd(out int piShowCmd);
    void SetShowCmd(int iShowCmd);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
    void Resolve(IntPtr hwnd, uint fFlags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
}

internal static class Integration {
    internal const string Product = "Super Pinkie";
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

    // Use native Unicode IShellLinkW instead of WScript.Shell, which converts
    // shortcut paths via the ANSI codepage and throws on Chinese names under CP1252.
    static void Link(string folder, string target, bool remove) {
        if (String.IsNullOrWhiteSpace(folder)) return;
        string path = Path.Combine(folder, Product + ".lnk");
        string current = Target(path);
        if (remove ? !Same(current, target) : current != null && (Same(current, target) || !Replaceable(current))) return;
        if (remove) { File.Delete(path); return; }
        IShellLinkW link = (IShellLinkW)new ShellLink();
        try {
            link.SetPath(target);
            link.SetWorkingDirectory(Path.GetDirectoryName(target));
            link.SetIconLocation(target, 0);
            ((IPersistFile)link).Save(path, true);
        } finally { Marshal.FinalReleaseComObject(link); }
    }

    static bool Same(string a, string b) { return String.Equals(a, b, StringComparison.OrdinalIgnoreCase); }

    // 旧便携版、或者已经打不开的同名快捷方式改指到这次安装；用户自己的别的快捷方式不动。
    static bool Replaceable(string target) {
        return Same(Path.GetFileName(target), Exe) || !File.Exists(target);
    }

    static string Target(string path) {
        if (!File.Exists(path)) return null;
        IShellLinkW link = (IShellLinkW)new ShellLink();
        try {
            ((IPersistFile)link).Load(path, 0);
            var sb = new StringBuilder(1024);
            link.GetPath(sb, sb.Capacity, IntPtr.Zero, 4 /* SLGP_RAWPATH */);
            if (sb.Length == 0) link.GetPath(sb, sb.Capacity, IntPtr.Zero, 0);
            return sb.ToString();
        } finally { Marshal.FinalReleaseComObject(link); }
    }

    internal static bool OnDesktop(string folder) {
        try {
            return Same(Target(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                Product + ".lnk")), Program(folder));
        } catch { return false; }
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

using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;

// 只编进 --test-build：在随机临时目录里真的覆盖重装一遍。
internal static class ReinstallTest {
    static void Install(string root) {
        Payload.Install(root, true, CancellationToken.None, delegate {});
    }

    static bool Clean(string sandbox, string root) {
        return !Directory.EnumerateDirectories(sandbox, ".p*").Any()
            && Directory.GetDirectories(root).Select(Path.GetFileName).SequenceEqual(new [] { "App" });
    }

    internal static void Run(string sandbox, string root, string[] files) {
        string info = Path.Combine(root, @"App\_internal\build-info.json"), official = File.ReadAllText(info),
            extra = Path.Combine(root, @"App\_internal\from-an-update.txt"), record = Path.Combine(root, "install-files.txt"),
            keep = Path.Combine(root, "keep.txt");
        // 应用内更新过：多出清单外的文件，清单也是旧的；人设文件被改。
        Action spoil = () => {
            File.WriteAllText(info, "changed");
            File.WriteAllText(extra, "extra");
            File.SetAttributes(extra, FileAttributes.ReadOnly);
            File.WriteAllLines(record, files.Take(1));
        };
        spoil();

        Existing.BeforeRegister = () => { throw new IOException("injected"); };
        try { Install(root); throw new Exception("not injected"); }
        catch (IOException e) { Wizard.Assert(e.Message == "injected", e.ToString()); }
        Wizard.Assert(File.ReadAllText(info) == "changed" && File.Exists(extra) && File.ReadAllLines(record).Length == 1
            && Clean(sandbox, root), "failed reinstall puts the old copy back");
        Existing.BeforeRegister = delegate {};
        Console.WriteLine("PASS failed reinstall restores the previous copy");

        string held = Path.Combine(root, @"App\_internal\held.exe");
        File.Copy(Path.Combine(Environment.SystemDirectory, "cmd.exe"), held);
        using (var process = Process.Start(new ProcessStartInfo(held, "/d /k") {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true,
            WorkingDirectory = Path.GetDirectoryName(held) })) {
            Wizard.Assert(!process.WaitForExit(1000) && Existing.Running(root), "running copy is seen");
            Install(root);
            Wizard.Assert(process.WaitForExit(5000), "running copy is closed");
        }
        Wizard.Assert(File.ReadAllText(info) == official && !File.Exists(extra) && !File.Exists(held)
            && File.ReadAllLines(record).SequenceEqual(files) && File.ReadAllText(keep) == "keep" && Clean(sandbox, root), "reinstalled");
        Console.WriteLine("PASS reinstall over a running, changed copy");

        // 上次断在两次改名之间。
        Directory.Move(Path.Combine(root, "App"), Path.Combine(root, "App.previous-" + new string('0', 32)));
        Install(root);
        Wizard.Assert(File.ReadAllText(info) == official && Clean(sandbox, root), "interrupted reinstall recovers");

        File.WriteAllText(info, "{\"version\": \"9999.0.0\"}");
        Wizard.Assert(Existing.Newer(root), "newer copy asks first");
        File.WriteAllText(info, official);
        Wizard.Assert(!Existing.Newer(root), "same version does not ask");
        Console.WriteLine("PASS interrupted reinstall and newer version");
    }
}

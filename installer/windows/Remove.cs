using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using System.Linq;

class Remove {
    [STAThread]
    static int Main(string[] args) {
        try {
            string root = Integration.Installed();
            if (String.IsNullOrEmpty(root) || !Path.IsPathRooted(root) ||
                !String.Equals(Path.GetFileName(root), "SuperPinkie", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("没有找到匹配的安装目录。");
            string original = Path.Combine(root, "Uninstall.exe");
            if (args.Length == 0) {
                if (!String.Equals(Application.ExecutablePath, original, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("请在系统的「已安装的应用」中卸载。");
                string copy = Path.Combine(Path.GetTempPath(), "Pinkie-" + Guid.NewGuid().ToString("N") + ".exe");
                File.Copy(original, copy);
                Process.Start(new ProcessStartInfo(copy, "--remove") { UseShellExecute = false });
                return 0;
            }
            if (args.Length != 1 || args[0] != "--remove") return 1;
            if (MessageBox.Show("卸载 " + root + "  中的 Super Pinkie？\n聊天记录和个人设置将保留。\n请先退出碧琪。",
                Integration.Product, MessageBoxButtons.OKCancel, MessageBoxIcon.Question,
                MessageBoxDefaultButton.Button2) != DialogResult.OK) return 0;
            Integration.CheckParents(root);
            var list = File.ReadAllLines(Path.Combine(root, "install-files.txt"));
            if (!list.Contains(@"App\" + Integration.Exe)) throw new InvalidDataException("安装记录不完整。");
            if (File.Exists(Integration.Program(root)))
                using (File.Open(Integration.Program(root), FileMode.Open, FileAccess.Read, FileShare.None)) {}
            Integration.RemoveFiles(root, list.OrderBy(f => f == @"App\" + Integration.Exe).Concat(new [] { "Uninstall.exe", "install-files.txt" }));
            Integration.Unregister(root);
            MessageBox.Show("已卸载。个人数据和安装清单之外的文件已保留。", Integration.Product);
            return 0;
        } catch (Exception ex) {
            MessageBox.Show("卸载未完成，请退出碧琪后重试。\n" + ex.Message, Integration.Product);
            return 1;
        }
    }
}

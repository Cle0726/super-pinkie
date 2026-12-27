"""Opt-in Windows Excel round trip, disposable files only. Run from the repo root."""
import ctypes
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest

NODE = """
import {createCuaComputerTool} from './services/mode-architecture/computer-tool.mjs';
import fs from 'node:fs';
const {root,params}=JSON.parse(fs.readFileSync(0,'utf8'));
const result=await createCuaComputerTool({workspaceDir:root},undefined,{},null).execute('office',params);
console.log(JSON.stringify(result.details));
"""


@unittest.skipUnless(os.name == "nt" and os.getenv("DUET_EXCEL_TEST") == "1", "needs isolated Excel")
class ExcelTest(unittest.TestCase):
    def invoke(self, action, output, **arguments):
        params = dict(action=action, outputFile=output, arguments=arguments)
        data = json.dumps(dict(root=str(self.root), params=params)).encode()
        result = json.loads(subprocess.run(["node", "--input-type=module", "-e", NODE], input=data,
                                           stdout=subprocess.PIPE, check=True, timeout=25).stdout)
        self.assertTrue(result.get("ok"), result)
        self.assertEqual(result["sent"], 0)
        return result

    def test_roundtrip(self):
        import win32com.client
        import win32gui
        import win32process
        user32 = ctypes.windll.user32
        self.assertTrue(Path(os.environ["PINKIE_OPENCLAW_ENTRY"]).is_file())
        with tempfile.TemporaryDirectory(prefix="duet-excel-") as temp:
            self.root = Path(temp)
            (self.root / "wx.txt").write_text("甲：00123\n乙：=1+2\n丙：<报名>&_x0041_ 确认", encoding="utf-8")
            (self.root / "qq.txt").write_text('丁 2026-12-25 09:31:04\n会议, "东厅"\n二楼\n'
                                              '[2026/12/25 10:33] 戊: 线上参会', encoding="utf-8")
            for key, channel, layout, n in [("wx", "wechat", "lines", 3), ("qq", "qq", "timestamp", 2)]:
                p = dict(input_file=key+".txt", channel=channel, layout=layout)
                for created in (True, False):
                    reply = self.invoke("chat_sheet", key+".xlsx", **p)
                    self.assertEqual((reply["count"], reply["created"]), (n, created))
            running = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                                      "if (Get-Process EXCEL -ea 0) {exit 2};exit 0"],
                                     creationflags=subprocess.CREATE_NO_WINDOW, timeout=10)
            if running.returncode:
                self.skipTest("Excel in use or preflight unavailable")
            stop = threading.Event()
            owners = set()

            def watch():
                while not stop.wait(.02):
                    hwnd = win32gui.GetForegroundWindow()
                    if hwnd:
                        try:
                            owners.add(win32process.GetWindowThreadProcessId(hwnd)[1])
                        except Exception:
                            pass
            observer = threading.Thread(target=watch, daemon=True)
            seq = user32.GetClipboardSequenceNumber()
            observer.start()
            try:
                app = win32com.client.DispatchEx("Excel.Application")
                self.assertFalse(app.Visible)
                self.assertEqual(app.Workbooks.Count, 0)
                pid = win32process.GetWindowThreadProcessId(app.Hwnd)[1]
                try:
                    app.DisplayAlerts = False
                    app.EnableEvents = False
                    app.AutomationSecurity = 3
                    app.AskToUpdateLinks = False
                    print("Excel", app.Version, app.Build)
                    for key, expected in [
                        ("wx", (("微信", None, "甲", "00123"), ("微信", None, "乙", "=1+2"),
                                ("微信", None, "丙", "<报名>&_x0041_ 确认"))),
                        ("qq", (("QQ", "2026-12-25 09:31:04", "丁", '会议, "东厅"\n二楼'),
                                ("QQ", "2026/12/25 10:33", "戊", "线上参会"))),
                    ]:
                        self.assertFalse(app.Visible)
                        book = app.Workbooks.Open(str(self.root / (key+".xlsx")), UpdateLinks=0,
                                                  ReadOnly=True, AddToMru=False)
                        try:
                            sheet = book.Worksheets(1)
                            self.assertEqual(sheet.Name, "整理结果")
                            self.assertFalse(sheet.UsedRange.HasFormula)
                            values = sheet.UsedRange.Value2
                            self.assertEqual(values[0], ("来源", "时间原文", "发言人", "消息"))
                            self.assertEqual(tuple((r[0], r[1] or None, r[2], r[3]) for r in values[1:]), expected)
                            book.SaveAs(str(self.root / ("excel-"+key+".xlsx")), FileFormat=51, AddToMru=False)
                            book.SaveAs(str(self.root / (key+".csv")), FileFormat=62, AddToMru=False, Local=False)
                            del sheet
                        finally:
                            book.Close(False)
                            del book
                        reply = self.invoke("sheet_drafts", key+"-draft.txt", input_file=key+".csv",
                                            channel="qq" if key=="wx" else "wechat",
                                            recipient="发言人", template="{{发言人}}，请确认：{{消息}}")
                        self.assertEqual(reply["count"], len(expected))
                        drafts = (self.root / (key+"-draft.txt")).read_text(encoding="utf-8-sig")
                        for _, _, name, message in expected:
                            self.assertIn(name+"，请确认："+message, drafts)
                        for source in [key+".xlsx", "excel-"+key+".xlsx"]:
                            # Source and the native Excel resave (shared strings)
                            # must agree with Excel's own Unicode CSV export.
                            original = (self.root / source).read_bytes()
                            direct = self.invoke("sheet_drafts", source+".txt", input_file=source,
                                                 channel="qq" if key=="wx" else "wechat",
                                                 recipient="发言人", template="{{发言人}}，请确认：{{消息}}")
                            self.assertEqual(direct["count"], reply["count"])
                            self.assertEqual((self.root / (source+".txt")).read_text(encoding="utf-8-sig"), drafts)
                            self.assertEqual((self.root / source).read_bytes(), original)
                        print(key, "-> XLSX -> Excel -> UTF-8 CSV, inline + native XLSX drafts match", reply["count"])
                    self.assertFalse(app.Visible)
                finally:
                    if not app.Visible and not app.Workbooks.Count:
                        app.Quit()
                    del app
            finally:
                stop.set()
                observer.join()
            self.assertNotIn(pid, owners)
            print("Excel foreground samples: 0; clipboard sequence unchanged:", user32.GetClipboardSequenceNumber()==seq)


if __name__ == "__main__":
    unittest.main()

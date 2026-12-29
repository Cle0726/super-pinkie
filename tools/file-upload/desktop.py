import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

import win32gui
import win32process

HERE = Path(__file__).resolve().parent
HANDLER = HERE.parents[1] / "services/mode-architecture/file-dialog.ps1"


def windows():
    result = []
    win32gui.EnumWindows(lambda hwnd, _: result.append(hwnd) if win32gui.IsWindowVisible(hwnd) else None, None)
    return result


def until(fn,timeout=12):
    end = time.monotonic()+timeout
    while time.monotonic()<end:
        value = fn()
        if value:
            return value
        time.sleep(.12)
    raise AssertionError("expected window or local result missing")


def call(hwnd, filename, op, recipient="", dialog=0, wrong=False):
    payload = dict(pid=win32process.GetWindowThreadProcessId(hwnd)[1]+int(wrong),
                   window_id=hwnd,window_title=win32gui.GetWindowText(hwnd),dialog_id=dialog,
                   recipient=recipient,operation=op,clipboard=False,files=[str(filename)],
                   hashes=[hashlib.sha256(filename.read_bytes()).hexdigest()])
    child = subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-STA","-ExecutionPolicy","Bypass",
                            "-File",str(HANDLER)],input=json.dumps(payload).encode(),capture_output=True,
                           timeout=42,creationflags=subprocess.CREATE_NO_WINDOW)
    assert child.returncode==0, "PowerShell desktop helper failed"
    return json.loads(child.stdout.decode("utf-8-sig"))


def edge(site, root, received):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge",headless=False,args=["--no-first-run","--disable-sync"])
        try:
            page = browser.new_page()
            page.goto(site+"/")
            page.evaluate("document.title='Pinkie File Window Fixture'")
            hwnd = until(lambda: next((h for h in windows() if "Pinkie File Window Fixture" in win32gui.GetWindowText(h)),None))
            page.locator("#plain").click(timeout=6000)
            dialog = until(lambda: next((h for h in windows() if win32gui.GetClassName(h)=="#32770"
                           and win32gui.GetWindow(h,4)==hwnd),None))
            before = len(received)
            denied=call(hwnd,root,"open",dialog=dialog,wrong=True)
            assert not denied["ok"] and win32gui.IsWindowVisible(dialog) and len(received)==before
            print("PASS Edge wrong PID rejected")
            result=call(hwnd,root,"open",dialog=dialog)
            assert result["ok"], result
            until(lambda:len(received)>before)
            assert received[before:]==[[root.name,root.stat().st_size,hashlib.sha256(root.read_bytes()).hexdigest()]]
            print("PASS Edge real dialog and server SHA-256")
        finally:
            browser.close()


def chat(app,mode,root,file):
    counter=root/"attempts.txt"
    counter.unlink(missing_ok=True)
    title=f"Fixture {app} {mode}"
    proc=subprocess.Popen(["powershell.exe","-NoProfile","-STA","-ExecutionPolicy","Bypass",
                           "-File",str(HERE/"chat.ps1"),app,mode,str(root)],creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        hwnd=until(lambda:win32gui.FindWindow(None,title))
        time.sleep(.6)
        target="王同学" if mode=="wrong" else "赵小明"
        result=call(hwnd,file,"send",target)
        assert result["ok"]==(mode=="success"), (app,mode,result)
        if mode in ("success","failure"):
            assert counter.read_text()=="1", "must only click once"
            again=call(hwnd,file,"send",target)
            assert not again["ok"] and counter.read_text()=="1", "must not resend"
        else:
            assert not counter.exists()
        print("PASS",app,mode)
    finally:
        proc.terminate()
        proc.wait(timeout=8)


def desktop(site,root,received):
    assert os.environ.get("GITHUB_ACTIONS")=="true"
    file=root/"中文 附件.txt"
    file.write_text("sample bytes",encoding="utf8")
    failures=[]
    def check(label,fn):
        try:
            fn()
        except Exception as error:
            print("FAIL",label,type(error).__name__,str(error).replace(str(root),"<tmp>")[:180])
            failures.append(label)
    check("Edge",lambda:edge(site,file,received))
    for app in ["WeChat","QQ"]:
        for mode in ["success","wrong","failure","duplicate","switch","login","large"]:
            check(app+" "+mode,lambda:chat(app,mode,root,file))
    assert not failures, failures

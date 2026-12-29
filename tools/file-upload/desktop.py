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
                   recipient=recipient,operation=op,entry="资料.pdf",clipboard=False,files=[str(filename)],
                   hashes=[hashlib.sha256(filename.read_bytes() if filename.exists() else b"").hexdigest()])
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
        if mode=="receive":
            dest=root/(app+" 资料.pdf")
            result=call(hwnd,dest,"receive","赵小明")
            assert result["ok"] and dest.read_text()=="received",result
            print("PASS",app,"receive")
            return
        if mode=="save":
            dialog=until(lambda:next((h for h in windows() if win32gui.GetClassName(h)=="#32770" and win32gui.GetWindow(h,4)==hwnd),None))
            dest=root/"保存 副本.txt"
            result=call(hwnd,dest,"save",dialog=dialog)
            assert result["ok"] and dest.read_text()=="saved",result
            print("PASS Save As")
            return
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
    check("save",lambda:chat("Office","save",root,file))
    check("copies",lambda:copies(root,file))
    for app in ["WeChat","QQ","DingTalk"]:
        check(app+" receive",lambda:chat(app,"receive",root,file))
    for app in ["WeChat","QQ"]:
        for mode in ["success","wrong","failure","duplicate","switch","login","large"]:
            check(app+" "+mode,lambda:chat(app,mode,root,file))
    assert not failures, failures


def copies(root,file):
    from PIL import Image
    import zipfile
    source=root/"证件.png"
    Image.new("RGB",(640,480),(36,120,176)).save(source)
    before=source.read_bytes()
    for fmt,files in [("jpg",[source]),("zip",[source,file])]:
        dest=root/("copy."+fmt)
        payload=dict(files=[str(f) for f in files],format=fmt,output=str(dest),width=295,height=413,
                     maxBytes=199999,hashes=[hashlib.sha256(f.read_bytes()).hexdigest() for f in files])
        child=subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-STA","-ExecutionPolicy",
                              "Bypass","-File",str(HANDLER.with_name("file-copy.ps1"))],
                             input=json.dumps(payload).encode(),capture_output=True,timeout=25,
                             creationflags=subprocess.CREATE_NO_WINDOW)
        assert child.returncode==0 and json.loads(child.stdout.decode("utf-8-sig"))["ok"], fmt
        assert dest.stat().st_size<200000 and before==source.read_bytes()
        if fmt=="jpg":
            with Image.open(dest) as converted:
                assert converted.size==(295,413) and converted.format=="JPEG"
        else:
            with zipfile.ZipFile(dest) as archive:
                assert all(archive.read(f.name)==f.read_bytes() for f in files)
        print("PASS verified copy",fmt)

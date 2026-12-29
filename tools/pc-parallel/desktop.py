"""Measure desktop isolation. No input injection, desktop switching or privilege changes."""
from user import proof, windows, gui, proc, time, json, os, u, c, edit, text, subprocess
from pathlib import Path
import sys
import uuid
import win32job
import win32event
import win32api
import win32ui
from PIL import Image, ImageChops

handle = c.c_void_p
for fn in (u.CreateDesktopW, u.OpenInputDesktop, u.GetThreadDesktop):
    fn.restype = handle


def desktop_name(h):
    name = c.create_unicode_buffer(256)
    n = c.c_ulong()
    assert u.GetUserObjectInformationW(handle(h), 2, name, c.sizeof(name), c.byref(n))
    return name.value


def active():
    h = u.OpenInputDesktop(0, False, 1)
    assert h
    try:
        return desktop_name(h)
    finally:
        u.CloseDesktop(handle(h))


def capture(h, file):
    w, height = gui.GetClientRect(h)[2:]
    assert 0 < w*height < 16000000
    dc = gui.GetDC(h)
    src = win32ui.CreateDCFromHandle(dc)
    dst = src.CreateCompatibleDC()
    bmp = win32ui.CreateBitmap()
    bmp.CreateCompatibleBitmap(src, w, height)
    old = dst.SelectObject(bmp)
    try:
        ok = u.PrintWindow(h,dst.GetSafeHdc(),3)
        img = Image.frombuffer("RGB",(w,height),bmp.GetBitmapBits(True),"raw","BGRX",0,1)
        img.save(proof/file)
        return dict(returned=bool(ok),size=img.size,extrema=img.getextrema())
    finally:
        dst.SelectObject(old)
        gui.DeleteObject(bmp.GetHandle())
        dst.DeleteDC()
        src.Detach() if hasattr(src,"Detach") else None
        gui.ReleaseDC(h,dc)


def inspect(name):
    own = desktop_name(u.GetThreadDesktop(win32api.GetCurrentThreadId()))
    assert own==name and own!=active()
    from pywinauto import Desktop
    data = dict(thread=own, input=active(), systemInput="refused: inactive desktop", windows=[])
    for h in windows():
        cls = gui.GetClassName(h)
        if cls not in ("Notepad","MSPaintApp","Chrome_WidgetWin_1","CabinetWClass"):
            continue
        row = dict(hwnd=h,cls=cls,pid=proc.GetWindowThreadProcessId(h)[1])
        data["windows"].append(row)
        try:
            row["uia"] = Desktop(backend="uia").window(handle=h).wrapper_object().friendly_class_name()
        except Exception as e:
            row["uiaError"] = type(e).__name__
        try:
            row["before"] = capture(h,f"{h}-before.png")
            if cls=="Notepad":
                for ch in "Hidden input":
                    gui.SendMessage(edit(h),0x102,ord(ch),1)
                row["text"] = text(h)
                gui.SendMessage(edit(h),0xb1,1,5)
                row["selection"] = gui.SendMessage(edit(h),0xb0,0,0)
                time.sleep(.3)
                row["after"] = capture(h,f"{h}-after.png")
                row["difference"] = ImageChops.difference(Image.open(proof/f"{h}-before.png"),
                                                          Image.open(proof/f"{h}-after.png")).getbbox()
                editor = edit(h)
                point = gui.SendMessage(editor,0xd6,3,0)
                assert own!=active() and point!=-1
                gui.SendMessage(editor,0x200,0,point)
                gui.SendMessage(editor,0x201,1,point)
                gui.SendMessage(editor,0x202,0,point)
                caret = gui.SendMessage(editor,0xb0,0,0)
                row["click"] = dict(position=point,expected=3,selection=[caret&65535,(caret>>16)&65535],
                                    confirmed=caret==3*65537 and text(h)==row["text"])
                row["afterClick"] = capture(h,f"{h}-click.png")
        except Exception as e:
            row["error"] = str(e)
    (proof/"hidden.json").write_text(json.dumps(data),encoding="utf-8")


def probe():
    import tempfile
    name = "PinkieProbe"+uuid.uuid4().hex
    desk = u.CreateDesktopW(name,None,None,0,0x1ff,None)
    assert desk and desktop_name(desk)==name and active()!=name
    job = win32job.CreateJobObject(None,name+"Job")
    limits = win32job.QueryInformationJobObject(job,win32job.JobObjectExtendedLimitInformation)
    limits["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    win32job.SetInformationJobObject(job,win32job.JobObjectExtendedLimitInformation,limits)
    processes = []
    def start(args):
        si = proc.STARTUPINFO()
        si.lpDesktop = "winsta0\\"+name
        ph,th,pid,tid = proc.CreateProcess(None,subprocess.list2cmdline(args),None,None,False,
                                           0x08000004,None,None,si)
        try:
            win32job.AssignProcessToJobObject(job,ph)
            processes.append((pid,ph))
            proc.ResumeThread(th)
        except BaseException:
            proc.TerminateProcess(ph,1)
            raise
        finally:
            th.Close()
        return ph
    pad = subprocess.Popen(["notepad.exe"])
    time.sleep(.8)
    before = set(windows())
    focus = gui.GetForegroundWindow()
    changes = []
    result = dict(created=True,visible=[],launch={},focus=focus,changes=changes)
    def observe(seconds):
        end = time.monotonic()+seconds
        while time.monotonic()<end:
            fg = gui.GetForegroundWindow()
            if fg!=focus and (not changes or fg!=changes[-1]):
                changes.append(fg)
            time.sleep(.01)
    try:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            edge = str(Path(os.environ["ProgramFiles(x86)"])/"Microsoft/Edge/Application/msedge.exe")
            for app,args in [("notepad",["notepad.exe"]),("paint",["mspaint.exe"]),
                             ("edge",[edge,"--user-data-dir="+tmp,"--no-first-run","about:blank"]),
                             ("explorer",["explorer.exe",tmp])]:
                try:
                    start(args)
                    result["launch"][app] = processes[-1][0]
                except Exception as e:
                    result["launch"][app] = str(e)
                observe(1.3)
                for handle_id in set(windows())-before:
                    if gui.IsWindow(handle_id):
                        result["visible"].append([app,handle_id,gui.GetClassName(handle_id),proc.GetWindowThreadProcessId(handle_id)[1]])
                before=set(windows())
            worker=start([sys.executable,__file__,name])
            for _ in range(300):
                if win32event.WaitForSingleObject(worker,0)==0:
                    break
                observe(.1)
            result["worker"] = proc.GetExitCodeProcess(worker)
            result["input"] = active()
    finally:
        win32job.TerminateJobObject(job,0)
        result["cleanup"] = {str(pid):win32event.WaitForSingleObject(ph,4000)==0 for pid,ph in processes}
        if (proof/"hidden.json").exists():
            hidden = json.loads((proof/"hidden.json").read_text())["windows"]
            result["remainingWindows"] = [row["hwnd"] for row in hidden if gui.IsWindow(row["hwnd"])]
        job.Close()
        result["closed"] = bool(u.CloseDesktop(handle(desk)))
        (proof/"desktop.json").write_text(json.dumps(result),encoding="utf-8")
        pad.terminate()
    assert result["closed"] and result["worker"]==0 and all(result["cleanup"].values())
    assert any(w["cls"]=="Notepad" for w in json.loads((proof/"hidden.json").read_text())["windows"])


if len(sys.argv)>1:
    try:
        inspect(sys.argv[1])
    except Exception:
        import traceback
        (proof/"worker-error.txt").write_text(traceback.format_exc(),encoding="utf-8")
        raise
else:
    probe()

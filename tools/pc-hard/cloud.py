"""Foreground interaction is confined to disposable hosted runners."""
import os, sys
if (os.getenv("GITHUB_ACTIONS"),os.getenv("GITHUB_REF"),os.getenv("RUNNER_ENVIRONMENT")) != ("true","refs/heads/feat/pc-hard-ops","github-hosted"):
    raise SystemExit("Hosted branch only")

import ctypes, json, time, subprocess, base64, io, threading, tempfile, traceback
from pathlib import Path
import win32gui as gui, win32process, win32api, win32con
from PIL import Image, ImageChops, ImageStat, ImageGrab
from playwright.sync_api import sync_playwright

ctypes.windll.user32.SetProcessDpiAwarenessContext(-4)
proof=Path("proof")
proof.mkdir(exist_ok=True)
ps=Path("services/mode-architecture/path-drag.ps1").resolve()
def windows():
    found=[]
    gui.EnumWindows(lambda h,_:found.append(h) if gui.IsWindowVisible(h) else None,None)
    return found

def invoke(q,interrupt=None):
    p=subprocess.Popen(["powershell","-NoProfile","-NonInteractive","-STA","-File",str(ps)],
                       stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    p.stdin.write(json.dumps(q).encode()+b"\n")
    p.stdin.flush()
    if interrupt:
        def fire():
            until=time.time()+8
            while time.time()<until:
                if win32api.GetAsyncKeyState(1)<0:
                    time.sleep(.12)
                    interrupt()
                    return
                time.sleep(.01)
        threading.Thread(target=fire,daemon=True).start()
    timer=threading.Timer(20,p.kill)
    timer.start()
    try:
        data=p.stdout.readline()
        if not data: raise ValueError(p.stderr.read().decode(errors="replace")[:500])
        return json.loads(data)
    finally:
        p.stdin.close()
        p.wait(timeout=5)
        timer.cancel()

def view(h):
    q=dict(window_id=h,pid=win32process.GetWindowThreadProcessId(h)[1],window_title=gui.GetWindowText(h))
    r=invoke(dict(view=True,source=q))
    picture=Image.open(io.BytesIO(base64.b64decode(r.pop("data")))).convert("RGB")
    return {**q,**r},picture

def stable_view(h):
    # Read only. Let initial animations and lazy UIA initialization settle before
    # choosing the first coordinates. Never reissue an attempted drag.
    prev,_=view(h)
    for _ in range(4):
        time.sleep(.8)
        curr,frame=view(h)
        if curr==prev: return curr,frame
        prev=curr
    raise RuntimeError("no stable initial frame")

def drag(s,a,b,target=None,mods=(),interrupt=None,probe=None,highlight=None):
    def point(pt,ms,pause,dest):
        return dict(x=round(pt[0]),y=round(pt[1]),ms=ms,pause=pause,target=dest)
    steps=[point(a,0,120,False)]
    if probe:
        steps.append(point(((a[0]+b[0])/2,(a[1]+b[1])/2),450,120,False))
    steps.append(point(b,1250 if interrupt else 600,200,bool(target)))
    return invoke(dict(source=s,destination=target,borrow=True,keys=list(mods),expect=probe,highlight=highlight,
        deadline=int(time.time()*1000)+12000,path=steps),interrupt)

def run(name,fn,n=10):
    results=[]
    for i in range(n):
        try:
            row=fn(i)
        except Exception as e:
            row={"ok":False,"error":str(e)[:480]}
            if i==0:
                traceback.print_exc()
        if i in (0,n-1): ImageGrab.grab().save(proof/f"{name}-{i}.png")
        results.append(row)
        (proof/f"{name}.json").write_text(json.dumps(results,ensure_ascii=False,indent=1),encoding="utf8")
        print(name,i+1,json.dumps(row,ensure_ascii=True),flush=True)
    return all(r['ok'] for r in results)

def web(group):
    results=[]
    with sync_playwright() as pw:
        args=["--start-maximized","--disable-features=Translate"]
        if group=="canvas":
            # Two background pixels on the diagonal ribbon varied by one gray
            # level. Keep full-frame matching, render with one software raster thread.
            args+=["--disable-gpu","--num-raster-threads=1","--force-color-profile=srgb"]
        browser=pw.chromium.launch(channel="chrome",headless=False,args=args)
        page=browser.new_page(no_viewport=True)
        page.set_default_timeout(4500)
        def locate():
            return next(h for h in windows() if gui.GetClassName(h)=="Chrome_WidgetWin_1" and page.title() in gui.GetWindowText(h))
        def coord(frame):
            # Align the web viewport with physical client pixels, including custom Chrome borders.
            shot=Image.open(io.BytesIO(page.screenshot())).convert("RGB")
            w,h=shot.size
            candidates=[]
            for dx in range(0,max(0,frame.width-w)+1):
                for dy in range(max(0,frame.height-h-16),max(0,frame.height-h)+1):
                    box=(dx,dy,dx+w,dy+h)
                    diff=ImageChops.difference(frame.crop(box).resize((240,140)),shot.resize((240,140)))
                    candidates.append((sum(ImageStat.Stat(diff).mean),dx,dy))
            score,x,y=min(candidates)
            if score>15: raise ValueError(f"viewport mismatch {score} {frame.size} {shot.size}")
            return x,y
        def box(sel):
            return page.locator(sel).first.bounding_box()
        def scenario(name,url,selector):
            def trial(i):
                if i and name=="paint":
                    # Undo the test stroke through the same product, then check the ink is gone.
                    undo_frame,_=view(locate())
                    undo=invoke(dict(source=undo_frame,borrow=True,keys=[],path=[],undo=True,
                        deadline=int(time.time()*1000)+12000))
                    assert undo["sent"] and undo["released"] and undo["changed"], undo
                elif i and name=="signature":
                    page.get_by_text("Clear",exact=True).first.click()
                elif i==0 or not page.url.startswith(url):
                    page.goto(url,wait_until="domcontentloaded",timeout=15000)
                else: page.reload(wait_until="domcontentloaded",timeout=15000)
                page.locator(selector).first.wait_for(state="visible")
                if name=="timeline":
                    page.locator(selector).first.click()
                if name=="paint" and i==0:
                    page.evaluate("localStorage.setItem('jspaint disable seasonal theme','true')")
                    page.reload(wait_until='domcontentloaded',timeout=15000)
                    page.locator(selector).first.wait_for(state='visible')
                    page.wait_for_timeout(1200)
                    page.context.new_cdp_session(page).send("Page.stopLoading")
                    page.mouse.click(14,107)
                if name in ("paint","signature"):
                    page.mouse.move(900,420)
                    if not i:
                        page.wait_for_timeout(2500)
                        page.context.new_cdp_session(page).send("Page.stopLoading")
                        page.wait_for_timeout(1500)
                page.wait_for_timeout(3500 if name in ("paint","signature","divider") else 950)
                h=locate()
                if i==0:
                    # Resolve UIA before choosing pixels. Chrome's first accessibility
                    # query can repaint the window even after the page has loaded.
                    from pywinauto import Desktop
                    Desktop(backend="uia").window(handle=h).wrapper_object().children()
                    page.evaluate("document.fonts.ready.then(() => true)")
                    win32api.SetCursorPos((940,465))
                    page.wait_for_timeout(4000)
                    s,img=stable_view(h)
                else: s,img=view(h)
                dx,dy=coord(img)
                # Viewport calibration takes another screenshot. Capture the actual
                # source after calibration so a compositor change cannot be hidden.
                if name=="signature" and i==0:
                    page.wait_for_timeout(1200)
                    s,img=stable_view(h)
                if i==0: img.save(proof/f"{name}-frame.png")
                def center(sel):
                    b=box(sel)
                    return (b['x']+b['width']/2+dx,b['y']+b['height']/2+dy)
                a=center(selector)
                b=(a[0]+70,a[1])
                probe=None
                if name=="sort": b=center("#sortable li:nth-child(4)")
                if name in ("paint","signature"):
                    r=box(selector)
                    a=(dx+r["x"]+90,dy+r["y"]+80)
                    b=(a[0]+140,a[1]+60)
                    probe=dict(x=round(a[0]+70),y=round(a[1]+30),rgb=0,tolerance=55)
                if name=="timeline":
                    b=(a[0]+110,a[1])
                if name=="slider": b=(a[0]+round(box('#slider')['width']*.35),a[1])
                if name=="resize": b=(a[0]+65,a[1]+45)
                if name in ("paint","signature"):
                    assert min(img.getpixel((round(b[0]),round(b[1]))))>210, "not a fresh canvas"
                # The previous five trials showed ink trailing the cursor by 0–4 px.
                # Aim 2 px farther along the stroke. Still score the original goal.
                aim=(b[0]+2,b[1]+1) if name=="signature" else b
                receipt=drag(s,a,aim,probe=probe,highlight=probe if name=="signature" else None)
                page.wait_for_timeout(250)
                if name=="sort":
                    error=abs(page.locator("#sortable li").all_text_contents().index('Item 1')-3)
                elif name in ("paint","signature"):
                    out=Image.open(io.BytesIO(page.screenshot())).convert('RGB')
                    x,y=round(b[0]-dx),round(b[1]-dy)
                    error=min([((u-x)**2+(v-y)**2)**.5 for u in range(x-7,x+8) for v in range(y-7,y+8)
                               if max(out.getpixel((u,v)))<120] or [999])
                else:
                    actual=center(selector)
                    error=round(max(abs(actual[j]-b[j]) for j in range(2)),2)
                ok=receipt['sent'] and receipt['released'] and error<=(15 if name=="timeline" else 3 if name!="sort" else 0)
                if name=="signature": ok=ok and receipt['confirmed'] and not receipt['reason']
                return dict(ok=ok,error=error,receipt=receipt,start=a,end=b,aim=aim,
                            undo=undo if i and name=="paint" else None)
            results.append(run(name,trial))
        jquery="https://jqueryui.com/resources/demos/"
        if group=="web":
            scenario("timeline","https://visjs.github.io/vis-timeline/examples/timeline/editing/editingItems.html",".vis-item.vis-range")
            scenario("sort",jquery+"sortable/default.html","#sortable li:first-child")
            scenario("slider",jquery+"slider/default.html","#slider .ui-slider-handle")
            scenario("resize",jquery+"resizable/default.html",".ui-resizable-se")
        elif group=="canvas":
            scenario("divider","https://split.js.org/",".gutter-horizontal >> nth=1")

            scenario("signature","https://szimek.github.io/signature_pad/","canvas")
            scenario("paint","https://jspaint.app/",".main-canvas")
        else:
            import win32com.client
            for case in ["mouse","key","switch","close","dialog"]:
                def interrupt(i):
                    nonlocal page
                    if page.is_closed() or case=="dialog": page=browser.new_page(no_viewport=True)
                    page.bring_to_front()
                    page.goto(jquery+"slider/default.html")
                    page.wait_for_timeout(800)
                    h=locate()
                    s,img=view(h)
                    def fire():
                        if case=="mouse": win32api.mouse_event(1,30,0)
                        if case=="key": win32api.keybd_event(0x87,0,0,0);win32api.keybd_event(0x87,0,2,0)
                        if case=="switch": subprocess.Popen(["notepad.exe"])
                        if case=="close": gui.PostMessage(h,16,0,0)
                        if case=="dialog":
                            ctypes.windll.user32.MessageBoxW(h,"Hold","Test",0)
                    r=drag(s,(200,230),(500,230),interrupt=fire)
                    return dict(ok=r['sent'] and r['released'] and r['step']<3 and r['reason'] in
                        ['user_input','window_changed','focus_changed','dialog','window_moved'] and win32api.GetAsyncKeyState(1)>=0,receipt=r)
                results.append(run(case,interrupt,1))
        browser.close()
    return all(results)

def explorer():
    from pywinauto import Desktop
    import win32com.client
    base=Path(tempfile.mkdtemp())
    src=base/'Pinkie-in'
    dst=base/'Pinkie-out'
    src.mkdir(); dst.mkdir()
    for i in range(4): (src/f"sample{i}.txt").write_text("signed test")
    shell=win32com.client.Dispatch("Shell.Application")
    def folder(path,x):
        os.startfile(str(path))
        time.sleep(2)
        for _ in range(60):
            time.sleep(.25)
            for w in shell.Windows():
                try:
                    if Path(w.Document.Folder.Self.Path)==path:
                        h=int(w.HWND)
                        gui.ShowWindow(h,9)
                        gui.MoveWindow(h,x,20,win32api.GetSystemMetrics(0)//2-12,610,True)
                        try: w.Document.CurrentViewMode=4
                        except Exception as ex: print("view",ex)
                        return h,w.Document
                except Exception as ex:
                    if _==1: print("window",ex)
        ImageGrab.grab().save(proof/"explorer-error.png")
        print([(h,gui.GetClassName(h),gui.GetWindowText(h)) for h in windows() if gui.GetWindowText(h)])
        raise RuntimeError("Explorer unavailable")
    other,out=folder(dst,win32api.GetSystemMetrics(0)//2)
    h,doc=folder(src,0)
    def trial(i,copy):
        if copy:
            name=f"sample-copy-{i}.txt"
            for old in src.glob("sample*.txt"): old.unlink()
            (src/name).write_text(f"signed test {i}")
            time.sleep(1.2)
        # User-like activation of the test folder before taking a fresh frame.
        win32api.SetCursorPos((320,450))
        win32api.mouse_event(2,0,0)
        win32api.mouse_event(4,0,0)
        time.sleep(.25)
        win32api.SetCursorPos((40,650))
        if not copy: doc.SelectItem(doc.Folder.Items().Item(0),8)
        time.sleep(1.1)
        items=Desktop(backend="uia").window(handle=h).descendants(control_type="ListItem")
        items=sorted([e.rectangle() for e in items if "sample" in e.window_text()],key=lambda r:r.top)
        if not i:
            time.sleep(3)
            s,_=stable_view(h)
        else: s,_=view(h)
        x,y=s["left"],s["top"]
        if copy:
            assert len(items)==1 and not (dst/name).exists(), "precondition"
            t,_=view(other)
            a=(items[0].mid_point().x-x,items[0].top+22-y)
            r=drag(s,a,(t['width']-105,t['height']-100),t,[17])
            time.sleep(.65)
            ok=(dst/name).exists() and (src/name).exists() and (dst/name).read_text()==(src/name).read_text()==f"signed test {i}"
            if ok:
                if i in (0,9): ImageGrab.grab().save(proof/f"delivered-{i}.png")
                (dst/name).unlink()
                time.sleep(1.2)
            error=int(not ok)
        else:
            a=(items[0].left+115-x,items[-1].bottom+60-y)
            b=(items[0].left+5-x,items[0].mid_point().y-y)
            r=drag(s,a,b)
            error=abs(doc.SelectedItems().Count-4)
        return dict(ok=r['sent'] and r['released'] and error==0,error=error,receipt=r)
    selected=run("selection",lambda i:trial(i,False))
    # Icon view keeps each file visible while Explorer auto-scrolls during a cross-window drag.
    doc.CurrentViewMode=1
    out.CurrentViewMode=1
    time.sleep(1)
    copied=run("file",lambda i:trial(i,True))
    return selected and copied

def native():
    # Hosted runner's real Mouse Properties dialog. Never apply settings.
    from pywinauto import Desktop
    subprocess.Popen(["control.exe","main.cpl"])
    dialog=Desktop(backend="uia").window(title="Mouse Properties")
    dialog.wait("visible",timeout=15)
    h=dialog.handle
    try:
        slider=dialog.child_window(control_type="Slider",found_index=0).wrapper_object()
        ctl=slider.handle
        assert gui.GetClassName(ctl)=="msctls_trackbar32"
        def read(msg): return gui.SendMessage(ctl,0x400+msg,0,0)
        def trial(i,pattern):
            prev=read(0)
            value=read(1) if prev!=read(1) else read(2)
            s,_=stable_view(h) if i==0 else view(h)
            rect=slider.rectangle()
            pt=dict(x=rect.mid_point().x-s["left"],y=rect.mid_point().y-s["top"],ms=200,pause=0,target=False)
            pos=win32api.GetCursorPos()
            active=gui.GetForegroundWindow()
            r=invoke(dict(source=s,borrow=False,keys=[],pattern=pattern,value=value,
                automationId=slider.automation_id(),deadline=int(time.time()*1000)+12000,path=[pt,pt]))
            error=abs(read(0)-value)
            untouched=pos==win32api.GetCursorPos() and active==gui.GetForegroundWindow()
            return dict(ok=untouched and r["confirmed"] and error==0,error=error,receipt=r,untouched=untouched)
        checks=[run(pattern,lambda i:trial(i,pattern)) for pattern in ("range","message")]
        return all(checks)
    finally:
        gui.PostMessage(h,win32con.WM_COMMAND,2,0)

if __name__=="__main__":
    group=sys.argv[1]
    sys.exit(0 if (native() if group=="native" else explorer() if group=="explorer" else web(group)) else 1)

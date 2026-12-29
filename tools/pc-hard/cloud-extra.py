"""Additional hosted tests through computer.execute. No local desktop."""
import ctypes
import hashlib
from pathlib import Path
import tempfile
import threading
from cloud import (run, proof, windows, Image, ImageChops, ImageStat, sync_playwright,
                   win32api, gui, win32process, sys, io, base64, subprocess, json, time)

pipe=subprocess.Popen(["node","tools/pc-hard/desktop-pipe.mjs"],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
def call(action,**args):
    pipe.stdin.write((json.dumps(dict(action=action,arguments=args))+"\n").encode())
    pipe.stdin.flush()
    row=json.loads(pipe.stdout.readline())
    data=row.pop("data",None)
    image=Image.open(io.BytesIO(base64.b64decode(data))).convert("RGB") if data else None
    return row,image

def take(h):
    r,img=call("window_path_view",pid=win32process.GetWindowThreadProcessId(h)[1],
               window_id=h,window_title=gui.GetWindowText(h))
    assert r.get("ok") and img,r
    return r["capture_id"],img

def point(x,y,ms=600,pause=100):
    return dict(x=round(x),y=round(y),ms=ms,pause=pause)

def transform():
    def pad(x,y):
        old=set(windows())
        subprocess.Popen(["notepad.exe"])
        for _ in range(80):
            time.sleep(.15)
            hits=[h for h in windows() if h not in old and gui.GetClassName(h)=="Notepad"]
            if hits:
                gui.ShowWindow(hits[0],9)
                gui.MoveWindow(hits[0],x,y,455,340,True)
                return hits[0]
        raise RuntimeError("Notepad unavailable")
    h=pad(50,100)
    other=pad(535,130)
    time.sleep(1)
    def one(i):
        before=gui.GetWindowRect(h)
        x,y,r,b=before
        cursor=win32api.GetCursorPos()
        assert gui.GetForegroundWindow()==other,"test focus unavailable"
        token,_=take(h)
        move=i%2==0
        offset=23 if (i//2)%2==0 else -23
        control=dict(pattern="move",window=True) if move else dict(pattern="resize",window=True,value=455+offset,second=340+offset)
        requested=(x+offset,y+offset,r+offset,b+offset) if move else (x,y,x+455+offset,y+340+offset)
        result,img=call("window_path",capture_id=token,control=control,
                        path=[point(90,95),point(90+offset,95+offset)])
        after=gui.GetWindowRect(h)
        error=max(abs(a-b) for a,b in zip(after,requested))
        stable=gui.GetForegroundWindow()==other and cursor==win32api.GetCursorPos()
        return dict(ok=bool(result.get("ok") and img and error<=1 and stable),error=error,
                    requested=requested,actual=after,stable=stable,receipt=result)
    return run("transform",one)

def about(h):
    # Use the program's actual About menu item, not a synthetic modal form.
    user=ctypes.windll.user32
    menu=ctypes.c_void_p(gui.GetMenu(h))
    user.GetSubMenu.restype=ctypes.c_void_p
    for i in range(user.GetMenuItemCount(menu)):
        sub=ctypes.c_void_p(user.GetSubMenu(menu,i))
        if not sub: continue
        for j in range(user.GetMenuItemCount(sub)):
            label=ctypes.create_unicode_buffer(160)
            user.GetMenuStringW(sub,j,label,160,0x400)
            if 'about notepad' in label.value.replace('&','').lower():
                return user.GetMenuItemID(sub,j)
    raise RuntimeError('Notepad About unavailable')

def sample_document(h, label):
    """Measure idle changes with the same PrintWindow flags as PathDrag."""
    import win32ui
    _,_,w,height=gui.GetClientRect(h)
    handle=gui.GetDC(h)
    dc=win32ui.CreateDCFromHandle(handle)
    memory=dc.CreateCompatibleDC()
    bmp=win32ui.CreateBitmap()
    bmp.CreateCompatibleBitmap(dc,w,height)
    old=memory.SelectObject(bmp)
    frames={}
    try:
        for i in range(17):
            assert ctypes.windll.user32.PrintWindow(h,memory.GetSafeHdc(),3)
            pixels=bmp.GetBitmapBits(True)
            key=hashlib.sha256(pixels).hexdigest()
            if key not in frames:
                img=Image.frombytes("RGB",(w,height),pixels,"raw","BGRX")
                if not frames: first=img
                name=f"{label}-{len(frames)}.png"
                img.save(proof/name)
                frames[key]=dict(file=name,diff=ImageChops.difference(first,img).getbbox(),samples=[])
            frames[key]["samples"].append(i)
            time.sleep(.11)
    finally:
        memory.SelectObject(old)
        gui.DeleteObject(bmp.GetHandle())
        memory.DeleteDC()
        dc.DeleteDC()
        gui.ReleaseDC(h,handle)
    return list(frames.values())

def interrupt_files():
    cases={"mouse":"user_input","key":"user_input","switch":"focus_changed",
           "close":"window_changed","dialog":"dialog"}
    rows=[]
    with tempfile.TemporaryDirectory() as td:
        for attempt in range(5*len(cases)):
            trial,index=divmod(attempt,len(cases))
            case,expected=list(cases.items())[index]
            file=Path(td)/f"stop-{case}-{trial}.txt"
            original=("Selection only. Leave this file intact. "*2+"\r\n").encode()*64
            file.write_bytes(original)
            before=hashlib.sha256(original).hexdigest()
            old=set(windows())
            subprocess.Popen(["notepad.exe",str(file)])
            h=None
            for _ in range(100):
                time.sleep(.1)
                hits=[w for w in windows() if w not in old and gui.GetClassName(w)=="Notepad"
                      and file.stem in gui.GetWindowText(w)]
                if hits:
                    h=hits[0]
                    break
            if not h: raise RuntimeError("new Notepad missing")
            gui.ShowWindow(h,9)
            gui.MoveWindow(h,60,50,850,590,True)
            time.sleep(.5)
            assert gui.GetForegroundWindow()==h, "foreground precondition"
            # Keep the pointer outside the client during capture.
            win32api.SetCursorPos((960,650))
            edit=gui.FindWindowEx(h,0,"Edit",None)
            assert edit, "plain text editor missing"
            # Keep the first-line caret outside the viewport. No pixel masking,
            # system preference changes or retries of rejected gestures.
            gui.SendMessage(edit,0xb1,0,9)
            x,y=gui.ScreenToClient(h,gui.ClientToScreen(edit,(32,60)))
            command=about(h) if case=="dialog" else None
            time.sleep(.8)
            if attempt==0:
                baseline=sample_document(h,"visible")
                stale,_=take(h)
            gui.SendMessage(edit,0xb6,0,8)  # EM_LINESCROLL
            first_line=gui.SendMessage(edit,0xce,0,0)
            assert first_line>0,"caret line still visible"
            if attempt==0:
                settled=sample_document(h,"scrolled")
                rejected,_=call("window_path",capture_id=stale,borrow=True,
                                path=[point(x,y),point(x+400,y+100)])
                (proof/"frames.json").write_text(json.dumps(dict(visible=baseline,scrolled=settled,
                    rejected=rejected),ensure_ascii=False,indent=1),encoding="utf8")
                assert rejected.get("reason")=="stale_source" and rejected.get("sent") is False
            token,img=take(h)
            if trial==0: img.save(proof/f"{case}-document.png")
            ended=threading.Event()
            event={}
            def inject():
                while not ended.wait(.005):
                    if win32api.GetAsyncKeyState(1)<0:
                        time.sleep(.36)
                        if ended.is_set() or win32api.GetAsyncKeyState(1)>=0:return
                        event["held"]=True
                        selection=gui.SendMessage(edit,0xb0,0,0)  # EM_GETSEL
                        event["selection"]=[selection&65535,selection>>16]
                        event["begin"]=time.monotonic()
                        if case=="mouse":win32api.mouse_event(1,16,2)
                        if case=="key":
                            win32api.keybd_event(0x77,0,0,0)
                            win32api.keybd_event(0x77,0,2,0)
                        if case=="switch":subprocess.Popen(["notepad.exe"])
                        if case=="close":gui.PostMessage(h,0x10,0,0)
                        if case=="dialog":gui.PostMessage(h,0x111,command,0)
                        while win32api.GetAsyncKeyState(1)<0:
                            if ended.wait(.002):return
                        event["releaseMs"]=round(1000*(time.monotonic()-event.pop("begin")))
                        return
            worker=threading.Thread(target=inject,daemon=True)
            worker.start()
            try:
                r,_=call("window_path",capture_id=token,borrow=True,
                    path=[point(x,y),point(x+400,y+100,2400),point(x+500,y+270,800)])
            finally:
                ended.set()
                worker.join(timeout=3)
            time.sleep(.35)
            digest=hashlib.sha256(file.read_bytes()).hexdigest()
            modal=bool(case=="dialog" and gui.IsWindow(h) and not gui.IsWindowEnabled(h))
            idle=win32api.GetAsyncKeyState(1)>=0
            start,end=event.get("selection",(0,0))
            ok=bool(event.get('held') and start>9 and end>start and "releaseMs" in event
                    and r.get('sent') and r.get('released') and r.get('reason')==expected
                    and not r.get('restored') and r.get('step')==2 and idle and digest==before
                    and (case!='dialog' or modal))
            rows.append(dict(case=case,trial=trial+1,firstLine=first_line,ok=ok,receipt=r,event=event,before=before,after=digest,
                             buttonUp=idle,realModal=modal))
            (proof/'files.json').write_text(json.dumps(rows,ensure_ascii=False,indent=1),encoding='utf8')
            print(case,ok,r.get('reason'),event.get("releaseMs"),flush=True)
            if modal:
                for popup in windows():
                    if gui.GetWindow(popup,4)==h:gui.PostMessage(popup,0x10,0,0)
                time.sleep(.3)
            for w in windows():
                if w not in old and gui.GetClassName(w)=="Notepad":gui.PostMessage(w,0x10,0,0)
            time.sleep(.5)
    return len(rows)==5*len(cases) and all(r['ok'] for r in rows)

def web(group):
    with sync_playwright() as pw:
        flags=["--start-maximized","--disable-gpu","--num-raster-threads=1","--disable-features=Translate"]
        if group=="edge": flags+=["--force-device-scale-factor=1.5"]
        browser=pw.chromium.launch(channel="chrome",headless=False,args=flags)
        page=browser.new_page(no_viewport=True)
        page.set_default_timeout(10000)
        jquery="https://jqueryui.com/resources/demos/"
        url={"feedback":jquery+"droppable/visual-feedback.html","edge":jquery+"draggable/scroll.html",
             "right":"https://jspaint.app/"}[group]
        page.goto(url,wait_until="domcontentloaded",timeout=25000)
        page.locator(".main-canvas" if group=="right" else "#draggable").first.wait_for()
        if group=="right":
            page.evaluate("localStorage.setItem('jspaint disable seasonal theme','true')")
            page.reload(wait_until="domcontentloaded",timeout=20000)
            page.locator(".main-canvas").first.wait_for()
            page.wait_for_timeout(1700)
            page.context.new_cdp_session(page).send("Page.stopLoading")
            page.mouse.click(14,107)
        page.wait_for_timeout(1800)
        h=next(h for h in windows() if gui.GetClassName(h)=="Chrome_WidgetWin_1" and page.title() in gui.GetWindowText(h))
        # Observe only. No events are synthesized by the listener.
        listener="""() => {
          window.samples=[];
          for (const type of ['mousedown','mousemove','mouseup'])
            document.addEventListener(type,e=>{
              if(e.isTrusted && (e.buttons||e.type==='mouseup'))
                samples.push([e.type,e.buttons,e.shiftKey,e.altKey,e.clientX,e.clientY]);
            },{capture:true,passive:true});
        }"""
        page.evaluate(listener)
        def box(selector): return page.locator(selector).first.bounding_box()
        def trial(i):
            if group=="edge" and i:
                page.evaluate("window.scrollTo(0,0)")
            if group=="right":
                # A black reference stroke in the real paint application. Clear its
                # centre using the white background colour on the right button.
                q=box(".main-canvas")
                u,v=q["x"]+83,q["y"]+95+i*7
                page.mouse.move(u,v); page.mouse.down(); page.mouse.move(u+146,v,steps=30); page.mouse.up()
            win32api.SetCursorPos((925,460))
            page.wait_for_timeout(1200)
            page.evaluate("samples.length=0")
            shot=Image.open(io.BytesIO(page.screenshot(scale="device"))).convert("RGB")
            token,img=take(h)
            dpi=page.evaluate("devicePixelRatio")
            # Locate actual Chrome viewport from its own raster, even at 150%.
            w,ht=shot.size
            score,dx,dy=min((sum(ImageStat.Stat(ImageChops.difference(
                img.crop((x,y,x+w,y+ht)).resize((200,125)),shot.resize((200,125)))).mean),x,y)
                for x in range(max(1,img.width-w+1)) for y in range(max(0,img.height-ht-16),max(0,img.height-ht)+1))
            assert score<16,(score,img.size,shot.size)
            def pos(x,y,ms=600,pause=100):return point(x*dpi+dx,y*dpi+dy,ms,pause)
            def centre(sel):
                b=box(sel)
                return (b["x"]+b["width"]/2,b["y"]+b["height"]/2)
            params=dict(capture_id=token,borrow=True)
            if group=="feedback":
                a=centre("#draggable")
                b=centre("#droppable")
                target=box("#droppable")
                p=pos(target["x"]+6,target["y"]+6)
                probe=dict(x=p["x"],y=p["y"],tolerance=1)
                params.update(path=[pos(*a),pos(*b)],keys=["Shift"],highlight=dict(**probe,color="#ededed"),
                              expect=dict(**probe,color="#fffa90"))
            elif group=="edge":
                a=centre("#draggable2")
                bottom=page.evaluate("innerHeight")-10
                params.update(keys=["Alt"],path=[pos(*a),pos(310,bottom-60,800,250),
                    pos(348,bottom,650,180),pos(356,bottom-120,400,120)])
            else:
                start=pos(u+22,v)
                p=pos(u+70,v)
                assert max(img.getpixel((p["x"],p["y"])))<50,"reference stroke absent"
                params.update(button="right",path=[start,pos(u+120,v,950)],
                    expect=dict(x=p["x"],y=p["y"],color="#ffffff",tolerance=4))
            r,frame=call("window_path",**params)
            if frame and i in (0,9):frame.save(proof/f"{group}-result-{i}.png")
            samples=page.evaluate("samples")
            held=[s for s in samples if s[0]=="mousemove" and s[1]==(2 if group=="right" else 1)]
            ok=bool(r.get("released") and r.get("restored") and held and frame)
            if group=="feedback":
                state=page.locator("#droppable p").inner_text()
                ok=ok and r.get("confirmed") and state=="Dropped!" and all(s[2] for s in held)
            elif group=="edge":
                state=page.evaluate("scrollY")
                ok=ok and state>0 and all(s[3] for s in held) and dpi==1.5
            else:
                state=page.locator(".main-canvas").first.evaluate("(c,[x,y])=>Array.from(c.getContext('2d').getImageData(x,y,1,1).data)",[153,95+i*7])
                ok=ok and r.get("confirmed") and min(state[:3])>=250
            return dict(ok=bool(ok),state=state,scale=dpi,held=len(held),receipt=r)
        # Fresh pages make each trial independent of drag state and scroll position.
        def fresh(i):
            if i and group!="right":
                page.reload(wait_until="load",timeout=20000)
                page.locator("#draggable").first.wait_for()
                page.evaluate(listener)
            return trial(i)
        result=run(group,fresh)
        browser.close()
        return result

try:
    group=sys.argv[1]
    result=interrupt_files() if group=="files" else transform() if group=="transform" else web(group)
    sys.exit(0 if result else 1)
finally:
    pipe.stdin.close()
    pipe.wait(timeout=10)

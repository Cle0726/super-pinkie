"""Additional hosted tests through computer.execute. No local desktop."""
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
    sys.exit(0 if (transform() if group=="transform" else web(group)) else 1)
finally:
    pipe.stdin.close()
    pipe.wait(timeout=10)

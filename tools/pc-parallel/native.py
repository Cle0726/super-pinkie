from user import Person, proof, proc, gui, launch, edit, text, time, subprocess, json, u
import base64
import io
import sys
from PIL import Image

pipe = subprocess.Popen(["node", "tools/pc-parallel/pipe.mjs"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)


def call(action, file, **args):
    pipe.stdin.write((json.dumps(dict(action=action, arguments=args))+"\n").encode())
    pipe.stdin.flush()
    row = json.loads(pipe.stdout.readline())
    data = row.pop("data", None)
    if data:
        (proof/file).write_bytes(base64.b64decode(data))
    return row


def point(x, y):
    return dict(x=x, y=y, ms=160, pause=40)


def sample(x, y, color):
    return dict(x=x, y=y, color=color, tolerance=0)


group = sys.argv[1]
pad = launch(["notepad.exe"], "Notepad")
gui.SendMessage(edit(pad), 0xc, 0, "abcdef")
gui.SendMessage(edit(pad), 0xb1, 6, 6)
if group == "canvas":
    board = launch(["powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-File",
                    "tools/pc-parallel/fixture.ps1"], "Drawing pad")
    time.sleep(.5)
    children = []
    gui.EnumChildWindows(board, lambda h, _: children.append(h), None)
    bar = next(h for h in children if "trackbar" in gui.GetClassName(h).lower())
    print([(gui.GetClassName(h), gui.GetWindowRect(h)) for h in children])
if group == "unsupported":
    # An actual Explorer shell view and a second real application.
    import tempfile
    folder = tempfile.TemporaryDirectory()
    from pathlib import Path
    f = Path(folder.name)/"example.txt"
    f.write_text("original")
    explorer = launch(["explorer.exe", folder.name], "CabinetWClass")
    time.sleep(1)
person = Person()


def one(i, rows):
    def execute(name, h, check, dest=None, **args):
        started = time.monotonic()
        def take(target, suffix):
            r = call("window_path_view", f"{i}-{name}-{suffix}.png", pid=proc.GetWindowThreadProcessId(target)[1],
                     window_id=target, window_title=gui.GetWindowText(target))
            assert r.get("ok"), r
            return r["capture_id"]
        token = take(h, "before")
        if dest:
            args["destination_id"] = take(dest, "dest")
        file = f"{i}-{name}-after.png"
        r = call("window_path", file, capture_id=token, **args)
        if not (proof/file).exists():
            take(h, "after")
        actual, wanted = check()
        blocked = group=="unsupported"
        left, top, right, bottom = gui.GetWindowRect(h)
        covered = all(u.GetAncestor(gui.WindowFromPoint((x,y)),2) in person.pads
                      for x in (left+5,right-5) for y in (top+5,bottom-5))
        good = r.get("ok") if not blocked else (not r.get("ok") and not r.get("sent")
                                                and r.get("reason")=="background_unsupported")
        error = max(abs(x-y) for x,y in zip(actual,wanted)) if isinstance(actual,(list,tuple)) else int(actual!=wanted)
        ok = bool(good and not error and covered)
        row = dict(name=name, ok=ok, covered=covered, ms=round(1000*(time.monotonic()-started)),
                   requested=wanted, actual=actual, error=error, receipt=r)
        if not ok:
            print(row, flush=True)
        rows.append(row)

    if group == "edit":
        prev = text(pad)
        chars = "Pinkie"+str(i)
        execute("type",pad,lambda:(text(pad),prev+chars),path=[point(30,50)],input=dict(kind="text",text=chars))
        execute("select",pad,lambda:(gui.SendMessage(edit(pad),0xb0,0,0),(4<<16)|1),
                path=[point(30,50)],input=dict(kind="select",start=1,end=4))
        execute("caret",pad,lambda:(gui.SendMessage(edit(pad),0xb0,0,0),len(prev+chars)*65537),
                path=[point(30,50)],input=dict(kind="select",start=len(prev+chars),end=len(prev+chars)))
        execute("left",pad,lambda:(gui.SendMessage(edit(pad),0xb0,0,0),(len(prev+chars)-1)*65537),
                path=[point(30,50)],input=dict(kind="key",key="ArrowLeft"))
        gui.SendMessage(edit(pad),0xb1,len(prev+chars),len(prev+chars))
    if group == "transform":
        for move in (True,False):
            x,y,r,b = gui.GetWindowRect(pad)
            d = 14 if i%2==0 else -14
            mode = "move" if move else "resize"
            ctl = dict(window=True,pattern=mode)
            if not move:
                ctl.update(value=r-x+d,second=b-y+d)
            wanted = (x+d,y+d,r+d,b+d) if move else (x,y,r+d,b+d)
            execute(mode,pad,lambda:(gui.GetWindowRect(pad),wanted),path=[point(60,70),point(60+d,70+d)],control=ctl)
    if group == "canvas":
        y = 95+i*34
        for name, x, yy, color, args in [
                ("click",60,y,"008000",dict(path=[point(60,y)],input=dict(kind="click"))),
                ("line",205,y+8,"000080",dict(path=[point(100,y),point(205,y+8),point(310,y)])),
                ("wheel",382,85+i*30,"ff0000",dict(path=[point(380,y)],input=dict(kind="wheel",delta=-120)))]:
            def pixel():
                with Image.open(proof/f"{i}-{name}-after.png") as img:
                    return img.convert("RGB").getpixel((x,yy)),tuple(bytes.fromhex(color))
            execute(name,board,pixel,expect=sample(x,yy,"#"+color),**args)
        value=15+i*14
        execute("slider",board,lambda:(gui.SendMessage(bar,0x400,0,0),value),
                path=[point(80,25),point(130,25)],control=dict(pattern="range",value=value))
    if group == "unsupported":
        execute("shell-drop",explorer,lambda:(f.read_text(),"original"),dest=pad,
                path=[point(210,140),dict(point(120,75),target=True)])
        execute("notepad-right-drag",pad,lambda:(text(pad),"abcdef"),button="right",
                path=[point(20,15),point(105,20)],keys=["Alt"])


passed = [person.round(i,lambda rows:one(i,rows)) for i in range(5)]
assert all(passed), passed

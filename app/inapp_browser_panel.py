"""Windows task preview. The toolbar is a separate trusted WebView2, not page JS."""
import base64
import ctypes
import json
import queue
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit


TOOLBAR = """<!DOCTYPE html><html lang="zh"><meta charset="utf-8">
<style>
*{box-sizing:border-box}body{overflow:hidden;margin:0;font:600 13px 'Microsoft YaHei UI',sans-serif;color:#40333f;
background:linear-gradient(110deg,#fffafd,#fff5f9 60%,#fffefe);user-select:none}
main,button,.face{display:flex;align-items:center;justify-content:center}
main{height:40px;gap:2px;padding:5px;border:1px solid #eaceda;border-radius:22px}
button{border:none;cursor:pointer;color:inherit;background:none;height:28px;min-width:28px;
padding:0;border-radius:24px;font:inherit;transition:background .13s}
button:hover{background:#eddfe7}button:active{background:#ead5e0}
button:disabled{opacity:.55;cursor:default}button:focus-visible{outline:2px solid #e96697}
button[hidden]{display:none}
.face{position:relative;width:28px;height:28px;flex:none}
img{border-radius:50%;width:100%;height:100%}
i{position:absolute;right:-1px;bottom:-1px;width:9px;height:9px;border:1.5px solid white;border-radius:50%;background:#918791}
#pick{min-width:36px;justify-content:flex-start;gap:5px;padding:0 7px}
span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#grab{flex:1 0 20px;height:100%;cursor:move}
#take{background:#ffdfea;color:#c92e70;min-width:54px}#take:hover{background:#ffc8df}
#hide:hover{background:#ffe1e5;color:#bd2344}
svg{width:16px;height:16px;flex:none;stroke:currentColor;stroke-width:1.8;fill:none;stroke-linecap:round;stroke-linejoin:round}
</style>
<main>
<div class="face"><img alt="" src="data:image/png;base64,AVATAR"><i></i></div>
<button id="pick"><span>碧琪的网页</span><svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg></button>
<div id="grab" title="拖动小窗 · 双击放大或还原"></div>
<button id="take">接管</button>
<button id="pause" title="暂停"><svg viewBox="0 0 24 24"><path d="M8 6V18 M16 6V18" stroke-width="3.6"/></svg></button>
<button id="more" title="更多"><svg viewBox="0 0 24 24"><path stroke-width="3.6" d="M5 12h0 M12 12h0 M19 12h0"/></svg></button>
<button id="fold" title="收起"><svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>
<button id="hide" title="隐藏窗口，保留网页"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
</main>
<script>
const send=action=>chrome.webview.postMessage({action});
const btn=id=>document.getElementById(id);
document.querySelectorAll('button').forEach(b=>b.onclick=()=>send(b.id));
let start;
document.onpointerdown=e=>{if(!e.target.closest('button')) start=[e.screenX,e.screenY]};
document.onpointermove=e=>{if(start && e.buttons===1 && Math.hypot(e.screenX-start[0],e.screenY-start[1])>3){start=null;send('drag')}};
document.ondblclick=e=>{if(!e.target.closest('button'))send('zoom')};
chrome.webview.addEventListener('message',({data:s})=>{
  document.querySelector('span').textContent=(s.manual?'接管中 · ':s.paused?'已暂停 · ':'')+(s.failed?'页面加载失败':s.title);
  document.querySelector('i').style.background=s.manual?'#25bb85':s.paused?'#fa9f38':s.busy?'#f54b90':'#938893';
  btn('pick').title=s.engine+' · '+s.host+' · '+s.state;
  btn('pick').disabled=s.manual||s.empty;
  btn('take').hidden=s.folded;
  btn('take').textContent=s.empty?'打开':s.manual?'交还':s.failed?'重试':'接管';
  btn('take').disabled=s.busy;
  btn('take').title=s.empty?'打开网址':s.manual?'交还给碧琪':s.failed?'重试原网址':'放大并接管网页';
  btn('fold').hidden=s.manual;
  btn('pause').hidden=s.manual||s.empty;
  btn('pause').title=s.paused?'继续':'暂停';
  btn('pause').querySelector('svg').innerHTML=s.paused?'<path fill="currentColor" d="M7 5L18 12L7 19Z"/>':'<path d="M8 6V18 M16 6V18" stroke-width="3.6"/>';
  btn('fold').title=s.folded?'展开':'收起';
  btn('fold').style.transform=s.folded?'rotate(180deg)':'';
});
send('ready');
</script></html>"""


def rounded(control, r):
    from System.Drawing import Region
    from System.Drawing.Drawing2D import GraphicsPath
    w, h = control.Width, control.Height
    d = min(w, h, 2*r)
    if d < 2:
        return
    with GraphicsPath() as path:
        for x, y, angle in [(0,0,180), (w-d,0,270), (w-d,h-d,0), (0,h-d,90)]:
            path.AddArc(x, y, d, d, angle, 90)
        path.CloseFigure()
        control.Region = Region(path)


class DeskPanel:
    def __init__(self, desk):
        from System.Drawing import Color
        self.desk = desk
        w = self.w = desk.host.WinForms
        self.selected = ""
        self.folded = self.wide = self.capturing = self.ready = self.moved = False
        self.hot_until = self.next_capture = 0
        self.menu = None
        self.inputs = queue.Queue(maxsize=128)
        threading.Thread(target=self.input_loop, daemon=True).start()
        form = self.form = w.Form()
        form.FormBorderStyle = getattr(w.FormBorderStyle, "None")
        form.Text = "碧琪的网页"
        self.pinned = True
        self.sizing = None
        self.sizes = {"preview": 458, "wide": 830, "manual": 830}
        self.size_file = desk.host.state_dir / "desk-size.json"
        try:
            saved = json.loads(self.size_file.read_text(encoding="utf-8"))
            for key in self.sizes:
                if isinstance(saved, dict) and isinstance(saved.get(key), int) and 374 <= saved[key] <= 1600:
                    self.sizes[key] = saved[key]
        except (OSError, ValueError):
            pass
        form.BackColor = Color.FromArgb(253, 240, 246)
        form.StartPosition = w.FormStartPosition.Manual
        form.FormClosing += self.hide
        self.content = w.Panel()
        form.Controls.Add(self.content)
        from System.Drawing import ContentAlignment
        self.hint = w.Label()
        self.hint.Dock = w.DockStyle.Fill
        self.hint.Text = "让碧琪打开网页，或点上方「打开」输入网址"
        self.hint.TextAlign = ContentAlignment.MiddleCenter
        self.hint.MouseDown += self.drag
        self.content.Controls.Add(self.hint)
        self.image = w.PictureBox()
        self.image.SizeMode = w.PictureBoxSizeMode.Zoom
        self.image.Dock = w.DockStyle.Fill
        self.content.Controls.Add(self.image)
        self.image.MouseClick += lambda _, e: self.point(e, "click")
        self.image.MouseWheel += lambda _, e: self.point(e, "wheel")
        self.text = w.TextBox()
        self.text.KeyDown += self.key
        self.text.Visible = False
        form.Controls.Add(self.text)
        self.bar = desk.host._new_view()
        form.Controls.Add(self.bar)
        self.bar.TabStop = False
        self.bar.BringToFront()
        self.bar.CoreWebView2InitializationCompleted += self.init_bar
        self.timer = w.Timer()
        self.timer.Interval = 80
        self.timer.Tick += self.tick
        form.KeyPreview = True
        form.KeyDown += self.special
        # Native resize handles, independent of the site's DOM and pointer events.
        self.grips = []
        for left in (True, False):
            grip = w.Panel()
            grip.BackColor = form.BackColor
            grip.Cursor = w.Cursors.SizeNESW if left else w.Cursors.SizeNWSE
            grip.MouseDown += self.begin_size
            grip.MouseMove += self.resize
            grip.MouseUp += self.end_size
            form.Controls.Add(grip)
            grip.BringToFront()
            self.grips.append(grip)
        self.content.MouseDown += self.drag
        self.image.MouseDown += self.drag
        _ = form.Handle
        self.content.SetBounds(0, 0, 1100, 740)
        _ = self.content.Handle
        self.bar_started = False

    def init_bar(self, _, event):
        if not event.IsSuccess:
            return
        core = self.bar.CoreWebView2
        core.Settings.AreDefaultContextMenusEnabled = False
        core.Settings.AreDevToolsEnabled = False
        core.Settings.IsZoomControlEnabled = False
        core.Settings.AreBrowserAcceleratorKeysEnabled = False
        core.WebMessageReceived += self.message
        root = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
        avatar = root / "ui/assets/favicon-32.png"
        data = base64.b64encode(avatar.read_bytes()).decode() if avatar.exists() else ""
        core.NavigateToString(TOOLBAR.replace("AVATAR", data))

    def current(self):
        return self.desk.tabs.get(self.selected)

    def manual_chrome(self):
        tab = self.current()
        return tab and tab.desk.engine == "chromium" and tab.desk.manual

    def show(self):
        if not self.bar_started:
            self.bar.EnsureCoreWebView2Async(None)
            self.bar_started = True
        self.hot_until = time.monotonic()+2
        self.refresh()
        self.form.TopMost = self.pinned
        self.form.Show()
        self.content.Focus()
        self.form.Activate()
        self.timer.Start()

    def hide(self, _, event):
        event.Cancel = True
        self.timer.Stop()
        self.form.Hide()
        if self.current() and self.current().desk.manual:
            self.desk.pause(self.current(), True)

    def size_key(self, manual):
        return "manual" if manual else "wide" if self.wide else "preview"

    def begin_size(self, grip, event):
        tab = self.current()
        if self.folded or event.Button != self.w.MouseButtons.Left:
            return
        self.moved = True
        grip.Capture = True
        self.sizing = (grip == self.grips[0], grip.PointToScreen(event.Location),
                       self.form.Bounds, self.size_key(tab and tab.desk.manual))

    def resize(self, grip, event):
        if not self.sizing or not grip.Capture:
            return
        left, start, bounds, key = self.sizing
        point = grip.PointToScreen(event.Location)
        dx = (point.X-start.X)*(-1 if left else 1)
        dy = (point.Y-start.Y)*1100/740
        delta = dx if abs(dx) >= abs(dy) else dy
        self.sizes[key] = max(374, min(1600, round((bounds.Width+delta)/self.scale)))
        self.refresh()

    def end_size(self, grip, _):
        if not self.sizing:
            return
        self.sizing = None
        grip.Capture = False
        try:
            self.size_file.write_text(json.dumps(self.sizes), encoding="utf-8")
        except OSError:
            pass

    def layout(self, manual):
        area = self.w.Screen.FromControl(self.form).WorkingArea
        # pythonnet's WinForms DeviceDpi can stay at 96 even on a 150% screen.
        hwnd = ctypes.c_void_p(self.form.Handle.ToInt64())
        self.scale = scale = max(1, ctypes.windll.user32.GetDpiForWindow(hwnd)/96)
        px = lambda value: round(value*scale)
        y = px(46 if manual else 4)
        extra = self.text.PreferredHeight if self.manual_chrome() else 0
        width = min(px(320 if self.folded else self.sizes[self.size_key(manual)]), area.Width-24,
                    int((area.Height-y-extra-px(12))*1100/740))
        if self.sizing:
            left, _, bounds, key = self.sizing
            limit = bounds.Right-area.Left if left else area.Right-bounds.Left
            available = area.Bottom-bounds.Top-y-extra-px(4)
            width = min(width, max(px(374),min(limit, int(available*1100/740)+px(8))))
            self.sizes[key] = round(width/scale)
        h = round((width-px(8))*740/1100)
        height = px(46) if self.folded else y+h+px(4)+extra
        if (self.form.Width, self.form.Height) != (width, height):
            right = self.form.Right if self.moved else area.Right-px(22)
            top = self.form.Top if self.moved else area.Top+px(48)
            if self.sizing:
                right = bounds.Right if left else bounds.Left+width
                top = bounds.Top
            self.form.SetBounds(max(area.Left, min(area.Right, right)-width),
                                max(area.Top, min(area.Bottom-height, top)), width, height)
            rounded(self.form, px(22))
        margin = px(3 if self.folded or manual else 11)
        self.bar.SetBounds(margin, margin, width-2*margin, px(40))
        rounded(self.bar, px(20))
        self.content.Visible = not self.folded
        if not self.folded:
            self.content.SetBounds(px(4), y, width-px(8), h)
            rounded(self.content, px(18))
        self.text.SetBounds(px(20), y+h, width-px(40), extra)
        for i, grip in enumerate(self.grips):
            grip.Visible = not self.folded
            side = px(19)
            grip.SetBounds(0 if i==0 else width-side, height-side, side, side)
            # Only occupy the outside of the rounded page corner.
            from System.Drawing import Rectangle, Region
            region = Region(Rectangle(0, 0, side, side))
            region.Exclude(Rectangle(px(7) if i==0 else 0, 0, side-px(7), side-px(7)))
            grip.Region = region
        self.bar.BringToFront()

    def refresh(self):
        tabs = self.desk.tabs
        self.hint.Visible = not tabs
        if not tabs:
            self.selected = ""
            self.clear_image()
            self.layout(False)
            self.form.Text = "碧琪的网页"
            self.image.Visible = self.text.Visible = False
            self.bar.Visible = True
            if self.ready:
                self.bar.CoreWebView2.PostWebMessageAsJson(json.dumps(dict(
                    empty=True, title="碧琪的网页", folded=self.folded, engine="WebView2", host="", state="等待打开")))
            return
        if self.selected not in tabs:
            self.selected = next(reversed(tabs))
            self.clear_image()
        tab = self.current()
        task = tab.desk
        self.layout(task.manual)
        for other in tabs.values():
            if other.view is not None:
                other.view.Enabled = other.desk.manual
                other.view.Visible = other is tab
                if other is tab and other.core:
                    other.view.ZoomFactor = 1 if task.manual else max(.25, self.content.Width/(1100*self.scale))
        self.image.Visible = task.engine == "chromium"
        self.text.Visible = bool(self.manual_chrome())
        self.form.Text = "碧琪 · " + (task.failed or tab.url or "后台网页")
        if self.ready:
            self.bar.CoreWebView2.PostWebMessageAsJson(json.dumps(dict(
                title=tab.title[:60], engine="WebView2" if tab.view is not None else "Chromium",
                host=urlsplit(task.failed or tab.url).hostname or "", state=task.state,
                paused=task.paused, manual=task.manual, failed=bool(task.failed),
                busy=bool(task.busy), folded=self.folded)))
        self.tick()

    def drag(self, *_):
        if self.current() and self.current().desk.manual:
            return
        self.moved = True
        ctypes.windll.user32.ReleaseCapture()
        ctypes.windll.user32.SendMessageW(ctypes.c_void_p(self.form.Handle.ToInt64()), 0x00A1, 2, 0)

    def message(self, _, args):
        if str(args.Source) != "about:blank":
            return
        action = json.loads(args.WebMessageAsJson).get("action")
        if action == "ready":
            self.ready = True
            self.refresh()
            return
        tab = self.current()
        task = tab.desk if tab else None
        self.hot_until = time.monotonic()+1
        if action == "hide":
            self.form.Close()
        elif action == "drag":
            self.drag()
        elif action == "take" and not task:
            self.address()
        elif action == "take" and not task.busy:
            if task.failed:
                import uuid
                if task.paused:
                    self.desk.pause(tab, False)
                body = dict(id=uuid.uuid4().hex, action="reload", deskOwner=task.owner, tabId=tab.id)
                threading.Thread(target=self.desk.handle, args=(body, time.monotonic()+30), daemon=True).start()
                return
            manual = not task.manual
            self.text.Clear()
            self.desk.pause(tab, manual, manual)
            if manual:
                (tab.view if tab.view is not None else self.text).Focus()
        elif action == "pause" and task and not task.manual:
            self.desk.pause(tab, not task.paused)
        elif action in ("zoom", "fold") and not (task and task.manual):
            if action == "zoom":
                self.wide = not self.wide
                self.folded = False
            else:
                self.folded = not self.folded
            self.refresh()
        elif action in ("pick", "more"):
            self.options(action, tab)

    def address(self):
        from urllib.parse import quote_plus
        from System.Drawing import Size
        w = self.w
        dialog = w.Form()
        dialog.Text = "打开网址或搜索"
        dialog.StartPosition = w.FormStartPosition.CenterParent
        dialog.FormBorderStyle = w.FormBorderStyle.FixedDialog
        dialog.MaximizeBox = dialog.MinimizeBox = False
        field, submit = w.TextBox(), w.Button()
        submit.Text = "打开"
        submit.DialogResult = w.DialogResult.OK
        width = round(360*self.scale)
        height = field.PreferredHeight
        dialog.ClientSize = Size(width, height+30)
        field.SetBounds(12, 15, width-100, height)
        submit.SetBounds(width-80, 12, 68, height+6)
        dialog.Controls.Add(field)
        dialog.Controls.Add(submit)
        dialog.AcceptButton = submit
        try:
            if dialog.ShowDialog(self.form) != w.DialogResult.OK:
                return
            value = field.Text.strip()
            if not value:
                return
            if "://" not in value:
                value = ("https://"+value if "." in value and " " not in value else
                         "https://www.google.com/search?q="+quote_plus(value))
            self.desk.open_personal(value)
        except ValueError as error:
            w.MessageBox.Show(self.form, str(error), "打开网址")
        finally:
            dialog.Dispose()

    def options(self, kind, tab):
        from System.Drawing import Point
        menu = self.menu = self.w.ContextMenuStrip()
        def item(label, fn, checked=False):
            b = self.w.ToolStripMenuItem(label.replace("&", "&&"))
            b.Checked = checked
            b.Click += lambda *_: fn()
            menu.Items.Add(b)
        def choose(t):
            if t.id in self.desk.tabs and not tab.desk.manual:
                self.selected = t.id
                self.clear_image()
                self.refresh()
        if kind == "pick":
            for t in self.desk.tabs.values():
                item(f"{t.desk.engine}  ·  {t.title[:40]}", lambda t=t: choose(t), t is tab)
        else:
            def history():
                self.w.MessageBox.Show(self.form, "\n".join(tab.desk.history) or "暂无记录", "最近 60 步 · 仅查看")
            def pin():
                self.pinned = not self.pinned
                self.form.TopMost = self.pinned
            item("取消置顶" if self.pinned else "始终置顶", pin)
            if not tab or not tab.desk.manual:
                item("打开网址…", self.address)
                item("还原" if self.wide else "放大", self.zoom)
            if tab:
                item("查看操作记录", history)
                item("停止并关闭当前页", lambda: self.desk.remove(tab))
        menu.Show(self.bar, Point(12 if kind=="pick" else self.bar.Width-120, self.bar.Height))

    def zoom(self):
        self.wide = not self.wide
        self.folded = False
        self.refresh()

    def clear_image(self):
        old = self.image.Image
        self.image.Image = None
        if old is not None:
            old.Dispose()

    def tick(self, *_):
        tab = self.current()
        if not tab:
            return
        now = time.monotonic()
        p = self.form.PointToClient(self.w.Cursor.Position)
        if 0 <= p.X < self.form.Width and 0 <= p.Y <= self.bar.Bottom+16:
            self.hot_until = now+.35
        self.bar.Visible = bool(tab.desk.manual or tab.desk.paused or tab.desk.failed or self.folded
                                or (self.menu and self.menu.Visible) or now < self.hot_until)
        if self.form.Visible and not self.folded and tab.desk.engine == "chromium" and not self.capturing and now >= self.next_capture:
            self.next_capture = now+(.13 if tab.desk.manual else .48)
            self.capturing = True
            threading.Thread(target=self.capture, args=(tab,), daemon=True).start()

    def capture(self, tab):
        try:
            data = self.desk.chromium.send({"action": "preview", "tabId": tab.id}, timeout=3)
            def paint():
                if tab is not self.current() or not self.form.Visible:
                    return
                from System import Array, Byte
                from System.IO import MemoryStream
                from System.Drawing import Bitmap, Image
                with MemoryStream(Array[Byte](base64.b64decode(data["image"]))) as stream:
                    with Image.FromStream(stream) as source:
                        self.clear_image()
                        self.image.Image = Bitmap(source)
                tab.url, tab.title = data["url"], data["title"]
                self.form.Text = "碧琪 · " + tab.url
            self.desk.host._on_ui(paint)
        except Exception:
            self.desk.host._on_ui(lambda: self.clear_image() if tab is self.current() else None)
        finally:
            self.capturing = False

    def human(self, **fields):
        if self.manual_chrome() and not self.inputs.full():
            self.inputs.put_nowait((self.current(), fields))

    def input_loop(self):
        while True:
            tab, fields = self.inputs.get()
            if tab.desk.manual and not tab.desk.stopped:
                try:
                    self.desk.chromium.send({"action": "human", "tabId": tab.id, **fields}, timeout=4)
                except Exception:
                    pass

    def point(self, e, event):
        image = self.image.Image
        if not self.manual_chrome() or image is None:
            return
        w, h = self.image.Width, self.image.Height
        scale = min(w/image.Width, h/image.Height)
        if scale <= 0:
            return
        x, y = (e.X-w/2)/scale+image.Width/2, (e.Y-h/2)/scale+image.Height/2
        if 0 <= x < image.Width and 0 <= y < image.Height:
            self.human(event=event, x=x, y=y, dx=0, dy=-e.Delta)
            self.text.Focus()

    def special(self, _, e):
        key = str(e.KeyCode)
        if self.manual_chrome() and not self.text.Text and key in ("Back", "Delete", "Escape", "Up", "Down", "Left", "Right"):
            key = "Backspace" if key == "Back" else "Arrow"+key if key in ("Up","Down","Left","Right") else key
            self.human(event="key", key=key)
            e.SuppressKeyPress = True

    def key(self, _, e):
        if e.KeyCode == self.w.Keys.Enter:
            if self.text.Text:
                self.human(event="text", text=self.text.Text)
                self.text.Clear()
            else:
                self.human(event="key", key="Enter")
            e.SuppressKeyPress = True

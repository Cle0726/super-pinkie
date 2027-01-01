"""Local C1 artwork for the Windows browser process; no web or shell dependencies at import."""
import base64
import sys
from pathlib import Path

ASSETS = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1])) / "ui/assets/pinkie-browser"
APP_ID = "SuperPinkie.Browser"


def identify_browser():
    """Only the --inapp-browser-host process, before creating any top-level windows."""
    import ctypes

    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(ctypes.c_wchar_p(APP_ID))
    except (AttributeError, OSError):
        pass  # Older shells can still use the window icon.


def set_icon(form):
    from System.Drawing import Icon

    try:
        form.Icon = Icon(str(ASSETS / "PinkieBrowser.ico"), 48, 48)
    except Exception:  # A partial update must not prevent the browser from starting.
        form.ShowIcon = False


def image(name):
    try:
        raw = (ASSETS / name).read_bytes()
    except OSError:
        return ""
    kind = name.rsplit(".", 1)[1]
    return f"data:image/{kind};base64," + base64.b64encode(raw).decode("ascii")


BADGE = image("badge.png")
POINTER = image("pointer.png")
FAVICON = f'<link rel="icon" href="{BADGE}">' if BADGE else ""
MARK = f'<img alt="" draggable="false" src="{BADGE}">' if BADGE else "✦"
LOGO = image("logo.png") or BADGE


def brand(html):
    return html.replace("<!--badge-->", MARK).replace("<!--favicon-->", FAVICON)


def wallpaper(name):
    src = image(name)
    return f'url("{src}")' if src else "none"


# Shared by the trusted panel and the static start document. The latter has no
# script, WebMessage bridge or access to the panel. Keep both below the WebView2
# NavigateToString limit, including the two inline WebP skies.
SKY_STYLE = r"""
.sky{box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;
 height:100vh;min-height:0;padding:0 15px 5vh;color:#252342;text-align:center;
 font:400 15px/1.4 "Segoe UI","Microsoft YaHei UI",sans-serif;background:#dfedff SKY_DAY center/cover no-repeat}
.sky .brand{display:block;width:clamp(56px,18vh,112px);height:auto;filter:drop-shadow(0 6px 8px #45368020)}
.sky h1{font-size:clamp(20px,5.8vh,37px);line-height:1.3;letter-spacing:.04em;margin:1.7vh 0 4vh;font-weight:700}
.sky form{box-sizing:border-box;display:flex;align-items:center;gap:12px;width:min(570px,86%);
 background:#ffffffed;border:1px solid #fff;border-radius:48px;padding:7px 8px 7px 20px;
 box-shadow:0 10px 32px -9px #49527929,0 2px 6px #574a7311}
.sky form:focus-within{outline:3px solid #ff64a864}
.sky input{font:inherit;font-size:16px;min-width:0;flex:1;color:inherit;background:none;border:0;outline:none;user-select:text}
.sky input::placeholder{color:#716d81}
.sky svg{width:21px;height:21px;flex:none;stroke:currentColor;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round}
.sky button{display:grid;place-items:center;cursor:pointer;flex:none;width:42px;height:42px;border-radius:50%;border:0;
 color:white;padding:0;background:linear-gradient(145deg,#ff75b0,#dc206c);box-shadow:0 3px 6px #d6337722}
.sky button:hover{filter:brightness(1.07)}
.sky button:focus-visible{outline:2px solid currentColor;outline-offset:1px}
@media(prefers-color-scheme:dark){
 .sky{background-color:#172253;background-image:SKY_NIGHT;color:#fff}
 .sky form{background:#161936da;border-color:#ffffff60}
 .sky input::placeholder{color:#dbdaef}
}
@media(max-height:440px),(max-width:580px){
 .sky{padding:0 8px}.sky h1{font-size:20px;margin:5px 0 14px}
 .sky .brand{width:clamp(44px,19vh,68px)}.sky form{width:min(82%,380px);gap:6px;padding:4px 5px 4px 14px}
 .sky input{font-size:14px}.sky button{width:30px;height:30px}.sky svg{height:17px;width:17px}
}
@media(max-height:190px){.sky .brand{display:none}.sky h1{margin:0 0 8px;font-size:16px}}
""".replace("SKY_DAY", wallpaper("day.webp")).replace("SKY_NIGHT", wallpaper("night.webp"))


def home(panel=False):
    # The panel uses BrowserDesk.open_personal. On the regular start page URL
    # entry remains in the address bar; submit keywords to its existing provider.
    label = "搜索或输入网址" if panel else "搜索网页"
    action = "" if panel else ' action="https://www.bing.com/search" method="get"'
    logo = f'<img class="brand" alt="" draggable="false" src="{LOGO}">' if LOGO else ""
    hidden = " hidden" if panel else ""
    extra = ('<button id="backToPage" hidden>返回</button><div role="alert" id="feedback"></div>'
             if panel else "")
    return f"""<section class="sky" id="welcome"{hidden}>{logo}<h1>碧琪浏览器</h1>
    <form id="lookup" role="search" autocomplete="off"{action}>
      <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg>
      <input required name="q" id="query" aria-label="{label}" placeholder="{label}" spellcheck="false">
      <button aria-label="前往" type="submit"><svg viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>
    </form>{extra}</section>"""

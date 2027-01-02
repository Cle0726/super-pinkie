"""Local C1 artwork for the Windows browser process; no web or shell dependencies at import."""
import base64
import sys
from pathlib import Path

ASSETS = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1])) / "ui/assets/pinkie-browser"
APP_ID = "SuperPinkie.Browser"


def identify_browser():
    """Only the --inapp-browser-host process, before creating the floating panel."""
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


# The trusted panel hosts its own empty state and address form. Both skies must
# fit into the same WebView2 NavigateToString document.
SKY_STYLE = r"""
.face img{opacity:.84;filter:saturate(.72) contrast(.95)}
.sky{box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;
 height:100vh;min-height:0;padding:0 15px 5vh;color:rgba(92,68,92,.74);text-align:center;
 font:400 15px/1.4 "Segoe UI","Microsoft YaHei UI",sans-serif;
 background:#fdf6fa;
 background-image:linear-gradient(180deg,rgba(255,252,254,.62) 0%,rgba(255,246,251,.74) 52%,rgba(251,236,245,.85) 100%),SKY_DAY;
 background-position:center;background-size:cover;background-repeat:no-repeat}
.sky .brand{display:block;width:clamp(56px,18vh,112px);height:auto;opacity:.62;
 filter:saturate(.52) contrast(.90) drop-shadow(0 4px 6px rgba(69,54,128,.08))}
.sky h1{font-size:clamp(20px,5.8vh,37px);line-height:1.3;letter-spacing:-.03em;margin:1.7vh 0 4vh;font-weight:600}
.sky h1 span{font-size:.94em;font-weight:500;letter-spacing:.015em}
.sky form{box-sizing:border-box;display:flex;align-items:center;gap:12px;width:min(570px,86%);
 background:rgba(255,253,254,.82);border:1px solid rgba(218,190,206,.64);border-radius:48px;padding:7px 8px 7px 20px;
 box-shadow:0 8px 24px -10px rgba(115,77,101,.14),0 2px 5px rgba(87,74,115,.06);color:#3a283c}
.sky form:focus-within{outline:2px solid rgba(198,114,148,.42)}
.sky input{font:inherit;font-size:16px;min-width:0;flex:1;color:inherit;background:none;border:0;outline:none;user-select:text}
.sky input::placeholder{color:#716d81}
.sky svg{width:21px;height:21px;flex:none;stroke:currentColor;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round}
.sky button{display:grid;place-items:center;cursor:pointer;flex:none;width:42px;height:42px;border-radius:50%;border:0;
 color:#fffcfe;padding:0;background:linear-gradient(145deg,#d38ba8,#bd6d8e);box-shadow:0 2px 6px rgba(130,74,98,.16)}
.sky button:hover{filter:brightness(1.04)}
.sky button:focus-visible{outline:2px solid currentColor;outline-offset:1px}
@media(prefers-color-scheme:dark){
 .sky{background-color:#1b1728;
  background-image:linear-gradient(180deg,rgba(24,20,42,.56) 0%,rgba(30,23,48,.68) 52%,rgba(38,26,54,.80) 100%),SKY_NIGHT;color:rgba(236,224,236,.74)}
 .sky .brand{opacity:.72;filter:saturate(.58) contrast(.92) drop-shadow(0 4px 8px rgba(0,0,0,.22))}
 .sky form{background:rgba(34,28,48,.78);border-color:rgba(255,255,255,.22);color:#f8eff5}
 .sky button{color:#f9eef4;background:linear-gradient(145deg,#9d5e7a,#824763);box-shadow:0 2px 6px rgba(0,0,0,.24)}
 .sky input::placeholder{color:#dbdaef}
}
@media(max-height:440px),(max-width:580px){
 .sky{padding:0 8px}.sky h1{font-size:20px;margin:5px 0 14px}
 .sky .brand{width:clamp(44px,19vh,68px)}.sky form{width:min(82%,380px);gap:6px;padding:4px 5px 4px 14px}
 .sky input{font-size:14px}.sky button{width:30px;height:30px}.sky svg{height:17px;width:17px}
}
@media(max-height:190px){.sky .brand{display:none}.sky h1{margin:0 0 8px;font-size:16px}}
""".replace("SKY_DAY", wallpaper("day.webp")).replace("SKY_NIGHT", wallpaper("night.webp"))


HOME = """<section class="sky" id="welcome" hidden>""" + (
    f'<img class="brand" alt="" draggable="false" src="{LOGO}">' if LOGO else ""
) + """<h1>Pinkie <span>浏览器</span></h1>
    <form id="lookup" role="search" autocomplete="off" novalidate>
      <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg>
      <input required name="q" id="query" aria-label="搜索或输入网址" placeholder="搜索或输入网址" spellcheck="false">
      <button aria-label="前往" type="submit"><svg viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>
    </form><button id="backToPage" hidden>返回</button><div role="alert" id="feedback"></div></section>"""

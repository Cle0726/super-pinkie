"""Windows task preview. The toolbar is a separate trusted WebView2, not page JS."""
import base64
import ctypes
import json
import queue
import threading
import time
from urllib.parse import quote_plus, urlsplit

try:
    import inapp_browser_art as art
except ImportError:
    from app import inapp_browser_art as art


def address_url(text):
    """Normalize a typed address; the desk still validates the URL before opening."""
    value = text.strip()
    if not value or "://" in value or value.lower().startswith("about:"):
        return value
    host = value.partition("/")[0].partition(":")[0]
    if not any(c.isspace() for c in value) and not value.endswith(".") and (
            "." in value or host.lower() == "localhost"):
        if __package__:
            from .inapp_browser_host import local_page
        else:
            from inapp_browser_host import local_page
        return ("http://" if local_page("http://" + value) else "https://") + value
    return "https://www.google.com/search?q=" + quote_plus(value)


TOOLBAR = art.brand("""<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
<meta name="color-scheme" content="light dark"><!--favicon-->
<style>
*{box-sizing:border-box}body{overflow:hidden;margin:0;font:600 13px 'Microsoft YaHei UI',sans-serif;color:#40333f;
user-select:none}
main,button,.face{display:flex;align-items:center;justify-content:center}
main{height:40px;gap:2px;padding:5px;border:1px solid #eaceda;border-radius:22px}
button{border:none;cursor:pointer;color:inherit;background:none;height:28px;min-width:28px;
padding:0;border-radius:24px;font:inherit;transition:background .13s}
button:hover{background:#eddfe7}button:active{background:#ead5e0}
button:disabled{opacity:.55;cursor:default}button:focus-visible{outline:2px solid #e96697}
button[hidden]{display:none}
.face{position:relative;width:28px;height:28px;flex:none}
img{width:100%;height:100%}
i{position:absolute;right:-1px;bottom:-1px;width:9px;height:9px;border:1.5px solid white;border-radius:50%;background:#918791}
#pick{min-width:36px;justify-content:flex-start;gap:5px;padding:0 7px}
span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#grab{flex:1 0 20px;height:100%;cursor:move}
#take{background:#ffdfea;color:#c92e70;min-width:54px}#take:hover{background:#ffc8df}
#hide:hover{background:#ffe1e5;color:#bd2344}
svg{width:16px;height:16px;flex:none;stroke:currentColor;stroke-width:1.8;fill:none;stroke-linecap:round;stroke-linejoin:round}
#network{gap:4px;min-width:58px;background:#fff9fc;border:1px solid #ebdbe4}
#network.on{color:#186451;background:#e1f8ee;border-color:#c0ebda}
@media(max-width:375px){#network{min-width:40px}#network svg{display:none}#grab{flex-basis:8px}}
[hidden]{display:none}
#sheet{height:100vh;overflow-y:auto;padding:0 14px 12px;font-weight:400}
header,.row,form{display:flex;align-items:center;gap:6px}
header{position:sticky;top:0;padding:8px 0;background:#fff7fb;z-index:1}
header strong{flex:1;font-size:15px}header img{width:24px;height:24px}
#question{margin:6px 0;padding:12px;border-radius:15px;background:#ffedf5;line-height:1.6}
#question .actions{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
#sheet button{padding:0 10px;background:#f4e6ee;flex:none;white-space:nowrap;font-weight:600}
#sheet button:hover{background:#ecd7e4}
#sheet .primary{background:#ac386d;color:white}
#sheet input{min-width:0;flex:1;height:32px;padding:0 10px;border-radius:12px;border:1px solid #e2cfdb;font:inherit}
#sheet input:focus{outline:2px solid #d972a0}
#sheet small,#result{display:block;color:#765e71;font-size:12px;margin:0 0 7px;overflow-wrap:anywhere}
#result{margin:6px 0;min-height:16px}#result.error{color:#aa2547}
#sheet .row{padding:5px 0;border-top:1px solid #efdae6}
#sheet span{flex:1;min-width:0}
#sheet .selected{color:#94255e;background:#ffdeef}
""" + art.SKY_STYLE + """
body{color-scheme:light dark;background:#fff6fb}
.face img,header img{pointer-events:none}
main{background:linear-gradient(110deg,#fffafd,#ffedf6 57%,#f6efff)}
body.expanded main{border-radius:0;border:0;border-bottom:1px solid #eddae5;padding-inline:10px}
#grab{cursor:grab}#pick{min-width:25px}#pick span{min-width:0}
#pick svg,#network svg{flex:none}
#tools{height:calc(100vh - 40px);padding:0 12px 12px;background:#fff9fc;overflow:auto}
#tools header{height:40px;background:#fff9fc;gap:6px;margin:0;justify-content:space-between}
#tools header button,#backToPage{font-size:12px;border-radius:18px;background:#f8e5f1;color:#9f245c;padding:0 13px}
#tools header strong{font-size:14px}
#choices{display:grid;gap:5px;grid-template-columns:repeat(auto-fit,minmax(min(148px,100%),1fr))}
#choices.pages{grid-template-columns:1fr}
#choices button{padding:0 12px;height:36px;justify-content:flex-start;gap:8px;font-weight:500;font-size:13px;
 border:1px solid #edddea;background:white;border-radius:12px;overflow:hidden}
#choices :is(button:hover,.selected){background:#ffe6f0;color:#ae255f}
#choices svg{flex:none;color:#bd397b}#choices .danger{color:#b52d46}
#record{margin:0;user-select:text;white-space:pre-wrap;overflow-wrap:anywhere;font:400 13px/1.65 "Microsoft YaHei UI",sans-serif}
#welcome{height:calc(100vh - 40px);position:relative}
#welcome[hidden],#tools[hidden],#backToPage[hidden]{display:none}
#welcome .brand{pointer-events:none}
#backToPage{position:absolute;top:8px;right:10px;width:auto;height:28px;white-space:nowrap}
#pick:disabled{opacity:1}
#pick:disabled svg{display:none}
#pick:disabled:hover{background:transparent}
#sheet input::placeholder{color:inherit;opacity:.68}
#feedback{position:absolute;bottom:8px;color:#9f2148;font-size:12px;max-width:95%;background:#fffbfeef;border-radius:12px;padding:4px 10px}
#feedback:empty{display:none}
@media(max-width:365px){#network{min-width:38px;font-size:12px}#grab{flex-basis:2px}#take{min-width:42px}#pick{padding-inline:3px}}
@media(prefers-color-scheme:dark){
 body,main,#tools,#tools header,#sheet,#sheet header{background:#261f2e;color:#f7e9f2;border-color:#584055}
 main{background:linear-gradient(110deg,#44263c,#302238 64%,#29243d)}
 body.expanded main,.face i,#sheet .row{border-color:#493348}
 #network,#choices button,#sheet input,#sheet button,#sheet #question{background:#3a3041;color:#f4e4f0;border-color:#59475f}
 #network.on{background:#163d36;color:#a6eed6;border-color:#326957}
 #sheet small,#result{color:#cdbbd1}#result.error{color:#ffadbb}
 button:hover,#choices button:hover,#choices .selected,#sheet .selected{background:#58374d;color:#ffeaf5}
 #choices svg,#choices .danger{color:#ffa9c6}
 #take,#tools header button,#backToPage,#sheet button.primary{color:#ffb5d4;background:#62324f}
 #take:hover,#hide:hover,#sheet button:hover{background:#743957;color:white}
}
</style>
<main>
<div class="face"><!--badge--><i></i></div>
<button id="pick"><span>Pinkie</span><svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg></button>
<div id="grab" title="拖动小窗 · 双击放大或还原"></div>
<button id="network" title="导入与管理节点" aria-label="导入与管理节点"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12H21"/></svg>节点</button>
<button id="take">接管</button>
<button id="pause" title="暂停"><svg viewBox="0 0 24 24"><path d="M8 6V18 M16 6V18" stroke-width="3.6"/></svg></button>
<button id="more" title="更多"><svg viewBox="0 0 24 24"><path stroke-width="3.6" d="M5 12h0 M12 12h0 M19 12h0"/></svg></button>
<button id="fold" title="收起"><svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>
<button id="hide" title="隐藏窗口，保留网页"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
</main>
""" + art.HOME + """
<section id="tools" hidden>
  <header><strong id="heading"></strong><button id="dismissTools">完成</button></header>
  <div id="choices"></div><pre id="record"></pre>
</section>
<section id="sheet" aria-label="浏览器节点" hidden>
  <header><!--badge--><strong>浏览器节点</strong><button id="switch">开启节点</button><button id="done">完成</button></header>
  <div id="question" role="group" aria-labelledby="questionText" hidden>
    <div id="questionText"></div>
    <div class="actions"><button id="cancel">先不改</button><button class="primary" id="accept">继续</button></div>
  </div>
  <div id="settings">
  <small id="scope"></small>
  <form id="importForm" autocomplete="off">
    <input id="source" aria-label="订阅链接或节点链接" placeholder="粘贴订阅链接或节点链接" type="password" autocomplete="off" spellcheck="false">
    <button class="primary" id="add">导入节点</button>
  </form>
  <div id="result" role="status"></div>
  <div id="subscriptions"></div>
  <div class="row"><span id="summary">暂无节点</span><button id="auto">自动切换</button><button id="test">测速</button></div>
  <div id="nodes"></div>
  </div>
</section>
<script>
const send=action=>chrome.webview.postMessage({action});
const btn=id=>document.getElementById(id);
document.querySelectorAll('main button').forEach(b=>b.onclick=()=>send(b.id));

const home=btn('welcome'), tools=btn('tools'), input=btn('query');
let empty=false, folded=false, busy=false, overlay='';
function updateSurfaces(){
  const network=!btn('sheet').hidden;
  const showHome=overlay==='address'||(empty&&!overlay&&!folded);
  home.hidden=network||!showHome;
  tools.hidden=network||!overlay||showHome;
  btn('backToPage').hidden=overlay!=='address';
  document.body.classList.toggle('expanded',!home.hidden||!tools.hidden);
  if(home.hidden){input.value='';btn('feedback').textContent=''}
  for(const id of ['fold','pause','take'])btn(id).disabled=!!overlay||(id==='take'&&busy);
}
const strokes={
 pin:'M8 3h8l-1 7 4 5H5l4-5zM12 15v6',
 network:'M4 9q8-7 16 0M7 13q5-5 10 0M10 17q2-2 4 0M12 20h0',
 address:'M12 4v16M4 12h16', zoom:'M4 10V4h6M14 20h6v-6M4 4l6 6M20 20l-6-6',
 history:'M4 10a8 8 0 1 1 1 7M4 5v5h5M12 7v5l3 2',
 stop:'M6 6l12 12M6 18 18 6', pick:'M3 5h18v14H3zM3 9h18', check:'M4 12l5 5L20 6'
};
function showTools(s){
  overlay=s.view;
  btn('choices').replaceChildren();
  btn('choices').classList.toggle('pages',overlay==='pick');
  btn('heading').textContent=s.heading||'';
  btn('record').textContent=s.record||'';
  for(const item of s.items||[]){
    const b=document.createElement('button'), text=document.createElement('span');
    b.className=item.selected?'selected':item.op==='stop'?'danger':'';
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(icon.namespaceURI,'path');
    icon.setAttribute('viewBox','0 0 24 24');
    path.setAttribute('d',strokes[item.selected?'check':item.op]);
    icon.append(path);
    b.title=text.textContent=item.label;
    b.append(icon,text);
    b.onclick=()=>chrome.webview.postMessage({action:'choice',op:item.op,id:item.id});
    btn('choices').append(b);
  }
  updateSurfaces();
  if(overlay==='address')input.focus();
  else if(overlay)btn('dismissTools').focus();
}
btn('backToPage').onclick=btn('dismissTools').onclick=()=>send('dismiss');
btn('lookup').onsubmit=e=>{
  e.preventDefault();
  const value=input.value.trim();
  if(value)chrome.webview.postMessage({action:'openAddress',value});
  else input.focus();
};
input.oninput=()=>btn('feedback').textContent='';
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&overlay&&!e.isComposing)send('dismiss');
});
let start;
document.onpointerdown=e=>{start=e.target.closest('main,#welcome')&&!e.target.closest('button,form')?[e.screenX,e.screenY]:null};
document.onpointermove=e=>{if(start && e.buttons===1 && Math.hypot(e.screenX-start[0],e.screenY-start[1])>3){start=null;send('drag')}};
document.ondblclick=e=>{if(e.target.closest('main')&&!e.target.closest('button'))send('zoom')};
let vpn={},pending=false,confirmAction=null;
function ask(text,label,yes){
  confirmAction=yes;
  btn('question').hidden=false;btn('settings').hidden=true;btn('switch').hidden=true;
  btn('questionText').textContent=text;btn('accept').textContent=label;
  btn('cancel').focus();
}
function dismiss(){
  confirmAction=null;
  btn('question').hidden=true;btn('settings').hidden=false;btn('switch').hidden=false;
}
btn('cancel').onclick=dismiss;
btn('accept').onclick=()=>{const action=confirmAction;dismiss();action?.()};
function feedback(op,reply){
  const message=reply.message||'';
  if(!reply.ok){
    if(reply.confirm){ask(message,'重新打开',()=>run(op,reply.payload,true));return}
    if(/已经添加/.test(message))return result('已经添加过这个订阅。点击「刷新」即可更新节点。',true);
    if(/网页任务/.test(message))return result(message,true);
    if(/超时|连不上|服务器|HTTP/.test(message))return result('Pinkie 没能连上订阅地址，看看链接有没有过期，或等一会儿再试吧。',true);
    if(op==='add')return result('Pinkie 没读到可用的节点。请复制完整的订阅链接或节点链接，再贴一次吧。',true);
    return result(({refresh:'Pinkie 没能更新订阅，原来的节点还在。',test:'Pinkie 这次没测出速度，稍后再试吧。',
      enable:'Pinkie 没能切换连接，先测测节点能不能用吧。'})[op]||'这一步没有完成，稍后再试一次吧。',true);
  }
  const offline=vpn.nodes?.find(n=>n.name===vpn.selected&&n.tested&&!n.delay);
  const count=vpn.nodes?.filter(n=>n.delay).length||0;
  result(({add:vpn.applied?'Pinkie 收好新节点啦，在下面选一个就能用。':'Pinkie 收好新节点啦。选好以后，点「开启节点」就能用。',
    select:offline?'这个节点刚才没连上，换一个试试吧。':vpn.applied?'Pinkie 已经换到这个节点啦。':'选好啦。点「开启节点」，Pinkie 才会用它打开网页。',
    refresh:'Pinkie 把订阅里的节点更新好啦。',remove:'Pinkie 已经移除了这份订阅。',auto:vpn.auto?'节点连不上时，Pinkie 会帮你换一个。':'好，今后只在你点选时换节点。',
    test:count?'Pinkie 测完啦，有 '+count+' 个节点能用。':'Pinkie 这次没连上任何节点，试试刷新订阅吧。'})[op]||'Pinkie 已经帮你改好啦。');
}
function result(message,error=false){
  btn('result').textContent=message;
  btn('result').classList.toggle('error',error);
}
function run(op,payload={},confirmed=false){
  if(pending)return;
  pending=true;
  result(op==='add'?'Pinkie 正在读你的节点链接…':op==='test'?'Pinkie 正在试哪条路更快…':'Pinkie 正在处理，稍等一下…');
  lockControls();
  chrome.webview.postMessage({action:'nodeOp',op,payload,confirmed});
}
function lockControls(){
  for(const b of document.querySelectorAll('#sheet button:not(#done),#source'))b.disabled=pending;
  btn('switch').disabled=pending||(!vpn.enabled&&(!vpn.coreAvailable||!vpn.nodes?.length));
  btn('test').disabled=pending||vpn.testing||!vpn.coreAvailable||!vpn.nodes?.length;
}
function row(label,actions){
  const item=document.createElement('div'),name=document.createElement('span');
  item.className='row';name.title=name.textContent=label;item.append(name);
  for(const [text,click,selected] of actions){
    const b=document.createElement('button');b.textContent=text;b.onclick=click;
    if(selected)b.className='selected';item.append(b);
  }
  return item;
}
function renderNodes(){
  const nodes=vpn.nodes||[];
  btn('switch').textContent=vpn.enabled?'改回直连':'开启节点';
  btn('auto').textContent=vpn.auto===false?'自动切换：关':'自动切换：开';
  btn('scope').textContent=vpn.coreAvailable===false?'Pinkie 可以先收好节点。要用它打开网页，还得装好带节点功能的完整版。':'节点仅用于 Pinkie Browser，不影响电脑和模型的连接。';
  btn('summary').textContent=nodes.length?nodes.length+' 个节点 · '+(vpn.applied?vpn.selected:'直连'):'暂无节点';
  btn('subscriptions').replaceChildren(...(vpn.subscriptions||[]).map(s=>{
    const actions=[];
    if(s.refreshable)actions.push(['刷新',()=>run('refresh',{id:s.id})]);
    actions.push(['删除',()=>ask('移除订阅「'+s.title+'」吗？其中的 '+s.count+' 个节点也会一起移除。','移除订阅',()=>run('remove',{id:s.id}))]);
    return row(s.title+' · '+s.count+' 个',actions);
  }));
  btn('nodes').replaceChildren(...nodes.map(n=>{
    const chosen=n.name===vpn.selected;
    return row(n.name+(n.delay?' · '+n.delay+' ms':n.tested?' · 超时':''),[
      [chosen?'已选':'选择',()=>run('select',{name:n.name}),chosen]]);
  }));
  lockControls();
}
btn('done').onclick=()=>send('done');
document.onkeydown=e=>{if(e.key==='Escape'&&!btn('sheet').hidden)confirmAction?dismiss():send('done')};
btn('importForm').onsubmit=e=>{
  e.preventDefault();const url=btn('source').value.trim();
  if(!url){result('把订阅链接或节点链接贴在这里，Pinkie 帮你导入。',true);btn('source').focus();return}
  run('add',{url});
};
btn('test').onclick=()=>run('test');
btn('switch').onclick=()=>run('enable',{on:!vpn.enabled});
btn('auto').onclick=()=>run('auto',{on:vpn.auto===false});
chrome.webview.addEventListener('message',({data:s})=>{
  if(s.type==='tools')return showTools(s);
  if(s.type==='error'){btn('feedback').textContent=s.text;input.focus();return}
  if(s.type==='focusQuery'){input.focus();return}
  if(s.type==='network'){
    btn('network').classList.toggle('on',s.applied);
    btn('network').title='导入与管理节点 · '+(s.applied?'已开启':'直连');
    const opening=btn('sheet').hidden&&s.open;
    document.querySelector('main').hidden=s.open;btn('sheet').hidden=!s.open;
    updateSurfaces();
    pending=s.pending;
    if(!s.open){dismiss();btn('source').value='';vpn={};return}
    vpn=s.state||{};renderNodes();
    if(opening){
      btn('sheet').scrollTop=0;
      result(pending?'Pinkie 还在处理，稍等一下…':'');
      btn('source').focus();
    }
    if(s.reply){
      if(s.reply.ok&&s.op==='add')btn('source').value='';
      feedback(s.op,s.reply);
    }
    return;
  }
  empty=!!s.empty;folded=!!s.folded;busy=!!s.busy;updateSurfaces();
  btn('pick').querySelector('span').textContent=(s.manual?'接管中 · ':s.paused?'已暂停 · ':'')+(s.failed?'页面加载失败':s.title);
  document.querySelector('i').style.background=s.manual?'#25bb85':s.paused?'#fa9f38':s.busy?'#f54b90':'#938893';
  btn('pick').title=s.engine+' · '+s.host+' · '+s.state;
  btn('pick').disabled=s.manual||s.empty;
  btn('take').hidden=s.folded;
  btn('take').textContent=s.empty?'打开':s.manual?'交还':s.failed?'重试':'接管';
  btn('take').title=s.empty?'打开网址':s.manual?'交还给 Pinkie':s.failed?'重试原网址':'放大并接管网页';
  btn('fold').hidden=s.manual;
  btn('pause').hidden=s.manual||s.empty;
  btn('pause').title=s.paused?'继续':'暂停';
  btn('pause').querySelector('svg').innerHTML=s.paused?'<path fill="currentColor" d="M7 5L18 12L7 19Z"/>':'<path d="M8 6V18 M16 6V18" stroke-width="3.6"/>';
  btn('fold').title=s.folded?'展开':'收起';
  btn('fold').style.transform=s.folded?'rotate(180deg)':'';
});
send('ready');
</script></html>""")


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
        self.overlay = ""
        self.overlay_tab = None
        self.nodes_open = self.node_pending = False
        self.inputs = queue.Queue(maxsize=128)
        threading.Thread(target=self.input_loop, daemon=True).start()
        form = self.form = w.Form()
        form.FormBorderStyle = getattr(w.FormBorderStyle, "None")
        art.set_icon(form)
        form.Text = "Pinkie Browser"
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
        core.Settings.IsPasswordAutosaveEnabled = False
        core.Settings.IsGeneralAutofillEnabled = False
        core.WebMessageReceived += self.message
        core.NavigateToString(TOOLBAR)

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
        (self.bar if self.nodes_open or not self.desk.tabs else self.content).Focus()
        self.form.Activate()
        self.timer.Start()

    def hide(self, _, event):
        event.Cancel = True
        if self.nodes_open:
            self.show_nodes(False)
        if self.overlay:
            self.close_tools()
        self.timer.Stop()
        self.form.Hide()
        if self.current() and self.current().desk.manual:
            self.desk.set_manual(self.current(), False, closing=True)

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
        expanded = self.nodes_open or bool(self.overlay) or (not self.desk.tabs and not self.folded)
        margin = px(3 if self.folded or manual or expanded else 11)
        self.bar.SetBounds(margin, margin, width-2*margin, height-2*margin if expanded else px(40))
        rounded(self.bar, px(20))
        self.content.Visible = not self.folded and not self.nodes_open and bool(self.desk.tabs)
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
        if self.overlay and (self.overlay_tab is not self.current() or
                             (self.overlay_tab and self.overlay_tab.desk.stopped)):
            self.close_tools()
        if not tabs:
            self.selected = ""
            self.clear_image()
            self.layout(False)
            self.form.Text = "Pinkie Browser"
            self.image.Visible = self.text.Visible = False
            self.bar.Visible = True
            if self.ready:
                self.bar.CoreWebView2.PostWebMessageAsJson(json.dumps(dict(
                    empty=True, title="Pinkie", folded=self.folded, engine="WebView2", host="", state="等待打开")))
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
        self.text.Visible = bool(self.manual_chrome()) and not (self.nodes_open or self.overlay)
        self.form.Text = "Pinkie Browser · " + (task.failed or tab.url or "后台网页")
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
        message = json.loads(args.WebMessageAsJson)
        action = message.get("action")
        if action == "ready":
            self.ready = True
            self.refresh()
            self.sync_nodes()
            return
        if self.nodes_open:
            if action == "done":
                self.show_nodes(False)
            elif action == "nodeOp":
                self.node_operation(message)
            return
        if action == "network":
            self.show_nodes(True)
            return
        if action == "nodeOp":
            return  # Node operations are accepted only in the open sheet.
        tab = self.current()
        task = tab.desk if tab else None
        self.hot_until = time.monotonic()+1
        if action == "dismiss":
            self.close_tools()
            self.refresh()
        elif action == "choice":
            self.choose(message, tab)
        elif action == "openAddress":
            if (not tab and not self.overlay) or (self.overlay == "address" and not (task and task.manual)):
                self.open_address(message.get("value"))
        elif action == "hide":
            self.form.Close()
        elif action == "drag":
            self.drag()
        elif action in ("more", "pick"):
            self.options(action, tab)
        elif self.overlay:
            return
        elif action == "take" and not task:
            self.bar.Focus()
            self.post({"type": "focusQuery"})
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
            self.desk.set_manual(tab, manual)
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

    def show_nodes(self, on):
        if on and self.overlay:
            self.close_tools()
        self.nodes_open = on
        if on:
            self.folded = False
        self.hot_until = time.monotonic()+2
        self.refresh()
        self.sync_nodes()
        (self.bar if on or not self.desk.tabs else self.content).Focus()

    def sync_nodes(self, op=None, reply=None):
        """Only the trusted toolbar gets display data, never a site's WebView."""
        if not self.ready:
            return
        state = self.desk.host.vpn_state
        self.bar.CoreWebView2.PostWebMessageAsJson(json.dumps({
            "type": "network", "applied": bool(state.get("applied")), "open": self.nodes_open,
            "pending": self.node_pending, "state": state if self.nodes_open else None,
            "op": op, "reply": reply,
        }))

    def node_operation(self, message):
        op = message.get("op")
        fields = {"add": ("url",), "refresh": ("id",), "remove": ("id",), "select": ("name",),
                  "test": (), "enable": ("on",), "auto": ("on",)}
        if self.node_pending or op not in fields:
            return
        payload = {k: message["payload"][k] for k in fields[op]}
        host = self.desk.host
        state = host.vpn_state
        last = op == "remove" and state.get("enabled") and len(state.get("subscriptions", [])) == 1
        if (op == "enable" or last) and self.desk.tabs:
            if any(t.desk.busy or t.desk.owner != "local-user" for t in self.desk.tabs.values()):
                self.sync_nodes(op, {"ok": False, "message": "还有网页任务正在运行。先结束任务，再切换连接吧。"})
                return
            if message.get("confirmed") is not True:
                self.sync_nodes(op, {"ok": False, "confirm": True, "payload": payload,
                                     "message": "切换连接将重新打开小窗。现在的网页会关闭，先保存好再继续吧。"})
                return
        self.node_pending = True

        def send():
            try:
                reply = host.upcall("vpn." + op, payload, timeout=180)
            except Exception:
                reply = {"ok": False, "message": "连接中断，请重试。"}

            def finish():
                self.node_pending = False
                self.sync_nodes(op, reply)
            host._on_ui(finish, wait=False)

        threading.Thread(target=send, name="browser-node-panel", daemon=True).start()

    def post(self, payload):
        if self.ready:
            self.bar.CoreWebView2.PostWebMessageAsJson(json.dumps(payload, ensure_ascii=False))

    def open_address(self, value):
        if not isinstance(value, str) or not value.strip():
            return
        try:
            self.desk.open_personal(address_url(value))
        except ValueError as error:
            self.post({"type": "error", "text": str(error)})
            return
        self.close_tools()
        self.refresh()

    def close_tools(self):
        self.overlay = ""
        self.overlay_tab = None
        self.post({"type": "tools", "view": ""})

    def options(self, kind, tab):
        if kind == "pick" and (not tab or tab.desk.manual):
            return
        if self.overlay == kind:
            self.close_tools()
            self.refresh()
            return
        self.overlay, self.overlay_tab = kind, tab
        self.folded = False
        self.refresh()
        data = {"type": "tools", "view": kind}
        if kind == "pick":
            data.update(heading="切换网页", items=[
                dict(op="pick", label=t.title[:80] or "新标签页", id=t.id, selected=t is tab)
                for t in self.desk.tabs.values()])
        elif kind == "more":
            items = [dict(op="pin", label="取消置顶" if self.pinned else "始终置顶"),
                     dict(op="network", label="导入与管理节点")]
            if not tab or not tab.desk.manual:
                items.extend([dict(op="address", label="打开网址"), dict(op="zoom", label="还原" if self.wide else "放大")])
            if tab:
                items.extend([dict(op="history", label="查看操作记录"), dict(op="stop", label="停止并关闭当前页")])
            data.update(heading="网页选项", items=items)
        elif kind == "history":
            data.update(heading="最近 60 步 · 仅查看", record="\n".join(tab.desk.history) or "暂无记录")
        self.post(data)
        self.bar.Focus()

    def choose(self, message, tab):
        # Never let a delayed menu click act on a different page.
        if not self.overlay or self.overlay_tab is not tab:
            return
        op = message.get("op")
        if self.overlay == "pick" and op == "pick" and tab and not tab.desk.manual:
            target = self.desk.tabs.get(str(message.get("id")))
            if target:
                self.selected = target.id
                self.clear_image()
        elif self.overlay == "more":
            if op == "pin":
                self.pinned = not self.pinned
                self.form.TopMost = self.pinned
            elif op == "network":
                self.show_nodes(True)
                return
            elif (op == "address" and not (tab and tab.desk.manual)) or (op == "history" and tab):
                self.options(op, tab)
                return
            elif op == "zoom" and not (tab and tab.desk.manual):
                self.wide = not self.wide
            elif op == "stop" and tab:
                self.close_tools()
                self.desk.remove(tab)
                return
        self.close_tools()
        self.refresh()

    def clear_image(self):
        old = self.image.Image
        self.image.Image = None
        if old is not None:
            old.Dispose()

    def tick(self, *_):
        if self.nodes_open or self.overlay:
            self.bar.Visible = True
            return
        tab = self.current()
        if not tab:
            return
        now = time.monotonic()
        p = self.form.PointToClient(self.w.Cursor.Position)
        if 0 <= p.X < self.form.Width and 0 <= p.Y <= self.bar.Bottom+16:
            self.hot_until = now+.35
        self.bar.Visible = bool(tab.desk.manual or tab.desk.paused or tab.desk.failed or self.folded
                                or now < self.hot_until)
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
                self.form.Text = "Pinkie Browser · " + tab.url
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
        if self.nodes_open or self.overlay:
            return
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

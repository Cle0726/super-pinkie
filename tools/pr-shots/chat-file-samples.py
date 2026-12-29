"""Generate original samples outside the repository. Requires Pillow, pillow-heif,
fontTools (brotli), PyMuPDF, imageio-ffmpeg, 7-Zip and optionally Windows Office
and pywin32 (--office on an idle test machine). No generators ship with the app.
"""
from pathlib import Path
import io, struct, subprocess, sys, tarfile, zipfile, zlib, json
from PIL import Image, ImageDraw
import pillow_heif, fitz, imageio_ffmpeg

root = Path(sys.argv[1]).resolve()
root.mkdir(parents=True, exist_ok=True)
def file(ext):
    return root / ("garden." + ext)

def pack(ext, items):
    with zipfile.ZipFile(file(ext), "w") as z:
        for name, data in items.items():
            z.writestr(name, data)

for ext, data in {
    "html": "<!doctype html><meta charset=utf-8><h1>Spring garden</h1><p>Three sunflowers</p>",
    "txt": "春日花园\n三月种下三株向日葵。",
    "md": "# 春日花园\n\n- 播种\n- 浇水\n- 记录花期",
    "rtf": r"{\rtf1\ansi Spring garden\par Three sunflowers}",
    "csv": "Flower,Count\nSunflower,3", "tsv": "Flower\tCount\nSunflower\t3",
    "json": '{"flower": "sunflower", "count": 3}', "xml": "<garden><flower>sunflower</flower></garden>",
    "yaml": "flower: sunflower\ncount: 3", "log": "09:15 INFO  Watered three sunflowers",
    "py": "for day in range(7):\n    print('garden', day)", "js": "const flowers = ['sunflower'];",
    "ts": "const flowers: string[] = ['sunflower'];", "sql": "SELECT name FROM flowers WHERE count > 2;",
    "cpp": 'int main() { return 3; }', "java": "class Garden { int count = 3; }",
    "go": "package main\nfunc main() { println(3) }", "rs": 'fn main() { println!("Spring"); }',
    "sh": "echo Spring", "css": ".flower { color: green; }",
    "diff": "--- a/garden\n+++ b/garden\n@@ -1 +1 @@\n-1 flower\n+3 flowers",
    "ipynb": json.dumps({"nbformat":4,"nbformat_minor":5,"metadata":{},"cells":[{"cell_type":"code","id":"sun","source":["print('Spring')"],"outputs":[],"execution_count":None,"metadata":{}}]}),
    "mmd": "flowchart LR\n  A[Seed] --> B[Water] --> C[Flower]",
    "mindmap": "mindmap\n  root((Garden))\n    Water\n    Sunshine",
    "mm": '<map version="1.0.1"><node TEXT="Garden"><node TEXT="Sunflowers"/></node></map>',
    "drawio": '<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="Spring garden" vertex="1" parent="1"/></root></mxGraphModel></diagram></mxfile>',
    "svg": '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="140"><rect width="200" height="140" fill="#426f50"/><circle fill="gold" cx="90" cy="70" r="40"/></svg>',
    "eml": "From: Robin <robin@example.org>\r\nSubject: Spring\r\nContent-Type: text/html\r\n\r\n<h1>Garden day</h1><script>bad()</script><img src='https://example.invalid/track'><p>Bring seeds.</p>",
    "ics": "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:Garden day\nDTSTART:20270412T100000Z\nEND:VEVENT\nEND:VCALENDAR",
    "vcf": "BEGIN:VCARD\nVERSION:3.0\nFN:Robin Green\nEMAIL:robin@example.org\nEND:VCARD",
    "srt": "1\n00:00:00,000 --> 00:00:01,500\nSpring garden\n",
    "vtt": "WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nSpring garden\n",
    "obj": "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 3 4\nf 2 3 4\nf 1 2 4\n",
    "stl": "solid garden\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid garden",
}.items():
    file(ext).write_bytes(data.encode())
vertices = struct.pack("<9f",0,0,0,1,0,0,0,1,0)
scene = {"asset":{"version":"2.0"},"buffers":[{"byteLength":36}],"bufferViews":[{"buffer":0,"byteLength":36}],"accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[1,1,0]}],"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],"nodes":[{"mesh":0}],"scenes":[{"nodes":[0]}],"scene":0}
desc=json.dumps(scene).encode()
desc+=b" "*(-len(desc)%4)
file("glb").write_bytes(struct.pack("<4sIII4s",b"glTF",2,28+len(desc)+36,len(desc),b"JSON")+desc+struct.pack("<I4s",36,b"BIN\0")+vertices)
garden=Image.new("RGB",(160,120),"#dcecd2")
brush=ImageDraw.Draw(garden)
for x,y in [(44,55),(80,33),(115,60)]:
    brush.line((x,y,x,110),fill="#477445",width=4)
    brush.ellipse((x-17,y-17,x+17,y+17),fill="#ecac24")
    brush.ellipse((x-8,y-8,x+8,y+8),fill="#774329")
pillow_heif.register_heif_opener()
for ext in ["png","jpg","webp","bmp","avif","ico","heic","tiff"]:
    garden.save(file(ext))
garden.save(file("gif"),save_all=True,append_images=[garden.transpose(Image.Transpose.FLIP_LEFT_RIGHT)],duration=450,loop=0)
file("psd").write_bytes(struct.pack(">4sH6xHIIHH14x",b"8BPS",1,3,120,160,8,3)+b"".join(channel.tobytes() for channel in garden.split()))
# A header plus a thumbnail exercises extraction, not a complete CAD drawing.
file("dwg").write_bytes(b"AC1027"+bytes(128)+file("png").read_bytes())
pack("sketch",{"previews/preview.png":file("png").read_bytes(),"document.json":"{}"})
pack("xmind",{"content.json":'[{"rootTopic":{"title":"Garden","children":{"attached":[{"title":"Water"},{"title":"Sun"}]}}}]'})
book=fitz.open()
page=book.new_page(width=360,height=300)
page.insert_text((45,55),"Spring garden",fontsize=24)
page.insert_image(fitz.Rect(45,85,245,235),filename=str(file("png")))
book.save(file("pdf"))
file("ai").write_bytes(file("pdf").read_bytes())  # PDF-compatible part only
for ext,kind,body in [("odt","text","<text:p>Spring garden</text:p>"),("ods","spreadsheet","<table:table><table:table-row><table:table-cell><text:p>Sunflowers 3</text:p></table:table-cell></table:table-row></table:table>"),("odp","presentation","<draw:page><draw:frame><draw:text-box><text:p>Sunflowers</text:p></draw:text-box></draw:frame></draw:page>")]:
    ns=" ".join(f'xmlns:{n}="urn:oasis:names:tc:opendocument:xmlns:{n}:1.0"' for n in ("office","text","table","draw"))
    pack(ext,{"mimetype":"application/vnd.oasis.opendocument."+kind,"content.xml":f'<office:document-content {ns}><office:body><office:{kind}>{body}</office:{kind}></office:body></office:document-content>'})
pack("epub",{"mimetype":"application/epub+zip","META-INF/container.xml":'<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',"content.opf":'<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata/><manifest><item id="p" href="p.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="p"/></spine></package>',"p.xhtml":'<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Spring garden</h1><p>Three flowers.</p></body></html>'})
pack("ofd",{"OFD.xml":"<OFD/>","Doc_0/Pages/Page_0/Content.xml":'<Page><TextCode>Spring garden</TextCode></Page>'})
pack("zip",{"garden.txt":file("txt").read_bytes(),"picture.png":file("png").read_bytes()})
with tarfile.open(file("tar.gz"),"w:gz",format=tarfile.USTAR_FORMAT) as z:
    z.add(file("txt"),"garden.txt")
subprocess.run([r"C:\Program Files\7-Zip\7z.exe","a","garden.7z","garden.txt"],cwd=root,stdout=subprocess.DEVNULL,check=True)
def header(k,flags,body):
    block=struct.pack("<BHH",k,flags,7+len(body))+body
    return struct.pack("<H",zlib.crc32(block)&65535)+block
data=file("txt").read_bytes()
body=struct.pack("<IIBIIBBHI",len(data),len(data),2,zlib.crc32(data),0,20,48,10,32)+b"garden.txt"
file("rar").write_bytes(b"Rar!\x1a\x07\x00"+header(115,0,bytes(6))+header(116,32768,body)+data+header(123,16384,b""))
for ext in "mp4 webm mov mkv avi mp3 wav m4a flac ogg aac".split():
    video=ext in ("mp4","webm","mov","mkv","avi")
    inp=["-loop","1","-i",str(file("png")),"-r","8","-pix_fmt","yuv420p","-c:v","libvpx" if ext in ("webm","mkv") else "mjpeg" if ext=="avi" else "libx264"] if video else ["-f","lavfi","-i","sine=frequency=440:sample_rate=44100"]
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-v","error","-y",*inp,"-threads","1","-t","2",str(file(ext))],check=True)
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
for ttf in (True,False):
    font=FontBuilder(1000,isTTF=ttf)
    font.setupGlyphOrder([".notdef","A"])
    font.setupCharacterMap({65:"A"})
    glyphs={}
    for name in (".notdef","A"):
        pen=TTGlyphPen(None) if ttf else T2CharStringPen(700,None)
        if name=="A":
            pen.moveTo((40,0));pen.lineTo((350,780));pen.lineTo((660,0));pen.lineTo((350,320));pen.closePath()
        glyphs[name]=pen.glyph() if ttf else pen.getCharString()
    if ttf: font.setupGlyf(glyphs)
    else: font.setupCFF("Garden",{},glyphs,{})
    font.setupHorizontalMetrics({n:(700,40) for n in glyphs})
    font.setupHorizontalHeader(ascent=850,descent=-150)
    font.setupNameTable({"familyName":"Garden","styleName":"Regular"})
    font.setupOS2();font.setupPost()
    font.save(file("ttf" if ttf else "otf"))
    if ttf:
        for ext in ("woff","woff2"):
            font.font.flavor=ext
            font.save(file(ext))
if "--office" in sys.argv:
    from win32com.client import DispatchEx
    for kind in ("Word","Excel","PowerPoint"):
        office=DispatchEx(kind+".Application")
        doc=None
        try:
            if kind=="Word":
                doc=office.Documents.Add()
                doc.Content.Text="Spring garden"
                doc.SaveAs2(str(file("docx")),16)
                doc.SaveAs2(str(file("doc")),0)
            elif kind=="Excel":
                office.DisplayAlerts=False
                doc=office.Workbooks.Add()
                doc.Worksheets(1).Cells(1,1).Value="Spring garden"
                doc.SaveAs(str(file("xlsx")),51)
                doc.SaveAs(str(file("xls")),56)
            else:
                doc=office.Presentations.Add(0)
                doc.Slides.Add(1,1).Shapes.Title.TextFrame.TextRange.Text="Spring garden"
                doc.SaveAs(str(file("pptx")),24)
                doc.SaveAs(str(file("ppt")),1)
        finally:
            if doc: doc.Close()
            office.Quit()
    # Exercise WPS fallback with Office-compatible streams, not WPS-native originals.
    for ext,src in (("wps","doc"),("et","xls"),("dps","ppt")):
        file(ext).write_bytes(file(src).read_bytes())
    import pythoncom
    from win32com.storagecon import STGM_CREATE, STGM_READWRITE, STGM_SHARE_EXCLUSIVE
    flags=STGM_CREATE|STGM_READWRITE|STGM_SHARE_EXCLUSIVE
    mail=pythoncom.StgCreateDocfile(str(file("msg")),flags,0)
    for name,body in (("0037","Spring garden"),("1000","Three sunflowers")):
        stream=mail.CreateStream("__substg1.0_"+name+"001F",flags,0,0)
        stream.Write(body.encode("utf-16-le"))
        stream.Commit(0)
        stream=None
    mail.Commit(0)
    mail=None
for f in root.glob("garden.*"):
    f.with_name(f.name.replace("garden.","broken.")).write_bytes(b"\0\xffbroken")
print(len(list(root.glob("garden.*"))),"sample pairs")

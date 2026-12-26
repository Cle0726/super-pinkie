// A passive Windows HUD. Only numeric agent positions arrive through stdin.
// The display process owns no input hooks and cannot send keyboard/mouse events.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Diagnostics;
using System.Collections.Concurrent;
using System.Collections.Generic;

public sealed class PinkieHalo {
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr mode);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w,IntPtr after,int x,int y,int width,int height,int flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr w,int mode);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr w,IntPtr dst,ref Point pos,ref Size size,IntPtr src,ref Point zero,uint key,ref Blend blend,int flags);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr h);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr h,IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point pt,uint flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m,int mode,out uint x,out uint y);
    [StructLayout(LayoutKind.Sequential,Pack=1)] struct Blend {public byte op,flags,alpha,format;}

    // Only four narrow strips, a pill and a sprite, never a full-desktop refresh per frame.
    sealed class Surface : NativeWindow, IDisposable {
        IntPtr dc, image, original;
        public Point position;
        Size size;
        int alpha = -1;
        public Surface(int x,int y,Bitmap data) {
            position = new Point(x,y);
            // WS_POPUP, WS_EX_NOACTIVATE | LAYERED | TRANSPARENT | TOOLWINDOW | TOPMOST
            CreateHandle(new CreateParams { Caption="Pinkie • 操作提示", Style=unchecked((int)0x80000000), ExStyle=0x080800A8 });
            dc=CreateCompatibleDC(IntPtr.Zero);
            Set(data);
        }
        public void Set(Bitmap data) {
            using(data) {
                size=data.Size;
                var next=data.GetHbitmap(Color.FromArgb(0));
                var old=SelectObject(dc,next);
                if(image==IntPtr.Zero) original=old;
                else DeleteObject(image);
                image=next;
                alpha=-1;
            }
        }
        public void Draw(double opacity) {
            int value=(int)Math.Round(255*Clamp(opacity));
            if(alpha==value)return;
            alpha=value;
            if(value==0) { ShowWindow(Handle,0);return; }
            var blend=new Blend {alpha=(byte)value,format=1};
            var origin=Point.Empty;
            if(!UpdateLayeredWindow(Handle,IntPtr.Zero,ref position,ref size,dc,ref origin,0,ref blend,2))
                throw new InvalidOperationException("layer");
            SetWindowPos(Handle,new IntPtr(-1),0,0,0,0,0x0053); // show, no move/resize/focus
        }
        public void Dispose() {
            DestroyHandle();
            SelectObject(dc,original); DeleteObject(image); DeleteDC(dc);
        }
    }

    static double Clamp(double n) {return Math.Max(0,Math.Min(1,n));}
    static GraphicsPath Pill(float x,float y,float w,float h) {
        var path=new GraphicsPath();
        path.AddArc(x,y,h,h,90,180);
        path.AddArc(x+w-h,y,h,h,270,180);
        path.CloseFigure(); return path;
    }
    static Bitmap Blank(int w,int h) {return new Bitmap(w,h,PixelFormat.Format32bppPArgb);}
    static Graphics Art(Bitmap surface, float scale) {
        var g=Graphics.FromImage(surface);
        g.SmoothingMode=SmoothingMode.AntiAlias;
        g.InterpolationMode=InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode=PixelOffsetMode.HighQuality;
        g.ScaleTransform(scale,scale);
        return g;
    }
    // Only the bundled engraving: absolute M/L/C/Q/Z paths, round strokes and solid fills.
    // Parse on monitor/DPI changes, never in the pointer animation loop.
    static readonly System.Globalization.CultureInfo Invariant=System.Globalization.CultureInfo.InvariantCulture;
    static void Trace(GraphicsPath path,string data) {
        var values=System.Text.RegularExpressions.Regex.Matches(data,@"[A-Za-z]|-?\d+(?:\.\d+)?");
        int i=0;
        Func<float> number=()=>float.Parse(values[i++].Value,Invariant);
        Func<PointF> next=()=>new PointF(number(),number());
        PointF a=PointF.Empty;
        while(i<values.Count) {
            switch(values[i++].Value) {
                case "M": path.StartFigure();a=next();break;
                case "Z": path.CloseFigure();break;
                case "L": {
                    var b=next();path.AddLine(a,b);a=b;break;
                }
                case "C": {
                    var b=next();var c=next();var end=next();
                    path.AddBezier(a,b,c,end);a=end;break;
                }
                case "Q": {
                    var b=next();var end=next();
                    path.AddBezier(a,new PointF((a.X+2*b.X)/3,(a.Y+2*b.Y)/3),
                        new PointF((end.X+2*b.X)/3,(end.Y+2*b.Y)/3),end);
                    a=end;break;
                }
                default: throw new FormatException("Unsupported engraving path");
            }
        }
    }
    static double Ease(double n) {
        var u=Clamp(n);
        return u*u*(3-2*u);
    }
    // Mobile PinkieInk artwork and clock. Only the display ink changes for dark glass.
    static Color NightInk(string value) {
        switch(value) {
            case "#842744": return Color.FromArgb(255,212,218);
            case "#a83e60": case "#832344": return Color.FromArgb(255,166,197);
            case "#b48854": case "#a07642": return Color.FromArgb(255,218,160);
            case "#c27682": return Color.FromArgb(229,131,166);
            case "#302032": return Color.FromArgb(255,245,227);
            case "#407895": return Color.FromArgb(173,228,244);
            default: return ColorTranslator.FromHtml(value);
        }
    }
    // Cache original curves for the finished plate and cumulative distances for
    // the moving nib. A new subpath does not draw or consume any travel time.
    sealed class Etch : IDisposable {
        readonly GraphicsPath path=new GraphicsPath(FillMode.Winding);
        readonly PointF[] points;
        readonly float[] lengths;
        readonly Pen pen;
        readonly Color fill;
        readonly int start,duration;
        public int End { get { return start+duration; } }
        public Etch(System.Xml.XmlReader row) {
            start=int.Parse(row["data-t"],Invariant);
            duration=int.Parse(row["data-d"],Invariant);
            Trace(path,row["d"]);
            // Optical weight for main contours on dark glass; keep the fine hatching light.
            float width=float.Parse(row["stroke-width"],Invariant);
            pen=new Pen(NightInk(row["stroke"]),width>=4?width*1.7f:width);
            pen.LineJoin=LineJoin.Round;
            pen.StartCap=pen.EndCap=LineCap.Round;
            fill=row["fill"]=="none"? Color.Empty:ColorTranslator.FromHtml(row["fill"]);
            using(var flat=(GraphicsPath)path.Clone()) {
                flat.Flatten(null,1f);
                points=flat.PathPoints;
                var types=flat.PathTypes;
                lengths=new float[points.Length];
                for(int i=1;i<points.Length;i++) {
                    lengths[i]=lengths[i-1];
                    if((types[i]&7)==0) continue;
                    float dx=points[i].X-points[i-1].X,dy=points[i].Y-points[i-1].Y;
                    lengths[i]+=(float)Math.Sqrt(dx*dx+dy*dy);
                }
            }
        }
        public void Draw(Graphics g,double ms) {
            double p=Clamp((ms-start)/duration);
            if(p<=0)return;
            if(p>=1)g.DrawPath(pen,path);
            else using(var prefix=new GraphicsPath()) {
                float limit=(float)((.45*p+.55*Ease(p))*lengths[lengths.Length-1]);
                for(int i=1;i<points.Length && lengths[i-1]<limit;i++) {
                    if(lengths[i]==lengths[i-1]) { prefix.StartFigure();continue; }
                    var a=points[i-1];var b=points[i];
                    float u=Math.Min(1,(limit-lengths[i-1])/(lengths[i]-lengths[i-1]));
                    prefix.AddLine(a.X,a.Y,a.X+(b.X-a.X)*u,a.Y+(b.Y-a.Y)*u);
                }
                if(prefix.PointCount>0)g.DrawPath(pen,prefix);
            }
            if(!fill.IsEmpty && p>.35)
                using(var brush=new SolidBrush(Color.FromArgb((int)Math.Round(255*Ease((p-.35)/.65)),fill))) g.FillPath(brush,path);
        }
        public void Dispose() {pen.Dispose();path.Dispose();}
    }
    static readonly List<Etch> score=new List<Etch>();
    static int inkEnd;
    static Bitmap colour;
    const int RevealAt=1070, RevealDuration=742, SparkAt=1650, SparkEnd=2125;
    static void LoadScore() {
        using(var svg=System.Xml.XmlReader.Create(new System.IO.StringReader(signature))) {
            while(svg.ReadToFollowing("path")) {
                var line=new Etch(svg);
                score.Add(line);
                inkEnd=Math.Max(inkEnd,line.End);
            }
        }
    }
    static void DrawSignature(Graphics g,float scale,double ms) {
        if(score.Count==0) LoadScore();
        // Render small hairlines above GDI+'s one-pixel minimum, then fit the
        // entire phone canvas (including the surrounding ornament) at 34 DIPs.
        const float size=34f/1402f;
        const int factor=2;
        float zoom=size*scale*factor;
        var bounds=new RectangleF(0,0,1122*zoom,1402*zoom);
        using(var plate=Blank((int)Math.Ceiling(bounds.Width),(int)Math.Ceiling(bounds.Height))) {
            using(var drawing=Art(plate,zoom)) {
                // Match Copperplate.picture: replace the linework, including the
                // transparent space between the ornaments, with the colour plate.
                double wash=Ease((ms-RevealAt)/RevealDuration);
                int edge=(int)Math.Round(wash*plate.Height);
                if(wash<1) {
                    var saved=drawing.Save();
                    drawing.SetClip(new RectangleF(0,edge/zoom,1122,1402));
                    foreach(var line in score)line.Draw(drawing,ms);
                    drawing.Restore(saved);
                }
                if(wash>0) {
                    var saved=drawing.Save();
                    if(wash<1)drawing.SetClip(new RectangleF(0,0,1122,edge/zoom));
                    drawing.DrawImage(colour,new RectangleF(0,0,1122,1402));
                    drawing.Restore(saved);
                    if(ms>SparkAt && ms<SparkEnd) {
                        float r=(float)(31*Math.Sin(Math.PI*(ms-SparkAt)/(SparkEnd-SparkAt)));
                        drawing.FillEllipse(Brushes.White,546,984-r,8,2*r);
                        drawing.FillEllipse(Brushes.White,550-r,980,2*r,8);
                    }
                }
            }
            g.DrawImage(plate,new RectangleF(24,11,1122*size,34),bounds,GraphicsUnit.Pixel);
        }
    }
    static Bitmap Ribbon(float scale,double ms=Double.MaxValue) {
        var image=Blank((int)(236*scale),(int)(64*scale));
        using(var g=Art(image,scale)) {
            for(int j=8;j>0;j--) using(var s=new SolidBrush(Color.FromArgb(5,52,10,45)))
              using(var shadow=Pill(13-j,12-j,210+j*2,40+j*2)) g.FillPath(s,shadow);
            using(var shape=Pill(13,8,210,40))
            using(var glass=new LinearGradientBrush(new Point(10,6),new Point(215,61),Color.FromArgb(240,80,41,69),Color.FromArgb(241,39,34,56)))
            using(var rim=new Pen(Color.FromArgb(164,255,225,211),1)) {
                g.FillPath(glass,shape);
                g.DrawPath(rim,shape);
            }
            g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            using(var font=new Font("Microsoft YaHei UI",14,FontStyle.Regular,GraphicsUnit.Pixel))
            using(var fmt=new StringFormat { Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center })
                g.DrawString("碧琪正在使用电脑",font,Brushes.White,new RectangleF(49,7,142,40),fmt);
            DrawSignature(g,scale,ms);
            using(var dot=new SolidBrush(Color.FromArgb(255,143,186)))g.FillEllipse(dot,196,25,6,6);
        }
        return image;
    }
    const int HaloDepth=38;
    const float PointerSize=36f;
    static Bitmap Edge(int length,int depth,int side) {
        bool vertical=side>=2;
        var b=Blank(vertical?depth:length,vertical?length:depth);
        using(var g=Graphics.FromImage(b)) {
            var rect=new Rectangle(0,0,b.Width,b.Height);
            using(var grad=new LinearGradientBrush(rect,Color.White,Color.White,vertical?0f:90f)) {
                var c=side==0 || side==2 ? Color.FromArgb(246,108,160) : Color.FromArgb(167,149,243);
                if(side==1)c=Color.FromArgb(253,162,113);
                // A bright core, a longer soft shoulder and a transparent tail.
                var colors=new[]{Color.FromArgb(203,c),Color.FromArgb(142,c),Color.FromArgb(86,c),
                    Color.FromArgb(42,c),Color.FromArgb(15,c),Color.FromArgb(3,c),Color.FromArgb(0,c)};
                float[] stops={0,.08f,.21f,.40f,.62f,.84f,1};
                if(side%2==1) {
                    Array.Reverse(colors); Array.Reverse(stops);
                    for(int i=0;i<stops.Length;i++)stops[i]=1-stops[i];
                }
                grad.InterpolationColors=new ColorBlend {Colors=colors,Positions=stops};
                g.FillRectangle(grad,rect);
            }
            using(var band=new LinearGradientBrush(rect,Color.White,Color.White,vertical?90f:0f)) {
                band.InterpolationColors=new ColorBlend{Colors=new[]{Color.FromArgb(248,255,178,113),Color.FromArgb(222,255,100,175),Color.FromArgb(216,180,158,253),Color.FromArgb(235,255,198,138)},Positions=new[]{0f,0.3f,0.73f,1f}};
                int pos=side%2==1?depth-2:0;
                g.FillRectangle(band,vertical?new Rectangle(pos,0,2,length):new Rectangle(0,pos,length,2));
            }
        }
        return b;
    }

    static string signature;
    Bitmap arrow;
    float scale=1;
    Rectangle screen;
    List<Surface> border=new List<Surface>();
    Surface tip,banner;
    bool writing;
    int homeY;
    readonly bool animate=SystemInformation.IsMenuAnimationEnabled && !SystemInformation.HighContrast;
    bool located,active,held,releasing;
    string gesture="";
    double fromX,fromY,x,y;
    long began,last,motion,effect,releaseAt,pointerAt;
    int glide;
    readonly Stopwatch watch=Stopwatch.StartNew();
    readonly ConcurrentQueue<string> inbox=new ConcurrentQueue<string>();
    readonly Timer timer=new Timer();
    volatile bool quit;
    static float ScaleAt(Point p) {
        uint dx,dy;
        try { if(GetDpiForMonitor(MonitorFromPoint(p,2),0,out dx,out dy)==0)return Math.Max(1,Math.Min(4,dx/96f)); } catch {}
        return 1;
    }
    void MonitorAt(Point pt) {
        var next=Screen.FromPoint(pt).Bounds;
        if(next==screen && border.Count!=0)return;
        CloseLayers(); screen=next;
        scale=ScaleAt(pt);
        int d=(int)(HaloDepth*scale);
        for(int side=0;side<4;side++) {
            var img=Edge(side<2?screen.Width:screen.Height,d,side);
            border.Add(new Surface(side==3?screen.Right-d:screen.X,side==1?screen.Bottom-d:screen.Y,img));
        }
        var badge=Ribbon(scale,animate?0:Double.MaxValue);
        homeY=screen.Y+(int)(6*scale);
        banner=new Surface(screen.X+(screen.Width-badge.Width)/2,homeY,badge);
        border.Add(banner);
        writing=animate;
    }
    void CloseLayers() {
        foreach(var layer in border)layer.Dispose();
        banner=null;writing=false;
        border.Clear();if(tip!=null)tip.Dispose();tip=null;located=false;
        drawn=-1;pointerAt=0;effect=0;motion=0;glide=0;
    }
    // Build the lit face and its contact shadow once. The small pad lets the
    // reflection fall beyond the silhouette without shifting the input tip.
    const int Pad=16, Face=144;
    static Bitmap GlassArrow(string png) {
        var glass=Blank(Face+2*Pad,Face+2*Pad);
        using(var source=new Bitmap(png))
        using(var face=Blank(Face,Face)) {
            using(var g=Art(face,1))g.DrawImage(source,new Rectangle(0,0,Face,Face));
            using(var g=Art(glass,1))
            using(var tint=new ImageAttributes()) {
                var rect=new Rectangle(Pad,Pad,Face,Face);
                var matrix=new ColorMatrix();
                matrix.Matrix00=matrix.Matrix11=matrix.Matrix22=0;
                matrix.Matrix40=.24f; matrix.Matrix41=.02f; matrix.Matrix42=.16f;
                matrix.Matrix33=.041f;
                tint.SetColorMatrix(matrix);
                for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++) {
                    if(x*x+y*y>5)continue;
                    rect.X=Pad+3+x*3; rect.Y=Pad+9+y*3;
                    g.DrawImage(face,rect,0,0,Face,Face,GraphicsUnit.Pixel,tint);
                }
                // A dark berry underside beneath the pink enamel.
                matrix.Matrix40=.60f;matrix.Matrix42=.28f;matrix.Matrix33=.85f;
                tint.SetColorMatrix(matrix);
                for(int j=5;j>0;j-=2) {
                    rect.X=Pad; rect.Y=Pad+j;
                    g.DrawImage(face,rect,0,0,Face,Face,GraphicsUnit.Pixel,tint);
                }
                g.DrawImageUnscaled(face,Pad,Pad);
                g.TranslateTransform(Pad,Pad);
                using(var shine=new SolidBrush(Color.FromArgb(207,255,249,255))) {
                    var saved=g.Save();
                    g.TranslateTransform(45,41);g.RotateTransform(32);
                    g.FillEllipse(shine,-15,-2.8f,30,5.6f);
                    g.Restore(saved);
                    g.FillEllipse(shine,60,49,4.6f,4.6f);
                    g.FillEllipse(shine,116,54,7,4);
                }
            }
        }
        return glass;
    }
    Bitmap Sprite(double t) {
        int size=(int)Math.Ceiling(132*scale);
        var image=Blank(size,size);
        using(var g=Art(image,scale)) {
            g.TranslateTransform(62,62);
            bool tap=gesture=="click";
            bool slide=gesture=="scroll" || gesture=="up" || gesture=="down" || gesture=="drag";
            double progress=Clamp(t/420);
            if(t>=0 && progress<1 && (tap || slide)) {
                float r=(float)(9+26*(1-Math.Pow(1-progress,3)));
                int a=(int)(214*(1-progress));
                using(var line=new Pen(Color.FromArgb(a,240,67,145),1.8f))
                using(var rim=new Pen(Color.FromArgb(a,255,250,240),1f)) {
                    if(tap){
                        g.DrawEllipse(line,-r,-r,2*r,2*r);
                        g.DrawEllipse(rim,1-r,1-r,2*r-2,2*r-2);
                    } else {
                        line.StartCap=LineCap.Round;line.EndCap=LineCap.Round;
                        int dir=gesture=="up"?-1:1;
                        for(int j=0;j<2;j++){
                            float ny=(float)(dir*(18*progress-5-7*j));
                            var points=new[]{new PointF(-24,ny),new PointF(-18,ny+dir*5),new PointF(-12,ny)};
                            g.DrawLines(rim,points);
                            g.DrawLines(line,points);
                        }
                    }
                }
            }
            double press=animate && tap && t>=0 && t<280 ? Math.Sin(Math.PI*t/140)*Math.Exp(-t/130) : 0;
            float w=(float)(PointerSize*(1+.065*press)),h=(float)(PointerSize*(1-.16*press));
            float inset=Pad/(float)Face;
            g.DrawImage(arrow,new RectangleF(-w*(.046f+inset),-h*(.046f+inset),
                w*(1+2*inset),h*(1+2*inset)));
        }
        return image;
    }
    double Fraction(long now) {
        if(glide==0)return 1;
        double u=Clamp((now-motion)/(double)glide);
        return 1-Math.Pow(1-u,3);
    }
    void Handle(string text,long now) {
        var parts=text.Split(' ');
        if(text=="stop") { active=false; held=false; releasing=false; CloseLayers(); return; }
        if(text=="release") {
            held=false;
            if(active && !releasing) { releasing=true; releaseAt=now; }
            return;
        }
        if(text=="hold") {
            held=true; releasing=false;
            if(!active) {
                active=true;
                MonitorAt(Screen.PrimaryScreen.Bounds.Location);
                began=now=watch.ElapsedMilliseconds;
            }
            last=now;
            return;
        }
        releasing=false;
        if(!active) {
            active=true;
            MonitorAt(Screen.PrimaryScreen.Bounds.Location);
            began=now=watch.ElapsedMilliseconds;
        }
        last=now;
        int px,py;
        if(parts.Length!=3 || !Int32.TryParse(parts[1],out px) || !Int32.TryParse(parts[2],out py))return;
        var pt=new Point(px,py);
        if(!Screen.FromPoint(pt).Bounds.Contains(pt))return;
        MonitorAt(pt);
        if(held && animate && located && now-Math.Max(pointerAt,effect+430)>1980) located=false;
        var k=Fraction(now);
        fromX=located?fromX+(x-fromX)*k:px;
        fromY=located?fromY+(y-fromY)*k:py;
        x=px;y=py;motion=now;pointerAt=now;
        var distance=Math.Sqrt(Math.Pow(x-fromX,2)+Math.Pow(y-fromY,2));
        glide=animate && located && distance>2 ? (int)Math.Min(174,35+distance/6) : 0;
        located=true;gesture=parts[0];effect=motion+glide;
    }
    internal static double ComputeAlpha(bool anim,bool isHeld,bool isReleasing,long startMs,long lastMs,long relMs,long now,out long fadeStart,out double enter,out double leave,out bool expired) {
        var elapsed=now-startMs;
        enter=anim?Ease((elapsed+20)/220.0):1;
        leave=0;
        fadeStart=Int64.MaxValue;
        expired=false;
        if(!isHeld) {
            if(!anim && isReleasing) { expired=true; return 0; }
            fadeStart=isReleasing?relMs:(anim?Math.Max(startMs+2350,lastMs+850):lastMs+1230);
            if(now>=fadeStart+380) { expired=true; return 0; }
            leave=anim?Ease((now-fadeStart)/380.0):0;
        }
        return enter*(1-leave);
    }
    long drawn=-1;
    void Tick(object sender,EventArgs args) {
        if(quit){timer.Stop();CloseLayers();Application.ExitThread();return;}
        string input;
        while(inbox.TryDequeue(out input)) Handle(input,watch.ElapsedMilliseconds);
        if(!active){timer.Interval=55;return;}
        var now=watch.ElapsedMilliseconds;
        var age=now-last;
        var elapsed=now-began;
        long fadeAt; double enter,leave; bool expired;
        double alpha=ComputeAlpha(animate,held,releasing,began,last,releaseAt,now,out fadeAt,out enter,out leave,out expired);
        if(expired){active=false;releasing=false;CloseLayers();timer.Interval=55;return;}
        if(writing) {
            banner.Set(Ribbon(scale,elapsed));
            writing=elapsed<Math.Max(inkEnd,SparkEnd);
        }
        var pos=banner.position;
        pos.Y=homeY-(int)Math.Round(5*scale*(1-enter+leave));
        banner.position=pos;
        foreach(var layer in border)layer.Draw(alpha);
        bool tipAnimating=false;
        if(located) {
            double u=Fraction(now);
            if(tip==null || drawn<=effect+430) {
                var sprite=Sprite(now-effect);
                if(tip==null)tip=new Surface(0,0,sprite);else tip.Set(sprite);
                tip.position=new Point((int)Math.Round(fromX+(x-fromX)*u-62*scale),(int)Math.Round(fromY+(y-fromY)*u-62*scale));
                drawn=now;
                tipAnimating=true;
            }
            double tipAlpha=alpha;
            if(held && animate) {
                long idlePtr=now-Math.Max(pointerAt,effect+430);
                if(idlePtr>1600) {
                    double ptrFade=Ease((idlePtr-1600)/380.0);
                    tipAlpha=alpha*(1-ptrFade);
                    if(ptrFade<1)tipAnimating=true;
                }
            }
            tip.Draw(tipAlpha);
        }
        timer.Interval=writing || tipAnimating || age<650 || (!held && now>=fadeAt-55) ? 15 : 52;
    }
    public static void Run(string png) {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
        var hud=new PinkieHalo();
        signature=System.IO.File.ReadAllText(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(png),"pinkie-signature.svg"));
        LoadScore();
        using(colour=new Bitmap(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(png),"pinkie-plate.png")))
        using(hud.arrow=GlassArrow(png)) {
            var pipe=new System.Threading.Thread(new System.Threading.ThreadStart(delegate(){
                try {string line;while((line=Console.ReadLine())!=null)hud.inbox.Enqueue(line);}
                finally {hud.quit=true;}
            }));
            pipe.IsBackground=true;pipe.Start();
            hud.timer.Interval=15;hud.timer.Tick+=hud.Tick;hud.timer.Start();
            Console.WriteLine("ready");Console.Out.Flush();
            try {Application.Run();}
            finally {foreach(var line in score)line.Dispose();score.Clear();inkEnd=0;}
        }
    }
}

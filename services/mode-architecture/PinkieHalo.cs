// Only the pause chip and local card controls receive clicks.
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
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr handle,uint code);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll",EntryPoint="IsWindowVisible")] static extern bool LayerShown(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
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
        readonly Action<Point> cardTap;
        readonly Action tap;
        protected override void WndProc(ref Message m) {
            if(cardTap!=null) {
                int pos=unchecked((int)m.LParam.ToInt64());
                var pt=new Point((short)pos,(short)(pos>>16));
                if(m.Msg==0x21){m.Result=new IntPtr(3);return;}
                if(m.Msg==0x202){cardTap(pt);return;}
                if(m.Msg==0x20){Cursor.Current=Cursors.Hand;m.Result=new IntPtr(1);return;}
            }
            if(tap!=null) {
                if(m.Msg==0x21) { m.Result=new IntPtr(3); return; } // MA_NOACTIVATE
                if(m.Msg==0x202) { tap(); return; } // WM_LBUTTONUP
                if(m.Msg==0x20) { Cursor.Current=Cursors.Hand; m.Result=new IntPtr(1); return; }
            }
            base.WndProc(ref m);
        }
        public Surface(int x,int y,Bitmap data,Action onClick=null,Action<Point> onCard=null) {
            cardTap=onCard;
            tap=onClick;
            position = new Point(x,y);
            // WS_POPUP, WS_EX_NOACTIVATE | LAYERED | TRANSPARENT | TOOLWINDOW | TOPMOST
            CreateHandle(new CreateParams { Caption=onCard==null?"Pinkie • 操作提示":"Pinkie • 窗口", Style=unchecked((int)0x80000000), ExStyle=tap==null && onCard==null?0x080800A8:0x08080088 });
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
        public void InvalidateLayer() {alpha=-1;}
        public void Draw(double opacity) {
            int value=(int)Math.Round(255*Clamp(opacity));
            if(alpha==value)return;
            alpha=value;
            if(value==0) { ShowWindow(Handle,0);return; }
            var blend=new Blend {alpha=(byte)value,format=1};
            var origin=Point.Empty;
            if(!UpdateLayeredWindow(Handle,IntPtr.Zero,ref position,ref size,dc,ref origin,0,ref blend,2))
                throw new InvalidOperationException("layer");
            if(!SetWindowPos(Handle,new IntPtr(-1),0,0,0,0,0x0053))
                throw new InvalidOperationException("show without activation");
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
    static Bitmap SwitchArt(float scale,bool paused,bool contrast=false) {
        var image=Blank((int)(86*scale),(int)(56*scale));
        using(var g=Art(image,scale))
        using(var shape=Pill(1,8,83,40))
        using(var bg=new SolidBrush(contrast?SystemColors.Window:Color.FromArgb(249,51,34,57)))
        using(var ink=new SolidBrush(contrast?SystemColors.WindowText:paused?Color.FromArgb(180,246,210):Color.FromArgb(255,183,210)))
        using(var rim=new Pen(ink,contrast?2:1))
        using(var font=new Font("Microsoft YaHei UI",14,FontStyle.Bold,GraphicsUnit.Pixel))
        using(var fmt=new StringFormat {Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center}) {
            g.FillPath(bg,shape);
            g.DrawPath(rim,shape);
            if(paused)g.FillPolygon(ink,new[]{new PointF(18,21),new PointF(29,28),new PointF(18,35)});
            else {g.FillRectangle(ink,17,22,4,12);g.FillRectangle(ink,24,22,4,12);}
            g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            g.DrawString(paused?"继续":"暂停",font,contrast?SystemBrushes.WindowText:Brushes.White,new RectangleF(31,7,42,40),fmt);
        }
        return image;
    }
    // Only fixed stage identifiers cross the pipe; no app names or inputs.
    static readonly Dictionary<string,string> phases=new Dictionary<string,string>{
        {"locating","碧琪正在找窗口"},{"reading","碧琪正在读取窗口"},{"typing","碧琪正在填写"},
        {"holding","碧琪正在原地按住"},{"dragging","碧琪正在按住拖动"},{"executing","碧琪正在操作"},{"verifying","碧琪正在核对结果"},{"waiting","碧琪正在等待响应"},
        {"thinking","碧琪正在思考"},{"calling","碧琪正在调用工具"},{"blocked","碧琪需要重新核对"},
        {"refresh","碧琪正在复查"}
    };
    string stage="",queued="",caption="";
    long stageAt,changedAt,queuedAt;
    void Stage(string key,long now,bool immediately=false) {
        if((key!="" && !phases.ContainsKey(key)) || paused)return;
        if(key==stage && !immediately){queued="";return;}
        // Coalesce fast substeps instead of flashing a different label for
        // every SDK round trip. Pausing and failures are always immediate.
        if(!immediately && key!="blocked" && stage!="" && stage!="blocked" && now-changedAt<420) {
            if(queued!=key){queued=key;queuedAt=now;}
            return;
        }
        // Debounce only the label. The elapsed clock starts at the event.
        stageAt=queued==key && key!=""?queuedAt:now;
        queued="";stage=key;changedAt=now;
    }
    string Label(long now) {
        if(paused)return "碧琪已暂停操控";
        if(stage=="")return "碧琪正在使用电脑";
        string label=phases[stage];
        var seconds=Math.Max(0,now-stageAt)/1000;
        if(stage=="blocked" || seconds<4)return label;
        var clock=seconds<60?seconds+" 秒":(seconds/60)+":"+(seconds%60).ToString("00");
        // Keep the pill and pause target stationary even for long waits.
        var compact=label.Replace("碧琪正在","")+"中";
        if(stage=="waiting")compact="等待响应";
        else if(seconds>=6000)compact=compact.TrimEnd('中');
        return compact+" · "+clock;
    }
    // The three tiny, passive dots reuse their native bitmaps. Only opacity
    // changes during a wait. The cursor and the four edge strips stay cached.
    static Bitmap Dot(float dpi,int i,bool contrast=false) {
        var img=Blank((int)Math.Ceiling(6*dpi),(int)Math.Ceiling(6*dpi));
        using(var g=Art(img,dpi))
        using(var ink=new SolidBrush(contrast?SystemColors.WindowText:i==0?Color.FromArgb(255,155,200):i==1?Color.FromArgb(225,179,255):Color.FromArgb(255,203,161)))
            g.FillEllipse(ink,0.5f,0.5f,5,5);
        return img;
    }
    static double Beat(long now,int i,bool motion) {
        if(!motion)return 0.87;
        double wave=(1+Math.Cos((now-i*155)*Math.PI*2/1360))/2;
        return 0.33+0.67*wave*wave;
    }
    static Bitmap Ribbon(float scale,double ms=Double.MaxValue,bool paused=false,string label=null,bool contrast=false) {
        var image=Blank((int)(236*scale),(int)(64*scale));
        using(var g=Art(image,scale)) {
            for(int j=8;j>0;j--) using(var s=new SolidBrush(Color.FromArgb(5,52,10,45)))
              using(var shadow=Pill(13-j,12-j,210+j*2,40+j*2)) g.FillPath(s,shadow);
            using(var shape=Pill(13,8,210,40))
            using(var glass=new LinearGradientBrush(new Point(10,6),new Point(215,61),Color.FromArgb(240,80,41,69),Color.FromArgb(241,39,34,56)))
            using(var rim=new Pen(Color.FromArgb(164,255,225,211),1)) {
                if(contrast){
                    g.FillPath(SystemBrushes.Window,shape);
                    using(var edge=new Pen(SystemColors.WindowText,2))g.DrawPath(edge,shape);
                }else{
                    g.FillPath(glass,shape);
                    g.DrawPath(rim,shape);
                }
            }
            g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            using(var font=new Font("Microsoft YaHei UI",14,FontStyle.Regular,GraphicsUnit.Pixel))
            using(var fmt=new StringFormat { Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center,FormatFlags=StringFormatFlags.NoWrap })
                g.DrawString(paused?"碧琪已暂停操控":(label??"碧琪正在使用电脑"),font,contrast?SystemBrushes.WindowText:Brushes.White,new RectangleF(50,7,136,40),fmt);
            if(!contrast)DrawSignature(g,scale,ms);
            else using(var pen=new Pen(SystemColors.WindowText,2)){
                g.DrawRectangle(pen,28,20,16,12);
                g.DrawLine(pen,36,32,36,36);g.DrawLine(pen,31,36,41,36);
            }
            if(paused || label==null) using(var dot=new SolidBrush(contrast?SystemColors.WindowText:Color.FromArgb(255,143,186)))g.FillEllipse(dot,196,25,6,6);
        }
        return image;
    }
    // Keep the crisp rim at two physical pixels. Spread the low-opacity
    // colour inward on high-DPI screens without washing out the workspace.
    static int GlowDepth(Rectangle bounds,float dpi) {
        int shortSide=Math.Min(bounds.Width,bounds.Height);
        return Math.Max(8,(int)Math.Round(Math.Min(64*dpi,shortSide*0.07)));
    }
    static Bitmap Edge(int length,int depth,int side) {
        bool vertical=side>=2;
        var b=Blank(vertical?depth:length,vertical?length:depth);
        using(var g=Graphics.FromImage(b)) {
            var rect=new Rectangle(0,0,b.Width,b.Height);
            using(var grad=new LinearGradientBrush(rect,Color.White,Color.White,vertical?0f:90f)) {
                var c=side==0 || side==2 ? Color.FromArgb(246,108,160) : Color.FromArgb(167,149,243);
                if(side==1)c=Color.FromArgb(253,162,113);
                var colors=new[]{Color.FromArgb(181,c),Color.FromArgb(106,c),Color.FromArgb(61,c),
                    Color.FromArgb(32,c),Color.FromArgb(11,c),Color.FromArgb(0,c)};
                float[] stops={0,0.055f,0.18f,0.39f,0.68f,1};
                if(side%2==1) {
                    Array.Reverse(colors);Array.Reverse(stops);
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
    Surface tip,banner,button;
    readonly List<Surface> dots=new List<Surface>();
    bool paused,reportVisible;
    void Report(string value) {
        Console.WriteLine(value);
        Console.Out.Flush();
    }
    System.Threading.EventWaitHandle stopSignal;
    void ArmStop() {
        if(stopSignal!=null)stopSignal.Dispose();
        string id=Guid.NewGuid().ToString("N");
        stopSignal=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.ManualReset,"Local\\PinkieStop-"+id);
        Report("barrier "+id);
    }
    void SetPaused(bool value) {
        if(value && stopSignal!=null)stopSignal.Set();
        if(!value)ArmStop();
        if(currentCard!=null) {
            if(value) { Request(null);ClearFrame();lastAction=""; }
            else CloseCard();
        }
        if(!value)taken=false;
        paused=value;
        if(!active) {
            if(!paused)return;
            active=true;
            MonitorAt(Screen.PrimaryScreen.Bounds.Location);
        }
        releasing=false;
        writing=false;
        // Pause freezes the rendered hotspot, not the destination of a glide.
        if(paused && tip!=null) {
            var at=tip.position;
            SettleAt(new Point(at.X+(int)Math.Round(62*scale),at.Y+(int)Math.Round(62*scale)));
        } else Dock();
        queued="";
        if(!paused)Stage("refresh",watch.ElapsedMilliseconds,true);
        caption=Label(watch.ElapsedMilliseconds);
        banner.Set(Ribbon(scale,Double.MaxValue,paused,caption,contrast));
        foreach(var dot in dots)dot.InvalidateLayer();
        button.Set(SwitchArt(scale,paused,contrast));
        if(!paused && !held){releasing=true;releaseAt=watch.ElapsedMilliseconds;}
    }
    void Toggle() {
        if(taken)return;
        if(!paused && !held)return;
        if(!paused) {
            if(stopSignal!=null)stopSignal.Set();
            Report("pause");
            SetPaused(true);
        } else {
            SetPaused(false);
            Report("resume");
        }
    }
    bool writing;
    int homeY;
    [DllImport("user32.dll",EntryPoint="SystemParametersInfoW")]
    static extern bool ReadSystemSetting(uint code,uint param,out int value,uint flags);
    static bool AllowsMotion() {
        int value;
        return SystemInformation.IsMenuAnimationEnabled && ReadSystemSetting(0x1042,0,out value,0) && value!=0;
    }
    bool contrast=SystemInformation.HighContrast;
    bool animate=!SystemInformation.HighContrast && AllowsMotion();
    void ApplyPreferences(bool highContrast,bool motionAllowed) {
        bool motionEnabled=motionAllowed && !highContrast;
        if(animate==motionEnabled && contrast==highContrast)return;
        animate=motionEnabled;contrast=highContrast;
        if(!active || banner==null)return;
        // Change the existing layers in place. Never drop ownership, replay
        // the entrance, clear a verified point or resume a paused operation.
        writing=false;
        glide=0;gesture="";effect=-1000;drawn=-1;
        banner.Set(Ribbon(scale,Double.MaxValue,paused,caption,contrast));
        button.Set(SwitchArt(scale,paused,contrast));
        for(int i=0;i<dots.Count;i++)dots[i].Set(Dot(scale,i,contrast));
    }
    bool located,active,held,releasing;
    string gesture="";
    double fromX,fromY,x,y;
    long began,last,motion,effect,releaseAt,nextLayoutCheck;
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
    // This resting place is display-only. It is never sent to an input driver.
    static Point DockPoint(Rectangle bounds,float dpi) {
        int center=bounds.Left+bounds.Width/2;
        int left=center-(int)Math.Round(180*dpi);
        if(left>=bounds.Left+4)return new Point(left,bounds.Top+(int)Math.Round(25*dpi));
        return new Point(center,bounds.Top+Math.Min(bounds.Height-1,(int)Math.Round(68*dpi)));
    }
    void SettleAt(Point pt) {
        fromX=x=pt.X;fromY=y=pt.Y;located=true;glide=0;
        gesture="";motion=0;effect=-1000;drawn=-1;
    }
    void Dock() { SettleAt(DockPoint(screen,scale)); Report("dock"); }
    void MonitorAt(Point pt) {
        var next=Screen.FromPoint(pt).Bounds;
        var dpi=Math.Min(ScaleAt(pt),Math.Max(0.5f,next.Width/322f));
        if(next==screen && border.Count!=0 && scale==dpi)return;
        CloseLayers(); screen=next;
        scale=dpi;
        int d=GlowDepth(screen,scale);
        for(int side=0;side<4;side++) {
            var img=Edge(side<2?screen.Width:screen.Height,d,side);
            border.Add(new Surface(side==3?screen.Right-d:screen.X,side==1?screen.Bottom-d:screen.Y,img));
        }
        caption=Label(watch.ElapsedMilliseconds);
        var badge=Ribbon(scale,animate && !paused?0:Double.MaxValue,paused,caption,contrast);
        homeY=screen.Y+(int)(6*scale);
        int left=screen.X+(screen.Width-badge.Width-(int)(80*scale))/2;
        banner=new Surface(left,homeY,badge);
        button=new Surface(left+(int)(229*scale),homeY,SwitchArt(scale,paused,contrast),Toggle);
        border.Add(banner);
        border.Add(button);
        for(int i=0;i<3;i++)dots.Add(new Surface(0,0,Dot(scale,i,contrast)));
        writing=animate && !paused;
        Dock();
    }
    void CloseLayers() {
        foreach(var layer in border)layer.Dispose();
        foreach(var dot in dots)dot.Dispose();
        dots.Clear();
        banner=button=null;writing=false;
        border.Clear();if(tip!=null)tip.Dispose();tip=null;located=false;
        drawn=-1;effect=0;motion=0;glide=0;
    }
    // The clear 132-DIP surface gives effects room; only the asset sets
    // arrow size. At 150% the system arrow's visible height here is 27 px.
    const float ArrowSpan=19.5f;
    Bitmap Sprite(double t) {
        int size=(int)Math.Ceiling(132*scale);
        var image=Blank(size,size);
        using(var g=Art(image,scale)) {
            g.TranslateTransform(62,62);
            bool tap=gesture=="click";
            bool slide=gesture=="scroll" || gesture=="up" || gesture=="down" || gesture=="drag";
            double progress=Clamp(t/420);
            if(animate && t>=0 && progress<1 && (tap || slide)) {
                float r=(float)(5+15*(1-Math.Pow(1-progress,3)));
                int a=(int)(174*(1-progress));
                using(var line=new Pen(Color.FromArgb(a,240,67,145),1.35f))
                using(var rim=new Pen(Color.FromArgb(a,255,250,240),1f)) {
                    if(tap){
                        g.DrawEllipse(line,-r,-r,2*r,2*r);
                        g.DrawEllipse(rim,1-r,1-r,2*r-2,2*r-2);
                    } else {
                        line.StartCap=LineCap.Round;line.EndCap=LineCap.Round;
                        int dir=gesture=="up"?-1:1;
                        for(int j=0;j<2;j++){
                            float ny=(float)(dir*(18*progress-5-7*j));
                            var points=new[]{new PointF(-15,ny),new PointF(-11,ny+dir*3),new PointF(-7,ny)};
                            g.DrawLines(rim,points);
                            g.DrawLines(line,points);
                        }
                    }
                }
            }
            double press=animate && tap && t>=0 && t<275 ? Math.Sin(t/55)*Math.Exp(-t/130) : 0;
            float span=(float)(ArrowSpan*(1-0.13*press));
            var bounds=new RectangleF(-span*0.046f,-span*0.046f,span,span);
            if(contrast) {
                // Dark core plus a light outline stays legible over either
                // background. Keep the normal tip anchor and visible height.
                g.ScaleTransform(x+span*scale>=screen.Right?-1:1,y+span*scale>=screen.Bottom?-1:1);
                var outline=new[]{new PointF(0.8f,0.8f),new PointF(0.8f,16.8f),
                    new PointF(5.1f,12.1f),new PointF(12.9f,12.1f)};
                g.FillPolygon(Brushes.Black,outline);
                using(var rim=new Pen(Color.White,1.6f){LineJoin=LineJoin.Round})g.DrawPolygon(rim,outline);
                return image;
            }
            using(var glow=new GraphicsPath()) {
                glow.AddEllipse(-5,-4,32,32);
                using(var b=new PathGradientBrush(glow)) {
                    b.CenterColor=Color.FromArgb(52,94,2,52);b.SurroundColors=new[]{Color.Transparent};
                    g.FillPath(b,glow);
                }
            }
            // Keep the hotspot exact even on the last pixel of a display.
            g.ScaleTransform(x+span*scale>=screen.Right?-1:1,y+span*scale>=screen.Bottom?-1:1);
            g.DrawImage(arrow,bounds);
        }
        return image;
    }
    double Fraction(long now) {
        if(glide==0)return 1;
        double u=Clamp((now-motion)/(double)glide);
        return 1-Math.Pow(1-u,3);
    }
    // A process with a live pipe is not enough: a missing stop control
    // must invalidate the foreground guard, even between two timer ticks.
    bool LayersReady() {
        if(tip==null || button==null || border.Count!=6 || !LayerShown(tip.Handle))return false;
        foreach(var layer in border)if(!LayerShown(layer.Handle))return false;
        return true;
    }
    // Compare ownership trees rather than process IDs. An active Save As
    // dialog owns the user's attention, but a second independent document
    // in that same process should not interrupt a background operation.
    static IntPtr OwnerRoot(IntPtr h) {
        // GA_ROOTOWNER can miss an owned top-level (non-popup) form.
        // Walk GW_OWNER directly and reject a broken or unbounded chain.
        for(int depth=0;depth<32 && h!=IntPtr.Zero;depth++){
            var owner=GetWindow(h,4);
            if(owner==IntPtr.Zero)return GetAncestor(h,2);
            h=owner;
        }
        return IntPtr.Zero;
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetWindowText(IntPtr window,System.Text.StringBuilder title,int size);
    static bool SensitiveTarget(IntPtr window,uint pid) {
        try {
            using(var process=Process.GetProcessById((int)pid)) {
                if(System.Text.RegularExpressions.Regex.IsMatch(process.ProcessName,
                    @"^(?:CredentialUIBroker|LogonUI|consent|keepass(?:xc)?|1password|bitwarden|winlogon)$",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return true;
            }
            var title=new System.Text.StringBuilder(1024);
            int length=GetWindowText(window,title,title.Capacity);
            return length>=title.Capacity-1 || System.Text.RegularExpressions.Regex.IsMatch(title.ToString(),
                @"Windows Security|User Account Control|password|passcode|payment|checkout|verification code|Windows 安全|用户账户控制|密码|验证码|支付|付款|转账|授权登录|安全验证",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        } catch { return true; }
    }
    [StructLayout(LayoutKind.Sequential)] struct LastInput {public uint size,time;}
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
    static uint IdleMs() {
        var last=new LastInput();last.size=8;
        return GetLastInputInfo(ref last)?unchecked((uint)Environment.TickCount-last.time):0;
    }
    const uint HandsOff=2000;
    static string TargetStatus(IntPtr window,uint pid,IntPtr front,uint idle=0) {
        const uint Root=2;
        uint actual;
        if(window==IntPtr.Zero || GetWindowThreadProcessId(window,out actual)==0 ||
            actual!=pid || SensitiveTarget(window,pid) || !IsWindowEnabled(window) || GetAncestor(window,Root)!=window)return "stop";
        var owner=OwnerRoot(window);
        if(owner==IntPtr.Zero)return "stop";
        if(front==IntPtr.Zero)return "switching";
        var current=OwnerRoot(front);
        if(current==IntPtr.Zero)return "switching";
        // The target may simply be the window left in front, for instance when
        // the request came from the phone. Only an active user keeps it.
        return owner!=current || idle>=HandsOff?"ok":"busy";
    }
    // Window card. The halo owns the only bitmap and the only stop control
    // channel. No pixels, window titles or free-form labels cross that pipe.
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w,out Rect r);
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
    [DllImport("user32.dll",SetLastError=true)] static extern bool GetWindowDisplayAffinity(IntPtr w,out uint flags);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr w,uint flags);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr w,IntPtr dc,uint flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr w,uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m,ref MonitorInfo info);
    [StructLayout(LayoutKind.Sequential)] struct MonitorInfo {public int size;public Rect bounds,work;public int flags;}
    static readonly Dictionary<string,string> cardLabels=new Dictionary<string,string>{
        {"closed","窗口已关闭"},{"minimized","窗口已最小化"},{"protected","窗口受保护"},
        {"unavailable","无法捕获窗口"},{"paused","已暂停"},{"taken","已接管"},
        {"typing","正在输入"},{"click","已点击"},{"scroll","已滚动"},{"drag","已拖动"},
        {"key","已按键"},{"ctrlw","已按下 Ctrl+W"},{"ctrls","已按下 Ctrl+S"},
        {"ctrlc","已按下 Ctrl+C"},{"ctrlv","已按下 Ctrl+V"},{"ctrlz","已按下 Ctrl+Z"},
        {"ctrla","已按下 Ctrl+A"},{"enter","已按下 Enter"},{"esc","已按下 Esc"},
        {"tab","已按下 Tab"},{"select","已选择"},{"adjust","已调整"},
        {"read","已查看窗口"},{"",""}
    };
    static string CheckCard(IntPtr h,uint pid) {
        uint owner,flags;
        if(GetWindowThreadProcessId(h,out owner)==0 || pid!=owner || GetAncestor(h,2)!=h)return "closed";
        if(IsIconic(h))return "minimized";
        if(!LayerShown(h))return "unavailable";
        if(GetWindowDisplayAffinity(h,out flags)) { if(flags!=0)return "protected"; }
        else if(Marshal.GetLastWin32Error()==5)return "protected";
        if(SensitiveTarget(h,pid)) {
            return GetWindowThreadProcessId(h,out owner)==0 || pid!=owner ? "closed" : "protected";
        }
        return "";
    }
    static Bitmap PrintCard(IntPtr h) {
        Rect r;
        if(!GetWindowRect(h,out r))return null;
        int w=r.right-r.left,height=r.bottom-r.top;
        if(w<=0 || height<=0 || (long)w*height>24000000)return null;
        var bitmap=new Bitmap(w,height,PixelFormat.Format32bppRgb);
        bool ok=false;
        try {
            using(var g=Graphics.FromImage(bitmap)) {
                var dc=g.GetHdc();
                try {ok=PrintWindow(h,dc,2) || PrintWindow(h,dc,0);}
                finally {g.ReleaseHdc(dc);}
            }
            return ok?bitmap:null;
        } finally { if(!ok)bitmap.Dispose(); }
    }
    static Func<IntPtr,Tuple<Func<Bitmap>,Action>> CompileCapture() {
        string baseDir=Environment.GetEnvironmentVariable("PINKIE_HALO");
        if(String.IsNullOrEmpty(baseDir))return null;
        var meta=System.IO.Path.Combine(Environment.SystemDirectory,"WinMetadata");
        var runtime=RuntimeEnvironment.GetRuntimeDirectory();
        var options=new System.CodeDom.Compiler.CompilerParameters {GenerateInMemory=true};
        options.ReferencedAssemblies.AddRange(new[]{"System.dll","System.Core.dll","System.Drawing.dll"});
        foreach(var dll in new[]{"System.Runtime","System.Runtime.InteropServices.WindowsRuntime","System.Runtime.WindowsRuntime"})
            options.ReferencedAssemblies.Add(System.IO.Path.Combine(runtime,dll+".dll"));
        foreach(var name in new[]{"Foundation","Graphics","Storage"})
            options.ReferencedAssemblies.Add(System.IO.Path.Combine(meta,"Windows."+name+".winmd"));
        using(var compiler=System.CodeDom.Compiler.CodeDomProvider.CreateProvider("CSharp")) {
            var code=System.IO.File.ReadAllText(System.IO.Path.Combine(baseDir,"WindowCapture.cs"));
            var result=compiler.CompileAssemblyFromSource(options,code);
            if(result.Errors.HasErrors)return null;
            var open=result.CompiledAssembly.GetType("WindowCapture").GetMethod("Open");
            return (Func<IntPtr,Tuple<Func<Bitmap>,Action>>)Delegate.CreateDelegate(typeof(Func<IntPtr,Tuple<Func<Bitmap>,Action>>),open);
        }
    }
    sealed class CardTarget {
        internal IntPtr hwnd;
        internal uint pid;
        internal long since;
        internal string name="";
    }
    sealed class CardFrame : IDisposable {
        internal Bitmap image;
        internal string status="unavailable";
        internal bool keep;
        internal long at;
        public void Dispose(){if(image!=null)image.Dispose();}
    }
    volatile CardTarget requested;
    CardTarget currentCard;
    CardFrame pendingCard,shownCard;
    readonly object cardLock=new object();
    readonly System.Threading.AutoResetEvent cardWake=new System.Threading.AutoResetEvent(false);
    System.Threading.Thread captureThread;
    Surface card;
    Rectangle cardBounds;
    string lastAction="",cardStatus="";
    bool cardDirty,taken;
    int requestNumber;
    long nextCardCheck;
    void Request(CardTarget next) {
        lock(cardLock) {
            requested=next;
            if(pendingCard!=null)pendingCard.Dispose();
            pendingCard=null;
        }
        if(next!=null && captureThread==null) {
            captureThread=new System.Threading.Thread(CaptureLoop);
            captureThread.IsBackground=true;
            captureThread.Start();
        }
        cardWake.Set();
    }
    void CaptureLoop() {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
        Func<IntPtr,Tuple<Func<Bitmap>,Action>> open=null;
        try {open=CompileCapture();} catch {}
        while(!quit) {
            var target=requested;
            if(target==null){cardWake.WaitOne(500);continue;}
            Tuple<Func<Bitmap>,Action> stream=null;
            bool tryWgc=open!=null,wgcActive=false;
            int wgcMiss=0;
            try {
                while(!quit && target==requested) {
                    long start=watch.ElapsedMilliseconds;
                    var output=new CardFrame();
                    try {
                        var h=target.hwnd;
                        string state=CheckCard(h,target.pid);
                        Bitmap frame=null;
                        if(state=="" && tryWgc) {
                            try {
                                if(stream==null)stream=open(h);
                                frame=stream.Item1();
                                if(frame!=null){wgcActive=true;wgcMiss=0;}
                                else if(!wgcActive && ++wgcMiss>=2)tryWgc=false;
                            } catch(UnauthorizedAccessException) { state="protected"; }
                            catch {
                                if(stream!=null){try{stream.Item2();}catch{} stream=null;}
                                tryWgc=false; wgcActive=false;
                            }
                        }
                        bool frameFromWgc=frame!=null;
                        if(frame==null && state=="" && target==requested && wgcActive) {
                            state=CheckCard(h,target.pid);
                            if(state==""){output.status="wgc";output.keep=true;}
                            else output.status=state;
                        }
                        if(frame==null && !output.keep && state=="" && target==requested) {
                            state=CheckCard(h,target.pid);
                            if(state=="")frame=PrintCard(h);
                        }
                        using(frame) {
                            if(state!="")output.status=state;
                            else if(output.keep) {}
                            else if(frame!=null && target==requested && watch.ElapsedMilliseconds-start<1200) {
                                state=CheckCard(h,target.pid);
                                if(state=="") {
                                    double ratio=Math.Min(1,Math.Min(544.0/frame.Width,306.0/frame.Height));
                                    output.image=new Bitmap(frame,Math.Max(1,(int)(frame.Width*ratio)),Math.Max(1,(int)(frame.Height*ratio)));
                                    output.status=tryWgc && stream!=null && frameFromWgc?"wgc":"print";
                                } else output.status=state;
                            }
                        }
                    } catch {output.status="unavailable";}
                    output.at=watch.ElapsedMilliseconds;
                    lock(cardLock) {
                        if(target!=requested){output.Dispose();break;}
                        if(pendingCard!=null)pendingCard.Dispose();
                        pendingCard=output;
                    }
                    if(output.status=="closed" || output.status=="protected")break;
                    cardWake.WaitOne((int)Math.Max(1,180-(watch.ElapsedMilliseconds-start)));
                }
            } finally { if(stream!=null)try {stream.Item2();} catch {} }
            while(!quit && target==requested)cardWake.WaitOne(500);
        }
    }
    // Style entry point for the desktop corner card. All dimensions in DIPs.
    const float CardWidth=296f,CardHeight=244f,CardGap=16f,CardRadius=18f,CardViewRadius=10f;
    static readonly Color CardPlum=Color.FromArgb(51,34,57);
    static readonly Color CardRose=Color.FromArgb(255,183,210);
    static readonly Color CardRim=Color.FromArgb(110,255,213,229);
    static Rectangle CardPlacement(Rectangle work,float dpi) {
        float scale=Math.Min(dpi,Math.Min(work.Width/(CardWidth+24f),work.Height/(CardHeight+26f)));
        int gap=(int)Math.Round(CardGap*scale),w=(int)Math.Round(CardWidth*scale),h=(int)Math.Round(CardHeight*scale);
        return new Rectangle(work.Right-gap-w,work.Bottom-gap-h,w,h);
    }
    Rectangle Placement() {
        IntPtr m=MonitorFromWindow(currentCard.hwnd,2);
        if(m==IntPtr.Zero)m=MonitorFromPoint(Point.Empty,2);
        var info=new MonitorInfo {size=Marshal.SizeOf(typeof(MonitorInfo))};
        if(!GetMonitorInfo(m,ref info))return cardBounds;
        var r=info.work;
        uint dpi,y;
        float factor=GetDpiForMonitor(m,0,out dpi,out y)==0?dpi/96f:1;
        return CardPlacement(Rectangle.FromLTRB(r.left,r.top,r.right,r.bottom),factor);
    }
    static GraphicsPath RoundCard(float x,float y,float w,float h,float r) {
        var path=new GraphicsPath();
        float d=2*r;
        path.AddArc(x,y,d,d,180,90);path.AddArc(x+w-d,y,d,d,270,90);
        path.AddArc(x+w-d,y+h-d,d,d,0,90);path.AddArc(x,y+h-d,d,d,90,90);
        path.CloseFigure();return path;
    }
    Bitmap CardArt() {
        var img=Blank(cardBounds.Width,cardBounds.Height);
        using(var g=Art(img,cardBounds.Width/CardWidth))
        using(var shape=RoundCard(1,1,CardWidth-2,CardHeight-2,CardRadius))
        using(var viewport=RoundCard(12,36,272,153,CardViewRadius))
        using(var body=new SolidBrush(contrast?SystemColors.Window:CardPlum))
        using(var ink=new SolidBrush(contrast?SystemColors.WindowText:Color.White))
        using(var accent=new SolidBrush(contrast?SystemColors.Highlight:CardRose))
        using(var dark=new SolidBrush(contrast?SystemColors.HighlightText:CardPlum))
        using(var borderPen=new Pen(contrast?SystemColors.WindowText:CardRim))
        using(var font=new Font("Microsoft YaHei UI",13,FontStyle.Regular,GraphicsUnit.Pixel))
        using(var bold=new Font("Microsoft YaHei UI",14,FontStyle.Bold,GraphicsUnit.Pixel))
        using(var fmt=new StringFormat {LineAlignment=StringAlignment.Center,Trimming=StringTrimming.EllipsisCharacter,FormatFlags=StringFormatFlags.NoWrap}) {
            g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            g.FillPath(body,shape);g.DrawPath(borderPen,shape);
            g.DrawString(currentCard.name,bold,ink,new RectangleF(14,0,123,36),fmt);
            fmt.Alignment=StringAlignment.Far;
            if(!paused)g.DrawString(cardLabels[lastAction],font,ink,new RectangleF(138,0,144,36),fmt);
            fmt.Alignment=StringAlignment.Center;
            g.FillPath(Brushes.Black,viewport);
            if(shownCard!=null && shownCard.image!=null && !paused) {
                var bmp=shownCard.image;
                float zoom=Math.Min(272f/bmp.Width,153f/bmp.Height);
                float w=bmp.Width*zoom,h=bmp.Height*zoom;
                g.SetClip(viewport);
                g.DrawImage(bmp,148-w/2,112.5f-h/2,w,h);
                g.ResetClip();
            } else {
                string key=paused?(taken?"taken":"paused"):cardStatus;
                if(cardLabels.ContainsKey(key))g.DrawString(cardLabels[key],bold,Brushes.White,new RectangleF(12,36,272,153),fmt);
            }
            string[] labels={"暂停","接管","放回"};
            for(int i=0;i<3;i++)using(var pill=Pill(12+93*i,199,86,33)) {
                bool selected=paused?i==2:i==0;
                if(selected)g.FillPath(accent,pill);else g.DrawPath(borderPen,pill);
                g.DrawString(labels[i],font,selected?dark:ink,new RectangleF(12+93*i,199,86,33),fmt);
            }
        }
        return img;
    }
    void ClearFrame() {
        if(shownCard!=null)shownCard.Dispose();
        shownCard=null;cardDirty=true;
    }
    void CloseCard() {
        if(currentCard==null)return;
        Request(null);ClearFrame();
        if(card!=null)card.Dispose();
        card=null;currentCard=null;cardBounds=Rectangle.Empty;
        cardStatus=lastAction="";requestNumber=0;
    }
    void CardTap(Point local) {
        float scale=cardBounds.Width/296f;
        float x=local.X/scale,y=local.Y/scale;
        if(y<199 || y>=232 || x<12 || x>=284 || (x-12)%93>=86)return;
        int index=(int)((x-12)/93);
        if(index==0 && !paused)Toggle();
        else if(index==1 && !taken) {
            if(stopSignal!=null)stopSignal.Set();
            taken=true;
            Report("take");
            SetPaused(true);
        } else if(index==2 && paused) {
            taken=false;
            SetPaused(false);
            Report("back");
        }
    }
    void ShowCard(string[] parts,long now) {
        uint pid;long hwnd;int id;
        if(parts.Length!=4 || !Int32.TryParse(parts[1],out id))return;
        if(!held || paused || !UInt32.TryParse(parts[2],out pid) || !Int64.TryParse(parts[3],out hwnd) || hwnd<=0) {
            if(id!=0)Report("capture "+id+" unavailable");
            return;
        }
        if(currentCard!=null && currentCard.pid==pid && currentCard.hwnd.ToInt64()==hwnd) {
            if(id!=0) {
                var state=CheckCard(currentCard.hwnd,currentCard.pid);
                if(state!="") {
                    ClearFrame();cardStatus=state;
                    if(state=="closed" || state=="protected")Request(null);
                    Report("capture "+id+" "+state);
                } else if(shownCard!=null && shownCard.image!=null && (cardStatus=="wgc" || cardStatus=="print") && now-shownCard.at<=1000) {
                    Report("capture "+id+" "+cardStatus);
                } else {
                    requestNumber=id;
                    if(requested==null)Request(currentCard);
                    else cardWake.Set();
                }
            }
            return;
        }
        Request(null);ClearFrame();
        cardStatus=lastAction="";requestNumber=0;
        currentCard=new CardTarget{pid=pid,hwnd=new IntPtr(hwnd),since=now};
        try {using(var p=Process.GetProcessById((int)pid))currentCard.name=p.ProcessName;}catch{}
        if(String.IsNullOrEmpty(currentCard.name))currentCard.name="窗口";
        nextCardCheck=0;
        if(id!=0)requestNumber=id;
        Request(currentCard);
    }
    void DrawCard(long now) {
        if(currentCard==null)return;
        if(now>=nextCardCheck) {
            nextCardCheck=now+150;
            Rectangle bounds=Placement();
            if(bounds!=cardBounds){cardBounds=bounds;cardDirty=true;}
            if(!paused && requested!=null) {
                var state=CheckCard(currentCard.hwnd,currentCard.pid);
                if(state!="") {
                    ClearFrame();cardStatus=state;
                    if(state=="closed" || state=="protected")Request(null);
                }
            }
        }
        if(!paused) {
            CardFrame fresh;
            lock(cardLock){fresh=pendingCard;pendingCard=null;}
            if(fresh!=null) {
                if(fresh.keep && shownCard!=null && shownCard.image!=null && shownCard.status=="wgc") {
                    var state=CheckCard(currentCard.hwnd,currentCard.pid);
                    if(state=="")shownCard.at=fresh.at;
                    else { ClearFrame();cardStatus=state; }
                    fresh.Dispose();
                } else {
                    ClearFrame();
                    shownCard=fresh;cardStatus=fresh.status;
                    if(fresh.image!=null) {
                        var state=CheckCard(currentCard.hwnd,currentCard.pid);
                        if(state!=""){ClearFrame();cardStatus=state;}
                    }
                }
            }
            if((shownCard!=null && shownCard.image!=null && now-shownCard.at>1000) ||
                (cardStatus=="" && now-currentCard.since>2000)) {
                ClearFrame();cardStatus="unavailable";
            }
        }
        if(cardDirty && !cardBounds.IsEmpty) {
            cardDirty=false;
            if(card==null) {
                card=new Surface(cardBounds.X,cardBounds.Y,CardArt(),null,CardTap);
                // Exclude the local preview from desktop capture, including phone frames.
                if(!SetWindowDisplayAffinity(card.Handle,0x11)) {
                    ClearFrame();cardStatus="protected";Request(null);card.Set(CardArt());
                }
            } else {card.position=cardBounds.Location;card.Set(CardArt());}
            card.Draw(1);
        }
        if(requestNumber!=0 && cardStatus!="") {
            Report("capture "+requestNumber+" "+cardStatus);
            requestNumber=0;
        }
    }
    void Handle(string text,long now) {
        var parts=text.Split(' ');
        if(parts.Length==4 && parts[0]=="check") {
            uint seq,pid;
            long handle;
            if(!UInt32.TryParse(parts[1],out seq) || !UInt32.TryParse(parts[2],out pid) ||
                !Int64.TryParse(parts[3],out handle) || handle<=0)return;
            var window=new IntPtr(handle);
            var front=GetForegroundWindow();
            var status=active && held && !paused && LayersReady()?TargetStatus(window,pid,front,IdleMs()):"stop";
            // Alt+Tab can briefly clear or change the foreground handle.
            // Recheck permission only; never replay a delivered action.
            if(status=="ok" && GetForegroundWindow()!=front)status="switching";
            Report("check "+seq+" "+status);
            return;
        }
        if(parts[0]=="card"){ShowCard(parts,now);return;}
        if(text=="uncard"){CloseCard();return;}
        if(parts.Length==4 && parts[0]=="receipt") {
            if(!paused && held && currentCard!=null && parts[1]==currentCard.pid.ToString() &&
                parts[2]==currentCard.hwnd.ToInt64().ToString() && cardLabels.ContainsKey(parts[3])) {
                lastAction=parts[3];cardDirty=true;
            }
            return;
        }
        if(text=="hide") {CloseCard();taken=false;active=false;held=false;releasing=false;CloseLayers();return;}
        if(text=="paused") { SetPaused(true);return; }
        if(paused) { if(text=="release" || text=="stop")held=false; return; }
        if(parts.Length==2 && parts[0]=="stage") { if(held)Stage(parts[1],now); return; }
        if(text=="dock") { if(held)Dock(); return; }
        if(text=="stop" || text=="release")CloseCard();
        if(text=="stop") { active=false; held=false; releasing=false; CloseLayers(); return; }
        if(text=="release") {
            held=false;
            if(active && !releasing) { releasing=true; releaseAt=now; }
            return;
        }
        if(text=="hold") {
            if(!held){stage=queued="";stageAt=changedAt=now;}
            if(!held && active)Dock();
            held=true; releasing=false; reportVisible=true;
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
        if(!Screen.FromPoint(pt).Bounds.Contains(pt)){Dock();return;}
        MonitorAt(pt);
        var k=Fraction(now);
        fromX=located?fromX+(x-fromX)*k:px;
        fromY=located?fromY+(y-fromY)*k:py;
        x=px;y=py;motion=now;
        Report("point "+px+" "+py);
        var distance=Math.Sqrt(Math.Pow(x-fromX,2)+Math.Pow(y-fromY,2));
        glide=animate && located && distance>2 ? (int)Math.Min(174,35+distance/6) : 0;
        located=true;gesture=parts[0];effect=motion+glide;drawn=-1;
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
        if(quit){timer.Stop();CloseCard();CloseLayers();Application.ExitThread();return;}
        string input;
        while(inbox.TryDequeue(out input)) Handle(input,watch.ElapsedMilliseconds);
        if(!active){timer.Interval=55;return;}
        var now=watch.ElapsedMilliseconds;
        if(now>=nextLayoutCheck) {
            nextLayoutCheck=now+1000;
            ApplyPreferences(SystemInformation.HighContrast,AllowsMotion());
            var anchor=new Point((int)x,(int)y);
            MonitorAt(Screen.FromPoint(anchor).Bounds.Contains(anchor)?anchor:Screen.PrimaryScreen.Bounds.Location);
        }
        DrawCard(now);
        var age=now-last;
        var elapsed=now-began;
        long fadeAt; double enter,leave; bool expired;
        double alpha=ComputeAlpha(animate,held || paused,releasing,began,last,releaseAt,now,out fadeAt,out enter,out leave,out expired);
        if(expired){CloseCard();active=false;releasing=false;CloseLayers();timer.Interval=55;return;}
        if(held && !paused && queued!="" && now-changedAt>=420)Stage(queued,now,true);
        var label=Label(now);
        if(stage=="blocked")writing=false;
        if(writing || label!=caption) {
            caption=label;
            banner.Set(Ribbon(scale,writing?elapsed:Double.MaxValue,paused,caption,contrast));
            writing=writing && elapsed<Math.Max(inkEnd,SparkEnd);
            foreach(var dot in dots)dot.InvalidateLayer();
        }
        var pos=banner.position;
        pos.Y=homeY-(int)Math.Round(5*scale*(1-enter+leave));
        banner.position=pos;
        button.position=new Point(pos.X+(int)(229*scale),pos.Y);
        foreach(var layer in border)layer.Draw(alpha);
        for(int i=0;i<dots.Count;i++){
            dots[i].position=new Point(pos.X+(int)((188+i*8)*scale),pos.Y+(int)(25*scale));
            dots[i].Draw(paused?0:alpha*Beat(now,i,animate && stage!="blocked" && held));
        }
        bool tipAnimating=false;
        if(located) {
            double u=Fraction(now);
            if(tip==null || drawn<0 || (animate && drawn<=effect+430)) {
                var sprite=Sprite(now-effect);
                if(tip==null)tip=new Surface(0,0,sprite);else tip.Set(sprite);
                tip.position=new Point((int)Math.Round(fromX+(x-fromX)*u-62*scale),(int)Math.Round(fromY+(y-fromY)*u-62*scale));
                drawn=now;
                tipAnimating=true;
            }
            tip.Draw(paused && !contrast?alpha*0.68:alpha);
            if((held || paused) && alpha>=0.45 && !LayersReady()) {
                if(!paused)Report("pause");
                quit=true; // restart paused only; never restore a command
                return;
            }
            if(reportVisible && held && !paused && alpha>=0.45) {
                reportVisible=false;
                Report("visible");
            }
        }
        timer.Interval=writing || tipAnimating || age<650 || (!held && now>=fadeAt-55) ? 15 : 52;
    }
    public static void Run(string png) {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
        var hud=new PinkieHalo();
        signature=System.IO.File.ReadAllText(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(png),"pinkie-signature.svg"));
        LoadScore();
        using(colour=new Bitmap(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(png),"pinkie-plate.png")))
        using(hud.arrow=new Bitmap(png)) {
            var pipe=new System.Threading.Thread(new System.Threading.ThreadStart(delegate(){
                try {string line;while((line=Console.ReadLine())!=null)hud.inbox.Enqueue(line);}
                finally {hud.quit=true;}
            }));
            pipe.IsBackground=true;pipe.Start();
            hud.timer.Interval=15;hud.timer.Tick+=hud.Tick;hud.timer.Start();
            hud.ArmStop();
            Console.WriteLine("ready");Console.Out.Flush();
            try {Application.Run();}
            finally {
                hud.stopSignal.Set();hud.stopSignal.Dispose();
                foreach(var line in score)line.Dispose();score.Clear();inkEnd=0;
            }
        }
    }
}

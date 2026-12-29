// Opt-in WinForms integration for an application's own drag surface.
// No global input, window messages, hooks, mouse capture or new IPC endpoint.
// Only Dropped commits. Down/Move/Up on this control are local notifications.
// The host app supplies the two anchors and a validity predicate on its UI thread.
using System;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;
using System.Text.RegularExpressions;

public sealed class PinkieHoldSurface : Control {
    public event EventHandler Dropped, Cancelled;
    public bool Holding { get; private set; }
    public Point Position { get; private set; }
    public bool Releasing { get; private set; }
    readonly Stopwatch clock = new Stopwatch();
    readonly Timer tick = new Timer { Interval=20 };
    Button begin, move, drop;
    Label state;
    Func<bool> valid;
    Point source, target, origin;
    Size size;
    string prefix, phase;
    Form owner;
    int duration;

    public PinkieHoldSurface() {
        DoubleBuffered=true;
        SetStyle(ControlStyles.Selectable,false);
        tick.Tick+=(s,e)=>Advance();
        TabStop=false;
    }

    // Bind after the form has a handle. Each instance authorizes ONE drag.
    public void Offer(string route, Point from, Point to, int motionMs,
                      Button pressButton, Button moveButton, Button dropButton,
                      Label indicator, Func<bool> stillValid) {
        if(prefix!=null || !IsHandleCreated || InvokeRequired || stillValid==null ||
           !Regex.IsMatch(route??"", @"\A[A-Za-z][A-Za-z0-9_-]{0,39}\z") ||
           !ClientRectangle.Contains(from) || !ClientRectangle.Contains(to) || from==to ||
           motionMs<200 || motionMs>1500 || pressButton==moveButton ||
           moveButton==dropButton || pressButton==dropButton)
            throw new InvalidOperationException("Invalid local gesture offer");
        owner=FindForm();
        if(owner==null || owner!=pressButton.FindForm() || owner!=moveButton.FindForm() ||
           owner!=dropButton.FindForm() || owner!=indicator.FindForm())
            throw new InvalidOperationException("Gesture controls must belong to this window");
        source=from; target=to; duration=motionMs;
        begin=pressButton; move=moveButton; drop=dropButton; state=indicator;
        valid=stillValid; Position=source;
        prefix="PinkieHold1:"+route+":"+Guid.NewGuid().ToString("N")+":";
        begin.AccessibleName=prefix+"press";
        move.AccessibleName=prefix+"move";
        drop.AccessibleName=prefix+"drop";
        begin.Click+=Press; move.Click+=Travel; drop.Click+=Release;
        owner.Activated+=Taken;
        owner.FormClosing+=Closing;
        SetPhase("ready");
    }

    void SetPhase(string next) {
        phase=next;
        begin.Enabled=next=="ready";
        move.Enabled=next=="held";
        drop.Enabled=next=="arrived";
        state.AccessibleName=prefix+next;
    }
    void Taken(object sender,EventArgs e) { if(Holding)Cancel(); }
    void Closing(object sender,FormClosingEventArgs e) { Cancel(); }
    bool Current() {
        try {
            return owner!=null && !owner.IsDisposed && Visible && Enabled && !owner.ContainsFocus &&
                   owner!=Form.ActiveForm && owner.Enabled && owner.WindowState!=FormWindowState.Minimized &&
                   size==ClientSize && origin==PointToScreen(Point.Empty) && valid();
        } catch { return false; }
    }
    MouseEventArgs Local(Point p) {
        return new MouseEventArgs(MouseButtons.Left,1,p.X,p.Y,0);
    }
    void Press(object sender,EventArgs e) {
        if(phase!="ready")return;
        size=ClientSize; origin=PointToScreen(Point.Empty);
        if(!Current()){SetPhase("cancelled");return;}
        Holding=true;
        clock.Restart();
        try {
            SetPhase("held");
            OnMouseDown(Local(source));
            if(Holding)tick.Start();
        } catch {Cancel();}
    }
    void Travel(object sender,EventArgs e) {
        if(phase!="held" || !Holding)return;
        if(!Current() || clock.ElapsedMilliseconds>5500){Cancel();return;}
        clock.Restart();
        SetPhase("moving");
    }
    void Advance() {
        long elapsed=clock.ElapsedMilliseconds;
        if(!Holding || !Current() || elapsed>(phase=="held"?5500:duration+2200)){
            Cancel();return;
        }
        if(phase!="moving")return;
        double t=Math.Min(1.0,elapsed/(double)duration);
        Position=new Point((int)Math.Round(source.X+(target.X-source.X)*t),
                           (int)Math.Round(source.Y+(target.Y-source.Y)*t));
        try {
            OnMouseMove(Local(Position));
            Invalidate();
            if(t==1 && Holding)SetPhase("arrived");
        } catch {Cancel();}
    }
    void Release(object sender,EventArgs e) {
        if(phase!="arrived" || !Holding)return;
        if(!Current() || clock.ElapsedMilliseconds>duration+2200){Cancel();return;}
        Finish(true);
    }
    public void Cancel() { if(Holding)Finish(false); }
    void Finish(bool commit) {
        Holding=false; tick.Stop(); clock.Stop();
        if(!commit)Position=source;
        Releasing=commit;
        try {
            SetPhase(commit?"dropped":"cancelled");
            OnMouseUp(Local(Position));
            if(commit && Current()) {
                if(Dropped!=null)Dropped(this,EventArgs.Empty);
            } else {
                Position=source;
                SetPhase("cancelled");
                if(Cancelled!=null)Cancelled(this,EventArgs.Empty);
            }
            Invalidate();
        } finally {Releasing=false;}
    }
    protected override void Dispose(bool disposing) {
        if(disposing) {
            tick.Stop(); tick.Dispose();
            if(owner!=null) {
                owner.Activated-=Taken; owner.FormClosing-=Closing;
                begin.Click-=Press; move.Click-=Travel; drop.Click-=Release;
            }
        }
        base.Dispose(disposing);
    }
}

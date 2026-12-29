if ((@('refs/heads/feat/pc-parallel-io','refs/heads/feat/pc-window-card') -notcontains $env:GITHUB_REF) -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'hosted only' }
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @"
using System;
using System.Windows.Forms;
using System.Drawing;
public class DrawingPad:PictureBox {
    Point last;
    int wheels;
    public DrawingPad(){
        Location=new Point(26,70);Size=new Size(440,245);
        Image=new Bitmap(440,245);
        using(var g=Graphics.FromImage(Image))g.Clear(Color.White);
    }
    protected override void WndProc(ref Message m){
        int v=unchecked((int)m.LParam.ToInt64());
        Point p=new Point(v&65535,v>>16);
        if(m.Msg==513){
            last=p;
            using(var g=Graphics.FromImage(Image))g.FillRectangle(Brushes.Green,p.X-4,p.Y-4,9,9);
            Refresh();return;
        }
        if(m.Msg==512 && (m.WParam.ToInt32()&1)!=0){
            using(var g=Graphics.FromImage(Image))
            using(var pen=new Pen(Color.Navy,7)){
                pen.StartCap=pen.EndCap=System.Drawing.Drawing2D.LineCap.Round;
                g.DrawLine(pen,last,p);
            }
            last=p;Refresh();return;
        }
        if(m.Msg==522){
            using(var g=Graphics.FromImage(Image))g.FillRectangle(Brushes.Red,350,10+30*wheels++,15,15);
            Refresh();return;
        }
        base.WndProc(ref m);
    }
}
"@
$form=New-Object Windows.Forms.Form
$form.Text='Drawing pad'
$form.ClientSize=New-Object Drawing.Size(500,350)
$bar=New-Object Windows.Forms.TrackBar
$bar.Maximum=100
$bar.Width=330
$bar.Left=20
$bar.Top=12
$form.Controls.Add($bar)
$form.Controls.Add((New-Object DrawingPad))
[Windows.Forms.Application]::Run($form)

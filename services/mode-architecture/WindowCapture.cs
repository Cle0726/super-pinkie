// Optional WinRT provider. Loaded on the capture thread so older Windows
// installations can still use the existing halo and PrintWindow.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Diagnostics;
using System.Threading;
using Windows.Graphics;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;

public sealed class WindowCapture : IDisposable {
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ItemInterop {
        IntPtr CreateForWindow(IntPtr hwnd, ref Guid iid);
    }
    [DllImport("d3d11.dll")]
    static extern int D3D11CreateDevice(IntPtr adapter,int driver,IntPtr software,uint flags,
        IntPtr levels,uint count,uint sdk,out IntPtr device,out int level,out IntPtr context);
    [DllImport("d3d11.dll")]
    static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgi,out IntPtr device);
    static IDirect3DDevice Device() {
        IntPtr device=IntPtr.Zero,context=IntPtr.Zero,dxgi=IntPtr.Zero,winrt=IntPtr.Zero;
        int level;
        var iid=new Guid("54EC77FA-1377-44E6-8C32-88FD5F44C84C");
        try {
            // BGRA hardware, then WARP on hosted or GPU-less desktops.
            if(D3D11CreateDevice(IntPtr.Zero,1,IntPtr.Zero,32,IntPtr.Zero,0,7,out device,out level,out context)<0)
                Marshal.ThrowExceptionForHR(D3D11CreateDevice(IntPtr.Zero,5,IntPtr.Zero,32,IntPtr.Zero,0,7,out device,out level,out context));
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(device,ref iid,out dxgi));
            Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi,out winrt));
            return (IDirect3DDevice)Marshal.GetObjectForIUnknown(winrt);
        } finally {
            foreach(var p in new[]{winrt,dxgi,context,device})if(p!=IntPtr.Zero)Marshal.Release(p);
        }
    }
    [ComImport, Guid("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface MemoryAccess { void GetBuffer(out IntPtr buffer,out uint capacity); }
    IDirect3DDevice device;
    Direct3D11CaptureFramePool pool;
    GraphicsCaptureSession session;
    GraphicsCaptureItem item;
    SizeInt32 size;
    volatile bool closed;
    long last=-1;
    public static Tuple<Func<Bitmap>,Action> Open(IntPtr hwnd) {
        if(!GraphicsCaptureSession.IsSupported())throw new NotSupportedException();
        var reader=new WindowCapture();
        try {
            var factory=(ItemInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(GraphicsCaptureItem));
            var iid=new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
            var p=factory.CreateForWindow(hwnd,ref iid);
            try { reader.item=(GraphicsCaptureItem)Marshal.GetObjectForIUnknown(p); }
            finally { Marshal.Release(p); }
            reader.size=reader.item.Size;
            if(reader.size.Width<=0 || reader.size.Height<=0)throw new InvalidOperationException();
            reader.item.Closed+=(s,e)=>{ reader.closed=true; };
            reader.device=Device();
            reader.pool=Direct3D11CaptureFramePool.CreateFreeThreaded(reader.device,
                DirectXPixelFormat.B8G8R8A8UIntNormalized,2,reader.size);
            reader.session=reader.pool.CreateCaptureSession(reader.item);
            try { reader.session.IsCursorCaptureEnabled=false; } catch(MissingMethodException) {}
            try { reader.session.IsBorderRequired=false; } catch {}
            reader.session.StartCapture();
            return Tuple.Create<Func<Bitmap>,Action>(reader.Next,reader.Dispose);
        } catch { reader.Dispose(); throw; }
    }
    Bitmap Next() {
        if(closed)throw new ObjectDisposedException("WindowCapture");
        var watch=Stopwatch.StartNew();
        int budget=last<0?350:120;
        Direct3D11CaptureFrame frame=null;
        try {
            while(!closed && watch.ElapsedMilliseconds<budget) {
                var next=pool.TryGetNextFrame();
                if(next==null) {
                    if(frame!=null)break;
                    Thread.Sleep(12);
                    continue;
                }
                if(frame!=null)frame.Dispose();
                frame=next;
            }
            if(closed)throw new ObjectDisposedException("WindowCapture");
            if(frame==null || frame.SystemRelativeTime.Ticks<=last)return null;
            last=frame.SystemRelativeTime.Ticks;
            double age=Stopwatch.GetTimestamp()*1000.0/Stopwatch.Frequency-last/10000.0;
            if(age>1500)return null;
            int w=frame.ContentSize.Width,h=frame.ContentSize.Height;
            if(w<=0 || h<=0 || (long)w*h>24000000)throw new InvalidOperationException();
            if(w!=size.Width || h!=size.Height) {
                size=frame.ContentSize;
                pool.Recreate(device,DirectXPixelFormat.B8G8R8A8UIntNormalized,2,size);
            }
            var pending=SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface);
            try {
                while(pending.Status==Windows.Foundation.AsyncStatus.Started) {
                    if(closed || watch.ElapsedMilliseconds>800){pending.Cancel();return null;}
                    Thread.Sleep(2);
                }
                using(var copy=pending.GetResults())
                using(var buffer=copy.LockBuffer(BitmapBufferAccessMode.Read))
                using(var reference=buffer.CreateReference()) {
                    int cw=Math.Min(w,copy.PixelWidth),ch=Math.Min(h,copy.PixelHeight);
                    if(cw<=0 || ch<=0)return null;
                    IntPtr pixels; uint length;
                    ((MemoryAccess)reference).GetBuffer(out pixels,out length);
                    var plane=buffer.GetPlaneDescription(0);
                    if(plane.StartIndex<0 || plane.Stride<cw*4 || plane.StartIndex+(long)plane.Stride*ch>length)
                        throw new InvalidOperationException();
                    using(var view=new Bitmap(cw,ch,plane.Stride,PixelFormat.Format32bppRgb,IntPtr.Add(pixels,plane.StartIndex)))
                        return new Bitmap(view);
                }
            } finally { try { pending.Close(); } catch {} }
        } finally { if(frame!=null)frame.Dispose(); }
    }
    public void Dispose() {
        closed=true;
        try { if(session!=null)session.Dispose(); }
        finally {
            try { if(pool!=null)pool.Dispose(); }
            finally { if(device!=null)device.Dispose(); }
        }
    }
}

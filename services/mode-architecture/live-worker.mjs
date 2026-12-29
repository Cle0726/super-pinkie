// 实时画面的子进程：截屏、压缩，和把手机的点按送进系统。单独一个进程，原生库出错不会带倒网关。
//
// Windows 用 cua-driver 的 SDK；Mac 走 App 自带的 CuaDriver（屏幕录制和辅助功能的授权都在它名下）。
import {pointerReceipts, pointerEffect} from './windows-halo.mjs';
import crypto from 'node:crypto';
import {createInterface} from 'node:readline';
import {spawn, execFile} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

const DESKTOP = {target: {kind: 'desktop', display_id: 'primary'}, delivery_mode: 'foreground'};
const SESSION = 'pinkie-live', ME = '碧琪', SESSIONLESS = new Set(['list_tools', 'describe_tool', 'list_sessions']);
const NAMED = {enter: 'return', esc: 'escape', del: 'delete', win: 'cmd', mod: 'cmd'};

const failed = (code, message) => Object.assign(new Error(message), {code});

// 只有独立程序画得出碧琪自己的鼠标；它跟着这个子进程一起退出。起不来就用内置的，少个指针，活照干。
// The host owns a lifetime pipe. Keep it alive as long as the connected driver:
// otherwise GC can close the pipe during streaming or between two actions.
const hosts = new WeakMap();
export async function connectHosted(sdk, exe) {
  const host = new sdk.EmbeddedCuaDriverHost(exe, 'cv.cle0726.pinkie');
  try {
    const driver = sdk.CuaDriver.connect((await host.start()).socketPath);
    hosts.set(driver, host);
    return driver;
  } catch (error) {
    try { await host.stop(); } catch { /* preserve the connection failure */ }
    throw error;
  }
}
async function withPointer(sdk, exe) {
  if (process.env.PINKIE_LIVE_POINTER !== '1' || !fs.existsSync(exe)) return null;
  try { return await connectHosted(sdk, exe); }
  catch (error) { process.stderr.write(`[computer] 独立程序没有启动：${String(error?.message || error).slice(0, 300)}\n`); return null; }
}

async function sdkDriver(require) {
  // 这个包只提供 import 入口，require.resolve 找不到它，只能按目录找。
  const dir = (require.resolve.paths('@trycua/cua-driver') || []).map(base => path.join(base, '@trycua', 'cua-driver')).find(base => fs.existsSync(path.join(base, 'package.json')));
  if (!dir) throw failed('NO_DRIVER', '这台电脑缺少画面组件，请更新碧琪。');
  let sdk;
  try { sdk = await import(pathToFileURL(path.join(dir, JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).main)).href); }
  catch { throw failed('NO_DRIVER', '这台电脑缺少画面组件，请更新碧琪。'); }
  const driver = await withPointer(sdk, path.join(dir, '..', 'pointer', 'cua-driver.exe')) || sdk.CuaDriver.create(undefined);
  const call = async (tool, args) => {
    const result = await driver.callTool(tool, JSON.stringify(args));
    if (result.isError) throw failed(result.errorCode || 'DRIVER', String(result.text || '').slice(0, 300) || `${tool} 没有成功`);
    return {data: JSON.parse(result.structuredJson || '{}'), image: result.images?.[0]?.dataBase64};
  };
  // 给碧琪用的完整动作：失败也原样带回说明，让它知道下一步怎么改。
  call.raw = async (tool, args) => {
    if (tool === 'list_tools' || tool === 'describe_tool') {
      const listed = JSON.parse(await driver.listToolsJson()), tools = listed.tools || listed;
      if (tool === 'list_tools') return {text: tools.map(item => `${item.name}: ${String(item.description || '').replace(/\s+/g, ' ').slice(0, 160)}`).join('\n')};
      const found = tools.find(item => item.name === args.name);
      return found ? {text: JSON.stringify({name: found.name, description: found.description, inputSchema: found.inputSchema || found.input_schema})} : {text: `没有「${args.name}」这个动作，用 list_tools 看全部。`, isError: true};
    }
    const result = await driver.callTool(tool, JSON.stringify(args));
    return {text: result.text || '', data: JSON.parse(result.structuredJson || 'null'), images: (result.images || []).map(image => ({mimeType: image.mimeType, data: image.dataBase64})), isError: Boolean(result.isError)};
  };
  return call;
}

// Mac 自带的 CuaDriver 是 0.22，比 Windows 的旧：多一个不认识的参数就整条拒绝，手机上只剩黑屏。
// 它总是给原尺寸的图，缩小由 encode 做。
const MAC_UNKNOWN = ['max_image_dimension', 'timeout_ms'];
export const macArgs = args => Object.fromEntries(Object.entries(args).filter(([key]) => !MAC_UNKNOWN.includes(key)));
export const macProblem = text => /screen.?(?:recording|capture)|not (?:authorized|permitted)|permission|tcc/i.test(text)
  ? '这台 Mac 没有允许录屏。请在 Mac 的「系统设置 → 隐私与安全性 → 录屏与系统录音」里打开 CuaDriver。'
  : text;

export function cliDriver({binaryPath, socketPath}, exec = execFile) {
  return (tool, given) => new Promise((resolve, reject) => {
    const args = macArgs(given);
    exec(binaryPath, ['call', tool, JSON.stringify(args), '--socket', socketPath, '--json'], {maxBuffer: 64 * 1024 * 1024, timeout: 20_000}, (error, stdout, stderr) => {
      if (error) return reject(failed('DRIVER', macProblem(String(stderr || error.message).trim().slice(0, 300))));
      let json; try { json = JSON.parse(stdout); } catch { return reject(failed('DRIVER', '桌面执行器返回的内容读不懂')); }
      const content = Array.isArray(json.content) ? json.content : [];
      // 0.22 出错也正常退出，只回 {code, detail, tool}。
      if (typeof json.code === 'string' && typeof json.detail === 'string') return reject(failed('DRIVER', macProblem(json.detail.slice(0, 300))));
      if (json.isError) return reject(failed('DRIVER', macProblem(String(content.find(item => item.type === 'text')?.text || '桌面执行器没有完成').slice(0, 300))));
      const data = json.structuredContent || json;
      resolve({data, image: content.find(item => item.type === 'image')?.data || data.screenshot_png_b64 || data.screenshot});
    });
  });
}

// 粉色箭头，白边，尖角在左上角：[高度, 像素]。
const ARROW = [[0, 0], [0, 17], [4.6, 13.2], [12.4, 12.4]];
export function arrowPixels(size = 20) {
  const scale = size / 20, pixels = new Uint8Array(size * size * 4);
  const edge = (x, y) => { let inside = false, near = Infinity; ARROW.forEach(([ax, ay], i) => {
    const [bx, by] = ARROW[(i + 1) % ARROW.length], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    near = Math.min(near, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    if ((ay > y) !== (by > y) && x < (by - ay ? (y - ay) * dx / dy + ax : ax)) inside = !inside;
  }); return inside ? near : -near; };
  for (let row = 0; row < size; row += 1) for (let col = 0; col < size; col += 1) {
    const depth = edge((col + .5) / scale - 1.5, (row + .5) / scale - 1.5);
    if (depth > -1.5) pixels.set(depth > 0 ? [232, 62, 128, 255] : [255, 255, 255, 255], (row * size + col) * 4);
  }
  return pixels;
}

// BitBlt with CAPTUREBLT includes layered windows, unlike the SDK on Windows.
// One private, request-driven pipe per live worker. No screenshots on disk.
// The helper accepts only a numeric edge and JPEG quality; it has no input API.
const captureProgram = String.raw`
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.IO;
public static class FrameReader {
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr mode);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h,IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr dest,int x,int y,int w,int h,IntPtr src,int sx,int sy,uint op);
  public static void Run() {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var codec=Array.Find(ImageCodecInfo.GetImageEncoders(), c=>c.MimeType=="image/jpeg");
    string request;
    while((request=Console.ReadLine())!=null) {
      var v=request.Split(' '); int edge,q;
      if(v.Length!=2 || !Int32.TryParse(v[0],out edge) || !Int32.TryParse(v[1],out q) ||
        edge<240 || edge>1920 || q<20 || q>85) return;
      var r=Screen.PrimaryScreen.Bounds;
      double scale=Math.Min(1.0,(double)edge/Math.Max(r.Width,r.Height));
      int w=(int)Math.Round(scale*r.Width),h=(int)Math.Round(scale*r.Height);
      using(var src=new Bitmap(r.Width,r.Height,PixelFormat.Format32bppRgb))
      using(var img=new Bitmap(w,h,PixelFormat.Format24bppRgb))
      using(var jpg=new MemoryStream())
      using(var settings=new EncoderParameters(1)) {
        using(var g=Graphics.FromImage(src)) {
          var desktop=GetDC(IntPtr.Zero);
          if(desktop==IntPtr.Zero) return;
          try {
            var dst=g.GetHdc();
            try { if(!BitBlt(dst,0,0,r.Width,r.Height,desktop,r.X,r.Y,0x40CC0020))return; }
            finally { g.ReleaseHdc(dst); }
          } finally { ReleaseDC(IntPtr.Zero,desktop); }
        }
        using(var g=Graphics.FromImage(img)) {
          g.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear;
          g.DrawImage(src,0,0,w,h);
        }
        settings.Param[0]=new EncoderParameter(Encoder.Quality,(long)q);
        img.Save(jpg,codec,settings);
        Console.WriteLine(w+" "+h+" "+r.Width+" "+r.Height+" "+Convert.ToBase64String(jpg.ToArray()));
      }
    }
  }
}`;

function windowsDesktop() {
  let reader, pending, idle, retry = 0;
  function close(failed) {
    clearTimeout(idle);
    const previous = reader;
    reader = null;
    if (failed) retry = Date.now() + 60000;
    previous?.kill();
    pending?.(null);
  }
  return (edge, quality) => new Promise(resolve => {
    if (retry > Date.now() || pending) return resolve(null);
    const cold = !reader;
    if (!reader) {
      const boot = "$ErrorActionPreference='Stop';Add-Type -TypeDefinition @'\n" + captureProgram +
        "\n'@ -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core;[FrameReader]::Run()";
      const env = {};
      for (const k of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','ProgramFiles','PATH','ComSpec'])
        if (process.env[k]) env[k] = process.env[k];
      const child = reader = spawn(path.join(env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
        ['-NoLogo','-NoProfile','-NonInteractive','-Command',boot],{env,windowsHide:true,stdio:['pipe','pipe','ignore']});
      const lost = () => { if (child === reader) close(true); };
      child.once('exit',lost);
      child.once('error',lost);
      child.stdin.on('error',lost);
      createInterface({input:child.stdout}).on('line',line => {
        if (child !== reader || !pending) return;
        const [w,h,sw,sh,data] = line.split(' ');
        if (![w,h,sw,sh].every(n=>Number(n)>0) || !data?.startsWith('/9j/')) return lost();
        pending({width:+w,height:+h,screenWidth:+sw,screenHeight:+sh,data});
      });
    }
    clearTimeout(idle);
    const timeout = setTimeout(()=>close(true), cold ? 12000 : 4500);
    pending = value => {
      pending = null;
      clearTimeout(timeout);
      if (reader) idle = setTimeout(()=>close(false),12000);
      resolve(value);
    };
    reader.stdin.write(Math.round(edge)+' '+Math.round(quality)+'\n');
  });
}

export function createWorker({call, photon, desktopCapture}) {
  let cursorArt, cachedPointer;
  function thumbnail(size) {
    if (cachedPointer?.size === size) return cachedPointer;
    cachedPointer?.arrow.free(); cachedPointer=null;
    if (photon.resize && photon.PhotonImage.new_from_byteslice) {
      try {
        cursorArt ||= photon.PhotonImage.new_from_byteslice(fs.readFileSync(fileURLToPath(new URL('./pinkie-pointer.png',import.meta.url))));
        const arrow=photon.resize(cursorArt,size,size,photon.SamplingFilter?.Lanczos3 ?? 5);
        return cachedPointer={arrow,size,offset:size*0.046};
      } catch { /* Older drivers can still show the simple pointer. */ }
    }
    return cachedPointer={arrow:new photon.PhotonImage(arrowPixels(size),size,size),size,offset:0};
  }
  let shot = null, driverShot = null;

  // 组件自己的截图里没有碧琪的鼠标，手机上要看得见就在这里补画。
  function drawPointer(picture, {x, y}, width, height) {
    const {arrow,offset} = thumbnail(Math.max(22, Math.round(width / 33)));
    const at = (value,max) => BigInt(Math.max(0,Math.min(max - 1,Math.round(value - offset))));
    photon.watermark(picture, arrow, at(x,width),at(y,height));
  }

  function encode({pngBase64, maxEdge, quality, seen, pointer, screenWidth, screenHeight, source = 'desktop', recordShot = false}) {
    const png = Buffer.from(pngBase64, 'base64');
    const raw = photon.PhotonImage.new_from_byteslice(png);
    let picture = raw, resized = false;
    try {
      let width = raw.get_width(), height = raw.get_height();
      const origW = screenWidth || width, origH = screenHeight || height;
      // 点按的坐标按组件给的那张图算，不按缩小后发给手机的图算。
      if (recordShot) shot = driverShot = {width, height, screenWidth: origW, screenHeight: origH};
      if (maxEdge && Math.max(width, height) > maxEdge && typeof photon.resize === 'function') {
        const scale = maxEdge / Math.max(width, height);
        const tw = Math.max(1, Math.round(width * scale)), th = Math.max(1, Math.round(height * scale));
        picture = photon.resize(raw, tw, th, photon.SamplingFilter?.Triangle ?? 2);
        resized = true;
        width = tw; height = th;
      }
      const spot = pointer && pointer.x >= 0 && pointer.y >= 0 && pointer.x < origW && pointer.y < origH ? {x: Math.round(pointer.x * width / origW), y: Math.round(pointer.y * height / origH)} : null;
      const hash = crypto.createHash('sha1').update(source).update(png).update(spot ? `${spot.x},${spot.y}` : '').digest('base64url');
      if (hash === seen) return {same: true, hash};
      if (spot) drawPointer(picture, spot, width, height);
      return {hash, width, height, screenWidth: origW, screenHeight: origH, source,
        data: Buffer.from(picture.get_bytes_jpeg(quality)).toString('base64')};
    } finally { if (resized) picture.free(); raw.free(); }
  }

  async function frame({maxEdge, quality, seen, pointer, window}) {
    // 碧琪正在后台操作某个被挡住的窗口时，优先抓那个窗口；抓不到就无缝退回主屏幕。
    if (window?.pid && window?.window_id && call.raw) {
      // Even a failed capture may change the driver's last screenshot mapping.
      driverShot = shot = null;
      try {
        const got = await call.raw('get_window_state', {session: SESSION, pid: window.pid, window_id: window.window_id, include_screenshot: true, max_image_dimension: maxEdge, max_elements: 1, timeout_ms: 4000});
        const img = !got?.isError && got?.images?.[0]?.data;
        if (img) {
          const bounds = got.data?.window_bounds || got.data?.window?.bounds || got.data?.bounds;
          const rel = pointer && bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) ? {x: pointer.x - bounds.x, y: pointer.y - bounds.y} : null;
          return encode({pngBase64: img, maxEdge, quality, seen, pointer: rel, screenWidth: bounds?.width, screenHeight: bounds?.height, source: 'window', recordShot: false});
        }
      } catch { /* 窗口关了或最小化，退回主屏幕 */ }
    }
    if (desktopCapture) {
      const jpg = await desktopCapture(maxEdge, quality).catch(() => null);
      if (jpg) {
        // The live HUD is already in these pixels. Never draw a second pointer.
        const hash = crypto.createHash('sha1').update('layers:').update(jpg.data).digest('base64url');
        if (driverShot && (driverShot.screenWidth !== jpg.screenWidth || driverShot.screenHeight !== jpg.screenHeight)) driverShot = null;
        shot = {width:jpg.width,height:jpg.height,layered:true,screenWidth:jpg.screenWidth,screenHeight:jpg.screenHeight};
        return hash === seen ? {same:true,hash} : {...jpg,hash,source:'desktop'};
      }
    }
    driverShot = shot = null;
    const {data, image} = await call('get_desktop_state', {session: SESSION, max_image_dimension: maxEdge});
    if (!image) throw failed('NO_IMAGE', '没有拿到屏幕画面，请检查屏幕录制权限。');
    // 点按的坐标按最近一次主屏截图的像素算，cua-driver 会自己换回屏幕像素。
    return encode({pngBase64: image, maxEdge, quality, seen, pointer,
      screenWidth: data.screenshot_original_width || data.screen_width,
      screenHeight: data.screenshot_original_height || data.screen_height, source: 'desktop', recordShot: true});
  }

  async function input(step) {
    if (!shot) await frame({maxEdge: 640, quality: 40});
    let space = shot;
    if (shot.layered && !['key','text'].includes(step.kind)) {
      // The driver converts *its own* last screenshot units to physical pixels.
      // Calibrate once per display size so repeated phone taps avoid a slow capture round-trip.
      if (driverShot && driverShot.screenWidth === shot.screenWidth && driverShot.screenHeight === shot.screenHeight) {
        space = driverShot;
      } else {
        const {data,image} = await call('get_desktop_state',{session:SESSION,max_image_dimension:640});
        if (!image || (data?.screenshot_original_width || data?.screen_width) !== shot.screenWidth ||
            (data?.screenshot_original_height || data?.screen_height) !== shot.screenHeight)
          throw failed('DISPLAY_CHANGED','电脑分辨率变了，请刷新画面后再试。');
        const pic = photon.PhotonImage.new_from_byteslice(Buffer.from(image,'base64'));
        try { space = driverShot = {width:pic.get_width(),height:pic.get_height(),screenWidth:shot.screenWidth,screenHeight:shot.screenHeight}; } finally { pic.free(); }
      }
    }
    const x = value => Math.min(space.width - 1, Math.round(value * space.width)), y = value => Math.min(space.height - 1, Math.round(value * space.height));
    const base = {session: SESSION, ...DESKTOP};
    switch (step.kind) {
      case 'click': await call('click', {...base, x: x(step.x), y: y(step.y), button: step.button || 'left', count: step.count || 1}); break;
      case 'move': await call('move_cursor', {session: SESSION, target: DESKTOP.target, x: x(step.x), y: y(step.y)}); break;
      case 'drag': await call('drag', {...base, from_x: x(step.x), from_y: y(step.y), to_x: x(step.x2), to_y: y(step.y2), duration_ms: 250}); break;
      case 'scroll': await call('scroll', {...base, x: x(step.x), y: y(step.y), direction: step.direction, amount: step.amount}); break;
      case 'text': await call('type_text', {...base, text: step.text}); break;
      case 'key': {
        const keys = step.keys.map(key => NAMED[key] || key);
        await (keys.length > 1 ? call('hotkey', {...base, keys}) : call('press_key', {...base, key: keys[0]}));
        break;
      }
      default: throw failed('BAD_INPUT', '不认识的操作');
    }
    return {ok: true};
  }

  // 截图限到长边 1366：看得清，又不会把对话撑满。坐标由 cua-driver 换算，缩小不影响点按。
  // 碧琪自己的鼠标：屏幕上另画一个带名牌的指针，用户的鼠标照常归用户用。画不出来不影响干活。
  let pointer, custom = false;
  const showPointer = async useHalo => {
    if (pointer && custom === useHalo) return pointer;
    custom = useHalo;
    pointer = (async () => {
      await call.raw('set_agent_cursor_enabled', {session:ME,enabled:!custom});
      if (!custom) await call.raw('set_agent_cursor_motion', {session: ME, glide_duration_ms: 220, idle_hide_ms: 6000, effects: {ripple: 'on', glow: 'on'}});
    })().catch(()=>{pointer=null;});
    return pointer;
  };

  async function tool({tool: name, args: given, cue}) {
    const args = SESSIONLESS.has(name) || given.session !== undefined ? given : {session: ME, ...given};
    const hud = (args.session === ME || SESSIONLESS.has(name)) && typeof cue === 'function';
    if (args.session === ME) await showPointer(hud);
    const sized = /^get_(?:desktop|window)_state$/.test(name) && args.max_image_dimension === undefined ? {max_image_dimension: 1366, ...args} : args;
    const moving = hud && (pointerEffect(name,args) || /^(?:run_steps|run_script|type_text|press_key|hotkey|set_value|launch_app|set_window_frame)$/.test(name));
    if (hud) cue('hold');
    let polling, busy=false, lastPoint=null, result;
    if (moving && /^(?:drag|run_steps|run_script)$/.test(name)) {
      polling = setInterval(async () => {
        if (busy) return;
        busy=true;
        try {
          const p=await where();
          if (polling && p && (lastPoint?.x!==p.x || lastPoint?.y!==p.y)) {
            cue('move',p); lastPoint=p;
          }
        } catch { /* progress hints are optional */ }
        finally {busy=false;}
      },90);
    }
    try { result = await call.raw(name, sized); }
    finally { clearInterval(polling); polling=null; }
    if (moving) {
      const effects=pointerReceipts(name,args,result);
      for (const [i,effect] of effects.entries()) {
        // The SDK returns one final position; don't reuse it for earlier actions.
        const p=effect.position || (i===effects.length-1 && await where().catch(()=>null));
        if (p) cue(effect.kind,p);
      }
    }
    const images = (result.images || []).map(image => {
      const picture = photon.PhotonImage.new_from_byteslice(Buffer.from(image.data, 'base64'));
      try { return {mimeType: 'image/jpeg', data: Buffer.from(picture.get_bytes_jpeg(75)).toString('base64')}; } finally { picture.free(); }
    });
    return {...result, images};
  }

  // 盯着窗口用：只要文字和一张很小的灰度图，用来比有没有变化。
  async function probe({app = '', title = ''}) {
    if (!call.raw) throw failed('NO_DRIVER', '这台电脑还不能盯窗口。');
    const wanted = title.toLowerCase(), listed = await call.raw('list_windows', app ? {app} : {});
    const found = (listed.data?.windows || []).filter(item => item.title && (!wanted || item.title.toLowerCase().includes(wanted)));
    if (!found.length) throw failed('NO_WINDOW', `没有找到窗口「${title || app}」，可能没打开，或者收到托盘里了。`);
    const area = item => item.minimized ? -1 : item.bounds.width * item.bounds.height;
    const target = found.sort((a, b) => area(b) - area(a))[0];
    if (target.minimized) throw failed('MINIMIZED', `窗口「${target.title}」最小化了，看不到里面。放在别的窗口后面就行。`);
    const seen = await call.raw('get_window_state', {session: 'pinkie-watch', pid: target.pid, window_id: target.window_id, max_image_dimension: 640, timeout_ms: 4000, max_elements: 1500});
    if (seen.isError) throw failed('DRIVER', String(seen.text || '').slice(0, 300));
    return {title: target.title, tree: seen.data?.tree_markdown || '', grid: seen.images?.[0] ? grid(seen.images[0].data) : ''};
  }
  function grid(image) {
    const picture = photon.PhotonImage.new_from_byteslice(Buffer.from(image, 'base64'));
    let small;
    try {
      small = photon.resize(picture, 64, 40, photon.SamplingFilter.Triangle);
      const pixels = small.get_raw_pixels(), gray = Buffer.alloc(64 * 40);
      for (let i = 0; i < gray.length; i += 1) gray[i] = Math.round(pixels[i * 4] * 0.3 + pixels[i * 4 + 1] * 0.59 + pixels[i * 4 + 2] * 0.11);
      return gray.toString('base64');
    } finally { picture.free(); small?.free(); }
  }

  // 一次只做一件事：点按用的坐标必须和它前面那张截图对得上。
  let last = Promise.resolve();
  // 问指针在哪不排队：碧琪正连做多步时，手机上也要看着它动。
  const where = async () => { const state = (await call.raw('get_agent_cursor_state', {session: ME})).data; return (custom || state?.enabled) && state?.position || null; };
  return ({op, ...params}) => op === 'pointer' ? where() : (last = last.catch(() => {}).then(() => ({frame, encode, input, tool, probe}[op])(params)));
}

if (process.send && process.env.PINKIE_LIVE_ROOT) {
  const require = createRequire(process.env.PINKIE_LIVE_ROOT);
  let ready;
  const start = async () => {
    const endpoint = process.env.OPENCLAW_CUA_DRIVER_ENDPOINT;
    if (process.platform === 'darwin' && !endpoint) throw failed('NO_DRIVER', '桌面执行器还没连上，请稍后再试。');
    const call = endpoint ? cliDriver(JSON.parse(endpoint)) : await sdkDriver(require);
    return createWorker({call, photon: require('@silvia-odwyer/photon-node'),
      desktopCapture: process.platform === 'win32' && !endpoint ? windowsDesktop() : undefined});
  };
  process.on('message', async ({id, useHalo, ...job}) => {
    try {
      const run = await (ready ||= start());
      if (useHalo && process.env.PINKIE_LIVE_POINTER==='1') {
        job.cue = (kind,position) => { if(process.connected)process.send({id,cue:{kind,position}}); };
      }
      process.send({id, result: await run(job)});
    } catch (error) { process.send({id, error: {code: error?.code || 'FAILED', message: String(error?.message || error).slice(0, 300)}}); }
  });
  process.on('disconnect', () => process.exit(0));
}

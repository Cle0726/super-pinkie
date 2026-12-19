#!/usr/bin/env python3
"""Capture the real native window over two temporary desktop test surfaces.

The coloured surface is a separate HWND BEHIND the packaged App, never an
image injected into its HTML. Changing it must change pixels through the
chat surface. An opaque host cannot pass this check. No wallpaper is changed.
Run only in the isolated Windows smoke session.
"""
import argparse
import json
import time
from pathlib import Path


# Keep the diagnostic protocol separate from the original human/JSON stdout.
_MAX_DIAG_EVENT = '@@pinkie-max-diagnostic@@'
_MAX_DIAG_SECONDS = 8
_PAIR_COLORS = (('blue', (18, 60, 105)), ('amber', (235, 182, 110)))
_ROIS = ((.30, .20, .43, .36), (.43, .39, .56, .53))


def _sample_regions(rect):
    left, top, right, bottom = rect
    width, height = right - left, bottom - top
    return [
        tuple(int((left if i % 2 == 0 else top) + v * (width if i % 2 == 0 else height))
              for i, v in enumerate(box))
        for box in _ROIS
    ]


def _pixel_changes(frames, rect, image_chops, image_stat):
    differences = []
    for region in _sample_regions(rect):
        diff = image_chops.difference(*(frame.crop(region).convert('RGB') for frame in frames))
        differences.append(round(sum(image_stat.Stat(diff).median) / 3, 2))
    return differences


def _write_record(prefix, suffix, result):
    Path(str(prefix) + suffix).write_text(json.dumps(result, indent=2) + '\n')


def _read_max_reply(replies):
    # Windows can't use select() on this redirected stdin. Only the existing
    # main thread can touch the Win32 capture state, even while awaiting CDP.
    import os
    try:
        pending = b''
        while True:
            chunk = os.read(0, 512)
            if not chunk:
                break
            pending += chunk
            while b'\n' in pending:
                line, pending = pending.split(b'\n', 1)
                if len(line) > 2048:
                    return
                reply = json.loads(line)
                if not isinstance(reply, dict):
                    return
                replies.put_nowait(reply)
            if len(pending) > 2048:
                return
    except Exception:
        pass
    finally:
        try:
            replies.put_nowait(None)
        except Exception:
            pass


def _viewport_ack(reply, seq, width, height):
    if type(reply.get('seq')) is not int or reply['seq'] != seq or reply.get('matched') is not True:
        return False
    css_w, css_h, dpr = (reply.get(k) for k in ('css_width', 'css_height', 'dpr'))
    if not all(type(x) in (int, float) and 0 < x < 32768 for x in (css_w, css_h, dpr)):
        return False
    frames = reply.get('frame_stamps')
    return (type(reply.get('frame_count')) is int and reply['frame_count'] == 2
            and isinstance(frames, list) and len(frames) == 2
            and all(type(stamp) in (int, float) and 0 <= stamp < 10**12 for stamp in frames)
            and frames[0] < frames[1] and abs(css_w * dpr - width) <= 1 and abs(css_h * dpr - height) <= 1)


def _late_diagnostic(app, owner, outer, screen, first_frames, pair, prefix,
                     first, win32api, win32gui, win32process, user32, hwnd,
                     image_chops, image_stat):
    from queue import Empty, Queue
    from threading import Thread

    started = time.monotonic()
    deadline = started + _MAX_DIAG_SECONDS
    result = {
        'status': 'unavailable', 'reason': 'native or CDP viewport did not converge',
        'first_verified': first['verified'],
        'first_median_pixel_changes': first['median_pixel_changes'],
        'first_window': outer, 'screen': screen, 'app_pid': owner, 'hwnd': app,
        'late_verified': None,
    }
    replies = Queue(maxsize=8)
    Thread(target=_read_max_reply, args=(replies,), daemon=True).start()

    def geometry():
        if not win32gui.IsWindow(app) or not win32gui.IsWindowVisible(app):
            raise RuntimeError('original HWND stopped being a visible window')
        if win32process.GetWindowThreadProcessId(app)[1] != owner:
            raise RuntimeError('original HWND owner changed')
        # Zero virtual origin retains the original ImageGrab/ROI coordinate
        # interpretation. Reject rather than substituting new sample boxes.
        if (win32api.GetSystemMetrics(0), win32api.GetSystemMetrics(1)) != screen or any(
            win32api.GetSystemMetrics(index) for index in (76, 77)
        ):
            raise RuntimeError('desktop geometry is not the original zero-origin screen')
        if not user32.IsZoomed(hwnd):
            return None
        current_outer = tuple(win32gui.GetWindowRect(app))
        left, top, right, bottom = win32gui.GetClientRect(app)
        p0 = win32gui.ClientToScreen(app, (left, top))
        p1 = win32gui.ClientToScreen(app, (right, bottom))
        if p1[0] <= p0[0] or p1[1] <= p0[1]:
            return None
        client = (*p0, *p1)
        if not all(client[0] <= l < r <= client[2] and client[1] <= t < b <= client[3]
                   for l, t, r, b in _sample_regions(outer)):
            raise RuntimeError('original ROI is outside the maximized client area')
        return current_outer, client

    seq, repeats, previous = 0, 0, None
    try:
        while time.monotonic() < deadline:
            geom = geometry()
            repeats = repeats + 1 if geom is not None and previous == geom else 1
            previous = geom
            if geom is None or repeats < 3:
                time.sleep(.05)
                continue
            result['late_window'], result['client'] = geom
            result['foreground_is_app'] = win32gui.GetForegroundWindow() == app
            seq += 1
            client = geom[1]
            width, height = client[2] - client[0], client[3] - client[1]
            remaining_ms = int(max(0, deadline - time.monotonic()) * 1000)
            if remaining_ms <= 700:
                break
            print(_MAX_DIAG_EVENT + json.dumps({
                'seq': seq, 'width': width, 'height': height,
                'budget_ms': min(900, remaining_ms - 700),
            }), flush=True)
            try:
                reply = replies.get(timeout=min(1.0, remaining_ms / 1000))
            except Empty:
                reply = {}
            if reply is None:
                result['reason'] = 'CDP diagnostic pipe closed'
                break
            if not _viewport_ack(reply, seq, width, height) or geometry() != geom:
                repeats, previous = 0, None
                continue
            if deadline - time.monotonic() < .65:
                break
            frames = pair()
            if time.monotonic() >= deadline:
                result['reason'] = 'late capture exceeded deadline'
                break
            if geometry() != geom or any(a.size != b.size for a, b in zip(first_frames, frames)):
                result['reason'] = 'window or image extent changed during late capture'
                break
            changes = _pixel_changes(frames, outer, image_chops, image_stat)
            for (name, _), frame in zip(_PAIR_COLORS, frames):
                frame.save(str(prefix) + f'-desktop-late-{name}.png')
            result.update({
                'status': 'captured', 'reason': None,
                'late_verified': max(changes) >= 12, 'late_median_pixel_changes': changes,
                'cdp': {k: reply[k] for k in ('css_width', 'css_height', 'dpr', 'frame_count', 'frame_stamps')},
            })
            break
    except (OSError, RuntimeError) as error:
        result['reason'] = str(error) if isinstance(error, RuntimeError) else 'Win32 or capture I/O failed'
    finally:
        result['elapsed_ms'] = round((time.monotonic() - started) * 1000)
    return result


def prepare_desktop():
    import win32api
    import win32con
    mode = win32api.EnumDisplaySettings(None, win32con.ENUM_CURRENT_SETTINGS)
    if mode.PelsWidth < 1360 or mode.PelsHeight < 900:
        mode.PelsWidth, mode.PelsHeight = 1920, 1080
        result = win32api.ChangeDisplaySettings(mode, 0)
        if result != win32con.DISP_CHANGE_SUCCESSFUL:
            raise RuntimeError(f'Cannot create a desktop large enough for the full App: {result}')


def capture(pid, prefix, verify=False, maximize=False, max_diagnostic=False):
    import ctypes
    import psutil
    import win32api
    import win32con
    import win32gui
    import win32process
    from PIL import ImageChops, ImageGrab, ImageStat

    # Match ImageGrab's physical pixels on a high-DPI Windows desktop.
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    family = {pid}
    try:
        family.update(p.pid for p in psutil.Process(pid).children(recursive=True))
    except psutil.Error:
        pass
    windows = []
    def find(hwnd, _):
        if (win32gui.IsWindowVisible(hwnd) and win32gui.GetWindowText(hwnd) == '超級碧琪'
                and win32process.GetWindowThreadProcessId(hwnd)[1] in family):
            windows.append(hwnd)
    win32gui.EnumWindows(find, None)
    if len(windows) != 1:
        raise RuntimeError(f'Expected one actual packaged App window, found {len(windows)}')
    app = windows[0]
    original_rect = win32gui.GetWindowRect(app)
    owner = win32process.GetWindowThreadProcessId(app)[1] if max_diagnostic else None
    background = None
    window_changed = topmost_attempted = class_registered = False
    first_frames = first = diagnostic = None
    cleanup_errors = []
    try:
        window_changed = True  # protect even a partially completed native call
        win32gui.ShowWindow(app, win32con.SW_MAXIMIZE if maximize else win32con.SW_RESTORE)
        # HWND_TOP cannot lift a background process's window over the foreground
        # one (the CI runner's console), which then covered the sampled regions.
        # Topmost is allowed; the test surface inserted right below inherits it.
        topmost_attempted = True
        win32gui.SetWindowPos(app, win32con.HWND_TOPMOST, 0, 0, 0, 0,
                              win32con.SWP_NOMOVE | win32con.SWP_NOSIZE | win32con.SWP_SHOWWINDOW | win32con.SWP_NOACTIVATE)
        left, top, right, bottom = win32gui.GetWindowRect(app)
        screen = (win32api.GetSystemMetrics(0), win32api.GetSystemMetrics(1))
        if not maximize and (left < 0 or top < 0 or right > screen[0] or bottom > screen[1]):
            raise RuntimeError(f'App does not fit the desktop: {(left, top, right, bottom)} / {screen}')
        # Global window alpha must not be used to fake per-surface transparency.
        styles = win32gui.GetWindowLong(app, win32con.GWL_EXSTYLE)
        layered_alpha = None
        if styles & win32con.WS_EX_LAYERED:
            _, alpha, flags = win32gui.GetLayeredWindowAttributes(app)
            layered_alpha = alpha
            if flags & win32con.LWA_ALPHA and alpha != 255:
                raise RuntimeError(f'The entire window was faded to {alpha}/255')

        def first_result(frames):
            differences = _pixel_changes(frames, (left, top, right, bottom), ImageChops, ImageStat)
            return {'pid': pid, 'window': [left, top, right, bottom], 'screen': screen,
                    'maximized': maximize,
                    'background': 'separate temporary HWND behind the App', 'layered_alpha': layered_alpha,
                    'median_pixel_changes': differences, 'verified': max(differences) >= 12}

        window_class = win32gui.WNDCLASS()
        window_class.hInstance = win32api.GetModuleHandle(None)
        window_class.lpszClassName = f'PinkieParityDesktop-{pid}'
        window_class.lpfnWndProc = win32gui.DefWindowProc
        win32gui.RegisterClass(window_class)
        class_registered = True
        background = win32gui.CreateWindowEx(
            win32con.WS_EX_TOOLWINDOW | win32con.WS_EX_NOACTIVATE,
            window_class.lpszClassName, 'UI parity desktop test surface', win32con.WS_POPUP | win32con.WS_VISIBLE,
            0, 0, screen[0], screen[1], 0, 0, window_class.hInstance, None)
        # Insert immediately below the App without stealing its focus.
        win32gui.SetWindowPos(background, app, 0, 0, screen[0], screen[1], win32con.SWP_NOACTIVATE)
        def pair(file_prefix=None):
            frames = []
            for name, rgb in _PAIR_COLORS:
                dc = win32gui.GetDC(background)
                brush = win32gui.CreateSolidBrush(win32api.RGB(*rgb))
                try:
                    win32gui.FillRect(dc, (0, 0, *screen), brush)
                    win32gui.SetTextColor(dc, win32api.RGB(255, 255, 255))
                    win32gui.SetBkMode(dc, win32con.TRANSPARENT)
                    win32gui.DrawText(dc, 'Desktop transparency verification / separate window behind Pinkie', -1,
                                      (20, 10, screen[0] - 20, 40), win32con.DT_LEFT)
                finally:
                    win32gui.DeleteObject(brush)
                    win32gui.ReleaseDC(background, dc)
                time.sleep(.3)
                frame = ImageGrab.grab(all_screens=True)
                if file_prefix is not None:
                    frame.save(str(file_prefix) + f'-desktop-{name}.png')
                frames.append(frame)
            return frames

        first_frames = pair(prefix)
        if max_diagnostic:
            # Save the *original* evidence before waiting for late presentation.
            # The native window remains maximized over the same background.
            first = first_result(first_frames)
            _write_record(prefix, '-desktop.json', first)
            try:
                diagnostic = _late_diagnostic(
                    app, owner, (left, top, right, bottom), screen, first_frames,
                    pair, prefix, first, win32api, win32gui, win32process,
                    ctypes.windll.user32, ctypes.c_void_p(app), ImageChops, ImageStat)
            except Exception as error:
                diagnostic = {'status': 'unavailable', 'reason': type(error).__name__,
                              'first_verified': first['verified'], 'late_verified': None}
    finally:
        if max_diagnostic:
            def cleanup(label, action, require_owner=False):
                try:
                    if require_owner and (
                        not win32gui.IsWindow(app) or win32process.GetWindowThreadProcessId(app)[1] != owner
                    ):
                        cleanup_errors.append({'step': label, 'error': 'original HWND no longer owned'})
                        return
                    action()
                except Exception:
                    cleanup_errors.append({'step': label, 'error': 'Win32 cleanup failed'})

            if background:
                cleanup('destroy backdrop', lambda: win32gui.DestroyWindow(background))
            if topmost_attempted:
                cleanup('remove topmost', lambda: win32gui.SetWindowPos(
                    app, win32con.HWND_NOTOPMOST, 0, 0, 0, 0,
                    win32con.SWP_NOMOVE | win32con.SWP_NOSIZE | win32con.SWP_NOACTIVATE), True)
            if class_registered:
                cleanup('unregister backdrop class',
                        lambda: win32gui.UnregisterClass(window_class.lpszClassName, window_class.hInstance))
            if window_changed:
                x, y, r, b = original_rect
                cleanup('restore window', lambda: win32gui.ShowWindow(app, win32con.SW_RESTORE), True)
                cleanup('restore rectangle', lambda: win32gui.SetWindowPos(
                    app, win32con.HWND_TOP, x, y, r - x, b - y, win32con.SWP_NOACTIVATE), True)

            if diagnostic is None:
                diagnostic = {
                    'status': 'unavailable', 'reason': 'native setup or primary capture did not complete',
                    'first_verified': None if first is None else first['verified'], 'late_verified': None,
                }
            diagnostic.update(cleanup_ok=not cleanup_errors, cleanup_errors=cleanup_errors)
            # Secondary I/O is best-effort; it cannot replace the primary
            # failure or an exception raised before the first pair.
            try:
                _write_record(prefix, '-desktop-diagnostic.json', diagnostic)
            except Exception:
                pass
            try:
                print(json.dumps({'desktop_max_diagnostic': diagnostic}), flush=True)
            except Exception:
                pass
        elif class_registered:
            # The no-flag helper retains the original control flow and verdict.
            if background:
                win32gui.DestroyWindow(background)
            win32gui.SetWindowPos(app, win32con.HWND_NOTOPMOST, 0, 0, 0, 0,
                                  win32con.SWP_NOMOVE | win32con.SWP_NOSIZE | win32con.SWP_NOACTIVATE)
            win32gui.UnregisterClass(window_class.lpszClassName, window_class.hInstance)
            if maximize:
                win32gui.ShowWindow(app, win32con.SW_RESTORE)
                x, y, r, b = original_rect
                win32gui.SetWindowPos(app, win32con.HWND_TOP, x, y, r - x, b - y, win32con.SWP_NOACTIVATE)

    # Sample broad chat regions; moving decorative pixels cannot pass a median
    # difference check. Learning cards may deliberately have opaque paper.
    result = first if first is not None else first_result(first_frames)
    if not max_diagnostic:
        _write_record(prefix, '-desktop.json', result)
    if verify and not result['verified']:
        raise RuntimeError(f"Desktop does not show through the real native chat window: {result['median_pixel_changes']}")
    if cleanup_errors:
        raise RuntimeError('Native max diagnostic cleanup incomplete: ' + ', '.join(e['step'] for e in cleanup_errors))
    print(json.dumps(result))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare', action='store_true')
    parser.add_argument('--pid', type=int)
    parser.add_argument('--prefix', type=Path)
    parser.add_argument('--verify', action='store_true')
    parser.add_argument('--maximize', action='store_true')
    parser.add_argument('--max-diagnostic', action='store_true')
    args = parser.parse_args()
    if args.max_diagnostic and (args.prepare or not args.maximize or not args.verify):
        parser.error('--max-diagnostic requires --maximize and --verify')
    if args.prepare:
        prepare_desktop()
    else:
        if args.pid is None or args.prefix is None:
            parser.error('--pid and --prefix are required for capture')
        capture(args.pid, args.prefix, args.verify, args.maximize, args.max_diagnostic)

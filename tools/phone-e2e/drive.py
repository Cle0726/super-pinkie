"""在安卓模拟器里操作碧琪 App：登录就自动连上 → 派活 → 确认卡 → 小窗口 → 大画面接管 → 点按 → 打字 → 交还。

  python3 tools/phone-e2e/drive.py <work> <apk>        电脑侧由 stack.mjs 起，屏幕是 $DISPLAY 上的虚拟桌面
"""
import json, os, re, subprocess, sys, time, xml.etree.ElementTree as ET
from pathlib import Path

work, apk = Path(sys.argv[1]), sys.argv[2]
APP = 'cv.cle0726.pinkie'
HOME = f'{APP}/ai.openclaw.app.MainActivity'
shots = work / 'shots'; shots.mkdir(exist_ok=True)


def adb(*args, check=True, binary=False):
    done = subprocess.run(['adb', *args], capture_output=True, timeout=120)
    if check and done.returncode:
        raise SystemExit(f'adb {args[0]} 失败：{done.stderr.decode()[-500:]}')
    return done.stdout if binary else done.stdout.decode('utf8', 'replace')


def nodes():
    adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml', check=False)
    raw = adb('exec-out', 'cat', '/sdcard/ui.xml', check=False)
    try:
        return list(ET.fromstring(raw[raw.index('<?xml'):]).iter('node'))
    except (ValueError, ET.ParseError):
        return []


def label(node):
    return node.get('text') or node.get('content-desc') or ''


def box(node):
    return [int(n) for n in re.findall(r'\d+', node.get('bounds'))]


def shot(name):
    (shots / f'{name}.png').write_bytes(adb('exec-out', 'screencap', '-p', binary=True))


def wait(match, what, seconds=60, scroll=False):
    end = time.time() + seconds
    while time.time() < end:
        seen = nodes()
        stuck = [n for n in seen if label(n) == 'Wait'] if any("isn't responding" in label(n) for n in seen) else []
        if stuck:
            tap(stuck[-1])
            continue
        found = [n for n in seen if re.search(match, label(n))]
        if found:
            return found[-1]
        if scroll:
            adb('shell', 'input', 'swipe', '500', '1500', '500', '900', '300')
        time.sleep(1)
    shot('failed')
    print('页面上有：', [label(n) for n in nodes() if label(n)])
    print(adb('logcat', '-d', '-t', '150', '*:W', check=False)[-6000:])
    raise SystemExit(f'没等到：{what}')


def tap(node, fx=.5, fy=.5):
    x0, y0, x1, y1 = box(node)
    adb('shell', 'input', 'tap', str(int(x0 + (x1 - x0) * fx)), str(int(y0 + (y1 - y0) * fy)))
    time.sleep(.6)


def fill(field, value):
    # 输入框里的提示文字和框是父子节点，点提示文字就能聚焦。
    tap(wait(f'^{field}$', field, scroll=True))
    # 设备上的 shell 会按空格拆参数，input 用 %s 表示空格。
    adb('shell', 'input', 'text', value.replace(' ', '%s'))
    adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE')
    time.sleep(.5)


def press(name, **kw):
    tap(wait(f'^{name}$', f'按钮 {name}', **kw))


def pc_state():
    try:
        return json.loads((work / 'form.json').read_text())
    except (OSError, ValueError):
        return {}


def until(check, what, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return
        time.sleep(.5)
    shot('failed')
    raise SystemExit(f'没等到：{what}；电脑那边现在是 {pc_state()}')


def launch():
    adb('shell', 'am', 'force-stop', APP)
    adb('shell', 'am', 'start', '-W', '-n', HOME)


def clip(name, action, seconds=7):
    '''录一小段手感：按下、回弹、松开。录不成不影响主流程。'''
    rec = subprocess.Popen(['adb', 'shell', 'screenrecord', '--time-limit', str(seconds), f'/sdcard/{name}.mp4'])
    time.sleep(1.2)
    action()
    rec.wait(timeout=60)
    adb('pull', f'/sdcard/{name}.mp4', str(shots / f'{name}.mp4'), check=False)


def drag(x, y0, y1, ms):
    adb('shell', 'input', 'swipe', str(x), str(y0), str(x), str(y1), str(ms))


def say(words):
    fill('(?:让碧琪做点什么|让 Pinkie 做点什么)', words)
    press('发送')


adb('install', '-r', '-g', apk)
adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
adb('logcat', '-c', check=False)
if os.environ.get('NIGHT') == 'true':
    adb('shell', 'cmd', 'uimode', 'night', 'yes')
# 模拟器刚开机时系统桌面可能卡住，别让它的提示挡住 App。
adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1', check=False)
adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS', check=False)

launch()
fill('账号', 'studio'); fill('密码', 'wrong-password'); clip('r1-press-and-shake', lambda: press('登录'))
wait('账号或密码不对', '密码错误的提示'); shot('0-signin'); print('✓ 密码错误有提示')
launch()
fill('账号', 'studio'); fill('密码', 'e2e-password'); press('登录')
wait('^电脑在线$', '登录以后自己连上电脑', 90); time.sleep(2); shot('2-home'); print('✓ 登录就连上了电脑，没有配对这一步')

say('submit my work')
wait('^等你确认$', '确认卡', 60); shot('3-card-strip'); press('查看')
wait('contest@example.com', '卡片内容'); shot('4-card'); press('发送')
wait('作品已经发出去了', '点头以后碧琪接着做', 60); shot('5-approved'); print('✓ 确认卡：看到内容，点头，接着做完')

say('pick for me')
wait('^(碧琪|Pinkie ?)想问你$', '提问卡', 60); time.sleep(1); shot('5a-question-strip')
if any(label(n) == '查看' for n in nodes()):  # 旧版先打开整页再选
    press('查看'); press('视频'); time.sleep(.5); shot('5b-question'); press('发送')
else:
    press('视频')
wait('那就先做视频', '选完以后接着做', 60); print('✓ 提问卡：选一个，接着做')

say('use the computer')
small = wait('^电脑小窗口$', '小窗口自己出来', 60); time.sleep(1.5); shot('6-mini'); print('✓ 碧琪一动电脑，小窗口就出来')
tap(small); wait('^接管$', '大画面'); time.sleep(4)
state = pc_state()
print('电脑屏幕：', state)
press('接管'); wait('^交还$', '接管成功'); print('✓ 接管')


def on_screen(point):
    # 画面在框里等比居中，两边或上下会留黑。
    x0, y0, x1, y1 = box(wait('^电脑画面$', '画面'))
    scale = min((x1 - x0) / state['w'], (y1 - y0) / state['h'])
    x, y = (x0 + x1) / 2 + (point[0] - state['w'] / 2) * scale, (y0 + y1) / 2 + (point[1] - state['h'] / 2) * scale
    adb('shell', 'input', 'tap', str(int(x)), str(int(y)))
    time.sleep(.8)


on_screen(state['button'])
until(lambda: pc_state().get('clicks', 0) >= 1, '手机上点一下，电脑上的按钮被按到'); print('✓ 手机点按到了电脑')
on_screen(state['box'])
fill('在电脑上打字', 'hello-from-phone'); press('打到电脑上')
until(lambda: pc_state().get('text') == 'hello-from-phone', '手机打的字出现在电脑上'); print('✓ 手机打字到了电脑')
time.sleep(3); shot('7-control')
press('交还'); wait('^接管$', '交还成功'); press('返回'); print('✓ 交还')

launch()
wait('^电脑在线$', '重开 App 自动连回', 90); shot('8-reopened'); print('✓ 重开 App 直接就能用')
press('菜单'); wait('积分$', '积分'); shot('9-menu')
x0, y0, x1, y1 = box(wait('积分$', '积分'))
cx, cy = (x0 + x1) // 2, y0 - 60
# 拉一点就松手：弹回去；再拉到底：关掉。
clip('r2-sheet-spring-back', lambda: (drag(cx, cy, cy + 160, 900), time.sleep(1.5)))
clip('r3-sheet-pull-close', lambda: drag(cx, cy, cy + 1100, 900))
press('菜单'); wait('积分$', '积分')
press('我的电脑'); wait('^(已连接|连接)$', '我的电脑页'); time.sleep(1); shot('10-computers'); press('返回')
press('电脑在线'); wait('^新对话$', '对话列表'); time.sleep(1); shot('11-chats'); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
press('菜单'); press('退出登录'); wait('^账号$', '退出后回到登录'); print('✓ 退出登录')
print('全部通过')

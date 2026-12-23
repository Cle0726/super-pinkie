"""在安卓模拟器里操作「碧琪连接测试」页：登录 → 配对 → 看画面 → 接管 → 点按 → 打字 → 交还。

  python3 tools/phone-e2e/drive.py <work> <apk>        电脑侧由 stack.mjs 起，屏幕是 $DISPLAY 上的虚拟桌面
"""
import json, os, re, subprocess, sys, time, xml.etree.ElementTree as ET
from pathlib import Path

work, apk = Path(sys.argv[1]), sys.argv[2]
APP = 'ai.openclaw.app'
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
        found = [n for n in nodes() if re.search(match, label(n))]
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


def type_long(field, value):
    # adb 一次打太长会丢掉后面的字：分段打，每段都看一眼框里到哪了，从那里接着打。
    done = ''
    for _ in range(len(value) // 20 + 30):
        adb('shell', 'input', 'text', value[len(done):len(done) + 20])
        for _ in range(5):
            time.sleep(.3)
            now = max((label(n) for n in nodes() if label(n) and value.startswith(label(n))), key=len, default=done)
            if len(now) > len(done):
                break
        done = now
        if done == value:
            return
    shot('failed')
    raise SystemExit(f'「{field}」没有打完整：{len(done)} / {len(value)}')


def fill(field, value):
    # 输入框里的提示文字和框是父子节点，点提示文字就能聚焦。
    tap(wait(f'^{field}$', field, scroll=True))
    if len(value) <= 30:
        adb('shell', 'input', 'text', value)
    else:
        type_long(field, value)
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


code = json.loads((work / 'ready.json').read_text())['code']
adb('install', '-r', '-g', apk)
adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
adb('logcat', '-c', check=False)
adb('shell', 'am', 'start', '-W', '-n', f'{APP}/.pinkie.PinkieTestActivity')

fill('账号', 'studio'); fill('密码', 'wrong-password'); press('登录')
wait('账号或密码不对', '密码错误的提示'); print('✓ 密码错误有提示')
adb('shell', 'am', 'force-stop', APP); adb('shell', 'am', 'start', '-W', '-n', f'{APP}/.pinkie.PinkieTestActivity')
fill('账号', 'studio'); fill('密码', 'e2e-password'); press('登录')
wait('已登录 studio', '登录成功'); print('✓ 登录')
press('刷新电脑'); wait('在线$', '电脑在线'); print('✓ 看到电脑在线')
press('连接'); wait('请先扫', '没配对不能连'); print('✓ 没配对连不上')
fill('配对码', code); press('配对', scroll=True)
wait('电脑画面', '电脑画面', 90, scroll=True); shot('1-live'); print('✓ 配对成功，看到画面')
press('大画面', scroll=True); time.sleep(4)

state = pc_state()
print('电脑屏幕：', state)
press('接管', scroll=True); wait('^交还$', '接管成功'); print('✓ 接管')
picture = wait('电脑画面', '画面')
tap(picture, state['button'][0] / state['w'], state['button'][1] / state['h'])
until(lambda: pc_state().get('clicks', 0) >= 1, '手机上点一下，电脑上的按钮被按到'); print('✓ 手机点按到了电脑')
tap(wait('电脑画面', '画面'), state['box'][0] / state['w'], state['box'][1] / state['h'])
fill('打字', 'hello-from-phone'); press('发送', scroll=True)
until(lambda: pc_state().get('text') == 'hello-from-phone', '手机打的字出现在电脑上'); print('✓ 手机打字到了电脑')
time.sleep(3); shot('2-control')
press('交还', scroll=True); wait('^接管$', '交还成功'); print('✓ 交还')

adb('shell', 'am', 'force-stop', APP); adb('shell', 'am', 'start', '-W', '-n', f'{APP}/.pinkie.PinkieTestActivity')
wait('电脑画面', '重开 App 自动连回', 90, scroll=True); shot('3-reopened'); print('✓ 重开 App 不用再登录和配对')
press('退出登录', scroll=True); wait('^账号$', '退出后回到登录'); print('✓ 退出登录')
print('全部通过')

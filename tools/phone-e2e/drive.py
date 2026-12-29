"""在安卓模拟器里操作碧琪 App：登录就自动连上 → 派活 → 确认卡 → 小窗口 → 大画面接管 → 点按 → 打字 → 交还 → 边写边显示 → 服务器维护后自己连回。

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
        devices = subprocess.run(['adb', 'devices'], capture_output=True, timeout=60).stdout.decode('utf8', 'replace')
        raise SystemExit(f'adb {" ".join(args[:4])} 失败（{done.returncode}）：{done.stderr.decode()[-500:]}\n{devices}')
    return done.stdout if binary else done.stdout.decode('utf8', 'replace')


# Only an explicit, manual run in the disposable emulator records the fixture session.
COMPACT = os.environ.get('COMPACT') == 'true'
RECORD = os.environ.get('RECORD_WINDOW') == 'true'
CARDS_ONLY = os.environ.get('CARDS_ONLY') == 'true'


def start_clip(name):
    if not RECORD:
        return None
    if adb('shell', 'getprop', 'ro.kernel.qemu').strip() != '1':
        raise SystemExit('只在模拟器中录制')
    path = f'/sdcard/{name}.mp4'
    proc = subprocess.Popen(['adb', 'shell',
        f'echo $$ > /data/local/tmp/phone-clip.pid; exec screenrecord --size 720x1600 --bit-rate 2000000 --time-limit 175 {path}'])
    time.sleep(1)
    return proc, path, name


def finish_clip(clip):
    if clip is None:
        return
    proc, path, name = clip
    if proc.poll() is None:
        pid = adb('shell', 'cat', '/data/local/tmp/phone-clip.pid').strip()
        if pid.isdecimal() and adb('shell', 'cat', f'/proc/{pid}/comm', check=False).strip() == 'screenrecord':
            adb('shell', 'kill', '-2', pid, check=False)
    # Keep the fixture screen visible while a busy emulator finalizes the MP4.
    # A missed interrupt still stops at screenrecord's own 175-second limit.
    proc.wait(timeout=195)
    adb('pull', path, str(shots / f'{name}.mp4'))


def nodes():
    # 录屏时界面一直在动，dump 常常失败；删掉上一份，别拿旧界面当现在的。
    if RECORD:
        adb('shell', 'rm', '-f', '/sdcard/ui.xml', check=False)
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
    print('截图', name, flush=True)
    (shots / f'{name}.png').write_bytes(adb('exec-out', 'screencap', '-p', binary=True))


def wait(match, what, seconds=60, scroll=False):
    end = time.time() + seconds
    while time.time() < end:
        seen = nodes()
        stuck = [n for n in seen if label(n) == 'Wait'] if any("isn't responding" in label(n) for n in seen) else []
        if stuck:
            tap(stuck[-1])
            continue
        found = [n for n in seen if re.search(match, label(n)) or re.search(match, n.get('content-desc') or '')]
        if found:
            return found[-1]
        if scroll:
            adb('shell', 'input', 'swipe', '500', '1500', '500', '900', '300')
        time.sleep(1)
    shot('failed')
    print('页面节点数', len(nodes()))
    crash = adb('logcat', '-d', '-b', 'crash', '-v', 'raw', check=False).splitlines()
    print('闪退记录：', *[n for i, n in enumerate(crash) if i < 25 or 'ai.openclaw' in n or 'Exception' in n or 'Error' in n or n.startswith('Caused')][:70], sep='\n')
    print(adb('logcat', '-d', '-t', '150', '*:W', check=False)[-6000:])
    print('进程事件：', adb('logcat', '-d', '-b', 'events', '-s', 'am_crash', 'am_proc_died', 'am_kill', 'wm_finish_activity', check=False)[-3000:])
    raise SystemExit(f'没等到：{what}')


def tap(node, fx=.5, fy=.5):
    x0, y0, x1, y1 = box(node)
    adb('shell', 'input', 'tap', str(int(x0 + (x1 - x0) * fx)), str(int(y0 + (y1 - y0) * fy)))
    time.sleep(.6)


def typed(value):
    # 录屏时模拟器慢，输入法还没把字送完就点下一步会丢尾巴：等框里是整句再走（等不到也照旧往下）。
    end = time.time() + 20
    while time.time() < end:
        if any(n.get('class') == 'android.widget.EditText' and n.get('text') == value for n in nodes()):
            return
        time.sleep(.3)


def fill(field, value, whole=False):
    # 输入框里的提示文字和框是父子节点，点提示文字就能聚焦。
    tap(wait(f'^{field}$', field, scroll=True))
    # 设备上的 shell 会按空格拆参数，input 用 %s 表示空格。
    adb('shell', 'input', 'text', value.replace(' ', '%s'))
    if whole:
        typed(value)
    elif RECORD:
        time.sleep(1.5)
    adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE')
    time.sleep(.5)


def type_in(field, value):
    # 不按 ESC：注册那几步里它等于返回。
    tap(wait(f'^{field}$', field))
    adb('shell', 'input', 'text', value)
    time.sleep(.5)


def has(name):
    return any(label(n) == name for n in nodes())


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


def say(words):
    fill('(?:让碧琪做点什么|让 Pinkie 做点什么)', words, whole=True)
    press('发送')


# 屏幕尺寸跟样张一样（390×844，小屏 360×780），左右对照才是同一把尺子。
width = int(re.findall(r'(\d+)x\d+', adb('shell', 'wm', 'size'))[-1])
points, tall = (360, 780) if COMPACT else (390, 844)
adb('shell', 'wm', 'size', f'{width}x{round(width * tall / points)}')
adb('shell', 'wm', 'density', str(round(width * 160 / points)))
if COMPACT:
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.3')
def say_in_room(words):
    # 子聊天里不能按 ESC：键盘没弹出时它等于返回，会退回主对话。
    tap(wait('^(?:让碧琪做点什么|让 Pinkie 做点什么)$', '输入框'))
    adb('shell', 'input', 'text', words.replace(' ', '%s'))
    typed(words)
    press('发送')


def touch(kind, x, y):
    adb('shell', 'input', 'motionevent', kind, str(x), str(y))


def hold(node):
    x0, y0, x1, y1 = box(node)
    x, y = str((x0 + x1) // 2), str((y0 + y1) // 2)
    adb('shell', 'input', 'swipe', x, y, x, y, '900')
    time.sleep(.8)


def drawer():
    press('子聊天'); wait('^主对话$', '子聊天列表'); time.sleep(.8)


def to_main():
    press('‹ 主对话(?: · .*)?'); wait('^电脑在线$', '回到主对话')


def row(name):
    return wait(f'^{name}(，有新回答)?$', f'子聊天 {name}')


def rooms_tour():
    # 手势导航下，从左缘拖出去就是跟手的返回。
    adb('shell', 'cmd', 'overlay', 'enable', 'com.android.internal.systemui.navbar.gestural', check=False)
    time.sleep(3)
    clip = start_clip('04-rooms')
    drawer(); time.sleep(1); shot('r0-empty'); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
    say('new room')
    wait('^.港赛$', '回答里的子聊天链接', 60); time.sleep(1); shot('r1-main-link')
    press('.港赛'); wait('^‹ 主对话', '从正文链接进子聊天'); time.sleep(1); shot('r2-room')
    say_in_room('work slowly')
    # 等待提示只在前 5 秒；录屏时读一次界面就要好几秒，直接截图，录屏里看。
    time.sleep(1.5)
    shot('r3-waiting')
    wait('写初稿', '子聊天里出回答', 120); time.sleep(1); shot('r4-answered')
    until(lambda: has('发送') and not has('停止'), '回答写完，停止键变回发送键', 120); shot('r4b-done')
    # 拖到一半又拖回去：还在子聊天里。
    touch('DOWN', 2, 1200)
    for x in (120, 300, 520):
        touch('MOVE', x, 1200)
    shot('r5-half-back')
    for x in (300, 80, 2):
        touch('MOVE', x, 1200)
    touch('UP', 2, 1200); time.sleep(1)
    wait('^‹ 主对话', '打断以后还在子聊天'); print('✓ 返回手势能打断')
    adb('shell', 'input', 'swipe', '2', '1200', '900', '1200', '350')
    wait('^电脑在线$', '边缘滑动回主对话'); shot('r6-back'); print('✓ 子聊天：链接进去、等回答、滑回来')
    finish_clip(clip)

    clip = start_clip('05-two-rooms')
    say('homework room')
    wait('^.作业$', '第二个子聊天', 60); press('.作业'); wait('^‹ 主对话', '从链接进子聊天')
    say_in_room('work slowly'); to_main()
    drawer(); tap(row('港赛')); wait('^‹ 主对话', '进港赛'); say_in_room('work slowly'); to_main()
    drawer(); wait('^在干活$', '列表里看得出在干活'); shot('r7-two-working')
    working = sum(label(n) == '在干活' for n in nodes())
    print(f'列表里同时在干活的：{working}')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
    say('room progress')
    wait('现在有这些', '主对话问进展', 60); time.sleep(1); shot('r8-progress')
    time.sleep(20); drawer(); time.sleep(6); shot('r9-unread'); print('✓ 两个子聊天同时跑，主对话问得到进展')
    finish_clip(clip)

    clip = start_clip('06-list')
    press('＋ 开一个子聊天'); wait('^名字$', '起名字'); time.sleep(1)
    type_in('名字', 'trip'); typed('trip'); time.sleep(1); shot('r10-naming'); press('开'); wait('^‹ 主对话', '建好直接进去'); time.sleep(1); shot('r11-created')
    press('帮我理一下下一步'); wait('知道了', '点开场就发出去、有回答', 60); shot('r11b-opened')
    to_main(); drawer()
    press('搜索'); time.sleep(.8); type_in('搜索', 'trip'); typed('trip'); wait('^trip$', '搜得到'); shot('r12-search'); adb('shell', 'input', 'text', 'zzz'); wait('^没有找到$', '搜不到'); time.sleep(.8); shot('r12b-none'); press('取消'); time.sleep(.8)
    hold(row('trip')); wait('^改名$', '长按出操作'); shot('r13-actions')
    press('改名'); time.sleep(.8); key('KEYCODE_MOVE_END'); key('KEYCODE_DEL', 24); adb('shell', 'input', 'text', 'travel'); typed('travel'); time.sleep(.8); shot('r13b-rename'); press('保存')
    row('travel'); print('✓ 改名')
    hold(row('travel')); press('归档'); wait('^已归档 1', '归档收在底部'); time.sleep(.8); shot('r14-archived')
    press('已归档 1.*'); time.sleep(1); shot('r14b-archived-open'); hold(row('travel')); press('恢复'); time.sleep(1.5); row('travel'); print('✓ 归档和恢复')
    hold(row('travel')); press('删除'); wait('删掉后找不回来', '删除要确认'); shot('r15-delete'); press('删除')
    until(lambda: not has('travel'), '删掉以后从列表消失'); shot('r16-deleted'); print('✓ 删除')
    press('studio'); wait('^退出登录$', '账号栏长出菜单', scroll=True); time.sleep(1); shot('r17-account')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1); wait('^电脑在线$', '关掉列表')
    finish_clip(clip)


adb('install', '-r', '-g', apk)
adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
adb('logcat', '-c', check=False)
# 自动填充服务弹的“保存密码”会挡住后面的步骤。
adb('shell', 'settings', 'put', 'secure', 'autofill_service', 'null', check=False)
if os.environ.get('NIGHT') == 'true':
    adb('shell', 'cmd', 'uimode', 'night', 'yes')
# 模拟器刚开机时系统桌面可能卡住，别让它的提示挡住 App。
adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1', check=False)
adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS', check=False)

launch()
ACCOUNT = '账号(?:或邮箱)?'
first = wait(f'^(?:跳过|{ACCOUNT})$', '引导页或登录页')
if label(first) == '跳过':
    guide = None if CARDS_ONLY else start_clip('00-guide-motion')
    time.sleep(1); shot('00-guide')
    press('下一步'); wait('练习收窗', '引导收窗练习'); time.sleep(1); shot('00b-guide-practice')
    press('下一步'); wait('练习接管', '引导接管练习'); time.sleep(1); shot('00c-guide-finish')
    finish_clip(guide)
    press('跳过')
    wait(f'^{ACCOUNT}$', '登录页')
time.sleep(1); shot('00d-login')
if os.environ.get('FILES_ONLY') == 'true' and has('注册'):
    raise SystemExit('注册关闭时仍出现了注册入口')
fill(ACCOUNT, 'studio'); fill('密码', 'wrong-password'); press('登录')
wait('账号或密码不对', '密码错误的提示'); shot('0-signin'); print('✓ 密码错误有提示')


def key(name, times=1):
    for _ in range(times):
        adb('shell', 'input', 'keyevent', name)


def empty(field):
    tap(wait(f'^{field}$', field))
    key('KEYCODE_MOVE_END')
    key('KEYCODE_DEL', 24)


def to_code_step(email):
    press('注册'); type_in('邮箱', email); type_in('邀请码', 'PINKIE-TEST'); shot('12-signup-email')
    press('发验证码'); wait('^验证码$', '填验证码那一步')


def sign_up_tour():
    to_code_step('taken@example.com'); type_in('验证码', 'zzzzzz'); type_in('密码', 'e2e-password'); press('注册并登录')
    wait('验证码不对', '验证码错的提示'); shot('13-signup-wrong-code')
    # 键盘弹出来时按钮不能被挡住。
    adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1', check=False)
    shot('13b-signup-seal')
    tap(wait('^名字$', '名字')); time.sleep(2); shot('14-signup-keyboard'); key('KEYCODE_BACK'); time.sleep(1)
    adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
    # 切去看邮件时进程被系统收掉，回来还停在这一步，填过的都在。
    package = HOME.split('/')[0]
    before = adb('shell', 'pidof', package, check=False)
    key('KEYCODE_HOME'); time.sleep(2); adb('shell', 'am', 'kill', package); time.sleep(2); adb('shell', 'am', 'start', '-W', '-n', HOME)
    wait('^验证码$', '回来还在填验证码那一步', 60); wait('^zzzzzz$', '填过的验证码还在')
    print('✓ 进程被收掉也不丢' if adb('shell', 'pidof', package, check=False) != before else '✓ 切走再回来没丢（进程这次没被收掉）')
    empty('验证码'); type_in('验证码', 'a1B2c3'); type_in('密码', 'e2e-password'); press('注册并登录')
    wait('注册过了', '邮箱已注册的提示'); shot('15-signup-taken')
    press('忘记密码'); wait('^发邮件$', '找回密码页'); time.sleep(1); shot('16-forgot'); press('发邮件'); wait('去邮箱里点链接', '发完邮件'); shot('17-forgot-sent')
    press('返回登录'); empty(ACCOUNT); empty('密码'); print('✓ 注册和找回密码的每一步')


WORKS = os.environ.get('WORKS') == 'true'
if not COMPACT and not CARDS_ONLY and not WORKS and has('注册'):
    sign_up_tour()
else:
    launch()  # 没有注册入口的版本，重开一次清掉刚才填错的
fill(ACCOUNT, 'studio'); fill('密码', 'e2e-password'); press('登录')
wait('^电脑在线$', '登录以后自己连上电脑', 90); time.sleep(2); shot('2-home'); print('✓ 登录就连上了电脑，没有配对这一步')

rooms_tour()
# 样张里剩下的状态：长名字、等确认、断线还能点进去看、手机直连。
say('long room'); wait('^.关于下学期', '长名字子聊天的链接', 90); time.sleep(1); press('^.关于下学期.*'); wait('^‹ 主对话', '长名字子聊天'); time.sleep(1.5); shot('s1-long-empty')
if COMPACT:
    # 样张 ⑰⑱ 是正常字号的小屏，同一页再拍一张。换字号会重开界面，掉出子聊天就再进一次。
    for scale, name in (('1.0', 's1b-long-empty'), ('1.3', '')):
        adb('shell', 'settings', 'put', 'system', 'font_scale', scale); time.sleep(8)
        if not any(label(n).startswith('‹ 主对话') for n in nodes()):
            drawer(); tap(wait('^关于下学期', '长名字子聊天')); wait('^‹ 主对话', '回到长名字子聊天')
        time.sleep(1.5)
        if name:
            shot(name)
say_in_room('submit my work'); wait('等你点头', '子聊天里出确认卡', 90); time.sleep(2); shot('s2-card')
to_main(); drawer(); time.sleep(6); shot('s3-waiting-row'); print('✓ 长名字和等确认')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
with open(work / 'in', 'w') as pipe:
    pipe.write('outage 120\n')
wait('^正在连接电脑$', '断开以后看得出来在连', 60); time.sleep(3)
drawer(); wait('^重试$', '面板里看得出断线', 30); time.sleep(1); shot('s4-offline')
tap(row('港赛')); wait('^‹ 主对话', '断线也能点进旧对话'); time.sleep(2); shot('s5-offline-room'); print('✓ 断线能看旧对话')
to = wait('手机直连', '离线入口', 60); tap(to); wait('手机上直接聊', '直连首页'); time.sleep(2); shot('s6-direct')
drawer(); time.sleep(1); shot('s7-direct-panel'); print('✓ 手机直连')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
# 回来时还停在刚才那个子聊天，先退回主对话。
wait('^‹ 主对话(?: · .*)?$', '服务器恢复后自己连回', 200); time.sleep(2); to_main()
# 名单上三种状态凑齐（样张①）：等确认已经有了，再让作业开工。
# 「没做成」走查里弄不出来（模型报错时电脑端不记失败），直接改电脑端的子聊天记录：只为看这一行长什么样。
drawer(); tap(row('作业')); wait('^‹ 主对话', '进作业'); say_in_room('work slowly'); to_main()
with open(work / 'in', 'w') as pipe:
    pipe.write('fail 港赛\n')
drawer(); end = time.time() + 30
while time.time() < end and not has('没做成'):
    time.sleep(3)
time.sleep(1); shot('s8-failed-row'); print('✓ 没做成' if has('没做成') else '· 没做成没有出现')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
say('many rooms'); wait('开了一批', '一口气开一批子聊天', 400); time.sleep(3)
drawer(); time.sleep(2); shot('s9-many')
for _ in range(4):
    adb('shell', 'input', 'swipe', '400', '1700', '400', '500', '250'); time.sleep(.6)
time.sleep(1); shot('s10-many-end'); print('✓ 二十个以上')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
# 三键导航下从账号栏退出，必须回到登录页；进程和崩溃记录一并留下。
adb('shell', 'cmd', 'overlay', 'enable', 'com.android.internal.systemui.navbar.threebutton', check=False)
time.sleep(3)
before = adb('shell', 'pidof', HOME.split('/')[0], check=False).strip()
drawer(); press('studio'); press('退出登录', scroll=True); time.sleep(1); shot('r18-signout-ask')
press('确认退出', scroll=True); wait(f'^{ACCOUNT}$', '退出后回到登录'); time.sleep(2); shot('r19-signed-out')
print('退出前后的进程号：', before, adb('shell', 'pidof', HOME.split('/')[0], check=False).strip())
print('崩溃记录：', adb('logcat', '-d', '-b', 'crash', check=False)[-4000:] or '（空）')
print('✓ 退出登录')
raise SystemExit(0)

def menu():
    press('菜单')
    wait('^(?:本周用量(?:已用完)?|会员 ›)$', '菜单里的用量')
    time.sleep(1.2)


def letter_tour():
    clip = start_clip('30-letters')
    if has('展开工具栏'):
        press('展开工具栏')
    press('工作台')
    wait('^任务$', '任务邮票'); time.sleep(3); shot('30-work')
    press('作品'); time.sleep(1); shot('31-files')
    press('摘录'); time.sleep(1); shot('32-clippings')
    if has('展开工具栏'): press('展开工具栏')
    press('记忆'); time.sleep(2); shot('33-memory')
    if has('展开工具栏'): press('展开工具栏')
    press('聊天'); time.sleep(1)
    menu(); shot('9-menu')
    press('(?:升级|会员 ›)'); wait('^兑换码$', '档位页'); time.sleep(1); shot('12-plans')
    adb('shell', 'input', 'swipe', '500', '1700', '500', '500', '300')
    time.sleep(1); shot('12b-plans-end')
    if has('Plus'):
        press('Plus'); time.sleep(1); shot('12c-ticket')
    press('返回'); time.sleep(1)
    menu(); press('每日早晚报 ›', scroll=True)
    wait('^早晚报$', '早晚报'); time.sleep(3); shot('34-post')
    if has('每日早晚报') and not has('早报'):
        press('每日早晚报'); time.sleep(2); shot('34b-post-on')
        if has('早报'):
            press('早报'); time.sleep(1); shot('34c-post-clock')
            press('取消'); time.sleep(1)
            if COMPACT:
                press('(?:送信|现在送)', scroll=True)
                wait('^送早报$', '选择要送的信', scroll=True); shot('34d-post-select')
                press('送早报'); wait('看全文', '收到主会话的早报', 45)
                shot('34e-envelope'); tap(wait('看全文', '信封')); time.sleep(1); shot('34f-open')
                adb('shell', 'input', 'swipe', '500', '1700', '500', '600', '350')
            press('每日早晚报', scroll=True)
    press('返回'); time.sleep(1)
    menu(); press('资料 ›'); wait('^(?:我的资料|资料|个人资料)$', '资料页')
    time.sleep(2); shot('35-profile')
    if COMPACT and has('简洁'):
        press('简洁'); time.sleep(.6); shot('35b-profile-edit')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.5)
    menu(); press('电脑', scroll=True); wait('^(?:已连接|连接|我的电脑|电脑)$', '电脑页')
    time.sleep(2); shot('10-computers'); press('返回'); time.sleep(1)
    menu(); press('检查更新', scroll=True)
    wait('^更新$', '更新页'); time.sleep(1); shot('36-update-check'); time.sleep(5); shot('36-update'); press('返回'); time.sleep(1)
    if has('退出登录') or has('首页背景') or has('检查更新'):
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
    finish_clip(clip)


def small_night_tour():
    # Real gateway writes, isolated account. Put the model-independent paths first.
    press('记忆'); wait('^还没有记忆$', '空的记忆页')
    for title, pinned in [('Science', True), ('Physics', False)]:
        press('新增记忆'); wait('^记一条$', '记忆编辑')
        time.sleep(1); shot('33a-memory-editor')
        type_in('记忆内容（不存密码或密钥）', title)
        wait('^' + title + '$', '记忆内容完整')
        if pinned:
            press('置顶优先参考')
        press('保存'); wait('^清空$', '记忆落盘'); wait(title, '保存的记忆出现在列表')
        time.sleep(2)
    shot('33b-memory-filled')
    press('聊天'); time.sleep(1)
    menu(); press('资料 ›'); wait('^简洁$', '可编辑回复风格')
    press('简洁'); press('保存资料')
    wait('已保存到这台电脑', '保存回复风格'); time.sleep(1); shot('35c-saved')
    press('返回'); time.sleep(1)

    # Leave the desk before the outage. Its last reading must survive the tab being disposed.
    say('are you back')
    wait('我回来了', '生成一条有记录的对话')
    if has('展开工具栏'):
        press('展开工具栏')
    press('工作台'); wait('做过的', '工作台已读到电脑上的任务')
    time.sleep(1); shot('39-before-outage')
    press('聊天'); time.sleep(1)
    (work / 'spent').touch()
    menu(); wait('本周用量已用完', '用量用尽'); shot('12d-no-quota')
    press('升级'); wait('本周用完了', '额度恢复时间'); time.sleep(1); shot('12e-recovery')
    press('兑换'); wait('请填写兑换码', '空兑换码'); shot('12f-empty-code')
    press('返回'); time.sleep(1)
    (work / 'spent').unlink()

    # Simulate an outage only in this workflow's local test stack.
    with open(work / 'in', 'w') as pipe:
        pipe.write('outage 210\n')
    wait('手机直连', '离线入口', 60)
    shot('39-offline')
    if has('展开工具栏'):
        press('展开工具栏')
    press('工作台'); wait('重新连接', '工作台断线')
    wait('上次读取', '断线重开工作台仍有读取时间')
    wait('已结束', '断线仍能看到刚刚完成的任务'); time.sleep(1); shot('39a-work-offline')
    press('聊天'); time.sleep(1)
    menu(); press('资料 ›'); wait('电脑未连接', '断线资料'); time.sleep(1); shot('39b-profile-offline')
    press('返回'); time.sleep(1)
    menu(); press('每日早晚报 ›', scroll=True); wait('电脑未连接', '断线早晚报'); time.sleep(1); shot('39c-post-offline')
    press('返回'); time.sleep(1)
    tap(wait('手机直连', '直连聊天入口'))
    wait('手机上直接聊', '直连首页'); time.sleep(1); shot('39d-direct')
    print('夜间小屏资料、用量、断线和直连走查通过')


def attachment_tour():
    # Give the app real content URIs from this disposable emulator. The drafts are never sent.
    image = next(Path('cle-core/apps/android/app/src/main/res').glob('*/charm_haze.png'))
    for filename, data in [('Sky.png', image.read_bytes()),
                           ('Club_report_with_a_long_title.txt', b'club report'),
                           ('Empty.txt', b''),
                           ('Large.txt', bytes(10 * 1024 * 1024 + 1))]:
        # The system picker grants access to non-media files. A shell-created MediaStore
        # URI can list the right name yet deny access to its bytes on Android 14.
        local = work / filename
        local.write_bytes(data)
        remote = '/sdcard/Download/' + filename
        adb('push', str(local), remote)
        adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', 'file://' + remote)
        time.sleep(2)
        press('加图片或文件'); press('文件')
        time.sleep(2)
        stem = filename.split('.')[0]
        prefix = stem[:8]
        if not any(prefix in label(n) for n in nodes()):
            # Recent can omit zero-byte files. Use the Downloads root in DocumentsUI.
            if any('Show roots' in label(n) for n in nodes()):
                press('Show roots')
            if has('Downloads'):
                press('Downloads')
        item = wait(prefix, '文件选择器中的 ' + filename, 20)
        # On a grid a tap on the thumbnail opens a preview. Long press to select
        # the document, then confirm the selection in the system action bar.
        x0, y0, x1, y1 = box(item)
        x, y = str((x0 + x1) // 2), str((y0 + y1) // 2)
        adb('shell', 'input', 'swipe', x, y, x, y, '850')
        time.sleep(1); shot('picker-' + stem)
        press('(?i:select|open|choose|done)', seconds=15)
        time.sleep(2)
        # The image codec names its JPEG after the document URI. The first
        # draft starts empty, so its only remove button belongs to that image.
        if filename == 'Sky.png':
            wait(r'^移除 .+', '图片进入空草稿', 20)
        elif not data:
            wait('文件是空的', '空文件提示', 20)
        elif len(data) > 10 * 1024 * 1024:
            wait('一次最多发 10 MB', '文件超限提示', 20)
        else:
            wait('^移除 ' + re.escape(filename) + '$', '完整文件名进入草稿', 20)
        shot('38-' + stem)
    document = '移除 Club_report_with_a_long_title.txt'
    press(re.escape(document))
    time.sleep(1)
    remaining = [label(n) for n in nodes() if label(n).startswith('移除 ')]
    if len(remaining) != 1 or document in remaining:
        shot('38-remove-failed')
        raise SystemExit('移除文档后应只留下图片')
    shot('38a-photo-left')
    print('✓ 移除长名文档后仍保留图片')


def works_tour():
    if has('展开工具栏'):
        press('展开工具栏')
    press('工作台'); wait('^任务$', '任务邮票')
    press('作品')
    wait(r'^招新海报-第二版\.png$', '作品列表中的图片')
    wait('物理实验报告', '多行文件名')
    wait('版本 2', '更新后的作品版本')
    time.sleep(2); shot('31a-works')
    press(r'招新海报-第二版\.png')
    wait('^作品预览$', '图片通过电脑分块传输后能预览')
    time.sleep(1); shot('31b-preview')
    press('返回')
    tap(wait('物理实验报告', '返回后还有文档'))
    wait('第 3 组', '文档预览显示最新内容')
    time.sleep(1); shot('31c-report')
    print('✓ 作品：多行吊牌、实际图片下载和第二版文档预览')


if WORKS and not CARDS_ONLY:
    works_tour()
    sys.exit(0)

if os.environ.get('FILES_ONLY') == 'true':
    attachment_tour()
    sys.exit(0)

if not CARDS_ONLY and COMPACT and os.environ.get('NIGHT') == 'true':
    small_night_tour()
    sys.exit(0)

if not CARDS_ONLY:
    letter_tour()
    press('加图片或文件'); time.sleep(1); shot('37-attachments')
    key('KEYCODE_BACK'); time.sleep(1)


def todo_tour():
    press('菜单'); wait('^(?:本周用量(?:已用完)?|会员 ›|记忆)$', '菜单打开'); time.sleep(.8)  # 等面板滑完再看有没有待办
    if not has('待办'):  # 还没有待办页的版本
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1); return
    clip = start_clip('20-todos')
    press('待办'); wait('^还没有待办$', '空的待办页'); time.sleep(1.2); shot('20-todos-empty')
    if COMPACT:
        press('(?:记一件|新建)'); wait('^什么事$', '待办编辑'); time.sleep(1); shot('23-todos-editor')
        key('KEYCODE_BACK'); time.sleep(1); press('返回'); time.sleep(1)
        finish_clip(clip)
        return

    def add(title, day=None):
        press('(?:记一件|新建)')
        # 这张表单在云端模拟器上每敲一个字都慢，一次灌太长，排队的按键会被系统丢掉：分段打，每段看着字进框。
        words = title.split(' ')
        type_in('什么事', ' '.join(words[:3]).replace(' ', '%s'))
        for end in range(3, len(words), 3):
            wait(f'^{" ".join(words[:end])}$', f'字进框 {end}')
            adb('shell', 'input', 'text', ('%s' + ' '.join(words[end:end + 3])).replace(' ', '%s'))
        if day:
            press(day)
        wait(f'^{title}$', f'字打全了 {title}')
        press('保存'); wait(f'^{title}$', f'记下了 {title}'); time.sleep(1)

    add('Math homework', '今天')
    add('Pay dorm fee', '明天')
    add('Physics lab report with all raw data tables and the error analysis part', '后天' if has('后天') else '明天')
    add('Return library book')
    add('Club signup form', '明天')
    shot('21-todos-many')
    press('(?:做完了|完成)'); bar = wait('^撤销$', '做完以后能撤销'); shot('22-todos-done'); tap(bar); wait(  # 撤销条只停几秒，找到就点，不再重新找
        '^Math homework$', '撤销回来')
    press('Pay dorm fee'); wait('^删除$', '修改'); time.sleep(1); shot('23-todos-editor')
    press('删除'); tap(wait('^撤销$', '删掉能撤销')); wait('^Pay dorm fee$', '删掉的回来了')
    press('记一件'); wait('^什么事$', '空白的编辑'); time.sleep(1); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.2)
    shot('24-todos-before-pull')
    title = wait('^待办$', '待办页的下拉把手')
    x0, y0, x1, y1 = box(title)
    x, y = str((x0 + x1) // 2), str((y0 + y1) // 2)
    adb('shell', 'input', 'swipe', x, y, x, '2050', '700'); time.sleep(3)
    if has('记一件') or has('下一件'):
        print('✗ 下拉一次没缩回待办页'); shot('25-todos-pull-failed')
        adb('shell', 'input', 'swipe', '700', '230', '700', '2200', '900'); time.sleep(3)
    wait('^电脑在线$', '下拉缩回首页')
    menu(); press('待办', scroll=True); wait('^Math homework$', '再进来还在'); time.sleep(1); press('返回'); time.sleep(1.5)
    finish_clip(clip)
    print('✓ 待办：空、记、做完撤销、改删撤销、缩回')


if not CARDS_ONLY:
    todo_tour()
chat_clip = start_clip('01-chat')
say('submit my work')
wait('^等你确认$', '确认卡', 60); shot('3-card-strip')
if COMPACT and not CARDS_ONLY:
    if has('展开工具栏'):
        press('展开工具栏')
    press('工作台')
    wait('返回处理 1 项确认', '工作台的待确认任务')
    wait('^把作品发给组委会$', '待确认标题取自卡片')
    time.sleep(1); shot('30a-work-waiting')
    press('返回处理 1 项确认')
    wait('^查看$', '回到原来的确认卡')
press('查看')
if RECORD:
    # 拉一点会弹回，拉到底缩回卡片里，再点开。
    handle = wait('^等你确认$', '确认信笺标题'); time.sleep(1.2)
    x0, y0, x1, y1 = box(handle)
    x, y = str((x0 + x1) // 2), (y0 + y1) // 2
    adb('shell', 'input', 'swipe', x, str(y), x, str(y + 110), '600'); time.sleep(1.2)
    wait('contest@example.com', '轻拉后回弹'); shot('4a-card-spring')
    adb('shell', 'input', 'swipe', x, str(y), x, '2210', '480'); time.sleep(3)
    if not has('查看'):
        shot('4b-pull-failed'); raise SystemExit('确认卡下拉一次没缩回')
    if has('查看'):
        press('查看')
wait('contest@example.com', '卡片内容'); time.sleep(1); shot('4-card'); press('发送')
wait('作品已经发出去了', '点头以后碧琪接着做', 60); shot('5-approved'); print('✓ 确认卡：看到内容，点头，接着做完')

say('pick for me')
wait('^(碧琪|Pinkie ?)想问你$', '提问卡', 60); time.sleep(1); shot('5a-question-strip')
if any(label(n) == '查看' for n in nodes()):  # 旧版先打开整页再选
    press('查看'); press('视频'); time.sleep(.5); shot('5b-question'); press('发送')
else:
    press('视频'); shot('5b-question')
wait('那就先做视频', '选完以后接着做', 60); print('✓ 提问卡：选一个，接着做')

finish_clip(chat_clip)
if CARDS_ONLY:
    if WORKS:
        works_tour()
    sys.exit(0)
if COMPACT:
    compact_reply = start_clip('03-return')
    say('tell me slowly')
    wait('开头一句', '流式回复'); shot('7a-writing')
    wait('最后一句', '正式回复'); time.sleep(2); shot('7b-written')
    finish_clip(compact_reply)
    if has('展开工具栏'): press('展开工具栏')
    press('工作台'); wait('^任务$', '任务邮票'); time.sleep(3); shot('30b-work-history')
    press('摘录'); time.sleep(1); shot('32b-clippings-history')
    press('聊天'); time.sleep(1)
    attachment_tour()
    print('小屏大字走查通过')
    sys.exit(0)
desk_clip = start_clip('02-window')
say('use the computer')
small = wait('^电脑小窗口$', '小窗口自己出来', 60); time.sleep(1.5); shot('6-mini'); print('✓ 碧琪一动电脑，小窗口就出来')
# Exercise both directions while the desktop task is still running. After handback it
# can finish between two accessibility reads, legitimately removing the whole tray.
press('展开电脑')
fold = wait('^收起电脑$', '展开后显示收起键')
time.sleep(1.5); shot('6a-expanded'); tap(fold)
wait('^展开电脑$', '收起后显示展开键')
small = wait('^电脑小窗口$', '收起后小窗可以放大')
time.sleep(1.5); shot('6b-folded')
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
if has('键盘'):
    press('键盘')
fill('在电脑上打字', 'hello-from-phone')
wait('^hello-from-phone$', '手机输入框完整显示要送到电脑的文字')
press('打到电脑上')
until(lambda: pc_state().get('text') == 'hello-from-phone', '手机打的字出现在电脑上'); print('✓ 手机打字到了电脑')
time.sleep(3); shot('7-control')
press('交还'); wait('^接管$', '交还成功'); press('返回'); print('✓ 交还')

# 回复边写边显示：最后一句还没出来时，前面的已经在屏幕上。发布的内核带上这个改动以前只报告，不算失败。
# 电脑画面收起时曾经闪退（弹簧冲成负的边距）。开着动效，展开、收起，再等它自己撤掉，App 得还在。
until(lambda: not any(label(n) in ('展开电脑', '收起电脑') for n in nodes()), '电脑画面自己撤掉', 150)
time.sleep(2); wait('让(?:碧琪| Pinkie )做点什么', '电脑画面撤掉以后 App 还在'); print('✓ 电脑画面收起，没有闪退')
finish_clip(desk_clip)
# 录屏时再走一遍首页上每天要做的动作，一步一停，事后能按帧切开。
def find(pattern):
    for node in nodes():
        if re.search(pattern, label(node)):
            return node


def touch(pattern, hold=140, after=1.6):
    node = find(pattern)
    if node is None:
        print('录屏跳过：' + pattern)
        return False
    b = box(node); x, y = str((b[0] + b[2]) // 2), str((b[1] + b[3]) // 2)
    adb('shell', 'input', 'swipe', x, y, x, y, str(hold)); time.sleep(after)
    return True


def back():
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.4)


def keyboard_up():
    return 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method', check=False)


def ensure_home():
    for _ in range(6):
        if find('^菜单$') is not None:
            return
        time.sleep(1)
    print('录屏：回到首页')
    # 在桌面上下滑会拉出通知栏，它盖在 App 上面，重开 App 也不会收。
    adb('shell', 'cmd', 'statusbar', 'collapse', check=False)
    launch()
    for _ in range(30):
        if find('^菜单$') is not None:
            return
        time.sleep(1)


def swipe(x1, y1, x2, y2, ms, after=1.4):
    adb('shell', 'input', 'swipe', str(x1), str(y1), str(x2), str(y2), str(ms)); time.sleep(after)


if RECORD:
    clip = start_clip('10-home-menu')
    if touch('^菜单$'):
        # 侧栏：推一点会弹回，推到底收走。旧版是底部弹层，横着划不动它，再往下拉。
        swipe(700, 1300, 590, 1300, 600); swipe(760, 1300, 60, 1300, 300)
        if find('^使用引导$') is not None:
            swipe(540, 900, 540, 2200, 450)
    if touch('^菜单$'):
        adb('shell', 'input', 'tap', '1040', '1300'); time.sleep(1.6)
        if find('^使用引导$') is not None:
            back()
    touch('^菜单$'); back()
    if touch('^电脑在线$'):
        back()
    finish_clip(clip)
    ensure_home()
    adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1', check=False)
    clip = start_clip('11-home-composer')
    if touch('^让 Pinkie 做点什么$', after=2.2) and keyboard_up():
        back()
    swipe(540, 800, 540, 1700, 350); swipe(540, 800, 540, 1700, 120)
    touch('^回到最新$')
    finish_clip(clip)
    adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
    ensure_home()
    clip = start_clip('12-home-dock')
    # 改前是四个弹层，改后是并排的页面；两边走同一套动作。
    for name in ('任务', '作品', '工作台', '记忆', '课表'):
        touch('^展开工具栏$', after=1.0)
        if touch('^' + name + '$') and not touch('^聊天$'):
            back()
    touch('^收起工具栏$'); touch('^展开工具栏$')
    finish_clip(clip)
    ensure_home()
    clip = start_clip('13-home-screen')
    if touch('^看电脑$', after=3.0):
        back()
    finish_clip(clip)
    ensure_home()

return_clip = start_clip('03-return')
say('tell me slowly')
first = label(wait('开头一句', '慢慢说的回复', 60)); shot('7a-writing')
live = '最后一句' not in first
wait('最后一句', '慢慢说的回复说完', 60); time.sleep(2); shot('7b-written')
finish_clip(return_clip)
print('✓ 回复边写边显示' if live else '· 回复是写完才一次出来的（内核还没带边写边显示）')
if not live and os.environ.get('LIVE_REPLY') == 'true':
    raise SystemExit('回复没有边写边显示')

# 服务器维护：断 40 秒，再有 10 秒只回 502。手机不碰，自己连回来，之前的对话还在，接着能用。
(work / 'reply.json').unlink(missing_ok=True)
with open(work / 'in', 'w') as pipe:
    pipe.write('outage 40\n')
wait('^正在连接电脑$', '断开以后看得出来在连', 40); time.sleep(2); shot('7c-outage')
until(lambda: (work / 'reply.json').exists(), '服务器恢复', 90); back = time.time()
wait('^电脑在线$', '服务器恢复后 40 秒内手机自己连回电脑', 40); print(f'✓ 服务器恢复后 {time.time() - back:.0f} 秒手机自己连回')
wait('最后一句', '断线前的对话还在', 30); shot('7d-back')
say('are you back'); wait('我回来了', '连回以后接着能用', 60); print('✓ 连回以后接着能用')
wait('碧琪到啦', '手机上看到的自称换成了碧琪', 10); print('✓ 手机上看到的自称是碧琪')


# 还没带子聊天的安卓端没有这个键，跳过这一段。
if not has('子聊天'):
    print('· 这个版本的安卓端没有子聊天')
elif not RECORD:
    rooms_tour()

launch()
wait('^电脑在线$', '重开 App 自动连回', 90); time.sleep(2); shot('8-reopened'); print('✓ 重开 App 直接就能用')
press('电脑在线'); wait('^新对话$', '对话列表'); time.sleep(1); shot('11-chats'); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
press('菜单'); press('退出登录', scroll=True); press('确认退出', scroll=True); wait(f'^{ACCOUNT}$', '退出后回到登录'); print('✓ 退出登录')
if has('注册'):
    to_code_step('new@example.com'); type_in('验证码', 'a1B2c3'); type_in('密码', 'e2e-password'); press('注册并登录')
    wait('^(电脑在线|正在连接电脑)$', '注册完自动登录', 90); time.sleep(2); shot('18-signup-done'); print('✓ 注册完直接进去')
print('全部通过')

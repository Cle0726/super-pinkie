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
RECORD = os.environ.get('RECORD_WINDOW') == 'true'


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
    proc.wait(timeout=20)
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
    crash = adb('logcat', '-d', '-b', 'crash', '-v', 'raw', check=False).splitlines()
    print('闪退记录：', *[n for i, n in enumerate(crash) if i < 25 or 'ai.openclaw' in n or 'Exception' in n or 'Error' in n or n.startswith('Caused')][:70], sep='\n')
    print(adb('logcat', '-d', '-t', '150', '*:W', check=False)[-6000:])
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
    say('new room')
    wait('^.港赛$', '回答里的子聊天链接', 60); time.sleep(1); shot('r1-main-link')
    press('.港赛'); wait('^‹ 主对话', '从正文链接进子聊天'); time.sleep(1); shot('r2-room')
    say_in_room('work slowly')
    # 等待提示只在前 5 秒；录屏时读一次界面就要好几秒，直接截图，录屏里看。
    if RECORD:
        time.sleep(1.5)
    else:
        wait('正在落笔构思', '等待提示', 20)
    shot('r3-waiting')
    wait('写初稿', '子聊天里出回答', 60); time.sleep(1); shot('r4-answered')
    until(lambda: has('发送') and not has('停止'), '回答写完，停止键变回发送键', 90); shot('r4b-done')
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
    press('＋ 新开子聊天'); wait('^名字$', '起名字'); time.sleep(1.5); shot('r10-naming')
    type_in('名字', 'trip'); typed('trip'); press('创建'); wait('^‹ 主对话', '建好直接进去'); time.sleep(1); shot('r11-created')
    press('帮我理一下下一步'); wait('知道了', '点开场就发出去、有回答', 60); shot('r11b-opened')
    to_main(); drawer()
    type_in('搜索', 'trip'); typed('trip'); wait('^trip$', '搜得到'); shot('r12-search'); key('KEYCODE_DEL', 4); time.sleep(.5)
    hold(row('trip')); wait('^改名$', '长按出操作'); shot('r13-actions')
    press('改名'); time.sleep(.8); key('KEYCODE_MOVE_END'); key('KEYCODE_DEL', 24); adb('shell', 'input', 'text', 'travel'); typed('travel'); press('保存')
    row('travel'); print('✓ 改名')
    hold(row('travel')); press('归档'); wait('^已归档 · 1', '归档收在底部'); time.sleep(.8); shot('r14-archived')
    press('已归档 · 1.*'); hold(row('travel')); press('恢复'); time.sleep(1.5); row('travel'); print('✓ 归档和恢复')
    hold(row('travel')); press('删除'); wait('删除后找不回来', '删除要确认'); shot('r15-delete'); press('删除')
    until(lambda: not has('travel'), '删掉以后从列表消失'); shot('r16-deleted'); print('✓ 删除')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1); wait('^电脑在线$', '关掉列表')
    finish_clip(clip)
    adb('shell', 'cmd', 'overlay', 'enable', 'com.android.internal.systemui.navbar.threebutton', check=False)
    time.sleep(3)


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
    tap(first)
    wait(f'^{ACCOUNT}$', '登录页')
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
    press('忘记密码'); shot('16-forgot'); press('发邮件'); wait('去邮箱里点链接', '发完邮件'); shot('17-forgot-sent')
    press('返回登录'); empty(ACCOUNT); empty('密码'); print('✓ 注册和找回密码的每一步')


if has('注册'):
    sign_up_tour()
else:
    launch()  # 没有注册入口的版本，重开一次清掉刚才填错的
fill(ACCOUNT, 'studio'); fill('密码', 'e2e-password'); press('登录')
wait('^电脑在线$', '登录以后自己连上电脑', 90); time.sleep(2); shot('2-home'); print('✓ 登录就连上了电脑，没有配对这一步')

def menu():
    # 电脑端支持子聊天时，左上角这个面板上面是子聊天、下面是菜单。
    if not has('子聊天'):
        press('菜单'); return
    press('子聊天')
    end = time.time() + 15
    while time.time() < end and not has('主对话'):
        time.sleep(1)
    if not has('主对话'):
        # 分清是这一下被启动过渡吃掉了，还是真的打不开。
        shot('drawer-not-open')
        print('· 列表没打开，页面上有：', [label(n) for n in nodes() if label(n)])
        press('子聊天')
        wait('^主对话$', '再点一次打开列表', 20)
        print('· 第二次点开了')


def todo_tour():
    menu(); wait('^手机记忆$', '菜单打开', scroll=True); time.sleep(.8)  # 等面板滑完再看有没有待办
    if not has('待办'):  # 还没有待办页的版本
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1); return
    clip = start_clip('20-todos')
    press('待办'); wait('^还没有待办$', '空的待办页'); time.sleep(1.2); shot('20-todos-empty')

    def add(title, day=None):
        press('记一件')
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
    press('做完了'); bar = wait('^撤销$', '做完以后能撤销'); shot('22-todos-done'); tap(bar); wait(  # 撤销条只停几秒，找到就点，不再重新找
        '^Math homework$', '撤销回来')
    press('Pay dorm fee'); wait('^删除$', '修改'); time.sleep(1); shot('23-todos-editor')
    press('删除'); tap(wait('^撤销$', '删掉能撤销')); wait('^Pay dorm fee$', '删掉的回来了')
    press('记一件'); wait('^什么事$', '空白的编辑'); time.sleep(1); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.2)
    shot('24-todos-before-pull')
    adb('shell', 'input', 'swipe', '700', '230', '700', '1700', '500'); time.sleep(3)
    if has('记一件') or has('下一件'):
        print('✗ 下拉一次没缩回待办页'); shot('25-todos-pull-failed')
        adb('shell', 'input', 'swipe', '700', '230', '700', '2200', '900'); time.sleep(3)
    wait('^电脑在线$', '下拉缩回首页')
    menu(); press('待办', scroll=True); wait('^Math homework$', '再进来还在'); time.sleep(1); press('返回'); time.sleep(1.5)
    finish_clip(clip)
    print('✓ 待办：空、记、做完撤销、改删撤销、缩回')


todo_tour()
chat_clip = start_clip('01-chat')
say('submit my work')
wait('^等你确认$', '确认卡', 60); shot('3-card-strip'); press('查看')
if RECORD:
    # 拉一点会弹回，拉到底缩回卡片里，再点开。
    wait('contest@example.com', '卡片内容'); time.sleep(1.2)
    adb('shell', 'input', 'swipe', '540', '1530', '540', '1700', '600'); time.sleep(1.2)
    adb('shell', 'input', 'swipe', '540', '1530', '540', '2250', '300'); time.sleep(3)
    if not has('查看'):
        print('✗ 确认卡下拉一次没缩回'); adb('shell', 'input', 'swipe', '540', '1530', '540', '2300', '600'); time.sleep(3)
    press('查看')
wait('contest@example.com', '卡片内容'); shot('4-card'); press('发送')
wait('作品已经发出去了', '点头以后碧琪接着做', 60); shot('5-approved'); print('✓ 确认卡：看到内容，点头，接着做完')

say('pick for me')
wait('^(碧琪|Pinkie ?)想问你$', '提问卡', 60); time.sleep(1); shot('5a-question-strip')
if any(label(n) == '查看' for n in nodes()):  # 旧版先打开整页再选
    press('查看'); press('视频'); time.sleep(.5); shot('5b-question'); press('发送')
else:
    press('视频')
wait('那就先做视频', '选完以后接着做', 60); print('✓ 提问卡：选一个，接着做')

finish_clip(chat_clip)
# 录屏时下面接管电脑打字那步偶尔丢尾巴（和子聊天无关），子聊天先走，录屏和图才一定拿得到。
if RECORD and has('子聊天'):
    rooms_tour()
desk_clip = start_clip('02-window')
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
if has('键盘'):
    press('键盘')
fill('在电脑上打字', 'hello-from-phone', whole=True); press('打到电脑上')
until(lambda: pc_state().get('text') == 'hello-from-phone', '手机打的字出现在电脑上'); print('✓ 手机打字到了电脑')
time.sleep(3); shot('7-control')
press('交还'); wait('^接管$', '交还成功'); press('返回'); print('✓ 交还')

# 回复边写边显示：最后一句还没出来时，前面的已经在屏幕上。发布的内核带上这个改动以前只报告，不算失败。
# 电脑画面收起时曾经闪退（弹簧冲成负的边距）。开着动效，展开、收起，再等它自己撤掉，App 得还在。
if has('展开电脑'):
    press('展开电脑'); time.sleep(1.5); press('收起电脑'); time.sleep(1.5)
until(lambda: not has('展开电脑') and not has('收起电脑'), '电脑画面自己撤掉', 150)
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
wait('最后一句', '慢慢说的回复说完', 60); shot('7b-written')
finish_clip(return_clip)
print('✓ 回复边写边显示' if live else '· 回复是写完才一次出来的（内核还没带边写边显示）')
if not live and os.environ.get('LIVE_REPLY') == 'true':
    raise SystemExit('回复没有边写边显示')

# 服务器维护：断 40 秒，再有 10 秒只回 502。手机不碰，自己连回来，之前的对话还在，接着能用。
(work / 'reply.json').unlink(missing_ok=True)
with open(work / 'in', 'w') as pipe:
    pipe.write('outage 40\n')
wait('^正在连接电脑$', '断开以后看得出来在连', 40); shot('7c-outage')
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
wait('^电脑在线$', '重开 App 自动连回', 90); time.sleep(2); shot('8-reopened'); print('✓ 重开 App 直接就能用'); time.sleep(6); shot('8b-reopened')
# 会员版菜单显示本周用量，老版本显示积分。
menu(); wait('^本周已用 |^本周用量已用完$|积分$', '菜单里的用量', scroll=True); shot('9-menu')
if any(label(n) == '升级' for n in nodes()):
    press('升级'); wait('^四种档位$', '档位页'); time.sleep(1); shot('12-plans')
    adb('shell', 'input', 'swipe', '500', '1700', '500', '500', '300'); time.sleep(1); shot('12b-plans-end')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1); menu(); print('✓ 能看四档')
# 有单独页面的版本：设置、外观各截一张。
if has('设置'):
    press('设置', scroll=True); wait('^完全访问$', '设置页'); time.sleep(1); shot('9a-settings'); press('返回'); time.sleep(1); menu()
    press('外观', scroll=True); wait('^首页背景$', '外观页'); time.sleep(1); shot('9b-look'); press('返回'); time.sleep(1); menu()
press('我的电脑', scroll=True); wait('^(已连接|连接)$', '我的电脑页'); time.sleep(1); shot('10-computers'); press('返回')
press('电脑在线'); wait('^新对话$', '对话列表'); time.sleep(1); shot('11-chats'); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
menu(); press('退出登录', scroll=True); wait(f'^{ACCOUNT}$', '退出后回到登录'); print('✓ 退出登录')
if has('注册'):
    to_code_step('new@example.com'); type_in('验证码', 'a1B2c3'); type_in('密码', 'e2e-password'); press('注册并登录')
    wait('^(电脑在线|正在连接电脑)$', '注册完自动登录', 90); time.sleep(2); shot('18-signup-done'); print('✓ 注册完直接进去')
print('全部通过')

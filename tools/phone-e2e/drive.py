"""在安卓模拟器里操作碧琪 App：登录就自动连上 → 派活 → 确认卡 → 小窗口 → 大画面接管 → 点按 → 打字 → 交还 → 边写边显示 → 服务器维护后自己连回。

  python3 tools/phone-e2e/drive.py <work> <apk>        电脑侧由 stack.mjs 起，屏幕是 $DISPLAY 上的虚拟桌面
"""
import json, os, re, ssl, subprocess, sys, time, urllib.request, xml.etree.ElementTree as ET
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
    # API 34 的辅助功能树在窗口切换时可能抛出异常，失败后不能继续用上一次的坐标。
    dumped = adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml', check=False)
    if 'dumped to' not in dumped:
        dumped = adb('shell', 'uiautomator', 'dump', '--compressed', '/sdcard/ui.xml', check=False)
        if 'dumped to' not in dumped:
            return []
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
    if RECORD:
        time.sleep(1.5)
    adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE')
    time.sleep(.5)


def verified_input(field, value):
    # 在慢机上分批送键。只补实际输入框缺失的后缀，提交之前必须看到全文。
    tap(wait('^' + field + '$', field))
    for chunk in re.split(r'(?<=-)|(?= )', value):
        adb('shell', 'input', 'text', chunk.replace(' ', '%s'))
        time.sleep(.28)
    for _ in range(3):
        seen = nodes()
        if any(label(n) == value for n in seen):
            return
        partial = next((label(n) for n in seen if n.get('class') == 'android.widget.EditText'
                        and label(n) and value.startswith(label(n))), '')
        if partial:
            adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
            adb('shell', 'input', 'text', value[len(partial):].replace(' ', '%s'))
        time.sleep(.5)
    wait('^' + re.escape(value) + '$', '字打全了 ' + value)


def type_in(field, value):
    # 不按 ESC：注册那几步里它等于返回。
    tap(wait(f'^{field}$', field))
    adb('shell', 'input', 'text', value.replace(' ', '%s'))
    time.sleep(.5)


def has(name):
    for _ in range(3):
        seen = nodes()
        if seen:
            return any(label(n) == name for n in seen)
        time.sleep(.4)
    return False


def press(name, **kw):
    tap(wait(f'^{name}$', f'按钮 {name}', **kw))
    if name == '返回':
        # 从账号栏进来的页面，返回后侧栏可能还开着，收起来再走下一步。
        time.sleep(1)
        for _ in range(3):
            if not (menu_showing() or has('主对话')):
                break
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.2)


MENU_OPEN = '^(?:本周用量(?:已用完)?|会员 ›|升级|每日早晚报(?: ›)?)$'


def menu_showing():
    return any(re.search(MENU_OPEN, label(n)) for n in nodes())


def open_menu():
    # 电脑端支持子聊天时，左上角打开的是会话侧栏，菜单从最底下的账号栏进；不支持时直接是菜单。
    if menu_showing():
        return
    if not has('主对话'):
        if not has('子聊天'):
            press('菜单'); return
        press('子聊天')
    wait('^主对话$', '会话侧栏'); time.sleep(.8)
    press('studio')


def extra(what, steps):
    """样张上有、主流程走不到的状态：拍不到就照实写一行，回到首页接着走，不让整轮中断。"""
    try:
        steps()
    except SystemExit as stop:
        print(f'✗ 没拍到 {what}：{stop}', flush=True)
        for _ in range(4):
            seen = nodes()
            if any(label(n) in ('菜单', '子聊天') for n in seen) and not any(label(n) == '主对话' for n in seen) and any(re.search(r'让(?:碧琪| Pinkie )做点什么|和 Pinkie 聊聊…', label(n)) for n in seen):
                return
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.5)
        launch(); wait('^菜单$', '回到首页', 90)


def flagged(flag, steps):
    """测试电脑读这个标记文件来换一种回答；用完一定删掉。"""
    (work / flag).touch()
    try:
        steps()
    finally:
        (work / flag).unlink(missing_ok=True)


def add_computer(name):
    """同一账号再登记一台没开机的电脑，只在隔离的测试连接服务里。"""
    request = urllib.request.Request('https://127.0.0.1:8443/pinkie/v1/devices', method='POST',
                                     data=json.dumps({'name': name, 'platform': 'windows'}).encode(),
                                     headers={'Content-Type': 'application/json', 'Authorization': 'Bearer e2e-account-token-0123456789'})
    with urllib.request.urlopen(request, context=ssl._create_unverified_context(), timeout=30) as answer:
        answer.read()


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


def stack_cmd(command):
    result = work / 'reply.json'
    result.unlink(missing_ok=True)
    with open(work / 'in', 'w') as pipe:
        pipe.write(command + '\n')
    until(result.exists, command)
    if not json.loads(result.read_text()).get('ok'):
        raise SystemExit('连接控制失败 ' + command)


def launch():
    adb('shell', 'am', 'force-stop', APP)
    adb('shell', 'am', 'start', '-W', '-n', HOME)


def ensure_computer_chat():
    # cle-core#1862 defaults HomeScreen to phone direct chat even when the computer is online.
    # Switch into the computer chat before running computer-gateway / approval / live-screen flows.
    if any(re.search(r'和 Pinkie 聊聊|电脑在处理，可以继续聊', label(n)) for n in nodes()) and has('电脑在线'):
        press('电脑在线')
        wait('^(?:查看电脑对话记录|新对话)$', '对话弹窗')
        if has('查看电脑对话记录'):
            press('查看电脑对话记录')
            wait('^(?:让碧琪做点什么|让 Pinkie 做点什么)$', '切到电脑对话')
        else:
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)


def say(words):
    ensure_computer_chat()
    fill('(?:让碧琪做点什么|让 Pinkie 做点什么)', words)
    press('发送')


if COMPACT:
    width = int(re.findall(r'(\d+)x\d+', adb('shell', 'wm', 'size'))[-1])
    adb('shell', 'wm', 'density', str(round(width * 160 / 360)))
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.3')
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

def menu():
    open_menu()
    wait(MENU_OPEN, '菜单里的用量')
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

    def used_up():
        menu(); wait('本周用量已用完', '用量用尽'); press('升级'); wait('本周用完了', '额度恢复时间'); time.sleep(1); shot('12-plans-out'); press('返回'); time.sleep(1)

    if not COMPACT:
        extra('会员用完', lambda: flagged('spent', used_up))
    menu(); press('每日早晚报 ›', scroll=True)
    wait('^早晚报$', '早晚报'); time.sleep(3); shot('34-post')
    if has('每日早晚报') and not has('早报'):
        press('每日早晚报'); time.sleep(2); shot('34b-post-on')
        if has('早报'):
            press('早报'); time.sleep(1); shot('34c-post-clock')
            press('取消'); time.sleep(1)

            def envelope():
                press('(?:送信|现在送)', scroll=True)
                wait('^送早报$', '选择要送的信', scroll=True); shot('34d-post-select')
                press('送早报'); wait('看全文', '收到主会话的早报', 45)
                time.sleep(2); shot('34e-envelope'); tap(wait('看全文', '信封')); time.sleep(1); shot('34f-open')
                adb('shell', 'input', 'swipe', '500', '1700', '500', '600', '350')

            extra('早报信封', envelope)
            press('每日早晚报', scroll=True)
    press('返回'); time.sleep(1)
    menu(); press('资料 ›'); wait('^(?:我的资料|资料|个人资料)$', '资料页')
    time.sleep(2); shot('35-profile')
    if has('简洁'):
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
        type_in('记什么', title)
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
    ensure_computer_chat()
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
        press('^(?:加图片或文件|添加文件和常用工具)$'); press('文件')
        stem = filename.split('.')[0]
        prefix = stem[:8]
        # Wait for the system file picker to open before checking whether the file is in Recent.
        wait(r'Show roots|Recent|Downloads|' + re.escape(prefix), '系统文件选择器打开', 25)
        if not any(prefix in label(n) for n in nodes()):
            # Recent can omit newly pushed or zero-byte files on Android 14. Use the Downloads root in DocumentsUI.
            if any('Show roots' in label(n) for n in nodes()):
                press('Show roots')
                press('Downloads', seconds=15, scroll=True)
            elif has('Downloads'):
                press('Downloads')
        # 弹下来的通知会盖住选择器顶上的确认键。
        adb('shell', 'settings', 'put', 'global', 'heads_up_notifications_enabled', '0')
        item = wait(prefix, '文件选择器中的 ' + filename, 25)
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
    time.sleep(2); shot('31a-works'); shot('30-work-files')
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
    press('^(?:加图片或文件|添加文件和常用工具)$'); time.sleep(2.5); shot('37-attachments')
    key('KEYCODE_BACK'); time.sleep(1)


def todo_tour():
    open_menu(); wait(MENU_OPEN, '菜单打开'); time.sleep(.8)  # 等面板滑完再看有没有待办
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
        verified_input('什么事', title)
        if day:
            press(day)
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
    open_menu(); press('待办'); wait('^Math homework$', '再进来还在'); time.sleep(1); press('返回'); time.sleep(1.5)
    finish_clip(clip)
    print('✓ 待办：空、记、做完撤销、改删撤销、缩回')


def gesture_tour():
    ensure_computer_chat()
    # 真 App、真连接服务、真内核，模型回答由 stack.mjs 的隔离假模型提供。
    print('手势走查（假模型）', flush=True)
    width, height = map(int, re.findall(r'(\d+)x(\d+)', adb('shell', 'wm', 'size'))[-1])
    y = int(height * .44)

    def x(p):
        return round(width * p)

    def mark(action):
        with (shots / 'gesture-times.txt').open('a') as out:
            print(name, round(time.monotonic() - started, 3), action, file=out)

    def flick(start, end, ms=160):
        return f'input swipe {x(start)} {y} {x(end)} {y} {ms}'

    def title(text):
        until(lambda: any(label(n) == text and box(n)[1] < height * .18 for n in nodes()), '页题 ' + text, 25)

    def link(command):
        result = work / 'reply.json'
        result.unlink(missing_ok=True)
        with open(work / 'in', 'w') as pipe:
            pipe.write(command + '\n')
        until(result.exists, command)
        if not json.loads(result.read_text()).get('ok'):
            raise SystemExit('连接控制失败 ' + command)

    def send(words, field='让 Pinkie 做点什么', keyboard=False, interrupt=False, swipe=True):
        # 一次最多灌入三个词，长文同样断言输入框里的全文。
        tap(wait('^' + field + '$', '输入栏'))
        parts = words.split()
        for i in range(0, len(parts), 3):
            chunk = (' ' if i else '') + ' '.join(parts[i:i + 3])
            adb('shell', 'input', 'text', chunk.replace(' ', '%s'))
            time.sleep(.32)
        # 软键盘开着时模拟器偶尔吞掉末尾几个字母：只补缺的那一段。
        for _ in range(3):
            seen = nodes()
            if any(label(n) == words for n in seen):
                break
            partial = next((label(n) for n in seen if n.get('class') == 'android.widget.EditText'
                            and label(n) and words.startswith(label(n))), '')
            if partial:
                adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
                adb('shell', 'input', 'text', words[len(partial):].replace(' ', '%s'))
            time.sleep(1)
        wait('^' + re.escape(words) + '$', '输入完整', 18)
        if not keyboard:
            adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE')
            time.sleep(.5)
        button = wait('^发送$', '发送键')
        if keyboard:
            # 系统键盘第一次弹出时会换高度，旧坐标会按到回车。等两次实测位置一致。
            previous = None
            def stable_button():
                nonlocal previous, button
                fresh = next((n for n in nodes() if label(n) == '发送'), None)
                if fresh is None or box(fresh)[3] > height * .82:
                    previous = None
                    return False
                button = fresh
                same = box(fresh) == previous
                previous = box(fresh)
                return same
            until(stable_button, '键盘上方的发送键稳定', 35)
        if keyboard and swipe:
            mark('draft swipe')
            adb('shell', flick(.84, .20, 420))
            title('工作台')
            until(lambda: 'mInputShown=false' in adb('shell', 'dumpsys', 'input_method'), '换页收起键盘')
            shot('31-draft-work')
            adb('shell', flick(.16, .86, 420))
            title('电脑在线')
            time.sleep(1.5)
            tap(wait('^' + re.escape(words) + '$', '返回后草稿还在'))
            previous = None
            until(stable_button, '返回后键盘上方的发送键稳定', 35)
        if interrupt:
            link('link-hold')
        mark('send ' + words[:18])
        tap(button)

    def single(*words):
        # 一次读取同时检查每一项，避免在不同帧分别找到两份不完整的气泡。
        seen = []
        for _ in range(3):
            seen = [label(n) for n in nodes()]
            if seen:
                break
        for word in words:
            if seen.count(word) != 1:
                shot('gesture-duplicate')
                raise SystemExit(f'期望一份 {word}，实际 {seen.count(word)}')
        return seen

    name = '30-gesture-deck'
    started = time.monotonic()
    clip = start_clip(name)
    try:
        mark('drag hold release')
        # 一条连续的触摸序列，在 UP 之前留出稳定的停顿，停住时直接截真机帧。
        path = [f'input motionevent DOWN {x(.82)} {y}']
        path.extend(f'input motionevent MOVE {x(.82 - .46 * i / 16)} {y}; sleep .035' for i in range(1, 17))
        path.extend(['sleep .8', 'screencap -p /sdcard/held.png', 'sleep .35', f'input motionevent UP {x(.36)} {y}'])
        adb('shell', '; '.join(path))
        adb('pull', '/sdcard/held.png', str(shots / '30-held.png'))
        time.sleep(1)
        title('电脑在线')
        mark('fast left')
        adb('shell', flick(.84, .20))
        title('工作台')
        shot('30-gesture-work')
        mark('interrupt')
        adb('shell', flick(.82, .21, 160) + '; sleep .045; ' + flick(.17, .91, 155))
        time.sleep(2.2)
        # 接手一刻的页位置取决于云端绘制速度，最终应回到工作台或聊天，不能留在记忆。
        if any(label(n) == '记忆' and box(n)[1] < height * .18 for n in nodes()):
            raise SystemExit('反向手势没有接住')
        if not has('电脑在线'):
            adb('shell', flick(.17, .90))
        title('电脑在线')
        mark('drawer')
        adb('shell', flick(.12, .84, 580))
        wait('^完全访问$', '右拉展开侧栏', 20)
        shot('30-drawer')
        adb('shell', flick(.72, .07, 850))
        time.sleep(2.4)
        until(lambda: not has('完全访问'), '推回侧栏')
    finally:
        finish_clip(clip)

    # 单独一条对话，让后面的确认卡与接管回归仍从原来的空主对话开始。
    press('电脑在线')
    press('新对话')
    wait('^查看历史会话$', '独立走查对话')
    time.sleep(2)
    name = '31-gesture-send'
    started = time.monotonic()
    clip = start_clip(name)
    try:
        adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1')
        send('gesture short', keyboard=True)
        wait('收到短句', '短句回答')
        shot('31-ime')
        adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0')
        adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE')
        time.sleep(1)
        send('gesture long please organize all my notes into a weekly reading plan with breaks and three short reviews before dinner')
        wait('长文已收到', '多行回答')
        send('gesture code')
        code = wait('deckSample', '真实代码块')
        left, top, right, bottom = box(code)
        cy = (top + bottom) // 2
        mark('code')
        adb('shell', 'input', 'swipe', str(min(right - 5, x(.78))), str(cy), str(max(left + 5, x(.15))), str(cy), '185')
        time.sleep(1)
        title('电脑在线')
        wait('deckSample', '代码块上横滑仍是聊天')
        shot('31-code')
        finish_clip(clip)
        clip = None
        adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '1')
        name = '33-gesture-burst'
        started = time.monotonic()
        clip = start_clip(name)
        mark('normal speed')
        send('burst one')
        send('burst two')
        wait('第一条收到', '连发时保留第一条回复', 12)
        wait('第二条收到', '连发第二条回复', 75)
        single('burst one', 'burst two')
        shot('31-burst')
    finally:
        adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0')
        finish_clip(clip)

    adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '4')
    # 把本轮停在半页时的真实截图和一份小文本通过系统分享交给输入栏。
    # 使用隔离模拟器的 MediaStore，避免给 App 添加测试入口或额外权限。
    def share(collection, filename, mime, source):
        store = 'content://media/external/' + collection
        adb('shell', 'content', 'insert', '--uri', store, '--bind', '_display_name:s:' + filename,
            '--bind', 'mime_type:s:' + mime)
        entries = adb('shell', 'content', 'query', '--uri', store, '--projection', '_id:_display_name')
        entry = next((row for row in entries.splitlines() if '_display_name=' + filename in row), '')
        found = re.search(r'_id=(\d+)', entry)
        if not found:
            raise SystemExit('系统媒体库没有创建 ' + filename)
        uri = store + '/' + found.group(1)
        adb('shell', f'content write --uri {uri} < {source}')
        adb('shell', 'am', 'start', '-W', '-n', HOME, '--activity-single-top', '-a', 'android.intent.action.SEND',
            '--grant-read-uri-permission', '-d', uri, '-t', mime, '--eu', 'android.intent.extra.STREAM', uri)

    name = '34-gesture-files'
    started = time.monotonic()
    clip = start_clip(name)
    try:
        adb('shell', 'echo reading > /data/local/tmp/reading.txt')
        share('downloads', 'notes.txt', 'text/plain', '/data/local/tmp/reading.txt')
        wait(r'^notes\.txt$', '文件进输入栏')
        share('images/media', 'deckshot.png', 'image/png', '/sdcard/held.png')
        until(lambda: any(label(n).endswith('.jpg') for n in nodes()) and has('notes.txt'), '图片和文件都进输入栏')
        shot('34-files-ready')
        adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1')
        tap(wait('^让 Pinkie 做点什么$', '输入栏')); time.sleep(3); shot('34b-files-keyboard')
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.5)
        adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0')
        send('gesture files')
        wait('图文已收到', '图片、文件和说明一起发送', 60)
        wait('^图片$', '气泡中有图片')
        wait('notes.txt', '气泡中有文件')
        wait('^发送$', '附件回复完成')
        labels = single('gesture files', '图片', 'notes.txt')
        if any(re.search(r'media://inbound/|EXTERNAL_UNTRUSTED_CONTENT', item) for item in labels):
            raise SystemExit('历史回传将附件标记写进了气泡')
        shot('34-files-sent')
        adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '0')
        time.sleep(1)
        mark('reduce')
        send('gesture instant')
        wait('已直接收到', '关闭动画也能发送')
        single('gesture instant')
        shot('34-reduced')
    finally:
        finish_clip(clip)
    adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '4')
    # 电脑主对话没有手机记忆路由前置条件。只断连接服务，直连假模型仍可到达。
    press('电脑在线')
    press('电脑主对话 · 电脑记忆')
    time.sleep(2)
    name = '32-gesture-retry'
    started = time.monotonic()
    clip = start_clip(name)
    try:
        send('retry desktop', interrupt=True)
        # 界面树要等动画安静才返回，读到按钮时网络请求可能已经超时。
        # 由转发层确认已经有数据在路上，随后断开真实连接。
        until((work / 'in-flight').exists, '转发层收到待发送数据', 12)
        mark('link down')
        link('link-down')
        wait('^正在连接电脑$', '电脑连接中断')
        wait('^重试 ›$', '断线后气泡可重试', 30)
        wait('^没发出去$', '气泡下写着没发出去')
        single('retry desktop')
        mark('desktop failed')
        shot('32-desktop-failed')
        press('手机直连 ›')
        wait('^手机直连$', '转到直连')
        time.sleep(5); shot('39e-direct-empty')  # 动画放慢了 4 倍，等页面进完再拍
        (work / 'direct-down').touch()
        send('retry direct', '和 Pinkie 聊聊…')
        wait('^这条没有完成$', '直连回复中断的信笺')
        wait('^重试$', '信笺上的重试')
        shot('32-direct-failed')
        (work / 'direct-down').unlink()
        mark('retry direct')
        press('重试')
        wait('手机重试成功', '直连重试')
        single('retry direct')
        mark('direct answered')
        shot('32-direct-ok')
        link('link-up')
        wait('^电脑在线$', '电脑恢复', 65)
        wait('^重试 ›$', '失败气泡在恢复后仍在')
        mark('retry desktop')
        press('重试 ›')
        wait('电脑重试成功', '电脑重试')
        single('retry desktop')
        shot('32-desktop-ok')
        press('电脑在线')
        press('手机主对话 · 手机记忆')
        time.sleep(2)
    finally:
        finish_clip(clip)

    # 发送气泡特写：电脑对话和手机直连各发两次，原速一次、10 倍慢放一次（软件渲染帧少）。
    def closeup(route, field):
        for speed, tag in (('1', 'normal'), ('10', 'slow')):
            adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', speed)
            time.sleep(1)
            mark(f'closeup {route} {tag}')
            send(f'closeup {route} {tag}', field, keyboard=True, swipe=False)
            wait('晚上留半小时核对一遍', f'{route} {tag} 回复说完', 60)
            time.sleep(2)

    name = '36-send-closeup'
    started = time.monotonic()
    clip = start_clip(name)
    try:
        press('电脑在线')
        press('电脑主对话 · 电脑记忆')
        time.sleep(2)
        # 带着软键盘发：字是从键盘上方的输入框里托起来的。
        adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1')
        closeup('main', '让 Pinkie 做点什么')
        # 直连只在电脑不在时出现。
        link('link-down')
        wait('^正在连接电脑$', '电脑连接中断')
        press('手机直连 ›')
        wait('^手机直连$', '转到直连')
        time.sleep(2)
        closeup('direct', '和 Pinkie 聊聊…')
        link('link-up')
        wait('^电脑在线$', '电脑恢复', 65)
        press('电脑在线')
        press('手机主对话 · 手机记忆')
        time.sleep(2)
    finally:
        adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0')
        adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '4')
        finish_clip(clip)
    print('✓ 半途停住、回弹、快划、反向、侧栏、代码块、长短句、连发、断线、两路重试、图文附件、关闭动画、发送特写', flush=True)


if RECORD and not (CARDS_ONLY or COMPACT):
    # 软件渲染下连续两帧可能相隔数百毫秒。仅诊断片段用系统 4 倍慢放，连发与后续回归原速。
    scale = adb('shell', 'settings', 'get', 'global', 'animator_duration_scale').strip()
    adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '4')
    try:
        gesture_tour()
    finally:
        if scale == 'null':
            adb('shell', 'settings', 'delete', 'global', 'animator_duration_scale')
        else:
            adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', scale)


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
def desk_history_states():
    if has('展开工具栏'):
        press('展开工具栏')
    press('工作台'); wait('做过的', '做过的任务'); time.sleep(2); shot('30d-work-history')
    press('摘录'); time.sleep(1.5); shot('32a-clippings')
    for _ in range(2):  # 勾两条，出现「分享 / 复制」
        mark_off = next((node for node in nodes() if label(node).startswith('○')), None)
        if mark_off is None:
            break
        tap(mark_off)
    wait('^分享 2 条$', '勾两条后的分享键', 10); time.sleep(.8); shot('32c-clippings-picked')
    press('清空')
    press('任务'); press('聊天'); time.sleep(1.5)


extra('做过的任务和摘录', desk_history_states)


# 硬键盘模拟器里，输入框有焦点时底下挂着一条输入法，挡着要拍的页面。
def ime_state():
    return [line.strip() for line in adb('shell', 'dumpsys', 'input_method', check=False).splitlines()
            if re.search(r'mInputShown|mImeWindowVis|mShowRequested', line)][:8]


def ime_bar():
    # 只有硬键盘时 mInputShown 是假的，可底下那一条照样占地方；看它的可见位。
    return any('mInputShown=true' in line or re.search(r'mImeWindowVis=(?:0x)?[2367]\b', line) for line in ime_state())


def drop_keyboard():
    # 硬键盘的模拟器里，输入框一有焦点底下就挂一条输入法，返回键收不掉；开侧栏时 App 会让输入框丢焦点。
    if ime_bar():
        press('(?:菜单|子聊天)'); time.sleep(1.5)
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1.5)
    print('输入法：', ime_state(), flush=True)


desk_clip = start_clip('02-window')
if RECORD:
    (work / 'checking-window').touch()
say('use the computer')
drop_keyboard()
small = wait('^电脑小窗口$', '小窗口自己出来', 60); time.sleep(1.5); shot('6-mini'); print('✓ 碧琪一动电脑，小窗口就出来')
# Exercise both directions while the desktop task is still running. After handback it
# can finish between two accessibility reads, legitimately removing the whole tray.
# 顶栏还在滑下来时按坐标会点偏，点进全屏。两次读到同一个位置再按。
def steady(name):
    previous = None
    def same():
        nonlocal previous
        node = next((n for n in nodes() if label(n) == name), None)
        if node is None:
            return False
        still = box(node) == previous
        previous = box(node)
        return still
    until(same, name + ' 位置稳定', 35)
    press(name)


# 键盘开着点展开：收掉键盘原地展开，不进全屏。
tap(wait('^让(?:碧琪| Pinkie )做点什么$', '输入框'))
until(ime_bar, '输入法挂出来', 15)
steady('展开电脑')
fold = wait('^收起电脑$', '展开后显示收起键')
until(lambda: not ime_bar(), '展开时键盘收掉', 15)
time.sleep(1.5); shot('6a-expanded'); tap(fold)
wait('^展开电脑$', '收起后显示展开键')
small = wait('^电脑小窗口$', '收起后小窗可以放大')
time.sleep(1.5); shot('6b-folded')
tap(small); wait('^接管$', '大画面'); time.sleep(4)
until(lambda: all(min(pc_state().get(key, [0])) > 0 for key in ('button', 'box')), '测试窗口布局完成')
# 慢机器上测试窗口还没摆好时位置记成 0,0，照着点就点空。
until(lambda: pc_state().get('button', [0, 0]) != [0, 0], '电脑上的测试窗口摆好', 60)
state = pc_state()
print('电脑屏幕：', state)
press('接管'); wait('^交还$', '接管成功'); print('✓ 接管')
# 新版默认进入「鼠标·触控板」模式（点按触发当前虚拟指针而非手指坐标）；
# 确认虚拟鼠标控制栏出现后切到「直点屏幕」，继续做精确坐标点按与输入回归。
if has('鼠标·触控板'):
    wait('^左键$', '虚拟鼠标控制栏')
    press('鼠标·触控板'); wait('^直点屏幕$', '切到直点屏幕'); print('✓ 虚拟鼠标控制栏→直点切换')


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
verified_input('在电脑上打字', 'hello-from-phone')
adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE')
time.sleep(.5)
press('打到电脑上')
until(lambda: pc_state().get('text') == 'hello-from-phone', '手机打的字出现在电脑上'); print('✓ 手机打字到了电脑')
time.sleep(3); shot('7-control')
press('交还'); wait('^接管$', '交还成功'); press('返回'); print('✓ 交还')
time.sleep(1)
if has('这条没有完成'):
    shot('7x-broken')
    print('交还后冒出中断信笺：', adb('logcat', '-d', '-s', 'PinkieChat:W', check=False)[-800:], flush=True)

# 回复边写边显示：最后一句还没出来时，前面的已经在屏幕上。发布的内核带上这个改动以前只报告，不算失败。
# 电脑画面收起时曾经闪退（弹簧冲成负的边距）。开着动效，展开、收起，再等它自己撤掉，App 得还在。
if RECORD or has('展开电脑'):
    # 交还后等大画面退完，再读取小窗口的真实位置。
    time.sleep(1.5)
    press('展开电脑'); time.sleep(1.5); press('收起电脑'); time.sleep(1.5)
    wait('^展开电脑$', '电脑确实已收起')
if RECORD:
    (work / 'checking-window').rename(work / 'checked-window')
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


def desk_at_work():
    dock = wait('^(?:展开工具栏|工作台)$', '展开底栏或工作台', 20)
    if label(dock) == '展开工具栏':
        tap(dock)
        press('工作台', seconds=20)
    else:
        tap(dock)
    wait('^正在做$', '正在做的任务'); time.sleep(1); shot('30c-work-running')
    press('聊天'); time.sleep(1)


extra('正在做的任务', desk_at_work)
wait('最后一句', '慢慢说的回复说完', 60); time.sleep(2); shot('7b-written')
finish_clip(return_clip)
print('✓ 回复边写边显示' if live else '· 回复是写完才一次出来的（内核还没带边写边显示）')
if not live and os.environ.get('LIVE_REPLY') == 'true':
    raise SystemExit('回复没有边写边显示')

# 服务器维护：断 40 秒，再有 10 秒只回 502。手机不碰，自己连回来，之前的对话还在，接着能用。
(work / 'reply.json').unlink(missing_ok=True)
with open(work / 'in', 'w') as pipe:
    pipe.write('outage 40\n')
wait('^(?:正在连接电脑|手机对话)$', '断开以后看得出来在连', 40); time.sleep(2); shot('7c-outage')


def desk_offline():
    if has('展开工具栏'):
        press('展开工具栏')
    press('工作台'); wait('重新连接', '工作台断线'); time.sleep(1); shot('30e-work-offline')
    press('聊天'); time.sleep(1)


extra('工作台断线', desk_offline)
until(lambda: (work / 'reply.json').exists(), '服务器恢复', 90); back = time.time()
wait('^电脑在线$', '服务器恢复后 40 秒内手机自己连回电脑', 40); print(f'✓ 服务器恢复后 {time.time() - back:.0f} 秒手机自己连回')
wait('最后一句', '断线前的对话还在', 30); shot('7d-back')
say('are you back'); wait('我回来了', '连回以后接着能用', 60); print('✓ 连回以后接着能用')
wait('碧琪到啦', '手机上看到的自称换成了碧琪', 10); print('✓ 手机上看到的自称是碧琪')

# 电脑不在的时候，待办、记忆和手机直连照样能用（只断电脑连接，保留云端直连接口）。
stack_cmd('link-down')
wait('^(?:正在连接电脑|手机对话)$', '电脑离线', 40)
offline_clip = start_clip('40-offline')
try:
    menu(); press('待办'); time.sleep(1.5); shot('40a-todos-offline')
    press('(?:记一件|新建)'); verified_input('什么事', 'offline errand'); press('保存')
    wait('offline errand', '没连电脑记下待办'); time.sleep(1); shot('40b-todo-kept')
    press('返回'); time.sleep(1.5)
    if has('展开工具栏'): press('展开工具栏')
    press('记忆'); time.sleep(1.5); shot('40c-memory-offline')
    press('新增记忆'); verified_input('记什么', 'offline note'); press('保存')
    wait('offline note', '没连电脑记下记忆'); time.sleep(1); shot('40d-memory-kept')
    press('聊天'); time.sleep(1)
    # 固定保留：手机直连发一句话。只在手机上跑的路径，电脑端单测照不出来（出过一发就崩）。
    if has('手机直连 ›'):
        press('手机直连 ›'); wait('^(?:手机直连|手机对话)$', '转到直连')
    verified_input('和 Pinkie 聊聊…', 'direct hello')
    adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE'); time.sleep(.5)
    press('发送'); wait('直连收到', '手机直连发一句话有回复', 60); shot('40e-direct-send')
finally:
    finish_clip(offline_clip)
    stack_cmd('link-up')
wait('^电脑在线$', '离线走查后自动连回', 65); print('✓ 没连电脑时待办和记忆能用')

launch()
wait('^电脑在线$', '重开 App 自动连回', 90); time.sleep(2); shot('8-reopened'); print('✓ 重开 App 直接就能用')
press('电脑在线'); wait('^(?:新对话|开始新手机对话)$', '对话列表'); time.sleep(1); shot('11-chats'); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
def two_computers():
    add_computer('书房电脑')
    menu(); press('电脑', scroll=True); wait('书房电脑', '第二台电脑'); time.sleep(1.5); shot('10b-computers-two'); press('返回'); time.sleep(1.5)


def newer_version():
    menu(); press('检查更新', scroll=True); wait('^更新$', '更新页'); wait(r'2\.5\.99', '查到新版本', 40); time.sleep(2); shot('36-update-new')
    press('返回'); time.sleep(1.5)


def plans_unreadable():
    launch(); wait('^电脑在线$', '重开 App', 90)
    open_menu(); time.sleep(2); press('(?:升级|会员 ›)'); wait('^重试$', '会员读不到', 40); time.sleep(1); shot('12-plans-fail')
    press('返回'); time.sleep(1.5)


extra('两台电脑', two_computers)
extra('有新版本', lambda: flagged('newer', newer_version))
extra('会员读不到', lambda: flagged('member-down', plans_unreadable))
launch(); wait('^电脑在线$', '退出前回到首页', 90)
open_menu(); press('退出登录', scroll=True); press('确认退出', scroll=True); wait(f'^{ACCOUNT}$', '退出后回到登录'); time.sleep(1.5); shot('41-signed-out'); print('✓ 退出登录')
if has('注册'):
    to_code_step('new@example.com'); type_in('验证码', 'a1B2c3'); type_in('密码', 'e2e-password'); press('注册并登录')
    wait('^(?:电脑在线|正在连接电脑|手机对话)$', '注册完自动登录', 90); time.sleep(2); shot('18-signup-done'); print('✓ 注册完直接进去')
print('全部通过')

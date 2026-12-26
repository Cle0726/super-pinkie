"""在安卓模拟器里把碧琪手机端的页面和按键逐个走一遍，按前按后各截一张（临时复查用，不进主线）。

  python3 tools/phone-e2e/walk.py <work> <apk>
"""
import atexit, json, os, re, subprocess, sys, time, traceback, xml.etree.ElementTree as ET
from pathlib import Path

work, apk = Path(sys.argv[1]), sys.argv[2]
APP = 'cv.cle0726.pinkie'
HOME = f'{APP}/ai.openclaw.app.MainActivity'
shots = work / 'shots'; shots.mkdir(exist_ok=True)
videos = work / 'shots' / 'video'; videos.mkdir(exist_ok=True)
results = []
count = 0
page = 'start'


def adb(*args, check=False, binary=False, timeout=120):
    done = subprocess.run(['adb', *args], capture_output=True, timeout=timeout)
    if check and done.returncode:
        raise RuntimeError(f'adb {args[0]} 失败：{done.stderr.decode()[-300:]}')
    return done.stdout if binary else done.stdout.decode('utf8', 'replace')


def nodes():
    for _ in range(3):
        adb('shell', 'rm', '-f', '/sdcard/ui.xml')
        adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml')
        raw = adb('exec-out', 'cat', '/sdcard/ui.xml')
        try:
            return list(ET.fromstring(raw[raw.index('<?xml'):]).iter('node'))
        except (ValueError, ET.ParseError):
            time.sleep(1)
    return []


def label(node):
    return node.get('text') or node.get('content-desc') or ''


def box(node):
    return [int(n) for n in re.findall(r'\d+', node.get('bounds'))]


def signature(seen):
    return sorted({(label(n), n.get('bounds'), n.get('checked'), n.get('selected'), n.get('enabled')) for n in seen if label(n) or n.get('clickable') == 'true'})


def shot(name):
    global count
    count += 1
    file = f'{count:03d}-{name}.png'
    (shots / file).write_bytes(adb('exec-out', 'screencap', '-p', binary=True))
    return file


def find(pattern, seen=None, index=-1):
    seen = nodes() if seen is None else seen
    found = [n for n in seen if re.search(pattern, label(n))]
    if not found:
        return None
    return found[index] if -len(found) <= index < len(found) else found[-1]


def wait(pattern, seconds=30, index=-1):
    end = time.time() + seconds
    while time.time() < end:
        seen = nodes()
        if any("isn't responding" in label(n) for n in seen):
            stuck = find('^Wait$', seen)
            if stuck is not None:
                tap(stuck)
                continue
        node = find(pattern, seen, index)
        if node is not None:
            return node
        time.sleep(.8)
    return None


def has(pattern):
    return find(pattern) is not None


def center(node, fx=.5, fy=.5):
    x0, y0, x1, y1 = box(node)
    return int(x0 + (x1 - x0) * fx), int(y0 + (y1 - y0) * fy)


def xy(x, y, settle=.8):
    adb('shell', 'input', 'tap', str(int(x)), str(int(y)))
    time.sleep(settle)


def tap(node, fx=.5, fy=.5, settle=.8):
    xy(*center(node, fx, fy), settle=settle)


def hold(node, ms=900):
    x, y = center(node)
    adb('shell', 'input', 'swipe', str(x), str(y), str(x), str(y), str(ms))
    time.sleep(1)


def swipe(x0, y0, x1, y1, ms=250, settle=1):
    adb('shell', 'input', 'swipe', str(int(x0)), str(int(y0)), str(int(x1)), str(int(y1)), str(ms))
    time.sleep(settle)


def key(name, times=1, settle=.6):
    for _ in range(times):
        adb('shell', 'input', 'keyevent', name)
    time.sleep(settle)


def back(settle=1):
    key('KEYCODE_BACK', settle=settle)


def keyboard_shown():
    return 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method')


def type_text(value):
    adb('shell', 'input', 'text', value.replace(' ', '%s'))
    time.sleep(.6)


def clear_field(n=40):
    key('KEYCODE_MOVE_END', settle=.1)
    key('KEYCODE_DEL', n, settle=.4)


def record(control, status, before='', after='', note=''):
    row = {'page': page, 'control': control, 'status': status, 'before': before, 'after': after, 'note': note}
    results.append(row)
    print(f'[{status}] {page} · {control} {note}', flush=True)
    (shots / 'results.json').write_text(json.dumps(results, ensure_ascii=False, indent=1))


def annotate(kind, title, lines):
    """结果写成这次运行的提示条目，在运行页面上直接能看。"""
    chunks, chunk = [], ''
    for line in lines:
        if len(chunk) + len(line) > 3500 and chunk:
            chunks.append(chunk)
            chunk = ''
        chunk += line + '\n'
    if chunk:
        chunks.append(chunk)
    for number, text in enumerate(chunks[:9], 1):
        body = text.replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')
        print(f'::{kind} title={title} {number}/{len(chunks)}::{body}', flush=True)


def summary():
    good = ('正常', '有反应')
    bad = [r for r in results if r['status'] not in good]
    annotate('error', 'walk-problem', [f"{r['page']} | {r['control']} | {r['status']} | {r['note'][:220]}".replace('\n', ' ') for r in bad])
    pages = {}
    for row in results:
        if row['status'] in good:
            pages.setdefault(row['page'], []).append(row['control'] + ('' if row['status'] == '正常' else '(有反应)'))
    annotate('notice', 'walk-ok', [f"{name}: {'、'.join(done)}" for name, done in pages.items()])
    print(f'::warning title=walk-total::{len(results)} rows, {len(bad)} to look at, {count} shots', flush=True)


atexit.register(summary)


def texts(limit=60):
    return ' | '.join(label(n) for n in nodes() if label(n))[:1200]


def act(control, pattern=None, *, node=None, index=-1, long=False, settle=1.2, expect=None, gone=None, fn=None, seconds=8, note=''):
    """按前截图 → 找到控件 → 按 → 等一下 → 按后截图，记录页面有没有变化。"""
    before = shot(f'{page}-{control}-按前')
    s0 = signature(nodes())
    if node is None and pattern is not None:
        node = wait(pattern, seconds, index)
    if node is None and fn is None:
        record(control, '找不到', before, '', note or f'页面上有：{texts()[:300]}')
        return False
    if fn:
        fn()
        time.sleep(settle)
    elif long:
        hold(node)
    else:
        tap(node, settle=settle)
    after = shot(f'{page}-{control}-按后')
    seen = nodes()
    changed = signature(seen) != s0
    status = '有反应' if changed else '页面没变化'
    if expect is not None:
        if wait(expect, 10) is None:
            status = '没到预期'
            note = f'{note} 预期出现 {expect}；实际：{texts()[:300]}'
        else:
            status = '正常'
            after = shot(f'{page}-{control}-按后到位')
    if gone is not None:
        time.sleep(.5)
        if has(gone):
            status = '没到预期'
            note = f'{note} 预期消失 {gone}'
        elif expect is None:
            status = '正常'
    record(control, status, before, after, note)
    return status not in ('找不到', '没到预期')


def launch(clear=False):
    adb('shell', 'am', 'force-stop', APP)
    if clear:
        adb('shell', 'pm', 'clear', APP)
        adb('shell', 'pm', 'grant', APP, 'android.permission.POST_NOTIFICATIONS')
    adb('shell', 'am', 'start', '-W', '-n', HOME)
    time.sleep(4)


def home():
    """回到首页：关掉一切浮层，不行就重开。"""
    for _ in range(4):
        seen = nodes()
        if find('^菜单$', seen) is not None and find('^新对话$|^手机记忆 ·|^搜索', seen) is None and find('^菜单$', seen).get('bounds'):
            sheet = find('^工作台$|^对话$|^用户信息$|^手机记忆$|^清空手机记忆$|^新增手机记忆$|^编辑手机记忆$', seen)
            if sheet is None:
                return True
        back()
        if 'mCurrentFocus' in adb('shell', 'dumpsys', 'window') and APP not in adb('shell', 'dumpsys', 'window', 'windows')[:200000]:
            break
    launch()
    return wait('^菜单$', 60) is not None


def open_menu():
    home()
    node = wait('^菜单$', 30)
    if node is None:
        return False
    tap(node, settle=1.5)
    return True


def open_profile():
    if not open_menu():
        return False
    node = wait('^个人资料$', 15)
    if node is None:
        return False
    tap(node, settle=2)
    return True


def open_memory():
    home()
    node = wait('^记忆$', 10)
    if node is None:
        open_menu()
        node = wait('^手机记忆$', 10)
    if node is None:
        return False
    tap(node, settle=2)
    return wait('^新增记忆$', 15) is not None


def scroll_sheet(up=True):
    if up:
        swipe(540, 1900, 540, 900, 300)
    else:
        swipe(540, 900, 540, 1900, 300)


def seek(pattern, tries=5):
    """在面板里往下滚到控件出现。"""
    for _ in range(tries):
        node = find(pattern)
        if node is not None:
            return node
        scroll_sheet()
    return None


def say(words):
    field = wait('^让 Pinkie 做点什么$', 30)
    if field is None:
        record(f'发送「{words}」', '找不到', shot(f'{page}-找不到输入框'), '', texts()[:300])
        return False
    tap(field)
    type_text(words)
    if keyboard_shown():
        back(settle=.8)
    send = wait('^发送$', 10)
    if send is None:
        record(f'发送「{words}」', '找不到', shot(f'{page}-找不到发送'), '', texts()[:300])
        return False
    tap(send, settle=1)
    return True


def section(name):
    def wrap(fn):
        global page
        page = name
        print(f'==== {name}', flush=True)
        try:
            fn()
        except Exception as error:
            why = f'{type(error).__name__}: {error}\n{traceback.format_exc()[-600:]}'
            try:
                record('本节出错', '没跑完', shot(f'{name}-出错'), '', why)
            except Exception:
                record('本节出错', '没跑完', note=why)
        try:
            crash = adb('logcat', '-d', '-b', 'crash')
            if APP in crash:
                record('崩溃日志', '崩溃', note=crash[-1500:])
                adb('logcat', '-b', 'crash', '-c')
        except Exception as error:
            print(f'读崩溃日志失败：{error}', flush=True)
        return fn
    return wrap


adb('install', '-r', '-g', apk, check=True)
adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1')
adb('shell', 'settings', 'put', 'secure', 'autofill_service', 'null')
adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1')
adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS')
adb('logcat', '-b', 'all', '-c')

ACCOUNT = '账号(?:或邮箱)?'


@section('01-首启引导')
def onboarding():
    launch(clear=True)
    wait('^下一步$|^账号', 60)
    shot(f'{page}-第1页')
    act('下一步', '^下一步$', expect='边聊，边看')
    panel = wait('^练习收窗$', 10)
    if panel is not None:
        act('练习面板第1下', node=panel, expect='向外甩或轻点')
        act('练习面板第2下', node=wait('^练习收窗$', 5), expect='轻点拉手')
        act('练习面板第3下', node=wait('^练习收窗$', 5), expect='试试轻点')
    act('左滑翻页', fn=lambda: swipe(900, 1400, 150, 1400), expect='想自己来')
    panel = wait('^练习接管$', 10)
    if panel is not None:
        act('接管练习第1下', node=panel, expect='你正在操作')
        act('接管练习第2下', node=wait('^练习接管$', 5), expect='不操作电脑')
    act('上一步', '^上一步$', expect='边聊，边看')
    act('系统返回键', fn=lambda: back(), expect='让自己的电脑')
    act('下一步到第2页', '^下一步$')
    act('下一步到第3页', '^下一步$', expect='^前往登录$')
    act('前往登录', '^前往登录$', expect=ACCOUNT, settle=2.5)
    launch(clear=True)
    act('跳过', '^跳过$', expect=ACCOUNT, settle=2.5)


@section('02-登录注册')
def signin():
    launch()
    if wait('^跳过$', 3) is not None:
        tap(find('^跳过$'), settle=2)
    wait(ACCOUNT, 30)
    shot(f'{page}-登录页')
    act('空着点登录', '^登录$', settle=3)
    tap(wait(f'^{ACCOUNT}$')); type_text('studio')
    shot(f'{page}-键盘弹出时')
    tap(wait('^密码$')); type_text('wrong-password')
    act('密码错点登录', '^登录$', expect='账号或密码不对', settle=3)
    if keyboard_shown():
        back()
    act('忘记密码', '^忘记密码$', expect='^找回密码$')
    act('找回密码-空着发邮件', '^发邮件$')
    tap(wait('^邮箱$')); type_text('me@example.com')
    act('找回密码-发邮件', '^发邮件$', expect='去邮箱里点链接', settle=3)
    act('返回登录', '^返回登录$', expect='^登录$')
    if wait('^注册$', 8) is None:
        record('注册', '找不到', shot(f'{page}-没有注册入口'))
        return
    act('注册', '^注册$', expect='^邀请码$')
    act('注册-上一步', '^上一步$', expect='^登录$')
    act('注册(再进)', '^注册$', expect='^邀请码$')
    act('空着发验证码', '^发验证码$')
    tap(wait('^邮箱$')); type_text('new@example.com')
    tap(wait('^邀请码$')); type_text('PINKIE-TEST')
    shot(f'{page}-注册键盘弹出')
    if keyboard_shown():
        back()
    act('发验证码', '^发验证码$', expect='^验证码$', settle=3)
    act('系统返回键(验证码步)', fn=lambda: back(), note='第一下可能只收键盘')
    if not has('^邀请码$'):
        back()
    act('再发验证码', '^发验证码$', expect='^验证码$', settle=3)
    act('重发倒计时', '秒$|^重发$')
    act('注册并登录-未填', '^注册并登录$')
    act('去登录', '^去登录$', expect='^登录$')


def sign_in_ok():
    launch()
    if wait('^跳过$', 3) is not None:
        tap(find('^跳过$'), settle=2)
    if wait('^菜单$', 5) is not None:
        return True
    field = wait(f'^{ACCOUNT}$', 20)
    if field is None:
        return False
    tap(field); clear_field(); type_text('studio')
    tap(wait('^密码$')); clear_field(); type_text('e2e-password')
    if keyboard_shown():
        back()
    tap(wait('^登录$'), settle=2)
    return True


@section('03-首页')
def home_page():
    sign_in_ok()
    ok = wait('^电脑在线$', 90)
    record('登录后自动连电脑', '正常' if ok is not None else '没到预期', shot(f'{page}-首页'))
    time.sleep(2)
    shot(f'{page}-首页稳定后')
    for notice in ('^允许$', '^Allow$'):
        if has(notice):
            tap(find(notice))
    act('菜单', '^菜单$', expect='^使用引导$|^个人资料$')
    act('菜单-系统返回', fn=lambda: back(), gone='^使用引导$')
    act('菜单(再开)', '^菜单$')
    act('菜单-点外面关', fn=lambda: xy(540, 200), gone='^使用引导$')
    act('顶部名字', '^Pinkie$', expect='^新对话$')
    back()
    act('看电脑', '^看电脑$', expect='^返回$', settle=2)
    time.sleep(3)
    shot(f'{page}-看电脑画面稳定')
    act('看电脑-返回', '^返回$', expect='^菜单$')
    act('状态条「电脑在线」', '^电脑在线$', note='看它打开什么')
    back()
    act('画面放大', '^电脑画面$', expect='^返回$', settle=2)
    back(settle=1.5)
    act('收起电脑(箭头)', '^收起电脑$', expect='^展开电脑$', settle=1.5)
    act('展开电脑(箭头)', '^展开电脑$', expect='^收起电脑$', settle=1.5)
    desk = find('^电脑画面$')
    if desk is not None:
        x, y = center(desk)
        act('上滑画面收起', fn=lambda: swipe(x, y, x, y - 500, 200), expect='^展开电脑$', settle=1.5)
        row = find('^电脑在线$')
        if row is not None:
            rx, ry = center(row)
            act('下滑状态条展开', fn=lambda: swipe(rx, ry, rx, ry + 500, 200), expect='^收起电脑$', settle=1.5)
    handle = find('^电脑在线$')
    if handle is not None:
        hx, hy = center(handle)
        bottom = box(handle)[3]
        act('抽屉拉手点一下', fn=lambda: xy(540, bottom + 75), note='电脑卡片下面的小横条')
        act('抽屉拉手再点一下', fn=lambda: xy(540, 760))
    act('接管', '^接管$', settle=4, expect='^交还$')
    shot(f'{page}-接管后')
    act('交还', '^交还$', settle=3, expect='^接管$')
    act('接管页-返回', '^返回$', expect='^菜单$')
    act('空对话-查看历史会话', '查看历史会话', expect='^新对话$')
    back()


@section('04-底部工具栏和输入框')
def dock():
    home()
    for name, expect in (('任务', '^工作台$'), ('作品', '^工作台$'), ('记忆', '^新增记忆$'), ('课表', None)):
        act(f'工具栏-{name}', f'^{name}$', expect=expect, settle=2)
        if name == '课表':
            shot(f'{page}-课表页')
        back(settle=1.2)
        if not has('^菜单$'):
            home()
    act('收起工具栏', '^收起工具栏$', expect='^展开工具栏$')
    act('展开工具栏', '^展开工具栏$', expect='^收起工具栏$')
    act('加图片或文件', '^加图片或文件$', expect='^图片$')
    act('图片', '^图片$', settle=3)
    back(settle=1.5)
    if not has('^菜单$'):
        back()
    act('加图片或文件(再开)', '^加图片或文件$', expect='^文件$')
    act('文件', '^文件$', settle=3)
    back(settle=1.5)
    home()
    act('空着点发送', '^发送$', note='应当是灰的、不发')
    tap(wait('^让 Pinkie 做点什么$')); time.sleep(1)
    shot(f'{page}-键盘弹出首页')
    type_text('hello')
    shot(f'{page}-打字时')
    clear_field(10)
    if keyboard_shown():
        back()


@section('05-聊天')
def chat():
    home()
    if say('tell me slowly'):
        time.sleep(2)
        shot(f'{page}-回复中')
        act('停止', '^停止$', gone='^停止$', settle=3, note='回复中点停止')
    time.sleep(2)
    if say('long answer'):
        wait('最后一段', 60)
        shot(f'{page}-长回复')
        act('上滑看旧消息', fn=lambda: (swipe(540, 1000, 540, 1900, 200), swipe(540, 1000, 540, 1900, 200)))
        act('回到最新', '回到最新', gone='回到最新$')
    if say('submit my work'):
        node = wait('^等你确认$', 90)
        record('确认卡出现', '正常' if node is not None else '没到预期', shot(f'{page}-确认卡'))
        act('确认卡-查看', '^查看$', expect='contest@example.com')
        act('确认卡-不要', '^不要$', expect='^不同意$')
        act('确认卡-返回', '^返回$', expect='^不要$')
        act('确认卡-发送', '^发送$', index=-1, settle=3, gone='^不要$')
        wait('作品已经发出去了', 60)
        shot(f'{page}-发送后接着做')
    if say('submit my work'):
        wait('^等你确认$', 90)
        act('确认卡-系统返回', fn=lambda: None)
        tap(wait('^查看$'), settle=1.5)
        act('确认卡页-系统返回', fn=lambda: back(), gone='^不要$')
        tap(wait('^查看$'), settle=1.5)
        tap(wait('^不要$'), settle=1)
        act('不同意', '^不同意$', settle=3, gone='^不同意$')
        time.sleep(5)
    if say('pick for me'):
        node = wait('^视频$', 90)
        record('提问卡出现', '正常' if node is not None else '没到预期', shot(f'{page}-提问卡'))
        act('提问卡-直接选视频', '^视频$', settle=3, gone='^自己回答$')
        time.sleep(4)
    if say('pick for me'):
        wait('^视频$', 90)
        act('提问卡-自己回答', '^自己回答$', expect='^发送$')
        act('提问页-选海报', '^海报$', note='选中要有勾')
        act('提问页-发送', '^发送$', settle=3, gone='^自己回答$')
        time.sleep(4)
    if say('make a file'):
        wait('文件写好了', 90)
        shot(f'{page}-写文件后')


@section('06-小窗和接管页')
def live():
    home()
    if not say('use the computer'):
        return
    small = wait('^电脑小窗口$', 90)
    record('电脑小窗口自己出来', '正常' if small is not None else '没到预期', shot(f'{page}-小窗'))
    if small is not None:
        x, y = center(small)
        act('小窗拖到左边', fn=lambda: swipe(x, y, 100, y + 200, 600))
        small = wait('^电脑小窗口$', 5)
        if small is not None:
            x, y = center(small)
            act('小窗甩到右边缘', fn=lambda: swipe(x, y, 1079, y, 120))
            act('拉手-拉回电脑小窗', '^拉回电脑小窗$', expect='^电脑小窗口$', settle=1.5)
        small = wait('^电脑小窗口$', 5)
        if small is not None:
            act('点小窗放大', node=small, expect='^返回$', settle=2)
    if not has('^返回$'):
        tap(wait('^看电脑$', 10), settle=2)
    shot(f'{page}-接管页进来时')
    time.sleep(8)
    shot(f'{page}-接管页8秒后')
    act('更多', '^更多$')
    act('聚焦', '^聚焦$', settle=2)
    act('整屏', '^整屏$', settle=2)
    act('横屏', '^横屏$', settle=3)
    act('竖屏', '^竖屏$', settle=3)
    act('接管', '^接管$', settle=4, expect='^交还$')
    act('键盘', '^键盘$', expect='^在电脑上打字$', settle=2)
    for name in ('保存', '撤销', '复制', '回车', 'Esc'):
        act(f'快捷键-{name}', f'^{name}$', settle=1.5)
    field = wait('^在电脑上打字$', 5)
    if field is not None:
        tap(field); type_text('hello-from-phone')
        shot(f'{page}-接管打字键盘弹出')
        act('打到电脑上', '^打到电脑上$', settle=2)
        if keyboard_shown():
            back()
    act('收起键盘面板', '^收起$', gone='^打到电脑上$')
    shot(f'{page}-接管中画面')
    act('点画面(接管中)', fn=lambda: xy(540, 1000))
    act('交还', '^交还$', settle=3, expect='^接管$')
    act('返回', '^返回$', expect='^菜单$')
    time.sleep(1)
    close = find('^收起画面$')
    if close is not None:
        act('小窗-收起画面', node=close, gone='^电脑小窗口$')
    stop = find('^停止$')
    if stop is not None:
        tap(stop, settle=2)


@section('07-菜单')
def menu():
    open_menu()
    shot(f'{page}-菜单')
    act('个人资料卡片', '^个人资料$', expect='^用户信息$', settle=2)
    open_menu()
    if has('^升级$'):
        act('升级', '^升级$', expect='^四种档位$', settle=2)
        shot(f'{page}-档位页')
        act('档位-未开放购买', '未开放购买', settle=1.5)
        if keyboard_shown():
            back()
        act('档位-空着兑换', '^兑换$', expect='请填写兑换码')
        field = find('^输入兑换码$')
        if field is not None:
            tap(field); type_text('WRONG-CODE')
            shot(f'{page}-兑换码键盘弹出')
            act('档位-错码兑换', '^兑换$', settle=3)
            if keyboard_shown():
                back()
        act('档位-往下滚', fn=lambda: scroll_sheet())
        scroll_sheet(False)
        act('档位-关闭', '^关闭$', expect='^菜单$')
    open_menu()
    before = shot(f'{page}-完全访问-开之前')
    act('完全访问-开', '^完全访问$', settle=3)
    act('完全访问-关', '^完全访问$', settle=3)
    act('每日早晚报-切换', '^每日早晚报$', settle=3)
    act('每日早晚报-再切换', '^每日早晚报$', settle=3)
    act('手机记忆', '^手机记忆$', expect='^新增记忆$', settle=2)
    open_menu()
    act('课表', '^课表$', index=-1, settle=2)
    back(settle=1.2)
    open_menu()
    act('我的电脑', '^我的电脑$', expect='^已连接$|^连接$', settle=2)
    act('我的电脑-已连接', '^已连接$', settle=2)
    open_menu()
    tap(wait('^我的电脑$'), settle=2)
    act('我的电脑-返回', '^返回$', expect='^菜单$')
    for name in ('海风', '松雨', '鸢尾', '花笺'):
        open_menu()
        node = seek(f'^配色 · {name}$')
        act(f'配色-{name}', node=node, settle=2)
        home()
        shot(f'{page}-首页-{name}')
    open_menu()
    node = seek('^选取照片$')
    act('首页背景-选取照片', node=node, settle=3)
    back(settle=1.5)
    open_menu()
    node = seek('^使用引导$')
    act('使用引导', node=node, expect='^下一步$', settle=2)
    act('引导-下一步', '^下一步$')
    act('引导-下一步2', '^下一步$')
    act('引导-回到首页', '^回到首页$', expect='^菜单$', settle=2)


@section('08-个人资料')
def profile():
    open_profile()
    shot(f'{page}-资料页')
    time.sleep(2)
    shot(f'{page}-资料读完后')
    act('更换头像', '^更换头像$', settle=3)
    back(settle=1.5)
    open_profile()
    name = seek('^昵称$')
    if name is not None:
        tap(name)
        type_text('abc')
        shot(f'{page}-昵称键盘弹出')
        if keyboard_shown():
            back()
        act('放弃更改', '^放弃更改$', expect='^重新读取$', settle=2)
        tap(wait('^昵称$') or name)
        type_text('x')
        if keyboard_shown():
            back()
        act('保存资料', '^保存资料$', expect='已保存到这台电脑', settle=3)
    for style in ('简洁', '分步', '自动'):
        node = seek(f'^{style}$')
        act(f'回复风格-{style}', node=node)
    act('重新读取/放弃', '^放弃更改$|^重新读取$', settle=3)
    for row, expect in (('我的电脑', '^已连接$|^连接$'), ('手机记忆', '^新增记忆$'), ('大学课表', None), ('使用引导', '^下一步$')):
        open_profile()
        node = seek(f'^{row}$')
        act(f'资料页-{row}', node=node, expect=expect, settle=2)
        back(settle=1.2)
    open_profile()
    act('资料页-系统返回', fn=lambda: back(), expect='^个人资料$', note='应回到菜单')
    open_profile()
    node = seek('^退出登录$')
    act('资料页-退出登录', node=node, expect='确定退出')
    node = seek('^取消$')
    act('资料页-退出取消', node=node, gone='确定退出')


@section('09-手机记忆')
def memory():
    if not open_memory():
        record('打开手机记忆', '找不到', shot(f'{page}-打不开'), '', texts()[:400])
        return
    shot(f'{page}-空列表')
    act('新增记忆', '^新增记忆$', expect='^新增手机记忆$')
    for kind in ('称呼', '习惯', '决定', '事实', '参考', '偏好'):
        act(f'类型-{kind}', f'^{kind}$', settle=.8)
    act('置顶开关', '^置顶优先参考$')
    act('空着点保存', '^保存$', note='应当灰')
    field = find('记忆内容')
    if field is not None:
        tap(field); type_text('prefer-short-replies')
        shot(f'{page}-记忆键盘弹出')
        if keyboard_shown():
            back()
    act('保存', '^保存$', expect='prefer-short-replies', settle=3)
    act('新增再取消', '^新增记忆$')
    act('编辑页-取消', '^取消$', expect='^新增记忆$')
    act('点记忆卡片', 'prefer-short-replies', expect='^编辑手机记忆$')
    act('删除这条记忆', '删除这条记忆', expect='^确认删除$')
    act('不删', '^不删$', gone='^确认删除$')
    act('编辑页-系统返回', fn=lambda: back(), expect='^新增记忆$', note='应回到记忆列表')
    if not has('^新增记忆$'):
        open_memory()
    tap(wait('prefer-short-replies') or wait('^新增记忆$'), settle=1.5)
    act('删除这条记忆(再)', '删除这条记忆')
    act('确认删除', '^确认删除$', settle=3, gone='prefer-short-replies')
    for text in ('likes-tea', 'studies-at-night'):
        open_memory() if not has('^新增记忆$') else None
        tap(wait('^新增记忆$'), settle=1)
        tap(wait('记忆内容')); type_text(text)
        if keyboard_shown():
            back()
        tap(wait('^保存$'), settle=2.5)
    shot(f'{page}-两条记忆')
    search = find('^搜索手机记忆$')
    if search is not None:
        tap(search); type_text('zzzz')
        time.sleep(2)
        record('搜索没有结果', '正常' if has('没有找到匹配') else '没到预期', shot(f'{page}-搜不到'))
        clear_field(6)
        if keyboard_shown():
            back()
    act('清空', '^清空$', expect='^清空全部$')
    act('清空-取消', '^取消$', expect='^新增记忆$')
    act('清空(再)', '^清空$', expect='^清空全部$')
    act('清空全部', '^清空全部$', settle=3, expect='还没有手机记忆')
    home()


@section('10-对话列表')
def sessions():
    home()
    tap(wait('^Pinkie$'), settle=2)
    shot(f'{page}-列表')
    act('新对话', '^新对话$', expect='查看历史会话', settle=2)
    if say('hello new chat'):
        wait('知道了', 60)
        time.sleep(2)
    tap(wait('^Pinkie$'), settle=2)
    search = wait('^搜索$', 8)
    if search is not None:
        tap(search); type_text('zzzz'); time.sleep(2)
        record('搜对话没结果', '正常' if has('没有找到') else '没到预期', shot(f'{page}-搜不到'))
        clear_field(6)
        if keyboard_shown():
            back()
    row = find('手机记忆 · (?!手机记忆)|hello new chat|新对话.*记忆')
    shot(f'{page}-找行')
    rows = [n for n in nodes() if re.search('^手机记忆 · |^电脑记忆 · ', label(n))]
    if rows:
        act('长按对话', node=rows[0], long=True, expect='^改名$')
        act('对话操作页-系统返回', fn=lambda: back(), expect='^对话$', note='应回到对话列表')
        if not has('^改名$'):
            if not has('^对话$'):
                tap(wait('^Pinkie$'), settle=2)
            again = [n for n in nodes() if re.search('^手机记忆 · |^电脑记忆 · ', label(n))]
            if again:
                hold(again[0])
        act('改名', '^改名$', expect='^保存$')
        field = wait('^名字$', 3)
        tap(field or find('记忆 · |hello'))
        clear_field(30); type_text('renamed-chat')
        if keyboard_shown():
            back()
        act('改名-保存', '^保存$', expect='renamed-chat', settle=3)
        row = wait('renamed-chat', 5)
        if row is not None:
            act('长按改过名的', node=row, long=True, expect='^删除$')
            act('删除', '^删除$', expect='确定删除')
            act('删除-取消', '^取消$', gone='确定删除')
            row = wait('renamed-chat', 5)
            if row is not None:
                hold(row)
                tap(wait('^删除$'), settle=1)
                act('删除-确认', '^删除$', settle=3, gone='renamed-chat')
    else:
        record('长按对话', '找不到', shot(f'{page}-没有可长按的行'), '', texts()[:400])
    act('手机主对话', '^手机主对话 · 手机记忆$', expect='^菜单$')
    tap(wait('^Pinkie$'), settle=2)
    act('电脑主对话', '^电脑主对话 · 电脑记忆$', expect='电脑记忆', settle=2)
    tap(wait('^Pinkie$'), settle=2)
    tap(wait('^手机主对话 · 手机记忆$'), settle=2)


@section('11-工作台')
def workbench():
    home()
    tap(wait('^任务$', 10), settle=4)
    shot(f'{page}-任务页')
    act('刷新', '^刷新$', settle=3)
    node = find('查看本轮')
    if node is not None:
        act('查看本轮作品', node=node, expect='仅看本轮', settle=2)
        act('仅看本轮-显示全部', '仅看本轮', gone='仅看本轮')
    act('页签-作品', '^作品$', index=-1, settle=2)
    shot(f'{page}-作品页')
    search = wait('搜索作品名', 5)
    if search is not None:
        tap(search); type_text('zzzz'); time.sleep(1.5)
        record('搜作品没结果', '正常' if has('没有匹配的文件') else '没到预期', shot(f'{page}-搜不到'))
        clear_field(6)
        if keyboard_shown():
            back()
    item = wait('版本 \\d', 5)
    if item is not None:
        act('打开作品', node=item, expect='^返回$', settle=4)
        act('作品-打开', '^打开$', settle=3)
        back(settle=1.5)
        act('作品-下载', '^下载$', settle=3)
        back(settle=1.5)
        act('作品-分享', '^分享$', settle=3)
        back(settle=1.5)
        act('作品-系统返回', fn=lambda: back(), expect='搜索作品名')
        tap(wait('版本 \\d') or item, settle=3)
        act('作品-返回', '^返回$|^取消$', expect='搜索作品名')
    else:
        record('打开作品', '找不到', shot(f'{page}-没有作品'), '', texts()[:400])
    act('页签-摘录', '^摘录$', expect='^回复$', settle=2)
    for name in ('回复', '附件', '全部'):
        act(f'摘录筛选-{name}', f'^{name}$', settle=1)
    picks = [n for n in nodes() if label(n).startswith('○')]
    if picks:
        act('摘录-选第一条', node=picks[0], expect='清空 1 项')
        picks = [n for n in nodes() if label(n).startswith('○')]
        if picks:
            act('摘录-选第二条', node=picks[0], expect='清空 2 项')
        act('摘录-复制', '^复制$', expect='^已复制$')
        act('摘录-分享', '^分享$', settle=3)
        back(settle=1.5)
        act('摘录-清空', '清空 \\d 项', gone='清空 \\d 项')
    else:
        record('摘录-选一条', '找不到', shot(f'{page}-没有可选'), '', texts()[:400])
    act('工作台-系统返回', fn=lambda: back(), gone='^工作台$')
    tap(wait('^任务$', 10), settle=4)
    act('接管电脑', '^接管电脑$', expect='^返回$', settle=4)
    if has('^交还$'):
        act('工作台接管后-交还', '^交还$', expect='^接管$', settle=3)
    back(settle=2)


@section('12-大字号和小屏')
def big_font():
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.3')
    adb('shell', 'wm', 'size', '720x1280')
    adb('shell', 'wm', 'density', '320')
    launch()
    wait('^电脑在线$', 60)
    time.sleep(3)
    shot(f'{page}-首页')
    tap(wait('^菜单$'), settle=2); shot(f'{page}-菜单')
    scroll_sheet(); shot(f'{page}-菜单往下')
    back()
    open_profile(); time.sleep(2); shot(f'{page}-个人资料')
    back()
    open_memory(); tap(wait('^新增记忆$'), settle=1.5); shot(f'{page}-新增记忆')
    tap(wait('记忆内容')); time.sleep(1); shot(f'{page}-新增记忆键盘'); back(); back()
    home()
    tap(wait('^任务$') or wait('^任务$', 1), settle=3); shot(f'{page}-工作台'); back()
    home()
    tap(wait('^让 Pinkie 做点什么$')); time.sleep(1.5); shot(f'{page}-打字'); back()
    tap(wait('^看电脑$'), settle=3); shot(f'{page}-接管页'); back(settle=1.5)
    home()
    tap(wait('^Pinkie$'), settle=2); shot(f'{page}-对话列表'); back()
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0')
    adb('shell', 'wm', 'size', 'reset')
    adb('shell', 'wm', 'density', 'reset')


@section('13-深色')
def dark():
    adb('shell', 'cmd', 'uimode', 'night', 'yes')
    launch()
    wait('^电脑在线$', 60)
    time.sleep(3)
    shot(f'{page}-首页')
    tap(wait('^菜单$'), settle=2); shot(f'{page}-菜单'); back()
    open_profile(); time.sleep(2); shot(f'{page}-个人资料'); back()
    open_memory(); shot(f'{page}-记忆'); back()
    home()
    tap(wait('^任务$'), settle=3); shot(f'{page}-工作台'); back()
    home()
    tap(wait('^Pinkie$'), settle=2); shot(f'{page}-对话列表'); back()
    adb('shell', 'cmd', 'uimode', 'night', 'no')


@section('14-动效录屏')
def motion():
    launch()
    wait('^电脑在线$', 60)
    time.sleep(3)
    home()
    where = {}
    for name, pattern in (('menu', '^菜单$'), ('title', '^Pinkie$'), ('desk', '^看电脑$'), ('fold', '^收起电脑$'), ('tools', '^收起工具栏$|^展开工具栏$'), ('tasks', '^任务$'), ('mem', '^记忆$'), ('screen', '^电脑画面$')):
        node = find(pattern)
        if node is not None:
            where[name] = center(node)
    for key_ in ('window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'):
        adb('shell', 'settings', 'put', 'global', key_, '1')
    time.sleep(1)

    def clip(name, steps):
        proc = subprocess.Popen(['adb', 'shell', 'screenrecord', '--bit-rate', '1500000', '--time-limit', '60', f'/sdcard/{name}.mp4'])
        time.sleep(1.5)
        for step in steps:
            step()
        time.sleep(1.5)
        adb('shell', 'pkill', '-INT', 'screenrecord')
        proc.wait(timeout=30)
        time.sleep(1.5)
        adb('pull', f'/sdcard/{name}.mp4', str(videos / f'{name}.mp4'))

    def t(name, settle=1.6):
        return lambda: xy(*where[name], settle=settle) if name in where else None

    k = lambda: back(settle=1.6)
    clip('1-菜单开合', [t('menu'), k, t('menu'), lambda: swipe(540, 1500, 540, 2300, 200)])
    clip('2-对话列表和工作台', [t('title'), k, t('tasks'), k, t('mem'), k])
    clip('3-收起展开电脑', [t('fold'), t('fold'), t('tools'), t('tools')])
    clip('4-看电脑开合', [t('screen', 3), k, t('desk', 3), k])
    for key_ in ('window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'):
        adb('shell', 'settings', 'put', 'global', key_, '0')


@section('15-菜单退出登录')
def sign_out():
    open_menu()
    node = seek('^退出登录$')
    act('菜单-退出登录', node=node, settle=3, note='应先二次确认')
    if has('确定退出'):
        act('菜单-退出取消', node=seek('^取消$'), gone='确定退出')
        act('菜单-退出登录(再)', node=seek('^退出登录$'), expect='确定退出')
        act('菜单-确认退出', node=seek('^确认退出$'), settle=4, gone='确认退出')


print('walk done', len(results), 'rows,', count, 'shots')
(shots / 'results.json').write_text(json.dumps(results, ensure_ascii=False, indent=1))

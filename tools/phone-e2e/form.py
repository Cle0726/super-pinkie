"""电脑侧的测试窗口：一个按钮、一个输入框，把状态写进 form.json。"""
import json, os, shutil, subprocess, sys, time, tkinter as tk

out = sys.argv[1]
# Openbox 与 Tk 同时启动时，窗口可能在第一次映射时被撤下。等窗口管理器接管根窗口。
if sys.platform.startswith('linux'):
    if shutil.which('xprop'):
        for _ in range(80):
            wm = subprocess.run(['xprop', '-root', '_NET_SUPPORTING_WM_CHECK'], capture_output=True)
            if b'window id' in wm.stdout:
                break
            time.sleep(.1)
    if shutil.which('xset'):
        subprocess.run(['xset', 's', 'off'], check=True)
root = tk.Tk(); root.geometry('700x420+80+80'); root.title('test')
clicks = [0]
text = tk.StringVar()


def save(*_):
    if not all(w.winfo_viewable() and w.winfo_width() > 1 and w.winfo_height() > 1 for w in (button, box)):
        return
    middle = lambda w: [w.winfo_rootx() + w.winfo_width() // 2, w.winfo_rooty() + w.winfo_height() // 2]
    data = {'w': root.winfo_screenwidth(), 'h': root.winfo_screenheight(), 'button': middle(button), 'box': middle(box), 'clicks': clicks[0], 'text': text.get()}
    with open(out + '.tmp', 'w') as f:
        json.dump(data, f)
    os.replace(out + '.tmp', out)


def clicked():
    clicks[0] += 1; button.configure(text=f'clicked {clicks[0]}', bg='tomato'); save()


button = tk.Button(root, text='press me', font=('', 24), bg='gold', command=clicked); button.pack(fill='x', padx=40, pady=40, ipady=20)
box = tk.Entry(root, textvariable=text, font=('', 24)); box.pack(fill='x', padx=40, ipady=10)
# 不在 Configure 里重入 Tk 布局，只在两控件已经可见时发布真实坐标。
def keep():
    if not root.winfo_viewable():
        root.withdraw()
        root.deiconify()
        root.lift()
    save()
    root.after(1000, keep)


text.trace_add('write', save)
root.bind('<Configure>', lambda _: root.after_idle(save))
root.after(1000, keep)
root.mainloop()

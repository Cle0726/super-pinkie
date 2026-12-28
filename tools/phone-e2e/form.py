"""电脑侧的测试窗口：一个按钮、一个输入框，把状态写进 form.json。"""
import json, os, sys, tkinter as tk

out = sys.argv[1]
root = tk.Tk(); root.geometry('700x420+80+80'); root.title('test')
clicks = [0]
text = tk.StringVar()


def save(*_):
    # A Configure callback can run before mapping. Never publish placeholder coordinates.
    if not all(w.winfo_viewable() and w.winfo_width() > 1 for w in (button, box)):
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
# 窗口什么时候排好、被窗口管理器挪到哪都说不准（慢机器上 800 毫秒还没出来，位置记成 0,0），所以每秒重新记一次。
def keep():
    save(); root.after(1000, keep)


text.trace_add('write', save); button.bind('<Configure>', save); box.bind('<Configure>', save); root.after(800, keep); root.mainloop()

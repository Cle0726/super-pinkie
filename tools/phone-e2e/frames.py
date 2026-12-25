"""把录屏按测试打的时间标记抽帧拼成一张图，每个动作一行。

    python tools/phone-e2e/frames.py <下载的 phone-e2e-ios 目录> <输出.png>   # 要有 ffmpeg 和 Pillow
"""
import io
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageStat

FRAMES, STEP, SPAN, WIDTH = 6, 0.08, 5.0, 250
# 动作本身离标记可能远（测试要先等界面空下来），这几步多看一会儿。
LONG = {'press-and-shake': 7.0, 'agree-pointer-spinner-tick': 8.0, 'latest-appears': 8.0}


def grab(video, at):
    data = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{at:.3f}', '-i', str(video), '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'],
                          capture_output=True, check=True).stdout
    if not data:
        return None
    picture = Image.open(io.BytesIO(data)).convert('RGB')
    return picture.resize((WIDTH, round(picture.height * WIDTH / picture.width)))


def change(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean)


def main(folder, out):
    folder = Path(folder)
    start = float((folder / 'record-start.txt').read_text())
    marks = re.findall(r'PINKIE-MARK (\S+) ([0-9.]+)', (folder / 'test-feel.log').read_text(encoding='utf-8', errors='replace'))
    rows = []
    for name, when in dict(marks).items():
        since = float(when) - start
        shots = []
        for i in range(int(LONG.get(name, SPAN) / STEP)):
            picture = grab(folder / 'feel.mp4', since + i * STEP)
            if picture is not None and (not shots or change(shots[-1][1], picture) > 0.6):
                shots.append((i * STEP, picture))
        # 变化最大的几帧，按时间排回去。
        sizes = [(change(shots[i - 1][1], shots[i][1]) if i else 1e9, i) for i in range(len(shots))]
        rows.append((name, [shots[i] for i in sorted(i for _, i in sorted(sizes, reverse=True)[:FRAMES])]))
    height = max((p.height for _, shots in rows for _, p in shots), default=1)
    sheet = Image.new('RGB', (FRAMES * (WIDTH + 8), max(1, len(rows)) * (height + 34)), (90, 90, 90))
    draw = ImageDraw.Draw(sheet)
    for y, (name, shots) in enumerate(rows):
        for x, (offset, picture) in enumerate(shots):
            draw.text((x * (WIDTH + 8) + 4, y * (height + 34) + 4), f'{name}  +{offset:.2f}s', fill='white')
            sheet.paste(picture, (x * (WIDTH + 8), y * (height + 34) + 24))
    sheet.save(out)
    print(len(rows), 'rows', sheet.size)


if __name__ == '__main__':
    main(*sys.argv[1:3])

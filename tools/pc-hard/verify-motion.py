"""Pixel checks for PowerPoint's own render of the two-slide sunrise."""
from pathlib import Path
import json
import cv2
import numpy as np

root = Path(__file__).resolve().parents[2] / "briefs/pc-hard-1228"


def observe(file):
    clip = cv2.VideoCapture(str(root / file))
    frames = []
    try:
        while True:
            ok, frame = clip.read()
            if not ok:
                break
            assert frame.shape[:2] == (540, 960)
            b, g, r = cv2.split(frame)
            y, x = np.where((r > 200) & (g > 110) & (g < 212) & (b < 155))
            title = int((g[115:212, 43:898] > 170).sum())
            horizon = int((g[401:413, 260:887] > 150).sum())
            centre = [round(float(x.mean()), 2), round(float(y.mean()), 2)] if len(x) > 5000 else None
            frames.append((centre, title, horizon))
    finally:
        clip.release()
    assert len(frames) > 120
    title = next(i for i, (_, t, _) in enumerate(frames) if t > 3000)
    horizon = next(i for i, (_, _, h) in enumerate(frames) if h > 400)
    sun = next(i for i, (c, _, _) in enumerate(frames) if c)
    track = [f[0] for f in frames[sun:]]
    middle = [c for c in track if c and 185 < c[0] < 736]
    valid = [c for c in track if c]
    gaps = track.count(None)
    jump = max(abs(a[0]-b[0]) for a, b in zip(valid, valid[1:]))
    return dict(file=file, frames=len(frames), titleVisible=title, horizonVisible=horizon,
                sunVisible=sun, missingAfterEntry=gaps, middleFrames=len(middle), maxStepPx=round(jump, 2),
                start=valid[0], end=valid[-1], samples=middle[::4],
                passed=title < min(sun, horizon) and not gaps and len(middle) >= 20 and jump < 40
                and abs(valid[0][0] - 169) < 3 and abs(valid[-1][0] - 753) < 3)


if __name__ == "__main__":
    before, after = map(observe, ["motion-first.mp4", "motion-render.mp4"])
    assert not before["passed"] and after["passed"], (before, after)
    (root / "motion-check.json").write_text(json.dumps(dict(before=before, after=after), indent=2)+"\n",
                                            encoding="utf8")

# Compare back-to-back frames saved by tests/flicker.mjs.   python3 tools/flicker.py shots/<tag>
import sys
from PIL import Image, ImageChops, ImageStat, ImageFilter
base = sys.argv[1]
def load(kind, i): return Image.open(f"{base}-{kind}-{i}.png").convert("RGB")
def stats(kind, n):
    out = []; prev = load(kind, 0); acc = None
    for i in range(1, n):
        cur = load(kind, i); d = ImageChops.difference(prev, cur).convert("L")
        mean = ImageStat.Stat(d).mean[0]
        # pixels that changed a lot: more than 24 levels
        big = d.point(lambda v: 255 if v > 24 else 0)
        frac = ImageStat.Stat(big).mean[0] / 255
        out.append((round(mean, 2), round(frac * 100, 3)))
        acc = big if acc is None else ImageChops.lighter(acc, big)
        prev = cur
    acc.save(f"{base}-{kind}-diff.png")
    return out
for kind, n in (("still", 6), ("turn", 8), ("walk", 8)):
    s = stats(kind, n)
    means = [a for a, _ in s]
    print(kind.ljust(6), "mean change per frame", means, "| % of pixels changing by more than 24 levels", [b for _, b in s])
    if kind != "still":
        m = sorted(means)[len(means) // 2]
        jumps = [i + 1 for i, a in enumerate(means) if a > m * 1.6 + 0.5]
        print("       uneven frames:", jumps if jumps else "none")

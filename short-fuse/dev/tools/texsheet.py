# Contact sheet of downloaded colour maps, for choosing between candidates.
#   python3 -I tools/texsheet.py <dl dir> <out.jpg> <id>...
import sys, os
from PIL import Image, ImageDraw
dl, out, ids = sys.argv[1], sys.argv[2], sys.argv[3:]
T = 300; cols = min(len(ids), 5); rows = (len(ids) + cols - 1) // cols
sheet = Image.new("RGB", (cols * T, rows * (T + 18)), (20, 20, 20)); d = ImageDraw.Draw(sheet)
for i, k in enumerate(ids):
    p = os.path.join(dl, k, "Diffuse.jpg")
    if not os.path.exists(p): continue
    im = Image.open(p).convert("RGB").resize((T - 4, T - 4), Image.LANCZOS)
    x, y = (i % cols) * T, (i // cols) * (T + 18)
    sheet.paste(im, (x + 2, y + 2)); d.text((x + 4, y + T), k, fill=(230, 230, 230))
sheet.save(out, quality=88); print(sheet.size)

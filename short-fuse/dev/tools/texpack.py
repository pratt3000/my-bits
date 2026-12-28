# Pack photographic textures into src/23-texdata.js.
#   python3 -I tools/texpack.py <download dir> [--preview shots/texpack.jpg]
# Sources are CC0 maps from Poly Haven fetched by tools/texfetch.sh (colour, GL normal, roughness, height at 1k).
# Each surface becomes two WebP images:
#   colour: RGB, graded so its mean matches what the light bake assumes for that surface
#   data:   greyscale atlas of normal.x | normal.y over height | roughness (half size)
# Greyscale keeps every channel at full resolution in WebP's luma plane, where a packed RGB normal map would
# smear two of its channels. Every region carries a wrapped margin, so lossy edges never reach a tile seam.
import sys, os, io, json, base64
import numpy as np
from PIL import Image

G = 8   # wrapped margin in pixels
SURFACES = [
    # name, source, colour size S, normal size Sn (default S), qualities, target mean (linear), grade options
    dict(name="plaster",   src="painted_plaster_wall",   S=512, Sn=384, qc=74, qd=50, mean=[0.74, 0.71, 0.64], sat=0.55, con=1.25, ns=1.3),
    dict(name="plasterB",  src="medieval_wall_01",       S=512, Sn=384, qc=70, qd=58, mean=[0.70, 0.645, 0.53], sat=0.85, con=0.95),
    dict(name="sandstone", src="sandstone_blocks_05",    S=512, Sn=384, qc=68, qd=55, mean=[0.62, 0.53, 0.40], sat=0.9),
    dict(name="paving",    src="cobblestone_floor_13",   S=512, qc=70, qd=58, mean=[0.50, 0.45, 0.37], sat=0.85, con=0.88, degreen=0.97),
    dict(name="yardstone", src="mixed_rock_tiles",       S=512, Sn=384, qc=70, qd=58, mean=[0.55, 0.50, 0.42], sat=0.8, con=0.9),
    dict(name="tile",      src="brown_floor_tiles",      S=512, qc=70, qd=62, mean=[0.46, 0.25, 0.16]),
    dict(name="wood",      src="weathered_brown_planks", S=512, qc=70, qd=60, mean=[0.30, 0.21, 0.13]),
    dict(name="sand",      src="sand_01",                S=256, qc=68, qd=45, mean=[0.60, 0.52, 0.40], sat=0.8, con=0.8),
]

# Finishes for things you hold and wear: brightness about a mean, relief and roughness, wrapped on from three sides
# in the game, so one small sheet per finish is enough. (source, size, quality, relief strength, contrast)
DETAILS = [
    dict(name="dCloth",   src="denim_fabric_03",   S=256, q=60, ns=1.6, con=3.0),
    dict(name="dLeather", src="fabric_leather_02", S=256, q=62, ns=1.6, con=2.4),
    dict(name="dWood",    src="wood_table_001",    S=256, q=64, ns=1.2, con=1.2),
    dict(name="dSteel",   src="green_metal_rust",  S=256, q=60, ns=1.5, con=1.5),
]

def lin(a):  return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
def srgb(a): return np.where(a <= 0.0031308, a * 12.92, 1.055 * np.clip(a, 0, None) ** (1 / 2.4) - 0.055)
def load(dl, src, m, size, mode):
    return np.asarray(Image.open(os.path.join(dl, src, m + ".jpg")).convert(mode).resize((size, size), Image.LANCZOS), dtype=np.float32) / 255.0
def wrap(a, g=G):
    return np.pad(a, ((g, g), (g, g)) + (((0, 0),) if a.ndim == 3 else ()), mode="wrap")
def webp(arr8, q):
    b = io.BytesIO(); Image.fromarray(arr8).save(b, "WEBP", quality=q, method=6); return b.getvalue()

def pack(dl, s):
    S, H, Sn = s["S"], s["S"] // 2, s.get("Sn", s["S"])
    c = lin(load(dl, s["src"], "Diffuse", S, "RGB"))
    if s.get("degreen"):        # moss and grass have no place in a desert town: pull green back to the stone around it
        ex = np.clip(c[..., 1] - np.maximum(c[..., 0], c[..., 2]) * s["degreen"], 0, None)
        c[..., 1] -= ex
    lum = c @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    c = lum[..., None] + (c - lum[..., None]) * s.get("sat", 1.0)
    if s.get("mean"):
        c = c * (np.array(s["mean"], dtype=np.float32) / c.reshape(-1, 3).mean(0))
    m = c.reshape(-1, 3).mean(0)
    c = m + (c - m) * s.get("con", 1.0)
    c = np.clip(c, 0.0, 1.0)
    col = (srgb(c) * 255 + 0.5).astype(np.uint8)
    n = load(dl, s["src"], "nor_gl", Sn, "RGB") * 2 - 1
    n[..., :2] *= s.get("ns", 1.0)
    n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-6)
    h = load(dl, s["src"], "Displacement", H, "L")
    lo, hi = np.percentile(h, 0.5), np.percentile(h, 99.5)
    h = np.clip((h - lo) / max(hi - lo, 1e-4), 0, 1)
    r = np.clip(load(dl, s["src"], "Rough", H, "L") * s.get("rs", 1.0) + s.get("ro", 0.0), 0.02, 1)
    P, Q = Sn + 2 * G, H + 2 * G
    at = np.full((P + Q, 2 * max(P, Q)), 128, dtype=np.uint8)
    at[:P, :P] = wrap(((n[..., 0] * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8))
    at[:P, P:] = wrap(((n[..., 1] * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8))
    at[P:, :Q] = wrap((h * 255 + 0.5).astype(np.uint8))
    at[P:, Q:2 * Q] = wrap((r * 255 + 0.5).astype(np.uint8))
    return webp(wrap(col), s["qc"]), webp(at, s["qd"]), col, c.reshape(-1, 3).mean(0), float(r.mean())

def pack_detail(dl, s):
    S = s["S"]
    c = lin(load(dl, s["src"], "Diffuse", S, "RGB")) @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    lum = np.clip(0.5 + (c / max(float(c.mean()), 1e-4) - 1.0) * 0.5 * s.get("con", 1.0), 0, 1)      # 0.5 = unchanged
    n = load(dl, s["src"], "nor_gl", S, "RGB") * 2 - 1
    n[..., :2] *= s.get("ns", 1.0); n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-6)
    r = np.clip(load(dl, s["src"], "Rough", S, "L"), 0.02, 1)
    P = S + 2 * G; at = np.full((2 * P, 2 * P), 128, dtype=np.uint8)
    u8 = lambda a: wrap((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    at[:P, :P] = u8(n[..., 0] * 0.5 + 0.5); at[:P, P:] = u8(n[..., 1] * 0.5 + 0.5); at[P:, :P] = u8(lum); at[P:, P:] = u8(r)
    return webp(at, s["q"]), float(r.mean())

def main():
    dl = sys.argv[1]
    here = os.path.dirname(os.path.abspath(__file__))
    blobs, index, thumbs = [], [], []
    for s in SURFACES:
        cb, db, col, mean, rm = pack(dl, s)
        blobs += [cb, db]; index.append([s["name"], s["S"], s.get("Sn", s["S"]), len(cb), len(db)]); thumbs.append(col)
        print(f'{s["name"]:10s} {s["src"]:26s} colour {len(cb):6d}  data {len(db):6d}  mean {np.round(mean, 3)}  rough {rm:.2f}')
    det = []
    for s in DETAILS:
        db, rm = pack_detail(dl, s)
        blobs.append(db); det.append([s["name"], s["S"], len(db)])
        print(f'{s["name"]:10s} {s["src"]:26s} detail {len(db):6d}  rough {rm:.2f}')
    raw = b"".join(blobs); b64 = base64.b64encode(raw).decode()
    out = os.path.join(here, "..", "src", "23-texdata.js")
    with open(out, "w") as f:
        f.write("    // Photographic surfaces: CC0 textures from Poly Haven, graded and packed by tools/texpack.py. Generated; do not edit.\n")
        f.write("    const SF_TEX = { g: %d, list: %s, det: %s, b64: \"%s\" };\n" % (G, json.dumps(index, separators=(",", ":")), json.dumps(det, separators=(",", ":")), b64))
    print("total", len(raw), "bytes ->", len(b64), "base64 ->", os.path.normpath(out))
    if "--preview" in sys.argv:
        p = sys.argv[sys.argv.index("--preview") + 1]; T = 384
        sh = Image.new("RGB", (T * len(thumbs), T))
        for i, t in enumerate(thumbs): sh.paste(Image.fromarray(t).resize((T, T), Image.LANCZOS), (i * T, 0))
        sh.save(p, quality=90)
main()

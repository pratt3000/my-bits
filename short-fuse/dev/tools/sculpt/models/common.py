"""Shared pieces for the weapon sculpts."""
from sdf import *
from mats import *


class Model:
    """Collects a model's parts. Each part is one shape with one base material, a triangle budget, and the
    group it moves with in the game ("body", "mag", "bolt", ...). half=True: the shape is symmetric in x and
    only its right half is stored."""

    def __init__(s):
        s.parts = []

    def part(s, name, sdf, mat, tris, group="body", half=False, h=0.4, err=0.4, rules=None, smooth=False):
        """smooth: a rounded part; the game shades it with the sculpt's own normals (and it may bend from its
        true shape by more: err is doubled)."""
        s.parts.append(dict(name=name, sdf=sdf, mat=mat, tris=tris, group=group, half=half, h=h, err=err * (1.5 if smooth else 1), rules=rules, smooth=smooth))

    def done(s, **info):
        info.setdefault("crease", 48)
        info.setdefault("aoRadius", 45)
        return dict(parts=s.parts, info=info)


def xpin(f, y, r, x0, x1, **k):
    """A pin or boss lying across the gun (along x) at forward distance f, height y."""
    return cyl("x", (y, -f), r, x0, x1, **k)


def ypin(f, x, r, y0, y1, **k):
    """A pin or post standing up (along y)."""
    return cyl("y", (-f, x), r, y0, y1, **k)


def dome(f, y, x, r=3.3, proud=1.25):
    """A rivet head on a side face at x (sign gives the side)."""
    sg = 1 if x >= 0 else -1
    return sphere((x - sg * (r - proud), y, -f), r)


def screw(f, y, x, r=2.4, proud=0.6):
    """A slotted screw head on a side face at x."""
    sg = 1 if x >= 0 else -1
    head = xpin(f, y, r, min(x - sg, x + sg * proud), max(x - sg, x + sg * proud), ch=0.25)
    slot = fbox(f - r - 1, f + r + 1, y - 0.35, y + 0.35, min(x + sg * (proud - 0.45), x + sg * 3), max(x + sg * (proud - 0.45), x + sg * 3))
    return D(head, slot)


def rail(f0, f1, y, half_w=10.6, slot=5.35, pitch=10.0, depth=3.0, x=0.0):
    """A top accessory rail: a dovetail bar with cross slots, its top face at height y + 2.4 above its base y.
    Runs from f0 to f1; the profile is the usual 21.2 mm wide bar with 45-degree shoulders."""
    w, t = half_w, 5.8
    prof = [(x - w + 2.8, y - 2.0), (x + w - 2.8, y - 2.0), (x + w, y + 0.8), (x + w, y + 1.6), (x + w - 2.4, y + 4.0), (x - w + 2.4, y + 4.0), (x - w, y + 1.6), (x - w, y + 0.8)]
    bar = front(prof, f0, f1, ch=0.4)
    n = int((f1 - f0 - slot - 2) // pitch) + 1
    start = f0 + (f1 - f0 - (n - 1) * pitch - slot) / 2
    cut = fbox(start, start + slot, y + 4.0 - depth, y + 6, x - w - 1, x + w + 1).rep("z", -pitch, n)
    return D(bar, cut, ch=0.25)


def serrations(f0, f1, y0, y1, x, depth=0.7, pitch=2.6, slant=0.0, n=None):
    """Grooves cut into a side face at |x| (both sides), for gripping a slide. Returns the cutter."""
    n = n or int((f1 - f0) // pitch)
    g = fbox(f0, f0 + pitch * 0.5, y0, y1, x - depth, x + 3)
    if slant:
        g = g.rot("x", slant, (0, (y0 + y1) / 2, -(f0 + pitch * 0.25)))
    return g.rep("z", -pitch, n).sym()

"""Shared pieces for the weapon sculpts."""
from sdf import *
from mats import *


class Model:
    """Collects a model's parts. Each part is one shape with one base material, a triangle budget, and the
    group it moves with in the game ("body", "mag", "bolt", ...). half=True: the shape is symmetric in x and
    only its right half is stored."""

    def __init__(s):
        s.parts = []
        s.grips = []

    def grip(s, name, hand, at, fingers, palm, **k):
        """Ask for a hand closed onto the model: the middle of its palm at `at` (real coordinates, whichever hand),
        its fingers leading along `fingers`, its palm facing `palm`. on: the group it rides with; against: the
        groups it closes onto; set: {pose index: angle} to fix by hand; elbow: where its elbow is, roughly."""
        s.grips.append(dict(name=name, hand=hand, at=list(at), fingers=list(fingers), palm=list(palm), **k))

    def part(s, name, sdf, mat, tris, group="body", half=False, h=0.4, err=0.4, rules=None, smooth=False, ao="", aoSolo=False, aoFrom=None, lod=True):
        """smooth: a rounded part; the game shades it with the sculpt's own normals (and it may bend from its
        true shape by more). ao: parts shade one another only where this tag matches (aoFrom: the tags this part
        takes shade from, when that is more than its own); aoSolo: a half part that is not shaded by its own
        mirror image (an arm is not shaded by the other arm). lod=False: left out of the model's lighter copy."""
        s.parts.append(dict(name=name, sdf=sdf, mat=mat, tris=tris, group=group, half=half, h=h, err=err * (1.5 if smooth else 1), rules=rules, smooth=smooth, ao=ao, aoSolo=aoSolo, aoFrom=aoFrom, lod=lod))

    def done(s, **info):
        info.setdefault("crease", 48)
        info.setdefault("aoRadius", 45)
        return dict(parts=s.parts, info=info, grips=s.grips)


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


def rail(f0, f1, y, x=0.0, w=10.6, slot=5.3, pitch=10.0, depth=3.0, foot=9.0):
    """A top accessory rail from f0 to f1 whose top face is at height y: the usual 21 mm dovetail bar with
    cross slots every 10 mm. `foot` is how far below the top face its base reaches (into whatever carries it)."""
    prof = [(x - w + 2.8, y), (x + w - 2.8, y), (x + w, y - 2.8), (x + w, y - 3.6), (x + w - 2.6, y - 6.2), (x + w - 2.6, y - foot),
            (x - w + 2.6, y - foot), (x - w + 2.6, y - 6.2), (x - w, y - 3.6), (x - w, y - 2.8)]
    bar = front(prof, f0, f1, ch=0.5)
    n = max(1, int((f1 - f0 - slot - 3) // pitch) + 1)
    start = f0 + (f1 - f0 - (n - 1) * pitch - slot) / 2
    cut = fbox(start, start + slot, y - depth, y + 2, x - w - 1, x + w + 1).rep("z", -pitch, n)
    return D(bar, cut)


def slotrow(f0, y, x, n, pitch=40.0, length=32.0, height=7.0, depth=8.0, axis="x"):
    """A row of oblong accessory slots cut into a side face at x (or the top/bottom face at y when axis='y').
    Returns the cutter; subtract it. The slots run along the bore."""
    r = height / 2
    if axis == "x":
        one = U(cyl("x", (y, -(f0 + r)), r, x - depth, x + depth, n=6), cyl("x", (y, -(f0 + length - r)), r, x - depth, x + depth, n=6), fbox(f0 + r, f0 + length - r, y - r * 0.866, y + r * 0.866, x - depth, x + depth))
    else:
        one = U(cyl("y", (-(f0 + r), x), r, y - depth, y + depth, n=6), cyl("y", (-(f0 + length - r), x), r, y - depth, y + depth, n=6), fbox(f0 + r, f0 + length - r, y - depth, y + depth, x - r * 0.866, x + r * 0.866))
    return one.rep("z", -pitch, n)


def serrations(f0, f1, y0, y1, x, depth=0.7, pitch=2.6, slant=0.0, n=None):
    """Grooves cut into a side face at |x| (both sides), for gripping a slide. Returns the cutter."""
    n = n or int((f1 - f0) // pitch)
    g = fbox(f0, f0 + pitch * 0.5, y0, y1, x - depth, x + 3)
    if slant:
        g = g.rot("x", slant, (0, (y0 + y1) / 2, -(f0 + pitch * 0.25)))
    return g.rep("z", -pitch, n).sym()

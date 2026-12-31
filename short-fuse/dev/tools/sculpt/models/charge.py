"""The charge: five waxed-paper blasting sticks strapped into a bundle, with a clockwork timer on top.
Millimetres; it lies on the ground (y = 0 is the ground), the sticks along the bore direction, x across.
The lamp the game flashes sits on the timer at about y = 128."""
from common import *

R = 21.0                                                   # a stick's radius
STICKS = [(-43.5, R), (0.0, R), (43.5, R), (-21.75, R + 37.7), (21.75, R + 37.7)]


def model():
    M = Model()
    # ---- sticks: paper tubes, the paper folded in over each end and pinched
    body = U(*[rod(-115, 115, R, c=c, rd=3.0, n=14) for c in STICKS])
    M.part("sticks", body, PAPER, 560, h=0.7, err=1.2)
    ends = U(*[U(rod(-117, 117, R - 3.5, c=c, ch=1.0, n=14), rod(-118.5, 118.5, 5.0, c=c, ch=1.0, n=8)) for c in STICKS])
    ends = I(ends, U(fbox(113, 120, -10, 200, -100, 100), fbox(-120, -113, -10, 200, -100, 100)))
    M.part("ends", ends, TAN, 260, h=0.6, err=1.0)

    # ---- two canvas straps pulled tight round the bundle (they lie along the sticks' common tangents), each with a brass buckle
    def ring(t, rc):
        """The bundle's outline, t mm off the sticks."""
        d = R + t
        yr = (0.8663 * 43.5 + 0.4998 * R + d - 0.8663 * (43.5 + d)) / 0.4998          # where the right side meets the slanted one
        xt = (0.8663 * 43.5 + 0.4998 * R + d - 0.4998 * (R + 37.7 + d)) / 0.8663      # where the slanted side meets the top
        return [(-(43.5 + d), R - d + 1.8, rc), (43.5 + d, R - d + 1.8, rc), (43.5 + d, yr, rc), (xt, R + 37.7 + d, rc), (-xt, R + 37.7 + d, rc), (-(43.5 + d), yr, rc)]

    def strap(f):
        return D(front(ring(2.2, 21.0), f - 11, f + 11), front(ring(0.0, 18.8), f - 13, f + 13))
    M.part("straps", U(strap(-68), strap(68)), WEB, 300, h=0.6, err=0.9)

    def buckle(f):
        # made lying on the +x face, then tipped onto the slanted side of the bundle
        frame = D(box((0, -10, -f - 15), (3.4, 10, -f + 15), r=1.2), box((-2, -5.6, -f - 10.5), (6, 5.6, -f + 10.5)))
        bar = box((0.6, -1.3, -f - 14), (2.8, 1.3, -f + 14))
        tongue = box((1.8, -1.5, -f - 1.4), (4.4, 9.5, -f + 1.4))
        return U(frame, bar, tongue).rot("z", 30).at(0.8663 * 2.0 + 50.67, 0.4998 * 2.0 + 55.0, 0)
    M.part("buckles", U(buckle(-68), buckle(68)), BRASS, 200, h=0.4, err=0.5)

    # ---- the timer: a pressed-steel case on a plate, a clock face under glass, a winding key, a lamp, two terminals
    case = box((-40, 80, -46), (40, 112, 46), r=5)
    plate = box((-46, 77, -52), (46, 81, 52), r=3)
    lid = box((-37, 111, -43), (37, 114.5, 43), r=4)
    bezel = cyl("y", (-12, -8), 25.5, 113, 119.5, ch=1.2, n=20)            # (z, x) of the centre: the dial sits towards one end
    recess = cyl("y", (-12, -8), 22.0, 116, 125, n=20)
    timer = D(U(case, plate, lid, bezel), recess)
    screws = U(*[U(cyl("y", (z, x), 2.6, 112, 116.2, ch=0.4, n=8)) for z in (-37, 37) for x in (-31, 31)])
    slots = U(*[box((x - 3.5, 115.6, z - 0.4), (x + 3.5, 117, z + 0.4)) for z in (-37, 37) for x in (-31, 31)])
    M.part("timer", D(U(timer, screws), slots), STEEL, 460, h=0.5, err=0.5)
    face = cyl("y", (-12, -8), 22.0, 113, 116.6, n=20)
    M.part("face", face, WHITE, 44, h=0.5, err=0.6)
    ticks = U(*[box((-8 - 0.7, 116.4, -12 - 20.5), (-8 + 0.7, 117.3, -12 - 15.5)).rot("y", a, (-8, 0, -12)) for a in range(0, 360, 30)])
    hand = U(box((-8 - 0.9, 116.6, -12 - 17), (-8 + 0.9, 117.6, -12 + 3)).rot("y", 40, (-8, 0, -12)), cyl("y", (-12, -8), 2.6, 116.4, 118.2, n=8))
    M.part("marks", U(ticks, hand), RUBBER, 130, h=0.3, err=0.3)
    key = D(U(cyl("y", (26, 22), 3.2, 112, 122, n=8), box((22 - 1.6, 121, 26 - 10), (22 + 1.6, 133, 26 + 10), r=3.0)), cyl("x", (127, 26), 3.2, 15, 30, n=8))
    M.part("key", key, BRASS, 90, h=0.4, err=0.5)
    lamp = U(cyl("y", (30, -22), 6.5, 112, 117, ch=0.8, n=10), sphere((-22, 119.5, 30), 5.6))
    M.part("lamp", lamp, RED, 90, h=0.4, err=0.5, rules=[(STEEL, cyl("y", (30, -22), 7.5, 110, 117.2, n=10), 0.3)])
    posts = U(*[U(cyl("y", (40, x), 3.4, 112, 119, n=8), cyl("y", (40, x), 5.0, 114, 116.5, n=6)) for x in (-6, 8)])
    M.part("posts", posts, BRASS, 90, h=0.4, err=0.5)

    # ---- two leads from the terminals over the end of the case and down into the sticks
    def lead(x0, x1, y1, sag):
        pts = [(x0, 117, 40), (x0, 119, 56), ((x0 + x1) / 2 + sag, 104, 74), (x1, y1 + 14, 100), (x1, y1, 117)]
        return U(*[capsule(pts[i], pts[i + 1], 1.9) for i in range(len(pts) - 1)], k=1.2)
    M.part("lead_a", lead(-6, -21.75, R + 37.7, -10), RED, 100, h=0.4, err=0.5, smooth=True)
    M.part("lead_b", lead(8, 21.75, R + 37.7, 12), RUBBER, 100, h=0.4, err=0.5, smooth=True)
    caps = U(*[rod(-123, -112, 3.6, c=(x, R + 37.7), ch=0.6, n=8) for x in (-21.75, 21.75)])
    M.part("caps", caps, BARE, 48, h=0.4, err=0.6)

    return M.done(crease=44, aoRadius=40, lamp=[-22, 128, 30])

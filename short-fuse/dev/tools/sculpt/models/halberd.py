"""Halberd: the Wardens' carbine. Dark aluminium, a slotted free-float handguard, a polymer stock and magazine.
Millimetres; the bore is x = 0, y = 0; f = 0 is the back face of the upper receiver."""
from common import *


def model():
    M = Model()
    TOP = 27.5                    # height of the rail's top face

    # ---------------- upper receiver: a tube with a flat top, plus what hangs off its right side
    up = front([(-11.5, -13), (-13, -3, 2), (-13, 9, 4), (-9, 18.5, 3), (9, 18.5, 3), (13, 9, 4), (13, -3, 2), (11.5, -13)], 0, 200, ch=0.8)
    rail_u = rail(4, 198, TOP, foot=10.5)
    port = fbox(96, 166, -5.5, 8.5, 9, 20)
    up = D(up, port, ch=0.5)
    deflector = side([(52, -4), (82, -4), (92, 6, 2), (88, 13, 2), (60, 13, 4), (52, 6, 2)], 11, 19.5, r=2.5)
    assist = cyl("f", (17.5, 2.0), 5.2, 18, 60, ch=0.8, n=12).rot("y", -14, (17.5, 2, -60))
    assist = U(assist, cyl("f", (17.5, 2.0), 6.4, 12, 22, ch=1.0, n=12).rot("y", -14, (17.5, 2, -60)))
    door = fbox(98, 164, -12.5, -6.2, 12.2, 15.2, ch=0.6)                       # the port cover, hanging open
    hinge = cyl("f", (13.6, -6.2), 1.9, 96, 166, n=8)
    lug = fbox(182, 200, -20, -12, -7, 7, r=2)                                  # pivot-pin lug under the front
    M.part("upper", U(up, deflector, assist, door, hinge, lug), ALU, 3200, h=0.32, err=0.5, rules=[(VOID, fbox(97, 165, -5, 8, 6, 12.6), 0.5)])
    M.part("rail", rail_u, ALU, 800, h=0.3, err=0.18)                 # (the rails are parts of their own, so that their teeth are kept square)

    # ---------------- bolt carrier seen through the port (it moves), and the charging handle
    car = cyl("f", (0, 1.0), 9.4, 60, 172, n=16)
    car = U(car, fbox(132, 150, -3, 5, 7.5, 10.2, ch=0.4))
    M.part("carrier", car, BARE, 260, group="bolt", h=0.3)
    ch = U(fbox(-9, 30, 15.2, 19.6, -5.5, 5.5, ch=0.5), fbox(-13, -3, 13.6, 20.6, -19, 19, r=1.6), fbox(-9.5, 1, 14.5, 19.8, -24.5, -17.5, r=1.2))
    ch = D(ch, fbox(-13.5, -10.5, 12, 22, 2.5, 4.0).rep("x", 3.6, 4), fbox(-13.5, -10.5, 12, 22, -15.3, -13.8).rep("x", 3.6, 4))
    M.part("chandle", ch, ALU, 300, group="chandle", h=0.3)

    # ---------------- lower receiver
    lo_prof = [(0, -12.5), (200, -12.5), (200, -22, 2), (190, -30, 3), (186, -68, 2), (120, -72, 2), (118, -44, 3), (112, -40), (64, -40, 2),
               (60, -30), (30, -30, 4), (14, -42, 6), (0, -42, 3), (-6, -30, 4), (-6, -16, 3)]
    low = side(lo_prof, -10.4, 10.4, ch=0.9)
    low = U(low, fbox(118, 188, -64, -14, -12.2, 12.2, ch=1.4))                 # the magazine well stands proud
    well = fbox(123.5, 183.5, -80, -18, -9.2, 9.2)
    low = D(low, well, ch=0.8)
    ring = D(cyl("f", (0, 5.5), 19.5, -16, 0.5, ch=1.2, n=16), cyl("f", (0, 5.5), 14.2, -30, 10, n=16))    # the buffer tube's ring
    low = U(low, ring, side([(-16, -16), (0, -16), (0, -12), (-16, -6)], -10.4, 10.4))
    # left side: bolt catch, selector, the two pin heads; right: magazine button in its fence
    catch = U(fbox(120, 134, -14, 2, -13.4, -10, r=1.2), fbox(121.5, 132.5, -1, 9, -15.6, -11.5, r=1.4))
    catch = D(catch, fbox(120, 136, 1.2, 2.2, -17, -14.6).rep("y", 2.2, 3))
    sel = U(xpin(46, -19, 5.2, -13.2, -10, ch=0.6, n=12), side([(40, -15.5, 2), (72, -17.2, 1.5), (72, -20.8, 1.5), (40, -22.5, 2)], -14.6, -11.8, r=0.6))
    pins = U(*[xpin(f, y, 3.3, -11.2, 11.2, ch=0.5, n=12) for f, y in [(22, -17), (190.5, -17)]], *[xpin(f, y, 2.0, -10.9, 10.9, n=8) for f, y in [(78, -22), (58, -17)]])
    fence = D(U(fbox(138, 160, -27, -15, 10, 14.2, r=1.8), xpin(149, -21, 4.0, 10, 15.6, ch=0.5, n=12)), xpin(149, -21, 5.6, 13.0, 16)) if False else U(fbox(137, 161, -28, -14, 10, 13.6, r=1.8), xpin(149, -21, 4.2, 10, 15.4, ch=0.6, n=12))
    guard = D(side([(58, -38), (119, -38), (119, -63, 3), (58, -61, 4)], -5.6, 5.6, r=0.5), side([(56, -30), (116.6, -30), (116.6, -60.6, 2.5), (56, -58.4, 3)], -8, 8))
    trig = side([(84, -36), (91.5, -36), (90.4, -45, 4), (87, -53, 3), (82.5, -55.5, 1.2), (81.3, -53.6, 1.2), (84.6, -45, 5)], -3.2, 3.2, r=1.1)
    M.part("lower", U(low, catch, sel, pins, fence, guard, trig), ALU, 3200, h=0.32, err=0.5, rules=[(VOID, fbox(124, 183, -66, -17.5, -8.8, 8.8), 0.5), (BARE, U(pins, trig), 0.25)])

    # ---------------- handguard: an eight-sided free-float tube, slotted, rail along the top
    oct8 = [(-9, 20.5), (9, 20.5), (20.5, 9), (20.5, -9), (9, -20.5), (-9, -20.5), (-20.5, -9), (-20.5, 9)]
    hg = front(oct8, 203, 482, ch=1.2)
    rail_h = rail(206, 480, TOP, foot=8.5)
    # the slots are pockets with dark floors, not holes: what is behind them is never seen
    slots = U(slotrow(222, 0, 20.5, 5, pitch=50, length=38, depth=3.2), slotrow(222, 0, 20.5, 5, pitch=50, length=38, depth=3.2).rot("z", 45), slotrow(222, 0, 20.5, 5, pitch=50, length=38, depth=3.2).rot("z", -45))
    hg = D(hg, slots, cyl("f", (0, 0), 15.5, 470, 490, n=16))
    nut = cyl("f", (0, 0), 19.0, 199, 206, ch=0.8, n=16)
    M.part("guard", U(hg, nut), ALU, 2200, half=True, h=0.32, err=0.5, rules=[(VOID, U(slots, cyl("f", (0, 0), 15.8, 468, 481.5, n=16)), 0.3)])
    M.part("rail2", rail_h, ALU, 1100, h=0.3, err=0.18)

    # ---------------- barrel, gas block (seen through the slots), muzzle
    barrel = lathe([(466, 0), (466, 9.3), (566, 9.0), (566, 0)], n=12)
    hider = D(lathe([(566, 0), (566, 10.9, 0.8), (574, 10.9), (577, 9.6), (583, 10.9), (612, 10.9, 1.0), (612, 0)]), rod(590, 620, 6.6, n=12), fbox(584, 607, -1.7, 1.7, 4, 14).rad("z", 6))
    M.part("barrel", D(U(barrel, hider), rod(560, 620, 3.3, n=8)), STEEL, 520, half=True, h=0.3, rules=[(VOID, rod(561, 600, 3.6), 0.2)])

    # ---------------- sights, folded up: rear aperture, front post between ears
    def base(f):
        return U(fbox(f, f + 26, TOP - 0.5, TOP + 7.5, -11.6, 11.6, ch=1.2), fbox(f + 6, f + 20, TOP - 6.5, TOP + 2, -13.4, 13.4, ch=0.8))
    rear = U(base(8), D(fbox(14, 19.5, TOP + 6, TOP + 31, -9.5, 9.5, r=2.2), cyl("f", (0, TOP + 22.6), 3.6, 10, 24, n=12), fbox(10, 24, TOP + 6, TOP + 16, -4.6, 4.6)),
             xpin(19, TOP + 10.5, 3.4, -13.6, 13.6, ch=0.5, n=10))
    front_s = U(base(444), D(fbox(453, 459, TOP + 6, TOP + 31, -9.5, 9.5, r=2.2), fbox(448, 464, TOP + 13, TOP + 34, -5.6, 5.6)), ypin(456, 0, 1.1, TOP + 8, TOP + 22.6, n=6),
                xpin(456, TOP + 10.5, 3.4, -13.6, 13.6, ch=0.5, n=10))
    M.part("sights", U(rear, front_s), STEEL, 520, half=True, h=0.28)

    # ---------------- pistol grip
    grip = side([(22, -28), (62, -28), (61, -42, 4), (52, -58, 8), (22, -126, 5), (-14, -117, 7), (-2, -80, 40), (10, -46, 10), (14, -36, 5)], -11.6, 11.6, r=7)
    M.part("grip", grip, POLY, 420, half=True, h=0.42, err=0.7)

    # ---------------- stock: the buffer tube and a polymer butt on it
    tube = U(cyl("f", (0, 5.5), 14.4, -190, -14, n=16), cyl("f", (0, 5.5), 15.6, -200, -188, ch=0.8, n=16))
    butt = side([(-70, 22.5, 3), (-60, 22.5, 3), (-58, -10.5, 4), (-96, -12, 6), (-212, -90, 6), (-222, -86, 3), (-222, 20, 5), (-216, 25, 4), (-130, 25, 4), (-112, 22.5)], -15.5, 15.5, r=5.5)
    butt = D(butt, side([(-118, -4, 5), (-196, -58, 6), (-196, -10, 6), (-180, -2, 5)], -30, 30), ch=2.0)
    butt = D(butt, cyl("f", (0, 5.5), 14.6, -230, -40, n=16))
    lever = side([(-64, -10), (-100, -11.5), (-104, -17, 2), (-96, -22, 3), (-66, -15.5, 3)], -9, 9, r=1.6)
    pad = I(side([(-221.4, 24, 5), (-221.4, -88.6, 4), (-230, -86.6, 5), (-230, 20.5, 5)], -15.5, 15.5, r=4), butt.grow(8), r=0)
    M.part("tube", tube, ALU, 150, half=True, h=0.4)
    M.part("butt", U(butt, lever), POLY, 800, half=True, h=0.45, err=0.7)
    M.part("pad", pad, RUBBER, 160, half=True, h=0.45, err=0.7)

    # ---------------- magazine: polymer, gently curved, ribbed
    C, R = (640.0, -40.0), 487.0
    a_top, a_bot = 181.0, 198.2
    body = arcbar(C, R, a_top, a_bot, 29.5, 10.8, rc=3.0, seg=5)
    ribs = U(*[arcbar(C, R + o, a_top + 6.0, a_bot - 1.2, 1.5, 0.9, rc=0.8, xc=10.8, seg=5) for o in (-18, -9, 0, 9, 18)]).sym()
    floor = arcbar(C, R + 0.5, a_bot - 1.0, a_bot + 0.45, 31.8, 13.0, rc=1.8)
    window = arcbar(C, R + 20, a_top + 7, a_bot - 3, 2.2, 3.0, rc=1.0, xc=10.8, seg=5).sym()
    mag = D(U(body, ribs, floor, r=0.6), window)
    tf, ty = arcpt(C, R, a_top)
    case = lathe([(-20, 0), (-20, 4.7, 0.6), (8, 4.6), (13, 3.2, 1), (19, 3.1), (19, 0)], n=10).rot("x", -2, (0, 0, 0)).at(0, ty + 9, -(tf - 4))
    slug = lathe([(18.5, 0), (18.5, 2.85), (27, 2.5, 3), (37, 0.5, 1.2), (37, 0)], n=10).rot("x", -2, (0, 0, 0)).at(0, ty + 9, -(tf - 4))
    lips = D(arcbar(C, R, a_top - 1.7, a_top + 0.2, 27.5, 9.6, rc=1.8), fbox(tf - 40, tf + 40, ty - 2, ty + 30, -5.2, 5.2))
    M.part("mag", U(mag, lips), POLY, 800, group="mag", half=True, h=0.36)
    M.part("round", U(case, slug), BRASS, 110, group="round", half=True, h=0.28, rules=[(BARE, slug, 0.25)])

    # ---------------- hands
    M.grip("rh", "r", at=(11.6, -80, -6), fingers=(0.1, -0.35, -0.93), palm=(-1, 0, -0.1), against=("body",), set={0: 0.45, 1: 0.7, 2: 0.3, 3: 1.0, 4: 1.25, 5: 0.6, 6: 1.05, 7: 1.3, 8: 0.65, 9: 1.1, 10: 1.3, 11: 0.7, 12: 0.3, 13: 0.4, 14: 0.35})
    M.grip("lh", "l", at=(-3, -20.5, -330), fingers=(0.82, 0.12, -0.56), palm=(0.25, 1, 0), against=("body",), set={12: 0.44, 13: 0.62, 14: 0.5, 19: -0.25})
    M.grip("lhMag", "l", at=(-10.8, -125, -160), fingers=(0.1, -0.15, -0.98), palm=(1, 0, 0), against=("mag",), on="mag")
    M.grip("lhCh", "l", at=(-8, 24, 0), fingers=(0.8, 0.05, -0.6), palm=(0, -1, 0.1), against=("chandle", "body"), on="chandle")
    # the bolt catch: the left hand laid on the side of the receiver over the magazine well, its thumb on the paddle
    M.grip("lhCatch", "l", at=(-27, -22, -146), fingers=(0.2, 0.42, -0.885), palm=(1, 0, 0), against=("body",), on="body", seat=False,
           set={0: 0.25, 1: 0.5, 2: 0.4, 3: 0.3, 4: 0.55, 5: 0.4, 6: 0.35, 7: 0.6, 8: 0.4, 9: 0.4, 10: 0.6, 11: 0.4, 12: 0.5, 13: 0.45, 14: 0.5})
    return M.done(
        lod=0.17,
        pose=dict(pos=[60, -118, -215], rot=[-0.06, 0.07, -0.10]),
        muzzle=[0, 0, -614], port=[14, 2, -130],
        bolt=dict(travel=[0, 0, 80], fire=62), chandle=dict(travel=[0, 0, 75]),
    )

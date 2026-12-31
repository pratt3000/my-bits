"""Wasp: the submachine gun. A stamped steel receiver with the cocking tube over a short barrel, a polymer grip
housing, a slim curved magazine, a sliding stock pushed in. Millimetres; bore at x = 0, y = 0; f = 0 at the receiver's back."""
from common import *


def model():
    M = Model()

    # ---------------- receiver: a pressed tube, flat-sided, rail on top
    sec = [(-14.5, -13), (-17, -6, 3), (-17, 8, 4), (-10.5, 18.5, 5), (10.5, 18.5, 5), (17, 8, 4), (17, -6, 3), (14.5, -13)]
    rec = front(sec, 0, 252, ch=1.0)
    rail_w = rail(58, 196, 26.0, foot=9)
    rec = U(rec, front([(-8, 18), (8, 18), (6, 21), (-6, 21)], 30, 252))
    rec = U(rec, fbox(156, 208, -42, -11, -12.5, 12.5, ch=1.2))                                       # magazine housing
    rec = D(rec, fbox(161.5, 202.5, -60, -16, -9.6, 9.6), fbox(150, 206, -2.5, 10, 10, 22), ch=0.5)
    weld = U(*[fbox(f, f + 3, -11, 16, 16.2, 17.6, r=0.6).sym() for f in (46, 228)])                    # pressed ribs
    cap = U(front([(-15.5, -14), (-18, -6.5, 3), (-18, 8.5, 4), (-11, 19.5, 5), (11, 19.5, 5), (18, 8.5, 4), (18, -6.5, 3), (15.5, -14)], -9, 1.5, ch=1.4),
            torus("f", (0, 0, 0), 1, 1) if False else None)
    paddle = side([(149, -30), (157, -30), (156, -40, 2), (152, -50, 2), (146.5, -50, 1.5), (147.5, -38, 3)], -7, 7, r=1.0)
    sling = U(torus("x", (-19.6, 6, 4), 7.5, 1.5), fbox(-10, 2, 2, 10, -19.6, -17, r=0.8))
    M.part("recv", U(rec, weld, cap, paddle, sling), STEEL, 3000, h=0.32, err=0.5, rules=[(VOID, U(fbox(162, 202, -43, -15.5, -9.2, 9.2), fbox(150.5, 205.5, -2, 9.5, 8, 13.2)), 0.5)])
    M.part("rail", rail_w, STEEL, 620, h=0.3, err=0.18)                # (a part of its own, so that its teeth are kept square)

    # ---------------- cocking tube over the barrel, with its slot; barrel and muzzle; front sight
    ct = D(cyl("f", (0, 19.5), 9.6, 248, 388, ch=0.8, n=16), fbox(262, 374, 16.6, 22.4, -12, -6.5), fbox(262, 276, 16.6, 28, -12, -6.5), ch=0.3)
    capf = cyl("f", (0, 19.5), 10.6, 384, 392, ch=1.0, n=16)
    barrel = lathe([(248, 0), (248, 8.2), (396, 8.2), (396, 9.6, 0.5), (402, 9.6, 0.5), (402, 7.4), (412, 7.4), (412, 9.4, 0.6), (430, 9.4, 0.8), (430, 0)], n=12)
    barrel = D(barrel, rod(424, 440, 5.6, n=12), fbox(414, 426, -1.6, 1.6, 4, 12).rad("z", 4))
    ring = D(D(cyl("f", (0, 37.5), 12.6, 376, 390, ch=0.6, n=16), cyl("f", (0, 37.5), 10.2, 370, 396, n=16)), fbox(360, 400, 44, 56, -4.4, 4.4))
    post = U(ypin(383, 0, 1.15, 27, 43), side([(376, 26), (390, 26), (388, 30.5, 1), (378, 30.5, 1)], -6, 6, r=0.8))
    steel = D(U(ct, capf, barrel, ring, post), rod(418, 440, 4.55, n=8))
    M.part("front", steel, STEEL, 1900, h=0.3, rules=[(VOID, U(rod(419, 440, 4.9), fbox(263, 373, 17.2, 21.8, -9.2, -6)), 0.25)])

    # ---------------- the cocking handle (moves), and the bolt seen through the port
    knob = U(cyl("x", (19.5, -366), 3.3, -21, -7, n=10), cyl("x", (19.5, -366), 5.6, -31, -20, ch=1.2, n=12))
    bolt = fbox(150, 207, -2.2, 9.6, 6, 12.8, ch=0.5)
    M.part("bolt", U(knob, bolt), BARE, 300, group="bolt", h=0.3)

    # ---------------- handguard: slim polymer shell under the tube
    hg = front([(-16.5, 12), (-19, 4, 4), (-19, -14, 7), (-9, -25, 8), (9, -25, 8), (19, -14, 7), (19, 4, 4), (16.5, 12)], 256, 372, r=1.6)
    hg = D(hg, fbox(268, 272.5, -40, 3, 17.2, 30).sym().rep("z", -9.5, 10), ch=0.4)
    stop = side([(262, -22), (284, -22), (280, -40, 4), (268, -44, 5), (260, -36, 4)], -9, 9, r=4)          # a hand stop under the front
    M.part("guard", U(hg, stop), POLY, 1100, half=True, h=0.36, err=0.5)

    # ---------------- rear sight: a turning drum with four apertures
    drum = D(cyl("y", (-24, 0), 10.4, 26, 38.5, ch=0.9, n=16), cyl("f", (0, 33.4), 2.5, 10, 40, n=8), fbox(13, 22, 29.5, 42, -3.2, 3.2), fbox(22, 36, 34.5, 42, -1.6, 1.6))
    wings = U(fbox(10, 38, 18, 27.5, -12.5, 12.5, ch=1.4), fbox(12, 36, 26, 36, 11.2, 13.6, r=1.0).sym())
    M.part("rsight", U(drum, wings), STEEL, 520, half=True, h=0.28)

    # ---------------- grip housing: polymer, the trigger group in it
    house = side([(6, -11), (152, -11), (152, -30, 2), (146, -40, 3), (112, -40, 2), (56, -40), (52, -48, 4), (44, -62, 9), (26, -128, 5), (-12, -120, 7), (0, -84, 40), (8, -50, 10), (6, -34, 5)], -12.4, 12.4, r=4.5)
    guard = D(side([(50, -38), (116, -38), (116, -58, 5), (104, -66, 8), (50, -64, 4)], -6.4, 6.4, r=0.6), side([(46, -30), (113.2, -30), (113.2, -57, 4), (103, -63.4, 6), (46, -61.4, 3)], -9, 9))
    trig = side([(80, -36), (87.5, -36), (86.4, -45, 4), (83, -53, 3), (78.5, -55.5, 1.2), (77.3, -53.6, 1.2), (80.6, -45, 5)], -3.2, 3.2, r=1.1)
    lever = U(xpin(34, -22, 6.4, -15.2, -12, ch=0.8, n=12), side([(30, -17, 2), (58, -20, 1.5), (58, -24, 1.5), (30, -27, 2)], -16.6, -13.6, r=0.8))
    dots = U(*[xpin(f, y, 2.1, -13.3, -12.2, n=8) for f, y in [(22, -12.5 - 0), (34, -8.6), (46, -12.5)]]) if False else None
    M.part("house", house, POLY, 900, half=True, h=0.4, err=0.6)
    M.part("trigger", U(guard, trig), STEEL, 240, half=True, h=0.3)
    M.part("lever", lever, STEEL, 180, h=0.3)

    # ---------------- stock, pushed in: two rails along the receiver and a padded fork behind it
    rails = U(cyl("f", (19.6, -3), 3.2, -30, 205, n=8).sym(), fbox(196, 208, -8, 2, 15.5, 23.5, r=1.2).sym(), fbox(40, 52, -8, 2, 15.5, 23.5, r=1.2).sym())
    fork = side([(-34, 24, 6), (-22, 24, 6), (-22, -74, 8), (-34, -78, 6), (-40, -70, 5), (-40, 16, 5)], -23, 23, r=3.5)
    fork = D(fork, fbox(-60, 0, -62, 12, -14, 14, r=3.0))
    pad = side([(-39.5, 22, 5), (-39.5, -76, 5), (-46, -72, 5), (-46, 17, 5)], -22, 22, r=3)
    M.part("stock", U(rails, fork), STEEL, 620, half=True, h=0.36, err=0.5)
    M.part("pad", pad, RUBBER, 110, half=True, h=0.4, err=0.6)

    # ---------------- magazine: slim, curved, ribbed steel
    C, R = (640.0, -30.0), 458.0
    a_top, a_bot = 181.2, 200.4
    body = arcbar(C, R, a_top, a_bot, 19, 9.4, rc=2.6, seg=6)
    ribs = U(*[arcbar(C, R + o, a_top + 6.5, a_bot - 1.0, 1.4, 1.0, rc=0.9, xc=9.4, seg=6) for o in (-9, 0, 9)]).sym()
    floor = arcbar(C, R + 0.4, a_bot - 1.0, a_bot + 0.5, 21.4, 11.2, rc=1.6)
    tf, ty = arcpt(C, R, a_top)
    case = lathe([(-9, 0), (-9, 4.9, 0.6), (9, 4.8), (9, 0)], n=10).rot("x", -1.5, (0, 0, 0)).at(0, ty + 7.5, -(tf - 1))
    slug = lathe([(8.5, 0), (8.5, 4.45), (13, 4.2, 3), (19, 1.2, 2), (19, 0)], n=10).rot("x", -1.5, (0, 0, 0)).at(0, ty + 7.5, -(tf - 1))
    lips = D(arcbar(C, R, a_top - 1.5, a_top + 0.2, 17.5, 8.6, rc=1.6), fbox(tf - 40, tf + 40, ty - 2, ty + 30, -4.6, 4.6))
    M.part("mag", U(body, ribs, floor, lips, r=0.5), STEEL, 620, group="mag", half=True, h=0.34)
    M.part("round", U(case, slug), BRASS, 100, group="round", half=True, h=0.28, rules=[(BARE, slug, 0.25)])

    # ---------------- hands
    M.grip("rh", "r", at=(12.4, -85, -8), fingers=(0.1, -0.285, -0.95), palm=(-1, 0, -0.1), against=("body",), set={0: 0.45, 1: 0.7, 2: 0.3, 3: 1.0, 4: 1.25, 5: 0.6, 6: 1.05, 7: 1.3, 8: 0.65, 9: 1.1, 10: 1.3, 11: 0.7, 12: 0.3, 13: 0.4, 14: 0.35})
    M.grip("lh", "l", at=(-3, -25, -325), fingers=(0.82, 0.12, -0.56), palm=(0.25, 1, 0), against=("body",), set={12: 0.44, 13: 0.62, 14: 0.5, 19: -0.25})
    M.grip("lhMag", "l", at=(-9.4, -117, -190), fingers=(0.1, -0.15, -0.98), palm=(1, 0, 0), against=("mag",), on="mag")
    # the cocking handle: a fist closed round the knob from its left; and the flat of the hand held over it, edge down, to knock it out of its notch
    M.grip("lhCock", "l", at=(-41, 16, -356), fingers=(0.12, 0.3, -0.95), palm=(1, 0, 0), against=("bolt",), on="bolt", seat=False, set={0: 1.0, 1: 1.15, 2: 0.6, 3: 1.05, 4: 1.2, 5: 0.65, 6: 1.1, 7: 1.2, 8: 0.65, 9: 1.1, 10: 1.15, 11: 0.6, 12: 0.45, 13: 0.4, 14: 0.5})
    M.grip("lhSlap", "l", at=(-33, 66, -344), fingers=(0.1, 0.38, -0.92), palm=(1, 0, 0), against=("bolt",), on="body", seat=False, set={0: 0.12, 1: 0.2, 2: 0.15, 3: 0.14, 4: 0.22, 5: 0.15, 6: 0.16, 7: 0.24, 8: 0.15, 9: 0.2, 10: 0.26, 11: 0.15, 12: 0.1, 13: 0.15, 14: 0.2})
    return M.done(
        lod=0.17,
        pose=dict(pos=[58, -116, -200], rot=[-0.06, 0.07, -0.10]),
        muzzle=[0, 0, -432], port=[18, 4, -178],
        bolt=dict(travel=[0, 0, 96], fire=40),
    )

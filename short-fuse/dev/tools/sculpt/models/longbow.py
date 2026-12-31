"""Longbow: the bolt rifle. A painted chassis stock with a thumbhole, a heavy fluted barrel and brake, a big scope.
Millimetres; bore at x = 0, y = 0; f = 0 at the back of the receiver."""
from common import *

SY = 54.0          # height of the scope's axis over the bore


def model():
    M = Model()

    # ---------------- receiver: a round steel action with a flat rail on top
    rail_l = rail(20, 214, 26.0, foot=10)
    rec = cyl("f", (0, 0), 17.2, 0, 222, ch=1.2, n=16)
    rec = D(rec, fbox(96, 176, 0, 14, 8, 22), fbox(-5, 60, 2, 9, 14, 22), ch=0.5)                 # loading port, and the slot the bolt handle runs in
    shroud = cyl("f", (0, 0), 13.5, -26, 2, ch=1.6, n=12)
    recoil = fbox(214, 226, -24, 14, -17, 17, ch=1.5)
    M.part("recv", U(rec, shroud, recoil), STEEL, 2200, h=0.32, err=0.5, rules=[(VOID, fbox(97, 175, 0.5, 13.5, 6, 13.6), 0.5)])
    M.part("rail", rail_l, STEEL, 820, h=0.3, err=0.18)                # (a part of its own, so that its teeth are kept square)

    # ---------------- the bolt (it turns and slides): body seen in the port, handle and ball
    body = cyl("f", (0, 0), 10.2, -22, 180, n=12)
    arm = rcone((13, 5, -18), (38, -26, -12), 4.4, 3.6)
    ball = sphere((41, -31, -11), 9.6)
    M.part("boltbody", body, BARE, 180, group="bolt", h=0.3)
    M.part("handle", U(arm, ball, k=2.5), STEEL, 520, group="bolt", h=0.3, smooth=True)

    # ---------------- barrel: heavy, fluted, with a three-port brake
    barrel = lathe([(222, 0), (222, 15.5), (262, 15.5), (300, 12.6, 30), (752, 10.4), (752, 0)], n=16)
    flutes = cyl("f", (13.4, 0), 2.9, 330, 700, n=6).rad("z", 6)
    brake = D(lathe([(748, 0), (748, 11.5, 0.6), (756, 11.5), (760, 14.2, 1), (828, 14.2, 1.5), (828, 0)], n=12),
              rod(760, 840, 7.6, n=10), fbox(768, 782, -5.2, 5.2, 6, 20).rep("z", -19, 3).sym(), ch=0.5)
    M.part("barrel", D(U(D(barrel, flutes, r=0.8), brake), rod(742, 840, 4.3, n=8)), STEEL, 1500, half=True, h=0.32, rules=[(VOID, rod(743, 830, 4.7), 0.2)])

    # ---------------- chassis stock: fore-end, grip with a thumbhole, butt with a cheek rest and a pad
    prof = [(520, -8), (520, -30, 6), (300, -40), (232, -42, 4), (228, -22, 2), (120, -22, 2), (116, -48, 3), (60, -48, 8),
            (22, -66, 14), (-6, -138, 6), (-44, -134, 8), (-34, -92, 30), (-58, -66, 14), (-190, -92, 8), (-322, -118, 6), (-330, -110, 4),
            (-330, 16, 6), (-322, 22, 5), (-150, 22, 6), (-96, 6, 14), (-30, 0, 10), (-18, -12, 4), (226, -12)]
    st = side(prof, -22, 22, r=8, rnd=True)
    st = I(st, top([(522, 18), (240, 23), (60, 21), (-60, 19), (-332, 21), (-332, -21), (-60, -19), (60, -21), (240, -23), (522, -18)], -150, 40), r=5)
    st = D(st, side([(-66, -18, 9), (-22, -24, 10), (-34, -58, 12), (-64, -52, 10)], -40, 40), r=3.5)                     # the thumbhole
    st = D(st, fbox(124, 224, -30, -10, -13.5, 13.5), fbox(300, 508, -20, 6, -15, 15), ch=1.0)                          # the magazine well and the barrel channel
    st = D(st, slotrow(318, -22, 22, 4, pitch=48, length=34, height=9, depth=4).sym(), ch=0.6)                           # vents along the fore-end
    cheek = side([(-300, 22), (-300, 34, 6), (-170, 34, 8), (-152, 22)], -17, 17, r=6, rnd=True)
    M.part("stock", U(st, cheek), GREEN, 1800, half=True, h=0.5, err=0.5, smooth=True, rules=[(VOID, slotrow(318, -22, 22, 4, pitch=48, length=34, height=9, depth=4.6).sym(), 0.4)])
    pad = side([(-329.4, 18, 6), (-329.4, -114, 5), (-342, -110, 6), (-342, 12, 6)], -21, 21, r=5)
    studs = U(fbox(430, 446, -34, -29, -5, 5, r=1.5), xpin(438, -37, 3.2, -6, 6, n=8))
    M.part("pad", pad, RUBBER, 130, half=True, h=0.45, err=0.7)
    M.part("stud", studs, STEEL, 110, half=True, h=0.3)

    # ---------------- trigger and guard, the magazine catch
    guard = D(side([(56, -46), (118, -46), (118, -72, 5), (106, -80, 8), (56, -78, 5)], -7, 7, r=0.7), side([(52, -38), (114.8, -38), (114.8, -71, 4), (105, -77, 6), (52, -75, 4)], -10, 10))
    trig = side([(84, -44), (91, -44), (90.4, -55, 4), (87.4, -63, 3), (83, -65.5, 1.2), (81.6, -63.6, 1.2), (84.8, -55, 5)], -3.3, 3.3, r=1.1)
    catch = side([(119, -44), (126, -44), (124.6, -56, 2), (121.4, -62, 1.5), (118, -62, 1.5)], -5.6, 5.6, r=0.9)
    M.part("trigger", U(guard, trig, catch), STEEL, 260, half=True, h=0.3)

    # ---------------- the scope: tube, bells, turrets, rings, glass
    tube = lathe([(28, 0), (28, 21.5, 1.2), (60, 21.5), (86, 19.5), (98, 15.2, 3), (300, 15.2), (320, 19, 5), (352, 28.6, 6), (424, 28.6, 1.5), (424, 0)], c=(0, SY), n=20)
    tube = D(tube, cyl("f", (0, SY), 25.6, 416, 430, n=20), cyl("f", (0, SY), 18.8, 20, 34, n=20))
    eyering = D(cyl("f", (0, SY), 22.6, 22, 34, ch=1.0, n=20), cyl("f", (0, SY), 18.8, 10, 40, n=20))
    hub = fbox(184, 216, SY - 16.5, SY + 16.5, -16.5, 16.5, ch=4.0)
    cap = lambda ax, c, a0, a1: U(cyl(ax, c, 11.4, a0, a1, ch=1.0, n=16), cyl(ax, c, 12.4, a1 - 5.5 if a1 > a0 else a1, a1 if a1 > a0 else a1 + 5.5, ch=0.8, n=16))
    turrets = U(cap("y", (-200, 0), SY + 14, SY + 33), cap("x", (SY, -200), 14, 33), cyl("x", (SY, -200), 13.5, -31, -14, ch=1.2, n=16))
    knurl = fbox(187, 189, SY + 26, SY + 34, -14, 14).rad("y", 12, centre=(-200, 0))
    scope = D(U(tube, eyering, hub, turrets), knurl, ch=0.3)
    M.part("scope", scope, ALU, 2600, h=0.32, err=0.6)
    lens = U(cyl("f", (0, SY), 25.8, 414, 419, n=12), cyl("f", (0, SY), 19, 30.5, 35.5, n=12))
    M.part("lens", lens, GLASS, 60, half=True, h=0.4)

    def ring(f):
        clamp = D(cyl("f", (0, SY), 20.4, f, f + 18, ch=1.0, n=16), cyl("f", (0, SY), 15.0, f - 5, f + 25, n=16))
        foot = U(fbox(f, f + 18, 24, SY - 12, -11.5, 11.5, ch=1.2), fbox(f + 2, f + 16, 19.5, 27, -14.2, 14.2, ch=0.8))
        bolts = U(*[ypin(f + 9, x, 2.5, SY - 3, SY + 3.2, n=6) for x in (-20.2, 20.2)], fbox(f + 2, f + 16, SY - 2.2, SY + 2.2, 17, 23.6, r=0.8).sym(), xpin(f + 9, 23, 4.2, 12, 17.6, ch=0.6, n=6))
        return U(clamp, foot, bolts)
    M.part("rings", U(ring(120), ring(262)), ALU, 1100, h=0.3, err=0.5)

    # ---------------- magazine: a short steel box
    box5 = side([(128, -18), (220, -18), (220, -50, 2), (216, -62, 3), (128, -62, 3)], -12, 12, r=2.0)
    ribs = fbox(140, 143, -64, -24, 11.4, 13).sym().rep("z", -22, 4)
    floor = side([(125, -60.5), (223, -60.5), (223, -66, 2), (125, -66, 2)], -13.6, 13.6, r=1.6)
    case = lathe([(-40, 0), (-40, 6.9, 0.8), (14, 6.6), (24, 4.4, 2), (32, 4.3), (32, 0)], n=10).at(0, -9.5, -170)
    slug = lathe([(31.5, 0), (31.5, 3.95), (44, 3.4, 4), (58, 0.6, 1.5), (58, 0)], n=10).at(0, -9.5, -170)
    M.part("mag", U(D(box5, ribs), floor), STEEL, 380, group="mag", half=True, h=0.34)
    M.part("round", U(case, slug), BRASS, 110, group="round", half=True, h=0.28, rules=[(BARE, slug, 0.25)])

    # ---------------- hands
    M.grip("rh", "r", at=(21, -84, 14), fingers=(0.08, -0.28, -0.957), palm=(-1, 0, -0.08), against=("body",), set={0: 0.45, 1: 0.7, 2: 0.3, 3: 1.0, 4: 1.25, 5: 0.6, 6: 1.05, 7: 1.3, 8: 0.65, 9: 1.1, 10: 1.3, 11: 0.7, 12: 0.3, 13: 0.4, 14: 0.35})
    M.grip("lh", "l", at=(-3, -39, -330), fingers=(0.82, 0.12, -0.56), palm=(0.25, 1, 0), against=("body",), set={0: 0.5, 1: 0.9, 2: 0.5, 3: 0.55, 4: 0.95, 5: 0.5, 6: 0.55, 7: 0.95, 8: 0.5, 9: 0.6, 10: 0.9, 11: 0.5, 12: 0.44, 13: 0.62, 14: 0.5, 19: -0.25})
    M.grip("lhMag", "l", at=(-12, -50, -174), fingers=(0.1, -0.1, -0.99), palm=(1, 0, 0), against=("mag",), on="mag")
    M.grip("rhBolt", "r", at=(66, -36, 36), fingers=(0, 0.0, -1), palm=(-1, 0, 0), against=("bolt",), on="bolt", seat=False,
           set={0: 0.5, 1: 1.3, 2: 0.8, 3: 0.5, 4: 1.35, 5: 0.85, 6: 0.55, 7: 1.4, 8: 0.9, 9: 0.6, 10: 1.4, 11: 0.9, 12: 0.35, 13: 0.5, 14: 0.4})
    return M.done(
        lod=0.17,
        pose=dict(pos=[62, -150, -235], rot=[-0.05, 0.07, -0.10]),
        muzzle=[0, 0, -830], port=[16, 8, -136], eye=[0, SY, 0],
        bolt=dict(travel=[0, 0, 96], lift=62),
    )

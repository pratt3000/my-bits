"""Kestrel: the Raiders' rifle. Stamped steel, red laminate, a curved steel magazine.
Millimetres; the bore is the line x = 0, y = 0; f = 0 is the back face of the receiver."""
from common import *

W = 16.0          # half the receiver's width


def model():
    M = Model()

    # ---------------- receiver: a folded steel box
    shell = side([(0, -38, 2.5), (262, -38, 1.5), (262, 8, 0.8), (0, 8, 0.8)], -W, W, r=0.9)
    well = fbox(151, 216, -50, -14, -12.6, 12.6)
    dimple = ellipsoid((W + 1.7, -17, -183), (2.9, 6.5, 13)).sym()
    recv = D(shell, well, dimple, r=0.6)
    recv = U(recv, *[dome(f, y, W).sym() for f, y in [(251, -1), (251, -23), (233, -12), (11, -4), (11, -27), (128, -31)]])
    recv = U(recv, *[xpin(f, y, 2.6, W - 1, W + 0.55, ch=0.25).sym() for f, y in [(98, -19), (113, -27), (86, -9)]])
    # left: the dovetail rail for an optic, riveted on
    opt = D(fbox(62, 196, -25, -8, -W - 3.4, -W + 0.5, ch=1.0), fbox(84, 176, -20.5, -12.5, -W - 6, -W - 2.5, r=0.5), fbox(100, 111, -27, -21.5, -W - 6, -W - 1.2), r=0.3)
    opt = U(opt, *[xpin(f, -16.5, 2.3, -W - 3.0, -W + 0.2, ch=0.3) for f in (72, 186)])
    # right: the long selector lever with its finger tab, and the two stops it clicks into
    sel = side([(44, -10, 3), (57, -2.5, 4), (150, -8, 1), (162, -8, 1), (162, -15.5, 1), (150, -15.5, 1), (57, -19.5, 4)], W - 0.2, W + 1.7, r=0.35)
    sel = U(sel, fbox(151, 162, -15.5, -8, W + 1.5, W + 8.5, r=1.0), xpin(56, -11, 6.2, W, W + 3.2, ch=0.5), r=0.4)
    stops = U(*[sphere((W - 0.9, y, -168), 1.9) for y in (-8, -24)])
    M.part("recv", U(recv, opt, sel, stops), STEEL, 3000, h=0.35, rules=[(VOID, fbox(152, 215, -39.5, -12, -12, 12), 0.5)])

    # ---------------- top cover: a pressed arch with stiffening ribs, cut away on the right for the bolt handle
    arch = [(-15.5, 7.6)] + arc((0, 14.2), 15.5, 180, 0, 15) + [(15.5, 7.6)]
    arch2 = [(-16.5, 12)] + arc((0, 14.2), 16.5, 180, 0, 15) + [(16.5, 12)]
    cover = I(front(arch, 5, 199, r=0.6), side([(3, 6), (3, 15, 3), (17, 30, 12), (201, 30), (201, 6)], -18, 18), r=1.2)
    cover = U(cover, front(arch2, 38, 45.5, ch=1.0).rep("z", -42, 4))
    port = fbox(101, 202, 5, 19.6, 6.2, 20)
    cover = D(cover, port, ch=0.5)
    cover = U(cover, rod(-1.5, 7, 3.6, c=(0, 17), rd=1.2))                 # the spring guide's button at the back
    M.part("cover", cover, STEEL, 2400, h=0.35, rules=[(VOID, fbox(101, 200, 7.5, 20.5, 5.2, 16.2), 0.4)])

    # ---------------- bolt carrier and its handle (they move)
    car = fbox(102, 199.5, 8.1, 19.2, 6.6, 15.3, ch=0.6)
    car = D(car, fbox(116, 119.5, 13, 21, 13.6, 17).rep("z", -9, 5), r=0.3)
    knob = U(rcone((14, 13.6, -187), (33, 13.6, -191.5), 4.3, 4.0), sphere((35, 13.6, -192), 5.0), k=1.5)
    M.part("bolt", U(car, knob, r=1.0), BARE, 500, group="bolt", h=0.3)

    # ---------------- rear sight block, leaf and slider
    rsb = side([(196, 7), (196, 26.5, 2), (203, 33, 3), (247, 33, 4), (262, 21, 2), (262, 7)], -13.5, 13.5, r=1.4)
    rsb = D(rsb, fbox(199.5, 264, 26.2, 41, -5.3, 5.3), ch=0.3)
    leaf = U(fbox(203, 286, 27.2, 30.6, -4.6, 4.6, r=0.6), xpin(279, 28.5, 3.4, -6.6, 6.6, ch=0.4))
    notch = D(fbox(203, 207.6, 27.2, 41.2, -7.6, 7.6, r=0.7), fbox(200, 210, 37.4, 44, -1.3, 1.3))
    slider = D(fbox(236, 247, 26.4, 32.2, -8.6, 8.6, ch=0.7), fbox(238, 239.2, 24, 34, 7.8, 10).sym().rep("z", -2.4, 4))
    M.part("rsight", U(rsb, leaf, notch, slider), STEEL, 450, half=True, h=0.3)

    # ---------------- barrel, gas system, front sight, muzzle
    barrel = lathe([(470, 0), (470, 9.3), (478, 9.3), (483, 8.3, 1), (606, 7.4), (679, 7.4), (679, 0)])
    gblock = U(side([(498, -10.5, 2), (540, -10.5, 2), (540, 9, 2), (525, 34.5, 3), (504, 34.5, 3), (498, 27, 2)], -8.6, 8.6, r=1.6), rod(497, 541, 11.4, rd=1.2), r=1.5)
    gblock = U(gblock, fbox(519, 538, -18, -9, -3.2, 3.2, r=1.0), r=0.8)
    gtube = U(rod(258, 296, 8.5, c=(0, 24.6)), rod(463, 506, 8.5, c=(0, 24.6)), rod(284, 291.5, 10.6, c=(0, 24.6), ch=0.6), rod(467.5, 475, 10.6, c=(0, 24.6), ch=0.6))
    fsb = U(rod(612, 646, 10.6, ch=0.9), side([(616, 5), (643, 5), (639, 25, 1.5), (619, 25, 1.5)], -6.2, 6.2, r=0.9), r=1.2)
    ears = D(D(cyl("f", (0, 43.5), 12.4, 620.5, 637.5, ch=0.5), cyl("f", (0, 43.5), 9.5, 610, 650)), fbox(600, 660, 47.5, 64, -5.6, 5.6), ch=0.4)
    post = U(ypin(629, 0, 1.2, 30, 51.5), xpin(629, 31.5, 4.3, -6.6, 6.6, ch=0.5))
    brake = D(lathe([(647, 0), (647, 9.7, 0.7), (681, 9.7, 0.7), (681, 0)]), side([(667, 10.5), (705, 10.5), (705, -10.5), (681.5, -10.5)], -13, 13), ch=0.4)
    crod = U(rod(486, 669, 3.1, c=(0, -13.4)), rod(665.5, 674, 4.1, c=(0, -13.4), ch=0.6))
    crod = D(crod, fbox(669.5, 676, -14.1, -12.7, -6, 6))
    steel = D(U(barrel, gblock, gtube, U(fsb, ears, post, r=0.6), brake, crod), rod(640, 700, 3.95))
    M.part("barrel", steel, STEEL, 1700, half=True, h=0.3, rules=[(VOID, rod(641, 700, 4.3), 0.2)])

    # ---------------- wood: handguards
    # the lower guard swells where the palm goes: the full-width section, trimmed to an outline seen from above
    lower = front([(-23.4, 13), (-23.4, -10, 10), (-12, -27.5, 10), (12, -27.5, 10), (23.4, -10, 10), (23.4, 13)], 264, 476, r=1.6)
    plan = [(262, 18.6), (300, 18.6), (338, 23.4, 30), (404, 23.4, 30), (446, 18.6), (478, 18.6)]
    lower = I(lower, top(plan + [(f, -x) for f, x, *_ in plan[::-1]], -40, 20), r=2.5)
    # (no channel for the barrel: what cannot be seen is not modelled)
    upper = front([(-15.6, 12.6), (-15.6, 25, 5), (-9, 38.4, 8), (9, 38.4, 8), (15.6, 25, 5), (15.6, 12.6)], 292, 467, r=1.4)
    ret = D(front([(-19.6, 14), (-19.6, -12, 8.6), (-11.4, -28.6, 9.6), (11.4, -28.6, 9.6), (19.6, -12, 8.6), (19.6, 14)], 476, 485.5, r=0.8), rod(470, 490, 9.6))
    M.part("guards", U(lower, upper), WOOD, 900, half=True, h=0.45, err=0.9)
    M.part("retainer", ret, STEEL, 100, half=True, h=0.35)

    # ---------------- magazine: a curved, ribbed steel box
    C, R = (458.0, -18.0), 276.0
    a_top, a_bot = 182.5, 222.5
    body = arcbar(C, R, a_top, a_bot, 33, 13, rc=4.5, seg=8)
    ribs = U(*[arcbar(C, R + o, a_top, a_bot, 1.7, 1.5, rc=1.4, xc=13.0, seg=8) for o in (-17, 0, 17)]).sym()
    spine = arcbar(C, R + 33.4, a_top, a_bot, 1.6, 5.5, rc=1.5, seg=8)
    floor = arcbar(C, R + 0.6, a_bot - 1.4, a_bot + 0.5, 35.4, 14.6, rc=1.6)
    cross = U(*[arcbar(C, R, a, a + 0.5, 30, 14.1, rc=1.2) for a in (a_bot - 8, a_bot - 4.5)])
    mag = U(body, ribs, spine, cross, floor, r=0.8)
    # the top round, seen when the magazine is out
    tf, ty = arcpt(C, R, a_top)
    case = lathe([(-22, 0), (-22, 5.5, 0.6), (4, 5.3), (9, 4.3, 1), (14, 4.2), (14, 0)]).rot("x", -3, (0, 0, 0)).at(0, ty + 9.5, -(tf - 1))
    slug = lathe([(13.5, 0), (13.5, 3.9), (22, 3.4, 3), (30, 0.6, 1.5), (30, 0)]).rot("x", -3, (0, 0, 0)).at(0, ty + 9.5, -(tf - 1))
    lips = D(arcbar(C, R, a_top - 2.6, a_top + 0.2, 30, 11.6, rc=2), fbox(tf - 40, tf + 40, ty - 2, ty + 30, -6.2, 6.2))
    M.part("mag", U(mag, lips), STEEL, 900, group="mag", half=True, h=0.4)
    M.part("round", U(case, slug), BRASS, 120, group="mag", half=True, h=0.3, rules=[(BARE, slug, 0.25)])

    # ---------------- trigger, guard, magazine catch
    guard = D(side([(87, -37), (151, -37), (151, -43, 1), (146, -68, 7), (96, -70, 8), (87, -58, 4)], -8.2, 8.2, r=0.5),
              side([(88.8, -30), (149.2, -30), (149.2, -43, 1), (144.6, -66.3, 6), (97, -68.3, 7), (88.8, -57.5, 3)], -10, 10))
    trig = side([(118, -36), (124.5, -36), (123.2, -48, 4), (119, -58, 3), (114.5, -60.5, 1.2), (113.2, -58.5, 1.2), (117, -49, 5)], -3.1, 3.1, r=1.1)
    catch = side([(150.2, -38), (157, -38), (155.5, -52, 2), (152, -63, 1.5), (148.6, -63, 1.5), (150.6, -50, 3)], -6.6, 6.6, r=0.9)
    M.part("trigger", U(guard, trig, catch), STEEL, 260, half=True, h=0.3)

    # ---------------- pistol grip
    grip = side([(52, -36), (93, -36), (92, -46, 3), (84.5, -62, 9), (72, -137, 6), (33, -131, 7), (38, -96, 30), (52, -52, 8)], -12.6, 12.6, r=8.5)
    grip = D(grip, torus("x", (0, -62, -93.5), 9.2, 3.2).stretch(1.6, 1, 1), k=2)
    M.part("grip", grip, WOOD, 420, half=True, h=0.45, err=0.8)

    # ---------------- stock, butt plate, sling loop
    stock = side([(6, 7.5), (6, -37.5), (-22, -43, 20), (-243, -121, 5), (-247, -116, 3), (-247, -1, 3), (-242, 3.2, 4)], -16.6, 16.6, r=7.5)
    stock = I(stock, top([(8, 15.8), (-60, 15.2), (-248, 17.2), (-248, -17.2), (-60, -15.2), (8, -15.8)], -130, 20), r=6)
    plate = I(side([(-246.2, 4.2, 4), (-246.2, -122.5, 5), (-250.4, -122.5, 2), (-250.4, 4.2, 2)], -17.2, 17.2, r=1.2), stock.grow(1.2).clip(lo=(None, None, 200)), r=0.6)
    tang = fbox(-34, 2, 6.5, 9.4, -7, 7, r=1.0)
    M.part("stock", stock, WOOD, 600, half=True, h=0.55, err=0.9)
    M.part("butt", U(plate, tang), STEEL, 140, half=True, h=0.4)
    loop = U(torus("x", (-19.4, -58, 196), 8.5, 1.5), fbox(-203, -189, -52, -44, -19.8, -16.2, r=0.8), torus("x", (-21.2, -4, -481), 7.5, 1.4), fbox(474, 488, -10, 0, -21.4, -18.6, r=0.7))
    M.part("loops", loop, STEEL, 260, h=0.3, err=0.6)

    # ---------------- hands
    M.grip("rh", "r", at=(12.6, -84, -43), fingers=(0.1, -0.2, -0.97), palm=(-1, 0, -0.1), against=("body",), set={0: 0.45, 1: 0.7, 2: 0.3, 12: -0.42, 13: 0.25, 14: 0.3})
    M.grip("lh", "l", at=(-4, -27, -372), fingers=(0.82, 0.12, -0.56), palm=(0.25, 1, 0), against=("body",))
    M.grip("lhMag", "l", at=(-13.5, -150, -214), fingers=(0.1, -0.2, -0.97), palm=(1, 0, 0), against=("mag",), on="mag")
    M.grip("rhBolt", "r", at=(42, 4, -128), fingers=(-0.12, 0.12, -0.985), palm=(-0.75, -0.66, 0), against=("bolt", "body"), on="bolt", seat=False, set={0: 0.3, 1: 0.5, 2: 0.4, 3: 0.35, 4: 0.55, 5: 0.4, 6: 0.4, 7: 0.6, 8: 0.4, 9: 0.5, 10: 0.6, 11: 0.4, 12: -0.2, 13: 0.2, 14: 0.2})
    return M.done(
        lod=0.17,
        pose=dict(pos=[60, -118, -235], rot=[-0.06, 0.07, -0.10]),
        muzzle=[0, 0, -682], port=[17, 13, -150],
        bolt=dict(travel=[0, 0, 92], fire=68),
    )

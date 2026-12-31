"""Sidearm: a polymer-framed pistol with a steel slide. Millimetres; bore at x = 0, y = 0; f = 0 at the back of the slide."""
from common import *

RAKE = 0.24            # how far the grip leans back, forward distance per unit of drop


def magazine(M, top_f, top_y, depth=33.0, hw=9.8, length=118.0, base=(46, 15.2, 8)):
    """A box magazine lying along the grip's lean: its top front corner at (top_f, top_y)."""
    k = 1 / np.hypot(1, RAKE)
    ax = np.array([-RAKE * k, -k])        # down the magazine in (f, y)
    nx = np.array([k, -RAKE * k])         # towards its front
    o = np.array([top_f, top_y])
    P = lambda u, v: tuple(o + ax * u - nx * (depth - v))
    body = side([P(0, 0), P(0, depth), P(length, depth), P(length, 0)], -hw, hw, r=2.2)
    holes = U(*[cyl("x", (P(u, depth * 0.72)[1], -P(u, depth * 0.72)[0]), 1.7, hw - 1.2, hw + 2, n=6) for u in (34, 52, 70, 88)]).sym()
    plate = side([P(length - 1, -3), P(length - 1, depth + 6), P(length + base[2], depth + 5), P(length + base[2], -2)], -base[1], base[1], r=2.2)
    lips = D(side([P(-6, 2), P(-6, depth - 5), P(1, depth), P(1, 0)], -hw + 0.8, hw - 0.8, r=1.2), side([P(-8, 6), P(-8, depth - 9), P(-2, depth - 7), P(-2, 5)], -hw * 0.55, hw * 0.55))
    c = o + ax * (-3.0) - nx * (depth - 15)
    rot = np.degrees(np.arctan2(-ax[0], -ax[1])) * 0 - 6
    case = lathe([(-8, 0), (-8, 4.9, 0.5), (9, 4.85), (9, 0)], n=10).rot("x", rot, (0, 0, 0)).at(0, c[1], -c[0])
    slug = lathe([(8.5, 0), (8.5, 4.5), (13, 4.2, 3), (19.5, 1.2, 2), (19.5, 0)], n=10).rot("x", rot, (0, 0, 0)).at(0, c[1], -c[0])
    M.part("mag", D(U(body, lips), holes), STEEL, 300, group="mag", half=True, h=0.3)
    M.part("magbase", plate, POLY, 110, group="mag", half=True, h=0.32)
    M.part("round", U(case, slug), BRASS, 90, group="round", half=True, h=0.26, rules=[(BARE, slug, 0.25)])


def model():
    M = Model()

    # ---------------- slide (it moves)
    sec = [(-12.7, -7.2), (-12.7, 8.5, 2.2), (-9.6, 14.2, 2.0), (9.6, 14.2, 2.0), (12.7, 8.5, 2.2), (12.7, -7.2)]
    sl = front(sec, 0, 184, ch=1.2)
    sl = D(sl, side([(150, -9), (186, -9), (186, -2.5), (160, -2.5, 3)], -14, 14), ch=0.8)                   # the nose is relieved underneath
    sl = D(sl, fbox(66, 105, 4.2, 18, 1.5, 16), ch=0.5)                                                      # ejection port, top right
    sl = D(sl, serrations(7, 41, -5.5, 12.5, 12.7, depth=0.8, pitch=3.8, slant=-14), serrations(141, 167, -5.5, 12.5, 12.7, depth=0.8, pitch=3.8, slant=-14))
    sl = D(sl, rod(170, 190, 7.5, n=12), fbox(-2, 6, -8, 3, -4.6, 4.6))
    rear = D(fbox(4, 18.5, 13.4, 19.6, -9.4, 9.4, ch=1.2), fbox(0, 22, 15.8, 22, -1.7, 1.7), side([(18.5, 13), (18.5, 20), (12.5, 20)], -11, 11))
    blade = side([(171.5, 13.6), (180.5, 13.6), (180.5, 16.5), (178, 19.2), (171.5, 19.2)], -1.9, 1.9, ch=0.4)
    extractor = fbox(62, 96, 1.5, 4.0, 12.3, 13.2, ch=0.3)
    M.part("slide", U(sl, rear, blade, extractor), STEEL, 2300, group="bolt", h=0.26, rules=[(VOID, U(fbox(-1, 5.6, -7.6, 2.6, -4.2, 4.2), rod(171, 186, 7.2)), 0.25)])

    # ---------------- barrel and its hood (stay put), seen at the muzzle and through the port
    barrel = D(U(rod(100, 185.5, 6.9, n=12, ch=0.6), fbox(62, 108, 2.5, 13.4, -9, 9, ch=0.6), rod(30, 110, 6.6, n=12)), rod(170, 190, 4.6, n=8))
    guide = rod(150, 183.5, 3.6, c=(0, -9.4), n=8, ch=0.5)
    M.part("barrel", U(barrel, guide), BARE, 320, h=0.26, rules=[(VOID, rod(171, 190, 4.9), 0.2)])

    # ---------------- frame: polymer, with the trigger guard and the grip in one piece
    prof = [(170, -7.6), (170, -18, 2), (158, -20.5), (122, -20.5), (120, -23, 1), (104, -23), (101, -47, 6), (93, -54, 5), (45, -51.5, 6), (41, -46, 3),
            (35, -61, 10), (32, -72, 14), (15, -124, 4), (-31, -121, 5), (-24, -88, 50), (-17, -50, 30), (-21, -28, 8), (-27, -17, 4), (-12, -7.6, 4)]
    fr = side(prof, -12.6, 12.6, r=3.2)
    inside = side([(50, -24), (97, -24), (95, -45, 5), (89, -49.5, 4), (48, -47, 5), (46, -42, 3)], -20, 20)                # the hole of the trigger guard
    fr = D(fr, inside, r=1.4)
    fr = D(fr, fbox(126, 131, -24, -17.5, -20, 20).rep("z", -10, 3), ch=0.4)                                                 # accessory rail notches
    fr = D(fr, fbox(-27, 7, -127, -112, -9.4, 9.4))                                                                          # magazine well mouth
    panel = side([(22, -58), (9, -112, 3), (-24, -110, 3), (-16, -76, 60), (-8, -52, 8)], 12.0, 13.6, r=0.8).sym()            # the grip panels stand a little proud
    M.part("frame", U(fr, panel), POLY, 2000, half=True, h=0.3, err=0.5, rules=[(RUBBER, side([(21, -59), (8.5, -111), (-23, -109), (-15.5, -76), (-7.5, -53)], 12.3, 15).sym(), 0.4)])

    # ---------------- small parts: trigger, slide stop, takedown tabs, magazine button
    trig = side([(70, -22), (77, -22), (76.4, -33, 4), (73.4, -41, 3), (69, -43.5, 1.2), (67.6, -41.6, 1.2), (70.8, -33, 5)], -3.4, 3.4, r=1.2)
    stop = U(side([(36, -6.4, 1), (72, -6.4, 1), (72, -9.6, 1), (58, -10.6), (36, -10.6, 1.5)], -14.4, -12.4, r=0.5), fbox(36, 48, -11, -5.6, -15.6, -13.6, r=0.8))
    tabs = fbox(78, 86, -15.4, -11.4, 12, 13.8, r=0.6).sym()
    button = xpin(36, -40, 4.0, -14.6, -12, ch=0.6, n=10)
    M.part("trigger", trig, POLY, 110, half=True, h=0.26)
    M.part("levers", U(stop, tabs, button), STEEL, 330, h=0.26)

    magazine(M, 33.0, -18.0)

    # ---------------- hands
    M.grip("rh", "r", at=(12.6, -68, 16), fingers=(0.08, -0.23, -0.97), palm=(-1, 0, -0.08), against=("body",), set={0: 0.3, 1: 0.6, 2: 0.3, 12: 0.6, 13: -0.5, 14: -0.1, 19: -0.4})
    M.grip("lh", "l", at=(-22, -74, 8), fingers=(-0.08, -0.23, -0.97), palm=(1, 0, -0.08), against=("body",), grow=12, seat=False)
    M.grip("lhMag", "l", at=(0, -140, 12), fingers=(0.25, 0.2, -0.95), palm=(0, 1, 0.2), against=("mag",), on="mag")
    M.grip("lhAway", "l", at=(-90, -270, 60), fingers=(0.3, 0.6, -0.7), palm=(1, 0, 0), against=("mag",), on="body", seat=False, set={0: 0.35, 1: 0.45, 2: 0.3, 3: 0.35, 4: 0.45, 5: 0.3, 6: 0.35, 7: 0.45, 8: 0.3, 9: 0.35, 10: 0.45, 11: 0.3, 12: 0.2, 13: 0.2, 14: 0.2})
    return M.done(
        lod=0.17,
        pose=dict(pos=[62, -102, -330], rot=[-0.03, 0.06, -0.06]),
        muzzle=[0, 0, -186], port=[10, 12, -86],
        bolt=dict(travel=[0, 0, 42], fire=42),
    )

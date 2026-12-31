"""Hammer .50: the heavy pistol. All bare steel: a tall fixed barrel with a rib, a short slide behind it, rubber grips.
Millimetres; bore at x = 0, y = 0; f = 0 at the back of the slide."""
from common import *
import pistol


def model():
    M = Model()
    pistol.RAKE = 0.26

    # ---------------- barrel: fixed, tall, with a ribbed top and a short rail
    sec = [(-13.5, -14), (-13.5, 4, 3), (-7.2, 17.5, 2.5), (7.2, 17.5, 2.5), (13.5, 4, 3), (13.5, -14)]
    bar = front(sec, 96, 266, ch=1.4)
    bar = D(bar, side([(232, -16), (268, -16), (268, -4, 3), (240, -4, 5)], -15, 15), ch=1.0)
    bar = U(bar, rail(150, 244, 22.0, w=8.2, foot=6))
    flutes = fbox(120, 236, -3.0, 2.0, 12.4, 16, r=1.0).sym()
    bar = D(bar, flutes, rod(252, 272, 8.6, n=12), ch=0.5)
    crown = D(rod(250, 267.5, 8.2, n=12, ch=0.7), rod(240, 272, 6.5, n=10))
    sightf = side([(248, 17), (262, 17), (262, 20.5), (258, 24.5), (248, 24.5)], -2.1, 2.1, ch=0.5)
    M.part("barrel", U(bar, crown, sightf), BARE, 1900, half=True, h=0.28, rules=[(VOID, rod(241, 268, 6.9), 0.2)])

    # ---------------- slide (it moves): the back third, deeply grooved
    ssec = [(-15.5, -14), (-15.5, 5, 3), (-9, 18.5, 2.5), (9, 18.5, 2.5), (15.5, 5, 3), (15.5, -14)]
    sl = front(ssec, 0, 98, ch=1.5)
    sl = D(sl, serrations(8, 50, -10, 14, 15.5, depth=1.2, pitch=5.2, slant=-18), fbox(60, 96, 6, 22, 2, 18), ch=0.5)
    rear = D(fbox(5, 21, 17.8, 24.8, -10, 10, ch=1.3), fbox(0, 24, 20.4, 27, -1.8, 1.8))
    safety = U(xpin(30, 2, 5.6, -17.6, -15, ch=0.7, n=12), side([(24, 5.5, 2), (50, 3.6, 1.5), (50, 0.4, 1.5), (24, -1.5, 2)], -19.2, -16.6, r=0.8))
    spur = side([(-14, -2), (2, 6, 3), (2, -8), (-6, -10, 3)], -3.4, 3.4, r=1.4)
    M.part("slide", U(sl, rear), BARE, 1500, group="bolt", h=0.28)
    M.part("slidebits", U(safety, spur), STEEL, 320, group="bolt", h=0.26)

    # ---------------- frame: steel, a big squared guard, a deep grip
    prof = [(196, -14), (196, -27, 3), (126, -30), (122, -34, 2), (118, -62, 7), (108, -70, 6), (54, -67, 7), (48, -58, 5),
            (40, -66, 9), (18, -146, 4), (-36, -142, 6), (-24, -98, 70), (-14, -52, 24), (-22, -32, 6), (-26, -18, 4), (-10, -14, 3)]
    fr = side(prof, -13.6, 13.6, r=3.0)
    fr = D(fr, side([(60, -36), (114, -36), (111, -58, 6), (104, -63.5, 5), (60, -61, 6), (56, -54, 4)], -22, 22), r=1.6)
    fr = D(fr, fbox(-31, 12, -150, -134, -10.6, 10.6))
    M.part("frame", fr, BARE, 1700, half=True, h=0.3, err=0.5)
    grips = side([(31, -72), (13, -134, 4), (-28, -131, 4), (-18, -94, 70), (-9, -66, 10)], 12.6, 16.8, r=2.0).sym()
    grips = D(grips, fbox(-30, 36, -80, -78.4, 16, 20).rep("y", -6.0, 9).sym())
    M.part("grips", grips, RUBBER, 420, half=True, h=0.3, err=0.5)
    trig = side([(82, -34), (90, -34), (89.2, -46, 4), (86, -55, 3), (81, -57.6, 1.3), (79.4, -55.4, 1.3), (83, -46, 5)], -3.8, 3.8, r=1.3)
    button = xpin(40, -52, 4.4, -15.8, -13, ch=0.7, n=10)
    M.part("trigger", trig, STEEL, 110, half=True, h=0.26)
    M.part("button", button, STEEL, 70, h=0.26)

    pistol.magazine(M, 40.0, -30.0, depth=38.0, hw=10.4, length=122.0, base=(50, 16.0, 9))

    # ---------------- hands
    M.grip("rh", "r", at=(13.6, -84, 14), fingers=(0.08, -0.25, -0.965), palm=(-1, 0, -0.08), against=("body",), set={0: 0.3, 1: 0.6, 2: 0.3, 12: 0.6, 13: -0.5, 14: -0.1, 19: -0.4})
    M.grip("lh", "l", at=(-23, -90, 6), fingers=(-0.08, -0.25, -0.965), palm=(1, 0, -0.08), against=("body",), grow=12, seat=False)
    M.grip("lhMag", "l", at=(0, -155, 10), fingers=(0.25, 0.2, -0.95), palm=(0, 1, 0.2), against=("mag",), on="mag")
    M.grip("lhAway", "l", at=(-90, -280, 60), fingers=(0.3, 0.6, -0.7), palm=(1, 0, 0), against=("mag",), on="body", seat=False, set={0: 0.35, 1: 0.45, 2: 0.3, 3: 0.35, 4: 0.45, 5: 0.3, 6: 0.35, 7: 0.45, 8: 0.3, 9: 0.35, 10: 0.45, 11: 0.3, 12: 0.2, 13: 0.2, 14: 0.2})
    return M.done(
        lod=0.17,
        pose=dict(pos=[62, -104, -340], rot=[-0.03, 0.06, -0.06]),
        muzzle=[0, 0, -268], port=[12, 14, -78],
        bolt=dict(travel=[0, 0, 50], fire=50),
    )

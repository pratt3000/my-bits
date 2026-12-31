"""The people: one body in loose clothes, and two sets of kit to wear over it.
Millimetres; y is up from the ground, the figure faces -z, its right side is +x. It stands the way the
game's skeleton is bound: upright, arms straight down at its sides. Everything is sculpted for the right
half and mirrored, except what a person wears on one side only.
Groups: "body" (clothes, gloves, boots: both sides wear it), "raider" and "warden" (heads and kit)."""
from common import *

# bones, as src/52-chars.js numbers them
ROOT, PELVIS, SPINE, CHEST, HEAD, ARM_L, FORE_L, HAND_L, ARM_R, FORE_R, HAND_R, THIGH_L, SHIN_L, FOOT_L, THIGH_R, SHIN_R, FOOT_R = range(17)
MIRROR = [0, 1, 2, 3, 4, 8, 9, 10, 5, 6, 7, 14, 15, 16, 11, 12, 13]
AX = 205.0          # how far out the arms hang
LX = 95.0           # how far out the legs stand


def ramp(v, a, b):
    """0 at a, 1 at b, smooth."""
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def two(n, b0, b1, w):
    return np.stack([np.full(n, b0, np.uint8) if np.isscalar(b0) else b0.astype(np.uint8), np.full(n, b1, np.uint8) if np.isscalar(b1) else b1.astype(np.uint8),
                     np.round(np.clip(w, 0, 1) * 255).astype(np.uint8), np.zeros(n, np.uint8)], 1)


def chain(v, steps):
    """Bones along a limb. v rises along it; steps = [(bone, v where it hands over to the next, half-width of the hand-over), ..., (last bone,)]."""
    n = len(v)
    b0 = np.full(n, steps[0][0], np.uint8); b1 = b0.copy(); w = np.ones(n)
    for i in range(len(steps) - 1):
        bone, at, hw = steps[i]
        t = ramp(v, at - hw, at + hw)                    # 0 = this bone, 1 = the next
        sel = t > 0
        b0[sel] = steps[i + 1][0]; b1[sel] = bone; w[sel] = t[sel]
    return two(n, b0, b1, w)


def skin(P, part):
    n = len(P); x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    torso = chain(y, [(PELVIS, 1035, 45), (SPINE, 1215, 55), (CHEST, 1500, 28), (HEAD,)])
    if part in ("head_r", "head_w", "helmet", "hband", "goggles_r", "goggles_w", "lens_r", "lens_w"):
        return two(n, HEAD, CHEST, ramp(y, 1475, 1530))
    if part == "wraptail":
        return two(n, CHEST, HEAD, ramp(y, 1560, 1500))
    if part == "brassard":
        return two(n, ARM_L, ARM_L, np.ones(n))
    if part in ("arm", "hand"):
        a = chain(-y, [(ARM_R, -1140, 42), (FORE_R, -872, 16), (HAND_R,)])
        # the shoulder: the top of the sleeve belongs partly to the chest
        sh = ramp(y, 1380, 1470) * ramp(x, AX + 30, AX - 45)
        k = (a[:, 0] == ARM_R) & (a[:, 2] == 255) & (sh > 0)
        a[k, 1] = CHEST; a[k, 2] = np.round((1 - sh[k] * 0.85) * 255)
        return a
    if part in ("leg", "boot", "sole", "kneepad", "holster"):
        l = chain(-y, [(THIGH_R, -500, 46), (SHIN_R, -118, 24), (FOOT_R,)])
        hip = ramp(y, 880, 1000)                         # the seat of the trousers goes with the pelvis
        k = (l[:, 0] == THIGH_R) & (l[:, 2] == 255) & (hip > 0)
        l[k, 1] = PELVIS; l[k, 2] = np.round((1 - hip[k]) * 255)
        return l
    if part == "sashtail":
        return two(n, PELVIS, THIGH_L, ramp(y, 900, 990))
    if part in ("belt", "satchel", "flask"):
        return two(n, PELVIS, PELVIS, np.ones(n))
    if part == "radio":
        return two(n, CHEST, CHEST, np.ones(n))
    return torso


def model():
    M = Model()
    cloth = noise3(46.0, 5)
    fine = noise3(17.0, 9)

    def folds(amp=3.2):
        return lambda X, Y, Z: F(amp) * cloth(X, Y, Z) + F(amp * 0.35) * fine(X, Y, Z)

    def band(base, lo, hi, t0, t1):
        """A strap lying on a body: the layer between t0 and t1 mm off its surface, inside a box."""
        return I(D(base.grow(t1), base.grow(t0)), box(lo, hi))

    # ================= the body =================
    # torso: a jacket over ribs, belly and hips, bloused at the waist; the collar stands up round the neck
    ribs = ellipsoid((0, 1310, 2), (190, 180, 126))                                                      # broad through the chest,
    belly = ellipsoid((0, 1100, -6), (168, 150, 124))                                                    # a little less at the waist,
    hips = ellipsoid((0, 950, 6), (160, 120, 124))                                                       # narrower again at the hips
    yoke = rcone((0, 1424, 6), (172, 1420, 4), 70, 62)
    traps = ellipsoid((0, 1462, 14), (104, 46, 74))
    neck = rcone((0, 1440, 6), (0, 1540, 0), 64, 56)
    torso0 = U(ribs, belly, hips, yoke, traps, neck, k=44)
    torso = torso0.warp(folds(3.6), 5)
    M.part("torso", I(torso, halfspace("y", 1541), halfspace("y", 1000, keep="above")), CLOTH, 1200, half=True, h=1.6, err=1.2, smooth=True, ao="core")

    # arm: a sleeve from shoulder to wrist, bunched at the elbow, and a gloved fist
    upper = rcone((AX - 6, 1428, 2), (AX, 1142, 6), 66, 54)
    fore = rcone((AX, 1142, 6), (AX, 890, 0), 52, 39)
    crease = lambda X, Y, Z: F(4.5) * np.exp(-((Y - 1142) / F(46)) ** 2) * np.sin(Y * F(0.21) + F(1.4) * np.sin(X * F(0.05)))
    cap = ellipsoid((AX - 4, 1418, 2), (72, 80, 76))                                                     # the shoulder itself
    lump = noise3(120.0, 7)
    wind = lambda X, Y, Z: F(3.4) * np.sin(F(2.0) * np.arctan2(Z, X - F(AX)) + Y * F(0.028) + F(2.2) * lump(X, Y, Z)) * np.clip((F(1400) - Y) / F(120), 0, 1)
    arm = U(U(upper, fore, k=16), cap, k=30).warp(lambda X, Y, Z: folds(2.0)(X, Y, Z) + crease(X, Y, Z) + wind(X, Y, Z), 10)
    cuff = I(rcone((AX, 908, 0), (AX, 882, 0), 43, 42), fbox(-80, 80, 880, 908, 100, 300))
    M.part("arm", U(arm, cuff, k=4), CLOTH, 700, half=True, h=1.5, err=1.1, smooth=True, ao="arm", aoSolo=True)
    palm = box((AX - 19, 770, -43), (AX + 19, 888, 43), r=14, rnd=True)
    fingers = rcone((AX - 17, 772, -36), (AX - 17, 772, 34), 23, 21)                                   # curled in towards the thigh
    thumb = U(rcone((AX - 4, 848, -38), (AX - 18, 800, -55), 16, 13), sphere((AX - 18, 800, -55), 13.5), k=3)
    knuckle = box((AX + 14, 792, -36), (AX + 24, 828, 36), r=5, rnd=True)
    hand = U(U(palm, fingers, k=9), thumb, k=6)
    hand = D(hand, fbox(-36.5, -35, 746, 800, AX - 44, AX - 8).rep("z", 23, 4), k=1.5)                   # the grooves between the fingers
    M.part("hand", U(hand, knuckle, k=2), LEATHER, 330, half=True, h=1.0, err=0.8, smooth=True, ao="arm", aoSolo=True, rules=[(HARD, knuckle.grow(0.5), 0.8)])

    # leg: loose trousers, gathered into the boot
    thigh = rcone((LX + 2, 930, 4), (LX, 505, -8), 94, 74)
    shin = rcone((LX, 505, -8), (LX, 215, 8), 74, 64)
    knee = lambda X, Y, Z: F(5.0) * np.exp(-((Y - 505) / F(60)) ** 2) * np.sin(Y * F(0.17) + F(1.2) * np.sin(X * F(0.045)))
    blouse = ellipsoid((LX, 270, 6), (68, 44, 70))                                                      # where the cloth is tucked and sags over the boot top
    seat = ellipsoid((0, 945, 8), (158, 112, 122))                                                      # the trousers go on up under the jacket
    leg0 = U(U(U(thigh, shin, k=24), blouse, k=14), seat, k=34)
    leg = leg0.warp(lambda X, Y, Z: folds(3.2)(X, Y, Z) + knee(X, Y, Z), 9)
    pocket = U(band(leg0, (LX + 30, 600, -70), (LX + 200, 760, 60), 0, 13), band(leg0, (LX + 30, 716, -74), (LX + 200, 768, 64), 0, 17))   # and its flap
    M.part("leg", I(U(leg, pocket, k=3), halfspace("y", 1024)), CLOTH2, 900, half=True, h=1.7, err=1.2, smooth=True, ao="leg")
    # boot: a laced shaft, a foot with a rounded toe, a treaded sole
    shaft = rcone((LX, 285, 6), (LX, 96, 8), 53, 50)
    foot = box((LX - 46, 20, -186), (LX + 46, 90, 74), r=28, rnd=True)
    toe = ellipsoid((LX, 58, -146), (47, 44, 58))
    welt = top([(-76, LX - 40, 30), (-76, LX + 40, 30), (120, LX + 47, 60), (198, LX + 22, 30), (198, LX - 22, 30), (120, LX - 47, 60)], 14, 44, r=6)      # the upper comes down square onto the sole
    upperb = U(U(U(shaft, foot, k=26), toe, k=18), welt, k=10)
    laces = U(*[capsule((LX - 15, yy, -45 - (250 - yy) * 0.06), (LX + 15, yy + 9, -45 - (250 - yy) * 0.06), 3.0) for yy in (130, 160, 190, 220)])
    # (the top of the boot is inside the trouser leg and is not made)
    M.part("boot", I(U(upperb, laces, k=1.5), halfspace("y", 246)), BOOT, 600, half=True, h=1.2, err=0.9, smooth=True, ao="leg")
    sole = top([(-80, LX - 42, 32), (-80, LX + 42, 32), (120, LX + 50, 62), (203, LX + 23, 32), (203, LX - 23, 32), (120, LX - 50, 62)], 0, 22, r=3)
    sole = D(sole, fbox(60, 68, -4, 7, LX - 62, LX + 62).rep("z", 24, 9), fbox(-16, 28, -4, 11, LX - 62, LX + 62))
    M.part("sole", sole, RUBBER, 260, half=True, h=1.2, err=0.8, ao="leg")

    # ================= Raider: a wound head cloth, goggles, a leather chest rig, a sash =================
    skull = ellipsoid((0, 1628, -6), (90, 114, 102))
    wrap = ellipsoid((0, 1640, 2), (100, 112, 112))
    bands = U(*[torus("y", (0, yy, 2), rr, 9).rot("x", tilt, (0, 1640, 0)) for yy, rr, tilt in [(1668, 99, 14), (1700, 88, -10), (1642, 103, -18)]], k=6)
    veil = ellipsoid((0, 1562, -52), (78, 62, 70))                                                       # the cloth drawn over nose and mouth
    drape = ellipsoid((0, 1516, 30), (120, 50, 108))                                                     # and gathered on the shoulders
    head0 = U(U(wrap, bands, k=10), U(veil, drape, k=30), k=26)
    head = D(head0, ellipsoid((0, 1638, -108), (66, 22, 40)), k=10)                                      # the opening for the eyes
    head = U(head, I(skull, fbox(60, 140, 1612, 1664, -70, 70)), k=4).warp(folds(2.4), 4)
    M.part("head_r", I(head, halfspace("y", 1470, keep="above")), WRAP, 900, group="raider", half=True, h=1.4, err=1.0, smooth=True, ao="r", aoFrom=["core", "r"],
           rules=[(VOID, ellipsoid((0, 1638, -92), (62, 19, 22)), 2.0)])
    frame = D(box((-70, 1616, -114), (70, 1660, -88), r=12, rnd=True), box((8, 1624, -130), (60, 1653, -100), r=8, rnd=True).sym())
    lens = box((9, 1625, -108), (59, 1652, -101), r=7, rnd=True).sym()
    strap = band(wrap, (-200, 1626, -78), (200, 1650, 200), 1, 7)
    M.part("goggles_r", U(frame, strap), RUBBER, 320, group="raider", half=True, h=1.0, err=0.7, ao="r", aoFrom=["core", "r"])
    tailc = box((-78, 1310, 96), (-10, 1560, 124), r=12, rnd=True).rot("z", 5, (0, 1540, 0)).warp(folds(3.0), 5)           # the cloth's end, down the back
    M.part("wraptail", tailc, WRAP, 150, group="raider", h=1.5, err=1.1, smooth=True, ao="r", aoFrom=["core", "r"])
    M.part("lens_r", lens, VISOR, 40, group="raider", half=True, h=1.0, err=0.6, ao="r", aoFrom=["core", "r"])
    # chest rig: a band with four pouches, straps over the shoulders, a sash wound round the waist
    rigband = band(torso0, (-300, 1190, -300), (300, 1326, 300), 3, 12)
    pouch = lambda xx: U(box((xx - 32, 1176, -160), (xx + 32, 1300, -112), r=7), box((xx - 34, 1272, -164), (xx + 34, 1306, -110), r=6))
    pouches = U(pouch(38), pouch(112).rot("y", -24, (0, 0, 0)))
    straps = band(torso0, (82, 1300, -300), (128, 1600, 300), 3, 10)
    M.part("rig", U(rigband, pouches, straps), WEB, 1100, group="raider", half=True, h=1.3, err=0.8, ao="r", aoFrom=["core", "r"])
    # the sash: three turns of cloth wound flat round the waist, each lapping the last
    sash = U(band(torso0, (-300, 1014, -300), (300, 1050, 300), 1, 9), band(torso0, (-300, 1040, -300), (300, 1076, 300), 1, 11), band(torso0, (-300, 1066, -300), (300, 1098, 300), 1, 8)).warp(folds(1.2), 3)
    M.part("sash", sash, ACCENT, 560, group="raider", half=True, h=1.5, err=1.1, smooth=True, ao="r", aoFrom=["core", "r"])
    tail = box((-200, 850, -26), (-178, 1050, 30), r=10, rnd=True).warp(folds(2.4), 4)                   # the sash's end, hanging at the left hip
    satchel = U(box((160, 850, -40), (222, 990, 70), r=16, rnd=True), box((156, 950, -46), (226, 1000, 76), r=14, rnd=True))
    M.part("sashtail", tail, ACCENT, 120, group="raider", h=1.5, err=1.1, smooth=True, ao="r", aoFrom=["core", "r"])
    flask = U(ellipsoid((96, 968, 138), (46, 62, 30)), cyl("y", (138, 96), 13, 1020, 1046, ch=2, n=10), cyl("y", (138, 96), 16, 1040, 1052, ch=2, n=10))
    fstrap = band(ellipsoid((96, 968, 138), (46, 62, 30)), (84, 900, 100), (108, 1040, 180), 0.5, 4)
    M.part("flask", U(flask, fstrap), HARD, 220, group="raider", h=1.2, err=0.8, smooth=True, ao="r", aoFrom=["core", "r"], rules=[(WEB, fstrap.grow(0.3), 0.6)])
    M.part("satchel", satchel, WEB, 220, group="raider", h=1.4, err=0.9, smooth=True, ao="r", aoFrom=["core", "r"])

    # ================= Warden: helmet, balaclava and goggles, a plate carrier, pads and a holster =================
    face = ellipsoid((0, 1622, -8), (88, 116, 100))
    bala = U(face, ellipsoid((0, 1545, -4), (72, 50, 76)), k=30)
    M.part("head_w", I(bala.warp(folds(1.6), 3), halfspace("y", 1480, keep="above")), WRAP, 520, group="warden", half=True, h=1.4, err=1.0, smooth=True, ao="w", aoFrom=["core", "w"])
    dome = ellipsoid((0, 1668, 6), (112, 104, 130))
    shell = I(dome, U(halfspace("y", 1636, keep="above"), I(halfspace("y", 1586, keep="above"), halfspace("z", -6, keep="above"))), r=6)
    shell = D(shell, ellipsoid((0, 1656, 6), (101, 96, 120)), halfspace("y", 1560))
    rim = band(dome, (-200, 1632, -200), (200, 1646, 200), 0, 4)
    hband = band(dome, (-200, 1684, -200), (200, 1712, 200), 0.5, 3)
    M.part("helmet", U(shell, rim), HARD, 760, group="warden", half=True, h=1.2, err=0.8, smooth=True, ao="w", aoFrom=["core", "w"])
    M.part("hband", hband, ACCENT, 200, group="warden", half=True, h=1.2, err=0.8, smooth=True, ao="w", aoFrom=["core", "w"])
    gframe = D(box((-74, 1596, -114), (74, 1646, -84), r=14, rnd=True), box((6, 1604, -130), (64, 1639, -98), r=9, rnd=True).sym())
    glens = box((7, 1605, -106), (63, 1638, -99), r=8, rnd=True).sym()
    gstrap = band(face, (-200, 1610, -72), (200, 1634, 200), 1, 7)
    M.part("goggles_w", U(gframe, gstrap), RUBBER, 320, group="warden", half=True, h=1.0, err=0.7, ao="w", aoFrom=["core", "w"])
    M.part("lens_w", glens, VISOR, 40, group="warden", half=True, h=1.0, err=0.6, ao="w", aoFrom=["core", "w"])
    plates = U(band(torso0, (-126, 1128, -300), (126, 1424, -60), 3, 30), band(torso0, (-116, 1150, 60), (116, 1414, 300), 3, 28))
    cummer = band(torso0, (-300, 1130, -300), (300, 1290, 300), 3, 13)
    yoke_w = band(torso0, (78, 1380, -300), (136, 1600, 300), 3, 12)
    mags = U(*[U(box((xx - 31, 1128, -196), (xx + 31, 1252, -150), r=7), box((xx - 33, 1226, -200), (xx + 33, 1258, -148), r=6)) for xx in (34, 102)])
    rows = U(*[U(band(torso0, (-112, yy, -300), (112, yy + 22, -60), 29, 34), band(torso0, (-104, yy, 60), (104, yy + 22, 300), 27, 32)) for yy in (1276, 1316, 1356)])      # webbing sewn across them
    M.part("carrier", U(plates, cummer, yoke_w, mags, rows), HARD, 1700, group="warden", half=True, h=1.3, err=0.8, ao="w", aoFrom=["core", "w"],
           rules=[(WEB, rows, 0.8), (ACCENT, box((-62, 1196, -230), (62, 1232, -150)), 1.0)])
    brassard = I(D(rcone((-AX + 6, 1428, 2), (-AX, 1142, 6), 73, 61), rcone((-AX + 6, 1428, 2), (-AX, 1142, 6), 60, 48)), box((-400, 1262, -200), (0, 1330, 200)))
    M.part("brassard", brassard, ACCENT, 120, group="warden", h=1.3, err=0.9, smooth=True, ao="wa", aoFrom=["arm", "wa"])
    radio = U(box((-104, 1296, 138), (-40, 1410, 178), r=6), box((-98, 1404, 144), (-46, 1420, 172), r=4), cyl("y", (158, -86), 5.5, 1410, 1440, ch=1.5, n=8), rcone((-86, 1440, 158), (-86, 1590, 164), 3.2, 2.2))
    M.part("radio", radio, HARD, 260, group="warden", h=1.0, err=0.7, ao="w", aoFrom=["core", "w"], rules=[(RUBBER, rcone((-86, 1436, 158), (-86, 1592, 164), 4.5, 3.4), 0.5)])
    belt = band(torso0, (-300, 988, -300), (300, 1030, 300), 4, 13)
    M.part("belt", belt, WEB, 220, group="warden", half=True, h=1.4, err=0.9, ao="w", aoFrom=["core", "w"])
    pad = band(leg0, (LX - 70, 440, -200), (LX + 70, 580, -24), 3, 22)
    padstraps = U(band(leg0, (-300, 456, -40), (300, 474, 200), 2, 8), band(leg0, (-300, 540, -40), (300, 558, 200), 2, 8))
    M.part("kneepad", U(pad, padstraps), HARD, 300, group="warden", half=True, h=1.2, err=0.8, ao="wl", aoFrom=["leg", "wl"], rules=[(WEB, padstraps, 1.0)])
    holster = U(box((190, 640, -52), (228, 850, 30), r=14, rnd=True), band(leg0, (-300, 770, -300), (300, 792, 300), 2, 8), box((184, 846, -30), (208, 1000, 10), r=6))
    M.part("holster", holster, WEB, 260, group="warden", h=1.3, err=0.9, smooth=True, ao="wl", aoFrom=["leg", "wl"])

    return M.done(crease=58, aoRadius=120, mirror=MIRROR)

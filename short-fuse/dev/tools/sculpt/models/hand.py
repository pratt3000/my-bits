"""A right hand in a glove, with the wrist and a length of sleeve, skinned to seventeen bones.
Millimetres. The wrist is at the origin, the fingers point forward (-z), the palm faces down (-y) and the thumb
is on the left (-x). The left hand is this one mirrored by the game. Rest pose: open, fingers a little curled."""
from common import *

Y0 = np.array([0.0, 1.0, 0.0])


def chain(base, yaw, lens, pitch0=6.0, curl=9.0):
    """Joint positions of a finger: from its knuckle, forward, fanned by `yaw` degrees, each bone a little more bent."""
    J = [np.array(base, float)]
    a = np.radians(pitch0)
    for L in lens:
        d = np.array([np.sin(np.radians(yaw)) * np.cos(a), -np.sin(a), -np.cos(np.radians(yaw)) * np.cos(a)])
        J.append(J[-1] + d * L)
        a += np.radians(curl)
    return J


FINGERS = {
    "i": dict(J=chain((-30.5, 2, -97), -4, (44, 26, 22)), R=(10.6, 9.8, 9.0, 7.8), yaw=-4),
    "m": dict(J=chain((-10, 4, -102), 0, (48, 30, 23)), R=(10.9, 10.1, 9.3, 8.1), yaw=0),
    "r": dict(J=chain((11, 3, -98), 4, (44, 28, 22)), R=(10.4, 9.6, 8.8, 7.6), yaw=4),
    "p": dict(J=chain((31, 0, -88), 9, (34, 20, 19)), R=(9.2, 8.5, 7.9, 6.9), yaw=9),
}


def thumb_chain():
    J = [np.array((-22.0, -7.0, -28.0))]
    d = np.array([-0.60, -0.26, -0.76])
    d /= np.linalg.norm(d)
    fwd = np.array([-0.18, -0.20, -0.96])
    fwd /= np.linalg.norm(fwd)
    for i, L in enumerate((42, 31, 25)):
        J.append(J[-1] + d * L)
        d = d * 0.72 + fwd * 0.28
        d /= np.linalg.norm(d)
    return J


THUMB = dict(J=thumb_chain(), R=(13.6, 12.3, 11.3, 9.9))
BONES = ["forearm", "hand"] + [k + str(i) for k in "imrp" for i in (1, 2, 3)] + ["t1", "t2", "t3"]


def bone_table():
    """[name, parent, x, y, z, ax, ay, az]: where each bone's joint is at rest, and the axis it flexes about."""
    T = [["forearm", 1, 0, 0, 0, 1, 0, 0], ["hand", -1, 0, 0, 0, 1, 0, 0]]          # the hand is the root; the forearm hangs off the wrist
    for k in "imrp":
        G = FINGERS[k]
        ax = np.array([np.cos(np.radians(G["yaw"])), 0, np.sin(np.radians(G["yaw"]))])
        for i in range(3):
            T.append([k + str(i + 1), 1 if i == 0 else len(T) - 1] + [round(float(v), 2) for v in G["J"][i]] + [round(float(v), 4) for v in ax])
    J = THUMB["J"]
    for i in range(3):
        d = J[i + 1] - J[i]
        d /= np.linalg.norm(d)
        ax = np.cross(np.array([0.55, -0.80, 0.25]), d)          # the thumb closes across the palm
        ax /= np.linalg.norm(ax)
        T.append(["t" + str(i + 1), 1 if i == 0 else len(T) - 1] + [round(float(v), 2) for v in J[i]] + [round(float(v), 4) for v in ax])
    return T


def seg_dist(P, a, b):
    """Distance from points to a segment, and how far along it (0..1, unclamped) the nearest point lies."""
    ab = b - a
    t = ((P - a) @ ab) / (ab @ ab)
    q = a + np.clip(t, 0, 1)[:, None] * ab
    return np.linalg.norm(P - q, axis=1), t


def skin(P, part=None):
    """Two bones and a weight (0..255 for the first) for each point."""
    n = len(P)
    b0 = np.full(n, 1, np.uint8)
    b1 = np.full(n, 1, np.uint8)
    w = np.full(n, 255.0)
    # wrist: the hand hands over to the forearm across the cuff
    f = -P[:, 2]
    k = np.clip((f + 26) / 40, 0, 1)
    k = k * k * (3 - 2 * k)
    b0[:] = 1; b1[:] = 0; w[:] = 255 * k
    best = np.full(n, 9e9)
    chains = [(key, FINGERS[key]["J"], FINGERS[key]["R"], 2 + 3 * i) for i, key in enumerate("imrp")] + [("t", THUMB["J"], THUMB["R"], 14)]
    for key, J, R, first in chains:
        # how near, in radii, to this finger's bones; and which bone
        rho = np.full(n, 9e9); seg = np.zeros(n, int); tt = np.zeros(n)
        for s in range(3):
            d, t = seg_dist(P, J[s], J[s + 1])
            r = R[s] + (R[s + 1] - R[s]) * np.clip(t, 0, 1)
            q = d / r
            better = q < rho
            rho[better] = q[better]; seg[better] = s; tt[better] = t[better]
        lim = 1.55 if key != "t" else 1.75
        mine = (rho < lim) & (rho < best)
        # along the finger: blend across each joint over about a radius
        for s in range(3):
            m = mine & (seg == s)
            if not m.any():
                continue
            L = np.linalg.norm(J[s + 1] - J[s])
            u = tt[m] * L                                # mm from this bone's joint
            bw = R[s] * (1.05 if s == 0 else 0.8)
            a = np.clip(0.5 + u / (2 * bw), 0, 1)        # 0 = wholly the bone before, 1 = wholly this one
            a = a * a * (3 - 2 * a)
            prev = 1 if s == 0 else first + s - 1
            nxt = first + s
            # near the far joint the next bone takes over (handled when that bone is the nearest); here: prev <-> this
            b0[m] = nxt; b1[m] = prev; w[m] = 255 * a
            if s == 0:                                    # the root also fades into the palm sideways
                fade = np.clip((lim - rho[m]) / 0.35, 0, 1)
                w[m] = w[m] * fade
        best = np.where(mine, rho, best)
    return np.stack([b0, b1, np.round(np.clip(w, 0, 255)).astype(np.uint8), np.zeros(n, np.uint8)], 1).astype(np.uint8)


def finger(J, R, thumb=False):
    """One finger of the glove: three tapering bones, a swelling over each joint, and the crease the leather
    takes round it."""
    f = U(*[rcone(J[s], J[s + 1], R[s], R[s + 1]) for s in range(3)], k=2.5)
    up = np.array([0.0, 1.0, 0.0])
    for s in ((2,) if thumb else (1, 2)):
        f = U(f, sphere(J[s] + up * 0.9, R[s] + 0.5), k=2.0)
        f = D(f, D(ellipsoid(J[s], (R[s] + 4, R[s] + 4, 1.1)), sphere(J[s], R[s] - 0.45)), k=0.7)
    return f


def model():
    M = Model()
    up = np.array([0.0, 1.0, 0.0])
    # fingers: each its own shape, so that there is a crease between one and the next
    fingers = U(*[finger(FINGERS[k]["J"], FINGERS[k]["R"]) for k in "imrp"], finger(THUMB["J"], THUMB["R"], True), k=1.0)
    # palm: the four long bones of the hand side by side, the knuckles standing up at their ends, the two pads, the heel
    meta = U(*[rcone((x * 0.62, -2, -8), FINGERS[key]["J"][0] + np.array([0, -1.5, 4.0]), 14.6, 12.6) for key, x in zip("imrp", (-30.5, -10, 11, 31))], k=9)
    knuck = U(*[sphere(FINGERS[k]["J"][0] + np.array([0, 2.6, 3.0]), FINGERS[k]["R"][0] + 1.3) for k in "imrp"], k=1.5)
    thenar = ellipsoid((-23, -11, -44), (16, 13, 30))
    hypo = ellipsoid((25, -10.5, -44), (13.5, 13, 32))
    heel = ellipsoid((0, -7, -14), (26, 12.5, 16))
    palm = U(U(meta, thenar, hypo, heel, k=11), knuck, k=4)
    wrist = rcone((0, -1, 4), (0, -1, 30), 25.0, 26.5).stretch(1.0, 0.74, 1.0)
    hand = U(U(palm, fingers, k=5), wrist, k=9)
    # The glove. A moulded guard runs over the knuckles in one piece, with a pad on the back of each finger; the back
    # of the hand is a panel of woven stuff let into the leather, with a welt round it; and a long cuff goes over the
    # sleeve, cinched by a strap with a keeper.
    ktop = [FINGERS[k]["J"][0] + np.array([0, FINGERS[k]["R"][0] + 3.4, 4.0]) for k in "imrp"]
    # (one bar across the four knuckles, scalloped over each and scored between them)
    bar = U(*[capsule(ktop[q] + np.array([0, -2.6, dz]), ktop[q + 1] + np.array([0, -2.6, dz]), 6.2) for q in range(3) for dz in (-4.5, 4.5)], k=3.0)
    guard = U(bar, *[ellipsoid(c + np.array([0, -0.6, 0]), (8.0 if k != "p" else 7.0, 4.4, 10.5)) for c, k in zip(ktop, "imrp")], k=2.0)
    guard = D(guard, *[box(((ktop[q][0] + ktop[q + 1][0]) / 2 - 0.7, 0, -130), ((ktop[q][0] + ktop[q + 1][0]) / 2 + 0.7, 40, -60)).at(0, ((ktop[q][1] + ktop[q + 1][1]) / 2) + 2.2 - 0, 0) for q in range(3)], k=0.5)
    guard = I(guard, halfspace("y", 7.0, keep="above"))
    pads = []
    for k in "imrp":
        J, R = FINGERS[k]["J"], FINGERS[k]["R"]
        for s, (t0, t1, r) in enumerate(((0.3, 0.84, 3.7), (0.22, 0.8, 3.3))):
            d = J[s + 1] - J[s]
            n = np.cross(d, np.array([1.0, 0, 0])); n /= np.linalg.norm(n)          # the finger's own back
            if n[1] < 0: n = -n
            pads.append(capsule(J[s] + d * t0 + n * (R[s] - 1.9), J[s] + d * t1 + n * (R[s + 1] - 1.9), r))
    pads = U(*pads)
    panel = fbox(24, 78, 6.5, 40, -29, 31, r=8)
    welt = I(panel.shell(1.5), hand.grow(0.9))
    cuff = rcone((0, -1, 18), (0, -1, 64), 28.4, 32.0).stretch(1.0, 0.8, 1.0)
    roll = torus("z", (0, -1.25, 63), 31.6, 1.9).stretch(1.0, 0.8, 1.0)
    strap = I(rcone((0, -1, 30), (0, -1, 44), 30.4, 31.6).stretch(1.0, 0.8, 1.0), fbox(-45, -29, -40, 40, -40, 40))
    keeper = box((-7, 22.4, 31), (13, 26.6, 43), r=1.4)
    tab = I(rcone((0, -1, 32), (0, -1, 42), 31.6, 32.6).stretch(1.0, 0.8, 1.0), fbox(-42, -32, 4, 40, 14, 40))          # the strap's end, lying over itself
    glove = U(U(hand, cuff, k=3.0), roll, strap, welt, pads, k=0.8)
    M.part("glove", U(glove, keeper, tab), LEATHER, 7000, group="hand", h=0.45, err=0.3, smooth=True,
           rules=[(SUEDE, U(halfspace("y", -4.0)), 0.0), (LEATHER, cuff.grow(1.0), 0.3), (WEB, I(panel, halfspace("y", 6.0, keep="above")), 0.2), (LEATHER, welt, 0.5),
                  (RUBBER, U(guard.grow(0.4), pads.grow(0.2)), 0.25), (WEB, U(strap.grow(0.5), tab), 0.3), (POLY, keeper, 0.3)])
    M.part("guard", guard, RUBBER, 340, group="hand", h=0.4, err=0.4, smooth=True)
    # sleeve: the forearm of a jacket, going into the cuff of the glove. It narrows to the wrist; the cloth is pushed
    # into rings of folds where the cuff gathers it, and hangs in a few long folds that wind round the arm further up.
    folds = noise3(9.0, 3)
    lumps = noise3(55.0, 5)
    arm = rcone((0, -1, 40), (0, -1, 250), 25.0, 36.5).stretch(1.0, 0.86, 1.0)
    ang = lambda X, Y: np.arctan2(Y + F(1), X)
    drape = lambda X, Y, Z: (F(1.7) * np.sin(Z * F(0.34) + F(1.6) * np.sin(F(2.0) * ang(X, Y)) + F(2.6) * lumps(X, Y, Z)) * np.clip((F(118) - Z) / F(50), 0, 1)
                             + F(2.0) * np.sin(F(2.0) * ang(X, Y) + Z * F(0.05) + F(2.4) * lumps(X, Y, Z)) * np.clip((Z - 80) / F(70), 0, 1)
                             + F(1.3) * np.sin(F(3.0) * ang(X, Y) - Z * F(0.085) + F(1.0) + F(1.7) * lumps(Y, Z, X)) * np.clip((Z - 100) / F(90), 0, 1)
                             + F(0.8) * folds(X, Y, Z)) * np.clip((Z - 56) / F(26), 0, 1)          # (it goes smooth into the cuff)
    sleeve = I(arm.warp(drape, 5.0), fbox(-242, -44, -70, 70, -70, 70))
    # (the sleeve is a group of its own: other people's hands, seen from outside, are worn on their own sleeves)
    M.part("sleeve", sleeve, CLOTH, 900, group="sleeve", h=0.7, err=0.6, smooth=True, lod=False)
    return M.done(bones=bone_table(), crease=60, aoRadius=30, lod=0.36)

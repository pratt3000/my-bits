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
    "i": dict(J=chain((-29, 2, -97), -4, (45, 26, 23)), R=(12.0, 11.0, 10.2, 8.9), yaw=-4),
    "m": dict(J=chain((-9, 4, -102), 0, (49, 30, 24)), R=(12.4, 11.4, 10.6, 9.3), yaw=0),
    "r": dict(J=chain((11, 3, -98), 4, (45, 28, 23)), R=(11.8, 10.8, 10.0, 8.7), yaw=4),
    "p": dict(J=chain((30, 0, -88), 9, (35, 20, 20)), R=(10.6, 9.8, 9.1, 8.0), yaw=9),
}


def thumb_chain():
    J = [np.array((-24.0, -6.0, -30.0))]
    d = np.array([-0.60, -0.26, -0.76])
    d /= np.linalg.norm(d)
    fwd = np.array([-0.18, -0.20, -0.96])
    fwd /= np.linalg.norm(fwd)
    for i, L in enumerate((46, 34, 29)):
        J.append(J[-1] + d * L)
        d = d * 0.72 + fwd * 0.28
        d /= np.linalg.norm(d)
    return J


THUMB = dict(J=thumb_chain(), R=(15.6, 13.6, 12.4, 10.8))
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


def model():
    M = Model()
    parts = []
    # fingers: a bone is a round cone; a slight swelling at each joint
    for key in "imrp":
        J, R = FINGERS[key]["J"], FINGERS[key]["R"]
        for s in range(3):
            parts.append(rcone(J[s], J[s + 1], R[s], R[s + 1]))
        parts.append(sphere(J[1], R[1] + 0.7)); parts.append(sphere(J[2], R[2] + 0.5))
    J, R = THUMB["J"], THUMB["R"]
    for s in range(3):
        parts.append(rcone(J[s], J[s + 1], R[s], R[s + 1]))
    parts.append(sphere(J[2], R[2] + 0.6))
    fingers = U(*parts, k=4.0)
    # palm: the four long bones of the hand side by side, the two pads, the heel
    meta = U(*[rcone((x * 0.62, -2, -8), FINGERS[key]["J"][0] + np.array([0, -1.5, 4.0]), 15.5, 13.8) for key, x in zip("imrp", (-29, -9, 11, 30))], k=9)
    thenar = ellipsoid((-23, -12, -44), (17, 14, 30))
    hypo = ellipsoid((25, -11, -44), (14, 13.5, 32))
    heel = ellipsoid((0, -7, -14), (27, 13, 16))
    palm = U(meta, thenar, hypo, heel, k=11)
    wrist = rcone((0, -1, 6), (0, -1, 60), 26.5, 29).stretch(1.0, 0.76, 1.0)
    hand = U(U(palm, fingers, k=7), wrist, k=10)
    # the glove: a guard over the knuckles, a strap round the wrist with its tab
    guard = U(*[ellipsoid(FINGERS[k]["J"][0] + np.array([0, 11.5 if k != "p" else 10.0, 6.0]), (10.2 if k != "p" else 9.0, 4.4, 15.0)) for k in "imrp"])
    guard = I(guard, halfspace("y", 6.0, keep="above"))
    strap = I(rcone((0, -1, 7), (0, -1, 24), 28.8, 29.6).stretch(1.0, 0.78, 1.0), fbox(-22, -9, -40, 40, -40, 40))
    tab = box((-6, 19.5, 9), (14, 24.2, 21), r=1.6)
    glove = U(hand, strap, k=1.2)
    M.part("glove", U(glove, tab), LEATHER, 3000, group="hand", h=0.5, err=0.5, smooth=True,
           rules=[(SUEDE, U(halfspace("y", -4.0)), 0.0), (POLY, U(guard.grow(0.4), tab), 0.3), (WEB, I(strap.grow(0.5), halfspace("y", -4.0, keep="above")), 0.3)])
    M.part("guard", guard, POLY, 260, group="hand", h=0.4, err=0.4, smooth=True)
    # sleeve: a jacket sleeve with a plain cuff. The cloth hangs in a few long folds that wind round the arm, deeper
    # towards the elbow, over a finer crumple; nothing repeats along it.
    folds = noise3(9.0, 3)
    lumps = noise3(55.0, 5)
    arm = rcone((0, -1, 14), (0, -1, 240), 30.5, 38.5).stretch(1.0, 0.88, 1.0)
    ang = lambda X, Y: np.arctan2(Y + F(1), X)
    drape = lambda X, Y, Z: (F(1.9) * np.sin(F(2.0) * ang(X, Y) + Z * F(0.05) + F(2.4) * lumps(X, Y, Z)) * np.clip((Z - 34) / F(70), 0, 1)
                             + F(1.2) * np.sin(F(3.0) * ang(X, Y) - Z * F(0.085) + F(1.0) + F(1.7) * lumps(Y, Z, X)) * np.clip((Z - 70) / F(90), 0, 1)
                             + F(0.8) * folds(X, Y, Z))
    sleeve = I(arm.warp(drape, 4.2), fbox(-232, -15, -70, 70, -70, 70))
    hem = I(rcone((0, -1, 14), (0, -1, 36), 32.2, 33.0).stretch(1.0, 0.88, 1.0), fbox(-35, -15, -70, 70, -70, 70))
    button = cyl("y", (26, 12), 4.2, 24, 30.5, ch=0.8, n=10)
    # (the sleeve is a group of its own: other people's hands, seen from outside, are worn on their own sleeves)
    M.part("sleeve", U(U(sleeve, hem, k=1.2), button), CLOTH, 900, group="sleeve", h=0.7, err=0.6, smooth=True, rules=[(POLY, button.grow(0.3), 0.4)], lod=False)
    return M.done(bones=bone_table(), crease=60, aoRadius=30, lod=0.36)

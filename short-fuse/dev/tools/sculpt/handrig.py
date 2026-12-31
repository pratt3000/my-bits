"""The hand's bones, worked the same way the game works them (src/51-viewmodel.js): forward kinematics for a pose,
and a solver that closes a hand onto a sculpted shape until every finger lies on it.

A pose is 20 angles in radians: 15 flexes (index, middle, ring, little, thumb; knuckle outwards), 4 spreads at the
knuckles (index, middle, ring, little; positive turns the finger towards the thumb side) and the thumb's swing away
from the palm."""
import sys, os
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "models"))
import hand as H

BT = H.bone_table()
NAMES = [b[0] for b in BT]
PARENT = [b[1] for b in BT]
JOINT = np.array([b[2:5] for b in BT], float)
AXIS = np.array([b[5:8] for b in BT], float)
ORDER = [1, 0] + list(range(2, 17))                      # parents before children
OPEN = np.zeros(20)
LIMIT = np.radians([82, 100, 68] * 4 + [48, 52, 70])
PALM = np.array([0.0, -15.5, -58.0])                     # the middle of the palm's surface, in the hand's own space


def rot(axis, ang):
    a = np.asarray(axis, float)
    a = a / np.linalg.norm(a)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(ang) * K + (1 - np.cos(ang)) * (K @ K)


def local_rot(i, pose, fore=None):
    """The turn of bone i about its own joint."""
    if i == 0:
        return np.eye(3) if fore is None else fore
    if i == 1:
        return np.eye(3)
    k = i - 2
    R = rot(AXIS[i], -pose[k])
    if k < 12 and k % 3 == 0:
        R = rot((0, 1, 0), pose[15 + k // 3]) @ R
    if k == 12:
        d = JOINT[15] - JOINT[14]
        R = rot(np.cross(d, AXIS[14]), pose[19]) @ R
    return R


def fk(pose, fore=None):
    """4x4 matrices taking rest positions to posed positions, one a bone, in the hand's own space."""
    M = [None] * 17
    for i in ORDER:
        T = np.eye(4)
        R = local_rot(i, pose, fore)
        T[:3, :3] = R
        T[:3, 3] = JOINT[i] - R @ JOINT[i]
        M[i] = T if PARENT[i] < 0 else M[PARENT[i]] @ T
    return M


def frame(palm_at, fingers, palm_faces):
    """A hand placed so the middle of its palm is at a point, its fingers lead one way and its palm faces another.
    Returns a 4x4 from the hand's space to the model's."""
    f = np.asarray(fingers, float); f /= np.linalg.norm(f)
    n = np.asarray(palm_faces, float); n = n - f * (n @ f); n /= np.linalg.norm(n)
    z = -f; y = -n; x = np.cross(y, z)
    T = np.eye(4); T[:3, 0] = x; T[:3, 1] = y; T[:3, 2] = z
    T[:3, 3] = np.asarray(palm_at, float) - T[:3, :3] @ PALM
    return T


def quat(R):
    """Rotation matrix to (x, y, z, w)."""
    t = np.trace(R)
    if t > 0:
        s = np.sqrt(t + 1) * 2; q = [(R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s, 0.25 * s]
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = np.sqrt(1 + R[0, 0] - R[1, 1] - R[2, 2]) * 2; q = [0.25 * s, (R[0, 1] + R[1, 0]) / s, (R[0, 2] + R[2, 0]) / s, (R[2, 1] - R[1, 2]) / s]
    elif R[1, 1] > R[2, 2]:
        s = np.sqrt(1 + R[1, 1] - R[0, 0] - R[2, 2]) * 2; q = [(R[0, 1] + R[1, 0]) / s, 0.25 * s, (R[1, 2] + R[2, 1]) / s, (R[0, 2] - R[2, 0]) / s]
    else:
        s = np.sqrt(1 + R[2, 2] - R[0, 0] - R[1, 1]) * 2; q = [(R[0, 2] + R[2, 0]) / s, (R[1, 2] + R[2, 1]) / s, 0.25 * s, (R[1, 0] - R[0, 1]) / s]
    return [float(v) for v in q]


# sample points along every finger bone: (bone, rest position, radius)
def _samples():
    S = []
    chains = [(k, H.FINGERS[k]["J"], H.FINGERS[k]["R"], 2 + 3 * i) for i, k in enumerate("imrp")] + [("t", H.THUMB["J"], H.THUMB["R"], 14)]
    for key, J, R, first in chains:
        for s in range(3):
            for t in (0.3, 0.55, 0.8, 1.0):
                S.append((first + s, J[s] + (J[s + 1] - J[s]) * t, R[s] + (R[s + 1] - R[s]) * t))
    return S


SAMPLES = _samples()
PALM_PTS = [np.array([x, -14.0, -f]) for x in (-22, 0, 22) for f in (30, 55, 80)]


def solve(sdf, T, hand="r", pose=None, fixed=(), press=1.0, relax=0.45, squeeze=0.0, seat=True, reach=None, wrap=False):
    """Close a hand onto a shape. sdf: the shape (an S); T: where the hand is (from frame()); hand 'l' solves a
    left hand as a right hand on the mirrored shape. wrap: the thumb goes round what is held from the other side to
    the fingers (opened as it lies it would pass through the thing; it is brought back from fully across until it
    just clears). pose: a starting pose (spreads, and any flex to keep);
    fixed: flex indices left alone. A finger that meets nothing takes `relax` of the curl of the finger beside it.
    press: how far (mm) the glove sinks into what it holds. Returns (T, pose)."""
    F32 = np.float32
    mir = -1.0 if hand == "l" else 1.0
    T = T.copy()

    def dist(P):                                 # distance of model-space points from the shape
        P = np.atleast_2d(P)
        return sdf.f((P[:, 0] * mir).astype(F32), P[:, 1].astype(F32), P[:, 2].astype(F32)).astype(float)

    if seat:                                     # press the palm onto the shape along the way it faces
        n = -T[:3, 1]
        for _ in range(4):
            P = np.array([T[:3, :3] @ p + T[:3, 3] for p in PALM_PTS])
            d = dist(P).min()
            T[:3, 3] += n * (d - 1.5 + press)
    pose = np.array(OPEN if pose is None else pose, float)
    touched = np.zeros(15, bool)
    free = np.zeros(15, bool)                    # joints that met nothing
    for finger in range(5):
        for j in range(3):
            k = finger * 3 + j
            if k in fixed:
                touched[k] = True
                continue
            mine = [s for s in SAMPLES if s[0] == 2 + k]

            def clear(a):
                p = pose.copy(); p[k] = a
                M = fk(p)
                P = np.array([T[:3, :3] @ (M[b][:3, :3] @ r + M[b][:3, 3]) + T[:3, 3] for b, r, _ in mine])
                return (dist(P) - np.array([rad for _, _, rad in mine]) + press).min()
            lo, hi = 0.0, LIMIT[k]
            if wrap and k == 12 and clear(lo) <= 0 and clear(hi) > 0:
                for _ in range(14):
                    mid = (lo + hi) / 2
                    if clear(mid) > 0: hi = mid
                    else: lo = mid
                pose[k] = hi; touched[k] = True; continue
            if reach is not None and clear(0.0) > reach:
                free[k] = True; continue             # nothing within reach: decide below
            if clear(hi) > 0:
                free[k] = True; continue
            if clear(lo) <= 0:
                pose[k] = 0.0; touched[k] = True; continue
            for _ in range(14):
                mid = (lo + hi) / 2
                if clear(mid) > 0: lo = mid
                else: hi = mid
            pose[k] = lo + squeeze; touched[k] = True
    # fingers that met nothing follow their neighbours, more loosely
    for finger in range(5):
        for j in range(3):
            k = finger * 3 + j
            if not free[k]:
                continue
            near = [pose[f * 3 + j] for f in (finger - 1, finger + 1) if 0 <= f < 4 and finger < 4 and not free[f * 3 + j]]
            pose[k] = np.mean(near) if near else LIMIT[k] * 0.35 * relax / 0.45 * 0.6
            free[k] = False
    return T, pose


def export(T, pose):
    return dict(p=[round(float(v), 2) for v in T[:3, 3]], q=[round(v, 5) for v in quat(T[:3, :3])], pose=[round(float(v), 3) for v in pose])

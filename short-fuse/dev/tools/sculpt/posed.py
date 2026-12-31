#!/usr/bin/env python3
"""Put posed hands on a baked model for a look: python3 posed.py <model> [grip ...]   (default: rh lh)
   -> shots/sculpt/baked/<model>+h.json, to open with view.mjs. The hands are skinned here exactly as the game skins them."""
import sys, os, json, base64
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import handrig as R
BAKED = os.path.join(HERE, "..", "..", "shots", "sculpt", "baked")
model = sys.argv[1]
want = sys.argv[2:] or ["rh", "lh"]
d = json.load(open(os.path.join(BAKED, model + ".json")))
h = json.load(open(os.path.join(BAKED, "hand.json")))["groups"]["hand"]["full"]
dec = lambda s, t: np.frombuffer(base64.b64decode(s), t)
P = dec(h["pos"], np.float32).reshape(-1, 3).astype(float)
N = dec(h["nrm"], np.float32).reshape(-1, 3).astype(float)
S = dec(h["skin"], np.uint8).reshape(-1, 4)
I = dec(h["idx"], np.uint32).reshape(-1, 3)
ELBOW = {"r": [190, -210, 330], "l": [-250, -230, 120]}


def quat_to_R(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


for name in want:
    g = d["info"]["grips"][name]
    T = np.eye(4); T[:3, :3] = quat_to_R(g["q"]); T[:3, 3] = g["p"]
    mir = -1.0 if g["hand"] == "l" else 1.0
    # the forearm leaves the wrist towards the elbow (given in real coordinates; the hand lives in mirrored ones if left)
    el = np.array(g.get("elbow", ELBOW[g["hand"]]), float) * [mir, 1, 1]
    dl = T[:3, :3].T @ (el - T[:3, 3]); dl /= np.linalg.norm(dl)
    ax = np.cross([0, 0, 1], dl); sn = np.linalg.norm(ax); ang = min(np.arctan2(sn, dl[2]), np.radians(68))
    fore = R.rot(ax / sn, ang) if sn > 1e-6 else np.eye(3)
    M = R.fk(np.array(g["pose"]), fore)
    w = S[:, 2:3] / 255.0
    A = np.stack([m[:3, :3] for m in M]); B = np.stack([m[:3, 3] for m in M])
    p0 = np.einsum("nij,nj->ni", A[S[:, 0]], P) + B[S[:, 0]]; p1 = np.einsum("nij,nj->ni", A[S[:, 1]], P) + B[S[:, 1]]
    n0 = np.einsum("nij,nj->ni", A[S[:, 0]], N); n1 = np.einsum("nij,nj->ni", A[S[:, 1]], N)
    Q = (p0 * w + p1 * (1 - w)) @ T[:3, :3].T + T[:3, 3]
    Nn = (n0 * w + n1 * (1 - w)) @ T[:3, :3].T
    Nn /= np.linalg.norm(Nn, axis=1)[:, None] + 1e-9
    idx = I.copy()
    if mir < 0:
        Q[:, 0] *= -1; Nn[:, 0] *= -1; idx = idx[:, ::-1]
    b64 = lambda a: base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()
    d["groups"]["hand_" + name] = {"full": dict(n=len(Q), nt=len(idx), runs=h["runs"], pos=b64(Q.astype(np.float32)), idx=b64(idx.astype(np.uint32)), ao=h["ao"], nrm=b64(Nn.astype(np.float32)))}
d["model"] = model + "+h"
json.dump(d, open(os.path.join(BAKED, model + "+h.json"), "w"))
print("wrote", model + "+h", "with", ", ".join(want))

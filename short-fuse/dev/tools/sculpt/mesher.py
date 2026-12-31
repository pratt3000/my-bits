"""Turn a sculpted shape into triangles.

The shape is sampled on a grid of spacing h. Only the blocks of the grid that the surface could
pass through are worked out exactly (a coarse pass finds them); marching cubes then walks the grid.
A `half` mesh is cut by the x = 0 plane, with its open rim lying exactly on that plane, so the
game can mirror it and weld the two sides.
"""
import numpy as np
from skimage.measure import marching_cubes
from sdf import F

B = 8                     # fine cells per coarse cell
CHUNK = 220_000           # points per evaluation batch (keeps the temporaries in cache)


def _eval(sdf, lo, h, idx):
    out = np.empty(len(idx[0]), F)
    for a in range(0, len(out), CHUNK):
        b = min(len(out), a + CHUNK)
        X = (lo[0] + idx[0][a:b] * h).astype(F)
        Y = (lo[1] + idx[1][a:b] * h).astype(F)
        Z = (lo[2] + idx[2][a:b] * h).astype(F)
        out[a:b] = sdf.f(X, Y, Z)
    return out


def mesh(sdf, h, half=False, lo=None, hi=None, pad=3, slack=1.6):
    """-> (V float32 (n,3) mm, T int32 (m,3), N float32 (n,3)). Triangles wind counter-clockwise seen from outside."""
    # The grid must not line up with the model: a surface that passes exactly through grid nodes (flat faces at
    # round numbers on a round-numbered grid do, all the time) meshes into pinched points that cannot be simplified.
    h = h * 1.00371
    lo = np.array(sdf.lo if lo is None else lo, np.float64) - pad * h
    hi = np.array(sdf.hi if hi is None else hi, np.float64) + pad * h
    lo = np.floor(lo / h) * h - h * np.array([0.2931, 0.3713, 0.6181])
    if half:
        lo[0] = 0.0
    nc = np.maximum(1, np.ceil((hi - lo) / (h * B)).astype(int))        # coarse cells
    n = nc * B + 1                                                        # fine nodes
    # coarse pass: the distance at each coarse cell's centre says whether the surface can reach the cell
    ci = np.meshgrid(*[np.arange(k) for k in nc], indexing="ij")
    cidx = [(c.ravel() * B + B / 2) for c in ci]
    dc = _eval(sdf, lo, h, cidx).reshape(nc)
    active = np.abs(dc) < (B * h * 0.8661 * slack)
    # fine nodes of active cells
    up = active.repeat(B, 0).repeat(B, 1).repeat(B, 2)
    mask = np.zeros(n, bool)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                mask[dx:dx + up.shape[0], dy:dy + up.shape[1], dz:dz + up.shape[2]] |= up
    del up
    vol = np.empty(n, F)
    fill = dc.repeat(B, 0).repeat(B, 1).repeat(B, 2)
    vol[:-1, :-1, :-1] = fill
    vol[-1, :-1, :-1] = fill[-1]; vol[:-1, -1, :-1] = fill[:, -1]; vol[:-1, :-1, -1] = fill[:, :, -1]
    vol[-1, -1, :-1] = fill[-1, -1]; vol[-1, :-1, -1] = fill[-1, :, -1]; vol[:-1, -1, -1] = fill[:, -1, -1]; vol[-1, -1, -1] = fill[-1, -1, -1]
    del fill
    idx = np.nonzero(mask)
    vol[idx] = _eval(sdf, lo, h, idx)
    npts = len(idx[0])
    del mask, idx
    if not ((vol < 0).any() and (vol > 0).any()):
        raise ValueError("nothing to mesh: the shape is empty or fills its box")
    V, T, N, _ = marching_cubes(vol, 0.0, spacing=(h, h, h), allow_degenerate=False, gradient_direction="ascent")
    del vol
    V = (V + lo).astype(F)
    N = N.astype(F)
    # Triangles must wind counter-clockwise seen from outside. Ask the shape itself: step off a few faces along
    # their normals and see which way the distance grows.
    pick = np.linspace(0, len(T) - 1, min(len(T), 400)).astype(int)
    a0, a1, a2 = V[T[pick, 0]], V[T[pick, 1]], V[T[pick, 2]]
    fn = np.cross(a1 - a0, a2 - a0)
    fl = np.linalg.norm(fn, axis=1)
    ok = fl > 1e-9
    fn = fn[ok] / fl[ok][:, None]
    c = ((a0 + a1 + a2) / 3)[ok]
    e = h * 0.5
    out = sdf.f(*[(c[:, i] + fn[:, i] * e).astype(F) for i in range(3)]) - sdf.f(*[(c[:, i] - fn[:, i] * e).astype(F) for i in range(3)])
    if (out < 0).sum() > (out > 0).sum():
        T = T[:, ::-1].copy()
        N = -N
    if half:
        V[np.abs(V[:, 0]) < h * 1e-3, 0] = 0.0
    return V, T.astype(np.int32), N, dict(nodes=int(np.prod(n)), evaluated=int(npts))


def assign(V, T, base, rules, tol=0.25):
    """Material per triangle: `base`, then each (material, shape) rule in turn claims the triangles whose
    centre lies within tol of (or inside) the shape. A rule may carry its own tolerance as a third item."""
    M = np.full(len(T), base, np.uint8)
    if not rules:
        return M
    C = (V[T[:, 0]] + V[T[:, 1]] + V[T[:, 2]]) / 3
    X, Y, Z = C[:, 0].copy(), C[:, 1].copy(), C[:, 2].copy()
    for rule in rules:
        m, shape = rule[0], rule[1]
        t = rule[2] if len(rule) > 2 else tol
        k = shape.near(X, Y, Z, t + 0.01)
        if k.any():
            d = shape.f(X[k], Y[k], Z[k])
            sel = np.nonzero(k)[0][d < t]
            M[sel] = m
    return M

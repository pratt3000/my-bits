"""Signed distance shapes for sculpting the game's models offline.

Everything is in millimetres. x is to the shooter's right, y is up, and the muzzle points
down -z, so a side profile is drawn in (f, y) with f = -z ("forward"). A shape is an S: call
it with three equal-length float32 arrays and it returns the signed distance at each point,
negative inside. Shapes know a bounding box, so a union only works out a child where the
child could matter; far from it the answer is a constant "far enough" (FAR).
"""
import numpy as np

F = np.float32
FAR = 6.0          # mm: distance reported for points well outside a shape's box
SQ = F(np.sqrt(0.5))


def _box(lo, hi):
    return np.asarray(lo, np.float64), np.asarray(hi, np.float64)


def nflats(r):
    return 1 if r < 1.2 else 2 if r < 3 else 3 if r < 8 else 4


def edge(a, b, r, flats=None):
    """Where two faces meet in an outside edge (a, b: their distances, negative inside), take the edge off to
    radius r with a few flats instead of a true round. Flats survive simplifying exactly and shade round;
    a true round turns into ragged slivers. flats=1 is a plain chamfer."""
    d = np.maximum(a, b)
    if r <= 0:
        return d
    k = flats or nflats(r)
    for j in range(1, k + 1):
        t = j * (np.pi / 2) / (k + 1)
        c, sn = np.cos(t), np.sin(t)
        d = np.maximum(d, a * F(c) + b * F(sn) + F(r * (c + sn - 1)))
    return d


class S:
    def __init__(s, f, lo, hi):
        s.f = f
        s.lo, s.hi = _box(lo, hi)

    def __call__(s, X, Y, Z):
        return s.f(X, Y, Z)

    # ---- where it could matter ----
    def near(s, X, Y, Z, m):
        lo, hi = s.lo - m, s.hi + m
        return (X >= lo[0]) & (X <= hi[0]) & (Y >= lo[1]) & (Y <= hi[1]) & (Z >= lo[2]) & (Z <= hi[2])

    def sparse(s, X, Y, Z, m=FAR, far=None):
        """Distance where the point is within m of the box, `far` (default FAR) elsewhere."""
        out = np.full(X.shape, FAR if far is None else far, F)
        k = s.near(X, Y, Z, m)
        if k.any():
            out[k] = s.f(X[k], Y[k], Z[k])
        return out

    # ---- placing ----
    def at(s, dx=0.0, dy=0.0, dz=0.0):
        d = np.array([dx, dy, dz], np.float64)
        return S(lambda X, Y, Z: s.f(X - F(dx), Y - F(dy), Z - F(dz)), s.lo + d, s.hi + d)

    def fwd(s, df):
        """Move forward (towards the muzzle)."""
        return s.at(0, 0, -df)

    def rot(s, axis, deg, pivot=(0, 0, 0)):
        """Turn about an axis through pivot. Positive angles follow the right-hand rule."""
        a = np.radians(deg)
        c, sn = np.cos(a), np.sin(a)
        i, j = {"x": (1, 2), "y": (2, 0), "z": (0, 1)}[axis]
        pv = np.asarray(pivot, np.float64)

        def f(X, Y, Z):
            P = [X - F(pv[0]), Y - F(pv[1]), Z - F(pv[2])]
            u, v = P[i], P[j]
            P[i], P[j] = F(c) * u + F(sn) * v, F(-sn) * u + F(c) * v      # inverse turn of the point
            return s.f(P[0] + F(pv[0]), P[1] + F(pv[1]), P[2] + F(pv[2]))
        # box of the turned shape: turn the eight corners
        cs = np.array([[x, y, z] for x in (s.lo[0], s.hi[0]) for y in (s.lo[1], s.hi[1]) for z in (s.lo[2], s.hi[2])]) - pv
        u, v = cs[:, i].copy(), cs[:, j].copy()
        cs[:, i], cs[:, j] = c * u - sn * v, sn * u + c * v
        cs += pv
        return S(f, cs.min(0), cs.max(0))

    def scale(s, k):
        return S(lambda X, Y, Z: s.f(X / F(k), Y / F(k), Z / F(k)) * F(k), s.lo * k, s.hi * k)

    def stretch(s, kx=1.0, ky=1.0, kz=1.0):
        """Non-uniform scale about the origin. The distance is only a bound afterwards."""
        k = np.array([kx, ky, kz], np.float64)
        m = F(min(kx, ky, kz))
        return S(lambda X, Y, Z: s.f(X / F(kx), Y / F(ky), Z / F(kz)) * m, np.minimum(s.lo * k, s.hi * k), np.maximum(s.lo * k, s.hi * k))

    def sym(s):
        """Mirror in the x = 0 plane (the shape is given for x >= 0)."""
        lo, hi = s.lo.copy(), s.hi.copy()
        lo[0] = -max(abs(s.lo[0]), abs(s.hi[0]))
        hi[0] = -lo[0]
        return S(lambda X, Y, Z: s.f(np.abs(X), Y, Z), lo, hi)

    def flipx(s):
        lo, hi = s.lo.copy(), s.hi.copy()
        lo[0], hi[0] = -s.hi[0], -s.lo[0]
        return S(lambda X, Y, Z: s.f(-X, Y, Z), lo, hi)

    def rep(s, axis, pitch, n):
        """n copies along an axis, the first where the shape is, the rest every `pitch` further on."""
        i = "xyz".index(axis)
        lo, hi = s.lo.copy(), s.hi.copy()
        if pitch > 0:
            hi[i] += pitch * (n - 1)
        else:
            lo[i] += pitch * (n - 1)
        c = (s.lo[i] + s.hi[i]) / 2

        def f(X, Y, Z):
            P = [X, Y, Z]
            k = np.clip(np.round((P[i] - F(c)) / F(pitch)), 0, n - 1)
            P[i] = P[i] - k * F(pitch)
            return s.f(*P)
        return S(f, lo, hi)

    def rad(s, axis, n, centre=(0, 0)):
        """n copies around an axis through `centre` (given in the other two coordinates, in xyz order)."""
        i, j = {"x": (1, 2), "y": (2, 0), "z": (0, 1)}[axis]
        r = max(np.hypot(*(np.array([s.lo[i], s.lo[j]]) - centre)), np.hypot(*(np.array([s.hi[i], s.hi[j]]) - centre)),
                np.hypot(s.lo[i] - centre[0], s.hi[j] - centre[1]), np.hypot(s.hi[i] - centre[0], s.lo[j] - centre[1]))
        lo, hi = s.lo.copy(), s.hi.copy()
        lo[i], hi[i], lo[j], hi[j] = centre[0] - r, centre[0] + r, centre[1] - r, centre[1] + r
        step = 2 * np.pi / n

        def f(X, Y, Z):
            P = [X, Y, Z]
            u, v = P[i] - F(centre[0]), P[j] - F(centre[1])
            a0 = np.arctan2(v, u)
            # fold onto the sector the original sits in
            base = np.arctan2((s.lo[j] + s.hi[j]) / 2 - centre[1], (s.lo[i] + s.hi[i]) / 2 - centre[0])
            k = np.round((a0 - F(base)) / F(step))
            a = -k * F(step)
            c, sn = np.cos(a), np.sin(a)
            P[i], P[j] = c * u - sn * v + F(centre[0]), sn * u + c * v + F(centre[1])
            return s.f(*P)
        return S(f, lo, hi)

    # ---- changing ----
    def grow(s, r):
        return S(lambda X, Y, Z: s.f(X, Y, Z) - F(r), s.lo - r, s.hi + r)

    def shell(s, t):
        """A skin of thickness t on the inside of the surface."""
        return S(lambda X, Y, Z: np.abs(s.f(X, Y, Z) + F(t / 2)) - F(t / 2), s.lo, s.hi)

    def warp(s, g, amp):
        """Add g(X, Y, Z) (values within +-amp) to the distance: a displacement."""
        return S(lambda X, Y, Z: s.f(X, Y, Z) + g(X, Y, Z), s.lo - amp, s.hi + amp)

    def clip(s, lo=None, hi=None):
        """Same shape, smaller box (when you know it does not reach further)."""
        a, b = s.lo.copy(), s.hi.copy()
        if lo is not None:
            a = np.maximum(a, [(-1e9 if v is None else v) for v in lo])
        if hi is not None:
            b = np.minimum(b, [(1e9 if v is None else v) for v in hi])
        return S(s.f, a, b)

    # ---- combining ----
    def __or__(a, b):
        return U(a, b)

    def __sub__(a, b):
        return D(a, b)

    def __and__(a, b):
        return I(a, b)


def _un(lo_hi):
    los = np.array([s.lo for s in lo_hi])
    his = np.array([s.hi for s in lo_hi])
    return los.min(0), his.max(0)


def U(*cs, r=0.0, ch=0.0, k=0.0):
    """Union. r: a fillet where they meet (made of flats), ch: a one-flat fillet, k: soft blend (organic)."""
    cs = [c for c in cs if c is not None]
    if len(cs) == 1 and not (r or ch or k):
        return cs[0]
    lo, hi = _un(cs)
    m = FAR + max(r, ch, k) * 1.5
    far = F(m)

    def f(X, Y, Z):
        d = None
        for c in cs:
            v = c.sparse(X, Y, Z, m, far)
            if d is None:
                d = v
            elif r:
                d = -edge(-d, -v, r)
            elif ch:
                d = -edge(-d, -v, ch, 1)
            elif k:
                h = np.clip(F(0.5) + F(0.5) * (v - d) / F(k), 0, 1)
                d = v + (d - v) * h - F(k) * h * (1 - h)
            else:
                d = np.minimum(d, v)
        return d
    return S(f, lo - max(r, ch, k) * 0.3, hi + max(r, ch, k) * 0.3)


def D(a, *bs, r=0.0, ch=0.0, k=0.0):
    """a with every b cut out of it. r / ch take the rim of the cut off (flats / one flat), k softens it."""
    m = FAR + max(r, ch, k) * 1.5

    def f(X, Y, Z):
        d = a.f(X, Y, Z)
        for b in bs:
            kk = b.near(X, Y, Z, m)
            if not kk.any():
                continue
            v = -b.f(X[kk], Y[kk], Z[kk])
            e = d[kk]
            if r:
                e = edge(e, v, r)
            elif ch:
                e = edge(e, v, ch, 1)
            elif k:
                h = np.clip(F(0.5) - F(0.5) * (v - e) / F(k), 0, 1)
                e = v + (e - v) * h + F(k) * h * (1 - h)
            else:
                e = np.maximum(e, v)
            d[kk] = e
        return d
    return S(f, a.lo, a.hi)


def I(a, *bs, r=0.0, ch=0.0):
    """Intersection. r / ch take off the edge where the surfaces cross (flats / one flat)."""
    lo, hi = a.lo.copy(), a.hi.copy()
    for b in bs:
        lo, hi = np.maximum(lo, b.lo), np.minimum(hi, b.hi)

    def f(X, Y, Z):
        d = a.f(X, Y, Z)
        for b in bs:
            v = b.f(X, Y, Z)
            if r:
                d = edge(d, v, r)
            elif ch:
                d = edge(d, v, ch, 1)
            else:
                d = np.maximum(d, v)
        return d
    return S(f, lo, hi)


# ---------------------------------------------------------------- shapes
def box(lo, hi, r=0.0, ch=0.0, rnd=False):
    """Axis box from corner to corner. r takes every edge off to that radius with flats, ch with one flat;
    rnd=True makes r a true round (for soft things). The box keeps its size."""
    lo, hi = _box(lo, hi)
    c = (lo + hi) / 2
    h = (hi - lo) / 2 - (r if rnd else 0)

    def f(X, Y, Z):
        qx, qy, qz = np.abs(X - F(c[0])) - F(h[0]), np.abs(Y - F(c[1])) - F(h[1]), np.abs(Z - F(c[2])) - F(h[2])
        if rnd:
            out = np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2 + np.maximum(qz, 0) ** 2)
            return out + np.minimum(np.maximum(qx, np.maximum(qy, qz)), 0) - F(r)
        e, k = (r, None) if r else (ch, 1)
        return np.maximum(edge(qx, qy, e, k), np.maximum(edge(qy, qz, e, k), edge(qx, qz, e, k)))
    return S(f, lo, hi)


def fbox(f0, f1, y0, y1, x0, x1, r=0.0, ch=0.0):
    """Box given the way a gun is measured: forward range, height range, width range."""
    return box((x0, y0, -f1), (x1, y1, -f0), r, ch)


def sphere(c, r):
    c = np.asarray(c, np.float64)
    return S(lambda X, Y, Z: np.sqrt((X - F(c[0])) ** 2 + (Y - F(c[1])) ** 2 + (Z - F(c[2])) ** 2) - F(r), c - r, c + r)


def ellipsoid(c, r):
    c, r = np.asarray(c, np.float64), np.asarray(r, np.float64)
    m = F(r.min())

    def f(X, Y, Z):
        k0 = np.sqrt(((X - F(c[0])) / F(r[0])) ** 2 + ((Y - F(c[1])) / F(r[1])) ** 2 + ((Z - F(c[2])) / F(r[2])) ** 2)
        k1 = np.sqrt(((X - F(c[0])) / F(r[0] ** 2)) ** 2 + ((Y - F(c[1])) / F(r[1] ** 2)) ** 2 + ((Z - F(c[2])) / F(r[2] ** 2)) ** 2)
        return np.where(k1 > 1e-9, k0 * (k0 - 1) / np.maximum(k1, F(1e-9)), -m)
    return S(f, c - r, c + r)


def rcone(a, b, ra, rb):
    """Round cone: a ball of radius ra at a joined to a ball of radius rb at b (a capsule when equal)."""
    a, b = np.asarray(a, np.float64), np.asarray(b, np.float64)
    ba = b - a
    l2 = float(ba @ ba)
    rr = ra - rb
    a2 = l2 - rr * rr
    il2 = 1.0 / l2

    def f(X, Y, Z):
        px, py, pz = X - F(a[0]), Y - F(a[1]), Z - F(a[2])
        y = px * F(ba[0]) + py * F(ba[1]) + pz * F(ba[2])
        z = y - F(l2)
        # squared distance from the axis, times l2
        cx, cy, cz = px * F(l2) - F(ba[0]) * y, py * F(l2) - F(ba[1]) * y, pz * F(l2) - F(ba[2]) * y
        x2 = cx * cx + cy * cy + cz * cz
        y2 = y * y * F(l2)
        z2 = z * z * F(l2)
        k = np.sign(rr) * F(rr * rr) * x2
        d = (np.sqrt(np.maximum(x2 * F(a2 * il2), 0)) + y * F(rr)) * F(il2) - F(ra)
        d = np.where(np.sign(z) * F(a2) * z2 > k, np.sqrt(x2 + z2) * F(il2) - F(rb), d)
        d = np.where(np.sign(y) * F(a2) * y2 < k, np.sqrt(x2 + y2) * F(il2) - F(ra), d)
        return d
    R = max(ra, rb)
    return S(f, np.minimum(a - ra, b - rb), np.maximum(a + ra, b + rb))


def capsule(a, b, r):
    return rcone(a, b, r, r)


def polyrad(u, v, n):
    """Distance from an axis measured to the flats of a regular n-sided prism instead of to a circle: round
    things built with it come out as n flat strips, which simplify to exactly n strips and shade round."""
    if not n:
        return np.hypot(u, v)
    sec = F(2 * np.pi / n)
    a = np.arctan2(v, u)
    a = (a + sec / 2) % sec - sec / 2
    return np.hypot(u, v) * np.cos(a)


def cyl(axis, c, r, h0, h1, rd=0.0, ch=0.0, n=0):
    """Cylinder along an axis ('x', 'y' or 'f' for the bore direction). c = the other two coordinates of
    its centre line (xyz order, 'f' takes (x, y)); it runs from h0 to h1 along the axis. n: make it an
    n-sided prism (see polyrad)."""
    if axis == "f":
        i, j, k, sg = 0, 1, 2, -1.0
    else:
        i, j, k, sg = {"x": (1, 2, 0), "y": (2, 0, 1), "z": (0, 1, 2)}[axis] + (1.0,)
    a0, a1 = sorted((sg * h0, sg * h1))
    mid, half = (a0 + a1) / 2, (a1 - a0) / 2

    def f(X, Y, Z):
        P = (X, Y, Z)
        dr = polyrad(P[i] - F(c[0]), P[j] - F(c[1]), n) - F(r)
        da = np.abs(P[k] - F(mid)) - F(half)
        return edge(dr, da, rd, None) if rd else edge(dr, da, ch, 1)
    lo, hi = np.zeros(3), np.zeros(3)
    lo[i], hi[i], lo[j], hi[j], lo[k], hi[k] = c[0] - r, c[0] + r, c[1] - r, c[1] + r, a0, a1
    return S(f, lo, hi)


def tube(axis, c, r_out, r_in, h0, h1, rd=0.0, ch=0.0, n=0):
    return D(cyl(axis, c, r_out, h0, h1, rd, ch, n), cyl(axis, c, r_in, min(h0, h1) - 2, max(h0, h1) + 2, n=n), ch=ch * 0.5)


def torus(axis, c, R, r):
    """Ring about an axis ('x', 'y', 'z'); c is its centre."""
    i, j, k = {"x": (1, 2, 0), "y": (2, 0, 1), "z": (0, 1, 2)}[axis]
    c = np.asarray(c, np.float64)

    def f(X, Y, Z):
        P = (X, Y, Z)
        q = np.hypot(P[i] - F(c[i]), P[j] - F(c[j])) - F(R)
        return np.hypot(q, P[k] - F(c[k])) - F(r)
    lo, hi = c.copy(), c.copy()
    lo[i] -= R + r; hi[i] += R + r; lo[j] -= R + r; hi[j] += R + r; lo[k] -= r; hi[k] += r
    return S(f, lo, hi)


# ---- outlines ----
def path(pts, seg=22.5):
    """A closed outline from corner points. A third number on a point is the radius its corner is
    rounded to; a negative radius cuts the corner off flat (a chamfer of that size). Rounds are made of
    flats, one every `seg` degrees (small rounds get two flats): flats survive simplifying exactly."""
    P = [np.asarray(p[:2], np.float64) for p in pts]
    R = [(p[2] if len(p) > 2 else 0.0) for p in pts]
    n = len(P)
    out = []
    for i in range(n):
        p, r = P[i], R[i]
        if not r:
            out.append(p)
            continue
        a, b = P[i - 1], P[(i + 1) % n]
        u, v = a - p, b - p
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        u, v = u / lu, v / lv
        cosang = np.clip(u @ v, -1, 1)
        ang = np.arccos(cosang)                       # interior angle at the corner
        if ang < 1e-3 or abs(ang - np.pi) < 1e-3:
            out.append(p)
            continue
        if r < 0:                                     # chamfer
            t = min(-r, lu * 0.49, lv * 0.49)
            out.append(p + u * t)
            out.append(p + v * t)
            continue
        t = r / np.tan(ang / 2)                       # distance from the corner to the tangent points
        t2 = min(t, lu * 0.49, lv * 0.49)
        r2 = r * t2 / t
        bis = (u + v) / np.linalg.norm(u + v)
        c = p + bis * (r2 / np.sin(ang / 2))
        a0 = np.arctan2(*(p + u * t2 - c)[::-1])
        a1 = np.arctan2(*(p + v * t2 - c)[::-1])
        da = (a1 - a0 + np.pi) % (2 * np.pi) - np.pi
        k = max(2, int(np.ceil(abs(np.degrees(da)) / (seg if r2 >= 1.5 else 46.0))))
        for j in range(k + 1):
            aa = a0 + da * j / k
            out.append(c + r2 * np.array([np.cos(aa), np.sin(aa)]))
    return np.array(out)


def arc(c, r, a0, a1, seg=15.0):
    """Points along a circular arc (degrees), for building outlines."""
    k = max(2, int(np.ceil(abs(a1 - a0) / seg)))
    return [(c[0] + r * np.cos(np.radians(a0 + (a1 - a0) * j / k)), c[1] + r * np.sin(np.radians(a0 + (a1 - a0) * j / k))) for j in range(k + 1)]


def poly2(P):
    """Exact signed distance to a closed outline, as a function of two coordinate arrays."""
    P = np.asarray(P, np.float64)
    A = P.astype(F)
    B = np.roll(P, -1, 0).astype(F)
    E = B - A
    IL = (1.0 / np.maximum((E * E).sum(1), 1e-12)).astype(F)
    M = len(P)

    def f(Uu, Vv):
        d = np.full(Uu.shape, 1e18, F)
        inside = np.zeros(Uu.shape, bool)
        for i in range(M):
            ex, ey = E[i]
            wx, wy = Uu - A[i, 0], Vv - A[i, 1]
            t = np.clip((wx * ex + wy * ey) * IL[i], 0, 1)
            dx, dy = wx - ex * t, wy - ey * t
            d = np.minimum(d, dx * dx + dy * dy)
            c1, c2, c3 = Vv >= A[i, 1], Vv < B[i, 1], ex * wy > ey * wx
            inside ^= (c1 & c2 & c3) | (~c1 & ~c2 & ~c3)
        d = np.sqrt(d)
        return np.where(inside, -d, d)
    return f, P.min(0), P.max(0)


def _prism(f2, lo2, hi2, plane, a0, a1, r, ch, rnd=False):
    """Sweep an outline straight along the third axis from a0 to a1; r / ch take off the two end rims
    (flats / one flat; rnd=True: a true round)."""
    mid, half = (a0 + a1) / 2, abs(a1 - a0) / 2

    def f(X, Y, Z):
        if plane == "side":       # outline in (forward, up), swept along x
            d2, w = f2(-Z, Y), X
        elif plane == "top":      # outline in (forward, right), swept along y
            d2, w = f2(-Z, X), Y
        else:                     # "front": outline in (right, up), swept along the bore
            d2, w = f2(X, Y), Z
        da = np.abs(w - F(mid)) - F(half)
        if rnd and r:
            d2, da = d2 + F(r), da + F(r)
            return np.minimum(np.maximum(d2, da), 0) + np.hypot(np.maximum(d2, 0), np.maximum(da, 0)) - F(r)
        return edge(d2, da, r, None) if r else edge(d2, da, ch, 1)
    lo, hi = np.zeros(3), np.zeros(3)
    s0, s1 = min(a0, a1), max(a0, a1)
    if plane == "side":
        lo[:], hi[:] = (s0, lo2[1], -hi2[0]), (s1, hi2[1], -lo2[0])
    elif plane == "top":
        lo[:], hi[:] = (lo2[1], s0, -hi2[0]), (hi2[1], s1, -lo2[0])
    else:
        lo[:], hi[:] = (lo2[0], lo2[1], s0), (hi2[0], hi2[1], s1)
    return S(f, lo, hi)


def side(pts, x0, x1, r=0.0, ch=0.0, seg=22.5, rnd=False):
    """A side profile, points (forward, up[, corner radius]), given thickness from x0 to x1."""
    f2, lo, hi = poly2(path(pts, seg))
    return _prism(f2, lo, hi, "side", x0, x1, r, ch, rnd)


def top(pts, y0, y1, r=0.0, ch=0.0, seg=22.5, rnd=False):
    """A plan profile, points (forward, right[, radius]), given height from y0 to y1."""
    f2, lo, hi = poly2(path(pts, seg))
    return _prism(f2, lo, hi, "top", y0, y1, r, ch, rnd)


def front(pts, f0, f1, r=0.0, ch=0.0, seg=22.5, rnd=False):
    """A cross-section, points (right, up[, radius]), run along the bore from f0 to f1 (forward distances)."""
    f2, lo, hi = poly2(path(pts, seg))
    return _prism(f2, lo, hi, "front", -f1, -f0, r, ch, rnd)


def lathe(pts, c=(0, 0), axis="f", seg=22.5, n=16):
    """Turn an outline about an axis. Points are (along, radius[, corner radius]); 'f' = the bore
    direction with c = (x, y) of the centre line; 'x' and 'y' turn about those axes with c in xyz order
    of the other two. n: the number of flats round it (0 = truly round)."""
    P = path(pts, seg)
    f2, lo2, hi2 = poly2(P)
    rmax = hi2[1] * 1.03
    if axis == "f":
        def f(X, Y, Z):
            return f2(-Z, polyrad(X - F(c[0]), Y - F(c[1]), n))
        return S(f, (c[0] - rmax, c[1] - rmax, -hi2[0]), (c[0] + rmax, c[1] + rmax, -lo2[0]))
    i, j, k = {"x": (1, 2, 0), "y": (2, 0, 1), "z": (0, 1, 2)}[axis]

    def g(X, Y, Z):
        Pp = (X, Y, Z)
        return f2(Pp[k], polyrad(Pp[i] - F(c[0]), Pp[j] - F(c[1]), n))
    lo, hi = np.zeros(3), np.zeros(3)
    lo[i], hi[i], lo[j], hi[j], lo[k], hi[k] = c[0] - rmax, c[0] + rmax, c[1] - rmax, c[1] + rmax, lo2[0], hi2[0]
    return S(g, lo, hi)


def rod(f0, f1, r, c=(0, 0), rd=0.0, ch=0.0, n=16):
    """A round bar along the bore from f0 to f1, with n flats (0 = truly round)."""
    return cyl("f", c, r, f0, f1, rd, ch, n)


def halfspace(axis, at, keep="below"):
    """Everything on one side of a plane; for trimming."""
    i = "xyz".index(axis)
    sg = F(1.0 if keep == "below" else -1.0)
    lo, hi = np.full(3, -1e6), np.full(3, 1e6)
    return S(lambda X, Y, Z: sg * ((X, Y, Z)[i] - F(at)), lo, hi)


# ---- texture for displacement ----
def noise3(scale, seed=0):
    """Smooth value noise in [-1, 1] with features about `scale` mm across."""
    rs = np.random.RandomState(seed)
    T = rs.rand(32, 32, 32).astype(F) * 2 - 1

    def f(X, Y, Z):
        x, y, z = X / F(scale), Y / F(scale), Z / F(scale)
        xi, yi, zi = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64), np.floor(z).astype(np.int64)
        fx, fy, fz = x - xi, y - yi, z - zi
        fx, fy, fz = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)
        out = np.zeros(X.shape, F)
        for dx in (0, 1):
            for dy in (0, 1):
                for dz in (0, 1):
                    w = (fx if dx else 1 - fx) * (fy if dy else 1 - fy) * (fz if dz else 1 - fz)
                    out += w * T[(xi + dx) & 31, (yi + dy) & 31, (zi + dz) & 31]
        return out
    return f


def arcbar(c, R, a0, a1, hr, hx, rc=2.0, xc=0.0, seg=0):
    """A bar bent along an arc in the side plane. c = (forward, up) of the arc's centre, R its radius, a0..a1
    the angles it covers in degrees (0 = forward, 90 = up). The bar's section is 2*hr along the radius by
    2*hx across, centred xc across, its corners rounded rc. Ends are cut square."""
    a0r, a1r = np.radians(min(a0, a1)), np.radians(max(a0, a1))
    mid, half = (a0r + a1r) / 2, (a1r - a0r) / 2

    def f(X, Y, Z):
        u, v = -Z - F(c[0]), Y - F(c[1])
        rho = np.hypot(u, v)
        th = (np.arctan2(v, u) - F(mid) + F(np.pi)) % F(2 * np.pi) - F(np.pi)
        dth = np.abs(th) - F(half)
        rr = rho
        if seg:                        # the bend made of `seg` straight pieces
            sec = F(2 * half / seg)
            rr = rho * np.cos((th + F(half)) % sec - sec / 2)
        qx, qy = np.abs(rr - F(R)) - F(hr) + F(rc), np.abs(X - F(xc)) - F(hx) + F(rc)
        ds = np.minimum(np.maximum(qx, qy), 0) + np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) - F(rc)
        de = rho * np.sin(np.clip(dth, -1.5, 1.5))
        return np.minimum(np.maximum(ds, de), 0) + np.hypot(np.maximum(ds, 0), np.maximum(de, 0))
    an = np.linspace(a0r, a1r, 24)
    fs = np.concatenate([c[0] + (R + s) * np.cos(an) for s in (-hr, hr)])
    ys = np.concatenate([c[1] + (R + s) * np.sin(an) for s in (-hr, hr)])
    return S(f, (xc - hx, ys.min(), -fs.max()), (xc + hx, ys.max(), -fs.min()))


def arcpt(c, R, a):
    """The (forward, up) point at angle a (degrees) on a circle."""
    return (c[0] + R * np.cos(np.radians(a)), c[1] + R * np.sin(np.radians(a)))

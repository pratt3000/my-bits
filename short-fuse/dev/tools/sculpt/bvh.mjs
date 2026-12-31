// A small bounding-volume hierarchy over triangles, for baking occlusion.
// tri: Float32Array of 9 numbers a triangle. Returns trace(ox,oy,oz, dx,dy,dz, tmax, tmin) -> distance or -1.
export function makeTracer(tri0) {
  const nTri = tri0.length / 9, order = new Int32Array(nTri).map((_, i) => i);
  const cen = new Float32Array(nTri * 3), tmin = new Float32Array(nTri * 3), tmax = new Float32Array(nTri * 3);
  for (let t = 0; t < nTri; t++) for (let k = 0; k < 3; k++) { const a = tri0[t * 9 + k], b = tri0[t * 9 + 3 + k], c = tri0[t * 9 + 6 + k]; tmin[t * 3 + k] = Math.min(a, b, c); tmax[t * 3 + k] = Math.max(a, b, c); cen[t * 3 + k] = (a + b + c) / 3; }
  const nb = [], ni = [];
  (function build(lo, hi) {
    const id = ni.length / 2; ni.push(0, 0);
    const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let i = lo; i < hi; i++) { const t = order[i]; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], tmin[t * 3 + k]); mx[k] = Math.max(mx[k], tmax[t * 3 + k]); } }
    for (let k = 0; k < 3; k++) { nb[id * 6 + k] = mn[k] - 1e-4; nb[id * 6 + 3 + k] = mx[k] + 1e-4; }
    if (hi - lo <= 4) { ni[id * 2] = -(lo + 1); ni[id * 2 + 1] = hi - lo; return id; }
    const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]], ax = ext[0] > ext[1] ? (ext[0] > ext[2] ? 0 : 2) : (ext[1] > ext[2] ? 1 : 2);
    order.set(Array.from(order.subarray(lo, hi)).sort((a, b) => cen[a * 3 + ax] - cen[b * 3 + ax]), lo);
    const mid = (lo + hi) >> 1, l = build(lo, mid), r = build(mid, hi);
    ni[id * 2] = l; ni[id * 2 + 1] = r; return id;
  })(0, nTri);
  const tri = new Float32Array(tri0.length); for (let i = 0; i < nTri; i++) tri.set(tri0.subarray(order[i] * 9, order[i] * 9 + 9), i * 9);
  const nodeB = new Float32Array(nb), nodeI = new Int32Array(ni), stack = new Int32Array(256);
  return function trace(ox, oy, oz, dx, dy, dz, tmaxR, tminR) {
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz; let sp = 0, best = tmaxR, hit = false; stack[sp++] = 0;
    while (sp > 0) {
      const n = stack[--sp], b = n * 6;
      let t0 = (nodeB[b] - ox) * ix, t1 = (nodeB[b + 3] - ox) * ix; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
      let lo = t0, hi = t1;
      t0 = (nodeB[b + 1] - oy) * iy; t1 = (nodeB[b + 4] - oy) * iy; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
      t0 = (nodeB[b + 2] - oz) * iz; t1 = (nodeB[b + 5] - oz) * iz; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
      if (lo > hi || hi < 0 || lo > best) continue;
      const l = nodeI[n * 2];
      if (l >= 0) { stack[sp++] = l; stack[sp++] = nodeI[n * 2 + 1]; continue; }
      const first = -l - 1, cnt = nodeI[n * 2 + 1];
      for (let k = first; k < first + cnt; k++) {
        const o = k * 9;
        const e1x = tri[o + 3] - tri[o], e1y = tri[o + 4] - tri[o + 1], e1z = tri[o + 5] - tri[o + 2], e2x = tri[o + 6] - tri[o], e2y = tri[o + 7] - tri[o + 1], e2z = tri[o + 8] - tri[o + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-14 && det < 1e-14) continue;
        const inv = 1 / det, tx = ox - tri[o], ty = oy - tri[o + 1], tz = oz - tri[o + 2];
        const u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > tminR && t < best) { best = t; hit = true; }
      }
    }
    return hit ? best : -1;
  };
}

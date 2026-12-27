// Path-tracing worker for the light baker: irradiance at lightmap texels and SH probes.
import { parentPort, workerData } from "node:worker_threads";
import { loadMap } from "./loadmap.mjs";
const M = loadMap(), LIGHT = M.LIGHT, sky = M.skyRadiance;
const { triBuf, nodeBuf, nodeIBuf, triInfoBuf, texBuf, outBuf, probeBuf, probeOutBuf, spp, bounces, seed } = workerData;
const tri = new Float32Array(triBuf);          // 9 floats per triangle
const info = new Float32Array(triInfoBuf);     // normal xyz, albedo rgb per triangle
const nodeB = new Float32Array(nodeBuf);       // 6 floats per node (min, max)
const nodeI = new Int32Array(nodeIBuf);        // left child (>=0) or -(first+1); count or right child
const tex = new Float32Array(texBuf);          // per texel: px py pz nx ny nz
const out = new Float32Array(outBuf);          // per texel: r g b valid
const probes = probeBuf ? new Float32Array(probeBuf) : null, probeOut = probeOutBuf ? new Float32Array(probeOutBuf) : null;

let rs = seed >>> 0;
const rnd = () => { rs = (rs + 0x6d2b79f5) | 0; let t = Math.imul(rs ^ (rs >>> 15), 1 | rs); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const stack = new Int32Array(128);
let hitT = 0, hitTri = -1;
function trace(ox, oy, oz, dx, dy, dz, tmax, any) {
  const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  let sp = 0; stack[sp++] = 0; hitT = tmax; hitTri = -1;
  while (sp > 0) {
    const n = stack[--sp], b = n * 6;
    let t0 = (nodeB[b] - ox) * ix, t1 = (nodeB[b + 3] - ox) * ix; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
    let lo = t0, hi = t1;
    t0 = (nodeB[b + 1] - oy) * iy; t1 = (nodeB[b + 4] - oy) * iy; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
    t0 = (nodeB[b + 2] - oz) * iz; t1 = (nodeB[b + 5] - oz) * iz; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
    if (lo > hi || hi < 0 || lo > hitT) continue;
    const l = nodeI[n * 2];
    if (l >= 0) { stack[sp++] = l; stack[sp++] = nodeI[n * 2 + 1]; continue; }
    const first = -l - 1, cnt = nodeI[n * 2 + 1];
    for (let k = first; k < first + cnt; k++) {
      const o = k * 9;
      const e1x = tri[o + 3] - tri[o], e1y = tri[o + 4] - tri[o + 1], e1z = tri[o + 5] - tri[o + 2];
      const e2x = tri[o + 6] - tri[o], e2y = tri[o + 7] - tri[o + 1], e2z = tri[o + 8] - tri[o + 2];
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-12 && det < 1e-12) continue;
      const inv = 1 / det, tx = ox - tri[o], ty = oy - tri[o + 1], tz = oz - tri[o + 2];
      const u = (tx * px + ty * py + tz * pz) * inv; if (u < -1e-6 || u > 1.000001) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv; if (v < -1e-6 || u + v > 1.000001) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > 1e-4 && t < hitT) { hitT = t; hitTri = k; if (any) return true; }
    }
  }
  return hitTri >= 0;
}
// Cosine-weighted direction around a normal.
const dir = [0, 0, 0];
function cosDir(nx, ny, nz, u1, u2) {
  const r = Math.sqrt(u1), a = 6.283185307 * u2, x = r * Math.cos(a), y = r * Math.sin(a), z = Math.sqrt(Math.max(0, 1 - u1));
  let tx, ty, tz;
  if (Math.abs(nx) > 0.9) { tx = 0; ty = 1; tz = 0; } else { tx = 1; ty = 0; tz = 0; }
  let bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx; const bl = Math.hypot(bx, by, bz); bx /= bl; by /= bl; bz /= bl;
  tx = by * nz - bz * ny; ty = bz * nx - bx * nz; tz = bx * ny - by * nx;
  dir[0] = tx * x + bx * y + nx * z; dir[1] = ty * x + by * y + ny * z; dir[2] = tz * x + bz * y + nz * z;
}
const SUN = LIGHT.sun, SUNE = LIGHT.sunE, skyC = [0, 0, 0], rad = [0, 0, 0];
let backHits = 0;
// Radiance arriving along a ray, with the sun sampled directly at each bounce.
function radiance(ox, oy, oz, dx, dy, dz) {
  let tr = 1, tg = 1, tb = 1; rad[0] = rad[1] = rad[2] = 0;
  for (let depth = 0; depth <= bounces; depth++) {
    if (!trace(ox, oy, oz, dx || 1e-9, dy || 1e-9, dz || 1e-9, 500, false)) { sky(dx, dy, dz, skyC); rad[0] += tr * skyC[0]; rad[1] += tg * skyC[1]; rad[2] += tb * skyC[2]; return; }
    const k = hitTri * 6, nx = info[k], ny = info[k + 1], nz = info[k + 2];
    if (dx * nx + dy * ny + dz * nz > 0) { if (depth === 0 && hitT < 0.35) backHits++; return; }     // the back of a face: inside a wall
    const px = ox + dx * hitT + nx * 2e-3, py = oy + dy * hitT + ny * 2e-3, pz = oz + dz * hitT + nz * 2e-3;
    const ar = info[k + 3], ag = info[k + 4], ab = info[k + 5];
    // Sun, with a small disc so bounce shadows are soft.
    const sx = SUN[0] + (rnd() - 0.5) * 0.02, sy = SUN[1] + (rnd() - 0.5) * 0.02, sz = SUN[2] + (rnd() - 0.5) * 0.02;
    const ndl = nx * sx + ny * sy + nz * sz;
    if (ndl > 0 && !trace(px, py, pz, sx, sy, sz, 500, true)) { const f = ndl / Math.PI; rad[0] += tr * ar * SUNE[0] * f; rad[1] += tg * ag * SUNE[1] * f; rad[2] += tb * ab * SUNE[2] * f; }
    tr *= ar; tg *= ag; tb *= ab;
    cosDir(nx, ny, nz, rnd(), rnd());
    ox = px; oy = py; oz = pz; dx = dir[0]; dy = dir[1]; dz = dir[2];
  }
}

parentPort.on("message", (job) => {
  if (job.kind === "texels") {
    const n = Math.round(Math.sqrt(spp)), N = n * n;
    for (let i = job.from; i < job.to; i++) {
      const o = i * 6, px = tex[o], py = tex[o + 1], pz = tex[o + 2], nx = tex[o + 3], ny = tex[o + 4], nz = tex[o + 5];
      let r = 0, g = 0, b = 0; backHits = 0;
      const ox = px + nx * 0.012, oy = py + ny * 0.012, oz = pz + nz * 0.012;
      for (let a = 0; a < n; a++) for (let c = 0; c < n; c++) {
        cosDir(nx, ny, nz, (a + rnd()) / n, (c + rnd()) / n);
        radiance(ox, oy, oz, dir[0], dir[1], dir[2]);
        r += rad[0]; g += rad[1]; b += rad[2];
      }
      const k = Math.PI / N;
      out[i * 4] = r * k; out[i * 4 + 1] = g * k; out[i * 4 + 2] = b * k; out[i * 4 + 3] = backHits > N * 0.3 ? 0 : 1;
    }
  } else if (job.kind === "probes") {
    const N = job.samples;
    for (let i = job.from; i < job.to; i++) {
      const px = probes[i * 4], py = probes[i * 4 + 1], pz = probes[i * 4 + 2];
      if (probes[i * 4 + 3] < 0.5) { probeOut[i * 13 + 12] = 0; continue; }
      const c = new Float64Array(12); backHits = 0;
      const rot = rnd() * 6.2831853;
      for (let s = 0; s < N; s++) {
        const z = 1 - 2 * (s + 0.5) / N, rr = Math.sqrt(1 - z * z), a = s * 2.39996323 + rot, x = rr * Math.cos(a), y = rr * Math.sin(a);
        radiance(px, py, pz, x, z, y);                                  // (x, z, y): y is up in the map
        for (let ch = 0; ch < 3; ch++) { const L = rad[ch]; c[ch * 4] += L * 0.282095; c[ch * 4 + 1] += L * 0.488603 * x; c[ch * 4 + 2] += L * 0.488603 * z; c[ch * 4 + 3] += L * 0.488603 * y; }
      }
      const w = 4 * Math.PI / N;
      for (let ch = 0; ch < 3; ch++) {
        probeOut[i * 13 + ch * 4] = c[ch * 4] * w * 0.886227;            // constant term of the irradiance
        for (let k = 1; k < 4; k++) probeOut[i * 13 + ch * 4 + k] = c[ch * 4 + k] * w * 1.023328;   // its gradient along x, y(up), z
      }
      probeOut[i * 13 + 12] = backHits > N * 0.2 ? 0 : 1;
    }
  }
  parentPort.postMessage({ done: job.id });
});

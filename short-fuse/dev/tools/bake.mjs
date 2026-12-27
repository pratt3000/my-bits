// Offline light bake: indirect irradiance (sky + bounced sun) for every lightmap texel, and an
// SH probe grid for things that move. Writes dev/src/21-bakedata.js.
//   node dev/tools/bake.mjs [--spp 256] [--bounces 3] [--probe 384] [--png]
import { Worker } from "node:worker_threads";
import os from "node:os";
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadMap } from "./loadmap.mjs";
import { writePng } from "./png.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => { const i = process.argv.indexOf("--" + name); return i < 0 ? def : (process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : true); };
const SPP = Number(arg("spp", 256)), BOUNCES = Number(arg("bounces", 3)), PROBE_N = Number(arg("probe", 384));
const t0 = Date.now();
const M = loadMap(), LM = M.lm.size;

// ---- triangles ----
let nTri = 0; for (const k of Object.keys(M.geo)) nTri += M.geo[k].idx.length / 3;
const triBuf = new SharedArrayBuffer(nTri * 9 * 4), tri = new Float32Array(triBuf);
const triInfoBuf = new SharedArrayBuffer(nTri * 6 * 4), info = new Float32Array(triInfoBuf);
const triUv2 = new Float32Array(nTri * 6), triNrm = new Float32Array(nTri * 9);
const hash = crypto.createHash("sha1");
{
  let t = 0;
  for (const name of Object.keys(M.geo)) {
    const g = M.geo[name], alb = M.ALBEDO[name] || [0.5, 0.5, 0.5];
    hash.update(name); hash.update(Buffer.from(g.pos.buffer)); hash.update(Buffer.from(g.idx.buffer)); hash.update(Buffer.from(g.uv2.buffer)); hash.update(Buffer.from(g.col.buffer));
    for (let i = 0; i < g.idx.length; i += 3, t++) {
      const a = g.idx[i], b = g.idx[i + 1], c = g.idx[i + 2];
      for (let k = 0; k < 3; k++) { tri[t * 9 + k] = g.pos[a * 3 + k]; tri[t * 9 + 3 + k] = g.pos[b * 3 + k]; tri[t * 9 + 6 + k] = g.pos[c * 3 + k]; triNrm[t * 9 + k] = g.nrm[a * 3 + k]; triNrm[t * 9 + 3 + k] = g.nrm[b * 3 + k]; triNrm[t * 9 + 6 + k] = g.nrm[c * 3 + k]; }
      for (let k = 0; k < 2; k++) { triUv2[t * 6 + k] = g.uv2[a * 2 + k]; triUv2[t * 6 + 2 + k] = g.uv2[b * 2 + k]; triUv2[t * 6 + 4 + k] = g.uv2[c * 2 + k]; }
      const e1 = [tri[t * 9 + 3] - tri[t * 9], tri[t * 9 + 4] - tri[t * 9 + 1], tri[t * 9 + 5] - tri[t * 9 + 2]], e2 = [tri[t * 9 + 6] - tri[t * 9], tri[t * 9 + 7] - tri[t * 9 + 1], tri[t * 9 + 8] - tri[t * 9 + 2]];
      let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0]; const l = Math.hypot(nx, ny, nz) || 1;
      info[t * 6] = nx / l; info[t * 6 + 1] = ny / l; info[t * 6 + 2] = nz / l;
      for (let k = 0; k < 3; k++) info[t * 6 + 3 + k] = Math.min(0.92, alb[k] * (g.col[a * 3 + k] + g.col[b * 3 + k] + g.col[c * 3 + k]) / 3);
    }
  }
}
hash.update(JSON.stringify([M.LIGHT, M.probes, SPP, BOUNCES, PROBE_N]));
const mapHash = hash.digest("hex").slice(0, 16);

const tri0 = new Float32Array(tri);       // original order, for rasterising the atlas

// ---- BVH (median split), reordering the triangles in place ----
const order = new Int32Array(nTri).map((_, i) => i);
const cen = new Float32Array(nTri * 3), tmin = new Float32Array(nTri * 3), tmax = new Float32Array(nTri * 3);
for (let t = 0; t < nTri; t++) for (let k = 0; k < 3; k++) { const a = tri[t * 9 + k], b = tri[t * 9 + 3 + k], c = tri[t * 9 + 6 + k]; tmin[t * 3 + k] = Math.min(a, b, c); tmax[t * 3 + k] = Math.max(a, b, c); cen[t * 3 + k] = (a + b + c) / 3; }
const nodesB = [], nodesI = [];
(function build(lo, hi) {
  const id = nodesI.length / 2; nodesI.push(0, 0);
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = lo; i < hi; i++) { const t = order[i]; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], tmin[t * 3 + k]); mx[k] = Math.max(mx[k], tmax[t * 3 + k]); } }
  for (let k = 0; k < 3; k++) { nodesB[id * 6 + k] = mn[k] - 1e-4; nodesB[id * 6 + 3 + k] = mx[k] + 1e-4; }
  if (hi - lo <= 4) { nodesI[id * 2] = -(lo + 1); nodesI[id * 2 + 1] = hi - lo; return id; }
  const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]], ax = ext[0] > ext[1] ? (ext[0] > ext[2] ? 0 : 2) : (ext[1] > ext[2] ? 1 : 2);
  order.set(Array.from(order.subarray(lo, hi)).sort((a, b) => cen[a * 3 + ax] - cen[b * 3 + ax]), lo);
  const mid = (lo + hi) >> 1, l = build(lo, mid), r = build(mid, hi);
  nodesI[id * 2] = l; nodesI[id * 2 + 1] = r;
  return id;
})(0, nTri);
{ const i2 = new Float32Array(info); for (let i = 0; i < nTri; i++) { const s = order[i]; tri.set(tri0.subarray(s * 9, s * 9 + 9), i * 9); info.set(i2.subarray(s * 6, s * 6 + 6), i * 6); } }
const nodeBuf = new SharedArrayBuffer(nodesB.length * 4), nodeIBuf = new SharedArrayBuffer(nodesI.length * 4);
new Float32Array(nodeBuf).set(nodesB); new Int32Array(nodeIBuf).set(nodesI);

// ---- texels: rasterise every lightmapped triangle into the atlas ----
const texIdx = new Int32Array(LM * LM).fill(-1), texList = [];
for (let t = 0; t < nTri; t++) {
  const u = [triUv2[t * 6] * LM, triUv2[t * 6 + 2] * LM, triUv2[t * 6 + 4] * LM], v = [triUv2[t * 6 + 1] * LM, triUv2[t * 6 + 3] * LM, triUv2[t * 6 + 5] * LM];
  const area = (u[1] - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (v[1] - v[0]);
  if (Math.abs(area) < 1e-9) continue;                                   // no chart
  const x0 = Math.max(0, Math.floor(Math.min(...u) - 0.5)), x1 = Math.min(LM - 1, Math.ceil(Math.max(...u) - 0.5)), y0 = Math.max(0, Math.floor(Math.min(...v) - 0.5)), y1 = Math.min(LM - 1, Math.ceil(Math.max(...v) - 0.5));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5;
    let w0 = ((u[1] - px) * (v[2] - py) - (u[2] - px) * (v[1] - py)) / area, w1 = ((u[2] - px) * (v[0] - py) - (u[0] - px) * (v[2] - py)) / area, w2 = 1 - w0 - w1;
    if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02 || texIdx[y * LM + x] >= 0) continue;
    // A texel sitting exactly on an edge is pulled a little way into the face.
    w0 = Math.max(w0, 0.03); w1 = Math.max(w1, 0.03); w2 = Math.max(w2, 0.03); const s = w0 + w1 + w2; w0 /= s; w1 /= s; w2 /= s;
    const p = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 3; k++) { p[k] = tri0[t * 9 + k] * w0 + tri0[t * 9 + 3 + k] * w1 + tri0[t * 9 + 6 + k] * w2; p[3 + k] = triNrm[t * 9 + k] * w0 + triNrm[t * 9 + 3 + k] * w1 + triNrm[t * 9 + 6 + k] * w2; }
    const l = Math.hypot(p[3], p[4], p[5]) || 1; p[3] /= l; p[4] /= l; p[5] /= l;
    texIdx[y * LM + x] = texList.length / 6; texList.push(...p);
  }
}
const nTex = texList.length / 6;
const texBuf = new SharedArrayBuffer(nTex * 6 * 4); new Float32Array(texBuf).set(texList);
const outBuf = new SharedArrayBuffer(nTex * 4 * 4), out = new Float32Array(outBuf);

// ---- probes ----
const P = M.probes, nProbe = P.nx * P.ny * P.nz;
const probeBuf = new SharedArrayBuffer(nProbe * 4 * 4), probes = new Float32Array(probeBuf), probeOutBuf = new SharedArrayBuffer(nProbe * 13 * 4), probeOut = new Float32Array(probeOutBuf);
for (let k = 0; k < P.nz; k++) for (let j = 0; j < P.ny; j++) for (let i = 0; i < P.nx; i++) {
  const id = (k * P.ny + j) * P.nx + i, x = P.x0 + i * P.dx, y = P.y0 + j * P.dy, z = P.z0 + k * P.dz;
  let inside = false;
  for (const c of M.colliders) if (c.t === 0 && x > c.x0 - 0.05 && x < c.x1 + 0.05 && y > c.y0 - 0.05 && y < c.y1 + 0.05 && z > c.z0 - 0.05 && z < c.z1 + 0.05) { inside = true; break; }
  probes.set([x, y, z, inside ? 0 : 1], id * 4);
}

// ---- run ----
const nWorkers = Math.max(1, Math.min(8, os.cpus().length));
console.log(`bake ${mapHash}: ${nTri} triangles, ${nodesI.length / 2} bvh nodes, ${nTex} texels, ${nProbe} probes, ${SPP} spp, ${BOUNCES} bounces, ${nWorkers} workers`);
const jobs = [];
const chunk = 2048; for (let a = 0; a < nTex; a += chunk) jobs.push({ kind: "texels", from: a, to: Math.min(nTex, a + chunk) });
for (let a = 0; a < nProbe; a += 256) jobs.push({ kind: "probes", from: a, to: Math.min(nProbe, a + 256), samples: PROBE_N });
jobs.forEach((j, i) => { j.id = i; });
let next = 0, done = 0, lastPct = -1;
const workers = [];
await new Promise((resolve, reject) => {
  for (let w = 0; w < nWorkers; w++) {
    const worker = new Worker(path.join(here, "bake-worker.mjs"), { workerData: { triBuf, nodeBuf, nodeIBuf, triInfoBuf, texBuf, outBuf, probeBuf, probeOutBuf, spp: SPP, bounces: BOUNCES, seed: 1234567 + w * 7919 } });
    workers.push(worker);
    const feed = () => { if (next < jobs.length) worker.postMessage(jobs[next++]); };
    worker.on("message", () => { done++; const pct = Math.floor(done / jobs.length * 10); if (pct !== lastPct) { lastPct = pct; process.stdout.write(pct * 10 + "% "); } if (done === jobs.length) resolve(); else feed(); });
    worker.on("error", reject);
    feed();
  }
});
for (const w of workers) w.terminate();
console.log(`\ntraced in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// ---- lightmap: edge-aware smoothing, then fill everything the rasteriser did not touch ----
const tex = new Float32Array(texBuf);
let img = new Float32Array(LM * LM * 3), valid = new Uint8Array(LM * LM);
for (let i = 0; i < LM * LM; i++) { const t = texIdx[i]; if (t >= 0 && out[t * 4 + 3] > 0.5) { img[i * 3] = out[t * 4]; img[i * 3 + 1] = out[t * 4 + 1]; img[i * 3 + 2] = out[t * 4 + 2]; valid[i] = 1; } }
const texelWorld = 1 / M.lm.density;
for (let pass = 0; pass < 2; pass++) {
  const dst = new Float32Array(img);
  for (let y = 0; y < LM; y++) for (let x = 0; x < LM; x++) {
    const i = y * LM + x; if (!valid[i]) continue;
    const t = texIdx[i]; let r = 0, g = 0, b = 0, ws = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= LM || yy >= LM) continue;
      const j = yy * LM + xx; if (!valid[j]) continue;
      const u = texIdx[j];
      const dn = tex[t * 6 + 3] * tex[u * 6 + 3] + tex[t * 6 + 4] * tex[u * 6 + 4] + tex[t * 6 + 5] * tex[u * 6 + 5];
      const dp = Math.hypot(tex[t * 6] - tex[u * 6], tex[t * 6 + 1] - tex[u * 6 + 1], tex[t * 6 + 2] - tex[u * 6 + 2]);
      if (dn < 0.9 || dp > texelWorld * 1.8) continue;                       // another surface, or another chart packed next door
      const w = (dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1);
      r += img[j * 3] * w; g += img[j * 3 + 1] * w; b += img[j * 3 + 2] * w; ws += w;
    }
    dst[i * 3] = r / ws; dst[i * 3 + 1] = g / ws; dst[i * 3 + 2] = b / ws;
  }
  img = dst;
}
for (let pass = 0; pass < 24; pass++) {
  const add = [];
  for (let y = 0; y < LM; y++) for (let x = 0; x < LM; x++) {
    const i = y * LM + x; if (valid[i]) continue;
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= LM || yy >= LM) continue; const j = yy * LM + xx; if (valid[j]) { r += img[j * 3]; g += img[j * 3 + 1]; b += img[j * 3 + 2]; n++; } }
    if (n) add.push(i, r / n, g / n, b / n);
  }
  if (!add.length) break;
  for (let k = 0; k < add.length; k += 4) { const i = add[k]; img[i * 3] = add[k + 1]; img[i * 3 + 1] = add[k + 2]; img[i * 3 + 2] = add[k + 3]; valid[i] = 1; }
}
// Encode: brightness at full resolution, colour at half (one value per 2x2 block, which the
// chart packing keeps inside a single chart). 8 bits, gamma 2.
const LM_SCALE = 2;
const enc = (v) => Math.max(0, Math.min(255, Math.round(Math.sqrt(Math.max(0, v) / LM_SCALE) * 255)));
const HL = LM / 2;
const lumBytes = Buffer.alloc(LM * LM), chrBytes = Buffer.alloc(HL * HL * 2);
let peak = 0, mean = 0;
const lum = (i) => (img[i * 3] + 2 * img[i * 3 + 1] + img[i * 3 + 2]) / 4;
for (let i = 0; i < LM * LM; i++) { const y = lum(i); lumBytes[i] = enc(y); peak = Math.max(peak, y); mean += y; }
for (let y = 0; y < HL; y++) for (let x = 0; x < HL; x++) {
  let r = 0, b = 0, ys = 0;
  for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const i = (y * 2 + dy) * LM + x * 2 + dx; r += img[i * 3]; b += img[i * 3 + 2]; ys += lum(i); }
  const o = (y * HL + x) * 2;
  chrBytes[o] = Math.max(0, Math.min(255, Math.round((r / Math.max(ys, 1e-5) - 0.4) / 1.6 * 255)));
  chrBytes[o + 1] = Math.max(0, Math.min(255, Math.round((b / Math.max(ys, 1e-5) - 0.4) / 1.6 * 255)));
}
// Plane prediction (left + up - upleft) leaves little for the deflate to do on smooth data.
const pack = (bytes, stride, row) => {
  const f = Buffer.alloc(bytes.length);
  for (let i = 0; i < bytes.length; i++) { const l = i % row >= stride ? bytes[i - stride] : 0, u = i >= row ? bytes[i - row] : 0, ul = i >= row && i % row >= stride ? bytes[i - row - stride] : 0; f[i] = (bytes[i] - (l + u - ul)) & 255; }
  return zlib.deflateRawSync(f, { level: 9 }).toString("base64");
};
const lmData = pack(lumBytes, 1, LM), lmChroma = pack(chrBytes, 2, HL * 2);

// ---- probes: fill the ones inside walls from their neighbours, encode ----
const pv = new Uint8Array(nProbe); for (let i = 0; i < nProbe; i++) pv[i] = probeOut[i * 13 + 12] > 0.5 ? 1 : 0;
for (let pass = 0; pass < 12; pass++) {
  const add = [];
  for (let k = 0; k < P.nz; k++) for (let j = 0; j < P.ny; j++) for (let i = 0; i < P.nx; i++) {
    const id = (k * P.ny + j) * P.nx + i; if (pv[id]) continue;
    const acc = new Float64Array(12); let n = 0;
    for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const a = i + di, b = j + dj, c = k + dk; if (a < 0 || b < 0 || c < 0 || a >= P.nx || b >= P.ny || c >= P.nz) continue; const o = (c * P.ny + b) * P.nx + a; if (pv[o]) { for (let q = 0; q < 12; q++) acc[q] += probeOut[o * 13 + q]; n++; } }
    if (n) add.push([id, acc.map(v => v / n)]);
  }
  if (!add.length) break;
  for (const [id, v] of add) { probeOut.set(v, id * 13); pv[id] = 1; }
}
const PR_SCALE = 2.5;
const prBytes = Buffer.alloc(nProbe * 12);
for (let i = 0; i < nProbe; i++) for (let ch = 0; ch < 3; ch++) {
  const e0 = Math.max(1e-4, probeOut[i * 13 + ch * 4]);
  prBytes[ch * nProbe * 4 + i * 4] = enc(e0 * LM_SCALE / PR_SCALE);
  for (let k = 1; k < 4; k++) prBytes[ch * nProbe * 4 + i * 4 + k] = Math.max(0, Math.min(255, Math.round((probeOut[i * 13 + ch * 4 + k] / e0 / 2 * 0.5 + 0.5) * 255)));
}
const prData = pack(prBytes, 4, P.nx * 4);

const js = `
    /* Baked light for the map (generated by dev/tools/bake.mjs; do not edit). */
    const BAKE = { hash: "${mapHash}", lm: { size: ${LM}, scale: ${LM_SCALE}, lum: "${lmData}", chroma: "${lmChroma}" }, probes: { scale: ${PR_SCALE}, data: "${prData}" } };
`;
fs.writeFileSync(path.join(here, "../src/21-bakedata.js"), js);
console.log(`lightmap ${LM}x${LM}: mean ${(mean / (LM * LM)).toFixed(3)}, peak ${peak.toFixed(2)}, brightness ${lmData.length} + colour ${lmChroma.length} base64 bytes; probes ${prData.length}; total ${js.length} bytes -> src/21-bakedata.js`);
if (arg("png", false)) {
  const px = new Uint8Array(LM * LM * 4);
  for (let i = 0; i < LM * LM; i++) { for (let k = 0; k < 3; k++) px[i * 4 + k] = Math.min(255, Math.pow(img[i * 3 + k] / 1.2, 1 / 2.2) * 255); px[i * 4 + 3] = 255; }
  writePng(path.join(here, "../shots/lightmap.png"), LM, LM, px);
  console.log("preview -> shots/lightmap.png");
}

// Bake per-vertex ambient occlusion for the built models and pack it into src/24-aodata.js.
//   node tools/aobake.mjs [--rays 128]
// The game builds its weapons, hands, people and props in code, so this tool starts the game headless, lifts
// the finished geometry out of it, and for every vertex asks how much of the hemisphere above it is blocked by
// what stands nearby: the gun against the hands that hold it, a crate against the floor it sits on.
// One value per vertex, four bits each. At run time 24-ao.js hands the values back by name and vertex count,
// so a model that has changed since the bake simply goes without until this is run again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer, launch, openClient } from "../tests/lib.mjs";
const DEV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const RAYS = arg("--rays", 128);

// ---- lift the geometry out of the running game ----
const srv = await startServer(), browser = await launch();
let sets;
try {
  const c = await openClient(browser, srv.base, { room: "none", flags: "noPhotos,noEnv" }, {});
  sets = await c.eval(() => {
    const A = window.__ctx.__test.api, THREE = A.THREE;
    const b64 = (ta) => { const u = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
    const part = (key, geo, mesh, receive) => {
      const p = new Float32Array(geo.attributes.position.array), n = new Float32Array(geo.attributes.normal.array), ix = new Uint32Array(geo.index.array);
      if (mesh) { mesh.updateMatrix(); const m = mesh.matrix, v = new THREE.Vector3(), q = new THREE.Matrix3().getNormalMatrix(m);
        for (let i = 0; i < p.length; i += 3) { v.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(m); p[i] = v.x; p[i + 1] = v.y; p[i + 2] = v.z; v.set(n[i], n[i + 1], n[i + 2]).applyMatrix3(q).normalize(); n[i] = v.x; n[i + 1] = v.y; n[i + 2] = v.z; } }
      const o = { key, receive, pos: b64(p), nrm: b64(n), idx: b64(ix) };
      if (geo.attributes.skinIndex) {
        // Which limb each vertex belongs to: 1, 2 = left and right arm with its hand; 3, 4 = the legs; 0 = the rest.
        const si = geo.attributes.skinIndex.array, sw = geo.attributes.skinWeight.array, grp = new Float32Array(p.length / 3);
        for (let i = 0; i < grp.length; i++) { let b = 0, w = -1; for (let k = 0; k < 4; k++) if (sw[i * 4 + k] > w) { w = sw[i * 4 + k]; b = si[i * 4 + k]; } grp[i] = b >= 5 && b <= 7 ? 1 : b >= 8 && b <= 10 ? 2 : b >= 11 && b <= 13 ? 3 : b >= 14 ? 4 : 0; }
        o.grp = b64(grp);
      }
      return o;
    };
    const out = [];
    for (const id of Object.keys(A.vm.guns)) { const G = A.vm.guns[id];
      out.push({ name: "vm." + id, radius: 0.024, eps: 0.0006, tmin: 0.0012, parts: [part("vm." + id + ".body", G.body.geometry, null, true), part("vm." + id + ".mag", G.mag.geometry, null, true), part("vm." + id + ".bolt", G.bolt.geometry, null, true), part("vm." + id + ".hr", G.hr.geometry, G.hr, true), part("vm." + id + ".hl", G.hl.geometry, G.hl, true)] }); }
    (A.chars.geoSets || []).forEach((pair, alt) => pair.forEach((geo, team) => out.push({ name: "char." + team + "." + alt, radius: 0.17, eps: 0.003, tmin: 0.016, parts: [part("char." + team + "." + alt, geo, null, true)] })));
    const st = { name: "static", radius: 0.9, eps: 0.012, parts: [] };
    for (const k of Object.keys(A.world.meshes)) st.parts.push(part("trim." + k.replace("#d", ""), A.world.meshes[k].geometry, null, k.endsWith("#d")));
    for (const k of ["wood", "paint", "metal", "burlap"]) if (A.world.props[k]) st.parts.push(part("prop." + k, A.world.props[k].geometry, null, true));
    out.push(st);
    return out;
  });
} finally { await browser.close(); srv.close(); }

// ---- ray tracing ----
const f32 = (s) => { const b = Buffer.from(s, "base64"); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(); };
const u32 = (s) => { const b = Buffer.from(s, "base64"); return new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(); };
// triGroup0 (optional): a limb number per triangle; a ray from limb g then only sees the triangles ALLOW[g] lets it.
const ALLOW = [[1, 0, 0, 1, 1], [0, 1, 0, 0, 0], [0, 0, 1, 0, 0], [1, 0, 0, 1, 1], [1, 0, 0, 1, 1]];
function makeTracer(tri0, triGroup0) {
  const nTri = tri0.length / 9, order = new Int32Array(nTri).map((_, i) => i);
  const cen = new Float32Array(nTri * 3), tmin = new Float32Array(nTri * 3), tmax = new Float32Array(nTri * 3);
  for (let t = 0; t < nTri; t++) for (let k = 0; k < 3; k++) { const a = tri0[t * 9 + k], b = tri0[t * 9 + 3 + k], c = tri0[t * 9 + 6 + k]; tmin[t * 3 + k] = Math.min(a, b, c); tmax[t * 3 + k] = Math.max(a, b, c); cen[t * 3 + k] = (a + b + c) / 3; }
  const nb = [], ni = [];
  (function build(lo, hi) {
    const id = ni.length / 2; ni.push(0, 0);
    const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let i = lo; i < hi; i++) { const t = order[i]; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], tmin[t * 3 + k]); mx[k] = Math.max(mx[k], tmax[t * 3 + k]); } }
    for (let k = 0; k < 3; k++) { nb[id * 6 + k] = mn[k] - 1e-5; nb[id * 6 + 3 + k] = mx[k] + 1e-5; }
    if (hi - lo <= 4) { ni[id * 2] = -(lo + 1); ni[id * 2 + 1] = hi - lo; return id; }
    const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]], ax = ext[0] > ext[1] ? (ext[0] > ext[2] ? 0 : 2) : (ext[1] > ext[2] ? 1 : 2);
    order.set(Array.from(order.subarray(lo, hi)).sort((a, b) => cen[a * 3 + ax] - cen[b * 3 + ax]), lo);
    const mid = (lo + hi) >> 1, l = build(lo, mid), r = build(mid, hi);
    ni[id * 2] = l; ni[id * 2 + 1] = r; return id;
  })(0, nTri);
  const tri = new Float32Array(tri0.length), tg = triGroup0 ? new Uint8Array(nTri) : null; for (let i = 0; i < nTri; i++) { tri.set(tri0.subarray(order[i] * 9, order[i] * 9 + 9), i * 9); if (tg) tg[i] = triGroup0[order[i]]; }
  const nodeB = new Float32Array(nb), nodeI = new Int32Array(ni), stack = new Int32Array(256);
  // Distance to the nearest hit along the ray within tmax, or -1.
  // (tmin: layers that lie on one another, a strap on a jacket, are not each other's shade.)
  return function trace(ox, oy, oz, dx, dy, dz, tmaxR, tmin, vg) {
    const allow = tg && vg >= 0 ? ALLOW[vg] : null;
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
        if (allow && !allow[tg[k]]) continue;
        const o = k * 9;
        const e1x = tri[o + 3] - tri[o], e1y = tri[o + 4] - tri[o + 1], e1z = tri[o + 5] - tri[o + 2], e2x = tri[o + 6] - tri[o], e2y = tri[o + 7] - tri[o + 1], e2z = tri[o + 8] - tri[o + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-14 && det < 1e-14) continue;
        const inv = 1 / det, tx = ox - tri[o], ty = oy - tri[o + 1], tz = oz - tri[o + 2];
        const u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > tmin && t < best) { best = t; hit = true; }
      }
    }
    return hit ? best : -1;
  };
}
// A fixed, well-spread set of cosine-weighted directions about +z, turned differently at each vertex.
const DIRS = []; for (let i = 0; i < RAYS; i++) { const u = (i + 0.5) / RAYS, v = (i * 0.6180339887) % 1, r = Math.sqrt(u), a = 6.283185307 * v; DIRS.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]); }
const result = {}; let total = 0; const t0 = Date.now();
for (const set of sets) {
  const parts = set.parts.map((p) => ({ key: p.key, receive: p.receive, pos: f32(p.pos), nrm: f32(p.nrm), idx: u32(p.idx), grp: p.grp ? f32(p.grp) : null }));
  let nt = 0; for (const p of parts) nt += p.idx.length / 3;
  const tri = new Float32Array(nt * 9), grouped = parts.some((p) => p.grp), tgrp = grouped ? new Uint8Array(nt) : null; let o = 0, tn = 0;
  for (const p of parts) for (let i = 0; i < p.idx.length; i++) { const v = p.idx[i] * 3; tri[o++] = p.pos[v]; tri[o++] = p.pos[v + 1]; tri[o++] = p.pos[v + 2]; if (i % 3 === 0) { if (tgrp) tgrp[tn] = p.grp ? p.grp[p.idx[i]] : 0; tn++; } }
  const trace = makeTracer(tri, tgrp), R = set.radius;
  for (const p of parts) {
    if (!p.receive) continue;
    const n = p.pos.length / 3, ao = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let nx = p.nrm[i * 3], ny = p.nrm[i * 3 + 1], nz = p.nrm[i * 3 + 2]; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      let tx, ty, tz; if (Math.abs(nx) > 0.9) { tx = 0; ty = 1; tz = 0; } else { tx = 1; ty = 0; tz = 0; }
      let bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx; const bl = Math.hypot(bx, by, bz); bx /= bl; by /= bl; bz /= bl;
      tx = by * nz - bz * ny; ty = bz * nx - bx * nz; tz = bx * ny - by * nx;
      const h = Math.sin(p.pos[i * 3] * 12.9898 + p.pos[i * 3 + 1] * 78.233 + p.pos[i * 3 + 2] * 37.719) * 43758.5453, rot = (h - Math.floor(h)) * 6.283185307, cr = Math.cos(rot), sr = Math.sin(rot);
      const ox = p.pos[i * 3] + nx * set.eps, oy = p.pos[i * 3 + 1] + ny * set.eps, oz = p.pos[i * 3 + 2] + nz * set.eps;
      let occ = 0;
      for (const d of DIRS) {
        const x = d[0] * cr - d[1] * sr, y = d[0] * sr + d[1] * cr, z = d[2];
        const t = trace(ox, oy, oz, tx * x + bx * y + nx * z + 1e-9, ty * x + by * y + ny * z + 1e-9, tz * x + bz * y + nz * z + 1e-9, R, set.tmin || 1e-6, p.grp ? p.grp[i] : -1);
        if (t >= 0) { const k = t / R; occ += 1 - k * k; }          // what is close blocks more than what is far
      }
      ao[i] = Math.round(15 * Math.pow(Math.max(0, 1 - occ / RAYS), 0.75));          // a little lift: four bits are better spent on the open end
    }
    // Two parts can share a key (none do today); the last one wins, and the game checks the vertex count.
    result[p.key] = ao; total += n;
    let m = 0; for (let i = 0; i < n; i++) m += ao[i]; console.log(`${p.key.padEnd(22)} ${String(n).padStart(6)} vertices, mean ${(m / n / 15).toFixed(2)}`);
  }
}
// ---- pack: four bits a vertex ----
const index = {}, chunks = []; let off = 0;
for (const [key, ao] of Object.entries(result)) {
  const bytes = Buffer.alloc((ao.length + 1) >> 1);
  for (let i = 0; i < ao.length; i++) bytes[i >> 1] |= ao[i] << ((i & 1) * 4);
  index[key] = [off, ao.length]; off += bytes.length; chunks.push(bytes);
}
const b64 = Buffer.concat(chunks).toString("base64");
fs.writeFileSync(path.join(DEV, "src", "24-aodata.js"), "    // Baked occlusion, one value per vertex of each built model. Generated by tools/aobake.mjs; do not edit.\n    const SF_AO = { at: " + JSON.stringify(index) + ", b64: \"" + b64 + "\" };\n");
console.log(`${total} vertices, ${RAYS} rays each, ${((Date.now() - t0) / 1000).toFixed(1)} s -> src/24-aodata.js (${b64.length} base64 bytes)`);

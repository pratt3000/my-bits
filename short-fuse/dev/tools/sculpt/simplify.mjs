#!/usr/bin/env node
// Reduce a meshed sculpt and bake its occlusion: node simplify.mjs <model> [--ao 0] [--rays 96]
//   shots/sculpt/raw/<model>/  ->  shots/sculpt/baked/<model>.json
// Each part is simplified to a geometric error (mm), not to a count, so flat faces collapse to a
// few triangles and small bevels keep the vertices they need. Parts are then gathered into the
// groups that move together in the game (body, magazine, bolt...). A group has up to two meshes:
// one stored whole, one stored as its x >= 0 half for the game to mirror.
import fs from "fs"; import path from "path"; import { fileURLToPath } from "url";
import { MeshoptSimplifier as MS, MeshoptEncoder as ME } from "meshoptimizer";
import { makeTracer } from "./bvh.mjs";
await MS.ready; await ME.ready;
const HERE = path.dirname(fileURLToPath(import.meta.url)), SHOTS = path.join(HERE, "..", "..", "shots", "sculpt");
const args = process.argv.slice(2), model = args[0];
const opt = (k, d) => { const i = args.indexOf("--" + k); return i < 0 ? d : +args[i + 1]; };
const RAYS = opt("rays", 96), DO_AO = opt("ao", 1), ERRK = opt("err", 1);
const dir = path.join(SHOTS, "raw", model), man = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
const rd = (f, T) => { const b = fs.readFileSync(path.join(dir, f)); return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT); };

// ---- stage 1: each part down to a middle density (several times its budget) ----
const MID = opt("mid", 6), AOW = opt("aow", 0.3), TMIN = opt("tmin", 0.5);
const parts = [];
for (const name of man.order) {
  const p = man.parts[name]; if (!p || p.skip) continue;
  const V = rd(name + ".v.f32", Float32Array), T0 = rd(name + ".t.u32", Uint32Array), M = rd(name + ".m.u8", Uint8Array), NR = rd(name + ".n.f32", Float32Array), SK = p.skinned ? rd(name + ".s.u8", Uint8Array) : null;
  // Marching cubes makes several points in one place wherever the surface passes exactly through a grid node; the
  // simplifier takes such points for seams and will not collapse them, leaving fans of slivers. So: one point a place.
  const place = new Map(), at = new Uint32Array(V.length / 3);
  for (let v = 0; v < at.length; v++) { const k = V[v * 3] + "," + V[v * 3 + 1] + "," + V[v * 3 + 2]; let j = place.get(k); if (j === undefined) { j = v; place.set(k, j); } at[v] = j; }
  // A vertex per (place, material): a seam between materials stays a seam.
  const key = new Map(), pos = [], vm = [], nr = [], sk = [], I0 = [];
  for (let t = 0; t < M.length; t++) {
    const a = at[T0[t * 3]], b = at[T0[t * 3 + 1]], c = at[T0[t * 3 + 2]]; if (a === b || b === c || a === c) continue;
    for (const v of [a, b, c]) { const k = v * 32 + M[t]; let j = key.get(k);
      if (j === undefined) { j = vm.length; key.set(k, j); pos.push(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]); vm.push(M[t]); nr.push(NR[v * 3], NR[v * 3 + 1], NR[v * 3 + 2]); if (SK) sk.push(SK[v * 4], SK[v * 4 + 1], SK[v * 4 + 2], 0); }
      I0.push(j); }
  }
  const I = new Uint32Array(I0);
  const P = new Float32Array(pos);
  // (Points that share a place but differ in material are a seam to the simplifier, and it keeps seams. The material
  // is not handed over as a number: large constant attributes swamp the arithmetic and stop it simplifying at all.)
  // A half mesh has an open rim on x = 0. The simplifier only ever collapses a rim vertex along the rim, and
  // it never moves a vertex, so the rim thins out and stays exactly on the plane.
  const budget = Math.max(12, (p.tris || 400) * 3), [I1] = MS.simplify(I, P, 3, budget * MID, (p.err || 0.4) * ERRK, ["ErrorAbsolute"]);
  const I2 = new Uint32Array(I1), [remap, nv] = MS.compactMesh(I2), P2 = new Float32Array(nv * 3), M2 = new Float32Array(nv), N2 = new Float32Array(nv * 3), S2 = SK ? new Uint8Array(nv * 4) : null;      // I2 is renumbered in place; remap[old] = new
  for (let a = 0; a < remap.length; a++) { const b = remap[a]; if (b === 0xffffffff) continue; for (let c = 0; c < 3; c++) { P2[b * 3 + c] = P[a * 3 + c]; N2[b * 3 + c] = nr[a * 3 + c]; } M2[b] = vm[a]; if (SK) for (let c = 0; c < 4; c++) S2[b * 4 + c] = sk[a * 4 + c]; }
  if (p.half) for (let i = 0; i < nv; i++) if (Math.abs(P2[i * 3]) < 1e-4) { P2[i * 3] = 0; N2[i * 3] = 0; }
  for (let i = 0; i < nv; i++) { const l = Math.hypot(N2[i * 3], N2[i * 3 + 1], N2[i * 3 + 2]) || 1; N2[i * 3] /= l; N2[i * 3 + 1] /= l; N2[i * 3 + 2] /= l; }
  parts.push({ name, meta: p, group: p.group || "body", half: !!p.half, pos: P2, idx: I2, vm: M2, nrm: N2, skin: S2, n: nv, from: M.length, budget });
  
}

// ---- occlusion on the middle meshes: every part, whole, as it sits at rest ----
const t0 = Date.now();
{
  // Parts shade one another only where they share an "ao" tag (limbs that move apart must not carry each other's shade).
  // (aoFrom lists the tags a part takes shade from; by default only its own.)
  const fromOf = (p) => (p.meta.aoFrom || [p.meta.ao || ""]), keyOf = (p) => fromOf(p).join("|") + (p.meta.aoSolo ? "!" + p.name : "");
  const tags = [...new Set(parts.map(keyOf))], tracers = {}; let nAll = 0;
  for (const tag of tags) {
    const all = [], me = parts.find((p) => keyOf(p) === tag), from = fromOf(me);
    for (const p of parts) if (from.includes(p.meta.ao || "") && !(me.meta.aoSolo && p !== me && p.meta.aoSolo)) for (const mirror of p.half && !(p.meta.aoSolo) ? [false, true] : [false]) for (let i = 0; i < p.idx.length; i += 3) {
      const a = p.idx[i], b = p.idx[i + (mirror ? 2 : 1)], c = p.idx[i + (mirror ? 1 : 2)], s = mirror ? -1 : 1;
      all.push(p.pos[a * 3] * s, p.pos[a * 3 + 1], p.pos[a * 3 + 2], p.pos[b * 3] * s, p.pos[b * 3 + 1], p.pos[b * 3 + 2], p.pos[c * 3] * s, p.pos[c * 3 + 1], p.pos[c * 3 + 2]);
    }
    nAll += all.length / 9; tracers[tag] = DO_AO ? makeTracer(new Float32Array(all)) : null;
  }
  const all = { length: nAll * 9 }, R = man.info.aoRadius || 45;
  const DIRS = []; for (let i = 0; i < RAYS; i++) { const u = (i + 0.5) / RAYS, v = (i * 0.6180339887) % 1, r = Math.sqrt(u), a = 6.283185307 * v; DIRS.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]); }
  for (const m of parts) {
    m.ao = new Float32Array(m.n).fill(1); if (!DO_AO) continue;
    const trace = tracers[keyOf(m)];
    // one normal a position: vertices that differ only in material share it
    const pk = new Map(), rep = new Uint32Array(m.n); for (let v = 0; v < m.n; v++) { const k = m.pos[v * 3] + "," + m.pos[v * 3 + 1] + "," + m.pos[v * 3 + 2]; let j = pk.get(k); if (j === undefined) { j = v; pk.set(k, j); } rep[v] = j; }
    const N = new Float32Array(m.n * 3);
    for (let i = 0; i < m.idx.length; i += 3) {
      const a = m.idx[i] * 3, b = m.idx[i + 1] * 3, c = m.idx[i + 2] * 3, P = m.pos;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const q of [a, b, c]) { const r = rep[q / 3] * 3; N[r] += nx; N[r + 1] += ny; N[r + 2] += nz; }
    }
    for (let v = 0; v < m.n; v++) {
      if (rep[v] !== v) continue;
      let nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2]; if (m.half && m.pos[v * 3] === 0) nx = 0;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      // a frame about the normal, turned by a per-vertex angle so neighbours do not share a pattern
      let tx = Math.abs(nx) < 0.8 ? 1 : 0, ty = tx ? 0 : 1, tz = 0; const d = tx * nx + ty * ny; tx -= nx * d; ty -= ny * d; tz -= nz * d; const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
      const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx, ang = (v * 2.399963) % 6.2831853, ca = Math.cos(ang), sa = Math.sin(ang);
      const ox = m.pos[v * 3] + nx * 0.06, oy = m.pos[v * 3 + 1] + ny * 0.06, oz = m.pos[v * 3 + 2] + nz * 0.06;
      let occ = 0;
      for (const dq of DIRS) {
        const lx = dq[0] * ca - dq[1] * sa, ly = dq[0] * sa + dq[1] * ca, lz = dq[2];
        const dx = tx * lx + bx * ly + nx * lz, dy = ty * lx + by * ly + ny * lz, dz = tz * lx + bz * ly + nz * lz;
        const t = trace(ox, oy, oz, dx || 1e-9, dy || 1e-9, dz || 1e-9, R, TMIN);
        if (t >= 0) { const f = 1 - t / R; occ += f * Math.sqrt(f); }
      }
      m.ao[v] = Math.max(0, 1 - occ / RAYS);
    }
    for (let v = 0; v < m.n; v++) m.ao[v] = m.ao[rep[v]];
  }
  if (DO_AO) console.log(`occlusion: ${all.length / 9} triangles as shade, ${parts.reduce((a, p) => a + p.n, 0)} points, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

// ---- stage 2: down to the budget, keeping points where the occlusion changes ----
function finish(p, budget, errCap) {
  const [I1, e1] = MS.simplifyWithAttributes(p.idx, p.pos, 3, p.ao, 1, [AOW], null, Math.max(12, budget), errCap, ["ErrorAbsolute"]);
  // weld across materials (one position, one point) and carry the material on the triangle
  const wkey = new Map(), wp = [], wa = [], wn = [], ws = [], wi = new Uint32Array(I1.length), tm = new Uint8Array(I1.length / 3), sm = p.meta.smooth ? 1 : 0;
  for (let i = 0; i < I1.length; i++) { const v = I1[i], k = p.pos[v * 3] + "," + p.pos[v * 3 + 1] + "," + p.pos[v * 3 + 2]; let j = wkey.get(k); if (j === undefined) { j = wp.length / 3; wkey.set(k, j); wp.push(p.pos[v * 3], p.pos[v * 3 + 1], p.pos[v * 3 + 2]); wa.push(p.ao[v]); wn.push(p.nrm[v * 3] * sm, p.nrm[v * 3 + 1] * sm, p.nrm[v * 3 + 2] * sm); if (p.skin) ws.push(p.skin[v * 4], p.skin[v * 4 + 1], p.skin[v * 4 + 2], 0); } wi[i] = j; if (i % 3 === 0) tm[i / 3] = p.vm[v]; }
  const keepI = [], keepM = [];
  for (let t = 0; t < tm.length; t++) { const a = wi[t * 3], b = wi[t * 3 + 1], c = wi[t * 3 + 2]; if (a === b || b === c || a === c) continue; keepI.push(a, b, c); keepM.push(tm[t]); }
  return { pos: wp, idx: keepI, tm: keepM, ao: wa, nrm: wn, skin: p.skin ? ws : null, err: e1 };
}
const LOD = man.info.lod || 0;          // a second, much lighter copy of the whole model (group "lod"), for when it is seen from across a street
for (const p of parts) {
  p.out = finish(p, p.budget, (p.meta.err || 0.4) * ERRK);
  if (LOD && p.meta.lod !== false) p.lod = finish(p, Math.round(p.budget * LOD / 3) * 3, (p.meta.err || 0.4) * 5);
  console.log(`${p.name.padEnd(12)} ${String(p.from).padStart(8)} -> ${String(p.idx.length / 3).padStart(6)} -> ${String(p.out.tm.length).padStart(6)} tris  ${String(p.out.pos.length / 3).padStart(6)} points  err ${p.out.err.toFixed(3)} mm${p.half ? "  (half)" : ""}${p.lod ? "   lod " + p.lod.tm.length : ""}`);
}

// ---- gather into groups ----
const groups = {};
const put = (gname, half, o) => {
  const g = groups[gname] || (groups[gname] = {}), k = half ? "half" : "full", m = g[k] || (g[k] = { pos: [], idx: [], tm: [], ao: [], nrm: [], skin: [] });
  const base = m.pos.length / 3; for (const v of o.pos) m.pos.push(v); for (const i of o.idx) m.idx.push(i + base); for (const t of o.tm) m.tm.push(t); for (const a of o.ao) m.ao.push(a); for (const v of o.nrm) m.nrm.push(v); if (o.skin) for (const v of o.skin) m.skin.push(v);
};
for (const p of parts) { put(p.group, p.half, p.out); if (p.lod && p.lod.tm.length) put("lod", p.half, p.lod); }
// order triangles by material, then triangles and points for locality
for (const gn in groups) for (const k of ["full", "half"]) {
  const m = groups[gn][k]; if (!m) continue;
  const nt = m.tm.length, ord = Array.from({ length: nt }, (_, i) => i).sort((a, b) => m.tm[a] - m.tm[b] || a - b);
  const I = new Uint32Array(nt * 3), tm = new Uint8Array(nt);
  ord.forEach((t, i) => { I[i * 3] = m.idx[t * 3]; I[i * 3 + 1] = m.idx[t * 3 + 1]; I[i * 3 + 2] = m.idx[t * 3 + 2]; tm[i] = m.tm[t]; });
  const runs = []; for (let i = 0; i < nt;) { let j = i; while (j < nt && tm[j] === tm[i]) j++; runs.push([tm[i], j - i]); i = j; }
  let o = 0; for (const [, n] of runs) {
    const sub = I.slice(o * 3, (o + n) * 3), [remap] = ME.reorderMesh(sub, true, true), inv = new Uint32Array(remap.length);   // reorderMesh also renumbers: undo that part
    for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) inv[remap[i]] = i;
    for (let i = 0; i < sub.length; i++) sub[i] = inv[sub[i]];
    I.set(sub, o * 3); o += n; }
  // point order = first use
  const nv = m.pos.length / 3, map = new Int32Array(nv).fill(-1), P = new Float32Array(nv * 3), AO = new Uint8Array(nv), NM = new Float32Array(nv * 3), SKN = m.skin.length ? new Uint8Array(nv * 4) : null; let c = 0;
  for (let i = 0; i < I.length; i++) { let j = map[I[i]]; if (j < 0) { j = map[I[i]] = c++; for (let q = 0; q < 3; q++) { P[j * 3 + q] = m.pos[I[i] * 3 + q]; NM[j * 3 + q] = m.nrm[I[i] * 3 + q]; } AO[j] = Math.round(255 * m.ao[I[i]]); if (SKN) for (let q = 0; q < 4; q++) SKN[j * 4 + q] = m.skin[I[i] * 4 + q]; } I[i] = j; }
  groups[gn][k] = { n: c, pos: P.slice(0, c * 3), idx: I, runs, ao: AO.slice(0, c), nrm: NM.some((v) => v !== 0) ? NM.slice(0, c * 3) : null, skin: SKN ? SKN.slice(0, c * 4) : null };
}

// ---- write ----
const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
const out = { model, info: man.info, groups: {} }; let tot = 0, totv = 0;
let lodT = 0;
for (const gn in groups) { out.groups[gn] = {}; for (const k of ["full", "half"]) { const m = groups[gn][k]; if (!m) continue; out.groups[gn][k] = { n: m.n, nt: m.idx.length / 3, runs: m.runs, pos: b64(m.pos), idx: b64(m.idx), ao: b64(m.ao), nrm: m.nrm ? b64(m.nrm) : undefined, skin: m.skin ? b64(m.skin) : undefined }; if (gn === "lod") lodT += m.idx.length / 3 * (k === "half" ? 2 : 1); else tot += m.idx.length / 3 * (k === "half" ? 2 : 1); totv += m.n; } }
if (lodT) console.log(`${model}: lod ${lodT} triangles`);
fs.mkdirSync(path.join(SHOTS, "baked"), { recursive: true });
fs.writeFileSync(path.join(SHOTS, "baked", model + ".json"), JSON.stringify(out));
console.log(`${model}: ${tot} triangles on screen, ${totv} stored vertices, groups: ${Object.keys(groups).join(", ")}`);

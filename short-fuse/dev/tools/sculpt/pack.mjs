#!/usr/bin/env node
// Pack every baked sculpt into the game's source: node pack.mjs [model ...]   (default: all in shots/sculpt/baked)
//   -> dev/src/27-meshdata.js
// Positions are stored as steps of Q millimetres from each mesh's own corner, as differences from the
// point before, low and high bytes apart; triangles as one byte each (see encodeTris).
// The lot is deflated and written as base64. src/26-meshload.js is the reader.
import fs from "fs"; import path from "path"; import zlib from "zlib"; import { fileURLToPath } from "url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), DEV = path.join(HERE, "..", ".."), BAKED = path.join(DEV, "shots", "sculpt", "baked");
const ORDER = ["kestrel", "halberd", "wasp", "pistol", "hammer", "longbow", "charge", "hand", "raider", "warden"];
let models = process.argv.slice(2);
if (!models.length) { const have = fs.readdirSync(BAKED).filter((f) => f.endsWith(".json") && !f.includes("+")).map((f) => f.slice(0, -5)); models = ORDER.filter((m) => have.includes(m)).concat(have.filter((m) => !ORDER.includes(m)).sort()); }
const Q = 0.04;
const dec = (s, T) => { const b = Buffer.from(s, "base64"), u = new Uint8Array(b); return new T(u.buffer, 0, u.byteLength / T.BYTES_PER_ELEMENT); };
const zz = (v) => (v < 0 ? -2 * v - 1 : 2 * v);
// Triangles. Almost every triangle shares an edge with one just before it and adds either the next new point or
// one seen a moment ago, so a triangle is one byte: which of the last 15 open edges it sits on, and which point
// completes it. Bytes: 0-14 = edge k + the next new point; 16 + 15k + j = edge k + recent point j (j = 14: the point
// follows in the second stream as "how far back from the newest"); 15 = no shared edge, three points follow.
function encodeTris(I) {
  const codes = [], extra = [], EF = [], VF = []; let next = 0;
  const putv = (v) => { while (v > 127) { extra.push((v & 127) | 128); v >>>= 7; } extra.push(v); };
  const pushE = (a, b) => { EF.unshift(a * 65536 + b); if (EF.length > 15) EF.pop(); }, pushV = (v) => { VF.unshift(v); if (VF.length > 14) VF.pop(); };
  for (let t = 0; t < I.length; t += 3) {
    let a = I[t], b = I[t + 1], c = I[t + 2], k = -1;
    for (let r = 0; r < 3; r++) { k = EF.indexOf(b * 65536 + a); if (k >= 0) break; const x = a; a = b; b = c; c = x; }
    if (k >= 0) {
      if (c === next) { codes.push(k); next++; pushV(c); }
      else { const j = VF.indexOf(c); if (j >= 0) codes.push(16 + k * 15 + j); else { if (c > next) throw new Error("points are not in first-use order"); codes.push(16 + k * 15 + 14); putv(next - c); pushV(c); } }
      pushE(b, c); pushE(c, a);
    } else {
      codes.push(15);
      for (const v of [a, b, c]) { if (v > next) throw new Error("points are not in first-use order"); putv(next - v); if (v === next) next++; pushV(v); }
      pushE(a, b); pushE(b, c); pushE(c, a);
    }
  }
  return [Uint8Array.from(codes), Uint8Array.from(extra)];
}
const chunks = [], meta = {}, info = {}; let raw = 0, tris = 0, verts = 0;
const push = (b) => { chunks.push(Buffer.from(b)); raw += b.length; };
for (const model of models) {
  const d = JSON.parse(fs.readFileSync(path.join(BAKED, model + ".json"), "utf8")); info[model] = d.info;
  for (const gn in d.groups) for (const k of ["full", "half"]) {
    const m = d.groups[gn][k]; if (!m) continue;
    const n = m.n, P = dec(m.pos, Float32Array), I = dec(m.idx, Uint32Array), A = dec(m.ao, Uint8Array), S = m.skin ? dec(m.skin, Uint8Array) : null; let xlen = 0;
    if (n > 65535) throw new Error(model + "." + gn + ": too many points for 16-bit triangles");
    const lo = [1e9, 1e9, 1e9]; for (let i = 0; i < n * 3; i++) lo[i % 3] = Math.min(lo[i % 3], P[i]);
    if (k === "half") lo[0] = 0;
    for (let c = 0; c < 3; c++) lo[c] = Math.floor(lo[c] / Q) * Q;
    for (let c = 0; c < 3; c++) {
      const l = new Uint8Array(n), h = new Uint8Array(n); let prev = 0;
      for (let i = 0; i < n; i++) { const q = Math.round((P[i * 3 + c] - lo[c]) / Q); if (q < 0 || q > 65535) throw new Error(model + "." + gn + ": out of range"); const dl = zz(((q - prev + 32768) & 65535) - 32768); prev = q; l[i] = dl & 255; h[i] = dl >> 8; }
      push(l); push(h);
    }
    { const a = new Uint8Array(n); let prev = 0; for (let i = 0; i < n; i++) { const v = A[i] >> 3; a[i] = (v - prev) & 255; prev = v; } push(a); }
    const NM = m.nrm ? dec(m.nrm, Float32Array) : null;
    if (NM) {                    // octahedral: fold the sphere onto a square
      const u = new Uint8Array(n), w = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        let x = NM[i * 3], y = NM[i * 3 + 1], z = NM[i * 3 + 2]; const l = Math.abs(x) + Math.abs(y) + Math.abs(z);
        if (l < 1e-6) { u[i] = 255; w[i] = 255; continue; }
        x /= l; y /= l; z /= l;
        if (z < 0) { const ax = (1 - Math.abs(y)) * (x < 0 ? -1 : 1), ay = (1 - Math.abs(x)) * (y < 0 ? -1 : 1); x = ax; y = ay; }
        u[i] = Math.round((x * 0.5 + 0.5) * 254); w[i] = Math.round((y * 0.5 + 0.5) * 254);
      }
      push(u); push(w);
    }
    if (S) for (let c = 0; c < 3; c++) { const a = new Uint8Array(n); let prev = 0; for (let i = 0; i < n; i++) { const v = S[i * 4 + c]; a[i] = c < 2 ? v : (v - prev) & 255; if (c === 2) prev = v; } push(a); }
    { const [codes, extra] = encodeTris(I); push(codes); push(extra); xlen = extra.length; }
    meta[model + "." + gn + (k === "half" ? "~" : "")] = [n, I.length / 3, +lo[0].toFixed(2), +lo[1].toFixed(2), +lo[2].toFixed(2), (S ? 1 : 0) + (NM ? 2 : 0), xlen, m.runs.flat()];
    tris += I.length / 3 * (k === "half" ? 2 : 1); verts += n;
  }
}
const all = Buffer.concat(chunks), def = zlib.deflateRawSync(all, { level: 9, memLevel: 9 }), b64 = def.toString("base64");
const js = `    // Sculpted models, packed. Generated by tools/sculpt/pack.mjs from the models in tools/sculpt/models; do not edit.
    // m: name -> [points, triangles, corner x, y, z (mm), 1 = skinned + 2 = carries normals, bytes in the triangles' second stream, [material, triangles, ...]]; a name ending in ~ is a right half to mirror.
    const SF_MESH = { q: ${Q}, len: ${all.length}, m: ${JSON.stringify(meta)},
      info: ${JSON.stringify(info)},
      b64: "${b64}" };
`;
fs.writeFileSync(path.join(DEV, "src", "27-meshdata.js"), js);
console.log(`${models.join(", ")}: ${tris} triangles, ${verts} stored points; ${all.length} bytes raw, ${def.length} deflated, ${js.length} in source (${(def.length / verts).toFixed(2)} bytes a point)`);

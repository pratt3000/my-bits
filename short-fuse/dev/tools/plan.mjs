// Top-down plan of the map from its colliders: floor height as brightness, walls dark,
// spawns, the site and zone names' boxes. node dev/tools/plan.mjs [out.png]
import { loadMap } from "./loadmap.mjs";
import { writePng } from "./png.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const M = loadMap();
const S = 12, B = M.bounds, W = Math.round((B.x1 - B.x0) * S), Hh = Math.round((B.z1 - B.z0) * S);
const px = new Uint8Array(W * Hh * 4);
const top = (x, z) => { let h = 0, wall = false; for (const c of M.colliders) { if (c.t === 0) { if (x >= c.x0 && x <= c.x1 && z >= c.z0 && z <= c.z1 && c.y0 < 1.9) { if (c.y1 > h) h = c.y1; } } else if (c.t === 1) { const d = Math.hypot(x - c.x, z - c.z); if (d >= c.r0 && d <= c.r1) h = Math.max(h, c.y1); } else if (c.t === 2) { if (Math.hypot(x - c.x, z - c.z) < c.r) h = Math.min(h, -0.15); } } return h; };
for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
  const x = B.x0 + (i + 0.5) / S, z = B.z0 + (j + 0.5) / S, h = top(x, z);
  let r, g, b;
  if (h > 4.5) { r = 38; g = 36; b = 40; } else if (h < 0) { r = 60; g = 110; b = 190; }
  else { const v = 215 - h * 28; r = v; g = v - h * 6; b = v - 14 - h * 10; }
  if ((Math.abs(x - Math.round(x)) < 0.5 / S && Math.round(x) % 5 === 0) || (Math.abs(z - Math.round(z)) < 0.5 / S && Math.round(z) % 5 === 0)) { r *= 0.82; g *= 0.82; b *= 0.82; }
  if (Math.abs(x) < 0.6 / S || Math.abs(z) < 0.6 / S) { r = 200; g = 60; b = 60; }
  const s = M.site; if (x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1) { r = r * 0.7 + 60; g = g * 0.7 + 10; b = b * 0.7; }
  const o = (j * W + i) * 4; px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
}
const dot = (x, z, col, rad = 4) => { const ci = Math.round((x - B.x0) * S), cj = Math.round((z - B.z0) * S); for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) if (i * i + j * j <= rad * rad) { const a = ci + i, c = cj + j; if (a >= 0 && c >= 0 && a < W && c < Hh) { const o = (c * W + a) * 4; px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; } } };
for (const p of M.spawns.R) dot(p.x, p.z, [255, 150, 30]);
for (const p of M.spawns.W) dot(p.x, p.z, [40, 90, 255]);
const out = process.argv[2] || path.join(here, "../shots/plan.png");
writePng(out, W, Hh, px);
console.log(JSON.stringify({ tris: M.tris, verts: M.verts, lm: M.lm, colliders: M.colliders.length, props: M.props.length, mats: Object.keys(M.geo).map(k => k + ":" + M.geo[k].idx.length / 3) }));
console.log("plan ->", out, W + "x" + Hh, "(12 px per metre, grid every 5 m, north is up)");

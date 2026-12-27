// Area of upward faces at a given height, per material, and their winding (for debugging the clipper).
import { loadMap } from "./loadmap.mjs";
const M = loadMap(), Y = Number(process.argv[2] || 3);
for (const name of Object.keys(M.geo)) {
  const g = M.geo[name]; let up = 0, down = 0, n = 0;
  for (let i = 0; i < g.idx.length; i += 3) {
    const a = g.idx[i], b = g.idx[i + 1], c = g.idx[i + 2];
    if (Math.abs(g.pos[a * 3 + 1] - Y) > 1e-3 || Math.abs(g.pos[b * 3 + 1] - Y) > 1e-3 || Math.abs(g.pos[c * 3 + 1] - Y) > 1e-3) continue;
    const e1x = g.pos[b * 3] - g.pos[a * 3], e1z = g.pos[b * 3 + 2] - g.pos[a * 3 + 2], e2x = g.pos[c * 3] - g.pos[a * 3], e2z = g.pos[c * 3 + 2] - g.pos[a * 3 + 2];
    const ny = e1z * e2x - e1x * e2z;      // y of e1 x e2
    if (ny > 0) up += ny / 2; else down += -ny / 2; n++;
  }
  if (n) console.log(name, "tris", n, "area facing up", up.toFixed(1), "facing down", down.toFixed(1));
}

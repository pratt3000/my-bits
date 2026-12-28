// Vertex and triangle counts of the built models: what a per-vertex bake would cost.
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" }, {});
  const r = await c.eval(() => {
    const A = window.__ctx.__test.api, out = {}; const n = (g) => g ? [g.attributes.position.count, (g.index ? g.index.count : g.attributes.position.count) / 3] : [0, 0];
    for (const id of Object.keys(A.vm.guns)) { const G = A.vm.guns[id]; out["vm." + id] = { body: n(G.body.geometry), mag: n(G.mag.geometry), bolt: n(G.bolt.geometry), hr: n(G.hr.geometry), hl: n(G.hl.geometry) }; }
    out.chars = (A.chars.geoSets || []).map((s) => Array.isArray(s) ? s.map(n) : n(s));
    out.charKeys = Object.keys(A.chars);
    out.props = {}; for (const k of Object.keys(A.world.props)) out.props[k] = n(A.world.props[k].geometry);
    out.world = {}; for (const k of Object.keys(A.world.meshes)) out.world[k] = n(A.world.meshes[k].geometry);
    return out;
  });
  console.log(JSON.stringify(r, null, 0).replace(/\},/g, "},\n"));
} finally { await browser.close(); srv.close(); }

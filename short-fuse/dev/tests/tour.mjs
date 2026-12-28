// Look-dev pictures: put the player at named viewpoints and save a frame of each.
//   node tests/tour.mjs [tag] [view,view,...]      env: SCALE=2 for sharp frames, HUD=1 to keep the HUD
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
export const VIEWS = {
  spawn: [-3, 23.5, 0.25, 0.02], plaza: [14, 24, 0.9, 0.05], long: [21.5, 14, 0.0, 0.03], longmid: [22.5, 2, 0.15, 0.06], arch: [22.5, -7.5, 0.85, 0.05], archin: [14.5, -12.5, 1.57, 0.0],
  store: [5, 13.5, 0.05, 0.03], storeE: [12, 9, 0.35, 0.02], loading: [4, -3.2, 0.0, 0.0], yard: [6, -7, 0.1, -0.08], site: [9, -14, 0.25, -0.05], vats: [-5, -9, -0.9, -0.2],
  alley: [-16, 13, 0.0, 0.05], steps: [-16, 0, 0.0, 0.2], terrace: [-10, -15, -1.57, -0.2, 3], terrace2: [-20, -20, -1.9, -0.05, 3], lane: [-20, -28, -1.57, 0.02], backdoor: [-6, -25.5, -1.57, -0.02], well: [-8.5, 9.5, 2.3, 0.05], cut: [14.5, 4.8, -1.57, 0.02],
};
// Ad-hoc views: VIEW="name:x,z,yaw,pitch[,y];name2:..."
for (const v of (process.env.VIEW || "").split(";")) if (v) { const [n, r] = v.split(":"); VIEWS[n] = r.split(",").map(Number); }
if (process.argv[1] && process.argv[1].endsWith("tour.mjs")) await main();
async function main() {
const tag = process.argv[2] || "tour";
const want = (process.argv[3] || Object.keys(VIEWS).join(",")).split(",");
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: "none", phone: process.env.PHONE || "iphone-17-pro", dpr: String(scale), flags: process.env.FLAGS || "" }, { scale });
  await c.eval(() => { window.__ctx.__test.noRender = true; window.__ctx.__test.noBots = true; window.__ctx.__test.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  if (process.env.DEBUG) await c.eval((d) => { window.__ctx.__test.api.U.uDebug.value = d; }, Number(process.env.DEBUG));
  await c.eval((hud) => { const T = window.__ctx.__test, A = T.api; T.clean = !hud; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; }, !!process.env.HUD);
  for (const name of want) {
    const v = VIEWS[name]; if (!v) { console.log("no view", name); continue; }
    await c.eval(([x, z, yaw, pitch, y]) => { const T = window.__ctx.__test, A = T.api, e = A.ents[A.mySlot]; A.placeAt(e, y === undefined || y === null ? { x, z, yaw } : { x, z, yaw, y }); e.pitch = pitch; e.drawT = 0; T.noRender = true; }, v);
    await c.step(16.67, 20);
    await c.eval(() => { window.__ctx.__test.noRender = false; });
    await c.step(16.67, 2);
    await c.shot(tag + "-" + name);
  }
  const info = await c.eval(() => { const r = window.__ctx.__test.api.renderer.info; return { calls: r.render.calls, tris: r.render.triangles, geo: r.memory.geometries, tex: r.memory.textures }; });
  console.log("saved", want.length, "views to", SHOTS, JSON.stringify(info));
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 5), null, 1));
} finally { await browser.close(); srv.close(); }
}

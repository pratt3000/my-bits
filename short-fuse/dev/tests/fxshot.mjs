// Effects check: shots into a wall, a vat and a person, then the charge going off, a frame at a time.
//   node tests/fxshot.mjs [tag]    env: SCALE
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
const tag = process.argv[2] || "fx";
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: "none", dpr: String(scale) }, { scale });
  await c.eval(() => { window.__ctx.__test.noRender = true; window.__ctx.__test.noBots = true; window.__ctx.__test.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(() => {
    const T = window.__ctx.__test, A = T.api; T.clean = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99;
    const e = A.ents[A.mySlot]; A.placeAt(e, { x: 6, z: -7, yaw: 0.1 }); e.pitch = -0.12; e.prim = "kestrel"; e.ammo.kestrel = [30, 90]; e.cur = "kestrel"; e.drawT = 0;
    const v = A.ents[2]; A.placeAt(v, { x: 5.2, z: -13, yaw: Math.PI }); v.alive = true; const o = A.ents[3]; A.placeAt(o, { x: -20, z: -28, yaw: 0 }); const m = A.ents[1]; A.placeAt(m, { x: 8.6, z: -11.5, yaw: 0.3 });
  });
  await c.step(16.67, 20);
  const fire = (n) => c.eval((n) => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; for (let i = 0; i < n; i++) { e.fireCd = 0; A.fireShot(e, true); } }, n);
  await c.eval(() => { window.__ctx.__test.noRender = false; });
  await fire(1); await c.step(16.67, 1); await c.shot(tag + "-0-fire");
  await fire(1); await c.step(16.67, 3); await c.shot(tag + "-1-after");
  // at the red vat in front, and at the wall beyond
  await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; e.pitch = -0.5; e.recX = e.recY = 0; });
  await fire(1); await c.step(16.67, 4); await c.shot(tag + "-2-vat");
  // the other side shoots back
  await c.eval(() => { const A = window.__ctx.__test.api, v = A.ents[2], e = A.ents[A.mySlot]; e.pitch = -0.05; v.cur = "halberd"; v.prim = "halberd"; v.ammo.halberd = [30, 90]; v.yaw = Math.atan2(-(e.x - v.x), -(e.z - v.z)); A.fireShot(v, true); });
  await c.step(16.67, 1); await c.shot(tag + "-3-enemy");
  // the charge
  await c.eval(() => { const A = window.__ctx.__test.api; A.hostEmit("bomb", { st: "planted", c: -1, x: 7, y: 0, z: -19, by: 0, at: Math.round(A.now() * 1000), boom: Math.round((A.now() + 30) * 1000) }); });
  await c.step(16.67, 30); await c.shot(tag + "-4-planted");
  await c.eval(() => { const A = window.__ctx.__test.api; A.hostEmit("bomb", { st: "exploded", c: -1, x: 7, y: 0, z: -19 }); });
  let i = 5;
  for (const n of [2, 10, 30, 80, 140]) { await c.step(16.67, n); await c.shot(tag + "-" + (i++) + "-boom"); }
  const info = await c.eval(() => { const r = window.__ctx.__test.api.renderer.info; return { calls: r.render.calls, tris: r.render.triangles }; });
  console.log("saved", JSON.stringify(info));
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 6), null, 1));
} finally { await browser.close(); srv.close(); }

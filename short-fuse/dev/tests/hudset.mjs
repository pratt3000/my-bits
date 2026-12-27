// The HUD in its main states, one frame each, for a quick look after layout changes.   node tests/hudset.mjs [tag]   env: SCALE, PHONE
import { startServer, launch, openClient } from "./lib.mjs";
const tag = process.argv[2] || "hud";
const scale = Number(process.env.SCALE || 1);
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none", phone: process.env.PHONE || "iphone-17-pro", dpr: String(scale) }, { scale });
  await c.eval(() => { const T = window.__ctx.__test; T.fastEye = true; T.noBots = true; });
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 30); await c.shot(tag + "-1-buy");
  await c.eval(() => { window.__ctx.__test.api.openBuy(false); }); await c.step(16.67, 20); await c.shot(tag + "-2-freeze");
  const put = (slot, x, z, yaw, o) => c.eval(([slot, x, z, yaw, o]) => { const A = window.__ctx.__test.api, e = A.ents[slot]; A.placeAt(e, { x, z, yaw }); e.alive = true; e.drawT = 0; if (o && o.gun) { const w = A.WEAPONS[o.gun]; if (w.slot === 0) e.prim = o.gun; else e.sec = o.gun; e.ammo[o.gun] = [w.mag, w.reserve]; e.cur = o.gun; } if (o && o.pitch) e.pitch = o.pitch; if (o && o.armor) e.armor = o.armor; }, [slot, x, z, yaw, o || null]);
  await c.eval(() => { const A = window.__ctx.__test.api; A.G.phase = "live"; A.G.phaseEnd = A.now() + 66; A.G.liveAt = A.now() - 14; A.settings.autoFire = false; A.settings.seenHints = 0; });
  await put(0, 21.5, 14, 0, { gun: "kestrel", pitch: 0.03, armor: 100 }); await put(1, 22.8, 9, 0.1, { gun: "kestrel" }); await put(2, 21, -9, Math.PI, { gun: "halberd" }); await put(3, -20, -28, 0);
  await c.step(16.67, 330); await c.shot(tag + "-3-live-far");
  await put(0, 6, -9.5, 0.2, { gun: "kestrel", pitch: -0.1, armor: 100 }); await c.step(16.67, 30);
  await c.eval(() => { const A = window.__ctx.__test.api; A.bus.emit("kill", { v: 2, by: 1, w: 3, hs: 1, vd: 1, kk: 1, km: 1100, as: -1, x: 0, z: 0 }); A.bus.emit("dmg", { v: 0, hp: 64, ar: 80, by: 3, d: 36 }); A.ents[0].hp = 64; A.ents[2].alive = true; });
  await c.step(16.67, 6); await c.shot(tag + "-4-near-site");
  await put(0, 8, 0, Math.PI, { gun: "longbow", pitch: 0 }); await c.eval(() => { window.__ctx.__test.api.ents[0].scoped = true; }); await c.step(16.67, 30); await c.shot(tag + "-5-scoped-away");
  await c.eval(() => { const A = window.__ctx.__test.api; A.ents[0].scoped = false; A.hostEndRound(1, "elim"); }); await c.step(16.67, 30); await c.shot(tag + "-6-round-end");
  await c.eval(() => { const A = window.__ctx.__test.api; A.G.score = [4, 3]; A.ents.forEach((e, i) => { e.k = [7, 4, 5, 6][i]; e.d = [5, 6, 6, 5][i]; }); A.hostEmit("over", { pair: 0, sc: [5, 3], next: Math.round((A.now() + 9) * 1000), rows: [] }); });
  await c.step(16.67, 40); await c.shot(tag + "-7-result");
  console.log("errors", JSON.stringify((await c.errors()).slice(0, 4)));
} finally { await browser.close(); srv.close(); }

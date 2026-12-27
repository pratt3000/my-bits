// The frame set for a critique: every screen and a spread of moments, sharp.   node tests/critset.mjs [dir]   env: SCALE (default 2)
import fs from "node:fs";
import path from "node:path";
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
import { VIEWS } from "./tour.mjs";
const dir = process.argv[2] || "crit"; fs.mkdirSync(path.join(SHOTS, dir), { recursive: true });
const scale = Number(process.env.SCALE || 2);
const srv = await startServer(), browser = await launch();
const shot = (c, name) => c.shot(dir + "/" + name);
try {
  // 1. Title.
  let c = await openClient(browser, srv.base, { room: "none", dpr: String(scale) }, { scale });
  await c.eval(() => { window.__ctx.__test.fastEye = true; });
  await c.step(16.67, 90); await shot(c, "01-title");
  // 2. First round: freeze time with the buy menu, then the HUD at the go.
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 30); await shot(c, "02-freeze-buy");
  await c.eval(() => { const A = window.__ctx.__test.api; A.openBuy(false); window.__ctx.__test.noBots = true; }); await c.step(16.67, 6); await shot(c, "03-freeze-hud");
  // 3. Play views, each with a different weapon and somebody in sight.
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; A.G.phase = "live"; A.G.phaseEnd = A.now() + 75; A.G.liveAt = A.now() - 20; A.settings.autoFire = false; A.settings.seenHints = 255; });
  const put = (slot, x, z, yaw, o) => c.eval(([slot, x, z, yaw, o]) => { const A = window.__ctx.__test.api, e = A.ents[slot]; A.placeAt(e, o && o.y !== undefined ? { x, z, yaw, y: o.y } : { x, z, yaw }); e.alive = true; e.hp = (o && o.hp) || 100; e.drawT = 0; if (o && o.gun) { const w = A.WEAPONS[o.gun]; if (w.slot === 0) e.prim = o.gun; else e.sec = o.gun; e.ammo[o.gun] = [o.ammo === undefined ? w.mag : o.ammo, w.reserve]; e.cur = o.gun; } if (o && o.crouch) { e.crouch = 1; e.crouchAmt = 1; } if (o && o.pitch) e.pitch = o.pitch; }, [slot, x, z, yaw, o || null]);
  const away = async () => { for (const s of [1, 2, 3]) await put(s, -22 + s, -30, 0); };
  const view = async (name, n, gun, extra) => { const v = VIEWS[name]; await away(); await put(0, v[0], v[1], v[2], { gun, pitch: v[3], y: v[4] === undefined ? undefined : v[4] }); if (extra) await extra(); await c.step(16.67, 40); await shot(c, n); };
  await view("long", "04-long-rifle", "kestrel", async () => { await put(1, 22.6, 9.5, 0.1, { gun: "kestrel" }); await put(2, 21, -9, Math.PI, { gun: "halberd" }); });
  await view("longmid", "05-longmid-smg", "wasp", async () => { await put(2, 20.5, -6, Math.PI - 0.2, { gun: "halberd", crouch: 1 }); });
  await view("yard", "06-yard-pistol", "pistol", async () => { await put(2, 7.5, -17, Math.PI, { gun: "halberd" }); await put(3, 1.5, -20, Math.PI - 0.5, { gun: "longbow" }); });
  await view("site", "07-site-sniper", "longbow");
  await view("store", "08-store-rifle", "kestrel", async () => { await put(1, 6.5, 9.5, 0.2, { gun: "pistol" }); });
  await view("alley", "09-alley-heavy-pistol", "hammer", async () => { await put(2, -16, 2, Math.PI, { gun: "halberd" }); });
  await view("terrace", "10-terrace-rifle", "kestrel");
  await view("plaza", "11-plaza-pistol", "pistol", async () => { await put(1, 12, 20, 2.2, { gun: "kestrel" }); });
  await view("cut", "12-cut-rifle", "kestrel");
  await view("steps", "13-steps-smg", "wasp");
  // 4. As a Warden: the other side's hands and rifle, a hurt screen, low ammunition.
  await c.eval(() => { const A = window.__ctx.__test.api; A.G.sideA = 1; for (const e of A.ents) e.team = e.pair === 0 ? 1 : 0; });
  await view("vats", "14-warden-vats", "halberd", async () => { await put(0, -5, -9, -0.9, { gun: "halberd", ammo: 5, hp: 27, pitch: -0.2 }); await put(2, 3, -14, 0.9, { gun: "kestrel" }); await c.eval(() => { const A = window.__ctx.__test.api; A.bus.emit("dmg", { v: 0, hp: 27, ar: 0, by: 2, d: 30 }); }); });
  await c.eval(() => { const A = window.__ctx.__test.api; A.G.sideA = 0; for (const e of A.ents) e.team = e.pair === 0 ? 0 : 1; });
  // 5. Shooting: the flash, the tracer and the hit; then a reload half-way.
  await view("long", "15-fire", "kestrel", async () => { await put(2, 21.2, 4, Math.PI, { gun: "halberd" }); });
  await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[0]; e.fireCd = 0; A.fireShot(e, true); }); await c.step(16.67, 1); await shot(c, "15-fire");
  await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[0]; e.fireCd = 0; A.fireShot(e, true); }); await c.step(16.67, 3); await shot(c, "16-after-shots");
  await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[0]; e.ammo.kestrel = [4, 90]; e.reloadT = A.WEAPONS.kestrel.reload * 0.62; }); await c.step(16.67, 1); await shot(c, "17-reload");
  await view("site", "18-scoped", "longbow", async () => { await put(2, 9, -22, Math.PI, { gun: "halberd" }); await c.eval(() => { window.__ctx.__test.api.ents[0].scoped = true; }); });
  // 6. The charge: planted, then going off, four moments.
  await view("yard", "19-planted", "kestrel", async () => { await c.eval(() => { const A = window.__ctx.__test.api; A.hostEmit("bomb", { st: "planted", c: -1, x: 6.5, y: 0, z: -12.5, by: 0, at: Math.round(A.now() * 1000), boom: Math.round((A.now() + 30) * 1000) }); }); });
  await c.eval(() => { const A = window.__ctx.__test.api; A.hostEmit("bomb", { st: "exploded", c: -1, x: 6.5, y: 0, z: -12.5 }); });
  let i = 20; for (const n of [2, 12, 40, 110]) { await c.step(16.67, n); await shot(c, (i++) + "-explosion"); }
  // 7. People, close: both sides, standing, crouched, and down.
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; T.clean = true; T.thirdPerson = true; A.G.phase = "live"; A.G.bomb.st = "none";
    T.cam = { x: 21.5, y: 1.45, z: 2.0, tx: 21.5, ty: 1.0, tz: 6, fov: 46 }; });
  await put(0, 20.3, 6.2, 0.2, { gun: "kestrel" }); await put(1, 21.1, 6.5, 0.05, { gun: "pistol", crouch: 1 }); await put(2, 21.95, 6.3, -0.05, { gun: "halberd" }); await put(3, 22.8, 6.6, -0.25, { gun: "longbow", pitch: 0.3 });
  await c.step(16.67, 30); await shot(c, "24-people");
  await c.eval(() => { const T = window.__ctx.__test; T.cam = { x: 20.7, y: 1.5, z: 4.3, tx: 20.7, ty: 1.25, tz: 6.3, fov: 40 }; }); await c.step(16.67, 4); await shot(c, "25-people-close");
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; T.cam = { x: 21.5, y: 2.6, z: 3.4, tx: 21.4, ty: 0.3, tz: 6.2, fov: 50 }; A.ents[1].alive = false; A.ents[1].dieT = 0.3; A.ents[3].alive = false; A.ents[3].dieT = 2; }); await c.step(16.67, 2); await shot(c, "26-down");
  const errs = await c.errors(); console.log("set 1 errors", JSON.stringify(errs.slice(0, 4)));
  await c.page.close();
  // 8. The result screen of a real, bot-played match.
  c = await openClient(browser, srv.base, { room: "none", dpr: String(scale) }, { scale });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.fastEye = true; T.autoplay = true; });
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 4);
  await c.eval(() => { const A = window.__ctx.__test.api; A.botReset(A.ents[A.mySlot]); A.openBuy(false); });
  let endShot = false;
  for (let k = 0; k < 900; k++) { await c.step(16.67, 60); const ph = await c.eval(() => window.__ctx.__test.api.G.phase); if (ph === "end" && !endShot) { endShot = true; await c.eval(() => { window.__ctx.__test.noRender = false; }); await c.step(16.67, 20); await shot(c, "27-round-end"); await c.eval(() => { window.__ctx.__test.noRender = true; }); } if (ph === "over") break; }
  await c.eval(() => { window.__ctx.__test.noRender = false; }); await c.step(16.67, 30); await shot(c, "28-match-result");
  console.log("set 2 errors", JSON.stringify((await c.errors()).slice(0, 4)));
} finally { await browser.close(); srv.close(); }

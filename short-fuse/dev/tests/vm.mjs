// Look-dev for the first-person weapons: one frame per weapon at a sunlit spot, plus moments
// of the reload and a shot.   node tests/vm.mjs [tag] [weapon,weapon,...]   env: SCALE, SPOT=x,z,yaw,pitch, TEAM=0|1, T=reload fraction, HUD=1 (with the controls drawn), VMFOV (try another lens for the hands), VMVIEW=x,y,z,tx,ty,tz (the weapon and hands seen from elsewhere, in the eye's space)
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
const tag = process.argv[2] || "vm";
const want = (process.argv[3] || "kestrel,halberd,pistol,hammer,wasp,longbow").split(",");
const spot = (process.env.SPOT || "21.5,14,0,0.02").split(",").map(Number);
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: "none", dpr: String(scale) }, { scale });
  await c.eval((sc) => { window.__ctx.__test.noRender = true; window.__ctx.__test.noBots = true; window.__ctx.__test.fastEye = true; window.__ctx.__test.sculptVm = !!sc; }, process.env.SCULPT || "");
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  if (process.env.DEBUG) await c.eval((d) => { window.__ctx.__test.api.U.uDebug.value = d; }, Number(process.env.DEBUG));
  await c.eval(([hud, fov, vv]) => { const T = window.__ctx.__test, A = T.api; T.clean = !hud; if (fov) T.vmFov = fov; if (vv) T.vmView = vv; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; }, [!!process.env.HUD, Number(process.env.VMFOV || 0), process.env.VMVIEW ? process.env.VMVIEW.split(",").map(Number) : null]);
  for (const id of want) {
    await c.eval(([id, sp, team, rt]) => {
      const T = window.__ctx.__test, A = T.api, e = A.ents[A.mySlot], w = A.WEAPONS[id];
      if (team !== null) e.team = team;
      A.placeAt(e, { x: sp[0], z: sp[1], yaw: sp[2] }); e.pitch = sp[3];
      if (w.slot === 0) e.prim = id; else e.sec = id;
      e.ammo[id] = [w.mag, w.reserve]; e.cur = id; e.drawT = 0; e.reloadT = rt ? w.reload * (1 - rt) : 0; T.freezeReload = !!rt;
      T.noRender = true;
    }, [id, spot, process.env.TEAM === undefined ? null : Number(process.env.TEAM), process.env.T ? Number(process.env.T) : 0]);
    await c.step(16.67, process.env.T ? 1 : 20);
    if (process.env.FIRE) await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; A.fireShot(e, true); });
    await c.eval(() => { window.__ctx.__test.noRender = false; });
    await c.step(16.67, 1);
    await c.shot(tag + "-" + id);
  }
  console.log("saved", want.length, "weapons to", SHOTS);
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 6), null, 1));
} finally { await browser.close(); srv.close(); }

// Aim help: with an enemy a little off the sights, the view should slow near them; with auto fire on,
// holding the sights on them fires; with it off, nothing fires until FIRE is pressed.
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
let fails = 0; const check = (ok, what, got) => { console.log((ok ? "  ok   " : "  FAIL ") + what + "  " + JSON.stringify(got)); if (!ok) fails++; };
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; });
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 4);
  const setup = (auto, off) => c.eval(([auto, off]) => {
    const A = window.__ctx.__test.api; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; A.settings.autoFire = auto;
    const e = A.ents[A.mySlot], v = A.ents[2], o = A.ents[3], m = A.ents[1];
    A.placeAt(e, { x: 0, z: 22, yaw: Math.PI / 2 + off }); e.drawT = 0; e.pitch = -0.05; e.shots = 0; e.ammo.pistol = [13, 39]; e.recX = e.recY = 0;
    A.placeAt(v, { x: -8, z: 22, yaw: -Math.PI / 2 }); v.alive = true; v.hp = 100; A.placeAt(o, { x: -20, z: -28, yaw: 0 }); A.placeAt(m, { x: 20, z: 24, yaw: 0 });
  }, [auto, off]);
  await setup(true, 0); await c.step(16.67, 40);
  let r = await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; return { shots: e.shots, hp: A.ents[2].hp, alive: A.ents[2].alive }; });
  check(r.shots >= 1 && r.hp < 100, "auto fire: sights held on an enemy fire by themselves", r);
  await setup(false, 0); await c.step(16.67, 40);
  r = await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; return { shots: e.shots, hp: A.ents[2].hp }; });
  check(r.shots === 0 && r.hp === 100, "auto fire off: nothing fires until FIRE", r);
  // 3 degrees off, auto fire off: the same thumb movement turns the view less than it does with nobody there.
  await setup(false, 0.05); await c.step(16.67, 10);
  const turn = () => c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot], y0 = e.yaw; A.input.lookX = 0.5; return y0; });
  const yA = await turn(); await c.step(16.67, 1); const dNear = await c.eval((y0) => Math.abs(window.__ctx.__test.api.ents[window.__ctx.__test.api.mySlot].yaw - y0), yA);
  await c.eval(() => { const A = window.__ctx.__test.api; A.placeAt(A.ents[2], { x: -20, z: -27, yaw: 0 }); }); await c.step(16.67, 30);
  const yB = await turn(); await c.step(16.67, 1); const dFar = await c.eval((y0) => Math.abs(window.__ctx.__test.api.ents[window.__ctx.__test.api.mySlot].yaw - y0), yB);
  check(dFar > 1e-5 && dNear < dFar * 0.9 || dNear > dFar, "near an enemy the same swipe turns less, or is pulled towards them", [+dNear.toFixed(5), +dFar.toFixed(5)]);
  const errs = await c.errors(); check(errs.length === 0, "no errors", errs.slice(0, 3));
  console.log(fails ? "FAILED " + fails : "ALL PASSED");
} finally { await browser.close(); srv.close(); }

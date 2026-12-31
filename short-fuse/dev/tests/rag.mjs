// The fall, by numbers: bodies are shot or thrown in several ways and their points are followed until they come to
// rest. Checks that nothing blows up, sinks through the ground, leaves through a wall, or keeps twitching.
//   node tests/rag.mjs
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
// [name, where the body stands, yaw, what hits it]
const CASES = [
  ["shot from the front", [21.5, 6], 0, { from: [21.5, -6, 0] }],
  ["headshot from behind", [21.5, 6], 0, { from: [21.5, 14, 1] }],
  ["shot from its left", [21.5, 6], 0, { from: [10, 6, 0] }],
  ["charge at 1.5 m", [6, -20], 0, { bomb: [6, -18.5] }],
  ["charge at 5 m", [6, -20], 0, { bomb: [6, -15] }],
  ["charge at 10 m", [6, -22], 0, { bomb: [6, -12] }],
  ["shot while backed against a wall", [-5, 16.9], Math.PI, { from: [-5, 25, 0] }],
  ["shot at a run", [-6, 18], -Math.PI / 2, { from: [10, 18, 0], run: [5.4, 0] }],
];
let bad = 0;
try {
  const c = await openClient(browser, srv.base, { room: "none", dpr: "1" }, { scale: 1 });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; T.clean = true; T.thirdPerson = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; });
  for (const [name, at, yaw, how] of CASES) {
    await c.eval(([at, yaw, how]) => {
      const T = window.__ctx.__test, A = T.api, e = A.ents[2];
      A.ents.forEach((o, i) => { if (i !== 2) A.placeAt(o, { x: -20 + i, z: -28, yaw: 0 }); });
      A.placeAt(e, { x: at[0], z: at[1], yaw }); e.alive = true; e.hp = 100; e.dieT = 0; e.cur = "halberd"; T.charVel = how.run || null;
    }, [at, yaw, how]);
    await c.step(16.67, 20);
    await c.eval((how) => {
      const T = window.__ctx.__test, A = T.api, e = A.ents[2], ch = A.chars[2];
      if (how.bomb) { A.G.bomb.st = "exploded"; A.G.bomb.x = how.bomb[0]; A.G.bomb.z = how.bomb[1]; ch.hit = { by: -1, hs: 0, w: "" }; }
      else { A.G.bomb.st = "carried"; ch.hit = { by: -2, hs: how.from[2] | 0, w: "", from: how.from }; }
      e.alive = false; e.hp = 0; e.dieT = 0; T.charVel = null;
    }, how);
    let top = 0, far = 0, low = 9, nan = false, rest = -1, last = null;
    for (let f = 0; f < 225; f++) {
      await c.step(16.67, 1);
      const r = await c.eval(() => { const A = window.__ctx.__test.api, R = A.chars[2].rag, P = Array.from(R.P), e = A.ents[2]; return { P, sleep: R.sleep, x: e.x, z: e.z, y: e.y }; });
      for (let i = 0; i < 16; i++) { const x = r.P[i * 3], y = r.P[i * 3 + 1], z = r.P[i * 3 + 2]; if (!isFinite(x + y + z)) nan = true; top = Math.max(top, y - r.y); low = Math.min(low, y - r.y); far = Math.max(far, Math.hypot(x - r.x, z - r.z)); }
      if (r.sleep && rest < 0) rest = f / 60;
      last = r;
    }
    // at rest: how far the hips ended from where the body stood, and how high the highest point is
    const hx = (last.P[0] + last.P[3]) / 2, hz = (last.P[2] + last.P[5]) / 2; let high = 0; for (let i = 0; i < 16; i++) high = Math.max(high, last.P[i * 3 + 1] - last.y);
    const ok = !nan && low > -0.02 && top < 3.2 && far < 9 && rest >= 0 && high < 0.75;
    if (!ok) bad++;
    console.log(`${ok ? "  ok  " : "  BAD "} ${name.padEnd(34)} at rest after ${rest < 0 ? "never" : rest.toFixed(2) + " s"}, hips moved ${Math.hypot(hx - last.x, hz - last.z).toFixed(2)} m, highest point in flight ${top.toFixed(2)} m, at rest ${high.toFixed(2)} m, lowest ${low.toFixed(3)} m, furthest point ${far.toFixed(2)} m${nan ? "  NOT A NUMBER" : ""}`);
  }
  const errs = await c.errors(); console.log("errors", JSON.stringify(errs.slice(0, 4)));
  console.log(bad ? bad + " BAD" : "ALL PASSED");
} finally { await browser.close(); srv.close(); }

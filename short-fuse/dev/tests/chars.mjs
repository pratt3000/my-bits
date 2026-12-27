// Look-dev for the people: four of them posed in a row, seen from a free camera.
//   node tests/chars.mjs [tag] [cam "x,y,z,tx,ty,tz[,fov]"]    env: SCALE, POSE=idle|run|mix|dead, AT=x,z (where the row stands), PHASE
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
const tag = process.argv[2] || "ch";
const at = (process.env.AT || "21.5,6").split(",").map(Number);
const cam = (process.argv[3] || `${at[0]},1.45,${at[1] - 3.4},${at[0]},1.0,${at[1]},50`).split(",").map(Number);
const pose = process.env.POSE || "mix";
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: "none", dpr: String(scale) }, { scale });
  await c.eval(() => { window.__ctx.__test.noRender = true; window.__ctx.__test.noBots = true; window.__ctx.__test.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(([at, cam, pose, phase, yaw0]) => {
    const T = window.__ctx.__test, A = T.api;
    T.clean = true; T.thirdPerson = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99;
    T.cam = { x: cam[0], y: cam[1], z: cam[2], tx: cam[3], ty: cam[4], tz: cam[5], fov: cam[6] || 50 };
    const guns = ["kestrel", "pistol", "halberd", "longbow"];
    A.ents.forEach((e, i) => {
      A.placeAt(e, { x: at[0] - 1.35 + i * 0.9, z: at[1] + (i % 2) * 0.25, yaw: yaw0 + (i - 1.5) * -0.25 });      // facing north, where the camera stands, unless YAW says otherwise
      const id = guns[i], w = A.WEAPONS[id]; if (w.slot === 0) e.prim = id; else e.sec = id; e.ammo[id] = [w.mag, w.reserve]; e.cur = id; e.drawT = 0; e.alive = true; e.hp = 100;
      if (pose === "mix") { if (i === 2) { e.crouch = 1; e.crouchAmt = 1; } if (i === 3) e.pitch = 0.35; }
      if (pose === "dead" && i < 2) { e.alive = false; e.dieT = i ? 2 : 0.35; }
    });
    if (pose === "run") { T.charVel = [0, -5.2]; if (phase !== null) T.charPhase = phase; [0, 2, 1, 3].forEach((sl, k) => { const e = A.ents[sl]; e.x = e.px = at[0]; e.z = e.pz = at[1] - 0.6 + k * 1.2; e.yaw = 0; }); }
  }, [at, cam, pose, process.env.PHASE === undefined ? null : Number(process.env.PHASE), Number(process.env.YAW || 0)]);
  await c.step(16.67, 6);
  await c.eval(() => { window.__ctx.__test.noRender = false; });
  await c.step(16.67, 1);
  await c.shot(tag);
  const info = await c.eval(() => { const r = window.__ctx.__test.api.renderer.info; return { calls: r.render.calls, tris: r.render.triangles }; });
  console.log("saved", tag, JSON.stringify(info));
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 6), null, 1));
} finally { await browser.close(); srv.close(); }

// Model sheets: a weapon or a hand held in front of the lens from several sides.
//   node tests/turn.mjs [tag] [id] [views]     views: "yaw,pitch;yaw,pitch;..." in degrees     env: DIST, PART=hr|hl, HANDS=1, TEAM, SCALE, X, Y
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
const tag = process.argv[2] || "turn", id = process.argv[3] || "kestrel";
const views = (process.argv[4] || "90,0;-90,0;35,12;-140,15;0,80").split(";").map(v => v.split(",").map(Number));
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: "none", phone: "landscape", dpr: String(scale) }, { scale });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.clean = true; T.cam = { x: 21.5, y: 16, z: 8, tx: 21.5 - 5.5, ty: 16.6, tz: 8 - 8.3 }; });
  let i = 0;
  for (const [yaw, pitch] of views) {
    await c.eval(([id, yaw, pitch, dist, part, hands, team, x, y, sc]) => { const T = window.__ctx.__test; T.turn = { id, yaw: yaw * Math.PI / 180, pitch: pitch * Math.PI / 180, dist, part, hands, team, x, y, sculpt: !!sc }; T.noRender = false; },
      [id, yaw, pitch, Number(process.env.DIST || 0.75), process.env.PART || "", !!process.env.HANDS, Number(process.env.TEAM || 0), Number(process.env.X || 0), Number(process.env.Y || 0), process.env.SCULPT || ""]);
    await c.step(16.67, 2);
    await c.shot(tag + "-" + id + "-" + (i++));
  }
  console.log("saved", i, "views");
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 6), null, 1));
} finally { await browser.close(); srv.close(); }

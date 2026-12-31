// Look-dev for the people: four of them posed in a row, seen from a free camera.
//   node tests/chars.mjs [tag] [cam "x,y,z,tx,ty,tz[,fov]"]    env: SCALE, POSE=idle|run|mix|dead, AT=x,z (where the row stands), PHASE, YAW, GUNS=a,b,c,d, GAP (metres between them), SHOW=0,3 (only these, side by side), DIE=t,t,... (a strip of them going down)
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
const tag = process.argv[2] || "ch";
const at = (process.env.AT || "21.5,6").split(",").map(Number);
const cams = (process.argv[3] || `${at[0]},1.45,${at[1] - 3.4},${at[0]},1.0,${at[1]},50`).split(";").map((c) => c.split(",").map(Number)), cam = cams[0];   // several views: "a;b;c" -> tag, tag-1, tag-2
const pose = process.env.POSE || "mix";
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: "none", dpr: String(scale), ...(process.env.PHONE ? { phone: process.env.PHONE } : {}) }, { scale });
  await c.eval(() => { window.__ctx.__test.noRender = true; window.__ctx.__test.noBots = true; window.__ctx.__test.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(([at, cam, pose, phase, yaw0, gunList, gap, showList]) => {
    const T = window.__ctx.__test, A = T.api;
    T.clean = true; T.thirdPerson = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99;
    T.cam = { x: cam[0], y: cam[1], z: cam[2], tx: cam[3], ty: cam[4], tz: cam[5], fov: cam[6] || 50 };
    const guns = gunList || ["kestrel", "pistol", "halberd", "longbow"];
    A.ents.forEach((e, i) => {
      A.placeAt(e, { x: at[0] + (i - 1.5) * gap, z: at[1] + (i % 2) * 0.25, yaw: yaw0 + (i - 1.5) * -0.25 * (gap > 1 ? 0 : 1) });      // facing north, where the camera stands, unless YAW says otherwise
      const id = guns[i], w = A.WEAPONS[id]; if (w.slot === 0) e.prim = id; else e.sec = id; e.ammo[id] = [w.mag, w.reserve]; e.cur = id; e.drawT = 0; e.alive = true; e.hp = 100;
      if (pose === "mix") { if (i === 2) { e.crouch = 1; e.crouchAmt = 1; } if (i === 3) e.pitch = 0.35; }
      if (pose === "dead" && i < 2) { e.alive = false; e.dieT = i ? 2 : 0.35; }
    });
    if (showList) { let k = 0; A.ents.forEach((e, i) => { if (showList.includes(i)) { const x = at[0] + (k - (showList.length - 1) / 2) * gap; e.x = e.px = x; e.z = e.pz = at[1]; e.yaw = yaw0; k++; } else { e.x = e.px = -20 + i; e.z = e.pz = -28; } }); }
    if (pose === "run") { T.charVel = [0, -5.2]; if (phase !== null) T.charPhase = phase; [0, 2, 1, 3].forEach((sl, k) => { const e = A.ents[sl]; e.x = e.px = at[0]; e.z = e.pz = at[1] - 0.6 + k * 1.2; e.yaw = 0; }); }
  }, [at, cam, pose, process.env.PHASE === undefined ? null : Number(process.env.PHASE), Number(process.env.YAW || 0), process.env.GUNS ? process.env.GUNS.split(",") : null, Number(process.env.GAP || 0.9), process.env.SHOW ? process.env.SHOW.split(",").map(Number) : null]);
  await c.step(16.67, 6);
  await c.eval(() => { window.__ctx.__test.noRender = false; });
  await c.step(16.67, 1);
  await c.shot(tag);
  for (let i = 1; i < cams.length; i++) {
    await c.eval((cam) => { window.__ctx.__test.cam = { x: cam[0], y: cam[1], z: cam[2], tx: cam[3], ty: cam[4], tz: cam[5], fov: cam[6] || 50 }; }, cams[i]);
    await c.step(0, 1); await c.shot(tag + "-" + i);
  }
  if (process.env.DIE) {
    const names = [];
    // all of them are hit at once (from the front unless FROM=x,z says where the shot came from), then time runs
    await c.eval(([from, bomb]) => { const T = window.__ctx.__test, A = T.api;
      if (bomb) { A.G.bomb.st = "exploded"; A.G.bomb.x = bomb[0]; A.G.bomb.z = bomb[1]; }                      // BOMB=x,z: thrown by the charge instead
      A.ents.forEach((e) => { if (e.x < -15 && e.z < -20) return; e.alive = false; e.hp = 0; e.dieT = 0; if (bomb) A.chars[e.slot].hit = { by: -1, hs: 0, w: "" }; else if (from) A.chars[e.slot].hit = { by: -2, hs: from[2] | 0, w: "", from }; });
    }, [process.env.FROM ? process.env.FROM.split(",").map(Number) : null, process.env.BOMB ? process.env.BOMB.split(",").map(Number) : null]);
    let now = 0;
    for (const t of process.env.DIE.split(",").map(Number)) {
      const n = Math.max(1, Math.round((t - now) * 60)); await c.step(16.6667, n); now += n / 60;
      const name = `${tag}-die-${String(names.length).padStart(2, "0")}`; await c.shot(name); names.push(SHOTS + "/" + name + ".png");
    }
    (await import("child_process")).execFileSync("python3", ["-c", `
import sys
from PIL import Image
names = sys.argv[2:]; cols = 4 if len(names) > 6 else len(names)
ims = [Image.open(n) for n in names]; w, h = ims[0].size
rows = (len(ims) + cols - 1) // cols
sheet = Image.new("RGB", (w * cols, h * rows))
for i, im in enumerate(ims): sheet.paste(im, ((i % cols) * w, (i // cols) * h))
sheet.save(sys.argv[1]); print("sheet", sys.argv[1], sheet.size)
`, `${SHOTS}/${tag}-die-sheet.png`, ...names], { stdio: "inherit" });
  }
  const info = await c.eval(() => { const r = window.__ctx.__test.api.renderer.info; return { calls: r.render.calls, tris: r.render.triangles }; });
  console.log("saved", tag, JSON.stringify(info));
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 6), null, 1));
} finally { await browser.close(); srv.close(); }

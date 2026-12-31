// A person crossing in front of the camera: a strip of frames, and a measurement of how far each planted foot slips.
//   node tests/gait.mjs [tag]
//   env: SPEED (m/s, 5.4)  DIR (degrees between facing and travel: 0 ahead, 90 to its right, 180 backwards)  SLOT (0)  GUN (kestrel)
//        CROUCH=1  FRAMES (16 pictures, 0 = measure only)  EVERY (sim frames between pictures, 3)  WARM (sim frames first, 70)
//        STOP=n (the body halts after n sim frames, to see it come to rest)  TURN=deg/s (it turns on the spot instead)
//        VIEW=side|front|34   START=x,z  HEAD=deg (the way it travels on the map, 90 = east)
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
import { execFileSync } from "child_process";
const E = process.env, tag = process.argv[2] || "gait";
const speed = Number(E.SPEED ?? 5.4), dirDeg = Number(E.DIR || 0), slot = Number(E.SLOT || 0), gun = E.GUN || "kestrel", N = Number(E.FRAMES ?? 16), every = Number(E.EVERY || 3), warm = Number(E.WARM || 70);
const start = (E.START || "-9,18").split(",").map(Number), head = Number(E.HEAD || 90) * Math.PI / 180, stop = E.STOP ? Number(E.STOP) : 1e9, turn = Number(E.TURN || 0) * Math.PI / 180, view = E.VIEW || "side";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none", dpr: "1" }, { scale: 1 });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(([slot, gun, crouch]) => {
    const T = window.__ctx.__test, A = T.api; T.clean = true; T.thirdPerson = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99;
    A.ents.forEach((e, i) => { if (i !== slot) { A.placeAt(e, { x: -20 + i, z: -28, yaw: 0 }); } });
    const e = A.ents[slot], w = A.WEAPONS[gun]; if (w.slot === 0) e.prim = gun; else e.sec = gun; e.ammo[gun] = [w.mag, w.reserve]; e.cur = gun; e.drawT = 0; e.alive = true; e.hp = 100;
    if (crouch) { e.crouch = 1; e.crouchAmt = 1; }
  }, [slot, gun, !!E.CROUCH]);
  // travel along (sin head, -cos head): head 90 degrees = east (+x); the body faces `dir` away from that
  const tx = Math.sin(head), tz = -Math.cos(head), yawTravel = Math.atan2(-tx, -tz), yaw0 = yawTravel + dirDeg * Math.PI / 180;
  const frame = async (i, render) => c.eval(([i, sp, start, tx, tz, yaw, slot, stop, turn, view, render]) => {
    const T = window.__ctx.__test, A = T.api, e = A.ents[slot], t = Math.min(i, stop) / 60, d = sp * t;
    e.x = e.px = start[0] + tx * d; e.z = e.pz = start[1] + tz * d; e.vx = e.vz = 0; e.yaw = yaw + turn * i / 60; e.ground = true; e.pitch = 0;
    const sx = -tz, sz = tx;                 // to the traveller's right
    T.cam = view === "front" ? { x: e.x + tx * 4.2, y: 1.2, z: e.z + tz * 4.2, tx: e.x, ty: 0.95, tz: e.z, fov: 38 }
      : view === "34" ? { x: e.x + tx * 3.2 + sx * 3, y: 1.4, z: e.z + tz * 3.2 + sz * 3, tx: e.x, ty: 0.95, tz: e.z, fov: 38 }
        : { x: e.x + sx * 4.6, y: 1.05, z: e.z + sz * 4.6, tx: e.x, ty: 0.92, tz: e.z, fov: 38 };
    T.noRender = !render;
  }, [i, speed, start, tx, tz, yaw0, slot, stop, turn, view, render]);
  const probe = () => c.eval((slot) => {
    const A = window.__ctx.__test.api, ch = A.chars[slot], out = [];
    for (let k = 0; k < 2; k++) {
      const m = ch.bones[13 + k * 3].matrixWorld.elements, F = ch.feet[k];
      // the ball of the foot: 0.09 below the ankle and 0.12 ahead of it, in the foot's own frame
      out.push({ st: F.st, th: F.cth, bx: m[12] + m[4] * -0.09 + m[8] * -0.12, by: m[13] + m[5] * -0.09 + m[9] * -0.12, bz: m[14] + m[6] * -0.09 + m[10] * -0.12, ay: m[13] });
    }
    return { feet: out, phase: ch.phase, moving: ch.moving, py: ch.bones[1].matrixWorld.elements[13] };
  }, slot);
  const names = [], log = [];
  const total = warm + Math.max(N, 1) * every + (N ? 0 : 150);
  for (let i = 0; i < total; i++) {
    const pic = N && i >= warm && (i - warm) % every === 0 && names.length < N;
    await frame(i, pic); await c.step(16.6667, 1);
    log.push(await probe());
    if (pic) { const name = `${tag}-${String(names.length).padStart(2, "0")}`; await c.shot(name); names.push(SHOTS + "/" + name + ".png"); }
  }
  // slip: while a foot is down and not rocking on its heel, the ball of the foot should not move
  let worst = 0, sum = 0, n = 0, low = 9, high = -9;
  for (let k = 0; k < 2; k++) {
    let anchor = null;
    for (let i = 20; i < log.length; i++) {
      const f = log[i].feet[k];
      if (!log[i].moving || !f.st || f.th < 0) { anchor = null; continue; }
      if (!anchor) { anchor = f; continue; }
      const d = Math.hypot(f.bx - anchor.bx, f.bz - anchor.bz); worst = Math.max(worst, d); sum += d; n++;
      low = Math.min(low, f.by); high = Math.max(high, f.by);
    }
  }
  const pys = log.slice(20).map((l) => l.py);
  console.log(`speed ${speed} dir ${dirDeg}${E.CROUCH ? " crouched" : ""}: planted-foot slip worst ${(worst * 1000).toFixed(1)} mm, mean ${(n ? sum / n * 1000 : 0).toFixed(2)} mm over ${n} samples; ball height ${(low * 1000).toFixed(0)}..${(high * 1000).toFixed(0)} mm; pelvis ${(Math.min(...pys)).toFixed(3)}..${(Math.max(...pys)).toFixed(3)} m`);
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 4), null, 1));
  if (names.length) execFileSync("python3", ["-c", `
import sys
from PIL import Image
names = sys.argv[2:]; cols = 8
ims = [Image.open(n) for n in names]; w, h = ims[0].size; t = int(h * 0.2); b = int(h * 0.8)
rows = (len(ims) + cols - 1) // cols
sheet = Image.new("RGB", (w * cols, (b - t) * rows))
for i, im in enumerate(ims): sheet.paste(im.crop((0, t, w, b)), ((i % cols) * w, (i // cols) * (b - t)))
sheet.save(sys.argv[1]); print("sheet", sys.argv[1], sheet.size)
`, `${SHOTS}/${tag}-sheet.png`, ...names], { stdio: "inherit" });
} finally { await browser.close(); srv.close(); }

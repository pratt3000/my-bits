// One person, seen from all round: a sheet of views at a fixed distance.
//   node tests/soldier.mjs [tag]
//   env: SLOT (0..3: 0, 1 Raiders; 2, 3 Wardens)  GUN (kestrel)  VIEWS (6)  DIST (3.2)  H (camera height, 1.25)  FOV (36)  SCALE (1)
//        CROUCH=1  PITCH (radians, + up)  RELOAD (0..1 through a reload)  ACT=1 (setting the charge)  AT=x,z (21.5,6)  YAW (degrees, 0 = facing north)
//        FROM (degrees, the first view; 0 = from in front)  ZOOM=upper|head|full
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
import { execFileSync } from "child_process";
const E = process.env, tag = process.argv[2] || "sol";
const slot = Number(E.SLOT || 0), gun = E.GUN || "kestrel", N = Number(E.VIEWS || 6), dist = Number(E.DIST || 3.2), camH = Number(E.H || 1.25), fov = Number(E.FOV || 36), scale = Number(E.SCALE || 1);
const at = (E.AT || "21.5,6").split(",").map(Number), yaw = Number(E.YAW || 0) * Math.PI / 180, from = Number(E.FROM || 0) * Math.PI / 180, zoom = E.ZOOM || "full";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none", dpr: String(scale) }, { scale });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(([slot, gun, at, yaw, crouch, pitch, reload, act]) => {
    const T = window.__ctx.__test, A = T.api; T.clean = true; T.thirdPerson = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99;
    A.ents.forEach((e, i) => { if (i !== slot) A.placeAt(e, { x: -20 + i, z: -28, yaw: 0 }); });
    const e = A.ents[slot], w = A.WEAPONS[gun]; A.placeAt(e, { x: at[0], z: at[1], yaw });
    if (w.slot === 0) e.prim = gun; else e.sec = gun; e.ammo[gun] = [w.mag, w.reserve]; e.cur = gun; e.drawT = 0; e.alive = true; e.hp = 100; e.pitch = pitch;
    if (crouch) { e.crouch = 1; e.crouchAmt = 1; }
    if (reload >= 0) { e.reloadT = Math.max(1e-4, w.reload * (1 - reload)); T.freezeReload = true; }
    if (act) T.charAct = true;
    if (A.G.bomb.c === slot && !act) A.G.bomb.c = (slot + 1) % 4;        // (not carrying the charge, unless that is the point)
  }, [slot, gun, at, yaw, !!E.CROUCH, Number(E.PITCH || 0), E.RELOAD === undefined ? -1 : Number(E.RELOAD), !!E.ACT]);
  await c.step(16.67, 30);
  const names = [], ty = zoom === "head" ? 1.5 : zoom === "upper" ? 1.3 : 0.95, d = zoom === "head" ? dist * 0.3 : zoom === "upper" ? dist * 0.5 : dist, cy = zoom === "full" ? camH : ty + 0.1;
  for (let i = 0; i < N; i++) {
    const a = yaw + from + i / N * Math.PI * 2;
    await c.eval(([at, a, d, cy, ty, fov]) => { const T = window.__ctx.__test; T.cam = { x: at[0] - Math.sin(a) * d, y: cy, z: at[1] - Math.cos(a) * d, tx: at[0], ty, tz: at[1], fov }; T.noRender = false; }, [at, a, d, cy, ty, fov]);
    await c.step(0, 1);
    const name = `${tag}-${i}`; await c.shot(name); names.push(SHOTS + "/" + name + ".png");
  }
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 4), null, 1));
  execFileSync("python3", ["-c", `
import sys
from PIL import Image
names = sys.argv[2:]
ims = [Image.open(n) for n in names]; w, h = ims[0].size; t = int(h * 0.06); b = int(h * 0.94)
sheet = Image.new("RGB", (w * len(ims), b - t))
for i, im in enumerate(ims): sheet.paste(im.crop((0, t, w, b)), (i * w, 0))
sheet.save(sys.argv[1]); print("sheet", sys.argv[1], sheet.size)
`, `${SHOTS}/${tag}-sheet.png`, ...names], { stdio: "inherit" });
} finally { await browser.close(); srv.close(); }

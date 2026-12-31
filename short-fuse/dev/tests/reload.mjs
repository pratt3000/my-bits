// A reload (or another handling clip) as a strip of frames.   node tests/reload.mjs [tag] [weapon] [frames]
//   env: SPOT=x,z,yaw,pitch  TEAM=0|1  FROM, TO (fractions, default 0..1)  EMPTY=1 (magazine run dry first)  CYCLE=1 (the bolt worked after a shot instead)
import { startServer, launch, openClient, SHOTS } from "./lib.mjs";
import { execFileSync } from "child_process";
const tag = process.argv[2] || "rl", id = process.argv[3] || "kestrel", N = Number(process.argv[4] || 12);
const spot = (process.env.SPOT || "21.5,14,0,0.02").split(",").map(Number), from = Number(process.env.FROM || 0), to = Number(process.env.TO || 1);
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none", dpr: "1" }, { scale: 1 });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; T.clean = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; });
  const names = [], clear = [];
  for (let i = 0; i < N; i++) {
    const f = from + (to - from) * (N === 1 ? 0 : i / (N - 1));
    await c.eval(([id, sp, team, f, empty, cyc]) => {
      const T = window.__ctx.__test, A = T.api, e = A.ents[A.mySlot], w = A.WEAPONS[id];
      if (team !== null) e.team = team;
      A.placeAt(e, { x: sp[0], z: sp[1], yaw: sp[2] }); e.pitch = sp[3];
      if (w.slot === 0) e.prim = id; else e.sec = id;
      e.ammo[id] = [empty ? 0 : w.mag, w.reserve]; e.cur = id; e.drawT = 0;
      if (cyc) { e.reloadT = 0; T.freezeReload = false; A.vm.boltT = f * 1.05; T.freezeBolt = true; }
      else { e.reloadT = Math.max(1e-4, w.reload * (1 - f)); T.freezeReload = true; }
      T.noRender = false;
    }, [id, spot, process.env.TEAM === undefined ? null : Number(process.env.TEAM), f, !!process.env.EMPTY, !!process.env.CYCLE]);
    await c.step(1, 2);
    const name = `${tag}-${id}-${String(i).padStart(2, "0")}`; await c.shot(name); names.push(SHOTS + "/" + name + ".png");
    // how near the weapon comes to the crosshair, and how high up the picture: points along its top line (the bolt rifle's is its scope), through the hands' own lens
    const near = await c.eval((id) => { const A = window.__ctx.__test.api, gun = A.vm.guns[id], T = A.THREE, k = Math.tan((window.__ctx.__test.vmFov || 62) * Math.PI / 360), asp = innerWidth / innerHeight; let best = 1e9, top = -1e9;
      for (let i = 0; i <= 12; i++) { const p = new T.Vector3(0, id === "longbow" && i < 7 ? 0.095 : 0.02, gun.muzzle[2] * i / 12).applyMatrix4(gun.g.matrix); if (p.z > -0.05) continue; const x = p.x / (-p.z * k * asp) * innerWidth / 2, y = p.y / (-p.z * k) * innerHeight / 2; best = Math.min(best, Math.hypot(x, y)); top = Math.max(top, y); }
      return [best, 50 + top / innerHeight * 100]; }, id);
    clear.push(near);
  }
  console.log(`nearest the weapon's top line comes to the crosshair: ${Math.min(...clear.map((q) => q[0])).toFixed(0)} px (of a ${402} px wide picture); highest it reaches: ${Math.max(...clear.map((q) => q[1])).toFixed(0)}% of the way up`);
  console.log("  by frame: " + clear.map((q) => q[0].toFixed(0)).join(" "));
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 4), null, 1));
  // one sheet: the lower part of every frame, in rows of six
  execFileSync("python3", ["-c", `
import sys
from PIL import Image
names = sys.argv[2:]; cols = 6
ims = [Image.open(n) for n in names]; w, h = ims[0].size; top = int(h * 0.36)
rows = (len(ims) + cols - 1) // cols
sheet = Image.new("RGB", (w * cols, (h - top) * rows))
from PIL import ImageDraw
dr = ImageDraw.Draw(sheet)
for i, im in enumerate(ims):
    ox, oy = (i % cols) * w, (i // cols) * (h - top); sheet.paste(im.crop((0, top, w, h)), (ox, oy))
    cx, cy = ox + w // 2, oy + h // 2 - top          # where the crosshair is
    dr.line((cx - 7, cy, cx + 7, cy), fill=(255, 60, 60)); dr.line((cx, cy - 7, cx, cy + 7), fill=(255, 60, 60)); dr.ellipse((cx - 40, cy - 40, cx + 40, cy + 40), outline=(255, 60, 60))
    dr.text((ox + 6, oy + 4), "%d" % i, fill=(255, 255, 0))
sheet.save(sys.argv[1]); print("sheet", sys.argv[1], sheet.size)
`, `${SHOTS}/${tag}-${id}-sheet.png`, ...names], { stdio: "inherit" });
} finally { await browser.close(); srv.close(); }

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
  const names = [];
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
  }
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 4), null, 1));
  // one sheet: the lower part of every frame, in rows of six
  execFileSync("python3", ["-c", `
import sys
from PIL import Image
names = sys.argv[2:]; cols = 6
ims = [Image.open(n) for n in names]; w, h = ims[0].size; top = int(h * 0.36)
rows = (len(ims) + cols - 1) // cols
sheet = Image.new("RGB", (w * cols, (h - top) * rows))
for i, im in enumerate(ims): sheet.paste(im.crop((0, top, w, h)), ((i % cols) * w, (i // cols) * (h - top)))
sheet.save(sys.argv[1]); print("sheet", sys.argv[1], sheet.size)
`, `${SHOTS}/${tag}-${id}-sheet.png`, ...names], { stdio: "inherit" });
} finally { await browser.close(); srv.close(); }

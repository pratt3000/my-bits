// Back-to-back frames, saved for tools/flicker.py to compare. (1) A still camera, six frames: anything
// that changes other than cloth, liquid and film grain is flicker. (2) A slow turn, and (3) a walk:
// the change from frame to frame should be even, with no frame that jumps.
//   node tests/flicker.mjs [tag] [view]      then: python3 tools/flicker.py shots/<tag>
import { startServer, launch, openClient } from "./lib.mjs";
import { VIEWS } from "./tour.mjs";
const tag = process.argv[2] || "fl", name = process.argv[3] || "long";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.fastEye = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; T.clean = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; });
  const v = VIEWS[name];
  await c.eval(([x, z, yaw, pitch, y]) => { const T = window.__ctx.__test, A = T.api, e = A.ents[A.mySlot]; A.placeAt(e, y === undefined || y === null ? { x, z, yaw } : { x, z, yaw, y }); e.pitch = pitch; e.drawT = 0; }, v);
  await c.step(16.67, 30);
  await c.eval(() => { window.__ctx.__test.noRender = false; });
  for (let i = 0; i < 6; i++) { await c.step(16.67, 1); await c.shot(`${tag}-still-${i}`); }
  for (let i = 0; i < 8; i++) { await c.eval(() => { window.__ctx.__test.api.input.lookX += 6; }); await c.step(16.67, 1); await c.shot(`${tag}-turn-${i}`); }
  await c.eval(() => { window.__ctx.__test.api.input.mz = 1; });
  await c.step(16.67, 20);
  for (let i = 0; i < 8; i++) { await c.step(16.67, 1); await c.shot(`${tag}-walk-${i}`); }
  const errs = await c.errors(); console.log("saved", tag, "errors", JSON.stringify(errs.slice(0, 4)));
} finally { await browser.close(); srv.close(); }

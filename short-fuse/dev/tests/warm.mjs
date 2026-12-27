// Does anything compile after the first frame? Count shader programs at the title, after the first shot,
// after the charge goes off. The numbers should not grow.
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  const progs = () => c.eval(() => window.__ctx.__test.api.renderer.info.programs.length);
  await c.step(16.67, 3); const p0 = await progs();
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 30); const p1 = await progs();
  await c.eval(() => { const A = window.__ctx.__test.api; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 999; A.G.liveAt = A.now() - 99; const e = A.ents[A.mySlot]; e.drawT = 0; e.fireCd = 0; A.fireShot(e, true); });
  await c.step(16.67, 4); const p2 = await progs();
  await c.eval(() => { const A = window.__ctx.__test.api; A.hostEmit("bomb", { st: "planted", c: -1, x: 7, y: 0, z: -19, by: 0, at: Math.round(A.now() * 1000), boom: Math.round((A.now() + 30) * 1000) }); });
  await c.step(16.67, 10);
  await c.eval(() => { const A = window.__ctx.__test.api; A.hostEmit("bomb", { st: "exploded", c: -1, x: 7, y: 0, z: -19 }); A.ents[2].alive = false; A.ents[2].dieT = 0; });
  await c.step(16.67, 20); const p3 = await progs();
  console.log("programs: title", p0, "| in play", p1, "| after first shot", p2, "| after the explosion and a fall", p3, p3 === p0 ? " -> nothing compiles late" : " -> LATE COMPILES");
  console.log("errors", JSON.stringify((await c.errors()).slice(0, 4)));
} finally { await browser.close(); srv.close(); }

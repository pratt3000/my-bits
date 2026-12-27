// Boot, title frame, start a solo match, walk, shoot, let a few seconds run. Prints state and errors.
import { startServer, launch, openClient } from "./lib.mjs";
const tag = process.argv[2] || "smoke";
const srv = await startServer(), browser = await launch();
try {
  const t0 = Date.now();
  const c = await openClient(browser, srv.base, { room: process.env.ROOM || "none" });
  console.log("boot ms", Date.now() - t0);
  await c.eval(() => { window.__ctx.__test.fixedRes = true; });
  await c.step(16.67, 5);
  await c.shot(tag + "-menu");
  console.log("menu", JSON.stringify(await c.eval(() => { const A = window.__ctx.__test.api, r = A.renderer.info.render; return { calls: r.calls, tris: r.triangles, nav: A.nav.ok.reduce((a, b) => a + b, 0), phase: A.G.phase }; })));
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 30);
  const st = () => c.eval(() => { const A = window.__ctx.__test.api, r = A.renderer.info.render; return { phase: A.G.phase, round: A.G.round, me: A.mySlot, cam: A.camSlot, ents: A.ents.map(e => [e.name, e.team, e.bot ? "bot" : "me", e.alive ? e.hp : "dead", e.x.toFixed(1), e.y.toFixed(1), e.z.toFixed(1), e.cur, e.money]), bomb: A.G.bomb.st + ":" + A.G.bomb.c, calls: r.calls, tris: r.triangles, sim: +A.simTime.toFixed(2) }; });
  console.log("start", JSON.stringify(await st()));
  await c.shot(tag + "-freeze");
  await c.eval(() => { window.__ctx.__test.api.openBuy(false); });
  await c.eval(() => { window.__ctx.__test.noRender = true; });
  await c.step(16.67, 60 * 8);
  await c.eval(() => { window.__ctx.__test.noRender = false; window.__ctx.__test.api.input.mz = 1; });
  await c.step(16.67, 90);
  await c.shot(tag + "-walk");
  console.log("walk", JSON.stringify(await st()));
  await c.eval(() => { const A = window.__ctx.__test.api; A.input.mz = 0; A.input.fire = true; A.input.fireTap = true; });
  await c.step(16.67, 20);
  await c.shot(tag + "-fire");
  await c.eval(() => { const A = window.__ctx.__test.api; A.input.fire = false; window.__ctx.__test.noRender = true; });
  await c.step(16.67, 60 * 40);
  console.log("later", JSON.stringify(await st()));
  await c.eval(() => { window.__ctx.__test.noRender = false; });
  await c.step(16.67, 2);
  await c.shot(tag + "-later");
  console.log("events", (await c.events()).join(","));
  console.log("errors", JSON.stringify((await c.errors()).slice(0, 8), null, 1));
} finally { await browser.close(); srv.close(); }

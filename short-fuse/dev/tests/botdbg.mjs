// Headless: run a solo round without rendering and print what each bot is doing over time.
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { window.__ctx.__test.noRender = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 10);
  await c.eval(() => { window.__ctx.__test.api.openBuy(false); });
  for (let i = 0; i < 14; i++) {
    await c.step(16.67, 180);
    const s = await c.eval(() => { const A = window.__ctx.__test.api; return A.G.phase + " r" + A.G.round + " t=" + A.simTime.toFixed(0) + " bomb=" + A.G.bomb.st + ":" + A.G.bomb.c + " | " + A.ents.filter(e => e.bot).map(e => { const ai = e.ai || {}; const wp = ai.path && ai.path[ai.pi]; return `${e.name}[${e.team ? "W" : "R"}] ${e.alive ? e.hp : "dead"} @${e.x.toFixed(1)},${e.y.toFixed(1)},${e.z.toFixed(1)} ${ai.mode} goal=${ai.goal ? ai.goal.why + "(" + ai.goal.x.toFixed(0) + "," + ai.goal.z.toFixed(0) + ")" : "-"} path=${ai.path ? ai.path.length + "/" + ai.pi : "null"} wp=${wp ? wp.x.toFixed(1) + "," + wp.z.toFixed(1) : "-"} tgt=${ai.target} v=${e.speed.toFixed(1)}`; }).join(" | "); });
    console.log(s);
  }
  console.log("errors", JSON.stringify((await c.errors()).slice(0, 6)));
} finally { await browser.close(); srv.close(); }

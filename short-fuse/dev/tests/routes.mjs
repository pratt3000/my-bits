// Send a bot down every route from the Raider spawn and time it; report anything that stalls.
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { window.__ctx.__test.noRender = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 10);
  const out = await c.eval(() => {
    const A = window.__ctx.__test.api, res = [];
    const step = (n) => { for (let i = 0; i < n; i++) window.__step(16.6667, 1); };
    for (const route of A.SPOTS.routes) {
      A.hostNewMatch(); A.openBuy(false);
      // Wardens out of the way, so nothing interrupts the walk.
      for (const e of A.ents) if (e.team === 1) { e.bot = false; e.x = e.px = 5 + e.slot; e.z = e.pz = 8; e.y = e.py = 7; e.ground = true; }   // parked on the Store roof, out of sight
      const bot = A.ents.find(e => e.bot && e.team === 0);
      A.G.bomb.c = bot.slot; A.G.bomb.st = "carried";
      A.teamPlan.round = A.G.round; A.teamPlan.route = [route, route]; A.teamPlan.holds = A.SPOTS.hold.slice();
      A.G.phase = "live"; A.G.phaseEnd = A.now() + 200; A.G.liveAt = A.now();
      A.botReset(bot);
      const t0 = A.simTime; let stall = 0, last = [bot.x, bot.z], maxStall = 0, planted = -1, trace = [];
      for (let k = 0; k < 60 * 45; k++) {
        step(1);
        if (Math.hypot(bot.x - last[0], bot.z - last[1]) < 0.01 && bot.planting < 0) { stall++; maxStall = Math.max(maxStall, stall); } else stall = 0;
        last = [bot.x, bot.z];
        if (k % 120 === 0) trace.push(bot.x.toFixed(0) + "," + bot.z.toFixed(0));
        if (A.G.bomb.st === "planted") { planted = A.simTime - t0; break; }
      }
      res.push({ route: route.n, planted: planted < 0 ? "NO" : planted.toFixed(1) + "s", maxStallTicks: maxStall, at: [bot.x.toFixed(1), bot.y.toFixed(1), bot.z.toFixed(1)], mode: bot.ai.mode, trace: trace.join(" ") });
    }
    return res;
  });
  for (const r of out) console.log(JSON.stringify(r));
  console.log("errors", JSON.stringify((await c.errors()).slice(0, 6)));
} finally { await browser.close(); srv.close(); }

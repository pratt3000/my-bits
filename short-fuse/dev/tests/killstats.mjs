import fs from "node:fs";
import { startServer, launch, openClient, DEV } from "./lib.mjs";
const N = Number(process.argv[2] || 6);
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.autoplay = true; });
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 4);
  await c.eval(() => { const A = window.__ctx.__test.api; A.botReset(A.ents[A.mySlot]); A.openBuy(false); });
  await c.eval(fs.readFileSync(DEV + "/tests/p/killstats.js", "utf8"));
  for (let m = 0; m < N; m++) {
    for (let i = 0; i < 1500; i++) { await c.step(16.67, 120); if (await c.eval(() => window.__ctx.__test.api.G.phase === "over")) break; }
    await c.eval(() => { const A = window.__ctx.__test.api; A.startLocalMatch(); A.botReset(A.ents[A.mySlot]); }); await c.step(16.67, 4);
  }
  const ks = await c.eval(() => window.__ks);
  const sum = (l, f) => l.reduce((a, b) => a + f(b), 0), avg = (l, f) => l.length ? +(sum(l, f) / l.length).toFixed(2) : 0;
  for (const [name, l] of [["Raiders killed", ks.filter(k => k.vt === 0)], ["Wardens killed", ks.filter(k => k.vt === 1)]]) {
    const modes = {}; for (const k of l) modes[k.vMode + "<" + k.kMode] = (modes[k.vMode + "<" + k.kMode] || 0) + 1;
    console.log(name, l.length, "| aware of killer", avg(l, k => k.vAware), "| had seen killer for (s)", avg(l, k => k.vSeen), "| moving at death", avg(l, k => k.vSpeed), "| distance", avg(l, k => k.dist), "| headshots", avg(l, k => k.hs), "| killer hp left", avg(l, k => k.kHp), "| modes victim<killer", JSON.stringify(modes));
  }
} finally { await browser.close(); srv.close(); }

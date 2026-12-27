// A whole match, start to finish, with the player's seat driven by the bot brain so nothing waits for thumbs.
// Prints each round's result and takes frames along the way.   node tests/match.mjs [tag]   env: SHOTS=1 for frames
import { startServer, launch, openClient } from "./lib.mjs";
const tag = process.argv[2] || "match";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.fastEye = true; T.autoplay = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(() => {
    const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; A.botReset(e); A.openBuy(false);
    window.__log = []; let last = "";
    A.bus.on("end", (d) => window.__log.push({ round: A.G.round, win: d.win, why: d.why, score: d.sc.slice(), t: +A.simTime.toFixed(1), money: d.money.slice(), mvp: d.mvp }));
    A.bus.on("over", (d) => window.__log.push({ over: d.pair, score: d.sc.slice(), t: +A.simTime.toFixed(1) }));
  });
  let shotN = 0, over = false;
  const t0 = Date.now();
  for (let i = 0; i < 2400 && !over; i++) {
    await c.step(16.67, 60);
    const st = await c.eval(() => { const A = window.__ctx.__test.api; return { phase: A.G.phase, round: A.G.round, n: window.__log.length, over: !!A.G.over }; });
    over = st.phase === "over";
    if (process.env.SHOTS && i % 9 === 4 && shotN < 14 && (st.phase === "live" || st.phase === "planted")) {
      await c.eval(() => { const T = window.__ctx.__test; T.noRender = false; });
      await c.step(16.67, 2); await c.shot(tag + "-" + String(shotN++).padStart(2, "0"));
      await c.eval(() => { window.__ctx.__test.noRender = true; });
    }
  }
  const log = await c.eval(() => window.__log);
  for (const l of log) console.log(JSON.stringify(l));
  console.log("wall seconds", ((Date.now() - t0) / 1000).toFixed(0));
  await c.eval(() => { window.__ctx.__test.noRender = false; });
  await c.step(16.67, 30);
  await c.shot(tag + "-end");
  console.log("end", JSON.stringify(await c.eval(() => { const A = window.__ctx.__test.api; return { phase: A.G.phase, score: A.G.score, rows: A.ents.map(e => [e.name, e.team, e.k, e.d, e.money]), board: (document.querySelector("[data-board]") || {}).textContent, events: window.__events.map(e => e.n).slice(-6) }; })));
  // And again: the next match starts from the result screen.
  await c.page.touchscreen.tap(200, 615);
  await c.step(16.67, 30);
  console.log("again", JSON.stringify(await c.eval(() => { const A = window.__ctx.__test.api; return { phase: A.G.phase, round: A.G.round, score: A.G.score }; })));
  const errs = await c.errors(); console.log("errors", JSON.stringify(errs.slice(0, 6)));
} finally { await browser.close(); srv.close(); }

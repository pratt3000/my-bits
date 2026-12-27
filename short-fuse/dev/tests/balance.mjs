// Many bot-played matches, for balance: who wins rounds and how, how long rounds last, how often the charge is planted.
//   node tests/balance.mjs [matches]
import { startServer, launch, openClient } from "./lib.mjs";
const N = Number(process.argv[2] || 8);
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.autoplay = true; });
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 4);
  await c.eval(() => {
    const A = window.__ctx.__test.api; A.botReset(A.ents[A.mySlot]); A.openBuy(false);
    window.__st = { rounds: 0, byTeam: [0, 0], why: {}, time: 0, plants: 0, matches: [], t0: 0, kills: 0, hs: 0 };
    A.bus.on("round", () => { window.__st.t0 = A.simTime; });
    A.bus.on("bomb", (d) => { if (d.st === "planted") window.__st.plants++; });
    A.bus.on("kill", (d) => { window.__st.kills++; if (d.hs) window.__st.hs++; });
    A.bus.on("end", (d) => { const s = window.__st; s.rounds++; s.byTeam[d.win]++; s.why[d.why] = (s.why[d.why] || 0) + 1; s.time += A.simTime - s.t0; });
    A.bus.on("over", (d) => { window.__st.matches.push(d.sc.join("-")); });
  });
  for (let m = 0; m < N; m++) {
    for (let i = 0; i < 1500; i++) { await c.step(16.67, 120); if (await c.eval(() => window.__ctx.__test.api.G.phase === "over")) break; }
    await c.eval(() => { const A = window.__ctx.__test.api; A.startLocalMatch(); A.botReset(A.ents[A.mySlot]); });
    await c.step(16.67, 4);
  }
  const s = await c.eval(() => window.__st);
  console.log(JSON.stringify({ matches: s.matches, rounds: s.rounds, raiderWins: s.byTeam[0], wardenWins: s.byTeam[1], why: s.why, meanRoundSeconds: +(s.time / s.rounds).toFixed(1), plantRate: +(s.plants / s.rounds).toFixed(2), killsPerRound: +(s.kills / s.rounds).toFixed(2), headshotShare: +(s.hs / Math.max(1, s.kills)).toFixed(2) }));
  console.log("errors", JSON.stringify((await c.errors()).slice(0, 3)));
} finally { await browser.close(); srv.close(); }

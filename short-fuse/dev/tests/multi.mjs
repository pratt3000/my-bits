// Two to four clients in one fake room: start together, agree on the match, see each other move,
// hit each other through the host, survive lag, a host change and a late joiner.
import { startServer, launch, openMulti } from "./lib.mjs";
const N = Number(process.env.N || 3);
const LAT = process.env.LAT ? JSON.parse(process.env.LAT) : { up: 40, down: 40, jitter: 10 };
const srv = await startServer(), browser = await launch();
const log = (...a) => console.log(...a);
let fails = 0;
const check = (ok, what, detail) => { if (!ok) fails++; log((ok ? "  ok   " : "  FAIL ") + what + (detail !== undefined ? "  " + JSON.stringify(detail) : "")); };
try {
  const params = { phone: "iphone-17e" };
  for (let k = 1; k <= N; k++) params["lat." + k] = JSON.stringify(k === 2 ? LAT : { up: 30, down: 30, jitter: 6 });
  const m = await openMulti(browser, srv.base, N, params);
  for (let k = 1; k <= N; k++) await m.client(k).eval(() => { window.__ctx.__test.noRender = true; });
  const snap = (k) => m.client(k).eval(() => { const A = window.__ctx.__test.api; return { live: A.net.live, host: A.net.host, phase: A.G.phase, round: A.G.round, score: A.G.score, me: A.mySlot, playing: A.playing, started: A.G.started, id: A.G.matchId, bomb: A.G.bomb.st + ":" + A.G.bomb.c, slots: A.ents.map(e => (e.bot ? "bot" : e.pid) + ":" + e.name + ":" + e.team + ":" + (e.alive ? e.hp : "x") + ":$" + e.money) }; });

  log("1. two people sit down and both tap Ready");
  await m.hub(() => { window.__hub.seat("1"); window.__hub.seat("2"); });
  await m.stepAll(16.67, 30);
  let a = await snap(1), b = await snap(2);
  check(!a.live && !b.live, "no shared match before Ready", [a.live, b.live]);
  check(a.playing && b.playing, "seated players skip the title", [a.playing, b.playing]);
  await m.hub(() => { window.__hub.vote("1"); window.__hub.vote("2"); });
  await m.stepAll(16.67, 60);
  a = await snap(1); b = await snap(2);
  check(a.live && b.live && a.host && !b.host, "match is live, client 1 hosts", [a.live, b.live, a.host, b.host]);
  check(a.phase === "freeze" && b.phase === "freeze" && a.round === 1 && b.round === 1 && a.id === b.id, "same round and phase", [a.phase, b.phase, a.round, b.round]);
  check(JSON.stringify(a.slots) === JSON.stringify(b.slots), "same seats, money and health", a.slots);
  check(a.me !== b.me && a.me >= 0 && b.me >= 0, "each controls a different slot", [a.me, b.me]);
  check(a.bomb === b.bomb, "same charge carrier", [a.bomb, b.bomb]);
  const teams = await m.client(1).eval(() => { const A = window.__ctx.__test.api; return A.ents.filter(e => !e.bot).map(e => e.team); });
  check(teams[0] !== teams[1], "two people land on opposite teams", teams);

  log("2. movement: client 2 walks, client 1 watches the body move without jumps");
  await m.stepAll(16.67, 60 * 8);          // through freeze time
  for (let k = 1; k <= N; k++) await m.client(k).eval(() => { const A = window.__ctx.__test.api; A.openBuy(false); A.settings.autoFire = false; });      // shots here are fired on purpose
  const s2 = b.me;
  await m.client(2).eval(() => { const A = window.__ctx.__test.api; A.input.mz = 1; });
  let maxStep = 0, prev = null, moved = 0;
  for (let i = 0; i < 120; i++) {
    await m.stepAll(16.67, 1);
    const p = await m.client(1).eval((s) => { const e = window.__ctx.__test.api.ents[s]; return [e.x, e.z]; }, s2);
    if (prev) { const d = Math.hypot(p[0] - prev[0], p[1] - prev[1]); maxStep = Math.max(maxStep, d); moved += d; }
    prev = p;
  }
  const real = await m.client(2).eval(() => { const e = window.__ctx.__test.api.ents[window.__ctx.__test.api.mySlot]; return [e.x, e.z, e.speed]; });
  check(moved > 6, "remote body travelled", +moved.toFixed(2));
  check(maxStep < 0.25, "no frame moves it more than a run could (0.1 m at 6 m/s)", +maxStep.toFixed(3));
  const trailMax = 6.2 * ((LAT.up + 30 + (LAT.jitter || 0)) / 1000 + 0.16) + 0.25;
  check(Math.hypot(prev[0] - real[0], prev[1] - real[1]) < trailMax, "it trails the real position by the trip plus the smoothing delay", [+Math.hypot(prev[0] - real[0], prev[1] - real[1]).toFixed(2), +trailMax.toFixed(2)]);
  await m.client(2).eval(() => { window.__ctx.__test.api.input.mz = 0; });

  log("3. a shot from client 2 (not the host) hurts client 1 through the host");
  const s1 = a.me;
  // Stand them face to face in the Plaza.
  await m.client(1).eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; A.placeAt(e, { x: 0, z: 22, yaw: Math.PI / 2 }); });
  await m.client(2).eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; A.placeAt(e, { x: -6, z: 22, yaw: -Math.PI / 2 }); e.drawT = 0; });
  await m.stepAll(16.67, 40);
  const hpBefore = (await snap(1)).slots[s1];
  await m.client(2).eval(() => { const A = window.__ctx.__test.api; A.input.fireTap = true; });
  await m.stepAll(16.67, 30 + Math.ceil((LAT.up + LAT.down + 2 * (LAT.jitter || 0)) / 16.67) * 2);      // long enough for the hit to go up and every result to come back down
  a = await snap(1); b = await snap(2);
  check(a.slots[s1] !== hpBefore, "host applied the damage", [hpBefore, a.slots[s1]]);
  check(a.slots[s1] === b.slots[s1], "both phones show the same health", [a.slots[s1], b.slots[s1]]);
  for (let i = 0; i < 12; i++) { await m.client(2).eval(() => { window.__ctx.__test.api.input.fireTap = true; }); await m.stepAll(16.67, 14); }
  a = await snap(1); b = await snap(2);
  check(/:x:/.test(a.slots[s1]) && /:x:/.test(b.slots[s1]), "client 1 was eliminated on both phones", [a.slots[s1], b.slots[s1]]);
  check(a.score.join() === b.score.join(), "scores agree", [a.score, b.score]);

  if (N >= 3) {
    log("4. a third person joins mid-match and is seated next round");
    await m.hub(() => { window.__hub.seat("3"); });
    await m.stepAll(16.67, 40);
    let c3 = await snap(3);
    check(c3.live && c3.started && c3.round === a.round, "joiner sees the running match", [c3.live, c3.phase, c3.round]);
    check(c3.me === -1, "joiner watches until the next round", c3.me);
    // Finish the round quickly: host ends it.
    await m.client(1).eval(() => { const A = window.__ctx.__test.api; if (A.G.phase === "live" || A.G.phase === "planted") A.hostEndRound(1, "time"); });
    await m.stepAll(16.67, 60 * 7);
    c3 = await snap(3); a = await snap(1);
    check(c3.me >= 0 && c3.round === a.round && c3.phase === a.phase, "joiner has a slot in the new round", [c3.me, c3.round, c3.phase]);
    check(a.slots.filter(s => !s.startsWith("bot")).length === 3, "three people, one bot", a.slots);
  }

  log("5. the host leaves: the next person carries the match on");
  const before = await snap(2);
  await m.hub(() => { window.__hub.unseat("1"); });
  await m.stepAll(16.67, 90);
  b = await snap(2);
  check(b.host && b.live, "client 2 is the host now", [b.host, b.live]);
  check(b.round === before.round && b.score.join() === before.score.join(), "same round and score", [b.round, b.score]);
  check(b.slots.filter(s => s.startsWith("bot")).length === (N >= 3 ? 2 : 3), "the leaver's seat went to a bot", b.slots);
  await m.stepAll(16.67, 60 * 12);
  const later = await snap(2);
  check(later.phase !== "idle", "the match keeps running under the new host", [later.phase, later.round]);
  const c1 = await snap(1);
  check(!c1.live && c1.started && c1.me === 0, "the person who left is back in a solo match", [c1.live, c1.phase, c1.me]);

  const stats = await m.hub(() => window.__hub.stats);
  log("hub", JSON.stringify(stats));
  check(stats.streamBytesMax <= 512 && stats.eventBytesMax <= 1024 && stats.refusedEvents === 0, "inside the stream and event limits", [stats.streamBytesMax, stats.eventBytesMax, stats.refusedEvents]);
  const errs = await m.errors();
  check(errs.length === 0, "no errors", errs.slice(0, 5));
  log(fails ? `FAILED ${fails} checks` : "ALL PASSED");
} finally { await browser.close(); srv.close(); }
process.exit(fails ? 1 : 0);

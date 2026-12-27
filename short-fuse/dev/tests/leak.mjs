// A long sitting: several matches back to back. GPU objects and the JS heap should settle, not climb.
import { startServer, launch, openClient } from "./lib.mjs";
const N = Number(process.argv[2] || 6);
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { const T = window.__ctx.__test; T.autoplay = true; });
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 4);
  await c.eval(() => { const A = window.__ctx.__test.api; A.botReset(A.ents[A.mySlot]); A.openBuy(false); window.__ctx.__test.noRender = true; });
  const mem = () => c.eval(() => { const A = window.__ctx.__test.api, m = A.renderer.info.memory; return { geo: m.geometries, tex: m.textures, prog: A.renderer.info.programs.length, heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null, dom: document.querySelectorAll("*").length, voices: A.sound.voices }; });
  console.log("start   ", JSON.stringify(await mem()));
  for (let m = 0; m < N; m++) {
    for (let i = 0; i < 1500; i++) { await c.step(16.67, 120); if (i % 20 === 5) { await c.eval(() => { window.__ctx.__test.noRender = false; }); await c.step(16.67, 2); await c.eval(() => { window.__ctx.__test.noRender = true; }); } if (await c.eval(() => window.__ctx.__test.api.G.phase === "over")) break; }
    console.log("match", m + 1, JSON.stringify(await mem()));
    await c.eval(() => { const A = window.__ctx.__test.api; A.startLocalMatch(); A.botReset(A.ents[A.mySlot]); }); await c.step(16.67, 4);
  }
  console.log("errors", JSON.stringify((await c.errors()).slice(0, 3)));
} finally { await browser.close(); srv.close(); }

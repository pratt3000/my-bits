// The same boot, start and ten seconds of play on every kind of phone and host the Bit may meet:
// small and large screens, three-button Android, landscape, an old app without the content safe area,
// storage switched off, a room object that says "solo", no floating-point render targets, a WebView that
// will not decode the packed photographs, and the two lower quality tiers.
import { startServer, launch, openClient } from "./lib.mjs";
const CASES = [
  ["iphone-17-pro", {}], ["iphone-17e", {}], ["android-3-button", {}], ["android-punch-hole", {}], ["landscape", {}],
  ["iphone-17-pro, old app frame", { legacy: "1" }], ["iphone-17-pro, storage off", { nostore: "1" }], ["iphone-17-pro, room says solo", { room: "solo" }],
  ["iphone-17-pro, no float targets", { ldr: "1" }],
  ["iphone-17-pro, photo textures refused", { flags: "noPhotos" }], ["iphone-17-pro, lowest tier", { flags: "tier:0" }], ["iphone-17-pro, middle tier", { flags: "tier:1" }],
];
const srv = await startServer(), browser = await launch();
let fails = 0;
try {
  for (const [label, extra] of CASES) {
    const phone = label.split(",")[0];
    let line = label.padEnd(36);
    try {
      const c = await openClient(browser, srv.base, { room: "none", phone, ...extra });
      await c.step(16.67, 3);
      await c.shot("var-" + label.replace(/[^a-z0-9]+/gi, "-") + "-menu");
      await c.page.touchscreen.tap(c.w * 0.5, c.h * 0.35);
      await c.step(16.67, 20);
      await c.eval(() => { window.__ctx.__test.api.openBuy(false); window.__ctx.__test.noRender = true; });
      await c.step(16.67, 60 * 9);
      await c.eval(() => { window.__ctx.__test.noRender = false; const A = window.__ctx.__test.api; A.input.fire = true; A.input.fireTap = true; });
      await c.step(16.67, 12);
      await c.shot("var-" + label.replace(/[^a-z0-9]+/gi, "-") + "-play");
      const st = await c.eval(() => { const A = window.__ctx.__test.api, r = A.renderer.info.render; return { phase: A.G.phase, round: A.G.round, playing: A.playing, calls: r.calls, hdr: A.GLX.hdr, shots: A.ents[A.mySlot].shots, hudBox: (() => { const el = document.querySelector(".sf-fire").getBoundingClientRect(); return [Math.round(el.left), Math.round(el.top), Math.round(el.right), Math.round(el.bottom)]; })(), win: [innerWidth, innerHeight] }; });
      const errs = await c.errors();
      const ok = st.playing && (st.phase === "live" || st.phase === "planted" || st.phase === "end") && errs.length === 0 && st.hudBox[2] <= st.win[0] && st.hudBox[3] <= st.win[1];
      if (!ok) fails++;
      line += (ok ? "ok   " : "FAIL ") + JSON.stringify(st) + (errs.length ? " errors " + JSON.stringify(errs.slice(0, 2)) : "");
      await c.page.close();
    } catch (e) { fails++; line += "FAIL " + String(e.message).slice(0, 200); }
    console.log(line);
  }
  console.log(fails ? "FAILED " + fails : "ALL PASSED");
} finally { await browser.close(); srv.close(); }

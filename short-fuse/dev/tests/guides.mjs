// The HUD against the phone's reserved areas: the status bar, the room's people-count band, Plethora's logo
// button, the home-swipe strip. Draws the guides and also measures: nothing the player must read or touch may overlap them.
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
let fails = 0;
try {
  for (const phone of ["iphone-17-pro", "android-3-button", "android-punch-hole"]) {
    const c = await openClient(browser, srv.base, { room: "solo", phone, guides: "1" });
    await c.eval(() => { window.__ctx.__test.noBots = true; });
    await c.page.touchscreen.tap(200, 300); await c.step(16.67, 20);
    await c.eval(() => { const A = window.__ctx.__test.api; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 60; A.G.liveAt = A.now() - 1; });
    await c.step(16.67, 20);
    await c.shot("guides-" + phone);
    const r = await c.eval(() => {
      const ctx = window.__ctx, ui = document.querySelector(".sf").getBoundingClientRect(), W = ui.width, H = ui.height;
      const logo = ctx.logoArea, safe = ctx.safeArea, content = ctx.contentSafeArea || safe;
      const box = (sel) => { const el = document.querySelector(sel); if (!el || el.hidden || el.offsetParent === null) return null; const b = el.getBoundingClientRect(); return { l: b.left - ui.left, t: b.top - ui.top, r: b.right - ui.left, b: b.bottom - ui.top }; };
      const hits = (a, z) => a && z && a.l < z.x + z.width && a.r > z.x && a.t < z.y + z.height && a.b > z.y;
      const out = { W, H, logo, safe, content, bad: [] };
      for (const sel of [".sf-top", ".sf-radar", ".sf-money", ".sf-stat", ".sf-ammo", ".sf-fire", ".sf-jump", ".sf-crouch", ".sf-reload", ".sf-swap", ".sf-buybtn", ".sf-feed"]) {
        const b = box(sel); if (!b) continue;
        if (logo && hits(b, logo)) out.bad.push(sel + " overlaps the logo button");
        if (b.t < content.top - 0.5 && !/stat|ammo|fire|jump|crouch|reload|swap/.test(sel)) out.bad.push(sel + " is above the content area (" + Math.round(b.t) + " < " + content.top + ")");
        if (b.b > H - safe.bottom + 0.5) out.bad.push(sel + " is in the home-swipe strip");
        if (b.l < safe.left - 0.5 || b.r > W - safe.right + 0.5) out.bad.push(sel + " is outside the side safe area");
      }
      return out;
    });
    if (r.bad.length) fails++;
    console.log(phone.padEnd(20), r.bad.length ? "FAIL " + JSON.stringify(r.bad) : "ok", JSON.stringify({ logo: r.logo, safe: r.safe, content: r.content }));
    await c.page.close();
  }
  console.log(fails ? "FAILED" : "ALL PASSED");
} finally { await browser.close(); srv.close(); }

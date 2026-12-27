// Free-camera stills: node tests/cam.mjs tag "x,y,z,tx,ty,tz[,fov]" ...   (or "x,y,z,down[,fov]")   env DEBUG=n, SCALE
import { startServer, launch, openClient } from "./lib.mjs";
const tag = process.argv[2] || "cam", specs = process.argv.slice(3);
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: "none", dpr: String(scale), phone: process.env.PHONE || "iphone-17-pro" }, { scale });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.clean = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval((d) => { const A = window.__ctx.__test.api; A.openBuy(false); A.U.uDebug.value = d; if (!process) {} }, Number(process.env.DEBUG || 0)).catch(() => {});
  await c.eval((d) => { window.__ctx.__test.api.U.uDebug.value = d; }, Number(process.env.DEBUG || 0));
  let i = 0;
  for (const sp of specs) {
    const v = sp.split(",");
    const cam = v[3] === "down" ? { x: +v[0], y: +v[1], z: +v[2], down: true, fov: +(v[4] || 60) } : { x: +v[0], y: +v[1], z: +v[2], tx: +v[3], ty: +v[4], tz: +v[5], fov: +(v[6] || 0) };
    await c.eval((cam) => { const T = window.__ctx.__test; T.cam = cam; T.noRender = false; }, cam);
    await c.step(16.67, 2);
    await c.shot(tag + "-" + (++i));
  }
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 5), null, 1));
  console.log("saved", i);
} finally { await browser.close(); srv.close(); }

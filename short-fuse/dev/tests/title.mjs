// The title screen, as a visitor first sees it.   node tests/title.mjs [tag]   env: SCALE, PHONE, T (seconds to let it run)
import { startServer, launch, openClient } from "./lib.mjs";
const tag = process.argv[2] || "title";
const srv = await startServer(), browser = await launch();
try {
  const scale = Number(process.env.SCALE || 1);
  const c = await openClient(browser, srv.base, { room: process.env.ROOM || "none", phone: process.env.PHONE || "iphone-17-pro", dpr: String(scale) }, { scale });
  await c.eval(() => { window.__ctx.__test.fastEye = true; });
  await c.step(16.67, Math.round(Number(process.env.T || 1) * 60));
  await c.shot(tag);
  const errs = await c.errors(); console.log("saved", tag, "errors", JSON.stringify(errs.slice(0, 4)));
} finally { await browser.close(); srv.close(); }

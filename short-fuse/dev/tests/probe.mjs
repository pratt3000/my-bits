// Scratch probe: evaluate a snippet against the test API in a booted solo client.
import { startServer, launch, openClient } from "./lib.mjs";
import fs from "node:fs";
const code = fs.readFileSync(process.argv[2], "utf8");
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: process.env.ROOM || "none" });
  await c.eval(() => { window.__ctx.__test.noRender = true; });
  if (!process.env.NOSTART) { await c.page.touchscreen.tap(200, 300); await c.step(16.67, 5); }
  const out = await c.eval(new Function("return (async () => { const A = window.__ctx.__test.api; const step = (n) => { for (let i = 0; i < n; i++) window.__step(16.6667, 1); };" + code + "})()"));
  console.log(typeof out === "string" ? out : JSON.stringify(out, null, 1));
  const errs = await c.errors(); if (errs.length) console.log("errors", JSON.stringify(errs.slice(0, 6), null, 1));
} finally { await browser.close(); srv.close(); }

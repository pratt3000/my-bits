import { startServer, launch } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 844 } });
  page.on("pageerror", (e) => console.log("PAGEERR", e.message));
  page.on("console", (m) => console.log("console", m.type(), m.text().slice(0, 300)));
  page.on("requestfailed", (r) => console.log("REQFAIL", r.url()));
  await page.goto(srv.base + "multi.html?n=2&phone=iphone-17e");
  await new Promise(r => setTimeout(r, 6000));
  console.log(await page.evaluate(() => ({ ready: window.__multiReady, n: (window.__clients || []).length, inited: (window.__clients || []).map(f => [!!f.contentWindow.__inited, f.contentWindow.__err || null, (f.contentWindow.__errors || []).slice(0, 3)]) })));
} finally { await browser.close(); srv.close(); }

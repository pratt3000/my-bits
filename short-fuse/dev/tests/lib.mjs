// Shared test plumbing: a static server over short-fuse/, headless Chromium (software GL),
// and helpers to open one harness client or several in one fake room.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire("/opt/node22/lib/node_modules/");
const { chromium } = require("playwright");
export const DEV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT = path.resolve(DEV, "..");
export const SHOTS = path.join(DEV, "shots");
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".ttf": "font/ttf", ".png": "image/png", ".css": "text/css" };
export function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x");
      const file = path.join(ROOT, decodeURIComponent(u.pathname));
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${srv.address().port}/dev/harness/`, close: () => srv.close() }));
  });
}

export async function launch() {
  return chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-angle=swiftshader", "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling"] });
}

const SIZES = { "iphone-17-pro": [402, 874], "iphone-17e": [390, 844], "android-3-button": [412, 915], "android-punch-hole": [384, 832], landscape: [874, 402] };

function watch(page, sink) {
  page.on("pageerror", (e) => sink.push("PAGE: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") { const t = m.text(); if (!/GPU stall|Failed to load resource/.test(t)) sink.push("console: " + t.slice(0, 500)); } });
}

// One client. params: { test: 1, room: "none"|"solo", phone, ... } -> query string.
export async function openClient(browser, base, params = {}, o = {}) {
  const phone = params.phone || "iphone-17-pro";
  const [w, h] = SIZES[phone];
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: o.scale || 1, hasTouch: true });
  const errs = []; watch(page, errs);
  await page.goto(base + "client.html?" + new URLSearchParams({ test: "1", ...params }).toString());
  await page.waitForFunction(() => window.__inited || window.__err, null, { timeout: o.timeout || 240000 });
  const err = await page.evaluate(() => window.__err);
  if (err) throw new Error("init failed: " + err);
  return {
    page, errs, w, h,
    step: (ms = 16.6667, n = 1) => page.evaluate(([ms, n]) => window.__step(ms, n), [ms, n]),
    eval: (fn, arg) => page.evaluate(fn, arg),
    shot: (name, opt = {}) => page.screenshot({ path: path.join(SHOTS, name + ".png"), timeout: 300000, ...opt }),
    errors: async () => errs.concat(await page.evaluate(() => window.__errors)),
    events: () => page.evaluate(() => window.__events.map(e => e.n)),
  };
}

// Several clients in one fake room (iframes of one page). Returns per-client frame handles.
export async function openMulti(browser, base, n, params = {}, o = {}) {
  const phone = params.phone || "iphone-17-pro";
  const [w, h] = SIZES[phone];
  const page = await browser.newPage({ viewport: { width: n * (w + 6), height: h }, deviceScaleFactor: 1, hasTouch: true });
  const errs = []; watch(page, errs);
  await page.goto(base + "multi.html?" + new URLSearchParams({ n: String(n), ...params }).toString());
  await page.waitForFunction(() => window.__multiReady && window.__allInited(), null, { timeout: o.timeout || 300000 });
  const frames = page.frames().filter(f => /client\.html/.test(f.url())).sort((a, b) => Number(new URL(a.url()).searchParams.get("cid")) - Number(new URL(b.url()).searchParams.get("cid")));
  for (const f of frames) { const e = await f.evaluate(() => window.__err); if (e) throw new Error("client init failed: " + e); }
  return {
    page, frames, errs, w, h,
    stepAll: (ms = 16.6667, count = 1) => page.evaluate(([ms, c]) => window.__stepAll(ms, c), [ms, count]),
    hub: (fn, arg) => page.evaluate(fn, arg),
    client: (k) => ({ eval: (fn, arg) => frames[k - 1].evaluate(fn, arg) }),
    shot: (name, opt = {}) => page.screenshot({ path: path.join(SHOTS, name + ".png"), timeout: 300000, ...opt }),
    errors: async () => errs.concat(await page.evaluate(() => window.__errorsAll())),
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

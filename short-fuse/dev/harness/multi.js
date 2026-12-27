// Several clients in one fake room, stepped in lockstep on one virtual clock.
// Query: n (clients, default 2), phone, src, man, lat.<k>={"up":..,"down":..,"jitter":..}, plus
// anything else, which is passed through to every client.
import { createHub } from "./hub.js";
import { PHONES } from "./fakectx.js";

const q = new URLSearchParams(location.search);
const n = Number(q.get("n") || 2);
const phone = q.get("phone") || "iphone-17-pro";
const P = PHONES[phone];
const manifest = await (await fetch(q.get("man") || "../../plethora.json", { cache: "no-store" })).json();
const hub = (window.__hub = createHub({ room: manifest.room, seed: q.get("seed") || undefined }));
window.__clients = [];
for (let k = 1; k <= n; k++) {
  const f = document.createElement("iframe");
  f.width = P.w; f.height = P.h; f.style.left = (k - 1) * (P.w + 6) + "px";
  const p = new URLSearchParams(q);
  p.set("room", "hub"); p.set("cid", String(k)); p.set("test", "1"); p.set("phone", phone);
  if (q.get("lat." + k)) p.set("lat", q.get("lat." + k));
  if (q.get("name." + k)) p.set("name", q.get("name." + k));
  f.src = "client.html?" + p.toString();
  document.body.appendChild(f);
  window.__clients.push(f);
}
window.__win = (k) => window.__clients[k - 1].contentWindow;
window.__allInited = () => window.__clients.every(f => f.contentWindow.__inited || f.contentWindow.__err);
window.__stepAll = (ms, count = 1) => {
  for (let i = 0; i < count; i++) {
    hub.advance(ms);
    for (const f of window.__clients) if (f.contentWindow.__step) f.contentWindow.__step(ms, 1);
  }
  return hub.now;
};
window.__errorsAll = () => window.__clients.map((f, i) => (f.contentWindow.__errors || []).map(e => "c" + (i + 1) + ": " + e)).flat();
window.__multiReady = true;

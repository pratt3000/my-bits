// One harness client: builds the fake ctx, loads the Bit as a classic script and runs init.
// Query: src, man, test=1, phone, room=none|solo|hub, cid, legacy=1, nostore=1, guides=1,
// dpr, name, lobbyoff=1, nokit=1, t.<knob>=<json>.
import { makeCtx, PHONES } from "./fakectx.js";
import { soloRoom } from "./hub.js";

const q = new URLSearchParams(location.search);
const flag = (k) => q.get(k) === "1";
window.__errors = [];
window.__events = [];
window.addEventListener("error", (e) => window.__errors.push("error: " + (e.error && e.error.stack || e.message)));
window.addEventListener("unhandledrejection", (e) => window.__errors.push("rejection: " + (e.reason && e.reason.stack || e.reason)));

// A plain version of the lobby kit: enough to exercise open/close, seats, Ready and the pill.
function makeKit(c, lobby, theme) {
  if (flag("nokit")) return null;
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:50000;";
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const t = Object.assign({ accent: "#f5efe1", onAccent: "#111", surface: "#111", onSurface: "#f5efe1", muted: "#999", font: "system-ui", radius: 14 }, theme || {});
  const handlers = {};
  const kit = {
    view: "closed",
    open() { if (lobby.state === "off" || lobby.started) return false; kit.view = lobby.state === "idle" ? "rooms" : "lobby"; draw(); emit("open"); return true; },
    close() { if (kit.view !== "closed") { kit.view = "closed"; draw(); emit("close"); } },
    destroy() { host.remove(); },
    on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); return () => {}; },
    _emit: (name, p) => emit(name, p),
  };
  const emit = (name, p) => { for (const fn of handlers[name] || []) fn(p); };
  function draw() {
    const seated = lobby.state === "seated" || lobby.state === "joining";
    const room = c && c.room;
    const count = room ? room.players.length : 0;
    let html = `<style>*{box-sizing:border-box;font-family:${t.font}} .pill{position:absolute;right:14px;top:calc(var(--plethora-safe-top,0px) + 6px);height:32px;padding:0 12px;border-radius:16px;background:${t.surface};color:${t.onSurface};display:flex;align-items:center;gap:8px;pointer-events:auto;font-size:13px} .panel{position:absolute;left:24px;right:24px;top:30%;padding:18px;border-radius:${t.radius}px;background:${t.surface};color:${t.onSurface};pointer-events:auto} button{font:inherit;border:0;border-radius:${t.radius}px;padding:10px 14px;margin:6px 6px 0 0;background:${t.accent};color:${t.onAccent}} .m{color:${t.muted};font-size:12px}</style>`;
    if (seated) html += `<div class="pill" data-kit="pill">${count} here</div>`;
    if (kit.view === "rooms") html += `<div class="panel" data-kit="rooms"><b>Play together</b><div class="m">${lobby.rooms.length} open rooms</div><button data-a="create">Create room</button><button data-a="join">Join</button><button data-a="close">Close</button></div>`;
    if (kit.view === "lobby" && seated && !lobby.started) {
      const r = lobby.readiness;
      html += `<div class="panel" data-kit="lobby"><b>Lobby</b>${(room ? room.players : []).map(p => `<div>${p.name}${p.isYou ? " (you)" : ""}${r && r.playerIds.includes(p.id) ? " · ready" : ""}</div>`).join("")}<button data-a="ready">Ready</button><button data-a="leave">Leave</button></div>`;
    }
    root.innerHTML = html;
    for (const b of root.querySelectorAll("button")) b.addEventListener("click", () => {
      const a = b.dataset.a;
      if (a === "create") lobby.create({ open: true }); else if (a === "join") lobby.join("r1"); else if (a === "ready") lobby.start(); else if (a === "leave") lobby.leave(); else kit.close();
    });
    const pill = root.querySelector(".pill"); if (pill) pill.addEventListener("click", () => lobby.people());
  }
  lobby.on("state", (s) => { if ((s === "joining" || s === "seated") && !lobby.started) kit.view = "lobby"; if (s === "idle" && kit.view === "lobby") kit.view = "closed"; draw(); });
  lobby.on("readiness", draw);
  lobby.on("started", () => { kit.view = "closed"; draw(); emit("close"); });
  if (c) { c.kit = kit; c.room.on("join", draw); c.room.on("leave", draw); }
  draw();
  return kit;
}

async function main() {
  const phone = q.get("phone") || "iphone-17-pro";
  const P = PHONES[phone];
  const container = document.getElementById("bit");
  container.style.width = P.w + "px"; container.style.height = P.h + "px";
  const manifest = await (await fetch(q.get("man") || "../../plethora.json", { cache: "no-store" })).json();
  const tune = {};
  for (const [k, v] of q) if (k.startsWith("t.")) tune[k.slice(2)] = JSON.parse(v);
  const roomMode = q.get("room") || "none";
  const cid = q.get("cid") || "1";
  const onError = (m) => window.__errors.push(m);
  let room;
  if (roomMode === "solo") room = soloRoom({ makeKit, lobbyOff: flag("lobbyoff"), noLobby: flag("nolobby") });
  else if (roomMode === "hub") room = window.parent.__hub.attach(cid, { onError, makeKit, name: q.get("name") || ("Player " + cid), lat: JSON.parse(q.get("lat") || "{}") });
  const env = makeCtx({ container, manifest, phone, test: flag("test"), legacyFrame: flag("legacy"), storageOff: flag("nostore"), ldr: flag("ldr"), flags: q.get("flags") || "", dpr: Number(q.get("dpr") || 1), username: q.get("name") || "", tune, room, roomBit: !!manifest.room });
  window.__ctx = env.ctx; window.__env = env;
  if (flag("guides")) drawGuides(env.ctx, P);
  await new Promise((resolve, reject) => { const s = document.createElement("script"); s.src = (q.get("src") || "../../main.js") + "?v=" + Date.now(); s.onload = resolve; s.onerror = () => reject(new Error("could not load the Bit source")); document.head.appendChild(s); });
  if (!window.plethoraBit || typeof window.plethoraBit.init !== "function") throw new Error("source did not assign window.plethoraBit.init");
  if (flag("test")) window.__step = (ms, n = 1) => { for (let i = 0; i < n; i++) env.frame(ms); return env.clock.now; };
  else { let last = performance.now(); const tick = (now) => { env.frame(Math.min(250, now - last)); last = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
  await window.plethoraBit.init(env.ctx);
  window.__inited = true;
}

function drawGuides(ctx, P) {
  const g = document.getElementById("guides");
  g.style.display = "block"; g.style.width = P.w + "px"; g.style.height = P.h + "px";
  const box = (x, y, w, h, css) => { const d = document.createElement("div"); d.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;${css}`; g.appendChild(d); };
  const a = ctx.contentSafeArea ?? ctx.safeArea;
  box(a.left, a.top, P.w - a.left - a.right, P.h - a.top - a.bottom, "border:1px dashed rgba(0,255,255,.8)");
  box(0, 0, P.w, ctx.safeArea.top, "background:rgba(255,0,0,.25)");
  if (ctx.logoArea) box(ctx.logoArea.x, ctx.logoArea.y, ctx.logoArea.width, ctx.logoArea.height, "background:rgba(255,0,255,.45);border-radius:50%");
  box(P.w / 2 - 62, 12, 124, 36, "background:#000;border-radius:18px");
}

main().catch((e) => { window.__err = String(e && e.stack || e); window.__errors.push("init: " + window.__err); });

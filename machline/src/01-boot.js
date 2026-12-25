// Plethora Bit · docs and draft upload: https://agent.plethora.studio/v1/agent/start.md
window.plethoraBit = {
  meta: { title: "Machline", runtime: "plethora-bit@2" },
  async init(ctx) {
    const TEST = window.__machTest || null;
    const PI = Math.PI, TAU = PI * 2, hyp = Math.hypot;
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t, damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
    const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
    const mulberry = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const rnd = Math.random, pick = (a) => a[Math.floor(rnd() * a.length)], num = (n) => Math.round(n).toLocaleString("en-US");
    const fmtTime = (ms) => { const s = Math.max(0, ms) / 1000, m = Math.floor(s / 60); return m + ":" + (s % 60).toFixed(2).padStart(5, "0"); };
    // Course shape, shared with the terrain generator
    /*COURSE*/

    // ================= surfaces, styles, loader =================
    const canvas = ctx.createCanvas({ touchAction: "none" }); canvas.style.pointerEvents = "none";
    const hudCanvas = ctx.createCanvas2D({ touchAction: "none" }); hudCanvas.style.pointerEvents = "none"; const hud = hudCanvas.getContext("2d");
    const root = ctx.createRoot({ touchAction: "none" });
    const area = () => ctx.contentSafeArea || ctx.safeArea || { top: 0, right: 0, bottom: 120, left: 0 };
    const FONT = `"Avenir Next","Montserrat","Futura","Century Gothic",system-ui,sans-serif`;
    const style = document.createElement("style");
    style.textContent = `
      .mc { position:absolute; inset:0; overflow:hidden; color:#fff; -webkit-user-select:none; user-select:none; -webkit-tap-highlight-color:transparent; -webkit-touch-callout:none; font-family:${FONT}; }
      .mc * { box-sizing:border-box; margin:0; } .mc .off { display:none !important; }
      .mc-load { position:absolute; inset:0; display:flex; flex-direction:column; justify-content:flex-end; padding:0 26px 170px; gap:14px; background:linear-gradient(180deg,#27405c 0%,#a88a78 44%,#ffc27a 60%,#40303a 61%,#10141c 100%); transition:opacity .7s; }
      .mc-title { font-size:54px; line-height:.9; font-weight:800; letter-spacing:-2.5px; } .mc-load p { font-size:15px; font-weight:600; opacity:.85; }
      .mc-bar { width:180px; height:3px; background:rgba(255,255,255,.28); } .mc-bar i { display:block; height:100%; width:0; background:#fff; transition:width .25s; }
      .mc-pads,.mc-screen { position:absolute; inset:0; pointer-events:none; }
      .mc-stick { position:absolute; pointer-events:auto; touch-action:none; }
      .mc-ring { position:absolute; width:116px; height:116px; border-radius:50%; border:1.5px solid rgba(255,255,255,.42); background:radial-gradient(circle,rgba(0,0,0,.02) 40%,rgba(0,0,0,.20)); pointer-events:none; }
      .mc-nub { position:absolute; left:36px; top:36px; width:44px; height:44px; border-radius:50%; background:rgba(255,255,255,.88); box-shadow:0 3px 12px rgba(0,0,0,.35); }
      .mc-pad { position:absolute; pointer-events:auto; touch-action:none; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:14px; background:rgba(10,16,24,.34); border:1.5px solid rgba(255,255,255,.5); }
      .mc-pad.on { background:rgba(255,255,255,.85); color:#101820; } .mc-pad.dim { opacity:.35; }
      .mc-pause { position:absolute; pointer-events:auto; width:44px; height:44px; border:0; border-radius:50%; background:rgba(10,16,24,.34); color:#fff; font:inherit; font-weight:800; font-size:15px; }
      .mc-screen > * { pointer-events:auto; }
      .mc-top { position:absolute; pointer-events:none; }
      .mc-foot { position:absolute; display:flex; flex-direction:column; gap:10px; }
      .mc-btn { appearance:none; border:0; border-radius:14px; min-height:50px; padding:0 16px; font:inherit; font-weight:700; font-size:17px; color:#fff; background:rgba(12,18,28,.62); }
      .mc-btn.go { background:#fff; color:#111a26; font-size:22px; font-weight:800; min-height:60px; } .mc-btn[disabled] { opacity:.45; } .mc-btn:active { filter:brightness(.82); }
      .mc-row { display:flex; gap:10px; } .mc-row > * { flex:1; min-width:0; }
      .mc-sheet { position:absolute; left:0; right:0; bottom:0; background:rgba(12,17,26,.90); border-radius:22px 22px 0 0; display:flex; flex-direction:column; }
      .mc-head { display:flex; justify-content:space-between; align-items:center; padding:16px 20px 8px; } .mc-head h2 { font-size:26px; font-weight:800; letter-spacing:-.6px; }
      .mc-list { flex:1; overflow-y:auto; touch-action:pan-y; padding:0 20px 14px; }
      .mc-item { width:100%; appearance:none; border:0; background:none; color:inherit; font:inherit; text-align:left; display:flex; gap:14px; align-items:center; padding:13px 0; border-bottom:1px solid rgba(255,255,255,.13); min-height:62px; }
      .mc-item b { display:block; font-size:18px; font-weight:700; } .mc-item span { font-size:14px; line-height:1.3; color:#c3ccd8; } .mc-item .r { margin-left:auto; text-align:right; white-space:nowrap; font-weight:700; font-size:15px; }
      .mc-item.dim { opacity:.45; } .mc-st { color:#ffd27a; letter-spacing:2px; font-size:16px; }
      .mc-kv { display:flex; justify-content:space-between; font-size:16px; font-weight:600; padding:8px 0; border-bottom:1px solid rgba(255,255,255,.12); }
      .mc-bars { display:grid; grid-template-columns:auto 1fr; gap:6px 12px; font-size:14px; font-weight:600; align-items:center; } .mc-bars i { height:4px; border-radius:2px; background:rgba(255,255,255,.25); display:block; } .mc-bars u { display:block; height:100%; border-radius:2px; background:#fff; }
      .mc-hint { position:absolute; left:8%; right:8%; text-align:center; font-weight:700; font-size:17px; line-height:1.3; text-shadow:0 1px 10px rgba(0,0,0,.7); pointer-events:none; }
    `; root.appendChild(style);
    const ui = document.createElement("div"); ui.className = "mc"; ui.style.pointerEvents = "none"; root.appendChild(ui);
    const el = (tag, cls, parent, html) => { const n = document.createElement(tag); n.className = cls; if (html != null) n.innerHTML = html; (parent || ui).appendChild(n); return n; };
    const loading = el("div", "mc-load", ui, `<div class="mc-title">Machline</div><p>Carving the mountains</p><div class="mc-bar"><i></i></div>`), loadBar = loading.querySelector("i"), loadMsg = loading.querySelector("p");
    const breathe = () => new Promise((r) => ctx.timeout(r, 16)), step = async (p, m) => { loadBar.style.width = p + "%"; if (m) loadMsg.textContent = m; await breathe(); };
    ctx.platform.ready();
    let dead = false; const fatal = (stage, e) => { if (dead) return; dead = true; console.error("Machline " + stage, e && e.stack ? e.stack : e); loading.classList.remove("off"); loading.style.opacity = 1; loadMsg.textContent = "This device could not start the 3D world. Close it and try again."; };
    let THREE; try { THREE = await ctx.importModule("three", "0.164.1"); } catch (e) { fatal("three", e); return; }
    await step(12);

    // ================= unpack =================
    function inflate(src, size) { // raw DEFLATE
      const out = new Uint8Array(size); let ip = 0, op = 0, bb = 0, bn = 0;
      const need = (n) => { while (bn < n) { bb |= src[ip++] << bn; bn += 8; } }, bits = (n) => { if (!n) return 0; need(n); const v = bb & ((1 << n) - 1); bb >>>= n; bn -= n; return v; };
      const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
      const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
      const huff = (len) => { const n = new Uint16Array(16), o = new Uint16Array(16), sym = new Uint16Array(len.length); for (const l of len) n[l]++; n[0] = 0; for (let i = 1; i < 16; i++) o[i] = o[i - 1] + n[i - 1]; for (let i = 0; i < len.length; i++) if (len[i]) sym[o[len[i]]++] = i; return { n, sym }; };
      const dec = (h) => { let code = 0, first = 0, ix = 0; for (let l = 1; l < 16; l++) { if (!bn) { bb = src[ip++]; bn = 8; } code |= bb & 1; bb >>>= 1; bn--; const c = h.n[l]; if (code - c < first) return h.sym[ix + (code - first)]; ix += c; first = (first + c) << 1; code <<= 1; } throw new Error("bad model data"); };
      for (;;) { const last = bits(1), type = bits(2);
        if (type === 0) { bb = 0; bn = 0; const n = src[ip] | (src[ip + 1] << 8); ip += 4; out.set(src.subarray(ip, ip + n), op); ip += n; op += n; }
        else { let L, D; if (type === 1) { const a = new Uint8Array(288); a.fill(8, 0, 144); a.fill(9, 144, 256); a.fill(7, 256, 280); a.fill(8, 280); L = huff(a); D = huff(new Uint8Array(30).fill(5)); }
          else { const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, c = new Uint8Array(19), O = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]; for (let i = 0; i < nc; i++) c[O[i]] = bits(3); const h = huff(c), a = new Uint8Array(nl + nd); let i = 0;
            while (i < nl + nd) { const v = dec(h); if (v < 16) a[i++] = v; else { const p = v === 16 ? a[i - 1] : 0; let n = v === 16 ? 3 + bits(2) : v === 17 ? 3 + bits(3) : 11 + bits(7); while (n--) a[i++] = p; } } L = huff(a.subarray(0, nl)); D = huff(a.subarray(nl)); }
          for (;;) { const v = dec(L); if (v < 256) out[op++] = v; else if (v === 256) break; else { let n = LB[v - 257] + bits(LX[v - 257]); const d = dec(D), back = DB[d] + bits(DX[d]); while (n--) { out[op] = out[op - back]; op++; } } } }
        if (last) return out; }
    }

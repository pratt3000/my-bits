// Plethora Bit · docs and draft upload: https://agent.plethora.studio/v1/agent/start.md
/*
 * Gridburn
 * Open-city street racing in Port Calder, an invented harbor town at dusk.
 * Free roam, circuits, sprints, speed gates, patrol chases, a garage and an
 * eight-driver ladder. Every car, building, sign and sound is generated here.
 *
 * Runtime: plethora-bit@2      Renderer: three@0.164.1
 * Heading convention: forward = (sin h, cos h), right = (-cos h, sin h).
 */
window.plethoraBit = {
  meta: {
    title: "Gridburn",
    runtime: "plethora-bit@2",
    tags: ["racing", "3d", "cars", "open-world", "arcade"],
    permissions: ["audio", "backgroundMusic", "haptics", "storage"]
  },

  async init(ctx) {
    "use strict";

    // =====================================================================
    // 1. Helpers
    // =====================================================================
    const PI = Math.PI, TAU = PI * 2;
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const lerp = (a, b, t) => a + (b - a) * t;
    const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
    const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
    const hyp = Math.hypot;
    function mulberry(a) {
      return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    }
    const rnd = Math.random;
    const pick = (a, r) => a[Math.floor((r || rnd)() * a.length)];
    const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
    const num = (n) => Math.round(n).toLocaleString("en-US");
    const fmtTime = (ms) => { const s = ms / 1000, m = Math.floor(s / 60);
      return m + ":" + (s - m * 60).toFixed(2).padStart(5, "0"); };
    const TEST = window.__gridburnTest || null; // set only by the repo's headless harness

    // =====================================================================
    // 2. Surfaces and the first frame
    // =====================================================================
    const canvas = ctx.createCanvas({ touchAction: "none" });
    canvas.style.width = "100%"; canvas.style.height = "100%"; canvas.style.display = "block";
    const hudCanvas = ctx.createCanvas2D({ touchAction: "none" });
    hudCanvas.style.pointerEvents = "none";
    const hud = hudCanvas.getContext("2d");
    const root = ctx.createRoot({ touchAction: "none" });
    root.style.pointerEvents = "none";
    const area = () => ctx.contentSafeArea || ctx.safeArea || { top: 0, right: 0, bottom: 120, left: 0 };

    const style = document.createElement("style");
    style.textContent = `
      .gb { position:absolute; inset:0; overflow:hidden; color:#f3f0ff; -webkit-user-select:none; user-select:none;
        -webkit-tap-highlight-color:transparent; -webkit-touch-callout:none;
        font-family:"Avenir Next Condensed","Roboto Condensed","sans-serif-condensed","Arial Narrow",system-ui,sans-serif; }
      .gb * { box-sizing:border-box; margin:0; }
      .gb .off { display:none !important; }
      .gb-load { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px;
        background:linear-gradient(180deg,#5a7290 0%,#c9a27a 50%,#f3b562 76%,#2a2320 77%,#0e0c0b 100%); transition:opacity .6s; }
      .gb-logo { font-size:62px; line-height:.86; font-weight:900; font-style:italic; letter-spacing:-1px; color:#fff;
        text-shadow:0 0 26px rgba(255,120,84,.75), 0 3px 0 #ff6a4d; }
      .gb-sub { font-size:12px; letter-spacing:4px; font-weight:700; color:#8ff5e4; text-transform:uppercase; }
      .gb-barw { width:150px; height:3px; background:rgba(255,255,255,.2); overflow:hidden; }
      .gb-barw i { display:block; height:100%; width:0%; background:#8ff5e4; transition:width .25s; }
      .gb-screen { position:absolute; inset:0; pointer-events:none; }
      .gb-screen > * { pointer-events:auto; }
      .gb-top { position:absolute; display:flex; justify-content:space-between; align-items:flex-start; pointer-events:none; }
      .gb-purse { text-align:right; font-weight:800; font-size:20px; line-height:1.15; text-shadow:0 2px 8px #000; }
      .gb-purse small { display:block; font-size:12px; color:#ffb199; letter-spacing:.5px; }
      .gb-panel { position:absolute; display:flex; flex-direction:column; gap:8px; }
      .gb-btn { appearance:none; border:0; color:#fff; font:inherit; font-weight:800; font-size:18px; min-height:48px; padding:0 18px;
        background:rgba(24,20,18,.80); clip-path:polygon(12px 0,100% 0,calc(100% - 12px) 100%,0 100%); letter-spacing:.3px; }
      .gb-btn:active { filter:brightness(1.5); }
      .gb-btn.hot { background:#ff5a3c; color:#fff; font-size:27px; font-style:italic; font-weight:900; min-height:62px; }
      .gb-btn.teal { background:#0fae9b; }
      .gb-btn[disabled] { opacity:.42; }
      .gb-row { display:flex; gap:8px; } .gb-row > * { flex:1; min-width:0; } .gb-row.q .gb-btn { padding:0 4px; font-size:16px; }
      .gb-sheet { position:absolute; background:rgba(18,15,14,.94); display:flex; flex-direction:column; border-top:3px solid #ff5a3c; }
      .gb-head { display:flex; justify-content:space-between; align-items:center; padding:10px 14px 8px; }
      .gb-head h2 { font-size:28px; font-weight:900; font-style:italic; }
      .gb-x { appearance:none; border:0; background:rgba(255,255,255,.1); color:#fff; font:inherit; font-weight:800; font-size:15px; min-width:64px; height:44px; }
      .gb-list { flex:1; overflow-y:auto; -webkit-overflow-scrolling:touch; touch-action:pan-y; padding:0 14px 14px; }
      .gb-item { width:100%; appearance:none; border:0; border-bottom:1px solid rgba(255,255,255,.12); background:none; color:inherit; font:inherit;
        display:flex; align-items:center; gap:12px; text-align:left; padding:11px 2px; min-height:56px; }
      .gb-item:active { background:rgba(255,255,255,.08); }
      .gb-item b { display:block; font-size:19px; font-weight:800; } .gb-item span { font-size:14px; color:#c9bfb2; line-height:1.25; }
      .gb-item .r { margin-left:auto; text-align:right; font-weight:800; font-size:16px; white-space:nowrap; color:#8ff5e4; }
      .gb-item .n { width:34px; font-size:30px; font-weight:900; font-style:italic; color:#ff5a3c; text-align:center; flex:none; }
      .gb-item.dim { opacity:.5; }
      .gb-sw { width:42px; height:42px; border:2px solid transparent; padding:0; border-radius:50%; flex:none; }
      .gb-sw.on { border-color:#fff; }
      .gb-stat { display:flex; align-items:center; gap:8px; font-size:14px; font-weight:700; color:#e4d9c8; }
      .gb-stat em { font-style:normal; width:64px; } .gb-stat i { flex:1; height:5px; background:rgba(255,255,255,.16); display:block; }
      .gb-stat i u { display:block; height:100%; background:#8ff5e4; }
      .gb-car { text-align:center; text-shadow:0 2px 10px #000; } .gb-car b { font-size:31px; font-weight:900; font-style:italic; display:block; line-height:1; }
      .gb-pads { position:absolute; inset:0; }
      .gb-steer { position:absolute; pointer-events:auto; touch-action:none; }
      .gb-pad { position:absolute; pointer-events:auto; touch-action:none; border-radius:50%; display:flex; align-items:center; justify-content:center;
        font-weight:900; font-size:15px; font-style:italic; color:#fff; background:rgba(20,16,14,.5); border:2px solid rgba(255,255,255,.34); }
      .gb-pad.on { background:rgba(255,90,60,.75); border-color:#fff; }
      .gb-pad.b { border-color:#46e8d2; } .gb-pad.b.on { background:rgba(30,190,170,.8); }
      .gb-pad.f { border-color:#c79bff; } .gb-pad.f.on { background:rgba(140,90,230,.8); }
      .gb-track { position:absolute; height:44px; border-radius:22px; background:linear-gradient(90deg,rgba(255,244,226,.22),rgba(20,16,14,.30) 50%,rgba(255,244,226,.22)); border:1.5px solid rgba(255,244,226,.34); pointer-events:none; }
      .gb-track::before,.gb-track::after { content:"\\2039"; position:absolute; top:50%; left:12px; transform:translateY(-56%); font-size:28px; font-weight:900; color:#fff; opacity:.75; } .gb-track::after { content:"\\203A"; left:auto; right:12px; } .gb-track.ar .gb-nub { opacity:.35; }
      .gb-nub { position:absolute; width:38px; height:38px; border-radius:50%; background:#fff3dc; box-shadow:0 2px 10px rgba(0,0,0,.4); top:1.5px; left:50%; margin-left:-19px; }
      .gb-pause { position:absolute; pointer-events:auto; width:46px; height:46px; border:0; color:#fff; font:inherit; font-weight:900; font-size:18px; background:rgba(20,16,14,.55); border-radius:50%; }
      .gb-prompt { position:absolute; left:50%; transform:translateX(-50%); pointer-events:auto; white-space:nowrap; }
      .gb-res { text-align:center; padding:16px 16px 4px; } .gb-res h1 { font-size:46px; line-height:.95; font-weight:900; font-style:italic; }
      .gb-res p { font-size:16px; color:#e4d9c8; margin-top:6px; }
      .gb-kv { display:flex; justify-content:space-between; font-size:17px; font-weight:700; padding:7px 0; border-bottom:1px solid rgba(255,255,255,.1); }
      .gb-kv b { color:#8ff5e4; }
      .gb-hint { position:absolute; left:50%; transform:translateX(-50%); font-weight:800; font-size:18px; text-align:center; width:84%;
        text-shadow:0 2px 10px #000,0 0 3px #000; pointer-events:none; transition:opacity .4s; }
    `;
    root.appendChild(style);
    const ui = document.createElement("div");
    ui.className = "gb";
    ui.style.pointerEvents = "none";
    root.appendChild(ui);
    function el(tag, cls, parent, html) {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (html != null) n.innerHTML = html;
      (parent || ui).appendChild(n);
      return n;
    }
    const loading = el("div", "gb-load", ui,
      `<div class="gb-logo">GRIDBURN</div><div class="gb-sub">Port Calder after rain</div><div class="gb-barw"><i></i></div>`);
    const loadBar = loading.querySelector("i");
    ctx.markVisualReady("title");
    ctx.platform.ready();
    const breathe = () => new Promise((r) => ctx.timeout(r, 16));

    let THREE;
    async function loadEngine() {
      try { return await ctx.importModule("three", "0.164.1"); }
      catch (e) { await new Promise((r) => ctx.timeout(r, 900)); return ctx.importModule("three", "0.164.1"); }
    }
    function fatal(stage, e) {
      ctx.platform.error({ stage, message: String((e && e.message) || e) });
      loading.style.opacity = 1; loading.classList.remove("off");
      loading.innerHTML = `<div class="gb-logo">GRIDBURN</div><div style="padding:0 30px;text-align:center;font-size:17px">Could not start (${stage}).<br>Close and reopen to try again.</div>`;
    }
    try { THREE = await loadEngine(); } catch (e) { fatal("engine download", e); return; }
    loadBar.style.width = "25%"; await breathe();

    // =====================================================================
    // 3. The city graph. Roads are edges with a centreline and a half-width;
    //    everything else (walls, traffic, AI, minimap) derives from it.
    // =====================================================================
    const N = 7, SP = 210;
    const nodes = [], edges = [];
    const addNode = (x, z, tag) => { const n = { id: nodes.length, x, z, tag, links: [], trim: 0 }; nodes.push(n); return n; };
    const W = (u, v) => ({
      x: (u - 3) * SP + 38 * Math.sin(v * 1.05 + 0.6) + 22 * Math.sin(u * 1.7 + v * 0.8),
      z: (v - 3) * SP + 34 * Math.sin(u * 0.95 + 1.9) + 20 * Math.sin(v * 1.9 - u * 0.6)
    });
    const KIND = { street: 0, avenue: 1, ring: 2, alley: 3 };
    const HW = [7.5, 11, 13, 5], SW = [4, 4.5, 2.6, 1.2], LANES = [2, 3, 3, 1];
    function resample(pts, step) {
      const out = [pts[0]]; let cum = 0; const c = [0];
      for (let i = 1; i < pts.length; i++) { cum += hyp(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); c.push(cum); }
      const n = Math.max(2, Math.round(cum / step)); let k = 1;
      for (let i = 1; i < n; i++) {
        const d = (cum * i) / n; while (c[k] < d) k++;
        const t = (d - c[k - 1]) / (c[k] - c[k - 1] || 1);
        out.push({ x: lerp(pts[k - 1].x, pts[k].x, t), z: lerp(pts[k - 1].z, pts[k].z, t) });
      }
      out.push(pts[pts.length - 1]); return out;
    }
    function addEdge(a, b, fn, kind) {
      const raw = []; for (let i = 0; i <= 40; i++) raw.push(fn(i / 40));
      raw[0] = { x: a.x, z: a.z }; raw[40] = { x: b.x, z: b.z };
      const pts = resample(raw, 9), cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hyp(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
      const e = { id: edges.length, a, b, pts, cum, len: cum[cum.length - 1], kind, hw: HW[kind], sw: SW[kind], lanes: LANES[kind] };
      edges.push(e); a.links.push(e); b.links.push(e); return e;
    }
    const grid = [];
    for (let i = 0; i < N; i++) { grid.push([]); for (let j = 0; j < N; j++) { const p = W(i, j); grid[i].push(addNode(p.x, p.z, "g")); } }
    const gn = (i, j) => grid[i][j];
    const cutU = new Set(["1,2", "4,5"]), cutV = new Set(["5,1"]);
    const alleyBlocks = [[0, 0], [2, 1], [3, 3], [0, 3], [5, 3], [2, 4], [3, 0], [1, 4], [5, 0], [0, 5]];
    const splitU = new Map();
    for (const [i, j] of alleyBlocks) for (const jj of [j, j + 1]) {
      const key = i + "," + jj;
      if (!splitU.has(key)) { const p = W(i + 0.5, jj); splitU.set(key, addNode(p.x, p.z, "m")); }
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N - 1; i++) {
      const key = i + "," + j; if (cutU.has(key)) continue;
      const kind = j === 3 ? 1 : 0, m = splitU.get(key);
      if (m) {
        addEdge(gn(i, j), m, (t) => W(i + t * 0.5, j), kind); addEdge(m, gn(i + 1, j), (t) => W(i + 0.5 + t * 0.5, j), kind);
      } else addEdge(gn(i, j), gn(i + 1, j), (t) => W(i + t, j), kind);
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < N - 1; j++) {
      if (cutV.has(i + "," + j)) continue;
      addEdge(gn(i, j), gn(i, j + 1), (t) => W(i, j + t), i === 3 ? 1 : 0);
    }
    for (const [i, j] of alleyBlocks)
      addEdge(splitU.get(i + "," + j), splitU.get(i + "," + (j + 1)), (t) => W(i + 0.5 + Math.sin(t * PI) * 0.06, j + t), 3);
    // the ring road
    const ringPts = [], RN = 720;
    for (let k = 0; k < RN; k++) {
      const t = (k / RN) * TAU, c = Math.cos(t), s = Math.sin(t), R = 868 + 14 * Math.sin(t * 5 + 1);
      ringPts.push({ x: Math.sign(c) * Math.pow(Math.abs(c), 0.6) * R, z: Math.sign(s) * Math.pow(Math.abs(s), 0.6) * R });
    }
    const spokes = [];
    for (const j of [1, 3, 5]) {
      spokes.push({ n: gn(0, j), f: (t) => W(-t, j) }, { n: gn(6, j), f: (t) => W(6 + t, j) });
      spokes.push({ n: gn(j, 0), f: (t) => W(j, -t) }, { n: gn(j, 6), f: (t) => W(j, 6 + t) });
    }
    for (const s of spokes) {
      const p = s.f(1); let best = 1e9;
      for (let k = 0; k < RN; k++) { const d = hyp(ringPts[k].x - p.x, ringPts[k].z - p.z); if (d < best) { best = d; s.k = k; } }
      s.rn = addNode(ringPts[s.k].x, ringPts[s.k].z, "r");
      addEdge(s.n, s.rn, (t) => { const q = s.f(t), e = sstep(0, 1, t), r = ringPts[s.k]; const l = s.f(1);
        return { x: q.x + (r.x - l.x) * e, z: q.z + (r.z - l.z) * e }; }, s.n === gn(0, 3) || s.n === gn(6, 3) || s.n === gn(3, 0) || s.n === gn(3, 6) ? 1 : 0);
    }
    spokes.sort((a, b) => a.k - b.k);
    const ringNodes = spokes.map((s) => s.rn);
    for (let q = 0; q < spokes.length; q++) {
      const A = spokes[q], B = spokes[(q + 1) % spokes.length], span = (B.k - A.k + RN) % RN;
      addEdge(A.rn, B.rn, (t) => { const f = A.k + span * t, i0 = Math.floor(f), fr = f - i0;
        const p = ringPts[i0 % RN], r = ringPts[(i0 + 1) % RN]; return { x: lerp(p.x, r.x, fr), z: lerp(p.z, r.z, fr) }; }, 2);
    }
    for (const n of nodes) for (const e of n.links) {
      let t = 0; for (const o of n.links) if (o !== e) t = Math.max(t, o.hw);
      t += 1.5; if (e.a === n) e.trimA = t; if (e.b === n) e.trimB = t;
    }
    // position along an edge: {x,z,h} with h pointing from a to b
    function edgeAt(e, s, out) {
      out = out || {}; s = clamp(s, 0, e.len);
      const n = e.pts.length - 1; let i = clamp(Math.floor((s / e.len) * n), 0, n - 1);
      while (i > 0 && e.cum[i] > s) i--; while (i < n - 1 && e.cum[i + 1] < s) i++;
      const p = e.pts[i], q = e.pts[i + 1], t = (s - e.cum[i]) / (e.cum[i + 1] - e.cum[i]);
      out.x = lerp(p.x, q.x, t); out.z = lerp(p.z, q.z, t); out.h = Math.atan2(q.x - p.x, q.z - p.z); return out;
    }
    const other = (e, n) => (e.a === n ? e.b : e.a);

    // segment hash
    const CELL = 40, hash = new Map();
    const hk = (cx, cz) => cx * 4096 + cz;
    for (const e of edges) for (let i = 0; i < e.pts.length - 1; i++) {
      const p = e.pts[i], q = e.pts[i + 1], m = e.hw + e.sw + 9;
      const seg = { e, i, ax: p.x, az: p.z, dx: q.x - p.x, dz: q.z - p.z, l2: 0 }; seg.l2 = seg.dx * seg.dx + seg.dz * seg.dz;
      for (let cx = Math.floor((Math.min(p.x, q.x) - m) / CELL); cx <= Math.floor((Math.max(p.x, q.x) + m) / CELL); cx++)
        for (let cz = Math.floor((Math.min(p.z, q.z) - m) / CELL); cz <= Math.floor((Math.max(p.z, q.z) + m) / CELL); cz++) {
          const k = hk(cx, cz); let a = hash.get(k); if (!a) hash.set(k, (a = [])); a.push(seg);
        }
    }
    const allSegs = []; { const seen = new Set(); for (const a of hash.values()) for (const s of a) if (!seen.has(s)) { seen.add(s); allSegs.push(s); } }
    // Where is a point relative to the drivable union? depth>0 means inside.
    function locate(x, z, out) {
      out = out || {};
      const list = hash.get(hk(Math.floor(x / CELL), Math.floor(z / CELL))) || allSegs;
      let best = -1e9;
      for (let k = 0; k < list.length; k++) {
        const g = list[k]; let t = ((x - g.ax) * g.dx + (z - g.az) * g.dz) / g.l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = g.ax + g.dx * t, pz = g.az + g.dz * t, d = hyp(x - px, z - pz), dep = g.e.hw + g.e.sw - d;
        if (dep > best) { best = dep; out.e = g.e; out.i = g.i; out.t = t; out.px = px; out.pz = pz; out.d = d; out.seg = g; }
      }
      out.depth = best; const g = out.seg;
      out.s = out.e.cum[g.i] + (out.e.cum[g.i + 1] - out.e.cum[g.i]) * out.t;
      out.h = Math.atan2(g.dx, g.dz);
      out.lat = (x - out.px) * -Math.cos(out.h) + (z - out.pz) * Math.sin(out.h);
      return out;
    }
    // Dijkstra from a set of [node, startCost]; returns cost per node id
    function flood(seeds, noAlley) {
      const D = new Float64Array(nodes.length).fill(1e9), done = new Uint8Array(nodes.length);
      for (const [n, c] of seeds) D[n.id] = Math.min(D[n.id], c);
      for (;;) {
        let u = -1, b = 1e9; for (let i = 0; i < nodes.length; i++) if (!done[i] && D[i] < b) { b = D[i]; u = i; }
        if (u < 0) return D; done[u] = 1;
        for (const e of nodes[u].links) { if (noAlley && e.kind === 3) continue; const v = other(e, nodes[u]).id; if (b + e.len < D[v]) D[v] = b + e.len; }
      }
    }
    function pathBetween(A, B, avoid) {
      const D = flood([[B, 0]], true), out = []; let n = A, last = avoid || null, guard = 0;
      while (n !== B && guard++ < 60) {
        let be = null, bc = 1e9;
        for (const e of n.links) { if (e.kind === 3 || e === last) continue; const c = e.len + D[other(e, n).id]; if (c < bc) { bc = c; be = e; } }
        out.push({ e: be, dir: be.a === n ? 1 : -1 }); n = other(be, n); last = be;
      }
      return out;
    }
    // turn waypoints into a smoothed racing line with speed limits
    function buildRoute(way, closed) {
      const legs = []; const W2 = closed ? way.concat([way[0]]) : way;
      for (let i = 0; i < W2.length - 1; i++) legs.push(...pathBetween(W2[i], W2[i + 1], legs.length ? legs[legs.length - 1].e : null));
      let raw = [];
      for (const l of legs) { const p = l.dir > 0 ? l.e.pts : l.e.pts.slice().reverse(); for (let i = raw.length ? 1 : 0; i < p.length; i++) raw.push({ x: p[i].x, z: p[i].z, hw: l.e.hw }); }
      if (closed) raw.pop();
      const n = raw.length, sm = [], at = (i) => (closed ? raw[(i + n * 4) % n] : raw[clamp(i, 0, n - 1)]);
      for (let i = 0; i < n; i++) { let x = 0, z = 0, w = 0; for (let k = -3; k <= 3; k++) { const f = 4 - Math.abs(k), p = at(i + k); x += p.x * f; z += p.z * f; w += f; }
        sm.push({ x: x / w, z: z / w, hw: raw[i].hw }); }
      const S = (i) => (closed ? sm[(i + n * 4) % n] : sm[clamp(i, 0, n - 1)]);
      let cum = 0;
      for (let i = 0; i < n; i++) {
        const p = S(i - 2), q = S(i), r = S(i + 2);
        const a1 = Math.atan2(q.x - p.x, q.z - p.z), a2 = Math.atan2(r.x - q.x, r.z - q.z), L = hyp(r.x - p.x, r.z - p.z) / 2 || 9;
        const k = Math.abs(angDiff(a2, a1)) / L; q.v = Math.min(120, Math.sqrt(27 / Math.max(k, 1e-4))); q.turn = angDiff(a2, a1);
        q.h = Math.atan2(S(i + 1).x - S(i - (closed || i ? 1 : 0)).x, S(i + 1).z - S(i - (closed || i ? 1 : 0)).z);
        q.s = cum; const nx = S(i + 1); cum += hyp(nx.x - q.x, nx.z - q.z);
      }
      for (let pass = 0; pass < 2; pass++) for (let i = n - 1; i >= 0; i--) { const nx = S(i + 1); sm[i].v = Math.min(sm[i].v, Math.sqrt(nx.v * nx.v + 2 * 17 * 9)); }
      const turns = [];
      for (const [i, l] of legs.entries()) {
        const m = legs[(i + 1) % legs.length]; if (!closed && i === legs.length - 1) break;
        const e1 = l.dir > 0 ? edgeAt(l.e, l.e.len) : edgeAt(l.e, 0), e2 = m.dir > 0 ? edgeAt(m.e, 0) : edgeAt(m.e, m.e.len);
        const h1 = l.dir > 0 ? e1.h : e1.h + PI, h2 = m.dir > 0 ? e2.h : e2.h + PI, d = angDiff(h2, h1);
        if (Math.abs(d) > 0.6) turns.push({ x: e1.x, z: e1.z, h: h1, d, hw: l.e.hw + 4 });
      }
      return { pts: sm, n, len: cum, closed, turns, legs };
    }

    // =====================================================================
    // 4. Shared GLSL
    // =====================================================================
    const SUN = new THREE.Vector3(-0.80, 0.40, 0.46).normalize();
    const U = { // uniforms shared by every custom shader
      uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uRefl: { value: null }, uReflM: { value: new THREE.Matrix4() }, uReflOn: { value: 0 },
      uHeadP: { value: new THREE.Vector4() }, uCops: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 0)) }, uSpot: { value: new THREE.Vector4(0, 0, 0, 0) },
      uFocus: { value: 0 }, uSh: { value: null }, uShM: { value: new THREE.Matrix4() }, uShOn: { value: 0 }, uLow: { value: 0 }
    };
    const GL_SKY = `
      const vec3 SUN = vec3(${SUN.x.toFixed(4)},${SUN.y.toFixed(4)},${SUN.z.toFixed(4)});
      float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
      float fbm(vec2 p){ return vn(p)*.5+vn(p*2.03+7.1)*.27+vn(p*4.1+3.7)*.15+vn(p*8.3)*.08; }
      const vec3 SUNC=vec3(4.3,2.65,1.35);
      vec3 skyBase(vec3 d){
        float h=max(d.y,0.); float s=max(dot(normalize(vec3(d.x,.001,d.z)),normalize(vec3(SUN.x,0.,SUN.z))),0.); float s3=s*s*s;
        vec3 hor=mix(vec3(.50,.50,.56),vec3(1.95,1.22,.62),s3);
        vec3 mid=mix(vec3(.25,.33,.47),vec3(.72,.60,.52),s3);
        vec3 c=mix(hor,mid,smoothstep(0.,.30,h)); return mix(c,vec3(.075,.155,.33),smoothstep(.16,.85,h)); }
      vec3 ambi(vec3 n){ return mix(vec3(.23,.185,.15),vec3(.30,.36,.50),n.y*.5+.5); }
      vec3 fogMix(vec3 c, vec3 wp, vec3 cam){ vec3 d=wp-cam; float L=length(d); d/=max(L,.01); d.y=max(d.y,0.)*.35+.015;
        float f=1.-exp(-pow(L/640.,1.25)); f*=mix(1.,.55,smoothstep(20.,160.,wp.y)); float s=max(dot(d,normalize(vec3(SUN.x,.05,SUN.z))),0.);
        return mix(c, skyBase(normalize(d))*(.62+.5*pow(s,6.)), f); }
      precision highp sampler2DShadow; uniform sampler2DShadow uSh; uniform mat4 uShM; uniform float uShOn,uLow;
      float sunSh(vec3 w, vec3 n){ float far=.16+.84*smoothstep(4.,52.,w.y); if(uShOn<.5) return far;
        vec3 q=(uShM*vec4(w+n*.16,1.)).xyz; float e=max(abs(q.x-.5),abs(q.y-.5)); if(e>.495) return far; q.z-=.0006;
        if(uLow>.5) return mix(texture(uSh,q),far,smoothstep(.41,.495,e)); const float o=.00055; float r=texture(uSh,q)+texture(uSh,q+vec3(o,o*.4,0.))+texture(uSh,q+vec3(-o*.4,o,0.))+texture(uSh,q+vec3(-o,-o*.4,0.))+texture(uSh,q+vec3(o*.4,-o,0.));
        return mix(r*.2,far,smoothstep(.41,.495,e)); }
      vec3 cityEnv(vec3 d, float tw){ vec3 k=skyBase(vec3(d.x,abs(d.y),d.z)); float az=atan(d.x,d.z)*5.+tw; float h=.10+.42*h21(vec2(floor(az),3.)); vec3 b=mix(vec3(.13,.12,.13),vec3(.52,.36,.24),step(.5,h21(vec2(floor(az),9.))))*(.55+.5*step(.4,fract(d.y*26.))); return mix(b,k,smoothstep(h-.02,h+.02,abs(d.y))); }`;
    const GL_LIGHTS = `
      uniform vec4 uHeadP; uniform vec4 uCops[4]; uniform vec4 uSpot; uniform float uTime;
      vec3 roadLights(vec2 p){
        vec3 L=vec3(0.); vec2 d=p-uHeadP.xy; vec2 f=vec2(sin(uHeadP.z),cos(uHeadP.z)); float a=dot(d,f), b=dot(d,vec2(-f.y,f.x));
        float cone=smoothstep(.0,3.,a)*exp(-a*.045)*(exp(-pow((b-.8)/(1.1+a*.16),2.))+exp(-pow((b+.8)/(1.1+a*.16),2.)));
        L+=vec3(1.,.93,.80)*cone*.55*uHeadP.w;
        for(int i=0;i<4;i++){ vec2 q=p-uCops[i].xy; float g=uCops[i].z/(1.+dot(q,q)*.035); float ph=step(.5,fract(uTime*3.2+uCops[i].w));
          L+=mix(vec3(.95,.05,.07),vec3(.05,.14,1.2),ph)*g; }
        vec2 q=p-uSpot.xy; L+=vec3(.9,1.,1.15)*uSpot.w*smoothstep(uSpot.z,uSpot.z*.72,length(q))*1.3; return L; }`;
    const mkMat = (vs, fs, extra) => new THREE.ShaderMaterial(Object.assign({ vertexShader: vs, fragmentShader: fs, uniforms: U }, extra || {}));

    // =====================================================================
    // 5. Ground: water, island, pavements, roads, junctions
    // =====================================================================
    const scene = new THREE.Scene();
    const ground = new THREE.Group(); scene.add(ground);
    const flat = { depthWrite: false };
    const GV = `attribute vec4 aUv; varying vec4 vU; varying vec3 vW; varying vec4 vR; uniform mat4 uReflM;
      void main(){ vU=aUv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vR=uReflM*w; gl_Position=projectionMatrix*viewMatrix*w; }`;
    const GF = `varying vec4 vU; varying vec3 vW; varying vec4 vR; uniform vec3 uCam; uniform sampler2D uRefl; uniform float uReflOn;
      ${GL_SKY} ${GL_LIGHTS}
      vec3 mirror(vec2 off, float spread){ vec3 vd=normalize(vW-uCam); vec3 r=vec3(vd.x,-vd.y,vd.z);
        if(uReflOn<.5) return skyBase(normalize(r+vec3(off.x,0.,off.y)*3.));
        vec2 uv=vR.xy/vR.w+off; vec3 c=texture2D(uRefl,uv).rgb*.34;
        c+=texture2D(uRefl,uv+vec2(0.,spread)).rgb*.26; c+=texture2D(uRefl,uv-vec2(0.,spread)).rgb*.22; c+=texture2D(uRefl,uv+vec2(spread*.3,spread*2.2)).rgb*.18; return c; }
      float lampPool(float lat,float along,float hw){ vec3 p; float sR=(fract(along/34.+.0)-.5)*34., sL=(fract(along/34.+.5)-.5)*34.;
        float a=lat-(hw-1.2), b=lat+(hw-1.2); return exp(-(a*a+sR*sR)*.016)+exp(-(b*b+sL*sL)*.016); }`;
    function strip(list) { // list of {pts:[{x,z}], half inner/outer}, builds one mesh of quads
      const P = [], A = [], I = [];
      for (const s of list) {
        const base = P.length / 3;
        s.rows.forEach((r) => { for (const c of r) { P.push(c[0], 0, c[1]); A.push(c[2], c[3], c[4], c[5]); } });
        const w = s.rows[0].length;
        for (let i = 0; i < s.rows.length - 1; i++) for (let k = 0; k < w - 1; k++) { const a = base + i * w + k, b = a + w; I.push(a, b, a + 1, a + 1, b, b + 1); }
      }
      return { P, A, I };
    }
    function geoOf(o) {
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(o.P, 3));
      g.setAttribute("aUv", new THREE.Float32BufferAttribute(o.A, 4)); g.setIndex(o.I); return g;
    }
    function hull(pts) {
      pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const h = (ps) => { const r = []; for (const p of ps) { while (r.length > 1 && cr(r[r.length - 2], r[r.length - 1], p) <= 0) r.pop(); r.push(p); } r.pop(); return r; };
      return h(pts).concat(h(pts.slice().reverse()));
    }
    function edgeRows(e, half, s0, s1) {
      const rows = []; const n = Math.max(2, Math.round((s1 - s0) / 7));
      for (let i = 0; i <= n; i++) { const s = lerp(s0, s1, i / n), p = edgeAt(e, s); let h = p.h;
        const a = edgeAt(e, s - 4).h, b = edgeAt(e, s + 4).h; h = a + angDiff(b, a) / 2;
        const rx = -Math.cos(h), rz = Math.sin(h);
        rows.push([-half, 0, half].map((o) => [p.x + rx * o, p.z + rz * o, o, s, e.hw, e.kind])); }
      return rows;
    }
    const roadStrips = [], walkStrips = [], juncR = { P: [], A: [], I: [] }, juncW = { P: [], A: [], I: [] };
    for (const e of edges) {
      e.rows = edgeRows(e, e.hw, e.trimA, e.len - e.trimB); roadStrips.push({ rows: e.rows });
      walkStrips.push({ rows: edgeRows(e, e.hw + e.sw, e.trimA - 1, e.len - e.trimB + 1) });
    }
    for (const n of nodes) for (const [dst, wide] of [[juncR, 0], [juncW, 1]]) {
      const pts = [];
      for (const e of n.links) { const s = e.a === n ? e.trimA : e.len - e.trimB, p = edgeAt(e, s), o = e.hw + (wide ? e.sw : 0);
        for (const k of [-o, o]) pts.push([p.x - Math.cos(p.h) * k, p.z + Math.sin(p.h) * k]); }
      const h = hull(pts), b = dst.P.length / 3; dst.P.push(n.x, 0, n.z); dst.A.push(0, 0, 8, 4);
      for (const p of h) { dst.P.push(p[0], 0, p[1]); dst.A.push(0, 0, 8, 4); }
      for (let i = 0; i < h.length; i++) dst.I.push(b, b + 1 + i, b + 1 + ((i + 1) % h.length));
    }
    const roadMat = mkMat(GV, `${GF}
      float line(float x,float c,float w){ float fw=fwidth(x)*.7+.001; return smoothstep(w+fw,w-fw*.2,abs(x-c)); }
      void main(){
        float lat=vU.x, al=vU.y, hw=vU.z, k=vU.w; float dist=length(vW-uCam);
        float g=fbm(vW.xz*.9), g2=vn(vW.xz*9.), pud=smoothstep(.44,.66,fbm(vW.xz*.075+3.));
        vec3 base=vec3(.060,.058,.057)*(.62+.75*g)+.030*(g2-.5)*exp(-dist*.06); base*=.78+.44*vn(vW.xz*37.)*exp(-dist*.09)+.22*(1.-exp(-dist*.09));
        float ptc=step(.80,h21(floor(vec2(al/7.3,(lat+20.)/3.5))+k)); base*=1.-.30*ptc*step(k,3.5); { float cr=abs(fbm(vW.xz*.55+9.)-.5); base*=1.-.30*smoothstep(.006,.0,cr)*exp(-dist*.04); }
        if(k<3.5){ vec2 mh=vec2(lat-(h21(vec2(floor(al/41.),k))-.5)*hw,mod(al,41.)-20.); float md=length(mh); base=mix(base,vec3(.035)*(.7+.6*step(.5,fract(mh.x*6.))),smoothstep(.42,.38,md)); base*=1.-.5*smoothstep(.05,.0,abs(md-.42)); }
        float wear=k<3.5? .5+.5*cos(lat*6.283/1.75) : .5; base*=.86+.2*wear;
        float mk=0.; vec3 mc=vec3(.62,.61,.57);
        if(k<2.5){
          float dash=step(fract(al/9.),.42); float n=k<.5?2.:3.;
          for(float i=1.;i<3.;i++){ if(i<n) mk=max(mk,line(abs(lat),i*3.5+.25,.075)*dash); }
          mk=max(mk,line(abs(lat),hw-.55,.08));
          if(k>1.5){ float m=line(abs(lat),.28,.10); mk=max(mk,m); }
          else { float m=line(abs(lat),.17,.06); mk=max(mk,m); mc=mix(mc,vec3(.70,.40,.07),step(abs(lat),.6)); }
        }
        if(k>4.5){ mk=step(fract(lat/1.25),.5)*step(abs(lat),hw-.7); mc=vec3(.62,.61,.57); }
        mk*=.35+.65*smoothstep(.30,.55,g+.25*(g2-.5)); base=mix(base,mc*.55,mk);
        vec3 lamp=mix(vec3(1.0,.58,.26),vec3(.62,.80,1.0),step(1.5,k)*step(k,2.5));
        float pool=k<3.5? lampPool(lat,al,hw) : .32;
        float sh=sunSh(vW,vec3(0.,1.,0.)); vec3 up=vec3(0.,1.,0.);
        vec3 li=ambi(up)*1.15+SUNC*SUN.y*sh+lamp*pool*.22+roadLights(vW.xz)*2.0;
        vec3 col=base*li*(1.-.25*pud);
        vec3 v=normalize(uCam-vW); float fr=pow(1.-max(v.y,0.),4.);
        float wet=mix(.22,1.,pud); vec2 nz=vec2(vn(vW.xz*5.+uTime*.2)-.5,vn(vW.xz*5.+19.)-.5)*mix(.030,.007,pud);
        vec3 rf=mirror(nz/(1.+dist*.05),.012*(1.3-pud));
        col+=rf*wet*(.05+.74*fr); vec3 hv=normalize(v+SUN); float gn=(vn(vW.xz*21.)-.5)*.05+(g2-.5)*.05; float hs=clamp(hv.y+gn,0.,1.); col+=SUNC*sh*(pow(hs,90.)*.55+pow(hs,700.)*3.5*pud)*(.25+.75*fr);
        gl_FragColor=vec4(fogMix(col,vW,uCam),1.); }`, flat);
    const walkMat = mkMat(GV, `${GF}
      void main(){ float hw=vU.z, k=vU.w, dist=length(vW-uCam); float o=abs(vU.x)-hw;
        vec2 q=k<3.5? vU.xy : vW.xz; vec2 t=abs(fract(q/1.5)-.5); float gr=smoothstep(.47,.495,max(t.x,t.y))*exp(-dist*.03);
        vec3 b=vec3(.165,.155,.145)*(.62+.7*fbm(vW.xz*.7))*(.88+.24*h21(floor(q/1.5))); b*=1.-gr*.4;
        if(k<3.5) b=mix(b,vec3(.26,.25,.24)*(.8+.4*fbm(vW.xz*3.)),smoothstep(.34,.26,o));
        float pool=k<3.5? lampPool(vU.x,vU.y,hw) : .3; vec3 lamp=mix(vec3(1.0,.58,.26),vec3(.62,.80,1.0),step(1.5,k)*step(k,2.5));
        vec3 col=b*(ambi(vec3(0.,1.,0.))*1.1+SUNC*SUN.y*sunSh(vW,vec3(0.,1.,0.))+lamp*pool*.2+roadLights(vW.xz)*1.6);
        vec3 v=normalize(uCam-vW); float fr=pow(1.-max(v.y,0.),5.);
        col+=mirror(vec2(vn(vW.xz*7.)-.5)*.03,.02)*(.03+.32*fr);
        gl_FragColor=vec4(fogMix(col,vW,uCam),1.); }`, flat);
    const landMat = mkMat(GV, `${GF}
      void main(){ float e=vU.x; vec2 p=vW.xz; float g=fbm(p*.25), park=vU.y;
        vec3 b=mix(vec3(.045,.043,.056),vec3(.035,.055,.020),smoothstep(.3,.6,fbm(p*.012+5.))); b*=.7+.7*g; b=mix(b,vec3(.17,.13,.11),smoothstep(.55,.95,e));
        b*=2.1; vec3 col=b*(ambi(vec3(0.,1.,0.))*1.1+SUNC*SUN.y*sunSh(vW,vec3(0.,1.,0.))+roadLights(p)*1.2);
        gl_FragColor=vec4(fogMix(col,vW,uCam),1.); }`, flat);
    const seaMat = mkMat(GV, `${GF}
      void main(){ vec2 p=vW.xz; float dist=length(vW-uCam); float t=uTime;
        vec2 n=vec2(vn(p*.30+t*vec2(.5,.3))+.5*vn(p*.9-t*.7), vn(p*.30+40.-t*vec2(.3,.5))+.5*vn(p*.9+9.+t*.6))-.75; n*=.55;
        vec3 v=normalize(vW-uCam); vec3 r=normalize(vec3(v.x+n.x*.35,abs(v.y)+.06,v.z+n.y*.35));
        float fr=.05+.95*pow(1.-max(-v.y,0.),4.); vec3 rf=dist<700.? mirror(n*.05/(1.+dist*.01),.02) : skyBase(r);
        vec3 col=mix(vec3(.012,.045,.060),rf,fr*.9); float gl=pow(max(dot(r,SUN),0.),130.); col+=SUNC*gl*1.6;
        gl_FragColor=vec4(fogMix(col,vW,uCam),1.); }`, flat);
    function addGround(geo, mat, order) { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = order; ground.add(m); return m; }
    { // sea sheet and the island
      const s = 6000; addGround(geoOf({ P: [-s, 0, -s, s, 0, -s, -s, 0, s, s, 0, s], A: new Array(16).fill(0), I: [0, 2, 1, 1, 2, 3] }), seaMat, 10);
      const o = { P: [0, 0, 0], A: [0, 0, 0, 0], I: [] };
      for (let k = 0; k < RN; k++) { const p = ringPts[k], l = hyp(p.x, p.z), w = 42 + 14 * Math.sin(k * 0.13) + 8 * Math.sin(k * 0.41);
        for (const [f, e] of [[-10, 0], [w, 1]]) { const m = (l + f) / l; o.P.push(p.x * m, 0, p.z * m); o.A.push(e, 0, 0, 0); } }
      for (let k = 0; k < RN; k++) { const a = 1 + k * 2, b = 1 + ((k + 1) % RN) * 2; o.I.push(0, a, b, a, a + 1, b, b, a + 1, b + 1); }
      addGround(geoOf(o), landMat, 11);
    }
    for (const m of [seaMat, landMat, walkMat, roadMat]) m.side = THREE.DoubleSide;
    addGround(geoOf(strip(walkStrips)), walkMat, 12); addGround(geoOf(juncW), walkMat, 12);
    { const cw = []; for (const e of edges) if (e.kind < 2) for (const [a, b] of [[e.trimA + 0.8, e.trimA + 4], [e.len - e.trimB - 4, e.len - e.trimB - 0.8]]) if (e.len > 60) { const rows = edgeRows(e, e.hw, a, b); rows.forEach((q) => q.forEach((c) => { c[5] = 5; })); cw.push({ rows }); }
      addGround(geoOf(strip(cw)), roadMat, 15); }
    addGround(geoOf(strip(roadStrips)), roadMat, 13); addGround(geoOf(juncR), roadMat, 14);
    loadBar.style.width = "40%"; await breathe();

    // =====================================================================
    // 6. Sky, skyline and buildings
    // =====================================================================
    const skyFS = `varying vec3 vD; uniform float uTime; ${GL_SKY}
      void main(){ vec3 d=normalize(vD); vec3 c=skyBase(d); float s=max(dot(d,SUN),0.);
        c+=vec3(30.,20.,11.)*smoothstep(.9990,.9996,s)+vec3(1.9,1.15,.55)*pow(s,60.)+vec3(.9,.55,.28)*pow(s,9.)*.55;
        if(d.y>.005){ vec2 p=d.xz/(d.y+.10); float cl=fbm(p*vec2(.55,1.25)+vec2(uTime*.004,0.)); cl=smoothstep(.40,.74,cl)*smoothstep(.0,.10,d.y)*(1.-smoothstep(.55,.95,d.y));
          float lit=pow(max(dot(d,normalize(vec3(SUN.x,.25,SUN.z))),0.),2.); c=mix(c,mix(vec3(.34,.36,.44),vec3(2.1,1.45,.90),lit)*(.72+.5*fbm(p*2.3+4.)),cl*.8);
          vec2 q=d.xz/(d.y+.6)*210.; float st=step(.9965,h21(floor(q)))*smoothstep(.25,.6,d.y)*(1.-cl);  }
        gl_FragColor=vec4(c,1.); }`;
    const sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 20), mkMat(`varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }`,
      skyFS, { side: THREE.BackSide, depthWrite: false, depthTest: false }));
    sky.frustumCulled = false; sky.renderOrder = -100; scene.add(sky);

    { // far shore: ridges plus a scatter of town lights
      const P = [], C = [], I = [], M = 260;
      for (let k = 0; k <= M; k++) { const t = (k / M) * TAU, r = 2300;
        const h = 60 + 190 * Math.pow(Math.abs(Math.sin(t * 1.5 + 0.7) * Math.sin(t * 3.7 + 2)), 0.8) + 34 * Math.sin(t * 17) + 20 * Math.sin(t * 41 + 1);
        P.push(Math.sin(t) * r, -2, Math.cos(t) * r, Math.sin(t) * r, Math.max(16, h), Math.cos(t) * r); C.push(0, 1);
        if (k < M) { const a = k * 2; I.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aH", new THREE.Float32BufferAttribute(C, 1)); g.setIndex(I);
      const m = new THREE.Mesh(g, mkMat(`attribute float aH; varying float vH; varying vec3 vW; void main(){ vH=aH; vW=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
        `varying float vH; varying vec3 vW; uniform vec3 uCam; ${GL_SKY} void main(){ vec3 d=normalize(vW-uCam); vec3 c=mix(skyBase(vec3(d.x,.03,d.z))*.60,vec3(.10,.12,.17),.38+.2*vH);
          vec2 q=vec2(atan(vW.x,vW.z)*420.,vW.y*.16); float l=step(.955,h21(floor(q)))*smoothstep(46.,8.,vW.y)*step(length(fract(q)-.5),.32); c+=vec3(.8,.6,.4)*l; gl_FragColor=vec4(c,1.); }`, { side: THREE.DoubleSide }));
      m.frustumCulled = false; scene.add(m);
    }

    const R = mulberry(20471);
    const blds = []; // {x,z,h(eading),w,d,H,style}
    const bHash = new Map();
    function boxesHit(a, b) {
      const dx = b.x - a.x, dz = b.z - a.z;
      for (const o of [a, b]) for (const q of [0, 1]) {
        const ax = q ? Math.cos(o.h) : Math.sin(o.h), az = q ? -Math.sin(o.h) : Math.cos(o.h);
        const ext = (c) => Math.abs((Math.sin(c.h) * ax + Math.cos(c.h) * az) * c.d) / 2 + Math.abs((Math.cos(c.h) * ax - Math.sin(c.h) * az) * c.w) / 2;
        if (Math.abs(dx * ax + dz * az) > ext(a) + ext(b)) return false;
      }
      return true;
    }
    function clearOfRoads(b, pad) {
      const sx = Math.cos(b.h), sz = -Math.sin(b.h), fx = Math.sin(b.h), fz = Math.cos(b.h), o = {};
      const nu = Math.max(2, Math.ceil(b.w / 6)), nv = Math.max(2, Math.ceil(b.d / 6));
      for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
        const u = (i / nu - 0.5) * b.w, v = (j / nv - 0.5) * b.d, x = b.x + sx * u + fx * v, z = b.z + sz * u + fz * v;
        if (!hash.has(hk(Math.floor(x / CELL), Math.floor(z / CELL)))) continue;
        if (locate(x, z, o).depth > -pad) return false;
      }
      return true;
    }
    function tryBuild(b) {
      if (!clearOfRoads(b, 0.6)) return false;
      const cx = Math.floor(b.x / 60), cz = Math.floor(b.z / 60);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of bHash.get(hk(cx + i, cz + j)) || []) if (boxesHit(b, o)) return false;
      const k = hk(cx, cz); if (!bHash.has(k)) bHash.set(k, []); bHash.get(k).push(b); blds.push(b); return true;
    }
    const parkAt = W(1.5, 2);
    const district = (x, z) => {
      if (hyp(x - parkAt.x, z - parkAt.z) < 92) return "park";
      if (hyp(x - 40, z + 30) < 330) return "core";
      if (z > 330 && x > -90) return "docks";
      if (x < -330) return "homes";
      return "strip";
    };
    const wreckSpots = [], signs = [], trees = [], lamps = [], props = [];
    for (const e of edges) { // reserve room for wreck spots first
      if (e.kind > 1 || e.len < 150 || wreckSpots.length >= 9) continue;
      if (R() < 0.27) { const s = e.len * lerp(0.4, 0.6, R()), side = R() < 0.5 ? -1 : 1, p = edgeAt(e, s), o = e.hw + 1.9;
        if (wreckSpots.every((w) => hyp(w.x - p.x, w.z - p.z) > 260))
          wreckSpots.push({ e, s, side, x: p.x - Math.cos(p.h) * o * side, z: p.z + Math.sin(p.h) * o * side, h: p.h, cx: p.x, cz: p.z, type: wreckSpots.length % 2, ready: true, t: 0 }); }
    }
    for (const e of edges) {
      if (e.kind === 3) continue;
      for (const side of [-1, 1]) {
        let s = e.trimA + 3; const end = e.len - e.trimB - 3;
        while (s < end - 8) {
          const mid = edgeAt(e, s + 10), D = district(mid.x - Math.cos(mid.h) * side * 25, mid.z + Math.sin(mid.h) * side * 25);
          let w = lerp(15, 27, R()), d = lerp(15, 24, R()), H, st;
          if (e.kind === 2) { // only the inland side of the ring, sparse
            if (side * (Math.sign(mid.x * -Math.cos(mid.h) + mid.z * Math.sin(mid.h))) > 0 || R() < 0.45) { s += 26; continue; } }
          if (D === "core") { H = 26 + Math.pow(R(), 2.2) * 135; st = R() < 0.55 ? 0 : 1; w = lerp(19, 32, R()); d = lerp(18, 26, R()); }
          else if (D === "docks") { H = lerp(8, 15, R()); st = 3; w = lerp(24, 44, R()); d = lerp(22, 34, R()); }
          else if (D === "homes") { H = lerp(7, 15, R()); st = 2; w = lerp(11, 17, R()); d = lerp(10, 14, R()); }
          else if (D === "park") { s += 14; const p = edgeAt(e, s), o = e.hw + e.sw + 3 + R() * 26; trees.push({ x: p.x - Math.cos(p.h) * o * side, z: p.z + Math.sin(p.h) * o * side, s: lerp(0.9, 1.6, R()) }); continue; }
          else { H = lerp(12, 38, R()); st = R() < 0.5 ? 2 : 1; }
          w = Math.min(w, end - s); if (w < 8) break;
          const p = edgeAt(e, s + w / 2), o = e.hw + e.sw + 0.9 + d / 2 + (D === "homes" ? 3.5 : 0);
          const b = { x: p.x - Math.cos(p.h) * o * side, z: p.z + Math.sin(p.h) * o * side, h: p.h + (side > 0 ? PI / 2 : -PI / 2), w, d, H, st, D, seed: R() };
          if (tryBuild(b)) {
            if (R() < (D === "strip" ? 0.5 : D === "core" ? 0.32 : 0.1) && H > 10) signs.push({ b, y: lerp(7, Math.min(16, H - 2), R()), big: R() < 0.35 });
          } else if (D === "homes") trees.push({ x: b.x, z: b.z, s: lerp(0.7, 1.1, R()), chk: 1 });
          s += w + (D === "homes" ? lerp(3, 9, R()) : R() < 0.2 ? 5 : 0.6);
        }
        // street furniture
        const step = 34, off = side > 0 ? 0 : 17, skipWreck = (x, z) => wreckSpots.some((q) => hyp(q.x - x, q.z - z) < 14);
        for (let q = off; q < e.len; q += step) {
          if (q < e.trimA + 1 || q > e.len - e.trimB - 1) continue; const p = edgeAt(e, q), o = e.hw + (e.kind === 2 ? 1.3 : 0.9);
          const x = p.x - Math.cos(p.h) * o * side, z = p.z + Math.sin(p.h) * o * side; if (!skipWreck(x, z)) lamps.push({ x, z, h: p.h + (side > 0 ? PI / 2 : -PI / 2), cool: e.kind === 2 });
        }
        for (let q = e.trimA + 8 + R() * 10; q < e.len - e.trimB - 6; q += 11 + R() * 26) {
          const p = edgeAt(e, q), o = e.hw + (e.kind === 2 ? 1.5 : 2.6 + R()), x = p.x - Math.cos(p.h) * o * side, z = p.z + Math.sin(p.h) * o * side;
          if (skipWreck(x, z)) continue; const r = R();
          if (e.kind < 2 && r < 0.42 && district(x, z) !== "docks") { const ot = e.hw + e.sw - 0.3; trees.push({ x: p.x - Math.cos(p.h) * ot * side, z: p.z + Math.sin(p.h) * ot * side, s: lerp(0.65, 0.95, R()) }); }
          else props.push({ x, z, h: R() * TAU, type: r < 0.62 ? 0 : r < 0.8 ? 1 : 2 });
        }
      }
    }
    { // dock cranes stand on the southern shore; containers fill the cut block
      for (let k = 0; k < 70; k++) { const c = W(4.5 + (R() - 0.5) * 0.62, 5 + (R() - 0.5) * 1.3), rows = 1 + Math.floor(R() * 3);
        const b = { x: c.x, z: c.z, h: R() < 0.8 ? 0.1 : 0.1 + PI / 2, w: 2.6, d: 12.2, H: rows * 2.7, st: 4, D: "docks", seed: R() }; tryBuild(b); }
      const s = W(5.05, 1.5); tryBuild({ x: s.x, z: s.z, h: 0.2, w: 128, d: 104, H: 24, st: 5, D: "strip", seed: 0.4 });
    }
    // expand into boxes: towers step back, long roofs get plant rooms
    const boxes = [];
    for (const b of blds) {
      const cor = (w, d, y, H) => boxes.push({ x: b.x, z: b.z, h: b.h, w, d, y, H, st: 6, seed: b.seed, D: b.D });
      const add = (w, d, y, H, st, dx) => boxes.push({ x: b.x + Math.cos(b.h) * (dx || 0), z: b.z - Math.sin(b.h) * (dx || 0), h: b.h, w, d, y, H, st, seed: b.seed, D: b.D });
      if (b.H > 62) { const k = lerp(0.12, 0.3, b.seed); add(b.w, b.d, 0, b.H * k, b.st); add(b.w * 0.82, b.d * 0.82, b.H * k, b.H * (0.86 - k), b.st); add(b.w * 0.5, b.d * 0.55, b.H * 0.86, b.H * 0.14, b.st); add(0.5, 0.5, b.H, 14, 6); }
      else { add(b.w, b.d, 0, b.H, b.st); if (b.st === 1 || b.st === 2) { cor(b.w + 0.9, b.d + 0.9, b.H - 0.5, 0.95); cor(b.w + 0.5, b.d + 0.5, 4.35, 0.32); if (b.H > 14) cor(b.w + 0.3, b.d + 0.3, b.H * 0.72, 0.28); } if (b.st < 3 && b.w > 12) { add(b.w * 0.3, b.d * 0.35, b.H, 3.2, 6, b.w * 0.2 * (b.seed > 0.5 ? 1 : -1)); } }
    }
    const M4 = new THREE.Matrix4(), Q4 = new THREE.Quaternion(), V3 = new THREE.Vector3(), S3 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), E3 = new THREE.Euler();
    const place = (x, y, z, h, sx, sy, sz) => M4.compose(V3.set(x, y, z), Q4.setFromAxisAngle(UP, h), S3.set(sx, sy, sz));
    const bTiles = [];
    const unitBox = new THREE.BoxGeometry(1, 1, 1); unitBox.translate(0, 0.5, 0);
    {
      const mat = mkMat(`attribute vec4 iDim; attribute vec4 iSty; varying vec3 vL; varying vec3 vN; varying vec3 vNW; varying vec3 vW; flat varying vec4 vDim; flat varying vec4 vSty; varying vec3 vT;
        void main(){ vL=position*iDim.xyz; vT=normalize(abs(normal.x)>.5? instanceMatrix[2].xyz : instanceMatrix[0].xyz); vN=normal; vDim=iDim; vSty=iSty; vec4 w=instanceMatrix*vec4(position,1.); vNW=normalize(mat3(instanceMatrix)*(normal/vec3(dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz),dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz)))); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      `varying vec3 vL,vN,vNW,vW,vT; flat varying vec4 vDim; flat varying vec4 vSty; uniform vec3 uCam; ${GL_SKY} ${GL_LIGHTS}
        vec3 hue(float h){ return clamp(abs(fract(h+vec3(0.,.667,.333))*6.-3.)-1.,0.,1.); }
        float bx(float a,float b,float x,float w){ return smoothstep(a-w,a+w,x)*smoothstep(b+w,b-w,x); }
        void main(){
          float st=vSty.x, sd=vDim.w; vec3 n=normalize(vNW); vec3 v=normalize(vW-uCam); float dist=length(vW-uCam);
          bool side=abs(vN.y)<.5; float a=abs(vN.x)>.5? vL.z+vDim.z*.5 : vL.x+vDim.x*.5; float W0=abs(vN.x)>.5?vDim.z:vDim.x; float y=vL.y+vSty.w; float fid=abs(vN.x)>.5?1.7:3.1; fid+=vN.x+vN.z*2.;
          vec3 wall=st<.5? mix(vec3(.10,.115,.13),vec3(.17,.15,.13),fract(sd*3.)) : st<1.5? mix(vec3(.46,.40,.33),vec3(.30,.30,.31),fract(sd*7.)) : st<2.5? mix(vec3(.34,.135,.085),vec3(.44,.32,.215),fract(sd*5.)) : st<3.5? mix(vec3(.22,.26,.27),vec3(.33,.17,.11),step(.7,fract(sd*9.))) : st<4.5? mix(vec3(.42,.10,.06),mix(vec3(.07,.25,.27),vec3(.46,.30,.07),step(.6,fract(sd*3.))),step(.34,fract(sd*3.))) : st<5.5? vec3(.30,.29,.28) : mix(vec3(.42,.38,.33),vec3(.27,.26,.26),fract(sd*7.));
          float near=exp(-dist*.022), gr=fbm(vec2(a*.35,y*.11)+sd*40.); wall*=.66+.62*gr; wall*=1.-.22*smoothstep(.45,.75,vn(vec2(a*1.7+sd*9.,y*.05)))*step(st,3.5); // rain streaks
          vec3 nn=n; float sh=sunSh(vW,n);
          if(side&&st>1.5&&st<2.5&&dist<90.){ vec2 bq=vec2(a/.44,y/.15); bq.x+=.5*mod(floor(bq.y),2.); vec2 bf=fract(bq); float mort=bx(.05,.95,bf.x,.05)*bx(.11,.89,bf.y,.08); wall*=mix(1.,mix(1.28,.80+.36*h21(floor(bq)+.5),mort),near*1.0); }
          if(side&&st>.5&&st<1.5&&dist<120.){ vec2 pq=vec2(a/3.1,y/3.6); vec2 pf=fract(pq); wall*=1.-near*.5*(1.-bx(.012,.988,pf.x,.006)*bx(.012,.988,pf.y,.006)); }
          vec3 li=ambi(n)*(.45+.55*smoothstep(0.,24.,vW.y))+SUNC*max(dot(n,SUN),0.)*sh; li+=vec3(.26,.17,.10)*exp(-vW.y*.16); li+=roadLights(vW.xz)*exp(-vW.y*.16)*.55*step(.1,dot(-v,n));
          vec3 col=wall*li; vec3 em=vec3(0.);
          if(side && st<5.5){
            vec2 cs=st<.5?vec2(1.9,3.6):st<1.5?vec2(3.1,3.6):st<2.5?vec2(3.3,3.4):st<3.5?vec2(6.,99.):st<4.5?vec2(.4,99.):vec2(4.,8.);
            float nc=max(1.,floor(W0/cs.x)); vec2 uv=vec2(a/W0*nc,(y-4.7)/cs.y); vec2 id=floor(uv), f=fract(uv); vec2 fw=max(fwidth(uv),vec2(.001)); float far=smoothstep(.85,.30,max(fw.x,fw.y));
            vec2 m=st<.5?vec2(.035,.06):st<1.5?vec2(.15,.21):vec2(.26,.22); float glz=st<2.5||st>4.5?1.:0.;
            float win=glz*bx(m.x,1.-m.x,f.x,fw.x)*bx(m.y,1.-m.y,f.y,fw.y), av=(1.-2.*m.x)*(1.-2.*m.y); win=mix(glz*av,win,far); if(y<4.7) win=0.;
            float r=h21(id+floor(sd*977.)+fid*31.), r2=h21(id*1.7+sd*211.+fid*7.), fl=h21(vec2(id.y,sd*91.+fid)); float lit=step(r,vSty.y*.55+(fl>.90?.4:0.)); lit=mix(vSty.y*.6,lit,far);
            if(win>.001&&uLow>.5){ vec3 rf=reflect(v,n); col=mix(col,cityEnv(rf,sd*7.)*(st<.5?.6:.3)+vec3(.9,.65,.4)*lit*.4,win); }
            else if(win>.001){
              vec3 rf=reflect(v,n); rf+=((vec3(r,r2,fl)-.5)*.022+.010*(vn(vec2(a,y)*.5)-.5))*far; rf=normalize(rf); float fr=.10+.90*pow(1.-max(dot(-v,n),0.),4.); if(st<.5) fr=.34+.66*fr;
              // rooms behind the glass
              vec2 cz=vec2(W0/nc,cs.y); vec3 dv=vec3(dot(v,vT),v.y,max(-dot(v,n),.05)); float dep=3.6+2.*r; vec3 q=vec3(f*cz,0.); vec3 tt=vec3(((dv.x>0.?cz.x:0.)-q.x)/(abs(dv.x)<.001?.001:dv.x),((dv.y>0.?cz.y:0.)-q.y)/(abs(dv.y)<.001?.001:dv.y),dep/dv.z); float t=min(tt.x,min(tt.y,tt.z)); vec3 hp=q+dv*t;
              vec3 wc=mix(vec3(1.0,.70,.42),vec3(.75,.88,1.0),step(.66,r2)); vec3 room=mix(vec3(.34,.27,.22),vec3(.24,.27,.31),step(.5,fract(r2*9.)));
              float sf=t==tt.y? (dv.y>0.? 1.0+2.2*bx(.3,.7,hp.x/cz.x,.04)*bx(.2,.7,hp.z/dep,.05) : .42) : t==tt.z? .75+.35*step(.45,h21(floor(hp.xy*vec2(1.3,1.6))+id)) : .60; sf*=.45+.55*exp(-hp.z*.22);
              if(t==tt.z||hp.z>dep*.4) sf*=1.-.6*step(hp.y,cz.y*.42)*step(.4,h21(vec2(floor(hp.x*1.1),r*77.))); // furniture
              vec3 ins=room*sf*(wc*lit*1.25+.055+.10*sh); float cu=.18+.5*fract(r2*7.); float cur=step(.45,fract(r*13.))*(st<.5?step(1.-cu*.8,f.y):max(step(f.x,m.x+cu*.42),step(1.-m.x-cu*.42,f.x))); ins=mix(ins,vec3(.42,.37,.31)*(.12+.45*lit+.25*sh)*(.75+.25*sin(f.x*70.)),cur*far);
              ins=mix(room*(wc*vSty.y*.45+.06),ins,far);
              vec3 gl=ins*(1.-fr*.8)+cityEnv(rf,sd*7.)*fr*(st<.5?mix(vec3(.74,.86,.95),vec3(.98,.84,.66),fract(sd*3.)):vec3(.9)); gl+=SUNC*sh*pow(max(dot(rf,SUN),0.),st<.5?500.:900.)*5.;
              float rec=smoothstep(1.-m.y,1.-m.y-.10,f.y)*.6+.4; gl*=mix(1.,rec,far); // shadow under the lintel
              float mu=st<.5?0.:st<1.5? 1.-smoothstep(.012,.012+fw.x,abs(f.x-.5)) : 1.-smoothstep(.02,.02+fw.y,abs(f.y-.52)); gl=mix(gl,vec3(.12,.11,.10)*li,mu*far); col=mix(col,gl,win);
            }
            if(glz>.5&&y>4.7&&st<2.5&&st>.5){ float fx=bx(m.x-.05,1.05-m.x,f.x,fw.x); float sill=fx*bx(m.y-.07,m.y-.005,f.y,fw.y)*(1.-win); col=mix(col,vec3(.52,.47,.40)*li,sill*far*.9); col*=1.-.45*far*fx*bx(m.y-.16,m.y-.07,f.y,fw.y+.03)*(1.-sill); }
            if(st>2.5&&st<4.5){ float cor=abs(sin(a*(st<3.5?5.:9.))); col*=mix(.82,.62+.38*cor,exp(-dist*.02)); if(st<3.5){ float dr=step(abs(fract(a/11.)-.5),.24)*step(y,4.6); col=mix(col,vec3(.17,.16,.15)*li*(.7+.3*step(.12,fract(y*2.2))),dr); em+=vec3(1.,.62,.3)*exp(-abs(y-7.)*3.)*exp(-pow(fract(a/11.)-.5,2.)*90.)*.5; } }
            if(st<2.5&&vSty.w<.5&&y<4.35){ float sw=max(1.,floor(W0/5.5)); float su=a/W0*sw; float sf=fract(su), si=floor(su); float on=step(h21(vec2(si,sd*77.+fid)),vSty.z); float r3=h21(vec2(si+3.,sd*19.));
              float pane=bx(.07,.93,sf,.004)*bx(.5,3.05,y,.02); vec3 rf=normalize(reflect(v,n)+.03*(vn(vec2(a,y)*1.1)-.5)); float fr=.12+.88*pow(1.-max(dot(-v,n),0.),4.);
              vec3 dv=vec3(dot(v,vT),v.y,max(-dot(v,n),.05)); float t=2.2/dv.z; vec2 bk=vec2(a,y)+dv.xy*t; float item=h21(floor(bk*vec2(2.1,1.6))+sd*90.); vec3 goods=mix(vec3(.55,.42,.30),mix(vec3(.5),hue(item),.38)*.6,step(.7,fract(item*7.)))*(.35+.65*step(.25,item))*step(.12,fract(bk.y*1.6)); goods=mix(goods,vec3(.60,.50,.40),step(3.0,bk.y)); if(bk.y<.35) goods=vec3(.20,.16,.13);
              vec3 tint=mix(vec3(1.0,.80,.56),vec3(.85,.95,1.),step(.6,r3)); vec3 shop=goods*tint*(on*.95+.10); col=mix(col,shop*(1.-fr*.7)+cityEnv(rf,sd*5.)*fr*.9,pane); float mull=1.-smoothstep(.006,.012,abs(fract(sf*3.)-.5)/3.); col=mix(col,vec3(.09,.085,.08)*li,mull*pane);
              vec3 awn=mix(hue(r3*.9),vec3(.75,.70,.60),.35)*.42; float sg=bx(3.12,4.2,y,.02)*bx(.04,.96,sf,.004); vec3 sc=awn; if(fract(r3*5.)>.5) sc=mix(sc,vec3(.62,.58,.50),step(.5,fract(sf*9.))*step(y,3.5)); float tx=bx(3.55,3.95,y,.02)*bx(.25,.75,sf,.004)*step(.35,h21(floor(vec2(sf*26.,y*7.))+si+sd*9.)); sc=mix(sc,vec3(.9,.86,.76),tx); col=mix(col,sc*li,sg); em+=mix(vec3(1.,.8,.5),hue(r3),.5)*tx*sg*on*.35; }
            col*=.62+.38*smoothstep(0.,1.6,vW.y);
            if(st>4.5){ em+=mix(vec3(.1,1.,.85),vec3(1.,.25,.35),step(.5,fract(a*.02+uTime*.15)))*exp(-pow((y-20.)*1.6,2.))*1.6; }
          } else if(vN.y>.5){ col=mix(vec3(.17,.16,.155),wall,.3)*(.7+.5*fbm(vW.xz*.4))*(ambi(vec3(0.,1.,0.))+SUNC*SUN.y*sh); } else if(vDim.y>10.&&vDim.x<1.){ em+=vec3(3.,.1,.08)*smoothstep(12.6,13.4,vL.y)*step(.5,fract(uTime*.5+sd)); }
          gl_FragColor=vec4(fogMix(col+em,vW,uCam),1.); }`);
      const T = new Map(); for (const b of boxes) { const k = Math.floor((b.x + 1200) / 240) * 16 + Math.floor((b.z + 1200) / 240); if (!T.has(k)) T.set(k, []); T.get(k).push(b); }
      for (const L of T.values()) { const g = unitBox.clone(), dim = new Float32Array(L.length * 4), sty = new Float32Array(L.length * 4), im = new THREE.InstancedMesh(g, mat, L.length); let cx = 0, cz = 0;
        L.forEach((b, i) => { cx += b.x / L.length; cz += b.z / L.length; im.setMatrixAt(i, place(b.x, b.y, b.z, b.h, b.w, b.H, b.d)); dim.set([b.w, b.H, b.d, b.seed], i * 4); sty.set([b.st, b.D === "core" ? 0.22 : b.D === "strip" ? 0.30 : 0.2, b.D === "strip" ? 0.92 : b.D === "core" ? 0.75 : 0.28, b.y], i * 4); });
        g.setAttribute("iDim", new THREE.InstancedBufferAttribute(dim, 4)); g.setAttribute("iSty", new THREE.InstancedBufferAttribute(sty, 4)); im.computeBoundingSphere(); im.layers.enable(1); scene.add(im); bTiles.push({ im, cx, cz }); }
    }
    loadBar.style.width = "55%"; await breathe();

    // =====================================================================
    // 7. Street props. One vertex-coloured material covers all of them;
    //    aCol.a is an emissive multiplier.
    // =====================================================================
    class Geo {
      constructor() { this.P = []; this.N = []; this.C = []; }
      tri(a, b, c, col, na, nb, nc, cb, cc) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; const l = hyp(n[0], n[1], n[2]); if (l < 1e-9) return; n = n.map((q) => q / l);
        if (na && n[0] * na[0] + n[1] * na[1] + n[2] * na[2] < 0) { const t = b; b = c; c = t; const u = nb; nb = nc; nc = u; const w = cb; cb = cc; cc = w; }
        this.P.push(...a, ...b, ...c); this.N.push(...(na || n), ...(nb || n), ...(nc || n)); this.C.push(...col, ...(cb || col), ...(cc || col));
      }
      quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
      box(x, y, z, w, h, d, col, ry, rx) { // centred at x,y,z
        const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); g.translate(x, y, z); return this.add(g, col);
      }
      add(g, col) {
        const q = g.index ? g.toNonIndexed() : g; const p = q.attributes.position.array, n = q.attributes.normal.array;
        for (let i = 0; i < p.length; i++) { this.P.push(p[i]); this.N.push(n[i]); }
        for (let i = 0; i < p.length / 3; i++) this.C.push(...col); return this;
      }
      build(name, size) {
        const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(this.P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(this.N, 3));
        g.setAttribute(name || "aCol", new THREE.Float32BufferAttribute(this.C, size || 4)); return g;
      }
    }
    const propVS = `attribute vec4 aCol; varying vec4 vC; varying vec3 vN,vW;
      void main(){ vC=aCol; mat4 m=modelMatrix;
      #ifdef USE_INSTANCING
        m=m*instanceMatrix;
      #endif
      vec4 w=m*vec4(position,1.); vN=normalize(mat3(m)*normal); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
    const propMat = mkMat(propVS, `varying vec4 vC; varying vec3 vN,vW; uniform vec3 uCam; ${GL_SKY} ${GL_LIGHTS}
      void main(){ vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n; float d=max(dot(n,SUN),0.), sh=sunSh(vW,n); float g=fbm(vW.xz*1.3+vW.y*1.7);
        vec3 li=ambi(n)*.95+SUNC*d*sh+vec3(.22,.14,.08)*exp(-vW.y*.3)+roadLights(vW.xz)*.6*exp(-vW.y*.2); vec3 b=vC.rgb*(.72+.5*g); vec3 v=normalize(vW-uCam); vec3 rf=reflect(v,n);
        vec3 c=b*li*(.6+.4*smoothstep(0.,.9,vW.y))+vC.rgb*vC.a*.45; float fr=pow(1.-max(dot(-v,n),0.),5.); c+=skyBase(vec3(rf.x,abs(rf.y),rf.z))*(.015+.18*fr)+SUNC*sh*pow(max(dot(rf,SUN),0.),40.)*.10; gl_FragColor=vec4(fogMix(c,vW,uCam),1.); }`, { side: THREE.DoubleSide });
    const leafMat = mkMat(`attribute vec4 aCol; varying vec4 vC; varying vec3 vN,vW; uniform float uTime; void main(){ vC=aCol; vec4 w=instanceMatrix*vec4(position,1.); float k=max(position.y-2.,0.)*.018; w.xz+=vec2(sin(uTime*1.3+w.x*.4+position.y),cos(uTime*1.1+w.z*.4+position.x*2.))*k; vN=normalize(mat3(instanceMatrix)*normal); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      `varying vec4 vC; varying vec3 vN,vW; uniform vec3 uCam; ${GL_SKY} ${GL_LIGHTS}
      void main(){ vec3 n=normalize(vN); vec3 b; float tr=0.; if(vC.a>.5){ vec2 q=vC.xy*5.; q.x+=.5*mod(floor(q.y),2.); vec2 f=fract(q)-.5; float h=h21(floor(q)+floor(vC.z*97.)); float an=h*6.28; f=mat2(cos(an),-sin(an),sin(an),cos(an))*f; float lf=length(f*vec2(1.,2.1)); if(lf>.47||length(vC.xy-.5)>.5-.13*h) discard; b=mix(vec3(.060,.105,.022),vec3(.20,.175,.035),h*.7+.3*fract(vC.z*7.)); tr=1.; } else b=vec3(.13,.10,.075)*(.6+.7*vn(vec2(vW.x*9.+vW.z*9.,vW.y*2.)));
        float sh=sunSh(vW,n*2.), d=dot(n,SUN); vec3 v=normalize(vW-uCam); vec3 li=ambi(n)*mix(.9,.55+.55*n.y,tr)+SUNC*sh*(max(d,0.)*.85+tr*(.16+.55*pow(max(dot(v,SUN),0.),3.)))+roadLights(vW.xz)*.4*exp(-vW.y*.2); gl_FragColor=vec4(fogMix(b*li,vW,uCam),1.); }`, { side: THREE.DoubleSide });
    const inst = (geo, n, mat) => { const m = new THREE.InstancedMesh(geo, mat || propMat, Math.max(1, n)); m.frustumCulled = false; m.layers.enable(1); scene.add(m); return m; };

    // Static scenery is split into map tiles so off-screen tiles are culled.
    function tiles(geo, list, fn, mt) {
      const T = new Map(); for (const o of list) { const k = Math.floor((o.x + 1160) / 580) * 8 + Math.floor((o.z + 1160) / 580); if (!T.has(k)) T.set(k, []); T.get(k).push(o); }
      for (const L of T.values()) { const im = inst(geo, L.length, mt); L.forEach((o, k) => { fn(o); im.setMatrixAt(k, M4); o.im = im; o.k = k; }); im.computeBoundingSphere(); im.frustumCulled = true; }
    }
    const lampGeo = (c) => new Geo().box(0, 4.1, 0, 0.15, 8.2, 0.15, [0.05, 0.05, 0.07, 0]).box(0, 0.35, 0, 0.36, 0.7, 0.36, [0.05, 0.05, 0.07, 0])
      .box(0, 8.15, 1.25, 0.1, 0.1, 2.5, [0.05, 0.05, 0.07, 0]).box(0, 8.06, 2.3, 0.34, 0.1, 0.95, c).build();
    for (const cool of [false, true]) tiles(lampGeo(cool ? [0.62, 0.82, 1, 7] : [1, 0.58, 0.24, 8]), lamps.filter((l) => l.cool === cool), (l) => { l.kind = "lamp"; l.y = 0; place(l.x, 0, l.z, l.h, 1, 1, 1); });
    { // bokeh halos at lamp heads
      const P = [], C = []; for (const l of lamps) { P.push(l.x + Math.sin(l.h) * 2.3, 8, l.z + Math.cos(l.h) * 2.3); C.push(...(l.cool ? [0.45, 0.62, 1] : [1, 0.5, 0.2])); }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aC", new THREE.Float32BufferAttribute(C, 3));
      const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: Object.assign({ uPx: { value: 1 } }, U), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: `attribute vec3 aC; varying vec3 vC; uniform float uPx; void main(){ vec4 p=viewMatrix*vec4(position,1.); float d=-p.z; vC=aC*.35*exp(-d/420.)*smoothstep(2.,16.,d); gl_Position=projectionMatrix*p; gl_PointSize=min(uPx*2.6/max(d,1.),uPx*.09); }`,
        fragmentShader: `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=max(0.,1.-r); gl_FragColor=vec4(vC*a*a*.42,1.); }` }));
      m.frustumCulled = false; m.renderOrder = 30; scene.add(m); U.uPx = m.material.uniforms.uPx;
    }
    { // trees: a tapered trunk, limbs, and crossed leaf cards shaded as one crown
      const g = new Geo(), RR = mulberry(5), wood = [0, 0, 0, 0]; g.add(new THREE.CylinderGeometry(0.09, 0.19, 3.4, 7).translate(0, 1.7, 0), wood);
      for (let i = 0; i < 5; i++) { const a = i * 1.26 + RR() * 0.5; g.add(new THREE.CylinderGeometry(0.03, 0.08, 1.9, 5).translate(0, 0.95, 0).rotateZ(-0.75).rotateY(a).translate(0, 2.5 + i * 0.16, 0), wood); }
      for (let i = 0; i < 46; i++) { const u = RR() * 2 - 1, a = RR() * TAU, k = Math.sqrt(1 - u * u), rr = 0.62 + 0.38 * Math.sqrt(RR()), c = [Math.cos(a) * k * 2.05 * rr, 4.35 + u * 1.6 * rr, Math.sin(a) * k * 2.05 * rr], sz = 0.80 + RR() * 0.40, id = RR();
        const q = new THREE.PlaneGeometry(sz * 2, sz * 2).rotateX(RR() * 3).rotateY(RR() * 6), P = q.attributes.position, I = q.index.array, UV = q.attributes.uv; const V = [0, 1, 2, 3].map((j) => [P.getX(j) + c[0], P.getY(j) + c[1], P.getZ(j) + c[2]]);
        for (const j of I) { const p = V[j]; g.P.push(...p); const n = [p[0], (p[1] - 3.9) * 1.25, p[2]], l = hyp(n[0], n[1], n[2]) || 1; g.N.push(n[0] / l, n[1] / l, n[2] / l); g.C.push(UV.getX(j), UV.getY(j), id, 1); } }
      let i = 0; tiles(g.build(), trees.filter((t) => !t.chk || locate(t.x, t.z).depth < -1), (t) => { i++; place(t.x, 0, t.z, i * 1.7, t.s * 1.15, t.s * (1.1 + (i % 5) * 0.09), t.s * 1.15); }, leafMat);
    }
    const propGeos = [
      new Geo().add(new THREE.ConeGeometry(0.24, 0.75, 10).translate(0, 0.4, 0), [1, 0.28, 0.06, 0.25]).box(0, 0.03, 0, 0.55, 0.06, 0.55, [0.9, 0.25, 0.06, 0.1]).build(),
      new Geo().add(new THREE.CylinderGeometry(0.34, 0.28, 1.0, 10).translate(0, 0.5, 0), [0.06, 0.2, 0.2, 0]).add(new THREE.CylinderGeometry(0.38, 0.38, 0.1, 10).translate(0, 1.03, 0), [0.12, 0.13, 0.15, 0]).build(),
      new Geo().box(0, 0.6, 0, 0.6, 1.2, 0.5, [0.08, 0.16, 0.42, 0]).box(0, 0.8, 0.26, 0.46, 0.4, 0.02, [0.5, 0.8, 1, 1.2]).build()];
    propGeos.forEach((g, t) => tiles(g, props.filter((p) => p.type === t), (p) => { p.y = 0; p.kind = "prop"; place(p.x, 0, p.z, p.h, 1, 1, 1); }));
    const knock = new Map(); // cell -> knockable things
    for (const p of lamps.concat(props)) { const k = hk(Math.floor(p.x / 20), Math.floor(p.z / 20)); if (!knock.has(k)) knock.set(k, []); knock.get(k).push(p); }

    { // low walls follow every edge of the drivable area; rails on the ring
      const g = new Geo();
      const seg = (a, b, H, col, top) => { g.quad([a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H, b[1]], [a[0], H, a[1]], col); if (top) g.quad([a[0], H, a[1]], [b[0], H, b[1]], [b[0], H + 0.12, b[1]], [a[0], H + 0.12, a[1]], top); };
      const look = (e) => (e.kind === 2 ? [0.85, [0.42, 0.41, 0.39, 0], [0.62, 0.60, 0.55, 0]] : e.kind === 3 ? [3.4, [0.26, 0.16, 0.12, 0], null] : [0.95, [0.36, 0.33, 0.29, 0], null]);
      for (const e of edges) { const [H, c, t] = look(e);
        for (const sd of [-1, 1]) { let last = null; const a = e.trimA + 3, b = e.len - e.trimB - 3, n = Math.max(1, Math.ceil((b - a) / 9));
          for (let i = 0; i <= n; i++) { const p = edgeAt(e, lerp(a, b, i / n)), o = (e.hw + e.sw + 0.2) * sd, q = [p.x - Math.cos(p.h) * o, p.z + Math.sin(p.h) * o]; if (last) seg(last, q, H, c, t); last = q; } } }
      for (const n of nodes) {
        const L = n.links.map((e) => { const s = e.a === n ? e.trimA + 3 : e.len - e.trimB - 3, p = edgeAt(e, s), dir = e.a === n ? p.h : p.h + PI; return { e, p, a: Math.atan2(p.x - n.x, p.z - n.z), dir }; }).sort((a, b) => a.a - b.a);
        for (let i = 0; i < L.length; i++) { const A = L[i], B = L[(i + 1) % L.length]; let gap = B.a - A.a; if (gap <= 0) gap += TAU; if (gap < 2.6) continue;
          const oA = A.e.hw + A.e.sw + 0.2, oB = B.e.hw + B.e.sw + 0.2, o = Math.max(oA, oB); const [H, c, t] = look(A.e);
          const pts = [[A.p.x + Math.sin(A.dir + PI / 2) * oA, A.p.z + Math.cos(A.dir + PI / 2) * oA]]; const m0 = A.a + PI / 2, m1 = A.a + gap - PI / 2, k = m1 - m0 > 0.5 ? 4 : 0;
          for (let q = 0; q <= k; q++) { const an = k ? lerp(m0, m1, q / k) : (m0 + m1) / 2; pts.push([n.x + Math.sin(an) * o, n.z + Math.cos(an) * o]); }
          pts.push([B.p.x + Math.sin(B.dir - PI / 2) * oB, B.p.z + Math.cos(B.dir - PI / 2) * oB]); for (let q = 0; q < pts.length - 1; q++) seg(pts[q], pts[q + 1], H, c, t); }
      }
      const m = new THREE.Mesh(g.build(), propMat); m.frustumCulled = false; m.layers.enable(1); scene.add(m);
    }

    // invented storefront signs painted into one atlas
    {
      const names = [["MOONJAW", "RECORDS", "#ff4f7b"], ["KITEFISH", "GRILL", "#ffb03a"], ["ORIEL", "HOTEL", "#8fd8ff"], ["PIXEL PAWN", "WE BUY IT", "#7dff9a"], ["TIDEWATER", "GYM 24H", "#46e8d2"], ["LUMA", "TAXI 555", "#ffe04a"], ["OCTAVE", "ARCADE", "#c58bff"], ["BRINE & CO", "SEA SUPPLY", "#ff7d4d"]];
      let tex = null;
      if (typeof OffscreenCanvas !== "undefined") {
        const oc = new OffscreenCanvas(1024, 512), g = oc.getContext("2d");
        names.forEach((n, i) => { const x = (i % 4) * 256, y = Math.floor(i / 4) * 256; g.fillStyle = "#07060f"; g.fillRect(x, y, 256, 256); g.strokeStyle = n[2]; g.lineWidth = 7; g.strokeRect(x + 13, y + 13, 230, 230); g.fillStyle = n[2]; g.textAlign = "center";
          let f = 74; g.font = `italic 900 ${f}px sans-serif`; while (g.measureText(n[0]).width > 208) g.font = `italic 900 ${--f}px sans-serif`; g.fillText(n[0], x + 128, y + 126);
          g.fillStyle = "#ffffff"; g.font = "bold 34px sans-serif"; g.fillText(n[1], x + 128, y + 186); });
        tex = new THREE.CanvasTexture(oc); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      } else { tex = new THREE.DataTexture(new Uint8Array([255, 90, 60, 255]), 1, 1); tex.needsUpdate = true; }
      const g = new THREE.PlaneGeometry(1, 1), im = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({ uniforms: Object.assign({ uT: { value: tex } }, U),
        vertexShader: `attribute float iK; varying vec2 vU; varying vec3 vW; varying float vK; void main(){ vK=iK; vU=vec2((uv.x+mod(iK,4.))/4.,(uv.y+1.-floor(mod(iK,8.)/4.))/2.); vec4 w=instanceMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
        fragmentShader: `varying vec2 vU; varying vec3 vW; varying float vK; uniform sampler2D uT; uniform vec3 uCam; uniform float uTime; ${GL_SKY} void main(){ vec3 c=texture2D(uT,vU).rgb; float k=h21(vec2(vK,3.)); float fl=k>.86? step(.12,fract(sin(floor(uTime*9.)+vK)*41.)) : 1.; gl_FragColor=vec4(fogMix(c*c*1.5*fl+c*.22,vW,uCam),1.); }` }), Math.max(1, signs.length));
      const K = new Float32Array(signs.length);
      signs.forEach((s, i) => { const b = s.b, w = Math.min(b.w * 0.6, s.big ? 9 : 4.6), o = b.d / 2 + 0.28; im.setMatrixAt(i, place(b.x + Math.sin(b.h) * o, s.y, b.z + Math.cos(b.h) * o, b.h, w, w * 0.8, 1)); K[i] = Math.floor(b.seed * 7999); });
      g.setAttribute("iK", new THREE.InstancedBufferAttribute(K, 1)); im.frustumCulled = false; scene.add(im);
    }
    // containers with cranes on the south quay
    { const g = new Geo(), c = [0.55, 0.16, 0.05, 0.05];
      for (const x of [-7, 7]) for (const z of [-5, 5]) g.box(x, 14, z, 0.9, 28, 0.9, c); g.box(0, 28, 0, 15.5, 1.4, 11, c).box(0, 30, 12, 2, 2, 62, c).box(0, 36, 0, 1, 12, 1, c).box(0, 41, 14, 0.4, 0.4, 32, c, 0, 0.5).box(0, 42.3, 0, 0.6, 0.6, 0.6, [1, 0.12, 0.08, 9]);
      const im = inst(g.build(), 5); [-60, 90, 250, 395, 520].forEach((x, i) => { let b = ringPts[0]; for (const p of ringPts) if (p.z > 0 && Math.abs(p.x - x) < Math.abs(b.x - x)) b = p; if (b.z < 0) b = { x, z: 860 }; im.setMatrixAt(i, place(b.x, 0, b.z + 36, 0, 1, 1, 1)); }); }

    // wreck spots: a fuel stop that blows, or a scaffold that drops
    const wreckGeo = [
      new Geo().box(0, 5, 0, 5.2, 0.6, 9, [0.75, 0.2, 0.1, 0.2]).box(0, 4.65, 0, 4.8, 0.1, 8.6, [1, 0.86, 0.66, 1.7]).box(0, 5, 4.55, 5.2, 0.55, 0.1, [1, 0.35, 0.15, 2.6]).box(0, 5, -4.55, 5.2, 0.55, 0.1, [1, 0.35, 0.15, 2.6])
        .box(-1.8, 2.4, 3.4, 0.3, 4.8, 0.3, [0.4, 0.4, 0.45, 0]).box(-1.8, 2.4, -3.4, 0.3, 4.8, 0.3, [0.4, 0.4, 0.45, 0]).box(-1.6, 0.9, 1.5, 0.7, 1.8, 0.5, [0.8, 0.8, 0.85, 0.2]).box(-1.6, 0.9, -1.5, 0.7, 1.8, 0.5, [0.8, 0.8, 0.85, 0.2]).build(),
      (() => { const g = new Geo(), c = [0.62, 0.42, 0.08, 0.15]; for (const x of [-1.5, 1.5]) for (const z of [-4.5, 0, 4.5]) g.box(x, 5, z, 0.14, 10, 0.14, c); for (const y of [2.6, 5.2, 7.8, 10]) { g.box(0, y, 0, 3.2, 0.12, 9.3, [0.3, 0.2, 0.12, 0]); g.box(1.5, y + 0.8, 0, 0.08, 0.08, 9.2, c); g.box(-1.5, y + 0.8, 0, 0.08, 0.08, 9.2, c); }
        g.add(new THREE.CylinderGeometry(1.4, 1.4, 6, 12).rotateX(PI / 2).translate(0, 11.5, 0), [0.35, 0.4, 0.46, 0]); g.box(0, 10.2, 4.75, 2.6, 0.6, 0.1, [1, 0.6, 0.1, 3]); return g.build(); })()];
    for (const w of wreckSpots) { w.mesh = new THREE.Mesh(wreckGeo[w.type], propMat); w.mesh.position.set(w.x, 0, w.z); w.mesh.rotation.y = w.h + (w.side > 0 ? PI : 0); w.baseY = w.mesh.rotation.y; w.mesh.rotation.order = "YXZ"; w.mesh.layers.enable(1); scene.add(w.mesh); }
    // jump ramps on the ring's shoulders
    const ramps = [];
    { const g = new Geo(), A = [0.12, 0.12, 0.15, 0], w = 2.1; g.quad([-w, 0.02, -5], [w, 0.02, -5], [w, 1.7, 5], [-w, 1.7, 5], [0.20, 0.17, 0.2, 0]); g.quad([-w, 0, 5], [w, 0, 5], [w, 1.7, 5], [-w, 1.7, 5], A); g.tri([-w, 0, -5], [-w, 0, 5], [-w, 1.7, 5], A); g.tri([w, 0, -5], [w, 0, 5], [w, 1.7, 5], A);
      for (const z of [-3, 0, 3]) for (const s of [-1, 1]) g.quad([0, (z + 5) * 0.17 + 0.03, z], [s * 1.6, (z + 3.8) * 0.17 + 0.03, z - 1.2], [s * 1.6, (z + 4.3) * 0.17 + 0.03, z - 0.7], [0, (z + 5.5) * 0.17 + 0.03, z + 0.5], [1, 0.6, 0.1, 2.2]);
      const ringE = edges.filter((e) => e.kind === 2), im = inst(g.build(), 8); let k = 0;
      ringE.forEach((e, i) => { if (i % 3 === 2 || k >= 8) return; const p = edgeAt(e, e.len * 0.55), sd = i % 2 ? 1 : -1, h = sd > 0 ? p.h : p.h + PI, o = 11.2 * sd; // right-hand side of travel
        const r = { x: p.x - Math.cos(p.h) * o, z: p.z + Math.sin(p.h) * o, h }; ramps.push(r); im.setMatrixAt(k++, place(r.x, 0, r.z, r.h, 1, 1, 1)); }); im.count = k; }
    loadBar.style.width = "68%"; await breathe();

    // =====================================================================
    // 8. Cars. Bodies are lofted from side and plan profiles. aPart picks a
    //    finish: 0 paint 1 glass 2 trim 3 metal 4 head 5 tail 6 rim 7/8 siren
    //    9 plate 10 tyre 11 disc 12 amber
    // =====================================================================
    function curve(keys) { // monotone cubic
      const n = keys.length, m = []; for (let i = 0; i < n; i++) { if (!i || i === n - 1) { m.push(0); continue; }
        const a = (keys[i][1] - keys[i - 1][1]) / (keys[i][0] - keys[i - 1][0]), b = (keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]); m.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b)); }
      if (n > 1) { m[0] = (keys[1][1] - keys[0][1]) / (keys[1][0] - keys[0][0]); m[n - 1] = (keys[n - 1][1] - keys[n - 2][1]) / (keys[n - 1][0] - keys[n - 2][0]); }
      return (x) => { if (x <= keys[0][0]) return keys[0][1]; if (x >= keys[n - 1][0]) return keys[n - 1][1]; let i = 0; while (keys[i + 1][0] < x) i++;
        const h = keys[i + 1][0] - keys[i][0], t = (x - keys[i][0]) / h, t2 = t * t, t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * keys[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * keys[i + 1][1] + (t3 - t2) * h * m[i + 1]; };
    }
    function loft(g, rows, part, mid, fix, uvf) { // rows[i][j] = [x,y,z]; smooth normals, oriented away from mid
      const n = rows.length, m = rows[0].length, NN = [];
      for (let i = 0; i < n; i++) { NN.push([]); for (let j = 0; j < m; j++) {
        const a = rows[Math.max(0, i - 1)][j], b = rows[Math.min(n - 1, i + 1)][j], c = rows[i][Math.max(0, j - 1)], d = rows[i][Math.min(m - 1, j + 1)];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]]; let q = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const l = hyp(q[0], q[1], q[2]) || 1, p = rows[i][j], o = mid(p); if (q[0] * o[0] + q[1] * o[1] + q[2] * o[2] < 0) q = q.map((k) => -k); q = q.map((k) => k / l); if (fix) { fix(i, j, q); const l2 = hyp(q[0], q[1], q[2]) || 1; q = q.map((k) => k / l2); } NN[i].push(q); } }
      for (let i = 0; i < n - 1; i++) for (let j = 0; j < m - 1; j++) { const pt = [part(i, j), 0, 0]; if (pt[0] < 0) continue; if (uvf) { const U4 = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => [pt[0], ...uvf(a, b)]); g.tri(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], U4[0], NN[i][j], NN[i + 1][j], NN[i + 1][j + 1], U4[1], U4[2]); g.tri(rows[i][j], rows[i + 1][j + 1], rows[i][j + 1], U4[0], NN[i][j], NN[i + 1][j + 1], NN[i][j + 1], U4[2], U4[3]); continue; }
        g.tri(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], pt, NN[i][j], NN[i + 1][j], NN[i + 1][j + 1]); g.tri(rows[i][j], rows[i + 1][j + 1], rows[i][j + 1], pt, NN[i][j], NN[i + 1][j + 1], NN[i][j + 1]); }
    }
    function buildCar(S) {
      const g = new Geo(), L = S.L / 2, Wd = S.W / 2, b0_ = curve(S.belt), h0_ = curve(S.hood), arch = (zn) => { let m = 0; for (const a of [S.axF, S.axR]) { const d = (zn * S.L / 2 - a) / 0.78; m = Math.max(m, (S.R * 2 + 0.165 + (S.lift || 0) * 0.5) * (1 - 0.30 * d * d)); } return m; }, belt = (zn) => { const a = b0_(zn), b = arch(zn), k = clamp(0.5 + (b - a) / 0.16, 0, 1); return a + (b - a) * k + 0.04 * k * (1 - k); }, hood = (zn) => Math.max(h0_(zn), belt(zn) - 0.07), plan = curve(S.plan), Rw = S.R + 0.07, wy = S.R;
      const st = []; for (let i = 0; i <= 46; i++) { const t = i / 46; st.push(lerp(t, 0.5 - 0.5 * Math.cos(t * PI), 0.35) * 2 - 1); }
      const yBot = (z) => { let y = lerp(0.19, 0.27, sstep(0.75, 1, Math.abs(z / L))) + (S.lift || 0); for (const a of [S.axF, S.axR]) { const d = Math.abs(z - a); if (d < Rw) y = Math.max(y, wy + Math.sqrt(Rw * Rw - d * d) * 0.96); } return y; };
      const flare = (z) => { let f = 0; for (const a of [S.axF, S.axR]) f = Math.max(f, Math.exp(-Math.pow((z - a) / 0.52, 2)) * (a === S.axR ? S.hipR || 0.05 : S.hipF || 0.035)); return f; };
      const HF = [0, 0.07, 0.16, 0.28, 0.4, 0.52, 0.6, 0.66, 0.74, 0.83, 0.91, 0.96, 1], xfc = curve([[0, 0.93], [0.10, 0.975], [0.3, 0.985], [0.52, 0.985], [0.63, 1.012], [0.70, 0.985], [0.86, 0.965], [0.95, 0.93], [1, 0.885]]), XF = HF.map(xfc), HN = HF.length - 1;
      const sidePt = (zn, j, s) => { const z = zn * L, y0 = 0.19 + (S.lift || 0), yt = belt(zn), yb = yBot(z), y = Math.max(yb, lerp(y0, yt, HF[j])), w = Wd * plan(zn);
        let x = w * XF[j] + flare(z) * (1 - Math.abs(HF[j] - 0.5) * 0.9); if (S.scoop) x -= S.scoop * Math.exp(-Math.pow((z - S.scoopZ) / 0.42, 2)) * Math.exp(-Math.pow((HF[j] - 0.52) / 0.17, 2)); return [x * s, Math.min(y, yt), z]; };
      const away = (p) => [p[0], 0.05, p[2] * 0.12];
      for (const s of [-1, 1]) loft(g, st.map((zn) => HF.map((_, j) => sidePt(zn, j, s))), (i, j) => { const zn = st[i], z = zn * L;
        if (j === 0 && Math.abs(z - S.axF) > Rw && Math.abs(z - S.axR) > Rw) return 2; if (S.scoop && Math.abs(z - S.scoopZ - 0.1) < 0.2 && j >= 4 && j <= 6) return 2; return 0; }, away, (i, j, n) => { const zn = st[i], e = sstep(0.86, 1, Math.abs(zn)); n[2] += Math.sign(zn) * e * 0.9; n[1] += sstep(0.86, 1, HF[j]) * 0.9; });
      const T = [-1, -0.94, -0.78, -0.5, -0.2, 0, 0.2, 0.5, 0.78, 0.94, 1];
      const topPt = (zn, t) => { const e = sidePt(zn, HN, 1)[0], yt = belt(zn), yc = hood(zn), a = Math.abs(t), bulge = S.bulge && zn > 0.2 ? S.bulge * Math.exp(-Math.pow((a - 0.3) / 0.13, 2)) * sstep(0.95, 0.6, zn) : 0; return [e * t, yt + (yc - yt) * (1 - Math.pow(a, 2.6)) + bulge, zn * L]; };
      loft(g, st.map((zn) => T.map((t) => topPt(zn, t))), (i, j) => { const zn = st[i], t = (T[j] + T[j + 1]) / 2; if (S.vent && zn > 0.42 && zn < 0.56 && Math.abs(Math.abs(t) - 0.35) < 0.16) return 2; return 0; }, () => [0, 1, 0], (i, j, n) => { const t = T[j], zn = st[i]; n[0] += Math.sign(t) * sstep(0.8, 1, Math.abs(t)) * 0.8; n[2] += Math.sign(zn) * sstep(0.93, 1, Math.abs(zn)) * 0.8; });
      // fascias
      for (const f of [1, -1]) {
        const nr = 8, nc = 20, rows = [];
        for (let r = 0; r <= nr; r++) { const v = r / nr, row = []; for (let c = 0; c <= nc; c++) { const t = (c / nc) * 2 - 1, top = topPt(f, t)[1], y0 = yBot(f * L), y = lerp(y0, top, v);
          const xw = Wd * plan(f) * xfc(v) + flare(f * L); row.push([xw * t, y, f * (L + (1 - Math.pow(Math.abs(t), 2.3)) * (f > 0 ? 0.24 : 0.15) * (0.55 + 0.45 * Math.sin(v * PI)))]); } rows.push(row); }
        loft(g, rows, () => (f > 0 ? 20 : 21), () => [0, 0, f], (r, c, n) => { const t = (c / nc) * 2 - 1, v = r / nr; n[0] += Math.sign(t) * sstep(0.72, 1, Math.abs(t)) * 0.9; n[1] += sstep(0.85, 1, v) * 0.7 - sstep(0.2, 0, v) * 0.5; }, (r, c) => [(c / nc) * 2 - 1, r / nr]);
      }
      // cabin
      if (S.cab) {
        const [zr, zrr, zrf, zf] = S.cab, H = S.roof, tw = S.tw || 0.7, prof = (z) => { const b = hood(z / L) - 0.03; if (z >= zrf) { const t = (zf - z) / (zf - zrf); return lerp(b, H, 1 - Math.pow(1 - t, 1.35)); } if (z <= zrr) { const t = (z - zr) / (zrr - zr); return lerp(b, H, 1 - Math.pow(1 - t, S.fast || 1.5)); } return H + 0.025 * Math.sin(((z - zrr) / (zrf - zrr)) * PI); };
        const zs = []; for (let i = 0; i <= 10; i++) zs.push(lerp(zr, zrr, i / 10)); for (let i = 1; i <= 12; i++) zs.push(lerp(zrr, zrf, i / 12)); for (let i = 1; i <= 10; i++) zs.push(lerp(zrf, zf, i / 10));
        const sec = (z) => { const zn = z / L, yb = belt(zn) - 0.03, yt = prof(z), wb = sidePt(zn, HN, 1)[0] * 0.965, k = clamp((yt - yb) / (H - yb), 0, 1), wt = lerp(wb * 0.93, Wd * tw, k); return { yb, yt, wb, wt }; };
        for (const s of [-1, 1]) loft(g, zs.map((z) => { const q = sec(z), r = []; for (let j = 0; j <= 5; j++) { const t = j / 5; r.push([s * (lerp(q.wb, q.wt, t) + 0.035 * Math.sin(t * PI)), lerp(q.yb, q.yt - 0.035, t), z]); } return r; }),
          (i, j) => { const z = (zs[i] + zs[i + 1]) / 2; if (z < zr + (zrr - zr) * (S.cp || 0.75)) return 0; if (j === 4) return S.roofDark ? 2 : 0; if (S.pillar != null && Math.abs(z - S.pillar) < 0.09) return 2; if (S.van && z < zrr + 0.9) return 0; return 1; }, away);
        loft(g, zs.map((z) => { const q = sec(z), r = []; for (let j = 0; j <= 10; j++) { const t = (j / 10) * 2 - 1; r.push([t * q.wt, q.yt - 0.035 * Math.pow(Math.abs(t), 3), z]); } return r; }),
          (i, j) => { const z = (zs[i] + zs[i + 1]) / 2; if (z > zrf || z < zrr) { if (j === 0 || j === 9) return 0; if (S.louver && z < zrr) return i % 2 ? 2 : 0; return 1; } return S.roofDark ? 2 : 0; }, () => [0, 1, 0]);
      }
      const P0 = [0, 0, 0], P2 = [2, 0, 0], P3 = [3, 0, 0];
      const foil = (y, z, w, d, th, part, tip) => { const pr = [[0.5, 0.0], [0.42, 0.55], [0.15, 1], [-0.2, 0.75], [-0.5, 0.35], [-0.5, 0.2], [-0.1, 0.05], [0.25, -0.35], [0.5, 0]], rows = []; for (let i = 0; i <= 12; i++) { const t = (i / 12) * 2 - 1, k = 1 - Math.pow(Math.abs(t), 6) * (tip || 0); rows.push(pr.map((q) => [t * w / 2, y + q[1] * th - q[0] * d * 0.22 - (tip ? Math.pow(Math.abs(t), 4) * 0.05 : 0), z + q[0] * d * k])); } loft(g, rows, () => part[0], (p) => [0, p[1] - y - 0.004, (p[2] - z) * 0.2]); };
      g.box(0, 0.42 + (S.lift || 0) / 2, 0, S.W - 0.62, 0.42, S.L - 0.5, P2);
      if (!S.plain) { g.add(new THREE.CylinderGeometry(S.W * 0.47, S.W * 0.47, 0.025, 30, 1, false, -PI / 2, PI).scale(1, 1, 0.42).translate(0, 0.16, L - 0.12), P2); for (const s of [-1, 1]) g.box(s * (Wd - 0.09), 0.18, (S.axF + S.axR) / 2, 0.12, 0.05, S.axF - S.axR - 2 * Rw - 0.05, P2); for (const x of [-0.45, -0.15, 0.15, 0.45]) g.box(x, 0.23, -L + 0.14, 0.03, 0.14, 0.4, P2); }
      if (S.cab) { const mz = S.cab[3] - 0.42, my = belt(mz / L) + 0.12; for (const s of [-1, 1]) { g.add(new THREE.SphereGeometry(1, 12, 9).scale(0.115, 0.068, 0.085).translate(s * (Wd + 0.075), my + 0.01, mz), P0); g.box(s * (Wd + 0.075), my + 0.01, mz - 0.074, 0.17, 0.085, 0.02, [1, 0, 0]); g.box(s * (Wd - 0.05), my - 0.05, mz + 0.02, 0.18, 0.02, 0.05, P2); } }
      for (const x of S.pipes || []) { g.add(new THREE.CylinderGeometry(0.058, 0.052, 0.2, 14, 1, true).rotateX(PI / 2).translate(x, 0.32, -L - 0.10), P3); g.add(new THREE.CircleGeometry(0.05, 12).rotateY(PI).translate(x, 0.32, -L - 0.12), [14, 0, 0]); }
      if (S.wing) { const [y, z, w, d] = S.wing; if (S.wingP) foil(y, z, w, d, 0.045, S.wingP, 0.35); else { foil(y, z, w, d, 0.03, P2); for (const s of [-1, 1]) { g.box(s * w / 2, y - 0.03, z, 0.012, 0.09, d + 0.02, P2); const yb = hood(clamp(z / L, -0.97, 1)) - 0.02; g.box(s * w * 0.30, (y + yb) / 2, z + 0.05, 0.018, y - yb, 0.10, P2, 0, -0.12); } } }
      if (S.duck) foil(hood(-0.97) + 0.035, -L + 0.10, S.W * 0.80, 0.24, 0.05, P0, 0.4);
      if (S.bar) { g.box(0, S.roof + 0.05, S.bar, 1.18, 0.05, 0.3, P2); g.box(-0.31, S.roof + 0.13, S.bar, 0.52, 0.11, 0.24, [7, 0, 0]); g.box(0.31, S.roof + 0.13, S.bar, 0.52, 0.11, 0.24, [8, 0, 0]); }
      if (S.ram) { for (const y of [0.42, 0.62, 0.82]) g.box(0, y, L + 0.24, S.W * 0.72, 0.07, 0.08, P2); for (const x of [-0.6, 0, 0.6]) g.box(x, 0.62, L + 0.22, 0.08, 0.5, 0.1, P2); }
      if (S.cargo) { g.box(0, S.cargo[0] / 2 + 0.62, S.cargo[1], S.W * 0.98, S.cargo[0], S.cargo[2], [13, 0, 0]); g.box(0, 0.6, S.cargo[1], S.W * 0.9, 0.16, S.cargo[2], P2); }
      const geo = g.build("aPart", 3); return geo;
    }
    const base = { plan: [[-1, 0.86], [-0.9, 0.95], [-0.6, 1], [0.3, 0.985], [0.8, 0.95], [0.93, 0.89], [1, 0.8]] };
    const mk = (o) => Object.assign({}, base, o);
    const MODELS = {
      moth: mk({ L: 3.95, W: 1.74, R: 0.33, axF: 1.22, axR: -1.2, belt: [[-1, 0.86], [-0.6, 0.93], [0.2, 0.87], [0.8, 0.74], [1, 0.62]], hood: [[-1, 0.9], [-0.7, 0.96], [0.25, 0.94], [0.8, 0.82], [1, 0.66]], cab: [-1.92, -1.35, 0.1, 0.92], roof: 1.40, tw: 0.70, cp: 0.55, pillar: -0.42, lamp: 0, tail: 0, grille: 0.6, pipes: [0.5], wing: [1.372, -1.45, 1.06, 0.36], wingP: [0], hipR: 0.06, hipF: 0.05, vent: 1 }),
      kestrel: mk({ L: 4.4, W: 1.82, R: 0.34, axF: 1.36, axR: -1.28, belt: [[-1, 0.83], [-0.6, 0.88], [0, 0.82], [0.7, 0.72], [1, 0.56]], hood: [[-1, 0.88], [-0.7, 0.93], [0.1, 0.89], [0.7, 0.80], [1, 0.60]], cab: [-1.85, -0.72, 0.02, 0.92], roof: 1.24, tw: 0.66, pillar: -0.62, lamp: 1, tail: 2, grille: 0.55, pipes: [-0.5, 0.5], wing: [1.18, -1.95, 1.4, 0.32], hipR: 0.09, hipF: 0.06, vent: 1 }),
      brawler: mk({ L: 4.75, W: 1.93, R: 0.36, axF: 1.45, axR: -1.38, belt: [[-1, 0.88], [-0.6, 0.95], [0, 0.88], [0.6, 0.86], [0.92, 0.80], [1, 0.72]], hood: [[-1, 0.92], [-0.7, 0.98], [0.1, 0.94], [0.6, 0.93], [0.92, 0.86], [1, 0.76]], plan: [[-1, 0.9], [-0.9, 0.96], [-0.6, 1], [0.3, 0.98], [0.85, 0.97], [1, 0.88]], cab: [-2.05, -0.85, -0.15, 0.62], roof: 1.29, tw: 0.66, fast: 1.25, louver: 1, pillar: -0.75, lamp: 2, tail: 1, grille: 0.62, pipes: [-0.62, -0.45, 0.45, 0.62], duck: 1, bulge: 0.05, hipR: 0.1, hipF: 0.06 }),
      sable: mk({ L: 4.6, W: 1.92, R: 0.355, axF: 1.42, axR: -1.30, belt: [[-1, 0.82], [-0.6, 0.89], [0, 0.79], [0.7, 0.71], [1, 0.52]], hood: [[-1, 0.86], [-0.7, 0.94], [0.1, 0.86], [0.7, 0.77], [1, 0.56]], cab: [-2.0, -0.7, -0.2, 0.74], roof: 1.21, tw: 0.63, fast: 1.3, pillar: -0.7, lamp: 0, tail: 3, grille: 0.5, pipes: [-0.6, 0.6], duck: 1, hipR: 0.11, hipF: 0.06, vent: 1, scoop: 0.05, scoopZ: 0.62 }),
      vanta: mk({ L: 4.5, W: 1.99, R: 0.35, axF: 1.38, axR: -1.28, belt: [[-1, 0.86], [-0.6, 0.92], [-0.2, 0.80], [0.4, 0.70], [0.8, 0.60], [1, 0.43]], hood: [[-1, 0.90], [-0.6, 0.98], [0, 0.82], [0.5, 0.72], [0.8, 0.62], [1, 0.46]], cab: [-1.55, -0.35, 0.2, 1.22], roof: 1.13, tw: 0.60, fast: 1.2, louver: 1, pillar: -0.42, lamp: 1, tail: 1, grille: 0.34, pipes: [-0.12, 0.12], wing: [1.17, -1.98, 1.55, 0.34], hipR: 0.12, hipF: 0.07, scoop: 0.12, scoopZ: -0.52, vent: 1 }),
      halo: mk({ L: 4.62, W: 2.04, R: 0.36, axF: 1.44, axR: -1.38, belt: [[-1, 0.84], [-0.65, 0.93], [-0.2, 0.76], [0.35, 0.70], [0.65, 0.72], [0.9, 0.54], [1, 0.40]], hood: [[-1, 0.86], [-0.6, 0.94], [0, 0.78], [0.5, 0.66], [0.85, 0.54], [1, 0.42]], plan: [[-1, 0.84], [-0.85, 0.97], [-0.55, 1], [-0.1, 0.90], [0.3, 0.92], [0.65, 0.98], [0.9, 0.93], [1, 0.8]], cab: [-1.7, -0.25, 0.3, 1.34], roof: 1.09, tw: 0.52, fast: 1.12, roofDark: 1, lamp: 3, tail: 1, grille: 0.4, pipes: [0], wing: [1.02, -2.12, 1.75, 0.3], hipR: 0.13, hipF: 0.09, scoop: 0.15, scoopZ: -0.45, vent: 1 }),
      patrol: mk({ L: 4.8, W: 1.9, R: 0.345, axF: 1.45, axR: -1.42, belt: [[-1, 0.92], [-0.6, 0.97], [0.2, 0.90], [0.8, 0.80], [1, 0.68]], hood: [[-1, 0.96], [-0.7, 1.02], [0.2, 0.97], [0.8, 0.88], [1, 0.72]], cab: [-1.85, -0.95, 0.1, 1.05], roof: 1.42, tw: 0.70, pillar: -0.4, lamp: 0, tail: 0, grille: 0.58, pipes: [0.55], bar: -0.4, plain: 1, ram: 1 }),
      hawk: mk({ L: 4.65, W: 1.95, R: 0.355, axF: 1.42, axR: -1.34, belt: [[-1, 0.86], [-0.6, 0.91], [0.1, 0.83], [0.7, 0.75], [1, 0.58]], hood: [[-1, 0.9], [-0.7, 0.96], [0.1, 0.9], [0.7, 0.82], [1, 0.62]], cab: [-1.95, -0.75, -0.02, 0.9], roof: 1.26, tw: 0.66, pillar: -0.65, lamp: 1, tail: 1, grille: 0.6, pipes: [-0.5, 0.5], bar: -0.4, duck: 1, ram: 1, hipR: 0.09, vent: 1 }),
      rhino: mk({ L: 5.05, W: 2.12, R: 0.42, lift: 0.12, axF: 1.55, axR: -1.5, belt: [[-1, 1.12], [-0.5, 1.16], [0.3, 1.12], [0.85, 1.04], [1, 0.92]], hood: [[-1, 1.14], [-0.5, 1.2], [0.3, 1.2], [0.85, 1.13], [1, 0.98]], plan: [[-1, 0.92], [-0.85, 0.98], [0.5, 1], [0.9, 0.96], [1, 0.9]], cab: [-2.42, -2.15, 0.3, 0.98], roof: 1.9, tw: 0.78, cp: 0, pillar: -0.5, lamp: 2, tail: 3, grille: 0.52, bar: -0.2, plain: 1, ram: 1 }),
      sedan: mk({ L: 4.6, W: 1.8, R: 0.33, axF: 1.38, axR: -1.35, belt: [[-1, 0.92], [-0.6, 0.96], [0.2, 0.9], [0.8, 0.8], [1, 0.66]], hood: [[-1, 0.96], [-0.7, 1.0], [0.2, 0.97], [0.8, 0.87], [1, 0.7]], cab: [-1.85, -0.95, 0.1, 1.02], roof: 1.41, tw: 0.69, pillar: -0.4, lamp: 0, tail: 0, grille: 0.5, plain: 1 }),
      wagon: mk({ L: 4.6, W: 1.86, R: 0.37, lift: 0.08, axF: 1.38, axR: -1.38, belt: [[-1, 1.02], [-0.6, 1.05], [0.2, 1.0], [0.8, 0.92], [1, 0.78]], hood: [[-1, 1.05], [-0.7, 1.08], [0.2, 1.07], [0.8, 0.98], [1, 0.82]], cab: [-2.2, -1.75, 0.1, 0.95], roof: 1.68, tw: 0.72, cp: 0.2, pillar: -0.5, lamp: 1, tail: 3, grille: 0.56, plain: 1 }),
      van: mk({ L: 5.6, W: 2.05, R: 0.38, lift: 0.08, axF: 1.85, axR: -1.7, belt: [[-1, 1.05], [0.5, 1.05], [0.85, 1.0], [1, 0.85]], hood: [[-1, 1.05], [0.5, 1.1], [0.85, 1.06], [1, 0.9]], plan: [[-1, 0.96], [0.6, 1], [1, 0.9]], cab: [0.55, 0.75, 1.5, 2.2], roof: 2.0, tw: 0.8, cp: 0, lamp: 2, tail: 3, grille: 0.5, cargo: [2.1, -1.1, 3.35], plain: 1 })
    };
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance", stencil: false });
    } catch (e) { fatal("3D renderer", e); return; }
    renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false; renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.info.autoReset = false;
    ctx.onDestroy(() => { try { renderer.dispose(); } catch (e) { /* context already gone */ } });
    function carMaterial(S) {
      const k = [S.lamp || 0, S.tail || 0, S.grille || 0.5, S.plain ? 1 : 0], cz = S.cab ? S.cab[3] - 0.18 : 9;
      const own = Object.assign({ uDoor: { value: new THREE.Vector4(cz, S.pillar != null ? S.pillar - 0.12 : -9, S.L / 2, S.W / 2) }, uAx: { value: new THREE.Vector4(S.axF || 9, S.axR || -9, S.R || 0.3, S.L / 2) }, uK: { value: new THREE.Vector4(...k) } }, U);
      return new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: own, vertexShader: `attribute vec3 aPart; attribute vec4 iState; attribute vec3 iCol2; varying vec3 vP; varying vec4 vSt; varying vec3 vO,vWP,vC1,vC2,vWN,vLV; uniform vec3 uCam;
        float hh(vec3 p){ return fract(sin(dot(floor(p),vec3(12.7,78.2,37.7)))*4375.5); }
        void main(){ vec3 p=position; vO=position; vP=aPart; vSt=iState; vC2=iCol2; vC1=vec3(1.);
        #ifdef USE_INSTANCING_COLOR
          vC1=instanceColor;
        #endif
          if(aPart.x<2.5||aPart.x>19.5){ float e=hh(p*vec3(1.6,2.2,1.5)+31.); float dn=iState.w*(.4+.6*smoothstep(.4,1.,abs(p.z)/uAxL())); p-=normal*dn*.16*smoothstep(.35,.95,e); }
          vec4 w=instanceMatrix*vec4(p,1.); vWP=w.xyz; mat3 m=mat3(instanceMatrix); vWN=m*normal; vLV=(uCam-w.xyz)*m; gl_Position=projectionMatrix*viewMatrix*w; }`.replace("uniform vec3 uCam;", "uniform vec3 uCam; uniform vec4 uAx; float uAxL(){ return uAx.w; }"),
        fragmentShader: `varying vec3 vP; varying vec4 vSt; varying vec3 vO,vWP,vC1,vC2,vWN,vLV; uniform vec4 uDoor,uAx,uK; uniform vec3 uCam; ${GL_SKY} ${GL_LIGHTS}
        float sb(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
        float fl(float d){ float w=fwidth(d)*.8+.0004; return smoothstep(w,-w,d); }
        vec3 envR(vec3 r, float ro){ vec3 k=skyBase(vec3(r.x,abs(r.y),r.z)); vec2 f=vec2(sin(uHeadP.z),cos(uHeadP.z)), R=vec2(-f.y,f.x); vec2 rel=vWP.xz-uHeadP.xy; float lat=dot(rel,R), rl=dot(r.xz,R), sd=sign(rl), t=(sd*17.-lat)/(abs(rl)<.02?.02*sd:rl);
          float yy=vWP.y+r.y*t, al=dot(vWP.xz,f)+dot(r.xz,f)*t; float id=floor(al/19.), hb=9.+30.*h21(vec2(id,sd+4.)); float sf=.8+ro*22.+t*.02; float m=smoothstep(hb+sf,hb-sf,yy)*smoothstep(150.,50.,t); vec3 bc=mix(vec3(.13,.12,.125),vec3(.50,.34,.22),h21(vec2(id,sd+9.)))*(.55+.45*smoothstep(-2.,hb,yy)); bc*=mix(1.,.55+.75*step(.42,fract(yy/3.6))*step(.3,fract(al/3.)),1.-min(1.,ro*3.+t*.012)); bc+=vec3(.75,.55,.32)*smoothstep(4.2,2.6,yy)*step(.4,h21(vec2(id,sd+2.)))*.5; k=mix(k,bc,m);
          vec3 gr=vec3(.075,.07,.068)+skyBase(vec3(r.x,.12,r.z))*.10; k=mix(k,gr,smoothstep(.02+ro*.3,-.06-ro*.3,r.y)); return k; }
        vec3 hsv(float h){ return clamp(abs(fract(h+vec3(0.,.667,.333))*6.-3.)-1.,0.,1.); }
        void main(){
          float pt=floor(vP.x+.5); vec3 V=normalize(uCam-vWP), N=normalize(vWN); if(dot(N,V)<0.) N=-N; vec3 LV=normalize(vLV);
          vec3 paint=vC1; float liv=floor(vSt.z+.5); vec2 dz=vec2(uDoor.w,uAx.w);
          if(liv==1.) paint=mix(paint,vC2,fl(abs(abs(vO.x)-.225)-.115));
          else if(liv==2.){ float q=vO.z*.55+vO.y*1.35; paint=mix(paint,vC2,max(fl(abs(q-.70)-.15),fl(abs(q-.985)-.035))); }
          else if(liv==3.) paint=mix(vC2,paint,smoothstep(.40,.44,vO.y+.10*sin(vO.z*2.)));
          else if(liv==4.){ float mid=fl(abs(vO.z-(uDoor.x+uDoor.y-.62)*.5)-(uDoor.x-uDoor.y+.62)*.5); paint=mix(vec3(.010,.014,.022),vec3(.78,.80,.80),mid); float bd=fl(abs(vO.y-.655)-.045)*step(abs(vO.z),uAx.w-.25); paint=mix(paint,vec3(.75,.48,.02),bd); }
          else if(liv==5.){ vec2 q=vO.zy*vec2(2.6,3.4); float tri=step(fract(q.x+floor(q.y)*.5),fract(q.y)); paint=mix(paint,vC2,tri*smoothstep(.6,-1.6,vO.z)); }
          vec3 base=paint; float ro=.20, metal=0., coat=1., flake=1.; vec3 em=vec3(0.); float ao=1.;
          bool body=pt==0.||pt>19.5; float gap=0.;
          if(pt==0.){ // shut lines, handles, arch lips
            float sdm=step(.6,abs(vO.x)/uDoor.w); float bot=step(.25,vO.y);
            gap=max(gap,(1.-smoothstep(.004,.010,min(abs(vO.z-uDoor.x+.12*(vO.y-.5)),abs(vO.z-uDoor.y+.10*(vO.y-.6)))))*bot*sdm*step(.5,abs(normalize(vWN).y)<.72?1.:0.));
            gap=max(gap,(1.-smoothstep(.004,.010,abs(vO.y-.27)))*sdm*step(uDoor.y,vO.z)*step(vO.z,uDoor.x));
            gap=max(gap,(1.-smoothstep(.004,.010,abs(vO.z-uDoor.x-.24+vO.x*vO.x*.14)))*step(abs(vO.x),uDoor.w*.8)*step(.6,vO.y));
            gap=max(gap,(1.-smoothstep(.004,.010,abs(abs(vO.x)-uDoor.w*.80+.05*(vO.z-uDoor.x))))*step(uDoor.x+.24,vO.z)*step(.55,vO.y)*(1.-sdm*.0)*step(.6,N.y));
            float hd=sb(vec2(vO.z-uDoor.y-.24,vO.y-.70),vec2(.095,.016),.014)+ (1.-sdm)*9.; gap=max(gap,.5*fl(hd-.014)); if(hd<0.){ base*=1.15; }
            for(int i=0;i<2;i++){ float ax=i==0?uAx.x:uAx.y; float d=length(vec2(vO.z-ax,vO.y-uAx.z))-(uAx.z+.075); ao*=mix(1.,smoothstep(-.02,.05,d),sdm*.75); if(uK.w<.5) base=mix(base,vec3(.012),fl(d-.018)*sdm*step(vO.y,uAx.z*2.3)); }
            base=mix(base,vec3(.012),fl(vO.y-.225)*sdm);
          } else if(pt==20.){ vec2 p=vec2(abs(vP.y),vP.z); float asp=uDoor.w/.34; vec2 m=vec2(p.x*uDoor.w,p.y*.62); // front
            float gr=sb(m-vec2(0.,.20),vec2(uK.z*uDoor.w,.095),.05), si=sb(m-vec2(uDoor.w*.79,.17),vec2(.10,.085),.03), low=m.y-.055;
            if(uK.x==2.) gr=min(gr,sb(m-vec2(0.,.435),vec2(uDoor.w*.50,.075),.03)); float op=min(min(gr,si),low);
            gap=max(gap,1.-smoothstep(.003,.009,abs(m.y-.585))); gap=max(gap,(1.-smoothstep(.0,.012,abs(op)))*.8);
            if(op<0.){ vec2 h=m*46.; h.x+=.5*mod(floor(h.y*1.15),2.); vec2 hf=fract(vec2(h.x,h.y*1.15))-.5; float ms=smoothstep(.30,.42,max(abs(hf.x),abs(hf.y)*.9)); base=vec3(.010+.045*ms); ro=.45; coat=.25; flake=0.; ao*=.35+.65*smoothstep(0.,-.05,-op+(-.05)); }
            float bdg=length((m-vec2(0.,.40))*vec2(1.,1.35))-.036; if(uK.x!=2.&&bdg<0.){ base=vec3(.75); metal=1.; ro=.12; }
            vec2 q=m; float hl; if(uK.x==0.){ q-=vec2(uDoor.w*.77,.445); q.y-=q.x*.20; hl=sb(q,vec2(.17,.052),.035); } else if(uK.x==1.){ q-=vec2(uDoor.w*.75,.465); q.y-=q.x*.16; hl=sb(q,vec2(.20,.030),.02); } else if(uK.x==2.){ q-=vec2(uDoor.w*.76,.435); hl=length(vec2(abs(q.x)-.088,q.y))-.072; } else { q-=vec2(uDoor.w*.72,.49); q.y-=q.x*.10; hl=sb(q,vec2(.23,.020),.015); }
            gap=max(gap,(1.-smoothstep(.0,.010,abs(hl)))*.9);
            if(hl<0.){ vec2 o=q-LV.xy*vec2(sign(vO.x),1.)*.035; base=vec3(.03)+.10*step(.5,fract(o.x*28.)); ro=.05; flake=0.; float pj=uK.x==2.? length(vec2(abs(o.x)-.088,o.y))-.046 : length(vec2(abs(o.x-.02)-.062,o.y))-(uK.x==0.?.034:.019); base=mix(base,vec3(.55),fl(abs(pj)-.005)); em+=vec3(1.,.95,.86)*(fl(pj+.004)*7.*uHeadP.w); float drl=uK.x==2.? abs(length(vec2(abs(q.x)-.088,q.y))-.060)-.004 : abs(hl+.010)-.0035; em+=vec3(.9,.96,1.)*fl(drl)*4.*step(uK.x==2.?-1.:q.y,.02); }
            float amb=sb(m-vec2(uDoor.w*.97,.36),vec2(.02,.022),.008); if(amb<0.){ base=vec3(.75,.28,.02); em+=vec3(.35,.12,.0); }
          } else if(pt==21.){ vec2 p=vec2(abs(vP.y),vP.z); vec2 m=vec2(p.x*uDoor.w,p.y*.64); // rear
            float dif=m.y-.165-.03*smoothstep(.3,.6,m.x); gap=max(gap,1.-smoothstep(.003,.009,abs(m.y-.285-.012*smoothstep(.2,.7,m.x)))); gap=max(gap,(1.-smoothstep(.003,.009,abs(abs(m.x)-uDoor.w*.72)))*step(.285,m.y)*step(m.y,.60)*.0); gap=max(gap,(1.-smoothstep(.003,.009,abs(m.y-.615))));
            if(dif<0.){ float fn=smoothstep(.10,.02,abs(fract(m.x*5.2)-.5)); base=vec3(.014)+.03*fn*step(m.x,uDoor.w*.62); ro=.42; coat=.35; flake=0.; ao*=mix(.45,1.,fn); } gap=max(gap,1.-smoothstep(.0,.008,abs(dif)));
            float rfl=sb(m-vec2(uDoor.w*.80,.135),vec2(.075,.011),.005); if(rfl<0.){ base=vec3(.30,.01,.01); em+=vec3(.25,.01,.01); }
            float tl=9.; vec2 q=m; if(uK.y==0.){ q-=vec2(uDoor.w*.76,.445); q.y-=q.x*.10; tl=sb(q,vec2(.17,.060),.03); } else if(uK.y==1.){ q-=vec2(0.,.455); tl=sb(q,vec2(uDoor.w*.93,.034),.02); } else if(uK.y==2.){ q-=vec2(uDoor.w*.66,.445); q.x=abs(q.x)>.085?abs(abs(q.x)-.0)-.165:q.x; tl=length(q)-.066; if(tl>0.){ vec2 pz=m-vec2(0.,.445); float pn=sb(pz,vec2(uDoor.w*.94,.088),.03); if(pn<0.){ base=vec3(.013); ro=.25; flake=0.; } } } else { q-=vec2(uDoor.w*.90,.41); tl=sb(q,vec2(.055,.15),.02); }
            gap=max(gap,(1.-smoothstep(.0,.009,abs(tl)))*.9);
            if(tl<0.){ vec2 o=q-LV.xy*vec2(sign(vO.x),1.)*.022; float led=.55+.45*step(.35,fract(o.x*52.))*step(.3,fract(o.y*52.)); base=vec3(.20,.004,.006); ro=.05; flake=0.; float rim=fl(abs(tl+.014)-.0055); float inn=uK.y==1.? fl(abs(o.y)-.006) : fl(tl+.030); em+=vec3(3.4,.07,.05)*rim*(1.+vSt.x*.8)+vec3(1.5,.03,.03)*inn*led*(.30+vSt.x*3.6); em+=vec3(.12,.0,.0); if(uK.y==0.&&abs(o.y+.036)<.009&&q.x<.02){ base=vec3(.6); em=vec3(.2); } }
            vec2 pl=m-vec2(0.,.375); pl.x=vP.y*uDoor.w; if(uK.y==2.) pl.y+=.055; float pf=sb(pl,vec2(.205,.058),.008); if(pf<0.){ flake=0.; coat=.3; ro=.4; base=vec3(.66,.66,.62); vec2 g=vec2(pl.x/.052+3.5,pl.y/.066+.5); if(abs(pl.x)<.182&&g.y>0.&&g.y<1.){ vec2 gi=vec2(floor(g.x),floor(vSt.z*3.+vC1.r*91.)); vec2 gc=floor(vec2(fract(g.x)*4.,g.y*5.)); float sd=h21(gi+7.); float gl=0.; if(gc.x<3.){ gl=step(.5,fract(sin(dot(vec3(min(gc.x,2.-gc.x)+ (sd>.5?gc.x*1.7:0.),gc.y,sd*41.),vec3(12.9,78.2,37.7)))*437.5)); if(gc.x==0.) gl=max(gl,step(.3,sd)); } base=mix(base,vec3(.02,.03,.10),gl); } base=mix(base,vec3(.02),fl(abs(pf+.004)-.003)); }
          } else if(pt==1.){ base=vec3(.012,.014,.016); ro=.03; coat=1.6; flake=0.; float seat=smoothstep(.02,.0,abs(abs(vO.x-LV.x*.4)-.36)-.17)*smoothstep(1.12,1.05,vO.y-LV.y*.3); base+=.012*seat; }
          else if(pt==2.){ base=vec3(.016); ro=.5; coat=.35; flake=0.; }
          else if(pt==3.){ base=vec3(.62,.60,.57); metal=1.; ro=.18; coat=0.; flake=0.; }
          else if(pt==6.){ base=vec3(.50,.51,.53); metal=1.; ro=.24; coat=.4; flake=0.; float rr=length(vO.yz); base*=.35+.65*smoothstep(.12,.7,rr); base=mix(base,vec3(.85),smoothstep(.705,.735,rr)*step(rr,.79)); }
          else if(pt==7.){ base=vec3(.3,.01,.01); em=vec3(9.,.25,.3)*vSt.y*step(.5,fract(uTime*3.2+vSt.y*3.)); flake=0.; }
          else if(pt==8.){ base=vec3(.01,.02,.3); em=vec3(.3,.8,10.)*vSt.y*step(fract(uTime*3.2+vSt.y*3.),.5); flake=0.; }
          else if(pt==10.){ float rr=length(vO.yz); base=vec3(.020)*(.8+.5*step(.5,fract(atan(vO.y,vO.z)*9.5))*step(rr,.93)*step(.86,rr)); base*=rr>.97?.7+.6*step(.2,fract(atan(vO.y,vO.z)*22.+abs(vO.x)*1.5)):1.; ro=.75; coat=.12; flake=0.; }
          else if(pt==11.){ base=vec3(.36,.35,.34); metal=1.; ro=.3; coat=0.; flake=0.; em=vec3(1.6,.40,.08)*vSt.x*.6; }
          else if(pt==12.){ base=vec3(.55,.02,.015); ro=.25; flake=0.; }
          else if(pt==14.){ base=vec3(.004); coat=0.; ro=1.; flake=0.; }
          else if(pt==13.){ base=mix(vec3(.66,.64,.60),vC2,fl(abs(vO.y-1.2)-.28)*.8); base*=1.-.12*step(.94,fract(vO.z*2.2)); ro=.45; coat=.35; flake=0.; }
          base*=1.-.86*clamp(gap,0.,1.); ao*=.30+.70*smoothstep(.04,.55,vO.y+(pt>5.5&&pt<13.5?.6:0.));
          if(body){ float ds=fbm(vO.zy*5.+vO.x*3.); float dt=smoothstep(.60,.18,vO.y)*.30*ds+vSt.w*(.08+.30*smoothstep(.45,.75,ds)); base=mix(base,vec3(.12,.10,.08),dt); ro+=dt*.5; coat*=1.-dt*.8; }
          float sh=sunSh(vWP,N), nv=max(dot(N,V),0.), nl=max(dot(N,SUN),0.); vec3 R=reflect(-V,N), H=normalize(V+SUN); float nh=max(dot(N,H),0.), fr=pow(1.-nv,5.);
          vec3 dif=base*(1.-metal)*(ambi(N)*ao+SUNC*nl*sh*.62+roadLights(vWP.xz)*.35*step(vWP.y,3.)*ao+vec3(.10,.08,.06)*max(-N.y,0.));
          vec3 e1=envR(R,ro*.5); vec3 col=dif;
          if(flake>.5){ float fk=h21(floor(vO.xz*420.)+floor(vO.y*420.)); col=col*.60+base*(envR(R,.35)*.52*ao+SUNC*sh*(pow(nh,14.)*.26+pow(nh,60.)*.55*(.5+fk))); }
          if(metal>.5) col+=base*(envR(R,ro)*ao+SUNC*sh*pow(nh,mix(260.,24.,ro*2.))*2.);
          float F=(.045+.955*fr)*coat; col+=e1*F*mix(.35,1.,ao)+SUNC*sh*coat*(pow(nh,1400.)*(1.-ro)*11.+pow(nh,140.)*.10*(1.-ro));
          gl_FragColor=vec4(fogMix(col+em,vWP,uCam),1.); }` });
    }
    const carSets = {};
    function carSet(name, geo, S, cap) {
      const mat = carMaterial(S), im = new THREE.InstancedMesh(geo, mat, cap); im.frustumCulled = false; im.count = 0; im.setColorAt(0, new THREE.Color(1, 1, 1));
      const state = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4), col2 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); state.setUsage(THREE.DynamicDrawUsage); col2.setUsage(THREE.DynamicDrawUsage); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.layers.enable(1);
      geo.setAttribute("iState", state); geo.setAttribute("iCol2", col2); scene.add(im); return (carSets[name] = { im, state, col2, cap, n: 0 });
    }
    { let k = 0; for (const name of Object.keys(MODELS)) { carSet(name, buildCar(MODELS[name]), MODELS[name], name === "sedan" || name === "wagon" ? 26 : name === "patrol" || name === "hawk" || name === "moth" || name === "van" ? 16 : 10); if (++k % 4 === 0) { loadBar.style.width = 68 + k * 1.6 + "%"; await breathe(); } } }
    { // one wheel, outer face toward +x
      const g = new Geo(), lathe = (pts, part, seg) => { const rows = []; for (let i = 0; i <= seg; i++) { const a = (i / seg) * TAU; rows.push(pts.map(([x, r]) => [x, Math.sin(a) * r, Math.cos(a) * r])); }
        loft(g, rows, (i, j) => part(j), (p) => [p[0] * 0.8, p[1], p[2]]); };
      lathe([[-0.5, 0.7], [-0.5, 0.92], [-0.42, 0.985], [-0.3, 1], [0.3, 1], [0.42, 0.985], [0.5, 0.92], [0.48, 0.80], [0.42, 0.765]], () => 10, 24); lathe([[0.42, 0.785], [0.44, 0.75], [0.36, 0.71], [-0.3, 0.68]], () => 6, 24); lathe([[-0.05, 0.70], [-0.05, 0.02]], () => 2, 14); lathe([[0.06, 0.55], [0.06, 0.2]], () => 11, 18);
      g.box(0.10, 0.02, -0.44, 0.22, 0.36, 0.17, [12, 0, 0]);
      for (let i = 0; i < 10; i++) { const o = (i % 2 ? -1 : 1) * 0.085, a = Math.floor(i / 2) / 5 * TAU + o, pt = (x, rr, w) => { const c = Math.cos(a), s = Math.sin(a), bend = -o * (0.9 - rr); return [x, c * rr - s * (w + bend), s * rr + c * (w + bend)]; }, rows = [];
        for (const [x, rr, w] of [[0.22, 0.1, 0.055], [0.27, 0.3, 0.042], [0.34, 0.52, 0.036], [0.40, 0.73, 0.05]]) rows.push([pt(x - 0.10, rr, -w), pt(x, rr, -w * 0.8), pt(x + 0.015, rr, 0), pt(x, rr, w * 0.8), pt(x - 0.10, rr, w)]); loft(g, rows, () => 6, () => [1, 0, 0]); }
      g.add(new THREE.CylinderGeometry(0.10, 0.13, 0.10, 16).rotateZ(-PI / 2).translate(0.24, 0, 0), [3, 0, 0]); carSet("wheel", g.build("aPart", 3), { L: 9, W: 9 }, 260);
    }

    // =====================================================================
    // 9. Particles, contact shadows, skids, markers
    // =====================================================================
    function particles(n, additive) {
      const pos = new Float32Array(n * 3), col = new Float32Array(n * 4), sz = new Float32Array(n), P = []; for (let i = 0; i < n; i++) P.push({ l: 0 });
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("aC", new THREE.BufferAttribute(col, 4)); g.setAttribute("aS", new THREE.BufferAttribute(sz, 1));
      const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        vertexShader: `attribute vec4 aC; attribute float aS; varying vec4 vC; uniform float uPx; void main(){ vec4 p=viewMatrix*vec4(position,1.); float d=max(-p.z,.1); vC=aC; vC.a*=smoothstep(.6,2.5,d); gl_Position=projectionMatrix*p; gl_PointSize=min(uPx*aS/d,uPx*.5); }`,
        fragmentShader: additive ? `varying vec4 vC; void main(){ float r=max(0.,1.-length(gl_PointCoord-.5)*2.); gl_FragColor=vec4(vC.rgb*vC.a*r*r*3.,1.); }`
          : `varying vec4 vC; void main(){ float r=max(0.,1.-length(gl_PointCoord-.5)*2.); gl_FragColor=vec4(vC.rgb,vC.a*r*r*(3.-2.*r)); }` }));
      m.frustumCulled = false; m.renderOrder = additive ? 32 : 31; scene.add(m); let c = 0;
      return { m, emit(x, y, z, vx, vy, vz, life, size, grow, r, gg, b, a, grav) { const p = P[c]; c = (c + 1) % n; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.l = p.L = life; p.s = size; p.g = grow; p.r = r; p.gg = gg; p.b = b; p.a = a; p.gr = grav || 0; },
        step(dt) { for (let i = 0; i < n; i++) { const p = P[i]; if (p.l <= 0) { sz[i] = 0; col[i * 4 + 3] = 0; continue; } p.l -= dt; p.vy -= p.gr * dt; const k = Math.exp(-(p.gr ? 0.4 : 1.6) * dt); p.vx *= k; p.vz *= k; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.y < 0.04) { p.y = 0.04; p.vy *= -0.4; } p.s += p.g * dt;
          pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z; sz[i] = p.s; col[i * 4] = p.r; col[i * 4 + 1] = p.gg; col[i * 4 + 2] = p.b; col[i * 4 + 3] = p.a * clamp(p.l / p.L, 0, 1); }
          for (const k of ["position", "aC", "aS"]) g.attributes[k].needsUpdate = true; } };
    }
    const smoke = particles(260, false), glow = particles(320, true);
    const sparks = (x, y, z, n, pw) => { for (let i = 0; i < n; i++) glow.emit(x, y, z, (rnd() - 0.5) * pw, rnd() * pw * 0.6, (rnd() - 0.5) * pw, 0.25 + rnd() * 0.5, 0.075, -0.05, 1, 0.55, 0.18, 2.2, 14); };
    function boom(x, z, big) { for (let i = 0; i < 26 * big; i++) glow.emit(x + (rnd() - 0.5) * 3, 1 + rnd() * 2, z + (rnd() - 0.5) * 3, (rnd() - 0.5) * 16, 3 + rnd() * 10, (rnd() - 0.5) * 16, 0.4 + rnd() * 0.6, 3.5, 3, 1, 0.36, 0.08, 0.7);
      for (let i = 0; i < 14 * big; i++) smoke.emit(x + (rnd() - 0.5) * 4, 1.5 + rnd() * 2, z + (rnd() - 0.5) * 4, (rnd() - 0.5) * 6, 2 + rnd() * 4, (rnd() - 0.5) * 6, 1.6 + rnd() * 1.4, 3, 3.4, 0.05, 0.045, 0.06, 0.6); sparks(x, 1.5, z, 30, 18); }

    const debris = (() => { const n = 90, im = new THREE.InstancedMesh(new Geo().box(0, 0, 0, 1, 0.16, 0.6, [1, 1, 1, 0]).build(), new THREE.ShaderMaterial({ uniforms: U, vertexShader: `varying vec3 vN,vW,vC; void main(){ vC=vec3(1.);
      #ifdef USE_INSTANCING_COLOR
        vC=instanceColor;
      #endif
        vec4 w=instanceMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(instanceMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`, fragmentShader: `varying vec3 vN,vW,vC; uniform vec3 uCam; ${GL_SKY} void main(){ vec3 n=normalize(vN); vec3 c=vC*(ambi(n)+SUNC*max(dot(n,SUN),0.)*sunSh(vW,n)); vec3 r=reflect(normalize(vW-uCam),n); c+=skyBase(vec3(r.x,abs(r.y),r.z))*.25; gl_FragColor=vec4(fogMix(c,vW,uCam),1.); }` }), n); im.frustumCulled = false; im.layers.enable(1); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); const P = [], Cl = new THREE.Color(); for (let i = 0; i < n; i++) { P.push({ l: 0 }); im.setColorAt(i, Cl); im.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); } scene.add(im); let c = 0, live = 0;
      return { burst(x, y, z, k, vx, vz, col) { for (let i = 0; i < k; i++) { const p = P[c]; Object.assign(p, { l: 2.2 + rnd() * 1.6, x: x + (rnd() - 0.5), y, z: z + (rnd() - 0.5), vx: vx + (rnd() - 0.5) * 11, vy: 2 + rnd() * 6, vz: vz + (rnd() - 0.5) * 11, a: rnd() * 6, b: rnd() * 6, r: (rnd() - 0.5) * 26, s: 0.10 + rnd() * rnd() * 0.42 }); const q = rnd(); im.setColorAt(c, Cl.setHex(q < 0.45 ? col : q < 0.8 ? 0x15161a : 0xaab4bb)); c = (c + 1) % n; } live = 4; im.instanceColor.needsUpdate = true; },
        step(dt) { if (live <= 0) return; live -= dt; for (let i = 0; i < n; i++) { const p = P[i]; if (p.l > 0) { p.l -= dt; p.vy -= 19 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.a += p.r * dt; p.b += p.r * 0.6 * dt; if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.4; p.vx *= 0.7; p.vz *= 0.7; p.r *= 0.55; } } const s = p.l > 0 ? p.s * Math.min(1, p.l * 2) : 0; M4.compose(V3.set(p.x || 0, p.y || 0, p.z || 0), Q4.setFromEuler(E3.set(p.a || 0, p.b || 0, 0)), S3.set(s, s, s)); im.setMatrixAt(i, M4); } im.instanceMatrix.needsUpdate = true; } }; })();
    const shadowSet = (() => { const g = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2), im = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader: `varying vec2 vU; void main(){ vU=uv*2.-1.; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 vU; void main(){ vec2 q=abs(vU); float a=smoothstep(1.,.45,q.x)*smoothstep(1.,.62,q.y); gl_FragColor=vec4(0.,0.,.01,a*.82); }` }), 60); im.frustumCulled = false; im.renderOrder = 21; im.count = 0; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(im); return im; })();
    const skid = (() => { const n = 420, P = new Float32Array(n * 18), A = new Float32Array(n * 6), g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("aA", new THREE.BufferAttribute(A, 1));
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: `attribute float aA; varying float vA; void main(){ vA=aA; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`, fragmentShader: `varying float vA; void main(){ gl_FragColor=vec4(.004,.004,.008,vA); }` }));
      m.frustumCulled = false; m.renderOrder = 20; scene.add(m); let c = 0; const last = [null, null];
      return { add(k, x, z, h, a) { const w = 0.13, rx = -Math.cos(h) * w, rz = Math.sin(h) * w, q = [x - rx, z - rz, x + rx, z + rz, a], l = last[k]; if (l && hyp(l[0] - q[0], l[1] - q[1]) < 0.5) return; last[k] = q; if (!l || hyp(l[0] - q[0], l[1] - q[1]) > 4) return;
        const o = c * 18; P.set([l[0], 0.012, l[1], l[2], 0.012, l[3], q[2], 0.012, q[3], l[0], 0.012, l[1], q[2], 0.012, q[3], q[0], 0.012, q[1]], o); A.set([l[4], l[4], a, l[4], a, a], c * 6); c = (c + 1) % n; g.attributes.position.needsUpdate = true; g.attributes.aA.needsUpdate = true; }, lift(k) { last[k] = null; } }; })();
    // light columns mark events; gates and chevrons mark a race route
    const holoMat = (fs) => new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 iTint; varying vec2 vU; varying vec3 vT; varying vec3 vW; void main(){ vU=uv; vT=iTint; vec4 w=instanceMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`, fragmentShader: `varying vec2 vU; varying vec3 vT; varying vec3 vW; uniform float uTime; uniform vec3 uCam; void main(){ float dd=length(vW-uCam); ${fs} }` });
    function holo(geo, fs, cap) { const im = new THREE.InstancedMesh(geo, holoMat(fs), cap), t = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); geo.setAttribute("iTint", t); im.frustumCulled = false; im.renderOrder = 28; im.count = 0; scene.add(im);
      return { im, set(list) { im.count = Math.min(cap, list.length); list.slice(0, cap).forEach((o, i) => { im.setMatrixAt(i, place(o.x, o.y || 0, o.z, o.h || 0, o.sx || 1, o.sy || 1, o.sz || 1)); t.setXYZ(i, o.c[0], o.c[1], o.c[2]); }); im.instanceMatrix.needsUpdate = true; t.needsUpdate = true; } }; }
    const columns = holo(new THREE.CylinderGeometry(3.4, 3.4, 1, 28, 1, true).translate(0, 0.5, 0), `float a=pow(1.-vU.y,2.6)*.75*smoothstep(3.,16.,dd)+pow(1.-vU.y,34.)*2.; a*=.8+.2*sin(uTime*3.+vU.y*18.); gl_FragColor=vec4(vT*a*exp(-dd/900.),1.);`, 30);
    const gates = holo(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), `float e=smoothstep(.06,.0,min(vU.x,1.-vU.x)); float a=e*pow(1.-vU.y,.8)*1.5+pow(1.-vU.y,9.)*.8+step(.92,vU.y)*.0; a+=.10*step(.5,fract(vU.y*6.-uTime*1.4))*(1.-vU.y); gl_FragColor=vec4(vT*a,1.);`, 6);
    const chevrons = holo(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), `float x=vU.x*5.; float y=abs(vU.y-.5)*2.; float k=fract(x+y*.55-uTime*1.6); float a=step(k,.45)*smoothstep(1.,.86,y); gl_FragColor=vec4(vT*a*1.5*smoothstep(4.,14.,dd),1.);`, 60);

    // =====================================================================
    // 10. Render pipeline: mirrored pass, HDR scene, bloom, grade
    // =====================================================================
    const camera = new THREE.PerspectiveCamera(76, 1, 0.25, 5200), mirCam = new THREE.PerspectiveCamera();
    const HF = { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const rtS = new THREE.WebGLRenderTarget(4, 4, Object.assign({ samples: 4 }, HF)), rtR = new THREE.WebGLRenderTarget(4, 4, HF), post = [0, 1, 2, 3, 4].map(() => new THREE.WebGLRenderTarget(4, 4, Object.assign({}, HF, { depthBuffer: false })));
    U.uRefl.value = rtR.texture;
    const FSV = "varying vec2 vU; void main(){ vU=uv; gl_Position=vec4(position.xy,0.,1.); }";
    const fsMat = (u, f) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: FSV, fragmentShader: f, depthTest: false, depthWrite: false });
    const brightM = fsMat({ t: { value: null }, px: { value: new THREE.Vector2() } }, `varying vec2 vU; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c=vec3(0.); for(int i=0;i<4;i++){ vec2 o=vec2(i<2?-1.:1.,(i==0||i==2)?-1.:1.)*px; vec3 q=min(texture2D(t,vU+o).rgb,vec3(14.)); c+=q/(1.+max(q.r,max(q.g,q.b))*.35); } c*=.25; float l=max(c.r,max(c.g,c.b)); gl_FragColor=vec4(c*smoothstep(.72,1.7,l),1.); }`);
    const blurM = fsMat({ t: { value: null }, d: { value: new THREE.Vector2() } }, `varying vec2 vU; uniform sampler2D t; uniform vec2 d; void main(){ vec3 c=texture2D(t,vU).rgb*.227; c+=(texture2D(t,vU+d*1.385).rgb+texture2D(t,vU-d*1.385).rgb)*.316; c+=(texture2D(t,vU+d*3.23).rgb+texture2D(t,vU-d*3.23).rgb)*.0703; gl_FragColor=vec4(c,1.); }`);
    const gradeM = fsMat({ t: { value: rtS.texture }, b1: { value: null }, b2: { value: null }, b3: { value: null }, uBlur: { value: 0 }, uFoc: { value: 0 }, uHurt: { value: 0 }, uCopT: { value: new THREE.Vector2() }, uT: U.uTime, uCtr: { value: new THREE.Vector2(0.5, 0.56) } }, `varying vec2 vU; uniform sampler2D t,b1,b2,b3; uniform float uBlur,uFoc,uHurt,uT; uniform vec2 uCopT,uCtr;
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
      void main(){ vec2 d=vU-uCtr; float r=length(d*vec2(1.,.8)); vec3 c=texture2D(t,vU).rgb;
        if(uBlur>.004){ float k=uBlur*smoothstep(.14,.62,r); vec3 s=c; for(int i=1;i<7;i++){ s+=min(texture2D(t,uCtr+d*(1.-k*float(i)/6.)).rgb,vec3(9.)); } c=s/7.; }
        if(uBlur>.03){ vec2 o=d*uBlur*.06; c.r=mix(c.r,texture2D(t,vU+o).r,.8); c.b=mix(c.b,texture2D(t,vU-o).b,.8); }
        c+=texture2D(b1,vU).rgb*.20+texture2D(b2,vU).rgb*.30+texture2D(b3,vU).rgb*vec3(1.1,.85,.6); c*=.98;
        float l=dot(c,vec3(.3,.55,.15)); c=mix(c,mix(vec3(l),c,.35)*vec3(.72,.92,1.35),uFoc*.75); c=mix(c,vec3(l)*vec3(1.1,.7,.7),uHurt*.7);
        c=aces(c); c=pow(c,vec3(1./2.2)); c=mix(c,c*c*(3.-2.*c),.38); float g0=dot(c,vec3(.3,.59,.11)); c=mix(vec3(g0),c,1.06); c*=mix(vec3(.93,1.0,1.03),vec3(1.05,1.0,.90),smoothstep(.12,.7,g0)); float vg=smoothstep(.98,.30,r); c*=mix(.66,1.,vg);
        float ed=smoothstep(.36,.62,abs(vU.x-.5)); c+=vec3(.55,.03,.06)*uCopT.x*ed*(vU.x<.5?1.:0.)+vec3(.03,.12,.65)*uCopT.y*ed*(vU.x>.5?1.:0.);
        c+=(fract(sin(dot(vU+fract(uT),vec2(12.9898,78.233)))*43758.5)-.5)*.018; gl_FragColor=vec4(c,1.); }`);
    const rayM = fsMat({ t: { value: null }, uS: { value: new THREE.Vector3() } }, `varying vec2 vU; uniform sampler2D t; uniform vec3 uS; void main(){ vec3 c=vec3(0.); vec2 d=(uS.xy-vU)*.055; vec2 p=vU+d*fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5); float w=1.; if(uS.z>.01) for(int i=0;i<14;i++){ c+=min(texture2D(t,clamp(p,0.,1.)).rgb,vec3(4.))*w; w*=.92; p+=d; } gl_FragColor=vec4(c*uS.z*.055,1.); }`);
    const fsScene = new THREE.Scene(), fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), gradeM), fsCam = new THREE.Camera(); fsQuad.frustumCulled = false; fsScene.add(fsQuad);
    const blit = (mat, target) => { fsQuad.material = mat; renderer.setRenderTarget(target); renderer.render(fsScene, fsCam); };
    const TIERS = [{ px: 0.85, re: 0, aa: 0 }, { px: 1.1, re: 0, aa: 2 }, { px: 1.4, re: 0.3, aa: 4 }, { px: 1.85, re: 0.45, aa: 4 }];
    let tier = TEST && TEST.tier != null ? TEST.tier : 2, W_ = 1, H_ = 1;
    function resize() {
      const w = Math.max(1, ctx.width), h = Math.max(1, ctx.height), T = TIERS[tier], pr = Math.min(ctx.nativeDpr || 2, T.px); W_ = Math.round(w * pr); H_ = Math.round(h * pr);
      renderer.setPixelRatio(1); renderer.setSize(W_, H_, false); if (rtS.samples !== T.aa) { rtS.dispose(); rtS.samples = T.aa; } rtS.setSize(W_, H_); const q = Math.max(0.1, T.re || 0.1); rtR.setSize(Math.round(W_ * q), Math.round(H_ * q));
      post[0].setSize(W_ >> 2, H_ >> 2); post[4].setSize(W_ >> 2, H_ >> 2); post[1].setSize(W_ >> 2, H_ >> 2); post[2].setSize(W_ >> 4, H_ >> 4); post[3].setSize(W_ >> 4, H_ >> 4); camera.aspect = w / h; U.uPx.value = H_ * 0.62; U.uReflOn.value = T.re ? 1 : 0; layout();
    }
    const SHN = 1536, rtSh = new THREE.WebGLRenderTarget(SHN, SHN, { depthBuffer: true }); { const d = new THREE.DepthTexture(SHN, SHN, THREE.UnsignedIntType); d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter; rtSh.depthTexture = d; U.uSh.value = d; }
    const shCam = new THREE.OrthographicCamera(-100, 100, 100, -100, 1, 900), shMat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, colorWrite: false, vertexShader: "void main(){ vec4 w=vec4(position,1.);\n#ifdef USE_INSTANCING\n w=instanceMatrix*w;\n#endif\n gl_Position=projectionMatrix*viewMatrix*modelMatrix*w; }", fragmentShader: "void main(){ gl_FragColor=vec4(1.); }" }); shCam.layers.set(1);
    const capCars = (k, w) => { for (const n in carSets) { const c = carSets[n]; c.im.count = Math.min(c.n, n === "wheel" ? w : k); } };
    let shDone = false, frameN = 0;
    function shadowPass() {
      const f = vB.set(0, 0, -1).applyQuaternion(camera.quaternion), l = hyp(f.x, f.z) || 1, k = mode === "menu" ? 6 : 62, half = mode === "menu" ? 34 : 98; let cx = camera.position.x + (f.x / l) * k, cz = camera.position.z + (f.z / l) * k; if (shCam.right !== half) { shCam.left = shCam.bottom = -half; shCam.right = shCam.top = half; shCam.updateProjectionMatrix(); }
      shCam.up.set(0, 1, 0); shCam.position.copy(SUN).multiplyScalar(420).add(vA.set(cx, 0, cz)); shCam.lookAt(vA); shCam.updateMatrixWorld(); const tx = (half * 2) / SHN; vA.applyMatrix4(shCam.matrixWorldInverse.copy(shCam.matrixWorld).invert()); // snap to texels
      vA.set(shCam.position.x, shCam.position.y, shCam.position.z); const rx = vC.setFromMatrixColumn(shCam.matrixWorld, 0), a = vA.dot(rx), da = Math.round(a / tx) * tx - a; shCam.position.addScaledVector(rx, da); const ry = vC.setFromMatrixColumn(shCam.matrixWorld, 1), b = vA.dot(ry), db = Math.round(b / tx) * tx - b; shCam.position.addScaledVector(ry, db);
      shCam.updateMatrixWorld(); shCam.matrixWorldInverse.copy(shCam.matrixWorld).invert(); mA.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1); U.uShM.value.copy(mA).multiply(shCam.projectionMatrix).multiply(shCam.matrixWorldInverse);
      const hid = [sky, ground].map((o) => { const v = o.visible; o.visible = false; return [o, v]; }); capCars(3, 0); scene.overrideMaterial = shMat; renderer.setRenderTarget(rtSh); renderer.clear(); renderer.render(scene, shCam); scene.overrideMaterial = null; for (const [o, v] of hid) o.visible = v;
    }
    const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3(), mA = new THREE.Matrix4();
    function render() {
      renderer.info.reset(); U.uCam.value.copy(camera.position); camera.updateMatrixWorld(); if (frameN++ % 20 === 0) for (const t of bTiles) t.im.renderOrder = 1 + hyp(t.cx - camera.position.x, t.cz - camera.position.z) / 1000; U.uShOn.value = tier > 0 ? 1 : 0; if (tier > 0 || !shDone) { shadowPass(); shDone = true; }
      if (TIERS[tier].re) {
        vA.copy(camera.position); vA.y = -vA.y; vB.set(0, 0, -1).applyQuaternion(camera.quaternion); vB.y = -vB.y; vC.set(0, 1, 0).applyQuaternion(camera.quaternion); vC.y = -vC.y;
        mirCam.position.copy(vA); mirCam.up.copy(vC); mirCam.lookAt(vA.add(vB)); mirCam.fov = camera.fov; mirCam.aspect = camera.aspect; mirCam.near = 0.3; mirCam.far = 520; mirCam.updateProjectionMatrix(); mirCam.updateMatrixWorld();
        mirCam.matrixWorldInverse.copy(mirCam.matrixWorld).invert(); mA.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1); U.uReflM.value.copy(mA).multiply(mirCam.projectionMatrix).multiply(mirCam.matrixWorldInverse);
        ground.visible = false; shadowSet.visible = false; smoke.m.visible = false; U.uRefl.value = null; U.uLow.value = 1; capCars(3, 16); renderer.setRenderTarget(rtR); renderer.clear(); renderer.render(scene, mirCam); U.uLow.value = 0; U.uRefl.value = rtR.texture; ground.visible = true; shadowSet.visible = true; smoke.m.visible = true;
      }
      capCars(99, 999); renderer.setRenderTarget(rtS); renderer.clear(); renderer.render(scene, camera);
      brightM.uniforms.t.value = rtS.texture; brightM.uniforms.px.value.set(1 / W_, 1 / H_); blit(brightM, post[0]);
      const bl = (a, b, x, y) => { blurM.uniforms.t.value = a.texture; blurM.uniforms.d.value.set(x, y); blit(blurM, b); };
      bl(post[0], post[1], 4 / W_, 0); bl(post[1], post[0], 0, 4 / H_); bl(post[0], post[2], 8 / W_, 0); bl(post[2], post[3], 0, 16 / H_); bl(post[3], post[2], 20 / W_, 0); bl(post[2], post[3], 0, 20 / H_);
      { vA.copy(SUN).multiplyScalar(1000).add(camera.position); vB.copy(vA).sub(camera.position).normalize(); vC.set(0, 0, -1).applyQuaternion(camera.quaternion); const f = vB.dot(vC); vA.project(camera); rayM.uniforms.uS.value.set(vA.x * 0.5 + 0.5, vA.y * 0.5 + 0.5, sstep(0.15, 0.75, f)); rayM.uniforms.t.value = post[0].texture; blit(rayM, post[4]); }
      gradeM.uniforms.b3.value = post[4].texture; gradeM.uniforms.b1.value = post[0].texture; gradeM.uniforms.b2.value = post[3].texture; blit(gradeM, null);
    }
    loadBar.style.width = "92%"; await breathe();

    // =====================================================================
    // 11. Sound. Everything is synthesised after the first touch.
    // =====================================================================
    const settings = Object.assign({ music: true, sfx: true, assist: true, cine: true, arrows: false }, (() => { try { return ctx.storage.get("settings") || {}; } catch (e) { return {}; } })());
    const saveSettings = () => { try { ctx.storage.set("settings", settings); } catch (e) { /* convenience only */ } };
    const haptic = (k) => { try { ctx.platform.haptic(k); } catch (e) { /* optional */ } };
    let snd = null, music = null, musicMode = "";
    function unlockAudio() {
      if (!snd) { try {
        const AC = window.AudioContext || window.webkitAudioContext, ac = new AC(), out = ac.createGain(), comp = ac.createDynamicsCompressor(); out.gain.value = settings.sfx ? 0.8 : 0; out.connect(comp); comp.connect(ac.destination);
        const nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
        const noise = (type, f, q) => { const s = ac.createBufferSource(); s.buffer = nb; s.loop = true; const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const g = ac.createGain(); g.gain.value = 0; s.connect(b); b.connect(g); g.connect(out); s.start(); return { b, g }; };
        const eg = ac.createGain(), lp = ac.createBiquadFilter(), sh = ac.createWaveShaper(); eg.gain.value = 0; lp.type = "lowpass"; lp.frequency.value = 600; lp.Q.value = 1.2; const cv = new Float32Array(257); for (let i = 0; i < 257; i++) cv[i] = Math.tanh((i / 128 - 1) * 2.6); sh.curve = cv; sh.connect(lp); lp.connect(eg); eg.connect(out);
        const osc = [["sawtooth", 1, 0.5], ["sawtooth", 1.503, 0.26], ["square", 0.5, 0.42]].map(([t, m, v]) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = t; g.gain.value = v; o.connect(g); g.connect(sh); o.start(); return { o, m }; });
        const so = ac.createOscillator(), sg = ac.createGain(), sf = ac.createBiquadFilter(); so.type = "sawtooth"; sf.type = "bandpass"; sf.frequency.value = 1100; sf.Q.value = 1.1; sg.gain.value = 0; so.connect(sf); sf.connect(sg); sg.connect(out); so.start();
        snd = { ac, out, nb, osc, lp, eg, so, sg, wind: noise("bandpass", 700, 0.5), tyre: noise("bandpass", 1500, 3.5), jet: noise("highpass", 1700, 0.7), rotor: noise("lowpass", 140, 1) };
        ctx.onDestroy(() => { try { ac.close(); } catch (e) { /* already closed */ } });
      } catch (e) { snd = null; } }
      if (snd && snd.ac.state === "suspended") snd.ac.resume().catch(() => {});
      ctx.music.unlock().catch(() => {}); setMusic(musicMode || "menu", true);
    }
    const BEDS = { menu: { preset: "synthwave", tempo: 92, intensity: 0.35, volume: 0.3 }, roam: { preset: "synthwave", tempo: 108, intensity: 0.5, volume: 0.28 }, race: { preset: "techno", tempo: 132, intensity: 0.8, volume: 0.32 }, chase: { preset: "jungle", tempo: 164, intensity: 0.9, volume: 0.33 }, cool: { preset: "pulse", tempo: 100, intensity: 0.4, volume: 0.26 } };
    function setMusic(mode, force) {
      if (mode === musicMode && !force) return; musicMode = mode; if (!settings.music) { if (music) { try { music.stop({ fadeOutMs: 200 }); } catch (e) { /* idle */ } music = null; } return; }
      try { if (force && music && ctx.music.playing) return; if (music) music.stop({ fadeOutMs: 500 }); music = ctx.music.play(Object.assign({ fadeInMs: 500, root: 55, scale: "minorPentatonic" }, BEDS[mode])); } catch (e) { music = null; }
    }
    const sting = (n) => { if (settings.sfx) { try { const r = ctx.music.sting(n); if (r && r.catch) r.catch(() => {}); } catch (e) { /* locked */ } } };
    function hitSound(p) { if (!snd) return; const t = snd.ac.currentTime, s = snd.ac.createBufferSource(), f = snd.ac.createBiquadFilter(), g = snd.ac.createGain(); s.buffer = snd.nb; f.type = "lowpass"; f.frequency.setValueAtTime(900 + p * 2600, t); f.frequency.exponentialRampToValueAtTime(90, t + 0.3); g.gain.setValueAtTime(Math.min(0.9, 0.2 + p * 0.7), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + p * 0.5); s.connect(f); f.connect(g); g.connect(snd.out); s.start(t, rnd()); s.stop(t + 1); }
    function beep(f, d, v) { if (!snd) return; const t = snd.ac.currentTime, o = snd.ac.createOscillator(), g = snd.ac.createGain(); o.type = "square"; o.frequency.value = f; g.gain.setValueAtTime(v || 0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + d); o.connect(g); g.connect(snd.out); o.start(); o.stop(t + d); }

    // =====================================================================
    // 12. Career data
    // =====================================================================
    const CARS = [
      { id: "moth", name: "Moth S", price: 0, v: 56, a: 17, g: 25, m: 1, tier: 0, col: 0x0c7d78, note: "Tiny, eager, forgiving" },
      { id: "kestrel", name: "Kestrel 240", price: 12000, v: 63, a: 20, g: 28, m: 1.05, tier: 1, col: 0xf0ead8, note: "Balanced coupe that loves to slide" },
      { id: "brawler", name: "Brawler V8", price: 24000, v: 68, a: 25, g: 25.5, m: 1.45, tier: 2, col: 0xd9480f, note: "Heavy. Patrol cars bounce off it" },
      { id: "sable", name: "Sable GT", price: 48000, v: 74, a: 25, g: 31, m: 1.2, tier: 3, col: 0x5b2a86, note: "Long legs, calm at speed" },
      { id: "vanta", name: "Vanta R", price: 95000, v: 83, a: 30, g: 35, m: 1.1, tier: 5, col: 0xd1133a, note: "Mid-engined and sharp" },
      { id: "halo", name: "Halo One", price: 180000, v: 93, a: 35, g: 38, m: 1.15, tier: 7, col: 0xc9d4de, note: "The fastest thing in Port Calder" }];
    const carDef = (id) => CARS.find((c) => c.id === id);
    const UPS = ["Engine", "Tires", "Boost tank", "Armor"];
    const PAINT = [0x0c7d78, 0xf0ead8, 0xd9480f, 0x5b2a86, 0xd1133a, 0xc9d4de, 0x0b0d14, 0x0a4bd6, 0xe0a80c, 0x3f7a1f, 0xe94f9b];
    const LADDER = [
      { n: "Dozer Pike", car: "brawler", col: 0x6d7a1c, liv: 1, wins: 1, bounty: 4000, cash: 9000, line: "Hauls scrap by day. Drives like it by night.", v: 0.86 },
      { n: "Miss Static", car: "kestrel", col: 0xe94f9b, liv: 2, wins: 3, bounty: 15000, cash: 14000, line: "Jams the patrol radio for fun.", v: 0.93 },
      { n: "Juno Vale", car: "kestrel", col: 0x0a4bd6, liv: 5, wins: 5, bounty: 40000, cash: 22000, line: "Never touches the brakes twice in one corner.", v: 0.99 },
      { n: "Kettle", car: "sable", col: 0xb8bcc4, liv: 1, wins: 7, bounty: 80000, cash: 32000, line: "Quiet until about two hundred.", v: 1.0 },
      { n: "The Accountant", car: "sable", col: 0x0b0d14, liv: 2, wins: 8, bounty: 140000, cash: 45000, line: "Has already calculated your loss.", v: 1.06 },
      { n: "Saint Ruin", car: "vanta", col: 0xe0a80c, liv: 5, wins: 10, bounty: 220000, cash: 60000, line: "Eleven impounds. Zero regrets.", v: 1.03 },
      { n: "Nine Volt", car: "vanta", col: 0x25d366, liv: 2, wins: 12, bounty: 320000, cash: 80000, line: "Runs a boost tank where the seat should be.", v: 1.1 },
      { n: "Ashgrove", car: "halo", col: 0x1a0f2e, liv: 3, wins: 13, bounty: 450000, cash: 150000, line: "Nobody has seen the front of this car.", v: 1.07 }];
    const rn = (k) => ringNodes[(k + 12) % 12];
    const EVENTS = [
      { id: "c1", type: "circuit", name: "Midtown Loop", laps: 2, way: [gn(2, 2), gn(4, 2), gn(4, 4), gn(2, 4)], cash: 3000, lv: 0 },
      { id: "s1", type: "sprint", name: "Westside Drop", way: [gn(0, 6), gn(0, 3), gn(3, 3), gn(3, 1)], cash: 3200, lv: 0 },
      { id: "g1", type: "gate", name: "Quay Speed Gate", ring: 1, target: 205, cash: 2200, lv: 0 },
      { id: "x1", type: "escape", name: "Loose Leash", heat: 1, goal: 6000, cash: 3500, lv: 0, at: gn(1, 3) },
      { id: "t1", type: "trial", name: "Harbor Ring Lap", way: ringNodes.slice(), closed: true, target: 122, cash: 4500, lv: 0 },
      { id: "c2", type: "circuit", name: "Old Quarter", laps: 2, way: [gn(0, 0), gn(3, 0), gn(3, 3), gn(0, 3)], cash: 6000, lv: 1 },
      { id: "s2", type: "sprint", name: "Crosstown", way: [gn(6, 0), gn(3, 1), gn(3, 5), gn(0, 5)], cash: 6500, lv: 1 },
      { id: "g2", type: "gate", name: "North Arc Gate", ring: 7, target: 240, cash: 5500, lv: 2 },
      { id: "x2", type: "escape", name: "Night Shift", heat: 2, goal: 22000, cash: 8000, lv: 2, at: gn(5, 3) },
      { id: "c3", type: "circuit", name: "Dockyard Grind", laps: 2, way: [gn(3, 4), gn(6, 4), gn(6, 6), gn(3, 6)], cash: 9000, lv: 3 },
      { id: "s3", type: "sprint", name: "Lighthouse Run", way: [rn(0), rn(1), rn(2), rn(3), gn(1, 5), gn(3, 3)], cash: 11000, lv: 3 },
      { id: "x3", type: "escape", name: "All Units", heat: 4, goal: 70000, cash: 20000, lv: 4, at: gn(3, 3) },
      { id: "c4", type: "circuit", name: "Grand Calder", laps: 2, way: [gn(1, 1), gn(6, 0), gn(6, 6), gn(1, 6)], cash: 18000, lv: 5 },
      { id: "g3", type: "gate", name: "Terminal Velocity", ring: 4, target: 290, cash: 16000, lv: 5 },
      { id: "d1", type: "drift", name: "Foundry Slide", way: [gn(2, 6), gn(2, 4), gn(4, 4), gn(4, 2), gn(6, 2)], target: 260, cash: 3000, lv: 0 },
      { id: "d2", type: "drift", name: "Seven Corners", way: [gn(0, 1), gn(1, 1), gn(1, 3), gn(3, 3), gn(3, 5), gn(5, 5), gn(5, 6)], target: 750, cash: 12000, lv: 3 },
      { id: "k1", type: "knockout", name: "Last One Rolling", way: [gn(2, 2), gn(4, 2), gn(4, 4), gn(2, 4)], closed: true, laps: 9, every: 26, cash: 7000, lv: 1 },
      { id: "k2", type: "knockout", name: "Cull Night", way: [gn(1, 1), gn(4, 0), gn(4, 4), gn(1, 4)], closed: true, laps: 9, every: 30, cash: 16000, lv: 4 }];
    const TYPE = { circuit: ["Circuit", [1, 0.42, 0.2]], sprint: ["Sprint", [1, 0.75, 0.15]], gate: ["Speed gate", [0.3, 0.9, 1]], escape: ["Escape", [0.35, 0.4, 1]], trial: ["Time trial", [0.4, 1, 0.75]], duel: ["Ladder duel", [1, 0.2, 0.45]], drift: ["Drift run", [0.75, 0.45, 1]], knockout: ["Knockout", [1, 0.15, 0.12]] };
    const save = { v: 1, cash: 2500, bounty: 0, tier: 0, wins: {}, cars: { moth: { up: [0, 0, 0, 0], col: CARS[0].col, liv: 0 } }, cur: "moth", best: 0, ring: 0, taught: 0, ct: [], bb: 0, tr: {}, jobs: 0 };
    const mem = ctx.memory.local("garage"); let hydrated = false, saving = false, dirty = false;
    async function hydrate() {
      try { const r = await mem.get(), v = r && r.value; hydrated = true;
        if (v && v.v === 1 && v.cars && v.cars[v.cur]) { for (const k of Object.keys(save)) if (typeof v[k] === typeof save[k]) save[k] = v[k]; for (const id of Object.keys(save.cars)) if (!carDef(id)) delete save.cars[id]; }
        fillJobs(); if (mode === "menu") { showCar(save.cur); showMenu(); }
      } catch (e) { toast("Garage offline. Progress may not save."); } }
    function persist() { if (!hydrated) return; dirty = true; if (saving) return; saving = true; (async () => { while (dirty) { dirty = false; try { await mem.set(JSON.parse(JSON.stringify(save))); } catch (e) { break; } } saving = false; })(); }
    const JOBS = { wreck: ["Wreck {n} patrol cars", 3, 1.6], near: ["{n} near misses with traffic", 8, 3], drift: ["Drift for {n} points", 300, 160], air: ["Take {n} jumps", 3, 1], speed: ["Hit {n} km/h", 200, 14, 1], escape: ["Escape from alert {n}", 2, 0.45, 1], win: ["Win {n} events", 1, 0.5], block: ["Break {n} roadblocks", 1, 0.5], bounty: ["Bank {n} in one chase", 5000, 9000, 1], smash: ["Smash {n} bits of street furniture", 20, 8], trap: ["Set {n} speed trap ratings", 2, 0.5] };
    function newJob() { const ks = Object.keys(JOBS).filter((k) => !save.ct.some((c) => c.k === k)), k = pick(ks), J = JOBS[k]; let n = Math.round(J[1] + J[2] * save.tier); if (k === "escape") n = Math.min(5, n); if (k === "speed") n = Math.min(320, n); return { k, n, p: 0 }; }
    const jobPay = () => Math.round(1500 * (1 + save.tier * 0.8)), jobText = (c) => JOBS[c.k][0].replace("{n}", num(c.n));
    function fillJobs() { save.ct = (Array.isArray(save.ct) ? save.ct : []).filter((c) => c && JOBS[c.k]).slice(0, 3); while (save.ct.length < 3) save.ct.push(newJob()); }
    function job(k, v) { for (let i = 0; i < save.ct.length; i++) { const c = save.ct[i]; if (c.k !== k) continue; c.p = JOBS[k][3] ? Math.max(c.p, v) : c.p + v; if (c.p >= c.n) { const pay = jobPay(); save.cash += pay; save.jobs++; pop("JOB DONE", jobText(c) + "  +" + money(pay), "#ffd27a"); sting("coin"); haptic("success"); save.ct.splice(i, 1); save.ct.push(newJob()); persist(); return; } } }
    const winCount = () => Object.keys(save.wins).length;
    function specOf(id, up, tn) { const c = carDef(id), u = up || [0, 0, 0, 0], q = tn || [0, 0]; return { dr: 1 - 0.16 * q[0], v: c.v * (1 + 0.025 * u[0] + 0.022 * q[1]), a: c.a * (1 + 0.07 * u[0] - 0.06 * q[1]), g: c.g * (1 + 0.05 * u[1] + 0.035 * q[0]), tank: 1 + 0.25 * u[2], m: c.m * (1 + 0.14 * u[3]) }; }

    // =====================================================================
    // 13. Vehicles: one arcade model for everyone who is not on rails
    // =====================================================================
    const cars = []; const tmpC = new THREE.Color();
    function spawnCar(model, kind, x, z, h, P, look) {
      const S = MODELS[model], c = Object.assign({ model, S, kind, x, z, h, y: 0, vy: 0, vx: 0, vz: 0, w: 0, vf: 0, slip: 0, drift: 0, steer: 0, thr: 0, brk: 0, boost: false, P: P || { v: 50, a: 14, g: 24, m: 1 }, roll: 0, pitch: 0, spin: 0, col: 0xffffff, col2: 0xffffff, liv: 0, dmg: 0, hp: 1, siren: 0, wreck: 0, t: 0, loc: {}, off: rnd() * 10, ax: 0 }, look || {});
      locate(x, z, c.loc); cars.push(c); return c;
    }
    const drop = (c) => { const i = cars.indexOf(c); if (i >= 0) cars.splice(i, 1); c.gone = true; };
    function stepCar(c, dt) {
      const fx = Math.sin(c.h), fz = Math.cos(c.h), rx = -fz, rz = fx; let vf = c.vx * fx + c.vz * fz, vl = c.vx * rx + c.vz * rz; const P = c.P, air = c.y > 0.05, was = vf;
      const flat_ = c.flat > 0 ? 0.55 : 1, vmax = P.v * flat_ * (c.boost ? 1.26 : 1) * (c.draft ? 1.05 : 1);
      if (c.wreck > 0) { c.thr = 0; c.brk = 0; c.steer = 0; }
      if (!air) {
        if (c.thr > 0) { if (vf < vmax) vf += (P.a * c.thr * (1 - Math.pow(clamp(vf / vmax, 0, 1), 2.2)) + (c.boost ? 15 : 0)) * dt; else vf = Math.max(vmax, vf - 9 * dt); } else vf -= Math.sign(vf) * Math.min(Math.abs(vf), (c.wreck > 0 ? 9 : 4) * dt);
        if (c.brk > 0) { if (vf > 0.6) vf = Math.max(0, vf - (c.drift > 0.4 ? 9 : 36) * c.brk * dt); else if (c.canRev) vf = Math.max(-11, vf - 12 * dt); else vf = 0; }
        const sp = Math.abs(vf); if (c.brk > 0.3 && Math.abs(c.steer) > 0.3 && sp > 13) c.drift = Math.min(1, c.drift + dt * 5); else if (Math.abs(vl) < 3.2 || sp < 9) c.drift = Math.max(0, c.drift - dt * 3.2); else c.drift = Math.max(0, c.drift - dt * (Math.abs(c.steer) > 0.35 ? 0.25 : 2.4));
        const g = P.g * flat_ * (c.hook || 1), yMax = Math.min(2.7, Math.min(sp * 0.32, (g * (1 + c.drift * (c === me ? 1.35 : 0.78))) / Math.max(sp, 4))); const yT = -c.steer * yMax * (vf < -0.5 ? -1 : 1) + (c.curv || 0) * vf;
        if (c.wreck > 0) c.w *= Math.exp(-1.6 * dt); else c.w = damp(c.w, yT, c === me ? 13 - Math.min(5, sp * 0.06) : 9, dt);
        const s0 = hyp(vf, vl); vl *= Math.exp(-(c.wreck > 0 ? 1.4 : lerp(10.5, (c === me ? 3.1 : 1.95) / (P.dr || 1), c.drift)) * flat_ * dt); if (c.wreck <= 0 && vf > 6 && c.brk < 0.1) { const s1 = hyp(vf, vl); vf += (s0 - s1) * (c.drift > 0.4 ? 0.82 : 0.95); }
      } else c.w *= Math.exp(-0.6 * dt);
      c.vx = fx * vf + rx * vl; c.vz = fz * vf + rz * vl; c.h += c.w * dt; c.x += c.vx * dt; c.z += c.vz * dt; c.vf = vf; c.slip = vl; c.ax = damp(c.ax, (vf - was) / Math.max(dt, 1e-3), 6, dt);
      if (c.y > 0 || c.vy > 0) { c.vy -= 24 * dt; c.y += c.vy * dt; if (c.y <= 0) { c.y = 0; c.hvV = (c.hvV || 0) + clamp(c.vy * 0.16, -2, 0); if (c.tr && c.vy < -3) { c.vy *= -0.38; c.tr *= 0.62; c.y = 0.03; debris.burst(c.x, 0.3, c.z, 5, c.vx * 0.5, c.vz * 0.5, c.col); sparks(c.x, 0.2, c.z, 12, 8); c.vx *= 0.8; c.vz *= 0.8; return; } if (c.vy < -6 && c === me) { shake = 0.5; hitSound(0.35); sparks(c.x, 0.2, c.z, 14, 8); if (c.airT > 0.6) reward("HANG TIME", 600 * c.airT, 0.18); } c.vy = 0; } c.airT = (c.airT || 0) + dt; } else c.airT = 0;
      // walls
      const L = locate(c.x, c.z, c.loc), over = 1.55 - L.depth;
      if (over > 0) { let nx = L.px - c.x, nz = L.pz - c.z; const l = hyp(nx, nz) || 1; nx /= l; nz /= l; c.x += nx * over; c.z += nz * over; const vn = c.vx * nx + c.vz * nz;
        if (vn < 0) { const im = -vn; c.vx -= nx * vn * 1.22; c.vz -= nz * vn * 1.22; const k = 1 - clamp(im * 0.018, 0.0025, 0.4); c.vx *= k; c.vz *= k; let along = Math.atan2(nz, -nx); if (Math.cos(along - c.h) < 0) along += PI; c.h += angDiff(along, c.h) * Math.min(1, dt * (5 + im * 0.5));
          if (im > 4) { c.dmg = Math.min(1, c.dmg + im * 0.005); if (c === me) { shake = Math.max(shake, clamp(im * 0.035, 0.1, 1)); if (im > 8) { debris.burst(c.x - nx, 0.6, c.z - nz, Math.min(10, im * 0.5), c.vx * 0.4, c.vz * 0.4, c.col); cam.kx += -nx * im * 0.02; cam.kz += -nz * im * 0.02; } hitSound(clamp(im / 26, 0.1, 1)); if (im > 9) haptic(im > 18 ? "heavy" : "medium"); } sparks(c.x - nx * 1.1, 0.6, c.z - nz * 1.1, Math.min(18, im), 7); if (c.kind === "cop" && im > 20) c.hp -= im * 0.006; } else if (hyp(c.vx, c.vz) > 14 && rnd() < 0.4) sparks(c.x - nx * 1.05, 0.5, c.z - nz * 1.05, 1, 4); } }
      if (c.wreck > 0) { c.wreck -= dt; if (rnd() < 0.3) smoke.emit(c.x, 0.9, c.z, 0, 2, 0, 1.4, 1, 1.8, 0.05, 0.05, 0.06, 0.4); }
      if (c.flat > 0) c.flat -= dt;
      // sprung body: roll, pitch and heave ride on top of the wheels
      { const bump = (Math.sin(c.x * 0.9 + c.z * 0.7) + Math.sin(c.x * 2.3 - c.z * 1.9)) * 0.5 * Math.min(1, Math.abs(vf) / 40), kerb = L.d > L.e.hw ? 1 : 0; if (c.kerb !== kerb && c.y < 0.05) { c.kerb = kerb; c.hvV = (c.hvV || 0) + Math.min(1.1, Math.abs(vf) * 0.03); c.rollV = (c.rollV || 0) + (rnd() - 0.5) * 0.6; }
        const rT = clamp(c.w * vf * 0.0034 + vl * 0.009, -0.13, 0.13), pT = clamp(-c.ax * 0.0021, -0.06, 0.075) - (c.y > 0.1 ? c.vy * 0.016 : 0), K = 120, Dm = 11;
        c.rollV = (c.rollV || 0) + ((rT - c.roll) * K - (c.rollV || 0) * Dm) * dt; c.roll += c.rollV * dt; c.pitchV = (c.pitchV || 0) + ((pT - c.pitch) * K - (c.pitchV || 0) * Dm) * dt; c.pitch += c.pitchV * dt; c.hvV = (c.hvV || 0) + ((bump * 0.012 - (c.hv || 0)) * 190 - (c.hvV || 0) * 13) * dt; c.hv = clamp((c.hv || 0) + c.hvV * dt, -0.09, 0.12); }
      if (c.tr) { if (c.y > 0.02) c.tum = (c.tum || 0) + c.tr * dt; else { const up = Math.round((c.tum || 0) / PI) * PI; c.tum = damp(c.tum || 0, up, 7, dt); if (Math.abs(c.tr) < 1) c.tr = 0; } }
      c.spin += ((c.brk > 0.6 && vf > 14 && c.drift > 0.5 ? vf * 0.3 : vf) * dt) / c.S.R;
    }
    function collide(a, b) {
      const dx0 = b.x - a.x, dz0 = b.z - a.z; if (dx0 * dx0 + dz0 * dz0 > 42 || Math.abs(a.y - b.y) > 1.3) return;
      let best = 0, bx = 0, bz = 0, oa = 0, ob = 0; const la = a.S.L * 0.29, lb = b.S.L * 0.29, r = a.S.W * 0.52 + b.S.W * 0.52;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const dx = b.x + Math.sin(b.h) * lb * j - a.x - Math.sin(a.h) * la * i, dz = b.z + Math.cos(b.h) * lb * j - a.z - Math.cos(a.h) * la * i, d = hyp(dx, dz), p = r - d; if (p > best) { best = p; bx = dx / (d || 1); bz = dz / (d || 1); oa = la * i; ob = lb * j; } }
      if (best <= 0) return;
      const ma = a.P.m * (a.fixed ? 2.2 : 1), mb = b.P.m * (b.fixed ? 2.2 : 1), sa = mb / (ma + mb); a.x -= bx * best * sa; a.z -= bz * best * sa; b.x += bx * best * (1 - sa); b.z += bz * best * (1 - sa);
      const rv = (b.vx - a.vx) * bx + (b.vz - a.vz) * bz; if (rv >= 0) return; const J = (-(1 + 0.32) * rv) / (1 / ma + 1 / mb), im = -rv;
      a.vx -= (bx * J) / ma; a.vz -= (bz * J) / ma; b.vx += (bx * J) / mb; b.vz += (bz * J) / mb;
      const tq = (c, o, s, m) => { const lx = Math.sin(c.h) * o, lz = Math.cos(c.h) * o; c.w += clamp(((lz * bx - lx * bz) * s * J) / m * 0.16, -2.4, 2.4) * (c === me ? 0.35 : 1); }; tq(a, oa, -1, ma); tq(b, ob, 1, mb);
      const cx = a.x + bx * a.S.W * 0.5, cz = a.z + bz * a.S.W * 0.5; if (im > 3) sparks(cx, 0.7, cz, Math.min(20, im * 1.2), 8);
      for (const [c, o] of [[a, b], [b, a]]) { if (im > 4) c.dmg = Math.min(1, c.dmg + im * 0.006); if (c.rail && im > 1.5) { c.rail = null; c.wreck = 5 + rnd() * 2; } if (c.fixed && im > 2) c.fixed = false;
        if (c.kind === "cop" && c.wreck <= 0) { const by = o === me || (o.kind === "cop" && im > 22); if (by && im > 5 && (o !== me || hyp(me.vx, me.vz) > 9) && simT > (c.hitT || 0)) { c.hitT = simT + 0.4; c.hp -= ((im - 3) * 0.021 * o.P.m) / c.P.m; if (c.hp <= 0) wreckCop(c); } } }
      if (a === me || b === me) { const o = a === me ? b : a; if (im > 3) { shake = Math.max(shake, clamp(im * 0.03, 0.08, 0.9)); hitSound(clamp(im / 24, 0.12, 1)); if (im > 8) haptic("medium"); }
        if (o.kind === "cop" && !chase.on && mode === "roam") startChase(1); else if (o.kind === "traffic" && chase.on && im > 5) addBounty(150 * chase.heat); }
    }

    // =====================================================================
    // 14. World state
    // =====================================================================
    let mode = "load", paused = false, me = null, shake = 0, fovKick = 0, slowmo = 0, simT = 0, combo = 0, comboT = 0;
    const energy = { boost: 0.6, focus: 1, focusOn: false };
    const input = { steer: 0, brake: false, boost: false, focus: false, keyL: 0, keyR: 0 };
    const chase = { on: false, heat: 1, bounty: 0, t: 0, wrecks: 0, blocks: 0, spikes: 0, nab: 0, cool: 0, unseen: 0, seen: true, lkx: 0, lkz: 0, spawnT: 0, blockT: 0, event: null };
    let race = null, D = null, floodT = 0;
    const pops = []; let ticker = { t: 0, s: "" };
    const pop = (s, sub, col) => { pops.push({ s, sub: sub || "", col: col || "#ffffff", t: 0 }); if (pops.length > 2) pops.shift(); };
    const radio = (s) => { ticker = { t: 5, s }; };
    function reward(label, cash, boost) { if (label === "NEAR MISS") job("near", 1); else if (label === "HANG TIME") job("air", 1); else if (label === "THROUGH THE BLOCK") job("block", 1); energy.boost = Math.min(1, energy.boost + boost); if (chase.on) addBounty(cash); pop(label, chase.on ? "+" + num(cash * chaseMul()) : "", "#8ff5e4"); }
    const chaseMul = () => 1 + Math.min(5, combo) * 0.25;
    function addBounty(n) { chase.bounty += n * chaseMul(); }

    // --- traffic on rails ---
    function railSpawn(c, e, dir, s, lane) { c.rail = { e, dir, s, lane, v: 0, want: (e.kind === 2 ? 24 : 13) + rnd() * 5, turn: null }; c.wreck = 0; c.hp = 1; c.dmg = 0; c.y = 0; c.w = 0; railPose(c, 0); c.passed = false; }
    function lanePos(e, dir, s, lane, out) { const p = edgeAt(e, s, out), o = (0.25 + 3.5 * (lane + 0.5)) * dir; p.x += -Math.cos(p.h) * o; p.z += Math.sin(p.h) * o; if (dir < 0) p.h += PI; return p; }
    const lp1 = {}, lp2 = {};
    function railPose(c, dt) {
      const r = c.rail;
      if (r.turn) { const t = r.turn; t.t += (r.v * dt) / t.len; const k = Math.min(1, t.t), q = 1 - k; const ox = c.x, oz = c.z; c.x = q * q * t.a.x + 2 * q * k * t.m.x + k * k * t.b.x; c.z = q * q * t.a.z + 2 * q * k * t.m.z + k * k * t.b.z; if (hyp(c.x - ox, c.z - oz) > 0.01) c.h += angDiff(Math.atan2(c.x - ox, c.z - oz), c.h) * Math.min(1, dt * 10); if (k >= 1) { r.e = t.e; r.dir = t.dir; r.s = t.s; r.turn = null; } }
      else { r.s += r.v * dt * r.dir; const p = lanePos(r.e, r.dir, r.s, r.lane, lp1); c.x = p.x; c.z = p.z; c.h += angDiff(p.h, c.h) * (dt ? Math.min(1, dt * 8) : 1);
        const end = r.dir > 0 ? r.e.len - r.e.trimB : r.e.trimA; if ((end - r.s) * r.dir <= 0) { const n = r.dir > 0 ? r.e.b : r.e.a, op = n.links.filter((x) => x !== r.e && x.kind !== 3), e = op.length ? pick(op) : r.e, dir = e.a === n ? 1 : -1, s = dir > 0 ? e.trimA : e.len - e.trimB; r.lane = Math.min(r.lane, e.lanes - 1);
          const a = { x: c.x, z: c.z }, b = lanePos(e, dir, s, r.lane, {}), dist = hyp(b.x - a.x, b.z - a.z), m = { x: a.x + Math.sin(p.h) * dist * 0.5, z: a.z + Math.cos(p.h) * dist * 0.5 }; r.turn = { a, b, m, e, dir, s, t: 0, len: Math.max(2, dist * 1.12) }; r.want = (e.kind === 2 ? 24 : 13) + rnd() * 5; } }
      c.vx = Math.sin(c.h) * r.v; c.vz = Math.cos(c.h) * r.v; c.vf = r.v; c.spin += (r.v * dt) / c.S.R; c.brk = 0; locate(c.x, c.z, c.loc);
    }
    function railThink(c, dt) {
      const r = c.rail; let want = r.want * (r.turn ? 0.6 : 1); const fx = Math.sin(c.h), fz = Math.cos(c.h);
      for (const o of cars) { if (o === c) continue; const dx = o.x - c.x, dz = o.z - c.z, f = dx * fx + dz * fz; if (f > 1 && f < 16 && Math.abs(dx * -fz + dz * fx) < 1.9) want = Math.min(want, Math.max(0, (f - 6.5) * 1.6)); }
      if (chase.on && me && hyp(me.x - c.x, me.z - c.z) < 45) want *= 0.6; c.brk = want < r.v - 1 ? 1 : 0; r.v += clamp(want - r.v, -16 * dt, 6 * dt); railPose(c, dt);
    }
    const TRAFFIC_COL = [0x8b8f98, 0x23262e, 0xb9b4a8, 0x5a1a1a, 0x1d3557, 0x2f4a3a, 0xcfd3d8, 0x6b4f2a, 0x40306a];
    function recycle(c, far) {
      for (let t = 0; t < 14; t++) { const e = pick(edges); if (e.kind === 3) continue; const s = lerp(e.trimA, e.len - e.trimB, rnd()), p = edgeAt(e, s, lp2), d = hyp(p.x - me.x, p.z - me.z); if (d < (far || 130) || d > 420) continue;
        const f = (p.x - me.x) * Math.sin(me.h) + (p.z - me.z) * Math.cos(me.h); if (f < -40 && rnd() < 0.7) continue; if (cars.some((o) => o !== c && hyp(o.x - p.x, o.z - p.z) < 16)) continue;
        railSpawn(c, e, rnd() < 0.5 ? 1 : -1, s, Math.floor(rnd() * e.lanes)); c.col = pick(TRAFFIC_COL); c.col2 = pick([0xffb03a, 0x46e8d2, 0xff5a3c, 0xffffff]); return true; } return false; }
    function setTraffic(n, patrols) {
      for (const c of cars.filter((q) => q.kind === "traffic" || (q.kind === "cop" && q.rail))) drop(c); const M = ["sedan", "sedan", "wagon", "wagon", "van", "moth"];
      for (let i = 0; i < n; i++) { const model = M[i % M.length], c = spawnCar(model, "traffic", 0, 0, 0, { v: 30, a: 8, g: 20, m: model === "van" ? 1.7 : 1 }); if (!recycle(c, 40)) drop(c); }
      for (let i = 0; i < patrols; i++) { const c = newCop("patrol", 0, 0, 0); c.siren = 0; if (!recycle(c, 120)) drop(c); }
    }

    // --- patrol ---
    const COPS = { patrol: { v: 60, a: 21, g: 28, m: 1.1 }, hawk: { v: 78, a: 27, g: 33, m: 1.15 }, rhino: { v: 66, a: 24, g: 27, m: 2.1 } };
    const newCop = (model, x, z, h) => spawnCar(model, "cop", x, z, h, Object.assign({}, COPS[model]), { liv: 4, siren: 1, role: Math.floor(rnd() * 4), hp: model === "rhino" ? 1.7 : 1 });
    const HEAT_AT = [0, 0, 9000, 28000, 75000, 160000], COP_N = [0, 2, 4, 5, 6, 8];
    const chasers = () => cars.filter((c) => c.kind === "cop" && !c.rail && c.wreck <= 0 && !c.fixed);
    function startChase(heat, ev) {
      if (chase.on) return; if (!ev) heat = clamp(Math.max(heat, 1 + Math.floor((save.cars[save.cur] || {}).ht || 0)), 1, 5); Object.assign(chase, { on: true, heat, bounty: 0, t: 0, wrecks: 0, blocks: 0, spikes: 0, nab: 0, cool: 0, unseen: 0, seen: true, met: false, spawnT: 0.5, blockT: 16, event: ev || null, lkx: me.x, lkz: me.z }); combo = 0;
      for (const c of cars) if (c.kind === "cop" && c.rail) { c.rail = null; c.siren = 1; } pop("PATROL ON YOU", "Lose them or wreck them", "#ff5a78"); radio(pick(["Dispatch: street racer, all cars respond.", "Dispatch: speeder on " + street() + ". Light them up."])); haptic("warning"); sting("danger"); setMusic("chase"); ctx.platform.milestone("chase_started"); }
    const NAMES_V = ["Alder", "Beacon", "Copper", "Meridian", "Drift", "Ember", "Foundry"], NAMES_H = ["Gull", "Harrow", "Inlet", "Calder", "Kiln", "Lantern", "Mariner"];
    function street() { const e = me.loc.e; if (!e) return "Calder"; if (e.kind === 2) return "Harbor Ring"; if (e.kind === 3) return "the alleys"; const n = Math.abs(e.b.x - e.a.x) > Math.abs(e.b.z - e.a.z); const v = n ? clamp(Math.round((e.a.z / SP) + 3), 0, 6) : clamp(Math.round((e.a.x / SP) + 3), 0, 6); return n ? NAMES_H[v] + " St" : NAMES_V[v] + " Ave"; }
    function wreckCop(c, spectacular) {
      if (c.wreck > 0) return; c.wreck = 9; c.siren = 0; c.w += (rnd() - 0.5) * 7; c.vy = 4.5 + rnd() * 3.5; c.y = 0.06; c.tr = (rnd() < 0.5 ? -1 : 1) * (4 + rnd() * 5); debris.burst(c.x, 0.8, c.z, 16, c.vx * 0.6, c.vz * 0.6, 0xdddddd); if (!spectacular && simT > takeT && c !== me && hyp(c.x - me.x, c.z - me.z) < 14 && settings.cine) { take = { c, t: 1.15 }; takeT = simT + 11; slowmo = Math.max(slowmo, 1.15); } c.fixed = false; combo = comboT > 0 ? combo + 1 : 1; comboT = 6; chase.wrecks++; job("wreck", 1); const v = { patrol: 1000, hawk: 1800, rhino: 2600 }[c.model] * (0.6 + chase.heat * 0.4); addBounty(v);
      pop(combo > 1 ? "WRECK x" + combo : "PATROL WRECKED", "+" + num(v * chaseMul()), "#ffb03a"); boom(c.x, c.z, spectacular ? 1.4 : 0.6); energy.boost = Math.min(1, energy.boost + 0.22); energy.focus = Math.min(1, energy.focus + 0.15); hitSound(1); haptic("heavy"); if (!spectacular && combo > 1) slowmo = Math.max(slowmo, 0.5); if (rnd() < 0.5) radio(pick(["Unit down on " + street() + ".", "We lost another car.", "Requesting heavier units."])); }
    function spawnChaser() {
      const h = chase.heat, r = rnd(), model = h >= 4 && r < 0.3 ? "rhino" : h >= 3 && r < 0.72 ? "hawk" : "patrol"; const ahead = rnd() < (h >= 2 ? 0.6 : 0.3); let best = null, bs = -1e9;
      for (const e of edges) { if (e.kind === 3) continue; const s = e.len * (0.25 + rnd() * 0.5), p = edgeAt(e, s, lp2), dx = p.x - me.x, dz = p.z - me.z, d = hyp(dx, dz); if (d < 115 || d > 250) continue; const f = (dx * Math.sin(me.h) + dz * Math.cos(me.h)) / d, sc = (ahead ? f : -f) * 60 - Math.abs(d - 170) * 0.3 + rnd() * 30; if (sc > bs) { bs = sc; best = { x: p.x, z: p.z, h: p.h, e, s }; } }
      if (!best) return; const toB = D ? D[best.e.b.id] < D[best.e.a.id] : true, c = newCop(model, best.x, best.z, best.h + (toB ? 0 : PI)); c.vx = Math.sin(c.h) * 24; c.vz = Math.cos(c.h) * 24; }
    const spikes = []; // {x,z,h,half}
    const barriers = []; // {x,z,h}
    function roadblock() {
      const sp = hyp(me.vx, me.vz); if (sp < 15) return; const e0 = me.loc.e; let e = e0, dir = Math.cos(me.loc.h - me.h) > 0 ? 1 : -1, left = 150 + sp * 1.6, s = me.loc.s, g = 0;
      while (g++ < 5) { const rem = dir > 0 ? e.len - s : s; if (left < rem - 22 && (e !== e0 || g === 1) && left > 0) break; left = Math.max(26, left - rem); const n = dir > 0 ? e.b : e.a, hd = dir > 0 ? edgeAt(e, e.len).h : edgeAt(e, 0).h + PI; let bl = null, bd = 9; for (const l of n.links) { if (l === e || l.kind === 3) continue; const q = l.a === n ? edgeAt(l, 1).h : edgeAt(l, l.len - 1).h + PI, d = Math.abs(angDiff(q, hd)); if (d < bd) { bd = d; bl = l; } } if (!bl) return; e = bl; dir = e.a === n ? 1 : -1; s = dir > 0 ? 0 : e.len; }
      const at = clamp(s + dir * left, e.trimA + 12, e.len - e.trimB - 12), p = edgeAt(e, at, {}); if (hyp(p.x - me.x, p.z - me.z) < 110) return; const rx = -Math.cos(p.h), rz = Math.sin(p.h), wide = e.hw + e.sw, n = Math.floor((wide * 2) / 5.4), gap = Math.floor(rnd() * n);
      for (let i = 0; i < n; i++) { const o = -wide + 2.7 + i * 5.4 + (wide * 2 - n * 5.4) / 2, x = p.x + rx * o, z = p.z + rz * o; if (i === gap) { if (chase.heat >= 3) spikes.push({ x: x - Math.sin(p.h) * dir * 9, z: z - Math.cos(p.h) * dir * 9, h: p.h, half: 2.5, t: 40, hit: false }); continue; }
        if (Math.abs(i - gap) <= 2 || rnd() < 0.6) { const c = newCop(chase.heat >= 4 && rnd() < 0.4 ? "rhino" : "patrol", x, z, p.h + PI / 2 + (rnd() - 0.5) * 0.35); c.fixed = true; c.block = 1; } else barriers.push({ x, z, h: p.h, t: 40 }); }
      chase.blockAt = { x: p.x, z: p.z, h: p.h, dir, passed: false }; radio("Roadblock set on " + (e.kind === 2 ? "Harbor Ring" : "the avenue") + ". " + (chase.heat >= 3 ? "Spikes in the gap." : "One lane open.")); }
    const heli = { on: false, x: 0, z: 0, y: 40, t: 0 };
    function cityCop(c, dt) {
      const dx = me.x - c.x, dz = me.z - c.z, dist = hyp(dx, dz); c.t -= dt; const sp = hyp(me.vx, me.vz), knows = chase.seen; let tx, tz, tv; c.canRev = true;
      const gx = knows ? me.x : chase.lkx, gz = knows ? me.z : chase.lkz, gd = hyp(gx - c.x, gz - c.z);
      if (gd < 34 && (c.loc.e === me.loc.e || gd < 22) && knows) {
        const back = me.vf < -2 ? -1 : 1, fx = Math.sin(me.h) * back, fz = Math.cos(me.h) * back, off = [[-1.5, 0], [1.5, 2.3], [1.5, -2.3], [8, 0]][c.role], agg = chase.heat >= 2 ? 1 : 0.5, f = dx * -fx + dz * -fz; // how far ahead of the player we are
        tx = me.x + me.vx * 0.22 + fx * off[0] - fz * off[1]; tz = me.z + me.vz * 0.22 + fz * off[0] + fx * off[1]; tv = sp + clamp((off[0] - f) * 1.3, -14, 16) * agg + (c.role === 0 ? 4 : 0); if (c.role === 3 && f > 5) tv = sp * 0.72; if (sp < 9) tv = gd > 7 ? clamp(gd * 0.8, 6, 20) : 3;
      } else {
        const look = clamp(c.vf * 0.55, 9, 30), pt = towards(c.loc, look, knows ? D : chase.lkD || D, knows ? me.loc : chase.lkL || me.loc), p2x = pt.x, p2z = pt.z; tx = p2x; tz = p2z; const far = towards(c.loc, look + clamp(c.vf * 0.9, 8, 55), knows ? D : chase.lkD || D, knows ? me.loc : chase.lkL || me.loc);
        const ang = Math.abs(angDiff(Math.atan2(far.x - c.x, far.z - c.z), c.h)); tv = Math.min(c.P.v * (dist > 70 ? 1.22 : 1.05), ang > 0.18 ? 9 + 11 / ang : 99); if (!knows) tv = Math.min(tv, gd < 40 ? 12 : 30); }
      drive(c, tx, tz, tv, dt); if (Math.abs(c.vf) < 1.5 && gd > 14) { c.stuck = (c.stuck || 0) + dt; if (c.stuck > 1.3) { c.revT = 1.0; c.stuck = 0; } } else c.stuck = 0;
      if (c.revT > 0) { c.revT -= dt; c.thr = 0; c.brk = 1; c.steer = -c.steer; }
    }
    function towards(loc, look, DD, goal) {
      let e = loc.e, s = loc.s, left = look, node = null;
      for (let k = 0; k < 5; k++) {
        if (e === goal.e) { const d = goal.s - s; return edgeAt(e, s + clamp(d, -left, left), {}); }
        let dir; if (node) dir = e.a === node ? 1 : -1; else dir = s + DD[e.a.id] < e.len - s + DD[e.b.id] ? -1 : 1; const rem = dir < 0 ? s : e.len - s; if (left <= rem) return edgeAt(e, s + dir * left, {}); left -= rem; node = dir < 0 ? e.a : e.b;
        let bl = null, bc = 1e9; for (const l of node.links) { if (l === goal.e) { bl = l; break; } const c = l.len + DD[other(l, node).id]; if (c < bc) { bc = c; bl = l; } } if (bl === e) return { x: node.x, z: node.z }; e = bl; s = e.a === node ? 0 : e.len; }
      return { x: node.x, z: node.z };
    }
    function drive(c, tx, tz, tv, dt) { // steer toward a point at a speed, dodging traffic
      const fx = Math.sin(c.h), fz = Math.cos(c.h); let a = angDiff(Math.atan2(tx - c.x, tz - c.z), c.h); 
      for (const o of cars) { if (o === c || o === me) continue; const dx = o.x - c.x, dz = o.z - c.z, f = dx * fx + dz * fz; if (f < 2 || f > 8 + c.vf * 0.55) continue; const l = dx * -fz + dz * fx, rs = c.vf - (o.vx * fx + o.vz * fz); if (Math.abs(l) < 2.3 && rs > 1) a += (l > 0 ? 1 : -1) * 0.30 * (1 - f / (9 + c.vf * 0.55)); }
      c.steer = clamp(-a * 2.6, -1, 1); const e = tv - c.vf; c.thr = e > 0 ? 1 : 0; c.brk = e < -3 ? clamp(-e * 0.12, 0, 1) : 0; if (Math.abs(a) > 1.9 && c.vf < 8 && c.canRev) { c.thr = 0; c.brk = 1; c.steer = clamp(a * 2, -1, 1); } void dt; }
    function endChase(won) {
      const b = Math.round(chase.bounty), ev = chase.event, stat = { b, t: chase.t, w: chase.wrecks, heat: chase.heat }; chase.on = false; for (const c of cars.filter((q) => q.kind === "cop")) if (won || c.block) drop(c); spikes.length = 0; barriers.length = 0; heli.on = false; U.uSpot.value.w = 0; energy.focusOn = false;
      let extra = "", ok = won; if (ev) { ok = won && b >= ev.goal; if (ok) { const first = !save.wins[ev.id]; const pay = first ? ev.cash : ev.cash * 0.4; save.wins[ev.id] = 1; save.cash += pay; extra = `<div class="gb-kv">${ev.name}<b>+${money(pay)}</b></div>`; } else if (won) extra = `<div class="gb-kv">${ev.name}<b>needed ${num(ev.goal)}</b></div>`; }
      if (won) { job("escape", stat.heat); job("bounty", b); { const o = save.cars[save.cur]; o.ht = Math.min(4.9, (o.ht || 0) + 0.25 + stat.heat * 0.12); } save.bounty += b; save.cash += Math.round(b * 0.25); if (b > save.best) save.best = b; ctx.platform.setScore(b); ctx.platform.complete({ outcome: "escaped", score: b }); sting("win"); haptic("success"); } else { const fine = Math.min(save.cash, 400 + 500 * chase.heat); save.cash -= fine; extra = `<div class="gb-kv">Impound fee<b>-${money(fine)}</b></div>` + extra; ctx.platform.fail({ outcome: "nabbed" }); sting("lose"); haptic("error"); }
      persist(); race = null; showResult(won ? (ev && !ok ? "Got away" : "Clean escape") : "Nabbed", won ? "They lost you near " + street() + "." : "Harbor Patrol boxed you in. That bounty is gone.",
        `<div class="gb-kv">Bounty<b>${won ? "+" + num(b) : "0"}</b></div>${won ? `<div class="gb-kv">Street cash<b>+${money(b * 0.25)}</b></div>` : ""}<div class="gb-kv">Time on the run<b>${fmtTime(stat.t * 1000)}</b></div><div class="gb-kv">Patrol cars wrecked<b>${stat.w}</b></div>${extra}`, won ? { ch: "chase_bounty", v: b } : null, !won || !!ev); }
    function chaseStep(dt) {
      const c = chase; c.t += dt; comboT -= dt; if (comboT <= 0) combo = 0; const sp = hyp(me.vx, me.vz), list = chasers(); let near = 1e9, close = 0; for (const q of list) { const d = hyp(q.x - me.x, q.z - me.z); near = Math.min(near, d); if (d < 9.5) close++; if (d > 430 || (d > 330 && c.seen && (q.x - me.x) * Math.sin(me.h) + (q.z - me.z) * Math.cos(me.h) < 0)) drop(q); }
      const inAir = heli.on && hyp(heli.x - me.x, heli.z - me.z) < 60; const vis = near < 88 || inAir;
      if (vis) { c.met = true; c.unseen = 0; if (!c.seen) { c.seen = true; pop("SPOTTED", "", "#ff5a78"); setMusic("chase"); } c.cool = Math.max(0, c.cool - dt * 0.5); c.lkx = me.x; c.lkz = me.z; c.lkD = D; c.lkL = { e: me.loc.e, s: me.loc.s }; }
      else { c.unseen += dt; if (c.unseen > (c.met ? 1.8 : 14)) { if (c.seen) { c.seen = false; pop("OUT OF SIGHT", "Stay hidden. Alleys hide you faster", "#8ff5e4"); setMusic("cool"); radio("Lost visual near " + street() + ". Searching."); heli.leave = true; } c.cool += (dt / (6 + c.heat * 2.2)) * (me.loc.e.kind === 3 ? 3 : 1); if (c.cool >= 1) { endChase(true); return; } } }
      if (c.seen) { c.bounty += dt * 70 * c.heat; for (let h = 5; h > c.heat; h--) if (c.bounty > HEAT_AT[h]) { c.heat = h; pop("ALERT " + h, ["", "", "More units inbound", "Interceptors and spikes", "Rammers inbound", "Air support inbound"][h], "#ff5a78"); haptic("warning"); sting("danger"); if (h >= 3) c.blockT = Math.min(c.blockT, 6); break; }
        c.spawnT -= dt; if (c.spawnT <= 0 && list.length < COP_N[c.heat]) { spawnChaser(); c.spawnT = 2.6 - c.heat * 0.3; } if (c.heat >= 2) { c.blockT -= dt; if (c.blockT <= 0) { roadblock(); c.blockT = 24 - c.heat * 2; } } if (c.heat >= 5 && !heli.on) { heli.on = true; heli.leave = false; heli.x = me.x + 260; heli.z = me.z + 120; } }
      if (sp < 6 && close > 0 && me.y < 0.2) { c.nab += (dt / 2.6) * Math.min(2, 0.6 + close * 0.4); if (c.nab >= 1) { endChase(false); return; } } else c.nab = Math.max(0, c.nab - dt * 0.7);
      const B = c.blockAt; if (B && !B.passed) { const f = ((me.x - B.x) * Math.sin(B.h) + (me.z - B.z) * Math.cos(B.h)) * B.dir, d = hyp(me.x - B.x, me.z - B.z); if (f > 3 && d < 26) { B.passed = true; c.blocks++; reward("THROUGH THE BLOCK", 2500 * c.heat, 0.25); for (const q of cars) if (q.block && q.wreck <= 0) { q.fixed = false; q.block = 0; } } else if (d > 420) B.passed = true; }
      for (let i = spikes.length - 1; i >= 0; i--) { const s = spikes[i]; s.t -= dt; const dx = me.x - s.x, dz = me.z - s.z, f = dx * Math.sin(s.h) + dz * Math.cos(s.h), l = dx * -Math.cos(s.h) + dz * Math.sin(s.h); if (!s.hit && Math.abs(f) < 1.6 && Math.abs(l) < s.half + 0.6 && me.y < 0.3) { s.hit = true; me.flat = 7; pop("TIRES SHREDDED", "Re-inflating", "#ff5a78"); hitSound(0.7); haptic("error"); } if (s.t < 0) spikes.splice(i, 1); }
      for (let i = barriers.length - 1; i >= 0; i--) { const b = barriers[i]; b.t -= dt; if (!b.fly && hyp(b.x - me.x, b.z - me.z) < 2.7) { b.fly = { vx: me.vx * 0.7, vz: me.vz * 0.7, vy: 5 + rnd() * 3, y: 0, r: 0 }; hitSound(0.5); addBounty(200); me.vx *= 0.95; me.vz *= 0.95; } if (b.fly) { const q = b.fly; q.vy -= 18 * dt; q.y += q.vy * dt; if (q.y < 0) { q.y = 0; q.vy *= -0.3; q.vx *= 0.7; q.vz *= 0.7; } b.x += q.vx * dt; b.z += q.vz * dt; b.h += q.vx * 0.1 * dt; } if (b.t < 0) barriers.splice(i, 1); }
      if (heli.on) { heli.t += dt; const ox = Math.sin(heli.t * 0.5) * 14, oz = Math.cos(heli.t * 0.4) * 14, tx = heli.leave ? heli.x + 200 : me.x + me.vx * 0.5 + ox, tz = heli.leave ? heli.z + 100 : me.z + me.vz * 0.5 + oz, d = hyp(tx - heli.x, tz - heli.z), v = Math.min(62, d * 1.2); heli.vx = damp(heli.vx || 0, ((tx - heli.x) / (d || 1)) * v, 1.4, dt); heli.vz = damp(heli.vz || 0, ((tz - heli.z) / (d || 1)) * v, 1.4, dt); heli.x += heli.vx * dt; heli.z += heli.vz * dt; if (heli.leave && hyp(heli.x - me.x, heli.z - me.z) > 400) heli.on = false; }
    }

    // --- knockable furniture and wreck spots ---
    const flying = [];
    function furniture(dt) {
      for (const c of cars) { if (c.rail || c.y > 1) continue; const sp = hyp(c.vx, c.vz); if (sp < 5) continue; const cx = Math.floor(c.x / 20), cz = Math.floor(c.z / 20);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const L = knock.get(hk(cx + i, cz + j)); if (!L) continue; for (const p of L) { if (p.down) continue; const dx = p.x - c.x, dz = p.z - c.z; if (dx * dx + dz * dz > 9) continue; const f = dx * Math.sin(c.h) + dz * Math.cos(c.h), l = dx * -Math.cos(c.h) + dz * Math.sin(c.h); if (Math.abs(f) > c.S.L / 2 + 0.3 || Math.abs(l) > c.S.W / 2 + 0.25) continue;
          p.down = { vx: c.vx * 0.9 + (rnd() - 0.5) * 4, vz: c.vz * 0.9 + (rnd() - 0.5) * 4, vy: 3 + sp * 0.12, x: p.x, y: 0, z: p.z, a: 0, r: p.kind === "lamp" ? 0 : rnd() * 8, dir: Math.atan2(c.vx, c.vz), t: 0 }; flying.push(p); if (p.kind === "lamp") { sparks(p.x, 5, p.z, 16, 9); const k = 0.93; c.vx *= k; c.vz *= k; } if (c === me) { job("smash", 1); shake = Math.max(shake, 0.18); hitSound(p.kind === "lamp" ? 0.5 : 0.25); if (chase.on) addBounty(100 * chase.heat); } } } }
      for (let i = flying.length - 1; i >= 0; i--) { const p = flying[i], d = p.down; d.t += dt;
        if (p.kind === "lamp") { d.a = Math.min(PI / 2 - 0.03, d.a + dt * (1 + d.a * 6)); Q4.setFromAxisAngle(V3.set(Math.cos(d.dir), 0, -Math.sin(d.dir)), d.a); const q = new THREE.Quaternion().setFromAxisAngle(UP, p.h); Q4.multiply(q); M4.compose(V3.set(p.x, 0, p.z), Q4, S3.set(1, 1, 1)); }
        else { d.vy -= 20 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; if (d.y < 0) { d.y = 0; d.vy *= -0.35; d.vx *= 0.6; d.vz *= 0.6; d.r *= 0.5; } d.a += d.r * dt; Q4.setFromEuler(E3.set(d.a, p.h, d.a * 0.6)); M4.compose(V3.set(d.x, d.y, d.z), Q4, S3.set(1, 1, 1)); }
        if (d.t > 9 && hyp(p.x - me.x, p.z - me.z) > 90) { p.down = null; place(p.x, 0, p.z, p.h, 1, 1, 1); flying.splice(i, 1); } p.im.setMatrixAt(p.k, M4); p.im.instanceMatrix.needsUpdate = true; }
      for (const w of wreckSpots) {
        if (w.ready) { if (hyp(w.x - me.x, w.z - me.z) < 3.6 && hyp(me.vx, me.vz) > 11 && mode !== "menu") { w.ready = false; w.t = 0; const n = w.type ? "SCAFFOLD DOWN" : "FUEL STOP BLOWN"; pop(n, "", "#ffb03a"); slowmo = 1.1; shake = 1; haptic("heavy"); hitSound(1); boom(w.x, w.z, w.type ? 0.8 : 2.2); if (chase.on) addBounty(1500 * chase.heat); energy.boost = Math.min(1, energy.boost + 0.3); } }
        else { w.t += dt; const k = Math.min(1, w.t * 1.3); w.mesh.rotation.z = -k * k * (w.type ? 1.45 : 0.5); w.mesh.position.y = w.type ? 0.3 * k : -1.9 * k; if (w.t < 3.2 && rnd() < 0.4) smoke.emit(w.x, 1.5, w.z, (rnd() - 0.5) * 4, 3, (rnd() - 0.5) * 4, 2, 2.5, 3, 0.06, 0.05, 0.06, 0.5);
          if (w.t < 4 && chase.on) for (const c of cars) if (c.kind === "cop" && c.wreck <= 0 && !c.rail && hyp(c.x - w.cx, c.z - w.cz) < 15) wreckCop(c, true); if (w.t > 100 && hyp(w.x - me.x, w.z - me.z) > 200) { w.ready = true; w.mesh.rotation.z = 0; w.mesh.position.y = 0; } } }
      if (me.y < 0.05) for (const r of ramps) { const dx = me.x - r.x, dz = me.z - r.z; if (dx * dx + dz * dz > 60) continue; const f = dx * Math.sin(r.h) + dz * Math.cos(r.h), l = dx * -Math.cos(r.h) + dz * Math.sin(r.h); if (Math.abs(l) < 2.4 && f > -5 && f < 5 && Math.cos(me.h - r.h) > 0.7 && me.vf > 12) { me.y = 0.1 + (f + 5) * 0.1; me.vy = Math.min(13, 3 + me.vf * 0.15); me.airT = 0; } }
    }

    // =====================================================================
    // 15. Events
    // =====================================================================
    const routes = new Map(); const evStart = (ev) => { if (ev.start) return ev.start;
      if (ev.type === "gate") { const e = edges.filter((q) => q.kind === 2)[ev.ring], p = edgeAt(e, 30); ev.edge = e; return (ev.start = lanePos(e, 1, 30, 1, { h: p.h })); } if (ev.type === "escape") { const e = ev.at.links.find((q) => q.kind < 2), d = e.a === ev.at ? 1 : -1; return (ev.start = lanePos(e, d, d > 0 ? e.trimA + 14 : e.len - e.trimB - 14, 0, {})); }
      const r = routeOf(ev), p = r.pts[r.closed ? r.n - 3 : 2]; return (ev.start = { x: p.x, z: p.z, h: p.h }); };
    const routeOf = (ev) => { if (!routes.has(ev.id)) routes.set(ev.id, buildRoute(ev.way, ev.type === "circuit" || ev.closed)); return routes.get(ev.id); };
    const clock = ctx.game && ctx.game.stopwatch ? ctx.game.stopwatch() : null; let clockAcc = 0; const clockMs = () => (clock ? clock.elapsedMs : clockAcc);
    function putMe(x, z, h, v) { Object.assign(me, { x, z, h, y: 0, vy: 0, vx: Math.sin(h) * (v || 0), vz: Math.cos(h) * (v || 0), w: 0, drift: 0, flat: 0, dmg: 0, steer: 0, wreck: 0 }); locate(x, z, me.loc); cam.h = h; cam.snap = true; energy.boost = Math.max(energy.boost, 0.6); energy.focus = 1; }
    function startEvent(ev) {
      ctx.platform.start({ event: ev.id }); ctx.platform.interact({ type: "event" }); clearField(); hideUI(); mode = "race"; paused = false; const st = evStart(ev); setMusic("race");
      if (ev.type === "escape") { setTraffic(12, 0); putMe(st.x, st.z, st.h, 18); mode = "roam"; race = null; startChase(ev.heat, ev); pop(ev.name.toUpperCase(), "Bank " + num(ev.goal) + " bounty, then get away", "#ffffff"); D = null; return; }
      race = { ev, state: "count", t: 3.6, lap: 0, idx: 0, prog: 0, place: 1, racers: [], best: 0, wrong: 0, done: false }; if (clock) clock.reset(0); clockAcc = 0;
      if (ev.type === "gate") { setTraffic(0, 0); putMe(st.x, st.z, st.h); race.gateS = ev.edge.len - 24; race.t = 2.4; const g = edgeAt(ev.edge, race.gateS); gates.set([{ x: g.x, z: g.z, h: g.h, sx: 27, sy: 7, c: [0.3, 0.9, 1] }]); pop(ev.name.toUpperCase(), "Cross the gate at " + ev.target + " km/h", "#ffffff"); return; }
      const r = routeOf(ev); race.r = r; race.total = r.closed ? r.len * (ev.laps || 1) : r.len - 12; setTraffic(ev.type === "trial" ? 5 : 8, 0); const slot = (k) => { const b = r.closed ? r.n - 2 - k : 5 - k, p = r.pts[(b + r.n) % r.n], o = k % 2 ? 2.6 : -2.6; return { x: p.x - Math.cos(p.h) * o, z: p.z + Math.sin(p.h) * o, h: p.h }; };
      const n = ev.type === "duel" ? 1 : ev.type === "trial" || ev.type === "drift" ? 0 : 3, m = slot(n); putMe(m.x, m.z, m.h); race.prog = r.closed ? -(n + 2) * 9 : 0; for (const c of cars.filter((q) => q.kind === "traffic")) if (hyp(c.x - me.x, c.z - me.z) < 90) drop(c);
      const my = specOf(save.cur, save.cars[save.cur].up, save.cars[save.cur].tn), names = ["Otto", "Lark", "Vesper", "Finn", "Moss", "Sable Jo", "Rook"];
      for (let k = 0; k < n; k++) { const s = slot(k), rv = ev.rival, id = rv ? rv.car : pick(["moth", "kestrel", "brawler", "sable", "vanta"].slice(0, 2 + Math.min(3, ev.lv))), c0 = carDef(id), lvl = rv ? carDef(rv.car).v * rv.v : lerp(my.v * 0.97, 55 + ev.lv * 5, 0.45) * (1 - k * 0.035);
        const c = spawnCar(id, "racer", s.x, s.z, s.h, { v: lvl, a: lerp(c0.a, my.a, 0.5) + 2, g: 32, m: 1.1 }, { col: rv ? rv.col : PAINT[(k * 3 + ev.lv + 2) % PAINT.length], col2: 0xf4f0ff, liv: rv ? rv.liv : [2, 0, 1][k], name: rv ? rv.n : names[(k + ev.lv * 2) % names.length] }); race.racers.push({ c, lap: 0, idx: 0, prog: race.r.closed ? -(k + 2) * 9 : 0, off: (k % 2 ? 1 : -1) * 2, sk: 1.0 - k * 0.02, fin: 0 }); race.racers[k].idx = nearestIdx(r, c.x, c.z); if (!r.closed) race.racers[k].prog = r.pts[race.racers[k].idx].s; if (ev.type === "knockout") race.racers[k].sk *= 0.94 - k * 0.02; }
      race.idx = nearestIdx(r, me.x, me.z); if (!r.closed) race.prog = r.pts[race.idx].s; columns.set([]); pop(ev.name.toUpperCase(), ev.type === "duel" ? ev.rival.n : ev.type === "drift" ? "Score " + num(ev.target) + " before the line. Tap BRAKE while turning" : ev.type === "knockout" ? "Last place is out every " + ev.every + " seconds" : ev.type === "trial" ? "Beat " + fmtTime(ev.target * 1000) : (ev.laps ? ev.laps + " laps" : "Point to point"), "#ffffff"); }
    function nearestIdx(r, x, z) { let b = 0, bd = 1e9; for (let i = 0; i < r.n; i++) { const d = hyp(r.pts[i].x - x, r.pts[i].z - z); if (d < bd) { bd = d; b = i; } } return b; }
    function advance(q, x, z) { // move q.idx along the route, updating q.prog
      const r = race.r; let bi = q.idx, bd = 1e9; for (let k = -4; k <= 14; k++) { let i = q.idx + k; if (r.closed) i = (i + r.n) % r.n; else if (i < 0 || i >= r.n) continue; const d = hyp(r.pts[i].x - x, r.pts[i].z - z); if (d < bd) { bd = d; bi = i; } }
      if (bd > 38) return bd; let ds = r.pts[bi].s - r.pts[q.idx].s; if (r.closed) { if (ds < -r.len / 2) ds += r.len; if (ds > r.len / 2) ds -= r.len; } q.base = (q.base == null ? q.prog : q.base) + ds; q.idx = bi; const p = r.pts[bi]; q.prog = q.base + (x - p.x) * Math.sin(p.h) + (z - p.z) * Math.cos(p.h); return bd; }
    function racerThink(q, dt) {
      const c = q.c, r = race.r; if (c.wreck > 0 || q.out) return; advance(q, c.x, c.z); if (!q.fin && q.prog >= race.total) q.fin = clockMs(); const k = Math.max(2, Math.round(c.vf * 0.05 + 1.6)), i = r.closed ? (q.idx + k) % r.n : Math.min(r.n - 1, q.idx + k), p = r.pts[i], gap = q.prog - race.prog; let off = q.off * (p.v < 40 ? 0.3 : 1); off = clamp(off, -p.hw + 2, p.hw - 2);
      let v = 200; for (let j = 0; j <= Math.round(c.vf / 14) + 1; j++) v = Math.min(v, r.pts[r.closed ? (q.idx + j) % r.n : Math.min(r.n - 1, q.idx + j)].v); const rub = gap > 45 ? lerp(1, 0.84, clamp((gap - 45) / 160, 0, 1)) : gap < -30 ? lerp(1, 1.14, clamp((-gap - 30) / 140, 0, 1)) : 1; v = Math.min(v * lerp(0.94, 1.1, clamp((c.P.v - 50) / 45, 0, 1)), c.P.v * rub) * q.sk; c.P.vv = v; if (!r.closed && q.idx >= r.n - 2) v = 0;
      c.boost = rub > 1.05 && v > c.vf + 4 && p.v > 60; drive(c, p.x - Math.cos(p.h) * off, p.z + Math.sin(p.h) * off, v, dt); if (c.vf < 3 && race.state === "go") { q.st = (q.st || 0) + dt; if (q.st > 2.4) { const a = r.pts[q.idx]; c.x = a.x; c.z = a.z; c.h = a.h; c.vx = Math.sin(a.h) * 14; c.vz = Math.cos(a.h) * 14; c.w = 0; q.st = 0; } } else q.st = 0; }
    function raceStep(dt, real) {
      const R_ = race, ev = R_.ev; if (R_.state === "count") { const b = Math.ceil(R_.t); R_.t -= dt; const a = Math.ceil(R_.t); if (a !== b) { if (a > 0 && a <= 3) { beep(440, 0.18); haptic("light"); } if (R_.t <= 0) { beep(880, 0.45); haptic("medium"); R_.state = "go"; if (clock) clock.start(); pop("GO", "", "#8ff5e4"); if (input.boost) energy.boost = 1; } } return; }
      if (R_.done) return; clockAcc += real * 1000;
      if (ev.type === "gate") { const f = me.loc; R_.best = Math.max(R_.best, me.vf * 3.6); if (f.e === ev.edge && f.s > R_.gateS) { const v = Math.round(me.vf * 3.6); finish(v >= ev.target, v + " km/h", `<div class="gb-kv">Gate speed<b>${v} km/h</b></div><div class="gb-kv">Target<b>${ev.target} km/h</b></div>`); } else if (clockMs() > 60000) finish(false, "Too slow", ""); return; }
      const d = advance(R_, me.x, me.z), p = R_.r.pts[R_.idx]; if (d > 38 || (Math.cos(me.h - p.h) < -0.4 && me.vf > 8)) { R_.wrong += real; if (R_.wrong > 5) { putMe(p.x, p.z, p.h, 16); R_.wrong = 0; pop("BACK ON ROUTE", "", "#ffffff"); } } else R_.wrong = Math.max(0, R_.wrong - real * 2);
      let pl = 1; for (const q of R_.racers) if (!q.out && (q.fin || q.prog > R_.prog)) pl++; if (ev.type === "duel" && R_.lastPl && pl !== R_.lastPl && simT > (R_.tk || 0)) { R_.tk = simT + 12; radio(ev.rival.n + ": " + pick(pl === 1 ? ["Enjoy the view while it lasts.", "Lucky line. Do it again.", "I let you have that one."] : ["Is that all it does?", "Mind the paint.", "See you at the finish."])); } R_.lastPl = pl; if (pl < R_.place && clockMs() > 4000) { energy.boost = Math.min(1, energy.boost + 0.12); } R_.place = pl; const lap = R_.r.closed ? clamp(Math.floor(R_.prog / R_.r.len) + 1, 1, ev.laps || 1) : 1; if (lap > R_.lap && R_.lap > 0) { pop("LAP " + lap, fmtTime(clockMs()), "#8ff5e4"); beep(660, 0.2); } R_.lap = lap;
      if (ev.type === "knockout") { R_.cut = (R_.cut == null ? ev.every + 16 : R_.cut) - real; const live = R_.racers.filter((q) => !q.out); if (R_.cut <= 3 && Math.ceil(R_.cut) !== Math.ceil(R_.cut + real)) beep(520, 0.12); if (R_.cut <= 0) { R_.cut = ev.every; const last = live.slice().sort((a, b) => a.prog - b.prog)[0]; const rows = () => R_.racers.map((q) => `<div class="gb-kv">${q.c.name}<b>${q.out ? "Out" : "Still in"}</b></div>`).join(""); if (!last || R_.prog < last.prog) { finish(false, "knocked out", rows()); return; } last.out = true; last.prog = -1e6; last.c.wreck = 9; last.c.vy = 5; last.c.y = 0.06; last.c.tr = 6; boom(last.c.x, last.c.z, 0.5); pop(last.c.name.toUpperCase() + " IS OUT", live.length - 1 ? live.length - 1 + " left" : "", "#ff7a5c"); if (live.length === 1) { finish(true, "last one rolling", rows()); return; } } }
      guide(); if (ev.type === "drift" && R_.prog >= R_.total) { if (me.dScore) { R_.score = (R_.score || 0) + me.dScore; me.dScore = 0; } const sc = Math.round(R_.score || 0); finish(sc >= ev.target, num(sc) + " points", `<div class="gb-kv">Drift score<b>${num(sc)}</b></div><div class="gb-kv">Target<b>${num(ev.target)}</b></div>`); return; }
      if (R_.prog >= R_.total) { const ms = clockMs(); if (ev.type === "trial") { const ok = ms <= ev.target * 1000; if (!save.ring || ms < save.ring) save.ring = Math.round(ms); finish(ok, fmtTime(ms), `<div class="gb-kv">Your lap<b>${fmtTime(ms)}</b></div><div class="gb-kv">Target<b>${fmtTime(ev.target * 1000)}</b></div>`, { ch: "ring_time", v: Math.round(ms) }); } else { const order = R_.racers.slice().sort((a, b) => (a.fin || 1e12) - (b.fin || 1e12) || b.prog - a.prog).map((q) => q.c.name); order.splice(pl - 1, 0, "You"); finish(pl === 1, ["", "1st", "2nd", "3rd", "4th"][pl] + " place", order.map((n, i) => `<div class="gb-kv">${i + 1}. ${n}<b>${n === "You" ? fmtTime(ms) : ""}</b></div>`).join("")); } } }
    function guide() { // holographic chevrons at the next two turns plus the line
      const r = race.r, out = []; const next = []; for (const t of r.turns) { const i = t.i != null ? t.i : (t.i = nearestIdx(r, t.x, t.z)); let d = r.pts[i].s - r.pts[race.idx].s; if (r.closed && d < -20) d += r.len; if (d > -14) next.push([d, t]); } next.sort((a, b) => a[0] - b[0]);
      for (const [, t] of next.slice(0, 2)) { const o = t.hw + 3.5; out.push({ x: t.x + Math.sin(t.h) * o, z: t.z + Math.cos(t.h) * o, y: 1.2, h: t.h + PI, sx: (t.d < 0 ? 1 : -1) * 15, sy: 3.4, c: [1, 0.42, 0.16] }); } chevrons.set(out);
      const f = r.closed ? r.pts[0] : r.pts[r.n - 2]; gates.set([{ x: f.x, z: f.z, h: f.h, sx: f.hw * 2, sy: 8, c: [0.45, 1, 0.85] }]); }
    function finish(won, title, rows, rec) {
      const ev = race.ev; race.done = true; if (clock) clock.pause(); let pay = 0, extra = ""; if (won) { job("win", 1); if (ev.type === "duel") { pay = ev.rival.cash; save.tier++; save.cash += pay; extra = `<div class="gb-kv">Ladder<b>${save.tier >= LADDER.length ? "You own Port Calder" : "Up to rank " + (LADDER.length - save.tier + 1)}</b></div>`; } else { const first = !save.wins[ev.id]; pay = Math.round(first ? ev.cash : ev.cash * 0.4); save.wins[ev.id] = 1; save.cash += pay; } } else { pay = Math.round((ev.cash || 2000) * 0.12); save.cash += pay; }
      persist(); ctx.platform[won ? "complete" : "fail"]({ event: ev.id, won }); sting(won ? "win" : "fail"); haptic(won ? "success" : "warning"); chevrons.set([]); gates.set([]); const e2 = race; ctx.timeout(() => { if (race === e2 && won && ev.type === "duel") spoils(ev.rival, () => showResult(ev.rival.n + " beaten", ev.name + ", " + title, rows + `<div class="gb-kv">Payout<b>+${money(pay)}</b></div>` + extra, rec, true, ev)); else if (race === e2) showResult(won ? (ev.type === "duel" ? ev.rival.n + " beaten" : "You won") : "Beaten", ev.name + ", " + title, rows + `<div class="gb-kv">Payout<b>+${money(pay)}</b></div>` + extra, rec, true, ev); }, 1300); }
    function clearField() { for (const c of cars.slice()) if (c !== me) drop(c); for (const p of parkSpots) { p.c = null; p.t = -99; } parkT = 0; if (boards.im) { boards.forEach((b, i) => { b.down = false; boards.im.setMatrixAt(i, place(b.x, 0, b.z, b.h, 1, 1, 1)); }); boards.im.instanceMatrix.needsUpdate = true; } chase.on = false; spikes.length = 0; barriers.length = 0; heli.on = false; U.uSpot.value.w = 0; race = null; take = null; chevrons.set([]); gates.set([]); pops.length = 0; ticker.t = 0; slowmo = 0; energy.focusOn = false; combo = 0; chase.blockAt = null; }
    function roam(teleport) {
      ctx.platform.start({ mode: "roam" }); if (teleport) { clearField(); putMe(home.x, home.z, home.h, 14); } mode = "roam"; paused = false; race = null; hideUI(); setTraffic(16, 2); setMusic("roam"); showMarkers(); if (!save.taught) teach = 0.01; }
    const evOpen = (ev) => ev.lv <= save.tier + 1;
    function showMarkers() { columns.set(EVENTS.filter(evOpen).map((ev) => { const s = evStart(ev); return { x: s.x, z: s.z, sy: 46, c: TYPE[ev.type][1].map((v) => v * (save.wins[ev.id] ? 0.35 : 1)) }; })); }
    const boards = [], traps = [], parkSpots = [];
    { const q = mulberry(77), use = edges.filter((e) => e.kind < 2 && e.len > 90); let guard = 0;
      while (boards.length < 20 && guard++ < 400) { const e = use[Math.floor(q() * use.length)], sd = q() < 0.5 ? -1 : 1, k = 6 + Math.floor(q() * (e.len / 34 - 1)), s = Math.min(e.len - 20, (k % Math.max(1, Math.floor(e.len / 34))) * 34 + (sd > 0 ? 9 : 26)), p = edgeAt(e, s), o = (e.hw + e.sw * 0.52) * sd, b = { x: p.x - Math.cos(p.h) * o, z: p.z + Math.sin(p.h) * o, h: p.h, id: boards.length }; if (s < 20 || boards.some((w) => hyp(w.x - b.x, w.z - b.z) < 150) || wreckSpots.some((w) => hyp(w.x - b.x, w.z - b.z) < 30)) continue; boards.push(b); }
      const W3 = [0.92, 0.90, 0.84, 0.05], O = [1, 0.40, 0.06, 0.25], K = [0.05, 0.05, 0.06, 0], g = new Geo().box(-1, 0.6, 0, 0.12, 1.2, 0.12, K).box(1, 0.6, 0, 0.12, 1.2, 0.12, K).box(0, 2, 0, 3, 1.8, 0.10, O).box(0, 2, 0, 2.7, 1.5, 0.13, W3); for (const x of [-0.8, 0, 0.8]) g.box(x, 2, 0, 0.42, 1.0, 0.16, O, 0, 0);
      boards.im = inst(g.build(), 20); boards.forEach((b, i) => boards.im.setMatrixAt(i, place(b.x, 0, b.z, b.h, 1, 1, 1)));
      const big = edges.filter((e) => e.kind !== 3 && e.len > 170); for (let i = 0; i < 60 && traps.length < 9; i++) { const e = big[Math.floor(q() * big.length)]; const p = edgeAt(e, e.len * 0.5); if (traps.some((t) => hyp(t.x - p.x, t.z - p.z) < 330)) continue; const k = e.kind === 2 ? 1.18 : 1; traps.push({ x: p.x, z: p.z, h: p.h, hw: e.hw, e, id: traps.length, at: [150, 190, 230].map((v) => Math.round((v * k) / 5) * 5), f: 0 }); }
      const tg = new Geo(), C = [0.20, 0.21, 0.23, 0]; tg.box(-0.5, 3.3, 0, 0.02, 6.6, 0.32, C).box(0.5, 3.3, 0, 0.02, 6.6, 0.32, C).box(0, 6.5, 0, 1.02, 0.32, 0.32, C).box(0, 6.1, 0, 0.16, 0.9, 0.1, [0.02, 0.16, 0.34, 0.3]).box(0, 6.1, 0, 0.14, 0.14, 0.13, [1, 1, 1, 1.4]); for (const x of [-0.25, 0.25]) tg.box(x, 6.0, 0.05, 0.022, 0.4, 0.75, [0.9, 0.62, 0.05, 0.2]); const tm = inst(tg.build(), traps.length); traps.forEach((t, i) => tm.setMatrixAt(i, place(t.x, 0, t.z, t.h, (t.hw + 1.2) * 2, 1, 1)));
      const M = ["sedan", "wagon", "sedan", "moth", "van", "wagon", "sedan", "kestrel"]; for (const e of edges) if (e.kind < 2) for (const sd of [-1, 1]) for (let s = e.trimA + 12; s < e.len - e.trimB - 12; s += 7.5 + q() * 2) { if (q() < 0.52) continue; const m = (s - (sd > 0 ? 0 : 17)) / 34, nl = Math.abs(m - Math.round(m)) * 34; if (nl < 3.6) continue; const p = edgeAt(e, s), o = (e.hw + 0.85) * sd, x = p.x - Math.cos(p.h) * o, z = p.z + Math.sin(p.h) * o; if (boards.some((b) => hyp(b.x - x, b.z - z) < 6) || wreckSpots.some((w) => hyp(w.x - x, w.z - z) < 13)) continue; parkSpots.push({ x, z, h: p.h + (sd > 0 ? 0 : PI) + (q() - 0.5) * 0.05, m: M[Math.floor(q() * 8)], col: TRAFFIC_COL[Math.floor(q() * TRAFFIC_COL.length)], c: null, t: -99 }); }
    }
    let parkT = 0;
    function parking(dt) { parkT -= dt; if (parkT > 0) return; parkT = 0.3; let n = 0; for (const p of parkSpots) { if (p.c) { const d = hyp(p.c.x - me.x, p.c.z - me.z); if (p.c.gone) p.c = null; else if (d > 250 || (d > 60 && (p.c.x - me.x) * Math.sin(me.h) + (p.c.z - me.z) * Math.cos(me.h) < 0)) { drop(p.c); p.c = null; } else n++; } }
      if (n >= 17) return; const L = []; for (const p of parkSpots) if (!p.c && simT - p.t > 40) { const dx = p.x - me.x, dz = p.z - me.z, d = hyp(dx, dz); if (d < 240 && dx * Math.sin(me.h) + dz * Math.cos(me.h) > Math.min(90, simT < 1 ? 0 : 90)) L.push([d, p]); } L.sort((a, b) => a[0] - b[0]); for (const [, p] of L.slice(0, 17 - n)) { p.c = spawnCar(p.m, "parked", p.x, p.z, p.h, { v: 1, a: 1, g: 20, m: p.m === "van" ? 1.6 : 0.95 }, { col: p.col, brk: 1 }); p.t = simT; } }
    function streetGames() { // billboards and speed traps
      for (const b of boards) { if (b.down) continue; const dx = b.x - me.x, dz = b.z - me.z; if (dx * dx + dz * dz > 12 || me.y > 2.5) continue; const f = dx * Math.sin(b.h) + dz * Math.cos(b.h), l = dx * -Math.cos(b.h) + dz * Math.sin(b.h); if (Math.abs(l) < 2.3 && Math.abs(f) < 2.4) { b.down = true; boards.im.setMatrixAt(b.id, new THREE.Matrix4().makeScale(0, 0, 0)); boards.im.instanceMatrix.needsUpdate = true; debris.burst(b.x, 1.7, b.z, 26, me.vx * 0.7, me.vz * 0.7, 0xff7a1a); hitSound(0.6); haptic("medium"); shake = Math.max(shake, 0.3); const nw = !(save.bb & (1 << b.id)); save.bb |= 1 << b.id; let n = 0; for (let i = 0; i < boards.length; i++) if (save.bb & (1 << i)) n++; if (nw) { save.cash += 600; if (n === boards.length) save.cash += 25000; persist(); } energy.boost = Math.min(1, energy.boost + 0.3); pop("BILLBOARD " + n + "/" + boards.length, nw ? (n === boards.length ? "Full set  +$25,000" : "+$600") : "", "#ffb03a"); if (chase.on) addBounty(400); job("smash", 1); } }
      for (const t of traps) { const dx = me.x - t.x, dz = me.z - t.z, near = dx * dx + dz * dz < 900, f = dx * Math.sin(t.h) + dz * Math.cos(t.h); if (near && t.f && Math.sign(f) !== Math.sign(t.f) && Math.abs(dx * -Math.cos(t.h) + dz * Math.sin(t.h)) < t.hw + 4) { const v = Math.round(hyp(me.vx, me.vz) * 3.6), st = t.at.filter((q) => v >= q).length, old = save.tr[t.id] || 0; for (let i = 0; i < 4; i++) glow.emit(t.x + (rnd() - 0.5) * 6, 6, t.z + (rnd() - 0.5) * 6, 0, 0, 0, 0.18, 7, 20, 1, 1, 1, 1); beep(1400, 0.06, 0.1); pop(v + " KM/H " + "\u2605".repeat(st) + "\u2606".repeat(3 - st), st > old ? "+" + money((st - old) * 900) : st < 3 ? "Next star at " + t.at[st] : "Trap maxed", "#ffe9a8"); if (st > old) { save.tr[t.id] = st; save.cash += (st - old) * 900; job("trap", st - old); persist(); } if (chase.on) addBounty(300 * st); } t.f = near ? f || 0.01 : 0; }
      if (me.vf > 30) { const v = me.vf * 3.6; for (const c of save.ct) if (c.k === "speed" && v >= c.n) { job("speed", Math.floor(v)); break; } } }
    const home = (() => { const e = edges.filter((q) => q.kind === 2)[3]; return lanePos(e, 1, e.len * 0.3, 2, {}); })();
    let teach = 0;

    // =====================================================================
    // 16. Menus
    // =====================================================================
    const screen = el("div", "gb-screen off"), pads = el("div", "gb-pads off"), promptBox = el("div", "gb-prompt off"), hint = el("div", "gb-hint off"), toastBox = el("div", "gb-hint off");
    let uiName = "", promptEv = null;
    function toast(s) { toastBox.textContent = s; toastBox.classList.remove("off"); toastBox.style.top = area().top + 90 + "px"; ctx.timeout(() => { if (toastBox.textContent === s) toastBox.classList.add("off"); }, 2600); }
    function hideUI() { screen.classList.add("off"); screen.innerHTML = ""; uiName = ""; pads.classList.remove("off"); promptEv = null; promptBox.classList.add("off"); }
    function show(name, html) { uiName = name; hint.classList.add("off"); toastBox.classList.add("off"); screen.innerHTML = html; screen.classList.remove("off"); pads.classList.add("off"); promptBox.classList.add("off"); releasePads(); }
    const ins = () => { const a = area(); return { t: a.top + 10, b: a.bottom + 8, l: a.left + 14, r: a.right + 14 }; };
    const purse = () => `<div class="gb-purse">${money(save.cash)}<small>${num(save.bounty)} bounty</small></div>`;
    function sheet(title, body, tall) { const i = ins(); return `<div class="gb-sheet" style="left:0;right:0;bottom:0;top:${tall ? i.t : Math.round(ctx.height * 0.38)}px;padding-bottom:${i.b}px"><div class="gb-head"><h2>${title}</h2><button class="gb-x" data-a="back">Back</button></div><div class="gb-list">${body}</div></div>`; }
    let menuCar = null, menuId = "moth", backTo = "menu";
    function showCar(id) { menuId = id; const o = save.cars[id], d = carDef(id); if (menuCar) drop(menuCar); menuCar = spawnCar(id, "show", home.x, home.z, home.h + 0.5, null, { col: o ? o.col : d.col, col2: 0xf4f0ff, liv: o ? o.liv : 0 }); }
    function toMenu() { clearField(); if (me) { drop(me); me = null; } mode = "menu"; paused = false; columns.set([]); showCar(save.cur); showMenu(); setMusic("menu"); if (snd) snd.eg.gain.value = 0; }
    function buyMe() { if (menuCar) { drop(menuCar); menuCar = null; } if (me) drop(me); const o = save.cars[save.cur]; me = spawnCar(save.cur, "me", home.x, home.z, home.h, specOf(save.cur, o.up, o.tn), { col: o.col, col2: 0xf4f0ff, liv: o.liv, canRev: true }); }
    const statRow = (n, v) => `<div class="gb-stat"><em>${n}</em><i><u style="width:${clamp(v * 100, 4, 100)}%"></u></i></div>`;
    function showMenu() {
      const i = ins(), d = carDef(menuId), own = save.cars[menuId], rv = LADDER[save.tier], s = specOf(menuId, own && own.up, own && own.tn), idx = CARS.indexOf(d), lock = !own && save.tier < d.tier; if (own) save.cur = menuId;
      show("menu", `<div class="gb-top" style="top:${i.t}px;left:${i.l}px;right:${i.r}px"><div class="gb-logo" style="font-size:44px">GRIDBURN</div>${purse()}</div>
        <div class="gb-panel" style="left:${i.l}px;right:${i.r}px;bottom:${i.b}px"><div class="gb-row" style="align-items:center"><button class="gb-btn" style="flex:none;width:54px;font-size:26px" data-a="car" data-k="${(idx + 5) % 6}" aria-label="Previous car">&#8249;</button><div class="gb-car"><b>${d.name}</b><span style="font-size:14px">${lock ? "Reach ladder rank " + (LADDER.length - d.tier + 1) : d.note}</span></div><button class="gb-btn" style="flex:none;width:54px;font-size:26px" data-a="car" data-k="${(idx + 1) % 6}" aria-label="Next car">&#8250;</button></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:3px 16px;padding:2px 4px 4px">${statRow("Speed", (s.v - 40) / 66)}${statRow("Launch", (s.a - 10) / 34)}${statRow("Grip", (s.g - 18) / 28)}${statRow("Mass", (s.m - 0.6) / 1.5)}</div>
        ${own ? `<button class="gb-btn hot" data-a="roam">Drive the city</button>` : `<button class="gb-btn hot" data-a="buy" ${lock || save.cash < d.price ? "disabled" : ""}>Buy for ${money(d.price)}</button>`}
        <div class="gb-row q"><button class="gb-btn" data-a="events">Events</button><button class="gb-btn" data-a="ladder">Ladder</button><button class="gb-btn" data-a="jobs">Jobs</button><button class="gb-btn" data-a="shop" ${own ? "" : "disabled"}>Garage</button></div>
        ${rv ? "" : `<div style="text-align:center;font-weight:800">You top the ladder. Every patrol car knows your plate.</div>`}</div>`); }
    function showEvents() { const L = EVENTS.slice().sort((a, b) => a.lv - b.lv); show("events", sheet("Events", L.map((ev) => { const open = evOpen(ev), t = TYPE[ev.type]; return `<button class="gb-item ${open ? "" : "dim"}" data-a="ev" data-k="${ev.id}" ${open ? "" : "disabled"}><i style="width:8px;height:34px;flex:none;background:rgb(${t[1].map((v) => Math.round(v * 255)).join(",")})"></i><div><b>${ev.name}</b><span>${open ? t[0] + (ev.type === "knockout" ? ", last place drops out" : ev.laps ? ", " + ev.laps + " laps" : ev.type === "gate" ? ", " + ev.target + " km/h" : ev.type === "trial" ? ", under " + fmtTime(ev.target * 1000) : ev.type === "drift" ? ", " + num(ev.target) + " points" : ev.goal ? ", " + num(ev.goal) + " bounty" : "") : "Opens higher up the ladder"}</span></div><div class="r">${save.wins[ev.id] ? "Won" : money(ev.cash)}</div></button>`; }).join(""), true)); }
    function showLadder() { show("ladder", sheet("The ladder", LADDER.map((r, i) => ({ r, i })).reverse().map(({ r, i }) => { const beat = i < save.tier, now = i === save.tier, ok = now && winCount() >= r.wins && save.bounty >= r.bounty; return `<button class="gb-item ${now || beat ? "" : "dim"}" data-a="duel" data-k="${i}" ${ok ? "" : "disabled"}><div class="n">${LADDER.length - i}</div><div><b>${r.n}</b><span>${beat ? "Beaten" : now ? (ok ? r.line : `${Math.min(winCount(), r.wins)}/${r.wins} events won, ${num(Math.min(save.bounty, r.bounty))}/${num(r.bounty)} bounty`) : carDef(r.car).name}</span></div><div class="r">${ok ? "Race now" : beat ? "" : money(r.cash)}</div></button>`; }).join(""), true)); }
    function showJobs() { let b = 0, st = 0; for (let i = 0; i < boards.length; i++) if (save.bb & (1 << i)) b++; for (const v of Object.values(save.tr)) st += v; show("jobs", sheet("Jobs", save.ct.map((c) => `<div class="gb-item" style="display:block"><div style="display:flex;justify-content:space-between"><b>${jobText(c)}</b><b style="color:#8ff5e4">${money(jobPay())}</b></div><i style="display:block;height:6px;margin-top:9px;background:rgba(255,255,255,.14)"><u style="display:block;height:100%;width:${clamp((c.p / c.n) * 100, 0, 100)}%;background:#ff9a3c"></u></i><span>${num(Math.min(c.p, c.n))} of ${num(c.n)}</span></div>`).join("") + `<div style="padding:18px 0 4px;font-size:22px;font-weight:900;font-style:italic">Around the city</div><div class="gb-kv">Billboards smashed<b>${b}/${boards.length}</b></div><div class="gb-kv">Speed trap stars<b>${st}/${traps.length * 3}</b></div><div class="gb-kv">Jobs finished<b>${save.jobs}</b></div><div class="gb-kv">Biggest escape<b>${num(save.best)}</b></div>`, true)); }
    function redoShop() { const st = screen.querySelector(".gb-list").scrollTop; showShop(); screen.querySelector(".gb-list").scrollTop = st; }
    const heatCost = (o) => Math.round((o.ht || 0) * 800 / 100) * 100;
    const upCost = (id, l) => Math.round((1500 + carDef(id).price * 0.09) * (l + 1) / 100) * 100;
    function showShop() { const o = save.cars[save.cur]; show("shop", sheet(carDef(save.cur).name, `<div style="text-align:right;font-weight:800;font-size:18px">${money(save.cash)}</div>` + UPS.map((n, k) => { const l = o.up[k], c = upCost(save.cur, l); return `<button class="gb-item" data-a="up" data-k="${k}" ${l >= 4 || save.cash < c ? "disabled" : ""}><div><b>${n}</b><span>${"&#9632;".repeat(l)}${"&#9633;".repeat(4 - l)}</span></div><div class="r" style="${l < 4 && save.cash < c ? "color:#9d93bd" : ""}">${l >= 4 ? "Maxed" : money(c)}</div></button>`; }).join("") +
      [["Handling", "Drift", "Grip", 0], ["Gearing", "Launch", "Top speed", 1]].map(([n, a, b, i]) => { const v = (o.tn || [0, 0])[i]; return `<div class="gb-item"><div><b>${n}</b><span>${a} <span style="letter-spacing:3px;color:#ff9a3c">${[-2, -1, 0, 1, 2].map((q) => (q === v ? "&#9670;" : "&#9671;")).join("")}</span> ${b}</span></div><div class="r" style="display:flex;gap:6px"><button class="gb-x" style="min-width:46px;font-size:22px" data-a="tune" data-k="${i}-" aria-label="${n} toward ${a}">&#8722;</button><button class="gb-x" style="min-width:46px;font-size:22px" data-a="tune" data-k="${i}+" aria-label="${n} toward ${b}">+</button></div></div>`; }).join("") + `<div style="padding:14px 0 0;font-size:15px;color:#e4d9c8">${o.ht >= 1 ? `This car is known: chases start at alert ${1 + Math.floor(o.ht)}. Repaint for ${money(heatCost(o))} to lose the heat.` : "Paint. This car is clean."}</div>` +
      `<div style="display:flex;flex-wrap:wrap;gap:9px;padding:10px 0 6px">${PAINT.map((c, k) => `<button class="gb-sw ${o.col === c ? "on" : ""}" aria-label="Paint ${k + 1}" data-a="paint" data-k="${k}" style="background:#${c.toString(16).padStart(6, "0")}"></button>`).join("")}</div><div class="gb-row" style="padding-top:6px">${[["Plain", 0], ["Twin", 1], ["Slash", 2], ["Dip", 3], ["Shard", 5]].map(([n, k]) => `<button class="gb-btn ${o.liv === k ? "teal" : ""}" style="padding:0 4px;font-size:15px" data-a="liv" data-k="${k}">${n}</button>`).join("")}</div>`)); }
    function showPause() { if (paused || mode === "menu") return; paused = true; if (clock) clock.pause(); const i = ins(), on = (b) => (b ? "On" : "Off"); show("pause", `<div style="position:absolute;inset:0;background:rgba(8,6,20,.72)"></div><div class="gb-panel" style="left:${i.l + 20}px;right:${i.r + 20}px;top:50%;transform:translateY(-50%)"><div class="gb-logo" style="font-size:44px;text-align:center;padding-bottom:10px">PAUSED</div><button class="gb-btn hot" data-a="resume">Keep driving</button><div class="gb-row"><button class="gb-btn" data-a="set" data-k="music">Music ${on(settings.music)}</button><button class="gb-btn" data-a="set" data-k="sfx">Sound ${on(settings.sfx)}</button></div><div class="gb-row"><button class="gb-btn" data-a="set" data-k="assist">Assist ${on(settings.assist)}</button><button class="gb-btn" data-a="set" data-k="arrows">Steer: ${settings.arrows ? "Arrows" : "Slide"}</button></div><button class="gb-btn" data-a="set" data-k="cine">Crash camera ${on(settings.cine)}</button>${race && !race.done ? `<button class="gb-btn" data-a="restart">Restart event</button>` : ""}<button class="gb-btn" data-a="quit">${chase.on ? "Give up and go to garage" : "Back to garage"}</button></div>`); if (snd) snd.out.gain.value = 0; }
    function resume() { paused = false; hideUI(); if (clock && race && race.state === "go" && !race.done) clock.start(); if (snd) snd.out.gain.value = settings.sfx ? 0.8 : 0; }
    let resultToken = 0;
    function showResult(title, sub, rows, rec, leave, ev) {
      const i = ins(), tk = ++resultToken; paused = true; show("result", `<div class="gb-sheet" style="left:0;right:0;bottom:0;padding-bottom:${i.b}px;max-height:${ctx.height - i.t}px"><div class="gb-res"><h1>${title}</h1><p>${sub}</p></div><div class="gb-list" style="flex:0 1 auto">${rows}${rec ? `<div id="gb-lb" style="padding-top:10px;font-size:15px;color:#c9bfb2">Checking the board</div>` : ""}</div><div class="gb-row" style="padding:6px 14px 0"><button class="gb-btn" data-a="quit">Garage</button>${ev && !(ev.type === "duel" && ev.rival !== LADDER[save.tier]) ? `<button class="gb-btn" data-a="again">Run it again</button>` : ""}<button class="gb-btn hot" style="font-size:21px;flex:1.4;min-height:52px" data-a="${leave ? "roam" : "resume2"}">Drive on</button></div></div>`);
      if (snd) { snd.eg.gain.value = 0; snd.sg.gain.value = 0; for (const k of ["wind", "tyre", "jet", "rotor"]) snd[k].g.gain.value = 0; } setMusic("roam"); lastEv = ev || lastEv;
      if (rec && rec.v > 0) (async () => { const slot = () => (tk === resultToken ? screen.querySelector("#gb-lb") : null); try { const ch = ctx.memory.record(rec.ch); await ch.submit(rec.v, { label: rec.ch === "ring_time" ? fmtTime(rec.v) : num(rec.v) }); const b = await ch.leaderboard({ scope: "global", period: "all_time", limit: 3 }), n = slot(); if (!n) return; n.textContent = "";
          for (const r of (b.rows || []).slice(0, 3)) { const u = r.username || r.displayName || (r.user && (r.user.username || r.user.handle)) || "Driver", k = document.createElement("div"); k.className = "gb-kv"; k.textContent = r.rank + ". " + u; const v = document.createElement("b"); v.textContent = r.displayLabel || (rec.ch === "ring_time" ? fmtTime(r.value) : num(r.value)); k.appendChild(v); n.appendChild(k); }
          const y = document.createElement("div"); y.style.paddingTop = "7px"; y.textContent = b.viewerRank ? "Your best is ranked " + b.viewerRank.rank + (b.totalRanked ? " of " + b.totalRanked : "") : "No world rank yet"; n.appendChild(y); } catch (e) { const n = slot(); if (n) n.textContent = "Leaderboard unavailable right now"; } })(); }
    let lastEv = null, spoil = null;
    function spoils(rv, next) { paused = true; const own = save.cars[rv.car], cu = save.cars[save.cur], i = ins(); spoil = { rv, next }; show("result", `<div class="gb-sheet" style="left:0;right:0;bottom:0;padding-bottom:${i.b}px"><div class="gb-res"><h1>Take your prize</h1><p>${rv.n} pays up. Pick one.</p></div><div class="gb-list"><button class="gb-item" data-a="spoil" data-k="0"><div><b>${own ? "Strip the " + carDef(rv.car).name : "Take the " + carDef(rv.car).name}</b><span>${own ? "Sell it for " + money(carDef(rv.car).price * 0.5 + 4000) : "Their car, their paint, yours now"}</span></div></button><button class="gb-item" data-a="spoil" data-k="1"><div><b>Fit their parts</b><span>${cu.up.every((v) => v >= 4) ? "Fully upgraded. Take cash instead" : "Two free upgrade levels on your " + carDef(save.cur).name}</span></div></button><button class="gb-item" data-a="spoil" data-k="2"><div><b>Burn the file</b><span>Wipes the heat off every car, plus ${money(rv.cash * 0.5)}</span></div></button></div></div>`); }
    const acts = {
      car: (k) => { showCar(CARS[+k].id); showMenu(); }, back: () => { if (uiName === "shop") showCar(save.cur); showMenu(); }, events: showEvents, ladder: showLadder, shop: showShop,
      buy: () => { const d = carDef(menuId); if (save.cash < d.price || save.cars[d.id]) return; save.cash -= d.price; save.cars[d.id] = { up: [0, 0, 0, 0], col: d.col, liv: 0 }; save.cur = d.id; persist(); sting("powerup"); haptic("success"); showCar(d.id); showMenu(); },
      roam: () => { const t = mode === "menu" || !me; if (t) buyMe(); roam(true); }, resume2: () => { paused = false; roam(false); }, resume,
      ev: (k) => { buyMe(); startEvent(EVENTS.find((e) => e.id === k)); }, duel: (k) => { buyMe(); duel(+k); },
      up: (k) => { const o = save.cars[save.cur], c = upCost(save.cur, o.up[+k]); if (o.up[+k] >= 4 || save.cash < c) return; save.cash -= c; o.up[+k]++; persist(); sting("coin"); haptic("light"); const st = screen.querySelector(".gb-list").scrollTop; showShop(); screen.querySelector(".gb-list").scrollTop = st; },
      paint: (k) => { const o = save.cars[save.cur], c = heatCost(o); if (o.col === PAINT[+k]) return; o.col = PAINT[+k]; if (c && save.cash >= c) { save.cash -= c; o.ht = 0; toast("New paint. The patrol has lost your description"); } persist(); showCar(save.cur); redoShop(); }, liv: (k) => { save.cars[save.cur].liv = +k; persist(); showCar(save.cur); redoShop(); },
      set: (k) => { settings[k] = !settings[k]; saveSettings(); if (k === "arrows") layout(); if (k === "music") { const m = musicMode; musicMode = ""; setMusic(m || "roam"); } paused = false; showPause(); }, restart: () => { const e = race.ev; paused = false; startEvent(e); }, again: () => { paused = false; startEvent(lastEv); }, quit: () => { paused = false; if (chase.on) { save.cash = Math.max(0, save.cash - 500); persist(); } if (snd) snd.out.gain.value = settings.sfx ? 0.8 : 0; toMenu(); },
      spoil: (k) => { const q = spoil; if (!q) return; spoil = null; const rv = q.rv; if (k === "0") { if (save.cars[rv.car]) save.cash += carDef(rv.car).price * 0.5 + 4000; else save.cars[rv.car] = { up: [1, 1, 0, 0], col: rv.col, liv: rv.liv }; } else if (k === "1") { const u = save.cars[save.cur].up; for (let n = 0; n < 2; n++) { const i = u.indexOf(Math.min(...u)); if (u[i] < 4) u[i]++; else save.cash += 5000; } } else { for (const c of Object.values(save.cars)) c.ht = 0; save.cash += rv.cash * 0.5; } save.cash = Math.round(save.cash); persist(); sting("powerup"); haptic("success"); q.next(); },
      jobs: () => showJobs(), tune: (k) => { const o = save.cars[save.cur]; o.tn = o.tn || [0, 0]; const i = +k[0]; o.tn[i] = clamp(o.tn[i] + (k[1] === "+" ? 1 : -1), -2, 2); persist(); redoShop(); },
      go: () => { if (promptEv && !chase.on) startEvent(promptEv); }, pause: showPause };
    function duel(k) { const r = LADDER[k], W3 = [[gn(2, 2), gn(4, 2), gn(4, 4), gn(2, 4)], [gn(0, 0), gn(3, 0), gn(3, 3), gn(0, 3)], [gn(3, 4), gn(6, 4), gn(6, 6), gn(3, 6)], [gn(1, 1), gn(6, 0), gn(6, 6), gn(1, 6)]][k % 4]; startEvent({ id: "d" + k, type: "duel", name: "Rank " + (LADDER.length - k), way: k % 2 ? W3.slice().reverse() : W3, closed: true, laps: k > 5 ? 3 : 2, rival: r, lv: k }); }
    ctx.listen(ui, "pointerdown", () => unlockAudio());
    ctx.listen(ui, "click", (e) => { const b = e.target.closest && e.target.closest("[data-a]"); if (!b || b.disabled) return; const f = acts[b.dataset.a]; if (f) { beep(520, 0.05, 0.05); f(b.dataset.k); } });

    // =====================================================================
    // 17. Touch pads and keys
    // =====================================================================
    const steerZone = el("div", "gb-steer", pads), track = el("div", "gb-track", steerZone, `<div class="gb-nub"></div>`), nub = track.firstChild;
    const pB = el("div", "gb-pad b", pads, "BOOST"), pK = el("div", "gb-pad", pads, "BRAKE"), pF = el("div", "gb-pad f", pads, "FOCUS"), pause = el("button", "gb-pause", pads, "II"); pause.dataset.a = "pause"; pause.setAttribute("aria-label", "Pause");
    let steerId = null, sx0 = 0; const TW = 158;
    const setSteer = (x) => { input.steer = clamp((x - sx0) / 46, -1, 1); nub.style.transform = `translateX(${input.steer * 50}px)`; };
    const arrowSteer = (x) => { const m = track.getAttribute("data-x") * 1; input.steer = x < m ? -1 : 1; nub.style.transform = `translateX(${input.steer * 46}px)`; };
    function releasePads() { steerId = null; input.steer = 0; nub.style.transform = ""; for (const [p, k] of [[pB, "boost"], [pK, "brake"], [pF, "focus"]]) { p.classList.remove("on"); input[k] = false; } }
    const cap = (n, e) => { try { n.setPointerCapture(e.pointerId); } catch (x) { /* synthetic pointer */ } };
    ctx.listen(steerZone, "pointerdown", (e) => { if (steerId != null) return; e.preventDefault(); steerId = e.pointerId; cap(steerZone, e); if (settings.arrows) { arrowSteer(e.clientX); return; } sx0 = clamp(e.clientX, TW / 2 + 6, ctx.width * 0.5); track.style.left = sx0 - TW / 2 + "px"; setSteer(e.clientX); ctx.platform.interact({ type: "steer" }); if (teach > 0 && teach < 1) teach = 1; });
    ctx.listen(steerZone, "pointermove", (e) => { if (e.pointerId === steerId) { if (settings.arrows) { arrowSteer(e.clientX); return; } const d = e.clientX - sx0; if (Math.abs(d) > 46) sx0 += d - Math.sign(d) * 46; setSteer(e.clientX); } });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) ctx.listen(steerZone, t, (e) => { if (e.pointerId === steerId) { steerId = null; input.steer = 0; nub.style.transform = ""; } });
    for (const [p, k] of [[pB, "boost"], [pK, "brake"], [pF, "focus"]]) {
      ctx.listen(p, "pointerdown", (e) => { e.preventDefault(); cap(p, e); p.classList.add("on"); if (k === "focus") { toggleFocus(); } else input[k] = true; haptic("light"); if (k === "boost" && teach >= 1 && teach < 2) teach = 2; });
      for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) ctx.listen(p, t, () => { p.classList.remove("on"); if (k !== "focus") input[k] = false; }); }
    function toggleFocus() { if (energy.focusOn) energy.focusOn = false; else if (energy.focus > 0.2 && me && !paused) { energy.focusOn = true; beep(180, 0.35, 0.1); } }
    const keys = (v) => (e) => { const k = e.key.toLowerCase(); if (k === "arrowleft" || k === "a") input.keyL = v; else if (k === "arrowright" || k === "d") input.keyR = v; else if (k === "arrowdown" || k === "s" || k === " ") input.brake = !!v; else if (k === "shift" || k === "arrowup" || k === "w") input.boost = !!v; else if (k === "f" && v) toggleFocus(); else if ((k === "escape" || k === "p") && v) { if (uiName === "pause") resume(); else if (!uiName) showPause(); } else return; e.preventDefault(); };
    ctx.listen(window, "keydown", keys(1)); ctx.listen(window, "keyup", keys(0)); ctx.listen(ui, "contextmenu", (e) => e.preventDefault());
    const pos = {};
    function layout() {
      const a = area(), w = ctx.width, h = ctx.height, by = h - Math.max(a.bottom, 20) - 8; const put = (n, x, y, s) => { n.style.left = x + "px"; n.style.top = y + "px"; n.style.width = n.style.height = s + "px"; return { x: x + s / 2, y: y + s / 2, r: s / 2 }; };
      const r = w - a.right - 14; pos.boost = put(pB, r - 90, by - 90, 90); pos.brake = put(pK, r - 90 - 80, by - 72, 72); pos.focus = put(pF, r - 74, by - 90 - 72, 60); pause.style.right = a.right + 12 + "px"; pause.style.top = a.top + 8 + "px";
      Object.assign(steerZone.style, { left: "0px", top: h * 0.45 + "px", width: Math.min(w * 0.52, r - 176) + "px", height: by - h * 0.45 + 24 + "px" }); Object.assign(track.style, { left: a.left + 18 + "px", width: TW + "px", top: by - h * 0.45 - 52 + "px" });
      pos.speed = { x: a.left + 18, y: by - 84 }; track.setAttribute("data-x", a.left + 18 + TW / 2); track.classList.toggle("ar", !!settings.arrows); pos.map = { x: a.left + 12 + 46, y: a.top + 10 + 46, r: 46 }; pos.top = a.top + 10; pos.w = w; pos.h = h; promptBox.style.top = h * 0.30 + "px"; hint.style.top = h * 0.36 + "px"; if (uiName === "menu") showMenu(); }

    // =====================================================================
    // 18. HUD
    // =====================================================================
    const F = `"Avenir Next Condensed","Roboto Condensed","sans-serif-condensed","Arial Narrow",system-ui,sans-serif`;
    const T_ = (s, x, y, sz, col, al, w, it) => { hud.font = `${it ? "italic " : ""}${w || 800} ${sz}px ${F}`; hud.textAlign = al || "left"; hud.lineWidth = Math.max(2, sz * 0.14); hud.strokeStyle = "rgba(8,5,20,.6)"; hud.lineJoin = "round"; hud.strokeText(s, x, y); hud.fillStyle = col || "#ffffff"; hud.fillText(s, x, y); };
    function arc(p, k, col, r, wd) { hud.lineWidth = wd || 5; hud.strokeStyle = "rgba(255,255,255,.16)"; hud.beginPath(); hud.arc(p.x, p.y, r, 0, TAU); hud.stroke(); if (k > 0.005) { hud.strokeStyle = col; hud.beginPath(); hud.arc(p.x, p.y, r, -PI / 2, -PI / 2 + TAU * clamp(k, 0, 1)); hud.stroke(); } }

    function drawHud(dt) {
      const want = Math.min(2, ctx.nativeDpr || 2), bw_ = Math.round(ctx.width * want), bh_ = Math.round(ctx.height * want); if (hudCanvas.width !== bw_ || hudCanvas.height !== bh_) { hudCanvas.width = bw_; hudCanvas.height = bh_; } hud.setTransform(want, 0, 0, want, 0, 0); hud.clearRect(0, 0, ctx.width, ctx.height); if (!me || mode === "menu" || uiName === "result" || uiName === "pause") return;
      const w = pos.w, m = pos.map; // minimap, heading up
      hud.save(); hud.beginPath(); hud.arc(m.x, m.y, m.r, 0, TAU); hud.fillStyle = chase.on ? (chase.seen ? "rgba(60,8,24,.72)" : "rgba(6,40,46,.72)") : "rgba(18,15,13,.60)"; hud.fill(); hud.clip(); hud.translate(m.x, m.y + 14); const sc = 0.17; hud.scale(-sc, -sc); hud.rotate(me.h); hud.translate(-me.x, -me.z); hud.lineCap = "round";
      for (const e of edges) { if (Math.min(hyp(e.a.x - me.x, e.a.z - me.z), hyp(e.b.x - me.x, e.b.z - me.z)) > 620) continue; hud.lineWidth = e.kind === 2 ? 30 : e.kind === 1 ? 26 : e.kind === 3 ? 9 : 18; hud.strokeStyle = e.kind === 3 ? "rgba(143,245,228,.55)" : "rgba(255,244,226,.62)"; hud.beginPath(); for (let i = 0; i < e.pts.length; i += 2) { const p = e.pts[i]; if (i) hud.lineTo(p.x, p.z); else hud.moveTo(p.x, p.z); } hud.lineTo(e.b.x, e.b.z); hud.stroke(); }
      if (race && race.r) { const r = race.r; hud.lineWidth = 22; hud.strokeStyle = "#ff6a3c"; hud.beginPath(); for (let k = 0; k < 64; k += 2) { let i = race.idx + k; if (r.closed) i %= r.n; else if (i >= r.n) break; const p = r.pts[i]; if (k) hud.lineTo(p.x, p.z); else hud.moveTo(p.x, p.z); } hud.stroke(); }
      const dot = (x, z, c, s) => { hud.fillStyle = c; hud.beginPath(); hud.arc(x, z, s, 0, TAU); hud.fill(); };
      for (const s of wreckSpots) if (s.ready) dot(s.x, s.z, "#ffb03a", 17); if (mode === "roam" && !chase.on) for (const ev of EVENTS) if (evOpen(ev)) { const s = evStart(ev); dot(s.x, s.z, `rgb(${TYPE[ev.type][1].map((v) => Math.round(v * 255)).join(",")})`, 24); }
      for (const b of boards) if (!(save.bb & (1 << b.id))) dot(b.x, b.z, "#ff8a2a", 12); for (const t of traps) if ((save.tr[t.id] || 0) < 3) dot(t.x, t.z, "#ffffff", 13);
      for (const c of cars) { if (c.kind === "cop" && c.wreck <= 0) dot(c.x, c.z, c.siren && Math.floor(simT * 5) % 2 ? "#ff3d5e" : "#4d8dff", 24); else if (c.kind === "racer") dot(c.x, c.z, "#ffe04a", 24); } if (heli.on) dot(heli.x, heli.z, "#ffffff", 28); hud.restore();
      hud.fillStyle = "#ffffff"; hud.beginPath(); hud.moveTo(m.x, m.y + 5); hud.lineTo(m.x + 6, m.y + 21); hud.lineTo(m.x, m.y + 17); hud.lineTo(m.x - 6, m.y + 21); hud.fill(); hud.lineWidth = 2; hud.strokeStyle = "rgba(255,255,255,.4)"; hud.beginPath(); hud.arc(m.x, m.y, m.r, 0, TAU); hud.stroke();
      const lx = m.x + m.r + 14; let ty = pos.top + 26;
      if (chase.on) {
        for (let i = 0; i < 5; i++) { hud.fillStyle = i < chase.heat ? (Math.floor(simT * 4 + i) % 2 && chase.seen ? "#ff3d5e" : "#ff7a8e") : "rgba(255,255,255,.2)"; hud.beginPath(); const x = lx + i * 19; hud.moveTo(x + 4, ty - 15); hud.lineTo(x + 17, ty - 15); hud.lineTo(x + 13, ty - 1); hud.lineTo(x, ty - 1); hud.fill(); }
        T_(num(chase.bounty), lx, ty + 28, 30, "#ffffff", "left", 900, 1); T_(combo > 1 ? "bounty x" + chaseMul().toFixed(2) : "bounty", lx, ty + 45, 13, "#ffb199");
        const wide = w > pos.h, y = wide ? pos.top + 4 : m.y + m.r + 18, bw = wide ? w * 0.36 : w - 60, bx = (w - bw) / 2; hud.fillStyle = "rgba(10,7,26,.6)"; hud.fillRect(bx, y, bw, 9); if (chase.seen) { hud.fillStyle = "#ff3d5e"; hud.fillRect(bx, y, bw * clamp(chase.nab, 0, 1), 9); if (chase.nab > 0.05) T_("THEY'VE GOT YOU. MOVE!", w / 2, y + 30, 18, "#ff7a8e", "center", 900, 1); } else { hud.fillStyle = "#46e8d2"; hud.fillRect(bx, y, bw * clamp(chase.cool, 0, 1), 9); T_("HIDING", w / 2, y + 28, 16, "#8ff5e4", "center", 900, 1); }
      } else if (race && race.state !== "count" && !race.done) {
        if (race.r) { const n = race.racers.filter((q) => !q.out).length + 1; if (n > 1) { T_(String(race.place), lx, ty + 22, 48, race.place === 1 ? "#8ff5e4" : "#ffffff", "left", 900, 1); T_("/" + n, lx + 31, ty + 22, 22, "#e4d9c8"); } if (race.ev.type === "drift") { T_(num((race.score || 0) + (me.dScore || 0)), lx, ty + 14, 34, "#e2c8ff", "left", 900, 1); T_("of " + num(race.ev.target), lx, ty + 33, 15, "#e4d9c8"); } else if (race.ev.type === "knockout") { T_("OUT IN " + Math.max(0, Math.ceil(race.cut == null ? race.ev.every + 16 : race.cut)), lx + 66, ty + 8, 21, (race.cut || 99) < 8 && race.place > race.racers.filter((q) => !q.out).length ? "#ff5a3c" : "#ffffff", "left", 900, 1); } else T_(fmtTime(clockMs()), lx + (n > 1 ? 66 : 0), ty + 4, 21, "#ffffff"); if (race.ev.type !== "drift" && race.ev.type !== "knockout") T_(race.r.closed && (race.ev.laps || 1) > 1 ? "Lap " + Math.max(1, race.lap) + "/" + race.ev.laps : Math.round(clamp(race.prog / race.total, 0, 1) * 100) + "%", lx + (n > 1 ? 66 : 0), ty + 24, 16, "#e4d9c8"); if (race.wrong > 0.7) T_("WRONG WAY", w / 2, pos.h * 0.3, 34, "#ff5a78", "center", 900, 1); }
        else { T_(race.ev.target + " km/h", lx, ty + 14, 30, "#7fe6ff", "left", 900, 1); T_("to beat at the gate", lx, ty + 33, 14, "#e4d9c8"); }
      } else if (mode === "roam") { T_(street(), lx, ty, 19, "#ffffff"); T_(money(save.cash), lx, ty + 22, 16, "#8ff5e4"); }
      if (race && race.state === "count" && race.t < 3.05) T_(String(Math.ceil(race.t)), w / 2, pos.h * 0.36, 120, "#ffffff", "center", 900, 1);
      const p = pos.speed, kmh = Math.abs(Math.round(me.vf * 3.6)); hud.font = `italic 900 50px ${F}`; const nw = Math.max(62, hud.measureText(String(kmh)).width); T_(String(kmh), p.x, p.y, 50, "#ffffff", "left", 900, 1); T_("km/h", p.x + nw + 8, p.y, 14, "#e9dcc8", "left", 700); T_(me.vf < -0.5 ? "R" : String(gearNow), p.x + nw + 8, p.y - 18, 22, rpmNow > 0.93 ? "#ff5a3c" : "#ffb26b", "left", 900, 1);
      for (let i = 0; i < 16; i++) { const on = i / 16 < (0.12 + 0.88 * rpmNow), x = p.x + i * 9.6; hud.fillStyle = on ? (i > 13 ? "#ff3d3d" : i > 10 ? "#ff9a3c" : "#fff3dc") : "rgba(20,16,14,.42)"; hud.beginPath(); hud.moveTo(x + 3, p.y + 9); hud.lineTo(x + 10, p.y + 9); hud.lineTo(x + 7, p.y + 17); hud.lineTo(x, p.y + 17); hud.fill(); }
      arc(pos.boost, energy.boost, "#46e8d2", pos.boost.r + 1); arc(pos.focus, energy.focus, "#c79bff", pos.focus.r + 1, 4);
      const py0 = w > pos.h ? pos.top + 62 : Math.max(pos.h * 0.225, m.y + m.r + 78); let py = py0; for (let i = pops.length - 1; i >= 0; i--) { const q = pops[i]; q.t += dt; if (q.t > 1.9) { pops.splice(i, 1); continue; } const a = Math.min(1, (1.9 - q.t) * 3), s = 1 + Math.max(0, 0.16 - q.t) * 3.5; hud.globalAlpha = a; T_(q.s, w / 2, py, Math.min(27, (w * 1.5) / q.s.length) * s, q.col, "center", 900, 1); if (q.sub) T_(q.sub, w / 2, py + 21, 15, "#ffffff", "center", 700); hud.globalAlpha = 1; py += 47; }
      if (ticker.t > 0) { ticker.t -= dt; hud.globalAlpha = Math.min(1, ticker.t * 2); const s = ticker.s; hud.font = `600 14px ${F}`; const wd = Math.min(w - 24, hud.measureText(s).width + 24), y = py0 + 84; hud.fillStyle = "rgba(6,10,34,.72)"; hud.fillRect(w / 2 - wd / 2, y, wd, 24); hud.fillStyle = "#a9c6ff"; hud.textAlign = "center"; hud.fillText(s, w / 2, y + 17, w - 40); hud.globalAlpha = 1; }
    }

    // =====================================================================
    // 19. Player, camera, drawing cars
    // =====================================================================
    const cam = { h: 0, snap: true, x: 0, z: 0, y: 2, roll: 0, d: 6, kx: 0, kz: 0, lat: 0, orb: 0 }; let rpmNow = 0.3, gearNow = 1, take = null, takeT = 0;
    function player(dt, real) {
      const c = me, auto = race && race.state === "count" ? 0 : race && race.done ? 0 : 1; const key = input.keyR - input.keyL, st = key || input.steer; const tgt = Math.sign(st) * Math.pow(Math.abs(st), 1.25); c.steer = damp(c.steer, tgt, key || settings.arrows ? 7 : 18, dt); c.brk = auto ? (input.brake ? 1 : 0) : 1; if (race && race.state === "count") { c.vx = c.vz = 0; c.brk = 0; } c.thr = auto && !input.brake ? 1 : 0; c.curv = 0; c.hook = 1; if (race && race.done) c.brk = 0.35;
      c.boost = input.boost && energy.boost > 0.01 && auto && c.vf > 3 && c.y < 0.1; const tank = c.P.tank || 1; if (c.boost) { energy.boost = Math.max(0, energy.boost - dt / (3.4 * tank)); if (rnd() < 0.7) for (const s of c.S.pipes || [0]) glow.emit(c.x - Math.sin(c.h) * (c.S.L / 2 + 0.15) - Math.cos(c.h) * s, 0.34, c.z - Math.cos(c.h) * (c.S.L / 2 + 0.15) + Math.sin(c.h) * s, c.vx * 0.72, 0.2, c.vz * 0.72, 0.11, 0.62, -2, 0.25, 0.75, 1, 1.5); } else energy.boost = Math.min(1, energy.boost + dt * (0.016 + (c.drift > 0.5 && Math.abs(c.slip) > 4 ? 0.13 : 0) + (c.vf > c.P.v * 0.8 ? 0.02 : 0)) / tank);
      if (energy.focusOn) { energy.focus -= real / 4.5; if (energy.focus <= 0) { energy.focus = 0; energy.focusOn = false; } } else energy.focus = Math.min(1, energy.focus + real * 0.045);
      if (settings.assist && c.loc.e && c.y < 0.1 && Math.abs(c.vf) > 6) { // follow the road's bend, hold the lane, slow for corners that cannot be made
        const L = c.loc, onR = race && race.r && !race.done, free = 1 - Math.min(1, Math.abs(c.steer) * 1.6), fw = Math.cos(L.h - c.h) >= 0 ? 1 : -1; let rh, cv = 0;
        if (onR) { const R = race.r, at = (k) => R.pts[R.closed ? (race.idx + k) % R.n : Math.min(R.n - 1, race.idx + k)], k = Math.round(c.vf * 0.03 + 1), A = at(k), B = at(k + 1), ln = hyp(B.x - A.x, B.z - A.z) || 9; rh = A.h; cv = clamp(angDiff(B.h, A.h) / ln, -0.05, 0.05); let vlim = 200; for (let j = 0; j < Math.round(c.vf / 11) + 1; j++) vlim = Math.min(vlim, at(j).v * 1.22 + j * 5); if (c.vf > vlim && !c.boost && c.drift < 0.3) { c.thr = 0; c.brk = Math.max(c.brk, clamp((c.vf - vlim) * 0.06, 0.05, 0.55)); }
          if (Math.sign(c.steer) === -Math.sign(cv) && Math.abs(cv) > 0.006) c.hook = 1.3; if (Math.abs(angDiff(rh, c.h)) > 1.2) rh = null; }
        else { rh = L.h + (fw > 0 ? 0 : PI); const a = edgeAt(L.e, clamp(L.s + fw * 8, 0, L.e.len), lp1).h, b = edgeAt(L.e, clamp(L.s + fw * 22, 0, L.e.len), lp2).h; cv = clamp((angDiff(b, a) * 1) / 14, -0.03, 0.03); if (Math.abs(angDiff(rh, c.h)) > 0.6) { rh = null; cv = 0; } }
        c.curv = cv * (0.35 + 0.65 * free) * (1 - c.drift); if (rh != null) { const d = angDiff(rh, c.h), out = L.lat * fw, lim = L.e.hw - 1.6, over = Math.abs(out) - lim; c.h += d * dt * 2.6 * free * (1 - c.drift); if (over > 0 && c.steer * Math.sign(out) < 0.55) c.h += Math.sign(out) * Math.min(1, over * 0.6) * dt * 0.55; } }
      if (c.drift > 0.4 && Math.abs(c.slip) > 5) { c.dScore = (c.dScore || 0) + Math.abs(c.slip) * dt * 12; c.dT = 0.5; } else if (c.dScore) { c.dT -= dt; if (c.dT <= 0) { job("drift", Math.round(c.dScore)); if (race && race.ev.type === "drift" && !race.done) race.score = (race.score || 0) + c.dScore; if (c.dScore > 70) { reward("DRIFT " + num(c.dScore), c.dScore * 1.5, 0.05); if (c.dScore > 120 && c.vf > 15) { c.vx += Math.sin(c.h) * 5; c.vz += Math.cos(c.h) * 5; } } c.dScore = 0; } }
      // smoke and skid marks
      if ((Math.abs(c.slip) > 4.2 || (c.brk > 0.5 && c.vf > 16) || (c.thr && c.vf < 9 && c.vf > 1)) && c.y < 0.05) { for (const s of [0, 1]) { const o = (s ? 1 : -1) * (c.S.W / 2 - 0.15), x = c.x + Math.sin(c.h) * c.S.axR - Math.cos(c.h) * o, z = c.z + Math.cos(c.h) * c.S.axR + Math.sin(c.h) * o; skid.add(s, x, z, c.h, clamp(Math.abs(c.slip) * 0.055, 0.25, 0.6)); if (rnd() < 0.45) smoke.emit(x, 0.25, z, c.vx * 0.25 + (rnd() - 0.5), 0.8, c.vz * 0.25 + (rnd() - 0.5), 0.9, 0.7, 2.6, 0.80, 0.74, 0.68, 0.17); } } else { skid.lift(0); skid.lift(1); if (c.vf > 26 && rnd() < 0.5) { const o = rnd() < 0.5 ? 0.75 : -0.75; smoke.emit(c.x + Math.sin(c.h) * c.S.axR - Math.cos(c.h) * o, 0.2, c.z + Math.cos(c.h) * c.S.axR + Math.sin(c.h) * o, c.vx * 0.55, 1.1, c.vz * 0.55, 0.45, 0.4, 2.2, 0.62, 0.58, 0.54, 0.10); } }
      for (const o of cars) if (o.rail && !o.passed && o.kind === "traffic") { const dx = o.x - c.x, dz = o.z - c.z, f = dx * Math.sin(c.h) + dz * Math.cos(c.h), l = Math.abs(dx * -Math.cos(c.h) + dz * Math.sin(c.h)); if (Math.abs(f) < 2.5 && l < 3.1 && l > 1.7 && hyp(o.vx - c.vx, o.vz - c.vz) > 19) { o.passed = true; reward("NEAR MISS", 250, 0.07); } }
      if (chase.on === false && mode === "roam" && !race) { for (const o of cars) if (o.kind === "cop" && o.rail && hyp(o.x - c.x, o.z - c.z) < 42 && c.vf > 33) { startChase(1 + Math.min(2, Math.floor(save.tier / 3))); break; } }
      const ratio = clamp(Math.abs(c.vf) / (c.P.v * 1.05), 0, 1.15), g = [0, 0.13, 0.27, 0.43, 0.60, 0.79, 1.2]; let q = 1; while (q < 6 && ratio > g[q]) q++; if (q !== gearNow) { if (q > gearNow && c.thr) { c.ax -= 9; c.pitchV = (c.pitchV || 0) + 0.25; if (snd) { const t = snd.ac.currentTime; snd.eg.gain.setTargetAtTime(0.03, t, 0.01); } for (const s of c.S.pipes || []) for (let i = 0; i < 3; i++) glow.emit(c.x - Math.sin(c.h) * (c.S.L / 2 + 0.2) - Math.cos(c.h) * s, 0.33, c.z - Math.cos(c.h) * (c.S.L / 2 + 0.2) + Math.sin(c.h) * s, c.vx * 0.9, 0.3, c.vz * 0.9, 0.10, 0.34, 0.5, 1, 0.45, 0.12, 1.6); } gearNow = q; } rpmNow = damp(rpmNow, clamp(0.34 + 0.64 * ((ratio - g[q - 1]) / (g[q] - g[q - 1])), 0.2, 1), 12, dt); }
    function sounds() {
      if (!snd || paused || !me) return; const t = snd.ac.currentTime, set = (p, v, k) => p.setTargetAtTime(v, t, k || 0.05), sl = energy.focusOn || slowmo > 0 ? 0.6 : 1, f = (42 + rpmNow * 128) * sl; for (const o of snd.osc) set(o.o.frequency, f * o.m, 0.03); set(snd.lp.frequency, 260 + rpmNow * 1500 + (me.thr ? 700 : 0)); set(snd.eg.gain, me.thr ? 0.17 : 0.09); set(snd.wind.g.gain, Math.pow(clamp(me.vf / 90, 0, 1), 2) * 0.34); set(snd.wind.b.frequency, 500 + me.vf * 9); set(snd.tyre.g.gain, me.y < 0.1 ? clamp((Math.abs(me.slip) - 3.5) * 0.028, 0, 0.26) : 0); set(snd.jet.g.gain, me.boost ? 0.16 : 0, 0.08);
      let d = 1e9; for (const c of cars) if (c.kind === "cop" && c.siren && c.wreck <= 0) d = Math.min(d, hyp(c.x - me.x, c.z - me.z)); set(snd.sg.gain, chase.on ? clamp(0.10 - d * 0.0006, 0, 0.085) : 0, 0.1); set(snd.so.frequency, (chase.heat >= 3 && Math.floor(simT / 4) % 2 ? 760 + 330 * Math.abs(((simT * 3.4) % 2) - 1) : 820 + 380 * Math.sin(simT * 2.1)) * sl, 0.02); set(snd.rotor.g.gain, heli.on ? (0.3 + 0.3 * Math.sin(simT * 70)) * clamp(1 - hyp(heli.x - me.x, heli.z - me.z) / 200, 0, 1) : 0, 0.01); }
    // helicopter
    const heliM = (() => { const g = new THREE.Group(), B = [0.03, 0.05, 0.08, 0], T = [0.04, 0.5, 0.45, 0.4], b = new Geo(); b.add(new THREE.SphereGeometry(1.5, 14, 10).scale(0.85, 0.9, 1.6).translate(0, 0, 0.6), B); b.box(0, 0.35, -3.4, 0.4, 0.45, 5.2, B).box(0, 1.1, -5.7, 0.12, 1.6, 0.9, T).box(0, -0.1, 0.6, 2.62, 0.22, 3, T).box(0, 1.55, 0.4, 0.3, 0.5, 0.3, B); for (const s of [-0.95, 0.95]) b.box(s, -1.75, 0.5, 0.1, 0.1, 3.8, B); b.box(0, -1.35, 1.5, 0.45, 0.4, 0.45, [1, 1, 1, 9]);
      g.add(new THREE.Mesh(b.build(), propMat)); const r = new THREE.Mesh(new Geo().box(0, 1.85, 0.4, 0.3, 0.04, 11, B).box(0, 1.85, 0.4, 11, 0.04, 0.3, B).build(), propMat); g.add(r); scene.add(g); g.visible = false;
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 1, 1, 24, 1, true).translate(0, -0.5, 0), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexShader: "varying float vY; void main(){ vY=-position.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }", fragmentShader: "varying float vY; void main(){ gl_FragColor=vec4(vec3(.55,.66,.85)*.11*(1.-vY*.75),1.); }" })); cone.frustumCulled = false; cone.renderOrder = 29; cone.visible = false; scene.add(cone); return { g, r, cone }; })();
    const roadCopMesh = holo(new THREE.BoxGeometry(5, 0.9, 0.2).translate(0, 0.65, 0), "float s=step(.5,fract((vU.x*6.+vU.y*.8))); gl_FragColor=vec4(mix(vec3(.5,.06,.03),vec3(.7),s),1.);", 14), spikeMesh = holo(new THREE.BoxGeometry(5, 0.14, 0.5).translate(0, 0.08, 0), "float s=step(.5,fract(vU.x*22.)); gl_FragColor=vec4(mix(vec3(.9,.25,.02),vec3(2.4,1.2,.2),s*(.6+.4*sin(uTime*9.))),1.);", 8);
    for (const h of [roadCopMesh, spikeMesh]) h.im.material.blending = THREE.NormalBlending;
    const qH = new THREE.Quaternion(), wq = new THREE.Quaternion(), mCar = new THREE.Matrix4();
    function drawCars() {
      for (const k in carSets) carSets[k].n = 0; let sh = 0, cops = 0; const W4 = carSets.wheel, cx = camera.position.x, cz = camera.position.z; for (const v of U.uCops.value) v.z = 0;
      const list = cars.slice().sort((a, b) => hyp(a.x - cx, a.z - cz) - hyp(b.x - cx, b.z - cz));
      for (const c of list) { const d = hyp(c.x - cx, c.z - cz); if (d > 640) break; const s = carSets[c.model]; if (s.n >= s.cap) continue; const i = s.n++, S = c.S;
        const tm = c.tum || 0, hy = c.y + (tm ? 0.62 * (1 - Math.cos(tm)) + 0.25 * Math.abs(Math.sin(tm)) : 0); Q4.setFromEuler(E3.set(tm || c.y > 0.2 ? c.pitch : 0, c.h, tm, "YXZ")); mCar.compose(V3.set(c.x, hy, c.z), Q4, S3.set(1, 1, 1)); Q4.setFromEuler(E3.set(c.pitch, c.h, c.roll + tm, "YXZ")); M4.compose(V3.set(c.x, hy + (c.hv || 0), c.z), Q4, S3.set(1, 1, 1)); s.im.setMatrixAt(i, M4); s.im.setColorAt(i, tmpC.setHex(c.col)); s.state.setXYZW(i, c.brk > 0.2 ? 1 : 0, c.siren ? 0.7 + ((c.off * 7) % 3) / 10 : 0, c.liv, c.dmg); tmpC.setHex(c.col2 || 0xffffff); s.col2.setXYZ(i, tmpC.r, tmpC.g, tmpC.b);
        if (sh < 60) shadowSet.setMatrixAt(sh++, place(c.x, 0.015, c.z, c.h, (S.W + 0.9) * (1 + c.y * 0.12), 1, (S.L + 0.9) * (1 + c.y * 0.1)));
        if (d < 260) for (const z of [S.axF, S.axR]) for (const e of [-1, 1]) { if (W4.n >= W4.cap) break; const j = W4.n++; qH.setFromAxisAngle(UP, (z > 0 ? clamp(-c.steer * 0.40 + (c.drift || 0) * clamp(-(c.slip || 0) * 0.05, -0.5, 0.5), -0.6, 0.6) : 0) + (e < 0 ? PI : 0)); wq.setFromAxisAngle(V3.set(1, 0, 0), c.spin * e); qH.multiply(wq); M4.compose(V3.set(e * (S.W / 2 - 0.13), S.R, z), qH, S3.set(0.25, S.R, S.R)); M4.premultiply(mCar); W4.im.setMatrixAt(j, M4); W4.im.setColorAt(j, tmpC.setHex(0xffffff)); W4.state.setXYZW(j, c.brk > 0.5 && c.vf > 12 ? 1 : 0, 0, 0, 0); }
        if (c.siren && cops < 4 && c.wreck <= 0) U.uCops.value[cops++].set(c.x, c.z, 0.9, c.off % 1); }
      for (const k in carSets) { const s = carSets[k]; s.im.count = s.n; s.im.instanceMatrix.needsUpdate = true; if (s.im.instanceColor) s.im.instanceColor.needsUpdate = true; s.state.needsUpdate = true; s.col2.needsUpdate = true; } shadowSet.count = sh; shadowSet.instanceMatrix.needsUpdate = true;
      const H = me || menuCar; if (H) U.uHeadP.value.set(H.x + Math.sin(H.h) * 2.1, H.z + Math.cos(H.h) * 2.1, H.h, H.y > 1 ? 0.4 : 1);
      roadCopMesh.set(barriers.map((b) => ({ x: b.x, z: b.z, h: b.h, y: b.fly ? b.fly.y : 0, c: [1, 1, 1] }))); spikeMesh.set(spikes.filter((s) => !s.hit).map((s) => ({ x: s.x, z: s.z, h: s.h, c: [1, 1, 1] })));
      heliM.g.visible = heliM.cone.visible = heli.on; if (heli.on && me) { heliM.g.position.set(heli.x, 30 + Math.sin(simT) * 1.5, heli.z); const v = hyp(heli.vx, heli.vz); heliM.g.rotation.set(clamp(v * 0.006, 0, 0.35), Math.atan2(heli.vx, heli.vz), 0, "YXZ"); heliM.r.rotation.y = simT * 26; const lx = lerp(heli.x, me.x, 0.8), lz = lerp(heli.z, me.z, 0.8), near = hyp(heli.x - me.x, heli.z - me.z) < 90; U.uSpot.value.set(lx, lz, 9, near ? 1 : 0); heliM.cone.visible = near; if (near) { const dx = lx - heli.x, dz = lz - heli.z, L = hyp(dx, 29, dz); heliM.cone.position.set(heli.x, 29, heli.z); heliM.cone.scale.set(9, L, 9); heliM.cone.quaternion.setFromUnitVectors(V3.set(0, -1, 0), S3.set(dx / L, -29 / L, dz / L)); } } else U.uSpot.value.w = 0; }
    const look = new THREE.Vector3(); let menuA = 0.6;
    function moveCamera(dt) {
      if (mode === "menu" || !me) { menuA += dt * 0.16; const low = uiName === "shop" ? 2.35 : 0.55, w = ctx.width / ctx.height, r = w < 0.8 ? 10.4 : 6.6; camera.position.set(home.x + Math.sin(menuA) * r, 1.35 + 0.35 * Math.sin(menuA * 0.7), home.z + Math.cos(menuA) * r); look.set(home.x, 0.5 - low * (w < 0.8 ? 1.0 : 0.3), home.z); camera.up.set(0, 1, 0); camera.lookAt(look); camera.fov = w < 0.8 ? 56 : 42; camera.updateProjectionMatrix(); return; }
      const c = me, asp = ctx.width / ctx.height, tall = asp < 0.8; camera.up.set(0, 1, 0);
      if (take) { take.t -= dt; const q = take.c; if (take.t <= 0 || q.gone) { take = null; cam.snap = true; } else { const a = Math.atan2(c.vx, c.vz) + 0.9; camera.position.set(q.x - Math.sin(a) * 9, 1.1 + (1.15 - take.t) * 1.2, q.z - Math.cos(a) * 9); { const L = locate(camera.position.x, camera.position.z, {}); if (L.depth < 0.6) { const l = hyp(L.px - camera.position.x, L.pz - camera.position.z) || 1; camera.position.x += ((L.px - camera.position.x) / l) * (0.6 - L.depth); camera.position.z += ((L.pz - camera.position.z) / l) * (0.6 - L.depth); } } look.set(q.x, 0.9 + q.y * 0.6, q.z); camera.lookAt(look); camera.fov = tall ? 62 : 42; camera.updateProjectionMatrix(); return; } }
      if (uiName === "result" || (race && race.done)) { cam.orb += dt; const a = c.h + 2.5 + cam.orb * 0.28, d = tall ? 7.6 : 6.2; camera.position.set(c.x + Math.sin(a) * d, 1.15 + 0.25 * Math.sin(cam.orb * 0.5), c.z + Math.cos(a) * d); look.set(c.x, tall ? -0.9 : 0.4, c.z); camera.lookAt(look); camera.fov = tall ? 58 : 44; camera.updateProjectionMatrix(); cam.snap = true; return; } cam.orb = 0;
      if (race && race.state === "count" && race.t > 0.35) { const k = sstep(0, 1, clamp((3.6 - race.t) / 3.1, 0, 1)), a = c.h + PI * lerp(0.28, 1, k), d = lerp(tall ? 7.4 : 5.4, 6, k); camera.position.set(c.x + Math.sin(a) * d, lerp(0.85, 1.75, k), c.z + Math.cos(a) * d); look.set(c.x + Math.sin(c.h) * 5 * k * k, lerp(tall ? -0.3 : 0.45, 0.55, k), c.z + Math.cos(c.h) * 5 * k * k); camera.lookAt(look); camera.fov = lerp(tall ? 56 : 42, tall ? 72 : 52, k); camera.updateProjectionMatrix(); cam.h = c.h; cam.d = 6; return; }
      const sp = clamp(c.vf / 90, 0, 1); let vh = hyp(c.vx, c.vz) > 4 && c.vf > 0 ? Math.atan2(c.vx, c.vz) : c.h; vh = c.h + clamp(angDiff(vh, c.h), -0.6, 0.6) * 0.85; if (cam.snap) { cam.h = c.h; cam.d = 6; cam.snap = false; cam.lat = 0; cam.y = 0; }
      cam.h += angDiff(vh, cam.h) * (1 - Math.exp(-(6.4 - sp * 1.6) * dt)); fovKick = damp(fovKick, c.boost ? 1 : 0, c.boost ? 5 : 2.5, dt); cam.d = damp(cam.d, 5.0 + sp * 0.8 + fovKick * 0.9 + clamp(c.ax * 0.018, -0.7, 0.5), 4.5, dt); cam.lat = damp(cam.lat, clamp(-c.w * 0.9, -0.8, 0.8), 3.2, dt); cam.y = damp(cam.y, c.y * 0.7, 6, dt);
      cam.kx = damp(cam.kx, 0, 7, dt); cam.kz = damp(cam.kz, 0, 7, dt); shake = Math.max(0, shake - dt * 1.9); const fx = Math.sin(cam.h), fz = Math.cos(cam.h), tm = simT * 31, s = shake * shake * 0.42 + sp * sp * 0.016 + fovKick * 0.018, jx = (Math.sin(tm * 1.3) + Math.sin(tm * 2.1 + 1)) * 0.5 * s, jy = (Math.sin(tm * 1.7 + 2) + Math.sin(tm * 2.7)) * 0.5 * s;
      let px = c.x - fx * cam.d - fz * -cam.lat * -1 * 0.6 + jx + cam.kx, pz = c.z - fz * cam.d + fx * -cam.lat * -1 * 0.6 - jx + cam.kz; camera.position.set(px, 1.66 - sp * 0.12 + cam.y + jy, pz);
      look.set(c.x + fx * 7 + -fz * cam.lat * 0.8, 0.52 + c.y * 0.75 + jy * 1.6, c.z + fz * 7 + fx * cam.lat * 0.8); cam.roll = damp(cam.roll, clamp(c.w * c.vf * 0.0014, -0.075, 0.075), 4, dt); camera.up.set(fz * Math.sin(cam.roll), Math.cos(cam.roll), -fx * Math.sin(cam.roll)); camera.lookAt(look); camera.fov = (tall ? 74 : 52) + sp * 15 + fovKick * 10 - (energy.focusOn ? 6 : 0); camera.updateProjectionMatrix(); }

    // =====================================================================
    // 20. Main loop
    // =====================================================================
    function simulate(dt, real) {
      simT += dt; const steps = dt > 1 / 70 ? 2 : 1, h = dt / steps;
      if (!race || race.state !== "count") floodT -= dt; if (chase.on && (floodT <= 0 || !D)) { floodT = 0.35; D = flood([[me.loc.e.a, me.loc.s], [me.loc.e.b, me.loc.e.len - me.loc.s]]); }
      player(dt, real); for (const c of cars) { if (c === me) continue; if (c.rail) railThink(c, dt); else if (c.kind === "cop" && c.wreck <= 0 && !c.fixed && chase.on && D) cityCop(c, dt); else if (c.kind === "cop" && c.wreck <= 0) { c.thr = 0; c.brk = 1; c.steer = 0; } }
      if (race && race.racers) for (const q of race.racers) { if (race.state === "count") { q.c.thr = 0; q.c.brk = 1; q.c.vx = q.c.vz = 0; } else racerThink(q, dt); }
      for (let k = 0; k < steps; k++) { for (const c of cars) if (!c.rail) { if (c.fixed) { locate(c.x, c.z, c.loc); continue; } stepCar(c, h); } for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) { const a = cars[i], b = cars[j]; if (a.rail && b.rail) continue; if (a.fixed && b.fixed) continue; if (a.kind === "parked" && b.kind === "parked") continue; collide(a, b); } }
      furniture(dt); parking(dt); streetGames(); if (chase.on) chaseStep(dt); if (race) raceStep(dt, real);
      for (const c of cars.slice()) { if (c.kind === "traffic") { const d = hyp(c.x - me.x, c.z - me.z), f = (c.x - me.x) * Math.sin(me.h) + (c.z - me.z) * Math.cos(me.h); if (d > 440 || (d > 170 && f < 0) || (!c.rail && c.wreck <= 0 && d > 60)) recycle(c); } else if (c.kind === "cop" && c.wreck <= 0 && c.siren === 0 && !c.rail && !chase.on) drop(c); else if (c.kind === "cop" && c.hp <= 0 && c.wreck <= 0) drop(c); else if (c.kind === "cop" && c.rail && hyp(c.x - me.x, c.z - me.z) > 480) recycle(c); }
      const F2 = mode === "roam" && !chase.on && !paused ? EVENTS.find((ev) => evOpen(ev) && hyp(evStart(ev).x - me.x, evStart(ev).z - me.z) < 22) : null; if (F2 !== promptEv) { promptEv = F2 || null; if (F2) { promptBox.innerHTML = `<button class="gb-btn hot" data-a="go">Start ${F2.name}</button>`; promptBox.classList.remove("off"); } else promptBox.classList.add("off"); }
      if (teach > 0 && mode === "roam" && !chase.on && !uiName) { const s = teach < 1 ? "Slide your left thumb to steer. The gas is automatic." : teach < 2 ? "Hold BOOST. Tap BRAKE in a turn to drift." : ""; if (teach >= 2) { teach += real; if (teach > 6) { teach = 0; save.taught = 1; persist(); } } const m = s || "Drive into a light column to race. Speed past a patrol car to start a chase."; if (hint.textContent !== m) hint.textContent = m; hint.classList.remove("off"); } else if (!hint.classList.contains("off")) hint.classList.add("off");
    }
    let acc = 0, accN = 0, settle = 0;
    function adapt(ms) { if (TEST && TEST.tier != null) return; settle += ms; if (settle < 2500 || ms > 250) return; acc += ms; accN++; if (accN < 75) return; const avg = acc / accN; acc = accN = 0; if (avg > 25 && tier > 0) { tier--; settle = 0; resize(); } else if (avg < 14 && tier < 3 && !adapt.top) { tier++; adapt.top = tier === 3; settle = 0; resize(); } else if (avg > 21 && tier === 3) { tier = 2; adapt.top = true; resize(); } }
    let broken = false;
    function frame(ms) {
      if (broken) return; try {
        const real = Math.min(0.05, Math.max(0.001, ms / 1000)); if (slowmo > 0) slowmo -= real; const ts = energy.focusOn ? 0.38 : slowmo > 0 ? 0.35 : 1, dt = real * ts; U.uTime.value = (U.uTime.value + dt) % 3600;
        if (me && !paused && mode !== "menu") { simulate(dt, race && race.state === "go" ? ms / 1000 : real); sounds(); } if (!paused || mode === "menu" || uiName === "result") { moveCamera(real); smoke.step(dt); glow.step(dt); debris.step(dt); drawCars(); }
        const g = gradeM.uniforms, sp = me && mode !== "menu" ? clamp((me.vf - 32) / 60, 0, 1) : 0; g.uBlur.value = damp(g.uBlur.value, sp * 0.075 + (me && me.boost ? 0.075 : 0), 6, real); g.uFoc.value = damp(g.uFoc.value, energy.focusOn ? 1 : 0, 8, real); g.uHurt.value = damp(g.uHurt.value, chase.on ? chase.nab * 0.8 : 0, 5, real); let cd = 99; if (chase.on && me) for (const c of cars) if (c.kind === "cop" && c.siren && c.wreck <= 0) cd = Math.min(cd, hyp(c.x - me.x, c.z - me.z)); const k = clamp((34 - cd) / 34, 0, 1) * 0.22, f = fractPulse(); g.uCopT.value.set(k * f, k * (1 - f));
        render(); drawHud(real); adapt(ms);
      } catch (e) { broken = true; fatal("frame", e); }
    }
    const fractPulse = () => ((simT * 3.2) % 1 > 0.5 ? 1 : 0);
    try {
      fillJobs(); mode = "menu"; showCar(save.cur); showMenu(); resize(); ctx.onResize(() => resize()); frame(16);
    } catch (e) { fatal("first frame", e); return; }
    loadBar.style.width = "100%"; ctx.onFrame(frame); loading.style.opacity = 0; ctx.timeout(() => loading.classList.add("off"), 650); hydrate();
    if (TEST) Object.defineProperties(TEST, Object.getOwnPropertyDescriptors({ get me() { return me; }, get race() { return race; }, get cars() { return cars; }, chase, save, energy, input, acts, EVENTS, LADDER, startEvent, startChase, roam, toMenu, duel, edges, nodes, blds, boxes, wreckSpots, ramps, trees, renderer, camera, locate, putMe, simulate, routeOf, heli, spikes, clearField, frame, hudCanvas, get mode() { return mode; }, get tier() { return tier; }, boards, traps, parkSpots, debris, wreckCop, job, spoils, showJobs }));
  }
};

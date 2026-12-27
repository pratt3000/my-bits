// Plethora Bit · docs and draft upload: https://agent.plethora.studio/v1/agent/start.md
// Short Fuse: a 2v2 bomb-defusal shooter. Raiders plant the charge at the dye yard, Wardens
// stop them. Up to four people in a room; bots fill the empty seats and it plays alone.
// Generated from short-fuse/dev/src in the my-bits repository; edit those and rebuild.
window.plethoraBit = {
  meta: { title: "Short Fuse", runtime: "plethora-bit@2" },

  async init(ctx) {
    "use strict";
    const BUILD_TAG = "sf-b1";
    const TEST = ctx.__test || null;
    const THREE = await ctx.importModule("three", "0.164.1");

    /* ================================================================ *
     * SMALL THINGS EVERYTHING USES
     * ================================================================ */
    const PI = Math.PI, TAU = PI * 2, DEG = PI / 180;
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const lerp = (a, b, t) => a + (b - a) * t;
    const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
    const sstep = (a, b, v) => smooth((v - a) / (b - a));
    const damp = (cur, target, rate, dt) => target + (cur - target) * Math.exp(-rate * dt);
    const approach = (cur, target, step) => (cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step));
    const wrapPi = (a) => { a = (a + PI) % TAU; if (a < 0) a += TAU; return a - PI; };
    const angDiff = (a, b) => wrapPi(b - a);
    const dampAngle = (cur, target, rate, dt) => cur + angDiff(cur, target) * (1 - Math.exp(-rate * dt));
    const hypot2 = (x, z) => Math.sqrt(x * x + z * z);
    const V3 = (x, y, z) => new THREE.Vector3(x || 0, y || 0, z || 0);
    const COL = (hex) => new THREE.Color(hex);
    const nowMs = () => performance.now();

    // Seeded generators: mulberry32 for streams of numbers, a hash for one-off lookups.
    function rng(seed) {
      let a = seed >>> 0;
      const f = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      f.range = (lo, hi) => lo + (hi - lo) * f();
      f.int = (n) => Math.floor(f() * n);
      f.pick = (arr) => arr[Math.floor(f() * arr.length)];
      f.sign = () => (f() < 0.5 ? -1 : 1);
      return f;
    }
    const hash2 = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    const strHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
    const rand = rng((Date.now() ^ 0x5f3759df) >>> 0);

    // A tiny event bus so the game, the HUD, the sound and the net layer do not call each other directly.
    const bus = (() => {
      const map = new Map();
      return {
        on(name, fn) { let l = map.get(name); if (!l) map.set(name, (l = [])); l.push(fn); },
        emit(name, a, b, c) { const l = map.get(name); if (l) for (let i = 0; i < l.length; i++) l[i](a, b, c); },
      };
    })();

    // Timers on the game clock (they pause with the game and die with the run).
    const after = (() => {
      const list = [];
      const f = (sec, fn) => { list.push({ t: sec, fn }); };
      f.step = (dt) => { for (let i = list.length - 1; i >= 0; i--) { const e = list[i]; e.t -= dt; if (e.t <= 0) { list.splice(i, 1); e.fn(); } } };
      f.clear = () => { list.length = 0; };
      return f;
    })();

    let disposed = false;
    ctx.onDestroy(() => { disposed = true; });
    const haptic = (kind) => { if (settings.haptics && ctx.capabilities && ctx.capabilities.haptics) { try { ctx.platform.haptic(kind); } catch (e) { /* not available here */ } } };

    // Device-local settings. Storage can be missing or refuse: the game never depends on it.
    const settings = { sens: 1, sound: true, haptics: true, autoFire: false, lefty: false, quality: 0, seenHints: 0 };
    function loadSettings() {
      try { const s = ctx.storage && ctx.storage.get("sf-settings"); if (s && typeof s === "object") for (const k of Object.keys(settings)) if (typeof s[k] === typeof settings[k]) settings[k] = s[k]; } catch (e) { /* keep defaults */ }
    }
    function saveSettings() { try { if (ctx.storage) ctx.storage.set("sf-settings", settings); } catch (e) { /* not saved */ } }
    loadSettings();

    // Creator knobs (plethora.json tuning), read once per match.
    const knob = (id, fallback) => { try { const v = ctx.tune && ctx.tune.get ? ctx.tune.get(id) : undefined; return v === undefined || v === null ? fallback : v; } catch (e) { return fallback; } };

    /* ================================================================ *
     * NUMBERS: weapons, money, timings
     * Speeds in m/s, angles in degrees, time in seconds, range in metres.
     * ================================================================ */
    const TEAM_R = 0, TEAM_W = 1;                       // Raiders attack, Wardens defend
    const TEAM_NAME = ["Raiders", "Wardens"], TEAM_ONE = ["Raider", "Warden"];
    const TEAM_HEX = ["#f2a03d", "#4f8fe8"];           // saffron, indigo
    const RULES = {
      freeze: 7, live: 80, planted: 35, end: 5, plantTime: 3.2, defuseTime: 8, defuseKit: 4,
      winRounds: 5, swapAfter: 4,
      startMoney: 800, maxMoney: 8000, winElim: 2750, winObjective: 3000, lossBase: 1800, lossStep: 500, lossMax: 2800,
      plantBonus: 300, plantLossBonus: 600, buyRadius: 9, buyGrace: 12,
    };
    // spray: degrees the view climbs for shot n (cumulative, [yaw, pitch]); the pattern is the
    // weapon's signature and is the same every time, so it can be learned.
    function sprayPattern(seed, n, up, side, settle) {
      const r = rng(seed), out = [[0, 0]];
      let x = 0, y = 0, dir = r.sign(), run = 0;
      for (let i = 1; i < n; i++) {
        const climb = i < settle ? up * (0.55 + 0.6 * (i / settle)) : up * 0.12 * (r() - 0.35);
        y += climb;
        if (i >= settle - 2) { if (run <= 0) { dir = -dir; run = 3 + r.int(4); } x += dir * side * (0.55 + r() * 0.6); run--; } else x += (r() - 0.5) * side * 0.5;
        out.push([x, y]);
      }
      return out;
    }
    const WEAPONS = {
      pistol: { name: "Sidearm", slot: 1, price: 0, dmg: 30, pen: 0.52, rpm: 400, auto: false, mag: 13, reserve: 39, reload: 2.2, speed: 6.1, range: 0.88, reward: 300,
        inacc: [0.22, 0.14, 4.2, 9], recoilUp: 1.5, recoilSide: 0.35, settle: 4, recover: 9, kick: 1.0, zoom: 0 },
      hammer: { name: "Hammer .50", slot: 1, price: 700, dmg: 53, pen: 0.93, rpm: 210, auto: false, mag: 7, reserve: 21, reload: 2.2, speed: 5.9, range: 0.84, reward: 300,
        inacc: [0.16, 0.12, 5.5, 12], recoilUp: 4.2, recoilSide: 0.9, settle: 3, recover: 5, kick: 2.2, zoom: 0 },
      wasp: { name: "Wasp", slot: 0, price: 1250, dmg: 26, pen: 0.6, rpm: 857, auto: true, mag: 30, reserve: 90, reload: 2.1, speed: 6.0, range: 0.86, reward: 600,
        inacc: [0.38, 0.3, 1.6, 6], recoilUp: 0.62, recoilSide: 0.42, settle: 9, recover: 10, kick: 0.6, zoom: 0 },
      kestrel: { name: "Kestrel", slot: 0, price: 2700, team: TEAM_R, dmg: 36, pen: 0.775, rpm: 600, auto: true, mag: 30, reserve: 90, reload: 2.5, speed: 5.4, range: 0.98, reward: 300,
        inacc: [0.1, 0.07, 4.6, 12], recoilUp: 1.15, recoilSide: 0.75, settle: 8, recover: 7, kick: 1.25, zoom: 0 },
      halberd: { name: "Halberd", slot: 0, price: 2900, team: TEAM_W, dmg: 33, pen: 0.7, rpm: 666, auto: true, mag: 30, reserve: 90, reload: 3.0, speed: 5.6, range: 0.97, reward: 300,
        inacc: [0.1, 0.07, 4.2, 11], recoilUp: 0.92, recoilSide: 0.55, settle: 9, recover: 8, kick: 1.0, zoom: 0 },
      longbow: { name: "Longbow", slot: 0, price: 4750, dmg: 115, pen: 0.975, rpm: 41, auto: false, mag: 5, reserve: 20, reload: 3.6, speed: 5.0, range: 0.99, reward: 100,
        inacc: [2.6, 2.2, 6, 14], recoilUp: 3.2, recoilSide: 0.4, settle: 1, recover: 4, kick: 3.0, zoom: 3.2, scopedInacc: 0.02, scopedSpeed: 2.6 },
    };
    const WEAPON_IDS = Object.keys(WEAPONS);
    WEAPON_IDS.forEach((id, i) => { const w = WEAPONS[id]; w.id = id; w.n = i; w.interval = 60 / w.rpm; w.spray = sprayPattern(1000 + i * 77, w.mag + 1, w.recoilUp, w.recoilSide, w.settle); });
    const GEAR = { vest: { name: "Vest", price: 650 }, helmet: { name: "Vest + Helmet", price: 1000 }, kit: { name: "Defuse kit", price: 400, team: TEAM_W } };
    const ZONE_MULT = [4, 1, 1.25, 0.75];              // head, chest and arms, stomach, legs
    const ZONE_HEAD = 0, ZONE_CHEST = 1, ZONE_GUT = 2, ZONE_LEG = 3;
    const BOT_NAMES = ["Vega", "Tariq", "Mira", "Oslo", "Juno", "Idris", "Lark", "Sable", "Remy", "Zadie", "Bram", "Noor"];

    // What one bullet does to one person. Returns health and armour lost.
    function damageFor(w, zone, dist, armor, helmet) {
      let d = w.dmg * Math.pow(w.range, dist / 12.7) * ZONE_MULT[zone];
      let arLoss = 0;
      const covered = zone === ZONE_HEAD ? helmet : zone !== ZONE_LEG && armor > 0;
      if (covered) { const through = d * w.pen; arLoss = Math.min(armor, (d - through) * 0.5); d = through; }
      return { hp: Math.max(1, Math.round(d)), ar: Math.round(arLoss) };
    }

    /* ================================================================ *
     * THE MAP, AS DATA
     * Pure JavaScript with no renderer in it: the game builds meshes from this and the
     * offline light baker (dev/bake) traces against the same triangles.
     *
     * The static world is a pile of axis-aligned boxes plus a few curved patches. Faces
     * that are buried in another box are clipped away, what is left is merged into quads,
     * T-junctions are stitched, and every surviving face gets a lightmap chart whose
     * texels sit on one world-aligned grid, so neighbouring charts light up without seams.
     *
     * x runs east, z runs south, y is up. Metres.
     * ================================================================ */
    function buildMapDef() {
      const LM = 512;                 // indirect lightmap atlas size the charts are laid out in
      const EPS = 1e-4;
      const boxes = [];               // { mat, a:[x0,y0,z0], b:[x1,y1,z1], col, aux, faces, lm, clip }
      const patches = [];             // curved geometry, emitted as is
      const colliders = [];           // { t: 0 box | 1 cylinder | 2 pit, ... , surf, stand, soft }
      const props = [];               // { type, x, y, z, ry, s, v } placed things the game builds itself
      const decals = [];
      const SURF = { stone: 0, plaster: 1, wood: 2, metal: 3, sand: 4, cloth: 5, water: 6, tile: 7 };

      // ---- authoring calls ----
      function box(mat, x0, y0, z0, x1, y1, z1, o) {
        o = o || {};
        if (x1 < x0) { const t = x0; x0 = x1; x1 = t; } if (y1 < y0) { const t = y0; y0 = y1; y1 = t; } if (z1 < z0) { const t = z0; z0 = z1; z1 = t; }
        const b = { mat, a: [x0, y0, z0], b: [x1, y1, z1], col: o.col || [1, 1, 1], aux: o.aux || [0, 0], faces: o.faces === undefined ? 63 : o.faces, lm: o.lm !== false, clip: o.clip !== false, cut: o.cut !== false };
        boxes.push(b);
        if (o.collide !== false) colliders.push({ t: 0, x0, y0, z0, x1, y1, z1, surf: SURF[o.surf || "stone"], stand: o.stand !== false, soft: !!o.soft, thin: !!o.thin });
        return b;
      }
      const solidOnly = (x0, y0, z0, x1, y1, z1, o) => { o = o || {}; colliders.push({ t: 0, x0: Math.min(x0, x1), y0: Math.min(y0, y1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), y1: Math.max(y0, y1), z1: Math.max(z0, z1), surf: SURF[o.surf || "stone"], stand: o.stand !== false, soft: !!o.soft, thin: !!o.thin, clipOnly: !!o.clipOnly }); };
      const prop = (type, x, y, z, ry, o) => { const p = Object.assign({ type, x, y, z, ry: ry || 0 }, o || {}); props.push(p); return p; };

      // ---- curved patches: fn(u, v) -> [x, y, z, nx, ny, nz], u and v in 0..1 ----
      function patch(mat, nu, nv, lenU, lenV, fn, o) {
        o = o || {};
        patches.push({ mat, nu, nv, lenU, lenV, fn, col: o.col || [1, 1, 1], aux: o.aux || [0, 0], lm: o.lm !== false, uvScale: o.uvScale || [lenU, lenV], flip: !!o.flip });
      }
      // A vertical cylinder wall (outside or inside), a flat ring and a disc.
      function tube(mat, cx, cz, r, y0, y1, o) {
        o = o || {}; const seg = o.seg || 24, inside = !!o.inside;
        patch(mat, seg, 1, TAU * r, y1 - y0, (u, v) => { const a = u * TAU * (inside ? -1 : 1); const c = Math.cos(a), s = Math.sin(a); const k = inside ? -1 : 1; return [cx + c * r, y0 + v * (y1 - y0), cz + s * r, c * k, 0, s * k]; }, Object.assign({ flip: true }, o));
      }
      function ring(mat, cx, cz, r0, r1, y, o) {
        o = o || {}; const seg = o.seg || 24;
        patch(mat, seg, 1, TAU * r1, r1 - r0, (u, v) => { const a = -u * TAU; const r = r0 + v * (r1 - r0); return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r, 0, 1, 0]; }, Object.assign({ flip: true }, o));
      }
      const TAU = Math.PI * 2;

      // ---- finalize: clip, merge, chart, stitch ----
      // Face f of a box: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z. Each face lives in a plane with
      // two in-plane axes (ua, va) chosen so that (u x v) points along the outward normal.
      const FACE = [
        { ax: 0, s: 1, ua: 2, va: 1, flipU: true },   // +x: u = -z, v = y
        { ax: 0, s: -1, ua: 2, va: 1, flipU: false }, // -x: u = z, v = y
        { ax: 1, s: 1, ua: 0, va: 2, flipU: false, flipV: true },  // +y: u = x, v = -z
        { ax: 1, s: -1, ua: 0, va: 2, flipU: false }, // -y: u = x, v = z
        { ax: 2, s: 1, ua: 0, va: 1, flipU: false },  // +z: u = x, v = y
        { ax: 2, s: -1, ua: 0, va: 1, flipU: true },  // -z: u = -x, v = y
      ];
      function subtract(rects, c) {
        const out = [];
        for (const r of rects) {
          if (c[0] >= r[2] - EPS || c[2] <= r[0] + EPS || c[1] >= r[3] - EPS || c[3] <= r[1] + EPS) { out.push(r); continue; }
          if (c[1] > r[1] + EPS) out.push([r[0], r[1], r[2], c[1]]);
          if (c[3] < r[3] - EPS) out.push([r[0], c[3], r[2], r[3]]);
          const y0 = Math.max(r[1], c[1]), y1 = Math.min(r[3], c[3]);
          if (c[0] > r[0] + EPS) out.push([r[0], y0, c[0], y1]);
          if (c[2] < r[2] - EPS) out.push([c[2], y0, r[2], y1]);
        }
        return out;
      }

      function finalize() {
        const faces = [];   // { mat, f, plane, rects:[[u0,v0,u1,v1]], col, aux, lm, chart }
        // Bucket boxes on a coarse grid so clipping does not compare every pair.
        const CELL = 8, grid = new Map();
        const key = (i, k) => i * 4096 + k;
        boxes.forEach((b, bi) => {
          for (let i = Math.floor(b.a[0] / CELL); i <= Math.floor(b.b[0] / CELL); i++) for (let k = Math.floor(b.a[2] / CELL); k <= Math.floor(b.b[2] / CELL); k++) { const q = key(i + 64, k + 64); let l = grid.get(q); if (!l) grid.set(q, (l = [])); l.push(bi); }
        });
        const near = (b) => { const s = new Set(); for (let i = Math.floor(b.a[0] / CELL); i <= Math.floor(b.b[0] / CELL); i++) for (let k = Math.floor(b.a[2] / CELL); k <= Math.floor(b.b[2] / CELL); k++) for (const j of grid.get(key(i + 64, k + 64)) || []) s.add(j); return s; };
        boxes.forEach((b, bi) => {
          const around = b.clip ? near(b) : null;
          for (let f = 0; f < 6; f++) {
            if (!(b.faces & (1 << f))) continue;
            const F = FACE[f];
            const plane = F.s > 0 ? b.b[F.ax] : b.a[F.ax];
            if (f === 3 && plane <= EPS) continue;            // resting on the ground
            if (f === 2 && plane >= 6 - EPS && !b.showTop) continue;   // roofs nobody can see
            let rects = [[b.a[F.ua], b.a[F.va], b.b[F.ua], b.b[F.va]]];
            if (around) for (const j of around) {
              if (j === bi) continue; const c = boxes[j]; if (!c.cut) continue;
              // c hides the part of this face it overlaps if it occupies the space just outside the plane.
              const covers = F.s > 0 ? (c.a[F.ax] <= plane + EPS && c.b[F.ax] > plane + EPS) : (c.b[F.ax] >= plane - EPS && c.a[F.ax] < plane - EPS);
              if (!covers) continue;
              rects = subtract(rects, [c.a[F.ua], c.a[F.va], c.b[F.ua], c.b[F.va]]);
              if (!rects.length) break;
            }
            if (rects.length) faces.push({ mat: b.mat, f, plane, rects, col: b.col, aux: b.aux, lm: b.lm });
          }
        });

        // Charts: one per face, covering the bounding rectangle of what survived.
        const charts = [];
        for (const fc of faces) {
          if (!fc.lm) continue;
          let u0 = 1e9, v0 = 1e9, u1 = -1e9, v1 = -1e9;
          for (const r of fc.rects) { u0 = Math.min(u0, r[0]); v0 = Math.min(v0, r[1]); u1 = Math.max(u1, r[2]); v1 = Math.max(v1, r[3]); }
          fc.chart = { u0, v0, u1, v1, kind: 0 }; charts.push(fc.chart);
        }
        for (const p of patches) if (p.lm) { p.chart = { kind: 1, lenU: p.lenU, lenV: p.lenV }; charts.push(p.chart); }
        // Find the densest world texel grid that still packs into the atlas.
        let D = 0;
        const sizeAt = (c, d) => c.kind === 0
          ? [Math.ceil(c.u1 * d - EPS) - Math.floor(c.u0 * d + EPS) + 1, Math.ceil(c.v1 * d - EPS) - Math.floor(c.v0 * d + EPS) + 1]
          : [Math.max(2, Math.ceil(c.lenU * d) + 1), Math.max(2, Math.ceil(c.lenV * d) + 1)];
        const tryPack = (d, commit) => {
          const items = charts.map(c => { const s = sizeAt(c, d); return { c, w: s[0], h: s[1] }; }).sort((p, q) => q.h - p.h || q.w - p.w);
          let x = 0, y = 0, rowH = 0;
          for (const it of items) {
            if (it.w > LM) return false;
            if (x + it.w > LM) { x = 0; y += rowH; rowH = 0; }
            if (y + it.h > LM) return false;
            if (commit) { it.c.x = x; it.c.y = y; it.c.w = it.w; it.c.h = it.h; }
            x += it.w; rowH = Math.max(rowH, it.h);
          }
          return true;
        };
        for (const d of [6, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1]) if (tryPack(d, false)) { D = d; tryPack(d, true); break; }
        if (!D) throw new Error("lightmap charts do not fit");

        // Emit geometry per material.
        const mats = {};
        const M = (name) => mats[name] || (mats[name] = { pos: [], nrm: [], uv: [], uv2: [], col: [], aux: [], idx: [], n: 0 });
        const quads = [];   // for the T-junction pass: { m, v:[i0,i1,i2,i3] }
        for (const fc of faces) {
          const F = FACE[fc.f], m = M(fc.mat), c = fc.chart;
          const nrm = [0, 0, 0]; nrm[F.ax] = F.s;
          const ku0 = c ? Math.floor(c.u0 * D + EPS) : 0, kv0 = c ? Math.floor(c.v0 * D + EPS) : 0;
          for (const r of fc.rects) {
            // Corners in (u, v), ordered so the triangle winding faces along the normal.
            let cs = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
            // (u axis) x (v axis) relative to the normal decides whether to reverse.
            const e = [0, 0, 0]; const U = [0, 0, 0], V = [0, 0, 0]; U[F.ua] = 1; V[F.va] = 1;
            e[0] = U[1] * V[2] - U[2] * V[1]; e[1] = U[2] * V[0] - U[0] * V[2]; e[2] = U[0] * V[1] - U[1] * V[0];
            if (e[F.ax] * F.s < 0) cs = [cs[0], cs[3], cs[2], cs[1]];
            const base = m.n;
            for (const [u, v] of cs) {
              const p = [0, 0, 0]; p[F.ax] = fc.plane; p[F.ua] = u; p[F.va] = v;
              m.pos.push(p[0], p[1], p[2]); m.nrm.push(nrm[0], nrm[1], nrm[2]);
              // Texture space in metres: walls run along the wall and up, floors use x and z.
              m.uv.push(F.ax === 1 ? p[0] : (F.ax === 0 ? p[2] : p[0]), F.ax === 1 ? p[2] : p[1]);
              if (c) m.uv2.push((c.x + (u * D - ku0) + 0.5) / LM, (c.y + (v * D - kv0) + 0.5) / LM); else m.uv2.push(0, 0);
              m.col.push(fc.col[0], fc.col[1], fc.col[2]); m.aux.push(fc.aux[0], fc.aux[1]);
              m.n++;
            }
            quads.push({ m, v: [base, base + 1, base + 2, base + 3] });
          }
        }
        // Stitch T-junctions: wherever another quad's corner lies on an edge, split the edge.
        (function stitch() {
          const lines = new Map();   // axis-aligned lines -> sorted coordinates of the vertices on them
          const q3 = (v) => Math.round(v * 1000);
          const lk = (ax, a, b) => ax + ":" + a + ":" + b;
          for (const q of quads) for (const i of q.v) {
            const x = q3(q.m.pos[i * 3]), y = q3(q.m.pos[i * 3 + 1]), z = q3(q.m.pos[i * 3 + 2]);
            for (const [ax, a, b, t] of [[0, y, z, x], [1, x, z, y], [2, x, y, z]]) { const k = lk(ax, a, b); let s = lines.get(k); if (!s) lines.set(k, (s = new Set())); s.add(t); }
          }
          const sorted = new Map();
          const along = (k) => { let a = sorted.get(k); if (!a) { a = [...lines.get(k)].sort((p, q) => p - q); sorted.set(k, a); } return a; };
          for (const q of quads) {
            const m = q.m, poly = [];
            for (let e = 0; e < 4; e++) {
              const i0 = q.v[e], i1 = q.v[(e + 1) % 4];
              poly.push(i0);
              const p0 = [m.pos[i0 * 3], m.pos[i0 * 3 + 1], m.pos[i0 * 3 + 2]], p1 = [m.pos[i1 * 3], m.pos[i1 * 3 + 1], m.pos[i1 * 3 + 2]];
              const ax = Math.abs(p1[0] - p0[0]) > EPS ? 0 : Math.abs(p1[1] - p0[1]) > EPS ? 1 : 2;
              const o1 = (ax + 1) % 3, o2 = (ax + 2) % 3;
              const a = ax === 0 ? q3(p0[1]) : q3(p0[0]), b = ax === 2 ? q3(p0[1]) : q3(p0[2]);
              void o1; void o2;
              const list = along(lk(ax, a, b));
              const t0 = q3(p0[ax]), t1 = q3(p1[ax]), lo = Math.min(t0, t1), hi = Math.max(t0, t1);
              const mids = list.filter(t => t > lo && t < hi);
              if (t1 < t0) mids.reverse();
              for (const t of mids) {
                const f = (t - t0) / (t1 - t0), ni = m.n++;
                for (let k = 0; k < 3; k++) { m.pos.push(p0[k] + (p1[k] - p0[k]) * f); m.nrm.push(m.nrm[i0 * 3 + k]); m.col.push(m.col[i0 * 3 + k]); }
                for (let k = 0; k < 2; k++) { m.uv.push(m.uv[i0 * 2 + k] + (m.uv[i1 * 2 + k] - m.uv[i0 * 2 + k]) * f); m.uv2.push(m.uv2[i0 * 2 + k] + (m.uv2[i1 * 2 + k] - m.uv2[i0 * 2 + k]) * f); m.aux.push(m.aux[i0 * 2 + k]); }
                poly.push(ni);
              }
            }
            if (poly.length === 4) m.idx.push(poly[0], poly[1], poly[2], poly[0], poly[2], poly[3]);
            else {
              // Fan from a new centre vertex so no triangle is degenerate.
              const ci = m.n++, n = poly.length, acc = { pos: [0, 0, 0], uv: [0, 0], uv2: [0, 0] };
              for (const i of q.v) { for (let k = 0; k < 3; k++) acc.pos[k] += m.pos[i * 3 + k] / 4; for (let k = 0; k < 2; k++) { acc.uv[k] += m.uv[i * 2 + k] / 4; acc.uv2[k] += m.uv2[i * 2 + k] / 4; } }
              const i0 = q.v[0];
              m.pos.push(acc.pos[0], acc.pos[1], acc.pos[2]); m.nrm.push(m.nrm[i0 * 3], m.nrm[i0 * 3 + 1], m.nrm[i0 * 3 + 2]); m.uv.push(acc.uv[0], acc.uv[1]); m.uv2.push(acc.uv2[0], acc.uv2[1]);
              m.col.push(m.col[i0 * 3], m.col[i0 * 3 + 1], m.col[i0 * 3 + 2]); m.aux.push(m.aux[i0 * 2], m.aux[i0 * 2 + 1]);
              for (let k = 0; k < n; k++) m.idx.push(ci, poly[k], poly[(k + 1) % n]);
            }
          }
        })();
        // Curved patches.
        for (const p of patches) {
          const m = M(p.mat), c = p.chart, base = m.n;
          for (let j = 0; j <= p.nv; j++) for (let i = 0; i <= p.nu; i++) {
            const u = i / p.nu, v = j / p.nv, r = p.fn(u, v);
            m.pos.push(r[0], r[1], r[2]); m.nrm.push(r[3], r[4], r[5]); m.uv.push(u * p.uvScale[0], v * p.uvScale[1]);
            if (c) m.uv2.push((c.x + 0.5 + u * (c.w - 1)) / LM, (c.y + 0.5 + v * (c.h - 1)) / LM); else m.uv2.push(0, 0);
            m.col.push(p.col[0], p.col[1], p.col[2]); m.aux.push(p.aux[0], p.aux[1]); m.n++;
          }
          const W = p.nu + 1;
          for (let j = 0; j < p.nv; j++) for (let i = 0; i < p.nu; i++) {
            const a = base + j * W + i, b = a + 1, d = a + W, e = d + 1;
            if (p.flip) m.idx.push(a, d, b, b, d, e); else m.idx.push(a, b, d, b, e, d);
          }
        }
        const geo = {};
        let tris = 0, verts = 0;
        for (const name of Object.keys(mats)) {
          const m = mats[name];
          geo[name] = { pos: new Float32Array(m.pos), nrm: new Float32Array(m.nrm), uv: new Float32Array(m.uv), uv2: new Float32Array(m.uv2), col: new Float32Array(m.col), aux: new Float32Array(m.aux), idx: new Uint32Array(m.idx) };
          tris += m.idx.length / 3; verts += m.n;
        }
        let used = 0; for (const c of charts) used += c.w * c.h;
        return { geo, tris, verts, lm: { size: LM, density: D, charts: charts.length, fill: used / (LM * LM) } };
      }

      /* ---------------------------------------------------------------- *
       * DYEWORKS
       * Raiders start in the south plaza. Three ways north: Long (the dyers' street,
       * east), the Store (the pigment warehouse, middle) and the Blue Alley with its steps
       * up to the Terrace (west). All three open onto the dye yard, where the charge goes.
       * Wardens start in the lane behind the yard.
       * ---------------------------------------------------------------- */
      const H = 7;                    // ordinary building height
      const WHITE = [1, 1, 1], OCHRE = [1.0, 0.86, 0.66], ROSE = [1.0, 0.8, 0.72], PALE = [0.96, 0.95, 0.9], SAND = [1.0, 0.92, 0.78];
      const mass = (x0, z0, x1, z1, h, col, o) => box((o && o.mat) || "plaster", x0, 0, z0, x1, h === undefined ? H : h, z1, Object.assign({ col: col || WHITE, surf: "plaster" }, o || {}));
      const lintel = (x0, y0, z0, x1, z1, h, col, o) => box((o && o.mat) || "plaster", x0, y0, z0, x1, h === undefined ? H : h, z1, Object.assign({ col: col || WHITE, surf: "plaster" }, o || {}));
      const floor = (mat, x0, z0, x1, z1, surf) => box(mat, x0, -0.5, z0, x1, 0, z1, { surf: surf || "stone", collide: false });
      const stairs = (mat, n, rise, fn, o) => { for (let i = 0; i < n; i++) { const r = fn(i); box(mat, r[0], 0, r[1], r[2], (i + 1) * rise, r[3], Object.assign({ surf: "stone", col: SAND, showTop: true }, o || {})); } };

      // Floors. Whatever stands on a floor hides that part of it.
      floor("paving", -19, 16, 25, 26);            // Plaza
      floor("paving", 18, -21, 25, 16);            // Long
      floor("yardstone", -8, -27, 16, -5);         // dye yard
      floor("paving", -19, -3, -13, 16);           // Blue Alley
      floor("tile", -4, -4, 14, 15, "tile");       // Store
      floor("paving", -12, 3, -5, 11);             // well court
      floor("paving", -25, -31, -8, -24);          // Warden lane
      floor("paving", 14, 3.5, 18, 6);             // the Cut
      floor("paving", 16, -14.5, 18, -10.5);       // under the Arch
      floor("tile", 2, -5, 6, -4, "tile"); floor("tile", 3.5, 15, 6.5, 16, "tile"); floor("tile", -5, 6, -4, 8.5, "tile");   // door sills
      floor("paving", -13, 6, -12, 8); floor("paving", -9, -26.6, -8, -24.4);

      // The edge of the world.
      mass(-20.5, 26, 26.5, 27.5, 5.2, SAND, { mat: "sandstone" });          // south town wall
      mass(-26.5, -3, -19, 27.5, H + 0.5, ROSE);                             // west of the Plaza and the Blue Alley
      mass(25, -22.5, 26.5, 27.5, H + 1, PALE);                              // east of Long and the Plaza
      mass(17, -22.5, 25, -21, H, OCHRE);                                    // Long's north end
      mass(-9, -28.5, 18, -27, H + 0.5, PALE);                               // north of the yard
      mass(-26.5, -32.5, -8, -31, H, OCHRE);                                 // north of the lane
      mass(-26.5, -32.5, -25, -3, H + 1, PALE);                              // west of the lane and the Terrace
      mass(-25, -9, -19, -3, H, ROSE);                                       // west of the Steps

      // The shop row between Long and the yard / the Store, pierced by the Arch and the Cut.
      mass(16, -27, 18, -14.5, H, OCHRE);
      mass(16, -10.5, 18, -5, H, OCHRE);
      lintel(16, 4.4, -14.5, 18, -10.5, H, OCHRE);                           // over the Arch
      mass(15, -5, 18, 3.5, H, OCHRE);
      mass(15, 6, 18, 16, H, PALE);
      lintel(14, 3.1, 3.5, 18, 6, H, PALE);                                  // over the Cut

      // The Store: one-metre walls, a door south, the loading door north, a side door west.
      mass(-5, 15, 3.5, 16, H, WHITE); mass(6.5, 15, 15, 16, H, WHITE); lintel(3.5, 3.2, 15, 6.5, 16, H, WHITE);
      mass(-5, -5, 2, -4, H, WHITE); mass(6, -5, 15, -4, H, WHITE); lintel(2, 3.6, -5, 6, -4, H, WHITE);
      mass(14, -4, 15, 3.5, H, WHITE); mass(14, 6, 15, 15, H, WHITE);
      mass(-5, -4, -4, 6, H, WHITE); mass(-5, 8.5, -4, 15, H, WHITE); lintel(-5, 2.6, 6, -4, 8.5, H, WHITE);
      box("plaster", -5, H - 0.6, -5, 15, H, 16, { col: WHITE, surf: "plaster", stand: false });   // roof slab; its underside is the ceiling
      for (const px of [1.5, 8.5]) for (const pz of [0.5, 5.5, 10.5]) box("sandstone", px - 0.3, 0, pz - 0.3, px + 0.3, H - 0.6, pz + 0.3, { surf: "stone", col: SAND });
      // Pigment shelving across the middle: it breaks the line from the Plaza door to the yard
      // and splits the Store into a west aisle and an east aisle.
      box("wood", 0.4, 0, 4.9, 9.6, 3.3, 6.1, { surf: "wood" });

      // Between the Blue Alley and the Store: buildings around the well court.
      mass(-13, 11, -5, 16, H, ROSE);
      mass(-13, -9, -5, 3, H + 0.5, PALE);                                   // also closes the yard's south-west corner
      mass(-8, -9, -5, -5, H + 0.5, PALE);
      mass(-13, 3, -12, 6, H, ROSE); mass(-13, 8, -12, 11, H, ROSE); lintel(-13, 2.6, 6, -12, 8, H, ROSE);

      // The Terrace: a three-metre block west of the yard. Steps come up from the Blue Alley
      // (south), from the Warden lane (north) and go down into the yard (east).
      box("sandstone", -25, 0, -24, -8, 3, -9, { surf: "stone", col: SAND, showTop: true });
      stairs("sandstone", 12, 0.25, (i) => [-19, -3 - (i + 1) * 0.5, -13, -3 - i * 0.5]);                       // Blue Alley steps
      stairs("sandstone", 12, 0.25, (i) => [-15 - (i + 1) * 0.5, -25.4, -15 - i * 0.5, -24]);                  // lane stairs, along the block's north face
      box("sandstone", -23, 0, -25.4, -21, 3, -24, { surf: "stone", col: SAND, showTop: true });               // their top landing
      box("sandstone", -8, 0, -22.6, -6.4, 3, -21, { surf: "stone", col: SAND, showTop: true });               // landing over the yard
      stairs("sandstone", 12, 0.25, (i) => [-8, -21 + (11 - i) * 0.6, -6.4, -21 + (12 - i) * 0.6]);            // yard stairs, falling south
      box("plaster", -8.4, 3, -21, -8, 4.05, -9, { col: WHITE, surf: "plaster", showTop: true });                // parapet over the yard
      box("plaster", -8.4, 3, -24, -8, 4.05, -22.6, { col: WHITE, surf: "plaster", showTop: true });

      // The Warden lane's east end and the back door into the yard.
      mass(-9, -31, -8, -26.6, H, PALE); mass(-9, -24.4, -8, -24, H, PALE); lintel(-9, 2.6, -26.6, -8, -24.4, H, PALE);

      // First cover, as plain blocks (replaced by proper props in the art pass).
      const crate = (x, z, s, h, y) => box("wood", x - s / 2, y || 0, z - s / 2, x + s / 2, (y || 0) + (h || s), z + s / 2, { surf: "wood", showTop: true });
      crate(13.6, -17.5, 1.3); crate(13.6, -16.1, 1.3); crate(13.6, -17.5, 1.1, 1.1, 1.3);          // by the Arch, yard side
      crate(11.2, -7.2, 1.3); crate(9.8, -7.0, 1.0);                                              // by the loading door
      crate(-2, -24.5, 1.3); crate(14.2, -24.8, 1.3); crate(14.2, -23.5, 1.0);                     // site corners
      crate(21.4, -18.6, 1.6, 1.3);                                                              // Long's dead end
      crate(24.1, 1.5, 1.3); crate(24.2, 2.9, 1.0);                                              // Long, east side
      crate(19.0, 9.5, 1.3);                                                                     // Long, by the Cut
      crate(11, 21, 1.5, 1.3); crate(12.5, 21.3, 1.0); crate(-12, 19.5, 1.3);                     // Plaza
      crate(4.2, 1.2, 1.3); crate(5.5, 1.0, 1.0); crate(-1.5, 10.5, 1.3); crate(11.8, 11.5, 1.3); crate(11.8, 12.8, 1.3); crate(11.8, 12.2, 1.1, 1.1, 1.3);   // Store
      crate(-14, 4.5, 1.1); crate(-18.2, 9.5, 1.3);                                              // Blue Alley
      crate(-14.5, -15.5, 1.3); crate(-22.5, -12, 1.3);                                          // Terrace
      crate(-19.5, -29.8, 1.3); crate(-11, -30.2, 1.3);                                          // lane

      // The vats: low stone rings with dye in them. Three rows of three, plus two by the wall.
      const VATS = [];
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) VATS.push([-1.5 + i * 3.6, -9.6 - k * 3.4, 1.35, (i * 3 + k) % 4]);
      for (const [vx, vz, vr, dye] of VATS) {
        tube("limestone", vx, vz, vr + 0.28, 0, 0.3, { seg: 20 });
        ring("limestone", vx, vz, vr, vr + 0.28, 0.3, { seg: 20 });
        tube("limestone", vx, vz, vr, 0.02, 0.3, { seg: 20, inside: true });
        colliders.push({ t: 1, x: vx, z: vz, r0: vr, r1: vr + 0.28, y0: 0, y1: 0.3, surf: SURF.stone, stand: true });
        colliders.push({ t: 2, x: vx, z: vz, r: vr, y: -0.15, surf: SURF.water });
        prop("dye", vx, 0.1, vz, 0, { r: vr, dye });
      }

      return Object.assign(finalize(), {
        colliders, props, decals, SURF,
        bounds: { x0: -27, z0: -33, x1: 27, z1: 28, y1: 9 },
        sun: [0.409, 0.669, 0.617],
        spawns: {
          R: [{ x: -3, z: 23.5, yaw: 0.25 }, { x: 0.5, z: 24.2, yaw: 0.1 }, { x: -6, z: 22.6, yaw: 0.4 }, { x: 3.5, z: 23, yaw: -0.2 }],
          W: [{ x: -15, z: -27.5, yaw: -1.9 }, { x: -17.5, z: -28.5, yaw: -1.7 }, { x: -12.5, z: -28.6, yaw: -2.1 }, { x: -20, z: -27.4, yaw: -1.6 }],
        },
        site: { x0: -1, z0: -26.5, x1: 13, z1: -18.5, y: 0 },
        zones: [
          { n: "Plaza", x0: -19, z0: 15, x1: 25, z1: 27 }, { n: "Long", x0: 18, z0: -21, x1: 25, z1: 15 }, { n: "Arch", x0: 15, z0: -15, x1: 19, z1: -9 },
          { n: "Store", x0: -4, z0: -4, x1: 14, z1: 15 }, { n: "Cut", x0: 14, z0: 3, x1: 18, z1: 7.5 }, { n: "Well Court", x0: -11, z0: 3, x1: -5, z1: 11 },
          { n: "Blue Alley", x0: -19, z0: -3, x1: -12, z1: 15 }, { n: "Steps", x0: -19, z0: -9, x1: -12, z1: -3 }, { n: "Terrace", x0: -25, z0: -23, x1: -9, z1: -4 },
          { n: "Lane", x0: -25, z0: -31, x1: -8, z1: -23 }, { n: "Site", x0: -1, z0: -27, x1: 13, z1: -18 }, { n: "Vats", x0: -4, z0: -18, x1: 12, z1: -6 }, { n: "Yard", x0: -9, z0: -27, x1: 16, z1: -5 },
        ],
      });
    }

    const MAP = buildMapDef();

    /* ================================================================ *
     * RENDERER
     * ================================================================ */
    const canvas = ctx.createCanvas({ layer: "background", touchAction: "none", input: "passthrough" });
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: false, powerPreference: "high-performance" });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.info.autoReset = false;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(82, 0.46, 0.06, 420);
    camera.rotation.order = "YXZ";
    scene.add(camera);
    const view = { w: 1, h: 1, scale: 1, baseFov: 82, fov: 82, portrait: true };
    function fovFor(aspect) { return aspect < 1 ? 82 : clamp(2 * Math.atan(Math.tan(50 * DEG) / aspect) / DEG, 50, 74); }
    function resize() {
      view.w = Math.max(1, ctx.width); view.h = Math.max(1, ctx.height); view.portrait = view.h >= view.w;
      const dpr = TEST && TEST.fixedRes ? 1 : Math.min(ctx.dpr || 1, 2) * view.scale;
      renderer.setPixelRatio(dpr);
      renderer.setSize(view.w, view.h, false);
      camera.aspect = view.w / view.h;
      view.baseFov = fovFor(camera.aspect);
      camera.fov = view.fov = view.baseFov;
      camera.updateProjectionMatrix();
      bus.emit("resize");
    }
    ctx.onDestroy(() => { renderer.dispose(); });

    /* ================================================================ *
     * THE WORLD, BUILT FROM THE MAP DATA
     * ================================================================ */
    const SUN_DIR = V3(MAP.sun[0], MAP.sun[1], MAP.sun[2]).normalize();
    const world = { meshes: {}, dyes: [] };
    const DYE_HEX = [0x1d3f8f, 0xd9a21b, 0xa3261f, 0xe6e0cf];        // indigo, saffron, madder, lime
    function buildWorld() {
      const MAT_HEX = { paving: 0xb5a384, yardstone: 0xc2b396, tile: 0x9c5c3a, sandstone: 0xcfb588, plaster: 0xe8e0cc, wood: 0x7d5a38, limestone: 0xd6d0bf };
      for (const name of Object.keys(MAP.geo)) {
        const g = MAP.geo[name], geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(g.nrm, 3));
        geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
        geo.setAttribute("uv1", new THREE.BufferAttribute(g.uv2, 2));
        geo.setAttribute("color", new THREE.BufferAttribute(g.col, 3));
        geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
        const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: MAT_HEX[name] || 0xcccccc, vertexColors: true }));
        mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
        scene.add(mesh); world.meshes[name] = mesh;
      }
      for (const p of MAP.props) if (p.type === "dye") {
        const m = new THREE.Mesh(new THREE.CircleGeometry(p.r, 24), new THREE.MeshLambertMaterial({ color: DYE_HEX[p.dye] }));
        m.rotation.x = -PI / 2; m.position.set(p.x, p.y, p.z); scene.add(m); world.dyes.push(m);
      }
      const under = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: 0x15120f }));
      under.rotation.x = -PI / 2; under.position.y = -0.52; scene.add(under);
      scene.background = COL(0x8fb7e6);
      const hemi = new THREE.HemisphereLight(0xbfd6ff, 0xb39a78, 1.1); scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xfff0d8, 2.6); sun.position.copy(SUN_DIR).multiplyScalar(60); scene.add(sun);
      world.hemi = hemi; world.sun = sun;
    }

    /* ================================================================ *
     * COLLISION
     * The walkable world is a height field with walls: boxes block you when they are too
     * tall to step onto, and whatever is low enough becomes the ground. Stairs are just
     * small boxes; the camera smooths the steps out.
     * ================================================================ */
    const BODY_R = 0.34, BODY_H = 1.8, BODY_H_CROUCH = 1.35, EYE_H = 1.62, EYE_H_CROUCH = 1.17, STEP_H = 0.46;
    const GRAVITY = 20, JUMP_V = 6.65;
    const BOXES = MAP.colliders.filter(c => c.t === 0), RINGS = MAP.colliders.filter(c => c.t === 1), PITS = MAP.colliders.filter(c => c.t === 2);
    const cgrid = (() => {
      const CELL = 4, x0 = MAP.bounds.x0 - 4, z0 = MAP.bounds.z0 - 4;
      const nx = Math.ceil((MAP.bounds.x1 - MAP.bounds.x0 + 8) / CELL), nz = Math.ceil((MAP.bounds.z1 - MAP.bounds.z0 + 8) / CELL);
      const cells = Array.from({ length: nx * nz }, () => []);
      BOXES.forEach((b, i) => {
        b.i = i;
        for (let ix = Math.max(0, Math.floor((b.x0 - x0) / CELL)); ix <= Math.min(nx - 1, Math.floor((b.x1 - x0) / CELL)); ix++)
          for (let iz = Math.max(0, Math.floor((b.z0 - z0) / CELL)); iz <= Math.min(nz - 1, Math.floor((b.z1 - z0) / CELL)); iz++) cells[iz * nx + ix].push(b);
      });
      const stamp = new Int32Array(BOXES.length); let tick = 0;
      const out = [];
      return function near(ax, az, bx, bz) {
        out.length = 0; tick++;
        const i0 = Math.max(0, Math.floor((ax - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((bx - x0) / CELL));
        const k0 = Math.max(0, Math.floor((az - z0) / CELL)), k1 = Math.min(nz - 1, Math.floor((bz - z0) / CELL));
        for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) { const c = cells[k * nx + i]; for (let j = 0; j < c.length; j++) { const b = c[j]; if (stamp[b.i] !== tick) { stamp[b.i] = tick; out.push(b); } } }
        return out;
      };
    })();

    // The ground under a footprint, never higher than a step above the feet.
    const _floor = { y: 0, surf: 0, wet: false };
    function floorAt(x, z, feet, r) {
      let y = 0, surf = MAP.SURF.stone, wet = false;
      for (let i = 0; i < PITS.length; i++) { const p = PITS[i], dx = x - p.x, dz = z - p.z; if (dx * dx + dz * dz < (p.r - r * 0.4) * (p.r - r * 0.4)) { y = p.y; surf = MAP.SURF.water; wet = true; } }
      const lim = feet + STEP_H;
      for (let i = 0; i < RINGS.length; i++) {
        const c = RINGS[i], d = Math.hypot(x - c.x, z - c.z);
        if (d > c.r0 - r * 0.7 && d < c.r1 + r * 0.7 && c.y1 <= lim && c.y1 > y) { y = c.y1; surf = c.surf; wet = false; }
      }
      const list = cgrid(x - r, z - r, x + r, z + r);
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b.stand && b.y1 <= lim && b.y1 > y && x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) { y = b.y1; surf = b.surf; wet = false; }
      }
      _floor.y = y; _floor.surf = surf; _floor.wet = wet;
      return _floor;
    }
    // Would a body standing at (x, z) with its feet at `feet` be inside a wall?
    function blockedAt(x, z, feet, h, r) {
      const list = cgrid(x - r, z - r, x + r, z + r), lo = feet + STEP_H, hi = feet + h;
      for (let i = 0; i < list.length; i++) { const b = list[i]; if (b.y1 > lo && b.y0 < hi && x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) return true; }
      return false;
    }
    // Slide a body by (dx, dz), one axis at a time, stopping flush against whatever blocks.
    function slideMove(e, dx, dz, h) {
      const r = BODY_R, lo = e.y + STEP_H, hi = e.y + h;
      let hit = 0;
      if (dx !== 0) {
        let nx = e.x + dx;
        const list = cgrid(Math.min(e.x, nx) - r, e.z - r, Math.max(e.x, nx) + r, e.z + r);
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          if (b.y1 <= lo || b.y0 >= hi || b.z0 >= e.z + r || b.z1 <= e.z - r) continue;
          if (dx > 0 && b.x0 >= e.x + r - 0.02 && b.x0 < nx + r) { nx = b.x0 - r - 0.001; hit |= 1; }
          else if (dx < 0 && b.x1 <= e.x - r + 0.02 && b.x1 > nx - r) { nx = b.x1 + r + 0.001; hit |= 1; }
        }
        e.x = nx;
      }
      if (dz !== 0) {
        let nz = e.z + dz;
        const list = cgrid(e.x - r, Math.min(e.z, nz) - r, e.x + r, Math.max(e.z, nz) + r);
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          if (b.y1 <= lo || b.y0 >= hi || b.x0 >= e.x + r || b.x1 <= e.x - r) continue;
          if (dz > 0 && b.z0 >= e.z + r - 0.02 && b.z0 < nz + r) { nz = b.z0 - r - 0.001; hit |= 2; }
          else if (dz < 0 && b.z1 <= e.z - r + 0.02 && b.z1 > nz - r) { nz = b.z1 + r + 0.001; hit |= 2; }
        }
        e.z = nz;
      }
      return hit;
    }
    // The lowest ceiling over a footprint, above `from`.
    function ceilingAt(x, z, from, r) {
      let c = 1e9;
      const list = cgrid(x - r, z - r, x + r, z + r);
      for (let i = 0; i < list.length; i++) { const b = list[i]; if (b.y0 >= from - 0.01 && b.y0 < c && x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) c = b.y0; }
      return c;
    }

    // Rays against the static world (boxes and the ground). Fills `hit` and returns the distance, or -1.
    const rayHit = { t: 0, nx: 0, ny: 0, nz: 0, surf: 0, thin: false, x: 0, y: 0, z: 0 };
    function rayWorld(ox, oy, oz, dx, dy, dz, maxT, skipThin) {
      let best = maxT, bn = -1, bs = 1, bb = null;
      const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
      for (let i = 0; i < BOXES.length; i++) {
        const b = BOXES[i];
        if (b.clipOnly || (skipThin && b.soft)) continue;
        let t0 = (b.x0 - ox) * ix, t1 = (b.x1 - ox) * ix, ax = 0, as = -1;
        if (t0 > t1) { const t = t0; t0 = t1; t1 = t; as = 1; }
        let lo = t0, hi = t1;
        t0 = (b.y0 - oy) * iy; t1 = (b.y1 - oy) * iy; let s2 = -1; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; s2 = 1; }
        if (t0 > lo) { lo = t0; ax = 1; as = s2; } if (t1 < hi) hi = t1;
        if (lo > hi) continue;
        t0 = (b.z0 - oz) * iz; t1 = (b.z1 - oz) * iz; s2 = -1; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; s2 = 1; }
        if (t0 > lo) { lo = t0; ax = 2; as = s2; } if (t1 < hi) hi = t1;
        if (lo > hi || hi < 0 || lo < 0 || lo >= best) continue;
        best = lo; bn = ax; bs = as; bb = b;
      }
      // The ground (and the bottoms of the vats).
      if (dy < 0) { const t = -oy * iy; if (t >= 0 && t < best) { best = t; bn = 1; bs = 1; bb = null; } }
      if (bn < 0) return -1;
      rayHit.t = best; rayHit.nx = bn === 0 ? bs : 0; rayHit.ny = bn === 1 ? bs : 0; rayHit.nz = bn === 2 ? bs : 0;
      rayHit.surf = bb ? bb.surf : MAP.SURF.stone; rayHit.thin = bb ? !!bb.thin : false;
      rayHit.x = ox + dx * best; rayHit.y = oy + dy * best; rayHit.z = oz + dz * best;
      if (!bb) for (let i = 0; i < PITS.length; i++) { const p = PITS[i]; if (Math.hypot(rayHit.x - p.x, rayHit.z - p.z) < p.r) rayHit.surf = MAP.SURF.water; }
      return best;
    }
    // Can a point see another point? (A little slack at the far end so a target is not hidden by its own cover's face.)
    function lineClear(ax, ay, az, bx, by, bz) {
      const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-4) return true;
      return rayWorld(ax, ay, az, dx / len || 1e-9, dy / len || 1e-9, dz / len || 1e-9, len - 0.05, true) < 0;
    }

    // One simulation tick of a body: horizontal slide, gravity, landing, stepping, head bumps.
    // wish: world-space velocity the body is asked to hold; returns true on the tick it lands.
    function stepBody(e, dt) {
      const h = e.crouch > 0.5 ? BODY_H_CROUCH : BODY_H;
      e.px = e.x; e.py = e.y; e.pz = e.z;
      const moved = slideMove(e, e.vx * dt, e.vz * dt, h);
      if (moved & 1) e.vx = 0; if (moved & 2) e.vz = 0;
      let landed = false;
      const f = floorAt(e.x, e.z, e.y, BODY_R * 0.85);
      if (e.ground) {
        if (f.y < e.y - STEP_H) { e.ground = false; }          // walked off an edge
        else { e.y = f.y; e.vy = 0; }
      }
      if (!e.ground) {
        e.vy -= GRAVITY * dt;
        let ny = e.y + e.vy * dt;
        if (e.vy > 0) { const c = ceilingAt(e.x, e.z, e.y + h, BODY_R * 0.9); if (ny + h > c) { ny = c - h; e.vy = 0; } }
        const g = floorAt(e.x, e.z, Math.max(e.y, ny), BODY_R * 0.85);
        if (ny <= g.y && e.vy <= 0) { e.fall = -e.vy; ny = g.y; e.vy = 0; e.ground = true; landed = true; }
        else if (g.y > ny && e.vy > 0 && g.y - ny <= STEP_H) { ny = g.y; e.vy = 0; e.ground = true; landed = true; e.fall = 0; }   // caught a ledge on the way up
        e.y = ny;
      }
      const g2 = floorAt(e.x, e.z, e.y, BODY_R * 0.85);
      e.surf = g2.surf; e.wet = g2.wet && e.ground;
      return landed;
    }

    /* ================================================================ *
     * NAVIGATION (bots)
     * A half-metre grid over the height field. Cells connect when the step between them is
     * walkable or a drop a person would take; paths are A* then pulled straight.
     * ================================================================ */
    const nav = (() => {
      const CS = 0.5, x0 = MAP.bounds.x0, z0 = MAP.bounds.z0;
      const W = Math.ceil((MAP.bounds.x1 - x0) / CS), Hh = Math.ceil((MAP.bounds.z1 - z0) / CS), N = W * Hh;
      const hgt = new Float32Array(N), ok = new Uint8Array(N);
      for (let k = 0; k < Hh; k++) for (let i = 0; i < W; i++) {
        const x = x0 + (i + 0.5) * CS, z = z0 + (k + 0.5) * CS, id = k * W + i;
        const h = floorAt(x, z, 5.0, 0.2).y;
        hgt[id] = h;
        ok[id] = blockedAt(x, z, h, BODY_H, BODY_R + 0.04) ? 0 : 1;
      }
      // Keep only what is reachable from a spawn (closed-off pockets confuse path targets).
      const cellOf = (x, z) => { const i = clamp(Math.floor((x - x0) / CS), 0, W - 1), k = clamp(Math.floor((z - z0) / CS), 0, Hh - 1); return k * W + i; };
      const canGo = (a, b) => ok[b] && (Math.abs(hgt[b] - hgt[a]) <= STEP_H || (hgt[a] - hgt[b] > 0 && hgt[a] - hgt[b] <= 3.3));
      const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
      const neighbours = (id, fn) => {
        const i = id % W, k = (id / W) | 0;
        for (let d = 0; d < 8; d++) {
          const ni = i + DIRS[d][0], nk = k + DIRS[d][1];
          if (ni < 0 || nk < 0 || ni >= W || nk >= Hh) continue;
          const nb = nk * W + ni;
          if (!canGo(id, nb)) continue;
          if (d >= 4 && (!canGo(id, k * W + ni) || !canGo(id, nk * W + i))) continue;
          fn(nb, DIRS[d][2] * CS + Math.max(0, hgt[id] - hgt[nb] - STEP_H) * 1.5);
        }
      };
      const reach = new Uint8Array(N);
      { const s = MAP.spawns.R[0], q = [cellOf(s.x, s.z)]; reach[q[0]] = 1; while (q.length) { const c = q.pop(); neighbours(c, (nb) => { if (!reach[nb]) { reach[nb] = 1; q.push(nb); } }); } }
      for (let i = 0; i < N; i++) if (!reach[i]) ok[i] = 0;
      // Distance to the nearest wall, in cells, so paths keep off corners and bots can pick open spots.
      const clear = new Uint8Array(N);
      { const q = []; for (let i = 0; i < N; i++) if (!ok[i]) { clear[i] = 0; q.push(i); } else clear[i] = 255;
        for (let h = 0; h < q.length; h++) { const c = q[h], ci = c % W, ck = (c / W) | 0; for (let d = 0; d < 4; d++) { const ni = ci + DIRS[d][0], nk = ck + DIRS[d][1]; if (ni < 0 || nk < 0 || ni >= W || nk >= Hh) continue; const nb = nk * W + ni; if (clear[nb] > clear[c] + 1) { clear[nb] = clear[c] + 1; q.push(nb); } } } }

      const gScore = new Float32Array(N), came = new Int32Array(N), mark = new Int32Array(N); let gen = 0;
      const heap = [];
      const hpush = (id, f) => { let i = heap.length; heap.push([f, id]); while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= f) break; heap[i] = heap[p]; i = p; } heap[i] = [f, id]; };
      const hpop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { let i = 0; const n = heap.length; for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[i] = heap[c]; i = c; } heap[i] = last; } return top; };
      function nearestOk(x, z) {
        const c = cellOf(x, z); if (ok[c]) return c;
        const ci = c % W, ck = (c / W) | 0; let best = -1, bd = 1e9;
        for (let r = 1; r < 14 && best < 0; r++) for (let dk = -r; dk <= r; dk++) for (let di = -r; di <= r; di++) { const ni = ci + di, nk = ck + dk; if (ni < 0 || nk < 0 || ni >= W || nk >= Hh) continue; const id = nk * W + ni; if (ok[id]) { const d = di * di + dk * dk; if (d < bd) { bd = d; best = id; } } }
        return best;
      }
      // Is the straight walk between two points clear and level enough?
      function walkable(ax, az, bx, bz) {
        const d = hypot2(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / (CS * 0.5)));
        let prev = cellOf(ax, az);
        for (let i = 1; i <= n; i++) { const t = i / n, c = cellOf(ax + (bx - ax) * t, az + (bz - az) * t); if (c === prev) continue; if (!ok[c] || clear[c] < 2 || Math.abs(hgt[c] - hgt[prev]) > STEP_H) return false; prev = c; }
        return true;
      }
      // avoid(x, z) -> extra cost, lets a bot route around a watched lane.
      function path(ax, az, bx, bz, avoid) {
        const s = nearestOk(ax, az), g = nearestOk(bx, bz);
        if (s < 0 || g < 0) return null;
        gen++; heap.length = 0;
        const gi = g % W, gk = (g / W) | 0;
        const hfn = (id) => hypot2((id % W) - gi, ((id / W) | 0) - gk) * CS;
        gScore[s] = 0; mark[s] = gen; came[s] = -1; hpush(s, hfn(s));
        let found = false, guard = 0;
        while (heap.length && guard++ < 60000) {
          const cur = hpop()[1];
          if (cur === g) { found = true; break; }
          const gc = gScore[cur];
          neighbours(cur, (nb, cost) => {
            let c = cost + (clear[nb] < 2 ? 1.2 : clear[nb] < 3 ? 0.25 : 0);
            if (avoid) c += avoid(x0 + ((nb % W) + 0.5) * CS, z0 + (((nb / W) | 0) + 0.5) * CS);
            const ng = gc + c;
            if (mark[nb] !== gen || ng < gScore[nb]) { mark[nb] = gen; gScore[nb] = ng; came[nb] = cur; hpush(nb, ng + hfn(nb)); }
          });
        }
        if (!found) return null;
        const cells = []; for (let c = g; c !== -1; c = came[c]) cells.push(c);
        cells.reverse();
        const pts = cells.map(c => ({ x: x0 + ((c % W) + 0.5) * CS, z: z0 + (((c / W) | 0) + 0.5) * CS, y: hgt[c] }));
        // Pull the string: keep a point only when the next one cannot be walked to directly.
        const out = [pts[0]]; let a = 0;
        while (a < pts.length - 1) { let b = Math.min(pts.length - 1, a + 40); while (b > a + 1 && !walkable(pts[a].x, pts[a].z, pts[b].x, pts[b].z)) b--; out.push(pts[b]); a = b; }
        out.len = gScore[g];
        return out;
      }
      return { path, walkable, cellOf, ok, hgt, clear, W, Hh, CS, x0, z0, heightAt: (x, z) => hgt[cellOf(x, z)], isOk: (x, z) => !!ok[cellOf(x, z)] };
    })();

    /* ================================================================ *
     * PLACEHOLDER BODIES, WEAPON AND EFFECTS (first pass; replaced in the art pass)
     * ================================================================ */
    const chars = [];
    function buildChars() {
      for (const e of ents) {
        const g = new THREE.Group();
        const mat = new THREE.MeshLambertMaterial({ color: 0x888888 });
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.95, 4, 10), mat); body.position.y = 0.78;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), new THREE.MeshLambertMaterial({ color: 0xd9b38c })); head.position.y = 1.68;
        const gun = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.75), new THREE.MeshLambertMaterial({ color: 0x222426 })); gun.position.set(0.2, 1.35, -0.42);
        g.add(body, head, gun); g.visible = false; scene.add(g);
        chars.push({ g, body, head, gun, mat });
      }
    }
    function updateChars(alpha) {
      for (const e of ents) {
        const c = chars[e.slot];
        const show = e.alive ? !(e.slot === camSlot) : e.dieT < 1.6 && G.started;
        c.g.visible = show && G.started;
        if (!c.g.visible) continue;
        c.mat.color.set(e.team === TEAM_R ? 0xc77a2c : 0x33507f);
        c.g.position.set(lerp(e.px, e.x, alpha), lerp(e.py, e.y, alpha), lerp(e.pz, e.z, alpha));
        c.g.rotation.set(0, e.yaw, 0);
        const k = lerp(1, 0.74, e.crouchAmt);
        c.g.scale.set(1, k, 1);
        c.head.position.y = 1.68; c.gun.rotation.x = e.pitch * 0.8;
        if (!e.alive) { c.g.rotation.x = -Math.min(1.45, e.dieT * 5); c.g.position.y += 0.15; }
      }
    }
    const vm = { g: null, kick: 0, sway: 0 };
    function buildViewmodel() {
      const g = new THREE.Group();
      const gun = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.085, 0.6), new THREE.MeshLambertMaterial({ color: 0x25282b })); gun.position.set(0, 0, -0.1);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.13, 0.06), new THREE.MeshLambertMaterial({ color: 0x4a3626 })); grip.position.set(0, -0.09, 0.1);
      g.add(gun, grip); camera.add(g); vm.g = g;
    }
    function updateViewmodel(dt) {
      const e = ents[camSlot] || null;
      vm.g.visible = !!e && e.alive && camSlot === mySlot && !e.scoped && G.started;
      if (!vm.g.visible) return;
      vm.kick = damp(vm.kick, 0, 16, dt);
      const bob = Math.sin(e.stepAcc * 3.4) * 0.006 * Math.min(1, e.speed / 4);
      const draw = clamp01(e.drawT / 0.4), rl = e.reloadT > 0 ? Math.sin(clamp01(1 - e.reloadT / curWeapon(e).reload) * PI) : 0;
      vm.g.position.set(0.155 + bob, -0.165 - draw * 0.25 - rl * 0.16 + Math.abs(bob) * 0.6, -0.36 + vm.kick * 0.05);
      vm.g.rotation.set(vm.kick * 0.09 - draw * 0.7 - rl * 0.5, 0.03, 0);
    }

    const fx = (() => {
      const tracers = [], puffs = [];
      const tMat = new THREE.LineBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.9, depthWrite: false });
      for (let i = 0; i < 24; i++) { const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3)); const l = new THREE.Line(geo, tMat.clone()); l.visible = false; l.frustumCulled = false; scene.add(l); tracers.push({ l, t: 0 }); }
      const pGeo = new THREE.SphereGeometry(0.06, 6, 5);
      for (let i = 0; i < 32; i++) { const m = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ color: 0xd8c9a8, transparent: true, depthWrite: false })); m.visible = false; scene.add(m); puffs.push({ m, t: 0 }); }
      let ti = 0, pi = 0;
      const bomb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.22), new THREE.MeshLambertMaterial({ color: 0x2a2d30, emissive: 0x000000 })); bomb.visible = false; scene.add(bomb);
      const boom = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffc96a, transparent: true, depthWrite: false })); boom.visible = false; scene.add(boom);
      let boomT = -1;
      bus.on("shot", (e, s) => {
        const tr = tracers[ti++ % tracers.length], p = tr.l.geometry.attributes.position;
        const mine = e.slot === camSlot;
        const sx = mine ? s.ox + s.dx * 0.9 + Math.cos(e.yaw) * 0.14 : s.ox + s.dx * 0.9, sy = s.oy + s.dy * 0.9 - (mine ? 0.12 : 0.22), sz = mine ? s.oz + s.dz * 0.9 - Math.sin(e.yaw) * 0.14 : s.oz + s.dz * 0.9;
        p.setXYZ(0, sx, sy, sz); p.setXYZ(1, s.ox + s.dx * s.t, s.oy + s.dy * s.t, s.oz + s.dz * s.t); p.needsUpdate = true; tr.l.visible = true; tr.t = 0.07;
        const pf = puffs[pi++ % puffs.length]; pf.m.position.set(s.ox + s.dx * (s.t - 0.03), s.oy + s.dy * (s.t - 0.03), s.oz + s.dz * (s.t - 0.03)); pf.m.visible = true; pf.t = 0.3; pf.m.scale.setScalar(1); pf.m.material.color.set(s.victim ? 0xffe9b0 : 0xd8c9a8);
        if (mine) vm.kick = 1;
      });
      bus.on("bomb", (d) => { if (d.st === "exploded") { boomT = 0; boom.position.set(d.x, d.y + 0.5, d.z); } });
      return {
        clearRound() { for (const t of tracers) t.l.visible = false; for (const p of puffs) p.m.visible = false; boomT = -1; boom.visible = false; },
        update(dt) {
          for (const t of tracers) if (t.l.visible) { t.t -= dt; t.l.material.opacity = clamp01(t.t / 0.07) * 0.9; if (t.t <= 0) t.l.visible = false; }
          for (const p of puffs) if (p.m.visible) { p.t -= dt; p.m.scale.setScalar(1 + (0.3 - p.t) * 5); p.m.material.opacity = clamp01(p.t / 0.3) * 0.8; if (p.t <= 0) p.m.visible = false; }
          const b = G.bomb;
          bomb.visible = G.started && (b.st === "dropped" || b.st === "planted" || b.st === "defused");
          if (bomb.visible) { bomb.position.set(b.x, b.y + 0.06, b.z); const left = b.boomAt - now(); bomb.material.emissive.setHex(b.st === "planted" && (now() * (left < 10 ? 6 : left < 20 ? 3 : 1.5)) % 1 < 0.2 ? 0xff2200 : 0x000000); }
          if (boomT >= 0) { boomT += dt; boom.visible = boomT < 1.2; boom.scale.setScalar(1 + boomT * 14); boom.material.opacity = clamp01(1 - boomT / 1.2); }
        },
      };
    })();

    /* ================================================================ *
     * THE MATCH
     * Four slots: 0 and 1 are one pair, 2 and 3 the other. A pair plays one side, then they
     * swap. The host (or the only player, when there is no room) owns the rules: it starts
     * and ends rounds, judges damage, runs the bots and the charge, and hands out money.
     * Everything it decides goes out as an event that every phone applies the same way.
     * ================================================================ */
    const ents = [];
    function makeEnt(slot) {
      return {
        slot, pair: slot < 2 ? 0 : 1, team: slot < 2 ? TEAM_R : TEAM_W, bot: true, pid: null, name: "", alive: false, here: true,
        hp: 100, armor: 0, helmet: false, kit: false, money: RULES.startMoney, prim: null, sec: "pistol", cur: "pistol", ammo: {},
        x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, crouch: 0, crouchAmt: 0, ground: true, surf: 0, wet: false, fall: 0,
        speed: 0, noisy: false, stepAcc: 0, fireCd: 0, shotIdx: 0, sprayRest: 9, heat: 0, reloadT: 0, drawT: 0, scoped: false, recX: 0, recY: 0,
        shots: 0, shotsSeen: 0, lastShotT: -9, k: 0, d: 0, a: 0, dealt: 0, planting: -1, defusing: -1, dieT: 0, hurtT: 9, flashT: 0, spotT: 9,
        buf: [], ai: null, vis: null, lastHitBy: -1,
      };
    }
    for (let i = 0; i < 4; i++) ents.push(makeEnt(i));
    const G = {
      phase: "idle",                  // idle | freeze | live | planted | end | over
      round: 0, score: [0, 0], sideA: TEAM_R, phaseEnd: 0, liveAt: 0, losses: [0, 0], matchId: 1, lastWin: null, over: null,
      bomb: { st: "none", c: -1, x: 0, y: 0, z: 0, at: 0, boomAt: 0, by: -1, df: -1, dfAt: 0, dfEnd: 0 },
      started: false,
    };
    let mySlot = 0, simTime = 0, specSlot = -1;
    const net = { live: false, host: true, room: null };                 // filled in by the net layer
    const now = () => (net.live ? net.room.now() / 1000 : simTime);
    const isHost = () => !net.live || net.host;
    const meEnt = () => (mySlot >= 0 ? ents[mySlot] : null);
    const teamOfPair = (pair) => (pair === 0 ? G.sideA : 1 - G.sideA);
    const aliveOn = (team) => { let n = 0; for (const e of ents) if (e.alive && e.team === team) n++; return n; };
    const inSite = (x, z) => x > MAP.site.x0 && x < MAP.site.x1 && z > MAP.site.z0 && z < MAP.site.z1;
    const zoneName = (x, z) => { for (const zn of MAP.zones) if (x >= zn.x0 && x <= zn.x1 && z >= zn.z0 && z <= zn.z1) return zn.n; return ""; };
    const canAct = () => G.phase === "live" || G.phase === "planted";

    function giveWeapon(e, id) {
      const w = WEAPONS[id];
      if (w.slot === 0) e.prim = id; else e.sec = id;
      e.ammo[id] = [w.mag, w.reserve];
    }
    function resetLoadout(e) { e.prim = null; e.sec = "pistol"; e.ammo = {}; giveWeapon(e, "pistol"); e.armor = 0; e.helmet = false; e.kit = false; e.cur = "pistol"; }
    function refill(e) { for (const id of [e.prim, e.sec]) if (id) { const w = WEAPONS[id]; e.ammo[id] = [w.mag, w.reserve]; } }
    function placeAt(e, sp) {
      e.x = e.px = sp.x; e.z = e.pz = sp.z; e.y = e.py = floorAt(sp.x, sp.z, 1, 0.2).y; e.vx = e.vy = e.vz = 0; e.yaw = sp.yaw; e.pitch = 0; e.ground = true;
      e.crouch = 0; e.crouchAmt = 0; e.fireCd = 0; e.shotIdx = 0; e.heat = 0; e.reloadT = 0; e.drawT = 0.5; e.scoped = false; e.recX = e.recY = 0; e.planting = -1; e.defusing = -1;
      e.buf.length = 0; e.hurtT = 9; e.dieT = 0; e.stepAcc = 0; e.speed = 0;
    }

    /* ---- snapshots: the whole match in a few hundred bytes (late joiners, new hosts) ---- */
    function packSlots() {
      return ents.map(e => [e.pair, e.bot ? 0 : 1, e.pid || 0, e.name, e.alive ? 1 : 0, e.hp, e.armor, e.helmet ? 1 : 0, e.kit ? 1 : 0, e.money, e.prim ? WEAPONS[e.prim].n : -1, WEAPONS[e.sec].n, e.k, e.d, e.a, e.here ? 1 : 0]);
    }
    function unpackSlots(list) {
      list.forEach((s, i) => {
        const e = ents[i];
        e.bot = !s[1]; e.pid = s[2] || null; e.name = s[3]; e.alive = !!s[4]; e.hp = s[5]; e.armor = s[6]; e.helmet = !!s[7]; e.kit = !!s[8]; e.money = s[9];
        const prim = s[10] >= 0 ? WEAPON_IDS[s[10]] : null, sec = WEAPON_IDS[s[11]];
        if (prim !== e.prim) { e.prim = prim; if (prim) e.ammo[prim] = e.ammo[prim] || [WEAPONS[prim].mag, WEAPONS[prim].reserve]; }
        if (sec !== e.sec) { e.sec = sec; e.ammo[sec] = e.ammo[sec] || [WEAPONS[sec].mag, WEAPONS[sec].reserve]; }
        if (e.cur !== e.prim && e.cur !== e.sec) e.cur = e.prim || e.sec;
        e.k = s[12]; e.d = s[13]; e.a = s[14]; e.here = !!s[15]; e.team = teamOfPair(e.pair);
      });
    }
    const packMatch = () => ({ id: G.matchId, ph: G.phase, r: G.round, sc: G.score, sa: G.sideA, pe: Math.round(G.phaseEnd * 1000), la: Math.round(G.liveAt * 1000), lo: G.losses, lw: G.lastWin, ov: G.over,
      b: [G.bomb.st, G.bomb.c, +G.bomb.x.toFixed(2), +G.bomb.y.toFixed(2), +G.bomb.z.toFixed(2), Math.round(G.bomb.boomAt * 1000), G.bomb.by], s: packSlots() });
    function applyMatch(m) {
      G.matchId = m.id; G.phase = m.ph; G.round = m.r; G.score = m.sc.slice(); G.sideA = m.sa; G.phaseEnd = m.pe / 1000; G.liveAt = m.la / 1000; G.losses = m.lo.slice(); G.lastWin = m.lw; G.over = m.ov;
      const b = m.b; G.bomb.st = b[0]; G.bomb.c = b[1]; G.bomb.x = b[2]; G.bomb.y = b[3]; G.bomb.z = b[4]; G.bomb.boomAt = b[5] / 1000; G.bomb.by = b[6];
      unpackSlots(m.s);
    }

    /* ---- authoritative events: emitted by the host, applied by everyone ---- */
    const reducers = {
      // A round begins: everyone to their spawn, the charge to one Raider, freeze time.
      rs(d) {
        applyMatch(d.m);
        G.started = true;
        const seed = rng(d.seed);
        const used = [0, 0], off = [seed.int(4), seed.int(4)];
        for (const e of ents) {
          e.dealt = 0; e.lastHitBy = -1;
          if (!e.alive) continue;
          const list = e.team === TEAM_R ? MAP.spawns.R : MAP.spawns.W;
          placeAt(e, list[(off[e.team] + used[e.team]++) % list.length]);
          e.cur = e.prim || e.sec;
          refill(e);
          if (e.bot && isHost()) botReset(e);
        }
        fx.clearRound();
        bus.emit("round", d);
      },
      go(d) { G.phase = "live"; G.phaseEnd = d.end / 1000; G.liveAt = d.at / 1000; bus.emit("live"); },
      dmg(d) {
        const v = ents[d.v]; if (!v) return;
        v.hp = d.hp; v.armor = d.ar; v.hurtT = 0; v.lastHitBy = d.by;
        if (d.by >= 0) ents[d.by].dealt += d.d;
        bus.emit("dmg", d);
      },
      kill(d) {
        const v = ents[d.v]; if (!v) return;
        v.alive = false; v.hp = 0; v.d = d.vd; v.dieT = 0; v.planting = -1; v.defusing = -1; v.scoped = false;
        if (d.by >= 0) { const k = ents[d.by]; k.k = d.kk; k.money = d.km; }
        if (d.as >= 0) ents[d.as].a++;
        bus.emit("kill", d);
      },
      buy(d) {
        const e = ents[d.s]; if (!e) return;
        e.money = d.m; e.armor = d.ar; e.helmet = !!d.he; e.kit = !!d.kit;
        const prim = d.p >= 0 ? WEAPON_IDS[d.p] : null, sec = WEAPON_IDS[d.q];
        if (prim && prim !== e.prim) { giveWeapon(e, prim); e.cur = prim; e.drawT = 0.5; }
        if (sec !== e.sec) { giveWeapon(e, sec); if (!e.prim) { e.cur = sec; e.drawT = 0.4; } }
        bus.emit("buy", d);
      },
      nobuy(d) { bus.emit("nobuy", d); },
      // The charge changes hands or state.
      bomb(d) {
        const b = G.bomb, was = b.st;
        b.st = d.st; b.c = d.c; b.x = d.x; b.y = d.y; b.z = d.z; b.by = d.by === undefined ? b.by : d.by;
        if (d.st === "planted") { b.at = d.at / 1000; b.boomAt = d.boom / 1000; G.phase = "planted"; G.phaseEnd = b.boomAt; for (const e of ents) e.planting = -1; }
        if (d.st === "defused" || d.st === "exploded") { b.df = -1; for (const e of ents) e.defusing = -1; }
        bus.emit("bomb", d, was);
      },
      // Somebody starts or stops planting or defusing.
      act(d) {
        const e = ents[d.s]; if (!e) return;
        if (d.k === "plant") e.planting = d.on ? d.end / 1000 : -1;
        else { e.defusing = d.on ? d.end / 1000 : -1; G.bomb.df = d.on ? d.s : (G.bomb.df === d.s ? -1 : G.bomb.df); G.bomb.dfEnd = d.on ? d.end / 1000 : 0; G.bomb.dfAt = d.on ? d.at / 1000 : 0; }
        bus.emit("act", d);
      },
      end(d) {
        G.phase = "end"; G.phaseEnd = d.next / 1000; G.score = d.sc.slice(); G.lastWin = { team: d.win, why: d.why, pair: d.pair, mvp: d.mvp }; G.losses = d.lo.slice();
        d.money.forEach((m, i) => { ents[i].money = m; });
        for (const e of ents) { e.planting = -1; e.defusing = -1; }
        bus.emit("end", d);
      },
      over(d) { G.phase = "over"; G.over = d; G.phaseEnd = d.next / 1000; bus.emit("over", d); },
      seat(d) { applyMatch(d.m); bus.emit("seat", d); },
    };
    function hostEmit(type, data) {
      reducers[type](data);
      netSend(type, data);
      netSnapshotSoon();
    }

    /* ---- host: rounds ---- */
    function hostNewMatch() {
      G.matchId = (G.matchId + 1 + ((Math.random() * 1e6) | 0)) % 1000000 + 1;
      G.round = 0; G.score = [0, 0]; G.sideA = TEAM_R; G.losses = [0, 0]; G.lastWin = null; G.over = null; G.bomb.st = "none"; G.bomb.c = -1;
      for (const e of ents) { e.k = e.d = e.a = 0; e.money = RULES.startMoney; e.alive = false; resetLoadout(e); }
      hostSeatPlayers(true);
      hostStartRound();
    }
    // Who sits where. People keep their slot; a newcomer takes a bot's; an empty slot gets a bot.
    function hostSeatPlayers(fresh) {
      const people = net.live ? net.room.players.map(p => ({ id: p.id, name: p.name || "Player" })) : [{ id: "solo", name: (ctx.viewer && ctx.viewer.username) || "You" }];
      const ids = new Set(people.map(p => p.id));
      for (const e of ents) if (!e.bot && !ids.has(e.pid)) { e.bot = true; e.pid = null; e.name = ""; }
      const seated = new Set(ents.filter(e => !e.bot).map(e => e.pid));
      // Fill pair by pair so two people face each other and four make two full teams.
      const order = fresh ? [0, 2, 1, 3] : [0, 2, 1, 3].sort((a, b) => ents.filter(e => !e.bot && e.pair === ents[a].pair).length - ents.filter(e => !e.bot && e.pair === ents[b].pair).length);
      for (const p of people) {
        if (seated.has(p.id)) { ents.find(e => e.pid === p.id).name = p.name; continue; }
        const slot = order.find(s => ents[s].bot); if (slot === undefined) break;
        const e = ents[slot]; e.bot = false; e.pid = p.id; e.name = p.name; e.ai = null; seated.add(p.id);
      }
      const names = BOT_NAMES.slice(); const r = rng(G.matchId * 31 + 7);
      for (const e of ents) if (e.bot && !e.name) { let n; do { n = names[r.int(names.length)]; } while (ents.some(o => o.name === n)); e.name = n; }
      for (const e of ents) e.team = teamOfPair(e.pair);
    }
    function hostStartRound() {
      G.round++;
      if (G.round === RULES.swapAfter + 1) {
        G.sideA = 1 - G.sideA; G.losses = [0, 0];
        for (const e of ents) { e.money = RULES.startMoney; resetLoadout(e); e.alive = false; }
      }
      if (G.round === RULES.swapAfter * 2 + 1) for (const e of ents) e.money = Math.max(e.money, 4000);     // the decider
      hostSeatPlayers(false);
      for (const e of ents) {
        if (!e.alive) { const keepArmor = false; e.armor = keepArmor ? e.armor : 0; e.helmet = false; e.kit = false; e.prim = null; e.sec = "pistol"; e.ammo = {}; giveWeapon(e, "pistol"); }
        e.alive = true; e.hp = 100;
      }
      const raiders = ents.filter(e => e.team === TEAM_R);
      const carrier = raiders[(Math.random() * raiders.length) | 0];
      G.phase = "freeze"; G.phaseEnd = now() + RULES.freeze; G.lastWin = null;
      G.bomb.st = "carried"; G.bomb.c = carrier.slot; G.bomb.by = -1; G.bomb.df = -1; G.bomb.boomAt = 0;
      hostEmit("rs", { m: packMatch(), seed: (Math.random() * 1e9) | 0 });
      for (const e of ents) if (e.bot) botBuy(e);
    }
    function hostEndRound(win, why) {
      if (G.phase === "end" || G.phase === "over") return;
      const pair = teamOfPair(0) === win ? 0 : 1, lose = 1 - win;
      G.score[pair]++;
      const losePair = 1 - pair;
      const objective = why === "boom" || why === "defuse";
      const lossPay = Math.min(RULES.lossMax, RULES.lossBase + RULES.lossStep * G.losses[losePair]);
      G.losses[losePair]++; G.losses[pair] = 0;
      const money = ents.map(e => {
        let m = e.money + (e.team === win ? (objective ? RULES.winObjective : RULES.winElim) : lossPay);
        if (e.team === TEAM_R && lose === TEAM_R && G.bomb.st !== "carried" && G.bomb.by >= 0) m += RULES.plantLossBonus;   // planted but lost
        if (e.team === TEAM_W && win === TEAM_R && why === "time") m = e.money;                                              // (cannot happen; kept for symmetry)
        return Math.min(RULES.maxMoney, m);
      });
      let mvp = -1, best = -1;
      for (const e of ents) if (e.team === win) { const v = e.dealt + (G.bomb.by === e.slot ? 120 : 0) + (why === "defuse" && G.bomb.df === e.slot ? 150 : 0); if (v > best) { best = v; mvp = e.slot; } }
      hostEmit("end", { win, why, pair, sc: G.score.slice(), money, lo: G.losses.slice(), mvp, next: Math.round((now() + RULES.end) * 1000) });
    }
    function hostAfterEnd() {
      const top = Math.max(G.score[0], G.score[1]);
      if (top >= RULES.winRounds) {
        const pair = G.score[0] > G.score[1] ? 0 : 1;
        hostEmit("over", { pair, sc: G.score.slice(), next: Math.round((now() + 9) * 1000), rows: ents.map(e => [e.slot, e.k, e.d, e.a]) });
      } else hostStartRound();
    }

    /* ---- host: damage ---- */
    function hostDamage(victim, by, weaponId, zone, dist, raw) {
      if (!victim.alive || !canAct()) return;
      const w = WEAPONS[weaponId];
      const r = raw !== undefined ? { hp: Math.round(raw), ar: 0 } : damageFor(w, zone, dist, victim.armor, victim.helmet);
      const hp = Math.max(0, victim.hp - r.hp), ar = Math.max(0, victim.armor - r.ar);
      hostEmit("dmg", { v: victim.slot, hp, ar, by, w: w ? w.n : -1, z: zone, d: Math.min(victim.hp, r.hp) });
      if (hp <= 0) hostKill(victim, by, w ? w.n : -1, zone === ZONE_HEAD);
    }
    function hostKill(victim, by, wn, hs) {
      const k = by >= 0 ? ents[by] : null;
      const reward = k && wn >= 0 ? WEAPONS[WEAPON_IDS[wn]].reward : 0;
      let as = -1;                                    // an assist: whoever else hurt them most recently
      hostEmit("kill", { v: victim.slot, by, w: wn, hs: hs ? 1 : 0, vd: victim.d + 1, kk: k ? k.k + (k.team !== victim.team ? 1 : 0) : 0, km: k ? Math.min(RULES.maxMoney, k.money + reward) : 0, as, x: +victim.x.toFixed(1), z: +victim.z.toFixed(1) });
      if (G.bomb.st === "carried" && G.bomb.c === victim.slot) hostEmit("bomb", { st: "dropped", c: -1, x: victim.x, y: victim.y, z: victim.z });
      if (G.bomb.df === victim.slot) hostEmit("act", { s: victim.slot, k: "defuse", on: 0 });
    }

    /* ---- host: requests from players (and from bots, directly) ---- */
    function hostBuy(e, item) {
      const inTime = G.phase === "freeze" || (G.phase === "live" && now() - G.liveAt < RULES.buyGrace);
      const sp = (e.team === TEAM_R ? MAP.spawns.R : MAP.spawns.W)[0];
      const refuse = (why) => { if (!e.bot) hostEmit("nobuy", { s: e.slot, why }); return false; };
      if (!e.alive || !inTime) return refuse("time");
      if (hypot2(e.x - sp.x, e.z - sp.z) > RULES.buyRadius + 6) return refuse("far");
      let price = 0, apply = null;
      if (WEAPONS[item]) {
        const w = WEAPONS[item];
        if (w.team !== undefined && w.team !== e.team) return refuse("team");
        if (e.prim === item || e.sec === item) return refuse("have");
        price = w.price; apply = () => giveWeapon(e, item);
      } else if (item === "vest") { if (e.armor >= 100) return refuse("have"); price = GEAR.vest.price; apply = () => { e.armor = 100; }; }
      else if (item === "helmet") { if (e.armor >= 100 && e.helmet) return refuse("have"); price = e.armor >= 100 ? GEAR.helmet.price - GEAR.vest.price : GEAR.helmet.price; apply = () => { e.armor = 100; e.helmet = true; }; }
      else if (item === "kit") { if (e.team !== TEAM_W) return refuse("team"); if (e.kit) return refuse("have"); price = GEAR.kit.price; apply = () => { e.kit = true; }; }
      else return refuse("what");
      if (e.money < price) return refuse("money");
      const before = { prim: e.prim, sec: e.sec };
      apply();
      const d = { s: e.slot, m: e.money - price, ar: e.armor, he: e.helmet ? 1 : 0, kit: e.kit ? 1 : 0, p: e.prim ? WEAPONS[e.prim].n : -1, q: WEAPONS[e.sec].n };
      e.prim = before.prim; e.sec = before.sec;          // the reducer does the real hand-over
      hostEmit("buy", d);
      return true;
    }
    function hostAct(e, kind, on) {
      const b = G.bomb, t = now();
      if (kind === "plant") {
        if (!on) { if (e.planting >= 0) hostEmit("act", { s: e.slot, k: "plant", on: 0 }); return; }
        if (e.planting >= 0 || !e.alive || G.phase !== "live" || b.st !== "carried" || b.c !== e.slot || !e.ground || !inSite(e.x, e.z)) return;
        hostEmit("act", { s: e.slot, k: "plant", on: 1, at: Math.round(t * 1000), end: Math.round((t + RULES.plantTime) * 1000) });
      } else {
        if (!on) { if (e.defusing >= 0) hostEmit("act", { s: e.slot, k: "defuse", on: 0 }); return; }
        if (e.defusing >= 0 || !e.alive || G.phase !== "planted" || b.st !== "planted" || e.team !== TEAM_W || b.df >= 0) return;
        if (Math.hypot(e.x - b.x, e.z - b.z) > 1.7 || Math.abs(e.y - b.y) > 1.2) return;
        hostEmit("act", { s: e.slot, k: "defuse", on: 1, at: Math.round(t * 1000), end: Math.round((t + (e.kit ? RULES.defuseKit : RULES.defuseTime)) * 1000) });
      }
    }
    function hostRequest(slot, type, d) {
      const e = ents[slot]; if (!e) return;
      if (type === "hit") { const v = ents[d.v], w = WEAPON_IDS[d.w]; if (v && w && e.alive && v.team !== e.team && (e.cur === w || e.prim === w || e.sec === w)) hostDamage(v, slot, w, clamp(d.z | 0, 0, 3), clamp(+d.d || 0, 0, 200)); }
      else if (type === "buyreq") hostBuy(e, String(d.i));
      else if (type === "actreq") hostAct(e, d.k === "plant" ? "plant" : "defuse", !!d.on);
      else if (type === "drop") { if (G.bomb.st === "carried" && G.bomb.c === slot && canAct()) hostEmit("bomb", { st: "dropped", c: -1, x: e.x + Math.sin(-e.yaw) * -0.9, y: e.y, z: e.z - Math.cos(e.yaw) * 0.9, cool: slot }); }
    }

    /* ---- host: every tick ---- */
    function hostTick(dt) {
      const t = now(), b = G.bomb;
      if (G.phase === "idle") return;
      if (G.phase === "freeze") { if (t >= G.phaseEnd) hostEmit("go", { at: Math.round(t * 1000), end: Math.round((t + RULES.live) * 1000) }); }
      else if (G.phase === "live" || G.phase === "planted") {
        // The charge on the ground is picked up by a Raider who walks over it.
        if (b.st === "dropped") for (const e of ents) if (e.alive && e.team === TEAM_R && Math.hypot(e.x - b.x, e.z - b.z) < 0.9 && Math.abs(e.y - b.y) < 1.4) { hostEmit("bomb", { st: "carried", c: e.slot, x: e.x, y: e.y, z: e.z }); break; }
        for (const e of ents) {
          if (e.planting >= 0) {
            if (!e.alive || !inSite(e.x, e.z) || e.speed > 0.6) hostEmit("act", { s: e.slot, k: "plant", on: 0 });
            else if (t >= e.planting) hostEmit("bomb", { st: "planted", c: -1, x: e.x + Math.sin(-e.yaw) * 0.45, y: e.y, z: e.z - Math.cos(e.yaw) * 0.45, by: e.slot, at: Math.round(t * 1000), boom: Math.round((t + RULES.planted) * 1000) });
          }
          if (e.defusing >= 0) {
            if (!e.alive || Math.hypot(e.x - b.x, e.z - b.z) > 2.0 || e.speed > 0.6) hostEmit("act", { s: e.slot, k: "defuse", on: 0 });
            else if (t >= e.defusing) { hostEmit("bomb", { st: "defused", c: -1, x: b.x, y: b.y, z: b.z }); hostEndRound(TEAM_W, "defuse"); }
          }
        }
        if (G.phase === "live") {
          if (aliveOn(TEAM_W) === 0) hostEndRound(TEAM_R, "elim");
          else if (aliveOn(TEAM_R) === 0) hostEndRound(TEAM_W, "elim");
          else if (t >= G.phaseEnd) hostEndRound(TEAM_W, "time");
        } else if (G.phase === "planted") {
          if (t >= b.boomAt && b.st === "planted") {
            hostEmit("bomb", { st: "exploded", c: -1, x: b.x, y: b.y, z: b.z });
            for (const e of ents) if (e.alive) { const d = Math.hypot(e.x - b.x, e.y - b.y, e.z - b.z); const dmg = d < 4 ? 500 : 500 * Math.max(0, 1 - (d - 4) / 12); if (dmg > 1 && (d < 5 || lineClear(b.x, b.y + 0.6, b.z, e.x, e.y + 1, e.z))) hostDamage(e, -1, null, ZONE_CHEST, 0, dmg * (e.armor > 0 ? 0.6 : 1)); }
            hostEndRound(TEAM_R, "boom");
          } else if (aliveOn(TEAM_W) === 0) hostEndRound(TEAM_R, "elim");
        }
      } else if (G.phase === "end") { if (t >= G.phaseEnd) hostAfterEnd(); }
      else if (G.phase === "over") { if (t >= G.phaseEnd) hostNewMatch(); }
      if (TEST && TEST.noBots) { /* tests park the bots */ }
      else if (canAct() || G.phase === "freeze") { for (const e of ents) if (e.bot && e.alive) botTick(e, dt); }
      else for (const e of ents) if (e.bot && e.alive) bodyTick(e, 0, 0, 0, false, dt);      // the round is over: come to rest
    }

    /* ================================================================ *
     * BODIES IN MOTION, AND SHOOTING
     * The same code moves the local player and the bots; remote people are drawn from
     * what they send. Forward for yaw 0 is north (-z); yaw grows to the left.
     * ================================================================ */
    const input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, fireTap: false, jump: false, crouchTap: false, reload: false, swap: false, use: false, scopeTap: false, drop: false };
    const fwdX = (yaw) => -Math.sin(yaw), fwdZ = (yaw) => -Math.cos(yaw);
    const eyeY = (e) => e.y + lerp(EYE_H, EYE_H_CROUCH, e.crouchAmt);
    const viewYaw = (e) => e.yaw - e.recX * DEG, viewPitch = (e) => clamp(e.pitch + e.recY * DEG, -1.55, 1.55);
    const curWeapon = (e) => WEAPONS[e.cur] || WEAPONS.pistol;
    function maxSpeed(e) {
      const w = curWeapon(e);
      let s = e.scoped && w.scopedSpeed ? w.scopedSpeed : w.speed;
      s *= lerp(1, 0.34, e.crouchAmt);
      if (e.wet) s *= 0.72;
      if (e.planting >= 0 || e.defusing >= 0 || G.phase === "freeze") s = 0;
      return s;
    }
    // Source-style ground friction and acceleration, in metres.
    function accelBody(e, wx, wz, wish, dt) {
      if (e.ground) {
        const sp = hypot2(e.vx, e.vz);
        if (sp > 0.0001) { const drop = Math.max(sp, 1.9) * 5.2 * dt, k = Math.max(0, sp - drop) / sp; e.vx *= k; e.vz *= k; }
        const add = wish - (e.vx * wx + e.vz * wz);
        if (add > 0) { const a = Math.min(add, 5.6 * dt * Math.max(wish, 3)); e.vx += wx * a; e.vz += wz * a; }
      } else {
        const cap = Math.min(wish, 0.8), add = cap - (e.vx * wx + e.vz * wz);
        if (add > 0) { const a = Math.min(add, 12 * dt * wish); e.vx += wx * a; e.vz += wz * a; }
      }
    }
    // Everything a body does in one tick once its wishes are known.
    function bodyTick(e, wx, wz, wishFrac, wantJump, dt) {
      const top = maxSpeed(e), wish = top * clamp01(wishFrac);
      accelBody(e, wx, wz, wish, dt);
      if (wantJump && e.ground && top > 0) { e.vy = JUMP_V; e.ground = false; bus.emit("jump", e); }
      const wasAir = !e.ground;
      const landed = stepBody(e, dt);
      e.crouchAmt = approach(e.crouchAmt, e.crouch, dt * 7);
      if (e.crouch < 0.5 && e.crouchAmt > 0.02 && ceilingAt(e.x, e.z, e.y + BODY_H_CROUCH, BODY_R * 0.9) < e.y + BODY_H) e.crouchAmt = Math.max(e.crouchAmt, 0.98);   // no room to stand
      e.speed = hypot2(e.vx, e.vz);
      const full = curWeapon(e).speed;
      e.noisy = e.ground && e.speed > full * 0.56;
      if (e.ground && e.speed > 0.4) {
        e.stepAcc += e.speed * dt;
        const stride = e.noisy ? 1.85 : 1.25;
        if (e.stepAcc >= stride) { e.stepAcc -= stride; if (e.noisy || e.wet) bus.emit("step", e, e.wet ? 1 : 0); }
      }
      if (landed && wasAir) bus.emit("land", e, e.fall);
      // Weapon clocks.
      const w = curWeapon(e);
      if (e.fireCd > 0) e.fireCd -= dt;
      if (e.drawT > 0) e.drawT -= dt;
      e.sprayRest += dt;
      e.heat = Math.max(0, e.heat - dt * (0.7 + e.heat * w.recover * 0.45));
      if (e.sprayRest > w.interval * 1.7) {
        const k = Math.exp(-w.recover * dt);
        e.recX *= k; e.recY *= k;
        if (e.sprayRest > 0.42) e.shotIdx = 0; else if (e.shotIdx > 0 && e.sprayRest > w.interval * 3) e.shotIdx = Math.max(0, e.shotIdx - dt * 14);
      }
      if (e.reloadT > 0) {
        e.reloadT -= dt;
        if (e.reloadT <= 0) { const a = e.ammo[e.cur]; if (a) { const take = Math.min(w.mag - a[0], a[1]); a[0] += take; a[1] -= take; } bus.emit("reloaded", e); }
      }
      e.hurtT += dt; e.spotT += dt;
    }
    function startReload(e) {
      const w = curWeapon(e), a = e.ammo[e.cur];
      if (!a || e.reloadT > 0 || a[0] >= w.mag || a[1] <= 0 || !e.alive) return false;
      e.reloadT = w.reload; e.scoped = false; bus.emit("reload", e); return true;
    }
    function switchWeapon(e, id) {
      if (!id || id === e.cur || (id !== e.prim && id !== e.sec)) return false;
      e.cur = id; e.reloadT = 0; e.drawT = WEAPONS[id].slot === 0 ? 0.55 : 0.38; e.scoped = false; e.shotIdx = 0; e.recX = e.recY = 0; e.heat = 0; e.fireCd = Math.max(e.fireCd, 0);
      bus.emit("switch", e); return true;
    }
    // How wide the cone is right now, in degrees.
    function inaccuracy(e) {
      const w = curWeapon(e);
      if (w.zoom && e.scoped) return (e.speed < 0.8 && e.ground ? w.scopedInacc : 1.2 + e.speed * 0.5) + (e.ground ? 0 : w.inacc[3]);
      let a = lerp(w.inacc[0], w.inacc[1], e.crouchAmt);
      const mv = clamp01((e.speed / w.speed - 0.34) / 0.61);
      a += w.inacc[2] * Math.pow(mv, 0.6);
      if (!e.ground) a += w.inacc[3];
      return a + e.heat;
    }

    /* ---- where bullets go ---- */
    const _hit = { ent: null, zone: 0, t: 0 };
    function rayCyl(ox, oy, oz, dx, dy, dz, cx, cz, r, ya, yb) {
      const px = ox - cx, pz = oz - cz, a = dx * dx + dz * dz;
      if (a < 1e-9) return -1;
      const b = px * dx + pz * dz, c = px * px + pz * pz - r * r, disc = b * b - a * c;
      if (disc < 0) return -1;
      const s = Math.sqrt(disc), t0 = (-b - s) / a, t1 = (-b + s) / a;
      if (t1 < 0) return -1;
      let t = Math.max(0, t0);
      let y = oy + dy * t;
      if (y < ya || y > yb) {
        // Came in through the top or the bottom.
        if (Math.abs(dy) < 1e-9) return -1;
        const tc = ((y < ya ? ya : yb) - oy) / dy;
        if (tc < t || tc > t1) return -1;
        t = tc;
      }
      return t;
    }
    function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
      const px = ox - cx, py = oy - cy, pz = oz - cz, b = px * dx + py * dy + pz * dz, c = px * px + py * py + pz * pz - r * r, disc = b * b - c;
      if (disc < 0) return -1;
      const t = -b - Math.sqrt(disc);
      return t >= 0 ? t : (c < 0 ? 0 : -1);
    }
    // Hit shapes follow the pose: a head that leans a little forward, chest, stomach, legs.
    function rayEnt(e, ox, oy, oz, dx, dy, dz, maxT) {
      const k = lerp(1, 0.74, e.crouchAmt), fx_ = fwdX(e.yaw), fz_ = fwdZ(e.yaw), lean = 0.05 + e.crouchAmt * 0.1;
      let best = maxT, zone = -1, t;
      t = raySphere(ox, oy, oz, dx, dy, dz, e.x + fx_ * lean, eyeY(e) + 0.07, e.z + fz_ * lean, 0.15); if (t >= 0 && t < best) { best = t; zone = ZONE_HEAD; }
      t = rayCyl(ox, oy, oz, dx, dy, dz, e.x, e.z, 0.26, e.y + 0.98 * k, e.y + 1.45 * k); if (t >= 0 && t < best) { best = t; zone = ZONE_CHEST; }
      t = rayCyl(ox, oy, oz, dx, dy, dz, e.x, e.z, 0.235, e.y + 0.74 * k, e.y + 0.98 * k); if (t >= 0 && t < best) { best = t; zone = ZONE_GUT; }
      t = rayCyl(ox, oy, oz, dx, dy, dz, e.x, e.z, 0.21, e.y + 0.02, e.y + 0.74 * k); if (t >= 0 && t < best) { best = t; zone = ZONE_LEG; }
      if (zone < 0) return false;
      _hit.t = best; _hit.zone = zone; _hit.ent = e;
      return true;
    }
    const _dir = { x: 0, y: 0, z: 0 };
    function aimDir(yaw, pitch, spreadDeg, seed) {
      const cp = Math.cos(pitch);
      let x = -Math.sin(yaw) * cp, y = Math.sin(pitch), z = -Math.cos(yaw) * cp;
      if (spreadDeg > 0) {
        const r = rng(seed), ang = r() * TAU, rad = spreadDeg * DEG * Math.sqrt(r());
        // Two axes across the aim: right, and up-ish.
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const ux = Math.sin(yaw) * Math.sin(pitch), uy = cp, uz = Math.cos(yaw) * Math.sin(pitch);
        const a = Math.cos(ang) * rad, b = Math.sin(ang) * rad;
        x += rx * a + ux * b; y += uy * b; z += rz * a + uz * b;
        const l = Math.sqrt(x * x + y * y + z * z); x /= l; y /= l; z /= l;
      }
      _dir.x = x; _dir.y = y; _dir.z = z;
      return _dir;
    }
    // One bullet. real = this phone decides the hit (my own shots, and the host's bots).
    function fireShot(e, real) {
      const w = curWeapon(e), a = e.ammo[e.cur];
      if (real) { a[0]--; e.shots++; }
      const vy = viewYaw(e), vp = viewPitch(e);
      const d = aimDir(vy, vp, inaccuracy(e), (e.slot * 7919 + e.shots * 104729 + G.matchId * 13) >>> 0);
      const ox = e.x, oy = eyeY(e), oz = e.z, dx = d.x, dy = d.y, dz = d.z;
      let tw = rayWorld(ox, oy, oz, dx || 1e-9, dy || 1e-9, dz || 1e-9, 220, false);
      const wallT = tw < 0 ? 220 : tw, wall = tw >= 0 ? { x: rayHit.x, y: rayHit.y, z: rayHit.z, nx: rayHit.nx, ny: rayHit.ny, nz: rayHit.nz, surf: rayHit.surf } : null;
      let victim = null, zone = 0, vt = wallT;
      for (const o of ents) if (o !== e && o.alive && o.team !== e.team && rayEnt(o, ox, oy, oz, dx, dy, dz, vt)) { victim = o; zone = _hit.zone; vt = _hit.t; }
      const endT = victim ? vt : wallT;
      bus.emit("shot", e, { ox, oy, oz, dx, dy, dz, t: endT, wall: victim ? null : wall, victim, zone, w });
      if (real) {
        // Recoil: the view climbs along the weapon's pattern; the bullets go where the view is.
        const i = Math.min(w.spray.length - 1, Math.round(e.shotIdx) + 1), p0 = w.spray[Math.max(0, i - 1)], p1 = w.spray[i];
        const sc = lerp(1, 0.8, e.crouchAmt);
        e.recX += (p1[0] - p0[0]) * sc; e.recY += (p1[1] - p0[1]) * sc + (i === 1 ? w.recoilUp * 0.35 : 0);
        e.shotIdx = i; e.sprayRest = 0; e.heat = Math.min(3.5, e.heat + (w.auto ? 0.16 : 0.5) * w.kick);
        e.fireCd = w.interval; e.lastShotT = simTime;
        if (w.zoom) e.scoped = false;
        if (victim) { if (isHost()) hostDamage(victim, e.slot, w.id, zone, vt); else netSend("hit", { v: victim.slot, z: zone, w: w.n, d: +vt.toFixed(1) }); bus.emit("hitmark", e, victim, zone); }
        if (a[0] <= 0 && a[1] > 0) after(0.25, () => { if (e.alive && e.cur === w.id) startReload(e); });
      }
    }
    function canFire(e) { const a = e.ammo[e.cur]; return e.alive && canAct() && e.fireCd <= 0 && e.reloadT <= 0 && e.drawT <= 0 && a && a[0] > 0 && e.planting < 0 && e.defusing < 0; }

    /* ---- the local player ---- */
    const aim = { assist: 0, target: null };
    function tickMe(e, dt) {
      // Look.
      const sens = 0.0052 * settings.sens * (e.scoped ? 0.32 : 1) * (1 - aim.assist * 0.45);
      e.yaw = wrapPi(e.yaw - input.lookX * sens); e.pitch = clamp(e.pitch - input.lookY * sens, -1.5, 1.5);
      input.lookX = 0; input.lookY = 0;
      if (!e.alive) return;
      // Move: the stick is analogue, so a gentle push is a quiet walk.
      let mx = input.mx, mz = input.mz, mag = Math.min(1, Math.hypot(mx, mz));
      if (mag > 0.001) { mx /= Math.hypot(input.mx, input.mz); mz /= Math.hypot(input.mx, input.mz); }
      const fx_ = fwdX(e.yaw), fz_ = fwdZ(e.yaw), rx = Math.cos(e.yaw), rz = -Math.sin(e.yaw);
      const wx = fx_ * mz + rx * mx, wz = fz_ * mz + rz * mx;
      if (input.crouchTap) { e.crouch = e.crouch ? 0 : 1; input.crouchTap = false; }
      const frac = mag < 0.12 ? 0 : mag < 0.62 ? 0.5 * (mag / 0.62) : lerp(0.5, 1, (mag - 0.62) / 0.3);
      bodyTick(e, wx, wz, Math.min(1, frac), input.jump, dt);
      input.jump = false;
      // Weapon.
      const w = curWeapon(e);
      if (input.swap) { input.swap = false; switchWeapon(e, e.cur === e.prim ? e.sec : (e.prim || e.sec)); }
      if (input.reload) { input.reload = false; startReload(e); }
      if (input.scopeTap) { input.scopeTap = false; if (w.zoom && e.reloadT <= 0 && e.drawT <= 0) e.scoped = !e.scoped; }
      const wantFire = w.auto ? input.fire : input.fireTap;
      if (wantFire && canFire(e)) fireShot(e, true);
      else if (input.fireTap && e.alive && canAct() && e.ammo[e.cur] && e.ammo[e.cur][0] <= 0 && e.reloadT <= 0) { if (!startReload(e)) bus.emit("dry", e); }
      input.fireTap = false;
      // Plant and defuse are held.
      const b = G.bomb;
      const wantPlant = input.use && G.phase === "live" && b.st === "carried" && b.c === e.slot && inSite(e.x, e.z) && e.ground;
      const wantDefuse = input.use && G.phase === "planted" && e.team === TEAM_W && Math.hypot(e.x - b.x, e.z - b.z) < 1.7;
      if (wantPlant !== (e.planting >= 0 || e.reqPlant === true)) { e.reqPlant = wantPlant; request("actreq", { k: "plant", on: wantPlant ? 1 : 0 }); }
      if (wantDefuse !== (e.defusing >= 0 || e.reqDefuse === true)) { e.reqDefuse = wantDefuse; request("actreq", { k: "defuse", on: wantDefuse ? 1 : 0 }); }
      if (e.planting < 0 && !wantPlant) e.reqPlant = false;
      if (e.defusing < 0 && !wantDefuse) e.reqDefuse = false;
      if (input.drop) { input.drop = false; request("drop", {}); }
    }
    // A request to the host: handled on the spot when this phone is the host.
    function request(type, d) { if (isHost()) hostRequest(mySlot, type, d); else netSend(type, d); }

    /* ================================================================ *
     * BOTS
     * They run on the host with the same body, weapons and rules as people. They see with
     * a view cone and a line-of-sight test, hear steps and shots, take a moment to react,
     * aim with an error that settles, fire in bursts and only half-control their recoil.
     * ================================================================ */
    const BOT = { skill: 0.55 };
    // Places worth standing, with what to watch from there. w: who uses it.
    const SPOTS = {
      hold: [
        { x: 11.2, z: -23.6, lx: 6, lz: -6, tag: "site" }, { x: 12.3, z: -18.6, lx: 17, lz: -12.5, tag: "arch" }, { x: -3.5, z: -15, lx: 4, lz: -5, tag: "door" },
        { x: -9.6, z: -13.5, lx: 4, lz: -8, tag: "terrace", y: 3 }, { x: -15.5, z: -11.5, lx: -16, lz: -2, tag: "steps", y: 3 }, { x: 14.6, z: -11.2, lx: 21, lz: 4, tag: "long" },
        { x: -4.5, z: -24.5, lx: 6, lz: -12, tag: "back" },
      ],
      guard: [
        { x: 13, z: -23.5, lx: -6, lz: -22 }, { x: -1.5, z: -22.6, lx: 12, lz: -12 }, { x: 11, z: -8.5, lx: 2, lz: -22 }, { x: 14.5, z: -13, lx: 4, lz: -22 }, { x: -6.5, z: -8, lx: 4, lz: -22 },
      ],
      plant: [{ x: 3, z: -24.6 }, { x: 9.5, z: -24.8 }, { x: 12, z: -21.5 }, { x: 0.5, z: -21 }, { x: 6, z: -20 }],
      routes: [
        { n: "long", via: [[21.5, 12], [21.5, -11], [14.5, -12.5]] }, { n: "store", via: [[5, 13], [11.5, 1], [4, -6.5]] }, { n: "store-w", via: [[5, 13], [-2, 2], [4, -6.5]] },
        { n: "alley", via: [[-16, 8], [-16, -10], [-10, -22], [-6, -13]] }, { n: "cut", via: [[5, 13], [11.5, 4.7], [21, 0], [14.5, -12.5]] },
      ],
    };
    const teamPlan = { round: -1, route: [null, null] };
    function botReset(e) {
      e.ai = {
        path: null, pi: 0, goal: null, repathT: 0, stuckT: 0, lx: e.x, lz: e.z,
        target: -1, seen: [0, 0, 0, 0], lastSeen: [null, null, null, null], react: 0, errX: 0, errY: 0, burst: 0, rest: 0, strafe: 0, strafeT: 0,
        mode: "go", spot: null, via: [], hear: null, hearT: 0, lookYaw: e.yaw, wait: 0, planned: false, headAim: Math.random() < 0.25 + BOT.skill * 0.4, giveUp: 0,
      };
    }
    function botBuy(e) {
      // Spend like a sensible teammate: a rifle with armour when it is affordable, otherwise save or half-buy.
      const want = [];
      const rifle = e.team === TEAM_R ? "kestrel" : "halberd";
      const m = e.money;
      if (!e.prim) {
        if (m >= WEAPONS[rifle].price + 1000) want.push(rifle, "helmet");
        else if (m >= WEAPONS[rifle].price + 650) want.push(rifle, "vest");
        else if (m >= 2100 && G.losses[e.pair] >= 1) want.push("wasp", "vest");
        else if (G.round === 1 || G.round === RULES.swapAfter + 1) want.push("vest");
        else if (m >= 1500 && m < 2600 && Math.random() < 0.4) want.push("hammer", "vest");
      } else if (e.armor < 50 && m >= 650) want.push(m >= 1000 ? "helmet" : "vest");
      if (e.team === TEAM_W && m >= 3800) want.push("kit");
      for (const it of want) hostBuy(e, it);
    }
    const botSkill = () => clamp(knob("bot_skill", 55) / 100, 0.05, 1);
    bus.on("round", () => { BOT.skill = botSkill(); teamPlan.round = -1; });

    function botGo(e, x, z, why) {
      const ai = e.ai;
      if (ai.goal && Math.hypot(ai.goal.x - x, ai.goal.z - z) < 0.6 && ai.path) return;
      ai.goal = { x, z, why }; ai.path = nav.path(e.x, e.z, x, z); ai.pi = 1; ai.repathT = 0;
    }
    function botSees(e, o) {
      const dx = o.x - e.x, dz = o.z - e.z, d = Math.hypot(dx, dz);
      if (d > 80) return false;
      const want = Math.atan2(-dx, -dz), off = Math.abs(angDiff(viewYaw(e), want));
      if (off > 1.15 && d > 3.5) return false;
      const ey = eyeY(e);
      return lineClear(e.x, ey, e.z, o.x, eyeY(o), o.z) || lineClear(e.x, ey, e.z, o.x, o.y + 0.95, o.z);
    }
    // Sounds reach every bot on the other team within earshot.
    function botHear(x, z, range, team, loud) {
      if (!isHost()) return;
      for (const e of ents) if (e.bot && e.alive && e.team !== team && e.ai) {
        const d = Math.hypot(e.x - x, e.z - z);
        if (d < range && (!e.ai.hear || loud >= e.ai.hear.loud || e.ai.hearT <= 0)) { e.ai.hear = { x, z, loud }; e.ai.hearT = 2.5 + loud * 2; }
      }
    }
    bus.on("shot", (e) => botHear(e.x, e.z, 55, e.team, 2));
    bus.on("step", (e) => botHear(e.x, e.z, 13, e.team, 1));

    function botTick(e, dt) {
      const ai = e.ai || (botReset(e), e.ai);
      const b = G.bomb, w = curWeapon(e), t = now();
      if (G.phase === "freeze") { bodyTick(e, 0, 0, 0, false, dt); return; }

      /* -- eyes -- */
      let target = null, bestD = 1e9;
      for (const o of ents) {
        if (o.team === e.team || !o.alive) { ai.seen[o.slot] = 0; continue; }
        if (botSees(e, o)) {
          ai.seen[o.slot] += dt; ai.lastSeen[o.slot] = { x: o.x, z: o.z, t };
          const d = Math.hypot(o.x - e.x, o.z - e.z);
          if (d < bestD) { bestD = d; target = o; }
        } else ai.seen[o.slot] = Math.max(0, ai.seen[o.slot] - dt * 2);
      }
      const reaction = lerp(0.62, 0.2, BOT.skill) * (bestD > 30 ? 1.3 : 1) * (e.hurtT < 1 ? 0.6 : 1);
      const engaged = target && ai.seen[target.slot] >= reaction;
      if (target && ai.target !== target.slot) { ai.target = target.slot; ai.errX = (Math.random() - 0.5) * lerp(0.2, 0.06, BOT.skill); ai.errY = (Math.random() - 0.5) * lerp(0.14, 0.04, BOT.skill); ai.burst = 0; ai.rest = 0; }
      if (!target) ai.target = -1;

      /* -- what am I doing -- */
      const hasBomb = b.st === "carried" && b.c === e.slot;
      if (teamPlan.round !== G.round) { teamPlan.round = G.round; const r = SPOTS.routes; teamPlan.route[0] = r[(Math.random() * r.length) | 0]; teamPlan.route[1] = Math.random() < 0.6 ? teamPlan.route[0] : r[(Math.random() * r.length) | 0]; teamPlan.holds = SPOTS.hold.slice().sort(() => Math.random() - 0.5); }
      let wantPlant = false, wantDefuse = false;
      if (e.team === TEAM_R) {
        if (b.st === "dropped") { ai.mode = "fetch"; botGo(e, b.x, b.z, "bomb"); }
        else if (b.st === "planted") {
          if (ai.mode !== "guard") { ai.mode = "guard"; ai.spot = SPOTS.guard.slice().sort((p, q) => Math.hypot(p.x - e.x, p.z - e.z) - Math.hypot(q.x - e.x, q.z - e.z))[(Math.random() * 2) | 0]; }
          botGo(e, ai.spot.x, ai.spot.z, "guard");
        } else if (hasBomb) {
          if (ai.mode !== "plant" && ai.mode !== "route") { ai.mode = "route"; ai.via = teamPlan.route[0].via.slice(); ai.spot = SPOTS.plant[(Math.random() * SPOTS.plant.length) | 0]; }
          if (ai.mode === "route") { if (!ai.via.length) ai.mode = "plant"; else { botGo(e, ai.via[0][0], ai.via[0][1], "via"); if (Math.hypot(e.x - ai.via[0][0], e.z - ai.via[0][1]) < 1.6) ai.via.shift(); } }
          if (ai.mode === "plant") { botGo(e, ai.spot.x, ai.spot.z, "plant"); if (Math.hypot(e.x - ai.spot.x, e.z - ai.spot.z) < 0.7 && !engaged) wantPlant = true; }
          // Out of time: plant wherever the site is.
          if (G.phase === "live" && G.phaseEnd - t < 12 && inSite(e.x, e.z) && !engaged) wantPlant = true;
        } else {
          if (ai.mode !== "route" && ai.mode !== "push") { ai.mode = "route"; ai.via = teamPlan.route[e.slot % 2].via.slice(); }
          if (ai.mode === "route") { if (!ai.via.length) { ai.mode = "push"; ai.spot = SPOTS.guard[(Math.random() * SPOTS.guard.length) | 0]; } else { botGo(e, ai.via[0][0], ai.via[0][1], "via"); if (Math.hypot(e.x - ai.via[0][0], e.z - ai.via[0][1]) < 1.6) ai.via.shift(); } }
          if (ai.mode === "push") botGo(e, ai.spot.x, ai.spot.z, "push");
        }
      } else {
        if (b.st === "planted") {
          ai.mode = "retake"; botGo(e, b.x, b.z, "defuse");
          const near = Math.hypot(e.x - b.x, e.z - b.z) < 1.3;
          const mateOn = ents.some(o => o !== e && o.defusing >= 0);
          if (near && !mateOn && (!engaged || b.boomAt - t < (e.kit ? RULES.defuseKit : RULES.defuseTime) + 1.5)) wantDefuse = true;
        } else {
          if (ai.mode !== "hold") { ai.mode = "hold"; ai.spot = teamPlan.holds[e.slot % 2 === 0 ? 0 : 1]; ai.wait = 14 + Math.random() * 12; }
          botGo(e, ai.spot.x, ai.spot.z, "hold");
          if (Math.hypot(e.x - ai.spot.x, e.z - ai.spot.z) < 0.8) { ai.wait -= dt; if (ai.wait <= 0) { ai.spot = SPOTS.hold[(Math.random() * SPOTS.hold.length) | 0]; ai.wait = 10 + Math.random() * 14; } }
          // The charge was dropped: someone should watch it.
          if (b.st === "dropped" && e.slot % 2 === 1) botGo(e, b.x + 3, b.z + 2, "watch");
        }
      }
      // A noise nobody on my side made: look, and if I am only holding, go and see.
      if (ai.hearT > 0) { ai.hearT -= dt; if (ai.hearT <= 0) ai.hear = null; }

      /* -- legs -- */
      let wx = 0, wz = 0, frac = 0, moveYaw = ai.lookYaw;
      const p = ai.path;
      if (p && ai.pi < p.length) {
        let wp = p[ai.pi];
        if (Math.hypot(wp.x - e.x, wp.z - e.z) < 0.45) { ai.pi++; wp = p[Math.min(ai.pi, p.length - 1)]; }
        if (ai.pi < p.length) { const dx = wp.x - e.x, dz = wp.z - e.z, d = Math.hypot(dx, dz) || 1; wx = dx / d; wz = dz / d; frac = 1; moveYaw = Math.atan2(-dx, -dz); }
      }
      ai.repathT += dt;
      if (frac > 0) {
        if (Math.hypot(e.x - ai.lx, e.z - ai.lz) < 0.25 * dt * 60 * 0.02) ai.stuckT += dt; else ai.stuckT = 0;
        ai.lx = e.x; ai.lz = e.z;
        if (ai.stuckT > 0.7 || ai.repathT > 4) { ai.path = ai.goal ? nav.path(e.x, e.z, ai.goal.x, ai.goal.z) : null; ai.pi = 1; ai.repathT = 0; if (ai.stuckT > 0.7) { ai.stuckT = 0; ai.jump = true; } }
      }
      let jump = !!ai.jump; ai.jump = false;

      /* -- hands -- */
      let wantYaw = moveYaw, wantPitch = 0, fire = false;
      if (engaged) {
        const o = target, k = lerp(1, 0.74, o.crouchAmt), dist = Math.hypot(o.x - e.x, o.z - e.z);
        const ty = ai.headAim && dist < 28 ? eyeY(o) + 0.04 : o.y + 1.22 * k;
        // The error drifts and shrinks while the target stays in view.
        const settle = Math.exp(-dt * lerp(1.6, 4.5, BOT.skill));
        ai.errX = ai.errX * settle + (Math.random() - 0.5) * dt * lerp(0.5, 0.12, BOT.skill); ai.errY = ai.errY * settle + (Math.random() - 0.5) * dt * lerp(0.3, 0.08, BOT.skill);
        const lead = lerp(0.02, 0.09, BOT.skill);
        const ax = o.x + o.vx * lead - e.x, az = o.z + o.vz * lead - e.z;
        wantYaw = Math.atan2(-ax, -az) + ai.errX; wantPitch = Math.atan2(ty - eyeY(e), Math.hypot(ax, az)) + ai.errY;
        // Fight the recoil, but not perfectly.
        const comp = lerp(0.45, 0.92, BOT.skill);
        wantYaw += e.recX * DEG * comp; wantPitch -= e.recY * DEG * comp;
        const offYaw = Math.abs(angDiff(e.yaw, wantYaw)), offPitch = Math.abs(e.pitch - wantPitch);
        const tol = Math.max(0.012, 0.32 / Math.max(2, dist));
        if (offYaw < tol * 1.6 && offPitch < tol * 2.2) {
          if (ai.rest > 0) ai.rest -= dt;
          else { fire = true; if (ai.burst <= 0) ai.burst = w.auto ? (dist > 26 ? 2 : dist > 12 ? 4 : 8) + ((Math.random() * 3) | 0) : 1; }
        }
        // Stand still to shoot at range, shuffle up close.
        if (dist > 7) { frac = 0; e.crouch = dist > 16 && ai.seen[o.slot] > 0.9 && w.auto ? 1 : 0; }
        else { ai.strafeT -= dt; if (ai.strafeT <= 0) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeT = 0.35 + Math.random() * 0.5; } wx = Math.cos(e.yaw) * ai.strafe; wz = -Math.sin(e.yaw) * ai.strafe; frac = 0.85; e.crouch = 0; }
        ai.giveUp = 2.5;
      } else {
        e.crouch = 0;
        if (target) { const ax = target.x - e.x, az = target.z - e.z; wantYaw = Math.atan2(-ax, -az); wantPitch = Math.atan2(target.y + 1.2 - eyeY(e), Math.hypot(ax, az)); frac *= 0.5; }
        else if (ai.giveUp > 0 && ai.target < 0) { ai.giveUp -= dt; }
        else if (ai.hear && (ai.mode === "hold" || ai.mode === "guard" || frac === 0)) { wantYaw = Math.atan2(-(ai.hear.x - e.x), -(ai.hear.z - e.z)); }
        else if (frac === 0 && ai.spot && ai.spot.lx !== undefined) { wantYaw = Math.atan2(-(ai.spot.lx - e.x), -(ai.spot.lz - e.z)) + Math.sin(t * 0.7 + e.slot) * 0.35; }
        // Out of sight and low: reload.
        const a = e.ammo[e.cur];
        if (a && a[0] < w.mag * 0.4 && e.reloadT <= 0) startReload(e);
        if (e.prim && e.cur !== e.prim && e.ammo[e.prim][0] + e.ammo[e.prim][1] > 0) switchWeapon(e, e.prim);
      }
      const turn = lerp(5.5, 11, BOT.skill);
      e.yaw = dampAngle(e.yaw, wantYaw, engaged ? turn : 6, dt); e.pitch = damp(e.pitch, wantPitch, engaged ? turn : 6, dt);
      ai.lookYaw = e.yaw;

      if (wantPlant || wantDefuse) { frac = 0; }
      bodyTick(e, wx, wz, frac, jump, dt);
      if (wantPlant) hostAct(e, "plant", true); else if (e.planting >= 0 && (engaged && e.hurtT < 0.5)) hostAct(e, "plant", false);
      if (wantDefuse) hostAct(e, "defuse", true);

      if (fire) {
        const a = e.ammo[e.cur];
        if (a && a[0] <= 0) { if (e.cur === e.prim && e.sec && e.ammo[e.sec][0] > 0 && bestD < 14) switchWeapon(e, e.sec); else startReload(e); }
        else if (canFire(e)) { fireShot(e, true); ai.burst--; if (ai.burst <= 0) ai.rest = w.auto ? lerp(0.45, 0.22, BOT.skill) + Math.random() * 0.25 : w.interval * (1.1 + Math.random() * lerp(1.2, 0.3, BOT.skill)); }
      }
    }

    /* ================================================================ *
     * ROOMS
     * Each phone moves its own player and streams the pose. The host adds its bots to its
     * stream, judges everything that matters and sends it out as ordered events; the whole
     * match also sits in one host-only state key so a late joiner or a new host carries on.
     * Without a room (or before everyone is ready) all of this is skipped and the game is
     * simply local.
     * ================================================================ */
    const AUTH = { rs: 1, go: 1, dmg: 1, kill: 1, buy: 1, nobuy: 1, bomb: 1, act: 1, end: 1, over: 1, seat: 1 };
    const REQ = { hit: 1, buyreq: 1, actreq: 1, drop: 1 };
    Object.assign(net, { inRoom: false, seq: 0, snapT: -1, lastSnap: 0, hostId: null, sendFail: 0 });

    function netSend(type, data) {
      if (!net.live) return;
      if (AUTH[type]) data = Object.assign({ q: ++net.seq }, data);
      if (!net.room.send(type, data)) net.sendFail++;
    }
    function netSnapshotSoon() { if (net.live && net.host && net.snapT < 0) net.snapT = 0.2; }
    function netWriteSnapshot() {
      net.snapT = -1;
      if (!net.live || !net.host) return;
      const snap = Object.assign(packMatch(), { q: net.seq });
      Promise.resolve(net.room.state.set("m/s", snap)).then((r) => { if (r && !r.ok && r.reason !== "host-only" && net.live && net.host) net.snapT = 0.5; }).catch(() => {});
    }
    function resolveMySlot() {
      if (!net.live || !net.room.me) { mySlot = 0; return; }
      const mine = ents.find(e => !e.bot && e.pid === net.room.me.id);
      mySlot = mine ? mine.slot : -1;
    }
    function adoptSnapshot(m) {
      if (!m || typeof m !== "object" || !Array.isArray(m.s)) return false;
      if (m.q !== undefined && m.q < net.seq && m.id === G.matchId) return false;       // older than what events already told us
      const fresh = m.id !== G.matchId || !G.started;
      applyMatch(m); G.started = true;
      if (m.q !== undefined) net.seq = m.q;
      resolveMySlot();
      if (fresh) { fx.clearRound(); bus.emit("sync"); }
      return true;
    }
    function becomeHost() {
      // Carry on from what this phone already knows.
      for (const e of ents) if (e.bot) { e.buf.length = 0; if (e.alive) botReset(e); }
      if (G.phase === "idle" || !G.started) hostNewMatch(); else { hostSeatPlayers(false); hostEmit("seat", { m: packMatch() }); }
      netWriteSnapshot();
    }
    function enterRoomMatch() {
      net.seq = 0; G.started = false; G.phase = "idle";
      for (const e of ents) { e.alive = false; e.buf.length = 0; }
      const snap = net.room.state.get("m/s");
      if (snap && snap.ph && snap.ph !== "idle") { adoptSnapshot(snap); if (net.host) becomeHost(); }
      else if (net.host) hostNewMatch();
      resolveMySlot();
      bus.emit("netmode");
    }
    function leaveRoomMatch() {
      // Back to a local game against bots.
      for (const e of ents) { e.bot = true; e.pid = null; e.name = ""; e.buf.length = 0; }
      mySlot = 0; G.started = false;
      bus.emit("netmode");
      startLocalMatch();
    }
    function netRefresh() {
      const room = net.room;
      const inRoom = !!room && room.status === "live" && !!room.me;
      const started = inRoom && (room.lobby ? !!room.lobby.started : true);
      const wasHost = net.host, wasLive = net.live;
      net.inRoom = inRoom;
      net.host = inRoom ? !!room.me.isHost : true;
      if (inRoom) { const h = room.players.find(p => p.isHost); net.hostId = h ? h.id : null; }
      if (started && !wasLive) { net.live = true; enterRoomMatch(); }
      else if (!started && wasLive) { net.live = false; net.host = true; leaveRoomMatch(); }
      else if (net.live && net.host && !wasHost) becomeHost();
      bus.emit("roster");
    }
    function netInit() {
      const room = ctx.room;
      if (!room || typeof room.on !== "function") return;
      net.room = room;
      room.on("status", netRefresh);
      room.on("host", netRefresh);
      room.on("join", () => { netRefresh(); if (net.live && net.host) { netSnapshotSoon(); } });
      room.on("leave", (ev) => {
        netRefresh();
        if (net.live && net.host && ev && ev.player) {
          const e = ents.find(o => o.pid === ev.player.id);
          if (e) { e.bot = true; e.pid = null; e.name = ""; e.buf.length = 0; hostSeatPlayers(false); if (e.alive) botReset(e); hostEmit("seat", { m: packMatch() }); }
        }
      });
      room.on("event", (ev) => {
        if (!net.inRoom || !ev) return;
        const type = ev.type, d = ev.data || {};
        if (AUTH[type]) {
          const h = net.room.players.find(p => p.isHost);
          if (!h || ev.from !== h.id || net.host) return;
          if (!net.live) { net.live = true; G.started = false; for (const e of ents) e.buf.length = 0; }
          if (d.q !== undefined) { if (d.q <= net.seq && type !== "rs") return; net.seq = d.q; }
          reducers[type](d);
          if (type === "rs" || type === "seat") resolveMySlot();
        } else if (REQ[type] && net.live && net.host) {
          const e = ents.find(o => !o.bot && o.pid === ev.from);
          if (e) hostRequest(e.slot, type, d);
        }
      });
      room.on("state", (ev) => { if (ev && ev.key === "m/s" && net.inRoom && !net.host && ev.value) adoptSnapshot(ev.value); });
      if (room.lobby && typeof room.lobby.on === "function") { room.lobby.on("started", netRefresh); room.lobby.on("state", netRefresh); }
      netRefresh();
    }

    /* ---- poses on the wire ---- */
    const packPose = (e) => [e.slot, Math.round(e.x * 100), Math.round(e.y * 100), Math.round(e.z * 100), Math.round(viewYaw(e) * 1000), Math.round(viewPitch(e) * 1000),
      (e.crouch ? 1 : 0) | (e.ground ? 2 : 0) | (e.scoped ? 4 : 0) | (e.reloadT > 0 ? 8 : 0) | (e.noisy ? 16 : 0) | (e.alive ? 32 : 0), WEAPONS[e.cur].n, e.shots];
    function pushPose(p, t) {
      if (!Array.isArray(p) || p.length < 9) return;
      const e = ents[p[0]]; if (!e) return;
      const b = e.buf, last = b[b.length - 1];
      if (last && t <= last.t) return;
      b.push({ t, x: p[1] / 100, y: p[2] / 100, z: p[3] / 100, yaw: p[4] / 1000, pitch: p[5] / 1000, fl: p[6], w: p[7], shots: p[8] });
      if (b.length > 24) b.shift();
      const late = net.room.now() / 1000 - t;
      e.late = e.late === undefined ? late : lerp(e.late, late, 0.1);
    }
    function netTick(dt) {
      if (net.snapT >= 0) { net.snapT -= dt; if (net.snapT < 0) netWriteSnapshot(); }
      if (!net.live) return;
      const room = net.room, me = meEnt();
      // Out: my pose, plus the bots when I am the host.
      const frame = { p: me ? packPose(me) : null };
      if (net.host) { frame.b = []; for (const e of ents) if (e.bot && e.alive) frame.b.push(packPose(e)); }
      room.me.stream.set(frame);
      // In: everyone else's newest frame.
      for (const p of room.players) {
        if (p.isYou) continue;
        const f = room.player(p.id).stream.latest();
        if (!f || !f.v) continue;
        const t = (f.sent != null ? f.sent : f.at) / 1000;
        if (f.v.p) { const e = ents[f.v.p[0]]; if (e && !e.bot && e.pid === p.id) pushPose(f.v.p, t); }
        if (p.isHost && Array.isArray(f.v.b)) for (const bp of f.v.b) { const e = ents[bp[0]]; if (e && e.bot) pushPose(bp, t); }
      }
    }
    // Put a remote body where it was a moment ago, between two frames it sent.
    function tickRemote(e, dt) {
      const b = e.buf;
      if (!b.length) return;
      const delay = clamp((e.late || 0.08) + 0.075, 0.09, 0.4);
      const t = net.room.now() / 1000 - delay;
      let i = b.length - 1;
      while (i > 0 && b[i].t > t) i--;
      const a = b[i], n = b[i + 1];
      let x, y, z, yaw, pitch, src = a;
      if (n && n.t > a.t) { const f = clamp01((t - a.t) / (n.t - a.t)); x = lerp(a.x, n.x, f); y = lerp(a.y, n.y, f); z = lerp(a.z, n.z, f); yaw = a.yaw + angDiff(a.yaw, n.yaw) * f; pitch = lerp(a.pitch, n.pitch, f); src = f > 0.5 ? n : a; }
      else { x = a.x; y = a.y; z = a.z; yaw = a.yaw; pitch = a.pitch; }
      // A jump this big is a respawn, not a walk.
      if (Math.hypot(x - e.x, z - e.z) > 6) { e.px = x; e.py = y; e.pz = z; }
      e.vx = (x - e.x) / Math.max(dt, 1e-3); e.vz = (z - e.z) / Math.max(dt, 1e-3);
      e.px = e.x = x; e.py = e.y = y; e.pz = e.z = z; e.yaw = yaw; e.pitch = pitch; e.recX = 0; e.recY = 0;
      e.speed = lerp(e.speed, Math.min(8, hypot2(e.vx, e.vz)), 0.25);
      e.crouch = src.fl & 1; e.ground = !!(src.fl & 2); e.scoped = !!(src.fl & 4); e.noisy = !!(src.fl & 16);
      e.crouchAmt = approach(e.crouchAmt, e.crouch, dt * 7);
      const wid = WEAPON_IDS[src.w]; if (wid && wid !== e.cur) { e.cur = wid; if (!e.ammo[wid]) e.ammo[wid] = [WEAPONS[wid].mag, WEAPONS[wid].reserve]; bus.emit("switch", e); }
      // Their shots, replayed for the eyes and ears only.
      if (src.shots > e.shots) {
        let n2 = Math.min(3, src.shots - e.shots);
        if (src.shots - e.shots > 12) { e.shots = src.shots; n2 = 0; }
        while (n2-- > 0 && e.alive) { e.shots++; fireShot(e, false); }
        if (e.shots < src.shots && src.shots - e.shots > 6) e.shots = src.shots;
      }
      if (e.noisy && e.ground && e.speed > 1) { e.stepAcc += e.speed * dt; if (e.stepAcc > 1.85) { e.stepAcc = 0; bus.emit("step", e, 0); } }
      e.hurtT += dt;
    }

    /* ================================================================ *
     * HUD, CONTROLS AND SCREENS
     * One DOM layer over the canvas. Text and controls sit inside the content safe area;
     * the stick and FIRE use the bottom corners beside Plethora's logo button.
     * ================================================================ */
    const HUD_CSS = `
.sf{position:absolute;inset:0;overflow:hidden;color:#f4efe4;font-family:"SF Inter",system-ui,sans-serif;font-size:13px;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;touch-action:none}
.sf *{box-sizing:border-box}
.sf b,.sf .n{font-family:"SF Bebas","SF Inter",sans-serif;font-weight:400;letter-spacing:.04em}
.sf [hidden]{display:none!important}
.sf-top{position:absolute;left:50%;top:calc(var(--st) + 6px);transform:translateX(-50%);display:flex;align-items:center;gap:10px;text-shadow:0 1px 3px rgba(0,0,0,.7)}
.sf-top .sc{font-size:30px;line-height:1;min-width:20px;text-align:center}
.sf-top .sc.r{color:#f2a03d}.sf-top .sc.w{color:#6aa3f0}
.sf-top .tm{font-size:26px;line-height:1;min-width:58px;text-align:center;padding:3px 8px 1px;background:rgba(12,14,16,.55);border-bottom:2px solid rgba(244,239,228,.5)}
.sf-top .tm.hot{color:#ff5a3c;border-color:#ff5a3c}
.sf-top .pips{display:flex;gap:3px}.sf-top .pips i{width:7px;height:12px;background:currentColor;opacity:.95}.sf-top .pips i.dead{opacity:.22}
.sf-top .side{display:flex;align-items:center;gap:6px}.sf-top .side.r{color:#f2a03d}.sf-top .side.w{color:#6aa3f0}
.sf-radar{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 6px);width:108px;height:108px;border-radius:50%;overflow:hidden;background:rgba(14,16,18,.62);border:1.5px solid rgba(244,239,228,.35)}
.sf-radar svg{position:absolute;left:0;top:0;overflow:visible;transform-origin:0 0}
.sf-radar .me{position:absolute;left:50%;top:50%;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:11px solid #f4efe4;transform:translate(-50%,-60%)}
.sf-zone{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 118px);width:108px;text-align:center;font-size:11px;letter-spacing:.14em;text-transform:uppercase;opacity:.85;text-shadow:0 1px 3px #000}
.sf-feed{position:absolute;right:calc(var(--sr) + 10px);top:calc(var(--st) + 8px);display:flex;flex-direction:column;align-items:flex-end;gap:3px;pointer-events:none}
.sf-feed div{padding:3px 7px;background:rgba(12,14,16,.6);font-size:12px;white-space:nowrap;border-right:2px solid transparent}
.sf-feed .r{color:#f2a03d}.sf-feed .w{color:#6aa3f0}.sf-feed .me{border-right-color:#f4efe4;background:rgba(40,30,20,.78)}
.sf-feed em{font-style:normal;opacity:.7;margin:0 5px;color:#f4efe4}
.sf-msg{position:absolute;left:50%;top:24%;transform:translateX(-50%);width:86%;text-align:center;pointer-events:none;text-shadow:0 2px 10px rgba(0,0,0,.85);opacity:0;transition:opacity .25s}
.sf-msg.on{opacity:1}
.sf-msg b{display:block;font-size:40px;line-height:1}
.sf-msg span{display:block;margin-top:6px;font-size:14px}
.sf-role{position:absolute;left:50%;top:calc(var(--st) + 52px);transform:translateX(-50%);padding:5px 10px;background:rgba(12,14,16,.6);font-size:12px;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .3s}
.sf-role.on{opacity:1}
.sf-role i{font-style:normal;font-weight:700}
.sf-cross{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none}
.sf-cross i{position:absolute;background:#f4efe4;box-shadow:0 0 0 1px rgba(0,0,0,.55)}
.sf-cross .u,.sf-cross .d{width:2px;height:8px;left:-1px}.sf-cross .l,.sf-cross .rt{width:8px;height:2px;top:-1px}
.sf-cross .u{bottom:var(--gap)}.sf-cross .d{top:var(--gap)}.sf-cross .l{right:var(--gap)}.sf-cross .rt{left:var(--gap)}
.sf-cross .c{width:2px;height:2px;left:-1px;top:-1px}
.sf-hit{position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;pointer-events:none;opacity:0}
.sf-hit:before,.sf-hit:after{content:"";position:absolute;left:12px;top:0;width:2px;height:26px;background:#fff;transform:rotate(45deg)}
.sf-hit:after{transform:rotate(-45deg)}
.sf-hit.kill:before,.sf-hit.kill:after{background:#ff5a3c}
.sf-hurt{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none;opacity:0}
.sf-hurt i{position:absolute;left:-34px;top:-118px;width:68px;height:10px;background:#ff3d2e;clip-path:polygon(0 100%,50% 0,100% 100%)}
.sf-vig{position:absolute;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at center,rgba(255,40,20,0) 45%,rgba(255,40,20,.5) 100%)}
.sf-stat{position:absolute;left:50%;bottom:calc(var(--sb) + 6px);transform:translateX(-50%);display:flex;align-items:flex-end;gap:16px;text-shadow:0 1px 4px rgba(0,0,0,.8);pointer-events:none;white-space:nowrap}
.sf-stat .hp{font-size:34px;line-height:.9}.sf-stat .hp.low{color:#ff5a3c}
.sf-stat .ar{font-size:20px;line-height:1;opacity:.9}
.sf-stat .am{font-size:34px;line-height:.9}.sf-stat .am small{font-size:17px;opacity:.75;font-family:inherit}
.sf-stat .lab{display:block;font-family:"SF Inter",sans-serif;font-size:9px;letter-spacing:.16em;opacity:.7;margin-bottom:3px}
.sf-stat .col{text-align:center}
.sf-money{position:absolute;left:calc(var(--sl) + 12px);top:calc(var(--st) + 140px);font-size:22px;color:#b7e08a;text-shadow:0 1px 4px #000}
.sf-wep{position:absolute;right:calc(var(--sr) + 12px);bottom:calc(var(--eb) + 232px);text-align:right;font-size:11px;letter-spacing:.12em;text-transform:uppercase;opacity:.9;text-shadow:0 1px 3px #000;pointer-events:none}
.sf-btn{position:absolute;display:flex;align-items:center;justify-content:center;border:1.5px solid rgba(244,239,228,.55);background:rgba(14,16,18,.38);color:#f4efe4;border-radius:50%;font-size:11px;letter-spacing:.1em;pointer-events:auto}
.sf-btn.on{background:rgba(244,239,228,.3)}
.sf-btn svg{width:46%;height:46%;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.sf-fire{right:calc(var(--sr) + 16px);bottom:calc(var(--eb) + 44px);width:84px;height:84px;border-width:2px;border-color:#f4efe4;background:rgba(200,60,40,.32)}
.sf-fire.on{background:rgba(230,80,50,.6)}
.sf-jump{right:calc(var(--sr) + 22px);bottom:calc(var(--eb) + 146px);width:54px;height:54px}
.sf-crouch{right:calc(var(--sr) + 114px);bottom:calc(var(--eb) + 40px);width:50px;height:50px}
.sf-reload{right:calc(var(--sr) + 108px);bottom:calc(var(--eb) + 106px);width:48px;height:48px}
.sf-swap{right:calc(var(--sr) + 84px);bottom:calc(var(--eb) + 168px);width:48px;height:48px}
.sf-scope{right:calc(var(--sr) + 152px);bottom:calc(var(--eb) + 152px);width:48px;height:48px}
.sf-use{position:absolute;left:50%;bottom:calc(var(--sb) + 58px);transform:translateX(-50%);min-width:170px;padding:12px 16px 10px;text-align:center;border:2px solid #f4efe4;background:rgba(14,16,18,.6);font-size:20px;pointer-events:auto;overflow:hidden}
.sf-use i{position:absolute;left:0;bottom:0;height:4px;width:100%;background:#f2a03d;transform-origin:0 50%;transform:scaleX(var(--p))}
.sf-buybtn{position:absolute;left:calc(var(--sl) + 12px);top:calc(var(--st) + 170px);padding:8px 12px 6px;border:1.5px solid #b7e08a;color:#b7e08a;background:rgba(14,16,18,.6);font-size:18px;pointer-events:auto}
.sf-stick{position:absolute;width:112px;height:112px;margin:-56px 0 0 -56px;border-radius:50%;border:1.5px solid rgba(244,239,228,.4);background:rgba(14,16,18,.2);pointer-events:none}
.sf-stick i{position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(244,239,228,.5)}
.sf-tag{position:absolute;left:0;top:0;pointer-events:none;white-space:nowrap;font-size:11px;font-weight:600;text-shadow:0 1px 3px #000;will-change:transform}
.sf-tag span{display:block;transform:translate(-50%,-100%);padding-bottom:8px}
.sf-tag span:after{content:"";position:absolute;left:50%;bottom:0;margin-left:-4px;border-left:4px solid transparent;border-right:4px solid transparent;border-top:6px solid currentColor}
.sf-panel{position:absolute;left:var(--sl);right:var(--sr);bottom:0;padding:14px 14px calc(var(--sb) + 10px);background:rgba(13,15,17,.93);border-top:2px solid rgba(244,239,228,.4);pointer-events:auto}
.sf-panel h3{margin:0 0 8px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:24px;letter-spacing:.06em;display:flex;justify-content:space-between;align-items:baseline}
.sf-panel h3 span{color:#b7e08a}
.sf-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}
.sf-item{padding:9px 10px 8px;border:1.5px solid rgba(244,239,228,.3);background:rgba(244,239,228,.06);text-align:left;color:inherit;font:inherit;pointer-events:auto}
.sf-item b{display:block;font-size:19px;line-height:1}.sf-item small{display:block;font-size:10px;opacity:.7;margin-top:3px;letter-spacing:.04em}
.sf-item .p{float:right;color:#b7e08a;font-family:"SF Bebas",sans-serif;font-size:17px}
.sf-item.no{opacity:.38}.sf-item.own{border-color:#b7e08a}.sf-item.best{grid-column:1/3;border-color:#f2a03d;background:rgba(242,160,61,.14)}
.sf-close{margin-top:9px;width:100%;padding:10px;border:1.5px solid rgba(244,239,228,.4);background:none;color:inherit;font-family:"SF Bebas",sans-serif;font-size:18px;letter-spacing:.08em;pointer-events:auto}
.sf-menu{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;padding:0 22px calc(var(--sb) + 18px);background:linear-gradient(180deg,rgba(10,10,10,0) 30%,rgba(10,10,10,.72) 78%);pointer-events:auto}
.sf-menu h1{margin:0;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:84px;line-height:.86;letter-spacing:.02em;text-shadow:0 3px 18px rgba(0,0,0,.6)}
.sf-menu p{margin:10px 0 18px;font-size:14px;max-width:290px;line-height:1.35;text-shadow:0 1px 6px #000}
.sf-go{padding:15px 0 12px;border:2px solid #f4efe4;background:#f2a03d;color:#16110a;font-family:"SF Bebas",sans-serif;font-size:26px;letter-spacing:.08em;text-align:center}
.sf-row{display:flex;gap:8px;margin-top:8px}
.sf-row button{flex:1;padding:11px 0 9px;border:1.5px solid rgba(244,239,228,.55);background:rgba(14,16,18,.5);color:#f4efe4;font-family:"SF Bebas",sans-serif;font-size:17px;letter-spacing:.08em}
.sf-tagline{font-size:10px;letter-spacing:.2em;opacity:.55;margin-top:10px;text-align:center}
.sf-end{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:calc(var(--st) + 10px) 18px calc(var(--sb) + 10px);background:rgba(10,11,12,.86);pointer-events:auto}
.sf-end h2{margin:0 0 4px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:52px;line-height:.9}
.sf-end .why{font-size:14px;margin-bottom:14px;opacity:.85}
.sf-team{margin-bottom:10px;border-left:3px solid currentColor;padding-left:10px}
.sf-team h4{margin:0 0 4px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:20px;letter-spacing:.06em;display:flex;justify-content:space-between}
.sf-team .pl{display:flex;justify-content:space-between;font-size:13px;color:#f4efe4;padding:3px 0}
.sf-team .pl i{font-style:normal;opacity:.6;font-size:11px;margin-left:6px}
.sf-team .pl.you{font-weight:700}
.sf-board{margin:6px 0 12px;font-size:12px;opacity:.9}
.sf-board div{display:flex;justify-content:space-between;padding:2px 0}
.sf-spec{position:absolute;left:50%;bottom:calc(var(--sb) + 70px);transform:translateX(-50%);padding:6px 12px;background:rgba(12,14,16,.65);font-size:12px;letter-spacing:.08em;pointer-events:none;white-space:nowrap}
.sf-scopev{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at center,rgba(0,0,0,0) 0,rgba(0,0,0,0) 34%,rgba(0,0,0,.96) 34.6%)}
.sf-scopev:before,.sf-scopev:after{content:"";position:absolute;background:rgba(10,10,10,.9)}
.sf-scopev:before{left:50%;top:0;width:1.5px;height:100%;margin-left:-.75px}.sf-scopev:after{top:50%;left:0;height:1.5px;width:100%;margin-top:-.75px}
.sf-hint{position:absolute;left:50%;top:60%;transform:translateX(-50%);padding:7px 12px;background:rgba(12,14,16,.7);border-left:3px solid #f2a03d;font-size:13px;pointer-events:none;white-space:nowrap;opacity:0;transition:opacity .3s}
.sf-hint.on{opacity:1}
.sf-set .sf-item{display:flex;justify-content:space-between;align-items:center}
`;
    const ICON = {
      jump: '<svg viewBox="0 0 24 24"><path d="M12 19V6M6 11l6-6 6 6"/></svg>',
      crouch: '<svg viewBox="0 0 24 24"><path d="M12 5v13M6 13l6 6 6-6"/></svg>',
      reload: '<svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4"/></svg>',
      swap: '<svg viewBox="0 0 24 24"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg>',
      scope: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/></svg>',
    };
    const ui = ctx.createRoot({ layer: "overlay", touchAction: "none" });
    ui.className = "sf";
    ui.innerHTML = `<style>${HUD_CSS}</style>
<div data-hud hidden>
  <div class="sf-vig" data-vig></div>
  <div class="sf-scopev" data-scopev hidden></div>
  <div class="sf-top"><div class="side" data-sidel><span class="pips" data-pl></span><span class="sc n" data-sl>0</span></div><div class="tm n" data-tm>0:00</div><div class="side" data-sider><span class="sc n" data-sr>0</span><span class="pips" data-pr></span></div></div>
  <div class="sf-radar"><svg data-rsvg></svg><div class="me"></div></div>
  <div class="sf-zone" data-zone></div>
  <div class="sf-money n" data-money></div>
  <div class="sf-feed" data-feed></div>
  <div class="sf-role" data-role></div>
  <div class="sf-msg" data-msg><b></b><span></span></div>
  <div class="sf-hint" data-hint></div>
  <div class="sf-cross" data-cross><i class="u"></i><i class="d"></i><i class="l"></i><i class="rt"></i><i class="c"></i></div>
  <div class="sf-hit" data-hit></div>
  <div class="sf-hurt" data-hurt><i></i></div>
  <div class="sf-tag" data-tag hidden><span></span></div>
  <div class="sf-stat" data-stat><div class="col"><span class="lab">HEALTH</span><span class="hp n" data-hp>100</span></div><div class="col"><span class="lab">VEST</span><span class="ar n" data-ar>0</span></div><div class="col"><span class="lab" data-wname>SIDEARM</span><span class="am n" data-am>13<small> / 39</small></span></div></div>
  <div class="sf-spec" data-spec hidden></div>
  <div data-pad>
    <div class="sf-stick" data-stick hidden><i></i></div>
    <div class="sf-btn sf-fire n" data-b="fire">FIRE</div>
    <div class="sf-btn sf-jump" data-b="jump">${ICON.jump}</div>
    <div class="sf-btn sf-crouch" data-b="crouch">${ICON.crouch}</div>
    <div class="sf-btn sf-reload" data-b="reload">${ICON.reload}</div>
    <div class="sf-btn sf-swap" data-b="swap">${ICON.swap}</div>
    <div class="sf-btn sf-scope" data-b="scope" hidden>${ICON.scope}</div>
    <div class="sf-use n" data-b="use" hidden><span data-uset>HOLD TO PLANT</span><i></i></div>
    <div class="sf-buybtn n" data-b="buy" hidden>BUY</div>
  </div>
  <div class="sf-panel" data-buy hidden></div>
</div>
<div class="sf-end" data-end hidden></div>
<div class="sf-menu" data-menu>
  <h1>SHORT<br>FUSE</h1>
  <p>Two against two. Raiders plant the charge at the dye yard. Wardens stop them, or cut it in time.</p>
  <div class="sf-go" data-b="play">TAP TO PLAY</div>
  <div class="sf-row"><button data-b="together" hidden>PLAY TOGETHER</button><button data-b="settings">SETTINGS</button></div>
  <div class="sf-tagline">${BUILD_TAG}</div>
</div>
<div class="sf-panel sf-set" data-set hidden></div>`;
    const $ = (sel) => ui.querySelector(sel);
    const el = {
      hud: $("[data-hud]"), menu: $("[data-menu]"), end: $("[data-end]"), buy: $("[data-buy]"), set: $("[data-set]"), pad: $("[data-pad]"),
      sl: $("[data-sl]"), sr: $("[data-sr]"), sidel: $("[data-sidel]"), sider: $("[data-sider]"), pl: $("[data-pl]"), pr: $("[data-pr]"), tm: $("[data-tm]"),
      rsvg: $("[data-rsvg]"), zone: $("[data-zone]"), money: $("[data-money]"), feed: $("[data-feed]"), role: $("[data-role]"), msg: $("[data-msg]"), hint: $("[data-hint]"),
      cross: $("[data-cross]"), hit: $("[data-hit]"), hurt: $("[data-hurt]"), vig: $("[data-vig]"), tag: $("[data-tag]"), hp: $("[data-hp]"), ar: $("[data-ar]"), am: $("[data-am]"), wname: $("[data-wname]"),
      spec: $("[data-spec]"), stick: $("[data-stick]"), fire: $('[data-b="fire"]'), use: $('[data-b="use"]'), uset: $("[data-uset]"), buybtn: $('[data-b="buy"]'), scope: $('[data-b="scope"]'), scopev: $("[data-scopev]"),
      together: $('[data-b="together"]'), stat: $("[data-stat]"),
    };
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    // Safe areas into CSS variables (with the fallbacks an older app needs).
    function layoutUi() {
      const a = ctx.contentSafeArea ?? ctx.safeArea ?? { top: 0, right: 0, bottom: 120, left: 0 };
      const s = ctx.safeArea ?? a;
      ui.style.setProperty("--st", a.top + "px"); ui.style.setProperty("--sb", a.bottom + "px");
      ui.style.setProperty("--sl", a.left + "px"); ui.style.setProperty("--sr", a.right + "px");
      // The bottom corners beside the logo are free, but the strip the phone uses for its home swipe is not.
      ui.style.setProperty("--eb", Math.max(s.bottom, ctx.contentSafeArea ? 0 : a.bottom) + "px");
    }
    bus.on("resize", layoutUi);

    // The radar: the map's walls as an SVG that turns around the player.
    const RADAR_S = 2.3;
    (function buildRadar() {
      let s = "";
      for (const c of BOXES) { if (c.y1 - c.y0 < 0.9 || c.y0 > 2 || c.clipOnly) continue; const tall = c.y1 > 4.2; s += `<rect x="${(c.x0 * RADAR_S).toFixed(1)}" y="${(c.z0 * RADAR_S).toFixed(1)}" width="${((c.x1 - c.x0) * RADAR_S).toFixed(1)}" height="${((c.z1 - c.z0) * RADAR_S).toFixed(1)}" fill="${tall ? "#d9d2c0" : c.y1 > 2.5 ? "#8f8672" : "#6d675a"}" opacity="${tall ? 0.85 : 0.7}"/>`; }
      const st = MAP.site;
      s += `<rect x="${st.x0 * RADAR_S}" y="${st.z0 * RADAR_S}" width="${(st.x1 - st.x0) * RADAR_S}" height="${(st.z1 - st.z0) * RADAR_S}" fill="#f2a03d" opacity=".28"/>`;
      s += `<g data-dots></g>`;
      el.rsvg.innerHTML = s;
    })();
    const rdots = el.rsvg.querySelector("[data-dots]");

    /* ---- messages ---- */
    let msgT = 0, hintT = 0, roleT = 0, hitT = 0, hurtT = 0, hurtYaw = 0;
    function banner(title, sub, sec) { el.msg.firstElementChild.textContent = title; el.msg.lastElementChild.textContent = sub || ""; el.msg.classList.add("on"); msgT = sec || 2.6; }
    function hint(text, sec) { el.hint.textContent = text; el.hint.classList.add("on"); hintT = sec || 3.5; }
    function feed(html, mine) { const d = document.createElement("div"); d.innerHTML = html; if (mine) d.className = "me"; el.feed.appendChild(d); while (el.feed.children.length > 4) el.feed.firstElementChild.remove(); d._t = 5.5; }
    const nameHtml = (e) => `<span class="${e.team === TEAM_R ? "r" : "w"}">${esc(e.name)}${e.bot ? " <small>BOT</small>" : ""}</span>`;

    /* ---- screens ---- */
    const view2 = { screen: "menu", buy: false, set: false };
    function showScreen(name) {
      view2.screen = name;
      el.menu.hidden = name !== "menu"; el.hud.hidden = name === "menu"; if (name !== "end") el.end.hidden = true;
    }
    function openBuy(on) {
      const e = meEnt();
      view2.buy = !!on && !!e && e.alive;
      el.buy.hidden = !view2.buy; el.pad.hidden = view2.buy;
      if (view2.buy) renderBuy();
    }
    function bestBuy(e) {
      const rifle = e.team === TEAM_R ? "kestrel" : "halberd", out = [];
      let m = e.money;
      const add = (id, price) => { if (m >= price) { out.push(id); m -= price; return true; } return false; };
      if (!e.prim) { if (!add(rifle, WEAPONS[rifle].price)) { if (m >= 1900) add("wasp", WEAPONS.wasp.price); } }
      if (e.armor < 100) { if (!add("helmet", GEAR.helmet.price)) add("vest", GEAR.vest.price); } else if (!e.helmet) add("helmet", GEAR.helmet.price - GEAR.vest.price);
      if (e.team === TEAM_W && !e.kit && out.length && m >= 400) add("kit", 400);
      return { items: out, cost: e.money - m };
    }
    function renderBuy() {
      const e = meEnt(); if (!e) return;
      const item = (id, name, sub, price, ok, own) => `<button class="sf-item${ok ? "" : " no"}${own ? " own" : ""}" data-b="item" data-i="${id}"><span class="p">${own ? "OWNED" : "$" + price}</span><b>${name}</b><small>${sub}</small></button>`;
      const best = bestBuy(e);
      let h = `<h3>BUY <span>$${e.money}</span></h3><div class="sf-grid">`;
      if (best.items.length) h += `<button class="sf-item best" data-b="best"><span class="p">$${best.cost}</span><b>QUICK BUY</b><small>${best.items.map(i => (WEAPONS[i] || GEAR[i]).name).join(" + ")}</small></button>`;
      const rifle = e.team === TEAM_R ? "kestrel" : "halberd";
      const w = (id, sub) => item(id, WEAPONS[id].name.toUpperCase(), sub, WEAPONS[id].price, e.money >= WEAPONS[id].price, e.prim === id || e.sec === id);
      h += w(rifle, e.team === TEAM_R ? "Rifle. One shot to the head." : "Rifle. Steady and quick.") + w("wasp", "SMG. Good on the move.") + w("longbow", "Bolt rifle. One hit.") + w("hammer", "Heavy pistol.");
      h += item("vest", "VEST", "Body armour.", GEAR.vest.price, e.money >= GEAR.vest.price, e.armor >= 100);
      h += item("helmet", "VEST + HELMET", "Head too.", e.armor >= 100 ? 350 : 1000, e.money >= (e.armor >= 100 ? 350 : 1000), e.armor >= 100 && e.helmet);
      if (e.team === TEAM_W) h += item("kit", "DEFUSE KIT", "Cut it in half the time.", 400, e.money >= 400, e.kit);
      h += `</div><button class="sf-close" data-b="closebuy">READY</button>`;
      el.buy.innerHTML = h;
    }
    function renderSettings() {
      const row = (k, name, val) => `<button class="sf-item" data-b="set" data-i="${k}"><b>${name}</b><span class="p">${val}</span></button>`;
      el.set.innerHTML = `<h3>SETTINGS</h3><div class="sf-grid">${row("sens", "AIM SPEED", settings.sens.toFixed(1) + "x")}${row("sound", "SOUND", settings.sound ? "ON" : "OFF")}${row("haptics", "BUZZ", settings.haptics ? "ON" : "OFF")}${row("autoFire", "AUTO FIRE", settings.autoFire ? "ON" : "OFF")}</div><button class="sf-close" data-b="closeset">DONE</button>`;
    }
    function renderEnd() {
      const o = G.over; if (!o) return;
      const myPair = mySlot >= 0 ? ents[mySlot].pair : -1, won = o.pair === myPair;
      const winTeam = teamOfPair(o.pair);
      let h = `<h2>${myPair < 0 ? TEAM_NAME[winTeam].toUpperCase() + " WIN" : won ? "VICTORY" : "DEFEAT"}</h2><div class="why">${TEAM_NAME[winTeam]} take the match ${Math.max(o.sc[0], o.sc[1])} to ${Math.min(o.sc[0], o.sc[1])}.</div>`;
      for (const pair of [o.pair, 1 - o.pair]) {
        const team = teamOfPair(pair);
        h += `<div class="sf-team" style="color:${TEAM_HEX[team]}"><h4><span>${TEAM_NAME[team].toUpperCase()}</span><span>${o.sc[pair]}</span></h4>`;
        for (const e of ents) if (e.pair === pair) h += `<div class="pl${e.slot === mySlot ? " you" : ""}"><span>${esc(e.name)}${e.slot === mySlot ? " (You)" : ""}${e.bot ? "<i>BOT</i>" : ""}<i>${TEAM_ONE[team]}</i></span><span>${e.k} / ${e.d}</span></div>`;
        h += `</div>`;
      }
      h += `<div class="sf-board" data-board></div><div class="sf-go" data-b="again">${net.live ? "NEXT MATCH SOON" : "PLAY AGAIN"}</div>`;
      el.end.innerHTML = h; el.end.hidden = false;
    }

    /* ---- controls ---- */
    const ptr = { stick: -1, sx: 0, sy: 0, look: -1, lx: 0, ly: 0, fire: -1, use: -1, btn: new Map() };
    const STICK_R = 52;
    function press(name, down, ev) {
      const e = meEnt();
      if (name === "play") { if (down) startFromMenu(); return; }
      if (name === "settings") { if (down) { view2.set = true; renderSettings(); el.set.hidden = false; } return; }
      if (name === "closeset") { if (down) { view2.set = false; el.set.hidden = true; saveSettings(); } return; }
      if (name === "set") { if (down) { const k = ev.target.closest("[data-i]").dataset.i; if (k === "sens") settings.sens = settings.sens >= 1.95 ? 0.5 : Math.round((settings.sens + 0.25) * 100) / 100; else settings[k] = !settings[k]; renderSettings(); bus.emit("settings"); } return; }
      if (name === "together") { if (down) openLobby(); return; }
      if (name === "again") { if (down && !net.live) { el.end.hidden = true; showScreen("play"); startLocalMatch(); } return; }
      if (name === "buy") { if (down) openBuy(true); return; }
      if (name === "closebuy") { if (down) openBuy(false); return; }
      if (name === "item") { if (down) { request("buyreq", { i: ev.target.closest("[data-i]").dataset.i }); } return; }
      if (name === "best") { if (down && e) { for (const i of bestBuy(e).items) request("buyreq", { i }); } return; }
      if (name === "fire") { input.fire = down; if (down) input.fireTap = true; el.fire.classList.toggle("on", down); return; }
      if (name === "jump") { if (down) input.jump = true; return; }
      if (name === "crouch") { if (down) input.crouchTap = true; return; }
      if (name === "reload") { if (down) input.reload = true; return; }
      if (name === "swap") { if (down) input.swap = true; return; }
      if (name === "scope") { if (down) input.scopeTap = true; return; }
      if (name === "use") { input.use = down; return; }
    }
    ctx.listen(ui, "pointerdown", (ev) => {
      const b = ev.target.closest ? ev.target.closest("[data-b]") : null;
      try { ui.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic pointers have nothing to capture */ }
      bus.emit("gesture");
      if (b) {
        const name = b.dataset.b;
        ptr.btn.set(ev.pointerId, name);
        if (name === "fire") { ptr.look = ev.pointerId; ptr.lx = ev.clientX; ptr.ly = ev.clientY; }
        press(name, true, ev);
        ev.preventDefault(); return;
      }
      if (view2.screen === "menu" && !view2.set) { startFromMenu(); return; }
      if (view2.screen !== "play" || view2.buy || view2.set) { if (view2.buy && !ev.target.closest(".sf-panel")) openBuy(false); return; }
      const r = ui.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      if (x < r.width * 0.46 && y > r.height * 0.3 && ptr.stick < 0) {
        ptr.stick = ev.pointerId; ptr.sx = x; ptr.sy = y;
        el.stick.hidden = false; el.stick.style.left = x + "px"; el.stick.style.top = y + "px"; el.stick.firstElementChild.style.transform = "translate(0px,0px)";
      } else if (ptr.look < 0) { ptr.look = ev.pointerId; ptr.lx = ev.clientX; ptr.ly = ev.clientY; }
      ev.preventDefault();
    });
    ctx.listen(ui, "pointermove", (ev) => {
      if (ev.pointerId === ptr.stick) {
        const r = ui.getBoundingClientRect(); let dx = ev.clientX - r.left - ptr.sx, dy = ev.clientY - r.top - ptr.sy; const d = Math.hypot(dx, dy);
        if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
        input.mx = dx / STICK_R; input.mz = -dy / STICK_R;
        el.stick.firstElementChild.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)`;
      } else if (ev.pointerId === ptr.look) {
        input.lookX += ev.clientX - ptr.lx; input.lookY += ev.clientY - ptr.ly; ptr.lx = ev.clientX; ptr.ly = ev.clientY;
      }
    });
    const lift = (ev) => {
      const name = ptr.btn.get(ev.pointerId);
      if (name) { ptr.btn.delete(ev.pointerId); press(name, false, ev); }
      if (ev.pointerId === ptr.stick) { ptr.stick = -1; input.mx = 0; input.mz = 0; el.stick.hidden = true; }
      if (ev.pointerId === ptr.look) ptr.look = -1;
    };
    ctx.listen(ui, "pointerup", lift);
    ctx.listen(ui, "pointercancel", lift);
    // Keys, for the web player and for tests.
    const keys = {};
    const keyMove = () => { if (ptr.stick >= 0) return; input.mx = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0); input.mz = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0); if (keys.ShiftLeft) { input.mx *= 0.5; input.mz *= 0.5; } };
    ctx.listen(window, "keydown", (ev) => {
      if (keys[ev.code]) return; keys[ev.code] = true; keyMove();
      if (ev.code === "Space") input.jump = true; else if (ev.code === "KeyC" || ev.code === "ControlLeft") input.crouchTap = true; else if (ev.code === "KeyR") input.reload = true;
      else if (ev.code === "KeyQ") input.swap = true; else if (ev.code === "KeyE") input.use = true; else if (ev.code === "KeyB") openBuy(!view2.buy); else if (ev.code === "KeyF") { input.fire = true; input.fireTap = true; } else if (ev.code === "KeyZ") input.scopeTap = true;
      else if (ev.code === "Enter" && view2.screen === "menu") startFromMenu();
    });
    ctx.listen(window, "keyup", (ev) => { keys[ev.code] = false; keyMove(); if (ev.code === "KeyE") input.use = false; if (ev.code === "KeyF") input.fire = false; });

    /* ---- what the game tells the HUD ---- */
    const WHY = { elim: "everyone down", time: "out of time", boom: "the charge went off", defuse: "charge defused" };
    bus.on("round", () => {
      el.feed.innerHTML = ""; el.end.hidden = true;
      const e = meEnt();
      banner("ROUND " + G.round, G.round === RULES.swapAfter + 1 ? "Sides swapped" : G.round === RULES.swapAfter * 2 + 1 ? "Decider" : "", 2.2);
      if (e) {
        el.role.innerHTML = e.team === TEAM_R
          ? `<i style="color:${TEAM_HEX[0]}">You · Raider</i> — ${G.bomb.c === e.slot ? "you carry the charge. Plant it at the yard" : "get the charge to the yard"}`
          : `<i style="color:${TEAM_HEX[1]}">You · Warden</i> — hold the yard. Cut the charge if they plant`;
        el.role.classList.add("on"); roleT = 7.5;
        if (view2.screen === "play" && e.money >= 650) openBuy(true);
      }
    });
    bus.on("live", () => { openBuy(false); });
    bus.on("kill", (d) => {
      const v = ents[d.v], k = d.by >= 0 ? ents[d.by] : null;
      feed((k ? nameHtml(k) : "The charge") + `<em>${d.hs ? "head" : d.w >= 0 ? WEAPONS[WEAPON_IDS[d.w]].name : "blast"}</em>` + nameHtml(v), d.by === mySlot || d.v === mySlot);
      if (d.by === mySlot) { el.hit.className = "sf-hit kill"; hitT = 0.5; haptic("medium"); }
      if (d.v === mySlot) { openBuy(false); haptic("heavy"); }
    });
    bus.on("hitmark", (e) => { if (e.slot === mySlot) { el.hit.className = "sf-hit"; hitT = 0.22; haptic("light"); } });
    bus.on("dmg", (d) => {
      if (d.v !== mySlot) return;
      hurtT = 0.9; const a = d.by >= 0 ? ents[d.by] : null, m = meEnt();
      hurtYaw = a && m ? Math.atan2(-(a.x - m.x), -(a.z - m.z)) : 1e9;
      haptic("medium");
    });
    bus.on("bomb", (d, was) => {
      if (d.st === "planted") banner("CHARGE PLANTED", ents[mySlot >= 0 ? mySlot : 0].team === TEAM_W ? "Get to the yard and cut it" : "Keep them off it", 2.6);
      else if (d.st === "dropped" && was === "carried") hint("The charge is on the ground", 3);
      else if (d.st === "carried" && d.c === mySlot && was !== "none") hint("You have the charge", 2.5);
    });
    bus.on("end", (d) => {
      openBuy(false);
      const mine = mySlot >= 0 && ents[mySlot].team === d.win;
      banner(TEAM_NAME[d.win].toUpperCase() + " WIN", WHY[d.why] + (d.mvp >= 0 ? " · best: " + ents[d.mvp].name : ""), 4);
      el.msg.firstElementChild.style.color = TEAM_HEX[d.win];
      haptic(mine ? "success" : "warning");
    });
    bus.on("over", () => { renderEnd(); showScreen("end"); el.hud.hidden = true; bus.emit("matchover"); });
    bus.on("nobuy", (d) => { if (d.s === mySlot) hint(d.why === "money" ? "Not enough money" : d.why === "time" ? "Buy time is over" : d.why === "have" ? "You already have that" : "Not for your side", 1.8); });
    bus.on("buy", (d) => { if (d.s === mySlot && view2.buy) renderBuy(); });

    /* ---- every frame ---- */
    const last = {};
    const setText = (node, key, v) => { if (last[key] !== v) { last[key] = v; node.textContent = v; } };
    const _v = V3();
    function updateHud(dt) {
      if (view2.screen === "menu") return;
      const e = ents[camSlot] || null, me = meEnt(), t = now();
      // Scores sit on the side each team is on: Raiders left, Wardens right.
      const pairR = G.sideA === TEAM_R ? 0 : 1;
      setText(el.sl, "sl", G.score[pairR]); setText(el.sr, "sr", G.score[1 - pairR]);
      const pips = (team) => ents.filter(o => o.team === team).map(o => `<i class="${o.alive ? "" : "dead"}"></i>`).join("");
      const pk = ents.map(o => (o.alive ? 1 : 0) + "" + o.team).join("");
      if (last.pk !== pk) { last.pk = pk; el.pl.innerHTML = pips(TEAM_R); el.pr.innerHTML = pips(TEAM_W); el.sidel.className = "side r"; el.sider.className = "side w"; el.sl.className = "sc n r"; el.sr.className = "sc n w"; }
      let left = Math.max(0, G.phaseEnd - t);
      if (G.phase === "end" || G.phase === "over" || G.phase === "idle") left = 0;
      const tm = Math.floor(left / 60) + ":" + String(Math.floor(left % 60)).padStart(2, "0");
      setText(el.tm, "tm", G.phase === "freeze" ? "0:" + String(Math.ceil(left)).padStart(2, "0") : tm);
      const hot = G.phase === "planted" || (G.phase === "live" && left < 10);
      if (last.hot !== hot) { last.hot = hot; el.tm.classList.toggle("hot", hot); }
      // Timers on things that fade.
      if (msgT > 0) { msgT -= dt; if (msgT <= 0) { el.msg.classList.remove("on"); el.msg.firstElementChild.style.color = ""; } }
      if (hintT > 0) { hintT -= dt; if (hintT <= 0) el.hint.classList.remove("on"); }
      if (roleT > 0) { roleT -= dt; if (roleT <= 0) el.role.classList.remove("on"); }
      for (const d of [...el.feed.children]) { d._t -= dt; if (d._t <= 0) d.remove(); }
      if (hitT > 0) { hitT -= dt; el.hit.style.opacity = clamp01(hitT / 0.2); } else if (last.hitOn !== 0) { last.hitOn = 0; el.hit.style.opacity = 0; }
      if (hitT > 0) last.hitOn = 1;
      if (hurtT > 0) {
        hurtT -= dt; el.vig.style.opacity = clamp01(hurtT / 0.9) * 0.9;
        if (hurtYaw < 1e8 && me) { el.hurt.style.opacity = clamp01(hurtT / 0.9); el.hurt.style.transform = `rotate(${(-angDiff(me.yaw, hurtYaw) / DEG).toFixed(1)}deg)`; }
      } else if (last.hurtOn !== 0) { last.hurtOn = 0; el.vig.style.opacity = 0; el.hurt.style.opacity = 0; }
      if (hurtT > 0) last.hurtOn = 1;
      const alive = !!e && e.alive;
      if (last.alive !== alive) { last.alive = alive; el.cross.hidden = !alive; el.stat.hidden = !alive; }
      el.pad.style.visibility = me && me.alive && !view2.buy ? "visible" : "hidden";
      if (e && alive) {
        const w = curWeapon(e), a = e.ammo[e.cur] || [0, 0];
        setText(el.hp, "hp", e.hp); if (last.low !== (e.hp <= 30)) { last.low = e.hp <= 30; el.hp.classList.toggle("low", last.low); }
        setText(el.ar, "ar", e.armor + (e.helmet ? "+" : ""));
        const am = a[0] + " / " + a[1]; if (last.am !== am) { last.am = am; el.am.innerHTML = a[0] + "<small> / " + a[1] + "</small>"; }
        setText(el.wname, "wn", e.reloadT > 0 ? "RELOADING" : w.name.toUpperCase());
        const gap = e.scoped ? 0 : 4 + inaccuracy(e) * DEG / (camera.fov * DEG) * view.h * 1.0;
        const g2 = Math.round(gap); if (last.gap !== g2) { last.gap = g2; el.cross.style.setProperty("--gap", g2 + "px"); }
        const sc = !!e.scoped; if (last.sc !== sc) { last.sc = sc; el.scopev.hidden = !sc; el.cross.style.visibility = sc || (w.zoom && !sc) ? "hidden" : "visible"; }
        if (last.zoomBtn !== !!w.zoom) { last.zoomBtn = !!w.zoom; el.scope.hidden = !w.zoom; }
      }
      if (me) setText(el.money, "money", "$" + me.money);
      setText(el.zone, "zone", e ? zoneName(e.x, e.z) : "");
      // Buy button: only while buying is allowed.
      const canBuy = !!me && me.alive && (G.phase === "freeze" || (G.phase === "live" && t - G.liveAt < RULES.buyGrace));
      if (last.canBuy !== canBuy) { last.canBuy = canBuy; el.buybtn.hidden = !canBuy; if (!canBuy && view2.buy) openBuy(false); }
      // Plant / defuse.
      let use = "";
      if (me && me.alive) {
        const b = G.bomb;
        if (G.phase === "live" && b.st === "carried" && b.c === me.slot && inSite(me.x, me.z)) use = "HOLD TO PLANT";
        else if (G.phase === "planted" && me.team === TEAM_W && Math.hypot(me.x - b.x, me.z - b.z) < 1.7) use = me.kit ? "HOLD TO CUT (KIT)" : "HOLD TO CUT";
      }
      if (last.use !== use) { last.use = use; el.use.hidden = !use; el.uset.textContent = use; if (!use) input.use = false; }
      if (use && me) {
        const end = me.planting >= 0 ? me.planting : me.defusing, total = me.planting >= 0 ? RULES.plantTime : me.kit ? RULES.defuseKit : RULES.defuseTime;
        el.use.style.setProperty("--p", end >= 0 ? clamp01(1 - (end - t) / total).toFixed(3) : "0");
      }
      // Spectating.
      const spec = (!me || !me.alive) && e && e !== me && G.started && view2.screen === "play";
      if (last.spec !== (spec ? e.slot : -1)) { last.spec = spec ? e.slot : -1; el.spec.hidden = !spec; if (spec) el.spec.textContent = "WATCHING " + e.name.toUpperCase() + (e.bot ? " (BOT)" : ""); }
      // Radar.
      if (e) {
        const R = 54;
        el.rsvg.style.transform = `translate(${R}px,${R}px) rotate(${(e.yaw / DEG).toFixed(1)}deg) translate(${(-e.x * RADAR_S).toFixed(1)}px,${(-e.z * RADAR_S).toFixed(1)}px)`;
        let s = "";
        const team = me ? me.team : e.team;
        for (const o of ents) { if (!o.alive || o === e) continue; if (o.team === team) s += `<circle cx="${(o.x * RADAR_S).toFixed(1)}" cy="${(o.z * RADAR_S).toFixed(1)}" r="3.6" fill="${TEAM_HEX[o.team]}" stroke="#111" stroke-width=".6"/>`; else if (o.spotT < 1.5) s += `<circle cx="${(o.x * RADAR_S).toFixed(1)}" cy="${(o.z * RADAR_S).toFixed(1)}" r="3.6" fill="#ff3d2e" opacity="${(1 - o.spotT / 1.5).toFixed(2)}"/>`; }
        const b = G.bomb;
        if (b.st === "planted" || (b.st === "dropped" && team === TEAM_R)) s += `<rect x="${(b.x * RADAR_S - 3).toFixed(1)}" y="${(b.z * RADAR_S - 3).toFixed(1)}" width="6" height="6" fill="#ffd23d" stroke="#111" stroke-width=".6"/>`;
        if (last.rd !== s) { last.rd = s; rdots.innerHTML = s; }
      }
      // A name over my teammate.
      let tagOn = false;
      if (me && e === me) for (const o of ents) {
        if (o === me || o.team !== me.team || !o.alive) continue;
        _v.set(o.x, o.y + lerp(1.95, 1.5, o.crouchAmt), o.z).project(camera);
        if (_v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05) {
          tagOn = true;
          el.tag.style.transform = `translate(${((_v.x * 0.5 + 0.5) * view.w).toFixed(1)}px,${((0.5 - _v.y * 0.5) * view.h).toFixed(1)}px)`;
          const txt = o.name + (o.bot ? " · BOT" : ""); if (last.tagT !== txt) { last.tagT = txt; el.tag.firstElementChild.textContent = txt; el.tag.style.color = TEAM_HEX[o.team]; }
        }
      }
      if (last.tagOn !== tagOn) { last.tagOn = tagOn; el.tag.hidden = !tagOn; }
    }

    /* ================================================================ *
     * THE LOOP
     * A fixed 60 Hz simulation for what this phone owns (my player, and the bots when I am
     * the host), drawn with interpolation. Remote people are placed every drawn frame.
     * ================================================================ */
    let camSlot = 0, playing = false, acc = 0, frameNo = 0, deadT = 0, menuT = 0;
    const TICK = 1 / 60;
    const cam = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, eyeY: 0, kick: 0 };
    let lobbyKit = null;

    function startLocalMatch() { mySlot = 0; camSlot = 0; hostNewMatch(); }
    function startFromMenu() {
      if (playing) return;
      playing = true;
      try { ctx.platform.start(); } catch (e) { /* host not listening */ }
      showScreen("play");
      if (!net.live && !G.started) startLocalMatch();
      else if (G.started) bus.emit("round", {});
    }
    function openLobby() { if (lobbyKit && lobbyKit.open) lobbyKit.open(); else if (ctx.room && ctx.room.showRoom) ctx.room.showRoom(); }
    function setupLobby() {
      const room = ctx.room, lobby = room && room.lobby;
      if (!lobby || typeof lobby.kit !== "function") return;
      try { lobbyKit = lobby.kit({ accent: "#f2a03d", onAccent: "#16110a", surface: "#14161a", onSurface: "#f4efe4", muted: "#9a927f", font: "'SF Inter', system-ui", radius: 4, edge: "hard", backdrop: "dim" }); } catch (e) { lobbyKit = null; }
      const refresh = () => { el.together.hidden = !lobbyKit || lobby.state === "off"; };
      if (typeof lobby.on === "function") lobby.on("state", (s) => { refresh(); if ((lobby.state === "joining" || lobby.state === "seated") && !playing) startFromMenu(); });
      refresh();
      // Opened already in a room (an invite, a chat): skip the title.
      if (lobby.state === "joining" || lobby.state === "seated") startFromMenu();
    }
    bus.on("netmode", () => { if (net.live && !playing) startFromMenu(); });
    bus.on("matchover", () => {
      const me = meEnt(); if (!me) return;
      const pts = me.k * 100 + G.score[me.pair] * 200 + (G.over && G.over.pair === me.pair ? 500 : 0);
      try { const sc = ctx.game.score(); sc.set(pts); ctx.platform.complete({ score: pts }); if (ctx.pulse && G.over && G.over.pair === me.pair) ctx.pulse.complete({ score: pts, text: "Won a match of Short Fuse" }); } catch (e) { /* host without score support */ }
      if (!net.live) G.phaseEnd = now() + 1e6;       // alone: wait for the tap
    });

    // Who the camera looks through: me while I live, then my teammate.
    function pickCamSlot(dt) {
      const me = meEnt();
      if (me && me.alive) { deadT = 0; return me.slot; }
      deadT += dt;
      if (me && deadT < 1.4) return me.slot;
      const team = me ? me.team : TEAM_R;
      const mate = ents.find(o => o.alive && o.team === team && o !== me) || ents.find(o => o.alive);
      return mate ? mate.slot : (me ? me.slot : 0);
    }
    function spotting(dt) {
      const me = ents[camSlot]; if (!me) return;
      for (const o of ents) {
        if (!o.alive || o.team === me.team) continue;
        for (const s of ents) if (s.alive && s.team === me.team) {
          const dx = o.x - s.x, dz = o.z - s.z;
          if (Math.abs(angDiff(s.yaw, Math.atan2(-dx, -dz))) < 0.8 && lineClear(s.x, eyeY(s), s.z, o.x, o.y + 1.2, o.z)) { o.spotT = 0; break; }
        }
      }
    }

    function simTick(dt) {
      simTime += dt;
      after.step(dt);
      const me = meEnt();
      if (G.started) {
        if (me) tickMe(me, dt);
        if (isHost()) hostTick(dt);
        for (const e of ents) if (!e.alive) e.dieT += dt;
      }
      netTick(dt);
    }
    function update(dtMs) {
      if (disposed) return;
      const dt = Math.min(0.1, dtMs / 1000);
      frameNo++;
      acc += dt;
      let n = 0;
      while (acc >= TICK && n < 6) { simTick(TICK); acc -= TICK; n++; }
      if (acc > TICK) acc = 0;
      // People and bots other phones own.
      if (net.live) for (const e of ents) { if (e.slot === mySlot) continue; if (!e.bot || !net.host) tickRemote(e, dt); }
      camSlot = G.started ? pickCamSlot(dt) : 0;
      if (frameNo % 6 === 0 && G.started) spotting(dt);
      fx.update(dt);
      frameDt = dt;
    }
    let frameDt = 1 / 60;
    function placeCamera(alpha, dt) {
      if (!G.started || !playing) {
        // The title: a slow look across the yard.
        menuT += dt;
        const a = menuT * 0.05 + 0.6;
        camera.position.set(4 + Math.cos(a) * 16, 6.2 + Math.sin(menuT * 0.11) * 0.6, -15 + Math.sin(a) * 15);
        camera.lookAt(4, 0.8, -17);
        camera.fov = view.baseFov; camera.updateProjectionMatrix();
        return;
      }
      const e = ents[camSlot];
      const mine = camSlot === mySlot;
      const x = mine || isHost() ? lerp(e.px, e.x, alpha) : e.x, z = mine || isHost() ? lerp(e.pz, e.z, alpha) : e.z, y = (mine || isHost() ? lerp(e.py, e.y, alpha) : e.y) + lerp(EYE_H, EYE_H_CROUCH, e.crouchAmt);
      // Steps and landings are smoothed for the eye, never for the body.
      cam.eyeY = Math.abs(y - cam.eyeY) > 1.2 ? y : damp(cam.eyeY, y, e.ground ? 16 : 40, dt);
      camera.position.set(x, cam.eyeY, z);
      const yaw = viewYaw(e), pitch = viewPitch(e);
      if (mine) { cam.yaw = yaw; cam.pitch = pitch; } else { cam.yaw = dampAngle(cam.yaw, yaw, 14, dt); cam.pitch = damp(cam.pitch, pitch, 14, dt); }
      camera.rotation.set(e.alive ? cam.pitch : Math.max(-1.2, cam.pitch - Math.min(0.5, e.dieT)), cam.yaw, e.alive ? 0 : Math.min(0.35, e.dieT * 0.6));
      if (!e.alive) camera.position.y = Math.max(e.y + 0.35, cam.eyeY - Math.min(1.1, e.dieT * 2.2));
      const w = curWeapon(e), want = e.scoped && w.zoom ? view.baseFov / w.zoom : view.baseFov;
      if (Math.abs(camera.fov - want) > 0.05) { camera.fov = damp(camera.fov, want, 18, dt); camera.updateProjectionMatrix(); }
    }
    function render(alpha) {
      if (disposed) return;
      const dt = frameDt;
      placeCamera(alpha || 0, dt);
      updateChars(alpha || 0);
      updateViewmodel(dt);
      updateHud(dt);
      if (TEST) { if (TEST.clean !== ui.hidden) ui.hidden = !!TEST.clean; if (TEST.noRender) return; }
      renderer.info.reset();
      renderer.render(scene, camera);
    }

    /* ---- start ---- */
    buildWorld();
    buildChars();
    buildViewmodel();
    ctx.onResize(resize, { immediate: true });
    layoutUi();
    for (const [family, name, weight] of [["SF Bebas", "bebas-neue", 400], ["SF Inter", "inter", 400], ["SF Inter", "inter", 700]]) {
      try { ctx.loadFont(family, name, "1.0.0", { weight }).catch(() => {}); } catch (e) { /* the fallback stack is fine */ }
    }
    netInit();
    setupLobby();
    showScreen(playing ? "play" : "menu");
    if (TEST) {
      TEST.api = { THREE, G, ents, input, net, MAP, nav, settings, camera, renderer, scene, bus, RULES, WEAPONS, view, view2,
        get mySlot() { return mySlot; }, get camSlot() { return camSlot; }, get simTime() { return simTime; }, get playing() { return playing; },
        startFromMenu, startLocalMatch, hostNewMatch, hostEndRound, hostDamage, hostRequest, floorAt, blockedAt, rayWorld, lineClear, now, openBuy, request, fireShot, botReset, placeAt, SPOTS, teamPlan, BOT, reducers, packMatch, hostEmit };
    }
    render(0);
    ctx.markVisualReady("title scene drawn");
    ctx.platform.ready();
    if (ctx.game && ctx.game.loop) ctx.game.loop({ update, render, resetOnResume: true, maxDeltaMs: 100 });
    else ctx.onFrame((dt) => { update(dt); render(0); });
  },
};

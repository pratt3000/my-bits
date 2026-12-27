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
        const b = { mat, a: [x0, y0, z0], b: [x1, y1, z1], col: o.col || [1, 1, 1], aux: o.aux || [0, 0], faces: o.faces === undefined ? 63 : o.faces, lm: o.lm !== false, clip: o.clip !== false, cut: o.cut !== false, showTop: !!o.showTop };
        boxes.push(b);
        if (o.collide !== false) colliders.push({ t: 0, x0, y0, z0, x1, y1, z1, surf: SURF[o.surf || "stone"], stand: o.stand !== false, soft: !!o.soft, thin: !!o.thin });
        return b;
      }
      const solidOnly = (x0, y0, z0, x1, y1, z1, o) => { o = o || {}; colliders.push({ t: 0, x0: Math.min(x0, x1), y0: Math.min(y0, y1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), y1: Math.max(y0, y1), z1: Math.max(z0, z1), surf: SURF[o.surf || "stone"], stand: o.stand !== false, soft: !!o.soft, thin: !!o.thin, clipOnly: !!o.clipOnly }); };
      // Rough footprints for the props people can bump into or hide behind: [half x, half z, height, surface, bullets pass].
      const PROP_BODY = { cart: [1.15, 0.8, 1.0, "wood", true], stall: [0.7, 1.3, 1.0, "wood", true], barrels: [0.62, 0.62, 0.95, "metal", false], sacks: [0.8, 0.6, 0.7, "cloth", false], tank: [0.7, 0.7, 2.3, "metal", false], pots: [0.55, 0.3, 0.6, "stone", false], palm: [0.22, 0.22, 6, "wood", false] };
      const prop = (type, x, y, z, ry, o) => {
        const p = Object.assign({ type, x, y, z, ry: ry || 0 }, o || {}); props.push(p);
        const b = PROP_BODY[type];
        if (b && !p.far) { const sw = Math.abs(Math.sin(p.ry)) > 0.7, hx = sw ? b[1] : b[0], hz = sw ? b[0] : b[1]; colliders.push({ t: 0, x0: x - hx, y0: y, z0: z - hz, x1: x + hx, y1: y + b[2], z1: z + hz, surf: SURF[b[3]], stand: b[2] < 1.4, soft: false, thin: b[4] }); }
        // A drying rack hides people but stops neither them nor bullets.
        if (type === "rack") { const sw = Math.abs(Math.sin(p.ry)) > 0.7, hl = p.len / 2; colliders.push({ t: 0, x0: x - (sw ? 0.06 : hl), y0: y + 0.3, z0: z - (sw ? hl : 0.06), x1: x + (sw ? 0.06 : hl), y1: y + 2.0, z1: z + (sw ? hl : 0.06), surf: SURF.cloth, stand: false, pass: true }); }
        return p;
      };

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
        const even = (n) => n + (n & 1);          // even sizes on an even grid: 2x2 chroma blocks stay inside one chart
        const sizeAt = (c, d) => c.kind === 0
          ? [even(Math.ceil(c.u1 * d - EPS) - Math.floor(c.u0 * d + EPS) + 1), even(Math.ceil(c.v1 * d - EPS) - Math.floor(c.v0 * d + EPS) + 1)]
          : [even(Math.max(2, Math.ceil(c.lenU * d) + 1)), even(Math.max(2, Math.ceil(c.lenV * d) + 1))];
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
          const F = FACE[fc.f], m = M(fc.lm ? fc.mat : fc.mat + "#d"), c = fc.chart;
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
          const m = M(p.lm ? p.mat : p.mat + "#d"), c = p.chart, base = m.n;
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
      const WHITE = [1, 1, 1], OCHRE = [1.0, 0.86, 0.66], ROSE = [1.0, 0.8, 0.72], PALE = [0.96, 0.95, 0.9], SAND = [1.0, 0.92, 0.78], CREAM = [1.0, 0.95, 0.84];
      const BLUE = 0, TEAL = 1, RED = 2, GOLD = 3;                     // painted bands (see the wall shader)
      const dado = (h, c, base) => [h + 10 * c, base || 0];
      const mass = (x0, z0, x1, z1, h, col, o) => box((o && o.mat) || "plaster", x0, (o && o.y0) || 0, z0, x1, h === undefined ? H : h, z1, Object.assign({ col: col || WHITE, surf: "plaster" }, o || {}));
      const floor = (mat, x0, z0, x1, z1, surf) => box(mat, x0, -0.5, z0, x1, 0, z1, { surf: surf || "stone", collide: false });
      const stairs = (mat, n, rise, fn, o) => { for (let i = 0; i < n; i++) { const r = fn(i); box(mat, r[0], 0, r[1], r[2], (i + 1) * rise, r[3], Object.assign({ surf: "stone", col: SAND, showTop: true }, o || {})); } };
      const TRIM = { collide: false, lm: false };
      const T = (o) => Object.assign({}, TRIM, o || {});
      // A box standing proud of a wall. side: which way the wall faces (e +x, w -x, s +z, n -z);
      // plane: the wall's coordinate; c0..c1 run along the wall.
      function slab(side, plane, c0, c1, y0, y1, out, mat, o) {
        if (side === "e") return box(mat, plane, y0, c0, plane + out, y1, c1, o);
        if (side === "w") return box(mat, plane - out, y0, c0, plane, y1, c1, o);
        if (side === "s") return box(mat, c0, y0, plane, c1, y1, plane + out, o);
        return box(mat, c0, y0, plane - out, c1, y1, plane, o);
      }
      // A flat slab (roof, floor) with rectangular holes, built as a grid of pieces.
      function slabHoles(mat, x0, z0, x1, z1, y0, y1, holes, o) {
        const xs = [x0, x1], zs = [z0, z1];
        for (const h of holes) { xs.push(h[0], h[2]); zs.push(h[1], h[3]); }
        const ux = [...new Set(xs)].sort((p, q) => p - q), uz = [...new Set(zs)].sort((p, q) => p - q);
        for (let k = 0; k < uz.length - 1; k++) {
          let run = null;
          for (let i = 0; i < ux.length - 1; i++) {
            const cx = (ux[i] + ux[i + 1]) / 2, cz = (uz[k] + uz[k + 1]) / 2;
            const hole = holes.some(h => cx > h[0] && cx < h[2] && cz > h[1] && cz < h[3]);
            if (!hole) { if (run === null) run = ux[i]; }
            if ((hole || i === ux.length - 2) && run !== null) { box(mat, run, y0, uz[k], hole ? ux[i] : ux[i + 1], y1, uz[k + 1], o); run = null; }
          }
        }
      }
      const plinth = (side, plane, c0, c1, base, o) => slab(side, plane, c0, c1, base || 0, (base || 0) + 0.28, 0.05, "sandstone", T(Object.assign({ col: [0.82, 0.76, 0.66] }, o || {})));
      const cornice = (side, plane, c0, c1, top, o) => { slab(side, plane, c0, c1, top - 0.34, top - 0.1, 0.07, "plaster", T(o)); slab(side, plane, c0, c1, top - 0.1, top, 0.13, "plaster", T(o)); };
      // Round beam ends poking out under the roof line.
      const vigas = (side, plane, c0, c1, y, o) => { for (let c = c0 + 0.45; c < c1 - 0.3; c += 0.9) slab(side, plane, c - 0.07, c + 0.07, y, y + 0.14, 0.26, "wood", T({ col: [0.75, 0.62, 0.5] })); void o; };
      // Stepped merlons along a roof edge.
      const merlons = (side, plane, c0, c1, top, col) => { for (let c = c0 + 0.4; c < c1 - 0.6; c += 1.3) { slab(side, plane, c, c + 0.8, top, top + 0.3, -0.32, "plaster", T({ col })); slab(side, plane, c + 0.2, c + 0.6, top + 0.3, top + 0.55, -0.32, "plaster", T({ col })); } };
      // A closed door: stone surround, plank leaf, a worn step. tint colours the leaf.
      function door(side, plane, c, w, h, tint, o) {
        o = o || {};
        const fr = 0.16, pr = 0.08, st = T({ col: [0.86, 0.8, 0.7] }), b = o.base || 0;
        slab(side, plane, c - w / 2 - fr, c - w / 2, b, b + h + fr, pr, "sandstone", st); slab(side, plane, c + w / 2, c + w / 2 + fr, b, b + h + fr, pr, "sandstone", st);
        slab(side, plane, c - w / 2, c + w / 2, b + h, b + h + fr, pr, "sandstone", st);
        slab(side, plane, c - w / 2, c + w / 2, b, b + h, 0.035, "wood", T({ col: tint || [1, 1, 1] }));
        slab(side, plane, c - 0.012, c + 0.012, b, b + h, 0.045, "wood", T({ col: [0.35, 0.3, 0.28] }));                    // the seam between the two leaves
        for (const yy of [0.35, h * 0.5, h - 0.35]) slab(side, plane, c - w / 2, c + w / 2, b + yy - 0.04, b + yy + 0.04, 0.05, "metal", T({ col: [0.5, 0.5, 0.52] }));   // straps
        slab(side, plane, c - w / 2 - 0.2, c + w / 2 + 0.2, b, b + 0.1, 0.34, "sandstone", T({ col: [0.8, 0.74, 0.64], collide: false }));
        if (o.awning) prop("awning", 0, 0, 0, 0, { side, plane, c, w: w + 1.1, y: b + h + 0.75, out: 1.5, dye: o.awning - 1 });
      }
      // A shuttered window with a sill; grille adds iron bars instead of shutters.
      function win(side, plane, c, y, w, h, tint, o) {
        o = o || {};
        const fr = 0.1, st = T({ col: [0.9, 0.86, 0.78] });
        slab(side, plane, c - w / 2 - fr, c + w / 2 + fr, y - 0.08, y, 0.14, "sandstone", st);
        slab(side, plane, c - w / 2 - fr, c - w / 2, y, y + h, 0.06, "plaster", st); slab(side, plane, c + w / 2, c + w / 2 + fr, y, y + h, 0.06, "plaster", st); slab(side, plane, c - w / 2 - fr, c + w / 2 + fr, y + h, y + h + fr, 0.06, "plaster", st);
        if (o.grille) { slab(side, plane, c - w / 2, c + w / 2, y, y + h, 0.012, "dark", T()); for (let b = c - w / 2 + 0.12; b < c + w / 2 - 0.05; b += 0.16) slab(side, plane, b - 0.012, b + 0.012, y, y + h, 0.05, "metal", T({ col: [0.3, 0.3, 0.32] })); }
        else { slab(side, plane, c - w / 2, c - 0.01, y, y + h, 0.04, "wood", T({ col: tint })); slab(side, plane, c + 0.01, c + w / 2, y, y + h, 0.04, "wood", T({ col: tint })); }
        if (o.awning) prop("awning", 0, 0, 0, 0, { side, plane, c, w: w + 0.5, y: y + h + 0.3, out: 0.9, dye: o.awning - 1 });
      }
      // A round-headed opening through a wall that runs along z (the wall lies between xa and xb):
      // the two faces above the springing and the curved underside. stripes alternates the arch stones.
      function archZ(mat, xa, xb, c0, c1, spring, top, col, o) {
        o = o || {};
        const R = (c1 - c0) / 2, cm = (c0 + c1) / 2, seg = 14;
        const stripe = (u) => (o.stripes && Math.floor(u * seg + 0.001) % 2 === 0 ? o.stripes : col);
        for (const [x, nx] of [[xa, -1], [xb, 1]]) patch(mat, seg, 1, 2 * R, top - spring, (u, v) => { const a = Math.PI * u; return [x, spring + R * Math.sin(a) + (top - spring - R * Math.sin(a)) * v, cm - R * Math.cos(a), nx, 0, 0]; }, { col, flip: nx > 0 });
        patch(mat, seg, 1, Math.PI * R, xb - xa, (u, v) => { const a = Math.PI * u; return [xa + (xb - xa) * v, spring + R * Math.sin(a), cm - R * Math.cos(a), 0, -Math.sin(a), Math.cos(a)]; }, { col, flip: true });
        // The ring of arch stones, standing a little proud on both faces.
        for (const [x, nx] of [[xa, -1], [xb, 1]]) for (let i = 0; i < seg; i++) {
          const u0 = i / seg, u1 = (i + 1) / seg, cc = stripe((i + 0.5) / seg);
          patch("sandstone", 1, 1, 0.45, 0.4, (u, v) => { const a = Math.PI * (u0 + (u1 - u0) * u), rr = R + 0.42 * v; return [x + nx * 0.05, spring + rr * Math.sin(a), cm - rr * Math.cos(a), nx, 0, 0]; }, { col: cc, lm: false, flip: nx > 0 });
        }
        solidOnly(xa, spring + R * 0.82, c0, xb, top, c0 + R * 0.42, {}); solidOnly(xa, spring + R * 0.82, c1 - R * 0.42, xb, top, c1, {});      // the corners, for bullets
      }
      // The same for a wall that runs along x (between za and zb).
      function archX(mat, za, zb, c0, c1, spring, top, col, o) {
        o = o || {};
        const R = (c1 - c0) / 2, cm = (c0 + c1) / 2, seg = 14;
        const stripe = (u) => (o.stripes && Math.floor(u * seg + 0.001) % 2 === 0 ? o.stripes : col);
        for (const [z, nz] of [[za, -1], [zb, 1]]) patch(mat, seg, 1, 2 * R, top - spring, (u, v) => { const a = Math.PI * u; return [cm - R * Math.cos(a), spring + R * Math.sin(a) + (top - spring - R * Math.sin(a)) * v, z, 0, 0, nz]; }, { col, flip: nz < 0 });
        patch(mat, seg, 1, Math.PI * R, zb - za, (u, v) => { const a = Math.PI * u; return [cm - R * Math.cos(a), spring + R * Math.sin(a), za + (zb - za) * v, Math.cos(a), -Math.sin(a), 0]; }, { col });
        for (const [z, nz] of [[za, -1], [zb, 1]]) for (let i = 0; i < seg; i++) {
          const u0 = i / seg, u1 = (i + 1) / seg, cc = stripe((i + 0.5) / seg);
          patch("sandstone", 1, 1, 0.45, 0.4, (u, v) => { const a = Math.PI * (u0 + (u1 - u0) * u), rr = R + 0.42 * v; return [cm - rr * Math.cos(a), spring + rr * Math.sin(a), z + nz * 0.05, 0, 0, nz]; }, { col: cc, lm: false, flip: nz < 0 });
        }
        solidOnly(c0, spring + R * 0.82, za, c0 + R * 0.42, top, zb, {}); solidOnly(c1 - R * 0.42, spring + R * 0.82, za, c1, top, zb, {});
      }
      const STONE_A = [1.0, 0.95, 0.86], STONE_B = [0.86, 0.5, 0.36];      // pale and red arch stones
      const crate = (x, z, s, h, y, tint) => box("wood", x - s / 2, y || 0, z - s / 2, x + s / 2, (y || 0) + (h || s), z + s / 2, { surf: "wood", showTop: true, col: tint || [1, 1, 1], thin: true });

      // ---- floors ----
      floor("paving", -19, 16, 25, 26);            // Plaza
      floor("paving", 18, -21, 25, 16);            // Long
      floor("yardstone", -8, -27, 16, -5);         // dye yard
      floor("paving", -19, -3, -13, 16);           // Blue Alley
      floor("tile", -4, -4, 14, 15, "tile");       // Store
      floor("paving", -12, 3, -5, 11);             // well court
      floor("paving", -25, -31, -8, -24);          // Warden lane
      floor("paving", 14, 3.5, 18, 6);             // the Cut
      floor("paving", 16, -14.5, 18, -10.5);       // under the Arch
      floor("tile", 2, -5, 6, -4, "tile"); floor("tile", 3.5, 15, 6.5, 16, "tile"); floor("tile", -5, 6, -4, 8.5, "tile");
      floor("paving", -13, 6, -12, 8); floor("paving", -9, -26.6, -8, -24.4);

      // ---- the edge of the world ----
      mass(-20.5, 26, 26.5, 27.5, 5.2, SAND, { mat: "sandstone" });          // south town wall
      merlons("n", 26, -19, 25, 5.2, SAND);
      mass(-26.5, 16, -19, 27.5, H + 0.5, ROSE, { aux: dado(1.15, RED) });   // west of the Plaza
      mass(-26.5, -3, -19, 16, H + 1.2, CREAM, { aux: dado(1.25, BLUE) });   // west of the Blue Alley
      mass(25, 16, 26.5, 27.5, H + 1, PALE, { aux: dado(1.15, RED) });       // east of the Plaza
      mass(25, -22.5, 26.5, 16, H + 1.6, PALE, { aux: dado(1.1, GOLD) });    // east of Long
      mass(17, -22.5, 25, -21, H, OCHRE);                                    // Long's north end
      mass(-9, -28.5, 18, -27, H + 0.5, PALE);                               // north of the yard
      mass(-26.5, -32.5, -8, -31, H, OCHRE, { aux: dado(1.1, TEAL) });       // north of the lane
      mass(-26.5, -32.5, -25, -3, H + 1, PALE);                              // west of the lane and the Terrace
      mass(-25, -9, -19, -3, H, ROSE, { aux: dado(1.25, BLUE) });            // west of the Steps

      // ---- the shop row between Long and the yard / the Store ----
      mass(16, -27, 18, -14.5, H, OCHRE, { aux: dado(1.1, GOLD) });
      mass(16, -10.5, 18, -5, H, OCHRE, { aux: dado(1.1, GOLD) });
      box("plaster", 16, 4.9, -14.5, 18, H, -10.5, { col: OCHRE, surf: "plaster" });          // over the Arch
      archZ("plaster", 16, 18, -14.5, -10.5, 2.9, 4.9, OCHRE, { stripes: STONE_B });
      mass(15, -5, 18, 3.5, H, OCHRE, { aux: dado(1.1, GOLD) });
      mass(15, 6, 18, 16, H + 0.8, PALE, { aux: dado(1.1, TEAL) });
      box("plaster", 14, 3.2, 3.5, 18, H, 6, { col: PALE, surf: "plaster" });                  // over the Cut
      archZ("plaster", 14, 18, 3.5, 6, 1.95, 3.2, PALE, {});

      // ---- the Store ----
      mass(-5, 15, 3.5, 16, H, WHITE, { aux: dado(1.15, RED) }); mass(6.5, 15, 15, 16, H, WHITE, { aux: dado(1.15, RED) });
      box("plaster", 3.5, 3.5, 15, 6.5, H, 16, { col: WHITE, surf: "plaster" });
      archX("plaster", 15, 16, 3.5, 6.5, 2.0, 3.5, WHITE, { stripes: STONE_B });
      mass(-5, -5, 2, -4, H, WHITE); mass(6, -5, 15, -4, H, WHITE);
      box("plaster", 2, 4.0, -5, 6, H, -4, { col: WHITE, surf: "plaster" });
      archX("plaster", -5, -4, 2, 6, 2.0, 4.0, WHITE, { stripes: STONE_B });
      mass(14, -4, 15, 3.5, H, WHITE); mass(14, 6, 15, 15, H, WHITE);
      mass(-5, -4, -4, 6, H, WHITE); mass(-5, 8.5, -4, 15, H, WHITE);
      box("plaster", -5, 2.6, 6, -4, H, 8.5, { col: WHITE, surf: "plaster" });
      // The roof, with skylights: the sun comes down in bars through their timbers.
      const SKY = [[5.2, 1.6, 8.0, 4.2], [7.4, 12.6, 10.2, 15.0], [11.4, 6.6, 13.4, 9.4], [1.0, 12.8, 3.6, 15.0]];
      slabHoles("plaster", -5, -5, 15, 16, H - 0.6, H, SKY, { col: WHITE, surf: "plaster", stand: false });
      for (const h of SKY) for (let z = h[1] + 0.35; z < h[3] - 0.1; z += 0.62) box("wood", h[0], H - 0.5, z - 0.07, h[2], H - 0.32, z + 0.07, T({ col: [0.7, 0.6, 0.5] }));
      for (const px of [1.5, 8.5]) for (const pz of [0.5, 5.5, 10.5]) { box("sandstone", px - 0.3, 0, pz - 0.3, px + 0.3, H - 0.6, pz + 0.3, { surf: "stone", col: SAND }); box("sandstone", px - 0.4, 0, pz - 0.4, px + 0.4, 0.3, pz + 0.4, T({ col: SAND })); box("sandstone", px - 0.42, H - 1.0, pz - 0.42, px + 0.42, H - 0.6, pz + 0.42, T({ col: SAND })); }
      for (const bx of [1.5, 8.5]) box("wood", bx - 0.14, H - 0.92, -4, bx + 0.14, H - 0.6, 15, T({ col: [0.6, 0.5, 0.42] }));       // roof beams along the pillars
      // Pigment shelving across the middle: it breaks the line from the Plaza door to the yard.
      box("wood", 0.4, 0, 4.9, 9.6, 0.12, 6.1, { surf: "wood" });
      for (const sx of [0.4, 3.4, 6.5, 9.48]) box("wood", sx, 0, 4.9, sx + 0.12, 3.3, 6.1, { surf: "wood", thin: true });
      for (const sy of [1.05, 2.1, 3.18]) box("wood", 0.4, sy, 4.9, 9.6, sy + 0.1, 6.1, T({}));
      box("wood", 0.4, 0, 5.46, 9.6, 3.3, 5.54, { surf: "wood", thin: true });                         // back board: nobody sees through
      prop("shelfgoods", 5, 0, 5.5, 0, { x0: 0.6, x1: 9.4, zs: [5.0, 5.9], ys: [0.12, 1.15, 2.2] });

      // ---- between the Blue Alley and the Store: buildings around the well court ----
      mass(-13, 11, -5, 16, H, ROSE, { aux: dado(1.25, BLUE) });
      mass(-13, -9, -5, 3, H + 0.5, PALE, { aux: dado(1.25, BLUE) });
      mass(-8, -9, -5, -5, H + 0.5, PALE);
      mass(-13, 3, -12, 6, H, ROSE, { aux: dado(1.25, BLUE) }); mass(-13, 8, -12, 11, H, ROSE, { aux: dado(1.25, BLUE) });
      box("plaster", -13, 2.6, 6, -12, H, 8, { col: ROSE, surf: "plaster" });

      // ---- the Terrace ----
      box("sandstone", -25, 0, -24, -8, 3, -9, { surf: "stone", col: SAND, showTop: true });
      stairs("sandstone", 12, 0.25, (i) => [-19, -3 - (i + 1) * 0.5, -13, -3 - i * 0.5]);
      stairs("sandstone", 12, 0.25, (i) => [-15 - (i + 1) * 0.5, -25.4, -15 - i * 0.5, -24]);
      box("sandstone", -23, 0, -25.4, -21, 3, -24, { surf: "stone", col: SAND, showTop: true });
      box("sandstone", -8, 0, -22.6, -6.4, 3, -21, { surf: "stone", col: SAND, showTop: true });
      stairs("sandstone", 12, 0.25, (i) => [-8, -21 + (11 - i) * 0.6, -6.4, -21 + (12 - i) * 0.6]);
      box("plaster", -8.4, 3, -21, -8, 4.05, -9, { col: WHITE, surf: "plaster", showTop: true, aux: [0, 3] });
      box("plaster", -8.4, 3, -24, -8, 4.05, -22.6, { col: WHITE, surf: "plaster", showTop: true, aux: [0, 3] });
      box("plaster", -8.5, 4.05, -21, -7.9, 4.12, -9, T({ col: CREAM })); box("plaster", -8.5, 4.05, -24, -7.9, 4.12, -22.6, T({ col: CREAM }));     // copings
      box("plaster", -6.4, 3, -22.6, -6.25, 3.9, -21, { col: WHITE, surf: "plaster", showTop: true, aux: [0, 3] });                                  // rail on the landing

      // ---- the Warden lane's east end and the back door ----
      mass(-9, -31, -8, -26.6, H, PALE); mass(-9, -24.4, -8, -24, H, PALE);
      box("plaster", -9, 2.6, -26.6, -8, H, -24.4, { col: PALE, surf: "plaster" });
      slab("w", -9, -26.75, -24.25, 2.6, 2.82, 0.1, "wood", T({ col: [0.6, 0.5, 0.4] })); slab("e", -8, -26.75, -24.25, 2.6, 2.82, 0.1, "wood", T({ col: [0.6, 0.5, 0.4] }));

      // ---- dressing: Long ----
      plinth("e", 18, -21, -14.5); plinth("e", 18, -10.5, 3.5); plinth("e", 18, 6, 16); plinth("w", 25, -21, 16);
      cornice("e", 18, -21, 3.5, H); cornice("e", 18, 6, 16, H + 0.8); cornice("w", 25, -21, 16, H + 1.6);
      vigas("e", 18, 6, 16, H + 0.25); vigas("w", 25, -21, 16, H + 0.95);
      const SHUT = [[0.55, 0.85, 1.25], [0.5, 1.15, 1.05], [1.3, 0.75, 0.5], [1.25, 1.1, 0.6], [0.9, 0.9, 0.9]];   // shutter paints: blue, green, red, yellow, grey
      door("e", 18, 12.2, 1.5, 2.3, SHUT[1], { awning: 2 }); door("e", 18, 8.6, 1.2, 2.2, SHUT[4]);
      door("e", 18, 0.6, 1.6, 2.3, SHUT[0], { awning: 3 }); door("e", 18, -3.4, 1.2, 2.2, SHUT[3]); door("e", 18, -7.6, 1.5, 2.3, SHUT[2], { awning: 4 });
      door("e", 18, -17.6, 1.4, 2.25, SHUT[0]);
      for (const [z, k] of [[13.5, 0], [10, 0], [7.4, 1], [1.2, 2], [-2.2, 2], [-6.5, 3], [-16.2, 3], [-19.2, 0]]) win("e", 18, z, 3.5, 1.0, 1.4, SHUT[k]);
      door("w", 25, 13.0, 1.3, 2.2, SHUT[2]); door("w", 25, 6.4, 1.6, 2.3, SHUT[1], { awning: 1 }); door("w", 25, -3.6, 1.3, 2.25, SHUT[4]); door("w", 25, -10.2, 1.6, 2.3, SHUT[3], { awning: 2 }); door("w", 25, -16.4, 1.2, 2.2, SHUT[0]);
      for (const [z, k] of [[14.6, 1], [10.4, 1], [4.6, 0], [0.2, 0], [-6.8, 3], [-12.6, 2], [-18.6, 2]]) win("w", 25, z, 3.6, 1.0, 1.5, SHUT[k]);
      for (const z of [11.8, 2.4, -8.6]) win("w", 25, z, 5.9, 0.8, 1.0, SHUT[4], { grille: true });
      // The old north gate, shut for good.
      slab("s", -21, 19.6, 23.4, 0, 3.6, 0.12, "sandstone", T({ col: STONE_A })); slab("s", -21, 20, 23, 0, 3.2, 0.16, "wood", T({ col: [0.8, 0.72, 0.66] }));
      for (const yy of [0.5, 1.6, 2.7]) slab("s", -21, 20, 23, yy - 0.06, yy + 0.06, 0.19, "metal", T({ col: [0.42, 0.42, 0.45] }));
      // Lines of dyed cloth across the street.
      for (const [z, y, n, seed] of [[12.4, 6.1, 5, 1], [7.0, 6.3, 6, 2], [1.6, 6.0, 5, 3], [-3.6, 6.3, 6, 4], [-8.8, 6.0, 5, 5], [-15.6, 6.2, 5, 6]]) prop("clothline", 18.1, y, z, 0, { x1: 24.9, n, seed });
      for (const [side, plane, z, seed] of [["e", 18, 10.4, 1], ["e", 18, -1.6, 2], ["e", 18, -5.6, 3], ["w", 25, 9.2, 4], ["w", 25, -7.2, 5], ["w", 25, -13.4, 6]]) prop("skeins", plane, 3.05, z, 0, { side, seed, n: 7 });

      // ---- dressing: the yard ----
      plinth("s", -27, -8, 16); plinth("w", 16, -27, -14.5); plinth("w", 16, -10.5, -5); plinth("n", -5, -8, 2); plinth("n", -5, 6, 16);
      cornice("s", -27, -8, 16, H + 0.5); cornice("w", 16, -27, -5, H); cornice("n", -5, -8, 16, H);
      merlons("s", -27, -8, 16, H + 0.5, PALE);
      for (const [x, k] of [[-5.5, 0], [-2, 0], [14.2, 3]]) win("s", -27, x, 4.1, 1.0, 1.5, SHUT[k]);
      for (const [z, k] of [[-24.5, 3], [-20.5, 3], [-17, 2], [-8, 2]]) win("w", 16, z, 4.4, 1.0, 1.4, SHUT[k]);
      for (const [x, k] of [[-2.5, 1], [9, 1], [12.5, 1]]) win("n", -5, x, 4.6, 0.9, 1.2, SHUT[4], { grille: true });
      // The pigment store against the north wall: this is what the charge is for.
      for (const px of [1.2, 5.8, 10.6]) box("wood", px - 0.09, 0, -24.6, px + 0.09, 2.7, -24.42, { surf: "wood", thin: true, col: [0.75, 0.65, 0.55] });
      box("wood", 0.9, 2.7, -24.7, 11, 2.84, -24.4, T({ col: [0.7, 0.6, 0.5] }));
      prop("leanto", 0.7, 2.84, -27, 0, { x1: 11.2, z1: -24.3, y1: 3.75 });
      box("wood", 1.0, 0, -26.95, 10.8, 0.1, -25.2, { surf: "wood", showTop: true });                      // plank floor of the shed
      for (const sy of [0.9, 1.75]) box("wood", 1.0, sy, -26.95, 10.8, sy + 0.07, -26.2, T({}));
      for (const sx of [1.0, 4.2, 7.5, 10.7]) box("wood", sx, 0, -26.95, sx + 0.1, 2.5, -26.2, T({}));
      prop("shelfgoods", 6, 0, -26.6, 0, { x0: 1.2, x1: 10.6, zs: [-26.6], ys: [0.1, 0.97, 1.82], sacks: true });
      prop("barrels", 2.2, 0.1, -25.6, 0, { n: 3, seed: 3 }); prop("barrels", 9.2, 0.1, -25.7, 0, { n: 4, seed: 8 });
      // Cover.
      crate(13.6, -17.5, 1.3); crate(13.6, -16.1, 1.3, 1.3, 0, [0.9, 0.85, 0.8]); crate(13.6, -17.5, 1.1, 1.1, 1.3, [1.1, 1.0, 0.9]);
      crate(11.2, -7.2, 1.3); crate(9.8, -7.0, 1.0, 1.0, 0, [0.85, 0.85, 0.9]);
      crate(-2, -24.5, 1.3, 1.3, 0, [1.1, 1.0, 0.85]); crate(14.2, -24.8, 1.3); crate(14.2, -23.5, 1.0, 1.0, 0, [0.9, 0.9, 0.85]);
      // Drying frames with cloth on them: you cannot see through, but bullets can.
      for (const [x, z, len, rot, seed] of [[-4.6, -19.5, 3.4, 0, 11], [9.6, -13.2, 3.2, 1, 12], [-3.2, -7.6, 3.0, 0, 13]]) prop("rack", x, 0, z, rot ? Math.PI / 2 : 0, { len, seed });

      // ---- dressing: the Plaza ----
      plinth("n", 26, -19, 25); plinth("e", -19, 16, 26); plinth("w", 25, 16, 26); plinth("s", 16, -13, 3.5); plinth("s", 16, 6.5, 15); plinth("s", 16, 15, 18);
      cornice("s", 16, -13, 15, H); cornice("s", 16, 15, 18, H + 0.8); cornice("e", -19, 16, 26, H + 0.5); cornice("w", 25, 16, 26, H + 1);
      vigas("s", 16, -5, 15, H - 0.55);
      for (const [x, k] of [[-10.5, 0], [-7.5, 0], [-2.5, 2], [1, 2], [9, 2], [12.5, 2]]) win("s", 16, x, 4.0, 1.0, 1.5, SHUT[k]);
      door("s", 16, -9, 1.4, 2.3, SHUT[0], { awning: 1 }); door("s", 16, 11, 1.5, 2.3, SHUT[2], { awning: 3 });
      for (const [z, k] of [[19, 2], [23, 2]]) win("e", -19, z, 3.8, 1.0, 1.5, SHUT[k]);
      door("e", -19, 21, 1.4, 2.3, SHUT[3]);
      // The town gate in the south wall: timber, studded, shut.
      slab("n", 26, 1.6, 6.4, 0, 4.3, 0.16, "sandstone", T({ col: STONE_A })); slab("n", 26, 2.1, 5.9, 0, 3.8, 0.22, "wood", T({ col: [0.78, 0.7, 0.64] }));
      for (const yy of [0.6, 1.9, 3.2]) slab("n", 26, 2.1, 5.9, yy - 0.07, yy + 0.07, 0.26, "metal", T({ col: [0.4, 0.4, 0.43] }));
      crate(11, 21, 1.5, 1.3); crate(12.5, 21.3, 1.0, 1.0, 0, [0.9, 0.85, 0.8]); crate(-12, 19.5, 1.3);
      prop("cart", 16.5, 0, 22.8, 0.5, {}); prop("palm", -15.8, 0, 23.6, 0, { h: 7.4, seed: 2 }); prop("palm", 21.4, 0, 23.4, 0, { h: 8.6, seed: 5 });
      box("sandstone", -16.6, 0, 22.8, -15.0, 0.45, 24.4, { surf: "stone", col: SAND, showTop: true }); box("sandstone", 20.6, 0, 22.6, 22.2, 0.45, 24.2, { surf: "stone", col: SAND, showTop: true });   // planters

      // ---- dressing: the Blue Alley, the Steps, the well court ----
      plinth("e", -19, -3, 16); plinth("w", -13, -3, 3); plinth("w", -13, 3, 6); plinth("w", -13, 8, 16);
      cornice("e", -19, -9, 16, H + 1.2); cornice("w", -13, -9, 3, H + 0.5); cornice("w", -13, 3, 16, H);
      door("e", -19, 9.2, 1.3, 2.2, SHUT[0]); door("e", -19, 2.2, 1.3, 2.25, SHUT[0]); door("w", -13, 13.2, 1.3, 2.2, SHUT[0]); door("w", -13, -0.2, 1.2, 2.2, SHUT[4]);
      for (const [z, k] of [[12.5, 0], [6, 0], [-0.5, 0]]) win("e", -19, z, 3.7, 1.0, 1.5, SHUT[k]);
      for (const [z, k] of [[9.6, 0], [1.2, 0]]) win("w", -13, z, 3.9, 0.9, 1.3, SHUT[k]);
      slab("w", -13, 5.85, 8.15, 2.6, 2.84, 0.1, "wood", T({ col: [0.6, 0.5, 0.4] }));
      for (const [z, y, n, seed] of [[11.4, 6.0, 4, 21], [5.2, 6.2, 4, 22], [-0.6, 6.0, 4, 23]]) prop("clothline", -18.9, y, z, 0, { x1: -13.1, n, seed, blue: true });
      crate(-14, 4.5, 1.1); crate(-18.2, 9.5, 1.3);
      prop("pots", -18.3, 0, 14.2, 0, { n: 3, seed: 4 }); prop("pots", -13.7, 0, -1.6, 0, { n: 2, seed: 9 });
      // The well.
      tube("limestone", -8.5, 7, 0.85, 0, 0.75, { seg: 18 }); ring("limestone", -8.5, 7, 0.62, 0.85, 0.75, { seg: 18 }); tube("limestone", -8.5, 7, 0.62, 0.1, 0.75, { seg: 18, inside: true });
      colliders.push({ t: 0, x0: -9.3, y0: 0, z0: 6.2, x1: -7.7, y1: 0.75, z1: 7.8, surf: SURF.stone, stand: true });
      prop("dye", -8.5, 0.32, 7, 0, { r: 0.62, dye: 4 });
      plinth("n", 3, -12, -5, 0); plinth("s", 11, -12, -5, 0);
      door("n", 3, -8, 1.2, 2.2, SHUT[0]); win("s", 11, -8.5, 1.3, 1.0, 1.2, SHUT[0], { grille: true });

      // ---- dressing: the Terrace and the lane ----
      plinth("e", -25, -24, -9, 3); plinth("s", -9, -25, -19, 3); plinth("s", -9, -13, -8, 3);
      cornice("e", -25, -24, -3, H + 1); cornice("s", -9, -25, -19, H); cornice("s", -9, -13, -8, H + 0.5);
      door("e", -25, -12, 1.3, 2.2, SHUT[1], { base: 3 }); door("s", -9, -22, 1.3, 2.2, SHUT[4], { base: 3 });
      crate(-14.5, -15.5, 1.3, 1.3, 3); crate(-22.5, -12, 1.3, 1.3, 3, [0.9, 0.9, 0.85]);
      prop("rack", -20, 3, -18.5, 0, { len: 3.6, seed: 31 }); prop("rack", -13.5, 3, -11.2, Math.PI / 2, { len: 2.6, seed: 32 });
      prop("pots", -24.2, 3, -22.6, 0, { n: 3, seed: 6 }); prop("tank", -22.8, 3, -10.6, 0, {});
      plinth("s", -31, -25, -9); plinth("n", -24, -25, -23); plinth("n", -24, -15, -9); plinth("e", -25, -31, -25.4);
      cornice("s", -31, -25, -9, H);
      door("s", -31, -19.5, 1.4, 2.3, SHUT[1], { awning: 2 }); door("s", -31, -12, 1.3, 2.2, SHUT[4]);
      for (const [x, k] of [[-22.5, 1], [-16.2, 1], [-10, 1]]) win("s", -31, x, 3.8, 1.0, 1.4, SHUT[k]);
      crate(-19.5, -29.8, 1.3); crate(-11, -30.2, 1.3, 1.3, 0, [0.9, 0.85, 0.8]);
      prop("clothline", -24.9, 4.6, -27.6, 0, { x1: -9.1, n: 5, seed: 41 });

      // ---- cover in Long and the Store ----
      crate(21.4, -18.6, 1.6, 1.3); crate(24.1, 1.5, 1.3); crate(24.2, 2.9, 1.0, 1.0, 0, [0.9, 0.9, 0.85]); crate(19.0, 9.5, 1.3);
      prop("stall", 23.9, 0, -6.2, Math.PI / 2, { dye: 1 });
      crate(4.2, 1.2, 1.3); crate(5.5, 1.0, 1.0, 1.0, 0, [0.9, 0.85, 0.8]); crate(-1.5, 10.5, 1.3); crate(11.8, 11.5, 1.3); crate(11.8, 12.8, 1.3, 1.3, 0, [0.9, 0.9, 0.85]); crate(11.8, 12.2, 1.1, 1.1, 1.3);
      prop("sacks", -2.6, 0, -2.4, 0.3, { n: 5, seed: 5 }); prop("sacks", 12.2, 0, -2.2, 1.2, { n: 4, seed: 7 }); prop("barrels", 12.4, 0, 7.6, 0, { n: 3, seed: 12 });

      // ---- the town beyond the walls: roofs, a tower, nothing anyone can reach ----
      const far = (x0, z0, x1, z1, h, col) => box("plaster", x0, 0, z0, x1, h, z1, { col, collide: false, lm: false, clip: false, cut: false, faces: 0b110011, far: true });
      far(27.5, -30, 36, -12, 11.5, PALE); far(28, -10, 40, 6, 9.6, OCHRE); far(27.5, 8, 34, 24, 12.2, CREAM); far(30, -44, 44, -32, 14, ROSE);
      far(-8, -42, 10, -30.5, 10.4, CREAM); far(12, -40, 26, -30.5, 12.6, PALE); far(-30, -46, -12, -34, 11.8, OCHRE); far(-40, -30, -28, -12, 12.8, PALE);
      far(-38, -10, -27.5, 8, 10.6, ROSE); far(-36, 10, -27.5, 28, 13, CREAM); far(-24, 29.5, -6, 40, 9.2, OCHRE); far(8, 29.5, 30, 42, 10.2, PALE); far(-4, 34, 6, 46, 13.5, ROSE);
      prop("tower", 31, 0, -37, 0, { h: 24 }); prop("dome", 2, 10.4, -36, 0, { r: 3.4 }); prop("dome", -33, 12.8, -21, 0, { r: 2.8 });
      for (const [x, z, h, seed] of [[30, 16, 11, 11], [-30, -2, 10.5, 12], [20, -33, 12, 13], [-14, -36, 11, 14], [-10, 32, 10, 15], [33, -4, 12, 16]]) prop("palm", x, 0, z, 0, { h, seed, far: true });

      // ---- the vats ----
      const VATS = [];
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) VATS.push([-1.5 + i * 3.6, -9.6 - k * 3.4, 1.35, [0, 1, 2, 1, 3, 0, 2, 0, 1][i * 3 + k]]);
      for (const [vx, vz, vr, dye] of VATS) {
        tube("limestone", vx, vz, vr + 0.3, 0, 0.3, { seg: 22 });
        ring("limestone", vx, vz, vr, vr + 0.3, 0.3, { seg: 22 });
        tube("limestone", vx, vz, vr, 0.02, 0.3, { seg: 22, inside: true });
        colliders.push({ t: 1, x: vx, z: vz, r0: vr, r1: vr + 0.3, y0: 0, y1: 0.3, surf: SURF.stone, stand: true });
        colliders.push({ t: 2, x: vx, z: vz, r: vr, y: -0.15, surf: SURF.water });
        prop("dye", vx, 0.12, vz, 0, { r: vr, dye });
      }

      // Light, in the units both the baker and the shaders use: sun irradiance at normal incidence
      // and sky radiance. skyRadiance() here and the sky shader are the same formula.
      const LIGHT = {
        sun: [0.409, 0.669, 0.617], sunE: [3.2, 2.98, 2.6], zenith: [0.1, 0.175, 0.35], horizon: [0.36, 0.42, 0.5], glow: [0.5, 0.42, 0.3], ground: [0.27, 0.23, 0.18],
      };
      function skyRadiance(dx, dy, dz, out) {
        const L = LIGHT;
        if (dy < 0) { const k = Math.min(1, -dy * 6); for (let i = 0; i < 3; i++) out[i] = L.horizon[i] * (1 - k) * 0.8 + L.ground[i] * k; return out; }
        const t = Math.pow(dy, 0.42), s = Math.max(0, dx * L.sun[0] + dy * L.sun[1] + dz * L.sun[2]);
        const g = Math.pow(s, 8) * 0.22 + Math.pow(s, 64) * 0.55;
        for (let i = 0; i < 3; i++) out[i] = L.horizon[i] + (L.zenith[i] - L.horizon[i]) * t + L.glow[i] * g;
        return out;
      }
      // What each material reflects on average (bounce light); the textures are tuned to match.
      const ALBEDO = { plaster: [0.74, 0.71, 0.64], sandstone: [0.62, 0.53, 0.4], paving: [0.5, 0.45, 0.37], yardstone: [0.55, 0.5, 0.42], tile: [0.46, 0.25, 0.16], wood: [0.3, 0.21, 0.13], limestone: [0.66, 0.64, 0.58], metal: [0.3, 0.3, 0.32], dark: [0.02, 0.02, 0.02] };

      return Object.assign(finalize(), {
        colliders, props, decals, SURF, LIGHT, skyRadiance, ALBEDO,
        probes: { x0: -26, y0: 0.35, z0: -32, dx: 2, dy: 1.45, dz: 2, nx: 27, ny: 5, nz: 31 },
        bounds: { x0: -27, z0: -33, x1: 27, z1: 28, y1: 9 },
        sun: LIGHT.sun,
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

    /* Baked light for the map (generated by dev/tools/bake.mjs; do not edit). */
    const BAKE = { hash: "c7197fe749719bdc", lm: { size: 512, scale: 2, lum: "7L1br2VZdiY0xphr73NORGTkpS62y+Uqu1u0G5BoN+qWEPwBJPgPvANSS8ATEuIFCQmQeECCP4KEBC+NGoS4tM21jbvpdrdd7a6uclVmRkbEOXuvNcdA4zrn3mefuGRmpbPSscuuijixz95rrTnnuHzjG9/4W7sGfT18+qfPXt4dVgYQQcKOJNsG/9I/BwiiPwNCAP+jCKKIQN/Wvh5uj11QX7BfBMDfIPonRNDfuXpif0IAWW9f3B64b8fj1rl3FpY/+H1oSMAsuDR9HwHjo8ePb24IsTUSRhLmfvjRcT2uAAwARCiIvXcAoSZdCPiO/8ZfWxaU7eXt3boxILPom2Xb+C/8OpIIi3RmQGEWaZ1R78zvRG9LbzT+BPZDBEH7G/d+PPT2G2BXA6Ifwv5rAsJCj/VaMZ4NMCMhkn+6Pxnwx4H5SOwuEFhEP259+fz5xtumlwjL9bc/uiJge8aIBPhypUbUCPPS9BmzMDPrdenVoH0zSxdBu1G9aBYC/7bz138w/2UVW1giexb6+AEBm36GdAKU+c0oQuK/gIjsTwoXe2qLrHj2dnsd+o0+SfENxAhNeFzYXqCz7xp9RKRPTTZmoMXvtwHrZ95+Z9MbYn/o+vAx9phuGeFFNrYrbHYn4G+wS4Uu8X1ou9sWgCCvFGM17PYAJZ+z/7L+yHclC8RK2l2KvhMFqSFvkjcuyLZx0P9iH+yflv+lyyW23ewN+mBot+8v9akTItC26Yf4SiPg8/1OxO9TT6HEx/qV675GP27oF1SP1tdH4HUvfdaA1HakqwMC9mT8M3RD6qXqP/nPIS4N/Cd2xbYoQLDmo5m2i/73rezRjxNSIwHWjcb6uyJytQHrptA1MTuiC9S73hv6fesxAN433ZLiD942enyAP2tE3Ox21YroTmPJlQToHBtTP43dFNlaxiL7k44/ouTNx363Y4soK4bh82u0j0BEIty2etC+7r5ruNkuss+hfCz+5NC3Bfh+JGHZ630QEchxswtDJJZ+6I/DfiDE9hO/GbtgcqMlsaN9f6PfkFuk166/GmF9lostTT7y2Ljd/wCUe95cAfge1tOqthg7qFnYxqLLqdm5kwVs2bEtDe0cdXUo9mmb2xEyu2w2Uv/SzXyZFTRzerhRU8gcx1gPo3kBXVt9C7oh1w8iW2UzN2pi0Yx1Lb/geJYoyPZHt2SxdHVuoey2WkfxZyG1l/LEibB9N8Un6/8zCtBOf8VcDOZH2XLHMwX2J+23pHdjO5N1H7MuLC9qgGExmxef73vHV1VXnGKx8trt4/yM4uvX3g5HrBo2tJUFvVfb5XrO2Py+lHvTT8cuIkR2/t2lmRuTh5Yf4CDNVoTcXqRt1F/tK2IDO1N+U2Cujtfuj0ufUkNGRmoiUr5U0m677yMzqn40m21S/QeM021+Hf3K/IDEnyQeEkF6ft/jWLslTzVBJ2aUOI1qFNFcJfsZE3RDb59QcQT787F7YcT9xpgexI1dPDUkdSMijRm2m+OqtyN6oDlOswDsutgtazxk30TurXJDcfkwt2G+WHDBBuC99TdLJtx1r2JTf+pnfu16afl5vgN0j+o/I+kVkN2YnH2J5MMIv7cy6VPGNFkcbjGipNyCYrbI/tSBoaHbJsHtSlhPiNkD0X9BMwK6p/wMEW61hhRHXKSOga+k2onh38ueYZg8zDPki4luamOLv/diBYmDEI/MYpEIyDAjgvGNGmua1xS7cNiw79C/pHXf/b7+6kX0Gp5sB5FNPm6PG+pOEJBGAHHCbVOEEZH4HgxbFlswTJIbMbm43Pdecdbts7lOg34YEa4ruFMCqajAt4EGZmaRbJdGSGjHQM78v/2XOXS/WDuobLfeCI5POG8HzS2gxa9I6uJ3EqGhmgR9A/vu67o10gi7SSRcIaK3vE6Jy5Xmi20XRu4ToB5T2GypPZvxXS6+Oru2f+/wiYdTmcvkXhmPEW2xy8Bxeuww2YR9g+YbYFssD+l61rgtx+uNqMuLmyUCFpRVD57tDBEPI3w310fXA03LbwfE7xstt6hI8A3svzneRR05bxpD22c2XMuT+KfaoeL6DVs2ks0jnVhyDz7C85UvsJXTWFeddaNVpG9EhM+f6kawE4gRtrO4+yZk25HCi33N2AB5m3YWGCOzkPyM+KTc3UDNzb1dJElYNxknZ8TUEQraBuHcz5oVHXnR33XHghZU5D4Ji44RIuEUB3lMjeRZAQxb1AFot20W1AI+7ns+dCJNAfeWwGHsw3EjHCEdIsddesI2nTecDbDUj+SVG2D1pFRv+mr3Urpm80RIHujot7BUfmQ31WVpdkEaFtkGJ/VVERfnF7sVZYTJ1sZewnZFn+kDRYAf/SCyG0ljAulmhOPwyHqlP2aixUwP+TvMnXAHcsuRgTv6O8pjkVwdx0kXSaNRx0N8283+Uc8yT0mCsN50/KJvvAqSxfajJ/oZQ6KvywgESOJAyKbWSPPJbVt29sD8S/1ZEh3mFWuiOIZFGuMB2o53ixyxZYZokimGfyxGsHu+Q+Qs/0eL5AHwyfKnYFG1P2Lbap4Tpoe0r+3YFgvB7eeR7sZH+yb3+5cwHZzROWbGjk9+vl7bV2hAFNCALjg5kmIuQOMRNYHdwQNWg2Txt16dBqaeXbmNlQj4p0jEkSskfaaCQpDvtz9xuvt8Z+bk4BFXnNnYjxqbNccV/Hmkx7UfcARQGUgANC7vk56ZLV2FpiaMIt7QOw5PprfDEd9lYCHcLAry+JIxow3KdMUX3q0WSUZ+7qYwjIBMhuFCStBt9cjjpX07mO+wJ8KamVlIhhYCgMfcfqoWP9cewJGG5x6W2pOzHM8NsYQh8MOMkfbBP/7kVz+yC9Ssyg6W2O/rRtRfD5ALmvo1eyIRetsjb+QegHzNul1v5JMVpUguMN18BgHWZOIRT0Km4FPGlgkgYNoVtl3QwocMfwacpNdJfg711s1FbbHTzQVA+ij25ab8jsKT2CJY+1zdp+G89ZnkRSVs1JAzqNeftyYNmXs+b/C8IRLpPAyvygS5sYcugHLgj9rRM13bACLuA+n0N8BdEEXsbDtYKDKzDtQkYBZN0jdzmxHTx3bFZ88IHz3VH/7mH2BrKJ19i3kIwI4uItIWp5JR3AY5EK1X1SX8lgwDVOk9TAbe1y7PI0mFTCN2Q5w3hhklD6Xr6Rk0GoEKVMTi4Yn6852bOj0I9gH66JkwAwOJDAoryhBHhvPLA3axdMrvP3BoiZ2YO0bC+eg+UUgdBZvDtRF8UkP16pXDnEb799bfAjbLU3njK9wTe3qmN8a2YTFPCvl6a+bFfckUjvzYccaE5VLDQ3LciwXe4Xjf/5v/wsq7Baht/g3d7SBmfElNmCnQTLtZj3bEHKU+cfYbJN2L5DsDKv6IEzw9V6Z02GGU6d4z8aCLpGB28qRA7XJHIibflCBpNyzWNddAy7IyK5JJlR4KdI+jLeTMLMMd8+ShPPSN70yUzb2o7YTJpvsGD6TBHNqp6/WN1RFhARx40HkAIJeyQE1QNQahxRyP/3DT+x7BNnptgFbBvi4RtFuW7vZWt4JWWmxJPUrP/ZpL5Ksg//p/+yu3Lxl6D/zCIAcH5DReNh+gJ0EhI4V7Fz18XlmJ8+cRk0CAAo52O7Lqp1WfGzvAjppReRIWWLPguQ2AsQzgkGREhbIx6R5eyqvg8P16nRqhPYFb812cFRpPB3qFvwF4SYblmVRJZj7mROy8kz9puzr2aLfw/0xOYcBNWUbIfEB/iU6h+FdBgQPtQEuyxYEAr4l0jk0TjkVNKbV47HW6acVYZ3RQLi9XBIeT0wgtwqEOP/jtv/PJptf8//6zcRx11+gmsOwizEk3vKhBj/PG0sz6mGNB3WZkjsZqYD1OUGSgHrwZiPbyiQxwN9H5CNSwgu3E9fOcTJUW/aeeFSMccaZ9ie7z7cmd+lAsvzxdh4ZMYQLtcAhm/Sz2CWddAjLOF4bF65NQoQYW/OtFN/e6WepKG+BXBFUnwnNfdz8fjHQdyDwHY48CpTox9d7u/w1E95uIVKfv2GoPwryPmwhn5ldgB4Ajmo1L9ifCIodv48Gwzb/0++bwLXrWW9LwSc9Bt6fZ3ZTkuioIi17wIK0LGgYrHjhVyJGHok6crFeOv9rj5lMgNAOsCgwSByqYMOPoLpAQSCVV8UCEnl/l1pACh9BDj6gpYaUqEbV4YFz5vadRaJVrIOmLHbhEiMPxC6y9LUCZf4ajhaqTSVVvZK4Tnrg6PEeD/YGCRXLpf+24Eq+yXyErKRhBkEFTREfzxxHqo8fticDY2nKPI+E1Ls8zBfBqeba1/aLZzfb0Uw4M2P/DHGshaQDtGbNiOES+ISwF8mCEGdLFds96JMveBZfhYcmNYfcZYfWUDleh4DRDzoDQzSfXB5Y5d6BCV+NWC9mOADJGxFolGPdwMuG2UmuRUKUVfNRpZWJq/6fpT3cMmXyRm1rDkcvmNTu6JG0hhFuHAgRfg/xPP8MskCDijBwut3S3g46t6UV0yhAYBDv7YWJpxAbv1yXFZndcBRJfdr6DfsS2XuGicMrGsn+hv9SG/9Xqr+bsoMyGRmFjMMp96Omqloz0yUvfxIsQhJ8+6uLBKEZ0FvmxW4aIoh2ayMONGeFVdFY4XUZWUmV/rWHZsuo9YFBBWEkq+nMOMAwT/eDEaDOADWjEDbTdrVqwwBsxwwbJyFl/0KGxOj3uhlqQbX5LDG2XeZVT4fFuOIFeT8fH+oFaF+140d+f7YKIJ4Uwg86oswMB666lR1eHQ48ixthFnGZQ6ulGTc4zGmrs5dcA6qHbMbCgmgxhtgi/B4IYcd2yiPKC2k4xNzZChJtAh44X7IDc/LAE9hZW+acfJUY9kF0NAOJZEpznfTKS/rDIHCGgjJo7cBAfwK0GJYHAMn0yZFoZQhaAdvFCTtUb4nySOEyZmMFwzfUnqUUIzNrSZSLQp3i7tkZmaNQFGhxgB65pXQUR7gwZ88MF7j60nr7AA8f9ngOQSPOnmor+3/75FQg8wWdxhexO0hyuxtSBv6RHzLpT4kIQlj0oN55lmj1vuv5qQah3XdcsK7FSnTSk2mTREEP/zvpTq1NYMKhHvWvM3ZqsQlQp4u/+NSxvntXQisHmfGtwu8IUnB6HfAqRqcBUJYLEVMt2S6AWiW8KFBUHBpeiCv0IBVHhfBotf6YCuSLeNo/ZaPv54QaXXRAEPNrz/DTRqcbFbIgattdJHgD+T39MVQgvjlTmjOuLu/cePeVnUbjz7MZSL424STI8yopXMSc8C/EY1QHd5GtJYkaWJ6pVaJb2GNTsm8X4B5vmlXZSaLNyb3AOsLEdadGq3ibGWgg4YImMYxz0qu8DThSQhHgn6NdO90StKPjIY4PaQnJSLsg4Lg4tZrTAkY8NUkazBBSzdktFNpNBw3EQvBs67I7AIY7l58/eO+LNk8h6g4/lVLXYjFRhnJs5LTIU7fA1/I/CB9QKE05sCbuRTz969Gw6PMWKkMx25MRLhovoS9RwohiT1WMHQCzYTOpMVHOi6JJlc5SOXtvfBHYKE7cAHP3UkrMf2PIAhiQ/1OnOqoTAvHa5WWX8wdkX8Z2V94VZdjsXj9rewFTBgR8HxMpNw3LKXJBP+0i0zpCxn/kOy8mJtH9kR1SBAwvDT/nDl9v24qMnMxZQ8IQHWoGEctCEZObwveb8O7qdKSlCgcaUJYw8Ipzhb8ARXtnJjew2P4iXLdg7lq1jCyZGhKVhmSJVhIRGKcIyBXa9mNAskhc18bzu2EpDbPGQMY+Yg+PlZWF/dHk2ZaKxWR1y5EUw6mN5Pgc9zzkcXiCuHM9MHxuWMKJFTBgwjDnbSrBndhixbBa/h/epYpPR3ERy/4TTINicb2kBJQO83J5eU39xdWgFFWYkFnZGCnZVM8stKw/3675yyf7LeZ4oZR1lLo442sD5RIKVNG1dPwzijLsgkbhJdpKQr80OD24QIjRsndWKMyRiK15BQS9LMUCznXekoB5p7o9cgWtUdUjRoin9Dl4YVt06ywM4eYdz/i8kwyfyhrDVfsw2LZW/t+lH9kH1i/BTTVHAecWVKats901FUPRl4PC9kyeKreObz8I5kTtahB5fPzr+7MXesyHPKjmwyiozO7VJsG3n517u4x1n/B+iEcRkpUxG/TDtmsak9qPFMn0F7Q3UE4S2MxgUje1gBiWS9GBlRPGwK7X3BrNS56myYTxY/kKC1GGFQf19A96dABFlX7S6YdynUmj0HX/1dzPpStcbUbjBGoPSMyplnv2xNDEcs7CUCSYvM6IpFQE83zVQg5aQha2Tkl/3UW3GshpFM3BCZuB1VrYRGFSioJD4tnD/zek5OsjCV9fAbXd4sep28FOEFvXigCglokczl5JXx0lifpX9d0LFVOvCiTwqp2bDT7VHfVacNT9tFAGjDi5QlVMONxekf6d8AyYQOrDN7iUl8+WGWmqbRedRSLb6cJHE7VBkbdhMlZeDED78U3JIbSozQGb+g4o1IN3Ya5XO0ghyYHA/T8qFCZbXRkrzSFw+f8bYkl8+1WIY0xE43MmCe6RtIqVIUv0NNFg071dmkIKikuR1h40DS+QwVgEytPC2MqDF09wfz1o6kqDsp54iWZGMmWEqeiRUljRcqFxXsLW1Fh2zQ2OYW+NE262AGwnbd8bmtFzB3tqjZUasP8fKj6CpoHL+sAqM7OAPRMOA/k+Xxy8ntM4prE6aEsJk9MpUnPTTiiMIr/xgSgopilaJtlchAROW9xhCsnDn5XmcOdlQpTwnWRZVxJLaRtqCsZT5KK8mHmPrgyHDz50omdw3KedjVi+8mD0xSs7AYAedHPyzakC0MyRZE0dGUE0fwSnMBCjLPWZrYKLCTD0vGUlSBVEeMfadZClktCh0u2p2n2IlJoObe9c6sPB1gGIMFLV/1F4spsyEG3BvmUvHEzbo2B7qzZpHLp6sREGdJBzQKJPiSRPQVC+SaHwLGDhYSBlDONYWfJeiBkPWiJUhI3PpN2FfCa7tRLIbpQKteCxLA17dKUrGFgP0xQoBDAqRzdIHvbJ+hKsqcuMr7H/ShQoqyeMBJ/Tx4dkwWnUUBEacEDU5KTCjO4YE3hLpzg3lD1GM1e0dKNANtbLTRhUuKym9a5cV9C4GAJB1LBn8RnnISLxu5aFamm6FiW+ZPrhLfMZTj4FWYXEVs/9vKvGMuNgulw/rtQU7IopH6SY0nMVXmwPyysqvDO4FVrlWfN9nt6HTbsIUJV2/2CKVb0dhVR+mm6PiJY4cxFA53O5YWWrkbRCyoVzM/0/oPBwZHNBgNEZoThnjj3KIY+tGvE9yZiy1TEURKCY0F6/adkM2dUnw8AThxtoWncEsSSILSq+F/sJ0tMYxb9lUiD+onUijSEMGEFauGlfT6OMV2m98NntxhsJGotCZMZ7BVBSPB8+rpX296m7vuLe95cyJ7VVOXL5DBrmwqJDOKJWqQ0/1pIkmISPuLH5alE/6CTM9ODXstAv9wnZ3d+1pUxQD5fKZx9P+L6fPDMibw/5hXoO7TBmtBiOvglMvmsz6EUBViS3+CeuQugszSq/xvBXRg+CbWnyAlk6n5S3nr8ePvFVJRs3K+bpZz8i2Glx+8lhwV6sDOPJGO6WZmduup6OGKFS3lYCwr5rT3jwiONJ1tYAOyikGv8x9fVZT/H1eTh38xCrWazWPsMrW4QnohLqVBS2JejKUCQOad9Hd1bBaclr8n/O+0/U/jfgD1aq9WxhIFq5Fiv8aqzwMUWI6uftwhr6zIcitzEIH8k4+v3uvpHGkw9aHrOklRu1UGBs5t5KtV9mMJhtEZQEvUsep4pDw+PqdF8RrktMnaj4UWFX9E96i6MFZYgLB48goQfJGn+HT4TSrkwjz6xlhWn7F0ixssiCAEi3LvUAy7R/H/Oxk07JfnovAubXys+ZOH4EyahH4GJ82ce88eBAXiB9n6z9zHzFhHIfqqThVGffG2aUyGNEZnB1USTmu6B+LjROlReN7bBs+9pU4tkYVmnXz6YS8LsjWLeMwsxXdyPKBQfbWKoQjwM4DNNpLdvX7R67y0cL8J08TT01CYW3H5GqIsU6vJTo8J6woTw9uLVyaNk3LLT6hwQSZcsVgpcqUzoUhk4HxQHSdRt2UM+mS6h92FKQ/LjmCwiM0OtYuHWfBu/GzG/kYPmLj3nqgjFGrgXs0sNP+v2TlSEG2Y5v4RqsHms67HEE2UHsZVuY+1AgWBgQ2eQ+rVHIUgIgyOmRHj+xobAgB3Fhnd3U26zJzp2aE8aDOOfzLnI1/dYOdG14jf3qj9XL3sdnpizCaI6KDwOLFnTXzQ9GJ/VdA4NCuxFn4+rk7+QyvWXY0tbfgCZFUoCi/2AwemQqFU9UsTjUFwAXZyiyZJIaJYbZ9frUeN1hagIsF1/N2uNt/6Pxwh/MvaDHI5fif5ghPHMQbZCYuTzWTYaIty4FXzdpGbSA8MGWQbxtBc9eWffOW7ZuNZlj23uMbvCyRor15X4/3BZjKhzpK6zbs7EwlfbJRhbAnRlKAV6TnHka+3E1Er/HvUjhOQmfql1aZWp2mY7Mti9Eh9au7ftPd8XELC9HFIcFc+LKNvujSvYlDotiVMMNgUWDCCGyo72lrQobKlmzetd3otsXRtI60czthXbF17i9KAOA5/WuK1rx8l4EcypQKlWaFn1sFLaIQwE66Cl5A4Cst4MzoDJAiR6plVUtu++74lI0nz3PXqlNFITnfvqur/83ononTe6ejoadWRx6xpzY0+hV3PmmRniLBSAnDVCHA7jiYolgWzhH39NuE0WW4RrM1LcChwTFazAxfMDo4y9npCxg1TftoP/YGWCoGq0y/QzD611lgalGxpBYJ990gE4b5MMoFyvfZ+mv9BThRG2tDl6khauQqg7hmW0OtK1pQZrZgI+PHS3psjdige8FM8S3D46A1JFlh7SbUAvDp++DoSABL3Xg9FKRYj8S0TkajdhclTozqUl7cXHNPxqyR5rCznBXDArpBL6F7W6g+94WPycAq7oq3VMv1yxDHUca7BW/cw3pLpYwyUjuxUp61n03qMLH+XvjQgkL0AimEuyLTjhIcwOGWIZUG7NHyBGQF2c15I7ov1TYCnEBNc+XnMv4DJYnCKfWEUoc2fcxobwS6NlLD3eoWaGlL64KHbjZ9t2umYtOtM8ZdqMotgUl6bLLb7+AT3jU/RX/4WxgIJNl6qKgTtlF5GdWjVGvQE0JO+TBXJd4+QoOpE1yMpOZo/OAbJteAoCgckv9pgG05roVdZxtYxojUi4Vr5Wfd4JzECXe7eeqcFYqDCh5EGWtgaIr1m5XmnXkwtaYG/++zZSZRuKiIVfHLizpYugWSUQSVnoYwZPA4VbJgZrrc03+ggnQtQcHK7BgzEy0mhH3wckN9ZUJlaGpFd1mc/7bpl17vl/XIfUFPzhzEcJgzsGDGq58+ipITXgXj1xidkZIbzzSziwLrTP/FYkfnwDr8EYoLncqEZu5L2YOsNceBQOJM5BlHIwkdZfZ5BInBWZhOkwWi6pKN3cDVPxaOK7YtV8yc8bASAXk/A8AEeLfUlUrVQYOGYq4cJ+Mhw2lNAGM21nF2LaKM/QgA53vh9Py7xEBEJ9XVWJR5o5PgxKS5Xl6sdrCOCzHsln6X4QKhXO2edTvylP1I5g2WAhkY8O9ff8elGBCe+KI6lMWW8QmFEateLawCuvlHV6pRFqgeB0dA2LtAce5XSYkE7Wmv2k6sqZeg5oJ4Nv8UF3MkvRm2VdiAoy2zkO18btl56V6cTrz4ST4WuOgnT4ozLdb6gKNva7q4Is85ltFb9g5glWpi77iC2i6N1/2uD7wXDKR/xJQxsYbU1HRCGVYRBW7k1s8CL6TEfLzluOnW5Iqfe0GXfKW2uWQaAcSP/vD7108bNTU3P/zU159dfsSY35qCUVa5fOkYz+jLOHskDQmZKnnGOq5ep+kZFlSBZ+qocLun6hlSuEB19o9WvllZAafSaYFmgWxzNmpgdPzJYKYN6ukIr2V97ygFEVebb5bY6hvkhJ8aujInUCKTTAoIrXuhAe9Z/7P1b6WSMTH24hE17SNNBACjMWN59PzOBFn0qneA+DLFBsiwuLvQEoStLbYNhxKSxznyP/7L658+2i3aachXi2tMWDClXlrLO36oxSnffvFMWLlhwpNxzDQh4433JNnCUfR+nOjNMol71VnEYJ9nphOJOQ8GRJU0Pvr43kGSgYAKTst0SQPrIhSn+w4ssrj4FhxJKw79MJzZK1nBJ5neMaERci/6O/uyxYn3HroLzMC/1k/WZfXfJefIAKzHR/FgCY+yh4M14ykaZ7+3RmmwKr6jlyLck/wr/9Puoxfb1pXDkU13HO0EFge0CG+kioZE3grm3fQ8dXg5x7Cz3gie6p2ERxzEWRgpLuA4ycg47YwC6GQ6tQL4aPds1n+81Eo3/3SSl3mlEluu3L227PNTe2lvnL0hySb4Jry/XH9JfuLg1AVwISSt4aGYeXFdm9Mv7VH2Zdu8b9RupMG6ZguOgcSjZwSD040i3/+tP7r7bO1mrm4fUcaIYbrFOgA1Vq4kxtPokl7yQ26xl0d9FjhsqlbqgBBiylgaFioB2/hOpIK4U4tvIJpjW+lO7P6zlNF8jz67tOb3WokvH/WL3OtTzjmU0b/XonNv4U//YbwBZfZQb4D/JUZZbcsyogEvd5VtjIzItBo871hwhQ1DGkFPM/Qtq1W0Z0u8orzopS33iX/x5c/YjjHATpV2NidGNqvhZom+wEeYbIlLvQVtMsrQ/jO8U/1RiypKcVHCWmQEbxE5uqJnJbO5/HJ6dkX6zgN56hFyP8HncOnp3j+/Jz95cG+gnO8O5NfR9eddIPiwcXlD9ccEKyhEXkurpTpT110GOtljcvQnqF+y390erFPZvOhCvWvjrpM3cLccGNqGo5sdvIMUXnz3zgWkwEj+hueJSSCyVfnZVBy14p3RnG8hLpUfa/93EqgyhNUOfLYzUFFbobx/NJA9VVvjSTjV2y+KQDVpvU4RQDUw6nZsIbIDj3UD3DO3X/Q1FILf9nV/A3zey5GkyKKc4QTbArPihf5wC2tJOzp4F6Nlkbi7er5pL5LiCAoGrtEJUgxl/yZ6IR8Sh4rz9S2m4mAQIrMM1ZTN5AmBFQFKgo45JYskFKGtW/TTD1dXhcXsRA9iJxz24oo0rZnboHBIiHNNIE6+lGRRog+U3fYAj+AF/Fm+Hjjxl+39m+0Ft54lRDrB3yfieBxd4AHWGsz0hO5uUQWIDF9ZruDT7/5po8ZdeoP9nl+4Zg9IiVzZIb5b9qrxKtpSz9cvXduvBPX8YavYG2kDaIu9sxW9KiA/NijepQUsd/mHPzQKwGiGqM5WeH6d2raLmZ1Wqz+4wAWWyxTaFxiXaNQjePlWbv51a3DyWyhvGji8IjR86y0VJUc+7ZOcEk4I9YQIq0wKQRUq3ts9f8ltUQPQuV3tltu7H38PaTkc+9WyJ3jpNC6sgld8w0JJd1sI746um0IB7lmkZlAPeUcrW7FNWnS3WGnbWGLW8Ze0VY0I/sEPdrpRPLejqChZqLhx0Dh6pKMthVKrwlEoTRZ8kqTkvSz1RG7g9nN72j9jK/GA/le2bPLEjB/FT8O9vT6SqklaxZGX/fH+BXmpgPBwt38PbkW0IiiPftKvnrbDUYPx7BOilAHwvn0nVpsewBHIef963A03z54O9DrEfmMSLS4pcN67WXvr+RsBs+GN8uPvCjYvgMylSERYxRsG4dhvZp2OM3EMLBXficwBJbLpAcI1HF5zyi+HBQ+sx4Xg8CSYf+P1hs8ZmZyoiksi59UG+MHdc8q2Tz9Wfgze2z//7FYWV23bP35y+OS4gvlXkR/u7z653Uy1F4MwlkV18sOKEf01OB7cLUtR572eSdAVTuRO2iDsFr9JIK7NgTK2YMHLFo3kj77/3f7iMNqXo3yDgi+b95J2WeEaizUrFUtmsSSq8Gn9E9+ReqIIcAXH1yb/bxsByhc0JCeNem93DclcS7mOLHq6QXwKn04i6AlNX18vbT0etqizXe/2fbt7DoYKwv7RNWzHZ32y/oEgGQvLqd2qNmY/2J4ro8kMOVEMSOGNHURg8i65yNLI7AP0vj724Lx7FdjKY4L/6h//RA53kbCbp0Ln+h6BbbSMdIQj75dkIo9BDFhCrHKvUsYngjA6sgS2NzuNE0b39tjA59xUb72JZIigQk2WMLlFYbi++hQmimOUpPdX/cWqfGNbweW6vbjV87RdqV29uuJnG8POy8jWGgFz7YeynciRte05uRqAty00hRm7VVZVPyS5OdkqYjJAjPu7kPyzzWRNhp1/Z/k9hCtFjzm5GLaPvTJk3Wnk9cWcIxJ7Usb5P+E3FXltjI3xLbLLoQlf+OC/ZTz38FcIfN5vtxb8GJRhDbdBP7AwQFXYwbrPcKiiwDW+cFe9aG60u/rMCHpL01O72x+fm8xtCx6IaJN7QNac0vKGDhoux7fBAw/NGBu006yPqUHoD5MrTVtjsB3bkKRVTXwTdzfo+js/tV4x+wA7/b2U3KPLf2cxZc+xIlnyQ5m50pkNpkxQsK9Klknf2uZi8Fsdxi+4Sd5oRwi+jS2IISZD4jtPj53fgzHzFqPa4nW3StrVdotJuZEmu0OgaqT6kY1emDSIpomNJOkEyWtwHCe6Q9glHAygbTS4b82tEFsQ7ymnzHzyHgM4CNrBc1fdD49eVtNRsWxiHT0HJddYFp94Ib2NGtpJy3Q4QpqnKJzN0mkgv9Dg/St8DbrQGE+UKpi4re7EyZZjXTQCu9nWzenFIH0hPKyLoXiBw68iMYGrL4rISTaIokMpUrzkVLjFWDDFEdsGLgCk6F5QBGNzgLddgZEu/C3OQlfEsO17L7HXonJASIt6w5r3WYQgWXX1ZfsQVndl8oymIU337Os04OtLWAL5QtvgrfOFe81gpjjA2d8cIIw+yd5TGj5LayIvH18fVJXHKbx7vjNL7TkVq1JZ6EOKDS/x3uSOg5tRXNuSHgkio26OuytPDqLNwTaf8hO9PBiwrkwySs6hbW2judktOyi5lEgHySf58iClxVDQr0yyMHIiDn//odOf6bH90l4t1shDHIYUfA6d1eqBwEnLQi34Ykty2O1MQd6Lt23PxzX4/KrlJnD0USI0ClsDW3LVJhqkcRMdJT/YuJnKRymPWLc7q1I4tiXleiRUn40t0qjcuId5o8sLixiOM8IZk2GUnTQpgJY+X0mIXmTPsjEn3vqMP1ic+7PaSxgBukwKiFFllVH1dcfq2Oy6KsPTHuL1o7uj+e1wHDd8CIhwW5bHh2NvfELOzSxaxljRZqMrgQN2CIXhxYQRCB3sjzW0zi8Vv8CoWGrZ34vDEq0AOAjqkk02WeCc2PDBD2/Zp1mFainY38WoJ+2IM/VsHOpNv9Qvo/dF+C/FUbLADMuG1jhIdfR3GmT7k3i0f86w+sg97T9sTXndzqe+erw+7zmjKtRN8ERcwZ65mXZ0MJfRaeN6LnHrISNuzT6hSW/DBYKcon/YrNOZTEjTmBSl41iovqA2E1E0Jk68ulChixOPGSwYTlyU7tE1iOejNDrsvmB8dx6pv8Z/v84ufF4AicZ8AioheadREEu6ZyxweA0tQLrpWsfdbclR/N6PjwvDdvjj30bNBF+G9P/JhXOVXj3SFwd6pZm2s472ohDd9NbmLPbn+A+lkJtekE4OWNrKri1MbZt0XCdBCo0iNp+/yW6pSurBseaZHYXZi59KscXFuDBOEdfPtQHeCKh9Oxfwxep/lNJYDDVuLMUrJyHEEO/RTvvuzRX4aH2BlqYbaX/3wT+xTjTGv/yH2Jbt5/v9QqnsGa1tLvWZu0wZoN3SOx2Y42LhQNHwyy4jtpBJfmHpzHjPLPKmccdeW0MMb5jFvCf2GxIXlXwe6eglD655fiesmtDlmkXhc7CuzA0VK+x/sTngF6wtvcmvT0pm01fLGDszBk1hDPRC3m4PCy43sr9TQA7Wowjtb259+irii05X+8MRdzbBrvVSsc8xJZQ94j6gyVP9Eg5gHxFpxXpXgyItBYjn/loWCAm1jWnHGc61ivSLMGRBww72y2dymZA3zf09o9dMIiEDyoVZ2UlfR9z/QsK2+ww+/AUWHYeO4XSP0WFfPUDkspJB5fwY7q7f2909e99VWg+3cH2jaqwWGPZb3u/z+aJH16rPNwbSlMqAMlfbkGuQhIkVhbpWIx95XAuWiPYHGUXYNAO7vddEgrtaACydApkSv0ZPji9BTtjwWHqlF6ohWALxFx64nFQND3D19Ynk5PNtRE4tnpEAUxLBqqkxFWcMSIHtQ2zri57QqFxdwfFWg0ON4Ttew3oni4SMi+f20b+sujRYQ7a8Jdbnhlmcl5N5AXDXKVPF7P8PcBLWZlxDSxm1V2DB3rX2XL2qIqNvUzfAe9tnJ1VxlEL08IFnOQKXixhr7oLDfyRR4XyIY/3QCK6odcY4Saiqw8ncVjxlYZwQ12HKzF1DL8Zn54gOfODm/q2z+v9QvU+xbt8EDDHPSKIJyBQhtJOv3Syw3vo4U+IuVwseXuLSbPml7fB4Z4K9pyCJY7tsA2B2uzsH8xZxmU1xafiSRiSvAfg8MF9Rb0xQh7xav7URR7YYSdVbjet23IBHoQnpkTyHeThUQT4wLPzbV8/fRF/56/7aPP6D0QEVgwRLqti1FZrLVBjzpl8ZA/QuKJJ0bd2sz2lnC0FX+oF3ShxsuQYs2dhqtSY90VfKIuK2OK8ghVUiyzSamaV+paQlUbYNSVkYwtISM7HLjYUoZESdxhp9JC/PlhllGhHxi6is/pKsf6vAuabphd21mdqbD5WLtmNsq3Ta62FtIHeGD+O1D3fh50bJXa695ftoY2+hugcQcMM2NNF0+GOX/QIphiNO6StxaE3691EJ9BBFp3009xDMof5lnbhaGdhSumQ6lb4/jfBZzL17HVVvUkr9hi6+EvCZK8U7SXD0iR8x+n9zAJAR8bjF+Pp+7E1ZwHFm+YCd6bpFP8nmihVjrDYsyt9LAaOoGCzi0T9bLthoaCGAwMJkHbYm0suFTnpXhx3zfiWkLSgLbZN4TnlggxEW+5dreIlvvKbf3PW+h/+beLJkf3PojoZ345hzOY3EIIwZA4YBtTu+wlDjJjkeqL8XVTftExHHyDmYfxorsL0x+TnRzRZs3lTmczkVK/+kVAzYFECNELvksDQ2A7U3XIcadRxtRKmolP2szlnDlzPqeZbQnZ9+lD8feyB8fCp+YQr6mTfdIDQ9IPU/nBdQygbK1bkSL/AQbs/wW710dTikRaZ+VZrLqZhiU9bIoTOEfeZH8HocxjFVOC4qp+FFfhUmxGTAkKZ/xfUe4j8ieJr1Xc/c3des7pwAwJdIt/4aboAUdptzDZ/UpFSJ5nLL1gDqeittGpKhCYJm5F6866oCU6KRro3KLh8Q2sELbdNcHJW3Zh9zoZIeNvmxh7XxMiDklNzEC2yEtEuwWTeh7pBd4zVmXuaEhkqOeM6Wbi6y99+sVfeb6hN8oHzy3v1Y+gRAhG1/lJveT9sjBRfl0IWc2o5WjGq9Lq/2BqWUUNtSDKqG/QBvu+qn0PFZy0uyD9PNplICwt1ne6qzv3YxJFNJjkF/Vl3miCBaAHVkTOBJtpVHG7OcEDVu8MU9qEQQ3qCj7xvs/3NoR/T/pxiuVlge9+Xlrgo3CskiyQHCnQPKDpONZSZiJ+vWYgbysSENnobrLHCK8oS+Tl8fiTtybQExpF+3gTWC4rIllaSZ9rlsOtzEqVzOBI6CgpyIvo2SBeI9Qu8NvkiydbW73TvvF0t039QXkWto0RjS5KeLGXdLuzUlv5i5bHUYkltj0tlPFoKjpfZdhYyWRXPCpk398NOn+5bTfVJLylSph4aKFv62wKnEJmyvppO8uMC/SsPaODgP/dnGkRsdkYyVakQzTfN7NKVNAvse1xDOOtyzBZjam/ANoPhvsD2IakyRJSCnz1iZbq+n3U5//JNFZnekp1MQdroPjiY6r6n5XhH72wVotx6/dbg9fCAhs88pYVFan/FASWmYbMc4kkJjf24cym+7a/a6rV2CK4CrTyCMmWmdclL6mEQwNS5GV/MU2egGwFc23J5IeXzz4/8SK1USJE+yj/boFtmi/7dm3hHJ3YrbAru9Jwr9eGwg7WpxbtjtqtIvu/3+5uc5jOkYAYVIgtTBB4Gbu0joTfal2YRTPegx2OPuO8bmDhEOaxlxJedm8JBTN5mq5uvKRaOjGqfBBbGoGQO8/Qp/I7dEjWJz62nlAKEB2pCSN+Op+hFd9Mh1xh2bXqmhtwfee7nAePmu39Q2Hywp20FHM6rSa1+t83do0+DjO85ZF1gTRtmTd4L+9Cc3NuDWrssnhbpWk1sCjSc0AynF6nuS167HjnNyPzdxn/CRTooz8uckBhAYkt85+RVLw9yV2LM7yqfyOY0+CPx2ohu4kbdKIlHMVZIgljLuXwBsh92TQ296xKWE2lGe/pX/odorU2aCc2Y6LEcTEMDU9UqEJ0keIY6uf/nLf/DsvRQLOTmuKKf8PYCsBbxZ6f2bnhPkIFmBOc2bOO9jhmpIjypVzw1yzs9C78IIogj5fDAuEU14dPv87uquPdoP6f2kW/769//nuSCT6VpMcVIp4hrykkVowXulbvnwcLviMsnjnBZ6ToXQH8HLans95QX8ecwBU3zaQFhHa3IkwkkBuuZtwci1ix3nDb1U0ZOzhZMxuHv+2XW7vl32VtTDlGmwnP6Hv/q/XHriWXSYyul4r45eJd2r1o/dB2XhkG4911eo7FC7+F+/vn8udgAnhgI5PdH7bZNLBSeNUTRN+RriphQSgqX3r8QQzjYNQvhk/5FAX1cdxRLTudAnVQDCD3/lf70PwTuHuHLSYmVdoGGCTQTt3EP3/DXG3H50LQd5nfE/0U/+xm6FXupas2LgNAZuzDOGFkK8gQVIMalrhCqnximVsL4A/vTmyX5/PGp0uRgSSNFp4sf7h9/925ds9tiCeDKC8BKIpeNiJGiK95bx0uJdyfFisffPnfsnToXPmmCms9RcYnJoTNqjsr3SYrkrQDRBfomosIYTU4XjfPdUV0i79ohWdlIZMwxv8Zvf/d/uYTK52LMmR40pPF0s60eyrsC3oOPsZb2w6q9e/m/iHvBwm6Wmf2c/tSnwYHRApfpwNMx7mO5zmrXSCy7vmtPpPHEMySCMjEGMvZlgoESG5+f1B7/yt+8Z3OrEgVmY6NwDeKJAUPHHG5/cxRuBBb7pCO/r43+spGoo1guXt6RSOT7JuqaQrORxYiydRQQp7K9tvJQlBSm9acd/w57/4Du/BxfGFEs06MrUO3phB8fEr7ek47V/s3eOwR1ForTxmfbCeuUfL376v/fLH/8JzmJvgbUJFNk7WZyjGdoHulfcTyUPpnAubk7XjixNe3MG6YtLSmjILuhC/+A7v3t6VGP0huT4tRzXcL5NshewSOR/vsp3X0b8NzaA5/MxRkc1lc37NhyZAtRcnhi/aUM+mHz2QaZkgjn2OmF+HCMyjQ1O00ABe9dvfOf3zhzwXKKTnCZ2QSIvhOXl4vGXd/vhNf6/p30fI39Mb1terLtrm6vrY3Z9cr3TcKo7DMbocNcM8tJK33YtmeSl217RJZiYewrv5us3vv1751laboBZ8/++m5AYH3/WmvHu9YbxX018lpJnIGj4Jy93hN/GA8iym0nxseKUUx6NjLvLmc7ZNHe3LOM4V0XtVK/67FjOGyAAgvMSfQo0ncE6wRh6t/qf47VYKuaZuNTYUpT9//ErKLfHR3ui6+XVrOm+XdW4puqZu112cAYf3wNUzj7t+9/+3++l7XIq63GpcI9FMHm3/G//aqN/KZ6kR2b/9Dc+Q4HPXjxZbP0fWn5B2NabSznX7W65mIe9Alb7/kf/Z6X/kl3JgHPz0/0MIEn/IllGereob+kBrJo6QffA/Oz2B4oMdXgOdNVOVktOGdLr+mgAt3OE9nK/3FtowVcibd//8P+6vzXk8vmffjZNq4N3y/+W6X+I/ZID8uzcvEPf426x+U8C6/7+mtQEmuP6+CHH8HLfLsvTBeXywu98/4P/+zQCrK2Sk63uRYCDjS5wOtfl1Qjwu1edLle5pMJ8EODxzceeUt+AfPYKmYtY/rl8O57/bAEuJmYXLMD7/w/M/AuB2aZfMgApXXwaKrx7vd0ukCGYr/uh0Qf0E8R2+NU74U8+/QhOZwNUYL8dH1925f7X22V5WJzu8qH89ff/DsC9Yu9Q7ZB72X/NnK+69UDz33mD173INR6C+kspoEHwXr+7fu+Hf1fbuH62PZ6XbDzU7fD41Uf7btfgVUHApQ3w9PfP1FgKAb7QhJOSP1LtvO+W/O3w35D/xsnQWlvNk29tDD95uum/P+P9pRVej49f9/G5AabI/XUNuLoBUm3yXlCXo/3OoaIBX7xD/97qFSM+TWkzOjCtILi1J9frC44Z6i9dKvHUAIzI/xVG/bC0t72kX3/6+/VlDjDhqWbDvfBPTuDLd6+3eK1e4KnUL3NvlXKW1Wge+qPjfez1Ut5/KUJc6G2v6Xvv/cGE9d/T3r2kxzmYKu92wNudfwxhN5gk7q25SjBnH+pT7XJ29N5w+VWt5+03wJO/d8LwlDGz8172J7N49wUD8M78v87/u7KbJBVQcvlHR3WM25if5qXln8/e9Ni3Rm87pPDX/pu+revxeFy3zaa6tWVnr9ZaNJBgTqlfj7cvnz9//vzF7d3RhsriySvkZy+8/st3qx+S3zUFxeZ9xgygmoEYum0k/XOcfn11elOW3bvXV5/549D3HPKJPp8DS61Zl6xJDb7Ztuu3MjL0zg5/XdffyVOYsqyhzOFKyHBSe4Nm2YKWfB5e/svL/HqC5bvXn9HLB/5CyCaUaMKEnQ3la/LJR1rwfeuveXf8v6brP6xAsvdDoBPPeqh81tbnW/53ZZiv7fKXWk6226DM5/40rVKi/bb/fMv/7mF/DV87icEIXLNZJPR8us/1OKuqybZ7MJR4zU57twO+fq+r6PbgEFStOgq6BAgz3ncXn9PUvFv/r+H6cwzHkmB1TvrT2vHR29mqY9u+6Ab4hkuq/bKF/+BDmvzcc9IpEYmh9909+QTC/nlP+zsX8LV7cank0dRBEYvXeXfBrzfon/vr/vNS5YEHGqr89W+/W5mv5tVzqmoss7dmiAuxa9kf5xlA/lr+44czyZNmzfuvf+fdE/96vY7WoJlnf0x9slk783SbaUXfGfFv0vrryD7Xd4YameZEQBQ8l8+7pMLy7vVL/FI1T632EVII/fnQxRDav/AL757ZN+r8U9egf2ko89kWqh4ceLcHvsGvg1f5iEKXW2alNTwL/N6t/zfudberzr9U5XNld8SHs/V36/+Nea06ThOpc1DpYlQTxzSAM/j/3cJ/49a/y77ZEKgYdpyD4F0Y/HTo+en003evb8Brt+6Oj/vREWCRHMoEcCLOge/W/Bv6ukZ52p+vMs3mHdOg4DKh993rm/P6gGh9tlON7xrWKCnPIiee/x1z75v4umn9TlSeM7RWq4mmmqpOPP+71zfN/9t4FZ+qJVLqna/098d/X6rj6nUJ4oko6xhSbYJt/rqHMI9/hJB3CxFGGnqMBKO1YzSAShKYa6b2ELbyv7Fw711bSw7Hw9oZ225/dbXf75aFDAPBMQp3XNJpu2lexOmZEJGuL65J4DLdx4Un9V98Lda/+TTN6eEnE+Ai+mvLD29HAPx8kUN2HQh+kc/BS4PXS1XkVG0Q5E2+Qx7uMZwUzn5pQibBnP7JlQME/PPA+vvyf0EiP97XdrhwaQ8KOLzqyb7iypKCnFIW05n+4nvrXBzhNdfU/t3/5Ouw/pyt/2oHbAKU5NSGy/Z9hd1bP/e3NAhvshhfxtk6EZd+8w+8vCtts/IbNyC3dvxanH9K8lfCvt4NhPCAnN6Dy3+m3Xp5Q7zprNXP/S7BB382w9mYchElIPJlPMshly+/LMvvYs9+2tHG9FriT6EIhOeh2Qa7t/EtX/YbHzbpb9xeEh2NU1iHD/z627IVH9r0X+flt5leGL0+NsQZGarnd34Adl+b7N54Dd+mHeCNvebnlXSR+xqC0+qHbjF8oQ4lF8R7o0T567P8aQTT5uMYvwM+aPsNjf8Xi0G/Klt3cQcAXoxIH9oLD88IyXHjv0zLH9MzapKPbwTGk06wNP64fOUL/Qqz8tCnyRvOc8tk4IL1f/2XXI6lrNP9TN743id8nZYfbIqy5EiGWm6pcb0jSNbT/0oD+epndfqvD3/QF/iKN/wozC4nmBTk3tapXBCjgatnV6+/6q/V8vvIHE7ZBy8AcemvzemMTm976JS8wWrNWdPpgzv/mAtTPr4YyHDRKUuWunGY+zfcAg/CEr/zwd987Zu/Xstvym8spZ9VPSCq/OUTfePh6fKfTOn8IgHH2x/oz2eRzxc0psqc1jYQLhmA1++He//6Oz/a/aX//pfI94PTviUUHzMfxBIE8Gmg8taJ3+uXabQCXnhfKc0+PI/xjQ3EBcXA0hacEoC3MTgPHf/f+dGfwvf+4t96pRP7ui0/YI1WjKOPPttPp/qhS8LoT1bZnzykz2UCJhnnLy9gxDNrctGdn2qO3vP/KXH0hbyOLj/A97/7u6/YfPPyf/c/PQcjhblv27qu66Z1pIdLRwD/1ZebAuQ5CNWPMdUnUOC3Lfl8OTmh4FnunirP95CWC2NBXoX/Xcr/Pi/udLr8AL/9B29m/L9FP33zsPcXmwAWGobik1tx1gUDwEMs/y/kGl93xuVNxOMeurJ7RZmyDJIuBu8PFnkTmPqB5Yef/Is/GuHD6defGP9f/fHrzNlXAouQob2pAGBJHwMZKlhffyfXl5bgLQo+b42kns4Gu2fh6yldWPf7++WBBOMkAHwD+PhV91vL/7Pr32r/5A18/2//6c8uIkgy9Vp+FQNNcExZrOlvePqVd3zzVgv5BpPVQV71s5r99OrvuDfm41XXcPKVYe/KMVxQFb9/kfNYgfMxk7X8n1zdwLfpJ5c2zenyH378+Gev3mdfESoaw1OB8lRLdAKlg7zlR1+an7oMj59NBTrFzWpmnA6RTXpCjhIcp/YhsO0eojvG3JYVw1OC8ysICbP9hwvL/9lOLeVH+LPpOcVvnSz/X777h3D96OevODZfFSZewtk+yzvE/0IOxKXf33L5L1rSmRpzPvvtZPlfed8n7vThuOA8Mrx3XPUA8xQYniX73gcjr0SY53v8K/84lv/F4vjfB/DJ+YWdLv/tP1Lq5c3P791eTEj96viWbIO+5+NRZRL74dnyv9UOPXtHubN7WMt5weW+dZ+qUj7mWy7iBuce837MP5BbM3qe5Jw3ur8Cm6whpuPz/vmfRCR/u+zjPL0vn53ex4Xlv7QBzjLsr8AIsKS/t66vlILO5/USHl2yzW9kDkxATGrEGL5x0IDySpSRqbG8FXSoRQ4+D7SC6AaA9+hfr6niesqU9/Q9iXgvZp7aO96TF/NnXlx+uOcC/kzSv7ijnLPsw6BMAwLhhS3/aQKeB/lc1F0emL58Toy8MAfyIRciOM6a4CXk2KLXScRyHHK+BzYNv4MxLzaHlk4zJPBNtrZMA9NhCT20Y2vThd3A7ZhdSZeXH+D65uMzxDkTk6/K/v/Upj1E3TewfgKlhDfgbX8zTO/pFN9AzeRsFI+cP0C3yWOST65VJXj37bweV9FK6niHvdu8dm1Fnme9z8DeFCAm0wsn5bmsbDNYnqusRxpCp3hq6R4Cp/uCZU+uDl4foXayOa90dLL9kablR/jtafkBbq4/Po8A5CudY/ljAb72KWCozwOI0avCiK0tlGN1kHE+QCBniOvFwU7OJResfL6UxbPoUG5uNicosNwtNo/Cf19JihGTzV+i8pSY51+o9kUE9iRjXlTuuZg6rj/ugtiwM5COPUMnwtUWzxgl/wIwbJ7gfduwYTsJbAT3sIn61x3QWiij/PbdPzr5vTMLgHLWcv2L3gcdEF+sHT/Up7MJcl/Iud92FYzpEZwm4IMBqlFYO0c4jzLJMKHFqCpNEY9sVWaGPY3TaaNqa/wfpJM+VmqIP4Gl4XvIWoJsSUlSJVJ9s8SKuzStRNIySRS6oGHYJt8bTmzUX/IxB/qzRtBXwdaIOzBHQIEeEtn8E594r0UQSRtDjLHZpsmp/jtgl49DQllwL8LSkGkdwirnyw9wdfPJvPwocxr0i7cCB7IasOi4T/6OPrueO5wjDAigcOhCiy1CjA6pQh3GMJnz3atYouvK+2j5VJVB7l5u8FzTFUg+5S7fteDM7M3SXIYUXaUe3Rx1aDHzzy8Sw6IIGZMRJVpXJVFsH2yhkpYR7aJuKGiIyw56X3sXa9uhoL5kwIrzgASBFhsBLWqueCeXapgKvVjS2ep2mzw8+l+6t/wAV9ef3ktXv7oxCYe4W9vyP2XBb6PomAeZGOD+DBHrlmMwW9CGKhiSDCNHKs8pMEpBtLB94HxDSW1hjT9QforU2vvexOXLD+gzxAXd8OYm4yYpVpThO0u0fYX3l5CyscnGyW+K/jAta2KjttvZzuvrunLMuBHspoYVxVAZBkxQofJwZIIs9YDGHZtvq86z/N8pJJqXf7iQ0w0A8pX22h6ntm97cj8TgY/crdsDJCmQNJ8rJngqseZT5GQVlZKSik8I2gUV5FwNciBm4X+ORB9xNP5BMtAA981PRPPzJe6RWO0w4gSUl2rReLKJpWMZ9dgE6sUbtrZbdqiGv29HrvzXNimWCvI8exyd3Rmd8pxvyrBI+6fslzWclljHUVjR//5n7v7oIha+v342LIkUvvyK19XfeKD98j97e//vAZNZSorF/FTv5qn+l5rUnAqd+FBs/QyrbdGAAjT2aA8KZMWMAqun3ClnMbdd+FP91g9dhd6HkbEEFIayW+zEqe9hixxyWey4s3MX61qkceLz/k2IieRZoDgFroTL1SLCLAyd+wBrl82NP2cVxH6DIiCqKYj+h4EYkuUDxqTX+0MvoUnMLPelurj89tpffTZXgBhft/zypbFImFMCWNJ4xj0+64AfYB0dwjhMrhRgXSIWy4UtdNOKecZwqi1L2GW3+mQmRDfB7lMEeax+wP0tW9oRQZs9zqXF/Dl0S2QhCexXru/zGNA31QLcQ8Gk+MxpE2gT8l7HyBGpLWyq9/q82SMEhB3CemKBI11UDEd6BjxZPJym0Sdm7N/IllOeDKOGv3j3xw/iXvv981GZnNvSLgYCV3D40oJDBs5KivsqdAOtsbfIpw0YnlayPgfV4+bRVwVSLyJz/OLVZJRgnxrPiWVdt28ZNuc2o2OZGTMSZj12AdBElG/xAu1kBRcpxrLHPp1oa/XX/NI6VsiO9KaP9UCRo4Yk7vGa9BaNsBjpSd5WE6fFpzuZkpDMEnMzoOVIGTpEbPwXDn/8Clhpv3tR55/h1ef/Wg5famJgPCNPXqRu0C26TYR4ib0/TVcmxZd1J3gi+CynrD5KUy0DfNGHrrlyi40ROEAFdBCZt1uSpQluFMLEASE0WWHAOBpf5/KzRRO5Y6K11X+TsZkdqwjEGx88NalIgaALNEwDxDIK8vrpLfIM/SdGKb3EOv+eLnmw7A/HvJk+2988/Oje8s+LuF9eZm4R6/8Q/qjL/+WybyQteOb6QBHj2xHWZXzWV1jez/EQ9m+E0oWqSdCv2qO0DA7J9wuFsCwQPJJt44aexlvSDYyUT9F3IKHE+2FHCPtVRrBtRNV4yoOoVu4GpKGz2cdkKyikwiecFZRUrU/goAR6qmbh26mHj0RgArokMowCbNOmgIFJxagLRBS/f/zHr6l67JbbwF5Zw90H5ifo8t99yfh/zHm0CMvPOOWZCDOgFm1BPOCx72JeXIK/WMtckXAcQOY4xDFL1A7VURGXyMzRJ47NY5vL3McD3mn8T/62gCI06gvUXkRG0jEByB7MAGJvLDPVKfKY6HbgZi3vMtd+MYLvxCxGei+TFL7McxNRpLJHSuzH/UtK68OvHf/J/TU/q6cty53DyS8fFc5ypqYvADe6/F+i9ZcAOuww5mFmd2GQYTY0RWd6h9Z47fvdnR/RLAN5mm21VEsY0qv40qr5XhdvMtI9pnArSzLMM6f0PD0TuqjNgM4OFweMWfeTh4cG44Cd50gxgWIhfWXSMrQNa4i8Bf3gO5fNyixrALaCXLMu7a9k1YEAPGwZuUxl4B04tl4YE8rfqZ1goJne1rfXn7wBa+YhbjhOmeiXfPoBFO/wBy/OBIhIjjK6DRdKugBkM4A7XwNLk+QLs2P0YRTjMEpkDmquWXYYHeWZI+BprutbZ2CHFLu9VcFeZGOhpeVpj9BPWLoANmyRaWXWx50ZsRFmgzuPMnRnzRzbCF6ENYiwMQiYXlt3fu+WkaiTc0vFG9tZGPMSBhkoSXQWBVCkPPbL768/Oz/8k8EZRVKi7Z5vwBN2xDXcvpJ/8eg/xKYvahQKRQg5LPtyUbFr+UsflaOaaICZL+kY6IHDOQtC56b7g3jDJnE4UKooIk4htkyYvLfI+wmTaCCceXl4F/8Ag92j3KQrUWq0vgOlb0A7nHrSfKPq2tGuBSZJWWiAbQOwUkZZlZGt9y7qzzLfReFNhBoBFe3ZrIhsKxHiCBHFbCCRIJ+uke1zSshDwvSbWaDr/ux+4H9WsD5VX6+4BWk6hIBXrzn9j+AFvqVz6FHssU3ubs/mfEYAZqumKZFEAcAfJxsYpqdLzXKgNoGdZWWkaSQTbmHQKy3ds3PtDINKeApEi3w9YUeLDzWsok32fZPMLSH8C7aOO9miwBNoiz052clqWw1T2CwQ6UYdli5SmAVgW/UnyLnUvoKEm1CEm/4Ry2Z7hDaH+09gjqihJzs0KXWNnqOFMMi+v6p+KHPpYGZRtLL8PKtS7eHVy/+YX+LnabLJMrnJ/1TUx570+NYwjzlvWt3uhgVt+s9EqRms/9niw9LcRxnF4303A+TxRksI2aEajkhKdyGNAqL9mXaAfCfRnkohW4ZAehwPIpg4jZsbUpdz5CzY9LwQdXJtQZCNGYrqSIsGo1aPEIsPyEvKV7haqm9WTquTC20KA0n4pEEbwQhRh5hACN0hHNqyJSaJOOlqhBs5W6il790dDoPgBmwvr1v+27cn6dr2Vhh1c3fLlYwjOHkrwFYJWLdhxIzswI+p8dkAUfOw+hGS/cRRCXbXQjNgOur2Hu/l9JHwEh7kWenAS8666Df0wpOuYS/sAV/BXYRgkriBfugVHIPlFZU5W8IIo+BYT9atlkKq3grBce22Pa54DTfvBwCu+0HOaCdSnPmMnTDksz2UFdks5ynovDBOOeETiRdPrlrnOk3TKd29BvR9j198DplWY35oyq1uFDP8t9i1ueXLzeoxAfmpr2qgN44aVEYoN/0Fd7rOpygl4adbYilOMXc704HRBmgsMwMoIH7CqhMZPANZxJEkKco0szpSuXEIJ3jQs1bLynh0/IUAWrn3ZIN6sKdbnqJTfNZHkIJ8qIqh8TcZzNmQuTQTyna2hIrXZttJEriOkpKVJuVx75C19ekYL/PyXxAhfMrP763+myoiRSo3PADZQZfuhfJI04oixom9+jpJCYc8fim7TuQxX5TrAtkJICA8N0exkf1n2YNu/8xOCvATkvIEWvTb9XjOJVTg/91E0urjKOBHhDGIIZ7sY+0LyM1buFUWL/TuNRJRczA1Hdj2kIUxB2WP3C/3Y2CL4KVO9M+xXyMmX/7qbYmschIw9RDL0B83I1wMTUM9X/X6oH/2ufSS/BGxMm2M1RA/qRpeMi/cPsWhRfLDAU61AMaGsMleeQM749Utu5fBEgpwiTyeOG+lEa85Gg8P82IiqdRACIW6UYw0kNwQojYmzk/V68YqzcnUx4GjppEFqIxn0Uu1EeXEtEMcrE6MGC1ste9hTANtVxkFD0z5tDAjkuEkZCKY+DCXw5LgpckMXGIWs2zm6tPbaRp7yRP0V8I+H/bPGD8PczQoetDciY86liMdULyOSNc8ExBMJET/bVmQeXOzvuinNOL1aoPWHREXXyyZuqdCbCSJtAGZSDGzg6ujmfZui6ryFgF1PBucFItApvwJ61OztOOgA46KtRdsI7FMTlAYfw4XCDYBtxqhsSobtQ3cocs0HzN7z5M8hxMmKXNvXa0vWmKDkTtZHvUIV99/taV9+V/x+lb/VM4VVt40BizKP2XlyY+UYTpcDI/cjRotipVZNUpWHgXebl7zUi5lIMpGsBM6yK4pAAQtHoowYVbrix8d7j14XBn/xwoa10NKEDjgH5mY+zKnz5HqZRY2yN8UqGNkaYZlSAJ2zn0AmQpWBZhohkuIOAK2UVNIxFr/99g8HgCKtS7qnFvYAq7SYcYn6JBdo7ou7eixxJUVImBioQq/sjHl29snMDUmvqX3R2e0OTUmNpy5Y027goSLUpdgudImhI+3tdvT1zOPLaI4dujfff2iewKxbRtUggTzrOFk0xiTw7EkpKzeB++4yLehTVgEieSmxtHJ4hQLLprSd8Yh7qJ2lzygqXQ9Gh8Rw19LlbeIZELdVgzmaNVDRCaZpIgQ95sM5HOqHaVxmlsbq0IersH/osO2zaK0+WM8hHjV6zvbx6dh4du1EirXX9iIb5U/hWnSfdjc4HIF3EQOjtxCUV7Y0+ukf7BHQEanIl3ZBrJuO3XXRvYIQhBWkKgoK1vWHVzPiCqvDgKdKIiZWO6oCKUYWfgglANh290xU/doLJ6vpF/GqQ/RanXs1K6MPnFuf3PKYludGZYsOSmwM+uPtiFJJgcUwRFiMtLT7I2MREprC0Npx2/S4SasJqzt1auI394+xtHH87YQgETiYt7RjCo7gmmRlR64ZvVufbKqCCXQpVFZZKyMMW12GMQk9XsdCOlqd+yGsnev1ziVsjiZmoBa5hwBgO3Fv/53f7I3YrXRjEZDXbYApgmOGlxgj60d9dMoPQKNzhNAOaUnL15DkszvJTKBkgjWfdZgS16if4QkbV2v5+VNguTJH3SP5BAVxtoGOxScIyppAmEM3xbvb/HKmyRJSmBN3uTc0DKVhr7FPz/rwLqkZSuv8P+QsEtBZEHEwYHOuolWUG3r4b+4lr/K5KkeFNu7DTKn5RhI3G/5qRN6STxmpuzKEHZ4IUJMgL/68d9f264Cqqy5S2KKnlzGRSQxZbRgJCuZMSt/JXFa9X1YMmjAqW4IMiZgGrVkm/ikyQeJL+j/lH8tu6Xt+AT8kPOTGItCm6EKxdsihI2un+iXdCQMkk6JR2kXFnJI83yHfzba8k7j/zfSUY9e+DDK0xDgYG1HliofoGzrajAPd4dRUjoyjxWfiKmPlCk5m4LLTtbjc7xa9F8/frqM/oL4kHAMtgt/0P6eNXtKEjWGUpFQwATAhSngYFwzYskZFCWRk5My6Mde2rHqMvLgQWflMyJUjUGZcK7JC6Xt6tz+6Oo7JJluTMU2kdGm5qUpLqMRWHCsfAv8IipSxBXQ4JEXvNgTHYv7nf7zV/etvsb7FzcnqtpZ8wmejT+n9wXgOYZv8go89GByJlwqFQmHdJwfJ0myDnsvBO6eoByO2Dt/78dNgV+DZWIAuXNJY+e89wl0dQg7ko3N/FMWnCnR/2pF8rjR38GJw1Qg7wWhxHFiy2bXmVkTjiqYjIYio3B10HCsycvrJkU6RjpG2bdve5YfX7/XYvPoRjC2ukGXQW9zuGAq+gTmwGW6Ekt087CRMZ714HVugCdF4ils18g/l78Uzd4S/10CzM1NzzPnQCsgjI0+c1GoQPBpOPkslrk5DLB9sC8laVHp4LjTwlYroP0evqv24w+zKIIBiWGSQq42bIcjk7keaQta2mmbj6EKwcX/hmrWMQQyaQOZu7oLmMHXnHrh404sFmsdB/1IMepubgsIrm+77yDE0Vtoe74d8fmjToH4VZdMVoQGLzo51KOuJTDK35Rt+MJ5a7t2G11ohaFaxyOjNPcdtvxppWZO0RsrLi1mSCE5eJwVeP2ePUNbISuzTITVFcODJAgOk0u1hkaEYlbWuQSjZ0BqIpT0w+2BafebAPIcs3VHhsabGyQdTMeYBGOvIkWaKPFwYlrtJFmX2yKCOWxbBNtkICclvTHZ4Nn74PLNXpsij86r91gmqCHCOv3fHcju5bNPb/ZtsUwnSPEaMetf2Wxkj+d7lLZLT5fVg6AVLxkwcDkH6P0aSEfzGubiJkMP0YIxpuVb/eOzwHCqUrxZAkCxX8xwKh/eF+AD/cutlWG9vs/VYCOja16qWRGLnzc8ukQNMTB7lFSabzEaS9+0MS74SB/bwUuKWA1n/km9cxZf2FoAycZTcArWW3HYCSRY1DwH7ryMrJuIwrNs2vGpxEB2CFs/qGJJsmTRdpWvn9eXrU8No2xh7HCkYLYg6HrqTDH9zJSSc/9pddXIdeNiGeH6INlmKBRcWTvMvSUmlk58wdVQNcuLUxPZoS+/PzlZfjhDf98w/wuLZYcpzMwjWtrPRySUxKyBahinYyRTEsxa4CS85viwcnlTa1ZkveVndfsroIhX1pNN7EU/AuhN7T33Td1SW/CTp3KwZSOnlyI34+zr6jN5uUaDa90bXqXWt5KdbLM/RnDFbhxFfXvzjN+OFnNUZyjYYtHJpO1p3O3z1ASKAY94s4UeJpnjZ6UOUBKJobLHoNEZj8IiRrrbZQBPJ/MvyGsSQ4dID8rCSYFJGRXOz1b23fnpB0824IJu2avTPyzA96k+mRdZ085N7smrpYMK3zQcUuEJUId5REzsPK5m1GPcdEcXCFR+4G0ESHZUeGO82r8IWFfYiSa8ksCf3PX3D4/f16Kkfj3Zr0XFWt/VF7cuxkpX4mhn7+SQ5kkKERvLQHhVQw3cF+sEtSC+2d5VVpM09WasLcaMwkZs0QhdeDGD1QFh6y++5w9a/COs8pE+PWubFZOc6JbOsj6XFFMqhZ/X+4QtGI30EqDvKS6wLUD9ni7Gqy1AmM3HCGhtaM3DAK0J+r5wEBjLRlBGOFE9lYJ2p+a4E4A53DFB4qY4aK0e+3XjDu+oH+4e7xq+FIG7PUZrV8fjewcL+knJ8WZhKLsEjYqK2CM2Mqkfq02oJek4K09YWQubmnYtSURJSMM+oDyvmo7Y6uvmb97yQyrvoE6cuXmrPyfwMQDGzPox1GdK6wLgZ0fxB1tKApmaBGyK4awgxls2asqwtDR2u7+Gj3YL7T97diKnEmf99oPDUKd6g+UPYjQ2unMDOgidvuacTd7RzFHRaLLDpDrssxGYozqKU4mzQlgzZ1lhPpk4HVDgFRwF98dN+s5TC3zBvCw7EVVHDgsSHAHLKUa2FxktOZMVcPGsnZpSFcGPPSDtrvaL5+7btq3Ho4ote75rfNLt0HUB2mJId9CjtFNYDR8QtVWul9Uj7v5cgt7CUnMzMFBxT+7heNv2MWclawbFH4lpougMS19x0m9H2wCE7ebGop0KvzSi2Y5bX+9OiaQwjW0AktdpbFX892uLgfIbjVawNDTKitVQn1UToq+reTB3c+oX7YEEPd+Y42iRElCWSLzBn8LDkWPkG0P0yrZFe0HsPLtZ0CUlLX52xl3b/fH/x0Y+XT7ckZFuee0b+7Mq7o2zpriNUjJSNtEaNdA2RKOYHWtvWN9/sjok2bmvh+PG3mHii4jPP0Fs+92+oTEFjSENuK42IFb327bcvbjaaXDw5Nnq1SpXEJESb5Kanyiyu/kIZrNwAc65pFLvZn9hnmCc6nPCB4icTjCAE2oZXBhNWifyr/9J16f+cqlWwEnQxxJue0wAvG4dYm1VOMcIzy05FGT/5M/PQyg2pngaDmdxesOxBq+3N/o+3eVeL/XQIHkmduZqh5/6uKihBArhEeZxbyItdKL2J47BRxQ6rGRJFESRpjtp3FSnsnoW5qsDtX4mysB4uJL22d2ihufugycytIZOhI9mpm84/eH+h8RTKFoV9lkVQr+Zhl3OtZWsZEXVP5MT7YK+qCmzros8oIc2GWPjf1vbFz7pfcuunYlCE8AsJpidMNukshXYSjW6BiYo7tEcoaWA6JodzSPfwvuffks/ofOQHw3t+dFnHKtSuhEOKGSHmDdomT7Ex+8Lb/uA1RL/D35aAMYkkyBEodJWs2oY/ETvUxPsHteSJQiipeu0LRKFHf2QO9MmisK1BSmOEWtq0m313aAtYzz1SVM5RTd0NjviaKWe5CiRena+ZqnMotTkGkGy9ZKBqv/GhcMUJRFOB1oPauHm5Xa17B2OZDlwUTNOaFKJaEO1VGBSb/xZs+UIFDxvdQYQn03BAzr2TbgtdAPH/c8IH8POpGZqn46tFUor3kNTfbbe+mfcIPPYC9xtSNvTFREOOz2qVLWoZHUaAEBzO73kzrSnsuw8ruWEk/UJuuyAdaqtGwyVZBnhsl3zJnvjTY0APSOZstd1rp1rwFM3je/KJPogVEt76Je5rNwgEzhRwzy9N2smo8gXhmiqZUXli5Jbi3i/v8TOP4U+hm4+7YjblqgAJ8RcVKtE9XAiwghVZFcPJ7+E61HgToCPgsthoV3y6BBesLRr2sxQy+Qyp6bAGhgfqmESf/Bm/SP2vaUD6uyPh2u32kwZbUUpKdqNSsXAhUYiuWitJW3IfyzQPeIzVrQeZo+uhvgdlsgI4ZGPdOOk1eHYaYoEBSdFwhoRWLS/6jfK5UkFDv+/zqdqYJhq/ZJN7DW32wMszVoxpNIgl4RL0nVoUs7yn2nHQXNkkcOOHMfA6tmpq6uT7woNrukW6EpKRye5SaIeKnJkbdNBuBEYPbuE2I97y7OKx3VBOpSw6AS2Rv70iXhrAvu+OQigZNFbahW6RPUfKfdAuVxxurqV8K1IHU2lE/HfQ3owTgqU4JHMPWtUBOKGK2jabQZQqqYaC+Q1YCWyVud4lDeJis6W9euJohr8AjadITprG3ZzG6QleyJOHg1ytsbP2WiCEGDxverwXCPHRLfV/fHS/bFP7ROl7iNVHPdKKnvn5zQvxANwrkInSrfs4lqsz3AwCW2Dfyb4KOK2gnTreEEpTUhEkVWrRPqkNfX5PUSA9JK3w424iaSiQ9EkFZEPsLNj1hTNhrOChfv6nhW1UBIEu3jijZqXCoqR6OveeYM9YpHYh+hT5cYyC5a68Uj5ixRNKN8F1VEmpXMDY0CD5yElYJ/Ve8oAODxw4C1xbEVKgOsk+0/AMrAe1yBQvMPabpJMGXoZMh7RaMNzBlcm/KGB4GqJGy+7W7TZYTxF7aPajwQv+hMygskpXgQFqRVDyDAit/Ev+4dOSrIqXbKY8KV3glJR2BDnfR+HaOtAWE16CEl+sfRErPmUreMZh5aFs+EUkqbgKNEQxAvqWILaMrqWnd6SgnR2uTzJrOBJzTZ+c+ikQRBB6SS4RaHS1Rmuwp6ALAcLiXswMLNgEMJqFQcOUkZR1k7kURVxZ5F1oaSrZuE6hbVERnFdIDXko6Zmzff7693yj3DbHo8vouKVRw0xFGbgWtHaWjRIYRmP38I3aWBt69b7kR6hoyL+71xus+fJoWIGgXcPSLXRwvGo/dEFQscFZT0LRvWv7g+iyc1T+MEOKpgXQ2KMWWUfeVazcZNUTUReJ5lUiQs4m04FlP/PtFGGEqsVybGGdEWrsf1ggTtsyaieaKOjEeZUvhdnbQs8UwVnZQc0Zlfr4uRZV4ODlwgk8f4QeHLniwg/3tb+W2ahASlEwyCUGxxMDuZLQ3iOyFeDJEsn15FCRKEM10H2XBXmEgcPALbzktSeyH6Mwslzr+u2WtOqyxZkLct3AiG02/AatgJrC7px7ngJEmxqnUiJDCUgvWmr26wPM7ISmBKdkMQRGLpHU7TtYQFHK66EjmGqZ0G1rhfwJUYd7JbRxa/KGHCFcFHWUE7gWZjoSdnLsi7JU2YpfXCRSa4utJIoWv8R4E57gdYPU99pmijkFHxvJbeGLAh0ANlYtvZPyQGPHMDOsVE61PMeaHHxbvO9viOsTiOVWBfBJu+oEc+yjqbrkBq/Xq4vcTuVkrjDbP9RHYFFcNQ6RErWEKdn6IciunxUVVq0IDFp6mNwQaUkcyGPAqQu2mSgZFLajzAydo2fJL1vk1FKZMezbF++DVrUc0+mruA09GruN4cg804CcEFPtTgnPl5rrQOcSAWcMSqmKJPHTa6W3XJ0l5P6WpgsPXPU6lqjjuupKccBY7LmkmCZRaUcs+UHGx44hxCL6XG5BjhHluNMdGBZ4mKjjxlq6wbJiQdFMX1MJMks8AT/gdYauslDLr96DVMCkpRwlmDnFlsunRf7mfY8iaQk7TEoRpkU4iTyw3OCh+NwcqovVdJUbRQiiww9Ip4sSbKLJeO10WyCcG5XYWpdkqrXiIyEKZvYSKukTmjMiExQksUYKSEJLgR34LBYT2GfKA6Wsh5gz1MXjaUp1cYLS4rxJCSq28U+gF7gDVQbV/T5w8ie/VutOEoomUJ4Das6AJPMkvqgbP4HU15WWD757/4C982ncPbjv1G5ft10NKlGi3ghu675lsolHj7wtpAMADF+c0hMiAxhVH/WI/GRIqtVnJ6QmFdceLK/LqoEKZe0eRBHpWrED9QMipFWpH32hwI0GkqcPbnQOqS1KZGo8Glqt7cOzQ0aixeKwqvxmLVhpAJIVmh2R2NmuHjHrVFiwZiC++Y0+vpI5KRmyCWLVeFlcE95vc6m4xZafTK5BEnBi8iKslfb/ufFe/eKDqmJBpPGI3MqU9o5oLluEnwhrXRykJFSlWzgAmauouSa8N7oYI+yeB+y2zL0+dIP6B6wZGVpKENpWjJVdlV1mWoe5xYAJQV7sjEuSDmQZ2LAV7xzrVSnznjBJUTiLbWnqVTiyu+xWZPnQSR5/DiYWTzqKvGAmYwCKVYb0nBPq3O4pyjle0EketIg+TaWtzUM7p4ajbsrlxl9dJhPKQ5yomcjXfh2e9QQaaixtPtVJ5EGQ9IyJO+cz6ksg9RNTZwwAWNVTbOWFLvRKKXwFISX3GEC1lK4gz+MDtFWw9GpVopcEtN6pTMtMqhXuQKoZdvWhi7Lid0/GWYYfkcgtBoNMsIJ5Eg8SzrhwnjE0ASyMGHRI92htP8ic9FZDzyafFPFX4r7mFqy4ZFVsYq9IVyalwADjl/hsXLh0vL7VsURX1tmIMZPrakESJvyB/hxcJdhIOsuap09ANvLj3H3ZNlR1ofhyctp8f+1/1pwGhNZ/RrIgcAHySPKHJmUF/wAmakoPHvU+AaYh2w5zRAMjJMe+rYjuFTpxaWAuppBoSd8PVzvbJoJZpdedkVtd+06fobVIPMAJyC7qDwamzoZK1bNKSqNr1b9PivvLy0R4f+fsDd7si07zvtW5tr7nBrv0LfRQKNBEDNB0CAJWaJlhkXaQYqUHVSEROvBfnAo/Ef4r1F4CNsPVpgmHSGbIVsOW3yQ9cLJCpICSIJoNBqNHu9cdeqcvVemI8e1Tt17wasQCHTXrTq1h7VyZX7f71O7CEVlbH5RdLSUGgkh2Q+Fao2LBjDIIqRoZjef6c4g78rJhFfcJyKdAJV6VLJNP+IZQl9zM53ATen9Y8jYODnU+tRj2d+bnu1OZoUu6S29+/f+aV6ev/vHH0RGBZahAtQb6mQKUz93THqH/mP052RZQmStjbqOMrsXkCDZYViYh0XrSz8uZ3MmKUESNGWPuDmZOS2p1vOzQe3huj1o/gIDvzRSN54kSNoUOAaeh2oz3dfmlSzT2gDmA9+jdVF5KngfunA62jjPRTmqiqGS9tjiQY6OFnHqiOwUJQcBLifzdfqk8vjSpwVW3azpy7SP73v8WisNo14e8wdcU8NtPoVlyeaVrD4/+Qu/5VfnV//tuyHmibOC8391t+EAJYANO3RnQOhLrk8LyE3tBdqGcN71mjWWAehtuGwDcjxqWirv5VVz+2Aw2xxeOQ5qMBbIoqI6sRTDi4mVL/i/h58L3gztrqAuYrRBOZ/JpAPpFD8J3KersE155JNy99TZZ3FfXwndnrv3451EjveAwv4LhablrO4p8D91tLgkRk6bbq0bURFzE+X5up36JItHOaqmN/g8oc7SqTa1d/Ox0Be/9dt6bX7l2++CEz1j1p6TEsBeHOTi5YWwV3cDpqj0eVhpp8Rl8X3PD7gmM7VmK0V5kUWbYgIqBf0iSGcqa9cCFIk7Cn8YnqUGqYyJdS8qwEPPgWU0WvuAo0Q+tA2aTrk8l36awrQmvK7u4PQBa5jwfQKZt58p+aqmjvcJBRDkjmYpSlq6cJWh0emhVVf2e0Rxr38C+MbaF45pdYOuwj89NLzeYJ4y00gb5xH5f9PmwDAfbOK2+i7/5Z+XB+BXvvNu9+HLyoBhDY5Ffuxu+GzXV4H8oGlOd4SW6moFptwUsmgtR32a2hA7y75B+JGhGEDQH7hENGUHAMKyk8E1LiGg9Mi9/O6HXQvCKhHdqQjds1faSkJsp4VxFyEe2hrCe0xPeLThxpwgxcBWtlHIVTIKUJ9Z7E0vNbf4Ay5DVWvmH7hdkBXQyWM2l3SIpACE9WkvkHk/rZCZDjL9vVkvqTM93OvhYltrmm1bWSAhbHadvvTzv1P+zvfeDXYPWJMg7mq0cih6JNiHfkmODowej2fUlKDgpq6tLWJ3QMjgJM5WjU8eqbvqadN0xcDiE99Q/eBhs3YKGiepVcSDbpYq3ZN3fABQwpX3JiFNeE4+ihITGDc7icaAXRWRDQw5mvJ3L4FFB2vqev8dKiTdle1t7/i2BIa5PaukmMlZJ5d8s4KTpYFxV+kkbMjoPT5IcpCsjXtvMjFmuYoebAz1amM6BO0M61LSVltxFW4gzyDyqtDHysHB/tLP/c4bH5aecqb7ffUcOVUwU6JZx75AerCCB9qbsDw24EDNRIKtXprPBHJ6G9FLkK0xLuVz5cN9nCqs3+flXtk++ODGZipdXmw3++QevKd2wS7fGGpMV0tHhlqsBoNwMHNSS7uApj1bu7HD+ZGtsjkHoGtOFh5GG8tsz+aiLB3IF5jEYUZlAxnNS9zZ3/edR1bMFeZDdYk0u524JlKYDpD5EkX7xzUAgvKzDstpV8TJ51oP6DTbaoEkcrL1lS5+ta/+o//+R4P0hqaqOwBxUqA4V0xbCDJxyM1oJRIUBj9mEBZ9lcSivgWTUdSuOKCU2kRNVk6YDgP0Js+LMlxvixXWmA5nu8gTlp0iUEb01LHtJDFHfWBGkCZ4/SAXTGrBIrusPtIMNlbmrDGeIj4qtgSDxaoaxyu1Y5BUZ1WCwJB2GxEs57zzXlAaSeVCNOTTZYeT1ptBZLfFClV8LYdRE/LI4r6hkNKqUxyfnebMVu9U88IGNAM0BBNe6Tt5vF3gczAdKKtMyDUQpWcLQnS++ZjWH60KhnHq2OPPBwCFqI/lDA1wgDy9mpg8Uqvy9UzkVOfCQm8cRnnDOTsP8Qh2KEu5lTLuGC3w6IqSTB1/zCac65VoW0Oc69wCTwu3dYrsJkuY1n3at8Vb8bYkeW/ftoY0jXMelGP+LstLuUPXaCdcTFW4K/W5TJfT9Y2ZfcD7aN6pkxYhRUoXlWk+GEuo+ekS6vU8QAkcU8XabsAQOjlz0AzL2l29gCvdv3VHR+yzTug5zZ1J0d3oHQKSRCgXHFJMwaBz7lSsUOWw08QJioMsIzkVZQALBzkkBO+Q2OM8c3YoC/jGQiM75JYALFWSQYo3ibGkrwiOsFGJimoYQnEu5sVxPvYAFMRNYb7SdhqiRzfFRbfxhTw5KX+Ly9nag8JPISEPJfh37BWb9JvOLubrx0KCti9APyG1NYKmQOeiLciSVhHIXi+Dw97J9iMaoXXIeTjtuudS/885XkUil9QGmQ/RlU9lgBgDD70b8E5JJkhC/7thNEsImq7bOFVYy7rWzNI1LTIkVL/0KaCf9BwVBBQRK8h9wsspahl0afyi/zs83cX7HCgXe6Npa9RcCpNCisJDfDf1lb10aJfchkuCJ2q88Tb2kMNlv1nl4mR1827TnekhemSKgyb9bM2pnpctv02v05ObqZTkRYrPZNG3S59UR4vbYRUp2YCw4mhiBh9NxyC/T9gp1gAx2uFV/H5TIgUP8yDyTN3OUSj2SEMa1TdlCI1JRT9Hj0GECkhLoSGPvgPs4xJSRqVE7gCkKjgWp9xffI7et//bXSC8JUKTT7pOVUUU65D/GhJ1L9XpyG0jj+cxe46A70PhxyVScFyEaWcahs7/1NM436tXIu4qEZvQ9ysysLhGR8tviwQX2916Xa0asTHborW5kv9ibRwue7xmgWfS6sMG5L0s91LbJqv5m53CLpCF1e/n1c3JefwyuhnSWEWljT6HQCkwjKC4QQ6TrVfOJVy8atQWdtlR2irLmDUFoUzN13uUI+QAOTuWvbfM8KL9m4eoEXHUzGtjihkN97AVOFYN3zrzhM88w8EB4D5TeRTN0wKjCDOIV8zlU8SPJKxlrElTrCjuMz9IRRq4LNpnh6eQdHBeXbDctqu3RnNtttZ8yIddMRNNmkS6QuhjpSNYB9rm2brat6rm8+H988ubzWmhvG08Ern4CGPeUSi99o6lwgW3GbkUKmuLN0BO2xEfrSn2qlvLNL518oTB1NdLRGUNtuRy2zgY5z/b/+3XqcKBLMN3DRdb/9WgvOhAHOFEQXU3lJt0RO9Te+aa7VgiMqtJkB535odgs7MOMYRYbLSuDTx8CP119Z7uHm523oR14DjUeWfLpbdOymj6s6OqXzw/5ueBlzUEx+U7Ry6E2Y7nguHSd2sFPswzB1vSiuXUDgRIJ4aqQUuJ5SGIgHLWojLGY/YhEGdLHUoz1XO+Ew7LoxKeu+JQ86xFTQ+lU7FavFXk+/MRFhBuvf++vMktg75SMHIZMo5SMAq9Ez8gSzwBKUpCWzWkQVSoPA/TP6QSTRpPF/WKmzmrB167k5iTIKUzc4AcdDjM55RvVsags7cNd7SAd3z5FjMxqnnmoWeZwnp2OwBkInZfzwyGUWDdlvJs3c7QDQ6l56YYG9tJUwOVU9UPDOP0ipPWkXlWcfvDvZVygdG8kk0ngMGfEM3aPl2EWSNumiaX5mwYXsh/kO97SppqEo1d7AFEPJCknUvFg9t4pL5ka8IcesBpGJQffUlNGhgG7PFCYgN1JybbbqmDzjHL1gIY/RqGma//q0UM5KtNDcq02dPgovIsceqPOvYCKo5kVoxhjOB63pt1rdGTPsHRbqwxHIXObkxo4AezOA3ZmA967Gv2+qRgwxZSq8CnWKskXuLkVQZt3JakzLLWGRnFXLnv/dC9BbkTQ7fBolgstYZv8BIsmHnFbxBz2YPBbM7JQeT0APQBJfRPGwVXh5p22l02d8oJ8DWEUp+2ErWs9KOoc3j87nqAo8EgBSGSzjnHpKD0CaUxtlHRUM8p87EsmSkriGxKFGBaMUvDeKPSzUHCRLP3Qn6LtZ8R9ENOh7J9vnlBThcxOZ0ffJywIW6Yl8U6pl6nO0N5TIbjUMe+SAxw2B3fUnMM4u4jy7fghLjcRgSGhjJ969CjVLqBOoWAPRGwv4XQ+x4ZgBYgyGSmxrZ1JswFuaRVgF/B5O27G8SomgLuHtrLzP7ojIXmQvqzm1Kp4x7ZLVBoqhTwLkvyadDqf4jN2YL6+iuEhKnszXZaXN/NA1raIvFR0e3WJ46I27pqsehu8Ka9RTMsN0fbWoMBpo0ASKRd0pqFGArSYnN2T37Gs90+U+Pp9HwFyHNp9h+cDhmXz+2uiNnE8SvAWOe+OgDfUv9CKU98o3Sl1rS9OE4QO4IayM96vl+c6geD6c8NNMU5G44AYIBJRsWdF8QGAWE8aTCY0nt/gIZGfWxwHALtQAyMPn65fifL3VlKCNkOiEurIC0iXtvSqB0EliKMl5Yui4v7LDTHpZmPgKBuiFAySqHWbVu2M8u/oqtrhost07oUvrixNmndIrfWaCVOVxdaB3K52a/2BkGhw57qpqpOkomXtcyTDbep8fbybJL3gJpEUcpflf+7e/6Fz0P50Y9O5yQUV3lQXBkIlOGyBRxyytgjjrSBi/326xLY2vbs1RxYLuWRPuZk2WfEh+XqC6+9uHZ0EcP7759uVaBr6sdm+AOKXrwMMVTj5qJPJGOwgNPDfHIHtDPlJy2rSgmXBtPrl3HGfO0zIvxqy8qwPr9a1puDzHgOqzBIqP3Up27F5cGnfuLx1QKaYSN38wRhz6aMbNzWZV0Py6ovrG9H9+6bT6cZtIVpM0ssnMJIKrXDMKrlecJaD9dfe/6Bmni1Ex3FqlYeKgUTRJwcZkCxYbpbrDRD+lCsWW2WEF5p3sg5K703VoQR/tG9L7579TUvg+BIr2W7APBRXGCU6L3FeKRz0n/+DM9/HP+JMFDJnmDKb5+9UV6ZVPnu1Ve4eryFB/cE8ShrQ+DxGI8YlVPJFibn/Jp8uC3DzI/nuw61xfeRrfUp/Azuy7SWAN+5+Myxe7mUyyvvP5ScrvUA0Q4Gj7ocoYzRWxKuBAHcgXJsxNEH5vTT6w/O+GB95aqjDI16birP5SZUSeMFkI2ts47VlVp74aAaI3nk5g3f6CIqmaM6MZ8lt3Pm8m/o9Cv6jjeFDkcr68hzAyPnlwe5zoA3724IATdf/BgQWNijB473u5s3XgWNeuf6y4XWWiPQ1cnVQ3tjQIbYAq+9xJaFxlDV91FCsX7vQ7yrt58+SUaH8jojOjDimr63efMYifTo7Dw9tzpLoFBJJXKWeQD067Jsg5FgT6FbH6zYzYlplLFnz3BVTpaSIC0Cwb6f6g8IlWSVJkDvOWGelHXC4341WZJm+TT1fAsf6+N3cyJFApTy7qfjJHU4YJ1bteAV7IEymFevRDJItxbHNaXYGeTfPMeLV4PApz5myTrh3fmNl0dFfP/518yUOmeXKPVvLhBOhnnM+qbJeC2DfT1oO8mAFJ2SbkZ4p5TXhGnMmatXa8SFWItbNqp35s+Mt/8p3g/dje00jTjOZGUIUtR5j1Y5c2JMrc51zmOIUZtTqEU9Tw4uj7hRHTFKixCelOnEjYrKpEasWEPEIxtqlVwsLWObOmM0UKNBaTe73f0HT6DsF7pnDOnqv7EqmUyOj1Ru6iTJ6S1pP3YYA4r4AZ8kQnKa7DY09OBgq8+e4uUrAXAz09DHcI3wD6c3XlY0fO/pN+wbtMMmmngOACmeYRKxW1FJQ6jbPLS99/iyV6KdEV+zHuGde+1R141p8BJCSbK+k/30AYg/z8u9tMvZit0aDFCTbMOoiVHu+Dwl0sSL1fSP6kPdfHOuk09PzN/AKXLUnfZy2bdCsOqttY0Ba+BqFGKn5Sgq15SaiP6Y4XT7CfPm5Oknd3VBQ13q0JWFEnIdRy/ZYNbdPBFMzc7/fXXJqKfQpWY2o65lyNxVZwXKU7jzqmDQymWYAMZ55r36qRe/9LuPv5llo3DcTb7gGpvBSDi42wEKdqtjJDGYh526Z7zvZ4/vnz/hCJxE583Vrp+LbtS706f77b9bPLgtHmMiD+UrnTjbXZeSRJqEBt3BgtBeI7PD2w4WA6WcRzIjbFZ0GCbVVfY34JuymeQx1wOQnz0j/JLltHHYEz0QJdPV3YK8J+e9g7cVvaWxtmRFOcpygbJMyN2Dkx5x7hkt9pE83bgM1YLf3SeysL5i/6foqvSjA5Qf1ddvf+VfPvyWa/b1Iq2oPnupaTI4Lo77zohkDw1IzkmWh9j117et/jT2RcBhF5xkVUfs8PNr6+8y3b3vNlWttDyIok9Xu98v+gtojQHrLyA7XUPx0N6/oqiwkFx+2YZPEB3a8DhqI1Ey2wj5rInYoikuegbNj5dH5GTFs0vm90vYWtZwmQXr2MeebR0EfBmye9j2nMJcyyybNaYP4N5sGPKEE0BcymMrrV6W/+s6AR6RraV8UB8cf+FffPy3eAiZEAryVl9+MzS5mxMdPgf26YrJW0f+a2pw4igwdomKR3N6ZrBei+oHk4xWkP9ztz2ND7YKXUZuZ3WZZ+j7o2wOUonfNvloMeEz+nTvuTvKANxTViGRHQT9dSkRU4GD6kH/9vnZ9FzptdJOkMb76VMGPIUbhHrTLNVDDp4rpUCalTLXDHOl47e4D9SJtjuYXAEfebUEAe0JW6qMsDCyKzAH9v7nlQ9A79T1zp38+aC+Nn7Vn3/4t/uZyz3hy1RheC6Vl+mzlrDwqie8xGnBJ4rJDwy6Q09Xjq+iHCVZSa5LqiWCFh0mPOun3EPZcvaI/BfxlhSFVMotjXHaABygG5ZtZenAbkPwX9A1Simmc4qM0yd17QZ0Dau6oNaHr0+aJcS7s9M3Hj46tEsGWNZ5WxWiCrYw0mIcuzy4kR9HweqMLiAPpCYchEGPkYGUOTz5NvrVH8hjSaqz6/SovvQB0PKEc9zQFcrlQxwegO98+ItpFqKMYaXc8j3JADwwASIIiblimBJVyxLCb389aXRzDFFiHUsCkLVcUmYu+Vk++qWUfTmFQW0db3wJ8APHYDPaIlUP3inUiKmhbQouSuYjZgbmP+S02jumyzN+lA09nX0sjpYV4JLwIYphjyZSe7ZwRJ1bWLm10jkoPVUuJGwRyxsp02H6p3xsMQXmAxAMBkqf75pD7/oh3nvp6498RHnrnbWP5Vhlf779wd8ZpwG6b1vnwiJTbD10vHZ404KqQsNRLccIaaWL5aJ045j1uhhGgbIf4VVhKLrMcUjCN/UM3AKqbzG10vGbPkxuHi+FTp1y0kHi+MCnBR5uPX5AezvE5BzWrB6O4cHP7lqrqxoPUM/+jidbq44819XaHyiqyOZq1QzChLz/xx2ovuTqutd4dj9V+k2H7mzPzY7V/+i899IVADKGnIsp6nv37mO4H7f/l4bcW3CvRVCU9XHTI2klz+DgDtUjt5IHUcmfteZP0Tiz6T6Z4GTGMqdII7XxEPHp9rnfeR9+AT872/JgLqLugQyZtBj4MXKjMfBCENqgqEM81JqGSZyeahG8LYcDbcybOwiuNWEsbUWDuptn3yXMWLC1iH8ypUuY+p0XF5VnkH6Z86QZkiGrEpeK7mXheHvdWgeZyBGLId+y+79sBajZsCre2RyeGm/IffuDXy699E1xrp3KJW4CAucRiiR0vp62wb1QwUyBstfAMmA85J6Sf8XjY61toqiVgA31qePeoH4Vw3bzlFHJ7JNCn7H7y9ByrSWZPTL3QWZaVSgCxim45SVJUpCgXerQTg8qxVBZnizN5/8Bvkg+V8C8BLGLhGlX7r9pT6sbYxMgF3QnSiixeu8rT5JPwhFYerqYCxRG2d+jF4vAag4d9+kX5iN7yMPDVMrDH/1yVIZ8ZPEbDhojAXwsKgusDUI+mFyTIRA+ne987Etyb55Ts/T7NSVAgUjjBnKpPQlt6g7bqItHVWLLxjkpoIs8gBWDaFQj55t5iHwfvPyqXCk2KFXUFHRVbjz8N3Md02+LKRisV+Ah3iTL0LxE7Ja3cFMU1vHxZYxUjefILdhlqx0uf+zcdH0UMQyBST5OAnnhAfikcheuD0um34n16VrKa1//biDJbJTebEEuLQVbAMkGzBGt+f1Ka90pho6Jy6cU0+0fdLnn58OkIyRIfqcaoJ8IKdabhG1xp9Gni76TolxsicMMBQboilE5qeSIQQtU0uTjjO+2K9MoHDX6y7mDUZYfFVsZJjL2M0xhWIwwvD6ppZeOrSTqJvcrew4zUzMZW946JYZ5WpuLj72zZhEmMKj3BuRPPE6PJFAihHG83szj/aNjhRiUhVXq/ub594bcmiNOxcDr9pS+gHmBJbOVpfkKnkQATqGYcZBHndnVh/NbQy6tLXmYCgcdakv3Nv9BtCQaDmmQfSVltLOVhow4jcT2HU82hlsenqCpscEBO6UTFIAo8SVcNl62GIFU9yWn+FCQs5OpOfbi3PsH1vTTcTM1OxaxH5ngOJfpiCCQPgVxSUpZaXZ33xkUwkSpuzSAPR+XgHzyfEcqqNZvNJ3cGS0K5KeG+Ax++0t58/T7A0sQBoIzDbZp9dmQF20Ykkat/zrmPHswZRQzhknqeTn/7vmbvtZStIFVt2X9b9l+p0AshKJTsgta+PIo/YTRLOPIrcyUBPZODHPfsmxaR2lN72JDjROFUskTkXf7euZoD4ByTRudEkCzcSIMaQy2smsWlfkhdZxkYiPvEdeTtudJRIw2UcYc4cbPD9Pi6C/awo3SknCzhE0gbsKQ3wIvEF/OaHcrdQySpYfZmvNH5lDm+KrPnP5gHNtEfoJZ7LoHJIhfVtd6D75BTiuy1g9ebY+N1F/yKd0B/vPP3rGVvVMbwQ/YuQrpLXFVl3Tc695hdDSYbnI1cBa+HTdKX4j0ubLCCmML1xozun3RynZGhji2sNYP63LfCOcy4HlUTo2+M9m6T4YqxaRxlQgUFBJdBgREwgGUU1i4OR7GuTiZGlEG5U86wi8K3/iWBTTBvJizCRL6FgGuLxj+7tDz28nQ1VLY9VdDGM0rw+0v5dMn70HAkRGzfIOBMAmmOCie7xR5pPKJt+to8w6FCoaAK1xwT9bXFAF4qtawQI5nZnbEi+m6PXBzFXtrEpOMkumcJMV0kdfL3QM+0D/l23T6NOekMoDV0nYJMbN8nz3SHKhRLDcwTUb1iAAlnPR0W5xCzY4LcI0FIHTbh37Is6X5i+An07zbpZuurJdOPG9ESV+D3S4fY5r2kktn/hVHjEQO1FFP5/76pPTZrDe0KcIJ+NgfdODNuHJ8avthX4AAuidpoAEAtrQfUsmoT4L9bJEAmZlYhlRkjIHF9bNPaaF22JbBzd+j2p2tzjAYOWOEoHQCDFYs81CsOOnR1+LUHnEO0Z1Q1iJPIeZgCqg1yFfJEY1PoQ1xwIk4slEKRdkvbQrl8vRjs0tNMAqEaDOCu2ezt9Idi5A+Jvu3DS7Lfg+QsB1b8KuwCUVI6sM5zkQlOgr++dTyKOrCEfXNSR4cjSH7sj0WCzzYPPJzXVM2fsYs9U1G/tsyeYxgPACa4mnRSIy9wTV4iKwYx3IzJSgsiDrMA7UzOvox0IWuBU5kAgR7N7ErGJjQOKY7Uzc+nIKEZSJEfod7UBZjMFCT2Sc/ctvqvqMgT5qhHQdZk4+xXKrhRHN3qAcRMAeuDHU+cPj3dHoLo3ssmLGwbs7bNYfbNGD9SQOtUmlzHHE7bzUX9M8ePu7hWmP/n93cYtuV3dZ92dzuFNyfn0I4TYBz5AvBqVINO5wcVl8lKJb/YGBgF38MtHiHeDDz80/pycT6fIlOCRtrPinpf4fRdUkFbkN2XADpLdF4jOKspB+H0tjqmCQ792Hqj00brvc/Xhx60PBJAJUB7tHVYTgVRdoOhOPU1jsDEusTSAO3WWbklaucKsyJgRi/JKbkRc54tIH5cBNamAGkkFE7PshKhV1fLO3P528+GGx7vUr0LC04Sgq+4e2LreLLeeejJs8sK7kM5bbONOH1hj2oqQTVjSI1auhOdlCBjY4Pr6vXEwz66EVkmlwNs2hRBJTwo3zOLb17cC3wgMo9hp2ZO5msuxQ3OTrRVl+Yah+9X6w3nTLcC06m9RDTLixbvLmZIFCWcWWw9KlVtxAYnySfK0CZWjcqyInd35SOqoGAe6/n8y764QMSugfYO1OxqWkbOgCo93K/ePPeKxSAg+Ey1osdn77kq+CstkiUGrxo/nZhYFDw8nrn253vUG6N8hKAu0i4E1wLwDxLcoI/xF5ZepMABiIiwNiizr6ad/Sz7zHqQbt7JxehrqRCQ1eScWDKyDqM/cNm6oTeEqxy2ky/Hcau6/xYGs4ekI4ocDKnn47jspnDyZIbFC3A83b85eQpJNyePWmOphyz4LgcMZ3ZjpQT74/jBvW/fGX/Ay5H6ZPHTlDusNJSrsvpyy0DG+xGmmz3w22yMNXN48niJziRS0N46XhC7f58NA6atOo54ppjayjVX6zUOhrtNz66VmqcszPogLL8P+mAjHNyglgUTVjy2ciVCTpIBcrTczvwDqwI23b6MCkqAhiQuXpsjQ83Ju9w97HE7RdBBW0PeBbRMQY/3sxtpRqIieR48rEaPM6GxE2WkD67tEvytf33ow0Kt5WAZldx4o5IAK7L2Svz4yVyy0WfXdYFfuZIexZcXt+4DkNPi7k5Y8mp1WCVd4Yi+khkN2P05oIbbq+HjlZWdMeDb9Kesp0SRu6w/THUpiN2B2B8xE/YdpXiB3WP94MSQ/n44Z03sAzPA8DcGkGnMfiyQ1kFFA/P4BeOXK6V9d6tduwstqC1bSm76cKnV8BtPoHrVu1kw53hkcOq4vfOH1gVGoNNJEeHotx+Hl5oPhqvx/U3P77f/mPfV/7nMp16unJJLk3mtQ71aq37kgcRcgW/g05cMo3dGAiJKJf78El7rcavqgBLZ1T5krkMVFRwQEqKO3oSUBf+drdS9BOJMLZvpyhPKw891gwL8CPM1cO3PtpcVkiltHiLJmu3m3DI7YhRtnftTTRJ0HWCPczIRUR5ZqW6O5F/+/Ria7VUxWlZTLPYcby9Lh2eKh6huNYakmjKGH99cXn3SAZ/9F70+F399MvVdDZEDafgg/yHX51vbDvnZDj2Hx/iGblQ87oa89S4i0l2Tk5vJ13iCMhjKh/Us3mCcKdkU8s1nrUNtOJczeg4VqVrmqODQgVyERhd9HY6a9AhScTQkxD0R61IsOMq2SbgnMUANPXcDOh9r9x08kfF2ce7jX468ROnKCfm7fbts6anBCNVTXWNIJQBiFMyL7ufojFzSAKtbNd9WxaeCMqb/P7Q8zruCQN2R47+72cnE8NRmKnxqbwSKqxdQatCsXRZcueTRMwl1KYqkZbpOuzle/SOu7edfUdQCxXTc95WHNBxHk3oexdGuRyHN+62Z8iIriO+jXVsUs3FQ+mht2OdMp0zsd2c583SXt8/eX44vext9TjKOMEKX0rXdYcxxQrGMQUix67EWVr+2+7x5yRdEBCebwpWcIlYgVtv4gCQG3GjYKo6f4y9h7HBPdLd+ijT4GActEPkTRN7U0rQ3qvOgXi8lHIUTV87Tb2xBgkIGQrJI9YMqxmlQWBrSsxHfTLbSQWRDMW1KNUDnczZRckhEKuQc1o/T1J/rseQu2iDwDBcJSiZYZMsC8RlctGZtsGJw5Vo32g+YFkOO9VPMbxIvRmCErJjCUeJrS/MY9Jt5H9u2h1fPLlb/28jdqCHzQ2Uof7F45JmH2RqU72phQn6+19CL9D99TamArVG6IGKe9aZl8KONOdb9B8IfFIfN0MZeSEi2ZrJ3wWfgJMvzKl+VcOUmoV0oN9WtiTxYUHP7TRJeJzzv35UjH6I7cnjGK0MjdhU/jni1HBnpbelE9lj5DrLnln/5T+LDJfknagQj/7Rz3yJaZXlLtUO5f1/o+0cxMvzCxS3oDoGs44zpAyUw9XVXj7l/TdCc8a7Z9UOz7FnWkART9vzcrmZlw9/dKM8SgkuViga4Gae7Pao7m65uWmlTjrTwia5IavLohEiBnZ4jLtVDkqXZ/T5aXboQk9Rjv3HamknFcz3dDKcvIE4SYO0tNSo2bMSmWDZcVy52pK2lIqeizRIl+QWb6UtWTRWtoPSuzAm34gn++mBranqbfaZxKHgyXYzlfVwBYS6bSK5O+nhu492l95/L8RPN/OF3Nvr/eEOyj28+gOU0vrnfun45XI6Rym//V/9lT+Dk+X9lPKDRz/rr9izT1/3FYnLrRSWedlrq+36qk6iHhJ8wWERI4jI8WBdUVuC0vVYbr7xrSfXy/xnf3oCgNM8VZzkEZDN4lPNJ+FVuE9PH04wTdWe1Cd3z68zLROmZZ0T6MKl/DzUCtJ3sbDr0tbWPtiVeucnEedq9juJYELRNq6Hw+Gjh/vWsG7f/yMx3CPwz7yxNGQa1jVlMCynF3deb21dbhSlQHzUehzl66pEKZNWAO3qdJonsf435q26X8laJ8T3L3gDdaoPH+oCJcfKaSrw6G15AlczAwlR4wIvPnfPch/laixNzJVXN3BxdjJjmTa7q5ubrSNvbXz47r9uzx6rIGKqvCyX5+dXZZrh9OpwjfPJ6ebkF+BF62TkmFCp/+lvRRe2mJ4Rvr/7qVzvr041hZwyOZWPKdvHadwZwOWR1zkBZ4bNInvpv/jVITCUHLCEbnYwqFBdZUQeSu0o04wW3zpeI1aZ8ThAazsrbS7PtlhS4ds7vMwLNV5p98nPm7AT/+y1e5tuWso1Dh6/fu/jyoFwJhygMTYq8JeoUdvBdqOPEOOpPm32ww6S5x4c+VC/I/fQpbLA9Mn15zljml1cxO+ePGiWWyBvUanlCd/VGbHc8jf4E2eLhfdCDe2Wsm6XXayb5NgvMedUGs6hZu82GZgtQ+f7RgHS0Zrhnf1X+55PPbd1iHCA3qTgTH50Lb/PIJpnOrubWVINTTfbJ3YWz0iqWIh8SRkpTKrOp4BZ6qjFSMcUzVD5FWiClMrlpKVBA5piqe8DI/ufTciUMz2+n9fi6Vn0zjjLHFLBzHHiHAzSIQ+mb7zI/GOrszeUq17FvR+zHmPfgFOvFhhFJPbf1+f7Nwc8FbtskD+Yz6uRdVBu7vT8DhSB8+jfvYT9vnhwjh0MJgfs6rhikjen+j4pZmCyGYkJZPSlJM9FRxudnD1JQZL2ad+9+WrucqUcqnSwshkRTFvoNTKMbF7WCNRSkbSYiMJMnr0JI226asFuThu5kWuwyf2xxKr4Hzt72GCkThgvvF4uZRINHFevO2vBeWGc96tHW1HJBQm8kepriMWb6v2CsSDI0ozGcrgDqjjagCvjhvV40CT3b+pCpnyMXOIuV3tdI0bJ+Wjy3/anqZJDwwrYQWs3BwhE64oT0K3Nz37zoRuMVLZUPN7F4t9tWE3m71uageVdJmFvJ7mMX0nyBh5OI0YpDx99NYeNFOJqs+hlh6TkAcbl8pHoRR4RriUxKzQETJimDGIlovRUT9ej+8zU/mmF7ivR3biZZMoO19HBUumhRX71t0oHsvVkfnZnuWoc+lsOaDeEr5N3Z+e7mKOsdJQo4t+f/HBAXUrDUfT7EtTaFhXc2kACHvRvOVVr7Pu4ExoPLbh+TtT1yfWgV87EUf1QXrjKtzqR5WVpIXwNMUIKS8CfKEcEqUNHziNFnxl0Nl4fGXK0XjvUoLPJ9udHnfPBmM6R2pOpPJ4jBTZixDjBBJmkcWRIG6tevuHcafN6+1mJDxxuBMAOcjcRtwvcB0eUTrH0VaLegMV4gOHOxdUjCl5eSewbZDTYuk53ppVM/2rLFA/dlSEgJhofGZzVpYDAkwlOEdcyW/ciWg8wfNZgxkoWKg8xKvrRat80KbKYtd3XwpegX3CicAVTiWbPqWRGc41RHTl5HO2988lAnch6dqhQ7GI0n0HC7ID/5AsNuA3MNAfsUONwHRpX2NoanhhdfXVxI9zqJ1t08i8yb8w1Qy6e0tKkZQ9Ml7zqAwx9VlsLNQ3k2UWFBprK2PfOGOsB8HwznrhLl1xZDKLalbeCDmkKw+FQ5gwlgL2INDRI7CxNXf1QNs38p4pe0w8T8dK26lSfKnnvnEbNsFFXaDvve+OvMyLUm0CRb1XKZDEh1NUoA4/eYypszGvlhrMVrPRinFrmIWuaMFaPk9BsBemuWD3rj1QdGcnaTw5Do0fAckJTQVPM1QWinbFa4kGw35uDReByIwKICTFHqL28473EFBsiDnYSHiVVUhxSrpeYCMPeLVEnjDnJe1Kfadvs5ktnZmoqtSITDTUXxUHPH04nbgYVC98I3N/vvAorJATgWYvmf3Cu/JouN+kDhF5E87GGNATYMyzRwoAUWGhlxPoSx15oS2ygHjmLZ7LX2W19LjlNu5Upiqv9thFxb6B+2fsdP90oEwD0Yeuqy/BhM2V6SI/0zOzuHAxEBypyUfX5t9EUYgx9T0KgDJw2vyVIrtZhm0ZZAJTIWM/hE/dhnGH43GBqO7zefrlt1BXakd3u57sT0kwO+TG1jXE0PWqIO/bauIcEqfXU36MKUmuFyYGJ1KWkNqxCQwMnmtlSe7qRAhIlE5pZiOal51LFId8AHobjGhCivctdu8e/+rSe3d6jFn+ea2bgKF+HwgcfKRUdAV+Wy4vH2Q0h7uqTsanLKWzvq67WRKSxKRQ3k/RbMJntU+33W+4wOxfklYOS++OSO07Kf1WKyOUIBvKNsoZOIfgt9v3RSy/CVvpUK4ZWvoZNmscn33hL1EY8PQzuwxwLSneCMAdF2nnYrFBXWSoh1U/dcKmXso1d/IJLCPnQWpk9X/Oo++19aw8Y4xDOrxlCwCUDdDKKwXLp16J5cG6m0YznKtpymFAiQq0dQoIFW1fXy1PPbfd2VivzXXg6oJQ5UxxoGAfmjtsLGNe2yydJZydndAWEOXvuz3nkj5W1s5QQHPwX7W8/RgbRXIfh2Y1p4L5ad7LpImo1CwEPqc3oI3zVYnj9A7A9eabelUHWmbNkGk0m5Ku6BedJuNDcFpjtorAPhoahRiBkoSOFmHqIhEkK7OXCwsehVjlaHKBQYOgA8NcBc4IX5wsVNkdVHPJ+63FIyyOlfEHZai7aUV5wGX2ClSU5qmT8L7nSN4Ru3EeXUSxykgrQMRTucPPUy/5GMWv8UaDfopoliG0F3VzOJcBrK6fLJ6dhetJy4oFY401w5dlqMW+jpHuXLpNBPyc4RaFtFI3HfNSY6RGGEKkFBZOKrtrwrYBf7Qjlwqyk2SVgmrrd2B+MyJCPGaydAPpczbUW3CHwAfeQ84OH8xJHFkUHZ5owVw76MoNle8AtUU8yZyJ7vMjL3yi05KSSXlg51dbuZziHXZYRPnumzAZOWoNe+9SfWQED+jnDPcxNS0uEQcpd4zKG+cLvP3EiQCGRfq7Cw05QQ483sneu5ZC0+9TzAeAhiyeNYZjsC1uJMXOwIuMWzK+VPsuQI+suEGSwuSH2cXxQrOCoicBjfM2gneK+qKSSGKCngudyZDuLXTB9vTsQJ/RTQdfQBg8FboKtN2brxxTVk47KJ+E/xwFdeW+C+hs4fLoTnMJNhM1CYixMa1q6RiiwP65PKeZkyeOW9+sqDzHEQOVWu0Wek9U6WU6TQxiKjtJvqsNwq/cNSyZV+JuDEAN6iLN7ZKMhZLuq9Bcs0obLkHToTzu4qFiwKbGGqRTQSFenktmp6IaususJWS5tRk4Vbemb+5CkmSo/uwH+ZQS97JXmryWPS7lek1VOC2lQXfzeHGc5txeusgKA0CsqSpXquC+yYEE9oRPH2MtEPNiPKAxlqwxqMNPgcG5xQF1mUiis04s5sNF0zEb9TNahBPaqNugSYhkSyF9fTAiJYUKJBlrhfhb39YIwsn3k9Nbi50InCORAiPpqDglYjryARPZ0KKJtbTRIbvXjr/64xRsn96ca9YSACx8f3l3pEzxR9gcmdGW2ldwAbKmDj3GvbRF4Md6Qlcutt2RX6ZQyPu8JwB2rBoqBa9RyTAPSyTTt0g5ehzwxbmYWnXxe6kQyxy92+g5sSsu1LYRCnZUVJw9oKmgJoFeoC1PurOLgYNpFTejth8A2A5R1SCQL+ga764o4M02H0T3a3thKOEogrjekRSY+vSU2ltg2XevMTsm9+zi3DHSbo/k5fcffws4iWtSdXgxd9PyeqWwTCtMnB3EUoP7Tel6mP1nvI71J5tXU4KpPSrnffSHZ4pMFbVo8GbcZL8gf6APDSbpMSoQ2OdXN8hndEoC4cCQZYzhB5FzQCA0C2QhGDYIvrbN0dchL31DAenhenAxcaQx+OnVIuvO0HC1gMwLyijr0E1lM6XO5dHZhMuOsJVeOMB1gswK0GqwwiNyCQmrfXEcV/nrvXVYIfEfen5IAhfLWydWPhnFWyEuiimeGs/XGnm+Kfr2QeBn6bxn7IWVYRw8UyqmyLwa2SNFgbrXeU4VhF+F14vRP+7tG3c3NIRvkUevqKXOxvzitWwWAOguImiGECxSidXf0kecyyJqRuHPOvPLhZ+dz4kO0kdhpnBLoIcP2ETCKWXmIpVDB7sGS/h8EuQKCW54YCCrhY1USNwynlbLIdiKnO+yZrob4Ik91dTKQjl9T6xbqCeQ31o/fevZkBIJ45klxZlJhnpd4g6FMTasCOmzMdqWPnd4ZHMIRh3QxXGNmnfqSwSLjC8LKMPuboT/lZqmn1lvZrORHiM06LeYrke9yRriDLHG9qayT12JZf/qG6zCWkBNm57ZdWEmYLwaUJkxDkZGHwsXtiVARiA4DIj9QStYs9mqz5wBCV38VZ9zYm6vzP4uqw9534sEKTcxZ/71YKwZDlHwKuJfAx969SluUH4DTQUaKrHfuqA22RX823bt+UspmjympHFTpHIOZ7eY6fuMtrouuBcs8SlIdkeRDkcBtcZQhx0IZK5o7rkdB1NVuq/X7DrS5gVNL926Gu8F6jvQ8DtqIl1CeeAMhqI4Gd7MOTJMxq61BjezuoJEPfKbaEKZirX1Meb67flGq+IwR64OGcHx3+bYVN/p2a3mqYx1k5F40aGNPBgHVu9Y1Uswhcsfj8EbJXh/Dk2KMp+dE4XEm8acAC0fEPWzpWuluWs8e8iqcFLPjlR1ZdPZe9pHTFijPgQ8L7rOSJ/ZEor5IQ5SXiXRYxfPgXA2lQJT5GAYoC2CHCNq1CYmwlVvdc5r9oWwID350g8JL2xS+3s6o+V1a4xbEGenQTFBTEDbY1pZnCgMFeRKdLrvrXOw4rl+uc/6O2paZj7YKtSuoYNaEtECEOvrKQpg7CvcSx32McTaLyt8OgspoilmID6ilCFCWnrj9+dYht/R8NEguaYlILPWeO0lDF1w3RcoF3UNE8kREB3emkw+8Zl8rhL0zxMBqB45EVDNP3HNiOmQnPl1FrnbaMHSMPsemuSrDCSLbcj15yhasOIlafK/uTfcIH0ZSp3zdAy6fBCECmvK3izIxSNUbfnutyI/ehiuqmHussW0fugTM0eFN35qbZL16I0Od0iqvrQt0xjcv+6/cfYrMx+/IEKU2RucagpI89gxpCqLyEvA87FVyn8963wcgZ1hBwYyJTKKWY0DCsAQAw2eQ3n304aT+o0n5MmmOLDBMk1SwwXXysS70uVY0fZhHwqu+LpgcjWgOhdXAgXmjoShnVDJnrGEl35gHO/pScDItextf6cutj8Ghx5SiJQGCRwaXQJ1hGRzaBSOWVNw3RXx3YIE9mDKTqt9I26fyZFXtnzFynm8ZBriPvVqUtoAx6oDHRp1vCqbO1r21UCgB57NV6TbS5WkZO1sSUppD+rxHNjxOom6Cb6B7j3MyuUSKbA1jY64Cxj23Woa8JYQZO4JxqKFs2wEPxFzutkdSkjrEdXchfK/jIHJ0Inavj1KPgkDT+Ii+JvRSStWSrioWxZ+sreuas/4oSa0DZTZt9FJRfs6qiwT1Iq5iKCX1I0veDxYTgVkkaPHUEDnftRoNLgjD+Gg3BfdPGWebgxgOlCKd0s/bnGE3kewo4hMPS9DnQPVfbSSVBCMq3cuYznruSA87AkBONuxaH4JaVDcdYcIpbQ9fzUrGXhwASz7gwaRwhm0suTZ+anUIt0rQWhmDwJxQhJxOqDLgXnrf349ezhZjH+dgcETTIIVxeAmoaTq9O9OXHNSQvjdHPFlbwqcuqhomlbcrw/AGYJLR0KojAnkPMfJePVamlBFmGoQeZ1X1FAonILJHbOdYyOeDvRK305BmFQlT1iQp2nsoG42FbvGAZF+Xw2DGTqID7ghhHselXYYkW4quEW2tF2VgCnB2U+Vb7OX5hyBU2+Uv3X0LgXGmI7ci86gF0t20RF5G3xQhfONRL2AGivZgY1+/yNXXhkkLCXQZNIOO3EJ/qnmgpWc2eUQBc9djsaf2scevMM6oK5U+kssN6LPg3d+iBFRVSks5FlJ8P/znRKnoABl85eSBzOf+bufXqXs5uJQxSYYswGTi4IY0XYVpo45FCj6MC706VENnSi5XUBITdwhDpB1n13c13SED7eqdgTqb3h75s+NNTmac8lZcSqWv41TZ7RwQ0QkcyRjpdk7OokkaQjCInIHXPo8YciHiJJmd3Ui18lOJ45U66SWy58HajVFWlO7lhezPdTvsyU1Jd4HDX+D0ZJ73q49rnqAGBuDJwUKlW7QoLS/85MoZYpZBDDj8vr0YZq/BE53lQ9fsuvCQoudHLNZc0jhQNJMXqTSC42o44jiHrWxIREqTKJFj2JwyMtrhytLzbJ7tdR3DOkm1hrriLa2cnrWPOpSkMyXsxWq65U0lTFl+ue0kbasnDnZb2WWr9qtENgQEI5qFxzLJifHBbPTzLg++6nCP2dWrer1MGIV2SCDuLFROVkOI6YMgRQDnz2pwmrwTgfiG8E+bEtyhPubyQCNJZ6PJfuK+dak1W4HNFadGuLMmODLr0amkJWalkFH3Uq10bYhFxGfyhN61ipTxLJYoMBuG+oi3XaLAMZJG9WYh58G5xBAKyhGiooW9DvnquaqdxIcmN67WzcTLczh97UH9zgCUGTKmEdqqa00N/ZVbR4V1ye981gefKS9OFytPoi4CSCx3bNI8SNETeM7Q00kLZMZLktW5OI6Pbb4JKqMtysIw0rzppSjVZCWU9ra/3f/F301mtGdB/OzV870Y10SbX87e+v2vLYemDCAusD35uT//4yGc4b/4P38A1eVxZShffOYWlWXIdmxm4U+ztxxcJcDQhaHgYW485lrK95wngf1hSfJWrwK8Fpom03XQkR3aOhuYk3af0PoomJ5Md9StECL0VosIsz95UE7f2r9TaTQXh8yBAHaXdVmqNeahDD3pH/yPP/nmvTpXScWrmoxISvaReepUL6crzUYZjVs8yIQHcLnvRMCDa/ooo3qsVYHQMxeAF7ztCg69FCXo27gD+/tFi+uvf+MnL/lPd1cfP/jobdQmj5XNb335h+/MnNPo+sl/+KtVzbeitOP/+vetKdXxCtH4xoTw5eApm6o5W+sxLlCGc4CvXTV41DIo0gjrNx6R11kxP4fUZ5lATaCEJccbfbCuVw7Za0NdmNa2rk3Dyy/vTwrWX6dqJubd/Zty5+3X/uKX3yufv7Ojhbz+09TqtoeLS9XHPWrz6cLRii2k0ehrgX/yX/7zXb17tkXEky1OIpuQull9y9N0eM+atfpIyyNI7bAuanuTFWjCv/q/VKdjJ00ZspWzU10uJwn21qJlnlFg1v/RV2pVfCeyuEDXswe2gjzEqVrKirzGV1cH40a4y9f3Jdljd4/hF+05+/bXL58dvnp6ev+Dv5wO3seX6Eb+1NW8i615M+HJ8ycjFmvTOuEIbMeN5MpSpsO+pdXVhPygx4uHH+1KuW58Rmm5dqqR393z1x+crYcDmaGHcVqowPXVxXmELRV+9PFzoVN9+NWfyxYFFf6zx2dNjeHnJ6eNbvan8gJaWdIm8Qzb26bWYn+BkNpUIvbW1+SpyWBcDpqXlxNZq0N7OKv4lhEfk3mzynYOLY88UXJWbMsffWulMlXbU5sLpvzMU9zdHbNXzMOfTa29CeKFEQ7HiiHOwpGZfWFAi72lxx8BSsTaZ85ZMwrtnn/ynTNJ4dWNs8rTUvVbt/1SL+58RSW9dtJVMfBkYFYTxKwHkPrXUjgZN9Oy3HQAkda/XdOFjv2yI6Bc8aWlCUq9eWQYx/rOvziDctIOz2mV69xEWaBro4re14We/+efv//lpx8+OQCiaOR3O4Qn+7OLEN4wlLf/6TkD3v0M/r6EI+BmlmnF9Ln901bmWk/WLz442S7LAetUtYMhccyWu+oGxslTUxnqQiE68Ws8WUrnx6/FHo6B62+13IHHJUBAQ+Pcuwfbd/7Vb969olD9IanTsJY4tXAHx+vhPgQ8Xjh5nQWRwUYuPDTbqnX5UWN6A6eMRoEb9eGuQe11gvhNTWFnCUT242scjuRxWiippp3ceFIO27UdItIGwH/rVF8M2RwRIMCdcY/pfoIBfusVo9nq2Dn+aixOI5DFZnfwx3w9P26v9YAQw6+A9gXQq6/ST7EEHm0Z/oLAFaUc1Ru+WnxMuKzpKbZf50ToPYWfXgyBokZQzsxGP7NhLBkcyiNsX3m67pe0hS+Iy1wxxlAEkZJgA3QyR5JWI62WzQ7IR23mewh6k7stLFd4JTU1m8AOTZDsIhg3w1KM6Z1Q2VZ00z83BxLNlZoLoABVs+Wq+Yx+Adhc3uyvvcAHzwfyYUASfyH9ana6GKPaj7go4HgZdJ2Gvowtziw2slD6F8rhbLSSlN0npw/6ySdQrApLn8xe2cC1nrXI2ZU3lbmn7OZt63Y9dLK91HrOT3UqWuETTdcswiOKZg7aLbEnn8vwvXOOYT//8qd/uE7r/tCUyq8v0skS9bamY0Pkj/owhiMwdlr84ptviCwAxO0+HthJTkp3thTl+LM4s9lTyciNy3LSsaaxAs91YVNH4aS/rGwIigporUAH+lHwsafyrE5h1tY8+15GD2Fw0fdAA+6ECj89Ht397tnPtp4qvMHGyHZEZMcj6DDQ5Uj6aO3OuLvXoNPUpBRVfIZeEQz3UltPPdLY+6ZYBgqQPuezsQwsm7z0MEL5zwklSU8T3DAUgsUzffMXgThncFoM5Ie/frrDmZcbpeKYQkJMeCrD55jlcUmWnE/gi+EezZflCmUjBZDRXJyxIUuOt0V0ot3ScF0SHW4NmhhI6Jyqo6pcXW+PRM3ebxtOVNyFiXQ9bznwRwnyyhw438jSx2WDM+BM2B2cEX1UI3N97wtahwCMgEU5VuFsTpbj/OTuGIFMToqGZmZxViaqxoeEoPN2ZJvXUhgYLqJO4PM7Wdn964avTS7qkHDmJ3GKHSmEplDuqKp1XZpFQ4KizbA/ZVTINXEcD35PrPCdlTmjMJyvS83m7sXjylqjslHZRIkSFIY0KjKzC4cyy3cUf6EkikslPl5okLV7Sp+nh0F0oW00dsgVeSHg74rTNrlYC6M3HULqnGc5ctjmmaq8wZwco9sr2BKTSZ21rgzmo54dDIQtjGAEtcRkUKQ+FJPoonwYHEF7pVcucdwMajk19JeYeqdyMsAAx3DNcOjycNgshwbqfQgg5PO3zz3TrYwGc0CMrU3kRD2bSrpFfhoIpZ/1K/1UnygxB89bs89Y3cTLeRCo0/XlK7M1PiNtx26SjnbccKg9CSdXy8O5kr91Za0JSAUjLDqvRl7RFoOmEmIF2xtXHHAeuq5iKiE5sBce/0KybhWrRs305dp19lRvy07EoFDaT/cb43yK4uUvYPdY6K+sr56sayj69dIdxJzKShdZFys89JZLQq12TzHFDAyzvhXep4W+zKsmKRbpUOODLcd6W+7hXvOoNCT5iJCXqRzklgMG63II2ssKIrkPq03t0e6g7NsUTTGt5eRooqriR/cBw80v7XsMCqouZM6/oZMbB3YoJMs2S9k51EFv82kA8VHqY7a6J8qUEbobN5v8AtYlZpH+VCVbMFsLXlSPYll99HzptcPw2aFLs8IqpI8JAWRk3cBhi1c7ZgSKZqw+SAo8n5YA4SOpsD2oUiCVAcxdoQQtw2YwBt2pE3HyinCA1mTfZ/CAvCuyAthIu/sHEvLLWLa61Ud2XRioc6OSeyrKyjqgt0P/LOI57qwGRK8bVMhgrkshdOjLjfgH97+QQMg8vlAoVz0Th8+vMBy5XjkK9czeFFFy2FlkjVetebEAzh+yBq1ciXPax0S1RA5h2m1i656sPPDXrfY5uMsQ5K9fXEWpBV7gxvyvj47YTQ6e0ZHzkQyHw8EYB6YRsFmGvjD1cleyRehLYx99yQo+c3IPOU9KnV/vj2HKmNwQaJo6mX0kyYqPCJcWmWxuJQyXbE5C+30KgKsHr7r+htyBHGJstNfK3dSQL19rmqfT6q2LYlrtyJqzY8SdN78t8g2JWuM4xUVqCwMmmhUc7ZtzXMakWutHfHrZzReDcjaUYlazLBN2HkOoLSmbwLrIv/bN37OeE1Q3zJJYvbThZaUR5lW1vkUAgjKu2ifkthsqnwodMyyvTFu/+aPH9vxFiGmmUqhGYlp5yq2kJ0p7Qw1ILm8DlLhKHmnRkL6npO7n9Y8sFveC27X1/o3dcceeu4ch5ZFuyWXXrV2deiUlreGCCAl/cgNXIgn4q981V7NOfVivnXUm9eEl99D88TdU1I1EvVa3HKPQlxjPL9S10axkztrDSoz9CZTBV5XUilBf6AvboIfJZgpcijXs1apLgJEgJYr2s0nP2Bg7BuQYwy1EAYlwQaTZ1jSQDqqqEsgQJf/fN3uHKthD3HV8bcpEA68IdQPPt1bS6VR1hmk/hUga0AuMozobRjUKhgHba1sKCaAtM/6W+rkpFfK5iDM/epCDNFpzmzWpMmF4KmQh/Rt/CNmLsLrO2q+eA+KHgid3Fmt2pWweOxPFWlByJMhsIW852dvBOulA+8p1sie5cKoPYvLq1QPEpp6qa/R10mjf/vr881+LI7yV56DlWOlgIs40I/C47G7I9sPJzK5rZQkSnV1Aa7w/oPbsXhkixEvrCzykOsfDqO30pXWpc0XkoTyfiuUbwSi2iVdeC7PSeKTPdFc1DwYNj4mPjZ+xhNZwmP36byav3dsf/XuhzvfBA5q2T1Ee+qaCn0lee5jhUpSVeRnrTXmSr87V10nqBtYbKoxEMq2G6fHkd888i8j4dhd5ZFwLIh8z1TUPYpFV5O65DOcOL010xg1La+/hw9dXsP6z8RIJkozaZZXkiHfwAsFP7IkA31jvtKogqFrzjdIIxzeXGaQ53Dk7UaQTCIdcjMEvJQxMPseyWwLDRF2s7s8Plv4wRqRyVz6brJWhBNmM0tacUW8l/Sqj9syFgozeFNIbpbdHHYvkhble09NrrzeiiVN6uHh64svNGfiEWLdNUpwaUagdUSi4HIGS8g8oZGKlhH1VX1Rc7SxH8TuEJx0617+kl4lt2kOc1ydTqJ5dgjU/yFRVUq+L6EwIqHb3aiq7DTGBXkCmutimI80PGKgoBxPaS3lLgIeT/OjAGWU6xnzqGYvCp99DHXwf2xiZyaqdHdcZsEt0YxDnUNbkmTD7ewVXgLN8KEhRHFsVzzkvABqkJXl4/sqfOYLLO/kQE+zmtmKOl5AiqR1C0+7PGPTGUZegQdr3NDCrzx2tuGBTOOtPaNX9YVRCRGIvC+eog7qiypfcYnnH1Uc6bhXPnlKQtOUH7M7ipG9aVtvdVFTVohgGRy958644KR1zIEPeHDeYxmrqNdstVaTqGxJz1/ZCl3z5wVsKPOgMBlOWuvifEsMB+IPy4DTklkO7OzUq0Rl0BwFAeRvhM+ZdSBM8Z4u5M0o8dVmulbHYufz7v2fzauPxi4vbg58g6iVyCNoUXLtEK/Mg8LTKsqiGlqIRGlMqs4RShtZA1KZi9nIAr3MGHfXJNMj3V6ozB81dPPhbsPENSJSDx303meRFHbkKvoW6wzRNT0FXzhay/L/Gkbi4tLlGF3ldcY49lpyioTMN9XNLM0WevmZSZU4ten7O3PrB5CV9awiogFdTLZa0jv5YJltTOZMJIfTbgzbIsqRMy2OVRHQs1lZrTf6pxKljTVNGW2R98T319Y96ZhI5bwpSzq6FJyWHE7zZS8rniPYs26TQRfc6yIhBVq5i0UrT3N4Khls0HNZmdXCa/mKbA3hoTzeC7oDOMtFNkD+nviC481M2sF1tZxEqXuCmlIvi50sFdjncKHw1ZFud3kzbaexMdY3KLtDf9hrbeZ40mlcYujAZ6l4UV7Q275OHnd+NN6m08J4F9jm1nZR0E44g4d5s8laIzrX8VT5KvaAwC6bsLfJuqr1m9sLvDtNFBphBgetlc5IVATzbby8cUVHOrotP7mKYJy+E53Z2zkrsKvIeN6teLf1KT0RkebvW/0L0Y6L7YLTCknYJqqBXPwZ2bt3JtC4mnpUHalvbwdsk9vzLb7vUNkFEYZWDkv+ceuBzH71gtefkrMBThg9ZTnSGQBnUSht4aOeF5osVQ6uti4chKza9/9XbB/JiapgFmfK8WhvBGv9qvBqRKR0oEmdWmYNn/FWOmaCHfXkzKDOQ4cijG6aHjLzyRVLHQGDqJPgQ2xstvfVQ35+XN5x8CVh/MC+fa9QDqiBTwG3JlOwZe+icDRHOJjdbyxXzz+SfJwiGulOKL8jV6/olJG26lefM+VLGs6/wJ2W/cRR9gTrJ/yLrdhKVMvCY2CO6iq91PZt0gDASJrjKd94AOIRtVj2LJlt2HQQzZnuhIU3q8DBQupldbOqG6Y+07FK3V/oxqw+xNI+pK2vTEND93q786oFeEIzRzFOu5FVeQLRyIKktCG1RZliIPcHVzU1a0OymdZukcqmBdHW0OY/+2032mgkw5aQBrMK0BbNX1f6NSVtaMMF+0pkX22LUkNM9RmZuNMIfJWrb3b9IXMaw0CrYNPShrLa79X953l4JFKCBKGyxm2x1zLWVe5Udyd7dkC/PwYqYe5AyBuJRdm47Tdbbk4Wv1amMAYZh5JogyMFWGukESx6hWoNHpU+kzjqje4ylx2T2+WUHWOnREEI5Dhnb8JnyeMmPEEddcER9is2jypB//43S/nLpnV2IQ1OYYQ5CYeqjBdZw8ZpoRv/l0JS9LptOZkAZwAqqMATeTMvBel3yr2dcWu/xcpLgrEnI/tsxHfTiRl/c+lGrrqx+VCHVheBwwex3N4+oN+gmTsGWT0WUHdsqJdBAHhcaIighm0TeYGj+VbYbT8mQLuuUmTx1mVtOFWfqug0IJGycsyHB3CIQWpI9EaQbkj3I9BcU3I5oMGgQK/gg2Ou6reKvGYagVVdCcVorffRtdRedl7KLEHa5x9tlPoAdUfUB2NycHMIRwXi+zM/YOzKmXfP2EemwL7quckiWM7JRLDsyWuOGGrkxT6RxM60exZ4ycKkIPCibyRcFqRR1kCD+dq+XVpOY2HxHhMXaUe1oIfn/Fw2fV5f0M52vuMPBB2td4lOCa4wFky/W+qz2ZrmZfCFd0C6u0pYadaM+tEuGp3GYOym8w5QeBlEuGoNBbbGFuyY5Aymb+J68XsK+yQNij/24ZC43H025voUTsFcietODF0d+QMJ45TFsEEBJe4o+3fADCMR1Yfo81R/6osjAP0H4PlNyckMYhOxFkRH5vFvUnFEdmhZ/gSuHoUwuqJwbwrTnUX1yU5vKSCP8UzulyqMIMWeveGOyaxtOdv20SMFNXRdnhWEpE7Y1n8Sg/pRa28K2FvjfaOCmWbQXoXKCW0zvCiEiaw4iJ9hO6z6gLVNtS3HYhTlCIUchBF3xKavYpnZs9gAf6OVzWOtQkaboyBYz7jbr3nFOGt3yC2np1FWmkYMYgo1Q0iFKgyJLP8jZ5nA11qAXp/vnvoBh4ct52el8Rk8mQgyOZ8DkMhQZAt2ExuqH45TQA2hTx8WwEcESYZvuzWfqQzkdtqgQBLhOzS+si2KHAxCU4dGwKYNT+lUexWjxIRGobCZSFSiYa8NuEEp2eLy41RaemB97i48tbEaK9dX6EfI7oivKIDpQMDTdE5MZDnhbF8m7QnqI4VIGj1WHQnT/kF4h8hMWHMVc92LBGRyRtM6Y60pOVqLx1sNtoHoefKmVFjdg69+f69rywyDW1lzZo9OvjH3XoysZa8lMtUUTbuwOoLH+ucsLVE/T1dC6pS4qua6SAgFqr0Zlahdb5SQorGyM9NYbo9mBt34BuXpL80HM+snhLSQAk7cX7/5aAzezuhEyMjmeJ8YRCUdKXpaliNTNgya8CkMaUAyuUhOnbevURstaQjircCKKfJvuWK5BjqL9tGh1fi3dIu7NLQwRfbP9wcN++TDVsOGVo+hXqxMh4WaUAtPIm6/ugOQyUbztMDAGvafjnjZbyCe5M2wSROesmRxCTvV2UjJLufvJeQQ620AttwH5dRczAwaOVE2C4IxeZbq3ZuT+Ho+aUP6QlWfhU0mbY1g6qcZEBL48QcI5oqtn9rhwnvKYCaZHR6uZNFaAAywwAPcilRIGJ3cgoouaFDUrIlz6gZFpmS/GAzSt9Cs1xUCZYhgbwfIEzl/3YSrNjW8lx3t6LYRxHXok6eAVhWybMmCDWxl63A1BHUwJTgkdAnKHkt8y7Qhjl+20gg655gy26nTBEv+6ieLCCTd2plS5NtIy9WC+aNX37xyoCRnvV8eVxzfQiVD8yHC0Q0yEc/yerRV94HWqZS1ndBBtc6Sloh9a8A9cBTjGpnIMnJ23Q9mHw2QxyBmahmTW7BIcxRnCQGApmEdA8De2tLYZHZldhTpcl6MsUbz1dSgOuk4WeUlM8vgt7cc8vfPv/EmyBksoozxNmUdSxde//fROuYXejNqk/7jnF198e8g5Pfp1UjBKb/7o+uxlIc7561mbqOaAdUhRHfCf/crSmPYZqE//ROdffLuHqJtUNAjxtrL+zJ/KiHCQfGe7Lf7ps8uv/kWS5aD0Jct/6Fe+++yyYydfdvVbnGopaUScVCQ/5i9lE5R80Zq0h3/xh39kNZ2e6zQltG5PTk+3b37hzXM9xUtNuJ3dBEnL1ZOn1168eRuftAI/uXfH4WIXIFPcutnMkwTXvrfee/NzB5zufkNpBvy9RVbf7eex3VwvRM8/ePsdHXMsK337T95+XivGGUYSQgXLpX2E9OPjxVtf/tzaVrJwQfXT2YtzdnIKwLsrTV5693vv7/i1S9XxfsEVV/Zu2lOA5fCvedUDX41MbJCqv+B6kAP8+YlWClrpXT3TYdAvnQz27ISz3fw/52995Qvl7FQbvpPUPoe9ODY4o7Zfv9otmrZ+nG4wPGFrmU5OHw1BvgPhRf7cPezWMvV+6kv+/KmvJFhvNtKKL3C4uj61i/b12H40qAHVnyN+njuP//hvAB9r0m3P+PjB2XVYXvhQp3hW52WZX/bm35xuDzZVvcLTILJzgffmO2eXJ1jq8n1JuyL80lZTTr6/TOuyKXyye++tDC6GoLkOYNXbWa3k7bGj5VP/4/re4dbX2l+++t26mXBdiJguTvSmiUh48wsEo/G8by/WCHzhG63/20E9z1rwTxrBK2mT219sLyyAXvfq3E0a0C2Pii+5dNbXrnPlfTmiyvZfQRCHK0B5yZ3PB+q3UV4VmOfp/PRiL9FR248eXRWx7MP9vx1reRNyo7yxU2G5A62bQYLy5qA+7Fhqg/yOUeWDQlSJE2FgV4ZOssgLPjm8zj41UrVul9Lgkhnicd5A7tMKQxlDrpZUInCP0WGs+U/8Y9Usqt125fyzVlcNAg2ZXXIPdAilNE6fN8QYaqlI3aAsFj4ZPBEMn3+YCGBqGrh6PJiXLFVT/yTVeXX6yXgBx0dATkFVVLDDw9h/NZO0hOX6VX+8uMtsSw9pkCv8P/z03/Qvqq2Q3CNqG15wolDlshMn7JjRDBkcQ2EI0olYySvzYC0vIagMr5pPtUzfyDLnsdNIta5vVopQiUaxCHt/yLlfoRmHEcQeRHrIVPucuJu0X5qLJpHyKaUKkCafL/UTBNiJDtUn2TDgqCYiAP3n2XDXJ0WgGXE6CUyP7KAokhgKuUxMJaNLUDTSrIIKb269vceJugwWTUr99g/gezWApRmhvGILCFRWCNMsNtlOff/tz/67uu7XRX6RKtaEg0wW3G1SnaVnypVG3GjOeMXExxuEf+swtjQAmCiMPBCvR35q731rTSgwR1bKF00LYvYEt1KZEtQFpGaYEqnHUMloBJJ8qeB6KY8CPqVAMvE9edKCLmv6a6k6MGBGqd/lgNxo3875SqQQZ4cPUeRpisBQVeyqhrABj5naSE3nPkIx3xmagteatzMeNFs4lhPgF4rMeP+NW/fS2hMzn/Tl73+UwZjGfe+ospCNZRpc/pvf+JLUcs2sNTMtRguwlCT7YjNOSIu2kbu/BiapRzmXqhr0EMCFm9R1fQnLMv2pGT6wSq9mXUN94JFDPjATrK9qON2DEXyl4vklcqlWaw+EDMzURAkdjB0UKlnjzhcTA3mph2oRt7h8E4ckGTY/XJax63EkHNFY5qkRicKr4vMn9JGmSGw9D63z2DosWhB/B+1M9pbWyyoAe3dgGDQeHesCnFB+7PIfglzXDFjz0dU15Vf+8m30DhqhsALJMs7n6Bcqhx4tJH11iXMOx0MoYURs7E+pkUhLTrRKX+LNAQVagGBp8j2ba8VwsKDRAdwFQQl6gKSGRj/MI12NtNBybqjbNFmApejnwNxdthJjxLkVMc8B8Tw113TB0aHW3eEl/3vEyoUg1rJnjRkqrkHzcJA37ShJmWbZTvij/qWNJHrw6AXiF2t49jjWbqUcX+uA7w4tn5fef4t5IOc7WwmgZA0q8M0/MUGkFGtL6urED28m7MhWswkJedQS33I+gPdPhwA0sP6cy6UyPHAYi6K2sshYGjxo5DwnEUoPpfLwnkDTQoqL3ZxsmpzVeI5GgQ2RV0dwdoGqM7o1UcKsDBD5ap7hFJ3w7OuwscLdIuUUAadGNzWcYutBNxBIJzDkLOKwM9qXTFSy3/iKAiAv/iA0GL7QTadjj+Ll9V8JKQT5Xl18gyu/9skfk9T8JF17l6fGDxV8AlnFYPTUHuXlmyYOG1OtBlxyl6M+bahTeH9UJmoDrKxm6gENuaKmCE/phbfolfCvr7gJ70vkIuGQL+Bid/BzSkfKRis9eGBskScaF72dhRMkNHEpeWU9IU+JQveueo65xcwXZ7pQUfElWd4o6ufT9r2/p1Ioq0sWfHfgZNj0nCcm2gwk7BfvX8BcLK4U+HZvNqJTyosbwNFR0WpSv2zsYy3xBnIpP/Nv5RO2uSwJ3it+c2HYu5qlXMsaP+2y+ex0A3uharVBoosuUjCG/riI+T9DCuyp6A92/E2t1sl+uBXb5Ek8AxTOw4tEzhsqJH9wqt1ZLwWcPYTkkdluONTPodBrfzTlFa2QNHXSG0e2cVgcMnlf3J4ObXeuGdxVYIM3ZElXwS/k9BUXN8i65Ro4DlQFyvNy0WFML319eeRHH3c03acfRmj4sQWA/vxVGTISkS4KXR09/fqHfyBdGzoUa8IlF1gupTbMOSAZctKUq3p+5csSWuwzG/5FIgDA5hRsi2izJ82jsSFg2/a/AjbrTGPkgS7grhVPQHdZIaQKKjsb6MtMhIajz1UNzhYRgNWn+eYFMRqFvxaTxDrGhaZR+INo0gjWRC2nc2ixphGCWpEbOB2rlIHrQejBrbnFXy5GUzlFCAmc4sKjka6UD6fXjkDoL9z9iGUoL67/6dwdVLwvf4zYbG9sGUDErfm0DuGnv81tQ00FFJix7bJTTZQJ1hkVIW2ib73z2N9nL4mwAQ+acjA4DSJ5eCYzJ9jNkzdK5jpgGZOBIcaMFIaxErjDOHLY8cCPE5V7RmhxMrS+iJF27PJ1k6IixTAryDpo23gAI+3ASTqIlWerkqcleEqoHJI4dBB+Smm1up68iteERwagfVYX1Oos08+b3Ub59umnC7+ifI8hcNibXnwAMni4/LgzQEt+GYTaR7e6gvh33/+jmZdEHOVYnXWeDzzI8eyQA4TNdQ7EEUXu4yXs4B10DWVaqLnnInDkb1LpF4JKDzqOAaPg7mz7iRLBBxItkwKjo8Il4YPuJKFQgnga6fBpAF2bVmyy7t9Yl61mVUlI0VSIFN/K0K2OoAVMk4+p2Z3u7dWYOE3U99WcWeLZaKQ9pZ5/Vf7s7lvl1cc/yMQPvh172LnI/JK+4dFy4JWPTD+kDVHdLlgQXv+ANPyiYtwvhlDQ2KgeIrpPITrE/P/+BzGkomgLWyPHuWSWKFxdNMYD8zfkbo5GizgdvHUwLtFtWP1FMmlVyBCw+vtvPUlMMjyYWDogGuCQJfmYzStwwwTJPEdlWNX28ya4as991z2/ujqT9GcRBsRQa0QiV1DaAVzELXr6ZRnliqHDmiDrVDVVjqFWFQSFq4VvBVj+4YOf5E68vHUACJSHIxr4+O5CTwA5fgAYXhgE2D5q5ZGDMEopp09MdQlOXXNhJObxnQyXjm6eFy/SP/nHM0IEbqISBPQgsgpAyTuLNpvvWViWo2GDXVeQVvbYusGpMLR7tQygEsq5ziGrkO5WsVK7TbzpY8jmiLKGgOemyoe4UbIYpuNdm1IFpjMJXGplXkkasWhtLygHbTdz+vhrpKFA8lpiPRKtCeIs9dRNwWm7XjVXczHLcVD7LZJQJSGwcqrOjk0+A0+vV8Pe6B/VB1l8Cq3LclgLbk8uLs5PNzVedpu8cL332c/en2+eP3l2tbtZ1mYFXT4QvYLwsz6gdNQQwtKuJNSY7biG2PTBmPrmHtCh+GN3ZrYKOfS2dNPSqeaJgzS/KY0pj9AzP8Lk02lmJQNy0cJbqj59JrhDk4to0IHDKyNGxQ6tGtvRmnuxww8HCm9mRT6iE6U45/H1pJU2tboUwKUZsVV7jhwQL7LeGYXq1U+hGPoqpTIA1lZ1bIVY96s+vNPqxQeFcSr/LlDK7uTPN578sPy4Py+tDhRYtgq9nelVA9H489DfMze5ItvlwUhIMqkjh/e0d8A8LV5+zQbVxnHKwxfTWgTucN0DbfQzbg6lp2skL5Z7OkPPD+3KzFy5uzk5RpeWzufzjehdWC8Y+x7iAcRE4fYDI3qTKX/012ml2418RBNnPrd3+AdQjUy1nc1HFiZThzw6yxIRGmyt8as1L5WjbJ5yMYDpSdRmbBa+YQFynt/ZI3C+8fg9fmkBAGWs+l/2FU/ms005lL/mz4cbS4AHVQKSd/Js8uLHxjCootMG2VhY3tPT+0lqWJEjPv/UX7auEVa5gKKUe9ytRuVizy0oEHeFj3VA/pdcgKHvPXJObpR7W9KwqNo3qCiJvJF7mA+A+aM4A1MRoveri6oh+NQQgnGUEd26HVmtSUP+4MpPalQVmoom2C5uMVVIjcabOJha/XQ6JW55irHyZwKbqMQ5Mh2O3FrFfmm+8eS93qW9pSzo0W+vKBC//fV7j/+al798eHaB5BNxK5YgkH4mSMbeH+1JKiJMRohJmGyysj+ajujeYxiqUQIVyolNxbt7RAtN85DKi4GiDC+dTxTd9kKZ2AJiVfGDPflE39kl5C+OVGxzo7BgYemzPhV5c0jBwaFEpG5zvcMtzoRuZgsqWhAYbMRRfSiHPZzG+rh2agDqBxRjG3n6hy+ZKjNHDZYFxR0rwtouv0052/A2/4wt/vyqBYBLV7y+5B7/8K2/9u0/u/Cb2lwU6L1b0vyjxZWZHWtahuCgAUVhPls5V+P5DsvgJYGZcDFXBnj3/Nl+c+ECNx57V0lKNrdfStlKYjhkEAQOtjbrn+rPXAmoW2fZLuxDc/PvW4lnAy0fPEY8PfpKoyNAzmlyQ59a64TfLTVghhN3oqlCC7znr2A6TLwvuRVKEdNoCnyOeB/pVVPg8pwOwehNKmt7UPb8f9ze3wup2LRe+JJP/ct3/uNXKgfy9rupOxUImuWjV7fWgwc0l47ICMKdWTGcrozubbWo8MxqUt33OdKuWVSZsdWmd6f2ZuNRM8qD8CtsheMDkPCgITTLzn/VujnFrRiCT6NAZYQowFt20tnSjYecc1W9SWH3kbuiJbKaHNSYwyWvJrRaJoWIgeeDZli6FCTNorQNwOieaIjDujaqhG5oB1wbg1jn0da5SlGif/Xm3R/78gJnhOQRec9v9E98cvV7z/5+ebWYtXx4etn93y6tD3iv+4f6cwqZaVIcTUWOUtTCr9oZPIYD0SiGMiOthcaY9f20nnjxkxFslMZKN9dhyPMixzDsCG5xkQOTGfswHhB29Ib7nwIHHqBw7a5it0kWh+ZRuOp889MXXR97rBQzWcP+YvUGj6HnfQeSB0mCedHOjdrddSlm8yXHsyDskqB4SXWh0aLLKF+24xJjb2B/+a9euvhzdhjDxvXS/f8rHzwr/H/c/IMfs/jb7c8JqNsUzFqOLpXoEqXS4Y+9rWD4Ia3im+c/hfXOo3ItHa/rwDS+mTqSLDm6BTkPAHoZylHp08MY/E0hLZ5s4KJLsIyEqDY71GmBKLeGAlupvXrHj9kEp2SCgwdzsBsqGsWyUdJvZoNGtCzVorG/0ZsqMMlsOZKLJ7nDls/amSroZSjThGWVukO2Ex0lOCU2GS1+yvq1P3nvxdW7Pw053Hu5uu+n33siP/aftX9YyiBefMntV5K9QTUJsvugRUuU1kOCW7CEyJNuqxS3blNyGTlGRryOUE1s3S0VBS4Pm+ejargzyVyDyCZDGjjsL+SoR9vSigDtAJJTemy4qz3sxOtoiq8+GGQcsTQpUngWjfdD2SeSR9cidKRvj+hRjPIUTLJeW6dIyepK4AHHuK/K6gIfpJvR2Nrh6kFrxkKSNUL/e5wqzMhmSkS9n7/+zrt33ntJt3bImAsX9Uu2/2+++9iejt+B33x54294+xNJ4Xl7dqIDEiiUgwI8FzjsXlneoVFXhro9YYjBGs5r7fesvFXKj8jTNinBXtDhQ7YflyGPLVKO070M5fSGu+2Qc8gHkD5gg0R7sISFdZcjDBvEsCiMDxjhJ36vfRnS/oYuFIpIn6s7rnx+IKH2aZzWaCwBighSesJkLCp+BRPEZ9bfsAipnhBrtvG5lF///nfK+Z0fvVq3EcZvx6XBOCEtP/uDx7E6/C/4m2WMURtLv6MlNvGtWsTakMKzUIZZRrhCHbgTByU/Z0uSKYajMXzceddcknS+OVwbbDLeGg9h9EaPW65DRl4GL3j4l6DwxRWPacMQYVKO9mfMw8PgEYOQq2Ig64rTjAg81YdTCVJc7acc9WJmTNIBicUqVDYAuuXWsIdrNwrgFhm6ENktbNbo4dhrMULPI9E2F1t5+9/+TilwdvHBEKN961kA78sBHCe2llJ+9t2HnoyBUH4Lf/PFv/zR2fk4ROiwfFNuUVwXn291GF00vb1g8qaHqdRta/eghoyoKjEPjMhJdM86ZyhSGbDhVlUNDsISaKzUR+sv8tov/a/cmaNR0VXKGfuRZN5xXaXcothqPFszhYHkUZacHYpPEaKIWFGR/7raL0oIbWhGRqoOf3BrIDbxE8geWKVHYqF9ppESBRGKiJ4geel5dJMdS8imUv+X8vf+6jv64p2df/RKQ4t8j5UBjx4P/e9f//gjdCG1XFN5AG799Y9O+9tP1vqt0CdlbE6ZcrYL96m1zPw+sP4bRWdG36WknIY9f7X0+EHbAJ21E3KskPF6uFtako/EAsNt6op9/88vfesJkwQK6tdX+QOVF3GTVzuQQnhq5fH0qLtAiwRWBsvhd9dyK9U0Yiw6yaVnaYcS0H8R5JfrcryavW39OHJGDhZGf339cfiNP/9zf1BPzz55VdsfVRyL0wu6/596/gP73ZvJisr/PP+D4wXk49OL23pRN0elHEiLp4snGfXtq5jpfRgunofJBtxb5SfjOLJ1Y2r3ZJYX/aIwcMnThp6Qke5n4dE5ag/G4bN3NUbKStfifVwP6IDhbkIvGjvqLksZ2P6aLlrz3BoJfEj+2e//3/3t+LW/CRUeXoF1mBDxei9P9+m5VF+r6uLMZ7jZant7laLM416r9jtXoibeckmOvHP3coPLCtz2jRdE3K3zLH5F2Tjmk+/cQDm9+FffzXXr5PSxJyO/0MiZYN2vZ24lSvoifO3q+zaMbI3Q7Oz/0/lvHI18NhfDZvCfWaO0iZQ++LmoI2/870YXDfeTcynzPy5lquZ80U6LktFoWcvvfdcdEdrXgpQo7XaiMbdOvUO7xIMJH37i64GWghXdi2HflwM4EjgteT7uvy4vMZ5M8nsv0+DN9XtKwzgxhsH9BDQQMGFwRPfXELj8rTf+93jU/pMP/+AFaeXw10bP8VF1nkI8+v8ZexNg3bKrvm+tvc8533TvfWO/97pft3pSS92SWhIIMYgERYBAIwaE5XKFQAzBKScuYruoSsWFncSpOBXHSezYlQQHA3ZM4QoliMAgBIoACSSBpEYTPWjqfj2+ebj3ftM5Z++VrGmfc1/LVXkeJL3h3u+eYe+11/r/f/8jm9lmKnMwQKrbrnb8sifz9A/OgDYHNywHiH9r2uyP7Xo0SudaLF+4a9RtVgrNKzfPSGkaIW2TW5n/z1e+ZXiAVv3euI9Q1iRnLw9q55tXNKlOujueqhNirHBvZu1ih9CPpf0v26wGL7ybNceNqPG/H11AN8FqcoYWcSPXnikl6m0o6FQVKQSF+NM3PPVQAV6PMndt1qRNyFzzjvLo/b+hH+mdzz4uUoKAo7OMMIhCpiEIbAhZHtmzx4FdOm4kCn1w05/nloeCliamT1kHKmojEGiGK08ZOLIGhhzRw810oMW8srvx6yhEFpivLp4rf/9/+lsutyEZaA60VswcP+TpMxz6LUNU0cklMGWuORjsfDJMSoNCt712w7L4j8IOfehrfaEjVTuNQe00PDsqmVFMB7dKJBGmUodUyhWZB5N7fRPqdYBbsD0ouS7erx6E8uRcf2t4SYuLhr4mQs3PWCuf4LWv/CD/w3ddeNxADSrszB5Bj4mU0elHYcd9DBbsoDHAJpWXyALuT3baGwmSsqRJYWlomnmWtVFbxDkpHJ/gUalmRedNbiO7lYpJ2ZmISA8+yQcTVlsVFDIzogIO72WKQ1VGTEXxYBZ51/vMkx/56EK4KOzgoeVsBip0gTOV0WbR6ZbnfmQLCKOJxUAQLKgPKg1/f8Ots6vxU1XFZljuNEtItek9WZkWLPcsZIvSUIGnt1xtcD8CnroqgKgQ642xODoxyAPw7qefwIGMhNrit6wUpgd50oJqw0sHpByX7cUoVFRuAyTjioVYKVaIci7ySs+bkN62aQgLO3sIWNEeUoJORSmCqtNlulNNFBrJa/QwhjJpGyGRkDhidJivKOrWct0SNYKTDLVLzTK5BQcKWdA35mHVAwukCUOvdgQSLlypAUE6WG+44R4Nc6rHaZIfh71TMRhpKRdqDpqCS5+yoAuh1wDoQ3IqP6+XltkbTkbd0mQqgzdp1wdf+8r/+71ff6K0HC0xUEHiJm6jIQdhpFQpqk8YwNfgppew7cmECXXtXObx9mRhEaYhsnwN9CQsa4fxNUpiQRZxXVJ4IVhSBjrXi5/UpF3c6PNi9GmqX4xEOOD1taWD3qTq9CenGIezvzeccWz0HRl0sChT7YUeByp64TSSdJcgE+Ne8q7Dk3qenYorvinJuoWfA+4ejcGEYoPsP/uwd2hAFkl2MK+LwNu042eAFhr0QW7zfe23f+rxodmWjXXpsTIxuUZhTLEanSCTZn2TRyOJ1CfGbRtMHV3XGj024Ndt+A2O43R9gTWS/NysigHpJ4Hhgv0kFbrRvdUdzxrTQ/MWC/ZR1U84VPfmF7NPouHfwTxqHb+bkyDGtCPWgQBlRFdKytH77ceGTKMxBo2CLNHKsSS0UerZfZsC1ro3omdpl5YRDukiotoL5j8qcCxEix9SEwON4m6MFA6q1TJC2CguGoagHYAzlwebNZp1zYbTWdNEjWNnr3cqx0vSlOwwnD/8yeK7ZcbRKmow2qgQLUFpoYS9iHwyGE/TQmdVkIaSzcGXTWMLNDZa45EV6IAGX+eR1gjuX8zBcgl1N0X3tzh5siC+ceDUIv9l7JkqcP+LjOervKWWEQYYlUt1afiShW444MHLNilYv6SafwwMc9RMjzzIwa32RX/7C42tqmgYYpS/pKpzH90Zg8uEYrmQSss+MXTlnck5wh8NSFQaghjtIRYheqp0sfGlkTw5yBgEvsNIqrGuaPZ+RDOBljQF+96qxCI3kwYsWSyuQrCEcKyleGAzgQXq5uB6UnXIcsaRHIfSwLlyKLAVCB0MiULqlIDhZFumFDC+aADhwt2QGFI70x0Hj8DhXdLvRyMqFiXv02q1WAfIKwaw8MI45Akb0bd0e0dLeIn6thNhDEWJ6upQKnfC3uwQsifeqVOgaF5Ga7eI2nEgut+usQ2WU+0xTuYnsYOqXM0kD7AHVZUgI52mCc1cJ4suTwKXjLm8qQB85VLkkkQUvP4uIezkBHRXHrudiYZ8FY+scs6Kx+FYPeEjfOrKiSLbGjQCf5axp946h3dbwCcCbbCWy99XPhHw45SfBSnAOBmMJQ8V0EoKjZxhPkCry6fS5103OPs6ufATbVSiFzHYPMjJhQOukaBolmR3S/WgfdfuUjZSnoOhsWi27TmIBauNFv5TVlBfT8Qearyv2IGDHj26Uwcj2U+/5jNynU126gmOyIw2zwgGHVU0JOAQaul3Ry0XwCwp4REZZMTcbxrWRZoMOEQ62jOmQ3ZtaqchyJKwxNq6sgVe/gY6XNuWYz0M5rZCIWsnFj0rqdSD7EZZbGKCTT3B3IMPaHB1ojdhqAz3Q/EDDFylobJU/R+MT/mGorG8E51JShuj6jTa0MtPP7kOCRIeLu0i8xioH35mTzSCIbXBCZ1iNEfKVQbPAsmWFG7G1uCIcnJVTcBhMh5y6UoqyFkJzOS3TaIjPGrJfUy6sjlqN5hIwwJjyOLYPWqVnJxBRvvQxcdfnKFbNQLI+TRWz5v2ZKN7SHAoJAYNn1FnuYRjmVPPuhjra2V9PnOAYRvwaoCGIynp4mnG/gHqXjKn/PajRWSyDzlYSoFbzYNxRDRHXSRhTqrm+BUetJEb8srPPSyPnlgJqYbeytphJXAYjed86HqOmNwzaEnslnVbFLW+IuYefSu34wgOlFKkkoGHI3WcBbij0ouQymypBlU5cHCc6F3iBlTMaJYdDs6MmmaMpceNJX+0hJjkkmFMozRjW2WtoamfOhcnlgfOkYMuhvgvVud5BdQyLSaP7rlRt2DI1wUcNQmKxFssxDbCKvjusjtoeTA0U6HYKbDEOJCdo9yrajJ3znjqcyUpKkU2UvTHZQPlbGToDD4i2QAQ/Of0vo7HixY6vIPfg6RVmWzIu5siFnIFkCfFkClsYXBUOcYKi6TFq+ACMNVdKPiQTNdrjGGptn8/S0JKoloUAv3wBX31TDalPaIx8INn6d35e0iEwzjeqwwF4wfLk9TTEevwNGERAja8OYirIWuyA8BI710CWFRMpe0GO/kFq/WcmQCjJFN9d8pEF8Zxq97m8IxayGO2mj2j3NIXy1uG4akFuzdl7iRZMlCiZkYHfSsmo6l7TPOBQEMqsESzpDJkEGw1lJ4BOeGC3MJrolcsCouhw1bOvkZTs5lIsONwMEd8yFurha0iCiYC0NSOMDQ/Xeij838s/wGF0EPDuB69Jvdasgz1wSRcOUbGGwQhkMfyWufy8eV6RCXSH0bE8RcfsORyTSw4DRRJEiRdgBy+hkOHUScOoUjT1LdZqYJHGXFjD0iBERWxGWVeQDGV2btHRVrsug1Zacg/MRKlvexEI2SPHz2wMLCtEZ7HEmbrHLtw212KJlR23+O4S41GuJCIUA84lzxuDUdHY11Z0yi5h1a5VzZcIqMyWhiUI6vku6ch3omwQLjQPV92KiR/T3B8HaFnK5MkxSQ79fiX94aVl9VUTpV5TlYgrcOI7Ofx6ZZyDUMsld2ZAMMZz/Uz9mSorgtzaSWWYdc4vWhoTlk/So6BIfTcmHNyn6O9fEGs7MoXxATKbjvqXA8+1SHzQPkk2VTFnMgm+mRi43+P1/a3s8UdGa7dWgLM9+5MeaDWw3CUsd+JjnEhd7QbDMfo81pOkBXRQ7KKuJ6j2rq5EnPXLZREvYxDusbtaAFzf5W2gN1PfVhO8hxu07K7sdNNMQyJxONL4GnlGulge1jUT5/5QVB4jmaAK/oVRt3uIbBCU1nLY1DmuFGAs3r9EwwoVu97mqAwu3Ng6GE7ulfHymIbzFF14v72yweuVPar+2YJ7qQC2BvIq9aZNDeJKIg9iFZrEe6fhRd+Me3OJquDKzmd2JkSLG/91P3FhuFXWA6HdiFjpORVJI1kB5xXedv8RDaibArG2VpM66p9dlMeolfxvuVFO6R79mhJUcnlNF7QehPe0iPS1ZSrZhIAR3ELUBLDYHSRPCvOM4BU/aYZwGFEjg4S8QlLpUU4mREK+x+PeARLJVDlqmnTMEfCUpOOYmLstEyjGJohiQPdHSjeLHFv9JDH1HZ5XLNdkjxIuaBE8PnAy+8hlpAaGpSSAiGsqPu5/+h2Jcnf+7suOBvAtEOthbnJlIcm0ahz2s41+cd7IQIEL+epqjPdWsbYG27G05080UXeRo/pLm0fJwa7y2MuvXnCsBWnrHMNi1RPwThoA0sazUykaZNHJbb2bwvYoaSEqGIuzTJrlrosuttQKpEyIdF8ECpTuTjvt9rpGM5kZsKE22SgXPWXxKwhiMWzEckaeXy11LhZ1mPxAZoWpTyLNNrkAQfMRoE/W+lK6HQ9XRtigm8M4y7Hb34Xs9UExoR22TIOMCwZMWlWbjJcB3+hdVMO82de9Uelj/l3/l45+A1NaRw+sOoEnOnqsUdN12MdIa1ZyS5TloLToRKE6rMmhFEoprUaypHSG+3gdGlPACeyU0y2VBkDwwWZcYaQOhrPjkctQvkoFaGDQxwbMCRu4pGdv28wl5wxGDRTJQRpOF9yX1k1JXxaD+I1cqS5Uj3Kw6PlUDZqj2cnGoPWQ3CscB7iQW77FUxgN5LPZCxkzL6bFwYAjvH1F+mu0UxNp2hM+/ef+HWLP7Vn4W/87uM5jB/h2xJYiuxG7lTDJKA+Y+TE0ZTLeCrAcBBzsW/JAhvBO8hDtYb2+SglI+h030cOqNnFnijupzAb6DNQtArUtakJMCJ6exumnYAXzuVQPoRhuVpL1pA6g+PFBihgGRKjQWmyQuZzxgFU6VHmedhlaPRz0aDHHhIzcAznKBo580y8/P6XUakv+yEViwKtaTE6+bpYmA5efI3LV2BQIfeXoaonk6aKiN/8ZqZnP7V55ce/etQbepuxTE9RBvhJMASSQYn0G+Ye9mPS0FBw8xqOAHzlmRjR1r1tZP5uGoVtFlIZWMoGDKlm3Oeq0xrqQH1P1GR717jc385tKHukOXCbBtOl2hlflrUAFshiLQVvN8CYTVxETPjy8AQaua+PClGHYGT0jzh80pdp+Q0LlmNy5GfJLuEkClgMnzwKKzYlmr9utdm0fdf3KSWJqYDtrevrs9PJfDFjcUnqWAcHr1p87atfQ2xms1pgmSGsD/f7bZsyvPGcQnjwDY+Jk8+4/ZmwjpR75mdXdaQ+Weowo9MSRuylYvTGquMWiq4GBtaWhwIOrXOl80ognQ44CHOX61qfnpwy1iyQ5uheyUBLDGGMDaa2ZxsWtIpiCC3BFK5/7RRfnvZjRPDOs6cBrrz0a0D4zlN7Z/jOXNpfGkVq5+AXxaqa/srikBfrOdEhv/M7hEv+vjtIK/nP5S8wKL6q3j9f8uebtyzUqa5didOdSfO/A/zQLwP++x9BfPsHEX/gI5ne/tshvOsTCN/xa4B72PfwzgnisOahe6W80rj5MxdkrcpmXAeid/+Cv9af/sCPvC6YDinWw5N6CKzYrlXumFhkzktUUGbzyOfSbNdzlRmpFyWrQBNuHc/Q1ZUbHWbXFvqCfvHGA+ffH+sqfv6Nm80n/0fl58N3P7o7TfJFtlevd20O86brUz53b99fvrbcdtqwzKa1lzvZhNgJQJJ8FQzWkidqKGyxmIwsmjdCNcUtTRardSe5DXayUygeV2DNdHa4wcli3UKzWG17okHBmalNVRO7bvn0tZR2oHkfAP7OxUuZTt/xQznAh65dfQne9ft0Zm+Bl6Q/str9CY72SvHn9xfQ1LTcHCygbuAw0Q4/msuqWnB9sNr5SQ1M+ZUbsrRs/6rsw9gz3o1H5b/6fsIP/gDAb78j5A+/A+nD7+mr33tryB95O1LkOvRDWw2pihF6SZ+XZaBpbKk+ce4BecFZqWcSjN+E6Q7XF4fX+h/84Pt6LUCo5TO7ry2Hs50J9DlL1AvXX6z86rKdZwJ5BJRUl9xkEAEF+HFIDsc2UkQ1cwgtJ26/zg1K2Trj/c/Y0/bRv32wUt3B9MrVAJ5HtNcCnLr8B7NJcO+hlN3E9obl3mKSW2TVjsh49GTIPaEVrXK/iFFakXWVtjyCC4ixb/MENndcaSa8sOv3E7pe7kS/3bbHn2uwu/vWFLfH102VO9bXMNGDm9pTtrfkenFXDiEdGZUwbwm7EOKHv7fYy4hHuZHM1Om9I6c7FTU5Dh0uliRkKHxLbARE7pMqNbyL6iKGmulqaEpc6/VbrUeOMR1MAOSCRZewUQ6/t11VTW4nd3w7Yh3YisH3qBuTfU4etuPoMsVrV6XeKDMLPen0wpUMZYag9CarYUEJaNxZbAFe6nSiV4WzV2+jx7L7oC2nJAxM3ErtgFo016QPW0XP4jo+rccy0YSEL6dDJqrIiv2gcmF65l4bwQfFIFhmhDxwzz4ASE/fzW7VszqDtTojRkN0ifuwxFeY8yyJkTwUlo/SSgdu2UhLlCCM0j61n6pEM5FzqRJVzBoNP+cOn1AifWZkMlYVUt8x5zWHKmR0aloYpID2w1u6TFLpnYPr0ZloOhtJcw6W1PNQkus5byYnCZ6iEvqp0wtmMFfG1cuFopOVodj2EmBfxVF1yjxc6aajoQ851Yt9VKT97MBh40fo8ZZLrnt3UEr13iWdpuhBzjRVkpaNcQCDgnEEMYN47o2YwmLOQKX/Nq54o0H0lRon5HQNAOhyaaCDxGYkJa0r9CnnKji4XcJilE9m8cXaxtWeIrmW3ZJQFb6To72NWq0ILkJ0p0pEyqabpKZmhxTr3VTDFzLbgPuUlPXhcY7c3e2D3fusEbQa0SOuMOXe8hcVO6LCU0BIpKkHcV7AFI1jx4/03hnEw/X2xoi2q2lRFAUdGYouVDzuJpZkl3rPtVVVF6JK0P5QhBFxWJM4O6elYHU0s1EVFAY5VsdWrF958qNkpA9hwCnTG2Mb5byHmQozw/BwEJKspBLmnNX8az185z8DHMlKRQ3WlemuEtYk/T2yzx4lgN55w3rO1iNDMBOaxJgo2lVQvcFipTKhzW+UYKdYlozDe+rrbRaWLU98ExiOkSVLpNJ0ZTZhrDm1h8/HOQgRgi9raqJh0JUMyrUM3/cqdIaWKBYI1Wy6/VbQYlHgSz4zIHYUXg3CU6ThAQjKZSwpDCNXrOfOcOq6VGdNVeT2WFy6bsVAa8n3gnHhgv3v/Hfejxyo2ZavLQQvXiO605d0NI/m5kOlxVA2J7kFcTnoWEJ2hXTJd9NhZ6q4NOuektkSmbhE9Q6M6yQVogteTqyB0TNqlezEZhDWvlOB8akiKnQ9SGaPvIFBlZYlNUwEQahBNxLlHFnlIV9QYXbspAk6LAtcppG7hm1imyKz/ysWVmLVdy0SH140OYAxj57oaxpVW+VFAKP3TyfTEaCgso1OwRcljk7fzUowRPYAgI/YDV5RetB4lFrBu4PGoFW6T/pNDy6UEF4F4cC01Ft911/nzCWgf3TJMUB+dA82PKKUj+3zkkdGTwzOVxLbeyktLH3cp9Q8T9N1RIDX6i4irEVgHmQTt3aRM6T0QSblzpNRxDXQXB82JauWRapARXNPMeo2gOWNMzO2mxWUM8PPlSUN52yn/hJRKOUGVRXkFn3wZRHPqCMrWRQjA4JFTKh9nJDkkZLkUXmytBHQ91L0mkaL11K2rcsfyxsc+xT074ZicmTECazz+AGww9agihqpltEe4YQGldTkEe8r8dWpKg94gYiD/jObBAL67Y7e8mucdqmNaxPlqexHC7TKjrcWLKditR4TRJ+Qi5ybP4VYgEJm6IEypqPGTEUxQkEtAUCWeV98RWr0zOT55roZuaJ2MIsahZ6fP64y2FclxG5laOmdtX5lyDqHyEU5pUtpQdroSJ5CtDgOZrjZ8cnyA0uqNPLjxUsFu6tjDkN4JPPAc1sXRapPgyQeJvLPnm3oiOixXMJFiHp+M4L+MLjgToU8AIIgihpPUiC84kEd+lOmOupQsjuKSaJkOEuJ5V87DInvRl9AR2sbitKOGZO19mv5r0zWckFrogGvr9qMoH2bKvqQMptVMUtRkxwdUnRrOgTQAMzkzedc5jecOC3iU+8SRrs6oJZXBXvJdDNLIwIb6HvxuAkTLLhqTZ45LeWM8yQll6zukCT7w93fNjrMluMisrm+pRhzdDrO6JyA1LV91YQgJxlebgUWayaj7EIPnctIeV7Jkppc2uKqmuwqZVlhK0+qHHFKvFWeyh0FD69RvjkMoAuMKzGKamMgxxRM+6QrVxHcBBp6xoOuw0k57kBCgPnS68FAs5WKmgT3xT0G0bOLt0BHz1GzOhU8YlkcoUjqTesUzd1R5HYWOaTHO0VKGc7LR/1F36+sfS68hd+uyk/h8zSyJqMsbFkQRNJlMvlMtiVfriWvVkmhEXIOigCeTCovm7joUVIPttzRqGQUWVjn+t4ze0WETlL78B4Qa6QtxUkHVNRjWaGQbn2PDkyC0hvQVyuHYKknrEij24YzPOffDgSlkiGEo1BKYzbTfJMt144vZd0NJM7C95WHUV1kJlW2x6KarPWZOHOwUSEb0vH7/wyg6vsY6I1P7xcbsHhL1J8bdJ8PFemm4Oc48pJG3/fsbgn0xmHUobMEIepyXYJ6pOgWCJxO3qFSf5WMUStRYrrOxXTBU+FnyOMUhalr7omI2X3O3qqPAbqk2smkwx7slbytkipPQVG8ITx1ZrXKzV44WOfZpW8JjC8ODS8cdUxtzhZSxz1j7iBXONhRzPijWecR3MJlI+g+SyoI6B8IWTiAz8EGbZE8Iik38kqH0uaigYlLMJqoHF98gdVMfAIgumfWkv3JAPKQupHrVZ/jpTL8fOmf8a4G+DfPFo8QrT+AmLYdVPVfmlExQgYTVEiqlZ4vo1GjPP0W7eF3aVzJe9U8PvS5I4wG8WQkYaQigNCGb4iK7+Tzfh1T1kUykpMTaSfrsCPzfRBLm5wRGbiQEtblVSlvjS65qHN+c89JFFg0VBX/72YG6TOfntZpvcRFk5ff9K1ZnFT86NaTmLadATC1zM0bjFR3vqmoVkJkiGJUKrP3KLjpZBpvIyyQa2gHnkc2wXUmqIodx3VLMIq4AVW6A8DV33pt3zGCrk8pX/hpKugT32TRFVjBsyF9gwD4J39DH6m//fdLrwl+9r/1pehn/xsY8N8ISi7XL2abc87BaNHmstXPmU3Zq1sBJdnSQiH/ZMOzO207gQH3g8Xw4khCk+3qCWlYqkl9jo6HvC+oT/Wt1NlmgQJqZEuhBUTY5uOHfl14rBtlejBe0JL4uWg64fJ+WI17rpvEUElCBJTcbWW4Cn4+QVVjO1JKu3TDPUBgrA7n6A9YFLe8YZkHg52TrWIDGBRgA/vTtSgG1KeLZ45yV1wGOVg17DRlHToaMI2joHnn7FvWx5G24PwAFajlYUZD5jjJMofD5TUInavOAxh8W7PptF9LI8inT2H13yaUaHYdv6eg91ZBYnznrdiQQj4fr6f1Besfw6Zqijo9I4v6gkUy++13mQq5ndSeHNRUL+H7iVUo1+v66AVFVvCQVFYS4St5JzJZTJFy3YSdq8X6OCCyqpTC0dQUj4rFsQoj44/+qyxr6qCRDwXtA0NgPMIY+j1IHq6fHN+sZ+4TKgaOAEaDCESg56gps+ZHHMWKF/PW7cjxYzePEI8MrREseYUCCHkCS5Yaz1FCLv58mb4Y72issaJhJl9WQC2O7BaNQuDNU1dKKIC3fyzksztP6MR9C9M8jOLz7mHdpUrlXWS8tiNMNidZugZG1oHEaT8pq723RKVJwZf1/4DxMyhktX8FWcnibHr1SGADWf1jYg50xPk40KHgCd9z8dPl9ek2O36TB8397QqOEjUgP/HXH/uR8R+upyOtz2K5mdr20k+SC7dYBeDExiPZLqYIv02lQvnsX/j5EjA8BE7xpUIaQ5aG4TVzikasp6JPkwS3Ihs7iid9+PQOpxytrj0m05cuxZGk1Jwp+oW4o/y2r17s6nx397QcHWF6JDC9iZs8wIQpQFPxoZTbifV0Z3dSN5G21164eCBfehJ76+WzmD6H1eaO4VPlcBSlPE5k5re3qtq+Cned2W7aDhZ7uxOWTzRVVS32Tkxju1luks5BMdZ1Fb70gENX6+msgXaz7T/00SANMsGnbbdNjIZy65J0NUIVnZ1FOMSs29V7/gP/2fj2f8cnD2fZlRihXa+TTZ5iiIzxElDyJJcJEYzWf8IRrfCv/W8FOAr42rN/WGKlaeDeevaU+vaGCADPZ/X25OT46ZOLWvr+zeQYffFPb5ejveb4sXvxyatr/hKLO9/MW323aQUmx5Vh3233Lz//0kEx41YxLHe5KPti/5DIHRryh1kYKTANbcuiFX3xcq6OWbYHYtVMmppn0fuXnzzJ45e8vq5E6cV0t2KWb2z4Q52qQrrn3vsmE4Kn96/8yet3Tj7Ydbg5vHmjbXuiV+8uP18J3pMgd9eFmtlBHcnhuJspNG1M0Fcu9STAm69+vhoeLA1ASzL2gpA7abZ3lZYucbWKcpBtJnw3b31eAjaLFJoHQfwzH/tPtwSTxXGbh//RFy6EM77953a97SzgMAQOV6/4Pys410z5fq7b9meX23r53KenzY+bkQW/69J7/srs3OTjP7x5fvmPbT3/4/TvgUFHTI5eOOo6qjETuTKvQ1D0UPLFenvy1KKSZLi8Wl7HR49/fLj3rz2x9wp44tatZ9iUwT9Yk/rRSmJPesR+0x4bvi3ipz7H1+H1bxn2N33Qc07F7pMLAOeQjns7V8i+RLC3//98N+AYGLtcSJOIpnt9mOP11IcL37Hz0mUID5089a2funr9a/xgbQ92uYZ6+2Z5fPc3JdpgWnVcQqSK6GB3ugXoq8jdp0uPXAecXd4ZWk14o14MP9d2bwv1qob/f78Od+llSZD8a3fRELXrgwG9cJCPU1Eg0oBedZtOBnhYFNTUPDU9ubdbnbj29DZt7JKHD5z9seVDFzfPPTg9f+mlH4ZYVYHe8kMjVmI20h7hyJdQcJVj0lypU56+b7EsDBXAh859jP/gdSeO3Ud/fnP/Qq/LSYgtxCqlMT7QN7udw689iINtzj8NC1aPbo4hURiYf+jmp+vTuYnoKcdaTv7HbkFWPLcXQaykYUV6E/OGt/Uk0u1Y7LzyjSNbDx49fAbxlccek0NM0KzXBJCrjIVDrf2YHLAUTKtuhzt2aSTrJRE8S7Iyd82Z1JdNf6CiuqC1K1QZMxwpWEqGxghRJe/G9ROhTB30cASW1ijF0Sg6qDL+lvIoZcqeU4Bf+cvylIT1hEu5wvqScG1L/5KPEGGgmHllGLIjC02MpK2CLFwrNU8SPvTQ5sT98IXLN5/RRKxeL0OoUcZ+MHyNXGSZULgA5PZXHJlYdYTGRbrJFL2dTYpiVguD9BB7kUjSIgEcDUpXuEFWJbMy1fIok1DJLeJzhyUPq+vWTuXWPbdoVLSgU50e8vJOdZCJiTTHPZbO8y34JKm2Ma0s/fxmTlvbo5udfUxjSUtleVjaTNQtRoaMVHcG7nQW30gqW06p8jxPhAiT9Ck2u3gPGYVlj7h/XHqXJsYQM7+x6qyVmoOqGRQCzttAlLA0oWA55AqxNAi8oMOHdm9+nS0qZrEMPYUUa4nbyoUu5HMxndbxTxaVkVS0XPaJsrF/yD2Nqiv0vrZ0+Nrgrsl+20pg29kVmGLf4VZVb5EUJUzY+y7kLkww0vSKZ2g7a3BzhvY6MKF7j5myxE9nL5e7iXxJWgVQqD8zG4WD56+ZZ4Mx2qQ3e4QlAO+FIUgP/Gy7NDwKulw+0+A2yCZA4x94y72WrCQSG6Jlk8EUareShtWhoOojM1vyY1ABh9vw70SJuDZDR8Ahk5FvSlK/gpEt+CHOteCPKWgPNOrR2+ONyb16ddW2vBLFXpewEFua6TzERgTK7MmGwFRnI6hgCN06muV5sGRfXQJwsKsXzoqJQJytSrlLST7PTz3GQ6V60jRVU1Ux7H/IKKtkhW3lAyXEErZrWWna0ZepRRWKV8Ja0Layi9Sq11FxNPWbxgkbLwGMWaS2+chW6jT0gTkcou948qBG8ZOZZZfGHytB5uTWZYN+VDHkfRj88abJ0h68G6oNAACNTXESFCSbBPPynZB0OE6wl4Z3Lg1FcgCapKIiBhd0aMC3ayWD82hUeBLJ/opso806VPoAdEx1DTk0TOnQWUwxmiGNXNksAYp2Y6MDSskyfQLqaEiaDOQhMboGBY2Lj5IDL51VQybt779J5noc68D/Hx4/fJLckAIesxAKWaxE70iDm9Slmfn/t1W+HJ0lJgIVA6D5sw5M5A8WLCgOO+/x6URZpuaJRWbyMxMrudoWoGbVCd/aBX/nbKQQTbAma5YW5gsX+emWcz21GQoW21m4fcXFUPk0cGTHDmRJsDqk1IRYVexI3JKqVbJhALO/+/LXUOSFps0EBaSIKKM2mIKuoHXc9qFqRdHc8SIwFWqF3TQnOZEHyuo7aa95kGGBiiel+0zJcRnmMtQ+Z/bUcr2DZEgRHY1nWSgVNhF83CqNQI82sPTQ4j0fABaqusjORkJtdhTNje528n72ohxSw+2IIqQyBBH7Ft2Jt4PkOkYNHOb73nf8v0WpBVQFA6bKYp5CdLO0TlDkMvFNyEtJMwPN5vUXKfiQt3SOMFcDIcPFQbJQVMwQ5XsrZqyoWia0XEAw49A4oEfb+yRaHF0tSAQa0iFKBJOig9O+BMY+VNsQ+lhtw0S7Ttn23TyEddjIUhsYah9xR7mQp5iC5R1rLUiiTTyyOvKsRyGt5QrNowciIwhU69SULKnEV251KAmojConxFkb38UM2fjF6CNfKKBuG87oE+ToGMUqO6xaFyzqBmpwwTGnkB0zESuAPrlRXZsXQTk/QUcmNIB0BhcWMM46ZR/wF0upp4aMgTJxdIIzt7v0MyqSHEOOVrGQbASPChR5TiCNwZINj5ygwgVQbzudlnFRiXQs4vSNASxpUh6Aqg1TUHSV8RSyznEtIBWMpYvaACSt5RSsgCPPjYrpcqIai9bU2p2WAixvSDa4nei0dnefEGIih35ldjvd3H0IDXWrURqKUPCK62ggFRjsU7GjbtVHh6PIaCtkG3CjEaNk3xXsoYA1xYAcDPOndYDC4oIqy5SwpWeACJ5OqwPrNHju0VnaAohup+5Mc1uksU6sD42DOkCCCDm/9SYv+Jb85P4ufsGjwbtcvI9+0uclj7kr4gfhY0YwyFHqguPGVLYhGkh5bkJJFUsyTOtjtYFdScHI2va3BMoiQbQ0N3UZ8nqnGhSLORlRocgfjyFKfOgglS0ylwVQl+EPPsxuAjbT9W3fp7z3fcZOUFmICgnsGSQX7w+sQZ7/66Mko1zQ3RGKEGaQ8/BFTT1LF+WlimZ9lhwxES7quZYZ7m4FtOSRlPw8rTd+iC2IdNRZXKgJ1WoyJBsaa6aU1gV6JQcQ1ljwhzhxQ4660UKOwbE/ZEH3aDHGRjJFmfsboZJz76T9ofuw8u6jJMIq6ph/sJhwcDMLsTpkrNo44wuWrCCj4heHURAgOEUm2/hRuot6lMimPdSlVgoDUQkJFd0drFmF5Sn0eXA88x/dOnl7jy3bjq5xaLzwTVd6IKIiO9FWbiv59uu5WtvEOBeMaav3R0S1Puzkj89n5VruQQ36Tuv51sXvhJwcx+u/uFaDqYxaPVzdJv2go4EbBs2wbId47QTplMVfC4+5LFNhM0RLOzkTnH/Tv5Ati+9Df8YwiQC0uxwYa7xipsKRJgeo2/xem7smmc7KBpPH3URqO2s/zhn9nF1rU+6FZQW1mnScinzXcZo0ogBIW0cqZP1JeQmOFCqzBUlGl2iMvN1Ahif22rakSnGTp2u+QVBuiSoB+XGnHRGVPiSVTko74Q/bTeTHk6xIDRpXyTM/3xGc/yhXW2y2tdRRdbZvxVMnfiwss4ddRWJ89R+gCrnbcNqTsMdvyxvBMQCdcJg94n6Y45H4GiSj3vr/ftpSWUDAWZngv/gxrWs5wPDRZG8YwYkbMPI3Z1M2+OC5yHPV6WO+DpsC21JlJX+e96608oWPamNBlI6UCr9KKW82lkIji1bFd1l90pqbuVxoTrMVh9JG1k5lPhpTY9kyzgkDgsPd2+//djIa8/G/+5HPPO3zhoKkkCv1bHUn0LObh3iR61i1aqA3XaK5LdZ7kl5UBkGFqd9pDiDv9hsnovCG0Vc59JXag/j9T9GhRUIn6vmlyoFClegbhb5OG3UJlB0zr/cXcCSiaDR11t/59LPesg3oGeCjRTDST/5z7Xqd+4v/tNjcsTi+Y0oBx5N7R9/IoaTpbkNW8E/6w489p8ohLBIDzFACbpw2EQjgCJtqRFRWYJQ3IIOverP9xgnuwtpO33JHs0xphlvKs5TXsVrguqpm8MImzGiZcpNX1Ieu37Zn39stERawBFzQMoSd+foM9H0rCd4c5wv5w5/mwgs7rDL3H6oQNidOd6EJ+MR+n/be1DdNrq+sm4bdopiqya0DBpR0HaQuTy80LWwePcREdRerkDCf/NKNY6+/Ca5g4Teu6mOqGJ4q+322fr+eedhtyFsn77Eqfbn917FZq7277CjJXO1e/ZzCAvIDd3K3I3FLl1JKhx/u0rpN1Vve5liBNL7+9mt/733P/amtNPf+Vb6pT1xN6cSDcmh58enHKpFdqwK0QlwfYqhj7kT2bcxMOqrvgHff+JROLwbeINKR9MrbIqH4r966KMFTq/1QNfW9Z177gzIWP48sw84vPIf43IMB41Nntznllx6MEZ67LyBcfPYmzAlWsMi0BpiEsMZpDCuaZFjBhGhNTYJlSjBdhHqOeAgLpCXOAx6uts+PKnL+eIed5sSxDJWrsxCns50Jn3+3BwB70zrjrF9vc5wG7HAS87IVmSelPqXl/nIC82aXedvL/yGxwix/2861jwHhO+7aI+x2e0g7adnS7iHExeFmc+zW2TvvLgqD2xQHjp0a/zoBN44GgfJ/mZ46/vgonYqXjS1QuBkWr/96wh4qij/OtShiajctqyerz3L/+Vvublerzb/5vnOXf7lfPtNMQtg7z7KK/OpT2N/4qnyHuz74La4HpCPB1ENn2UKBRn/2zs3vE9IokW00wrtd3mJrNuGN9pwjvdiaRcr2jL53UsivuBCA7n2W//c9z2HGV/CydvaSR8sVQQpZ5EP5zvzgp5pxO8rYpWEho4r/hDwTbZRvYmFSrkyCUShOEstNGKFSrZ2q/UkpbN7zWyMECXz4xX0EzlSrm3qn7Q6PVXC4s79//Vis3vK6pMKXuuur5eLUtcVyO5H9cbmUu3ZtE0Js6joGPLZ360j5Eoy3d98zdvAP0n2qfW5056XYtaGqOxdWWT2PNatj6mk9nc3e+y+e/MOT1eK+jCbFlOZD7Ea7PUDJpVGYnoZoi+fSxozfe5xgee0z/Jdf/br9j9DAtuSL1td0dIj98uS4W/kOQ0CS9bV0qtK7fFEbDgYDL4+SJloaeS2rRg0rSqaus2mVlOfYJ+PQaNiXNZu5g5blyJ3A4E1o2ejiISnkrlJN24wry5GM/OQnjZOkB0m+9A9/1B02aJVJibdltiQbU3pucP9fr31tIdn2UNf1NiVpit4MEuH3qa/u1POdxWLSBNyP560qtqNYsLNEsMmSmttT8gFXQcOrB8cd1o7HhaJT8/db/gu7fUIPBYhPlhyfSxyYnA54dieKZoT3v3QDYHHq1fwJvvjHfyQRWH0mfNV0w3XAXtJBTMrzWiz2t/4rUEtpAPjpYzdX0Jw/bX3kLKnkrIlJQtLOclBhF3cokIOMQzSRDkGDiY/FhcU92FJVqPk+mCnaKhdyfjsTCeXKkPZuh2Kb+8fZr01RwUSLRxB/Nzgtt+TRSGdcH/u9pfYsjFE7nhaomJtPArwgfejJLn0PfDhnnN1x74MPnkg31x3HQR6XAM9P0lvIAVpATzfnvapDY5JpIjEo60EHDxzRqRV2bWcgTyZzC07h9ui9VdF0KqRtT7bTXmaSIa8NscVhxr/Ft6EX9ijC+578oryQFd/nyexmebW/1k5qBGxcX4fLNTuI8NhP/h9ly/sn1/Z2sP/eV1u+a5/5fF1XCvyD1nqmYSxGxALEUh5q8NxxnY6mTENGkDeacicyEAWceaukTKxlMSOZsrNzM8eaaTAwBnk5PkwPy9niFSB4VpWfva0NcMcVaZbJ8CCKU5m3tcTe2IidWLwbfpiOd2ug3129pxaTINMnQ9st/Pt+kr4jZAtg5dvxdHNXIUlZo9AOXQoC0al17/d/yo93JylbfBOtZTgAcq1dGMzUHQqAwBoVYAygYHDcrERPAYTKhID7Z/n7X/i8dpQrmf5Opje9ErBJ+0F7yn4jGVbkrrf/0tGUz994+NXicECRA+XKVKOKryCbsFmGfVAHstH/ss3tPV0ulzkpOjdYRlMykiTF+Ee3zGKwDAKsBPORW9YyVJhYjAieBWNuH721LmofxCTksZba8UjyvW8eJ+p7qGJmY01I2vRtO2TDsbyVPI7IJ9u1DDRarFtkWWMf8lBLfyq/RZvdEW2c/XRz3qGHZBQM030EF+yKY1P7VnPWlvZdFqx9cLqK3WwYCHaByKsJ04zhCK9XXNXG17AuvQMH6M1/ordfxPRIOJnsa4UVsqF3Vv2x0e3nguzcW34VBsMOAXzw4YeK+Qk92Qn5TRlHjeIRQe7A5h5645mGDHh0ZRWaWIos1CYPUnkcouMEHVkbeCIjHlk3TRmZIDbiBQU/gnkqwlEsshJRbUmFYneHUpJq+//Edm1Xs8Xq1nGYrkMeftrPbL9Tfro2hMZHkM/Ud2IBMI5iM0KJFyd/7ZCRJmzR1uhATY4JJT6Rijk6lOm3883ttvP8xHPDNPPCU+OS4Qlypm99TBVUcbe5IWOEGKqNouIePPaY9guzSA8SYktTuUDTxUOf1Bp83hxIGfWbj77CcPYg7DCynpnc44b7ZFVv3EAVg9jqjqYCDu6ctAKNBoy5VT55lGoII0MKDbBIR6QPubVjnbtyz3qZ5upMF91d5R5In37gIQdqcrSAEPElFlhqRDfO6nerOrn97138a2hD+PJbL/Lt308n5K88dfGtAO/Ivwt04yRwpLT8q2eau4b8eqfslEY3Hfn56nXFr3Z0Fk8wJZ1sKMtmGJtQcYZgHlg3Mj81e3kAX/c0JtrRyCnfeV36EHEX+LTNNfD0YCoL9f1p/YrPykc9vGMrEUYtxNRIRXz+175N2vXznI/dkFLrN94rYQty7q0DOaBBPtyME0a6eLQGKLxrgAHwiK4dvN11Upw6Jcoe6HZjUjlZBDp6PKUw9D/HONbSLw0FDGvf7a77/rjI4aBE02JwCaX8xRPrLZ+3vvcqveZXYCuiCYR1Xnbn+e/85nsAvu+ZcP+HID/1XVcclQAX9k74rol2jn3jnw2Kv9GvzfGN5hDoqihptlSCem+eyEO8N5ZIV+HI+RWSHhtZxINcwNPXMfdBhxma5XFsyX8n7tIhzFeBLFA4ZzhXP0+n7v+MDSy5duhygynXBTdOsNNvQrjzRQoabOZA0EBY3Ov8kRf5MqXJ7k5NJROFhX1bsZzlbHHrlUaPJD7t8Zbfb0YjQRjIuJlGwdEjVujORGhrfXszixdhMectDbuulVl8ThstKvZmkhjQbbfqeMu9xHKZgEEhMPDoN++nqIeM82f0Au7tRcx9om6LMVYxxr+2FBzIWz4Br3/TL9btI394Fmm/OrX+3PxVhC+97xPwPRe+Cg8/8Nvh1R+7Q9t3nArx5LFzl24dIpy8zyTQefrmnFOiJy7s8XO4OjwNkE9RbqYzYSiQlTvB5DX6U995iV8ApjDQUleFGx/utst+XlXfpuXDQ5f7v/ScSs1sqIz3pvo5Gd9KwiWrZsN5aS/v5SWExeQqlgbRveEZIDj5qk8ZooKQPRKAvTmo+f4ea5eRquqRL/Dr8+UHU7+CCuLxU89errfNeaCbLIapJvR4dUem1X1ntjqrj/KqVZul4K5iPVHuzmGrj1AVhEEU06EeExIDLoWVI0MF1FQxgOf+eZgdP7HbvPYVXJQHRjjxB6sPXwzM4YTjO7z9QNVtZNZdh2jID06MyVCtVzKtYxWXAkCEHUD52Fn+GLPjFy4eGeIdQfvKPvZT2yXi3vTnEsFD/2Hb/8vHLsfpmQUCffkroTr/4Fvu+PLXKMDDj1x+4ca+8AiAukT0+C+cmh4P4ca/8yz7W6oQf7DXHsVk01PG+bHrtj5mG5K/80FgyvYX28AO9OfvfUNq2/zJC3kIjLVPVnVbbFQWS4jPvSIu5jf7nB7am+SwvfWVM2eePdi75+qlN72miRmf+PiPvg2q6r9/9uZ0Fg83nNO1t9Olvr314J0QwoUXZSB4/Du//LXLf/58Fas3PKCOOh574/7feu7qn51Kt9pq0i/obTnn9IEZpi7Dlu7dvXh103TPv7I9OUk55OuffeQhGdEZByzalDDETnGQxaqgRWqI6vrvbVeIfZYWWzfr9XXXgUbqJ7mPddb+mI992Khf8T8VhbRZ39S77cx5jVtmGIaUJ1VSbk5F6nyvWBYsGv5kVWzo+JNUyfUBsVM20b2TBeByeyGrZfHUzSRt9ZQVuXY6vpgqhHD3/OZq07v6l+LBDtariPCZN2dr5SSNhhKGBOGxfbs+4lmkEB75qiiNz16Wu33X2c+xVhKSJMmYkmeoplXnZCdLXi9mj+zcWAPNjqdnLvEfnXvg1uP8bx596+Mf5cdur8lriZWnDLM6YF3BiyrK1kPpQy996mH+oJ87dY9et457QnvnT/aPHQoZr15c5293bD9orpo7ji+d0ndm/6Rpnl0Q16MlNkk0bA/Jttek/ZZKJbosph7SSctWzkNoGc/G9V5u+/l8LQ+EgQKELDrta0ENJuWoMn8QhVCmz1ly7EwVxcQpFYVU/JFnwxS14UqTTgf1QSmwKevnpKhn0Uw0mMNloankwicREQNR3be1ol6ywV10Gd5OIQWx1ojsO2SbgedOiUaWWIWObsyOxfdoJDlgMZJZ0z+HIrkkvBStFY8p51f0uT99U2XRJ26AHOXufEFXjkVSzWVv3frFoVbfbCXiB6pu1TK23NHKJ9mee+YgabxNq3STxijcvZ3PdKNRTg+6Cp7PFa35l2udIScTxSeVfOCsUdmXGfvRyWl+YMuG+aznPZra/KinKCiNqks6AVCngv18YP43IOR4FKCiWczaITC4q8d883alJpDcZYu3qTXRI1PJ3pH2SjXXkOy+t2aCOiITR61lXd38wG5UJhP+1tZ92trhp0JngGk6Xj3KwZAsWgU3yWugxngUeFY0qbPFJoYAsW5COmitKo5FraOplxqgAGxYVUXOyFzOpMxKzRkaa6gyMTlG2tWu5kFAZuukEM06sM0RaN27j9NLdi36skcmbrREj9GKOcUC8rlcvtu00edJyIxg+iBDyit5Sq/b5FSGrs/YmZQ3214YK7GJ8bFVrkNVqdzIOQdZU8CpmaiSxemWvj0kC3dT+yaJAkwgoEZ9rYKm+FgCkn1fhMmCNY09yOPJ3yuqpD1b1K9HyykqhLB1HXcdNFujtSNHtFFgJRCADKZOVT8UCHWLXLpmGWqqDwmk8UIoB/wQMTY19ged5QLHEh4n/8lWAe09Q6EteMqj8CeCZ3yWQFZpJiRFJUO94IDG3G3Nj8DIkrqCvE6WhFVmEvoAeEYRdAJDZbeCh0roCM8cXk2lR4ecy+xOjHdaBaA9VwTNqSn0qz5v0yjwhS+SKvBZzixPVgily2OZFPoy8XPhKUslhiJnX2zJWaKeGpn0bK2ZXj6FV6G1vNmTWSRelKW3oUAZX/2LQApNGR4Z5qcSPMi13ZZkBzV9vnhxD0MmG5Voh+ANjnJxfFwU1d1t4aG8DPLgrO/BN1xTlpbwaTkXqQfSNKbBe8lDTESwbkLwPoSNoCoOsMg8PefHJSRxBgXGFVvohT6K0PTuEtHuDiaHoblPHkxJrl0jo+AZrWjo7qAfd63/VU/mkPu+S7nMtBVMW5LsSxi0pTceCYxXmjMNuG4dBGYc/tHw9/0VGLcPbHRQuhi1cm+MX2sJwULNsjRpH2kFZcv0un9jSSTNlkNWktV8OJFHaVihAAgPd+iI8gCqw2mT+1Tb4KtmESsvcwfaUpmvdT9dz7Sufe68PF7hymltR1w9ra2tZ16hH/PrD+pzceG+nleDfLinu9CNY1oHXL1zy32+6spJ6YKxBkc+ZugHEAj/Qczl4FTwpvxfbpzSz3P9BIwCijTaSsD+NZU5hLYVnQ+iI5QwXWFI3TzlQcHG/2C+0UDFycYEBYY1Ue48QN3qJ8m1/jyruVAXwnbSC66v5AqaZ8fRJFdOayvi4jn9uM+9QtvuF89qv+n6GSlY+PqqrzBWXDKE6ydonFYCO8ueB5HV3Rd0mQ8acQIlKsZ6ffyiyHHpf5XVBH/sDblr+wxfOpWUi/XFdsvntvBDjPgnovdOJ3vTlP78IzuzxXRSX5VOPEJ3WrR4+GITQj0J4c//YYhVheH7/xHPOCj/za0+6JN/qCXP3/kdMQvmd/2MrvP/ywtScYZz+9qonP6G1Dvh/V8QVEZ+4+9qkfaKT1eT2byJD2VJlz557untCmE+ec3Ps+Ka6JF/Bjl1Xf/T99zYOX4W4Jn/WRYh+i9P8lt0eOXgxLxqJ7S+SKfYYdSe2kXv8JoT+gTvb9vZ3jHmPqxn8w7TNuFyqYLUrm0En9LcnT+73jsx7XvBy+ZtL6tpnu4pqmkdNIh0fSuJmP2k4TDqddXUTcTDQ5EH08m71YH6xJd5kJ3xjsvKLj/+jPjt8n0vKqb1/kOtz05fFQAeveER3UKff6FP221Kr2AQY8DFBKjbxBDv+PaKUYT5s7ssMqJMHwixifUdk9oGHPOlHHiqTaUwGzG8UHWwI4VpXEpOOsYz67rrc8Ueaq3vOjEI9Xdc6uo8q3BG6kDo9rWOX3St/MZqKszn/Ptv0574r6zVBjH7D9Qi9rHv0ov+O9+vipHf+x7tVn7i67qOn/h+vR+Pv6HjqXv91Cu1A/sHb9U35+PXm9gEvLb4SrMX4bA791491/2b97L/J8d/vD253P+u3WvP/oR+n+fu5O1u/nP3hNli0nV469nvbmPIk2O7qWMtUZyHxG2ScL3l5TI0YYVE1ayJM0w9dZutKPUp9d1Cl5dnP9H8J9erDcU2Io0kijRMk44Mhu3QLIqYUHzwCLfpnGgcim5ALqKXpTbR4EEbYpoprMJkm+dUupnj/CsmPV3ddYXzPG/kxoPOK1UfojoJ+VE6DQzJlWDpcm2dV2hl/YksUNuroBPHGnGgurYTmEwjhUm2CYvFFEY9DUglYOMDUwuJ5DyLzMZEPCYqIpWScOtEptNg2LvCOeD97LPfqpf+T98sY1wKAxYY4q8fnHq3rsc4Pww0mvaJrzLG1FeR3WmZ+Rx9VXU5Rm6nSOZGBdiBCcxCQQc4ixjWU24RNWuY9HqjxpA0MnroQCexiAYKVa0UOlJmnhvvizmHlAvn7lqUEMISiOG81JHtmjxbl7/RdlvP3KFY6koXARDBcuFDgN1uA+UTsg5EoxOkTghy/JUv3fAEP7NzWb/joRQGcT4VEk3a2o3P5qSoJ0IxlKNDHkU90djrYQNmmxdbejWU6Df1y6sGhVd/EieRjdrJJSjMFABDe0qHIkLJFlKJoNK2sgb5qgiC0wdYORslf8Bzeq1xncXnH6qAm00VYoO43YYwtET87KaF4mHDEn3xsxIWjKHZEKjEZTukWd8ybgE2TvrN6BG14HaOZD0fmxWp9SH7XFELarXRgIXaW8/Kvn+gZDYRsvzG4BEb6urd5LkPwY5tNyN03EwH471pwVIynf4UKj7D9AeWeLjWhW2+G1k/jF3SL5HMElM3+hFJ3eAKZ4hxBB5RVXsy46A+loJoZY4ilgfBnxO3QiYcpSJrwEuvvY/s11FGzuigdwsCIN13O8+ikhMpU/sTqB87BPMIWy4q64q6VQwNe62XTJeMkfyDBTlBKbtio2c713xmsuQYB1RmP4vKRdA4iEDk6C6FlmHyypvlxFkP/WUQCcZJhjp5a1L/0xkeI49nVgs498CjUjmxKHCN7i3LFsyKVJiVBbaG4DwCpE76ZHK2SRYT3mCsGQFzoMYq2EpUDjXzwHk39jZkyIYlkZ9OiaWBVc881bM0BUsc1hGTs+7IgahqNSKHdWgAKT9rkq0iFHmGBKuzK4g1PpskhVGD8kZnk4d48LNuWTIu7nU5ZWJ3zwk9ZJEfRbUL7o7i+88oiiYitJsQcscxWmoCDAY8DaVdSINGzpNHDRmMkIvZz3A6XFfyHe30q2UcKT3cFmxYHTMxqvWQYhrrqt3FcYSiRx5Ybyk6GQ2WC+MYVqYBDg/Ayc3KY9D5YEk5FflO6QUHlFZh3rrrWQvbioHNvQexQUnEdpeZ0P2zpswI4EesPsFNc5oYoz2trAEDA4nTH2rH48tf5iZ2iBooIStuqtktlXUCEwK/bxYRXHh0JoIJ0lq07BrS81OSNBKjMoNCQ9QZXEe2LGd+krHvOKOBH5oYsQ+hQsuKCQQ7rbSS52u//takP2K0gaL70sel3lYEuU6uzR7dwnEdGMwiqLsXFa0V3C5OOTrNj9higNG+YPQGpTB5FbkVMqL8OrVZ+vfkVDuMtJrq83TltDkIgz56EhqoQgUpNPuJtE7DlTv0n187aboYNP59ECwFfufHJQ4jPPSUhDTER54wHczRJFJ892/pT/qO39FP+a4PCUIcfuRXtXvx3l+vNApW32xmhdCxGdD5z0qYEbzp88LMS6/6qvamv+1P/DIF4dF6S4Dwmz4T8hs+Lyl4ZFnZ3CylIiwzLsqMZzXcReYL0IcAHCbn1UAGOL4vI+Sq7Q/2bxDibD4jomoyB6CDTUcZ+tR56HVQhkHNqZvLijS9jD/RbPf0vx3wNq85Tik0zcnJRPHRdcS2o91FBV94HMYFvhQQoUNvieAg2yanzHptugmT2x4AJFwErOoYnnpcOe5nrzIYMwDeHas6YqiuRk4giWw95F8HlzZ5s+7zPfv6CJ68hlN+qk/QlwkejRfru8Obvi+l9o/fmvrU9v2f3UtffD5Ub4bvyF/8eKKH79iTV2K+e2zFlP8zT79bF8+//656MqkQf/ln9Fz8S29b5kSh/vh//KGnebp2eg9kEPCVy0DLFvDUT+jP/itvltwu/Og3k8zZn/7P+cf6yFcW1SrVzWT+qS/9Fl+Pv/vIXZ98NNNn3g7w62l9s8fcT08x33F1K9XYHz/Z9QftrKtPtV2aALxwLF4/TCHt3tWt06S+dp3HU69Rp97198G/ume7c6WZHv8HpwLi9j3cEuq4M5lD33Dv8Et1TlwY8Ug9cQv51C6m9fZgyeyBs3v8GK1efJKxcs0kCokTo8amKZrje97Y8wix624c24q2KTUJJvswaVp4Q/izo+m9FGM7NCER4Bt4wxwIi8MKsF6W9O+BuwujuG7LGBk5HAQTdXManPymp9Qr/5IPNvs/8iqAL3zg3ENvTJ/9prtzEh6E6H2uP3m+7771gPCuzwZ88i+elRdwWdVzfqAuXbBzab2RVKJ4z9P+U5EkGYTLx+7n7X4x1Q93/SXFHs2X2q88c0kXzlNXZbhQnXuBoQKvXW2hofVd29WN6s4niYbtmdf5cKEOLaV7uQ91cFBjB6cXQIe3VtUdu4k2L3wuv+Hc9nN79fXtwV/IIfXbTzd1Vz9EASfN/p++5tXw5UVz9fwxcXawFEDEUBXD0hZr2fAZAQlR9wvx+VuIh2DFtRkXLnJCbVfH3m4ZV/B+Yv+tb7pLMytFFBFSQH4GKj1MPjL/zBEIcAzdUdfvGD5926/NsAWcXi+pqDolZMZct+YS5y244cSSENSuqxU79ehBbdZ0TJPbv0s/NWyRrEYt39f1AmA5G7MowhAbLMYkmcvIBqyPYWh0YrKJ5Yfhy7hYW9mW0Trxgx9fOWj8t9vZAAiccgpCSI7sssNZgWDi2IPIM/tLL7zBUQMY1PUjl4QFFNv21j38QbaLMt1R77Yln2AocDC9N5Ih5wV7GHJ7tNJTYmyoutJjsGooTVUFlFm8w9HI4s3TnDbIW/QkT/mV0GyimYqcq4AaIVTNaEnoe/vjurpjfajfLmseg+K/ygPEx4qpBHaNSmuAvHJyhEkCOH+36Af09za77kPgxsKWG40t3/9GIfElx0SzlfTSzyUxC1KfrLiOtaKnVpOhDBJll36OTmOgfXJtBy1BvmYSMZbX17ONpsPJFdZ4lWhFM3iGZUE7WZ5SMUJpbozku1Ur/qiNCKAqdcvX8jU3JvzRl5G8xUHmfzQXAu/TlWMPufGv8zDpv5poUjIBZA652jWR8QYIp4FoSYBKtYevv/DvHn3bCraHHJpH5QdASN1sp/zdmnr7bx1WZ4QUmzSow8xQg3mBr93UyHlFWhAAbpEhi5Tzm2iab8tb18Q4LX44jGGlqeVK4+VRObi0CDwaDnFmR1kyY5lT8mAztbcz6LpW6WMlZnhy0TmQy2jV36YqBxl9BKpkYdGfQKeFiv5BG8kGSSYrCGsMnlUfmdTCP+iE/36rTCq1k4lYEDgIBtLG8U4BOeAWlH6BspKRArD0JB5rOdgG6QDZPJT7Bb3AfRSjKVRu+TyitGWxPM8d1iwBYi0S4O+9/WXg36MFwe2/bkanGzS5L7/bQX1ufUuuiNgjfUIk6CTzB87V2KPoRZWw48qhfzoMZVsUf7m//HtXc7jj+37Z34UAjmKLLDxbbJCmyyP+2ZKAxStCqBXGFl86VyTXKsziigqR1nM9aK0X+l5uGj1brRbaY+ij1oO3dvjfLveczMUnHJXx6FuhDAUYTNK6TQVTN5XGoChDJKdQNDNKb1R5H6AzFTnxjDtgGjWjLjU73XHkq1PT0Xk2Sqk1ZLIKmiRBokrZBpDaYSCj2iGwaqeylE70RIRvXNzRkVpu/DvTiVEsrWlr6wbinceDLasW46N0VnkjWR1cy6wql2M5f+oHbnA5rlsdc5/qUz/Ar8u/PtgFONz50Zxv0i9drBlJLotKjGd/nAD+6Ys5nP/r/98/+68/I/G9oe/4VIEwb2YxUL9cTLjXuz2ML/hR13prb7yPb098/uKsAtiu775/yzPf6qUrE3bhb3Z2goUKyaVPL7avRvjy7BwHtIRLLJg8c2+ijq7eYIU7LjkEMZ/rIMb6awzR2znO4YpXbvCgq4W6iak/JX3Qb1nnarr4HRb/poc3OeUrt/j67zB5HC9eryhvlu9f5xxmX2CSettJd3Mh9+11a4r1tGkp1SzxWj4xwurjOe71xvrhzTqH2Xq7zpCe5wv+6E5LYd7mFsLsD55rtpO7Azy1mePBcgcOjs1peR0fPNMQ4BGclTvNhnNuxqOmBrirv4zfYGFQwCE8YGRAzf5E1TWmLI3Er0i2tW5jGSX6LNx5THqFxnjhFler96pB2vAtPwYH18iQ9JKTY80HmMDtky8mox+2EcNkUa03KafJ4vZTMclxGXJ/Y8X8y/nJpg4EW+oP2g4gTnaTIrBCry2j+LWvRHroPp3Fbbue6mPHa8rtwVrsqTwUDdWUF9h+3fchzid82w5vbRGbKWxTqOtGCoDFfALd+oacQeZNpH7/gOO+53Ou9m/cWGdqdu6rK+zaA23kcIZXLcAA3JnW3DVogFqA6XRn9glBuYjT5/VXNizTTNNZzWKlVFGoH4g15i/1U6ANwoSge+7yptk8n/tX767zYrMPx2bLvDjd/+mJV4kFJgKMqQuDfNwqf5UqW2fyfHvlGy0XEXUvaKUHy5Aaeekx91pWWvSy9yflGmtN0weLW+YQCbFbZU0IFOGNxChUNgIKlrbkUi0hZJHPRqBYq/ypGDBpQOVMU8ICoSDgufxiPXQdUtuLZk4hcBx5vu2rijreU7loC7KbEYeN9lwXili2rlKrtYGYTmKiRh58hdUGq0/KBM3yoVyrM2KSDS9VTgoDLvGsPulkDMv95w6zyBwwTC68cBAwVmJNVkauUV6CiaHMs6dc1TDQz1Ku4JOnT77wej12On3WDmb+T60XPBTM97SXv9GO4bffCj+nWRTlER6xMOGRSoPEDq/B1fqt1Uhv4xRkL5fFXvEE16InrcVcUHowhNODckyVKmvTXutzKw7dusJMYR5fkoE1b1o5lQqVXLlckF+irMyiHpYHpwKzX27rmPuKclPJ4TGJf7MHMfrac9nnWPHH5lhpPlvkhBWfySJbEkygywL+kvjmpD+bLUCYnK5Mxknb6+vauFfo0Y/6oMskK/uDblI5KwOUzB/gVV+5cv6+pzRWDk1SPIwzVa3rLAf9SvdtL9I3WP2H2x8K1LzkdJr4z8gp5EPqwR5UaOy6QISCrc0J/Jw7Fo5bsV18Ww5QJJfpuaCOhgREy/7UvpSMFcyiJaGxPvEBLAEUqliVMHGb+XCHuFc4t6JS1bYqJY2AdEGjwTgkvJeZEi+ABoMoqEs+5AhbNsqQ1bAipm4gG2Rxr0Qt5p7KWuh8TE7thitf1Xzi6fFIUJJ66kuwgROEFbSmAcacRfX6W88D3H3i82FwedI35KaU6c9Dh5fo5QWhAO38/itNzaekgKVH47i4nAeuENHRZ8kCuUz83faNKQ5VkuHANtP08vLrjBXzjcc8eptBw339mSm5cnxLuroZdrxNOzG9qYnPs8oilYgvfme14CIwjMocEDIE0hg6XXeLyFXTZEXGEuw5NOSsoGU16tDXV8e1mPORf9KqZyqBVEQpRUuU1aVKFr7e5T2oaYEycRsoa1mj7R0mi4aTwBP3M8Ld5B51DPD5S/yFzr2RJWOab5hIjtViLA7qNmCWCj/H8ip87RqNl/Fy+4tsGBIntmlqb0QcZ4oaJTWhj5kd4SYEQhqEDh0HMPNtyU1vfTgYN5N1dhQc/k9l4aAABVzsSR4W/0dF5aTS62rL4Tb6T7ereSdvvitzbfqLyprCgS7GMkdm6QSFouu5HT0mAmy3Vja1ap85bNPGqoYfICi98VGXdWB180e2MAql8aqARbApsSzNWIDHcpKuK2tHEqU2yA0rSfWlsc9uWEXLUIZixyUf8egCGaBEo4siTXtd6BNAHZvikdfWYq79nXOCC453epdsozNN7AHQ/9dpRJmOZOJeOrXgn3N1E3p0EE9BOaoOQVPmY+GJmovsCPXNVDZp6BCTlkDsszjdt2QLSd1c63GMh9WtlFwporKCjOa8cqLNSO4Po1LnaCeFWe1mHSmJq1Kp6VQWg2YZa4YtKYxc9R8FmeKeH9MaDN1rn/sThKljRnh5WiWXDYTBbs4ghGQ3OqHdZfIoY0+RJCz5jkipSbIuBX9AVH0fiMZJdaygGe8UR/3sL+8nHCEylo1+lJSTNw9shD13cvpsBTCteBAndloocT0S50BiwjGaiKhZ+hTcG2KTTI6mg+ifnq8LOx2owsMDzy4lWCygV6OWvlwpCQtGPGWk2wg4yqTO4GhRolj5U12Cbw1fMnS00XO7cahRQyH2mx9HlJ7iRUOIuj9IHDEZNl09GuCQdNTeWZZgB/7iXTestNMa+pzA0jNUbSOi9MsXoGP9uRzUc2+yqD7l14lI/OIX+fylB21xQEVm7ifRbeV89/Eh+OSIjPTI7Qd4BVWY2K/I0zDTn6DTmrnzErvErDmpoSRqTiM8BL2uAju6cEu//N69scLnVrwBIZrh3eEm6lvIRANHSnKv1XhuAk1pQmhCgsrDKqx6xRati6SC3Vk1t8zIBZooFVYVosWPW/wvSE6MNYJF1R4bu8tOqSjhl2QhKr6WCkjIByHBChYqw3W5Sn3yql43j1wCaVA4MMoJEiFYUFByMEKuteHtlFtVkACLbNSD/fpEdFtfV89R/ZdO3gv4zLVH60J7Hia2zq16fnaqVN40SuyM0ONtpaLkaADhEKjKyWmSbjqmWqAKUoMukJz5Wf6VPVmJc3O7NU6ixGnEofTPuZwDLOFAMXv2gGpChU7vAloWvHTno+kSLezGCNzoQkFbp+OkQtp2Xdb0RksEkKml5FK5Ghlbaa0Lz1kxIujYW8dcaGQuFTSEcOtNlRVKAVT4IFbD6BVy9NSoOBfBWgKHA+jmIyQMKks4WjBSLgNZFWBBWeFsKIIqsK3hudXufDaFDq1PLLn34s+0o44SHRg+ECqlteuPyMZXvB1xnaUFiIUbbjEmgYZICN2q5cpkUWarPi8XzIjigkWUlT2t+QjC3XHpuvZLqebDKr0ushDkXM6vJYFjRLguFZedFlwuWk1qDP1hFzwSydTXAYcVXeqgSKMhVXEOWW8KyEGXevDMmpyKoeuzGHV7xZrpuHyLWOCfhlsHBeY7G1SfWu2WBL2jJc8PLbxs4EiHYuOUT2uVkqvEXSbIE6R6GtoAd8/+vLOfzztWUuJqyQLn26sE//ZJQdkULmDf28xJxhYk1H5ue/Oe0/d3HtPx0MElgaBlNmJZuRmde+qZ8IFt1mf2VHUny7AVozguMMlksyZztkmiTOI0Q85/WjG8Cy9BGgWaMsKyQlR1nzSseZ6Due8JZ40klcgGoILGKBIwQdPLETD0vZ1lgtMPPRPD13zwdzyJQ9OeTa8aRhSlXPeWt1Ny1aUjJzfOtLSWohXqqFLFnFKfQ8PJsDmnXAsB0XgfUeLuWMJkfTNJf9IqOSBHBPP73LfbTb/lZI0Ad57broTcSX3ueqyZUFPx3KlPqZ7cvHaUZPXyuZFJIMZSIizwMrLsh/T8nIUqcGN9JkpuGg5/fmRvohzdIU8m/zSdXe6qquwj0KUaInkUAnqBrNtjNC0sOXuOxb1YCGrOWvOjerDtUrt20FRqV84WWeUNCqdaijPerbzCLA32GbIfjNwUqPRQzPnKR0lSl/qe28bRKK25qYnCdCFrbK9RMsoF+Kagw1Icy0Elt02oof22r2YN8x5yTpu7ex/i8Hix9BzkAJGlG2/m0Qjbc4nXrrTdtm3H60kE2mlqOzLlvsuTWUxsq0+5ulX37ZrgSOR2EUeXxp36kto8Mi9BWTo9CKiCU7tVrMPNZ6HXVAdnQqHH2FtHJGbtUeKw0Nu2W3UY9YcJmFZ153Q58ChFt+fYSV498fIa5dECOfAprRuJA/CTBv5f0fOgWiGCFhbFjoueVsvlRTWklsvzHkYqBvmaMXnMvf9D48t7U8sc2nZEkwW0uH6PiOrk9CtDQsUuFT6lU0flm8s38qjMoR3HHAxN3WJjNLBFUfT5RdCkUOTc81ZF09IelC/oPzV5D6u4vlnKND6A6z0l35pZSPHNt57h33vw5Cd6zXm1ndyulVP0AGMyLtyoXJVYjlBhj0F7hGHaXE5YJFFa+mjTz4y5zLoYpppYANvodG4Yed+wUMHkidGDl7S34jCpGVo2o66UffmMfjouHU5v3knfD7WzBdapMtaviDosgNLEPdaiUXoGlSwudPyHXAcOnQ859QofsfsPRyKZCF1vZknheoUIllYlNUz75i8BVV0bLEDMS33PeZYdm04Xo/YclWQ4OroT6OgGXo+SoZLWy8MuTncmLHpIKsvHqppNv/6sboAPvHK5TLKxGr8HNIIwWChP04cWim+HloeHXFhquKlBWOVJP3YS+9R1XQrThpfVruvnGsiMlkBSd7n3oV92tVHW7C1oqoZZzu16veY8zNliVksTSngOlPuEzaTit2zSdxsN9xRWCqj1wJ7QYtqz0wcyXVujI9vlYRvniymfoXOuTr6dn8lYBY3zYYJ03+W8bdnC0wv0NgSvFonow1+HcRKT7IbS/gA9qIvdKVP2gAuThvnbWprPg4LbVrVWN6ggZGxNYo2hHO756M9fNsshYDIgCAccv2ZDDFu3LXT3BxX4peXBNu4saulhe8Bn7JY39MSCdHLeqL7MHnrLU7P3gMFNDbgcC2D+2K7lUJN3rKzlMp81OfWbrpnW3BHq+37/0RWUC8GWnVyVurfs/dJ/o9Cf6tk82W9W27YPk8l8XkuwpSatUb/NM1EEhTalybIG556WECTyI6uZ/2xJ6E5akd6vbm3qnZ0JCCNmsz30l8eyM/n8s64HhjQcja44db8cOk21ABj+CNlEnPLmYLVuoZnWfAKbHD++uztvLvTLw2XY2amB34i2exAwSvdGD2/GD+LnLFRd1xLWi52mrgP12/Wd682m2y5vXL21pmrn+Ml57DjruZrOp3HVrVf9/MQisGADCVYb24wtJnpUGFCLtpZWHN3Bud8hVlaEYTmg9PzQWm4klrHTOPqAxgxeKVnsiBuxkGHQgvE0mlKqNPndrkQqeSHtI0mE4fnVDmhrMrUqsoYj5RRiXQ6uARmqzOIAWWIbGtb8YbYJR+QzPoPeWKcbq0lMXcfHmxi1RatBpGps7PmIMfWXwD+lfx+fiZkHTXOVJL9aeyX2SpsykjdNTqxilgCpktdjmXGY6TpdHEvYgPzfzijffL4nWYiqGAphmMVO/EkZmhdwJp5vj8CgsXcENtqBA2ymVdq2PJ6qok4IsHi1E+8rkgXtYGePVKbhMtJQORLQRKGd0oPRrrUyqlhgESQVjmNQNOt8fZSla2pm9BtW3Iy8yq5NelfVdeTPlWUyZqMlrJvQdQy87Pinn6upsrB7XeuNOvjC4hdE9kday6CZVv2mzUxwC8N+ZgD/vuOB8sx7NDjGtpChXUp9Kj9Uo3gns+XJ8A2DRWhy3grnJHbJUCRUDiAwqtS8PoGiolH3EolDpq4wJQ6wiBKHqIP2WHOQOLtQhAN0fM9O4bzdkkuFpSPbKZs4RyZbsTw8IDqdrACdUvZoACy/rweGUoGVktKUJJUn5FlcuKZfKJ8GNOAqKyUo4HY8w/YaHsuPTAOeDpg7oMd/6UZI610DM+XTxChovqwD1gmVhEY/0paN0dQVui+pil/FDJHjuZRh7V91GGPJBsu+CBrOLLagun52MF3Le1sPeDVrdVg2IqJSECX8YujH0CB3gkHVN47B8nQTzVON0cqBYJu8Xd9AvcRb85eY03aY1h/VCyAfSQmruplNa2jXB8ttFmetpKHKETmnHJtmNmvC8SBm5m51/dqyPnF6t2H5VeoZjC8TAh7dxbqWZeL+yMi2OrKwKhE3KPgJ6NbrzZY92XXdr1I1m06auoof0rDXYJx+huPXVRR/N99QLK2/yX7MuYfYzOeTKlDutqvDw9U2R7HL8x1Iqe0oTiaPpIP17iTeWgUycYWJvk3mQLNjeLCa7ez0SWwD1Ocw2dEBgPQM8NZyZX2D1LRfRmkyhGq6aBA3XMlXPHyJ3A3J/OMR3l9NZlNG1jpBK0RKm4dabFQ5F0SSwPni0G83XbflBnoVulULbAKr6uoZdi/kL6eUk/eiRZcZa06lZ7lqYshNSvn++vpkNp3t7O1M6gC5XS9v7S8PD7uqxp5X6pzaDcJ0b2/Gdtb1tlSYYvZw4LFmJ4RCp/Yz/dDxdcUdOetf17lotQKvM5b7AzoSlU09i/rDIzyLMWm08wY3+6Mz6sn78Bppkf3VHP4pEm2O+dRcO3fBOPpkgyDblpDg6V86fXx1c3Zszn3+JnR9NY19l6tpQ3JEjt1h2t3ZHLwj1YZ9bDfp5GksTI1LF7uprqb5/23v2nrtuq7yGHOutfbl3GznxImT0DSN2zRp01SC0vKAhPrE5alI8BeQeOUn8Afgb/CC4AF4QCAhUCUQrdoobVOcOnc7tuPjc/bZl7XXnHOgMeZ17cvxMXL6wp6OZOecfV1rznH9xvd158evY7TQAZudq8hxVghq8k3xhA/kr6n9CQ/8YqIkYMOkfLTyKtDCx/JGF0bAAbGXSoQKlZgdll11BeWY3LhKspRoBDjAYrmfDK0UOXqVEcNcOcOAX8KYavu+dlDVo0BgEfva5IEiWDXKdQyiVl4RXMSXAu+LMB6nJj9hkvoo0GDJBkfej9R+DYMRUVzTUe9L1piI17wnQi9NHrtcUb8g0XqLbVaW9VWEppdiIMa9LEYKNg1FhCEuf3Ufm2bQVGDm86NXx+kuqtPO57zSisXANUOe7CVVFNnTW9+hCZuTn6JTXy/0pE3oW8TyEQoqIlXICboQHGqIbavQLk1HF6WUadPR8EytqqoVRA556XpxZJlI8ANdqsbyXrhyPjigbT0jVFQ3io2XdB8866GAoiIji0dJBaRW1EOKoVZvGJFS6Y6K/Ht8Sl6vPvLJB4pCT9UbqxZC7tdozMdLTI6yATHEjW3lIWSI9Of8zc/llYSjxLROMVrbQFVXggKt+LT+/bMuUl3iLA1PCOPkQXKWiGcRIZc7tOSJ23KdlyP9SGCY1JW9/i1kgK0LI06Y1C89UC3r0ggAzHlEbySCxKjBkGubLsbccXoNfCXHpb0m7DyJAdHvNhXBQFEc4l0Ol4yVuRjBWjCzK3vu4UCxBi3XlL6OejCsNT4UouO6GQ7r2s4ePDhZ8EZr2Bl0FTaDhmeZfTlSHRAoM18YYfPghoe18DNBpwhfG+hXn/W+4bNb6itXBYKAgazZl+TItc0AoTWNCmJOTAjb1FJVxESHoSIVrH+qTDhhKZYYWhmBeAX6goowecCYcScH44ouZBzAnDlVKz/15o4IOaMRvggyLV8yjqPd0grHrVIjRz/mHDlce6FB8vLH373B72gWZ3NmhjcckjNxSWfdm88wK0m3mC1EFU3gpIjwbVUdvMV5bLuYzTnf7AzZbt7ynAXc+Bp/KPv2bLLopBIlx4Bd2pvXiXtzZCbnTGlPnAf5IP/mNdRgOmsX53PjiyxSzHLupeteTD5yA7ok/ORHpqTDIg7W2uSwPXBX/mSGSgY7OZuToNAKUlEDWHKAE4jgCSL33lURLPvo5CakOpZ28cOwHannzEw36IJCDvq5VaIkLQj5xkebQAGtlhqiWdFK6r2xvxxbBik1IGH6xqQOVNgsf3R1R5FgK1F4ZtpPO6BcZ/BuJ/i06UA2nK6rMpLha33aUCwuQgoqpKd+dE8gJVWlM7mcP8l6Ql5G3ctgUaqUwER7BDG/UfxynuV2WgV5bq2rOIjuX/Nj+4KKsk8Yoc/eoTsXkyrBiwoYpXCu6EkxYg0+QAu8+HJUf0KIjwlcGCeUeLHI1bMZhxeHww5jYYhV4jBFmVTrU1JDLYznkO+/H0dRpWJolA8GCpiAQrigUJsHYd/PaMjUW6LUIIhxD/iCbuxmZdrU6GID4XIspqheg71QbOVBO3meeB0qleyNFyfQwkmLmaOUy1eSIerAGRXAqPyrzviBA12h32ZRXdAtTTiJtY6dXQqzO5YCeW0l6imQNOTtw6n37mEglnIq4MGxYTLBW7PEGef5bTGZigjSdr1JnkiXmyrR8HtnkpKabmmhwYcP+Y0OXhly95Jdnm2MXlJquuuTj0YAnauZkWQwqCswS3v/1NlmOAQyYYMHNrUgXwrCI+ClDP3keuIV5kdZVdImGdnU6GMPruyT4pIf9qYoKRc1MVeLEttsBirDRvQk+5yUxK9iuajcm3EjL61xk8VA5uWMH5+rm1EamCrUdClSCRFk3sesiOahLLCcn0xHgIO9o0IdKaDMlTv7ffC0Wt352VwqMm5pyC2X5rmvCde0IzQ/nC65KyDDfta5N19C23Zsntz00Vnrif8WbDBef1ZG8I0FuzyfthHh4wBeex6IRgdim2nZInTt1AN8rl/1RRXisT4YUC5+nE79tAmpuqmZjcZ28/Np207f6DDMW0mvggzpyl9yHUAp0ImLwmghuDPyT2xauUYm911V6jevyCgjJxGcxyqw3ZWDdrZEJoa0gj4M+FJpt7zeddx0sFDXCg9fDh5SnMBdMMuOu2OydcfP2G7JVWhB60zuWLNkH8bOcM/7Lsnq/+jjeySfUlfteTc3gf6qGWg9m3dAravGlYSP3fxFazvD9dL7ykOQAfVNMHNh50KOk8yHnzrA/X2SxrBGMZRso5rhbDon6OZf5WpzpcajsadY47BDsW6MLz4rprXzDG7Sl6wfUYDccCWUIGnn4dTDLAR5VNdoM3vjuQ7FWhLxmTzAAfM4R4SCfqc8emazVywItLyzK+pqEXfHw1tzjFgNCmKt1hcDAkWT6MGESkYk/va6weAb9L4f2RipKEfdKAmArNSDfHe/VgvMSJnGKmMhiE2q0XlAEYhhuDIz4pLE+bGosnUxfa+nI5Q+JDNjDaHz4CMEGrbR1zJIr7PcMZGPvlS+Pky1i2kXz4f612+oC+XGgVHWCpKCGIokhRw36ISzh9/XkC9McjMtyvfyE8+vz7wd2acpg1gjCyZjowtEGnRdbL6oWkenKDuqNd6E8mR8JYLc6LlXoAvyQOKhBCnsPB6ThD42Iuq0TmOSLk7mlyWCAA4xo4gkCfEPvylDy1tKpaVQHTZBUCC4VnBVwOi6FKMxiZzyMIHgtRtNfhxQxHF9Kc+FsQO2u50aUMBkKsDWyuSO4ISdvXu9TKPvvdhEwiQCc+VhFYczUbuF1gF9BMq4Jiq6aPP5OLoObtN5bnBOVGc8IS/48Xh+QBi5hLiic55FTOmlYbC8dI4Mz8OqChDbKs5xtXXsFM0pOkd/sGzssOzjubgQLEQCw5YOfoWVyRVGfbO0CQr0/6D2nJvdlPm3TrsjN+eJ4mbo5h1nm4PRkLUO1PQ+zUCpwd54afj71IvFkidxx/vT0xqhsrYTztkld0x4ALNSjjmfItVC6EJ7pelHTE6ZxzYQrh641kHVDZvBYqYPhjQ01ULK6nLcnTNqf/9P+HpxFZfDKrc4Pf/H93wVxwsSSCJ5+5WCDu4n7reCJCNfo1v3fhtiJgrv/OjL3wtxgUP4z1vf+k7MSAluzmcPwnA8r9PFsaeK5c964w6mkYL3r6f9eu0s1KWJHfWyY9qdulnSlasjzguVedsHzhpoNvKTh/jKw/sqGConDMu8iTsdeRqO70dgjreVWn9wICKCdHoYw5F9nEBQN8ZBxZ5FN9pXHpv67j1RUao8GXO97wMWdsOf3CUcDuS76kYZITqrb7MwyuThZLHPfCVte3YwYryTPT7idhRM73w4JFTt7I0BD9Gi/Wg4IIWm+8aUN4Rpl0N0LdPI2haqgaKORsfHALOaJ6S6yXy6WFy/Mz48OmyG+mxujr/KoEJ1v9IPx0rRBCs0XTVu5oMDPV2oc0WDyM7JZ7xzaE5Kam5UbnH0xrWffjb9yUAtzlsFs8myqq6/PRgyS4uu0JhvdT+um2HFle4fXLn3nvnxYDDSxg5q7G6++Q8/7LDR0mbWv/uH//aj8YC7sH/6+pfhvfsHh+10bkU+vuvq8/sDFgO6+RaAe+/Z2fnCWGfImpPbxFTthr796uSZRrfn805GjjVDQR3rAuFzV2aSQj46Wwp6iGOkueDuv/TGe+0z1V7dPny0xG5KHpuozDm9+E3mX8U7w7N5K5wlMkNIzn2Oe7IfzvQ4RqP7OPF6WVxZTawBkJktyXdxEUIvPKXEsQYa0qDEYZ67dSrS6VAa5EvEclFREgIbKMNCRZxKyAeUjAnVHX/dYeu1Jvn8f3pDEGmCThq3ypNl4tG5qYgLBxq8Wg9/4solvLFUn2WKRZWS3U4NYbH87q1//Z51vHmsSAOG6ducQaKf9/27b9z6I5bK5UqylYTLkWatc58WWKk9Iqm/+YsPQlaUEseIL947D7MVofQXMOJcG/LANx366oU79MBUbvG7UFoJ1T0m0/GUUjVw7U4Uo7ze+PgM/C7SkMqw3jCdqn25Jo8GiQn2oArhV+XyWE5kPggGTQxCZTEY/wSQ9Y+uAk01JNKBoufDd84FMjBPJShDJAkyn5/QCQhdG7ZxSjJZGQ2mWvI8LTw8tZ/yMhw+H899/0M5x/GWaIUgtGHgDtSZF3xstFpKtC3tZtE1Vl6dRjcDWNjp699rOWq3Cge6ImObQWM7Y+zB/l7Xztrl3nBkTdfi23/A9bh2MT484A6cHjYV5wh6wMXP1kizV2l86S9DmMphUR7OzrGi0xhldJNUjAvhmXKpLK6A8pAS63MUUgCp0+61dTUJp2AQMU61Xj/3nM6mJItn6KnAHg2H8R6M9rxCwGzpX/XRUmI9Z9TxPjs+w12EZdfSM/7O313WzcF+pY3hdzPtZDqoNNGye5mDnddehj1fe7DDswnrEtLtu8Qd+a/9zlekheT+m7qWsXtfZQNhjP2v116R+p+eWBxOlmcGBh22DlnUuBqM7KBDNWxx7tRwqWeOmk5P9/euvnvK+SjNxmeDUeWmqv7YvKrwneqV2++Mvo/0fn2/4SsxHzTCH6XsqJO+pNt3MtuG1aAi0+lnblZStJrekGyVFi/NyFgHJ2+dwXJp4eStCZjlcvHwTSZJX9Cj12fcLTTN0EpFpGblRkeuEhF2+uQzBsmpeu/gYKhEt6z20N9h89NbnKg0o4NRIxhORsSSVbXWv7hNWDfD0XCgeZBJQrrzEwfw6i8+wBpzUB4r2QiHp7NxoCcJWJ04vrU/WYyy6jikmS45kROUFjecDhNp4xi8sFf74IyHMQ8VE/5gbdvjY+vl2KhddDi/y3TU4I6rdvHisyA6dgi2nS46hl81zX4xCiC5j3W52JfqqZ4J04byU9T6BaTjgyHBwjJQzYi0sEE11rYDHClYyCh0B047NOTG1bWTk1MLGrH98PkDsKrrPvt39a4xNydf/49vzv+F1F8tfsOLnHrZYrK16xkmYaZJ1CtceopdRao7h2g1KxwJk6fAq6C2WuKIoRSJXVep4oWEsN0lQSDP8BXnl4LuIqb4OQ7QBoo6DHwacdYJElmU+CurAPqdYFGi74woveXCcbAoFXCSmseqAHrs0ee4Jz85GzalhyEpnImFVEmozQVr40uNaVwysObLXeZfuQiCZhttsw9Q/WmKrHDFnokC6YiHOKausOdGjnA6hxnRXw5qR7UyBw/heeHZJdaXku/4tz+Q5/71n4088Fo4M71utUyZ2FQWCLMufkgeTRjvdxmAFEjKJYmQsXSfygpBPutR+TE2F8jifI4lPWUk//NMHeALrPLz0F2M9KfKo+G9NHacsqbUPowt7B5wUShJXNwUvb2BvkWtKGH+kXrC73EDTAZNQgD55r4Wh+vn5Skxy/sR9Uian8SSEoDcD88kFxMQhoEKNU1UFkJz6JmPosiNF8xJg49STYgIVT9q5KK4Xd7RJ3DFR1WLPYeuKOSnM0aTw3jcTeUhAi70Fl1E9AUGADFkOib6zMmrHOv7Gu5lSpuVa8N+DEnXbZgj7/L4feZfyx/C066roIISvz5GSpvAAphvfEJpxE9XFIwZF9pn8lZ+Jhzz9FABR3EuIUuKqk/aAFMc+40wqPvz/Yntwj/04GwxKlHkefr6cDIdpyOr4gbnlzmYzEepZ9YD2x6esXBZht1GaBHS4dlsXMoloYuRoTZWl9YryrAh0CcHh/yTxWhv5lsW53svfyjlF74zCPCdX8XxN/JVSNa7kmRIdK/ypaxntYCH9h6IohXt393nQTZ67mfXiDk5jn95RYAfx788YlNI124fSkuYOpnu19brRWvmI+XjZ52KN5IKpSce5yunbvMwO5X7x+NSuPlc1R3s3/NXplYtQAE0j30uFe4WJjyEL15Ram4iwNoQ6MYNULQ2/U2uwJhQf4WymSYcst7D9H2M9z35OUH0Iz1HfhPeSuWdUYMx6dV6v8E8Y429bcB/f3x0yJZYV2BElgyqYXUeGnEO4Nvnt4LyVbg/YcoHlMvDP4Hg2XdnDchmqzowrBw8nMOy4cr6gjomIh4sYMlsLM0SlnWQacLcw8FEt5zkHzB3gLH4Lv1BXJWvOEHx/UQcS4XPBDDUM+iRLmFwmhjH+yLqOHQpAbO2CGzbANOmtwGSEkfyMBQ0PQOZTnDr6Nm3EqVf0nZNXimN/Uff7Z+DWJQQKcoGB/Wf9MY99CskImmgPtvtJ0cHfmCUrJgtBjx30dh+q/t5zrqg0NBASt3dPADvQe028NYIF4sWQSTJFTsuLFRAnahNInQYah8BMRHiiSLVW20AQn+mcO23tD6DK725AIaSOo0+7emFRpxFKurmTneKY3FdJySsGaxsgNSgLSj5KHS3MuQ80oeQy5Kh5bMCSw5CiVYPam7950CJooiQveKdShz4ZppjgE8P98ALP0f2UgHy8fPetO8U7GSZbLyQ04LCxoR3daHDHjSIPKsWWJL2AApKzPNkBWHdclum/QV9rFvMypA2yDIQ9qfxs38MEnDk0mc9qj4v8PHxlKe8AsuLRunnSJt3wIYNkHg44jtELaIVxZlCpSgODVMmZ3eu0JRIZBbhLiOmISSEPIWV7kh/Lg2pZ/h7n0IecudgL/gYKfgoDPST8A16J+d6VMyObjiH5TcPFRWK7KcCyyMXRX89Qzc4yhPSaZAm0u3Tyn3tEV5v2wBr/0eJvyJv/WvVvXJCApL8den/o+5ehvtuoYAoN0CgV8cyWEiKxMVUVnjZvu0puGe9sXVY7CLM/4ivhsWUUIpkUqhSxrn5LPUvaFqf7e+loRkM1BAA8Aa+07/KPY6D3hXJbiEPWEGeVYQ4VYCR2lRFwijazLa+dtrCkP3WtfYCFH1kIR/t9Tqqz3JttRyKyV8qYLipYNYtiB97b5U2QNXbfIUdoQRShXByocjmyxuWnEb8VAkClGidEpNJf8gn7Qxc467slS56Byk/8vO9YaDmxWCbCeA1/bMNtztakwS6KbMiwvVwIMpw+sltBJclPWPAt8JB2wtWt53y1Gcl2MLinxTeoi+Pv7yu7+RJJKRsqhOTMqU0jaDkvLvIAsxjZc7T/RREOz0P03MwQOW83gqPc04nM1lK9Erl79ZejjITRLEF149P8Y3ORk3kp/VMSAQ365/D1uMPfUqMQia3QHPFwJmCgiOUBr68J2VakrdD76wVpuwyxx8LaUFPUVN+9ueqT4prGMfP+iM24QxiPLppa2zdAEX8R4UsaPI9SXc3N+2oMESQTAOmj4U5lk8Vz0SKDDn96jeaEEqW1QygXPGbva+yYLhfZIDkT/blwS/KRyJd4GZhpTa6sh2Smm76O+D+190J0mbzvxpmwCUdAUVilf6Tnq8/ShcNCuXpvM0Srzau6Oxt2ALFBkhA6tJ8lxYGVmOPAlUbo4/yKGPpJKG3AXqsRGvfJHUFU+HyggCA6yQaC9o8+tLw3S1Xd5MdxD69XjFimVUzy/F27J2Vp7M2vxAVyXPxrWUD5EQxjDJjnoeJURP1UM9woQvoGUhMZzy5kV6+BsUWi1cGC8tQJp/QMwxrhi5tgP422377Ny6ncrEBXhj/zxZZlPXL0GOx7nvjdPuTGURar3Zt21XbBVoA4RIbh1bDumLdqD+Ewv5nde3slKDwzlv9Tt8CFBOCpR/JMrm4EpdR4ubpU4yVk2TJj2T/n7KUHBoU02frtuZSpybrxuKze7/a5E7x4oCgPM6Y2ad7cSH2SV0u4Ml9GiufuFLtRdYL9QdFmFDY+L7/KEPDCyIQ3gCEsIpeDyLjWDLUQ5liApW1h9IyUL7ta9FPfLG4naKeUfFxKZecKKVCgBeaS4rEYUf7Hz/esm7L1fqPTuXGKEPVrz9vv9V4iUDvEiYAtz7uheb9dLfX/XNZwt2YA21xAWvUgNGXp7495MhurSq3HmRG8nUoJrDKukR4SrrJuXa6VqK5xLHyu3e8d/9ig3p5g1KG8YS5cAyrMxyb/++pWILccluxAM37Ocsvr1mO/voX+sLtNnPlfUx7Kk3s4+rFS9zpBWF6dhMExaxrmksPU8xUOvkcaKDrOZOsgtnfGBccMmnu1MPJUzO+GwpEW2LG/9N9vTBcIOzRs26wAPUHaWMmYjfIRcCItkSAxwUAogi7bi8yAgP7vYkcG5YjkvEgp+yJ1gLKNPpdjjwl+5CDyZWPcdnzVDvrhcofH4xR6Zs2luVXL1s2xrQp7l8tUF3W4mzdQTnh3nJ0b1Qfr2R5qQRTnppLWqG+0lO8kxjHFKgIJIqPRPFxxSxl1FVICjJ5RLdIGVZ224Yrvd6zfuxXGS2XetsFfiJrvO3B2+t1X+BC2vxuz6tPC92ufk6FuTFweQtVRGTpaObzH5ljy4x9xcRn/tb45tuaOaV3w1IGbJ2duN9OuXgpt+2OXerpmy7Uarq2Spy0Yp4e9z5Pchwf51+uq7u9QluZN0PfCD/eA6xd8iL3zolcL8QL6TmWBgM2G58MFcN+htcjT19t00DR57tMgtXVzfLSsfiTWuYnjPafQvRXlH9W/WlgmcQHsKJak2/FWtH04gtBgGu7u3efe4c2e39aSz8Lfh/su/Aey3J/CyCVPB2FxdjUTF1Ds0WEouppGj3Ntan9QF+oA7jMq1/9Y2Zk5JEDJkKstMwYOqbTXXadjDcrJhST36hIZIeXeMNUvY1ImRSPUBllEJaSQphkAGillBep9wA21YuSver7MSBYP/0XbGcKndnLF1efIHMHQnh65d4ncccA9Ot6sxVnkRL2lTZCaeaxfFKvANUTm+pb+GzO+gWATE6+GaLx+JLpJj/3BOb5cvb+KVf5L/x0v84t1zPlZchARS5fFuShl7D104+c2hcsK8WmKawJrMUZKybgcjdkBQX3mGraqmjyBcW2rTfhC3QAfbjKF3/vv89ORLxIXVcVewse4zBMRy0cukpV4mIq72Ks6ZbexQgJUXiSjNAIhTWzVES3VNeaOSudvNpS3BL6l6v8kyg6LM/WIr/h11Oe8t1Zr0nmS/Qin4yBg7rny5SumB4G+2X5QHKb9URLmoGEuQs/luWCQFn4J3n61Kgy5P9Brq9QS1D+SUo9K7V4Wm2BUf+/AsEp1ErMGuiVtSPvzur6Z9it3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt3dqt/1frfwE=", chroma: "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" }, probes: { scale: 2.5, data: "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" } };

    const MAP = buildMapDef();

    /* ================================================================ *
     * UNPACKING THE BAKED LIGHT
     * The lightmap and the probe grid travel as base64 raw-deflate of plane-predicted
     * bytes. A small inflate lives here so nothing depends on what the WebView offers.
     * ================================================================ */
    function inflateRaw(src, outLen) {
      const out = new Uint8Array(outLen);
      let op = 0, ip = 0, buf = 0, cnt = 0;
      const bits = (n) => { while (cnt < n) { buf |= src[ip++] << cnt; cnt += 8; } const v = buf & ((1 << n) - 1); buf >>>= n; cnt -= n; return v; };
      const build = (lens, n) => { const count = new Uint16Array(16), sym = new Uint16Array(n), offs = new Uint16Array(16); for (let i = 0; i < n; i++) count[lens[i]]++; count[0] = 0; for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1]; for (let i = 0; i < n; i++) if (lens[i]) sym[offs[lens[i]]++] = i; return { count, sym }; };
      const decode = (h) => { let code = 0, first = 0, index = 0; for (let len = 1; len < 16; len++) { code |= bits(1); const c = h.count[len]; if (code - c < first) return h.sym[index + (code - first)]; index += c; first += c; first <<= 1; code <<= 1; } return -1; };
      const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
      const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
      const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      let last = 0;
      while (!last) {
        last = bits(1);
        const type = bits(2);
        if (type === 0) { buf = 0; cnt = 0; const len = src[ip] | (src[ip + 1] << 8); ip += 4; out.set(src.subarray(ip, ip + len), op); op += len; ip += len; continue; }
        let lh, dh;
        if (type === 1) {
          const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
          lh = build(l, 288); dh = build(new Uint8Array(30).fill(5), 30);
        } else {
          const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4, cl = new Uint8Array(19);
          for (let i = 0; i < hclen; i++) cl[ORDER[i]] = bits(3);
          const ch = build(cl, 19), lens = new Uint8Array(hlit + hdist);
          for (let i = 0; i < hlit + hdist;) {
            const s = decode(ch);
            if (s < 16) lens[i++] = s;
            else { let prev = 0, rep; if (s === 16) { prev = lens[i - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7); while (rep-- > 0) lens[i++] = prev; }
          }
          lh = build(lens.subarray(0, hlit), hlit); dh = build(lens.subarray(hlit), hdist);
        }
        for (;;) {
          let s = decode(lh);
          if (s < 256) { out[op++] = s; continue; }
          if (s === 256 || s < 0) break;
          s -= 257;
          const len = LBASE[s] + bits(LEXT[s]), ds = decode(dh), dist = DBASE[ds] + bits(DEXT[ds]);
          for (let k = 0; k < len; k++, op++) out[op] = out[op - dist];
        }
      }
      return out;
    }
    function unpackPlane(b64, len, stride, row) {
      const bin = atob(b64), src = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) src[i] = bin.charCodeAt(i);
      const f = inflateRaw(src, len);
      for (let i = 0; i < len; i++) { const l = i % row >= stride ? f[i - stride] : 0, u = i >= row ? f[i - row] : 0, ul = i >= row && i % row >= stride ? f[i - row - stride] : 0; f[i] = (f[i] + l + u - ul) & 255; }
      return f;
    }
    const baked = (() => {
      const L = BAKE.lm.size, H = L / 2;
      const lum = unpackPlane(BAKE.lm.lum, L * L, 1, L), chr = unpackPlane(BAKE.lm.chroma, H * H * 2, 2, H * 2);
      // To sRGB bytes of (linear / scale): the GPU then filters in linear light.
      const toSrgb = (v) => { v = clamp01(v); return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255); };
      const px = new Uint8Array(L * L * 4);
      for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
        const i = y * L + x, c = ((y >> 1) * H + (x >> 1)) * 2;
        const Y = (lum[i] / 255) * (lum[i] / 255), r = Y * (chr[c] / 255 * 1.6 + 0.4), b = Y * (chr[c + 1] / 255 * 1.6 + 0.4), g = Math.max(0, (4 * Y - r - b) / 2);
        px[i * 4] = toSrgb(r); px[i * 4 + 1] = toSrgb(g); px[i * 4 + 2] = toSrgb(b); px[i * 4 + 3] = 255;
      }
      const lightMap = new THREE.DataTexture(px, L, L, THREE.RGBAFormat);
      lightMap.colorSpace = THREE.SRGBColorSpace; lightMap.magFilter = lightMap.minFilter = THREE.LinearFilter; lightMap.generateMipmaps = false; lightMap.needsUpdate = true;
      const P = MAP.probes, n = P.nx * P.ny * P.nz;
      const pr = unpackPlane(BAKE.probes.data, n * 12, 4, P.nx * 4);
      const vols = [0, 1, 2].map((ch) => {
        const t = new THREE.Data3DTexture(pr.slice(ch * n * 4, (ch + 1) * n * 4), P.nx, P.ny, P.nz);
        t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
        return t;
      });
      return { lightMap, vols, lmScale: BAKE.lm.scale, prScale: BAKE.probes.scale, probeRaw: pr, n };
    })();
    // The same probe lookup on the CPU, for things that are lit per object rather than per pixel.
    function probeAt(x, y, z, out) {
      const P = MAP.probes;
      const i = clamp(Math.round((x - P.x0) / P.dx), 0, P.nx - 1), j = clamp(Math.round((y - P.y0) / P.dy), 0, P.ny - 1), k = clamp(Math.round((z - P.z0) / P.dz), 0, P.nz - 1);
      const id = (k * P.ny + j) * P.nx + i;
      for (let ch = 0; ch < 3; ch++) { const v = baked.probeRaw[ch * baked.n * 4 + id * 4] / 255; out[ch] = v * v * baked.prScale; }
      return out;
    }

    /* ================================================================ *
     * RENDERER
     * The scene is drawn in linear light into a floating-point target (multisampled where
     * the device allows), then bloomed, exposed, tone-mapped and graded in one last pass.
     * The HUD is DOM and never goes through any of this.
     * ================================================================ */
    const canvas = ctx.createCanvas({ layer: "background", touchAction: "none", input: "passthrough" });
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: "high-performance" });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    const GLX = { hdr: renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float"), aniso: renderer.capabilities.getMaxAnisotropy() };
    // 2 = everything; 1 = lighter antialiasing and resolution; 0 = the floor. Chosen at start, lowered if frames run long.
    const quality = { tier: 2, msaa: 4, maxDpr: 2, bloom: true, maskSize: 2048 };
    function setTier(t) {
      quality.tier = t;
      quality.msaa = t >= 2 ? 4 : t === 1 ? 2 : 0; quality.maxDpr = t >= 2 ? 2 : t === 1 ? 1.6 : 1.25; quality.bloom = t >= 1;
    }
    { const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4; setTier(cores <= 4 && mem <= 3 ? 1 : 2); }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(82, 0.46, 0.06, 420);
    camera.rotation.order = "YXZ";
    scene.add(camera);
    const view = { w: 1, h: 1, pw: 1, ph: 1, scale: 1, baseFov: 82, fov: 82, portrait: true };
    function fovFor(aspect) { return aspect < 1 ? 82 : clamp(2 * Math.atan(Math.tan(50 * DEG) / aspect) / DEG, 50, 74); }

    // Uniforms every scene material shares.
    const U = {
      uTime: { value: 0 }, uExposure: { value: 0.4 }, uDebug: { value: 0 },
      uSunDir: { value: V3(MAP.LIGHT.sun[0], MAP.LIGHT.sun[1], MAP.LIGHT.sun[2]).normalize() }, uSunE: { value: V3(MAP.LIGHT.sunE[0], MAP.LIGHT.sunE[1], MAP.LIGHT.sunE[2]) },
      uZenith: { value: V3(...MAP.LIGHT.zenith) }, uHorizon: { value: V3(...MAP.LIGHT.horizon) }, uGlow: { value: V3(...MAP.LIGHT.glow) },
      uLightMap: { value: null }, uSunMask: { value: null }, uLmScale: { value: 2 },
      uProbeR: { value: null }, uProbeG: { value: null }, uProbeB: { value: null }, uProbeMin: { value: V3() }, uProbeInv: { value: V3() }, uProbeScale: { value: 2.5 },
      uDepthMap: { value: null }, uSunMat: { value: new THREE.Matrix4() }, uDepthTexel: { value: 1 / 2048 }, uVeilDepth: { value: null }, uVeilTint: { value: null },
      uCapA: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uCapB: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
      uFogColor: { value: V3(0.36, 0.43, 0.52) }, uFogDensity: { value: 0.0016 },
      uVmProj: { value: new THREE.Matrix4() }, uFlashPos: { value: new THREE.Vector4(0, -99, 0, 0) }, uFlashCol: { value: V3(1.0, 0.62, 0.28) },
    };
    // What every scene shader writes through: straight linear light with an HDR target, or tone-mapped on the spot without one.
    const GLSL_OUT = `
uniform float uExposure;
vec3 sfTone(vec3 x) {
  // A filmic curve with a gentle shoulder and a firm toe (after Uchimura).
  const float P = 1.0, a = 1.08, m = 0.24, l = 0.36, c = 1.42, b = 0.0;
  float l0 = ((P - m) * l) / a, S0 = m + l0, S1 = m + a * l0, C2 = (a * P) / (P - S1), CP = -C2 / P;
  vec3 w0 = 1.0 - smoothstep(vec3(0.0), vec3(m), x), w2 = step(vec3(m + l0), x), w1 = 1.0 - w0 - w2;
  vec3 T = m * pow(x / m, vec3(c)) + b, S = P - (P - S1) * exp(CP * (x - S0)), L = m + a * (x - m);
  return T * w0 + L * w1 + S * w2;
}
vec3 sfOut(vec3 c) {
#ifdef SF_LDR
  return sfTone(c * uExposure);
#else
  return c;
#endif
}`;
    const DEFINES = () => Object.assign(GLX.hdr ? {} : { SF_LDR: 1 }, TEST ? { SF_DEBUG: 1 } : {});

    /* ---- post ---- */
    const post = (() => {
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), sc = new THREE.Scene();
      const tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), null);
      tri.frustumCulled = false; sc.add(tri);
      const VS = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
      const mat = (fs, uniforms) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, defines: DEFINES() });
      const type = GLX.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
      let sceneRT = null; const levels = [];
      const mDown = mat(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKnee;
void main(){
  vec3 a = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb, b = texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb, c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb, d = texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  vec3 s = (a + b + c + d) * 0.25;
  if (uKnee > 0.0) { float l = max(s.r, max(s.g, s.b)); s *= max(0.0, l - uKnee) / max(l, 1e-4); s = min(s, vec3(24.0)); }
  gl_FragColor = vec4(s, 1.0);
}`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uKnee: { value: 0 } });
      const mUp = mat(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain;
void main(){
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += (texture2D(tSrc, vUv + uTexel * vec2(1.0, 0.0)).rgb + texture2D(tSrc, vUv - uTexel * vec2(1.0, 0.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.0, 1.0)).rgb + texture2D(tSrc, vUv - uTexel * vec2(0.0, 1.0)).rgb) * 2.0;
  s += texture2D(tSrc, vUv + uTexel).rgb + texture2D(tSrc, vUv - uTexel).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  gl_FragColor = vec4(s / 16.0 * uGain, 1.0);
}`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } });
      mUp.blending = THREE.AdditiveBlending; mUp.transparent = true;
      const mFinal = mat(GLSL_OUT + `
varying vec2 vUv; uniform sampler2D tScene, tBloom; uniform float uBloom, uTime, uFlash, uSat; uniform vec2 uRes; uniform vec3 uTint;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec3 c = texture2D(tScene, vUv).rgb;
#ifndef SF_LDR
  c += texture2D(tBloom, vUv).rgb * uBloom;
  c = sfTone(c * uExposure);
#else
  c += texture2D(tBloom, vUv).rgb * uBloom * 0.5;
#endif
  // Grade: a touch more colour, cool shade and warm light, then the corners and the grain.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);
  c *= mix(vec3(0.97, 0.99, 1.04), vec3(1.03, 1.0, 0.96), smoothstep(0.05, 0.75, l));
  c = mix(c, uTint, uFlash);
  vec2 q = vUv - 0.5; q.x *= uRes.x / uRes.y * 0.9;
  c *= 1.0 - 0.34 * smoothstep(0.38, 1.05, length(q) * 1.25);
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  c += (hash12(vUv * uRes + fract(uTime) * 91.7) - 0.5) * 0.022;
  gl_FragColor = vec4(c, 1.0);
}`, { tScene: { value: null }, tBloom: { value: null }, uExposure: U.uExposure, uBloom: { value: 0.055 }, uTime: U.uTime, uRes: { value: new THREE.Vector2(1, 1) }, uFlash: { value: 0 }, uTint: { value: V3(1, 1, 1) }, uSat: { value: 1.14 } });
      function resizeTargets(w, h) {
        if (sceneRT) sceneRT.dispose();
        for (const l of levels) l.dispose(); levels.length = 0;
        let samples = quality.msaa;
        sceneRT = new THREE.WebGLRenderTarget(w, h, { type, format: THREE.RGBAFormat, depthBuffer: true, samples, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
        let lw = Math.max(2, w >> 1), lh = Math.max(2, h >> 1);
        for (let i = 0; i < (quality.bloom ? 5 : 0); i++) { levels.push(new THREE.WebGLRenderTarget(lw, lh, { type, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false })); lw = Math.max(2, lw >> 1); lh = Math.max(2, lh >> 1); }
        mFinal.uniforms.uRes.value.set(w, h);
      }
      const pass = (material, target) => { tri.material = material; renderer.setRenderTarget(target); renderer.render(sc, cam); };
      return {
        resizeTargets, final: mFinal, pass, tri, sc, cam,
        get target() { return sceneRT; },
        finish() {
          if (levels.length) {
            let src = sceneRT.texture, sw = sceneRT.width, sh = sceneRT.height;
            for (let i = 0; i < levels.length; i++) { mDown.uniforms.tSrc.value = src; mDown.uniforms.uTexel.value.set(0.5 / sw, 0.5 / sh); mDown.uniforms.uKnee.value = i === 0 ? 1.15 : 0; pass(mDown, levels[i]); src = levels[i].texture; sw = levels[i].width; sh = levels[i].height; }
            for (let i = levels.length - 1; i > 0; i--) { mUp.uniforms.tSrc.value = levels[i].texture; mUp.uniforms.uTexel.value.set(1 / levels[i].width, 1 / levels[i].height); mUp.uniforms.uGain.value = 1; pass(mUp, levels[i - 1]); }
            mFinal.uniforms.tBloom.value = levels[0].texture;
          } else mFinal.uniforms.tBloom.value = null;
          mFinal.uniforms.tScene.value = sceneRT.texture;
          pass(mFinal, null);
        },
      };
    })();

    function resize() {
      view.w = Math.max(1, ctx.width); view.h = Math.max(1, ctx.height); view.portrait = view.h >= view.w;
      const dpr = TEST && TEST.fixedRes ? (ctx.dpr || 1) : Math.min(ctx.dpr || 1, quality.maxDpr) * view.scale;
      renderer.setPixelRatio(dpr);
      renderer.setSize(view.w, view.h, false);
      view.pw = Math.max(2, Math.round(view.w * dpr)); view.ph = Math.max(2, Math.round(view.h * dpr));
      post.resizeTargets(view.pw, view.ph);
      camera.aspect = view.w / view.h;
      view.baseFov = fovFor(camera.aspect);
      camera.fov = view.fov = view.baseFov;
      camera.updateProjectionMatrix();
      bus.emit("resize");
    }
    ctx.onDestroy(() => { renderer.dispose(); });

    /* ================================================================ *
     * SURFACES, PAINTED ON THE GPU
     * No image files: every material is a small shader run once into a pair of tiling
     * textures (colour + roughness, and normal + height). Each one is written as a
     * height field with a colour, so light catches the same bumps the colour describes.
     * ================================================================ */
    const TEX_NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p + n + 17.17)); }
float vn(vec2 p, float per){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = h21(mod(i, per)), b = h21(mod(i + vec2(1.0, 0.0), per)), c = h21(mod(i + vec2(0.0, 1.0), per)), d = h21(mod(i + vec2(1.0, 1.0), per));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
float fbm(vec2 uv, float per, int oct){ float s = 0.0, a = 0.5, f = per; for (int i = 0; i < 7; i++) { if (i >= oct) break; s += a * vn(uv * f, f); f *= 2.0; a *= 0.5; } return s / (1.0 - a * 2.0 + 1e-4) * 1.0; }
vec3 vor(vec2 uv, float per){ vec2 p = uv * per, i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)), c = mod(i + g, per), r = g + h22(c) - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = h21(c + 3.1); } else if (d < d2) d2 = d; }
  return vec3(sqrt(d1), sqrt(d2), id); }
`;
    const SURFACES = {
      // Lime plaster: soft undulation, trowel marks, hairline cracks, patches where the top coat has gone.
      plaster: { bump: 2.2, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float big = fbm(uv, 3.0, 4), tr = fbm(uv * vec2(1.0, 2.0) + big * 0.2, 8.0, 3), grain = vn(uv * 96.0, 96.0) * 0.6 + vn(uv * 192.0, 192.0) * 0.4;
  vec3 v = vor(uv + (big - 0.5) * 0.06, 7.0);
  float crack = smoothstep(0.02, 0.0, v.y - v.x) * smoothstep(0.52, 0.6, fbm(uv + 3.7, 4.0, 2));
  float chip = smoothstep(0.69, 0.73, fbm(uv + 9.1, 3.0, 5));
  float h = 0.5 + (big - 0.5) * 0.4 + (tr - 0.5) * 0.18 + (grain - 0.5) * 0.08 - crack * 0.14 - chip * 0.1;
  alb = vec3(0.80, 0.77, 0.70) * (0.92 + 0.13 * big + 0.06 * (tr - 0.5) + 0.04 * (grain - 0.5));
  alb = mix(alb, vec3(0.7, 0.64, 0.54) * (0.9 + 0.2 * grain), chip * 0.5);
  alb *= 1.0 - crack * 0.4;
  rough = 0.93 - 0.06 * tr + chip * 0.04;
  return h;
}` },
      // Sandstone ashlar: courses of blocks, each its own tone, pitted, with sandy joints.
      sandstone: { bump: 3.2, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 p = uv * vec2(2.0, 4.0); float row = floor(p.y); p.x += mod(row, 2.0) * 0.5;
  vec2 id = mod(vec2(floor(p.x), row), vec2(2.0, 4.0)), f = fract(p);
  float rnd = h21(id + 7.0);
  float d = min(min(f.x, 1.0 - f.x) * 0.5, min(f.y, 1.0 - f.y) * 0.25);
  float mortar = smoothstep(0.011, 0.004, d), bevel = smoothstep(0.0, 0.028, d);
  float n1 = fbm(uv + rnd * 5.0, 6.0, 5), pits = smoothstep(0.74, 0.82, vn(uv * 64.0 + rnd * 9.0, 64.0));
  float strata = fbm(uv * vec2(1.0, 4.0) + rnd, 4.0, 3);
  float h = bevel * 0.55 + (n1 - 0.5) * 0.28 - pits * 0.14 - mortar * 0.25 + rnd * 0.07 + (strata - 0.5) * 0.1;
  vec3 stone = mix(vec3(0.63, 0.52, 0.37), vec3(0.73, 0.63, 0.47), rnd) * (0.86 + 0.28 * n1);
  stone = mix(stone, stone * vec3(0.92, 0.84, 0.72), smoothstep(0.45, 0.8, strata) * 0.5);
  alb = mix(stone, vec3(0.56, 0.5, 0.41), mortar) * (1.0 - pits * 0.3);
  rough = 0.9;
  return h;
}` },
      // Street paving: irregular flags with sand in the joints, worn smooth in the middle.
      paving: { bump: 3.0, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 w = vec2(fbm(uv + 1.3, 4.0, 2), fbm(uv + 5.2, 4.0, 2)) - 0.5;
  vec3 v = vor(uv + w * 0.07, 6.0);
  float grout = smoothstep(0.075, 0.02, v.y - v.x);
  float n = fbm(uv + v.z * 3.0, 8.0, 4), fine = vn(uv * 128.0, 128.0);
  float h = (1.0 - grout) * 0.55 + (n - 0.5) * 0.2 + v.z * 0.1 + (fine - 0.5) * 0.05 + grout * fine * 0.12;
  vec3 stone = mix(vec3(0.47, 0.42, 0.34), vec3(0.6, 0.54, 0.44), v.z) * (0.84 + 0.32 * n);
  vec3 sand = vec3(0.6, 0.52, 0.38) * (0.8 + 0.3 * fine);
  alb = mix(stone, sand, grout);
  rough = mix(0.74, 0.96, grout) - 0.12 * smoothstep(0.5, 0.8, n) * (1.0 - grout);
  return h;
}` },
      // The dye yard's floor: big worn slabs, darker and damper than the street.
      yardstone: { bump: 2.6, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 p = uv * vec2(2.0, 3.0); float row = floor(p.y); p.x += mod(row, 2.0) * 0.5 + h21(vec2(row, 1.0)) * 0.2;
  vec2 id = mod(vec2(floor(p.x), row), vec2(2.0, 3.0)), f = fract(p);
  float rnd = h21(id + 11.0);
  float d = min(min(f.x, 1.0 - f.x) * 0.5, min(f.y, 1.0 - f.y) * 0.333);
  float warp = fbm(uv + 2.0, 12.0, 3);
  float grout = smoothstep(0.016, 0.004, d + (warp - 0.5) * 0.012);
  float n = fbm(uv + rnd * 4.0, 5.0, 5), fine = vn(uv * 160.0, 160.0), damp = smoothstep(0.5, 0.72, fbm(uv + 6.6, 3.0, 4));
  float h = (1.0 - grout) * 0.5 + (n - 0.5) * 0.25 + rnd * 0.06 + (fine - 0.5) * 0.04;
  vec3 stone = mix(vec3(0.5, 0.46, 0.39), vec3(0.62, 0.57, 0.48), rnd) * (0.84 + 0.3 * n);
  stone *= 1.0 - damp * 0.28;
  alb = mix(stone, vec3(0.4, 0.36, 0.3), grout);
  rough = mix(0.8 - damp * 0.42, 0.95, grout);
  return h;
}` },
      // Terracotta floor tiles, dusty, with worn glaze.
      tile: { bump: 2.0, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 p = uv * 4.0, id = mod(floor(p), 4.0), f = fract(p);
  float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)), grout = smoothstep(0.04, 0.016, d), rnd = h21(id + 2.0);
  float n = fbm(uv + rnd, 8.0, 4), wear = fbm(uv + 4.4, 3.0, 3), fine = vn(uv * 128.0, 128.0);
  float h = (1.0 - grout) * 0.5 + (n - 0.5) * 0.1 + rnd * 0.06 + smoothstep(0.0, 0.12, d) * 0.08 + (fine - 0.5) * 0.03;
  vec3 terra = mix(vec3(0.46, 0.22, 0.13), vec3(0.6, 0.32, 0.18), rnd) * (0.84 + 0.32 * n);
  vec3 dusty = mix(terra, vec3(0.6, 0.5, 0.4), wear * 0.4);
  alb = mix(dusty, vec3(0.5, 0.45, 0.39), grout);
  rough = mix(0.5 + 0.35 * wear, 0.95, grout);
  return h;
}` },
      // Old planks: grain, gaps, the odd knot.
      wood: { bump: 2.4, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float pl = uv.y * 6.0, id = floor(pl), fy = fract(pl), rnd = h21(vec2(id, 3.0));
  float ux = uv.x + rnd * 0.37;
  float g = fbm(vec2(ux, uv.y * 8.0 + rnd), 4.0, 5), g2 = vn(vec2(ux * 8.0, uv.y * 96.0), 96.0);
  vec3 k = vor(vec2(ux, uv.y) + rnd, 3.0); float knot = smoothstep(0.09, 0.02, k.x) * step(0.6, k.z);
  float rings = 0.5 + 0.5 * sin((g * 9.0 + uv.y * 30.0 + knot * 4.0) * 6.2832);
  float gap = smoothstep(0.05, 0.0, min(fy, 1.0 - fy));
  float butt = smoothstep(0.006, 0.0, abs(fract(ux * 1.0) - 0.5) - 0.494);
  float h = 0.5 + (g - 0.5) * 0.22 + (rings - 0.5) * 0.08 + (g2 - 0.5) * 0.1 - gap * 0.45 - butt * 0.3 - knot * 0.1;
  alb = mix(vec3(0.3, 0.2, 0.115), vec3(0.45, 0.32, 0.19), rnd) * (0.72 + 0.42 * g + 0.12 * rings);
  alb = mix(alb, vec3(0.16, 0.1, 0.06), knot * 0.7);
  alb *= 1.0 - gap * 0.65 - butt * 0.5;
  rough = 0.78 - rings * 0.08;
  return h;
}` },
      // Lime-crusted masonry for the vat rims.
      limestone: { bump: 3.0, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float b = fbm(uv, 5.0, 5), lumps = vor(uv + (b - 0.5) * 0.1, 9.0).x, st = smoothstep(0.55, 0.75, fbm(uv + 2.2, 3.0, 3)), fine = vn(uv * 128.0, 128.0);
  float h = 0.5 + (b - 0.5) * 0.5 + (0.5 - lumps) * 0.3 + (fine - 0.5) * 0.05;
  alb = vec3(0.74, 0.72, 0.66) * (0.8 + 0.32 * b);
  alb = mix(alb, alb * vec3(0.72, 0.76, 0.86), st * 0.45);
  rough = 0.95 - st * 0.2;
  return h;
}` },
      // Painted iron: scratched, rusting from the edges of the scratches.
      metal: { bump: 1.6, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float n = fbm(uv, 6.0, 5), sc = smoothstep(0.86, 0.9, vn(uv * vec2(8.0, 96.0), 96.0)) * 0.6, rust = smoothstep(0.56, 0.7, fbm(uv + 4.0, 4.0, 5));
  float h = 0.5 + (n - 0.5) * 0.2 - sc * 0.2 + rust * 0.12;
  alb = mix(vec3(0.74, 0.74, 0.76) * (0.8 + 0.3 * n), vec3(0.42, 0.22, 0.1) * (0.6 + 0.6 * n), rust * 0.85);
  alb = mix(alb, vec3(0.55), sc * 0.5);
  rough = mix(0.42, 0.85, rust);
  return h;
}` },
      // Woven cotton, nearly white so a dye colour can tint it.
      cloth: { bump: 1.4, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float wx = 0.5 + 0.5 * sin(uv.x * 6.2832 * 96.0), wy = 0.5 + 0.5 * sin(uv.y * 6.2832 * 96.0), n = fbm(uv, 8.0, 4), slub = vn(uv * vec2(6.0, 128.0), 128.0);
  float h = 0.5 + (wx * wy - 0.25) * 0.5 + (n - 0.5) * 0.3;
  alb = vec3(0.93, 0.92, 0.9) * (0.84 + 0.1 * wx * wy + 0.12 * n) * (0.94 + 0.1 * slub);
  rough = 0.95;
  return h;
}` },
      // Sacking.
      burlap: { bump: 2.6, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float wx = abs(sin(uv.x * 3.14159 * 48.0)), wy = abs(sin(uv.y * 3.14159 * 48.0)), n = fbm(uv, 6.0, 4);
  float h = 0.4 + max(wx, wy) * 0.4 + (n - 0.5) * 0.3;
  alb = vec3(0.6, 0.48, 0.32) * (0.7 + 0.3 * max(wx, wy) + 0.2 * n);
  rough = 0.97;
  return h;
}` },
      // A palm frond: a rib and slanted leaflets, kept as cut-out alpha.
      leaf: { bump: 1.0, alpha: true, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float x = abs(uv.x - 0.5) * 2.0;
  float taper = smoothstep(0.0, 0.1, uv.y) * (1.0 - smoothstep(0.5, 1.0, uv.y) * 0.8);
  float lf = abs(fract(uv.y * 24.0 + x * 4.5) - 0.5) * 2.0;
  float a = step(x, taper) * smoothstep(0.86, 0.6, lf);
  a = max(a, step(x, 0.06) * step(uv.y, 0.97));
  alb = mix(vec3(0.1, 0.22, 0.05), vec3(0.3, 0.4, 0.1), lf * 0.5 + x * 0.35) * (0.8 + 0.4 * vn(uv * 32.0, 32.0));
  alb = mix(alb, vec3(0.4, 0.34, 0.15), step(x, 0.06) * 0.8);
  rough = a;
  return 0.5;
}` },
    };
    const TEX_SCALE = { plaster: 1 / 3.0, sandstone: 1 / 2.0, paving: 1 / 2.4, yardstone: 1 / 3.2, tile: 1 / 1.32, wood: 1 / 1.2, limestone: 1 / 1.5 };
    const textures = {};
    function buildTextures() {
      const size = quality.tier >= 2 ? 1024 : 512;
      const VS = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
      const make = (fs, srgb, sz) => {
        const rt = new THREE.WebGLRenderTarget(sz, sz, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace });
        rt.texture.anisotropy = Math.min(8, GLX.aniso);
        const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, depthTest: false, depthWrite: false });
        post.pass(m, rt); m.dispose();
        return rt.texture;
      };
      for (const name of Object.keys(SURFACES)) {
        const s = SURFACES[name], sz = /limestone|tile|metal|cloth|burlap|leaf/.test(name) ? 512 : size;
        const head = "precision highp float; varying vec2 vUv;\n" + TEX_NOISE + s.src;
        const a = make(head + "\nvoid main(){ vec3 alb; float r; surf(vUv, alb, r); gl_FragColor = vec4(alb, r); }", true, sz);
        const n = make(head + `\nvoid main(){ vec3 alb; float r; float e = 1.0 / ${sz.toFixed(1)};
  float h0 = surf(vUv, alb, r), hx = surf(vUv + vec2(e, 0.0), alb, r), hy = surf(vUv + vec2(0.0, e), alb, r);
  vec3 n = normalize(vec3((h0 - hx) * ${(s.bump * sz / 512).toFixed(2)} * 8.0, (h0 - hy) * ${(s.bump * sz / 512).toFixed(2)} * 8.0, 1.0));
  gl_FragColor = vec4(n.xy * 0.5 + 0.5, h0, 1.0); }`, false, sz);
        textures[name] = { a, n, scale: TEX_SCALE[name] || 0.5 };
      }
      renderer.setRenderTarget(null);
    }

    /* ================================================================ *
     * MATERIALS
     * Two families. The static world reads baked light: the indirect lightmap and a sun
     * mask filtered into the same atlas at load. Things that move read the probe grid and
     * test the sun against a depth map of the static world. Both add soft capsule shadows
     * under the four players.
     * ================================================================ */
    const GLSL_LIGHT = `
uniform vec3 uSunDir, uSunE, uFogColor, uZenith, uHorizon, uGlow;
uniform float uFogDensity, uTime;
uniform vec4 uCapA[4], uCapB[4];
// The sun through the four players' bodies, as capsules: x = how much sun gets past, y = contact shade for skylight.
vec2 capsuleShade(vec3 p, vec3 n) {
  float sun = 1.0, amb = 1.0;
  for (int i = 0; i < 4; i++) {
    if (uCapB[i].w <= 0.0) continue;
    vec3 a = uCapA[i].xyz, ab = uCapB[i].xyz - a; float r = uCapB[i].w;
    vec3 pa = p - a;
    if (dot(pa, pa) > 36.0) continue;
    // Closest approach between the ray p + t*sun and the segment a..b.
    float d1 = dot(ab, ab), d2 = dot(ab, uSunDir), d3 = dot(ab, pa), d4 = dot(uSunDir, pa);
    float den = d1 - d2 * d2;
    float s = clamp(den > 1e-5 ? (d3 - d2 * d4) / den : 0.0, 0.0, 1.0);
    float t = max(0.0, d2 * s - d4);
    s = clamp((d3 + d2 * t) / d1, 0.0, 1.0);
    float dist = length(pa + uSunDir * t - ab * s);
    float pen = r * 0.35 + t * 0.07;
    sun *= mix(1.0, smoothstep(r - pen, r + pen, dist), smoothstep(0.02, 0.25, t) * uCapA[i].w);
    // Skylight is blocked a little close to the body, mostly under the feet.
    float sc = clamp(dot(pa, ab) / d1, 0.0, 1.0); vec3 q = pa - ab * sc; float dq = length(q);
    float cosA = dot(n, -q) / max(dq, 1e-3);
    amb *= 1.0 - 0.6 * uCapA[i].w * clamp(cosA, 0.0, 1.0) * pow(clamp(r * 1.6 / max(dq, r), 0.0, 1.0), 2.0);
  }
  return vec2(sun, amb);
}
vec3 skyColor(vec3 d) {
  float t = pow(max(d.y, 0.0), 0.42), s = max(dot(d, uSunDir), 0.0);
  return mix(uHorizon, uZenith, t) + uGlow * (pow(s, 8.0) * 0.22 + pow(s, 64.0) * 0.55);
}
// Distance haze: the horizon's colour, warmer towards the sun.
vec3 applyFog(vec3 c, vec3 world, vec3 camPos) {
  vec3 v = world - camPos; float d = length(v);
  float f = 1.0 - exp(-d * uFogDensity * (1.0 + 0.6 * exp(-max(world.y, 0.0) * 0.25)));
  float s = pow(max(dot(v / max(d, 1e-3), uSunDir), 0.0), 6.0);
  return mix(c, uFogColor * 1.25 + uGlow * s * 0.9, f);
}
float ggx(float ndh, float a) { float a2 = a * a, d = ndh * ndh * (a2 - 1.0) + 1.0; return a2 / (3.14159 * d * d); }
`;
    const GLSL_PROBE = `
uniform sampler3D uProbeR, uProbeG, uProbeB; uniform vec3 uProbeMin, uProbeInv; uniform float uProbeScale;
// Irradiance from the probe grid for a normal: a constant plus a gradient per colour.
vec3 probeLight(vec3 p, vec3 n) {
  vec3 q = (p - uProbeMin) * uProbeInv;
  vec4 r = texture(uProbeR, q), g = texture(uProbeG, q), b = texture(uProbeB, q);
  vec3 e0 = vec3(r.x * r.x, g.x * g.x, b.x * b.x) * uProbeScale;
  vec3 dir = vec3(dot(r.yzw * 2.0 - 1.0, n), dot(g.yzw * 2.0 - 1.0, n), dot(b.yzw * 2.0 - 1.0, n)) * 2.0;
  return e0 * max(vec3(0.18), 1.0 + dir);
}
uniform sampler2D uDepthMap; uniform mat4 uSunMat; uniform float uDepthTexel;
float unpackDepth(vec4 v) { return dot(v, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
// Is this point in the static world's shadow? Four taps, bilinear.
uniform sampler2D uVeilDepth, uVeilTint;
// How much sun reaches this point past the static world: four taps, bilinear, then coloured by any cloth in the way.
vec3 staticSun(vec3 p, vec3 n) {
  vec4 l = uSunMat * vec4(p + n * 0.05, 1.0);
  vec2 uv = l.xy; float z = l.z - 0.0012;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(1.0);
  vec2 f = fract(uv / uDepthTexel - 0.5), b = uv - f * uDepthTexel;
  float a0 = step(z, unpackDepth(texture2D(uDepthMap, b))), a1 = step(z, unpackDepth(texture2D(uDepthMap, b + vec2(uDepthTexel, 0.0))));
  float a2 = step(z, unpackDepth(texture2D(uDepthMap, b + vec2(0.0, uDepthTexel)))), a3 = step(z, unpackDepth(texture2D(uDepthMap, b + uDepthTexel)));
  float s = mix(mix(a0, a1, f.x), mix(a2, a3, f.x), f.y);
  vec3 tint = z > unpackDepth(texture2D(uVeilDepth, uv)) + 0.002 ? texture2D(uVeilTint, uv).rgb : vec3(1.0);
  return s * tint;
}`;
    const DADO_COLORS = [COL(0x2f5f9e), COL(0x2b7a72), COL(0xa8482e), COL(0xc9a13a)];
    function worldMaterial(name, o) {
      o = o || {};
      const t = textures[name] || textures.plaster;
      return new THREE.ShaderMaterial({
        defines: Object.assign({}, DEFINES(), o.wall ? { SF_WALL: 1 } : {}, o.wet ? { SF_WET: 1 } : {}),
        uniforms: Object.assign({
          uAlbedo: { value: t.a }, uNormal: { value: t.n }, uTile: { value: o.tile || t.scale }, uSpec: { value: o.spec === undefined ? 0.5 : o.spec }, uBump: { value: o.bump === undefined ? 1 : o.bump },
          uDado: { value: DADO_COLORS },
        }, U),
        vertexShader: `
attribute vec2 aUv2; attribute vec3 aCol; attribute vec2 aAux;
varying vec3 vWorld, vN, vCol; varying vec2 vUv, vUv2, vAux;
void main(){ vWorld = position; vN = normal; vCol = aCol; vUv = uv; vUv2 = aUv2; vAux = aAux; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
        fragmentShader: GLSL_OUT + GLSL_LIGHT + `
uniform sampler2D uAlbedo, uNormal, uLightMap, uSunMask; uniform float uTile, uSpec, uBump, uLmScale, uDebug; uniform vec3 uDado[4]; uniform vec4 uFlashPos; uniform vec3 uFlashCol;
varying vec3 vWorld, vN, vCol; varying vec2 vUv, vUv2, vAux;
float hsh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }
void main(){
  vec3 N = normalize(vN);
  vec3 T = abs(N.y) > 0.7 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), N)), B = cross(N, T);
  vec2 uv = vUv * uTile;
  vec4 al = texture2D(uAlbedo, uv); vec4 nm = texture2D(uNormal, uv);
  vec3 nt = vec3((nm.xy * 2.0 - 1.0) * uBump, 1.0);
  vec3 Np = normalize(T * nt.x + B * nt.y + N * nt.z);
  vec3 albedo = al.rgb * vCol; float rough = al.a;
  // Big, slow variation so a long wall is not one repeated tile.
  float macro = noise2(vWorld.xz * 0.21 + vWorld.y * 0.13) * 0.6 + noise2(vWorld.xz * 0.9 + vWorld.y * 0.7) * 0.4;
  albedo *= 0.9 + 0.2 * macro;
#ifdef SF_WALL
  // A painted band along the foot of some walls, chipped where the plaster stands proud.
  // aAux.x = band height in metres + 10 * colour index (0 = no band); aAux.y = the floor this wall stands on.
  float dadoH = mod(vAux.x, 10.0);
  if (dadoH > 0.01) {
    float edge = dadoH + (noise2(vWorld.xz * 3.0 + vWorld.y * 1.7) - 0.5) * 0.07;
    float yy = vWorld.y - vAux.y;
    float m = smoothstep(edge + 0.012, edge - 0.012, yy);
    // The paint wears off low down, where feet and carts scuff it, and flakes a little everywhere else.
    float wear = noise2(vWorld.xz * 6.0 + vWorld.y * 4.0) * 0.6 + noise2(vWorld.xz * 19.0 + vWorld.y * 13.0) * 0.4;
    m *= smoothstep(0.0, 0.08, wear - 0.07 - 0.5 * exp(-yy * 6.0) + (nm.z - 0.5) * 0.12);
    albedo *= 1.0 - 0.25 * smoothstep(0.05, 0.0, abs(yy - edge)) * m;
    vec3 dc = uDado[0]; int k = int(floor(vAux.x / 10.0 + 0.01)); if (k == 1) dc = uDado[1]; else if (k == 2) dc = uDado[2]; else if (k == 3) dc = uDado[3];
    albedo = mix(albedo, dc * (0.75 + 0.4 * macro), m * 0.92); rough = mix(rough, 0.6, m);
  }
  // Dirt climbs a little way up from the ground and stains run down from the top.
  float foot = exp(-max(vWorld.y - vAux.y, 0.0) * 4.2) * (0.55 + 0.6 * noise2(vWorld.xz * 2.3));
  albedo *= mix(vec3(1.0), vec3(0.62, 0.55, 0.45), clamp(foot, 0.0, 0.75));
  float streak = noise2(vec2(dot(vWorld.xz, vec2(T.x, T.z)) * 2.4, vWorld.y * 0.22)) * noise2(vec2(dot(vWorld.xz, vec2(T.x, T.z)) * 9.0, vWorld.y * 0.5));
  albedo *= 1.0 - 0.3 * smoothstep(0.32, 0.6, streak);
#endif
  vec3 mask3 = texture2D(uSunMask, vUv2).rgb; float mask = max(mask3.r, max(mask3.g, mask3.b));
  vec3 ind = texture2D(uLightMap, vUv2).rgb * uLmScale;
  vec2 cap = capsuleShade(vWorld, N);
  float ndl = max(dot(Np, uSunDir), 0.0) * smoothstep(-0.02, 0.06, dot(N, uSunDir));
  vec3 sun = mask3 * cap.x;
  // Skylight read through the bump: surfaces tipped towards the sky and the open get a little more.
  float hem = 0.78 + 0.34 * dot(Np, normalize(N + vec3(0.0, 0.55, 0.0)));
  vec3 fl = uFlashPos.xyz - vWorld; float fd = dot(fl, fl);
  vec3 flash = uFlashCol * uFlashPos.w * max(dot(Np, fl * inversesqrt(max(fd, 1e-4))), 0.0) / (1.0 + fd * 2.5);
  vec3 c = albedo * (uSunE * ndl * sun + ind * hem * cap.y + flash);
  vec3 V = normalize(cameraPosition - vWorld), H = normalize(V + uSunDir);
  float a = max(rough * rough, 0.03), fres = 0.04 + 0.96 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  c += uSunE * ndl * sun * ggx(max(dot(Np, H), 0.0), a) * fres * 0.25 * uSpec;
#ifdef SF_WET
  // Damp stone picks up the sky at a glancing angle.
  float gl = pow(1.0 - max(dot(V, Np), 0.0), 4.0) * (1.0 - rough) * 1.6;
  c += skyColor(reflect(-V, Np)) * gl * (0.25 + 0.75 * mask);
#endif
  c = applyFog(c, vWorld, cameraPosition);
#ifdef SF_DEBUG
  if (uDebug > 0.5) c = uDebug < 1.5 ? ind : uDebug < 2.5 ? vec3(mask) * 2.0 : uDebug < 3.5 ? albedo * 2.0 : uDebug < 4.5 ? (N * 0.5 + 0.5) * 2.0 : vec3(vUv2, 0.0) * 2.0;
#endif
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      });
    }

    // Things that are not in the lightmap: players, weapons, cloth, clutter, the charge.
    // o: { map, color, rough, metal, skin (skinned mesh), vm (first-person weapon), emissive, alphaTest, wind, double }
    function dynMaterial(o) {
      o = o || {};
      const defines = Object.assign({}, DEFINES());
      if (o.map) defines.SF_MAP = 1; if (o.vm) defines.SF_VM = 1; if (o.vcol) defines.SF_VCOL = 1; if (o.wind) defines.SF_WIND = 1; if (o.alphaTest) defines.SF_ATEST = 1; if (o.thin) defines.SF_THIN = 1; if (o.vmat) defines.SF_VMAT = 1;
      const m = new THREE.ShaderMaterial({
        defines,
        uniforms: Object.assign({
          uColor: { value: COL(o.color === undefined ? 0xffffff : o.color) }, uMap: { value: o.map || null }, uRough: { value: o.rough === undefined ? 0.7 : o.rough }, uMetal: { value: o.metal || 0 },
          uEmissive: { value: COL(o.emissive || 0x000000) }, uFade: { value: 1 }, uLit: { value: V3(1, 1, 1) }, uTileD: { value: o.tile || 1 },
        }, U),
        side: o.double ? THREE.DoubleSide : THREE.FrontSide,
        vertexShader: `
#include <common>
#include <skinning_pars_vertex>
uniform mat4 uVmProj; uniform float uTime;
#ifdef SF_VCOL
attribute vec3 aCol;
#endif
#ifdef SF_WIND
attribute float aWind;
#endif
#ifdef SF_VMAT
attribute vec4 aMat; varying vec4 vMat; varying vec3 vObj;
#endif
varying vec3 vWorld, vN, vCol; varying vec2 vUv;
void main(){
  vUv = uv;
#ifdef SF_VMAT
  vMat = aMat; vObj = position;
#endif
#ifdef SF_VCOL
  vCol = aCol;
#else
  vCol = vec3(1.0);
#endif
  vec3 transformed = position; vec3 objectNormal = normal;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  mat4 mm = modelMatrix;
#ifdef USE_INSTANCING
  mm = modelMatrix * instanceMatrix;
#endif
  vec4 w = mm * vec4(transformed, 1.0);
#ifdef SF_WIND
  // Hanging cloth and fronds swing along their own normal; aWind says how free each vertex is.
  float ph = w.x * 0.7 + w.z * 0.9 + w.y * 0.4;
  vec3 wn = normalize(mat3(mm) * objectNormal);
  float sway = sin(uTime * 1.6 + ph) * 0.085 + sin(uTime * 2.9 + ph * 2.3) * 0.035 + sin(uTime * 0.7 + ph * 0.3) * 0.06;
  w.xyz += (wn * sway + vec3(0.0, -abs(sway) * 0.25, 0.0)) * aWind;
#endif
  vWorld = w.xyz; vN = normalize(mat3(mm) * objectNormal);
#ifdef SF_VM
  gl_Position = uVmProj * viewMatrix * w;
  gl_Position.z = gl_Position.z * 0.1 - gl_Position.w * 0.9;
#else
  gl_Position = projectionMatrix * viewMatrix * w;
#endif
}`,
        fragmentShader: GLSL_OUT + GLSL_LIGHT + GLSL_PROBE + `
uniform vec3 uColor, uEmissive, uLit; uniform float uRough, uMetal, uFade, uTileD; uniform sampler2D uMap; uniform vec4 uFlashPos; uniform vec3 uFlashCol;
varying vec3 vWorld, vN, vCol; varying vec2 vUv;
#ifdef SF_VMAT
varying vec4 vMat; varying vec3 vObj;
float gh(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float gn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y), mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z); }
#endif
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec4 base = vec4(uColor * vCol, 1.0);
  float rough = uRough, metal = uMetal;
#ifdef SF_VMAT
  rough = vMat.x; metal = max(vMat.y, 0.0);
  // How close this point is to a real edge of the part: edges take the knocks.
  float ed = 1.0;
  if (vMat.z > 0.0) ed = min(vUv.x, vMat.z - vUv.x);
  if (vMat.w > 0.0) ed = min(ed, min(vUv.y, vMat.w - vUv.y));
  float n1 = gn(vObj * 70.0), n2 = gn(vObj * 260.0), n3 = gn(vObj * 17.0);
  float wear = smoothstep(0.0028, 0.0003, ed) * smoothstep(0.3, 0.62, n1 * 0.6 + n2 * 0.4 + 0.12);
  if (vMat.y < -1.5) {
    // Cloth: soft folds that turn the light, and a weave you can just make out.
    vec3 q = vObj * vec3(26.0, 26.0, 9.0);
    float f0 = gn(q), fx = gn(q + vec3(0.35, 0.0, 0.0)), fy = gn(q + vec3(0.0, 0.35, 0.0)), fz = gn(q + vec3(0.0, 0.0, 0.35));
    N = normalize(N + (vec3(fx, fy, fz) - f0) * 1.5);
    float wv = sin(dot(vObj, vec3(2600.0, 900.0, 1700.0))) * sin(dot(vObj, vec3(-900.0, 2600.0, 1500.0)));
    base.rgb *= (0.84 + 0.22 * f0) * (0.95 + 0.07 * wv) * (0.9 + 0.14 * n3);
    rough = 0.95;
  } else if (vMat.y < -0.5) {
    // Wood laminate: long streaks of lighter and darker plies, fine pores, an oiled sheen.
    float ply = gn(vObj * vec3(210.0, 150.0, 5.0)), streak = gn(vObj * vec3(60.0, 40.0, 1.6) + 9.0), pore = gn(vObj * vec3(520.0, 520.0, 30.0));
    float band = smoothstep(0.35, 0.65, 0.5 + 0.5 * sin((vObj.x * 300.0 + vObj.y * 190.0) + streak * 9.0 + ply * 2.0));
    base.rgb *= mix(vec3(0.5, 0.42, 0.36), vec3(1.12, 1.0, 0.86), band * 0.7 + streak * 0.3) * (0.82 + 0.3 * ply) * (1.0 - 0.3 * smoothstep(0.62, 0.9, pore));
    rough = mix(0.3, 0.55, pore);
    base.rgb = mix(base.rgb, base.rgb * 1.5 + 0.04, wear * 0.55); rough = mix(rough, 0.7, wear);
  } else if (metal > 0.01) {
    // Coated steel: uneven sheen, bare bright metal where the coat has rubbed through, dust in the hollows.
    base.rgb *= 0.82 + 0.24 * n3 + 0.1 * n2;
    rough = clamp(rough + (n3 - 0.5) * 0.26 + (n2 - 0.5) * 0.1, 0.1, 1.0);
    float bare = max(wear, smoothstep(0.78, 0.9, n1 * 0.55 + n3 * 0.45) * 0.5);
    base.rgb = mix(base.rgb, vec3(0.56, 0.56, 0.58), bare * 0.85); metal = mix(metal, 1.0, bare); rough = mix(rough, 0.32, bare);
  } else {
    // Polymer, leather, cloth: scuffed paler at the edges, a soft mottling everywhere.
    base.rgb *= 0.86 + 0.2 * n3 + 0.08 * n2;
    rough = clamp(rough + (n3 - 0.5) * 0.18, 0.15, 1.0);
    base.rgb = mix(base.rgb, base.rgb * 1.9 + 0.02, wear * 0.5);
  }
#endif
#ifdef SF_MAP
  vec4 tx = texture2D(uMap, vUv * uTileD); base.rgb *= tx.rgb; base.a = tx.a;
#endif
#ifdef SF_ATEST
  if (base.a < 0.5) discard;
#endif
  vec3 V = normalize(cameraPosition - vWorld);
#ifdef SF_WIND
  // Soft vertical folds: they turn the normal and sit a little darker in the valleys.
  float fold = sin(vUv.x * 11.0 + sin(vUv.y * 1.3) * 1.5) * 0.6 + sin(vUv.x * 23.0 + 1.7 + vUv.y * 0.6) * 0.4;
  vec3 tW = normalize(cross(N, vec3(0.0, 1.0, 0.0)) + 1e-4);
  N = normalize(N + tW * fold * 0.55);
  // Hand-dyed cloth is never even: blotches, a paler top where it hung in the sun, a darker foot where the dye ran down.
  float blot = sin(vUv.x * 3.1 + vUv.y * 1.7) * sin(vUv.y * 2.3 - vUv.x * 0.9);
  base.rgb *= (0.8 + 0.2 * fold) * (0.93 + 0.1 * blot);
  base.rgb = mix(base.rgb, vec3(dot(base.rgb, vec3(0.33))), 0.12);
#endif
  float ndl = max(dot(N, uSunDir), 0.0);
#ifdef SF_THIN
  vec3 sun3 = staticSun(vWorld, N * sign(dot(N, uSunDir)));
#else
  vec3 sun3 = ndl > 0.0 ? staticSun(vWorld, N) : vec3(0.0);
#endif
  float sun = max(sun3.r, max(sun3.g, sun3.b));
  vec3 ind = probeLight(vWorld, N) * uLit;
  vec3 diff = base.rgb * (1.0 - metal);
  // The muzzle flash is a small, short light of its own.
  vec3 fl = uFlashPos.xyz - vWorld; float fd = dot(fl, fl);
  vec3 flash = uFlashCol * uFlashPos.w * max(dot(N, fl * inversesqrt(max(fd, 1e-4))), 0.0) / (1.0 + fd * 2.5);
  vec3 c = diff * (uSunE * ndl * sun3 + ind + flash);
#ifdef SF_THIN
  // Sun from behind comes through thin cloth and leaves, in their own colour.
  c += diff * base.rgb * uSunE * max(dot(-N, uSunDir), 0.0) * sun3 * 0.75;
#endif
  vec3 H = normalize(V + uSunDir); float a = max(rough * rough, 0.02);
  vec3 f0 = mix(vec3(0.04), base.rgb, metal);
  vec3 fres = f0 + (1.0 - f0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  c += uSunE * ndl * sun3 * min(ggx(max(dot(N, H), 0.0), a), 30.0) * fres * 0.25;
  // What a shiny thing sees around it: sky above, the lit ground below, dimmed in the shade.
  vec3 R = reflect(-V, N);
  vec3 env = R.y > 0.0 ? skyColor(R) : mix(uHorizon, vec3(0.5, 0.43, 0.33) * (0.5 + sun), clamp(-R.y * 3.0, 0.0, 1.0));
  vec3 fe = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  c += env * fe * (0.3 + 0.7 * (1.0 - rough)) * (0.3 + 0.7 * min(1.0, length(ind) * 1.1));
  c += f0 * flash * 0.6;
  c += uEmissive;
#ifndef SF_VM
  c = applyFog(c, vWorld, cameraPosition);
#endif
  // Fading is done by leaving pixels out, so nothing needs sorting.
  if (uFade < 0.999 && fract(dot(floor(gl_FragCoord.xy), vec2(0.7548777, 0.5698403))) > uFade) discard;
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      });
      if (o.skin) m.skinning = true;
      if (o.transparent) { m.transparent = true; m.depthWrite = false; }
      return m;
    }

    // Dye standing in a vat: deep colour, slow ripples, the sky on top, a crust at the rim.
    function dyeMaterial(rgb) {
      return new THREE.ShaderMaterial({
        defines: DEFINES(), uniforms: Object.assign({ uDye: { value: V3(rgb[0], rgb[1], rgb[2]) } }, U),
        vertexShader: "varying vec3 vWorld; varying vec2 vUv; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
        fragmentShader: GLSL_OUT + GLSL_LIGHT + GLSL_PROBE + `
uniform vec3 uDye; varying vec3 vWorld; varying vec2 vUv;
float hh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float nn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1.0, 0.0)), f.x), mix(hh(i + vec2(0.0, 1.0)), hh(i + vec2(1.0, 1.0)), f.x), f.y); }
float wave(vec2 p){ return nn(p * 3.0 + vec2(uTime * 0.25, uTime * 0.17)) * 0.6 + nn(p * 7.0 - vec2(uTime * 0.31, uTime * 0.12)) * 0.4; }
void main(){
  vec2 p = vWorld.xz; float e = 0.04;
  float h0 = wave(p), hx = wave(p + vec2(e, 0.0)), hz = wave(p + vec2(0.0, e));
  vec3 N = normalize(vec3((h0 - hx) * 0.9, 1.0, (h0 - hz) * 0.9));
  vec3 V = normalize(cameraPosition - vWorld);
  float r = length(vUv - 0.5) * 2.0;
  vec3 sun3 = staticSun(vWorld, vec3(0.0, 1.0, 0.0));
  vec3 ind = probeLight(vWorld, vec3(0.0, 1.0, 0.0));
  // The liquid itself: saturated, a little lighter where scum gathers near the rim.
  float scum = smoothstep(0.72, 0.98, r + (nn(p * 5.0) - 0.5) * 0.25);
  vec3 body = mix(uDye, uDye * 0.6 + 0.3, scum * 0.55) * (0.75 + 0.25 * h0);
  vec3 c = body * (uSunE * max(uSunDir.y, 0.0) * sun3 * 0.75 + ind);
  float fres = 0.08 + 0.92 * pow(1.0 - max(dot(V, N), 0.0), 4.0);
  vec3 R = reflect(-V, N);
  c = mix(c, skyColor(vec3(R.x, abs(R.y), R.z)) * 1.4 * (0.4 + 0.6 * sun3), fres * (1.0 - scum * 0.7));
  vec3 H = normalize(V + uSunDir);
  c += uSunE * sun3 * pow(max(dot(N, H), 0.0), 380.0) * 3.5 * (1.0 - scum);
  c = applyFog(c, vWorld, cameraPosition);
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      });
    }

    /* ================================================================ *
     * THE WORLD, BUILT FROM THE MAP DATA
     * ================================================================ */
    const SUN_DIR = U.uSunDir.value;
    const world = { meshes: {}, dyes: [], sky: null };
    const DYE_HEX = [0x1b3f96, 0xdaa016, 0xa5241c, 0xe2dccb];        // indigo, saffron, madder, lime
    const PACK_GLSL = `
vec4 packDepth(float d){ vec4 e = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0)); e -= e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0); return e; }
float unpackDepth(vec4 v){ return dot(v, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }`;

    function buildWorld() {
      buildTextures();
      U.uLightMap.value = baked.lightMap; U.uLmScale.value = baked.lmScale;
      U.uProbeR.value = baked.vols[0]; U.uProbeG.value = baked.vols[1]; U.uProbeB.value = baked.vols[2]; U.uProbeScale.value = baked.prScale;
      const P = MAP.probes;
      U.uProbeMin.value.set(P.x0 - P.dx / 2, P.y0 - P.dy / 2, P.z0 - P.dz / 2); U.uProbeInv.value.set(1 / (P.nx * P.dx), 1 / (P.ny * P.dy), 1 / (P.nz * P.dz));
      const OPT = { plaster: { wall: true, spec: 0.25 }, sandstone: { spec: 0.3 }, paving: { spec: 0.6 }, yardstone: { spec: 1, wet: true }, tile: { spec: 1, wet: true }, wood: { spec: 0.5 }, limestone: { spec: 0.3 } };
      const DROUGH = { plaster: 0.92, sandstone: 0.9, wood: 0.8, metal: 0.45 };
      world.props = {}; world.casters = []; world.veils = []; world.lm = [];
      for (const name of Object.keys(MAP.geo)) {
        const g = MAP.geo[name], geo = new THREE.BufferGeometry(), detail = name.endsWith("#d"), base = name.replace("#d", "");
        geo.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(g.nrm, 3));
        geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
        geo.setAttribute("aCol", new THREE.BufferAttribute(g.col, 3));
        if (!detail) { geo.setAttribute("aUv2", new THREE.BufferAttribute(g.uv2, 2)); geo.setAttribute("aAux", new THREE.BufferAttribute(g.aux, 2)); }
        geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
        // Trims and small parts are lit like props (probes and the sun's depth map), not from the lightmap.
        const mat = detail
          ? (textures[base] ? dynMaterial({ map: textures[base].a, tile: textures[base].scale, vcol: true, rough: DROUGH[base] || 0.8, metal: base === "metal" ? 0.5 : 0 }) : dynMaterial({ color: 0x030303, rough: 1 }))
          : worldMaterial(name, OPT[name]);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
        scene.add(mesh); world.meshes[name] = mesh; world.casters.push(mesh);
        if (!detail) world.lm.push(mesh);
      }
      buildProps();
      bakeSun();
      const WATER = [0.05, 0.09, 0.1];
      for (const p of MAP.props) if (p.type === "dye") {
        const m = new THREE.Mesh(new THREE.CircleGeometry(p.r, 28), dyeMaterial(p.dye === 4 ? WATER : [DYES[p.dye][0] * 0.7, DYES[p.dye][1] * 0.7, DYES[p.dye][2] * 0.7]));
        m.rotation.x = -PI / 2; m.position.set(p.x, p.y, p.z); scene.add(m); world.dyes.push(m);
      }
      const under = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshBasicMaterial({ color: 0x070605 }));
      under.rotation.x = -PI / 2; under.position.y = -0.51; scene.add(under);
      // The sky: the same gradient the baker lit the map with, plus the sun's disc and a little high cloud.
      const sky = new THREE.Mesh(new THREE.SphereGeometry(380, 24, 16), new THREE.ShaderMaterial({
        defines: DEFINES(), uniforms: U, side: THREE.BackSide, depthTest: false, depthWrite: false,
        vertexShader: "varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }",
        fragmentShader: GLSL_OUT + GLSL_LIGHT + `
varying vec3 vDir;
float h2(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
void main(){
  vec3 d = normalize(vDir);
  // Shown a little brighter than it lights the ground: eyes and cameras both do that to a clear sky.
  vec3 c = d.y >= 0.0 ? skyColor(d) * 1.55 : mix(uHorizon * 1.2, vec3(0.3, 0.26, 0.2), min(1.0, -d.y * 6.0));
  float s = dot(d, uSunDir);
  c += vec3(1.0, 0.93, 0.8) * (smoothstep(0.99955, 0.9998, s) * 40.0 + pow(max(s, 0.0), 900.0) * 3.0);
  // A few fine streaks of high cloud, low on the sky, never a cloud bank.
  vec2 q = d.xz / (d.y + 0.25);
  vec2 w = q + vec2(n2(q * 0.7 + 3.1), n2(q * 0.7 - 1.7)) * 0.8;
  float ci = n2(w * vec2(0.6, 2.6) + vec2(uTime * 0.002, 0.0)) * 0.6 + n2(w * vec2(1.7, 7.0)) * 0.4;
  ci = smoothstep(0.62, 0.9, ci) * smoothstep(0.03, 0.22, d.y) * (1.0 - smoothstep(0.35, 0.7, d.y));
  c = mix(c, vec3(1.15, 1.12, 1.08) * (0.9 + 0.5 * pow(max(s, 0.0), 3.0)), ci * 0.34);
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      }));
      sky.frustumCulled = false; sky.renderOrder = -1000; scene.add(sky); world.sky = sky;
    }

    // The sun's view of the static world, as packed depth; then that shadow, filtered wide
    // where the blocker is far and tight where it is close, written into the lightmap atlas.
    // Cloth does not block the sun: it colours it, so dyed sheets throw coloured light.
    function bakeSun() {
      const S = quality.tier >= 1 ? 2048 : 1024, MS = quality.maskSize, VS2 = 1024;
      const b = MAP.bounds, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 300);
      cam.position.set(cx, 0, cz).addScaledVector(SUN_DIR, 150); cam.up.set(0, 1, 0); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld();
      let ext = 0, zn = 1e9, zf = -1e9; const v = V3();
      for (const x of [b.x0 - 1, b.x1 + 1]) for (const y of [-0.5, b.y1 + 3]) for (const z of [b.z0 - 1, b.z1 + 1]) { v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse); ext = Math.max(ext, Math.abs(v.x), Math.abs(v.y)); zn = Math.min(zn, -v.z); zf = Math.max(zf, -v.z); }
      cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext; cam.near = zn - 1; cam.far = zf + 1; cam.updateProjectionMatrix();
      const rgba = (sz, depth, filter) => new THREE.WebGLRenderTarget(sz, sz, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: depth, generateMipmaps: false });
      const depthRT = rgba(S, true, THREE.NearestFilter), veilDepthRT = rgba(VS2, true, THREE.NearestFilter), tintRT = rgba(VS2, false, THREE.LinearFilter);
      const depthVS = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }";
      const depthMat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: depthVS, fragmentShader: PACK_GLSL + "void main(){ gl_FragColor = packDepth(gl_FragCoord.z); }" });
      const depthCut = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { uMap: { value: textures.leaf.a } }, vertexShader: depthVS, fragmentShader: PACK_GLSL + "uniform sampler2D uMap; varying vec2 vUv; void main(){ if (texture2D(uMap, vUv).a < 0.5) discard; gl_FragColor = packDepth(gl_FragCoord.z); }" });
      const tintMat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
        vertexShader: "attribute vec3 aCol; varying vec3 vC; void main(){ vC = aCol; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }",
        fragmentShader: "varying vec3 vC; void main(){ vec3 t = pow(clamp(vC, 0.0, 1.0), vec3(0.6)); float l = max(t.r, max(t.g, t.b)); gl_FragColor = vec4(mix(vec3(l), t, 1.35) * 0.78, 1.0); }" });
      const ds = new THREE.Scene(), vs = new THREE.Scene(), ts = new THREE.Scene();
      for (const m of world.casters) { const k = new THREE.Mesh(m.geometry, m === world.props.leaf ? depthCut : depthMat); k.frustumCulled = false; ds.add(k); }
      for (const m of world.veils) { const k = new THREE.Mesh(m.geometry, depthMat); k.frustumCulled = false; vs.add(k); const t = new THREE.Mesh(m.geometry, tintMat); t.frustumCulled = false; ts.add(t); }
      const oldClear = renderer.getClearColor(COL(0)).clone(), oldA = renderer.getClearAlpha();
      renderer.setClearColor(0xffffff, 1);
      renderer.setRenderTarget(depthRT); renderer.clear(); renderer.render(ds, cam);
      renderer.setRenderTarget(veilDepthRT); renderer.clear(); renderer.render(vs, cam);
      renderer.setRenderTarget(tintRT); renderer.clear(); renderer.render(ts, cam);
      U.uDepthMap.value = depthRT.texture; U.uDepthTexel.value = 1 / S; U.uVeilDepth.value = veilDepthRT.texture; U.uVeilTint.value = tintRT.texture;
      U.uSunMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
      // Bake the filtered shadow into atlas space.
      const mk = () => rgba(MS, false, THREE.LinearFilter);
      let A = mk(), B = mk();
      const bakeMat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, depthTest: false, depthWrite: false,
        uniforms: { uDepthMap: U.uDepthMap, uVeilDepth: U.uVeilDepth, uVeilTint: U.uVeilTint, uSunMat: U.uSunMat, uSunDir: U.uSunDir, uWorldPerUv: { value: ext * 2 }, uRange: { value: cam.far - cam.near } },
        vertexShader: "attribute vec2 aUv2; varying vec3 vW, vN; void main(){ vW = position; vN = normal; gl_Position = vec4(aUv2 * 2.0 - 1.0, 0.0, 1.0); }",
        fragmentShader: PACK_GLSL + `
uniform sampler2D uDepthMap, uVeilDepth, uVeilTint; uniform mat4 uSunMat; uniform vec3 uSunDir; uniform float uWorldPerUv, uRange;
varying vec3 vW, vN;
vec2 vogel(int i, float n, float rot){ float r = sqrt((float(i) + 0.5) / n), a = float(i) * 2.39996323 + rot; return vec2(cos(a), sin(a)) * r; }
void main(){
  vec3 N = normalize(vN); float ndl = dot(N, uSunDir);
  if (ndl <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 p = vW + N * (0.03 + 0.07 * (1.0 - ndl));
  vec4 l = uSunMat * vec4(p, 1.0); vec2 uv = l.xy; float z = l.z - 0.00012;
  float rot = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
  float sum = 0.0, cnt = 0.0, sr = 1.1 / uWorldPerUv;
  for (int i = 0; i < 24; i++) { float d = unpackDepth(texture2D(uDepthMap, uv + vogel(i, 24.0, rot) * sr)); if (d < z) { sum += d; cnt += 1.0; } }
  float vis = 1.0;
  if (cnt > 0.5) {
    float gap = (z - sum / cnt) * uRange;
    float pen = clamp(gap * 0.042, 0.035, 0.6) / uWorldPerUv;
    vis = 0.0;
    for (int i = 0; i < 48; i++) vis += step(z, unpackDepth(texture2D(uDepthMap, uv + vogel(i, 48.0, rot) * pen)));
    vis /= 48.0;
  }
  // Coloured light through cloth, softened by how far below the cloth this point is.
  vec3 tint = vec3(0.0); float vz = unpackDepth(texture2D(uVeilDepth, uv));
  float tr = clamp((z - vz) * uRange * 0.05, 0.05, 0.3) / uWorldPerUv;
  for (int i = 0; i < 16; i++) { vec2 o = vogel(i, 16.0, rot) * tr; tint += z > unpackDepth(texture2D(uVeilDepth, uv + o)) + 0.0015 ? texture2D(uVeilTint, uv + o).rgb : vec3(1.0); }
  gl_FragColor = vec4(vis * tint / 16.0, 1.0);
}`,
      });
      const bs = new THREE.Scene();
      for (const m of world.lm) { const k = new THREE.Mesh(m.geometry, bakeMat); k.frustumCulled = false; bs.add(k); }
      renderer.setRenderTarget(A); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(bs, cam);
      // Spread into the texels no triangle covered, so filtering at chart edges finds real values.
      const VS = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
      const dil = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { tSrc: { value: null }, uT: { value: 1 / MS } }, vertexShader: VS, fragmentShader: `
varying vec2 vUv; uniform sampler2D tSrc; uniform float uT;
void main(){
  vec4 c = texture2D(tSrc, vUv);
  if (c.a > 0.5) { gl_FragColor = c; return; }
  vec4 s = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec4 t = texture2D(tSrc, vUv + vec2(float(x), float(y)) * uT); if (t.a > 0.5) s += vec4(t.rgb, 1.0); }
  gl_FragColor = s.a > 0.0 ? vec4(s.rgb / s.a, 1.0) : vec4(0.0);
}` });
      // A light blur inside the valid area takes the sampling grain off the penumbrae.
      const blur = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { tSrc: { value: null }, uT: { value: 1 / MS } }, vertexShader: VS, fragmentShader: `
varying vec2 vUv; uniform sampler2D tSrc; uniform float uT;
void main(){
  vec4 c = texture2D(tSrc, vUv); if (c.a < 0.5) { gl_FragColor = c; return; }
  vec3 s = c.rgb * 4.0; float w = 4.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { if (x == 0 && y == 0) continue; vec4 t = texture2D(tSrc, vUv + vec2(float(x), float(y)) * uT); float k = t.a > 0.5 ? (x == 0 || y == 0 ? 2.0 : 1.0) : 0.0; s += t.rgb * k; w += k; }
  gl_FragColor = vec4(s / w, 1.0);
}` });
      const run = (m) => { m.uniforms.tSrc.value = A.texture; post.pass(m, B); const t = A; A = B; B = t; };
      run(blur); for (let i = 0; i < 3; i++) run(dil);
      renderer.setRenderTarget(null); renderer.setClearColor(oldClear, oldA);
      U.uSunMask.value = A.texture;
      B.dispose(); depthMat.dispose(); depthCut.dispose(); tintMat.dispose(); bakeMat.dispose(); dil.dispose(); blur.dispose();
      world.sunCam = cam; world.depthRT = depthRT; world.maskRT = A;
    }
    // Where the four bodies are, for the capsule shadows.
    function updateCapsules() {
      for (let i = 0; i < 4; i++) {
        const e = ents[i], a = U.uCapA.value[i], b = U.uCapB.value[i];
        const on = G.started && (e.alive || e.dieT < 0.6);
        if (!on) { b.w = 0; continue; }
        const k = lerp(1, 0.74, e.crouchAmt), fade = e.alive ? 1 : clamp01(1 - e.dieT / 0.6);
        a.set(e.x, e.y + 0.3, e.z, fade); b.set(e.x, e.y + 1.42 * k, e.z, 0.27);
      }
    }

    /* ================================================================ *
     * PROPS
     * Everything the map places that is not architecture: awnings, cloth on lines and
     * racks, the pigment store's goods, barrels, sacks, pots, a cart, a stall, palms.
     * All of it is modelled here in code and merged into a handful of meshes.
     * ================================================================ */
    // A small mesh builder: transform, colour, then boxes, tubes, lathes and bent sheets.
    function GB() {
      const pos = [], nrm = [], uv = [], col = [], wind = [], idx = [], matA = [];
      let mr = 0.7, mm = 0, ew = 0, eh = 0;
      const m = new THREE.Matrix4(), nm = new THREE.Matrix3(), q = new THREE.Quaternion(), eu = new THREE.Euler(), p = V3(), s = V3(1, 1, 1), v = V3(), n = V3();
      let c = [1, 1, 1], w = 0, cfn = null, sk = null; const skI = [], skW = [];
      const g = {
        count: () => pos.length / 3,
        color(r, gg, b) { c = Array.isArray(r) ? r : [r, gg, b]; return g; },
        hex(h) { const k = COL(h); c = [k.r, k.g, k.b]; return g; },
        wind(x) { w = x; return g; },
        mat(rough, metal) { mr = rough; mm = metal || 0; return g; },
        // A colour that depends on where the vertex is (in the part's own space, before at()): fn(x, y, z) -> [r, g, b], or null to stop.
        shade(fn) { cfn = fn; return g; },
        // Which bone moves what follows: one bone, or two with fn(x, y, z) -> how much of the second (0..1), judged where the vertex ends up.
        skin(a, b, fn) { sk = [a, b === undefined ? a : b, fn || null]; return g; },
        at(x, y, z, ry, rx, rz, sc) { eu.set(rx || 0, ry || 0, rz || 0, "YXZ"); q.setFromEuler(eu); p.set(x, y, z); if (Array.isArray(sc)) s.set(sc[0], sc[1], sc[2]); else s.setScalar(sc === undefined ? 1 : sc); m.compose(p, q, s); nm.getNormalMatrix(m); return g; },
        vert(x, y, z, nx, ny, nz, u, vv, ww) { const cc = cfn ? cfn(x, y, z) : c; v.set(x, y, z).applyMatrix4(m); n.set(nx, ny, nz).applyMatrix3(nm).normalize(); pos.push(v.x, v.y, v.z); nrm.push(n.x, n.y, n.z); uv.push(u, vv); col.push(cc[0], cc[1], cc[2]); wind.push(ww === undefined ? w : ww); matA.push(mr, mm, ew, eh);
          if (sk) { const k = sk[2] ? clamp01(sk[2](v.x, v.y, v.z)) : 0; skI.push(sk[0], sk[1], 0, 0); skW.push(1 - k, k, 0, 0); }
          return pos.length / 3 - 1; },
        tri(a, b, d) { idx.push(a, b, d); },
        // us, vs: the face's size (its uv runs 0..us, 0..vs). we, he: the same sizes again when the face's
        // edges across u (and v) are real edges of the part, so the shader can wear them.
        quad(a, b, d, e, nx, ny, nz, us, vs, we, he) { ew = we || 0; eh = he || 0; const i = g.vert(a[0], a[1], a[2], nx, ny, nz, 0, 0); g.vert(b[0], b[1], b[2], nx, ny, nz, us || 1, 0); g.vert(d[0], d[1], d[2], nx, ny, nz, us || 1, vs || 1); g.vert(e[0], e[1], e[2], nx, ny, nz, 0, vs || 1); idx.push(i, i + 1, i + 2, i, i + 2, i + 3); ew = 0; eh = 0; },
        box(x0, y0, z0, x1, y1, z1) {
          const X = x1 - x0, Y = y1 - y0, Z = z1 - z0;
          g.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, Z, Y, Z, Y); g.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, Z, Y, Z, Y);
          g.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, X, Z, X, Z); g.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, X, Z, X, Z);
          g.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, X, Y, X, Y); g.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, X, Y, X, Y);
          return g;
        },
        // A surface of revolution around y: profile is [[radius, y], ...], bottom to top.
        lathe(prof, seg) {
          const base = pos.length / 3, P = prof.length;
          for (let j = 0; j < P; j++) {
            const a = prof[Math.max(0, j - 1)], b = prof[Math.min(P - 1, j + 1)]; let tx = b[0] - a[0], ty = b[1] - a[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
            for (let i = 0; i <= seg; i++) { const ang = i / seg * TAU, cs = Math.cos(ang), sn = Math.sin(ang); g.vert(prof[j][0] * cs, prof[j][1], prof[j][0] * sn, ty * cs, -tx, ty * sn, i / seg * 2, prof[j][1]); }
          }
          for (let j = 0; j < P - 1; j++) for (let i = 0; i < seg; i++) { const a = base + j * (seg + 1) + i, b = a + 1, d = a + seg + 1, e = d + 1; idx.push(a, d, b, b, d, e); }
          return g;
        },
        // A tube along points (each [x, y, z]) with one radius or one per point.
        // side (optional): a direction the rings keep to one side, for tubes that curl through the vertical.
        tube(pts, r, seg, side) {
          const base = pos.length / 3, t = V3(), up = V3(), sd = V3(), bn = V3();
          for (let j = 0; j < pts.length; j++) {
            const a = pts[Math.max(0, j - 1)], b = pts[Math.min(pts.length - 1, j + 1)];
            t.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
            if (side) { sd.set(side[0], side[1], side[2]); sd.addScaledVector(t, -sd.dot(t)).normalize(); }
            else { up.set(Math.abs(t.y) > 0.9 ? 1 : 0, Math.abs(t.y) > 0.9 ? 0 : 1, 0); sd.crossVectors(t, up).normalize(); }
            bn.crossVectors(sd, t);
            const rr = Array.isArray(r) ? r[j] : r;
            for (let i = 0; i <= seg; i++) { const ang = i / seg * TAU, cs = Math.cos(ang), sn = Math.sin(ang); g.vert(pts[j][0] + (sd.x * cs + bn.x * sn) * rr, pts[j][1] + (sd.y * cs + bn.y * sn) * rr, pts[j][2] + (sd.z * cs + bn.z * sn) * rr, sd.x * cs + bn.x * sn, sd.y * cs + bn.y * sn, sd.z * cs + bn.z * sn, i / seg, j); }
          }
          for (let j = 0; j < pts.length - 1; j++) for (let i = 0; i < seg; i++) { const a = base + j * (seg + 1) + i, b = a + 1, d = a + seg + 1, e = d + 1; idx.push(a, d, b, b, d, e); }
          return g;
        },
        // A sheet: fn(u, v) -> [x, y, z, wind]; smooth normals from its own shape.
        sheet(nu, nv, fn, us, vs) {
          const base = pos.length / 3, P = [];
          for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P.push(fn(i / nu, j / nv));
          const at = (i, j) => P[clamp(j, 0, nv) * (nu + 1) + clamp(i, 0, nu)];
          for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
            const a = at(i - 1, j), b = at(i + 1, j), d = at(i, j - 1), e = at(i, j + 1), pt = at(i, j);
            const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = e[0] - d[0], vy = e[1] - d[1], vz = e[2] - d[2];
            g.vert(pt[0], pt[1], pt[2], uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx, i / nu * (us || 1), j / nv * (vs || 1), pt[3] || 0);
          }
          for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = base + j * (nu + 1) + i, b = a + 1, d = a + nu + 1, e = d + 1; idx.push(a, b, d, b, e, d); }
          return g;
        },
        cone(r, h, seg) { return g.lathe([[r, 0], [r * 0.5, h * 0.52], [0.004, h]], seg || 10); },
        // Cross-sections along z joined into a skin: sections = [[z, [[x, y], ...]], ...], all with the same number of points
        // going counter-clockwise seen from +z. Flat-shaded per side unless smooth is set. Capped at both ends.
        loft(sections, smooth) {
          const n = sections[0][1].length, S = sections.length;
          for (let k = 0; k < S - 1; k++) {
            const [z0, a] = sections[k], [z1, b] = sections[k + 1];
            for (let i = 0; i < n; i++) {
              const j = (i + 1) % n, p0 = a[i], p1 = a[j], q0 = b[i], q1 = b[j];
              // Outward normal of this side: the edge turned a quarter turn, tipped by the taper.
              let ex = p1[0] - p0[0], ey = p1[1] - p0[1]; const el = Math.hypot(ex, ey) || 1; ex /= el; ey /= el;
              let nx = ey, ny = -ex, nz = 0;
              const taper = ((q0[0] - p0[0]) * nx + (q0[1] - p0[1]) * ny) / (z1 - z0 || 1e-6); nz = -taper;
              const A = [p0[0], p0[1], z0], B = [p1[0], p1[1], z0], C = [q1[0], q1[1], z1], D = [q0[0], q0[1], z1];
              if (smooth) {
                const sn = (pts, i2) => { const pr = pts[(i2 + n - 1) % n], nx2 = pts[(i2 + 1) % n]; let tx = nx2[0] - pr[0], ty = nx2[1] - pr[1]; const tl = Math.hypot(tx, ty) || 1; return [ty / tl, -tx / tl, nz]; };
                const na = sn(a, i), nb = sn(a, j), nc = sn(b, j), nd = sn(b, i);
                const i0 = g.vert(A[0], A[1], A[2], na[0], na[1], na[2], i / n, z0); g.vert(B[0], B[1], B[2], nb[0], nb[1], nb[2], (i + 1) / n, z0); g.vert(C[0], C[1], C[2], nc[0], nc[1], nc[2], (i + 1) / n, z1); g.vert(D[0], D[1], D[2], nd[0], nd[1], nd[2], i / n, z1);
                if (z1 > z0) idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3); else idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
              } else if (z1 > z0) g.quad(A, B, C, D, nx, ny, nz, el, Math.abs(z1 - z0), el, 0); else g.quad(B, A, D, C, nx, ny, nz, el, Math.abs(z1 - z0), el, 0);
            }
          }
          const cap = (sec, dir) => { const [z, pts] = sec; let cx = 0, cy = 0; for (const q of pts) { cx += q[0] / n; cy += q[1] / n; } const c0 = g.vert(cx, cy, z, 0, 0, dir, 0.5, 0.5); const b0 = pos.length / 3; for (const q of pts) g.vert(q[0], q[1], z, 0, 0, dir, q[0], q[1]); for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (dir > 0) idx.push(c0, b0 + i, b0 + j); else idx.push(c0, b0 + j, b0 + i); } };
          const asc = sections[S - 1][0] > sections[0][0];
          cap(sections[0], asc ? -1 : 1); cap(sections[S - 1], asc ? 1 : -1);
          return g;
        },
        // A box with its four long edges (along z) cut off, so light has an edge to catch.
        cbox(x0, y0, z0, x1, y1, z1, ch) { const c2 = ch === undefined ? Math.min(x1 - x0, y1 - y0) * 0.18 : ch; const pr = [[x0 + c2, y0], [x1 - c2, y0], [x1, y0 + c2], [x1, y1 - c2], [x1 - c2, y1], [x0 + c2, y1], [x0, y1 - c2], [x0, y0 + c2]]; return g.loft([[z0, pr], [z1, pr]]); },
        // A round bar along z.
        rod(x, y, z0, z1, r, seg) { const n2 = seg || 10, pr = Array.from({ length: n2 }, (_, i) => [x + Math.cos(i / n2 * TAU) * r, y + Math.sin(i / n2 * TAU) * r]); return g.loft([[z0, pr], [z1, pr]], true); },
        // A 2D outline (x = across, y = thickness direction) carried along a path that lies in the y-z plane.
        sweep(path, prof) {
          const secs = path.map((pt, k) => { const a = path[Math.max(0, k - 1)], b = path[Math.min(path.length - 1, k + 1)]; let ty = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(ty, tz) || 1; ty /= tl; tz /= tl; return { pt, ny: -tz, nz: ty }; });
          const n = prof.length;
          for (let k = 0; k < secs.length - 1; k++) for (let i = 0; i < n; i++) {
            const j = (i + 1) % n, s0 = secs[k], s1 = secs[k + 1];
            const P = (sx, q) => [q[0], sx.pt[0] + sx.ny * q[1], sx.pt[1] + sx.nz * q[1]];
            const A = P(s0, prof[i]), B = P(s0, prof[j]), C = P(s1, prof[j]), D = P(s1, prof[i]);
            const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = D[0] - A[0], vy = D[1] - A[1], vz = D[2] - A[2];
            let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const nl = Math.hypot(nx, ny, nz) || 1;
            const pe = Math.hypot(prof[j][0] - prof[i][0], prof[j][1] - prof[i][1]);
            g.quad(A, B, C, D, nx / nl, ny / nl, nz / nl, pe, 1, pe, 0);
          }
          return g;
        },
        disc(r, y, seg) { const cI = g.vert(0, y, 0, 0, 1, 0, 0.5, 0.5); const b = pos.length / 3; for (let i = 0; i <= seg; i++) { const a = i / seg * TAU; g.vert(Math.cos(a) * r, y, Math.sin(a) * r, 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5); } for (let i = 0; i < seg; i++) idx.push(cI, b + i + 1, b + i); return g; },
        build() {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3)); geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(nrm), 3));
          geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uv), 2)); geo.setAttribute("aCol", new THREE.BufferAttribute(new Float32Array(col), 3)); geo.setAttribute("aWind", new THREE.BufferAttribute(new Float32Array(wind), 1));
          geo.setAttribute("aMat", new THREE.BufferAttribute(new Float32Array(matA), 4));
          if (skI.length) { geo.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint16Array(skI), 4)); geo.setAttribute("skinWeight", new THREE.BufferAttribute(new Float32Array(skW), 4)); }
          geo.setIndex(new THREE.BufferAttribute(pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
          return geo;
        },
      };
      g.at(0, 0, 0);
      return g;
    }
    // The same shape, mirrored across x (a left hand from a right hand).
    function mirrorX(geo) {
      const m = geo.clone(), p = m.attributes.position.array, n = m.attributes.normal.array, ix = m.index.array;
      for (let i = 0; i < p.length; i += 3) { p[i] = -p[i]; n[i] = -n[i]; }
      for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
      return m;
    }
    // Several meshes as one. Each item: { geo, off: [x, y, z] to move it, bone: the bone that carries it when it has no skin of its own }.
    function mergeGeos(list) {
      const size = { position: 3, normal: 3, uv: 2, aCol: 3, aWind: 1, aMat: 4 }, names = Object.keys(size);
      let nv = 0, ni = 0; for (const it of list) { nv += it.geo.attributes.position.count; ni += it.geo.index.count; }
      const out = new THREE.BufferGeometry(), arr = {}; for (const n of names) arr[n] = new Float32Array(nv * size[n]);
      const skin = list.some(it => it.geo.attributes.skinIndex || it.bone !== undefined), sI = skin ? new Uint16Array(nv * 4) : null, sW = skin ? new Float32Array(nv * 4) : null, idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
      let v0 = 0, i0 = 0;
      for (const it of list) {
        const ga = it.geo.attributes, n = ga.position.count, ix = it.geo.index.array;
        for (const nm of names) arr[nm].set(ga[nm].array, v0 * size[nm]);
        if (it.off) for (let i = 0; i < n; i++) { arr.position[(v0 + i) * 3] += it.off[0]; arr.position[(v0 + i) * 3 + 1] += it.off[1]; arr.position[(v0 + i) * 3 + 2] += it.off[2]; }
        if (skin) { if (ga.skinIndex) { sI.set(ga.skinIndex.array, v0 * 4); sW.set(ga.skinWeight.array, v0 * 4); } else for (let i = 0; i < n; i++) { sI[(v0 + i) * 4] = it.bone || 0; sW[(v0 + i) * 4] = 1; } }
        for (let i = 0; i < ix.length; i++) idx[i0 + i] = ix[i] + v0;
        v0 += n; i0 += ix.length;
      }
      for (const nm of names) out.setAttribute(nm, new THREE.BufferAttribute(arr[nm], size[nm]));
      if (skin) { out.setAttribute("skinIndex", new THREE.BufferAttribute(sI, 4)); out.setAttribute("skinWeight", new THREE.BufferAttribute(sW, 4)); }
      out.setIndex(new THREE.BufferAttribute(idx, 1));
      return out;
    }
    // Dye colours as cloth, as powder, and as light coming through cloth.
    // Indigo, saffron, madder, undyed; then the rarer ones: henna, walnut green, woad.
    const DYES = [[0.09, 0.17, 0.5], [0.86, 0.56, 0.1], [0.58, 0.13, 0.08], [0.88, 0.84, 0.74], [0.72, 0.33, 0.1], [0.3, 0.38, 0.18], [0.27, 0.42, 0.62]];
    const BLUES = [[0.1, 0.2, 0.62], [0.22, 0.4, 0.78], [0.5, 0.68, 0.9], [0.9, 0.9, 0.86], [0.06, 0.12, 0.42]];

    function buildProps() {
      const wood = GB(), paint = GB(), metal = GB(), cloth = GB(), burlap = GB(), leaf = GB();
      const veilBoxes = [];
      const sack = (g, x, y, z, sc, r, open, dye) => {
        g.at(x, y, z, r() * TAU, (r() - 0.5) * 0.16, (r() - 0.5) * 0.16, [sc * (0.9 + r() * 0.25), sc * (0.85 + r() * 0.3), sc]).color(0.8 + r() * 0.2, 0.78 + r() * 0.16, 0.7 + r() * 0.12);
        g.lathe(open ? [[0.02, 0], [0.24, 0.015], [0.31, 0.14], [0.3, 0.36], [0.27, 0.47], [0.285, 0.5], [0.27, 0.53], [0.23, 0.5]] : [[0.02, 0], [0.24, 0.015], [0.31, 0.14], [0.3, 0.36], [0.2, 0.5], [0.08, 0.55], [0.11, 0.6], [0.02, 0.62]], 10);
        if (open) { const d = DYES[dye % DYES.length]; paint.at(x, y + 0.44 * sc, z, 0, 0, 0, sc).color(d).cone(0.25, 0.16, 12); }
      };
      const bowlCone = (x, y, z, sc, dye) => {
        paint.at(x, y, z, 0, 0, 0, sc).color(0.62, 0.36, 0.22).lathe([[0.05, 0], [0.11, 0.01], [0.17, 0.07], [0.18, 0.1], [0.165, 0.1], [0.15, 0.07]], 12);
        paint.color(DYES[dye % DYES.length]).at(x, y + 0.07 * sc, z, 0, 0, 0, sc).cone(0.155, 0.2, 12);
      };
      const barrel = (x, y, z, r, k) => {
        const tones = [[0.16, 0.3, 0.55], [0.55, 0.14, 0.1], [0.3, 0.32, 0.3], [0.62, 0.5, 0.2], [0.2, 0.42, 0.36]];
        metal.at(x, y, z, r() * TAU, 0, 0, 1).color(tones[k % tones.length]);
        metal.lathe([[0.02, 0.0], [0.285, 0.0], [0.295, 0.02], [0.295, 0.29], [0.31, 0.3], [0.295, 0.31], [0.295, 0.59], [0.31, 0.6], [0.295, 0.61], [0.295, 0.88], [0.3, 0.9], [0.285, 0.92], [0.27, 0.9], [0.02, 0.9]], 14);
      };
      const jar = (x, y, z, sc, r) => { paint.at(x, y, z, r() * TAU, 0, 0, sc).color(0.6 + r() * 0.1, 0.34 + r() * 0.06, 0.2 + r() * 0.05).lathe([[0.02, 0], [0.13, 0.01], [0.24, 0.16], [0.27, 0.34], [0.22, 0.52], [0.13, 0.6], [0.12, 0.66], [0.16, 0.7], [0.15, 0.72], [0.1, 0.68]], 12); };
      const pole = (g, a, b, r) => g.tube([a, b], r, 6);

      for (const p of MAP.props) {
        const r = rng((p.seed || 1) * 7919 + (p.type.length * 131));
        if (p.type === "awning") {
          // Canvas from the wall out over the door, with a valance, striped in a dye and cream.
          const d = DYES[p.dye % DYES.length], cream = [0.9, 0.86, 0.76];
          const horiz = p.side === "e" || p.side === "w", sgn = p.side === "e" || p.side === "s" ? 1 : -1;
          const P = (a, o, y) => (horiz ? [p.plane + sgn * o, y, a] : [a, y, p.plane + sgn * o]);
          const n = Math.max(3, Math.round(p.w / 0.32)), drop = 0.48;
          for (let i = 0; i < n; i++) {
            const a0 = p.c - p.w / 2 + p.w * i / n, a1 = p.c - p.w / 2 + p.w * (i + 1) / n;
            cloth.at(0, 0, 0).color(i % 2 ? cream : d);
            cloth.sheet(1, 4, (u, v) => { const a = a0 + (a1 - a0) * u, o = 0.04 + p.out * v, y = p.y - drop * v - Math.sin(v * PI) * 0.05; const q = P(a, o, y); q.push(0.15 * v); return q; });
            cloth.sheet(1, 1, (u, v) => { const a = a0 + (a1 - a0) * u, q = P(a, 0.04 + p.out, p.y - drop - 0.24 * v); q.push(0.3 + 0.7 * v); return q; });
          }
          metal.at(0, 0, 0).color(0.25, 0.25, 0.27);
          for (const a of [p.c - p.w / 2 + 0.05, p.c + p.w / 2 - 0.05]) { pole(metal, P(a, 0.02, p.y - 1.25), P(a, 0.04 + p.out, p.y - drop), 0.015); pole(metal, P(a, 0.02, p.y), P(a, 0.04 + p.out, p.y - drop), 0.012); }
          pole(metal, P(p.c - p.w / 2, 0.04 + p.out, p.y - drop), P(p.c + p.w / 2, 0.04 + p.out, p.y - drop), 0.014);
        } else if (p.type === "clothline") {
          // A rope with a little sag, and lengths of dyed cloth pegged along it.
          const L = p.x1 - p.x, sag = 0.22, yAt = (x) => p.y - sag * 4 * ((x - p.x) / L) * (1 - (x - p.x) / L);
          const pts = []; for (let i = 0; i <= 10; i++) { const x = p.x + L * i / 10; pts.push([x, yAt(x), p.z]); }
          paint.at(0, 0, 0).color(0.55, 0.48, 0.38).tube(pts, 0.012, 4);
          const slot = L / p.n;
          for (let i = 0; i < p.n; i++) {
            if (r() < 0.14) continue;                                     // a gap where a length was taken down
            const wide = r() < 0.18, w2 = wide ? Math.min(1.9, slot * 0.92) : Math.min(0.95, slot * (0.42 + r() * 0.2)), cx = p.x + slot * (i + 0.5) + (r() - 0.5) * slot * 0.2, len = wide ? 1.5 + r() * 0.7 : 1.7 + r() * 1.8;
            // Mostly the four dyes of the yard; now and then one of the rarer ones.
            const d = p.blue ? BLUES[r.int(BLUES.length)] : DYES[r() < 0.86 ? r.int(4) : 4 + r.int(3)], zo = (r() - 0.5) * 0.06;
            cloth.at(0, 0, 0).color(d[0] * (0.9 + r() * 0.2), d[1] * (0.9 + r() * 0.2), d[2] * (0.9 + r() * 0.2));
            cloth.sheet(6, 9, (u, v) => { const x = cx - w2 / 2 + w2 * u * (1 - 0.04 * Math.sin(v * PI)); return [x, yAt(x) - len * v - Math.sin(u * PI) * 0.05 * v + Math.sin(u * PI * 3 + i) * 0.015 * v, p.z + zo + Math.sin(u * 9 + i * 2) * (0.03 + 0.05 * v), v * v]; }, w2, len);
          }
        } else if (p.type === "skeins") {
          // A pole out from the wall, hung with hanks of dyed wool.
          const sgn = p.side === "e" ? 1 : -1, len = 1.5;
          wood.at(0, 0, 0).color(0.66, 0.56, 0.46); pole(wood, [p.x, p.y, p.z], [p.x + sgn * len, p.y + 0.12, p.z], 0.026); pole(wood, [p.x, p.y - 0.55, p.z], [p.x + sgn * len * 0.6, p.y + 0.05, p.z], 0.018);
          for (let i = 0; i < p.n; i++) {
            const o = 0.22 + (len - 0.3) * i / (p.n - 1), d = DYES[r() < 0.8 ? r.int(4) : 4 + r.int(3)], ln = 0.62 + r() * 0.3, k = 0.85 + r() * 0.3;
            paint.at(p.x + sgn * o, p.y + 0.09 * (o / len) - ln, p.z + (r() - 0.5) * 0.05, r() * TAU, (r() - 0.5) * 0.12, (r() - 0.5) * 0.12, [k, 1, k]).color(d[0] * (0.85 + r() * 0.3), d[1] * (0.85 + r() * 0.3), d[2] * (0.85 + r() * 0.3));
            paint.lathe([[0.012, 0], [0.07, 0.04], [0.095, 0.2], [0.085, ln * 0.6], [0.05, ln * 0.88], [0.022, ln]], 8);
          }
        } else if (p.type === "tower") {
          // The old watchtower: a square shaft, a gallery, a lantern and a small dome.
          paint.at(p.x, p.y, p.z).color(0.86, 0.8, 0.68); paint.box(-2, 0, -2, 2, p.h * 0.78, 2); paint.color(0.8, 0.73, 0.6).box(-2.35, p.h * 0.78, -2.35, 2.35, p.h * 0.8, 2.35); paint.color(0.9, 0.85, 0.74).box(-1.2, p.h * 0.8, -1.2, 1.2, p.h * 0.93, 1.2);
          for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; paint.box(Math.cos(a) * 2.25 - 0.16, p.h * 0.8, Math.sin(a) * 2.25 - 0.16, Math.cos(a) * 2.25 + 0.16, p.h * 0.83, Math.sin(a) * 2.25 + 0.16); }
          paint.at(p.x, p.y + p.h * 0.93, p.z).color(0.3, 0.52, 0.5).lathe([[1.25, 0], [1.2, 0.3], [0.95, 0.85], [0.5, 1.2], [0.12, 1.35], [0.06, 2.0], [0.0, 2.05]], 14);
        } else if (p.type === "dome") {
          paint.at(p.x, p.y, p.z).color(0.9, 0.88, 0.82).lathe(Array.from({ length: 9 }, (_, i) => [Math.cos(i / 8 * PI / 2) * p.r, Math.sin(i / 8 * PI / 2) * p.r * 0.8]), 18);
        } else if (p.type === "rack") {
          const c = Math.cos(p.ry), s = Math.sin(p.ry), hl = p.len / 2, top = 2.0;
          const W = (a, y, o) => [p.x + c * a + s * o, p.y + y, p.z - s * a + c * o];
          wood.at(0, 0, 0).color(0.7, 0.6, 0.5);
          for (const a of [-hl, hl]) { pole(wood, W(a, 0, 0.45), W(a, top, 0), 0.03); pole(wood, W(a, 0, -0.45), W(a, top, 0), 0.03); }
          pole(wood, W(-hl - 0.15, top, 0), W(hl + 0.15, top, 0), 0.028);
          const d = DYES[r.int(4)], d2 = DYES[r.int(DYES.length)];
          for (const [o, dd, a0, a1] of [[0.05, d, -hl + 0.1, hl * 0.15], [-0.05, d, -hl + 0.1, hl * 0.15], [0.05, d2, hl * 0.2, hl - 0.1], [-0.05, d2, hl * 0.2, hl - 0.1]]) {
            cloth.at(0, 0, 0).color(dd);
            cloth.sheet(4, 6, (u, v) => { const q = W(a0 + (a1 - a0) * u, top - 1.72 * v, o * (1 + 2.2 * v) + Math.sin(u * 9) * 0.03 * v); q.push(v * v * 0.8); return q; }, a1 - a0, 1.7);
          }
        } else if (p.type === "leanto") {
          // The pigment store's roof: planks on rafters, sloping down from the wall.
          const n = Math.round((p.x1 - p.x) / 0.32);
          for (let i = 0; i < n; i++) { const x0 = p.x + (p.x1 - p.x) * i / n, x1 = p.x + (p.x1 - p.x) * (i + 1) / n - 0.015, t = 0.75 + r() * 0.3; wood.at(0, 0, 0).color(t, t * 0.96, t * 0.9); wood.sheet(1, 1, (u, v) => [x0 + (x1 - x0) * u, p.y1 - (p.y1 - p.y) * v, p.z + (p.z1 - p.z) * v + 0, 0], 0.3, 2.9); wood.sheet(1, 1, (u, v) => [x1 - (x1 - x0) * u, p.y1 - 0.035 - (p.y1 - p.y) * v, p.z + (p.z1 - p.z) * v, 0], 0.3, 2.9); }
          wood.color(0.6, 0.52, 0.44); for (const x of [p.x + 0.5, (p.x + p.x1) / 2, p.x1 - 0.5]) pole(wood, [x, p.y1 - 0.1, p.z + 0.05], [x, p.y - 0.06, p.z1 - 0.1], 0.05);
        } else if (p.type === "shelfgoods") {
          for (const y of p.ys) for (const z of p.zs) for (let x = p.x0 + 0.25; x < p.x1 - 0.2;) {
            const k = r();
            if (p.sacks && k < 0.45) { sack(burlap, x + 0.1, y, z, 0.62, r, r() < 0.5, r.int(6)); x += 0.5; }
            else if (k < 0.75) { bowlCone(x, y, z, 0.95 + r() * 0.3, r.int(7)); x += 0.42 + r() * 0.1; }
            else if (k < 0.9) { jar(x, y, z, 0.62, r); x += 0.4; }
            else { const d = DYES[r.int(DYES.length)]; cloth.at(x + 0.1, y, z, (r() - 0.5) * 0.3).color(d); for (let b = 0; b < 3; b++) cloth.box(-0.22, b * 0.075, -0.16, 0.22, b * 0.075 + 0.07, 0.16); x += 0.62; }
            x += r() * 0.25;
          }
        } else if (p.type === "barrels") {
          for (let i = 0; i < p.n; i++) { const a = i * 2.4 + r(), d = i === 0 ? 0 : 0.34 + r() * 0.1; barrel(p.x + Math.cos(a) * d, p.y, p.z + Math.sin(a) * d * 0.9, r, r.int(5)); }
        } else if (p.type === "sacks") {
          for (let i = 0; i < p.n; i++) { const a = i * 1.9 + r(), d = i === 0 ? 0 : 0.42 + r() * 0.2; sack(burlap, p.x + Math.cos(a) * d, p.y + (i > 3 ? 0.42 : 0), p.z + Math.sin(a) * d * 0.7, 0.95 + r() * 0.2, r, i < 2, r.int(6)); }
        } else if (p.type === "pots") {
          for (let i = 0; i < p.n; i++) {
            const x = p.x + (i - (p.n - 1) / 2) * 0.48, z = p.z + (r() - 0.5) * 0.12, sc = 0.7 + r() * 0.35;
            jar(x, p.y, z, sc, r);
            if (r() < 0.6) { leaf.at(x, p.y + 0.66 * sc, z, r() * TAU).color(0.75 + r() * 0.3, 0.9 + r() * 0.2, 0.7); for (let f = 0; f < 6; f++) { const a = f / 6 * TAU + r(), ln = 0.4 + r() * 0.25; leaf.sheet(1, 4, (u, v) => [Math.cos(a) * ln * v + Math.sin(a) * (u - 0.5) * 0.16, Math.sin(v * 2.2) * ln * 0.55, Math.sin(a) * ln * v - Math.cos(a) * (u - 0.5) * 0.16, v * 0.6]); } }
          }
        } else if (p.type === "cart") {
          const A = (x, y, z) => [x, y, z];
          wood.at(p.x, p.y, p.z, p.ry).color(0.85, 0.75, 0.62);
          wood.box(-0.95, 0.52, -0.5, 0.95, 0.6, 0.5); wood.box(-0.95, 0.6, -0.5, 0.95, 0.86, -0.46); wood.box(-0.95, 0.6, 0.46, 0.95, 0.86, 0.5); wood.box(-0.95, 0.6, -0.5, -0.91, 0.86, 0.5);
          pole(wood, A(0.9, 0.58, -0.42), A(1.75, 0.9, -0.42), 0.028); pole(wood, A(0.9, 0.58, 0.42), A(1.75, 0.9, 0.42), 0.028); pole(wood, A(0.75, 0.5, 0), A(0.75, 0, 0), 0.03);
          for (const z of [-0.58, 0.58]) { metal.at(p.x, p.y, p.z, p.ry).color(0.2, 0.2, 0.22); metal.tube(Array.from({ length: 17 }, (_, i) => [-0.3 + Math.cos(i / 16 * TAU) * 0.4, 0.4 + Math.sin(i / 16 * TAU) * 0.4, z]), 0.035, 5); wood.color(0.7, 0.6, 0.5); for (let k = 0; k < 4; k++) pole(wood, A(-0.3 + Math.cos(k * PI / 4) * 0.38, 0.4 + Math.sin(k * PI / 4) * 0.38, z), A(-0.3 - Math.cos(k * PI / 4) * 0.38, 0.4 - Math.sin(k * PI / 4) * 0.38, z), 0.018); }
          const c2 = Math.cos(p.ry), s2 = Math.sin(p.ry);
          for (const [lx, lz, k] of [[-0.5, -0.15, 1], [0.05, 0.12, 0], [0.5, -0.1, 2], [-0.1, -0.25, 3]]) sack(burlap, p.x + c2 * lx + s2 * lz, p.y + 0.6, p.z - s2 * lx + c2 * lz, 0.8, r, k < 2, k);
        } else if (p.type === "stall") {
          wood.at(p.x, p.y, p.z, p.ry).color(0.8, 0.7, 0.58);
          wood.box(-1.2, 0.86, -0.55, 1.2, 0.93, 0.55); for (const [x, z] of [[-1.12, -0.48], [1.12, -0.48], [-1.12, 0.48], [1.12, 0.48]]) wood.box(x - 0.04, 0, z - 0.04, x + 0.04, z < 0 ? 2.25 : 2.0, z + 0.04);
          wood.box(-1.2, 0.3, -0.5, 1.2, 0.34, 0.5);
          const d = DYES[p.dye], cs = Math.cos(p.ry), sn = Math.sin(p.ry);
          const Wp = (lx, y, lz) => [p.x + cs * lx + sn * lz, p.y + y, p.z - sn * lx + cs * lz];
          for (let i = 0; i < 8; i++) { cloth.at(0, 0, 0).color(i % 2 ? [0.9, 0.86, 0.76] : d); cloth.sheet(1, 3, (u, v) => { const q = Wp(-1.3 + 2.6 * (i + u) / 8, 2.28 - 0.3 * v - Math.sin(v * PI) * 0.04, -0.62 + 1.3 * v); q.push(0.1); return q; }); cloth.sheet(1, 1, (u, v) => { const q = Wp(-1.3 + 2.6 * (i + u) / 8, 1.98 - 0.2 * v, 0.68); q.push(0.4 + 0.6 * v); return q; }); }
          for (let i = 0; i < 7; i++) { const q = Wp(-0.98 + i * 0.33, 0.93, (i % 2 ? 0.16 : -0.16)); bowlCone(q[0], q[1], q[2], 1.05, i); }
          for (let i = 0; i < 3; i++) { const q = Wp(-0.7 + i * 0.7, 0.34, 0); jar(q[0], q[1], q[2], 0.6, r); }
        } else if (p.type === "tank") {
          paint.at(p.x, p.y, p.z).color(0.82, 0.84, 0.86).lathe([[0.02, 0.85], [0.58, 0.85], [0.6, 0.9], [0.6, 2.0], [0.5, 2.2], [0.14, 2.28], [0.12, 2.34], [0.02, 2.34]], 16);
          metal.at(p.x, p.y, p.z).color(0.3, 0.3, 0.32); for (const [x, z] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) metal.box(x - 0.03, 0, z - 0.03, x + 0.03, 0.86, z + 0.03); metal.box(-0.5, 0.8, -0.5, 0.5, 0.85, 0.5);
        } else if (p.type === "palm") {
          // A leaning trunk ringed with old leaf bases, and a crown of arching fronds.
          const lean = (r() - 0.5) * 0.9, dir = r() * TAU, pts = [], rad = [];
          for (let i = 0; i <= 12; i++) { const t = i / 12, off = lean * t * t; pts.push([p.x + Math.cos(dir) * off, p.y + p.h * t, p.z + Math.sin(dir) * off]); rad.push(0.24 - 0.09 * t + (i % 2 ? 0.018 : 0)); }
          wood.at(0, 0, 0).color(0.7, 0.64, 0.58).tube(pts, rad, 9);
          const top = pts[12];
          for (let f = 0; f < 15; f++) {
            const a = f / 15 * TAU + r() * 0.3, up = 0.15 + r() * 0.75, len = 2.6 + r() * 0.9, wd = 0.85;
            leaf.at(0, 0, 0).color(0.8 + r() * 0.3, 0.9 + r() * 0.2, 0.75 + r() * 0.2);
            leaf.sheet(2, 7, (u, v) => { const d = len * v, y = up * d - 0.26 * d * d * (0.6 + up * 0.5), sx = -Math.sin(a) * (u - 0.5) * wd, sz = Math.cos(a) * (u - 0.5) * wd, fold = -Math.abs(u - 0.5) * 0.22; return [top[0] + Math.cos(a) * d + sx, top[1] + y + fold, top[2] + Math.sin(a) * d + sz, v * v * 0.55]; });
          }
        }
        if (p.type === "rack") veilBoxes.push(p);
      }
      const add = (g, mat, name, o) => { if (!g.count()) return null; const mesh = new THREE.Mesh(g.build(), mat); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; scene.add(mesh); world.props[name] = mesh; if (o && o.veil) world.veils.push(mesh); else world.casters.push(mesh); return mesh; };
      add(wood, dynMaterial({ map: textures.wood.a, tile: 1.6, vcol: true, rough: 0.8 }), "wood");
      add(paint, dynMaterial({ vcol: true, rough: 0.62 }), "paint");
      add(metal, dynMaterial({ map: textures.metal.a, tile: 2, vcol: true, rough: 0.42, metal: 0.55 }), "metal");
      add(burlap, dynMaterial({ map: textures.burlap.a, tile: 3, vcol: true, rough: 0.95 }), "burlap");
      add(cloth, dynMaterial({ map: textures.cloth.a, tile: 2.2, vcol: true, rough: 0.9, wind: true, double: true, thin: true }), "cloth", { veil: true });
      add(leaf, dynMaterial({ map: textures.leaf.a, vcol: true, rough: 0.6, wind: true, double: true, alphaTest: true, thin: true }), "leaf");
    }

    /* ================================================================ *
     * COLLISION
     * The walkable world is a height field with walls: boxes block you when they are too
     * tall to step onto, and whatever is low enough becomes the ground. Stairs are just
     * small boxes; the camera smooths the steps out.
     * ================================================================ */
    const BODY_R = 0.34, BODY_H = 1.8, BODY_H_CROUCH = 1.35, EYE_H = 1.62, EYE_H_CROUCH = 1.17, STEP_H = 0.46;
    const GRAVITY = 20, JUMP_V = 6.65;
    const BOXES = MAP.colliders.filter(c => c.t === 0 && !c.pass), RINGS = MAP.colliders.filter(c => c.t === 1), PITS = MAP.colliders.filter(c => c.t === 2);
    const VEILS = MAP.colliders.filter(c => c.t === 0 && c.pass);      // cloth: hides, but stops nothing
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
      const ux = dx / len || 1e-9, uy = dy / len || 1e-9, uz = dz / len || 1e-9;
      if (rayWorld(ax, ay, az, ux, uy, uz, len - 0.05, true) >= 0) return false;
      for (let i = 0; i < VEILS.length; i++) {
        const b = VEILS[i];
        let t0 = (b.x0 - ax) / ux, t1 = (b.x1 - ax) / ux; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } let lo = t0, hi = t1;
        t0 = (b.y0 - ay) / uy; t1 = (b.y1 - ay) / uy; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
        t0 = (b.z0 - az) / uz; t1 = (b.z1 - az) / uz; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
        if (lo <= hi && hi > 0 && lo < len - 0.05) return false;
      }
      return true;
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
     * THE WEAPON IN YOUR HANDS
     * Modelled in code, part by part, in metres: the muzzle points down -z, up is +y. Each
     * weapon is a body plus the parts that move (magazine, bolt or slide). Two gloved
     * hands hold it. Everything is lit by the place you are standing in.
     * ================================================================ */
    // Blued steel reads as a dark, slightly glossy coat; bare steel is the bright metal under it.
    const STEEL = [0.115, 0.116, 0.12], STEEL_L = [0.5, 0.5, 0.52], POLY = [0.06, 0.062, 0.067], POLY_L = [0.095, 0.097, 0.1], WOOD_R = [0.44, 0.18, 0.065], WOOD_D = [0.3, 0.17, 0.09], BRASS = [0.75, 0.55, 0.22];
    const rr = (x0, y0, x1, y1, r, n) => { const out = [], k = n || 3; const corner = (cx, cy, a0) => { for (let i = 0; i <= k; i++) { const a = a0 + (i / k) * PI / 2; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } }; corner(x1 - r, y0 + r, -PI / 2); corner(x1 - r, y1 - r, 0); corner(x0 + r, y1 - r, PI / 2); corner(x0 + r, y0 + r, PI); return out; };
    const scaleP = (p, sx, sy, ox, oy) => p.map(q => [q[0] * sx + (ox || 0), q[1] * sy + (oy || 0)]);
    const vmMat = () => dynMaterial({ vcol: true, vmat: true, vm: true });
    const LOOKS = [[[0.31, 0.235, 0.16], [0.44, 0.41, 0.32]], [[0.055, 0.057, 0.063], [0.085, 0.11, 0.19]]];     // glove and sleeve. Raiders: worn tan leather, khaki. Wardens: black, navy.

    // A right hand in a glove: wrist at the origin, fingers along -z, palm facing -y, thumb towards -x.
    // o.curl = how far the three joints of the fingers bend towards the palm, o.per = that, scaled per finger
    // (index first), o.thumb = [wrap, lift], o.arm = which way the forearm leaves the wrist.
    function handGeometry(glove, cuff, o) {
      const g = GB(), trim = [glove[0] * 0.45, glove[1] * 0.45, glove[2] * 0.45], palmC = [glove[0] * 0.7, glove[1] * 0.7, glove[2] * 0.7];
      const curl = o.curl || [1, 1.2, 0.7], per = o.per || [1, 1, 1, 1], T = o.thumb || [0.5, 0.3];
      const R = (x0, y0, x1, y1, r) => rr(x0, y0, x1, y1, r, 3);
      // Leather on the back, darker suede on the palm.
      const twoTone = (x, y) => { const k = clamp01((y + 0.006) / 0.012); return [lerp(palmC[0], glove[0], k), lerp(palmC[1], glove[1], k), lerp(palmC[2], glove[2], k)]; };
      g.mat(0.6, 0).shade(twoTone);
      g.loft([[0.01, R(-0.027, -0.021, 0.027, 0.019, 0.017)], [-0.02, R(-0.035, -0.02, 0.034, 0.016, 0.014)], [-0.05, R(-0.041, -0.018, 0.041, 0.014, 0.012)], [-0.08, R(-0.043, -0.015, 0.043, 0.013, 0.011)], [-0.098, R(-0.042, -0.011, 0.042, 0.011, 0.009)]], true);
      g.shade(null).color(palmC);
      // The ball of the thumb.
      g.tube([[-0.012, -0.012, -0.004], [-0.022, -0.015, -0.022], [-0.03, -0.014, -0.044], [-0.032, -0.01, -0.058]], [0.012, 0.0175, 0.0155, 0.008], 8);
      // A padded panel on the back, a guard over the knuckles, a strap at the wrist: what makes it a glove.
      g.color(trim).mat(0.45, 0);
      g.cbox(-0.027, 0.0118, -0.074, 0.027, 0.0185, -0.03, 0.0035);
      g.cbox(-0.04, 0.0085, -0.103, 0.04, 0.0165, -0.086, 0.004);
      g.loft([[-0.003, R(-0.0305, -0.0228, 0.0305, 0.0208, 0.0175)], [-0.024, R(-0.0375, -0.0222, 0.0365, 0.0182, 0.0145)]], true);
      g.color(cuff[0] * 0.5, cuff[1] * 0.5, cuff[2] * 0.5).mat(0.4, 0.3).cbox(-0.009, 0.018, -0.023, 0.009, 0.021, -0.007, 0.0012);
      g.color(glove).mat(0.6, 0);
      const F = [[-0.0315, 0.072, 0.0113], [-0.0105, 0.082, 0.0117], [0.0105, 0.077, 0.0111], [0.031, 0.06, 0.0099]];
      F.forEach(([bx, len, rad], fi) => {
        const k = per[fi], seg = [len * 0.45, len * 0.3, len * 0.25], bend = [curl[0] * k, curl[1] * k, curl[2] * k], pts = [], rs = [];
        let x = bx, y = -0.0005, z = -0.088, a = 0;
        pts.push([x, y, z + 0.016]); rs.push(rad * 0.98);
        pts.push([x, y, z]); rs.push(rad * 1.1);
        for (let s2 = 0; s2 < 3; s2++) for (let i = 1; i <= 3; i++) {
          a += bend[s2] * (i === 1 ? 0.6 : i === 2 ? 0.3 : 0.1);                // the bend sits at the joint
          y -= Math.sin(a) * seg[s2] / 3; z -= Math.cos(a) * seg[s2] / 3; x += (o.spread || 0) * (fi - 1.5) * 0.0011;
          pts.push([x, y, z]); rs.push(rad * (1 - 0.07 * s2) * (i === 3 && s2 < 2 ? 1.07 : 0.96));
        }
        y -= Math.sin(a) * rad * 0.55; z -= Math.cos(a) * rad * 0.55; pts.push([x, y, z]); rs.push(rad * 0.6);
        y -= Math.sin(a) * rad * 0.28; z -= Math.cos(a) * rad * 0.28; pts.push([x, y, z]); rs.push(rad * 0.06);
        g.tube(pts, rs, 8, [1, 0, 0]);
      });
      { // The thumb leaves the palm sideways and forwards, then wraps.
        const pts = [], rs = [], segs = [0.038, 0.031, 0.025];
        let x = -0.03, y = -0.011, z = -0.03, yaw = 1.0 - T[0] * 0.25, pit = -0.1 + T[1] * 0.5;
        pts.push([x + 0.013, y + 0.002, z + 0.016]); rs.push(0.015);
        pts.push([x, y, z]); rs.push(0.0155);
        for (let s2 = 0; s2 < 3; s2++) for (let i = 1; i <= 2; i++) {
          if (s2 > 0 || i > 1) { yaw -= T[0] * 0.28; pit += T[1] * 0.16; }
          const l = segs[s2] / 2; x -= Math.sin(yaw) * Math.cos(pit) * l; z -= Math.cos(yaw) * Math.cos(pit) * l; y -= Math.sin(pit) * l;
          pts.push([x, y, z]); rs.push((0.0138 - 0.0012 * (s2 * 2 + i)) * (i === 2 && s2 < 2 ? 1.06 : 1));
        }
        x -= Math.sin(yaw) * 0.006; z -= Math.cos(yaw) * 0.006; pts.push([x, y, z]); rs.push(0.0045);
        g.tube(pts, rs, 8, [0, 1, 0]);
      }
      if (o.noArm) { g.color(glove[0] * 0.9, glove[1] * 0.9, glove[2] * 0.9).mat(0.62, 0).at(0, 0, 0.004, 0, PI / 2, 0).lathe([[0.0, -0.03], [0.02, -0.024], [0.031, -0.008], [0.031, 0.008], [0.02, 0.024], [0.0, 0.03]], 10).at(0, 0, 0); return g.build(); }
      // Sleeve: it leaves the wrist the way the forearm goes, with a few folds where it bunches.
      const al = Math.hypot(o.arm[0], o.arm[1], o.arm[2]), ax = o.arm[0] / al, ay = o.arm[1] / al, az = o.arm[2] / al;
      const P = [[0, 0, -0.006]]; let px = 0, py = 0, pz = -0.006;
      const stepTo = (k, len) => { const dx = ax * k, dy = ay * k, dz = (1 - k) + az * k, dl = Math.hypot(dx, dy, dz); px += dx / dl * len; py += dy / dl * len; pz += dz / dl * len; P.push([px, py, pz]); };
      stepTo(0, 0.014); stepTo(0.2, 0.014); stepTo(0.55, 0.016); stepTo(0.85, 0.018); stepTo(1, 0.03); stepTo(1, 0.05); stepTo(1, 0.08); stepTo(1, 0.12); stepTo(1, 0.16);
      // The glove's cuff runs up under the sleeve; the sleeve ends in a hem that stands a little proud.
      g.color(glove[0] * 0.9, glove[1] * 0.9, glove[2] * 0.9).mat(0.62, 0).tube(P.slice(0, 5), [0.0272, 0.0286, 0.0296, 0.03, 0.03], 12);
      g.color(cuff[0] * 0.78, cuff[1] * 0.78, cuff[2] * 0.78).mat(0.9, -2).tube([P[2], P[3]], [0.0343, 0.0352], 12);
      g.color(cuff).mat(0.92, -2).tube(P.slice(2), [0.0335, 0.0344, 0.0332, 0.036, 0.0352, 0.039, 0.043, 0.047], 14);
      return g.build();
    }

    /* ---- the weapons ---- */
    // Each returns { body, parts: { mag, bolt }, muzzle, port, poses }.
    const GUNS = {
      // The Raiders' rifle: stamped steel and red laminate, a curved magazine, a muzzle that climbs.
      kestrel() {
        const b = GB(), mag = GB(), bolt = GB();
        b.color(STEEL).mat(0.44, 0.3);
        const lower = [[-0.0185, -0.012], [0.0185, -0.012], [0.0185, 0.041], [-0.0185, 0.041]];
        b.loft([[0.082, scaleP(lower, 0.94, 0.9, 0, 0.002)], [0.07, lower], [-0.205, lower], [-0.218, scaleP(lower, 0.96, 0.98)]]);
        // The top cover is its own pressing: a hair narrower, rounder, a little brighter where hands polish it.
        const cover = [[-0.0178, 0.0405], [0.0178, 0.0405], [0.0178, 0.05], [0.015, 0.0605], [0.0085, 0.0672], [0, 0.069], [-0.0085, 0.0672], [-0.015, 0.0605], [-0.0178, 0.05]];
        b.color(STEEL[0] * 1.12, STEEL[1] * 1.12, STEEL[2] * 1.12).mat(0.36, 0.3).loft([[0.078, scaleP(cover, 0.9, 0.97, 0, 0.001)], [0.066, cover], [-0.196, cover], [-0.2, scaleP(cover, 0.97, 0.99)]], true);
        for (const z of [0.03, -0.035, -0.1, -0.165]) b.loft([[z + 0.0035, scaleP(cover, 1.0, 1.0)], [z + 0.002, scaleP(cover, 1.045, 1.018, 0, -0.0008)], [z - 0.002, scaleP(cover, 1.045, 1.018, 0, -0.0008)], [z - 0.0035, scaleP(cover, 1.0, 1.0)]], true);   // pressed ribs
        b.color(STEEL).mat(0.44, 0.3);
        b.cbox(-0.0215, 0.012, -0.165, -0.0183, 0.028, -0.02, 0.0012);                                                         // the side rail for an optic
        b.cbox(-0.0205, 0.016, -0.15, -0.0183, 0.024, -0.035, 0.0006);
        // Rivets: three at the front trunnion, two at the back.
        b.color(STEEL[0] * 1.3, STEEL[1] * 1.3, STEEL[2] * 1.3).mat(0.34, 0.5);
        for (const sx of [-1, 1]) for (const [y, z] of [[0.03, -0.195], [0.006, -0.195], [0.018, -0.178], [0.028, 0.052], [0.004, 0.052], [-0.004, -0.085], [-0.004, -0.012]])
          b.at(sx * 0.0185, y, z, 0, 0, sx < 0 ? PI / 2 : -PI / 2).lathe([[0.0026, 0], [0.0022, 0.0007], [0.0012, 0.0011], [0, 0.0012]], 8).at(0, 0, 0);
        b.color(0.02, 0.02, 0.022).mat(0.7, 0).cbox(0.0182, 0.03, -0.135, 0.0196, 0.05, -0.058, 0.0005);                       // ejection port
        b.color(STEEL_L).mat(0.36, 1).cbox(0.0186, 0.006, -0.05, 0.0206, 0.018, 0.058, 0.001); b.cbox(0.0186, 0.004, -0.075, 0.0226, 0.014, -0.05, 0.001);   // selector
        // Rear sight: a block on the trunnion, a leaf that lies along it, a notch plate at its back.
        b.color(STEEL).mat(0.42, 0.3);
        b.loft([[-0.2, [[-0.0125, 0.041], [0.0125, 0.041], [0.0125, 0.066], [0.0075, 0.073], [-0.0075, 0.073], [-0.0125, 0.066]]], [-0.262, [[-0.0125, 0.041], [0.0125, 0.041], [0.0125, 0.058], [0.0075, 0.064], [-0.0075, 0.064], [-0.0125, 0.058]]]]);
        b.at(0, 0.0665, -0.258, 0, -0.13, 0).cbox(-0.0058, 0, 0, 0.0058, 0.0034, 0.058, 0.0008).cbox(-0.0075, 0.0005, 0.02, 0.0075, 0.0052, 0.03, 0.0008);
        b.cbox(-0.0058, 0.0034, 0.052, -0.0016, 0.0105, 0.058, 0.0006).cbox(0.0016, 0.0034, 0.052, 0.0058, 0.0105, 0.058, 0.0006).at(0, 0, 0);
        // Stock, grip and handguards in laminate.
        b.color(WOOD_R).mat(0.42, -1);
        b.loft([[0.082, rr(-0.017, -0.004, 0.017, 0.046, 0.008, 3)], [0.16, rr(-0.018, -0.03, 0.018, 0.043, 0.009, 3)], [0.3, rr(-0.019, -0.074, 0.019, 0.036, 0.009, 3)], [0.335, rr(-0.019, -0.08, 0.019, 0.034, 0.008, 3)]], true);
        b.color(STEEL).mat(0.5, 0.3).loft([[0.335, rr(-0.0195, -0.081, 0.0195, 0.035, 0.008, 3)], [0.342, rr(-0.0195, -0.081, 0.0195, 0.035, 0.008, 3)]], true);   // butt plate
        b.color(WOOD_R).mat(0.42, -1);
        b.at(0, -0.012, 0.022, 0, 1.2 - PI, 0).loft([[0, rr(-0.014, -0.02, 0.014, 0.02, 0.008, 3)], [-0.05, rr(-0.0155, -0.023, 0.0155, 0.021, 0.009, 3)], [-0.098, rr(-0.0165, -0.025, 0.0165, 0.023, 0.009, 3)], [-0.104, rr(-0.015, -0.023, 0.015, 0.021, 0.008, 3)]], true).at(0, 0, 0);
        b.loft([[-0.218, rr(-0.021, -0.03, 0.021, 0.014, 0.01, 3)], [-0.3, rr(-0.0225, -0.033, 0.0225, 0.014, 0.011, 3)], [-0.415, rr(-0.02, -0.028, 0.02, 0.014, 0.01, 3)], [-0.428, rr(-0.018, -0.025, 0.018, 0.013, 0.009, 3)]], true);
        b.loft([[-0.222, [[-0.017, 0.016], [0.017, 0.016], [0.017, 0.034], [0.012, 0.047], [0, 0.052], [-0.012, 0.047], [-0.017, 0.034]]], [-0.4, [[-0.0155, 0.016], [0.0155, 0.016], [0.0155, 0.033], [0.011, 0.045], [0, 0.05], [-0.011, 0.045], [-0.0155, 0.033]]]], true);
        b.color(0.015, 0.012, 0.01).mat(0.9, 0);
        for (const sx of [-1, 1]) for (const z of [-0.265, -0.305, -0.345]) b.cbox(sx * 0.0162 - 0.0006, 0.031, z - 0.012, sx * 0.0162 + 0.0006, 0.0345, z + 0.012, 0.0004);   // vents in the upper guard
        // Barrel, gas system, front sight, muzzle.
        b.color(STEEL).mat(0.38, 0.3);
        b.rod(0, 0.012, -0.2, -0.44, 0.0105, 10); b.rod(0, 0.012, -0.44, -0.665, 0.0082, 10); b.rod(0, 0.038, -0.4, -0.455, 0.0085, 8);
        b.cbox(-0.012, 0.0, -0.475, 0.012, 0.05, -0.44, 0.003);                                                                    // gas block
        b.rod(0, -0.008, -0.43, -0.655, 0.0032, 6);                                                                                // cleaning rod
        b.cbox(-0.011, 0.0, -0.632, 0.011, 0.026, -0.6, 0.003); b.cbox(-0.0045, 0.024, -0.628, 0.0045, 0.062, -0.606, 0.001);
        b.cbox(-0.011, 0.058, -0.63, -0.0075, 0.082, -0.604, 0.001); b.cbox(0.0075, 0.058, -0.63, 0.011, 0.082, -0.604, 0.001); b.rod(0, 0.066, -0.612, -0.622, 0.0018, 6);   // sight ears and post
        b.rod(0, 0.012, -0.665, -0.7, 0.011, 10); b.color(0.01, 0.01, 0.01).mat(0.9, 0).rod(0, 0.012, -0.699, -0.7015, 0.0062, 8);
        // Trigger and guard.
        b.color(STEEL).mat(0.45, 0.3);
        b.sweep([[-0.012, -0.055], [-0.05, -0.052], [-0.054, -0.02], [-0.05, 0.012], [-0.03, 0.028], [-0.012, 0.03]], [[-0.008, -0.0012], [0.008, -0.0012], [0.008, 0.0012], [-0.008, 0.0012]]);
        b.sweep([[-0.012, -0.006], [-0.028, -0.002], [-0.04, -0.008]], [[-0.003, -0.003], [0.003, -0.003], [0.003, 0.003], [-0.003, 0.003]]);
        // Magazine: a ribbed, curved box that rocks in.
        mag.color(0.09, 0.095, 0.1).mat(0.46, 0.3);
        { const path = [], R = 0.34; for (let i = 0; i <= 9; i++) { const a = i / 9 * 0.62; path.push([-0.012 - Math.sin(a) * R + (1 - Math.cos(a)) * 0.0, -0.092 - (1 - Math.cos(a)) * R * 0.9 - Math.sin(a) * 0.0]); }
          const pts = path.map((q, i) => [q[0] * 1.0, q[1]]);
          const pr = [[-0.0135, -0.034], [0.0135, -0.034], [0.0155, -0.03], [0.0155, 0.03], [0.0135, 0.034], [-0.0135, 0.034], [-0.0155, 0.03], [-0.0155, -0.03]];
          mag.sweep(pts, pr);
          mag.color(0.13, 0.135, 0.14).mat(0.4, 0.3);
          for (const k of [2, 4, 6]) { const q = pts[k]; mag.at(0, q[0], q[1], 0, (k / 9) * 0.62, 0).cbox(-0.0165, -0.004, -0.036, 0.0165, 0.004, 0.036, 0.001).at(0, 0, 0); }
          const e = pts[9]; mag.at(0, e[0], e[1], 0, 0.62, 0).color(0.07, 0.075, 0.08).cbox(-0.017, -0.006, -0.037, 0.017, 0.002, 0.037, 0.002).at(0, 0, 0);
        }
        // Bolt carrier with its handle on the right.
        bolt.color(STEEL_L).mat(0.3, 1).cbox(0.005, 0.03, -0.135, 0.0188, 0.048, -0.06, 0.002); 
        bolt.at(0.0188, 0.038, -0.108, PI / 2, 0, 0).rod(0, 0, 0, 0.022, 0.0045, 8).at(0, 0, 0);
        return { body: b, mag, bolt, muzzle: [0, 0.012, -0.72], port: [0.03, 0.04, -0.1], boltTravel: 0.075,
          pose: { pos: [0.07, -0.128, -0.2], rot: [0.03, 0.075, 0.03] }, grip: [-0.012, 0.022, 1.2], support: ["guard", 0, -0.032, -0.31], magAt: [0, -0.215, -0.15] };
      },
      // The Wardens' rifle: aluminium and polymer, a flat top, a round handguard.
      halberd() {
        const b = GB(), mag = GB(), bolt = GB();
        b.color(0.09, 0.093, 0.098).mat(0.5, 0.3);
        const up = [[-0.018, 0.012], [0.018, 0.012], [0.02, 0.022], [0.02, 0.05], [0.014, 0.062], [-0.014, 0.062], [-0.02, 0.05], [-0.02, 0.022]];
        b.loft([[0.085, up], [-0.13, up], [-0.14, scaleP(up, 0.9, 0.92, 0, 0.002)]]);
        const lo = [[-0.017, -0.022], [0.017, -0.022], [0.019, -0.012], [0.019, 0.014], [-0.019, 0.014], [-0.019, -0.012]];
        b.loft([[0.085, lo], [-0.05, lo], [-0.06, [[-0.016, -0.06], [0.016, -0.06], [0.018, -0.05], [0.018, 0.014], [-0.018, 0.014], [-0.018, -0.05]]], [-0.125, [[-0.016, -0.06], [0.016, -0.06], [0.018, -0.05], [0.018, 0.014], [-0.018, 0.014], [-0.018, -0.05]]], [-0.132, lo]]);
        for (let z = 0.07; z > -0.125; z -= 0.011) b.cbox(-0.0105, 0.062, z - 0.003, 0.0105, 0.0685, z + 0.003, 0.0012);                // rail
        b.color(0.02, 0.02, 0.022).mat(0.6, 0).cbox(0.0196, 0.03, -0.09, 0.0208, 0.046, -0.02, 0.0005);                                // port cover
        b.color(STEEL_L).mat(0.4, 1).rod(0.022, 0.024, 0.01, 0.02, 0.006, 8);                                                           // forward assist
        b.color(0.09, 0.093, 0.098).mat(0.5, 0.3).rod(0, 0.04, 0.085, 0.2, 0.014, 10);                                                  // buffer tube
        b.color(POLY).mat(0.62, 0);
        b.loft([[0.14, rr(-0.019, -0.03, 0.019, 0.056, 0.008, 3)], [0.24, rr(-0.02, -0.062, 0.02, 0.056, 0.008, 3)], [0.3, rr(-0.02, -0.078, 0.02, 0.054, 0.008, 3)], [0.308, rr(-0.019, -0.076, 0.019, 0.05, 0.007, 3)]], true);
        b.at(0, -0.02, 0.04, 0, 1.25 - PI, 0).loft([[0, rr(-0.014, -0.02, 0.014, 0.019, 0.008, 3)], [-0.06, rr(-0.0155, -0.022, 0.0155, 0.02, 0.008, 3)], [-0.098, rr(-0.016, -0.022, 0.016, 0.021, 0.008, 3)]], true).at(0, 0, 0);
        // Handguard: a ribbed tube.
        b.color(POLY_L).mat(0.6, 0);
        b.rod(0, 0.03, -0.14, -0.15, 0.03, 12);
        for (let i = 0; i < 9; i++) b.rod(0, 0.03, -0.152 - i * 0.027, -0.175 - i * 0.027, 0.0275 - (i % 2) * 0.0018, 12);
        b.color(STEEL).mat(0.4, 0.3);
        b.rod(0, 0.03, -0.395, -0.54, 0.0085, 10); b.rod(0, 0.03, -0.54, -0.59, 0.011, 10); b.color(0.01, 0.01, 0.01).mat(0.9, 0).rod(0, 0.03, -0.589, -0.5915, 0.0058, 8);
        b.color(0.085, 0.088, 0.093).mat(0.5, 0.3);
        b.loft([[-0.42, [[-0.01, 0.03], [0.01, 0.03], [0.004, 0.092], [-0.004, 0.092]]], [-0.45, [[-0.01, 0.03], [0.01, 0.03], [0.004, 0.092], [-0.004, 0.092]]]]); b.rod(0, 0.098, -0.431, -0.439, 0.0018, 6);
        b.cbox(-0.012, 0.0685, 0.03, 0.012, 0.076, 0.072, 0.002); b.cbox(-0.011, 0.076, 0.058, -0.007, 0.096, 0.066, 0.001); b.cbox(0.007, 0.076, 0.058, 0.011, 0.096, 0.066, 0.001); b.cbox(-0.008, 0.086, 0.058, 0.008, 0.096, 0.066, 0.001);
        b.color(STEEL).mat(0.45, 0.3);
        b.sweep([[-0.022, -0.045], [-0.055, -0.044], [-0.058, 0.0], [-0.04, 0.03], [-0.022, 0.032]], [[-0.007, -0.0012], [0.007, -0.0012], [0.007, 0.0012], [-0.007, 0.0012]]);
        b.sweep([[-0.022, -0.004], [-0.036, -0.002], [-0.046, -0.01]], [[-0.003, -0.003], [0.003, -0.003], [0.003, 0.003], [-0.003, 0.003]]);
        mag.color(0.1, 0.105, 0.11).mat(0.5, 0.3);
        { const pts = []; for (let i = 0; i <= 7; i++) { const a = i / 7 * 0.2; pts.push([-0.06 - Math.sin(a) * 0.55 * 0 - i * 0.0215, -0.092 - (1 - Math.cos(a)) * 0.55]); }
          mag.sweep(pts, [[-0.0115, -0.03], [0.0115, -0.03], [0.0125, -0.027], [0.0125, 0.027], [0.0115, 0.03], [-0.0115, 0.03], [-0.0125, 0.027], [-0.0125, -0.027]]);
          const e = pts[7]; mag.at(0, e[0], e[1], 0, 0.2, 0).color(0.06, 0.063, 0.068).cbox(-0.014, -0.006, -0.033, 0.014, 0.002, 0.033, 0.002).at(0, 0, 0); }
        bolt.color(STEEL_L).mat(0.3, 1).cbox(0.012, 0.03, -0.09, 0.0196, 0.046, -0.02, 0.001); bolt.color(0.08, 0.083, 0.088).mat(0.5, 0.3).cbox(-0.014, 0.05, 0.075, 0.014, 0.06, 0.1, 0.003);
        return { body: b, mag, bolt, muzzle: [0, 0.03, -0.61], port: [0.03, 0.04, -0.05], boltTravel: 0.06,
          pose: { pos: [0.07, -0.14, -0.21], rot: [0.03, 0.075, 0.03] }, grip: [-0.02, 0.04, 1.25], support: ["guard", 0, -0.002, -0.27], magAt: [0, -0.215, -0.1] };
      },
      // The sidearm: polymer frame, steel slide.
      pistol(heavy) {
        const b = GB(), mag = GB(), bolt = GB(), L = heavy ? 1.28 : 1, W = heavy ? 1.2 : 1;
        b.color(POLY).mat(0.6, 0);
        b.loft([[0.03, rr(-0.0135 * W, -0.012, 0.0135 * W, 0.016, 0.004, 2)], [-0.13 * L, rr(-0.0135 * W, -0.01, 0.0135 * W, 0.016, 0.004, 2)], [-0.14 * L, rr(-0.012 * W, -0.006, 0.012 * W, 0.016, 0.003, 2)]], true);
        b.at(0, -0.008, 0.012, 0, 1.36 - PI, 0).loft([[0.004, rr(-0.014 * W, -0.024, 0.014 * W, 0.02, 0.008, 3)], [-0.06, rr(-0.0148 * W, -0.026, 0.0148 * W, 0.021, 0.009, 3)], [-0.108, rr(-0.015 * W, -0.027, 0.015 * W, 0.022, 0.009, 3)]], true).at(0, 0, 0);
        b.color(STEEL).mat(0.45, 0.3);
        b.sweep([[-0.012, -0.05], [-0.044, -0.05], [-0.05, -0.026], [-0.046, -0.004], [-0.012, -0.002]], [[-0.006, -0.0014], [0.006, -0.0014], [0.006, 0.0014], [-0.006, 0.0014]]);
        b.sweep([[-0.012, -0.012], [-0.024, -0.008], [-0.034, -0.014]], [[-0.003, -0.003], [0.003, -0.003], [0.003, 0.003], [-0.003, 0.003]]);
        // The slide, with its serrations and sights, is the part that moves.
        bolt.color(heavy ? [0.42, 0.43, 0.45] : STEEL).mat(heavy ? 0.28 : 0.38, heavy ? 1.0 : 0.3);
        const sl = heavy ? [[-0.015, 0.016], [0.015, 0.016], [0.015, 0.03], [0.008, 0.05], [-0.008, 0.05], [-0.015, 0.03]] : [[-0.0138, 0.016], [0.0138, 0.016], [0.0138, 0.04], [0.011, 0.045], [-0.011, 0.045], [-0.0138, 0.04]];
        bolt.loft([[0.04, sl], [-0.132 * L, sl], [-0.14 * L, scaleP(sl, 0.92, 0.96, 0, 0.001)]]);
        for (let z = 0.03; z > -0.012; z -= 0.007) bolt.cbox(-0.0146 * W, 0.022, z - 0.0018, 0.0146 * W, 0.04, z + 0.0018, 0.0006);
        bolt.cbox(-0.006, heavy ? 0.05 : 0.045, 0.022, 0.006, heavy ? 0.057 : 0.052, 0.034, 0.001); bolt.cbox(-0.002, heavy ? 0.05 : 0.045, -0.128 * L, 0.002, heavy ? 0.056 : 0.051, -0.118 * L, 0.0006);
        bolt.color(0.01, 0.01, 0.01).mat(0.9, 0).rod(0, heavy ? 0.03 : 0.032, -0.14 * L + 0.001, -0.14 * L - 0.0012, heavy ? 0.0068 : 0.0052, 8);
        b.color(STEEL_L).mat(0.3, 1).rod(0, heavy ? 0.03 : 0.032, -0.02, -0.139 * L, heavy ? 0.0085 : 0.0068, 8);
        mag.color(0.08, 0.083, 0.088).mat(0.45, 0.3).at(0, -0.008, 0.012, 0, 1.36 - PI, 0).cbox(-0.0105 * W, -0.016, -0.112, 0.0105 * W, 0.012, 0.0, 0.002).color(0.05, 0.052, 0.056).cbox(-0.014 * W, -0.022, -0.118, 0.014 * W, 0.018, -0.108, 0.003).at(0, 0, 0);
        return { body: b, mag, bolt, muzzle: [0, heavy ? 0.03 : 0.032, -0.15 * L], port: [0.018, 0.04, -0.03], boltTravel: 0.045, slide: true,
          pose: { pos: [0.05, -0.12, -0.5], rot: [0.02, 0.07, 0.02] }, grip: [-0.008, 0.012, 1.36], support: ["support"], magAt: [0, -0.125, 0.036] };
      },
      hammer() { return GUNS.pistol(true); },
      // The SMG: short, boxy, a long straight magazine ahead of the grip.
      wasp() {
        const b = GB(), mag = GB(), bolt = GB();
        b.color(0.085, 0.088, 0.094).mat(0.5, 0.3);
        b.loft([[0.1, rr(-0.019, -0.01, 0.019, 0.056, 0.006, 2)], [-0.2, rr(-0.019, -0.01, 0.019, 0.056, 0.006, 2)], [-0.215, rr(-0.016, -0.004, 0.016, 0.05, 0.005, 2)]], true);
        for (let z = 0.08; z > -0.19; z -= 0.012) b.cbox(-0.01, 0.056, z - 0.003, 0.01, 0.062, z + 0.003, 0.001);
        b.color(POLY).mat(0.62, 0);
        b.at(0, -0.01, 0.05, 0, 1.3 - PI, 0).loft([[0, rr(-0.014, -0.02, 0.014, 0.019, 0.008, 3)], [-0.095, rr(-0.0155, -0.022, 0.0155, 0.021, 0.008, 3)]], true).at(0, 0, 0);
        b.at(0, -0.01, -0.16, 0, 1.5 - PI, 0).loft([[0, rr(-0.013, -0.016, 0.013, 0.016, 0.007, 3)], [-0.08, rr(-0.014, -0.017, 0.014, 0.017, 0.007, 3)]], true).at(0, 0, 0);
        b.loft([[0.1, rr(-0.016, 0.0, 0.016, 0.05, 0.005, 2)], [0.13, rr(-0.014, 0.004, 0.014, 0.046, 0.005, 2)]], true);
        b.color(STEEL).mat(0.4, 0.3).rod(0, 0.026, -0.2, -0.3, 0.0125, 10); b.rod(0, 0.026, -0.3, -0.33, 0.009, 10); b.color(0.01, 0.01, 0.01).mat(0.9, 0).rod(0, 0.026, -0.329, -0.3315, 0.0052, 8);
        b.color(0.085, 0.088, 0.094).mat(0.5, 0.3).cbox(-0.004, 0.062, -0.185, 0.004, 0.084, -0.17, 0.001); b.cbox(-0.011, 0.062, 0.06, 0.011, 0.07, 0.085, 0.002); b.cbox(-0.011, 0.07, 0.07, -0.007, 0.086, 0.08, 0.001); b.cbox(0.007, 0.07, 0.07, 0.011, 0.086, 0.08, 0.001);
        b.color(0.02, 0.02, 0.022).mat(0.6, 0).cbox(0.0186, 0.026, -0.1, 0.0198, 0.044, -0.03, 0.0005);
        b.color(STEEL).mat(0.45, 0.3).sweep([[-0.01, -0.02], [-0.045, -0.02], [-0.05, 0.02], [-0.03, 0.045], [-0.01, 0.045]], [[-0.007, -0.0012], [0.007, -0.0012], [0.007, 0.0012], [-0.007, 0.0012]]);
        mag.color(0.09, 0.093, 0.098).mat(0.5, 0.3).cbox(-0.0115, -0.2, -0.105, 0.0115, -0.01, -0.062, 0.002).color(0.06, 0.063, 0.068).cbox(-0.014, -0.208, -0.108, 0.014, -0.198, -0.059, 0.002);
        bolt.color(STEEL_L).mat(0.3, 1).cbox(0.012, 0.028, -0.1, 0.0186, 0.042, -0.03, 0.001); bolt.rod(0.026, 0.035, -0.07, -0.055, 0.0048, 8);
        return { body: b, mag, bolt, muzzle: [0, 0.026, -0.345], port: [0.03, 0.036, -0.06], boltTravel: 0.05,
          pose: { pos: [0.066, -0.13, -0.26], rot: [0.03, 0.07, 0.03] }, grip: [-0.01, 0.05, 1.3], support: ["fore", -0.01, -0.16, 1.5], magAt: [0, -0.208, -0.083] };
      },
      // The bolt rifle: a long barrel, a scope, a green stock.
      longbow() {
        const b = GB(), mag = GB(), bolt = GB();
        b.color(0.2, 0.25, 0.16).mat(0.6, 0);
        b.loft([[0.36, rr(-0.02, -0.085, 0.02, 0.03, 0.009, 3)], [0.22, rr(-0.02, -0.06, 0.02, 0.036, 0.009, 3)], [0.09, rr(-0.019, -0.03, 0.019, 0.02, 0.009, 3)], [-0.1, rr(-0.024, -0.036, 0.024, 0.016, 0.01, 3)], [-0.4, rr(-0.022, -0.032, 0.022, 0.012, 0.01, 3)], [-0.42, rr(-0.018, -0.026, 0.018, 0.01, 0.008, 3)]], true);
        b.loft([[0.36, rr(-0.02, 0.03, 0.02, 0.056, 0.008, 3)], [0.24, rr(-0.02, 0.036, 0.02, 0.058, 0.008, 3)], [0.2, rr(-0.018, 0.036, 0.018, 0.04, 0.002, 3)]], true);   // cheek piece
        b.at(0, -0.03, 0.07, 0, 1.25 - PI, 0).loft([[0, rr(-0.015, -0.02, 0.015, 0.02, 0.008, 3)], [-0.1, rr(-0.016, -0.022, 0.016, 0.022, 0.008, 3)]], true).at(0, 0, 0);
        b.color(STEEL).mat(0.36, 0.3);
        b.rod(0, 0.03, 0.12, -0.14, 0.0165, 12); b.rod(0, 0.03, -0.14, -0.78, 0.0105, 10); b.rod(0, 0.03, -0.78, -0.85, 0.014, 10);
        for (let i = 0; i < 4; i++) b.color(0.01, 0.01, 0.01).mat(0.9, 0).cbox(-0.0145, 0.026, -0.795 - i * 0.012, 0.0145, 0.034, -0.789 - i * 0.012, 0.001);
        b.color(0.01, 0.01, 0.01).mat(0.9, 0).rod(0, 0.03, -0.849, -0.8515, 0.007, 8);
        // Scope.
        b.color(0.05, 0.052, 0.056).mat(0.4, 0.3);
        b.rod(0, 0.088, 0.11, 0.02, 0.019, 12); b.rod(0, 0.088, 0.02, -0.16, 0.0135, 12); b.rod(0, 0.088, -0.16, -0.25, 0.022, 12); b.rod(0, 0.088, 0.115, 0.11, 0.021, 12);
        b.rod(0, 0.112, -0.06, -0.085, 0.009, 8); b.at(0.014, 0.088, -0.0725, PI / 2, 0, 0).rod(0, 0, 0, 0.022, 0.009, 8).at(0, 0, 0);
        b.cbox(-0.008, 0.045, -0.02, 0.008, 0.078, 0.0, 0.002); b.cbox(-0.008, 0.045, -0.15, 0.008, 0.078, -0.13, 0.002);
        b.color(0.1, 0.16, 0.3).mat(0.08, 1).rod(0, 0.088, 0.116, 0.1175, 0.0165, 12); b.rod(0, 0.088, -0.25, -0.2515, 0.019, 12);
        mag.color(0.06, 0.063, 0.068).mat(0.5, 0.3).cbox(-0.012, -0.075, -0.06, 0.012, -0.03, 0.005, 0.002);
        bolt.color(STEEL_L).mat(0.26, 1).rod(0, 0.03, 0.12, 0.135, 0.012, 10); bolt.at(0.012, 0.03, 0.1, PI / 2, 0.5, 0).rod(0, 0, 0, 0.045, 0.0045, 8).at(0, 0, 0); bolt.at(0.05, 0.008, 0.1).lathe([[0.002, -0.011], [0.009, -0.006], [0.011, 0], [0.009, 0.006], [0.002, 0.011]], 8).at(0, 0, 0);
        return { body: b, mag, bolt, muzzle: [0, 0.03, -0.87], port: [0.03, 0.04, 0.02], boltTravel: 0.07, manual: true,
          pose: { pos: [0.072, -0.14, -0.17], rot: [0.03, 0.075, 0.03] }, grip: [-0.03, 0.07, 1.25], support: ["guard", 0, -0.038, -0.24], magAt: [0, -0.08, -0.03] };
      },
    };

    const vm = { root: null, guns: {}, hands: null, cur: null, kick: 0, kickV: 0, rotK: 0, rotKV: 0, yawK: 0, rollK: 0, swayX: 0, swayY: 0, bob: 0, land: 0, landV: 0, flashT: 0, lastShots: 0, boltT: 9, flash: null };
    function orient(obj, fwd, palm, mirror) {
      // Build a rotation from "fingers point this way" and "the palm faces that way".
      const f = V3(fwd[0], fwd[1], fwd[2]).normalize(), p = V3(palm[0], palm[1], palm[2]);
      p.addScaledVector(f, -p.dot(f)).normalize();
      const z = f.clone().multiplyScalar(-1), y = p.clone().multiplyScalar(-1), x = new THREE.Vector3().crossVectors(y, z);
      obj.setRotationFromMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      void mirror;
    }
    function buildViewmodel() {
      vm.root = new THREE.Group(); camera.add(vm.root);
      const mat = vmMat();
      const mk = (gb) => { const m = new THREE.Mesh(gb.build(), mat); m.frustumCulled = false; return m; };
      // Hands for both sides: Raiders in worn tan leather and rolled khaki, Wardens in black and navy.
      // How a hand is shaped for what it holds: the firing hand on a grip, and three ways the other hand helps.
      const SHAPES = {
        grip: { curl: [0.95, 1.35, 0.7], per: [0.5, 1, 1, 1], thumb: [1.25, 0.9] },
        guard: { curl: [0.55, 1.35, 0.85], thumb: [0.3, 0.25] },
        support: { curl: [0.9, 1.3, 0.7], thumb: [0.2, 0.0] },
        fore: { curl: [0.95, 1.35, 0.7], thumb: [1.25, 0.9] },
      };
      vm.shapes = SHAPES;
      // Where a hand's wrist goes so its palm lies on a given point, fingers one way, palm another.
      const place = (contact, fwd, palm) => {
        const f = V3(fwd[0], fwd[1], fwd[2]).normalize(), pm = V3(palm[0], palm[1], palm[2]); pm.addScaledVector(f, -pm.dot(f)).normalize();
        return { pos: [contact[0] - 0.017 * pm.x - 0.055 * f.x, contact[1] - 0.017 * pm.y - 0.055 * f.y, contact[2] - 0.017 * pm.z - 0.055 * f.z], fwd: [f.x, f.y, f.z], palm: [pm.x, pm.y, pm.z] };
      };
      // Around a grip that leaves (0, y, z) going down and back: side = +1 for the right hand on its right, -1 for the left hand on its left.
      const onGrip = (y, z, gAng, side, drop) => { const ang = PI / 2 - gAng, d = drop === undefined ? 0.05 : drop; return place([side * 0.015, y - Math.cos(ang) * d, z + Math.sin(ang) * d], [-0.06 * side, -Math.sin(ang) * 0.85 - (side < 0 ? 0.12 : 0), -Math.cos(ang)], [-side, 0, 0.05]); };
      // The forearm's direction, given in the weapon's space, as the hand itself sees it; a wrist only bends so far.
      const armFor = (h, arm, left) => {
        const f = V3(h.fwd[0], h.fwd[1], h.fwd[2]), pm = V3(h.palm[0], h.palm[1], h.palm[2]), z = f.clone().multiplyScalar(-1), y = pm.clone().multiplyScalar(-1), x = new THREE.Vector3().crossVectors(y, z), a = V3(arm[0], arm[1], arm[2]).normalize();
        let lx = a.dot(x), ly = a.dot(y), lz = Math.max(a.dot(z), 0.62); const l = Math.hypot(lx, ly), cap = Math.sqrt(1 - lz * lz);
        if (l > cap) { lx *= cap / l; ly *= cap / l; }
        return [left ? -lx : lx, ly, lz];
      };
      for (const id of WEAPON_IDS) {
        const d = GUNS[id](), g = new THREE.Group();
        const body = mk(d.body), mag = mk(d.mag), bolt = mk(d.bolt);
        d.right = onGrip(d.grip[0], d.grip[1], d.grip[2], 1);
        const sp = d.support, two = sp[0] === "support";
        d.left = sp[0] === "guard" ? place([sp[1] - 0.006, sp[2], sp[3]], [0.8, 0.1, -0.59], [0.33, 0.9, 0.28])
          : sp[0] === "fore" ? onGrip(sp[1], sp[2], sp[3], -1)
          : onGrip(d.grip[0], d.grip[1] - 0.012, d.grip[2] - 0.12, -1, 0.062);
        const home = sp[0] === "guard" ? [sp[1] - 0.006, sp[2], sp[3]] : sp[0] === "fore" ? [0, sp[1] - 0.05, sp[2]] : null;
        d.lhMag = home ? [d.left.pos[0] + d.magAt[0] - home[0], d.left.pos[1] + d.magAt[1] - home[1] - 0.012, d.left.pos[2] + d.magAt[2] - home[2]] : [d.left.pos[0] + 0.012, d.left.pos[1] - 0.085, d.left.pos[2] + 0.03];
        const armR = armFor(d.right, two ? [0.4, -0.52, 0.76] : [0.36, -0.56, 0.75], false), armL = armFor(d.left, two ? [-0.44, -0.54, 0.72] : [-0.46, -0.62, 0.63], true);
        d.hands = LOOKS.map(([glove, cuff]) => ({ r: handGeometry(glove, cuff, Object.assign({ arm: armR }, SHAPES.grip)), l: mirrorX(handGeometry(glove, cuff, Object.assign({ arm: armL }, SHAPES[sp[0]]))) }));
        const hr = new THREE.Mesh(d.hands[0].r, mat), hl = new THREE.Mesh(d.hands[0].l, mat); hr.frustumCulled = false; hl.frustumCulled = false;
        g.add(body, mag, bolt, hr, hl); g.visible = false; vm.root.add(g);
        hr.position.set(d.right.pos[0], d.right.pos[1], d.right.pos[2]); orient(hr, d.right.fwd, d.right.palm);
        hl.position.set(d.left.pos[0], d.left.pos[1], d.left.pos[2]); orient(hl, d.left.fwd, d.left.palm);
        // The same hands, as the weapon sees them, for the people other players see.
        const frame = (h) => { const f = V3(h.fwd[0], h.fwd[1], h.fwd[2]), pm = V3(h.palm[0], h.palm[1], h.palm[2]), z = f.clone().multiplyScalar(-1), y = pm.clone().multiplyScalar(-1); return { x: new THREE.Vector3().crossVectors(y, z), y, z }; };
        d.rightF = frame(d.right); d.leftF = frame(d.left);
        d.world = mergeGeos([{ geo: body.geometry }, { geo: mag.geometry }, { geo: bolt.geometry }]);
        vm.guns[id] = { g, body, mag, bolt, hr, hl, d, hlPos: hl.position.clone(), hlQuat: hl.quaternion.clone() };
      }
      // The muzzle flash: a burst seen from the side and one seen end-on, drawn bright enough to bloom.
      const fg = new THREE.BufferGeometry();
      const P = [], Uv = [], I = [];
      const quad = (pts) => { const b0 = P.length / 3; for (const q of pts) P.push(q[0], q[1], q[2]); Uv.push(0, 0, 1, 0, 1, 1, 0, 1); I.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3); };
      quad([[0, -0.06, 0.02], [0, -0.06, -0.26], [0, 0.06, -0.26], [0, 0.06, 0.02]]); quad([[-0.06, 0, 0.02], [-0.06, 0, -0.26], [0.06, 0, -0.26], [0.06, 0, 0.02]]); quad([[-0.075, -0.075, -0.03], [0.075, -0.075, -0.03], [0.075, 0.075, -0.03], [-0.075, 0.075, -0.03]]);
      fg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3)); fg.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(Uv), 2)); fg.setIndex(I);
      vm.flash = new THREE.Mesh(fg, new THREE.ShaderMaterial({
        defines: DEFINES(), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uVmProj: U.uVmProj, uSeed: { value: 0 }, uPow: { value: 1 }, uExposure: U.uExposure },
        vertexShader: "uniform mat4 uVmProj; varying vec2 vUv; void main(){ vUv = uv; gl_Position = uVmProj * viewMatrix * modelMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.z * 0.1 - gl_Position.w * 0.9; }",
        fragmentShader: GLSL_OUT + `
varying vec2 vUv; uniform float uSeed, uPow;
float hf(float n){ return fract(sin(n * 127.1 + uSeed * 31.7) * 43758.5453); }
void main(){
  vec2 p = vUv - 0.5; float a = atan(p.y, p.x), r = length(p) * 2.0;
  // Ragged tongues around a white-hot middle.
  float k = floor(a * 1.9 + 3.2 + uSeed), spikes = 0.55 + 0.45 * hf(k) + 0.25 * sin(a * 7.0 + uSeed * 9.0);
  float core = smoothstep(0.42, 0.0, r), flame = smoothstep(spikes, spikes * 0.25, r);
  // The side-on quads stretch along v: fade towards the far end.
  float side = smoothstep(1.0, 0.25, vUv.y * 0.0 + r);
  vec3 c = vec3(1.0, 0.72, 0.36) * flame * 5.0 + vec3(1.0, 0.95, 0.85) * core * 14.0;
  gl_FragColor = vec4(sfOut(c * uPow * side), 1.0);
}`,
      }));
      vm.flash.frustumCulled = false; vm.flash.visible = false; vm.flash.renderOrder = 50; vm.root.add(vm.flash);
    }
    const track = (keys, t) => { if (t <= keys[0][0]) return keys[0][1]; for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const a = keys[i - 1], b = keys[i], f = smooth((t - a[0]) / (b[0] - a[0])); return a[1] + (b[1] - a[1]) * f; } return keys[keys.length - 1][1]; };
    const _vq = new THREE.Quaternion(), _ve = new THREE.Euler(), _v3 = V3();
    // A point in a weapon's own space -> world, as it appears on screen (the weapon has its own lens).
    function vmToWorld(local, out) {
      const gun = vm.guns[vm.cur]; if (!gun) return out.copy(camera.position);
      out.set(local[0], local[1], local[2]).applyMatrix4(gun.g.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      // Same screen position and distance through the scene's lens.
      const k = Math.tan(vmCam.fov * DEG / 2) / Math.tan(camera.fov * DEG / 2);
      out.x *= k; out.y *= k;
      return out.applyMatrix4(camera.matrixWorld);
    }
    bus.on("shot", (e) => {
      if (e.slot !== camSlot || camSlot !== mySlot) return;
      const w = curWeapon(e);
      vm.kickV += 2.6 * w.kick; vm.rotKV += 9 * w.kick; vm.yawK += (Math.random() - 0.5) * 0.02 * w.kick; vm.rollK += (Math.random() - 0.5) * 0.05 * w.kick;
      vm.flashT = 0.05; vm.boltT = 0;
      vm.flash.material.uniforms.uSeed.value = Math.random() * 100; vm.flash.rotation.z = Math.random() * TAU; vm.flash.scale.setScalar((0.8 + Math.random() * 0.5) * (w.id === "longbow" ? 1.5 : w.slot === 1 ? 0.7 : 1));
    });
    bus.on("land", (e, fall) => { if (e.slot === mySlot) vm.landV -= Math.min(1.2, fall * 0.12); });
    function updateViewmodel(dt) {
      if (TEST && TEST.turn) {                         // look-dev: one model held in front of the lens, no game
        const t = TEST.turn; vm.flash.visible = false;
        for (const id of WEAPON_IDS) {
          const k = vm.guns[id]; k.g.visible = id === t.id; if (!k.g.visible) continue;
          const hg = k.d.hands[t.team || 0]; k.hr.geometry = hg.r; k.hl.geometry = hg.l;
          k.g.position.set(t.x || 0, t.y || 0, -t.dist); k.g.rotation.set(t.pitch || 0, t.yaw || 0, t.roll || 0, "YXZ");
          k.body.visible = k.mag.visible = k.bolt.visible = !t.part; k.hr.visible = t.part ? t.part === "hr" : !!t.hands; k.hl.visible = t.part ? t.part === "hl" : !!t.hands;
          if (t.part) { k[t.part].position.set(0, 0, 0); k[t.part].quaternion.identity(); }
        }
        vm.cur = null; return;
      }
      const e = ents[camSlot] || null;
      const show = !!e && e.alive && camSlot === mySlot && G.started && !(e.scoped && curWeapon(e).zoom) && !(TEST && TEST.thirdPerson);
      if (vm.cur && (!show || vm.cur !== e.cur)) { vm.guns[vm.cur].g.visible = false; vm.cur = null; }
      vm.flash.visible = false;
      if (!show) return;
      const gun = vm.guns[e.cur], d = gun.d, w = curWeapon(e);
      if (TEST && TEST.vmPose) d.pose = TEST.vmPose;
      if (vm.cur !== e.cur || vm.team !== e.team) { vm.cur = e.cur; gun.g.visible = true; const hg = d.hands[e.team]; gun.hr.geometry = hg.r; gun.hl.geometry = hg.l; vm.team = e.team; }
      // Springs: recoil, landing.
      vm.kickV += (-vm.kick * 320 - vm.kickV * 24) * dt; vm.kick += vm.kickV * dt;
      vm.rotKV += (-vm.rotK * 260 - vm.rotKV * 20) * dt; vm.rotK += vm.rotKV * dt;
      vm.landV += (-vm.land * 140 - vm.landV * 15) * dt; vm.land += vm.landV * dt;
      vm.yawK = damp(vm.yawK, 0, 14, dt); vm.rollK = damp(vm.rollK, 0, 12, dt);
      // The weapon lags a little behind where you look, and bobs with your steps.
      vm.swayX = damp(vm.swayX, clamp(look.vx * 0.0009, -0.05, 0.05), 9, dt); vm.swayY = damp(vm.swayY, clamp(look.vy * 0.0009, -0.04, 0.04), 9, dt);
      const moveAmt = Math.min(1, e.speed / 5) * (e.ground ? 1 : 0.3);
      vm.bob += e.speed * dt * 2.05;
      const bx = Math.sin(vm.bob) * 0.0055 * moveAmt, by = -Math.abs(Math.cos(vm.bob)) * 0.006 * moveAmt + 0.003 * moveAmt;
      const breathe = Math.sin(simTime * 1.3) * 0.0012;
      const draw = clamp01(e.drawT / 0.45), dr = draw * draw;
      // Reload: roll the weapon so the magazine swings into view, take it out and away, bring a new
      // one up and seat it, hand back on the weapon, and the bolt runs forward.
      let tilt = 0, seat = 0, boltBack = 0, magHide = false, toMag = 0, pull = 0;
      if (e.reloadT > 0) {
        const t = 1 - e.reloadT / w.reload;
        tilt = track([[0, 0], [0.11, 1], [0.72, 1], [0.88, 0]], t);
        toMag = track([[0.05, 0], [0.2, 1], [0.72, 1], [0.86, 0]], t);
        pull = track([[0.22, 0], [0.36, 1], [0.5, 1], [0.66, 0]], t);
        magHide = t > 0.37 && t < 0.49;
        seat = Math.max(0, 1 - Math.abs(t - 0.67) / 0.035);                       // the knock as the new one goes home
        boltBack = track([[0.86, 0], [0.905, 1], [0.925, 1], [0.955, 0]], t);
      }
      // A bolt rifle is worked by hand after every shot.
      const cycle = d.manual && e.reloadT <= 0 ? track([[0.22, 0], [0.42, 1], [0.52, 1], [0.74, 0]], vm.boltT) : 0;
      const crouch = e.crouchAmt, P = d.pose;
      gun.g.position.set(P.pos[0] + bx + vm.swayX * 0.25 - tilt * 0.03, P.pos[1] + by + breathe + vm.land * 0.05 - dr * 0.3 + tilt * 0.012 - seat * 0.006 - crouch * 0.006 + vm.swayY * 0.2 - cycle * 0.012, P.pos[2] + vm.kick * 0.05 + dr * 0.05 + boltBack * 0.008 + tilt * 0.02);
      gun.g.rotation.set(P.rot[0] + vm.rotK * 0.045 - dr * 1.0 + tilt * 0.2 + seat * 0.02 + vm.swayY * 0.9 + vm.land * 0.2 + cycle * 0.05, P.rot[1] + vm.yawK + vm.swayX * 1.1 + tilt * 0.16,
        P.rot[2] + vm.rollK - tilt * 0.44 + bx * 2.5 + crouch * 0.04 - cycle * 0.16, "YXZ");
      // Moving parts.
      vm.boltT += dt;
      const cyc = w.auto || d.slide ? clamp01(1 - vm.boltT / Math.min(0.09, w.interval * 0.8)) : 0;
      const empty = d.slide && e.ammo[e.cur] && e.ammo[e.cur][0] === 0 && e.reloadT <= 0 ? 1 : 0;
      gun.bolt.position.z = Math.max(Math.sin(cyc * PI) * d.boltTravel, boltBack * d.boltTravel, empty * d.boltTravel * 0.8, cycle * d.boltTravel);
      // The magazine leaves with the hand that took it.
      const ox = -0.07 * pull, oy = -0.42 * pull * pull - 0.06 * pull, oz = 0.07 * pull;
      gun.mag.position.set(ox, oy, oz); gun.mag.rotation.x = pull * 0.35; gun.mag.visible = !magHide;
      gun.hl.position.set(lerp(gun.hlPos.x, d.lhMag[0], toMag) + ox, lerp(gun.hlPos.y, d.lhMag[1], toMag) - Math.sin(toMag * PI) * 0.03 + oy, lerp(gun.hlPos.z, d.lhMag[2], toMag) + oz);
      // Flash.
      if (vm.flashT > 0) {
        vm.flashT -= dt;
        gun.g.updateMatrix();
        vm.flash.visible = true; vm.flash.position.set(d.muzzle[0], d.muzzle[1], d.muzzle[2]).applyMatrix4(gun.g.matrix); vm.flash.quaternion.copy(gun.g.quaternion); vm.flash.rotateZ(vm.flash.rotation.z);
        vm.flash.material.uniforms.uPow.value = clamp01(vm.flashT / 0.05);
      }
    }

    /* ================================================================ *
     * PEOPLE
     * One skinned body per player, modelled standing with arms down and moved by seventeen
     * bones. Nothing is keyframed: the pelvis rides the stride, feet are placed where steps
     * land and the legs are solved to reach them, the weapon points where its owner looks
     * and the arms are solved to hold it.
     * ================================================================ */
    const BONE = { root: 0, pelvis: 1, spine: 2, chest: 3, head: 4, armL: 5, foreL: 6, handL: 7, armR: 8, foreR: 9, handR: 10, thighL: 11, shinL: 12, footL: 13, thighR: 14, shinR: 15, footR: 16 };
    const BIND = [[0, 0, 0], [0, 0.95, 0], [0, 1.03, 0], [0, 1.23, 0], [0, 1.51, 0], [-0.205, 1.43, 0], [-0.205, 1.14, 0], [-0.205, 0.87, 0], [0.205, 1.43, 0], [0.205, 1.14, 0], [0.205, 0.87, 0],
      [-0.095, 0.93, 0], [-0.095, 0.5, 0], [-0.095, 0.09, 0], [0.095, 0.93, 0], [0.095, 0.5, 0], [0.095, 0.09, 0]];
    const L_THIGH = 0.43, L_SHIN = 0.41, L_ARM = 0.29, L_FORE = 0.27;

    // The body, facing -z. Raiders: desert irregulars in khaki with a saffron head wrap and sash.
    // Wardens: the town guard in navy, a helmet with an indigo band, a black vest.
    function bodyGeometry(team) {
      const g = GB(), R = team === TEAM_R, B = BONE;
      const C = R ? { jacket: [0.44, 0.41, 0.32], pants: [0.25, 0.21, 0.15], gear: [0.17, 0.12, 0.08], accent: [0.8, 0.4, 0.04], boot: [0.11, 0.085, 0.065], skin: [0.5, 0.34, 0.24], wrap: [0.6, 0.5, 0.35] }
        : { jacket: [0.085, 0.11, 0.19], pants: [0.062, 0.078, 0.125], gear: [0.045, 0.047, 0.052], accent: [0.1, 0.22, 0.68], boot: [0.03, 0.03, 0.035], skin: [0.55, 0.4, 0.31], wrap: [0.04, 0.04, 0.046] };
      const el = (rx, rf, rb, n) => { const o = [], N = n || 12; for (let i = 0; i < N; i++) { const a = i / N * TAU, s2 = Math.sin(a); o.push([Math.cos(a) * rx, s2 * (s2 > 0 ? rf : rb)]); } return o; };
      const up = (cx, cz) => g.at(cx || 0, 0, cz || 0, 0, -PI / 2, 0);        // lofts that rise instead of running along z; a profile's second number is "towards the front"
      const CLOTH = -2;
      // Hips and seat.
      g.mat(0.9, CLOTH).color(C.pants).skin(B.pelvis);
      up().loft([[0.8, el(0.1, 0.07, 0.08)], [0.86, el(0.162, 0.106, 0.122)], [0.94, el(0.172, 0.115, 0.128)], [1.02, el(0.162, 0.108, 0.115)]], true);
      // Jacket, in two lengths so it can bend at the waist and again under the ribs.
      g.color(C.jacket).skin(B.pelvis, B.spine, (x, y) => (y - 0.99) / 0.1);
      up().loft(R ? [[0.84, el(0.196, 0.135, 0.15)], [0.92, el(0.186, 0.127, 0.14)], [0.99, el(0.174, 0.118, 0.128)], [1.1, el(0.166, 0.113, 0.117)], [1.2, el(0.173, 0.121, 0.115)]]
        : [[0.915, el(0.18, 0.122, 0.136)], [0.99, el(0.173, 0.117, 0.127)], [1.04, el(0.17, 0.115, 0.122)], [1.1, el(0.166, 0.113, 0.117)], [1.2, el(0.173, 0.121, 0.115)]], true);
      g.skin(B.spine, B.chest, (x, y) => (y - 1.2) / 0.1);
      up().loft([[1.2, el(0.173, 0.121, 0.115)], [1.3, el(0.19, 0.128, 0.118)], [1.4, el(0.2, 0.125, 0.12)], [1.455, el(0.185, 0.105, 0.112)], [1.49, el(0.1, 0.075, 0.09)], [1.515, el(0.062, 0.058, 0.062)]], true);
      // Belt and buckle.
      if (!R) {
        g.color(C.gear).mat(0.5, 0).skin(B.pelvis);
        up().loft([[0.975, el(0.181, 0.124, 0.136)], [1.02, el(0.178, 0.122, 0.132)]], true);
        g.color(0.5, 0.46, 0.36).mat(0.35, 1).at(0, 0, 0).cbox(-0.022, 0.98, -0.134, 0.022, 1.016, -0.12, 0.004);
      }
      if (R) {
        // A saffron sash over the belt, a leather rig with pouches, a satchel on the hip.
        g.color(C.accent).mat(0.9, CLOTH).skin(B.pelvis, B.spine, (x, y) => (y - 1.0) / 0.1);
        up().loft([[1.0, el(0.18, 0.124, 0.134)], [1.03, el(0.188, 0.132, 0.138)], [1.09, el(0.186, 0.134, 0.134)], [1.13, el(0.178, 0.13, 0.124)]], true);
        g.skin(B.pelvis).at(-0.176, 0, 0.02).cbox(-0.012, 0.8, -0.03, 0.012, 1.03, 0.03, 0.006).at(0, 0, 0);   // the sash's tail
        g.color(C.gear).mat(0.55, 0).skin(B.spine, B.chest, (x, y) => (y - 1.17) / 0.08);
        up().loft([[1.12, el(0.176, 0.134, 0.118)], [1.24, el(0.186, 0.142, 0.12)], [1.36, el(0.197, 0.142, 0.122)], [1.4, el(0.19, 0.128, 0.12)]], true);
        g.skin(B.chest);
        for (const x of [-0.09, -0.028, 0.034, 0.096]) g.cbox(x - 0.027, 1.16, -0.178, x + 0.027, 1.262, -0.136, 0.006).cbox(x - 0.028, 1.25, -0.182, x + 0.028, 1.272, -0.136, 0.004);
        for (const sx of [-1, 1]) g.at(sx * 0.115, 0, 0, 0, 0, 0).cbox(-0.024, 1.38, -0.1, 0.024, 1.478, 0.1, 0.012).at(0, 0, 0);   // straps over the shoulders
        g.skin(B.pelvis).color(C.gear[0] * 1.5, C.gear[1] * 1.5, C.gear[2] * 1.5).mat(0.7, 0).cbox(-0.235, 0.82, -0.02, -0.165, 0.97, 0.1, 0.014);
      } else {
        // A plate carrier with pouches and an indigo flash.
        g.color(C.gear).mat(0.72, 0).skin(B.spine, B.chest, (x, y) => (y - 1.14) / 0.08);
        up().loft([[1.08, el(0.178, 0.14, 0.13)], [1.18, el(0.184, 0.152, 0.136)], [1.36, el(0.198, 0.152, 0.14)], [1.425, el(0.176, 0.128, 0.128)]], true);
        g.skin(B.chest);
        for (const x of [-0.07, 0, 0.07]) g.cbox(x - 0.03, 1.1, -0.2, x + 0.03, 1.215, -0.148, 0.006);
        g.cbox(-0.085, 1.26, -0.165, 0.085, 1.345, -0.148, 0.004);
        g.color(C.accent).mat(0.7, 0).cbox(-0.06, 1.285, -0.169, 0.06, 1.322, -0.164, 0.002);
        g.color(C.gear).mat(0.72, 0);
        for (const sx of [-1, 1]) g.at(sx * 0.118, 0, 0).cbox(-0.03, 1.39, -0.105, 0.03, 1.482, 0.105, 0.012).at(0, 0, 0);
        g.cbox(-0.11, 1.12, 0.128, 0.11, 1.36, 0.165, 0.012);                                                             // the plate on the back
        g.skin(B.pelvis).cbox(0.16, 0.8, -0.05, 0.215, 0.95, 0.04, 0.012);                                                // a holster
      }
      for (const sx of [-1, 1]) {
        const T = sx < 0 ? B.thighL : B.thighR, S = T + 1, F = T + 2, x = sx * 0.095, A = sx < 0 ? B.armL : B.armR, ax = sx * 0.205;
        // Leg: one sleeve of cloth from the hip to the boot, bending at the knee. Thigh, knee and calf each have their own swell.
        g.mat(0.9, CLOTH).color(C.pants).skin(T, S, (X, y) => (0.54 - y) / 0.08);
        g.tube([[x, 0.99, 0.004], [x, 0.93, 0.004], [x * 1.02, 0.84, 0], [x * 1.02, 0.72, -0.006], [x, 0.6, -0.01], [x, 0.52, -0.014], [x, 0.47, -0.008], [x, 0.4, 0.008], [x, 0.31, 0.014], [x, 0.24, 0.008], [x, 0.2, 0.004]],
          R ? [0.06, 0.1, 0.103, 0.097, 0.085, 0.078, 0.074, 0.076, 0.076, 0.07, 0.062] : [0.06, 0.097, 0.098, 0.09, 0.078, 0.072, 0.068, 0.07, 0.069, 0.062, 0.056], 10, [1, 0, 0]);
        if (!R) { g.skin(S).color(C.gear).mat(0.6, 0).at(x, 0.505, 0).cbox(-0.044, -0.062, -0.1, 0.044, 0.058, -0.064, 0.013).at(0, 0, 0); }
        // Boot: a shaft that bends at the ankle, and a foot with a heel, an instep and a rounded toe.
        g.color(C.boot).mat(0.5, 0).skin(S, F, (X, y) => (0.15 - y) / 0.07);
        g.tube([[x, 0.285, 0.006], [x, 0.25, 0.006], [x, 0.17, 0.004], [x, 0.1, 0.002], [x, 0.06, 0]], [0.054, 0.062, 0.058, 0.056, 0.05], 10, [1, 0, 0]);
        const sole = [C.boot[0] * 0.45, C.boot[1] * 0.45, C.boot[2] * 0.45];
        g.skin(F).shade((px, py) => (py < 0.022 ? sole : C.boot)).at(x, 0, 0);
        g.loft([[0.082, rr(-0.036, 0, 0.036, 0.07, 0.016, 3)], [0.06, rr(-0.043, 0, 0.043, 0.1, 0.022, 3)], [0.01, rr(-0.046, 0, 0.046, 0.118, 0.026, 3)], [-0.05, rr(-0.049, 0, 0.049, 0.104, 0.028, 3)],
          [-0.11, rr(-0.05, 0, 0.05, 0.08, 0.026, 3)], [-0.16, rr(-0.047, 0, 0.047, 0.066, 0.024, 3)], [-0.188, rr(-0.04, 0, 0.04, 0.056, 0.022, 3)], [-0.2, rr(-0.028, 0.004, 0.028, 0.042, 0.016, 3)]], true);
        g.shade(null).at(0, 0, 0);
        // Arm, with a ball at the shoulder so no gap ever opens there.
        g.mat(0.9, CLOTH).color(C.jacket).skin(B.chest).at(ax * 0.97, 1.432, 0).lathe([[0, -0.07], [0.04, -0.058], [0.064, -0.03], [0.07, 0], [0.064, 0.03], [0.04, 0.058], [0, 0.07]], 10).at(0, 0, 0);
        g.skin(A, A + 1, (X, y) => (1.17 - y) / 0.06);
        g.tube([[ax, 1.47, 0], [ax, 1.44, 0], [ax, 1.38, 0], [ax, 1.28, 0], [ax, 1.18, 0], [ax, 1.14, 0], [ax, 1.1, 0], [ax, 1.0, 0], [ax, 0.9, 0], [ax, 0.868, 0]], [0.03, 0.06, 0.063, 0.056, 0.05, 0.05, 0.047, 0.044, 0.04, 0.041], 10, [1, 0, 0]);
        // The colours you tell a side by: an armband.
        g.skin(A).color(C.accent).mat(0.85, CLOTH).tube([[ax, 1.345, 0], [ax, 1.33, 0], [ax, 1.29, 0], [ax, 1.275, 0]], [0.056, 0.0625, 0.0595, 0.053], 10, [1, 0, 0]);
      }
      // Neck and head.
      g.skin(B.chest, B.head, (x, y) => (y - 1.47) / 0.06).mat(0.7, 0).color(C.skin);
      g.tube([[0, 1.45, 0.006], [0, 1.5, 0.0], [0, 1.565, -0.006]], [0.056, 0.052, 0.055], 10, [1, 0, 0]);
      g.skin(B.head);
      const head = () => g.at(0, 0, -0.012, 0, 0, 0, [1, 1, 1.13]);
      head().lathe([[0.0, 1.548], [0.05, 1.555], [0.074, 1.59], [0.088, 1.64], [0.093, 1.7], [0.088, 1.755], [0.066, 1.795], [0.03, 1.812], [0.0, 1.815]], 14);
      g.color(C.skin[0] * 0.55, C.skin[1] * 0.5, C.skin[2] * 0.45).at(0, 1.69, -0.113).cbox(-0.01, -0.016, -0.008, 0.01, 0.014, 0.006, 0.005);   // the bridge of the nose
      g.color(0.03, 0.024, 0.02).mat(0.5, 0);
      for (const sx of [-1, 1]) g.at(sx * 0.036, 1.693, -0.104, sx * -0.34, 0, 0).cbox(-0.017, -0.005, -0.004, 0.017, 0.005, 0.004, 0.002).at(sx * 0.037, 1.706, -0.106, sx * -0.34, 0, sx * 0.12).cbox(-0.021, -0.003, -0.004, 0.021, 0.003, 0.004, 0.0015);   // eyes and brows
      g.at(0, 0, 0);
      if (R) {
        // A scarf over the nose and mouth, bunched at the neck; a saffron wrap on the head with its tail down the back.
        g.color(C.wrap).mat(0.9, CLOTH);
        head().lathe([[0.066, 1.505], [0.072, 1.55], [0.084, 1.59], [0.097, 1.64], [0.1, 1.668], [0.095, 1.674]], 14);
        g.skin(B.chest, B.head, (x, y) => (y - 1.47) / 0.08).at(0, 0, 0).lathe([[0.066, 1.462], [0.098, 1.478], [0.108, 1.51], [0.094, 1.545], [0.07, 1.552]], 14);
        g.skin(B.head).color(C.accent);
        head().lathe([[0.096, 1.706], [0.112, 1.714], [0.118, 1.745], [0.113, 1.78], [0.099, 1.806], [0.074, 1.83], [0.038, 1.845], [0.0, 1.848]], 14);
        g.color(C.accent[0] * 0.8, C.accent[1] * 0.8, C.accent[2] * 0.8).at(0, 1.75, -0.012, 0, 0.1, 0.3, [1, 1, 1.13]).lathe([[0.112, -0.016], [0.125, 0], [0.112, 0.016]], 14);
        g.at(0, 1.765, -0.012, 0, -0.08, -0.22, [1, 1, 1.13]).lathe([[0.108, -0.014], [0.121, 0], [0.108, 0.014]], 14);
        g.color(C.accent[0] * 0.9, C.accent[1] * 0.9, C.accent[2] * 0.9).skin(B.chest, B.head, (x, y) => (y - 1.5) / 0.14).at(-0.04, 1.49, 0.112, 0, -0.1, 0.05).cbox(-0.034, 0, -0.007, 0.034, 0.22, 0.007, 0.004);
      } else {
        // A balaclava, goggles, a helmet with the indigo band.
        g.color(C.wrap).mat(0.85, CLOTH);
        head().lathe([[0.062, 1.5], [0.07, 1.55], [0.082, 1.59], [0.095, 1.64], [0.098, 1.672], [0.094, 1.678]], 14);
        head().lathe([[0.093, 1.712], [0.096, 1.716], [0.094, 1.76], [0.07, 1.8], [0.0, 1.82]], 14);
        g.color(0.02, 0.022, 0.03).mat(0.12, 0.3).at(0, 1.695, -0.1).cbox(-0.066, -0.022, -0.024, 0.066, 0.022, 0.0, 0.008);
        g.color(0.03, 0.03, 0.034).mat(0.7, 0); head().lathe([[0.094, 1.68], [0.101, 1.686], [0.101, 1.706], [0.094, 1.712]], 14);
        g.color(0.075, 0.09, 0.135).mat(0.45, 0);
        head().lathe([[0.104, 1.69], [0.118, 1.694], [0.123, 1.735], [0.118, 1.785], [0.1, 1.826], [0.064, 1.855], [0.0, 1.866]], 14);
        g.color(C.accent).mat(0.6, 0); head().lathe([[0.119, 1.7], [0.1255, 1.708], [0.1265, 1.74], [0.1225, 1.75]], 14);
        g.color(0.075, 0.09, 0.135).mat(0.45, 0).at(0, 1.705, -0.13).cbox(-0.07, -0.006, -0.03, 0.07, 0.008, 0.01, 0.004);   // the helmet's brim
      }
      g.at(0, 0, 0);
      const look = LOOKS[team], shape = Object.assign({ noArm: true }, vm.shapes.grip);
      const hr = handGeometry(look[0], look[1], shape), hl = mirrorX(handGeometry(look[0], look[1], Object.assign({ noArm: true }, vm.shapes.guard)));
      return mergeGeos([{ geo: g.build() }, { geo: hr, off: BIND[B.handR], bone: B.handR }, { geo: hl, off: BIND[B.handL], bone: B.handL }]);
    }

    const chars = [], UP = V3(0, 1, 0);
    const _t = Array.from({ length: 24 }, () => V3()), _mf = new THREE.Matrix4(), _mr = new THREE.Matrix4();
    function buildChars() {
      const geos = [bodyGeometry(TEAM_R), bodyGeometry(TEAM_W)];
      const guns = {}; for (const id of WEAPON_IDS) guns[id] = vm.guns[id].d.world;
      for (const e of ents) {
        const bones = BIND.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; });
        const skeleton = new THREE.Skeleton(bones, BIND.map(p => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])));
        const mat = dynMaterial({ vcol: true, vmat: true }), mesh = new THREE.SkinnedMesh(geos[0], mat);
        mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.visible = false; mesh.matrixAutoUpdate = false; scene.add(mesh);
        const gun = new THREE.Mesh(guns.pistol, dynMaterial({ vcol: true, vmat: true })); gun.frustumCulled = false; gun.matrixAutoUpdate = false; gun.visible = false; scene.add(gun);
        chars.push({ mesh, bones, skeleton, gun, geos, guns, team: -1, cur: "", phase: e.slot * 1.7, lx: 0, lz: 0, vx: 0, vz: 0, air: 0, kick: 0, twist: 0, flashT: 0,
          f: V3(), r: V3(), a: V3(), P: V3(), gunO: V3(), Xg: V3(), Yg: V3(), Zg: V3(), muzzle: V3() });
      }
    }
    const setBone = (b, o, X, Y, Z) => { b.matrixWorld.makeBasis(X, Y, Z).setPosition(o); };
    // A frame for a limb that runs along dir, its back towards zRef.
    function limbFrame(dir, zRef, X, Y, Z) { Y.copy(dir).multiplyScalar(-1); Z.copy(zRef).addScaledVector(Y, -zRef.dot(Y)).normalize(); X.crossVectors(Y, Z); }
    // Two bones from A reaching for T (pulled in if it is too far), bending towards pole. K is where the joint ends up.
    function ik2(A, T, l1, l2, pole, K) {
      const d = _t[20].subVectors(T, A); let dist = d.length(); const far = (l1 + l2) * 0.998;
      if (dist > far) { T.copy(A).addScaledVector(d, far / dist); dist = far; }
      dist = Math.max(dist, Math.abs(l1 - l2) + 0.01); d.normalize();
      const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
      const p = _t[21].copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
      K.copy(A).addScaledVector(d, a).addScaledVector(p, h);
    }
    // up leaned towards fwd by ang: fills Y (the new up) and Z (the new back).
    function leanFrame(up, fwd, ang, Y, Z) { const c = Math.cos(ang), s2 = Math.sin(ang); Y.copy(up).multiplyScalar(c).addScaledVector(fwd, s2); Z.copy(fwd).multiplyScalar(-c).addScaledVector(up, s2); }

    function poseChar(c, e, x, y, z, dt) {
      const B = BONE, bn = c.bones, id = e.cur, gd = vm.guns[id].d, w = WEAPONS[id], long = w.slot === 0;
      const act = e.alive && (e.planting >= 0 || e.defusing >= 0) ? 1 : 0;
      c.act = damp(c.act || 0, act, 9, dt);
      // Bladed towards the weapon: the left shoulder leads.
      const twist = (long ? 0.42 : 0.12) * (1 - c.act), yawB = e.yaw - twist * 0.45, yawC = e.yaw - twist;
      const f = c.f.set(-Math.sin(yawB), 0, -Math.cos(yawB)), r = c.r.set(Math.cos(yawB), 0, -Math.sin(yawB));
      const fc = _t[0].set(-Math.sin(yawC), 0, -Math.cos(yawC)), rc = _t[1].set(Math.cos(yawC), 0, -Math.sin(yawC));
      const pitch = clamp(e.pitch + (e.slot === mySlot ? e.recY * DEG : 0), -1.35, 1.35);
      // How it is moving, as the eye would judge it.
      if (dt > 0) { const ivx = (x - c.lx) / dt, ivz = (z - c.lz) / dt; if (Math.hypot(ivx, ivz) < 12) { c.vx = damp(c.vx, ivx, 14, dt); c.vz = damp(c.vz, ivz, 14, dt); } else { c.vx = c.vz = 0; } c.lx = x; c.lz = z; }
      if (TEST && TEST.charVel) { c.vx = TEST.charVel[0]; c.vz = TEST.charVel[1]; }
      const dead = !e.alive, sp = dead ? 0 : Math.hypot(c.vx, c.vz), mv = clamp01(sp / 1.1);
      c.air = damp(c.air, e.ground || dead ? 0 : 1, 14, dt);
      const half = 0.13 + 0.04 * sp;
      c.phase += sp / (half * 1.3) * dt;
      if (TEST && TEST.charPhase !== undefined) c.phase = TEST.charPhase;
      const md = _t[2]; if (sp > 0.25) md.set(c.vx / sp, 0, c.vz / sp); else md.copy(f);
      const vf = c.vx * f.x + c.vz * f.z, cr = Math.max(e.crouchAmt, c.act * 0.95);
      // A body that has been hit folds at the knees first, then goes over backwards.
      const fall = dead ? clamp01(e.dieT / 0.75) : 0, fk = fall * fall * (3 - 2 * fall), buckle = dead ? Math.sin(Math.min(1, e.dieT / 0.5) * PI) * 0.3 : 0;
      c.kick = damp(c.kick, 0, 16, dt);
      const bob = (1 - Math.abs(Math.cos(c.phase))) * 0.04 * mv * (1 - c.air);
      const P = c.P.set(x, y + 0.885 - cr * 0.36 - bob - buckle + c.air * 0.03, z).addScaledVector(r, Math.sin(c.phase) * 0.02 * mv).addScaledVector(f, -0.02 - cr * 0.06 + c.act * 0.1);
      setBone(bn[B.root], _t[3].set(x, y, z), r, UP, _t[4].copy(f).multiplyScalar(-1));
      setBone(bn[B.pelvis], P, r, UP, _t[4]);
      // Spine, chest and head lean with the stride, the crouch and the aim.
      const lean = 0.08 + cr * 0.3 + clamp(vf, -3, 6) * 0.02 - pitch * 0.28 + c.act * 0.45, Ys = _t[5], Zs = _t[6];
      leanFrame(UP, f, lean, Ys, Zs);
      const spineO = _t[7].copy(P).addScaledVector(UP, 0.08); setBone(bn[B.spine], spineO, r, Ys, Zs);
      const Yc = _t[8], Zc = _t[9]; leanFrame(UP, fc, lean + 0.06 + cr * 0.12 - pitch * 0.22, Yc, Zc);
      const chestO = _t[10].copy(spineO).addScaledVector(Ys, 0.2); setBone(bn[B.chest], chestO, rc, Yc, Zc);
      const fh = _t[11].set(-Math.sin(e.yaw), 0, -Math.cos(e.yaw)), rh = _t[12].set(Math.cos(e.yaw), 0, -Math.sin(e.yaw)), Yh = _t[13], Zh = _t[14];
      leanFrame(UP, fh, 0.05 - pitch * 0.85 + c.act * 0.4 + fk * 0.2, Yh, Zh);
      const headO = _t[15].copy(chestO).addScaledVector(Yc, 0.28); setBone(bn[B.head], headO, rh, Yh, Zh);
      // The weapon points where its owner looks.
      const rl = e.reloadT > 0 ? 1 - e.reloadT / w.reload : -1, tilt = rl >= 0 ? track([[0, 0], [0.12, 1], [0.75, 1], [0.9, 0]], rl) : 0;
      const gp = pitch + tilt * 0.3 - c.kick * 0.02, cp = Math.cos(gp), a = c.a.set(-Math.sin(e.yaw) * cp, Math.sin(gp), -Math.cos(e.yaw) * cp);
      const Zg = c.Zg.copy(a).multiplyScalar(-1), Xg = c.Xg.copy(rh), Yg = c.Yg.crossVectors(Zg, Xg), gunO = c.gunO.copy(chestO);
      if (long) gunO.addScaledVector(rc, 0.085).addScaledVector(Yc, 0.178 - tilt * 0.05).addScaledVector(a, 0.2 - c.kick * 0.03);
      else gunO.addScaledVector(rc, 0.03).addScaledVector(Yc, 0.2 - tilt * 0.06).addScaledVector(a, 0.5 - c.kick * 0.04 - tilt * 0.12);
      // Arms: wrists where the hands sit on the weapon, elbows down and out.
      const gs = (p, out) => out.copy(gunO).addScaledVector(Xg, p[0]).addScaledVector(Yg, p[1]).addScaledVector(Zg, p[2]);
      const hold = (1 - c.act) * (1 - fk);
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, A = k ? B.armR : B.armL, hp = k ? gd.right : gd.left, hf = k ? gd.rightF : gd.leftF;
        const S = _t[16].copy(chestO).addScaledVector(rc, sx * 0.205).addScaledVector(Yc, 0.2), W = gs(hp.pos, _t[17]);
        if (!k && rl >= 0) { const tm = track([[0.06, 0], [0.22, 1], [0.7, 1], [0.86, 0]], rl), dip = track([[0.24, 0], [0.38, 1], [0.5, 1], [0.66, 0]], rl); W.lerp(gs(gd.lhMag, _t[18]), tm).addScaledVector(UP, -0.22 * dip); }
        // Hands that are not on the weapon: down to the charge, or loose at the sides.
        if (hold < 0.999) { const rest = _t[18]; if (c.act > 0.01 && !dead) rest.set(x, y + 0.2, z).addScaledVector(f, 0.42).addScaledVector(r, sx * 0.09); else rest.copy(S).addScaledVector(UP, -0.5).addScaledVector(r, sx * 0.12).addScaledVector(f, 0.05); W.lerp(rest, 1 - hold); }
        const pole = _t[19].set(0, -1, 0).addScaledVector(rc, sx * (k ? 0.75 : 0.35)).addScaledVector(fc, k ? -0.3 : 0.1), E = _t[22];
        ik2(S, W, L_ARM, L_FORE, pole, E);
        const X = _t[23], Y = _t[18], Z = _t[19], d1 = _t[21].subVectors(E, S).normalize(); limbFrame(d1, Zg, X, Y, Z); setBone(bn[A], S, X, Y, Z);
        const d2 = _t[21].subVectors(W, E).normalize(); limbFrame(d2, Zg, X, Y, Z); setBone(bn[A + 1], E, X, Y, Z);
        // The hand keeps the weapon's grip; let go, it simply follows the forearm.
        if (hold > 0.5) { X.set(0, 0, 0).addScaledVector(Xg, hf.x.x).addScaledVector(Yg, hf.x.y).addScaledVector(Zg, hf.x.z); Y.set(0, 0, 0).addScaledVector(Xg, hf.y.x).addScaledVector(Yg, hf.y.y).addScaledVector(Zg, hf.y.z); Z.crossVectors(X, Y); }
        else { Z.copy(d2).multiplyScalar(-1); Y.copy(rc).multiplyScalar(-sx).addScaledVector(Z, sx * rc.dot(Z)).normalize(); X.crossVectors(Y, Z); }
        setBone(bn[A + 2], W, X, Y, Z);
      }
      // Legs: each foot goes where its step lands; the knee points the way the body faces.
      const back = _t[4].copy(f).multiplyScalar(-1);
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, T = k ? B.thighR : B.thighL, ph = c.phase + (k ? PI : 0), swing = Math.max(0, -Math.sin(ph)), idle = 1 - mv;
        let along = half * Math.cos(ph) * mv, lift = swing * (0.07 + 0.035 * sp) * mv;
        const tuck = c.air; along = lerp(along, k ? -0.16 : 0.14, tuck); lift = lerp(lift, k ? 0.2 : 0.12, tuck);
        const foot = _t[16].set(x, y + lift, z).addScaledVector(r, sx * (0.105 + 0.035 * idle + cr * 0.04)).addScaledVector(md, along).addScaledVector(f, idle * (k ? -0.13 : 0.13) * (1 - c.act * 0.6));
        const ankle = _t[17].copy(foot).addScaledVector(UP, 0.09), hip = _t[22].copy(P).addScaledVector(r, sx * 0.095).addScaledVector(UP, -0.02), K = _t[5];
        const pole = _t[6].copy(f).addScaledVector(r, sx * 0.28).addScaledVector(UP, 0.15);
        ik2(hip, ankle, L_THIGH, L_SHIN, pole, K);
        const X = _t[23], Y = _t[18], Z = _t[19], d1 = _t[21].subVectors(K, hip).normalize(); limbFrame(d1, back, X, Y, Z); setBone(bn[T], hip, X, Y, Z);
        const d2 = _t[21].subVectors(ankle, K).normalize(); limbFrame(d2, back, X, Y, Z); setBone(bn[T + 1], K, X, Y, Z);
        // Toes down while the foot is in the air, flat when it is planted.
        leanFrame(UP, f, Math.min(0.7, lift * 5) + tuck * 0.3, Y, Z); setBone(bn[T + 2], ankle, r, Y, Z);
      }
      // Going over: the whole pose turns about the heels and settles on its back.
      if (fk > 0) {
        const side = (e.slot & 1 ? 1 : -1) * 0.5;
        _mf.makeTranslation(x, y + fk * 0.125, z); _mr.makeRotationAxis(r, fk * (PI / 2 - 0.05)); _mf.multiply(_mr); _mr.makeRotationY(fk * side); _mf.multiply(_mr); _mr.makeTranslation(-x, -y, -z); _mf.multiply(_mr);
        for (let i = 0; i < bn.length; i++) bn[i].matrixWorld.premultiply(_mf);
      }
      c.skeleton.update();
      // The weapon itself, and where its muzzle is for the flash and the tracer.
      c.gun.matrix.makeBasis(Xg, Yg, Zg).setPosition(gunO);
      if (fk > 0) { _mr.makeRotationAxis(Zg, fk * 1.4); c.gun.matrix.multiply(_mr); c.gun.matrix.elements[13] = lerp(gunO.y, y + 0.05, fk); }
      c.gun.matrixWorldNeedsUpdate = true;
      gs(gd.muzzle, c.muzzle);
    }
    bus.on("shot", (e) => { const c = chars[e.slot]; if (c) { c.kick = 1; c.flashT = 0.05; } });

    function updateChars(alpha, dt) {
      for (const e of ents) {
        const c = chars[e.slot];
        const tp = TEST && TEST.thirdPerson;
        const show = G.started && (e.alive ? (e.slot !== camSlot || tp || !playing) : e.dieT < 3.2);
        c.mesh.visible = show; c.gun.visible = show && c.act < 0.5;
        if (!show) continue;
        if (c.team !== e.team) { c.team = e.team; c.mesh.geometry = c.geos[e.team]; }
        if (c.cur !== e.cur) { c.cur = e.cur; c.gun.geometry = c.guns[e.cur]; }
        const own = e.slot === mySlot || (isHost() && e.bot);
        const x = own ? lerp(e.px, e.x, alpha) : e.x, y = own ? lerp(e.py, e.y, alpha) : e.y, z = own ? lerp(e.pz, e.z, alpha) : e.z;
        poseChar(c, e, x, y, z, dt);
        const fade = e.alive ? 1 : clamp01((3.2 - e.dieT) / 0.7);
        c.mesh.material.uniforms.uFade.value = fade; c.gun.material.uniforms.uFade.value = fade;
      }
    }

    /* ================================================================ *
     * WHAT A SHOT LEAVES BEHIND
     * Tracers, muzzle light, dust and chips and sparks where bullets land, holes in the
     * walls, brass on the ground, the charge itself, and what happens when it goes off:
     * in a dye works, that is a lot of colour.
     * ================================================================ */
    function bombGeometry() {
      const g = GB();
      g.color(0.46, 0.1, 0.07).mat(0.8, 0);
      for (const [x, y] of [[-0.043, 0.022], [0, 0.022], [0.043, 0.022], [-0.0215, 0.059], [0.0215, 0.059]]) { g.rod(x, y, -0.115, 0.115, 0.021, 8); }
      g.color(0.75, 0.7, 0.6).mat(0.9, 0); for (const [x, y] of [[-0.043, 0.022], [0, 0.022], [0.043, 0.022], [-0.0215, 0.059], [0.0215, 0.059]]) for (const z of [-0.117, 0.117]) g.rod(x, y, z - 0.002, z + 0.002, 0.0195, 8);
      g.color(0.06, 0.06, 0.065).mat(0.6, 0);
      for (const z of [-0.07, 0.07]) g.loft([[z - 0.012, [[-0.066, 0], [0.066, 0], [0.068, 0.03], [0.045, 0.082], [-0.045, 0.082], [-0.068, 0.03]]], [z + 0.012, [[-0.066, 0], [0.066, 0], [0.068, 0.03], [0.045, 0.082], [-0.045, 0.082], [-0.068, 0.03]]]]);
      g.color(0.2, 0.21, 0.23).mat(0.42, 0.3).cbox(-0.04, 0.078, -0.045, 0.04, 0.108, 0.045, 0.005);
      g.color(0.02, 0.05, 0.03).mat(0.15, 0).cbox(-0.03, 0.108, -0.03, 0.012, 0.1095, 0.03, 0.0005);
      g.color(0.7, 0.5, 0.08).mat(0.5, 0).tube([[0.03, 0.1, 0.04], [0.055, 0.1, 0.07], [0.05, 0.07, 0.11], [0.03, 0.05, 0.118]], 0.0035, 6).tube([[-0.03, 0.1, 0.04], [-0.05, 0.11, 0.08], [-0.03, 0.075, 0.115]], 0.0035, 6);
      return g.build();
    }
    const fx = (() => {
      /* ---- particles: one pool, one draw ---- */
      const MAXP = 360;
      const px = new Float32Array(MAXP * 3), pv = new Float32Array(MAXP * 3), pc = new Float32Array(MAXP * 4), pm = new Float32Array(MAXP * 4);
      const life = new Float32Array(MAXP), maxLife = new Float32Array(MAXP), grow = new Float32Array(MAXP), spin = new Float32Array(MAXP), drag = new Float32Array(MAXP), grav = new Float32Array(MAXP), alpha0 = new Float32Array(MAXP), floorY = new Float32Array(MAXP);
      let pNext = 0;
      const quad = new THREE.InstancedBufferGeometry();
      quad.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3)); quad.setIndex([0, 1, 2, 0, 2, 3]);
      const aPos = new THREE.InstancedBufferAttribute(px, 3), aVel = new THREE.InstancedBufferAttribute(pv, 3), aCol = new THREE.InstancedBufferAttribute(pc, 4), aMisc = new THREE.InstancedBufferAttribute(pm, 4);
      for (const a of [aPos, aVel, aCol, aMisc]) a.setUsage(THREE.DynamicDrawUsage);
      quad.setAttribute("iPos", aPos); quad.setAttribute("iVel", aVel); quad.setAttribute("iCol", aCol); quad.setAttribute("iMisc", aMisc);
      quad.instanceCount = MAXP;
      const pMat = new THREE.ShaderMaterial({
        defines: DEFINES(), transparent: true, premultipliedAlpha: true, depthWrite: false, uniforms: {},
        vertexShader: `
attribute vec3 iPos, iVel; attribute vec4 iCol, iMisc;
varying vec2 vUv; varying vec4 vCol; varying vec3 vK;
void main(){
  vec4 mv = viewMatrix * vec4(iPos, 1.0); vec2 q = position.xy, off; float kind = iMisc.z;
  if (kind > 0.5 && kind < 1.5) {
    // A spark is drawn stretched along the way it is flying.
    vec3 vv = mat3(viewMatrix) * iVel; vec2 d = normalize(vv.xy + vec2(1e-4)); float len = iMisc.x * (1.0 + length(vv) * 0.09);
    off = d * q.y * len + vec2(-d.y, d.x) * q.x * iMisc.x * 0.22;
  } else { float c = cos(iMisc.y), s = sin(iMisc.y); off = vec2(q.x * c - q.y * s, q.x * s + q.y * c) * iMisc.x; }
  mv.xy += off; gl_Position = projectionMatrix * mv;
  if (iCol.a <= 0.0 && kind < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vUv = q + 0.5; vCol = iCol; vK = vec3(kind, iMisc.w, iMisc.y);
}`,
        fragmentShader: GLSL_OUT + `
varying vec2 vUv; varying vec4 vCol; varying vec3 vK;
void main(){
  vec2 p = vUv - 0.5; float r = length(p) * 2.0, kind = vK.x;
  if (kind < 0.5) {
    // Smoke and dust: soft, with a ragged edge that is different for every puff.
    float n = sin(p.x * 9.0 + vK.z * 7.0) * sin(p.y * 8.0 - vK.z * 5.0) * 0.22 + sin(p.x * 23.0 - vK.z * 3.0) * sin(p.y * 19.0 + vK.z * 2.0) * 0.1;
    float a = smoothstep(1.0, 0.2, r + n) * vCol.a;
    gl_FragColor = vec4(sfOut(vCol.rgb * (0.82 + 0.3 * (0.5 - p.y))) * a, a);
  } else if (kind < 1.5) {
    float a = smoothstep(0.5, 0.0, abs(p.x)) * smoothstep(0.5, 0.2, abs(p.y));
    gl_FragColor = vec4(sfOut(vCol.rgb * a * vCol.a), 0.0);
  } else if (kind < 2.5) {
    float a = pow(max(0.0, 1.0 - r), 2.2);
    gl_FragColor = vec4(sfOut(vCol.rgb * a * vCol.a), 0.0);
  } else {
    if (r > 0.82) discard;
    gl_FragColor = vec4(sfOut(vCol.rgb), 1.0);
  }
}`,
      });
      const pMesh = new THREE.Mesh(quad, pMat); pMesh.frustumCulled = false; pMesh.renderOrder = 20; scene.add(pMesh);
      const _lp = [0, 0, 0];
      // kind 0 smoke/dust (lit by the place it is in), 1 spark, 2 glow, 3 chip. o: { grow, spin, drag, grav, floor, raw }
      function emit(kind, x, y, z, vx, vy, vz, size, lifeS, r, g, b, a, o) {
        const i = pNext; pNext = (pNext + 1) % MAXP; o = o || {};
        if (kind === 0 || kind === 3) { probeAt(x, y, z, _lp); const k = o.raw ? 1 : 1.9; r *= _lp[0] * k + 0.02; g *= _lp[1] * k + 0.02; b *= _lp[2] * k + 0.02; }
        px[i * 3] = x; px[i * 3 + 1] = y; px[i * 3 + 2] = z; pv[i * 3] = vx; pv[i * 3 + 1] = vy; pv[i * 3 + 2] = vz;
        pc[i * 4] = r; pc[i * 4 + 1] = g; pc[i * 4 + 2] = b; pc[i * 4 + 3] = a; alpha0[i] = a;
        pm[i * 4] = size; pm[i * 4 + 1] = Math.random() * TAU; pm[i * 4 + 2] = kind; pm[i * 4 + 3] = 0;
        life[i] = maxLife[i] = lifeS; grow[i] = o.grow || 0; spin[i] = o.spin === undefined ? (Math.random() - 0.5) * 1.2 : o.spin; drag[i] = o.drag === undefined ? 2 : o.drag; grav[i] = o.grav || 0; floorY[i] = o.floor === undefined ? -99 : o.floor;
      }
      function stepParticles(dt) {
        for (let i = 0; i < MAXP; i++) {
          if (life[i] <= 0) continue;
          life[i] -= dt;
          if (life[i] <= 0) { pc[i * 4 + 3] = 0; pm[i * 4] = 0; continue; }
          const k = Math.exp(-drag[i] * dt), j = i * 3;
          pv[j] *= k; pv[j + 1] = pv[j + 1] * k - grav[i] * dt; pv[j + 2] *= k;
          px[j] += pv[j] * dt; px[j + 1] += pv[j + 1] * dt; px[j + 2] += pv[j + 2] * dt;
          if (px[j + 1] < floorY[i]) { px[j + 1] = floorY[i]; pv[j + 1] *= -0.35; pv[j] *= 0.6; pv[j + 2] *= 0.6; }
          pm[i * 4] += grow[i] * dt; pm[i * 4 + 1] += spin[i] * dt;
          const f = life[i] / maxLife[i], kind = pm[i * 4 + 2];
          pc[i * 4 + 3] = alpha0[i] * (kind < 0.5 ? Math.min(1, f * 1.6) * Math.min(1, (1 - f) * 12 + 0.2) : kind > 2.5 ? 1 : f);
        }
        aPos.needsUpdate = aVel.needsUpdate = aCol.needsUpdate = aMisc.needsUpdate = true;
      }
      const rnd = (a) => (Math.random() - 0.5) * 2 * a;

      /* ---- tracers ---- */
      const MAXT = 14, tPos = new Float32Array(MAXT * 12), tUv = new Float32Array(MAXT * 12), tGeo = new THREE.BufferGeometry(), tIdx = [];
      for (let i = 0; i < MAXT; i++) { tIdx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3); for (let k = 0; k < 4; k++) { tUv[(i * 4 + k) * 3] = k === 0 || k === 3 ? -1 : 1; tUv[(i * 4 + k) * 3 + 1] = k < 2 ? 0 : 1; } }
      const tPosA = new THREE.BufferAttribute(tPos, 3); tPosA.setUsage(THREE.DynamicDrawUsage); const tUvA = new THREE.BufferAttribute(tUv, 3); tUvA.setUsage(THREE.DynamicDrawUsage);
      tGeo.setAttribute("position", tPosA); tGeo.setAttribute("aUvw", tUvA); tGeo.setIndex(tIdx);
      const tMesh = new THREE.Mesh(tGeo, new THREE.ShaderMaterial({
        defines: DEFINES(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        vertexShader: "attribute vec3 aUvw; varying vec3 vU; void main(){ vU = aUvw; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }",
        fragmentShader: GLSL_OUT + "varying vec3 vU; void main(){ float a = smoothstep(1.0, 0.0, abs(vU.x)) * smoothstep(0.0, 0.25, vU.y) * smoothstep(1.0, 0.85, vU.y); gl_FragColor = vec4(sfOut(vec3(1.0, 0.82, 0.5) * a * vU.z * 2.2), 1.0); }",
      }));
      tMesh.frustumCulled = false; tMesh.renderOrder = 21; scene.add(tMesh);
      const tr = Array.from({ length: MAXT }, () => ({ on: false, sx: 0, sy: 0, sz: 0, dx: 0, dy: 0, dz: 0, len: 0, t: 0, w: 0.012 }));
      let tNext = 0;
      const _s = V3(), _h = V3(), _sd = V3(), _cm = V3();
      function stepTracers(dt) {
        for (let i = 0; i < MAXT; i++) {
          const t = tr[i], o = i * 12;
          if (t.on) { t.t += dt; if (t.t * 260 > t.len + 8) t.on = false; }
          if (!t.on) { for (let k = 0; k < 12; k++) tPos[o + k] = 0; for (let k = 0; k < 4; k++) tUv[(i * 4 + k) * 3 + 2] = 0; continue; }
          const head = Math.min(t.len, t.t * 260 + 1.2), tail = Math.max(0, Math.min(t.len, t.t * 260 - 7));
          _s.set(t.sx + t.dx * tail, t.sy + t.dy * tail, t.sz + t.dz * tail); _h.set(t.sx + t.dx * head, t.sy + t.dy * head, t.sz + t.dz * head);
          _cm.copy(camera.position).sub(_s); _sd.set(t.dx, t.dy, t.dz).cross(_cm).normalize();
          // The same thin line on screen at both ends, however near or far each end is.
          const w = Math.min(t.w, 0.003 + _cm.length() * 0.0022), w2 = Math.min(t.w, 0.003 + camera.position.distanceTo(_h) * 0.0022), fade = head - tail < 0.3 ? 0 : 1;
          tPos[o] = _s.x - _sd.x * w; tPos[o + 1] = _s.y - _sd.y * w; tPos[o + 2] = _s.z - _sd.z * w; tPos[o + 3] = _s.x + _sd.x * w; tPos[o + 4] = _s.y + _sd.y * w; tPos[o + 5] = _s.z + _sd.z * w;
          tPos[o + 6] = _h.x + _sd.x * w2; tPos[o + 7] = _h.y + _sd.y * w2; tPos[o + 8] = _h.z + _sd.z * w2; tPos[o + 9] = _h.x - _sd.x * w2; tPos[o + 10] = _h.y - _sd.y * w2; tPos[o + 11] = _h.z - _sd.z * w2;
          for (let k = 0; k < 4; k++) tUv[(i * 4 + k) * 3 + 2] = fade;
        }
        tPosA.needsUpdate = tUvA.needsUpdate = true;
      }

      /* ---- holes and scorches: darkening painted onto what is there ---- */
      const MAXD = 56, dMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
        defines: DEFINES(), transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
        vertexShader: "varying vec2 vUv; varying float vSeed; void main(){ vUv = uv; vSeed = instanceMatrix[3].x * 7.3 + instanceMatrix[3].z * 3.1; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }",
        fragmentShader: `
varying vec2 vUv; varying float vSeed;
void main(){
  vec2 p = vUv - 0.5; float a = atan(p.y, p.x), r = length(p) * 2.0;
  float rag = 0.12 * sin(a * 5.0 + vSeed) + 0.07 * sin(a * 11.0 - vSeed * 2.0);
  float hole = smoothstep(0.34, 0.2, r + rag * 0.5), soot = smoothstep(1.0, 0.25, r + rag);
  float k = max(hole * 0.88, soot * 0.42);
  gl_FragColor = vec4(vec3(1.0 - k), 1.0);
}`,
      }), MAXD);
      dMesh.frustumCulled = false; dMesh.renderOrder = 5; dMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(dMesh);
      const _dm = new THREE.Matrix4(), _dq = new THREE.Quaternion(), _dz = V3(0, 0, 1), _dn = V3(), _dp = V3(), _ds = V3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
      let dNext = 0;
      for (let i = 0; i < MAXD; i++) dMesh.setMatrixAt(i, ZERO);
      function decal(x, y, z, nx, ny, nz, size) {
        _dn.set(nx, ny, nz); _dq.setFromUnitVectors(_dz, _dn); _dp.set(x + nx * 0.006, y + ny * 0.006, z + nz * 0.006); _ds.set(size, size, 1);
        dMesh.setMatrixAt(dNext, _dm.compose(_dp, _dq, _ds)); dNext = (dNext + 1) % MAXD; dMesh.instanceMatrix.needsUpdate = true;
      }

      /* ---- brass ---- */
      const MAXC = 10, cGeo = new THREE.CylinderGeometry(0.0056, 0.0056, 0.026, 7); cGeo.rotateX(PI / 2);
      const cMesh = new THREE.InstancedMesh(cGeo, dynMaterial({ color: 0xb98a35, metal: 1, rough: 0.3 }), MAXC);
      cMesh.frustumCulled = false; cMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(cMesh);
      const cs = Array.from({ length: MAXC }, () => ({ t: 0, p: V3(), v: V3(), e: new THREE.Euler(), w: V3(), floor: 0 }));
      let cNext = 0;
      for (let i = 0; i < MAXC; i++) cMesh.setMatrixAt(i, ZERO);
      function stepCasings(dt) {
        for (let i = 0; i < MAXC; i++) {
          const c = cs[i]; if (c.t <= 0) continue;
          c.t -= dt; c.v.y -= 9.8 * dt; c.p.addScaledVector(c.v, dt);
          if (c.p.y < c.floor + 0.006) { c.p.y = c.floor + 0.006; if (Math.abs(c.v.y) > 0.6) bus.emit("casing", c.p); c.v.y *= -0.38; c.v.x *= 0.55; c.v.z *= 0.55; c.w.multiplyScalar(0.5); }
          c.e.x += c.w.x * dt; c.e.y += c.w.y * dt; c.e.z += c.w.z * dt;
          if (c.t <= 0) cMesh.setMatrixAt(i, ZERO); else { _dq.setFromEuler(c.e); _ds.setScalar(1); cMesh.setMatrixAt(i, _dm.compose(c.p, _dq, _ds)); }
        }
        cMesh.instanceMatrix.needsUpdate = true;
      }

      /* ---- the charge ---- */
      const bomb = new THREE.Mesh(bombGeometry(), dynMaterial({ vcol: true, vmat: true })); bomb.visible = false; bomb.matrixAutoUpdate = false; bomb.frustumCulled = false; scene.add(bomb);
      let beepAt = 0, shake = 0, flashLife = 0;
      const _bm = new THREE.Matrix4(), _bp = V3();

      /* ---- what the dust looks like for each thing a bullet can hit ---- */
      const SURF_DUST = [[0.62, 0.59, 0.53], [0.8, 0.76, 0.68], [0.42, 0.3, 0.19], [0.5, 0.5, 0.52], [0.72, 0.64, 0.5], [0.8, 0.78, 0.72], [0.2, 0.3, 0.6], [0.6, 0.36, 0.25]];
      function dyeAt(x, z) { for (const p of MAP.props) if (p.type === "dye" && Math.hypot(x - p.x, z - p.z) < p.r + 0.1) return p.dye === 4 ? [0.3, 0.38, 0.4] : DYES[p.dye]; return null; }
      function impact(s) {
        const h = s.wall, x = h.x, y = h.y, z = h.z, nx = h.nx, ny = h.ny, nz = h.nz, sf = h.surf, S = MAP.SURF;
        if (sf === S.water) {
          const d = dyeAt(x, z) || [0.3, 0.38, 0.4];
          for (let i = 0; i < 7; i++) emit(3, x + rnd(0.05), y + 0.03, z + rnd(0.05), rnd(1.2), 1.6 + Math.random() * 2.4, rnd(1.2), 0.03 + Math.random() * 0.03, 0.9, d[0], d[1], d[2], 1, { grav: 9, drag: 0.3, raw: false });
          emit(0, x, y + 0.08, z, 0, 0.9, 0, 0.16, 0.5, d[0], d[1], d[2], 0.55, { grow: 0.9, drag: 2 });
          return;
        }
        const c = SURF_DUST[sf] || SURF_DUST[0];
        if (sf === S.metal) {
          for (let i = 0; i < 6; i++) emit(1, x, y, z, nx * 3 + rnd(3.5), ny * 3 + rnd(3.5) + 1, nz * 3 + rnd(3.5), 0.05, 0.16 + Math.random() * 0.14, 9, 5.5, 2.2, 1, { grav: 7, drag: 1 });
          emit(2, x + nx * 0.03, y + ny * 0.03, z + nz * 0.03, 0, 0, 0, 0.32, 0.06, 7, 4.5, 2, 1);
          decal(x, y, z, nx, ny, nz, 0.055);
          return;
        }
        // A burst along the wall's normal, a slower cloud that hangs, and bits that fall.
        emit(0, x + nx * 0.04, y + ny * 0.04, z + nz * 0.04, nx * 1.6 + rnd(0.3), ny * 1.6 + 0.3, nz * 1.6 + rnd(0.3), 0.1, 0.42, c[0], c[1], c[2], 0.6, { grow: 1.3, drag: 5 });
        emit(0, x + nx * 0.06, y + ny * 0.06, z + nz * 0.06, nx * 0.5 + rnd(0.2), ny * 0.5 + 0.25, nz * 0.5 + rnd(0.2), 0.16, 0.95, c[0], c[1], c[2], 0.32, { grow: 0.55, drag: 2.5 });
        if (sf !== S.cloth) {
          const n = sf === S.wood ? 5 : 4;
          for (let i = 0; i < n; i++) emit(3, x + nx * 0.02, y + ny * 0.02, z + nz * 0.02, nx * 2.2 + rnd(1.6), ny * 2.2 + rnd(1.6) + 1.2, nz * 2.2 + rnd(1.6), 0.012 + Math.random() * 0.016, 0.8, c[0] * 0.8, c[1] * 0.8, c[2] * 0.8, 1, { grav: 9.5, drag: 0.4 });
          decal(x, y, z, nx, ny, nz, sf === S.wood ? 0.06 : 0.075 + Math.random() * 0.03);
        }
      }
      function fleshless(s) {
        // A hit on a person: cloth dust and a couple of threads, never anything red.
        const x = s.ox + s.dx * s.t, y = s.oy + s.dy * s.t, z = s.oz + s.dz * s.t;
        emit(0, x, y, z, -s.dx * 0.8 + rnd(0.3), 0.5, -s.dz * 0.8 + rnd(0.3), 0.09, 0.4, 0.85, 0.82, 0.76, 0.55, { grow: 1.1, drag: 4 });
        for (let i = 0; i < 3; i++) emit(3, x, y, z, -s.dx * 1.5 + rnd(1.5), 1 + rnd(1), -s.dz * 1.5 + rnd(1.5), 0.01 + Math.random() * 0.01, 0.6, 0.7, 0.66, 0.58, 1, { grav: 9, drag: 0.5 });
      }
      const _mz = V3();
      bus.on("shot", (e, s) => {
        const mine = e.slot === camSlot && camSlot === mySlot && !(TEST && TEST.thirdPerson), c = chars[e.slot];
        // Where the bullet seems to leave from: my own weapon's muzzle, or theirs.
        if (mine) { if (vm.cur) vmToWorld(vm.guns[vm.cur].d.muzzle, _mz); else _mz.set(s.ox + s.dx * 0.6, s.oy - 0.08, s.oz + s.dz * 0.6); }
        else if (c && c.mesh.visible) _mz.copy(c.muzzle); else _mz.set(s.ox + s.dx * 0.7, s.oy - 0.1, s.oz + s.dz * 0.7);
        const ex = s.ox + s.dx * s.t, ey = s.oy + s.dy * s.t, ez = s.oz + s.dz * s.t, dx = ex - _mz.x, dy = ey - _mz.y, dz = ez - _mz.z, len = Math.hypot(dx, dy, dz);
        if (len > 2.5) { const t = tr[tNext]; tNext = (tNext + 1) % MAXT; t.on = true; t.t = mine ? 0.004 : 0; t.len = len; t.sx = _mz.x; t.sy = _mz.y; t.sz = _mz.z; t.dx = dx / len; t.dy = dy / len; t.dz = dz / len; t.w = s.w.id === "longbow" ? 0.05 : 0.03; }
        // The flash lights what is near it for an instant.
        U.uFlashPos.value.set(_mz.x, _mz.y, _mz.z, mine ? 1.0 : 1.6); flashLife = 0.055;
        if (!mine) { emit(2, _mz.x, _mz.y, _mz.z, 0, 0, 0, s.w.slot === 0 ? 0.55 : 0.36, 0.05, 9, 5.5, 2.2, 1, { drag: 0 }); emit(2, _mz.x + s.dx * 0.12, _mz.y + s.dy * 0.12, _mz.z + s.dz * 0.12, 0, 0, 0, 0.3, 0.05, 12, 10, 7, 1, { drag: 0 }); }
        // A wisp of smoke at the muzzle.
        emit(0, _mz.x + s.dx * 0.1, _mz.y + s.dy * 0.1, _mz.z + s.dz * 0.1, s.dx * 0.9 + rnd(0.15), 0.25 + s.dy * 0.9, s.dz * 0.9 + rnd(0.15), 0.05, 0.5, 0.75, 0.75, 0.75, mine ? 0.1 : 0.18, { grow: 0.5, drag: 3.5 });
        if (s.victim) fleshless(s); else if (s.wall) impact(s);
        // Brass, for my own weapon only: it is the one close enough to see.
        if (mine && vm.cur) {
          const k = cs[cNext]; cNext = (cNext + 1) % MAXC; const d = vm.guns[vm.cur].d;
          vmToWorld(d.port, k.p); const rx = Math.cos(e.yaw), rz = -Math.sin(e.yaw);
          k.v.set(rx * (1.5 + Math.random()) + e.vx - s.dx * 0.4, 1.6 + Math.random() * 0.8, rz * (1.5 + Math.random()) + e.vz - s.dz * 0.4); k.w.set(rnd(25), rnd(25), rnd(25)); k.e.set(rnd(3), rnd(3), rnd(3)); k.t = 1.6; k.floor = e.y;
        }
      });
      bus.on("step", (e) => { if (e.slot !== camSlot) emit(0, e.x + rnd(0.1), e.y + 0.05, e.z + rnd(0.1), rnd(0.2), 0.25, rnd(0.2), 0.14, 0.55, 0.72, 0.66, 0.55, 0.16, { grow: 0.5, drag: 3 }); });
      bus.on("land", (e, fall) => { const n = Math.min(5, 2 + (fall | 0)); for (let i = 0; i < n; i++) emit(0, e.x + rnd(0.2), e.y + 0.05, e.z + rnd(0.2), rnd(0.8), 0.3, rnd(0.8), 0.18, 0.6, 0.72, 0.66, 0.55, 0.2, { grow: 0.7, drag: 3 }); });
      bus.on("kill", (d) => { const v = ents[d.v]; if (v) for (let i = 0; i < 5; i++) after(0.55, () => emit(0, v.x + rnd(0.5), v.y + 0.1, v.z + rnd(0.5), rnd(0.7), 0.35, rnd(0.7), 0.25, 0.9, 0.72, 0.66, 0.55, 0.22, { grow: 0.8, drag: 2.5 })); });
      bus.on("bomb", (d) => {
        if (d.st !== "exploded") return;
        const x = d.x, y = d.y, z = d.z, dist = camera.position.distanceTo(_bp.set(x, y + 1, z));
        shake = Math.max(shake, clamp(1.8 - dist / 22, 0.25, 1.6));
        U.uFlashPos.value.set(x, y + 1.2, z, 60); flashLife = 0.5;
        emit(2, x, y + 1.2, z, 0, 0, 0, 16, 0.16, 40, 32, 20, 1, { drag: 0 });
        for (let i = 0; i < 16; i++) emit(2, x + rnd(1.2), y + 0.6 + Math.random() * 1.6, z + rnd(1.2), rnd(5), 2 + Math.random() * 5, rnd(5), 1.4 + Math.random() * 1.4, 0.5 + Math.random() * 0.5, 7, 2.6, 0.5, 1, { grow: 3.5, drag: 2.2 });
        for (let i = 0; i < 18; i++) emit(0, x + rnd(1.5), y + 0.8 + Math.random() * 2, z + rnd(1.5), rnd(3.5), 2.2 + Math.random() * 3.5, rnd(3.5), 1.6 + Math.random(), 3.6 + Math.random() * 1.6, 0.13, 0.115, 0.1, 0.8, { grow: 1.3, drag: 1.1, grav: -0.5 });
        // The dye store goes up with it: every colour the yard has.
        for (let i = 0; i < 34; i++) { const c = DYES[i % 4], a = Math.random() * TAU, sp = 4 + Math.random() * 9; emit(0, x + Math.cos(a) * 0.8, y + 0.6 + Math.random(), z + Math.sin(a) * 0.8, Math.cos(a) * sp, 3 + Math.random() * 7, Math.sin(a) * sp, 1.0 + Math.random() * 0.8, 4.2 + Math.random() * 1.5, c[0] * 1.15, c[1] * 1.15, c[2] * 1.15, 0.78, { grow: 1.15, drag: 1.5, grav: 0.5 }); }
        for (let i = 0; i < 46; i++) emit(1, x, y + 0.5, z, rnd(16), 4 + Math.random() * 15, rnd(16), 0.09, 0.5 + Math.random() * 0.7, 10, 5, 1.6, 1, { grav: 9, drag: 0.6 });
        for (let i = 0; i < 30; i++) emit(3, x + rnd(0.6), y + 0.3, z + rnd(0.6), rnd(9), 3 + Math.random() * 9, rnd(9), 0.03 + Math.random() * 0.05, 2.2, 0.35, 0.3, 0.24, 1, { grav: 9.8, drag: 0.3, floor: y + 0.03 });
        decal(x, y, z, 0, 1, 0, 5.5);
      });
      bus.on("dmg", (d) => { if (d.v === mySlot) shake = Math.max(shake, 0.22 + Math.min(0.4, d.d / 120)); });
      return {
        get shake() { return shake; },
        emit, decal,
        clearRound() { for (let i = 0; i < MAXP; i++) { life[i] = 0; pc[i * 4 + 3] = 0; pm[i * 4] = 0; } for (const t of tr) t.on = false; for (let i = 0; i < MAXD; i++) dMesh.setMatrixAt(i, ZERO); dMesh.instanceMatrix.needsUpdate = true; for (const c of cs) c.t = 0; shake = 0; },
        update(dt) {
          stepParticles(dt); stepTracers(dt); stepCasings(dt);
          shake = damp(shake, 0, 5, dt);
          if (flashLife > 0) { flashLife -= dt; U.uFlashPos.value.w *= Math.exp(-dt * 40); if (flashLife <= 0) U.uFlashPos.value.w = 0; }
          // The charge: on its carrier's back, on the ground where it fell, or set and counting.
          const b = G.bomb, t = now();
          bomb.visible = false;
          if (!G.started) return;
          if (b.st === "carried") {
            const e = ents[b.c], c = e && chars[e.slot];
            if (e && e.alive && c && c.mesh.visible) { bomb.visible = true; _bm.makeRotationY(PI / 2); _bm.setPosition(0, 0.03, 0.2); bomb.matrix.multiplyMatrices(c.bones[BONE.chest].matrixWorld, _bm); _bm.makeRotationX(PI / 2); bomb.matrix.multiply(_bm); }
          } else if (b.st === "dropped" || b.st === "planted" || b.st === "defused") {
            bomb.visible = true; bomb.matrix.makeRotationY(b.x * 3.1 + b.z); bomb.matrix.setPosition(b.x, b.y + 0.002, b.z);
            if (b.st === "planted") {
              // It beeps faster as the time runs out, and the lamp flashes with each beep.
              const left = Math.max(0, b.boomAt - t), every = left < 4 ? 0.13 : left < 10 ? 0.3 : left < 20 ? 0.55 : 0.95;
              if (t >= beepAt) { beepAt = t + every; emit(2, b.x, b.y + 0.13, b.z, 0, 0, 0, 0.3, 0.1, 14, 1.2, 0.6, 1, { drag: 0 }); bus.emit("beep", b, left); }
            } else if (b.st === "dropped" && t >= beepAt) { beepAt = t + 1.3; emit(2, b.x, b.y + 0.13, b.z, 0, 0, 0, 0.22, 0.14, 8, 5, 1, 1, { drag: 0 }); }
          }
          bomb.matrixWorldNeedsUpdate = true;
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
      e.x = e.px = sp.x; e.z = e.pz = sp.z; e.y = e.py = sp.y !== undefined ? sp.y : floorAt(sp.x, sp.z, 1, 0.2).y; e.vx = e.vy = e.vz = 0; e.yaw = sp.yaw; e.pitch = 0; e.ground = true;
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
    const aim = { assist: 0, target: null }, look = { vx: 0, vy: 0 };
    function tickMe(e, dt) {
      // Look.
      const sens = 0.0052 * settings.sens * (e.scoped ? 0.32 : 1) * (1 - aim.assist * 0.45);
      e.yaw = wrapPi(e.yaw - input.lookX * sens); e.pitch = clamp(e.pitch - input.lookY * sens, -1.5, 1.5);
      look.vx = damp(look.vx, input.lookX / dt, 30, dt); look.vy = damp(look.vy, input.lookY / dt, 30, dt);     // how fast the view is turning, for the weapon's lag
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
     * SOUND
     * Everything is made here, in code, when it is needed: gunfire with the walls answering,
     * steps that say what is underfoot, the charge counting down, and a quiet noon over the
     * town. Other people's sounds come from where they are, duller through walls. The few
     * notes there are sit in D Hijaz.
     * ================================================================ */
    const sound = (() => {
      const AC = window.AudioContext || window.webkitAudioContext;
      let ac = null, out = null, sfx = null, echo = null, bed = null, mus = null, noiseBuf = null, voices = 0, bedNodes = null;
      const L = { x: 0, y: 0, z: 0, rx: 1, rz: 0 };
      let nextFlap = 4, nextDove = 12, nextBeat = 0, beatNo = 0, stepAlt = 0, lastHit = -9, hitRun = 0, inside = 0;
      function start() {
        if (ac || !AC || !settings.sound) { if (ac && ac.state === "suspended") ac.resume().catch(() => {}); return; }
        try { ac = new AC(); } catch (e) { ac = null; return; }
        const comp = ac.createDynamicsCompressor(); comp.threshold.value = -3; comp.knee.value = 3; comp.ratio.value = 20;       // a safety limiter only: loud stays loud, far stays far comp.attack.value = 0.002; comp.release.value = 0.14;
        out = ac.createGain(); out.gain.value = 0.9; comp.connect(out); out.connect(ac.destination);
        sfx = ac.createGain(); sfx.gain.value = 0.4; sfx.connect(comp);                // headroom, so near and far keep their difference
        bed = ac.createGain(); bed.gain.value = 0.0; bed.connect(comp);
        mus = ac.createGain(); mus.gain.value = 0.34; mus.connect(comp);
        // The walls throw gunfire back: two taps of delay, darker each time round.
        echo = ac.createGain();
        const d1 = ac.createDelay(0.5), d2 = ac.createDelay(0.5), fb = ac.createGain(), lp = ac.createBiquadFilter(), eg = ac.createGain();
        d1.delayTime.value = 0.093; d2.delayTime.value = 0.171; fb.gain.value = 0.28; lp.type = "lowpass"; lp.frequency.value = 1500; eg.gain.value = 0.55;
        echo.connect(d1); echo.connect(d2); d1.connect(lp); d2.connect(lp); lp.connect(eg); eg.connect(comp); lp.connect(fb); fb.connect(d1);
        noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
        const ch = noiseBuf.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
        startBed();
        if (ac.state === "suspended") ac.resume().catch(() => {});
      }
      const live = () => !!ac && settings.sound && ac.state === "running" && voices < 64;
      const voice = (n) => { voices++; n.onended = () => { voices--; }; };
      const env = (g, t, a, peak, d) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };
      // A burst of filtered noise. f2 sweeps the filter.
      function noise(t, dur, type, f, q, peak, a, dst, f2) {
        const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
        s.buffer = noiseBuf; s.loop = true; fl.type = type; fl.frequency.setValueAtTime(f, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + dur); fl.Q.value = q;
        env(g, t, a, peak, dur); s.connect(fl); fl.connect(g); g.connect(dst); s.start(t, Math.random() * 1.6); s.stop(t + a + dur + 0.03); voice(s);
      }
      function tone(t, dur, type, f, f2, peak, a, dst) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + dur);
        env(g, t, a, peak, dur); o.connect(g); g.connect(dst); o.start(t); o.stop(t + a + dur + 0.03); voice(o);
      }
      // Where a sound in the world goes in: quieter with distance, panned to its side, dulled by walls.
      function at(x, y, z, vol, ref, send) {
        const dx = x - L.x, dy = y - L.y, dz = z - L.z, d = Math.hypot(dx, dy, dz);
        let g = vol * ref / (ref + Math.max(0, d - 1.5)), cut = 15000 / (1 + d / 20);
        const pan = d > 0.3 ? clamp((dx * L.rx + dz * L.rz) / d, -1, 1) * 0.85 : 0;
        if (d > 3 && !lineClear(L.x, L.y, L.z, x, y, z)) { g *= 0.5; cut = Math.min(cut, 1200); }
        if (g < 0.004) return null;
        const inG = ac.createGain(), lp = ac.createBiquadFilter(); inG.gain.value = g; lp.type = "lowpass"; lp.frequency.value = cut; inG.connect(lp);
        let last = lp;
        if (ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = pan; lp.connect(p); last = p; }
        last.connect(sfx);
        if (send) { const e = ac.createGain(); e.gain.value = send; last.connect(e); e.connect(echo); }
        return inG;
      }
      function near(vol, send) { const g = ac.createGain(); g.gain.value = vol; g.connect(sfx); if (send) { const e = ac.createGain(); e.gain.value = send; g.connect(e); e.connect(echo); } return g; }

      /* ---- weapons: [crack centre, crack length, body cutoff, body length, thump from, loudness] ---- */
      const GUN = { pistol: [2600, 0.06, 760, 0.09, 150, 0.5], hammer: [1800, 0.1, 460, 0.2, 105, 0.95], wasp: [3200, 0.045, 950, 0.07, 175, 0.42], kestrel: [2000, 0.085, 500, 0.17, 118, 0.85], halberd: [2700, 0.07, 640, 0.13, 140, 0.72], longbow: [1400, 0.15, 340, 0.45, 82, 1.2] };
      bus.on("shot", (e, s) => {
        if (!live()) return;
        const mine = e.slot === camSlot, p = GUN[s.w.id] || GUN.pistol, t = ac.currentTime, k = 1 + (Math.random() - 0.5) * 0.07;
        const dst = mine ? near(p[5], 0.4) : at(e.x, e.y + 1.4, e.z, p[5] * 1.15, 7, 0.6);
        if (dst) {
          noise(t, p[1], "bandpass", p[0] * k, 0.8, 0.9, 0.001, dst);
          noise(t, p[3], "lowpass", p[2] * k, 0.6, 0.85, 0.002, dst);
          tone(t, p[3] * 0.8, "sine", p[4] * k, p[4] * 0.36, 0.9, 0.001, dst);
          if (mine) noise(t + 0.014, 0.02, "bandpass", 4300, 3, 0.16, 0.001, dst);                    // the action cycling
        }
        // Where it lands.
        if (s.wall && voices < 40) {
          const h = s.wall, S = MAP.SURF, w = at(h.x, h.y, h.z, 0.5, 4, 0);
          if (w) {
            if (h.surf === S.metal) { tone(t + 0.02, 0.22, "sine", 2100 + Math.random() * 900, 0, 0.5, 0.001, w); tone(t + 0.02, 0.12, "sine", 3400 + Math.random() * 600, 0, 0.3, 0.001, w); }
            else if (h.surf === S.wood) { noise(t + 0.02, 0.07, "bandpass", 520, 3, 0.9, 0.001, w); }
            else if (h.surf === S.water) { noise(t + 0.02, 0.2, "bandpass", 700, 1.5, 0.8, 0.004, w, 2200); }
            else if (h.surf === S.cloth) { noise(t + 0.02, 0.06, "lowpass", 900, 0.7, 0.4, 0.004, w); }
            else { noise(t + 0.02, 0.05, "bandpass", 1500, 1.2, 0.8, 0.001, w); noise(t + 0.03, 0.12, "lowpass", 600, 0.7, 0.35, 0.003, w); }
          }
        }
        // A round that passes close makes itself heard.
        if (!mine && e.team !== (ents[camSlot] || e).team) {
          const me = ents[camSlot], px = me.x - s.ox, py = me.y + 1.5 - s.oy, pz = me.z - s.oz, along = px * s.dx + py * s.dy + pz * s.dz;
          if (along > 2 && along < s.t + 1) { const miss = Math.hypot(px - s.dx * along, py - s.dy * along, pz - s.dz * along); if (miss < 1.6 && s.victim !== me) { const g = near(0.5 * (1 - miss / 1.8), 0); noise(t + along / 340, 0.07, "bandpass", 3800, 6, 0.9, 0.002, g, 1400); } }
        }
      });
      bus.on("dry", (e) => { if (live() && e.slot === camSlot) noise(ac.currentTime, 0.02, "bandpass", 3200, 4, 0.3, 0.001, near(0.5, 0)); });
      bus.on("reload", (e) => {
        if (!live()) return;
        const w = curWeapon(e), t = ac.currentTime, dst = e.slot === camSlot ? near(0.5, 0) : at(e.x, e.y + 1.2, e.z, 0.5, 3, 0); if (!dst) return;
        // The magazine comes out, the new one goes home, the bolt runs forward: in time with the hands.
        noise(t + w.reload * 0.24, 0.05, "bandpass", 1700, 3, 0.5, 0.001, dst); noise(t + w.reload * 0.26, 0.09, "lowpass", 500, 0.8, 0.3, 0.002, dst);
        noise(t + w.reload * 0.66, 0.04, "bandpass", 2300, 3, 0.7, 0.001, dst); tone(t + w.reload * 0.66, 0.06, "sine", 190, 90, 0.5, 0.001, dst);
        noise(t + w.reload * 0.88, 0.03, "bandpass", 2800, 4, 0.6, 0.001, dst); noise(t + w.reload * 0.93, 0.035, "bandpass", 2000, 4, 0.8, 0.001, dst);
      });
      bus.on("switch", (e) => { if (live() && e.slot === camSlot) { const t = ac.currentTime, dst = near(0.4, 0); noise(t, 0.12, "lowpass", 1200, 0.7, 0.35, 0.03, dst); noise(t + 0.16, 0.03, "bandpass", 2600, 4, 0.5, 0.001, dst); } });
      bus.on("casing", (p) => { if (live() && voices < 30) { const w = at(p.x, p.y, p.z, 0.25, 2, 0); if (w) tone(ac.currentTime, 0.09, "sine", 4200 + Math.random() * 1800, 0, 0.5, 0.001, w); } });

      /* ---- feet ---- */
      function footfall(e, wet, landing) {
        if (!live() || voices > 44) return;
        const own = e.slot === camSlot, vol = (own ? 0.42 : 1.1) * (landing ? 1.6 : 1), dst = own ? near(vol, 0) : at(e.x, e.y + 1.0, e.z, vol, 5, 0); if (!dst) return;
        const t = ac.currentTime, S = MAP.SURF, sf = wet ? S.water : (e.surf === undefined ? floorAt(e.x, e.z, e.y + 0.5, 0.2).surf : e.surf), k = (stepAlt ^= 1) ? 1.08 : 0.94, r = k * (0.95 + Math.random() * 0.1);
        if (sf === S.water) { noise(t, 0.16, "bandpass", 650 * r, 1.4, 0.8, 0.006, dst, 1900); noise(t + 0.05, 0.12, "lowpass", 480, 0.7, 0.4, 0.01, dst); }
        else if (sf === S.wood) { noise(t, 0.07, "bandpass", 380 * r, 4, 1.0, 0.002, dst); tone(t, 0.07, "sine", 130 * r, 80, 0.6, 0.002, dst); }
        else if (sf === S.metal) { tone(t, 0.16, "sine", 880 * r, 0, 0.35, 0.001, dst); tone(t, 0.1, "sine", 1460 * r, 0, 0.2, 0.001, dst); noise(t, 0.03, "bandpass", 2400, 2, 0.4, 0.001, dst); }
        else if (sf === S.sand || sf === S.cloth) { noise(t, 0.11, "lowpass", 700 * r, 0.7, 0.6, 0.012, dst); }
        else if (sf === S.tile) { noise(t, 0.035, "bandpass", 1700 * r, 2, 0.8, 0.001, dst); tone(t, 0.05, "sine", 170 * r, 90, 0.5, 0.001, dst); }
        else { noise(t, 0.045, "bandpass", 1050 * r, 1.4, 0.75, 0.001, dst); tone(t, 0.06, "sine", 120 * r, 70, 0.6, 0.002, dst); noise(t + 0.02, 0.06, "lowpass", 380, 0.7, 0.3, 0.004, dst); }
      }
      bus.on("step", (e, wet) => footfall(e, wet, false));
      bus.on("land", (e) => footfall(e, e.wet, true));
      bus.on("jump", (e) => { if (live() && e.slot === camSlot) noise(ac.currentTime, 0.1, "lowpass", 600, 0.7, 0.25, 0.02, near(0.5, 0)); });

      /* ---- being hit, hitting ---- */
      bus.on("hitmark", (e, v, zone) => {
        if (!live() || e.slot !== mySlot) return;
        // Hits that follow each other step up the scale: the sound of a burst landing.
        const t = ac.currentTime; hitRun = simTime - lastHit < 0.5 ? Math.min(5, hitRun + 1) : 0; lastHit = simTime;
        const dst = near(0.8, 0), f = 1250 * Math.pow(2, [0, 1, 4, 5, 7, 8][hitRun] / 12);
        if (zone === ZONE_HEAD) { tone(t, 0.16, "sine", 2950, 0, 0.7, 0.001, dst); tone(t, 0.09, "triangle", 4400, 0, 0.3, 0.001, dst); }
        else { tone(t, 0.05, "triangle", f, 0, 0.55, 0.001, dst); noise(t, 0.03, "bandpass", 2400, 2, 0.3, 0.001, dst); }
      });
      bus.on("dmg", (d) => {
        if (!live()) return; const t = ac.currentTime;
        if (d.v === mySlot) { const dst = near(0.75, 0); tone(t, 0.14, "sine", 150, 60, 0.9, 0.002, dst); noise(t, 0.1, "lowpass", 800, 0.7, 0.6, 0.003, dst); }
      });
      bus.on("kill", (d) => {
        if (!live()) return; const t = ac.currentTime, v = ents[d.v];
        if (d.by === mySlot && d.v !== mySlot) { const dst = near(0.55, 0); tone(t + 0.03, 0.12, "triangle", 587, 0, 0.6, 0.002, dst); tone(t + 0.1, 0.2, "triangle", 880, 0, 0.6, 0.002, dst); }
        if (v) { const w = at(v.x, v.y + 0.3, v.z, 0.7, 4, 0); if (w) { noise(t + 0.45, 0.14, "lowpass", 420, 0.7, 0.9, 0.01, w); tone(t + 0.45, 0.12, "sine", 90, 50, 0.7, 0.004, w); } }
      });

      /* ---- the charge ---- */
      bus.on("beep", (b) => { if (live()) { const w = at(b.x, b.y + 0.1, b.z, 0.9, 9, 0.1); if (w) { tone(ac.currentTime, 0.07, "square", 2350, 0, 0.3, 0.002, w); tone(ac.currentTime, 0.07, "sine", 2350, 0, 0.5, 0.002, w); } } });
      bus.on("act", (d) => {
        if (!live() || !d.on) return; const e = ents[d.s], t = ac.currentTime, dst = d.s === camSlot ? near(0.5, 0) : at(e.x, e.y + 0.3, e.z, 0.6, 4, 0); if (!dst) return;
        // Arming is a row of key presses; disarming is cutters at work.
        if (d.k === "plant") for (let i = 0; i < 7; i++) tone(t + 0.25 + i * 0.36, 0.05, "square", [1568, 1760, 1568, 1976, 1760, 1568, 2093][i], 0, 0.25, 0.002, dst);
        else for (let i = 0; i < 12; i++) noise(t + 0.2 + i * 0.62, 0.03, "bandpass", 3000 + (i % 3) * 500, 5, 0.5, 0.001, dst);
      });
      bus.on("bomb", (d, was) => {
        if (!live()) return; const t = ac.currentTime;
        if (d.st === "planted") { for (let i = 0; i < 3; i++) { tone(t + i * 0.22, 0.16, "sawtooth", 311, 0, 0.16, 0.01, mus); tone(t + i * 0.22, 0.16, "sawtooth", 294, 0, 0.16, 0.01, mus); } nextBeat = t + 1; beatNo = 0; }
        else if (d.st === "defused") { [62, 67, 69, 74].forEach((m, i) => pluck(t + i * 0.13, m, 0.6)); }
        else if (d.st === "exploded") {
          const w = at(d.x, d.y + 1, d.z, 3.2, 30, 0.9) || near(0.4, 0.5);
          // Silence would be stronger still, but a charge has to be heard: a low heave, a crack, a long roll.
          tone(t, 1.1, "sine", 95, 26, 1.0, 0.004, w); noise(t, 0.25, "bandpass", 1400, 0.6, 1.0, 0.001, w); noise(t, 1.6, "lowpass", 380, 0.5, 1.0, 0.004, w); noise(t + 0.25, 2.6, "lowpass", 170, 0.5, 0.7, 0.3, w);
          for (let i = 0; i < 9; i++) noise(t + 0.5 + Math.random() * 1.6, 0.05, "bandpass", 900 + Math.random() * 2500, 2, 0.25, 0.001, w);
        }
        else if (d.st === "carried" && was === "dropped" && d.c === camSlot) pluck(t, 62, 0.4);
      });

      /* ---- the few notes ---- */
      const HIJAZ = [0, 1, 4, 5, 7, 8, 10];
      const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
      // A plucked string: bright at the start, closing quickly.
      function pluck(t, midi, vol, dst) {
        const o = ac.createOscillator(), o2 = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain(), fq = hz(midi);
        o.type = "sawtooth"; o2.type = "triangle"; o.frequency.value = fq; o2.frequency.value = fq * 2.003; f.type = "lowpass"; f.Q.value = 2.5; f.frequency.setValueAtTime(fq * 7, t); f.frequency.exponentialRampToValueAtTime(fq * 1.3, t + 0.3);
        env(g, t, 0.004, vol * 0.4, 0.5); o.connect(f); o2.connect(f); f.connect(g); g.connect(dst || mus); o.start(t); o2.start(t); o.stop(t + 0.6); o2.stop(t + 0.6); voice(o);
      }
      function drum(t, f, vol) { tone(t, 0.22, "sine", f, f * 0.45, vol, 0.002, mus); noise(t, 0.04, "bandpass", 900, 1, vol * 0.4, 0.001, mus); }
      bus.on("round", () => { if (!live()) return; const t = ac.currentTime + 0.05; drum(t, 110, 0.7); drum(t + 0.3, 82, 0.8); [50, 54, 55, 57].forEach((m, i) => pluck(t + 0.6 + i * 0.16, m + 12, 0.5)); });
      bus.on("live", () => { if (!live()) return; const t = ac.currentTime; drum(t, 73, 0.9); pluck(t, 74, 0.55); pluck(t + 0.02, 69, 0.4); });
      bus.on("end", (d) => {
        if (!live()) return; const t = ac.currentTime + 0.25, me = ents[mySlot >= 0 ? mySlot : camSlot], won = me && d.win === me.team;
        (won ? [62, 66, 69, 74, 78] : [69, 67, 63, 62, 50]).forEach((m, i) => pluck(t + i * (won ? 0.12 : 0.19), m, 0.6)); drum(t, won ? 110 : 62, 0.7);
      });
      bus.on("over", (d) => { if (!live()) return; const t = ac.currentTime + 0.4, me = ents[mySlot >= 0 ? mySlot : camSlot], won = me && d.pair === me.pair; (won ? [62, 66, 69, 74, 69, 74, 78, 81, 86] : [74, 70, 69, 67, 63, 62, 57, 50]).forEach((m, i) => pluck(t + i * 0.15, m, 0.65)); drum(t, 73, 0.8); drum(t + 0.6, 73, 0.8); });
      bus.on("buy", (d) => { if (live() && d.s === mySlot) { const t = ac.currentTime, dst = near(0.4, 0); tone(t, 0.05, "triangle", 1568, 0, 0.5, 0.001, dst); tone(t + 0.07, 0.09, "triangle", 2093, 0, 0.5, 0.001, dst); } });
      bus.on("nobuy", (d) => { if (live() && d.s === mySlot) tone(ac.currentTime, 0.12, "square", 147, 0, 0.2, 0.004, near(0.4, 0)); });
      bus.on("uitick", () => { if (live()) tone(ac.currentTime, 0.025, "triangle", 1175, 0, 0.3, 0.001, near(0.3, 0)); });

      /* ---- the place: wind, cicadas, cloth on the lines, a dove now and then ---- */
      function startBed() {
        const wind = ac.createBufferSource(), wf = ac.createBiquadFilter(), wg = ac.createGain(), cic = ac.createBufferSource(), cf = ac.createBiquadFilter(), cg = ac.createGain(), trem = ac.createOscillator(), tg = ac.createGain();
        wind.buffer = noiseBuf; wind.loop = true; wf.type = "lowpass"; wf.frequency.value = 420; wf.Q.value = 0.4; wg.gain.value = 0.12; wind.connect(wf); wf.connect(wg); wg.connect(bed);
        cic.buffer = noiseBuf; cic.loop = true; cic.playbackRate.value = 1.31; cf.type = "bandpass"; cf.frequency.value = 5600; cf.Q.value = 11; cg.gain.value = 0.02;
        trem.type = "sawtooth"; trem.frequency.value = 17; tg.gain.value = 0.02; trem.connect(tg); tg.connect(cg.gain); cic.connect(cf); cf.connect(cg); cg.connect(bed);
        wind.start(); cic.start(); trem.start();
        bedNodes = { wg, wf, cg };
      }
      function frame(dt) {
        if (!ac) return;
        const want = settings.sound ? 0.9 : 0;
        if (Math.abs(out.gain.value - want) > 0.01) out.gain.setTargetAtTime(want, ac.currentTime, 0.05);
        if (!live()) return;
        const t = ac.currentTime;
        L.x = camera.position.x; L.y = camera.position.y; L.z = camera.position.z; L.rx = Math.cos(cam.yaw); L.rz = -Math.sin(cam.yaw);
        // Under a roof the town goes quiet.
        inside = damp(inside, U.uExposure.value > 0.62 ? 1 : 0, 2, dt);
        bed.gain.setTargetAtTime(1.0 * (1 - inside * 0.6), t, 0.3);
        bedNodes.wg.gain.setTargetAtTime(0.09 + 0.07 * Math.sin(simTime * 0.23) * Math.sin(simTime * 0.071), t, 0.8);
        bedNodes.cg.gain.setTargetAtTime(0.016 + 0.012 * Math.max(0, Math.sin(simTime * 0.11)), t, 1.2);
        nextFlap -= dt; nextDove -= dt;
        if (nextFlap <= 0) { nextFlap = 5 + Math.random() * 9; const g = ac.createGain(); g.gain.value = 0.5; g.connect(bed); noise(t, 0.3, "lowpass", 800, 0.6, 0.12, 0.08, g, 400); noise(t + 0.22, 0.2, "lowpass", 1000, 0.6, 0.08, 0.05, g); }
        if (nextDove <= 0) { nextDove = 18 + Math.random() * 30; const g = ac.createGain(); g.gain.value = 0.5; g.connect(bed); tone(t, 0.22, "sine", 470, 430, 0.06, 0.05, g); tone(t + 0.34, 0.2, "sine", 520, 470, 0.07, 0.04, g); tone(t + 0.62, 0.5, "sine", 480, 400, 0.07, 0.06, g); }
        // With the charge set, a pulse under everything that quickens as the time goes.
        if (G.started && G.phase === "planted" && G.bomb.st === "planted" && t >= nextBeat) {
          const left = Math.max(0, G.bomb.boomAt - now()), gap = left < 6 ? 0.3 : left < 14 ? 0.42 : left < 24 ? 0.56 : 0.72;
          drum(t, beatNo % 4 === 0 ? 73 : 55, beatNo % 4 === 0 ? 0.55 : 0.3);
          if (beatNo % 4 === 2) pluck(t, 50 + HIJAZ[(beatNo * 3) % 7], 0.3);
          if (left < 14 && beatNo % 2 === 1) pluck(t, 62 + HIJAZ[(beatNo * 5) % 7], 0.22);
          beatNo++; nextBeat = t + gap;
        }
      }
      bus.on("gesture", start);
      bus.on("settings", () => { if (settings.sound) start(); });
      ctx.onDestroy(() => { try { if (ac) ac.close(); } catch (e) { /* already closed */ } });
      // For the tests: how loud the output is right now (nobody can listen to a test run, but a meter can).
      let an = null, buf = null;
      function meter() { if (!ac) return null; if (!an) { an = ac.createAnalyser(); an.fftSize = 2048; buf = new Float32Array(2048); out.connect(an); } an.getFloatTimeDomainData(buf); let pk = 0, sq = 0; for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > pk) pk = v; sq += v * v; } return { peak: +pk.toFixed(3), rms: +Math.sqrt(sq / buf.length).toFixed(4), state: ac.state, voices }; }
      return { frame, start, meter, get on() { return !!ac; }, get voices() { return voices; } };
    })();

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
.sf-stat{position:absolute;left:calc(var(--sl) + 16px);bottom:calc(var(--eb) + 14px);display:flex;align-items:flex-end;gap:14px;text-shadow:0 1px 4px rgba(0,0,0,.85);pointer-events:none;white-space:nowrap}
.sf-stat .hp{font-size:40px;line-height:.86}.sf-stat .hp.low{color:#ff5a3c}
.sf-stat .ar{font-size:24px;line-height:.9;opacity:.92}
.sf-stat .lab,.sf-ammo .lab{display:block;font-family:"SF Inter",sans-serif;font-size:9px;letter-spacing:.16em;opacity:.72;margin-bottom:4px}
.sf-stat .bar{display:block;width:74px;height:3px;margin-top:5px;background:rgba(244,239,228,.22)}.sf-stat .bar i{display:block;height:100%;background:#f4efe4;transform-origin:0 50%}
.sf-stat .hp.low + .bar i{background:#ff5a3c}
.sf-ammo{position:absolute;right:calc(var(--sr) + 16px);bottom:calc(var(--eb) + 14px);text-align:right;text-shadow:0 1px 4px rgba(0,0,0,.85);pointer-events:none;white-space:nowrap}
.sf-ammo .am{font-size:40px;line-height:.86}.sf-ammo .am small{font-size:18px;opacity:.72;font-family:inherit}
.sf-ammo .am.low{color:#ff5a3c}
.sf-money{position:absolute;left:calc(var(--sl) + 12px);top:calc(var(--st) + 140px);font-size:22px;color:#b7e08a;text-shadow:0 1px 4px #000}
.sf-wep{position:absolute;right:calc(var(--sr) + 12px);bottom:calc(var(--eb) + 232px);text-align:right;font-size:11px;letter-spacing:.12em;text-transform:uppercase;opacity:.9;text-shadow:0 1px 3px #000;pointer-events:none}
.sf-btn{position:absolute;display:flex;align-items:center;justify-content:center;border:1.5px solid rgba(244,239,228,.55);background:rgba(14,16,18,.38);color:#f4efe4;border-radius:50%;font-size:11px;letter-spacing:.1em;pointer-events:auto}
.sf-btn.on{background:rgba(244,239,228,.3)}
.sf-btn svg{width:46%;height:46%;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.sf-fire{right:calc(var(--sr) + 14px);bottom:calc(var(--eb) + 82px);width:86px;height:86px;border-width:2px;border-color:#f4efe4;background:rgba(200,60,40,.32)}
.sf-fire.on{background:rgba(230,80,50,.6)}
.sf-jump{right:calc(var(--sr) + 20px);bottom:calc(var(--eb) + 186px);width:54px;height:54px}
.sf-crouch{right:calc(var(--sr) + 114px);bottom:calc(var(--eb) + 76px);width:50px;height:50px}
.sf-reload{right:calc(var(--sr) + 110px);bottom:calc(var(--eb) + 142px);width:48px;height:48px}
.sf-swap{right:calc(var(--sr) + 84px);bottom:calc(var(--eb) + 206px);width:48px;height:48px}
.sf-scope{right:calc(var(--sr) + 152px);bottom:calc(var(--eb) + 192px);width:48px;height:48px}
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
  <div class="sf-stat" data-stat><div class="col"><span class="lab">HEALTH</span><span class="hp n" data-hp>100</span><span class="bar"><i data-hpbar></i></span></div><div class="col"><span class="lab">VEST</span><span class="ar n" data-ar>0</span></div></div>
  <div class="sf-ammo" data-ammo><span class="lab" data-wname>SIDEARM</span><span class="am n" data-am>13<small> / 39</small></span></div>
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
      together: $('[data-b="together"]'), stat: $("[data-stat]"), ammo: $("[data-ammo]"), hpbar: $("[data-hpbar]"),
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
      if (last.alive !== alive) { last.alive = alive; el.cross.hidden = !alive; el.stat.hidden = !alive; el.ammo.hidden = !alive; }
      el.pad.style.visibility = me && me.alive && !view2.buy ? "visible" : "hidden";
      if (e && alive) {
        const w = curWeapon(e), a = e.ammo[e.cur] || [0, 0];
        if (last.hpv !== e.hp) { last.hpv = e.hp; el.hpbar.style.transform = "scaleX(" + clamp01(e.hp / 100).toFixed(2) + ")"; }
        setText(el.hp, "hp", e.hp); if (last.low !== (e.hp <= 30)) { last.low = e.hp <= 30; el.hp.classList.toggle("low", last.low); }
        const amLow = a[0] <= w.mag * 0.25; if (last.amLow !== amLow) { last.amLow = amLow; el.am.classList.toggle("low", amLow); }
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
    const vmCam = new THREE.PerspectiveCamera(60, 0.46, 0.02, 10), _pl = [0, 0, 0];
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
      sound.frame(dt);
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
      // Explosions and hits shake the view a little.
      const sh = fx.shake, st = simTime * 37;
      camera.position.x += Math.sin(st * 1.3) * sh * 0.035; camera.position.y += Math.sin(st * 1.7 + 1) * sh * 0.03;
      camera.rotation.set((e.alive ? cam.pitch : Math.max(-1.2, cam.pitch - Math.min(0.5, e.dieT))) + Math.sin(st) * sh * 0.016, cam.yaw + Math.sin(st * 0.8 + 2) * sh * 0.014, (e.alive ? 0 : Math.min(0.35, e.dieT * 0.6)) + Math.sin(st * 1.1 + 4) * sh * 0.02);
      if (!e.alive) camera.position.y = Math.max(e.y + 0.35, cam.eyeY - Math.min(1.1, e.dieT * 2.2));
      const w = curWeapon(e), want = e.scoped && w.zoom ? view.baseFov / w.zoom : view.baseFov;
      if (Math.abs(camera.fov - want) > 0.05) { camera.fov = damp(camera.fov, want, 18, dt); camera.updateProjectionMatrix(); }
    }
    function render(alpha) {
      if (disposed) return;
      const dt = frameDt;
      placeCamera(alpha || 0, dt);
      if (TEST && TEST.cam) { const c = TEST.cam; camera.position.set(c.x, c.y, c.z); camera.up.set(0, c.up || 1, c.up ? 0 : 0); if (c.down) camera.rotation.set(-PI / 2, 0, 0); else camera.lookAt(c.tx, c.ty, c.tz); if (c.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); } }
      updateChars(alpha || 0, dt);
      updateViewmodel(dt);
      updateHud(dt);
      if (TEST) { if (TEST.clean !== ui.hidden) ui.hidden = !!TEST.clean; if (TEST.noRender) return; }
      U.uTime.value = simTime % 3600;
      // The eye adapts: step into the Store and it opens up, step out and it stops down.
      probeAt(camera.position.x, camera.position.y, camera.position.z, _pl);
      const lumHere = _pl[0] * 0.25 + _pl[1] * 0.6 + _pl[2] * 0.15;
      const wantExp = TEST && TEST.exposure ? TEST.exposure : 0.3 + 0.6 * (1 - sstep(0.08, 0.5, lumHere));
      U.uExposure.value = damp(U.uExposure.value, wantExp, 1.6, dt);
      updateCapsules();
      vmCam.aspect = camera.aspect; vmCam.fov = TEST && TEST.vmFov ? TEST.vmFov : view.portrait ? 66 : 50; vmCam.updateProjectionMatrix(); U.uVmProj.value.copy(vmCam.projectionMatrix);
      renderer.info.reset();
      renderer.setRenderTarget(post.target); renderer.setClearColor(0x000000, 1); renderer.clear();
      renderer.render(scene, camera);
      post.finish();
    }

    /* ---- start ---- */
    buildWorld();
    buildViewmodel();
    buildChars();
    ctx.onResize(resize, { immediate: true });
    layoutUi();
    for (const [family, name, weight] of [["SF Bebas", "bebas-neue", 400], ["SF Inter", "inter", 400], ["SF Inter", "inter", 700]]) {
      try { ctx.loadFont(family, name, "1.0.0", { weight }).catch(() => {}); } catch (e) { /* the fallback stack is fine */ }
    }
    netInit();
    setupLobby();
    showScreen(playing ? "play" : "menu");
    if (TEST) {
      TEST.api = { THREE, G, ents, chars, vm, sound, fx, input, net, MAP, U, quality, post, world, textures, nav, settings, camera, renderer, scene, bus, RULES, WEAPONS, view, view2,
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
